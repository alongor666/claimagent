// Synthetic GitHub responses only. No GitHub access or real user data.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli, verify, verifyEvidence } from "../scripts/verify-pr.mjs";

const repo = "example/project";
const head = "a".repeat(40);
const merge = "b".repeat(40);
const user = login => ({ __typename: "User", login });
const group = (...nodes) => ({ nodes, totalCount: nodes.length });

function fixture(merged = false) {
  const sha = merged ? merge : head;
  const approval = { state: "APPROVED", author: user("peer"), commit: { oid: head } };
  const pr = {
    number: 3, headRefOid: head, baseRefName: "main", headRefName: "i/1", title: "synthetic",
    headRepository: { nameWithOwner: repo }, mergeCommit: { oid: merge }, state: merged ? "MERGED" : "OPEN",
    isDraft: false, mergeable: "MERGEABLE", author: user("author"), reviewDecision: "APPROVED",
    latestOpinionatedReviews: group(approval), commits: group({ commit: { oid: head, message: "test" } }),
    closingIssuesReferences: group({ repository: { nameWithOwner: repo }, state: "OPEN", number: 1 }),
    comments: group(), reviewThreads: group(), changedFiles: 1,
  };
  const files = [{ filename: "test.md" }];
  const success = { status: "completed", conclusion: "success" };
  const runs = ["ci", "sanitization"].map((file, i) => ({
    ...success, id: i + 1, run_attempt: 1, head_sha: sha, head_repository: { full_name: repo },
    path: `.github/workflows/${file}.yml`, head_branch: merged ? "main" : "i/1",
    event: merged ? "push" : "pull_request", pull_requests: [{ number: 3, head: { sha: head } }],
  }));
  const jobs = ["Typecheck, test and sanitize", "Scan for sensitive content"].map((name, i) => ({
    ...success, name, run_id: i + 1, run_attempt: 1, head_sha: sha,
    steps: (i ? ["Run sanitization scanner", "Scan commit range", ...(merged ? [] : ["Check PR policy"])]
      : ["Typecheck", "Unit tests", "Governance gate"]).map(name => ({ ...success, name })),
  }));
  let snapshots = 0;
  const state = { pr, approval, files, runs, jobs };
  state.read = async (...args) => {
    const [cmd, path] = args;
    if (cmd === "repo") return { nameWithOwner: repo };
    if (cmd !== "api") throw new Error(cmd);
    if (path === "graphql") {
      const pullRequest = ++snapshots > 1 && state.next ? state.next : pr;
      return { data: { repository: { pullRequest } } };
    }
    if (path.endsWith("/files?per_page=100")) return files;
    if (path.includes("/git/trees/")) return { truncated: false, tree: [{ path: "scripts/pr-policy.mjs" }] };
    if (path.includes("/actions/runs?") && path.endsWith("head_sha=" + sha)) {
      return { workflow_runs: runs, total_count: runs.length };
    }
    const id = path.match(/\/runs\/(\d+)\/attempts\/1\/jobs/);
    if (!id) throw new Error(path);
    return { jobs: [jobs[Number(id[1]) - 1]], total_count: 1 };
  };
  return state;
}

describe("read-only PR verification", () => {
  it("accepts an ordinary PR with no approval when both checks pass", async () => {
    const s = fixture();
    s.pr.reviewDecision = null;
    s.pr.latestOpinionatedReviews = group();
    expect(await verify(3, s.read)).toMatchObject({ sha: head, ok: true, merged: false });
  });
  it.each([
    ["stale", s => s.approval.commit.oid = merge],
    ["non-owner", s => s.approval.author = user("peer")],
    ["bot", s => s.approval.author.__typename = "Bot"],
  ])("rejects %s evidence for frozen files", async (_, mutate) => {
    const s = fixture();
    s.files[0].filename = "AGENTS.md";
    s.pr.title += " [policy-override]";
    s.approval.author = user("example");
    mutate(s);
    expect((await verify(3, s.read)).reasons).toContain("冻结文件缺少仓库所有者授权证据");
  });
  it.each([
    ["aggregate change request", s => s.pr.reviewDecision = "CHANGES_REQUESTED"],
    ["incomplete review decision", s => delete s.pr.reviewDecision],
    ["platform still requires review", s => s.pr.reviewDecision = "REVIEW_REQUIRED"],
    ["changes requested", s => s.pr.latestOpinionatedReviews = group(s.approval, { state: "CHANGES_REQUESTED" })],
    ["unresolved thread", s => s.pr.reviewThreads = group({ isResolved: false })],
    ["missing task", s => s.pr.closingIssuesReferences = group()],
    ["another repository's task", s => s.pr.closingIssuesReferences.nodes[0].repository.nameWithOwner = "other/repo"],
    ["draft", s => s.pr.isDraft = true],
    ["another PR's run", s => s.runs[0].pull_requests[0].number = 4],
    ["unrelated head", s => s.runs[0].head_sha = merge],
    ["newer run pending", s => s.runs.push({ ...s.runs[0], id: 9, status: "queued" })],
    ["stale job", s => s.jobs[0].run_attempt = 0],
    ["cancelled check", s => s.runs[1].conclusion = "cancelled"],
    ["skipped step", s => s.jobs[0].steps[1].conclusion = "skipped"],
    ["missing scanner", s => s.jobs[1].steps = []],
    ["missing policy", s => s.jobs[1].steps.pop()],
    ["missing commit scan", s => s.jobs[1].steps.splice(1, 1)],
    ["head changed", s => s.next = { ...s.pr, headRefOid: merge }],
  ])("blocks %s", async (_, mutate) => {
    const s = fixture();
    mutate(s);
    expect((await verify(3, s.read)).ok).toBe(false);
  });
  it("requires browser smoke only when included at the verified commit", async () => {
    const s = fixture();
    const read = (...args) => args[1].includes("/git/trees/")
      ? { truncated: false, tree: [{ path: "scripts/browser-smoke.mjs" }] } : s.read(...args);
    expect((await verify(3, read)).ok).toBe(false);
    s.jobs[0].steps.push({ name: "Browser smoke", status: "completed", conclusion: "success" });
    expect((await verify(3, read)).ok).toBe(true);
  });
  it("blocks a frozen rename until both marker and owner evidence exist", async () => {
    const s = fixture();
    s.files[0].previous_filename = "docs/governance/rules.md";
    expect((await verify(3, s.read)).reasons).toHaveLength(2);
    s.pr.title += " [policy-override]";
    expect((await verify(3, s.read)).reasons).toHaveLength(1);
    s.approval.author = user("example");
    expect((await verify(3, s.read)).ok).toBe(true);
    s.pr.author = user("example");
    s.pr.latestOpinionatedReviews = group();
    s.pr.reviewDecision = null;
    expect((await verify(3, s.read)).ok).toBe(true);
  });
  it("uses merge-base thresholds and ignores unrelated engine edits", async () => {
    const s = fixture();
    s.files[0] = { filename: "src/rules/engine.ts", status: "modified" };
    const base = "c".repeat(40);
    let changed = false;
    const read = (...args) => {
      if (args[1].includes("/compare/")) return { merge_base_commit: { sha: base } };
      if (args[1].includes("/contents/")) {
        const n = changed && args[1].endsWith(base) ? 2 : 1;
        const source = `export const THRESHOLDS = { test: ${n} } as const; // ${args[1]}`;
        return { encoding: "base64", content: Buffer.from(source).toString("base64") };
      }
      return s.read(...args);
    };
    expect((await verify(3, read)).ok).toBe(true);
    changed = true;
    expect((await verify(3, read)).ok).toBe(false);
  });
  it("refuses truncated comments and partial file lists", async () => {
    const s = fixture();
    s.pr.comments.totalCount = 101;
    await expect(verify(3, s.read)).rejects.toThrow("incomplete");
    s.pr.comments = group();
    s.pr.changedFiles = 2;
    await expect(verify(3, s.read)).rejects.toThrow("incomplete");
  });
  it("verifies only the exact merged commit's main push after merge", async () => {
    const s = fixture(true);
    s.pr.reviewDecision = "REVIEW_REQUIRED";
    expect(await verify(3, s.read)).toMatchObject({ sha: merge, ok: true, merged: true });
    s.runs[0].head_branch = "staging";
    expect((await verify(3, s.read)).ok).toBe(false);
  });
});

describe("PR evidence check in CI", () => {
  const expected = { repo, number: 3, head };

  function evidenceRead(s) {
    return (...args) => {
      if (args[0] !== "api" || args[1].includes("/actions/")) throw new Error("unexpected CI read");
      return s.read(...args);
    };
  }

  it("uses live PR evidence and never waits for its own workflow", async () => {
    const s = fixture();
    s.pr.reviewDecision = null;
    s.pr.latestOpinionatedReviews = group();
    expect(await verifyEvidence(expected, evidenceRead(s))).toMatchObject({ sha: head, ok: true });
  });

  it.each([
    ["task link", s => s.pr.closingIssuesReferences = group()],
    ["review discussion", s => s.pr.reviewThreads = group({ isResolved: false })],
    ["changes requested", s => s.pr.reviewDecision = "CHANGES_REQUESTED"],
    ["draft", s => s.pr.isDraft = true],
    ["frozen marker", s => {
      s.files[0].filename = "AGENTS.md";
      s.pr.author = user("example");
    }],
    ["frozen authorization", s => {
      s.files[0].filename = "AGENTS.md";
      s.pr.title += " [policy-override]";
    }],
    ["evidence changes during read", s => s.next = { ...s.pr, reviewThreads: group({ isResolved: false }) }],
  ])("blocks missing or invalid %s", async (_, mutate) => {
    const s = fixture();
    mutate(s);
    expect(await verifyEvidence(expected, evidenceRead(s))).toMatchObject({ ok: false });
  });

  it("blocks stale workflow events and PRs already merged", async () => {
    expect(await verifyEvidence({ ...expected, head: merge }, evidenceRead(fixture())))
      .toMatchObject({ ok: false });
    expect(await verifyEvidence(expected, evidenceRead(fixture(true)))).toMatchObject({ ok: false });
  });

  it("fails closed when the file list is incomplete", async () => {
    const s = fixture();
    s.pr.changedFiles = 2;
    await expect(verifyEvidence(expected, evidenceRead(s))).rejects.toThrow("incomplete evidence");
  });
});


describe("PR evidence CLI", () => {
  it.each([
    ["passing evidence", head, false, 0, /PASS/],
    ["stale head", merge, false, 1, /提交与工作流事件不一致/],
    ["incomplete files", head, true, 2, /无法完整读取 GitHub 证据/],
    ["invalid SHA", "invalid", false, 2, /用法/],
  ])("reports %s with a meaningful exit status", async (_, sha, incomplete, code, message) => {
    const s = fixture();
    if (incomplete) s.pr.changedFiles = 2;
    const output = [];
    const io = {
      log: (...args) => output.push(args.join(" ")),
      error: (...args) => output.push(args.join(" ")),
    };
    expect(await runCli(["--evidence-only", "3", sha, repo], s.read, io)).toBe(code);
    expect(output.join("\n")).toMatch(message);
  });
});

describe("PR evidence CLI entry", () => {
  it("returns usage exit 2 through the real process boundary", () => {
    const script = fileURLToPath(new URL("../scripts/verify-pr.mjs", import.meta.url));
    const result = spawnSync(process.execPath, [script, "--evidence-only", "invalid"], {
      encoding: "utf8",
      timeout: 5000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/用法/);
  });
});

describe("PR merge status CLI", () => {
  const passedChecks = [
    { name: "Typecheck, test and sanitize", status: "COMPLETED", conclusion: "SUCCESS" },
    { name: "Scan for sensitive content", status: "COMPLETED", conclusion: "SUCCESS" },
  ];
  it.each([
    ["BLOCKED", [], 1, "待通过必需检查：Typecheck, test and sanitize、Scan for sensitive content"],
    ["BEHIND", passedChecks, 1, "分支落后于主干"],
    ["DIRTY", passedChecks, 1, "分支与主干有合并冲突"],
    ["BLOCKED", [passedChecks[0]], 1, "待通过必需检查：Scan for sensitive content"],
    ["CLEAN", passedChecks, 0, "GitHub 合并状态 CLEAN"],
  ])("reports %s with required checks", async (mergeStateStatus, statusCheckRollup, code, message) => {
    const pr = {
      number: 3, state: "OPEN", isDraft: false, baseRefName: "main", headRefOid: head, mergeStateStatus,
      statusCheckRollup,
    };
    const output = [];
    const io = { log: line => output.push(line), error: line => output.push(line) };
    const read = async (command, action) => {
      if (command === "repo" && action === "view") return { nameWithOwner: repo };
      if (command === "pr" && action === "view") return pr;
      throw new Error("unexpected command");
    };
    expect(await runCli(["--merge-status", "3"], read, io)).toBe(code);
    expect(output.join("\n")).toContain(message);
  });
});
