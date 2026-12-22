// 示例/合成数据单测：覆盖 11 组 PI-01–PI-18 步骤引擎、证据审计器、跨服导航、提案标签与脱敏部署模板（ADR 0042）
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  SINGLE_CASE_SUBSTEPS,
  compactStepWaitLabel,
  deriveInjuryCaseStepView,
  deriveSingleCaseStepView,
} from "../web/chat/v4-single-case-steps.js";
import { INJURY_CASE_SUBSTEPS } from "../web/chat/v4-single-case-steps-injury.js";
import { proposalCategoryLabel } from "../web/core/proposal-bar.js";
import { resolveCodexShellModel, resolveRailTargets } from "../web/core/ultimate-rail.js";
import { resolveProbeTargets, resolveSingleChatBase } from "../web/core/director-console.js";
import {
  injuryCaseSteps,
  verifyInjuryCaseEvidence,
  verifyInjuryCaseRuns,
} from "../scripts/audit-v4-injury-case-evidence.mjs";

const read = rel => readFileSync(rel, "utf8");

function baseInjuryState(overrides = {}) {
  return {
    packId: "11",
    singleCase: {
      packId: "11",
      settlementReady: false,
      injuryCase: {
        injuredParty: "third_party_occupant",
        routingCaliberNote: "分流仍沿用单一总估损口径（ADR 0005 待定）",
      },
    },
    joined: false,
    intake: "contact",
    contactStatus: "unverified",
    handover: false,
    feedback: null,
    events: [{ key: "reported", at: 1000 }],
    messages: [],
    intakeMaterials: { documents: {} },
    proposals: [],
    actions: [],
    ...overrides,
  };
}

function advance(state, mutator) {
  const next = structuredClone(state);
  mutator(next);
  return next;
}

function syntheticInjuryRun() {
  const caseId = "SIM-PI-01";
  const reportId = "REP-PI-01";
  const bill = { caseId, billVersion: "BILL-PI-01", recipientId: "SYN-INSURED", amount: 5_000 };
  const payment = { ...bill, payoutId: "PAY-PI-01" };
  const receipt = { ...payment, receiptId: "RCPT-PI-01", source: "synthetic_settlement", settledAt: 5000 };
  return {
    evidenceVersion: 1,
    packId: "11",
    caseId,
    reportId,
    entry: "v4-live-stage.html",
    mount: "/demos/chat-v4-injury/",
    limitMs: 300_000,
    elapsedMs: 1700,
    steps: Object.entries(injuryCaseSteps).map(([id, label], index) => ({
      step: index + 1,
      id,
      label,
      elapsedMs: index * 100,
    })),
    evidence: {
      routingRuleId: "D9_FORCED_ONSITE",
      joinedAgentMode: "active",
      takeover: [
        { key: "human", role: "customer", at: 1200 },
        { key: "humanClaim", role: "adjuster", at: 1300 },
        { key: "safety", role: "adjuster", at: 1400 },
        { key: "humanReply", role: "adjuster", at: 1500 },
      ],
      photos: { panorama: "MED-PAN-01", closeup: "MED-CLS-01" },
      intake: { key: "intakeConfirmed", role: "system", at: 2000 },
      liabilityRatio: { otherParty: 70, insuredParty: 30 },
      subrogationProposal: {
        category: "subrogation",
        hitlLevel: "L2_COPILOT",
        proposalId: "prop_syn_subro",
        sentMessageId: "msg_syn_subro",
      },
      receipts: {
        dispatchId: "DISP-SYN-01",
        liabilityDocId: "ACC-SYN-01",
        subrogationId: "SUBRO-SYN-01",
        custodyId: "CUSTODY-SYN-01",
        hospitalVisitId: "VISIT-SYN-01",
        medicalBillsId: "MED-SYN-01",
        expenseBroadcastId: "EXP-SYN-01",
        mediationAgreementId: "MED-AGREE-01",
      },
      feedback: { key: "good", role: "customer", at: 7000 },
      observerWrites: [],
      revokedObserverStatus: 403,
    },
    trace: {
      caseId,
      report: { key: "reported", role: "customer", at: 1000, eventId: reportId },
      close: { key: "closed", role: "adjuster", at: 6000, eventId: "CLOSE-PI-01" },
      bill,
      payment,
      receipt,
      dualExposure: {
        propertyExposure: {
          exposureType: "property_own_vehicle",
          subrogationApplicable: true,
          recipientId: "SYN-INSURED",
          approvedAmount: 5_000,
          ownShareAmount: 1_500,
          subrogationAdvanceAmount: 3_500,
          totalPayable: 5_000,
          subrogationRef: "SUBRO-SYN-01",
        },
        injuryExposure: {
          exposureType: "third_party_personal_injury",
          injuredParty: "third_party_occupant",
          subrogationApplicable: false,
          recipientId: "SYN-THIRD-PARTY",
          compulsoryMedicalPaid: 18_000,
          commercialThirdPartyMedicalPaid: 1_500,
          compulsoryDisabilityPaid: 2_000,
          totalPayable: 21_500,
          mediationAgreementId: "MED-AGREE-01",
          directPayoutReceipt: {
            receiptId: "DIRECT-RCPT-01",
            caseId,
            recipientId: "SYN-THIRD-PARTY",
            mediationAgreementId: "MED-AGREE-01",
            amount: 21_500,
            settledAt: 5000,
            synthetic: true,
          },
        },
      },
      publicTimeline: {
        customerMessageIds: ["m1", "m2", "m3"],
        mirrorCustomerMessageIds: ["m1", "m2", "m3"],
        mirrorStaffMessageIds: ["m1", "m2", "m3"],
        customerInternalCount: 0,
        mirrorInternalCount: 0,
      },
    },
  };
}

describe("ADR 0042 · 11 组 PI-01–PI-18 双端同编号同步步骤引擎", () => {
  it("按 packId 分发：02 组保持 26 步/39 子节点零破坏，11 组为 18 步/36 子节点且前缀为 PI-", () => {
    expect(SINGLE_CASE_SUBSTEPS).toHaveLength(39);
    expect(INJURY_CASE_SUBSTEPS).toHaveLength(36);

    const v02 = deriveSingleCaseStepView({ role: "customer", packId: "02", awaitingReport: true, safetyChecked: false });
    expect(v02).toMatchObject({ packId: "02", stepPrefix: "#", totalStepsCount: 26, currentSubstepId: "01" });

    const v11 = deriveSingleCaseStepView({ role: "customer", packId: "11", awaitingReport: true, safetyChecked: false });
    expect(v11).toMatchObject({ packId: "11", stepPrefix: "PI-", totalStepsCount: 18, currentSubstepId: "01" });
    expect(deriveInjuryCaseStepView({ role: "customer", awaitingReport: false, state: null })).toBeNull();
  });

  it("完整推进全部 36 个子节点：任意时刻至多一端可点、过步锁死、未到灰显，完成后 18/18", () => {
    const transitions = [
      ["01", { packId: "11", awaitingReport: true, safetyChecked: false, state: null }],
      ["02", { packId: "11", awaitingReport: true, safetyChecked: true, state: null }],
      ["04-1", { state: baseInjuryState() }],
      ["04-2", { state: baseInjuryState({ contactStatus: "offered" }) }],
      ["04-3", { state: baseInjuryState({ contactStatus: "confirmed", intake: "contacted" }) }],
      ["04-4", { state: baseInjuryState({ contactStatus: "confirmed", intake: "invited" }) }],
    ];

    let s = baseInjuryState({ contactStatus: "confirmed", intake: "joined", joined: true });
    transitions.push(["05", { state: s }]);
    s = advance(s, d => { d.handover = true; d.events.push({ key: "human", at: 1100 }); });
    transitions.push(["06-1", { state: s }]);
    s = advance(s, d => d.events.push({ key: "humanClaim", at: 1120 }));
    transitions.push(["06-2", { state: s }]);
    s = advance(s, d => d.events.push({ key: "safety", at: 1140 }));
    transitions.push(["06-3", { state: s }]);
    s = advance(s, d => d.events.push({ key: "humanReply", at: 1160 }, { key: "firstReply", at: 1160 }));
    transitions.push(["07", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "dispatchOnsiteAndInjury", at: 1200 });
      d.singleCase.injuryCase.dispatch = { dispatchId: "DISP-SYN-01" };
    });
    transitions.push(["08-1", { state: s }]);
    s = advance(s, d => d.events.push({ key: "photo", at: 1300 }));
    transitions.push(["08-2", { state: s }]);
    s = advance(s, d => d.events.push({ key: "photoConfirmed", at: 1350 }));
    transitions.push(["08-3", { state: s }]);
    s = advance(s, d => { d.intakeMaterials.documents.driver_license = { id: "DOC-1" }; });
    transitions.push(["08-4", { state: s }]);
    s = advance(s, d => { d.intakeMaterials.documents.driver_license.verification = { at: 1400 }; });
    transitions.push(["08-5", { state: s }]);
    s = advance(s, d => { d.intakeMaterials.documents.vehicle_license = { id: "DOC-2" }; });
    transitions.push(["08-6", { state: s }]);
    s = advance(s, d => {
      d.intakeMaterials.documents.vehicle_license.verification = { at: 1450 };
      d.events.push({ key: "intakeConfirmed", at: 1450 });
    });
    transitions.push(["09-1", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "submitLiabilityDoc", at: 1500 });
      d.singleCase.injuryCase.liability = { docId: "ACC-SYN-01", submittedAt: 1500 };
    });
    transitions.push(["09-2", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "verifyLiability", at: 1550 });
      d.singleCase.injuryCase.liability.verifiedAt = 1550;
    });
    transitions.push(["10-1", { state: s }]);
    s = advance(s, d => {
      d.proposals = [{ id: "prop-subro", category: "subrogation", status: "pending", hitlLevel: "L2_COPILOT" }];
    });
    transitions.push(["10-2", { state: s }]);
    s = advance(s, d => {
      d.proposals = [];
      d.singleCase.injuryCase.subrogationAdvisedProposalId = "prop-subro";
    });
    transitions.push(["10-3", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "confirmSubrogation", at: 1650 });
      d.singleCase.injuryCase.subrogation = { subrogationId: "SUBRO-SYN-01" };
    });
    transitions.push(["11-1", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "offerInjuryCustody", at: 1700 });
      d.singleCase.injuryCase.custody = { cardId: "CARD-CUSTODY-01" };
    });
    transitions.push(["11-2", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "confirmInjuryCustody", at: 1750 });
      d.singleCase.injuryCase.custody.custodyId = "CUSTODY-SYN-01";
    });
    transitions.push(["12", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "recordHospitalVisit", at: 1800 });
      d.singleCase.injuryCase.hospitalVisit = { visitId: "VISIT-SYN-01" };
    });
    transitions.push(["13", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "submitMedicalBills", at: 1850 });
      d.singleCase.injuryCase.medicalBills = { bundleId: "MED-SYN-01" };
    });
    transitions.push(["14", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "verifyAndBroadcastExpenses", at: 1900 }, { key: "approved", at: 1900 });
      d.singleCase.injuryCase.expenseBroadcast = { broadcastId: "EXP-SYN-01" };
    });
    transitions.push(["15-1", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "proposeMediation", at: 1950 });
      d.singleCase.injuryCase.mediation = { proposalId: "MED-PROP-01" };
    });
    transitions.push(["15-2", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "signMediation", at: 2000 });
      d.singleCase.injuryCase.mediation.agreementId = "MED-AGREE-01";
    });
    transitions.push(["16-1", { state: s }]);
    s = advance(s, d => d.events.push({ key: "bill", at: 2050 }));
    transitions.push(["16-2", { state: s }]);
    s = advance(s, d => d.events.push({ key: "confirmRecipientCheck", at: 2100 }));
    transitions.push(["16-3", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "confirmRecipient", at: 2150 });
      d.singleCase.settlementReady = true;
    });
    transitions.push(["16-4", { state: s }]);
    s = advance(s, d => d.events.push({ key: "receipt", at: 2200 }));
    transitions.push(["17", { state: s }]);
    s = advance(s, d => d.events.push({ key: "closed", at: 2250 }));
    transitions.push(["18", { state: s }]);

    for (const [expectedId, input] of transitions) {
      const cust = deriveSingleCaseStepView({ role: "customer", ...input });
      const staff = deriveSingleCaseStepView({ role: "adjuster", ...input });
      expect(cust.currentSubstepId).toBe(expectedId);
      expect(staff.currentSubstepId).toBe(expectedId);
      expect(cust.stepPrefix).toBe("PI-");
      expect(cust.totalStepsCount).toBe(18);
      const activeCount = Number(Boolean(cust.activeSubstep)) + Number(Boolean(staff.activeSubstep));
      expect(activeCount).toBeLessThanOrEqual(1);
    }

    const doneState = advance(s, d => { d.events.push({ key: "good", at: 2300 }); d.feedback = "closed"; });
    const doneView = deriveSingleCaseStepView({ role: "customer", state: doneState });
    expect(doneView.allCompleted).toBe(true);
    expect(doneView.completedStepsCount).toBe(18);
    expect(compactStepWaitLabel(doneView, "customer")).toBe("已完成");
  });
});

describe("ADR 0042 · 11 组回执审计器（正常路径、拒绝路径与边界值）", () => {
  it("接受完整 18 主步、精确双 Exposure 与零 internal 公共时间线回执", () => {
    const run = syntheticInjuryRun();
    expect(verifyInjuryCaseEvidence(run)).toContain("PI-01–PI-18 全链路通过");
    expect(verifyInjuryCaseRuns([run])).toHaveLength(1);
  });

  it("边界值：墙钟恰好 300_000ms 通过，300_001ms 拒绝", () => {
    const boundaryOk = syntheticInjuryRun();
    boundaryOk.elapsedMs = boundaryOk.steps.at(-1).elapsedMs = 300_000;
    expect(verifyInjuryCaseEvidence(boundaryOk)).toContain("300000 ms");

    const boundaryOver = syntheticInjuryRun();
    boundaryOver.elapsedMs = boundaryOver.steps.at(-1).elapsedMs = 300_001;
    expect(() => verifyInjuryCaseEvidence(boundaryOver)).toThrow("超过 300 秒上限");
  });

  it.each([
    [r => { r.packId = "02"; }, "必须为 11 组"],
    [r => { r.steps.pop(); }, "须含 18 个同案主步骤"],
    [r => { r.steps[4] = { ...r.steps[3], step: 5 }; }, "第 5 步缺失、重复或顺序错误"],
    [r => { r.mount = "/demos/chat-v4-single/"; }, "入口和挂载不匹配"],
    [r => { r.evidence.routingRuleId = "R5_MAJOR_CASE"; }, "D9_FORCED_ONSITE"],
    [r => { r.evidence.joinedAgentMode = "human_takeover"; }, "PI-04 入群后安安须保持 active"],
    [r => { r.trace.dualExposure.injuryExposure.recipientId = "SYN-INSURED"; }, "SYN-THIRD-PARTY"],
    [r => { r.trace.dualExposure.injuryExposure.subrogationApplicable = true; }, "禁止代位求偿"],
    [r => { r.trace.dualExposure.injuryExposure.totalPayable = 21_501; }, "21500 元"],
    [r => { r.trace.dualExposure.propertyExposure.subrogationAdvanceAmount = 3_499; }, "3500 元"],
    [r => { r.trace.bill.amount = 26_500; }, "5000 元"],
    [r => { r.trace.receipt.payoutId = "PAY-WRONG"; }, "到账回执与付款流水不一致"],
    [r => { r.trace.publicTimeline.mirrorStaffMessageIds.push("m-internal"); }, "公共时间线不一致"],
    [r => { r.trace.publicTimeline.customerInternalCount = 1; }, "不得包含 internal"],
    [r => { r.evidence.observerWrites.push("POST"); }, "只读零写入"],
    [r => { r.evidence.revokedObserverStatus = 200; }, "必须返回 403"],
  ])("拒绝不合规或被篡改的 11 组回执 %#", (mutate, expectedMsg) => {
    const run = syntheticInjuryRun();
    mutate(run);
    expect(() => verifyInjuryCaseEvidence(run)).toThrow(expectedMsg);
  });
});

describe("ADR 0042 · 跨服导航、提案标签、待报案文案与 8792 脱敏部署模板", () => {
  it("proposal-bar.js 映射 subrogation 中文标签", () => {
    expect(proposalCategoryLabel("subrogation")).toContain("代位求偿");
  });

  it("ultimate-rail.js 与 director-console.js 正确处理 8792 路径并跨服跳回 8790", () => {
    expect(resolveRailTargets({ pathname: "/demos/chat-v4-injury/v4-live-stage.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../claimagent/chat/manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    });
    expect(resolveRailTargets({ pathname: "/demos/claimagent-v4-injury/chat/v4-live-stage.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "../../claimagent/status/lifecycle.html",
      showDirector: true,
    });
    expect(resolveProbeTargets("/demos/chat-v4-injury/v4-live-stage.html")).toEqual([
      ["十组多案（8790）", "../claimagent/api/health"],
      ["单案 26 步（8791）", "../claimagent-v4-single/api/health"],
      ["双方涉人伤 18 步（8792）", "../claimagent-v4-injury/api/health"],
    ]);
    expect(resolveSingleChatBase("/demos/chat-v4-injury/v4-live-stage.html", "injury")).toBe("");
    expect(resolveSingleChatBase("/demos/claimagent/chat/v4-live-stage.html", "injury")).toBe("../../chat-v4-injury/");

    // Codex 应用壳 8792 跨服契约：面包屑、11 组智能落点与管理总控跨服指回 8790
    const injuryStageModel = resolveCodexShellModel({
      pathname: "/demos/chat-v4-injury/v4-live-stage.html",
      protocol: "https:",
      capabilities: { manager: true, observer: false, liveStage: true, seat: false },
      services: { main: "online", single: "online", injury: "online" },
    });
    expect(injuryStageModel.breadcrumbs.map(b => b.label)).toEqual(["人伤单案 (8792)", "11 组 · 双方涉人伤"]);
    expect(injuryStageModel.topEntries.find(e => e.id === "manager-control").href).toBe("../claimagent/chat/manager-workspace.html");
    expect(injuryStageModel.workspaces.find(w => w.id === "injury-8792").items[0].href).toBe("v4-live-stage.html?pack=11");

    const injurySeatModel = resolveCodexShellModel({
      pathname: "/demos/chat-v4-injury/v3.html",
      protocol: "https:",
      capabilities: { manager: false, observer: false, liveStage: false, seat: true },
      services: { main: "online", single: "online", injury: "online" },
    });
    expect(injurySeatModel.topEntries.find(e => e.id === "manager-control").visible).toBe(false);
    expect(injurySeatModel.workspaces.find(w => w.id === "injury-8792").items[0].href).toBe("v3.html");
  });

  it("deploy 8792 三份模板完整隔离且纯脱敏，claim-role-layout.css 几何规则未破坏", () => {
    const svc = read("deploy/claimagent-v4-injury.service");
    const nginx = read("deploy/nginx-claimagent-v4-injury.conf");
    const reset = read("deploy/reset-v4-injury-case.sh");
    expect(svc).toContain("PORT=8792");
    expect(svc).toContain("BASE_PATH=/demos/claimagent-v4-injury");
    expect(svc).toContain("CHAT_BASE_PATH=/demos/chat-v4-injury");
    expect(svc).toContain("DB_PATH=/opt/claimagent-v4-injury/data/v4-injury.db");
    expect(svc).toContain("model-gateway.example.invalid");

    expect(nginx).toContain("127.0.0.1:8792");
    expect(nginx).toContain("/demos/claimagent-v4-injury/");
    expect(nginx).toContain("/demos/chat-v4-injury/");
    expect(nginx).toContain("/__platform_demo_auth");

    expect(reset).toContain('readonly SERVICE="claimagent-v4-injury.service"');
    expect(reset).toContain('readonly TARGET_DB="/opt/claimagent-v4-injury/data/v4-injury.db"');
    expect(reset).toContain("127.0.0.1:8792/demos/claimagent-v4-injury/api/health");

    const layout = read("web/chat/claim-role-layout.css");
    expect(layout).toContain("--claim-stage-gap: 30px");
    expect(layout).toContain("calc((100% - 4 * var(--claim-stage-gap)) / 3)");

    // 确认 v3-desk.js 与 mobile.js 消灭硬编码 "/ 26"
    expect(read("web/chat/v3-desk.js")).not.toContain("/ 26");
    expect(read("web/chat/mobile.js")).not.toContain("/ 26");
    expect(read("web/chat/mobile.js")).not.toContain("/26");
  });
});
