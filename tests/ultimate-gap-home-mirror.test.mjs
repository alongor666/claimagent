// 全部测试数据均为合成演练数据，不含真实客户、保单、车辆或机构信息。
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

function createClassList() {
  const set = new Set();
  return {
    add: (...names) => names.forEach(n => n && set.add(n)),
    remove: (...names) => names.forEach(n => set.delete(n)),
    contains: name => set.has(name),
    toggle: (name, force) => (force === undefined ? (set.has(name) ? (set.delete(name), false) : (set.add(name), true)) : (force ? set.add(name) : set.delete(name), Boolean(force))),
    toArray: () => [...set],
  };
}

function createFakeNode(tagName, attrs = {}) {
  const node = {
    tagName: String(tagName || "div").toUpperCase(),
    className: attrs.className ?? "",
    id: attrs.id ?? "",
    href: attrs.href ?? "",
    hidden: Boolean(attrs.hidden),
    disabled: false,
    tabIndex: 0,
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    dateTime: "",
    type: "",
    value: "",
    alt: "",
    src: "",
    open: false,
    dataset: { ...(attrs.dataset ?? {}) },
    attributes: new Map(Object.entries(attrs.attributes ?? {})),
    classList: createClassList(),
    children: [],
    parentNode: null,
    get ownerDocument() { return globalThis.document; },
    _text: attrs.textContent ?? "",
    listeners: new Map(),
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map(c => c.textContent).join("");
    },
    set textContent(val) {
      this._text = String(val ?? "");
      this.children = [];
    },
    get firstElementChild() {
      return this.children[0] ?? null;
    },
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? (this.parentNode.children[idx + 1] ?? null) : null;
    },
    hasChildNodes() {
      return this.children.length > 0 || this._text.length > 0;
    },
    append(...items) {
      for (const item of items) {
        if (!item) continue;
        if (typeof item === "string") {
          this._text += item;
        } else {
          item.parentNode = this;
          this.children.push(item);
        }
      }
    },
    appendChild(child) {
      this.append(child);
      return child;
    },
    before(...items) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx < 0) return;
      const nodes = items.filter(Boolean);
      for (const n of nodes) n.parentNode = this.parentNode;
      this.parentNode.children.splice(idx, 0, ...nodes);
    },
    insertBefore(child, ref) {
      child.parentNode = this;
      const existingIdx = this.children.indexOf(child);
      if (existingIdx >= 0) this.children.splice(existingIdx, 1);
      const refIdx = ref ? this.children.indexOf(ref) : -1;
      if (refIdx < 0) this.children.push(child);
      else this.children.splice(refIdx, 0, child);
      return child;
    },
    replaceChildren(...items) {
      this.children = [];
      this._text = "";
      this.append(...items);
    },
    replaceWith(next) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) {
        next.parentNode = this.parentNode;
        this.parentNode.children[idx] = next;
      }
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (name === "href") this.href = String(value);
      if (name === "id") this.id = String(value);
    },
    hasAttribute(name) {
      return this.attributes.has(name);
    },
    getAttribute(name) {
      if (name === "href") return this.href || null;
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    },
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "href") this.href = "";
    },
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      this.listeners.get(type)?.delete(fn);
    },
    contains(target) {
      if (target === this) return true;
      return this.children.some(c => c.contains?.(target));
    },
    focus() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    querySelectorAll(selector) {
      const out = [];
      const visit = cur => {
        for (const child of cur.children) {
          if (matchesSimpleSelector(child, selector)) out.push(child);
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
  return node;
}

function matchesSimpleSelector(node, selector) {
  if (!node || !selector) return false;
  if (selector.startsWith("#")) return node.id === selector.slice(1);
  if (selector.startsWith(".")) {
    const cls = selector.slice(1);
    return node.className.split(/\s+/).includes(cls) || node.classList.contains(cls);
  }
  const dataAttr = /^([a-z0-9-]+)?\[data-([a-z0-9-]+)(?:="([^"]*)")?\]$/i.exec(selector);
  if (dataAttr) {
    if (dataAttr[1] && node.tagName.toLowerCase() !== dataAttr[1].toLowerCase()) return false;
    const key = dataAttr[2].replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    if (!(key in node.dataset)) return false;
    return dataAttr[3] === undefined ? true : node.dataset[key] === dataAttr[3];
  }
  return node.tagName.toLowerCase() === selector.toLowerCase();
}

function walkNodes(root, predicate, acc = []) {
  if (!root) return acc;
  if (predicate(root)) acc.push(root);
  for (const child of root.children ?? []) walkNodes(child, predicate, acc);
  return acc;
}

function makeJsonResponse(status, body = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: name => (name.toLowerCase() === "content-type" ? "application/json; charset=utf-8" : null) },
    json: async () => body,
  };
}

async function runHomeJs({ href = "https://demo.invalid/demos/claimagent/chat/index.html", routes = {}, failSingleHealth = false }) {
  const source = readFileSync("web/chat/home.js", "utf-8");
  const urlObj = new URL(href);
  const statusPill = createFakeNode("div", { id: "hub-status" });
  const banner = createFakeNode("section", { id: "role-banner", hidden: true });
  const bannerTitle = createFakeNode("strong", { id: "role-banner-title" });
  const bannerDesc = createFakeNode("span", { id: "role-banner-desc" });
  const bannerCta = createFakeNode("a", { id: "role-banner-cta", href: "v3.html" });
  const seatCard = createFakeNode("article", { dataset: { roleCard: "seat" } });
  const managerCard = createFakeNode("article", { dataset: { roleCard: "manager" } });
  const mirrorCard = createFakeNode("article", { dataset: { roleCard: "mirror" } });
  const simCard = createFakeNode("a", { id: "simulation" });
  const simLabel = createFakeNode("b");
  simCard.append(simLabel);

  const singleDeskLink = createFakeNode("a", { hidden: true, dataset: { singlePath: "v3.html" } });
  const singleStageLink = createFakeNode("a", { hidden: true, dataset: { singlePath: "v4-live-stage.html?pack=02", liveStageLink: "" } });
  const singleOffline = createFakeNode("span", { hidden: false, dataset: { singleOffline: "" } });
  const singleBadge = createFakeNode("span", { dataset: { singleOnlineBadge: "" } });
  const injuryDeskLink = createFakeNode("a", { hidden: true, dataset: { injuryPath: "v3.html" } });
  const injuryStageLink = createFakeNode("a", { hidden: true, dataset: { injuryPath: "v4-live-stage.html?pack=11", liveStageLink: "" } });
  const injuryOffline = createFakeNode("span", { hidden: false, dataset: { injuryOffline: "" } });
  const injuryBadge = createFakeNode("span", { dataset: { injuryOnlineBadge: "" } });
  const singleStrip = createFakeNode("section", { dataset: { isolatedStrip: "single" } });
  const injuryStrip = createFakeNode("section", { dataset: { isolatedStrip: "injury" } });
  const seatKicker = createFakeNode("small", { dataset: { seatCardKicker: "" } });
  const seatTitle = createFakeNode("h2", { dataset: { seatCardTitle: "" } });
  const seatMainLink = createFakeNode("a", { href: "v3.html", dataset: { seatCardMainLink: "" } });
  const mainSeatSubLink = createFakeNode("a", { hidden: true, dataset: { mainSeatLink: "" } });
  const managerBoardLink = createFakeNode("a", { href: "manager.html", dataset: { managerHubLink: "manager.html" } });
  const managerWorkspaceLink = createFakeNode("a", { href: "manager-workspace.html", dataset: { managerHubLink: "manager-workspace.html" } });
  const heroMirrorLink = createFakeNode("a", { href: "v4-live-stage.html", dataset: { liveStageLink: "" } });
  const liveStageUnavailable = createFakeNode("span", { hidden: true, dataset: { liveStageUnavailable: "" } });
  const v5HeroLink = createFakeNode("a", { hidden: true, href: "v5-show.html", dataset: { v5Link: "" } });
  const v5CardLink = createFakeNode("a", { hidden: true, href: "v5-show.html", dataset: { v5Link: "" } });
  const v5Unavailable = createFakeNode("span", { hidden: false, dataset: { v5Unavailable: "" } });
  const claimagentNavLink = createFakeNode("a", { href: "../nav/", dataset: { claimagentPath: "nav/" } });

  const allNodes = [
    singleDeskLink,
    singleStageLink,
    singleOffline,
    singleBadge,
    injuryDeskLink,
    injuryStageLink,
    injuryOffline,
    injuryBadge,
    managerBoardLink,
    managerWorkspaceLink,
    heroMirrorLink,
    liveStageUnavailable,
    v5HeroLink,
    v5CardLink,
    v5Unavailable,
    claimagentNavLink,
  ];

  const elementsBySelector = {
    "#simulation": simCard,
    "#hub-status": statusPill,
    "#role-banner": banner,
    "#role-banner-title": bannerTitle,
    "#role-banner-desc": bannerDesc,
    "#role-banner-cta": bannerCta,
    '[data-role-card="seat"]': seatCard,
    '[data-role-card="manager"]': managerCard,
    '[data-role-card="mirror"]': mirrorCard,
    '[data-isolated-strip="single"]': singleStrip,
    '[data-isolated-strip="injury"]': injuryStrip,
    "[data-seat-card-kicker]": seatKicker,
    "[data-seat-card-title]": seatTitle,
    "[data-seat-card-main-link]": seatMainLink,
    "[data-main-seat-link]": mainSeatSubLink,
  };

  const fetched = [];
  const fetchMock = async (reqUrl, init = {}) => {
    fetched.push({ url: String(reqUrl), method: init.method || "GET" });
    if (failSingleHealth && String(reqUrl).includes("claimagent-v4-single/api/health")) {
      throw new Error("network unreachable");
    }
    if (String(reqUrl) in routes) {
      const cfg = routes[String(reqUrl)];
      return typeof cfg === "function" ? cfg(reqUrl, init) : makeJsonResponse(cfg.status, cfg.body ?? {});
    }
    return makeJsonResponse(404, {});
  };

  const sandbox = {
    URL,
    URLSearchParams,
    Promise,
    location: {
      href: urlObj.href,
      pathname: urlObj.pathname,
      search: urlObj.search,
      hash: urlObj.hash,
      replace: () => {},
    },
    document: {
      querySelector: sel => elementsBySelector[sel] ?? null,
      querySelectorAll: sel => allNodes.filter(n => matchesSimpleSelector(n, sel)),
    },
    fetch: fetchMock,
  };

  vm.runInNewContext(source, sandbox);
  await new Promise(resolve => setTimeout(resolve, 20));
  return {
    fetched,
    statusPill,
    banner,
    bannerTitle,
    bannerDesc,
    bannerCta,
    seatCard,
    managerCard,
    mirrorCard,
    singleDeskLink,
    singleStageLink,
    singleOffline,
    singleBadge,
    injuryDeskLink,
    injuryStageLink,
    injuryOffline,
    injuryBadge,
    singleStrip,
    injuryStrip,
    seatKicker,
    seatTitle,
    seatMainLink,
    mainSeatSubLink,
    managerBoardLink,
    managerWorkspaceLink,
    heroMirrorLink,
    liveStageUnavailable,
    v5HeroLink,
    v5CardLink,
    v5Unavailable,
    claimagentNavLink,
    simCard,
    simLabel,
  };
}

describe("W1 · 首页角色预探测 P0 修复与单案服健康探测路径", () => {
  it("零噪化能力聚合：view=capabilities + seriesMediaAvailable=false 全角色零 403/404 盲探且单案超管识别为观察/投屏席", async () => {
    const adjuster = await runHomeJs({
      routes: {
        "api/health": {
          status: 200,
          body: { ok: true, planEnabled: false, seriesMediaAvailable: false, singleCaseRehearsal: false, singleCasePackId: null },
        },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=capabilities": {
          status: 200,
          body: {
            ok: true,
            authenticated: true,
            capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: false, singleCasePackId: null },
          },
        },
        "api/v3/rooms": { status: 200, body: { rooms: [{ roomId: "syn-room-01", role: "adjuster", packId: "02" }] } },
      },
    });
    const adjusterUrls = adjuster.fetched.map(x => x.url);
    expect(adjusterUrls).toContain("api/v3/quality?view=capabilities");
    expect(adjusterUrls).toContain("api/v3/rooms");
    expect(adjusterUrls).not.toContain("api/v3/quality?view=scope");
    expect(adjusterUrls).not.toContain("api/v3/quality?view=manager");
    expect(adjuster.fetched.some(x => x.method === "HEAD")).toBe(false);
    expect(adjuster.simLabel.textContent).toBe("本环境未安装短片");
    expect(adjuster.statusPill.textContent).toContain("办理席");
    expect(adjuster.bannerCta.href).toBe("v3.html");
    expect(adjuster.v5HeroLink.hidden).toBe(true);
    // 无投屏权限的办理席不得看到会导致 403 的超管投屏入口
    expect(adjuster.heroMirrorLink.hidden).toBe(true);
    expect(adjuster.singleStageLink.hidden).toBe(true);
    expect(adjuster.liveStageUnavailable.hidden).toBe(false);

    const injuryAdmin = await runHomeJs({
      href: "https://demo.invalid/demos/claimagent-v4-injury/chat/index.html",
      routes: {
        "api/health": {
          status: 200,
          body: {
            ok: true,
            planEnabled: false,
            seriesMediaAvailable: false,
            singleCaseRehearsal: true,
            singleCasePackId: "11",
            managerEnabled: false,
            mirrorEnabled: false,
            liveStageEnabled: true,
          },
        },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
        "../../claimagent-v4-injury/api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=capabilities": {
          status: 200,
          body: {
            ok: true,
            authenticated: true,
            capabilities: { manager: false, observer: false, liveStage: true, seat: false, singleCaseRehearsal: true, singleCasePackId: "11" },
          },
        },
      },
    });
    const injuryUrls = injuryAdmin.fetched.map(x => x.url);
    expect(injuryUrls).not.toContain("api/v3/quality?view=scope");
    expect(injuryUrls).not.toContain("api/v3/quality?view=manager");
    expect(injuryUrls).not.toContain("api/v3/rooms");
    expect(injuryAdmin.fetched.some(x => x.method === "HEAD")).toBe(false);
    expect(injuryAdmin.statusPill.textContent).toContain("单案观察/投屏席");
    expect(injuryAdmin.banner.hidden).toBe(false);
    expect(injuryAdmin.bannerCta.href).toBe("v4-live-stage.html?pack=11");
    expect(injuryAdmin.mirrorCard.classList.contains("is-recommended")).toBe(true);
    expect(injuryAdmin.v5HeroLink.hidden).toBe(true);
    expect(injuryAdmin.v5Unavailable.hidden).toBe(false);
    // 8792 动态适配人伤 18 步文案、置顶 8792 专服条幅并将管理链接改指 8790
    expect(injuryAdmin.injuryStrip.classList.contains("is-current-instance")).toBe(true);
    expect(injuryAdmin.seatTitle.textContent).toContain("11 组双方涉人伤 18 步");
    expect(injuryAdmin.injuryDeskLink.getAttribute("href")).toBe("v3.html");
    expect(injuryAdmin.injuryStageLink.getAttribute("href")).toBe("v4-live-stage.html?pack=11");
    expect(injuryAdmin.managerBoardLink.getAttribute("href")).toBe("../../claimagent/chat/manager.html");
    expect(injuryAdmin.managerWorkspaceLink.getAttribute("href")).toBe("../../claimagent/chat/manager-workspace.html");
    expect(injuryAdmin.mainSeatSubLink.getAttribute("href")).toBe("../../claimagent/chat/v3.html");

    // 8790 首页探活 8792 在线后展示 8792 涉人伤直达入口；无投屏权限角色不展示投屏子链接
    const hub8790Admin = await runHomeJs({
      href: "https://demo.invalid/demos/chat/index.html",
      routes: {
        "api/health": { status: 200, body: { ok: true, planEnabled: false, seriesMediaAvailable: true, managerEnabled: true } },
        "../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
        "../claimagent-v4-injury/api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=capabilities": {
          status: 200,
          body: {
            ok: true,
            authenticated: true,
            capabilities: { manager: true, observer: true, liveStage: true, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
          },
        },
      },
    });
    expect(hub8790Admin.injuryDeskLink.hidden).toBe(false);
    expect(hub8790Admin.injuryDeskLink.getAttribute("href")).toBe("../chat-v4-injury/v3.html");
    expect(hub8790Admin.injuryStageLink.hidden).toBe(false);
    expect(hub8790Admin.injuryStageLink.getAttribute("href")).toBe("../chat-v4-injury/v4-live-stage.html?pack=11");
    expect(hub8790Admin.injuryOffline.hidden).toBe(true);
    expect(hub8790Admin.heroMirrorLink.hidden).toBe(false);

    const unassigned = await runHomeJs({
      routes: {
        "api/health": { status: 200, body: { ok: true, planEnabled: false, seriesMediaAvailable: true } },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
        "api/v3/quality?view=capabilities": {
          status: 200,
          body: {
            ok: true,
            authenticated: true,
            capabilities: { manager: false, observer: false, liveStage: false, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
          },
        },
      },
    });
    expect(unassigned.fetched.map(x => x.url)).not.toContain("api/v3/rooms");
    expect(unassigned.fetched.some(x => x.method === "HEAD")).toBe(false);
    expect(unassigned.simCard.getAttribute("href")).toBe("series.local.html");
    expect(unassigned.simLabel.textContent).toBe("连播与选段");
    expect(unassigned.banner.hidden).toBe(true);
  });

  it("理赔管家（rooms=200, quality?view=manager=403, scope=403, 无参 quality=200）识别为办理席且不引流至 manager-workspace.html", async () => {
    const res = await runHomeJs({
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "../../claimagent-v4-single/api/health": { status: 404 },
        "api/v3/rooms": { status: 200, body: { rooms: [{ roomId: "syn-room-01", role: "adjuster" }] } },
        "api/v3/quality?view=scope": { status: 403 },
        "api/v3/quality?view=manager": { status: 403 },
        // 模拟真实后端：无参 api/v3/quality 对理赔管家返回 200
        "api/v3/quality": { status: 200, body: { cases: [] } },
      },
    });

    const urls = res.fetched.map(item => item.url);
    expect(urls).toContain("api/v3/quality?view=manager");
    expect(urls).not.toContain("api/v3/quality");
    expect(res.statusPill.textContent).toContain("办理席");
    expect(res.statusPill.textContent).not.toContain("管理");
    expect(res.banner.hidden).toBe(false);
    expect(res.bannerTitle.textContent).toContain("办理席");
    expect(res.bannerCta.href).toBe("v3.html");
    expect(res.bannerCta.href).not.toBe("manager-workspace.html");
    expect(res.seatCard.classList.contains("is-recommended")).toBe(true);
    expect(res.managerCard.classList.contains("is-recommended")).toBe(false);
  });

  it("纯管理席（rooms=403, quality?view=manager=200, scope=403）准确识别为管理席", async () => {
    const res = await runHomeJs({
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "api/v3/rooms": { status: 403 },
        "api/v3/quality?view=scope": { status: 403 },
        "api/v3/quality?view=manager": { status: 200, body: { cases: [] } },
        "api/v3/quality": { status: 403 },
      },
    });

    expect(res.banner.hidden).toBe(false);
    expect(res.statusPill.textContent).toContain("管理");
    expect(res.bannerCta.href).toBe("manager-workspace.html");
    expect(res.managerCard.classList.contains("is-recommended")).toBe(true);
    expect(res.mirrorCard.classList.contains("is-recommended")).toBe(false);
    expect(res.seatCard.classList.contains("is-recommended")).toBe(false);
  });

  it("只读观察席（scope=200, quality?view=manager=403, rooms=403）识别为管理/观察席并推荐镜像卡", async () => {
    const res = await runHomeJs({
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "api/v3/rooms": { status: 403 },
        "api/v3/quality?view=scope": { status: 200, body: { packs: ["02"] } },
        "api/v3/quality?view=manager": { status: 403 },
      },
    });

    expect(res.banner.hidden).toBe(false);
    expect(res.statusPill.textContent).toContain("管理/观察席");
    expect(res.mirrorCard.classList.contains("is-recommended")).toBe(true);
  });

  it("/demos/claimagent/chat/ 探测 ../../claimagent-v4-single/api/health，/demos/chat/ 探测 ../claimagent-v4-single/api/health，其余环境容错", async () => {
    const subMount = await runHomeJs({
      href: "https://demo.invalid/demos/claimagent/chat/index.html",
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
      },
    });
    expect(subMount.fetched.map(x => x.url)).toContain("../../claimagent-v4-single/api/health");
    expect(subMount.statusPill.textContent).toContain("单案服在线");

    const standaloneMount = await runHomeJs({
      href: "https://demo.invalid/demos/chat/index.html",
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
      },
    });
    expect(standaloneMount.fetched.map(x => x.url)).toContain("../claimagent-v4-single/api/health");
    expect(standaloneMount.statusPill.textContent).toContain("单案服在线");

    const fallbackMount = await runHomeJs({
      href: "https://localhost:8790/chat/index.html",
      failSingleHealth: true,
      routes: {
        "api/health": { status: 200, body: { ok: true } },
      },
    });
    expect(fallbackMount.statusPill.textContent).toContain("单案服按需启停");
  });

  it("8791 在线/离线与 HTML 响应控显单案直达链接，/demos/chat-v4-single/ 正确改写兄弟路径，且 view=scope 控显 V5 链接", async () => {
    const onlineSub = await runHomeJs({
      href: "https://demo.invalid/demos/claimagent/chat/index.html",
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "../../claimagent-v4-single/api/health": { status: 200, body: { ok: true, service: "claimagent" } },
        "api/v3/quality?view=scope": { status: 200, body: { packs: ["02"] } },
      },
    });
    expect(onlineSub.singleDeskLink.hidden).toBe(false);
    expect(onlineSub.singleDeskLink.getAttribute("href")).toBe("../../chat-v4-single/v3.html");
    expect(onlineSub.singleStageLink.getAttribute("href")).toBe("../../chat-v4-single/v4-live-stage.html?pack=02");
    expect(onlineSub.singleOffline.hidden).toBe(true);
    expect(onlineSub.singleBadge.textContent).toContain("在线");
    expect(onlineSub.v5HeroLink.hidden).toBe(false);
    expect(onlineSub.v5CardLink.hidden).toBe(false);
    expect(onlineSub.v5Unavailable.hidden).toBe(true);

    const onlineStandalone = await runHomeJs({
      href: "https://demo.invalid/demos/chat/index.html",
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "../claimagent-v4-single/api/health": { status: 200, body: { ok: true, service: "claimagent" } },
        "api/v3/quality?view=scope": { status: 403 },
      },
    });
    expect(onlineStandalone.singleDeskLink.getAttribute("href")).toBe("../chat-v4-single/v3.html");
    expect(onlineStandalone.claimagentNavLink.getAttribute("href")).toBe("../claimagent/nav/");
    expect(onlineStandalone.v5HeroLink.hidden).toBe(true);
    expect(onlineStandalone.v5CardLink.hidden).toBe(true);
    expect(onlineStandalone.v5Unavailable.hidden).toBe(false);

    const htmlSpoof = await runHomeJs({
      href: "https://demo.invalid/demos/chat/index.html",
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "../claimagent-v4-single/api/health": () => ({
          ok: true,
          status: 200,
          headers: { get: name => (name.toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) },
          json: async () => ({ ok: true }),
        }),
        "api/v3/quality?view=scope": { status: 403 },
      },
    });
    expect(htmlSpoof.singleDeskLink.hidden).toBe(true);
    expect(htmlSpoof.singleDeskLink.getAttribute("href")).toBe(null);
    expect(htmlSpoof.singleOffline.hidden).toBe(false);

    const singleMount = await runHomeJs({
      href: "https://demo.invalid/demos/chat-v4-single/index.html",
      routes: {
        "api/health": { status: 200, body: { ok: true } },
        "../claimagent-v4-single/api/health": { status: 200, body: { ok: true } },
      },
    });
    expect(singleMount.claimagentNavLink.getAttribute("href")).toBe("../claimagent/nav/");
    expect(singleMount.singleDeskLink.getAttribute("href")).toBe("v3.html");
    expect(singleMount.singleStageLink.getAttribute("href")).toBe("v4-live-stage.html?pack=02");
  });
});

function installDomShim() {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const docListeners = new Map();
  const winListeners = new Map();
  globalThis.document = {
    hidden: false,
    visibilityState: "visible",
    activeElement: null,
    createElement: tag => createFakeNode(tag),
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => docListeners.get(type)?.delete(fn),
  };
  globalThis.window = {
    location: { href: "https://demo.invalid/demos/claimagent/chat/v4-live-stage.html", search: "" },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => winListeners.get(type)?.delete(fn),
  };
  return () => {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  };
}

function buildSyntheticMirrorPayload() {
  const baseAt = Date.UTC(2026, 11, 20, 2, 15, 0); // 10:15:00 Asia/Shanghai（合成示例时间）
  return {
    session: "syn-batch-01",
    pack: "02",
    active: true,
    asOf: baseAt + 30_000,
    caseId: "SYN-CASE-02",
    title: "合成示例 · 轻微追尾理赔演练",
    stageLabel: "查勘确认",
    evidence: {
      events: [
        { eventId: "ev-1", label: "客户上传受损近照（示例）", role: "customer", at: baseAt, source: "customer_stand_in" },
        { eventId: "ev-2", label: "顾问核验材料（示例）", role: "adjuster", at: baseAt + 10_000, source: "adjuster_stand_in" },
      ],
      promises: [],
      workOrders: [{ title: "查勘复核工单", status: "active", level: "L1", stage: "查勘", owner: "专属理赔管家" }],
      singleCase: null,
      intakeReceipt: null,
    },
    insights: {
      proposalStats: { total: 4, pending: 1, approved: 2, editedAndSent: 1, rejected: 0, adoptionRate: 0.75 },
      auditIntercepts: [
        { ruleId: "OB_NO_PROMISE_PAYOUT", category: "outbound_guard", effect: "blocked", createdAt: baseAt + 20_000 },
        { ruleId: "R4_ASSESSMENT_LOCK", category: "assessment_lock", effect: "deny", createdAt: baseAt + 12_000 },
        { ruleId: "PROPOSAL_OLDER_RULE", category: "proposal_check", effect: "warn", createdAt: baseAt + 2_000 },
      ],
      visionMeta: {
        result: "glare",
        source: "deepseek-flash",
        elapsedMs: 320,
      },
      qualityReview: {
        checkedMessages: 9,
        highRiskCount: 1,
        warnCount: 2,
        findings: [
          {
            checkId: "Q_TONE_EMPATHY",
            label: "首句共情安抚不足",
            status: "warn",
            messageId: "msg-syn-09",
            suggestion: "建议先安抚客户情绪再说明所需材料",
          },
        ],
      },
    },
    mirror: {
      intakeConfirmed: false,
      intakeConfirmedAt: null,
      customerPane: {
        progress: {
          joined: true,
          intakeConfirmed: false,
          panorama: { status: "confirmed", confirmedAt: baseAt + 5_000 },
          closeup: { status: "rephoto_needed", confirmedAt: null },
          driverLicense: { status: "submitted", confirmedAt: null },
          vehicleLicense: { status: "missing", confirmedAt: null },
        },
      },
      staffPane: {
        ananStatus: "takeover",
        progress: {
          joined: true,
          intakeConfirmed: false,
          panorama: { status: "confirmed", confirmedAt: baseAt + 5_000 },
          closeup: { status: "rephoto_needed", confirmedAt: null },
          driverLicense: { status: "submitted", confirmedAt: null },
          vehicleLicense: { status: "missing", confirmedAt: null },
        },
        proposals: [
          {
            id: "prop-syn-1",
            intentSummary: "合成提案 · 引导客户避开反光补拍右前杠近照",
            createdAt: baseAt + 18_000,
            evidence: [
              { sourceType: "handbook", title: "查勘拍摄指引", ref: "S-1" },
              { sourceType: "vision", title: "视觉预检结果", ref: "V-1" },
            ],
          },
        ],
      },
    },
  };
}

describe("W1 · manager-evidence.js 字段对齐与主屏纯只读补全", () => {
  it("evidenceSummary 正确渲染 auditIntercepts（前2条）、visionMeta、qualityReview、材料进度与提案摘要，且零写入按钮", async () => {
    const restore = installDomShim();
    try {
      const { evidenceSummary, evidenceDetails } = await import("../web/chat/manager-evidence.js");
      const data = buildSyntheticMirrorPayload();
      const summaryNode = evidenceSummary(data);
      const summaryText = summaryNode.textContent;

      // 1. 严格纯只读：零 <button>、零 <a>
      expect(walkNodes(summaryNode, n => n.tagName === "BUTTON")).toHaveLength(0);
      expect(walkNodes(summaryNode, n => n.tagName === "A")).toHaveLength(0);

      // 2. compact 主屏展示最近 2 条 auditIntercepts（含 createdAt、category、effect）
      expect(summaryText).toContain("OB_NO_PROMISE_PAYOUT");
      expect(summaryText).toContain("outbound_guard · blocked");
      expect(summaryText).toContain("10:15:20");
      expect(summaryText).toContain("R4_ASSESSMENT_LOCK");
      expect(summaryText).toContain("assessment_lock · deny");
      expect(summaryText).not.toContain("PROPOSAL_OLDER_RULE");

      // 3. visionMeta 显性渲染纯中文 result / source / elapsedMs（不暴露括号英文码）
      expect(summaryText).toContain("存在反光需补拍");
      expect(summaryText).not.toContain("（glare）");
      expect(summaryText).not.toContain("(glare)");
      expect(summaryText).toContain("deepseek-flash");
      expect(summaryText).toContain("320 ms");

      // 4. qualityReview 渲染 checkedMessages / warnCount / highRiskCount
      expect(summaryText).toContain("已检 9 条");
      expect(summaryText).toContain("提醒 2 项");
      expect(summaryText).toContain("高风险 1 项");

      // 5. 纯只读补全：材料与双证核验进度 + 待办协同提案摘要
      expect(summaryText).toContain("材料与双证核验进度");
      expect(summaryText).toContain("现场全景");
      expect(summaryText).toContain("已核验");
      expect(summaryText).toContain("待补拍");
      expect(summaryText).toContain("驾驶证");
      expect(summaryText).toContain("行驶证");

      expect(summaryText).toContain("待办协同提案摘要");
      expect(summaryText).toContain("合成提案 · 引导客户避开反光补拍右前杠近照");
      expect(summaryText).toContain("依据 2 条");

      // 6. full 完整视图：展示全部 findings 与超过 2 条拦截记录，且零 <button>
      const fullNode = evidenceDetails(data, "full");
      const fullText = fullNode.textContent;
      expect(walkNodes(fullNode, n => n.tagName === "BUTTON")).toHaveLength(0);
      expect(fullText).toContain("PROPOSAL_OLDER_RULE");
      expect(fullText).toContain("首句共情安抚不足");
      expect(fullText).toContain("建议先安抚客户情绪再说明所需材料");
      expect(fullText).toContain("msg-syn-09");

      // 7. 提案风控细分码（OB_PROHIBITED_PROMISE / OB_UNVERIFIED_RECEIPT / OB_REPAIR_* / OB_EMPTY）全部渲染中文全称，不外露英文码
      const proposalGuardPayload = buildSyntheticMirrorPayload();
      const guardAt = proposalGuardPayload.asOf;
      proposalGuardPayload.insights.auditIntercepts = [
        { ruleId: "OB_PROHIBITED_PROMISE", category: "outbound_filter", effect: "warn", createdAt: guardAt + 5_000 },
        { ruleId: "OB_UNVERIFIED_RECEIPT", category: "outbound_filter", effect: "warn", createdAt: guardAt + 4_000 },
        { ruleId: "OB_REPAIR_REFERRAL_REQUIRES_APPROVAL", category: "outbound_filter", effect: "warn", createdAt: guardAt + 3_000 },
        { ruleId: "OB_REPAIR_CHOICE_NOTICE_REQUIRED", category: "outbound_filter", effect: "warn", createdAt: guardAt + 2_000 },
        { ruleId: "OB_EMPTY", category: "outbound_filter", effect: "warn", createdAt: guardAt + 1_000 },
      ];
      const guardFullText = evidenceDetails(proposalGuardPayload, "full").textContent;
      expect(guardFullText).toContain("禁止作出越权赔付承诺");
      expect(guardFullText).toContain("未收到回执禁止宣称已到账");
      expect(guardFullText).toContain("推修网点须核准后经正式提案发送");
      expect(guardFullText).toContain("推修须告知客户自主选择修理厂权利");
      expect(guardFullText).toContain("禁止发送空白提案话术");
      for (const rawCode of [
        "OB_PROHIBITED_PROMISE",
        "OB_UNVERIFIED_RECEIPT",
        "OB_REPAIR_REFERRAL_REQUIRES_APPROVAL",
        "OB_REPAIR_CHOICE_NOTICE_REQUIRED",
        "OB_EMPTY",
      ]) {
        expect(guardFullText).not.toContain(rawCode);
      }
    } finally {
      restore();
    }
  });
});

async function loadV4LiveStageModule() {
  const src = readFileSync("web/chat/v4-live-stage.js", "utf-8");
  const resolved = src
    .replaceAll('"./client.js"', JSON.stringify(pathToFileURL(resolve("web/chat/client.js")).href))
    .replaceAll('"./claim-overlay.js"', JSON.stringify(pathToFileURL(resolve("web/chat/claim-overlay.js")).href))
    .replaceAll('"./v5-mirror.js"', JSON.stringify(pathToFileURL(resolve("web/chat/v5-mirror.js")).href))
    .replaceAll('"./core/director-console.js"', JSON.stringify(pathToFileURL(resolve("web/core/director-console.js")).href))
    .replaceAll('"./core/seat-identity.js"', JSON.stringify(pathToFileURL(resolve("web/core/seat-identity.js")).href))
    .replaceAll('"./manager-evidence.js"', JSON.stringify(pathToFileURL(resolve("web/chat/manager-evidence.js")).href));
  const dataUrl = "data:text/javascript;base64," + Buffer.from(resolved, "utf-8").toString("base64");
  return import(/* @vite-ignore */ dataUrl);
}

describe("W1 · v4-live-stage.js ananStatus 接管显示与第三栏滚动防抖", () => {
  it("formatAnanClock 在 ananStatus==='takeover' 且 timer.mode==='idle' 时不误显安安待命，并准确区分其余状态", async () => {
    const restore = installDomShim();
    try {
      const mod = await loadV4LiveStageModule();
      expect(typeof mod.formatAnanClock).toBe("function");

      const now = 1_760_000_010_000;
      const takeoverIdle = mod.formatAnanClock({ mode: "idle", sinceAt: null, claimed: true }, now, "takeover");
      expect(takeoverIdle).not.toBe("安安待命");
      expect(takeoverIdle).toContain("人工接管");

      const takeoverWaiting = mod.formatAnanClock({ mode: "waiting", sinceAt: now - 4500, claimed: true }, now, "takeover");
      expect(takeoverWaiting).toContain("人工接管");
      expect(takeoverWaiting).toContain("4.5s");

      expect(mod.formatAnanClock({ mode: "thinking", sinceAt: now - 1200, claimed: false }, now, "thinking")).toBe("安安思考 · 1.2s");
      expect(mod.formatAnanClock({ mode: "waiting", sinceAt: now - 2000, claimed: false }, now, "waiting")).toBe("等待人工 · 2.0s");
      expect(mod.formatAnanClock({ mode: "waiting", sinceAt: now - 2000, claimed: true }, now, "waiting")).toBe("已认领处理 · 2.0s");
      expect(mod.formatAnanClock({ mode: "idle", sinceAt: null, claimed: false }, now, "idle")).toBe("安安待命");
    } finally {
      restore();
    }
  });

  it("v4-live-stage.js 接线传入 staffPane.ananStatus，刷新第三栏时保留 scrollTop，且保持只读与监听器清理", () => {
    const js = readFileSync("web/chat/v4-live-stage.js", "utf-8");
    expect(js).toContain("ananStatus");
    expect(js).toContain("staffPane?.ananStatus");
    expect(js).toContain("const prevTop = management.stream.scrollTop;");
    expect(js).toContain("management.stream.scrollTop = prevTop;");
    expect(js).toContain("removeEventListener");
    expect(js).not.toMatch(/method\s*:\s*["']POST["']/i);
  });

  it("resolveInitialPane 白名单归一化与 mountLiveMirror 支持 pane 参数直达管理端", async () => {
    const restore = installDomShim();
    const prevBody = globalThis.document.body;
    const prevDocEl = globalThis.document.documentElement;
    const prevLoc = globalThis.location;
    const body = createFakeNode("body");
    const docEl = createFakeNode("html");
    globalThis.document.body = body;
    globalThis.document.documentElement = docEl;
    globalThis.location = { pathname: "/demos/chat-v4-single/v4-live-stage.html", search: "?pack=02&pane=manager" };
    try {
      const mod = await loadV4LiveStageModule();
      expect(typeof mod.resolveInitialPane).toBe("function");
      expect(mod.resolveInitialPane("manager")).toBe("manager");
      expect(mod.resolveInitialPane(" DESK ")).toBe("desk");
      expect(mod.resolveInitialPane("CUSTOMER")).toBe("customer");
      expect(mod.resolveInitialPane("admin")).toBe("customer");
      expect(mod.resolveInitialPane("")).toBe("customer");
      expect(mod.resolveInitialPane(null)).toBe("customer");

      const container = createFakeNode("main", { id: "v4-live-stage-standalone" });
      const handle = mod.mountLiveMirror(container, { pack: "02", pane: "manager" });
      try {
        const grid = container.querySelector(".claim-live-grid");
        expect(grid.dataset.selected).toBe("manager");
        const picker = container.querySelector(".claim-live-role-picker");
        const pressed = picker.children.map(btn => ({
          label: btn.textContent,
          pressed: btn.getAttribute("aria-pressed"),
        }));
        expect(pressed).toEqual([
          { label: "客户端", pressed: "false" },
          { label: "员工端", pressed: "false" },
          { label: "管理端", pressed: "true" },
        ]);
      } finally {
        handle.destroy();
      }

      const js = readFileSync("web/chat/v4-live-stage.js", "utf-8");
      expect(js).toContain("resolveInitialPane(options.pane)");
      expect(js).toContain('pane: query.get("pane")');
    } finally {
      globalThis.document.body = prevBody;
      globalThis.document.documentElement = prevDocEl;
      globalThis.location = prevLoc;
      restore();
    }
  });
});
