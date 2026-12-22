#!/usr/bin/env node
/**
 * Build dynamic snapshot JSON for the minimalist lifecycle board from GitHub,
 * and optionally bundle an offline self-contained HTML file.
 *
 * Usage:
 *   node scripts/update-lifecycle.mjs
 *   node scripts/update-lifecycle.mjs --dry-run
 *   node scripts/update-lifecycle.mjs --evidence path/to/evidence.json
 *   node scripts/update-lifecycle.mjs --no-fetch --bundle out/lifecycle.html
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_FILE = path.join(ROOT, "web", "status", "lifecycle-manifest.json");
const DATA_FILE = path.join(ROOT, "web", "status", "lifecycle-data.json");
const TEMPLATE_FILE = path.join(ROOT, "web", "status", "lifecycle.html");
const STATUS_DATA_FILE = path.join(ROOT, "web", "status", "status.json");
const STATUS_TEMPLATE_FILE = path.join(ROOT, "web", "status", "index.html");
const NAV_TEMPLATE_FILE = path.join(ROOT, "web", "nav", "index.html");
const BOOTSTRAP_SLOT = "<!-- LIFECYCLE_BOOTSTRAP_SLOT -->";
const STATUS_BOOTSTRAP_SLOT = "<!-- STATUS_BOOTSTRAP_SLOT -->";

export const OFFLINE_FILES = {
  nav: "ClaimAgent-总导航.html",
  lifecycle: "ClaimAgent-三端全生命周期与体验导览.html",
  status: "ClaimAgent-项目动态.html",
};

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

function summarizeCi(runs, sha) {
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

function normalizeEvidence(raw) {
  if (!raw || typeof raw !== "object") return null;
  const wallClockMs = Number(raw.wallClockMs);
  const stepsCount = Number(raw.stepsCount);
  const checksTotal = Number(raw.checksTotal);
  const pageErrors = Number(raw.pageErrors);
  return {
    source: typeof raw.source === "string" && raw.source.trim() ? raw.source.trim() : "evidence-file",
    wallClockMs: Number.isFinite(wallClockMs) && wallClockMs >= 0 ? Math.round(wallClockMs) : null,
    stepsCount: Number.isSafeInteger(stepsCount) && stepsCount >= 0 ? stepsCount : null,
    checksTotal: Number.isSafeInteger(checksTotal) && checksTotal >= 0 ? checksTotal : null,
    pageErrors: Number.isSafeInteger(pageErrors) && pageErrors >= 0 ? pageErrors : null,
    testedSha: typeof raw.testedSha === "string" && /^[0-9a-f]{7,40}$/i.test(raw.testedSha)
      ? raw.testedSha.toLowerCase()
      : null,
    capturedAt: typeof raw.capturedAt === "string" && Number.isFinite(Date.parse(raw.capturedAt))
      ? new Date(raw.capturedAt).toISOString()
      : null,
  };
}

function collectNumbers(manifest) {
  const issueSet = new Set();
  const prSet = new Set();
  for (const gate of manifest.gates ?? []) {
    if (Number.isSafeInteger(gate.issue) && gate.issue > 0) issueSet.add(gate.issue);
  }
  for (const item of manifest.uxItems ?? []) {
    if (Number.isSafeInteger(item.issue) && item.issue > 0) issueSet.add(item.issue);
    if (Number.isSafeInteger(item.pr) && item.pr > 0) prSet.add(item.pr);
  }
  return {
    issues: [...issueSet].sort((a, b) => a - b),
    prs: [...prSet].sort((a, b) => a - b),
  };
}

function resolveUxStatus(item, issueMap, prMap) {
  if (item.kind === "policy_keep") return { state: "policy_keep", label: "规范维持" };
  if (item.kind === "boundary_keep") return { state: "boundary_keep", label: "边界暂不改" };
  if (item.kind === "backlog") return { state: "backlog", label: "后续排期" };
  if (item.kind === "main_fix") {
    const prState = item.pr ? prMap.get(item.pr)?.state : null;
    if (prState === "MERGED" || prState === null) return { state: "merged", label: "主干已合入" };
    return { state: "pending", label: `PR ${prState}` };
  }
  if (item.kind === "pr_fix") {
    const prState = item.pr ? prMap.get(item.pr)?.state : null;
    const issueState = item.issue ? issueMap.get(item.issue)?.state : null;
    if (prState === "MERGED") return { state: "merged", label: "PR 已合入" };
    if (issueState === "CLOSED") return { state: "closed", label: "任务已关闭" };
    if (prState === "OPEN") return { state: "open_pr", label: "PR 待合入" };
    return { state: "unknown", label: "状态待核实" };
  }
  return { state: "unknown", label: "待核实" };
}

export function buildLifecycleData({
  manifest,
  repo,
  query = gh,
  evidence = null,
  now = () => new Date().toISOString(),
}) {
  const [owner, name] = repo.split("/");
  const { issues: trackedIssues, prs: trackedPrs } = collectNumbers(manifest);

  let openIssues = null;
  let openPRs = null;
  const issueMap = new Map();
  const prMap = new Map();
  let trackersVerified = false;

  try {
    const issueFields = trackedIssues
      .map(n => `i${n}: issue(number: ${n}) { number state title closedAt }`)
      .join("\n        ");
    const prFields = trackedPrs
      .map(n => `p${n}: pullRequest(number: ${n}) { number state title mergedAt url }`)
      .join("\n        ");
    const result = query([
      "api",
      "graphql",
      "-f", `owner=${owner}`,
      "-f", `name=${name}`,
      "-f", `query=query($owner:String!, $name:String!) {
        repository(owner:$owner, name:$name) {
          issues(states:OPEN) { totalCount }
          pullRequests(states:OPEN) { totalCount }
          ${issueFields}
          ${prFields}
        }
      }`,
    ]);
    const repoData = result?.data?.repository;
    if (result?.errors?.length || !repoData) throw new Error("GraphQL 响应不完整");
    const oi = repoData.issues?.totalCount;
    const op = repoData.pullRequests?.totalCount;
    if (![oi, op].every(n => Number.isSafeInteger(n) && n >= 0)) throw new Error("计数无效");
    openIssues = oi;
    openPRs = op;
    for (const n of trackedIssues) {
      const node = repoData[`i${n}`];
      if (node && typeof node.state === "string") {
        issueMap.set(n, { number: n, state: node.state, title: node.title ?? "", closedAt: node.closedAt ?? null });
      }
    }
    for (const n of trackedPrs) {
      const node = repoData[`p${n}`];
      if (node && typeof node.state === "string") {
        prMap.set(n, {
          number: n,
          state: node.state,
          title: node.title ?? "",
          mergedAt: node.mergedAt ?? null,
          url: node.url ?? null,
        });
      }
    }
    trackersVerified = true;
  } catch (err) {
    console.error(`Issue/PR 状态未核实：${String(err.message ?? err).split("\n")[0]}`);
  }

  let mainSha = null;
  let mainMessage = null;
  let mainDate = null;
  let lastCi = "unknown";

  const readMain = () => query(["api", `repos/${repo}/branches/main`]);
  try {
    const branch = readMain();
    const sha = branch?.commit?.sha;
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error("主干提交无效");
    const { total_count, workflow_runs } = query([
      "api",
      `repos/${repo}/actions/runs?branch=main&event=push&head_sha=${sha}&per_page=100`,
    ]);
    if (!Array.isArray(workflow_runs) || workflow_runs.length !== total_count) {
      throw new Error("工作流记录不完整");
    }
    if (readMain()?.commit?.sha !== sha) throw new Error("核验期间主干已更新");
    mainSha = sha;
    mainMessage = String(branch?.commit?.commit?.message ?? "").split("\n")[0] || null;
    mainDate = branch?.commit?.commit?.committer?.date ?? null;
    lastCi = summarizeCi(workflow_runs, sha);
  } catch (err) {
    console.error(`主干 CI 未核实：${String(err.message ?? err).split("\n")[0]}`);
  }

  let mergedPrs = null;
  try {
    const pulls = query([
      "api",
      `repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=30`,
    ]);
    if (!Array.isArray(pulls)) throw new Error("PR 列表无效");
    mergedPrs = pulls
      .filter(pr => Boolean(pr.merged_at))
      .sort((a, b) => Date.parse(b.merged_at) - Date.parse(a.merged_at))
      .slice(0, 12)
      .map(pr => ({
        number: pr.number,
        title: String(pr.title ?? ""),
        mergedAt: pr.merged_at,
        mergeCommitSha: typeof pr.merge_commit_sha === "string" ? pr.merge_commit_sha.slice(0, 7) : null,
        url: typeof pr.html_url === "string" ? pr.html_url : `https://github.com/${repo}/pull/${pr.number}`,
      }));
  } catch (err) {
    console.error(`已合并 PR 未核实：${String(err.message ?? err).split("\n")[0]}`);
  }

  const gates = (manifest.gates ?? []).map(gate => {
    const node = issueMap.get(gate.issue);
    return {
      id: gate.id,
      issue: gate.issue,
      state: node?.state ?? "UNKNOWN",
      closedAt: node?.closedAt ?? null,
      url: `https://github.com/${repo}/issues/${gate.issue}`,
    };
  });
  const gatesVerified = trackersVerified && gates.every(g => g.state === "OPEN" || g.state === "CLOSED");
  const gatesClosed = gatesVerified ? gates.filter(g => g.state === "CLOSED").length : null;

  const uxStatuses = (manifest.uxItems ?? []).map(item => {
    const resolved = resolveUxStatus(item, issueMap, prMap);
    const prNode = item.pr ? prMap.get(item.pr) : null;
    const issueNode = item.issue ? issueMap.get(item.issue) : null;
    return {
      id: item.id,
      state: resolved.state,
      label: resolved.label,
      prState: prNode?.state ?? null,
      issueState: issueNode?.state ?? null,
      url: item.pr
        ? `https://github.com/${repo}/pull/${item.pr}`
        : item.issue
          ? `https://github.com/${repo}/issues/${item.issue}`
          : null,
    };
  });

  return {
    schemaVersion: 1,
    repo,
    updatedAt: now(),
    main: {
      sha: mainSha,
      shortSha: mainSha ? mainSha.slice(0, 7) : null,
      message: mainMessage,
      committedAt: mainDate,
      ci: lastCi,
    },
    counts: {
      openIssues,
      openPRs,
      gatesClosed,
      gatesTotal: gates.length,
    },
    gates,
    uxStatuses,
    mergedPrs,
    evidence: normalizeEvidence(evidence),
  };
}

function escapeJsonForHtml(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function stripPortalLoader(html) {
  return html.replace(/\s*<script src="\.\.\/portal-link\.js" type="module"><\/script>/g, "");
}

function markOfflineBundle(html) {
  return html.replace("<html lang=\"zh-CN\">", "<html lang=\"zh-CN\" data-offline-bundle=\"true\">");
}

function markOfflineSuite(html) {
  return html.replace("data-offline-bundle=\"true\"", "data-offline-bundle=\"true\" data-offline-suite=\"true\"");
}

export function inlineLocalStylesheets(html, baseDir) {
  if (!baseDir) return html;
  const resolvedBase = path.resolve(baseDir);
  return html.replace(
    /<link\s+rel="stylesheet"\s+href="([^"]+)"\s*\/?>/gi,
    (match, href) => {
      if (/^(https?:)?\/\//i.test(href) || href.startsWith("data:")) return match;
      const target = path.resolve(resolvedBase, href);
      if (!target.startsWith(path.resolve(ROOT) + path.sep) || !fs.existsSync(target)) return match;
      const css = fs.readFileSync(target, "utf-8").replace(/<\/style/gi, "<\\/style");
      return `<style data-inlined-href="${href}">\n${css}\n</style>`;
    },
  );
}

let cachedEsbuild = null;

function loadEsbuild() {
  if (cachedEsbuild) return cachedEsbuild;
  // 仅在打包引用本地 nav-app.js 的离线总导航页时惰性解析 tsx 锁定的 esbuild，
  // 保证无 node_modules 的 status.yml 快照任务零外部依赖。
  const req = createRequire(import.meta.url);
  const tsxReq = createRequire(req.resolve("tsx"));
  cachedEsbuild = tsxReq("esbuild");
  return cachedEsbuild;
}

function bundleLocalModuleToIife(target, src) {
  const esbuild = loadEsbuild();
  const result = esbuild.buildSync({
    absWorkingDir: ROOT,
    entryPoints: [target],
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    write: false,
    metafile: true,
    legalComments: "none",
    logLevel: "silent",
  });
  if (!result.outputFiles || result.outputFiles.length !== 1) {
    throw new Error(`离线打包 ${src} 必须生成单一脚本产物`);
  }
  const outputEntries = Object.values(result.metafile?.outputs ?? {});
  const externalImports = outputEntries.flatMap(entry =>
    (entry.imports ?? []).filter(item => item.external),
  );
  if (externalImports.length > 0) {
    const list = [...new Set(externalImports.map(item => item.path))].join(", ");
    throw new Error(`离线打包 ${src} 含未内联外部依赖：${list}`);
  }
  const code = result.outputFiles[0].text;
  if (/\bimport\.meta\b/.test(code)) {
    throw new Error(`离线打包 ${src} 产物不得包含 import.meta`);
  }
  const safeCode = code.replace(/<\/script/gi, "<\\/script");
  return `<script data-inlined-src="${src}">\n${safeCode}\n</script>`;
}

export function inlineNavAppBundle(html, baseDir) {
  if (!baseDir) return html;
  const resolvedBase = path.resolve(baseDir);
  const rootPrefix = path.resolve(ROOT) + path.sep;
  return html.replace(
    /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']([^"']+)["'])[^>]*>\s*<\/script>/gi,
    (match, src) => {
      if (/^(https?:)?\/\//i.test(src) || src.startsWith("data:")) return match;
      const cleanSrc = src.split(/[?#]/, 1)[0];
      if (!/(?:^|\/)nav-app\.js$/i.test(cleanSrc)) return match;
      const target = path.resolve(resolvedBase, cleanSrc);
      if (!target.startsWith(rootPrefix) || !fs.existsSync(target)) {
        throw new Error(`离线打包无法解析本地脚本入口：${src}`);
      }
      return bundleLocalModuleToIife(target, src);
    },
  );
}

export function inlineLocalScripts(html, baseDir) {
  if (!baseDir) return html;
  const resolvedBase = path.resolve(baseDir);
  const rootPrefix = path.resolve(ROOT) + path.sep;
  return html.replace(
    /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']([^"']+)["'])[^>]*>\s*<\/script>/gi,
    (match, src) => {
      if (/^(https?:)?\/\//i.test(src) || src.startsWith("data:")) return match;
      const cleanSrc = src.split(/[?#]/, 1)[0];
      const target = path.resolve(resolvedBase, cleanSrc);
      if (!target.startsWith(rootPrefix) || !fs.existsSync(target)) return match;
      const js = fs.readFileSync(target, "utf-8");
      // 含相对 import/export 的模块脚本自动经 esbuild 打包为单文件 IIFE，避免离线 file:// CORS 断链
      if (/\b(?:import|export)\b[\s\S]*?\bfrom\s+["'](?:\.|\/)|\bimport\s*\(/.test(js)) {
        return bundleLocalModuleToIife(target, src);
      }
      const safeJs = js.replace(/<\/script/gi, "<\\/script");
      return `<script type="module" data-inlined-src="${src}">\n${safeJs}\n</script>`;
    },
  );
}

export function syncStatusFromLifecycle(status, lifecycleData) {
  if (!status || typeof status !== "object") throw new Error("status 快照无效");
  if (!lifecycleData || typeof lifecycleData !== "object") throw new Error("lifecycle 快照无效");
  const prevMetrics = status.metrics && typeof status.metrics === "object" ? status.metrics : {};
  const counts = lifecycleData.counts && typeof lifecycleData.counts === "object" ? lifecycleData.counts : {};
  const main = lifecycleData.main && typeof lifecycleData.main === "object" ? lifecycleData.main : {};
  const metrics = {
    ...prevMetrics,
    openIssues: Number.isSafeInteger(counts.openIssues) || counts.openIssues === null
      ? counts.openIssues
      : prevMetrics.openIssues ?? null,
    openPRs: Number.isSafeInteger(counts.openPRs) || counts.openPRs === null
      ? counts.openPRs
      : prevMetrics.openPRs ?? null,
    lastCi: typeof main.ci === "string" ? main.ci : "unknown",
    lastCiSha: typeof main.sha === "string" && /^[0-9a-f]{40}$/.test(main.sha) ? main.sha : null,
  };
  return {
    ...status,
    metrics,
    updatedAt: typeof lifecycleData.updatedAt === "string" && lifecycleData.updatedAt
      ? lifecycleData.updatedAt
      : new Date().toISOString(),
  };
}

function rewriteInterPageLinks(html) {
  return html
    .replace(/href="\.\.\/nav\/(#[^"]*)?"/g, (_, hash = "") => `href="./${OFFLINE_FILES.nav}${hash}"`)
    .replace(/href="\.\.\/status\/lifecycle\.html(#[^"]*)?"/g, (_, hash = "") => `href="./${OFFLINE_FILES.lifecycle}${hash}"`)
    .replace(/href="lifecycle\.html(#[^"]*)?"/g, (_, hash = "") => `href="./${OFFLINE_FILES.lifecycle}${hash}"`)
    .replace(/href="\.\.\/status\/(#[^"]*)?"/g, (_, hash = "") => `href="./${OFFLINE_FILES.status}${hash}"`)
    .replace(/href="index\.html(#[^"]*)?"/g, (_, hash = "") => `href="./${OFFLINE_FILES.status}${hash}"`);
}

export function renderStandaloneHtml({ templateHtml, manifest, data, baseDir = path.dirname(TEMPLATE_FILE) }) {
  if (!templateHtml.includes(BOOTSTRAP_SLOT)) {
    throw new Error(`模板缺少注入槽位 ${BOOTSTRAP_SLOT}`);
  }
  const safeJson = escapeJsonForHtml({ manifest, data });
  const payload = `<script id="lifecycle-bootstrap" type="application/json">${safeJson}</script>`;
  return inlineLocalScripts(
    inlineLocalStylesheets(
      markOfflineBundle(stripPortalLoader(templateHtml.replace(BOOTSTRAP_SLOT, () => payload))),
      baseDir,
    ),
    baseDir,
  );
}

export function renderOfflineSuite({
  navHtml,
  lifecycleHtml,
  statusHtml,
  manifest,
  lifecycleData,
  statusData,
  navBaseDir = path.dirname(NAV_TEMPLATE_FILE),
  lifecycleBaseDir = path.dirname(TEMPLATE_FILE),
  statusBaseDir = path.dirname(STATUS_TEMPLATE_FILE),
}) {
  if (!statusHtml.includes(STATUS_BOOTSTRAP_SLOT)) {
    throw new Error(`项目动态模板缺少注入槽位 ${STATUS_BOOTSTRAP_SLOT}`);
  }
  const navOut = inlineNavAppBundle(
    inlineLocalStylesheets(
      rewriteInterPageLinks(markOfflineSuite(markOfflineBundle(stripPortalLoader(navHtml)))),
      navBaseDir,
    ),
    navBaseDir,
  );
  const lifecycleOut = rewriteInterPageLinks(markOfflineSuite(renderStandaloneHtml({
    templateHtml: lifecycleHtml,
    manifest,
    data: lifecycleData,
    baseDir: lifecycleBaseDir,
  })));
  const statusPayload = `<script id="status-bootstrap" type="application/json">${escapeJsonForHtml(statusData)}</script>`;
  const statusOut = inlineLocalScripts(
    inlineLocalStylesheets(
      rewriteInterPageLinks(markOfflineSuite(markOfflineBundle(stripPortalLoader(
        statusHtml.replace(STATUS_BOOTSTRAP_SLOT, () => statusPayload),
      )))),
      statusBaseDir,
    ),
    statusBaseDir,
  );
  return {
    [OFFLINE_FILES.nav]: navOut,
    [OFFLINE_FILES.lifecycle]: lifecycleOut,
    [OFFLINE_FILES.status]: statusOut,
  };
}

function parseArgs(argv) {
  const opts = { dryRun: false, noFetch: false, syncStatus: false, evidencePath: null, bundlePath: null, bundleSuiteDir: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--no-fetch") opts.noFetch = true;
    else if (arg === "--sync-status") opts.syncStatus = true;
    else if (arg === "--evidence") {
      opts.evidencePath = argv[++i];
      if (!opts.evidencePath) throw new Error("--evidence 缺少文件路径");
    } else if (arg === "--bundle") {
      opts.bundlePath = argv[++i];
      if (!opts.bundlePath) throw new Error("--bundle 缺少输出文件路径");
    } else if (arg === "--bundle-suite") {
      opts.bundleSuiteDir = argv[++i];
      if (!opts.bundleSuiteDir) throw new Error("--bundle-suite 缺少输出目录");
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return opts;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv.slice(2));
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_FILE, "utf-8"));
  const evidence = opts.evidencePath ? JSON.parse(fs.readFileSync(opts.evidencePath, "utf-8")) : null;
  const data = opts.noFetch
    ? JSON.parse(fs.readFileSync(DATA_FILE, "utf-8"))
    : buildLifecycleData({ manifest, repo: inferRepo(), evidence });

  if (opts.noFetch && evidence) {
    data.evidence = normalizeEvidence(evidence);
  }

  const text = JSON.stringify(data, null, 2) + "\n";
  if (opts.dryRun) {
    process.stdout.write(text);
  } else if (!opts.noFetch) {
    fs.writeFileSync(DATA_FILE, text, "utf-8");
    console.log(`updated ${path.relative(ROOT, DATA_FILE)}`);
    console.log(
      `main=${data.main.shortSha ?? "unknown"} ci=${data.main.ci} gates=${data.counts.gatesClosed ?? "?"}/${data.counts.gatesTotal} issues=${data.counts.openIssues ?? "?"} prs=${data.counts.openPRs ?? "?"}`,
    );
  }

  if (opts.syncStatus && !opts.dryRun) {
    const prevStatus = JSON.parse(fs.readFileSync(STATUS_DATA_FILE, "utf-8"));
    const nextStatus = syncStatusFromLifecycle(prevStatus, data);
    fs.writeFileSync(STATUS_DATA_FILE, JSON.stringify(nextStatus, null, 2) + "\n", "utf-8");
    console.log(`synced ${path.relative(ROOT, STATUS_DATA_FILE)}`);
  }

  if (opts.bundlePath) {
    const templateHtml = fs.readFileSync(TEMPLATE_FILE, "utf-8");
    const html = renderStandaloneHtml({ templateHtml, manifest, data });
    fs.mkdirSync(path.dirname(path.resolve(opts.bundlePath)), { recursive: true });
    fs.writeFileSync(opts.bundlePath, html, "utf-8");
    console.log(`bundled ${opts.bundlePath} (${(Buffer.byteLength(html, "utf-8") / 1024).toFixed(1)} KB)`);
  }

  if (opts.bundleSuiteDir) {
    const outDir = path.resolve(opts.bundleSuiteDir);
    fs.mkdirSync(outDir, { recursive: true });
    const files = renderOfflineSuite({
      navHtml: fs.readFileSync(NAV_TEMPLATE_FILE, "utf-8"),
      lifecycleHtml: fs.readFileSync(TEMPLATE_FILE, "utf-8"),
      statusHtml: fs.readFileSync(STATUS_TEMPLATE_FILE, "utf-8"),
      manifest,
      lifecycleData: data,
      statusData: JSON.parse(fs.readFileSync(STATUS_DATA_FILE, "utf-8")),
    });
    for (const [name, content] of Object.entries(files)) {
      const target = path.join(outDir, name);
      fs.writeFileSync(target, content, "utf-8");
      console.log(`bundled-suite ${name} (${(Buffer.byteLength(content, "utf-8") / 1024).toFixed(1)} KB)`);
    }
  }
}
