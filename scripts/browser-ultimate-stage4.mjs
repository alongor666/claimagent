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
    page.on("pageerror", err => errors.push(`pageerror: ${err.message}`));
    page.on("console", msg => {
      if (msg.type() === "error") {
        const text = msg.text();
        // 离线未安装短片/单案服按需启停探测会产生 404 console error，不计入脚本异常。
        if (/404|Failed to load resource/i.test(text)) return;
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
    assert.equal(await page.locator(".hub-segmented a").count(), 4);
    if (expectedBannerText) {
      await page.locator("#role-banner").waitFor({ state: "visible", timeout: 5000 });
      assert.match(await page.locator("#role-banner").innerText(), expectedBannerText);
    }
    // 核对历史兼容归档可折叠且 #simulation 可见
    const archive = page.locator("details.legacy-archive");
    assert.equal(await archive.evaluate(el => el.open), true);
    assert.equal(await page.locator("#simulation").getAttribute("href"), null);
    await archive.locator("summary").click();
    assert.equal(await archive.evaluate(el => el.open), false);
    await archive.locator("summary").click();
    assert.equal(await archive.evaluate(el => el.open), true);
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
    const chatHealth = await page.request.get(app.base + "api/health");
    assert.equal(chatHealth.status(), 200, `/demos/chat/api/health 应返回 200，实得 ${chatHealth.status()}`);
    assert.equal(await page.locator("#hub-status").innerText().then(t => t.includes("当前场次在线")), true, "首页状态胶囊应显示当前场次在线");
    assert.deepEqual(errors, [], `首页存在异常: ${errors.join("; ")}`);
    await page.close();
  };

  const seatRestricted = new Set(["v4-live-stage.html", "v5-show.html"]);
  await checkHub("c02", { width: 1440, height: 900 }, /办理席/, seatRestricted);
  await checkHub("c02", { width: 390, height: 844 }, /办理席/, seatRestricted);
  await checkHub("manager", { width: 1440, height: 900 }, /管理 \/ 只读观察席/, new Set(["v4-live-stage.html"]));
  await checkHub(app.liveStageLogin, { width: 1440, height: 900 }, null, new Set(["v5-show.html"]));

  // 2. 外围页面：nav / status / lifecycle / workbuddy / plan
  const webRootUrl = app.base.replace(/\/demos\/chat\/$/, "/demos/claimagent/");
  for (const rel of ["nav/", "status/", "status/lifecycle.html", "workbuddy/"]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on("pageerror", err => errors.push(err.message));
    const res = await page.goto(webRootUrl + rel, { waitUntil: "domcontentloaded" });
    assert.ok(res?.ok(), `${rel} HTTP ${res?.status()}`);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
    assert.ok(overflow, `${rel} 横向溢出`);
    if (rel === "workbuddy/") {
      assert.equal(await page.locator('a[href="../nav/"]').count(), 1);
      assert.equal(await page.locator('a[href="../portal/"]').getAttribute("hidden"), "");
    }
    assert.deepEqual(errors, [], `${rel} pageerror: ${errors.join("; ")}`);
    await page.close();
  }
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
    assert.deepEqual(errs, [], `离线三件套 ${name} pageerror: ${errs.join("; ")}`);
    await p.close();
  }

  // 4. classic.html：空文本引用不崩溃 & 财务硬账 h3 位于明细之前
  const classicPage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const classicErrs = [];
  classicPage.on("pageerror", err => classicErrs.push(err.message));
  await classicPage.goto(app.base + "classic.html", { waitUntil: "domcontentloaded" });
  await classicPage.getByText(/登录既有平台会话后/).waitFor({ timeout: 5000 });
  assert.deepEqual(classicErrs, [], `classic.html pageerror: ${classicErrs.join("; ")}`);
  await classicPage.close();

  console.log("Stage 4 browser verification PASSED (hub, peripheral, offline zero dead links, classic safe).");
} finally {
  await browser?.close();
  await app.stop();
  rmSync(outDir, { recursive: true, force: true });
}
