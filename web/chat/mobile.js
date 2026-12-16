import {
  baseDirectoryUrl, connectRealtime, copyText, createApiClient, el, fmtMoney, generateSyntheticClaimPhoto,
} from "./client.js";

import { caseInfo, stages } from "./case-info.js";
import { isReference, renderEvidence } from "./evidence.js";
import { materials } from "./support.js";

const phone = document.querySelector("#mobile");
const sheet = document.querySelector("#sheet");
const announcement = document.querySelector("#announcement");
const plainApi = createApiClient();
const roleName = { customer: "微信 · 客户", adjuster: "企业微信 · 理赔岗" };
const tileIcon = { quick: "↗", onsite: "◈", night: "☾" };
const store = sessionStorage;
let channel;
let workbenchTimer;
let activeResize;
let generation = 0;
let pendingRefresh = false;
let announceTimer;
const imageUrls = new Map();

function button(label, onClick, variant = "quiet") {
  const node = el("button", `btn btn--${variant}`, label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function announce(message) {
  announcement.textContent = message;
  announcement.classList.add("visible");
  clearTimeout(announceTimer);
  announceTimer = setTimeout(() => announcement.classList.remove("visible"), 3500);
}

function go(url) {
  history.replaceState(null, "", url);
}

function base() {
  return new URL("live.html", baseDirectoryUrl());
}

function sessionKey(roomId, role) {
  return `journey:${roomId}:${role}`;
}

function remember(roomId, role, session) {
  store.setItem(sessionKey(roomId, role), JSON.stringify(session));
}

function load(roomId, role) {
  const raw = store.getItem(sessionKey(roomId, role));
  return raw ? JSON.parse(raw) : null;
}

function invitation(code) {
  const url = base();
  url.hash = new URLSearchParams({ join: code });
  return url;
}

function restoreUrl(roomId, role) {
  const url = base();
  url.searchParams.set("case", roomId);
  url.searchParams.set("as", role);
  return url;
}

function stop() {
  clearInterval(workbenchTimer);
  activeResize?.disconnect();
  channel?.close();
  channel = null;
  if (sheet.open) sheet.close();
  pendingRefresh = false;
  generation++;
  for (const url of imageUrls.values()) URL.revokeObjectURL(url);
  imageUrls.clear();
  return generation;
}

function top(left, title, right) {
  const header = el("header", "bar glass");
  header.append(left ?? el("span", "brand-mark", "✳"), el("span", "bar-title", title), right ?? el("span"));
  return header;
}

function actionLink(text, href, variant = "quiet") {
  const node = el("a", `btn btn--${variant}`, text);
  node.href = href;
  return node;
}

function openSheet(title, content, view = "") {
  sheet.dataset.view = view;
  const header = el("header", "sheet-head");
  const heading = el("h2", "", title);
  heading.id = "sheet-title";
  header.append(heading, button("关闭", () => sheet.close(), "text"));
  sheet.replaceChildren(header, content);
  sheet.scrollTop = 0;
  if (!sheet.open) sheet.showModal();
}

async function join(code) {
  const result = await plainApi("api/join", { method: "POST", json: { joinCode: code } });
  if (!result.journey) {
    const old = new URL("classic.html", base());
    old.hash = new URLSearchParams({ join: code });
    location.replace(old);
    return;
  }
  remember(result.roomId, result.role, result);
  await group(result.roomId, result.role);
}

async function lobby() {
  const current = stop();
  go(base());
  phone.className = "phone phone--lobby";
  const body = el("div", "landing scroll");
  const hero = el("section", "hero");
  hero.append(el("h1", "", "理赔服务管家"));
  hero.append(el("p", "", "选一个案件，从报案走到回访。"));
  const practiceId = crypto.randomUUID();
  const practice = button("双人实时对练", async () => {
    practice.disabled = true;
    try {
      const result = await plainApi("api/journeys", { method: "POST", json: {
        scenario: "onsite", requestId: practiceId, collision: "single",
        safe: true, injury: false, drivable: true, rescue: false,
      } });
      if (current !== generation) return;
      remember(result.roomId, "customer", result.customer);
      remember(result.roomId, "adjuster", result.adjuster);
      await group(result.roomId, "customer");
    } catch (error) {
      announce(error.message);
      practice.disabled = false;
    }
  }, "secondary");
  hero.append(practice, el("small", "", "合成单方车损 · 现场安全、无人伤。发起人可切换演练角色，从群详情邀请另一人扮演理赔岗。仅使用合成信息。"));
  body.append(hero);
  const recent = JSON.parse(store.getItem("journey:rooms") || "[]")
    .filter(item => load(item.roomId, item.role));
  if (recent.length) {
    const history = el("details", "history-panel glass");
    history.append(el("summary", "", "继续已有案件"));
    const links = el("div", "history-links");
    for (const item of recent) {
      links.append(button(`继续${item.title} · ${item.caseId}`, () => group(item.roomId, item.role), "secondary"));
    }
    history.append(links);
    body.append(history);
  }
  const cards = el("section", "case-list");
  cards.setAttribute("aria-label", "选择理赔案件");
  body.append(cards);

  const joinForm = el("form", "join-row");
  const code = el("input");
  code.setAttribute("aria-label", "入群口令");
  code.placeholder = "输入入群口令";
  code.maxLength = 6;
  code.autocomplete = "off";
  const submit = el("button", "btn btn--secondary", "加入专属群");
  joinForm.append(code, submit);
  joinForm.addEventListener("submit", async event => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await join(code.value.trim());
    } catch (error) {
      announce(error.message);
    } finally {
      submit.disabled = false;
    }
  });
  body.append(joinForm, actionLink("专项群角色对练", new URL("classic.html", base()), "text"));
  phone.replaceChildren(top(actionLink("‹ 首页", "./", "text"), "实时交互体验", el("span", "tag", "合成数据")), body);
  try {
    const { scenarios } = await plainApi("api/journeys");
    if (current !== generation) return;
    for (const scenario of scenarios) {
      const card = button("", () => report(scenario), "case");
      card.dataset.scenario = scenario.id;
      const copy = el("span", "case-copy");
      copy.append(el("strong", "", scenario.title), el("small", "", scenario.summary));
      card.append(el("span", `case-icon case-icon--${scenario.id}`, tileIcon[scenario.id]), copy, el("span", "chevron", "›"));
      cards.append(card);
    }
  } catch (error) {
    cards.append(el("p", "empty", error.message), button("重试", lobby));
  }
}

function choice(name, label, options, selected) {
  const field = el("fieldset", "choice");
  field.append(el("legend", "", label));
  const row = el("div", "choices");
  for (const [value, caption] of options) {
    const option = el("label", "choice-option");
    const input = el("input");
    input.type = "radio";
    input.name = name;
    input.value = value;
    input.required = true;
    input.checked = selected === value;
    option.append(input, el("span", "", caption));
    row.append(option);
  }
  field.append(row);
  return field;
}

function report(scenario) {
  stop();
  const form = el("form", "scroll report");
  const requestId = crypto.randomUUID();
  const night = scenario.id === "night";
  const crest = el("div", "intro");
  crest.append(el("span", "tag", "现场报案"), el("h1", "", scenario.title),
    el("p", "", "遇到人伤或现场危险时，先确保人员安全并寻求人工协助。"));
  const safety = choice("safe", "现场是否安全", [["yes", "已确认安全"], ["no", "需要安全协助"]]);
  const injury = choice("injury", "是否有人受伤", [["no", "无人受伤"], ["yes", "有人受伤"]]);
  const drive = choice("drivable", "车辆能否继续行驶", [["yes", "可行驶"], ["no", "不可行驶"]], night ? "no" : "yes");
  const rescue = choice("rescue", "是否需要救援", [["no", "暂不需要"], ["yes", "申请救援"]], night ? "yes" : "no");
  const fields = el("div", "glass report-fields");
  const triage = el("div");
  triage.append(drive, rescue,
    choice("collision", "事故方数", [["unsure", "待补充"], ["single", "单方"], ["multiple", "多方"]], "unsure"));
  triage.hidden = true;
  fields.append(safety, injury, triage);
  const send = el("button", "btn btn--primary block", "提交报案");
  send.disabled = true;
  form.addEventListener("change", () => {
    const fields = new FormData(form);
    const safetyConfirmed = fields.has("safe") && fields.has("injury");
    triage.hidden = !safetyConfirmed;
    send.disabled = !safetyConfirmed;
  });
  form.append(crest, fields, send);
  phone.replaceChildren(top(button("返回", lobby, "text"), "事故报案", el("span", "tag", "合成数据")), form);
  form.addEventListener("submit", async event => {
    event.preventDefault();
    send.disabled = true;
    try {
      const values = new FormData(form);
      const result = await plainApi("api/journeys", { method: "POST", json: {
        scenario: scenario.id, requestId, collision: values.get("collision"),
        safe: values.get("safe") === "yes", injury: values.get("injury") === "yes",
        drivable: values.get("drivable") === "yes", rescue: values.get("rescue") === "yes",
      } });
      remember(result.roomId, "customer", result.customer);
      remember(result.roomId, "adjuster", result.adjuster);
      await group(result.roomId, "customer");
    } catch (error) {
      announce(error.message);
      send.disabled = false;
    }
  });
}

const clock = new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
const dateTime = new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });

function duration(ms) {
  if (ms === null) return "待完成";
  const second = Math.max(0, Math.floor(ms / 1000));
  if (second < 60) return `${second} 秒`;
  return `${Math.floor(second / 60)} 分 ${second % 60} 秒`;
}

function showProgress(state) {
  const content = el("div", "sheet-content");
  const progress = el("ol", "steps");
  for (const [index, label] of stages.entries()) {
    const item = el("li", index + 1 <= state.stage ? "step-active" : "", label);
    if (index + 1 === state.stage) item.setAttribute("aria-current", "step");
    progress.append(item);
  }
  content.append(progress);
  if (state.elapsed.length) {
    content.append(el("h3", "", "环节时效"));
    const stats = el("dl", "metrics");
    for (const cell of state.elapsed) {
      const value = state.simulated && cell.simulatedMs !== cell.actualMs
        ? `${duration(cell.actualMs)} · 模拟 ${duration(cell.simulatedMs)}`
        : duration(cell.actualMs);
      stats.append(el("dt", "", cell.label), el("dd", "", value));
    }
    content.append(stats);
  }
  content.append(el("h3", "", "时间记录"));
  const timeline = el("ol", "record-list");
  for (const record of state.events) {
    const row = el("li");
    const time = el("time", "", dateTime.format(record.at));
    time.dateTime = new Date(record.at).toISOString();
    row.append(el("span", "", record.label), time);
    if (record.simulatedAt !== record.at) {
      row.append(el("small", "", `模拟 ${dateTime.format(record.simulatedAt)}`));
    }
    timeline.append(row);
  }
  content.append(timeline);
  openSheet("办理进度", content);
}

function billDetails(state, review) {
  const { bill } = state;
  const content = el("div", "sheet-content");
  const billed = bill.items.reduce((total, item) => total + item.amount, 0);
  const deductions = bill.items.reduce((total, item) => total + item.deduction, 0);
  const total = el("div", "bill-total");
  total.append(el("span", "", "最终应赔 · 合成账单"), el("strong", "", fmtMoney(bill.total)),
    el("p", "", `核定 ${fmtMoney(billed)} − 扣减 ${fmtMoney(deductions)} = 应赔 ${fmtMoney(bill.total)}`),
    el("p", "", "付款状态 · " + bill.payment));
  if (state.events.some(event => event.key === "quickConfirm")) {
    total.append(el("small", "", "客户已确认快赔"));
  }
  content.append(total);
  for (const item of bill.items) {
    const row = el("details", "bill-row");
    const title = el("summary", "", item.label + " " + fmtMoney(item.amount - item.deduction));
    const meta = el("div", "bill-meta");
    meta.append(el("p", "", item.coverage), el("p", "", `核定 ${fmtMoney(item.amount)} · 扣减 ${fmtMoney(item.deduction)}`),
      el("p", "", item.basis));
    row.append(title, meta);
    content.append(row);
  }
  const structured = el("details", "bill-row");
  structured.append(el("summary", "", "查看结构化明细"),
    el("pre", "bill-structured", JSON.stringify({
      currency: "CNY", assessed: billed, deductions, payable: bill.total,
      items: bill.items.map((item) => ({ ...item, payable: item.amount - item.deduction })),
    }, null, 2)));
  content.append(structured);
  if (state.billReview) content.append(el("p", "notice", "账单异议 · " + state.billReview));
  const dispute = state.actions.find(action => action.id === "billReview");
  if (state.role === "customer" && dispute) {
    const ask = button(dispute.label, () => review(dispute, ask), "secondary");
    content.append(ask);
  }
  return content;
}

function workbench(state, retry) {
  const panel = el("section", "workbench");
  panel.setAttribute("aria-label", "理赔岗异常督办");
  panel.append(el("h3", "", "异常督办"), el("p", "muted", "理赔岗 · 本案"));
  if (!state || state.role !== "adjuster") {
    panel.append(el("p", "notice", retry ? "暂时无法读取岗位进展" : "正在读取岗位进展"));
    if (retry) panel.append(button("重试岗位预警", retry, "secondary"));
    return panel;
  }
  const event = key => state.events.find(item => item.key === key);
  const requested = event("human");
  const claimed = event("humanClaim");
  const replied = event("humanReply");
  if (requested) {
    const card = el("article", "workbench-card");
    card.append(el("h4", "", "人工协助"),
      el("p", "workbench-status", replied ? "已有效回复" : claimed ? "已认领，待有效回复" : "等待认领"),
      el("p", "", state.caseId + " · " + stages[state.stage - 1]), el("p", "muted", state.reportLine));
    const execution = state.messages.find(item => item.visibility === "internal" &&
      item.card?.title === "群内规则执行" && item.card.rows?.some(row => row.label === "规则" && row.value === "人工协助"));
    const cause = execution?.card.rows.find(row => row.label === "触发原因");
    if (cause) card.append(el("p", "muted", cause.value));
    const times = el("dl", "workbench-times");
    for (const [label, item] of [["请求人工", requested], ["岗位认领", claimed], ["有效回复", replied]]) {
      const value = item ? el("time", "", dateTime.format(item.at)) : el("span", "muted", "待发生");
      if (item) value.dateTime = new Date(item.at).toISOString();
      const detail = el("dd");
      detail.append(value);
      times.append(el("dt", "", label), detail);
    }
    for (const [label, start, end] of [
      ["请求至认领", requested, claimed], ["认领至有效回复", claimed, replied],
    ]) {
      if (!start) continue;
      const elapsed = el("dd", "", duration((end?.at ?? Date.now()) - start.at));
      if (!end) elapsed.dataset.timingStart = start.at;
      times.append(el("dt", "", label), elapsed);
    }
    card.append(times);
    panel.append(card);
  }
  if (event("low")) {
    const followup = el("article", "workbench-card");
    const labels = { open: "回访问题待跟进", escalated: "已交主管", supervisor: "等待客户确认", closed: "回访已完成" };
    followup.append(el("h4", "", "结案后回访"), el("p", "", labels[state.feedback]));
    panel.append(followup);
  }
  if (!requested && !event("low")) panel.append(el("p", "notice", "暂无异常待办"));
  return panel;
}

async function group(roomId, role) {
  const current = stop();
  const session = load(roomId, role);
  if (!session) return lobby();
  go(restoreUrl(roomId, role));
  phone.className = `phone phone--${role}`;
  const api = createApiClient(() => session.token);
  const endpoint = `api/journeys/${encodeURIComponent(roomId)}`;
  const adjusterSession = load(roomId, "adjuster");
  const adjusterApi = adjusterSession?.token ? createApiClient(() => adjusterSession.token) : null;
  const workbenchKey = `journey:workbench:${roomId}`;
  let boardOpen = role === "adjuster" || Boolean(adjusterSession?.token && store.getItem(workbenchKey));
  let boardState;
  let boardFailed = false;
  let boardVersion = 0;
  const desktop = matchMedia("(min-width: 920px)");
  const stage = el("div", "stage-bar glass");
  const stream = el("div", "scroll stream");
  const messages = el("div", "messages");
  messages.setAttribute("aria-label", "群消息");
  const tasks = el("section", "tasks");
  const shortcuts = el("nav", "shortcuts");
  shortcuts.setAttribute("aria-label", "客户快捷服务");
  shortcuts.hidden = true;
  const overview = el("aside", "overview scroll");
  overview.setAttribute("aria-label", "案件信息");
  overview.hidden = true;
  const form = el("form", "composer glass");
  const input = el("textarea", "composer-input");
  input.placeholder = "在专属群里留言";
  input.setAttribute("aria-label", "群消息");
  input.rows = 1;
  input.maxLength = 800;
  const send = el("button", "btn btn--primary send", "发送");
  form.append(input, send);
  let state;
  let sequence = 0;
  let rendered = 0;
  let talkRequest;
  let sending = false;
  const back = button("‹ 案件", lobby, "text");
  const more = button("群详情", () => showGroupInfo(), "text");
  const heading = top(back, "专属理赔群", more);
  heading.querySelector(".bar-title").append(el("small", "", roleName[role]));
  const suggestions = el("div", "action-grid suggestions");
  stream.append(messages, suggestions);
  phone.replaceChildren(heading, stage, stream, tasks, shortcuts, form, overview);

  function showLatest() {
    if (stream.scrollHeight > stream.clientHeight) stream.scrollTop = stream.scrollHeight - stream.clientHeight;
  }
  stream.addEventListener("load", showLatest, true);
  const resize = new ResizeObserver(showLatest);
  resize.observe(stream);
  activeResize = resize;

  function draft(text) {
    sheet.close();
    if (input.value.trim()) announce("已保留原草稿，请先处理");
    else input.value = text;
    input.focus();
  }

  function serviceView(view) {
    if (view === "references") return renderEvidence(state, role);
    if (view === "materials") return materials(state, takeAction, draft);
    if (view === "workbench") {
      const snapshot = role === "adjuster" ? state : boardState;
      const board = workbench(snapshot, boardFailed ? refreshWorkbench : null);
      if (role === "customer") {
        board.append(button("收起岗位预警", () => {
          boardOpen = false;
          boardState = null;
          boardVersion++;
          store.removeItem(workbenchKey);
          if (sheet.open) sheet.close();
          overview.setAttribute("aria-label", "案件信息");
          renderServices();
        }, "secondary"));
      }
      if (snapshot) {
        const next = snapshot.actions.find(action => action.id === "humanClaim" || action.id === "humanReply");
        if (next && role === "adjuster") {
          const process = button(next.id === "humanClaim" ? "认领当前请求" : "填写并发送有效回复",
            () => takeAction(next, process), "primary");
          board.append(process);
        } else if (next && adjusterApi) {
          board.append(button("切到理赔岗办理", () => group(roomId, "adjuster"), "secondary"));
        }
        board.append(button("查看案件概况", () => openSheet("案件概况", serviceView("case"), "case"), "secondary"));
      }
      return board;
    }
    if (view === "bill") return billDetails(state, takeAction);
    const info = caseInfo(state, role);
    if (state.bill) info.append(button("查看赔款明细", showBill, "secondary"));
    if (role === "customer") info.append(button("填入问题 · 我的案件到哪一步了？", () => draft("我的案件到哪一步了？"), "secondary"));
    return info;
  }

  function showBill() {
    openSheet("赔款明细", serviceView("bill"), "bill");
  }

  function showWorkbench() {
    if (!adjusterApi) return;
    boardOpen = true;
    if (role === "customer" && desktop.matches) store.setItem(workbenchKey, "1");
    if (!desktop.matches) openSheet("岗位预警", serviceView("workbench"), "workbench");
    renderWorkbench();
    void refreshWorkbench();
  }

  function renderWorkbench() {
    if (!boardOpen || !state.joined) return;
    const view = serviceView("workbench");
    overview.setAttribute("aria-label", "理赔岗异常督办");
    overview.replaceChildren(view);
    if (sheet.open && sheet.dataset.view === "workbench") {
      sheet.lastElementChild.replaceWith(serviceView("workbench"));
    }
  }

  async function refreshWorkbench() {
    if (!boardOpen || !state.joined) return;
    if (role === "adjuster") return renderWorkbench();
    if (!adjusterApi) return;
    const version = ++boardVersion;
    try {
      const snapshot = await adjusterApi(endpoint);
      if (current !== generation || version !== boardVersion) return;
      boardState = snapshot.role === "adjuster" && snapshot.roomId === roomId ? snapshot : null;
    } catch {
      if (current !== generation || version !== boardVersion) return;
      boardState = null;
    }
    boardFailed = !boardState;
    renderWorkbench();
  }

  function renderServices() {
    shortcuts.hidden = role !== "customer" || !state.joined;
    overview.hidden = !state.joined;
    if (boardOpen) void refreshWorkbench();
    else if (state.joined) overview.replaceChildren(caseInfo(state, role));
    if (!shortcuts.hidden) {
      const help = state.actions.find(action => action.id === "human");
      const label = state.assigned ? "已接手" : state.handover ? "等待接手" : "转人工";
      const ask = button(label, () => takeAction(help, ask));
      ask.disabled = !help;
      if (help) ask.dataset.action = "human";
      shortcuts.replaceChildren(
        button("查看我的案件", () => openSheet("我的案件", serviceView("case"), "case")),
        button("补传资料", () => openSheet("补传资料", serviceView("materials"), "materials")), ask);
    }
    const view = sheet.dataset.view;
    if (sheet.open && view && view !== "workbench") {
      if (view === "bill") {
        const expanded = [...sheet.querySelectorAll(".bill-row")].map(row => row.open);
        const next = serviceView(view);
        [...next.querySelectorAll(".bill-row")].forEach((row, index) => { row.open = expanded[index]; });
        sheet.lastElementChild.replaceWith(next);
      } else {
        sheet.lastElementChild.replaceWith(serviceView(view));
      }
    }
  }

  function showGroupInfo() {
    if (!state) return;
    const content = el("div", "sheet-content");
    content.append(el("p", "", state.caseId + " · " + state.title), el("p", "muted", state.reportLine));
    const other = role === "customer" ? "adjuster" : "customer";
    const saved = load(roomId, other);
    if (state.joined && adjusterApi) {
      content.append(button("查看岗位预警", () => { sheet.close(); showWorkbench(); }, "secondary"));
    }
    if (role === "adjuster" && state.joined) {
      content.append(button("查看材料质检", () => openSheet("材料质检", serviceView("materials"), "materials"), "secondary"));
    }
    if (saved?.joinCode) {
      const url = invitation(saved.joinCode);
      content.append(button("切到" + roleName[other], () => group(roomId, other), "primary"));
      const link = actionLink("在另一窗口打开" + roleName[other], url, "secondary");
      link.target = "_blank";
      link.rel = "noopener";
      content.append(link, button("复制" + roleName[other] + "入口", async () => {
        announce(await copyText(url.toString()) ? "入口已复制" : "复制失败");
      }), el("p", "muted", "入群口令 " + saved.joinCode));
    }
    openSheet("群详情", content);
  }

  function addImage(parent, meta) {
    const photo = el("button", "photo");
    photo.type = "button";
    photo.setAttribute("aria-label", "查看合成照片");
    const img = el("img");
    img.alt = "合成车损照片";
    img.loading = "lazy";
    photo.append(img);
    parent.append(photo);
    (async () => {
      try {
        if (!imageUrls.has(meta.id)) {
          const data = await api(`api/rooms/${encodeURIComponent(roomId)}/media/${encodeURIComponent(meta.id)}`, { blob: true });
          if (current !== generation) return;
          if (!imageUrls.has(meta.id)) imageUrls.set(meta.id, URL.createObjectURL(data));
        }
        img.src = imageUrls.get(meta.id);
        photo.onclick = () => {
          const large = el("img", "preview-photo");
          large.src = img.src;
          large.alt = img.alt;
          openSheet("合成照片", large);
        };
      } catch {
        photo.replaceChildren(el("span", "", "图片暂不可用"));
      }
    })();
  }

  function messageView(item) {
    const mine = item.senderRole === role;
    const row = el("article", `message ${mine ? "mine" : "peer"} role-${item.senderRole}`);
    const sender = item.visibility === "internal" ? "理赔岗参考 · 客户不可见"
      : item.senderRole === "agent" && item.senderName !== "AI 知识答复" ? "AI 理赔管家" : item.senderName;
    const name = el("span", "sender", sender);
    const at = el("time", "", clock.format(item.createdAt));
    at.dateTime = new Date(item.createdAt).toISOString();
    name.append(at);
    const bubble = el("div", "bubble");
    if (item.body) bubble.append(el("div", "", item.body));
    if (item.card) {
      bubble.append(el("strong", "", item.card.title));
      if (item.card.subtitle) bubble.append(el("p", "", item.card.subtitle));
      if (item.visibility === "internal" && item.card.note) bubble.append(el("small", "muted", item.card.note));
      if (role === "adjuster" && item.visibility === "internal" && item.card.title === "AI 建议回复 · 仅顾问可见") {
        bubble.append(button("填入输入框，核对后发送", () => {
          if (state.handover) return announce("已转人工，请自行核实并回复");
          if (state.messages.at(-1)?.id !== item.id) return announce("已有新消息，请重新核实答复");
          if (input.value.trim()) return announce("请先处理正在编辑的草稿");
          input.value = item.card.subtitle;
          input.focus();
        }, "text"));
      }
    }
    for (const photo of item.mediaMeta || []) addImage(bubble, photo);
    row.append(name, bubble);
    return row;
  }

  function render(next, request) {
    if (current !== generation || request < rendered) return;
    const prior = state;
    state = next;
    rendered = request;
    if (!prior) {
      const history = JSON.parse(store.getItem("journey:rooms") || "[]").filter(item => item.roomId !== roomId);
      history.unshift({ roomId, role, title: state.title, caseId: state.caseId });
      store.setItem("journey:rooms", JSON.stringify(history.slice(0, 6)));
    }
    form.hidden = !state.joined;
    stage.replaceChildren();
    const step = el("span", "stage-label", stages[state.stage - 1]);
    const progress = el("div", "mini-progress");
    for (let index = 1; index <= stages.length; index++) {
      progress.append(el("i", index <= state.stage ? "filled" : ""));
    }
    step.append(progress);
    stage.append(step, button("进度与时间 ›", () => showProgress(state), "text"));

    if (role === "adjuster" && state.joined) {
      const references = button("知识参考与规则", () => openSheet("知识参考与规则", serviceView("references"), "references"), "text");
      stage.insertBefore(references, stage.lastChild);
    }
    const signature = items => items.map(item => item.id + (item.recalledAt || "")).join(" ");
    const changed = !prior || signature(prior.messages) !== signature(state.messages);
    if (changed) {
      const previous = prior?.messages || [];
      const incremental = previous.length <= state.messages.length &&
        signature(previous) === signature(state.messages.slice(0, previous.length));
      if (!incremental) messages.replaceChildren();
      for (const item of state.messages.slice(incremental ? previous.length : 0)) {
        if (!isReference(item)) messages.append(messageView(item));
      }
    }
    suggestions.replaceChildren();
    if (role === "customer" && state.joined && !state.handover && state.messages.length === 1) {
      const choices = state.reportLine.includes("事故方数待补充")
        ? ["单方事故", "多方事故"] : ["我的案件到哪一步了？", "照片要怎么拍？"];
      for (const text of choices) suggestions.append(button(text, () => draft(text), "secondary"));
    }
    tasks.replaceChildren();
    if (!state.joined) {
      const ticket = el("div", "invitation glass");
      ticket.append(el("span", "tag", "报案已受理"), el("h2", "", "企业微信入群邀请"),
        el("p", "", state.title), el("small", "", state.caseId));
      if (role === "adjuster") ticket.append(el("p", "muted", "等待客户接受邀请"));
      tasks.append(ticket);
    }
    if (state.handover) {
      const replied = state.events.some(event => event.key === "humanReply");
      const status = state.assigned
        ? `${state.assigned}已接手，${replied ? "已说明处理安排" : "待说明处理安排"}`
        : "正在等待专属顾问接手";
      tasks.append(el("p", "notice", status));
    }
    if (state.feedback) {
      const feedback = { open: "回访问题待跟进", escalated: "已交主管处理", supervisor: "已收到主管处理结果", closed: "回访已完成" };
      tasks.append(el("p", "notice", feedback[state.feedback]));
    }
    if (state.bill) {
      const card = button("", showBill, "bill");
      card.append(el("span", "", "合成赔款账单"), el("strong", "", fmtMoney(state.bill.total)),
        el("small", "", state.bill.payment + " · 查看明细 ›"));
      tasks.append(card);
      if (state.billReview) tasks.append(el("p", "notice", "账单异议 · " + state.billReview));
    }

    const direct = state.actions.filter(action => action.id !== "human");
    if (direct.length) {
      const panel = el("section", "task-card glass");
      const label = role === "adjuster" ? "群内待办" : "现在可以办理";
      if (state.joined) panel.append(el("strong", "", label));
      const items = el("div", "action-grid");
      for (const item of direct) {
        const first = item.id === "humanReply";
        const task = button(first ? "发送并记录首次有效回应" : item.label, () => {
          if (first && input.value.trim()) return sendMessage(true);
          return takeAction(item, task);
        }, direct.length === 1 ? "primary" : "secondary");
        task.dataset.action = item.id;
        items.append(task);
      }
      panel.append(items);
      tasks.append(panel);
    }
    renderServices();
    stream.hidden = !state.joined;
    const waiting = role === "adjuster" && state.handover && !state.assigned;
    send.disabled = waiting || sending;
    input.placeholder = waiting ? "请先接手群聊，可先输入草稿" :
      state.actions.some(item => item.id === "humanReply") ? "写明下一步后点上方记录，回车仅发消息" : "在专属群里留言";
    if (changed || prior?.stage !== state.stage) showLatest();
  }

  async function reload() {
    const request = ++sequence;
    try {
      const next = await api(endpoint);
      render(next, request);
    } catch (error) {
      if (current !== generation) return;
      announce(error.message);
      if (!state) tasks.append(button("重试加载", reload));
    }
  }

  async function mutate(action, payload) {
    const request = ++sequence;
    const next = await api(endpoint + "/" + action, { method: "POST", json: payload });
    render(next, request);
  }

  const retries = new Map();
  const inFlight = new Set();

  async function takeAction(item, trigger) {
    async function sendAction(note, submit, status) {
      if (inFlight.has(item.id)) return;
      inFlight.add(item.id);
      const fromMaterials = sheet.open && sheet.contains(submit) && sheet.dataset.view === "materials";
      submit.disabled = true;
      if (status) status.textContent = "";
      try {
        let payload = retries.get(item.id);
        if (!payload || payload.note !== note || payload.round !== item.round) {
          payload = { requestId: crypto.randomUUID(), action: item.id, note, round: item.round };
          if (["photo", "rephoto", "clientSupply"].includes(item.id)) {
            payload.photo = await generateSyntheticClaimPhoto({
              label: item.id === "photo" ? "合成近照 · 模拟反光" : "合成清晰近照",
            });
          }
          retries.set(item.id, payload);
        }
        await mutate("actions", payload);
        retries.delete(item.id);
        if (current !== generation) return;
        if (item.note && sheet.contains(submit)) sheet.close();
        if (fromMaterials && sheet.dataset.view === "materials") {
          sheet.close();
          announce(role === "adjuster" ? "材料处理已记录，请查看群内进展"
            : item.id === "clientClaim" ? "已接收清单，可以补传现场照片" : "合成照片已提交，请查看群内进展");
        }
        showLatest();
      } catch (error) {
        if (current !== generation) return;
        if (fromMaterials && sheet.dataset.view === "materials") sheet.close();
        if (status) status.textContent = error.message;
        else announce(error.message);
        if (error.status === 409) void reload();
      } finally {
        inFlight.delete(item.id);
        submit.disabled = false;
      }
    }
    if (!item.note) return sendAction(undefined, trigger);
    const entry = el("form", "sheet-content entry-form");
    const note = el("textarea", "composer-input");
    note.placeholder = item.note;
    note.setAttribute("aria-label", item.note);
    note.value = retries.get(item.id)?.note || "";
    note.required = true;
    note.maxLength = 500;
    const submit = el("button", "btn btn--primary block", "提交");
    const status = el("p", "muted");
    status.setAttribute("role", "status");
    entry.append(note, status, submit);
    entry.onsubmit = event => {
      event.preventDefault();
      void sendAction(note.value, submit, status);
    };
    openSheet(item.label, entry);
  }

  input.addEventListener("keydown", event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!send.disabled) form.requestSubmit();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    void sendMessage(false);
  });

  async function sendMessage(first) {
    const text = input.value.trim();
    if (!text || send.disabled) return;
    if (talkRequest?.text === text && talkRequest.first !== first) {
      announce("上次发送结果未确认，请核对群消息。若未送达，请按原方式重试：" +
        (talkRequest.first ? "发送并记录首次有效回应" : "普通发送"));
      await reload();
      return;
    }
    if (talkRequest?.text !== text) talkRequest = { requestId: crypto.randomUUID(), text, first };
    sending = send.disabled = true;
    try {
      const { requestId } = talkRequest;
      if (talkRequest.first) await mutate("actions", { action: "humanReply", requestId, note: text });
      else await mutate("talk", { text, requestId });
      if (input.value.trim() === text) input.value = "";
      talkRequest = undefined;
      showLatest();
    } catch (error) {
      announce(error.message);
      if (error.status >= 400 && error.status < 500) talkRequest = undefined;
      if (error.status === 409) await reload();
    } finally {
      sending = false;
      send.disabled = role === "adjuster" && state.handover && !state.assigned;
    }
  }

  await reload();
  if (current !== generation) return;
  workbenchTimer = setInterval(() => {
    for (const elapsed of document.querySelectorAll("[data-timing-start]")) {
      elapsed.textContent = duration(Date.now() - Number(elapsed.dataset.timingStart));
    }
  }, 1000);
  channel = connectRealtime({
    api,
    onChanged: () => {
      if (pendingRefresh || current !== generation) return;
      pendingRefresh = true;
      queueMicrotask(() => {
        if (current !== generation) return;
        pendingRefresh = false;
        void reload();
      });
    },
    onStatus: text => { if (text && current === generation) announce(text); },
  });
}

async function start() {
  const url = new URL(location.href);
  if (url.searchParams.has("view") || url.searchParams.has("role")) {
    url.pathname = new URL("classic.html", base()).pathname;
    location.replace(url);
    return;
  }
  const code = new URLSearchParams(url.hash.slice(1)).get("join") || url.searchParams.get("join");
  if (code) {
    go(base());
    try { await join(code); } catch (error) {
      await lobby();
      announce(error.message);
    }
    return;
  }
  const roomId = url.searchParams.get("case");
  const role = url.searchParams.get("as");
  if (roomId && Object.hasOwn(roleName, role)) await group(roomId, role);
  else await lobby();
}

window.addEventListener("pagehide", () => {
  channel?.close();
  clearInterval(workbenchTimer);
});
void start();
