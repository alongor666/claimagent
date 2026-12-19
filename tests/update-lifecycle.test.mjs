import { describe, expect, it, vi } from "vitest";
import { buildLifecycleData, OFFLINE_FILES, renderOfflineSuite, renderStandaloneHtml } from "../scripts/update-lifecycle.mjs";

const sha = "a".repeat(40);
const ciRun = {
  path: ".github/workflows/ci.yml",
  event: "push",
  head_branch: "main",
  head_sha: sha,
  run_number: 5,
  run_attempt: 1,
  status: "completed",
  conclusion: "success",
};
const scanRun = { ...ciRun, path: ".github/workflows/sanitization.yml" };

const manifest = {
  gates: [
    { id: "g1", issue: 195, title: "门禁一" },
    { id: "g2", issue: 196, title: "门禁二" },
  ],
  uxItems: [
    { id: "P1-1", kind: "pr_fix", issue: 298, pr: 297 },
    { id: "P2-1", kind: "main_fix", issue: null, pr: 295 },
    { id: "P1-2", kind: "policy_keep", issue: null, pr: null },
    { id: "P2-2", kind: "backlog", issue: null, pr: null },
  ],
};

function makeQuery({
  runs = [ciRun, scanRun],
  issueStates = { 195: "OPEN", 196: "OPEN", 298: "OPEN" },
  prStates = { 297: "OPEN", 295: "MERGED" },
  mergedPrs = [
    {
      number: 295,
      title: "feat(portal): 收敛门面",
      merged_at: "2026-12-19T10:59:29Z",
      merge_commit_sha: sha,
      html_url: "https://github.com/example/claimagent/pull/295",
    },
    {
      number: 290,
      title: "closed unmerged",
      merged_at: null,
      html_url: "https://github.com/example/claimagent/pull/290",
    },
  ],
} = {}) {
  return ([, endpoint]) => {
    if (endpoint === "graphql") {
      return {
        data: {
          repository: {
            issues: { totalCount: 12 },
            pullRequests: { totalCount: 3 },
            i195: { number: 195, state: issueStates[195], title: "g1", closedAt: issueStates[195] === "CLOSED" ? "2026-12-20T01:00:00Z" : null },
            i196: { number: 196, state: issueStates[196], title: "g2", closedAt: null },
            i298: { number: 298, state: issueStates[298], title: "ux", closedAt: null },
            p297: { number: 297, state: prStates[297], title: "fix", mergedAt: prStates[297] === "MERGED" ? "2026-12-20T02:00:00Z" : null },
            p295: { number: 295, state: prStates[295], title: "portal", mergedAt: "2026-12-19T10:59:29Z" },
          },
        },
      };
    }
    if (endpoint.endsWith("/branches/main")) {
      return {
        commit: {
          sha,
          commit: { message: "feat: 主干提交\n\ndetail", committer: { date: "2026-12-19T10:59:29Z" } },
        },
      };
    }
    if (endpoint.includes("/actions/runs")) {
      return { total_count: runs.length, workflow_runs: runs };
    }
    if (endpoint.includes("/pulls?")) {
      return mergedPrs;
    }
    throw new Error(`unexpected endpoint: ${endpoint}`);
  };
}

describe("生命周期看板快照构建", () => {
  it("正常汇总主干 CI、验收门、UX PR 状态及已合并 PR（排除未合并项）", () => {
    const data = buildLifecycleData({
      manifest,
      repo: "example/claimagent",
      query: makeQuery(),
      now: () => "2026-12-19T12:00:00.000Z",
    });

    expect(data.main).toMatchObject({ sha, shortSha: "aaaaaaa", ci: "success", message: "feat: 主干提交" });
    expect(data.counts).toEqual({ openIssues: 12, openPRs: 3, gatesClosed: 0, gatesTotal: 2 });
    expect(data.mergedPrs).toHaveLength(1);
    expect(data.mergedPrs[0].number).toBe(295);
    expect(data.uxStatuses.find(u => u.id === "P1-1")).toMatchObject({ state: "open_pr", label: "PR 待合入" });
    expect(data.uxStatuses.find(u => u.id === "P2-1")).toMatchObject({ state: "merged", label: "主干已合入" });
    expect(data.uxStatuses.find(u => u.id === "P1-2")).toMatchObject({ state: "policy_keep", label: "规范维持" });
    expect(data.evidence).toBeNull();
  });

  it("门禁 Issue 关闭且 UX PR 合并后自动翻转计数与标签", () => {
    const data = buildLifecycleData({
      manifest,
      repo: "example/claimagent",
      query: makeQuery({
        issueStates: { 195: "CLOSED", 196: "OPEN", 298: "CLOSED" },
        prStates: { 297: "MERGED", 295: "MERGED" },
      }),
      evidence: { source: "ci", wallClockMs: 68342.4, stepsCount: 26, checksTotal: 17, pageErrors: 0, testedSha: sha },
    });

    expect(data.counts.gatesClosed).toBe(1);
    expect(data.gates[0].state).toBe("CLOSED");
    expect(data.uxStatuses.find(u => u.id === "P1-1")).toMatchObject({ state: "merged", label: "PR 已合入" });
    expect(data.evidence).toMatchObject({ wallClockMs: 68342, stepsCount: 26, pageErrors: 0, testedSha: sha });
  });

  it("主干 CI 失败如实标红，绝不沿用绿色", () => {
    const data = buildLifecycleData({
      manifest,
      repo: "example/claimagent",
      query: makeQuery({ runs: [{ ...ciRun, conclusion: "failure" }, scanRun] }),
    });
    expect(data.main.ci).toBe("failure");
  });

  it("API 读取异常时 fail-closed 返回 null / unknown", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const data = buildLifecycleData({
        manifest,
        repo: "example/claimagent",
        query: () => { throw new Error("network down"); },
      });
      expect(data.main).toMatchObject({ sha: null, shortSha: null, ci: "unknown" });
      expect(data.counts).toEqual({ openIssues: null, openPRs: null, gatesClosed: null, gatesTotal: 2 });
      expect(data.mergedPrs).toBeNull();
      expect(data.gates.every(g => g.state === "UNKNOWN")).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});

describe("离线单文件注入", () => {
  it("安全转义 </script> 防止脚本标签逃逸", () => {
    const html = renderStandaloneHtml({
      templateHtml: "<html><body><!-- LIFECYCLE_BOOTSTRAP_SLOT --></body></html>",
      manifest: { title: "测试</script><script>alert(1)</script>" },
      data: { schemaVersion: 1 },
    });
    expect(html).not.toContain("</script><script>");
    expect(html).toContain("\\u003c/script>");
    expect(html).toContain('id="lifecycle-bootstrap"');
  });

  it("模板缺少注入槽位时直接抛错", () => {
    expect(() => renderStandaloneHtml({ templateHtml: "<html></html>", manifest: {}, data: {} }))
      .toThrow("模板缺少注入槽位");
  });

  it("离线三件套生成完整双向互链、保留 hash 片段并剥离门户探针", () => {
    const suite = renderOfflineSuite({
      navHtml: '<html lang="zh-CN"><body><a href="../status/lifecycle.html#screen=parts">局部</a><a href="../status/#screen=phases">阶段</a><script src="../portal-link.js" type="module"></script></body></html>',
      lifecycleHtml: '<html lang="zh-CN"><body><a href="../nav/">总导航</a><a href="index.html">动态</a><!-- LIFECYCLE_BOOTSTRAP_SLOT --></body></html>',
      statusHtml: '<html lang="zh-CN"><body><a href="../nav/">总导航</a><a href="lifecycle.html#screen=experience">体验</a><!-- STATUS_BOOTSTRAP_SLOT --><script src="../portal-link.js" type="module"></script></body></html>',
      manifest: { title: "测试</script>" },
      lifecycleData: { schemaVersion: 1 },
      statusData: { progress: 95 },
    });
    expect(Object.keys(suite).sort()).toEqual(Object.values(OFFLINE_FILES).sort());
    expect(suite[OFFLINE_FILES.nav]).toContain(`./${OFFLINE_FILES.lifecycle}#screen=parts`);
    expect(suite[OFFLINE_FILES.nav]).toContain(`./${OFFLINE_FILES.status}#screen=phases`);
    expect(suite[OFFLINE_FILES.nav]).not.toContain("portal-link.js");
    expect(suite[OFFLINE_FILES.lifecycle]).toContain(`./${OFFLINE_FILES.nav}`);
    expect(suite[OFFLINE_FILES.lifecycle]).toContain(`./${OFFLINE_FILES.status}`);
    expect(suite[OFFLINE_FILES.lifecycle]).toContain("\\u003c/script>");
    expect(suite[OFFLINE_FILES.status]).toContain(`./${OFFLINE_FILES.lifecycle}#screen=experience`);
    expect(suite[OFFLINE_FILES.status]).not.toContain("portal-link.js");
  });
});
