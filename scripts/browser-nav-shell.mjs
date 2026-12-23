// 双模应用壳总导航与离线三件套真实浏览器核验脚本（需汇合 route-registry.js 与 api-client.js 后运行）
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { OFFLINE_FILES, renderOfflineSuite } from "./update-lifecycle.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

function parseRgba(input) {
  const m = String(input).match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

function relLuminance({ r, g, b }) {
  const toLinear = v => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fg, bg) {
  const l1 = relLuminance(fg);
  const l2 = relLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function assertNoOverflow(page, label) {
  const report = await page.evaluate(() => {
    const vw = window.innerWidth;
    const issues = [];
    for (const id of ["nav-main", "nav-topbar", "nav-health-bar"]) {
      const el = document.getElementById(id);
      if (!el) { issues.push(`missing #${id}`); continue; }
      if (el.scrollWidth > vw + 0.5) issues.push(`#${id}.scrollWidth=${el.scrollWidth} > vw=${vw}`);
    }
    if (document.documentElement.scrollWidth > vw + 0.5) {
      issues.push(`documentElement.scrollWidth=${document.documentElement.scrollWidth} > vw=${vw}`);
    }
    const selectors = "[data-nav-card], .feat-card, .part-card, .entry-card, .tool-card, .nav-directory, .nav-dir-row, .nav-dir-path, .nav-dir-row .pill, .nav-dir-row button[data-copy-path]";
    for (const el of document.querySelectorAll(selectors)) {
      const rect = el.getBoundingClientRect();
      if (!rect.width && !rect.height) continue;
      if (rect.right > vw + 0.5 || rect.left < -0.5) {
        issues.push(`${el.tagName}.${el.className} rect=[${rect.left.toFixed(1)}, ${rect.right.toFixed(1)}] outside [0, ${vw}]`);
      }
    }
    const rectInfo = sel => {
      const e = document.querySelector(sel);
      if (!e) return null;
      const r = e.getBoundingClientRect();
      return { top: Math.round(r.top), h: Math.round(r.height), sw: e.scrollWidth };
    };
    return {
      vw,
      issues,
      envHidden: getComputedStyle(document.getElementById("env-pill")).display === "none",
      topbar: rectInfo("#nav-topbar"),
      healthBar: rectInfo("#nav-health-bar"),
      main: rectInfo("#nav-main"),
      h1: rectInfo(".hero h1"),
    };
  });
  assert.deepEqual(report.issues, [], `${label} 溢出/裁切回归:\n${report.issues.join("\n")}`);
  console.log(`[layout] ${label}: vw=${report.vw} topbarH=${report.topbar?.h} healthH=${report.healthBar?.h} h1Top=${report.h1?.top} mainSW=${report.main?.sw} healthSW=${report.healthBar?.sw} envHidden=${report.envHidden}`);
  return report;
}

async function assertThemeContrast(page, label) {
  const samples = await page.evaluate(() => {
    const selectors = [
      ".hero h1",
      ".hero p",
      ".nav-side-item",
      ".nav-health-chip",
      ".filter-tab.active",
      ".btn-primary",
      ".entry-card h3",
      ".entry-card p",
      ".nav-footer",
      ".pill",
    ];
    const effectiveBg = el => {
      let cur = el;
      while (cur) {
        const bg = getComputedStyle(cur).backgroundColor;
        const m = bg.match(/rgba?\([^,]+,[^,]+,[^,]+(?:,\s*([\d.]+))?\)/i);
        const alpha = m && m[1] !== undefined ? Number(m[1]) : 1;
        if (alpha > 0.95) return bg;
        cur = cur.parentElement;
      }
      return getComputedStyle(document.body).backgroundColor;
    };
    return selectors.map(sel => {
      const el = document.querySelector(sel);
      if (!el || !el.getBoundingClientRect().width) return null;
      return { sel, color: getComputedStyle(el).color, bg: effectiveBg(el) };
    }).filter(Boolean);
  });
  assert.ok(samples.length >= 6, `${label} 对比度采样过少`);
  for (const s of samples) {
    const fg = parseRgba(s.color);
    const bg = parseRgba(s.bg);
    assert.ok(fg && bg, `${label} 无法解析颜色 ${s.sel}: ${s.color} / ${s.bg}`);
    const ratio = contrastRatio(fg, bg);
    const minRatio = label.includes("dark") && (s.sel === ".filter-tab.active" || s.sel === ".btn-primary") ? 7.0 : 4.5;
    assert.ok(ratio >= minRatio, `${label} ${s.sel} 对比度不足: ${ratio.toFixed(2)} < ${minRatio} (${s.color} on ${s.bg})`);
  }
}

async function startMockServer(webRoot, getMode, onRequest = () => {}) {
  const server = http.createServer((req, res) => {
    const rawUrl = req.url || "/";
    const [urlPath, queryStr = ""] = rawUrl.split("?");
    const query = new URLSearchParams(queryStr);
    const mode = getMode();
    onRequest(rawUrl, mode);

    if (urlPath === "/favicon.ico") {
      res.writeHead(204).end();
      return;
    }

    if (urlPath === "/api/auth/me") {
      if (mode === "redirect") {
        res.writeHead(302, { Location: "/login?from=/api/auth/me" }).end();
        return;
      }
      if (mode === "bad-health") {
        res.writeHead(404).end();
        return;
      }
      const displayName = mode === "healthy" ? "合成观察员" : "合成办理员";
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        success: true,
        data: { displayName, tokenType: "session", mustChangePassword: false },
      }));
      return;
    }

    if (urlPath === "/demos/claimagent/api/health") {
      if (mode === "redirect") {
        res.writeHead(302, { Location: "/login?from=/demos/claimagent/nav/" }).end();
        return;
      }
      if (mode === "bad-health") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, service: "other", planEnabled: false, portalEnabled: false }));
        return;
      }
      if (mode === "mirror-disabled") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
          ok: true, service: "claimagent", planEnabled: false, portalEnabled: false, mirrorEnabled: false,
        }));
        return;
      }
      if (mode === "legacy-fallback") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
          ok: true, service: "claimagent", planEnabled: true, portalEnabled: false,
        }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        ok: true, service: "claimagent", planEnabled: true, portalEnabled: false, mirrorEnabled: true,
      }));
      return;
    }
    if (urlPath === "/demos/claimagent-v4-single/api/health" || urlPath === "/demos/claimagent-v4-injury/api/health") {
      if (mode === "redirect") {
        res.writeHead(302, { Location: `/login?from=${urlPath}` }).end();
        return;
      }
      if (mode === "bad-health") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: false, service: "claimagent" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, service: "claimagent" }));
      return;
    }
    if (urlPath === "/demos/claimagent/chat/api/v3/quality") {
      if (mode === "redirect") {
        res.writeHead(302, { Location: "/login?from=/demos/claimagent/chat/api/v3/quality" }).end();
        return;
      }
      if (query.get("view") === "capabilities") {
        if (mode === "legacy-fallback") {
          res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "无效的质量视图参数" }));
          return;
        }
        if (mode === "manager-observer") {
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
            ok: true,
            authenticated: true,
            capabilities: { manager: true, observer: true, liveStage: false, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
          }));
          return;
        }
        if (mode === "bad-health" || mode === "observer-denied") {
          res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
            ok: true,
            authenticated: true,
            capabilities: { manager: false, observer: false, liveStage: false, seat: true, singleCaseRehearsal: false, singleCasePackId: null },
          }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
          ok: true,
          authenticated: true,
          capabilities: { manager: true, observer: true, liveStage: true, seat: false, singleCaseRehearsal: false, singleCasePackId: null },
        }));
        return;
      }
      if (mode === "bad-health" || mode === "observer-denied") {
        res.writeHead(403, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "forbidden" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ packs: ["02"] }));
      return;
    }
    if (urlPath === "/demos/claimagent/portal/") {
      res.writeHead(404).end();
      return;
    }
    if (urlPath === "/demos/claimagent/plan/") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<h1>plan</h1>");
      return;
    }
    if (urlPath === "/demos/chat-v4-single/api/health" || urlPath === "/demos/chat-v4-injury/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, service: "claimagent" }));
      return;
    }
    if (urlPath === "/demos/chat-v4-single/api/auth/me" || urlPath === "/demos/chat-v4-injury/api/auth/me") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        success: true,
        data: { username: "demo-owner", tokenType: "session" },
      }));
      return;
    }
    if (
      urlPath === "/demos/chat-v4-single/api/v3/rooms" || urlPath === "/demos/chat-v4-single/api/v3/quality"
      || urlPath === "/demos/chat-v4-injury/api/v3/rooms" || urlPath === "/demos/chat-v4-injury/api/v3/quality"
    ) {
      res.writeHead(403, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "forbidden" }));
      return;
    }
    const singlePrefix = urlPath.startsWith("/demos/chat-v4-single/")
      ? "/demos/chat-v4-single/"
      : urlPath.startsWith("/demos/chat-v4-injury/")
        ? "/demos/chat-v4-injury/"
        : null;
    if (singlePrefix) {
      let rel = urlPath.slice(singlePrefix.length);
      if (rel.startsWith("core/")) {
        const filePath = resolve(webRoot, "core", rel.slice("core/".length));
        const coreRoot = resolve(webRoot, "core");
        if (!filePath.startsWith(coreRoot + "/") || !existsSync(filePath)) {
          res.writeHead(404).end("not found");
          return;
        }
        res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
        res.end(readFileSync(filePath));
        return;
      }
      if (!rel || rel.endsWith("/")) rel += "index.html";
      const filePath = resolve(webRoot, "chat", rel);
      const chatRoot = resolve(webRoot, "chat");
      if (!filePath.startsWith(chatRoot + "/") || !existsSync(filePath)) {
        res.writeHead(404).end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(readFileSync(filePath));
      return;
    }

    if (!urlPath.startsWith("/demos/claimagent/")) {
      res.writeHead(404).end("not found");
      return;
    }
    let rel = urlPath.slice("/demos/claimagent/".length);
    if (!rel || rel.endsWith("/")) rel += "index.html";
    const filePath = resolve(webRoot, rel);
    if (!filePath.startsWith(resolve(webRoot) + "/") || !existsSync(filePath)) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
    res.end(readFileSync(filePath));
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const addr = server.address();
  return { server, baseUrl: `http://127.0.0.1:${addr.port}/demos/claimagent/` };
}

const tempDir = mkdtempSync(join(tmpdir(), "claimagent-nav-shell-"));
const suiteDir = join(tempDir, "suite");
mkdirSync(suiteDir, { recursive: true });
let browser;
let server;

try {
  // 1. 生成离线三件套（同步）并校验产物零 import.meta
  const suite = renderOfflineSuite({
    navHtml: readFileSync("web/nav/index.html", "utf-8"),
    lifecycleHtml: readFileSync("web/status/lifecycle.html", "utf-8"),
    statusHtml: readFileSync("web/status/index.html", "utf-8"),
    manifest: JSON.parse(readFileSync("web/status/lifecycle-manifest.json", "utf-8")),
    lifecycleData: JSON.parse(readFileSync("web/status/lifecycle-data.json", "utf-8")),
    statusData: JSON.parse(readFileSync("web/status/status.json", "utf-8")),
  });
  assert.equal(typeof suite?.then, "undefined", "renderOfflineSuite 必须同步返回对象");
  assert.ok(!/\bimport\.meta\b/.test(suite[OFFLINE_FILES.nav]), "离线总导航不得包含 import.meta");
  for (const [name, html] of Object.entries(suite)) {
    writeFileSync(join(suiteDir, name), html, "utf-8");
  }

  browser = await chromium.launch({
    headless: true,
    ...(process.env.CI ? {} : { channel: "chrome" }),
  });

  // 2. 真 file:// 三件套逐页互跳零外部请求
  const offlinePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const externalRequests = [];
  const offlineErrors = [];
  offlinePage.on("pageerror", err => offlineErrors.push(err.message));
  await offlinePage.route("**/*", route => {
    const reqUrl = route.request().url();
    if (/^file:\/\//i.test(reqUrl) || /^data:/i.test(reqUrl) || /^about:/i.test(reqUrl)) {
      return route.continue();
    }
    externalRequests.push(reqUrl);
    return route.abort();
  });

  const navFileUrl = pathToFileURL(join(suiteDir, OFFLINE_FILES.nav)).href;
  await offlinePage.goto(navFileUrl, { waitUntil: "domcontentloaded" });
  assert.equal(await offlinePage.locator("#offline-banner").isVisible(), true);
  assert.equal(await offlinePage.locator("[data-portal]").isHidden(), true);
  assert.equal(await offlinePage.locator("[data-plan-link]").isVisible(), true, "离线模式下方案收集卡片应保留展示");
  assert.equal(await offlinePage.locator("[data-single-path]").count(), 2);
  assert.equal(await offlinePage.locator("[data-injury-path]").count(), 2);
  assert.equal(await offlinePage.locator("[data-v5-nav-link]").count(), 1);
  assert.equal(await offlinePage.locator("[data-injury-path]").first().getAttribute("href"), null);
  for (const rid of ["single-live-stage", "injury-live-stage", "v4-live-stage"]) {
    assert.equal(await offlinePage.locator(`[data-route-id="${rid}"]`).isVisible(), true, `离线模式应保留投屏入口 ${rid}`);
    assert.ok((await offlinePage.locator(`[data-route-id="${rid}"]`).textContent())?.includes("需联网登录"), `离线模式 ${rid} 应提示需联网登录`);
  }
  assert.equal(await offlinePage.locator("#nav-user-name").textContent(), "本地离线预览");
  assert.equal(await offlinePage.locator("#nav-user-role").textContent(), "三件套零外联模式");
  assert.equal(await offlinePage.locator("#nav-sidebar-collapse").textContent(), "×");
  assert.equal(await offlinePage.locator("#nav-sidebar-toggle .nav-glyph--desktop").isVisible(), true);
  assert.equal(await offlinePage.locator("#nav-sidebar-toggle .nav-glyph--mobile").isVisible(), false);
  await assertNoOverflow(offlinePage, "offline-1440x900");

  // 惰性目录：折叠态必须零渲染，展开后才渲染全量行并支持单条/全部复制确认态
  assert.equal(await offlinePage.locator(".nav-dir-row").count(), 0, "折叠态目录区应惰性零渲染");

  // 桌面双主题 getComputedStyle 对比度 >= 4.5:1
  await assertThemeContrast(offlinePage, "desktop-light");
  await offlinePage.locator("#nav-theme-toggle").click();
  assert.equal(await offlinePage.evaluate(() => document.documentElement.classList.contains("theme-dark")), true);
  await assertThemeContrast(offlinePage, "desktop-dark");
  await offlinePage.locator("#nav-theme-toggle").click();

  // 桌面侧栏折叠记忆
  await offlinePage.locator("#nav-sidebar-toggle").click();
  assert.equal(await offlinePage.locator("#nav-sidebar").isHidden(), true);
  await offlinePage.reload({ waitUntil: "domcontentloaded" });
  assert.equal(await offlinePage.locator("#nav-sidebar").isHidden(), true);
  await offlinePage.locator("#nav-sidebar-toggle").click();
  assert.equal(await offlinePage.locator("#nav-sidebar").isVisible(), true);

  // / 快捷键与输入态、IME 组合态豁免
  await offlinePage.evaluate(() => {
    const tmpInput = document.createElement("input");
    tmpInput.id = "__tmp_test_input";
    document.body.appendChild(tmpInput);
    tmpInput.focus();
  });
  await offlinePage.keyboard.press("/");
  assert.equal(await offlinePage.evaluate(() => document.activeElement?.id), "__tmp_test_input");
  await offlinePage.evaluate(() => {
    document.getElementById("__tmp_test_input")?.remove();
    const ce = document.createElement("div");
    ce.id = "__tmp_ce";
    ce.contentEditable = "true";
    document.body.appendChild(ce);
    ce.focus();
    ce.dispatchEvent(new KeyboardEvent("keydown", { key: "/", bubbles: true }));
  });
  assert.equal(await offlinePage.evaluate(() => document.activeElement?.id), "__tmp_ce");
  await offlinePage.evaluate(() => {
    document.getElementById("__tmp_ce")?.remove();
    document.activeElement?.blur?.();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "/", isComposing: true, bubbles: true }));
  });
  assert.notEqual(await offlinePage.evaluate(() => document.activeElement?.id), "nav-search");
  await offlinePage.keyboard.press("/");
  assert.equal(await offlinePage.evaluate(() => document.activeElement?.id), "nav-search");

  // 展开相对路径目录复制区 + 验证复制确认态
  await offlinePage.locator("#nav-directory > summary").click();
  await offlinePage.waitForFunction(() => document.querySelectorAll(".nav-dir-row").length >= 15);
  const firstCopyBtn = offlinePage.locator(".nav-dir-row button[data-copy-path]").first();
  await firstCopyBtn.click();
  await offlinePage.waitForFunction(() => document.querySelector(".nav-dir-row button[data-copy-path]")?.textContent === "已复制 ✓");
  assert.ok((await offlinePage.locator("#nav-dir-feedback").textContent())?.includes("已复制路径："));
  await offlinePage.locator("#nav-dir-copy-all").click();
  await offlinePage.waitForFunction(() => document.getElementById("nav-dir-copy-all")?.textContent === "已复制 ✓");
  assert.ok((await offlinePage.locator("#nav-dir-feedback").textContent())?.includes("已复制全部"));

  // 搜索交互：筛选 → Esc 清空 → Esc 失焦 → Enter 直达首个匹配入口
  const searchBox = offlinePage.locator("#nav-search");
  await searchBox.fill("验收");
  await offlinePage.waitForFunction(() => !document.getElementById("nav-search-status").hidden);
  assert.ok((await offlinePage.locator("#nav-search-status").textContent())?.includes("找到"));
  await searchBox.press("Escape");
  assert.equal(await searchBox.inputValue(), "");
  assert.equal(await offlinePage.evaluate(() => document.activeElement?.id), "nav-search");
  await searchBox.press("Escape");
  assert.notEqual(await offlinePage.evaluate(() => document.activeElement?.id), "nav-search");
  await searchBox.fill("项目动态");
  await searchBox.press("Enter");
  await offlinePage.waitForURL(url => decodeURIComponent(url.href).includes(OFFLINE_FILES.status));
  await offlinePage.locator('a[href*="' + OFFLINE_FILES.nav + '"]').first().click();
  await offlinePage.waitForURL(url => decodeURIComponent(url.href).includes(OFFLINE_FILES.nav));

  // 互跳到 lifecycle 与 status 并返回 nav
  await offlinePage.locator('a[data-route-id="lifecycle-overview"]').click();
  await offlinePage.waitForURL(url => decodeURIComponent(url.href).includes(OFFLINE_FILES.lifecycle));
  await offlinePage.locator('a[href*="' + OFFLINE_FILES.status + '"]').first().click();
  await offlinePage.waitForURL(url => decodeURIComponent(url.href).includes(OFFLINE_FILES.status));
  await offlinePage.locator('a[href*="' + OFFLINE_FILES.nav + '"]').first().click();
  await offlinePage.waitForURL(url => decodeURIComponent(url.href).includes(OFFLINE_FILES.nav));

  const ensureDirOpen = async page => {
    const open = await page.evaluate(() => Boolean(document.getElementById("nav-directory")?.open));
    if (!open) await page.locator("#nav-directory > summary").click();
    await page.waitForFunction(() => document.querySelectorAll(".nav-dir-row").length >= 15);
  };

  // 手机 390×844 抽屉 inert / Esc / 焦点归还 / 跨断点收起 + 防裁切断言
  await offlinePage.setViewportSize({ width: 390, height: 844 });
  await offlinePage.waitForFunction(() => getComputedStyle(document.getElementById("nav-sidebar")).position === "fixed");
  assert.equal(await offlinePage.locator("#nav-sidebar-toggle .nav-glyph--mobile").isVisible(), true);
  assert.equal(await offlinePage.locator("#nav-sidebar-toggle .nav-glyph--desktop").isVisible(), false);
  assert.equal(await offlinePage.locator("#nav-drawer-close").textContent(), "×");
  await ensureDirOpen(offlinePage);
  const offlineMobileReport = await assertNoOverflow(offlinePage, "offline-390x844");
  assert.equal(offlineMobileReport.envHidden, true, "移动端顶栏应隐藏 #env-pill");
  await offlinePage.locator("#nav-sidebar-toggle").click();
  const inertOpen = await offlinePage.evaluate(() => ({
    topbar: document.getElementById("nav-topbar").hasAttribute("inert"),
    main: document.getElementById("nav-main").hasAttribute("inert"),
    footer: document.getElementById("nav-footer").hasAttribute("inert"),
  }));
  assert.deepEqual(inertOpen, { topbar: true, main: true, footer: true });
  await offlinePage.keyboard.press("Escape");
  const afterEsc = await offlinePage.evaluate(() => ({
    open: document.getElementById("nav-sidebar").dataset.drawerOpen,
    mainInert: document.getElementById("nav-main").hasAttribute("inert"),
    activeId: document.activeElement?.id,
  }));
  assert.deepEqual(afterEsc, { open: "false", mainInert: false, activeId: "nav-sidebar-toggle" });

  // 打开抽屉后跨断点扩至桌面自动收起
  await offlinePage.locator("#nav-sidebar-toggle").click();
  await offlinePage.setViewportSize({ width: 1440, height: 900 });
  await offlinePage.waitForFunction(() => document.getElementById("nav-sidebar").dataset.drawerOpen === "false");
  assert.equal(await offlinePage.evaluate(() => document.getElementById("nav-main").hasAttribute("inert")), false);

  assert.deepEqual(externalRequests, [], `离线三件套触发了外部请求: ${externalRequests.join(", ")}`);
  assert.deepEqual(offlineErrors, [], `离线三件套 pageerror: ${offlineErrors.join("; ")}`);
  await offlinePage.close();

  // 3. 在线模式：capabilities 零噪判定、8792 纳管、侧栏短标签、旧后端降级与真实 302 opaqueredirect
  let mockMode = "healthy";
  const requestLog = [];
  const mock = await startMockServer(resolve("web"), () => mockMode, (url, mode) => {
    requestLog.push({ url, mode });
  });
  server = mock.server;

  const onlinePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const onlineErrors = [];
  const consoleErrors = [];
  onlinePage.on("pageerror", err => onlineErrors.push(err.message));
  onlinePage.on("console", msg => {
    if (msg.type() === "error") consoleErrors.push(`[${mockMode}] ${msg.text()} (${msg.location()?.url || ""})`);
  });

  const waitChip = (page, text) => page.waitForFunction(
    expected => document.getElementById("nav-health-chips")?.textContent?.includes(expected),
    text,
  );
  await onlinePage.goto(mock.baseUrl + "nav/", { waitUntil: "domcontentloaded" });
  await waitChip(onlinePage, "主服务 8790 · 在线");
  await waitChip(onlinePage, "单案 8791 · 在线");
  await waitChip(onlinePage, "人伤 8792 · 在线");
  await waitChip(onlinePage, "V5 观察 · 已授权");
  await waitChip(onlinePage, "方案收集 · 已启用");
  await onlinePage.waitForFunction(() => document.querySelector("[data-single-path]")?.getAttribute("href") !== null);
  await onlinePage.waitForFunction(() => document.querySelector("[data-injury-path]")?.getAttribute("href") !== null);
  assert.equal(await onlinePage.locator("[data-single-path]").first().getAttribute("href"), "../../chat-v4-single/");
  assert.equal(await onlinePage.locator("[data-injury-path]").nth(0).getAttribute("href"), "../../chat-v4-injury/v3.html");
  assert.equal(await onlinePage.locator("[data-injury-path]").nth(1).getAttribute("href"), "../../chat-v4-injury/v4-live-stage.html?pack=11");
  assert.equal(await onlinePage.locator("[data-v5-nav-link]").getAttribute("href"), "../chat/v5-show.html");
  assert.equal(await onlinePage.locator("[data-portal]").isHidden(), true);
  assert.equal(await onlinePage.locator("[data-plan-link]").getAttribute("href"), "../plan/");
  assert.equal(requestLog.some(r => r.mode === "healthy" && r.url.includes("view=scope")), false, "capabilities 模式下不得盲探 view=scope");
  assert.deepEqual(consoleErrors, [], `healthy 模式下不应产生 console.error: ${consoleErrors.join("; ")}`);
  // P3-1 / #420：/nav/ 展示真实用户姓名 + 全站一致角色文案，超管无办理席时侧栏门控隐藏纯办理端入口
  await onlinePage.waitForFunction(() => document.getElementById("nav-user-name")?.textContent === "合成观察员");
  assert.equal(await onlinePage.locator("#nav-user-role").textContent(), "超管只读观察席");
  const superSidebarIds = await onlinePage.evaluate(() =>
    [...document.querySelectorAll("#nav-sidebar-nav a[data-sidebar-route-id]")].map(a => a.dataset.sidebarRouteId),
  );
  for (const shown of ["manager-workspace", "single-live-stage", "injury-live-stage", "v4-live-stage", "v5-show"]) {
    assert.ok(superSidebarIds.includes(shown), `超管侧栏应包含 ${shown}，实测 ${JSON.stringify(superSidebarIds)}`);
  }
  for (const hidden of ["chat-v3", "single-v3", "injury-v3"]) {
    assert.equal(superSidebarIds.includes(hidden), false, `无办理席超管侧栏应隐藏 ${hidden}，实测 ${JSON.stringify(superSidebarIds)}`);
  }
  for (const rid of ["single-live-stage", "injury-live-stage", "v4-live-stage"]) {
    assert.equal(await onlinePage.locator(`[data-route-id="${rid}"]`).isVisible(), true, `超管在线态主区应显示投屏子链接 ${rid}`);
  }

  // R2-P3-2：1440/1280/1024/390 四视口核验齿轮浮层底部三服状态无孤字折行且不越界
  const assertSettingsSummaryNoOrphan = async (page, label) => {
    const isDrawerMode = await page.evaluate(() => getComputedStyle(document.getElementById("nav-sidebar")).position === "fixed");
    if (isDrawerMode) {
      await page.locator("#nav-sidebar-toggle").click();
      await page.locator("#nav-sidebar").waitFor({ state: "visible" });
    }
    await page.locator("#nav-settings-btn").click();
    await page.locator("#nav-settings-menu").waitFor({ state: "visible" });
    const report = await page.evaluate(() => {
      const btn = document.getElementById("nav-settings-btn").getBoundingClientRect();
      const menu = document.getElementById("nav-settings-menu").getBoundingClientRect();
      const chips = [...document.querySelectorAll("#nav-settings-menu .nav-settings-svc")].map(el => {
        const range = document.createRange();
        const textNode = [...el.childNodes].find(n => n.nodeType === 3) || el;
        range.selectNodeContents(textNode);
        const textLines = new Set([...range.getClientRects()].filter(r => r.width > 1 && r.height > 1).map(r => Math.round(r.top))).size;
        const rect = el.getBoundingClientRect();
        return {
          port: el.dataset.servicePort,
          text: el.textContent?.trim(),
          textLines,
          left: Math.round(rect.left),
          top: Math.round(rect.top),
          right: Math.round(rect.right),
          height: Math.round(rect.height),
          insideMenu: rect.right <= menu.right + 0.5 && rect.left >= menu.left - 0.5,
        };
      });
      return { popoverUp: menu.bottom <= btn.top + 8, menuRight: Math.round(menu.right), chips };
    });
    assert.equal(report.popoverUp, true, `${label} 底部设置菜单应向上弹出`);
    assert.deepEqual(report.chips.map(c => c.port), ["8790", "8791", "8792"], `${label} 应渲染 8790/8791/8792 三枚状态芯片`);
    for (const c of report.chips) {
      assert.equal(c.insideMenu, true, `${label} 服务芯片越出浮层: ${JSON.stringify(c)}`);
      assert.ok(c.textLines === 1 && c.height <= 26, `${label} 服务芯片出现折行/孤字: ${JSON.stringify(c)}`);
    }
    await page.keyboard.press("Escape");
    assert.equal(await page.locator("#nav-settings-menu").isHidden(), true, `${label} 按 Escape 应关闭设置菜单`);
    if (isDrawerMode) {
      await page.keyboard.press("Escape");
      await page.waitForFunction(() => document.getElementById("nav-sidebar").dataset.drawerOpen === "false");
    }
    console.log(`[settings-summary] ${label}: menuR=${report.menuRight} ${report.chips.map(c => `${c.text}@(${c.left},${c.top},r=${c.right},h=${c.height},lines=${c.textLines})`).join(" | ")}`);
  };

  // 四视口（1440 / 1280 / 1024 / 390）全绿零溢出检查 + Codex 244px 侧栏结构、底部身份/上弹设置与一屏完整不裁切检查
  await assertNoOverflow(onlinePage, "online-1440x900");
  const sidebarFit = await onlinePage.evaluate(() => {
    const sidebar = document.getElementById("nav-sidebar");
    const scroll = document.getElementById("nav-sidebar-nav");
    const foot = document.querySelector(".nav-sidebar-foot");
    const items = [...document.querySelectorAll("#nav-sidebar-nav .nav-side-item")];
    const last = items.at(-1);
    return {
      width: Math.round(sidebar?.getBoundingClientRect().width ?? 0),
      globalCount: document.querySelectorAll('[data-codex-section="global"] .nav-side-item').length,
      workspaces: [...document.querySelectorAll("[data-workspace-id]")].map(el => el.dataset.workspaceId),
      footLinks: document.querySelectorAll("#nav-sidebar-foot-links .nav-side-item").length,
      count: items.length,
      scrollHeight: scroll?.scrollHeight ?? 0,
      clientHeight: scroll?.clientHeight ?? 0,
      lastBottom: last ? Math.round(last.getBoundingClientRect().bottom) : 0,
      footTop: foot ? Math.round(foot.getBoundingClientRect().top) : 0,
    };
  });
  assert.equal(sidebarFit.width, 244, `桌面端 /nav/ 侧栏宽度应与全站 Codex 壳同源为 244px，实测 ${sidebarFit.width}`);
  assert.equal(sidebarFit.globalCount, 4, `Codex 顶部平铺全局项应为 4 项，实测 ${sidebarFit.globalCount}`);
  assert.deepEqual(sidebarFit.workspaces, ["8791", "8792", "8790"], `Codex 演练工作区应为 8791/8792/8790，实测 ${JSON.stringify(sidebarFit.workspaces)}`);
  assert.ok(sidebarFit.footLinks >= 2, `Codex 底部轻入口过少: ${sidebarFit.footLinks}`);
  assert.ok(sidebarFit.scrollHeight <= sidebarFit.clientHeight + 1, `1440×900 侧栏不应溢出内滚裁切底项: ${JSON.stringify(sidebarFit)}`);
  assert.ok(sidebarFit.lastBottom <= sidebarFit.footTop + 1, `1440×900 侧栏底项被底注裁切: ${JSON.stringify(sidebarFit)}`);
  await assertSettingsSummaryNoOrphan(onlinePage, "1440x900");
  console.log(`[sidebar-fit] 1440x900: width=${sidebarFit.width} items=${sidebarFit.count} scrollH=${sidebarFit.scrollHeight} <= clientH=${sidebarFit.clientHeight} lastBottom=${sidebarFit.lastBottom} <= footTop=${sidebarFit.footTop}`);
  await onlinePage.setViewportSize({ width: 1280, height: 800 });
  await assertNoOverflow(onlinePage, "online-1280x800");
  await assertSettingsSummaryNoOrphan(onlinePage, "1280x800");
  await onlinePage.setViewportSize({ width: 1024, height: 768 });
  await assertNoOverflow(onlinePage, "online-1024x768");
  await assertSettingsSummaryNoOrphan(onlinePage, "1024x768");
  assert.equal(await onlinePage.locator("#nav-app").getAttribute("data-layout-mode"), "desktop");
  assert.equal(await onlinePage.locator("#nav-sidebar-toggle").getAttribute("aria-expanded"), "true");
  // 动态跨 1024↔1023 断点即时同步（对齐 P2-5）
  await onlinePage.setViewportSize({ width: 1023, height: 768 });
  await onlinePage.waitForFunction(() => document.getElementById("nav-app")?.dataset.layoutMode === "mobile");
  assert.equal(await onlinePage.locator("#nav-sidebar-toggle").getAttribute("aria-expanded"), "false");
  await onlinePage.setViewportSize({ width: 1024, height: 768 });
  await onlinePage.waitForFunction(() => document.getElementById("nav-app")?.dataset.layoutMode === "desktop");
  assert.equal(await onlinePage.locator("#nav-sidebar-toggle").getAttribute("aria-expanded"), "true");
  await onlinePage.setViewportSize({ width: 1440, height: 900 });
  const desktopMasks = await onlinePage.evaluate(() => [
    getComputedStyle(document.querySelector(".nav-health-chips")).maskImage,
    getComputedStyle(document.querySelector(".filter-nav")).maskImage,
  ]);
  assert.deepEqual(desktopMasks, ["none", "none"], "桌面端不应给横向芯片与筛选条叠加渐隐遮罩");
  await onlinePage.setViewportSize({ width: 390, height: 844 });
  await onlinePage.waitForFunction(() => getComputedStyle(document.getElementById("nav-sidebar")).position === "fixed");
  await ensureDirOpen(onlinePage);
  const onlineMobileReport = await assertNoOverflow(onlinePage, "online-390x844");
  assert.equal(onlineMobileReport.envHidden, true, "在线移动端顶栏应隐藏 #env-pill");
  await assertSettingsSummaryNoOrphan(onlinePage, "390x844");
  const mobileMasks = await onlinePage.evaluate(() => [
    getComputedStyle(document.querySelector(".nav-health-chips")).maskImage,
    getComputedStyle(document.querySelector(".filter-nav")).maskImage,
  ]);
  assert.ok(mobileMasks.every(m => m.includes("linear-gradient")), `窄屏滚动条应显示右缘渐变提示: ${JSON.stringify(mobileMasks)}`);
  await onlinePage.setViewportSize({ width: 1440, height: 900 });
  await onlinePage.waitForFunction(() => getComputedStyle(document.getElementById("nav-sidebar")).position !== "fixed");

  // R2-P2-1：非超管管理观察席（seat=false, liveStage=false）左侧栏仍完整展示 8791/8792/8790 三个工作区且主区隐藏 3 个 403 投屏子链接
  mockMode = "manager-observer";
  await onlinePage.locator("#nav-refresh-btn").click();
  await onlinePage.waitForFunction(() => document.getElementById("nav-user-role")?.textContent === "管理观察席");
  const mgrWsIds = await onlinePage.evaluate(() => [...document.querySelectorAll("[data-workspace-id]")].map(el => el.dataset.workspaceId));
  assert.deepEqual(mgrWsIds, ["8791", "8792", "8790"], `管理观察席侧栏应保留三工作区，实测 ${JSON.stringify(mgrWsIds)}`);
  const mgrSidebarIds = await onlinePage.evaluate(() =>
    [...document.querySelectorAll("#nav-sidebar-nav a[data-sidebar-route-id]")].map(a => a.dataset.sidebarRouteId),
  );
  for (const shown of ["manager-workspace", "single-v3", "injury-v3", "v5-show"]) {
    assert.ok(mgrSidebarIds.includes(shown), `管理观察席侧栏应包含 ${shown}，实测 ${JSON.stringify(mgrSidebarIds)}`);
  }
  for (const hidden of ["chat-v3", "single-live-stage", "injury-live-stage", "v4-live-stage"]) {
    assert.equal(mgrSidebarIds.includes(hidden), false, `管理观察席侧栏应隐藏 ${hidden}，实测 ${JSON.stringify(mgrSidebarIds)}`);
  }
  for (const rid of ["single-live-stage", "injury-live-stage", "v4-live-stage"]) {
    assert.equal(await onlinePage.locator(`[data-route-id="${rid}"]`).isHidden(), true, `管理观察席主区应隐藏 403 投屏链接 ${rid}`);
    assert.equal(await onlinePage.locator(`[data-route-id="${rid}"]`).getAttribute("href"), null, `管理观察席主区 ${rid} 不应保留 href`);
  }

  // 普通席位（capabilities.observer=false）零 403 噪音，且侧栏按办理席能力门控 + 真实身份角色同步
  mockMode = "observer-denied";
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "V5 观察 · 当前会话不可用");
  await onlinePage.waitForFunction(() => document.getElementById("nav-user-name")?.textContent === "合成办理员");
  assert.equal(await onlinePage.locator("#nav-user-role").textContent(), "一线办理席");
  const seatSidebarIds = await onlinePage.evaluate(() =>
    [...document.querySelectorAll("#nav-sidebar-nav a[data-sidebar-route-id]")].map(a => a.dataset.sidebarRouteId),
  );
  for (const shown of ["single-v3", "injury-v3", "chat-v3"]) {
    assert.ok(seatSidebarIds.includes(shown), `办理席侧栏应包含 ${shown}，实测 ${JSON.stringify(seatSidebarIds)}`);
  }
  for (const hidden of ["manager-workspace", "single-live-stage", "injury-live-stage", "v4-live-stage", "v5-show"]) {
    assert.equal(seatSidebarIds.includes(hidden), false, `办理席侧栏应隐藏 ${hidden}，实测 ${JSON.stringify(seatSidebarIds)}`);
  }
  for (const rid of ["single-live-stage", "injury-live-stage", "v4-live-stage"]) {
    assert.equal(await onlinePage.locator(`[data-route-id="${rid}"]`).isHidden(), true, `办理席主区应隐藏 403 投屏链接 ${rid}`);
  }
  assert.equal(requestLog.some(r => r.mode === "observer-denied" && r.url.includes("view=scope")), false, "observer=false 时不得回退盲探 view=scope");
  assert.deepEqual(consoleErrors, [], `observer-denied 模式下应保持 0 console.error: ${consoleErrors.join("; ")}`);

  // 单案专服（mirrorEnabled=false, planEnabled=false）跳过 capabilities 与 scope，且隐藏方案收集卡片，0 console.error
  mockMode = "mirror-disabled";
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "V5 观察 · 受控未开启");
  assert.equal(await onlinePage.locator("[data-plan-link]").isHidden(), true, "planEnabled=false 时应隐藏方案收集卡片");
  assert.equal(await onlinePage.locator('[data-sidebar-route-id="plan-submit"]').count(), 0, "planEnabled=false 时侧栏应隐藏方案收集");
  await onlinePage.locator('.filter-tab[data-filter="collab"]').click();
  assert.equal(await onlinePage.locator("[data-plan-link]").isHidden(), true, "切换第 4 站筛选后方案收集卡片仍须保持隐藏");
  await onlinePage.locator('.filter-tab[data-filter="all"]').click();
  assert.equal(requestLog.some(r => r.mode === "mirror-disabled" && r.url.includes("api/v3/quality")), false, "mirrorEnabled=false 时不得探测 quality");
  assert.deepEqual(consoleErrors, [], `mirror-disabled 模式下应保持 0 console.error: ${consoleErrors.join("; ")}`);

  // 实测点击 8791 与 8792 主卡片实际落点并确认仓内页面渲染成功
  mockMode = "healthy";
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "单案 8791 · 在线");
  await waitChip(onlinePage, "人伤 8792 · 在线");
  await onlinePage.waitForFunction(() => document.querySelector("[data-single-path]")?.getAttribute("href") !== null);
  await onlinePage.locator("[data-single-path]").first().click();
  await onlinePage.waitForURL(url => new URL(url).pathname === "/demos/chat-v4-single/");
  assert.ok((await onlinePage.title()).includes("理赔演练中心"), `8791 入口 title 不符: ${await onlinePage.title()}`);
  assert.ok((await onlinePage.locator("h1").first().textContent())?.includes("理赔演练中心"));

  await onlinePage.goto(mock.baseUrl + "nav/", { waitUntil: "domcontentloaded" });
  await waitChip(onlinePage, "人伤 8792 · 在线");
  await onlinePage.waitForFunction(() => document.querySelector("[data-injury-path]")?.getAttribute("href") !== null);
  await onlinePage.locator("[data-injury-path]").first().click();
  await onlinePage.waitForURL(url => new URL(url).pathname === "/demos/chat-v4-injury/v3.html");
  assert.equal(await onlinePage.title(), "专属理赔群 · ClaimAgent V4", "v3.html 标题应为 ClaimAgent V4");
  assert.equal(await onlinePage.locator('#inbox a[href="v4-show.html"]').textContent(), "V4 路演 ↗");
  assert.equal(await onlinePage.locator('a[href*="v3-show.html"]').count(), 0);

  await onlinePage.goto(mock.baseUrl + "nav/", { waitUntil: "domcontentloaded" });
  await waitChip(onlinePage, "单案 8791 · 在线");

  // 旧后端平滑降级：capabilities 400 -> 降级 view=scope 200 显示组数
  mockMode = "legacy-fallback";
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "V5 观察 · 已授权 (1)");
  assert.equal(requestLog.some(r => r.mode === "legacy-fallback" && r.url.includes("view=scope")), true, "旧后端应平滑降级至 view=scope");

  // 服务异常与侧栏短标签不挤压标题核验（1024px 实测）
  mockMode = "bad-health";
  await onlinePage.setViewportSize({ width: 1024, height: 768 });
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "主服务 8790 · 应用未就绪");
  await waitChip(onlinePage, "单案 8791 · 离线/未挂载");
  await waitChip(onlinePage, "人伤 8792 · 离线/未挂载");
  await waitChip(onlinePage, "V5 观察 · 当前会话不可用");
  assert.equal(await onlinePage.locator("[data-single-path]").first().getAttribute("href"), null);
  assert.equal(await onlinePage.locator("[data-injury-path]").first().getAttribute("href"), null);
  const v5Text = await onlinePage.locator("[data-v5-nav-link]").textContent();
  assert.ok(v5Text?.includes("当前会话不可用") && !v5Text.includes("未启用"), `V5 文案错误: ${v5Text}`);
  const sideTagCheck = await onlinePage.evaluate(() =>
    ["single-v3", "injury-v3"].map(id => {
      const link = document.querySelector(`[data-sidebar-route-id="${id}"]`);
      const label = link?.querySelector(".nav-side-item-label");
      const tag = link?.querySelector(".nav-side-tag");
      return {
        id,
        tagText: tag?.textContent?.trim(),
        tagTitle: tag?.getAttribute("title"),
        labelCW: label?.clientWidth ?? 0,
        labelSW: label?.scrollWidth ?? 0,
      };
    }),
  );
  for (const gatedId of ["manager-workspace", "single-live-stage", "injury-live-stage", "v4-live-stage", "v5-show"]) {
    assert.equal(await onlinePage.locator(`[data-sidebar-route-id="${gatedId}"]`).count(), 0, `bad-health 办理席应门控隐藏 ${gatedId}`);
  }
  for (const row of sideTagCheck) {
    assert.ok(row.tagText && row.tagText.length <= 3, `侧栏短标签过长: ${JSON.stringify(row)}`);
    assert.ok(row.tagTitle && row.tagTitle.length >= 4, `侧栏短标签缺少完整 tooltip: ${JSON.stringify(row)}`);
    assert.ok(row.labelCW >= 120, `侧栏入口标题被挤压过窄: ${JSON.stringify(row)}`);
    assert.ok(row.labelSW <= row.labelCW + 1, `侧栏入口标题存在截断: ${JSON.stringify(row)}`);
  }
  console.log("[sidebar-tags] 1024px offline:", JSON.stringify(sideTagCheck));
  await onlinePage.setViewportSize({ width: 1440, height: 900 });

  // 真实 302 重定向 → 浏览器 redirect:"manual" 产生 opaqueredirect
  mockMode = "redirect";
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "主服务 8790 · 登录已失效");
  await waitChip(onlinePage, "单案 8791 · 登录已失效");
  await waitChip(onlinePage, "人伤 8792 · 登录已失效");
  await waitChip(onlinePage, "V5 观察 · 登录已失效");
  await onlinePage.waitForFunction(() => !document.getElementById("nav-auth-alert").hidden);
  assert.equal(await onlinePage.locator("[data-single-path]").first().getAttribute("href"), null);
  assert.equal(await onlinePage.locator("[data-injury-path]").first().getAttribute("href"), null);
  assert.equal(await onlinePage.locator("[data-portal]").isHidden(), true);
  assert.deepEqual(onlineErrors, [], `在线模式 pageerror: ${onlineErrors.join("; ")}`);
  await onlinePage.close();

  console.log("browser-nav-shell verification PASSED (offline file:// zero external requests, 8792 injury integration, capabilities zero-noise & fallback, short sidebar tags, 4 viewports, AA contrast, drawer inert/Esc, IME /, 302 opaqueredirect).");
} finally {
  try {
    await browser?.close();
  } finally {
    if (server) {
      server.closeAllConnections?.();
      await new Promise(r => server.close(r));
    }
    rmSync(tempDir, { recursive: true, force: true });
  }
}
