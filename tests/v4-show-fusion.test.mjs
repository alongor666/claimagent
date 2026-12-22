import { readFileSync } from "node:fs";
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
  });
});
