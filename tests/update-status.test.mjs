import { describe, expect, it, vi } from "vitest";
import { refreshStatus } from "../scripts/update-status.mjs";

// 合成工作流回执，测试不依赖网络或本机登录态。
const sha = "a".repeat(40);
const ci = {
  path: ".github/workflows/ci.yml", event: "push", head_branch: "main", head_sha: sha,
  run_number: 2, run_attempt: 1, status: "completed", conclusion: "success",
};
const scan = { ...ci, path: ".github/workflows/sanitization.yml" };
const previous = { metrics: { lastDeploy: "2026-01-01", lastCi: "success", lastCiSha: "b".repeat(40) } };

function refresh(runs, { next = sha, total = runs.length } = {}) {
  let reads = 0;
  return refreshStatus(previous, "example/project", ([cmd, endpoint]) => {
    if (endpoint === "graphql") return { data: { repository: {
      issues: { totalCount: 0 }, pullRequests: { totalCount: 0 },
    } } };
    if (endpoint.endsWith("/branches/main")) return { commit: { sha: ++reads === 1 ? sha : next } };
    if (runs instanceof Error) throw runs;
    return { total_count: total, workflow_runs: runs };
  }).metrics;
}

describe("主干工作流状态", () => {
  it("同一提交的两项成功才显示通过，保留原部署日期", () => {
    expect(refresh([ci, scan])).toMatchObject({ lastCi: "success", lastCiSha: sha, lastDeploy: "2026-01-01" });
  });

  it.each([
    ["其他分支", { head_branch: "feature" }],
    ["旧提交", { head_sha: "b".repeat(40) }],
    ["同版本 PR", { event: "pull_request" }],
    ["同名工作流", { name: "CI", path: ".github/workflows/other.yml" }],
  ])("%s 的成功无法补齐缺失项", (_, mismatch) => {
    expect(refresh([scan, { ...ci, ...mismatch }]).lastCi).toBe("unknown");
  });

  it("主干失败不会被其他分支的成功覆盖", () => {
    expect(refresh([{ ...ci, head_branch: "feature" }, scan, { ...ci, conclusion: "failure" }]).lastCi).toBe("failure");
  });

  it("按工作流取最新运行及重跑，不能沿用旧的成功", () => {
    expect(refresh([scan, ci, { ...ci, run_number: 3, conclusion: "cancelled" }]).lastCi).toBe("cancelled");
    expect(refresh([ci, scan, { ...scan, run_attempt: 2, status: "queued" }]).lastCi).toBe("pending");
  });

  it("读取失败、记录不全或核验期间主干变化均清除旧结果", () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      for (const metrics of [
        refresh(new Error("offline")), refresh([ci, scan], { total: 3 }),
        refresh([ci, scan], { next: "c".repeat(40) }),
      ]) {
        expect(metrics).toMatchObject({ lastCi: "unknown", lastCiSha: null });
      }
    } finally {
      warn.mockRestore();
    }
  });
});

it("任务与 PR 查询异常时不把历史数量标为本次快照", () => {
  const warn = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const stale = { metrics: { openIssues: 10, openPRs: 5, lastCi: "success" } };
    const status = refreshStatus(stale, "example/project", () => { throw new Error("offline"); });
    expect(status.metrics).toMatchObject({ openIssues: null, openPRs: null, lastCi: "unknown", lastCiSha: null });
  } finally {
    warn.mockRestore();
  }
});

it("任务和 PR 显示完整数量，不受列表前 100 条限制", () => {
  const result = refreshStatus(previous, "example/project", ([cmd, endpoint]) => {
    if (cmd !== "api") return [];
    if (endpoint === "graphql") return { data: { repository: {
      issues: { totalCount: 201 }, pullRequests: { totalCount: 131 },
    } } };
    if (endpoint.endsWith("/branches/main")) return { commit: { sha } };
    return { total_count: 2, workflow_runs: [ci, scan] };
  });
  expect(result.metrics).toMatchObject({ openIssues: 201, openPRs: 131 });
});
