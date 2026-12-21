// ClaimAgent 双模应用壳总导航交互与探测脚本（严格消费 route-registry.js 与 api-client.js 冻结契约）
import {
  NAV_GROUPS,
  NAV_ROUTES,
  evaluateRouteAccess,
  resolveNavContext,
  resolveRouteHref,
} from "./route-registry.js";
import { createProbeClient } from "./api-client.js";

const SIDEBAR_STORAGE_KEY = "claimagent:nav-sidebar-collapsed";
const THEME_STORAGE_KEY = "claimagent:nav-theme";
const DESKTOP_BREAKPOINT = "(min-width: 1024px)";

function safeGetStorage(storage, key) {
  try {
    return storage ? storage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeSetStorage(storage, key, value) {
  try {
    if (storage) storage.setItem(key, value);
  } catch {
    // 隐私模式或受限 file:// 环境下静默降级为内存态
  }
}

function isEditableTarget(target) {
  if (!target || typeof target !== "object") return false;
  const tag = String(target.tagName || "").toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (target.isContentEditable) return true;
  if (typeof target.closest === "function") {
    const editable = target.closest('[contenteditable]');
    if (editable && editable.getAttribute("contenteditable") !== "false") return true;
  }
  return false;
}

function isValidClaimagentHealth(result) {
  return result?.kind === "ok" && result.ok === true && result.service === "claimagent";
}

function mapAccessTone(state) {
  if (state === "ready") return "is-ok";
  if (state === "checking") return "is-info";
  if (state === "session_expired") return "is-danger";
  if (state === "unavailable_session" || state === "offline") return "is-warn";
  return "";
}

function formatHealthLabel(label, kind, status, { isOffline = false } = {}) {
  if (isOffline) return { text: `${label} · 离线预览`, tone: "is-warn" };
  if (kind === "idle") return { text: `${label} · 探测中`, tone: "is-info" };
  if (kind === "ok") return { text: `${label} · 在线`, tone: "is-ok" };
  if (kind === "session_expired") return { text: `${label} · 登录已失效`, tone: "is-danger" };
  if (kind === "app_unavailable") return { text: `${label} · 应用未就绪 (${status || 503})`, tone: "is-warn" };
  if (kind === "gateway_unavailable") return { text: `${label} · 网关暂不可用 (${status || 502})`, tone: "is-danger" };
  return { text: `${label} · 未连通`, tone: "is-warn" };
}

function formatSingleLabel(state) {
  if (state.offline) return { text: "单案 8791 · 需联网", tone: "is-warn" };
  if (state.singleKind === "idle") return { text: "单案 8791 · 探测中", tone: "is-info" };
  if (state.singleReady === true) return { text: "单案 8791 · 在线", tone: "is-ok" };
  if (state.singleKind === "session_expired") return { text: "单案 8791 · 登录已失效", tone: "is-danger" };
  return { text: "单案 8791 · 离线/未挂载", tone: "" };
}

function formatScopeLabel(state) {
  if (state.offline) return { text: "V5 观察 · 需联网", tone: "is-warn" };
  const kind = state.scopeProbe.kind;
  if (kind === "idle") return { text: "V5 观察 · 探测中", tone: "is-info" };
  if (kind === "ok") return { text: `V5 观察 · 已授权 (${state.scopeProbe.packs.length})`, tone: "is-ok" };
  if (kind === "forbidden") return { text: "V5 观察 · 当前会话不可用", tone: "is-warn" };
  if (kind === "session_expired") return { text: "V5 观察 · 登录已失效", tone: "is-danger" };
  return { text: "V5 观察 · 受控未开启", tone: "" };
}

function setElementInert(el, value) {
  if (!el) return;
  if (value) {
    el.setAttribute("inert", "");
    try { el.inert = true; } catch { /* 兼容非标准 DOM */ }
  } else {
    el.removeAttribute("inert");
    try { el.inert = false; } catch { /* 兼容非标准 DOM */ }
  }
}

async function writeClipboardText(doc, nav, text) {
  if (nav?.clipboard && typeof nav.clipboard.writeText === "function") {
    try {
      await nav.clipboard.writeText(text);
      return true;
    } catch {
      // 降级到临时 textarea 复制
    }
  }
  if (!doc?.createElement || !doc.body) return false;
  const area = doc.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  doc.body.appendChild(area);
  try {
    area.select();
    return Boolean(typeof doc.execCommand === "function" && doc.execCommand("copy"));
  } catch {
    return false;
  } finally {
    area.remove();
  }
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
  const root = doc.getElementById("nav-app");
  const sidebar = doc.getElementById("nav-sidebar");
  const sidebarNav = doc.getElementById("nav-sidebar-nav");
  const backdrop = doc.getElementById("nav-backdrop");
  const topbar = doc.getElementById("nav-topbar");
  const main = doc.getElementById("nav-main");
  const footer = doc.getElementById("nav-footer");
  const sidebarToggleBtn = doc.getElementById("nav-sidebar-toggle");
  const sidebarCollapseBtn = doc.getElementById("nav-sidebar-collapse");
  const drawerCloseBtn = doc.getElementById("nav-drawer-close");
  const searchInput = doc.getElementById("nav-search");
  const searchKbd = doc.getElementById("nav-search-kbd");
  const searchClearBtn = doc.getElementById("nav-search-clear");
  const searchStatus = doc.getElementById("nav-search-status");
  const emptyState = doc.getElementById("nav-empty-state");
  const emptyResetBtn = doc.getElementById("nav-empty-reset");
  const themeToggleBtn = doc.getElementById("nav-theme-toggle");
  const refreshBtn = doc.getElementById("nav-refresh-btn");
  const healthChips = doc.getElementById("nav-health-chips");
  const authAlert = doc.getElementById("nav-auth-alert");
  const recheckBtn = doc.getElementById("nav-recheck-btn");
  const envPill = doc.getElementById("env-pill");
  const offlineBanner = doc.getElementById("offline-banner");
  const footerAuth = doc.getElementById("footer-auth");
  const dirList = doc.getElementById("nav-dir-list");
  const dirCopyAllBtn = doc.getElementById("nav-dir-copy-all");
  const dirFeedback = doc.getElementById("nav-dir-feedback");

  const resolvedStorage = storage !== undefined
    ? storage
    : (() => {
        try { return win?.localStorage ?? null; } catch { return null; }
      })();

  const locInput = locationLike ?? {
    protocol: win?.location?.protocol ?? "file:",
    pathname: win?.location?.pathname ?? "/",
    origin: win?.location?.origin ?? "",
    port: win?.location?.port ?? "",
    offlineBundle: doc.documentElement?.dataset?.offlineBundle === "true",
  };
  const context = resolveNavContext(locInput);
  const isOffline = context.mode === "offline-file";
  const routeMap = new Map(NAV_ROUTES.map(route => [route.id, route]));
  const groupMap = new Map(NAV_GROUPS.map(group => [group.id, group]));
  const sortedGroups = [...NAV_GROUPS].sort((a, b) => a.order - b.order);

  const probeClient = createProbeClient({ fetchImpl, timeoutMs });
  let activeEpoch = 0;

  const state = {
    offline: isOffline,
    filter: "all",
    query: "",
    sidebarCollapsed: safeGetStorage(resolvedStorage, SIDEBAR_STORAGE_KEY) === "true",
    drawerOpen: false,
    darkTheme: safeGetStorage(resolvedStorage, THEME_STORAGE_KEY) === "dark",
    healthKind: isOffline ? "offline" : "idle",
    healthStatus: null,
    singleKind: isOffline ? "offline" : "idle",
    singleReady: isOffline ? false : null,
    portalEnabled: isOffline ? false : null,
    planEnabled: isOffline ? false : null,
    portalHeadKind: isOffline ? "not_found" : "idle",
    planHeadKind: isOffline ? "not_found" : "idle",
    portalSessionExpired: false,
    planSessionExpired: false,
    scopeProbe: { kind: "idle", packs: [] },
  };

  let lastDrawerTrigger = null;
  const mediaQuery = typeof win?.matchMedia === "function" ? win.matchMedia(DESKTOP_BREAKPOINT) : null;
  const isDesktopViewport = () => (mediaQuery ? mediaQuery.matches : (win?.innerWidth ?? 1280) >= 1024);

  const tabs = [...doc.querySelectorAll(".filter-tab")];
  const groups = [...doc.querySelectorAll("[data-group]")];
  const routeAnchors = [...doc.querySelectorAll("[data-route-id]")];
  const portalAnchors = [...doc.querySelectorAll("[data-portal]")];
  const singleStatusBadge = doc.querySelector("[data-nav-single-status]");

  function applyTheme() {
    const docEl = doc.documentElement;
    docEl.classList.toggle("theme-dark", state.darkTheme);
    docEl.dataset.theme = state.darkTheme ? "dark" : "light";
    if (themeToggleBtn) {
      themeToggleBtn.setAttribute("aria-pressed", String(state.darkTheme));
      themeToggleBtn.textContent = state.darkTheme ? "浅色主题" : "暗色主题";
    }
  }

  function syncShellLayout() {
    const desktop = isDesktopViewport();
    if (desktop && state.drawerOpen) {
      state.drawerOpen = false;
      lastDrawerTrigger = null;
    }

    if (root) {
      root.dataset.sidebarCollapsed = String(desktop && state.sidebarCollapsed);
    }

    if (sidebar) {
      if (desktop) {
        sidebar.dataset.drawerOpen = "false";
        sidebar.removeAttribute("role");
        sidebar.removeAttribute("aria-modal");
        sidebar.hidden = state.sidebarCollapsed;
        setElementInert(sidebar, state.sidebarCollapsed);
      } else {
        sidebar.hidden = !state.drawerOpen;
        sidebar.dataset.drawerOpen = String(state.drawerOpen);
        if (state.drawerOpen) {
          sidebar.setAttribute("role", "dialog");
          sidebar.setAttribute("aria-modal", "true");
          setElementInert(sidebar, false);
        } else {
          sidebar.removeAttribute("role");
          sidebar.removeAttribute("aria-modal");
          setElementInert(sidebar, true);
        }
      }
    }

    const trapActive = !desktop && state.drawerOpen;
    if (backdrop) backdrop.hidden = !trapActive;
    setElementInert(topbar, trapActive);
    setElementInert(main, trapActive);
    setElementInert(footer, trapActive);

    if (sidebarToggleBtn) {
      const expanded = desktop ? !state.sidebarCollapsed : state.drawerOpen;
      sidebarToggleBtn.setAttribute("aria-expanded", String(expanded));
      sidebarToggleBtn.setAttribute("aria-label", desktop
        ? (expanded ? "收起左侧导航栏" : "展开左侧导航栏")
        : (expanded ? "关闭导航抽屉" : "打开导航抽屉"));
    }
  }

  function openDrawer(triggerEl) {
    if (isDesktopViewport()) return;
    lastDrawerTrigger = triggerEl ?? sidebarToggleBtn ?? null;
    state.drawerOpen = true;
    syncShellLayout();
    const focusTarget = drawerCloseBtn || sidebar?.querySelector("a:not([aria-disabled='true']), button");
    if (focusTarget && typeof focusTarget.focus === "function") focusTarget.focus();
  }

  function closeDrawer({ restoreFocus = true } = {}) {
    if (!state.drawerOpen) return;
    state.drawerOpen = false;
    syncShellLayout();
    if (restoreFocus && lastDrawerTrigger && typeof lastDrawerTrigger.focus === "function") {
      lastDrawerTrigger.focus();
    }
    lastDrawerTrigger = null;
  }

  function getCapabilities() {
    return {
      offline: state.offline,
      portalEnabled: state.portalEnabled,
      planEnabled: state.planEnabled,
      portalProbeKind: state.portalHeadKind,
      planProbeKind: state.planHeadKind,
      singleReady: state.singleReady,
      healthKind: state.healthKind,
    };
  }

  function isSessionExpiredAny() {
    if (state.offline) return false;
    return (
      state.healthKind === "session_expired" ||
      state.singleKind === "session_expired" ||
      state.scopeProbe.kind === "session_expired" ||
      state.portalSessionExpired ||
      state.planSessionExpired
    );
  }

  function resolveRouteState(route) {
    const resolved = resolveRouteHref(route, context);
    const access = evaluateRouteAccess(route, getCapabilities(), state.scopeProbe);
    const hasCustomSessionExpired = (
      (route.probeGate === "portal" && state.portalSessionExpired) ||
      (route.probeGate === "plan" && state.planSessionExpired) ||
      (route.probeGate === "single8791" && state.singleKind === "session_expired")
    );
    const finalAccess = hasCustomSessionExpired
      ? { state: "session_expired", label: "登录已失效", interactive: false }
      : access;
    const interactive = Boolean(resolved.href) && !resolved.disabled && finalAccess.interactive;
    return { href: resolved.href, access: finalAccess, interactive };
  }

  function ensureRouteBadge(anchor, text, className, tone) {
    let badge = anchor.querySelector(`[data-nav-badge="true"]`);
    if (!text) {
      if (badge) badge.remove();
      return;
    }
    if (!badge) {
      badge = doc.createElement("span");
      badge.dataset.navBadge = "true";
      const host = anchor.querySelector("strong") || anchor.querySelector("span") || anchor;
      host.appendChild(badge);
    }
    badge.className = `${className}${tone ? ` ${tone}` : ""}`;
    badge.textContent = text;
  }

  function applyAnchorState(anchor, route) {
    const { href, access, interactive } = resolveRouteState(route);
    if (route.id === "collab-portal") {
      // 门户显隐规则：离线或显式 false 或登录失效时整项隐藏
      const shouldShow = !state.offline && state.portalEnabled === true && !state.portalSessionExpired;
      anchor.hidden = !shouldShow;
      if (shouldShow && href && interactive) {
        anchor.setAttribute("href", href);
        anchor.removeAttribute("aria-disabled");
        anchor.removeAttribute("tabindex");
      } else {
        anchor.removeAttribute("href");
        anchor.setAttribute("aria-disabled", "true");
        anchor.setAttribute("tabindex", "-1");
      }
      return;
    }

    if (route.id === "v5-show") {
      if (interactive && href) {
        anchor.setAttribute("href", href);
        anchor.removeAttribute("aria-disabled");
        anchor.removeAttribute("tabindex");
        anchor.textContent = "V5 观察";
        ensureRouteBadge(anchor, "", "route-state-badge", "");
      } else {
        anchor.removeAttribute("href");
        anchor.setAttribute("aria-disabled", "true");
        anchor.setAttribute("tabindex", "-1");
        if (state.offline) {
          anchor.textContent = "V5 观察";
          ensureRouteBadge(anchor, "需联网登录", "offline-badge", "");
        } else {
          const reason = access.label || "仅受控场次开启时可用";
          anchor.textContent = `V5 观察（${reason}）`;
          ensureRouteBadge(anchor, "", "route-state-badge", "");
        }
      }
      return;
    }

    if (interactive && href) {
      anchor.setAttribute("href", href);
      anchor.removeAttribute("aria-disabled");
      anchor.removeAttribute("tabindex");
      ensureRouteBadge(anchor, "", "route-state-badge", "");
      return;
    }

    anchor.removeAttribute("href");
    anchor.setAttribute("aria-disabled", "true");
    anchor.setAttribute("tabindex", "-1");

    if (state.offline && route.onlineOnly) {
      ensureRouteBadge(anchor, "需联网登录", "offline-badge", "");
    } else if (route.probeGate === "single8791") {
      const text = access.state === "session_expired" ? "登录已失效" : "";
      ensureRouteBadge(anchor, text, "route-state-badge", mapAccessTone(access.state));
    } else if (access.state !== "ready") {
      ensureRouteBadge(anchor, access.label, "route-state-badge", mapAccessTone(access.state));
    }
  }

  function renderHealthBar() {
    if (healthChips) {
      healthChips.replaceChildren();
      const items = [
        formatHealthLabel("主服务 8790", state.healthKind, state.healthStatus, { isOffline: state.offline }),
        formatSingleLabel(state),
        formatScopeLabel(state),
      ];
      if (!state.offline) {
        if (state.planSessionExpired) items.push({ text: "方案收集 · 登录已失效", tone: "is-danger" });
        else if (state.planEnabled === true) items.push({ text: "方案收集 · 已启用", tone: "is-ok" });
        else if (state.planEnabled === false) items.push({ text: "方案收集 · 未启用", tone: "" });
        else if (state.planHeadKind === "unavailable") items.push({ text: "方案收集 · 暂不可用", tone: "is-warn" });
        if (state.portalEnabled === true) items.push({ text: "协作门户 · 已启用", tone: "is-ok" });
      }
      for (const item of items) {
        const chip = doc.createElement("span");
        chip.className = `nav-health-chip${item.tone ? ` ${item.tone}` : ""}`;
        const dot = doc.createElement("span");
        dot.className = "nav-health-dot";
        dot.setAttribute("aria-hidden", "true");
        chip.appendChild(dot);
        chip.appendChild(doc.createTextNode(item.text));
        healthChips.appendChild(chip);
      }
    }

    if (authAlert) {
      authAlert.hidden = !isSessionExpiredAny();
    }

    if (singleStatusBadge) {
      singleStatusBadge.classList.remove("ink", "is-ok", "is-warn", "is-danger");
      if (state.offline) {
        singleStatusBadge.textContent = "8791 需联网登录";
      } else if (state.singleReady === true) {
        singleStatusBadge.textContent = "8791 在线 · 推荐";
        singleStatusBadge.classList.add("ink");
      } else if (state.singleKind === "session_expired") {
        singleStatusBadge.textContent = "8791 登录已失效";
        singleStatusBadge.classList.add("is-danger");
      } else if (state.singleKind === "idle") {
        singleStatusBadge.textContent = "8791 探测中";
      } else {
        singleStatusBadge.textContent = "独立单案服务离线或未挂载";
      }
    }
  }

  function renderSidebar() {
    if (!sidebarNav) return;
    sidebarNav.replaceChildren();
    for (const group of sortedGroups) {
      const groupRoutes = NAV_ROUTES.filter(route => route.groupId === group.id);
      if (!groupRoutes.length) continue;

      const sec = doc.createElement("section");
      sec.className = "nav-side-group";
      const heading = doc.createElement("h2");
      heading.className = "nav-side-group-title";
      heading.textContent = group.label;
      sec.appendChild(heading);

      for (const route of groupRoutes) {
        if (route.id === "collab-portal" && (state.offline || state.portalEnabled !== true || state.portalSessionExpired)) {
          continue;
        }
        const { href, access, interactive } = resolveRouteState(route);
        const link = doc.createElement("a");
        link.className = "nav-side-item";
        link.dataset.sidebarRouteId = route.id;
        if (interactive && href) {
          link.setAttribute("href", href);
        } else {
          link.setAttribute("aria-disabled", "true");
          link.setAttribute("tabindex", "-1");
        }
        const label = doc.createElement("span");
        label.className = "nav-side-item-label";
        label.textContent = route.title;
        link.appendChild(label);

        if (!interactive) {
          const tag = doc.createElement("span");
          const tone = mapAccessTone(access.state);
          tag.className = `nav-side-tag${tone ? ` ${tone}` : ""}`;
          tag.textContent = state.offline && route.onlineOnly ? "需联网" : (access.label || "不可用");
          link.appendChild(tag);
        }

        link.addEventListener("click", () => {
          if (!isDesktopViewport() && interactive) closeDrawer({ restoreFocus: false });
        });
        sec.appendChild(link);
      }
      sidebarNav.appendChild(sec);
    }
  }

  function getDirectoryPath(route) {
    if (state.offline && route.offlineHref) return route.offlineHref;
    if (route.hrefKind === "single8791") {
      return context.singleBaseUrl ? `${context.singleBaseUrl}${route.relativePath}` : route.relativePath;
    }
    return route.relativePath;
  }

  function renderDirectory() {
    if (!dirList) return;
    dirList.replaceChildren();
    for (const route of NAV_ROUTES) {
      const row = doc.createElement("div");
      row.className = "nav-dir-row";

      const titleWrap = doc.createElement("div");
      titleWrap.className = "nav-dir-title";
      titleWrap.textContent = route.title;
      const g = doc.createElement("span");
      g.className = "nav-dir-group";
      g.textContent = groupMap.get(route.groupId)?.label ?? route.groupId;
      titleWrap.appendChild(g);

      const pathEl = doc.createElement("code");
      pathEl.className = "nav-dir-path";
      const displayPath = getDirectoryPath(route);
      pathEl.textContent = displayPath;

      const { access, interactive } = resolveRouteState(route);
      const badge = doc.createElement("span");
      const tone = mapAccessTone(access.state);
      badge.className = `pill${tone ? ` ${tone}` : ""}`;
      badge.textContent = interactive ? "可用" : (state.offline && route.onlineOnly ? "需联网" : access.label);

      const copyBtn = doc.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "btn btn-sm";
      copyBtn.textContent = "复制";
      copyBtn.addEventListener("click", async () => {
        const ok = await writeClipboardText(doc, nav, displayPath);
        if (dirFeedback) {
          dirFeedback.textContent = ok
            ? `已复制路径：${displayPath}`
            : `复制受限，请手动复制：${displayPath}`;
        }
      });

      row.append(titleWrap, pathEl, badge, copyBtn);
      dirList.appendChild(row);
    }
  }

  function matchesQuery(text, query) {
    if (!query) return true;
    return text.toLowerCase().includes(query.toLowerCase());
  }

  function getSearchHaystack(itemEl, routeIds) {
    const parts = [itemEl.textContent || ""];
    for (const id of routeIds) {
      const route = routeMap.get(id);
      if (!route) continue;
      parts.push(route.title, route.summary, route.relativePath, ...(route.keywords ?? []));
    }
    return parts.join(" ");
  }

  function applyFilterAndSearch() {
    const q = state.query.trim();
    if (searchClearBtn) searchClearBtn.hidden = !q;
    if (searchKbd) searchKbd.hidden = Boolean(q);

    for (const btn of tabs) {
      const active = btn.dataset.filter === state.filter;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    }

    let visibleCount = 0;
    for (const sec of groups) {
      const groupMatch = state.filter === "all" || sec.dataset.group === state.filter;
      const items = [...sec.querySelectorAll("[data-nav-card]")];
      let secVisible = 0;
      for (const item of items) {
        const ids = [...item.querySelectorAll("[data-route-id]")].map(el => el.dataset.routeId);
        if (item.dataset.routeId) ids.push(item.dataset.routeId);
        const match = groupMatch && matchesQuery(getSearchHaystack(item, ids), q);
        item.hidden = !match;
        if (match) secVisible += 1;
      }
      sec.hidden = !groupMatch || (Boolean(q) && secVisible === 0);
      visibleCount += secVisible;
    }

    if (searchStatus) {
      if (q) {
        searchStatus.hidden = false;
        searchStatus.textContent = `找到 ${visibleCount} 个匹配入口`;
      } else {
        searchStatus.hidden = true;
        searchStatus.textContent = "";
      }
    }

    if (emptyState) {
      emptyState.hidden = visibleCount > 0;
    }
  }

  function renderAll() {
    if (state.offline) {
      if (envPill) envPill.textContent = "本地离线三件套";
      if (offlineBanner) offlineBanner.hidden = false;
      if (footerAuth) footerAuth.textContent = "当前为离线包预览 · 需联网登录的演练系统请访问线上地址";
      if (refreshBtn) refreshBtn.hidden = true;
    } else {
      if (envPill) envPill.textContent = context.mode === "cross-port-local" ? "本机合成演练 (8790)" : "示例与合成演练";
      if (offlineBanner) offlineBanner.hidden = true;
      if (footerAuth) footerAuth.textContent = "统一入口继承既有平台登录态 · 未登录将自动跳转登录页";
      if (refreshBtn) refreshBtn.hidden = false;
    }

    for (const anchor of routeAnchors) {
      const route = routeMap.get(anchor.dataset.routeId);
      if (route) applyAnchorState(anchor, route);
    }
    for (const portal of portalAnchors) {
      const route = routeMap.get("collab-portal");
      if (route) applyAnchorState(portal, route);
    }

    renderHealthBar();
    renderSidebar();
    renderDirectory();
    applyFilterAndSearch();
  }

  function isFresh(result) {
    return Boolean(result && result.stale !== true && result.epoch === activeEpoch);
  }

  async function runOptionalHeadProbes(epoch, { checkPortal, checkPlan }) {
    const tasks = [];
    if (checkPortal && context.portalUrl) {
      tasks.push(
        probeClient.probeHead(context.portalUrl, { epoch }).then(result => {
          if (!isFresh(result)) return;
          state.portalHeadKind = result.kind;
          if (result.kind === "ok") {
            state.portalEnabled = true;
          } else if (result.kind === "not_found") {
            state.portalEnabled = false;
          } else if (result.kind === "session_expired") {
            state.portalSessionExpired = true;
            state.portalEnabled = null;
          } else {
            state.portalEnabled = null;
          }
          renderAll();
        }),
      );
    }
    if (checkPlan && context.planUrl) {
      tasks.push(
        probeClient.probeHead(context.planUrl, { epoch }).then(result => {
          if (!isFresh(result)) return;
          state.planHeadKind = result.kind;
          if (result.kind === "ok") {
            state.planEnabled = true;
          } else if (result.kind === "not_found") {
            state.planEnabled = false;
          } else if (result.kind === "session_expired") {
            state.planSessionExpired = true;
            state.planEnabled = null;
          } else {
            state.planEnabled = null;
          }
          renderAll();
        }),
      );
    }
    await Promise.all(tasks);
  }

  async function runProbes() {
    if (state.offline) {
      renderAll();
      return;
    }

    const epoch = probeClient.nextEpoch();
    activeEpoch = epoch;
    state.healthKind = "idle";
    state.healthStatus = null;
    state.singleKind = "idle";
    state.singleReady = null;
    state.portalEnabled = null;
    state.planEnabled = null;
    state.portalHeadKind = "idle";
    state.planHeadKind = "idle";
    state.portalSessionExpired = false;
    state.planSessionExpired = false;
    state.scopeProbe = { kind: "idle", packs: [] };
    renderAll();

    const healthPromise = context.healthUrl
      ? probeClient.probeHealth(context.healthUrl, { epoch }).then(result => {
          if (!isFresh(result)) return;
          const validOk = isValidClaimagentHealth(result);
          state.healthKind = result.kind === "ok" && !validOk ? "app_unavailable" : result.kind;
          state.healthStatus = result.status ?? null;

          // 仅采信 service === "claimagent" 且非网关错误/登录失效响应中的显式布尔能力字段
          const trustCapabilities = result.service === "claimagent"
            && (result.kind === "ok" || result.kind === "app_unavailable");
          const hasPortalBool = trustCapabilities && typeof result.portalEnabled === "boolean";
          const hasPlanBool = trustCapabilities && typeof result.planEnabled === "boolean";
          if (hasPortalBool) state.portalEnabled = result.portalEnabled;
          if (hasPlanBool) state.planEnabled = result.planEnabled;
          renderAll();

          if (result.kind === "session_expired") {
            return undefined;
          }

          if (!hasPortalBool || !hasPlanBool) {
            return runOptionalHeadProbes(epoch, {
              checkPortal: !hasPortalBool,
              checkPlan: !hasPlanBool,
            });
          }
          return undefined;
        })
      : Promise.resolve();

    const singlePromise = context.singleHealthUrl
      ? probeClient.probeHealth(context.singleHealthUrl, { epoch }).then(result => {
          if (!isFresh(result)) return;
          if (isValidClaimagentHealth(result)) {
            state.singleKind = "ok";
            state.singleReady = true;
          } else {
            state.singleKind = result.kind === "ok" ? "app_unavailable" : result.kind;
            state.singleReady = false;
          }
          renderAll();
        })
      : Promise.resolve();

    const scopePromise = context.scopeUrl
      ? probeClient.probeScope(context.scopeUrl, { epoch }).then(result => {
          if (!isFresh(result)) return;
          state.scopeProbe = {
            kind: result.kind,
            packs: Array.isArray(result.packs) ? result.packs : [],
          };
          renderAll();
        })
      : Promise.resolve();

    await Promise.all([healthPromise, singlePromise, scopePromise]);
  }

  // ===== 事件绑定 =====
  for (const btn of tabs) {
    btn.addEventListener("click", () => {
      state.filter = btn.dataset.filter || "all";
      applyFilterAndSearch();
      if (typeof btn.scrollIntoView === "function") {
        btn.scrollIntoView({ behavior: "instant", inline: "center", block: "nearest" });
      }
    });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => {
      state.query = searchInput.value;
      applyFilterAndSearch();
    });
    searchInput.addEventListener("keydown", event => {
      if (event.key === "Escape") {
        if (event.isComposing || event.keyCode === 229) return;
        if (state.query) {
          event.preventDefault();
          state.query = "";
          searchInput.value = "";
          applyFilterAndSearch();
        } else if (typeof searchInput.blur === "function") {
          searchInput.blur();
        }
      }
    });
  }

  if (searchClearBtn) {
    searchClearBtn.addEventListener("click", () => {
      state.query = "";
      if (searchInput) {
        searchInput.value = "";
        if (typeof searchInput.focus === "function") searchInput.focus();
      }
      applyFilterAndSearch();
    });
  }

  if (emptyResetBtn) {
    emptyResetBtn.addEventListener("click", () => {
      state.filter = "all";
      state.query = "";
      if (searchInput) searchInput.value = "";
      applyFilterAndSearch();
    });
  }

  const onSidebarToggle = () => {
    if (isDesktopViewport()) {
      state.sidebarCollapsed = !state.sidebarCollapsed;
      safeSetStorage(resolvedStorage, SIDEBAR_STORAGE_KEY, String(state.sidebarCollapsed));
      syncShellLayout();
    } else if (state.drawerOpen) {
      closeDrawer({ restoreFocus: true });
    } else {
      openDrawer(sidebarToggleBtn);
    }
  };

  sidebarToggleBtn?.addEventListener("click", onSidebarToggle);
  sidebarCollapseBtn?.addEventListener("click", () => {
    if (isDesktopViewport()) {
      state.sidebarCollapsed = true;
      safeSetStorage(resolvedStorage, SIDEBAR_STORAGE_KEY, "true");
      syncShellLayout();
      if (sidebarToggleBtn && typeof sidebarToggleBtn.focus === "function") sidebarToggleBtn.focus();
    }
  });
  drawerCloseBtn?.addEventListener("click", () => closeDrawer({ restoreFocus: true }));
  backdrop?.addEventListener("click", () => closeDrawer({ restoreFocus: true }));

  if (themeToggleBtn) {
    themeToggleBtn.addEventListener("click", () => {
      state.darkTheme = !state.darkTheme;
      safeSetStorage(resolvedStorage, THEME_STORAGE_KEY, state.darkTheme ? "dark" : "light");
      applyTheme();
    });
  }

  refreshBtn?.addEventListener("click", () => { void runProbes(); });
  recheckBtn?.addEventListener("click", () => { void runProbes(); });

  dirCopyAllBtn?.addEventListener("click", async () => {
    const text = NAV_ROUTES.map(route => `${route.title}\t${getDirectoryPath(route)}`).join("\n");
    const ok = await writeClipboardText(doc, nav, text);
    if (dirFeedback) {
      dirFeedback.textContent = ok
        ? `已复制全部 ${NAV_ROUTES.length} 条相对路径`
        : "剪贴板不可用，请展开逐条手动复制";
    }
  });

  const onKeyDown = event => {
    if (event.key === "Escape" && state.drawerOpen && !isDesktopViewport()) {
      event.preventDefault();
      closeDrawer({ restoreFocus: true });
      return;
    }
    if (event.key === "/") {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;
      if (state.drawerOpen && !isDesktopViewport()) return;
      if (searchInput && typeof searchInput.focus === "function") {
        event.preventDefault();
        searchInput.focus();
      }
    }
  };
  doc.addEventListener("keydown", onKeyDown);

  const onBreakpointChange = () => {
    syncShellLayout();
  };
  if (mediaQuery && typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", onBreakpointChange);
  }
  win?.addEventListener?.("resize", onBreakpointChange);

  // 初始化渲染与在线探测
  applyTheme();
  syncShellLayout();
  const ready = runProbes();

  return {
    context,
    state,
    ready,
    refresh: () => runProbes(),
    getActiveEpoch: () => activeEpoch,
    destroy() {
      doc.removeEventListener("keydown", onKeyDown);
      if (mediaQuery && typeof mediaQuery.removeEventListener === "function") {
        mediaQuery.removeEventListener("change", onBreakpointChange);
      }
      win?.removeEventListener?.("resize", onBreakpointChange);
    },
  };
}

if (
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  document.getElementById("nav-app") &&
  !window.__CLAIMAGENT_NAV_DISABLE_AUTOBOOT__
) {
  initNavShell();
}
