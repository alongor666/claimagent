#!/usr/bin/env node
/**
 * Refresh the public status page data from GitHub.
 *
 * - open issues / open PRs
 * - latest CI conclusion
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

const REPO = inferRepo();
const dryRun = process.argv.includes("--dry-run");

function gh(args) {
  const out = execFileSync("gh", args, { encoding: "utf-8" });
  return JSON.parse(out);
}

function count(kind) {
  try {
    const rows = gh([kind, "list", "--repo", REPO, "--state", "open", "--limit", "100", "--json", "number"]);
    return rows.length;
  } catch (err) {
    console.error(`跳过 ${kind}：${err.message.split("\n")[0]}`);
    return null;
  }
}

function latestCi() {
  try {
    const rows = gh(["run", "list", "--repo", REPO, "--limit", "1", "--json", "status,conclusion"]);
    const run = rows[0];
    if (!run) return null;
    return run.status === "completed" ? run.conclusion : run.status;
  } catch (err) {
    console.error(`跳过 CI：${err.message.split("\n")[0]}`);
    return null;
  }
}

const status = JSON.parse(fs.readFileSync(FILE, "utf-8"));
status.metrics = status.metrics || {};

const issues = count("issue");
const prs = count("pr");
const ci = latestCi();

if (issues !== null) status.metrics.openIssues = issues;
if (prs !== null) status.metrics.openPRs = prs;
if (ci) status.metrics.lastCi = ci;
status.metrics.lastDeploy = new Date().toISOString().slice(0, 10);
status.updatedAt = new Date().toISOString();

const text = JSON.stringify(status, null, 2) + "\n";
if (dryRun) {
  console.log(text);
} else {
  fs.writeFileSync(FILE, text, "utf-8");
  console.log(`updated ${FILE}`);
  console.log(`issues=${status.metrics.openIssues} prs=${status.metrics.openPRs} ci=${status.metrics.lastCi}`);
}
