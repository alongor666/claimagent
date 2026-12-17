import { el } from "./client.js";
import { improvementPanel } from "./manager-improvements.js";

const byId = id => document.getElementById(id);
const setText = (id, value) => { byId(id).textContent = value; };
const formatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium",
});
const time = millis => formatter.format(millis);
const seconds = millis => Math.max(0, Math.floor(millis / 1000));
const metric = ({ passed, eligible }) => eligible ? passed + " / " + eligible : "暂无样本";
const experienceRate = ({ numerator, denominator }) => denominator ? `${numerator} / ${denominator}` : "暂无分母";
const evidenceLabel = ({ id, at }) => `${id.slice(0, 16)} · ${time(at)}.${String(at % 1000).padStart(3, "0")}`;
const roleLabel = { customer: "客户", adjuster: "顾问", agent: "理赔数字客服", system: "系统" };
const workLabel = { completed: "已有完成证据", pending: "待启动", active: "办理中", waiting: "等待确认" };
const followupLabel = { closed: "已解决", supervisor: "已由主管回应，待确认", escalated: "已移交主管", open: "待跟进" };
const intervalMs = 5000;
const dimensions = ["被关心", "有掌控感", "快速", "便捷"];
let snapshot;
let selected;
let timer;
let pending;
const renderImprovement = improvementPanel(byId("improvement-panel"), () => { clearTimeout(timer); refresh(); });

function state(label) {
  if (byId("live-status").textContent !== label) setText("live-status", label);
}

function clearSnapshot(label) {
  snapshot = undefined;
  selected = undefined;
  state(label);
  byId("live").hidden = true;
  byId("observed").removeAttribute("datetime");
  setText("observed", "");
  setText("feedback-summary", "");
  setText("waiting-basis", "");
  setText("receipt-basis", "");
  setText("customer-needs-basis", "");
  renderImprovement();
  for (const id of ["groups", "detail", "queue", "measures", "ratings", "needs", "customer-needs-rates"]) byId(id).replaceChildren();
}

function selectGroup(id, reveal = false) {
  selected = id;
  renderSelected();
  if (reveal) byId("flow-title").scrollIntoView({ block: "start" });
}

function renderSelected() {
  const item = snapshot.cases.find(row => row.id === selected);
  for (const button of byId("groups").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button.dataset.group === selected));
  }
  renderImprovement(selected, snapshot.improvements);
  if (!item) {
    byId("detail").replaceChildren(el("p", "", "当前没有启用的演练群。"));
    return;
  }
  const status = item.requestedAt === null ? "尚无接管请求"
    : item.firstReplyAt !== null ? "已有效回应，耗时 " + seconds(item.firstReplyAt - item.requestedAt) + " 秒"
      : (item.claimedAt === null ? "待认领" : "已认领，待明确安排") + " · 等待 " +
        seconds(snapshot.asOf - item.requestedAt) + " 秒";
  const detail = byId("detail");
  const focused = detail.contains(document.activeElement) ? document.activeElement.closest("details")?.dataset.section : undefined;
  const open = new Set([...detail.querySelectorAll("details[open]")].map(part => part.dataset.section));
  const subsection = (id, title, rows, empty) => {
    const disclosure = el("details");
    disclosure.dataset.section = id;
    disclosure.open = open.has(id);
    disclosure.append(el("summary", "", title));
    const list = el("ol");
    list.append(...rows.map(text => el("li", "", text)));
    disclosure.append(rows.length ? list : el("p", "", empty));
    return disclosure;
  };
  const escalations = item.escalation.map(row => row.seconds + " 秒 · 到期 " + time(row.dueAt) +
    (row.sentAt === null ? " · 尚无发送记录" : " · 已提醒模拟岗位 " + time(row.sentAt) + (row.onTime ? "" : " · 迟发")));
  const promises = item.promises.map(row => "约在 " + time(row.dueAt) + " 前反馈 · " + (
    row.sentAt !== null ? (row.onTime ? "按约发送 " : "逾期补发 ") + time(row.sentAt)
      : row.eligible ? "超时未发" : "等待反馈"
  ));
  const steps = item.workOrders.map(row => row.stage + " · " + row.title + " · " + row.owner + " · " +
    workLabel[row.status] + (row.waiting ? " · " + row.waiting : "") +
    (row.level !== "none" ? " · 工单演练升级 " + row.level : "") +
    (row.completedAt !== null ? " · " + time(row.completedAt) : ""));
  const timeline = item.events.map(event => time(event.at) + " · " + (roleLabel[event.role] ?? "系统") + " · " +
    (event.round ? "第 " + event.round + " 轮 · " : "") + event.label + (event.simulatedBy ? "（" + event.simulatedBy + "）" : ""));
  const experience = snapshot.experience?.cases.find(row => row.id === item.id);
  const extra = experience ? [
    subsection("customer-needs", "客户需求证据", experience.needs.map(need => `${need.label} · 追问 ${need.followUps} 次 · ` +
      need.evidence.map(evidenceLabel).join("；")), experience.observed ? "暂无可展示的分类需求。" : "暂无客户观察证据。"),
    subsection("customer-receipts", "客户前台回执", [
      ...experience.feedback.map(({ sent, read }) => `已发送 ${evidenceLabel(sent)} · ${read ? "已读 " + evidenceLabel(read) : "暂无逐条已读回执"}`),
      ...experience.invitations.map(({ eligible, delivered }) => `邀评资格 ${evidenceLabel(eligible)} · ${delivered ? "已触达 " + evidenceLabel(delivered) : "暂无触达回执"}`),
      ...(experience.rating ? [`${({ invited: "邀评后评分", independent: "自主评分", unverified: "评分关联待取证" })[experience.rating.linkage]} · ${evidenceLabel(experience.rating)}`] : []),
    ], "暂无反馈、邀评或评分回执。"),
  ] : [];
  detail.replaceChildren(
    el("h3", "", item.id + " 群 · " + item.title), el("p", "", status),
    el("p", "", "及时回应 · " + (item.requestedAt === null ? "尚无请求" : item.simulated ? "含代演，单列" :
      !item.response.eligible ? "尚未纳入分母" : item.response.passed ? "已达标" : "超出 60 秒")),
    el("p", "", "回访 · " + (followupLabel[item.feedback] ?? "暂无状态") + (item.ratings ?
      " · " + dimensions.map((label, index) => label + " " + item.ratings[index] + " 分").join(" · ") : " · 未评价")),
    subsection("escalations", "交接升级", escalations, "尚无到期升级。"),
    subsection("promises", "反馈承诺", promises, "暂无反馈承诺。"),
    subsection("steps", "工单与责任岗", steps, "暂无已启动工单。"),
    subsection("timeline", "事件时间线", timeline, "暂无办理记录。"),
    ...extra,
  );
  if (focused) [...detail.querySelectorAll("details")].find(part => part.dataset.section === focused)
    ?.querySelector("summary")?.focus({ preventScroll: true });
}

function render(response) {
  const lastFocused = document.activeElement?.dataset.focusKey;
  snapshot = response;
  const { asOf, cases, totals } = response;
  setText("observed", "服务端观察至 " + time(asOf) + "（北京时间） · " + cases.length + " 个合成演练群");
  byId("observed").dateTime = new Date(asOf).toISOString();
  const measures = [
    ["60 秒内有效回应", metric(totals.response)],
    ["按约发送反馈", metric(totals.promise)],
    ["按时发送到期升级", metric(totals.escalation)],
  ];
  if (response.experience) {
    const evidence = response.experience.totals;
    measures.push(["客户观察覆盖", experienceRate(evidence.observationCoverage)],
      ["客户逐条已读", experienceRate(evidence.feedbackRead)],
      ["邀评触达", experienceRate(evidence.invitationDelivery)],
      ["邀评后评分", experienceRate(evidence.invitedRating)]);
  }
  byId("measures").replaceChildren(...measures.map(([name, value]) => {
    const card = el("article");
    card.append(el("span", "", name), el("strong", "", value));
    return card;
  }));

  const waiting = cases.filter(item => item.requestedAt !== null && !item.simulated && !item.response.eligible).length;
  const simulated = cases.filter(item => item.requestedAt !== null && item.simulated).length;
  const future = cases.reduce((count, item) => count + item.promises.filter(promise => !promise.eligible).length, 0);
  setText("waiting-basis", "未满 60 秒且未回应 " + waiting + " 群 · 代演接管 " + simulated +
    " 群 · 未到期且未发送的承诺 " + future + " 项");

  const makeLink = (item, text, context) => {
    const button = el("button", "", text);
    button.type = "button";
    button.dataset.focusKey = context + ":" + item.id;
    button.onclick = () => selectGroup(item.id, true);
    return button;
  };
  const queue = cases.flatMap(item => {
    const notes = [];
    if (item.requestedAt !== null && item.firstReplyAt === null) {
      notes.push((item.claimedAt === null ? "待认领" : "待回应") + " · " + seconds(asOf - item.requestedAt) + " 秒");
    }
    if (item.promises.some(row => row.eligible && row.sentAt === null)) notes.push("反馈逾期");
    if (item.feedback && item.feedback !== "closed") notes.push("回访待处理");
    return notes.length ? [makeLink(item, item.id + " 群 · " + notes.join(" · "), "queue")] : [];
  });
  byId("queue").replaceChildren(...(queue.length ? queue : [el("p", "", "当前无待跟进事项。")]));
  setText("feedback-summary", totals.ratings + " 份有效评分 · " + cases.filter(item => item.ratings === null).length + " 群未评价");
  if (response.experience) byId("feedback-summary").append(" · 自主评分 " + response.experience.totals.independentRatings + " 份");
  setText("receipt-basis", response.experience ? "前台展示回执分别统计。早于采集的记录保留待取证。" : "评分以自愿提交的有效样本计算。逐条回执未启用。");
  const scored = cases.filter(item => item.ratings !== null);
  byId("ratings").replaceChildren(...dimensions.flatMap((label, index) => [
    el("dt", "", label),
    el("dd", "", scored.length ? (scored.reduce((sum, item) => sum + item.ratings[index], 0) / scored.length).toFixed(1) + " / 5" : "暂无评分"),
  ]));
  byId("needs").replaceChildren(...response.needs.map(({ label, groups }) => {
    const open = groups.filter(group => !group.resolved);
    const row = el("li", "", label + " · " + groups.length + " 群 · 待解决 " + open.length + " 群");
    for (const group of open) row.append(" ", makeLink(group, group.id + " 群" + (group.simulated ? " · 代演" : ""), label));
    return row;
  }));
  setText("customer-needs-basis", response.experience ? "自由提问按有观察证据的案件去重，逐案查看追问。逐需求办结与重开待关联。" : "客户自由提问的派生统计未启用。");
  byId("customer-needs-rates").replaceChildren(...(response.experience?.totals.needs ?? []).map(item =>
    el("li", "", `${item.label} · ${experienceRate(item)}`)));
  if (!cases.some(item => item.id === selected)) selected = cases[0]?.id;
  const ids = [...byId("groups").children].map(button => button.dataset.group);
  if (ids.join(",") !== cases.map(item => item.id).join(",")) {
    byId("groups").replaceChildren(...cases.map(item => {
      const button = makeLink(item, item.id + " 群", "group");
      button.dataset.group = item.id;
      return button;
    }));
  }
  renderSelected();
  byId("live").hidden = false;
  if (lastFocused && document.activeElement === document.body) {
    const nextFocus = [...byId("live").querySelectorAll("button")].find(button => button.dataset.focusKey === lastFocused)
      ?? [...byId("groups").children].find(button => button.dataset.group === selected);
    nextFocus?.focus({ preventScroll: true });
  }
  state(cases.length ? "实时更新中 · 每 5 秒读取" : "当前批次没有启用的演练群");
}

function stop() {
  clearTimeout(timer);
  pending?.abort();
  pending = undefined;
  clearSnapshot("已暂停读取，回到本页后重新核验。");
}

async function refresh() {
  if (document.hidden || pending) return;
  const started = performance.now();
  const request = new AbortController();
  pending = request;
  const timeout = setTimeout(() => request.abort(), 4000);
  try {
    const response = await fetch("api/v3/quality?view=manager", {
      cache: "no-store", credentials: "same-origin", redirect: "manual", signal: request.signal,
    });
    if (pending !== request || document.hidden) return;
    if (response.status === 401 || response.type === "opaqueredirect") {
      clearSnapshot("登录已失效。请重新登录平台后查看。");
    } else if (response.status === 403) {
      clearSnapshot("当前会话无法查看实时管理数据。");
    } else if (!response.ok) {
      clearSnapshot("数据暂不可用，实时记录已清除。");
    } else {
      const result = await response.json();
      if (pending === request && !document.hidden) render(result);
    }
  } catch {
    if (pending === request && !document.hidden) clearSnapshot("实时数据读取中断，正在重试。");
  } finally {
    clearTimeout(timeout);
    if (pending === request) {
      pending = undefined;
      if (!document.hidden) timer = setTimeout(refresh, Math.max(0, intervalMs - (performance.now() - started)));
    }
  }
}

document.addEventListener("visibilitychange", () => document.hidden ? stop() : refresh());
window.addEventListener("pagehide", stop);
window.addEventListener("pageshow", event => { if (event.persisted) refresh(); });
refresh();
