// 终极收口 · 顶部悬浮总控轨、离线单文件兜底与 30 秒导览互动模块契约单测（纯合成数据）
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import {
  THEME_STORAGE_KEY,
  fetchSharedCapabilities,
  inferUltimateView,
  mountUltimateRail,
  normalizeCapabilitiesCacheKey,
  readSavedTheme,
  resolveCapabilitiesUrl,
  resolveRailTargets,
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
    className: "",
    type: "",
    href: "",
    textContent: "",
    hidden: false,
    dataset: {},
    children: [],
    parentNode: null,
    classList: makeClassList(),
    setAttribute(k, v) {
      attrs.set(k, String(v));
      if (k === "href") this.href = String(v);
    },
    getAttribute(k) {
      if (k === "href") return this.href || null;
      return attrs.has(k) ? attrs.get(k) : null;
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
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    click() {
      for (const fn of listeners.get("click") ?? []) fn({ type: "click", target: this });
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
    if (s.startsWith(".")) return node.className.split(/\s+/).includes(s.slice(1)) || node.classList.contains(s.slice(1));
    if (s === "[data-director-trigger]") return "directorTrigger" in node.dataset;
    if (s === "dialog.director-console") return node.tagName === "DIALOG" && node.className.includes("director-console");
    if (s === "[data-rail-theme-toggle]") return "railThemeToggle" in node.dataset;
    if (s === "[data-rail-director-btn]") return "railDirectorBtn" in node.dataset;
    if (s === '[data-rail-view="stage"]') return node.dataset?.railView === "stage";
    if (s === '[data-rail-view="manager"]') return node.dataset?.railView === "manager";
    return node.tagName.toLowerCase() === s.toLowerCase();
  });
}

function createFakeEnv({ pathname = "/demos/claimagent/chat/v4-live-stage.html", protocol = "https:", dataset = {}, storageMap = null, hasDirector = false, offlineBundle = false } = {}) {
  const dispatched = [];
  const assigned = [];
  const doc = {
    documentElement: {
      classList: makeClassList(),
      dataset: offlineBundle ? { offlineBundle: "true" } : {},
    },
    body: null,
    createElement(tag) {
      return makeFakeElement(tag, doc);
    },
    querySelector(sel) {
      return this.body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return this.body.querySelectorAll(sel);
    },
    dispatchEvent(ev) {
      dispatched.push(ev);
    },
  };
  doc.body = makeFakeElement("body", doc);
  doc.body.dataset = { ...dataset };
  if (hasDirector) {
    const dir = makeFakeElement("button", doc);
    dir.dataset.directorTrigger = "";
    doc.body.append(dir);
  }
  class FakeKeyEvent {
    constructor(type, init) {
      this.type = type;
      Object.assign(this, init);
    }
  }
  const win = {
    location: {
      pathname,
      protocol,
      assign(url) {
        assigned.push(url);
      },
    },
    KeyboardEvent: FakeKeyEvent,
    MutationObserver: null,
  };
  const storage = storageMap
    ? {
        getItem: k => storageMap.get(k) ?? null,
        setItem: (k, v) => storageMap.set(k, String(v)),
      }
    : {
        getItem: () => { throw new Error("storage blocked"); },
        setItem: () => { throw new Error("storage blocked"); },
      };
  return { doc, win, storage, dispatched, assigned };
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

describe("ultimate-rail · 路径解析、暗场持久化、幂等挂载与零 CSP 违规", () => {
  it("inferUltimateView 优先读取 data-ultimate-view 并支持路径推断", () => {
    expect(inferUltimateView("/demos/chat/index.html", "stage")).toBe("stage");
    expect(inferUltimateView("/demos/chat/v4-live-stage.html")).toBe("stage");
    expect(inferUltimateView("/demos/chat/manager-workspace.html")).toBe("manager");
    expect(inferUltimateView("/demos/claimagent/status/lifecycle.html")).toBe("guide");
    expect(inferUltimateView("/demos/chat/")).toBe("hub");
  });

  it("resolveRailTargets 精确覆盖双挂载、status 子目录与 file:// 离线零外联", () => {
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

  it("mountUltimateRail 幂等挂载、恢复并持久化暗场、支持 Storage 抛错回退", () => {
    const store = new Map([[THEME_STORAGE_KEY, "dark"]]);
    const env = createFakeEnv({ dataset: { ultimateView: "stage" }, storageMap: store, hasDirector: true });
    const first = mountUltimateRail({ document: env.doc, window: env.win, storage: env.storage });
    const second = mountUltimateRail({ document: env.doc, window: env.win, storage: env.storage });
    expect(first).toBe(second);
    expect(env.doc.body.classList.contains("has-ultimate-rail")).toBe(true);
    expect(env.doc.documentElement.classList.contains("theme-dark")).toBe(true);
    expect(env.doc.body.classList.contains("theme-dark")).toBe(true);

    const themeBtn = first.querySelector("[data-rail-theme-toggle]");
    expect(themeBtn.getAttribute("aria-pressed")).toBe("true");
    themeBtn.click();
    expect(env.doc.documentElement.classList.contains("theme-dark")).toBe(false);
    expect(env.doc.body.classList.contains("theme-dark")).toBe(false);
    expect(store.get(THEME_STORAGE_KEY)).toBe("light");

    const directorBtn = first.querySelector("[data-rail-director-btn]");
    directorBtn.click();
    expect(env.dispatched).toHaveLength(1);
    expect(env.dispatched[0]).toMatchObject({ type: "keydown", key: "k", metaKey: true, ctrlKey: true, bubbles: true });

    // 无导演台页面点击 ⌘K 应跳转至三端同屏
    const hubEnv = createFakeEnv({ pathname: "/demos/chat/index.html", dataset: { ultimateView: "hub" }, storageMap: null, hasDirector: false });
    const hubRail = mountUltimateRail({ document: hubEnv.doc, window: hubEnv.win, storage: hubEnv.storage });
    hubRail.querySelector("[data-rail-director-btn]").click();
    expect(hubEnv.assigned).toEqual(["v4-live-stage.html"]);
    expect(readSavedTheme(hubEnv.storage)).toBe(null);
    expect(saveTheme("dark", hubEnv.storage)).toBe(false);

    // 离线 file:// 自动隐藏联网入口与导演台按钮，且严格 0 次 fetch
    let offlineFetchCalls = 0;
    const offlineEnv = createFakeEnv({ pathname: "/tmp/lifecycle.html", protocol: "file:", dataset: { ultimateView: "guide" }, storageMap: new Map() });
    const offlineRail = mountUltimateRail({
      document: offlineEnv.doc,
      window: offlineEnv.win,
      storage: offlineEnv.storage,
      fetch: () => { offlineFetchCalls += 1; return Promise.reject(new Error("offline")); },
    });
    const links = offlineRail.querySelectorAll("a");
    expect(links.map(a => a.href)).toEqual(["#overview"]);
    expect(offlineRail.querySelector("[data-rail-director-btn]")).toBe(null);
    expect(offlineFetchCalls).toBe(0);
  });

  it("按 capabilities.liveStage 控显无权席位「三端同屏」与跳转型导演台，且 8791/8792 管理总控仍稳定指回 8790", async () => {
    expect(resolveCapabilitiesUrl("/demos/chat-v4-injury/index.html")).toBe("api/v3/quality?view=capabilities");
    expect(resolveCapabilitiesUrl("/demos/claimagent/status/lifecycle.html")).toBe("../chat/api/v3/quality?view=capabilities");

    const seenUrls = [];
    const advisorEnv = createFakeEnv({
      pathname: "/demos/chat-v4-injury/",
      dataset: { ultimateView: "hub" },
      storageMap: new Map(),
      hasDirector: false,
    });
    const rail = mountUltimateRail({
      document: advisorEnv.doc,
      window: advisorEnv.win,
      storage: advisorEnv.storage,
      fetch: async url => {
        seenUrls.push(url);
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: true, singleCasePackId: "11" },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    await new Promise(r => setTimeout(r, 10));
    expect(seenUrls).toEqual(["api/v3/quality?view=capabilities"]);
    expect(rail.querySelector('[data-rail-view="stage"]').hidden).toBe(true);
    expect(rail.querySelector("[data-rail-director-btn]").hidden).toBe(true);
    expect(rail.querySelector('[data-rail-view="manager"]').href).toBe("../claimagent/chat/manager-workspace.html");

    // 管理工作台自带本地导演台：liveStage===false 时隐藏「三端同屏」，但保留顶轨 ⌘K 导演台按钮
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
      fetch: async () => new Response(JSON.stringify({
        ok: true,
        authenticated: true,
        capabilities: { manager: true, observer: false, liveStage: false, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
      }), { status: 200, headers: { "content-type": "application/json" } }),
    });
    await new Promise(r => setTimeout(r, 10));
    expect(mgrRail.querySelector('[data-rail-view="stage"]').hidden).toBe(true);
    expect(mgrRail.querySelector("[data-rail-director-btn]").hidden).toBe(false);
  });

  it("home.js 与 ultimate-rail.js 同屏共享全局 capabilities Promise：首屏仅发 1 次请求、失败不锁死重试、400/404 旧后端降级不变", async () => {
    const homeSrc = read("web/chat/home.js");
    expect(
      normalizeCapabilitiesCacheKey("api/v3/quality?view=capabilities", { href: "https://claimagent.local/demos/chat/index.html" }),
    ).toBe(
      normalizeCapabilitiesCacheKey("api/v3/quality?view=capabilities", { protocol: "https:", pathname: "/demos/chat/" }),
    );

    const runCoMountedHub = async ({ capHandler, extraHandler }) => {
      const env = createFakeEnv({
        pathname: "/demos/chat/index.html",
        dataset: { ultimateView: "hub" },
        storageMap: new Map(),
        hasDirector: false,
      });
      const statusPill = makeFakeElement("div", env.doc);
      statusPill.id = "hub-status";
      statusPill.textContent = "正在探测场次与权限…";
      const banner = makeFakeElement("section", env.doc);
      banner.id = "role-banner";
      banner.hidden = true;
      const bannerTitle = makeFakeElement("strong", env.doc);
      bannerTitle.id = "role-banner-title";
      const bannerDesc = makeFakeElement("span", env.doc);
      bannerDesc.id = "role-banner-desc";
      const bannerCta = makeFakeElement("a", env.doc);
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
      env.doc.addEventListener = () => {};

      let capCalls = 0;
      const allCalls = [];
      const sharedFetch = async (url, init) => {
        allCalls.push(url);
        if (String(url).includes("view=capabilities")) {
          capCalls += 1;
          return capHandler(capCalls, url, init);
        }
        if (url === "api/health") {
          return new Response(JSON.stringify({
            ok: true,
            service: "claimagent",
            planEnabled: false,
            seriesMediaAvailable: false,
            mirrorEnabled: true,
            managerEnabled: true,
          }), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (String(url).includes("claimagent-v4-single/api/health") || String(url).includes("claimagent-v4-injury/api/health")) {
          return new Response(JSON.stringify({ ok: false }), { status: 503, headers: { "content-type": "application/json" } });
        }
        if (extraHandler) return extraHandler(url, init);
        return new Response(JSON.stringify({ rooms: [{ roomId: "RM-SYN-02", packId: "02", role: "customer" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };

      const sandbox = Object.assign(env.win, {
        URL,
        URLSearchParams,
        Promise,
        Object,
        fetch: sharedFetch,
        document: env.doc,
        location: {
          href: "https://claimagent.local/demos/chat/index.html",
          pathname: "/demos/chat/index.html",
          protocol: "https:",
          replace: () => {},
        },
        addEventListener: () => {},
      });
      sandbox.window = sandbox;
      sandbox.globalThis = sandbox;
      env.win.location = sandbox.location;

      const rail = mountUltimateRail({
        document: env.doc,
        window: sandbox,
        storage: env.storage,
        fetch: sharedFetch,
      });
      vm.runInNewContext(homeSrc, sandbox);
      await new Promise(r => setTimeout(r, 25));
      return { rail, sandbox, statusPill, banner, bannerTitle, capCalls: () => capCalls, allCalls };
    };

    // 1. 正常 200：ultimate-rail 与 home.js 并发启动仅发 1 次 view=capabilities 请求，双模块同时生效
    const okRun = await runCoMountedHub({
      capHandler: async () => {
        await new Promise(r => setTimeout(r, 5));
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: false, singleCasePackId: null },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    expect(okRun.capCalls()).toBe(1);
    expect(okRun.rail.querySelector('[data-rail-view="stage"]').hidden).toBe(true);
    expect(okRun.banner.hidden).toBe(false);
    expect(okRun.bannerTitle.textContent).toBe("已识别为客户 / 专属理赔管家办理席");

    // 2. 失败不永久缓存：首轮 503 与网络抛错均自动驱逐失败 Promise，后续重试可恢复 200
    let mode = "503";
    const retryRun = await runCoMountedHub({
      capHandler: async () => {
        await new Promise(r => setTimeout(r, 5));
        if (mode === "503") {
          return new Response(JSON.stringify({ error: "unavailable" }), {
            status: 503,
            headers: { "content-type": "application/json" },
          });
        }
        if (mode === "throw") {
          throw new Error("network transient error");
        }
        return new Response(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: true, observer: true, liveStage: true, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
        }), { status: 200, headers: { "content-type": "application/json" } });
      },
    });
    expect(retryRun.capCalls()).toBe(1);
    expect(Object.keys(retryRun.sandbox.__CLAIMAGENT_CAPABILITIES_PROMISES__ ?? {})).toHaveLength(0);

    mode = "throw";
    const netErrRes = await fetchSharedCapabilities("api/v3/quality?view=capabilities", {
      win: retryRun.sandbox,
      fetchFn: retryRun.sandbox.fetch,
    });
    expect(netErrRes).toEqual({ ok: false, status: 0, data: null });
    expect(retryRun.capCalls()).toBe(2);
    expect(Object.keys(retryRun.sandbox.__CLAIMAGENT_CAPABILITIES_PROMISES__ ?? {})).toHaveLength(0);

    mode = "200";
    const recoveredRes = await fetchSharedCapabilities("api/v3/quality?view=capabilities", {
      win: retryRun.sandbox,
      fetchFn: retryRun.sandbox.fetch,
    });
    expect(recoveredRes.ok).toBe(true);
    expect(recoveredRes.data?.capabilities?.manager).toBe(true);
    expect(retryRun.capCalls()).toBe(3);
    expect(Object.keys(retryRun.sandbox.__CLAIMAGENT_CAPABILITIES_PROMISES__ ?? {})).toHaveLength(1);

    // 3. 旧后端 400/404：双模块并发仍合并为 1 次探测且不锁死缓存，home.js 平滑降级至 view=scope / view=manager
    const legacyRun = await runCoMountedHub({
      capHandler: async () => {
        await new Promise(r => setTimeout(r, 5));
        return new Response(JSON.stringify({ error: "无效的质量视图参数" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      },
      extraHandler: async url => {
        if (url === "api/v3/quality?view=scope") {
          return new Response(JSON.stringify({ packs: ["02"] }), { status: 200, headers: { "content-type": "application/json" } });
        }
        if (url === "api/v3/quality?view=manager") {
          return new Response(JSON.stringify({ asOf: 1, cases: [] }), { status: 200, headers: { "content-type": "application/json" } });
        }
        return new Response("{}", { status: 403, headers: { "content-type": "application/json" } });
      },
    });
    expect(legacyRun.capCalls()).toBe(1);
    expect(Object.keys(legacyRun.sandbox.__CLAIMAGENT_CAPABILITIES_PROMISES__ ?? {})).toHaveLength(0);
    expect(legacyRun.allCalls).toContain("api/v3/quality?view=scope");
    expect(legacyRun.allCalls).toContain("api/v3/quality?view=manager");
    expect(legacyRun.bannerTitle.textContent).toBe("已识别为管理 / 只读观察席");
  });

  it("轨道模块仅只读探测 capabilities、零内联 style/.style 违规且符合 CSS 几何契约", () => {
    const railJs = read("web/core/ultimate-rail.js");
    const railCss = read("web/core/ultimate-rail.css");
    expect(railJs).not.toMatch(/method\s*:\s*["'](?:POST|PUT|DELETE|PATCH)["']/i);
    expect(railJs).not.toContain("view=scope");
    expect(railJs).not.toContain("view=manager");
    expect(railJs).not.toMatch(/\.style\./);
    expect(railJs).not.toContain('style="');
    expect(railCss).not.toContain("@view-transition");
    expect(railCss).toContain("transition:");
    expect(railCss).toContain("top: 3px;");
    expect(railCss).toContain("height: 24px;");
    expect(railCss).toContain("padding-top: 34px;");
    expect(railCss).toContain("@media (max-width: 480px)");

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

  it("renderScreenOverview 不再无条件回退到死链 lifecycle.html#screen=overview", () => {
    const html = read("web/status/index.html");
    expect(html).not.toContain('guideLink.href || "lifecycle.html#screen=overview"');
    expect(html).toContain("resolved.suiteMissing");
    expect(html).toContain("function applyOfflineLinks()");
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

    // 清除业务界面英文内部码与旧硬编码测试数
    expect(html).not.toContain("OB_NO_PROMISE_PAYOUT");
    expect(html).not.toContain("R8_IMAGE_SOURCE");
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
