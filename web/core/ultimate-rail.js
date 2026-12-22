// 终极版统一 24px 悬浮总控轨（幂等挂载、双挂载与 file:// 离线零请求自适应、按能力控显三端同屏、暗场持久化）

export const THEME_STORAGE_KEY = "claimagent-theme";

export function inferUltimateView(pathname = "", explicitView = "") {
  const cleanExplicit = String(explicitView ?? "").trim().toLowerCase();
  if (["stage", "hub", "manager", "guide"].includes(cleanExplicit)) {
    return cleanExplicit;
  }
  const p = String(pathname ?? "").toLowerCase();
  if (p.includes("v4-live-stage")) return "stage";
  if (p.includes("manager")) return "manager";
  if (p.includes("lifecycle") || /\/status(?:\/|$)/.test(p)) return "guide";
  return "hub";
}

export function resolveRailTargets({ pathname = "/", protocol = "https:", offlineBundle = false } = {}) {
  const isOffline = protocol === "file:" || Boolean(offlineBundle);
  if (isOffline) {
    return {
      offline: true,
      stage: null,
      hub: null,
      manager: null,
      guide: "#overview",
      showDirector: false,
    };
  }

  const p = String(pathname || "/");
  // 8791 / 8792 单案专服不启用 CLAIM_V3_MANAGER_CONFIG（ADR 0035 / ADR 0042），管理总控与导览跨服指向 8790 常驻入口
  if (/^\/demos\/chat-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../claimagent/chat/manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "../../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/status(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)\/(?:nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "../../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  if (/^\/demos\/claimagent-v4-(?:single|injury)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "chat/v4-live-stage.html",
      hub: "chat/",
      manager: "../claimagent/chat/manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  // /demos/chat/ 独立群挂载：兄弟静态目录在 ../claimagent/ 下（对齐 home.js）
  if (/^\/demos\/chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    };
  }
  // /demos/claimagent/chat/ 或 /chat/
  if (/^\/(?:demos\/claimagent\/)?chat(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "manager-workspace.html",
      guide: "../status/lifecycle.html",
      showDirector: true,
    };
  }
  // /demos/claimagent/status/ 或 /status/
  if (/^\/(?:demos\/claimagent\/)?status(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../chat/manager-workspace.html",
      guide: "lifecycle.html",
      showDirector: true,
    };
  }
  // /demos/claimagent/nav/ 或其他单层子目录（如 workbuddy/、plan/）
  if (/^\/(?:demos\/claimagent\/)?(?:nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return {
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../chat/manager-workspace.html",
      guide: "../status/lifecycle.html",
      showDirector: true,
    };
  }
  // 根路径或 /demos/claimagent/ 顶层
  return {
    offline: false,
    stage: "chat/v4-live-stage.html",
    hub: "chat/",
    manager: "chat/manager-workspace.html",
    guide: "status/lifecycle.html",
    showDirector: true,
  };
}

export function readSavedTheme(storage) {
  try {
    const val = storage?.getItem?.(THEME_STORAGE_KEY);
    return val === "dark" ? "dark" : val === "light" ? "light" : null;
  } catch {
    return null;
  }
}

export function saveTheme(theme, storage) {
  try {
    storage?.setItem?.(THEME_STORAGE_KEY, theme === "dark" ? "dark" : "light");
    return true;
  } catch {
    return false;
  }
}

export function applyThemeClasses(theme, doc = document) {
  const isDark = theme === "dark";
  doc?.documentElement?.classList?.toggle("theme-dark", isDark);
  doc?.body?.classList?.toggle("theme-dark", isDark);
  return isDark;
}

function getSafeStorage(win) {
  try {
    return win?.localStorage ?? null;
  } catch {
    return null;
  }
}

function makeEl(doc, tag, className, text) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

export function resolveCapabilitiesUrl(pathname = "/") {
  const p = String(pathname || "/");
  if (/^\/demos\/(?:chat(?:-v4-(?:single|injury))?|claimagent(?:-v4-(?:single|injury))?\/chat)(?:\/|$)/.test(p)) {
    return "api/v3/quality?view=capabilities";
  }
  if (/^\/(?:demos\/claimagent(?:-v4-(?:single|injury))?\/)?(?:status|nav|workbuddy|plan)(?:\/|$)/.test(p)) {
    return "../chat/api/v3/quality?view=capabilities";
  }
  if (/^\/chat(?:\/|$)/.test(p)) {
    return "api/v3/quality?view=capabilities";
  }
  return "chat/api/v3/quality?view=capabilities";
}

function applyRailCapabilities(rail, doc, capabilities, view) {
  if (!rail || !capabilities || typeof capabilities !== "object") return;
  if (capabilities.liveStage !== false) return;
  const stageLink = rail.querySelector('[data-rail-view="stage"]');
  if (stageLink) stageLink.hidden = true;
  const directorBtn = rail.querySelector("[data-rail-director-btn]");
  const hasLocalDirector = view === "manager" || view === "stage"
    || Boolean(doc?.querySelector?.("[data-director-trigger], dialog.director-console"));
  if (directorBtn && !hasLocalDirector) directorBtn.hidden = true;
}

export function normalizeCapabilitiesCacheKey(url, locationLike) {
  try {
    if (locationLike?.href) return new URL(url, locationLike.href).href;
    const proto = locationLike?.protocol || "https:";
    const host = locationLike?.host || "claimagent.local";
    const pathname = locationLike?.pathname || "/";
    return new URL(url, `${proto}//${host}${pathname}`).href;
  } catch {
    return String(url || "");
  }
}

export function fetchSharedCapabilities(url, { win = globalThis.window ?? globalThis, fetchFn } = {}) {
  const resolvedFetch = typeof fetchFn === "function" ? fetchFn : win?.fetch;
  if (typeof resolvedFetch !== "function") {
    return Promise.resolve({ ok: false, status: 0, data: null });
  }
  const key = normalizeCapabilitiesCacheKey(url, win?.location);
  const holder = win && typeof win === "object" ? win : null;
  let store = holder?.__CLAIMAGENT_CAPABILITIES_PROMISES__;
  if (holder && (!store || typeof store !== "object")) {
    store = Object.create(null);
    holder.__CLAIMAGENT_CAPABILITIES_PROMISES__ = store;
  }
  if (store && key && typeof store[key]?.then === "function") {
    return store[key];
  }
  const evictIfSelf = pending => {
    if (store && key && store[key] === pending) {
      delete store[key];
    }
  };
  const pending = (async () => {
    try {
      const res = await resolvedFetch(url, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        redirect: "manual",
      });
      if (!res?.ok) {
        evictIfSelf(pending);
        return { ok: false, status: res?.status ?? 0, data: null };
      }
      const ct = (res.headers?.get?.("content-type") || "").toLowerCase();
      if (!ct.includes("application/json")) {
        evictIfSelf(pending);
        return { ok: false, status: res.status, data: null };
      }
      const data = await res.json();
      const caps = data?.ok === true && data?.authenticated === true &&
        data?.capabilities && typeof data.capabilities === "object"
        ? data.capabilities
        : null;
      if (!caps) {
        evictIfSelf(pending);
        return { ok: true, status: res.status, data };
      }
      if (holder) holder.__CLAIMAGENT_CAPABILITIES__ = caps;
      return { ok: true, status: res.status, data };
    } catch {
      evictIfSelf(pending);
      return { ok: false, status: 0, data: null };
    }
  })();
  if (store && key) store[key] = pending;
  return pending;
}

async function syncRailCapabilities(rail, doc, win, fetchFn, view) {
  const cached = win?.__CLAIMAGENT_CAPABILITIES__;
  if (cached && typeof cached === "object" && typeof cached.liveStage === "boolean") {
    applyRailCapabilities(rail, doc, cached, view);
    return;
  }
  if (typeof fetchFn !== "function") return;
  const url = resolveCapabilitiesUrl(win?.location?.pathname);
  const result = await fetchSharedCapabilities(url, { win, fetchFn });
  const caps = result.ok && result.data?.ok === true && result.data?.authenticated === true
    ? result.data.capabilities
    : null;
  if (!caps || typeof caps !== "object") return;
  applyRailCapabilities(rail, doc, caps, view);
}

export function mountUltimateRail(options = {}) {
  const doc = options.document ?? (typeof document !== "undefined" ? document : null);
  const win = options.window ?? (typeof window !== "undefined" ? window : null);
  if (!doc?.body || !win?.location) return null;

  const existing = doc.querySelector(".ultimate-rail");
  if (existing) return existing;

  const storage = options.storage !== undefined ? options.storage : getSafeStorage(win);
  const saved = readSavedTheme(storage);
  if (saved) {
    applyThemeClasses(saved, doc);
  } else if (doc.documentElement.classList.contains("theme-dark")) {
    applyThemeClasses("dark", doc);
  }

  const view = inferUltimateView(win.location.pathname, doc.body.dataset?.ultimateView);
  const offlineBundle = doc.documentElement?.dataset?.offlineBundle === "true";
  const targets = resolveRailTargets({
    pathname: win.location.pathname,
    protocol: win.location.protocol,
    offlineBundle,
  });

  const rail = makeEl(doc, "header", "ultimate-rail");
  rail.setAttribute("aria-label", "终极版快捷总控");
  rail.dataset.ultimateRail = "";
  rail.dataset.activeView = view;

  const nav = makeEl(doc, "nav", "ultimate-rail__nav");
  nav.setAttribute("aria-label", "核心视图切换");

  const items = [
    { id: "stage", label: "三端同屏", href: targets.stage },
    { id: "hub", label: "演练中心", href: targets.hub },
    { id: "manager", label: "管理总控", href: targets.manager },
    { id: "guide", label: "30 秒导览", href: targets.guide },
  ];

  for (const item of items) {
    if (!item.href) continue;
    const link = makeEl(doc, "a", "ultimate-rail__link", item.label);
    link.href = item.href;
    link.dataset.railView = item.id;
    if (item.id === view) {
      link.classList.add("is-active");
      link.setAttribute("aria-current", "page");
    }
    nav.append(link);
  }

  rail.append(nav);

  const sep = makeEl(doc, "span", "ultimate-rail__sep");
  sep.setAttribute("aria-hidden", "true");
  rail.append(sep);

  const themeBtn = makeEl(doc, "button", "ultimate-rail__btn", "投影暗场");
  themeBtn.type = "button";
  themeBtn.dataset.railThemeToggle = "";
  const syncThemeUi = () => {
    const isDark = doc.documentElement.classList.contains("theme-dark");
    doc.body.classList.toggle("theme-dark", isDark);
    themeBtn.setAttribute("aria-pressed", String(isDark));
  };
  syncThemeUi();
  themeBtn.addEventListener("click", () => {
    const nextDark = !doc.documentElement.classList.contains("theme-dark");
    const nextTheme = nextDark ? "dark" : "light";
    applyThemeClasses(nextTheme, doc);
    saveTheme(nextTheme, storage);
    syncThemeUi();
  });
  rail.append(themeBtn);

  if (targets.showDirector) {
    const directorBtn = makeEl(doc, "button", "ultimate-rail__btn", "⌘K 导演台");
    directorBtn.type = "button";
    directorBtn.dataset.railDirectorBtn = "";
    directorBtn.addEventListener("click", () => {
      const hasDirector = Boolean(doc.querySelector("[data-director-trigger], dialog.director-console"));
      if (hasDirector) {
        const KeyEvent = win.KeyboardEvent ?? (typeof KeyboardEvent !== "undefined" ? KeyboardEvent : null);
        if (KeyEvent) {
          doc.dispatchEvent(new KeyEvent("keydown", {
            key: "k",
            metaKey: true,
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }));
        }
      } else if (targets.stage) {
        win.location.assign(targets.stage);
      }
    });
    rail.append(directorBtn);
  }

  // 与导演台内部的暗场切换保持双向同步
  const Observer = win.MutationObserver ?? (typeof MutationObserver !== "undefined" ? MutationObserver : null);
  if (Observer) {
    let syncing = false;
    const mo = new Observer(() => {
      if (syncing) return;
      syncing = true;
      const isDark = doc.documentElement.classList.contains("theme-dark");
      if (doc.body.classList.contains("theme-dark") !== isDark) {
        doc.body.classList.toggle("theme-dark", isDark);
      }
      if (themeBtn.getAttribute("aria-pressed") !== String(isDark)) {
        themeBtn.setAttribute("aria-pressed", String(isDark));
        saveTheme(isDark ? "dark" : "light", storage);
      }
      syncing = false;
    });
    mo.observe(doc.documentElement, { attributes: true, attributeFilter: ["class"] });
  }

  doc.body.classList.add("has-ultimate-rail");
  doc.body.prepend(rail);
  if (!targets.offline && view !== "stage") {
    const fetchFn = options.fetch !== undefined ? options.fetch : win.fetch;
    void syncRailCapabilities(rail, doc, win, fetchFn, view);
  }
  return rail;
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => mountUltimateRail(), { once: true });
  } else {
    mountUltimateRail();
  }
}
