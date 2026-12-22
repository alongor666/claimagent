import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  buildDefaultTimeline,
  CORE_SLOGAN,
  PROPOSAL_STYLES,
  SCENES,
  STEP_SHORT,
  TEAM_MEMBERS,
} from "../web/chat/v4.1-show-data.js";

const read = (path) => readFileSync(path, "utf8");

describe("V4.1 路演剧场（1:1 对齐桌面原型 · 三层创新 · 零内联 CSP）", () => {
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

  it("剧本正本采用新核心 Slogan、涵盖 12 幕 47 条台词、口播零裸英文缩写且时长落在 6 分钟目标窗", () => {
    expect(CORE_SLOGAN).toBe("让理赔服务有速度、更有温度");
    expect(SCENES).toHaveLength(12);
    expect(TEAM_MEMBERS).toHaveLength(8);
    expect(Object.keys(STEP_SHORT)).toHaveLength(26);

    const tl = buildDefaultTimeline();
    expect(tl.cues).toHaveLength(47);
    expect(tl.totalDuration).toBeGreaterThanOrEqual(340);
    expect(tl.totalDuration).toBeLessThanOrEqual(380);

    const allText = tl.cues.map((c) => c.text).join("\n");
    expect(allText).toContain(CORE_SLOGAN);
    expect(allText).toContain("推修、返修");
    for (const cue of tl.cues) {
      expect(cue.text).not.toMatch(/[A-Za-z]{2,}/);
    }
  });

  it("幕 08–11 完整包含桌面原型 1:1 核心视觉类", () => {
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
    ]) {
      expect(stageSrc).toContain(cls);
    }
  });

  it("四档推修提案均保留自主选择维修机构合规锁且不含敏感品牌名", () => {
    expect(PROPOSAL_STYLES).toHaveLength(4);
    for (const st of PROPOSAL_STYLES) {
      expect(st.lockedClause).toContain("自主选择维修机构");
      expect(st.prefix).not.toContain("华安");
    }
    const dataSrc = read("web/chat/v4.1-show-data.js");
    expect(dataSrc).not.toContain("华安");
  });

  it("现役 v4-show.html 与 v4-show-media.js 未被覆盖改动", () => {
    const v4Html = read("web/chat/v4-show.html");
    expect(v4Html).toContain("ClaimAgent V4");
    const v4Media = read("web/chat/v4-show-media.js");
    expect(v4Media).toContain("v4-show-original.local.mp3");
  });
});
