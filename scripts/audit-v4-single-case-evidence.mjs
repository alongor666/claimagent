import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// 固定步骤独立于浏览器实际记录的顺序。原说明保留，供未写入标识的旧产物复验。
export const singleCaseSteps = Object.freeze({
  "safety-check": "核对合成现场安全和车辆情况",
  "report-submit": "客户现场提交合成报案",
  "report-observe": "管理席取得同案报案回执",
  "group-join": "名片、添加、邀请、入群及理赔管家自我介绍",
  "survey-select": "客户确认线上查勘",
  "knowledge-answer": "客户发问并取得答疑",
  "photos-submit": "客户提交全景与反光近照",
  "vision-precheck": "查看预检发现的近照缺项",
  "photo-retake": "只补一张近照，原全景保留",
  "photos-confirm": "授权后台模拟核对两张有效影像",
  "documents-intake": "安安指引只补行驶证，四项资料签收",
  "repair-review-request": "客户就初版方案提出修换复核",
  "repair-approve": "复核完成，授权后台模拟线上核准",
  "referral-request": "安心在核准后主动发起正式推修",
  "referral-send": "安心审核发送，客户看到网点及选择权",
  "shop-select": "客户选店，安心登记模拟接车确认",
  "repair-start": "客户确认按已核准方案开修",
  "repair-progress": "安心登记模拟维修进展",
  "repair-complete": "登记模拟完工与交车",
  "repair-proof-submit": "提交同案维修凭证",
  "repair-proof-verify": "理赔管家核对维修凭证",
  "settlement-bill": "客户见到已发布的合成理算账单",
  "human-takeover-recipient": "请求人工、安心接手与核对、客户确认收款对象",
  "settlement-receipt": "模拟核赔与付款，独立录入匹配的合成到账回执",
  "case-close": "到账后结案并发起回访",
  "feedback-observe": "回访提交并在管理席同案可见",
});

const expectedSteps = Object.entries(singleCaseSteps);
const mountedRuns = new Map([
  ["v4-live-stage.html", { mounts: new Set(["/demos/chat/", "/demos/chat-v4-single/"]), limitMs: null }],
  ["v4-show.html", { mounts: new Set(["/demos/claimagent/chat/", "/demos/claimagent-v4-single/chat/"]), limitMs: 300_000 }],
]);
const hasReference = value => typeof value === "string" && value.trim().length > 0;
const eventKeys = records => records?.map(event => event?.key);

const isTimestamp = value => Number.isSafeInteger(value) && value > 0;
const isOrdered = times => times.every((time, index) => index === 0 || time >= times[index - 1]);

function verifyTrace(run) {
  const { caseId, reportId, evidence, trace } = run;
  assert.ok(trace && trace.caseId === caseId, "管理席回执与报案不是同案");
  assert.ok(trace.report?.key === "reported" && trace.report.role === "customer" &&
    trace.report.eventId === reportId, "管理席报案事件与客户报案回执不匹配");
  assert.ok(trace.close?.key === "closed" && trace.close.role === "adjuster", "缺少顾问结案事件");
  // 自动事件没有办理请求编号时，按同案的节点和记录时间回查。
  const [approved, billPublished, payout, receiptVerified] = evidence.notifications;
  const handlingEvents = [trace.report, ...evidence.takeover, receiptVerified, trace.close, evidence.feedback];
  const boundEvents = [...handlingEvents, approved, billPublished, payout];
  const automaticEvents = [evidence.vision, evidence.intake];
  assert.ok([...boundEvents, ...automaticEvents].every(event => isTimestamp(event.at) &&
    event.at >= trace.report.at && event.at <= evidence.feedback.at) &&
    boundEvents.every(event => hasReference(event.eventId)) &&
    automaticEvents.every(event => !Object.hasOwn(event, "eventId") || hasReference(event.eventId)),
    "事件缺少有效时间或编号，无法在同案时间线回查");
  assert.ok(handlingEvents.every(event => event.simulatedBy === undefined), "办理席事件不得以代演签收");
  assert.ok(receiptVerified.role === "adjuster" && evidence.vision.role === "agent" && evidence.intake.role === "system",
    "到账核验、影像预检或收单的事件来源不匹配");

  const { repairEvidenceId, bill, payment, receipt, handling } = trace;
  assert.ok(hasReference(repairEvidenceId) && hasReference(payment?.payoutId) && hasReference(receipt?.receiptId),
    "缺少维修凭证、模拟付款流水或合成到账回执编号");
  assert.ok(bill?.caseId === caseId && payment.caseId === caseId && receipt.caseId === caseId &&
    handling?.repairCaseId === caseId && handling.settlementCaseId === caseId, "账单、维修、模拟付款或合成到账回执串案");
  assert.ok(hasReference(payment.billVersion) && Number.isFinite(payment.amount) && payment.amount >= 0 &&
    receipt.payoutId === payment.payoutId && receipt.billVersion === payment.billVersion && receipt.amount === payment.amount,
    "合成到账回执与模拟付款流水、账单版本或金额不匹配");
  assert.ok(hasReference(bill.recipientId) && billPublished.eventId === bill.billVersion &&
    payment.billVersion === bill.billVersion && payment.amount === bill.amount &&
    payment.recipientId === bill.recipientId && receipt.recipientId === bill.recipientId,
    "管理席账单事件编号、金额或收款方不匹配");
  assert.equal(repairEvidenceId, handling.repairEvidenceId, "管理席维修凭证与客户提交回执不匹配");
  assert.equal(receipt.receiptId, handling.selectedReceiptId, "管理席到账回执与顾问所选编号不匹配");
  assert.equal(receiptVerified.eventId, handling.receiptRequestId, "管理席到账核验事件与顾问请求编号不匹配");
  assert.deepEqual(bill, handling.bill, "管理席账单与办理端账单不匹配");
  assert.deepEqual(payment, handling.payment, "管理席付款流水与办理端回执不匹配");
  assert.ok(receipt.source === "synthetic_settlement" && isTimestamp(receipt.settledAt) &&
    receipt.settledAt - payout.at >= 4_000,
    "合成到账回执缺少独立结算来源或有效到账时间");
  assert.ok(isOrdered([trace.report.at, evidence.vision.at, evidence.intake.at, approved.at, billPublished.at,
    payout.at, receipt.settledAt, receiptVerified.at, trace.close.at, evidence.feedback.at]) &&
    isOrdered([...evidence.takeover, payout].map(event => event.at)), "单案事件时序与办理流程不符");
  assert.deepEqual(receipt, handling.receipt, "管理席到账回执与办理端回执不匹配");
}

export function verifySingleCaseEvidence(run, { requireTraceable = false } = {}) {
  const { caseId, steps, evidence, reportId } = run;
  assert.ok(hasReference(caseId) && hasReference(reportId), "缺少同案报案回执");
  assert.ok(Array.isArray(steps) && steps.length === expectedSteps.length,
    `须含 ${expectedSteps.length} 个同案步骤`);
  const legacy = steps.every(step => step && !Object.hasOwn(step, "id"));
  let previousMs = 0;
  for (const [index, [id, label]] of expectedSteps.entries()) {
    const observed = steps[index];
    assert.ok(observed?.step === index + 1 && (legacy ? observed.label === label : observed.id === id),
      `第 ${index + 1} 步缺失、重复或顺序错误，应为「${label}」`);
    // 旧产物的首步在提交报案计时前记录为空，复验以零为计时起点。
    const elapsedMs = legacy && index === 0 && observed.elapsedMs === null ? 0 : observed.elapsedMs;
    assert.ok(Number.isSafeInteger(elapsedMs) && elapsedMs >= previousMs, `第 ${index + 1} 步墙钟用时无效`);
    previousMs = elapsedMs;
  }
  assert.equal(run.elapsedMs, previousMs, "总用时须与最后一步一致");
  const route = mountedRuns.get(run.entry);
  assert.ok(route && route.mounts.has(run.mount), "入口和挂载不匹配");
  assert.ok(route.limitMs === null || previousMs <= route.limitMs, "内嵌路线超过 300 秒");
  assert.equal(run.limitMs, route.limitMs, "产物记载的限时与入口不匹配");

  // 步骤记录只证明办理路线。原七项能力仍分别以实际消息、媒体、提案和事件为证。
  assert.ok(hasReference(evidence?.knowledge), "缺少答疑消息回执");
  const photos = [evidence?.photos?.panorama, evidence?.photos?.glare, evidence?.photos?.rephoto];
  assert.ok(photos.every(hasReference) && new Set(photos).size === photos.length, "缺少三份独立上传及补拍媒体回执");
  assert.ok(evidence.vision?.key === "photoCheck" && hasReference(evidence.vision.source), "缺少预检事件和来源");
  assert.ok(evidence.intake?.key === "intakeConfirmed", "缺少四项材料签收事件");
  const referral = evidence.referral;
  assert.ok(
    referral?.source === "staff" && hasReference(referral.proposalId) && hasReference(referral.messageId) &&
      Array.isArray(referral.shopIds) && referral.shopIds.length > 0 && referral.shopIds.every(hasReference),
    "缺少顾问发起的推修提案、消息或候选网点回执",
  );
  assert.deepEqual(eventKeys(evidence.notifications), ["approved", "bill", "payout", "receipt"], "缺少节点通知回执");
  assert.ok(evidence.notifications.slice(0, -1).every(event => event.simulatedBy === "后台模拟"),
    "核准、理算和付款节点须保留后台模拟来源");
  assert.equal(evidence.notifications.at(-1).source, "合成结算模拟器", "缺少独立合成结算来源");
  assert.deepEqual(eventKeys(evidence.takeover), ["human", "humanClaim", "humanReply"], "缺少人工交接回执");
  assert.deepEqual(evidence.takeover.map(event => event.role), ["customer", "adjuster", "adjuster"], "人工交接岗位不匹配");
  assert.ok(evidence.takeover.every(event => event.simulatedBy === undefined), "办理席人工交接不得以后台代演签收");
  assert.ok(evidence.feedback?.key === "good" && evidence.feedback.role === "customer", "缺少客户回访事件");

  const stepsBasis = legacy ? "按原步骤说明复验" : "按步骤标识复验";
  const oldTrace = run.evidenceVersion === 2 && !Object.hasOwn(run.trace ?? {}, "handling");
  if (requireTraceable || (!oldTrace && (Object.hasOwn(run, "evidenceVersion") || Object.hasOwn(run, "trace")))) {
    assert.equal(run.evidenceVersion, 3, "缺少可追溯回执版本或版本无效");
    verifyTrace(run);
    return stepsBasis + "，同案回执可追溯";
  }
  return stepsBasis + "，旧产物缺少完整同案回执";
}

export function verifySingleCaseRuns(runs, { requireTraceable = false, requireMountMatrix = false } = {}) {
  assert.ok(Array.isArray(runs), "须提供同案回执数组");
  if (requireMountMatrix || runs.length !== mountedRuns.size) {
    const expected = [...mountedRuns].flatMap(([entry, route]) =>
      [...route.mounts].map(mount => entry + " " + mount));
    const observed = runs.map(run => run?.entry + " " + run?.mount);
    const missing = expected.filter(route => !observed.includes(route));
    const unexpected = observed.filter((route, index) => !expected.includes(route) || observed.indexOf(route) !== index);
    assert.ok(missing.length === 0 && unexpected.length === 0,
      `须提供四个不同入口和挂载组合的同案回执。缺少：${missing.join("、") || "无"}，重复或未知：${unexpected.join("、") || "无"}`);
  } else {
    assert.deepEqual(runs.map(run => run?.entry), [...mountedRuns.keys()], "须包含独立镜像和路演内嵌两轮回执");
  }
  return runs.map(run => {
    try {
      const basis = verifySingleCaseEvidence(run, { requireTraceable });
      return `${run.entry} · ${run.mount} · ${run.steps.length} 步 · ${basis}`;
    } catch (error) {
      assert.fail(`${run?.entry} · ${run?.mount} · ${error.message.split("\n")[0]}`);
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const requireTraceable = args[0] === "--require-traceable";
    if (requireTraceable) args.shift();
    const requireMountMatrix = args[0] === "--require-mount-matrix";
    if (requireMountMatrix) args.shift();
    const singleRun = args[0] === "--single-run";
    const path = singleRun ? args[1] : args[0];
    assert.ok(path && !(singleRun && requireMountMatrix) && args.length === (singleRun ? 2 : 1),
      "用法：node scripts/audit-v4-single-case-evidence.mjs [--require-traceable] [--single-run | --require-mount-matrix] <file.json>");
    const parsed = JSON.parse(await readFile(path, "utf8"));
    if (singleRun) {
      const runs = Array.isArray(parsed) ? parsed : [parsed];
      assert.equal(runs.length, 1, "单轮模式须恰好包含 1 条同案回执");
      const basis = verifySingleCaseEvidence(runs[0], { requireTraceable });
      console.log(`${runs[0].entry} · ${runs[0].mount} · ${runs[0].steps.length} 步 · ${basis}`);
    } else {
      console.log(verifySingleCaseRuns(parsed, { requireTraceable, requireMountMatrix }).join("\n"));
    }
  } catch (error) {
    const detail = error?.code === "ERR_ASSERTION" ? error.message.split("\n")[0] : "无法读取合成回执";
    console.error("V4 单案回执复验失败。 " + detail);
    process.exitCode = 1;
  }
}
