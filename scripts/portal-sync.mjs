#!/usr/bin/env node
/**
 * 通用脱敏协作门户 (/portal/) 自动检查、原地更新与安全部署引擎（零第三方依赖，Node >= 22.5 ESM）。
 * 用法：node scripts/portal-sync.mjs <check|update|deploy|sync> [options]
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANAGED_PAGES = ["index.html", "deck/index.html", "kb/index.html", "blueprint/index.html", "start/index.html"];
const STALE_PATTERNS = ["当前处于第 2 步", "12/15 节点启动", "134 项主干测试", "待会议确认", "仅列 0001/0002/0004", "按 0c4d7d3 复核", "0c4d7d3"];
const CDN_PATTERNS = ["cdn.jsdelivr", "unpkg.com", "cdnjs", "fonts.googleapis", "fonts.gstatic", "esm.sh"];
const SAFE_PATH_RE = /^\/[A-Za-z0-9._/-]+$/;
const RELEASE_ID_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]+$/;
const HOST_RE = /^(?!-)[A-Za-z0-9._@-]+$/;
const HEX_SHA_RE = /^[0-9a-f]{7,40}$/i;
const IGNORED_NAME = (n) => n === ".DS_Store" || n.startsWith("._") || n.endsWith(".tmp");
const FALLBACK_KB_CSS = "<style>:root{--bg:#0b1020;--panel:#141b2d;--panel2:#1b2338;--line:#26304a;--text:#e6ebf5;--muted:#8b97b0;--accent:#4da3ff}body{margin:0;background:var(--bg);color:var(--text);font-family:system-ui,sans-serif;line-height:1.65}.topbar{border-bottom:1px solid var(--line);background:var(--panel);padding:10px 16px}.topbar-inner{max-width:960px;margin:0 auto;display:flex;gap:12px;flex-wrap:wrap;align-items:center}.wrap{max-width:960px;margin:0 auto;padding:20px 16px}a{color:var(--accent)}table{width:100%;border-collapse:collapse}th,td{border:1px solid var(--line);padding:6px 10px;text-align:left}pre{overflow:auto;background:#070c18;padding:12px;border-radius:8px}</style>";
const PRINT_HIDE_STYLE = '<style data-ps-print-hide="true">@media print{.ps-archive-bar,.ps-start-note,.no-print{display:none!important}}.kb-ext-ref{border-bottom:1px dashed #8b97b0;color:#8b97b0;cursor:help}</style>';

const escHtml = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const readText = (p) => fs.readFileSync(p, "utf8");
const writeFile = (p, c) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, c); };
const isFrozen = (html) => /\bdata-archived-frozen\s*=\s*["']true["']/i.test(html.match(/<html\b[^>]*>/i)?.[0] ?? "");
const getAttr = (html, name) => html.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']*)["']`, "i"))?.[1] ?? null;
const stripBodies = (html) => html.replace(/<!--[\s\S]*?-->/g, "").replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "").replace(/(<script\b[^>]*>)[\s\S]*?(<\/script>)/gi, "$1$2");
const extractStyleBlock = (html) => html.match(/<style\b[^>]*>[\s\S]*?<\/style>/i)?.[0] ?? FALLBACK_KB_CSS;
const slugify = (t) => String(t ?? "").trim().toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/[\s-]+/g, "-").replace(/^-|-$/g, "") || "section";
const resolveCfgPath = (cfgPath, val, root = REPO_ROOT) => {
  if (!val) return null;
  if (path.isAbsolute(val)) return val;
  const dir = path.dirname(cfgPath), cands = [path.resolve(dir, val), path.resolve(root, val)];
  const m = dir.match(/^(.*)[/\\]private(?:[/\\]|$)/);
  if (m) cands.push(path.resolve(m[1], val));
  return cands.find((c) => fs.existsSync(c)) ?? cands[0];
};

function sanitizeHref(raw) {
  const cleaned = String(raw ?? "").trim().replace(/[\u0000-\u001f\u007f\s]+/g, "");
  if (!cleaned || cleaned.startsWith("//")) return { ok: false };
  const s = cleaned.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/)?.[1]?.toLowerCase();
  if (s) return s === "http" || s === "https" || s === "mailto" ? { ok: true, href: String(raw).trim(), external: s !== "mailto" } : { ok: false };
  return { ok: true, href: String(raw).trim(), external: false };
}

function renderInline(text, opts = {}) {
  const tokens = [];
  const stash = (h) => { tokens.push(h); return `\u0000${tokens.length - 1}\u0000`; };
  const makeLink = (label, rawHref) => {
    const chk = sanitizeHref(rawHref);
    if (!chk.ok) return stash(`<span class="kb-blocked-link">${escHtml(label)}</span>`);
    let href = chk.href;
    if (!chk.external && !/^(mailto:|#)/i.test(href) && typeof opts.resolveLink === "function") {
      const resolved = opts.resolveLink(href, label);
      if (resolved === null) return stash(`<span class="kb-ext-ref" title="仓库内文件，请在代码仓副本中查看">${escHtml(label)}</span>`);
      href = resolved;
    }
    return stash(`<a href="${escHtml(href)}"${/^https?:/i.test(href) ? ' rel="noopener noreferrer"' : ""}>${escHtml(label)}</a>`);
  };
  let out = String(text ?? "")
    .replace(/\[!\[([^\]]*)\]\([^)\s]+(?:\s+"[^"]*")?\)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt, href) => makeLink(alt || "链接", href))
    .replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, alt) => stash(`<span class="kb-ext-ref">${escHtml(alt || "图片")}</span>`))
    .replace(/`([^`]+)`/g, (_, code) => stash(`<code>${escHtml(code)}</code>`))
    .replace(/\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, (_, label, href) => makeLink(label.replace(/\*\*([^*]+)\*\*/g, "$1"), href));
  out = escHtml(out).replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  for (let g = 0; /\u0000\d+\u0000/.test(out) && g < 8; g++) out = out.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
  return out;
}

/** 零依赖安全 Markdown → HTML 渲染器（全量转义防 XSS，拦截危险/协议相对链接，零 NUL 残留）。 */
export function renderMarkdownToHtml(markdown, opts = {}) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n"), out = [];
  const isSpecial = (l) => /^\s*(```|~~~|#{1,4}\s+|>\s?|[-*+]\s+|\d+\.\s+|---+\s*$|\|.*\|)/.test(l);
  const splitRow = (r) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = line.match(/^\s*(```|~~~)(.*)$/);
    if (fence) {
      const buf = [];
      for (i++; i < lines.length && !lines[i].trim().startsWith(fence[1]); i++) buf.push(lines[i]);
      i++;
      const lang = fence[2].trim();
      out.push(`<pre><code${lang ? ` class="language-${escHtml(lang)}"` : ""}>${escHtml(buf.join("\n"))}</code></pre>`);
      continue;
    }
    const h = line.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (h) { out.push(`<h${h[1].length} id="${escHtml(slugify(h[2]))}">${renderInline(h[2], opts)}</h${h[1].length}>`); i++; continue; }
    if (/^\s*---+\s*$/.test(line)) { out.push("<hr>"); i++; continue; }
    if (line.includes("|") && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const headers = splitRow(line), rows = [];
      for (i += 2; i < lines.length && lines[i].includes("|") && lines[i].trim(); i++) rows.push(splitRow(lines[i]));
      out.push(`<div class="table-wrap"><table><thead><tr>${headers.map((c) => `<th>${renderInline(c, opts)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${headers.map((_, x) => `<td>${renderInline(r[x] ?? "", opts)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) buf.push(lines[i++].replace(/^\s*>\s?/, ""));
      out.push(`<blockquote>${renderMarkdownToHtml(buf.join("\n"), opts)}</blockquote>`);
      continue;
    }
    const lm = line.match(/^\s*([-*+]|\d+\.)\s+/);
    if (lm) {
      const ord = /\d/.test(lm[1]), re = ord ? /^\s*\d+\.\s+/ : /^\s*[-*+]\s+/, items = [];
      while (i < lines.length && re.test(lines[i])) items.push(lines[i++].replace(re, ""));
      out.push(`<${ord ? "ol" : "ul"}>${items.map((x) => `<li>${renderInline(x, opts)}</li>`).join("")}</${ord ? "ol" : "ul"}>`);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !isSpecial(lines[i])) para.push(lines[i++].trim());
    if (!para.length) para.push(lines[i++].trim());
    out.push(`<p>${renderInline(para.join(" "), opts)}</p>`);
  }
  return out.join("\n");
}

function parseAdrMeta(doc) {
  const name = path.basename(doc.srcRel);
  const heading = (doc.text.match(/^#\s+(.+)$/m)?.[1] ?? name).replace(/^\d{4}\s*[·.\-]\s*/, "").trim();
  const yamlBlock = doc.text.match(/```yaml\s*\n([\s\S]*?)```/i)?.[1] ?? "";
  const pick = (k) => (yamlBlock.match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1] ?? doc.text.match(new RegExp(`^-\\s*${k}:\\s*(.+)$`, "m"))?.[1] ?? "").trim();
  return { id: name.match(/^(\d{4})-/)?.[1] ?? "", title: pick("title") || heading, date: pick("date") || "—", status: pick("status") || "unknown", htmlHref: doc.htmlRel.replace(/^kb\//, "") };
}

/** 自动枚举主干 KB 真源文档，严格保持现网 portal/kb/ 扁平路径兼容并拦截重名冲突。 */
export function collectKbDocs(repoRoot = REPO_ROOT) {
  const docs = [], seen = new Map();
  const add = (srcRel, targetRel, category) => {
    const srcPath = path.join(repoRoot, srcRel);
    if (!fs.existsSync(srcPath) || !fs.statSync(srcPath).isFile()) return;
    const key = targetRel.toLowerCase();
    if (seen.has(key)) throw new Error(`KB 路径命名冲突：${srcRel} 与 ${seen.get(key)} 均映射到 ${targetRel}`);
    seen.set(key, srcRel);
    const buf = fs.readFileSync(srcPath);
    docs.push({ srcRel, targetRel, mdRel: `kb/${targetRel}`, htmlRel: `kb/${targetRel.replace(/\.md$/i, ".html")}`, category, text: buf.toString("utf8"), sha256: sha256(buf) });
  };
  const listMd = (sub, pred) => {
    const dir = path.join(repoRoot, sub);
    return fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => pred(n) && fs.statSync(path.join(dir, n)).isFile()).sort() : [];
  };
  add("README.md", "README.md", "core"); add("AGENTS.md", "AGENTS.md", "core"); add("docs/decisions/README.md", "docs/README.md", "core");
  for (const f of listMd("docs/decisions", (n) => /^0.*\.md$/.test(n))) add(`docs/decisions/${f}`, `docs/${f}`, "adr");
  add("docs/governance/rules.md", "docs/rules.md", "governance"); add("docs/governance/pr-workflow.md", "docs/pr-workflow.md", "governance");
  for (const f of listMd("docs", (n) => n.endsWith(".md"))) add(`docs/${f}`, `docs/${f}`, "doc");
  add("templates/task-card.md", "docs/task-card.md", "template");
  return docs;
}

/** 盘点路由托管归属：主站由仓库/部署托管跳过，本工具仅接管 portal/ 子树。 */
export function collectCoverageInventory(repoRoot = REPO_ROOT) {
  const managed = [], regPath = path.join(repoRoot, "web/core/route-registry.js");
  if (fs.existsSync(regPath)) {
    for (const m of readText(regPath).matchAll(/id:\s*"([^"]+)"[\s\S]*?title:\s*"([^"]+)"/g)) {
      if (m[1] !== "collab-portal") managed.push(`${m[1]}（${m[2]}）`);
    }
  }
  if (fs.existsSync(path.join(repoRoot, "web/nav/index.html"))) managed.push("web/nav/index.html（总导航外壳）");
  if (fs.existsSync(path.join(repoRoot, "web/chat/index.html"))) managed.push("web/chat/index.html（演练中心外壳）");
  return { managedByMainRepo: managed, managedByPortalSync: ["portal/index.html", "portal/deck/index.html", "portal/kb/", "portal/blueprint/index.html", "portal/start/index.html", "portal/gitlab-letter/index.html"] };
}

/** 纯函数：仅重算/替换 manifest.files 中的 portal/ 键（尾斜杠规范化 + 过滤临时文件），保留主站键与 metrics。 */
export function mergePortalManifest(existingManifest, portalFilesShaMap) {
  const base = existingManifest && typeof existingManifest === "object" ? { ...existingManifest } : {};
  const nextFiles = {};
  for (const [k, v] of Object.entries(base.files && typeof base.files === "object" ? base.files : {})) {
    if (!k.startsWith("portal/")) nextFiles[k] = v;
  }
  for (const [k, v] of Object.entries(portalFilesShaMap ?? {}).sort(([a], [b]) => a.localeCompare(b))) {
    const norm = k.replace(/^\/+/, "");
    if (IGNORED_NAME(path.posix.basename(norm))) continue;
    const prefixed = norm.startsWith("portal/") ? norm : `portal/${norm}`;
    nextFiles[prefixed.endsWith("/index.html") ? prefixed.slice(0, -10) : prefixed] = v;
  }
  return { ...base, files: nextFiles };
}

function walkFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const res = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORED_NAME(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) res.push(...walkFiles(full, base));
    else if (e.isFile()) res.push(path.relative(base, full).replace(/\\/g, "/"));
  }
  return res.sort();
}

function resolveTestCount(statusData) {
  const raw = statusData?.metrics?.testCount;
  if (raw != null && String(raw).trim() !== "") return String(raw).trim();
  for (const p of statusData?.phases ?? []) {
    for (const d of p?.deliverables ?? []) { const m = String(d).match(/([\d,]+)\s*项测试/); if (m) return m[1].replace(/,/g, ""); }
  }
  return null;
}

/** 7 维高质量门禁（Fail-Close；exitCode: 0=PASS, 2=漂移需更新, 1=质量门禁阻断）。 */
export function checkPortalDir({ distDir, repoRoot = REPO_ROOT, expectedSha, statusData, checkGitClean = true }) {
  const blockers = [], drifts = [];
  const block = (g, m) => blockers.push(`[阻断·${g}] ${m}`), drift = (g, m) => drifts.push(`[漂移·${g}] ${m}`);
  if (!distDir || !fs.existsSync(distDir)) { block("目录", `产物目录不存在：${distDir}`); return { ok: false, exitCode: 1, blockers, drifts, filesChecked: 0 }; }
  const shortSha = expectedSha ? String(expectedSha).toLowerCase().slice(0, 7) : null;
  const expTest = statusData ? resolveTestCount(statusData) : null;
  const allFiles = walkFiles(distDir), htmlFiles = allFiles.filter((f) => f.endsWith(".html"));

  for (const rel of MANAGED_PAGES) {
    const fp = path.join(distDir, rel);
    if (!fs.existsSync(fp)) { block("1-鲜度", `缺失托管页面：${rel}`); continue; }
    const got = getAttr(readText(fp), "data-portal-sync-sha");
    if (shortSha && got !== shortSha) drift("1-鲜度", `${rel} data-portal-sync-sha (${got ?? "缺失"}) ≠ ${shortSha}`);
  }
  if (statusData) {
    for (const rel of ["index.html", "deck/index.html"]) {
      const fp = path.join(distDir, rel);
      if (!fs.existsSync(fp)) continue;
      const html = readText(fp);
      if (statusData.currentPhase !== undefined && getAttr(html, "data-portal-current-phase") !== String(statusData.currentPhase)) drift("1-快照", `${rel} currentPhase ≠ ${statusData.currentPhase}`);
      if (expTest !== null && getAttr(html, "data-portal-test-count") !== String(expTest)) drift("1-快照", `${rel} testCount ≠ ${expTest}`);
    }
  }
  for (const rel of htmlFiles) {
    const html = readText(path.join(distDir, rel));
    if (isFrozen(html)) continue;
    for (const pat of STALE_PATTERNS) if (html.includes(pat)) block("2-陈旧词", `${rel} 命中「${pat}」`);
    if (expTest && expTest !== "1083" && html.includes("1,083")) block("2-陈旧数", `${rel} 命中过期测试数「1,083」（当前 ${expTest}）`);
    if (/12\/20[–-]12\/21/.test(html) && html.includes("待开始")) block("2-矛盾", `${rel} 同时存在「12/20–12/21」与「待开始」`);
  }
  try {
    for (const doc of collectKbDocs(repoRoot)) {
      const mdPath = path.join(distDir, doc.mdRel), htmlPath = path.join(distDir, doc.htmlRel);
      if (!fs.existsSync(mdPath)) { drift("3-KB覆盖", `缺失：${doc.mdRel}`); continue; }
      if (!fs.existsSync(htmlPath)) { drift("3-KB覆盖", `缺失：${doc.htmlRel}`); continue; }
      const buf = fs.readFileSync(mdPath);
      if (!buf.length) block("3-KB内容", `${doc.mdRel} 为空`);
      else if (sha256(buf) !== doc.sha256) drift("3-KB哈希", `${doc.mdRel} 与主干 SHA-256 不一致`);
      if (!fs.statSync(htmlPath).size) block("3-KB内容", `${doc.htmlRel} 为空`);
    }
  } catch (err) { block("3-KB冲突", err.message); }

  const webRoot = path.resolve(repoRoot, "web"), virtualPortal = path.join(webRoot, "portal");
  const checkTarget = (base, t) => (t.endsWith("/") || (fs.existsSync(base) && fs.statSync(base).isDirectory()) ? path.join(base, "index.html") : base);
  for (const rel of htmlFiles) {
    const fp = path.join(distDir, rel), html = readText(fp), stripped = stripBodies(html);
    if (!/\blang\s*=\s*["']zh-CN["']/i.test(html)) block("5-结构", `${rel} 缺失 lang="zh-CN"`);
    if (!/<title\b[^>]*>[^<]+<\/title>/i.test(html)) block("5-结构", `${rel} 缺失 <title>`);
    if (!/<meta\b[^>]*name\s*=\s*["']viewport["']/i.test(html)) block("5-结构", `${rel} 缺失 viewport`);
    if (!/noindex\s*,\s*nofollow/i.test(html.match(/<meta\b[^>]*name\s*=\s*["']robots["'][^>]*>/i)?.[0] ?? "")) block("5-隐私", `${rel} 缺失 noindex, nofollow`);
    for (const m of stripped.matchAll(/\b(?:href|src)\s*=\s*["']([^"']+)["']/gi)) {
      const ref = m[1].trim(), low = ref.toLowerCase();
      for (const cdn of CDN_PATTERNS) if (low.includes(cdn)) block("5-外网CDN", `${rel} 命中 ${cdn}`);
      if (!ref || ref.startsWith("/") || /^(https?:|mailto:|data:|javascript:|tel:|#)/i.test(ref) || /(\$\{|\{\{|<%)/.test(ref)) continue;
      const target = ref.split("#")[0].split("?")[0];
      if (!target) continue;
      let decoded = target;
      try { decoded = decodeURIComponent(target); } catch { /* keep raw */ }
      const fromDist = path.resolve(path.dirname(fp), decoded);
      if (fromDist === distDir || fromDist.startsWith(distDir + path.sep)) {
        if (!fs.existsSync(checkTarget(fromDist, target))) block("4-死链", `${rel} → ${ref}`);
      } else {
        const fromWeb = path.resolve(path.dirname(path.join(virtualPortal, rel)), decoded);
        if (!fromWeb.startsWith(webRoot + path.sep) || !fs.existsSync(checkTarget(fromWeb, target))) block("4-死链", `${rel} → ${ref}`);
      }
    }
    if (rel === "start/index.html") {
      const nc = html.replace(/<!--[\s\S]*?-->/g, "");
      if (/<link\b[^>]*rel\s*=\s*["']stylesheet["']/i.test(nc)) block("6-离线", "start/index.html 含外部 stylesheet");
      if (/<script\b[^>]*\bsrc\s*=/i.test(nc)) block("6-离线", "start/index.html 含外部 script src");
      if (/<img\b[^>]*\bsrc\s*=\s*["'](?:https?:|\/\/)/i.test(nc)) block("6-离线", "start/index.html 含外链图片");
      if (/@import\b/i.test(nc)) block("6-离线", "start/index.html 含 CSS @import");
    }
  }
  if (checkGitClean) {
    try {
      const tracked = execFileSync("git", ["ls-files", "--", "private/", "web/portal/"], { cwd: repoRoot, encoding: "utf8" }).trim();
      if (tracked) block("7-防泄漏", `公开仓已跟踪敏感路径：${tracked.split("\n").join(", ")}`);
    } catch (err) { block("7-防泄漏", `无法执行 git ls-files：${err.message}`); }
  }
  const exitCode = blockers.length ? 1 : drifts.length ? 2 : 0;
  return { ok: exitCode === 0, exitCode, blockers, drifts, filesChecked: allFiles.length };
}

function ensureMeta(html, { shortSha, currentPhase, testCount, frozen = false }, extraHead = "") {
  const attrs = `data-portal-sync-sha="${escHtml(shortSha)}"`
    + (currentPhase !== undefined ? ` data-portal-current-phase="${escHtml(currentPhase)}"` : "")
    + (testCount ? ` data-portal-test-count="${escHtml(testCount)}"` : "")
    + (frozen ? ` data-archived-frozen="true"` : "");
  let out = html.replace(/<html\b([^>]*)>/i, (_, ex) => {
    const cleaned = ex.replace(/\s+data-(?:portal-sync-sha|portal-current-phase|portal-test-count|archived-frozen)="[^"]*"/gi, "");
    return `<html${/\blang=/i.test(cleaned) ? cleaned : `${cleaned} lang="zh-CN"`} ${attrs}>`;
  });
  out = out.replace(/\s*<meta\b[^>]*name=["']robots["'][^>]*>\s*/gi, "\n").replace(/\s*<style[^>]*data-ps-print-hide="true"[\s\S]*?<\/style>\s*/gi, "\n");
  const headAdd = `  <meta name="robots" content="noindex, nofollow">\n${/<meta\b[^>]*name=["']viewport["']/i.test(out) ? "" : '  <meta name="viewport" content="width=device-width, initial-scale=1">\n'}${extraHead ? `  ${extraHead}\n` : ""}`;
  return out.replace(/<\/head>/i, `${headAdd}</head>`);
}

function buildPhaseTimeline(phases = []) {
  return phases.map((p) => {
    const st = p.status === "done" ? ["done", "ok", "完成"] : p.status === "current" ? ["current", "ok", "进行中"] : ["", "warn", "计划中"];
    return `<div class="phase ${st[0]}"><div class="rail"><div class="pdot">${escHtml(p.id)}</div></div><div class="card"><div class="head"><span class="title">${escHtml(p.title)}</span><span class="tag ${st[1]}">${st[2]}</span></div><div class="date">${escHtml(p.date)}</div><div class="sum">${escHtml(p.summary)}</div></div></div>`;
  }).join("\n        ");
}

function patchIndexHtml(raw, { statusData, lifecycleData, shortSha, dateStr, adrCount, testCount }) {
  const curPhase = (statusData.phases ?? []).find((p) => p.id === statusData.currentPhase) ?? statusData.phases?.[0] ?? { id: 0, title: "进行中" };
  const gates = lifecycleData?.counts ?? { gatesClosed: 0, gatesTotal: 0 };
  const testLabel = testCount ? ` · 主干测试 ${escHtml(testCount)} 项` : "";
  let out = raw;
  if (!out.includes("data-ps-top-nav")) {
    out = out.replace(/(<div class="actions">\s*)(<a class="btn" href="\.\.\/status\/">动态<\/a>)/, `$1<a class="btn" href="../nav/" data-ps-top-nav="1">总导航</a><a class="btn" href="../status/lifecycle.html">导览</a><a class="btn" href="../chat/">演练</a>$2`);
  }
  out = out.replace(/(<span class="chip" id="main-tests")(\s+hidden)?(><b id="main-test-count">)(<\/b>)/, testCount ? `$1$3${escHtml(testCount)}$4` : "$1$2$3$4");
  if (!out.includes("data-ps-chip-servers")) {
    out = out.replace(/(<\/div>\s*<\/div>\s*<(?:div|aside) class="hero-status">)/, `  <span class="chip" data-ps-chip-servers="1"><b>8790/8791/8792</b> 三服隔离</span>\n        <span class="chip"><b>${adrCount}</b> 篇 ADR</span>\n      $1`);
  }
  out = out.replace(/(<h3>到哪了<\/h3>\s*)<p>[\s\S]*?<\/p>/, `$1<p id="ps-overview-status">当前阶段：第 ${escHtml(statusData.currentPhase)} 阶段「${escHtml(curPhase.title)}」· 进度 ${escHtml(statusData.progress ?? 0)}% · 主干基线 <code>${escHtml(shortSha)}</code>（${escHtml(dateStr)}）${testLabel}；三服隔离演练（8790 常驻十组 / 8791 02 组单案 26 步 / 8792 11 组涉人伤 18 步），全程采用示例/合成数据，未接入正式业务系统。</p>`);
  out = out.replace(/；角色与模块对应人待会议确认/g, "；角色分工以最新任务卡与主干文档为准");
  out = out.replace(/(<section id="process">[\s\S]*?<p class="sec-desc">)[^<]*(<\/p>[\s\S]*?<div class="timeline">)[\s\S]*?(<\/div>\s*<div class="note warn">)[\s\S]*?(<\/div>)/,
    `$1从第 0 步到完成，当前处于第 ${escHtml(statusData.currentPhase)} 阶段「${escHtml(curPhase.title)}」。$2\n        ${buildPhaseTimeline(statusData.phases)}\n      $3各阶段验收证据与分工以最新任务卡、PR 回执与项目动态为准。$4`);
  out = out.replace(/代码目前只实现 R3\/R4\/R8\/R9；其余 8 条尚未开发。/g, "代码目前实现 R3/R4/R8/R9（其余 8 条仍为设计），同时已落地 V3/V4/V5 三服隔离与受控知识检索演练（示例/合成）。");
  out = out.replace(/(<h3>ADR<\/h3>\s*<ul>)[\s\S]*?(<\/ul>)/, `$1<li>已归档全部 <b>${adrCount}</b> 篇架构决策记录（倒序总览见 <a href="kb/">知识台</a>，索引见 <a href="kb/docs/README.html">ADR 目录</a>），含 0001 治理基线、0002 平台登录闸、0004 按需评审及后续演进决策。</li>$2`);
  out = out.replace(/npm run status/g, "bun run status / portal:sync");
  out = out.replace(/<h3>接下来 7 天<\/h3>\s*<ol>[\s\S]*?<\/ol>/, `<h3>最新收口计划与验收门统计</h3><p id="ps-gates-line" class="note">竣工验收门：已闭环 <b>${escHtml(gates.gatesClosed)} / ${escHtml(gates.gatesTotal)}</b> 项；<a href="../nav/">项目总导航</a>可直达全部入口。</p><ol id="ps-next-list">${(statusData.next ?? []).map((n) => `<li>${escHtml(n)}</li>`).join("")}</ol>`);
  if (!out.includes("ps-kickoff-archive")) {
    out = out.replace(/(<section id="kickoff">\s*<h2[^>]*>[\s\S]*?<\/h2>)([\s\S]*?)(<\/section>)/, `$1\n<details class="ps-kickoff-archive"><summary>展开历史记录：2026-12-14 首次会议与准备（已完成）</summary>$2</details>\n$3`);
  }
  const extraJs = `\n<script data-ps-live-patch="1">(function(){var iSha=${JSON.stringify(shortSha)},iTest=${JSON.stringify(testCount ?? "")};var esc=function(s){return String(s??'').replace(/[&<>'"]/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c];});};function sync(){Promise.all([fetch('../status/status.json?ts='+Date.now(),{cache:'no-store'}).then(function(r){return r.ok?r.json():null;}).catch(function(){return null;}),fetch('../status/lifecycle-data.json?ts='+Date.now(),{cache:'no-store'}).then(function(r){return r.ok?r.json():null;}).catch(function(){return null;})]).then(function(a){var s=a[0],l=a[1];if(s){var cur=(s.phases||[]).find(function(p){return p.id===s.currentPhase;});var sha=(s.metrics&&typeof s.metrics.lastCiSha==='string'?s.metrics.lastCiSha.slice(0,7):'')||iSha;var tc=(s.metrics&&s.metrics.testCount!=null?String(s.metrics.testCount):'')||iTest;var ov=document.getElementById('ps-overview-status');if(ov&&cur)ov.textContent='当前阶段：第 '+s.currentPhase+' 阶段「'+cur.title+'」· 进度 '+(s.progress??0)+'% · 主干基线 '+sha+(tc?' · 主干测试 '+tc+' 项':'')+'；三服隔离演练（8790 常驻十组 / 8791 02 组单案 26 步 / 8792 11 组涉人伤 18 步），全程示例/合成数据。';var tl=document.querySelector('#process .timeline');if(tl&&Array.isArray(s.phases))tl.innerHTML=s.phases.map(function(p){var c=p.status==='done'?'done':p.status==='current'?'current':'',tg=p.status==='done'?'ok':p.status==='current'?'ok':'warn',tx=p.status==='done'?'完成':p.status==='current'?'进行中':'计划中';return '<div class="phase '+c+'"><div class="rail"><div class="pdot">'+esc(p.id)+'</div></div><div class="card"><div class="head"><span class="title">'+esc(p.title)+'</span><span class="tag '+tg+'">'+tx+'</span></div><div class="date">'+esc(p.date)+'</div><div class="sum">'+esc(p.summary)+'</div></div></div>';}).join('');var nl=document.getElementById('ps-next-list');if(nl&&Array.isArray(s.next))nl.innerHTML=s.next.map(function(n){return '<li>'+esc(n)+'</li>';}).join('');}if(l&&l.counts){var gl=document.getElementById('ps-gates-line');if(gl)gl.textContent='竣工验收门：已闭环 '+l.counts.gatesClosed+' / '+l.counts.gatesTotal+' 项。';}});}sync();var r=document.getElementById('refresh');if(r)r.addEventListener('click',sync);})();</script>\n`;
  out = out.replace(/<script data-ps-live-patch="1">[\s\S]*?<\/script>\s*/gi, "").replace(/<\/body>/i, `${extraJs}</body>`);
  const styleAdd = `<style data-ps-print-hide="true">details.ps-kickoff-archive{border:1px solid rgba(148,163,184,.35);border-radius:10px;padding:10px 14px}details.ps-kickoff-archive>summary{cursor:pointer;font-weight:600}</style>`;
  return ensureMeta(out, { shortSha, currentPhase: statusData.currentPhase, testCount }, styleAdd);
}

function patchDeckHtml(raw, { statusData, lifecycleData, shortSha, testCount }) {
  const gates = lifecycleData?.counts ?? { gatesClosed: 0, gatesTotal: 0 };
  const nextText = (statusData.next ?? [])[0] ?? "持续核验并按评审意见收口";
  let out = raw;
  if (!out.includes("data-ps-deck-nav")) {
    out = out.replace(/(<header class="top">[\s\S]*?)(<div class="page num">)/, `$1<span data-ps-deck-nav="1" style="font-size:12px;display:flex;gap:10px"><a href="../../nav/">总导航</a><a href="../">协作门户</a></span>$2`);
  }
  out = out.replace(/(<td id="deck-test-cell">)[\s\S]*?(<\/td>)/, `$1三服隔离（8790/8791/8792） / 阶段 ${escHtml(statusData.currentPhase)}（${escHtml(statusData.progress ?? 0)}%）${testCount ? ` / ${escHtml(testCount)} 项主干测试通过` : ""}（基线 ${escHtml(shortSha)} · 验收门 ${escHtml(gates.gatesClosed)}/${escHtml(gates.gatesTotal)}）$2`);
  out = out.replace(/(<tr><td>下一步<\/td><td)(?: id="ps-deck-next")?(>)[\s\S]*?(<\/td><\/tr>)/, `$1 id="ps-deck-next"$2${escHtml(nextText)}$3`);
  out = out.replace(/0004-optional-pr-review\.md">独立评审按需发起/g, '../kb/">查看全部 ADR 与现行协作规则');
  const script = `<script>(function(){var iSha=${JSON.stringify(shortSha)},iTest=${JSON.stringify(testCount ?? "")};var cell=document.getElementById("deck-test-cell"),nx=document.getElementById("ps-deck-next");if(!cell||location.protocol==="file:")return;Promise.all([fetch("../../status/status.json?ts="+Date.now(),{cache:"no-store"}).then(function(r){return r.ok?r.json():null;}).catch(function(){return null;}),fetch("../../status/lifecycle-data.json?ts="+Date.now(),{cache:"no-store"}).then(function(r){return r.ok?r.json():null;}).catch(function(){return null;})]).then(function(a){var s=a[0],l=a[1];if(!s)return;var sha=(s.metrics&&typeof s.metrics.lastCiSha==="string"?s.metrics.lastCiSha.slice(0,7):"")||iSha;var tc=(s.metrics&&s.metrics.testCount!=null?String(s.metrics.testCount):"")||iTest;var g=l&&l.counts?" · 验收门 "+l.counts.gatesClosed+"/"+l.counts.gatesTotal:"";cell.textContent="三服隔离（8790/8791/8792） / 阶段 "+s.currentPhase+"（"+(s.progress??0)+"%）"+(tc?" / "+tc+" 项主干测试通过":"")+"（基线 "+sha+g+"）";if(nx&&Array.isArray(s.next)&&s.next[0])nx.textContent=s.next[0];});})();</script>`;
  out = out.replace(/<script>[\s\S]*?<\/script>(?=\s*<\/body>)/i, script);
  return ensureMeta(out, { shortSha, currentPhase: statusData.currentPhase, testCount });
}

function buildKbIndexHtml({ baseHtml, docs, shortSha }) {
  const adrs = docs.filter((d) => d.category === "adr").map(parseAdrMeta).sort((a, b) => Number(b.id) - Number(a.id));
  const row = (d) => `<tr data-kb-row><td><a href="${escHtml(d.htmlRel.replace(/^kb\//, ""))}">${escHtml(path.basename(d.srcRel))}</a></td><td>${escHtml(d.srcRel)}</td><td><a href="${escHtml(d.mdRel.replace(/^kb\//, ""))}">原文</a></td></tr>`;
  const adrRows = adrs.map((a) => `<tr data-kb-row><td>${escHtml(a.id)}</td><td><a href="${escHtml(a.htmlHref)}">${escHtml(a.title)}</a></td><td>${escHtml(a.date)}</td><td>${escHtml(a.status)}</td></tr>`).join("");
  const kbAuto = `<section id="ps-kb-auto" style="margin:20px 0"><h2>全量文档与 ADR 索引（基线 ${escHtml(shortSha)} · ${adrs.length} 篇 ADR）</h2><input id="kb-filter" type="search" placeholder="输入关键词筛选文档与 ADR…" style="width:100%;max-width:420px;padding:8px 12px;border-radius:8px;border:1px solid var(--line);background:var(--panel2);color:var(--text);margin:10px 0"><div style="overflow-x:auto"><h3>核心文档与模板</h3><table><thead><tr><th>文档</th><th>真源路径</th><th>原文</th></tr></thead><tbody>${docs.filter((d) => d.category === "core" || d.category === "template").map(row).join("")}</tbody></table><h3>治理与交付规则</h3><table><thead><tr><th>文档</th><th>真源路径</th><th>原文</th></tr></thead><tbody>${docs.filter((d) => d.category === "governance" || d.category === "doc").map(row).join("")}</tbody></table><h3>架构决策记录（ADR · 共 ${adrs.length} 篇，倒序）</h3><table><thead><tr><th>编号</th><th>标题</th><th>日期</th><th>状态</th></tr></thead><tbody>${adrRows}</tbody></table></div><script>document.getElementById('kb-filter').addEventListener('input',function(e){var q=e.target.value.trim().toLowerCase();document.querySelectorAll('[data-kb-row]').forEach(function(tr){tr.hidden=Boolean(q&&tr.textContent.toLowerCase().indexOf(q)===-1);});});</script></section>`;
  let out = baseHtml && /<header[\s\S]*?<\/header>/i.test(baseHtml)
    ? baseHtml.replace(/<section id="ps-kb-auto"[\s\S]*?<\/section>\s*/gi, "").replace(/(<header[^>]*>)/i, `$1<div style="display:flex;gap:12px;font-size:13px;margin-bottom:8px" data-ps-kb-nav="1"><a href="../../nav/">← 项目总导航</a><a href="../">← 返回协作门户</a><span>基线 ${escHtml(shortSha)} · ${adrs.length} 篇 ADR</span></div>`)
    : `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>知识台 · ClaimAgent</title>${FALLBACK_KB_CSS}</head><body><div class="wrap"><header><a href="../../nav/">← 项目总导航</a> <a href="../">← 返回协作门户</a><h1>ClaimAgent 知识台</h1></header></div></body></html>`;
  out = out.includes('<div class="note">') ? out.replace(/(<div class="note">[\s\S]*?<\/div>)/, `$1\n${kbAuto}`) : out.replace(/<\/body>/i, `${kbAuto}</body>`);
  return ensureMeta(out.replace(/0c4d7d3/g, shortSha), { shortSha }, PRINT_HIDE_STYLE);
}

/** 幂等原地更新 portal dist 目录，并在其同级写入 dist-meta.json。 */
export function updatePortalDir({ config, repoRoot = REPO_ROOT, configPath, outDir, sha, statusData, lifecycleData }) {
  if (!config || typeof config !== "object") throw new Error("缺少 config 配置对象");
  const fullSha = String(sha ?? "").trim().toLowerCase();
  if (!HEX_SHA_RE.test(fullSha)) throw new Error(`无效的目标 SHA：${sha}`);
  const shortSha = fullSha.slice(0, 7), dateStr = new Date().toISOString().slice(0, 10);
  const resolvedOut = path.resolve(outDir), resolvedRoot = path.resolve(repoRoot);
  if (resolvedOut === "/" || resolvedOut === resolvedRoot || resolvedOut === path.join(resolvedRoot, "web")) throw new Error(`拒绝清空受保护目录：${resolvedOut}`);
  const baseDir = configPath ? resolveCfgPath(configPath, config.baselineDir, repoRoot) : (path.isAbsolute(config.baselineDir ?? "") ? config.baselineDir : path.resolve(repoRoot, config.baselineDir ?? ""));
  const readBase = (rel) => { const p = path.join(baseDir, rel); if (!fs.existsSync(p)) throw new Error(`缺少基线文件：${p}`); return readText(p); };
  const readBaseOpt = (rel) => { const p = path.join(baseDir, rel); return fs.existsSync(p) ? readText(p) : null; };
  const docs = collectKbDocs(repoRoot), byRepoRel = new Map(docs.map((d) => [path.posix.normalize(d.srcRel), d]));
  const testCount = resolveTestCount(statusData), adrCount = docs.filter((d) => d.category === "adr").length;
  const sampleKbDoc = (() => {
    const dir = path.join(baseDir, "kb/docs");
    const hit = fs.existsSync(dir) ? fs.readdirSync(dir).find((n) => n.endsWith(".html")) : null;
    return hit ? readText(path.join(dir, hit)) : readBaseOpt("kb/AGENTS.html") ?? "";
  })();
  const docStyle = extractStyleBlock(sampleKbDoc);

  fs.rmSync(resolvedOut, { recursive: true, force: true });
  fs.mkdirSync(resolvedOut, { recursive: true });
  writeFile(path.join(resolvedOut, "portal.css"), readBase("portal.css"));
  writeFile(path.join(resolvedOut, "index.html"), patchIndexHtml(readBase("index.html"), { statusData, lifecycleData, shortSha, dateStr, adrCount, testCount }));
  writeFile(path.join(resolvedOut, "deck/index.html"), patchDeckHtml(readBase("deck/index.html"), { statusData, lifecycleData, shortSha, testCount }));
  writeFile(path.join(resolvedOut, "kb/index.html"), buildKbIndexHtml({ baseHtml: readBaseOpt("kb/index.html"), docs, shortSha }));
  for (const doc of docs) {
    writeFile(path.join(resolvedOut, doc.mdRel), doc.text);
    const depth = doc.htmlRel.split("/").length - 1, htmlDir = path.posix.dirname(doc.htmlRel), srcDir = path.posix.dirname(doc.srcRel);
    const bodyHtml = renderMarkdownToHtml(doc.text, {
      resolveLink(href) {
        const [rawT, hash] = href.split("#"), t = rawT.split("?")[0];
        if (!t) return href;
        const matched = byRepoRel.get(path.posix.normalize(path.posix.join(srcDir, t)));
        return matched ? path.posix.relative(htmlDir, matched.htmlRel) + (hash ? `#${hash}` : "") : null;
      },
    });
    const nav = `<a class="back-link" href="${depth === 2 ? "../index.html" : "index.html"}">← 返回知识台</a><a class="back-link" href="${depth === 2 ? "../../../" : "../../"}nav/">项目总导航</a><span class="doc-path">只读渲染视图 · ${escHtml(doc.srcRel)} · 基线 ${escHtml(shortSha)}</span>`;
    writeFile(path.join(resolvedOut, doc.htmlRel), ensureMeta(`<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>${escHtml(path.basename(doc.srcRel, ".md"))} · 知识台</title>${docStyle}</head><body><header class="topbar"><div class="topbar-inner">${nav}</div></header><main class="wrap"><article>${bodyHtml}</article><footer><span>ClaimAgent 知识台 · 脱敏只读镜像</span> <a href="${escHtml(path.posix.basename(doc.mdRel))}">查看原始 Markdown</a></footer></main></body></html>`, { shortSha }, PRINT_HIDE_STYLE));
  }
  const bpRaw = readBase("blueprint/index.html").replace(/按\s*(?:0c4d7d3|[0-9a-f]{7}(?:（[^）]+）)?)\s*复核(?:\s*·\s*目标态规划)?/g, `按 ${shortSha}（${dateStr}）复核 · 目标态规划`).replace(/0c4d7d3/g, shortSha);
  const bpPatched = bpRaw.includes("data-ps-bp-nav") ? bpRaw : bpRaw.replace(/<a class="back" href="\.\.\/">[^<]*<\/a>/, (m) => `<span data-ps-bp-nav="true" style="display:inline-flex;gap:12px;align-items:center;white-space:nowrap"><a class="back" href="../../nav/">总导航</a>${m}</span>`);
  writeFile(path.join(resolvedOut, "blueprint/index.html"), ensureMeta(bpPatched, { shortSha }, PRINT_HIDE_STYLE));
  let startRaw = readBase("start/index.html").replace(/npm install 报 EPERM(?!（现已切换)/g, "npm install 报 EPERM（现已切换 bun，见 ADR 0026）");
  if (!startRaw.includes("data-ps-start-note")) {
    const note = `\n<div class="note ps-start-note" data-ps-start-note="true"><b>导航与环境提示：</b><a href="../../nav/">项目总导航</a> · <a href="../">返回协作门户</a> · 包管理器已切换为 <code>bun</code>（ADR 0026，兼容 Node ≥ 22.5）。</div>`;
    startRaw = /<nav class="stage-nav"[\s\S]*?<\/nav>/i.test(startRaw) ? startRaw.replace(/(<nav class="stage-nav"[\s\S]*?<\/nav>)/i, `$1${note}`) : startRaw.replace(/(<div class="wrap">)/i, `$1${note}`);
  }
  writeFile(path.join(resolvedOut, "start/index.html"), ensureMeta(startRaw, { shortSha }, PRINT_HIDE_STYLE));
  let letterRaw = readBase("gitlab-letter/index.html");
  if (!letterRaw.includes("data-ps-archive-banner")) {
    letterRaw = letterRaw.replace(/<body([^>]*)>/i, `<body$1><div class="ps-archive-bar no-print" data-ps-archive-banner="true" style="background:#fffbeb;color:#78350f;border-bottom:1px solid #d97706;padding:8px 16px;font-size:12px;display:flex;gap:12px;flex-wrap:wrap;align-items:center"><span>只读历史存档 · 2026-12-14 协助函原件（正文未改动）</span><a href="../../nav/">项目总导航</a><a href="../../status/">项目动态</a><a href="../">返回协作门户</a></div>`);
  }
  writeFile(path.join(resolvedOut, "gitlab-letter/index.html"), ensureMeta(letterRaw, { shortSha, frozen: true }, PRINT_HIDE_STYLE));

  const metaPath = path.join(path.dirname(resolvedOut), "dist-meta.json");
  const meta = { generatedAt: new Date().toISOString(), sha: fullSha, shortSha, filesCount: walkFiles(resolvedOut).length, kbDocsCount: docs.length, adrCount };
  writeFile(metaPath, JSON.stringify(meta, null, 2) + "\n");
  return { outDir: resolvedOut, metaPath, meta };
}

function parseArgs(argv) {
  const cmd = argv[0] && !argv[0].startsWith("-") ? argv[0] : "help", opts = {};
  for (let i = cmd === "help" ? 0 : 1; i < argv.length; i++) {
    const a = argv[i];
    if (["--dry-run", "--apply", "--live", "--json", "--contents-only"].includes(a)) opts[a.slice(2)] = true;
    else if (a.startsWith("--") && i + 1 < argv.length) opts[a.slice(2)] = argv[++i];
  }
  return { cmd, opts };
}

function validateDeployConfig(deploy, { requireSnapshots = false } = {}) {
  if (!deploy || !HOST_RE.test(deploy.host ?? "")) throw new Error("deploy.host 缺失或含非法字符");
  const portalDir = String(deploy.remotePortalDir ?? "").replace(/\/+$/, "");
  if (!SAFE_PATH_RE.test(portalDir) || !portalDir.endsWith("/portal") || portalDir === "/opt/claimagent/web" || portalDir.includes("..")) throw new Error(`拒绝执行：remotePortalDir 必须是以 /portal 结尾的安全绝对路径，当前为 ${portalDir}`);
  for (const k of ["remoteManifestPath", "remoteDriftCheckPath", "remoteReleasesDir", ...(requireSnapshots ? ["remoteStatusPath", "remoteLifecyclePath"] : [])]) {
    if (!SAFE_PATH_RE.test(String(deploy[k] ?? "")) || String(deploy[k]).includes("..")) throw new Error(`deploy.${k} 非法：${deploy[k]}`);
  }
  for (const k of ["remoteStatusPath", "remoteLifecyclePath"]) {
    if (deploy[k] && (!SAFE_PATH_RE.test(String(deploy[k])) || String(deploy[k]).includes(".."))) throw new Error(`deploy.${k} 非法：${deploy[k]}`);
  }
  return { ...deploy, remotePortalDir: portalDir };
}

const restoreCmd = (dep, backup, driftCmd) =>
  `set -e; test -d ${backup}/portal && test -f ${backup}/manifest.json; rm -rf ${dep.remotePortalDir}.rollback && cp -a ${backup}/portal ${dep.remotePortalDir}.rollback && (if [ -d ${dep.remotePortalDir} ]; then mv ${dep.remotePortalDir} ${dep.remotePortalDir}.prev; fi) && mv ${dep.remotePortalDir}.rollback ${dep.remotePortalDir} && rm -rf ${dep.remotePortalDir}.prev && cp -f ${backup}/manifest.json ${dep.remoteManifestPath}.tmp && mv -f ${dep.remoteManifestPath}.tmp ${dep.remoteManifestPath} && ${driftCmd}`;

function runDeploy({ config, configPath, outDir, statusData, apply, contentsOnly, rollback }) {
  const dep = validateDeployConfig(config.deploy);
  const driftCmd = `python3 ${dep.remoteDriftCheckPath}${contentsOnly ? " --contents-only" : ""}`;
  if (rollback) {
    if (!RELEASE_ID_RE.test(rollback)) throw new Error(`非法的 releaseId：${rollback}`);
    const backup = `${dep.remoteReleasesDir}/${rollback}`;
    if (!apply) { console.log(`[dry-run] 将从 ${backup} 回滚 ${dep.remotePortalDir} 并执行：${driftCmd}`); return 0; }
    execFileSync("ssh", [dep.host, restoreCmd(dep, backup, driftCmd)], { stdio: "inherit" });
    return 0;
  }
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  const check = checkPortalDir({ distDir: outDir, repoRoot: REPO_ROOT, expectedSha: sha, statusData });
  if (!check.ok) { console.error("本地 7 维门禁未通过，中止部署：", [...check.blockers, ...check.drifts]); return 1; }
  const rsFlags = ["--no-owner", "--no-group", "--chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r", "--exclude=.DS_Store", "--exclude=._*", "--exclude=*.tmp", "--delete"];
  const dryOut = execFileSync("rsync", ["-aniv", ...rsFlags, `${outDir}/`, `${dep.host}:${dep.remotePortalDir}/`], { encoding: "utf8" });
  console.log(dryOut);
  if (dryOut.split("\n").some((l) => /(^|\s)\.\.\//.test(l))) throw new Error("rsync 预演命中越界路径，已阻断");
  if (!apply) { console.log("[dry-run] 预演完成；传入 --apply 才会执行备份、同步与远端核验。"); return 0; }

  const staging = `${dep.remotePortalDir}.staging`, backup = `${dep.remoteReleasesDir}/portal-sync-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  execFileSync("ssh", [dep.host, `set -e; mkdir -p ${backup}; rm -rf ${staging}; cp -a ${dep.remotePortalDir} ${backup}/portal; cp -f ${dep.remoteManifestPath} ${backup}/manifest.json`], { stdio: "inherit" });
  try {
    execFileSync("rsync", ["-az", ...rsFlags, `${outDir}/`, `${dep.host}:${staging}/`], { stdio: "inherit" });
    execFileSync("ssh", [dep.host, `set -e; mv ${dep.remotePortalDir} ${dep.remotePortalDir}.prev && mv ${staging} ${dep.remotePortalDir} && rm -rf ${dep.remotePortalDir}.prev`], { stdio: "inherit" });
    const py = `import hashlib,json,os,pathlib,sys\np_dir=pathlib.Path(sys.argv[1]); m_path=pathlib.Path(sys.argv[2])\nm=json.loads(m_path.read_text('utf-8')) if m_path.exists() else {}\nfiles={k:v for k,v in (m.get('files') or {}).items() if not k.startswith('portal/')}\nfor fp in sorted(p_dir.rglob('*')):\n  if fp.is_file() and fp.name!='.DS_Store' and not fp.name.startswith('._') and not fp.name.endswith('.tmp'):\n    rel='portal/'+fp.relative_to(p_dir).as_posix()\n    files[rel[:-10] if rel.endswith('/index.html') else rel]=hashlib.sha256(fp.read_bytes()).hexdigest()\nm['files']=dict(sorted(files.items()))\ntmp=m_path.with_suffix('.tmp'); tmp.write_text(json.dumps(m,ensure_ascii=False,indent=2)+'\\n','utf-8'); os.replace(tmp,m_path)\n`;
    execFileSync("ssh", [dep.host, `python3 - ${dep.remotePortalDir} ${dep.remoteManifestPath}`], { input: py, stdio: ["pipe", "inherit", "inherit"] });
    execFileSync("ssh", [dep.host, driftCmd], { stdio: "inherit" });
  } catch (err) {
    console.error("部署失败，自动原子回滚：", backup);
    execFileSync("ssh", [dep.host, `rm -rf ${staging}; ${restoreCmd(dep, backup, driftCmd)}`], { stdio: "inherit" });
    throw err;
  }
  return 0;
}

const loadConfig = (p) => { if (!fs.existsSync(p)) throw new Error(`未找到私有配置文件：${p}；请参考 templates/portal-sync-config.example.json 复制并填写。`); return readJson(p); };

function main() {
  const { cmd, opts } = parseArgs(process.argv.slice(2));
  const configPath = path.resolve(opts.config ?? "private/portal/config.json");
  const outDir = path.resolve(opts.out ?? opts.dir ?? "private/portal/dist");
  const resolveSha = () => (opts.sha ?? execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf8" }).trim());
  const readSt = (cfg) => { const p = opts.status ? path.resolve(opts.status) : resolveCfgPath(configPath, cfg?.statusPath) ?? path.join(REPO_ROOT, "web/status/status.json"); return p && fs.existsSync(p) ? readJson(p) : null; };
  const runSelfCheck = (sha, statusData) => {
    const chk = checkPortalDir({ distDir: outDir, repoRoot: REPO_ROOT, expectedSha: sha, statusData });
    if (!chk.ok) { console.error("生成后自检失败：", [...chk.blockers, ...chk.drifts]); process.exit(1); }
  };

  if (cmd === "check") {
    const config = opts.dir ? (fs.existsSync(configPath) ? readJson(configPath) : null) : loadConfig(configPath);
    const inv = collectCoverageInventory(REPO_ROOT), res = checkPortalDir({ distDir: outDir, repoRoot: REPO_ROOT, expectedSha: resolveSha(), statusData: readSt(config) });
    let live = null;
    if (opts.live && config?.deploy?.host) {
      const dep = validateDeployConfig(config.deploy);
      const remoteSha = execFileSync("ssh", [dep.host, `grep -oE 'data-portal-sync-sha="[0-9a-f]+"' ${dep.remotePortalDir}/index.html | head -n1 || true`], { encoding: "utf8" }).trim();
      let driftOk = true;
      try { execFileSync("ssh", [dep.host, `python3 ${dep.remoteDriftCheckPath}`], { stdio: "ignore" }); } catch { driftOk = false; }
      live = { remoteSha, driftOk };
      if (!driftOk) { res.blockers.push("[阻断·live] 远端漂移检查未通过"); res.exitCode = 1; res.ok = false; }
    }
    if (opts.json) console.log(JSON.stringify({ inventory: inv, result: res, live }, null, 2));
    else {
      console.log(`已受自动/部署托管（跳过）：${inv.managedByMainRepo.length} 项\n本工具接管（portal 子树）：${inv.managedByPortalSync.join(", ")}\n检查文件数：${res.filesChecked}，阻断：${res.blockers.length}，漂移：${res.drifts.length}`);
      for (const m of [...res.blockers, ...res.drifts]) console.log("  -", m);
      if (live) console.log(`live 抽检：${live.remoteSha || "无"} driftOk=${live.driftOk}`);
    }
    process.exit(res.exitCode);
  }
  if (cmd === "update") {
    const config = loadConfig(configPath), sha = resolveSha(), statusData = readSt(config);
    const lp = opts.lifecycle ? path.resolve(opts.lifecycle) : resolveCfgPath(configPath, config.lifecyclePath) ?? path.join(REPO_ROOT, "web/status/lifecycle-data.json");
    const { metaPath, meta } = updatePortalDir({ config, repoRoot: REPO_ROOT, configPath, outDir, sha, statusData, lifecycleData: readJson(lp) });
    runSelfCheck(sha, statusData);
    console.log(`已生成 ${outDir}（${meta.filesCount} 文件，${meta.adrCount} 篇 ADR），元数据写入 ${metaPath}`);
    return;
  }
  if (cmd === "deploy") {
    const config = loadConfig(configPath);
    process.exit(runDeploy({ config, configPath, outDir, statusData: readSt(config), apply: Boolean(opts.apply), contentsOnly: Boolean(opts["contents-only"]), rollback: opts.rollback }));
  }
  if (cmd === "sync") {
    const config = loadConfig(configPath), dep = config.deploy?.host ? validateDeployConfig(config.deploy, { requireSnapshots: true }) : null;
    let tmpDir = null;
    try {
      let sp = resolveCfgPath(configPath, config.statusPath) ?? path.join(REPO_ROOT, "web/status/status.json");
      let lp = resolveCfgPath(configPath, config.lifecyclePath) ?? path.join(REPO_ROOT, "web/status/lifecycle-data.json");
      if (dep) {
        tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "portal-sync-"));
        sp = path.join(tmpDir, "status.json"); lp = path.join(tmpDir, "lifecycle-data.json");
        fs.writeFileSync(sp, execFileSync("ssh", [dep.host, `cat ${dep.remoteStatusPath}`], { encoding: "utf8" }));
        fs.writeFileSync(lp, execFileSync("ssh", [dep.host, `cat ${dep.remoteLifecyclePath}`], { encoding: "utf8" }));
      }
      const sha = resolveSha(), statusData = readJson(sp), lifecycleData = readJson(lp);
      updatePortalDir({ config, repoRoot: REPO_ROOT, configPath, outDir, sha, statusData, lifecycleData });
      runSelfCheck(sha, statusData);
      process.exit(runDeploy({ config, configPath, outDir, statusData, apply: Boolean(opts.apply), contentsOnly: Boolean(opts["contents-only"]) }));
    } finally { if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true }); }
  }
  console.log("用法：node scripts/portal-sync.mjs <check|update|deploy|sync> [--config path] [--dir|--out dist] [--dry-run|--apply] [--live] [--json]");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
