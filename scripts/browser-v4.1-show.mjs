// 本机真实服务 + Playwright Chromium 验收 V4.1 六分钟自动演播剧场。
// 仅访问本机合成夹具服务，不会调用生产或外部业务系统。
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";
import { V41_AUDIO_FILE, V41_DURATION_SEC } from "../web/chat/v4.1-show-media.js";
import { V41_CHAPTERS, V41_CUES } from "../web/chat/v4.1-show-data.js";

const shotDir = process.env.V41_SHOT_DIR || "";
const app = await fixture({ experience: true, liveStage: true });
const pageUrl = app.base + "v4.1-show.html";
const origin = new URL(app.base).origin;
const healthPath = new URL("api/health", app.base).pathname;

async function launchBrowser() {
  const attempts = [];
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH) {
    attempts.push({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH });
  }
  attempts.push({ headless: true, ...(process.env.CI ? {} : { channel: "chrome" }) });
  if (!process.env.CI) {
    attempts.push({ headless: true });
    // 回退扫描本机已安装的 Playwright Chromium 缓存（不修改全局缓存）
    const cacheRoot = path.join(homedir(), "Library", "Caches", "ms-playwright");
    if (existsSync(cacheRoot)) {
      for (const entry of readdirSync(cacheRoot).sort().reverse()) {
        if (!entry.startsWith("chromium")) continue;
        for (const rel of [
          "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
          "chrome-mac/Chromium.app/Contents/MacOS/Chromium",
          "chrome-headless-shell-mac-arm64/chrome-headless-shell",
          "chrome-headless-shell-mac/chrome-headless-shell",
        ]) {
          const full = path.join(cacheRoot, entry, rel);
          if (existsSync(full)) attempts.push({ headless: true, executablePath: full });
        }
      }
    }
  }
  let lastErr;
  for (const opts of attempts) {
    try {
      return await chromium.launch(opts);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr ?? new Error("未能启动 Playwright Chromium");
}

function attachCollectors(page, { allowAudio404 = false } = {}) {
  const consoleErrors = [];
  const pageErrors = [];
  const cspViolations = [];
  const badResponses = [];
  const externalRequests = [];

  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (allowAudio404 && (text.includes("404") || text.includes("v4.1-show-original.local.mp3"))) return;
    consoleErrors.push(text);
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));
  page.on("request", (req) => {
    const url = req.url();
    if (url.startsWith("http://") || url.startsWith("https://")) {
      if (new URL(url).origin !== origin) externalRequests.push(url);
    }
  });
  page.on("response", (res) => {
    const url = res.url();
    if (res.status() >= 400) {
      if (allowAudio404 && url.endsWith("/" + V41_AUDIO_FILE) && res.status() === 404) return;
      badResponses.push(`${res.status()} ${url}`);
    }
  });

  return {
    consoleErrors,
    pageErrors,
    cspViolations,
    badResponses,
    externalRequests,
    async installCspListener() {
      await page.addInitScript(() => {
        window.__v41CspViolations = [];
        document.addEventListener("securitypolicyviolation", (ev) => {
          window.__v41CspViolations.push({
            directive: ev.violatedDirective,
            blockedURI: ev.blockedURI,
            sourceFile: ev.sourceFile,
            lineNumber: ev.lineNumber,
          });
        });
      });
    },
    async assertClean(label) {
      const csp = await page.evaluate(() => window.__v41CspViolations || []);
      cspViolations.push(...csp);
      assert.deepEqual(externalRequests, [], `${label} 不得发起外部请求`);
      assert.deepEqual(badResponses, [], `${label} 不得出现 >=400 响应`);
      assert.deepEqual(cspViolations, [], `${label} 不得触发 CSP violation`);
      assert.deepEqual(pageErrors, [], `${label} 不得出现 pageerror`);
      assert.deepEqual(consoleErrors, [], `${label} 不得出现 console.error`);
    },
  };
}

async function seekTo(page, seconds) {
  await page.locator("#v41-seek").evaluate((node, val) => {
    node.value = String(val);
    node.dispatchEvent(new Event("input", { bubbles: true }));
  }, seconds);
}

async function assertZeroCustomerLeak(page, label) {
  const leak = await page.evaluate(() => {
    const cust = document.querySelector("#v41-col-customer");
    if (!cust) return "missing customer pane";
    if (cust.querySelector(".v41-internal-card")) return "found .v41-internal-card in customer pane";
    if (cust.textContent.includes("内部协同 · 客户不可见")) return "found internal card banner in customer pane";
    if (cust.textContent.includes("内部协同")) return "found internal text in customer pane";
    return null;
  });
  assert.equal(leak, null, `${label}: ${leak}`);
}

async function openAuthedPage(browser, size = { width: 1440, height: 900 }, extra = {}) {
  const page = await browser.newPage({ viewport: size, ...extra });
  await page.route((url) => url.origin === origin && url.pathname === "/api/auth/me" && !url.search, (route) =>
    route.fulfill({ json: { success: true, data: { displayName: "合成观察员", tokenType: "session", mustChangePassword: false } } }),
  );
  await page.context().addCookies([{ name: "demoSeat", value: app.liveStageLogin, url: app.base }]);
  return page;
}

let browser;
try {
  browser = await launchBrowser();

  // 1. 响应头与 api/health 契约校验
  const mainPage = await openAuthedPage(browser, { width: 1440, height: 900 });
  const mainWatch = attachCollectors(mainPage);
  await mainWatch.installCspListener();
  const docRes = await mainPage.goto(pageUrl, { waitUntil: "domcontentloaded" });
  assert.equal(docRes.status(), 200, "v4.1-show.html 返回 200");
  const hdr = docRes.headers();
  assert.equal(hdr["cache-control"], "private, no-store");
  assert.equal(hdr["x-content-type-options"], "nosniff");
  assert.equal(hdr["x-frame-options"], "SAMEORIGIN");
  assert.equal(hdr["referrer-policy"], "no-referrer");
  assert.ok((hdr["content-security-policy"] || "").includes("frame-ancestors 'self'"), "CSP 响应头含 frame-ancestors 'self'");
  assert.ok((hdr["content-security-policy"] || "").includes("default-src 'self'"), "CSP 响应头含 default-src 'self'");

  const healthData = await mainPage.evaluate(async (p) => {
    const r = await fetch(p, { cache: "no-store" });
    return { status: r.status, json: await r.json() };
  }, healthPath);
  assert.equal(healthData.status, 200);
  assert.equal(typeof healthData.json.v41AudioAvailable, "boolean", "api/health 须返回布尔值 v41AudioAvailable");

  // 2. 桌面 3 视口布局验收（1440×900 / 1920×1080 / 1280×720）
  await mainPage.locator("#v41-stage").waitFor();
  await seekTo(mainPage, 34);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 1920, height: 1080 },
    { width: 1280, height: 720 },
  ]) {
    await mainPage.setViewportSize(size);
    await mainPage.waitForTimeout(150);
    const metrics = await mainPage.evaluate(() => {
      const rect = (el) => el.getBoundingClientRect().toJSON();
      const phones = ["customer", "staff", "manager"].map((role) => ({
        role,
        box: rect(document.querySelector(`[data-pane="${role}"]`)),
      }));
      const topbar = rect(document.querySelector(".v41-topbar"));
      const dock = rect(document.querySelector(".v41-dock"));
      return {
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        sh: document.documentElement.scrollHeight,
        ih: window.innerHeight,
        phones,
        topbar,
        dock,
      };
    });
    assert.ok(metrics.sw <= metrics.iw + 1, `${size.width}×${size.height} 不得横向溢出: sw=${metrics.sw} iw=${metrics.iw}`);
    const [cust, staff, mgr] = metrics.phones.map((p) => p.box);
    for (const { role, box } of metrics.phones) {
      assert.ok(Math.abs(box.width - cust.width) <= 2, `${size.width}×${size.height} ${role} 等宽`);
      assert.ok(Math.abs(box.height - cust.height) <= 2, `${size.width}×${size.height} ${role} 等高`);
      assert.ok(Math.abs(box.top - cust.top) <= 2, `${size.width}×${size.height} ${role} 顶对齐`);
      assert.ok(Math.abs(box.bottom - cust.bottom) <= 2, `${size.width}×${size.height} ${role} 底对齐`);
      assert.ok(box.top >= metrics.topbar.bottom - 2, `${size.width}×${size.height} ${role} 不遮挡顶部导航 (top=${box.top}, barBottom=${metrics.topbar.bottom})`);
      assert.ok(box.bottom <= metrics.dock.top + 2, `${size.width}×${size.height} ${role} 不遮挡底部播控 (bottom=${box.bottom}, dockTop=${metrics.dock.top})`);
    }
    assert.ok(cust.right < staff.left && staff.right < mgr.left, `${size.width}×${size.height} 三部手机横向依次排开不重叠`);
  }
  await mainPage.setViewportSize({ width: 1440, height: 900 });

  // 3. 音频就绪路径验收（当前仓存在 v4.1-show-original.local.mp3 时核验真元数据）
  if (healthData.json.v41AudioAvailable) {
    await mainPage.waitForFunction(() => {
      const a = document.getElementById("v41-audio");
      return a && a.getAttribute("src") && Number.isFinite(a.duration) && a.duration > 350;
    }, { timeout: 10000 });
    const audioInfo = await mainPage.evaluate(() => {
      const a = document.getElementById("v41-audio");
      return { src: a.getAttribute("src"), duration: a.duration, status: document.getElementById("v41-audio-status").textContent };
    });
    assert.equal(audioInfo.src, V41_AUDIO_FILE);
    assert.ok(Math.abs(audioInfo.duration - V41_DURATION_SEC) < 5, `音频时长合理: ${audioInfo.duration}`);
    console.log(`AUDIO_READY: src=${audioInfo.src} duration=${audioInfo.duration.toFixed(2)}s status="${audioInfo.status}"`);
  }

  // 4. 关键交互与 8 幕核心 DOM + 物理隔离 + 反向 seek
  await seekTo(mainPage, 0);
  await mainPage.getByRole("button", { name: "开始演播" }).click();
  await mainPage.waitForFunction(() => document.getElementById("v41-play").textContent === "暂停");
  await mainPage.waitForTimeout(300);
  await mainPage.getByRole("button", { name: "暂停" }).click();
  await mainPage.waitForFunction(() => document.getElementById("v41-play").textContent !== "暂停");

  // Space 播放/暂停 + ArrowRight/ArrowLeft 切幕
  await mainPage.locator("#v41-caption-text").click();
  await mainPage.keyboard.press("Space");
  await mainPage.waitForFunction(() => document.getElementById("v41-play").textContent === "暂停");
  await mainPage.keyboard.press("Space");
  await mainPage.waitForFunction(() => document.getElementById("v41-play").textContent !== "暂停");

  await mainPage.keyboard.press("ArrowRight");
  assert.equal(await mainPage.locator("#v41-chapters .is-curr").textContent(), "02 先问人再问车");
  await mainPage.keyboard.press("ArrowLeft");
  assert.equal(await mainPage.locator("#v41-chapters .is-curr").textContent(), "01 开篇定调");

  // 倍速切换
  for (const r of ["0.8", "1.25", "1.5", "1"]) {
    await mainPage.locator("#v41-rate").selectOption(r);
    assert.equal(await mainPage.locator("#v41-rate").inputValue(), r);
    assert.equal(await mainPage.locator("#v41-audio").evaluate((el) => el.playbackRate), Number(r));
  }

  // 步进模式
  await mainPage.locator("#v41-step-mode").click();
  assert.equal(await mainPage.locator("#v41-step-next").isVisible(), true);
  const cueBefore = await mainPage.locator("#v41-caption-text").textContent();
  await mainPage.locator("#v41-step-next").click();
  const cueAfter = await mainPage.locator("#v41-caption-text").textContent();
  assert.notEqual(cueAfter, cueBefore, "步进下一句应推进台词");
  await mainPage.locator("#v41-step-mode").click();
  assert.equal(await mainPage.locator("#v41-step-next").isVisible(), false);

  // 浅/暗主题切换
  await mainPage.locator("#v41-btn-theme").click();
  assert.equal(await mainPage.evaluate(() => document.documentElement.classList.contains("theme-dark")), true);
  assert.equal(await mainPage.locator("#v41-btn-theme").textContent(), "浅色极简");
  await mainPage.locator("#v41-btn-theme").click();
  assert.equal(await mainPage.evaluate(() => document.documentElement.classList.contains("theme-dark")), false);

  // 目录弹窗
  await mainPage.locator("#v41-btn-catalog").click();
  assert.equal(await mainPage.locator("#v41-directory").evaluate((d) => d.open), true);
  await mainPage.locator("#v41-dir-body button").nth(4).click();
  assert.equal(await mainPage.locator("#v41-directory").evaluate((d) => d.open), false);
  assert.equal(await mainPage.locator("#v41-chapters .is-curr").textContent(), "05 提案改写锁底线");

  // 反向 seek：02 幕 → 06 幕 → 03 幕
  await seekTo(mainPage, V41_CHAPTERS[1].startSec + 12);
  assert.equal(await mainPage.locator("#v41-chapters .is-curr").textContent(), "02 先问人再问车");
  await seekTo(mainPage, V41_CHAPTERS[5].startSec + 44);
  assert.equal(await mainPage.locator("#v41-chapters .is-curr").textContent(), "06 静音转人工督办");
  assert.equal(await mainPage.locator("#v41-sim-banner").isVisible(), true);
  await seekTo(mainPage, V41_CHAPTERS[2].startSec + 12);
  assert.equal(await mainPage.locator("#v41-chapters .is-curr").textContent(), "03 视觉秒级预检");
  assert.equal(await mainPage.locator("#v41-sim-banner").isVisible(), false, "反向 seek 回 03 幕必须清除模拟推进水印");

  // 8 幕核心 DOM 与客户栏零内部卡片泄漏逐幕断言
  const sceneChecks = [
    { ch: 0, t: 34, expect: async () => assert.ok((await mainPage.locator("#v41-col-customer").innerText()).includes("报案前安全确认")) },
    { ch: 1, t: 70, expect: async () => assert.ok((await mainPage.locator("#v41-col-customer").innerText()).includes("先拍 1 张带车牌斜角全景")) },
    { ch: 2, t: 106, expect: async () => assert.ok((await mainPage.locator("#v41-col-manager").innerText()).includes("620ms")) },
    { ch: 3, t: 182, expect: async () => {
      assert.ok((await mainPage.locator("#v41-col-staff .v41-internal-card").count()) >= 2, "04 幕员工端须渲染 2 张琥珀色内部协同卡");
      assert.ok((await mainPage.locator("#v41-col-staff").innerText()).includes("内部协同 · 客户不可见"));
    } },
    { ch: 4, t: 212, expect: async () => {
      const sheetTxt = await mainPage.locator("#v41-staff-sheet").innerText();
      assert.ok(sheetTxt.includes("您可自主选择维修机构，权益不变"), "05 幕须锁定自主选择权条款");
      assert.ok(sheetTxt.includes("核验依据与原子附带动作"), "05 幕须展示 3 条依据");
    } },
    { ch: 5, t: 279, expect: async () => {
      assert.equal(await mainPage.locator("#v41-sim-banner").isVisible(), true);
      assert.ok((await mainPage.locator("#v41-sim-banner").innerText()).includes("模拟推进"));
      assert.ok((await mainPage.locator("#v41-director-overlay").innerText()).includes("25 小时"));
      assert.ok((await mainPage.locator("#v41-col-manager").innerText()).includes("R4 门禁拦截"));
    } },
    { ch: 6, t: 294, expect: async () => {
      const billTxt = await mainPage.locator("#v41-cust-sheet").innerText();
      assert.ok(billTxt.includes("2,850.00"), "07 幕白话账单须显示 ¥2,850.00");
      await seekTo(mainPage, 299);
      assert.ok((await mainPage.locator("#v41-cust-sheet").innerText()).includes("PAY-SYNTH-8841") || (await mainPage.locator("#v41-cust-sheet").innerText()).includes("payoutAmount"), "07 幕切换验真 JSON");
    } },
    { ch: 7, t: 348, expect: async () => {
      const closeTxt = await mainPage.locator("#v41-closing-layer").innerText();
      assert.ok(closeTxt.includes("规则实验室"), "08 幕规则实验室浮层可见");
      assert.ok(closeTxt.includes("5,000"), "08 幕阈值 5,000 可见");
    } },
  ];
  for (const sc of sceneChecks) {
    await seekTo(mainPage, sc.t);
    await mainPage.waitForTimeout(80);
    await sc.expect();
    await assertZeroCustomerLeak(mainPage, `ch-0${sc.ch + 1}@${sc.t}s`);
  }

  // 5. 拍摄 6 张关键幕次全屏截图（1440×900 浅色，仅当提供 V41_SHOT_DIR 时）
  if (shotDir) {
    mkdirSync(shotDir, { recursive: true });
    await mainPage.setViewportSize({ width: 1440, height: 900 });
    const shots = [
      ["01-opening.png", 34],
      ["03-vision-glare.png", 106],
      ["04-internal-isolation.png", 182],
      ["05-proposal-lock.png", 212],
      ["06-clock-fuse-r4.png", 279],
      ["07-transparent-bill.png", 294],
    ];
    for (const [file, t] of shots) {
      await seekTo(mainPage, t);
      await mainPage.waitForTimeout(450);
      await mainPage.waitForFunction(() => {
        const st = getComputedStyle(document.getElementById("v41-stage"));
        return st.opacity === "1" && st.filter === "none";
      }, { timeout: 3000 });
      const currChapterBg = await mainPage.locator("#v41-chapters .is-curr").evaluate((el) => getComputedStyle(el).backgroundColor);
      assert.notEqual(currChapterBg, "rgba(0, 0, 0, 0)", `${file} 当前幕按钮应高亮填充`);
      await assertZeroCustomerLeak(mainPage, `shot:${file}`);
      await mainPage.screenshot({ path: path.join(shotDir, file), fullPage: false });
      console.log(`SHOT: ${file} t=${t} currBg=${currChapterBg}`);
    }
    console.log(`SHOTS_SAVED: ${shots.length} files`);
  }
  await mainWatch.assertClean("desktop");
  await mainPage.close();

  // 6. 手机视口 430×844 单栏切换验收
  const mobilePage = await openAuthedPage(browser, { width: 430, height: 844 }, { isMobile: true, hasTouch: true });
  const mobileWatch = attachCollectors(mobilePage);
  await mobileWatch.installCspListener();
  await mobilePage.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await seekTo(mobilePage, 182);
  assert.equal(await mobilePage.locator("#v41-mobile-tabs").isVisible(), true, "手机端须显示三端切换 tab");
  for (const [pane, label] of [["customer", "客户端"], ["staff", "员工端"], ["manager", "案件看板"]]) {
    await mobilePage.locator(`[data-mobile-pane="${pane}"]`).click();
    await mobilePage.waitForTimeout(100);
    const layout = await mobilePage.evaluate((activePane) => {
      const visible = [...document.querySelectorAll(".v41-phone")].filter((el) => getComputedStyle(el).display !== "none");
      const active = document.querySelector(`[data-pane="${activePane}"]`);
      const appEl = document.querySelector(".v41-app");
      const dockEl = document.querySelector(".v41-dock");
      const box = active.getBoundingClientRect().toJSON();
      return {
        visibleCount: visible.length,
        activeId: visible[0]?.dataset.pane,
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
        appSw: appEl?.scrollWidth ?? 0,
        dockRight: dockEl?.getBoundingClientRect().right ?? 0,
        box,
      };
    }, pane);
    assert.equal(layout.visibleCount, 1, `手机端 ${label} 仅显示单栏`);
    assert.equal(layout.activeId, pane);
    assert.ok(layout.sw <= layout.iw + 1, `手机端 ${label} 无横向溢出: sw=${layout.sw} iw=${layout.iw}`);
    assert.ok(layout.appSw <= layout.iw + 1, `手机端 ${label} .v41-app 不得横向爆宽: appSw=${layout.appSw} iw=${layout.iw}`);
    assert.ok(layout.dockRight <= layout.iw + 1, `手机端 ${label} 底栏不得右侧裁切: dockRight=${layout.dockRight}`);
    assert.ok(layout.box.width <= 431 && layout.box.left >= -1 && layout.box.right <= 431, `手机端 ${label} 完整落入视口不爆框: ${JSON.stringify(layout.box)}`);
  }
  await mobileWatch.assertClean("mobile-430x844");
  await mobilePage.close();

  // 7. 无音轨静音降级路径 A：api/health 返回 v41AudioAvailable: false（零 MP3 请求、零 404）
  const noAudioPage = await openAuthedPage(browser, { width: 1280, height: 720 });
  const noAudioWatch = attachCollectors(noAudioPage);
  await noAudioWatch.installCspListener();
  let mp3Requests = 0;
  noAudioPage.on("request", (req) => {
    if (req.url().endsWith("/" + V41_AUDIO_FILE)) mp3Requests += 1;
  });
  await noAudioPage.route(origin + healthPath, (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, v41AudioAvailable: false }) }),
  );
  await noAudioPage.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await noAudioPage.waitForFunction(() => document.getElementById("v41-audio-status").textContent.includes("无音轨"));
  assert.equal(mp3Requests, 0, "v41AudioAvailable=false 时不得请求 MP3");
  await noAudioPage.getByRole("button", { name: "开始演播" }).click();
  await noAudioPage.waitForFunction(() => document.getElementById("v41-seek").valueAsNumber > 0.2, { timeout: 5000 });
  await noAudioPage.getByRole("button", { name: "暂停" }).click();
  await noAudioWatch.assertClean("silent-fallback-health-false");
  await noAudioPage.close();

  // 8. 无音轨静音降级路径 B：MP3 返回 404 时优雅降级不阻塞
  const audio404Page = await openAuthedPage(browser, { width: 1280, height: 720 });
  const audio404Watch = attachCollectors(audio404Page, { allowAudio404: true });
  await audio404Watch.installCspListener();
  await audio404Page.route((url) => url.pathname.endsWith("/" + V41_AUDIO_FILE), (route) => route.fulfill({ status: 404 }));
  await audio404Page.goto(pageUrl, { waitUntil: "domcontentloaded" });
  await audio404Page.waitForFunction(() => document.getElementById("v41-audio-status").textContent.includes("无音轨"), { timeout: 5000 });
  await audio404Page.getByRole("button", { name: "开始演播" }).click();
  await audio404Page.waitForFunction(() => document.getElementById("v41-seek").valueAsNumber > 0.2, { timeout: 5000 });
  await audio404Page.getByRole("button", { name: "暂停" }).click();
  await audio404Watch.assertClean("silent-fallback-404");
  await audio404Page.close();

  console.log(`PASS: V4.1 browser acceptance (${V41_CUES.length} cues, 8 chapters, 3 desktop + 1 mobile viewports, dual silent fallback).`);
} finally {
  await browser?.close();
  await app.stop();
}
