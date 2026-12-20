import { describe, expect, test, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { proposalCategoryLabel } from "../web/core/proposal-bar.js";
import { deriveSingleCaseStepView } from "../web/chat/v4-single-case-steps.js";

vi.mock("../web/chat/client.js", () => ({ el: vi.fn() }));

const { measureCases } = await import("../web/chat/v3-quality.js");
const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("Stage 2 · Apple 极简 Design Token 与统一单列办理引擎（纯单测）", () => {
  test("统一四维评分标签为 关怀 / 掌控感 / 速度 / 便捷", () => {
    const res = measureCases([
      { events: [{ key: "good", at: 100 }], escalations: [], answerStats: { delivered: 0, draft: 0, fallback: 0, expired: 0 }, ratings: [5, 4, 3, 2] },
    ], 200);
    expect(res.scores.map(([label]) => label)).toEqual(["关怀", "掌控感", "速度", "便捷"]);
  });

  test("unexpectedHandover 文案不再与服务端锁态矛盾", () => {
    const view = deriveSingleCaseStepView({
      role: "adjuster",
      state: {
        singleCase: {},
        joined: true,
        intake: "joined",
        contactStatus: "confirmed",
        handover: true,
        events: [{ key: "reported", at: 100 }, { key: "firstReply", at: 200 }, { key: "human", at: 300 }],
        messages: [],
        intakeMaterials: { documents: {} },
        proposals: [],
        actions: [],
      },
    });
    expect(view.guard).toBe("unexpected_handover");
    expect(view.waitingReason).toContain("人工接管");
    expect(view.waitingReason).not.toContain("查勘/定损门禁已暂停");
  });

  test("proposalCategoryLabel 映射已知与未知提案分类", () => {
    expect(proposalCategoryLabel("repair_referral")).toContain("推返修推荐");
    expect(proposalCategoryLabel("custom_cat")).toBe("custom_cat");
    expect(proposalCategoryLabel(undefined)).toBe("协同提案");
  });

  test("Design Tokens 与单列像素公式契约未被破坏", () => {
    const tokens = fs.readFileSync(path.join(rootDir, "web/core/design-tokens.css"), "utf8");
    const v3Html = fs.readFileSync(path.join(rootDir, "web/chat/v3.html"), "utf8");
    const liveHtml = fs.readFileSync(path.join(rootDir, "web/chat/live.html"), "utf8");
    const layout = fs.readFileSync(path.join(rootDir, "web/chat/claim-role-layout.css"), "utf8");

    expect(tokens).toContain("#F5F5F7");
    expect(tokens).toContain(".theme-dark");
    expect(v3Html).toContain("core/design-tokens.css");
    expect(liveHtml).toContain("core/design-tokens.css");
    expect(layout).toContain("--claim-stage-gap: 30px");
    expect(layout).toContain("calc((100% - 4 * var(--claim-stage-gap)) / 3)");
  });
});
