import { apiUrl, el } from "./client.js";
import { createClaimOverlay } from "./claim-overlay.js";
import { createMirror } from "./v5-mirror.js";
import { createSeatIdentity } from "./core/seat-identity.js";
import { mountDirectorConsole } from "./core/director-console.js";
import {
  applySimClockToRoot, evidenceButtons, evidenceDetails, evidenceSummary, evidenceViews, formatEvidenceTime,
} from "./manager-evidence.js";

const sourceLabels = { customer_stand_in: "客户代演", adjuster_stand_in: "顾问代演", backend_sim: "后台模拟", unknown: "来源待核实" };
const progressLabels = { panorama: "现场全景", closeup: "受损近照", driverLicense: "驾驶证", vehicleLicense: "行驶证" };
const progressStates = { confirmed: "已核验", submitted: "已提交", rephoto_needed: "待补拍", missing: "待提交" };
let stageInstance = 0;
const stages = ["待入群", "已入群", "首次回应", "查勘确认", "定损处理中", "定损已核准", "已结案"];

function action(label, activate) {
  const button = el("button", "", label);
  button.type = "button";
  button.addEventListener("click", () => activate(button));
  return button;
}

function frame(instance, role, title, description) {
  const box = el("section", "claim-frame claim-frame--" + role);
  box.dataset.pane = role;
  box.setAttribute("aria-label", title);
  const base = el("div", "claim-frame-base");
  const head = el("header", "claim-frame-head");
  head.append(el("h2", "", title), el("span", "", description));
  const simBanner = el("p", "claim-sim-banner");
  simBanner.dataset.simPaneBanner = role;
  simBanner.setAttribute("role", "status");
  simBanner.hidden = true;
  const stream = el("div", "claim-frame-scroll");
  stream.tabIndex = 0;
  stream.setAttribute("aria-label", title + "记录");
  const footer = el("nav", "claim-frame-actions");
  footer.setAttribute("aria-label", title + "查看选项");
  base.append(head, simBanner, stream, footer);
  const dialog = el("dialog", "claim-overlay");
  dialog.id = "claim-stage-" + instance + "-" + role;
  box.append(base, dialog);
  const overlay = createClaimOverlay(dialog, { background: [base] });
  return { box, simBanner, stream, footer, dialog, overlay };
}

function materialContent(pane, singleCase) {
  const body = el("div", "claim-caseboard");
  const list = el("dl", "claim-material-status");
  for (const [key, label] of Object.entries(progressLabels)) {
    const item = pane.progress[key];
    const at = formatEvidenceTime(item?.confirmedAt);
    list.append(el("dt", "", label), el("dd", "", (progressStates[item?.status] ?? "待提交") + (at ? " · " + at : "")));
  }
  body.append(el("h3", "", pane.progress.intakeConfirmed ? "收单已确认" : "材料与收单"), list);
  const ic = singleCase?.injuryCase;
  if (ic) {
    const injuryList = el("dl", "claim-material-status");
    const add = (label, value) => injuryList.append(el("dt", "", label), el("dd", "", value));
    add("口径声明", "分流沿用单一总估损口径，见 ADR 0005 · 合成演练");
    add("双岗派单", ic.dispatch?.dispatchId ? `${ic.dispatch.dispatchId} · 已派单` : "待派单");
    add("事故认定书", ic.liability?.verifiedAt ? `${ic.liability.docId} · ${ic.liability.determination}` : ic.liability?.docId ? `${ic.liability.docId} · 待核验` : "待提交");
    add("车损代位", ic.subrogation?.subrogationId ? `${ic.subrogation.subrogationId} · 先行 ¥${ic.subrogation.advanceAmount}` : "待确认");
    add("无忧托管", ic.custody?.custodyId ? `${ic.custody.custodyId} · 已授权` : ic.custody?.cardId ? "已发卡待确认" : "待发起");
    add("模拟探视", ic.hospitalVisit?.visitId ? `${ic.hospitalVisit.visitId} · ${ic.hospitalVisit.hospitalName}` : "待登记");
    add("医疗票据", ic.medicalBills?.verifiedAt ? `${ic.medicalBills.bundleId} · 已核验` : ic.medicalBills?.bundleId ? `${ic.medicalBills.bundleId} · 待核验` : "待提交");
    add("三方调解", ic.mediation?.agreementId ? `${ic.mediation.agreementId} · 已签署` : ic.mediation?.proposalId ? `${ic.mediation.proposalId} · 待签署` : "待发起");
    if (singleCase.injuryExposure) {
      add("人伤线直赔", `¥${singleCase.injuryExposure.totalPayable.toLocaleString("zh-CN")} → ${singleCase.injuryExposure.recipientId}${singleCase.injuryExposure.directPayoutReceipt ? `（${singleCase.injuryExposure.directPayoutReceipt.receiptId}）` : ""}`);
    }
    if (singleCase.propertyExposure) {
      add("车损线赔付", `¥${singleCase.propertyExposure.totalPayable.toLocaleString("zh-CN")}（含代位 ¥${singleCase.propertyExposure.subrogationAdvanceAmount.toLocaleString("zh-CN")}）→ ${singleCase.propertyExposure.recipientId}`);
    }
    body.append(el("h3", "", "双方涉人伤关键进度（合成演练）"), injuryList);
  }
  return body;
}

function staffContent(pane, singleCase) {
  const body = materialContent(pane, singleCase);
  const hints = (pane.internalHints ?? []).filter(hint => hint.ref || hint.topic);
  if (hints.length) {
    body.append(el("h3", "", "岗位知识参考"));
    for (const item of hints) body.append(el("p", "", [item.topic, item.ref].filter(Boolean).join(" · ")));
  }
  const proposals = (pane.proposals ?? []).filter(item => item.intentSummary);
  if (proposals.length) {
    body.append(el("h3", "", "待办提案"));
    for (const item of proposals) body.append(el("p", "", item.intentSummary));
  }
  return body;
}

function messageRow(message, side, media, openImage) {
  const roles = ["customer", "adjuster", "agent", "system"];
  const role = roles.includes(message.senderRole) ? message.senderRole : "system";
  const sent = side === role;
  const row = el("article", "claim-message claim-message--" + role + (sent ? " claim-message--sent" : ""));
  row.dataset.messageId = message.id;
  const header = el("header");
  header.append(el("span", "", [message.senderDisplayName || "群消息", sourceLabels[message.senderStandIn]].filter(Boolean).join(" · ")),
    el("time", "", formatEvidenceTime(message.createdAt)));
  const bubble = el("div", "claim-bubble");
  const body = message.body ?? (message.redactedReason === "retention_expired" ? "原话保留期限已过"
    : message.redactedReason ? "原话已屏蔽" : "");
  if (body) bubble.append(el("p", "", body));
  for (const id of message.mediaIds) {
    const url = media.get(id);
    if (!url) continue;
    const button = action("查看已核验的合成影像", opener => openImage(id, opener));
    button.className = "claim-media-open";
    button.dataset.mediaId = id;
    button.setAttribute("aria-label", "查看已核验的合成影像");
    const photo = el("img");
    photo.alt = "";
    photo.src = url;
    button.replaceChildren(photo);
    bubble.append(button);
  }
  if (message.feedback) {
    const { sentiment, hasComment, commentText } = message.feedback;
    const feedback = [sentiment === "up" ? "赞" : sentiment === "down" ? "踩" : "",
      hasComment ? commentText ?? "已评论 · 原话已屏蔽" : ""].filter(Boolean).join(" · ");
    if (feedback) bubble.append(el("small", "", feedback));
  }
  row.append(header, bubble);
  return row;
}

function messageSignature(message, media) {
  const mediaUrls = (message.mediaIds ?? []).map(id => media.get(id) ?? "").join(",");
  return JSON.stringify([message.body, message.redactedReason, mediaUrls, message.feedback]);
}

function updateTimeline(stream, stage, data, pane, side, media, onImage) {
  const follow = !stream.hasChildNodes() || stream.scrollHeight - stream.scrollTop - stream.clientHeight < 48;
  const top = stream.scrollTop;
  const previousMedia = stream.contains(document.activeElement) ? document.activeElement.dataset.mediaId : undefined;
  stage.textContent = data.stageLabel ?? stages[data.stage - 1] ?? "办理中";

  const nextMessages = pane.messages ?? [];
  if (!nextMessages.length) {
    stream.replaceChildren(el("p", "claim-empty", "暂无可显示的公开消息"));
    return;
  }
  const emptyNode = stream.querySelector(".claim-empty");
  if (emptyNode) emptyNode.remove();

  const existing = new Map();
  for (const child of [...stream.children]) {
    const id = child.dataset?.messageId;
    if (id) existing.set(id, child);
  }
  const nextIds = new Set(nextMessages.map(m => m.id));
  for (const [id, node] of existing) {
    if (!nextIds.has(id)) node.remove();
  }

  let cursor = stream.firstElementChild;
  let hadExisting = existing.size > 0;
  for (const message of nextMessages) {
    const sig = messageSignature(message, media);
    let row = existing.get(message.id);
    if (!row) {
      row = messageRow(message, side, media, onImage);
      row.dataset.msgSig = sig;
      if (hadExisting) {
        row.classList.add("claim-pulse");
        setTimeout(() => row.classList.remove("claim-pulse"), 900);
      }
      stream.insertBefore(row, cursor);
      continue;
    }
    if (row.dataset.msgSig !== sig) {
      const fresh = messageRow(message, side, media, onImage);
      fresh.dataset.msgSig = sig;
      fresh.classList.add("claim-pulse");
      setTimeout(() => fresh.classList.remove("claim-pulse"), 900);
      const wasCursor = row === cursor;
      row.replaceWith(fresh);
      row = fresh;
      if (wasCursor) cursor = fresh;
    }
    if (row !== cursor) stream.insertBefore(row, cursor);
    cursor = row.nextElementSibling;
  }
  stream.scrollTop = follow ? stream.scrollHeight : top;
  if (previousMedia) findMediaButton(stream, previousMedia)?.focus({ preventScroll: true });
}

export function formatAnanClock(timer, now, ananStatus) {
  const hasClock = Boolean(timer && Number.isFinite(timer.sinceAt));
  const sec = hasClock ? Math.max(0, (now - timer.sinceAt) / 1000).toFixed(1) : null;
  if (ananStatus === "takeover") {
    return sec !== null && timer.mode === "waiting"
      ? `人工接管 · ${sec}s`
      : "人工接管 · 安安静默";
  }
  const effectiveMode = timer?.mode && timer.mode !== "idle"
    ? timer.mode
    : ananStatus;
  if (effectiveMode === "thinking") {
    return sec !== null ? `安安思考 · ${sec}s` : "安安思考中";
  }
  if (effectiveMode === "waiting") {
    if (sec !== null) return timer.claimed ? `已认领处理 · ${sec}s` : `等待人工 · ${sec}s`;
    return timer?.claimed ? "已认领处理" : "等待人工";
  }
  return "安安待命";
}

export function resolveInitialPane(raw) {
  const normalized = String(raw ?? "").trim().toLowerCase();
  return ["customer", "desk", "manager"].includes(normalized) ? normalized : "customer";
}

const findMediaButton = (stream, id) => [...stream.querySelectorAll("[data-media-id]")].find(button => button.dataset.mediaId === id);
const stageApi = "api/v4/live-stage/";

export function mountLiveMirror(container, options = {}) {
  const root = el("section", "claim-live-mirror");
  const identityNode = el("div", "seat-identity");
  const viewer = createSeatIdentity(identityNode);
  const toolbar = el("div", "claim-live-toolbar");
  const sessionLabel = el("label", "", "场次");
  const session = el("select", "claim-live-session");
  session.setAttribute("aria-label", "场次");
  const packLabel = el("label", "", "案件");
  const pack = el("select", "claim-live-pack");
  pack.setAttribute("aria-label", "案件");
  const notice = el("p", "claim-live-status", "等待主持人开启");
  notice.setAttribute("role", "status");
  notice.tabIndex = -1;
  const heading = el("p", "claim-live-case");
  const panels = el("div", "claim-live-panels");
  const rolePicker = el("div", "claim-live-role-picker");
  rolePicker.setAttribute("role", "group");
  rolePicker.setAttribute("aria-label", "切换展示端");
  const grid = el("div", "claim-live-grid");
  grid.dataset.selected = resolveInitialPane(options.pane);
  const emptyGuide = el("section", "claim-live-empty");
  emptyGuide.dataset.liveEmptyGuide = "";
  emptyGuide.setAttribute("aria-label", "同案展示引导");
  const emptyBadge = el("span", "claim-live-empty-badge", "只读同案投屏 · 全程合成演练");
  const emptyTitle = el("h2", "", "三端同案只读投屏准备就绪");
  const emptyDesc = el("p", "", "请在上方核对场次与演练案件，点击「确认同案并展示」后，将同屏实时联动客户端、专属理赔管家端与管理端回执。");
  const emptySteps = el("ol", "claim-live-empty-steps");
  emptyGuide.append(emptyBadge, emptyTitle, emptyDesc, emptySteps);

  function updateEmptyGuide(mode = "ready", customDesc = "") {
    const presets = {
      ready: {
        badge: "只读同案投屏 · 全程合成演练",
        title: "三端同案只读投屏准备就绪",
        desc: customDesc || "请在上方核对场次与演练案件，点击「确认同案并展示」后，将同屏实时联动客户端、专属理赔管家端与管理端回执。",
        items: [
          ["① 客户端画面", "同步呈现报案对话、反光补拍提醒与材料进度"],
          ["② 专属理赔管家端", "只读透视安安建议提案、工单流转与人工把关"],
          ["③ 管理端证据透视", "实时核验规则门禁、决策回执与时效预警"],
        ],
      },
      awaiting: {
        badge: "已验权 · 实时监听待报案",
        title: "已验权 · 等待客户提交合成报案",
        desc: customDesc || "当前单案尚未发起合成报案，大屏正保持只读监听；客户在手机端提交合成报案后，三端同案画面将自动亮起。",
        items: [
          ["① 客户席发起报案", "在同服办理端勾选演练知情确认并提交合成报案"],
          ["② 管家席同步响应", "专属理赔管家端即时接收建群、派单与核验节点"],
          ["③ 切后台自动清屏", "大屏全程纯只读零写入，切换标签页或失权立即清屏"],
        ],
      },
      blocked: {
        badge: "权限核验提示",
        title: "当前暂未载入可展示的演练场次",
        desc: customDesc || "请确认已使用具备项目超管权限的平台账号登录，并点击上方「重新读取场次」重试。",
        items: [
          ["① 核对平台登录态", "确保当前浏览器会话已登录且未过期"],
          ["② 核对观察权限", "三端投屏仅限授权项目超管只读观察"],
          ["③ 点击重试读取", "权限就绪后点击「重新读取场次」即可恢复选择"],
        ],
      },
    };
    const spec = presets[mode] ?? presets.ready;
    emptyBadge.textContent = spec.badge;
    emptyTitle.textContent = spec.title;
    emptyDesc.textContent = spec.desc;
    emptySteps.replaceChildren(...spec.items.map(([k, v]) => {
      const li = el("li");
      li.append(el("strong", "", k), el("span", "", v));
      return li;
    }));
  }
  updateEmptyGuide("ready");

  sessionLabel.append(session);
  packLabel.append(pack);
  const connect = action("确认同案并展示", () => {
    if (!entered || !session.value || !pack.value) return;
    connected = { session: session.value, pack: pack.value };
    mirror.open("mirror", pack.value);
  });
  const stop = action("停止展示", () => {
    connected = undefined;
    mirror.stop();
  });
  const retry = action("重新读取场次", () => { void loadCatalog(true); });
  retry.hidden = true;
  toolbar.append(sessionLabel, packLabel, connect, stop, retry, notice);
  const instance = ++stageInstance;
  const chrome = el("div", "claim-live-chrome");
  chrome.id = "claim-live-chrome-" + instance;
  const headerNodes = (options.headerNodes ?? []).filter(Boolean);
  chrome.append(...headerNodes, heading, toolbar);
  const customer = frame(instance, "customer", "客户端", "客户对话");
  const staff = frame(instance, "desk", "员工端", "专属理赔管家");
  const management = frame(instance, "manager", "管理端", "案件监看 · 只读");
  const columns = [customer, staff, management];
  for (const pane of columns) {
    const role = pane.box.dataset.pane;
    const choice = action(pane.box.getAttribute("aria-label"), () => {
      const previous = columns.find(column => column.box.dataset.pane === grid.dataset.selected);
      previous.overlay.close();
      mediaOverlays.delete(previous);
      grid.dataset.selected = role;
      for (const button of rolePicker.children) {
        button.setAttribute("aria-pressed", String(button === choice));
      }
      choice.focus({ preventScroll: true });
    });
    choice.setAttribute("aria-pressed", String(role === grid.dataset.selected));
    rolePicker.append(choice);
  }
  for (const pane of [customer, staff]) {
    pane.stage = el("p", "claim-frame-stage");
    pane.stream.before(pane.stage);
  }
  grid.append(...columns.map(pane => pane.box));
  panels.append(rolePicker, grid, emptyGuide);

  let liveActive = false;
  let controlsOpen = false;
  const toggle = action("场次控制 ▾", () => {
    if (!liveActive) return;
    applyChromeState(true, !controlsOpen);
  });
  toggle.className = "claim-live-toggle";
  toggle.setAttribute("aria-controls", chrome.id);
  toggle.setAttribute("aria-expanded", "false");
  toggle.hidden = true;

  function applyChromeState(nextActive, nextOpen) {
    liveActive = nextActive;
    controlsOpen = nextActive ? nextOpen : false;
    root.dataset.liveActive = String(liveActive);
    root.dataset.controlsOpen = String(liveActive ? controlsOpen : true);
    toggle.hidden = !liveActive;
    toggle.setAttribute("aria-expanded", String(controlsOpen));
    toggle.textContent = controlsOpen ? "收起控制 ▴" : "场次控制 ▾";
    const hideChrome = liveActive && !controlsOpen;
    const focusInsideChrome = chrome.contains(document.activeElement);
    chrome.hidden = hideChrome;
    if (hideChrome && focusInsideChrome) toggle.focus({ preventScroll: true });
  }

  root.append(toggle, identityNode, chrome, panels);
  container.append(root);

  const onDocPointerDown = event => {
    if (!liveActive || !controlsOpen) return;
    if (chrome.contains(event.target) || toggle.contains(event.target)) return;
    applyChromeState(true, false);
  };
  const onDocKeyDown = event => {
    if (event.key !== "Escape" || !liveActive || !controlsOpen) return;
    if (root.querySelector("dialog[open]") || document.querySelector("dialog.director-console[open]")) return;
    event.preventDefault();
    applyChromeState(true, false);
    toggle.focus({ preventScroll: true });
  };
  const applySimClock = detail => {
    const state = applySimClockToRoot(management.stream, detail);
    applySimClockToRoot(management.dialog, detail);
    if (!state.simulated) {
      delete root.dataset.simHours;
      delete root.dataset.simFuse;
      for (const pane of columns) {
        pane.simBanner.hidden = true;
        pane.simBanner.textContent = "";
        pane.simBanner.className = "claim-sim-banner";
      }
      return;
    }
    const levelText = state.fuseLevel === "none" ? "正常" : state.fuseLevel;
    root.dataset.simHours = String(state.hours);
    root.dataset.simFuse = state.fuseLevel;
    const copyByRole = {
      customer: `[模拟推进 +${state.hours}h · ${state.fuseLabel}] 当前为前端演示态，不改变真实时效。`,
      desk: `[模拟推进 +${state.hours}h · 管家时效 ${levelText} · ${state.fuseLabel}] 模拟态提示，零写库。`,
      manager: `[模拟推进 +${state.hours}h · 熔断预览 ${levelText}] 纯前端模拟态，不计入真实考核。`,
    };
    for (const pane of columns) {
      const role = pane.box.dataset.pane;
      pane.simBanner.className = `claim-sim-banner is-${state.fuseLevel}`;
      pane.simBanner.textContent = copyByRole[role] ?? copyByRole.manager;
      pane.simBanner.hidden = false;
    }
  };
  const onSimClock = event => applySimClock(event?.detail);
  document.addEventListener("pointerdown", onDocPointerDown);
  document.addEventListener("keydown", onDocKeyDown);
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("claimagent:sim-clock", onSimClock);
  }

  const director = document.querySelector("[data-director-trigger]")
    ? null
    : mountDirectorConsole({ readOnlyStage: true });

  let catalog = [];
  let catalogRequest;
  let entered = false;
  let connected;
  let current;
  let lastInsightsSig = "";
  let mediaCurrent = new Map();
  const mediaOverlays = new Map();
  let userSession = options.session;
  let userPack = options.pack;

  const showImage = (pane, id, opener) => {
    const url = mediaCurrent.get(id);
    if (!url) return;
    const image = el("img", "claim-evidence-photo");
    image.alt = "已核验的合成影像";
    image.src = url;
    mediaOverlays.set(pane, id);
    pane.overlay.open({ title: "合成影像", content: image, opener: () => findMediaButton(pane.stream, id) ?? opener, view: "photo" });
  };
  customer.footer.append(action("资料与进度", opener => {
    if (!current) return;
    mediaOverlays.delete(customer);
    customer.overlay.open({ title: "资料与进度", content: materialContent(current.mirror.customerPane, current.evidence?.singleCase), opener, view: "materials" });
  }));
  staff.footer.append(action("案件与工具", opener => {
    if (!current) return;
    mediaOverlays.delete(staff);
    staff.overlay.open({ title: "案件与工具", content: staffContent(current.mirror.staffPane, current.evidence?.singleCase), opener, view: "staffTools" });
  }));
  evidenceButtons(management.footer, (view, opener) => {
    if (current) management.overlay.open({ title: evidenceViews[view], content: evidenceDetails(current, view), opener, view });
  });

  function clearContent() {
    current = undefined;
    mediaOverlays.clear();
    mediaCurrent = new Map();
    heading.textContent = "";
    for (const pane of columns) {
      pane.overlay.close();
      pane.stream.replaceChildren();
      if (pane.stage) pane.stage.textContent = "";
    }
    rolePicker.hidden = grid.hidden = true;
    emptyGuide.hidden = false;
    updateEmptyGuide("ready");
    stop.hidden = true;
    applyChromeState(false, false);
  }

  function clearCatalog() {
    catalog = [];
    session.replaceChildren();
    pack.replaceChildren();
    session.disabled = pack.disabled = connect.disabled = true;
  }

  function showPacks() {
    const selectedSession = catalog.find(row => row.id === session.value);
    createOptions(pack, selectedSession?.cases ?? [], userPack, "pack", "选择案件");
    connect.disabled = !pack.value;
  }

  session.addEventListener("change", () => {
    connected = undefined;
    mirror.stop("场次已切换，请核对案件");
    userSession = session.value;
    userPack = undefined;
    showPacks();
    showObserver();
  });
  pack.addEventListener("change", () => {
    connected = undefined;
    mirror.stop("案件已切换，请核对后确认");
    userPack = pack.value;
    connect.disabled = !pack.value;
    showObserver();
  });

  const showObserver = () => {
    const title = catalog.find(item => item.id === session.value)?.title;
    const scope = [title, pack.value && `${pack.value} 组`].filter(Boolean).join(" · ");
    viewer.update({ role: "observer", scope, status: catalog.length ? "ready" : "unassigned" });
  };
  const scope = packId => new URLSearchParams({ session: connected?.session ?? "", pack: packId });
  const mirror = createMirror({
    snapshotPath: (_view, packId) => stageApi + "snapshot?" + scope(packId),
    mediaPath: (id, packId) => stageApi + "media/" + encodeURIComponent(id) + "?" + scope(packId),
    awaitingReport: (payload, packId) =>
      payload?.awaitingReport === true && payload.session === connected?.session && payload.pack === packId,
    onAwaitingReport() {
      showObserver();
      emptyGuide.hidden = false;
      updateEmptyGuide("awaiting");
      stop.hidden = false;
    },
    project(payload, _view, packId) {
      if (!payload || payload.session !== connected?.session || payload.pack !== packId ||
          payload.mirror?.batch !== payload.session || payload.mirror?.asOf !== payload.asOf ||
          !validEvidence(payload.evidence)) return null;
      return payload.mirror;
    },
    clear: clearContent,
    status: message => { notice.textContent = message; },
    onFailure() {
      viewer.update({ status: "checking" });
      connected = undefined;
      clearCatalog();
      if (entered && !document.hidden) void loadCatalog();
    },
    render(_view, data, media, payload) {
      showObserver();
      current = { ...payload, caseId: data.caseId, title: data.title, stageLabel: data.stageLabel };
      mediaCurrent = media;
      const sessionTitle = catalog.find(item => item.id === payload.session)?.title ?? "合成演练";
      const caliberTag = payload.evidence?.singleCase?.injuryCase ? "合成演练 · 分流沿用单一总估损口径（ADR 0005）" : "";
      heading.textContent = [sessionTitle, payload.pack + " 组", data.caseId, data.stageLabel, caliberTag].filter(Boolean).join(" · ");
      const wasActive = liveActive;
      rolePicker.hidden = grid.hidden = false;
      emptyGuide.hidden = true;
      stop.hidden = false;
      if (!wasActive) applyChromeState(true, false);
      for (const [pane, projection, side] of [
        [customer, data.customerPane, "customer"], [staff, data.staffPane, "adjuster"],
      ]) {
        const openId = mediaOverlays.get(pane);
        if (openId && !media.has(openId)) {
          pane.overlay.close();
          mediaOverlays.delete(pane);
        }
        updateTimeline(pane.stream, pane.stage, data, projection, side, media,
          (id, opener) => showImage(pane, id, opener));
      }
      const prevTop = management.stream.scrollTop;
      management.stream.replaceChildren(evidenceSummary(current));
      management.stream.scrollTop = prevTop;
      const insightsSig = JSON.stringify(current.insights ?? null);
      const pulseInsights = lastInsightsSig && insightsSig !== lastInsightsSig;
      lastInsightsSig = insightsSig;
      const ananStatus = current?.mirror?.staffPane?.ananStatus ?? data.staffPane?.ananStatus;
      const updateClock = now => {
        const activeTimer = data.staffPane?.timer?.mode === "waiting" || data.staffPane?.timer?.mode === "thinking"
          ? data.staffPane.timer
          : data.customerPane?.timer;
        const label = formatAnanClock(activeTimer, now, ananStatus);
        for (const clockEl of root.querySelectorAll("[data-anan-clock]")) {
          clockEl.textContent = label;
        }
      };
      updateClock(data.asOf);
      if (pulseInsights) {
        const card = management.stream.querySelector("[data-ai-insights]");
        if (card) {
          card.classList.add("claim-pulse");
          setTimeout(() => card.classList.remove("claim-pulse"), 900);
        }
      }
      if (customer.dialog.dataset.view === "materials") {
        customer.overlay.replaceContent(materialContent(data.customerPane, current.evidence?.singleCase));
      }
      if (staff.dialog.dataset.view === "staffTools") {
        staff.overlay.replaceContent(staffContent(data.staffPane, current.evidence?.singleCase));
      }
      const view = management.dialog.dataset.view;
      if (view) management.overlay.replaceContent(evidenceDetails(current, view));
      return updateClock;
    },
  });

  async function loadCatalog(manualRetry = false) {
    if (!entered || catalogRequest || document.hidden) return;
    const controller = new AbortController();
    catalogRequest = controller;
    retry.setAttribute("aria-disabled", "true");
    notice.textContent = "正在核验场次访问权限…";
    let failure = "场次目录暂时不可用，请重新读取。";
    let seatStatus = "unavailable";
    const timeout = setTimeout(() => controller.abort(), 2200);
    try {
      const response = await fetch(apiUrl(stageApi + "sessions"), {
        cache: "no-store", credentials: "same-origin", redirect: "manual", signal: controller.signal,
      });
      if (response.type === "opaqueredirect" || (response.status >= 300 && response.status < 400) || response.status === 401) {
        failure = "平台登录失效，请登录后重新读取场次。";
        seatStatus = "unauthenticated";
      }
      if (response.status === 403) {
        failure = "当前会话没有项目超管权限，请核对后重新读取场次。";
        seatStatus = "unassigned";
      }
      if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) throw new Error("无法读取场次");
      const result = await response.json();
      if (!entered || document.hidden || catalogRequest !== controller) return;
      controller.signal.throwIfAborted();
      if (!Array.isArray(result?.sessions) || !result.sessions.every(item => item &&
          typeof item.id === "string" && typeof item.title === "string" && typeof item.active === "boolean" &&
          Array.isArray(item.cases) && item.cases.every(row => row && typeof row.pack === "string" && typeof row.title === "string"))) {
        throw new Error("场次目录无法核对");
      }
      catalog = result.sessions;
      createOptions(session, catalog, userSession, "id", "选择场次");
      showPacks();
      showObserver();
      notice.textContent = catalog.length ? "请与两部手机核对场次和案件" : "暂无获准演练场次";
      if (!liveActive) {
        emptyGuide.hidden = false;
        updateEmptyGuide(catalog.length ? "ready" : "blocked", catalog.length ? "" : "当前没有获准展示的活跃演练场次。");
      }
      if (manualRetry && document.activeElement === retry) {
        (session.disabled ? notice : session).focus({ preventScroll: true });
      }
      retry.hidden = true;
    } catch {
      if (catalogRequest === controller && entered && !document.hidden) {
        clearCatalog();
        notice.textContent = failure;
        emptyGuide.hidden = false;
        updateEmptyGuide("blocked", failure);
        viewer.update({ status: seatStatus });
        retry.hidden = false;
      }
    } finally {
      clearTimeout(timeout);
      if (catalogRequest === controller) {
        catalogRequest = undefined;
        retry.removeAttribute("aria-disabled");
      }
    }
  }

  function suspend() {
    viewer.clear();
    catalogRequest?.abort();
    catalogRequest = undefined;
    connected = undefined;
    retry.hidden = true;
    clearCatalog();
    mirror.stop("已清除展示，请重新核对场次与案件。");
  }
  clearCatalog();
  clearContent();
  const onStageVisibility = () => {
    if (!entered) return;
    if (document.hidden) suspend();
    else void loadCatalog();
  };
  const onStagePageShow = event => { if (entered && event.persisted) void loadCatalog(); };
  document.addEventListener("visibilitychange", onStageVisibility);
  window.addEventListener("pagehide", suspend);
  window.addEventListener("pageshow", onStagePageShow);
  return {
    enter() {
      if (entered) return;
      entered = true;
      void loadCatalog();
    },
    leave() {
      entered = false;
      suspend();
    },
    destroy() {
      entered = false;
      suspend();
      mirror.destroy();
      director?.destroy();
      applySimClock(null);
      document.removeEventListener("pointerdown", onDocPointerDown);
      document.removeEventListener("keydown", onDocKeyDown);
      if (typeof window !== "undefined" && typeof window.removeEventListener === "function") {
        window.removeEventListener("claimagent:sim-clock", onSimClock);
      }
      document.removeEventListener("visibilitychange", onStageVisibility);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", onStagePageShow);
    },
  };
}

function validEvidence(data) {
  return data && ["events", "promises", "workOrders"].every(key =>
    Array.isArray(data[key]) && data[key].every(item => item && typeof item === "object" && !Array.isArray(item)));
}

function createOptions(select, rows, preferred, key, label) {
  const placeholder = el("option", "", label);
  placeholder.value = "";
  select.replaceChildren(placeholder, ...rows.map(item => {
    const option = el("option", "", key === "id"
      ? item.title + (item.active ? "" : " · 历史场次")
      : item.pack + " 组 · " + item.title);
    option.value = item[key];
    return option;
  }));
  const fallback = key === "id" ? rows.find(item => item.active) ?? rows[0] : rows.length === 1 ? rows[0] : null;
  select.value = rows.some(item => item[key] === preferred) ? preferred : fallback?.[key] ?? "";
  select.disabled = rows.length === 0;
}

const standalone = typeof document !== "undefined" ? document.querySelector("#v4-live-stage-standalone") : null;
if (standalone) {
  const query = new URLSearchParams(location.search);
  mountLiveMirror(standalone, {
    session: query.get("session"),
    pack: query.get("pack"),
    pane: query.get("pane"),
  }).enter();
}
