// Stage 2 · Apple 极简单列办理引擎 Chrome 端到端核验（全合成数据）
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const app = await fixture({ v5: true, experience: true });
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
  assert.ok(streamRatio >= 0.55, `streamRatio=${streamRatio} 应 >= 0.55`);

  // 2. 底部快捷栏单色 SVG 图标无重复
  const svgCountPerBtn = await customer.evaluate(() =>
    [...document.querySelectorAll(".shortcuts .btn")].map(btn => btn.querySelectorAll("svg").length),
  );
  assert.ok(svgCountPerBtn.every(c => c === 1), `SVG 数量应均为 1: ${JSON.stringify(svgCountPerBtn)}`);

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
  const summary = staff.locator(".proposal-panel > summary");
  await summary.waitFor({ state: "visible" });
  assert.ok((await summary.textContent()).includes("安安提案待批"));
  await summary.click();
  await staff.locator('[data-rewrite-style="warmer"]').click();
  await staff.getByText(/已生成「更温和」改写|已切换至「更温和」草稿/).waitFor();
  const rejectBtn = staff.locator('[data-proposal-action="reject"]');
  await rejectBtn.click();
  assert.equal(await rejectBtn.textContent(), "确认驳回");
  await rejectBtn.click();
  await staff.locator(".proposal-panel").waitFor({ state: "hidden" });

  // 5. 401/403 后停止后台轮询
  const blocked = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  let roomHits = 0;
  await blocked.route("**/api/v3/rooms", async route => {
    roomHits++;
    await route.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ error: "无权限" }) });
  });
  await blocked.goto(app.base + "v3.html");
  await blocked.getByText("当前平台账号尚未分配体验席位。").waitFor();
  const afterBlock = roomHits;
  await blocked.waitForTimeout(5200);
  assert.equal(roomHits, afterBlock);
  await blocked.close();

  await customer.close();
  await staff.close();
  console.log("Stage 2 Apple 极简单列办理引擎 Chrome 核验通过。");
} finally {
  await browser?.close();
  await app.stop();
}
