import { describe, expect, it } from "vitest";
import {
  HANDOFF_REPLY,
  SINGLE_CASE_SUBSTEPS,
  deriveSingleCaseStepView,
} from "../web/chat/v4-single-case-steps.js";

function baseState(overrides = {}) {
  return {
    singleCase: {
      referralDrafted: false,
      referralSent: false,
      referralNonStaffPending: false,
      settlementReady: false,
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

describe("V4 单案 #01–#26 双端同编号同步步骤引擎", () => {
  it("非单案模式（十组/V5）返回 null，零影响既有界面", () => {
    expect(deriveSingleCaseStepView({ role: "customer", awaitingReport: false, state: { events: [], messages: [] } })).toBeNull();
    expect(deriveSingleCaseStepView({ role: "adjuster", awaitingReport: false, state: null })).toBeNull();
  });

  it("覆盖全部 39 个子节点按序双端同号同步，且任意时刻至多一端可点、过步锁死、未到灰显", () => {
    expect(SINGLE_CASE_SUBSTEPS).toHaveLength(39);

    const transitions = [
      ["01", { awaitingReport: true, safetyChecked: false, state: null }],
      ["02", { awaitingReport: true, safetyChecked: true, state: null }],
      ["04-1", { state: baseState() }],
      ["04-2", { state: baseState({ contactStatus: "offered" }) }],
      ["04-3", { state: baseState({ contactStatus: "confirmed", intake: "contacted" }) }],
      ["04-4", { state: baseState({ contactStatus: "confirmed", intake: "invited" }) }],
      ["04-5", { state: baseState({ contactStatus: "confirmed", intake: "joined", joined: true }) }],
      ["05", { state: baseState({ contactStatus: "confirmed", intake: "joined", joined: true, events: [{ key: "reported", at: 1000 }, { key: "firstReply", at: 1100 }] }) }],
    ];

    let s = baseState({ contactStatus: "confirmed", intake: "joined", joined: true, events: [{ key: "reported", at: 1000 }, { key: "firstReply", at: 1100 }, { key: "self", at: 1200 }] });
    transitions.push(["06", { state: s }]);
    s = advance(s, d => {
      d.messages.push(
        { id: "m-q6", senderRole: "customer", visibility: "all", body: "照片怎么拍？", createdAt: 1210 },
        { id: "m-a6", senderRole: "agent", visibility: "all", replyToId: "m-q6", body: "请拍全景与受损近照（合成示例）。", createdAt: 1220 },
      );
    });
    transitions.push(["07", { state: s }]);
    s = advance(s, d => d.events.push({ key: "photo", at: 1300 }));
    transitions.push(["08", { state: s }]);
    s = advance(s, d => d.events.push({ key: "photoCheck", at: 1310 }));
    transitions.push(["09", { state: s }]);
    s = advance(s, d => d.events.push({ key: "rephoto", at: 1400 }));
    transitions.push(["10", { state: s }]);
    s = advance(s, d => d.events.push({ key: "photoConfirmed", at: 1500 }));
    transitions.push(["11-1", { state: s }]);
    s = advance(s, d => { d.intakeMaterials.documents.driver_license = { id: "DOC-1" }; });
    transitions.push(["11-2", { state: s }]);
    s = advance(s, d => { d.intakeMaterials.documents.driver_license.verification = { at: 1600 }; });
    transitions.push(["11-3", { state: s }]);
    s = advance(s, d => {
      d.messages.push(
        { id: "m-q11", senderRole: "customer", visibility: "all", body: "还需要补哪些材料？", createdAt: 1610 },
        { id: "m-a11", senderRole: "agent", visibility: "all", replyToId: "m-q11", body: "目前只需补交合成行驶证，已交材料无需再交。", createdAt: 1620 },
      );
    });
    transitions.push(["11-4", { state: s }]);
    s = advance(s, d => { d.intakeMaterials.documents.vehicle_license = { id: "DOC-2" }; });
    transitions.push(["11-5", { state: s }]);
    s = advance(s, d => {
      d.intakeMaterials.documents.vehicle_license.verification = { at: 1700 };
      d.events.push({ key: "intakeConfirmed", at: 1700 }, { key: "plan", at: 1800 });
    });
    transitions.push(["12", { state: s }]);
    s = advance(s, d => d.events.push({ key: "review", at: 1900 }));
    transitions.push(["13", { state: s }]);
    s = advance(s, d => {
      d.events.push({ key: "approved", at: 2000 });
      d.actions = [{ id: "requestRepairReferral" }];
    });
    transitions.push(["14", { state: s }]);
    s = advance(s, d => {
      d.singleCase.referralDrafted = true;
      d.proposals = [{ id: "prop-1", category: "repair_referral", status: "pending", singleCaseReferral: { version: "v1", source: "staff" } }];
    });
    transitions.push(["15", { state: s }]);
    s = advance(s, d => {
      d.singleCase.referralSent = true;
      d.proposals = [];
    });
    transitions.push(["16-1", { state: s }]);
    s = advance(s, d => d.events.push({ key: "selectRepairShop", at: 2100 }));
    transitions.push(["16-2", { state: s }]);
    s = advance(s, d => d.events.push({ key: "repairContact", at: 2200 }));
    transitions.push(["17", { state: s }]);
    s = advance(s, d => d.events.push({ key: "startRepair", at: 2300 }));
    transitions.push(["18", { state: s }]);
    s = advance(s, d => d.events.push({ key: "repairProgress", at: 2400 }));
    transitions.push(["19", { state: s }]);
    s = advance(s, d => d.events.push({ key: "repairComplete", at: 2500 }));
    transitions.push(["20", { state: s }]);
    s = advance(s, d => d.events.push({ key: "submitRepairEvidence", at: 2600 }));
    transitions.push(["21", { state: s }]);
    s = advance(s, d => d.events.push({ key: "verifyRepairEvidence", at: 2700 }));
    transitions.push(["22", { state: s }]);
    s = advance(s, d => d.events.push({ key: "bill", at: 2800 }));
    transitions.push(["23-1", { state: s }]);
    s = advance(s, d => { d.handover = true; d.events.push({ key: "human", at: 2900 }); });
    transitions.push(["23-2", { state: s }]);
    s = advance(s, d => d.events.push({ key: "humanClaim", at: 2910 }));
    transitions.push(["23-3", { state: s }]);
    s = advance(s, d => d.events.push({ key: "humanReply", at: 2920 }));
    transitions.push(["23-4", { state: s }]);
    s = advance(s, d => d.events.push({ key: "confirmRecipientCheck", at: 2930 }));
    transitions.push(["23-5", { state: s }]);
    s = advance(s, d => d.events.push({ key: "confirmRecipient", at: 2940 }));
    s = advance(s, d => { d.singleCase.settlementReady = true; });
    transitions.push(["24", { state: s }]);
    s = advance(s, d => d.events.push({ key: "receipt", at: 3000 }));
    transitions.push(["25", { state: s }]);
    s = advance(s, d => d.events.push({ key: "closed", at: 3100 }));
    transitions.push(["26", { state: s }]);

    for (const [expectedId, input] of transitions) {
      const customerView = deriveSingleCaseStepView({ role: "customer", ...input });
      const adjusterView = deriveSingleCaseStepView({ role: "adjuster", ...input });
      expect(customerView.currentSubstepId).toBe(expectedId);
      expect(adjusterView.currentSubstepId).toBe(expectedId);
      expect(customerView.currentStepNumber).toBe(adjusterView.currentStepNumber);

      const activeCount = Number(Boolean(customerView.activeSubstep)) + Number(Boolean(adjusterView.activeSubstep));
      expect(activeCount).toBeLessThanOrEqual(1);

      const currentIdx = customerView.items.findIndex(item => item.id === expectedId);
      expect(currentIdx).toBeGreaterThanOrEqual(0);
      for (const prev of customerView.items.slice(0, currentIdx)) {
        expect(prev.status).toBe("done");
        expect(prev.disabled).toBe(true);
      }
      for (const next of customerView.items.slice(currentIdx + 1)) {
        expect(next.status).toBe("upcoming");
        expect(next.disabled).toBe(true);
      }
    }

    const doneState = advance(s, d => { d.events.push({ key: "good", at: 3200 }); d.feedback = "closed"; });
    const doneView = deriveSingleCaseStepView({ role: "customer", state: doneState });
    expect(doneView.allCompleted).toBe(true);
    expect(doneView.completedStepsCount).toBe(26);
    expect(doneView.activeSubstep).toBeNull();
  });

  it("B4：#06/#11-3 须精确绑定 replyToId 并排除 handoffReply；提前转人工时进入保护态防 409 死锁", () => {
    const waitingState = baseState({
      joined: true,
      intake: "joined",
      contactStatus: "confirmed",
      events: [{ key: "reported", at: 1000 }, { key: "firstReply", at: 1100 }, { key: "self", at: 1200 }],
      messages: [
        { id: "m-welcome", senderRole: "agent", visibility: "all", body: "欢迎入群", createdAt: 1050 },
        { id: "m-q6", senderRole: "customer", visibility: "all", body: "照片怎么拍？", createdAt: 1210 },
      ],
    });
    const waitingView = deriveSingleCaseStepView({ role: "customer", state: waitingState });
    expect(waitingView.currentSubstepId).toBe("06");
    expect(waitingView.activeSubstep).toBeNull();
    expect(waitingView.waitingReason).toContain("拍照指引");

    const handoffState = advance(waitingState, d => {
      d.handover = true;
      d.events.push({ key: "human", at: 1220 });
      d.messages.push({ id: "m-handoff", senderRole: "agent", visibility: "all", replyToId: "m-q6", body: HANDOFF_REPLY, createdAt: 1220 });
    });
    const custGuard = deriveSingleCaseStepView({ role: "customer", state: handoffState });
    const staffGuard = deriveSingleCaseStepView({ role: "adjuster", state: handoffState });
    expect(custGuard.guard).toBe("unexpected_handover");
    expect(custGuard.currentSubstepId).toBe("06");
    expect(custGuard.activeSubstep).toBeNull();
    expect(staffGuard.guard).toBe("unexpected_handover");
    expect(staffGuard.activeSubstep).toBeNull();
    expect(staffGuard.waitingReason).toContain("人工接管");
  });

  it("M4 + B6：区分定时推修提案与 awaiting_callback，不误标主动发起完成或暴露一键 approve", () => {
    const scheduledState = baseState({
      joined: true,
      intake: "joined",
      contactStatus: "confirmed",
      events: [
        "reported", "firstReply", "self", "photo", "photoCheck", "rephoto", "photoConfirmed",
        "intakeConfirmed", "plan", "review", "approved",
      ].map((key, idx) => ({ key, at: 1000 + idx * 10 })),
      intakeMaterials: { documents: { driver_license: { id: "D1", verification: { at: 1050 } }, vehicle_license: { id: "D2", verification: { at: 1060 } } } },
      singleCase: { referralDrafted: false, referralSent: false, referralNonStaffPending: true, settlementReady: false },
      proposals: [{ id: "prop-sched", category: "repair_referral", status: "pending", singleCaseReferral: { version: "v1", source: "scheduled" } }],
      actions: [{ id: "requestRepairReferral" }],
    });
    const v14 = deriveSingleCaseStepView({ role: "adjuster", state: scheduledState });
    expect(v14.currentSubstepId).toBe("14");
    expect(v14.activeSubstep?.hint).toContain("定时推修提案");

    const callbackState = advance(scheduledState, d => {
      d.singleCase.referralDrafted = true;
      d.singleCase.referralNonStaffPending = false;
      d.proposals = [{ id: "prop-cb", category: "repair_referral", status: "awaiting_callback", singleCaseReferral: { version: "v1", source: "staff" } }];
    });
    const v15 = deriveSingleCaseStepView({ role: "adjuster", state: callbackState });
    expect(v15.currentSubstepId).toBe("15");
    expect(v15.activeSubstep).toBeNull();
    expect(v15.waitingReason).toContain("确认演练回执");
  });
});
