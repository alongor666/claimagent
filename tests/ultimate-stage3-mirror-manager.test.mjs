import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateDryRunRule } from "../web/core/director-console.js";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = rel => fs.readFileSync(path.join(rootDir, rel), "utf8");

describe("Stage 3 · 三端镜像决策透视、管理总控合四为一与 ⌘K 导演控制台（纯单测）", () => {
  test("evaluateDryRunRule 精确覆盖 4999 / 5000 / 5001 / 10000 阈值与 R4/R8/R3/三级熔断（对齐 frozen 引擎）", () => {
    expect(evaluateDryRunRule({ amount: 4999 })).toMatchObject({ track: "self_service", ruleId: "D9_SELF_SERVICE", simulatedWatermark: false });
    expect(evaluateDryRunRule({ amount: 5000 })).toMatchObject({ track: "self_service", ruleId: "D9_SELF_SERVICE" });
    expect(evaluateDryRunRule({ amount: 5001 })).toMatchObject({ track: "onsite", ruleId: "D9_FORCED_ONSITE" });
    expect(evaluateDryRunRule({ amount: 10000 })).toMatchObject({ track: "major", ruleId: "R5_MAJOR_CASE" });
    expect(evaluateDryRunRule({ approved: true }).assessment).toMatchObject({ effect: "allow", ruleId: "R4_ASSESSMENT_LOCK" });
    expect(evaluateDryRunRule({ approved: false }).assessment).toMatchObject({ effect: "deny", ruleId: "R4_ASSESSMENT_LOCK" });
    expect(evaluateDryRunRule({ photoAuthentic: true }).photo).toMatchObject({ effect: "allow", ruleId: "R8_IMAGE_SOURCE" });
    expect(evaluateDryRunRule({ photoAuthentic: false }).photo).toMatchObject({ effect: "deny", ruleId: "R8_IMAGE_SOURCE" });
    expect(evaluateDryRunRule({ samePerson: false }).acceptance).toMatchObject({ effect: "allow", ruleId: "R3_ACCEPTANCE_SEPARATION" });
    expect(evaluateDryRunRule({ samePerson: true }).acceptance).toMatchObject({ effect: "deny", ruleId: "R3_ACCEPTANCE_SEPARATION" });

    expect(evaluateDryRunRule({ hours: 0 })).toMatchObject({ fuseLevel: "none", simulatedWatermark: false });
    expect(evaluateDryRunRule({ hours: 3 })).toMatchObject({ fuseLevel: "L1", simulatedWatermark: true });
    expect(evaluateDryRunRule({ hours: 18 })).toMatchObject({ fuseLevel: "L2", simulatedWatermark: true });
    expect(evaluateDryRunRule({ hours: 24 })).toMatchObject({ fuseLevel: "L2", simulatedWatermark: true });
    expect(evaluateDryRunRule({ hours: 25 })).toMatchObject({ fuseLevel: "L3", simulatedWatermark: true });
    expect(evaluateDryRunRule({ hours: 30 })).toMatchObject({ fuseLevel: "L3", hours: 30, simulatedWatermark: true });
  });

  test("v5-mirror 保持 LEASE_MS=3000、支持静默重验与 destroy 清理", () => {
    const mirror = read("web/chat/v5-mirror.js");
    expect(mirror).toContain("const LEASE_MS = 3000;");
    expect(mirror).toContain("function silentRevalidate()");
    expect(mirror).toContain("destroy()");
    expect(mirror).toContain("removeEventListener");
  });

  test("v5-show 使用轻量 view=scope、北京时间、评论/缺口分栏与空态引导卡", () => {
    const html = read("web/chat/v5-show.html");
    expect(html).toContain('id="v5-empty-guide"');
    expect(html).toContain("同屏演练");
    expect(html).toContain("实时复盘");
    expect(html).toContain("只读");
    expect(html).not.toMatch(/\sstyle="/);

    const css = read("web/chat/v5-show.css");
    expect(css).toContain(".v5-empty-guide");
    expect(css).toContain(".v5-empty-steps");

    const v5 = read("web/chat/v5-show.js");
    expect(v5).toContain("api/v3/quality?view=scope");
    expect(v5).toContain('timeZone: "Asia/Shanghai"');
    expect(v5).toContain("近期客户评论");
    expect(v5).toContain("知识缺口样本");
    expect(v5).toContain("#v5-empty-guide");
    expect(v5).toContain("syncEmptyGuide");
    expect(v5).not.toMatch(/\.style\./);
  });

  test("manager-board 使用 batchToken；manager-live 统一四维评分、安安建议、asOf 单调与 401/403 停轮询", () => {
    const board = read("web/chat/manager-board.js");
    expect(board).toContain("batchToken");
    expect(board).not.toContain("item.batch === choose()?.batch");
    expect(board).toContain("authStopped = true");

    const live = read("web/chat/manager-live.js");
    expect(live).toContain('const dimensions = ["关怀", "掌控感", "速度", "便捷"]');
    expect(live).toContain("安安建议");
    expect(live).not.toContain("精灵建议");
    expect(live).toContain("demoDirect");
    expect(live).toContain("response.asOf < lastAsOf");
    expect(live).toContain("authStopped = true");
  });

  test("claim-role-layout.css 单栏像素公式未变动", () => {
    const layout = read("web/chat/claim-role-layout.css");
    expect(layout).toContain("--claim-stage-gap: 30px");
    expect(layout).toContain("calc((100% - 4 * var(--claim-stage-gap)) / 3)");
  });
});
