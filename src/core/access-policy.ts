import type { ClaimEnv } from "./ports";

/** ADR 0020（proposed）既有已开页面与订阅撤权传播上限（毫秒）；写操作与新请求撤权后即刻拒绝。 */
export const READ_REVOCATION_GRACE_MS = 6_000;

export type AccessChannel = "read" | "write" | "attachment" | "export" | "subscribe";
export type SessionContext = "new_request" | "existing_page" | "existing_subscription";
export type SessionType = "human_formal" | "human_temporary" | "service_token" | "model_runtime" | "anonymous";
export type AccountStatus = "active" | "disabled" | "offboarded";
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
  readonly ownerEnv: ClaimEnv; readonly ownerOrgId: string; readonly ownerBatchId: string; readonly ownerResourceRef: string;
  readonly ownerCaseId?: string; readonly ownerTaskId?: string; readonly ownerServiceTarget?: string;
  readonly ownerScriptId?: string; readonly ownerScriptVersion?: string;
}
export interface ScriptReviewStamp {
  readonly scriptId: string; readonly version: string; readonly scopeKey: string; readonly actorKey: string; readonly approved: boolean;
}
export interface ScriptResource {
  readonly scriptId: string; readonly version: string;
  readonly scope: Readonly<{ env: ClaimEnv; orgId: string; batchId: string; scopeKey: string }>;
  readonly status: "candidate" | "published" | "withdrawn" | "invalidated"; readonly submittedByActorKey?: string;
  readonly businessReview?: ScriptReviewStamp; readonly complianceReview?: ScriptReviewStamp;
  readonly publishRecord?: Readonly<{ scriptId: string; version: string; scopeKey: string; publishedByActorKey: string; publishedAt: number }>;
  readonly activeApprovedBaseline?: Readonly<{ scriptId: string; version: string; scopeKey: string; env: ClaimEnv; orgId: string; batchId: string }> | null;
}
export interface AuthApprovalRecord {
  readonly requestId: string; readonly targetActorKey: string; readonly requestedByActorKey: string; readonly reviewedByActorKey: string;
  readonly targetEnv: ClaimEnv; readonly targetOrgIds: readonly string[]; readonly targetBatchIds: readonly string[];
  readonly targetRoles: readonly AccessRole[]; readonly targetPolicyVersion: string;
  readonly approved: boolean; readonly expiresAt: number; readonly revoked?: boolean; readonly approvalEvidenceRef: string;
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
const isSafeId = (v: unknown): v is string => typeof v === "string" && SAFE_ID_RE.test(v) && !SENSITIVE_TOKEN_RE.test(v);
const intersect = (a: readonly string[], b: readonly string[]) =>
  Array.isArray(a) && Array.isArray(b) ? [...new Set(a.filter(v => isSafeId(v) && b.includes(v)))] : [];
const sameSet = (a: readonly string[], b: readonly string[]) => a.length > 0 && new Set(a).size === new Set(b).size && a.every(v => b.includes(v));

function verifyPublishRecord(script: ScriptResource, now: number): boolean {
  const rec = script.publishRecord;
  return Boolean(rec && rec.scriptId === script.scriptId && rec.version === script.version &&
    rec.scopeKey === script.scope.scopeKey && isSafeId(rec.publishedByActorKey) &&
    Number.isSafeInteger(rec.publishedAt) && rec.publishedAt <= now);
}

function verifyDualScriptReviews(script: ScriptResource): AccessReasonCode {
  if (!isSafeId(script.submittedByActorKey)) return "SCRIPT_SUBMITTER_MISSING";
  const { businessReview: biz, complianceReview: comp } = script;
  if (biz?.approved !== true || comp?.approved !== true || !isSafeId(biz.actorKey) || !isSafeId(comp.actorKey)) return "SCRIPT_REVIEW_INCOMPLETE";
  if (biz.scriptId !== script.scriptId || comp.scriptId !== script.scriptId) return "RESOURCE_OWNERSHIP_MISMATCH";
  if (biz.version !== script.version || comp.version !== script.version) return "SCRIPT_VERSION_MISMATCH";
  if (biz.scopeKey !== script.scope.scopeKey || comp.scopeKey !== script.scope.scopeKey) return "SCRIPT_SCOPE_MISMATCH";
  if (biz.actorKey === comp.actorKey) return "SCRIPT_DUAL_REVIEW_SAME_ACTOR";
  if (biz.actorKey === script.submittedByActorKey || comp.actorKey === script.submittedByActorKey) return "SELF_REVIEW_FORBIDDEN";
  return "ALLOW";
}

function verifyScriptBinding(req: AccessRequest, grant: ClaimGrant): AccessReasonCode {
  const { script, ownership, resourceRef, orgId, batchId } = req.resource;
  if (!script || !isSafeId(script.scriptId) || !isSafeId(script.version) || !script.scope || !isSafeId(script.scope.scopeKey) ||
      ownership?.ownerScriptId !== script.scriptId || ownership?.ownerScriptVersion !== script.version ||
      resourceRef !== `script:${script.scriptId}/${script.version}`) return "RESOURCE_OWNERSHIP_MISMATCH";
  if (script.scope.env !== req.env || script.scope.orgId !== orgId || script.scope.batchId !== batchId ||
      !(grant.scriptScopes ?? []).includes(script.scope.scopeKey)) return "SCRIPT_SCOPE_MISMATCH";
  return "ALLOW";
}

function evaluateScriptConsume(req: AccessRequest, grant: ClaimGrant, now: number): AccessReasonCode {
  const bound = verifyScriptBinding(req, grant);
  if (bound !== "ALLOW") return bound;
  const script = req.resource.script!;
  if (script.status !== "published" || !verifyPublishRecord(script, now)) return "SCRIPT_VERSION_NOT_CONSUMABLE";
  const dual = verifyDualScriptReviews(script);
  if (dual !== "ALLOW") return dual;
  const base = script.activeApprovedBaseline;
  if (!base || base.scriptId !== script.scriptId || base.version !== script.version || base.scopeKey !== script.scope.scopeKey ||
      base.env !== req.env || base.orgId !== req.resource.orgId || base.batchId !== req.resource.batchId) return "SCRIPT_NO_APPROVED_BASELINE";
  return "ALLOW";
}

function evaluateRolePolicy(
  req: AccessRequest, ctx: AccessContext, identity: PlatformIdentity, grant: ClaimGrant, effectiveOrgIds: readonly string[],
): AccessReasonCode {
  const { role, channel, action, resource } = req;
  const ownership = resource.ownership!;
  if (role === "adjuster") {
    if (!isSafeId(resource.caseId) || ownership.ownerCaseId !== resource.caseId) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (isSafeId(resource.borrowedFromCaseId) && resource.borrowedFromCaseId !== resource.caseId) return "CROSS_CASE_GRANT_FORBIDDEN";
    if (!(grant.assignedCaseIds ?? []).includes(resource.caseId)) return "CASE_NOT_ASSIGNED";
    if (action === "script.consume") return channel === "read" ? evaluateScriptConsume(req, grant, ctx.now) : "CHANNEL_NOT_ALLOWED";
    if (action === "case.read") return channel === "read" || channel === "attachment" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action !== "case.service_action") return "ACTION_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    const stageMap = grant.allowedStagesByCase;
    const stages = stageMap && Object.hasOwn(stageMap, resource.caseId) ? stageMap[resource.caseId] : undefined;
    return isSafeId(resource.caseStage) && Array.isArray(stages) && stages.includes(resource.caseStage) ? "ALLOW" : "STAGE_ACTION_NOT_ALLOWED";
  }
  if (role === "manager_readonly") {
    if (action === "manager.summary_read" || action === "manager.drilldown_read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "manager.customer_verbatim_read") return channel !== "read" ? "CHANNEL_NOT_ALLOWED" : grant.managerFlags?.allowCustomerVerbatim === true ? "ALLOW" : "MANAGER_VERBATIM_CLOSED";
    if (action === "manager.attachment_read") return channel !== "attachment" ? "CHANNEL_NOT_ALLOWED" : grant.managerFlags?.allowAttachment === true ? "ALLOW" : "MANAGER_ATTACHMENT_CLOSED";
    if (action === "manager.export") return channel !== "export" ? "CHANNEL_NOT_ALLOWED" : grant.managerFlags?.allowExport === true ? "ALLOW" : "MANAGER_EXPORT_CLOSED";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "manager_improvement") {
    if (resource.caseId !== undefined && (!isSafeId(resource.caseId) || ownership.ownerCaseId !== resource.caseId)) return "RESOURCE_OWNERSHIP_MISMATCH";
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
    if (!task || !isSafeId(task.taskId) || ownership.ownerTaskId !== task.taskId) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (task.gatekeeper !== gate) return "CROSS_GATEKEEPER_FORBIDDEN";
    if (!(grant.assignedReviewTaskIds ?? []).includes(task.taskId)) return "REVIEW_NOT_ASSIGNED";
    if (action === "review.read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    if (typeof task.requiresIndependentReview !== "boolean") return "SELF_REVIEW_FORBIDDEN";
    return task.requiresIndependentReview && (!isSafeId(task.submittedByActorKey) || task.submittedByActorKey === identity.actorKey) ? "SELF_REVIEW_FORBIDDEN" : "ALLOW";
  }
  if (role === "script_business_reviewer" || role === "script_compliance_reviewer" || role === "script_publisher") {
    const bound = verifyScriptBinding(req, grant);
    if (bound !== "ALLOW") return bound;
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    const script = resource.script!;
    if (role !== "script_publisher") {
      const ownAction: AccessAction = role === "script_business_reviewer" ? "script.business_review" : "script.compliance_review";
      const peer = role === "script_business_reviewer" ? script.complianceReview : script.businessReview;
      if (action !== ownAction) return "ACTION_NOT_ALLOWED";
      if (script.status !== "candidate") return "SCRIPT_IMMUTABLE_VERSION";
      if (!isSafeId(script.submittedByActorKey)) return "SCRIPT_SUBMITTER_MISSING";
      if (script.submittedByActorKey === identity.actorKey) return "SELF_REVIEW_FORBIDDEN";
      return peer?.actorKey === identity.actorKey ? "SCRIPT_DUAL_REVIEW_SAME_ACTOR" : "ALLOW";
    }
    if (action === "script.publish") return script.status === "candidate" ? verifyDualScriptReviews(script) : "SCRIPT_IMMUTABLE_VERSION";
    if (action === "script.withdraw") return script.status === "published" && verifyPublishRecord(script, ctx.now) ? "ALLOW" : "SCRIPT_IMMUTABLE_VERSION";
    if (action === "script.restore") return script.status === "withdrawn" && verifyPublishRecord(script, ctx.now) ? verifyDualScriptReviews(script) : "SCRIPT_IMMUTABLE_VERSION";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "auth_admin" || role === "auth_reviewer") {
    if (!AUTH_ACTIONS.has(action)) return "AUTH_BUSINESS_PROXY_FORBIDDEN";
    if (action === "auth.grant_read") return channel === "read" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    const op = resource.authOperation;
    if (!op || !isSafeId(op.requestId) || !isSafeId(op.targetActorKey) || !isSafeId(op.requestedByActorKey) ||
        !isSafeId(op.targetPolicyVersion) || !ctx.activePolicyVersions.includes(op.targetPolicyVersion) ||
        !ALLOWED_ENVS.has(op.targetEnv) || op.targetEnv !== req.env ||
        !Array.isArray(op.targetOrgIds) || !op.targetOrgIds.length ||
        !Array.isArray(op.targetBatchIds) || !op.targetBatchIds.length ||
        !Array.isArray(op.targetRoles) || !op.targetRoles.length) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (op.targetActorKey === identity.actorKey) return "AUTH_SELF_APPROVAL_FORBIDDEN";
    const allowedOrgs = intersect(grant.approvedAuthOrgIds ?? [], effectiveOrgIds);
    const allowedRoles = (grant.approvedAuthRoles ?? []).filter(r => ALLOWED_ROLES.has(r));
    if (op.targetOrgIds.some(o => !allowedOrgs.includes(o)) || op.targetBatchIds.some(b => !grant.batchIds.includes(b)) ||
        op.targetRoles.some(r => !allowedRoles.includes(r))) return "AUTH_SCOPE_ESCALATION_FORBIDDEN";
    if (role === "auth_reviewer") {
      if (action !== "auth.grant_review") return "ACTION_NOT_ALLOWED";
      if (op.requestedByActorKey === identity.actorKey) return "AUTH_SELF_APPROVAL_FORBIDDEN";
      return isSafeId(op.approvalEvidenceRef) ? "ALLOW" : "AUTH_APPROVAL_EVIDENCE_REQUIRED";
    }
    if (action === "auth.grant_apply") return op.requestedByActorKey === identity.actorKey ? "ALLOW" : "RESOURCE_OWNERSHIP_MISMATCH";
    if (action === "auth.grant_execute") {
      const rec = op.approvalRecord;
      if (!rec || rec.approved !== true || rec.revoked === true || !Number.isSafeInteger(rec.expiresAt) || ctx.now >= rec.expiresAt || !isSafeId(rec.reviewedByActorKey)) return "AUTH_DUAL_REVIEW_REQUIRED";
      if (!isSafeId(rec.approvalEvidenceRef)) return "AUTH_APPROVAL_EVIDENCE_REQUIRED";
      if (rec.requestId !== op.requestId || rec.targetActorKey !== op.targetActorKey || rec.requestedByActorKey !== op.requestedByActorKey ||
          rec.targetEnv !== op.targetEnv || rec.targetPolicyVersion !== op.targetPolicyVersion ||
          !sameSet(rec.targetOrgIds, op.targetOrgIds) || !sameSet(rec.targetBatchIds, op.targetBatchIds) || !sameSet(rec.targetRoles, op.targetRoles)) {
        return "AUTH_APPROVAL_MISMATCH";
      }
      return new Set([op.requestedByActorKey, rec.reviewedByActorKey, identity.actorKey, op.targetActorKey]).size === 4 ? "ALLOW" : "AUTH_SELF_APPROVAL_FORBIDDEN";
    }
    return (action === "auth.grant_revoke" || action === "auth.grant_expire")
      ? (isSafeId(op.approvalEvidenceRef) ? "ALLOW" : "AUTH_APPROVAL_EVIDENCE_REQUIRED") : "ACTION_NOT_ALLOWED";
  }
  if (role === "service_account") {
    if (resource.automationDelegation && (resource.automationDelegation.humanWouldBeAllowed !== true || !isSafeId(resource.automationDelegation.humanActorKey) || !isSafeId(resource.automationDelegation.approvalEvidenceRef))) {
      return "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN";
    }
    if (!isSafeId(resource.serviceTarget) || ownership.ownerServiceTarget !== resource.serviceTarget) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (!(grant.allowedServiceTargets ?? []).includes(resource.serviceTarget)) return "SERVICE_TARGET_NOT_ALLOWED";
    if (action === "service.task_read" || action === "service.projection_read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "service.task_write" || action === "service.projection_write") return channel === "write" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "model") {
    if (MODEL_APPROVAL_ACTIONS.has(action)) return "MODEL_APPROVAL_FORBIDDEN";
    if (channel === "write" || MUTATING_ACTIONS.has(action)) return "MODEL_WRITE_FORBIDDEN";
    if (resource.automationDelegation && (resource.automationDelegation.humanWouldBeAllowed !== true || !isSafeId(resource.automationDelegation.humanActorKey) || !isSafeId(resource.automationDelegation.approvalEvidenceRef))) {
      return "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN";
    }
    if (action === "model.readonly_tool") {
      if (channel !== "read") return "CHANNEL_NOT_ALLOWED";
      if (!resource.modelTool || resource.modelTool.mode !== "readonly") return "MODEL_WRITE_FORBIDDEN";
      return isSafeId(resource.modelTool.toolId) && (grant.allowedModelTools ?? []).includes(resource.modelTool.toolId) ? "ALLOW" : "ACTION_NOT_ALLOWED";
    }
    if (action === "model.generate_suggestion") return channel === "read" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "script.consume") return channel === "read" ? evaluateScriptConsume(req, grant, ctx.now) : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  return "UNKNOWN_POLICY_CELL_DENIED";
}

/** ADR 0020（proposed）离线合成权限裁定核心：交集裁定、fail-closed 拒绝与受控脱敏审计。 */
export function evaluateAccessDecision(request: AccessRequest, context: AccessContext): AccessDecision {
  const { now, identitySourceAvailable, activePolicyVersions, identity, grant } = context;
  const activeVersions = Array.isArray(activePolicyVersions) ? activePolicyVersions.filter(isSafeId) : [];
  const own = request.resource?.ownership;
  const safeActorKey = identitySourceAvailable !== true ? "unverified" : identity == null ? "anonymous" : isSafeId(identity.actorKey) ? identity.actorKey : "redacted";
  const safePolicyVersion = identitySourceAvailable !== true ? "invalid_policy" : grant == null ? "none" : (isSafeId(grant.policyVersion) && activeVersions.includes(grant.policyVersion) ? grant.policyVersion : "invalid_policy");
  const safeAction: AccessAction | "invalid_action" = ALLOWED_ACTIONS.has(request.action) ? request.action : "invalid_action";
  const safeResRef = isSafeId(request.resource?.resourceRef) && own?.ownerResourceRef === request.resource?.resourceRef ? request.resource.resourceRef : "invalid_ref";
  const safeScope = ALLOWED_ENVS.has(request.env) && own?.ownerEnv === request.env &&
    isSafeId(request.resource?.orgId) && own?.ownerOrgId === request.resource.orgId &&
    isSafeId(request.resource?.batchId) && own?.ownerBatchId === request.resource.batchId
    ? `${request.env}:${request.resource.orgId}:${request.resource.batchId}` : "invalid_scope";
  const sessionCtx: SessionContext = request.sessionContext === "existing_page" || request.sessionContext === "existing_subscription" ? request.sessionContext : "new_request";

  const finish = (reasonCode: AccessReasonCode, effectiveRole: AccessRole | "none", effectiveOrgIds: readonly string[]): AccessDecision => {
    const allowed = reasonCode === "ALLOW";
    const isSub = request.channel === "subscribe" || sessionCtx === "existing_subscription";
    return {
      allowed, reasonCode, effectiveOrgIds, stopDelivery: !allowed && isSub, clearScreen: !allowed && (sessionCtx === "existing_page" || isSub),
      audit: {
        actorKey: safeActorKey, effectiveRole: effectiveRole !== "none" && ALLOWED_ROLES.has(effectiveRole) ? effectiveRole : "none",
        action: safeAction, resourceRef: safeResRef, scope: safeScope, policyVersion: safePolicyVersion,
        allowed, decidedAt: Number.isSafeInteger(now) ? now : 0, reasonCode,
      },
    };
  };

  if (identitySourceAvailable !== true) return finish("IDENTITY_SOURCE_UNAVAILABLE", "none", []);
  if (!Number.isSafeInteger(now)) return finish("SESSION_INVALID", "none", []);
  if (!ALLOWED_CHANNELS.has(request.channel)) return finish("CHANNEL_NOT_ALLOWED", "none", []);
  if (!ALLOWED_ACTIONS.has(request.action)) return finish("ACTION_NOT_ALLOWED", "none", []);
  if (!ALLOWED_ROLES.has(request.role)) return finish("ROLE_NOT_GRANTED", "none", []);
  if (!identity || !isSafeId(identity.actorKey)) return finish("IDENTITY_MISSING", "none", []);
  if (identity.accountStatus !== "active") return finish("ACCOUNT_INACTIVE", "none", []);
  if (identity.sessionValid !== true) return finish("SESSION_INVALID", "none", []);
  if (!grant || !isSafeId(grant.actorKey) || grant.actorKey !== identity.actorKey) return finish("GRANT_MISSING", "none", []);
  if (!isSafeId(grant.policyVersion)) return finish("POLICY_VERSION_MISSING", "none", []);
  if (!activeVersions.includes(grant.policyVersion)) return finish("POLICY_VERSION_INACTIVE", "none", []);
  if (!Number.isSafeInteger(grant.notBefore) || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= grant.notBefore) return finish("GRANT_EXPIRED", "none", []);
  if (now < grant.notBefore) return finish("GRANT_NOT_EFFECTIVE", "none", []);
  if (now >= grant.expiresAt) return finish("GRANT_EXPIRED", "none", []);

  if (grant.revoked === true || grant.revokedAt !== undefined) {
    if (request.channel === "write" || MUTATING_ACTIONS.has(request.action)) return finish("GRANT_REVOKED_WRITE_IMMEDIATE", "none", []);
    const eligibleExisting = (sessionCtx === "existing_page" && request.channel === "read") ||
      (sessionCtx === "existing_subscription" && request.channel === "subscribe");
    if (!eligibleExisting) return finish("GRANT_REVOKED_NEW_REQUEST", "none", []);
    if (typeof grant.revokedAt !== "number" || !Number.isSafeInteger(grant.revokedAt) || now < grant.revokedAt) return finish("GRANT_REVOKED_CLOCK_UNTRUSTED", "none", []);
    if (now - grant.revokedAt >= READ_REVOCATION_GRACE_MS) return finish("GRANT_REVOKED_READ_GRACE_EXCEEDED", "none", []);
  }

  if (!ALLOWED_ENVS.has(request.env) || !ALLOWED_ENVS.has(identity.sessionEnv) || !ALLOWED_ENVS.has(grant.env) ||
      identity.sessionEnv !== request.env || grant.env !== request.env) return finish("ENV_MISMATCH", "none", []);
  if (!Array.isArray(grant.roles) || !grant.roles.includes(request.role)) return finish("ROLE_NOT_GRANTED", "none", []);

  const isHumanSession = identity.sessionType === "human_formal" || identity.sessionType === "human_temporary";
  if (request.role === "service_account" || request.role === "model") {
    if (isHumanSession) return finish("SERVICE_ACCOUNT_HUMAN_SESSION_FORBIDDEN", request.role, []);
    if (identity.sessionType !== (request.role === "service_account" ? "service_token" : "model_runtime")) return finish("SESSION_TYPE_MISMATCH", request.role, []);
  } else if (identity.sessionType !== "human_formal") return finish("SESSION_TYPE_MISMATCH", request.role, []);

  const effectiveOrgIds = intersect(identity.platformOrgIds, grant.orgIds);
  const { resource } = request;
  if (!resource || !own || !isSafeId(resource.resourceRef) || !isSafeId(resource.orgId) || !isSafeId(resource.batchId) ||
      own.ownerEnv !== request.env || own.ownerOrgId !== resource.orgId ||
      own.ownerBatchId !== resource.batchId || own.ownerResourceRef !== resource.resourceRef) {
    return finish("RESOURCE_OWNERSHIP_MISMATCH", request.role, effectiveOrgIds);
  }
  if (!effectiveOrgIds.includes(resource.orgId)) return finish("ORG_SCOPE_MISMATCH", request.role, effectiveOrgIds);
  if (!Array.isArray(grant.batchIds) || !grant.batchIds.includes(resource.batchId)) return finish("BATCH_SCOPE_MISMATCH", request.role, effectiveOrgIds);
  if (grant.allowedChannels && !grant.allowedChannels.includes(request.channel)) return finish("CHANNEL_NOT_ALLOWED", request.role, effectiveOrgIds);
  return finish(evaluateRolePolicy(request, context, identity, grant, effectiveOrgIds), request.role, effectiveOrgIds);
}
