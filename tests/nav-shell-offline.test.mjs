// 总导航双模应用壳与离线 IIFE 打包契约测试（依赖 route-registry.js 与 api-client.js，在汇合工作树实跑）
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { OFFLINE_FILES, renderOfflineSuite } from "../scripts/update-lifecycle.mjs";
import { initNavShell } from "../web/core/nav-app.js";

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

function makeFakeElement(tag, { id = "", className = "", attrs = {}, dataset = {}, doc } = {}) {
  const listeners = new Map();
  const attrMap = new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)]));
  if (id) attrMap.set("id", id);
  const el = {
    tagName: tag.toUpperCase(),
    id,
    className,
    dataset: { ...dataset },
    style: {},
    hidden: attrMap.has("hidden"),
    inert: attrMap.has("inert"),
    value: attrMap.get("value") ?? "",
    isContentEditable: attrMap.has("contenteditable") && attrMap.get("contenteditable") !== "false",
    classList: makeClassList(className.split(/\s+/).filter(Boolean)),
    children: [],
    parentNode: null,
    _text: "",
    get textContent() {
      return this._text + this.children.map(c => c.textContent ?? "").join("");
    },
    set textContent(v) {
      this._text = String(v ?? "");
      this.children = [];
    },
    append(...nodes) {
      for (const node of nodes) {
        if (!node) continue;
        if (typeof node === "string") {
          this.children.push({ textContent: node, remove() {} });
        } else {
          node.parentNode = this;
          this.children.push(node);
        }
      }
    },
    appendChild(child) {
      this.append(child);
      return child;
    },
    replaceChildren(...nodes) {
      this.children = [];
      this._text = "";
      this.append(...nodes);
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    setAttribute(name, value) {
      const s = String(value);
      attrMap.set(name, s);
      if (name === "id") this.id = s;
      if (name === "inert") this.inert = true;
      if (name === "hidden") this.hidden = true;
    },
    getAttribute(name) {
      return attrMap.has(name) ? attrMap.get(name) : null;
    },
    hasAttribute(name) {
      return attrMap.has(name);
    },
    removeAttribute(name) {
      attrMap.delete(name);
      if (name === "inert") this.inert = false;
      if (name === "hidden") this.hidden = false;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const ev = { target: this, preventDefault() { this.defaultPrevented = true; }, ...event };
      for (const fn of listeners.get(ev.type) ?? []) fn(ev);
      return ev;
    },
    click() {
      this.dispatchEvent({ type: "click" });
    },
    focus() {
      if (doc) doc.activeElement = this;
    },
    blur() {
      if (doc && doc.activeElement === this) doc.activeElement = null;
    },
    closest(selector) {
      if (selector === "[contenteditable]" && this.hasAttribute("contenteditable")) return this;
      return this.parentNode?.closest?.(selector) ?? null;
    },
    querySelectorAll(selector) {
      const out = [];
      const match = node => {
        if (!node || !node.tagName) return false;
        if (selector === '[data-nav-badge="true"]') return node.dataset?.navBadge === "true";
        if (selector === "strong") return node.tagName === "STRONG";
        if (selector === "span") return node.tagName === "SPAN";
        if (selector === ".filter-tab") return node.classList?.contains("filter-tab");
        if (selector === "[data-group]") return "group" in (node.dataset ?? {});
        if (selector === "[data-route-id]") return "routeId" in (node.dataset ?? {});
        if (selector === "[data-portal]") return node.hasAttribute?.("data-portal");
        if (selector === "[data-nav-single-status]") return node.hasAttribute?.("data-nav-single-status");
        if (selector === "[data-nav-injury-status]") return node.hasAttribute?.("data-nav-injury-status");
        if (selector === "[data-nav-card]") return node.hasAttribute?.("data-nav-card");
        if (selector === "a:not([aria-disabled='true']), button") {
          return (node.tagName === "A" && node.getAttribute("aria-disabled") !== "true") || node.tagName === "BUTTON";
        }
        return false;
      };
      const visit = cur => {
        for (const child of cur.children ?? []) {
          if (match(child)) out.push(child);
          visit(child);
        }
      };
      visit(this);
      return out;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null;
    },
  };
  return el;
}

function createFakeDom({ desktop = true, offlineBundle = false } = {}) {
  const docListeners = new Map();
  const winListeners = new Map();
  const mediaListeners = new Set();
  const docEl = makeFakeElement("html", { dataset: offlineBundle ? { offlineBundle: "true" } : {} });
  const body = makeFakeElement("body");
  docEl.append(body);

  const byId = new Map();
  const doc = {
    documentElement: docEl,
    body,
    activeElement: null,
    createElement(tag) {
      return makeFakeElement(tag, { doc });
    },
    createTextNode(text) {
      return { textContent: String(text), remove() {} };
    },
    getElementById(id) {
      return byId.get(id) ?? null;
    },
    querySelector(sel) {
      return body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      const ev = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
      for (const fn of docListeners.get(ev.type) ?? []) fn(ev);
      return ev;
    },
  };

  function reg(tag, opts = {}) {
    const el = makeFakeElement(tag, { ...opts, doc });
    if (el.id) byId.set(el.id, el);
    return el;
  }

  const app = reg("div", { id: "nav-app", dataset: { sidebarCollapsed: "false" } });
  const backdrop = reg("div", { id: "nav-backdrop", attrs: { hidden: "" } });
  const sidebar = reg("aside", { id: "nav-sidebar", dataset: { drawerOpen: "false" } });
  const sidebarCollapse = reg("button", { id: "nav-sidebar-collapse" });
  const drawerClose = reg("button", { id: "nav-drawer-close" });
  const sidebarNav = reg("nav", { id: "nav-sidebar-nav" });
  const sidebarFootLinks = reg("div", { id: "nav-sidebar-foot-links" });
  const userName = reg("strong", { id: "nav-user-name" });
  const userRole = reg("span", { id: "nav-user-role" });
  const settingsBtn = reg("button", { id: "nav-settings-btn" });
  const settingsMenu = reg("div", { id: "nav-settings-menu", attrs: { hidden: "" } });
  sidebar.append(sidebarCollapse, drawerClose, sidebarNav, sidebarFootLinks, userName, userRole, settingsBtn, settingsMenu);

  const topbar = reg("header", { id: "nav-topbar" });
  const sidebarToggle = reg("button", { id: "nav-sidebar-toggle" });
  const searchInput = reg("input", { id: "nav-search" });
  const searchKbd = reg("span", { id: "nav-search-kbd" });
  const searchClear = reg("button", { id: "nav-search-clear", attrs: { hidden: "" } });
  const envPill = reg("span", { id: "env-pill" });
  const refreshBtn = reg("button", { id: "nav-refresh-btn" });
  const themeToggle = reg("button", { id: "nav-theme-toggle" });
  const portalLink = reg("a", { attrs: { href: "../portal/", "data-portal": "", hidden: "" }, dataset: { routeId: "collab-portal" } });
  topbar.append(sidebarToggle, searchInput, searchKbd, searchClear, envPill, refreshBtn, themeToggle, portalLink);

  const healthChips = reg("div", { id: "nav-health-chips" });
  const main = reg("main", { id: "nav-main" });
  const offlineBanner = reg("div", { id: "offline-banner", attrs: { hidden: "" } });
  const authAlert = reg("div", { id: "nav-auth-alert", attrs: { hidden: "" } });
  const recheckBtn = reg("button", { id: "nav-recheck-btn" });
  authAlert.append(recheckBtn);
  const searchStatus = reg("span", { id: "nav-search-status", attrs: { hidden: "" } });
  const emptyState = reg("div", { id: "nav-empty-state", attrs: { hidden: "" } });
  const emptyReset = reg("button", { id: "nav-empty-reset" });
  emptyState.append(emptyReset);

  const groupExp = reg("section", { dataset: { group: "experience" } });
  const singleCard = reg("article", { attrs: { "data-nav-card": "" } });
  const singleBadge = reg("span", { attrs: { "data-nav-single-status": "" } });
  const singleV3 = reg("a", {
    attrs: { "data-online-only": "true", "data-single-path": "", "aria-disabled": "true", tabindex: "-1" },
    dataset: { routeId: "single-v3", singlePath: "" },
  });
  const singleSubRow = reg("div", { className: "entry-sub-row" });
  const singleStage = reg("a", {
    attrs: { "data-online-only": "true", "data-single-path": "v4-live-stage.html?pack=02", "aria-disabled": "true", tabindex: "-1" },
    dataset: { routeId: "single-live-stage", singlePath: "v4-live-stage.html?pack=02" },
  });
  singleSubRow.append(singleStage);
  const injuryBadge = reg("span", { attrs: { "data-nav-injury-status": "" } });
  const injuryV3 = reg("a", {
    attrs: { "data-online-only": "true", "data-injury-path": "v3.html", "aria-disabled": "true", tabindex: "-1" },
    dataset: { routeId: "injury-v3", injuryPath: "v3.html" },
  });
  const injurySubRow = reg("div", { className: "entry-sub-row" });
  const injuryStage = reg("a", {
    attrs: { "data-online-only": "true", "data-injury-path": "v4-live-stage.html?pack=11", "aria-disabled": "true", tabindex: "-1" },
    dataset: { routeId: "injury-live-stage", injuryPath: "v4-live-stage.html?pack=11" },
  });
  injurySubRow.append(injuryStage);
  const tenSubRow = reg("div", { className: "entry-sub-row" });
  const v4Stage = reg("a", {
    attrs: { href: "../chat/v4-live-stage.html", "data-online-only": "true" },
    dataset: { routeId: "v4-live-stage" },
  });
  const v5Link = reg("a", {
    attrs: { "data-online-only": "true", "data-v5-nav-link": "", "aria-disabled": "true", tabindex: "-1" },
    dataset: { routeId: "v5-show" },
  });
  tenSubRow.append(v4Stage, v5Link);
  singleCard.append(singleBadge, singleV3, singleSubRow, injuryBadge, injuryV3, injurySubRow, tenSubRow);
  groupExp.append(singleCard);

  const groupCollab = reg("section", { dataset: { group: "collab" } });
  const planLink = reg("a", {
    attrs: { href: "../plan/", "data-online-only": "true", "data-plan-link": "" },
    dataset: { routeId: "plan-submit" },
  });
  planLink.setAttribute("data-nav-card", "");
  groupCollab.append(planLink);

  const dirDetails = reg("details", { id: "nav-directory" });
  dirDetails.open = false;
  const dirList = reg("div", { id: "nav-dir-list" });
  const dirCopyAll = reg("button", { id: "nav-dir-copy-all" });
  const dirFeedback = reg("span", { id: "nav-dir-feedback" });
  dirDetails.append(dirCopyAll, dirFeedback, dirList);
  main.append(offlineBanner, authAlert, searchStatus, emptyState, groupExp, groupCollab, dirDetails);

  const footer = reg("footer", { id: "nav-footer" });
  const footerAuth = reg("span", { id: "footer-auth" });
  footer.append(footerAuth);
  app.append(backdrop, sidebar, topbar, healthChips, main, footer);
  body.append(app);

  let isDesktop = desktop;
  const mediaQuery = {
    get matches() { return isDesktop; },
    addEventListener(_type, fn) { mediaListeners.add(fn); },
    removeEventListener(_type, fn) { mediaListeners.delete(fn); },
  };
  const win = {
    innerWidth: desktop ? 1440 : 390,
    location: { protocol: offlineBundle ? "file:" : "https:", pathname: "/demos/claimagent/nav/", origin: "https://example.test", port: "" },
    matchMedia: () => mediaQuery,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    setDesktop(next) {
      isDesktop = next;
      win.innerWidth = next ? 1440 : 390;
      for (const fn of mediaListeners) fn({ matches: next });
      for (const fn of winListeners.get("resize") ?? []) fn();
    },
  };

  const store = new Map();
  const storage = {
    getItem: k => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
  };

  return {
    doc,
    win,
    storage,
    els: {
      sidebar, sidebarNav, sidebarFootLinks, userName, userRole, settingsBtn, settingsMenu,
      topbar, main, footer, sidebarToggle, drawerClose, refreshBtn,
      searchInput, healthChips, authAlert, portalLink, planLink, singleV3, singleStage, singleSubRow, singleBadge,
      injuryV3, injuryStage, injurySubRow, injuryBadge, v4Stage, v5Link, tenSubRow, offlineBanner,
      dirDetails, dirList, dirCopyAll, dirFeedback,
    },
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

describe("总导航双模应用壳与离线 IIFE 三件套契约", () => {
  it("web/nav/index.html 保留全部受保护锚点并移除重复 portal-link.js", () => {
    const html = read("web/nav/index.html");
    expect(html).toContain('<link rel="stylesheet" href="../status/status-shell.css">');
    expect(html).toContain('<link rel="stylesheet" href="../core/design-tokens.css">');
    expect(html).toContain('<link rel="stylesheet" href="../core/nav-shell.css">');
    expect(html).toContain('href="../plan/" data-online-only="true" data-plan-link');
    expect(html).toContain('title="运维复位脚本：reset.sh --clean"');
    expect(html).toContain("支持随时复位重跑。");
    expect(html).not.toContain("<code>reset.sh --clean</code>");
    expect(html).not.toContain("一键复位重跑");
    expect(html).not.toContain("portal-link.js");
    expect(html).not.toContain("v3-show.html");
    expect(html).not.toContain('href="../"');
    expect(html.match(/data-v5-nav-link/g) ?? []).toHaveLength(1);
    expect(html.match(/data-single-path="/g) ?? []).toHaveLength(2);
    expect(html.match(/data-injury-path="/g) ?? []).toHaveLength(2);
    expect(html).toContain("data-nav-injury-status");
    expect(html).toContain('data-injury-path="v3.html"');
    expect(html).toContain('data-injury-path="v4-live-stage.html?pack=11"');
    expect(html).toContain('<script type="module" src="../core/nav-app.js"></script>');
    expect(html).toContain('data-shell-mode="expanded"');
    expect(html).toContain('data-ultimate-view="nav"');
    expect(html).toContain('id="nav-sidebar-foot-links"');
    expect(html).toContain('id="nav-user-name"');
    expect(html).toContain('id="nav-settings-btn"');
    expect(html).toContain('id="nav-settings-menu"');
    expect(html).toContain('class="nav-glyph nav-glyph--desktop" aria-hidden="true">◧</span>');
    expect(html).toContain('class="nav-glyph nav-glyph--mobile" aria-hidden="true">☰</span>');
    expect(html).toContain('id="nav-sidebar-collapse" type="button" class="nav-icon-btn nav-sidebar-collapse-desktop" aria-label="收起左侧导航栏" title="收起左侧导航栏">×<');
    expect(html).toContain('id="nav-drawer-close" type="button" class="nav-icon-btn nav-drawer-close" aria-label="关闭导航抽屉" title="关闭导航抽屉">×<');
    expect(read("web/core/nav-shell.css")).toContain("grid-template-columns: 244px minmax(0, 1fr);");

    const v3Html = read("web/chat/v3.html");
    expect(v3Html).toContain("<title>专属理赔群 · ClaimAgent V4</title>");
    expect(v3Html).toContain('<a href="v4-show.html">V4 路演 ↗</a>');
    expect(v3Html).toContain('href="core/ultimate-rail.css"');
    expect(v3Html).toContain('src="core/ultimate-rail.js"');
    expect(v3Html).toContain('data-shell-mode="collapsed"');
    expect(v3Html).toContain('data-ultimate-view="desk"');
    expect(v3Html).not.toContain("v3-show.html");
    expect(v3Html).not.toContain("V3 路演");
  });

  it("renderOfflineSuite 同步返回三件套，将 nav-app.js 与样式内联为单一 IIFE（零 import.meta、零外链）", () => {
    const navHtml = read("web/nav/index.html");
    const lifecycleHtml = read("web/status/lifecycle.html");
    const statusHtml = read("web/status/index.html");
    const manifest = JSON.parse(read("web/status/lifecycle-manifest.json"));
    const lifecycleData = JSON.parse(read("web/status/lifecycle-data.json"));
    const statusData = JSON.parse(read("web/status/status.json"));

    const suite = renderOfflineSuite({ navHtml, lifecycleHtml, statusHtml, manifest, lifecycleData, statusData });
    // 严格同步契约：返回普通对象而非 Promise
    expect(typeof suite?.then).toBe("undefined");
    expect(Object.keys(suite).sort()).toEqual(Object.values(OFFLINE_FILES).sort());

    const navOut = suite[OFFLINE_FILES.nav];
    expect(navOut).toContain('data-offline-bundle="true"');
    expect(navOut).toContain('data-offline-suite="true"');
    expect(navOut).toContain('<style data-inlined-href="../status/status-shell.css">');
    expect(navOut).toContain('<style data-inlined-href="../core/design-tokens.css">');
    expect(navOut).toContain('<style data-inlined-href="../core/nav-shell.css">');
    expect(navOut).toContain('<script data-inlined-src="../core/nav-app.js">');
    expect(navOut).not.toMatch(/<script[^>]*\s+src="\.\.\/core\/nav-app\.js"/);
    expect(navOut).not.toContain("portal-link.js");
    expect(navOut).not.toMatch(/\bimport\.meta\b/);
    expect(navOut).not.toMatch(/<script[^>]*\s+src=["']https?:/i);
    expect(navOut).not.toMatch(/<link[^>]*\s+href=["']https?:/i);
    expect(navOut).toContain(`./${OFFLINE_FILES.lifecycle}#screen=overview`);
    expect(navOut).toContain(`./${OFFLINE_FILES.status}#screen=phases`);

    // 项目动态与生命周期导览离线产物均完整内联 ultimate-rail.css / ultimate-rail.js（零外链、零 import.meta）
    for (const file of [OFFLINE_FILES.lifecycle, OFFLINE_FILES.status]) {
      const out = suite[file];
      expect(out).toContain('data-inlined-href="../core/ultimate-rail.css"');
      expect(out).toContain('data-inlined-src="../core/ultimate-rail.js"');
      expect(out).not.toMatch(/(?<!data-inlined-)src="\.\.\/core\/ultimate-rail\.js"/);
      expect(out).not.toMatch(/\bimport\.meta\b/);
    }
  });

  it("nav-app.js 严格丢弃过期 epoch / stale 结果，防止慢响应覆盖新状态", async () => {
    const dom = createFakeDom({ desktop: true });
    let round = 1;
    const deferred = [];
    const fetchImpl = url => {
      if (round === 1) {
        return new Promise(resolve => {
          deferred.push({ url, resolve });
        });
      }
      if (url.includes("claimagent-v4-single")) return Promise.resolve(jsonResponse({ ok: true, service: "claimagent" }));
      if (url.includes("claimagent-v4-injury")) return Promise.resolve(jsonResponse({ ok: true, service: "claimagent" }));
      if (url.includes("view=capabilities")) {
        return Promise.resolve(jsonResponse({
          ok: true,
          authenticated: true,
          capabilities: { manager: true, observer: true, liveStage: false, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
        }));
      }
      if (url.includes("view=scope")) return Promise.resolve(jsonResponse({ packs: ["02"] }));
      return Promise.resolve(jsonResponse({ ok: true, service: "claimagent", planEnabled: true, portalEnabled: true, mirrorEnabled: true }));
    };

    const shell = initNavShell({
      win: dom.win,
      doc: dom.doc,
      storage: dom.storage,
      fetchImpl,
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });

    // 发起第 2 轮探测（使第 1 轮变为过期 epoch）
    round = 2;
    await shell.refresh();
    expect(shell.state.singleReady).toBe(true);
    expect(shell.state.injuryReady).toBe(true);
    expect(dom.els.portalLink.hidden).toBe(false);
    expect(dom.els.injuryV3.getAttribute("href")).toBe("../../chat-v4-injury/v3.html");
    expect(dom.els.singleStage.hidden).toBe(true);
    expect(dom.els.singleStage.getAttribute("href")).toBeNull();
    expect(dom.els.singleSubRow.hidden).toBe(true);
    expect(dom.els.injuryStage.hidden).toBe(true);
    expect(dom.els.injuryStage.getAttribute("href")).toBeNull();
    expect(dom.els.injurySubRow.hidden).toBe(true);
    expect(dom.els.v4Stage.hidden).toBe(true);
    expect(dom.els.v4Stage.getAttribute("href")).toBeNull();
    expect(dom.els.tenSubRow.hidden).toBe(false);
    expect(dom.els.v5Link.getAttribute("href")).toBe("../chat/v5-show.html");

    // 晚到的第 1 轮返回负面状态，必须被彻底丢弃
    for (const item of deferred) {
      if (item.url.includes("view=scope") || item.url.includes("view=capabilities")) item.resolve(jsonResponse({}, 403));
      else item.resolve(jsonResponse({ ok: false, service: "other", planEnabled: false, portalEnabled: false, mirrorEnabled: false }, 503));
    }
    await new Promise(r => setTimeout(r, 20));

    expect(shell.state.singleReady).toBe(true);
    expect(shell.state.injuryReady).toBe(true);
    expect(dom.els.singleV3.getAttribute("href")).toBe("../../chat-v4-single/");
    expect(dom.els.injuryV3.getAttribute("href")).toBe("../../chat-v4-injury/v3.html");
    expect(dom.els.portalLink.hidden).toBe(false);
    expect(dom.els.planLink.getAttribute("href")).toBe("../plan/");
    expect(dom.els.v5Link.getAttribute("href")).toBe("../chat/v5-show.html");
    shell.destroy();
  });

  it("nav-app.js 优先消费 capabilities 零噪判定 V5，支持 8792 纳管、侧栏短标签与旧后端平滑降级", async () => {
    // 1. 新后端普通席位：view=capabilities 返回 observer:false → 0 次请求 view=scope，8792 在线可点、8791 离线侧栏用短标签
    const seenUrls1 = [];
    const dom1 = createFakeDom({ desktop: true });
    const shell1 = initNavShell({
      win: dom1.win,
      doc: dom1.doc,
      storage: dom1.storage,
      fetchImpl: async url => {
        seenUrls1.push(url);
        if (url.includes("claimagent-v4-single")) return jsonResponse({ error: "offline" }, 404);
        if (url.includes("claimagent-v4-injury")) return jsonResponse({ ok: true, service: "claimagent" });
        if (url.includes("view=capabilities")) {
          return jsonResponse({
            ok: true,
            authenticated: true,
            capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: false, singleCasePackId: null },
          });
        }
        return jsonResponse({ ok: true, service: "claimagent", planEnabled: false, portalEnabled: false, mirrorEnabled: true });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });
    await shell1.ready;
    expect(seenUrls1.some(u => u.includes("view=capabilities"))).toBe(true);
    expect(seenUrls1.some(u => u.includes("view=scope"))).toBe(false);
    expect(dom1.els.injuryV3.getAttribute("href")).toBe("../../chat-v4-injury/v3.html");
    expect(dom1.els.singleStage.hidden).toBe(true);
    expect(dom1.els.injuryStage.hidden).toBe(true);
    expect(dom1.els.injuryStage.getAttribute("href")).toBeNull();
    expect(dom1.els.v4Stage.hidden).toBe(true);
    expect(dom1.els.injuryBadge.textContent).toBe("8792 在线 · 推荐");
    expect(dom1.els.singleV3.getAttribute("href")).toBeNull();
    expect(dom1.els.v5Link.getAttribute("href")).toBeNull();
    expect(dom1.els.v5Link.textContent).toContain("当前会话不可用");
    expect(dom1.els.planLink.hidden).toBe(true);
    expect(dom1.els.planLink.getAttribute("href")).toBeNull();
    // 切换筛选与清空搜索时，planEnabled===false 隐藏的方案收集卡片不得被重新显示
    dom1.els.searchInput.value = "方案";
    dom1.els.searchInput.dispatchEvent({ type: "input" });
    expect(dom1.els.planLink.hidden).toBe(true);
    dom1.els.searchInput.value = "";
    dom1.els.searchInput.dispatchEvent({ type: "input" });
    expect(dom1.els.planLink.hidden).toBe(true);
    expect(dom1.els.healthChips.textContent).toContain("人伤 8792 · 在线");
    expect(dom1.els.healthChips.textContent).toContain("V5 观察 · 当前会话不可用");
    // 侧栏采用 Codex 同构三区：顶部全局平铺 + 中部 8791/8792/8790 工作区 + 底部轻入口与身份设置；planEnabled===false 隐藏方案收集，manager===false 隐藏管理总控
    const sidebarItems = dom1.els.sidebarNav.children.flatMap(sec => sec.children.filter(c => c.tagName === "A"));
    const footItems = dom1.els.sidebarFootLinks.children.filter(c => c.tagName === "A");
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "plan-submit")).toBe(false);
    expect(footItems.some(a => a.dataset.sidebarRouteId === "plan-submit")).toBe(false);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "manager-workspace")).toBe(false);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "single-live-stage")).toBe(false);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "injury-live-stage")).toBe(false);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "v4-live-stage")).toBe(false);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "v5-show")).toBe(false);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "single-v3")).toBe(true);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "injury-v3")).toBe(true);
    expect(sidebarItems.some(a => a.dataset.sidebarRouteId === "chat-v3")).toBe(true);
    expect(dom1.els.sidebarNav.children.filter(c => c.dataset?.workspaceId).map(c => c.dataset.workspaceId)).toEqual(["8791", "8792", "8790"]);
    expect(dom1.els.userRole.textContent).toBe("一线办理席");
    const singleSide = sidebarItems.find(a => a.dataset.sidebarRouteId === "single-v3");
    const singleSideTag = singleSide?.children.find(c => c.className?.includes("nav-side-tag"));
    expect(singleSideTag?.textContent).toBe("离线");
    expect(singleSideTag?.getAttribute("title")).toBe("独立单案服务离线或未挂载");
    expect(singleSide?.getAttribute("title")).toContain("独立单案服务离线或未挂载");
    // 底部 ⚙ 上弹设置菜单：打开 → Esc 关闭并归还焦点
    dom1.els.settingsBtn.click();
    expect(dom1.els.settingsMenu.hidden).toBe(false);
    expect(dom1.els.settingsBtn.getAttribute("aria-expanded")).toBe("true");
    dom1.doc.dispatchEvent({ type: "keydown", key: "Escape" });
    expect(dom1.els.settingsMenu.hidden).toBe(true);
    expect(dom1.els.settingsBtn.getAttribute("aria-expanded")).toBe("false");
    expect(dom1.doc.activeElement).toBe(dom1.els.settingsBtn);
    shell1.destroy();

    // 2. 单案专服 mirrorEnabled===false：完全跳过 capabilities 与 scope，0 次盲探
    const seenUrls2 = [];
    const dom2 = createFakeDom({ desktop: true });
    const shell2 = initNavShell({
      win: dom2.win,
      doc: dom2.doc,
      storage: dom2.storage,
      fetchImpl: async url => {
        seenUrls2.push(url);
        if (url.includes("claimagent-v4-single")) return jsonResponse({ ok: true, service: "claimagent" });
        if (url.includes("claimagent-v4-injury")) return jsonResponse({ ok: true, service: "claimagent" });
        return jsonResponse({ ok: true, service: "claimagent", planEnabled: false, portalEnabled: false, mirrorEnabled: false });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent-v4-injury/nav/" },
    });
    await shell2.ready;
    expect(seenUrls2.some(u => u.includes("view=capabilities"))).toBe(false);
    expect(seenUrls2.some(u => u.includes("view=scope"))).toBe(false);
    expect(dom2.els.v5Link.getAttribute("href")).toBeNull();
    expect(dom2.els.healthChips.textContent).toContain("V5 观察 · 受控未开启");
    shell2.destroy();

    // 3. 旧后端无 capabilities（400）且 health 未显式 mirrorEnabled===false：平滑降级至 view=scope
    const seenUrls3 = [];
    const dom3 = createFakeDom({ desktop: true });
    const shell3 = initNavShell({
      win: dom3.win,
      doc: dom3.doc,
      storage: dom3.storage,
      fetchImpl: async url => {
        seenUrls3.push(url);
        if (url.includes("claimagent-v4-single") || url.includes("claimagent-v4-injury")) {
          return jsonResponse({ ok: true, service: "claimagent" });
        }
        if (url.includes("view=capabilities")) return jsonResponse({ error: "无效的质量视图参数" }, 400);
        if (url.includes("view=scope")) return jsonResponse({ packs: ["02", "03"] });
        return jsonResponse({ ok: true, service: "claimagent", planEnabled: true, portalEnabled: false });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });
    await shell3.ready;
    expect(seenUrls3.some(u => u.includes("view=capabilities"))).toBe(true);
    expect(seenUrls3.some(u => u.includes("view=scope"))).toBe(true);
    expect(dom3.els.v5Link.getAttribute("href")).toBe("../chat/v5-show.html");
    expect(dom3.els.healthChips.textContent).toContain("V5 观察 · 已授权 (2)");
    shell3.destroy();
  });

  it("探测故障（HTML 503 / HEAD 503 / HEAD 登录过期）绝不误标「未启用」，且非 claimagent 服务能力字段不穿透", async () => {
    // 组合 1：健康返回 HTML 503，备用 HEAD 返回 503 → 方案标「暂不可用」而非「未启用」
    const domHtml503 = createFakeDom({ desktop: true });
    const shellHtml503 = initNavShell({
      win: domHtml503.win,
      doc: domHtml503.doc,
      storage: domHtml503.storage,
      fetchImpl: async (url, init) => {
        if (init?.method === "HEAD") return new Response(null, { status: 503 });
        if (url.includes("view=scope")) return jsonResponse({}, 403);
        return new Response("<html>503 Service Unavailable</html>", {
          status: 503,
          headers: { "content-type": "text/html" },
        });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });
    await shellHtml503.ready;
    expect(domHtml503.els.planLink.getAttribute("href")).toBeNull();
    expect(domHtml503.els.planLink.textContent).toContain("暂不可用");
    expect(domHtml503.els.planLink.textContent).not.toContain("未启用");
    expect(domHtml503.els.healthChips.textContent).toContain("方案收集 · 暂不可用");
    expect(domHtml503.els.healthChips.textContent).not.toContain("方案收集 · 未启用");
    expect(domHtml503.els.portalLink.hidden).toBe(true);
    shellHtml503.destroy();

    // 组合 2：健康返回 HTML 503，备用 HEAD 返回 302 opaqueredirect → 方案标「登录已失效」且显示登录提醒
    const domHeadExpired = createFakeDom({ desktop: true });
    const shellHeadExpired = initNavShell({
      win: domHeadExpired.win,
      doc: domHeadExpired.doc,
      storage: domHeadExpired.storage,
      fetchImpl: async (url, init) => {
        if (init?.method === "HEAD") return { type: "opaqueredirect", status: 0, ok: false, headers: new Headers() };
        if (url.includes("view=scope")) return jsonResponse({}, 403);
        return new Response("<html>503</html>", { status: 503, headers: { "content-type": "text/html" } });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });
    await shellHeadExpired.ready;
    expect(domHeadExpired.els.authAlert.hidden).toBe(false);
    expect(domHeadExpired.els.planLink.textContent).toContain("登录已失效");
    expect(domHeadExpired.els.planLink.textContent).not.toContain("未启用");
    expect(domHeadExpired.els.healthChips.textContent).toContain("方案收集 · 登录已失效");
    expect(domHeadExpired.els.portalLink.hidden).toBe(true);
    shellHeadExpired.destroy();

    // 组合 3：健康返回 200 JSON 但 service !== "claimagent"，即便携带 true 能力字段也不得穿透打开门户与方案
    const domOtherSvc = createFakeDom({ desktop: true });
    const shellOtherSvc = initNavShell({
      win: domOtherSvc.win,
      doc: domOtherSvc.doc,
      storage: domOtherSvc.storage,
      fetchImpl: async (url, init) => {
        if (init?.method === "HEAD") return new Response(null, { status: 503 });
        if (url.includes("view=scope")) return jsonResponse({}, 403);
        return jsonResponse({ ok: true, service: "other-svc", portalEnabled: true, planEnabled: true });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });
    await shellOtherSvc.ready;
    expect(domOtherSvc.els.healthChips.textContent).toContain("应用未就绪");
    expect(domOtherSvc.els.portalLink.hidden).toBe(true);
    expect(domOtherSvc.els.planLink.getAttribute("href")).toBeNull();
    expect(domOtherSvc.els.planLink.textContent).toContain("暂不可用");
    expect(domOtherSvc.els.planLink.textContent).not.toContain("未启用");
    shellOtherSvc.destroy();
  });

  it("识别 opaqueredirect 为登录失效，区分健康字段异常与 V5 403 会话不可用", async () => {
    const dom1 = createFakeDom({ desktop: true });
    let headCalls = 0;
    const shell1 = initNavShell({
      win: dom1.win,
      doc: dom1.doc,
      storage: dom1.storage,
      fetchImpl: async (_url, init) => {
        if (init?.method === "HEAD") headCalls += 1;
        return { type: "opaqueredirect", status: 0, ok: false, headers: new Headers() };
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });
    await shell1.ready;
    expect(headCalls).toBe(0);
    expect(dom1.els.authAlert.hidden).toBe(false);
    expect(dom1.els.portalLink.hidden).toBe(true);
    expect(dom1.els.singleV3.getAttribute("href")).toBeNull();
    expect(dom1.els.v5Link.textContent).toContain("登录已失效");
    shell1.destroy();

    const dom2 = createFakeDom({ desktop: true });
    const shell2 = initNavShell({
      win: dom2.win,
      doc: dom2.doc,
      storage: dom2.storage,
      fetchImpl: async (url, init) => {
        if (init?.method === "HEAD") return new Response(null, { status: 503 });
        if (url.includes("view=capabilities")) return jsonResponse({ error: "无效的质量视图参数" }, 400);
        if (url.includes("view=scope")) return jsonResponse({}, 403);
        if (url.includes("claimagent-v4-single") || url.includes("claimagent-v4-injury")) return jsonResponse({ ok: true, service: "wrong" });
        return jsonResponse({ ok: true, service: "wrong", planEnabled: false, portalEnabled: false });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });
    await shell2.ready;
    expect(dom2.els.healthChips.textContent).toContain("应用未就绪");
    expect(dom2.els.singleV3.getAttribute("href")).toBeNull();
    expect(dom2.els.v5Link.textContent).toContain("当前会话不可用");
    expect(dom2.els.v5Link.textContent).not.toContain("未启用");
    expect(dom2.els.planLink.getAttribute("aria-disabled")).toBe("true");
    expect(dom2.els.planLink.textContent).toContain("暂不可用");
    expect(dom2.els.planLink.textContent).not.toContain("未启用");
    shell2.destroy();
  });

  it("移动端抽屉施加 inert / Esc 归还焦点 / 跨断点收起，且 / 快捷键在输入态与 IME 组合态豁免", async () => {
    const dom = createFakeDom({ desktop: false, offlineBundle: true });
    const fetchSpy = vi.fn();
    const shell = initNavShell({
      win: dom.win,
      doc: dom.doc,
      storage: dom.storage,
      fetchImpl: fetchSpy,
      locationLike: { protocol: "file:", pathname: "/offline/ClaimAgent-总导航.html", offlineBundle: true },
    });
    await shell.ready;
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(dom.els.offlineBanner.hidden).toBe(false);
    expect(dom.els.planLink.hidden).toBe(false);

    // 打开移动抽屉
    dom.els.sidebarToggle.focus();
    dom.els.sidebarToggle.click();
    expect(dom.els.sidebar.dataset.drawerOpen).toBe("true");
    expect(dom.els.topbar.inert).toBe(true);
    expect(dom.els.main.inert).toBe(true);
    expect(dom.els.footer.inert).toBe(true);
    expect(dom.doc.activeElement).toBe(dom.els.drawerClose);

    // Esc 关闭并归还焦点
    dom.doc.dispatchEvent({ type: "keydown", key: "Escape" });
    expect(dom.els.sidebar.dataset.drawerOpen).toBe("false");
    expect(dom.els.topbar.inert).toBe(false);
    expect(dom.els.main.inert).toBe(false);
    expect(dom.els.footer.inert).toBe(false);
    expect(dom.doc.activeElement).toBe(dom.els.sidebarToggle);

    // 再打开并跨断点切到桌面，应自动收起并清理 inert
    dom.els.sidebarToggle.click();
    expect(dom.els.main.inert).toBe(true);
    dom.win.setDesktop(true);
    expect(dom.els.sidebar.dataset.drawerOpen).toBe("false");
    expect(dom.els.main.inert).toBe(false);

    // / 快捷键：常规态聚焦，输入态与 IME 态豁免
    dom.doc.activeElement = null;
    dom.doc.dispatchEvent({ type: "keydown", key: "/", isComposing: true, target: dom.doc.body });
    expect(dom.doc.activeElement).toBeNull();

    dom.doc.dispatchEvent({ type: "keydown", key: "/", isComposing: false, target: makeFakeElement("textarea") });
    expect(dom.doc.activeElement).toBeNull();

    const editable = makeFakeElement("div", { attrs: { contenteditable: "true" } });
    dom.doc.dispatchEvent({ type: "keydown", key: "/", isComposing: false, target: editable });
    expect(dom.doc.activeElement).toBeNull();

    dom.doc.dispatchEvent({ type: "keydown", key: "/", isComposing: false, target: dom.doc.body });
    expect(dom.doc.activeElement).toBe(dom.els.searchInput);

    shell.destroy();
  });

  it("目录区惰性渲染、委托复制确认态、刷新 aria-busy 与搜索 Enter/Esc 契约", async () => {
    const dom = createFakeDom({ desktop: true });
    let resolveHealth;
    const shell = initNavShell({
      win: dom.win,
      doc: dom.doc,
      nav: { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } },
      storage: dom.storage,
      fetchImpl: url => {
        if (url === "/api/auth/me") {
          return Promise.resolve(jsonResponse({
            success: true,
            data: { displayName: "合成测试员", tokenType: "session", mustChangePassword: false },
          }));
        }
        if (url.includes("claimagent-v4-single") || url.includes("claimagent-v4-injury")) {
          return Promise.resolve(jsonResponse({ ok: true, service: "claimagent" }));
        }
        if (url.includes("view=capabilities")) {
          return Promise.resolve(jsonResponse({
            ok: true,
            authenticated: true,
            capabilities: { manager: true, observer: true, liveStage: false, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
          }));
        }
        if (url.includes("view=scope")) return Promise.resolve(jsonResponse({ packs: ["02"] }));
        return new Promise(resolve => { resolveHealth = resolve; });
      },
      locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
    });

    // 探测中 refresh 按钮呈现 aria-busy="true"，折叠目录零渲染
    expect(dom.els.refreshBtn.getAttribute("aria-busy")).toBe("true");
    expect(dom.els.dirList.children).toHaveLength(0);

    resolveHealth(jsonResponse({ ok: true, service: "claimagent", planEnabled: true, portalEnabled: false }));
    await shell.ready;
    expect(dom.els.refreshBtn.getAttribute("aria-busy")).toBeNull();
    expect(dom.els.dirList.children).toHaveLength(0);

    // 展开目录后按需渲染并支持委托单条复制 + 全部复制确认态
    dom.els.dirDetails.open = true;
    dom.els.dirDetails.dispatchEvent({ type: "toggle" });
    expect(dom.els.dirList.children.length).toBeGreaterThanOrEqual(15);

    const firstBtn = dom.els.dirList.children[0].children.find(c => c.tagName === "BUTTON");
    dom.els.dirList.dispatchEvent({
      type: "click",
      target: { closest: sel => (sel === "button[data-copy-path]" ? firstBtn : null) },
    });
    await new Promise(r => setTimeout(r, 10));
    expect(firstBtn.textContent).toBe("已复制 ✓");
    expect(firstBtn.dataset.copied).toBe("true");
    expect(dom.els.dirFeedback.textContent).toContain("已复制路径：");

    dom.els.dirCopyAll.click();
    await new Promise(r => setTimeout(r, 10));
    expect(dom.els.dirCopyAll.textContent).toBe("已复制 ✓");
    expect(dom.els.dirFeedback.textContent).toContain("已复制全部");

    // 搜索 Enter 跳转首个匹配可交互入口，Esc 先清空再失焦
    let clicked = false;
    dom.els.planLink.addEventListener("click", () => { clicked = true; });
    dom.els.searchInput.focus();
    dom.els.searchInput.value = "方案";
    dom.els.searchInput.dispatchEvent({ type: "input" });
    dom.els.searchInput.dispatchEvent({ type: "keydown", key: "Enter" });
    expect(clicked).toBe(true);

    dom.els.searchInput.focus();
    dom.els.searchInput.dispatchEvent({ type: "keydown", key: "Escape" });
    expect(dom.els.searchInput.value).toBe("");
    expect(dom.doc.activeElement).toBe(dom.els.searchInput);
    dom.els.searchInput.dispatchEvent({ type: "keydown", key: "Escape" });
    expect(dom.doc.activeElement).toBeNull();

    shell.destroy();
  });

  it("P3-1 / #420：/nav/ 底部身份面板展示 /api/auth/me 真实姓名与分级角色，且侧栏按 capabilities 与全站一致门控", async () => {
    const cases = [
      {
        label: "超管（无办理席）",
        caps: { manager: true, observer: true, liveStage: true, seat: false },
        authResp: { success: true, data: { displayName: "合成超管", tokenType: "session", mustChangePassword: false } },
        expectName: "合成超管",
        expectRole: "超管只读观察席",
        expectWorkspaces: ["8791", "8792", "8790"],
        expectStageLinksHidden: false,
        expectShown: ["manager-workspace", "single-live-stage", "injury-live-stage", "v4-live-stage", "v5-show"],
        expectHidden: ["chat-v3", "single-v3", "injury-v3"],
      },
      {
        label: "经理观察席（有 observer 无 liveStage，8791/8792 按 smartDefault 保留办理入口，主区隐藏 403 投屏链接）",
        caps: { manager: true, observer: true, liveStage: false, seat: false },
        authResp: { success: true, data: { displayName: "合成经理", tokenType: "session", mustChangePassword: false } },
        expectName: "合成经理",
        expectRole: "管理观察席",
        expectWorkspaces: ["8791", "8792", "8790"],
        expectStageLinksHidden: true,
        expectShown: ["manager-workspace", "single-v3", "injury-v3", "v5-show"],
        expectHidden: ["chat-v3", "single-live-stage", "injury-live-stage", "v4-live-stage"],
      },
      {
        label: "受控观察席（无 liveStage 无 manager，8791/8792 按 smartDefault 保留办理入口）",
        caps: { manager: false, observer: true, liveStage: false, seat: false },
        authResp: null,
        expectName: "既有平台会话",
        expectRole: "受控观察席",
        expectWorkspaces: ["8791", "8792", "8790"],
        expectStageLinksHidden: true,
        expectShown: ["single-v3", "injury-v3", "v5-show"],
        expectHidden: ["manager-workspace", "chat-v3", "single-live-stage", "injury-live-stage", "v4-live-stage"],
      },
      {
        label: "一线办理席",
        caps: { manager: false, observer: false, liveStage: false, seat: true },
        authResp: { success: true, data: { displayName: "合成顾问", tokenType: "session", mustChangePassword: false } },
        expectName: "合成顾问",
        expectRole: "一线办理席",
        expectWorkspaces: ["8791", "8792", "8790"],
        expectStageLinksHidden: true,
        expectShown: ["single-v3", "injury-v3", "chat-v3"],
        expectHidden: ["manager-workspace", "single-live-stage", "injury-live-stage", "v4-live-stage", "v5-show"],
      },
    ];

    for (const tc of cases) {
      const dom = createFakeDom({ desktop: true });
      const shell = initNavShell({
        win: dom.win,
        doc: dom.doc,
        storage: dom.storage,
        fetchImpl: async url => {
          if (url === "/api/auth/me") {
            return tc.authResp ? jsonResponse(tc.authResp) : jsonResponse({ error: "not found" }, 404);
          }
          if (url.includes("claimagent-v4-single") || url.includes("claimagent-v4-injury")) {
            return jsonResponse({ ok: true, service: "claimagent" });
          }
          if (url.includes("view=capabilities")) {
            return jsonResponse({ ok: true, authenticated: true, capabilities: tc.caps });
          }
          return jsonResponse({ ok: true, service: "claimagent", planEnabled: true, portalEnabled: false, mirrorEnabled: true });
        },
        locationLike: { protocol: "https:", pathname: "/demos/claimagent/nav/" },
      });
      await shell.ready;
      expect(dom.els.userName.textContent, tc.label).toBe(tc.expectName);
      expect(dom.els.userRole.textContent, tc.label).toBe(tc.expectRole);
      const wsIds = dom.els.sidebarNav.children
        .filter(sec => sec.dataset?.workspaceId)
        .map(sec => sec.dataset.workspaceId);
      expect(wsIds, `${tc.label} 工作区列表`).toEqual(tc.expectWorkspaces);
      const ids = dom.els.sidebarNav.children
        .flatMap(sec => sec.children.filter(c => c.tagName === "A"))
        .map(a => a.dataset.sidebarRouteId);
      for (const shownId of tc.expectShown) {
        expect(ids, `${tc.label} 应显示 ${shownId}`).toContain(shownId);
      }
      for (const hiddenId of tc.expectHidden) {
        expect(ids, `${tc.label} 应隐藏 ${hiddenId}`).not.toContain(hiddenId);
      }
      expect(dom.els.singleStage.hidden, `${tc.label} single-live-stage 控显`).toBe(tc.expectStageLinksHidden);
      expect(dom.els.singleSubRow.hidden, `${tc.label} singleSubRow 控显`).toBe(tc.expectStageLinksHidden);
      expect(dom.els.injuryStage.hidden, `${tc.label} injury-live-stage 控显`).toBe(tc.expectStageLinksHidden);
      expect(dom.els.injurySubRow.hidden, `${tc.label} injurySubRow 控显`).toBe(tc.expectStageLinksHidden);
      expect(dom.els.v4Stage.hidden, `${tc.label} v4-live-stage 控显`).toBe(tc.expectStageLinksHidden);
      // R2-P3-2：齿轮浮层底部三服状态拆为带 white-space: nowrap 的原子服务芯片，防孤字折行
      const svcChips = dom.els.settingsMenu.children
        .find(n => n.className === "nav-settings-summary")
        ?.children.find(n => n.className === "nav-settings-svcs")
        ?.children ?? [];
      expect(svcChips.map(c => c.dataset?.servicePort)).toEqual(["8790", "8791", "8792"]);
      expect(svcChips.map(c => c.textContent)).toEqual(["8790 在线", "8791 在线", "8792 在线"]);
      shell.destroy();
    }
    expect(read("web/core/nav-shell.css")).toMatch(/\.nav-settings-svc\s*\{[^}]*white-space:\s*nowrap;/);

    // 离线模式必须保留全量工作区入口（含 7 项工作区 + 4 项全局）与 3 个投屏子链接（「需联网登录」提示），且 0 次网络请求
    const offDom = createFakeDom({ desktop: true, offlineBundle: true });
    const fetchSpy = vi.fn();
    const offShell = initNavShell({
      win: offDom.win,
      doc: offDom.doc,
      storage: offDom.storage,
      fetchImpl: fetchSpy,
      locationLike: { protocol: "file:", pathname: "/offline/ClaimAgent-总导航.html", offlineBundle: true },
    });
    await offShell.ready;
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(offDom.els.userName.textContent).toBe("本地离线预览");
    expect(offDom.els.singleStage.hidden).toBe(false);
    expect(offDom.els.singleStage.textContent).toContain("需联网登录");
    expect(offDom.els.injuryStage.hidden).toBe(false);
    expect(offDom.els.injuryStage.textContent).toContain("需联网登录");
    expect(offDom.els.v4Stage.hidden).toBe(false);
    expect(offDom.els.v4Stage.textContent).toContain("需联网登录");
    const offIds = offDom.els.sidebarNav.children
      .flatMap(sec => sec.children.filter(c => c.tagName === "A"))
      .map(a => a.dataset.sidebarRouteId);
    expect(offIds).toContain("manager-workspace");
    expect(offIds).toContain("single-v3");
    expect(offIds).toContain("single-live-stage");
    expect(offIds).toContain("injury-v3");
    expect(offIds).toContain("injury-live-stage");
    expect(offIds).toContain("chat-v3");
    expect(offIds).toContain("v4-live-stage");
    expect(offIds).toContain("v5-show");
    offShell.destroy();
  });
});
