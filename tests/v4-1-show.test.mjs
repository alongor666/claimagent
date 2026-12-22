import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BASE_CPS,
  buildDefaultTimeline,
  CORE_SLOGAN,
  effectivePause,
  PROPOSAL_STYLES,
  SCENES,
  STEP_SHORT,
  TEAM_MEMBERS,
} from "../web/chat/v4.1-show-data.js";

const read = (path) => readFileSync(path, "utf8");

function visualWidth(str) {
  let w = 0;
  for (const ch of String(str)) {
    const code = ch.codePointAt(0);
    w += code > 0x7f ? 1.0 : 0.5;
  }
  return Math.round(w * 100) / 100;
}

const CN_NUM_WHITELIST = [
  "第一性原理", "第一时间", "千万不要", "千万别", "千方百计", "万无一失", "一目了然", "一针见血", "一步到位",
  "一清二楚", "一气呵成", "十字路口", "一方面", "另一方面", "一刀切", "唯一", "统一",
  "一致", "一定", "一般", "一起", "一旦", "一贯", "一概", "万一", "两难", "两手", "三思", "一眼",
];
const CN_NUM_RE = /[零〇一二两三四五六七八九十百千万亿壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬億圓]/;

function maskWhitelist(text) {
  let s = String(text).replace(/\d+(?:\.\d+)?\s*(?:万亿|千万|百万|十万|万|亿|千|百)/g, " ");
  for (const w of CN_NUM_WHITELIST) {
    s = s.replaceAll(w, " ");
  }
  return s;
}

describe("V4.1 路演剧场（四轨规范 L001–L013 · 1:1 桌面原型 · 零内联 CSP）", () => {
  it("v4.1-show.html 与 stage 严格遵守无内联 CSP 且已纳入 hardenedStaticPages 安全头", () => {
    const html = read("web/chat/v4.1-show.html");
    expect(html).toContain('http-equiv="Content-Security-Policy"');
    expect(html).not.toMatch(/<style\b/i);
    expect(html).not.toMatch(/<script\b(?![^>]*\bsrc=)[^>]*>/i);
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/\sstyle\s*=/i);

    const stageSrc = read("web/chat/v4.1-show-stage.js");
    expect(stageSrc).not.toMatch(/\bstyle\s*:/i);
    expect(stageSrc).not.toMatch(/style\s*=\s*["']/i);
    expect(stageSrc).toContain("头像由人工智能生成");

    const httpSrc = read("src/adapters/demo/http.ts");
    expect(httpSrc).toContain('"v4.1-show.html"');
  });

  it("docs/v4.1-presentation.json 与 v4.1-show-data.js 逐句同源且满足字幕硬规范", () => {
    const spec = JSON.parse(read("docs/v4.1-presentation.json"));
    expect(spec.schema_version).toBe("1.0.0");
    expect(spec.tts_provider).toBe("cola");
    expect(spec.slides).toHaveLength(12);
    expect(SCENES).toHaveLength(12);
    expect(TEAM_MEMBERS).toHaveLength(8);
    expect(Object.keys(STEP_SHORT)).toHaveLength(26);
    expect(CORE_SLOGAN).toBe("让理赔服务有速度、更有温度");

    const specBeats = spec.slides.flatMap((sl) =>
      sl.beats.map((bt) => ({ slideId: sl.id, ...bt })),
    );
    const sceneLines = SCENES.flatMap((sc) =>
      sc.lines.map((ln) => ({ slideId: sc.slideId, ...ln })),
    );

    expect(sceneLines).toHaveLength(specBeats.length);
    for (let i = 0; i < specBeats.length; i++) {
      const b = specBeats[i];
      const l = sceneLines[i];
      expect(l.slideId).toBe(b.slideId);
      expect(l.id).toBe(b.id);
      expect(l.role).toBe(b.role);
      expect(l.subtitle).toBe(b.subtitle);
      expect(l.spoken).toBe(b.spoken);
      expect(l.text).toBe(b.subtitle);
      expect(l.beat).toBe(b.visual_cue);

      // L004: 宽度 <= 26，禁尾句号/逗号
      expect(visualWidth(l.subtitle), l.id).toBeLessThanOrEqual(26);
      expect(l.subtitle, l.id).not.toMatch(/[。，]$/);
      // L002: 字幕禁中文数字（白名单与阿拉伯量级除外）
      expect(maskWhitelist(l.subtitle), l.id).not.toMatch(CN_NUM_RE);
      // 零裸英文缩写
      expect(l.subtitle, l.id).not.toMatch(/[A-Za-z]{2,}/);
      expect(l.spoken, l.id).not.toMatch(/[A-Za-z]{2,}/);
    }

    const allSub = sceneLines.map((l) => l.subtitle).join("\n");
    expect(allSub).toContain(CORE_SLOGAN);
    expect(allSub).toContain("推修、返修");
  });

  it("L0–L6 开方阻尼停顿与 1.0× 总时长符合 presentation-production 契约", () => {
    expect(effectivePause("L1", 1.0)).toBe(0.4);
    expect(effectivePause("L1", 2.0)).toBe(0.283);
    expect(effectivePause("L4", 1.25)).toBe(0.894);
    expect(effectivePause("L5", 1.0)).toBe(1.8);
    expect(effectivePause("L6_head", 2.0)).toBe(0.3);

    const tl1 = buildDefaultTimeline(SCENES, BASE_CPS, 1.0);
    expect(tl1.cues).toHaveLength(84);
    expect(tl1.headSec).toBe(0.4);
    expect(tl1.tailSec).toBe(1.8);
    expect(tl1.totalDuration).toBeGreaterThanOrEqual(340);
    expect(tl1.totalDuration).toBeLessThanOrEqual(375);

    const tl2 = buildDefaultTimeline(SCENES, BASE_CPS, 2.0);
    expect(tl2.totalDuration).toBeLessThan(tl1.totalDuration);
    expect(tl2.tailSec).toBe(1.273);
  });

  it("幕 08–11 与导航外壳完整对齐最新版桌面交互原型（2026-12-22 21:35）", () => {
    const html = read("web/chat/v4.1-show.html");
    for (const token of [
      "left-nav-dock",
      "left-nav-trigger",
      "left-rail",
      "v41-view-switch",
      "v41-btn-prompter",
      "v41-sim-watermark",
    ]) {
      expect(html).toContain(token);
    }
    expect(html).not.toContain("v41-topbar");

    const stageSrc = read("web/chat/v4.1-show-stage.js");
    for (const cls of [
      "chat-avatar",
      "stage-dots",
      "milestone-rail",
      "tabbar",
      "pill-grid-4",
      "mat-pills",
      "proposal-pill",
      "sheet-panel",
      "msg-card-internal",
      "pre-report",
      "prompter-bar",
      "is-stopwatch",
      "管家端",
      "四层事实状态",
      "采纳率（批内合成）",
      "一键填入示例并提交（#01）",
    ]) {
      expect(stageSrc).toContain(cls);
    }
    expect(stageSrc).not.toContain("员工端");
  });

  it("四档推修提案均保留自主选择维修机构合规锁且不含敏感品牌名", () => {
    const FORBIDDEN_BRAND = "\u534e" + "\u5b89";
    expect(PROPOSAL_STYLES).toHaveLength(4);
    for (const st of PROPOSAL_STYLES) {
      expect(st.lockedClause).toContain("自主选择维修机构");
      expect(st.prefix).not.toContain(FORBIDDEN_BRAND);
    }
    const dataSrc = read("web/chat/v4.1-show-data.js");
    expect(dataSrc).not.toContain(FORBIDDEN_BRAND);
    const specSrc = read("docs/v4.1-presentation.json");
    expect(specSrc).not.toContain(FORBIDDEN_BRAND);
  });

  it("现役 v4-show.html 与 v4-show-media.js 未被覆盖改动", () => {
    const v4Html = read("web/chat/v4-show.html");
    expect(v4Html).toContain("ClaimAgent V4");
    const v4Media = read("web/chat/v4-show-media.js");
    expect(v4Media).toContain("v4-show-original.local.mp3");
  });
});
