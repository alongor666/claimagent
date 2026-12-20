import { createHash } from "node:crypto";
import { getDb } from "../store";
import type { DomainEvent } from "../core/domain-events";
import { inGroupTransaction } from "./store";
import { improvementEvidence, openExperienceCase } from "./v3-experience-evidence";
import { readImprovementGrant, type ImprovementGrant } from "./v3-improvement-access";

const source = "v3-improvement-v1";
const ref = /^[a-f0-9]{64}$/;
const requestRef = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const definitions = {
  service: { label: "服务", action: "核实办理进展，在约定时间前向客户发送具体反馈" },
  policy: { label: "制度", action: "核对办理流程与制度要求，将差异和建议交责任岗位评估" },
  authority: { label: "授权", action: "核对案件的授权边界，将缺口交有权岗位处理" },
} as const;
type Category = keyof typeof definitions;
type Room = { room_id: string; pack_id: string; adjuster: string };
type Proof = ReturnType<typeof improvementEvidence>[number];
type State = "assigned" | "submitted" | "reviewed";
type Sample = { numerator: number; denominator: 1; evidenceId: string; dueAt: number; sentAt: number };
type Assessment = {
  outcome: "已达标" | "未达标" | "待取证" | "跟进已核对，处置待核查";
  baseline: Sample | null; followup: Sample | null; deadlineMet: boolean | null;
};
type RecordView = {
  id: string; category: Category; evidenceId: string; baselineId: string | null; followupId: string | null;
  dueAt: number; createdAt: number; submittedAt: number | null; reviewedAt: number | null;
  state: State; assessment: Assessment | null;
};
type Entry = { view: RecordView; owner: string; actor: string; approval: string; policyDigest: string; inputDigest: string };
type Mutation = { status: number; error: string } | { id: string };

const sha = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const bad = (status: number, error: string) => ({ status, error });
const validRef = (value: unknown): value is string => typeof value === "string" && ref.test(value);

function readEntries(scope: NonNullable<ReturnType<typeof openExperienceCase>>) {
  return scope.events.replay(scope.caseId, scope.roomId)
    .filter(row => row.source === source && validRef(row.eventId))
    .map(row => ({ id: row.eventId, entry: JSON.parse(row.payloadJson) as Entry }));
}

function recordsOf(entries: ReturnType<typeof readEntries>) {
  const latest = new Map<string, Entry>();
  for (const { entry } of entries) latest.set(entry.view.id, entry);
  return latest;
}

function evidenceView(room: Room, batch: string, now: number, actor?: string) {
  const scope = openExperienceCase(room.room_id);
  if (!scope || scope.batch !== batch || scope.caseId !== room.pack_id) return undefined;
  const records = [...recordsOf(readEntries(scope)).values()]
    .filter(entry => !actor || entry.owner === actor)
    .map(entry => entry.view);
  return { id: room.pack_id, evidence: improvementEvidence(room.room_id, now), records };
}

export function managerImprovements(batch: string, actor: string, rooms: Room[], now: number) {
  const grant = readImprovementGrant(batch, now);
  if (!grant) return undefined;
  return {
    canWrite: grant.managerHash === actor,
    categories: definitions,
    cases: rooms.flatMap(room => {
      const view = evidenceView(room, batch, now);
      return view ? [view] : [];
    }),
  };
}

export function advisorImprovements(roomId: string, actor: string, batch: string | undefined) {
  const grant = readImprovementGrant(batch);
  if (!grant) return undefined;
  const room = getDb().prepare(`SELECT v.room_id,v.pack_id,v.adjuster FROM group_v3_rooms v
    WHERE v.room_id=? AND v.batch=? AND v.active=1 AND (v.adjuster=?
      OR EXISTS (SELECT 1 FROM group_v3_room_members m
        WHERE m.room_id=v.room_id AND m.role='adjuster' AND m.actor=?))`)
    .get(roomId, grant.batch, actor, actor) as Room | undefined;
  if (!room) return undefined;
  const view = evidenceView(room, grant.batch, Date.now(), room.adjuster);
  if (!view) return undefined;
  return { categories: definitions, ...view, evidence: view.evidence.filter(item => item.timing) };
}

function assess(record: RecordView, baseline: Proof | undefined, followup: Proof | undefined): Assessment {
  const sample = (proof: Proof | undefined): Sample | null => proof?.timing
    ? { evidenceId: proof.id, dueAt: proof.timing.dueAt, sentAt: proof.timing.sentAt,
      numerator: Number(proof.timing.sentAt <= proof.timing.dueAt), denominator: 1 }
    : null;
  const before = baseline?.timing;
  const after = followup?.timing;
  const matched = before && after && before.dueAt - before.promisedAt === after.dueAt - after.promisedAt;
  const current = matched ? sample(followup) : null;
  const deadlineMet = after ? after.sentAt <= record.dueAt : null;
  const outcome = current === null ? "待取证"
    : record.category !== "service" ? "跟进已核对，处置待核查"
      : current.numerator === 1 && deadlineMet ? "已达标" : "未达标";
  return { baseline: sample(baseline), followup: current, deadlineMet, outcome };
}

type Command =
  | { action: "register"; requestId: string; caseId: string; category: Category; evidenceId: string; baselineId: string | null; minutes: number }
  | { action: "report"; requestId: string; id: string; evidenceId: string | null }
  | { action: "review"; requestId: string; caseId: string; id: string };

function parse(body: Record<string, unknown>, owner: "manager" | "advisor"): Command | null {
  const { action, requestId, caseId, id, category, evidenceId, baselineId, minutes } = body;
  if (typeof requestId !== "string" || !requestRef.test(requestId)) return null;
  if (owner === "advisor") {
    return action === "report" && validRef(id) && (evidenceId === null || validRef(evidenceId))
      ? { action, requestId, id, evidenceId } : null;
  }
  if (typeof caseId !== "string" || !/^(0[1-9]|10)$/.test(caseId)) return null;
  if (action === "review") return validRef(id) ? { action, requestId, caseId, id } : null;
  if (action !== "register" || typeof category !== "string" || !Object.hasOwn(definitions, category) ||
      !validRef(evidenceId) || (baselineId !== null && !validRef(baselineId)) ||
      typeof minutes !== "number" || ![10, 30, 60].includes(minutes)) return null;
  return { action, requestId, caseId, category: category as Category, evidenceId, baselineId, minutes };
}

function change(grant: ImprovementGrant, room: Room, actor: string, command: Command, now: number): Mutation {
  const scope = openExperienceCase(room.room_id);
  if (!scope || scope.batch !== grant.batch || scope.caseId !== room.pack_id) return bad(403, "当前案件无整改权限");
  const entries = readEntries(scope);
  const id = sha([source, scope.batch, scope.roomId, actor, command.requestId]);
  const inputDigest = sha(command);
  const retry = entries.find(row => row.id === id)?.entry;
  if (retry) {
    return retry.inputDigest === inputDigest && retry.owner === room.adjuster
      ? { id: retry.view.id } : bad(409, "同一请求的办理内容已变化");
  }
  const evidence = improvementEvidence(room.room_id, now);
  const getProof = (value: string | null) => evidence.find(item => item.id === value);
  let view: RecordView;
  if (command.action === "register") {
    const dueAt = now + command.minutes * 60_000;
    if (dueAt > grant.expiresAt) return bad(409, "截止时点超出本批授权期限");
    if (!getProof(command.evidenceId) || (command.baselineId && !getProof(command.baselineId)?.timing)) {
      return bad(404, "未找到本案对应证据");
    }
    view = { id, category: command.category, evidenceId: command.evidenceId, baselineId: command.baselineId,
      followupId: null, dueAt, createdAt: now, state: "assigned", submittedAt: null, reviewedAt: null, assessment: null };
  } else {
    const existing = recordsOf(entries).get(command.id);
    if (!existing || existing.owner !== room.adjuster) return bad(404, "未找到本人承办的本案整改");
    const prior = existing.view;
    if (command.action === "report") {
      if (prior.state !== "assigned" && prior.assessment?.outcome !== "待取证") return bad(409, "当前阶段不能回填");
      const proof = getProof(command.evidenceId);
      if (command.evidenceId && (!proof?.timing || proof.timing.promisedAt < prior.createdAt ||
          proof.id === prior.baselineId)) return bad(404, "未找到整改登记后的本案发送证据");
      view = { ...prior, followupId: command.evidenceId, state: "submitted", submittedAt: now, reviewedAt: null, assessment: null };
    } else {
      if (prior.state !== "submitted") return bad(409, "请在顾问回填后复验");
      view = { ...prior, state: "reviewed", reviewedAt: now,
        assessment: assess(prior, getProof(prior.baselineId), getProof(prior.followupId)) };
    }
  }
  const event: DomainEvent = { eventId: id, idempotencyKey: id, traceId: view.id, caseId: scope.caseId,
    roomId: scope.roomId, type: source + "." + command.action, source, occurredAt: now,
    payloadJson: JSON.stringify({ view, owner: room.adjuster, actor, approval: grant.approvalRef,
      policyDigest: grant.policyDigest, inputDigest } satisfies Entry) };
  scope.events.append(event);
  return { id: view.id };
}

export function mutateImprovement(context: { batch?: string; actor: string; role: "manager" | "advisor"; roomId?: string },
  body: Record<string, unknown>): Mutation {
  const { batch, actor, role, roomId } = context;
  const command = parse(body, role);
  if (!command) return bad(400, "整改操作或字段无效");
  return inGroupTransaction(() => {
    const now = Date.now();
    const grant = readImprovementGrant(batch, now);
    if (!grant || (role === "manager" && actor !== grant.managerHash)) return bad(403, "当前会话无整改写入权限");
    const query = command.action === "report"
      ? `SELECT v.room_id,v.pack_id,v.adjuster FROM group_v3_rooms v
        WHERE v.batch=? AND v.active=1 AND v.room_id=? AND (v.adjuster=?
          OR EXISTS (SELECT 1 FROM group_v3_room_members m
            WHERE m.room_id=v.room_id AND m.role='adjuster' AND m.actor=?))`
      : "SELECT room_id,pack_id,adjuster FROM group_v3_rooms WHERE batch=? AND active=1 AND pack_id=?";
    const room = getDb().prepare(query).get(grant.batch,
      ...(command.action === "report" ? [roomId ?? "", actor, actor] : [command.caseId])) as Room | undefined;
    return room ? change(grant, room, actor, command, now) : bad(404, "未找到办案范围内的合成案件");
  });
}
