import { el } from "./client.js";

const formatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const roles = { customer: "客户", adjuster: "顾问", agent: "AI 理赔管家", system: "系统" };
const orderStatus = { completed: "已完成", pending: "待启动", active: "办理中", waiting: "等待确认" };
const intakeMaterialLabels = { panorama: "现场全景", closeup: "清晰受损近照", driverLicense: "驾驶证", vehicleLicense: "行驶证" };
const materialProgressStates = { confirmed: "已核验", submitted: "已提交", rephoto_needed: "待补拍", missing: "待提交" };
const visionResultLabels = { clear: "清晰通过", glare: "存在反光需补拍", manual: "转人工复核" };
const auditRuleLabels = {
  PROPOSAL_EDITED_AND_SENT: "协同提案改写并发送",
  PROPOSAL_APPROVED: "协同提案已采纳发送",
  PROPOSAL_REJECTED: "协同提案已驳回",
  PROPOSAL_CALLBACK_CONFIRMED: "协同提案回调已确认",
  PROPOSAL_OUTBOUND_BLOCKED: "提案外发合规拦截",
  KNOWLEDGE_ANSWER: "受控知识直答核验",
  OB_INTERNAL_RULE_CODE: "禁止泄露内部规则编号",
  OB_FRAUD_ACCUSATION: "禁止输出欺诈定性措辞",
  OB_INTERNAL_PRICING: "禁止泄露内部核价底价",
  OB_INTERNAL_SUPERVISION: "禁止泄露内部督办信息",
  OB_UNAPPROVED_AMOUNT: "未核损金额禁止外发",
  OB_SUBROGATION_DISCOURAGE: "禁止劝退车损代位求偿",
  OB_UNSIGNED_INJURY_FINAL_PAYOUT: "调解未签前禁止宣称最终赔款",
  OB_PROHIBITED_PROMISE: "禁止作出越权赔付承诺",
  OB_UNVERIFIED_RECEIPT: "未收到回执禁止宣称已到账",
  OB_REPAIR_REFERRAL_REQUIRES_APPROVAL: "推修网点须核准后经正式提案发送",
  OB_REPAIR_CHOICE_NOTICE_REQUIRED: "推修须告知客户自主选择修理厂权利",
  OB_EMPTY: "禁止发送空白提案话术",
  OB_INTERNAL_CARD: "内部告警卡禁止外发",
  OB_BLOCKED: "对客出站合规拦截",
};
const auditCategoryLabels = {
  hitl: "人工确认闭环",
  outbound_filter: "出站合规过滤",
  knowledge: "受控知识检索",
};
const auditEffectLabels = {
  edited_and_sent: "改写后发送",
  approved: "已采纳",
  rejected: "已驳回",
  confirmed: "已确认",
  allow: "已放行",
  warn: "提醒关注",
};

function formatAuditRule(item) {
  const code = item?.ruleId;
  if (code && Object.hasOwn(auditRuleLabels, code)) return auditRuleLabels[code];
  return code || item?.reason || "出站门禁拦截";
}

function formatAuditMeta(item) {
  const cat = item?.category && Object.hasOwn(auditCategoryLabels, item.category)
    ? auditCategoryLabels[item.category]
    : item?.category;
  const eff = item?.effect && Object.hasOwn(auditEffectLabels, item.effect)
    ? auditEffectLabels[item.effect]
    : item?.effect;
  return [cat, eff].filter(Boolean).join(" · ") || item?.source || "规则门禁";
}
export const evidenceViews = {
  summary: "案件总览", customer: "客户留痕", staff: "岗位留痕", full: "查看完整证据",
};

export function formatEvidenceTime(at) {
  return Number.isSafeInteger(at) && at >= 0 && at <= 8.64e15 ? formatter.format(at) : "";
}

function row(label, at, source, id) {
  const item = el("li", "claim-evidence-row");
  const time = formatEvidenceTime(at);
  item.append(el("strong", "", label));
  if (time) {
    const clock = el("time", "", time);
    clock.dateTime = new Date(at).toISOString();
    item.append(clock);
  }
  if (source) item.append(el("small", "", source));
  if (id) {
    item.dataset.evidenceId = id;
    item.append(el("small", "claim-evidence-reference", id));
  }
  return item;
}

function card(heading, rows, empty) {
  const section = el("section", "claim-evidence-card");
  section.append(el("h3", "", heading));
  if (!rows.length) {
    section.append(el("p", "claim-empty", empty));
  } else {
    const list = el("ol");
    list.append(...rows);
    section.append(list);
  }
  return section;
}

function eventRows(events, count) {
  return events.slice(-count).reverse().map(event => {
    const item = row(event.label, event.at,
      [roles[event.role], event.simulatedBy ?? event.source, event.round ? "第 " + event.round + " 轮" : null]
        .filter(Boolean).join(" · "), event.eventId ?? event.id);
    if (event.key) item.dataset.event = event.key;
    return item;
  });
}

function promisesCard(promises, asOf, count) {
  return card("顾问反馈承诺", promises.slice(-count).reverse().map(promise => {
    let status = promise.dueAt <= asOf ? "超时未发" : "等待反馈";
    if (Number.isSafeInteger(promise.sentAt)) {
      status = (promise.onTime ?? promise.sentAt <= promise.dueAt) ? "按约发送" : "逾期补发";
    }
    return row(formatEvidenceTime(promise.dueAt) + " 前反馈", promise.sentAt, status,
      promise.receiptId ?? promise.messageId);
  }), "暂无反馈承诺");
}

function customerCard(events, count) {
  return card("客户办理进度", eventRows(events.filter(event => event.role === "customer"), count), "暂无客户办理留痕");
}

function staffCard(events, count) {
  return card("岗位办理证据", eventRows(events.filter(event => event.role !== "customer"), count), "暂无岗位办理留痕");
}

function intakeReceiptCard(receipt) {
  return card("合成收单回执", [
    row("收单清单 " + receipt.version, receipt.at),
    ...receipt.verifiedMaterials.map(kind => row(intakeMaterialLabels[kind], undefined, "已核验")),
  ], "");
}

function singleCaseReceipts(data) {
  const details = data.evidence.singleCase;
  if (!details) return null;
  const rows = [];
  const ic = details.injuryCase;
  if (ic?.dispatch?.dispatchId) {
    rows.push(row("双岗合成派单（现场+人伤）", ic.dispatch.dispatchedAt,
      [ic.dispatch.onsiteSurveyor, ic.dispatch.injurySpecialist].filter(Boolean).join(" + "), ic.dispatch.dispatchId));
  }
  if (ic?.liability?.docId) {
    rows.push(row("合成《事故认定书》", ic.liability.verifiedAt ?? ic.liability.submittedAt,
      ic.liability.determination ?? "已提交待核验", ic.liability.docId));
  }
  if (ic?.subrogation?.subrogationId) {
    rows.push(row("车损 70% 代位求偿回执", ic.subrogation.confirmedAt,
      `本车车损对方主责先行 ¥${ic.subrogation.advanceAmount}`, ic.subrogation.subrogationId));
  }
  if (ic?.custody?.custodyId) {
    rows.push(row("人伤无忧托管合成授权", ic.custody.confirmedAt, "全程合成不承诺真实垫付", ic.custody.custodyId));
  }
  if (ic?.hospitalVisit?.visitId) {
    rows.push(row("模拟医院探视回执", ic.hospitalVisit.recordedAt,
      [ic.hospitalVisit.hospitalName, ic.hospitalVisit.injuryStatus].filter(Boolean).join(" · "), ic.hospitalVisit.visitId));
  }
  if (ic?.medicalBills?.bundleId) {
    rows.push(row("合成医疗票据组", ic.medicalBills.verifiedAt ?? ic.medicalBills.submittedAt,
      ic.medicalBills.verifiedAt ? "已核验" : "待核验", ic.medicalBills.bundleId));
  }
  if (ic?.expenseBroadcast?.broadcastId) {
    rows.push(row("阶段费用透明播报（含车损 R4）", ic.expenseBroadcast.broadcastAt,
      `人伤核验 ¥${ic.expenseBroadcast.injuryMedicalApproved + ic.expenseBroadcast.injuryOtherApproved} · 车损 R4 ¥${ic.expenseBroadcast.propertyApproved}`,
      ic.expenseBroadcast.broadcastId));
  }
  if (ic?.mediation?.agreementId) {
    rows.push(row("合成三方诉前调解协议", ic.mediation.signedAt,
      `人伤直赔 ¥${ic.mediation.injuryPayable} · 车损 ¥${ic.mediation.propertyPayable}`, ic.mediation.agreementId));
  }
  if (details.referral) rows.push(row("合作网点推荐", undefined, "理赔管家已发送", details.referral.messageId));
  if (details.repairEvidenceId) rows.push(row("合成维修凭证", undefined, "", details.repairEvidenceId));
  if (details.payment) rows.push(row("模拟付款流水", undefined, "", details.payment.payoutId));
  if (details.receipt) {
    const { receiptId, settledAt, source } = details.receipt;
    rows.push(row("匹配的合成到账回执", settledAt,
      source === "synthetic_settlement" ? "合成结算模拟器" : "历史合成回执", receiptId));
  }
  if (details.injuryExposure?.directPayoutReceipt) {
    const direct = details.injuryExposure.directPayoutReceipt;
    rows.push(row("第三者人伤合成直赔回执", direct.settledAt,
      `直赔 ${direct.recipientId} · ¥${direct.amount.toLocaleString("zh-CN")}（不打入被保险人账户）`, direct.receiptId));
  }
  return rows.length ? card("同案关键回执", rows, "") : null;
}

function dualExposureCard(data) {
  const details = data.evidence?.singleCase;
  if (!details?.injuryCase && !details?.injuryExposure && !details?.propertyExposure) return null;
  const rows = [
    row("分流与演练声明", undefined, "分流沿用单一总估损口径，见 ADR 0005 · 全程合成演练"),
  ];
  const ie = details.injuryExposure;
  const pe = details.propertyExposure;
  if (ie) {
    rows.push(row(
      `人伤线（第三者 · 禁止代位）¥${ie.totalPayable.toLocaleString("zh-CN")}`,
      ie.directPayoutReceipt?.settledAt,
      `交强险医疗 ¥${ie.compulsoryMedicalPaid} + 三者险超额 30% ¥${ie.commercialThirdPartyMedicalPaid} + 交强险伤残 ¥${ie.compulsoryDisabilityPaid} → 直赔 ${ie.recipientId}`,
      ie.directPayoutReceipt?.receiptId ?? ie.mediationAgreementId,
    ));
  }
  if (pe) {
    rows.push(row(
      `车损线（本车 · 适用代位）¥${pe.totalPayable.toLocaleString("zh-CN")}`,
      pe.r4ApprovedAt,
      `本方 30% 车损 ¥${pe.ownShareAmount} + 对方 70% 代位先行 ¥${pe.subrogationAdvanceAmount} → 赔付 ${pe.recipientId}`,
      pe.subrogationRef,
    ));
  }
  return card("双 Exposure 分账明细（合成演练）", rows, "");
}

function highestFuseLevel(workOrders = []) {
  const rank = { L3: 3, L2: 2, L1: 1 };
  let top = 0;
  let label = "正常";
  for (const item of workOrders) {
    const score = rank[item?.level] ?? 0;
    if (score > top) {
      top = score;
      label = item.level;
    }
  }
  return { level: label, score: top };
}

function materialProgressCard(data) {
  const progress = data.mirror?.customerPane?.progress ?? data.mirror?.staffPane?.progress;
  if (!progress) return null;
  const rows = [
    row(
      "收单核验",
      data.mirror?.intakeConfirmedAt ?? undefined,
      progress.intakeConfirmed ? "收单已确认" : "待确认收单",
    ),
    ...Object.entries(intakeMaterialLabels).map(([key, label]) => {
      const item = progress[key];
      return row(
        label,
        item?.confirmedAt ?? undefined,
        materialProgressStates[item?.status] ?? "待提交",
      );
    }),
  ];
  return card("材料与双证核验进度", rows, "");
}

function pendingProposalsCard(data) {
  const proposals = data.mirror?.staffPane?.proposals;
  if (!Array.isArray(proposals)) return null;
  const rows = proposals
    .filter(item => item && item.intentSummary)
    .slice(0, 3)
    .map(item => {
      const count = Array.isArray(item.evidence) ? item.evidence.length : 0;
      return row(item.intentSummary, item.createdAt, `依据 ${count} 条`);
    });
  return card("待办协同提案摘要", rows, "暂无待办协同提案");
}

let activeSimClock = null;

export function formatSimFuseState(detail) {
  const hours = Math.max(0, Math.min(30, Number(detail?.hours) || 0));
  const simulated = Boolean(detail?.simulated) && hours > 0;
  if (!simulated) return { simulated: false, hours: 0, fuseLevel: "none", fuseLabel: "正常时效" };
  const rawLevel = String(detail?.fuseLevel ?? "");
  const fuseLevel = ["L1", "L2", "L3"].includes(rawLevel)
    ? rawLevel
    : hours > 24
      ? "L3"
      : hours >= 18
        ? "L2"
        : hours >= 3
          ? "L1"
          : "none";
  const defaultLabel = { none: "正常时效", L1: "一级预警（3h）", L2: "二级升级（18h）", L3: "三级熔断（>24h）" }[fuseLevel];
  const fuseLabel = typeof detail?.fuseLabel === "string" && detail.fuseLabel.trim() ? detail.fuseLabel.trim() : defaultLabel;
  const text = fuseLevel === "none" ? `[模拟] +${hours}h 正常` : `[模拟] ${fuseLevel}`;
  const modifier = fuseLevel === "L3"
    ? " is-danger is-fuse-l3"
    : fuseLevel === "L2"
      ? " is-danger"
      : fuseLevel === "L1"
        ? " is-warn"
        : " is-sim-normal";
  return {
    simulated: true,
    hours,
    fuseLevel,
    fuseLabel,
    text,
    className: "claim-insight-pill" + modifier,
    title: `模拟推进 +${hours}h · ${fuseLabel}（纯前端演示，不写库）`,
  };
}

function applyFusePillState(pill, state) {
  if (!pill) return;
  if (!("realText" in pill.dataset)) {
    pill.dataset.realText = pill.textContent ?? "";
  }
  if (!("realClass" in pill.dataset)) {
    pill.dataset.realClass = pill.className ?? "claim-insight-pill";
  }
  if (state?.simulated) {
    pill.textContent = state.text;
    pill.className = state.className;
    pill.dataset.simActive = "true";
    pill.setAttribute("title", state.title);
  } else {
    pill.textContent = pill.dataset.realText;
    pill.className = pill.dataset.realClass;
    delete pill.dataset.simActive;
    if (typeof pill.removeAttribute === "function") pill.removeAttribute("title");
  }
}

export function applySimClockToRoot(root, detail) {
  const state = formatSimFuseState(detail);
  activeSimClock = state.simulated ? state : null;
  if (!root || typeof root.querySelectorAll !== "function") return state;
  for (const pill of root.querySelectorAll("[data-fuse-pill]")) {
    applyFusePillState(pill, state);
  }
  return state;
}

if (typeof window !== "undefined" && typeof document !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("claimagent:sim-clock", event => {
    applySimClockToRoot(document, event?.detail);
  });
}

function insightsCard(data, compact = true) {
  const insights = data.insights;
  if (!insights) return null;
  const stats = insights.proposalStats;
  const rate = stats && Number.isFinite(stats.adoptionRate)
    ? (stats.adoptionRate * 100).toFixed(0) + "%"
    : "暂无样本";
  const intercepts = Array.isArray(insights.auditIntercepts) ? insights.auditIntercepts : [];
  const fuse = highestFuseLevel(data.evidence?.workOrders ?? []);
  const qualityReview = insights.qualityReview;
  const highRisk = qualityReview?.highRiskCount ?? 0;

  const section = el("section", "claim-evidence-card claim-ai-insights");
  section.dataset.aiInsights = "";
  section.append(el("h3", "", "AI 决策透视（只读）"));

  const pills = el("div", "claim-insight-pills");
  const clockPill = el("span", "claim-insight-pill");
  const clockVal = el("span", "", "安安待命");
  clockVal.dataset.ananClock = "";
  clockPill.append(clockVal);
  const adoptPill = el("span", "claim-insight-pill", `提案采纳 ${rate}`);
  const guardPill = el("span", "claim-insight-pill" + (intercepts.length ? " is-warn" : ""), `门禁拦截 ${intercepts.length} 次`);
  const realFuseClass = "claim-insight-pill" + (fuse.score >= 2 ? " is-danger" : fuse.score === 1 ? " is-warn" : "");
  const realFuseText = `熔断 ${fuse.level}`;
  const fusePill = el("span", realFuseClass, realFuseText);
  fusePill.dataset.fusePill = "";
  fusePill.dataset.realText = realFuseText;
  fusePill.dataset.realClass = realFuseClass;
  if (activeSimClock?.simulated) applyFusePillState(fusePill, activeSimClock);
  pills.append(clockPill, adoptPill, guardPill, fusePill);
  section.append(pills);

  const lines = [];
  if (stats) {
    lines.push(row(
      `提案总计 ${stats.total} · 待批 ${stats.pending} · 已采纳 ${stats.approved} · 改写 ${stats.editedAndSent} · 驳回 ${stats.rejected}`,
      undefined,
      highRisk > 0 ? `质检高风险 ${highRisk} 项` : "质检无高风险",
    ));
  }
  if (qualityReview) {
    const checked = Number.isFinite(qualityReview.checkedMessages) ? qualityReview.checkedMessages : 0;
    const warnCount = Number.isFinite(qualityReview.warnCount) ? qualityReview.warnCount : 0;
    const qrHighRisk = Number.isFinite(qualityReview.highRiskCount) ? qualityReview.highRiskCount : 0;
    lines.push(row(
      `实时质检 · 已检 ${checked} 条`,
      undefined,
      `高风险 ${qrHighRisk} 项 · 提醒 ${warnCount} 项`,
    ));
    if (!compact && Array.isArray(qualityReview.findings) && qualityReview.findings.length) {
      for (const finding of qualityReview.findings.slice(0, 5)) {
        lines.push(row(
          finding.label || finding.checkId || "质检发现",
          undefined,
          [finding.status, finding.suggestion].filter(Boolean).join(" · "),
          finding.messageId,
        ));
      }
    }
  }
  if (insights.visionMeta) {
    const vm = insights.visionMeta;
    const resultText = vm.result
      ? (visionResultLabels[vm.result] ? `${visionResultLabels[vm.result]}（${vm.result}）` : String(vm.result))
      : "";
    const sourceText = vm.source || vm.model || "预检模型";
    const metaText = [
      sourceText,
      Number.isFinite(vm.elapsedMs) ? `${vm.elapsedMs} ms` : (vm.status || ""),
    ].filter(Boolean).join(" · ");
    lines.push(row(
      resultText ? `视觉预检 · ${resultText}` : `视觉预检 · ${sourceText}`,
      undefined,
      metaText,
    ));
  }
  if (intercepts.length) {
    const recentIntercepts = [...intercepts]
      .sort((a, b) => ((b?.createdAt ?? b?.at ?? 0) - (a?.createdAt ?? a?.at ?? 0)))
      .slice(0, compact ? 2 : 5);
    for (const item of recentIntercepts) {
      lines.push(row(
        formatAuditRule(item),
        item.createdAt ?? item.at,
        formatAuditMeta(item),
      ));
    }
  }
  if (lines.length) {
    const list = el("ol");
    list.append(...lines);
    section.append(list);
  }
  return section;
}

export function evidenceSummary(data) {
  const { pack, title, caseId, stageLabel, evidence, asOf } = data;
  const box = el("div", "claim-caseboard");
  const head = el("header", "claim-case-head");
  head.append(el("small", "", [caseId, pack + " 组合成演练"].filter(Boolean).join(" · ")),
    el("h2", "", stageLabel ?? evidence.events.at(-1)?.label ?? "等待办理记录"));
  if (title) head.append(el("p", "", title));
  box.append(head);
  const insights = insightsCard(data, true);
  if (insights) box.append(insights);
  const materialProgress = materialProgressCard(data);
  if (materialProgress) box.append(materialProgress);
  const pendingProposals = pendingProposalsCard(data);
  if (pendingProposals) box.append(pendingProposals);
  const dualExposure = dualExposureCard(data);
  if (dualExposure) box.append(dualExposure);
  const receipts = singleCaseReceipts(data);
  if (receipts) box.append(receipts);
  box.append(promisesCard(evidence.promises, asOf, 1),
    customerCard(evidence.events, 2), staffCard(evidence.events, 2));
  return box;
}

export function evidenceDetails(data, view) {
  const box = el("div", "claim-caseboard");
  const { evidence, asOf } = data;
  if (view === "customer") {
    box.append(customerCard(evidence.events, Infinity));
  } else if (view === "staff") {
    box.append(staffCard(evidence.events, Infinity));
  } else if (view === "full") {
    if (data.caseId) box.append(el("p", "claim-evidence-reference", "合成案件 " + data.caseId));
    const insights = insightsCard(data, false);
    if (insights) box.append(insights);
    if (evidence.intakeReceipt) box.append(intakeReceiptCard(evidence.intakeReceipt));
    const dualExposure = dualExposureCard(data);
    if (dualExposure) box.append(dualExposure);
    const receipts = singleCaseReceipts(data);
    if (receipts) box.append(receipts);
    box.append(promisesCard(evidence.promises, asOf, Infinity),
      card("同案办理时间线", eventRows(evidence.events, Infinity), "暂无办理记录"),
      card("工单与责任岗位", evidence.workOrders.map(item => row(
        item.title, item.completedAt ?? item.startedAt,
        [item.stage, item.owner, orderStatus[item.status], item.waiting].filter(Boolean).join(" · "),
        item.receiptId)), "暂无办理工单"));
  } else {
    return evidenceSummary(data);
  }
  return box;
}

export function evidenceButtons(container, onClick) {
  for (const [view, label] of Object.entries(evidenceViews)) {
    const button = el("button", "", label);
    button.type = "button";
    button.dataset.evidenceView = view;
    button.addEventListener("click", () => onClick(view, button));
    container.append(button);
  }
}
