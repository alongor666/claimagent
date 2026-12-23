import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BASE_CPS,
  buildDefaultTimeline,
  CASE_META,
  CORE_SLOGAN,
  effectivePause,
  MGR_KPI_6,
  NBA_CASES,
  NEEDS_9,
  PROPOSAL_STYLES,
  SCENES,
  STEP_SHORT,
  SYNTH_BILL,
} from "../web/chat/v4.1-show-data.js";
import { resolveAutoLayout } from "../web/chat/v4.1-show-stage.js";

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
  "一致", "一定", "一般", "一起", "一旦", "一贯", "一概", "一键", "一线", "万一", "两难", "两手", "三思", "一眼",
];
const CN_NUM_RE = /[零〇一二两三四五六七八九十百千万亿壹贰貳叁參肆伍陆陸柒捌玖拾佰仟萬億圓]/;

function maskWhitelist(text) {
  let s = String(text).replace(/\d+(?:\.\d+)?\s*(?:万亿|千万|百万|十万|万|亿|千|百)/g, " ");
  for (const w of CN_NUM_WHITELIST) {
    s = s.replaceAll(w, " ");
  }
  return s;
}

describe("V4.1 三分钟纯实战剧场（深圳南山 SZ-02 29 步 · 渐进分屏 · 宽屏管理总控 · 零内联 CSP）", () => {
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
    expect(spec.slides).toHaveLength(6);
    expect(SCENES).toHaveLength(6);
    expect(Object.keys(STEP_SHORT)).toHaveLength(29);
    expect(CASE_META.caseId).toBe("SZ-02");
    expect(CORE_SLOGAN).toBe("让理赔服务有速度、更有温度");
    expect(NBA_CASES).toHaveLength(5);
    expect(NEEDS_9).toHaveLength(9);
    expect(MGR_KPI_6).toHaveLength(6);
    expect(SYNTH_BILL.payFlow).toBe("PAY-2026-8841");
    expect(SYNTH_BILL.receiptId).toBe("RCP-2026-0092");

    const specBeats = spec.slides.flatMap((sl) =>
      sl.beats.map((bt) => ({ slideId: sl.id, ...bt })),
    );
    const sceneLines = SCENES.flatMap((sc) =>
      sc.lines.map((ln) => ({ slideId: sc.slideId, ...ln })),
    );

    expect(sceneLines).toHaveLength(38);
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

      expect(visualWidth(l.subtitle), l.id).toBeLessThanOrEqual(26);
      expect(l.subtitle, l.id).not.toMatch(/[。，]$/);
      expect(maskWhitelist(l.subtitle), l.id).not.toMatch(CN_NUM_RE);
      expect(l.subtitle, l.id).not.toMatch(/[A-Za-z]{2,}/);
      expect(l.spoken, l.id).not.toMatch(/[A-Za-z]{2,}/);
      expect(l.spoken, l.id).not.toMatch(/[0-9０-９%％‰–—~～×¥]/);
      expect(l.spoken, l.id).not.toMatch(/水印|琥珀|毛玻璃|抽屉|镜头拉宽|红字秒表|切入宽屏|JSON/i);
      expect(l.subtitle, l.id).not.toMatch(/水印|琥珀|毛玻璃|抽屉|镜头拉宽|红字秒表|切入宽屏|JSON/i);
    }

    const allSub = sceneLines.map((l) => l.subtitle).join("\n");
    expect(allSub).toContain("有速度、更有温度");
    expect(allSub).toContain("改进一线服务能力");
  });

  it("L0–L6 开方阻尼停顿与 1.0× R1 舒展呼吸总时长精确对齐", () => {
    expect(effectivePause("L1", 1.0)).toBe(0.65);
    expect(effectivePause("L1", 2.0)).toBe(0.46);
    expect(effectivePause("L4", 1.25)).toBe(1.163);
    expect(effectivePause("L5", 1.0)).toBe(2.1);
    expect(effectivePause("L6_head", 2.0)).toBe(0.424);

    const tl1 = buildDefaultTimeline(SCENES, BASE_CPS, 1.0);
    expect(tl1.cues).toHaveLength(38);
    expect(tl1.headSec).toBe(0.6);
    expect(tl1.tailSec).toBe(2.2);
    expect(tl1.totalDuration).toBeGreaterThanOrEqual(220);
    expect(tl1.totalDuration).toBeLessThanOrEqual(240);
    expect(Math.abs(tl1.totalDuration - 230.423)).toBeLessThanOrEqual(0.05);

    const tl2 = buildDefaultTimeline(SCENES, BASE_CPS, 2.0);
    expect(tl2.totalDuration).toBeLessThan(tl1.totalDuration);
    expect(tl2.tailSec).toBe(1.556);
  });

  it("渐进分屏编排与最新版 29 步原型关键元素完备无遗漏", () => {
    expect(resolveAutoLayout("sz_report")).toBe("single-customer");
    expect(resolveAutoLayout("sz_report_card")).toBe("single-customer");
    expect(resolveAutoLayout("sz_pass")).toBe("single-customer");
    expect(resolveAutoLayout("sz_expand3")).toBe("stage");
    expect(resolveAutoLayout("sz_proposal_sheet")).toBe("stage");
    expect(resolveAutoLayout("sz_t2_settle")).toBe("stage");
    expect(resolveAutoLayout("sz_mgr_hub")).toBe("manager-hub");
    expect(resolveAutoLayout("sz_mgr_hub_needs")).toBe("manager-hub");
    expect(resolveAutoLayout("sz_credits")).toBe("stage");

    const html = read("web/chat/v4.1-show.html");
    for (const token of [
      "left-nav-dock",
      "left-nav-trigger",
      "left-rail",
      "v41-view-switch",
      'data-view="auto"',
      'data-view="manager-hub"',
      "v41-btn-prompter",
      "v41-sim-watermark",
    ]) {
      expect(html).toContain(token);
    }

    const stageSrc = read("web/chat/v4.1-show-stage.js");
    for (const token of [
      "report-card",
      "dispatch-card",
      "tracker-card",
      "sla-promise-card",
      "day-pill",
      "wide-stage",
      "kpi-6",
      "needs-9",
      "prompter-bar",
      "is-stopwatch",
      "milestone-rail",
      "管家端",
      "CLM-2026-SZ02",
      "PAY-2026-8841",
      "RCP-2026-0092",
    ]) {
      expect(stageSrc).toContain(token);
    }
    expect(stageSrc).not.toContain("员工端");
    expect(stageSrc).not.toMatch(/水印|琥珀内部卡|验真 JSON/);
  });

  it("四档推修提案均保留自主选择维修机构合规锁且不含敏感品牌名", () => {
    const FORBIDDEN_BRAND = "\u534e" + "\u5b89";
    expect(PROPOSAL_STYLES).toHaveLength(4);
    for (const st of PROPOSAL_STYLES) {
      expect(st.lockedClause).toContain("系统基于客户需求自动分配维修机构，全流程防止人工干预");
      expect(st.prefix).not.toContain(FORBIDDEN_BRAND);
    }
    expect(read("web/chat/v4.1-show-data.js")).not.toContain(FORBIDDEN_BRAND);
    expect(read("web/chat/v4.1-show-stage.js")).not.toContain(FORBIDDEN_BRAND);
    expect(read("docs/v4.1-presentation.json")).not.toContain(FORBIDDEN_BRAND);
  });

  it("现役 v4-show.html 与 v4-show-media.js 未被覆盖改动", () => {
    const v4Html = read("web/chat/v4-show.html");
    expect(v4Html).toContain("ClaimAgent V4");
    const v4Media = read("web/chat/v4-show-media.js");
    expect(v4Media).toContain("v4-show-original.local.mp3");
  });
});
