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
      data: { displayName: "合成观察员", tokenType: "session", mustChangePassword: false },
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
  // P2-7：未选案空态须展示清晰中文引导卡片，激活三端镜像后隐藏
  await stage.locator("[data-live-empty-guide]").waitFor({ state: "visible" });
  const emptyBox = await stage.locator("[data-live-empty-guide]").boundingBox();
  assert.ok(emptyBox && emptyBox.height >= 120, `空态引导卡片高度异常: ${JSON.stringify(emptyBox)}`);

  await stage.getByRole("button", { name: "确认同案并展示" }).click();
  await stage.locator(".claim-live-grid").waitFor();
  assert.equal(await stage.locator("[data-live-empty-guide]").isVisible(), false, "激活三端同屏后空态引导卡片应隐藏");
  await stage.locator(".claim-live-mirror[data-live-active='true'] > .seat-identity").getByText(/合成观察员/).waitFor();

  // P2-6：激活态 1024×768 / 1280×800 / 1440×900 顶栏 .seat-identity 保姓名不截断且与 .ultimate-rail / .claim-live-toggle 像素零碰撞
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
      const nameEl = document.querySelector('.claim-live-mirror[data-live-active="true"] > .seat-identity > strong');
      const isCodex = document.body.classList.contains("has-codex-shell");
      const topbarH = isCodex ? (parseFloat(getComputedStyle(document.body).getPropertyValue("--ca-shell-topbar-h")) || 36) : 0;
      return {
        isCodex,
        topbarH,
        identity: rect('.claim-live-mirror[data-live-active="true"] > .seat-identity'),
        nameCW: nameEl?.clientWidth ?? 0,
        nameSW: nameEl?.scrollWidth ?? 0,
        rail: rect(".ultimate-rail"),
        toggle: rect(".claim-live-toggle"),
        grid: rect(".claim-live-grid"),
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      };
    });
    assert.ok(bounds.identity && bounds.rail && bounds.toggle && bounds.grid, `缺少顶栏元素: ${JSON.stringify(bounds)}`);
    assert.ok(bounds.identity.width > 0 && bounds.identity.height > 0, `身份徽标尺寸异常: ${JSON.stringify(bounds.identity)}`);
    assert.ok(bounds.nameSW <= bounds.nameCW + 1, `${vp.width}×${vp.height} 登录人姓名不应被截断: nameCW=${bounds.nameCW} nameSW=${bounds.nameSW}`);
    if (bounds.isCodex) {
      assert.ok(bounds.identity.top >= bounds.rail.bottom - 1, `${vp.width}×${vp.height} Codex 顶栏与 .seat-identity 重叠: ${JSON.stringify(bounds)}`);
      assert.ok(bounds.toggle.top >= bounds.rail.bottom - 1, `${vp.width}×${vp.height} Codex 顶栏与 .claim-live-toggle 重叠: ${JSON.stringify(bounds)}`);
      assert.ok(bounds.identity.right < bounds.toggle.left, `${vp.width}×${vp.height} .seat-identity 与 .claim-live-toggle 重叠: ${JSON.stringify(bounds)}`);
      assert.ok(bounds.identity.bottom <= bounds.grid.top + 1 && bounds.toggle.bottom <= bounds.grid.top + 1, `${vp.width}×${vp.height} 控制条压盖三栏: ${JSON.stringify(bounds)}`);
    } else {
      assert.ok(bounds.identity.right < bounds.rail.left, `${vp.width}×${vp.height} .seat-identity 与 .ultimate-rail 重叠: ${JSON.stringify(bounds)}`);
      assert.ok(bounds.rail.right < bounds.toggle.left, `${vp.width}×${vp.height} .ultimate-rail 与 .claim-live-toggle 重叠: ${JSON.stringify(bounds)}`);
      assert.ok(bounds.identity.bottom <= 30.5 && bounds.rail.bottom <= 30.5 && bounds.grid.top >= 29.5, `${vp.width}×${vp.height} 须保留 30px 顶部呼吸带: ${JSON.stringify(bounds)}`);
    }
    assert.ok(bounds.sw <= bounds.iw + 1, `${vp.width}×${vp.height} 横向溢出: sw=${bounds.sw} iw=${bounds.iw}`);
    console.log(`[stage-topbar] ${vp.width}x${vp.height}: codex=${bounds.isCodex} identity=[${bounds.identity.left}..${bounds.identity.right}] name=${bounds.nameCW}/${bounds.nameSW} rail=[${bounds.rail.left}..${bounds.rail.right}] toggle=[${bounds.toggle.left}..${bounds.toggle.right}] gridTop=${bounds.grid.top}`);
  }

  // P2-8：管理栏英文内部码映射清晰中文全称（PROPOSAL_EDITED_AND_SENT / hitl · edited_and_sent）
  const mappedAuditText = await stage.evaluate(`(async () => {
    const { evidenceSummary } = await import("./manager-evidence.js");
    const node = evidenceSummary({
      pack: "02",
      caseId: "SYN-02",
      title: "合成演练",
      stageLabel: "定损已核准",
      asOf: Date.now(),
      evidence: { events: [], promises: [], workOrders: [] },
      insights: {
        proposalStats: { total: 1, pending: 0, approved: 0, editedAndSent: 1, rejected: 0, adoptionRate: 1 },
        auditIntercepts: [{ ruleId: "PROPOSAL_EDITED_AND_SENT", category: "hitl", effect: "edited_and_sent", createdAt: Date.now() }],
      },
    });
    return node.textContent;
  })()`);
  assert.ok(mappedAuditText.includes("协同提案改写并发送"), `PROPOSAL_EDITED_AND_SENT 应映射为中文: ${mappedAuditText}`);
  assert.ok(mappedAuditText.includes("人工确认闭环 · 改写后发送"), `hitl · edited_and_sent 应映射为中文: ${mappedAuditText}`);
  assert.equal(mappedAuditText.includes("PROPOSAL_EDITED_AND_SENT"), false);
  assert.equal(mappedAuditText.includes("edited_and_sent"), false);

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
  // P1-4 回归锁：模拟时钟 >0h 水印与顶栏、激活态身份徽标、场次控制按钮、三栏像素零碰撞且底部不超视口
  const simLayout = await stage.evaluate(() => {
    const rect = sel => {
      const node = document.querySelector(sel);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { left: Number(r.left.toFixed(1)), right: Number(r.right.toFixed(1)), top: Number(r.top.toFixed(1)), bottom: Number(r.bottom.toFixed(1)), height: Number(r.height.toFixed(1)) };
    };
    return {
      isCodex: document.body.classList.contains("has-codex-shell"),
      ih: window.innerHeight,
      rail: rect(".ultimate-rail"),
      watermark: rect("[data-sim-watermark]"),
      identity: rect('.claim-live-mirror[data-live-active="true"] > .seat-identity'),
      toggle: rect(".claim-live-toggle"),
      grid: rect(".claim-live-grid"),
    };
  });
  if (simLayout.isCodex) {
    assert.ok(simLayout.rail && simLayout.watermark && simLayout.identity && simLayout.toggle && simLayout.grid,
      `模拟时钟水印布局元素缺失: ${JSON.stringify(simLayout)}`);
    assert.ok(simLayout.rail.bottom <= simLayout.watermark.top + 1,
      `Codex 顶栏与模拟水印重叠: ${JSON.stringify(simLayout)}`);
    assert.ok(simLayout.watermark.bottom <= simLayout.identity.top + 1,
      `模拟水印压盖 .seat-identity: ${JSON.stringify(simLayout)}`);
    assert.ok(simLayout.watermark.bottom <= simLayout.toggle.top + 1,
      `模拟水印压盖 .claim-live-toggle: ${JSON.stringify(simLayout)}`);
    assert.ok(simLayout.identity.bottom <= simLayout.grid.top + 1 && simLayout.toggle.bottom <= simLayout.grid.top + 1,
      `身份/控制条压盖三栏: ${JSON.stringify(simLayout)}`);
    assert.ok(simLayout.identity.right < simLayout.toggle.left,
      `身份徽标与控制按钮重叠: ${JSON.stringify(simLayout)}`);
    assert.ok(simLayout.grid.bottom <= simLayout.ih + 1,
      `模拟水印推挤三栏超出视口底缘: ${JSON.stringify(simLayout)}`);
    console.log(`[sim-watermark-codex] rail=[0..${simLayout.rail.bottom}] wm=[${simLayout.watermark.top}..${simLayout.watermark.bottom}] id=[${simLayout.identity.top}..${simLayout.identity.bottom}] toggle=[${simLayout.toggle.top}..${simLayout.toggle.bottom}] grid=[${simLayout.grid.top}..${simLayout.grid.bottom}] ih=${simLayout.ih}`);
  }
  await consoleDialog.locator('[data-director-tab="session"]').click();
  await consoleDialog.locator("[data-director-dark-toggle]").click();
  assert.equal(await stage.evaluate(() => document.documentElement.classList.contains("theme-dark")), true);
  await consoleDialog.getByRole("button", { name: "关闭" }).click();

  assert.ok(stageMethods.length > 0 && stageMethods.every(m => m === "GET"), `镜像只能 GET，实测 ${stageMethods}`);
  // 窄屏下可见导演台按钮总数仍严格为 1（旧轨隐藏并回退右下角胶囊；Codex 壳顶栏保持唯一按钮）
  await stage.setViewportSize({ width: 880, height: 800 });
  const stageIsCodex = await stage.evaluate(() => document.body.classList.contains("has-codex-shell"));
  if (!stageIsCodex) {
    await stage.locator(".ultimate-rail").waitFor({ state: "hidden" });
    await stage.locator("[data-director-trigger]").waitFor({ state: "visible" });
  }
  assert.equal(await countVisibleDirectorButtons(stage), 1, "三端镜像 880×800 回退态可见导演台按钮数应严格为 1");
  await stage.close();

  // 1b. v4-show.html：920×720 与 1440×900 下可见导演台触发按钮保持唯一可见且不遮挡底栏 #status
  for (const vp of [{ width: 1440, height: 900 }, { width: 920, height: 720 }]) {
    const show = await browser.newPage({ viewport: vp });
    await show.goto(app.base + "v4-show.html");
    const visibleDirector = show.locator("[data-rail-director-btn]:visible, [data-director-trigger]:visible").first();
    await visibleDirector.waitFor({ state: "visible" });
    assert.equal(await countVisibleDirectorButtons(show), 1, `v4-show (${vp.width}x${vp.height}) 可见导演台按钮数应严格为 1`);
    const overlap = await show.evaluate(() => {
      const btn = [...document.querySelectorAll("[data-director-trigger], [data-rail-director-btn]")].find(el => {
        const s = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return s.display !== "none" && s.visibility !== "hidden" && r.width > 0 && r.height > 0;
      });
      const status = document.querySelector("#status");
      if (!btn || !status) return false;
      const t = btn.getBoundingClientRect();
      const s = status.getBoundingClientRect();
      return !(t.right <= s.left || t.left >= s.right || t.bottom <= s.top || t.top >= s.bottom);
    });
    assert.equal(overlap, false, `v4-show (${vp.width}x${vp.height}) 导演台按钮不应遮挡底栏状态文字`);
    await visibleDirector.click();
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
  const foldAudit = await manager.evaluate(() => {
    const measures = document.getElementById("measures");
    const scriptPanel = document.getElementById("script-panel");
    const rect = measures?.getBoundingClientRect();
    return {
      measuresTop: rect ? Number(rect.top.toFixed(1)) : Infinity,
      measuresBeforeScript: Boolean(
        measures && scriptPanel &&
        (measures.compareDocumentPosition(scriptPanel) & Node.DOCUMENT_POSITION_FOLLOWING),
      ),
    };
  });
  assert.ok(foldAudit.measuresTop < 900, `管理总控 1440×900 首屏 #measures 应位于折叠线以上 (<900px)，实测 ${foldAudit.measuresTop}`);
  assert.equal(foldAudit.measuresBeforeScript, true, "管理总控 #measures DOM 顺序应位于 #script-panel 之前");
  console.log(`[manager-fold] 1440x900: measuresTop=${foldAudit.measuresTop}px measuresBeforeScript=${foldAudit.measuresBeforeScript}`);
  const topnavGap = await manager.evaluate(() => parseFloat(getComputedStyle(document.querySelector(".manager-topnav")).columnGap || getComputedStyle(document.querySelector(".manager-topnav")).gap || "0"));
  assert.ok(topnavGap >= 12, `管理总控顶栏导航 gap 应 >= 12px，实测 ${topnavGap}`);
  const tabBorderColor = await manager.evaluate(() => getComputedStyle(document.querySelector('.manager-tabs button[aria-selected="true"]')).borderTopColor);
  assert.equal(tabBorderColor, "rgb(0, 113, 227)", `激活 Tab 应带主色描边，实测 ${tabBorderColor}`);
  // P1-3 回归锁：manager.css 的 h2 规则严禁击穿 Codex 侧栏标题（「演练工作区」字号须 <= 13px）
  for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }]) {
    await manager.setViewportSize(vp);
    const sidebarH2 = await manager.evaluate(() => {
      const h2 = document.querySelector("#codex-app-sidebar h2");
      if (!h2) return null;
      const cs = getComputedStyle(h2);
      return { text: h2.textContent?.trim(), fontSize: parseFloat(cs.fontSize) };
    });
    assert.ok(sidebarH2 && sidebarH2.fontSize <= 13, `${vp.width}×${vp.height} manager-workspace 侧栏 h2 被击穿: ${JSON.stringify(sidebarH2)}`);
  }
  await manager.setViewportSize({ width: 1440, height: 900 });
  // P1-1 回归锁：manager-workspace 暗场激活 Tab 对比度 >= 7:1
  await manager.evaluate(() => document.documentElement.classList.add("theme-dark"));
  const mgrDarkTab = await manager.evaluate(() => {
    const tab = document.querySelector('.manager-tabs button[aria-selected="true"]');
    const cs = getComputedStyle(tab);
    return { color: cs.color, bg: cs.backgroundColor };
  });
  const parseRgb = s => {
    const m = String(s).match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  };
  const lum = ([r, g, b]) => {
    const lin = v => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  };
  const fgRgb = parseRgb(mgrDarkTab.color);
  const bgRgb = parseRgb(mgrDarkTab.bg);
  assert.ok(fgRgb && bgRgb, `无法解析暗场 Tab 颜色: ${JSON.stringify(mgrDarkTab)}`);
  const mgrRatio = (Math.max(lum(fgRgb), lum(bgRgb)) + 0.05) / (Math.min(lum(fgRgb), lum(bgRgb)) + 0.05);
  assert.ok(mgrRatio >= 7.0, `manager-workspace 暗场激活 Tab 对比度不足: ${mgrRatio.toFixed(2)} (${JSON.stringify(mgrDarkTab)})`);
  await manager.evaluate(() => document.documentElement.classList.remove("theme-dark"));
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
  // P2-5：#manager-shortcuts 在 1440×900 与短屏 1024×640 下不浮盖表单、与内容区零重叠
  for (const vp of [{ width: 1440, height: 900 }, { width: 1024, height: 640 }]) {
    await manager.setViewportSize(vp);
    const shortcutAudit = await manager.evaluate(() => {
      const bar = document.getElementById("manager-shortcuts");
      if (!bar || bar.hidden) return { hidden: true };
      const br = bar.getBoundingClientRect();
      const pos = getComputedStyle(bar).position;
      const targets = [...document.querySelectorAll("#script-panel, #live, #script-panel select, #script-panel input, #improvement-panel form")];
      const overlaps = [];
      for (const el of targets) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const hit = !(br.right <= r.left + 0.5 || br.left >= r.right - 0.5 || br.bottom <= r.top + 0.5 || br.top >= r.bottom - 0.5);
        if (hit) overlaps.push({ id: el.id || el.tagName, barBottom: Math.round(br.bottom), elTop: Math.round(r.top) });
      }
      return { hidden: false, pos, bottom: Math.round(br.bottom), overlaps };
    });
    assert.equal(shortcutAudit.hidden, false, `#manager-shortcuts 在实时总控下应可见`);
    assert.notEqual(shortcutAudit.pos, "fixed", "#manager-shortcuts 不得使用 position:fixed 浮盖表单");
    assert.deepEqual(shortcutAudit.overlaps, [], `${vp.width}×${vp.height} #manager-shortcuts 与表单/正文重叠: ${JSON.stringify(shortcutAudit)}`);
    console.log(`[manager-shortcuts] ${vp.width}x${vp.height}: pos=${shortcutAudit.pos} bottom=${shortcutAudit.bottom} overlaps=0`);
  }
  await manager.close();

  // 2b. 390×844 窄屏专项核验：.ultimate-rail 不裁切 ⌘K 导演台、status/ 不切顶药丸、lifecycle.html 第 3 屏第 6 步分页单行不挤竖条
  const webRootUrl = app.base.replace(/\/demos\/chat\/$/, "/demos/claimagent/");
  const narrowStatus = await browser.newPage({ viewport: { width: 390, height: 844 } });
  narrowStatus.on("pageerror", err => errors.push(err.message));
  await narrowStatus.goto(webRootUrl + "status/", { waitUntil: "domcontentloaded" });
  await narrowStatus.locator("#s1-body .tag").first().waitFor({ state: "visible" });
  const statusCheck = await narrowStatus.evaluate(() => {
    const tb = document.querySelector(".topbar").getBoundingClientRect();
    const pill = document.querySelector("#s1-body .tag").getBoundingClientRect();
    return { tbBottom: Math.round(tb.bottom), pillTop: Math.round(pill.top), sw: document.documentElement.scrollWidth, iw: window.innerWidth };
  });
  assert.ok(statusCheck.pillTop >= statusCheck.tbBottom, `status/ 390px 顶药丸被吸顶栏切半: ${JSON.stringify(statusCheck)}`);
  assert.ok(statusCheck.sw <= statusCheck.iw + 1, `status/ 390px 横向溢出: ${JSON.stringify(statusCheck)}`);
  console.log(`[narrow-status] 390x844: tbBottom=${statusCheck.tbBottom} <= pillTop=${statusCheck.pillTop} sw=${statusCheck.sw}`);
  await narrowStatus.close();

  const narrowLife = await browser.newPage({ viewport: { width: 390, height: 844 } });
  narrowLife.on("pageerror", err => errors.push(err.message));
  await narrowLife.goto(webRootUrl + "status/lifecycle.html#screen=overview", { waitUntil: "domcontentloaded" });
  await narrowLife.locator("#screen-1-body .tag").first().waitFor({ state: "visible" });
  const lifeCheck1 = await narrowLife.evaluate(() => {
    const rail = document.querySelector(".ultimate-rail");
    const dirBtn = document.querySelector("[data-rail-director-btn]");
    const tb = document.querySelector(".topbar").getBoundingClientRect();
    const pill = document.querySelector("#screen-1-body .tag").getBoundingClientRect();
    const rr = rail.getBoundingClientRect();
    const dr = dirBtn ? dirBtn.getBoundingClientRect() : null;
    return {
      railSW: rail.scrollWidth,
      railCW: rail.clientWidth,
      railRight: Number(rr.right.toFixed(1)),
      dirRight: dr && dr.width > 0 ? Number(dr.right.toFixed(1)) : 0,
      tbBottom: Math.round(tb.bottom),
      pillTop: Math.round(pill.top),
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    };
  });
  assert.ok(lifeCheck1.railSW <= lifeCheck1.railCW + 1 && lifeCheck1.dirRight <= lifeCheck1.railRight + 1,
    `lifecycle 390px .ultimate-rail 裁切 ⌘K 导演台: ${JSON.stringify(lifeCheck1)}`);
  assert.ok(lifeCheck1.pillTop >= lifeCheck1.tbBottom, `lifecycle 390px 顶药丸被吸顶栏切半: ${JSON.stringify(lifeCheck1)}`);
  assert.ok(lifeCheck1.sw <= lifeCheck1.iw + 1, `lifecycle 390px 横向溢出: ${JSON.stringify(lifeCheck1)}`);
  // 第 3 屏第 6 步分页状态单行完整不挤竖条，且动态质量门禁无硬编码 1,083
  await narrowLife.goto(webRootUrl + "status/lifecycle.html#screen=experience&stage=6", { waitUntil: "domcontentloaded" });
  await narrowLife.locator("#step-status").waitFor({ state: "visible" });
  const lifeCheck3 = await narrowLife.evaluate(() => {
    const st = document.getElementById("step-status");
    const r = st.getBoundingClientRect();
    return { text: st.textContent, h: Math.round(r.height), w: Math.round(r.width), bodyText: document.body.innerText };
  });
  assert.ok(lifeCheck3.h <= 32, `lifecycle 390px #step-status 被挤成竖条: ${JSON.stringify({ text: lifeCheck3.text, h: lifeCheck3.h, w: lifeCheck3.w })}`);
  assert.equal(lifeCheck3.bodyText.includes("1,083"), false, "第 3 屏第 6 步不应再露旧硬编码测试数 1,083");
  console.log(`[narrow-lifecycle] 390x844: railSW=${lifeCheck1.railSW}/${lifeCheck1.railCW} dirRight=${lifeCheck1.dirRight}/${lifeCheck1.railRight} tbBottom=${lifeCheck1.tbBottom}<=pillTop=${lifeCheck1.pillTop} stepStatusH=${lifeCheck3.h}px`);
  await narrowLife.close();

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
