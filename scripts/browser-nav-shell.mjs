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
    assert.ok(ratio >= 4.5, `${label} ${s.sel} 对比度不足: ${ratio.toFixed(2)} (${s.color} on ${s.bg})`);
  }
}

async function startMockServer(webRoot, getMode) {
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    const mode = getMode();

    if (urlPath === "/demos/claimagent/api/health") {
      if (mode === "redirect") {
        res.writeHead(302, { Location: "/login?from=/demos/claimagent/nav/" }).end();
        return;
      }
      if (mode === "bad-health") {
        res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, service: "other", planEnabled: false, portalEnabled: false }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, service: "claimagent", planEnabled: true, portalEnabled: false }));
      return;
    }
    if (urlPath === "/demos/claimagent-v4-single/api/health") {
      if (mode === "redirect") {
        res.writeHead(302, { Location: "/login?from=/demos/claimagent-v4-single/api/health" }).end();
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
      if (mode === "bad-health") {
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
    if (urlPath === "/demos/chat-v4-single/api/health") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, service: "claimagent" }));
      return;
    }
    if (urlPath === "/demos/chat-v4-single/api/auth/me") {
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({
        success: true,
        data: { username: "demo-owner", tokenType: "session" },
      }));
      return;
    }
    if (urlPath === "/demos/chat-v4-single/api/v3/rooms" || urlPath === "/demos/chat-v4-single/api/v3/quality") {
      res.writeHead(403, { "Content-Type": "application/json" }).end(JSON.stringify({ error: "forbidden" }));
      return;
    }
    if (urlPath.startsWith("/demos/chat-v4-single/core/")) {
      const rel = urlPath.slice("/demos/chat-v4-single/core/".length);
      const filePath = resolve(webRoot, "core", rel);
      const coreRoot = resolve(webRoot, "core");
      if (!filePath.startsWith(coreRoot + "/") || !existsSync(filePath)) {
        res.writeHead(404).end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[extname(filePath)] || "application/octet-stream" });
      res.end(readFileSync(filePath));
      return;
    }
    if (urlPath === "/demos/chat-v4-single/" || urlPath.startsWith("/demos/chat-v4-single/")) {
      let rel = urlPath.slice("/demos/chat-v4-single/".length);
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
  assert.equal(await offlinePage.locator("[data-single-path]").count(), 2);
  assert.equal(await offlinePage.locator("[data-v5-nav-link]").count(), 1);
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

  // 3. 在线模式：健康字段校验、V5 403、真实 302 opaqueredirect
  let mockMode = "healthy";
  const mock = await startMockServer(resolve("web"), () => mockMode);
  server = mock.server;

  const onlinePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const onlineErrors = [];
  onlinePage.on("pageerror", err => onlineErrors.push(err.message));

  const waitChip = (page, text) => page.waitForFunction(
    expected => document.getElementById("nav-health-chips")?.textContent?.includes(expected),
    text,
  );
  await onlinePage.goto(mock.baseUrl + "nav/", { waitUntil: "domcontentloaded" });
  await waitChip(onlinePage, "主服务 8790 · 在线");
  await waitChip(onlinePage, "单案 8791 · 在线");
  await waitChip(onlinePage, "V5 观察 · 已授权 (1)");
  await waitChip(onlinePage, "方案收集 · 已启用");
  await onlinePage.waitForFunction(() => document.querySelector("[data-single-path]")?.getAttribute("href") !== null);
  assert.equal(await onlinePage.locator("[data-single-path]").first().getAttribute("href"), "../../chat-v4-single/");
  assert.equal(await onlinePage.locator("[data-v5-nav-link]").getAttribute("href"), "../chat/v5-show.html");
  assert.equal(await onlinePage.locator("[data-portal]").isHidden(), true);
  assert.equal(await onlinePage.locator("[data-plan-link]").getAttribute("href"), "../plan/");
  await assertNoOverflow(onlinePage, "online-1440x900");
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
  const mobileMasks = await onlinePage.evaluate(() => [
    getComputedStyle(document.querySelector(".nav-health-chips")).maskImage,
    getComputedStyle(document.querySelector(".filter-nav")).maskImage,
  ]);
  assert.ok(mobileMasks.every(m => m.includes("linear-gradient")), `窄屏滚动条应显示右缘渐变提示: ${JSON.stringify(mobileMasks)}`);
  await onlinePage.setViewportSize({ width: 1440, height: 900 });
  await onlinePage.waitForFunction(() => getComputedStyle(document.getElementById("nav-sidebar")).position !== "fixed");

  // 实测点击 8791 主卡片实际落点 /demos/chat-v4-single/ 并确认仓内真实单案入口页渲染成功
  await onlinePage.locator("[data-single-path]").first().click();
  await onlinePage.waitForURL(url => new URL(url).pathname === "/demos/chat-v4-single/");
  assert.ok((await onlinePage.title()).includes("理赔演练中心"), `8791 入口 title 不符: ${await onlinePage.title()}`);
  assert.ok((await onlinePage.locator("h1").first().textContent())?.includes("理赔演练中心"));
  await onlinePage.goto(mock.baseUrl + "nav/", { waitUntil: "domcontentloaded" });
  await waitChip(onlinePage, "单案 8791 · 在线");
  await onlinePage.waitForFunction(() => document.querySelector("[data-single-path]")?.getAttribute("href") !== null);

  mockMode = "bad-health";
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "主服务 8790 · 应用未就绪");
  await waitChip(onlinePage, "单案 8791 · 离线/未挂载");
  await waitChip(onlinePage, "V5 观察 · 当前会话不可用");
  assert.equal(await onlinePage.locator("[data-single-path]").first().getAttribute("href"), null);
  const v5Text = await onlinePage.locator("[data-v5-nav-link]").textContent();
  assert.ok(v5Text?.includes("当前会话不可用") && !v5Text.includes("未启用"), `V5 403 文案错误: ${v5Text}`);

  // 真实 302 重定向 → 浏览器 redirect:"manual" 产生 opaqueredirect
  mockMode = "redirect";
  await onlinePage.locator("#nav-refresh-btn").click();
  await waitChip(onlinePage, "主服务 8790 · 登录已失效");
  await waitChip(onlinePage, "单案 8791 · 登录已失效");
  await waitChip(onlinePage, "V5 观察 · 登录已失效");
  await onlinePage.waitForFunction(() => !document.getElementById("nav-auth-alert").hidden);
  assert.equal(await onlinePage.locator("[data-single-path]").first().getAttribute("href"), null);
  assert.equal(await onlinePage.locator("[data-portal]").isHidden(), true);
  assert.deepEqual(onlineErrors, [], `在线模式 pageerror: ${onlineErrors.join("; ")}`);
  await onlinePage.close();

  console.log("browser-nav-shell verification PASSED (offline file:// zero external requests, dual-viewport, AA contrast, drawer inert/Esc, IME /, 302 opaqueredirect, health validation).");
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
