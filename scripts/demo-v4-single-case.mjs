#!/usr/bin/env node
// V4 单案 #01–#26 双轨真实 Chrome 自动点击与双模式静音合屏录屏引擎。
// 支持 --target local（本机离线一键起停无限复位）与 --target remote（复用三席独立持久化 Chrome Profile 直连隔离单案服务）。
// 公开源码不含任何真实账号、域名、内部 Cookie 名或个人绝对路径；私有参数统一读取 $HOME/workspace/claimagent/private/。
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, unlinkSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import readline from "node:readline/promises";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";
import { singleCaseSteps, verifySingleCaseEvidence } from "./audit-v4-single-case-evidence.mjs";
import { HANDOFF_REPLY, PHOTO_QUESTION_RE } from "../web/chat/v4-single-case-steps.js";

const DEFAULT_PRIVATE_DIR = join(homedir(), "workspace", "claimagent", "private");
const DEFAULT_PRIVATE_CONFIG = join(DEFAULT_PRIVATE_DIR, "v4-single-case-remote.json");
const DEFAULT_PROFILES_DIR = join(DEFAULT_PRIVATE_DIR, "chrome-profiles", "v4-single-case");
const DEFAULT_RECORDINGS_ROOT = join(DEFAULT_PRIVATE_DIR, "recordings");

const CHROME_ANTI_OCCLUSION_ARGS = [
  "--disable-backgrounding-occluded-windows",
  "--disable-renderer-backgrounding",
  "--disable-background-timer-throttling",
];

function parseArgs(argv) {
  const opts = {
    target: "local",
    baseUrl: null,
    session: null,
    mode: "both",
    pace: "demo",
    pauseAfter: new Set(),
    outDir: null,
    profilesDir: DEFAULT_PROFILES_DIR,
    privateConfig: DEFAULT_PRIVATE_CONFIG,
    loginSetup: false,
    closeStaleDemoChrome: false,
    headless: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error(`参数 ${arg} 缺少取值`);
      return value;
    };
    if (arg === "--help" || arg === "-h") opts.help = true;
    else if (arg === "--target") opts.target = next();
    else if (arg === "--base-url") opts.baseUrl = next();
    else if (arg === "--session") opts.session = next();
    else if (arg === "--mode") opts.mode = next();
    else if (arg === "--pace") opts.pace = next();
    else if (arg === "--pause-after") {
      for (const item of next().split(",").map(s => s.trim().padStart(2, "0")).filter(Boolean)) {
        opts.pauseAfter.add(item);
      }
    } else if (arg === "--out-dir") opts.outDir = resolve(next());
    else if (arg === "--profiles-dir") opts.profilesDir = resolve(next());
    else if (arg === "--private-config") opts.privateConfig = resolve(next());
    else if (arg === "--login-setup") opts.loginSetup = true;
    else if (arg === "--close-stale-demo-chrome") opts.closeStaleDemoChrome = true;
    else if (arg === "--headless") opts.headless = true;
    else throw new Error(`未知参数：${arg}`);
  }
  assert.ok(["local", "remote"].includes(opts.target), "--target 须为 local 或 remote");
  assert.ok(["desktop-3win", "stage-only", "both"].includes(opts.mode), "--mode 须为 desktop-3win、stage-only 或 both");
  assert.ok(["demo", "fast"].includes(opts.pace), "--pace 须为 demo 或 fast");
  return opts;
}

function printHelp() {
  console.log(`用法：node scripts/demo-v4-single-case.mjs [选项]

选项：
  --target local|remote          运行目标（默认 local：本机离线隔离单案一键起停）
  --base-url <url>               覆盖远程单案 chat 根路径（须以 / 结尾）
  --session <batch>              单案场次标识（local 默认 fixture，remote 默认读私有配置）
  --mode desktop-3win|stage-only|both  录屏成品模式（默认 both，双出静音 MP4）
  --pace demo|fast               节奏（默认 demo：2.5–4 分钟讲解节奏；fast：极速联调）
  --pause-after <08,14,24>       在指定主步骤后停靠等待回车继续（提醒：#13 后 5 分钟内须推进 #14）
  --out-dir <dir>                输出目录（默认 $HOME/workspace/claimagent/private/recordings/<时间戳>）
  --profiles-dir <dir>           remote 三席独立 Chrome Profile 根目录
  --private-config <file>        remote 私有 JSON 配置路径（严禁包含明文密码）
  --login-setup                  remote 专用：打开三席专属 Chrome 引导本人登录并落盘 Cookie
  --close-stale-demo-chrome      清理仅指向专用 Profile 目录的残留 Chrome 进程
  --headless                     无头运行（默认 false，前台展示真实 Google Chrome）
  --help                         显示帮助`);
}

function stampNow() {
  const d = new Date();
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function ensureTrailingSlash(url) {
  return url.endsWith("/") ? url : url + "/";
}

function readPrivateConfig(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`未找到私有远程配置：${filePath}。请按 templates/workbuddy-skills/v4-single-case-demo/references/private-config.example.json 准备（严禁填写密码）。`);
  }
  const config = JSON.parse(readFileSync(filePath, "utf8"));
  assert.ok(typeof config.chatBaseUrl === "string" && /^https?:\/\//.test(config.chatBaseUrl), "私有配置缺少合法 chatBaseUrl");
  assert.ok(typeof config.session === "string" && config.session.trim().length > 0, "私有配置缺少 session");
  return config;
}

function cleanupSingletonLock(profileDir, allowKillStale) {
  mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  const lockPath = join(profileDir, "SingletonLock");
  if (!existsSync(lockPath)) {
    try {
      lstatSync(lockPath);
    } catch {
      return;
    }
  }
  let target = "";
  try {
    target = readlinkSync(lockPath);
  } catch {
    return;
  }
  const pidMatch = /-(\d+)$/.exec(target);
  const pid = pidMatch ? Number(pidMatch[1]) : 0;
  let alive = false;
  if (pid > 0) {
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      alive = false;
    }
  }
  if (alive && allowKillStale) {
    try {
      const cmd = execFileSync("ps", ["-p", String(pid), "-o", "command="], { encoding: "utf8" });
      if (cmd.includes(profileDir)) {
        process.kill(pid, "SIGTERM");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200);
        try {
          process.kill(pid, 0);
          alive = true;
        } catch {
          alive = false;
        }
      }
    } catch {
      alive = false;
    }
  }
  if (alive) {
    throw new Error(`专用 Chrome Profile 正在被进程 ${pid} 占用（${profileDir}）。请先关闭该演示窗口，或传入 --close-stale-demo-chrome。`);
  }
  for (const name of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    const file = join(profileDir, name);
    try {
      unlinkSync(file);
    } catch {
      // ignore missing lock companion
    }
  }
}

async function scrubExperienceCookie(context, cookieName, originUrl) {
  if (!cookieName) return;
  const cookies = await context.cookies([originUrl]);
  const kept = cookies.filter(cookie => cookie.name !== cookieName);
  if (kept.length !== cookies.length) {
    await context.clearCookies();
    if (kept.length) await context.addCookies(kept);
  }
}

const HUD_INIT_SCRIPT = ({ roleTitle, isObserver }) => {
  if (window.__v4DemoHudInstalled) return;
  window.__v4DemoHudInstalled = true;
  const install = () => {
    if (!document.body || document.getElementById("v4-demo-hud")) return;
    const style = document.createElement("style");
    style.textContent = `
      #v4-demo-hud {
        position: fixed; top: 0; left: 0; right: 0; height: 34px;
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 0 12px; color: #f8fafc;
        font: 600 12px/1 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
        letter-spacing: 0.01em; pointer-events: none; z-index: 2147483646;
        background: linear-gradient(135deg, #1e1b4b 0%, #312e81 60%, #1e3a8a 100%);
        border-bottom: 2px solid #fbbf24;
        box-shadow: 0 2px 10px rgb(30 27 75 / 38%);
      }
      #v4-demo-hud .v4-hud-badge {
        display: inline-flex; align-items: center; gap: 6px;
        overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      #v4-demo-hud .v4-hud-step {
        color: #fbbf24; font-variant-numeric: tabular-nums; flex: none;
        padding: 2px 8px; border-radius: 999px; transition: background 0.3s ease, color 0.3s ease;
      }
      #v4-demo-hud .v4-hud-step.v4-hud-step--pulse {
        background: #fbbf24; color: #1e1b4b;
        animation: v4HudStepPulse 0.85s ease-out;
      }
      @keyframes v4HudStepPulse {
        0% { box-shadow: 0 0 0 0 rgb(251 191 36 / 75%); }
        70% { box-shadow: 0 0 0 9px rgb(251 191 36 / 0%); }
        100% { box-shadow: 0 0 0 0 rgb(251 191 36 / 0%); }
      }
      #v4-demo-hud .v4-hud-clock {
        color: #a5b4fc; font-variant-numeric: tabular-nums; flex: none;
      }
      #v4-demo-cursor {
        position: fixed; top: 0; left: 0; width: 22px; height: 22px;
        pointer-events: none; z-index: 2147483647;
        transform: translate3d(-40px, -40px, 0);
        transition: transform 0.38s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .v4-demo-ripple {
        position: fixed; width: 18px; height: 18px; margin: -9px 0 0 -9px;
        border-radius: 999px; border: 2.5px solid #06b6d4;
        background: rgba(6, 182, 212, 0.24);
        pointer-events: none; z-index: 2147483645;
        animation: v4DemoRipple 0.46s ease-out forwards;
      }
      @keyframes v4DemoRipple {
        from { transform: scale(0.4); opacity: 0.95; }
        to { transform: scale(2.8); opacity: 0; }
      }
      body { margin: 0 !important; box-sizing: border-box; }
      body.v4-hud-mobile .claim-role-shell {
        margin-top: 32px !important;
        height: calc(100dvh - 32px) !important;
      }
      body.v4-hud-observer .claim-live-shell {
        padding-top: 32px !important;
        box-sizing: border-box;
      }
    `;
    document.head.append(style);
    document.body.classList.add(isObserver ? "v4-hud-observer" : "v4-hud-mobile");

    const hud = document.createElement("div");
    hud.id = "v4-demo-hud";
    const left = document.createElement("span");
    left.className = "v4-hud-badge";
    const roleEl = document.createElement("span");
    roleEl.textContent = roleTitle;
    const stepEl = document.createElement("span");
    stepEl.className = "v4-hud-step";
    stepEl.id = "v4-hud-step";
    stepEl.textContent = "准备中 · #01 / 26";
    left.append(roleEl, document.createTextNode(" · "), stepEl);
    const clockEl = document.createElement("span");
    clockEl.className = "v4-hud-clock";
    clockEl.id = "v4-hud-clock";
    clockEl.textContent = "00:00";
    hud.append(left, clockEl);
    document.body.append(hud);

    if (!isObserver) {
      const cursor = document.createElement("div");
      cursor.id = "v4-demo-cursor";
      cursor.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M3 2l7.5 18 2.6-6.9L20 10.5 3 2z" fill="#06b6d4" stroke="#0f172a" stroke-width="1.6" stroke-linejoin="round"/></svg>';
      document.body.append(cursor);
    }
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", install, { once: true });
  else install();

  let lastStepText = null;
  window.__v4UpdateHud = (stepText, clockText) => {
    install();
    const s = document.getElementById("v4-hud-step");
    const c = document.getElementById("v4-hud-clock");
    if (s) {
      s.textContent = stepText;
      if (stepText !== lastStepText) {
        lastStepText = stepText;
        s.classList.remove("v4-hud-step--pulse");
        void s.offsetWidth;
        s.classList.add("v4-hud-step--pulse");
      }
    }
    if (c) c.textContent = clockText;
  };
  window.__v4ShowCursor = (x, y, pulse) => {
    install();
    const cursor = document.getElementById("v4-demo-cursor");
    if (cursor) cursor.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
    if (pulse) {
      const ring = document.createElement("div");
      ring.className = "v4-demo-ripple";
      ring.style.left = `${Math.round(x)}px`;
      ring.style.top = `${Math.round(y)}px`;
      document.body.append(ring);
      setTimeout(() => ring.remove(), 500);
    }
  };
};

function formatClock(ms) {
  const sec = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

async function broadcastHud(pages, stepText, wallAt) {
  const clock = wallAt === undefined ? "00:00" : formatClock(performance.now() - wallAt);
  await Promise.all(pages.map(page =>
    page.evaluate(([s, c]) => window.__v4UpdateHud?.(s, c), [stepText, clock]).catch(() => {}),
  ));
}

async function waitMs(ms) {
  if (ms > 0) await new Promise(resolve => setTimeout(resolve, ms));
}

async function moveAndClick(page, locator, pace) {
  await locator.first().waitFor({ state: "visible", timeout: 45_000 });
  await locator.first().scrollIntoViewIfNeeded();
  const box = await locator.first().boundingBox();
  if (box) {
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.evaluate(([px, py]) => window.__v4ShowCursor?.(px, py, false), [x, y]).catch(() => {});
    await waitMs(pace === "demo" ? 410 : 90);
    await page.evaluate(([px, py]) => window.__v4ShowCursor?.(px, py, true), [x, y]).catch(() => {});
    await waitMs(pace === "demo" ? 160 : 40);
  }
  await locator.first().click();
}

async function positionWindow(page, bounds) {
  try {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = await cdp.send("Browser.getWindowForTarget");
    await cdp.send("Browser.setWindowBounds", { windowId, bounds });
  } catch {
    // headless 或不支持 CDP bounds 时安全忽略
  }
}

async function assertObserverHealthy(observer, label) {
  const state = await observer.evaluate(() => ({
    hidden: document.hidden,
    cleared: document.body?.textContent?.includes("已清除展示") ?? false,
  }));
  assert.equal(state.hidden, false, `超管观察窗口在 ${label} 被判定为 hidden，可能触发清屏断流`);
  assert.equal(state.cleared, false, `超管观察窗口在 ${label} 出现「已清除展示」，录制已中止`);
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    proc.stderr.on("data", chunk => { stderr += chunk.toString(); });
    proc.on("error", reject);
    proc.on("close", code => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg 失败（退出码 ${code}）：${stderr.slice(-800)}`));
    });
  });
}

function probeVideo(filePath) {
  const out = execFileSync("ffprobe", [
    "-v", "error", "-select_streams", "v:0",
    "-show_entries", "stream=width,height,r_frame_rate,duration",
    "-of", "json", filePath,
  ], { encoding: "utf8" });
  const parsed = JSON.parse(out);
  const stream = parsed.streams?.[0];
  assert.ok(stream, `无法读取视频流：${filePath}`);
  const audio = execFileSync("ffprobe", [
    "-v", "error", "-select_streams", "a",
    "-show_entries", "stream=index",
    "-of", "csv=p=0", filePath,
  ], { encoding: "utf8" }).trim();
  assert.equal(audio, "", `成片须为静音（无音轨）：${filePath}`);
  return {
    width: stream.width,
    height: stream.height,
    frameRate: stream.r_frame_rate,
    durationSec: Number(stream.duration),
  };
}

async function fetchJson(page, url) {
  const res = await page.request.get(url);
  if (!res.ok()) {
    const text = await res.text().catch(() => "");
    throw new Error(`请求失败 ${res.status()} ${url} ${text.slice(0, 120)}`);
  }
  return res.json();
}

async function probeRemoteRole(context, chatBase, role, session, experienceCookieName) {
  if (role === "observer") {
    await scrubExperienceCookie(context, experienceCookieName, chatBase);
    const res = await context.request.get(chatBase + "api/v4/live-stage/sessions", { maxRedirects: 0 });
    if (res.status() !== 200) return { ok: false, status: res.status() };
    const data = await res.json();
    const matched = Array.isArray(data.sessions) && data.sessions.some(item => (item.id ?? item.session) === session);
    return matched ? { ok: true, status: 200, data } : { ok: false, status: 403, reason: `未在超管会话列表中找到 ${session}` };
  }
  const res = await context.request.get(chatBase + "api/v3/rooms", { maxRedirects: 0 });
  if (res.status() !== 200) return { ok: false, status: res.status() };
  const data = await res.json();
  const expected = role === "staff" ? "adjuster" : "customer";
  if (data.singleCase?.role !== expected) {
    return { ok: false, status: 403, reason: `当前账号角色为 ${data.singleCase?.role ?? "未分配"}，期望 ${expected}` };
  }
  return { ok: true, status: 200, data };
}

async function ensureRemoteLogin({ chatBase, session, profilesDir, experienceCookieName, forceSetup, allowKillStale, resetHint }) {
  const roles = [
    { key: "customer", title: "客户席", path: "v3.html" },
    { key: "staff", title: "理赔管家席", path: "v3.html" },
    { key: "observer", title: "项目超管席", path: `v4-live-stage.html?session=${encodeURIComponent(session)}&pack=02` },
  ];
  for (const r of roles) {
    const dir = join(profilesDir, r.key);
    cleanupSingletonLock(dir, allowKillStale);
    const ctx = await chromium.launchPersistentContext(dir, {
      channel: "chrome",
      headless: false,
      args: CHROME_ANTI_OCCLUSION_ARGS,
      viewport: r.key === "observer" ? { width: 1280, height: 800 } : { width: 460, height: 860 },
    });
    try {
      let check = await probeRemoteRole(ctx, chatBase, r.key, session, experienceCookieName);
      if (forceSetup || !check.ok) {
        if (!process.stdin.isTTY && !forceSetup) {
          throw new Error(`远程预检失败（${r.title}）：HTTP ${check.status} ${check.reason ?? ""}。请先运行 --target remote --login-setup 由本人登录。`);
        }
        const page = ctx.pages()[0] ?? await ctx.newPage();
        await page.goto(chatBase + r.path, { waitUntil: "domcontentloaded" });
        await page.bringToFront();
        console.log(`请在已弹出的 Chrome 窗口由本人登录【${r.title}】（脚本不读取、不保存密码，最多等待 180 秒）…`);
        const deadline = Date.now() + 180_000;
        while (Date.now() < deadline) {
          await waitMs(1500);
          check = await probeRemoteRole(ctx, chatBase, r.key, session, experienceCookieName);
          if (check.ok) break;
        }
        if (!check.ok) {
          throw new Error(`【${r.title}】登录态核验超时：HTTP ${check.status} ${check.reason ?? ""}`);
        }
        console.log(`✓ 【${r.title}】登录态与授权核验通过。`);
      }
      if (!forceSetup && (r.key === "customer" || r.key === "staff") && check.data?.singleCase?.awaitingReport === false) {
        throw new Error(`远程单案场次当前不是待报案初态（已有旧案）。请先复位：${resetHint || "运行 VPS 上独立单案 reset.sh --clean"}`);
      }
    } finally {
      await ctx.close();
    }
  }
}

async function openRoleSession({ opts, base, loginOrRole, roleTitle, viewport, videoDir, isObserver, experienceCookieName, browser }) {
  const recSize = viewport;
  let context;
  let ownsContext = true;
  if (opts.target === "local") {
    context = await browser.newContext({
      viewport,
      recordVideo: { dir: videoDir, size: recSize },
    });
    await context.addCookies([{ name: "demoSeat", value: loginOrRole, url: base }]);
  } else {
    const dir = join(opts.profilesDir, loginOrRole);
    cleanupSingletonLock(dir, opts.closeStaleDemoChrome);
    context = await chromium.launchPersistentContext(dir, {
      channel: "chrome",
      headless: opts.headless,
      args: CHROME_ANTI_OCCLUSION_ARGS,
      viewport,
      recordVideo: { dir: videoDir, size: recSize },
    });
    if (isObserver) await scrubExperienceCookie(context, experienceCookieName, base);
  }
  await context.addInitScript(HUD_INIT_SCRIPT, { roleTitle, isObserver });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(45_000);
  const startedAt = performance.now();
  return { context, page, startedAt, ownsContext };
}

async function findQuestionAndAnswerIds(mirrorMessages, knownIds) {
  const q6 = mirrorMessages.find(message =>
    message?.senderRole === "customer"
    && !knownIds.has(message.id)
    && typeof message.body === "string"
    && PHOTO_QUESTION_RE.test(message.body.trim()),
  );
  if (!q6) return null;
  const q6Idx = mirrorMessages.indexOf(q6);
  const byReply = mirrorMessages.find(message =>
    message?.senderRole === "agent"
    && message?.replyToId === q6.id
    && typeof message.body === "string"
    && message.body.trim() !== HANDOFF_REPLY,
  );
  if (byReply) return { questionId: q6.id, answerId: byReply.id };
  const byOrder = mirrorMessages.slice(q6Idx + 1).find(message =>
    message?.senderRole === "agent"
    && typeof message.body === "string"
    && message.body.trim().length > 0
    && message.body.trim() !== HANDOFF_REPLY,
  );
  return byOrder ? { questionId: q6.id, answerId: byOrder.id } : { questionId: q6.id, answerId: null };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }
  if (opts.pauseAfter.has("13") || opts.pauseAfter.has("14")) {
    console.warn("⚠ 提醒：#13 核准完成后 5 分钟内须推进 #14，否则后台定时推修提案将介入。");
  }

  let privateCfg = null;
  let localApp = null;
  let sharedBrowser = null;
  let base;
  let session;
  let experienceCookieName = null;
  let resetHint = "";

  if (opts.target === "remote") {
    privateCfg = readPrivateConfig(opts.privateConfig);
    base = ensureTrailingSlash(opts.baseUrl || privateCfg.chatBaseUrl);
    session = opts.session || privateCfg.session;
    experienceCookieName = privateCfg.experienceCookieName || null;
    resetHint = privateCfg.resetRemoteCommand || "";
    await ensureRemoteLogin({
      chatBase: base,
      session,
      profilesDir: opts.profilesDir,
      experienceCookieName,
      forceSetup: opts.loginSetup,
      allowKillStale: opts.closeStaleDemoChrome,
      resetHint,
    });
    if (opts.loginSetup) {
      console.log("三席真实 Chrome 登录态已保存并核验完毕。");
      return;
    }
  } else {
    localApp = await fixture({ liveStage: true, singleCaseRehearsal: true, vision: true });
    base = ensureTrailingSlash(localApp.base);
    session = opts.session || localApp.liveStageSession;
  }

  const outDir = opts.outDir || join(DEFAULT_RECORDINGS_ROOT, `${stampNow()}-${opts.target}-${opts.pace}`);
  const rawVideoDir = join(outDir, ".raw-webm");
  mkdirSync(rawVideoDir, { recursive: true });

  const scopeQuery = new URLSearchParams({ session, pack: "02" });
  const mirrorUrl = base + "api/v4/live-stage/snapshot?" + scopeQuery;
  const mount = new URL(base).pathname;

  let customerSession;
  let staffSession;
  let observerSession;

  const targetDemoMs = 185_000;
  const remainingBackendWaitMs = {
    "01": 61_000, "02": 61_000, "03": 61_000, "04": 61_000, "05": 61_000, "06": 61_000,
    "07": 61_000, "08": 61_000, "09": 61_000, "10": 56_500, "11": 56_500, "12": 52_000,
    "13": 26_000, "14": 26_000, "15": 26_000, "16": 26_000, "17": 26_000, "18": 26_000,
    "19": 26_000, "20": 26_000, "21": 26_000, "22": 21_500, "23": 21_500, "24": 0,
    "25": 0, "26": 0,
  };
  let remainingSteps = 33;
  let wallAt;
  const rl = opts.pauseAfter.size > 0 && process.stdin.isTTY
    ? readline.createInterface({ input: process.stdin, output: process.stdout })
    : null;

  const paceSleep = async (stepNum, highlight = false) => {
    if (opts.pace === "fast") {
      await waitMs(highlight ? 300 : 120);
      return;
    }
    const baseMs = highlight ? 4000 : 2300;
    let ms = baseMs;
    if (wallAt !== undefined && remainingSteps > 0) {
      const elapsed = performance.now() - wallAt;
      const tail = remainingBackendWaitMs[stepNum] ?? 0;
      const budgetLeft = targetDemoMs - elapsed - tail;
      const ratio = budgetLeft / Math.max(1, remainingSteps * 2650);
      ms = Math.round(Math.max(900, Math.min(highlight ? 4400 : 3200, baseMs * Math.min(1.15, Math.max(0.45, ratio)))));
    }
    remainingSteps = Math.max(0, remainingSteps - 1);
    await waitMs(ms);
  };

  const maybePause = async (stepNum) => {
    if (!opts.pauseAfter.has(stepNum)) return;
    if (!rl) {
      console.log(`（非交互终端，已记录停靠标记 #${stepNum}，继续执行）`);
      return;
    }
    const extra = (stepNum === "13" || stepNum === "14")
      ? " [注意：核准后 5 分钟内须推进 #14，否则定时推修介入]" : "";
    await rl.question(`⏸ 已停靠在步骤 #${stepNum}${extra}，按回车继续…`);
  };

  const steps = [];
  const errors = [];
  const mark = async (id, labelOverride) => {
    const stepIndex = steps.length + 1;
    const label = singleCaseSteps[id];
    const num = String(stepIndex).padStart(2, "0");
    steps.push({
      step: stepIndex,
      id,
      label,
      elapsedMs: wallAt === undefined ? 0 : Math.round(performance.now() - wallAt),
    });
    await broadcastHud(allPages, `#${num} / 26 · ${labelOverride || label}`, wallAt);
  };

  let allPages = [];
  let report;
  let knowledgeId;
  let photosEvidence;
  let finalMirror;
  let syncAt;
  let endAt;

  try {
    if (opts.target === "local") {
      sharedBrowser = await chromium.launch({
        headless: opts.headless,
        ...(opts.headless ? {} : { channel: "chrome" }),
        args: CHROME_ANTI_OCCLUSION_ARGS,
      });
    }

    const observerViewport = { width: 1280, height: 720 };
    const phoneViewport = { width: 430, height: 760 };
    customerSession = await openRoleSession({
      opts, base, loginOrRole: opts.target === "local" ? "c02" : "customer",
      roleTitle: "客户席（合成）", viewport: phoneViewport,
      videoDir: join(rawVideoDir, "customer"), isObserver: false, experienceCookieName, browser: sharedBrowser,
    });
    staffSession = await openRoleSession({
      opts, base, loginOrRole: opts.target === "local" ? "a02" : "staff",
      roleTitle: "理赔管家席（安心）", viewport: phoneViewport,
      videoDir: join(rawVideoDir, "staff"), isObserver: false, experienceCookieName, browser: sharedBrowser,
    });
    observerSession = await openRoleSession({
      opts, base, loginOrRole: opts.target === "local" ? localApp.liveStageLogin : "observer",
      roleTitle: "项目超管只读大屏", viewport: observerViewport,
      videoDir: join(rawVideoDir, "observer"), isObserver: true, experienceCookieName, browser: sharedBrowser,
    });

    const customer = customerSession.page;
    const staff = staffSession.page;
    const observer = observerSession.page;
    allPages = [customer, staff, observer];

    for (const page of allPages) {
      page.on("pageerror", error => errors.push(error.message));
    }
    const observerWrites = [];
    observer.on("request", request => {
      if (request.method() !== "GET") observerWrites.push(`${request.method()} ${request.url()}`);
    });

    await Promise.all([
      customer.goto(base + "v3.html", { waitUntil: "domcontentloaded" }),
      staff.goto(base + "v3.html", { waitUntil: "domcontentloaded" }),
      observer.goto(base + "v4-live-stage.html?" + scopeQuery, { waitUntil: "domcontentloaded" }),
    ]);

    if (!opts.headless) {
      const availWidth = await observer.evaluate(() => window.screen.availWidth || 1280);
      if (availWidth >= 2200) {
        await positionWindow(customer, { left: 0, top: 40, width: 430, height: 800 });
        await positionWindow(staff, { left: 445, top: 40, width: 430, height: 800 });
        await positionWindow(observer, { left: 890, top: 40, width: 1280, height: 760 });
      } else {
        // MacBook 内屏自适应：window 宽高不小于 viewport，保证右侧三栏与底栏零裁切、零灰边。
        await positionWindow(observer, { left: 0, top: 25, width: 1280, height: 760 });
        await positionWindow(customer, { left: 0, top: 25, width: 430, height: 800 });
        await positionWindow(staff, { left: 440, top: 25, width: 430, height: 800 });
      }
    }

    syncAt = performance.now();
    await broadcastHud(allPages, "#01 / 26 · 单案待报案就绪", syncAt);

    // 管理席确认同案并进入待报案监听
    await moveAndClick(observer, observer.getByRole("button", { name: "确认同案并展示", exact: true }), opts.pace);
    await observer.getByText("已验权 · 等待客户提交合成报案").first().waitFor();
    await assertObserverHealthy(observer, "开场确认");
    await waitMs(opts.pace === "demo" ? 1800 : 200);

    const clickStep = async (page, substepId, stepLabel) => {
      await broadcastHud(allPages, `#${substepId} / 26 · ${stepLabel}`, wallAt ?? syncAt);
      const btn = page.locator(`[data-single-step="${substepId}"]`).first();
      await moveAndClick(page, btn, opts.pace);
      // moveAndClick 的 scrollIntoViewIfNeeded 会把视图滚到步骤按钮区；点击后主动把消息流再置底，
      // 保证客户席/员工席始终停在最新一条进展气泡（异步到达的消息由前端 render 再次置底）。
      await page.evaluate(() => {
        const stream = document.querySelector("#mobile .stream") || document.querySelector(".stream");
        const toBottom = () => { if (stream && stream.scrollHeight > stream.clientHeight) stream.scrollTop = stream.scrollHeight - stream.clientHeight; };
        toBottom();
        requestAnimationFrame(() => requestAnimationFrame(toBottom));
        setTimeout(toBottom, 350);
      }).catch(() => {});
    };

    // #01 核对现场安全
    await clickStep(customer, "01", "客户核对现场安全与单方案情");
    await mark("safety-check");
    await paceSleep("01");
    await maybePause("01");

    // #02 现场提交合成报案（计时零点）
    const reportRespPromise = customer.waitForResponse(
      response => response.url().endsWith("/single-case/report") && response.request().method() === "POST",
    );
    wallAt = performance.now();
    await clickStep(customer, "02", "客户现场提交合成报案");
    const reportResp = await reportRespPromise;
    assert.equal(reportResp.status(), 201, await reportResp.text());
    report = await reportResp.json();
    await mark("report-submit");

    // #03 管理席核对同案报案回执并展收顶部案号条
    const grid = observer.locator(".claim-live-grid");
    await grid.waitFor({ state: "visible" });
    await assertObserverHealthy(observer, "#03 报案上屏");
    await moveAndClick(observer, observer.locator(".claim-live-toggle"), opts.pace);
    await observer.locator(".claim-live-case").filter({ hasText: report.caseId }).waitFor();
    await paceSleep("03", true);
    await moveAndClick(observer, observer.locator(".claim-live-toggle"), opts.pace);
    assert.equal((await fetchJson(observer, mirrorUrl)).mirror.caseId, report.caseId);
    await mark("report-observe");
    await maybePause("03");

    // #04-1..5 名片二维码展示 + 添加 + 建群 + 入群 + 管家首次有效回应
    await clickStep(staff, "04-1", "管家提供合成企微名片");
    await waitMs(opts.pace === "demo" ? 900 : 150);
    await moveAndClick(customer, customer.getByRole("button", { name: "查看企微名片和二维码", exact: true }), opts.pace);
    await customer.getByText("演示名片 · 安心@华安保险").first().waitFor();
    await waitMs(opts.pace === "demo" ? 1500 : 250);
    await moveAndClick(customer, customer.getByRole("button", { name: "关闭", exact: true }), opts.pace);
    await clickStep(customer, "04-2", "客户确认已添加理赔管家");
    await clickStep(staff, "04-3", "管家建群并邀请客户与安安 Agent");
    await clickStep(customer, "04-4", "客户接受邀请并入群");
    await clickStep(staff, "04-5", "管家发送自我介绍与查勘说明");
    await customer.getByText("我是本案的理赔管家安心").first().waitFor();
    await mark("group-join");
    await paceSleep("04");
    await maybePause("04");

    // #05 选择线上自助查勘
    await clickStep(customer, "05", "客户确认线上自助查勘");
    await mark("survey-select");
    await paceSleep("05");

    // #06 客户问「照片怎么拍？」并等安安非降级有据答复（兼容本地与线上知识库）
    const beforeQ6 = await fetchJson(observer, mirrorUrl);
    const knownBeforeQ6 = new Set((beforeQ6.mirror?.customerPane?.messages ?? []).map(m => m.id));
    await clickStep(customer, "06", "客户向安安提问拍照要求");
    const deadlineQ6 = Date.now() + 35_000;
    while (Date.now() < deadlineQ6) {
      const snap = await fetchJson(observer, mirrorUrl);
      const found = await findQuestionAndAnswerIds(snap.mirror?.customerPane?.messages ?? [], knownBeforeQ6);
      if (found?.answerId) {
        knowledgeId = found.answerId;
        break;
      }
      await waitMs(400);
    }
    assert.ok(knowledgeId, "未收到针对「照片怎么拍？」的安安非降级答复消息");
    await mark("knowledge-answer");
    await paceSleep("06", true);
    await maybePause("06");

    // #07 提交全景与反光近照
    const photoRespPromise = customer.waitForResponse(
      r => r.url().endsWith("/actions") && r.request().method() === "POST" && r.request().postDataJSON()?.action === "photo",
    );
    await clickStep(customer, "07", "客户提交合成全景与反光近照");
    const firstPhotoState = await (await photoRespPromise).json();
    await mark("photos-submit");
    await paceSleep("07");

    // #08 视觉模型发现反光
    await customer.getByText("受损近照有反光，请只补拍一张清晰近照。").first().waitFor();
    await mark("vision-precheck");
    await paceSleep("08", true);
    await maybePause("08");

    // #09 补拍清晰近照
    const rephotoRespPromise = customer.waitForResponse(
      r => r.url().endsWith("/actions") && r.request().method() === "POST" && r.request().postDataJSON()?.action === "rephoto",
    );
    await clickStep(customer, "09", "客户只补拍清晰近照（原全景保留）");
    const rephotoState = await (await rephotoRespPromise).json();
    photosEvidence = {
      panorama: firstPhotoState.intakeMaterials.panorama.mediaId,
      glare: firstPhotoState.intakeMaterials.closeup.mediaId,
      rephoto: rephotoState.intakeMaterials.closeup.mediaId,
    };
    await mark("photo-retake");
    await paceSleep("09");

    // #10 后台模拟核验两张影像
    await clickStep(customer, "11-1", "等待查勘核验后提交合成驾驶证");
    await mark("photos-confirm");
    await paceSleep("10");

    // #11-2..5 核验驾驶证 → 询问剩余材料 → 补行驶证 → 核验行驶证（四项签收）
    await clickStep(staff, "11-2", "管家按编号核验合成驾驶证");
    await clickStep(customer, "11-3", "客户提问还需补什么材料");
    await customer.getByText("目前只需补交合成行驶证").first().waitFor();
    await paceSleep("11");
    await clickStep(customer, "11-4", "客户只补提交合成行驶证");
    await clickStep(staff, "11-5", "管家核验行驶证并完成四项签收");
    await mark("documents-intake");
    await paceSleep("11", true);
    await maybePause("11");

    // #12 申请初版方案修换复核
    await clickStep(customer, "12", "客户申请初版修换复核");
    await mark("repair-review-request");
    await paceSleep("12");

    // #13 后台模拟复核与线上核损核准（约 24s）
    await customer.getByText("线上核准已完成，可以选择维修机构").first().waitFor({ timeout: 50_000 });
    await mark("repair-approve");
    await assertObserverHealthy(observer, "#13 核准完成");
    await maybePause("13");

    // #14 主动发起合作网点推荐提案（须核准 5 分钟内推进）
    await clickStep(staff, "14", "管家主动发起合作网点推荐提案");
    await mark("referral-request");
    await paceSleep("14");
    await maybePause("14");

    // #15 审核并一键发送合作网点推荐
    await clickStep(staff, "15", "管家审核并发送合作网点推荐");
    await customer.getByText("完全可以自主选择任意维修机构").first().waitFor();
    await mark("referral-send");
    await paceSleep("15", true);
    await maybePause("15");

    // #16-1..2 选店 + 模拟接车确认
    await clickStep(customer, "16-1", "客户选定适配合作网点");
    await clickStep(staff, "16-2", "管家登记模拟电话接车确认");
    await mark("shop-select");
    await paceSleep("16");

    // #17..#21 开修 → 进展 → 完工 → 提凭证 → 核凭证
    await clickStep(customer, "17", "客户确认按已核准方案开修");
    await mark("repair-start");
    await paceSleep("17");
    await clickStep(staff, "18", "管家登记模拟维修进展");
    await mark("repair-progress");
    await paceSleep("18");
    await clickStep(staff, "19", "管家登记模拟完工与交车");
    await mark("repair-complete");
    await paceSleep("19");
    await clickStep(customer, "20", "客户提交同案合成维修凭证");
    await mark("repair-proof-submit");
    await paceSleep("20");
    await clickStep(staff, "21", "管家按编号核验维修凭证");
    await mark("repair-proof-verify");
    await paceSleep("21");

    // #22 等待合成理算账单发布
    await customer.getByText("合成赔款账单").first().waitFor();
    await mark("settlement-bill");
    await paceSleep("22", true);
    await maybePause("22");

    // #23-1..5 转人工 → 认领 → 有效回应 → 核对收款 → 客户确认收款
    await clickStep(customer, "23-1", "客户请求理赔管家人工协助");
    await clickStep(staff, "23-2", "管家认领并接手群聊");
    await clickStep(staff, "23-3", "管家发送接手后处理安排");
    await clickStep(staff, "23-4", "管家发送被保险人收款核对说明");
    await clickStep(customer, "23-5", "客户确认合成赔款收款对象");
    await mark("human-takeover-recipient");
    await paceSleep("23");

    // #24 等待独立结算回执签发前先在超管大屏展示「核对前无到账凭证」，随后管家核验登记
    const management = grid.locator('[data-pane="manager"]');
    await moveAndClick(observer, management.getByRole("button", { name: "查看完整证据", exact: true }), opts.pace);
    const fullEvidence = management.getByRole("dialog", { name: "查看完整证据" });
    await fullEvidence.waitFor({ state: "visible" });
    assert.equal(await fullEvidence.getByText("匹配的合成到账回执", { exact: true }).count(), 0, "结算待核验时不应显示到账凭证");
    await clickStep(staff, "24", "管家核验并登记合成到账回执");
    await mark("settlement-receipt");
    await paceSleep("24", true);
    await maybePause("24");

    // #25 结案并发起回访
    await clickStep(staff, "25", "管家确认到账结案并发起回访");
    await mark("case-close");
    await paceSleep("25");

    // #26 提交四项五星评价，管理席核对回访与四项同案关键回执
    await clickStep(customer, "26", "客户一键提交四项五星评价");
    await grid.locator('[data-pane="manager"] [data-event="good"]').first().waitFor();
    await mark("feedback-observe");

    finalMirror = await fetchJson(observer, mirrorUrl);
    await assertObserverHealthy(observer, "#26 结案收尾");
    const receiptsCard = fullEvidence.locator("section").filter({
      has: observer.getByRole("heading", { name: "同案关键回执", exact: true }),
    });
    for (const [label, id] of [
      ["合作网点推荐", finalMirror.evidence.singleCase.referral.messageId],
      ["合成维修凭证", finalMirror.evidence.singleCase.repairEvidenceId],
      ["模拟付款流水", finalMirror.evidence.singleCase.payment.payoutId],
      ["匹配的合成到账回执", finalMirror.evidence.singleCase.receipt.receiptId],
    ]) {
      assert.ok(id, `${label}缺少同案编号`);
      await receiptsCard.locator("[data-evidence-id]").filter({ hasText: label }).first().waitFor();
    }
    await broadcastHud(allPages, "✓ 全部 26 步已完成 · 同案四项回执已核验", wallAt);
    await waitMs(opts.pace === "demo" ? 2500 : 400);
    await moveAndClick(observer, fullEvidence.getByRole("button", { name: "关闭", exact: true }), opts.pace);
    await waitMs(opts.pace === "demo" ? 800 : 200);
    assert.deepEqual(observerWrites, [], "项目超管只读席位不得产生非 GET 写请求");
    assert.deepEqual(errors, [], `页面存在未捕获异常：${errors.join("; ")}`);
    endAt = performance.now();

    const evidence = key => finalMirror.evidence.events.find(event => event.key === key);
    const result = {
      caseId: report.caseId,
      reportId: report.reportId,
      elapsedMs: steps.at(-1).elapsedMs,
      steps,
      visibility: opts.target === "remote" ? "remote authorized platform sessions" : "independent synthetic platform sessions",
      entry: "v4-live-stage.html",
      mount,
      limitMs: null,
      evidence: {
        knowledge: knowledgeId,
        photos: photosEvidence,
        vision: evidence("photoCheck"),
        referral: finalMirror.evidence.singleCase.referral,
        takeover: [evidence("human"), evidence("humanClaim"), evidence("humanReply")],
        intake: evidence("intakeConfirmed"),
        notifications: [evidence("approved"), evidence("bill"), evidence("payout"), evidence("receipt")],
        feedback: evidence("good"),
      },
    };
    verifySingleCaseEvidence(result);
    writeFileSync(join(outDir, "v4-single-case-evidence.json"), JSON.stringify(result, null, 2) + "\n");
    if (opts.pauseAfter.size === 0) {
      assert.ok(result.elapsedMs < 300_000, `26 步总耗时超时：${result.elapsedMs}ms`);
    }
  } finally {
    rl?.close();
    const customerVideo = customerSession ? await customerSession.page.video()?.path().catch(() => null) : null;
    const staffVideo = staffSession ? await staffSession.page.video()?.path().catch(() => null) : null;
    const observerVideo = observerSession ? await observerSession.page.video()?.path().catch(() => null) : null;
    const offsets = customerSession && staffSession && observerSession && syncAt !== undefined
      ? {
          c: Math.max(0, (syncAt - customerSession.startedAt) / 1000).toFixed(3),
          s: Math.max(0, (syncAt - staffSession.startedAt) / 1000).toFixed(3),
          o: Math.max(0, (syncAt - observerSession.startedAt) / 1000).toFixed(3),
        }
      : null;
    const durationSec = syncAt !== undefined && endAt !== undefined
      ? ((endAt - syncAt) / 1000).toFixed(3) : null;

    await Promise.all([
      customerSession?.context.close().catch(() => {}),
      staffSession?.context.close().catch(() => {}),
      observerSession?.context.close().catch(() => {}),
    ]);
    await sharedBrowser?.close().catch(() => {});
    await localApp?.stop().catch(() => {});

    if (customerVideo && staffVideo && observerVideo && offsets && durationSec) {
      const outputs = {};
      if (opts.mode === "desktop-3win" || opts.mode === "both") {
        const out3 = join(outDir, "desktop-3win.mp4");
        await runFfmpeg([
          "-y",
          "-i", customerVideo, "-i", staffVideo, "-i", observerVideo,
          "-filter_complex",
          `[0:v]trim=start=${offsets.c},setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=3,trim=duration=${durationSec},setpts=PTS-STARTPTS,scale=396:700:flags=lanczos,pad=404:1080:4:190:color=#0f172a[left];` +
          `[1:v]trim=start=${offsets.s},setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=3,trim=duration=${durationSec},setpts=PTS-STARTPTS,scale=396:700:flags=lanczos,pad=404:1080:4:190:color=#0f172a[mid];` +
          `[2:v]trim=start=${offsets.o},setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=3,trim=duration=${durationSec},setpts=PTS-STARTPTS,scale=1096:616:flags=lanczos,pad=1112:1080:8:232:color=#0f172a[right];` +
          `[left][mid][right]hstack=inputs=3:shortest=1[v]`,
          "-map", "[v]", "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
          out3,
        ]);
        outputs["desktop-3win.mp4"] = probeVideo(out3);
      }
      if (opts.mode === "stage-only" || opts.mode === "both") {
        const outStage = join(outDir, "stage-only.mp4");
        await runFfmpeg([
          "-y",
          "-i", observerVideo,
          "-vf", `trim=start=${offsets.o},setpts=PTS-STARTPTS,fps=30,tpad=stop_mode=clone:stop_duration=3,trim=duration=${durationSec},setpts=PTS-STARTPTS,scale=1440:900:force_original_aspect_ratio=decrease,pad=1440:900:(ow-iw)/2:(oh-ih)/2:color=#0f172a`,
          "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
          outStage,
        ]);
        outputs["stage-only.mp4"] = probeVideo(outStage);
      }
      rmSync(rawVideoDir, { recursive: true, force: true });
      const latestLink = join(DEFAULT_RECORDINGS_ROOT, "latest");
      if (outDir.startsWith(DEFAULT_RECORDINGS_ROOT)) {
        try {
          if (existsSync(latestLink) || lstatSync(latestLink)) unlinkSync(latestLink);
        } catch {
          // ignore absent link
        }
        symlinkSync(outDir, latestLink);
      }
      console.log(JSON.stringify({
        ok: true,
        target: opts.target,
        pace: opts.pace,
        caseId: report.caseId,
        elapsedMs: steps.at(-1).elapsedMs,
        outDir,
        outputs,
      }, null, 2));
    }
  }
}

await main();
