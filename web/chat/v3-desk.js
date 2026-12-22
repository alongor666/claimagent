import { el, createApiClient, generateSyntheticClaimPhoto } from "./client.js";
import { createSeatIdentity, formatSeatScope } from "./core/seat-identity.js";
import { stages } from "./case-info.js";
import { deriveUrgencyBand, renderNbaInboxItem, sortByNbaPriority } from "./core/nba-inbox.js";
export { feedbackForm } from "./v3-quality.js";
import { qualityView } from "./v3-quality.js";
import { deriveSingleCaseStepView } from "./v4-single-case-steps.js";

const api = createApiClient();
const byId = id => document.getElementById(id);
const phase = r => r.joined ? stages[r.stage - 1] : ({ contact: "待添加", contacted: "待邀请", invited: "待入群" })[r.intake] ?? "接待中";
const isUrgentRow = r => Boolean(r.urgent) || ["critical", "high"].includes(deriveUrgencyBand(r));
const defaultKit = state => ["合成演练现场", state.title || "合成案件体验", "按引导体验专属理赔服务流程。"];

function resolveMainManagerUrl(pathname = location.pathname) {
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/chat(?:\/|$)/.test(pathname)) {
    return "../../claimagent/chat/manager-workspace.html";
  }
  if (/^\/demos\/chat-v4-(?:single|injury)(?:\/|$)/.test(pathname)) {
    return "../chat/manager-workspace.html";
  }
  return "manager-workspace.html";
}

async function probeJsonWithStatus(url) {
  if (typeof fetch !== "function") return { ok: false, status: 0, data: null };
  try {
    const res = await fetch(url, {
      cache: "no-store",
      credentials: "same-origin",
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    if (!ct.includes("application/json")) return { ok: false, status: res.status, data: null };
    return { ok: true, status: res.status, data: await res.json() };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

// 列表只从平台授权关系恢复。 URL 仅定位案件，不能指定角色。
export function startDesk({ open, close, openSheet, renderLedger }) {
  const identityNode = byId("seat-identity");
  const viewer = identityNode && createSeatIdentity(identityNode);
  const nav = byId("rooms");
  const precheck = byId("single-case-precheck");
  const status = byId("connection");
  const statusActions = byId("connection-actions");
  const query = byId("find");
  const filter = byId("filter");
  let rows = [], active, signature, revision = 0, refreshing, pollTimer, cachedHealth = null, cachedCapabilities = null;
  let capabilitiesUnsupported = false, deskContextDirty = true;
  const roomListeners = new Set();
  const inboxApi = {
    getRooms: () => rows,
    phaseLabel: r => phase(r),
    selectRoom: roomId => {
      const target = rows.find(r => r.roomId === roomId);
      if (target) return choose(target);
    },
    onRoomsChange: listener => {
      roomListeners.add(listener);
      return () => roomListeners.delete(listener);
    },
  };
  const notifyRoomListeners = () => {
    for (const listener of roomListeners) listener(rows, active?.roomId);
  };
  let singleCase, waitingReportRole, reportRequestId, reportSubmit, reportCheckbox, reportFormEl;
  let safetyConfirmedDraft = false;
  let reporting = false;
  let authStopped = false;
  const url = new URL(location.href);
  const initialRoom = url.searchParams.get("case");
  let first = true;
  function leave() {
    viewer?.clear();
    revision++;
    active = undefined;
    close();
    delete document.body.dataset.active;
    history.replaceState(null, "", "v3.html");
    render();
  }
  async function choose(r) {
    const mine = ++revision;
    status.textContent = "正在恢复案件…";
    try {
      const session = await api("api/v3/rooms/" + encodeURIComponent(r.roomId) + "/session", { method: "POST", json: {} });
      if (mine !== revision) return;
      if (session.role !== r.role || session.roomId !== r.roomId) throw new Error("分配已变更，请刷新。");
      active = r;
      showSeat();
      document.body.dataset.active = "";
      status.textContent = "";
      render();
      notifyRoomListeners();
      await open(r, session, leave, inboxApi);
    } catch (error) {
      if (mine !== revision) return;
      leave();
      status.textContent = error.message;
    }
  }
  function renderPrecheck() {
    if (!precheck) return;
    if (!singleCase?.awaitingReport) {
      precheck.hidden = true;
      precheck.replaceChildren();
      return;
    }
    const view = deriveSingleCaseStepView({
      role: singleCase.role,
      packId: singleCase.packId,
      awaitingReport: true,
      safetyChecked: Boolean(reportCheckbox?.checked ?? safetyConfirmedDraft),
      inFlightSubstep: reporting ? "02" : null,
    });
    if (!view) {
      precheck.hidden = true;
      precheck.replaceChildren();
      return;
    }
    const prefix = view.stepPrefix ?? "#";
    const total = view.totalStepsCount ?? 26;
    precheck.hidden = false;
    const head = el("div", "v4-step-head");
    head.append(
      el("strong", "v4-step-title", `单案同步步骤 · ${prefix}${view.currentSubstepId} / ${total}`),
      el("span", "v4-step-count", `已完成 ${view.completedStepsCount} / ${total}`),
    );
    const bar = el("div", "v4-step-bar");
    const fill = el("i", "v4-step-bar-fill");
    fill.style.width = `${Math.round((view.completedStepsCount / total) * 100)}%`;
    bar.append(fill);
    const box = el("div", "v4-step-body");
    if (view.activeSubstep) {
      const step = view.activeSubstep;
      const actionBtn = el("button", "btn v4-step-btn v4-step-btn--active", `${prefix}${step.id} ${step.label}`);
      actionBtn.type = "button";
      actionBtn.dataset.singleStep = step.id;
      actionBtn.onclick = () => {
        if (step.id === "01" && reportCheckbox) {
          reportCheckbox.checked = true;
          safetyConfirmedDraft = true;
          reportCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
          renderPrecheck();
        } else if (step.id === "02" && reportFormEl) {
          reportFormEl.requestSubmit();
        }
      };
      box.append(actionBtn);
    } else if (view.waitingReason) {
      box.append(el("p", "v4-step-wait", view.waitingReason));
    }
    const preview = el("div", "v4-step-preview");
    for (const stepId of ["01", "02"]) {
      const item = view.items.find(entry => entry.id === stepId);
      if (!item) continue;
      const row = el("span", `v4-step-pill v4-step-item--${item.status}`, `${item.status === "done" ? "✓ " : ""}${prefix}${item.id} ${item.label}`);
      preview.append(row);
    }
    precheck.replaceChildren(head, bar, box, preview);
  }
  function reportForm() {
    const isInjury = singleCase?.packId === "11";
    const form = el("form", "kit");
    const confirm = el("input");
    confirm.type = "checkbox";
    confirm.required = true;
    confirm.checked = safetyConfirmedDraft;
    const carStep = el("div");
    carStep.hidden = !safetyConfirmedDraft;
    carStep.append(el("p", "muted", isInjury
      ? "第二步（双方车损与分流说明）：本车与对方车辆碰撞（合成单一总估损 8,000 元，分流沿用单一总估损口径，见 ADR 0005），命中强制现场查勘与人伤专员联动。"
      : "第二步（车辆）：合成轿车前保险杠受损，柱体无损，可正常行驶。"));
    const submit = el("button", "btn btn--primary", "提交合成报案");
    submit.type = "submit";
    submit.disabled = reporting || !safetyConfirmedDraft;
    const quickSubmit = el("button", "btn", "一键填入示例并提交");
    quickSubmit.type = "button";
    quickSubmit.dataset.quickReport = "1";
    quickSubmit.disabled = reporting;
    quickSubmit.addEventListener("click", () => {
      if (reporting || singleCase?.role !== "customer" || !singleCase.awaitingReport) return;
      confirm.checked = true;
      safetyConfirmedDraft = true;
      carStep.hidden = false;
      submit.disabled = false;
      renderPrecheck();
      form.requestSubmit();
    });
    confirm.addEventListener("change", () => {
      safetyConfirmedDraft = confirm.checked;
      carStep.hidden = !safetyConfirmedDraft;
      submit.disabled = reporting || !safetyConfirmedDraft;
      renderPrecheck();
    });
    const facts = el("label");
    facts.append(confirm, isInjury
      ? " 确认现场安全、对方乘员已安排送医（必要时拨打 120/122，仅合成演练不接真实急救）且切勿私下现金私了"
      : " 确认现场安全、无人伤、车辆可行驶且无需救援");
    reportCheckbox = confirm;
    reportFormEl = form;
    reportSubmit = submit;
    form.append(
      el("strong", "", isInjury ? "双方涉人伤单案实操（合成演练）· 先确认人员安全与伤情，再确认车损" : "单案实操 · 先确认人，再确认车"),
      el("p", "", isInjury
        ? "合成案情：工作日白天路口双方碰撞，对方车辆乘员（第三者）手臂擦伤流血并头晕，已叫 120 送医；本车车损可正常行驶。"
        : "合成案情：地库倒车碰柱，无人受伤。"),
      facts,
      carStep,
      submit,
      quickSubmit,
    );
    form.onsubmit = async event => {
      event.preventDefault();
      if (reporting || singleCase?.role !== "customer" || !singleCase.awaitingReport) return;
      const openedAt = revision;
      const stillWaiting = () => openedAt === revision && singleCase?.role === "customer" && singleCase.awaitingReport;
      reporting = true;
      submit.disabled = true;
      quickSubmit.disabled = true;
      renderPrecheck();
      reportRequestId ??= crypto.randomUUID();
      status.textContent = "正在提交合成报案…";
      try {
        let failure;
        try {
          await api("api/v3/single-case/report", {
            method: "POST",
            json: isInjury
              ? { requestId: reportRequestId, safe: true, injury: true, drivable: true, rescue: false, collision: "multiple" }
              : { requestId: reportRequestId, safe: true, injury: false, drivable: true, rescue: false, collision: "single" },
            signal: AbortSignal.timeout(7000),
          });
        } catch (error) {
          failure = error;
        }
        if (!stillWaiting()) return;
        if (failure?.status >= 400 && failure.status < 500 &&
            ![401, 403, 408, 409, 425, 429].includes(failure.status)) {
          reportRequestId = undefined;
          status.textContent = failure.message;
          return;
        }
        status.textContent = "正在核对本案报案回执…";
        if (refreshing) await refreshing;
        if (stillWaiting()) await refresh();
        if (stillWaiting()) {
          status.textContent = [401, 403].includes(failure?.status) ? failure.message :
            "暂未核对到报案回执，可用原请求重试。";
        }
      } finally {
        reporting = false;
        if (reportSubmit) reportSubmit.disabled = !safetyConfirmedDraft;
        quickSubmit.disabled = false;
        renderPrecheck();
      }
    };
    return form;
  }
  function render() {
    const key = JSON.stringify([rows, active?.roomId, query.value, filter.value, singleCase]);
    if (signature === key) return;
    signature = key;
    const selected = rows.filter(r => (r.caseId + r.title + r.packId).toLowerCase().includes(query.value.trim().toLowerCase()) &&
      ({ all: true, urgent: isUrgentRow(r), unread: r.unread, active: r.joined, new: !r.joined })[filter.value]);
    const items = selected.map(r => renderNbaInboxItem(r, {
      activeRoomId: active?.roomId,
      phaseLabel: phase(r),
      onSelect: choose,
    }));
    nav.replaceChildren(...items);
    if (singleCase?.awaitingReport) {
      if (singleCase.role === "customer") nav.append(reportForm());
      else {
        reportCheckbox = reportFormEl = reportSubmit = undefined;
        nav.append(el("p", "", "本场客户尚未提交合成报案，受理后会自动显示案件。"));
      }
    } else {
      safetyConfirmedDraft = false;
      reportCheckbox = reportFormEl = reportSubmit = undefined;
    }
    if (!items.length && rows.length) nav.append(el("p", "", "没有匹配的案件"));
    renderPrecheck();
  }
  function clear() {
    rows = [];
    singleCase = undefined;
    safetyConfirmedDraft = false;
    reportCheckbox = reportFormEl = reportSubmit = undefined;
    if (precheck) {
      precheck.hidden = true;
      precheck.replaceChildren();
    }
    byId("filters").hidden = byId("quality").hidden = true;
    byId("identity").textContent = "仅显示本账号已分配的案件";
    notifyRoomListeners();
    leave();
  }
  function refresh() {
    refreshing ??= readDesk().finally(() => { refreshing = undefined; });
    return refreshing;
  }
  function showSeat() {
    if (!viewer || document.hidden) return;
    const roles = new Set(rows.map(row => row.role));
    const role = singleCase?.role ?? active?.role ?? (roles.size === 1 ? roles.values().next().value : rows.length ? "participant" : undefined);
    const scope = formatSeatScope({ singleCase, packId: active?.packId ?? rows[0]?.packId });
    viewer.update({ role, scope, status: role ? "ready" : "unassigned" });
  }
  async function refreshDeskContext() {
    deskContextDirty = false;
    const [healthRes, capRes] = await Promise.all([
      probeJsonWithStatus("api/health"),
      probeJsonWithStatus("api/v3/quality?view=capabilities"),
    ]);
    if (healthRes.ok && healthRes.data && typeof healthRes.data === "object") {
      cachedHealth = healthRes.data;
    } else if (!healthRes.ok) {
      cachedHealth = null;
    }
    const capBody = capRes.data;
    if (capRes.ok && capBody?.ok === true && capBody?.authenticated === true &&
        capBody?.capabilities && typeof capBody.capabilities === "object") {
      cachedCapabilities = capBody.capabilities;
      capabilitiesUnsupported = false;
    } else {
      cachedCapabilities = null;
      capabilitiesUnsupported = capRes.status === 400 || capRes.status === 404;
    }
    return { health: cachedHealth, capabilities: cachedCapabilities };
  }
  function renderUnassignedState(health, capabilities) {
    waitingReportRole = reportRequestId = undefined;
    authStopped = true;
    clearTimeout(pollTimer);
    clear();
    if (!document.hidden) viewer?.update({ status: "unassigned" });
    status.dataset.offline = "1";
    status.dataset.emptyState = "403";
    status.replaceChildren();
    status.textContent = "当前账号未分配本批次演练席位，请使用演练专席账号或前往管理看板。";
    if (statusActions) {
      statusActions.replaceChildren();
      const backHub = el("a", "v3-status-link", "返回演练中心");
      backHub.href = "./";
      const managerDisabled = health?.managerEnabled === false;
      const singlePack = capabilities?.singleCasePackId || health?.singleCasePackId || "";
      let goManager;
      if (managerDisabled && capabilities?.liveStage === true) {
        goManager = el("a", "v3-status-link", singlePack === "11" ? "打开人伤三端镜像" : "打开单案三端镜像");
        goManager.href = singlePack
          ? ("v4-live-stage.html?pack=" + encodeURIComponent(singlePack))
          : "v4-live-stage.html";
      } else {
        goManager = el("a", "v3-status-link", "打开管理工作台");
        goManager.href = resolveMainManagerUrl();
      }
      statusActions.append(backHub, goManager);
      statusActions.hidden = false;
    }
  }
  async function readDesk() {
    let probedContextThisTurn = false;
    try {
      if (!active) {
        const hasCachedContext = Boolean(cachedHealth && (cachedCapabilities || capabilitiesUnsupported));
        const shouldProbeContext = deskContextDirty || !hasCachedContext;
        if (shouldProbeContext) probedContextThisTurn = true;
        const ctx = shouldProbeContext
          ? await refreshDeskContext()
          : { health: cachedHealth, capabilities: cachedCapabilities };
        if (ctx.capabilities && ctx.capabilities.seat === false) {
          deskContextDirty = true;
          renderUnassignedState(ctx.health, ctx.capabilities);
          return;
        }
      }
      const { rooms, singleCase: current } = await api("api/v3/rooms", { signal: AbortSignal.timeout(7000) });
      if (!Array.isArray(rooms)) throw new Error("请重新登录");
      authStopped = false;
      const reportArrived = current && current.role === waitingReportRole && !current.awaitingReport;
      waitingReportRole = current?.awaitingReport ? current.role : undefined;
      singleCase = current;
      if (current?.role !== "customer" || !current.awaitingReport) {
        reportRequestId = undefined;
        safetyConfirmedDraft = false;
      }
      rows = sortByNbaPriority(rooms);
      const replacedPack = active && !rows.some(r => r.roomId === active.roomId && r.role === active.role)
        ? { packId: active.packId, role: active.role }
        : null;
      if (replacedPack) leave();
      showSeat();
      const isStaff = rows.some(r => r.role === "adjuster");
      byId("filters").hidden = rows.length < 2;
      byId("quality").hidden = !isStaff;
      byId("identity").textContent = !rows.length ? singleCase ? "专用合成场次 · 待报案" : "当前账号尚未分配案件" :
        (isStaff ? "专属理赔管家" : "客户") + " · " + rows.length + " 个案件 · " + rows.filter(isUrgentRow).length + " 需优先处理";
      if (status.dataset.offline) {
        status.textContent = "";
        delete status.dataset.offline;
      }
      delete status.dataset.emptyState;
      if (statusActions) {
        statusActions.replaceChildren();
        statusActions.hidden = true;
      }
      render();
      notifyRoomListeners();
      if (first || reportArrived) {
        first = false;
        if (reportArrived && rows.length === 1) await choose(rows[0]);
        else if (initialRoom && !singleCase?.awaitingReport) {
          const room = rows.find(r => r.roomId === initialRoom);
          if (room) await choose(room);
          else status.textContent = "当前账号无此案件，请核对邀请。";
        } else if (rows.length === 1) await choose(rows[0]);
      } else if (replacedPack) {
        const nextRoom = rows.find(r => r.packId === replacedPack.packId && r.role === replacedPack.role)
          ?? (rows.length === 1 ? rows[0] : undefined);
        if (nextRoom) await choose(nextRoom);
      }
    } catch (error) {
      if (error.status === 403) {
        const ctx = probedContextThisTurn
          ? { health: cachedHealth, capabilities: cachedCapabilities }
          : await refreshDeskContext();
        deskContextDirty = true;
        renderUnassignedState(ctx.health, ctx.capabilities);
        return;
      }
      const authRejected = error.status === 401 || error instanceof SyntaxError;
      const transientBusy = Boolean(active) && [429, 502, 503, 504].includes(error.status);
      if (authRejected) {
        waitingReportRole = reportRequestId = undefined;
        authStopped = true;
        cachedCapabilities = null;
        capabilitiesUnsupported = false;
        deskContextDirty = true;
        clearTimeout(pollTimer);
      }
      if (!transientBusy && (error.status || error instanceof SyntaxError)) clear();
      const seatStatus = authRejected ? "unauthenticated" : "unavailable";
      if (!document.hidden) viewer?.update({ status: seatStatus });
      status.dataset.offline = "1";
      delete status.dataset.emptyState;
      status.replaceChildren();
      if (statusActions) {
        statusActions.replaceChildren();
        statusActions.hidden = true;
      }
      const message = transientBusy ? "平台会话核验繁忙，保持当前会话并自动重试…" :
        error.status === 503 && waitingReportRole ? "暂时无法核对报案，请刷新。" :
        error.status === 503 || error.status === 404 ? "本环境尚未启用体验席位。可返回演练中心参加双人实时对练。" :
        error.status === 401 || error instanceof SyntaxError ? "请重新登录平台。" : "分配刷新失败，请重试。";
      status.textContent = message;
    }
  }
  byId("quality").onclick = async () => {
    const mine = revision;
    try {
      const payload = await api("api/v3/quality");
      const ledgerNode = (payload.qualityReview || payload.proposalStats) && typeof renderLedger === "function"
        ? renderLedger({ qualityReview: payload.qualityReview, proposalStats: payload.proposalStats })
        : null;
      if (mine === revision) openSheet("服务质量 · 本人案件", qualityView(payload.cases, payload.asOf, id => {
        const room = rows.find(r => r.roomId === id);
        if (room) choose(room);
      }, { ledgerNode }));
    } catch { status.textContent = "服务质量暂不可用，请重试。"; }
  };
  byId("guide").onclick = () => {
    const guide = el("div", "sheet-content kit");
    const prompt = "请按我的现场指令，交替操作两个已登录窗口。先核对同一合成案号，一边是客户，一边是专属理赔管家。客户添加管家，管家邀请，客户进群。客户问“照片怎么拍？”，等安安回复，再提出转人工。管家先点「接手群聊」，再用「发送并记录首次有效回应」明确谁负责、下一步做什么，用「约定下次反馈」说明何时联系。回到客户窗口核对结果，最后向我报告实际看到的交接记录。每次只做一步，看见反馈再继续。若案号不一致、缺权限或信息不足，停下说明，禁止更换账号或使用真实资料。";
    const copy = el("button", "btn btn--primary", "复制指令");
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(prompt); copy.textContent = "已复制"; }
      catch { copy.textContent = "请手动选中上方文字复制"; }
    };
    guide.append(
      el("strong", "", "由人下指令，交给一位 WorkBuddy 专家"),
      el("small", "", "先用两个独立的浏览器个人资料登录，分别打开同案。请选择未代演的新群。"),
      el("p", "", prompt),
      copy,
      el("small", "", "时间建议　入群 30 秒 · 提问 30 秒 · 人工接手和核对 60 秒。只复制文字，网页不会自动接管窗口。"),
    );
    openSheet("两分钟现场体验", guide);
  };
  query.oninput = render;
  filter.onchange = render;
  byId("sync").onclick = () => {
    deskContextDirty = true;
    authStopped = false;
    void refresh().finally(scheduleRefresh);
  };
  function scheduleRefresh() {
    clearTimeout(pollTimer);
    if (authStopped) return;
    const delay = singleCase?.awaitingReport ? 1500 : (singleCase && active ? 15000 : 4500);
    pollTimer = setTimeout(async () => {
      if (authStopped) return;
      if (!document.hidden) await refresh();
      scheduleRefresh();
    }, delay);
  }
  document.addEventListener?.("visibilitychange", () => {
    viewer?.clear();
    if (!document.hidden) {
      deskContextDirty = true;
      authStopped = false;
      void refresh().finally(scheduleRefresh);
    }
  });
  if (viewer) {
    window.addEventListener("pagehide", () => viewer.clear());
  }
  window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
  void refresh().finally(scheduleRefresh);
}

// 仅提供合成客户可知的报案事实，办理凭证由服务端事件逐步解锁。
const kits = {
  "01": ["地库东区", "转弯时擦到墙角，前保险杠有划痕。", "选择自助查勘，确认材料后核对赔款。"],
  "02": ["停车楼二层", "倒车时前角擦到立柱，近照有反光。", "问一问照片怎么拍，再按提示补一张。"],
  "03": ["示例路口", "两辆车追尾，本车前杠受损。", "请管家说明下一步由谁核实责任。"],
  "04": ["商场停车区", "拐弯时蹭到隔离墩，希望工作人员到场。", "看到查勘选项时，要求现场查勘。"],
  "05": ["维修接待区", "前保险杠破损，想了解为什么安排修复。", "查勘完成后，选择申请修换复核。"],
  "06": ["社区地库", "车头刮花，想核对保险杠与漆面项目。", "展开正式账单，提交扣减异议。"],
  "07": ["办公楼车位", "前杠擦伤，等待现场查勘安排。", "询问还要等多久、谁在跟进。"],
  "08": ["园区车道", "车头擦到护栏，想找人解释流程。", "直接提出转人工，观察两端状态。"],
  "09": ["夜间停车区", "碰撞后车无法行驶，已报救援需求。", "询问救援安排，等待管家核实。"],
  "10": ["公寓车库", "前杠受损，关心赔款什么时候到账。", "查看付款与回执的区别，回访时反馈问题。"],
  "11": ["工作日白天路口（合成）", "双方车辆碰撞，对方车辆乘员（第三者）手臂擦伤流血并头晕，本车前部受损。", "完成人伤急救与 L3 接管、双方责任与车损代位求偿、无忧托管、医疗与车损费用播报、调解协议及双 Exposure 分账结案。"],
};

export function dossier(state) {
  const [place, incident, goal] = kits[state.packId] ?? defaultKit(state);
  const box = el("div", "sheet-content kit");
  box.append(el("strong", "", (state.packId || "单案") + "　" + state.title), el("small", "", "全套资料为合成示例 · 不可用于业务办理"));
  const list = el("dl");
  const row = (name, value) => list.append(el("dt", "", name), el("dd", "", value));
  row("示例客户及车辆", "体验车主 " + (state.packId || "01") + " · 合成轿车 V3-" + (state.packId || "01"));
  row("保单与证件示意", "DEMO-POL-" + (state.packId || "01") + " · 车损险 · 证件样本 DEMO-ID-" + (state.packId || "01"));
  row(place, incident + (state.reportLine || ""));
  row(state.role === "customer" ? "体验任务" : "管家任务", state.role === "customer" ? goal :
    "先核对已有记录，只追问缺项。说明负责人和下一步，处理等待与异议。后台岗位由系统模拟。");
  box.append(list);
  const gallery = el("details");
  gallery.append(el("summary", "", "影像示意 · 不会自动提交"));
  gallery.addEventListener("toggle", async () => {
    if (!gallery.open || gallery.querySelector("img")) return;
    for (const label of ["现场全景", ...(state.needsRephoto ? ["模拟反光"] : []), "清晰近照"]) {
      const img = el("img");
      img.alt = label;
      gallery.append(img);
      img.src = await generateSyntheticClaimPhoto({ label: (state.packId || "01") + " · " + label, view: label });
    }
  });
  box.append(gallery, el("b", "", "已生成的凭证"));
  for (const e of state.events || []) {
    box.append(el("small", "", new Date(e.at).toLocaleTimeString("zh-CN") + "　" + e.label + (e.simulatedBy ? " · " + e.simulatedBy : "")));
  }
  if (state.bill) {
    for (const item of state.bill.items) box.append(el("p", "", item.label + " · " + item.basis));
    box.append(el("b", "", state.bill.payment));
  }
  return box;
}

// 服务承诺只约定下一次主动联系时间，处理结论仍由办理岗确认。
export function commitment(state, button, show, submit) {
  const done = key => state.events.some(e => e.key === key);
  const pending = state.promises?.find(item => !item.sentAt);
  if (!done("firstReply") || done("human") && !done("humanReply") || !pending && done("closed")) return;
  const deadline = pending && new Date(pending.dueAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hourCycle: "h23" });
  if (state.role === "customer") return pending && el("p", "flag", "下次反馈约定 · 北京时间 " + deadline);
  return button(pending ? (pending.remindedAt ? "已到期 · " : "") + "反馈进展 " + deadline : "约定下次反馈", () => {
    const form = el("form", "sheet-content kit");
    const field = el(pending ? "textarea" : "select");
    const label = el("label", "", pending ? "当前进展与下一步" : "多久内主动向客户更新？");
    if (pending) {
      field.placeholder = "说明核实了什么、当前结果和下一步";
      field.maxLength = 500;
      field.required = true;
    } else {
      for (const m of [1, 2, 5]) field.append(new Option(m + " 分钟", String(60 * m)));
    }
    label.append(field);
    const send = el("button", "btn btn--primary", pending ? "发送跟进结果" : "发送反馈约定");
    const alert = el("small");
    alert.setAttribute("role", "alert");
    form.append(label, el("small", "", "仅约定联系时间，请勿承诺赔付或到账。"), send, alert);
    const requestId = crypto.randomUUID();
    form.onsubmit = async event => {
      event.preventDefault();
      if (send.disabled) return;
      send.disabled = true;
      try {
        await submit(pending ? { requestId, action: "fulfillPromise", dueAt: pending.dueAt, message: field.value }
          : { requestId, action: "promise", seconds: Number(field.value) }, form);
      } catch (error) { send.disabled = false; alert.textContent = error.message; }
    };
    show(pending ? "反馈进展 · 北京时间 " + deadline : "下一次主动反馈", form);
  }, pending?.remindedAt ? "primary" : "secondary");
}
