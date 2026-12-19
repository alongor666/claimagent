import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import {
  evaluateAccessDecision,
  READ_REVOCATION_GRACE_MS,
  type AccessChannel,
  type AccessContext,
  type AccessRequest,
  type ClaimGrant,
  type PlatformIdentity,
  type ScriptResource,
} from "../src/core/access-policy";

/** 全程离线合成夹具（ADR 0020 proposed · 两组织 × 每组织两合成案，仅抽象标识，无真实主体/机构）。 */
const NOW = 1_766_000_000_000;
const ORG_NORTH = "org-north";
const ORG_SOUTH = "org-south";
const BATCH_ACTIVE = "batch-synth-2026-01";
const BATCH_OTHER = "batch-synth-2026-02";

const SYNTH_CASES = {
  north1: { orgId: ORG_NORTH, caseId: "case-n1", resourceRef: "case:case-n1" },
  north2: { orgId: ORG_NORTH, caseId: "case-n2", resourceRef: "case:case-n2" },
  south1: { orgId: ORG_SOUTH, caseId: "case-s1", resourceRef: "case:case-s1" },
  south2: { orgId: ORG_SOUTH, caseId: "case-s2", resourceRef: "case:case-s2" },
} as const;

function makeIdentity(overrides: Partial<PlatformIdentity> = {}): PlatformIdentity {
  return {
    actorKey: "actor-adj-n1",
    accountStatus: "active",
    sessionType: "human_formal",
    sessionValid: true,
    sessionEnv: "prod",
    platformOrgIds: [ORG_NORTH],
    ...overrides,
  };
}

function makeGrant(overrides: Partial<ClaimGrant> = {}): ClaimGrant {
  return {
    actorKey: "actor-adj-n1",
    policyVersion: "adr0020-synth-v1",
    env: "prod",
    roles: ["adjuster"],
    orgIds: [ORG_NORTH],
    batchIds: [BATCH_ACTIVE],
    notBefore: NOW - 60_000,
    expiresAt: NOW + 3_600_000,
    assignedCaseIds: [SYNTH_CASES.north1.caseId],
    allowedStagesByCase: { [SYNTH_CASES.north1.caseId]: ["intake", "material_collect"] },
    ...overrides,
  };
}

function makeContext(overrides: Partial<AccessContext> = {}): AccessContext {
  return {
    now: NOW,
    identitySourceAvailable: true,
    identity: makeIdentity(),
    grant: makeGrant(),
    ...overrides,
  };
}

function makeRequest(overrides: Partial<AccessRequest> = {}): AccessRequest {
  return {
    role: "adjuster",
    channel: "read",
    action: "case.read",
    env: "prod",
    resource: {
      resourceRef: SYNTH_CASES.north1.resourceRef,
      orgId: ORG_NORTH,
      batchId: BATCH_ACTIVE,
      caseId: SYNTH_CASES.north1.caseId,
      caseStage: "intake",
    },
    ...overrides,
  };
}

describe("ADR 0020 离线合成权限矩阵：交集、fail-closed、撤权与防提权", () => {
  it("计算 platformScope ∩ claimGrantScope 并拒绝跨组织、跨批次、跨环境与归属不符", () => {
    const narrowByGrant = evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.south1.resourceRef, orgId: ORG_SOUTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.south1.caseId } }),
      makeContext({ identity: makeIdentity({ platformOrgIds: [ORG_NORTH, ORG_SOUTH] }), grant: makeGrant({ orgIds: [ORG_NORTH], assignedCaseIds: [SYNTH_CASES.north1.caseId, SYNTH_CASES.south1.caseId] }) }),
    );
    expect(narrowByGrant.allowed).toBe(false);
    expect(narrowByGrant.reasonCode).toBe("ORG_SCOPE_MISMATCH");
    expect(narrowByGrant.effectiveOrgIds).toEqual([ORG_NORTH]);

    const narrowByPlatform = evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.south2.resourceRef, orgId: ORG_SOUTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.south2.caseId } }),
      makeContext({ identity: makeIdentity({ platformOrgIds: [ORG_NORTH] }), grant: makeGrant({ orgIds: [ORG_NORTH, ORG_SOUTH], assignedCaseIds: [SYNTH_CASES.south2.caseId] }) }),
    );
    expect(narrowByPlatform.allowed).toBe(false);
    expect(narrowByPlatform.reasonCode).toBe("ORG_SCOPE_MISMATCH");

    expect(evaluateAccessDecision(makeRequest({ env: "demo" }), makeContext()).reasonCode).toBe("ENV_MISMATCH");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ identity: makeIdentity({ sessionEnv: "demo" }) })).reasonCode).toBe("ENV_MISMATCH");
    expect(evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_OTHER, caseId: SYNTH_CASES.north1.caseId } }),
      makeContext(),
    ).reasonCode).toBe("BATCH_SCOPE_MISMATCH");
    expect(evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId, ownerOrgId: ORG_SOUTH } }),
      makeContext(),
    ).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
    expect(evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId, ownerCaseId: SYNTH_CASES.north2.caseId } }),
      makeContext(),
    ).reasonCode).toBe("RESOURCE_OWNERSHIP_MISMATCH");
  });

  it("身份源不可用、身份缺失、账号停用/离职、会话无效与授权版本缺失/未生效/过期均 fail-closed", () => {
    expect(evaluateAccessDecision(makeRequest(), makeContext({ identitySourceAvailable: false })).reasonCode).toBe("IDENTITY_SOURCE_UNAVAILABLE");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ identity: null })).reasonCode).toBe("IDENTITY_MISSING");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ identity: makeIdentity({ accountStatus: "disabled" }) })).reasonCode).toBe("ACCOUNT_INACTIVE");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ identity: makeIdentity({ accountStatus: "offboarded" }) })).reasonCode).toBe("ACCOUNT_INACTIVE");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ identity: makeIdentity({ sessionValid: false }) })).reasonCode).toBe("SESSION_INVALID");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ identity: makeIdentity({ sessionType: "human_temporary" }) })).reasonCode).toBe("SESSION_TYPE_MISMATCH");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ grant: null })).reasonCode).toBe("GRANT_MISSING");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ grant: makeGrant({ policyVersion: "   " }) })).reasonCode).toBe("POLICY_VERSION_MISSING");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ grant: makeGrant({ notBefore: NOW + 1 }) })).reasonCode).toBe("GRANT_NOT_EFFECTIVE");
    expect(evaluateAccessDecision(makeRequest(), makeContext({ grant: makeGrant({ expiresAt: NOW }) })).reasonCode).toBe("GRANT_EXPIRED");
  });

  it("撤权时限：写操作 0ms 即刻拒绝；已开页面读/附件/导出/订阅 5999ms 放行、6000ms 及以上拒绝并清屏停投递", () => {
    const revokedGrant = makeGrant({ revokedAt: NOW });
    const writeAt0ms = evaluateAccessDecision(
      makeRequest({ channel: "write", action: "case.service_action" }),
      makeContext({ now: NOW, grant: revokedGrant }),
    );
    expect(writeAt0ms.allowed).toBe(false);
    expect(writeAt0ms.reasonCode).toBe("GRANT_REVOKED_WRITE_IMMEDIATE");

    const channels: Array<{ channel: AccessChannel; req: AccessRequest; grant: ClaimGrant }> = [
      { channel: "read", req: makeRequest({ channel: "read", action: "case.read" }), grant: revokedGrant },
      { channel: "attachment", req: makeRequest({ channel: "attachment", action: "case.read" }), grant: revokedGrant },
      { channel: "subscribe", req: makeRequest({ channel: "subscribe", action: "case.read" }), grant: revokedGrant },
      {
        channel: "export",
        req: makeRequest({ role: "manager_readonly", channel: "export", action: "manager.export", resource: { resourceRef: "report:north", orgId: ORG_NORTH, batchId: BATCH_ACTIVE } }),
        grant: makeGrant({ roles: ["manager_readonly"], managerFlags: { allowExport: true }, revokedAt: NOW }),
      },
    ];
    for (const item of channels) {
      expect(evaluateAccessDecision(item.req, makeContext({ now: NOW + READ_REVOCATION_GRACE_MS - 1, grant: item.grant })).allowed).toBe(true);
      const at6000 = evaluateAccessDecision(item.req, makeContext({ now: NOW + READ_REVOCATION_GRACE_MS, grant: item.grant }));
      const at6001 = evaluateAccessDecision(item.req, makeContext({ now: NOW + READ_REVOCATION_GRACE_MS + 1, grant: item.grant }));
      expect(at6000.allowed).toBe(false);
      expect(at6000.reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
      expect(at6001.allowed).toBe(false);
      expect(at6001.reasonCode).toBe("GRANT_REVOKED_READ_GRACE_EXCEEDED");
      expect(at6000.stopDelivery).toBe(item.channel === "subscribe");
      expect(at6000.clearScreen).toBe(item.channel === "subscribe");
    }
  });

  it("防提权红线：platformAdmin、clientSelectedRole、hasPagePermission 均不得单独授予或绕过理赔权限", () => {
    const adminIdentity = makeIdentity({ actorKey: "actor-platform-admin", platformAdmin: true, hasPagePermission: true, platformOrgIds: [ORG_NORTH, ORG_SOUTH] });
    const noGrant = evaluateAccessDecision(makeRequest({ clientSelectedRole: "adjuster" }), makeContext({ identity: adminIdentity, grant: null }));
    expect(noGrant.allowed).toBe(false);
    expect(noGrant.reasonCode).toBe("GRANT_MISSING");

    const adminWithAdjusterGrant = makeGrant({ actorKey: "actor-platform-admin", orgIds: [ORG_NORTH], assignedCaseIds: [SYNTH_CASES.north1.caseId] });
    const unassigned = evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.north2.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north2.caseId } }),
      makeContext({ identity: adminIdentity, grant: adminWithAdjusterGrant }),
    );
    expect(unassigned.allowed).toBe(false);
    expect(unassigned.reasonCode).toBe("CASE_NOT_ASSIGNED");

    const roleSwitchAttempt = evaluateAccessDecision(
      makeRequest({ role: "manager_improvement", clientSelectedRole: "manager_improvement", channel: "write", action: "improvement.register", resource: { resourceRef: "imp:1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE } }),
      makeContext({ identity: adminIdentity, grant: makeGrant({ actorKey: "actor-platform-admin", roles: ["manager_readonly"] }) }),
    );
    expect(roleSwitchAttempt.allowed).toBe(false);
    expect(roleSwitchAttempt.reasonCode).toBe("ROLE_NOT_GRANTED");
  });
});

describe("ADR 0020 七类主体正向与拒绝面矩阵（两组织×两案）", () => {
  it("1. 顾问（adjuster）：分派案正向读/服务动作，拒同组织未分派、跨组织、借用授权、越级动作与导出", () => {
    expect(evaluateAccessDecision(makeRequest({ channel: "read", action: "case.read" }), makeContext()).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ channel: "attachment", action: "case.read" }), makeContext()).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ channel: "subscribe", action: "case.read" }), makeContext()).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ channel: "write", action: "case.service_action" }), makeContext()).allowed).toBe(true);

    // 同组织未分派（org-north / case-n2）与跨组织（org-south / case-s1）
    expect(evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.north2.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north2.caseId } }),
      makeContext(),
    ).reasonCode).toBe("CASE_NOT_ASSIGNED");
    expect(evaluateAccessDecision(
      makeRequest({ resource: { resourceRef: SYNTH_CASES.south1.resourceRef, orgId: ORG_SOUTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.south1.caseId } }),
      makeContext(),
    ).reasonCode).toBe("ORG_SCOPE_MISMATCH");

    // 跨案借用授权、未获准阶段、越级转派/核赔/支付、导出通道
    expect(evaluateAccessDecision(
      makeRequest({ channel: "write", action: "case.service_action", resource: { resourceRef: SYNTH_CASES.north2.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north2.caseId, caseStage: "intake", borrowedFromCaseId: SYNTH_CASES.north1.caseId } }),
      makeContext(),
    ).reasonCode).toBe("CROSS_CASE_GRANT_FORBIDDEN");
    expect(evaluateAccessDecision(
      makeRequest({ channel: "write", action: "case.service_action", resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId, caseStage: "payout_stage" } }),
      makeContext(),
    ).reasonCode).toBe("STAGE_ACTION_NOT_ALLOWED");
    for (const forbidden of ["case.reassign", "case.underwrite_approve", "case.payout"] as const) {
      expect(evaluateAccessDecision(makeRequest({ channel: "write", action: forbidden }), makeContext()).reasonCode).toBe("ACTION_NOT_ALLOWED");
    }
    expect(evaluateAccessDecision(makeRequest({ channel: "export", action: "case.read" }), makeContext()).reasonCode).toBe("CHANNEL_NOT_ALLOWED");
  });

  it("2-3. 经理只读与经理整改写入分离：默认关原话/附件/导出；整改仅授权写入，拒改制度/名单/发话术", () => {
    const roCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-mgr-ro-n", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-mgr-ro-n", roles: ["manager_readonly"], orgIds: [ORG_NORTH] }),
    });
    const northBoard = { resourceRef: "board:org-north", orgId: ORG_NORTH, batchId: BATCH_ACTIVE };
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "read", action: "manager.summary_read", resource: northBoard }), roCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "subscribe", action: "manager.drilldown_read", resource: northBoard }), roCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "read", action: "manager.customer_verbatim_read", resource: northBoard }), roCtx).reasonCode).toBe("MANAGER_VERBATIM_CLOSED");
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "attachment", action: "manager.attachment_read", resource: northBoard }), roCtx).reasonCode).toBe("MANAGER_ATTACHMENT_CLOSED");
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "export", action: "manager.export", resource: northBoard }), roCtx).reasonCode).toBe("MANAGER_EXPORT_CLOSED");
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "write", action: "case.service_action", resource: { ...northBoard, caseId: SYNTH_CASES.north1.caseId } }), roCtx).reasonCode).toBe("ACTION_NOT_ALLOWED");
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "write", action: "improvement.register", resource: northBoard }), roCtx).reasonCode).toBe("ACTION_NOT_ALLOWED");
    expect(evaluateAccessDecision(makeRequest({ role: "manager_readonly", channel: "read", action: "manager.summary_read", resource: { resourceRef: "board:org-south", orgId: ORG_SOUTH, batchId: BATCH_ACTIVE } }), roCtx).reasonCode).toBe("ORG_SCOPE_MISMATCH");

    const impCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-mgr-imp-n", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-mgr-imp-n", roles: ["manager_improvement"], orgIds: [ORG_NORTH] }),
    });
    expect(evaluateAccessDecision(makeRequest({ role: "manager_improvement", channel: "read", action: "improvement.evidence_read", resource: northBoard }), impCtx).allowed).toBe(true);
    for (const okAction of ["improvement.register", "improvement.dispatch", "improvement.verify"] as const) {
      expect(evaluateAccessDecision(makeRequest({ role: "manager_improvement", channel: "write", action: okAction, resource: northBoard }), impCtx).allowed).toBe(true);
    }
    for (const denyAction of ["policy.modify_formal", "auth.modify_list", "script.publish"] as const) {
      expect(evaluateAccessDecision(makeRequest({ role: "manager_improvement", channel: "write", action: denyAction, resource: northBoard }), impCtx).reasonCode).toBe("ACTION_NOT_ALLOWED");
    }
  });

  it("4. 风控与品质双闸官：仅审分派给本岗的事项，拒跨闸越权、未分派与自审己提事项", () => {
    const riskCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-risk-n", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-risk-n", roles: ["risk_reviewer"], assignedReviewTaskIds: ["rev-risk-1"] }),
    });
    const qualCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-qual-n", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-qual-n", roles: ["quality_reviewer"], assignedReviewTaskIds: ["rev-qual-1"] }),
    });
    const riskTask = { taskId: "rev-risk-1", gatekeeper: "risk" as const, submittedByActorKey: "actor-adj-n1", requiresIndependentReview: true };
    const qualTask = { taskId: "rev-qual-1", gatekeeper: "quality" as const, submittedByActorKey: "actor-adj-n1", requiresIndependentReview: true };

    expect(evaluateAccessDecision(makeRequest({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", resource: { resourceRef: "review:rev-risk-1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, reviewTask: riskTask } }), riskCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "quality_reviewer", channel: "write", action: "review.quality_decide", resource: { resourceRef: "review:rev-qual-1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, reviewTask: qualTask } }), qualCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "risk_reviewer", channel: "write", action: "review.quality_decide", resource: { resourceRef: "review:rev-qual-1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, reviewTask: qualTask } }), riskCtx).reasonCode).toBe("CROSS_GATEKEEPER_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "quality_reviewer", channel: "write", action: "review.risk_decide", resource: { resourceRef: "review:rev-risk-1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, reviewTask: riskTask } }), qualCtx).reasonCode).toBe("CROSS_GATEKEEPER_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", resource: { resourceRef: "review:rev-risk-9", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, reviewTask: { ...riskTask, taskId: "rev-risk-9" } } }), riskCtx).reasonCode).toBe("REVIEW_NOT_ASSIGNED");
    expect(evaluateAccessDecision(makeRequest({ role: "risk_reviewer", channel: "write", action: "review.risk_decide", resource: { resourceRef: "review:rev-risk-1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, reviewTask: { ...riskTask, submittedByActorKey: "actor-risk-n" } } }), riskCtx).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
  });

  it("5. 话术三岗与消费：双审绑定不可变版本与范围、拒同人兼任/自审/改稿未重审/跨范围、无基线停消费", () => {
    const scope = "org-north:intake";
    const baseScript: ScriptResource = {
      scriptId: "script-intake-01", version: "v1", scope, status: "candidate",
      submittedByActorKey: "actor-mgr-imp-n",
      businessReview: { actorKey: "actor-scr-biz", version: "v1", scope, approved: true },
      complianceReview: { actorKey: "actor-scr-comp", version: "v1", scope, approved: true },
    };
    const mkScriptCtx = (actorKey: string, roles: ClaimGrant["roles"], scriptScopes = [scope]) => makeContext({
      identity: makeIdentity({ actorKey, platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey, roles, scriptScopes }),
    });

    // 正向：业务审 -> 合规审 -> 发布 -> 顾问消费 -> 撤回 -> 恢复
    expect(evaluateAccessDecision(makeRequest({ role: "script_business_reviewer", channel: "write", action: "script.business_review", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, businessReview: undefined, complianceReview: undefined } } }), mkScriptCtx("actor-scr-biz", ["script_business_reviewer"])).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "script_compliance_reviewer", channel: "write", action: "script.compliance_review", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, complianceReview: undefined } } }), mkScriptCtx("actor-scr-comp", ["script_compliance_reviewer"])).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "script_publisher", channel: "write", action: "script.publish", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: baseScript } }), mkScriptCtx("actor-scr-pub", ["script_publisher"])).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "adjuster", channel: "read", action: "script.consume", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId, script: { ...baseScript, status: "published", activeApprovedBaselineVersion: "v1" } } }), makeContext()).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "script_publisher", channel: "write", action: "script.withdraw", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, status: "published" } } }), mkScriptCtx("actor-scr-pub", ["script_publisher"])).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "script_publisher", channel: "write", action: "script.restore", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, status: "withdrawn" } } }), mkScriptCtx("actor-scr-pub", ["script_publisher"])).allowed).toBe(true);

    // 拒绝：同人兼任业务审+合规审（复核时 & 发布时）、自审己提、缺一审、改稿 v2 重置双审、跨范围发布、篡改已发版本
    expect(evaluateAccessDecision(
      makeRequest({ role: "script_compliance_reviewer", channel: "write", action: "script.compliance_review", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, complianceReview: undefined } } }),
      mkScriptCtx("actor-scr-biz", ["script_business_reviewer", "script_compliance_reviewer"]),
    ).reasonCode).toBe("SCRIPT_DUAL_REVIEW_SAME_ACTOR");
    expect(evaluateAccessDecision(
      makeRequest({ role: "script_publisher", channel: "write", action: "script.publish", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, complianceReview: { actorKey: "actor-scr-biz", version: "v1", scope, approved: true } } } }),
      mkScriptCtx("actor-scr-pub", ["script_publisher"]),
    ).reasonCode).toBe("SCRIPT_DUAL_REVIEW_SAME_ACTOR");
    expect(evaluateAccessDecision(
      makeRequest({ role: "script_business_reviewer", channel: "write", action: "script.business_review", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, businessReview: undefined } } }),
      mkScriptCtx("actor-mgr-imp-n", ["script_business_reviewer"]),
    ).reasonCode).toBe("SELF_REVIEW_FORBIDDEN");
    expect(evaluateAccessDecision(
      makeRequest({ role: "script_publisher", channel: "write", action: "script.publish", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, complianceReview: undefined } } }),
      mkScriptCtx("actor-scr-pub", ["script_publisher"]),
    ).reasonCode).toBe("SCRIPT_REVIEW_INCOMPLETE");
    expect(evaluateAccessDecision(
      makeRequest({ role: "script_publisher", channel: "write", action: "script.publish", resource: { resourceRef: "script:script-intake-01@v2", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, version: "v2" } } }),
      mkScriptCtx("actor-scr-pub", ["script_publisher"]),
    ).reasonCode).toBe("SCRIPT_VERSION_MISMATCH");
    expect(evaluateAccessDecision(
      makeRequest({ role: "script_publisher", channel: "write", action: "script.publish", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, scope: "org-south:intake" } } }),
      mkScriptCtx("actor-scr-pub", ["script_publisher"]),
    ).reasonCode).toBe("SCRIPT_SCOPE_MISMATCH");
    expect(evaluateAccessDecision(
      makeRequest({ role: "script_business_reviewer", channel: "write", action: "script.business_review", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, script: { ...baseScript, status: "published" } } }),
      mkScriptCtx("actor-scr-biz", ["script_business_reviewer"]),
    ).reasonCode).toBe("SCRIPT_IMMUTABLE_VERSION");

    // 消费拒绝：候选/已撤回/失效版本严禁消费；无仍获准基线时暂停消费
    for (const badStatus of ["candidate", "withdrawn", "invalidated"] as const) {
      expect(evaluateAccessDecision(
        makeRequest({ role: "adjuster", channel: "read", action: "script.consume", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId, script: { ...baseScript, status: badStatus, activeApprovedBaselineVersion: "v1" } } }),
        makeContext(),
      ).reasonCode).toBe("SCRIPT_VERSION_NOT_CONSUMABLE");
    }
    expect(evaluateAccessDecision(
      makeRequest({ role: "adjuster", channel: "read", action: "script.consume", resource: { resourceRef: "script:script-intake-01@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId, script: { ...baseScript, status: "published", activeApprovedBaselineVersion: null } } }),
      makeContext(),
    ).reasonCode).toBe("SCRIPT_NO_APPROVED_BASELINE");
  });

  it("6. 授权管理与复核：双人分离，拒给自己放行、拒扩权、拒代行任意业务岗位", () => {
    const adminCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-auth-adm", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-auth-adm", roles: ["auth_admin"], approvedAuthOrgIds: [ORG_NORTH], approvedAuthRoles: ["adjuster", "manager_readonly"] }),
    });
    const revCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-auth-rev", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-auth-rev", roles: ["auth_reviewer"], approvedAuthOrgIds: [ORG_NORTH], approvedAuthRoles: ["adjuster", "manager_readonly"] }),
    });
    const baseOp = { targetActorKey: "actor-adj-n2", requestedByActorKey: "actor-auth-adm", reviewedByActorKey: "actor-auth-rev", targetOrgIds: [ORG_NORTH], targetRoles: ["adjuster"] as const, approvalEvidenceRef: "apr-synth-001" };

    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "write", action: "auth.grant_apply", resource: { resourceRef: "auth:g1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: baseOp } }), adminCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "auth_reviewer", channel: "write", action: "auth.grant_review", resource: { resourceRef: "auth:g1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: baseOp } }), revCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "write", action: "auth.grant_execute", resource: { resourceRef: "auth:g1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: baseOp } }), adminCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "write", action: "auth.grant_revoke", resource: { resourceRef: "auth:g1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: baseOp } }), adminCtx).allowed).toBe(true);

    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "write", action: "auth.grant_execute", resource: { resourceRef: "auth:self", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: { ...baseOp, targetActorKey: "actor-auth-adm" } } }), adminCtx).reasonCode).toBe("AUTH_SELF_APPROVAL_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "auth_reviewer", channel: "write", action: "auth.grant_review", resource: { resourceRef: "auth:self", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: { ...baseOp, requestedByActorKey: "actor-auth-rev" } } }), revCtx).reasonCode).toBe("AUTH_SELF_APPROVAL_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "write", action: "auth.grant_execute", resource: { resourceRef: "auth:no-rev", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: { ...baseOp, reviewedByActorKey: undefined } } }), adminCtx).reasonCode).toBe("AUTH_DUAL_REVIEW_REQUIRED");
    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "write", action: "auth.grant_apply", resource: { resourceRef: "auth:esc", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: { ...baseOp, targetOrgIds: [ORG_SOUTH] } } }), adminCtx).reasonCode).toBe("AUTH_SCOPE_ESCALATION_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "write", action: "auth.grant_apply", resource: { resourceRef: "auth:esc-role", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, authOperation: { ...baseOp, targetRoles: ["auth_admin"] } } }), adminCtx).reasonCode).toBe("AUTH_SCOPE_ESCALATION_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "auth_admin", channel: "read", action: "case.read", resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId } }), adminCtx).reasonCode).toBe("AUTH_BUSINESS_PROXY_FORBIDDEN");
  });

  it("7. 服务账号与模型：服务账号仅限指定投影且禁人类会话；模型仅只读工具与建议，禁写业务/审话术/扩权", () => {
    const svcCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-svc-proj", sessionType: "service_token", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-svc-proj", roles: ["service_account"], allowedServiceTargets: ["projection:north-kpi"] }),
    });
    expect(evaluateAccessDecision(makeRequest({ role: "service_account", channel: "write", action: "service.projection_write", resource: { resourceRef: "projection:north-kpi", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, serviceTarget: "projection:north-kpi" } }), svcCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "service_account", channel: "write", action: "service.projection_write", resource: { resourceRef: "projection:other", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, serviceTarget: "projection:other" } }), svcCtx).reasonCode).toBe("SERVICE_TARGET_NOT_ALLOWED");
    expect(evaluateAccessDecision(
      makeRequest({ role: "service_account", channel: "read", action: "service.projection_read", resource: { resourceRef: "projection:north-kpi", orgId: ORG_NORTH, batchId: BATCH_ACTIVE, serviceTarget: "projection:north-kpi" } }),
      makeContext({ identity: makeIdentity({ actorKey: "actor-svc-proj", sessionType: "human_formal" }), grant: makeGrant({ actorKey: "actor-svc-proj", roles: ["service_account"], allowedServiceTargets: ["projection:north-kpi"] }) }),
    ).reasonCode).toBe("SERVICE_ACCOUNT_HUMAN_SESSION_FORBIDDEN");

    const modelCtx = makeContext({
      identity: makeIdentity({ actorKey: "actor-model-ro", sessionType: "model_runtime", platformOrgIds: [ORG_NORTH] }),
      grant: makeGrant({ actorKey: "actor-model-ro", roles: ["model"], allowedModelTools: ["tool:case-summary-ro"] }),
    });
    expect(evaluateAccessDecision(makeRequest({ role: "model", channel: "read", action: "model.readonly_tool", resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, modelTool: { toolId: "tool:case-summary-ro", mode: "readonly" } } }), modelCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "model", channel: "read", action: "model.generate_suggestion", resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE } }), modelCtx).allowed).toBe(true);
    expect(evaluateAccessDecision(makeRequest({ role: "model", channel: "write", action: "case.service_action", resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, caseId: SYNTH_CASES.north1.caseId } }), modelCtx).reasonCode).toBe("MODEL_WRITE_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "model", channel: "read", action: "model.readonly_tool", resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, modelTool: { toolId: "tool:case-summary-ro", mode: "write" } } }), modelCtx).reasonCode).toBe("MODEL_WRITE_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "model", channel: "write", action: "script.publish", resource: { resourceRef: "script:s1@v1", orgId: ORG_NORTH, batchId: BATCH_ACTIVE } }), modelCtx).reasonCode).toBe("MODEL_APPROVAL_FORBIDDEN");
    expect(evaluateAccessDecision(makeRequest({ role: "model", channel: "read", action: "model.readonly_tool", resource: { resourceRef: SYNTH_CASES.north1.resourceRef, orgId: ORG_NORTH, batchId: BATCH_ACTIVE, modelTool: { toolId: "tool:case-summary-ro", mode: "readonly" }, automationDelegation: { humanActorKey: "actor-adj-n2", humanWouldBeAllowed: false } } }), modelCtx).reasonCode).toBe("AUTOMATION_HUMAN_ESCALATION_FORBIDDEN");
  });
});

describe("ADR 0020 脱敏审计与零演练依赖隔离断言", () => {
  it("审计记录仅含最小 9 字段，严禁泄出客户原话、附件原件或可回查标识", () => {
    const decision = evaluateAccessDecision(
      makeRequest({
        role: "manager_readonly",
        channel: "read",
        action: "manager.customer_verbatim_read",
        resource: {
          resourceRef: "board:org-north",
          orgId: ORG_NORTH,
          batchId: BATCH_ACTIVE,
          sensitiveInput: {
            customerVerbatim: "SYNTH_SECRET_VERBATIM_DO_NOT_LOG",
            attachmentRaw: "SYNTH_RAW_ATTACHMENT_BYTES_MARKER",
            traceableVerbatimId: "TRACE_MSG_ID_99999",
          },
        },
      }),
      makeContext({
        identity: makeIdentity({ actorKey: "actor-mgr-ro-n" }),
        grant: makeGrant({ actorKey: "actor-mgr-ro-n", roles: ["manager_readonly"] }),
      }),
    );
    expect(decision.allowed).toBe(false);
    expect(Object.keys(decision.audit).sort()).toEqual([
      "action", "actorKey", "allowed", "decidedAt", "effectiveRole", "policyVersion", "reasonCode", "resourceRef", "scope",
    ]);
    const serialized = JSON.stringify(decision.audit);
    expect(serialized).not.toContain("SYNTH_SECRET_VERBATIM_DO_NOT_LOG");
    expect(serialized).not.toContain("SYNTH_RAW_ATTACHMENT_BYTES_MARKER");
    expect(serialized).not.toContain("TRACE_MSG_ID_99999");
  });

  it("src/core/access-policy.ts 零静态/动态引用 src/adapters/demo 或 src/group（ADR 0023 / #79）", () => {
    const target = path.resolve(process.cwd(), "src/core/access-policy.ts");
    const source = ts.createSourceFile(target, fs.readFileSync(target, "utf8"), ts.ScriptTarget.Latest, true);
    const specifiers: string[] = [];
    const collect = (node: ts.Node) => {
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier)) {
        specifiers.push(node.moduleSpecifier.text);
      }
      if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
          node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
        specifiers.push(node.arguments[0].text);
      }
      ts.forEachChild(node, collect);
    };
    collect(source);
    for (const spec of specifiers) {
      expect(spec).not.toMatch(/adapters\/demo|\/group(?:\/|$)|^\.\.\/group/);
    }
  });
});
