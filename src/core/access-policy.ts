import type { ClaimEnv } from "./ports";

/** ADR 0020（proposed）既有已开页面与订阅撤权传播上限（毫秒）；写操作与新请求撤权后即刻拒绝。 */
export const READ_REVOCATION_GRACE_MS = 6_000;

export type AccessChannel = "read" | "write" | "attachment" | "export" | "subscribe";
export type SessionContext = "new_request" | "existing_page" | "existing_subscription";
export type SessionType = "human_formal" | "human_temporary" | "service_token" | "model_runtime" | "anonymous";
export type AccountStatus = "active" | "disabled" | "offboarded";
export type AuthoritativeResourceKind = "org_board" | "case" | "review_task" | "script" | "auth_request" | "service_target" | "model_tool";
export type AccessRole =
  | "adjuster" | "manager_readonly" | "manager_improvement" | "risk_reviewer" | "quality_reviewer"
  | "script_business_reviewer" | "script_compliance_reviewer" | "script_publisher"
  | "auth_admin" | "auth_reviewer" | "service_account" | "model";

export type AccessAction =
  | "case.read" | "case.service_action" | "case.reassign" | "case.underwrite_approve" | "case.payout"
  | "manager.summary_read" | "manager.drilldown_read" | "manager.customer_verbatim_read" | "manager.attachment_read" | "manager.export"
  | "improvement.evidence_read" | "improvement.register" | "improvement.dispatch" | "improvement.verify" | "policy.modify_formal" | "auth.modify_list"
  | "review.read" | "review.risk_decide" | "review.quality_decide"
  | "script.business_review" | "script.compliance_review" | "script.publish" | "script.withdraw" | "script.restore" | "script.consume"
  | "auth.grant_read" | "auth.grant_apply" | "auth.grant_review" | "auth.grant_execute" | "auth.grant_revoke" | "auth.grant_expire"
  | "service.task_read" | "service.task_write" | "service.projection_read" | "service.projection_write"
  | "model.readonly_tool" | "model.generate_suggestion";

export type AccessReasonCode =
  | "ALLOW" | "IDENTITY_SOURCE_UNAVAILABLE" | "IDENTITY_MISSING" | "ACCOUNT_INACTIVE" | "SESSION_INVALID"
  | "SESSION_TYPE_MISMATCH" | "GRANT_MISSING" | "POLICY_VERSION_MISSING" | "POLICY_VERSION_INACTIVE"
  | "GRANT_NOT_EFFECTIVE" | "GRANT_EXPIRED" | "GRANT_REVOKED_WRITE_IMMEDIATE" | "GRANT_REVOKED_NEW_REQUEST"
  | "GRANT_REVOKED_CLOCK_UNTRUSTED" | "GRANT_REVOKED_READ_GRACE_EXCEEDED" | "ENV_MISMATCH" | "ORG_SCOPE_MISMATCH"
  | "BATCH_SCOPE_MISMATCH" | "RESOURCE_OWNERSHIP_MISMATCH" | "ROLE_NOT_GRANTED" | "CHANNEL_NOT_ALLOWED"
  | "ACTION_NOT_ALLOWED" | "CASE_NOT_ASSIGNED" | "STAGE_ACTION_NOT_ALLOWED" | "CROSS_CASE_GRANT_FORBIDDEN"
  | "MANAGER_VERBATIM_CLOSED" | "MANAGER_ATTACHMENT_CLOSED" | "MANAGER_EXPORT_CLOSED" | "SELF_REVIEW_FORBIDDEN"
  | "REVIEW_NOT_ASSIGNED" | "CROSS_GATEKEEPER_FORBIDDEN" | "SCRIPT_SUBMITTER_MISSING" | "SCRIPT_DUAL_REVIEW_SAME_ACTOR"
  | "SCRIPT_REVIEW_INCOMPLETE" | "SCRIPT_VERSION_MISMATCH" | "SCRIPT_SCOPE_MISMATCH" | "SCRIPT_IMMUTABLE_VERSION"
  | "SCRIPT_VERSION_NOT_CONSUMABLE" | "SCRIPT_NO_APPROVED_BASELINE" | "AUTH_SELF_APPROVAL_FORBIDDEN"
  | "AUTH_DUAL_REVIEW_REQUIRED" | "AUTH_APPROVAL_MISMATCH" | "AUTH_APPROVAL_EVIDENCE_REQUIRED"
  | "AUTH_SCOPE_ESCALATION_FORBIDDEN" | "AUTH_BUSINESS_PROXY_FORBIDDEN" | "SERVICE_ACCOUNT_HUMAN_SESSION_FORBIDDEN"
  | "SERVICE_TARGET_NOT_ALLOWED" | "MODEL_WRITE_FORBIDDEN" | "MODEL_APPROVAL_FORBIDDEN"
  | "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN" | "UNKNOWN_POLICY_CELL_DENIED";

export interface EstablishedSessionProof {
  readonly sessionId: string; readonly kind: "page" | "subscription"; readonly actorKey: string; readonly establishedAt: number;
  readonly env: ClaimEnv; readonly orgId: string; readonly batchId: string; readonly resourceRef: string;
}
export interface PlatformIdentity {
  readonly actorKey: string; readonly accountStatus: AccountStatus; readonly sessionType: SessionType;
  readonly sessionValid: boolean; readonly sessionEnv: ClaimEnv; readonly platformOrgIds: readonly string[];
  readonly platformAdmin?: boolean; readonly hasPagePermission?: boolean;
}
export interface ClaimGrant {
  readonly actorKey: string; readonly policyVersion: string; readonly env: ClaimEnv;
  readonly roles: readonly AccessRole[]; readonly orgIds: readonly string[]; readonly batchIds: readonly string[];
  readonly notBefore: number; readonly expiresAt: number; readonly revoked?: boolean; readonly revokedAt?: number;
  readonly allowedChannels?: readonly AccessChannel[]; readonly assignedCaseIds?: readonly string[];
  readonly allowedStagesByCase?: Readonly<Record<string, readonly string[]>>;
  readonly managerFlags?: Readonly<{ allowCustomerVerbatim?: boolean; allowAttachment?: boolean; allowExport?: boolean }>;
  readonly assignedReviewTaskIds?: readonly string[]; readonly scriptScopes?: readonly string[];
  readonly approvedAuthOrgIds?: readonly string[]; readonly approvedAuthRoles?: readonly AccessRole[];
  readonly allowedServiceTargets?: readonly string[]; readonly allowedModelTools?: readonly string[];
}
export interface AuthoritativeOwnership {
  readonly resourceKind: AuthoritativeResourceKind;
  readonly ownerEnv: ClaimEnv; readonly ownerOrgId: string; readonly ownerBatchId: string; readonly ownerResourceRef: string;
  readonly publicAuditRef?: string; readonly ownerCaseId?: string; readonly ownerTaskId?: string;
  readonly ownerServiceTarget?: string; readonly ownerScriptId?: string; readonly ownerScriptVersion?: string;
  readonly ownerAuthRequestId?: string;
}
export interface ScriptBaselineRecord {
  readonly scriptId: string; readonly version: string; readonly env: ClaimEnv; readonly orgId: string;
  readonly batchId: string; readonly scopeKey: string; readonly submittedByActorKey: string;
}
export interface ScriptReviewStamp extends ScriptBaselineRecord {
  readonly actorKey: string; readonly approved: boolean;
}
export interface ScriptPublishRecord extends ScriptBaselineRecord {
  readonly publishedByActorKey: string; readonly publishedAt: number;
}
export interface AuthoritativeScriptVersionRecord extends ScriptBaselineRecord {
  readonly status: "candidate" | "published" | "withdrawn" | "invalidated";
  readonly businessReview?: ScriptReviewStamp; readonly complianceReview?: ScriptReviewStamp;
  readonly publishRecord?: ScriptPublishRecord; readonly activeApprovedBaseline?: ScriptBaselineRecord | null;
}
export interface ScriptResource {
  readonly scriptId: string; readonly version: string;
  readonly scope?: Readonly<{ env: ClaimEnv; orgId: string; batchId: string; scopeKey: string }>;
  readonly status?: "candidate" | "published" | "withdrawn" | "invalidated"; readonly submittedByActorKey?: string;
}
export interface AuthApprovalRecord {
  readonly requestId: string; readonly targetActorKey: string; readonly requestedByActorKey: string; readonly reviewedByActorKey: string;
  readonly targetEnv: ClaimEnv; readonly targetOrgIds: readonly string[]; readonly targetBatchIds: readonly string[];
  readonly targetRoles: readonly AccessRole[]; readonly targetPolicyVersion: string;
  readonly approved: boolean; readonly expiresAt: number; readonly revoked?: boolean; readonly approvalEvidenceRef: string;
}
export interface AuthoritativeAuthRecord {
  readonly requestId: string; readonly targetActorKey: string; readonly requestedByActorKey: string;
  readonly targetEnv: ClaimEnv; readonly targetOrgIds: readonly string[]; readonly targetBatchIds: readonly string[];
  readonly targetRoles: readonly AccessRole[]; readonly targetPolicyVersion: string;
  readonly kind: "grant" | "revoke" | "expire";
  readonly approval?: AuthApprovalRecord; readonly evidenceRef?: string;
  readonly evidenceApproved?: boolean; readonly evidenceExpiresAt?: number; readonly evidenceRevoked?: boolean;
}
export interface AuthOperation {
  readonly requestId: string; readonly targetActorKey: string; readonly requestedByActorKey: string;
  readonly targetEnv: ClaimEnv; readonly targetOrgIds?: readonly string[]; readonly targetBatchIds?: readonly string[];
  readonly targetRoles?: readonly AccessRole[]; readonly targetPolicyVersion: string;
  readonly approvalEvidenceRef?: string; readonly approvalRecord?: AuthApprovalRecord;
}
export interface ResourceTarget {
  readonly resourceRef: string; readonly orgId: string; readonly batchId: string; readonly ownership?: AuthoritativeOwnership;
  readonly caseId?: string; readonly caseStage?: string; readonly borrowedFromCaseId?: string;
  readonly reviewTask?: Readonly<{ taskId: string; gatekeeper: "risk" | "quality"; submittedByActorKey?: string; requiresIndependentReview: boolean }>;
  readonly script?: ScriptResource; readonly authOperation?: AuthOperation; readonly serviceTarget?: string;
  readonly modelTool?: Readonly<{ toolId: string; mode: string }>;
  readonly automationDelegation?: Readonly<{ humanActorKey: string; humanWouldBeAllowed: boolean; approvalEvidenceRef?: string }>;
  readonly sensitiveInput?: Readonly<{ customerVerbatim?: string; attachmentRaw?: string; traceableVerbatimId?: string }>;
}
export interface AccessRequest {
  readonly role: AccessRole; readonly clientSelectedRole?: AccessRole; readonly channel: AccessChannel;
  readonly sessionContext?: SessionContext; readonly action: AccessAction; readonly env: ClaimEnv; readonly resource: ResourceTarget;
}
export interface AccessContext {
  readonly now: number; readonly identitySourceAvailable: boolean; readonly activePolicyVersions: readonly string[];
  readonly identity: PlatformIdentity | null; readonly grant: ClaimGrant | null;
  readonly currentSessionId?: string | null;
  readonly establishedSession?: EstablishedSessionProof | null;
  readonly authoritativeScripts?: Readonly<Record<string, AuthoritativeScriptVersionRecord>>;
  readonly authoritativeAuthRecords?: Readonly<Record<string, AuthoritativeAuthRecord>>;
}
export interface AuditRecord {
  readonly actorKey: string; readonly effectiveRole: AccessRole | "none"; readonly action: AccessAction | "invalid_action";
  readonly resourceRef: string; readonly scope: string; readonly policyVersion: string;
  readonly allowed: boolean; readonly decidedAt: number; readonly reasonCode: AccessReasonCode;
}
export interface AccessDecision {
  readonly allowed: boolean; readonly reasonCode: AccessReasonCode; readonly effectiveOrgIds: readonly string[];
  readonly stopDelivery: boolean; readonly clearScreen: boolean; readonly audit: AuditRecord;
}

const ALLOWED_ENVS = new Set<string>(["demo", "prod"]);
const ALLOWED_CHANNELS = new Set<string>(["read", "write", "attachment", "export", "subscribe"]);
const ALLOWED_RESOURCE_KINDS = new Set<string>(["org_board", "case", "review_task", "script", "auth_request", "service_target", "model_tool"]);
const ALLOWED_ROLES = new Set<string>([
  "adjuster", "manager_readonly", "manager_improvement", "risk_reviewer", "quality_reviewer",
  "script_business_reviewer", "script_compliance_reviewer", "script_publisher",
  "auth_admin", "auth_reviewer", "service_account", "model",
]);
const MUTATING_ACTIONS = new Set<string>([
  "case.service_action", "case.reassign", "case.underwrite_approve", "case.payout",
  "improvement.register", "improvement.dispatch", "improvement.verify", "policy.modify_formal", "auth.modify_list",
  "review.risk_decide", "review.quality_decide", "script.business_review", "script.compliance_review",
  "script.publish", "script.withdraw", "script.restore", "auth.grant_apply", "auth.grant_review",
  "auth.grant_execute", "auth.grant_revoke", "auth.grant_expire", "service.task_write", "service.projection_write",
]);
const ALLOWED_ACTIONS = new Set<string>([
  ...MUTATING_ACTIONS, "case.read", "manager.summary_read", "manager.drilldown_read", "manager.customer_verbatim_read",
  "manager.attachment_read", "manager.export", "improvement.evidence_read", "review.read", "script.consume",
  "auth.grant_read", "service.task_read", "service.projection_read", "model.readonly_tool", "model.generate_suggestion",
]);
const MODEL_APPROVAL_ACTIONS = new Set<string>([
  "script.business_review", "script.compliance_review", "script.publish", "script.withdraw", "script.restore",
  "review.risk_decide", "review.quality_decide",
  "auth.grant_apply", "auth.grant_review", "auth.grant_execute", "auth.grant_revoke", "auth.grant_expire",
]);
const AUTH_ACTIONS = new Set<string>([
  "auth.grant_read", "auth.grant_apply", "auth.grant_review", "auth.grant_execute", "auth.grant_revoke", "auth.grant_expire",
]);

const SAFE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;
const SENSITIVE_TOKEN_RE = /(?<!\d)1[3-9]\d{9}(?!\d)|sk-[A-Za-z0-9]{16,}|gh[po]_[A-Za-z0-9]{16,}|\.\./;
const PUBLIC_AUDIT_REF_RE = /^(?:case|board|review|script|auth|service|model):[A-Za-z0-9._/-]{1,48}$/;
const FORBIDDEN_AUDIT_KEYWORD_RE = /(?:verbatim|raw|transcript|message|msg|attachment)/i;

const isSafeId = (v: unknown): v is string => typeof v === "string" && SAFE_ID_RE.test(v) && !SENSITIVE_TOKEN_RE.test(v);
const isSafePublicAuditRef = (v: unknown): v is string =>
  typeof v === "string" && PUBLIC_AUDIT_REF_RE.test(v) && !SENSITIVE_TOKEN_RE.test(v) && !FORBIDDEN_AUDIT_KEYWORD_RE.test(v);
function isDenseOwnArray(v: unknown): v is unknown[] {
  if (!Array.isArray(v)) return false;
  for (let i = 0; i < v.length; i += 1) {
    if (!Object.hasOwn(v, i)) return false;
  }
  return true;
}
const hasOwnTrue = (obj: unknown, key: string): boolean =>
  Boolean(obj && typeof obj === "object" && Object.hasOwn(obj, key) && (obj as Record<string, unknown>)[key] === true);
const hasOwnNotRevoked = (obj: unknown, key: string): boolean => {
  if (!obj || typeof obj !== "object") return false;
  const v = (obj as Record<string, unknown>)[key];
  return Object.hasOwn(obj, key) ? v === undefined || v === false : v === undefined;
};
const hasSafeMember = (list: unknown, target: string): boolean =>
  isDenseOwnArray(list) && isSafeId(target) && list.some(v => typeof v === "string" && v === target);
const isNonEmptySafeIdArray = (v: unknown): v is readonly string[] => isDenseOwnArray(v) && v.length > 0 && v.every(isSafeId);
const isNonEmptyRoleArray = (v: unknown): v is readonly AccessRole[] =>
  isDenseOwnArray(v) && v.length > 0 && v.every((x): x is AccessRole => typeof x === "string" && ALLOWED_ROLES.has(x));
const intersect = (a: unknown, b: unknown): string[] =>
  isDenseOwnArray(a) && isDenseOwnArray(b)
    ? [...new Set(a.filter((v): v is string => isSafeId(v) && b.some(x => typeof x === "string" && x === v)))]
    : [];
const sameSet = (a: unknown, b: unknown): boolean =>
  isDenseOwnArray(a) && isDenseOwnArray(b) && a.length > 0 &&
  new Set(a).size === new Set(b).size && a.every(v => typeof v === "string" && b.some(x => typeof x === "string" && x === v));

function verifyPublishRecord(authRec: AuthoritativeScriptVersionRecord, now: number): boolean {
  const rec = authRec.publishRecord;
  return Boolean(
    rec && rec.scriptId === authRec.scriptId && rec.version === authRec.version &&
    rec.env === authRec.env && rec.orgId === authRec.orgId && rec.batchId === authRec.batchId &&
    rec.scopeKey === authRec.scopeKey && rec.submittedByActorKey === authRec.submittedByActorKey &&
    isSafeId(rec.publishedByActorKey) && Number.isSafeInteger(rec.publishedAt) && rec.publishedAt <= now,
  );
}

function verifyDualScriptReviews(authRec: AuthoritativeScriptVersionRecord): AccessReasonCode {
  if (!isSafeId(authRec.submittedByActorKey)) return "SCRIPT_SUBMITTER_MISSING";
  const { businessReview: biz, complianceReview: comp } = authRec;
  if (!hasOwnTrue(biz, "approved") || !hasOwnTrue(comp, "approved") || !biz || !comp || !isSafeId(biz.actorKey) || !isSafeId(comp.actorKey)) {
    return "SCRIPT_REVIEW_INCOMPLETE";
  }
  if (biz.scriptId !== authRec.scriptId || comp.scriptId !== authRec.scriptId) return "RESOURCE_OWNERSHIP_MISMATCH";
  if (biz.version !== authRec.version || comp.version !== authRec.version) return "SCRIPT_VERSION_MISMATCH";
  if (biz.env !== authRec.env || comp.env !== authRec.env ||
      biz.orgId !== authRec.orgId || comp.orgId !== authRec.orgId ||
      biz.batchId !== authRec.batchId || comp.batchId !== authRec.batchId ||
      biz.scopeKey !== authRec.scopeKey || comp.scopeKey !== authRec.scopeKey) return "SCRIPT_SCOPE_MISMATCH";
  if (biz.submittedByActorKey !== authRec.submittedByActorKey || comp.submittedByActorKey !== authRec.submittedByActorKey) return "RESOURCE_OWNERSHIP_MISMATCH";
  if (biz.actorKey === comp.actorKey) return "SCRIPT_DUAL_REVIEW_SAME_ACTOR";
  if (biz.actorKey === authRec.submittedByActorKey || comp.actorKey === authRec.submittedByActorKey) return "SELF_REVIEW_FORBIDDEN";
  return "ALLOW";
}

function resolveAuthoritativeScript(
  req: AccessRequest, ctx: AccessContext, grant: ClaimGrant,
): { readonly ok: true; readonly record: AuthoritativeScriptVersionRecord } | { readonly ok: false; readonly reason: AccessReasonCode } {
  const { script, ownership, resourceRef, orgId, batchId } = req.resource;
  if (!script || !isSafeId(script.scriptId) || !isSafeId(script.version) || ownership?.resourceKind !== "script" ||
      ownership.ownerScriptId !== script.scriptId || ownership.ownerScriptVersion !== script.version ||
      resourceRef !== `script:${script.scriptId}/${script.version}`) {
    return { ok: false, reason: "RESOURCE_OWNERSHIP_MISMATCH" };
  }
  const map = ctx.authoritativeScripts;
  const key = `${script.scriptId}@${script.version}`;
  if (!map || typeof map !== "object" || !Object.hasOwn(map, key)) return { ok: false, reason: "RESOURCE_OWNERSHIP_MISMATCH" };
  const authRec = map[key];
  if (!authRec || authRec.scriptId !== script.scriptId || authRec.version !== script.version) return { ok: false, reason: "RESOURCE_OWNERSHIP_MISMATCH" };
  if (!ALLOWED_ENVS.has(authRec.env) || !isSafeId(authRec.orgId) || !isSafeId(authRec.batchId) || !isSafeId(authRec.scopeKey) ||
      authRec.env !== req.env || authRec.orgId !== orgId || authRec.batchId !== batchId ||
      !hasSafeMember(grant.scriptScopes, authRec.scopeKey)) {
    return { ok: false, reason: "SCRIPT_SCOPE_MISMATCH" };
  }
  if (script.scope !== undefined && (!script.scope || typeof script.scope !== "object" ||
      script.scope.env !== authRec.env || script.scope.orgId !== authRec.orgId ||
      script.scope.batchId !== authRec.batchId || script.scope.scopeKey !== authRec.scopeKey)) {
    return { ok: false, reason: "SCRIPT_SCOPE_MISMATCH" };
  }
  if (script.status !== undefined && script.status !== authRec.status) return { ok: false, reason: "RESOURCE_OWNERSHIP_MISMATCH" };
  if (!isSafeId(authRec.submittedByActorKey)) return { ok: false, reason: "SCRIPT_SUBMITTER_MISSING" };
  if (script.submittedByActorKey !== undefined && script.submittedByActorKey !== authRec.submittedByActorKey) {
    return { ok: false, reason: "RESOURCE_OWNERSHIP_MISMATCH" };
  }
  return { ok: true, record: authRec };
}

function evaluateScriptConsume(req: AccessRequest, ctx: AccessContext, grant: ClaimGrant): AccessReasonCode {
  const resolved = resolveAuthoritativeScript(req, ctx, grant);
  if (!resolved.ok) return resolved.reason;
  const authRec = resolved.record;
  if (authRec.status !== "published" || !verifyPublishRecord(authRec, ctx.now)) return "SCRIPT_VERSION_NOT_CONSUMABLE";
  const dual = verifyDualScriptReviews(authRec);
  if (dual !== "ALLOW") return dual;
  const base = authRec.activeApprovedBaseline;
  if (!base || base.scriptId !== authRec.scriptId || base.version !== authRec.version ||
      base.env !== authRec.env || base.orgId !== authRec.orgId || base.batchId !== authRec.batchId ||
      base.scopeKey !== authRec.scopeKey || base.submittedByActorKey !== authRec.submittedByActorKey) {
    return "SCRIPT_NO_APPROVED_BASELINE";
  }
  return "ALLOW";
}

function matchesApprovalRecord(candidate: unknown, expected: AuthApprovalRecord): boolean {
  if (!candidate || typeof candidate !== "object") return false;
  const c = candidate as AuthApprovalRecord;
  return c.requestId === expected.requestId && c.targetActorKey === expected.targetActorKey &&
    c.requestedByActorKey === expected.requestedByActorKey && c.reviewedByActorKey === expected.reviewedByActorKey &&
    c.targetEnv === expected.targetEnv && c.targetPolicyVersion === expected.targetPolicyVersion &&
    c.approvalEvidenceRef === expected.approvalEvidenceRef && hasOwnTrue(c, "approved") === hasOwnTrue(expected, "approved") &&
    c.expiresAt === expected.expiresAt && Boolean(c.revoked) === Boolean(expected.revoked) &&
    sameSet(c.targetOrgIds, expected.targetOrgIds) && sameSet(c.targetBatchIds, expected.targetBatchIds) &&
    sameSet(c.targetRoles, expected.targetRoles);
}

function evaluateRolePolicy(
  req: AccessRequest, ctx: AccessContext, identity: PlatformIdentity, grant: ClaimGrant,
  effectiveOrgIds: readonly string[], activeVersions: readonly string[],
): AccessReasonCode {
  const { role, channel, action, resource } = req;
  const ownership = resource.ownership!;
  if (role === "adjuster") {
    if (!isSafeId(resource.caseId) || ownership.ownerCaseId !== resource.caseId) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (isSafeId(resource.borrowedFromCaseId) && resource.borrowedFromCaseId !== resource.caseId) return "CROSS_CASE_GRANT_FORBIDDEN";
    if (!hasSafeMember(grant.assignedCaseIds, resource.caseId)) return "CASE_NOT_ASSIGNED";
    if (action === "script.consume") return channel === "read" ? evaluateScriptConsume(req, ctx, grant) : "CHANNEL_NOT_ALLOWED";
    if (ownership.resourceKind !== "case") return "RESOURCE_OWNERSHIP_MISMATCH";
    if (action === "case.read") return channel === "read" || channel === "attachment" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action !== "case.service_action") return "ACTION_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    const stageMap = grant.allowedStagesByCase;
    const stages = stageMap != null && typeof stageMap === "object" && Object.hasOwn(stageMap, resource.caseId) ? stageMap[resource.caseId] : undefined;
    return isSafeId(resource.caseStage) && hasSafeMember(stages, resource.caseStage) ? "ALLOW" : "STAGE_ACTION_NOT_ALLOWED";
  }
  if (role === "manager_readonly") {
    if (action === "manager.summary_read") {
      if (ownership.resourceKind !== "org_board") return "RESOURCE_OWNERSHIP_MISMATCH";
      return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    }
    if (ownership.resourceKind !== "org_board" && ownership.resourceKind !== "case") return "RESOURCE_OWNERSHIP_MISMATCH";
    if (action === "manager.drilldown_read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    const ownManagerFlags = Object.hasOwn(grant, "managerFlags") ? grant.managerFlags : undefined;
    if (action === "manager.customer_verbatim_read") return channel !== "read" ? "CHANNEL_NOT_ALLOWED" : hasOwnTrue(ownManagerFlags, "allowCustomerVerbatim") ? "ALLOW" : "MANAGER_VERBATIM_CLOSED";
    if (action === "manager.attachment_read") return channel !== "attachment" ? "CHANNEL_NOT_ALLOWED" : hasOwnTrue(ownManagerFlags, "allowAttachment") ? "ALLOW" : "MANAGER_ATTACHMENT_CLOSED";
    if (action === "manager.export") return channel !== "export" ? "CHANNEL_NOT_ALLOWED" : hasOwnTrue(ownManagerFlags, "allowExport") ? "ALLOW" : "MANAGER_EXPORT_CLOSED";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "manager_improvement") {
    if (ownership.resourceKind !== "org_board" && ownership.resourceKind !== "case") return "RESOURCE_OWNERSHIP_MISMATCH";
    if (action === "improvement.evidence_read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "improvement.register" || action === "improvement.dispatch" || action === "improvement.verify") return channel === "write" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "risk_reviewer" || role === "quality_reviewer") {
    const gate = role === "risk_reviewer" ? "risk" : "quality";
    const ownAction: AccessAction = role === "risk_reviewer" ? "review.risk_decide" : "review.quality_decide";
    const peerAction: AccessAction = role === "risk_reviewer" ? "review.quality_decide" : "review.risk_decide";
    if (action === peerAction) return "CROSS_GATEKEEPER_FORBIDDEN";
    if (action !== ownAction && action !== "review.read") return "ACTION_NOT_ALLOWED";
    const task = resource.reviewTask;
    if (ownership.resourceKind !== "review_task" || !task || !isSafeId(task.taskId) || ownership.ownerTaskId !== task.taskId) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (task.gatekeeper !== gate) return "CROSS_GATEKEEPER_FORBIDDEN";
    if (!hasSafeMember(grant.assignedReviewTaskIds, task.taskId)) return "REVIEW_NOT_ASSIGNED";
    if (action === "review.read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    if (typeof task.requiresIndependentReview !== "boolean") return "SELF_REVIEW_FORBIDDEN";
    return task.requiresIndependentReview && (!isSafeId(task.submittedByActorKey) || task.submittedByActorKey === identity.actorKey) ? "SELF_REVIEW_FORBIDDEN" : "ALLOW";
  }
  if (role === "script_business_reviewer" || role === "script_compliance_reviewer" || role === "script_publisher") {
    const resolved = resolveAuthoritativeScript(req, ctx, grant);
    if (!resolved.ok) return resolved.reason;
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    const authRec = resolved.record;
    if (role !== "script_publisher") {
      const ownAction: AccessAction = role === "script_business_reviewer" ? "script.business_review" : "script.compliance_review";
      const peer = role === "script_business_reviewer" ? authRec.complianceReview : authRec.businessReview;
      if (action !== ownAction) return "ACTION_NOT_ALLOWED";
      if (authRec.status !== "candidate") return "SCRIPT_IMMUTABLE_VERSION";
      if (authRec.submittedByActorKey === identity.actorKey) return "SELF_REVIEW_FORBIDDEN";
      return peer?.actorKey === identity.actorKey ? "SCRIPT_DUAL_REVIEW_SAME_ACTOR" : "ALLOW";
    }
    if (action === "script.publish") return authRec.status === "candidate" ? verifyDualScriptReviews(authRec) : "SCRIPT_IMMUTABLE_VERSION";
    if (action === "script.withdraw") return authRec.status === "published" && verifyPublishRecord(authRec, ctx.now) ? "ALLOW" : "SCRIPT_IMMUTABLE_VERSION";
    if (action === "script.restore") return authRec.status === "withdrawn" && verifyPublishRecord(authRec, ctx.now) ? verifyDualScriptReviews(authRec) : "SCRIPT_IMMUTABLE_VERSION";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "auth_admin" || role === "auth_reviewer") {
    if (!AUTH_ACTIONS.has(action)) return "AUTH_BUSINESS_PROXY_FORBIDDEN";
    if (action === "auth.grant_read") return channel === "read" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    const op = resource.authOperation;
    if (ownership.resourceKind !== "auth_request" || !op || !isSafeId(op.requestId) || !isSafeId(op.targetActorKey) || !isSafeId(op.requestedByActorKey) ||
        !isSafeId(ownership.ownerAuthRequestId) || ownership.ownerAuthRequestId !== op.requestId || resource.resourceRef !== `auth:${op.requestId}` ||
        !isSafeId(op.targetPolicyVersion) || !hasSafeMember(activeVersions, op.targetPolicyVersion) ||
        !ALLOWED_ENVS.has(op.targetEnv) || op.targetEnv !== req.env ||
        !isNonEmptySafeIdArray(op.targetOrgIds) || !isNonEmptySafeIdArray(op.targetBatchIds) || !isNonEmptyRoleArray(op.targetRoles)) {
      return "RESOURCE_OWNERSHIP_MISMATCH";
    }
    const authMap = ctx.authoritativeAuthRecords;
    if (!authMap || typeof authMap !== "object" || !Object.hasOwn(authMap, op.requestId)) return "RESOURCE_OWNERSHIP_MISMATCH";
    const authRec = authMap[op.requestId];
    if (!authRec || typeof authRec !== "object" || authRec.requestId !== op.requestId ||
        authRec.targetActorKey !== op.targetActorKey || authRec.requestedByActorKey !== op.requestedByActorKey ||
        authRec.targetEnv !== op.targetEnv || authRec.targetPolicyVersion !== op.targetPolicyVersion ||
        !isNonEmptySafeIdArray(authRec.targetOrgIds) || !isNonEmptySafeIdArray(authRec.targetBatchIds) || !isNonEmptyRoleArray(authRec.targetRoles) ||
        !sameSet(authRec.targetOrgIds, op.targetOrgIds) || !sameSet(authRec.targetBatchIds, op.targetBatchIds) || !sameSet(authRec.targetRoles, op.targetRoles)) {
      return "RESOURCE_OWNERSHIP_MISMATCH";
    }
    if (op.targetActorKey === identity.actorKey) return "AUTH_SELF_APPROVAL_FORBIDDEN";
    const allowedOrgs = intersect(grant.approvedAuthOrgIds, effectiveOrgIds);
    const allowedRoles = isDenseOwnArray(grant.approvedAuthRoles)
      ? grant.approvedAuthRoles.filter((r): r is AccessRole => typeof r === "string" && ALLOWED_ROLES.has(r)) : [];
    if (op.targetOrgIds.some(o => !hasSafeMember(allowedOrgs, o)) ||
        op.targetBatchIds.some(b => !hasSafeMember(grant.batchIds, b)) ||
        op.targetRoles.some(r => !hasSafeMember(allowedRoles, r))) return "AUTH_SCOPE_ESCALATION_FORBIDDEN";
    if (role === "auth_reviewer") {
      if (action !== "auth.grant_review") return "ACTION_NOT_ALLOWED";
      if (authRec.kind !== "grant") return "AUTH_APPROVAL_MISMATCH";
      if (op.requestedByActorKey === identity.actorKey) return "AUTH_SELF_APPROVAL_FORBIDDEN";
      return isSafeId(op.approvalEvidenceRef) ? "ALLOW" : "AUTH_APPROVAL_EVIDENCE_REQUIRED";
    }
    if (action === "auth.grant_apply") {
      if (authRec.kind !== "grant") return "AUTH_APPROVAL_MISMATCH";
      return op.requestedByActorKey === identity.actorKey ? "ALLOW" : "RESOURCE_OWNERSHIP_MISMATCH";
    }
    if (action === "auth.grant_execute") {
      if (authRec.kind !== "grant") return "AUTH_APPROVAL_MISMATCH";
      const rec = Object.hasOwn(authRec, "approval") ? authRec.approval : undefined;
      if (!rec || typeof rec !== "object" || !hasOwnTrue(rec, "approved") || !hasOwnNotRevoked(rec, "revoked") ||
          !Number.isSafeInteger(rec.expiresAt) || ctx.now >= rec.expiresAt || !isSafeId(rec.reviewedByActorKey)) return "AUTH_DUAL_REVIEW_REQUIRED";
      if (!isSafeId(rec.approvalEvidenceRef)) return "AUTH_APPROVAL_EVIDENCE_REQUIRED";
      if (!isNonEmptySafeIdArray(rec.targetOrgIds) || !isNonEmptySafeIdArray(rec.targetBatchIds) || !isNonEmptyRoleArray(rec.targetRoles)) {
        return "AUTH_APPROVAL_MISMATCH";
      }
      if (rec.requestId !== op.requestId || rec.targetActorKey !== op.targetActorKey || rec.requestedByActorKey !== op.requestedByActorKey ||
          rec.targetEnv !== op.targetEnv || rec.targetPolicyVersion !== op.targetPolicyVersion ||
          !sameSet(rec.targetOrgIds, op.targetOrgIds) || !sameSet(rec.targetBatchIds, op.targetBatchIds) || !sameSet(rec.targetRoles, op.targetRoles)) {
        return "AUTH_APPROVAL_MISMATCH";
      }
      if (op.approvalRecord !== undefined && !matchesApprovalRecord(op.approvalRecord, rec)) return "AUTH_APPROVAL_MISMATCH";
      return new Set([op.requestedByActorKey, rec.reviewedByActorKey, identity.actorKey, op.targetActorKey]).size === 4 ? "ALLOW" : "AUTH_SELF_APPROVAL_FORBIDDEN";
    }
    if (action === "auth.grant_revoke" || action === "auth.grant_expire") {
      const expectedKind = action === "auth.grant_revoke" ? "revoke" : "expire";
      if (authRec.kind !== expectedKind) return "AUTH_APPROVAL_MISMATCH";
      if (!hasOwnTrue(authRec, "evidenceApproved") || !hasOwnNotRevoked(authRec, "evidenceRevoked") ||
          typeof authRec.evidenceExpiresAt !== "number" || !Number.isSafeInteger(authRec.evidenceExpiresAt) || ctx.now >= authRec.evidenceExpiresAt ||
          !isSafeId(authRec.evidenceRef) || !isSafeId(op.approvalEvidenceRef) || authRec.evidenceRef !== op.approvalEvidenceRef) {
        return "AUTH_APPROVAL_EVIDENCE_REQUIRED";
      }
      return "ALLOW";
    }
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "service_account") {
    if (resource.automationDelegation && (!hasOwnTrue(resource.automationDelegation, "humanWouldBeAllowed") || !isSafeId(resource.automationDelegation.humanActorKey) || !isSafeId(resource.automationDelegation.approvalEvidenceRef))) {
      return "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN";
    }
    if (ownership.resourceKind !== "service_target" || !isSafeId(resource.serviceTarget) || ownership.ownerServiceTarget !== resource.serviceTarget) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (!hasSafeMember(grant.allowedServiceTargets, resource.serviceTarget)) return "SERVICE_TARGET_NOT_ALLOWED";
    if (action === "service.task_read" || action === "service.projection_read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "service.task_write" || action === "service.projection_write") return channel === "write" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "model") {
    if (MODEL_APPROVAL_ACTIONS.has(action)) return "MODEL_APPROVAL_FORBIDDEN";
    if (channel === "write" || MUTATING_ACTIONS.has(action)) return "MODEL_WRITE_FORBIDDEN";
    if (resource.automationDelegation && (!hasOwnTrue(resource.automationDelegation, "humanWouldBeAllowed") || !isSafeId(resource.automationDelegation.humanActorKey) || !isSafeId(resource.automationDelegation.approvalEvidenceRef))) {
      return "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN";
    }
    if (action === "model.readonly_tool") {
      if (channel !== "read") return "CHANNEL_NOT_ALLOWED";
      if (!resource.modelTool || resource.modelTool.mode !== "readonly") return "MODEL_WRITE_FORBIDDEN";
      return isSafeId(resource.modelTool.toolId) && hasSafeMember(grant.allowedModelTools, resource.modelTool.toolId) ? "ALLOW" : "ACTION_NOT_ALLOWED";
    }
    if (action === "model.generate_suggestion") return channel === "read" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "script.consume") return channel === "read" ? evaluateScriptConsume(req, ctx, grant) : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  return "UNKNOWN_POLICY_CELL_DENIED";
}

/** ADR 0020（proposed）离线合成权限裁定核心：交集裁定、fail-closed 拒绝与受控脱敏审计。 */
export function evaluateAccessDecision(request: AccessRequest, context: AccessContext): AccessDecision {
  const { now, identitySourceAvailable, activePolicyVersions, identity, grant } = context;
  const activeVersions = isNonEmptySafeIdArray(activePolicyVersions) ? activePolicyVersions : [];
  const own = request.resource?.ownership;
  const validIdentityObj = identity !== null && typeof identity === "object";
  const safeActorKey = identitySourceAvailable !== true ? "unverified" : !validIdentityObj ? "anonymous" : isSafeId(identity.actorKey) ? identity.actorKey : "redacted";
  const safePolicyVersion = identitySourceAvailable !== true ? "invalid_policy" : grant == null ? "none" : (isSafeId(grant.policyVersion) && hasSafeMember(activeVersions, grant.policyVersion) ? grant.policyVersion : "invalid_policy");
  const safeAction: AccessAction | "invalid_action" = ALLOWED_ACTIONS.has(request.action) ? request.action : "invalid_action";
  let safeResRef = "redacted_ref";
  let safeScope = "invalid_scope";

  const es = context.establishedSession && typeof context.establishedSession === "object" ? context.establishedSession : null;
  const verifiedEs =
    identitySourceAvailable === true && validIdentityObj && isSafeId(identity.actorKey) &&
    es !== null && isSafeId(context.currentSessionId) && isSafeId(es.sessionId) && es.sessionId === context.currentSessionId &&
    (es.kind === "page" || es.kind === "subscription") && es.actorKey === identity.actorKey &&
    ALLOWED_ENVS.has(es.env) && es.env === request.env && Boolean(request.resource) &&
    isSafeId(es.orgId) && es.orgId === request.resource.orgId &&
    isSafeId(es.batchId) && es.batchId === request.resource.batchId &&
    isSafeId(es.resourceRef) && es.resourceRef === request.resource.resourceRef
      ? es : null;

  const finish = (reasonCode: AccessReasonCode, effectiveRole: AccessRole | "none", effectiveOrgIds: readonly string[]): AccessDecision => {
    const allowed = reasonCode === "ALLOW";
    const isSub = request.channel === "subscribe" || verifiedEs?.kind === "subscription";
    const isVerifiedPage = verifiedEs?.kind === "page";
    const auditResRef = reasonCode === "RESOURCE_OWNERSHIP_MISMATCH" ? "redacted_ref" : safeResRef;
    return {
      allowed, reasonCode, effectiveOrgIds, stopDelivery: !allowed && isSub, clearScreen: !allowed && (isVerifiedPage || isSub),
      audit: {
        actorKey: safeActorKey, effectiveRole: effectiveRole !== "none" && ALLOWED_ROLES.has(effectiveRole) ? effectiveRole : "none",
        action: safeAction, resourceRef: auditResRef, scope: safeScope, policyVersion: safePolicyVersion,
        allowed, decidedAt: Number.isSafeInteger(now) ? now : 0, reasonCode,
      },
    };
  };

  if (identitySourceAvailable !== true) return finish("IDENTITY_SOURCE_UNAVAILABLE", "none", []);
  if (!Number.isSafeInteger(now)) return finish("SESSION_INVALID", "none", []);
  if (!ALLOWED_CHANNELS.has(request.channel)) return finish("CHANNEL_NOT_ALLOWED", "none", []);
  if (!ALLOWED_ACTIONS.has(request.action)) return finish("ACTION_NOT_ALLOWED", "none", []);
  if (!ALLOWED_ROLES.has(request.role)) return finish("ROLE_NOT_GRANTED", "none", []);
  if (!validIdentityObj || !isSafeId(identity.actorKey)) return finish("IDENTITY_MISSING", "none", []);
  if (identity.accountStatus !== "active") return finish("ACCOUNT_INACTIVE", "none", []);
  if (identity.sessionValid !== true) return finish("SESSION_INVALID", "none", []);
  if (!grant || !isSafeId(grant.actorKey) || grant.actorKey !== identity.actorKey) return finish("GRANT_MISSING", "none", []);
  if (!isSafeId(grant.policyVersion)) return finish("POLICY_VERSION_MISSING", "none", []);
  if (!hasSafeMember(activeVersions, grant.policyVersion)) return finish("POLICY_VERSION_INACTIVE", "none", []);
  if (!Number.isSafeInteger(grant.notBefore) || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= grant.notBefore) return finish("GRANT_EXPIRED", "none", []);
  if (now < grant.notBefore) return finish("GRANT_NOT_EFFECTIVE", "none", []);
  if (now >= grant.expiresAt) return finish("GRANT_EXPIRED", "none", []);

  if (grant.revoked === true || grant.revokedAt !== undefined) {
    if (request.channel === "write" || MUTATING_ACTIONS.has(request.action)) return finish("GRANT_REVOKED_WRITE_IMMEDIATE", "none", []);
    if (typeof grant.revokedAt !== "number" || !Number.isSafeInteger(grant.revokedAt) || now < grant.revokedAt) {
      return finish("GRANT_REVOKED_CLOCK_UNTRUSTED", "none", []);
    }
    const channelMatchesKind = verifiedEs !== null && (
      (verifiedEs.kind === "page" && request.channel === "read") || (verifiedEs.kind === "subscription" && request.channel === "subscribe")
    );
    const reqCtxMatchesKind = verifiedEs !== null &&
      request.sessionContext === (verifiedEs.kind === "page" ? "existing_page" : "existing_subscription");
    if (!channelMatchesKind || !reqCtxMatchesKind) return finish("GRANT_REVOKED_NEW_REQUEST", "none", []);
    if (!Number.isSafeInteger(verifiedEs.establishedAt) || verifiedEs.establishedAt <= 0 || verifiedEs.establishedAt > grant.revokedAt) {
      return finish("GRANT_REVOKED_CLOCK_UNTRUSTED", "none", []);
    }
    if (now - grant.revokedAt >= READ_REVOCATION_GRACE_MS) return finish("GRANT_REVOKED_READ_GRACE_EXCEEDED", "none", []);
  }

  if (!ALLOWED_ENVS.has(request.env) || !ALLOWED_ENVS.has(identity.sessionEnv) || !ALLOWED_ENVS.has(grant.env) ||
      identity.sessionEnv !== request.env || grant.env !== request.env) return finish("ENV_MISMATCH", "none", []);
  if (!hasSafeMember(grant.roles, request.role)) return finish("ROLE_NOT_GRANTED", "none", []);

  const isHumanSession = identity.sessionType === "human_formal" || identity.sessionType === "human_temporary";
  if (request.role === "service_account" || request.role === "model") {
    if (isHumanSession) return finish("SERVICE_ACCOUNT_HUMAN_SESSION_FORBIDDEN", request.role, []);
    if (identity.sessionType !== (request.role === "service_account" ? "service_token" : "model_runtime")) return finish("SESSION_TYPE_MISMATCH", request.role, []);
  } else if (identity.sessionType !== "human_formal") return finish("SESSION_TYPE_MISMATCH", request.role, []);

  const effectiveOrgIds = intersect(identity.platformOrgIds, grant.orgIds);
  const { resource } = request;
  if (!resource || !own || !ALLOWED_RESOURCE_KINDS.has(own.resourceKind) ||
      !isSafeId(resource.resourceRef) || !isSafeId(resource.orgId) || !isSafeId(resource.batchId) ||
      own.ownerEnv !== request.env || own.ownerOrgId !== resource.orgId ||
      own.ownerBatchId !== resource.batchId || own.ownerResourceRef !== resource.resourceRef) {
    return finish("RESOURCE_OWNERSHIP_MISMATCH", request.role, effectiveOrgIds);
  }
  const hasCaseField = resource.caseId !== undefined || own.ownerCaseId !== undefined;
  if (own.resourceKind === "case") {
    if (!isSafeId(resource.caseId) || !isSafeId(own.ownerCaseId) || resource.caseId !== own.ownerCaseId) {
      return finish("RESOURCE_OWNERSHIP_MISMATCH", request.role, effectiveOrgIds);
    }
  } else if (hasCaseField) {
    if (own.resourceKind !== "script" || !isSafeId(resource.caseId) || !isSafeId(own.ownerCaseId) || resource.caseId !== own.ownerCaseId) {
      return finish("RESOURCE_OWNERSHIP_MISMATCH", request.role, effectiveOrgIds);
    }
  }
  // 公共资源归属核验全部通过后，才允许赋值受控公开审计引用与范围（P1-07）
  safeResRef = isSafePublicAuditRef(own.publicAuditRef) ? own.publicAuditRef : "redacted_ref";
  safeScope = `${request.env}:${resource.orgId}:${resource.batchId}`;

  if (!hasSafeMember(effectiveOrgIds, resource.orgId)) return finish("ORG_SCOPE_MISMATCH", request.role, effectiveOrgIds);
  if (!hasSafeMember(grant.batchIds, resource.batchId)) return finish("BATCH_SCOPE_MISMATCH", request.role, effectiveOrgIds);
  if (grant.allowedChannels !== undefined && !hasSafeMember(grant.allowedChannels, request.channel)) {
    return finish("CHANNEL_NOT_ALLOWED", request.role, effectiveOrgIds);
  }
  return finish(evaluateRolePolicy(request, context, identity, grant, effectiveOrgIds, activeVersions), request.role, effectiveOrgIds);
}
