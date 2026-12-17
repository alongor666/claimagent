import { createHash } from "node:crypto";
import { validPlatformSession, type PlatformSession } from "./v3-access-identity";
import { readPrivateV3Config } from "./v3-improvement-access";
import { experienceEvents } from "./v3-experience-evidence";

const source = "v3-script-policy-v1";
const hashShape = /^[a-f0-9]{64}$/;
const refShape = /^[A-Za-z0-9_-]{8,80}$/;
export const scriptCaseId = (value: unknown): value is string => typeof value === "string" && /^(0[1-9]|10)$/.test(value);
export const scriptHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const validHash = (value: unknown): value is string => typeof value === "string" && hashShape.test(value);

interface Assignment {
  id: string;
  organization: string;
  proposer: string;
  seat: string;
}
export interface ScriptPolicy {
  batch: string;
  generation: number;
  notBefore: number;
  expiresAt: number;
  session: PlatformSession;
  roles: { business: string; compliance: string; publisher: string };
  cases: Assignment[];
  digest: string;
  approvalRef: string;
  disabled: boolean;
}
type Roles = ScriptPolicy["roles"];
type PolicyRecord = { generation: number; digest: string; active: boolean; cases?: Assignment[] };
type Announcement = { status: "已发布"; receiptRef: string; announcementDigest: string; publishedAt: number };

function validRoles(value: unknown): value is Roles {
  if (!value || typeof value !== "object") return false;
  const { business, compliance, publisher } = value as Partial<Roles>;
  const roles = [business, compliance, publisher];
  return roles.every(validHash) && new Set(roles).size === roles.length;
}

function validAssignments(value: unknown, roles: Roles): value is Assignment[] {
  if (!Array.isArray(value) || !value.length || value.length > 10) return false;
  const ids = new Set<string>();
  const approvers = Object.values(roles);
  for (const assignment of value) {
    if (!assignment || !scriptCaseId(assignment.id) || ids.has(assignment.id) ||
        !validHash(assignment.organization) || !validHash(assignment.proposer) || !validHash(assignment.seat) ||
        approvers.includes(assignment.proposer)) return false;
    ids.add(assignment.id);
  }
  return true;
}

export function readScriptPolicy(batch: string | undefined, now = Date.now()): ScriptPolicy | null {
  const path = process.env.CLAIM_V3_SCRIPT_CONFIG;
  if (!batch || !path || process.env.CLAIM_ENV === "prod") return null;
  const policyFile = readPrivateV3Config(path);
  const receiptFile = readPrivateV3Config(path + ".review.json");
  if (!policyFile || !receiptFile) return null;
  try {
    const config = JSON.parse(policyFile.toString("utf8"));
    const receipt = JSON.parse(receiptFile.toString("utf8"));
    const { generation, notBefore, expiresAt, session, roles, cases, configuredBy, reviewer, disabled = false } = config;
    const { approvalRef, reviewedBy, reviewedAt, policyDigest } = receipt;
    const digest = createHash("sha256").update(policyFile).digest("hex");
    if (config.batch !== batch || !Number.isSafeInteger(generation) || generation < 1 ||
        !Number.isSafeInteger(notBefore) || notBefore <= 0 || !Number.isSafeInteger(expiresAt) ||
        notBefore > now || expiresAt <= notBefore || (!disabled && expiresAt <= now) ||
        typeof disabled !== "boolean" || !validPlatformSession(session) ||
        !validRoles(roles) || !validAssignments(cases, roles) ||
        !validHash(configuredBy) || !validHash(reviewer) ||
        configuredBy === reviewer || reviewedBy !== reviewer ||
        Object.values(roles).includes(reviewer) || cases.some(row => row.proposer === reviewer) ||
        !Number.isSafeInteger(reviewedAt) || reviewedAt <= 0 || reviewedAt > now ||
        typeof approvalRef !== "string" || !refShape.test(approvalRef) || policyDigest !== digest) return null;
    return { batch, generation, notBefore, expiresAt, session, roles, cases, digest, approvalRef, disabled };
  } catch {
    return null;
  }
}

// 调用方在同一写事务内复核授权和执行动作。事件中的最高代次跨进程重启保留。
export function enforceScriptPolicy(batch: string, candidate: ScriptPolicy | null, now: number): ScriptPolicy | null {
  const caseId = "script-policy";
  const events = experienceEvents(batch);
  if (!events) return null;
  const history = events.replay(caseId, batch).filter(event => event.source === source)
    .map(event => JSON.parse(event.payloadJson) as PolicyRecord);
  const current = history.at(-1);
  if (candidate && current && candidate.generation < current.generation) return null;
  const assignedOrganizations = new Map(history.flatMap(record => (record.cases ?? []).map(row => [row.id, row.organization] as const)));
  const changedOrganization = candidate?.cases.some(row => assignedOrganizations.has(row.id) &&
    assignedOrganizations.get(row.id) !== row.organization);

  const record = (state: PolicyRecord, policy: ScriptPolicy | null) => {
    const id = scriptHash([source, batch, state.generation, state.active]);
    events.append({
      eventId: id, idempotencyKey: id, caseId, roomId: batch, traceId: id, source,
      type: source + (state.active ? ".activate" : ".revoke"), occurredAt: now,
      payloadJson: JSON.stringify({
        ...state,
        ...(policy ? { approvalRef: policy.approvalRef, notBefore: policy.notBefore, expiresAt: policy.expiresAt,
          roles: policy.roles, cases: policy.cases } : {}),
        notice: state.active ? "待发布" : "撤权待通知",
      }),
    });
  };
  if (!candidate || changedOrganization || candidate.batch !== batch || candidate.notBefore > now ||
      (!candidate.disabled && candidate.expiresAt <= now) ||
      (current && candidate.generation === current.generation && candidate.digest !== current.digest)) {
    if (current?.active) record({ ...current, active: false }, null);
    return null;
  }
  if (current && candidate.generation === current.generation) return current.active && !candidate.disabled ? candidate : null;
  record({ generation: candidate.generation, digest: candidate.digest, active: !candidate.disabled }, candidate);
  return candidate.disabled ? null : candidate;
}

// 维护入口收到 WorkBuddy 可回读的发布记录后，才可登记与配置摘要绑定的回执。
export function scriptAnnouncement(policy: ScriptPolicy, now: number) {
  const pending = { status: "待发布", generation: policy.generation } as const;
  const events = experienceEvents(policy.batch);
  if (!events) return pending;
  const caseId = "script-policy";
  const id = scriptHash([source, "notice", policy.batch, policy.generation, policy.digest]);
  const history = events.replay(caseId, policy.batch);
  const verified = history.some(row => {
    if (row.source !== source) return false;
    const record = JSON.parse(row.payloadJson) as PolicyRecord;
    return record.generation === policy.generation && record.digest === policy.digest && record.active === !policy.disabled;
  });
  if (!verified) return pending;
  const previous = history.find(row => row.eventId === id);
  if (previous) return { generation: policy.generation, ...JSON.parse(previous.payloadJson) as Announcement };
  const receipt = readPrivateV3Config(process.env.CLAIM_V3_SCRIPT_CONFIG + ".notice.json");
  if (!receipt) return pending;
  try {
    const data = JSON.parse(receipt.toString("utf8"));
    const { policyDigest, announcementDigest, publishedAt, receiptRef } = data;
    if (policyDigest !== policy.digest || data.generation !== policy.generation || !validHash(announcementDigest) ||
        typeof receiptRef !== "string" || !refShape.test(receiptRef) || !Number.isSafeInteger(publishedAt) ||
        publishedAt < policy.notBefore || publishedAt > now) return pending;
    const notice: Announcement = { status: "已发布", receiptRef, announcementDigest, publishedAt };
    events.append({ eventId: id, idempotencyKey: id, traceId: id, caseId, roomId: policy.batch,
      source: source + "-notice", type: "script.notice.published", occurredAt: now, payloadJson: JSON.stringify(notice) });
    return { generation: policy.generation, ...notice };
  } catch {
    return pending;
  }
}
