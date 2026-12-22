import { readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

const read = path => readFileSync(path, "utf8");

describe("V4 路演融合最新主干能力（#402）", () => {
  it("v4-show.html 并列提供 8791 按钮、8792 按需显隐链接与四步指南", () => {
    const html = read("web/chat/v4-show.html");
    expect(html).toContain('id="switch-single-stage">切往 8791 单案投屏</button>');
    expect(html).toContain('<a id="switch-injury-stage" hidden>切往 8792 人伤投屏</a>');
    expect(html).toContain("8792 双方涉人伤 18 步（11 组，含双分账、车损代位与无忧托管）");
    expect(html).toContain("三服探测");
  });

  it("v4-show.js 保留主干零噪门控并复用 director-console.js 路径解析与静态 status.json 读取", () => {
    const js = read("web/chat/v4-show.js");
    expect(js).toContain('import { mountDirectorConsole } from "./core/director-console.js";');
    expect(js).toContain('from "./core/director-console.js"');
    expect(js).toContain("resolveProbeTargets");
    expect(js).toContain("resolveSingleChatBase");
    expect(js).toContain("resolveV4StatusUrl");
    expect(js).toContain("probeLiveStageCapability");
    expect(js).toContain("restoreLiveChrome");
    expect(js).toContain("syncInjuryStageLink");
    expect(js).toContain("void initCastAudio();");
    expect(js).toContain("查看三服状态");
    expect(js).not.toContain("function resolveInjuryHealthUrl");
    expect(js).not.toContain("function resolveInjuryChatBase");
    expect(js).not.toContain("const isClaimagentSub =");
    expect(js).toContain("data?.metrics ?? data?.stats ?? data");
    expect(js).not.toMatch(/method\s*:\s*["'](?:POST|PUT|DELETE|PATCH)["']/i);
  });

  it("v4-show.js 未改写 18:16 原速音轨配置且 director-console.js 对齐三服标题", () => {
    const media = read("web/chat/v4-show-media.js");
    expect(media).toContain('export const v4AudioFile = "v4-show-original.local.mp3";');
    expect(media).toContain("export const v4SourceDuration = 861;");
    const director = read("web/core/director-console.js");
    expect(director).toContain("三服场次预探测（8790 / 8791 / 8792，仅按需 GET）");
    expect(director).not.toContain("双服场次预探测");
  });

  it("v3-show-stage.js 导出 resolveV4StatusUrl 与 formatV4LatestCard 并覆盖六挂载与回退", () => {
    const stageSrc = read("web/chat/v3-show-stage.js");
    expect(stageSrc).toContain("export function resolveV4StatusUrl(");
    expect(stageSrc).toContain("export function formatV4LatestCard(");
    expect(stageSrc).toContain("snapshotUpdated");
    expect(stageSrc).toContain("8790 十组常驻 / 8791 单方车损 26 步 / 8792 双方涉人伤 18 步三服隔离");

    // 抽出两个纯函数逻辑做运行时断言（避免在 node vitest 环境触发浏览器 ResizeObserver）
    const fnResolve = stageSrc.match(/export function resolveV4StatusUrl[\s\S]*?\n\}/)?.[0].replace(/^export /, "");
    const fnFormat = stageSrc.match(/export function formatV4LatestCard[\s\S]*?\n\}/)?.[0].replace(/^export /, "");
    expect(fnResolve).toBeTruthy();
    expect(fnFormat).toBeTruthy();
    const resolveV4StatusUrl = new Function(`${fnResolve}; return resolveV4StatusUrl;`)();
    const formatV4LatestCard = new Function(`${fnFormat}; return formatV4LatestCard;`)();

    expect(resolveV4StatusUrl("/demos/claimagent/chat/v4-show.html")).toBe("../status/status.json");
    expect(resolveV4StatusUrl("/demos/claimagent-v4-single/chat/v4-show.html")).toBe("../status/status.json");
    expect(resolveV4StatusUrl("/demos/claimagent-v4-injury/chat/v4-show.html")).toBe("../status/status.json");
    expect(resolveV4StatusUrl("/demos/chat/v4-show.html")).toBe("../claimagent/status/status.json");
    expect(resolveV4StatusUrl("/demos/chat-v4-single/v4-show.html")).toBe("../claimagent/status/status.json");
    expect(resolveV4StatusUrl("/demos/chat-v4-injury/v4-show.html")).toBe("../claimagent/status/status.json");
    expect(resolveV4StatusUrl("/v4-show.html")).toBe("../status/status.json");

    expect(formatV4LatestCard({ lastCiSha: "fab2ee38e472", testCount: 1083, lastDeploy: "2026-12-21" })).toEqual([
      "最新主干实测",
      "主干 fab2ee3 · 1083 项自动测试 · 最近发布 2026-12-21 · 8790 十组 / 8791 单方车损 26 步 / 8792 双方涉人伤 18 步三服隔离架构（按 ⌘K 导演台实时探测）",
    ]);
    expect(formatV4LatestCard(null)[0]).toBe("最新三服架构");
    expect(formatV4LatestCard({})[1]).toContain("8792 双方涉人伤 18 步");

    const v4Css = read("web/chat/v4-show.css");
    expect(v4Css).toContain(".show-card-nowrap");
    expect(v4Css).toContain("white-space: nowrap");
    expect(stageSrc).toContain('el("span", "show-card-nowrap", part)');
    const simCss = read("web/chat/simulator.css");
    expect(simCss).toContain("#simulator dt { color: #566479; white-space: nowrap; }");

    // 验证 showCards 对「最新主干实测」短词组包一层防孤字 span，同时保留完整纯文本语义
    const fnShowCards = stageSrc.match(/function showCards\(cards\)[\s\S]*?\n\}/)?.[0];
    expect(fnShowCards).toBeTruthy();
    const makeDomNode = (tag) => {
      const node = {
        tagName: tag.toUpperCase(),
        className: "",
        children: [],
        _text: "",
        append(...items) {
          for (const item of items) {
            if (typeof item === "string") this.children.push({ textContent: item });
            else if (item) this.children.push(item);
          }
        },
        get textContent() {
          return this.children.length ? this.children.map(c => c.textContent).join("") : this._text;
        },
        set textContent(v) {
          this._text = String(v ?? "");
          this.children = [];
        },
      };
      return node;
    };
    const showCards = new Function("el", `${fnShowCards}; return showCards;`)(
      (tag, cls = "", txt = "") => {
        const n = makeDomNode(tag);
        n.className = cls;
        if (txt !== "") n.textContent = txt;
        return n;
      },
    );
    const latestTuple = formatV4LatestCard({ lastCiSha: "91e6f25477", testCount: 1125, lastDeploy: "2026-12-22" });
    const grid = showCards([latestTuple]);
    const p = grid.children[0].children[1];
    expect(p.textContent).toBe(latestTuple[1]);
    const nowrapTexts = p.children.filter(c => c.className === "show-card-nowrap").map(c => c.textContent);
    expect(nowrapTexts).toEqual(["主干 91e6f25", "1125 项自动测试", "最近发布 2026-12-22"]);
  });

  it("initCastAudio 共享模块级 castAudioReady：首帧等待 api/health 期间抢先点击「开始路演」不误报播放失败，无音轨时自动静音继续", async () => {
    const rawSrc = read("web/chat/v4-show.js").replace(/^import\s+[\s\S]*?;$/gm, "");
    const bootV4ShowHarness = ({ v4AudioAvailable = true } = {}) => {
      const elements = new Map();
      const makeNode = (tag = "div", id = "") => {
        const listeners = new Map();
        const attrs = new Map();
        const node = {
          tagName: tag.toUpperCase(),
          id,
          hidden: false,
          disabled: false,
          open: false,
          value: "1",
          valueAsNumber: 12,
          max: 1096,
          textContent: "",
          href: "",
          src: "",
          muted: false,
          paused: true,
          seeking: false,
          duration: 1096,
          currentTime: 0,
          playbackRate: 1,
          readyState: 0,
          dataset: {},
          children: [],
          classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
          append(...items) {
            for (const item of items) if (item) this.children.push(item);
          },
          prepend(...items) {
            for (const item of items) if (item) this.children.unshift(item);
          },
          replaceChildren(...items) {
            this.children = items.filter(Boolean);
          },
          get lastElementChild() {
            return this.children.at(-1) ?? makeNode("small");
          },
          querySelector() {
            return makeNode("div");
          },
          setAttribute(k, v) {
            attrs.set(k, String(v));
            if (k === "href") this.href = String(v);
            if (k === "src") this.src = String(v);
          },
          getAttribute(k) {
            if (k === "src") return this.src || null;
            if (k === "href") return this.href || null;
            return attrs.has(k) ? attrs.get(k) : null;
          },
          removeAttribute(k) {
            attrs.delete(k);
            if (k === "href") this.href = "";
            if (k === "src") this.src = "";
          },
          addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
          },
          click() {
            for (const fn of listeners.get("click") ?? []) {
              fn({ type: "click", currentTarget: this, target: this, preventDefault() {} });
            }
          },
          reportValidity: () => true,
          focus() {},
          showModal() { this.open = true; },
          close() { this.open = false; },
          pause() { this.paused = true; },
          async play() {
            if (!this.src) throw new Error("NotSupportedError: no audio src assigned yet");
            this.paused = false;
          },
        };
        if (id) elements.set(id, node);
        return node;
      };

      for (const id of [
        "stage", "cast", "seek", "play", "status", "directory", "rateOptions",
        "summaryDialog", "presenterTip", "live-stage", "live-mirror", "live-load-status",
        "open-direct-mirror", "open-live-sandbox", "switch-single-stage", "switch-injury-stage",
        "single-stage-notice", "summaryBoard", "chapters", "prev", "next", "project", "demo",
        "recap", "bonus", "speaker", "line", "cueProgress", "elapsed", "open-live", "live-title",
        "playback", "rate", "targetMinutes", "targetLabel", "actualRate", "total", "stepMode",
        "stepNext", "leave-live", "catalog", "close", "openRate", "closeRate", "keys", "voice",
        "reset", "fullscreen",
      ]) {
        makeNode("div", id);
      }
      elements.get("voice").textContent = "配音开";
      elements.get("voice").setAttribute("aria-pressed", "true");

      let resolveHealth;
      let healthFetchCount = 0;
      let rafCount = 0;
      const healthGate = new Promise(r => { resolveHealth = r; });

      const fakeScenes = [
        { start: 0, duration: 180, title: "序章", lines: [[0, "n", "合成序章台词"]] },
        { start: 180, duration: 420, title: "演练", lines: [[0, "c", "合成演练台词"]] },
        { start: 600, duration: 261, title: "复盘", lines: [[0, "a", "合成复盘台词"]] },
        { start: 951, duration: 30, title: "彩蛋", lines: [[0, "w", "合成彩蛋台词"]] },
      ];
      const fakeBonus = fakeScenes[3];
      const fakeWalkthrough = { start: 900, duration: 51, title: "walkthrough", lines: [] };

      const ctx = vm.createContext({
        console,
        URL,
        URLSearchParams,
        Promise,
        Number,
        String,
        Math,
        Boolean,
        Object,
        HTMLMediaElement: { HAVE_FUTURE_DATA: 3 },
        performance: { now: () => 1000 },
        requestAnimationFrame: () => ++rafCount,
        cancelAnimationFrame: () => {},
        location: {
          href: "https://claimagent.local/demos/chat/v4-show.html",
          pathname: "/demos/chat/v4-show.html",
          search: "",
          assign() {},
        },
        document: {
          fullscreenElement: null,
          body: { classList: { add() {}, remove() {} } },
          getElementById: id => elements.get(id) ?? makeNode("div", id),
          addEventListener() {},
        },
        window: { addEventListener() {} },
        fetch: async url => {
          if (url === "api/health") {
            healthFetchCount += 1;
            await healthGate;
            return new Response(JSON.stringify({ ok: true, service: "claimagent", v4AudioAvailable }), {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("{}", { status: 404 });
        },
        el: (tag, cls = "", txt = "") => {
          const n = makeNode(tag);
          n.className = cls;
          n.textContent = String(txt ?? "");
          return n;
        },
        scenes: fakeScenes,
        productionBonus: fakeBonus,
        walkthrough: fakeWalkthrough,
        renderStage: () => {},
        resolveV4StatusUrl: () => "../claimagent/status/status.json",
        createKeySound: () => ({ enable() {}, tap() {} }),
        mountSummaryBoard: () => () => {},
        renderPresenterTip: () => {},
        mountDirectorConsole: () => {},
        resolveProbeTargets: () => [["8792", "../claimagent-v4-injury/api/health"]],
        resolveSingleChatBase: () => "../chat-v4-injury/",
        v4Anchors: [[0, 0], [861, 1096]],
        v4AudioFile: "v4-show-original.local.mp3",
        v4Duration: 1096,
        v4Narration: new Map(),
        v4SourceDuration: 861,
      });

      vm.runInContext(rawSrc, ctx);
      return {
        elements,
        releaseHealth: () => resolveHealth(),
        getHealthFetchCount: () => healthFetchCount,
        getRafCount: () => rafCount,
        flush: async () => {
          for (let i = 0; i < 25; i++) await Promise.resolve();
        },
      };
    };

    // 1. 有配音环境：api/health 未返回前抢点「开始路演」，等待就绪后正常挂载 src 并 play()，零误报
    const withAudio = bootV4ShowHarness({ v4AudioAvailable: true });
    expect(withAudio.elements.get("cast").src).toBe("");
    withAudio.elements.get("play").click();
    await withAudio.flush();
    expect(withAudio.elements.get("play").textContent).toBe("暂停");
    expect(withAudio.elements.get("status").textContent).not.toContain("录制配音暂未播放，请重试");

    withAudio.releaseHealth();
    await withAudio.flush();
    expect(withAudio.getHealthFetchCount()).toBe(1);
    expect(withAudio.elements.get("cast").src).toBe("v4-show-original.local.mp3");
    expect(withAudio.elements.get("cast").paused).toBe(false);
    expect(withAudio.elements.get("status").textContent).not.toContain("录制配音暂未播放，请重试");
    expect(withAudio.getRafCount()).toBeGreaterThan(0);

    // 2. 无配音环境（v4AudioAvailable=false）：抢点「开始路演」自动转静音按字幕继续并给准确提示，不请求 mp3、不误报重试
    const withoutAudioEarly = bootV4ShowHarness({ v4AudioAvailable: false });
    withoutAudioEarly.elements.get("play").click();
    await withoutAudioEarly.flush();
    withoutAudioEarly.releaseHealth();
    await withoutAudioEarly.flush();
    expect(withoutAudioEarly.getHealthFetchCount()).toBe(1);
    expect(withoutAudioEarly.elements.get("cast").src).toBe("");
    expect(withoutAudioEarly.elements.get("voice").textContent).toBe("配音关");
    expect(withoutAudioEarly.elements.get("voice").getAttribute("aria-pressed")).toBe("false");
    expect(withoutAudioEarly.elements.get("play").disabled).toBe(false);
    expect(withoutAudioEarly.elements.get("play").textContent).toBe("暂停");
    expect(withoutAudioEarly.elements.get("status").textContent).toContain("录制配音未安装，已静音仅字幕继续");
    expect(withoutAudioEarly.elements.get("status").textContent).not.toContain("录制配音暂未播放，请重试");
    expect(withoutAudioEarly.getRafCount()).toBeGreaterThan(0);

    // 3. 无配音环境未抢点：保持原门禁提示且禁用带配音直接开始
    const withoutAudioIdle = bootV4ShowHarness({ v4AudioAvailable: false });
    withoutAudioIdle.releaseHealth();
    await withoutAudioIdle.flush();
    expect(withoutAudioIdle.elements.get("cast").src).toBe("");
    expect(withoutAudioIdle.elements.get("play").disabled).toBe(true);
    expect(withoutAudioIdle.elements.get("status").textContent).toBe("录制配音未安装，可静音或看字幕继续");
  });
});
