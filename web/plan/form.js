const byId = (id) => document.getElementById(id);
const fields = new Map();
const submit = byId("btnSubmit");
const startOver = byId("btnNew");
const clear = byId("btnClear");
let storageKey;
let draft;
let busy = false;

function emptyDraft() {
  return { values: {}, requestId: crypto.randomUUID(), locked: false, receipt: null };
}

function setStatus(label, tone = "") {
  byId("status").className = "status " + tone;
  byId("statusText").textContent = label;
}

function notice(message = "", tone = "err") {
  byId("noticeText").textContent = message;
  byId("noticeBanner").className = message ? "banner show " + tone : "banner";
}

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify(draft));
    return true;
  } catch {
    notice("本机暂时无法保存草稿。请保留此页面，恢复本机存储后再提交。");
    return false;
  }
}

function readDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return saved?.values && saved.requestId ? saved : null;
  } catch {
    return null;
  }
}

function adoptDraft(shared) {
  draft = shared;
  for (const { column, input, wrapper, error } of fields.values()) {
    input.value = draft.values[column.key] ?? "";
    input.removeAttribute("aria-invalid");
    wrapper.classList.remove("invalid");
    error.textContent = "";
  }
  refresh();
}

function syncBeforeEdit() {
  const shared = readDraft();
  if (shared && (shared.requestId !== draft.requestId || shared.locked)) {
    adoptDraft(shared);
    return false;
  }
  return true;
}

function refresh() {
  submit.disabled = busy || Boolean(draft.receipt);
  submit.textContent = busy ? "提交中…" : draft.receipt ? "已提交" : draft.locked ? "查询提交结果" : "提交方案";
  startOver.hidden = !draft.receipt;
  clear.disabled = busy || draft.locked;
  let done = 0;
  let total = 0;
  for (const { column, input, count } of fields.values()) {
    const required = column.required ||
      Boolean(column.requiredWhen && draft.values[column.requiredWhen.key] === column.requiredWhen.equals);
    input.setAttribute("aria-required", String(required));
    input.disabled = draft.locked || busy;
    count.textContent = input.value.length + "/" + column.maxLength;
    if (required) {
      total++;
      if (input.value.trim()) done++;
    }
  }
  if (busy) setStatus("正在提交…", "submitting");
  else if (draft.receipt) setStatus("已写入汇总表 · " + draft.receipt, "submitted");
  else if (draft.locked) setStatus("汇总表待确认 · " + draft.requestId, "uncertain");
  else setStatus("未提交 · 必填 " + done + "/" + total);
}

function element(tag, className, text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

function addField(column) {
  const wrapper = element("div", "field");
  const input = document.createElement(column.type === "single_select" ? "select" : "textarea");
  input.id = "field-" + column.key;
  const label = element("label", "", column.title);
  label.htmlFor = input.id;
  if (column.required) label.append(element("span", "req", "*"));
  if (column.type === "single_select") {
    input.add(new Option("（不选）", ""));
    for (const option of column.options) input.add(new Option(option, option));
  } else {
    input.rows = column.chapter === 0 ? 1 : 3;
    input.maxLength = column.maxLength;
  }
  input.value = draft.values[column.key] ?? "";
  const count = element("div", "count");
  const error = element("div", "err");
  error.id = "error-" + column.key;
  input.setAttribute("aria-describedby", error.id);
  wrapper.append(label, element("p", "hint", column.hint), input, count, error);
  input.addEventListener("input", () => {
    if (!syncBeforeEdit()) return;
    draft.values[column.key] = input.value;
    error.textContent = "";
    wrapper.classList.remove("invalid");
    input.removeAttribute("aria-invalid");
    persist();
    refresh();
  });
  fields.set(column.key, { column, wrapper, input, count, error });
  document.querySelector(`[data-chapter="${column.chapter}"] .fields`).append(wrapper);
}

submit.addEventListener("click", async () => {
  if (!draft || busy || draft.receipt) return;
  const shared = readDraft();
  if (shared && shared.requestId !== draft.requestId) {
    adoptDraft(shared);
    notice("另一标签页已切换草稿，请核对内容后再提交。", "warn");
    return;
  }
  if (shared?.locked) adoptDraft(shared);
  if (draft.receipt) return;
  const wasLocked = draft.locked;
  draft.locked = true;
  if (!persist()) {
    draft.locked = wasLocked;
    refresh();
    return;
  }
  busy = true;
  notice();
  refresh();
  try {
    const response = await fetch("api/submit", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...draft.values, requestId: draft.requestId }),
      redirect: "manual",
      signal: AbortSignal.timeout(16000),
    });
    if (response.type === "opaqueredirect" || response.status === 401) {
      notice("平台登录已失效。请刷新页面重新登录后，查询本次提交结果。");
      return;
    }
    const result = await response.json();
    if (response.ok && result.status === "written" && result.receipt === draft.requestId) {
      draft.receipt = result.receipt;
      notice("已写入汇总表。提交编号 " + result.receipt, "ok");
    } else {
      if (["invalid", "rejected", "rate_limited"].includes(result.status)) draft.locked = false;
      let firstInvalid;
      for (const [key, message] of Object.entries(result.fields ?? {})) {
        const field = fields.get(key);
        if (!field) continue;
        field.wrapper.classList.add("invalid");
        field.input.setAttribute("aria-invalid", "true");
        field.error.textContent = message;
        firstInvalid ??= field.input;
      }
      notice(result.message ?? "暂未收到汇总表回执，请稍后查询。", result.status === "pending" ? "warn" : "err");
      if (firstInvalid) requestAnimationFrame(() => firstInvalid.focus());
    }
  } catch {
    notice("暂未收到回执，草稿已保留。网络恢复后点击「查询提交结果」。", "warn");
  } finally {
    busy = false;
    persist();
    refresh();
  }
});

function reset() {
  draft = emptyDraft();
  for (const { wrapper, input, error } of fields.values()) {
    input.value = "";
    input.removeAttribute("aria-invalid");
    wrapper.classList.remove("invalid");
    error.textContent = "";
  }
  notice();
  persist();
  refresh();
  window.scrollTo(0, 0);
}

startOver.addEventListener("click", () => { if (draft.receipt) reset(); });
clear.addEventListener("click", () => {
  if (!draft.locked && syncBeforeEdit() && window.confirm("清空本机尚未提交的草稿？")) reset();
});

window.addEventListener("storage", (event) => {
  if (event.key === storageKey && draft && !busy) {
    const shared = readDraft();
    if (shared) adoptDraft(shared);
  }
});

function showConnection() {
  byId("offlineBanner").classList.toggle("show", !navigator.onLine);
}
window.addEventListener("offline", showConnection);
window.addEventListener("online", showConnection);
showConnection();

async function load() {
  try {
    const response = await fetch("api/contract", { cache: "no-store", redirect: "manual" });
    if (!response.ok) throw new Error("方案收集暂不可用");
    const contract = await response.json();
    storageKey = "claimagent-plan-v1:" + contract.draftScope;
    draft = readDraft() ?? emptyDraft();
    persist();
    for (const column of contract.fields) addField(column);
    byId("sheetLink").href = contract.tableUrl;
    byId("sheetLink").hidden = false;
    byId("sess").textContent = "提交后写入智能表格";
    refresh();
  } catch {
    byId("sess").textContent = "暂时无法连接方案收集服务";
    notice("请登录平台后刷新页面，本机草稿会保留。");
    setStatus("暂不可提交", "failed");
  }
}

load();
