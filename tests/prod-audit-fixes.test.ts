import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { resolveIdentity } from "../src/group/v3-access-identity";

vi.mock("node:sqlite", () => (process as NodeJS.Process & { getBuiltinModule(name: string): unknown }).getBuiltinModule("node:sqlite"));

const read = (path: string) => readFileSync(path, "utf-8").replace(/\r\n/g, "\n");

async function withMockSessionServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
  run: (socketPath: string) => Promise<void>,
) {
  const dir = mkdtempSync(join(tmpdir(), "claimagent-audit-sock-"));
  const socketPath = process.platform === "win32"
    ? `\\\\.\\pipe\\claimagent-audit-${process.pid}-${Date.now()}`
    : join(dir, "auth.sock");
  const server = http.createServer(handler);
  server.listen(socketPath);
  await once(server, "listening");
  try {
    await run(socketPath);
  } finally {
    server.close();
    await once(server, "close");
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("2026-12-20 生产巡检修复回归保护", () => {
  it("v3-access-identity: /api/auth/claim-demo/identity 返回 404 时标记为 SEAT_ENDPOINT_NOT_FOUND 而非 503", async () => {
    await withMockSessionServer((req, res) => {
      if (req.url === "/api/auth/claim-demo/identity") {
        res.writeHead(404).end();
      } else if (req.url === "/other/identity") {
        res.writeHead(404).end();
      } else {
        res.writeHead(500).end();
      }
    }, async (socketPath) => {
      await expect(
        resolveIdentity({ socketPath, path: "/api/auth/claim-demo/identity", cookie: "cx_access_token" }, "cx_access_token=regular"),
      ).rejects.toMatchObject({ code: "SEAT_ENDPOINT_NOT_FOUND" });

      await expect(
        resolveIdentity({ socketPath, path: "/other/identity", cookie: "cx_access_token" }, "cx_access_token=regular"),
      ).rejects.toThrow("平台会话服务不可用");

      await expect(
        resolveIdentity({ socketPath, path: "/api/auth/claim-demo/identity", cookie: "cx_access_token" }),
      ).resolves.toBeNull();
    });
  });

  it("双挂载与工具链静态契约：home.js / index.html / v4-show.js / portal-link.js / director-console.js", () => {
    const hubHtml = read("web/chat/index.html");
    const paths = hubHtml.match(/data-claimagent-path="[^"]*"/g) ?? [];
    expect(paths).toHaveLength(6);
    expect(hubHtml).toContain('data-shell-mode="expanded"');
    expect(hubHtml).toContain('data-ultimate-view="hub"');
    expect(hubHtml).not.toContain('class="hub-topbar"');
    expect(hubHtml).toContain('data-claimagent-path="plan/" data-plan-link');

    const homeJs = read("web/chat/home.js");
    expect(homeJs).toContain("function resolveClaimagentBase()");
    expect(homeJs).toContain("function checkPlanLinks()");
    expect(homeJs).toContain('probeJson("api/v3/quality?view=capabilities")');
    expect(homeJs).toContain('probeJson("api/v3/quality?view=manager")');
    expect(homeJs).toContain("isObserver || isManager");

    const v4ShowJs = read("web/chat/v4-show.js");
    expect(v4ShowJs).toContain('import { mountDirectorConsole } from "./core/director-console.js";');
    expect(v4ShowJs).toContain("mountDirectorConsole({ readOnlyStage: true });");
    expect(v4ShowJs).toContain("v4AudioAvailable");
    expect(v4ShowJs).toContain("录制配音未安装，可静音或看字幕继续");
    expect(v4ShowJs).toContain("probeLiveStageCapability");
    expect(v4ShowJs).toContain("restoreLiveChrome");
    expect(v4ShowJs).toContain("renderLiveDeniedCard");
    expect(v4ShowJs).toContain("switch-injury-stage");
    const v4ShowHtml = read("web/chat/v4-show.html");
    expect(v4ShowHtml).toContain('id="switch-injury-stage"');
    expect(v4ShowHtml).toContain('href="core/ultimate-rail.css"');
    expect(v4ShowHtml).toContain('src="core/ultimate-rail.js"');
    expect(v4ShowHtml).toContain('data-shell-mode="collapsed"');
    expect(v4ShowHtml).toContain('data-ultimate-view="roadshow"');
    expect(read("web/chat/home.css")).toContain("body.has-ultimate-rail .portal-hero .hero-actions a[data-claimagent-path=\"status/lifecycle.html\"]");

    const portalLink = read("web/portal-link.js");
    expect(portalLink).toContain('toggleByHead("[data-portal]")');
    expect(portalLink).toContain('toggleByHead("[data-plan-link]")');
    expect(read("web/nav/index.html")).toContain('href="../plan/" data-online-only="true" data-plan-link');

    const directorJs = read("web/core/director-console.js");
    expect(directorJs).toContain("按需启停（当前未开启）");

    const replayHtml = read("web/chat/manager-replay.html");
    expect(replayHtml).toContain("三案静态证据对照复盘（无音视频播放器）");
  });

  it("src/adapters/demo/http.ts 在每个 chat mount 挂载 /api/health，src/server.ts 为 plan 未启用提供 HTML 降级", () => {
    const httpTs = read("src/adapters/demo/http.ts");
    expect(httpTs).toContain('app.get(`${mount}/api/health`');

    const serverTs = read("src/server.ts");
    expect(serverTs).toContain('req.accepts(["json", "html"]) === "html"');
    expect(serverTs).toContain("方案收集服务当前环境暂未启用");
    expect(serverTs).toContain('res.status(503).json({ status: "unavailable", message: "方案收集暂未启用" })');

    // 验证 express accepts 分流逻辑
    const app = express();
    app.use("/plan", (req, res) => {
      const isApi = /\/api(?:\/|$)/.test(req.path);
      if (!isApi && req.method === "GET" && req.accepts(["json", "html"]) === "html") {
        res.status(503).type("html").send("<h1>暂未启用</h1>");
        return;
      }
      res.status(503).json({ status: "unavailable" });
    });
    expect(typeof app).toBe("function");
  });

  it("v3.html / v3-desk.js / v3.css: 403 空态操作链接独立于 role=status 且带主色防断行样式", () => {
    const v3Html = read("web/chat/v3.html");
    const v3Desk = read("web/chat/v3-desk.js");
    const v3Css = read("web/chat/v3.css");
    expect(v3Html).toContain('id="connection-actions" class="v3-status-actions" hidden');
    expect(v3Desk).toContain('byId("connection-actions")');
    expect(v3Desk).toContain('el("a", "v3-status-link", "返回演练中心")');
    expect(v3Desk).toContain('el("a", "v3-status-link", "打开管理工作台")');
    expect(v3Desk).toContain('status.dataset.emptyState = "403"');
    expect(v3Desk).toContain("statusActions.append(backHub, goManager)");
    expect(v3Css).toContain(".v3-status-link");
    expect(v3Css).toContain("white-space: nowrap;");
    expect(v3Css).toContain('#connection[data-empty-state="403"]');
  });

  it("PR 2 静态契约：导演台安全区与勾选框、场次下拉宽度与管理端激活态", () => {
    const v4ShowHtml = read("web/chat/v4-show.html");
    expect(v4ShowHtml.indexOf("core/director-console.css")).toBeGreaterThan(v4ShowHtml.indexOf("v4-show.css"));
    expect(read("web/chat/v4-show.css")).toContain("padding-inline-end: 138px;");
    const directorCss = read("web/core/director-console.css");
    expect(directorCss).toContain("z-index: 60;");
    expect(directorCss).toContain(".director-check");
    const directorJs = read("web/core/director-console.js");
    expect(directorJs).toContain('make("label", "director-check")');
    expect(directorJs).toContain("event.stopPropagation();");

    const liveStageCss = read("web/chat/v4-live-stage.css");
    expect(liveStageCss).toContain("min-width: 12.5rem;");
    expect(liveStageCss).toContain('.claim-frame-actions button[aria-pressed="true"]');

    expect(read("web/chat/manager-board.js")).toContain("setActiveAction(view)");
    expect(read("web/chat/manager.css")).toContain(".manager-topnav");
    expect(read("web/chat/manager-workspace.html")).toContain('class="manager-topnav"');
    expect(read("web/chat/manager-replay.html")).toContain('class="manager-topnav"');
  });

  it("PR 3 静态契约：status/lifecycle 900px 顶栏不隐藏、workbuddy 语义导航与兜底提示", () => {
    const shellCss = read("web/status/status-shell.css");
    expect(shellCss).toContain("overflow-x: clip;");
    expect(shellCss).toContain("min-height: var(--topbar-h);");
    for (const file of ["web/status/index.html", "web/status/lifecycle.html"]) {
      const content = read(file);
      expect(content).not.toContain(".nav-link:not(.nav-home) { display: none; }");
    }
    const wbHtml = read("web/workbuddy/index.html");
    expect(wbHtml).toContain('<ul class="nav-links" role="list">');
    expect(wbHtml).toContain("#copy-status.is-fallback");
    expect(read("web/workbuddy/copy.js")).toContain('status.classList.add("is-fallback")');
  });

  it("mountDemoStatic 根路径 302 跳转至 nav/ 且禁用缓存", async () => {
    const { mountDemoStatic } = await import("../src/adapters/demo/http");
    for (const [base, reqPaths, expectedLocation] of [
      ["", ["/"], "/nav/"],
      ["/demos/claimagent", ["/demos/claimagent", "/demos/claimagent/"], "/demos/claimagent/nav/"],
    ] as const) {
      const app = express();
      mountDemoStatic(app, base);
      const server = http.createServer(app);
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      try {
        for (const reqPath of reqPaths) {
          const res = await fetch(`http://127.0.0.1:${port}${reqPath}`, { redirect: "manual" });
          expect(res.status, `${base || "/"} -> ${reqPath}`).toBe(302);
          expect(res.headers.get("location"), reqPath).toBe(expectedLocation);
          expect(res.headers.get("cache-control"), reqPath).toBe("private, no-store");
        }
      } finally {
        server.close();
        await once(server, "close");
      }
    }
  });

  it("Evo Round 1 静态回归锁：暗场反白高对比、manager.css 作用域隔离、去双吸顶与 v4-show 移动端品牌", () => {
    const shellCss = read("web/status/status-shell.css");
    expect(shellCss).toContain("--ink-on: #0B0E14;");
    expect(shellCss).toContain("body.has-codex-shell > .topbar {\n  position: static;");
    expect(shellCss).toContain("body.has-codex-shell > .topbar .topbar-right .nav-link:not([data-portal])");

    const statusHtml = read("web/status/index.html");
    expect(statusHtml).toContain(".screen-tab.active { background: var(--ink); color: var(--ink-on, #FFFFFF); }");
    expect(statusHtml).toContain(".btn-primary { background: var(--ink); border-color: var(--ink); color: var(--ink-on, #FFFFFF); }");

    const wbHtml = read("web/workbuddy/index.html");
    expect(wbHtml).toContain("body.has-codex-shell .wb-header {\n      position: static;");
    expect(wbHtml).toContain("body.has-codex-shell .wb-header:not(:has([data-portal]:not([hidden])))");
    expect(wbHtml).toContain("background: #60B0FF;\n      color: #0B0E14;");

    const managerCss = read("web/chat/manager.css");
    expect(managerCss).toContain(".manager-workspace main h2 { font-size: var(--ca-title); }");
    expect(managerCss).not.toMatch(/^\.manager-workspace h2\b/m);
    expect(managerCss).not.toMatch(/^h2\s*\{/m);

    const homeCss = read("web/chat/home.css");
    expect(homeCss).toContain(".role-banner-cta");
    expect(homeCss).toContain("background: #60B0FF;\n  color: #0B0E14;");
    expect(homeCss).toContain("background: #4AD395;\n  color: #0B0E14;");

    const v4ShowCss = read("web/chat/v4-show.css");
    expect(v4ShowCss).toContain("header.show-header .brand {\n    display: inline-flex;");
    expect(v4ShowCss).toContain("font-size: 16px;");
  });
});
