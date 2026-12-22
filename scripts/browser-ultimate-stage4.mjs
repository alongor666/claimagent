// Stage 4 独立真实浏览器核验脚本：Role-First 首页、外围共享壳、离线死链清零与 classic 安全回归。
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";
import { OFFLINE_FILES, renderOfflineSuite, renderStandaloneHtml } from "./update-lifecycle.mjs";

const app = await fixture({ experience: true, v5: true, liveStage: true });
const outDir = mkdtempSync(join(tmpdir(), "claimagent-stage4-offline-"));
let browser;

function parseRgba(input) {
  const m = String(input).match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) return null;
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) };
}

function contrastRatio(fg, bg) {
  const lum = ({ r, g, b }) => {
    const lin = v => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const l1 = lum(fg);
  const l2 = lum(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

async function assertDarkControlsContrast(page, selectors, label, minRatio = 7.0) {
  await page.evaluate(() => {
    document.documentElement.classList.add("theme-dark");
    document.body.classList.add("theme-dark");
  });
  const samples = await page.evaluate(sels => {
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
    return sels.map(sel => {
      const el = [...document.querySelectorAll(sel)].find(n => {
        const r = n.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && getComputedStyle(n).visibility !== "hidden";
      });
      if (!el) return { sel, missing: true };
      return { sel, color: getComputedStyle(el).color, bg: effectiveBg(el) };
    });
  }, selectors);
  for (const s of samples) {
    assert.ok(!s.missing, `${label} 暗场待检控件未找到可见节点: ${s.sel}`);
    const fg = parseRgba(s.color);
    const bg = parseRgba(s.bg);
    assert.ok(fg && bg, `${label} 无法解析颜色 ${s.sel}: ${s.color} / ${s.bg}`);
    const ratio = contrastRatio(fg, bg);
    assert.ok(ratio >= minRatio, `${label} 暗场 ${s.sel} 对比度不足: ${ratio.toFixed(2)} < ${minRatio} (${s.color} on ${s.bg})`);
  }
  await page.evaluate(() => {
    document.documentElement.classList.remove("theme-dark");
    document.body.classList.remove("theme-dark");
  });
}

try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.CI ? {} : { channel: "chrome" }),
  });

  // 1. Role-First 首页：双视口零报错、零溢出、核心与工具链接全部 200、角色推荐生效
  const checkHub = async (seat, viewport, expectedBannerText, forbiddenHrefs = new Set()) => {
    const page = await browser.newPage({
      viewport,
      ...(seat === "manager" ? { extraHTTPHeaders: { "x-claim-platform-mode": "regular" } } : {}),
    });
    const errors = [];
    let capabilitiesRequests = 0;
    let simInteractionActive = false;
    page.on("request", req => {
      if (req.method() === "GET" && req.url().includes("api/v3/quality?view=capabilities")) {
        capabilitiesRequests += 1;
      }
    });
    await page.addInitScript(() => {
      window.__cspViolations = [];
      document.addEventListener("securitypolicyviolation", event => {
        window.__cspViolations.push(`${event.violatedDirective}:${event.blockedURI}`);
      });
    });
    page.on("pageerror", err => errors.push(`pageerror: ${err.message}`));
    page.on("console", msg => {
      if (msg.type() === "error") {
        const text = msg.text();
        if (!simInteractionActive && /404|Failed to load resource/i.test(text)) return;
        errors.push(`console.error: ${text}`);
      }
    });
    if (seat) await page.context().addCookies([{ name: "demoSeat", value: seat, url: app.base }]);
    const res = await page.goto(app.base + "index.html", { waitUntil: "domcontentloaded" });
    assert.ok(res?.ok(), `index.html HTTP ${res?.status()}`);
    await page.waitForFunction(
      () => {
        const el = document.querySelector("#hub-status");
        return el && !el.textContent.includes("正在探测");
      },
      null,
      { timeout: 10000 },
    );
    const overflow = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    }));
    assert.ok(overflow.sw <= overflow.iw + 1, `首页横向溢出 ${JSON.stringify(overflow)}`);
    assert.equal(await page.locator('link[href="typography.css"]').count(), 1);
    assert.equal(await page.locator(".hub-topbar").count(), 0, "接入 Codex 应用壳后演练中心不应保留重复局部 .hub-topbar");
    assert.equal(await page.locator("#hub-status").isVisible(), true, "演练中心状态胶囊应保持可见");
    if (expectedBannerText) {
      await page.locator("#role-banner").waitFor({ state: "visible", timeout: 5000 });
      assert.match(await page.locator("#role-banner").innerText(), expectedBannerText);
    }
    // 核对历史兼容归档默认折叠、可展开/收起且不含已退场旧入口
    const archive = page.locator("details.legacy-archive");
    assert.equal(await archive.evaluate(el => el.open), false);
    await archive.locator("summary").click();
    assert.equal(await archive.evaluate(el => el.open), true);
    assert.equal(await page.locator("#simulation").count(), 0, "已退场 #simulation 不应保留");
    await archive.locator("summary").click();
    assert.equal(await archive.evaluate(el => el.open), false);
    // 核对 #open-simulator WAI-ARIA 1.2 模态 dialog 属性契约，且打开/关闭期间零 console.error 与零 CSP 违规
    const simOpener = page.locator("#open-simulator");
    const simDialog = page.locator("dialog#simulator");
    assert.equal(await simOpener.getAttribute("aria-haspopup"), "dialog");
    assert.equal(await simOpener.getAttribute("aria-controls"), "simulator");
    simInteractionActive = true;
    await simOpener.click();
    assert.equal(await simDialog.evaluate(el => el.open), true);
    await page.locator("#simulator .sim-actions button").first().waitFor({ state: "visible", timeout: 5000 });
    await page.locator('#simulator button[aria-label="关闭演练"]').click();
    assert.equal(await simDialog.evaluate(el => el.open), false);
    simInteractionActive = false;
    const cspViolations = await page.evaluate(() => window.__cspViolations || []);
    assert.deepEqual(cspViolations, [], `首页存在 CSP 违规: ${cspViolations.join("; ")}`);
    // 核对单实例测试下 8791 入口默认隐藏且离线提示可见
    assert.equal(await page.locator("[data-single-path]:visible").count(), 0);
    assert.equal(await page.locator("[data-single-offline]").isVisible(), true);
    // 核对 V5 受控入口按 view=scope 可用性控显（多元素使用 count() 避免 strict mode 冲突）
    if (forbiddenHrefs.has("v5-show.html")) {
      assert.equal(await page.locator("[data-v5-link]:visible").count(), 0, "无观察权限时应隐藏 v5-show.html 入口");
      assert.equal(await page.locator("[data-v5-unavailable]").isVisible(), true, "无观察权限时应显示 V5 受控说明");
    } else {
      assert.equal(await page.locator("[data-v5-link]:visible").count(), 2, "授权观察席应展示 2 个 v5-show.html 入口");
      assert.equal(await page.locator("[data-v5-unavailable]").isHidden(), true, "授权观察席应隐藏 V5 不可用说明");
    }
    // 核对主要站内链接 HTTP 200（真实解析，不再由测试替 /demos/chat/ 补 claimagent/ 前缀）
    const hrefs = await page.evaluate(() =>
      [...document.querySelectorAll("a[href]")]
        .filter(a => !a.hidden)
        .map(a => a.getAttribute("href"))
        .filter(h => h && !h.startsWith("http") && !h.startsWith("#")),
    );
    for (const href of new Set(hrefs)) {
      const targetUrl = new URL(href, app.base + "index.html").href;
      const check = await page.request.get(targetUrl);
      if (href.endsWith("plan/") && check.status() === 503) continue;
      if (forbiddenHrefs.has(href)) {
        assert.equal(check.status(), 403, `预期受控页返回 403: ${href} -> ${check.status()}`);
      } else {
        assert.equal(check.status(), 200, `首页链接不可达: ${href} (${targetUrl}) -> ${check.status()}`);
      }
    }
    // 独立核验所有受控页后端 403 安全契约（不因入口隐藏而漏检）
    for (const restricted of forbiddenHrefs) {
      const targetUrl = new URL(restricted, app.base + "index.html").href;
      const check = await page.request.get(targetUrl);
      assert.equal(check.status(), 403, `预期受控页返回 403: ${restricted} -> ${check.status()}`);
    }
    const chatHealth = await page.request.get(app.base + "api/health");
    assert.equal(chatHealth.status(), 200, `/demos/chat/api/health 应返回 200，实得 ${chatHealth.status()}`);
    assert.equal(capabilitiesRequests, 1, `演练中心首屏 Codex 应用壳与 home.js 应合并为 1 次 view=capabilities 请求，实测 ${capabilitiesRequests} 次`);
    assert.equal(await page.locator("#hub-status").innerText().then(t => t.includes("当前场次在线")), true, "首页状态胶囊应显示当前场次在线");
    if (viewport.width >= 1024 && expectedBannerText) {
      await assertDarkControlsContrast(page, [".hero-primary", ".role-banner-cta"], `chat/index.html(${seat})`);
    }
    assert.deepEqual(errors, [], `首页存在异常: ${errors.join("; ")}`);
    await page.close();
  };

  const seatRestricted = new Set(["v4-live-stage.html", "v5-show.html"]);
  await checkHub("c02", { width: 1440, height: 900 }, /办理席/, seatRestricted);
  await checkHub("c02", { width: 390, height: 844 }, /办理席/, seatRestricted);
  await checkHub("manager", { width: 1440, height: 900 }, /管理 \/ 只读观察席/, new Set(["v4-live-stage.html"]));
  await checkHub(app.liveStageLogin, { width: 1440, height: 900 }, null, new Set(["v5-show.html"]));

  // 2. 外围页面：nav / status / lifecycle / workbuddy / plan（含 900×720 与 1440×900 顶栏可见与无障碍可达断言）
  const webRootUrl = app.base.replace(/\/demos\/chat\/$/, "/demos/claimagent/");
  for (const rel of ["nav/", "status/", "status/lifecycle.html", "workbuddy/"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    const res = await page.goto(webRootUrl + rel, { waitUntil: "domcontentloaded" });
    assert.ok(res?.ok(), `${rel} HTTP ${res?.status()}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.ok(overflow, `${rel} 横向溢出`);
    if (rel === "nav/") {
      assert.equal(await page.locator('a[href*="v3-show.html"]').count(), 0, "nav/ 不应保留旧 V3 十分钟快讲链接");
      assert.equal(await page.locator('a[href="../"]').count(), 0, "nav/ 不应保留早期双屏规则骨架链接");
      const v5Nav = page.locator("[data-v5-nav-link]");
      assert.equal(await v5Nav.getAttribute("href"), null, "未授权时 nav/ 的 V5 观察不应带 href");
      assert.equal(await v5Nav.getAttribute("aria-disabled"), "true");
      const singleStates = await page.locator("[data-single-path]").evaluateAll(nodes =>
        nodes.map(n => ({ href: n.getAttribute("href"), disabled: n.getAttribute("aria-disabled") })),
      );
      assert.ok(singleStates.length === 2 && singleStates.every(s => s.href === null && s.disabled === "true"),
        `单实例下 nav/ 的 8791 入口应保持不可点: ${JSON.stringify(singleStates)}`);
      const injuryStates = await page.locator("[data-injury-path]").evaluateAll(nodes =>
        nodes.map(n => ({ href: n.getAttribute("href"), disabled: n.getAttribute("aria-disabled") })),
      );
      assert.ok(injuryStates.length === 2 && injuryStates.every(s => s.href === null && s.disabled === "true"),
        `单实例下 nav/ 的 8792 入口应保持不可点: ${JSON.stringify(injuryStates)}`);
    }
    if (rel === "workbuddy/") {
      assert.equal(await page.locator('.wb-header a[href="../nav/"]').count(), 1);
      assert.equal(await page.locator('.wb-header a[href="../portal/"]').getAttribute("hidden"), "");
    }
    assert.deepEqual(errors, [], `${rel} pageerror: ${errors.join("; ")}`);
    await page.close();
  }
  // 2b. 900×720 中屏与 390×844 窄屏复核：P2-2 去双吸顶与冗余跨页链接 + P1-1 暗场高对比度 ≥ 7:1
  for (const rel of ["status/", "status/lifecycle.html"]) {
    const p = await browser.newPage({ viewport: { width: 900, height: 720 } });
    await p.goto(webRootUrl + rel, { waitUntil: "domcontentloaded" });
    await p.locator(".screen-tab.active").waitFor({ state: "visible" });
    const topbarCheck = await p.evaluate(() => {
      const isCodex = document.body.classList.contains("has-codex-shell");
      const shellTopbarH = isCodex
        ? (parseFloat(getComputedStyle(document.body).getPropertyValue("--ca-shell-topbar-h")) || 44)
        : 0;
      const tbEl = document.querySelector(".topbar");
      const tb = tbEl.getBoundingClientRect();
      const tbPos = getComputedStyle(tbEl).position;
      const redundantLinks = [...document.querySelectorAll(".topbar .nav-link:not([data-portal])")]
        .map(a => ({ text: a.textContent.trim(), display: getComputedStyle(a).display }));
      const activeTab = document.querySelector(".screen-tab.active")?.getBoundingClientRect();
      const progress = document.getElementById("screen-progress")?.getBoundingClientRect();
      return {
        isCodex,
        tbPos,
        top: tb.top,
        shellTopbarH,
        vw: window.innerWidth,
        sw: document.documentElement.scrollWidth,
        redundantLinks,
        activeTabLeft: activeTab?.left ?? -1,
        progressRight: progress?.right ?? 9999,
      };
    });
    assert.equal(topbarCheck.isCodex, true, `${rel} 应挂载 Codex 应用壳`);
    assert.equal(topbarCheck.tbPos, "static", `${rel} 接入 Codex 壳后旧 .topbar 须取消吸顶改为 static（P2-2）`);
    assert.ok(Math.abs(Math.round(topbarCheck.top) - Math.round(topbarCheck.shellTopbarH)) <= 1,
      `${rel} 900px 步进条应紧贴应用壳顶栏下沿(${topbarCheck.shellTopbarH})无叠压，实测 ${topbarCheck.top}`);
    assert.ok(topbarCheck.sw <= topbarCheck.vw + 1, `${rel} 900px 不得横向溢出: ${JSON.stringify(topbarCheck)}`);
    assert.ok(topbarCheck.redundantLinks.every(l => l.display === "none"),
      `${rel} 接入 Codex 壳后应隐藏重复跨页 .nav-link: ${JSON.stringify(topbarCheck.redundantLinks)}`);
    assert.ok(topbarCheck.activeTabLeft >= 0 && topbarCheck.progressRight <= topbarCheck.vw + 1,
      `${rel} 900px 步进条或屏次徽标裁切: ${JSON.stringify(topbarCheck)}`);

    // P1-1 暗场对比度 >= 7:1（第 1 屏 + 阶段/步骤屏）
    await assertDarkControlsContrast(p, [".screen-tab.active", ".btn-primary"], `${rel}(screen1)`);
    if (rel === "status/") {
      await p.locator('[data-screen-tab="phases"]').click();
      await p.locator(".phase-step.active").waitFor({ state: "visible" });
      await assertDarkControlsContrast(p, [".screen-tab.active", ".phase-step.active", ".phase-step.active .phase-step-title", ".btn-primary"], "status/(phases)");
      await p.locator('[data-screen-tab="updates"]').click();
      await p.locator(".filter-pill.active").waitFor({ state: "visible" });
      await assertDarkControlsContrast(p, [".filter-pill.active", ".next-num"], "status/(updates)");
    } else {
      await p.locator('[data-screen-tab="experience"]').click();
      await p.locator(".rail-step.active").waitFor({ state: "visible" });
      await assertDarkControlsContrast(p, [".screen-tab.active", ".rail-step.active", ".rail-step.active .rail-title"], "lifecycle(experience)");
    }

    // 390×844 窄屏单行步进条：零溢出、不截断屏次、激活项左缘 >= 0
    await p.setViewportSize({ width: 390, height: 844 });
    const mobileCheck = await p.evaluate(() => {
      const tb = document.querySelector(".topbar").getBoundingClientRect();
      const active = document.querySelector(".screen-tab.active")?.getBoundingClientRect();
      const progress = document.getElementById("screen-progress")?.getBoundingClientRect();
      const navMask = getComputedStyle(document.querySelector(".screen-nav")).maskImage;
      return {
        tbHeight: Math.round(tb.height),
        activeLeft: active ? Math.round(active.left) : -1,
        progressRight: progress ? Math.round(progress.right) : 9999,
        navMask,
        sw: document.documentElement.scrollWidth,
        vw: window.innerWidth,
      };
    });
    assert.ok(mobileCheck.sw <= mobileCheck.vw + 1, `${rel} 390px 横向溢出: ${JSON.stringify(mobileCheck)}`);
    assert.ok(mobileCheck.tbHeight <= 54, `${rel} 390px 步进条应保持紧凑单行，实测高度 ${mobileCheck.tbHeight}px`);
    assert.ok(mobileCheck.progressRight <= mobileCheck.vw + 1, `${rel} 390px 屏次徽标超界: ${JSON.stringify(mobileCheck)}`);
    assert.ok(mobileCheck.navMask.includes("linear-gradient"), `${rel} 390px 步进条应带右缘渐隐提示`);
    await p.close();
  }
  // 2c. workbuddy 900×720：P2-2 去双吸顶与重复旧链接、P1-1 暗场主按钮对比度 >= 7:1、复制失败兜底胶囊可见
  const wbPage = await browser.newPage({ viewport: { width: 900, height: 720 } });
  await wbPage.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("blocked")) },
      configurable: true,
    });
  });
  await wbPage.goto(webRootUrl + "workbuddy/", { waitUntil: "domcontentloaded" });
  assert.equal(await wbPage.locator(".wb-header").isVisible(), false, "workbuddy 接入 Codex 壳且门户隐藏时应折叠冗余 .wb-header（P2-2）");
  assert.equal(await wbPage.locator('.wb-header a[href="../nav/"]').count(), 1, "workbuddy 应保留无壳回退链接");
  assert.equal(await wbPage.locator('.wb-header a[href="../chat/"]').count(), 1, "workbuddy 应保留演练中心回退链接");
  await assertDarkControlsContrast(wbPage, ["#copy-prompt"], "workbuddy/");
  await wbPage.locator("#copy-prompt").click();
  await wbPage.locator("#copy-status.is-fallback").waitFor({ state: "visible" });
  assert.equal(await wbPage.locator("#copy-status").textContent(), "已选中指令，请手动复制");
  await wbPage.close();
  // 2d. /demos/claimagent/ 302 跳转至 /demos/claimagent/nav/ 且 900×720 不溢出
  const rootRedirectPage = await browser.newPage({ viewport: { width: 900, height: 720 } });
  const rootRedirectRes = await rootRedirectPage.request.get(webRootUrl, { maxRedirects: 0 });
  assert.equal(rootRedirectRes.status(), 302, `/demos/claimagent/ 应返回 302，实得 ${rootRedirectRes.status()}`);
  assert.equal(rootRedirectRes.headers().location, "/demos/claimagent/nav/");
  await rootRedirectPage.goto(webRootUrl, { waitUntil: "domcontentloaded" });
  assert.ok(new URL(rootRedirectPage.url()).pathname.endsWith("/nav/"), `应落地 nav/，实得 ${rootRedirectPage.url()}`);
  assert.ok(await rootRedirectPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "nav/ 900px 不得横向溢出");
  await rootRedirectPage.close();
  // plan/ 在无外部表配置夹具下可能返回 503，直接通过静态文件验证其样式与表单契约无报错。
  const planPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const planErrs = [];
  planPage.on("pageerror", err => planErrs.push(err.message));
  await planPage.goto(pathToFileURL(join(process.cwd(), "web/plan/index.html")).href, { waitUntil: "domcontentloaded" });
  assert.ok(await planPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "plan/ 横向溢出");
  assert.equal(await planPage.locator("#btnSubmit").count(), 1);
  assert.equal(await planPage.locator('a[href="../nav/"]').count(), 1);
  assert.deepEqual(planErrs, [], `plan/ pageerror: ${planErrs.join("; ")}`);
  await planPage.close();

  // 3. 离线单文件与离线三件套零死链核验（file://）
  const navHtml = readFileSync("web/nav/index.html", "utf-8");
  const lifecycleHtml = readFileSync("web/status/lifecycle.html", "utf-8");
  const statusHtml = readFileSync("web/status/index.html", "utf-8");
  const manifest = JSON.parse(readFileSync("web/status/lifecycle-manifest.json", "utf-8"));
  const lifecycleData = JSON.parse(readFileSync("web/status/lifecycle-data.json", "utf-8"));
  const statusData = JSON.parse(readFileSync("web/status/status.json", "utf-8"));

  const standalonePath = join(outDir, "standalone-lifecycle.html");
  writeFileSync(
    standalonePath,
    renderStandaloneHtml({ templateHtml: lifecycleHtml, manifest, data: lifecycleData }),
    "utf-8",
  );
  const suiteDir = join(outDir, "suite");
  const suite = renderOfflineSuite({ navHtml, lifecycleHtml, statusHtml, manifest, lifecycleData, statusData });
  const { mkdirSync } = await import("node:fs");
  mkdirSync(suiteDir, { recursive: true });
  for (const [name, content] of Object.entries(suite)) {
    writeFileSync(join(suiteDir, name), content, "utf-8");
  }

  const standalonePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const standaloneErrs = [];
  standalonePage.on("pageerror", err => standaloneErrs.push(err.message));
  await standalonePage.goto(pathToFileURL(standalonePath).href, { waitUntil: "domcontentloaded" });
  const badStandaloneLinks = await standalonePage.evaluate(() =>
    [...document.querySelectorAll("a[href]")]
      .map(a => a.getAttribute("href"))
      .filter(h => h && !h.startsWith("#") && !h.startsWith("http://") && !h.startsWith("https://")),
  );
  assert.deepEqual(badStandaloneLinks, [], `单文件离线存在可点相对死链: ${badStandaloneLinks.join(", ")}`);
  assert.deepEqual(standaloneErrs, []);
  await standalonePage.close();

  for (const name of Object.values(OFFLINE_FILES)) {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errs = [];
    p.on("pageerror", err => errs.push(err.message));
    await p.goto(pathToFileURL(join(suiteDir, name)).href, { waitUntil: "domcontentloaded" });
    const relLinks = await p.evaluate(() =>
      [...document.querySelectorAll("a[href]")]
        .map(a => a.getAttribute("href"))
        .filter(h => h && !h.startsWith("#") && !h.startsWith("http://") && !h.startsWith("https://")),
    );
    for (const h of relLinks) {
      const filePart = h.split("#")[0].replace(/^\.\//, "");
      assert.ok(existsSync(join(suiteDir, filePart)), `离线三件套 ${name} 含死链: ${h}`);
    }
    if (name === OFFLINE_FILES.status || name === OFFLINE_FILES.lifecycle) {
      await p.locator(".screen-tab.active").waitFor({ state: "visible" });
      await assertDarkControlsContrast(p, [".screen-tab.active", ".btn-primary"], `offline-suite(${name})`);
    }
    assert.deepEqual(errs, [], `离线三件套 ${name} pageerror: ${errs.join("; ")}`);
    await p.close();
  }

  // 4. 已退场旧版入口返回 404，live.html 正常加载且无 classic.html 链接、零 pageerror
  const livePage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  for (const retired of ["classic.html", "roadshow.html", "v3-show.html"]) {
    const retiredRes = await livePage.request.get(app.base + retired);
    assert.equal(retiredRes.status(), 404, `预期已退场页面返回 404: ${retired} -> ${retiredRes.status()}`);
  }
  const liveErrs = [];
  livePage.on("pageerror", err => liveErrs.push(err.message));
  const liveRes = await livePage.goto(app.base + "live.html", { waitUntil: "domcontentloaded" });
  assert.ok(liveRes?.ok(), `live.html HTTP ${liveRes?.status()}`);
  await livePage.getByRole("button", { name: "双人实时对练" }).waitFor({ state: "visible", timeout: 5000 });
  assert.equal(await livePage.locator('a[href*="classic.html"]').count(), 0, "live.html 不应保留 classic.html 链接");
  assert.deepEqual(liveErrs, [], `live.html pageerror: ${liveErrs.join("; ")}`);
  await livePage.close();

  console.log("Stage 4 browser verification PASSED (hub, peripheral, offline zero dead links, retired 404 & live.html safe).");
} finally {
  await browser?.close();
  await app.stop();
  rmSync(outDir, { recursive: true, force: true });
}
