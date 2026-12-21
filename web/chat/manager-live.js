import { el } from "./client.js";
import { cases as replayCases, demandSummary as replayDemandSummary, measure as replayMeasure, measures as replayMeasures } from "./manager-data.js";
import { improvementPanel } from "./manager-improvements.js";
import { mountDirectorConsole } from "./core/director-console.js";
import { createSeatIdentity } from "./core/seat-identity.js";
import { renderRuleLab } from "./rule-lab.js";

const byId = id => document.getElementById(id);
const viewer = createSeatIdentity(byId("seat-identity"));
const setText = (id, value) => { byId(id).textContent = value; };
const formatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai", dateStyle: "short", timeStyle: "medium",
});
const time = millis => formatter.format(millis);
const seconds = millis => Math.max(0, Math.floor(millis / 1000));
const metric = ({ passed, eligible }) => eligible ? passed + " / " + eligible : "暂无样本";
const experienceRate = ({ numerator, denominator }) => denominator ? `${numerator} / ${denominator}` : "暂无分母";
const evidenceLabel = ({ id, at }) => `${id.slice(0, 16)} · ${time(at)}.${String(at % 1000).padStart(3, "0")}`;
const roleLabel = { customer: "客户", adjuster: "专属理赔管家", agent: "安安（AI 理赔管家）", system: "系统" };
const workLabel = { completed: "已有完成证据", pending: "待启动", active: "办理中", waiting: "等待确认" };
const followupLabel = { closed: "已解决", supervisor: "已由主管回应，待确认", escalated: "已移交主管", open: "待跟进" };
const intervalMs = 5000;
const dimensions = ["关怀", "掌控感", "速度", "便捷"];
let snapshot;
let lastAsOf = 0;
let lastBatchToken;
let selected;
let timer;
let expiry;
let pending;
let authStopped = false;
let activeManagerTab = "live";
let scriptPanelVisible = false;
const renderImprovement = improvementPanel(byId("improvement-panel"), () => { clearTimeout(timer); refresh(); });

function state(label) {
  if (byId("live-status").textContent !== label) setText("live-status", label);
}

function clearSnapshot(label) {
  viewer.clear();
  clearTimeout(expiry);
  snapshot = undefined;
  lastAsOf = 0;
  lastBatchToken = undefined;
  selected = undefined;
  state(label);
  byId("live").hidden = true;
  byId("manager-shortcuts").hidden = true;
  byId("observed").removeAttribute("datetime");
  setText("observed", "");
  setText("feedback-summary", "");
  setText("waiting-basis", "");
  setText("receipt-basis", "");
  setText("customer-needs-basis", "");
  renderImprovement();
  const reopenHost = byId("pack-reopen-host");
  if (reopenHost) {
    reopenHost.hidden = true;
    reopenHost.replaceChildren();
    delete reopenHost.dataset.key;
  }
  for (const id of ["groups", "detail", "queue", "measures", "ratings", "needs", "customer-needs-rates"]) byId(id).replaceChildren();
  const recapBody = byId("recap-tab-body");
  if (recapBody) recapBody.replaceChildren();
  const recapStatus = byId("recap-tab-status");
  if (recapStatus) recapStatus.textContent = "已暂停读取，回到本页后重新核验。";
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
  const needStatus = { open: "未办结", resolved: "已办结" };
  const needEvidenceKind = { observation: "观察", resolved: "办结凭证", reopened: "重开凭证" };
  const needRows = experience ? experience.needs.map(need => {
    const episodes = (need.episodes ?? []).map((episode, index) => {
      const proofs = episode.evidence.map(entry =>
        `${needEvidenceKind[entry.kind] ?? "证据"} ${evidenceLabel(entry)}`).join("，");
      return `第 ${index + 1} 条（${needStatus[episode.status] ?? "未办结"} · 追问 ${episode.followUps} 次 · 重开 ${episode.reopens} 次）：${proofs}`;
    }).join("；");
    const summary = `${need.label} · 诉求 ${need.demands ?? 1} 条 · 已办结 ${need.resolved ?? 0} · 未办结 ${need.open ?? 0} · 追问 ${need.followUps} 次 · 重开 ${need.reopens ?? 0} 次`;
    return episodes ? `${summary} · ${episodes}` : `${summary} · ${need.evidence.map(evidenceLabel).join("；")}`;
  }) : [];
  const extra = experience ? [
    subsection("customer-needs", "客户需求证据", needRows, experience.observed ? "暂无可展示的分类需求。" : "暂无客户观察证据。"),
    subsection("customer-receipts", "客户前台回执", [
      ...experience.feedback.map(({ sent, read }) => `已发送 ${evidenceLabel(sent)} · ${read ? "已读 " + evidenceLabel(read) : "暂无逐条已读回执"}`),
      ...experience.invitations.map(({ eligible, delivered }) => `邀评资格 ${evidenceLabel(eligible)} · ${delivered ? "已触达 " + evidenceLabel(delivered) : "暂无触达回执"}`),
      ...(experience.rating ? [`${({ invited: "邀评后评分", independent: "自主评分", unverified: "评分关联待取证" })[experience.rating.linkage]} · ${evidenceLabel(experience.rating)}`] : []),
    ], "暂无反馈、邀评或评分回执。"),
  ] : [];
  let reopenHost = byId("pack-reopen-host");
  if (!reopenHost) {
    reopenHost = el("div");
    reopenHost.id = "pack-reopen-host";
    detail.after(reopenHost);
  }
  const reopenKey = snapshot.packReopenEnabled === true ? item.id : "";
  if (reopenHost.dataset.key !== reopenKey) {
    reopenHost.dataset.key = reopenKey;
    reopenHost.replaceChildren();
    reopenHost.hidden = !reopenKey;
    if (reopenKey) {
      const disclosure = el("details");
      disclosure.dataset.section = "pack-reopen";
      disclosure.append(el("summary", "", "归档并重开本组（演练专用）"));
      const tip = el("p", "", "将当前 " + item.id + " 群归档（历史消息、媒体与审计保留），并同组新开一间待首拍房间。不影响其他群组。");
      const form = el("form");
      const input = el("input");
      input.type = "text";
      input.placeholder = "请输入群号 " + item.id + " 以确认";
      input.setAttribute("aria-label", "确认重开群号");
      const reasonInput = el("input");
      reasonInput.type = "text";
      reasonInput.maxLength = 200;
      reasonInput.placeholder = "重开原因（选填）";
      reasonInput.setAttribute("aria-label", "重开原因");
      const submit = el("button", "", "确认归档并重开 " + item.id + " 群");
      submit.type = "submit";
      const statusNode = el("p");
      statusNode.setAttribute("role", "status");
      let requestId = crypto.randomUUID();
      form.onsubmit = async event => {
        event.preventDefault();
        if (submit.disabled) return;
        const confirmPackId = input.value.trim();
        if (confirmPackId !== item.id) {
          statusNode.textContent = "请输入与当前群号一致的 " + item.id + "。";
          return;
        }
        submit.disabled = true;
        statusNode.textContent = "正在归档旧房并新开一轮…";
        try {
          const response = await fetch("api/v3/quality?view=manager", {
            method: "POST",
            credentials: "same-origin",
            redirect: "manual",
            cache: "no-store",
            headers: { "Content-Type": "application/json", "X-Claim-Reopen-Pack": "1" },
            body: JSON.stringify({
              action: "reopen_pack",
              packId: item.id,
              confirmPackId,
              requestId,
              reason: reasonInput.value.trim() || "经理看板彩排重演",
            }),
            signal: AbortSignal.timeout(8000),
          });
          const body = await response.json().catch(() => ({}));
          if (response.status === 401 || response.status === 403 || response.type === "opaqueredirect") {
            refresh();
            throw new Error(body.error || "无权执行按组重开。");
          }
          if (!response.ok) throw new Error(body.error || "按组重开失败，请稍后重试。");
          requestId = crypto.randomUUID();
          input.value = "";
          reasonInput.value = "";
          statusNode.textContent = "已重开 " + item.id + " 群（新案号 " + (body.caseId || "-") + "）。";
          refresh();
        } catch (error) {
          statusNode.textContent = error.name === "TimeoutError" ? "请求超时，可使用原请求重试。" : error.message;
        } finally {
          submit.disabled = false;
        }
      };
      form.append(tip, input, reasonInput, submit, statusNode);
      disclosure.append(form);
      reopenHost.append(disclosure);
    }
  }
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
  if (!Number.isSafeInteger(response?.asOf) || (lastAsOf && response.asOf < lastAsOf)) {
    throw new Error("管理快照时间倒退，已拒绝展示");
  }
  const nextBatchToken = response.cases?.[0]?.batchToken;
  if (lastBatchToken && nextBatchToken && lastBatchToken !== nextBatchToken) {
    selected = undefined;
  }
  lastAsOf = response.asOf;
  lastBatchToken = nextBatchToken;
  clearTimeout(expiry);
  expiry = setTimeout(() => clearSnapshot("管理记录已过期，正在重新核验。"), 6000);

  const lastFocused = document.activeElement?.dataset.focusKey;
  snapshot = response;
  const { asOf, cases, totals } = response;
  setText("observed", "服务端观察至 " + time(asOf) + "（北京时间） · " + cases.length + " 个合成演练群");
  byId("observed").dateTime = new Date(asOf).toISOString();
  const measures = [
    ["60 秒内有效回应", metric(totals.response), totals.response.eligible],
    ["按约发送反馈", metric(totals.promise), totals.promise.eligible],
    ["按时发送到期升级", metric(totals.escalation), totals.escalation.eligible],
  ];
  if (response.experience) {
    const evidence = response.experience.totals;
    measures.push(
      ["客户观察覆盖", experienceRate(evidence.observationCoverage), evidence.observationCoverage.denominator],
      ["客户逐条已读", experienceRate(evidence.feedbackRead), evidence.feedbackRead.denominator],
      [
        "邀评触达 / 邀评评分",
        `${experienceRate(evidence.invitationDelivery)} · ${experienceRate(evidence.invitedRating)}`,
        evidence.invitationDelivery.denominator || evidence.invitedRating.denominator,
      ],
    );
  }
  byId("measures").replaceChildren(...measures.map(([name, value, eligible]) => {
    const card = el("article");
    card.append(el("span", "", name), el("strong", eligible ? "" : "measure-empty", value));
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
  setText("customer-needs-basis", response.experience
    ? "统一 9 类需求按有观察证据的案件去重；「补传材料」凭同案核验回执逐条办结与重开，其余类别标注「待取证」需人工补充观察回执。"
    : "客户自由提问的派生统计未启用。");
  const demandCountByLabel = new Map((response.experience?.totals.demandCounts ?? []).map(item => [item.label, item]));
  byId("customer-needs-rates").replaceChildren(...(response.experience?.totals.needs ?? []).map(item => {
    const row = el("li");
    row.append(el("span", "", `${item.label} · ${experienceRate(item)}`));
    const counts = demandCountByLabel.get(item.label);
    if (counts) {
      row.append(el("span", "", ` · 诉求 ${counts.demands} · 已办结 ${counts.resolved} · 未办结 ${counts.open} · 追问 ${counts.followUps} · 重开 ${counts.reopens}`));
    }
    return row;
  }));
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
  byId("live").hidden = activeManagerTab !== "live";
  const shortcuts = byId("manager-shortcuts");
  if (!shortcuts.childElementCount) {
    const targets = byId("live").querySelectorAll("section[aria-labelledby] > h2[id]");
    shortcuts.append(...[...targets].map(heading => {
      const link = el("a", "", heading.textContent);
      link.href = "#" + heading.id;
      return link;
    }));
  }
  shortcuts.hidden = activeManagerTab !== "live";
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
      authStopped = true;
      clearTimeout(timer);
      clearSnapshot("登录已失效。请重新登录平台后查看。");
      viewer.update({ status: "unauthenticated" });
    } else if (response.status === 403) {
      authStopped = true;
      clearTimeout(timer);
      clearSnapshot("当前会话无法查看实时管理数据。");
      viewer.update({ status: "unassigned" });
    } else if (!response.ok) {
      clearSnapshot("数据暂不可用，实时记录已清除。");
      viewer.update({ status: "unavailable" });
    } else {
      authStopped = false;
      const result = await response.json();
      if (pending === request && !document.hidden) {
        render(result);
        viewer.update({ role: "manager", scope: "当前合成批次", status: "ready" });
      }
    }
  } catch {
    if (pending === request && !document.hidden) {
      clearSnapshot("实时数据读取中断，正在重试。");
      viewer.update({ status: "unavailable" });
    }
  } finally {
    clearTimeout(timeout);
    if (pending === request) {
      pending = undefined;
      if (!document.hidden && !authStopped) timer = setTimeout(refresh, Math.max(0, intervalMs - (performance.now() - started)));
    }
  }
}

function mountTeachingReplay(container) {
  if (!container || container.dataset.mounted === "true") return;
  container.dataset.mounted = "true";

  const formatRatio = ({ eligible, passed }) => eligible.length ? `${passed.length} / ${eligible.length}` : "暂无样本";
  const allMeasures = {
    ...replayMeasures,
    needsClosed: {
      label: "需求全闭环案件",
      numerator: item => item.needs.length > 0 && item.needs.every(need => need.closed),
      denominator: () => true,
      scope: "分母为合成样本全部案件。案内部件与进度诉求均标记闭环方计为达成，未闭环复问见下方需求分布表。",
    },
  };
  const evalMeasure = key => {
    if (key in replayMeasures) return replayMeasure(replayCases, key);
    const def = allMeasures[key];
    const eligible = replayCases.filter(def.denominator);
    return { eligible, passed: eligible.filter(def.numerator) };
  };

  const queueWrap = el("section", "replay-subpanel");
  queueWrap.setAttribute("aria-label", "教学回放待办与时限");
  const queueControls = el("div", "controls");
  queueWrap.append(
    el("h3", "", "待办与时限"),
    el("p", "replay-note", "各案按本案合成时钟观察，初始等待与超时分别显示。"),
    queueControls,
  );

  const kpiWrap = el("section", "replay-subpanel");
  kpiWrap.setAttribute("aria-label", "三案服务结果指标");
  const measureGrid = el("div", "measures replay-measures");
  const measureDetail = el("div", "replay-scope-box");
  const measureTitle = el("h4", "");
  const measureScope = el("p", "replay-note");
  const caseList = el("div", "controls");
  measureDetail.append(measureTitle, measureScope, caseList);
  kpiWrap.append(el("h3", "", "服务结果（三案教学夹具）"), measureGrid, measureDetail);

  const detailWrap = el("section", "replay-subpanel");
  detailWrap.setAttribute("aria-label", "三案分栏证据对照");
  const detailTitle = el("h3", "");
  const split = el("div", "split");
  const leftCol = el("div", "replay-col");
  const questionQuote = el("blockquote");
  const caseNeeds = el("p", "replay-note");
  const responsibility = el("p", "replay-note");
  const timeline = el("ol");
  leftCol.append(
    el("h4", "", "客户诉求"),
    questionQuote,
    caseNeeds,
    el("h4", "", "办理证据"),
    responsibility,
    timeline,
  );
  const rightCol = el("div", "replay-col");
  const replyQuote = el("blockquote");
  const evidenceNote = el("p", "replay-note");
  const findingNote = el("p");
  const changeNote = el("p", "replay-note");
  rightCol.append(
    el("h4", "", "顾问回应"),
    replyQuote,
    evidenceNote,
    el("h4", "", "复盘与改进"),
    findingNote,
    changeNote,
  );
  split.append(leftCol, rightCol);
  detailWrap.append(detailTitle, split);

  const demandWrap = el("section", "replay-subpanel");
  demandWrap.setAttribute("aria-label", "三案需求分布");
  const demandTableScroll = el("div", "table-scroll");
  const demandTable = el("table", "replay-demand-table");
  const demandHead = el("thead");
  const demandHeadRow = el("tr");
  for (const label of ["需求", "覆盖案件", "需求数", "追问", "待解决"]) {
    const th = el("th", "", label);
    th.scope = "col";
    demandHeadRow.append(th);
  }
  demandHead.append(demandHeadRow);
  const demandBody = el("tbody");
  for (const group of replayDemandSummary(replayCases)) {
    const row = el("tr");
    const values = [group.label, `${group.cases.size} / ${replayCases.length}`, group.count, group.repeats, group.open];
    values.forEach((value, idx) => {
      const cell = el(idx === 0 ? "th" : "td", "", String(value));
      if (idx === 0) cell.scope = "row";
      row.append(cell);
    });
    demandBody.append(row);
  }
  demandTable.append(demandHead, demandBody);
  demandTableScroll.append(demandTable);
  demandWrap.append(
    el("h3", "", "需求分布"),
    el("p", "replay-note", "未闭环的同类复问计入追问次数。同一案可涉及多个需求。"),
    demandTableScroll,
  );

  const candidate = replayCases[0];
  const playbookWrap = el("section", "replay-subpanel replay-playbook");
  playbookWrap.setAttribute("aria-label", "优秀回复候选");
  const candidateMeta = el("dl");
  candidateMeta.append(
    el("dt", "", "适用条件"),
    el("dd", "", "已有全景合格，且已核实缺项仅为受损近照。"),
    el("dt", "", "配套动作"),
    el("dd", "", candidate.action),
    el("dt", "", "审批前证据"),
    el("dd", "", "材料核验记录、任务范围、承诺发送记录和客户确认。"),
  );
  playbookWrap.append(
    el("h3", "", "优秀回复候选"),
    el("p", "replay-note", `样本 ${candidate.id} · 质检待审`),
    el("blockquote", "", candidate.replyText),
    candidateMeta,
  );

  const pickCase = item => {
    detailTitle.textContent = `${item.id} 群 · ${item.title}`;
    questionQuote.textContent = item.customer;
    caseNeeds.textContent = item.needs.map(need => `${need.label}${need.repeats ? `（追问 ${need.repeats} 次）` : ""}`).join(" · ");
    responsibility.textContent = `负责岗位 · ${item.owner}　进展 · ${item.blocker}`;
    replyQuote.textContent = item.replyText;
    evidenceNote.textContent = item.evidence;
    findingNote.textContent = item.finding;
    changeNote.textContent = item.change;
    const events = [
      `${item.request} 秒 · 请求转人工`,
      item.claim === null ? "顾问待认领" : `${item.claim} 秒 · 顾问已认领`,
      item.reply === null ? "尚无有效回应" : `${item.reply} 秒 · 顾问明确处理安排`,
      ...(item.promise ? [
        item.promise.sent === null ? "未发送反馈" : `${item.promise.sent} 秒 · 已发送反馈`,
        `${item.promise.due} 秒 · 反馈承诺到期`,
      ] : ["暂无反馈承诺"]),
      item.action,
      item.followup,
      `${item.age} 秒 · 样本观察截止（从入群时计算）`,
    ];
    timeline.replaceChildren(...events.map(text => el("li", "", text)));
    for (const button of container.querySelectorAll("[data-replay-case]")) {
      button.setAttribute("aria-pressed", String(button.dataset.replayCase === item.id));
    }
  };

  const pickMeasure = key => {
    const def = allMeasures[key];
    const { eligible, passed } = evalMeasure(key);
    for (const button of measureGrid.querySelectorAll("[data-replay-measure]")) {
      button.setAttribute("aria-pressed", String(button.dataset.replayMeasure === key));
    }
    measureTitle.textContent = `${def.label} · ${formatRatio({ eligible, passed })}`;
    measureScope.textContent = def.scope;
    const ordered = [...eligible, ...replayCases.filter(item => !eligible.includes(item))];
    caseList.replaceChildren(...ordered.map(item => {
      const statusText = passed.includes(item) ? "已达成" : eligible.includes(item) ? "待复盘" : "未纳入分母";
      const button = el("button", "", `${item.id} 群 · ${statusText}`);
      button.type = "button";
      button.dataset.replayCase = item.id;
      button.addEventListener("click", () => pickCase(item));
      return button;
    }));
    const first = eligible.find(item => !passed.includes(item)) ?? ordered[0];
    if (first) pickCase(first);
  };

  for (const [key, def] of Object.entries(allMeasures)) {
    const { eligible, passed } = evalMeasure(key);
    const button = el("button", "replay-measure-card");
    button.type = "button";
    button.dataset.replayMeasure = key;
    button.append(
      el("span", "", def.label),
      el("strong", eligible.length ? "" : "measure-empty", formatRatio({ eligible, passed })),
    );
    button.addEventListener("click", () => pickMeasure(key));
    measureGrid.append(button);
  }

  for (const item of replayCases.filter(row => row.reply === null)) {
    const button = el("button", "", `${item.id} 群 · ${item.blocker} · 已等待 ${item.age - item.request} 秒`);
    button.type = "button";
    button.dataset.replayCase = item.id;
    button.addEventListener("click", () => pickCase(item));
    queueControls.append(button);
  }

  const footerNote = el("p", "replay-note", "本区复用三件合成样本夹具（manager-data.js），用于讲解指标分母与审核流程，与实时快照完全隔离。");
  container.replaceChildren(queueWrap, kpiWrap, detailWrap, demandWrap, playbookWrap, footerNote);
  pickMeasure("response");
}

function mountTabsAndDirector() {
  const tabs = [...document.querySelectorAll("[data-manager-tab]")];
  const recapPanel = byId("recap-tab-panel");
  const replayPanel = byId("replay-tab-panel");
  const replayEmbed = byId("replay-embed");
  const livePanel = byId("live");
  const recapStatus = byId("recap-tab-status");
  const recapBody = byId("recap-tab-body");
  mountTeachingReplay(replayEmbed);

  async function loadRecapSummary() {
    if (!recapStatus || !recapBody) return;
    recapStatus.textContent = "正在读取 V5 只读复盘…";
    try {
      const res = await fetch("api/v3/quality?view=recap", { cache: "no-store", credentials: "same-origin", redirect: "manual" });
      if (!res.ok) throw new Error("复盘暂不可用");
      const data = await res.json();
      recapStatus.textContent = `已加载 ${(data.packs ?? []).length} 组 · 截至 ${time(data.asOf)}（北京时间）`;
      const ul = el("ul");
      ul.append(
        el("li", "", `逐条评价覆盖：${data.feedbackCoverage?.numerator ?? 0} / ${data.feedbackCoverage?.denominator ?? 0}`),
        el("li", "", `知识自动直答：${data.knowledgeDirect?.numerator ?? 0} / ${data.knowledgeDirect?.denominator ?? 0}`),
        el("li", "", `知识缺口：${data.knowledgeGaps?.count ?? 0} 项`),
        el("li", "", `提案处置总计：${data.proposals?.total ?? 0} 条`),
      );
      const split = el("div", "recap-split");
      const feedbackItems = (data.feedbackCounts?.latestComments ?? []).map(item => item.commentText ?? "评论原话已屏蔽");
      const gapItems = (data.knowledgeGaps?.samples ?? []).map(item => item.questionExcerpt ?? "问题原话已屏蔽");
      for (const [label, items, emptyText] of [
        ["近期客户评论", feedbackItems, "暂无样本"],
        ["知识缺口样本", gapItems, "暂无样本"],
      ]) {
        const group = el("div", "recap-group");
        group.append(el("strong", "", label));
        if (items.length) {
          const list = el("ul");
          for (const item of items) list.append(el("li", "", item));
          group.append(list);
        } else {
          group.append(el("p", "recap-empty", emptyText));
        }
        split.append(group);
      }
      recapBody.replaceChildren(ul, split);
    } catch {
      recapStatus.textContent = "当前会话暂无 V5 只读复盘权限或数据暂不可用。";
      recapBody.replaceChildren();
    }
  }

  for (const btn of tabs) {
    btn.addEventListener("click", () => {
      const target = btn.dataset.managerTab;
      activeManagerTab = target;
      for (const tab of tabs) tab.setAttribute("aria-selected", String(tab === btn));
      if (recapPanel) recapPanel.hidden = target !== "recap";
      if (replayPanel) replayPanel.hidden = target !== "replay";
      if (livePanel) livePanel.hidden = target !== "live" || !snapshot;
      const scriptBox = byId("script-panel");
      if (scriptBox) scriptBox.hidden = target !== "live" || !scriptPanelVisible;
      const shortcuts = byId("manager-shortcuts");
      if (shortcuts) shortcuts.hidden = target !== "live" || !snapshot;
      if (target === "recap") void loadRecapSummary();
    });
  }

  if (!document.querySelector("[data-director-trigger]")) {
    mountDirectorConsole({ readOnlyStage: false, ruleLabContainer: renderRuleLab() });
  }
}
mountTabsAndDirector();

document.addEventListener("visibilitychange", () => {
  if (document.hidden) stop();
  else { authStopped = false; refresh(); }
});
window.addEventListener("pagehide", stop);
window.addEventListener("pageshow", event => {
  authStopped = false;
  if (event.persisted) refresh();
});
refresh();

// 话术权限和数据独立核验。经理看板快照不会为话术操作续期。
function scriptPanel() {
  const panel = byId("script-panel");
  const casePicker = byId("script-case");
  const detail = byId("script-detail");
  const status = byId("script-status");
  const notice = byId("script-notice");
  const endpoint = "api/v3/quality?view=script";
  // 给浏览器计时调度留出余量，在服务端的六秒租约结束前收起操作。
  const visibleLeaseMs = 5750;
  const stages = { progress: "反馈办理进展", materials: "指导补充材料" };
  const actions = {
    business: "业务审核通过", compliance: "合规审核通过", "return-business": "业务退回",
    "return-compliance": "合规退回", publish: "发布", withdraw: "撤回", restore: "显式恢复",
  };
  const options = { credentials: "same-origin", cache: "no-store", redirect: "manual" };
  let cases = [];
  let viewKey;
  let deadline = 0;
  let wallDeadline = 0;
  let expiry, poll, reading, writing;
  let waitingForView = false;
  let denied = false;
  let adopted;

  function clearAccess() {
    clearTimeout(expiry);
    deadline = 0;
    wallDeadline = 0;
    cases = [];
    adopted = undefined;
    viewKey = undefined;
    scriptPanelVisible = false;
    panel.hidden = true;
    casePicker.replaceChildren();
    detail.replaceChildren();
    status.textContent = "";
    notice.hidden = true;
    notice.textContent = "";
  }

  const leaseActive = () => !document.hidden && performance.now() < deadline && Date.now() < wallDeadline;

  function syncButtons() {
    const disabled = waitingForView || !leaseActive();
    casePicker.disabled = disabled;
    for (const button of detail.querySelectorAll("[data-script-action]")) {
      button.disabled = disabled;
    }
  }

  const option = (value, label) => {
    const node = el("option", "", label);
    node.value = value;
    return node;
  };
  const select = (rows, placeholder) => {
    const node = el("select");
    if (placeholder) node.append(option("", placeholder));
    node.append(...rows.map(([value, label]) => option(value, label)));
    return node;
  };
  const input = maxLength => {
    const node = el("input");
    node.maxLength = maxLength;
    node.autocomplete = "off";
    return node;
  };
  const field = (label, name, key, control) => {
    control.name = name;
    control.required = true;
    control.dataset.scriptFocus = key;
    const wrapper = el("label", "script-field", label);
    wrapper.append(control);
    return wrapper;
  };
  const actionButton = (action, label, key) => {
    const button = el("button", "", label);
    button.type = "submit";
    button.dataset.scriptAction = action;
    button.dataset.scriptFocus = key;
    return button;
  };

  function proposal(item) {
    const form = el("form");
    form.id = "script-proposal";
    form.append(el("h3", "", "提报话术"),
      field("适用节点", "stage", "proposal:stage", select(Object.entries(stages))),
      field("合成证据", "evidenceId", "proposal:evidence",
        select(item.evidence.map(row => [row.id, row.label]), item.demoDirect ? undefined : "选择本案证据")),
      field("适用条件", "condition", "proposal:condition", input(120)),
      field("候选话术", "wording", "proposal:wording", input(240)),
      actionButton("propose", item.demoDirect ? "直发并立即生效" : "提交候选", "proposal:submit"));
    form.onsubmit = event => {
      event.preventDefault();
      const data = new FormData(form);
      const stage = data.get("stage");
      const evidenceId = data.get("evidenceId");
      const condition = String(data.get("condition")).trim();
      const wording = String(data.get("wording")).trim();
      if (condition && wording) submit(item, { action: "propose", stage, evidenceId, condition, wording }, form);
      else status.textContent = "请填写适用条件和候选话术。";
    };
    return form;
  }

  function suggestion(item) {
    const section = el("section");
    section.id = "script-suggestion";
    section.append(el("h3", "", "安安建议"));
    const current = item.suggestion;
    if (!current) {
      section.append(el("p", "", "此案暂无可用的话术建议。"));
      return section;
    }
    const verified = adopted?.caseId === item.id && adopted.version === current.version;
    section.append(el("p", "script-details", current.condition + " · " + current.action),
      el("blockquote", "", verified ? adopted.wording : current.wording));
    if (verified) section.append(el("p", "script-details", "已核验，可在原案件工单中人工使用。"));
    if (item.capabilities.includes("adopt")) {
      const form = el("form");
      form.append(actionButton("adopt", "核验并采用", "suggestion:adopt"));
      form.onsubmit = event => {
        event.preventDefault();
        submit(item, { action: "adopt", version: current.version });
      };
      section.append(form);
    }
    return section;
  }

  function versionCard(item, version) {
    const card = el("article", "script-version");
    card.dataset.scriptVersion = version.id;
    const evidence = item.evidence.find(row => row.id === version.evidenceId);
    const title = el("h3");
    title.append(el("span", "", version.status), " · 版本 " + version.id.slice(0, 8));
    card.append(title,
      el("p", "script-details", (stages[version.stage] ?? version.stage) + " · " + version.condition + " · " + version.action),
      el("p", "script-details", evidence?.label ?? "证据 " + String(version.evidenceId ?? "").slice(0, 8)),
      el("p", "script-details", version.demoDirect ? "演练直发模式（免双审 · 免公告）"
        : "业务审核：" + (version.business ? "通过" : "待通过") +
          " · 合规审核：" + (version.compliance ? "通过" : "待通过")),
      el("blockquote", "", version.wording));
    const available = version.available.filter(action => Object.hasOwn(actions, action));
    if (!available.length) return card;
    const form = el("form");
    const controls = el("div", "controls");
    for (const action of available) {
      const button = actionButton(action, actions[action], version.id + ":" + action);
      button.type = "button";
      button.onclick = () => {
        const rawReason = String(new FormData(form).get("reason") ?? "").trim();
        const reason = rawReason || (item.demoDirect ? "Demo 演练操作" : "");
        if (reason) submit(item, { action, version: version.id, reason }, form);
        else status.textContent = "请填写操作理由。";
      };
      controls.append(button);
    }
    const reasonInput = input(120);
    if (item.demoDirect) reasonInput.placeholder = "可选，留空默认记录「Demo 演练操作」";
    const reasonField = field("操作理由", "reason", version.id + ":reason", reasonInput);
    if (item.demoDirect) reasonInput.required = false;
    form.append(reasonField, controls);
    form.onsubmit = event => event.preventDefault();
    card.append(form);
    return card;
  }

  function showDetail(preserveInputs) {
    const item = cases.find(row => row.id === casePicker.value);
    if (!item) return;
    const active = document.activeElement;
    const focus = active?.dataset.scriptFocus;
    const cursor = focus && active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] : null;
    const values = new Map(preserveInputs
      ? [...detail.querySelectorAll("input, select")].map(node => [node.dataset.scriptFocus, node.value])
      : []);
    const versions = el("section");
    versions.id = "script-versions";
    versions.append(el("h3", "", "版本记录"), ...item.versions.map(version => versionCard(item, version)));
    if (!item.versions.length) versions.append(el("p", "", "此案尚无话术候选。"));
    detail.replaceChildren(...(item.capabilities.includes("propose") ? [proposal(item)] : []),
      suggestion(item), versions);
    let focused = false;
    for (const node of detail.querySelectorAll("[data-script-focus]")) {
      const key = node.dataset.scriptFocus;
      if (values.has(key) && (!(node instanceof HTMLSelectElement) ||
        [...node.options].some(row => row.value === values.get(key)))) node.value = values.get(key);
      if (preserveInputs && focus === key) {
        node.focus({ preventScroll: true });
        focused = true;
        if (cursor) node.setSelectionRange(...cursor);
      }
    }
    syncButtons();
    if (preserveInputs && focus && !focused) casePicker.focus({ preventScroll: true });
  }

  function showView(nextCases) {
    if (!nextCases.length) {
      clearAccess();
      return;
    }
    const key = JSON.stringify(nextCases);
    const previous = casePicker.value || new URLSearchParams(location.search).get("scriptCase");
    const previousOptions = cases.map(item => [item.id, item.label]);
    const nextOptions = nextCases.map(item => [item.id, item.label]);
    cases = nextCases;
    if (JSON.stringify(previousOptions) !== JSON.stringify(nextOptions)) {
      casePicker.replaceChildren(...nextOptions.map(([value, label]) => option(value, label)));
      if (nextCases.some(item => item.id === previous)) casePicker.value = previous;
    }
    if (adopted && !nextCases.some(item => item.id === adopted.caseId &&
      item.suggestion?.version === adopted.version)) adopted = undefined;
    scriptPanelVisible = true;
    panel.hidden = activeManagerTab !== "live";
    if (key !== viewKey) showDetail(previous === casePicker.value);
    viewKey = key;
    syncButtons();
  }

  async function read() {
    if (document.hidden || reading || writing) return;
    clearTimeout(poll);
    const controller = new AbortController();
    reading = controller;
    const startedAt = performance.now();
    const startedOnWall = Date.now();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(endpoint, { ...options, signal: controller.signal });
      if (reading !== controller || document.hidden) return;
      if (response.status === 401 || response.status === 403 || response.type === "opaqueredirect") {
        denied = true;
        clearAccess();
        return;
      }
      const data = response.ok ? await response.json() : null;
      if (reading !== controller || document.hidden) return;
      waitingForView = false;
      const lease = Math.min(visibleLeaseMs, Number(data?.validForMs));
      if (!Array.isArray(data?.cases) || !Number.isFinite(lease) ||
          lease <= Math.max(performance.now() - startedAt, Date.now() - startedOnWall)) {
        clearAccess();
        return;
      }
      deadline = startedAt + lease;
      wallDeadline = startedOnWall + lease;
      clearTimeout(expiry);
      expiry = setTimeout(clearAccess, Math.max(0, deadline - performance.now()));
      showView(data.cases);
      notice.hidden = !data.announcement;
      notice.textContent = data.announcement
        ? "分工公告 · 配置 " + data.announcement.generation + " · " + data.announcement.status
        : "";
    } catch {
      if (reading === controller) clearAccess();
    } finally {
      clearTimeout(timeout);
      if (reading === controller) {
        reading = undefined;
        if (!document.hidden && !denied) poll = setTimeout(read, panel.hidden ? 5000 : 2500);
      }
    }
  }

  async function submit(item, command, form) {
    if (!leaseActive()) {
      clearAccess();
      read();
      return;
    }
    if (waitingForView || casePicker.value !== item.id ||
        cases.find(row => row.id === item.id)?.revision !== item.revision) return;
    reading?.abort();
    reading = undefined;
    clearTimeout(poll);
    waitingForView = true;
    syncButtons();
    status.textContent = "正在核验并提交…";
    const controller = new AbortController();
    writing = controller;
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await fetch(endpoint, { ...options, method: "POST", signal: controller.signal,
        headers: { "Content-Type": "application/json", "x-claim-script": "1" },
        body: JSON.stringify({ caseId: item.id, requestId: crypto.randomUUID(), revision: item.revision, ...command }),
      });
      const result = await response.json().catch(() => ({}));
      if (writing !== controller || !leaseActive()) return;
      if (response.status === 401 || response.status === 403 || response.type === "opaqueredirect") {
        clearAccess();
      } else if (response.ok) {
        form?.reset();
        status.textContent = command.action === "adopt" ? "已核验建议。" : "操作已记录。";
        if (command.action === "adopt" && typeof result.wording === "string") {
          adopted = { caseId: item.id, version: command.version, wording: result.wording };
          viewKey = undefined;
        }
      } else {
        status.textContent = typeof result.error === "string" ? result.error : "请核对当前版本后重试。";
      }
    } catch {
      if (writing === controller) clearAccess();
    } finally {
      clearTimeout(timeout);
      if (writing === controller) {
        writing = undefined;
        read();
      }
    }
  }

  function pause() {
    clearTimeout(poll);
    reading?.abort();
    writing?.abort();
    reading = writing = undefined;
    waitingForView = false;
    clearAccess();
  }

  casePicker.onchange = () => {
    if (!leaseActive()) {
      clearAccess();
      read();
      return;
    }
    status.textContent = "";
    adopted = undefined;
    showDetail(false);
  };
  function resume() {
    denied = false;
    read();
  }
  document.addEventListener("visibilitychange", () => document.hidden ? pause() : resume());
  window.addEventListener("pagehide", pause);
  window.addEventListener("pageshow", event => { if (event.persisted) resume(); });
  read();
}

scriptPanel();
