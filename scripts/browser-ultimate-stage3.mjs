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
  // 场次 <select> 宽度足以完整容纳 roadshow-20261218 不截断（在确认同案收起工具栏前测量）
  const selectWidth = await stage.evaluate(() => {
    const sel = document.querySelector(".claim-live-toolbar select");
    return sel ? sel.getBoundingClientRect().width : 0;
  });
  assert.ok(selectWidth >= 195, `场次 select 宽度过窄可能截断批次号: ${selectWidth}`);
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

  // ⌘K 导演控制台：桌面宽屏有顶部悬浮轨时只显示 1 个 ⌘K 按钮，点击顶部按钮可打开导演台
  const visibleDirectorBtns = await stage.evaluate(() =>
    [...document.querySelectorAll("[data-director-trigger], [data-rail-director-btn]")]
      .filter(el => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0)
      .length,
  );
  assert.equal(visibleDirectorBtns, 1, `三端镜像宽屏仅应显示 1 个 ⌘K 导演台按钮，实测 ${visibleDirectorBtns}`);
  await stage.locator("[data-rail-director-btn]").click();
  const consoleDialog = stage.locator("dialog.director-console");
  await consoleDialog.waitFor({ state: "visible" });
  const checkAlign = await consoleDialog.evaluate(() =>
    [...document.querySelectorAll(".director-check")].map(label => {
      const input = label.querySelector('input[type="checkbox"]');
      const lb = label.getBoundingClientRect();
      const ib = input.getBoundingClientRect();
      return { inputWidth: ib.width, yDiff: Math.abs((lb.top + lb.bottom) / 2 - (ib.top + ib.bottom) / 2) };
    }),
  );
  assert.equal(checkAlign.length, 3, "导演台应含 3 个规则勾选框（R4/R8/R3）");
  assert.ok(checkAlign.every(c => c.inputWidth <= 24 && c.yDiff <= 8), `勾选框对齐异常: ${JSON.stringify(checkAlign)}`);
  await consoleDialog.locator('[data-rule-amount="5000"]').click();
  assert.ok((await consoleDialog.locator("[data-director-rule-result]").textContent()).includes("D9_SELF_SERVICE"));
  await consoleDialog.locator('[data-rule-amount="5001"]').click();
  assert.ok((await consoleDialog.locator("[data-director-rule-result]").textContent()).includes("D9_FORCED_ONSITE"));
  await consoleDialog.locator('[data-rule-amount="10000"]').click();
  assert.ok((await consoleDialog.locator("[data-director-rule-result]").textContent()).includes("R5_MAJOR_CASE"));
  await consoleDialog.locator('[data-rule-toggle="r3"]').check();
  assert.ok((await consoleDialog.locator("[data-director-rule-result]").textContent()).includes("R3_ACCEPTANCE_SEPARATION"));
  await consoleDialog.locator("[data-director-clock]").fill("24");
  await consoleDialog.locator("[data-director-clock]").dispatchEvent("input");
  const watermark = stage.locator("[data-sim-watermark]");
  await watermark.waitFor({ state: "visible" });
  assert.ok((await watermark.textContent()).includes("[模拟推进 +24h"));
  assert.ok((await watermark.textContent()).includes("L2"));
  await consoleDialog.locator("[data-director-clock]").fill("25");
  await consoleDialog.locator("[data-director-clock]").dispatchEvent("input");
  assert.ok((await watermark.textContent()).includes("[模拟推进 +25h"));
  assert.ok((await watermark.textContent()).includes("L3"));
  await consoleDialog.locator("[data-director-dark-toggle]").click();
  assert.equal(await stage.evaluate(() => document.documentElement.classList.contains("theme-dark")), true);
  await consoleDialog.getByRole("button", { name: "关闭" }).click();

  assert.ok(stageMethods.length > 0 && stageMethods.every(m => m === "GET"), `镜像只能 GET，实测 ${stageMethods}`);
  await stage.close();

  // 1b. v4-show.html：920×720 与 1440×900 下导演台触发胶囊与底栏 #status 不重叠，且直接点击可稳定展开
  for (const vp of [{ width: 1440, height: 900 }, { width: 920, height: 720 }]) {
    const show = await browser.newPage({ viewport: vp });
    await show.goto(app.base + "v4-show.html");
    const trigger = show.locator("[data-director-trigger]");
    await trigger.waitFor({ state: "visible" });
    const overlap = await show.evaluate(() => {
      const t = document.querySelector("[data-director-trigger]").getBoundingClientRect();
      const s = document.querySelector("#status").getBoundingClientRect();
      return !(t.right <= s.left || t.left >= s.right || t.bottom <= s.top || t.top >= s.bottom);
    });
    assert.equal(overlap, false, `v4-show (${vp.width}x${vp.height}) 导演台胶囊不应遮挡底栏状态文字`);
    await trigger.click();
    await show.locator("dialog.director-console").waitFor({ state: "visible" });
    await show.locator("dialog.director-console").getByRole("button", { name: "关闭" }).click();
    await show.close();
  }

  // 2. 管理总控：6 格等宽 KPI、顶栏导航 gap >= 12px、激活 Tab 主色描边、三视图 Tab 切换、统一四维评分、403 停轮询
  const manager = await browser.newPage({
    viewport: { width: 1440, height: 900 },
    extraHTTPHeaders: { "x-claim-platform-mode": "regular" },
  });
  manager.on("pageerror", err => errors.push(err.message));
  await manager.context().addCookies([{ name: "demoSeat", value: "manager", url: app.base }]);
  await manager.goto(app.base + "manager-workspace.html");
  await manager.locator("#measures article").first().waitFor();
  const topnavGap = await manager.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".manager-topnav")).columnGap || getComputedStyle(document.querySelector(".manager-topnav")).gap || "0"));
  assert.ok(topnavGap >= 12, `管理总控顶栏导航 gap 应 >= 12px，实测 ${topnavGap}`);
  const tabBorderColor = await manager.evaluate(() => getComputedStyle(document.querySelector('.manager-tabs button[aria-selected="true"]')).borderTopColor);
  assert.equal(tabBorderColor, "rgb(0, 113, 227)", `激活 Tab 应带主色描边，实测 ${tabBorderColor}`);
  const selectBg = await manager.evaluate(() =>
    [...document.querySelectorAll(".script-field select, #improvement-panel select")]
      .map(el => getComputedStyle(el).backgroundColor),
  );
  assert.ok(selectBg.length > 0 && selectBg.every(bg => bg !== "rgb(23, 47, 70)"), `浅色管理工作台下拉框不应回落深蓝底，实测 ${JSON.stringify(selectBg)}`);
  const managerDirectorBtns = await manager.evaluate(() =>
    [...document.querySelectorAll("[data-director-trigger], [data-rail-director-btn]")]
      .filter(el => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0)
      .length,
  );
  assert.equal(managerDirectorBtns, 1, `管理总控宽屏仅应显示 1 个 ⌘K 导演台按钮，实测 ${managerDirectorBtns}`);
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
