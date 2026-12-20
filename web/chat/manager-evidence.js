import { el } from "./client.js";

const formatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const roles = { customer: "客户", adjuster: "顾问", agent: "AI 理赔管家", system: "系统" };
const orderStatus = { completed: "已完成", pending: "待启动", active: "办理中", waiting: "等待确认" };
const intakeMaterialLabels = { panorama: "现场全景", closeup: "清晰受损近照", driverLicense: "驾驶证", vehicleLicense: "行驶证" };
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
  if (details.referral) rows.push(row("合作网点推荐", undefined, "理赔管家已发送", details.referral.messageId));
  if (details.repairEvidenceId) rows.push(row("合成维修凭证", undefined, "", details.repairEvidenceId));
  if (details.payment) rows.push(row("模拟付款流水", undefined, "", details.payment.payoutId));
  if (details.receipt) {
    const { receiptId, settledAt, source } = details.receipt;
    rows.push(row("匹配的合成到账回执", settledAt,
      source === "synthetic_settlement" ? "合成结算模拟器" : "历史合成回执", receiptId));
  }
  return rows.length ? card("同案关键回执", rows, "") : null;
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

function insightsCard(data, compact = true) {
  const insights = data.insights;
  if (!insights) return null;
  const stats = insights.proposalStats;
  const rate = stats && Number.isFinite(stats.adoptionRate)
    ? (stats.adoptionRate * 100).toFixed(0) + "%"
    : "暂无样本";
  const intercepts = Array.isArray(insights.auditIntercepts) ? insights.auditIntercepts : [];
  const fuse = highestFuseLevel(data.evidence?.workOrders ?? []);
  const highRisk = insights.qualityReview?.highRiskCount ?? 0;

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
  const fusePill = el("span", "claim-insight-pill" + (fuse.score >= 2 ? " is-danger" : fuse.score === 1 ? " is-warn" : ""), `熔断 ${fuse.level}`);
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
  if (insights.visionMeta) {
    const vm = insights.visionMeta;
    lines.push(row(
      `视觉预检 · ${vm.model || vm.source || "预检模型"}`,
      undefined,
      Number.isFinite(vm.elapsedMs) ? `${vm.elapsedMs} ms` : (vm.status || ""),
    ));
  }
  if (!compact && intercepts.length) {
    for (const item of intercepts.slice(-5).reverse()) {
      lines.push(row(
        item.ruleId || item.reason || "出站门禁拦截",
        item.at,
        item.source || "规则门禁",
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
