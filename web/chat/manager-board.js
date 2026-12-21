import { apiUrl, el } from "./client.js";
import { createSeatIdentity } from "./core/seat-identity.js";
import { createClaimOverlay } from "./claim-overlay.js";
import { evidenceButtons, evidenceDetails, evidenceSummary, evidenceViews } from "./manager-evidence.js";

const route = new URL(location.href);
if (route.searchParams.has("scriptCase") || route.hash === "#script-panel") {
  location.replace("manager-workspace.html" + route.search + route.hash);
} else {
  mountBoard();
}

function mountBoard() {
  const frame = document.querySelector(".claim-frame");
  const viewer = createSeatIdentity(document.querySelector("#seat-identity"));
  const body = document.querySelector("#board-content");
  const status = document.querySelector("#board-status");
  const picker = document.querySelector("#board-picker");
  const select = document.querySelector("#board-case");
  const actions = document.querySelector("#board-actions");
  const workspace = document.querySelector("#board-workspace");
  const dialog = frame.querySelector("dialog");
  const overlay = createClaimOverlay(dialog, {
    background: [frame.querySelector(".claim-frame-base")],
  });
  let cases = [];
  let asOf;
  let selected;
  let request;
  let timer;
  let expiry;
  let pageActive = true;
  let authStopped = false;
  const choose = () => cases.find(item => item.id === selected);

  function setActiveAction(activeView) {
    for (const btn of actions.querySelectorAll("button[data-evidence-view]")) {
      btn.setAttribute("aria-pressed", String(btn.dataset.evidenceView === activeView));
    }
  }

  evidenceButtons(actions, (view, opener) => {
    const current = choose();
    if (current) {
      setActiveAction(view);
      overlay.open({ title: evidenceViews[view], content: evidenceDetails(current, view), opener, view });
    }
  });
  setActiveAction(null);
  dialog.addEventListener("close", () => setActiveAction(null));

  function clear(label) {
    viewer.clear();
    overlay.close();
    setActiveAction(null);
    cases = [];
    selected = undefined;
    asOf = undefined;
    body.replaceChildren();
    select.replaceChildren();
    delete select.dataset.options;
    picker.hidden = workspace.hidden = actions.hidden = true;
    status.textContent = label;
  }

  function render() {
    const current = choose();
    body.replaceChildren(...(current ? [evidenceSummary(current)] : []));
    actions.hidden = !current;
    const view = dialog.dataset.view;
    if (current && view) overlay.replaceContent(evidenceDetails(current, view));
  }

  select.addEventListener("change", () => {
    overlay.close();
    selected = select.value;
    body.scrollTop = 0;
    render();
  });

  async function refresh() {
    if (request || !pageActive || document.hidden) return;
    const controller = new AbortController();
    request = controller;
    const at = performance.now();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const usable = () => request === controller && !controller.signal.aborted && !document.hidden && pageActive;
    try {
      const response = await fetch(apiUrl("api/v3/quality?view=manager"), {
        cache: "no-store", credentials: "same-origin", redirect: "manual", signal: controller.signal,
      });
      if (!usable()) return;
      if (response.status === 401 || response.type === "opaqueredirect") {
        authStopped = true;
        clearTimeout(timer);
        clear("登录已失效。请重新登录平台后查看。");
        viewer.update({ status: "unauthenticated" });
      } else if (response.status === 403) {
        authStopped = true;
        clearTimeout(timer);
        clear("当前会话无权查看管理案件。");
        viewer.update({ status: "unassigned" });
        // 话术审批与整改工作台权限独立校验（browser-v3-scripts 依此跳转）。
        workspace.hidden = false;
      } else if (!response.ok) {
        clear("管理数据暂不可用。");
        viewer.update({ status: "unavailable" });
      } else {
        authStopped = false;
        const result = await response.json();
        if (!usable()) return;
        if (!Number.isSafeInteger(result?.asOf) || (asOf && result.asOf < asOf) ||
            !Array.isArray(result.cases) || !result.cases.every(item => item && typeof item.id === "string" &&
            Array.isArray(item.events) && Array.isArray(item.promises) && Array.isArray(item.workOrders))) {
          throw new Error("管理数据无法核对");
        }
        const sameCase = result.cases.some(item => item.id === selected && item.batchToken === choose()?.batchToken);
        if (!sameCase) overlay.close();
        cases = result.cases.map(item => ({ id: item.id, batchToken: item.batchToken, pack: item.id, title: item.title,
          caseId: item.caseId, asOf: result.asOf, evidence: item }));
        asOf = result.asOf;
        if (!sameCase) {
          selected = cases[0]?.id;
          body.scrollTop = 0;
        }
        const signature = JSON.stringify(cases.map(item => [item.id, item.title]));
        if (signature !== select.dataset.options) {
          select.replaceChildren(...cases.map(item => {
            const option = el("option", "", item.id + " 组 · " + item.title);
            option.value = item.id;
            return option;
          }));
          select.dataset.options = signature;
        }
        if (selected) select.value = selected;
        picker.hidden = cases.length < 2;
        workspace.hidden = false;
        status.textContent = cases.length ? "授权案件 · 实时更新" : "当前无可查看的合成案";
        render();
        viewer.update({ role: "manager", scope: "当前合成批次", status: "ready" });
        clearTimeout(expiry);
        expiry = setTimeout(() => clear("管理记录已过期，正在重新核验。"),
          Math.max(0, 6000 - (performance.now() - at)));
      }
    } catch {
      if (request === controller && !document.hidden) {
        clear("实时读取中断，正在重试。");
        viewer.update({ status: "unavailable" });
      }
    } finally {
      clearTimeout(timeout);
      if (request === controller) {
        request = undefined;
        if (pageActive && !document.hidden && !authStopped) timer = setTimeout(refresh, Math.max(0, 5000 - (performance.now() - at)));
      }
    }
  }

  function stop() {
    clearTimeout(timer);
    clearTimeout(expiry);
    const active = request;
    request = undefined;
    active?.abort();
    clear("已暂停读取，回到页面后重新核验。");
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else { authStopped = false; void refresh(); }
  });
  window.addEventListener("pagehide", () => { pageActive = false; stop(); });
  window.addEventListener("pageshow", event => {
    pageActive = true;
    authStopped = false;
    if (event.persisted) void refresh();
  });
  void refresh();
}
