// 默认检查交互。V3_NATURAL=1 追加当前版本的完整自然播放。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { scenes } from "../web/chat/v3-show-scenes.js";
import { originalNarration } from "../web/chat/v3-show-extension.js";
import * as compact from "../web/chat/v3-show-timing.js";

const url = process.env.V3_SHOW_URL || "http://127.0.0.1:8790/demos/chat/v3-show.html";
const original = new URL(url).searchParams.get("edition") === "original";
const { duration, toPlaybackTime, trackSpeed } = original
  ? compact.originalPlayback((await import("../web/chat/v3-show-original-timing.js")).originalAnchors)
  : compact;
const { sourceDuration } = compact;
const stamp = seconds => [Math.floor(seconds / 60), Math.floor(seconds % 60)]
  .map(value => String(value).padStart(2, "0")).join(":");
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
page.on("request", request => {
  if (request.method() !== "GET" || /\/api\/|\.mp4/i.test(request.url())) errors.push(request.url());
});
const live = new URL("v3.html", url).href;
const trackLength = duration * trackSpeed;
const castStatus = "录制配音 · " + stamp(duration);
const scene = () => page.locator("#stage").getAttribute("data-scene");
const seek = t => page.locator("#seek").evaluate((node, time) => {
  node.value = String(time);
  node.dispatchEvent(new Event("input"));
}, toPlaybackTime(t));
const waitStage = async () => {
  await page.goto(url);
  await page.locator("#stage[data-scene='1']").waitFor();
  await page.waitForFunction(() => !document.getElementById("status").textContent.includes("加载"));
  if (process.env.V3_REQUIRE_CAST === "1") {
    assert.equal(await page.locator("#status").textContent(), castStatus);
    assert.ok(await page.locator("#cast").evaluate((node, length) => Math.abs(node.duration - length) < .15, trackLength));
  }
};

try {
  await waitStage();
  assert.equal(await page.locator("#total").textContent(), stamp(duration));
  if (original) {
    assert.equal(await page.locator("#rate").inputValue(), "1");
    assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), 1);
  }
  assert.equal(await page.locator("#chapters button").count(), 20);
  assert.equal(await page.locator("video").count(), 0);
  await seek(237);
  await page.locator("#openRate").click();
  for (const rate of [0.8, 1, 1.5, 2]) {
    await page.locator("#rate").selectOption(String(rate));
    assert.equal(await page.locator("#total").textContent(), stamp(trackLength / rate));
    assert.equal(await page.locator(".message.a").count(), 1, "变速保持内容位置");
    assert.equal(await page.locator("#cast").evaluate(audio => audio.playbackRate), rate);
  }
  await page.locator("#rate").selectOption("auto");
  await page.locator("#targetMinutes").fill("12");
  await page.locator("#targetMinutes").press("Tab");
  assert.equal(await page.locator("#total").textContent(), "12:00");
  assert.equal(await page.locator("#actualRate").textContent(), Number((trackLength / 720).toFixed(3)) + "×");
  await page.locator("#targetMinutes").fill("10");
  await page.locator("#targetMinutes").press("Tab");
  assert.equal(await page.locator("#total").textContent(), "10:00");
  if (original) await page.locator("#rate").selectOption("1");
  await page.locator("#closeRate").click();
  await seek(0);
  await page.locator("#play").click();
  await page.waitForFunction(() => Number(document.querySelector("#seek").value) > .3);
  await page.locator("#openRate").click();
  await page.locator("#rate").selectOption("2");
  await page.waitForFunction(() => document.getElementById("cast").playbackRate === 2);
  await page.locator("#rate").selectOption(original ? "1" : "auto");
  await page.locator("#closeRate").click();
  await page.locator("#play").click();
  const paused = await page.locator("#seek").inputValue();
  await page.waitForTimeout(350);
  assert.equal(await page.locator("#seek").inputValue(), paused);
  await page.locator("#demo").click();
  await page.waitForFunction(at => Number(document.getElementById("seek").value) > at + .3, toPlaybackTime(180));
  if (process.env.V3_REQUIRE_CAST === "1") {
    assert.ok(await page.locator("#cast").evaluate((node, [rate, at]) => node.playbackRate === rate
      && node.currentTime >= at * rate && !node.paused, [trackSpeed, toPlaybackTime(180)]));
  }
  await page.locator("#catalog").click();
  await page.locator("#chapters button").nth(8).click();
  assert.equal(await scene(), "9");
  await page.locator("#reset").click();
  assert.ok(Math.abs(Number(await page.locator("#seek").inputValue()) - toPlaybackTime(325)) < .001);
  await page.locator("#prev").click();
  assert.equal(await scene(), "8");
  await page.locator("#next").click();
  assert.equal(await scene(), "9");
  await page.locator("#voice").click();
  await page.locator("#keys").click();
  const steps = [0, 35, 85, 130, 180, 210, 250, 290, 325, 360, 405, 445, 480, 600, 655, 710, 761, 836, 896, 951];
  const cues = scenes.flatMap(scene => scene.lines.map(([at, , text]) => [
    scene.start + at, original ? originalNarration.get(scene.start + at) ?? text : text,
  ]));
  assert.deepEqual(scenes.map(scene => scene.start), steps);
  const stale = await page.evaluate(cues => {
    const stage = document.getElementById("stage");
    const seek = document.getElementById("seek");
    let previous = "";
    const errors = [];
    for (const [at, source, text] of cues) {
      seek.value = String(at);
      seek.dispatchEvent(new Event("input"));
      if (document.getElementById("line").textContent !== text || (source < 600 && stage.innerHTML === previous)) errors.push(source);
      previous = stage.innerHTML;
    }
    return errors;
  }, cues.map(([at, text]) => [toPlaybackTime(at), at, text]));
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
    await page.getByText(/连播将展示合成双端操作。现场实操请打开工作台/).waitFor();
    assert.equal(await page.locator(".live-link").getAttribute("href"), "v3.html");
    assert.equal(await page.locator("#live").evaluate(node => node.href), live);
    assert.equal(await page.locator("#live").getAttribute("target"), "_blank");
    await seek(510);
    assert.equal(await page.locator(".show-steps [aria-current]").textContent(), "问拍照要求");
    await seek(570);
    assert.equal(await page.locator(".show-steps [aria-current]").textContent(), "约定时间并反馈");
    await seek(600);
    assert.equal(await page.locator("#recap").getAttribute("aria-current"), "true");
    await seek(710);
    assert.equal(await page.locator("#stage h1").textContent(), "手机和平板如何调度多台电脑");
    for (const tool of ["Orca", "WorkBuddy", "UUYC", "Tailscale", "iMac", "Air", "HA-Windows", "Mini", "VPS"]) {
      assert.ok((await page.locator("#stage").textContent()).includes(tool));
    }
    await seek(747);
    assert.match(await page.locator("#line").textContent(), /代码版本、测试结果或发布回执/);
    await seek(951);
    assert.match(await page.locator("#stage h1").textContent(), /彩蛋/);
    assert.match(await page.locator("#stage").textContent(), /58 条台词/);
    await page.locator("#stepMode").click();
    assert.match(await page.locator("#tipBody").textContent(), /Antigravity/);
    await page.locator("#stepNext").click();
    assert.match(await page.locator("#line").textContent(), /Cola 给四个角色配音/);
    await page.locator("#stepNext").click();
    assert.match(await page.locator("#line").textContent(), /三张示意照片/);
    await page.locator("#stepNext").click();
    assert.ok(await page.locator("#summaryDialog").isVisible());
    await page.locator('#summaryDialog [data-window="week"]').click();
    assert.match(await page.locator("#summaryKpis").textContent(), /68 件/);
    await page.locator("#closeSummary").click();
    await page.locator("#stepMode").click();
    await seek(350);
    assert.equal(await page.locator(".contact span").textContent(), "顾问接手", "从复盘回跳时重建双屏");
  }
  await seek(sourceDuration - .3);
  await page.locator("#play").click();
  await page.locator("body.show-complete").waitFor({ timeout: 8000 });
  assert.equal(page.url(), url);
  assert.equal(await page.locator("#elapsed").textContent(), stamp(duration));
  assert.equal(await page.locator("#play").textContent(), "重播");
  await page.locator("#play").click();
  await page.waitForFunction(() => document.querySelector("#stage").dataset.scene === "1");
  assert.deepEqual(errors, []);
  console.log("Chrome 已验证二十段、移动协作、倍速、暂停、回看、接管、三级工单、双端切换、彩蛋、重播与手机布局");
  if (process.env.V3_REQUIRE_CAST === "1") {
    const slow = await browser.newPage();
    let releaseTrack;
    const download = new Promise(resolve => { releaseTrack = resolve; });
    await slow.route(original ? "**/v3-show-original.local.mp3" : "**/v3-show-10.local.mp3", async route => {
      await download;
      await route.continue();
    });
    try {
      await slow.goto(url);
      await slow.locator("#play").click();
      // 下载等待超过播放器对媒体卡顿的四秒容限。
      await slow.waitForTimeout(4500);
      assert.equal(await slow.locator("#status").textContent(), "正在加载配音…");
      assert.equal(await slow.locator("#elapsed").textContent(), "00:00");
      releaseTrack();
      await slow.waitForFunction(() => {
        const audio = document.getElementById("cast");
        return !audio.paused && audio.currentTime > .2;
      }, undefined, { timeout: 120_000 });
      assert.equal(await slow.locator("#status").textContent(), castStatus);
      console.log("Chrome 已验证冷启动下载超过四秒仍使用录制配音");
    } finally {
      releaseTrack();
      await slow.close();
    }
  }
  if (process.env.V3_NATURAL === "1") {
    await page.setViewportSize({ width: 1440, height: 900 });
    await waitStage();
    page.on("console", message => {
      if (message.text().startsWith("实播进度")) console.log(message.text());
    });
    if (process.env.V3_SILENT === "1") await page.locator("#voice").click();
    await page.evaluate(() => {
      const samples = [];
      const lines = [];
      const node = document.getElementById("stage");
      const status = document.getElementById("status");
      const statuses = [status.textContent];
      let start;
      function sample() {
        samples.push([Number(node.dataset.scene), start ? (performance.now() - start) / 1000 : 0, status.textContent]);
        console.info("实播进度", document.getElementById("elapsed").textContent,
          node.querySelector("h1")?.textContent, status.textContent);
      }
      const caption = document.getElementById("line");
      function readLine() {
        lines.push([caption.textContent, start ? (performance.now() - start) / 1000 : 0]);
      }
      document.getElementById("play").addEventListener("click", () => { start = performance.now(); }, { once: true });
      sample();
      readLine();
      new MutationObserver(readLine).observe(caption, { childList: true });
      new MutationObserver(sample).observe(node, { attributes: true, attributeFilter: ["data-scene"] });
      new MutationObserver(() => statuses.push(status.textContent)).observe(status, { childList: true });
      window.showChecks = { samples, lines, statuses };
    });
    const started = Date.now();
    await page.locator("#play").click();
    await page.locator("body.show-complete").waitFor({ timeout: (duration + 20) * 1000 });
    const elapsed = (Date.now() - started) / 1000;
    const { samples, lines, statuses } = await page.evaluate(() => window.showChecks);
    console.log("实播时长", elapsed, "秒，切段记录", samples);
    assert.deepEqual(lines.map(([text]) => text), cues.map(([, text]) => text));
    const drift = Math.max(...lines.map(([, time], i) => Math.abs(time - toPlaybackTime(cues[i][0]))));
    console.log("实播字幕条数", lines.length, "最大偏差（秒）", drift);
    assert.ok(drift < 2);
    assert.deepEqual(samples.map(sample => sample[0]), steps.map((_, i) => i + 1));
    samples.forEach(([, time], i) => assert.ok(Math.abs(time - toPlaybackTime(steps[i])) < 2));
    if (process.env.V3_REQUIRE_CAST === "1" && process.env.V3_SILENT !== "1") {
      assert.ok(statuses.every(status => status === castStatus), "出现配音降级");
      assert.ok(await page.locator("#cast").evaluate((node, length) => node.currentTime > length - .2, trackLength), "录制配音未播放到结尾");
    }
    assert.equal(page.url(), url);
    assert.equal(await page.locator("#elapsed").textContent(), stamp(duration));
    assert.ok(Math.abs(elapsed - duration) < 2);
    assert.deepEqual(errors, []);
  }
} finally {
  await browser.close();
}
