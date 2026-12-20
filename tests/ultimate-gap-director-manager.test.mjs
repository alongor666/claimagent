import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateDryRunRule, WORKBUDDY_CMD } from "../web/core/director-console.js";
import { route, checkAssessmentLock, checkPhoto, checkAcceptance, fuseLevel } from "../src/rules/engine.ts";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = rel => fs.readFileSync(path.join(rootDir, rel), "utf8");

describe("波次-2 · 导演台冻结规则对账、管理总控隐私清屏与报案渐进锁定", () => {
  test("evaluateDryRunRule 与 src/rules/engine.ts 边界值 100% 交叉一致", () => {
    for (const amount of [4999, 5000, 5001, 9999, 10000]) {
      const actual = evaluateDryRunRule({ amount });
      const engine = route({
        caseId: "SYNTH-1",
        reportedAt: "2026-12-20T10:00:00+08:00",
        estimatedAmount: amount,
        hasInjury: false,
        customerWantsOnsite: false,
        consentSelfService: true,
        riskFlags: [],
      });
      expect(actual.track).toBe(engine.track);
      expect(actual.ruleId).toBe(engine.ruleId);
    }

    for (const approved of [true, false]) {
      const actual = evaluateDryRunRule({ approved }).assessment;
      const engine = checkAssessmentLock(approved);
      expect(actual.effect).toBe(engine.effect);
      expect(actual.ruleId).toBe(engine.ruleId);
    }

    for (const photoAuthentic of [true, false]) {
      const actual = evaluateDryRunRule({ photoAuthentic }).photo;
      const engine = checkPhoto({ source: photoAuthentic ? "camera" : "gallery" });
      expect(actual.effect).toBe(engine.effect);
      expect(actual.ruleId).toBe(engine.ruleId);
    }

    for (const samePerson of [true, false]) {
      const actual = evaluateDryRunRule({ samePerson }).acceptance;
      const engine = checkAcceptance("A", samePerson ? "A" : "B", 2000, false);
      expect(actual.effect).toBe(engine.effect);
      expect(actual.ruleId).toBe(engine.ruleId);
    }

    for (const hours of [0, 2, 3, 17, 18, 24, 25, 30]) {
      expect(evaluateDryRunRule({ hours }).fuseLevel).toBe(fuseLevel(hours));
    }
  });

  test("WORKBUDDY_CMD 使用合法空格分隔参数，不含崩溃的 --mode=auto", () => {
    expect(WORKBUDDY_CMD).not.toContain("--mode=auto");
    expect(WORKBUDDY_CMD).toContain("--target local");
    expect(WORKBUDDY_CMD).toContain("--mode both");
    expect(WORKBUDDY_CMD).toContain("--pace demo");
    const tokens = WORKBUDDY_CMD.trim().split(/\s+/);
    const modeIdx = tokens.indexOf("--mode");
    expect(modeIdx).toBeGreaterThan(-1);
    expect(["desktop-3win", "stage-only", "both"]).toContain(tokens[modeIdx + 1]);
  });

  test("manager-live.js 清屏覆盖 Tab 2 复盘、含评论/缺口分栏且切 Tab 隐藏 #script-panel", () => {
    const live = read("web/chat/manager-live.js");
    expect(live).toContain('const recapBody = byId("recap-tab-body");');
    expect(live).toContain("if (recapBody) recapBody.replaceChildren();");
    expect(live).toContain("近期客户评论");
    expect(live).toContain("知识缺口样本");
    expect(live).toContain('if (scriptBox) scriptBox.hidden = target !== "live" || !scriptPanelVisible;');
    expect(live).toContain('panel.hidden = activeManagerTab !== "live";');

    const html = read("web/chat/manager-workspace.html");
    expect(html).toContain("manager-caliber-table");
    expect(html).toContain('href="manager-replay.html"');

    const css = read("web/chat/manager.css");
    expect(css).toContain("grid-template-columns: repeat(6, minmax(0, 1fr))");
    expect(css).toContain(".recap-split");
  });

  test("v3-desk.js 报案提交与安全勾选禁用联动，且快捷按钮为 type=button 并保留 403 链接", () => {
    const desk = read("web/chat/v3-desk.js");
    expect(desk).toContain("submit.disabled = reporting || !safetyConfirmedDraft;");
    expect(desk).toContain('const quickSubmit = el("button", "btn", "一键填入示例并提交");');
    expect(desk).toContain('quickSubmit.type = "button";');
    expect(desk).toContain('byId("connection-actions")');
    expect(desk).toContain("form.requestSubmit();");
  });
});
