import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// V4 11 组（双方事故涉第三者人伤）PI-01–PI-18 固定主步与回执复验器（纯函数，支持 CLI 与单测）。
export const injuryCaseSteps = Object.freeze({
  "safety-check": "核对双方涉人伤合成案情与现场安全",
  "report-submit": "客户提交双方涉人伤合成报案（命中强制现场查勘）",
  "report-observe": "管理席从待报案切到同案并核对分流轨与回执",
  "group-join": "名片、添加、建三方群与入群（接收 120/122 与防私了提示）",
  "injury-l3-handover": "客户描述对方乘员伤情实触发 L3 人工接管",
  "human-safety-reply": "管家认领、人伤安全核实与首次有效人工回应（解锁 L2 稳态）",
  "dispatch-onsite-injury": "管家显式派出「现场查勘 + 人伤专员」双岗合成工单",
  "scene-and-docs": "客户提交合成现场照与双证，查勘岗核验影像与双证签收",
  "liability-confirm": "客户提交合成事故认定书，管家核验对方主责 70% / 本方次责 30%",
  "subrogation-copilot": "客户咨询代位触发稳态 L2 提案，管家审批外发，客户确认车损代位",
  "injury-custody": "管家发无忧托管服务卡，客户签署合成托管授权",
  "hospital-visit": "管家登记模拟医院探视与伤情稳定回执",
  "medical-bills-submit": "客户提交合成医疗票据组",
  "expenses-verify-broadcast": "管家核验医疗票据与车损 R4 并发布阶段费用透明播报",
  "mediation-sign": "管家发起三方诉前调解草案，客户签署合成调解协议",
  "dual-exposure-settlement": "发布双 Exposure 分项账单、核对收款、付款与五一致到账核验",
  "case-close": "到账后执行演练结案并发起回访",
  "feedback-observe": "客户提交四项评价并在管理席同案核验全链回执",
});

const expectedSteps = Object.entries(injuryCaseSteps);
const mountedRuns = new Map([
  ["v4-live-stage.html", { mounts: new Set(["/demos/chat/", "/demos/chat-v4-injury/"]), limitMs: 300_000 }],
  ["v4-show.html", { mounts: new Set(["/demos/claimagent/chat/", "/demos/claimagent-v4-injury/chat/"]), limitMs: 300_000 }],
]);

const hasReference = value => typeof value === "string" && value.trim().length > 0;
const isTimestamp = value => Number.isSafeInteger(value) && value > 0;
const isOrdered = times => times.every((time, index) => index === 0 || time >= times[index - 1]);

function verifyDualExposure(dualExposure, bill, payment, receipt, caseId) {
  assert.ok(dualExposure && typeof dualExposure === "object", "缺少双 Exposure 分账明细");
  const { injuryExposure, propertyExposure } = dualExposure;
  assert.ok(injuryExposure && propertyExposure, "须同时包含人伤线 injuryExposure 与车损线 propertyExposure");

  // 人伤线（第三者人伤 · 禁止代位求偿）：医疗+营养 23,000（交强 18,000 + 三者 30% = 1,500）+ 误工/护理/交通 2,000（交强伤残全赔）= 21,500 -> SYN-THIRD-PARTY
  assert.equal(injuryExposure.injuredParty, "third_party_occupant", "伤者身份须锁定为对方车辆乘员（第三者）");
  assert.equal(injuryExposure.compulsoryMedicalPaid, 18_000, "交强险医疗费用有责限额先赔须为 18000 元");
  assert.equal(injuryExposure.commercialThirdPartyMedicalPaid, 1_500, "商业三者险超额 30% 分摊须为 1500 元");
  assert.equal(injuryExposure.compulsoryDisabilityPaid, 2_000, "交强险伤残限额内误工护理交通须为 2000 元");
  assert.equal(injuryExposure.totalPayable, 21_500, "人伤线核定赔付须精确等于 21500 元");
  assert.equal(injuryExposure.recipientId, "SYN-THIRD-PARTY", "人伤线必须直赔第三者专户 SYN-THIRD-PARTY，严禁打入被保险人账户");
  assert.equal(injuryExposure.subrogationApplicable, false, "人伤线必须标明禁止代位求偿");
  assert.ok(
    hasReference(injuryExposure.directPayoutReceipt?.receiptId)
    && injuryExposure.directPayoutReceipt.recipientId === "SYN-THIRD-PARTY"
    && injuryExposure.directPayoutReceipt.amount === 21_500
    && injuryExposure.directPayoutReceipt.caseId === caseId,
    "人伤线缺少有效的第三者合成直赔回执",
  );

  // 车损线（本车车损 · 适用代位求偿）：本方 30% 1,500 + 对方 70% 代位 3,500 = 5,000 -> SYN-INSURED
  assert.equal(propertyExposure.totalPayable, 5_000, "车损线核定赔付须精确等于 5000 元");
  assert.equal(propertyExposure.ownShareAmount, 1_500, "车损线本方 30% 责任车损险须等于 1500 元");
  assert.equal(propertyExposure.subrogationAdvanceAmount, 3_500, "车损线对方 70% 代位求偿先行赔付须等于 3500 元");
  assert.equal(propertyExposure.recipientId, "SYN-INSURED", "车损线收款方须为本车被保险人 SYN-INSURED");
  assert.equal(propertyExposure.subrogationApplicable, true, "车损线必须标明适用代位求偿");
  assert.ok(hasReference(propertyExposure.subrogationRef), "车损线缺少代位求偿台账编号");

  // 既有五一致结算表承载被保险人车损 ¥5,000
  assert.ok(bill?.caseId === caseId && payment?.caseId === caseId && receipt?.caseId === caseId,
    "账单、模拟付款或合成到账回执串案");
  assert.equal(bill.amount, 5_000, "被保险人独立结算账单金额须为 5000 元（严禁混入第三者人伤赔款）");
  assert.equal(bill.recipientId, "SYN-INSURED", "被保险人独立结算收款方须为 SYN-INSURED");
  assert.ok(hasReference(payment.payoutId) && hasReference(receipt.receiptId) && hasReference(bill.billVersion),
    "缺少账单版本、付款流水或到账回执编号");
  assert.equal(payment.billVersion, bill.billVersion, "付款流水与账单版本不一致");
  assert.equal(payment.amount, bill.amount, "付款流水与账单金额不一致");
  assert.equal(payment.recipientId, bill.recipientId, "付款流水与账单收款方不一致");
  assert.equal(receipt.payoutId, payment.payoutId, "到账回执与付款流水不一致");
  assert.equal(receipt.billVersion, payment.billVersion, "到账回执与账单版本不一致");
  assert.equal(receipt.recipientId, payment.recipientId, "到账回执与收款方不一致");
  assert.equal(receipt.amount, payment.amount, "到账回执与付款金额不一致");
  assert.equal(receipt.source, "synthetic_settlement", "合成到账回执须来自独立合成结算模拟器");
}

function verifyPublicTimeline(timeline) {
  assert.ok(timeline && typeof timeline === "object", "缺少双端公共时间线核验记录");
  assert.ok(Array.isArray(timeline.customerMessageIds) && timeline.customerMessageIds.length > 0,
    "缺少客户席公共消息编号列表");
  assert.ok(Array.isArray(timeline.mirrorCustomerMessageIds) && Array.isArray(timeline.mirrorStaffMessageIds),
    "缺少管理席双端镜像消息编号列表");
  assert.deepEqual(timeline.customerMessageIds, timeline.mirrorCustomerMessageIds,
    "客户席与管理席客户镜像的公共消息编号不一致");
  assert.deepEqual(timeline.mirrorCustomerMessageIds, timeline.mirrorStaffMessageIds,
    "管理席客户端与员工端公共时间线不一致");
  assert.equal(timeline.customerInternalCount, 0, "客户席公共消息流不得包含 internal 消息");
  assert.equal(timeline.mirrorInternalCount, 0, "管理席公共镜像不得包含 internal 消息");
}

export function verifyInjuryCaseEvidence(run) {
  assert.ok(run && typeof run === "object", "回执须为对象");
  const { caseId, reportId, packId, steps, evidence, trace } = run;
  assert.equal(packId, "11", "必须为 11 组双方涉人伤单案回执");
  assert.ok(hasReference(caseId) && hasReference(reportId), "缺少同案报案回执");
  assert.equal(run.evidenceVersion, 1, "缺少有效人伤回执版本号（须为 1）");
  assert.ok(Array.isArray(steps) && steps.length === expectedSteps.length,
    `须含 ${expectedSteps.length} 个同案主步骤`);

  let previousMs = 0;
  for (const [index, [id, label]] of expectedSteps.entries()) {
    const observed = steps[index];
    assert.ok(observed?.step === index + 1 && observed?.id === id,
      `第 ${index + 1} 步缺失、重复或顺序错误，应为「${label}」`);
    assert.ok(Number.isSafeInteger(observed.elapsedMs) && observed.elapsedMs >= previousMs,
      `第 ${index + 1} 步墙钟用时无效`);
    previousMs = observed.elapsedMs;
  }
  assert.equal(run.elapsedMs, previousMs, "总用时须与最后一步一致");
  const route = mountedRuns.get(run.entry);
  assert.ok(route && route.mounts.has(run.mount), "入口和挂载不匹配");
  assert.ok(previousMs <= route.limitMs, `11 组实操超过 ${route.limitMs / 1000} 秒上限`);
  assert.equal(run.limitMs, route.limitMs, "产物记载的限时与入口不匹配");

  // 关键业务回执与门禁断言
  assert.ok(evidence && typeof evidence === "object", "缺少能力回执");
  assert.equal(evidence.routingRuleId, "D9_FORCED_ONSITE", "报案分流须精确命中 D9_FORCED_ONSITE");
  assert.equal(evidence.joinedAgentMode, "active", "PI-04 入群后安安须保持 active 等待具体伤情描述");
  assert.deepEqual(evidence.takeover?.map(e => e?.key), ["human", "humanClaim", "safety", "humanReply"],
    "缺少人伤 L3 接管、认领、安全核实与首次有效回应事件");
  assert.ok(evidence.takeover.every(e => isTimestamp(e.at) && e.simulatedBy === undefined),
    "人伤接管与安全核实须由办理席实操完成，不得代演");
  assert.ok(hasReference(evidence.receipts?.dispatchId) && evidence.receipts.dispatchId.startsWith("DISP-SYN-"),
    "缺少现场+人伤双岗合成派单编号 DISP-SYN-*");
  const photos = [evidence.photos?.panorama, evidence.photos?.closeup];
  assert.ok(photos.every(hasReference) && new Set(photos).size === 2, "缺少两份独立现场合成影像回执");
  assert.equal(evidence.intake?.key, "intakeConfirmed", "缺少四项材料签收事件");

  // 责任认定、L2 代位提案、无忧托管、探视、医疗票据、费用播报、调解协议
  assert.ok(hasReference(evidence.receipts?.liabilityDocId) && evidence.receipts.liabilityDocId.startsWith("ACC-SYN-"),
    "缺少合成事故认定书编号 ACC-SYN-*");
  assert.equal(evidence.liabilityRatio?.otherParty, 70, "对方责任比例须核验为 70%");
  assert.equal(evidence.liabilityRatio?.insuredParty, 30, "本方责任比例须核验为 30%");
  assert.ok(
    evidence.subrogationProposal?.category === "subrogation"
    && evidence.subrogationProposal?.hitlLevel === "L2_COPILOT"
    && hasReference(evidence.subrogationProposal?.proposalId)
    && hasReference(evidence.subrogationProposal?.sentMessageId),
    "缺少稳态下 subrogation L2 提案生成与审批外发回执",
  );
  assert.ok(hasReference(evidence.receipts?.subrogationId) && evidence.receipts.subrogationId.startsWith("SUBRO-SYN-"),
    "缺少车损代位求偿回执编号 SUBRO-SYN-*");
  assert.ok(hasReference(evidence.receipts?.custodyId) && evidence.receipts.custodyId.startsWith("CUSTODY-SYN-"),
    "缺少无忧托管授权回执编号 CUSTODY-SYN-*");
  assert.ok(hasReference(evidence.receipts?.hospitalVisitId) && evidence.receipts.hospitalVisitId.startsWith("VISIT-SYN-"),
    "缺少模拟医院探视回执编号 VISIT-SYN-*");
  assert.ok(hasReference(evidence.receipts?.medicalBillsId) && evidence.receipts.medicalBillsId.startsWith("MED-SYN-"),
    "缺少合成医疗票据组编号 MED-SYN-*");
  assert.ok(hasReference(evidence.receipts?.expenseBroadcastId) && evidence.receipts.expenseBroadcastId.startsWith("EXP-SYN-"),
    "缺少阶段费用透明播报编号 EXP-SYN-*");
  assert.ok(hasReference(evidence.receipts?.mediationAgreementId) && evidence.receipts.mediationAgreementId.startsWith("MED-AGREE-"),
    "缺少合成调解协议编号 MED-AGREE-*");
  assert.equal(evidence.feedback?.key, "good", "缺少客户四项回访事件");
  assert.equal(evidence.feedback?.role, "customer", "回访事件角色须为 customer");

  // 只读权限与撤权 403
  assert.deepEqual(evidence.observerWrites, [], "项目超管镜像必须只读零写入");
  assert.equal(evidence.revokedObserverStatus, 403, "撤权后管理席请求必须返回 403");

  // 可追溯性、双 Exposure 与公共时间线
  assert.ok(trace && trace.caseId === caseId, "管理席回执与报案不是同案");
  assert.ok(trace.report?.key === "reported" && trace.report.eventId === reportId,
    "管理席报案事件与客户报案回执不匹配");
  assert.ok(trace.close?.key === "closed" && trace.close.role === "adjuster",
    "缺少理赔管家结案事件");
  verifyDualExposure(trace.dualExposure, trace.bill, trace.payment, trace.receipt, caseId);
  verifyPublicTimeline(trace.publicTimeline);
  assert.ok(
    isOrdered([
      trace.report.at,
      evidence.takeover[0].at,
      evidence.takeover[3].at,
      evidence.intake.at,
      trace.receipt.settledAt,
      trace.close.at,
      evidence.feedback.at,
    ]),
    "11 组关键事件时序与业务流程不符",
  );

  return `PI-01–PI-18 全链路通过（${previousMs} ms · 人伤 ¥21,500 直赔第三者 + 车损 ¥5,000 五一致）`;
}

export function verifyInjuryCaseRuns(runs) {
  assert.ok(Array.isArray(runs) && runs.length >= 1, "须提供至少 1 条 11 组同案回执");
  return runs.map(run => {
    try {
      const summary = verifyInjuryCaseEvidence(run);
      return `${run.entry} · ${run.mount} · ${run.steps.length} 步 · ${summary}`;
    } catch (error) {
      assert.fail(`${run?.entry} · ${run?.mount} · ${error.message.split("\n")[0]}`);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const singleRun = args[0] === "--single-run";
    const path = singleRun ? args[1] : args[0];
    assert.ok(path && args.length === (singleRun ? 2 : 1),
      "用法：node scripts/audit-v4-injury-case-evidence.mjs [--single-run] <file.json>");
    const parsed = JSON.parse(await readFile(path, "utf8"));
    const runs = Array.isArray(parsed) ? parsed : [parsed];
    if (singleRun) assert.equal(runs.length, 1, "单轮模式须恰好包含 1 条同案回执");
    console.log(verifyInjuryCaseRuns(runs).join("\n"));
  } catch (error) {
    const detail = error?.code === "ERR_ASSERTION" ? error.message.split("\n")[0] : "无法读取合成回执";
    console.error("V4 双方涉人伤单案回执复验失败。" + detail);
    process.exitCode = 1;
  }
}
