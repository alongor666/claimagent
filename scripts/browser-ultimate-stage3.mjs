// Stage 3 · 三端镜像 AI 决策透视、管理总控合四为一与 ⌘K 导演控制台 Chrome 核验（全合成数据）
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const app = await fixture({ experience: true, scripts: true, liveStage: true, v5: true });
let browser;
const errors = [];

try {
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? {} : { channel: "chrome" }) });

  // 1. 三端镜像：AI 决策透视、250ms 秒表、获焦静默重验无白闪、⌘K 导演控制台零写入、暗场切换
  const stage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  stage.on("pageerror", err => errors.push(err.message));
  await stage.context().addCookies([{ name: "demoSeat", value: app.liveStageLogin, url: app.base }]);
  const stageMethods = [];
  stage.on("request", req => {
    if (req.url().includes("/api/v4/live-stage/")) stageMethods.push(req.method());
  });
  await stage.goto(app.base + "v4-live-stage.html?session=fixture&pack=02");
  await stage.waitForFunction(() => !document.querySelector(".claim-live-toolbar button").disabled);
  await stage.getByRole("button", { name: "确认同案并展示" }).click();
  await stage.locator(".claim-live-grid").waitFor();

  // AI 决策透视与安安秒表可见且零写入按钮
  const insights = stage.locator("[data-ai-insights]");
  await insights.waitFor({ state: "visible" });
  assert.equal(await insights.locator("button").count(), 0, "第三栏镜像必须保持纯只读零按钮");
  assert.ok((await stage.locator("[data-anan-clock]").textContent()).length > 0);

  // 获焦静默重验不应立刻清空网格导致白闪
  await stage.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(await stage.locator(".claim-live-grid").isVisible(), true);

  // ⌘K 导演控制台：4999→10000 规则对照、0–30h 水印强制挂起、暗场切换
  await stage.locator("[data-director-trigger]").click();
  const consoleDialog = stage.locator("dialog.director-console");
  await consoleDialog.waitFor({ state: "visible" });
  await consoleDialog.locator('[data-rule-amount="10000"]').click();
  assert.ok((await consoleDialog.locator("[data-director-rule-result]").textContent()).includes("R5_MAJOR_CASE"));
  await consoleDialog.locator("[data-director-clock]").fill("24");
  await consoleDialog.locator("[data-director-clock]").dispatchEvent("input");
  const watermark = stage.locator("[data-sim-watermark]");
  await watermark.waitFor({ state: "visible" });
  assert.ok((await watermark.textContent()).includes("[模拟推进 +24h"));
  assert.ok((await watermark.textContent()).includes("L3"));
  await consoleDialog.locator("[data-director-dark-toggle]").click();
  assert.equal(await stage.evaluate(() => document.documentElement.classList.contains("theme-dark")), true);
  await consoleDialog.getByRole("button", { name: "关闭" }).click();

  assert.ok(stageMethods.length > 0 && stageMethods.every(m => m === "GET"), `镜像只能 GET，实测 ${stageMethods}`);
  await stage.close();

  // 2. 管理总控：6 格等宽 KPI、三视图 Tab 切换、统一四维评分、403 停轮询
  const manager = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: { "x-claim-platform-mode": "regular" },
  });
  manager.on("pageerror", err => errors.push(err.message));
  await manager.context().addCookies([{ name: "demoSeat", value: "manager", url: app.base }]);
  await manager.goto(app.base + "manager-workspace.html");
  await manager.locator("#measures article").first().waitFor();
  const kpiCount = await manager.locator("#measures article").count();
  assert.equal(kpiCount, 6, `管理总控 KPI 应为整齐 6 格等宽，实测 ${kpiCount}`);
  const ratingText = await manager.locator("#ratings").textContent();
  for (const label of ["关怀", "掌控感", "速度", "便捷"]) {
    assert.ok(ratingText.includes(label), `评分应含统一标签 ${label}`);
  }
  await manager.locator('[data-manager-tab="recap"]').click();
  await manager.locator("#recap-tab-panel").waitFor({ state: "visible" });
  await manager.locator('[data-manager-tab="replay"]').click();
  await manager.locator("#replay-tab-panel").waitFor({ state: "visible" });
  await manager.locator('[data-manager-tab="live"]').click();
  await manager.locator("#live").waitFor({ state: "visible" });
  await manager.close();

  // 3. 403 停止管理总控后台轮询
  const blocked = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: { "x-claim-platform-mode": "regular" },
  });
  let hits = 0;
  await blocked.route("**/api/v3/quality?view=manager", async route => {
    hits++;
    await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "无权" }) });
  });
  await blocked.goto(app.base + "manager-workspace.html");
  await blocked.getByText("当前会话无法查看实时管理数据。").waitFor();
  const after = hits;
  await blocked.waitForTimeout(5600);
  assert.equal(hits, after, "403 后不应继续轮询 view=manager");
  await blocked.close();

  assert.deepEqual(errors, []);
  console.log("Stage 3 三端镜像透视、管理总控合四为一与 ⌘K 导演控制台 Chrome 核验通过。");
} finally {
  await browser?.close();
  await app.stop();
}
