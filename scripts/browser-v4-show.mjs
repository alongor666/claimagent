// 本机合成授权、三个独立会话与真实项目服务。不会调用生产或外部业务系统。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";
import { originalScenes } from "../web/chat/v3-show-scenes.js";
import { productionBonus } from "../web/chat/v3-show-extension.js";
import { v4AudioFile, v4AudioSha256, v4BonusStart, v4CueStarts, v4Duration } from "../web/chat/v4-show-media.js";

const spec = JSON.parse(readFileSync(new URL("../roadshow/v4-chapters-spec.json", import.meta.url), "utf8"));
const demoOverrides = new Map([
  [466, "这里使用合成到账回执。客户核对进度并完成回访，系统留下可复查的演练记录。"],
  [473, "刚才用02组合成案走完补拍、账单异议与人工接手。接下来进项目复盘，拿回执、异常门禁和实测结果逐项对账。"],
]);
const bonusOverrides = new Map([
  [951, "再看制作台。Antigravity 整理复盘稿，Codex 把脚本做成网页分镜、动效和字幕。"],
]);
const processSlides = spec.slides.filter(slide => slide.section_id === "S01");
const recapSlides = spec.slides.filter(slide => slide.section_id === "S02");
const demoScenes = originalScenes.slice(4, 12);
const expectedCues = [
  ...processSlides.flatMap(slide => slide.beats.map(beat => beat.subtitle)),
  ...demoScenes.flatMap(scene => scene.lines.map(([offset, , text]) => demoOverrides.get(scene.start + offset) ?? text)),
  ...recapSlides.flatMap(slide => slide.beats.map(beat => beat.subtitle)),
  ...productionBonus.lines.map(([offset, , text]) => bonusOverrides.get(productionBonus.start + offset) ?? text),
].map((text, index) => ({ index, at: v4CueStarts[index], text }));
const demoCueIndex = demoAt => {
  let cursor = 12;
  for (const scene of demoScenes) {
    for (const [offset] of scene.lines) {
      if (scene.start + offset === demoAt) return cursor;
      cursor++;
    }
  }
  throw new Error("未找到理赔演练字幕位置：" + demoAt);
};

const vision = process.env.V4_VISION_DEMO === "1";
const app = await fixture({ experience: true, vision, liveStage: true });
const liveOnly = process.env.V4_LIVE_ONLY === "1";
const playbackOnly = !liveOnly && process.env.V4_PLAYBACK_ONLY === "1";
let browser;
const path = app.base + "v4-show.html";
const isLive = url => url.pathname.includes("/api/v4/live-stage/");
const isSnapshot = url => url.pathname.endsWith("/api/v4/live-stage/snapshot");
const errors = [];
const viewport = { width: 430, height: 844 };
const result = page => page.locator(".claim-live-grid");
const pane = (page, role) => result(page).locator('[data-pane="' + role + '"]');
const snapshotStatus = page => page.locator(".claim-live-status");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const waitText = (locator, expected) => locator.getByText(expected, { exact: true }).waitFor({ timeout: 8000 });
const headings = ["开发过程", "理赔演练", "项目复盘", "制作彩蛋"];

async function open(who, size) {
  const page = await browser.newPage({
    viewport: size ?? { width: 1440, height: 900 },
    isMobile: Boolean(size),
    hasTouch: Boolean(size),
  });
  page.setDefaultTimeout(12_000);
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(() => {
    const createOscillator = AudioContext.prototype.createOscillator;
    window.keyTaps = 0;
    AudioContext.prototype.createOscillator = function () {
      window.keyTaps++;
      return createOscillator.call(this);
    };
  });
  if (who) await page.context().addCookies([{ name: "demoSeat", value: who, url: app.base }]);
  return page;
}
const move = (page, seconds) => page.locator("#seek").evaluate((node, value) => {
  node.value = String(value);
  node.dispatchEvent(new Event("input"));
}, seconds);
const assetWait = page => page.waitForFunction(() => (
  document.querySelector("#status").textContent === "录制配音 · 1× 原速"
));
const choose = async (page, group = "02") => {
  await page.locator(".claim-live-session").selectOption(app.liveStageSession);
  await page.locator(".claim-live-pack").selectOption(group);
  await button(page, "确认同案并展示").click();
};
const expectCleared = async page => {
  await result(page).waitFor({ state: "hidden" });
  assert.equal(await result(page).locator("[data-message-id],[data-event],img").count(), 0);
};
const proxyHeaders = route => ({ ...route.request().headers(), "x-claim-platform-mode": "regular" });
const withProxy = route => route.continue({ headers: proxyHeaders(route) });

async function enterLive(page) {
  if (liveOnly) {
    await button(page, "进入现场互动").click();
    await page.getByRole("heading", { name: "三端同案实操" }).waitFor();
    return;
  }
  if (await button(page, "暂停").isVisible()) await button(page, "暂停").click();
  await move(page, v4Duration - .6);
  assert.equal(await page.locator("#live-stage").isVisible(), false);
  await button(page, "继续").click();
  await page.getByRole("heading", { name: "三端同案实操" }).waitFor({ timeout: 8000 });
  await waitText(page.locator("#live-stage"), "客户与顾问用各自账号办理同一合成案。项目超管只读观察消息、节点和回执。");
  assert.equal(page.url(), path);
  assert.equal(await page.locator("iframe").count(), 0);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
}

const soundPosition = page => page.locator("#cast").evaluate(audio => audio.currentTime);

async function hostControls(page) {
  const rate = page.locator("#rate");
  const audio = page.locator("#cast");
  const caption = page.locator("#line");
  const expectCue = async (cueIndex, paused) => {
    const target = expectedCues[cueIndex].at;
    assert.equal(await caption.textContent(), expectedCues[cueIndex].text);
    await page.waitForFunction(([at, stopped]) => {
      const cast = document.getElementById("cast");
      return cast.paused === stopped && Math.abs(cast.currentTime - at) < (stopped ? .06 : 1);
    }, [target, paused]);
  };

  assert.equal(await rate.inputValue(), "1");
  await page.locator("#catalog").click();
  await page.locator("#chapters button").nth(3).click();
  await expectCue(9, true);
  await button(page, "倍速").click();
  for (const [value, total] of [["0.8", "12:47"], ["1.5", "06:49"], ["2", "05:07"]]) {
    await rate.selectOption(value);
    assert.equal(await page.locator("#total").textContent(), total);
    assert.equal(await audio.evaluate(node => node.playbackRate), Number(value));
    await expectCue(9, true);
  }
  await rate.selectOption("auto");
  await page.locator("#targetMinutes").fill("8");
  await page.locator("#targetMinutes").press("Tab");
  assert.equal(await page.locator("#total").textContent(), "08:00");
  assert.equal(await page.locator("#actualRate").textContent(), "1.279×");
  await rate.selectOption("1");
  await button(page, "关闭倍速设置").click();

  await button(page, "步进").click();
  assert.equal(await page.locator("#presenterTip").isVisible(), true);
  await button(page, "下一句 ▶").click();
  await expectCue(10, true);
  await button(page, "本段重播").click();
  await expectCue(9, true);
  await button(page, "退出步进").click();
  assert.equal(await page.locator("#presenterTip").isVisible(), false);

  await move(page, expectedCues[10].at + .5);
  await button(page, "本段重播").click();
  await expectCue(9, false);
  await move(page, expectedCues[10].at + .5);
  await button(page, "本段重播").click();
  await expectCue(9, false);

  await button(page, "配音开").click();
  assert.equal(await audio.evaluate(node => node.muted), true);
  assert.match(await page.locator("#status").textContent(), /仅字幕/);
  await page.waitForFunction(at => document.getElementById("cast").currentTime > at + .15, expectedCues[9].at);
  await button(page, "配音关").click();
  assert.equal(await audio.evaluate(node => node.muted), false);
  await page.waitForFunction(at => document.getElementById("cast").currentTime > at + .25, expectedCues[9].at);
  await button(page, "键音开").click();
  assert.equal(await button(page, "键音关").getAttribute("aria-pressed"), "false");
  await button(page, "键音关").click();

  await button(page, "看板").click();
  const saved = await soundPosition(page);
  const savedCaption = await caption.textContent();
  assert.equal(await audio.evaluate(node => node.paused), true);
  await button(page, "近 7 日").click();
  assert.match(await page.locator("#summaryKpis").textContent(), /68 件/);
  await button(page, "本月").click();
  assert.match(await page.locator("#summaryKpis").textContent(), /280 件/);
  await button(page, "关闭看板").click();
  assert.equal(await soundPosition(page), saved);
  assert.equal(await caption.textContent(), savedCaption);
  await button(page, "继续").click();
  await page.waitForFunction(at => document.getElementById("cast").currentTime > at + .2, saved);
  await button(page, "暂停").click();

  await page.locator("#line").click();
  await page.keyboard.press("ArrowRight");
  await expectCue(12, true);
  await page.keyboard.press("ArrowLeft");
  await expectCue(9, true);
  await page.keyboard.press("Space");
  await expectCue(9, false);
  await page.keyboard.press("Space");
  assert.equal(await audio.evaluate(node => node.paused), true);
  await button(page, "全屏").click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  await page.keyboard.press("f");
  await page.waitForFunction(() => !document.fullscreenElement);
  const keyCue = expectedCues[demoCueIndex(188)].at;
  const taps = await page.evaluate(() => window.keyTaps);
  for (const [name, count] of [["键音开", 0], ["键音关", 3]]) {
    await button(page, name).click();
    await move(page, keyCue - .7);
    assert.equal(await page.evaluate(() => window.keyTaps), taps, "手动跳转不补播键音");
    await button(page, "继续").click();
    await page.waitForFunction(at => document.getElementById("cast").currentTime >= at, keyCue);
    await button(page, "暂停").click();
    assert.equal(await page.evaluate(() => window.keyTaps), taps + count);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}

async function resumeLateTrack() {
  const page = await open(undefined, viewport);
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route(url => url.pathname.endsWith("/" + v4AudioFile), async route => {
    await hold;
    await route.continue();
  });
  const lateCue = expectedCues[10];
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await button(page, "配音开").click();
    await move(page, lateCue.at);
    await button(page, "继续").click();
    await page.waitForFunction(at => document.getElementById("seek").valueAsNumber > at + .2, lateCue.at);
  } finally { release(); }
  await page.waitForFunction(() => document.getElementById("cast").readyState >= HTMLMediaElement.HAVE_FUTURE_DATA);
  const loadedAt = await soundPosition(page);
  await page.waitForFunction(at => document.getElementById("seek").valueAsNumber > at + 1, loadedAt);
  const mutedAt = await page.locator("#seek").evaluate(node => node.valueAsNumber);
  await button(page, "配音关").click();
  await page.waitForFunction(() => {
    const audio = document.getElementById("cast");
    return !audio.paused && !audio.seeking && !audio.muted;
  });
  const resumedAt = await soundPosition(page);
  assert.ok(resumedAt >= mutedAt - .05 && resumedAt < mutedAt + .8, "启用配音时不会回跳或跳过当前字幕");
  assert.equal(await page.locator("#line").textContent(), lateCue.text);
  await page.close();
}

async function silentWithoutTrack() {
  const page = await open(undefined, viewport);
  const writes = [];
  page.on("request", request => { if (request.method() !== "GET" || request.url().includes("/api/")) writes.push(request.url()); });
  await page.route(url => url.pathname.endsWith("/" + v4AudioFile), route => route.fulfill({ status: 404 }));
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await waitText(page.locator("#playback"), "录制配音不可用，可关闭配音继续。");
  assert.equal(await button(page, "开始路演").isDisabled(), true);
  await button(page, "配音开").click();
  await button(page, "开始路演").click();
  await page.waitForFunction(() => document.getElementById("seek").valueAsNumber > .2);
  await button(page, "暂停").click();
  assert.deepEqual(writes, []);
  await page.close();
}

async function playback(page) {
  let release;
  const hold = new Promise(resolve => { release = resolve; });
  await page.route(url => url.pathname.endsWith("/" + v4AudioFile), async route => {
    await hold;
    await route.continue();
  });
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    assert.deepEqual(await page.locator("nav button").allTextContents(), headings);
    assert.equal(await page.locator("#chapters button").count(), 17);
    assert.equal(await page.locator("#live-stage").isVisible(), false);
    await button(page, "开始路演").click();
    await page.waitForTimeout(4400);
    assert.equal(await page.locator("#status").textContent(), "正在加载配音…");
    assert.equal(await page.locator("#elapsed").textContent(), "00:00");
  } finally { release(); }
  await assetWait(page);
  await page.waitForFunction(() => document.querySelector("#cast").currentTime > .2);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
  await button(page, "暂停").click();
  await button(page, "选段").click();
  await page.getByRole("button", { name: /查看选讲/ }).click();
  await waitText(page.locator("#optionalDialog"), "选讲 01 · 工具与模型分工");
  await button(page, "关闭选讲资料").click();
  await button(page, "选段").click();
  await page.getByRole("button", { name: /合成原型与演练红线/ }).click();
  assert.equal(await page.locator("#line").textContent(), expectedCues[9].text);
  const photoScene = (await page.locator("#chapters button").allTextContents()).findIndex(text => text.includes(demoScenes[2].title));
  assert.ok(photoScene >= 0);
  await button(page, "选段").click();
  await page.locator("#chapters button").nth(photoScene).click();
  await waitText(page.locator("#stage"), "未接入公司业务系统，案情、资料与回执均为合成。");
  await move(page, expectedCues[demoCueIndex(270)].at + .2);
  await waitText(page.locator("#stage"), "合成全景示意 · 未实际提交");
  await move(page, expectedCues[demoCueIndex(283)].at + 2);
  await waitText(page.locator("#stage"), "后台模拟查勘确认，继续核对维修项目。");
  await button(page, "项目复盘").click();
  assert.equal(await page.locator("#line").textContent(), expectedCues[50].text);
  await button(page, "制作彩蛋").click();
  await page.getByRole("heading", { name: /这场演示是怎么做出来的/ }).waitFor();
  assert.equal(await page.locator("#line").textContent(), expectedCues[62].text);
  assert.equal(await page.locator("#live-stage").isVisible(), false);
  await hostControls(page);
  await enterLive(page);
}

async function act(page, action, note) {
  const control = page.locator('[data-action="' + action + '"]').first();
  const response = page.waitForResponse(reply => reply.url().endsWith("/actions") && reply.ok() &&
    reply.request().postDataJSON()?.action === action);
  await control.click();
  if (note) {
    await page.locator("dialog textarea").fill(note);
    await button(page, "提交").click();
  }
  await response;
  const serverAccepted = performance.now();
  await control.waitFor({ state: "hidden" });
  return serverAccepted;
}

async function pairedPhones(manager) {
  const [customer, advisor] = await Promise.all([open("c02", viewport), open("a02", viewport)]);
  for (const page of [customer, advisor]) await page.goto(app.base + "v3.html");
  const actualRooms = await Promise.all([customer, advisor].map(async page => {
    const response = await page.request.get(app.base + "api/v3/rooms");
    assert.equal(response.status(), 200);
    return (await response.json()).rooms[0];
  }));
  assert.equal(actualRooms[0].caseId, actualRooms[1].caseId);
  assert.equal(actualRooms[0].roomId, actualRooms[1].roomId);
  assert.deepEqual(actualRooms.map(room => [room.role, room.packId]), [["customer", "02"], ["adjuster", "02"]]);

  await act(customer, "contacted");
  await act(advisor, "groupCreated");
  await act(customer, "joined");
  await act(advisor, "firstReply", "我来核对查勘安排。");
  await act(customer, "self");

  for (const page of [customer, advisor]) {
    for (const size of [{ width: 1920, height: 1080 }, { width: 440, height: 956 }, { width: 390, height: 844 }]) {
      await page.setViewportSize(size);
      const layout = await page.locator("#mobile").evaluate(phone => ({
        headerActions: phone.querySelector(".stage-bar").querySelectorAll("button").length,
        shortcutBottom: phone.querySelector(".shortcuts").getBoundingClientRect().bottom,
        composerBottom: phone.querySelector(".composer").getBoundingClientRect().bottom,
        screenBottom: innerHeight,
        pageFits: document.documentElement.scrollWidth === innerWidth,
      }));
      assert.equal(layout.headerActions, 0, "快捷动作已移出节点栏");
      assert.ok(layout.pageFits && layout.shortcutBottom >= layout.composerBottom &&
        layout.shortcutBottom <= layout.screenBottom + 1, JSON.stringify(layout));
    }
    await page.setViewportSize(viewport);
  }

  const exerciseStarted = performance.now();
  // 等一轮查询结束再发动作，覆盖接近完整刷新周期。
  await manager.waitForResponse(response => isSnapshot(new URL(response.url())) && response.ok());
  const accepted = await act(customer, "photo");
  const check = pane(manager, "manager").locator("[data-event=photoCheck]").first();
  await check.waitFor({ timeout: 6000 });
  const elapsed = Math.round(performance.now() - accepted);
  assert.ok(elapsed <= 6000, "真实合成事件在六秒内显示，实际 " + elapsed + " ms");
  await customer.getByText(vision ? /DeepSeek Flash 预检发现受损近照有明显反光/ : /示例预检发现这张车损照片反光/).waitFor();
  if (vision) assert.match(await check.innerText(), /DeepSeek Flash/);
  assert.equal(await customer.locator('[data-action="rephoto"]').count(), 1);
  const openPhotoOrder = async () => {
    await advisor.getByRole("button", { name: /^案件工单/ }).click();
    return advisor.getByRole("dialog", { name: "案件工单" }).locator('[data-order="photos"]');
  };
  await waitText(await openPhotoOrder(), "等待前置动作");
  await button(advisor, "关闭").click();
  const acceptedRetake = await act(customer, "rephoto");
  await pane(manager, "manager").locator("[data-event=rephoto]").first().waitFor({ timeout: 6000 });
  const retakeElapsed = Math.round(performance.now() - acceptedRetake);
  assert.ok(retakeElapsed <= 6000, "补拍回执在六秒内显示，实际 " + retakeElapsed + " ms");
  console.log("补拍回执到管理镜像：" + retakeElapsed + " ms");
  await waitText(await openPhotoOrder(), "已完成");
  await button(advisor, "关闭").click();
  await customer.getByText(/后台模拟.*查勘员已确认材料齐全/).waitFor();
  await button(customer, "转人工").click();
  await act(advisor, "humanClaim");
  const nextStep = "我已接手，下一步核对查勘进度。";
  await act(advisor, "humanReply", nextStep);
  await customer.getByText(nextStep, { exact: true }).waitFor();
  await button(advisor, "约定下次反馈").click();
  await button(advisor, "发送反馈约定").click();
  await customer.getByText("下次反馈约定", { exact: false }).first().waitFor();
  const supervisor = pane(manager, "manager");
  await supervisor.getByText("等待反馈", { exact: false }).first().waitFor({ timeout: 6000 });
  await pane(manager, "customer").getByText(nextStep, { exact: true }).first().waitFor();
  await pane(manager, "desk").getByText(nextStep, { exact: true }).first().waitFor();
  assert.ok(performance.now() - exerciseStarted < 240_000, "两段必演操作未在四分钟内完成");
  const followup = "我已核对本次合成近照，查勘已确认材料齐全，下一步联系定损人员。";
  await advisor.getByRole("button", { name: /^反馈进展/ }).click();
  await advisor.locator("dialog textarea").fill(followup);
  await button(advisor, "发送跟进结果").click();
  await customer.getByText("跟进反馈：" + followup, { exact: true }).waitFor();
  await supervisor.getByText("按约发送", { exact: false }).first().waitFor({ timeout: 6000 });
  await pane(manager, "customer").getByText("跟进反馈：" + followup, { exact: true }).first().waitFor();
  await button(supervisor, "查看完整证据").click();
  const drill = supervisor.locator("[data-event=humanClaim]").first();
  await drill.waitFor();
  assert.match(await drill.innerText(), /\d\d:\d\d:\d\d/);
  await manager.keyboard.press("Escape");
  await Promise.all([customer.close(), advisor.close()]);
  console.log("Chrome 三会话同案补拍、查勘、人工接手和反馈通过。首传预检 " + elapsed + " ms，补拍回执 " + retakeElapsed + " ms");
}

async function auditSilentChapters() {
  for (const [width, height] of [[1920, 1080], [1440, 900], [390, 844], [844, 390]]) {
    const page = await open(undefined, { width, height });
    const requests = [];
    page.on("request", request => {
      if (request.method() !== "GET" || new URL(request.url()).pathname.includes("/api/")) requests.push(request.url());
    });
    await page.route(url => url.pathname.endsWith("/" + v4AudioFile), route => route.fulfill({ status: 404 }));
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await button(page, "配音开").click();
    for (const slide of [...processSlides, ...recapSlides]) {
      await button(page, "选段").click();
      await page.locator("#chapters button").filter({ hasText: slide.visual.headline }).click();
      const deck = page.locator(".v4-deck");
      await deck.getByRole("heading", { name: slide.visual.headline, exact: true }).waitFor();
      assert.ok(await deck.locator(".v4-deck__question").isVisible());
      assert.ok(await deck.locator(".v4-deck__evidence").isVisible());
      assert.equal(await page.locator("#line").textContent(), slide.beats[0].subtitle);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.locator(".v4-optional-btn").click();
    await page.locator("#optionalDialog[open]").waitFor();
    await button(page, "关闭选讲资料").click();
    assert.deepEqual(requests, []);
    await page.close();
    console.log("Chrome 静音逐屏、选讲和零案件请求通过：" + width + "×" + height);
  }
}

async function natural() {
  const page = await open();
  await page.goto(path, { waitUntil: "domcontentloaded" });
  await assetWait(page);
  await page.locator("#line").evaluate(node => {
    const cast = document.getElementById("cast");
    const read = () => ({ text: node.textContent, at: cast.currentTime, rate: cast.playbackRate });
    window.v4PlaybackProof = [read()];
    const watch = new MutationObserver(() => window.v4PlaybackProof.push(read()));
    watch.observe(node, { childList: true });
  });
  await button(page, "开始路演").click();
  await page.getByRole("heading", { name: "三端同案实操" }).waitFor({ timeout: (v4Duration + 45) * 1000 });
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.ended), true);
  assert.equal(page.url(), path);
  const proof = await page.evaluate(() => window.v4PlaybackProof);
  assert.deepEqual(proof.map(cue => cue.text), expectedCues.map(cue => cue.text));
  assert.ok(proof.every(cue => cue.rate === 1));
  const drift = Math.max(...proof.map((cue, i) => Math.abs(cue.at - expectedCues[i].at)));
  assert.ok(drift < 2, "原速字幕最大偏差 " + drift + " 秒");
  await page.close();
  console.log("完整原速实播与彩蛋后同页切换通过。字幕 " + expectedCues.length + " 条，最大偏差 " + drift.toFixed(3) + " 秒。");
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? {} : { channel: "chrome" }) });
  assert.equal(v4CueStarts.length, expectedCues.length);
  assert.equal(v4CueStarts[0], 0);
  assert.ok(v4CueStarts.every((at, i) => i === 0 || at > v4CueStarts[i - 1]));
  assert.ok(v4CueStarts.at(-1) < v4Duration);
  assert.equal(v4BonusStart, v4CueStarts[62]);
  assert.ok(Math.abs(v4Duration - v4BonusStart - 30) < 2);

  if (!liveOnly) {
    const audio = readFileSync(new URL("../web/chat/" + v4AudioFile, import.meta.url));
    assert.equal(createHash("sha256").update(audio).digest("hex"), v4AudioSha256, "音轨与时间轴摘要必须配套");
    await auditSilentChapters();
  }

  if (playbackOnly) {
    const player = await open();
    await playback(player);
    await button(player, "返回路演").click();
    assert.equal(await player.locator("#elapsed").textContent(), "00:00");
    await player.close();
    await silentWithoutTrack();
    await resumeLateTrack();
    console.log("Chrome V4 原速、彩蛋转入同页、退出返回、音轨缺失与迟到场景通过。");
  } else {
    const manager = await open(app.liveStageLogin);
    const outbound = [];
    manager.on("request", request => {
      const url = new URL(request.url());
      if (url.origin !== new URL(app.base).origin) errors.push("发现外部请求");
      if (request.method() !== "GET" || url.pathname.includes("/api/")) outbound.push(request);
    });
    let intercept;
    await manager.route(isLive, route => {
      if (isSnapshot(new URL(route.request().url())) && intercept) return intercept(route);
      return withProxy(route);
    });

    if (liveOnly) {
      await manager.goto(path);
      assert.equal(await manager.locator("#live-stage").isVisible(), false);
      await move(manager, 120);
      await enterLive(manager);
      await button(manager, "返回路演").click();
      assert.equal(await manager.locator("#elapsed").textContent(), "02:00");
      await enterLive(manager);
    } else {
      await playback(manager);
    }
    assert.equal(new URL(await manager.locator("#open-direct-mirror").getAttribute("href")).pathname,
      new URL("v4-live-stage.html", app.base).pathname);
    assert.equal(await manager.locator("iframe").count(), 0);
    assert.equal(await result(manager).isVisible(), false);
    await choose(manager);
    await result(manager).waitFor();
    for (const size of [{ width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
      await manager.setViewportSize(size);
      const [client, staff, observer] = await result(manager).locator("[data-pane]").evaluateAll(columns =>
        columns.map(column => column.getBoundingClientRect().toJSON()));
      for (const panel of [client, staff, observer]) {
        assert.ok(Math.abs(panel.width / panel.height - 78 / 163.4) < .002, "三栏按同一机身比例渲染");
        assert.equal(panel.y, client.y);
        assert.ok(panel.bottom <= size.height + 1, "宽屏完整呈现三栏");
      }
      assert.ok(staff.x - client.right >= 20 && observer.x - staff.right >= 20, "三栏之间有留白");
    }
    await manager.setViewportSize({ width: 1440, height: 900 });
    await pairedPhones(manager);

    let requestSeen;
    let release;
    const pending = new Promise(resolve => { requestSeen = resolve; });
    const hold = new Promise(resolve => { release = resolve; });
    intercept = async route => {
      const response = await route.fetch({ headers: proxyHeaders(route) });
      requestSeen();
      await hold;
      await route.fulfill({ response }).catch(() => {});
    };
    try {
      await pending;
      await button(manager, "返回路演").click();
      await expectCleared(manager);
    } finally { release(); }
    intercept = undefined;
    await enterLive(manager);
    await expectCleared(manager);
    await choose(manager);
    await result(manager).waitFor();

    await manager.evaluate(() => {
      Object.defineProperty(document, "hidden", { configurable: true, value: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expectCleared(manager);
    await manager.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await choose(manager);
    await result(manager).waitFor();
    intercept = route => route.fulfill({ status: 503, json: { error: "合成不可用" } });
    await expectCleared(manager);
    intercept = undefined;
    await choose(manager);
    await result(manager).waitFor();
    app.revokeLiveStage();
    await expectCleared(manager);
    assert.ok(outbound.every(request => request.method() === "GET" && isLive(new URL(request.url()))));
    assert.ok(outbound.some(request => isSnapshot(new URL(request.url()))));

    const unauthorized = await open("c02", viewport);
    await unauthorized.route(isLive, withProxy);
    await unauthorized.goto(path);
    if (!liveOnly) {
      await assetWait(unauthorized);
      const requests = [];
      unauthorized.on("request", request => { if (request.method() !== "GET" || request.url().includes("/api/")) requests.push(request.url()); });
      await hostControls(unauthorized);
      assert.deepEqual(requests, []);
      await silentWithoutTrack();
      await resumeLateTrack();
    }
    assert.equal(await unauthorized.locator("body").evaluate(node => node.scrollWidth > innerWidth), false);
    await enterLive(unauthorized);
    await snapshotStatus(unauthorized).waitFor();
    await unauthorized.waitForFunction(() => /授权|权限|超管/.test(
      document.querySelector(".claim-live-status")?.textContent
    ));
    await expectCleared(unauthorized);
    await Promise.all([manager.close(), unauthorized.close()]);
  }
  if (process.env.V4_NATURAL === "1") await natural();
  assert.deepEqual(errors, []);
  if (!playbackOnly) console.log(liveOnly ? "Chrome V4 现场快捷入口、同案实操、权限及清屏通过。"
    : "Chrome V4 原速、选段、冷启动、同页实操、权限及清屏通过。");
} finally {
  try {
    await browser?.close();
  } finally {
    await app.stop();
  }
}
