import { createHash } from "node:crypto";
import { openDomainEvents, type DomainEvent } from "../core/domain-events";
import { customerNeedsRuleVersion, identifyCustomerNeeds, type CustomerNeed } from "../learning/customer-needs";
import { getDb } from "../store";
import { isMessageVisible } from "./store";

const labels = {
  progress: "案件进度", materials: "补传材料", payment: "赔款与账单",
  inspection: "查勘与定损", repair: "维修安排", follow_up: "联系与跟进",
} as const satisfies Partial<Record<CustomerNeed, string>>;
type Label = keyof typeof labels;
type Kind = "observation" | "feedback" | "invitation" | "seen" | "rating";
type Scope = { caseId: string; roomId: string; batch: string };
type Target = { kind: "feedback" | "invitation"; messageId: string; event: DomainEvent; seen?: DomainEvent };
export type FeedbackTiming = { promisedAt: number; dueAt: number; sentAt: number };
let enabledBatch: string | undefined;
let events: ReturnType<typeof openDomainEvents> | undefined;

export function initV3Experience(batch: string | undefined) {
  enabledBatch = batch && process.env.CLAIM_V3_EXPERIENCE_BATCH === batch ? batch : undefined;
  events = enabledBatch ? openDomainEvents(getDb()) : undefined;
}

function scopeFor(roomId: string) {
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

function write(scope: Scope, kind: Kind, reference: string, payload: object) {
  const id = createHash("sha256").update(JSON.stringify([scope.batch, scope.roomId, kind, reference])).digest("hex");
  events!.append({ eventId: id, caseId: scope.caseId, roomId: scope.roomId, type: `v3-experience.${kind}`,
    source: "v3-experience-v1", payloadJson: JSON.stringify(payload), idempotencyKey: id, occurredAt: Date.now(), traceId: id });
}

function replay(scope: Scope, asOf = Date.now()) {
  return events!.replay(scope.caseId, scope.roomId).filter(event =>
    event.source === "v3-experience-v1" && /^[a-f0-9]{64}$/.test(event.eventId) && event.occurredAt <= asOf);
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
    const targets = readTargets(rows);
    const grade = rows.find(event => event.type === "v3-experience.rating");
    const linkage: unknown = grade && JSON.parse(grade.payloadJson).linkage;
    const rating = grade ? { ...evidence(grade), linkage: linkage === "invited" || linkage === "independent" ? linkage : "unverified" } : null;
    return {
      id: pack_id,
      observed: observations.length,
      needs: (Object.keys(labels) as Label[]).flatMap(label => {
        const matching = observations.filter(event => (JSON.parse(event.payloadJson) as { labels: string[] }).labels.includes(label));
        return matching.length ? [{ label: labels[label], followUps: matching.length - 1, evidence: matching.map(evidence) }] : [];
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
      feedbackRead: rate(feedback.filter(item => item.read).length, feedback.length),
      invitationDelivery: rate(delivered.length, invitations.length),
      invitedRating: rate(cases.filter(row => row.rating?.linkage === "invited").length, delivered.length),
      independentRatings: cases.filter(row => row.rating?.linkage === "independent").length,
    },
  };
}
