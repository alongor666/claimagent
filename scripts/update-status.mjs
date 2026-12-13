#!/usr/bin/env node
/**
 * Refresh the public status page data from GitHub.
 *
 * - open issues / open PRs
 * - main commit and both required push workflows
 * - updatedAt
 *
 * Phases and announcements stay manual: edit web/status/status.json.
 *
 * Usage:
 *   node scripts/update-status.mjs
 *   node scripts/update-status.mjs --dry-run
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "web", "status", "status.json");
function inferRepo() {
  if (process.env.GITHUB_REPO) return process.env.GITHUB_REPO;
  const out = execFileSync("gh", ["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"], {
    encoding: "utf-8",
  }).trim();
  if (!out) throw new Error("无法推断仓库，请设置 GITHUB_REPO");
  return out;
}

function gh(args) {
  const out = execFileSync("gh", args, { encoding: "utf-8" });
  return JSON.parse(out);
}

function summarize(runs, sha) {
  const results = ["ci.yml", "sanitization.yml"].map(file => {
    const [latest] = runs.filter(run =>
      run.path === `.github/workflows/${file}` && run.event === "push" &&
      run.head_branch === "main" && run.head_sha === sha
    ).sort((a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt);
    if (!latest) return "unknown";
    if (latest.status !== "completed") return "pending";
    return latest.conclusion || "unknown";
  });
  if (results.includes("failure")) return "failure";
  return results.find(result => result !== "success") ?? "success";
}

export function refreshStatus(status, repo, query = gh) {
  // A refresh is not a deployment. Never carry a previous green result across a failed read.
  const metrics = { ...status.metrics, lastCi: "unknown", lastCiSha: null };
  const [owner, name] = repo.split("/");
  try {
    const result = query(["api", "graphql", "-f", "owner=" + owner, "-f", "name=" + name, "-f",
      `query=query($owner:String!, $name:String!) {
        repository(owner:$owner, name:$name) {
          issues(states:OPEN) { totalCount }
          pullRequests(states:OPEN) { totalCount }
        }
      }`]);
    const { issues, pullRequests } = result.data.repository;
    if (result.errors?.length || ![issues.totalCount, pullRequests.totalCount]
        .every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error("记录不全");
    metrics.openIssues = issues.totalCount;
    metrics.openPRs = pullRequests.totalCount;
  } catch {
    console.error("任务与 PR 数量未核实");
    metrics.openIssues = null;
    metrics.openPRs = null;
  }
  const readMain = () => query(["api", `repos/${repo}/branches/main`]).commit.sha;
  try {
    const sha = readMain();
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("主干提交无效");
    const { total_count, workflow_runs } = query(["api",
      `repos/${repo}/actions/runs?branch=main&event=push&head_sha=${sha}&per_page=100`]);
    if (workflow_runs.length !== total_count) throw new Error("工作流记录不完整");
    if (readMain() !== sha) throw new Error("核验期间主干已更新");
    metrics.lastCiSha = sha;
    metrics.lastCi = summarize(workflow_runs, sha);
  } catch (err) {
    console.error(`主干 CI 未核实：${err.message.split("\n")[0]}`);
  }
  return { ...status, metrics, updatedAt: new Date().toISOString() };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const status = refreshStatus(JSON.parse(fs.readFileSync(FILE, "utf-8")), inferRepo());
  const text = JSON.stringify(status, null, 2) + "\n";
  if (process.argv.includes("--dry-run")) {
    process.stdout.write(text);
  } else {
    fs.writeFileSync(FILE, text, "utf-8");
    console.log(`updated ${FILE}`);
    console.log(`issues=${status.metrics.openIssues} prs=${status.metrics.openPRs} ci=${status.metrics.lastCi}`);
  }
}
