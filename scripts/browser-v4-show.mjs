// 本机合成授权、三个独立会话与真实项目服务。不会调用生产或外部业务系统。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";
import { chapters, cues } from "../web/chat/v4-show-timeline.js";
import { v4Anchors, v4AudioFile, v4AudioSha256, v4Duration, v4ScriptSha256, v4SourceDuration } from "../web/chat/v4-show-media.js";

const app = await fixture({ experience: true });
const liveOnly = process.env.V4_LIVE_ONLY === "1";
let browser;
const path = app.base + "v4-show.html";
const isQuality = url => url.pathname.endsWith("/api/v3/quality") && url.search === "?view=manager";
const errors = [];
const viewport = { width: 430, height: 844 };
const result = page => page.locator(".live-result");
const notice = page => page.locator(".live-status");
const button = (page, name) => page.getByRole("button", { name, exact: true });
const waitText = (locator, expected) => locator.getByText(expected, { exact: true }).waitFor({ timeout: 8000 });
const headings = ["开发过程", "理赔演练", "项目复盘", "制作彩蛋"];

async function open(who, size) {
  const page = await browser.newPage({ viewport: size ?? { width: 1440, height: 900 } });
  page.setDefaultTimeout(12_000);
  page.on("pageerror", error => errors.push(error.message));
  if (who) await page.context().addCookies([{ name: "demoSeat", value: who, url: app.base }]);
  return page;
}
const move = (page, seconds) => page.locator("#seek").evaluate((node, value) => {
  node.value = String(value);
  node.dispatchEvent(new Event("input"));
}, seconds);
const point = source => {
  const right = v4Anchors.findIndex(anchor => anchor[0] > source);
  const [from, to] = v4Anchors.slice(right - 1, right + 1);
  return from[1] + (source - from[0]) * (to[1] - from[1]) / (to[0] - from[0]);
};

async function expectCue(page, source) {
  const cue = cues.find(item => item.source === source);
  assert.ok(cue);
  await page.waitForFunction(({ at, text }) => {
    return Math.abs(document.querySelector("#cast").currentTime - at) < .08 &&
      document.querySelector("#line").textContent === text;
  }, { at: point(source), text: cue.text });
}

const assetWait = page => page.waitForFunction(() => (
  document.querySelector("#status").textContent === "录制配音 · 1× 原速"
));
const choose = async (page, group = "02") => {
  assert.equal(await page.locator("#live-group").inputValue(), "");
  await page.locator("#live-group").selectOption(group);
  await button(page, "确认同案并展示").click();
};
const expectCleared = async (page, text) => {
  await waitText(page.locator("#live-stage"), text);
  assert.equal(await result(page).isVisible(), false);
  assert.equal(await result(page).locator("li,time[datetime]").count(), 0);
  assert.equal(await page.locator("#live-group").inputValue(), "");
};
const proxyHeaders = route => ({ ...route.request().headers(), "x-claim-platform-mode": "regular" });
const withProxy = route => route.continue({ headers: proxyHeaders(route) });

async function enterLive(page) {
  if (liveOnly) {
    await button(page, "进入现场互动").click();
    await page.getByRole("heading", { name: "双端现场互动" }).waitFor();
    return;
  }
  if (await button(page, "暂停").isVisible()) await button(page, "暂停").click();
  await move(page, v4Duration - .6);
  assert.equal(await page.locator("#live-stage").isVisible(), false);
  await button(page, "继续").click();
  await page.getByRole("heading", { name: "双端现场互动" }).waitFor({ timeout: 8000 });
  await waitText(page.locator("#live-stage"), "未接入公司业务系统，案情、资料与回执均为合成。影像提交以手机上的上传凭证为准。");
  assert.equal(page.url(), path);
  assert.equal(await page.locator("iframe").count(), 0);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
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
    assert.equal(await page.locator("#chapters button").count(), chapters.length);
    assert.equal(await page.locator("#live-stage").isVisible(), false);
    await button(page, "开始路演").click();
    await page.waitForTimeout(4400);
    assert.equal(await page.locator("#status").textContent(), "正在加载原速配音…");
    assert.equal(await page.locator("#elapsed").textContent(), "00:00");
  } finally { release(); }
  await assetWait(page);
  await page.waitForFunction(() => document.querySelector("#cast").currentTime > .2);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
  await button(page, "暂停").click();
  await button(page, "选段").click();
  await page.getByRole("button", { name: /把取舍写进任务卡/ }).click();
  await expectCue(page, 120);
  await button(page, "主持控制").click();
  await page.locator("#rate").selectOption("1.5");
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1.5);
  await page.locator("#rate").selectOption("1");
  await button(page, "键音开").click();
  await button(page, "配音开").click();
  assert.equal(await page.locator("#cast").evaluate(audio => audio.muted), true);
  await button(page, "步进").click();
  await button(page, "下一句").click();
  await expectCue(page, 150);
  await button(page, "主持控制").click();
  await button(page, "本段重播").click();
  await expectCue(page, 120);
  await button(page, "项目复盘").click();
  await expectCue(page, 480);
  await button(page, "进入现场互动").click();
  await button(page, "返回路演").click();
  await expectCue(page, 480);
  await button(page, "全屏").click();
  await page.waitForFunction(() => Boolean(document.fullscreenElement));
  await button(page, "全屏").click();
  await page.waitForFunction(() => !document.fullscreenElement);
  await button(page, "主持控制").click();
  await button(page, "配音关").click();
  assert.equal(await page.locator("#cast").evaluate(audio => audio.muted), false);
  await button(page, "关闭主持控制").click();
  await button(page, "选段").click();
  await page.getByRole("button", { name: /反光的近照，只补一张/ }).click();
  await waitText(page.locator("#stage"), "未接入公司业务系统，案情、资料与回执均为合成。");
  await move(page, point(270));
  await waitText(page.locator("#stage"), "合成全景示意 · 未实际提交");
  await move(page, point(284));
  await waitText(page.locator("#stage"), "后台模拟查勘确认，继续核对维修项目。");
  await button(page, "选段").click();
  await page.getByRole("button", { name: /到账回执与回访/ }).click();
  await page.getByRole("heading", { name: "到账回执与回访" }).waitFor();
  await button(page, "制作彩蛋").click();
  await page.getByRole("heading", { name: /这场演示是怎么做出来的/ }).waitFor();
  await expectCue(page, 831);
  assert.equal(await page.locator("#live-stage").isVisible(), false);
  console.log("Chrome 主持控制通过，倍速、静音、键音开关、步进、全屏、重播、跳段和看板返回。");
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

  const exerciseStarted = performance.now();
  // 等一轮查询刚结束，再发动作，覆盖接近完整五秒周期的刷新。
  await manager.waitForResponse(response => isQuality(new URL(response.url())) && response.ok());
  const accepted = await act(customer, "photo");
  await manager.locator(".live-customer [data-event=photoCheck]").waitFor({ timeout: 6000 });
  const elapsed = Math.round(performance.now() - accepted);
  assert.ok(elapsed <= 6000, "真实合成事件在六秒内显示，实际 " + elapsed + " ms");
  await customer.getByText(/示例预检发现这张车损照片反光/).waitFor();
  assert.equal(await customer.locator('[data-action="rephoto"]').count(), 1);
  const openPhotoOrder = async () => {
    await advisor.getByRole("button", { name: /^案件工单/ }).click();
    return advisor.getByRole("dialog", { name: "案件工单" }).locator('[data-order="photos"]');
  };
  await waitText(await openPhotoOrder(), "等待前置动作");
  await button(advisor, "关闭").click();
  await act(customer, "rephoto");
  await customer.getByText(/已收到这张补拍近照/).waitFor();
  await manager.locator(".live-customer [data-event=rephoto]").waitFor();
  await waitText(manager.locator(".live-desk [data-event=rephoto]"), "收到合成补拍材料");
  await waitText(await openPhotoOrder(), "已完成");
  await button(advisor, "关闭").click();
  const survey = manager.locator(".live-desk [data-event=photoConfirmed]");
  await waitText(survey, "演练岗位 · 后台模拟");
  await customer.getByText(/后台模拟.*查勘员已确认材料齐全/).waitFor();
  await button(customer, "转人工").click();
  await act(advisor, "humanClaim");
  const nextStep = "我已接手，下一步核对查勘进度。";
  await act(advisor, "humanReply", nextStep);
  await customer.getByText(nextStep, { exact: true }).waitFor();
  await button(advisor, "约定下次反馈").click();
  await button(advisor, "发送反馈约定").click();
  await customer.getByText("下次反馈约定", { exact: false }).first().waitFor();
  await waitText(manager.locator(".live-promises"), "等待反馈");
  await waitText(manager.locator(".live-desk [data-event=humanClaim]"), "认领人工接手");
  await waitText(manager.locator(".live-desk [data-event=humanReply]"), "发送处理安排");
  assert.match(await manager.locator(".live-desk [data-event=humanClaim] time").textContent(), /^\d\d:\d\d:\d\d$/);
  assert.match(await manager.locator(".live-promises li").first().textContent(), /\d\d:\d\d:\d\d 前反馈/);
  assert.ok(performance.now() - exerciseStarted < 240_000, "两段必演操作未在四分钟内完成");
  console.log("Chrome 两段必演：顾问工单从待补拍更新为已完成；客户收到人工回应与约定，经理同案可见。自动走查 " +
    Math.round((performance.now() - exerciseStarted) / 1000) + " 秒。");
  const followup = "我已核对本次合成近照，查勘已确认材料齐全，下一步联系定损人员。";
  await advisor.getByRole("button", { name: /^反馈进展/ }).click();
  await advisor.locator("dialog textarea").fill(followup);
  await button(advisor, "发送跟进结果").click();
  await customer.getByText("跟进反馈：" + followup, { exact: true }).waitFor();
  await manager.getByText(/^按约发送 /).waitFor();
  assert.doesNotMatch(await result(manager).innerText(), /我已接手|我已核对|RM-|fixture/);
  assert.equal(await result(manager).locator("img").count(), 0);
  await Promise.all([customer.close(), advisor.close()]);
  console.log("Chrome 三会话同案补拍、查勘、人工接手和反馈通过。提交至大屏 " + elapsed + " ms");
}

async function silentReview(size) {
  const page = await open("manager", size);
  try {
    await page.goto(path, { waitUntil: "domcontentloaded" });
    await assetWait(page);
    await button(page, "主持控制").click();
    await button(page, "配音开").click();
    await button(page, "关闭主持控制").click();
    const panes = [
      ["开发过程", "一张近照为什么值得改", "反光遮住划痕，待补清晰照片"],
      ["下一段", "补件提示怎么定", "授权顾问 · 接手处理"],
      ["下一段", "把取舍写进任务卡", "边界"],
      ["项目复盘", "补拍回执怎样对账", "等待前置动作 → 已完成"],
      ["下一段", "权限收回之后", "大屏清除案件和选择，迟到响应不复显"],
      ["下一段", "下一轮复验什么", "记录版本、案号、各端结果与投影耗时"],
    ];
    for (const [control, heading, evidence] of panes) {
      await button(page, control).click();
      await page.getByRole("heading", { name: heading, exact: true }).waitFor();
      await waitText(page.locator("#story-stage"), evidence);
      assert.equal(await page.locator("#stage").evaluate(node => node.scrollWidth > node.clientWidth), false);
    }
    await page.locator("main").evaluate(node => { node.scrollTop = 0; });
    assert.equal(await page.locator("#cast").evaluate(audio => audio.muted && audio.paused), true);
    console.log("Chrome 静音逐屏通过 " + size.width + "×" + size.height + "，六屏标题和独立证据可见。");
  } finally { await page.close(); }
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
  await page.getByRole("heading", { name: "双端现场互动" }).waitFor({ timeout: (v4Duration + 45) * 1000 });
  assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
  assert.equal(await page.locator("#cast").evaluate(audio => audio.ended && !audio.muted && audio.volume > 0), true);
  assert.equal(page.url(), path);
  const proof = await page.evaluate(() => window.v4PlaybackProof);
  assert.deepEqual(proof.map(cue => cue.text), cues.map(cue => cue.text));
  assert.ok(proof.every(cue => cue.rate === 1));
  const drift = Math.max(...proof.map((cue, i) => Math.abs(cue.at - point(cues[i].source))));
  assert.ok(drift < 2, "原速字幕最大偏差 " + drift + " 秒");
  await button(page, "返回路演").click();
  await expectCue(page, 831);
  await page.close();
  console.log("完整原速实播与彩蛋后同页切换通过。字幕 " + cues.length + " 条，最大偏差 " + drift.toFixed(3) + " 秒。");
}

try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  assert.deepEqual(v4Anchors[0], [0, 0]);
  assert.deepEqual(v4Anchors.at(-1), [v4SourceDuration, v4Duration]);
  assert.ok(v4Anchors.every(([source, media], i) => i === 0 ||
    (source > v4Anchors[i - 1][0] && media > v4Anchors[i - 1][1])));
  const bonusLength = v4Duration - v4Anchors.find(([source]) => source === v4SourceDuration - 30)[1];
  assert.ok(Math.abs(bonusLength - 30) < 4);

  if (!liveOnly) {
    assert.equal(createHash("sha256").update(JSON.stringify(cues)).digest("hex"), v4ScriptSha256, "口播稿变更后须重新生成音轨和时间轴");
    const audio = readFileSync(new URL("../web/chat/" + v4AudioFile, import.meta.url));
    assert.equal(createHash("sha256").update(audio).digest("hex"), v4AudioSha256, "音轨须与本次生成的时轴配套");
  }

  const manager = await open("manager");
  const outbound = [];
  manager.on("request", request => {
    const url = new URL(request.url());
    if (url.origin !== new URL(app.base).origin) errors.push("发现外部请求");
    if (url.pathname.includes("/api/")) outbound.push(request);
  });

  // 默认转发到真实本机项目，只在特定失配、迟到和失败用例中改变传输响应。
  let intercept;
  await manager.route(isQuality, route => intercept?.(route) ?? withProxy(route));
  if (!liveOnly) {
    await silentReview({ width: 1440, height: 900 });
    await silentReview(viewport);
  }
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
  assert.equal(outbound.length, 0);
  assert.equal(await result(manager).isVisible(), false);

  let frozenSnapshot;
  intercept = async route => {
    if (!frozenSnapshot) {
      const response = await route.fetch({ headers: proxyHeaders(route) });
      frozenSnapshot = await response.json();
    }
    await route.fulfill({ status: 200, json: frozenSnapshot });
  };
  await choose(manager);
  await waitText(result(manager), "合成演练 · 02 组");
  await expectCleared(manager, "实时记录未更新，请重新核对并选择。");
  intercept = undefined;

  await choose(manager);
  await waitText(result(manager), "合成演练 · 02 组");
  await pairedPhones(manager);

  intercept = async route => {
    const response = await route.fetch({ headers: proxyHeaders(route) });
    const payload = await response.json();
    payload.cases.find(row => row.id === "02").events[0].at--;
    await route.fulfill({ response, json: payload });
  };
  await expectCleared(manager, "同案记录无法核对，请核对两部手机后重新选择。");
  intercept = undefined;
  await choose(manager);
  await waitText(result(manager), "合成演练 · 02 组");

  let requested;
  let release;
  const pending = new Promise(resolve => { requested = resolve; });
  const hold = new Promise(resolve => { release = resolve; });
  intercept = async route => {
    const response = await route.fetch({ headers: proxyHeaders(route) });
    requested();
    await hold;
    await route.fulfill({ response }).catch(() => {});
  };
  try {
    await pending;
    await button(manager, "返回路演").click();
    assert.equal(await manager.locator("#live-stage").isVisible(), false);
    assert.equal(await result(manager).locator("li").count(), 0);
  } finally { release(); }
  intercept = undefined;
  await enterLive(manager);
  assert.equal(await result(manager).isVisible(), false);
  await choose(manager);
  await waitText(result(manager), "合成演练 · 02 组");

  await manager.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await expectCleared(manager, "已暂停读取，请重新核对并选择。");
  await manager.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await choose(manager);
  await waitText(result(manager), "合成演练 · 02 组");

  intercept = route => route.fulfill({ status: 503, json: { error: "合成不可用" } });
  await expectCleared(manager, "实时数据暂不可用，请重新核对并选择。");

  let releaseTimeout;
  const stalled = new Promise(resolve => { releaseTimeout = resolve; });
  intercept = async route => {
    await stalled;
    await route.abort().catch(() => {});
  };
  try {
    await choose(manager);
    await expectCleared(manager, "实时读取已中断，请重新核对并选择。");
  } finally { releaseTimeout(); }
  intercept = undefined;
  await choose(manager);
  await waitText(result(manager), "合成演练 · 02 组");

  intercept = async route => {
    const response = await route.fetch({ headers: proxyHeaders(route) });
    const payload = await response.json();
    await route.fulfill({ response, json: { ...payload, cases: payload.cases.filter(row => row.id !== "02") } });
  };
  await expectCleared(manager, "同案记录无法核对，请核对两部手机后重新选择。");
  intercept = undefined;
  await choose(manager);
  await waitText(result(manager), "合成演练 · 02 组");

  app.revokeManager();
  await expectCleared(manager, "当前会话无法查看实时演练，请核对只读授权。");
  assert.ok(outbound.every(request => request.method() === "GET" && isQuality(new URL(request.url()))));

  const unauthorized = await open("c02", viewport);
  await unauthorized.route(isQuality, withProxy);
  await unauthorized.goto(path, { waitUntil: "domcontentloaded" });
  if (!liveOnly) await assetWait(unauthorized);
  assert.equal(await unauthorized.locator("body").evaluate(node => node.scrollWidth > innerWidth), false);
  await enterLive(unauthorized);
  await choose(unauthorized);
  await expectCleared(unauthorized, "当前会话无法查看实时演练，请核对只读授权。");
  await Promise.all([manager.close(), unauthorized.close()]);
  if (process.env.V4_NATURAL === "1") await natural();
  assert.deepEqual(errors, []);
  console.log(liveOnly ? "Chrome V4 现场快捷入口、同案实操、权限及清屏通过。"
    : "Chrome V4 原速、选段、冷启动、同页实操、权限及清屏通过。");
} finally {
  try {
    await browser?.close();
  } finally {
    await app.stop();
  }
}
