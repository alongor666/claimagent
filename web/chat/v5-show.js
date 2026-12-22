import { apiUrl, el } from "./client.js";
import { createMirror } from "./v5-mirror.js";

const content = document.querySelector("#observation");
const emptyGuide = document.querySelector("#v5-empty-guide");
const notice = document.querySelector("#view-status");
const syncEmptyGuide = () => {
  if (emptyGuide) emptyGuide.hidden = !content.hidden;
};
const packs = document.querySelector("#pack");
const mirror = document.querySelector("#mirror");
const recap = document.querySelector("#recap");
const stop = document.querySelector("#stop");
// 范围列表只需低频核对，单案内容继续由镜像按各自租期读取。
const SCOPE_CHECK_INTERVAL_MS = 3600;
const clock = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const sourceLabels = { real: "真人", customer_stand_in: "客户代演", adjuster_stand_in: "顾问代演", backend_sim: "后台模拟", unknown: "未知" };
const materialLabels = { panorama: "现场全景", closeup: "受损近照", driverLicense: "驾驶证", vehicleLicense: "行驶证" };
const materialStates = { confirmed: "已核验", submitted: "已提交", rephoto_needed: "待补拍", missing: "待提交" };
const proposalStates = { pending: "待确认", awaiting_callback: "待回调", approved: "已确认", edited_and_sent: "编辑已发送", rejected: "已驳回", expired: "已过期" };
const questionStates = { pending: "在途", chitchat: "寒暄", case_fact: "案内事实", knowledge_auto: "知识直答",
  knowledge_gap_handoff: "知识缺口", repair_inquiry: "推修咨询", explicit_handover: "显式交接", takeover_assist: "接管辅助", expired: "已过期" };

const time = at => Number.isFinite(at) ? clock.format(new Date(at)) : "—";
const seconds = ms => Number.isFinite(ms) ? (ms / 1000).toFixed(1) + " 秒" : "—";
const countLabel = (entries, labels) => Object.entries(entries ?? {}).map(([key, count]) =>
  (Object.hasOwn(labels, key) ? labels[key] : key) + " " + count);
function panel(title, items, className = "") {
  const box = el("section", "panel " + className);
  box.append(el("h3", "", title));
  if (items.length) {
    const ul = el("ul");
    for (const item of items) ul.append(el("li", "", item));
    box.append(ul);
  }
  return box;
}

function pane(title, data, media, isStaff) {
  const box = el("section", "panel pane" + (isStaff ? " pane--staff" : ""));
  const head = el("header");
  const timer = el("p");
  head.append(el("h2", "", title), timer);
  const stream = el("div", "timeline");
  stream.tabIndex = 0;
  stream.setAttribute("aria-label", title + "公开消息");
  for (const message of data.messages) {
    const role = ["customer", "adjuster", "agent", "system"].find(role => role === message.senderRole);
    const row = el("article", "message" + (role ? " message--" + role : ""));
    row.dataset.messageId = message.id;
    const from = el("div", "message-meta");
    const source = sourceLabels[message.senderStandIn];
    from.append(el("span", "", (message.senderDisplayName ?? "群消息") + (source && message.senderStandIn !== "real" ? " · " + source : "")),
      el("time", "", time(message.createdAt)));
    row.append(from);
    if (message.body || message.redactedReason) {
      row.append(el("p", "", message.body ?? (message.redactedReason === "retention_expired" ? "原话保留期限已过" : "原话已屏蔽")));
    }
    for (const id of message.mediaIds) {
      const url = media.get(id);
      if (!url) continue;
      const img = el("img");
      img.alt = "已核验的合成影像";
      img.dataset.mediaId = id;
      img.src = url;
      row.append(img);
    }
    if (message.feedback) {
      const { sentiment, hasComment, commentText } = message.feedback;
      const parts = [sentiment === "up" ? "赞" : sentiment === "down" ? "踩" : "",
        hasComment ? commentText ?? "已评论 · 原话已屏蔽" : ""].filter(Boolean);
      if (parts.length) row.append(el("small", "", parts.join(" · ")));
    }
    stream.append(row);
  }
  if (!data.messages.length) stream.append(el("p", "", "当前没有可展示的公开消息。"));
  box.append(head, stream);
  return {
    box, stream,
    tick(now) {
      const { mode, sinceAt, claimed } = data.timer;
      const duration = Number.isFinite(sinceAt) ? seconds(Math.max(0, now - sinceAt)) : "—";
      timer.textContent = mode === "waiting" ? (claimed ? "顾问已认领 · " : "等待顾问 · ") + duration
        : mode === "thinking" ? "安安正在核对 · " + duration : data.displayName ?? "群内办理";
    },
  };
}

function renderMirror(data, media) {
  const old = [...content.querySelectorAll(".timeline")].map(stream => ({
    top: stream.scrollTop, follow: stream.scrollHeight - stream.scrollTop - stream.clientHeight < 40,
  }));
  const heading = el("header", "case-heading");
  heading.append(el("h2", "", data.title ?? "合成案件"), el("span", "", data.packId + " 组 · " + data.caseId),
    el("span", "", data.stageLabel));
  const left = pane("客户", data.customerPane, media, false);
  const right = pane("专属理赔管家", data.staffPane, media, true);
  const columns = el("div", "columns");
  const side = el("aside", "panel side");
  side.setAttribute("aria-label", "同案进展与岗位依据");
  const progress = Object.entries(materialLabels).map(([key, title]) => {
    const item = data.staffPane.progress[key];
    return title + " · " + (materialStates[item?.status] ?? "待提交") +
      (item?.confirmedAt ? " " + time(item.confirmedAt) : "");
  });
  const staff = data.staffPane;
  const intake = data.intakeConfirmed && Number.isSafeInteger(data.intakeConfirmedAt)
    ? ["收单确认时间 " + time(data.intakeConfirmedAt)] : [];
  const anan = { idle: "待命", waiting: "已转人工", thinking: "核对依据中", takeover: "顾问接管，安安静默" };
  side.append(panel("安安状态", [anan[staff.ananStatus] ?? "待核实"]),
    panel("材料与收单", [data.stageLabel, ...intake, ...progress]),
    panel("岗位依据与待批提案", [
      ...(staff.internalHints ?? []).map(hint => [hint.title, hint.topic, hint.ref].filter(Boolean).join(" · ")),
      ...(staff.proposals ?? []).map(proposal => [proposal.intentSummary, proposalStates[proposal.displayStatus],
        ...(proposal.evidence ?? []).map(item => item.ref).filter(Boolean)].filter(Boolean).join(" · ")),
    ]),
    panel("四层事实摘要", (staff.profileSummary ?? []).map(item =>
      [item.layer + ". " + item.label, item.value, item.source, time(item.observedAt)].join(" · "))),
    panel("推修备料", [staff.repairPrep ? staff.repairPrep.status === "ready" ?
      "适配候选 " + staff.repairPrep.candidateCount + " 个" : "待人工核实车型" : "等待查勘确认"]));
  columns.append(left.box, right.box, side);
  content.replaceChildren(heading, columns);
  [left, right].forEach(({ stream }, index) => { stream.scrollTop = old[index]?.follow !== false ? stream.scrollHeight : old[index].top; });
  return now => { left.tick(now); right.tick(now); };
}

const ratioText = metric => metric.rate === null ? "—" : (metric.rate * 100).toFixed(1) + "%";
function renderRecap(data) {
  const heading = el("header", "case-heading");
  heading.append(el("h2", "", "实时复盘"), el("span", "", data.packs.join("、") + " 组 · 截至 " + time(data.asOf)));
  const grid = el("div", "recap");
  const count = metric => `${metric.numerator} / ${metric.denominator}`;
  const metric = (label, value, details = []) => {
    const item = panel(label, details);
    item.children[0].after(el("p", "value", value));
    return item;
  };
  const feedbackItems = (data.feedbackCounts.latestComments ?? []).map(item => item.commentText ?? "评论原话已屏蔽");
  const gapItems = (data.knowledgeGaps.samples ?? []).map(item => item.questionExcerpt ?? "问题原话已屏蔽");
  const commentGapPanel = el("section", "panel recap-split");
  commentGapPanel.append(el("h3", "", "近期评论与知识缺口"));
  for (const [label, items, emptyText] of [
    ["近期客户评论", feedbackItems, "暂无客户评论"],
    ["知识缺口样本", gapItems, "暂无知识缺口"],
  ]) {
    const group = el("div", "recap-group");
    group.append(el("strong", "", label));
    if (items.length) {
      const ul = el("ul");
      for (const item of items) ul.append(el("li", "", item));
      group.append(ul);
    } else {
      group.append(el("p", "recap-empty", emptyText));
    }
    commentGapPanel.append(group);
  }
  grid.append(
    metric("逐条评价覆盖率", ratioText(data.feedbackCoverage), [count(data.feedbackCoverage)]),
    metric("赞、踩与评论", `${data.feedbackCounts.up} / ${data.feedbackCounts.down} / ${data.feedbackCounts.comments}`),
    metric("知识自动直答率", ratioText(data.knowledgeDirect), [count(data.knowledgeDirect)]),
    metric("知识缺口", data.knowledgeGaps.count, ["有效问题 " + data.knowledgeGaps.denominator]),
    metric("人工认领平均耗时", seconds(data.claimTime.avgMs), ["样本 " + data.claimTime.count]),
    metric("首次有效回应平均耗时", seconds(data.replyTime.avgMs), ["样本 " + data.replyTime.count]),
    metric("当前最长等待", seconds(data.longestWait.maxMs), ["等待案件 " + data.longestWait.count]),
    metric("提案处置", data.proposals.total, countLabel(
      Object.fromEntries(Object.entries(data.proposals).filter(([key]) => key !== "total")), proposalStates)),
    metric("推修进展", data.repair.confirmed + " 案已确认", [
      "查勘 " + data.repair.surveyed + " / 备料 " + data.repair.prepared,
      "动作已执行 " + data.repair.executedCount + " / 跳过 " + data.repair.skippedCount,
    ]),
    panel("逐问归类", countLabel(data.questionTypes, questionStates)),
    panel("消息与评价来源", [
      ...countLabel(data.sources.messages, sourceLabels).map(item => "回复 · " + item),
      ...countLabel(data.sources.feedbackActors, sourceLabels).map(item => "评价者 · " + item),
      ...countLabel(data.sources.feedbackTargets, sourceLabels).map(item => "被评价回复 · " + item),
      ...countLabel(data.sources.questions, sourceLabels).map(item => "提问者 · " + item),
    ]),
    commentGapPanel,
  );
  content.replaceChildren(heading, grid);
}

const observer = createMirror({
  render(view, data, media) {
    if (view === "recap" && data.scope === "batch" && validPacks(data.packs)) {
      cancelScope();
      acceptScope(data.packs);
    } else if (!scopeRequest && performance.now() - scopeCheckedAt >= SCOPE_CHECK_INTERVAL_MS) {
      void verifyScope({ background: true });
    }
    const tick = view === "mirror" ? renderMirror(data, media) : renderRecap(data);
    content.hidden = false;
    syncEmptyGuide();
    tick?.(data.asOf);
    return tick;
  },
  clear() {
    content.replaceChildren();
    content.hidden = true;
    syncEmptyGuide();
  },
  status(message) { notice.textContent = message; },
  onFailure() {
    resetView();
    void verifyScope({ clear: true });
  },
});
let view;
let scopeRequest;
let chosenPack = "";
let scopeBlocksControls = false;
let scopeCheckedAt = 0;
let scopePageActive = true;
const scopeAvailable = () => scopePageActive && document.visibilityState === "visible";

function cancelScope() {
  scopeRequest?.abort();
  scopeRequest = undefined;
  scopeBlocksControls = false;
}

function updateScopeControls() {
  packs.disabled = scopeBlocksControls || packs.options.length < 2;
  mirror.disabled = packs.disabled || !packs.value;
  recap.disabled = Boolean(scopeBlocksControls && packs.value);
}

function showScope(allowed, selected) {
  if (allowed.length !== packs.options.length - 1 || allowed.some((pack, index) => pack !== packs.options[index + 1].value)) {
    packs.replaceChildren(packs.options[0], ...allowed.map(pack => new Option(pack + " 组", pack)));
  }
  packs.value = allowed.includes(selected) ? selected : "";
  updateScopeControls();
}

function suspendScope() {
  cancelScope();
  showScope([], "");
}

const validPacks = allowed => Array.isArray(allowed) && allowed.length > 0 &&
  allowed.every(pack => typeof pack === "string" && /^[0-9]{2}$/.test(pack)) && new Set(allowed).size === allowed.length;

function acceptScope(allowed) {
  scopeCheckedAt = performance.now();
  if (chosenPack && !allowed.includes(chosenPack)) {
    if (view) close("已清除旧的观察范围，请重新选择");
    chosenPack = "";
  }
  showScope(allowed, chosenPack);
}

async function verifyScope({ clear = false, background = false } = {}) {
  if (!scopeAvailable() || (scopeRequest && !clear)) return;
  scopeRequest?.abort();
  const controller = new AbortController();
  scopeRequest = controller;
  scopeBlocksControls = !background;
  const timeout = setTimeout(() => controller.abort(), 2200);
  if (clear) showScope([], "");
  else updateScopeControls();
  if (!view) notice.textContent = "正在核验观察范围";
  try {
    // 仅探测轻量授权范围接口，不再高频拉取重型复盘聚合。
    const result = await fetch(apiUrl("api/v3/quality?view=scope"), {
      credentials: "same-origin", cache: "no-store", redirect: "error", signal: controller.signal,
    });
    if (!result.ok || result.redirected || result.headers.get("content-type")?.split(";", 1)[0] !== "application/json") {
      throw new Error("观察范围不可用");
    }
    const data = await result.json();
    if (scopeRequest !== controller || !scopeAvailable()) return;
    if (controller.signal.aborted || typeof data?.batch !== "string" || !validPacks(data.packs)) throw new Error("观察范围无效");
    acceptScope(data.packs);
    if (!view) notice.textContent = "选择获准资料包开始同屏演练，或查看批次复盘。";
  } catch {
    if (scopeRequest !== controller || !scopeAvailable()) return;
    close("无法核验观察范围，已清除，请重新进入页面或打开实时复盘重试。");
    chosenPack = "";
    showScope([], "");
  } finally {
    clearTimeout(timeout);
    if (scopeRequest === controller) {
      scopeRequest = undefined;
      scopeBlocksControls = false;
      updateScopeControls();
    }
  }
}

function open(next) {
  if ((next === "mirror" && mirror.disabled) || (next === "recap" && recap.disabled)) return;
  chosenPack = packs.value;
  view = next;
  mirror.setAttribute("aria-pressed", String(view === "mirror"));
  recap.setAttribute("aria-pressed", String(view === "recap"));
  stop.disabled = false;
  observer.open(view, packs.value);
}
function resetView() {
  view = undefined;
  mirror.setAttribute("aria-pressed", "false");
  recap.setAttribute("aria-pressed", "false");
  stop.disabled = true;
}
function close(message) {
  resetView();
  observer.stop(message);
}
packs.onchange = () => {
  chosenPack = packs.value;
  updateScopeControls();
  if (view === "recap" || (view === "mirror" && packs.value)) open(view);
  else close("请选择观察范围");
};
mirror.onclick = () => { if (packs.value) open("mirror"); };
recap.onclick = () => open("recap");
stop.onclick = () => close();
window.addEventListener("focus", () => void verifyScope());
window.addEventListener("pagehide", () => {
  scopePageActive = false;
  suspendScope();
});
window.addEventListener("pageshow", event => {
  scopePageActive = true;
  if (event.persisted) void verifyScope();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void verifyScope();
  else suspendScope();
});
setInterval(() => {
  if (!view && !scopeRequest && performance.now() - scopeCheckedAt >= SCOPE_CHECK_INTERVAL_MS) {
    void verifyScope({ background: true });
  }
}, SCOPE_CHECK_INTERVAL_MS);
void verifyScope();
