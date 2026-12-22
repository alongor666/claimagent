// ClaimAgent 双模应用壳总导航交互与探测脚本（严格消费 route-registry.js 与 api-client.js 冻结契约）
import { NAV_GROUPS, NAV_ROUTES, evaluateRouteAccess, resolveNavContext, resolveRouteHref } from "./route-registry.js";
import { createProbeClient } from "./api-client.js";

const SIDEBAR_KEY = "claimagent-sidebar-collapsed";
const LEGACY_SIDEBAR_KEY = "claimagent:nav-sidebar-collapsed";
const THEME_KEY = "claimagent-theme";
const LEGACY_THEME_KEY = "claimagent:nav-theme";
const DESKTOP_MQ = "(min-width: 1024px)";
const COPY_RESET_MS = 1800;

const CODEX_GLOBAL_ENTRIES = [
  { routeId: "v4-show", icon: "▶", label: "V4 正式路演" },
  { routeId: "lifecycle-overview", icon: "◎", label: "30 秒全貌与沙盘" },
  { routeId: "status-overview", icon: "⊞", label: "项目动态与进展" },
  { routeId: "manager-workspace", icon: "⚖", label: "质检与管理总控", gate: "manager" },
];

const CODEX_WORKSPACES = [
  {
    id: "8791",
    label: "车损单案 · 26 步（8791）",
    items: [
      { routeId: "single-v3", label: "02 组 · 单案 26 步", gate: "smartDesk" },
      { routeId: "single-live-stage", label: "02 组 · 单案三端投屏", gate: "liveStage" },
    ],
  },
  {
    id: "8792",
    label: "人伤单案 · 18 步（8792）",
    items: [
      { routeId: "injury-v3", label: "11 组 · 人伤 18 步", gate: "smartDesk" },
      { routeId: "injury-live-stage", label: "11 组 · 人伤三端投屏", gate: "liveStage" },
    ],
  },
  {
    id: "8790",
    label: "十组常驻多案（8790）",
    items: [
      { routeId: "chat-v3", label: "我的服务群", gate: "seat" },
      { routeId: "v4-live-stage", label: "十组同案镜像大屏", gate: "liveStage" },
      { routeId: "v5-show", label: "V5 同案观察复盘", gate: "observer" },
    ],
  },
];

const LIVE_STAGE_ROUTE_IDS = new Set(["single-live-stage", "injury-live-stage", "v4-live-stage"]);

const CODEX_FOOT_ENTRIES = [
  { routeId: "workbuddy-guide", label: "需求采访指引" },
  { routeId: "readiness-checks", label: "17 项验收单" },
  { routeId: "plan-submit", label: "方案收集" },
  { routeId: "collab-portal", label: "协作门户" },
];

const TONE = { ready: "is-ok", checking: "is-info", session_expired: "is-danger", unavailable_session: "is-warn", offline: "is-warn" };
const HEALTH_META = {
  idle: ["探测中", "is-info"],
  ok: ["在线", "is-ok"],
  session_expired: ["登录已失效", "is-danger"],
  gateway_unavailable: ["网关暂不可用", "is-danger"],
};

const safeGet = (s, k) => { try { return s ? s.getItem(k) : null; } catch { return null; } };
const safeSet = (s, k, v) => { try { if (s) s.setItem(k, v); } catch { /* 受限环境降级内存态 */ } };
const isValidHealth = r => r?.kind === "ok" && r.ok === true && r.service === "claimagent";
const isIme = ev => Boolean(ev?.isComposing || ev?.keyCode === 229);
const chip = (text, tone = "") => ({ text, tone });
const cleanDisplayName = (raw, maxLen = 40) => (
  typeof raw === "string"
    ? Array.from(raw.replace(/[\u0000-\u001F\u007F-\u009F]/g, "").trim()).slice(0, maxLen).join("")
    : ""
);

function deriveNavRoleLabel(caps, { offline, expired, healthKind }) {
  if (offline) return "三件套零外联模式";
  if (expired) return "请重新登录既有平台";
  if (caps && typeof caps === "object") {
    if (caps.liveStage === true) return "超管只读观察席";
    if (caps.manager === true) return "管理观察席";
    if (caps.observer === true) return "受控观察席";
    if (caps.seat === true) return "一线办理席";
    return "平台访问视角";
  }
  if (healthKind === "ok") return "平台会话";
  if (healthKind === "idle") return "正在核对席位…";
  return "服务未就绪";
}

function isEditableTarget(target) {
  if (!target || typeof target !== "object") return false;
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable) return true;
  const editable = target.closest?.("[contenteditable]");
  return Boolean(editable && editable.getAttribute("contenteditable") !== "false");
}

function formatSidebarTag(route, access, isOffline) {
  if (isOffline && route.onlineOnly) return "需联网";
  switch (access.state) {
    case "offline": return "离线";
    case "session_expired": return "需重登";
    case "unavailable_session": return "不可用";
    case "disabled": return "未启用";
    case "checking": return "检测中";
    default: return "不可用";
  }
}

function buildHealthChips(st) {
  if (st.offline) {
    return [
      chip("主服务 8790 · 离线预览", "is-warn"),
      chip("单案 8791 · 需联网", "is-warn"),
      chip("人伤 8792 · 需联网", "is-warn"),
      chip("V5 观察 · 需联网", "is-warn"),
    ];
  }
  const hm = HEALTH_META[st.healthKind];
  const items = [hm
    ? chip(`主服务 8790 · ${hm[0]}${st.healthKind === "gateway_unavailable" ? ` (${st.healthStatus || 502})` : ""}`, hm[1])
    : st.healthKind === "app_unavailable"
      ? chip(`主服务 8790 · 应用未就绪 (${st.healthStatus || 503})`, "is-warn")
      : chip("主服务 8790 · 未连通", "is-warn")];
  items.push(st.singleKind === "idle" ? chip("单案 8791 · 探测中", "is-info")
    : st.singleReady === true ? chip("单案 8791 · 在线", "is-ok")
    : st.singleKind === "session_expired" ? chip("单案 8791 · 登录已失效", "is-danger")
    : chip("单案 8791 · 离线/未挂载"));
  items.push(st.injuryKind === "idle" ? chip("人伤 8792 · 探测中", "is-info")
    : st.injuryReady === true ? chip("人伤 8792 · 在线", "is-ok")
    : st.injuryKind === "session_expired" ? chip("人伤 8792 · 登录已失效", "is-danger")
    : chip("人伤 8792 · 离线/未挂载"));
  const sk = st.scopeProbe.kind;
  const packSuffix = Array.isArray(st.scopeProbe.packs) ? ` (${st.scopeProbe.packs.length})` : "";
  items.push(sk === "idle" ? chip("V5 观察 · 探测中", "is-info")
    : sk === "ok" ? chip(`V5 观察 · 已授权${packSuffix}`, "is-ok")
    : sk === "forbidden" ? chip("V5 观察 · 当前会话不可用", "is-warn")
    : sk === "session_expired" ? chip("V5 观察 · 登录已失效", "is-danger")
    : chip("V5 观察 · 受控未开启"));
  if (st.planSessionExpired) items.push(chip("方案收集 · 登录已失效", "is-danger"));
  else if (st.planEnabled === true) items.push(chip("方案收集 · 已启用", "is-ok"));
  else if (st.planEnabled === false) items.push(chip("方案收集 · 未启用"));
  else if (st.planHeadKind === "unavailable") items.push(chip("方案收集 · 暂不可用", "is-warn"));
  if (st.portalEnabled === true) items.push(chip("协作门户 · 已启用", "is-ok"));
  return items;
}

function setInert(el, on) {
  if (!el) return;
  if (on) el.setAttribute("inert", ""); else el.removeAttribute("inert");
  try { el.inert = on; } catch { /* 兼容非标准 DOM */ }
}

function setLinkHref(el, href) {
  if (href) { el.setAttribute("href", href); el.removeAttribute("aria-disabled"); el.removeAttribute("tabindex"); }
  else { el.removeAttribute("href"); el.setAttribute("aria-disabled", "true"); el.setAttribute("tabindex", "-1"); }
}

async function writeClipboardText(doc, nav, text, isDestroyed) {
  if (typeof nav?.clipboard?.writeText === "function") {
    try { await nav.clipboard.writeText(text); return true; } catch { /* 降级 textarea */ }
  }
  if (isDestroyed?.()) return false;
  if (!doc?.createElement || !doc.body) return false;
  const area = doc.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  doc.body.appendChild(area);
  try { area.select(); return Boolean(doc.execCommand?.("copy")); } catch { return false; } finally { area.remove(); }
}

export function initNavShell({
  win = globalThis.window,
  doc = globalThis.document,
  nav = globalThis.navigator,
  locationLike = null,
  fetchImpl = undefined,
  timeoutMs = 8000,
  storage = undefined,
} = {}) {
  const ids = {
    root: "nav-app", sidebar: "nav-sidebar", sidebarNav: "nav-sidebar-nav", backdrop: "nav-backdrop",
    sidebarFootLinks: "nav-sidebar-foot-links", userName: "nav-user-name", userRole: "nav-user-role",
    settingsBtn: "nav-settings-btn", settingsMenu: "nav-settings-menu",
    topbar: "nav-topbar", main: "nav-main", footer: "nav-footer", sidebarToggle: "nav-sidebar-toggle",
    sidebarCollapse: "nav-sidebar-collapse", drawerClose: "nav-drawer-close", searchInput: "nav-search",
    searchKbd: "nav-search-kbd", searchClear: "nav-search-clear", searchStatus: "nav-search-status",
    emptyState: "nav-empty-state", emptyReset: "nav-empty-reset", themeToggle: "nav-theme-toggle",
    refreshBtn: "nav-refresh-btn", healthChips: "nav-health-chips", authAlert: "nav-auth-alert",
    recheckBtn: "nav-recheck-btn", envPill: "env-pill", offlineBanner: "offline-banner",
    footerAuth: "footer-auth", dirDetails: "nav-directory", dirList: "nav-dir-list",
    dirCopyAll: "nav-dir-copy-all", dirFeedback: "nav-dir-feedback",
  };
  const el = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, doc.getElementById(id)]));
  const resolvedStorage = storage !== undefined ? storage : (() => { try { return win?.localStorage ?? null; } catch { return null; } })();
  const context = resolveNavContext(locationLike ?? {
    protocol: win?.location?.protocol ?? "file:",
    pathname: win?.location?.pathname ?? "/",
    origin: win?.location?.origin ?? "",
    port: win?.location?.port ?? "",
    offlineBundle: doc.documentElement?.dataset?.offlineBundle === "true",
  });
  const isOffline = context.mode === "offline-file";
  const routeMap = new Map(NAV_ROUTES.map(r => [r.id, r]));
  const groupMap = new Map(NAV_GROUPS.map(g => [g.id, g]));
  const probeClient = createProbeClient({ fetchImpl, timeoutMs });
  const copyTimers = new Map();
  let destroyed = false, copySeq = 0;
  let activeEpoch = 0, lastTrigger = null, dirDirty = true;
  let lastAnchorSig = "", lastHealthSig = "", lastSidebarSig = "", lastDirSig = "";

  const savedCollapsed = safeGet(resolvedStorage, SIDEBAR_KEY) ?? safeGet(resolvedStorage, LEGACY_SIDEBAR_KEY);
  const savedTheme = safeGet(resolvedStorage, THEME_KEY) ?? safeGet(resolvedStorage, LEGACY_THEME_KEY);
  const state = {
    offline: isOffline, filter: "all", query: "",
    sidebarCollapsed: savedCollapsed === "true",
    drawerOpen: false, settingsOpen: false, darkTheme: savedTheme === "dark",
    capabilities: null, userDisplayName: "",
    healthKind: isOffline ? "offline" : "idle", healthStatus: null,
    singleKind: isOffline ? "offline" : "idle", singleReady: isOffline ? false : null,
    injuryKind: isOffline ? "offline" : "idle", injuryReady: isOffline ? false : null,
    mirrorEnabled: isOffline ? false : null,
    portalEnabled: isOffline ? false : null, planEnabled: isOffline ? false : null,
    portalHeadKind: isOffline ? "not_found" : "idle", planHeadKind: isOffline ? "not_found" : "idle",
    portalSessionExpired: false, planSessionExpired: false, scopeProbe: { kind: "idle", packs: null, observer: false },
  };

  const mediaQuery = typeof win?.matchMedia === "function" ? win.matchMedia(DESKTOP_MQ) : null;
  const isDesktop = () => {
    if (mediaQuery && typeof mediaQuery.matches === "boolean") return mediaQuery.matches;
    return (win?.innerWidth ?? 1280) >= 1024;
  };
  const tabs = [...doc.querySelectorAll(".filter-tab")];
  const routeAnchors = [...doc.querySelectorAll("[data-route-id]")];
  const portalAnchors = [...doc.querySelectorAll("[data-portal]")];
  const singleBadge = doc.querySelector("[data-nav-single-status]");
  const injuryBadge = doc.querySelector("[data-nav-injury-status]");

  const isInteractiveLink = link => Boolean(link && !link.hasAttribute("aria-disabled") && link.getAttribute("href"));
  const buildRouteSearchText = (node, route) => {
    const parts = [node.textContent || ""];
    if (route) parts.push(route.title, route.summary, route.relativePath, ...(route.keywords ?? []));
    return parts.join(" ").toLowerCase();
  };

  // 启动时一次性预索引搜索文本与主/子链接，输入零 querySelectorAll
  const groupIndex = [...doc.querySelectorAll("[data-group]")].map(grp => ({
    el: grp,
    groupId: grp.dataset.group,
    cards: [...grp.querySelectorAll("[data-nav-card]")].map(card => {
      const linkNodes = card.tagName === "A" && card.dataset.routeId
        ? [card]
        : [...card.querySelectorAll("a[data-route-id]")];
      const links = linkNodes.map(node => ({
        el: node,
        searchText: buildRouteSearchText(node, routeMap.get(node.dataset.routeId)),
      }));
      const parts = [card.textContent || ""];
      for (const node of linkNodes) {
        const r = routeMap.get(node.dataset.routeId);
        if (r) parts.push(r.title, r.summary, r.relativePath, ...(r.keywords ?? []));
      }
      const ownParts = [];
      for (const child of card.querySelectorAll("h3, p, strong, .pill")) {
        if (!child.closest?.("a[data-route-id]")) ownParts.push(child.textContent || "");
      }
      const cardOwnText = (card.tagName === "A" ? parts : ownParts).join(" ").toLowerCase();
      const primaryLink = card.tagName === "A" ? card : linkNodes[0] ?? null;
      return { el: card, searchText: parts.join(" ").toLowerCase(), cardOwnText, primaryLink, links };
    }),
  }));

  const applyTheme = () => {
    doc.documentElement.classList.toggle("theme-dark", state.darkTheme);
    doc.documentElement.dataset.theme = state.darkTheme ? "dark" : "light";
    if (el.themeToggle) {
      el.themeToggle.setAttribute("aria-pressed", String(state.darkTheme));
      el.themeToggle.textContent = state.darkTheme ? "浅色主题" : "暗色主题";
    }
  };

  const syncShellLayout = () => {
    const desktop = isDesktop();
    if (desktop && state.drawerOpen) { state.drawerOpen = false; lastTrigger = null; }
    if (el.root) {
      el.root.dataset.sidebarCollapsed = String(desktop && state.sidebarCollapsed);
      el.root.dataset.layoutMode = desktop ? "desktop" : "mobile";
    }
    if (el.sidebar) {
      const openDrawerNow = !desktop && state.drawerOpen;
      el.sidebar.hidden = desktop ? state.sidebarCollapsed : !state.drawerOpen;
      el.sidebar.dataset.drawerOpen = String(openDrawerNow);
      if (openDrawerNow) { el.sidebar.setAttribute("role", "dialog"); el.sidebar.setAttribute("aria-modal", "true"); }
      else { el.sidebar.removeAttribute("role"); el.sidebar.removeAttribute("aria-modal"); }
      setInert(el.sidebar, desktop ? state.sidebarCollapsed : !state.drawerOpen);
    }
    const trap = !desktop && state.drawerOpen;
    if (el.backdrop) el.backdrop.hidden = !trap;
    setInert(el.topbar, trap); setInert(el.main, trap); setInert(el.footer, trap);
    if (el.sidebarToggle) {
      const expanded = desktop ? !state.sidebarCollapsed : state.drawerOpen;
      const toggleLabel = desktop
        ? (expanded ? "收起左侧导航栏" : "展开左侧导航栏")
        : (expanded ? "关闭导航抽屉" : "打开导航抽屉");
      el.sidebarToggle.setAttribute("aria-expanded", String(expanded));
      el.sidebarToggle.setAttribute("aria-label", toggleLabel);
      el.sidebarToggle.setAttribute("title", toggleLabel);
    }
  };

  const openDrawer = trigger => {
    if (isDesktop()) return;
    lastTrigger = trigger ?? el.sidebarToggle ?? null;
    state.drawerOpen = true;
    syncShellLayout();
    (el.drawerClose || el.sidebar?.querySelector("a:not([aria-disabled='true']), button"))?.focus?.();
  };

  const closeDrawer = (restoreFocus = true) => {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    syncShellLayout();
    if (restoreFocus) lastTrigger?.focus?.();
    lastTrigger = null;
  };

  const resolveRouteState = route => {
    const resolved = resolveRouteHref(route, context);
    const expired = (route.probeGate === "portal" && state.portalSessionExpired)
      || (route.probeGate === "plan" && state.planSessionExpired)
      || (route.probeGate === "single8791" && state.singleKind === "session_expired")
      || (route.probeGate === "injury8792" && state.injuryKind === "session_expired");
    const access = expired
      ? { state: "session_expired", label: "登录已失效", interactive: false }
      : evaluateRouteAccess(route, {
        offline: state.offline, portalEnabled: state.portalEnabled, planEnabled: state.planEnabled,
        portalProbeKind: state.portalHeadKind, planProbeKind: state.planHeadKind,
        singleReady: state.singleReady, injuryReady: state.injuryReady, healthKind: state.healthKind,
      }, state.scopeProbe);
    return { href: resolved.href, access, interactive: Boolean(resolved.href) && !resolved.disabled && access.interactive };
  };

  const getDirPath = r => (state.offline && r.offlineHref ? r.offlineHref
    : r.hrefKind === "single8791" && context.singleBaseUrl ? `${context.singleBaseUrl}${r.relativePath}`
    : r.hrefKind === "injury8792" && context.injuryBaseUrl ? `${context.injuryBaseUrl}${r.relativePath}`
    : r.relativePath);

  const clearCopied = (btn, restoreLabel) => {
    if (!btn) return;
    const prev = copyTimers.get(btn);
    if (prev) { clearTimeout(prev); copyTimers.delete(btn); }
    btn.textContent = restoreLabel;
    btn.classList?.remove?.("is-copied");
    delete btn.dataset.copied;
  };

  const flashCopied = (btn, restoreLabel) => {
    if (destroyed || !btn) return;
    const prev = copyTimers.get(btn);
    if (prev) clearTimeout(prev);
    btn.textContent = "已复制 ✓";
    btn.classList?.add?.("is-copied");
    btn.dataset.copied = "true";
    copyTimers.set(btn, setTimeout(() => {
      copyTimers.delete(btn);
      if (destroyed) return;
      btn.textContent = restoreLabel;
      btn.classList?.remove?.("is-copied");
      delete btn.dataset.copied;
    }, COPY_RESET_MS));
  };

  const ensureBadge = (anchor, text, cls, tone = "") => {
    let badge = anchor.querySelector('[data-nav-badge="true"]');
    if (!text) { badge?.remove(); return; }
    if (!badge) {
      badge = doc.createElement("span");
      badge.dataset.navBadge = "true";
      (anchor.querySelector("strong") || anchor.querySelector("span") || anchor).appendChild(badge);
    }
    badge.className = `${cls}${tone ? ` ${tone}` : ""}`;
    badge.textContent = text;
  };

  const applyAnchor = (anchor, route, { href, access, interactive }) => {
    if (route.id === "collab-portal") {
      const show = !state.offline && state.portalEnabled === true && !state.portalSessionExpired;
      anchor.hidden = !show;
      setLinkHref(anchor, show && interactive ? href : null);
      return;
    }
    if (route.id === "plan-submit") {
      const hidePlan = !state.offline && state.planEnabled === false && !state.planSessionExpired;
      anchor.hidden = hidePlan;
      anchor.dataset.capabilityHidden = hidePlan ? "true" : "false";
      setLinkHref(anchor, !hidePlan && interactive ? href : null);
      if (hidePlan || interactive) ensureBadge(anchor, "", "route-state-badge");
      else if (state.offline && route.onlineOnly) ensureBadge(anchor, "需联网登录", "offline-badge");
      else if (access.state !== "ready") ensureBadge(anchor, access.label, "route-state-badge", TONE[access.state]);
      return;
    }
    if (LIVE_STAGE_ROUTE_IDS.has(route.id)) {
      const hideStage = !state.offline && state.capabilities?.liveStage === false;
      anchor.hidden = hideStage;
      const subRow = anchor.parentNode;
      if (subRow?.classList?.contains?.("entry-sub-row")) {
        subRow.hidden = !Array.from(subRow.children ?? []).some(c => c.tagName === "A" && !c.hidden);
      }
      if (hideStage) {
        setLinkHref(anchor, null);
        ensureBadge(anchor, "", "route-state-badge");
        return;
      }
    }
    if (route.id === "v5-show") {
      setLinkHref(anchor, interactive ? href : null);
      anchor.textContent = interactive ? "V5 观察" : state.offline ? "V5 观察" : `V5 观察（${access.label || "仅受控场次开启时可用"}）`;
      ensureBadge(anchor, !interactive && state.offline ? "需联网登录" : "", "offline-badge");
      return;
    }
    setLinkHref(anchor, interactive ? href : null);
    if (interactive) ensureBadge(anchor, "", "route-state-badge");
    else if (state.offline && route.onlineOnly) ensureBadge(anchor, "需联网登录", "offline-badge");
    else if (route.probeGate === "single8791" || route.probeGate === "injury8792") {
      ensureBadge(anchor, access.state === "session_expired" ? "登录已失效" : "", "route-state-badge", TONE[access.state]);
    } else if (access.state !== "ready") ensureBadge(anchor, access.label, "route-state-badge", TONE[access.state]);
  };

  const renderHealth = () => {
    const expired = !state.offline && (state.healthKind === "session_expired" || state.singleKind === "session_expired"
      || state.injuryKind === "session_expired" || state.scopeProbe.kind === "session_expired"
      || state.portalSessionExpired || state.planSessionExpired);
    const items = buildHealthChips(state);
    const sig = `${expired}|${items.map(i => `${i.text}:${i.tone}`).join(";")}|${state.offline}|${state.singleReady}|${state.singleKind}|${state.injuryReady}|${state.injuryKind}`;
    if (sig === lastHealthSig) return;
    lastHealthSig = sig;
    el.healthChips?.replaceChildren(...items.map(item => {
      const node = doc.createElement("span");
      node.className = `nav-health-chip${item.tone ? ` ${item.tone}` : ""}`;
      const dot = doc.createElement("span");
      dot.className = "nav-health-dot";
      dot.setAttribute("aria-hidden", "true");
      node.append(dot, doc.createTextNode(item.text));
      return node;
    }));
    if (el.authAlert) el.authAlert.hidden = !expired;
    if (singleBadge) {
      singleBadge.classList.remove("ink", "is-ok", "is-warn", "is-danger");
      if (state.offline) singleBadge.textContent = "8791 需联网登录";
      else if (state.singleReady === true) { singleBadge.textContent = "8791 在线 · 推荐"; singleBadge.classList.add("is-ok"); }
      else if (state.singleKind === "session_expired") { singleBadge.textContent = "8791 登录已失效"; singleBadge.classList.add("is-danger"); }
      else singleBadge.textContent = state.singleKind === "idle" ? "8791 探测中" : "独立单案服务离线或未挂载";
    }
    if (injuryBadge) {
      injuryBadge.classList.remove("ink", "is-ok", "is-warn", "is-danger");
      if (state.offline) injuryBadge.textContent = "8792 需联网登录";
      else if (state.injuryReady === true) { injuryBadge.textContent = "8792 在线 · 推荐"; injuryBadge.classList.add("is-ok"); }
      else if (state.injuryKind === "session_expired") { injuryBadge.textContent = "8792 登录已失效"; injuryBadge.classList.add("is-danger"); }
      else injuryBadge.textContent = state.injuryKind === "idle" ? "8792 探测中" : "人伤专服离线或未挂载";
    }
  };

  const buildSideLink = (route, routeStates, { labelText, iconText = "" } = {}) => {
    const { href, access, interactive } = routeStates.get(route.id);
    const link = doc.createElement("a");
    link.className = "nav-side-item";
    link.dataset.sidebarRouteId = route.id;
    setLinkHref(link, interactive ? href : null);
    if (iconText) {
      const icon = doc.createElement("span");
      icon.className = "nav-side-item-icon";
      icon.setAttribute("aria-hidden", "true");
      icon.textContent = iconText;
      link.appendChild(icon);
    }
    const label = doc.createElement("span");
    label.className = "nav-side-item-label";
    label.textContent = labelText || route.title;
    link.appendChild(label);
    if (!interactive) {
      const fullLabel = state.offline && route.onlineOnly ? "需联网登录" : (access.label || "不可用");
      const tag = doc.createElement("span");
      tag.className = `nav-side-tag${TONE[access.state] ? ` ${TONE[access.state]}` : ""}`;
      tag.textContent = formatSidebarTag(route, access, state.offline);
      tag.setAttribute("title", fullLabel);
      link.setAttribute("title", `${labelText || route.title}（${fullLabel}）`);
      link.appendChild(tag);
    } else {
      link.setAttribute("title", labelText || route.title);
    }
    return link;
  };

  const workspaceTone = wsId => {
    if (state.offline) return "is-warn";
    if (wsId === "8791") {
      return state.singleReady === true ? "is-ok"
        : state.singleKind === "session_expired" ? "is-danger"
        : state.singleKind === "idle" ? "is-info" : "";
    }
    if (wsId === "8792") {
      return state.injuryReady === true ? "is-ok"
        : state.injuryKind === "session_expired" ? "is-danger"
        : state.injuryKind === "idle" ? "is-info" : "";
    }
    return state.healthKind === "ok" ? "is-ok"
      : state.healthKind === "session_expired" ? "is-danger"
      : state.healthKind === "idle" ? "is-info" : "is-warn";
  };

  const closeSettingsMenu = (restoreFocus = false) => {
    if (!state.settingsOpen) return;
    state.settingsOpen = false;
    if (el.settingsMenu) el.settingsMenu.hidden = true;
    el.settingsBtn?.setAttribute("aria-expanded", "false");
    if (restoreFocus) el.settingsBtn?.focus?.();
  };

  const renderUserPanel = routeStates => {
    const expired = !state.offline && (state.healthKind === "session_expired" || state.singleKind === "session_expired"
      || state.injuryKind === "session_expired" || state.scopeProbe.kind === "session_expired");
    if (el.userName && el.userRole) {
      const displayName = state.offline
        ? "本地离线预览"
        : expired
          ? "平台登录已失效"
          : (state.userDisplayName || "既有平台会话");
      const roleLabel = deriveNavRoleLabel(state.capabilities, {
        offline: state.offline,
        expired,
        healthKind: state.healthKind,
      });
      el.userName.textContent = displayName;
      el.userRole.textContent = roleLabel;
      el.userName.setAttribute("title", `${displayName} · ${roleLabel}`);
    }
    if (el.settingsMenu) {
      const rows = [];
      const themeItem = doc.createElement("button");
      themeItem.type = "button";
      themeItem.className = "nav-settings-item";
      themeItem.setAttribute("role", "menuitem");
      themeItem.dataset.settingsAction = "theme";
      themeItem.textContent = state.darkTheme ? "切换浅色极简模式" : "切换投影暗场模式";
      rows.push(themeItem);

      if (!state.offline) {
        const probeItem = doc.createElement("button");
        probeItem.type = "button";
        probeItem.className = "nav-settings-item";
        probeItem.setAttribute("role", "menuitem");
        probeItem.dataset.settingsAction = "refresh";
        probeItem.textContent = "重新探测三服状态";
        rows.push(probeItem);
      }

      const centerRoute = routeMap.get("chat-center");
      if (centerRoute) {
        const centerState = routeStates.get(centerRoute.id);
        const centerLink = doc.createElement("a");
        centerLink.className = "nav-settings-item";
        centerLink.setAttribute("role", "menuitem");
        centerLink.textContent = "演练中心总览";
        setLinkHref(centerLink, centerState?.interactive ? centerState.href : null);
        rows.push(centerLink);
      }

      const summary = doc.createElement("div");
      summary.className = "nav-settings-summary";
      const summaryLabel = doc.createElement("span");
      summaryLabel.className = "nav-settings-summary-label";
      summaryLabel.textContent = "三服状态";
      const svcGroup = doc.createElement("div");
      svcGroup.className = "nav-settings-svcs";
      const s8790 = state.offline ? "离线" : state.healthKind === "ok" ? "在线" : state.healthKind === "idle" ? "探测中" : "异常";
      const s8791 = state.offline ? "离线" : state.singleReady === true ? "在线" : state.singleKind === "idle" ? "探测中" : "离线";
      const s8792 = state.offline ? "离线" : state.injuryReady === true ? "在线" : state.injuryKind === "idle" ? "探测中" : "离线";
      const svcTone = text => (text === "在线" ? "is-ok" : text === "探测中" ? "is-info" : text === "异常" ? "is-danger" : "is-warn");
      svcGroup.replaceChildren(...[
        { port: "8790", text: s8790 },
        { port: "8791", text: s8791 },
        { port: "8792", text: s8792 },
      ].map(svc => {
        const chipEl = doc.createElement("span");
        chipEl.className = `nav-settings-svc ${svcTone(svc.text)}`;
        chipEl.dataset.servicePort = svc.port;
        const dot = doc.createElement("span");
        dot.className = "nav-settings-svc-dot";
        dot.setAttribute("aria-hidden", "true");
        chipEl.append(dot, doc.createTextNode(`${svc.port} ${svc.text}`));
        return chipEl;
      }));
      summary.append(summaryLabel, svcGroup);
      rows.push(summary);
      el.settingsMenu.replaceChildren(...rows);
    }
  };

  const isEntryAllowed = entry => {
    if (!entry.gate || state.offline || !state.capabilities) return true;
    // 8791/8792 单案专服与 ultimate-rail.js smartDefault 口径一致：liveStage ? 大屏 : 办理
    if (entry.gate === "smartDesk") return state.capabilities.liveStage !== true;
    if (entry.gate === "liveStage") return state.capabilities.liveStage === true;
    return state.capabilities[entry.gate] !== false;
  };

  const renderSidebar = (routeStates, sig) => {
    if (!el.sidebarNav || sig === lastSidebarSig) return;
    lastSidebarSig = sig;
    const sections = [];

    // 1. Codex 顶部 4 项全局平铺（按 capabilities 控显管理入口，离线保留全量）
    const globalSec = doc.createElement("section");
    globalSec.className = "nav-side-group nav-side-global";
    globalSec.dataset.codexSection = "global";
    for (const entry of CODEX_GLOBAL_ENTRIES) {
      if (!isEntryAllowed(entry)) continue;
      const route = routeMap.get(entry.routeId);
      if (!route) continue;
      globalSec.appendChild(buildSideLink(route, routeStates, { labelText: entry.label, iconText: entry.icon }));
    }
    sections.push(globalSec);

    // 2. Codex 中部 3 个演练工作区对象（8791 / 8792 / 8790，按 capabilities 与全站一致门控）
    const wsSections = [];
    for (const ws of CODEX_WORKSPACES) {
      const visibleItems = ws.items.filter(item => isEntryAllowed(item) && routeMap.has(item.routeId));
      if (visibleItems.length === 0) continue;
      const sec = doc.createElement("section");
      sec.className = "nav-side-group nav-side-workspace";
      sec.dataset.workspaceId = ws.id;
      const h = doc.createElement("h2");
      h.className = "nav-side-group-title nav-side-ws-head";
      const dot = doc.createElement("span");
      const tone = workspaceTone(ws.id);
      dot.className = `nav-side-ws-dot${tone ? ` ${tone}` : ""}`;
      dot.setAttribute("aria-hidden", "true");
      h.append(dot, doc.createTextNode(ws.label));
      sec.appendChild(h);
      for (const item of visibleItems) {
        const route = routeMap.get(item.routeId);
        sec.appendChild(buildSideLink(route, routeStates, { labelText: item.label }));
      }
      wsSections.push(sec);
    }
    if (wsSections.length > 0) {
      const wsHeading = doc.createElement("div");
      wsHeading.className = "nav-side-section-title";
      wsHeading.textContent = "演练工作区";
      sections.push(wsHeading, ...wsSections);
    }

    el.sidebarNav.replaceChildren(...sections);

    // 3. Codex 底部轻入口区（需求采访 / 17 项验收单 / 条件展示方案收集与协作门户）
    if (el.sidebarFootLinks) {
      const footNodes = [];
      for (const entry of CODEX_FOOT_ENTRIES) {
        if (entry.routeId === "collab-portal" && (state.offline || state.portalEnabled !== true || state.portalSessionExpired)) continue;
        if (entry.routeId === "plan-submit" && !state.offline && state.planEnabled === false && !state.planSessionExpired) continue;
        const route = routeMap.get(entry.routeId);
        if (!route) continue;
        footNodes.push(buildSideLink(route, routeStates, { labelText: entry.label }));
      }
      el.sidebarFootLinks.replaceChildren(...footNodes);
    }

    renderUserPanel(routeStates);
  };

  const renderDirectory = (routeStates, sig) => {
    if (!el.dirList) return;
    if (!el.dirDetails?.open) { dirDirty = true; return; }
    if (!dirDirty && sig === lastDirSig) return;
    dirDirty = false;
    lastDirSig = sig;
    el.dirList.replaceChildren(...NAV_ROUTES.map(route => {
      const row = doc.createElement("div");
      row.className = "nav-dir-row";
      const title = doc.createElement("div");
      title.className = "nav-dir-title";
      title.textContent = route.title;
      const g = doc.createElement("span");
      g.className = "nav-dir-group";
      g.textContent = groupMap.get(route.groupId)?.label ?? route.groupId;
      title.appendChild(g);
      const displayPath = getDirPath(route);
      const pathEl = doc.createElement("code");
      pathEl.className = "nav-dir-path";
      pathEl.textContent = displayPath;
      const { access, interactive } = routeStates.get(route.id);
      const badge = doc.createElement("span");
      badge.className = `pill${TONE[access.state] ? ` ${TONE[access.state]}` : ""}`;
      badge.textContent = interactive ? "可用" : (state.offline && route.onlineOnly ? "需联网" : access.label);
      const copyBtn = doc.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn btn-sm";
      copyBtn.dataset.copyPath = displayPath;
      copyBtn.textContent = "复制";
      row.append(title, pathEl, badge, copyBtn);
      return row;
    }));
  };

  const applyFilterAndSearch = () => {
    const q = state.query.trim().toLowerCase();
    if (el.searchClear) el.searchClear.hidden = !q;
    if (el.searchKbd) el.searchKbd.hidden = Boolean(q);
    for (const btn of tabs) {
      const active = btn.dataset.filter === state.filter;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }
    let visible = 0;
    for (const grp of groupIndex) {
      const grpOk = state.filter === "all" || grp.groupId === state.filter;
      let count = 0;
      for (const card of grp.cards) {
        const capHidden = card.el.dataset?.capabilityHidden === "true";
        const hit = !capHidden && grpOk && (!q || card.searchText.includes(q));
        card.el.hidden = !hit;
        if (hit) count += 1;
      }
      grp.el.hidden = !grpOk || (Boolean(q) && count === 0);
      visible += count;
    }
    if (el.searchStatus) {
      el.searchStatus.hidden = !q;
      el.searchStatus.textContent = q ? `找到 ${visible} 个匹配入口` : "";
    }
    if (el.emptyState) el.emptyState.hidden = visible > 0;
  };

  const renderAll = () => {
    const routeStates = new Map(NAV_ROUTES.map(r => [r.id, resolveRouteState(r)]));
    const sig = NAV_ROUTES.map(r => {
      const s = routeStates.get(r.id);
      return `${r.id}:${s.interactive ? 1 : 0}:${s.href || ""}:${s.access.state}:${s.access.label}`;
    }).join("|");
    const capSig = state.capabilities
      ? `${state.capabilities.manager ? 1 : 0}${state.capabilities.observer ? 1 : 0}${state.capabilities.liveStage ? 1 : 0}${state.capabilities.seat ? 1 : 0}`
      : "none";
    const anchorSig = `${sig}|${capSig}`;
    if (anchorSig !== lastAnchorSig) {
      lastAnchorSig = anchorSig;
      for (const a of routeAnchors) {
        const r = routeMap.get(a.dataset.routeId);
        if (r) applyAnchor(a, r, routeStates.get(r.id));
      }
      const portalRoute = routeMap.get("collab-portal");
      if (portalRoute) for (const p of portalAnchors) applyAnchor(p, portalRoute, routeStates.get(portalRoute.id));
    }
    renderHealth();
    renderSidebar(
      routeStates,
      `${anchorSig}|${state.portalEnabled}|${state.portalSessionExpired}|${state.planEnabled}|${state.planSessionExpired}|${state.healthKind}|${state.singleKind}|${state.singleReady}|${state.injuryKind}|${state.injuryReady}|${state.darkTheme ? 1 : 0}|${state.userDisplayName}`,
    );
    renderDirectory(routeStates, sig);
    applyFilterAndSearch();
  };

  const isFresh = r => Boolean(!destroyed && r && r.stale !== true && r.epoch === activeEpoch);

  async function runOptionalHeadProbes(epoch, { checkPortal, checkPlan }) {
    const probe = (url, key) => probeClient.probeHead(url, { epoch }).then(res => {
      if (!isFresh(res)) return;
      state[`${key}HeadKind`] = res.kind;
      state[`${key}Enabled`] = res.kind === "ok" ? true : res.kind === "not_found" ? false : null;
      if (res.kind === "session_expired") state[`${key}SessionExpired`] = true;
      renderAll();
    });
    await Promise.all([
      checkPortal && context.portalUrl ? probe(context.portalUrl, "portal") : null,
      checkPlan && context.planUrl ? probe(context.planUrl, "plan") : null,
    ].filter(Boolean));
  }

  async function runV5CapabilityProbe(epoch, { mirrorDisabled }) {
    if (mirrorDisabled) {
      if (!destroyed && epoch === activeEpoch) {
        state.scopeProbe = { kind: "unavailable", packs: null, observer: false };
        renderAll();
      }
      return;
    }
    if (context.capabilitiesUrl) {
      const capRes = await probeClient.probeCapabilities(context.capabilitiesUrl, { epoch });
      if (!isFresh(capRes)) return;
      if (capRes.kind === "session_expired") {
        state.scopeProbe = { kind: "session_expired", packs: null, observer: false };
        renderAll();
        return;
      }
      if (capRes.kind === "ok") {
        state.capabilities = capRes.capabilities && typeof capRes.capabilities === "object" ? capRes.capabilities : null;
        state.scopeProbe = capRes.capabilities?.observer === true
          ? { kind: "ok", packs: null, observer: true }
          : { kind: "forbidden", packs: null, observer: false };
        renderAll();
        return;
      }
      if (capRes.kind === "forbidden") {
        state.scopeProbe = { kind: "forbidden", packs: null, observer: false };
        renderAll();
        return;
      }
      if (capRes.kind !== "unsupported") {
        state.scopeProbe = { kind: "unavailable", packs: null, observer: false };
        renderAll();
        return;
      }
    }
    // 仅旧后端无 capabilities 且 api/health 未显式 mirrorEnabled===false 时平滑降级
    if (!context.scopeUrl) return;
    const scopeRes = await probeClient.probeScope(context.scopeUrl, { epoch });
    if (!isFresh(scopeRes)) return;
    state.scopeProbe = {
      kind: scopeRes.kind,
      packs: Array.isArray(scopeRes.packs) ? scopeRes.packs : [],
      observer: false,
    };
    renderAll();
  }

  const runFetch = typeof fetchImpl === "function"
    ? fetchImpl
    : (typeof globalThis.fetch === "function" ? (...args) => globalThis.fetch(...args) : null);

  async function probeAuthMe(epoch, { force = false } = {}) {
    if (state.offline || destroyed || epoch !== activeEpoch || !runFetch) return;
    if (force && win && "__CLAIMAGENT_AUTH_ME__" in win) {
      try { delete win.__CLAIMAGENT_AUTH_ME__; } catch { win.__CLAIMAGENT_AUTH_ME__ = null; }
    }
    const cached = force ? "" : cleanDisplayName(win?.__CLAIMAGENT_AUTH_ME__?.name, 48);
    if (cached) {
      if (state.userDisplayName !== cached) {
        state.userDisplayName = cached;
        renderAll();
      }
      return;
    }
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const authTimeout = Math.min(timeoutMs, 3500);
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller?.abort?.();
        reject(new Error("auth probe timeout"));
      }, authTimeout);
    });
    timeoutPromise.catch(() => {});
    try {
      const res = await Promise.race([
        runFetch("/api/auth/me", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "manual",
          ...(controller ? { signal: controller.signal } : {}),
        }),
        timeoutPromise,
      ]);
      if (destroyed || epoch !== activeEpoch) return;
      if (!res || res.type === "opaqueredirect" || !res.ok) return;
      const ct = (res.headers?.get?.("content-type") || "").toLowerCase();
      if (!ct.includes("application/json")) return;
      const body = await Promise.race([res.json(), timeoutPromise]);
      if (destroyed || epoch !== activeEpoch) return;
      const data = body?.success === true ? body.data : null;
      if (data?.tokenType !== "session" || data?.mustChangePassword !== false) return;
      const name = cleanDisplayName(data.displayName || data.username, 48);
      if (!name) return;
      state.userDisplayName = name;
      if (win) win.__CLAIMAGENT_AUTH_ME__ = { name };
      renderAll();
    } catch {
      // 身份探测失败时静默回退「既有平台会话」
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function runProbes({ forceAuth = false } = {}) {
    if (destroyed) return;
    if (state.offline) { renderAll(); return; }
    const epoch = probeClient.nextEpoch();
    activeEpoch = epoch;
    Object.assign(state, {
      capabilities: null, userDisplayName: "",
      healthKind: "idle", healthStatus: null,
      singleKind: "idle", singleReady: null,
      injuryKind: "idle", injuryReady: null,
      mirrorEnabled: null,
      portalEnabled: null, planEnabled: null, portalHeadKind: "idle", planHeadKind: "idle",
      portalSessionExpired: false, planSessionExpired: false,
      scopeProbe: { kind: "idle", packs: null, observer: false },
    });
    el.refreshBtn?.setAttribute("aria-busy", "true");
    renderAll();
    try {
      await Promise.all([
        context.healthUrl ? probeClient.probeHealth(context.healthUrl, { epoch }).then(res => {
          if (!isFresh(res)) return undefined;
          state.healthKind = res.kind === "ok" && !isValidHealth(res) ? "app_unavailable" : res.kind;
          state.healthStatus = res.status ?? null;
          const trust = res.service === "claimagent" && (res.kind === "ok" || res.kind === "app_unavailable");
          const hasPortal = trust && typeof res.portalEnabled === "boolean";
          const hasPlan = trust && typeof res.planEnabled === "boolean";
          const hasMirror = trust && typeof res.mirrorEnabled === "boolean";
          if (hasPortal) state.portalEnabled = res.portalEnabled;
          if (hasPlan) state.planEnabled = res.planEnabled;
          if (hasMirror) state.mirrorEnabled = res.mirrorEnabled;
          if (res.kind === "session_expired") {
            state.scopeProbe = { kind: "session_expired", packs: null, observer: false };
            renderAll();
            return undefined;
          }
          renderAll();
          return Promise.all([
            hasPortal && hasPlan
              ? null
              : runOptionalHeadProbes(epoch, { checkPortal: !hasPortal, checkPlan: !hasPlan }),
            runV5CapabilityProbe(epoch, { mirrorDisabled: hasMirror && res.mirrorEnabled === false }),
            state.healthKind === "ok" ? probeAuthMe(epoch, { force: forceAuth }) : null,
          ].filter(Boolean));
        }) : runV5CapabilityProbe(epoch, { mirrorDisabled: false }),
        context.singleHealthUrl ? probeClient.probeHealth(context.singleHealthUrl, { epoch }).then(res => {
          if (!isFresh(res)) return;
          const ok = isValidHealth(res);
          state.singleKind = ok ? "ok" : (res.kind === "ok" ? "app_unavailable" : res.kind);
          state.singleReady = ok;
          renderAll();
        }) : null,
        context.injuryHealthUrl ? probeClient.probeHealth(context.injuryHealthUrl, { epoch }).then(res => {
          if (!isFresh(res)) return;
          const ok = isValidHealth(res);
          state.injuryKind = ok ? "ok" : (res.kind === "ok" ? "app_unavailable" : res.kind);
          state.injuryReady = ok;
          renderAll();
        }) : null,
      ].filter(Boolean));
    } finally {
      if (!destroyed && epoch === activeEpoch) el.refreshBtn?.removeAttribute("aria-busy");
    }
  }

  for (const btn of tabs) {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.filter || "all";
      applyFilterAndSearch();
      btn.scrollIntoView?.({ behavior: "instant", inline: "center", block: "nearest" });
    });
  }
  el.sidebarNav?.addEventListener("click", ev => {
    const link = ev.target?.closest?.("a[data-sidebar-route-id]");
    if (link && !isDesktop() && !link.hasAttribute("aria-disabled")) closeDrawer(false);
  });
  el.sidebarFootLinks?.addEventListener("click", ev => {
    const link = ev.target?.closest?.("a[data-sidebar-route-id]");
    if (link && !isDesktop() && !link.hasAttribute("aria-disabled")) closeDrawer(false);
  });
  el.settingsBtn?.addEventListener("click", ev => {
    ev.stopPropagation?.();
    state.settingsOpen = !state.settingsOpen;
    if (el.settingsMenu) el.settingsMenu.hidden = !state.settingsOpen;
    el.settingsBtn.setAttribute("aria-expanded", String(state.settingsOpen));
  });
  el.settingsMenu?.addEventListener("click", ev => {
    const btn = ev.target?.closest?.("[data-settings-action]");
    if (!btn) return;
    const action = btn.dataset.settingsAction;
    closeSettingsMenu(false);
    if (action === "theme") el.themeToggle?.click?.();
    else if (action === "refresh") void runProbes({ forceAuth: true });
  });
  const onDocClick = ev => {
    if (!state.settingsOpen) return;
    if (el.settingsMenu?.contains?.(ev.target) || el.settingsBtn?.contains?.(ev.target)) return;
    closeSettingsMenu(false);
  };
  doc.addEventListener("click", onDocClick);
  el.dirDetails?.addEventListener("toggle", () => {
    if (el.dirDetails.open) renderDirectory(new Map(NAV_ROUTES.map(r => [r.id, resolveRouteState(r)])), lastAnchorSig);
  });
  el.dirList?.addEventListener("click", async ev => {
    const btn = ev.target?.closest?.("button[data-copy-path]");
    if (!btn || destroyed) return;
    const seq = ++copySeq;
    const pathText = btn.dataset.copyPath;
    const ok = await writeClipboardText(doc, nav, pathText, () => destroyed);
    if (destroyed || seq !== copySeq) return;
    if (ok) flashCopied(btn, "复制");
    else clearCopied(btn, "复制");
    if (el.dirFeedback) el.dirFeedback.textContent = ok ? `已复制路径：${pathText}` : `复制受限，请手动复制：${pathText}`;
  });
  el.dirCopyAll?.addEventListener("click", async () => {
    if (destroyed) return;
    const seq = ++copySeq;
    const ok = await writeClipboardText(doc, nav, NAV_ROUTES.map(r => `${r.title}\t${getDirPath(r)}`).join("\n"), () => destroyed);
    if (destroyed || seq !== copySeq) return;
    if (ok) flashCopied(el.dirCopyAll, "复制全部路径");
    else clearCopied(el.dirCopyAll, "复制全部路径");
    if (el.dirFeedback) el.dirFeedback.textContent = ok ? `已复制全部 ${NAV_ROUTES.length} 条相对路径` : "剪贴板不可用，请展开逐条手动复制";
  });
  el.searchInput?.addEventListener("input", () => { state.query = el.searchInput.value; applyFilterAndSearch(); });
  el.searchInput?.addEventListener("keydown", ev => {
    if (isIme(ev)) return;
    if (ev.key === "Escape") {
      if (state.query) { ev.preventDefault(); state.query = ""; el.searchInput.value = ""; applyFilterAndSearch(); }
      else el.searchInput.blur?.();
    } else if (ev.key === "Enter" && state.query.trim()) {
      const q = state.query.trim().toLowerCase();
      let target = null;
      for (const grp of groupIndex) {
        if (grp.el.hidden) continue;
        for (const card of grp.cards) {
          if (card.el.hidden) continue;
          const matchedLinks = card.links.filter(l => l.searchText.includes(q));
          if (matchedLinks.length) {
            target = matchedLinks.find(l => isInteractiveLink(l.el))?.el ?? null;
          } else if (card.cardOwnText.includes(q) && isInteractiveLink(card.primaryLink)) {
            target = card.primaryLink;
          }
          if (target) break;
        }
        if (target) break;
      }
      if (target) { ev.preventDefault(); target.focus?.(); target.click?.(); }
    }
  });
  el.searchClear?.addEventListener("click", () => { state.query = ""; if (el.searchInput) { el.searchInput.value = ""; el.searchInput.focus?.(); } applyFilterAndSearch(); });
  el.emptyReset?.addEventListener("click", () => { state.filter = "all"; state.query = ""; if (el.searchInput) el.searchInput.value = ""; applyFilterAndSearch(); });
  el.sidebarToggle?.addEventListener("click", () => {
    if (isDesktop()) { state.sidebarCollapsed = !state.sidebarCollapsed; safeSet(resolvedStorage, SIDEBAR_KEY, String(state.sidebarCollapsed)); syncShellLayout(); }
    else if (state.drawerOpen) closeDrawer(true); else openDrawer(el.sidebarToggle);
  });
  el.sidebarCollapse?.addEventListener("click", () => {
    if (!isDesktop()) return;
    state.sidebarCollapsed = true;
    safeSet(resolvedStorage, SIDEBAR_KEY, "true");
    syncShellLayout();
    el.sidebarToggle?.focus?.();
  });
  el.drawerClose?.addEventListener("click", () => closeDrawer(true));
  el.backdrop?.addEventListener("click", () => closeDrawer(true));
  el.themeToggle?.addEventListener("click", () => {
    state.darkTheme = !state.darkTheme;
    safeSet(resolvedStorage, THEME_KEY, state.darkTheme ? "dark" : "light");
    const html = doc.documentElement;
    html.classList.add("nav-theme-switching");
    applyTheme();
    renderAll();
    win?.getComputedStyle?.(doc.body)?.backgroundColor;
    if (typeof win?.requestAnimationFrame === "function") win.requestAnimationFrame(() => html.classList.remove("nav-theme-switching"));
    else html.classList.remove("nav-theme-switching");
  });
  el.refreshBtn?.addEventListener("click", () => { void runProbes({ forceAuth: true }); });
  el.recheckBtn?.addEventListener("click", () => { void runProbes({ forceAuth: true }); });

  const onKeyDown = ev => {
    if (ev.key === "Escape" && state.settingsOpen) { ev.preventDefault(); closeSettingsMenu(true); return; }
    if (ev.key === "Escape" && state.drawerOpen && !isDesktop()) { ev.preventDefault(); closeDrawer(true); return; }
    if (ev.key === "/" && !isIme(ev) && !ev.metaKey && !ev.ctrlKey && !ev.altKey
      && !isEditableTarget(ev.target) && !(state.drawerOpen && !isDesktop()) && el.searchInput?.focus) {
      ev.preventDefault();
      el.searchInput.focus();
    }
  };
  const onBp = () => syncShellLayout();
  doc.addEventListener("keydown", onKeyDown);
  mediaQuery?.addEventListener?.("change", onBp);
  win?.addEventListener?.("resize", onBp);
  win?.visualViewport?.addEventListener?.("resize", onBp);

  if (el.envPill) el.envPill.textContent = isOffline ? "本地离线三件套" : (context.mode === "cross-port-local" ? "本机合成演练 (8790)" : "示例与合成演练");
  if (el.offlineBanner) el.offlineBanner.hidden = !isOffline;
  if (el.footerAuth) el.footerAuth.textContent = isOffline
    ? "当前为离线包预览 · 需联网登录的演练系统请访问线上地址"
    : "统一入口继承既有平台登录态 · 未登录将自动跳转登录页";
  if (el.refreshBtn) el.refreshBtn.hidden = isOffline;
  applyTheme();
  syncShellLayout();
  const ready = runProbes();

  return {
    context, state, ready, refresh: () => runProbes({ forceAuth: true }), getActiveEpoch: () => activeEpoch,
    destroy() {
      destroyed = true;
      activeEpoch += 1;
      el.refreshBtn?.removeAttribute("aria-busy");
      for (const timer of copyTimers.values()) clearTimeout(timer);
      copyTimers.clear();
      doc.removeEventListener("keydown", onKeyDown);
      doc.removeEventListener("click", onDocClick);
      mediaQuery?.removeEventListener?.("change", onBp);
      win?.removeEventListener?.("resize", onBp);
      win?.visualViewport?.removeEventListener?.("resize", onBp);
    },
  };
}

if (typeof window !== "undefined" && typeof document !== "undefined"
  && document.getElementById("nav-app") && !window.__CLAIMAGENT_NAV_DISABLE_AUTOBOOT__) {
  initNavShell();
}
