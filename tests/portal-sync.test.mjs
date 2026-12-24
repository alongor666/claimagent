import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkPortalDir, collectKbDocs, mergePortalManifest, renderMarkdownToHtml, updatePortalDir } from "../scripts/portal-sync.mjs";

const tempDirs = [];
const makeTemp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); tempDirs.push(d); return d; };
const write = (root, rel, c) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, c); return f; };
const SHA_A = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678", SHA_B = "b2c3d4e5f60718293a4b5c6d7e8f901234567890";

function makeSyntheticRepo() {
  const repo = makeTemp("portal-sync-repo-");
  write(repo, "README.md", "# 总览\n\n[![CI](https://img.shields.io/badge/ci-ok-green)](https://example.com) [`cfg` 文件](docs/governance/rules.md) [缺](src/miss.ts)\n");
  write(repo, "AGENTS.md", "# 协作规约\n\n- 合成数据\n- [变更闸门](docs/governance/change-gate.md)\n- [治理总览](docs/governance/README.md)\n");
  write(repo, "docs/01-architecture.md", "# 架构\n\n| 层 | 说明 |\n| :--- | :--- |\n| 规则 | 确定性 |\n");
  write(repo, "docs/governance/README.md", "# 治理总览\n\n参见 [rules](rules.md)\n");
  write(repo, "docs/governance/rules.md", "# 规则集\n\n> 只增不松\n");
  write(repo, "docs/governance/pr-workflow.md", "# PR 流程\n\n1. 建分支\n");
  write(repo, "docs/governance/change-gate.md", "# 变更闸门\n\n五要素\n");
  write(repo, "docs/governance/deploy-and-ruleset.md", "# 部署与主干规则集\n\n备份与回滚\n");
  write(repo, "docs/governance/internal-platform.md", "# 内部平台\n\n复用登录态\n");
  write(repo, "docs/decisions/README.md", "# 决策索引\n\n| 编号 | 标题 |\n| --- | --- |\n| [0001](0001-base.md) | 基线 |\n");
  write(repo, "docs/decisions/0001-base.md", "# 0001 · 基线\n\n```yaml\nid: 0001\ndate: 2026-12-13\nstatus: accepted\n```\n\n## 背景\n示例\n");
  write(repo, "docs/decisions/0002-demo.md", "# 0002. 简化流程\n\n- status: proposed\n- date: 2026-12-20\n\n## 背景\n示例\n");
  write(repo, "templates/task-card.md", "# 任务卡\n");
  write(repo, "templates/agent-card.md", "# Agent 卡\n");
  write(repo, "templates/workbuddy-skills/v4-single-case-demo/SKILL.md", "# V4 单案演示技能\n");
  for (const p of ["web/nav/index.html", "web/status/index.html", "web/status/lifecycle.html", "web/chat/index.html", "web/workbuddy/index.html"]) write(repo, p, `<html lang="zh-CN"><head><title>${p}</title></head><body></body></html>`);

  const baseline = path.join(repo, "baseline");
  const sec = ["overview", "background", "process", "results", "collaboration", "platform", "knowledge", "decisions", "risks", "kickoff", "onboarding"];
  const idxHtml = `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><title>门户</title><link rel="stylesheet" href="portal.css"></head><body>
<header class="topbar"><div class="actions"><a class="btn" href="../status/">动态</a><a class="btn" href="deck/">简报</a><button class="btn" id="refresh">刷新</button></div></header>
<div class="chips"><span class="chip" id="main-tests" hidden><b id="main-test-count"></b> 项主干测试</span></div></div><aside class="hero-status"><span id="phase-text"></span><div id="bar"></div><span id="progress-text"></span><span id="updated"></span></aside>
<section id="overview"><h3>到哪了</h3><p>模块开发已于 12/15 节点启动。</p><div class="note">30 秒路线；角色与模块对应人待会议确认。</div></section>
<section id="background"></section>
<section id="process"><h2>过程</h2><p class="sec-desc">从第 0 步到完成，当前处于第 2 步。</p><div class="timeline"><div class="phase"><div class="sum">12/20–12/21 待开始</div></div></div><div class="note warn">阶段配对尚未在会议上确认</div></section>
<section id="results"><span id="main-ci-summary"></span><a id="main-ci-run"></a><div class="note warn">代码目前只实现 R3/R4/R8/R9；其余 8 条尚未开发。</div></section>
<section id="collaboration"><p><a href="start/">第一次交付，从这里开始</a> · <a href="start/#stage-c">打包命令</a> · <a href="start/#stage-d">查询回执与修回</a></p></section><section id="platform"><p><a href="start/#github">负责人接续与网络排查</a> · <a href="#workbuddy">查看同事交付步骤</a></p></section><section id="knowledge"></section>
<section id="decisions"><h3>ADR</h3><ul><li>0001</li><li>0004</li></ul></section>
<section id="risks"><code>npm run status</code><h3>接下来 7 天</h3><ol><li>12/14 开营</li></ol></section>
<section id="kickoff"><h2>9. 首次会议与准备</h2><p>历史准备表</p></section><section id="onboarding"><div class="note"><b>第一次开发：</b>打开 <a href="start/">开发准备（离线版）</a>，核对基线、跑检查、打包并查回执。</div><p><a href="deck/#p2">兜底简报</a> · <a href="start/#other">兜底准备</a></p></section>
<script>function loadStatus(){}</script></body></html>`;
  write(baseline, "portal.css", "body{background:#f5f6fa;color:#111}");
  write(baseline, "index.html", idxHtml);
  write(baseline, "deck/index.html", `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><title>简报</title><style>@media print{.slide{page-break-after:always}}</style></head><body><section class="slide"><header class="top"><div class="brand">ClaimAgent</div><div class="page num">01/02</div></header></section><section class="slide alt"><table><tr><td id="deck-test-cell">2026-12-14 初始快照：134 项主干测试通过</td></tr><tr><td>下一步</td><td>首次会议定角色与模块</td></tr></table><a href="0004-optional-pr-review.md">独立评审按需发起</a></section><script>fetch("../../status/status.json")</script></body></html>`);
  write(baseline, "kb/index.html", `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><title>知识台</title><style>:root{--bg:#0b1020;--panel2:#1b2338;--line:#26304a;--text:#e6ebf5}</style></head><body><header><h1>ClaimAgent 知识台</h1></header><div class="note">用法说明</div></body></html>`);
  write(baseline, "kb/docs/0001-base.html", `<!doctype html><html lang="zh-CN"><head><style>:root{--bg:#0b1020;--muted:#8b97b0}</style></head><body></body></html>`);
  write(baseline, "blueprint/index.html", `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><title>终局蓝图</title></head><body><header><div class="bar"><nav aria-label="目录"><a href="#a">A</a></nav><a class="back" href="../">← 协作门户</a></div></header><footer>按 0c4d7d3 复核</footer></body></html>`);
  write(baseline, "start/index.html", `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><title>开发准备</title><style>.note{margin:12px 0}</style></head><body><div class="wrap"><nav class="stage-nav"><a href="#a">A</a></nav><p>npm install 报 EPERM</p></div></body></html>`);
  write(baseline, "gitlab-letter/index.html", `<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><title>历史协助函</title></head><body><p>当前处于第 2 步 待会议确认</p></body></html>`);

  const config = { projectTitle: "示例门户", baselineDir: baseline, contacts: [], principles: [], decisions: [] };
  const statusData = { currentPhase: 5, progress: 97, phases: [{ id: 5, title: "模拟系统封板", date: "12/20–12/22", status: "current", summary: "验收收口" }], announcements: [], next: ["完成剩余签收"], metrics: { testCount: 1111 } };
  return { repo, config, statusData, lifecycleData: { counts: { gatesClosed: 4, gatesTotal: 7 } }, secCount: sec.length };
}

afterEach(() => { while (tempDirs.length) fs.rmSync(tempDirs.pop(), { recursive: true, force: true }); });

describe("renderMarkdownToHtml", () => {
  it("转义 XSS、阻断危险及协议相对链接、嵌套行内代码零 NUL 且徽章不破损", () => {
    const md = `# 标题\n\n<script>alert(1)</script> [![CI](https://img.shields.io/x)](https://example.com) [\`code\` 链接](docs/a.md) [危1](javascript:alert(2)) [危2](//evil.com/x.js) [危3](data:text/html,hi)\n\n| 列1 | 列2 |\n| :--- | :--- |\n| \`a<b\` | **粗体** *斜体* |\n\n\`\`\`js\nconst x = '<img onerror=alert(3)>';\n\`\`\``;
    const html = renderMarkdownToHtml(md);
    expect(html).not.toContain("\u0000");
    expect(html).not.toContain("</a>]");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain('href="javascript:');
    expect(html).not.toContain('href="//evil.com');
    expect(html).not.toContain('href="data:');
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain("<code>code</code> 链接");
    expect(html).toContain("<code>a&lt;b</code>");
  });
});

describe("collectKbDocs & mergePortalManifest", () => {
  it("枚举兼容映射并阻断命名冲突；清单规范化尾斜杠键并过滤临时文件", () => {
    const { repo } = makeSyntheticRepo();
    const map = new Map(collectKbDocs(repo).map((d) => [d.srcRel, d.mdRel]));
    expect(map.get("README.md")).toBe("kb/README.md");
    expect(map.get("docs/decisions/README.md")).toBe("kb/docs/README.md");
    expect(map.get("docs/governance/README.md")).toBe("kb/docs/governance-README.md");
    expect(map.get("docs/governance/rules.md")).toBe("kb/docs/rules.md");
    expect(map.get("docs/governance/change-gate.md")).toBe("kb/docs/change-gate.md");
    expect(map.get("docs/governance/deploy-and-ruleset.md")).toBe("kb/docs/deploy-and-ruleset.md");
    expect(map.get("docs/governance/internal-platform.md")).toBe("kb/docs/internal-platform.md");
    expect(map.get("templates/agent-card.md")).toBe("kb/docs/agent-card.md");
    expect(map.get("templates/workbuddy-skills/v4-single-case-demo/SKILL.md")).toBe("kb/docs/v4-single-case-demo-skill.md");
    write(repo, "docs/README.md", "# 冲突\n");
    expect(() => collectKbDocs(repo)).toThrow(/命名冲突/);

    const existing = { metrics: { testCount: 1111 }, files: { "nav/": "k-nav", "portal/": "old", "portal/kb/docs/0001-rm.md": "rm" } };
    const merged = mergePortalManifest(existing, { "index.html": "new-i", "portal/kb/docs/0042.md": "new-42", ".DS_Store": "bad", "kb/a.tmp": "tmp" });
    expect(merged.metrics).toEqual({ testCount: 1111 });
    expect(merged.files).toEqual({ "nav/": "k-nav", "portal/": "new-i", "portal/kb/docs/0042.md": "new-42" });
  });
});

describe("原地 Patch 更新、7 维门禁与安全护栏", () => {
  it("收敛为 4 页结构、保留全站精美排版、无重复顶栏、暗色 KB、零 NUL、幂等且通过门禁", () => {
    const { repo, config, statusData, lifecycleData } = makeSyntheticRepo();
    const outDir = path.join(repo, "out", "dist");
    const res = updatePortalDir({ config, repoRoot: repo, outDir, sha: SHA_A, statusData, lifecycleData });
    expect(fs.existsSync(res.metaPath) && !fs.existsSync(path.join(outDir, "dist-meta.json"))).toBe(true);
    expect(fs.existsSync(path.join(outDir, "deck/index.html"))).toBe(false);
    expect(fs.existsSync(path.join(outDir, "start/index.html"))).toBe(false);

    const idx = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
    expect((idx.match(/<section id="/g) ?? []).length).toBe(11);
    expect(idx).toContain('href="portal.css"');
    expect(idx).toContain('class="timeline"');
    expect(idx).toContain("function loadStatus()");
    expect(idx).toContain("lastCiSha");
    expect(idx).toContain("data-ps-chip-servers");
    expect(idx).toContain("<b>2</b> 篇 ADR");
    expect(idx).toContain("ps-kickoff-archive");
    expect(idx).toContain("@media (max-width:640px){.topbar .actions{overflow-x:auto;white-space:nowrap;max-width:100%}}");
    expect(idx).toContain('href="../workbuddy/"');
    expect(idx).toContain('href="kb/AGENTS.html"');
    expect(idx).toContain('href="../status/lifecycle.html"');
    expect(idx).not.toContain('href="deck/"');
    expect(idx).not.toContain('href="start/"');
    expect(idx).not.toMatch(/href="(?:deck|start)\//i);
    expect(idx).not.toContain("当前处于第 2 步");

    const kbIdx = fs.readFileSync(path.join(outDir, "kb/index.html"), "utf8");
    expect(kbIdx).toContain("--panel2:#1b2338");
    expect(kbIdx).toContain("background:var(--panel2)");
    expect(fs.readFileSync(path.join(outDir, "kb/README.html"), "utf8")).not.toContain("\u0000");
    const agentsKb = fs.readFileSync(path.join(outDir, "kb/AGENTS.html"), "utf8");
    expect(agentsKb).toContain('href="docs/change-gate.html"');
    expect(agentsKb).toContain('href="docs/governance-README.html"');

    const bp = fs.readFileSync(path.join(outDir, "blueprint/index.html"), "utf8");
    expect((bp.match(/<nav\b/g) ?? []).length).toBe(1);
    expect(bp).toContain("目标态规划");
    const letter = fs.readFileSync(path.join(outDir, "gitlab-letter/index.html"), "utf8");
    expect(letter).toContain('data-archived-frozen="true"');
    expect(letter).toContain("当前处于第 2 步 待会议确认");
    expect(letter).toContain("data-ps-print-hide");

    updatePortalDir({ config, repoRoot: repo, outDir, sha: SHA_A, statusData, lifecycleData });
    expect((fs.readFileSync(path.join(outDir, "gitlab-letter/index.html"), "utf8").match(/data-ps-archive-banner/g) ?? []).length).toBe(1);
    expect(checkPortalDir({ distDir: outDir, repoRoot: repo, expectedSha: SHA_A, statusData, checkGitClean: false }).exitCode).toBe(0);
  });

  it("拦截 SHA/阶段/测试数漂移、注释伪造 frozen、过期测试数 1,083、CDN 与死链", () => {
    const { repo, config, statusData, lifecycleData } = makeSyntheticRepo();
    const outDir = path.join(repo, "out", "dist");
    updatePortalDir({ config, repoRoot: repo, outDir, sha: SHA_A, statusData, lifecycleData });
    expect(checkPortalDir({ distDir: outDir, repoRoot: repo, expectedSha: SHA_B, statusData, checkGitClean: false }).exitCode).toBe(2);
    const driftSt = checkPortalDir({ distDir: outDir, repoRoot: repo, expectedSha: SHA_A, statusData: { ...statusData, currentPhase: 6, metrics: { testCount: 1200 } }, checkGitClean: false });
    expect(driftSt.exitCode).toBe(2);
    expect(driftSt.drifts.some((d) => d.includes("currentPhase")) && driftSt.drifts.some((d) => d.includes("testCount"))).toBe(true);

    write(outDir, "index.html", fs.readFileSync(path.join(outDir, "index.html"), "utf8") + '<!-- data-archived-frozen="true" --><p>1,083 12/20–12/21 待开始</p><a href="missing.html">x</a><script src="https://esm.sh/x"></script>');
    const multi = checkPortalDir({ distDir: outDir, repoRoot: repo, expectedSha: SHA_A, statusData, checkGitClean: false });
    expect(multi.exitCode).toBe(1);
    expect(multi.blockers.some((b) => b.includes("1,083"))).toBe(true);
    expect(multi.blockers.some((b) => b.includes("矛盾"))).toBe(true);
    expect(multi.blockers.some((b) => b.includes("4-死链"))).toBe(true);
    expect(multi.blockers.some((b) => b.includes("esm.sh"))).toBe(true);
  });

  it("8-减法回归：残留已下线 deck/index.html 或 start/index.html 时阻断", () => {
    for (const legacy of ["deck/index.html", "start/index.html"]) {
      const { repo, config, statusData, lifecycleData } = makeSyntheticRepo();
      const outDir = path.join(repo, "out", "dist");
      updatePortalDir({ config, repoRoot: repo, outDir, sha: SHA_A, statusData, lifecycleData });
      write(outDir, legacy, '<!doctype html><html lang="zh-CN"><head><meta name="viewport" content="width=device-width"><meta name="robots" content="noindex, nofollow"><title>残留</title></head><body></body></html>');
      const res = checkPortalDir({ distDir: outDir, repoRoot: repo, expectedSha: SHA_A, statusData, checkGitClean: false });
      expect(res.exitCode).toBe(1);
      expect(res.blockers.some((b) => b.includes("8-减法回归") && b.includes(legacy))).toBe(true);
    }
  });

  it("部署护栏阻断 SSH 选项注入、非 /portal 目录与 ../. 路径穿越", () => {
    const tmp = makeTemp("ps-guard-"), cfg = JSON.parse(fs.readFileSync("templates/portal-sync-config.example.json", "utf8"));
    const runBad = (patch, extra = []) => {
      const p = write(tmp, `${Math.random()}.json`, JSON.stringify({ ...cfg, deploy: { ...cfg.deploy, ...patch } }));
      try { execFileSync("node", ["scripts/portal-sync.mjs", "deploy", "--config", p, ...extra], { stdio: "pipe" }); return ""; }
      catch (e) { return String(e.stderr); }
    };
    expect(runBad({ host: "-Jfoo@bar" })).toMatch(/deploy\.host/);
    expect(runBad({ host: "demo-host", remotePortalDir: "/opt/claimagent/web" })).toMatch(/\/portal/);
    expect(runBad({ host: "demo-host" }, ["--rollback", ".."])).toMatch(/releaseId/);
    expect(runBad({ host: "demo-host" }, ["--rollback", "."])).toMatch(/releaseId/);
  });
});
