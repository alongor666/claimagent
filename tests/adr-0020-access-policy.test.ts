import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  evaluateAccessDecision,
  type AccessContext,
  type AccessRequest,
  type AuthApprovalRecord,
  type AuthOperation,
  type AuthoritativeOwnership,
  type ClaimGrant,
  type PlatformIdentity,
  type ScriptResource,
} from "../src/core/access-policy";

/** 全程离线合成夹具（ADR 0020 proposed · 两组织 × 两合成案；所有时间阈值均使用独立字面量）。 */
const NOW = 1_766_000_000_000;
const ORG_NORTH = "org-north";
const ORG_SOUTH = "org-south";
const BATCH_ACTIVE = "batch-synth-2026-01";
const BATCH_OTHER = "batch-synth-2026-02";
const POLICY_V1 = "adr0020-synth-v1";
const SCOPE_KEY = "org-north:intake";

const CASES = {
  n1: { orgId: ORG_NORTH, caseId: "case-n1", ref: "case:case-n1" },
  n2: { orgId: ORG_NORTH, caseId: "case-n2", ref: "case:case-n2" },
  s1: { orgId: ORG_SOUTH, caseId: "case-s1", ref: "case:case-s1" },
  s2: { orgId: ORG_SOUTH, caseId: "case-s2", ref: "case:case-s2" },
} as const;

const own = (overrides: Partial<AuthoritativeOwnership> = {}): AuthoritativeOwnership => ({
  ownerEnv: "prod", ownerOrgId: ORG_NORTH, ownerBatchId: BATCH_ACTIVE, ownerResourceRef: CASES.n1.ref,
  ownerCaseId: CASES.n1.caseId, ...overrides,
});

const mkIdentity = (overrides: Partial<PlatformIdentity> = {}): PlatformIdentity => ({
  actorKey: "actor-adj-n1", accountStatus: "active", sessionType: "human_formal",
  sessionValid: true, sessionEnv: "prod", platformOrgIds: [ORG_NORTH], ...overrides,
});

const mkGrant = (overrides: Partial<ClaimGrant> = {}): ClaimGrant => ({
  actorKey: "actor-adj-n1", policyVersion: POLICY_V1, env: "prod", roles: ["adjuster"],
  orgIds: [ORG_NORTH], batchIds: [BATCH_ACTIVE], notBefore: NOW - 60_000, expiresAt: NOW + 3_600_000,
  assignedCaseIds: [CASES.n1.caseId], allowedStagesByCase: { [CASES.n1.caseId]: ["intake"] },
  scriptScopes: [SCOPE_KEY], ...overrides,
});

const mkCtx = (overrides: Partial<AccessContext> = {}): AccessContext => ({
  now: NOW, identitySourceAvailable: true, activePolicyVersions: [POLICY_V1],
  identity: mkIdentity(), grant: mkGrant(), ...overrides,
});

const mkCaseReq = (
  c: { orgId: string; caseId: string; ref: string } = CASES.n1,
  overrides: Partial<AccessRequest> = {},
): AccessRequest => ({
  role: "adjuster", channel: "read", action: "case.read", env: "prod",
  resource: {
    resourceRef: c.ref, orgId: c.orgId, batchId: BATCH_ACTIVE, caseId: c.caseId, caseStage: "intake",
    ownership: own({ ownerOrgId: c.orgId, ownerResourceRef: c.ref, ownerCaseId: c.caseId }),
  },
  ...overrides,
});

const mkBoardRes = (orgId = ORG_NORTH, batchId = BATCH_ACTIVE) => ({
  resourceRef: `board:${orgId}`, orgId, batchId,
  ownership: own({ ownerOrgId: orgId, ownerBatchId: batchId, ownerResourceRef: `board:${orgId}`, ownerCaseId: undefined }),
});

const mkScript = (overrides: Partial<ScriptResource> = {}): ScriptResource => ({
  scriptId: "script-intake-01", version: "v1",
  scope: { env: "prod", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, scopeKey: SCOPE_KEY },
  status: "candidate", submittedByActorKey: "actor-mgr-imp-n",
  businessReview: { scriptId: "script-intake-01", version: "v1", scopeKey: SCOPE_KEY, actorKey: "actor-scr-biz", approved: true },
  complianceReview: { scriptId: "script-intake-01", version: "v1", scopeKey: SCOPE_KEY, actorKey: "actor-scr-comp", approved: true },
  ...overrides,
});

const mkScriptRes = (script: ScriptResource, extra: Partial<AccessRequest["resource"]> = {}) => ({
  resourceRef: `script:${script.scriptId}/${script.version}`, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script,
  ownership: own({
    ownerResourceRef: `script:${script.scriptId}/${script.version}`, ownerCaseId: extra.caseId,
    ownerScriptId: script.scriptId, ownerScriptVersion: script.version,
  }),
  ...extra,
});

describe("ADR 0020 交集、fail-closed、运行时强校验与防提权（P1-04 / P1-08）", () => {
  it("计算 platformScope ∩ claimGrantScope 并拒绝跨组织、跨批次、跨环境与归属缺失/冲突", () => {
    const byGrant = evaluateAccessDecision(
      mkCaseReq(CASES.s1),
      mkCtx({ identity: mkIdentity({ platformOrgIds: [ORG_NORTH, ORG_SOUTH] }), grant: mkGrant({ orgIds: [ORG_NORTH], assignedCaseIds: [CASES.n1.caseId, CASES.s1.caseId] }) }),
    );
    expect(byGrant.allowed).toBe(false);
    expect(byGrant.reasonCode).toBe("ORG_SCOPE_MISMATCH");
    expect(byGrant.effectiveOrgIds).toEqual([ORG_NORTH]);

    const byPlatform = evaluateAccessDecision(
      mkCaseReq(CASES.s2),
      mkCtx({ identity: mkIdentity({ platformOrgIds: [ORG_NORTH] }), grant: mkGrant({ orgIds: [ORG_NORTH, ORG_SOUTH], assignedCaseIds: [CASES.s2.caseId] }) }),
    );
    expect(byPlatform.reasonCode).toBe("ORG_SCOPE_MISMATCH");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { env: "demo" }), mkCtx()).reasonCode).toBe("ENV_MISMATCH");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { resource: { ...mkCaseReq().resource, batchId: BATCH_OTHER, ownership: own({ ownerBatchId: BATCH_OTHER }) } }), mkCtx()).reasonCode).toBe("BATCH_SCOPE_MISMATCH");

    // 权威归属缺失、同引用身份歧义与跨组织/跨案冲突（P1-04）
    const ownershipNegatives: Array<Partial<AccessRequest["resource"]>> = [
      { ownership: undefined },
      { ownership: own({ ownerOrgId: ORG_SOUTH }) },
      { ownership: own({ ownerBatchId: BATCH_OTHER }) },
      { ownership: own({ ownerResourceRef: CASES.n2.ref }) },
      { ownership: own({ ownerCaseId: undefined }) },
      { ownership: own({ ownerCaseId: CASES.n2.caseId }) },
    ];
    for (const bad of ownershipNegatives) {
      expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { resource: { ...mkCaseReq().resource, ...bad } }), mkCtx()).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    }
  });

  it("严格运行时枚举、布尔真值、已知有效版本、键规范化与原型链防御（P1-08）", () => {
    const cases: Array<[string, AccessRequest, AccessContext, string]> = [
      ["身份源不可用", mkCaseReq(), mkCtx({ identitySourceAvailable: false }), "IDENTITY_SOURCE_UNAVAILABLE"],
      ["身份源非布尔真值", mkCaseReq(), mkCtx({ identitySourceAvailable: "true" as unknown as boolean }), "IDENTITY_SOURCE_UNAVAILABLE"],
      ["身份缺失", mkCaseReq(), mkCtx({ identity: null }), "IDENTITY_MISSING"],
      ["actorKey含空白未规范化", mkCaseReq(), mkCtx({ identity: mkIdentity({ actorKey: " actor-adj-n1 " }), grant: mkGrant({ actorKey: " actor-adj-n1 " }) }), "IDENTITY_MISSING"],
      ["账号停用", mkCaseReq(), mkCtx({ identity: mkIdentity({ accountStatus: "disabled" }) }), "ACCOUNT_INACTIVE"],
      ["账号离职", mkCaseReq(), mkCtx({ identity: mkIdentity({ accountStatus: "offboarded" }) }), "ACCOUNT_INACTIVE"],
      ["会话非布尔真值", mkCaseReq(), mkCtx({ identity: mkIdentity({ sessionValid: 1 as unknown as boolean }) }), "SESSION_INVALID"],
      ["临时人类会话", mkCaseReq(), mkCtx({ identity: mkIdentity({ sessionType: "human_temporary" }) }), "SESSION_TYPE_MISMATCH"],
      ["未知大写环境", mkCaseReq(CASES.n1, { env: "PROD" as unknown as "prod" }), mkCtx({ identity: mkIdentity({ sessionEnv: "PROD" as unknown as "prod" }), grant: mkGrant({ env: "PROD" as unknown as "prod" }) }), "ENV_MISMATCH"],
      ["授权缺失", mkCaseReq(), mkCtx({ grant: null }), "GRANT_MISSING"],
      ["版本空白", mkCaseReq(), mkCtx({ grant: mkGrant({ policyVersion: "  " }) }), "POLICY_VERSION_MISSING"],
      ["版本不在已知有效集", mkCaseReq(), mkCtx({ grant: mkGrant({ policyVersion: "adr0020-legacy-v0" }) }), "POLICY_VERSION_INACTIVE"],
      ["授权未生效", mkCaseReq(), mkCtx({ grant: mkGrant({ notBefore: NOW + 1 }) }), "GRANT_NOT_EFFECTIVE"],
      ["授权到期", mkCaseReq(), mkCtx({ grant: mkGrant({ expiresAt: NOW }) }), "GRANT_EXPIRED"],
    ];
    for (const [, req, ctx, expected] of cases) {
      expect(evaluateAccessDecision(req, ctx).reasonCode).toBe(expected);
    }

    // Object.hasOwn 原型链防绕过：继承属性名（如 "protoCase" 挂在原型上）不得命中阶段表
    const inheritedStages = Object.create({ [CASES.n1.caseId]: ["intake"] }) as Record<string, readonly string[]>;
    const protoBypass = evaluateAccessDecision(
      mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }),
      mkCtx({ grant: mkGrant({ allowedStagesByCase: inheritedStages }) }),
    );
    expect(protoBypass.allowed).toBe(false);
    expect(protoBypass.reasonCode).toBe("STAGE_ACTION_NOT_ALLOWED");
  });

  it("撤权语义：写与时钟倒挂 0ms 即刻拒；新请求/附件/导出即刻拒；既有页面与订阅 5999 放行、6000/6001 拒绝并置清屏停投递（P1-01 / P1-02）", () => {
    const revokedGrant = mkGrant({ revoked: true, revokedAt: NOW });
    // 写操作：0ms 与时钟倒挂（now < revokedAt）及无时间戳撤权事实一律即刻拒绝
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }), mkCtx({ now: NOW, grant: revokedGrant })).reasonCode).toBe("GRANT_REVOKED_WRITE_IMMEDIATE");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }), mkCtx({ now: NOW - 5, grant: revokedGrant })).reasonCode).toBe("GRANT_REVOKED_WRITE_IMMEDIATE");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }), mkCtx({ now: NOW, grant: mkGrant({ revoked: true }) })).reasonCode).toBe("GRANT_REVOKED_WRITE_IMMEDIATE");

    // 新请求、附件与导出无宽限
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "read", sessionContext: "new_request" }), mkCtx({ now: NOW + 100, grant: revokedGrant })).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "attachment", sessionContext: "existing_page" }), mkCtx({ now: NOW + 100, grant: revokedGrant })).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");
    expect(evaluateAccessDecision(
      { role: "manager_readonly", channel: "export", sessionContext: "existing_page", action: "manager.export", env: "prod", resource: mkBoardRes() },
      mkCtx({ now: NOW + 100, grant: mkGrant({ roles: ["manager_readonly"], managerFlags: { allowExport: true }, revoked: true, revokedAt: NOW }) }),
    ).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");

    // 既有页面（existing_page）与既有订阅（existing_subscription）独立字面量 5999 / 6000 / 6001 与倒挂 -1
    const pageReq = mkCaseReq(CASES.n1, { channel: "read", sessionContext: "existing_page" });
    const subReq = mkCaseReq(CASES.n1, { channel: "subscribe", sessionContext: "existing_subscription" });

    const pageSkew = evaluateAccessDecision(pageReq, mkCtx({ now: NOW - 1, grant: revokedGrant }));
    expect(pageSkew.reasonCode).toBe("GRANT_REVOKED_CLOCK_UNTRUSTED");
    expect(pageSkew.clearScreen).toBe(true);
    expect(pageSkew.stopDelivery).toBe(false);

    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 5999, grant: revokedGrant })).allowed).toBe(true);
    const page6000 = evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 6000, grant: revokedGrant }));
    expect(page6000.reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
    expect(page6000.clearScreen).toBe(true);
    expect(page6000.stopDelivery).toBe(false);
    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 6001, grant: revokedGrant })).reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");

    expect(evaluateAccessDecision(subReq, mkCtx({ now: NOW + 5999, grant: revokedGrant })).allowed).toBe(true);
    const sub6000 = evaluateAccessDecision(subReq, mkCtx({ now: NOW + 6000, grant: revokedGrant }));
    expect(sub6000.reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
    expect(sub6000.clearScreen).toBe(true);
    expect(sub6000.stopDelivery).toBe(true);
    expect(evaluateAccessDecision(subReq, mkCtx({ now: NOW + 6001, grant: revokedGrant })).reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
  });

  it("防提权红线：platformAdmin、clientSelectedRole、hasPagePermission 均不得单独授予或绕过", () => {
    const adminId = mkIdentity({ actorKey: "actor-platform-admin", platformAdmin: true, hasPagePermission: true, platformOrgIds: [ORG_NORTH, ORG_SOUTH] });
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { clientSelectedRole: "adjuster" }), mkCtx({ identity: adminId, grant: null })).reasonCode).toBe("GRANT_MISSING");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n2), mkCtx({ identity: adminId, grant: mkGrant({ actorKey: "actor-platform-admin" }) })).reasonCode).toBe("CASE_NOT_ASSIGNED");
    expect(evaluateAccessDecision(
      { role: "manager_improvement", clientSelectedRole: "manager_improvement", channel: "write", action: "improvement.register", env: "prod", resource: mkBoardRes() },
      mkCtx({ identity: adminId, grant: mkGrant({ actorKey: "actor-platform-admin", roles: ["manager_readonly"] }) }),
    ).reasonCode).toBe("ROLE_NOT_GRANTED");
  });
});

describe("ADR 0020 七类主体正向与拒绝面矩阵（P1-03 / P1-05 / P1-06 / P2-01 / P2-02）", () => {
  it("1. 顾问（adjuster）：分派案正向与同组织未分派/跨组织/借案/越级阶段/越级动作/导出拒绝", () => {
    for (const [channel, action] of [["read", "case.read"], ["attachment", "case.read"], ["subscribe", "case.read"], ["write", "case.service_action"]] as const) {
      expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel, action }), mkCtx()).allowed).toBe(true);
    }
    expect(evaluateAccessDecision(mkCaseReq(CASES.n2), mkCtx()).reasonCode).toBe("CASE_NOT_ASSIGNED");
    expect(evaluateAccessDecision(mkCaseReq(CASES.s1), mkCtx()).reasonCode).toBe("ORG_SCOPE_MISMATCH");
    expect(evaluateAccessDecision(
      mkCaseReq(CASES.n2, { channel: "write", action: "case.service_action", resource: { ...mkCaseReq(CASES.n2).resource, borrowedFromCaseId: CASES.n1.caseId } }),
      mkCtx(),
    ).reasonCode).toBe("CROSS_CASE_GRANT_FORBIDDEN");
    expect(evaluateAccessDecision(
      mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action", resource: { ...mkCaseReq().resource, caseStage: "payout_stage" } }),
      mkCtx(),
    ).reasonCode).toBe("STAGE_ACTION_NOT_ALLOWED");
    for (const denied of ["case.reassign", "case.underwrite_approve", "case.payout"] as const) {
      expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: denied }), mkCtx()).reasonCode).toBe("ACTION_NOT_ALLOWED");
    }
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "export", action: "case.read" }), mkCtx()).reasonCode).toBe("CHANNEL_NOT_ALLOWED");
  });

  it("2-3. 经理只读（规范动作+通道绑定，P1-03）与经理整改写入分离", () => {
    const board = mkBoardRes();
    const roCtx = (flags?: ClaimGrant["managerFlags"]) => mkCtx({
      identity: mkIdentity({ actorKey: "actor-mgr-ro-n" }),
      grant: mkGrant({ actorKey: "actor-mgr-ro-n", roles: ["manager_readonly"], managerFlags: flags }),
    });
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.summary_read", env: "prod", resource: board }, roCtx()).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "subscribe", action: "manager.drilldown_read", env: "prod", resource: board }, roCtx()).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.customer_verbatim_read", env: "prod", resource: board }, roCtx()).reasonCode).toBe("MANAGER_VERBATIM_CLOSED");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "attachment", action: "manager.attachment_read", env: "prod", resource: board }, roCtx()).reasonCode).toBe("MANAGER_ATTACHMENT_CLOSED");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "export", action: "manager.export", env: "prod", resource: board }, roCtx()).reasonCode).toBe("MANAGER_EXPORT_CLOSED");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.summary_read", env: "prod", resource: mkBoardRes(ORG_SOUTH) }, roCtx()).reasonCode).toBe("ORG_SCOPE_MISMATCH");

    // 显式开启例外标志后仅规范（动作+通道）配对放行，错配组合一律拒绝（P1-03）
    const openFlags = { allowCustomerVerbatim: true, allowAttachment: true, allowExport: true };
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.customer_verbatim_read", env: "prod", resource: board }, roCtx(openFlags)).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "attachment", action: "manager.attachment_read", env: "prod", resource: board }, roCtx(openFlags)).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "export", action: "manager.export", env: "prod", resource: board }, roCtx(openFlags)).allowed).toBe(true);
    const mismatched: Array<[AccessRequest["channel"], AccessRequest["action"], string]> = [
      ["attachment", "case.service_action", "ACTION_NOT_ALLOWED"],
      ["export", "case.payout", "ACTION_NOT_ALLOWED"],
      ["attachment", "manager.summary_read", "CHANNEL_NOT_ALLOWED"],
      ["read", "manager.attachment_read", "CHANNEL_NOT_ALLOWED"],
      ["read", "manager.export", "CHANNEL_NOT_ALLOWED"],
      ["export", "manager.customer_verbatim_read", "CHANNEL_NOT_ALLOWED"],
    ];
    for (const [channel, action, expected] of mismatched) {
      expect(evaluateAccessDecision({ role: "manager_readonly", channel, action, env: "prod", resource: board }, roCtx(openFlags)).reasonCode).toBe(expected);
    }

    const impCtx = mkCtx({ identity: mkIdentity({ actorKey: "actor-mgr-imp-n" }), grant: mkGrant({ actorKey: "actor-mgr-imp-n", roles: ["manager_improvement"] }) });
    expect(evaluateAccessDecision({ role: "manager_improvement", channel: "read", action: "improvement.evidence_read", env: "prod", resource: board }, impCtx).allowed).toBe(true);
    for (const ok of ["improvement.register", "improvement.dispatch", "improvement.verify"] as const) {
      expect(evaluateAccessDecision({ role: "manager_improvement", channel: "write", action: ok, env: "prod", resource: board }, impCtx).allowed).toBe(true);
    }
    for (const deny of ["policy.modify_formal", "auth.modify_list", "script.publish"] as const) {
      expect(evaluateAccessDecision({ role: "manager_improvement", channel: "write", action: deny, env: "prod", resource: board }, impCtx).reasonCode).toBe("ACTION_NOT_ALLOWED");
    }
  });

  it("4. 风控与品质双闸官：本岗读写、独立事项岗别负例、缺提交者与品质自审对称断言（P1-04 / P1-08 / P2-01）", () => {
    const mkRevCtx = (actorKey: string, role: "risk_reviewer" | "quality_reviewer", taskIds: string[]) => mkCtx({
      identity: mkIdentity({ actorKey }), grant: mkGrant({ actorKey, roles: [role], assignedReviewTaskIds: taskIds }),
    });
    const mkTaskRes = (taskId: string, gatekeeper: "risk" | "quality", submittedByActorKey?: string, ownerTaskId: string | null = taskId) => ({
      resourceRef: `review:${taskId}`, orgId: ORG_NORTH, batchId: BATCH_ACTIVE,
      reviewTask: { taskId, gatekeeper, submittedByActorKey, requiresIndependentReview: true },
      ownership: own({ ownerResourceRef: `review:${taskId}`, ownerCaseId: undefined, ownerTaskId: ownerTaskId ?? undefined }),
    });
    const riskCtx = mkRevCtx("actor-risk-n", "risk_reviewer", ["rev-risk-1", "rev-wrong-gate"]);
    const qualCtx = mkRevCtx("actor-qual-n", "quality_reviewer", ["rev-qual-1"]);

    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "read", action: "review.read", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-adj-n1") }, riskCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-adj-n1") }, riskCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "quality_reviewer", channel: "read", action: "review.read", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-adj-n1") }, qualCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "quality_reviewer", channel: "write", action: "review.quality_decide", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-adj-n1") }, qualCtx).allowed).toBe(true);

    // 独立事项岗别负例（本岗动作 + 已分派 taskId + 错误 gatekeeper，锁定 M4）
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-wrong-gate", "quality", "actor-adj-n1") }, riskCtx).reasonCode).toBe("CROSS_GATEKEEPER_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.quality_decide", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-adj-n1") }, riskCtx).reasonCode).toBe("CROSS_GATEKEEPER_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-unassigned", "risk", "actor-adj-n1") }, riskCtx).reasonCode).toBe("REVIEW_NOT_ASSIGNED");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-risk-n") }, riskCtx).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "quality_reviewer", channel: "write", action: "review.quality_decide", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-qual-n") }, qualCtx).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", undefined) }, riskCtx).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-adj-n1", null) }, riskCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
  });

  it("5. 话术三岗与消费：状态流转、单份审签失配、缺提交者、跨范围与消费范围校验（P1-05 / P2-02）", () => {
    const mkSCtx = (actorKey: string, roles: ClaimGrant["roles"], scriptScopes = [SCOPE_KEY]) => mkCtx({
      identity: mkIdentity({ actorKey }), grant: mkGrant({ actorKey, roles, scriptScopes }),
    });
    const pubRecord = { scriptId: "script-intake-01", version: "v1", scopeKey: SCOPE_KEY, publishedByActorKey: "actor-scr-pub", publishedAt: NOW - 1_000 };
    const baseline = { scriptId: "script-intake-01", version: "v1", scopeKey: SCOPE_KEY, env: "prod" as const, orgId: ORG_NORTH, batchId: BATCH_ACTIVE };

    // 状态流转：candidate -> business_review -> compliance_review -> publish -> consume(adjuster & model) -> withdraw -> consume(denied) -> restore
    let state = mkScript({ businessReview: undefined, complianceReview: undefined });
    expect(evaluateAccessDecision({ role: "script_business_reviewer", channel: "write", action: "script.business_review", env: "prod", resource: mkScriptRes(state) }, mkSCtx("actor-scr-biz", ["script_business_reviewer"])).allowed).toBe(true);
    state = { ...state, businessReview: mkScript().businessReview };
    expect(evaluateAccessDecision({ role: "script_compliance_reviewer", channel: "write", action: "script.compliance_review", env: "prod", resource: mkScriptRes(state) }, mkSCtx("actor-scr-comp", ["script_compliance_reviewer"])).allowed).toBe(true);
    state = { ...state, complianceReview: mkScript().complianceReview };
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(state) }, mkSCtx("actor-scr-pub", ["script_publisher"])).allowed).toBe(true);
    state = { ...state, status: "published", publishRecord: pubRecord, activeApprovedBaseline: baseline };
    expect(evaluateAccessDecision({ role: "adjuster", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(state, { caseId: CASES.n1.caseId }) }, mkCtx()).allowed).toBe(true);
    expect(evaluateAccessDecision(
      { role: "model", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(state) },
      mkCtx({ identity: mkIdentity({ actorKey: "actor-model-ro", sessionType: "model_runtime" }), grant: mkGrant({ actorKey: "actor-model-ro", roles: ["model"], scriptScopes: [SCOPE_KEY] }) }),
    ).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.withdraw", env: "prod", resource: mkScriptRes(state) }, mkSCtx("actor-scr-pub", ["script_publisher"])).allowed).toBe(true);
    state = { ...state, status: "withdrawn", activeApprovedBaseline: null };
    expect(evaluateAccessDecision({ role: "adjuster", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(state, { caseId: CASES.n1.caseId }) }, mkCtx()).reasonCode).toBe("SCRIPT_VERSION_NOT_CONSUMABLE");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.restore", env: "prod", resource: mkScriptRes(state) }, mkSCtx("actor-scr-pub", ["script_publisher"])).allowed).toBe(true);

    // 单份审签版本/范围/scriptId 独立失配（锁定 M5）、缺提交者、同人兼审、外层范围错配、无发布记录、无基线与无消费范围
    const pubCtx = mkSCtx("actor-scr-pub", ["script_publisher"]);
    const baseV2 = mkScript({
      version: "v2",
      businessReview: { scriptId: "script-intake-01", version: "v2", scopeKey: SCOPE_KEY, actorKey: "actor-scr-biz", approved: true },
      complianceReview: { scriptId: "script-intake-01", version: "v2", scopeKey: SCOPE_KEY, actorKey: "actor-scr-comp", approved: true },
    });
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes({ ...baseV2, businessReview: { ...baseV2.businessReview!, version: "v1" } }) }, pubCtx).reasonCode).toBe("SCRIPT_VERSION_MISMATCH");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes({ ...baseV2, complianceReview: { ...baseV2.complianceReview!, version: "v1" } }) }, pubCtx).reasonCode).toBe("SCRIPT_VERSION_MISMATCH");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes({ ...baseV2, businessReview: { ...baseV2.businessReview!, scopeKey: "org-north:other" } }) }, pubCtx).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes({ ...baseV2, complianceReview: { ...baseV2.complianceReview!, scriptId: "script-other" } }) }, pubCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(mkScript({ submittedByActorKey: undefined })) }, pubCtx).reasonCode).toBe("SCRIPT_SUBMITTER_MISSING");
    expect(evaluateAccessDecision({ role: "script_compliance_reviewer", channel: "write", action: "script.compliance_review", env: "prod", resource: mkScriptRes(mkScript({ complianceReview: undefined })) }, mkSCtx("actor-scr-biz", ["script_business_reviewer", "script_compliance_reviewer"])).reasonCode).toBe("SCRIPT_DUAL_REVIEW_SAME_ACTOR");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(mkScript({ complianceReview: { ...mkScript().complianceReview!, actorKey: "actor-scr-biz" } })) }, pubCtx).reasonCode).toBe("SCRIPT_DUAL_REVIEW_SAME_ACTOR");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(mkScript({ scope: { env: "prod", orgId: ORG_SOUTH, batchId: BATCH_ACTIVE, scopeKey: SCOPE_KEY } })) }, pubCtx).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.withdraw", env: "prod", resource: mkScriptRes(mkScript({ status: "published", publishRecord: undefined })) }, pubCtx).reasonCode).toBe("SCRIPT_IMMUTABLE_VERSION");
    expect(evaluateAccessDecision({ role: "adjuster", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes({ ...state, status: "published", publishRecord: pubRecord, activeApprovedBaseline: null }, { caseId: CASES.n1.caseId }) }, mkCtx()).reasonCode).toBe("SCRIPT_NO_APPROVED_BASELINE");
    expect(evaluateAccessDecision({ role: "model", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes({ ...state, status: "published", publishRecord: pubRecord, activeApprovedBaseline: baseline }) }, mkCtx({ identity: mkIdentity({ actorKey: "actor-model-ro", sessionType: "model_runtime" }), grant: mkGrant({ actorKey: "actor-model-ro", roles: ["model"], scriptScopes: [] }) })).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
  });

  it("6. 授权管理与复核：必填作用域、独立审批记录绑定与四方分离（P1-06）", () => {
    const mkACtx = (actorKey: string, role: "auth_admin" | "auth_reviewer") => mkCtx({
      identity: mkIdentity({ actorKey }),
      grant: mkGrant({ actorKey, roles: [role], approvedAuthOrgIds: [ORG_NORTH], approvedAuthRoles: ["adjuster", "manager_readonly"] }),
    });
    const approval: AuthApprovalRecord = {
      requestId: "auth-req-01", targetActorKey: "actor-adj-n2", requestedByActorKey: "actor-auth-req", reviewedByActorKey: "actor-auth-rev",
      targetEnv: "prod", targetOrgIds: [ORG_NORTH], targetBatchIds: [BATCH_ACTIVE], targetRoles: ["adjuster"],
      targetPolicyVersion: POLICY_V1, approved: true, expiresAt: NOW + 60_000, approvalEvidenceRef: "apr-synth-001",
    };
    const mkOp = (overrides: Partial<AuthOperation> = {}): AuthOperation => ({
      requestId: "auth-req-01", targetActorKey: "actor-adj-n2", requestedByActorKey: "actor-auth-req",
      targetEnv: "prod", targetOrgIds: [ORG_NORTH], targetBatchIds: [BATCH_ACTIVE], targetRoles: ["adjuster"],
      targetPolicyVersion: POLICY_V1, approvalEvidenceRef: "apr-synth-001", approvalRecord: approval, ...overrides,
    });
    const mkAuthRes = (authOperation: AuthOperation) => ({
      resourceRef: "auth:auth-req-01", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation,
      ownership: own({ ownerResourceRef: "auth:auth-req-01", ownerCaseId: undefined }),
    });

    const reqCtx = mkACtx("actor-auth-req", "auth_admin");
    const revCtx = mkACtx("actor-auth-rev", "auth_reviewer");
    const execCtx = mkACtx("actor-auth-adm", "auth_admin");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_apply", env: "prod", resource: mkAuthRes(mkOp()) }, reqCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_reviewer", channel: "write", action: "auth.grant_review", env: "prod", resource: mkAuthRes(mkOp()) }, revCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp()) }, execCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_revoke", env: "prod", resource: mkAuthRes(mkOp()) }, execCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_expire", env: "prod", resource: mkAuthRes(mkOp()) }, execCtx).allowed).toBe(true);

    // 缺必填作用域、审批失配/过期/撤回、四方碰撞、越权扩范围与代行主业务
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_revoke", env: "prod", resource: mkAuthRes(mkOp({ targetOrgIds: undefined })) }, execCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ approvalRecord: { ...approval, targetRoles: ["manager_readonly"] } })) }, execCtx).reasonCode).toBe("AUTH_APPROVAL_MISMATCH");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ approvalRecord: { ...approval, expiresAt: NOW } })) }, execCtx).reasonCode).toBe("AUTH_DUAL_REVIEW_REQUIRED");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ approvalRecord: { ...approval, revoked: true } })) }, execCtx).reasonCode).toBe("AUTH_DUAL_REVIEW_REQUIRED");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ requestedByActorKey: "actor-auth-adm", approvalRecord: { ...approval, requestedByActorKey: "actor-auth-adm" } })) }, execCtx).reasonCode).toBe("AUTH_SELF_APPROVAL_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ targetActorKey: "actor-auth-adm", approvalRecord: { ...approval, targetActorKey: "actor-auth-adm" } })) }, execCtx).reasonCode).toBe("AUTH_SELF_APPROVAL_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_apply", env: "prod", resource: mkAuthRes(mkOp({ targetOrgIds: [ORG_SOUTH] })) }, reqCtx).reasonCode).toBe("AUTH_SCOPE_ESCALATION_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "read", action: "case.read", env: "prod", resource: mkCaseReq().resource }, execCtx).reasonCode).toBe("AUTH_BUSINESS_PROXY_FORBIDDEN");
  });

  it("7. 服务账号与模型：目标绑定、严禁人类会话、严格只读白名单工具与委托证明（P1-04 / P1-08）", () => {
    const svcCtx = mkCtx({ identity: mkIdentity({ actorKey: "actor-svc-proj", sessionType: "service_token" }), grant: mkGrant({ actorKey: "actor-svc-proj", roles: ["service_account"], allowedServiceTargets: ["projection:north-kpi"] }) });
    const svcRes = (target = "projection:north-kpi", ownerTarget: string | null = target) => ({
      resourceRef: target, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, serviceTarget: target,
      ownership: own({ ownerResourceRef: target, ownerCaseId: undefined, ownerServiceTarget: ownerTarget ?? undefined }),
    });
    expect(evaluateAccessDecision({ role: "service_account", channel: "write", action: "service.projection_write", env: "prod", resource: svcRes() }, svcCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "service_account", channel: "write", action: "service.projection_write", env: "prod", resource: svcRes("projection:north-kpi", null) }, svcCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision({ role: "service_account", channel: "write", action: "service.projection_write", env: "prod", resource: svcRes("projection:other") }, svcCtx).reasonCode).toBe("SERVICE_TARGET_NOT_ALLOWED");
    expect(evaluateAccessDecision({ role: "service_account", channel: "read", action: "service.projection_read", env: "prod", resource: svcRes() }, mkCtx({ identity: mkIdentity({ actorKey: "actor-svc-proj", sessionType: "human_formal" }), grant: mkGrant({ actorKey: "actor-svc-proj", roles: ["service_account"], allowedServiceTargets: ["projection:north-kpi"] }) })).reasonCode).toBe("SERVICE_ACCOUNT_HUMAN_SESSION_FORBIDDEN");

    const modelCtx = mkCtx({ identity: mkIdentity({ actorKey: "actor-model-ro", sessionType: "model_runtime" }), grant: mkGrant({ actorKey: "actor-model-ro", roles: ["model"], allowedModelTools: ["tool:case-summary-ro"] }) });
    const modelBase = mkCaseReq().resource;
    expect(evaluateAccessDecision({ role: "model", channel: "read", action: "model.readonly_tool", env: "prod", resource: { ...modelBase, modelTool: { toolId: "tool:case-summary-ro", mode: "readonly" }, automationDelegation: { humanActorKey: "actor-adj-n1", humanWouldBeAllowed: true, approvalEvidenceRef: "del-001" } } }, modelCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "model", channel: "read", action: "model.generate_suggestion", env: "prod", resource: modelBase }, modelCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "model", channel: "read", action: "model.readonly_tool", env: "prod", resource: { ...modelBase, modelTool: { toolId: "tool:case-summary-ro", mode: "READONLY" } } }, modelCtx).reasonCode).toBe("MODEL_WRITE_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "model", channel: "write", action: "case.service_action", env: "prod", resource: modelBase }, modelCtx).reasonCode).toBe("MODEL_WRITE_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "model", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(mkScript()) }, modelCtx).reasonCode).toBe("MODEL_APPROVAL_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "model", channel: "read", action: "model.readonly_tool", env: "prod", resource: { ...modelBase, modelTool: { toolId: "tool:case-summary-ro", mode: "readonly" }, automationDelegation: { humanActorKey: "actor-adj-n2", humanWouldBeAllowed: true } } }, modelCtx).reasonCode).toBe("AUTOMATION_HUMAN_ESCALATION_FORBIDDEN");
  });
});

describe("ADR 0020 脱敏审计值约束与严格 AST 零演练隔离断言（P1-07 / P2-03）", () => {
  it("审计出站值仅限受控安全标量，注入敏感文本/手机号/嵌套对象全部落为安全占位（P1-07）", () => {
    const decision = evaluateAccessDecision(
      {
        role: "manager_readonly", channel: "read", action: "RAW_SECRET_ACTION" as unknown as AccessRequest["action"], env: "prod",
        resource: {
          resourceRef: "SYNTH VERBATIM RAW TEXT", orgId: "bad org\nsecret", batchId: { nested: "OBJ_LEAK" } as unknown as string,
          ownership: own({ ownerResourceRef: "SYNTH VERBATIM RAW TEXT" }),
          sensitiveInput: { customerVerbatim: "SYNTH_SECRET_VERBATIM", attachmentRaw: "SYNTH_RAW_ATTACHMENT", traceableVerbatimId: "TRACE_MSG_999" },
        },
      },
      mkCtx({
        identity: mkIdentity({ actorKey: "actor with secret text" }),
        grant: mkGrant({ actorKey: "actor with secret text", policyVersion: "bad policy raw text" }),
      }),
    );
    expect(decision.allowed).toBe(false);
    expect(Object.keys(decision.audit).sort()).toEqual([
      "action", "actorKey", "allowed", "decidedAt", "effectiveRole", "policyVersion", "reasonCode", "resourceRef", "scope",
    ]);
    for (const val of Object.values(decision.audit)) {
      expect(typeof val).not.toBe("object");
    }
    expect(decision.audit.actorKey).toBe("redacted");
    expect(decision.audit.action).toBe("invalid_action");
    expect(decision.audit.resourceRef).toBe("invalid_ref");
    expect(decision.audit.scope).toBe("invalid_scope");
    expect(decision.audit.policyVersion).toBe("invalid_policy");
    const serialized = JSON.stringify(decision.audit);
    for (const secret of ["SYNTH_SECRET_VERBATIM", "SYNTH_RAW_ATTACHMENT", "TRACE_MSG_999", "RAW_SECRET_ACTION", "OBJ_LEAK", "bad policy raw text", "actor with secret text"]) {
      expect(serialized).not.toContain(secret);
    }
  });

  it("src/core/access-policy.ts 仅含唯一类型导入 ./ports，且零动态 import() / require（P2-03 / ADR 0023）", () => {
    const target = path.resolve(process.cwd(), "src/core/access-policy.ts");
    const source = ts.createSourceFile(target, fs.readFileSync(target, "utf8"), ts.ScriptTarget.Latest, true);
    const imports: Array<{ spec: string; typeOnly: boolean }> = [];
    const forbiddenDynamic: string[] = [];
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier)) {
        imports.push({ spec: node.moduleSpecifier.text, typeOnly: Boolean(node.importClause?.isTypeOnly) });
      }
      if (ts.isExportDeclaration(node) && node.moduleSpecifier) forbiddenDynamic.push("export-from");
      if (ts.isImportEqualsDeclaration(node)) forbiddenDynamic.push("import-equals");
      if (node.kind === ts.SyntaxKind.ImportKeyword) forbiddenDynamic.push("dynamic-import");
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") forbiddenDynamic.push("require");
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(imports).toEqual([{ spec: "./ports", typeOnly: true }]);
    expect(forbiddenDynamic).toEqual([]);
  });
});
