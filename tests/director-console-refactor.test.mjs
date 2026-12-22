// ⌘K 导演控制台 3 分段页签、0–30h 模拟时钟三端联动、ADR 0035 复位文案与暗场 CSS 契约测试（纯合成数据）
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import {
  RESET_8791_CMD,
  SIM_CLOCK_EVENT,
  WORKBUDDY_CMD,
  evaluateDryRunRule,
  mountDirectorConsole,
} from "../web/core/director-console.js";

const read = rel => readFileSync(rel, "utf-8");

function makeClassList() {
  const set = new Set();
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

function matchSimple(node, selector) {
  if (!node || !selector) return false;
  return selector.split(",").some(raw => {
    const sel = raw.trim();
    if (!sel) return false;
    if (sel.startsWith("#")) return node.id === sel.slice(1);
    if (sel.startsWith(".")) {
      const cls = sel.slice(1);
      return node.className.split(/\s+/).includes(cls) || node.classList.contains(cls);
    }
    const attrMatch = sel.match(/^\[([a-z0-9-]+)(?:="([^"]*)")?\]$/i);
    if (attrMatch) {
      const [, attr, expected] = attrMatch;
      const camel = attr.replace(/^data-/, "").replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      if (attr.startsWith("data-")) {
        if (!(camel in node.dataset)) return false;
        return expected === undefined ? true : String(node.dataset[camel]) === expected;
      }
      const val = node.getAttribute(attr);
      return expected === undefined ? val !== null : val === expected;
    }
    if (sel === "dialog.director-console") {
      return node.tagName === "DIALOG" && node.className.split(/\s+/).includes("director-console");
    }
    return node.tagName.toLowerCase() === sel.toLowerCase();
  });
}

function makeFakeNode(tagName) {
  const attrs = new Map();
  const listeners = new Map();
  const node = {
    tagName: String(tagName || "div").toUpperCase(),
    className: "",
    id: "",
    type: "",
    min: "",
    max: "",
    step: "",
    value: "",
    checked: false,
    disabled: false,
    hidden: false,
    open: false,
    tabIndex: 0,
    scrollTop: 0,
    scrollHeight: 0,
    clientHeight: 0,
    dateTime: "",
    href: "",
    src: "",
    alt: "",
    dataset: {},
    attributes: attrs,
    classList: makeClassList(),
    children: [],
    parentNode: null,
    get ownerDocument() { return globalThis.document; },
    _text: "",
    get textContent() {
      if (!this.children.length) return this._text;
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
        if (item === null || item === undefined || item === false) continue;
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
      for (const item of items) {
        if (item) item.parentNode = this.parentNode;
      }
      this.parentNode.children.splice(idx, 0, ...items.filter(Boolean));
    },
    replaceChildren(...items) {
      this.children = [];
      this._text = "";
      this.append(...items);
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    setAttribute(name, value) {
      attrs.set(name, String(value));
      if (name === "id") this.id = String(value);
      if (name === "href") this.href = String(value);
    },
    hasAttribute(name) {
      return attrs.has(name);
    },
    getAttribute(name) {
      if (name === "id") return this.id || attrs.get(name) || null;
      return attrs.has(name) ? attrs.get(name) : null;
    },
    removeAttribute(name) {
      attrs.delete(name);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) fn(event);
    },
    contains(target) {
      if (target === this) return true;
      return this.children.some(c => c.contains?.(target));
    },
    focus() {},
    showModal() { this.open = true; },
    close() {
      this.open = false;
      this.dispatchEvent({ type: "close" });
    },
    click() {
      this.onclick?.({ type: "click", target: this, stopPropagation() {} });
      this.dispatchEvent({ type: "click", target: this, stopPropagation() {} });
    },
    querySelectorAll(selector) {
      const out = [];
      const visit = cur => {
        for (const child of cur.children) {
          if (matchSimple(child, selector)) out.push(child);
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

function installTestDom() {
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevLoc = globalThis.location;
  const prevCustomEvent = globalThis.CustomEvent;
  const prevMO = globalThis.MutationObserver;
  const prevNav = globalThis.navigator;

  const docListeners = new Map();
  const winListeners = new Map();
  const clipboardWrites = [];
  const docEl = makeFakeNode("html");
  const body = makeFakeNode("body");
  docEl.append(body);

  const doc = {
    documentElement: docEl,
    body,
    hidden: false,
    activeElement: null,
    createElement: tag => makeFakeNode(tag),
    querySelector: sel => body.querySelector(sel),
    querySelectorAll: sel => body.querySelectorAll(sel),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of docListeners.get(event.type) ?? []) fn(event);
    },
  };

  class FakeCustomEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.detail = init.detail;
    }
  }

  const win = {
    location: { pathname: "/demos/claimagent/chat/v4-live-stage.html", search: "", href: "https://example.test/demos/claimagent/chat/v4-live-stage.html" },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(event) {
      for (const fn of winListeners.get(event.type) ?? []) fn(event);
    },
  };

  globalThis.document = doc;
  globalThis.window = win;
  globalThis.location = win.location;
  globalThis.CustomEvent = FakeCustomEvent;
  globalThis.MutationObserver = undefined;
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: { clipboard: { writeText: async text => { clipboardWrites.push(text); } } },
  });

  return {
    doc,
    win,
    body,
    docEl,
    clipboardWrites,
    restore() {
      globalThis.document = prevDoc;
      globalThis.window = prevWin;
      globalThis.location = prevLoc;
      globalThis.CustomEvent = prevCustomEvent;
      globalThis.MutationObserver = prevMO;
      if (prevNav === undefined) delete globalThis.navigator;
      else Object.defineProperty(globalThis, "navigator", { configurable: true, value: prevNav });
    },
  };
}

function buildSamplePayload(fuseLevel = "none") {
  return {
    session: "syn-session-1",
    pack: "02",
    caseId: "SYN-CASE-02",
    title: "合成演练倒车碰柱案",
    stageLabel: "查勘取证",
    asOf: 1_760_000_000_000,
    evidence: {
      events: [],
      promises: [],
      workOrders: fuseLevel === "none" ? [] : [{ title: "合成升级单", level: fuseLevel, status: "waiting" }],
    },
    insights: {
      proposalStats: { total: 2, pending: 1, approved: 1, editedAndSent: 0, rejected: 0, adoptionRate: 0.5 },
      auditIntercepts: [],
    },
  };
}

describe("⌘K 导演控制台 3 分段页签与 0–30h 模拟时钟重构", () => {
  it("3 分段页签切换、金额连续滑块与 4 预设按钮双向同步、R4/R8/R3 默认极性正确", () => {
    const env = installTestDom();
    try {
      const handle = mountDirectorConsole({ readOnlyStage: true });
      const dialog = env.body.querySelector("dialog.director-console");
      expect(dialog).not.toBeNull();
      expect(dialog.id).toBe("director-console");

      // 3 分段页签
      const tabs = dialog.querySelectorAll("[role=\"tab\"]");
      const panels = dialog.querySelectorAll("[role=\"tabpanel\"]");
      expect(tabs.map(t => t.textContent)).toEqual(["规则对照实验室", "0–30h 模拟时钟", "场次与录屏衔接"]);
      expect(panels).toHaveLength(3);
      expect(tabs[0].getAttribute("aria-selected")).toBe("true");
      expect(panels[0].hidden).toBe(false);
      expect(panels[1].hidden).toBe(true);
      expect(panels[2].hidden).toBe(true);

      // 键盘方向键切换页签
      const tabList = dialog.querySelector("[role=\"tablist\"]");
      tabList.dispatchEvent({ type: "keydown", key: "ArrowRight", preventDefault() {} });
      expect(tabs[1].getAttribute("aria-selected")).toBe("true");
      expect(panels[1].hidden).toBe(false);
      tabList.dispatchEvent({ type: "keydown", key: "End", preventDefault() {} });
      expect(tabs[2].getAttribute("aria-selected")).toBe("true");
      tabList.dispatchEvent({ type: "keydown", key: "Home", preventDefault() {} });
      expect(tabs[0].getAttribute("aria-selected")).toBe("true");

      // 金额连续滑块 + 4 个冻结阈值预设双向同步
      const slider = dialog.querySelector("[data-rule-amount-slider]");
      const amountOut = dialog.querySelector("[data-rule-amount-value]");
      const resultBox = dialog.querySelector("[data-director-rule-result]");
      const presetBtns = dialog.querySelectorAll("[data-rule-amount]");
      expect(slider.min).toBe("1000");
      expect(slider.max).toBe("15000");
      expect(slider.step).toBe("1");
      expect(presetBtns.map(b => b.dataset.ruleAmount)).toEqual(["4999", "5000", "5001", "10000"]);
      expect(amountOut.textContent).toBe("4,999 元");

      // 滑块拖到 7,500 -> 所有预设未选中，触发 D9_FORCED_ONSITE
      slider.value = "7500";
      slider.oninput();
      expect(amountOut.textContent).toBe("7,500 元");
      expect(presetBtns.every(b => b.getAttribute("aria-pressed") === "false")).toBe(true);
      expect(resultBox.textContent).toContain("D9_FORCED_ONSITE");

      // 滑块拖到 5,000 -> 5,000 预设按钮自动高亮，触发 D9_SELF_SERVICE
      slider.value = "5000";
      slider.oninput();
      expect(amountOut.textContent).toBe("5,000 元");
      expect(presetBtns[1].getAttribute("aria-pressed")).toBe("true");
      expect(resultBox.textContent).toContain("D9_SELF_SERVICE");

      // 点击 10,000 预设 -> 滑块同步到 10000，触发 R5_MAJOR_CASE
      presetBtns[3].click();
      expect(slider.value).toBe("10000");
      expect(amountOut.textContent).toBe("10,000 元");
      expect(resultBox.textContent).toContain("R5_MAJOR_CASE");

      // R4/R8/R3 默认态
      expect(dialog.querySelector("[data-rule-toggle=\"r4\"]").checked).toBe(true);
      expect(dialog.querySelector("[data-rule-toggle=\"r8\"]").checked).toBe(true);
      expect(dialog.querySelector("[data-rule-toggle=\"r3\"]").checked).toBe(false);

      handle.destroy();
    } finally {
      env.restore();
    }
  });

  it("0–30h 模拟时钟：双层水印、.director-fuse--none、事件派发、归零复原与 ADR 0035 复制命令", async () => {
    const env = installTestDom();
    try {
      const events = [];
      env.win.addEventListener(SIM_CLOCK_EVENT, ev => events.push(ev.detail));

      const handle = mountDirectorConsole({ readOnlyStage: true });
      const dialog = env.body.querySelector("dialog.director-console");
      const watermark = env.body.querySelector("[data-sim-watermark]");
      const simBanner = dialog.querySelector("[data-director-sim-banner]");
      const clockSlider = dialog.querySelector("[data-director-clock]");
      const resetClockBtn = dialog.querySelector("[data-director-clock-reset]");
      const copyResetBtn = dialog.querySelector("[data-director-copy-reset]");

      // 0h 正常态：双水印隐藏，使用 .director-fuse--none 绿底类
      expect(watermark.hidden).toBe(true);
      expect(simBanner.hidden).toBe(true);
      expect(resetClockBtn.disabled).toBe(true);
      expect(dialog.querySelector(".director-fuse--none")).not.toBeNull();
      expect(dialog.querySelector(".director-fuse--L0")).toBeNull();

      // 推进至 25h -> 双层水印同步显示、派发 L3 事件
      clockSlider.value = "25";
      clockSlider.oninput();
      expect(watermark.hidden).toBe(false);
      expect(simBanner.hidden).toBe(false);
      expect(watermark.textContent).toContain("[模拟推进 +25h · L3");
      expect(simBanner.textContent).toContain("[模拟推进 +25h · L3");
      expect(resetClockBtn.disabled).toBe(false);
      expect(events.at(-1)).toEqual({
        hours: 25,
        fuseLevel: "L3",
        fuseLabel: "三级熔断（>24h）",
        simulated: true,
      });

      // 点击「恢复 0 小时（正常）」-> 立即隐藏并派发归零事件
      resetClockBtn.click();
      expect(clockSlider.value).toBe("0");
      expect(watermark.hidden).toBe(true);
      expect(simBanner.hidden).toBe(true);
      expect(resetClockBtn.disabled).toBe(true);
      expect(events.at(-1)).toEqual({
        hours: 0,
        fuseLevel: "none",
        fuseLabel: "正常时效",
        simulated: false,
      });

      // ADR 0035 只读说明与复制 8791 复位命令
      expect(dialog.textContent).toContain(RESET_8791_CMD);
      expect(dialog.textContent).toContain("公网不暴露删库接口");
      await copyResetBtn.onclick();
      expect(env.clipboardWrites).toContain(RESET_8791_CMD);
      expect(copyResetBtn.textContent).toBe("已复制复位命令");
      expect(WORKBUDDY_CMD).toContain("--pace demo");

      handle.destroy();
    } finally {
      env.restore();
    }
  });

  it("manager-evidence.js 监听模拟时钟：切换 [data-fuse-pill] 且跨重渲染保留，归零精确恢复原真实数据", async () => {
    const env = installTestDom();
    try {
      const {
        evidenceSummary,
        formatSimFuseState,
        applySimClockToRoot,
      } = await import("../web/chat/manager-evidence.js");
      const container = makeFakeNode("div");
      const summary = evidenceSummary(buildSamplePayload("L1"));
      container.append(summary);

      const pill = container.querySelector("[data-fuse-pill]");
      expect(pill).not.toBeNull();
      expect(pill.textContent).toBe("熔断 L1");
      expect(pill.className).toBe("claim-insight-pill is-warn");

      // 模拟推进至 18h (L2)
      applySimClockToRoot(container, { hours: 18, fuseLevel: "L2", fuseLabel: "二级升级（18h）", simulated: true });
      expect(pill.textContent).toBe("[模拟] L2");
      expect(pill.className).toBe("claim-insight-pill is-danger");
      expect(pill.dataset.simActive).toBe("true");

      // 模拟期间发生轮询重渲染 -> 新节点直接保持模拟状态，不闪烁回真实值
      const rerendered = evidenceSummary(buildSamplePayload("L1"));
      const rerenderedPill = rerendered.querySelector("[data-fuse-pill]");
      expect(rerenderedPill.textContent).toBe("[模拟] L2");
      expect(rerenderedPill.className).toBe("claim-insight-pill is-danger");
      expect(rerenderedPill.dataset.realText).toBe("熔断 L1");
      expect(rerenderedPill.dataset.realClass).toBe("claim-insight-pill is-warn");

      // 归零 -> 精确恢复原真实文本与样式
      container.replaceChildren(rerendered);
      applySimClockToRoot(container, { hours: 0, fuseLevel: "none", fuseLabel: "正常时效", simulated: false });
      expect(rerenderedPill.textContent).toBe("熔断 L1");
      expect(rerenderedPill.className).toBe("claim-insight-pill is-warn");
      expect(rerenderedPill.dataset.simActive).toBeUndefined();

      expect(formatSimFuseState({ hours: 25, fuseLevel: "L3", simulated: true }).className).toBe("claim-insight-pill is-danger is-fuse-l3");
      expect(evaluateDryRunRule({ hours: 25 }).fuseLevel).toBe("L3");
    } finally {
      env.restore();
    }
  });

  it("v4-live-stage.js 联动三端模拟提示条与管理端熔断胶囊，归零复原", async () => {
    const env = installTestDom();
    try {
      const src = read("web/chat/v4-live-stage.js")
        .replaceAll('"./client.js"', JSON.stringify(pathToFileURL(resolve("web/chat/client.js")).href))
        .replaceAll('"./claim-overlay.js"', JSON.stringify(pathToFileURL(resolve("web/chat/claim-overlay.js")).href))
        .replaceAll('"./v5-mirror.js"', JSON.stringify(pathToFileURL(resolve("web/chat/v5-mirror.js")).href))
        .replaceAll('"./core/seat-identity.js"', JSON.stringify(pathToFileURL(resolve("web/core/seat-identity.js")).href))
        .replaceAll('"./core/director-console.js"', JSON.stringify(pathToFileURL(resolve("web/core/director-console.js")).href))
        .replaceAll('"./manager-evidence.js"', JSON.stringify(pathToFileURL(resolve("web/chat/manager-evidence.js")).href));
      const dataUrl = "data:text/javascript;base64," + Buffer.from(src, "utf-8").toString("base64");
      const { mountLiveMirror } = await import(/* @vite-ignore */ dataUrl);

      const host = makeFakeNode("main");
      env.body.append(host);
      const stage = mountLiveMirror(host, { pack: "02" });
      const banners = host.querySelectorAll("[data-sim-pane-banner]");
      expect(banners).toHaveLength(3);
      expect(banners.every(b => b.hidden === true)).toBe(true);

      env.win.dispatchEvent(new globalThis.CustomEvent(SIM_CLOCK_EVENT, {
        detail: { hours: 18, fuseLevel: "L2", fuseLabel: "二级升级（18h）", simulated: true },
      }));
      expect(banners.every(b => b.hidden === false)).toBe(true);
      expect(banners.some(b => b.textContent.includes("管家时效 L2"))).toBe(true);

      env.win.dispatchEvent(new globalThis.CustomEvent(SIM_CLOCK_EVENT, {
        detail: { hours: 0, fuseLevel: "none", fuseLabel: "正常时效", simulated: false },
      }));
      expect(banners.every(b => b.hidden === true)).toBe(true);
      stage.destroy();
    } finally {
      env.restore();
    }
  });

  it("CSS / HTML 契约：死样式修复、水印避让导航轨、暗场无混色、reset.sh 文案与零写库接口", () => {
    const directorCss = read("web/core/director-console.css");
    expect(directorCss).toContain(".director-fuse--none");
    expect(directorCss).not.toContain(".director-fuse--L0");
    expect(directorCss).toContain("body.has-ultimate-rail .sim-watermark");
    expect(directorCss).toContain("top: var(--ca-shell-topbar-h, 36px);");
    expect(directorCss).toContain("left: var(--ca-shell-sidebar-w, 0px);");
    expect(directorCss).toContain("overflow: hidden;");
    expect(directorCss).toContain("dialog.director-console[open]");
    expect(directorCss).toContain(".director-sim-banner");
    // Codex 桌面右侧滑出检查器（≥ 1024px 贴靠右缘 380px × 100vh）
    expect(directorCss).toContain("@media (min-width: 1024px)");
    expect(directorCss).toContain("dialog#director-console");
    expect(directorCss).toContain("inset-inline-end: 0;");
    expect(directorCss).toContain("width: 380px;");
    expect(directorCss).toContain("height: 100vh;");
    // P2-3：桌面右滑 100vh 抽屉内卡片紧凑顶对齐，杜绝纵向拉伸空白
    expect(directorCss).toContain("align-content: start;");
    expect(directorCss).toContain("align-items: start;");
    expect(directorCss).toContain("grid-auto-rows: max-content;");
    expect(directorCss).toContain("flex: 0 0 auto;");

    const directorJs = read("web/core/director-console.js");
    expect(directorJs).not.toMatch(/method\s*:\s*["'](?:POST|PUT|DELETE|PATCH)["']/i);
    expect(directorJs).not.toContain("api/reset");
    expect(directorJs).toContain("三服场次预探测（8790 / 8791 / 8792，仅按需 GET）");

    const stageCss = read("web/chat/v4-live-stage.css");
    expect(stageCss).toContain(":is(html.theme-dark, body.theme-dark) .claim-live-chrome");
    expect(stageCss).toContain(":is(html.theme-dark, body.theme-dark) .claim-live-toolbar select");
    expect(stageCss).toContain(":is(html.theme-dark, body.theme-dark) .claim-live-toolbar button");
    expect(stageCss).toContain(":is(html.theme-dark, body.theme-dark) .claim-live-toolbar select option");
    expect(stageCss).toContain("background: #171A21;");

    const chatIndex = read("web/chat/index.html");
    const navIndex = read("web/nav/index.html");
    expect(chatIndex).toContain('title="运维复位脚本：reset.sh --clean"');
    expect(navIndex).toContain('title="运维复位脚本：reset.sh --clean"');
    expect(chatIndex).toContain("支持随时复位重跑。");
    expect(navIndex).toContain("支持随时复位重跑。");
    expect(chatIndex).not.toContain("<code>reset.sh --clean</code>");
    expect(navIndex).not.toContain("<code>reset.sh --clean</code>");
    expect(chatIndex).not.toContain("一键复位重跑");
    expect(navIndex).not.toContain("一键复位重跑");
    expect(chatIndex).toContain('id="open-simulator" aria-haspopup="dialog" aria-controls="simulator"');
  });
});
