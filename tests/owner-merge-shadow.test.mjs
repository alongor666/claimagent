// 全部为合成 GitHub 元数据。无平台调用。
import { expect, test } from "vitest";
import { evaluateOwnerHandoff } from "../scripts/owner-merge-shadow.mjs";

const head = "1".repeat(40);
const base = "2".repeat(40);
const evidenceDigest = "3".repeat(64);
const revision = "4".repeat(64);
const change = (filename, status = "modified") => ({ filename, status });

function fixture(files = [change("AGENTS.md")]) {
  return {
    intent: "owner-web",
    now: 120,
    policy: {
      repositoryId: 11, ownerId: 22, inventoryComplete: true, revision,
      paths: ["tool/loaded-guide.txt", "tool/launch.conf"],
      names: ["workspace-guide.txt"],
      directories: ["tool/directives"],
    },
    pr: {
      repositoryId: 11, number: 3, head, base, baseRef: "main", state: "OPEN", draft: false,
      changedFiles: files.length, files, authorId: 33, generation: 1,
      otherChecksPassed: true, autoMerge: false, mergeQueued: false,
      reviewReadComplete: true, evidenceCurrent: true, evidenceDigest,
      ownerReview: { id: 44, authorId: 22, authorType: "User", commit: head, state: "APPROVED", submittedAt: 110 },
    },
    receipt: {
      repositoryId: 11, number: 3, head, base, baseRef: "main", evidenceDigest,
      policyRevision: revision, generation: 1, reviewId: 44, openedAt: 100, expiresAt: 150,
    },
  };
}

test.each([
  change("AGENTS.md", "added"),
  change("docs/AGENTS.md"),
  change("src/sub/AGENTS.override.md", "removed"),
  change("tools/CLAUDE.md"),
  change("docs/GEMINI.md"),
  change(".github/copilot-instructions.md"),
  change(".github/instructions/browser.instructions.md"),
  change(".github/agents/assistant.agent.md"),
  change("web/.codex/config.toml"),
  change(".cursor/rules/readme.mdc"),
  change(".claude/settings.json"),
  change(".gemini/settings.json"),
  change("opencode.jsonc"),
  change("tool/loaded-guide.txt"),
  change("tool/launch.conf"),
  change("src/deep/workspace-guide.txt", "added"),
  change("tool/directives/nested/new-guide.txt", "added"),
  { ...change("doc.md", "renamed"), previous_filename: "docs/AGENTS.md" },
  { ...change("docs/AGENTS.override.md", "renamed"), previous_filename: "doc.md" },
  { ...change("tool/launch-point.conf", "renamed"), previous_filename: "tool/launch.conf" },
])("识别指令文件或加载入口差异 %j", file => {
  const input = fixture([file]);
  expect(evaluateOwnerHandoff(input)).toBe("shadow-ready");
  input.intent = "app-merge";
  expect(evaluateOwnerHandoff(input)).toBe("blocked");
});

test("常规变更交回既有事务", () => {
  const input = fixture([
    change("docs/how-to-use-agents.md"), change("src/server.ts"), change("tool/directives-copy/guide.txt"),
  ]);
  input.intent = "app-merge";
  delete input.receipt;
  expect(evaluateOwnerHandoff(input)).toBe("ordinary");
});

test("可信加载目录覆盖整个仓库时没有常规变更", () => {
  const input = fixture([change("docs/new-loaded-file.txt", "added")]);
  input.policy.directories = ["."];
  input.intent = "app-merge";
  expect(evaluateOwnerHandoff(input)).toBe("blocked");
});

test("候选加载配置和入口清单的内容不能排除可信来源登记的入口", () => {
  const input = fixture([
    { ...change("tool/launch.conf"), contents: "instructions = []" },
    change("tool/loaded-guide.txt", "removed"),
  ]);
  input.pr.policy = { paths: [], revision: "5".repeat(64), ownerId: 33 };
  input.pr.paths = [];
  expect(evaluateOwnerHandoff(input)).toBe("shadow-ready");
  input.pr.changedFiles = 1;
  for (const file of input.pr.files) {
    input.pr.files = [file];
    expect(evaluateOwnerHandoff(input)).toBe("shadow-ready");
    expect(evaluateOwnerHandoff({ ...input, intent: "app-merge" })).toBe("blocked");
  }
});

test.each(["app-merge", "owner-api", "merge-queue", "auto-merge", undefined])("受保护 PR 拒绝 %s 请求", intent => {
  expect(evaluateOwnerHandoff({ ...fixture(), intent })).toBe("blocked");
});

test.each([undefined, null])("缺少顶层证据 %s 时阻断", input => {
  expect(evaluateOwnerHandoff(input)).toBe("blocked");
});

test.each([
  ["不全的文件清单", input => input.pr.changedFiles++],
  ["重复文件名", input => {
    input.pr.files.push(input.pr.files[0]);
    input.pr.changedFiles++;
  }],
  ["不完整的改名", input => input.pr.files = [change("doc.md", "renamed")]],
  ["普通差异之后证据缺失", input => {
    input.pr.files = [change("regular.md"), null];
    input.pr.changedFiles = 2;
  }],
  ["识别范围未知", input => input.policy.inventoryComplete = false],
  ["可信加载目录清单缺失", input => delete input.policy.directories],
  ["可信清单无版本", input => delete input.policy.revision],
  ["所有者是 PR 作者", input => input.pr.authorId = input.policy.ownerId],
  ["非所有者批准", input => input.pr.ownerReview.authorId = 55],
  ["评审人为机器人", input => input.pr.ownerReview.authorType = "Bot"],
  ["评审被撤回", input => input.pr.ownerReview.state = "DISMISSED"],
  ["新的评审替代旧评审", input => input.pr.ownerReview.id++],
  ["评审读数不全", input => input.pr.reviewReadComplete = false],
  ["评审基于旧提交", input => input.pr.ownerReview.commit = base],
  ["评审早于取证轮次", input => input.pr.ownerReview.submittedAt = 99],
  ["评审时间与取证轮次开始时间相同", input => input.pr.ownerReview.submittedAt = input.receipt.openedAt],
  ["评审时间晚于当前时间", input => input.pr.ownerReview.submittedAt = 121],
  ["交接到期", input => input.now = input.receipt.expiresAt],
  ["另一 PR 共用同一提交", input => input.pr.number++],
  ["仓库改变", input => input.pr.repositoryId++],
  ["目标分支改变", input => input.pr.baseRef = "other"],
  ["候选推送并取得新评审", input => input.pr.head = input.pr.ownerReview.commit = "7".repeat(40)],
  ["基线改变", input => input.pr.base = "7".repeat(40)],
  ["生产证据摘要改变", input => input.pr.evidenceDigest = "7".repeat(64)],
  ["生产证据已失效", input => input.pr.evidenceCurrent = false],
  ["可信入口清单版本改变", input => input.policy.revision = "7".repeat(64)],
  ["当前取证轮次已被替代", input => input.pr.generation++],
  ["检查未通过", input => input.pr.otherChecksPassed = false],
  ["PR 已关闭", input => input.pr.state = "CLOSED"],
  ["PR 为草稿", input => input.pr.draft = true],
  ["已预约自动合并", input => input.pr.autoMerge = true],
  ["已进入合并队列", input => input.pr.mergeQueued = true],
  ["无交接记录", input => delete input.receipt],
])("阻断%s", (_, mutate) => {
  const input = fixture();
  mutate(input);
  expect(evaluateOwnerHandoff(input)).toBe("blocked");
});
