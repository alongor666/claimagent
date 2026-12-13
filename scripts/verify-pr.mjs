#!/usr/bin/env node
// Read-only verification. Never post a review, merge, or change repository settings.
import { execFile } from "node:child_process";
import { isDeepStrictEqual, promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { isFrozen, thresholds } from "./pr-policy.mjs";

const run = promisify(execFile);
async function gh(...args) {
  const { stdout } = await run("gh", args, { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 });
  return JSON.parse(stdout);
}

const query = `query($owner:String!, $repo:String!, $number:Int!) {
  repository(owner:$owner, name:$repo) {
    pullRequest(number:$number) {
      number state isDraft title baseRefName baseRefOid headRefName headRefOid changedFiles
      headRepository { nameWithOwner } mergeCommit { oid } mergeable reviewDecision
      author { login __typename }
      closingIssuesReferences(first:100) { totalCount nodes { number state repository { nameWithOwner } } }
      reviewThreads(first:100) { totalCount nodes { isResolved } }
      comments(first:100) { totalCount nodes { id updatedAt } }
      latestOpinionatedReviews(first:100) { totalCount nodes { state author { login __typename } commit { oid } } }
      commits(first:100) { totalCount nodes { commit { oid message } } }
    }
  }
}`;

function complete(nodes, count) {
  if (!Array.isArray(nodes) || nodes.length !== count || nodes.some(n => !n)) {
    throw new Error("incomplete evidence");
  }
  return nodes;
}

// Bound each connection and refuse partial results, including hidden or unavailable data.
function all({ nodes, totalCount }) {
  return complete(nodes, totalCount);
}

async function frozenChanges(api, pr, files) {
  const engine = "src/rules/engine.ts";
  for (const file of complete(files, pr.changedFiles)) {
    if (!file.filename) throw new Error("incomplete file");
    if (file.previous_filename && isFrozen(file.previous_filename)) return true;
    if (!isFrozen(file.filename)) continue;
    if (file.filename !== engine || file.status !== "modified") return true;
    // Use the same three-dot comparison as GitHub's PR file list.
    const comparison = await api(`compare/${pr.baseRefOid}...${pr.headRefOid}?per_page=1`);
    const read = async sha => {
      if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("invalid commit");
      const blob = await api(`contents/${engine}?ref=${sha}`);
      if (blob.encoding !== "base64") throw new Error("incomplete source");
      return thresholds(Buffer.from(blob.content, "base64").toString("utf8"));
    };
    const [before, after] = await Promise.all([read(comparison.merge_base_commit.sha), read(pr.headRefOid)]);
    if (!before || before !== after) return true;
  }
  return false;
}

function reviewBlockers(repo, pr, frozen) {
  const reasons = [];
  if (pr.state !== "OPEN" || pr.isDraft !== false || pr.mergeable !== "MERGEABLE") {
    reasons.push("PR 未就绪、存在冲突或合并状态未知");
  }
  if (!all(pr.closingIssuesReferences).some(i => i.repository.nameWithOwner === repo && i.state === "OPEN")) {
    reasons.push("缺少本仓有效的待关闭任务");
  }
  all(pr.comments);
  if (all(pr.reviewThreads).some(t => t.isResolved !== true)) reasons.push("仍有未解决评审讨论");
  const reviews = all(pr.latestOpinionatedReviews);
  if (reviews.some(r => r.state === "CHANGES_REQUESTED")) reasons.push("仍有修改请求");
  const approvals = reviews.filter(r => r.state === "APPROVED" && r.commit?.oid === pr.headRefOid &&
    r.author?.__typename === "User" && r.author.login && r.author.login !== pr.author.login);
  if (!approvals.length || pr.reviewDecision !== "APPROVED") reasons.push("缺少当前提交的独立人类批准");
  const commits = all(pr.commits);
  if (commits.at(-1)?.commit.oid !== pr.headRefOid) throw new Error("inconsistent head");
  if (frozen) {
    const marker = "[policy-override]";
    const marked = pr.title.includes(marker) || commits.some(c => c.commit.message.includes(marker));
    const owner = repo.split("/")[0];
    const authorized = (pr.author.__typename === "User" && pr.author.login === owner) ||
      approvals.some(r => r.author.login === owner);
    if (!marked) reasons.push("冻结文件缺少 [policy-override] 标记");
    if (!authorized) reasons.push("冻结文件缺少仓库所有者授权证据");
  }
  return reasons;
}

const workflows = [
  ["ci.yml", "Typecheck, test and sanitize", ["Typecheck", "Unit tests", "Governance gate"]],
  ["sanitization.yml", "Scan for sensitive content", ["Run sanitization scanner"]],
];

function successful(item) {
  return item.status === "completed" && item.conclusion === "success";
}

async function checkRuns(pr, sha, runs, paths, getJobs) {
  const merged = pr.state === "MERGED";
  const matches = complete(runs.workflow_runs, runs.total_count).filter(r =>
    r.head_sha === sha && (merged ? r.event === "push" && r.head_branch === "main" :
      r.event === "pull_request" && r.head_branch === pr.headRefName &&
      r.head_repository?.full_name === pr.headRepository.nameWithOwner &&
      r.pull_requests.some(p => p.number === pr.number && p.head.sha === sha)));
  return Promise.all(workflows.map(async ([file, name, steps]) => {
    const latest = matches.filter(r => r.path === `.github/workflows/${file}`).sort((a, b) => b.id - a.id)[0];
    if (!latest || !successful(latest)) return { name, ok: false, id: latest?.id };
    const data = await getJobs(latest.id, latest.run_attempt);
    const jobs = complete(data.jobs, data.total_count).filter(j => j.name === name);
    if (file === "ci.yml" && paths.has("scripts/browser-smoke.mjs")) steps = [...steps, "Browser smoke"];
    if (file === "sanitization.yml" && paths.has("scripts/pr-policy.mjs")) {
      steps = [...steps, "Scan commit range"];
      if (!merged) steps.push("Check PR policy");
    }
    const [job] = jobs;
    const ok = jobs.length === 1 && successful(job) && job.head_sha === sha &&
      job.run_id === latest.id && job.run_attempt === latest.run_attempt &&
      steps.every(step => job.steps.some(s => s.name === step && successful(s)));
    return { name, ok, id: latest.id };
  }));
}

export async function verify(number, read = gh) {
  const { nameWithOwner: repo } = await read("repo", "view", "--json", "nameWithOwner");
  const [owner, name] = repo.split("/");
  const api = path => read("api", `repos/${repo}/${path}`);
  const snapshot = async () => {
    const result = await read("api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`,
      "-f", `repo=${name}`, "-F", `number=${number}`);
    const pr = result.data.repository.pullRequest;
    if (result.errors?.length || pr.number !== number || pr.baseRefName !== "main" ||
        !["OPEN", "MERGED"].includes(pr.state)) throw new Error("invalid pull request");
    return pr;
  };

  const pr = await snapshot();
  const merged = pr.state === "MERGED";
  const sha = merged ? pr.mergeCommit.oid : pr.headRefOid;
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error("invalid commit");
  const getRuns = () => api(`actions/runs?per_page=100&event=${merged ? "push" : "pull_request"}&head_sha=${sha}`);
  const [runs, files, tree] = await Promise.all([
    getRuns(), merged ? [] : api(`pulls/${number}/files?per_page=100`),
    api(`git/trees/${sha}?recursive=1`),
  ]);
  if (tree.truncated !== false) throw new Error("incomplete tree");
  const paths = new Set(tree.tree.map(f => f.path));
  const reasons = merged ? [] : reviewBlockers(repo, pr, await frozenChanges(api, pr, files));
  const checks = await checkRuns(pr, sha, runs, paths, (id, attempt) =>
    api(`actions/runs/${id}/attempts/${attempt}/jobs?per_page=100`));
  const [after, latest] = await Promise.all([snapshot(), getRuns()]);
  const version = response => complete(response.workflow_runs, response.total_count)
    .map(r => [r.id, r.run_attempt, r.status, r.conclusion]).sort(([a], [b]) => a - b);
  if (!isDeepStrictEqual(pr, after) || !isDeepStrictEqual(version(runs), version(latest))) {
    reasons.push("验收期间 PR 或工作流发生变化，请重新核验");
  }
  return { repo, number, sha, merged, checks, reasons, ok: !reasons.length && checks.every(c => c.ok) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [flag, value, ...extra] = process.argv.slice(2);
  if (flag !== "--pr" || extra.length || !/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    console.error("用法：node scripts/verify-pr.mjs --pr <正整数>");
    process.exitCode = 2;
  } else {
    try {
      const result = await verify(Number(value));
      console.log(`${result.repo} #${result.number} ${result.sha}`);
      console.log(result.merged ? "仅核验合并后主干检查，不追认此前审批" : "合并前只读核验，严重问题仍需人工确认");
      for (const c of result.checks) console.log(`${c.ok ? "PASS" : "BLOCKED"} ${c.name} (${c.id ?? "未找到运行"})`);
      for (const reason of result.reasons) console.log("BLOCKED", reason);
      console.log(result.ok ? "PASS" : "BLOCKED");
      if (!result.ok) process.exitCode = 1;
    } catch {
      console.error("BLOCKED 无法完整读取 GitHub 证据，请检查仓库、PR 状态、登录权限及读数范围");
      process.exitCode = 2;
    }
  }
}
