// 默认仅验证合成网页与现场入口边界。V3_NATURAL=1 加跑一轮 480 秒自然播放。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { scenes } from "../web/chat/v3-show-scenes.js";

const url = process.env.V3_SHOW_URL || "http://127.0.0.1:8790/demos/chat/v3-show.html";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => {
  if (request.method() !== "GET" || /\/api\/|\.mp4/i.test(request.url())) errors.push(request.url());
});
const live = new URL("v3.html", url).href;
// 在现场入口边界截停，避免静态演示测试进入真正的工作台。
await page.route(live, route => route.fulfill({ status: 200, body: "<p>已进入现场体验</p>", contentType: "text/html" }));
const scene = () => page.locator("#stage").getAttribute("data-scene");
const seek = t => page.locator("#seek").evaluate((node, time) => {
  node.value = String(time);
  node.dispatchEvent(new Event("input"));
}, t);
const waitStage = async () => {
  await page.goto(url);
  await page.locator("#stage[data-scene='1']").waitFor();
  await page.waitForFunction(() => !document.getElementById("status").textContent.includes("加载"));
  if (process.env.V3_REQUIRE_CAST === "1") {
    assert.equal(await page.locator("#status").textContent(), "四声配音 · 1.5×");
    assert.ok(await page.locator("#cast").evaluate(node => Math.abs(node.duration - 720) < .15));
  }
};

try {
  await waitStage();
  assert.equal(await page.locator("#chapters button").count(), 12);
  assert.equal(await page.locator("video").count(), 0);
  await page.locator("#play").click();
  await page.waitForFunction(() => Number(document.querySelector("#seek").value) > .3);
  await page.locator("#play").click();
  const paused = await page.locator("#seek").inputValue();
  await page.waitForTimeout(350);
  assert.equal(await page.locator("#seek").inputValue(), paused);
  await page.locator("#demo").click();
  await page.waitForFunction(() => Number(document.getElementById("seek").value) > 180.3);
  if (process.env.V3_REQUIRE_CAST === "1") {
    assert.ok(await page.locator("#cast").evaluate(node => node.playbackRate === 1.5 && node.currentTime >= 270 && !node.paused));
  }
  await page.locator("#catalog").click();
  await page.locator("#chapters button").nth(8).click();
  assert.equal(await scene(), "9");
  await page.locator("#reset").click();
  assert.equal(await page.locator("#elapsed").textContent(), "05:25");
  await page.locator("#prev").click();
  assert.equal(await scene(), "8");
  await page.locator("#next").click();
  assert.equal(await scene(), "9");
  await page.locator("#voice").click();
  await page.locator("#keys").click();
  const steps = [0, 35, 85, 130, 180, 210, 250, 290, 325, 360, 405, 445];
  const cues = scenes.flatMap(scene => scene.lines.map(([at, , text]) => [scene.start + at, text]));
  assert.deepEqual(scenes.map(scene => scene.start), steps);
  const stale = await page.evaluate(cues => {
    const stage = document.getElementById("stage");
    const seek = document.getElementById("seek");
    let previous = "";
    const errors = [];
    for (const [at, text] of cues) {
      seek.value = String(at);
      seek.dispatchEvent(new Event("input"));
      if (document.getElementById("line").textContent !== text || stage.innerHTML === previous) errors.push(at);
      previous = stage.innerHTML;
    }
    return errors;
  }, cues);
  assert.deepEqual(stale, [], "逐句核对字幕与画面变化");
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const [i, t] of steps.entries()) {
      await seek(t + .1);
      assert.equal(await scene(), String(i + 1));
      assert.ok(await page.locator("#line").textContent());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await seek(233);
    assert.equal(await page.locator(".invitation").count(), 2);
    await seek(237);
    assert.equal(await page.locator(".invitation").count(), 0);
    assert.equal(await page.locator(".message.a").count(), 1);
    await seek(263);
    await page.getByText("调研 · 合成示例").waitFor();
    await seek(276);
    await page.getByText("缺少清晰近照").waitFor();
    await seek(284);
    await page.waitForFunction(() => [...document.querySelectorAll(".thumbnail img")].filter(img => img.naturalWidth).length === 3);
    await seek(307);
    await page.getByText("¥1,800", { exact: true }).waitFor();
    await seek(347);
    assert.equal(await page.locator(".contact span").textContent(), "顾问接手");
    const aiAtHandoff = await page.locator(".message.a").count();
    await seek(432);
    await page.locator(".work-level--L3").waitFor();
    assert.ok(await page.locator(".desk").evaluate(node => node.scrollHeight <= node.clientHeight + 1),
      "督办责任人不能被裁切");
    assert.ok(await page.locator(".stream").evaluate(node => node.scrollHeight - node.scrollTop - node.clientHeight < 2));
    await seek(471);
    assert.equal(await page.locator(".case-info__status--complete").count(), 7);
    assert.equal(await page.locator(".message.a").count(), aiAtHandoff, "接手后数字客服不再对客发言");
    await seek(474);
    assert.equal(await page.locator(".live-link").getAttribute("href"), "v3.html");
  }
  await seek(479.7);
  await page.locator("#play").click();
  await page.waitForURL(live, { timeout: 8000 });
  assert.deepEqual(errors, []);
  console.log("Chrome 已验证十二段、选段、暂停、回看、接管、三级工单、手机布局及现场入口");
  if (process.env.V3_NATURAL === "1") {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitStage();
    if (process.env.V3_SILENT === "1") await page.locator("#voice").click();
    await page.evaluate(() => {
      const samples = [];
      const lines = [];
      const start = performance.now();
      const node = document.getElementById("stage");
      function sample() {
        samples.push([Number(node.dataset.scene), (performance.now() - start) / 1000, document.getElementById("status").textContent]);
        sessionStorage.setItem("showChecks", JSON.stringify(samples));
      }
      const caption = document.getElementById("line");
      function readLine() {
        lines.push([caption.textContent, (performance.now() - start) / 1000]);
        sessionStorage.setItem("showLines", JSON.stringify(lines));
      }
      sample();
      readLine();
      new MutationObserver(readLine).observe(caption, { childList: true });
      new MutationObserver(sample).observe(node, { attributes: true, attributeFilter: ["data-scene"] });
    });
    const started = Date.now();
    await page.locator("#play").click();
    await page.waitForURL(live, { timeout: 496000 });
    const elapsed = (Date.now() - started) / 1000;
    const samples = await page.evaluate(() => JSON.parse(sessionStorage.getItem("showChecks")));
    const lines = await page.evaluate(() => JSON.parse(sessionStorage.getItem("showLines")));
    console.log("实播时长", elapsed, "秒，切段记录", samples);
    assert.deepEqual(lines.map(([text]) => text), cues.map(([, text]) => text));
    const drift = Math.max(...lines.map(([, time], i) => Math.abs(time - cues[i][0])));
    console.log("实播字幕条数", lines.length, "最大偏差（秒）", drift);
    assert.ok(drift < 2);
    assert.deepEqual(samples.map(sample => sample[0]), steps.map((_, i) => i + 1));
    samples.forEach(([, time], i) => assert.ok(Math.abs(time - steps[i]) < 2));
    if (process.env.V3_REQUIRE_CAST === "1" && process.env.V3_SILENT !== "1") {
      assert.ok(samples.every(([, , status]) => status === "四声配音 · 1.5×"), "出现配音降级");
    }
    assert.ok(Math.abs(elapsed - 480) < 2);
    assert.deepEqual(errors, []);
  }
} finally {
  await browser.close();
}
