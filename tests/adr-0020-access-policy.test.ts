import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  evaluateAccessDecision, type AccessContext, type AccessRequest, type AuthApprovalRecord, type AuthOperation,
  type AuthoritativeOwnership, type AuthoritativeScriptVersionRecord, type ClaimGrant, type EstablishedSessionProof,
  type PlatformIdentity, type ScriptResource,
} from "../src/core/access-policy";

/** 全程离线合成夹具（ADR 0020 proposed · 两组织 × 两合成案；所有时间阈值均使用独立字面量）。 */
const NOW = 1_766_000_000_000, ORG_NORTH = "org-north", ORG_SOUTH = "org-south";
const BATCH_ACTIVE = "batch-synth-2026-01", BATCH_OTHER = "batch-synth-2026-02";
const POLICY_V1 = "adr0020-synth-v1", POLICY_V2 = "adr0020-synth-v2", SCOPE_KEY = "org-north:intake";
const CASES = {
  n1: { orgId: ORG_NORTH, caseId: "case-n1", ref: "case:case-n1" },
  n2: { orgId: ORG_NORTH, caseId: "case-n2", ref: "case:case-n2" },
  s1: { orgId: ORG_SOUTH, caseId: "case-s1", ref: "case:case-s1" },
  s2: { orgId: ORG_SOUTH, caseId: "case-s2", ref: "case:case-s2" },
} as const;
const own = (overrides: Partial<AuthoritativeOwnership> = {}): AuthoritativeOwnership => ({
  ownerEnv: "prod", ownerOrgId: ORG_NORTH, ownerBatchId: BATCH_ACTIVE, ownerResourceRef: CASES.n1.ref,
  publicAuditRef: CASES.n1.ref, ownerCaseId: CASES.n1.caseId, ...overrides,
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
const mkProof = (overrides: Partial<EstablishedSessionProof> = {}): EstablishedSessionProof => ({
  sessionId: "sess-page-01", kind: "page", actorKey: "actor-adj-n1", establishedAt: NOW - 10_000,
  env: "prod", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, resourceRef: CASES.n1.ref, ...overrides,
});
const mkCtx = (overrides: Partial<AccessContext> = {}): AccessContext => ({
  now: NOW, identitySourceAvailable: true, activePolicyVersions: [POLICY_V1, POLICY_V2],
  identity: mkIdentity(), grant: mkGrant(), ...overrides,
});
const mkCaseReq = (c: { orgId: string; caseId: string; ref: string } = CASES.n1, overrides: Partial<AccessRequest> = {}): AccessRequest => ({
  role: "adjuster", channel: "read", action: "case.read", env: "prod",
  resource: {
    resourceRef: c.ref, orgId: c.orgId, batchId: BATCH_ACTIVE, caseId: c.caseId, caseStage: "intake",
    ownership: own({ ownerOrgId: c.orgId, ownerResourceRef: c.ref, publicAuditRef: c.ref, ownerCaseId: c.caseId }),
  }, ...overrides,
});
const mkBoardRes = (orgId = ORG_NORTH, batchId = BATCH_ACTIVE, extra: Partial<AccessRequest["resource"]> = {}) => ({
  resourceRef: `board:${orgId}`, orgId, batchId,
  ownership: own({ ownerOrgId: orgId, ownerBatchId: batchId, ownerResourceRef: `board:${orgId}`, publicAuditRef: `board:${orgId}`, ownerCaseId: undefined }),
  ...extra,
});
const mkAuthScript = (ov: Partial<AuthoritativeScriptVersionRecord> = {}): AuthoritativeScriptVersionRecord => {
  const b = { scriptId: ov.scriptId ?? "script-intake-01", version: ov.version ?? "v1", env: ov.env ?? "prod", orgId: ov.orgId ?? ORG_NORTH, batchId: ov.batchId ?? BATCH_ACTIVE, scopeKey: ov.scopeKey ?? SCOPE_KEY, submittedByActorKey: ov.submittedByActorKey ?? "actor-mgr-imp-n" };
  return {
    ...b, status: "candidate",
    businessReview: { ...b, actorKey: "actor-scr-biz", approved: true },
    complianceReview: { ...b, actorKey: "actor-scr-comp", approved: true }, ...ov,
  };
};
const scriptMapOf = (...recs: AuthoritativeScriptVersionRecord[]): Readonly<Record<string, AuthoritativeScriptVersionRecord>> =>
  Object.fromEntries(recs.map(r => [`${r.scriptId}@${r.version}`, r]));
const mkScriptRes = (authRec: AuthoritativeScriptVersionRecord, scriptOv: Partial<ScriptResource> = {}, extra: Partial<AccessRequest["resource"]> = {}) => {
  const script: ScriptResource = {
    scriptId: authRec.scriptId, version: authRec.version, status: authRec.status, submittedByActorKey: authRec.submittedByActorKey,
    scope: { env: authRec.env, orgId: authRec.orgId, batchId: authRec.batchId, scopeKey: authRec.scopeKey }, ...scriptOv,
  };
  return {
    resourceRef: `script:${script.scriptId}/${script.version}`, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script,
    ownership: own({ ownerResourceRef: `script:${script.scriptId}/${script.version}`, publicAuditRef: `script:${script.scriptId}/${script.version}`, ownerCaseId: extra.caseId, ownerScriptId: script.scriptId, ownerScriptVersion: script.version }),
    ...extra,
  };
};

describe("ADR 0020 交集、fail-closed、运行时强校验与防提权（P1-01 / P1-04 / P1-08）", () => {
  it("计算 platformScope ∩ claimGrantScope 并拒绝跨组织、跨批次、跨环境与公共归属缺失/冲突", () => {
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

  it("严格运行时枚举、布尔真值、已知有效版本、原型链防御与非数组授权列表安全拒绝（P1-08）", () => {
    const cases: Array<[string, AccessRequest, AccessContext, string]> = [
      ["身份源不可用", mkCaseReq(), mkCtx({ identitySourceAvailable: false }), "IDENTITY_SOURCE_UNAVAILABLE"],
      ["身份源非布尔真值", mkCaseReq(), mkCtx({ identitySourceAvailable: "true" as unknown as boolean }), "IDENTITY_SOURCE_UNAVAILABLE"],
      ["身份缺失", mkCaseReq(), mkCtx({ identity: null }), "IDENTITY_MISSING"],
      ["actorKey含空白", mkCaseReq(), mkCtx({ identity: mkIdentity({ actorKey: " actor-adj-n1 " }), grant: mkGrant({ actorKey: " actor-adj-n1 " }) }), "IDENTITY_MISSING"],
      ["账号停用", mkCaseReq(), mkCtx({ identity: mkIdentity({ accountStatus: "disabled" }) }), "ACCOUNT_INACTIVE"],
      ["账号离职", mkCaseReq(), mkCtx({ identity: mkIdentity({ accountStatus: "offboarded" }) }), "ACCOUNT_INACTIVE"],
      ["会话非布尔真值", mkCaseReq(), mkCtx({ identity: mkIdentity({ sessionValid: 1 as unknown as boolean }) }), "SESSION_INVALID"],
      ["临时人类会话", mkCaseReq(), mkCtx({ identity: mkIdentity({ sessionType: "human_temporary" }) }), "SESSION_TYPE_MISMATCH"],
      ["未知大写环境", mkCaseReq(CASES.n1, { env: "PROD" as unknown as "prod" }), mkCtx({ identity: mkIdentity({ sessionEnv: "PROD" as unknown as "prod" }), grant: mkGrant({ env: "PROD" as unknown as "prod" }) }), "ENV_MISMATCH"],
      ["授权缺失", mkCaseReq(), mkCtx({ grant: null }), "GRANT_MISSING"],
      ["版本空白", mkCaseReq(), mkCtx({ grant: mkGrant({ policyVersion: "  " }) }), "POLICY_VERSION_MISSING"],
      ["版本不在有效集", mkCaseReq(), mkCtx({ grant: mkGrant({ policyVersion: "adr0020-legacy-v0" }) }), "POLICY_VERSION_INACTIVE"],
      ["授权未生效", mkCaseReq(), mkCtx({ grant: mkGrant({ notBefore: NOW + 1 }) }), "GRANT_NOT_EFFECTIVE"],
      ["授权到期", mkCaseReq(), mkCtx({ grant: mkGrant({ expiresAt: NOW }) }), "GRANT_EXPIRED"],
    ];
    for (const [, req, ctx, expected] of cases) {
      expect(evaluateAccessDecision(req, ctx).reasonCode).toBe(expected);
    }

    const inheritedStages = Object.create({ [CASES.n1.caseId]: ["intake"] }) as Record<string, readonly string[]>;
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }), mkCtx({ grant: mkGrant({ allowedStagesByCase: inheritedStages }) })).reasonCode).toBe("STAGE_ACTION_NOT_ALLOWED");

    // 非数组授权列表（字符串子串陷阱、对象、null）必须全部安全拒绝且不抛异常（锁定 M10）
    for (const bad of ["case-n1-extra", {}, null] as unknown[]) {
      expect(evaluateAccessDecision(mkCaseReq(), mkCtx({ grant: mkGrant({ assignedCaseIds: bad as readonly string[] }) })).reasonCode).toBe("CASE_NOT_ASSIGNED");
    }
    for (const bad of ["readonly", {}, null] as unknown[]) {
      expect(evaluateAccessDecision(mkCaseReq(), mkCtx({ grant: mkGrant({ allowedChannels: bad as ClaimGrant["allowedChannels"] }) })).reasonCode).toBe("CHANNEL_NOT_ALLOWED");
    }
    const authRec = mkAuthScript();
    for (const bad of ["org-north:intake-extra", {}, null] as unknown[]) {
      expect(evaluateAccessDecision(
        { role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(authRec) },
        mkCtx({ identity: mkIdentity({ actorKey: "actor-scr-pub" }), grant: mkGrant({ actorKey: "actor-scr-pub", roles: ["script_publisher"], scriptScopes: bad as readonly string[] }), authoritativeScripts: scriptMapOf(authRec) }),
      ).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    }
    const revRes = {
      resourceRef: "review:rev-risk-1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE,
      reviewTask: { taskId: "rev-risk-1", gatekeeper: "risk" as const, submittedByActorKey: "actor-adj-n1", requiresIndependentReview: true },
      ownership: own({ ownerResourceRef: "review:rev-risk-1", publicAuditRef: "review:rev-risk-1", ownerCaseId: undefined, ownerTaskId: "rev-risk-1" }),
    };
    for (const bad of ["rev-risk-1-extra", {}, null] as unknown[]) {
      expect(evaluateAccessDecision(
        { role: "risk_reviewer", channel: "read", action: "review.read", env: "prod", resource: revRes },
        mkCtx({ identity: mkIdentity({ actorKey: "actor-risk-n" }), grant: mkGrant({ actorKey: "actor-risk-n", roles: ["risk_reviewer"], assignedReviewTaskIds: bad as readonly string[] }) }),
      ).reasonCode).toBe("REVIEW_NOT_ASSIGNED");
    }
    const svcRes = {
      resourceRef: "projection:north-kpi", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, serviceTarget: "projection:north-kpi",
      ownership: own({ ownerResourceRef: "projection:north-kpi", publicAuditRef: "service:north-kpi", ownerCaseId: undefined, ownerServiceTarget: "projection:north-kpi" }),
    };
    for (const bad of ["projection:north-kpi-extra", {}, null] as unknown[]) {
      expect(evaluateAccessDecision(
        { role: "service_account", channel: "read", action: "service.projection_read", env: "prod", resource: svcRes },
        mkCtx({ identity: mkIdentity({ actorKey: "actor-svc-proj", sessionType: "service_token" }), grant: mkGrant({ actorKey: "actor-svc-proj", roles: ["service_account"], allowedServiceTargets: bad as readonly string[] }) }),
      ).reasonCode).toBe("SERVICE_TARGET_NOT_ALLOWED");
    }
    for (const bad of ["tool:case-summary-ro-extra", {}, null] as unknown[]) {
      expect(evaluateAccessDecision(
        { role: "model", channel: "read", action: "model.readonly_tool", env: "prod", resource: { ...mkCaseReq().resource, modelTool: { toolId: "tool:case-summary-ro", mode: "readonly" } } },
        mkCtx({ identity: mkIdentity({ actorKey: "actor-model-ro", sessionType: "model_runtime" }), grant: mkGrant({ actorKey: "actor-model-ro", roles: ["model"], allowedModelTools: bad as readonly string[] }) }),
      ).reasonCode).toBe("ACTION_NOT_ALLOWED");
    }
  });

  it("撤权语义：服务端既有会话证明绑定、写/新请求即刻拒、时钟倒挂拒、5999/6000/6001 独立边界（P1-01 / P1-02）", () => {
    const revokedGrant = mkGrant({ revoked: true, revokedAt: NOW });
    const pageProof = mkProof({ kind: "page" });
    const subProof = mkProof({ sessionId: "sess-sub-01", kind: "subscription" });

    // 写操作 0ms / 时钟倒挂 / 无时间戳撤权事实一律即刻拒绝
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }), mkCtx({ now: NOW, grant: revokedGrant, establishedSession: pageProof })).reasonCode).toBe("GRANT_REVOKED_WRITE_IMMEDIATE");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }), mkCtx({ now: NOW - 5, grant: revokedGrant, establishedSession: pageProof })).reasonCode).toBe("GRANT_REVOKED_WRITE_IMMEDIATE");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "write", action: "case.service_action" }), mkCtx({ now: NOW, grant: mkGrant({ revoked: true }) })).reasonCode).toBe("GRANT_REVOKED_WRITE_IMMEDIATE");

    // 伪造请求 sessionContext 但缺服务端 establishedSession、或证明主体/资源/建立时间不符一律拒绝（P1-01）
    const pageReq = mkCaseReq(CASES.n1, { channel: "read", sessionContext: "existing_page" });
    const subReq = mkCaseReq(CASES.n1, { channel: "subscribe", sessionContext: "existing_subscription" });
    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 100, grant: revokedGrant, establishedSession: null })).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");
    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 100, grant: revokedGrant, establishedSession: mkProof({ actorKey: "actor-other" }) })).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");
    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 100, grant: revokedGrant, establishedSession: mkProof({ resourceRef: CASES.n2.ref }) })).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");
    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 100, grant: revokedGrant, establishedSession: mkProof({ establishedAt: NOW + 1 }) })).reasonCode).toBe("GRANT_REVOKED_CLOCK_UNTRUSTED");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "read", sessionContext: "new_request" }), mkCtx({ now: NOW + 100, grant: revokedGrant, establishedSession: pageProof })).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");
    expect(evaluateAccessDecision(mkCaseReq(CASES.n1, { channel: "attachment", sessionContext: "existing_page" }), mkCtx({ now: NOW + 100, grant: revokedGrant, establishedSession: pageProof })).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");
    expect(evaluateAccessDecision(
      { role: "manager_readonly", channel: "export", sessionContext: "existing_page", action: "manager.export", env: "prod", resource: mkBoardRes() },
      mkCtx({ now: NOW + 100, grant: mkGrant({ roles: ["manager_readonly"], managerFlags: { allowExport: true }, revoked: true, revokedAt: NOW }), establishedSession: mkProof({ resourceRef: `board:${ORG_NORTH}` }) }),
    ).reasonCode).toBe("GRANT_REVOKED_NEW_REQUEST");

    // 独立硬编码字面量 5999 / 6000 / 6001 与倒挂 -1（锁定 M1 / M2 / P1-02）
    const pageSkew = evaluateAccessDecision(pageReq, mkCtx({ now: NOW - 1, grant: revokedGrant, establishedSession: pageProof }));
    expect(pageSkew.reasonCode).toBe("GRANT_REVOKED_CLOCK_UNTRUSTED");
    expect(pageSkew.clearScreen).toBe(true);
    expect(pageSkew.stopDelivery).toBe(false);

    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 5999, grant: revokedGrant, establishedSession: pageProof })).allowed).toBe(true);
    const page6000 = evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 6000, grant: revokedGrant, establishedSession: pageProof }));
    expect(page6000.reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
    expect(page6000.clearScreen).toBe(true);
    expect(page6000.stopDelivery).toBe(false);
    expect(evaluateAccessDecision(pageReq, mkCtx({ now: NOW + 6001, grant: revokedGrant, establishedSession: pageProof })).reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");

    expect(evaluateAccessDecision(subReq, mkCtx({ now: NOW + 5999, grant: revokedGrant, establishedSession: subProof })).allowed).toBe(true);
    const sub6000 = evaluateAccessDecision(subReq, mkCtx({ now: NOW + 6000, grant: revokedGrant, establishedSession: subProof }));
    expect(sub6000.reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
    expect(sub6000.clearScreen).toBe(true);
    expect(sub6000.stopDelivery).toBe(true);
    expect(evaluateAccessDecision(subReq, mkCtx({ now: NOW + 6001, grant: revokedGrant, establishedSession: subProof })).reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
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

describe("ADR 0020 七类主体正向与拒绝面矩阵（P1-03 ~ P1-06 / P2-01 / P2-02）", () => {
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

  it("2-3. 经理只读（汇总/按案归属/例外动作通道绑定，P1-03 / P1-04）与经理整改写入分离", () => {
    const board = mkBoardRes();
    const roCtx = (flags?: ClaimGrant["managerFlags"]) => mkCtx({
      identity: mkIdentity({ actorKey: "actor-mgr-ro-n" }),
      grant: mkGrant({ actorKey: "actor-mgr-ro-n", roles: ["manager_readonly"], managerFlags: flags }),
    });
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.summary_read", env: "prod", resource: board }, roCtx()).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "subscribe", action: "manager.drilldown_read", env: "prod", resource: board }, roCtx()).allowed).toBe(true);
    // 经理按案下钻：案件归属一致放行，冲突或单边缺失一律拒绝（P1-04）
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.drilldown_read", env: "prod", resource: mkCaseReq(CASES.n1).resource }, roCtx()).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.drilldown_read", env: "prod", resource: { ...mkCaseReq(CASES.n1).resource, ownership: own({ ownerCaseId: CASES.n2.caseId }) } }, roCtx()).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.drilldown_read", env: "prod", resource: mkBoardRes(ORG_NORTH, BATCH_ACTIVE, { caseId: CASES.n1.caseId }) }, roCtx()).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.drilldown_read", env: "prod", resource: { ...board, ownership: own({ ownerResourceRef: board.resourceRef, publicAuditRef: board.resourceRef, ownerCaseId: CASES.n1.caseId }) } }, roCtx()).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");

    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.customer_verbatim_read", env: "prod", resource: board }, roCtx()).reasonCode).toBe("MANAGER_VERBATIM_CLOSED");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "attachment", action: "manager.attachment_read", env: "prod", resource: board }, roCtx()).reasonCode).toBe("MANAGER_ATTACHMENT_CLOSED");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "export", action: "manager.export", env: "prod", resource: board }, roCtx()).reasonCode).toBe("MANAGER_EXPORT_CLOSED");
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.summary_read", env: "prod", resource: mkBoardRes(ORG_SOUTH) }, roCtx()).reasonCode).toBe("ORG_SCOPE_MISMATCH");

    const openFlags = { allowCustomerVerbatim: true, allowAttachment: true, allowExport: true };
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "read", action: "manager.customer_verbatim_read", env: "prod", resource: board }, roCtx(openFlags)).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "attachment", action: "manager.attachment_read", env: "prod", resource: board }, roCtx(openFlags)).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "manager_readonly", channel: "export", action: "manager.export", env: "prod", resource: board }, roCtx(openFlags)).allowed).toBe(true);
    const mismatched: Array<[AccessRequest["channel"], AccessRequest["action"], string]> = [
      ["attachment", "case.service_action", "ACTION_NOT_ALLOWED"], ["export", "case.payout", "ACTION_NOT_ALLOWED"],
      ["attachment", "manager.summary_read", "CHANNEL_NOT_ALLOWED"], ["read", "manager.attachment_read", "CHANNEL_NOT_ALLOWED"],
      ["read", "manager.export", "CHANNEL_NOT_ALLOWED"], ["export", "manager.customer_verbatim_read", "CHANNEL_NOT_ALLOWED"],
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

  it("4. 风控与品质双闸官：本岗读写、独立事项岗别负例、缺提交者与品质自审对称断言（P1-04 / P2-01）", () => {
    const mkRevCtx = (actorKey: string, role: "risk_reviewer" | "quality_reviewer", taskIds: string[]) => mkCtx({
      identity: mkIdentity({ actorKey }), grant: mkGrant({ actorKey, roles: [role], assignedReviewTaskIds: taskIds }),
    });
    const mkTaskRes = (taskId: string, gatekeeper: "risk" | "quality", submittedByActorKey?: string, ownerTaskId: string | null = taskId) => ({
      resourceRef: `review:${taskId}`, orgId: ORG_NORTH, batchId: BATCH_ACTIVE,
      reviewTask: { taskId, gatekeeper, submittedByActorKey, requiresIndependentReview: true },
      ownership: own({ ownerResourceRef: `review:${taskId}`, publicAuditRef: `review:${taskId}`, ownerCaseId: undefined, ownerTaskId: ownerTaskId ?? undefined }),
    });
    const riskCtx = mkRevCtx("actor-risk-n", "risk_reviewer", ["rev-risk-1", "rev-wrong-gate"]);
    const qualCtx = mkRevCtx("actor-qual-n", "quality_reviewer", ["rev-qual-1"]);

    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "read", action: "review.read", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-adj-n1") }, riskCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-adj-n1") }, riskCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "quality_reviewer", channel: "read", action: "review.read", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-adj-n1") }, qualCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "quality_reviewer", channel: "write", action: "review.quality_decide", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-adj-n1") }, qualCtx).allowed).toBe(true);

    // 独立事项岗别负例（锁定 M5）
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-wrong-gate", "quality", "actor-adj-n1") }, riskCtx).reasonCode).toBe("CROSS_GATEKEEPER_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.quality_decide", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-adj-n1") }, riskCtx).reasonCode).toBe("CROSS_GATEKEEPER_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-unassigned", "risk", "actor-adj-n1") }, riskCtx).reasonCode).toBe("REVIEW_NOT_ASSIGNED");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-risk-n") }, riskCtx).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "quality_reviewer", channel: "write", action: "review.quality_decide", env: "prod", resource: mkTaskRes("rev-qual-1", "quality", "actor-qual-n") }, qualCtx).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", undefined) }, riskCtx).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", env: "prod", resource: mkTaskRes("rev-risk-1", "risk", "actor-adj-n1", null) }, riskCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
  });

  it("5. 话术三岗与消费：服务端权威记录、单份审签失配、提交者与全作用域绑定（P1-05 / P2-02）", () => {
    const mkSCtx = (actorKey: string, roles: ClaimGrant["roles"], rec?: AuthoritativeScriptVersionRecord, scriptScopes = [SCOPE_KEY]) => mkCtx({
      identity: mkIdentity({ actorKey }), grant: mkGrant({ actorKey, roles, scriptScopes }),
      authoritativeScripts: rec ? scriptMapOf(rec) : undefined,
    });
    const baseRec = mkAuthScript();
    const pubRecord = {
      scriptId: baseRec.scriptId, version: baseRec.version, env: baseRec.env, orgId: baseRec.orgId, batchId: baseRec.batchId,
      scopeKey: baseRec.scopeKey, submittedByActorKey: baseRec.submittedByActorKey, publishedByActorKey: "actor-scr-pub", publishedAt: NOW - 1_000,
    };
    const baseline = {
      scriptId: baseRec.scriptId, version: baseRec.version, env: baseRec.env, orgId: baseRec.orgId, batchId: baseRec.batchId,
      scopeKey: baseRec.scopeKey, submittedByActorKey: baseRec.submittedByActorKey,
    };

    // 状态流转：candidate -> business_review -> compliance_review -> publish -> consume(adjuster & model) -> withdraw -> consume(denied) -> restore
    let rec = mkAuthScript({ businessReview: undefined, complianceReview: undefined });
    expect(evaluateAccessDecision({ role: "script_business_reviewer", channel: "write", action: "script.business_review", env: "prod", resource: mkScriptRes(rec) }, mkSCtx("actor-scr-biz", ["script_business_reviewer"], rec)).allowed).toBe(true);
    rec = { ...rec, businessReview: baseRec.businessReview };
    expect(evaluateAccessDecision({ role: "script_compliance_reviewer", channel: "write", action: "script.compliance_review", env: "prod", resource: mkScriptRes(rec) }, mkSCtx("actor-scr-comp", ["script_compliance_reviewer"], rec)).allowed).toBe(true);
    rec = { ...rec, complianceReview: baseRec.complianceReview };
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(rec) }, mkSCtx("actor-scr-pub", ["script_publisher"], rec)).allowed).toBe(true);
    rec = { ...rec, status: "published", publishRecord: pubRecord, activeApprovedBaseline: baseline };
    expect(evaluateAccessDecision({ role: "adjuster", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(rec, {}, { caseId: CASES.n1.caseId }) }, mkCtx({ authoritativeScripts: scriptMapOf(rec) })).allowed).toBe(true);
    expect(evaluateAccessDecision(
      { role: "model", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(rec) },
      mkCtx({ identity: mkIdentity({ actorKey: "actor-model-ro", sessionType: "model_runtime" }), grant: mkGrant({ actorKey: "actor-model-ro", roles: ["model"], scriptScopes: [SCOPE_KEY] }), authoritativeScripts: scriptMapOf(rec) }),
    ).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.withdraw", env: "prod", resource: mkScriptRes(rec) }, mkSCtx("actor-scr-pub", ["script_publisher"], rec)).allowed).toBe(true);
    rec = { ...rec, status: "withdrawn", activeApprovedBaseline: null };
    expect(evaluateAccessDecision({ role: "adjuster", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(rec, {}, { caseId: CASES.n1.caseId }) }, mkCtx({ authoritativeScripts: scriptMapOf(rec) })).reasonCode).toBe("SCRIPT_VERSION_NOT_CONSUMABLE");
    expect(evaluateAccessDecision({ role: "script_publisher", channel: "write", action: "script.restore", env: "prod", resource: mkScriptRes(rec) }, mkSCtx("actor-scr-pub", ["script_publisher"], rec)).allowed).toBe(true);

    // 权威记录缺失 / 原型继承防御 / 请求伪造提交者 / 审签域与提交者失配 / 单份审签版本失配（锁定 M6 / M8 / P1-05）
    const baseV2 = mkAuthScript({ version: "v2" });
    const pub = (r?: AuthoritativeScriptVersionRecord, scriptOv: Partial<ScriptResource> = {}) => evaluateAccessDecision(
      { role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(r ?? baseV2, scriptOv) },
      mkSCtx("actor-scr-pub", ["script_publisher"], r),
    );
    expect(pub(undefined).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    const protoMap = Object.create(scriptMapOf(baseV2)) as Record<string, AuthoritativeScriptVersionRecord>;
    expect(evaluateAccessDecision(
      { role: "script_publisher", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(baseV2) },
      mkCtx({ identity: mkIdentity({ actorKey: "actor-scr-pub" }), grant: mkGrant({ actorKey: "actor-scr-pub", roles: ["script_publisher"], scriptScopes: [SCOPE_KEY] }), authoritativeScripts: protoMap }),
    ).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(pub(baseV2, { submittedByActorKey: "actor-forged-submitter" }).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(pub({ ...baseV2, businessReview: { ...baseV2.businessReview!, version: "v1" } }).reasonCode).toBe("SCRIPT_VERSION_MISMATCH");
    expect(pub({ ...baseV2, complianceReview: { ...baseV2.complianceReview!, version: "v1" } }).reasonCode).toBe("SCRIPT_VERSION_MISMATCH");
    expect(pub({ ...baseV2, businessReview: { ...baseV2.businessReview!, scopeKey: "org-north:other" } }).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(pub({ ...baseV2, businessReview: { ...baseV2.businessReview!, orgId: ORG_SOUTH } }).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(pub({ ...baseV2, businessReview: { ...baseV2.businessReview!, batchId: BATCH_OTHER } }).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(pub({ ...baseV2, businessReview: { ...baseV2.businessReview!, env: "demo" } }).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(pub({ ...baseV2, complianceReview: { ...baseV2.complianceReview!, submittedByActorKey: "actor-other-submitter" } }).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(pub({ ...baseV2, complianceReview: { ...baseV2.complianceReview!, scriptId: "script-other" } }).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(pub({ ...baseV2, submittedByActorKey: "" }).reasonCode).toBe("SCRIPT_SUBMITTER_MISSING");
    expect(evaluateAccessDecision(
      { role: "script_compliance_reviewer", channel: "write", action: "script.compliance_review", env: "prod", resource: mkScriptRes(baseRec) },
      mkSCtx("actor-scr-biz", ["script_business_reviewer", "script_compliance_reviewer"], { ...baseRec, complianceReview: undefined }),
    ).reasonCode).toBe("SCRIPT_DUAL_REVIEW_SAME_ACTOR");
    expect(pub({ ...baseRec, complianceReview: { ...baseRec.complianceReview!, actorKey: "actor-scr-biz" } }).reasonCode).toBe("SCRIPT_DUAL_REVIEW_SAME_ACTOR");
    expect(pub({ ...baseRec, orgId: ORG_SOUTH }).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(evaluateAccessDecision(
      { role: "script_publisher", channel: "write", action: "script.withdraw", env: "prod", resource: mkScriptRes({ ...baseRec, status: "published" }) },
      mkSCtx("actor-scr-pub", ["script_publisher"], { ...baseRec, status: "published", publishRecord: undefined }),
    ).reasonCode).toBe("SCRIPT_IMMUTABLE_VERSION");
    const pubNoBase = { ...baseRec, status: "published" as const, publishRecord: pubRecord, activeApprovedBaseline: null };
    expect(evaluateAccessDecision({ role: "adjuster", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(pubNoBase, {}, { caseId: CASES.n1.caseId }) }, mkCtx({ authoritativeScripts: scriptMapOf(pubNoBase) })).reasonCode).toBe("SCRIPT_NO_APPROVED_BASELINE");
    const pubValid = { ...baseRec, status: "published" as const, publishRecord: pubRecord, activeApprovedBaseline: baseline };
    expect(evaluateAccessDecision(
      { role: "model", channel: "read", action: "script.consume", env: "prod", resource: mkScriptRes(pubValid) },
      mkCtx({ identity: mkIdentity({ actorKey: "actor-model-ro", sessionType: "model_runtime" }), grant: mkGrant({ actorKey: "actor-model-ro", roles: ["model"], scriptScopes: [] }), authoritativeScripts: scriptMapOf(pubValid) }),
    ).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
  });

  it("6. 授权管理与复核：权威申请号绑定、审批版本/形状校验与四方分离（P1-06 / M3 / M9）", () => {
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
    const mkAuthRes = (authOperation: AuthOperation, ownerAuthRequestId: string | null = authOperation.requestId) => ({
      resourceRef: "auth:auth-req-01", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation,
      ownership: own({ ownerResourceRef: "auth:auth-req-01", publicAuditRef: "auth:auth-req-01", ownerCaseId: undefined, ownerAuthRequestId: ownerAuthRequestId ?? undefined }),
    });

    const reqCtx = mkACtx("actor-auth-req", "auth_admin");
    const revCtx = mkACtx("actor-auth-rev", "auth_reviewer");
    const execCtx = mkACtx("actor-auth-adm", "auth_admin");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_apply", env: "prod", resource: mkAuthRes(mkOp()) }, reqCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_reviewer", channel: "write", action: "auth.grant_review", env: "prod", resource: mkAuthRes(mkOp()) }, revCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp()) }, execCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_revoke", env: "prod", resource: mkAuthRes(mkOp()) }, execCtx).allowed).toBe(true);
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_expire", env: "prod", resource: mkAuthRes(mkOp()) }, execCtx).allowed).toBe(true);

    // 权威 ownerAuthRequestId 缺失/错配、非数组形状安全拒、单变量版本失配（锁定 M9）、岗位失配（锁定 M3）、四方碰撞与代行主业务
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp(), null) }, execCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp(), "auth-req-other") }, execCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ approvalRecord: { ...approval, targetPolicyVersion: POLICY_V2 } })) }, execCtx).reasonCode).toBe("AUTH_APPROVAL_MISMATCH");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ approvalRecord: { ...approval, targetOrgIds: ORG_NORTH as unknown as readonly string[] } })) }, execCtx).reasonCode).toBe("AUTH_APPROVAL_MISMATCH");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_execute", env: "prod", resource: mkAuthRes(mkOp({ approvalRecord: { ...approval, targetOrgIds: null as unknown as readonly string[] } })) }, execCtx).reasonCode).toBe("AUTH_APPROVAL_MISMATCH");
    expect(evaluateAccessDecision({ role: "auth_admin", channel: "write", action: "auth.grant_revoke", env: "prod", resource: mkAuthRes(mkOp({ targetOrgIds: ORG_NORTH as unknown as readonly string[] })) }, execCtx).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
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
      ownership: own({ ownerResourceRef: target, publicAuditRef: "service:north-kpi", ownerCaseId: undefined, ownerServiceTarget: ownerTarget ?? undefined }),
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
    expect(evaluateAccessDecision({ role: "model", channel: "write", action: "script.publish", env: "prod", resource: mkScriptRes(mkAuthScript()) }, modelCtx).reasonCode).toBe("MODEL_APPROVAL_FORBIDDEN");
    expect(evaluateAccessDecision({ role: "model", channel: "read", action: "model.readonly_tool", env: "prod", resource: { ...modelBase, modelTool: { toolId: "tool:case-summary-ro", mode: "readonly" }, automationDelegation: { humanActorKey: "actor-adj-n2", humanWouldBeAllowed: true } } }, modelCtx).reasonCode).toBe("AUTOMATION_HUMAN_ESCALATION_FORBIDDEN");
  });
});

describe("ADR 0020 受控脱敏审计标识与严格 AST 零演练隔离断言（P1-07 / M4 / P2-03）", () => {
  it("审计出站值仅取受控 publicAuditRef，注入敏感模式/手机号/密钥/关键词/嵌套对象全部落为安全占位（P1-07 / 锁定 M4）", () => {
    const decision = evaluateAccessDecision(
      {
        role: "manager_readonly", channel: "read", action: "RAW_SECRET_ACTION" as unknown as AccessRequest["action"], env: "prod",
        resource: {
          resourceRef: "SYNTH VERBATIM RAW TEXT", orgId: "bad org\nsecret", batchId: { nested: "OBJ_LEAK" } as unknown as string,
          ownership: own({ ownerResourceRef: "SYNTH VERBATIM RAW TEXT", publicAuditRef: "SYNTH VERBATIM RAW TEXT" }),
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
    expect(decision.audit.resourceRef).toBe("redacted_ref");
    expect(decision.audit.scope).toBe("invalid_scope");
    expect(decision.audit.policyVersion).toBe("invalid_policy");
    const serialized = JSON.stringify(decision.audit);
    for (const secret of ["SYNTH_SECRET_VERBATIM", "SYNTH_RAW_ATTACHMENT", "TRACE_MSG_999", "RAW_SECRET_ACTION", "OBJ_LEAK", "bad policy raw text", "actor with secret text"]) {
      expect(serialized).not.toContain(secret);
    }

    // 合成敏感模式（分段拼接避免源码命中脱敏门禁）：字符集完全合法但命中 SENSITIVE_TOKEN_RE，锁定 M4
    const fakePhone = "138" + "0013" + "8000";
    const fakeKey = "sk-" + "AbCdEfGhIjKlMnOpQrSt";
    const okDecision = evaluateAccessDecision(mkCaseReq(), mkCtx());
    expect(okDecision.allowed).toBe(true);
    expect(okDecision.audit.resourceRef).toBe("case:case-n1");

    const noPubRef = evaluateAccessDecision(mkCaseReq(CASES.n1, { resource: { ...mkCaseReq().resource, ownership: own({ publicAuditRef: undefined }) } }), mkCtx());
    expect(noPubRef.allowed).toBe(true);
    expect(noPubRef.audit.resourceRef).toBe("redacted_ref");

    const phoneRef = evaluateAccessDecision(mkCaseReq(CASES.n1, { resource: { ...mkCaseReq().resource, ownership: own({ publicAuditRef: "case:" + fakePhone }) } }), mkCtx());
    expect(phoneRef.audit.resourceRef).toBe("redacted_ref");
    expect(JSON.stringify(phoneRef.audit)).not.toContain(fakePhone);

    const keyRef = evaluateAccessDecision(mkCaseReq(CASES.n1, { resource: { ...mkCaseReq().resource, ownership: own({ publicAuditRef: "case:" + fakeKey }) } }), mkCtx());
    expect(keyRef.audit.resourceRef).toBe("redacted_ref");
    expect(JSON.stringify(keyRef.audit)).not.toContain(fakeKey);

    const kwRef = evaluateAccessDecision(mkCaseReq(CASES.n1, { resource: { ...mkCaseReq().resource, ownership: own({ publicAuditRef: "case:verbatim-001" }) } }), mkCtx());
    expect(kwRef.audit.resourceRef).toBe("redacted_ref");

    const phoneActor = evaluateAccessDecision(mkCaseReq(), mkCtx({ identity: mkIdentity({ actorKey: "actor-" + fakePhone }), grant: mkGrant({ actorKey: "actor-" + fakePhone }) }));
    expect(phoneActor.allowed).toBe(false);
    expect(phoneActor.reasonCode).toBe("IDENTITY_MISSING");
    expect(phoneActor.audit.actorKey).toBe("redacted");
    expect(JSON.stringify(phoneActor.audit)).not.toContain(fakePhone);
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
