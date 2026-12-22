// Stage 3 · 三端镜像 AI 决策透视、管理总控合四为一与 ⌘K 导演控制台 Chrome 核验（全合成数据）
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const app = await fixture({ experience: true, scripts: true, liveStage: true, v5: true });
let browser;
const errors = [];

async function countVisibleDirectorButtons(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("[data-director-trigger], [data-rail-director-btn]")].filter(el => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
    }).length,
  );
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? {} : { channel: "chrome" }) });

  // 1. 三端镜像：AI 决策透视、250ms 秒表、获焦静默重验无白闪、顶栏身份徽标与居中轨零碰撞、⌘K 导演控制台零写入、暗场切换
  const stage = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  stage.on("pageerror", err => errors.push(err.message));
  await stage.route("**/api/auth/me", route => route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify({
      success: true,
      data: { displayName: "合成超管观察员·长名称防碰撞压测", tokenType: "session", mustChangePassword: false },
    }),
  }));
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
  await stage.locator(".claim-live-mirror[data-live-active='true'] > .seat-identity").getByText(/合成超管观察员/).waitFor();

  // 激活态 1024×768 / 1280×800 / 1440×900 顶栏 .seat-identity 与居中 .ultimate-rail 像素零碰撞实测
  for (const vp of [
    { width: 1024, height: 768 },
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
  ]) {
    await stage.setViewportSize(vp);
    const bounds = await stage.evaluate(() => {
      const rect = sel => {
        const node = document.querySelector(sel);
        if (!node) return null;
        const r = node.getBoundingClientRect();
        return { left: Number(r.left.toFixed(1)), right: Number(r.right.toFixed(1)), top: Number(r.top.toFixed(1)), bottom: Number(r.bottom.toFixed(1)), width: Number(r.width.toFixed(1)), height: Number(r.height.toFixed(1)) };
      };
      return {
        identity: rect('.claim-live-mirror[data-live-active="true"] > .seat-identity'),
        rail: rect(".ultimate-rail"),
        toggle: rect(".claim-live-toggle"),
        grid: rect(".claim-live-grid"),
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      };
    });
    assert.ok(bounds.identity && bounds.rail && bounds.toggle && bounds.grid, `缺少顶栏元素: ${JSON.stringify(bounds)}`);
    assert.ok(bounds.identity.width > 0 && bounds.identity.height > 0, `身份徽标尺寸异常: ${JSON.stringify(bounds.identity)}`);
    assert.ok(bounds.identity.right < bounds.rail.left, `${vp.width}×${vp.height} .seat-identity 与 .ultimate-rail 重叠: ${JSON.stringify(bounds)}`);
    assert.ok(bounds.rail.right < bounds.toggle.left, `${vp.width}×${vp.height} .ultimate-rail 与 .claim-live-toggle 重叠: ${JSON.stringify(bounds)}`);
    assert.ok(bounds.identity.bottom <= 30.5 && bounds.rail.bottom <= 30.5 && bounds.grid.top >= 29.5, `${vp.width}×${vp.height} 须保留 30px 顶部呼吸带: ${JSON.stringify(bounds)}`);
    assert.ok(bounds.sw <= bounds.iw + 1, `${vp.width}×${vp.height} 横向溢出: sw=${bounds.sw} iw=${bounds.iw}`);
    console.log(`[stage-topbar] ${vp.width}x${vp.height}: identity=[${bounds.identity.left}..${bounds.identity.right}] rail=[${bounds.rail.left}..${bounds.rail.right}] gap=${(bounds.rail.left - bounds.identity.right).toFixed(1)}px toggle=[${bounds.toggle.left}..${bounds.toggle.right}] gridTop=${bounds.grid.top}`);
  }

  // AI 决策透视与安安秒表可见且零写入按钮
  const insights = stage.locator("[data-ai-insights]");
  await insights.waitFor({ state: "visible" });
  assert.equal(await insights.locator("button").count(), 0, "第三栏镜像必须保持纯只读零按钮");
  assert.ok((await stage.locator("[data-anan-clock]").textContent()).length > 0);

  // 获焦静默重验不应立刻清空网格导致白闪
  await stage.evaluate(() => window.dispatchEvent(new Event("focus")));
  assert.equal(await stage.locator(".claim-live-grid").isVisible(), true);

  // ⌘K 导演控制台：宽屏仅保留顶部轨唯一按钮，点击打开；4999→10000 规则对照、R4/R8/R3 勾选框对齐、0–30h 水印挂起、暗场切换
  assert.equal(await countVisibleDirectorButtons(stage), 1, "三端镜像 1440×900 可见导演台按钮数应严格为 1");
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
  await consoleDialog.locator('[data-director-tab="clock"]').click();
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
  await consoleDialog.locator('[data-director-tab="session"]').click();
  await consoleDialog.locator("[data-director-dark-toggle]").click();
  assert.equal(await stage.evaluate(() => document.documentElement.classList.contains("theme-dark")), true);
  await consoleDialog.getByRole("button", { name: "关闭" }).click();

  assert.ok(stageMethods.length > 0 && stageMethods.every(m => m === "GET"), `镜像只能 GET，实测 ${stageMethods}`);
  // 窄屏下顶轨隐藏，右下角回退导演台按钮恢复可见，总数仍严格为 1
  await stage.setViewportSize({ width: 880, height: 800 });
  await stage.locator(".ultimate-rail").waitFor({ state: "hidden" });
  await stage.locator("[data-director-trigger]").waitFor({ state: "visible" });
  assert.equal(await countVisibleDirectorButtons(stage), 1, "三端镜像 880×800 回退态可见导演台按钮数应严格为 1");
  await stage.close();

  // 1b. v4-show.html：无顶部轨，920×720 与 1440×900 下导演台触发胶囊保持唯一可见且与底栏 #status 不重叠
  for (const vp of [{ width: 1440, height: 900 }, { width: 920, height: 720 }]) {
    const show = await browser.newPage({ viewport: vp });
    await show.goto(app.base + "v4-show.html");
    const trigger = show.locator("[data-director-trigger]");
    await trigger.waitFor({ state: "visible" });
    assert.equal(await show.locator("[data-rail-director-btn]").count(), 0, "v4-show 不应挂载顶轨导演台按钮");
    assert.equal(await countVisibleDirectorButtons(show), 1, `v4-show (${vp.width}x${vp.height}) 可见导演台按钮数应严格为 1`);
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
  const kpiCount = await manager.locator("#measures article").count();
  assert.equal(kpiCount, 6, `管理总控 KPI 应为整齐 6 格等宽，实测 ${kpiCount}`);
  assert.equal(await countVisibleDirectorButtons(manager), 1, "管理总控 1440×900 可见导演台按钮数应严格为 1");
  const selectBgs = await manager.evaluate(() =>
    [...document.querySelectorAll(".script-field select, #improvement-panel select")].map(el => ({
      id: el.id || el.name || el.tagName,
      bg: getComputedStyle(el).backgroundColor,
    })),
  );
  assert.ok(selectBgs.length > 0, "管理总控应存在待检下拉框（.script-field select / #improvement-panel select）");
  assert.ok(
    selectBgs.every(item => item.bg !== "rgb(23, 47, 70)"),
    `管理总控下拉框不应回退旧深蓝底 rgb(23, 47, 70): ${JSON.stringify(selectBgs)}`,
  );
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
