// 示例/合成数据单测：核验终极版 3 层信息重力单栏工作台、浅色毛玻璃回归、AI 三风格与内嵌待办契约
import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = rel => fs.readFileSync(path.join(rootDir, rel), "utf8");

describe("终极版 · 3 层信息重力单栏工作台（AUQ A1 / A3）", () => {
  test("A1: 彻底回退 PR #311 深靛蓝与琥珀黄边框，恢复 Apple 浅色毛玻璃与克制 #0071E3 脉冲并支持 .theme-dark", () => {
    const mobileCss = read("web/chat/mobile.css");
    const v3Css = read("web/chat/v3.css");
    const proposalCss = read("web/core/proposal-bar.css");
    const layoutCss = read("web/chat/claim-role-layout.css");

    for (const css of [mobileCss, v3Css, proposalCss]) {
      expect(css.toLowerCase()).not.toContain("#1e1b4b");
      expect(css.toLowerCase()).not.toContain("#312e81");
      expect(css.toLowerCase()).not.toContain("#1e3a8a");
      expect(css.toLowerCase()).not.toContain("#fbbf24");
      expect(css).not.toContain("251 191 36");
    }

    expect(mobileCss).toContain(".stage-bar--single");
    expect(mobileCss).toContain("var(--ca-bg-elevated, rgba(255, 255, 255, 0.82))");
    expect(mobileCss).toContain("rgba(0, 113, 227, 0.34)");
    expect(mobileCss).toContain(".theme-dark .stage-bar--single");

    expect(v3Css).toContain("var(--ca-accent-adjuster, #0071E3)");
    expect(v3Css).toContain("rgba(0, 113, 227, 0.42)");
    expect(v3Css).toContain(".theme-dark .v4-step-deck");

    // 保留单列像素几何硬锁定公式
    expect(layoutCss).toContain("--claim-stage-gap: 30px");
    expect(layoutCss).toContain("calc((100% - 4 * var(--claim-stage-gap)) / 3)");
  });

  test("A1: 完整保留 PR #311 在 mobile.js 中的自动滚底与阶段/步骤变更脉冲触发逻辑", () => {
    const mobileJs = read("web/chat/mobile.js");
    expect(mobileJs).toContain("let lastStageLabel = null;");
    expect(mobileJs).toContain("let lastCurrentSubstep = null;");
    expect(mobileJs).toContain("const stageLabelChanged = stageLabel !== lastStageLabel;");
    expect(mobileJs).toContain('stage.classList.add("v4-stage-pulse");');
    expect(mobileJs).toContain("const stepDeckChanged = currentSubstep !== lastCurrentSubstep;");
    expect(mobileJs).toContain('tasks.querySelector(".v4-step-btn--active")?.classList.add("v4-step-pulse");');
    expect(mobileJs).toContain("if (changed || prior?.stage !== state.stage || stageLabelChanged || stepDeckChanged) showLatest();");
  });

  test("A3 Layer 0: ≥58% 对话流保底、客户 7 段圆点、极简 3/4 图标 TabBar 与完整二级功能收进「更多」Sheet", () => {
    const mobileCss = read("web/chat/mobile.css");
    const mobileJs = read("web/chat/mobile.js");

    expect(mobileCss).toMatch(/\.stream:not\(\[hidden\]\)\s*\{[^}]*58%/);
    expect(mobileCss).toContain(".tabbar--customer { grid-template-columns: repeat(3, minmax(0, 1fr)); }");
    expect(mobileCss).toContain(".tabbar--adjuster { grid-template-columns: repeat(4, minmax(0, 1fr)); }");
    expect(mobileCss).toMatch(/\.shortcuts \.btn\s*\{[^}]*min-height:\s*4[468]px/);

    expect(mobileJs).toContain('if (role === "customer") progress.id = "cust-dots";');
    for (const label of ['label: "会话"', 'label: "账单"', 'label: "找人工"', 'label: "提案"', 'label: "工单"', 'label: "质检"', 'label: "更多"']) {
      expect(mobileJs).toContain(label);
    }
    // 「更多」Sheet 保留全部二级能力，零能力丢失
    for (const secondary of [
      "查看我的案件",
      "补传资料",
      "知识参考与规则",
      "四层事实与推修备料",
      "材料质检",
      "岗位预警",
      "进度与时间 ›",
      "合成资料",
      "评价本次服务",
      "刷新本案",
    ]) {
      expect(mobileJs).toContain(secondary);
    }
  });

  test("A3 Layer 1: 悬浮提案胶囊空态隐藏 + 栏内提案 Sheet + AI 三风格改写真实契约与幂等 requestId", () => {
    const proposalJs = read("web/core/proposal-bar.js");
    const mobileJs = read("web/chat/mobile.js");
    const mobileCss = read("web/chat/mobile.css");

    expect(mobileCss).toContain(".proposal-panel__count");
    expect(mobileCss).toContain(".tabbar__badge");
    expect(mobileJs).toContain('overlay.open({ title: "协同建议提案", content, view: "proposal", opener })');
    expect(mobileJs).toContain('proposalPanel.hidden = columnMode === "inbox" || !hasActiveProposal;');
    expect(mobileJs).toContain('action: "rewriteDraft", text: proposal.suggestedBody, style');

    expect(proposalJs).toContain('["polish", "专业稳重"]');
    expect(proposalJs).toContain('["warmer", "温暖安抚"]');
    expect(proposalJs).toContain('["shorter", "简明直接"]');
    expect(proposalJs).toContain("采纳并发送给客户");
    expect(proposalJs).toContain("确认驳回");
    expect(proposalJs).toContain("stableRequestId(key)");
    expect(proposalJs).toContain("![408, 425, 429].includes(error.status)");
    expect(proposalJs).toContain("guardrailVerdict?.ruleIds?.length");
  });

  test("A3: 管家端内嵌「本案 / 待办」分段切换与单栏 NBA 队列复用 nba-inbox.js", () => {
    const mobileJs = read("web/chat/mobile.js");
    const deskJs = read("web/chat/v3-desk.js");

    expect(mobileJs).toContain('import { renderNbaInboxItem, sortByNbaPriority } from "./core/nba-inbox.js";');
    expect(mobileJs).toContain('headerRight = el("div", "case-inbox-switch");');
    expect(mobileJs).toContain('modeCaseBtn = el("button", "case-inbox-switch__btn", "本案");');
    expect(mobileJs).toContain('modeInboxBtn = el("button", "case-inbox-switch__btn", "待办");');
    expect(mobileJs).toContain("sortByNbaPriority(inboxApi.getRooms() || [])");

    expect(deskJs).toContain("getRooms: () => rows");
    expect(deskJs).toContain("selectRoom: roomId =>");
    expect(deskJs).toContain("onRoomsChange: listener =>");
    expect(deskJs).toContain("await open(r, session, leave, inboxApi);");
  });

  test("CSP 安全边界：无新增 inline style，且原 mention-palette 关闭按钮已迁入 CSS 类", () => {
    const mobileJs = read("web/chat/mobile.js");
    const proposalJs = read("web/core/proposal-bar.js");
    const deskJs = read("web/chat/v3-desk.js");

    expect(mobileJs).not.toContain("palClose.style");
    expect(mobileJs).not.toContain('style="');
    expect(proposalJs).not.toContain(".style.");
    expect(proposalJs).not.toContain('style="');
    expect(deskJs).not.toContain('style="');
  });
});
