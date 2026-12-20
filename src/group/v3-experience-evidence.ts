import { createHash } from "node:crypto";
import { openDomainEvents, type DomainEvent } from "../core/domain-events";
import {
  createNeedEpisodeTracker,
  customerNeedsRuleVersion,
  identifyCustomerNeeds,
  type CustomerNeed,
} from "../learning/customer-needs";
import { getDb } from "../store";
import { isMessageVisible, verifyStoredMediaSyntheticIntegrity } from "./store";

const labels = {
  progress: "案件进度", materials: "补传材料", payment: "赔款与账单",
  inspection: "查勘与定损", repair: "维修安排", follow_up: "联系与跟进",
  complaint: "投诉", injury: "人伤", handoff: "转人工",
} as const satisfies Record<CustomerNeed, string>;
type Label = keyof typeof labels;
type Kind =
  | "observation"
  | "feedback"
  | "invitation"
  | "seen"
  | "rating"
  | "material_check"
  | "material_reopen_receipt"
  | "demand_resolved"
  | "demand_reopened";
type Scope = { caseId: string; roomId: string; batch: string };
type Target = { kind: "feedback" | "invitation"; messageId: string; event: DomainEvent; seen?: DomainEvent };
export type FeedbackTiming = { promisedAt: number; dueAt: number; sentAt: number };
export type MaterialCredentialKind = "v5-intake-1" | "adjuster_material_check";
export type MaterialReopenEvidenceKind = "returned" | "rephoto" | "client_supply" | "supplement_receipt";

export interface IntakeMaterialsSnapshot {
  panorama?: { mediaId: string; submittedAt: number; confirmedAt?: number; standIn?: string };
  closeup?: { mediaId: string; submittedAt: number; confirmedAt?: number; clear: boolean; standIn?: string };
  documents: Partial<Record<"driver_license" | "vehicle_license", {
    id: string; submittedAt: number; standIn?: string; verification?: { at: number; role: "adjuster"; standIn?: string };
  }>>;
  confirmation?: { version: "v5-intake-1"; at: number; evidence: string[] };
}

interface JourneyRow {
  standIn?: string | null;
  intakeMaterials?: IntakeMaterialsSnapshot;
  events: Array<{
    key: string;
    at: number;
    role: string;
    simulatedBy?: string;
    requestId?: string;
    mediaId?: string;
    round?: number;
  }>;
}

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const HEX64_RE = /^[a-f0-9]{64}$/;
const materialCredentialKinds = new Set<MaterialCredentialKind>(["v5-intake-1", "adjuster_material_check"]);
const reopenEvidenceKinds = new Set<MaterialReopenEvidenceKind>(["returned", "rephoto", "client_supply", "supplement_receipt"]);

let enabledBatch: string | undefined;
let events: ReturnType<typeof openDomainEvents> | undefined;

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

export function initV3Experience(batch: string | undefined) {
  enabledBatch = batch && process.env.CLAIM_V3_EXPERIENCE_BATCH === batch ? batch : undefined;
  events = enabledBatch ? openDomainEvents(getDb()) : undefined;
}

function scopeFor(roomId: string): Scope | undefined {
  if (!events || !enabledBatch || process.env.CLAIM_V3_EXPERIENCE_BATCH !== enabledBatch) return undefined;
  return getDb().prepare(`SELECT pack_id AS caseId, room_id AS roomId, batch FROM group_v3_rooms
    WHERE room_id=? AND batch=? AND active=1`).get(roomId, enabledBatch) as Scope | undefined;
}

export function openExperienceCase(roomId: string) {
  const scope = scopeFor(roomId);
  return scope && events ? { ...scope, events } : undefined;
}

export function experienceEvents(batch: string) {
  return batch === enabledBatch && batch === process.env.CLAIM_V3_EXPERIENCE_BATCH ? events : undefined;
}

function eventIdFor(scope: Scope, kind: Kind, reference: string) {
  return sha([scope.batch, scope.roomId, kind, reference]);
}

function write(scope: Scope, kind: Kind, reference: string, payload: object, occurredAt = Date.now()) {
  const id = eventIdFor(scope, kind, reference);
  const status = events!.append({
    eventId: id, caseId: scope.caseId, roomId: scope.roomId, type: `v3-experience.${kind}`,
    source: "v3-experience-v1", payloadJson: JSON.stringify(payload), idempotencyKey: id, occurredAt, traceId: id,
  });
  return { id, status, occurredAt };
}

function replay(scope: Scope, asOf = Date.now()) {
  return events!.replay(scope.caseId, scope.roomId).filter(event =>
    event.source === "v3-experience-v1" && HEX64_RE.test(event.eventId) && event.occurredAt <= asOf);
}

function readJourneyRow(roomId: string): JourneyRow | undefined {
  const row = getDb().prepare("SELECT state_json FROM group_journeys WHERE room_id=?").get(roomId) as { state_json: string } | undefined;
  if (!row) return undefined;
  try {
    return JSON.parse(row.state_json) as JourneyRow;
  } catch {
    return undefined;
  }
}

export function verifyIntakeConfirmationStructure(materials: IntakeMaterialsSnapshot | undefined, asOf: number) {
  const confirmation = materials?.confirmation;
  if (!materials || confirmation?.version !== "v5-intake-1" || !Number.isSafeInteger(confirmation.at) ||
      confirmation.at < 0 || confirmation.at > asOf || !Array.isArray(confirmation.evidence)) return undefined;

  const { panorama, closeup, documents } = materials;
  const driverLicense = documents?.driver_license;
  const vehicleLicense = documents?.vehicle_license;
  const verified = {
    panorama: { id: panorama?.mediaId, at: panorama?.confirmedAt },
    closeup: { id: closeup?.clear ? closeup.mediaId : undefined, at: closeup?.confirmedAt },
    driverLicense: { id: driverLicense?.id, at: driverLicense?.verification?.at },
    vehicleLicense: { id: vehicleLicense?.id, at: vehicleLicense?.verification?.at },
  };
  const sources = Object.values(verified);
  if (confirmation.evidence.length !== sources.length || new Set(confirmation.evidence).size !== sources.length ||
      sources.some(({ id, at }, index) => !id || id !== confirmation.evidence[index] ||
        at === undefined || !Number.isSafeInteger(at) || at < 0 || at > confirmation.at)) return undefined;

  return { version: confirmation.version, at: confirmation.at, evidence: confirmation.evidence, verifiedMaterials: Object.keys(verified) };
}

export function intakeConfirmationCredentialId(scope: Scope, confirmation: { at: number; evidence: readonly string[] }) {
  return sha(["v5-intake-1", scope.batch, scope.caseId, scope.roomId, confirmation.at, ...confirmation.evidence]);
}

function verifyIntakeCredential(scope: Scope, journey: JourneyRow | undefined, asOf: number, credentialId: string): { at: number } | undefined {
  const materials = journey?.intakeMaterials;
  const structure = verifyIntakeConfirmationStructure(materials, asOf);
  if (!structure || !materials?.panorama?.mediaId || !materials.closeup?.mediaId) return undefined;
  if (materials.panorama.standIn || materials.closeup.standIn ||
      materials.documents?.driver_license?.standIn || materials.documents?.vehicle_license?.standIn ||
      materials.documents?.driver_license?.verification?.standIn || materials.documents?.vehicle_license?.verification?.standIn) {
    return undefined;
  }
  if (materials.documents?.driver_license?.verification?.role !== "adjuster" ||
      materials.documents?.vehicle_license?.verification?.role !== "adjuster") return undefined;
  if (verifyStoredMediaSyntheticIntegrity(scope.roomId, materials.panorama.mediaId)?.verification.assetKind !== "panorama" ||
      verifyStoredMediaSyntheticIntegrity(scope.roomId, materials.closeup.mediaId)?.verification.assetKind !== "closeup_clear") {
    return undefined;
  }
  const expected = intakeConfirmationCredentialId(scope, structure);
  return credentialId === expected ? { at: structure.at } : undefined;
}

function verifyMaterialCredential(
  scope: Scope,
  journey: JourneyRow | undefined,
  rows: readonly DomainEvent[],
  kind: unknown,
  credentialId: unknown,
  asOf: number,
): { kind: MaterialCredentialKind; id: string; at: number } | undefined {
  if (typeof kind !== "string" || !materialCredentialKinds.has(kind as MaterialCredentialKind) ||
      typeof credentialId !== "string" || !credentialId.trim()) return undefined;
  const credentialKind = kind as MaterialCredentialKind;
  if (credentialKind === "v5-intake-1") {
    const valid = verifyIntakeCredential(scope, journey, asOf, credentialId);
    return valid ? { kind: credentialKind, id: credentialId, at: valid.at } : undefined;
  }
  const check = rows.find(row => row.type === "v3-experience.material_check" && row.eventId === credentialId && row.occurredAt <= asOf);
  if (!check) return undefined;
  try {
    const payload = JSON.parse(check.payloadJson) as { batch?: unknown; caseId?: unknown; roomId?: unknown; verifiedAt?: unknown };
    if (payload.batch !== scope.batch || payload.caseId !== scope.caseId || payload.roomId !== scope.roomId ||
        typeof payload.verifiedAt !== "number" || !Number.isSafeInteger(payload.verifiedAt) || payload.verifiedAt > check.occurredAt) {
      return undefined;
    }
    return { kind: credentialKind, id: check.eventId, at: check.occurredAt };
  } catch {
    return undefined;
  }
}

function verifyReopenEvidence(
  scope: Scope,
  journey: JourneyRow | undefined,
  rows: readonly DomainEvent[],
  kind: unknown,
  evidenceId: unknown,
  asOf: number,
): { kind: MaterialReopenEvidenceKind; id: string; at: number; sourceKey: string; sourceKeys: string[] } | undefined {
  if (typeof kind !== "string" || !reopenEvidenceKinds.has(kind as MaterialReopenEvidenceKind) ||
      typeof evidenceId !== "string" || !evidenceId.trim()) return undefined;
  const evidenceKind = kind as MaterialReopenEvidenceKind;
  if (evidenceKind === "supplement_receipt") {
    const receipt = rows.find(row => row.type === "v3-experience.material_reopen_receipt" && row.eventId === evidenceId && row.occurredAt <= asOf);
    if (!receipt) return undefined;
    try {
      const payload = JSON.parse(receipt.payloadJson) as { batch?: unknown; caseId?: unknown; roomId?: unknown; sourceKind?: unknown; sourceId?: unknown; sourceAt?: unknown };
      if (payload.batch !== scope.batch || payload.caseId !== scope.caseId || payload.roomId !== scope.roomId ||
          typeof payload.sourceId !== "string" || !payload.sourceId ||
          typeof payload.sourceAt !== "number" || !Number.isSafeInteger(payload.sourceAt) || payload.sourceAt > receipt.occurredAt) {
        return undefined;
      }
      const verifiedSource = verifyReopenSource(scope, journey, payload.sourceKind, payload.sourceId, receipt.occurredAt);
      if (!verifiedSource || verifiedSource.at !== payload.sourceAt) return undefined;
      return {
        kind: evidenceKind,
        id: receipt.eventId,
        at: payload.sourceAt,
        sourceKey: `${verifiedSource.kind}:${verifiedSource.id}`,
        sourceKeys: verifiedSource.sourceKeys,
      };
    } catch {
      return undefined;
    }
  }
  if (!journey) return undefined;
  const keyMap = {
    returned: "returned",
    rephoto: "rephoto",
    client_supply: "clientSupply",
  } as const;
  const targetKey = keyMap[evidenceKind];
  const matched = journey.events.find(event =>
    event.key === targetKey && event.requestId === evidenceId &&
    Number.isSafeInteger(event.at) && event.at >= 0 && event.at <= asOf &&
    (targetKey === "returned"
      ? event.simulatedBy !== "客户代演" && event.simulatedBy !== "顾问代演"
      : !event.simulatedBy));
  if (!matched) return undefined;
  if (evidenceKind === "rephoto" && journey.intakeMaterials?.closeup && journey.intakeMaterials.closeup.submittedAt <= asOf) {
    const closeup = journey.intakeMaterials.closeup;
    if (!closeup.clear ||
        verifyStoredMediaSyntheticIntegrity(scope.roomId, closeup.mediaId)?.verification.assetKind !== "closeup_clear") {
      return undefined;
    }
  }
  const sourceKey = `${evidenceKind}:${evidenceId}`;
  const sourceKeys = matched.mediaId ? [sourceKey, `customer_media:${matched.mediaId}`] : [sourceKey];
  return { kind: evidenceKind, id: evidenceId, at: matched.at, sourceKey, sourceKeys };
}

function isConsumedIntakeMedia(journey: JourneyRow | undefined, mediaId: string): boolean {
  const materials = journey?.intakeMaterials;
  if (!materials) return false;
  return materials.panorama?.mediaId === mediaId ||
    materials.closeup?.mediaId === mediaId ||
    Boolean(materials.confirmation?.evidence?.includes(mediaId));
}

function linkedMediaEventKeys(journey: JourneyRow | undefined, mediaId: string): string[] {
  if (!journey) return [];
  const keys: string[] = [];
  for (const ev of journey.events) {
    if (!ev.requestId || ev.mediaId !== mediaId) continue;
    if (ev.key === "rephoto") keys.push(`rephoto:${ev.requestId}`);
    if (ev.key === "clientSupply") keys.push(`client_supply:${ev.requestId}`);
  }
  return keys;
}

function verifyReopenSource(
  scope: Scope,
  journey: JourneyRow | undefined,
  sourceKind: unknown,
  sourceId: unknown,
  asOf: number,
): { kind: "customer_media" | "returned" | "rephoto" | "client_supply"; id: string; at: number; sourceKeys: string[] } | undefined {
  if (typeof sourceKind !== "string" || typeof sourceId !== "string" || !sourceId.trim()) return undefined;
  if (sourceKind === "customer_media") {
    if (isConsumedIntakeMedia(journey, sourceId)) return undefined;
    const media = getDb().prepare(`
      SELECT g.id, g.created_at
      FROM group_media g
      WHERE g.id=? AND g.room_id=? AND g.uploader_role='customer'
        AND EXISTS (
          SELECT 1 FROM group_messages m, json_each(m.media_ids_json) AS ref
          WHERE m.room_id=g.room_id AND m.sender_role='customer' AND m.visibility='all'
            AND m.recalled_at IS NULL AND m.created_at <= ?
            AND m.sender_stand_in = 'real'
            AND ref.value=g.id
        )
    `).get(sourceId, scope.roomId, asOf) as { id: string; created_at: number } | undefined;
    if (!media || !Number.isSafeInteger(media.created_at) || media.created_at > asOf) return undefined;
    const sourceKey = `customer_media:${media.id}`;
    return { kind: "customer_media", id: media.id, at: media.created_at, sourceKeys: [sourceKey, ...linkedMediaEventKeys(journey, media.id)] };
  }
  if (sourceKind === "returned" || sourceKind === "rephoto" || sourceKind === "client_supply") {
    const ev = verifyReopenEvidence(scope, journey, [], sourceKind, sourceId, asOf);
    return ev ? { kind: sourceKind, id: ev.id, at: ev.at, sourceKeys: ev.sourceKeys } : undefined;
  }
  return undefined;
}

function readTargets(rows: DomainEvent[]) {
  const targets = new Map<string, Target>();
  for (const event of rows) {
    if (event.type === "v3-experience.feedback" || event.type === "v3-experience.invitation") {
      const { messageId } = JSON.parse(event.payloadJson) as { messageId: string };
      if (typeof messageId === "string" && /^MSG-[a-f0-9-]{36}$/i.test(messageId)) {
        targets.set(messageId, { messageId, event, kind: event.type === "v3-experience.feedback" ? "feedback" : "invitation" });
      }
    } else if (event.type === "v3-experience.seen") {
      const { messageId } = JSON.parse(event.payloadJson) as { messageId: string };
      const target = targets.get(messageId);
      if (target) target.seen ??= event;
    }
  }
  return [...targets.values()];
}

export function experienceObservation(roomId: string, reference: string, text: string) {
  const scope = scopeFor(roomId);
  if (!scope) return;
  const allowed = identifyCustomerNeeds(text).labels.filter(label => Object.hasOwn(labels, label));
  write(scope, "observation", reference, { labels: allowed, ruleVersion: customerNeedsRuleVersion });
}

export function experienceTarget(roomId: string, kind: "feedback" | "invitation", messageId: string, timing?: FeedbackTiming) {
  const scope = scopeFor(roomId);
  if (scope) write(scope, kind, messageId, { messageId, ...(timing ? { timing } : {}) });
}

export function customerExperienceTargets(roomId: string) {
  const scope = scopeFor(roomId);
  if (!scope) return undefined;
  return readTargets(replay(scope)).map(({ messageId, kind, seen }) => ({ messageId, kind, seen: Boolean(seen) }));
}

export function confirmExperienceDisplay(roomId: string, messageId: string) {
  const scope = scopeFor(roomId);
  if (!scope || !isMessageVisible(roomId, messageId, "customer")) return false;
  const target = readTargets(replay(scope)).find(item => item.messageId === messageId);
  if (!target) return false;
  if (!target.seen) write(scope, "seen", messageId, { messageId });
  return true;
}

export function experienceRating(roomId: string, requestId: string, invitationId: unknown) {
  const scope = scopeFor(roomId);
  if (!scope) return;
  const invite = readTargets(replay(scope)).find(item => item.kind === "invitation" &&
    item.messageId === invitationId && item.seen && isMessageVisible(roomId, item.messageId, "customer"));
  const linkage = invite ? "invited" : invitationId === undefined ? "independent" : "unverified";
  write(scope, "rating", requestId, { linkage, invitation: invite?.event.eventId ?? null });
}

export function recordExperienceMaterialCheck(roomId: string, requestId: unknown, materialsCount?: unknown) {
  const scope = scopeFor(roomId);
  if (!scope) return fail(404, "当前批次未启用或案件不在演练中");
  if (typeof requestId !== "string" || !UUID_RE.test(requestId)) return fail(400, "核验请求编号无效");
  if (materialsCount !== undefined && (!Number.isInteger(materialsCount) || (materialsCount as number) < 1 || (materialsCount as number) > 20)) {
    return fail(400, "核验材料项数无效");
  }
  const journey = readJourneyRow(roomId);
  if (!journey || !journey.events.some(event => event.key === "joined")) return fail(409, "请先完成入群后再核验材料");
  if (journey.standIn === "adjuster") return fail(403, "顾问代演状态下不得登记材料核验");
  const id = eventIdFor(scope, "material_check", requestId);
  const existing = replay(scope).find(row => row.type === "v3-experience.material_check" && row.eventId === id);
  if (existing) {
    const parsed = JSON.parse(existing.payloadJson) as { materialsCount?: number };
    if ((parsed.materialsCount ?? undefined) !== (materialsCount ?? undefined)) {
      return fail(409, "同一核验请求的材料项数已变化");
    }
    return {
      ok: true as const, idempotent: true,
      credentialKind: "adjuster_material_check" as const, credentialId: existing.eventId, verifiedAt: existing.occurredAt,
    };
  }
  const now = Date.now();
  const payload = {
    batch: scope.batch, caseId: scope.caseId, roomId: scope.roomId, requestId, verifiedAt: now,
    ...(materialsCount !== undefined ? { materialsCount } : {}),
  };
  write(scope, "material_check", requestId, payload, now);
  return {
    ok: true as const, idempotent: false,
    credentialKind: "adjuster_material_check" as const, credentialId: id, verifiedAt: now,
  };
}

export function recordExperienceMaterialReopenReceipt(
  roomId: string,
  requestId: unknown,
  source: { kind: unknown; id: unknown },
) {
  const scope = scopeFor(roomId);
  if (!scope) return fail(404, "当前批次未启用或案件不在演练中");
  if (typeof requestId !== "string" || !UUID_RE.test(requestId)) return fail(400, "补件回执请求编号无效");
  const journey = readJourneyRow(roomId);
  if (!journey || !journey.events.some(event => event.key === "joined")) return fail(409, "请先完成入群后再登记补件回执");
  if (journey.standIn === "adjuster") return fail(403, "顾问代演状态下不得登记补件回执");
  const now = Date.now();
  const rows = replay(scope, now);
  const { consumedReopenEvidences } = replayCaseNeeds(scope, rows, now);
  const verifiedSource = verifyReopenSource(scope, journey, source.kind, source.id, now);
  if (!verifiedSource) return fail(404, "未找到同案有效的补件或退回来源证据");
  const id = eventIdFor(scope, "material_reopen_receipt", requestId);
  const existing = rows.find(row => row.type === "v3-experience.material_reopen_receipt" && row.eventId === id);
  if (existing) {
    const parsed = JSON.parse(existing.payloadJson) as { sourceKind?: string; sourceId?: string };
    if (parsed.sourceKind !== verifiedSource.kind || parsed.sourceId !== verifiedSource.id) {
      return fail(409, "同一补件回执请求的来源证据已变化");
    }
    return {
      ok: true as const, idempotent: true,
      evidenceKind: "supplement_receipt" as const, evidenceId: existing.eventId, at: existing.occurredAt,
    };
  }
  if (verifiedSource.sourceKeys.some(key => consumedReopenEvidences.has(key))) {
    return fail(409, "该补件来源证据已用于重开记录，不能重复包装");
  }
  for (const row of rows) {
    if (row.type !== "v3-experience.material_reopen_receipt") continue;
    const verified = verifyReopenEvidence(scope, journey, rows, "supplement_receipt", row.eventId, now);
    if (verified && verified.sourceKeys.some(key => verifiedSource.sourceKeys.includes(key))) {
      return fail(409, "该补件来源证据已登记补件回执，请直接选用现有回执重开");
    }
  }
  write(scope, "material_reopen_receipt", requestId, {
    batch: scope.batch, caseId: scope.caseId, roomId: scope.roomId, requestId,
    sourceKind: verifiedSource.kind, sourceId: verifiedSource.id, sourceAt: verifiedSource.at, verifiedAt: now,
  }, now);
  return {
    ok: true as const, idempotent: false,
    evidenceKind: "supplement_receipt" as const, evidenceId: id, at: now,
  };
}

interface ResolvedMeta {
  id: string;
  at: number;
  credentialKind: MaterialCredentialKind;
  credentialId: string;
}

interface EpisodeMeta {
  openedBy: string;
  openedAt: number;
  lastTransitionAt: number;
  latestResolved: ResolvedMeta | null;
}

function replayCaseNeeds(scope: Scope, rows: readonly DomainEvent[], asOf: number) {
  const journey = readJourneyRow(scope.roomId);
  const tracker = createNeedEpisodeTracker();
  const episodeMeta = new Map<string, EpisodeMeta>();
  const observationLabels = new Map<string, Label[]>();
  const consumedCredentials = new Set<string>();
  const consumedReopenEvidences = new Set<string>();
  const ordered = [...rows]
    .filter(event => event.occurredAt <= asOf && event.caseId === scope.caseId && event.roomId === scope.roomId)
    .sort((left, right) => left.occurredAt - right.occurredAt);

  for (const event of ordered) {
    if (event.type === "v3-experience.observation") {
      let parsed: { labels?: unknown };
      try {
        parsed = JSON.parse(event.payloadJson) as { labels?: unknown };
      } catch {
        continue;
      }
      if (!Array.isArray(parsed.labels)) continue;
      const valid = parsed.labels.filter((item): item is Label => typeof item === "string" && Object.hasOwn(labels, item));
      observationLabels.set(event.eventId, valid);
      const status = tracker.observe(scope.caseId, event.eventId, event.occurredAt, valid, JSON.stringify([event.occurredAt, valid]));
      if (status === "applied") {
        for (const label of valid) {
          const ep = tracker.episodeOf(scope.caseId, event.eventId, label);
          if (ep && !episodeMeta.has(`${label}:${ep.openedBy}`)) {
            episodeMeta.set(`${label}:${ep.openedBy}`, {
              openedBy: ep.openedBy, openedAt: event.occurredAt, lastTransitionAt: event.occurredAt, latestResolved: null,
            });
          }
        }
      }
      continue;
    }

    if (event.type === "v3-experience.demand_resolved") {
      let payload: {
        batch?: unknown; caseId?: unknown; roomId?: unknown; label?: unknown;
        openedBy?: unknown; credentialKind?: unknown; credentialId?: unknown;
      };
      try {
        payload = JSON.parse(event.payloadJson) as typeof payload;
      } catch {
        continue;
      }
      if (payload.batch !== scope.batch || payload.caseId !== scope.caseId || payload.roomId !== scope.roomId ||
          payload.label !== "materials" || typeof payload.openedBy !== "string" || !HEX64_RE.test(payload.openedBy)) {
        continue;
      }
      if (!observationLabels.get(payload.openedBy)?.includes("materials")) continue;
      const meta = episodeMeta.get(`materials:${payload.openedBy}`);
      if (!meta) continue;
      const cred = verifyMaterialCredential(scope, journey, rows, payload.credentialKind, payload.credentialId, Math.min(asOf, event.occurredAt));
      if (!cred || cred.at < meta.lastTransitionAt) continue;
      const credKey = `${cred.kind}:${cred.id}`;
      if (consumedCredentials.has(credKey)) continue;
      const applied = tracker.applyDisposition(
        scope.caseId, event.eventId, event.occurredAt, "resolved", "materials", payload.openedBy,
        JSON.stringify([event.occurredAt, "resolved", "materials", payload.openedBy, credKey]),
      );
      if (!applied.ok || applied.status !== "applied") continue;
      consumedCredentials.add(credKey);
      meta.lastTransitionAt = event.occurredAt;
      meta.latestResolved = { id: event.eventId, at: event.occurredAt, credentialKind: cred.kind, credentialId: cred.id };
      continue;
    }

    if (event.type === "v3-experience.demand_reopened") {
      let payload: {
        batch?: unknown; caseId?: unknown; roomId?: unknown; label?: unknown;
        openedBy?: unknown; resolvedId?: unknown; evidenceKind?: unknown; evidenceId?: unknown;
      };
      try {
        payload = JSON.parse(event.payloadJson) as typeof payload;
      } catch {
        continue;
      }
      if (payload.batch !== scope.batch || payload.caseId !== scope.caseId || payload.roomId !== scope.roomId ||
          payload.label !== "materials" || typeof payload.openedBy !== "string" || !HEX64_RE.test(payload.openedBy) ||
          typeof payload.resolvedId !== "string" || !HEX64_RE.test(payload.resolvedId)) {
        continue;
      }
      if (!observationLabels.get(payload.openedBy)?.includes("materials")) continue;
      const meta = episodeMeta.get(`materials:${payload.openedBy}`);
      if (!meta?.latestResolved || meta.latestResolved.id !== payload.resolvedId) continue;
      const ev = verifyReopenEvidence(scope, journey, rows, payload.evidenceKind, payload.evidenceId, Math.min(asOf, event.occurredAt));
      if (!ev || ev.at < meta.latestResolved.at) continue;
      if (ev.id === meta.latestResolved.credentialId) continue;
      const evKey = `${ev.kind}:${ev.id}`;
      if (consumedReopenEvidences.has(evKey) || ev.sourceKeys.some(key => consumedReopenEvidences.has(key))) continue;
      const applied = tracker.applyDisposition(
        scope.caseId, event.eventId, event.occurredAt, "reopened", "materials", payload.openedBy,
        JSON.stringify([event.occurredAt, "reopened", "materials", payload.openedBy, payload.resolvedId, evKey]),
      );
      if (!applied.ok || applied.status !== "applied") continue;
      consumedReopenEvidences.add(evKey);
      for (const key of ev.sourceKeys) consumedReopenEvidences.add(key);
      meta.lastTransitionAt = event.occurredAt;
      meta.latestResolved = null;
    }
  }

  return { tracker, summarize: () => tracker.summarize(asOf), episodeMeta, observationLabels, consumedCredentials, consumedReopenEvidences, journey };
}

export function resolveExperienceMaterialDemand(
  roomId: string,
  input: { openedBy: unknown; credentialKind: unknown; credentialId: unknown },
) {
  const scope = scopeFor(roomId);
  if (!scope) return fail(404, "当前批次未启用或案件不在演练中");
  const { openedBy, credentialKind, credentialId } = input;
  if (typeof openedBy !== "string" || !HEX64_RE.test(openedBy)) return fail(400, "原诉求观察编号无效");
  if (typeof credentialKind !== "string" || !materialCredentialKinds.has(credentialKind as MaterialCredentialKind) ||
      typeof credentialId !== "string" || !credentialId.trim()) {
    return fail(400, "缺少有效的材料核验凭证");
  }
  const now = Date.now();
  const rows = replay(scope, now);
  const { tracker, episodeMeta, observationLabels, consumedCredentials, journey } = replayCaseNeeds(scope, rows, now);
  if (!journey) return fail(404, "演练案件不存在");
  if (journey.standIn === "adjuster") return fail(403, "顾问代演状态下不得办结客户诉求");

  const observed = observationLabels.get(openedBy);
  if (!observed) return fail(404, "未找到同批次同案同房间的客户观察记录");
  if (!observed.includes("materials")) return fail(400, "首期仅支持关联补传材料诉求");

  const episode = tracker.episodeOf(scope.caseId, openedBy, "materials");
  const meta = episodeMeta.get(`materials:${openedBy}`);
  if (!episode || !meta) return fail(409, "未找到可办结的补传材料诉求");

  const id = eventIdFor(scope, "demand_resolved", `${openedBy}:${credentialKind}:${credentialId}`);
  const existing = rows.find(row => row.type === "v3-experience.demand_resolved" && row.eventId === id);
  if (existing) {
    if (meta.latestResolved?.id === existing.eventId) {
      return { ok: true as const, idempotent: true, resolvedId: existing.eventId, openedBy, at: existing.occurredAt };
    }
    return fail(409, "该凭证对应的办结周期已结束，重开后须使用新的材料核验凭证");
  }

  if (episode.status !== "open") {
    return fail(409, "该条补传材料诉求已办结，不能重复办结");
  }
  const cred = verifyMaterialCredential(scope, journey, rows, credentialKind, credentialId, now);
  if (!cred) return fail(404, "未找到同批次同案同房间的有效材料核验凭证");
  if (cred.at < meta.lastTransitionAt) return fail(409, "材料核验凭证早于该条诉求当前周期起点");
  const credKey = `${cred.kind}:${cred.id}`;
  if (consumedCredentials.has(credKey)) return fail(409, "该材料核验凭证已被用于其他办结记录");

  write(scope, "demand_resolved", `${openedBy}:${credentialKind}:${credentialId}`, {
    batch: scope.batch, caseId: scope.caseId, roomId: scope.roomId, label: "materials",
    openedBy, credentialKind: cred.kind, credentialId: cred.id, credentialAt: cred.at,
    credentialDigest: sha([cred.kind, cred.id]),
  }, now);
  return { ok: true as const, idempotent: false, resolvedId: id, openedBy, at: now };
}

export function reopenExperienceMaterialDemand(
  roomId: string,
  input: { openedBy: unknown; resolvedId: unknown; evidenceKind: unknown; evidenceId: unknown },
) {
  const scope = scopeFor(roomId);
  if (!scope) return fail(404, "当前批次未启用或案件不在演练中");
  const { openedBy, resolvedId, evidenceKind, evidenceId } = input;
  if (typeof openedBy !== "string" || !HEX64_RE.test(openedBy)) return fail(400, "原诉求观察编号无效");
  if (typeof resolvedId !== "string" || !HEX64_RE.test(resolvedId)) return fail(400, "缺少原办结记录编号");
  if (typeof evidenceKind !== "string" || !reopenEvidenceKinds.has(evidenceKind as MaterialReopenEvidenceKind) ||
      typeof evidenceId !== "string" || !evidenceId.trim()) {
    return fail(400, "缺少有效的重开补充材料证据");
  }
  const now = Date.now();
  const rows = replay(scope, now);
  const { tracker, episodeMeta, observationLabels, consumedReopenEvidences, journey } = replayCaseNeeds(scope, rows, now);
  if (!journey) return fail(404, "演练案件不存在");
  if (journey.standIn === "adjuster") return fail(403, "顾问代演状态下不得重开客户诉求");

  const observed = observationLabels.get(openedBy);
  if (!observed) return fail(404, "未找到同批次同案同房间的客户观察记录");
  if (!observed.includes("materials")) return fail(400, "首期仅支持重开补传材料诉求");

  const episode = tracker.episodeOf(scope.caseId, openedBy, "materials");
  const meta = episodeMeta.get(`materials:${openedBy}`);
  if (!episode || !meta) return fail(409, "未找到对应的补传材料诉求");

  const id = eventIdFor(scope, "demand_reopened", `${openedBy}:${resolvedId}:${evidenceKind}:${evidenceId}`);
  const existing = rows.find(row => row.type === "v3-experience.demand_reopened" && row.eventId === id);
  if (existing) {
    if (episode.status === "open" && meta.lastTransitionAt === existing.occurredAt) {
      return {
        ok: true as const, idempotent: true, reopenedId: existing.eventId, openedBy, resolvedId,
        reopens: episode.reopens, at: existing.occurredAt,
      };
    }
    return fail(409, "该重开记录对应的周期已结束，请关联当前办结记录与新证据");
  }

  if (episode.status !== "resolved" || !meta.latestResolved) {
    return fail(409, "原诉求尚未办结，不能重开");
  }
  if (meta.latestResolved.id !== resolvedId) {
    return fail(409, "原办结记录与当前已办结诉求不匹配");
  }
  if (tracker.activeOf(scope.caseId, "materials")) {
    return fail(409, "当前仍有未办结的同类材料诉求，不能重开原诉求");
  }
  const ev = verifyReopenEvidence(scope, journey, rows, evidenceKind, evidenceId, now);
  if (!ev) return fail(404, "未找到同批次同案同房间的有效补件重开证据");
  if (ev.at < meta.latestResolved.at) return fail(409, "重开证据早于原办结时点");
  if (ev.id === meta.latestResolved.credentialId) return fail(409, "重开证据必须不同于原办结凭证");
  const evKey = `${ev.kind}:${ev.id}`;
  if (consumedReopenEvidences.has(evKey) || ev.sourceKeys.some(key => consumedReopenEvidences.has(key))) {
    return fail(409, "该补件证据已用于重开记录");
  }

  write(scope, "demand_reopened", `${openedBy}:${resolvedId}:${evidenceKind}:${evidenceId}`, {
    batch: scope.batch, caseId: scope.caseId, roomId: scope.roomId, label: "materials",
    openedBy, resolvedId, evidenceKind: ev.kind, evidenceId: ev.id, evidenceAt: ev.at,
    evidenceDigest: sha([ev.kind, ev.id]),
  }, now);
  return {
    ok: true as const, idempotent: false, reopenedId: id, openedBy, resolvedId,
    reopens: episode.reopens + 1, at: now,
  };
}

export function adjusterExperienceMaterials(roomId: string) {
  const scope = scopeFor(roomId);
  if (!scope) return undefined;
  const now = Date.now();
  const rows = replay(scope, now);
  const { tracker, summarize, episodeMeta, consumedCredentials, consumedReopenEvidences, journey } = replayCaseNeeds(scope, rows, now);
  if (!journey) return undefined;
  const summary = summarize();
  const hasOpenMaterials = Boolean(tracker.activeOf(scope.caseId, "materials"));

  const credentials: Array<{ kind: MaterialCredentialKind; id: string; at: number }> = [];
  if (journey.intakeMaterials?.confirmation) {
    const id = intakeConfirmationCredentialId(scope, journey.intakeMaterials.confirmation);
    const verified = verifyMaterialCredential(scope, journey, rows, "v5-intake-1", id, now);
    if (verified && !consumedCredentials.has(`${verified.kind}:${verified.id}`)) credentials.push(verified);
  }
  for (const row of rows) {
    if (row.type !== "v3-experience.material_check") continue;
    const verified = verifyMaterialCredential(scope, journey, rows, "adjuster_material_check", row.eventId, now);
    if (verified && !consumedCredentials.has(`${verified.kind}:${verified.id}`)) credentials.push(verified);
  }

  const reopenEvidences: Array<{ kind: MaterialReopenEvidenceKind; id: string; at: number }> = [];
  const receiptSourceKeys = new Set<string>();
  const seenEvidenceKeys = new Set<string>();
  for (const row of rows) {
    if (row.type !== "v3-experience.material_reopen_receipt") continue;
    const verified = verifyReopenEvidence(scope, journey, rows, "supplement_receipt", row.eventId, now);
    if (!verified || verified.sourceKeys.some(key => consumedReopenEvidences.has(key) || receiptSourceKeys.has(key))) continue;
    if (seenEvidenceKeys.has(`${verified.kind}:${verified.id}`)) continue;
    reopenEvidences.push({ kind: verified.kind, id: verified.id, at: verified.at });
    seenEvidenceKeys.add(`${verified.kind}:${verified.id}`);
    for (const key of verified.sourceKeys) receiptSourceKeys.add(key);
  }
  for (const ev of journey.events) {
    if (!ev.requestId) continue;
    const map = { returned: "returned", rephoto: "rephoto", clientSupply: "client_supply" } as const;
    if (!Object.hasOwn(map, ev.key)) continue;
    const kind = map[ev.key as keyof typeof map];
    const verified = verifyReopenEvidence(scope, journey, rows, kind, ev.requestId, now);
    if (!verified) continue;
    if (seenEvidenceKeys.has(`${verified.kind}:${verified.id}`)) continue;
    if (verified.sourceKeys.some(key => consumedReopenEvidences.has(key) || receiptSourceKeys.has(key))) continue;
    reopenEvidences.push({ kind: verified.kind, id: verified.id, at: verified.at });
    seenEvidenceKeys.add(`${verified.kind}:${verified.id}`);
    for (const key of verified.sourceKeys) receiptSourceKeys.add(key);
  }

  const mediaRows = getDb().prepare(`
    SELECT id, created_at FROM group_media
    WHERE room_id=? AND uploader_role='customer'
    ORDER BY created_at ASC
  `).all(scope.roomId) as Array<{ id: string; created_at: number }>;
  const reopenSources: Array<{ kind: "customer_media"; id: string; at: number }> = [];
  for (const row of mediaRows) {
    const key = `customer_media:${row.id}`;
    if (consumedReopenEvidences.has(key) || receiptSourceKeys.has(key)) continue;
    const verified = verifyReopenSource(scope, journey, "customer_media", row.id, now);
    if (!verified || verified.kind !== "customer_media") continue;
    if (verified.sourceKeys.some(k => consumedReopenEvidences.has(k) || receiptSourceKeys.has(k))) continue;
    reopenSources.push({ kind: "customer_media", id: verified.id, at: verified.at });
  }

  return {
    demands: summary.episodes.filter(ep => ep.label === "materials").map(ep => {
      const meta = episodeMeta.get(`materials:${ep.openedBy}`);
      const eligibleCredentials = ep.status === "open" && meta
        ? credentials.filter(c => c.at >= meta.lastTransitionAt) : [];
      const canReopen = ep.status === "resolved" && Boolean(meta?.latestResolved) && !hasOpenMaterials;
      const eligibleReopenEvidences = canReopen && meta?.latestResolved
        ? reopenEvidences.filter(ev => ev.at >= meta.latestResolved!.at && ev.id !== meta.latestResolved!.credentialId) : [];
      const eligibleReopenSources = canReopen && meta?.latestResolved
        ? reopenSources.filter(src => src.at >= meta.latestResolved!.at) : [];
      return {
        openedBy: ep.openedBy,
        at: meta?.openedAt ?? ep.evidence[0]?.at ?? 0,
        status: ep.status,
        followUps: ep.followUps,
        reopens: ep.reopens,
        resolvedId: meta?.latestResolved?.id ?? null,
        eligibleCredentials,
        eligibleReopenEvidences,
        eligibleReopenSources,
      };
    }),
    credentials,
    reopenEvidences,
    reopenSources,
  };
}

const evidence = (event: DomainEvent) => ({ id: event.eventId, at: event.occurredAt });
const rate = (numerator: number, denominator: number) => ({ numerator, denominator });

export function improvementEvidence(roomId: string, now: number) {
  const scope = scopeFor(roomId);
  if (!scope) return [];
  const rows = replay(scope, now);
  const observations = rows.filter(row => row.type === "v3-experience.observation")
    .map(row => ({ ...evidence(row), kind: "客户观察" as const, timing: null as FeedbackTiming | null }));
  const feedback = readTargets(rows).filter(target => target.kind === "feedback").map(({ event }) => {
    const timing = (JSON.parse(event.payloadJson) as { timing?: FeedbackTiming }).timing;
    const verified = timing && Number.isSafeInteger(timing.promisedAt) && timing.promisedAt > 0 &&
      Number.isSafeInteger(timing.dueAt) && [60_000, 120_000, 300_000].includes(timing.dueAt - timing.promisedAt) &&
      Number.isSafeInteger(timing.sentAt) && timing.sentAt >= timing.promisedAt && timing.sentAt <= event.occurredAt;
    return { ...evidence(event), kind: "反馈发送" as const, timing: verified ? timing : null };
  });
  return [...observations, ...feedback];
}

export function managerExperience(batch: string, rooms: { room_id: string; pack_id: string }[], asOf: number) {
  if (!events || enabledBatch !== batch || process.env.CLAIM_V3_EXPERIENCE_BATCH !== batch) return undefined;
  const cases = rooms.map(({ room_id, pack_id }) => {
    const scope = scopeFor(room_id);
    if (!scope || scope.caseId !== pack_id) throw new Error("体验证据案件不匹配");
    const rows = replay(scope, asOf);
    const observations = rows.filter(event => event.type === "v3-experience.observation");
    const { summarize, episodeMeta } = replayCaseNeeds(scope, rows, asOf);
    const summary = summarize();
    const targets = readTargets(rows);
    const grade = rows.find(event => event.type === "v3-experience.rating");
    const linkage: unknown = grade && JSON.parse(grade.payloadJson).linkage;
    const rating = grade ? { ...evidence(grade), linkage: linkage === "invited" || linkage === "independent" ? linkage : "unverified" } : null;
    return {
      id: pack_id,
      observed: observations.length,
      needs: (Object.keys(labels) as Label[]).flatMap(label => {
        const episodes = summary.episodes.filter(ep => ep.label === label);
        if (!episodes.length) return [];
        const allEvidence = episodes
          .flatMap(ep => ep.evidence.map(ev => ({
            id: ev.eventId,
            at: ev.at,
            kind: ev.kind === "message" ? "observation" as const : ev.kind,
          })))
          .sort((a, b) => a.at - b.at);
        return [{
          label: labels[label],
          demands: episodes.length,
          open: episodes.filter(ep => ep.status === "open").length,
          resolved: episodes.filter(ep => ep.status === "resolved").length,
          followUps: episodes.reduce((sum, ep) => sum + ep.followUps, 0),
          reopens: episodes.reduce((sum, ep) => sum + ep.reopens, 0),
          evidence: allEvidence,
          episodes: episodes.map(ep => {
            const meta = episodeMeta.get(`${label}:${ep.openedBy}`);
            return {
              openedBy: ep.openedBy,
              status: ep.status,
              followUps: ep.followUps,
              reopens: ep.reopens,
              resolvedBy: meta?.latestResolved ? {
                id: meta.latestResolved.id,
                at: meta.latestResolved.at,
                credentialKind: meta.latestResolved.credentialKind,
              } : null,
              evidence: ep.evidence.map(ev => ({
                id: ev.eventId,
                at: ev.at,
                kind: ev.kind === "message" ? "observation" as const : ev.kind,
              })),
            };
          }),
        }];
      }),
      feedback: targets.filter(item => item.kind === "feedback").map(item => ({ sent: evidence(item.event), read: item.seen ? evidence(item.seen) : null })),
      invitations: targets.filter(item => item.kind === "invitation").map(item => ({ eligible: evidence(item.event), delivered: item.seen ? evidence(item.seen) : null })),
      rating,
    };
  });
  const observed = cases.filter(row => row.observed > 0).length;
  const feedback = cases.flatMap(row => row.feedback);
  const invitations = cases.flatMap(row => row.invitations);
  const delivered = invitations.filter(item => item.delivered);
  return {
    cases,
    totals: {
      observationCoverage: rate(observed, cases.length),
      needs: (Object.values(labels)).map(label => ({ label, ...rate(cases.filter(row => row.needs.some(need => need.label === label)).length, observed) })),
      demandCounts: (Object.keys(labels) as Label[]).map(key => {
        const label = labels[key];
        const matching = cases.flatMap(row => row.needs.filter(need => need.label === label));
        return {
          key,
          label,
          cases: rate(matching.length, observed),
          demands: matching.reduce((sum, item) => sum + item.demands, 0),
          open: matching.reduce((sum, item) => sum + item.open, 0),
          resolved: matching.reduce((sum, item) => sum + item.resolved, 0),
          followUps: matching.reduce((sum, item) => sum + item.followUps, 0),
          reopens: matching.reduce((sum, item) => sum + item.reopens, 0),
        };
      }),
      feedbackRead: rate(feedback.filter(item => item.read).length, feedback.length),
      invitationDelivery: rate(delivered.length, invitations.length),
      invitedRating: rate(cases.filter(row => row.rating?.linkage === "invited").length, delivered.length),
      independentRatings: cases.filter(row => row.rating?.linkage === "independent").length,
    },
  };
}
