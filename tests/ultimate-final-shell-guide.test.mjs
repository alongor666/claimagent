// Codex 风格全站统一应用壳、离线单文件兜底与 30 秒导览互动模块契约单测（纯合成数据）
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import {
  DESKTOP_BREAKPOINT,
  SESSION_CAPS_KEY,
  SESSION_SERVICES_KEY,
  SIDEBAR_STORAGE_KEY,
  THEME_STORAGE_KEY,
  deriveRoleLabel,
  fetchSharedCapabilities,
  inferShellMode,
  inferUltimateView,
  mountUltimateRail,
  normalizeCapabilitiesCacheKey,
  readSavedSidebarCollapsed,
  readSavedTheme,
  resolveCapabilitiesUrl,
  resolveRailTargets,
  saveSidebarCollapsed,
  saveTheme,
} from "../web/core/ultimate-rail.js";
import {
  OFFLINE_FILES,
  renderOfflineSuite,
  renderStandaloneHtml,
} from "../scripts/update-lifecycle.mjs";

const read = path => readFileSync(path, "utf-8");

function makeClassList(initial = []) {
  const set = new Set(initial);
  return {
    add: (...names) => names.forEach(n => n && set.add(n)),
    remove: (...names) => names.forEach(n => set.delete(n)),
    contains: name => set.has(name),
    toggle: (name, force) => {
      const next = force === undefined ? !set.has(name) : Boolean(force);
      if (next) set.add(name);
      else set.delete(name);
      return next;
    },
  };
}

function makeFakeElement(tag, ownerDoc) {
  const listeners = new Map();
  const attrs = new Map();
  const el = {
    tagName: String(tag).toUpperCase(),
    id: "",
    className: "",
    type: "",
    href: "",
    hidden: false,
    disabled: false,
    inert: false,
    dataset: {},
    children: [],
    parentNode: null,
    classList: makeClassList(),
    _text: "",
    get textContent() {
      if (!this.children.length) return this._text;
      return this._text + this.children.map(c => c.textContent ?? "").join("");
    },
    set textContent(v) {
      this._text = String(v ?? "");
      this.children = [];
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === "id") this.id = String(v);
      if (k === "href") this.href = String(v);
      if (k === "inert") this.inert = true;
    },
    getAttribute(k) {
      if (k === "id") return this.id || attrs.get(k) || null;
      if (k === "href") return this.href || attrs.get(k) || null;
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === "href") this.href = "";
      if (k === "inert") this.inert = false;
    },
    append(...items) {
      for (const item of items) {
        if (!item) continue;
        item.parentNode = this;
        this.children.push(item);
      }
    },
    prepend(...items) {
      for (const item of [...items].reverse()) {
        if (!item) continue;
        item.parentNode = this;
        this.children.unshift(item);
      }
    },
    replaceChildren(...items) {
      this.children = [];
      this._text = "";
      this.append(...items);
    },
    contains(target) {
      if (target === this) return true;
      return this.children.some(c => c.contains?.(target));
    },
    focus() {
      if (ownerDoc) ownerDoc.activeElement = this;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      for (const fn of listeners.get("click") ?? []) {
        fn({ type: "click", target: this, stopPropagation() {} });
      }
    },
    querySelectorAll(sel) {
      const matches = [];
      const visit = node => {
        for (const child of node.children ?? []) {
          if (matchesSel(child, sel)) matches.push(child);
          visit(child);
        }
      };
      visit(this);
      return matches;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null;
    },
    ownerDocument: ownerDoc,
  };
  return el;
}

function matchesSel(node, sel) {
  if (!node || !sel) return false;
  return sel.split(",").some(part => {
    const s = part.trim();
    if (s.startsWith("#")) return node.id === s.slice(1);
    if (s.startsWith(".")) return node.className.split(/\s+/).includes(s.slice(1)) || node.classList.contains(s.slice(1));
    const attrMatch = s.match(/^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i);
    if (attrMatch) {
      const [, attr, expected] = attrMatch;
      if (attr.startsWith("data-")) {
        const camel = attr.replace(/^data-/, "").replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        if (!(camel in node.dataset)) return false;
        return expected === undefined ? true : String(node.dataset[camel]) === expected;
      }
      const val = node.getAttribute(attr);
      return expected === undefined ? val !== null : val === expected;
    }
    if (s === "dialog.director-console") return node.tagName === "DIALOG" && node.className.includes("director-console");
    return node.tagName.toLowerCase() === s.toLowerCase();
  });
}

function createFakeEnv({
  pathname = "/demos/claimagent/chat/v4-live-stage.html",
  protocol = "https:",
  hostname = "example.test",
  hash = "",
  dataset = {},
  storageMap = null,
  sessionStorageMap = null,
  hasDirector = false,
  hasSeatIdentity = false,
  hasActiveLiveMirror = false,
  offlineBundle = false,
  offlineSuite = false,
  desktop = true,
  width = null,
} = {}) {
  const dispatched = [];
  const assigned = [];
  const docListeners = new Map();
  const winListeners = new Map();
  const mqRegistry = [];
  const doc = {
    documentElement: {
      classList: makeClassList(),
      dataset: {
        ...(offlineBundle ? { offlineBundle: "true" } : {}),
        ...(offlineSuite ? { offlineSuite: "true" } : {}),
      },
    },
    body: null,
    activeElement: null,
    createElement(tag) {
      return makeFakeElement(tag, doc);
    },
    querySelector(sel) {
      return this.body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return this.body.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      dispatched.push(ev);
      for (const fn of docListeners.get(ev.type) ?? []) fn(ev);
    },
  };
  doc.body = makeFakeElement("body", doc);
  doc.body.dataset = { ...dataset };

  const mainContent = makeFakeElement("main", doc);
  mainContent.id = "page-main";
  doc.body.append(mainContent);

  if (hasDirector) {
    const dir = makeFakeElement("button", doc);
    dir.dataset.directorTrigger = "";
    doc.body.append(dir);
  }
  if (hasActiveLiveMirror) {
    const mirror = makeFakeElement("section", doc);
    mirror.className = "claim-live-mirror";
    mirror.dataset.liveActive = "true";
    const seatEl = makeFakeElement("div", doc);
    seatEl.className = "seat-identity";
    const strong = makeFakeElement("strong", doc);
    strong.textContent = "当前登录 · 合成超管甲";
    const span = makeFakeElement("span", doc);
    span.textContent = "超管只读观察席 · 02 组";
    seatEl.append(strong, span);
    mirror.append(seatEl);
    mainContent.append(mirror);
  } else if (hasSeatIdentity) {
    const seatEl = makeFakeElement("div", doc);
    seatEl.className = "seat-identity";
    const strong = makeFakeElement("strong", doc);
    strong.textContent = "当前登录 · 合成顾问甲";
    const span = makeFakeElement("span", doc);
    span.textContent = "理赔顾问席 · 独立单案 · 11 组";
    seatEl.append(strong, span);
    mainContent.append(seatEl);
  }

  class FakeKeyEvent {
    constructor(type, init) {
      this.type = type;
      Object.assign(this, init);
    }
  }

  let currentWidth = typeof width === "number" ? width : (desktop ? 1440 : 390);
  const evalMedia = query => {
    const maxM = String(query || "").match(/max-width:\s*(\d+)px/i);
    if (maxM) return currentWidth <= Number(maxM[1]);
    const minM = String(query || "").match(/min-width:\s*(\d+)px/i);
    if (minM) return currentWidth >= Number(minM[1]);
    return currentWidth >= DESKTOP_BREAKPOINT;
  };

  const win = {
    get innerWidth() { return currentWidth; },
    set innerWidth(v) { currentWidth = Number(v); },
    location: {
      pathname,
      protocol,
      hostname,
      search: "",
      hash,
      assign(url) {
        assigned.push(url);
      },
    },
    matchMedia(query) {
      const listeners = new Set();
      const mql = {
        media: String(query || ""),
        get matches() { return evalMedia(this.media); },
        addEventListener(_t, fn) { listeners.add(fn); },
        _listeners: listeners,
        _last: evalMedia(query),
      };
      mqRegistry.push(mql);
      return mql;
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    setWidth(px, { fireResize = false } = {}) {
      currentWidth = Number(px);
      for (const mql of mqRegistry) {
        const nextMatches = mql.matches;
        if (nextMatches !== mql._last) {
          mql._last = nextMatches;
          for (const fn of mql._listeners) fn({ matches: nextMatches, media: mql.media });
        }
      }
      if (fireResize) {
        for (const fn of winListeners.get("resize") ?? []) fn();
      }
    },
    setDesktop(next) {
      this.setWidth(next ? 1440 : 390, { fireResize: true });
    },
    KeyboardEvent: FakeKeyEvent,
    MutationObserver: null,
  };
  const storage = storageMap
    ? {
        getItem: k => storageMap.get(k) ?? null,
        setItem: (k, v) => storageMap.set(k, String(v)),
        removeItem: k => storageMap.delete(k),
      }
    : {
        getItem: () => { throw new Error("storage blocked"); },
        setItem: () => { throw new Error("storage blocked"); },
        removeItem: () => { throw new Error("storage blocked"); },
      };
  const sessionStorage = sessionStorageMap
    ? {
        getItem: k => sessionStorageMap.get(k) ?? null,
        setItem: (k, v) => sessionStorageMap.set(k, String(v)),
        removeItem: k => sessionStorageMap.delete(k),
      }
    : null;
  if (sessionStorage) win.sessionStorage = sessionStorage;
  return { doc, win, storage, sessionStorage, dispatched, assigned, mainContent };
}

function extractResolveSuiteLink({ offline = false, inSuite = false } = {}) {
  const html = read("web/status/index.html");
  const start = html.indexOf("function safeHref(raw)");
  const end = html.indexOf("function formatTime(iso)");
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  const snippet = html.slice(start, end);
  const sandbox = {
    URL,
    OFFLINE_LIFECYCLE_FILE: "./ClaimAgent-三端全生命周期与体验导览.html",
    OFFLINE_NAV_FILE: "./ClaimAgent-总导航.html",
    state: { offline },
    document: { documentElement: { dataset: inSuite ? { offlineSuite: "true" } : {} } },
  };
  vm.runInNewContext(snippet, sandbox);
  return sandbox.resolveSuiteLink;
}

describe("ultimate-rail · Codex 应用壳路径解析、三态侧栏、暗场与权限控显", () => {
  it("inferUltimateView 与 inferShellMode 准确覆盖全部页面视图与默认展收模式", () => {
    expect(DESKTOP_BREAKPOINT).toBe(1024);
    expect(SIDEBAR_STORAGE_KEY).toBe("claimagent-sidebar-collapsed");
    expect(inferUltimateView("/demos/chat/index.html", "stage")).toBe("stage");
    expect(inferUltimateView("/demos/chat/v4-live-stage.html")).toBe("stage");
    expect(inferUltimateView("/demos/chat/v4-show.html")).toBe("roadshow");
    expect(inferUltimateView("/demos/chat/v3.html")).toBe("desk");
    expect(inferUltimateView("/demos/chat/manager-workspace.html")).toBe("manager");
    expect(inferUltimateView("/demos/claimagent/status/lifecycle.html")).toBe("guide");
    expect(inferUltimateView("/demos/claimagent/workbuddy/")).toBe("workbuddy");
    expect(inferUltimateView("/demos/chat/")).toBe("hub");

    expect(inferShellMode("hub")).toBe("expanded");
    expect(inferShellMode("manager")).toBe("expanded");
    expect(inferShellMode("guide")).toBe("expanded");
    expect(inferShellMode("stage")).toBe("collapsed");
    expect(inferShellMode("roadshow")).toBe("collapsed");
    expect(inferShellMode("desk")).toBe("collapsed");
    expect(inferShellMode("stage", "expanded")).toBe("expanded");
    expect(inferShellMode("hub", "collapsed")).toBe("collapsed");
  });

  it("resolveRailTargets 精确覆盖双挂载、status 子目录与 file:// 离线零外联（向后兼容）", () => {
    expect(resolveRailTargets({ pathname: "/demos/claimagent/chat/v4-live-stage.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "manager-workspace.html",
      guide: "../status/lifecycle.html",
      showDirector: true,
    });
    expect(resolveRailTargets({ pathname: "/demos/chat/index.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    });
    expect(resolveRailTargets({ pathname: "/demos/claimagent/status/lifecycle.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../chat/manager-workspace.html",
      guide: "lifecycle.html",
      showDirector: true,
    });
    expect(resolveRailTargets({ pathname: "/tmp/offline/status/lifecycle.html", protocol: "file:" })).toEqual({
      offline: true,
      stage: null,
      hub: null,
      manager: null,
      guide: "#overview",
      showDirector: false,
    });
    expect(resolveRailTargets({ pathname: "/demos/claimagent/status/lifecycle.html", protocol: "https:", offlineBundle: true }).offline).toBe(true);
    expect(resolveRailTargets({ pathname: "/demos/chat-v4-single/v4-live-stage.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../claimagent/chat/manager-workspace.html",
      guide: "../claimagent/status/lifecycle.html",
      showDirector: true,
    });
    expect(resolveRailTargets({ pathname: "/demos/claimagent-v4-single/chat/v4-live-stage.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "v4-live-stage.html",
      hub: "./",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "../../claimagent/status/lifecycle.html",
      showDirector: true,
    });
    expect(resolveRailTargets({ pathname: "/demos/claimagent-v4-single/status/lifecycle.html", protocol: "https:" })).toEqual({
      offline: false,
      stage: "../chat/v4-live-stage.html",
      hub: "../chat/",
      manager: "../../claimagent/chat/manager-workspace.html",
      guide: "lifecycle.html",
      showDirector: true,
    });
  });

  it("mountUltimateRail 幂等挂载、分模式侧栏记忆、抽屉 inert/Esc 无障碍闭环、暗场与离线零请求", () => {
    // 1. 常规页桌面默认 expanded (244px)，点击 [◧] 切换并持久化 claimagent-sidebar-collapsed
    const store = new Map([[THEME_STORAGE_KEY, "dark"]]);
    const regEnv = createFakeEnv({
      pathname: "/demos/chat/index.html",
      dataset: { ultimateView: "hub", shellMode: "expanded" },
      storageMap: store,
      hasDirector: true,
      desktop: true,
    });
    const first = mountUltimateRail({ document: regEnv.doc, window: regEnv.win, storage: regEnv.storage, probePeers: false, fetch: null });
    const second = mountUltimateRail({ document: regEnv.doc, window: regEnv.win, storage: regEnv.storage, probePeers: false, fetch: null });
    expect(first).toBe(second);
    expect(regEnv.doc.body.classList.contains("has-ultimate-rail")).toBe(true);
    expect(regEnv.doc.body.classList.contains("has-codex-shell")).toBe(true);
    expect(regEnv.doc.body.dataset.codexSidebar).toBe("expanded");
    expect(regEnv.doc.body.dataset.codexCompact).toBe("false");
    expect(regEnv.doc.documentElement.classList.contains("theme-dark")).toBe(true);
    expect(regEnv.doc.body.classList.contains("theme-dark")).toBe(true);

    const toggleBtn = first.querySelector("[data-codex-sidebar-toggle]");
    const sidebar = regEnv.doc.querySelector("#codex-app-sidebar");
    expect(sidebar.hidden).toBe(false);
    expect(regEnv.mainContent.inert).toBe(false);

    toggleBtn.click();
    expect(regEnv.doc.body.dataset.codexSidebar).toBe("collapsed");
    expect(sidebar.hidden).toBe(true);
    expect(store.get(SIDEBAR_STORAGE_KEY)).toBe("true");
    expect(readSavedSidebarCollapsed(regEnv.storage)).toBe(true);

    toggleBtn.click();
    expect(regEnv.doc.body.dataset.codexSidebar).toBe("expanded");
    expect(store.get(SIDEBAR_STORAGE_KEY)).toBe("false");

    // 暗场双向同步 + ⚙ 上弹菜单打开/Esc 关闭
    const themeBtn = first.querySelector("[data-rail-theme-toggle]");
    expect(themeBtn.getAttribute("aria-pressed")).toBe("true");
    themeBtn.click();
    expect(regEnv.doc.documentElement.classList.contains("theme-dark")).toBe(false);
    expect(store.get(THEME_STORAGE_KEY)).toBe("light");

    const settingsBtn = sidebar.querySelector("[data-codex-settings-btn]");
    const popover = sidebar.querySelector("[data-codex-settings-popover]");
    expect(popover.hidden).toBe(true);
    settingsBtn.click();
    expect(popover.hidden).toBe(false);
    expect(settingsBtn.getAttribute("aria-expanded")).toBe("true");
    regEnv.doc.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
    expect(popover.hidden).toBe(true);
    expect(regEnv.doc.activeElement).toBe(settingsBtn);

    // 导演台触发：本页有本地导演台则派发 Cmd/Ctrl+K
    first.querySelector("[data-rail-director-btn]").click();
    expect(regEnv.dispatched.at(-1)).toMatchObject({ type: "keydown", key: "k", metaKey: true, ctrlKey: true, bubbles: true });

    // 2. 专注页（v4-live-stage.html）即使常规页记忆为展开，进入必默认 collapsed (0px)，点 [◧] 临时抽屉覆盖 + inert + Esc 关闭，绝不污染常规记忆
    const stageEnv = createFakeEnv({
      pathname: "/demos/claimagent/chat/v4-live-stage.html",
      dataset: { ultimateView: "stage", shellMode: "collapsed" },
      storageMap: store, // SIDEBAR_STORAGE_KEY === "false"
      hasDirector: true,
      desktop: true,
    });
    const stageRail = mountUltimateRail({ document: stageEnv.doc, window: stageEnv.win, storage: stageEnv.storage, probePeers: false, fetch: null });
    const stageSidebar = stageEnv.doc.querySelector("#codex-app-sidebar");
    const stageToggle = stageRail.querySelector("[data-codex-sidebar-toggle]");
    expect(stageEnv.doc.body.dataset.codexSidebar).toBe("collapsed");
    expect(stageEnv.doc.body.dataset.codexCompact).toBe("true");
    expect(stageSidebar.hidden).toBe(true);

    stageToggle.click();
    expect(stageEnv.doc.body.dataset.codexSidebar).toBe("drawer");
    expect(stageSidebar.hidden).toBe(false);
    expect(stageSidebar.getAttribute("role")).toBe("dialog");
    expect(stageSidebar.getAttribute("aria-modal")).toBe("true");
    expect(stageEnv.mainContent.inert).toBe(true);
    expect(store.get(SIDEBAR_STORAGE_KEY)).toBe("false"); // 专注页不污染常规页记忆

    stageEnv.doc.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
    expect(stageEnv.doc.body.dataset.codexSidebar).toBe("collapsed");
    expect(stageEnv.mainContent.inert).toBe(false);
    expect(stageEnv.doc.activeElement).toBe(stageToggle);

    // 3. < 1024px 移动抽屉 + 遮罩关闭 + 跨断点恢复
    const mobEnv = createFakeEnv({
      pathname: "/demos/chat/index.html",
      dataset: { ultimateView: "hub", shellMode: "expanded" },
      storageMap: new Map(),
      desktop: false,
    });
    const mobRail = mountUltimateRail({ document: mobEnv.doc, window: mobEnv.win, storage: mobEnv.storage, probePeers: false, fetch: null });
    expect(mobEnv.doc.body.dataset.codexSidebar).toBe("drawer");
    expect(mobEnv.doc.querySelector("#codex-app-sidebar").hidden).toBe(true);
    mobRail.querySelector("[data-codex-sidebar-toggle]").click();
    expect(mobEnv.doc.querySelector(".codex-backdrop").hidden).toBe(false);
    expect(mobEnv.mainContent.inert).toBe(true);
    mobEnv.doc.querySelector(".codex-backdrop").click();
    expect(mobEnv.doc.querySelector(".codex-backdrop").hidden).toBe(true);
    expect(mobEnv.mainContent.inert).toBe(false);
    // 打开后跨断点切桌面，自动清 inert 并展开常规侧栏
    mobRail.querySelector("[data-codex-sidebar-toggle]").click();
    expect(mobEnv.mainContent.inert).toBe(true);
    mobEnv.win.setDesktop(true);
    expect(mobEnv.mainContent.inert).toBe(false);
    expect(mobEnv.doc.body.dataset.codexSidebar).toBe("expanded");

    // 4. Storage 抛错回退 + 无本地导演台页面仅 capabilities.liveStage===true 才显示并跳转三端同屏
    const blockedEnv = createFakeEnv({ pathname: "/demos/chat/index.html", dataset: { ultimateView: "hub" }, storageMap: null, hasDirector: false });
    blockedEnv.win.__CLAIMAGENT_CAPABILITIES__ = { manager: false, observer: false, liveStage: true, seat: false };
    const blockedRail = mountUltimateRail({ document: blockedEnv.doc, window: blockedEnv.win, storage: blockedEnv.storage, probePeers: false, fetch: null });
    expect(blockedRail.querySelector("[data-rail-director-btn]").hidden).toBe(false);
    blockedRail.querySelector("[data-rail-director-btn]").click();
    expect(blockedEnv.assigned).toEqual(["v4-live-stage.html"]);
    expect(readSavedTheme(blockedEnv.storage)).toBe(null);
    expect(saveTheme("dark", blockedEnv.storage)).toBe(false);
    expect(readSavedSidebarCollapsed(blockedEnv.storage)).toBe(false);
    expect(saveSidebarCollapsed(true, blockedEnv.storage)).toBe(false);

    // 5. 离线 file:// 单文件：严格 0 次 fetch、隐藏导演台与工作区、仅留 # 锚点零相对死链
    let offlineFetchCalls = 0;
    const offlineEnv = createFakeEnv({
      pathname: "/tmp/lifecycle.html",
      protocol: "file:",
      dataset: { ultimateView: "guide" },
      storageMap: new Map(),
      offlineBundle: true,
      offlineSuite: false,
    });
    const offlineRail = mountUltimateRail({
      document: offlineEnv.doc,
      window: offlineEnv.win,
      storage: offlineEnv.storage,
      fetch: () => { offlineFetchCalls += 1; return Promise.reject(new Error("offline")); },
    });
    const allLinks = offlineEnv.doc.querySelectorAll("a").filter(a => !a.hidden && a.href);
    expect(allLinks.length).toBeGreaterThan(0);
    expect(allLinks.every(a => a.href.startsWith("#"))).toBe(true);
    expect(offlineRail.querySelector("[data-rail-director-btn]")).toBe(null);
    expect(offlineFetchCalls).toBe(0);

    // 6. P1-1 回归锁：离线三件套 file:// 百分号编码 ClaimAgent-%E9%A1%B9%E7%9B%AE%E5%8A%A8%E6%80%81.html 正确挂载面包屑、高亮与跨页链接
    const encodedSuiteEnv = createFakeEnv({
      pathname: "/tmp/suite/ClaimAgent-%E9%A1%B9%E7%9B%AE%E5%8A%A8%E6%80%81.html",
      protocol: "file:",
      dataset: { ultimateView: "guide" },
      storageMap: new Map(),
      offlineBundle: true,
      offlineSuite: true,
    });
    const encodedSuiteRail = mountUltimateRail({
      document: encodedSuiteEnv.doc,
      window: encodedSuiteEnv.win,
      storage: encodedSuiteEnv.storage,
      fetch: () => { throw new Error("offline must not fetch"); },
    });
    expect(encodedSuiteRail.querySelector(".codex-breadcrumb").textContent).toBe("项目动态与进展");
    expect(encodedSuiteEnv.doc.querySelector('[data-codex-entry="project-status"]').classList.contains("is-active")).toBe(true);
    expect(encodedSuiteEnv.doc.querySelector('[data-codex-entry="readiness-checks"]').href).toBe("./ClaimAgent-三端全生命周期与体验导览.html#screen=readiness&tab=checks");
    expect(encodedSuiteRail.querySelector('[data-segment-id="guide-overview"]').href).toBe("./ClaimAgent-三端全生命周期与体验导览.html#screen=overview");
    expect(encodedSuiteRail.querySelector('[data-segment-id="guide-status"]').classList.contains("is-active")).toBe(true);
  });

  it("按 capabilities 控显管理总控/三端大屏/导演台，复用 .seat-identity 零重复 /api/auth/me 请求", async () => {
    expect(resolveCapabilitiesUrl("/demos/chat-v4-injury/index.html")).toBe("api/v3/quality?view=capabilities");
    expect(resolveCapabilitiesUrl("/demos/claimagent/status/lifecycle.html")).toBe("../chat/api/v3/quality?view=capabilities");

    // 1. 8792 普通办理席：隐藏管理总控、三端大屏与跳转型导演台，且复用 .seat-identity 零 /api/auth/me 请求
    const seenUrls = [];
    const advisorEnv = createFakeEnv({
      pathname: "/demos/chat-v4-injury/",
      dataset: { ultimateView: "hub" },
      storageMap: new Map(),
      hasDirector: false,
      hasSeatIdentity: true,
    });
    const rail = mountUltimateRail({
      document: advisorEnv.doc,
      window: advisorEnv.win,
      storage: advisorEnv.storage,
      probePeers: false,
      fetch: async url => {
        seenUrls.push(url);
        if (url.includes("api/health")) {
          return new Response(JSON.stringify({ ok: true, service: "claimagent" }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: true, singleCasePackId: "11" },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    await new Promise(r => setTimeout(r, 15));
    expect(seenUrls).toContain("api/v3/quality?view=capabilities");
    expect(seenUrls.some(u => u.includes("/api/auth/me"))).toBe(false);
    expect(rail.querySelector('[data-rail-view="stage"]').hidden).toBe(true);
    expect(rail.querySelector("[data-rail-director-btn]").hidden).toBe(true);
    const mgrSideEntry = advisorEnv.doc.querySelector('[data-codex-entry="manager-control"]');
    expect(mgrSideEntry.hidden).toBe(true);
    expect(mgrSideEntry.href).toBe("../claimagent/chat/manager-workspace.html");
    expect(advisorEnv.doc.querySelector("[data-codex-user-name]").textContent).toBe("合成顾问甲");
    expect(advisorEnv.doc.querySelector("[data-codex-user-role]").textContent).toBe("理赔顾问席");

    // 2. 管理工作台自带本地导演台：liveStage===false 隐藏 8790 大屏项，但保留顶栏 ⌘K 导演台按钮与管理总控入口
    const mgrEnv = createFakeEnv({
      pathname: "/demos/chat/manager-workspace.html",
      dataset: { ultimateView: "manager" },
      storageMap: new Map(),
      hasDirector: false,
    });
    const mgrRail = mountUltimateRail({
      document: mgrEnv.doc,
      window: mgrEnv.win,
      storage: mgrEnv.storage,
      probePeers: false,
      fetch: async url => {
        if (url.includes("/api/auth/me")) {
          return new Response(JSON.stringify({
            success: true,
            data: { displayName: "合成经理乙", tokenType: "session", mustChangePassword: false },
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (url.includes("api/health")) {
          return new Response(JSON.stringify({ ok: true, service: "claimagent" }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: true, observer: false, liveStage: false, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    await new Promise(r => setTimeout(r, 15));
    expect(mgrEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(false);
    expect(mgrEnv.doc.querySelector('[data-codex-ws-item="main-stage"]').hidden).toBe(true);
    expect(mgrRail.querySelector("[data-rail-director-btn]").hidden).toBe(false);
    expect(mgrEnv.doc.querySelector("[data-codex-user-name]").textContent).toBe("合成经理乙");
    expect(mgrEnv.doc.querySelector("[data-codex-user-role]").textContent).toBe("管理观察席");

    // 3. P1-2 回归锁：manager.html 无本地导演台，纯经理席（manager:true, liveStage:false）必须隐藏顶栏与设置菜单导演台且点击绝不跳转无权大屏
    const boardEnv = createFakeEnv({
      pathname: "/demos/chat/manager.html",
      dataset: { ultimateView: "manager" },
      storageMap: new Map(),
      hasDirector: false,
    });
    const boardRail = mountUltimateRail({
      document: boardEnv.doc,
      window: boardEnv.win,
      storage: boardEnv.storage,
      probePeers: false,
      fetch: async url => {
        if (url.includes("api/health")) {
          return new Response(JSON.stringify({ ok: true, service: "claimagent" }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: true, observer: false, liveStage: false, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    await new Promise(r => setTimeout(r, 15));
    const boardDirBtn = boardRail.querySelector("[data-rail-director-btn]");
    const boardPopDirBtn = boardEnv.doc.querySelector("[data-codex-pop-director]");
    expect(boardDirBtn.hidden).toBe(true);
    expect(boardPopDirBtn.hidden).toBe(true);
    boardDirBtn.click();
    expect(boardEnv.assigned).toEqual([]);
    expect(boardEnv.dispatched).toEqual([]);

    // 4. manager.html 在具备 liveStage===true 时允许显示并跳转至三端大屏
    const boardAdminEnv = createFakeEnv({
      pathname: "/demos/chat/manager.html",
      dataset: { ultimateView: "manager" },
      storageMap: new Map(),
      hasDirector: false,
    });
    boardAdminEnv.win.__CLAIMAGENT_CAPABILITIES__ = { manager: true, observer: true, liveStage: true, seat: false };
    const boardAdminRail = mountUltimateRail({
      document: boardAdminEnv.doc,
      window: boardAdminEnv.win,
      storage: boardAdminEnv.storage,
      probePeers: false,
      fetch: null,
    });
    expect(boardAdminRail.querySelector("[data-rail-director-btn]").hidden).toBe(false);
    expect(boardAdminEnv.doc.querySelector("[data-codex-pop-director]").hidden).toBe(false);
    boardAdminRail.querySelector("[data-rail-director-btn]").click();
    expect(boardAdminEnv.assigned).toEqual(["v4-live-stage.html"]);
  });

  it("Evo Round 1 回归锁：P1-2/P3-2 角色层级与顶栏胶囊、P2-4 三服 Hub 高亮与防闪隐分轨合并、P2-5 跨 1024px 即时同步", async () => {
    // 1. P1-2：非超管（manager+observer, liveStage=false）在 v4-show.html 显示「管理观察席」绝不误标超管，且姓名/角色拆分 DOM
    expect(deriveRoleLabel({ liveStage: true, manager: true, observer: true, seat: false }, false)).toBe("超管只读观察席");
    expect(deriveRoleLabel({ liveStage: false, manager: true, observer: true, seat: true }, false)).toBe("管理观察席");
    expect(deriveRoleLabel({ liveStage: false, manager: false, observer: true, seat: false }, false)).toBe("受控观察席");
    expect(deriveRoleLabel({ liveStage: false, manager: false, observer: false, seat: true }, false)).toBe("一线办理席");
    expect(deriveRoleLabel({ liveStage: false, manager: false, observer: false, seat: false }, false)).toBe("平台访问视角");

    const showEnv = createFakeEnv({
      pathname: "/demos/chat/v4-show.html",
      dataset: { ultimateView: "roadshow", shellMode: "collapsed" },
      storageMap: new Map(),
      hasDirector: true,
    });
    const showRail = mountUltimateRail({
      document: showEnv.doc,
      window: showEnv.win,
      storage: showEnv.storage,
      probePeers: false,
      fetch: async url => {
        if (url.includes("/api/auth/me")) {
          return new Response(JSON.stringify({
            success: true,
            data: { displayName: "合成经理丙", tokenType: "session", mustChangePassword: false },
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (url.includes("api/health")) {
          return new Response(JSON.stringify({ ok: true, service: "claimagent" }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: true, observer: true, liveStage: false, seat: true },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    await new Promise(r => setTimeout(r, 15));
    expect(showRail.querySelector("[data-codex-topbar-identity]").hidden).toBe(false);
    expect(showRail.querySelector("[data-codex-topbar-name]").textContent).toBe("合成经理丙");
    expect(showRail.querySelector("[data-codex-topbar-role]").textContent).toBe("管理观察席");
    expect(showEnv.doc.querySelector("[data-codex-user-role]").textContent).toBe("管理观察席");

    // 2. P3-2 / #430 R2-P3-1：v4-live-stage.html 激活态与待确认空态页内 .claim-live-mirror .seat-identity 可见非空时均隐藏顶栏重复身份胶囊
    const activeStageEnv = createFakeEnv({
      pathname: "/demos/chat-v4-single/v4-live-stage.html",
      dataset: { ultimateView: "stage", shellMode: "collapsed" },
      storageMap: new Map(),
      hasActiveLiveMirror: true,
    });
    activeStageEnv.win.__CLAIMAGENT_CAPABILITIES__ = { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true };
    const activeStageRail = mountUltimateRail({
      document: activeStageEnv.doc,
      window: activeStageEnv.win,
      storage: activeStageEnv.storage,
      probePeers: false,
      fetch: null,
    });
    expect(activeStageRail.querySelector("[data-codex-topbar-identity]").hidden).toBe(true);

    const pendingStageEnv = createFakeEnv({
      pathname: "/demos/chat-v4-injury/v4-live-stage.html",
      dataset: { ultimateView: "stage", shellMode: "collapsed" },
      storageMap: new Map(),
      hasActiveLiveMirror: true,
    });
    const pendingMirror = pendingStageEnv.doc.querySelector(".claim-live-mirror");
    delete pendingMirror.dataset.liveActive;
    pendingStageEnv.win.__CLAIMAGENT_CAPABILITIES__ = { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true };
    const pendingStageRail = mountUltimateRail({
      document: pendingStageEnv.doc,
      window: pendingStageEnv.win,
      storage: pendingStageEnv.storage,
      probePeers: false,
      fetch: null,
    });
    expect(pendingStageRail.querySelector("[data-codex-topbar-identity]").hidden).toBe(true);

    const emptyPendingStageEnv = createFakeEnv({
      pathname: "/demos/chat-v4-injury/v4-live-stage.html",
      dataset: { ultimateView: "stage", shellMode: "collapsed" },
      storageMap: new Map(),
      hasActiveLiveMirror: true,
    });
    const emptyPendingMirror = emptyPendingStageEnv.doc.querySelector(".claim-live-mirror");
    delete emptyPendingMirror.dataset.liveActive;
    emptyPendingMirror.querySelector(".seat-identity").hidden = true;
    emptyPendingStageEnv.win.__CLAIMAGENT_CAPABILITIES__ = { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true };
    const emptyPendingStageRail = mountUltimateRail({
      document: emptyPendingStageEnv.doc,
      window: emptyPendingStageEnv.win,
      storage: emptyPendingStageEnv.storage,
      probePeers: false,
      fetch: null,
    });
    expect(emptyPendingStageRail.querySelector("[data-codex-topbar-identity]").hidden).toBe(false);

    // 3. P2-4a：三服 Hub 左侧工作区标题为直达链接并高亮当前实例 aria-current="page"
    const injuryHubEnv = createFakeEnv({
      pathname: "/demos/chat-v4-injury/index.html",
      dataset: { ultimateView: "hub", shellMode: "expanded" },
      storageMap: new Map(),
      sessionStorageMap: new Map(),
    });
    let resolveLocalCaps;
    let resolveMainCaps;
    mountUltimateRail({
      document: injuryHubEnv.doc,
      window: injuryHubEnv.win,
      storage: injuryHubEnv.storage,
      sessionStorage: injuryHubEnv.sessionStorage,
      probePeers: true,
      fetch: url => {
        if (url.includes("api/health")) {
          return Promise.resolve(new Response(JSON.stringify({ ok: true, service: "claimagent" }), { status: 200, headers: { "content-type": "application/json" } }));
        }
        if (url.includes("../claimagent/chat/api/v3/quality?view=capabilities")) {
          return new Promise(r => { resolveMainCaps = r; });
        }
        if (url === "api/v3/quality?view=capabilities") {
          return new Promise(r => { resolveLocalCaps = r; });
        }
        return Promise.resolve(new Response(JSON.stringify({ success: false }), { status: 404, headers: { "content-type": "application/json" } }));
      },
    });
    const injuryHubHead = injuryHubEnv.doc.querySelector('[data-codex-ws-hub="injury-8792"]');
    expect(injuryHubHead.tagName).toBe("A");
    expect(injuryHubHead.href).toBe("./");
    expect(injuryHubHead.getAttribute("aria-current")).toBe("page");
    expect(injuryHubHead.classList.contains("is-active")).toBe(true);

    // 4. P2-4b：竞态回归锁——若 8790 能力先返回、8792 本服后返回（manager:false, observer:false），绝不得覆盖 8790 的 manager/observer
    await new Promise(r => setTimeout(r, 0));
    resolveMainCaps(new Response(JSON.stringify({
      ok: true,
      authenticated: true,
      capabilities: { manager: true, observer: true, liveStage: true, seat: false },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    await new Promise(r => setTimeout(r, 10));
    resolveLocalCaps(new Response(JSON.stringify({
      ok: true,
      authenticated: true,
      capabilities: { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true, singleCasePackId: "11" },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    await new Promise(r => setTimeout(r, 15));
    expect(injuryHubEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(false);
    expect(injuryHubEnv.doc.querySelector('[data-codex-ws-item="main-v5"]').hidden).toBe(false);
    expect(injuryHubEnv.doc.querySelector('[data-segment-id="session-manager"]').hidden).toBe(false);
    expect(injuryHubEnv.sessionStorage.getItem(SESSION_CAPS_KEY)).toBeTruthy();

    // 5. P2-4c & Evo-P1-1 回归锁：同标签页 sessionStorage 缓存安全校验——
    // 5a) 8790 主服（如 /status/）绝不提前用超管 sessionStorage 缓存放行高权入口：超管写入缓存后，同标签页切普通办理席打开 /status/，在 fetch 返回前 0 闪现
    const staleSuperMap = new Map([
      [SESSION_CAPS_KEY, JSON.stringify({ capabilities: { manager: true, observer: true, liveStage: true, seat: false }, viewer: "合成超管甲", ts: Date.now() })],
      [SESSION_SERVICES_KEY, JSON.stringify({ services: { main: "online", single: "online", injury: "online" }, ts: Date.now() })],
    ]);
    let resolveStatusCaps;
    const statusSwitchEnv = createFakeEnv({
      pathname: "/demos/claimagent/status/index.html",
      dataset: { ultimateView: "guide", shellMode: "expanded" },
      storageMap: new Map(),
      sessionStorageMap: staleSuperMap,
    });
    mountUltimateRail({
      document: statusSwitchEnv.doc,
      window: statusSwitchEnv.win,
      storage: statusSwitchEnv.storage,
      sessionStorage: statusSwitchEnv.sessionStorage,
      probePeers: true,
      fetch: url => {
        if (url.includes("view=capabilities")) return new Promise(r => { resolveStatusCaps = r; });
        return Promise.resolve(new Response(JSON.stringify({ ok: true, service: "claimagent" }), { status: 200, headers: { "content-type": "application/json" } }));
      },
    });
    // fetch 返回前（首屏）：严格 0 闪现管理总控 / V5 / 三端大屏 / 超管角色
    expect(statusSwitchEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(true);
    expect(statusSwitchEnv.doc.querySelector('[data-codex-ws-item="main-v5"]').hidden).toBe(true);
    expect(statusSwitchEnv.doc.querySelector('[data-codex-ws-item="main-stage"]').hidden).toBe(true);
    expect(statusSwitchEnv.doc.querySelector("[data-codex-user-role]").textContent).not.toBe("超管只读观察席");
    await new Promise(r => setTimeout(r, 0));
    resolveStatusCaps(new Response(JSON.stringify({
      ok: true,
      authenticated: true,
      capabilities: { manager: false, observer: false, liveStage: false, seat: true },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    await new Promise(r => setTimeout(r, 15));
    expect(statusSwitchEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(true);
    expect(statusSwitchEnv.doc.querySelector('[data-codex-ws-item="main-v5"]').hidden).toBe(true);
    expect(statusSwitchEnv.doc.querySelector('[data-codex-ws-item="main-stage"]').hidden).toBe(true);
    expect(statusSwitchEnv.doc.querySelector("[data-codex-user-role]").textContent).toBe("一线办理席");

    // 5b) 8791 单案专服在 localCapabilities === null 时同样严禁盲信 sessionStorage 缓存（首屏 0 闪现）
    const coldSingleSwitchMap = new Map([
      [SESSION_CAPS_KEY, JSON.stringify({ capabilities: { manager: true, observer: true, liveStage: true, seat: false }, viewer: "合成超管甲", ts: Date.now() })],
    ]);
    let resolveSingleSwitchCaps;
    const coldSingleSwitchEnv = createFakeEnv({
      pathname: "/demos/chat-v4-single/index.html",
      dataset: { ultimateView: "hub", shellMode: "expanded" },
      storageMap: new Map(),
      sessionStorageMap: coldSingleSwitchMap,
    });
    mountUltimateRail({
      document: coldSingleSwitchEnv.doc,
      window: coldSingleSwitchEnv.win,
      storage: coldSingleSwitchEnv.storage,
      sessionStorage: coldSingleSwitchEnv.sessionStorage,
      probePeers: false,
      fetch: url => {
        if (url.includes("view=capabilities")) return new Promise(r => { resolveSingleSwitchCaps = r; });
        return Promise.resolve(new Response(JSON.stringify({ ok: true, service: "claimagent" }), { status: 200, headers: { "content-type": "application/json" } }));
      },
    });
    expect(coldSingleSwitchEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(true);
    expect(coldSingleSwitchEnv.doc.querySelector('[data-codex-ws-item="main-v5"]').hidden).toBe(true);
    expect(coldSingleSwitchEnv.doc.querySelector('[data-codex-ws-item="main-stage"]').hidden).toBe(true);
    expect(coldSingleSwitchEnv.doc.querySelector("[data-codex-user-role]").textContent).not.toBe("超管只读观察席");
    // 本服返回非超管办理席（liveStage:false ≠ 缓存 liveStage:true）必须立即清空旧缓存并维持隐藏
    await new Promise(r => setTimeout(r, 0));
    resolveSingleSwitchCaps(new Response(JSON.stringify({
      ok: true,
      authenticated: true,
      capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: true, singleCasePackId: "02" },
    }), { status: 200, headers: { "content-type": "application/json" } }));
    await new Promise(r => setTimeout(r, 15));
    expect(coldSingleSwitchEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(true);
    expect(coldSingleSwitchMap.has(SESSION_CAPS_KEY)).toBe(false);

    // 5c) 8791 单案专服在本服 __CLAIMAGENT_CAPABILITIES__ 已确认超管（liveStage:true）时，安全核验后立即合并 8790 缓存（零干等跳动）
    const warmMap = new Map(injuryHubEnv.sessionStorage.getItem(SESSION_CAPS_KEY)
      ? [[SESSION_CAPS_KEY, injuryHubEnv.sessionStorage.getItem(SESSION_CAPS_KEY)], [SESSION_SERVICES_KEY, JSON.stringify({ services: { main: "online", single: "online", injury: "online" }, ts: Date.now() })]]
      : []);
    const warmSingleEnv = createFakeEnv({
      pathname: "/demos/chat-v4-single/index.html",
      dataset: { ultimateView: "hub", shellMode: "expanded" },
      storageMap: new Map(),
      sessionStorageMap: warmMap,
    });
    warmSingleEnv.win.__CLAIMAGENT_CAPABILITIES__ = { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true, singleCasePackId: "02" };
    mountUltimateRail({
      document: warmSingleEnv.doc,
      window: warmSingleEnv.win,
      storage: warmSingleEnv.storage,
      sessionStorage: warmSingleEnv.sessionStorage,
      probePeers: true,
      fetch: () => new Promise(() => {}), // 8790 尚未回包，经本服 liveStage:true 校验后已零闪隐呈现
    });
    expect(warmSingleEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(false);
    expect(warmSingleEnv.doc.querySelector('[data-codex-ws-item="main-v5"]').hidden).toBe(false);

    // 5d) 预注入超管但 DOM viewer 失配（合成顾问甲 ≠ 合成超管甲）必须立即清缓存
    const switchedMap = new Map([
      [SESSION_CAPS_KEY, JSON.stringify({ capabilities: { manager: true, observer: true, liveStage: false, seat: false }, viewer: "合成经理甲", ts: Date.now() })],
    ]);
    const switchedEnv = createFakeEnv({
      pathname: "/demos/chat-v4-single/index.html",
      dataset: { ultimateView: "hub", shellMode: "expanded" },
      storageMap: new Map(),
      sessionStorageMap: switchedMap,
      hasSeatIdentity: true, // DOM 已显示「合成顾问甲」≠「合成经理甲」
    });
    switchedEnv.win.__CLAIMAGENT_CAPABILITIES__ = { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: true, singleCasePackId: "02" };
    mountUltimateRail({
      document: switchedEnv.doc,
      window: switchedEnv.win,
      storage: switchedEnv.storage,
      sessionStorage: switchedEnv.sessionStorage,
      probePeers: false,
      fetch: null,
    });
    expect(switchedEnv.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(true);
    expect(switchedMap.has(SESSION_CAPS_KEY)).toBe(false);

    // 离线模式严禁触碰 sessionStorage
    let offlineSessionTouched = false;
    const offlineGuardEnv = createFakeEnv({
      pathname: "/tmp/lifecycle.html",
      protocol: "file:",
      dataset: { ultimateView: "guide" },
      storageMap: new Map(),
      offlineBundle: true,
    });
    mountUltimateRail({
      document: offlineGuardEnv.doc,
      window: offlineGuardEnv.win,
      storage: offlineGuardEnv.storage,
      sessionStorage: {
        getItem: () => { offlineSessionTouched = true; return null; },
        setItem: () => { offlineSessionTouched = true; },
        removeItem: () => { offlineSessionTouched = true; },
      },
      fetch: null,
    });
    expect(offlineSessionTouched).toBe(false);

    // 6. P2-5：动态跨 1024px ↔ 1023px 仅由 matchMedia("(max-width: 1023px)") change 触发即刻同步，无需点击
    const bpEnv = createFakeEnv({
      pathname: "/demos/chat/index.html",
      dataset: { ultimateView: "hub", shellMode: "expanded" },
      storageMap: new Map(),
      width: 1440,
    });
    const bpRail = mountUltimateRail({
      document: bpEnv.doc,
      window: bpEnv.win,
      storage: bpEnv.storage,
      probePeers: false,
      fetch: null,
    });
    const bpToggle = bpRail.querySelector("[data-codex-sidebar-toggle]");
    expect(bpEnv.doc.body.dataset.codexSidebar).toBe("expanded");
    expect(bpToggle.getAttribute("aria-expanded")).toBe("true");

    // 仅缩窗到 1023px（不手动点击 [☰]，不额外发 resize），立即同步为 drawer + aria-expanded=false
    bpEnv.win.setWidth(1023, { fireResize: false });
    expect(bpEnv.doc.body.dataset.codexSidebar).toBe("drawer");
    expect(bpToggle.getAttribute("aria-expanded")).toBe("false");
    expect(bpEnv.doc.querySelector("#codex-app-sidebar").hidden).toBe(true);

    // 打开抽屉后回扩至 1024px，立即清 inert/遮罩并恢复 expanded
    bpToggle.click();
    expect(bpEnv.mainContent.inert).toBe(true);
    expect(bpEnv.doc.querySelector(".codex-backdrop").hidden).toBe(false);
    bpEnv.win.setWidth(1024, { fireResize: false });
    expect(bpEnv.doc.body.dataset.codexSidebar).toBe("expanded");
    expect(bpToggle.getAttribute("aria-expanded")).toBe("true");
    expect(bpEnv.mainContent.inert).toBe(false);
    expect(bpEnv.doc.querySelector(".codex-backdrop").hidden).toBe(true);
  });

  it("Codex 应用壳与 home.js 共享全局 capabilities Promise：并发仅 1 次请求、同步抛错无 TDZ 自动驱逐、无 #seat-identity 失活清缓存防滞后污染、02/11 观察横幅区分", async () => {
    const homeSrc = read("web/chat/home.js");
    expect(
      normalizeCapabilitiesCacheKey("api/v3/quality?view=capabilities", { href: "https://claimagent.local/demos/chat/index.html" }),
    ).toBe(
      normalizeCapabilitiesCacheKey("api/v3/quality?view=capabilities", { protocol: "https:", pathname: "/demos/chat/" }),
    );

    const mountHubAndHome = ({ pathname = "/demos/chat/index.html", capHandler, healthPayload = {} }) => {
      const env = createFakeEnv({
        pathname,
        dataset: { ultimateView: "hub", shellMode: "expanded" },
        storageMap: new Map(),
        hasDirector: false,
        hasSeatIdentity: false,
      });
      const statusPill = env.doc.createElement("div");
      statusPill.id = "hub-status";
      statusPill.textContent = "正在探测场次与权限…";
      const banner = env.doc.createElement("section");
      banner.id = "role-banner";
      banner.hidden = true;
      const bannerTitle = env.doc.createElement("strong");
      bannerTitle.id = "role-banner-title";
      const bannerDesc = env.doc.createElement("span");
      bannerDesc.id = "role-banner-desc";
      const bannerCta = env.doc.createElement("a");
      bannerCta.id = "role-banner-cta";
      const idMap = new Map([
        ["#hub-status", statusPill],
        ["#role-banner", banner],
        ["#role-banner-title", bannerTitle],
        ["#role-banner-desc", bannerDesc],
        ["#role-banner-cta", bannerCta],
      ]);
      const origQs = env.doc.querySelector.bind(env.doc);
      env.doc.querySelector = sel => idMap.get(sel) ?? origQs(sel);
      env.doc.hidden = false;

      let capCalls = 0;
      const sharedFetch = (url, init) => {
        if (String(url).includes("view=capabilities")) {
          capCalls += 1;
          return capHandler(capCalls, url, init);
        }
        if (url === "api/health") {
          return Promise.resolve(new Response(JSON.stringify({
            ok: true,
            service: "claimagent",
            planEnabled: false,
            seriesMediaAvailable: false,
            mirrorEnabled: true,
            managerEnabled: true,
            ...healthPayload,
          }), { status: 200, headers: { "content-type": "application/json" } }));
        }
        if (String(url).includes("claimagent-v4-single/api/health") || String(url).includes("claimagent-v4-injury/api/health")) {
          return Promise.resolve(new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "content-type": "application/json" } }));
        }
        return Promise.resolve(new Response(JSON.stringify({ rooms: [{ roomId: "RM-SYN-02", packId: "02", role: "customer" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }));
      };

      const winListeners = new Map();
      const sandbox = Object.assign(env.win, {
        URL,
        URLSearchParams,
        Promise,
        Object,
        fetch: sharedFetch,
        document: env.doc,
        location: {
          href: `https://claimagent.local${pathname}`,
          pathname,
          protocol: "https:",
          search: "",
          hash: "",
          replace: () => {},
          assign: url => env.assigned.push(url),
        },
        addEventListener(type, fn) {
          if (!winListeners.has(type)) winListeners.set(type, []);
          winListeners.get(type).push(fn);
        },
        dispatchWinEvent(ev) {
          for (const fn of winListeners.get(ev.type) ?? []) fn(ev);
        },
      });
      sandbox.window = sandbox;
      sandbox.globalThis = sandbox;
      env.win.location = sandbox.location;

      const rail = mountUltimateRail({
        document: env.doc,
        window: sandbox,
        storage: env.storage,
        probePeers: false,
        fetch: sharedFetch,
      });
      vm.runInNewContext(homeSrc, sandbox);
      return { env, rail, sandbox, banner, bannerTitle, bannerDesc, bannerCta, capCalls: () => capCalls };
    };

    // 1. Codex 应用壳与 home.js 并发启动：仅发 1 次 view=capabilities 请求
    const coRun = mountHubAndHome({
      capHandler: async () => {
        await new Promise(r => setTimeout(r, 5));
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: false, singleCasePackId: null },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    await new Promise(r => setTimeout(r, 25));
    expect(coRun.capCalls()).toBe(1);
    expect(coRun.env.doc.querySelector('[data-codex-entry="manager-control"]').hidden).toBe(true);
    expect(coRun.rail.querySelector("[data-rail-director-btn]").hidden).toBe(true);
    expect(coRun.banner.hidden).toBe(false);
    expect(coRun.bannerTitle.textContent).toBe("已识别为客户 / 专属理赔管家办理席");

    // 2. 自定义 fetchFn 同步抛错：零 TDZ ReferenceError，失败 Promise 自动从 store 驱逐且重试可恢复
    let syncThrowPhase = true;
    const syncThrowRun = mountHubAndHome({
      capHandler: () => {
        if (syncThrowPhase) {
          throw new Error("synchronous custom fetch failure");
        }
        return Promise.resolve(new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: true, observer: true, liveStage: true, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
        }), { status: 200, headers: { "content-type": "application/json" } }));
      },
    });
    await new Promise(r => setTimeout(r, 25));
    expect(syncThrowRun.capCalls()).toBe(1);
    expect(Object.keys(syncThrowRun.sandbox.__CLAIMAGENT_CAPABILITIES_PROMISES__ ?? {})).toHaveLength(0);

    syncThrowPhase = false;
    const retryRes = await fetchSharedCapabilities("api/v3/quality?view=capabilities", {
      win: syncThrowRun.sandbox,
      fetchFn: syncThrowRun.sandbox.fetch,
    });
    expect(retryRes.ok).toBe(true);
    expect(retryRes.data?.capabilities?.manager).toBe(true);
    expect(syncThrowRun.capCalls()).toBe(2);

    // 3. 无 #seat-identity 节点时 pagehide / visibilitychange 仍清缓存，且清理前发出的滞后响应不污染新缓存
    let resolveInFlight;
    const inFlightGate = new Promise(r => { resolveInFlight = r; });
    const staleRun = mountHubAndHome({
      capHandler: async callNo => {
        if (callNo === 1) {
          await inFlightGate;
          return new Response(JSON.stringify({
            ok: true,
            authenticated: true,
            capabilities: { manager: true, observer: true, liveStage: true, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: false, singleCasePackId: null },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    await new Promise(r => setTimeout(r, 5));
    expect(staleRun.capCalls()).toBe(1);
    // 模拟无 #seat-identity 下触发 pagehide 清缓存，再让旧请求延迟返回：不得写回 __CLAIMAGENT_CAPABILITIES__
    staleRun.sandbox.dispatchWinEvent({ type: "pagehide" });
    expect(staleRun.sandbox.__CLAIMAGENT_CAPABILITIES_PROMISES__).toBeUndefined();
    expect(staleRun.sandbox.__CLAIMAGENT_CAPABILITIES__).toBeUndefined();
    resolveInFlight();
    await new Promise(r => setTimeout(r, 15));
    expect(staleRun.sandbox.__CLAIMAGENT_CAPABILITIES__).toBeUndefined();

    // pageshow (persisted) 重新探测写入新会话能力
    staleRun.sandbox.dispatchWinEvent({ type: "pageshow", persisted: true });
    await new Promise(r => setTimeout(r, 20));
    expect(staleRun.capCalls()).toBe(2);
    expect(staleRun.sandbox.__CLAIMAGENT_CAPABILITIES__?.seat).toBe(true);
    expect(staleRun.sandbox.__CLAIMAGENT_CAPABILITIES__?.manager).toBe(false);

    // 4. P2-2：8792（packId="11"）显示「人伤三端同案镜像大屏」，8791（packId="02"）保留「单案三端同案镜像大屏」
    const injuryHub = mountHubAndHome({
      pathname: "/demos/chat-v4-injury/index.html",
      healthPayload: { singleCaseRehearsal: true, singleCasePackId: "11", managerEnabled: false, mirrorEnabled: false },
      capHandler: async () => new Response(JSON.stringify({
        ok: true,
        authenticated: true,
        capabilities: { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true, singleCasePackId: "11" },
      }), { status: 200, headers: { "content-type": "application/json" } }),
    });
    const singleHub = mountHubAndHome({
      pathname: "/demos/chat-v4-single/index.html",
      healthPayload: { singleCaseRehearsal: true, singleCasePackId: "02", managerEnabled: false, mirrorEnabled: false },
      capHandler: async () => new Response(JSON.stringify({
        ok: true,
        authenticated: true,
        capabilities: { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true, singleCasePackId: "02" },
      }), { status: 200, headers: { "content-type": "application/json" } }),
    });
    await new Promise(r => setTimeout(r, 20));
    expect(injuryHub.bannerDesc.textContent).toBe("可直接打开人伤三端同案镜像大屏，办理席与观察席物理隔离。");
    expect(injuryHub.bannerCta.textContent).toBe("打开人伤三端镜像 →");
    expect(singleHub.bannerDesc.textContent).toBe("可直接打开单案三端同案镜像大屏，办理席与观察席物理隔离。");
    expect(singleHub.bannerCta.textContent).toBe("打开三端同案镜像 →");
  });

  it("应用壳模块零写操作、零相对静态 import、零内联 style/.style 违规且符合 Codex 三态 CSS 契约", () => {
    const railJs = read("web/core/ultimate-rail.js");
    const railCss = read("web/core/ultimate-rail.css");
    expect(railJs).not.toMatch(/method\s*:\s*["'](?:POST|PUT|DELETE|PATCH)["']/i);
    expect(railJs).not.toContain("view=scope");
    expect(railJs).not.toContain("view=manager");
    expect(railJs).not.toMatch(/\.style\./);
    expect(railJs).not.toContain('style="');
    // 严格保证自包含零相对 import，防止离线打包脚本拒绝内联导致 file:// CORS 断链
    expect(railJs).not.toMatch(/\bimport\s+[\s\S]*?\bfrom\s+["'](?:\.|\/)/);

    expect(railCss).not.toContain("@view-transition");
    expect(railCss).toContain("transition:");
    expect(railCss).toContain("--ca-shell-sidebar-w");
    expect(railCss).toContain("--ca-shell-topbar-h");
    expect(railCss).toContain("--codex-topbar-h");
    expect(railCss).toContain("244px");
    expect(railCss).toContain("44px");
    expect(railCss).toContain("36px");
    expect(railCss).toContain("padding-inline-start: var(--ca-shell-sidebar-w);");
    expect(railCss).toContain("padding-block-start: var(--ca-shell-topbar-h);");
    expect(railCss).toContain("@media (max-width: 1023px)");
    expect(railCss).toContain("@media (max-width: 767px)");
    // P1-3 强隔离：侧栏标题使用 ID 特异性锁定 11px/1.4/600
    expect(railCss).toContain("aside#codex-app-sidebar.codex-sidebar h2.codex-section-title");
    expect(railCss).toContain("font-size: 11px;");
    expect(railCss).toContain("line-height: 1.4;");
    // P2-1 严禁对 .codex-topbar__center 使用 justify-content: center（防左缘负溢出裁切）
    const topbarCenterBlocks = [...railCss.matchAll(/\.codex-topbar__center\s*\{([^}]*)\}/g)].map(m => m[1]);
    expect(topbarCenterBlocks.length).toBeGreaterThan(0);
    for (const block of topbarCenterBlocks) {
      expect(block).not.toMatch(/justify-content\s*:\s*center/i);
    }
    expect(railCss).toContain("justify-content: flex-start;");
    expect(railCss).toContain("--ca-shell-topbar-h: 72px;");
    // P1-2/P3-2 顶栏胶囊拆分与激活态隐藏
    expect(railCss).toContain(".codex-topbar-identity__role");
    expect(railCss).toContain("flex-shrink: 0;");
    expect(railCss).toContain('body.has-codex-shell:has(.claim-live-mirror[data-live-active="true"] > .seat-identity:not([hidden]))');
    // 零彩色阴影：所有 rgba 阴影必须为中性灰（R===G===B）
    for (const [, r, g, b] of railCss.matchAll(/box-shadow:[^;]*rgba\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi)) {
      expect(r).toBe(g);
      expect(g).toBe(b);
    }

    for (const file of ["web/chat/v4-live-stage.html", "web/chat/index.html"]) {
      const html = read(file);
      expect(html).toContain('href="core/ultimate-rail.css"');
      expect(html).toContain('src="core/ultimate-rail.js"');
      expect(html).not.toMatch(/\sstyle="/);
    }
    expect(read("web/chat/v4-live-stage.html")).toContain('data-ultimate-view="stage"');
    expect(read("web/chat/index.html")).toContain('data-ultimate-view="hub"');
  });
});

describe("web/status/index.html · resolveSuiteLink 单文件离线兜底", () => {
  it("在线、离线三件套与单文件离线三种场景返回值准确且无死链", () => {
    const online = extractResolveSuiteLink({ offline: false, inSuite: false });
    expect(online("lifecycle.html#screen=overview")).toEqual({
      href: "lifecycle.html#screen=overview",
      onlineOnly: false,
      suiteMissing: false,
    });

    const suite = extractResolveSuiteLink({ offline: true, inSuite: true });
    expect(suite("lifecycle.html#screen=overview")).toEqual({
      href: "./ClaimAgent-三端全生命周期与体验导览.html#screen=overview",
      onlineOnly: false,
      suiteMissing: false,
    });
    expect(suite("../nav/")).toEqual({
      href: "./ClaimAgent-总导航.html",
      onlineOnly: false,
      suiteMissing: false,
    });
    expect(suite("../chat/")).toEqual({
      href: null,
      onlineOnly: true,
      suiteMissing: false,
    });

    const single = extractResolveSuiteLink({ offline: true, inSuite: false });
    expect(single("lifecycle.html#screen=overview")).toEqual({
      href: null,
      onlineOnly: false,
      suiteMissing: true,
    });
    expect(single("../nav/")).toEqual({
      href: null,
      onlineOnly: false,
      suiteMissing: true,
    });
    expect(single("../chat/")).toEqual({
      href: null,
      onlineOnly: true,
      suiteMissing: false,
    });
  });

  it("renderScreenOverview 不再无条件回退到死链 lifecycle.html#screen=overview，且防括号折行", () => {
    const html = read("web/status/index.html");
    const shellCss = read("web/status/status-shell.css");
    expect(html).not.toContain('guideLink.href || "lifecycle.html#screen=overview"');
    expect(html).toContain("resolved.suiteMissing");
    expect(html).toContain("function applyOfflineLinks()");
    expect(html).toContain("function formatCardHeadline(text)");
    expect(html).toContain('class="s1-card-latest"');
    expect(html).not.toContain('<strong style="font-size:16px;">');
    expect(shellCss).toContain(".s1-paren-note");
    expect(shellCss).toContain("white-space: nowrap;");
  });
});

describe("web/status/lifecycle.html · 6×3 矩阵、反光补拍沙盒、6 项验收清单与离线构建", () => {
  it("包含终极轨挂载、全部 6 环节 × 3 角色、反光补拍沙盒与 6 项持久化验收清单", () => {
    const html = read("web/status/lifecycle.html");
    expect(html).toContain('href="../core/ultimate-rail.css"');
    expect(html).toContain('src="../core/ultimate-rail.js"');
    expect(html).toContain('data-ultimate-view="guide"');

    for (const row of ["接报案分流", "查勘取证", "问答与转人工", "定损与推修", "账单与赔付", "回访与改进"]) {
      expect(html).toContain(row);
    }
    for (const col of ["客户体验", "专属理赔管家", "管理+AI 决策透视"]) {
      expect(html).toContain(col);
    }

    expect(html).toContain("data-ultimate-glare-sandbox");
    expect(html).toContain('data-sandbox-mode="standard"');
    expect(html).toContain('data-sandbox-mode="strict"');
    expect(html).toContain("标准风控");
    expect(html).toContain("严格风控");
    expect(html).toContain('aria-label="免建单反光补拍互动示意图"');

    const checklistMatches = html.match(/data-ug-check="/g) ?? [];
    expect(checklistMatches).toHaveLength(6);
    expect(html).toContain('id="ug-check-count"');
    expect(html).toContain('id="ug-check-progress"');
    expect(html).toContain("claimagent_ultimate_acceptance_v1");
    expect(html).toContain("统一应用壳顶栏（44px 常规 / 36px 专注紧凑）与侧栏不遮挡主栏");
    expect(html).not.toContain("顶部 24px 总控轨不遮挡主栏");

    // 清除业务界面英文内部码、技术术语（localStorage/R8）与旧硬编码测试数
    expect(html).not.toContain("OB_NO_PROMISE_PAYOUT");
    expect(html).not.toContain("R8_IMAGE_SOURCE");
    expect(html).not.toContain("本机 localStorage");
    expect(html).not.toContain("透视 R8");
    expect(html).not.toContain("触发 R8");
    expect(html).toContain("本机浏览器缓存");
    expect(html).toContain("影像真实性核验");
    expect(html).not.toContain("1,083");
    const manifestText = read("web/status/lifecycle-manifest.json");
    expect(manifestText).not.toContain("1,083");
    expect(manifestText).not.toContain("77 校验集");

    // 确认新增模块脚本零 .style.* 操作
    const moduleScript = html.slice(html.indexOf("function initUltimateModules()"));
    expect(moduleScript).not.toMatch(/\.style\./);

    // 离线单文件与三件套构建内联 ultimate-rail.css 且不丢失状态标记
    const manifest = JSON.parse(read("web/status/lifecycle-manifest.json"));
    const lifecycleData = JSON.parse(read("web/status/lifecycle-data.json"));
    const statusData = JSON.parse(read("web/status/status.json"));
    const standalone = renderStandaloneHtml({ templateHtml: html, manifest, data: lifecycleData });
    expect(standalone).toContain('data-inlined-href="../core/ultimate-rail.css"');
    expect(standalone).toContain('data-inlined-src="../core/ultimate-rail.js"');
    expect(standalone).not.toMatch(/(?<!data-inlined-)src="\.\.\/core\/ultimate-rail\.js"/);
    expect(standalone).toContain('data-offline-bundle="true"');
    expect(standalone).not.toContain('data-offline-suite="true"');

    const suite = renderOfflineSuite({
      navHtml: read("web/nav/index.html"),
      lifecycleHtml: html,
      statusHtml: read("web/status/index.html"),
      manifest,
      lifecycleData,
      statusData,
    });
    expect(suite[OFFLINE_FILES.lifecycle]).toContain('data-inlined-href="../core/ultimate-rail.css"');
    expect(suite[OFFLINE_FILES.lifecycle]).toContain('data-inlined-src="../core/ultimate-rail.js"');
    expect(suite[OFFLINE_FILES.lifecycle]).not.toMatch(/(?<!data-inlined-)src="\.\.\/core\/ultimate-rail\.js"/);
    expect(suite[OFFLINE_FILES.lifecycle]).toContain('data-offline-suite="true"');
    expect(suite[OFFLINE_FILES.status]).toContain('data-offline-suite="true"');
  });
});
