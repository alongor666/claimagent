import {
  baseDirectoryUrl, connectRealtime, copyText, createApiClient, el, fmtMoney, generateSyntheticClaimPhoto,
} from "./client.js";

import { caseInfo, stages } from "./case-info.js";
import { isReference, renderEvidence } from "./evidence.js";
import { proposalCategoryLabel, renderProposalBar } from "./core/proposal-bar.js";
import { renderQualityLedger } from "./core/quality-ledger.js";
import { renderNbaInboxItem, sortByNbaPriority } from "./core/nba-inbox.js";
import { materials } from "./support.js";
import { workOrders } from "./work-orders.js";
import { createClaimOverlay } from "./claim-overlay.js";
import { compactStepWaitLabel, deriveSingleCaseStepView } from "./v4-single-case-steps.js";

const inbox = document.querySelector("#inbox");
const inDesk = Boolean(inbox);
let desk;
const phone = document.querySelector("#mobile");
const sheet = document.querySelector("#sheet");
const announcement = document.querySelector("#announcement");
const overlay = createClaimOverlay(sheet, {
  background: inbox ? [inbox, phone] : [phone],
  fallbackFocus: opener => {
    const name = opener?.dataset.overlayEntry;
    return name && phone.querySelector(`[data-overlay-entry="${CSS.escape(name)}"]`) ||
      (!inDesk || document.body.hasAttribute("data-active")
        ? phone.querySelector("header button, header a") : inbox.querySelector("#rooms button"));
  },
});
const plainApi = createApiClient();
const roleName = { customer: "微信 · 客户", adjuster: "企业微信 · 理赔岗" };
const tileIcon = { quick: "↗", onsite: "◈", night: "☾" };
const store = sessionStorage;
let channel;
let workbenchTimer;
let activeResize;
let activeExperienceObserver;
let onExperienceSheetClose;
let onVisible;
let rememberWorkbenchView;
let unsubscribeInbox;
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
  return new URL(inDesk ? "v3.html" : "live.html", baseDirectoryUrl());
}

// 每个标签页保留发出后仍待核对的稿件，密钥只来自当前已验权的案件会话。
function createMessageDraftStore(storage, roomId, role, keyHex) {
  if (!globalThis.crypto?.subtle || !/^[a-f0-9]{64}$/.test(keyHex ?? "")) return null;
  const slot = `journey:pending-message:${roomId}:${role}`;
  const key = crypto.subtle.importKey("raw", Uint8Array.from(keyHex.match(/../g), byte => parseInt(byte, 16)),
    "AES-GCM", false, ["encrypt", "decrypt"]);
  const unpack = bytes => Uint8Array.from(atob(bytes), char => char.charCodeAt(0));
  const pack = bytes => btoa(String.fromCharCode(...bytes));

  function clear() {
    try { storage.removeItem(slot); } catch { /* 存储被浏览器禁用时，原发送仍可继续。 */ }
  }

  return {
    clear,
    async load() {
      try {
        const raw = storage.getItem(slot);
        if (!raw) return undefined;
        const { iv, body } = JSON.parse(raw);
        const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unpack(iv) }, await key, unpack(body));
        const request = JSON.parse(new TextDecoder().decode(plain));
        if (request?.recoverable !== true || request.first !== false ||
          !/^[a-f0-9-]{36}$/i.test(request.requestId) || typeof request.text !== "string" ||
          !request.text.trim() || request.text.length > 800) {
          clear();
          return undefined;
        }
        return request;
      } catch {
        clear();
        return undefined;
      }
    },
    async save(request) {
      try {
        const iv = crypto.getRandomValues(new Uint8Array(12));
        const plain = new TextEncoder().encode(JSON.stringify(request));
        const body = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await key, plain);
        storage.setItem(slot, JSON.stringify({ iv: pack(iv), body: pack(new Uint8Array(body)) }));
        return true;
      } catch {
        return false;
      }
    },
  };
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
  if (!inDesk) url.searchParams.set("as", role);
  return url;
}

function stop() {
  clearInterval(workbenchTimer);
  activeResize?.disconnect();
  activeExperienceObserver?.disconnect();
  if (onExperienceSheetClose) sheet.removeEventListener("close", onExperienceSheetClose);
  onExperienceSheetClose = undefined;
  if (onVisible) {
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onVisible);
  }
  onVisible = undefined;
  rememberWorkbenchView = undefined;
  unsubscribeInbox?.();
  unsubscribeInbox = undefined;
  channel?.close();
  channel = null;
  if (sheet.open) overlay.close();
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
  overlay.open({ title, content, view, push: sheet.open && sheet.querySelector("#sheet-title")?.textContent !== title });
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
  hero.append(practice, el("small", "", "合成单方车损 · 现场安全、无人伤。发起人可切换演练角色，从接待详情打开同案理赔岗入口。仅使用合成信息。"));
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
  const assigned = recent.filter(item => load(item.roomId, "adjuster"));
  if (assigned.length) {
    const list = el("details", "history-panel glass");
    list.append(el("summary", "", "理赔岗工单 · 我的演练案件"));
    for (const item of assigned) list.append(button(item.caseId + " · " + item.title,
      () => group(item.roomId, "adjuster", "orders"), "secondary"));
    body.append(list);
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
  let requestId = crypto.randomUUID();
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
      if (error.status >= 400 && error.status < 500 && ![401, 403, 408, 409, 425, 429].includes(error.status)) {
        requestId = crypto.randomUUID();
      }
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

const MENTION_AGENTS = [
  ["关心助手", "共情回应与下一节点"],
  ["统筹助手", "首次回应 SLA 与升级"],
  ["查勘助手", "定向补拍与清晰度"],
  ["维修助手", "直赔推荐与自主选择权"],
];
const MENTION_RE = /^@(关心助手|统筹助手|查勘助手|维修助手)[\s:：]+(.+)$/s;

function makeSvgIcon(pathD) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", pathD);
  svg.append(path);
  return svg;
}

const TAB_ICONS = {
  chat: "M4 5h16v11H8l-4 4V5z",
  bill: "M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h6m-6 4h4",
  human: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zm-7 9a7 7 0 0 1 14 0",
  proposal: "M12 3l2.2 4.8L19 10l-4.8 2.2L12 17l-2.2-4.8L5 10l4.8-2.2L12 3zM5 19h14",
  orders: "M6 4h12v16H6zM9 9h6M9 13h6M9 17h3",
  quality: "M12 3l8 4v6c0 4.5-3.4 7.7-8 9-4.6-1.3-8-4.5-8-9V7l8-4zm-3 9l2 2 4-4",
  more: "M12 12h.01M6 12h.01M18 12h.01",
};

function makeTabButton({ tab, label, ariaLabel, iconD, onClick, disabled = false, badgeCount = 0, showDot = false }) {
  const btn = el("button", "btn");
  btn.type = "button";
  btn.dataset.tab = tab;
  btn.dataset.overlayEntry = ariaLabel;
  btn.setAttribute("aria-label", ariaLabel);
  btn.disabled = disabled;
  btn.append(makeSvgIcon(iconD), el("span", "tabbar__label", label));
  if (badgeCount > 0) {
    btn.classList.add("has-badge");
    const badge = el("span", "tabbar__badge", badgeCount > 99 ? "99+" : String(badgeCount));
    badge.setAttribute("aria-hidden", "true");
    btn.append(badge);
  } else if (showDot) {
    btn.classList.add("has-badge");
    const dot = el("span", "tabbar__dot");
    dot.setAttribute("aria-hidden", "true");
    btn.append(dot);
  }
  btn.addEventListener("click", onClick);
  return btn;
}

function billDetails(state, review) {
  const { bill } = state;
  const content = el("div", "sheet-content");
  const billed = bill.items.reduce((total, item) => total + item.amount, 0);
  const deductions = bill.items.reduce((total, item) => total + item.deduction, 0);
  const dualExposure = bill.dualExposure ?? (state.singleCase?.injuryExposure && state.singleCase?.propertyExposure
    ? { propertyExposure: state.singleCase.propertyExposure, injuryExposure: state.singleCase.injuryExposure }
    : null);
  const payload = {
    currency: "CNY",
    assessed: billed,
    deductions,
    payable: bill.total,
    payment: bill.payment,
    items: bill.items.map((item) => ({ ...item, payable: item.amount - item.deduction })),
    ...(dualExposure ? { dualExposure } : {}),
  };
  const jsonText = JSON.stringify(payload, null, 2);

  const tabs = el("div", "bill-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "账单阅读视图");
  const plainTab = el("button", "bill-tab", "白话明细");
  plainTab.type = "button";
  plainTab.setAttribute("role", "tab");
  plainTab.setAttribute("aria-selected", "true");
  const jsonTab = el("button", "bill-tab", "AI 验真 JSON");
  jsonTab.type = "button";
  jsonTab.setAttribute("role", "tab");
  jsonTab.setAttribute("aria-selected", "false");
  tabs.append(plainTab, jsonTab);

  const plainPane = el("div", "sheet-content");
  const total = el("div", "bill-total");
  total.append(
    el("span", "", dualExposure ? "车损线应赔（SYN-INSURED）· 合成账单" : "最终应赔 · 合成账单"),
    el("strong", "", fmtMoney(bill.total)),
    el("p", "", `核定 ${fmtMoney(billed)} − 扣减 ${fmtMoney(deductions)} = 应赔 ${fmtMoney(bill.total)}`),
    el("p", "", "付款状态 · " + bill.payment),
  );
  if (state.events.some(event => event.key === "quickConfirm")) {
    total.append(el("small", "", "客户已确认快赔"));
  }
  plainPane.append(total);
  for (const item of bill.items) {
    const row = el("details", "bill-row");
    const title = el("summary", "", item.label + " " + fmtMoney(item.amount - item.deduction));
    const meta = el("div", "bill-meta");
    meta.append(el("p", "", item.coverage), el("p", "", `核定 ${fmtMoney(item.amount)} · 扣减 ${fmtMoney(item.deduction)}`),
      el("p", "", item.basis));
    row.append(title, meta);
    plainPane.append(row);
  }
  if (dualExposure) {
    const { propertyExposure, injuryExposure } = dualExposure;
    const injuryBlock = el("details", "bill-row");
    injuryBlock.open = true;
    injuryBlock.append(
      el("summary", "", `第三者人伤线（直赔 ${injuryExposure.recipientId}） ${fmtMoney(injuryExposure.totalPayable)}`),
      (() => {
        const meta = el("div", "bill-meta");
        meta.append(
          el("p", "", `伤者身份：${injuryExposure.injuredPartyLabel ?? "对方车辆乘员（第三者）"} · 禁止代位求偿`),
          el("p", "", `医疗及营养费核定 ${fmtMoney(injuryExposure.medicalAndNutritionApproved)}：交强险医疗限额先赔 ${fmtMoney(injuryExposure.compulsoryMedicalPaid)} + 超额 ${fmtMoney(injuryExposure.commercialThirdPartyExcessBase)}×30% 三者险 ${fmtMoney(injuryExposure.commercialThirdPartyMedicalPaid)}`),
          el("p", "", `误工/护理/交通费核定 ${fmtMoney(injuryExposure.lostIncomeNursingTransportApproved)}：交强险伤残限额内全赔 ${fmtMoney(injuryExposure.compulsoryDisabilityPaid)}`),
          el("p", "", `直赔流向：依调解协议 ${injuryExposure.mediationAgreementId ?? "待签署"} 直赔第三者专户 ${injuryExposure.recipientId}（绝不打入被保险人个人账户）`),
          ...(injuryExposure.directPayoutReceipt
            ? [el("p", "", `第三者合成直赔回执：${injuryExposure.directPayoutReceipt.receiptId}`)]
            : []),
          el("p", "", injuryExposure.basis),
        );
        return meta;
      })(),
    );
    const propNote = el("p", "muted",
      `本车车损线（${propertyExposure.recipientId}）：本方 30% ${fmtMoney(propertyExposure.ownShareAmount)} + 对方 70% 代位先行 ${fmtMoney(propertyExposure.subrogationAdvanceAmount)} = ${fmtMoney(propertyExposure.totalPayable)}（追偿台账 ${propertyExposure.subrogationRef ?? "待登记"}）。`);
    plainPane.append(injuryBlock, propNote);
  }

  const jsonPane = el("div", "sheet-content");
  jsonPane.hidden = true;
  const copyJson = button("复制验真 JSON", async () => {
    announce(await copyText(jsonText) ? "验真 JSON 已复制" : "复制失败，请手动选中复制");
  }, "secondary");
  jsonPane.append(
    el("small", "muted", "人机双读 · 供客户本人及客户个人 AI Agent 独立验真"),
    el("pre", "bill-structured bill-json bill-row", jsonText),
    copyJson,
  );

  const selectMode = mode => {
    const isJson = mode === "json";
    plainTab.setAttribute("aria-selected", String(!isJson));
    jsonTab.setAttribute("aria-selected", String(isJson));
    plainPane.hidden = isJson;
    jsonPane.hidden = !isJson;
  };
  plainTab.onclick = () => selectMode("plain");
  jsonTab.onclick = () => selectMode("json");

  content.append(tabs, plainPane, jsonPane);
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
    if (retry) {
      const again = button("重试岗位预警", retry, "secondary");
      again.dataset.overlayFocus = "retry-workbench";
      panel.append(again);
    }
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

async function group(roomId, role, initialView, assigned, leave = lobby, inboxApi = null) {
  const current = stop();
  const ownsOpenSheet = element => Boolean(element && current === generation && sheet.open && sheet.contains(element));
  const session = assigned ?? load(roomId, role);
  if (!session) return lobby();
  const draft = inDesk ? createMessageDraftStore(store, roomId, role, session.draftKey) : null;
  go(restoreUrl(roomId, role));
  phone.className = `phone phone--${role}`;
  const api = createApiClient(() => session.token);
  const endpoint = `api/journeys/${encodeURIComponent(roomId)}`;
  const adjusterSession = inDesk ? (role === "adjuster" ? session : null) : load(roomId, "adjuster");
  const adjusterApi = adjusterSession?.token ? createApiClient(() => adjusterSession.token) : null;
  const workbenchKey = `journey:workbench:${roomId}` + (role === "adjuster" ? ":adjuster" : "");
  let boardState;
  let boardFailed = false;
  let boardVersion = 0;
  let boardFocusAfterResume;
  const stage = el("div", "stage-bar glass");
  let lastStageLabel = null;
  let lastCurrentSubstep = null;
  const stream = el("div", "scroll stream");
  const messages = el("div", "messages");
  messages.setAttribute("aria-label", "群消息");
  const tasks = el("section", "tasks");
  const shortcuts = el("nav", `shortcuts tabbar tabbar--${role}`);
  shortcuts.setAttribute("aria-label", role === "adjuster" ? "员工快捷操作" : "客户快捷服务");
  shortcuts.hidden = true;
  const proposalSlot = el("section", "proposal-slot");
  proposalSlot.hidden = true;
  const proposalPanel = el("section", "proposal-panel proposal-capsule");
  proposalPanel.hidden = true;
  proposalPanel.setAttribute("aria-label", "待批提案胶囊");
  const proposalTrigger = el("button", "proposal-panel__summary");
  proposalTrigger.type = "button";
  const proposalDot = el("span", "proposal-panel__dot");
  proposalDot.setAttribute("aria-hidden", "true");
  const proposalCount = el("span", "proposal-panel__count", "0 待批");
  const proposalSummaryText = el("span", "proposal-panel__text", "安安提案待批");
  const proposalSummaryCta = el("span", "proposal-panel__cta", "查看秒批 ›");
  proposalTrigger.append(proposalDot, proposalCount, proposalSummaryText, proposalSummaryCta);
  proposalPanel.append(proposalTrigger);
  let activeProposalCount = 0;
  let hasActiveProposal = false;
  let editingProposalId = null;
  let expiredDraft = "";
  let recentSend = null;
  let proposalBusy = false;
  const form = el("form", role === "adjuster" ? "composer composer--has-mention glass" : "composer glass");
  const input = el("textarea", "composer-input");
  input.placeholder = "在专属群里留言";
  input.setAttribute("aria-label", "群消息");
  input.rows = 1;
  input.maxLength = 800;
  const send = el("button", "btn btn--primary send", "发送");
  send.disabled = true;
  let mentionTrigger;
  let mentionPalette;
  let mentionItems = [];
  let mentionActiveIndex = 0;
  let mentionRequest = null;
  const setMentionActive = index => {
    if (!mentionItems.length) return;
    mentionActiveIndex = ((index % mentionItems.length) + mentionItems.length) % mentionItems.length;
    mentionItems.forEach((btn, idx) => {
      const active = idx === mentionActiveIndex;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-selected", String(active));
    });
  };
  const hideMentionPalette = () => {
    if (mentionPalette) mentionPalette.hidden = true;
    mentionTrigger?.setAttribute("aria-expanded", "false");
  };
  const openMentionPalette = (initialIndex = 0) => {
    if (!mentionPalette) return;
    mentionPalette.hidden = false;
    mentionTrigger?.setAttribute("aria-expanded", "true");
    setMentionActive(initialIndex);
  };
  const pickMentionAgent = agentName => {
    const raw = input.value;
    const prefix = raw.endsWith("@") ? raw.slice(0, -1).trim() : "";
    input.value = prefix ? `@${agentName} ${prefix}` : `@${agentName} `;
    hideMentionPalette();
    refreshMessageDraft();
    input.focus();
  };
  if (role === "adjuster") {
    mentionTrigger = el("button", "mention-trigger", "@");
    mentionTrigger.type = "button";
    mentionTrigger.dataset.mentionTrigger = "";
    mentionTrigger.setAttribute("aria-label", "呼叫内部协同助手");
    mentionTrigger.setAttribute("aria-haspopup", "menu");
    mentionTrigger.setAttribute("aria-expanded", "false");
    mentionPalette = el("div", "mention-palette");
    mentionPalette.hidden = true;
    mentionPalette.setAttribute("role", "menu");
    mentionPalette.setAttribute("aria-label", "内部协同助手");
    const palHead = el("div", "mention-palette__head");
    const palClose = el("button", "btn btn--text mention-palette__close", "收起");
    palClose.type = "button";
    palClose.onclick = () => {
      hideMentionPalette();
      input.focus();
    };
    palHead.append(el("span", "", "仅内部可见 · 客户不可见"), palClose);
    mentionPalette.append(palHead);
    mentionItems = MENTION_AGENTS.map(([agentName, desc], idx) => {
      const itemBtn = el("button", "btn mention-palette__item");
      itemBtn.type = "button";
      itemBtn.setAttribute("role", "menuitem");
      itemBtn.dataset.mentionAgent = agentName;
      itemBtn.append(el("strong", "", "@" + agentName), el("small", "", desc));
      itemBtn.onmouseenter = () => setMentionActive(idx);
      itemBtn.onclick = () => pickMentionAgent(agentName);
      mentionPalette.append(itemBtn);
      return itemBtn;
    });
    mentionPalette.addEventListener("keydown", event => {
      if (mentionPalette.hidden) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        hideMentionPalette();
        input.focus();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionActive(mentionActiveIndex + 1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionActive(mentionActiveIndex - 1);
      } else if (event.key === "Enter") {
        event.preventDefault();
        const chosen = mentionItems[mentionActiveIndex];
        if (chosen) pickMentionAgent(chosen.dataset.mentionAgent);
      }
    });
    mentionTrigger.onclick = () => {
      if (!mentionPalette) return;
      if (mentionPalette.hidden) openMentionPalette(0);
      else hideMentionPalette();
    };
    form.append(mentionPalette, mentionTrigger, input, send);
  } else {
    form.append(input, send);
  }
  let state;
  let sequence = 0;
  let rendered = 0;
  let talkRequest;
  const workFilter = { value: "all" };
  const workCheckRequests = new Map();
  const workNoteRequests = new Map();
  let workNotePanel;
  const improvementRequests = new Map();
  let sending = false;
  let inFlightSingleStep = null;
  const stepDeckCompactKey = `claim:step-deck-compact:${roomId}:${role}`;
  let stepDeckCompact = false;
  try { stepDeckCompact = store.getItem(stepDeckCompactKey) === "1"; } catch { /* ignore */ }
  const stepDeckHiddenKey = `claim:step-deck-hidden:${roomId}:${role}`;
  let stepDeckHidden = false;
  try { stepDeckHidden = store.getItem(stepDeckHiddenKey) === "1"; } catch { /* ignore */ }
  let stepDeckOpen = false;
  const singleStepRequests = new Map();
  const back = button(inDesk ? "‹ 服务群" : "‹ 案件", leave, "text");
  const more = button("接待详情", () => showGroupInfo(), "text");
  let headerRight = null;
  let headerMore = null;
  let modeCaseBtn = null;
  let modeInboxBtn = null;
  let columnMode = "case";
  const inlineInbox = el("section", "inline-inbox scroll");
  inlineInbox.setAttribute("aria-label", "待办案件队列");
  inlineInbox.hidden = true;
  function renderInlineInbox() {
    if (!inboxApi || role !== "adjuster") return;
    const rooms = sortByNbaPriority(inboxApi.getRooms() || []);
    const urgentCount = rooms.filter(r => Boolean(r.urgent) || [1, 2, 3, 4].includes(Number(r?.nba?.priorityRank))).length;
    const head = el("div", "inline-inbox__head");
    head.append(
      el("h2", "", "待办队列"),
      el("small", "", `${rooms.length} 个案件 · ${urgentCount} 需优先处理`),
    );
    const list = el("div", "inline-inbox__list");
    if (!rooms.length) {
      list.append(el("p", "notice", "当前暂无已分配的待办案件。"));
    } else {
      for (const row of rooms) {
        list.append(renderNbaInboxItem(row, {
          activeRoomId: roomId,
          phaseLabel: inboxApi.phaseLabel ? inboxApi.phaseLabel(row) : "",
          onSelect: target => {
            if (target.roomId === roomId) {
              setColumnMode("case");
              return;
            }
            void inboxApi.selectRoom(target.roomId);
          },
        }));
      }
    }
    inlineInbox.replaceChildren(head, list);
  }
  function setColumnMode(mode) {
    columnMode = mode === "inbox" && role === "adjuster" && inboxApi ? "inbox" : "case";
    const showInbox = columnMode === "inbox";
    modeCaseBtn?.setAttribute("aria-pressed", String(!showInbox));
    modeInboxBtn?.setAttribute("aria-pressed", String(showInbox));
    inlineInbox.hidden = !showInbox;
    stage.hidden = showInbox;
    stream.hidden = showInbox || !state?.joined;
    tasks.hidden = showInbox;
    proposalPanel.hidden = showInbox || !hasActiveProposal;
    sendStatus.hidden = showInbox || !sendStatus.textContent;
    form.hidden = showInbox || !state?.joined;
    shortcuts.hidden = showInbox || !state;
    if (showInbox) renderInlineInbox();
    else showLatest();
  }
  if (role === "adjuster" && inDesk && inboxApi) {
    headerRight = el("div", "case-inbox-switch");
    headerRight.setAttribute("role", "group");
    headerRight.setAttribute("aria-label", "切换本案或待办");
    modeCaseBtn = el("button", "case-inbox-switch__btn", "本案");
    modeCaseBtn.type = "button";
    modeCaseBtn.dataset.columnMode = "case";
    modeCaseBtn.setAttribute("aria-pressed", "true");
    modeCaseBtn.onclick = () => setColumnMode("case");
    modeInboxBtn = el("button", "case-inbox-switch__btn", "待办");
    modeInboxBtn.type = "button";
    modeInboxBtn.dataset.columnMode = "inbox";
    modeInboxBtn.setAttribute("aria-pressed", "false");
    modeInboxBtn.onclick = () => setColumnMode("inbox");
    headerRight.append(modeCaseBtn, modeInboxBtn);
    unsubscribeInbox = inboxApi.onRoomsChange(() => {
      if (current === generation && columnMode === "inbox") renderInlineInbox();
    });
  } else if (role === "customer") {
    headerMore = button("更多", () => showMoreSheet(headerMore), "text");
    headerMore.setAttribute("aria-label", "更多");
    headerMore.dataset.overlayEntry = "更多";
    headerRight = headerMore;
  }
  const heading = top(back, "理赔联系", headerRight);
  const headingLabel = heading.querySelector(".bar-title").firstChild;
  heading.querySelector(".bar-title").append(el("small", "", roleName[role]));
  const suggestions = el("div", "action-grid suggestions");
  const practiceSuggestions = inDesk ? null : el("div", "action-grid suggestions");
  const sendStatus = el("p", "v5-send-status");
  sendStatus.hidden = true;
  sendStatus.setAttribute("role", "status");
  const sendStatusSlot = document.createComment("发送状态原位置");
  stream.append(messages);
  if (practiceSuggestions) stream.append(practiceSuggestions);
  phone.replaceChildren(heading, inlineInbox, stage, stream, tasks, proposalPanel, sendStatusSlot, sendStatus, form, shortcuts);

  function openProposalSheet(opener) {
    if (role !== "adjuster" || !state?.joined) return;
    if (!hasActiveProposal) {
      const empty = el("div", "sheet-content");
      empty.append(el("p", "notice", "当前暂无待批提案。客户触发需人工拍板的场景后，提案胶囊会自动浮现。"));
      overlay.open({ title: "协同建议提案", content: empty, view: "proposal", opener });
      return;
    }
    const content = el("div", "sheet-content");
    content.append(proposalSlot);
    overlay.open({ title: "协同建议提案", content, view: "proposal", opener });
  }
  proposalTrigger.addEventListener("click", () => openProposalSheet(proposalTrigger));

  function confirmMessage({ text, choice }, messageId) {
    // 旧版待核对草稿可能保存了改写前的选项。
    recentSend = { choice: choice === text || choice === "" ? choice : messageChoice(text), id: messageId };
    sendStatus.hidden = false;
    sendStatus.textContent = "✅ 已发送";
    sendStatus.dataset.messageId = messageId;
    showLatest();
    if (input.value.trim() === text) input.value = "";
    input.readOnly = false;
    talkRequest = undefined;
    draft?.clear();
  }

  function showMessageComposer(opener) {
    const content = el("div", "sheet-content");
    const effectiveReply = role === "adjuster" && state.actions.some(action => action.id === "humanReply")
      ? button("发送并记录首次有效回应", () => sendMessage(true), "secondary")
      : null;
    if (effectiveReply) {
      effectiveReply.dataset.firstMessageSend = "";
      effectiveReply.disabled = send.disabled;
    }
    // Move the existing editor so both entry points share one draft and one request.
    const editorSlot = document.createComment("消息编辑器原位置");
    form.before(editorSlot);
    content.append(suggestions, form, sendStatus);
    if (effectiveReply) content.append(effectiveReply);
    sheet.addEventListener("close", () => {
      if (editorSlot.isConnected) editorSlot.replaceWith(form);
      if (sendStatusSlot.isConnected) sendStatusSlot.after(sendStatus);
    }, { once: true });
    overlay.open({ title: "发消息", content, view: "message", opener });
  }

  function jumpToMessage(messageId) {
    if (sheet.open) sheet.close();
    const target = messages.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
    if (!target) {
      announce("未在当前消息流中找到对应原话");
      return;
    }
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.classList.add("message--highlighted");
    setTimeout(() => target.classList.remove("message--highlighted"), 2200);
  }

  function showLatest() {
    if (stream.scrollHeight > stream.clientHeight) stream.scrollTop = stream.scrollHeight - stream.clientHeight;
  }
  stream.addEventListener("load", showLatest, true);
  const resize = new ResizeObserver(showLatest);
  resize.observe(stream);
  activeResize = resize;
  const confirmedDisplays = new Set();
  const pendingDisplays = new Map();
  function reportExperienceDisplay(messageId) {
    if (confirmedDisplays.has(messageId)) return Promise.resolve(true);
    if (pendingDisplays.has(messageId)) return pendingDisplays.get(messageId);
    const request = api(endpoint + "/actions", {
      method: "POST", json: { action: "confirmExperienceDisplay", messageId },
    }).then(() => {
      confirmedDisplays.add(messageId);
      return true;
    }).catch(() => false).finally(() => pendingDisplays.delete(messageId));
    pendingDisplays.set(messageId, request);
    return request;
  }
  const displayObserver = inDesk && role === "customer" ? new IntersectionObserver(entries => {
    if (current !== generation || document.hidden || !document.hasFocus() || sheet.open) return;
    for (const entry of entries) {
      const messageId = entry.target.dataset.experienceMessage;
      if (!entry.isIntersecting || entry.intersectionRatio < 0.25 || !entry.target.isConnected ||
          !messageId || confirmedDisplays.has(messageId)) continue;
      void reportExperienceDisplay(messageId).then(accepted => { if (accepted) displayObserver.unobserve(entry.target); });
    }
  }, { threshold: 0.25 }) : null;
  activeExperienceObserver = displayObserver;

  function observeExperienceTargets() {
    if (!displayObserver) return;
    displayObserver.disconnect();
    const targets = new Set((state?.experienceTargets ?? []).filter(item => !item.seen).map(item => item.messageId));
    for (const row of messages.querySelectorAll("[data-experience-message]")) {
      const id = row.dataset.experienceMessage;
      if (targets.has(id) && !confirmedDisplays.has(id)) displayObserver.observe(row);
    }
  }
  if (displayObserver) {
    onExperienceSheetClose = () => { if (current === generation) observeExperienceTargets(); };
    sheet.addEventListener("close", onExperienceSheetClose);
  }

  function openExperienceRating(invitationId) {
    if (!state.actions.some(action => action.id === "good")) return;
    const form = desk.feedbackForm(async payload => {
      await mutate("actions", invitationId ? { ...payload, invitationId } : payload);
      if (current !== generation) return;
      if (ownsOpenSheet(form)) overlay.close();
      announce("谢谢您的反馈");
    });
    openSheet("四项服务体验", form);
  }

  function sendQuick(text) {
    if (sending) return;
    if (editingProposalId || talkRequest) return announce("请先核对当前草稿或待确认发送");
    const existing = input.value.trim();
    if (existing && !messageChoice(existing) && existing !== text) {
      return announce("请先处理正在编辑的草稿");
    }
    if (sheet.dataset.view !== "message") {
      if (inDesk && sheet.open) overlay.close();
      else if (!inDesk) showMessageComposer();
    }
    input.value = text;
    refreshMessageDraft();
    input.focus();
  }

  async function showContact() {
    const url = (role === "customer" && !inDesk ? invitation(session.joinCode) : restoreUrl(roomId, "customer")).toString();
    const content = el("div", "sheet-content");
    const perks = el("ul", "contact-benefits");
    for (const label of ["一键查理赔", "一键验真保单", "一键续保", "一键领取随保单赠送的服务", "专属理赔服务群", "专属 AI 客服"]) {
      perks.append(el("li", "", label));
    }
    const image = el("img", "contact-qr");
    image.alt = "添加专属理赔顾问的演练二维码";
    const link = actionLink("打开添加顾问链接", url, "secondary");
    if (role === "adjuster") {
      link.target = "_blank";
      link.rel = "noopener";
    }
    if (state.singleCase) {
      content.append(el("p", "", "演示名片 · 安心@华安保险"),
        el("p", "muted", "专属理赔管家 · 二维码和链接只打开本案演练页面，客户需使用本场授权账号。"), link);
    } else content.append(el("p", "", "企业微信名片 · 专属理赔管家"),
      el("p", "muted", role === "customer"
        ? "扫描演练二维码或点击链接打开联系页。确认已添加后，等待专属理赔管家发出群邀请。"
        : "将链接发给本案演练客户，客户在原报案浏览器打开。已报案的客户也可直接返回联系页。"),
      perks, el("p", "muted", "添加后从企业微信入口可使用已开通的服务。赠送项目以保单权益为准。此处演练添加流程。"),
      link);
    if (role === "adjuster") content.append(button("复制客户添加链接", async () => {
      announce(await copyText(url) ? "客户添加链接已复制" : "复制失败，请使用二维码");
    }, "secondary"));
    openSheet(state.singleCase ? "添加专属理赔管家 · 合成演练" : "添加专属理赔管家", content);
    try {
      const blob = await plainApi("api/qr", { method: "POST", json: { text: url }, blob: true });
      if (current !== generation || !sheet.contains(content)) return;
      const imageUrl = URL.createObjectURL(blob);
      image.addEventListener("load", () => URL.revokeObjectURL(imageUrl), { once: true });
      image.addEventListener("error", () => URL.revokeObjectURL(imageUrl), { once: true });
      image.src = imageUrl;
      content.append(image);
    } catch {
      if (sheet.contains(content)) content.append(el("p", "muted", "二维码暂不可用，可打开上方链接。"));
    }
  }
  async function showOrders() {
    if (await reload() && current === generation) {
      openSheet("案件工单", serviceView("orders"), "orders");
    }
  }

  async function checkOrders(hours, trigger) {
    if ([...workCheckRequests.values()].some(request => request.sending)) return;
    const request = workCheckRequests.get(hours) ?? { id: crypto.randomUUID() };
    request.sending = trigger.disabled = true;
    workCheckRequests.set(hours, request);
    try {
      await mutate("actions", { action: "checkWorkOrders", hours, requestId: request.id });
      workCheckRequests.delete(hours);
    } catch (error) {
      announce(error.message);
      if (error.status >= 400 && error.status < 500) workCheckRequests.delete(hours);
    } finally {
      request.sending = trigger.disabled = false;
    }
  }

  function noteOrder(row, trigger) {
    const form = el("form", "sheet-content");
    const input = el("textarea", "composer-input");
    input.required = true;
    input.maxLength = 500;
    input.setAttribute("aria-label", "处置进展");
    const status = el("p", "muted");
    status.setAttribute("role", "status");
    const submit = el("button", "btn btn--primary", "保存处置记录");
    form.append(el("p", "", row.title), input, status, submit);

    function renderNoteStatus(message = "") {
      const request = workNoteRequests.get(row.key);
      if (request) input.value = request.payload.note;
      input.readOnly = Boolean(request);
      submit.disabled = Boolean(request?.sending);
      submit.textContent = request?.sending ? "正在保存…" : request ? "重试保存原记录" : "保存处置记录";
      status.textContent = request?.sending ? "正在等待处置记录回执。" : request
        ? "保存结果待核对，请按原内容重试。" : message;
    }

    function visibleNotePanel() {
      return current === generation && workNotePanel?.key === row.key && sheet.open && sheet.contains(workNotePanel.form)
        ? workNotePanel : null;
    }

    form.onsubmit = async event => {
      event.preventDefault();
      const request = workNoteRequests.get(row.key) ?? {
        payload: { action: "noteWorkOrder", key: row.key, note: input.value, requestId: crypto.randomUUID() },
      };
      if (request.sending) return;
      request.sending = true;
      workNoteRequests.set(row.key, request);
      renderNoteStatus();
      try {
        await mutate("actions", request.payload);
      } catch (error) {
        request.sending = false;
        // Rejection of a retry does not determine whether an earlier attempt was saved.
        const rejected = !request.uncertain && (error.status === 400 || error.status === 409);
        if (rejected) workNoteRequests.delete(row.key);
        else request.uncertain = true;
        visibleNotePanel()?.renderNoteStatus(rejected ? error.message + "。可修改后重新保存。" : "");
        if (current === generation) announce(error.message);
        return;
      }
      workNoteRequests.delete(row.key);
      const active = visibleNotePanel();
      if (active?.form === form) {
        overlay.back();
        overlay.replaceContent(serviceView("orders"));
      } else active?.confirmLastNote();
    };
    workNotePanel = {
      key: row.key, form, renderNoteStatus,
      confirmLastNote() {
        input.value = "";
        renderNoteStatus("上一条处置记录已保存，可继续填写。");
      },
    };
    renderNoteStatus();
    trigger.focus({ preventScroll: true });
    openSheet("记录处置进展", form);
  }

  function serviceView(view) {
    if (view === "orders") return workOrders(state, checkOrders, noteOrder, button, workFilter, reportImprovement, runMaterialAction);
    if (view === "references") return renderEvidence(state, role);
    if (view === "profile" && role === "adjuster") {
      const panel = el("div", "sheet-content");
      const list = el("ul");
      for (const item of state.v5Profile ?? []) {
        const row = el("li", "");
        row.append(el("strong", "", item.layer + ". " + item.label + " · " + item.value),
          el("p", "muted", item.source + " · " + clock.format(item.observedAt)));
        list.append(row);
      }
      panel.append(list);
      if (state.repairPreparation) {
        const { vehicleModel, catalogVersion, status, candidates, guidance } = state.repairPreparation;
        panel.append(el("h3", "", "推修备料"), el("p", "", vehicleModel + " · 目录版本 " + catalogVersion),
          el("p", "", status === "ready" ? "适配候选 " + candidates.length + " 个" : "待人工核实车型"));
        if (status === "ready") {
          const shops = el("ul", "record-list");
          shops.setAttribute("aria-label", "合成适配网点");
          for (const candidate of candidates) {
            const row = el("li");
            row.append(el("strong", "", candidate.name), el("span", "muted", "适配品牌 " + candidate.brands.join("、")));
            shops.append(row);
          }
          panel.append(shops);
        }
        panel.append(el("p", "muted", guidance));
      }
      return panel;
    }
    if (view === "materials") return materials(state, takeAction, sendQuick);
    if (view === "workbench") {
      const snapshot = role === "adjuster" ? state : boardState;
      const board = workbench(snapshot, boardFailed ? refreshWorkbench : null);
      if (snapshot) {
        const next = snapshot.actions.find(action => action.id === "humanClaim" || action.id === "humanReply");
        if (next && role === "adjuster") {
          const process = button(next.id === "humanClaim" ? "认领当前请求" : "填写并发送有效回复",
            () => takeAction(next, process), "primary");
          process.dataset.overlayFocus = next.id;
          board.append(process);
        } else if (next && adjusterApi) {
          board.append(button("切到理赔岗办理", () => group(roomId, "adjuster"), "secondary"));
        }
        const openCase = button("查看案件概况", () => {
          openCase.focus({ preventScroll: true });
          openSheet("案件概况", serviceView("case"), "case");
        }, "secondary");
        openCase.dataset.overlayFocus = "workbench-case";
        board.append(openCase);
      }
      return board;
    }
    if (view === "bill") return billDetails(state, takeAction);
    const info = caseInfo(state, role);
    if (state.bill) info.append(button("查看赔款明细", showBill, "secondary"));
    if (role === "customer") info.append(button(
      (inDesk ? "发送" : "准备发送") + " · 我的案件到哪一步了？", () => sendQuick("我的案件到哪一步了？"), "secondary"));
    return info;
  }

  async function reportImprovement(id, evidenceId, trigger) {
    const key = JSON.stringify([id, evidenceId]);
    const request = improvementRequests.get(key) ?? { requestId: crypto.randomUUID(), sending: false };
    if (request.sending) return;
    improvementRequests.set(key, request);
    request.sending = trigger.disabled = true;
    try {
      await mutate("actions", { action: "reportImprovement", id, evidenceId, requestId: request.requestId });
      improvementRequests.delete(key);
    } catch (error) {
      announce(error.message);
      if (error.status >= 400 && error.status < 500) improvementRequests.delete(key);
    } finally {
      request.sending = trigger.disabled = false;
    }
  }

  const materialRequests = new Map();

  async function runMaterialAction(payload, trigger, retryKey) {
    const entry = materialRequests.get(retryKey) ?? { requestId: crypto.randomUUID(), sending: false, receipt: null };
    if (entry.sending) return;
    materialRequests.set(retryKey, entry);
    entry.sending = true;
    if (sheet.open && sheet.contains(trigger) && document.activeElement === trigger) {
      sheet.querySelector("h2")?.focus({ preventScroll: true });
    }
    trigger.disabled = true;
    const isTwoStep = Boolean(payload?.receipt && payload?.reopen);
    let receiptCreated = false;
    try {
      if (isTwoStep) {
        if (!entry.receipt) {
          const receiptRes = await api(endpoint + "/actions", {
            method: "POST",
            json: { ...payload.receipt, requestId: entry.requestId },
          });
          if (current !== generation) return;
          if (!receiptRes?.ok) throw new Error(receiptRes?.error || "补件回执登记失败");
          entry.receipt = receiptRes;
          receiptCreated = true;
        }
        const reopenRes = await api(endpoint + "/actions", {
          method: "POST",
          json: {
            ...payload.reopen,
            evidenceKind: entry.receipt.evidenceKind,
            evidenceId: entry.receipt.evidenceId,
          },
        });
        if (current !== generation) return;
        if (!reopenRes?.ok) throw new Error(reopenRes?.error || "材料诉求重开失败");
        materialRequests.delete(retryKey);
        const reloaded = await reload();
        if (current !== generation) return;
        announce(reloaded ? "已凭新证据重开材料诉求。" : "诉求已重开，但界面刷新失败，请手动刷新确认最新状态。");
        return;
      }
      const body = payload.action === "verifyMaterials" || payload.action === "recordMaterialReopenReceipt"
        ? { ...payload, requestId: entry.requestId }
        : payload;
      const result = await api(endpoint + "/actions", { method: "POST", json: body });
      if (current !== generation) return;
      if (!result?.ok) throw new Error(result?.error || "材料核验操作失败");
      materialRequests.delete(retryKey);
      const reloaded = await reload();
      if (current !== generation) return;
      if (reloaded) {
        const messages = {
          verifyMaterials: "已登记材料核验凭证。",
          resolveMaterialDemand: "已办结该条材料诉求。",
          reopenMaterialDemand: "已凭新证据重开材料诉求。",
          recordMaterialReopenReceipt: "已登记补件回执。",
        };
        announce(messages[payload.action] || "操作已登记。");
      } else {
        announce("操作已登记，但界面刷新失败，请手动刷新确认最新状态。");
      }
    } catch (error) {
      if (current !== generation) return;
      if (error.status === 401) {
        materialRequests.delete(retryKey);
        leave();
        announce(error.message);
        return;
      }
      if (receiptCreated) {
        const reloaded = await reload();
        if (current !== generation) return;
        if (reloaded) {
          materialRequests.delete(retryKey);
          announce("补件回执已登记，但重开失败：" + error.message);
        } else {
          announce("补件回执已登记，但重开及刷新失败：" + error.message + "；可再次点击继续重开。");
        }
        return;
      }
      if (error.status >= 400 && error.status < 500) {
        materialRequests.delete(retryKey);
      }
      announce(error.message || "操作失败，请稍后重试。");
      if (error.status === 403 || error.status === 409) {
        void reload();
      }
    } finally {
      entry.sending = false;
      trigger.disabled = false;
    }
  }

  function showBill() {
    openSheet("赔款明细", serviceView("bill"), "bill");
  }

  function showWorkbench(opener) {
    if (!adjusterApi || !state?.joined) return;
    opener.focus({ preventScroll: true });
    const fromCustomer = role === "customer";
    overlay.open({
      title: "岗位预警", view: "workbench", push: true, opener,
      content: fromCustomer ? resetWorkbench() : serviceView("workbench"),
      resumeContent: fromCustomer ? resumeWorkbench : undefined,
    });
    void refreshWorkbench();
  }

  const workbenchIsOpen = () => sheet.open && sheet.dataset.view === "workbench";

  function resetWorkbench() {
    boardVersion++;
    boardState = undefined;
    boardFailed = false;
    boardFocusAfterResume = undefined;
    return serviceView("workbench");
  }

  function resumeWorkbench() {
    const placeholder = resetWorkbench();
    queueMicrotask(() => {
      if (current !== generation || !workbenchIsOpen() || !sheet.contains(placeholder)) return;
      boardFocusAfterResume = sheet.querySelector("#sheet-title");
      void refreshWorkbench();
    });
    return placeholder;
  }

  async function refreshWorkbench() {
    if (!workbenchIsOpen() || !state?.joined || !adjusterApi) return;
    if (role === "customer") {
      const version = ++boardVersion;
      const snapshot = await adjusterApi(endpoint).catch(() => null);
      if (current !== generation || version !== boardVersion || !workbenchIsOpen()) return;
      boardState = snapshot?.role === "adjuster" && snapshot.roomId === roomId ? snapshot : null;
      boardFailed = !boardState;
    }
    overlay.replaceContent(serviceView("workbench"));
    if (boardFocusAfterResume && document.activeElement === boardFocusAfterResume) {
      sheet.querySelector('[data-overlay-focus="workbench-case"]')?.focus({ preventScroll: true });
    }
    boardFocusAfterResume = undefined;
  }

  function showBillSheetOrEmpty() {
    if (state?.bill) {
      showBill();
      return;
    }
    const empty = el("div", "sheet-content");
    empty.append(
      el("p", "notice", "账单尚未生成。完成查勘与定损核定后，可在此查看白话明细与 AI 验真 JSON。"),
      button("查看我的案件", () => openSheet("我的案件", serviceView("case"), "case"), "secondary"),
    );
    openSheet("账单明细", empty, "bill-empty");
  }

  function showQualitySheetOrEmpty() {
    if (!state?.qualityReview) {
      const empty = el("div", "sheet-content");
      empty.append(el("p", "notice", "当前暂无话术质检记录，产生协同回复与提案后会自动汇总。"));
      openSheet("协同提案与话术质检", empty, "quality-empty");
      return;
    }
    openSheet("协同提案与话术质检", renderQualityLedger({
      proposalStats: state.proposalStats,
      qualityReview: state.qualityReview,
      onJumpMessage: jumpToMessage,
    }));
  }

  function showMoreSheet(opener) {
    if (!state) return;
    const content = el("div", "sheet-content more-sheet-list");
    const addAction = (label, handler, variant = "secondary") => {
      const item = button(label, handler, variant);
      content.append(item);
      return item;
    };
    if (role === "customer") {
      addAction("查看我的案件", () => openSheet("我的案件", serviceView("case"), "case"));
      if (state.joined) addAction("补传资料", () => openSheet("补传资料", serviceView("materials"), "materials"));
      addAction(state.joined ? "群详情" : "接待详情", () => showGroupInfo());
      addAction("进度与时间 ›", () => showProgress(state));
      if (state.packId) addAction("合成资料", () => openSheet("本案体验资料", desk.dossier(state)));
      if (state.actions.some(a => a.id === "good")) {
        addAction("评价本次服务", () => openExperienceRating());
      }
      if (!state.joined || state.contactStatus !== "confirmed") {
        addAction("联系专属管家", () => showContact());
      }
    } else {
      if (state.joined) {
        const composeBtn = addAction("发消息", () => {
          showMessageComposer(opener ?? shortcuts.querySelector('[data-tab="more"]'));
        });
        composeBtn.dataset.overlayEntry = "发消息";
      }
      addAction(state.joined ? "群详情" : "接待详情", () => showGroupInfo());
      if (state.joined) {
        addAction("知识参考与规则", () => openSheet("知识参考与规则", serviceView("references"), "references"));
        if (state.v5Enabled) {
          addAction("四层事实与推修备料", () => openSheet("四层事实与推修备料", serviceView("profile"), "profile"));
        }
        addAction("材料质检", () => openSheet("材料质检", serviceView("materials"), "materials"));
        if (adjusterApi) {
          const warnBtn = addAction("岗位预警", () => showWorkbench(warnBtn));
        }
      }
      addAction("进度与时间 ›", () => showProgress(state));
      if (state.packId) addAction("合成资料", () => openSheet("本案体验资料", desk.dossier(state)));
      if (state.contactStatus !== "confirmed") {
        addAction("企微名片与添加话术", () => showContact());
      }
    }
    addAction("刷新本案", async () => {
      const ok = await reload();
      if (current === generation) announce(ok ? "已刷新本案状态" : "刷新失败，请重试");
    }, "quiet");
    overlay.open({ title: "更多功能", content, view: "more", opener });
  }

  function renderServices() {
    if (workbenchIsOpen()) void refreshWorkbench();
    const entries = [];
    if (role === "customer") {
      const help = state.actions.find(action => action.id === "human");
      const humanLabel = state.assigned ? "已接手" : state.handover ? "等待接手" : "转人工";
      const chatBtn = makeTabButton({
        tab: "chat",
        label: "会话",
        ariaLabel: "发消息",
        iconD: TAB_ICONS.chat,
        disabled: !state.joined,
        onClick: () => showMessageComposer(chatBtn),
      });
      const billBtn = makeTabButton({
        tab: "bill",
        label: "账单",
        ariaLabel: state.bill ? "账单明细" : "账单明细",
        iconD: TAB_ICONS.bill,
        onClick: () => showBillSheetOrEmpty(),
      });
      const humanBtn = makeTabButton({
        tab: "human",
        label: "找人工",
        ariaLabel: humanLabel,
        iconD: TAB_ICONS.human,
        disabled: !state.joined || !help,
        onClick: () => state.v5Enabled ? confirmHandover(humanBtn) : takeAction(help, humanBtn),
      });
      if (help) humanBtn.dataset.action = "human";
      entries.push(chatBtn, billBtn, humanBtn);
    } else {
      const attention = state.workOrders?.filter(item => item.level !== "none").length ?? 0;
      const highRiskCount = state.qualityReview?.highRiskCount ?? 0;
      const proposalBtn = makeTabButton({
        tab: "proposal",
        label: "提案",
        ariaLabel: activeProposalCount ? `待批提案 · ${activeProposalCount} 条` : "待批提案",
        iconD: TAB_ICONS.proposal,
        badgeCount: activeProposalCount,
        onClick: () => openProposalSheet(proposalBtn),
      });
      const ordersBtn = makeTabButton({
        tab: "orders",
        label: "工单",
        ariaLabel: attention ? `案件工单 · ${attention} 项督办` : "案件工单",
        iconD: TAB_ICONS.orders,
        badgeCount: attention,
        onClick: () => showOrders(),
      });
      const qualityBtn = makeTabButton({
        tab: "quality",
        label: "质检",
        ariaLabel: highRiskCount ? `话术质检 · ${highRiskCount} 高风险` : "话术质检",
        iconD: TAB_ICONS.quality,
        showDot: highRiskCount > 0,
        onClick: () => showQualitySheetOrEmpty(),
      });
      const moreBtn = makeTabButton({
        tab: "more",
        label: "更多",
        ariaLabel: "更多",
        iconD: TAB_ICONS.more,
        onClick: () => showMoreSheet(moreBtn),
      });
      entries.push(proposalBtn, ordersBtn, qualityBtn, moreBtn);
    }
    const focusedTab = shortcuts.contains(document.activeElement) ? document.activeElement.dataset.tab : null;
    shortcuts.className = `shortcuts tabbar tabbar--${role}`;
    shortcuts.replaceChildren(...entries);
    shortcuts.hidden = columnMode === "inbox";
    if (focusedTab) entries.find(entry => entry.dataset.tab === focusedTab)?.focus({ preventScroll: true });
    const view = sheet.dataset.view;
    if (sheet.open && view && !["workbench", "message", "more", "proposal", "bill-empty", "quality-empty"].includes(view)) {
      if (view === "bill") {
        const expanded = [...sheet.querySelectorAll("details.bill-row")].map(row => row.open);
        const jsonSelected = sheet.querySelectorAll(".bill-tab")[1]?.getAttribute("aria-selected") === "true";
        const next = serviceView(view);
        [...next.querySelectorAll("details.bill-row")].forEach((row, index) => { row.open = Boolean(expanded[index]); });
        if (jsonSelected) next.querySelectorAll(".bill-tab")[1]?.click();
        overlay.replaceContent(next);
      } else {
        overlay.replaceContent(serviceView(view));
      }
    }
  }

  function showGroupInfo() {
    if (!state) return;
    if (more.isConnected) more.focus({ preventScroll: true });
    const content = el("div", "sheet-content");
    content.append(el("p", "", state.caseId + " · " + state.title), el("p", "muted", state.reportLine));
    const added = state.contactStatus === "confirmed";
    content.append(el("p", "", added ? "企业微信 · 客户已确认添加" :
      state.contactStatus === "offered" ? "企业微信 · 已提供名片，待客户确认" : "企业微信 · 待核对是否已添加"));
    if (!added && role === "adjuster") {
      const card = button("查看企微名片和添加话术", () => showContact(), "secondary");
      content.append(card);
    }
    const other = role === "customer" ? "adjuster" : "customer";
    const saved = inDesk ? null : load(roomId, other);
    const warnings = state.joined && adjusterApi
      ? button("查看岗位预警", () => showWorkbench(warnings), "secondary") : null;
    if (warnings) content.append(warnings);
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
    if (!inDesk && role === "adjuster" && state.intake === "invited") {
      const link = actionLink("打开客户群邀请", restoreUrl(roomId, "customer"), "secondary");
      link.target = "_blank";
      link.rel = "noopener";
      content.append(link);
    }
    openSheet(state.joined ? "群详情" : "接待详情", content);
    return warnings;
  }

  function openMessageFeedback(item, trigger) {
    const prior = state.messageFeedback?.[item.id];
    const form = el("form", "sheet-content");
    const label = el("label", "", "态度");
    const select = el("select");
    for (const [value, title] of [["", "仅评论"], ["up", "赞"], ["down", "踩"]]) {
      const option = el("option", "", title);
      option.value = value;
      select.append(option);
    }
    select.value = prior?.sentiment ?? "";
    label.append(select);
    const comment = el("textarea", "composer-input");
    comment.setAttribute("aria-label", "独立评论");
    comment.placeholder = "可填写独立评论，最多 200 字";
    comment.maxLength = 200;
    comment.value = prior?.commentText ?? "";
    const submit = el("button", "btn btn--primary", "保存逐条评价");
    const line = el("p", "muted");
    line.setAttribute("role", "status");
    let attempt;
    form.append(label, comment, submit, line);
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const body = { messageId: item.id, sentiment: select.value || null, comment: comment.value,
        ...(prior && { expectedVersion: prior.version }) };
      const key = JSON.stringify(body);
      if (attempt?.key !== key) attempt = { key, requestId: crypto.randomUUID() };
      submit.disabled = true;
      try {
        await api(endpoint + "/feedback", { method: "POST", json: { ...body, requestId: attempt.requestId } });
        if (current !== generation) return;
        const closeRating = ownsOpenSheet(form);
        if (closeRating) overlay.close();
        let focusMoved = false;
        const recordFocus = () => { focusMoved = true; };
        if (closeRating) document.addEventListener("focusin", recordFocus, { once: true });
        try {
          await reload();
        } finally {
          document.removeEventListener("focusin", recordFocus);
        }
        if (current !== generation) return;
        if (closeRating && !focusMoved && !sheet.open) {
          messages.querySelector(`[data-message-id="${CSS.escape(item.id)}"] .message-feedback`)?.focus({ preventScroll: true });
        }
        announce("逐条评价已保存");
      } catch (error) {
        if (current !== generation) return;
        line.textContent = error.status === 409 ? "评价已更新，请关闭后重新打开。" : error.message;
        if (error.status === 409) await reload();
        else submit.disabled = false;
      }
    };
    sheet.addEventListener("close", () => { if (trigger.isConnected) trigger.focus({ preventScroll: true }); }, { once: true });
    openSheet("评价这条回复", form);
  }

  function messagePresets() {
    if (role === "adjuster") return ["我已接手，下一步核对查勘安排。", "我会先核对材料，再在群里反馈进度。"];
    const regular = inDesk ? ["我的案件到哪一步了？", "照片怎么拍？", "还需要补哪些材料？"]
      : ["我的案件到哪一步了？", "照片要怎么拍？", "我还要补什么资料？"];
    return state?.reportLine?.includes("事故方数待补充") ? ["单方事故", "多方事故", ...regular] : regular;
  }

  function messageChoice(text, presets = messagePresets()) {
    return presets.find(option => option === text) ?? "";
  }

  function refreshSendControls() {
    const awaitingClaim = role === "adjuster" && state?.handover && !state.assigned;
    send.disabled = awaitingClaim || sending || proposalBusy || !input.value.trim();
    const reply = sheet.querySelector("[data-first-message-send]");
    if (reply) reply.disabled = send.disabled;
  }

  function refreshMessageDraft() {
    recentSend = null;
    if (!talkRequest) {
      sendStatus.hidden = true;
      delete sendStatus.dataset.messageId;
    }
    renderSuggestions();
    refreshSendControls();
  }

  function renderSuggestions() {
    suggestions.replaceChildren();
    const practiceFocus = practiceSuggestions?.contains(document.activeElement) && document.activeElement.textContent;
    practiceSuggestions?.replaceChildren();
    if (!state?.joined || editingProposalId) return;
    const presets = messagePresets();
    if (practiceSuggestions && role === "customer" && !state.handover && state.messages.length === 1) {
      for (const text of presets.slice(0, 2)) {
        const entry = button(text, () => sendQuick(text), "secondary");
        entry.dataset.overlayEntry = text;
        practiceSuggestions.append(entry);
        if (practiceFocus === text) entry.focus({ preventScroll: true });
      }
    }
    // 提交事故方数后，原选项可能退出当前办理步骤，已确认的回执仍保留。
    const completedPreset = recentSend?.choice;
    const retired = completedPreset && !presets.includes(completedPreset) ? completedPreset : null;
    const options = [...presets, ...(retired ? [retired] : []), ""];
    const text = input.value.trim();
    const choice = messageChoice(text, presets);
    const draftOwnMessage = () => {
      if (choice) input.value = "";
      refreshMessageDraft();
      input.focus();
    };
    options.forEach((value, index) => {
      const selected = Boolean(text) && choice === value;
      const confirmed = recentSend?.choice === value && recentSend.id;
      const option = button(`${index + 1}. ${value || "自己输入"}` + (confirmed ? " ✅" : ""),
        value ? () => sendQuick(value) : draftOwnMessage, "secondary");
      option.setAttribute("aria-pressed", String(selected));
      option.disabled = sending || proposalBusy || Boolean(talkRequest?.recoverable) || value === retired;
      if (confirmed) option.dataset.sentMessageId = recentSend.id;
      suggestions.append(option);
    });
    if (text) {
      const cancel = button("取消草稿", () => {
        if (talkRequest) return announce("请先核对上次发送结果");
        input.value = "";
        refreshMessageDraft();
        input.focus();
      }, "text");
      cancel.disabled = sending;
      suggestions.append(cancel);
    }
  }

  function archiveProposalDraft() {
    if (!editingProposalId) return;
    if (state?.v5Enabled) {
      expiredDraft = input.value.trim();
      input.value = "";
      talkRequest = undefined;
    }
    editingProposalId = null;
  }

  async function submitProposal(proposalId, resolution) {
    try {
      return await api(endpoint + "/actions", { method: "POST", json: { action: "resolveProposal", proposalId, resolution } });
    } catch (error) {
      if (!state?.v5Enabled || (error.status && error.status < 500)) throw error;
      const receipt = await api(endpoint + "/proposals?proposalId=" + encodeURIComponent(proposalId)).catch(() => null);
      const status = receipt?.proposal?.status;
      if (resolution.action === "prefill" && status === "awaiting_callback") return receipt;
      if (resolution.action === "reject" && status === "rejected") return receipt;
      if (receipt?.sentMessageId && ["approved", "edited_and_sent"].includes(status) &&
          (resolution.action !== "edit_send" || receipt.proposal.finalBody === resolution.editedBody)) return receipt;
      throw error;
    }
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
    row.dataset.messageId = item.id;
    if (displayObserver && !mine && !item.recalledAt) row.dataset.experienceMessage = item.id;
    const sender = item.visibility === "internal" ? "理赔岗参考 · 客户不可见"
      : item.senderRole === "agent" && item.senderName !== "AI 知识答复" ? "安安（AI 理赔管家）"
        : item.senderRole === "adjuster" ? "专属理赔管家" : item.senderName;
    const name = el("span", "sender", sender);
    const at = el("time", "", clock.format(item.createdAt));
    at.dateTime = new Date(item.createdAt).toISOString();
    name.append(at);
    const bubble = el("div", "bubble");
    if (item.body) bubble.append(el("div", "", item.body));
    if (state.v5Enabled && role === "customer" && item.visibility === "all" && !item.recalledAt &&
        ["agent", "adjuster"].includes(item.senderRole)) {
      const report = state.messageFeedback?.[item.id];
      const label = report?.sentiment === "up" ? "已赞 · 修改评价" : report?.sentiment === "down"
        ? "已踩 · 修改评价" : report?.hasComment ? "已评论 · 修改评价" : "评价这条回复";
      const review = button(label, () => openMessageFeedback(item, review), "text");
      review.classList.add("message-feedback");
      bubble.append(review);
    }
    if (displayObserver && state.experienceTargets?.some(target => target.kind === "invitation" && target.messageId === item.id)) {
      bubble.append(button("通过此邀评评价", async () => {
        await pendingDisplays.get(item.id);
        if (current === generation) openExperienceRating(item.id);
      }, "text"));
    }
    if (item.card) {
      bubble.append(el("strong", "", item.card.title));
      if (item.card.subtitle) bubble.append(el("p", "", item.card.subtitle));
      if (item.visibility === "internal" && item.card.note) bubble.append(el("small", "muted", item.card.note));
      if (!state.v5Enabled && role === "adjuster" && item.visibility === "internal" && item.card.title === "AI 建议回复 · 仅顾问可见") {
        bubble.append(button("填入输入框，核对后发送", () => {
          if (state.handover) return announce("已转人工，请自行核实并回复");
          if (state.messages.at(-1)?.id !== item.id) return announce("已有新消息，请重新核实答复");
          if (input.value.trim()) return announce("请先处理正在编辑的草稿");
          input.value = item.card.subtitle;
          refreshMessageDraft();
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
    if (!sending && talkRequest?.recoverable) {
      const receipt = state.messages.find(message => message.senderRole === role && message.clientTxnId === talkRequest.requestId);
      if (receipt) confirmMessage(talkRequest, receipt.id);
    }
    if (!prior && !inDesk) {
      const history = JSON.parse(store.getItem("journey:rooms") || "[]").filter(item => item.roomId !== roomId);
      history.unshift({ roomId, role, title: state.title, caseId: state.caseId });
      store.setItem("journey:rooms", JSON.stringify(history.slice(0, 6)));
    }
    headingLabel.nodeValue = (state.packId ? state.packId+" · " : "") + (state.joined ? "专属理赔群" : "理赔联系");
    more.textContent = state.joined ? "群详情" : "接待详情";
    form.hidden = columnMode === "inbox" || !state.joined;
    stage.replaceChildren();
    const stageLabel = state.singleCase?.stageLabel ??
      (state.intakeMaterials?.confirmation ? "收单确认（材料齐备待定损）" : stages[state.stage - 1]);
    const step = el("span", "stage-label");
    step.append(el("span", "stage-label__text", stageLabel));
    const stageLabelChanged = stageLabel !== lastStageLabel;
    stage.classList.toggle("stage-bar--single", Boolean(state.singleCase));
    if (stageLabelChanged) {
      lastStageLabel = stageLabel;
      stage.classList.remove("v4-stage-pulse");
      void stage.offsetWidth;
      stage.classList.add("v4-stage-pulse");
    }
    const roleCaption = heading.querySelector(".bar-title small");
    if (role === "adjuster") roleCaption.textContent = "企业微信 · 专属理赔管家";
    const progress = el("div", "mini-progress");
    if (role === "customer") progress.id = "cust-dots";
    progress.setAttribute("role", "img");
    progress.setAttribute("aria-label", `办理进度 ${state.stage} / ${stages.length}`);
    for (let index = 1; index <= stages.length; index++) {
      const classes = [index <= state.stage ? "filled" : "", index === state.stage ? "current" : ""].filter(Boolean).join(" ");
      progress.append(el("i", classes));
    }
    stage.append(step, progress);
    if (state.singleCase && stepDeckHidden) {
      const restoreDeck = el("button", "v4-step-restore", "显示提词");
      restoreDeck.type = "button";
      restoreDeck.dataset.stepDeckShow = "";
      restoreDeck.setAttribute("aria-label", "显示单案步骤提词");
      restoreDeck.onclick = () => {
        stepDeckHidden = false;
        try { store.setItem(stepDeckHiddenKey, "0"); } catch { /* ignore */ }
        if (current === generation && state) render(state, sequence);
      };
      stage.append(restoreDeck);
    }
    const signature = items => items.map(item => item.id + (item.recalledAt || "")).join(" ");
    const reviewsChanged = JSON.stringify(prior?.messageFeedback ?? {}) !== JSON.stringify(state.messageFeedback ?? {});
    const changed = !prior || reviewsChanged || signature(prior.messages) !== signature(state.messages);
    if (changed) {
      const previous = prior?.messages || [];
      const incremental = !reviewsChanged && previous.length <= state.messages.length &&
        signature(previous) === signature(state.messages.slice(0, previous.length));
      if (!incremental) messages.replaceChildren();
      for (const item of state.messages.slice(incremental ? previous.length : 0)) {
        if (!isReference(item)) messages.append(messageView(item));
      }
    }
    observeExperienceTargets();
    renderSuggestions();
    tasks.replaceChildren();
    if (state.packId) {
      if (state.standIn) tasks.append(el("p","flag",(state.standIn === "customer" ? "客户" : "顾问")+"由系统代演 · 真人进入后停止"));
      const step = state.escalations?.at(-1);
      if (step && !state.events.some(e=>e.key==="humanReply")) {
        tasks.append(el("p","flag","演练升级 · 已提醒"+step.target+"（"+step.seconds+" 秒）"));
      }
      const follow = desk.commitment(state,button,openSheet,async (payload, form)=>{
        await mutate("actions",payload);
        if (current !== generation) return;
        if (ownsOpenSheet(form)) overlay.close();
        announce("已发送至本群");
      });
      if (follow) tasks.append(follow);
      if (state.actions.some(a=>a.id==="good")) {
        tasks.append(button("评价本次服务", () => openExperienceRating(), "secondary"));
      }
    }
    if (!state.joined) {
      const ticket = el("div", "invitation glass");
      const title = {
        contact: state.singleCase ? "添加专属理赔管家" : "添加专属理赔顾问",
        contacted: "等待工作人员发出邀请", invited: state.singleCase ? "专属演练群邀请" : "企业微信入群邀请",
      };
      ticket.append(el("span", "tag", "报案已受理"), el("h2", "", title[state.intake] ?? title.invited),
        el("p", "", state.title), el("small", "", state.caseId));
      if (state.contactStatus === "offered") ticket.append(el("p", "muted", "专属理赔管家已提供企业微信名片。"));
      if (state.intake === "contact" && role === "customer") {
        ticket.append(button("查看企微名片和二维码", () => showContact(), "secondary"));
      }
      if (state.intake === "contact" && role === "adjuster") {
        ticket.append(el("p", "muted", "等待客户通过企微名片联系。紧急安全和救援事项可先处理。"));
        ticket.append(button("查看企微名片和添加话术", () => showContact(), "secondary"));
      }
      if (state.intake === "contacted" && role === "adjuster") {
        ticket.append(el("p", "muted", "客户已确认添加。由专属理赔管家建立专属群并邀请客户和数字客服。"));
      }
      if (!state.joined && state.intake === "invited") {
        ticket.append(el("p", "muted", state.singleCase ? "邀请人：安心@华安保险 · 群成员：客户、专属理赔管家与安安 Agent。"
          : "邀请人：专属理赔管家 · 群成员：客户、专属理赔管家和理赔数字客服。"));
        if (role === "adjuster") ticket.append(el("p", "muted", "等待客户接受邀请"));
      }
      tasks.append(ticket);
    }
    if (state.handover) {
      const replied = state.events.some(event => event.key === "humanReply");
      const status = state.assigned
        ? `${state.assigned}已接手，${replied ? "已说明处理安排" : "待说明处理安排"}`
        : "正在等待专属顾问接手";
      tasks.append(el("p", "notice", state.assistanceRequested
        ? status + "。抱歉让您久等了，已提醒同事协助，您无需重新说明。" : status));
    }
    if (state.feedback) {
      const feedback = { open: "回访问题待跟进", escalated: "已交主管处理", supervisor: "已收到主管处理结果", closed: "回访已完成" };
      tasks.append(el("p", "notice", feedback[state.feedback]));
    }
    if (state.bill) {
      const dual = state.bill.dualExposure;
      const card = button("", showBill, "bill");
      card.append(
        el("span", "", dual ? "双 Exposure 合成赔款账单" : "合成赔款账单"),
        el("strong", "", dual
          ? `车损 ${fmtMoney(dual.propertyExposure.totalPayable)} · 人伤直赔 ${fmtMoney(dual.injuryExposure.totalPayable)}`
          : fmtMoney(state.bill.total)),
        el("small", "", state.bill.payment + " · 查看明细 ›"),
      );
      tasks.append(card);
      if (state.billReview) tasks.append(el("p", "notice", "账单异议 · " + state.billReview));
    }
    if (state.singleCase && !stepDeckHidden) {
      const details = state.singleCase;
      const stepDeck = renderSingleCaseStepDeck();
      if (stepDeck) tasks.append(stepDeck);
      if (details.stageLabel) tasks.append(el("p", "notice v4-demo-notice", "本案当前 · " + details.stageLabel));
      if (details.injuryCase) {
        const ic = details.injuryCase;
        tasks.append(el("p", "notice v4-demo-notice", "口径与合成声明 · 分流沿用单一总估损口径（见 ADR 0005） · 全程合成演练"));
        if (ic.dispatch?.dispatchId) {
          tasks.append(el("p", "notice v4-demo-notice", `双岗合成派单 · ${ic.dispatch.dispatchId}（${ic.dispatch.onsiteSurveyor} + ${ic.dispatch.injurySpecialist}）`));
        }
        if (ic.liability?.docId) {
          tasks.append(el("p", "notice v4-demo-notice",
            `合成事故认定书 · ${ic.liability.docId}` + (ic.liability.determination ? ` · ${ic.liability.determination}` : "")));
        }
        if (ic.subrogation?.subrogationId) {
          tasks.append(el("p", "notice v4-demo-notice", `车损 70% 代位回执 · ${ic.subrogation.subrogationId}（先行 ¥${ic.subrogation.advanceAmount}）`));
        }
        if (ic.custody?.custodyId) {
          tasks.append(el("p", "notice v4-demo-notice", `人伤无忧托管授权 · ${ic.custody.custodyId}`));
        }
        if (ic.hospitalVisit?.visitId) {
          tasks.append(el("p", "notice v4-demo-notice", `模拟医院探视 · ${ic.hospitalVisit.visitId}（${ic.hospitalVisit.hospitalName}）`));
        }
        if (ic.medicalBills?.bundleId) {
          tasks.append(el("p", "notice v4-demo-notice", `合成医疗票据组 · ${ic.medicalBills.bundleId}`));
        }
        if (ic.mediation?.agreementId) {
          tasks.append(el("p", "notice v4-demo-notice", `合成调解协议 · ${ic.mediation.agreementId}`));
        }
        if (details.injuryExposure?.directPayoutReceipt?.receiptId) {
          tasks.append(el("p", "notice v4-demo-notice",
            `第三者人伤直赔回执 · ${details.injuryExposure.directPayoutReceipt.receiptId}（${details.injuryExposure.recipientId} · ${fmtMoney(details.injuryExposure.totalPayable)}）`));
        }
      }
      if (details.repairEvidenceId) tasks.append(el("p", "notice v4-demo-notice", "本案合成维修凭证 · " + details.repairEvidenceId));
      if (details.payment) tasks.append(el("p", "notice v4-demo-notice", "模拟付款流水 · " + details.payment.payoutId));
      if (details.receipt) tasks.append(el("p", "notice v4-demo-notice", "匹配的合成到账回执 · " + details.receipt.receiptId));
    }

    const direct = state.actions.filter(action => action.id !== "human");
    if (direct.length) {
      const panel = el("section", "task-card glass");
      const label = role === "adjuster" ? "群内待办" : "现在可以办理";
      if (state.joined) panel.append(el("strong", "", label));
      const items = el("div", "action-grid");
      for (const item of direct) {
        if (item.id === "selectRepairShop" && state.singleCase) {
          const shops = [...state.singleCase.repairShops, { shopId: "independent", name: "自主选择维修机构" }];
          for (const shop of shops) {
            const task = button("确认：" + shop.name, () => takeAction(item, task, undefined, { shopId: shop.shopId }), "secondary");
            task.dataset.action = item.id;
            task.dataset.shopId = shop.shopId;
            items.append(task);
          }
          continue;
        }
        if (state.v5Enabled && ["submitIntakeDocs", "verifyIntakeDocs"].includes(item.id)) {
          for (const [kind, title] of [["driver_license", "驾驶证"], ["vehicle_license", "行驶证"]]) {
            const document = state.intakeMaterials?.documents?.[kind];
            const verify = item.id === "verifyIntakeDocs";
            if (verify ? !document || document.verification : document) continue;
            const task = button((verify ? "核验合成" : "提交合成") + title, () => takeAction(item, task, kind), "secondary");
            task.dataset.action = item.id;
            task.dataset.documentKind = kind;
            items.append(task);
          }
          continue;
        }
        const first = item.id === "humanReply";
        const label = state.v5Enabled && item.id === "photo" ? "提交合成全景和近照"
          : state.v5Enabled && item.id === "rephoto" ? "补提交清晰近照"
            : first ? "发送并记录首次有效回应" : item.label;
        const task = button(label, () => {
          if (first && input.value.trim()) return sendMessage(true);
          return takeAction(item, task);
        }, direct.length === 1 ? "primary" : "secondary");
        task.dataset.action = item.id;
        items.append(task);
      }
      panel.append(items);
      tasks.append(panel);
    }
    const activeProposals = role === "adjuster" && state.joined
      ? (state.proposals || []).filter((p) => p.status === "pending" || p.status === "awaiting_callback")
      : [];
    const activeProposal = activeProposals[0] || null;
    activeProposalCount = activeProposals.length;
    hasActiveProposal = Boolean(activeProposal);
    renderServices();
    if (role === "adjuster" && state.joined) {
      if (activeProposal) {
        proposalCount.textContent = `${activeProposalCount} 待批`;
        proposalPanel.dataset.pendingCount = String(activeProposalCount);
        proposalSummaryText.textContent = activeProposal.status === "awaiting_callback"
          ? "提案已回填 · 等待演练回执确认"
          : `${proposalCategoryLabel(activeProposal.category)} · ${activeProposal.intentSummary}`;
      } else {
        delete proposalPanel.dataset.pendingCount;
      }
      if (editingProposalId && activeProposal?.id !== editingProposalId) archiveProposalDraft();
      renderProposalBar(proposalSlot, {
        proposal: activeProposal,
        busy: proposalBusy || sending,
        editing: Boolean(activeProposal && editingProposalId === activeProposal.id),
        allowPrefill: state.v5Enabled === true,
        allowSimulatedCallback: state.v5Enabled === true,
        onCopy: state.v5Enabled ? async text => announce(await copyText(text) ? "建议已复制" : "复制失败") : undefined,
        onRewrite: async (proposal, style) => {
          const result = await api(endpoint + "/actions", {
            method: "POST",
            json: { action: "rewriteDraft", text: proposal.suggestedBody, style, proposalId: proposal.id },
          });
          if (!result?.ok || typeof result.rewritten !== "string") {
            throw new Error(result?.error || "改写暂不可用");
          }
          return result.rewritten;
        },
        onResolve: async (proposal, payload) => {
          if (proposalBusy || sending) return;
          proposalBusy = true;
          refreshSendControls();
          const request = ++sequence;
          try {
            const editIsCurrent = state.v5Enabled && editingProposalId === proposal.id;
            const resolution = editIsCurrent && payload.action === "prefill"
              ? { ...payload, editedBody: input.value.trim() } : payload;
            const result = await submitProposal(proposal.id, resolution);
            if (current !== generation) return;
            if (editIsCurrent && payload.action === "reject") archiveProposalDraft();
            else if (editIsCurrent) input.value = "";
            editingProposalId = null;
            if (state.v5Enabled && result?.sentMessageId) {
              recentSend = null;
              sendStatus.hidden = false;
              sendStatus.textContent = "✅ 已发送";
              sendStatus.dataset.messageId = result.sentMessageId;
            }
            if (result?.snapshot) render(result.snapshot, request);
            else await reload();
            if (current !== generation) return;
            const toastText = payload.action === "reject"
              ? "已驳回该提案"
              : payload.action === "prefill"
                ? "已回填至输入框，等待回调确认"
                : payload.action === "confirm_callback"
                  ? "已确认企微入群回调并同步记录"
                  : "提案已采纳并发送";
            announce(toastText);
            showLatest();
          } finally {
            proposalBusy = false;
            if (current === generation && state) {
              refreshSendControls();
            }
          }
        },
        onEditLoad: (proposal) => {
          if (talkRequest?.recoverable || (state.v5Enabled && (input.value.trim() || talkRequest))) {
            return announce("请先处理当前草稿");
          }
          editingProposalId = proposal.id;
          input.value = proposal.suggestedBody;
          if (sheet.open && sheet.dataset.view === "proposal") overlay.close();
          refreshMessageDraft();
          input.focus();
          render(state, sequence);
          announce("已载入提案正文，微调后点击发送将记录改写差异；也可点击“退出微调”恢复普通发言");
        },
        onCancelEdit: () => {
          archiveProposalDraft();
          render(state, sequence);
          announce("已退出提案微调，恢复普通发送");
        },
        onStatus: (msg, meta) => {
          if (current !== generation) return;
          announce(msg);
          if (meta?.stale || meta?.status === 409) {
            archiveProposalDraft();
            void reload();
          }
        },
      });
    } else {
      editingProposalId = null;
      proposalSlot.hidden = true;
      proposalSlot.replaceChildren();
    }
    if (expiredDraft) {
      const draft = el("div", "v5-expired-draft");
      draft.append(el("strong", "", "已退出提案的只读草稿"), el("p", "", expiredDraft),
        button("复制草稿", async () => announce(await copyText(expiredDraft) ? "草稿已复制" : "复制失败"), "text"),
        button("关闭草稿", () => { expiredDraft = ""; render(state, sequence); }, "text"));
      tasks.append(draft);
    }
    proposalPanel.hidden = columnMode === "inbox" || !hasActiveProposal;
    if (!hasActiveProposal && sheet.open && sheet.dataset.view === "proposal") {
      overlay.close();
    }
    stream.hidden = columnMode === "inbox" || !state.joined;
    const waiting = role === "adjuster" && state.handover && !state.assigned;
    refreshSendControls();
    input.placeholder = waiting ? "请先接手群聊，可先输入草稿" :
      state.actions.some(item => item.id === "humanReply") ? "写明下一步后点上方记录" : "在专属群里留言";
    const currentSubstep = tasks.querySelector("[data-v4-step-deck]")?.dataset.currentSubstep ?? null;
    const stepDeckChanged = currentSubstep !== lastCurrentSubstep;
    if (stepDeckChanged) tasks.querySelector(".v4-step-btn--active")?.classList.add("v4-step-pulse");
    lastCurrentSubstep = currentSubstep;
    if (changed || prior?.stage !== state.stage || stageLabelChanged || stepDeckChanged) showLatest();
  }

  async function reload() {
    const request = ++sequence;
    try {
      const next = await api(inDesk && document.hidden ? endpoint + "?peek=1" : endpoint);
      render(next, request);
      return true;
    } catch (error) {
      if (current !== generation) return;
      if (inDesk && (error.status === 401 || error.status === 403)) leave();
      announce(error.message);
      if (!state && current === generation) tasks.append(button("重试加载", reload));
      return false;
    }
  }

  async function mutate(action, payload) {
    const request = ++sequence;
    try {
      const next = await api(endpoint + "/" + action, { method: "POST", json: payload });
      render(next, request);
      return next;
    } catch (error) {
      if (inDesk && current === generation && error.status === 403) {
        // Read the current access decision separately from the rejected action.
        void reload();
      }
      if (inDesk && current === generation && error.status === 401) {
        leave();
        announce(error.message);
      }
      throw error;
    }
  }

  const retries = new Map();
  const inFlight = new Set();

  async function executeSingleCaseStep(step, trigger) {
    if (!state?.singleCase || inFlightSingleStep || sending || proposalBusy) return;
    inFlightSingleStep = step.id;
    trigger.disabled = true;
    render(state, sequence);
    const clearBusy = () => {
      inFlightSingleStep = null;
      if (current === generation && state) render(state, sequence);
    };
    try {
      if (step.kind === "talk") {
        if (input.value.trim()) {
          announce("请先发送或清空输入框中的手写草稿");
          return;
        }
        const key = "talk:" + step.id;
        const requestId = singleStepRequests.get(key) ?? crypto.randomUUID();
        singleStepRequests.set(key, requestId);
        try {
          await mutate("talk", { text: step.presetText, requestId });
          singleStepRequests.delete(key);
          showLatest();
        } catch (error) {
          if (error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)) {
            singleStepRequests.delete(key);
          }
          announce(error.message);
          if (error.status === 409) await reload();
        }
        return;
      }
      if (step.kind === "proposal_approve") {
        const targetCategory = step.proposalCategory ?? "repair_referral";
        const proposal = (state.proposals || []).find(p => p.category === targetCategory && p.status === "pending");
        if (!proposal) {
          announce(targetCategory === "subrogation"
            ? "当前没有待审的代位求偿提案，请查看下方协同提案栏"
            : "当前没有待审的推荐提案，请查看下方协同提案栏");
          return;
        }
        const key = "proposal:" + proposal.id;
        const requestId = singleStepRequests.get(key) ?? crypto.randomUUID();
        singleStepRequests.set(key, requestId);
        proposalBusy = true;
        refreshSendControls();
        const request = ++sequence;
        try {
          const result = await submitProposal(proposal.id, { action: "approve", requestId });
          singleStepRequests.delete(key);
          if (current !== generation) return;
          if (result?.sentMessageId) {
            recentSend = null;
            sendStatus.hidden = false;
            sendStatus.textContent = "✅ 已发送";
            sendStatus.dataset.messageId = result.sentMessageId;
          }
          if (result?.snapshot) render(result.snapshot, request);
          else await reload();
          announce("提案已采纳并发送");
          showLatest();
        } catch (error) {
          if (error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)) {
            singleStepRequests.delete(key);
          }
          announce(error.message);
          if (error.status === 409) await reload();
        } finally {
          proposalBusy = false;
          if (current === generation && state) refreshSendControls();
        }
        return;
      }
      if (step.kind === "human") {
        const key = "human";
        const payload = retries.get(key) ?? { requestId: crypto.randomUUID(), action: key };
        retries.set(key, payload);
        try {
          const snapshot = await mutate("actions", payload);
          if (!snapshot.handover) throw new Error("求助结果待核对，请按原请求重试");
          retries.delete(key);
          announce("已请求人工协助，请等待理赔管家接手");
          showLatest();
        } catch (error) {
          if (error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)) retries.delete(key);
          announce(error.message);
          if (error.status === 409) await reload();
        }
        return;
      }
      if (step.kind === "good_rating") {
        const key = "good";
        const payload = retries.get(key) ?? { requestId: crypto.randomUUID(), action: "good", ratings: [5, 5, 5, 5], note: "" };
        retries.set(key, payload);
        try {
          await mutate("actions", payload);
          retries.delete(key);
          announce("谢谢您的反馈");
          showLatest();
        } catch (error) {
          if (error.status >= 400 && error.status < 500 && ![408, 425, 429].includes(error.status)) retries.delete(key);
          announce(error.message);
          if (error.status === 409) await reload();
        }
        return;
      }
      if (step.kind === "select_shop") {
        const item = state.actions.find(action => action.id === "selectRepairShop");
        if (!item) return announce("当前尚不可选店，请先等待推荐发送");
        const shopId = state.singleCase?.repairShops?.[0]?.shopId ?? "SHOP-SYN-01";
        await takeAction(item, trigger, undefined, { shopId });
        return;
      }
      if (step.kind === "receipt") {
        const item = state.actions.find(action => action.id === "receipt");
        const receiptId = state.singleCase?.settlement?.receiptId;
        if (!item || !receiptId) return announce("正在等待合成结算回执");
        await takeAction(item, trigger, undefined, undefined, { presetReceiptId: receiptId });
        return;
      }
      const item = state.actions.find(action => action.id === step.actionId);
      if (!item) return announce("当前步骤尚未就绪，请等待前置动作完成");
      await takeAction(item, trigger, step.documentKind, undefined,
        step.presetText ? { presetNote: step.presetText } : undefined);
    } finally {
      clearBusy();
    }
  }

  function renderSingleCaseStepDeck() {
    if (stepDeckHidden) return null;
    const view = deriveSingleCaseStepView({
      role,
      awaitingReport: false,
      state,
      inFlightSubstep: inFlightSingleStep,
    });
    if (!view) return null;
    const deckClasses = ["v4-step-deck"];
    if (view.guard) deckClasses.push("v4-step-deck--guard");
    if (stepDeckCompact) deckClasses.push("v4-step-deck--compact");
    const deck = el("section", deckClasses.join(" "));
    deck.dataset.v4StepDeck = "";
    deck.dataset.currentStep = view.currentStepNumber;
    deck.dataset.currentSubstep = view.currentSubstepId;
    if (view.guard) deck.dataset.stepGuard = view.guard;
    deck.setAttribute("aria-label", "单案同步步骤引导");

    const toggleCompact = el("button", "v4-step-toggle", stepDeckCompact ? "展开提词" : "收起提词");
    toggleCompact.type = "button";
    toggleCompact.dataset.stepDeckToggle = "";
    toggleCompact.setAttribute("aria-expanded", String(!stepDeckCompact));
    toggleCompact.onclick = () => {
      stepDeckCompact = !stepDeckCompact;
      try { store.setItem(stepDeckCompactKey, stepDeckCompact ? "1" : "0"); } catch { /* ignore */ }
      if (current === generation && state) render(state, sequence);
    };

    const hideDeck = el("button", "v4-step-toggle v4-step-hide", "隐藏提词");
    hideDeck.type = "button";
    hideDeck.dataset.stepDeckHide = "";
    hideDeck.setAttribute("aria-label", "隐藏单案步骤提词");
    hideDeck.onclick = () => {
      stepDeckHidden = true;
      try { store.setItem(stepDeckHiddenKey, "1"); } catch { /* ignore */ }
      if (current === generation && state) render(state, sequence);
    };

    const prefix = view.stepPrefix ?? "#";
    const total = view.totalStepsCount ?? 26;
    const maxStep = String(total).padStart(2, "0");

    if (stepDeckCompact) {
      deck.append(el("strong", "v4-step-title", `${prefix}${view.currentSubstepId}/${total}`));
      if (view.activeSubstep) {
        const step = view.activeSubstep;
        const quickBtn = button(`点此推进 · ${prefix}${step.id} ${step.label}`, () => void executeSingleCaseStep(step, quickBtn), "primary");
        quickBtn.classList.add("v4-step-btn", "v4-step-btn--active");
        quickBtn.dataset.singleStep = step.id;
        quickBtn.title = `点此推进：${prefix}${step.id} ${step.label}`;
        quickBtn.setAttribute("aria-label", `点此推进 ${prefix}${step.id} ${step.label}`);
        quickBtn.disabled = Boolean(inFlightSingleStep);
        deck.append(quickBtn);
      } else {
        const waitNode = el("span", "v4-step-count", compactStepWaitLabel(view, role, Boolean(inFlightSingleStep)));
        if (view.waitingReason) waitNode.title = view.waitingReason;
        deck.append(waitNode);
      }
      deck.append(toggleCompact, hideDeck);
      return deck;
    }

    const head = el("div", "v4-step-head");
    const headActions = el("span", "v4-step-actions");
    headActions.append(toggleCompact, hideDeck);
    head.append(
      el("strong", "v4-step-title", `单案同步步骤 · ${prefix}${view.currentSubstepId} / ${total}`),
      el("span", "v4-step-count", `已完成 ${view.completedStepsCount} / ${total}`),
      headActions,
    );
    const bar = el("div", "v4-step-bar");
    const fill = el("i", "v4-step-bar-fill");
    fill.style.width = `${Math.round((view.completedStepsCount / total) * 100)}%`;
    bar.append(fill);

    const body = el("div", "v4-step-body");
    if (view.previousItem) {
      body.append(el("span", "v4-step-pill v4-step-item--done", `✓ ${prefix}${view.previousItem.id} ${view.previousItem.label}`));
    }
    if (view.activeSubstep) {
      const step = view.activeSubstep;
      const actionBtn = button(`${prefix}${step.id} ${step.label}`, () => void executeSingleCaseStep(step, actionBtn), "primary");
      actionBtn.classList.add("v4-step-btn", "v4-step-btn--active");
      actionBtn.dataset.singleStep = step.id;
      actionBtn.disabled = Boolean(inFlightSingleStep);
      body.append(actionBtn);
      if (step.presetText) {
        body.append(el("p", "v4-step-preset", `预制${step.kind === "talk" ? "对话" : "备注"}：${step.presetText}`));
      }
      if (step.hint) {
        body.append(el("p", "v4-step-hint", step.hint));
      }
    } else if (view.waitingReason) {
      body.append(el("p", "v4-step-wait", view.waitingReason));
      if (view.currentItem?.hint && view.currentItem.hint !== view.waitingReason) {
        body.append(el("p", "v4-step-hint", view.currentItem.hint));
      }
    }
    if (view.nextItem) {
      body.append(el("span", "v4-step-pill v4-step-item--upcoming", `下一步 ${prefix}${view.nextItem.id} ${view.nextItem.label}`));
    }

    const all = el("details", "v4-step-all");
    all.open = stepDeckOpen;
    all.addEventListener("toggle", () => { stepDeckOpen = all.open; });
    all.append(el("summary", "", `展开全部 ${prefix}01–${prefix}${maxStep} 步骤清单（${view.completedStepsCount}/${total}）`));
    const list = el("ol", "v4-step-list");
    for (const item of view.items) {
      const li = el("li");
      const btn = el("button", `v4-step-item--${item.status}`,
        `${item.status === "done" ? "✓ " : item.status === "active" ? "▶ " : ""}${prefix}${item.id} ${item.label}`);
      btn.type = "button";
      btn.disabled = true;
      btn.dataset.stepItem = item.id;
      btn.dataset.stepStatus = item.status;
      li.append(btn);
      list.append(li);
    }
    all.append(list);

    deck.append(head, bar, body, all);
    return deck;
  }

  function confirmHandover(trigger) {
    const pane = el("div", "sheet-content");
    const confirm = button("确认请求理赔管家", async () => {
      if (confirm.disabled) return;
      confirm.disabled = true;
      const key = "human";
      const payload = retries.get(key) ?? { requestId: crypto.randomUUID(), action: key };
      retries.set(key, payload);
      try {
        const snapshot = await mutate("actions", payload);
        if (!snapshot.handover) throw new Error("求助结果待核对，请按原请求重试");
        retries.delete(key);
        if (current !== generation) return;
        if (ownsOpenSheet(pane)) overlay.close();
        announce("已请求人工协助，请等待理赔管家接手");
        showLatest();
      } catch (error) {
        if (current !== generation) return;
        result.textContent = error.message;
        confirm.disabled = false;
      }
    }, "primary");
    const result = el("p", "muted");
    result.setAttribute("role", "status");
    pane.append(el("p", "", "提交后，专属理赔管家将在同一个服务群接手。"),
      confirm, button("取消", () => sheet.close(), "secondary"), result);
    sheet.addEventListener("close", () => {
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
      else shortcuts.querySelector('[data-action="human"]')?.focus({ preventScroll: true });
    }, { once: true });
    openSheet("请求人工协助", pane);
  }

  async function takeAction(item, trigger, documentKind, fields, directOptions) {
    const actionKey = [item.id, documentKind ?? fields?.shopId].filter(Boolean).join(":");
    async function sendAction(note, submit, status, receiptId) {
      if (inFlight.has(actionKey)) return;
      inFlight.add(actionKey);
      // A snapshot can replace material buttons without replacing the displayed layer.
      const materialsHeading = sheet.dataset.view === "materials" && ownsOpenSheet(submit)
        ? sheet.querySelector("#sheet-title") : null;
      submit.disabled = true;
      if (status) status.textContent = "";
      try {
        let payload = retries.get(actionKey);
        if (!payload || payload.note !== note || payload.round !== item.round || payload.receiptId !== receiptId) {
          payload = { requestId: crypto.randomUUID(), action: item.id, note, round: item.round, ...fields,
            ...(receiptId && { receiptId }) };
          if (documentKind) {
            payload.documentKind = documentKind;
            if (item.id === "verifyIntakeDocs") payload.documentId = state.intakeMaterials?.documents?.[documentKind]?.id;
          } else if (item.id === "verifyRepairEvidence") {
            payload.repairEvidenceId = state.singleCase?.repairEvidenceId;
          } else if (item.id === "verifyLiability") {
            payload.docId = state.singleCase?.injuryCase?.liability?.docId;
          } else if (item.id === "confirmSubrogation") {
            if (state.singleCase?.injuryCase?.subrogationAdvisedProposalId) {
              payload.proposalId = state.singleCase.injuryCase.subrogationAdvisedProposalId;
            }
          } else if (item.id === "confirmInjuryCustody") {
            if (state.singleCase?.injuryCase?.custody?.cardId) {
              payload.cardId = state.singleCase.injuryCase.custody.cardId;
            }
          } else if (item.id === "verifyAndBroadcastExpenses") {
            payload.bundleId = state.singleCase?.injuryCase?.medicalBills?.bundleId;
          } else if (item.id === "signMediation") {
            payload.proposalId = state.singleCase?.injuryCase?.mediation?.proposalId;
          } else if (item.id === "confirmRecipient") {
            Object.assign(payload, state.singleCase?.bill);
          } else if (state.v5Enabled && ["photo", "rephoto"].includes(item.id)) {
            payload.visionSample = item.id === "rephoto" || !state.needsRephoto ? "clear" : "glare";
          } else if (item.id === "photo" && state.visionDemo) {
            payload.visionSample = state.needsRephoto ? "glare" : "clear";
          } else if (["photo", "rephoto", "clientSupply"].includes(item.id)) {
            payload.photo = await generateSyntheticClaimPhoto({
              label: item.id === "photo" && state.needsRephoto !== false ? "合成近照 · 模拟反光" : "合成清晰近照",
              view: !state.packId ? undefined : item.id === "clientSupply" ? "现场全景" :
                item.id === "photo" && state.needsRephoto ? "模拟反光" : "清晰近照",
            });
          }
          retries.set(actionKey, payload);
        }
        await mutate("actions", payload);
        retries.delete(actionKey);
        if (current !== generation) return;
        if ((item.note || receiptId) && ownsOpenSheet(submit)) overlay.close();
        if (materialsHeading) {
          if (ownsOpenSheet(materialsHeading)) overlay.close();
          announce(role === "adjuster" ? "材料处理已记录，请查看群内进展"
            : item.id === "clientClaim" ? "已接收清单，可以补传现场照片" : "合成照片已提交，请查看群内进展");
        }
        showLatest();
      } catch (error) {
        if (current !== generation) return;
        if (ownsOpenSheet(materialsHeading)) overlay.close();
        if (status) status.textContent = error.message;
        else announce(error.message);
        if (error.status === 409) void reload();
      } finally {
        inFlight.delete(actionKey);
        submit.disabled = false;
      }
    }
    if (directOptions?.presetReceiptId) {
      return sendAction(undefined, trigger, undefined, directOptions.presetReceiptId);
    }
    if (directOptions?.presetNote !== undefined) {
      return sendAction(directOptions.presetNote, trigger);
    }
    if (item.id === "receipt" && state.singleCase) {
      const receipt = state.singleCase.settlement;
      if (!receipt) return announce("正在等待合成结算回执");
      const entry = el("form", "sheet-content entry-form");
      const detail = el("dl", "metrics settlement-details");
      for (const [label, value] of [
        ["回执编号", receipt.receiptId], ["案号", receipt.caseId], ["付款流水", receipt.payoutId],
        ["账单版本", receipt.billVersion], ["收款方", receipt.recipientId], ["到账金额", fmtMoney(receipt.amount)],
      ]) {
        detail.append(el("dt", "muted", label), el("dd", "", value));
      }
      const select = el("input");
      select.type = "checkbox";
      select.required = true;
      const option = el("label", "choice-option");
      option.append(select, " 1. 选择这份合成回执");
      const submit = el("button", "btn btn--primary block", "核验并登记");
      submit.disabled = true;
      select.addEventListener("change", () => { submit.disabled = !select.checked; });
      const status = el("p", "muted");
      status.setAttribute("role", "status");
      entry.append(el("p", "muted", "来源 · 合成结算模拟器"), detail);
      if (state.singleCase.injuryExposure) {
        entry.append(el("p", "muted",
          `同步直赔说明：核验被保险人车损 ${fmtMoney(receipt.amount)}（${receipt.recipientId}）后，将同步登记第三者人伤 ${fmtMoney(state.singleCase.injuryExposure.totalPayable)} 直赔第三者专户（${state.singleCase.injuryExposure.recipientId}）合成回执。`));
      }
      entry.append(option, status, submit);
      entry.onsubmit = event => {
        event.preventDefault();
        if (select.checked) void sendAction(undefined, submit, status, receipt.receiptId);
      };
      openSheet("核对合成到账回执", entry);
      return;
    }
    if (!item.note) return sendAction(undefined, trigger);
    const entry = el("form", "sheet-content entry-form");
    const note = el("textarea", "composer-input");
    note.placeholder = item.note;
    note.setAttribute("aria-label", item.note);
    note.value = retries.get(actionKey)?.note || "";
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

  input.addEventListener("input", () => {
    refreshMessageDraft();
    if (role === "adjuster" && mentionPalette) {
      if (input.value.endsWith("@")) openMentionPalette(0);
      else hideMentionPalette();
    }
  });
  input.addEventListener("keydown", event => {
    if (role === "adjuster" && mentionPalette && !mentionPalette.hidden) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        hideMentionPalette();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setMentionActive(mentionActiveIndex + 1);
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setMentionActive(mentionActiveIndex - 1);
        return;
      }
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
        event.preventDefault();
        const chosen = mentionItems[mentionActiveIndex];
        if (chosen) pickMentionAgent(chosen.dataset.mentionAgent);
        return;
      }
    }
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
    if (!state || !text || send.disabled || proposalBusy) return;
    const mentionMatch = role === "adjuster" && !first && !editingProposalId ? MENTION_RE.exec(text) : null;
    if (mentionMatch) {
      const [, agent, question] = mentionMatch;
      const questionText = question.trim();
      const mentionKey = `${agent}\n${questionText}`;
      if (mentionRequest?.key !== mentionKey) {
        mentionRequest = { key: mentionKey, requestId: crypto.randomUUID() };
      }
      sending = true;
      hideMentionPalette();
      refreshSendControls();
      try {
        const result = await api(endpoint + "/actions", {
          method: "POST",
          json: { action: "mentionAgent", agent, text: questionText, requestId: mentionRequest.requestId },
        });
        if (current !== generation) return;
        if (!result?.ok) throw new Error(result?.error || "内部协同失败");
        mentionRequest = null;
        input.value = "";
        refreshMessageDraft();
        await reload();
        announce(`已仅内部协同 @${agent}`);
        showLatest();
      } catch (error) {
        if (error.status >= 400 && error.status < 500 && ![401, 403, 408, 409, 425, 429].includes(error.status)) {
          mentionRequest = null;
        }
        if (current === generation) announce(error.message || "内部协同失败");
      } finally {
        sending = false;
        if (current === generation && state) refreshSendControls();
      }
      return;
    }
    if (first && !talkRequest?.first && !state.actions.some(action => action.id === "humanReply")) {
      announce("当前已无待记录的首次有效回应");
      return;
    }
    if (talkRequest?.text === text && talkRequest.first !== first) {
      announce("上次发送结果未确认，请核对群消息。若未送达，请按原方式重试：" +
        (talkRequest.first ? "发送并记录首次有效回应" : "普通发送"));
      await reload();
      return;
    }
    if (talkRequest && talkRequest.text !== text) {
      announce("请恢复上次未确认的草稿，并按原方式重试");
      return;
    }
    if (talkRequest?.text !== text) talkRequest = {
      requestId: crypto.randomUUID(), text, first, choice: messageChoice(text),
      recoverable: !first && !editingProposalId,
    };
    recentSend = null;
    sendStatus.hidden = false;
    sendStatus.textContent = "正在等待消息回执…";
    delete sendStatus.dataset.messageId;
    const active = document.activeElement;
    if (ownsOpenSheet(form) && (active === send || active?.hasAttribute("data-first-message-send"))) {
      sheet.querySelector(".claim-overlay-controls button:last-child")?.focus({ preventScroll: true });
    }
    sending = true;
    refreshSendControls();
    input.readOnly = true;
    renderSuggestions();
    const pending = talkRequest;
    const definitelyRejected = error => error.status >= 400 && error.status < 500 &&
      (!pending.recoverable || ![408, 425, 429].includes(error.status));
    const request = ++sequence;
    let saved = false;
    try {
      if (pending.recoverable && draft) saved = await draft.save(pending);
      if (current !== generation) return;
      const { requestId } = pending;
      let messageId;
      if (role === "adjuster" && editingProposalId && !pending.first) {
        const pid = editingProposalId;
        const result = await submitProposal(pid, { action: "edit_send", editedBody: text, requestId });
        messageId = result?.sentMessageId;
        if (current !== generation) return;
        editingProposalId = null;
        if (result?.snapshot) render(result.snapshot, request);
        else await reload();
      } else {
        const action = pending.first ? "actions" : "talk";
        const payload = pending.first ? { action: "humanReply", requestId, note: text } : { text, requestId };
        let snapshot;
        try {
          snapshot = await mutate(action, payload);
        } catch (error) {
          if (definitelyRejected(error)) throw error;
          snapshot = await api(endpoint + "?peek=1").catch(() => null);
          if (!snapshot?.messages?.some(message => message.clientTxnId === requestId && message.senderRole === role)) throw error;
          render(snapshot, ++sequence);
        }
        messageId = snapshot.messages?.find(message => message.clientTxnId === requestId && message.senderRole === role)?.id;
      }
      if (current !== generation) return;
      if (!messageId) throw new Error("发送结果待核对，请按原草稿重试");
      confirmMessage(pending, messageId);
      showLatest();
    } catch (error) {
      if (current !== generation) return;
      announce(error.message);
      sendStatus.textContent = definitelyRejected(error) ? "发送未完成" : "发送结果待核对，请保留草稿";
      if (pending.recoverable && !saved && !definitelyRejected(error)) {
        sendStatus.textContent += "（当前浏览器未保存，请留在本页）";
      }
      delete sendStatus.dataset.messageId;
      if (error.status === 404 || error.status === 409) archiveProposalDraft();
      if (definitelyRejected(error)) {
        talkRequest = undefined;
        if (pending.recoverable) draft?.clear();
      }
      if (error.status === 409) await reload();
    } finally {
      sending = false;
      input.readOnly = Boolean(talkRequest?.recoverable);
      if (current === generation && state) {
        renderSuggestions();
        refreshSendControls();
      }
    }
  }

  if (inDesk) {
    onVisible = () => {
      if (!document.hidden && current === generation) { observeExperienceTargets(); void reload(); }
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
  }
  const restored = await draft?.load();
  if (current !== generation) return;
  if (restored?.recoverable) {
    talkRequest = restored;
    input.value = restored.text;
    input.readOnly = true;
    sendStatus.hidden = false;
    sendStatus.textContent = "发送结果待核对，请保留草稿";
  }
  await reload();
  if (current !== generation) return;
  if (state && role === "adjuster" && initialView === "orders") showOrders();
  else if (!inDesk && adjusterApi) {
    rememberWorkbenchView = () => {
      if (workbenchIsOpen()) store.setItem(workbenchKey, "1");
      else store.removeItem(workbenchKey);
    };
    if (state?.joined && store.getItem(workbenchKey) === "1") showWorkbench(showGroupInfo());
  }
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
  if (inDesk) {
    desk = await import("./v3-desk.js");
    desk.startDesk({
      open: (r, session, leave, inboxApi) => group(r.roomId, r.role, null, session, leave, inboxApi),
      close: () => { stop(); phone.replaceChildren(); },
      openSheet,
      renderLedger: extras => renderQualityLedger(extras),
    });
    return;
  }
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
  rememberWorkbenchView?.();
  channel?.close();
  clearInterval(workbenchTimer);
});
void start();
