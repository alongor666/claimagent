// 模拟办理端网络中断与刷新。两端沿用同一合成案，各自通过正式演练入口登录。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const editor = page => page.locator("dialog .composer-input");
const messageRows = (page, body) => page.locator("[data-message-id]").filter({ has: page.getByText(body, { exact: true }) });

async function submitAction(page, id) {
  const receipt = page.waitForResponse(response => response.url().endsWith("/actions") &&
    response.request().method() === "POST" && response.request().postDataJSON()?.action === id);
  await page.locator(`[data-action="${id}"]`).first().click();
  assert.equal((await receipt).status(), 200, `${id} 应成功`);
}

async function openComposer(page) {
  const direct = button(page, "发消息");
  if (await direct.isVisible().catch(() => false)) {
    await direct.click();
    return direct;
  }
  const more = button(page, "更多");
  await more.click();
  await button(page.getByRole("dialog", { name: "更多功能" }), "发消息").click();
  return more;
}

async function withCase(browser, verify) {
  const app = await fixture({ liveStage: true, singleCaseRehearsal: true });
  const pages = [];
  try {
    for (const seat of ["c02", "a02"]) {
      const page = await browser.newPage({ viewport: { width: 440, height: 956 } });
      pages.push(page);
      page.setDefaultTimeout(8_000);
      await page.context().addCookies([{ name: "demoSeat", value: seat, url: app.base }]);
    }
    const [customer, staff] = pages;
    await Promise.all(pages.map(page => page.goto(app.base + "v3.html")));
    await customer.getByRole("checkbox", { name: /确认现场安全/ }).check();
    await button(customer, "提交合成报案").click();
    await submitAction(staff, "contactOffered");
    await submitAction(customer, "contacted");
    await submitAction(staff, "groupCreated");
    await submitAction(customer, "joined");
    await Promise.all([
      button(customer, "发消息").waitFor(),
      // 更多入口在接待阶段就存在，等员工端实际收到入群快照再打开菜单。
      staff.locator(".bar-title").filter({ hasText: "专属理赔群" }).waitFor(),
    ]);
    const roomId = new URL(customer.url()).searchParams.get("case");
    assert.ok(roomId);
    assert.equal(new URL(staff.url()).searchParams.get("case"), roomId);
    await verify({ customer, staff, roomId });
  } finally {
    await Promise.all(pages.map(page => page.context().close()));
    await app.stop();
  }
}

async function interruptSend(sender, roomId, { commit }) {
  const isSnapshot = url => url.pathname.endsWith(`/api/journeys/${roomId}`);
  const isSend = url => url.pathname.endsWith(`/api/journeys/${roomId}/talk`);
  const requests = [];
  let connected = false;
  let throttleNextSend = false;
  let initialReceipt;
  await sender.route(isSnapshot, route => connected ? route.continue() : route.abort("internetdisconnected"));
  await sender.route(isSend, async route => {
    requests.push(route.request().postDataJSON());
    if (throttleNextSend) {
      throttleNextSend = false;
      return route.fulfill({ status: 429, json: { error: "合成限流，请稍后再试" } });
    }
    if (connected) return route.continue();
    if (commit) {
      const response = await route.fetch();
      assert.equal(response.status(), 200);
      initialReceipt = await response.json();
    }
    await route.abort("internetdisconnected");
  });
  return {
    requests,
    initialReceipt: () => initialReceipt,
    throttle: () => { throttleNextSend = true; },
    async reload() {
      const previousAttempts = requests.length;
      // 保持旧文档断网，防止它在刷新提交前抢先核销待确认稿件。
      const reconnect = frame => {
        if (frame !== sender.mainFrame()) return;
        connected = true;
        sender.off("framenavigated", reconnect);
      };
      sender.on("framenavigated", reconnect);
      const fresh = sender.waitForResponse(response => isSnapshot(new URL(response.url())) &&
        response.request().method() === "GET" && response.ok());
      await sender.reload();
      const snapshot = await (await fresh).json();
      assert.equal(snapshot.roomId, roomId);
      assert.equal(new URL(sender.url()).searchParams.get("case"), roomId);
      assert.equal(requests.length, previousAttempts, "同案恢复应先查回执，不能自动重发");
      await openComposer(sender);
      return snapshot;
    },
    waitForSend() {
      return sender.waitForResponse(response => isSend(new URL(response.url())) &&
        response.request().method() === "POST" && response.ok());
    },
  };
}

function sentMessage(snapshot, requestId, role) {
  return snapshot.messages.find(message => message.clientTxnId === requestId && message.senderRole === role);
}

async function requireOneReceipt(recipient, body, messageId) {
  const rows = messageRows(recipient, body);
  await rows.first().waitFor({ state: "attached" });
  assert.deepEqual(await rows.evaluateAll(elements => elements.map(element => element.dataset.messageId)), [messageId],
    "对端只能看到与原提交对应的一条消息");
}

async function customerRecoversCommitted({ customer, staff, roomId }) {
  const body = "照片怎么拍？";
  const dialog = customer.locator("dialog");
  const originalOption = dialog.getByRole("button", { name: /^\d+\. 我的案件到哪一步了？/ });
  const option = dialog.getByRole("button", { name: /^\d+\. 照片怎么拍？/ });
  await button(customer, "发消息").click();
  await originalOption.click();
  assert.equal(await originalOption.getAttribute("aria-pressed"), "true");
  await editor(customer).fill(body);
  assert.equal(await originalOption.getAttribute("aria-pressed"), "false", "改写后不再选中原预设");
  assert.equal(await option.getAttribute("aria-pressed"), "true");
  assert.equal(await option.getAttribute("data-sent-message-id"), null, "选中预设不算发送");
  const connection = await interruptSend(customer, roomId, { commit: true });
  await button(customer.locator("dialog"), "发送").click();
  await customer.getByText("发送结果待核对，请保留草稿", { exact: true }).waitFor();
  assert.equal(await editor(customer).inputValue(), body);
  assert.equal(await option.getAttribute("data-sent-message-id"), null, "回包丢失且查询失败时没有成功凭据");
  assert.equal(connection.requests.length, 1);
  const { requestId } = connection.requests[0];
  assert.ok(requestId);
  const original = sentMessage(connection.initialReceipt(), requestId, "customer");
  assert.ok(original?.id, "服务端应已收到原消息");
  await requireOneReceipt(staff, body, original.id);

  connection.throttle();
  await button(customer.locator("dialog"), "发送").click();
  await customer.getByText("发送结果待核对，请保留草稿", { exact: true }).waitFor();
  assert.equal(connection.requests[1].requestId, requestId);
  assert.equal(await option.getAttribute("data-sent-message-id"), null, "限流仍无可确认回执");

  const snapshot = await connection.reload();
  assert.equal(sentMessage(snapshot, requestId, "customer")?.id, original.id);
  const status = customer.locator("dialog .v5-send-status[data-message-id]");
  await status.waitFor();
  assert.equal(await status.textContent(), "✅ 已发送");
  assert.equal(await status.getAttribute("data-message-id"), original.id);
  assert.equal(await option.getAttribute("data-sent-message-id"), original.id, "已恢复的回执应确认实际发送内容对应的预设项");
  assert.equal(await originalOption.getAttribute("data-sent-message-id"), null);
  assert.equal(await editor(customer).inputValue(), "", "成功核对后应清除原稿");
  assert.equal(connection.requests.length, 2, "已恢复原回执无需再次发送");
  await requireOneReceipt(staff, body, original.id);
}

async function staffRetainsUnsent({ customer, staff, roomId }) {
  const body = "合成核验：下一步我会核对查勘安排，并在群里反馈进度。";
  await openComposer(staff);
  const dialog = staff.locator("dialog");
  const originalOption = dialog.getByRole("button", { name: /^\d+\. 我已接手/ });
  const editedOption = dialog.getByRole("button", { name: /^\d+\. 我会先核对材料/ });
  const own = dialog.getByRole("button", { name: /^\d+\. 自己输入/ });
  await originalOption.click();
  const editedBody = "我会先核对材料，再在群里反馈进度。";
  await editor(staff).fill(editedBody);
  assert.equal(await originalOption.getAttribute("aria-pressed"), "false");
  assert.equal(await editedOption.getAttribute("aria-pressed"), "true");
  const editedDelivery = staff.waitForResponse(response =>
    response.url().endsWith("/talk") && response.request().method() === "POST" && response.ok());
  await button(dialog, "发送").click();
  const ordinary = await editedDelivery;
  const editedResponse = await ordinary.json();
  const edited = editedResponse.messages.find(message => message.senderRole === "adjuster" && message.body === editedBody);
  assert.ok(edited?.id);
  assert.equal(editedResponse.events.filter(event => event.key === "humanReply").length, 0);
  await dialog.locator(`.suggestions [data-sent-message-id="${edited.id}"]`).waitFor();
  assert.equal(await editedOption.getAttribute("data-sent-message-id"), edited.id);
  assert.equal(await originalOption.getAttribute("data-sent-message-id"), null);
  await requireOneReceipt(customer, editedBody, edited.id);

  await staff.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await button(staff, "更多").evaluate(node => node === document.activeElement), true);
  await openComposer(staff);
  await originalOption.click();
  assert.equal(await originalOption.getAttribute("aria-pressed"), "true");
  assert.equal(await dialog.getByText("✅ 已发送", { exact: true }).isVisible(), false, "新草稿不得沿用上次成功提示");
  await button(dialog, "取消草稿").click();
  assert.equal(await button(dialog, "发送").isDisabled(), true, "空白时禁止发送");
  assert.equal(await dialog.locator('.suggestions [aria-pressed="true"]').count(), 0);
  assert.equal(await dialog.locator(".v5-send-status[data-message-id]").count(), 0);
  await editor(staff).fill(body);
  assert.equal(await own.getAttribute("aria-pressed"), "true");
  const connection = await interruptSend(staff, roomId, { commit: false });
  await button(staff.locator("dialog"), "发送").click();
  await staff.getByText("发送结果待核对，请保留草稿", { exact: true }).waitFor();
  assert.equal(await editor(staff).inputValue(), body);
  const slot = `journey:pending-message:${roomId}:adjuster`;
  const encrypted = await staff.evaluate(name => sessionStorage.getItem(name), slot);
  assert.ok(encrypted, "待核对发送应能在同一登录会话恢复");
  assert.match(encrypted, /^\{"iv":"[^"]+","body":"[^"]+"\}$/);
  assert.ok(!encrypted.includes(body));
  assert.equal(connection.requests.length, 1);
  const { requestId } = connection.requests[0];
  assert.ok(requestId);

  await customer.evaluate(({ slot, encrypted }) => sessionStorage.setItem(slot, encrypted),
    { slot: `journey:pending-message:${roomId}:customer`, encrypted });
  await customer.reload();
  await button(customer, "发消息").click();
  assert.equal(await editor(customer).inputValue(), "", "其他账号和角色无法恢复这份稿件");
  await button(customer.locator("dialog"), "关闭").click();

  const snapshot = await connection.reload();
  assert.equal(sentMessage(snapshot, requestId, "adjuster"), undefined, "原请求没有到达服务端");
  assert.equal(await editor(staff).inputValue(), body, "同案刷新应保留待确认的员工原稿");
  assert.equal(await staff.locator("dialog .v5-send-status[data-message-id]").count(), 0, "未送达不显示成功回执");
  assert.equal(await messageRows(customer, body).count(), 0);
  assert.equal(connection.requests.length, 1, "未确认时只恢复状态，等待操作者决定重试");
  assert.equal(await editor(staff).evaluate(field => field.readOnly), true, "待核对原稿不能被覆盖");

  connection.throttle();
  await button(staff.locator("dialog"), "发送").click();
  await staff.getByText("发送结果待核对，请保留草稿", { exact: true }).waitFor();
  assert.equal(connection.requests[1].requestId, requestId, "限流前需沿用原提交");
  assert.equal(await editor(staff).inputValue(), body, "遇到限流仍保留原稿");

  const delivery = connection.waitForSend();
  await button(staff.locator("dialog"), "发送").click();
  const final = await (await delivery).json();
  assert.equal(connection.requests.length, 3);
  assert.equal(connection.requests[2].requestId, requestId, "手动重试必须使用原请求号");
  assert.equal(connection.requests[2].text, body, "手动重试必须保留原稿");
  const confirmed = sentMessage(final, requestId, "adjuster");
  assert.ok(confirmed?.id);
  await requireOneReceipt(customer, body, confirmed.id);
  const status = staff.locator("dialog .v5-send-status[data-message-id]");
  await status.waitFor();
  assert.equal(await status.textContent(), "✅ 已发送");
  assert.equal(await status.getAttribute("data-message-id"), confirmed.id);
  assert.equal(await own.getAttribute("data-sent-message-id"), confirmed.id, "自写的回执只标记自己输入");
  assert.equal(await originalOption.getAttribute("data-sent-message-id"), null);
  assert.equal(await staff.evaluate(name => sessionStorage.getItem(name), slot), null, "确认后清理稿件");

  await button(dialog, "关闭").click();
  await button(customer, "转人工").click();
  await button(customer, "确认请求理赔管家").click();
  await submitAction(staff, "humanClaim");
  await openComposer(staff);
  await editedOption.click();
  const firstResponse = staff.waitForResponse(response => response.url().endsWith("/actions") &&
    response.request().method() === "POST" && response.request().postDataJSON().action === "humanReply");
  await button(dialog, "发送并记录首次有效回应").click();
  const first = await firstResponse;
  assert.equal(first.status(), 200);
  const firstRequest = first.request().postDataJSON();
  assert.notEqual(firstRequest.requestId, ordinary.request().postDataJSON().requestId);
  const firstSnapshot = await first.json();
  const firstMessage = sentMessage(firstSnapshot, firstRequest.requestId, "adjuster");
  assert.equal(firstMessage?.body, editedBody);
  assert.notEqual(firstMessage?.id, edited.id);
  assert.equal(firstSnapshot.events.filter(event => event.key === "humanReply").length, 1);
  await dialog.locator(`.suggestions [data-sent-message-id="${firstMessage.id}"]`).waitFor();
  assert.equal(await editedOption.getAttribute("data-sent-message-id"), firstMessage.id);
}

const browser = await chromium.launch({ ...(process.env.CI ? {} : { channel: "chrome" }) });
try {
  const failures = [];
  for (const [label, run] of [["客户恢复已发送的预设消息", customerRecoversCommitted], ["员工恢复原稿并同号重试", staffRetainsUnsent]]) {
    try {
      await withCase(browser, run);
      console.log(`${label} · 通过`);
    } catch (error) {
      failures.push(new Error(label, { cause: error }));
    }
  }
  if (failures.length) throw new AggregateError(failures, "同案手机消息恢复回归失败");
} finally {
  await browser.close();
}
