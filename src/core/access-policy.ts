import type { ClaimEnv } from "./ports";

/** ADR 0020（proposed）已开页面与订阅撤权生效阈值（毫秒）；写操作撤权后 0ms 即刻拒绝。 */
export const READ_REVOCATION_GRACE_MS = 6_000;

export type AccessChannel = "read" | "write" | "attachment" | "export" | "subscribe";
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
  | "SESSION_TYPE_MISMATCH" | "GRANT_MISSING" | "POLICY_VERSION_MISSING" | "GRANT_NOT_EFFECTIVE" | "GRANT_EXPIRED"
  | "GRANT_REVOKED_WRITE_IMMEDIATE" | "GRANT_REVOKED_READ_GRACE_EXCEEDED" | "ENV_MISMATCH" | "ORG_SCOPE_MISMATCH"
  | "BATCH_SCOPE_MISMATCH" | "RESOURCE_OWNERSHIP_MISMATCH" | "ROLE_NOT_GRANTED" | "CHANNEL_NOT_ALLOWED"
  | "ACTION_NOT_ALLOWED" | "CASE_NOT_ASSIGNED" | "STAGE_ACTION_NOT_ALLOWED" | "CROSS_CASE_GRANT_FORBIDDEN"
  | "MANAGER_VERBATIM_CLOSED" | "MANAGER_ATTACHMENT_CLOSED" | "MANAGER_EXPORT_CLOSED" | "SELF_REVIEW_FORBIDDEN"
  | "REVIEW_NOT_ASSIGNED" | "CROSS_GATEKEEPER_FORBIDDEN" | "SCRIPT_DUAL_REVIEW_SAME_ACTOR" | "SCRIPT_REVIEW_INCOMPLETE"
  | "SCRIPT_VERSION_MISMATCH" | "SCRIPT_SCOPE_MISMATCH" | "SCRIPT_IMMUTABLE_VERSION" | "SCRIPT_VERSION_NOT_CONSUMABLE"
  | "SCRIPT_NO_APPROVED_BASELINE" | "AUTH_SELF_APPROVAL_FORBIDDEN" | "AUTH_DUAL_REVIEW_REQUIRED"
  | "AUTH_APPROVAL_EVIDENCE_REQUIRED" | "AUTH_SCOPE_ESCALATION_FORBIDDEN" | "AUTH_BUSINESS_PROXY_FORBIDDEN"
  | "SERVICE_ACCOUNT_HUMAN_SESSION_FORBIDDEN" | "SERVICE_TARGET_NOT_ALLOWED" | "MODEL_WRITE_FORBIDDEN"
  | "MODEL_APPROVAL_FORBIDDEN" | "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN" | "UNKNOWN_POLICY_CELL_DENIED";

export interface PlatformIdentity {
  readonly actorKey: string; readonly accountStatus: AccountStatus; readonly sessionType: SessionType;
  readonly sessionValid: boolean; readonly sessionEnv: ClaimEnv; readonly platformOrgIds: readonly string[];
  readonly platformAdmin?: boolean; readonly hasPagePermission?: boolean;
}

export interface ClaimGrant {
  readonly actorKey: string; readonly policyVersion: string; readonly env: ClaimEnv;
  readonly roles: readonly AccessRole[]; readonly orgIds: readonly string[]; readonly batchIds: readonly string[];
  readonly notBefore: number; readonly expiresAt: number; readonly revokedAt?: number;
  readonly allowedChannels?: readonly AccessChannel[];
  readonly assignedCaseIds?: readonly string[];
  readonly allowedStagesByCase?: Readonly<Record<string, readonly string[]>>;
  readonly managerFlags?: Readonly<{ allowCustomerVerbatim?: boolean; allowAttachment?: boolean; allowExport?: boolean }>;
  readonly assignedReviewTaskIds?: readonly string[];
  readonly scriptScopes?: readonly string[];
  readonly approvedAuthOrgIds?: readonly string[];
  readonly approvedAuthRoles?: readonly AccessRole[];
  readonly allowedServiceTargets?: readonly string[];
  readonly allowedModelTools?: readonly string[];
}

export interface ScriptReviewStamp {
  readonly actorKey: string; readonly version: string; readonly scope: string; readonly approved: boolean;
}

export interface ScriptResource {
  readonly scriptId: string; readonly version: string; readonly scope: string;
  readonly status: "candidate" | "published" | "withdrawn" | "invalidated";
  readonly submittedByActorKey?: string;
  readonly businessReview?: ScriptReviewStamp;
  readonly complianceReview?: ScriptReviewStamp;
  readonly activeApprovedBaselineVersion?: string | null;
}

export interface ResourceTarget {
  readonly resourceRef: string; readonly orgId: string; readonly batchId: string;
  readonly caseId?: string; readonly caseStage?: string;
  readonly ownerOrgId?: string; readonly ownerCaseId?: string; readonly borrowedFromCaseId?: string;
  readonly reviewTask?: Readonly<{ taskId: string; gatekeeper: "risk" | "quality"; submittedByActorKey: string; requiresIndependentReview: boolean }>;
  readonly script?: ScriptResource;
  readonly authOperation?: Readonly<{
    targetActorKey: string; requestedByActorKey?: string; reviewedByActorKey?: string;
    targetOrgIds?: readonly string[]; targetRoles?: readonly AccessRole[]; approvalEvidenceRef?: string;
  }>;
  readonly serviceTarget?: string;
  readonly modelTool?: Readonly<{ toolId: string; mode: "readonly" | "write" }>;
  readonly automationDelegation?: Readonly<{ humanActorKey: string; humanWouldBeAllowed: boolean }>;
  readonly sensitiveInput?: Readonly<{ customerVerbatim?: string; attachmentRaw?: string; traceableVerbatimId?: string }>;
}

export interface AccessRequest {
  readonly role: AccessRole; readonly clientSelectedRole?: AccessRole;
  readonly channel: AccessChannel; readonly action: AccessAction;
  readonly env: ClaimEnv; readonly resource: ResourceTarget;
}

export interface AccessContext {
  readonly now: number; readonly identitySourceAvailable: boolean;
  readonly identity: PlatformIdentity | null; readonly grant: ClaimGrant | null;
}

export interface AuditRecord {
  readonly actorKey: string; readonly effectiveRole: AccessRole | "none"; readonly action: AccessAction;
  readonly resourceRef: string; readonly scope: string; readonly policyVersion: string;
  readonly allowed: boolean; readonly decidedAt: number; readonly reasonCode: AccessReasonCode;
}

export interface AccessDecision {
  readonly allowed: boolean; readonly reasonCode: AccessReasonCode; readonly effectiveOrgIds: readonly string[];
  readonly stopDelivery: boolean; readonly clearScreen: boolean; readonly audit: AuditRecord;
}

const MUTATING_ACTIONS = new Set<AccessAction>([
  "case.service_action", "case.reassign", "case.underwrite_approve", "case.payout",
  "improvement.register", "improvement.dispatch", "improvement.verify", "policy.modify_formal", "auth.modify_list",
  "review.risk_decide", "review.quality_decide", "script.business_review", "script.compliance_review",
  "script.publish", "script.withdraw", "script.restore", "auth.grant_apply", "auth.grant_review",
  "auth.grant_execute", "auth.grant_revoke", "auth.grant_expire", "service.task_write", "service.projection_write",
]);
const MODEL_APPROVAL_ACTIONS = new Set<AccessAction>([
  "script.business_review", "script.compliance_review", "script.publish", "script.withdraw", "script.restore",
  "review.risk_decide", "review.quality_decide",
  "auth.grant_apply", "auth.grant_review", "auth.grant_execute", "auth.grant_revoke", "auth.grant_expire",
]);
const AUTH_ACTIONS = new Set<AccessAction>([
  "auth.grant_read", "auth.grant_apply", "auth.grant_review", "auth.grant_execute", "auth.grant_revoke", "auth.grant_expire",
]);

const nonEmpty = (v: string | undefined | null): v is string => typeof v === "string" && v.trim().length > 0;
const intersect = (a: readonly string[], b: readonly string[]) => [...new Set(a.filter(v => nonEmpty(v) && b.includes(v)))];

function evaluateScriptConsume(script: ScriptResource | undefined): AccessReasonCode {
  if (!script) return "RESOURCE_OWNERSHIP_MISMATCH";
  if (script.status !== "published") return "SCRIPT_VERSION_NOT_CONSUMABLE";
  return nonEmpty(script.activeApprovedBaselineVersion) && script.activeApprovedBaselineVersion === script.version
    ? "ALLOW" : "SCRIPT_NO_APPROVED_BASELINE";
}

function verifyDualScriptReviews(script: ScriptResource): AccessReasonCode {
  const { businessReview: biz, complianceReview: comp } = script;
  if (!biz?.approved || !comp?.approved || !nonEmpty(biz.actorKey) || !nonEmpty(comp.actorKey)) return "SCRIPT_REVIEW_INCOMPLETE";
  if (biz.version !== script.version || comp.version !== script.version) return "SCRIPT_VERSION_MISMATCH";
  if (biz.scope !== script.scope || comp.scope !== script.scope) return "SCRIPT_SCOPE_MISMATCH";
  if (biz.actorKey === comp.actorKey) return "SCRIPT_DUAL_REVIEW_SAME_ACTOR";
  if (nonEmpty(script.submittedByActorKey) && (biz.actorKey === script.submittedByActorKey || comp.actorKey === script.submittedByActorKey)) {
    return "SELF_REVIEW_FORBIDDEN";
  }
  return "ALLOW";
}

function evaluateRolePolicy(
  req: AccessRequest, identity: PlatformIdentity, grant: ClaimGrant, effectiveOrgIds: readonly string[],
): AccessReasonCode {
  const { role, channel, action, resource } = req;
  if (role === "adjuster") {
    if (action === "script.consume") {
      if (channel !== "read") return "CHANNEL_NOT_ALLOWED";
      if (nonEmpty(resource.caseId) && !(grant.assignedCaseIds ?? []).includes(resource.caseId)) return "CASE_NOT_ASSIGNED";
      return evaluateScriptConsume(resource.script);
    }
    if (!nonEmpty(resource.caseId)) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (nonEmpty(resource.borrowedFromCaseId) && resource.borrowedFromCaseId !== resource.caseId) return "CROSS_CASE_GRANT_FORBIDDEN";
    if (!(grant.assignedCaseIds ?? []).includes(resource.caseId)) return "CASE_NOT_ASSIGNED";
    if (action === "case.read") return channel === "read" || channel === "attachment" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action !== "case.service_action") return "ACTION_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    return nonEmpty(resource.caseStage) && (grant.allowedStagesByCase?.[resource.caseId] ?? []).includes(resource.caseStage) ? "ALLOW" : "STAGE_ACTION_NOT_ALLOWED";
  }
  if (role === "manager_readonly") {
    if (action === "manager.customer_verbatim_read") return grant.managerFlags?.allowCustomerVerbatim && channel === "read" ? "ALLOW" : "MANAGER_VERBATIM_CLOSED";
    if (channel === "attachment" || action === "manager.attachment_read") return grant.managerFlags?.allowAttachment ? "ALLOW" : "MANAGER_ATTACHMENT_CLOSED";
    if (channel === "export" || action === "manager.export") return grant.managerFlags?.allowExport ? "ALLOW" : "MANAGER_EXPORT_CLOSED";
    if (action === "manager.summary_read" || action === "manager.drilldown_read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "manager_improvement") {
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
    if (!task || !nonEmpty(task.taskId)) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (task.gatekeeper !== gate) return "CROSS_GATEKEEPER_FORBIDDEN";
    if (!(grant.assignedReviewTaskIds ?? []).includes(task.taskId)) return "REVIEW_NOT_ASSIGNED";
    if (action === "review.read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    return task.requiresIndependentReview && task.submittedByActorKey === identity.actorKey ? "SELF_REVIEW_FORBIDDEN" : "ALLOW";
  }
  if (role === "script_business_reviewer" || role === "script_compliance_reviewer" || role === "script_publisher") {
    const script = resource.script;
    if (!script || !nonEmpty(script.version) || !nonEmpty(script.scope)) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (!(grant.scriptScopes ?? []).includes(script.scope)) return "SCRIPT_SCOPE_MISMATCH";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    if (role !== "script_publisher") {
      const ownAction: AccessAction = role === "script_business_reviewer" ? "script.business_review" : "script.compliance_review";
      const peer = role === "script_business_reviewer" ? script.complianceReview : script.businessReview;
      if (action !== ownAction) return "ACTION_NOT_ALLOWED";
      if (script.status !== "candidate") return "SCRIPT_IMMUTABLE_VERSION";
      if (script.submittedByActorKey === identity.actorKey) return "SELF_REVIEW_FORBIDDEN";
      return peer?.actorKey === identity.actorKey ? "SCRIPT_DUAL_REVIEW_SAME_ACTOR" : "ALLOW";
    }
    if (action === "script.publish") return script.status === "candidate" ? verifyDualScriptReviews(script) : "SCRIPT_IMMUTABLE_VERSION";
    if (action === "script.withdraw") return script.status === "published" ? "ALLOW" : "SCRIPT_IMMUTABLE_VERSION";
    if (action === "script.restore") return script.status === "withdrawn" ? verifyDualScriptReviews(script) : "SCRIPT_IMMUTABLE_VERSION";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "auth_admin" || role === "auth_reviewer") {
    if (!AUTH_ACTIONS.has(action)) return "AUTH_BUSINESS_PROXY_FORBIDDEN";
    if (action === "auth.grant_read") return channel === "read" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (channel !== "write") return "CHANNEL_NOT_ALLOWED";
    const op = resource.authOperation;
    if (!op || !nonEmpty(op.targetActorKey)) return "RESOURCE_OWNERSHIP_MISMATCH";
    if (op.targetActorKey === identity.actorKey) return "AUTH_SELF_APPROVAL_FORBIDDEN";
    const allowedOrgs = intersect(grant.approvedAuthOrgIds ?? [], effectiveOrgIds);
    if (op.targetOrgIds && (!op.targetOrgIds.length || op.targetOrgIds.some(o => !allowedOrgs.includes(o)))) return "AUTH_SCOPE_ESCALATION_FORBIDDEN";
    if (op.targetRoles && (!op.targetRoles.length || op.targetRoles.some(r => !(grant.approvedAuthRoles ?? []).includes(r)))) return "AUTH_SCOPE_ESCALATION_FORBIDDEN";
    if (role === "auth_reviewer") {
      if (action !== "auth.grant_review") return "ACTION_NOT_ALLOWED";
      if (op.requestedByActorKey === identity.actorKey) return "AUTH_SELF_APPROVAL_FORBIDDEN";
      return nonEmpty(op.approvalEvidenceRef) ? "ALLOW" : "AUTH_APPROVAL_EVIDENCE_REQUIRED";
    }
    if (action === "auth.grant_apply") return "ALLOW";
    if (action === "auth.grant_execute") {
      if (!nonEmpty(op.reviewedByActorKey)) return "AUTH_DUAL_REVIEW_REQUIRED";
      if (op.reviewedByActorKey === identity.actorKey || op.reviewedByActorKey === op.targetActorKey) return "AUTH_SELF_APPROVAL_FORBIDDEN";
      return nonEmpty(op.approvalEvidenceRef) ? "ALLOW" : "AUTH_APPROVAL_EVIDENCE_REQUIRED";
    }
    return (action === "auth.grant_revoke" || action === "auth.grant_expire")
      ? (nonEmpty(op.approvalEvidenceRef) ? "ALLOW" : "AUTH_APPROVAL_EVIDENCE_REQUIRED") : "ACTION_NOT_ALLOWED";
  }
  if (role === "service_account") {
    if (resource.automationDelegation && !resource.automationDelegation.humanWouldBeAllowed) return "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN";
    if (!nonEmpty(resource.serviceTarget) || !(grant.allowedServiceTargets ?? []).includes(resource.serviceTarget)) return "SERVICE_TARGET_NOT_ALLOWED";
    if (action === "service.task_read" || action === "service.projection_read") return channel === "read" || channel === "subscribe" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "service.task_write" || action === "service.projection_write") return channel === "write" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  if (role === "model") {
    if (MODEL_APPROVAL_ACTIONS.has(action)) return "MODEL_APPROVAL_FORBIDDEN";
    if (channel === "write" || MUTATING_ACTIONS.has(action) || resource.modelTool?.mode === "write") return "MODEL_WRITE_FORBIDDEN";
    if (resource.automationDelegation && !resource.automationDelegation.humanWouldBeAllowed) return "AUTOMATION_HUMAN_ESCALATION_FORBIDDEN";
    if (action === "model.readonly_tool") return channel !== "read" ? "CHANNEL_NOT_ALLOWED" : resource.modelTool && (grant.allowedModelTools ?? []).includes(resource.modelTool.toolId) ? "ALLOW" : "ACTION_NOT_ALLOWED";
    if (action === "model.generate_suggestion") return channel === "read" ? "ALLOW" : "CHANNEL_NOT_ALLOWED";
    if (action === "script.consume") return channel === "read" ? evaluateScriptConsume(resource.script) : "CHANNEL_NOT_ALLOWED";
    return "ACTION_NOT_ALLOWED";
  }
  return "UNKNOWN_POLICY_CELL_DENIED";
}

/** ADR 0020（proposed）离线合成权限裁定核心：交集裁定、fail-closed 拒绝与脱敏最小审计。 */
export function evaluateAccessDecision(request: AccessRequest, context: AccessContext): AccessDecision {
  const { now, identitySourceAvailable, identity, grant } = context;
  const actorKey = nonEmpty(identity?.actorKey) ? identity.actorKey.trim() : "anonymous";
  const policyVersion = nonEmpty(grant?.policyVersion) ? grant.policyVersion.trim() : "none";
  const resourceRef = nonEmpty(request.resource.resourceRef) ? request.resource.resourceRef : "unknown";
  const scope = `${request.env}:${request.resource.orgId || "unknown"}:${request.resource.batchId || "unknown"}`;
  const finish = (reasonCode: AccessReasonCode, effectiveRole: AccessRole | "none", effectiveOrgIds: readonly string[]): AccessDecision => {
    const allowed = reasonCode === "ALLOW";
    const subscribeDenied = !allowed && request.channel === "subscribe";
    return {
      allowed, reasonCode, effectiveOrgIds, stopDelivery: subscribeDenied, clearScreen: subscribeDenied,
      audit: { actorKey, effectiveRole, action: request.action, resourceRef, scope, policyVersion, allowed, decidedAt: Number.isSafeInteger(now) ? now : 0, reasonCode },
    };
  };

  if (!identitySourceAvailable) return finish("IDENTITY_SOURCE_UNAVAILABLE", "none", []);
  if (!Number.isSafeInteger(now)) return finish("SESSION_INVALID", "none", []);
  if (!identity || !nonEmpty(identity.actorKey)) return finish("IDENTITY_MISSING", "none", []);
  if (identity.accountStatus !== "active") return finish("ACCOUNT_INACTIVE", "none", []);
  if (!identity.sessionValid) return finish("SESSION_INVALID", "none", []);
  if (!grant || grant.actorKey !== identity.actorKey) return finish("GRANT_MISSING", "none", []);
  if (!nonEmpty(grant.policyVersion)) return finish("POLICY_VERSION_MISSING", "none", []);
  if (!Number.isSafeInteger(grant.notBefore) || !Number.isSafeInteger(grant.expiresAt) || grant.expiresAt <= grant.notBefore) return finish("GRANT_EXPIRED", "none", []);
  if (now < grant.notBefore) return finish("GRANT_NOT_EFFECTIVE", "none", []);
  if (now >= grant.expiresAt) return finish("GRANT_EXPIRED", "none", []);
  if (grant.revokedAt !== undefined) {
    if (!Number.isSafeInteger(grant.revokedAt)) return finish("GRANT_REVOKED_WRITE_IMMEDIATE", "none", []);
    const elapsed = now - grant.revokedAt;
    if (elapsed >= 0) {
      if (request.channel === "write" || MUTATING_ACTIONS.has(request.action)) return finish("GRANT_REVOKED_WRITE_IMMEDIATE", "none", []);
      if (elapsed >= READ_REVOCATION_GRACE_MS) return finish("GRANT_REVOKED_READ_GRACE_EXCEEDED", "none", []);
    }
  }
  if (identity.sessionEnv !== request.env || grant.env !== request.env) return finish("ENV_MISMATCH", "none", []);
  if (!grant.roles.includes(request.role)) return finish("ROLE_NOT_GRANTED", "none", []);

  const isHumanSession = identity.sessionType === "human_formal" || identity.sessionType === "human_temporary";
  if (request.role === "service_account" || request.role === "model") {
    if (isHumanSession) return finish("SERVICE_ACCOUNT_HUMAN_SESSION_FORBIDDEN", request.role, []);
    const expectedSession = request.role === "service_account" ? "service_token" : "model_runtime";
    if (identity.sessionType !== expectedSession) return finish("SESSION_TYPE_MISMATCH", request.role, []);
  } else if (identity.sessionType !== "human_formal") {
    return finish("SESSION_TYPE_MISMATCH", request.role, []);
  }

  const effectiveOrgIds = intersect(identity.platformOrgIds, grant.orgIds);
  const { resource } = request;
  if (!nonEmpty(resource.resourceRef) || !nonEmpty(resource.orgId) || !nonEmpty(resource.batchId) ||
      (nonEmpty(resource.ownerOrgId) && resource.ownerOrgId !== resource.orgId) ||
      (nonEmpty(resource.ownerCaseId) && nonEmpty(resource.caseId) && resource.ownerCaseId !== resource.caseId)) {
    return finish("RESOURCE_OWNERSHIP_MISMATCH", request.role, effectiveOrgIds);
  }
  if (!effectiveOrgIds.includes(resource.orgId)) return finish("ORG_SCOPE_MISMATCH", request.role, effectiveOrgIds);
  if (!grant.batchIds.includes(resource.batchId)) return finish("BATCH_SCOPE_MISMATCH", request.role, effectiveOrgIds);
  if (grant.allowedChannels && !grant.allowedChannels.includes(request.channel)) return finish("CHANNEL_NOT_ALLOWED", request.role, effectiveOrgIds);
  return finish(evaluateRolePolicy(request, identity, grant, effectiveOrgIds), request.role, effectiveOrgIds);
}
