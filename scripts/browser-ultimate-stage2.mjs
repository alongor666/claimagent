// Stage 2 · Apple 极简单列办理引擎 Chrome 端到端核验（全合成数据）
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const app = await fixture({ v5: true, experience: true, liveStage: true });
let browser;
try {
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? {} : { channel: "chrome" }) });
  const openSeat = async (seat, url = app.base + "v3.html") => {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.context().addCookies([{ name: "demoSeat", value: seat, url: app.base }]);
    await page.goto(url);
    return page;
  };

  const customer = await openSeat("c02");
  const staff = await openSeat("a02");
  await customer.locator('[data-action="contacted"]').waitFor();

  // 1. 严格守住 claim-role-layout.css 1440×900 精确 440×840px 像素公式
  const shellBox = await customer.locator(".claim-role-shell").boundingBox();
  assert.equal(Math.round(shellBox.width), 440);
  assert.equal(Math.round(shellBox.height), 840);

  // 1b. dossier 对未知 packId 提供安全兜底不抛解构异常
  const dossierOk = await customer.evaluate(`(async () => {
    const { dossier } = await import("./v3-desk.js");
    const node = dossier({ packId: "99", title: "未知场景", role: "customer", events: [] });
    return node.textContent.includes("未知场景");
  })()`);
  assert.equal(dossierOk, true);

  // 走通入群并在活跃会话中核验 .stream 占比 ≥55%
  await customer.locator('[data-action="contacted"]').click();
  await staff.locator('[data-action="groupCreated"]').waitFor();
  await staff.locator('[data-action="groupCreated"]').click();
  await customer.locator('[data-action="joined"]').waitFor();
  await customer.locator('[data-action="joined"]').click();
  await staff.locator('[data-action="firstReply"]').waitFor();
  await staff.locator('[data-action="firstReply"]').click();
  await staff.locator("dialog textarea").fill("我来核对查勘准备。");
  await staff.getByRole("button", { name: "提交", exact: true }).click();
  await customer.getByText("我来核对查勘准备。").first().waitFor();

  const streamRatio = await customer.evaluate(() => {
    const shell = document.querySelector(".claim-role-shell").getBoundingClientRect().height;
    const stream = document.querySelector(".stream").getBoundingClientRect().height;
    return stream / shell;
  });
  assert.ok(streamRatio >= 0.58, `streamRatio=${streamRatio} 应 >= 0.58`);

  // 2. 极简 TabBar：客户 3 枚图标、管家 4 枚图标，单色 SVG 无重复且点按热区 >=44px，客户 7 段圆点存在
  const tabbarCheck = await customer.evaluate(() => {
    const btns = [...document.querySelectorAll(".shortcuts .btn")];
    return {
      count: btns.length,
      svgs: btns.map(btn => btn.querySelectorAll("svg").length),
      heights: btns.map(btn => btn.getBoundingClientRect().height),
      dots: document.querySelectorAll("#cust-dots i").length,
    };
  });
  assert.equal(tabbarCheck.count, 3, `客户 TabBar 应为 3 图标: ${JSON.stringify(tabbarCheck)}`);
  assert.ok(tabbarCheck.svgs.every(c => c === 1), `SVG 数量应均为 1: ${JSON.stringify(tabbarCheck.svgs)}`);
  assert.ok(tabbarCheck.heights.every(h => h >= 44), `TabBar 按钮高度应 >=44px: ${JSON.stringify(tabbarCheck.heights)}`);
  assert.equal(tabbarCheck.dots, 7, "客户副栏应保留 7 段圆点进度指示器");

  const staffTabCount = await staff.locator(".shortcuts .btn").count();
  assert.equal(staffTabCount, 4, `管家 TabBar 应为 4 图标，实得 ${staffTabCount}`);

  // 2b. 管家端内嵌「本案 / 待办」分段切换与单栏 NBA 队列
  await staff.locator('[data-column-mode="inbox"]').click();
  await staff.locator(".inline-inbox").waitFor({ state: "visible" });
  assert.ok(await staff.locator(".inline-inbox__list button").count() >= 1, "待办列表应至少显示 1 个案件");
  await staff.locator('[data-column-mode="case"]').click();
  await staff.locator(".stream").waitFor({ state: "visible" });

  // 2c. 提案空态胶囊严格为 hidden (0px)
  assert.equal(await staff.locator(".proposal-panel").isVisible(), false, "无待批提案时胶囊必须隐藏(0px)");

  // 3. @ 四助手内部命令面板：发出仅内部可见消息，客户快照零泄漏
  await staff.locator("[data-mention-trigger]").click();
  await staff.locator(".mention-palette").waitFor({ state: "visible" });
  await staff.locator('[data-mention-agent="查勘助手"]').click();
  const inputVal = await staff.locator("#mobile .composer-input").inputValue();
  assert.equal(inputVal, "@查勘助手 ");
  await staff.locator("#mobile .composer-input").fill("@查勘助手 内部核查标记XYZ");
  await staff.locator("#mobile .send").click();
  await staff.getByText("内部核查标记XYZ").first().waitFor();
  assert.ok(!(await customer.evaluate(() => document.body.innerText)).includes("内部核查标记XYZ"));

  // 4. 触发提案后核验浅色毛玻璃胶囊、AI 三风格改写与驳回二次确认
  await customer.locator("#mobile .composer-input").fill("4S 店喷漆能按原厂件全额报销吗？");
  await customer.locator("#mobile .send").click();
  await staff.locator('[data-action="humanClaim"]').waitFor();
  await staff.locator('[data-action="humanClaim"]').click();
  const summary = staff.locator(".proposal-panel .proposal-panel__summary");
  await summary.waitFor({ state: "visible" });
  assert.ok((await summary.textContent()).includes("待批"));
  assert.ok(await staff.locator('.shortcuts [data-tab="proposal"] .tabbar__badge').isVisible(), "管家 TabBar 提案按钮应显示待批红点计数");
  await summary.click();
  const proposalDialog = staff.getByRole("dialog", { name: "协同建议提案" });
  await proposalDialog.waitFor({ state: "visible" });
  assert.equal(await proposalDialog.getByRole("button", { name: "采纳并发送给客户" }).isVisible(), true);
  await staff.locator('[data-rewrite-style="warmer"]').click();
  await staff.getByText(/已生成「温暖安抚」改写|已切换至「温暖安抚」草稿/).waitFor();
  const rejectBtn = staff.locator('[data-proposal-action="reject"]');
  await rejectBtn.click();
  assert.equal(await rejectBtn.textContent(), "确认驳回");
  await rejectBtn.click();
  await proposalDialog.waitFor({ state: "hidden" });
  await staff.locator(".proposal-panel").waitFor({ state: "hidden" });

  // 5. 超管无席位请求 GET api/v3/rooms 精确返回 403；403 空态链接独立可达、带主色下划线、单行居中且停止后台轮询
  const adminCheck = await browser.newPage({ viewport: { width: 900, height: 720 } });
  await adminCheck.context().addCookies([{ name: "demoSeat", value: app.liveStageLogin, url: app.base }]);
  const adminRoomsRes = await adminCheck.request.get(app.base + "api/v3/rooms");
  assert.equal(adminRoomsRes.status(), 403, `超管无席位 GET api/v3/rooms 应返回 403，实得 ${adminRoomsRes.status()}`);
  await adminCheck.close();

  const check403Viewport = async (viewport, verifyPollStop = false) => {
    const blocked = await browser.newPage({ viewport });
    let roomHits = 0;
    await blocked.route("**/api/v3/rooms", async route => {
      roomHits++;
      await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "无权限" }) });
    });
    await blocked.goto(app.base + "v3.html");
    await blocked.getByText("当前账号未分配本批次演练席位，请使用演练专席账号或前往管理看板。").waitFor();
    assert.equal(await blocked.locator("#connection a").count(), 0, "链接不得嵌套在 #connection(role=status) 内");
    const backLink = blocked.locator("#connection-actions").getByRole("link", { name: "返回演练中心" });
    const mgrLink = blocked.locator("#connection-actions").getByRole("link", { name: "打开管理工作台" });
    assert.equal(await backLink.isVisible(), true);
    assert.equal(await mgrLink.isVisible(), true);
    for (const [label, loc] of [["返回演练中心", backLink], ["打开管理工作台", mgrLink]]) {
      const box = await loc.boundingBox();
      assert.ok(box && box.height <= 44, `${viewport.width}x${viewport.height} ${label} 不应换行，height=${box?.height}`);
      const style = await loc.evaluate(el => {
        const s = getComputedStyle(el);
        return { color: s.color, decoration: s.textDecorationLine, whiteSpace: s.whiteSpace };
      });
      assert.equal(style.color, "rgb(0, 113, 227)", `${label} 应使用主色`);
      assert.ok(style.decoration.includes("underline"), `${label} 应带下划线`);
      assert.equal(style.whiteSpace, "nowrap", `${label} 应禁止断行`);
    }
    const layout = await blocked.evaluate(() => {
      const inbox = document.querySelector("#inbox").getBoundingClientRect();
      const conn = document.querySelector("#connection").getBoundingClientRect();
      return {
        inboxCenterY: (inbox.top + inbox.bottom) / 2,
        connCenterY: (conn.top + conn.bottom) / 2,
        inboxHeight: inbox.height,
        connBottomGap: inbox.bottom - conn.bottom,
      };
    });
    assert.ok(layout.connBottomGap > 80, `403 空态不应贴在卡片底部: ${JSON.stringify(layout)}`);
    if (verifyPollStop) {
      const afterBlock = roomHits;
      await blocked.waitForTimeout(5200);
      assert.equal(roomHits, afterBlock);
    }
    await blocked.close();
  };
  await check403Viewport({ width: 900, height: 720 }, false);
  await check403Viewport({ width: 1440, height: 900 }, true);

  await customer.close();
  await staff.close();
  console.log("Stage 2 Apple 极简单列办理引擎 Chrome 核验通过。");
} finally {
  await browser?.close();
  await app.stop();
}
