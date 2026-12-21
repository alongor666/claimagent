import { describe, expect, it } from "vitest";
import { singleCaseSteps, verifySingleCaseEvidence, verifySingleCaseRuns } from "../scripts/audit-v4-single-case-evidence.mjs";

function syntheticRun() {
  return {
    caseId: "SYN-01",
    reportId: "SYN-REPORT",
    entry: "v4-live-stage.html",
    mount: "/demos/chat/",
    limitMs: null,
    elapsedMs: 2500,
    steps: Object.entries(singleCaseSteps).map(([id, label], index) => ({
      step: index + 1, id, label, elapsedMs: index * 100,
    })),
    evidence: {
      knowledge: "SYN-ANSWER",
      photos: { panorama: "SYN-PANORAMA", glare: "SYN-GLARE", rephoto: "SYN-CLOSEUP" },
      vision: { key: "photoCheck", source: "视觉模型" },
      intake: { key: "intakeConfirmed" },
      referral: { source: "staff", proposalId: "SYN-PROPOSAL", messageId: "SYN-SENT", shopIds: ["SHOP-SYN-01"] },
      notifications: [
        ...["approved", "bill", "payout"].map(key => ({ key, simulatedBy: "后台模拟" })),
        { key: "receipt", source: "合成结算模拟器" },
      ],
      takeover: [{ key: "human", role: "customer" }, { key: "humanClaim", role: "adjuster" },
        { key: "humanReply", role: "adjuster" }],
      feedback: { key: "good", role: "customer" },
    },
  };
}

function traceableRun() {
  const run = syntheticRun();
  const bill = { caseId: run.caseId, billVersion: "BILL-SYN-01", recipientId: "SYN-INSURED", amount: 123 };
  const payment = { ...bill, payoutId: "PAY-SYN-01" };
  const receipt = { ...payment, receiptId: "RCPT-SYN-01", source: "synthetic_settlement", settledAt: 4500 };
  run.evidenceVersion = 3;
  run.trace = {
    caseId: run.caseId,
    report: { key: "reported", role: "customer", at: 100, eventId: run.reportId },
    close: { key: "closed", role: "adjuster", at: 4800, eventId: "SYN-CLOSE" },
    repairEvidenceId: "REPAIR-SYN-01",
    bill, payment, receipt,
    handling: {
      repairCaseId: run.caseId, repairEvidenceId: "REPAIR-SYN-01", settlementCaseId: run.caseId,
      selectedReceiptId: receipt.receiptId, receiptRequestId: "SYN-VERIFY",
      bill: { ...bill }, payment: { ...payment }, receipt: { ...receipt },
    },
  };
  const { vision, intake, notifications, takeover, feedback } = run.evidence;
  Object.assign(vision, { at: 200, role: "agent" });
  Object.assign(intake, { at: 250, role: "system" });
  takeover.forEach((event, index) => Object.assign(event, { at: 375 + index * 10, eventId: "SYN-" + event.key }));
  notifications.forEach((event, index) => Object.assign(event, {
    at: [300, 350, 500, 4600][index], role: "adjuster",
    eventId: ["SYN-APPROVE", bill.billVersion, "SYN-PAYOUT", "SYN-VERIFY"][index],
  }));
  Object.assign(feedback, { at: 5000, eventId: "SYN-FEEDBACK" });
  return run;
}

describe("V4 单案彩排回执完整性", () => {
  it("接受 26 步稳定标识和按原说明归档的旧记录", () => {
    const current = syntheticRun();
    expect(current.steps).toHaveLength(26);
    expect(current.steps[8]).toMatchObject({ id: "photo-retake", label: "只补一张近照，原全景保留" });
    expect(verifySingleCaseEvidence(current)).toBe("按步骤标识复验，旧产物缺少完整同案回执");
    const legacy = { ...current, steps: current.steps.map(({ id: _id, ...step }) => step) };
    legacy.steps[0].elapsedMs = null;
    expect(verifySingleCaseEvidence(legacy)).toBe("按原步骤说明复验，旧产物缺少完整同案回执");
  });

  it("拒绝同样为 26 条却重复步骤掩盖漏步的新旧回执", () => {
    const current = syntheticRun();
    current.steps[8] = { ...current.steps[7], step: 9 };
    expect(() => verifySingleCaseEvidence(current)).toThrow("第 9 步缺失、重复或顺序错误");
    const legacy = { ...current, steps: current.steps.map(({ id: _id, ...step }) => step) };
    expect(() => verifySingleCaseEvidence(legacy)).toThrow("第 9 步缺失、重复或顺序错误");
  });

  it("拒绝乱序、缺步及混用两种步骤格式", () => {
    const current = syntheticRun();
    const first = current.steps[0];
    current.steps[0] = { ...current.steps[1], step: 1 };
    current.steps[1] = { ...first, step: 2 };
    expect(() => verifySingleCaseEvidence(current)).toThrow("第 1 步缺失、重复或顺序错误");
    const missing = syntheticRun();
    missing.steps.pop();
    expect(() => verifySingleCaseEvidence(missing)).toThrow("须含 26 个同案步骤");
    const mixed = syntheticRun();
    delete mixed.steps[0].id;
    expect(() => verifySingleCaseEvidence(mixed)).toThrow("第 1 步缺失、重复或顺序错误");
  });

  it.each([-1, 0.5, null])("拒绝无效首步墙钟用时 %s", elapsedMs => {
    const run = syntheticRun();
    run.steps[0].elapsedMs = elapsedMs;
    expect(() => verifySingleCaseEvidence(run)).toThrow("第 1 步墙钟用时无效");
  });

  it("拒绝倒走的墙钟和与末步不一致的总用时", () => {
    const run = syntheticRun();
    run.steps[6].elapsedMs = run.steps[5].elapsedMs - 1;
    expect(() => verifySingleCaseEvidence(run)).toThrow("第 7 步墙钟用时无效");
    run.steps[6].elapsedMs = 600;
    run.elapsedMs++;
    expect(() => verifySingleCaseEvidence(run)).toThrow("总用时须与最后一步一致");
  });

  it("按固定挂载区分内嵌 300 秒与独立不限时，拒绝产物自行放宽限时", () => {
    const standalone = syntheticRun();
    standalone.elapsedMs = standalone.steps.at(-1).elapsedMs = 300_001;
    expect(verifySingleCaseEvidence(standalone)).toContain("按步骤标识复验");
    const embedded = { ...standalone, entry: "v4-show.html", mount: "/demos/claimagent/chat/", limitMs: 400_000 };
    expect(() => verifySingleCaseEvidence(embedded)).toThrow("内嵌路线超过 300 秒");
    embedded.elapsedMs = embedded.steps.at(-1).elapsedMs = 300_000;
    expect(() => verifySingleCaseEvidence(embedded)).toThrow("产物记载的限时与入口不匹配");
    embedded.limitMs = 300_000;
    expect(verifySingleCaseEvidence(embedded)).toContain("按步骤标识复验");
    embedded.mount = "/demos/chat/";
    expect(() => verifySingleCaseEvidence(embedded)).toThrow("入口和挂载不匹配");
    const isolatedStandalone = {
      ...syntheticRun(),
      entry: "v4-live-stage.html",
      mount: "/demos/chat-v4-single/",
      limitMs: null,
    };
    isolatedStandalone.elapsedMs = isolatedStandalone.steps.at(-1).elapsedMs = 300_001;
    expect(verifySingleCaseEvidence(isolatedStandalone)).toContain("按步骤标识复验");
    const isolatedEmbedded = {
      ...syntheticRun(),
      entry: "v4-show.html",
      mount: "/demos/claimagent-v4-single/chat/",
      limitMs: 300_000,
    };
    isolatedEmbedded.elapsedMs = isolatedEmbedded.steps.at(-1).elapsedMs = 300_000;
    expect(verifySingleCaseEvidence(isolatedEmbedded)).toContain("按步骤标识复验");
    isolatedEmbedded.elapsedMs = isolatedEmbedded.steps.at(-1).elapsedMs = 300_001;
    expect(() => verifySingleCaseEvidence(isolatedEmbedded)).toThrow("内嵌路线超过 300 秒");
    isolatedStandalone.mount = "/demos/other/";
    expect(() => verifySingleCaseEvidence(isolatedStandalone)).toThrow("入口和挂载不匹配");
  });

  it("严格矩阵须覆盖四个独立挂载，旧双轮产物仍可复验", () => {
    const standalone = syntheticRun();
    const embedded = { ...syntheticRun(), entry: "v4-show.html", mount: "/demos/claimagent/chat/", limitMs: 300_000 };
    const isolatedStandalone = { ...syntheticRun(), mount: "/demos/chat-v4-single/" };
    const isolatedEmbedded = { ...embedded, mount: "/demos/claimagent-v4-single/chat/" };
    expect(verifySingleCaseRuns([standalone, embedded])).toHaveLength(2);
    const options = { requireMountMatrix: true };
    expect(() => verifySingleCaseRuns([standalone, embedded], options)).toThrow("四个不同入口和挂载");
    expect(verifySingleCaseRuns([standalone, embedded, isolatedStandalone, isolatedEmbedded], options))
      .toHaveLength(4);
    expect(() => verifySingleCaseRuns([standalone, embedded, isolatedEmbedded, isolatedEmbedded], options))
      .toThrow("缺少：v4-live-stage.html /demos/chat-v4-single/");
    isolatedStandalone.steps = [];
    expect(() => verifySingleCaseRuns([standalone, embedded, isolatedStandalone, isolatedEmbedded], options))
      .toThrow("v4-live-stage.html · /demos/chat-v4-single/ · 须含 26 个同案步骤");
  });

  it("节点通知和接管分别按后台模拟与办理席来源签收", () => {
    const wrongNotice = syntheticRun();
    delete wrongNotice.evidence.notifications[0].simulatedBy;
    expect(() => verifySingleCaseEvidence(wrongNotice)).toThrow("须保留后台模拟来源");
    const actedByStandIn = syntheticRun();
    actedByStandIn.evidence.takeover[1].simulatedBy = "顾问代演";
    expect(() => verifySingleCaseEvidence(actedByStandIn)).toThrow("办理席人工交接不得以后台代演签收");
  });

  it("步骤齐全时仍要求独立的合成媒体、对客消息和接管回执", () => {
    const missingMedia = syntheticRun();
    missingMedia.evidence.photos.rephoto = missingMedia.evidence.photos.glare;
    expect(() => verifySingleCaseEvidence(missingMedia)).toThrow("缺少三份独立上传及补拍媒体回执");
    const missingSent = syntheticRun();
    delete missingSent.evidence.referral.messageId;
    expect(() => verifySingleCaseEvidence(missingSent)).toThrow("缺少顾问发起的推修提案、消息或候选网点回执");
    const missingHandoff = syntheticRun();
    missingHandoff.evidence.takeover.pop();
    expect(() => verifySingleCaseEvidence(missingHandoff)).toThrow("缺少人工交接回执");
  });

  it("从新产物复算同案、事件来源和合成结算，系统自动事件可凭案号、节点和时间回查", () => {
    expect(verifySingleCaseEvidence(traceableRun(), { requireTraceable: true }))
      .toBe("按步骤标识复验，同案回执可追溯");
  });

  it("严格复验拒绝降级到缺失完整回执的旧格式", () => {
    expect(() => verifySingleCaseEvidence(syntheticRun(), { requireTraceable: true }))
      .toThrow("缺少可追溯回执版本");
    const current = traceableRun();
    delete current.evidenceVersion;
    expect(() => verifySingleCaseEvidence(current)).toThrow("缺少可追溯回执版本");
    const olderTrace = traceableRun();
    olderTrace.evidenceVersion = 2;
    delete olderTrace.trace.handling;
    expect(verifySingleCaseEvidence(olderTrace)).toContain("旧产物缺少完整同案回执");
    expect(() => verifySingleCaseEvidence(olderTrace, { requireTraceable: true })).toThrow("缺少可追溯回执版本");
  });

  it.each([
    [run => { run.trace.caseId = "SYN-OTHER"; }, "管理席回执与报案不是同案"],
    [run => { run.trace.report.eventId = "SYN-OTHER-REPORT"; }, "管理席报案事件与客户报案回执不匹配"],
    [run => { delete run.evidence.takeover[1].at; }, "事件缺少有效时间或编号"],
    [run => { run.evidence.takeover[1].eventId = " "; }, "事件缺少有效时间或编号"],
    [run => { delete run.trace.repairEvidenceId; }, "缺少维修凭证"],
    [run => { run.trace.receipt.caseId = "SYN-OTHER"; }, "模拟付款或合成到账回执串案"],
    [run => { run.trace.receipt.payoutId = "PAY-SYN-02"; }, "合成到账回执与模拟付款流水"],
    [run => { run.trace.receipt.amount += 1; }, "合成到账回执与模拟付款流水"],
    [run => { delete run.trace.receipt.source; }, "合成到账回执缺少独立结算来源"],
    [run => { run.trace.receipt.settledAt = 50; }, "合成到账回执缺少独立结算来源"],
    [run => { run.trace.repairEvidenceId = "REPAIR-SUBSTITUTED"; }, "管理席维修凭证与客户提交回执不匹配"],
    [run => { run.trace.receipt.receiptId = "RCPT-SUBSTITUTED"; }, "管理席到账回执与顾问所选编号不匹配"],
    [run => { run.evidence.notifications[1].eventId = "BILL-SUBSTITUTED"; }, "管理席账单事件编号"],
    [run => { run.trace.handling.bill.amount += 1; }, "管理席账单与办理端账单不匹配"],
    [run => { run.evidence.notifications[1].at = 501; }, "单案事件时序与办理流程不符"],
    [run => { run.evidence.notifications[1].at = 4801; }, "单案事件时序与办理流程不符"],
    [run => { run.evidence.takeover[2].at = 501; }, "单案事件时序与办理流程不符"],
    [run => { run.evidence.takeover[2].at = 4801; }, "单案事件时序与办理流程不符"],
    [run => { run.evidence.takeover.forEach((event, i) => { event.at = 4801 + i; }); }, "单案事件时序与办理流程不符"],
    [run => { run.trace.close.simulatedBy = "顾问代演"; }, "办理席事件不得以代演签收"],
    [run => { delete run.evidence.notifications[0].eventId; }, "事件缺少有效时间或编号"],
    [run => { run.trace.receipt.settledAt = 4499; }, "合成到账回执缺少独立结算来源"],
  ])("拒绝无法追溯的合成回执 %#", (mutate, message) => {
    const run = traceableRun();
    mutate(run);
    expect(() => verifySingleCaseEvidence(run)).toThrow(message);
  });
});
