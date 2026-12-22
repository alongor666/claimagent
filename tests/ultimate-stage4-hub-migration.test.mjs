import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  OFFLINE_FILES,
  inlineLocalStylesheets,
  renderOfflineSuite,
  renderStandaloneHtml,
  syncStatusFromLifecycle,
} from "../scripts/update-lifecycle.mjs";

const read = path => readFileSync(path, "utf-8");

describe("Stage 4 终极整合版：角色首页、外围壳、协作换装与 classic 修复", () => {
  it("web/chat/index.html 符合 Role-First + Codex 展开壳与回归锁", () => {
    const html = read("web/chat/index.html");
    const typographyLinks = html.match(/href="typography\.css"/g) ?? [];
    expect(typographyLinks).toHaveLength(1);
    expect(html).toContain('href="core/design-tokens.css"');
    expect(html).toContain('href="core/ultimate-rail.css"');
    expect(html).toContain('src="core/ultimate-rail.js"');
    expect(html).toContain('href="home.css"');
    expect(html).toContain('data-shell-mode="expanded"');
    expect(html).toContain('data-ultimate-view="hub"');
    expect(html).not.toContain('class="hub-topbar"');
    expect(html).not.toContain('class="hub-segmented"');
    expect(html).toContain("管理总控");
    expect(html).toContain("30 秒导览");
    expect(html).toContain("项目总导航");
    expect(html).toContain("打开实时管理看板");
    expect(html).toContain('id="simulation"');
    expect(html).toContain('id="hub-status"');
    expect(html).toContain('id="role-banner"');
    expect(html).toContain("legacy-archive");
    expect(html).toContain("安安（AI 理赔管家）");
    expect(html).toContain("专属理赔管家");
  });

  it("web/chat/home.js 保留旧链接重定向、短片检查并新增双服权限探活", () => {
    const js = read("web/chat/home.js");
    expect(js).toContain('location.replace("live.html" + search + hash)');
    expect(js).toContain('fetch(file, { method: "HEAD", redirect: "error" })');
    expect(js).toContain("api/health");
    expect(js).toContain("../claimagent-v4-single/api/health");
    expect(js).toContain("api/v3/rooms");
    expect(js).toContain("api/v3/quality?view=scope");
  });

  it("web/workbuddy/index.html 修复硬编码 ../portal/ 并换装浅灰白极简壳", () => {
    const html = read("web/workbuddy/index.html");
    expect(html).not.toContain("返回协作门户");
    expect(html).toContain('href="../nav/"');
    expect(html).toContain('href="../chat/"');
    expect(html).toContain("data-portal hidden");
    expect(html).toContain("../portal-link.js");
    expect(html).toContain("#F5F5F7");
    expect(html).toContain("#0071E3");
    expect(html).toContain('id="copy-prompt"');
    expect(html).toContain('id="workbuddy-prompt"');
  });

  it("web/plan/index.html 切换 Apple 浅灰白主色且保留表单契约", () => {
    const html = read("web/plan/index.html");
    expect(html).not.toContain("var(--red)");
    expect(html).toContain("--bg:#F5F5F7");
    expect(html).toContain("--accent:#0071E3");
    expect(html).toContain('id="btnSubmit"');
    expect(html).toContain('src="form.js"');
    expect(html).toContain('href="../nav/"');
    expect(html).toContain('href="../chat/"');
  });

  it("web/chat/app.js 清零 Classic P0 缺陷与冲突文案", () => {
    const js = read("web/chat/app.js");
    expect(js).not.toContain("外部体验者无需平台账号");
    expect(js).toContain("登录既有平台会话后");
    expect(js).not.toContain("msg.body.slice(0, 32)");
    expect(js.match(/String\(msg\.body \?\? ""\)\.slice\(0, 32\)/g)).toHaveLength(2);
    const finStart = js.indexOf("const finCard = el(\"section\", \"cockpit-card\");");
    const finHeadAppend = js.indexOf("finCard.append(finHead);", finStart);
    const finItemsLoop = js.indexOf("for (const f of snap.financeItems)", finStart);
    const finUlAppend = js.indexOf("finCard.append(ul);", finStart);
    expect(finStart).toBeGreaterThan(-1);
    expect(finHeadAppend).toBeGreaterThan(finStart);
    expect(finItemsLoop).toBeGreaterThan(finHeadAppend);
    expect(finUlAppend).toBeGreaterThan(finItemsLoop);
  });

  it("外围三页复用 status-shell.css 且 update-lifecycle 支持样式内联、三件套标记与单源同步", () => {
    const statusHtml = read("web/status/index.html");
    const lifecycleHtml = read("web/status/lifecycle.html");
    const navHtml = read("web/nav/index.html");
    expect(statusHtml).toContain('href="./status-shell.css"');
    expect(lifecycleHtml).toContain('href="./status-shell.css"');
    expect(navHtml).toContain('href="../status/status-shell.css"');
    expect(statusHtml).toContain("function applyOfflineLinks()");
    expect(lifecycleHtml).toContain("dataset.offlineSuite");

    const inlined = inlineLocalStylesheets(
      '<link rel="stylesheet" href="./status-shell.css">',
      "web/status",
    );
    expect(inlined).toContain('<style data-inlined-href="./status-shell.css">');
    expect(inlined).toContain("--bg: #F5F5F7;");

    const standalone = renderStandaloneHtml({
      templateHtml: lifecycleHtml,
      manifest: { title: "示例" },
      data: { schemaVersion: 1 },
    });
    expect(standalone).toContain('data-offline-bundle="true"');
    expect(standalone).not.toContain('data-offline-suite="true"');
    expect(standalone).toContain('<style data-inlined-href="./status-shell.css">');

    const suite = renderOfflineSuite({
      navHtml,
      lifecycleHtml,
      statusHtml,
      manifest: { title: "示例" },
      lifecycleData: { schemaVersion: 1 },
      statusData: { progress: 95, phases: [] },
    });
    for (const file of Object.values(OFFLINE_FILES)) {
      expect(suite[file]).toContain('data-offline-suite="true"');
      expect(suite[file]).toContain("<style data-inlined-href=");
      expect(suite[file]).toContain("--ink-on: #0B0E14;");
    }
    expect(suite[OFFLINE_FILES.status]).toContain("position: static;");
    expect(suite[OFFLINE_FILES.lifecycle]).toContain("position: static;");

    const sha = "b".repeat(40);
    const synced = syncStatusFromLifecycle(
      {
        progress: 95,
        phases: [{ id: 5, status: "current" }],
        announcements: [{ title: "keep" }],
        metrics: { demo: "online", lastDeploy: "2026-12-19", openIssues: 1, openPRs: 1, lastCi: "pending", lastCiSha: null },
      },
      {
        updatedAt: "2026-12-20T03:00:00.000Z",
        counts: { openIssues: 7, openPRs: 2 },
        main: { sha, ci: "success" },
      },
    );
    expect(synced.metrics).toEqual({
      demo: "online",
      lastDeploy: "2026-12-19",
      openIssues: 7,
      openPRs: 2,
      lastCi: "success",
      lastCiSha: sha,
    });
    expect(synced.updatedAt).toBe("2026-12-20T03:00:00.000Z");
    expect(synced.phases).toHaveLength(1);
    expect(synced.announcements).toHaveLength(1);
  });
});
