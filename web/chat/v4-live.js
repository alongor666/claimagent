// 只投影已获准的合成演练事件，不复刻客户或顾问的聊天窗口。
import { el } from "./client.js";

const intervalMs = 5000;
const freshnessMs = 6000;
const requestMs = 4000;
const roles = { customer: "客户", adjuster: "顾问", agent: "理赔数字客服", system: "系统" };
const simulation = new Set(["后台模拟", "客户代演", "顾问代演"]);
const customerEvents = {
  contacted: "确认已添加顾问",
  joined: "接受邀请并入群",
  self: "确认自助查勘",
  requestOnsite: "申请现场查勘",
  photo: "首次提交合成照片",
  photoCheck: "预设影像预检：近照反光，仅补一张",
  rephoto: "补一张合成清晰近照",
  photoConfirmed: "查勘确认材料齐全",
  human: "提出人工接手请求",
  bill: "收到合成账单",
  closed: "合成演练结案",
};
const deskEvents = {
  groupCreated: "发出入群邀请",
  firstReply: "发送首次人工回应",
  photoCheck: "记录预设影像预检结果",
  rephoto: "收到合成补拍材料",
  onsite: "演练岗位确认查勘",
  photoConfirmed: "确认照片材料齐全",
  plan: "演练岗位确认修换依据",
  assessment: "提交核损",
  approved: "演练岗位确认核损通过",
  humanClaim: "认领人工接手",
  humanReply: "发送处理安排",
  receipt: "录入合成到账回执",
};
const time = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const millis = value => Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
const badge = ({ simulatedBy }) => simulation.has(simulatedBy) ? simulatedBy : "";

function caseSnapshot(payload, pack) {
  if (!millis(payload?.asOf) || !Array.isArray(payload.cases)) return null;
  const rows = payload.cases.filter(row => row?.id === pack);
  if (rows.length !== 1) return null;
  const [{ events, promises }] = rows;
  if (!Array.isArray(events) || !events.length || !Array.isArray(promises)) return null;
  if (!events.every(event => Number.isSafeInteger(event?.at) && event.at >= 0 &&
    event.at <= payload.asOf && typeof event.key === "string" && Object.hasOwn(roles, event.role) &&
    (event.round === undefined || Number.isSafeInteger(event.round)) &&
    (event.simulatedBy === undefined || simulation.has(event.simulatedBy)))) return null;
  if (!promises.every(promise => millis(promise?.dueAt) && (promise.sentAt === null ||
    (millis(promise.sentAt) && promise.sentAt <= payload.asOf)) && typeof promise.onTime === "boolean")) return null;
  const [{ key, at, role, round, simulatedBy }] = events;
  return { asOf: payload.asOf, events, promises, signature: JSON.stringify([key, at, role, round, simulatedBy]) };
}

function eventRows(items, names) {
  const rows = items.filter(event => Object.hasOwn(names, event.key)).slice(-8).reverse();
  return rows.map(event => {
    const standIn = badge(event) || (event.role === "adjuster" && event.key === "photoConfirmed" ? "演练代岗" : "");
    const role = event.simulatedBy === "后台模拟" ? "演练岗位" : roles[event.role];
    const source = [role, standIn].filter(Boolean).join(" · ");
    const row = el("li");
    row.dataset.event = event.key;
    const name = event.key === "photoCheck" && event.label === "DeepSeek Flash 影像预检：近照反光，仅补一张"
      ? event.label : names[event.key];
    row.append(el("time", "", time.format(event.at)), el("div", "", name), el("small", "", source));
    return row;
  });
}

export function mountLiveStage(section) {
  const form = section.querySelector("form");
  const select = section.querySelector("select");
  const connect = form.querySelector("button");
  const status = section.querySelector('[role="status"]');
  const display = section.querySelector(".live-result");
  const packLabel = section.querySelector(".live-pack");
  const observed = section.querySelector(".live-observed");
  const customer = section.querySelector(".live-customer ol");
  const desk = section.querySelector(".live-desk ol");
  const feedback = section.querySelector(".live-promises ol");
  const focus = section.querySelector(".live-focus");
  const histories = [
    { list: customer, key: "customer", limit: 3, label: "客户历史回执" },
    { list: desk, key: "desk", limit: 3, label: "岗位历史回执" },
    { list: feedback, key: "manager", limit: 1, label: "历史承诺" },
  ];
  for (const history of histories) {
    history.toggle = section.querySelector('[data-timeline="' + history.key + '"]');
    history.toggle.onclick = () => {
      history.expanded = !history.expanded;
      updateHistory(history);
    };
  }
  let active = false;
  let selection;
  let signature;
  let asOf;
  let pending;
  let pollTimer;
  let expiryTimer;

  function updateHistory({ list, limit, label, toggle, expanded = false }) {
    for (const [index, row] of [...list.children].entries()) row.hidden = !expanded && index >= limit;
    toggle.hidden = list.childElementCount <= limit;
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.textContent = (expanded ? "收起" : "查看") + label;
  }

  function clear(message) {
    clearTimeout(pollTimer);
    clearTimeout(expiryTimer);
    const request = pending;
    pending = undefined;
    request?.abort();
    selection = signature = asOf = undefined;
    select.value = "";
    connect.disabled = true;
    display.hidden = true;
    packLabel.textContent = observed.textContent = focus.textContent = "";
    observed.removeAttribute("datetime");
    for (const list of [customer, desk, feedback]) list.replaceChildren();
    for (const history of histories) {
      history.expanded = false;
      updateHistory(history);
    }
    status.textContent = message;
  }

  function render(snapshot) {
    const awaitingReview = snapshot.events.some(event => event.key === "rephoto") &&
      !snapshot.events.some(event => event.key === "photoConfirmed");
    const customerRows = eventRows(snapshot.events, awaitingReview
      ? { ...customerEvents, rephoto: "补一张合成清晰近照 · 待查勘确认" }
      : customerEvents);
    const deskRows = eventRows(snapshot.events, deskEvents);
    customer.replaceChildren(...(customerRows.length ? customerRows : [el("li", "", "等待客户办理事件")]));
    desk.replaceChildren(...(deskRows.length ? deskRows : [el("li", "", "等待岗位办理事件")]));
    feedback.replaceChildren(...snapshot.promises.slice(-3).reverse().map(promise => {
      const row = el("li");
      const result = promise.sentAt === null ? (promise.dueAt <= snapshot.asOf ? "已到期，待反馈" : "等待反馈")
        : (promise.onTime ? "按约发送 " : "逾期补发 ") + time.format(promise.sentAt);
      row.append(el("div", "", time.format(promise.dueAt) + " 前反馈"), el("small", "", result));
      return row;
    }));
    if (!feedback.childElementCount) feedback.append(el("li", "", "暂无反馈约定"));
    for (const history of histories) updateHistory(history);
    const latest = snapshot.events.findLast(event => Object.hasOwn(deskEvents, event.key) || Object.hasOwn(customerEvents, event.key));
    const latestRow = [...deskRows, ...customerRows].find(row => row.dataset.event === latest?.key);
    focus.textContent = latestRow?.querySelector("div")?.textContent ?? "等待办理回执";
    packLabel.textContent = "合成演练 · " + selection + " 组";
    observed.textContent = "服务端观察至 " + time.format(snapshot.asOf) + "（北京时间）";
    observed.dateTime = new Date(snapshot.asOf).toISOString();
    if (status.textContent !== "实时更新中 · 每 5 秒读取") status.textContent = "实时更新中 · 每 5 秒读取";
    display.hidden = false;
    clearTimeout(expiryTimer);
    expiryTimer = setTimeout(() => clear("实时记录已过期，请重新核对并选择。"), freshnessMs);
  }

  async function refresh() {
    if (!active || document.hidden || !selection || pending) return;
    const started = performance.now();
    const request = new AbortController();
    pending = request;
    const timeout = setTimeout(() => request.abort(), requestMs);
    try {
      const response = await fetch("api/v3/quality?view=manager", {
        method: "GET", credentials: "same-origin", cache: "no-store", redirect: "manual", signal: request.signal,
      });
      if (pending !== request || !active || document.hidden) return;
      if (response.status === 401 || response.type === "opaqueredirect") {
        return clear("平台登录已失效，请重新登录并核对演练组。");
      }
      if (response.status === 403) return clear("当前会话无法查看实时演练，请核对只读授权。");
      if (!response.ok) return clear("实时数据暂不可用，请重新核对并选择。");
      const payload = await response.json();
      if (pending !== request || !active || document.hidden) return;
      const snapshot = caseSnapshot(payload, selection);
      if (!snapshot || (signature !== undefined && snapshot.signature !== signature)) {
        return clear("同案记录无法核对，请核对两部手机后重新选择。");
      }
      if (asOf !== undefined && snapshot.asOf <= asOf) {
        return clear("实时记录未更新，请重新核对并选择。");
      }
      signature = snapshot.signature;
      asOf = snapshot.asOf;
      render(snapshot);
      pollTimer = setTimeout(refresh, Math.max(0, intervalMs - (performance.now() - started)));
    } catch {
      if (pending === request && active && !document.hidden) clear("实时读取已中断，请重新核对并选择。");
    } finally {
      clearTimeout(timeout);
      if (pending === request) pending = undefined;
    }
  }

  select.addEventListener("change", () => {
    const next = select.value;
    clear("请与两部手机核对演练编号后确认。");
    select.value = next;
    connect.disabled = !next;
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (!active || document.hidden || !/^(0[1-9]|10)$/.test(select.value)) return;
    const next = select.value;
    clear("正在核验只读会话和所选演练组…");
    selection = select.value = next;
    void refresh();
  });
  const suspend = () => {
    if (active) clear("已暂停读取，请重新核对并选择。");
  };
  document.addEventListener("visibilitychange", () => { if (document.hidden) suspend(); });
  window.addEventListener("pagehide", suspend);

  clear("请核对两部手机打开同一合成案，再选择演练组。");
  return {
    enter() {
      active = true;
      section.hidden = false;
      document.body.classList.add("v4-live-mode");
      section.querySelector("h1").focus();
    },
    leave() {
      active = false;
      clear("请核对两部手机打开同一合成案，再选择演练组。");
      section.hidden = true;
      document.body.classList.remove("v4-live-mode");
    },
  };
}
