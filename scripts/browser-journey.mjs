import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { createServer } from "node:net";
import { pathToFileURL } from "node:url";
import { chromium, devices, webkit } from "playwright";

async function act(page, id, note) {
  await page.locator(`[data-action="${id}"]`).click();
  if (note) {
    await page.getByRole("dialog").getByRole("textbox").fill(note);
    await page.getByRole("dialog").getByRole("button", { name: "提交", exact: true }).click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
  }
  await page.locator(`[data-action="${id}"]`).waitFor({ state: "hidden" });
}

async function seen(page, text) {
  await page.getByText(text, { exact: false }).first().waitFor({ state: "visible" });
}

async function openMoreAction(page, name) {
  const more = page.getByRole("button", { name: "更多", exact: true }).first();
  await more.click();
  const dialog = page.getByRole("dialog", { name: "更多功能", exact: true });
  await dialog.getByRole("button", { name }).click();
  return more;
}

async function readState(page, role, access) {
  return page.evaluate(async ({ role, access }) => {
    const room = new URL(location.href).searchParams.get("case");
    const data = JSON.parse(sessionStorage.getItem(`journey:${room}:${role}`));
    const target = access?.room || room;
    const headers = { "X-Claim-Token": data.token };
    if (access?.json) headers["Content-Type"] = "application/json";
    const reply = await fetch(`api/${access?.legacy ? "rooms" : "journeys"}/${target}${access?.suffix || ""}`, {
      headers, method: access?.json ? "POST" : "GET",
      body: access?.json ? JSON.stringify(access.json) : undefined,
    });
    return { status: reply.status, data: await reply.json() };
  }, { role, access });
}

async function capture(page, name) {
  const dir = process.env.CLAIM_JOURNEY_CAPTURE_DIR;
  if (dir) await page.screenshot({ path: dir + "/" + name + ".png" });
}

async function verifyRemovedWorkOrderFocus(worker) {
  const result = await worker.evaluate(async () => {
    const { createClaimOverlay } = await import(new URL("claim-overlay.js", location.href).href);
    const { workOrders } = await import(new URL("work-orders.js", location.href).href);
    const dialog = document.createElement("dialog");
    document.body.append(dialog);
    const overlay = createClaimOverlay(dialog, { background: [] });
    const submissions = [];
    const build = records => workOrders({
      caseId: "SIM-FOCUS", title: "合成焦点验证",
      improvements: { records, categories: { demo: { label: "合成", action: "回填" } }, evidence: [] },
    }, () => {}, () => {}, (text, handle) => {
      const button = document.createElement("button");
      button.textContent = text;
      button.onclick = handle;
      return button;
    }, { value: "all" }, id => submissions.push(id));
    const first = { id: "synthetic-a", state: "assigned", category: "demo", dueAt: 0 };
    const second = { ...first, id: "synthetic-b" };
    const submit = () => [...dialog.querySelectorAll("button")].find(node => node.textContent === "提交整改回填");
    try {
      overlay.open({ title: "案件工单", content: build([first]) });
      submit().focus();
      overlay.replaceContent(build([{ ...first, state: "submitted" }, second]));
      const titleFocused = document.activeElement === dialog.querySelector("h2");
      document.activeElement.click();
      return { titleFocused, submissions };
    } finally {
      overlay.close();
      dialog.remove();
    }
  });
  assert.deepEqual(result, { titleFocused: true, submissions: [] },
    "已回填工单消失后，同名余项不能继承焦点或收到提交动作");
}

async function confirmPracticeMessage(sender, recipient, role, text, { keyboard = false } = {}) {
  const dialog = sender.getByRole("dialog", { name: "发消息" });
  const editor = dialog.getByRole("textbox", { name: "群消息", exact: true });
  const before = (await readState(sender, role)).data.messages;
  const option = dialog.getByRole("button").filter({ hasText: text });
  assert.equal(await editor.inputValue(), text);
  assert.equal(await option.getAttribute("aria-pressed"), "true");
  assert.equal(await dialog.locator("[data-sent-message-id]").count(), 0);
  const request = sender.waitForResponse(response => response.url().endsWith("/talk") &&
    response.request().method() === "POST" && response.request().postDataJSON()?.text === text);
  if (keyboard) await editor.press("Enter");
  else await dialog.getByRole("button", { name: "发送", exact: true }).click();
  const response = await request;
  assert.equal(response.status(), 200);
  const { requestId } = response.request().postDataJSON();
  const snapshot = await response.json();
  const posted = snapshot.messages.find(message => message.senderRole === role && message.clientTxnId === requestId);
  assert.ok(posted?.id && !before.some(message => message.id === posted.id));
  const confirmed = dialog.locator("[data-sent-message-id]");
  await confirmed.waitFor();
  assert.equal(await confirmed.getAttribute("data-sent-message-id"), posted.id);
  assert.equal(await dialog.locator(".v5-send-status").getAttribute("data-message-id"), posted.id);
  await recipient.locator('[data-message-id="' + posted.id + '"]').waitFor();
  assert.equal(await editor.inputValue(), "");
  await sender.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  return requestId;
}

async function verifyPracticeMessageRetry(worker, customer) {
  const text = "我会先核对材料，再在群里反馈进度。";
  await openMoreAction(worker, "发消息");
  const dialog = worker.getByRole("dialog", { name: "发消息" });
  await dialog.getByRole("button", { name: /我会先核对材料/ }).click();
  await worker.route("**/talk", route => route.abort("internetdisconnected"), { times: 1 });
  const interrupted = worker.waitForRequest(request => request.url().endsWith("/talk") && request.method() === "POST");
  await dialog.getByRole("button", { name: "发送", exact: true }).click();
  const original = (await interrupted).postDataJSON();
  await dialog.getByText(/发送结果待核对，请保留草稿/).waitFor();
  assert.equal(await dialog.locator("[data-sent-message-id]").count(), 0);
  assert.equal(await dialog.getByRole("textbox", { name: "群消息", exact: true }).isEditable(), false);
  assert.ok(!(await readState(customer, "customer")).data.messages.some(message => message.clientTxnId === original.requestId));
  assert.equal(await confirmPracticeMessage(worker, customer, "adjuster", text), original.requestId);
  const received = (await readState(customer, "customer")).data.messages.filter(message => message.clientTxnId === original.requestId);
  assert.equal(received.length, 1, "断线后使用原请求重试，客户仍只收到一条");
}

async function verifyShortcuts(customer, worker) {
  await verifyRemovedWorkOrderFocus(worker);
  const bar = customer.getByRole("navigation", { name: "客户快捷服务" });
  for (const name of ["发消息", "账单明细", "转人工"]) {
    assert.equal(await bar.getByRole("button", { name, exact: true }).count(), 1);
  }
  assert.equal(await bar.getByRole("button").count(), 3);
  const employeeBar = worker.getByRole("navigation", { name: "员工快捷操作" });
  assert.equal(await employeeBar.getByRole("button").count(), 4);
  assert.equal(await employeeBar.getByRole("button", { name: /^案件工单/ }).count(), 1);
  assert.equal(await employeeBar.getByRole("button", { name: "更多", exact: true }).count(), 1);
  assert.equal(await employeeBar.getByRole("button", { name: "转人工", exact: true }).count(), 0);
  assert.equal(await customer.locator(".stream").evaluate(node => node.scrollTop), 0);
  await capture(customer, "welcome");
  const beforeSelection = (await readState(customer, "customer")).data.messages.map(message => message.id);
  await customer.locator(".suggestions").getByText("单方事故", { exact: true }).click();
  const sendSheet = customer.getByRole("dialog", { name: "发消息" });
  const inputInSheet = sendSheet.getByRole("textbox", { name: "群消息", exact: true });
  await sendSheet.getByRole("button", { name: /多方事故/ }).click();
  assert.equal(await inputInSheet.inputValue(), "多方事故");
  assert.equal(await sendSheet.locator("[data-sent-message-id]").count(), 0);
  assert.deepEqual((await readState(customer, "customer")).data.messages.map(message => message.id), beforeSelection,
    "两个选项的切换不能发出任何一条消息");
  await sendSheet.getByRole("button", { name: "取消草稿", exact: true }).click();
  assert.equal(await sendSheet.getByRole("button", { name: "发送", exact: true }).isDisabled(), true);
  await sendSheet.getByRole("button", { name: /单方事故/ }).click();
  await confirmPracticeMessage(customer, worker, "customer", "单方事故");
  assert.equal(await customer.locator(".composer-input").inputValue(), "");
  const dialog = customer.getByRole("dialog");
  const input = customer.getByRole("textbox", { name: "群消息", exact: true });
  await input.fill("合成草稿");
  const moreBtn = await openMoreAction(customer, "补传资料");
  await dialog.getByText("暂时无需上传").waitFor();
  assert.equal(await customer.locator("#mobile").evaluate(node => node.inert), true);
  assert.match(await customer.locator("#mobile").evaluate(node => getComputedStyle(node).filter), /blur/);
  assert.equal(await worker.locator("#mobile").evaluate(node => node.inert), false);
  assert.equal(await dialog.locator("[data-material]").count(), 0);
  await customer.keyboard.press("Escape");
  await dialog.getByRole("heading", { name: "更多功能", exact: true }).waitFor();
  await customer.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await customer.locator("#mobile").evaluate(node => node.inert), false);
  assert.equal(await moreBtn.evaluate(node => node === document.activeElement), true);
  await openMoreAction(customer, "补传资料");
  await dialog.getByText("照片要怎么拍？").click();
  await seen(customer, "请先处理正在编辑的草稿");
  assert.equal(await dialog.getByRole("heading", { name: "补传资料", exact: true }).count(), 1);
  assert.ok(!(await readState(customer, "customer")).data.messages.some(message => message.body === "照片要怎么拍？"));
  await customer.keyboard.press("Escape");
  await customer.keyboard.press("Escape");
  assert.equal(await input.inputValue(), "合成草稿");
  await input.fill("");
  await openMoreAction(customer, "补传资料");
  await dialog.getByText("照片要怎么拍？").click();
  await confirmPracticeMessage(customer, worker, "customer", "照片要怎么拍？", { keyboard: true });
  await customer.getByRole("dialog", { name: "更多功能", exact: true }).waitFor();
  await customer.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await moreBtn.evaluate(node => node === document.activeElement), true);
  await openMoreAction(customer, "查看我的案件");
  const { caseId } = (await readState(customer, "customer")).data;
  await dialog.getByText(caseId, { exact: true }).waitFor();
  assert.equal(await dialog.locator(".case-info__step").count(), 7);
  await dialog.locator('[aria-current="step"]').getByText("入群接待").waitFor();
  await capture(customer, "case");
  await dialog.getByText(/准备发送 · 我的案件到哪一步了/).click();
  await confirmPracticeMessage(customer, worker, "customer", "我的案件到哪一步了？");
  await customer.getByRole("dialog", { name: "更多功能", exact: true }).waitFor();
  await customer.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await input.inputValue(), "");
  await seen(customer, "当前等待理赔顾问");
  await openMoreAction(worker, /^知识参考/);
  await seen(worker, "本案进度查询");
  assert.equal(await worker.locator("#mobile").evaluate(node => node.inert), true);
  assert.equal(await customer.locator("#mobile").evaluate(node => node.inert), false);
  await seen(worker, "执行动作");
  await worker.locator(".evidence-history summary").last().click();
  await seen(worker, "首次入群接待");
  await capture(worker, "evidence");
  await worker.getByRole("button", { name: "关闭", exact: true }).click();
  assert.doesNotMatch(JSON.stringify((await readState(customer, "customer")).data), /岗位知识参考|群内规则执行/);
  const original = customer.viewportSize();
  const employeeViewport = worker.viewportSize();
  await customer.setViewportSize({ width: 1920, height: 1080 });
  await worker.setViewportSize({ width: 1920, height: 1080 });
  for (const page of [customer, worker]) {
    const phone = await page.locator("#mobile").boundingBox();
    assert.ok(Math.abs(phone.width - (1920 - 120) / 3) <= 1, "独立实操的两个角色在桌面与三端同屏单栏同宽");
    assert.ok(Math.abs(phone.x * 2 + phone.width - 1920) <= 1);
  }
  await capture(customer, "desktop");
  await openMoreAction(customer, "补传资料");
  await dialog.waitFor({ state: "visible" });
  const panel = await dialog.boundingBox();
  const frame = await customer.locator("#mobile").boundingBox();
  assert.ok(panel.width <= frame.width);
  assert.ok(panel.y >= frame.y && panel.y + panel.height <= frame.y + frame.height,
    "桌面尺寸的弹层上下边界须留在角色主框内");
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  await customer.setViewportSize(original);
  await worker.setViewportSize(employeeViewport);
  await openMoreAction(worker, /^知识参考/);
  const evidence = worker.getByRole("dialog");
  await evidence.getByText("岗位知识参考", { exact: true }).first().waitFor();
  if (process.env.CLAIM_SYNTHETIC_LIBRARY === "1") {
    for (const label of ["手册参考", "调研参考", "命中关键词"]) {
      await evidence.getByText(label, { exact: true }).first().waitFor();
    }
    await capture(worker, "hit");
    assert.doesNotMatch(JSON.stringify((await readState(customer, "customer")).data), /H-example|S-example|匹配词/);
  }
  await evidence.getByRole("button", { name: "关闭", exact: true }).click();
  await verifyPracticeMessageRetry(worker, customer);
  console.log("群内快捷服务、案件信息、草稿保护和岗位规则隔离通过");
}

async function submitMaterial(customer, action, round) {
  await customer.locator('[data-action="' + action + '"]').waitFor();
  await openMoreAction(customer, "补传资料");
  const dialog = customer.getByRole("dialog");
  if (round) await dialog.getByText("核损补件 · 第 " + round + " 轮").waitFor();
  if (action === "rephoto") await capture(customer, "materials");
  if (action === "rephoto") {
    const committed = Promise.withResolvers();
    const release = Promise.withResolvers();
    const path = "**/api/journeys/*/actions";
    const holdRephoto = async route => {
      const request = route.request();
      if (request.method() !== "POST" || request.postDataJSON()?.action !== action) return route.fallback();
      const receipt = await route.fetch();
      committed.resolve(receipt);
      await release.promise;
      await route.fulfill({ response: receipt });
    };
    await customer.route(path, holdRephoto);
    try {
      await dialog.locator('[data-material="rephoto"]').click();
      const response = await committed.promise;
      assert.equal(response.status(), 200, await response.text());
      const state = await response.json();
      assert.equal(state.events.filter(event => event.key === "rephoto").length, 1);
      const close = dialog.getByRole("button", { name: "关闭", exact: true });
      await close.click();
      const moreBtn = await openMoreAction(customer, "补传资料");
      await close.focus();
      release.resolve();
      await seen(customer, "合成照片已提交，请查看群内进展");
      assert.equal(await dialog.isVisible(), true, "旧补拍回执不能关闭重新打开的材料弹层");
      assert.equal(await close.evaluate(node => document.activeElement === node), true);
      assert.equal(await customer.locator("#mobile").evaluate(node => node.inert), true);
      await close.click();
      assert.equal(await moreBtn.evaluate(node => document.activeElement === node), true);
    } finally {
      release.resolve();
      await customer.unroute(path, holdRephoto);
    }
    return;
  }
  await dialog.locator('[data-material="' + action + '"]').click();
  await dialog.waitFor({ state: "hidden" });
  await customer.locator('[data-action="' + action + '"]').waitFor({ state: "hidden" });
}

async function verifyComplaint(customer, worker) {
  const snapshot = async () => (await readState(customer, "customer")).data;
  assert.equal((await snapshot()).handover, false);
  const caseUrl = new URL(customer.url());
  const customerInvite = await customer.evaluate(room =>
    JSON.parse(sessionStorage.getItem(`journey:${room}:customer`)).joinCode, caseUrl.searchParams.get("case"));
  const customerOnly = await customer.context().newPage();
  caseUrl.search = "";
  caseUrl.hash = new URLSearchParams({ join: customerInvite });
  await customerOnly.goto(caseUrl.toString());
  await openMoreAction(customerOnly, "群详情");
  assert.equal(await customerOnly.getByRole("button", { name: "查看岗位预警", exact: true }).count(), 0);
  await customerOnly.close();
  async function openWorkbench(page) {
    await openMoreAction(page, "群详情");
    const details = page.getByRole("dialog", { name: "群详情", exact: true });
    await details.getByRole("button", { name: "查看岗位预警", exact: true }).click();
    return page.getByRole("dialog", { name: "岗位预警", exact: true });
  }
  const close = dialog => dialog.getByRole("button", { name: "关闭", exact: true }).click();
  const originalViewport = customer.viewportSize();
  await customer.setViewportSize({ width: 1120, height: 860 });
  const board = await openWorkbench(customer);
  await board.getByText("暂无异常待办").waitFor();
  assert.equal(await customer.locator("#mobile").evaluate(node => node.inert), true);
  assert.match(await customer.locator("#mobile").evaluate(node => getComputedStyle(node).filter), /blur/);
  assert.equal(await worker.locator("#mobile").evaluate(node => node.inert), false);
  await customer.setViewportSize(originalViewport);
  assert.equal(await board.isVisible(), true, "切到手机视口时保持当前下钻");
  const phone = await customer.locator("#mobile").boundingBox();
  const panel = await board.boundingBox();
  assert.ok(panel.x >= phone.x && panel.x + panel.width <= phone.x + phone.width);
  await board.getByRole("button", { name: "查看案件概况", exact: true }).click();
  const overview = customer.getByRole("dialog", { name: "案件概况", exact: true });
  await overview.getByRole("button", { name: "返回", exact: true }).click();
  await customer.waitForFunction(() => document.activeElement.dataset.overlayFocus === "workbench-case");
  await board.getByRole("button", { name: "返回", exact: true }).click();
  const details = customer.getByRole("dialog", { name: "群详情", exact: true });
  assert.ok(await details.getByRole("button", { name: "查看岗位预警", exact: true })
    .evaluate(node => node === document.activeElement));
  await close(details);
  assert.ok(await customer.getByRole("button", { name: "更多", exact: true }).first()
    .evaluate(node => node === document.activeElement));
  assert.equal(await customer.locator("#mobile").evaluate(node => node.inert), false);
  await customer.getByRole("textbox", { name: "群消息", exact: true }).fill("您好，我想确认下一步要做什么。");
  await customer.getByRole("button", { name: "发送", exact: true }).click();
  await seen(worker, "您好，我想确认下一步要做什么。");
  assert.equal((await snapshot()).handover, false);
  await (await openWorkbench(customer)).getByText("暂无异常待办").waitFor();
  await close(board);
  for (const message of ["我要投诉", "转人工", "为什么只给修"]) {
    await customer.getByRole("textbox", { name: "群消息", exact: true }).fill(message);
    await customer.getByRole("button", { name: "发送", exact: true }).click();
    await seen(worker, message);
    if (message === "我要投诉") {
      await seen(customer, "已发出人工接手请求");
      await seen(worker, "接手群聊");
      await (await openWorkbench(customer)).getByText("等待认领", { exact: true }).waitFor();
      const employeeBoard = await openWorkbench(worker);
      await employeeBoard.getByText("等待认领", { exact: true }).waitFor();
      await worker.keyboard.press("Escape");
      const employeeDetails = worker.getByRole("dialog", { name: "群详情", exact: true });
      assert.ok(await employeeDetails.getByRole("button", { name: "查看岗位预警", exact: true })
        .evaluate(node => node === document.activeElement));
      await close(employeeDetails);
      assert.equal(await board.isVisible(), true, "员工端返回不应关闭客户本端的下钻");
      await close(board);
    }
  }
  await seen(customer, "正在等待专属顾问接手");
  assert.ok(await customer.locator(".shortcuts").getByRole("button", { name: "等待接手" }).isDisabled());
  const pending = await snapshot();
  assert.equal(pending.assigned, null);
  assert.doesNotMatch(await customer.locator("body").innerText(), /已为您接入|已接手/);
  assert.ok(pending.messages.every(item => item.visibility === "all"));
  assert.doesNotMatch(JSON.stringify(pending), /岗位知识参考/);
  await openMoreAction(worker, /^知识参考/);
  await seen(worker, "仅理赔岗可见");
  await worker.getByRole("button", { name: "关闭", exact: true }).click();
  assert.equal((await readState(worker, "adjuster", {
    suffix: "/talk", json: { text: "尚未接手的消息", requestId: crypto.randomUUID() },
  })).status, 409);
  await worker.setViewportSize({ width: 1920, height: 1080 });
  const employeeBoard = await openWorkbench(worker);
  await employeeBoard.getByRole("button", { name: "认领当前请求", exact: true }).click();
  await employeeBoard.getByText("已认领，待有效回复", { exact: true }).waitFor();
  await close(employeeBoard);
  await seen(customer, "专属理赔顾问已接手，待说明处理安排");
  await (await openWorkbench(customer)).getByText("已认领，待有效回复", { exact: true }).waitFor();
  await close(board);
  assert.ok(await customer.locator(".shortcuts").getByRole("button", { name: "已接手" }).isDisabled());
  const composer = worker.getByRole("textbox", { name: "群消息", exact: true });
  await composer.fill("嗯，您好。");
  await composer.press("Enter");
  await seen(customer, "嗯，您好。");
  assert.ok(!(await snapshot()).events.some(event => event.key === "humanReply"));
  const reply = "我已接手，下一步核对查勘安排。";
  await composer.fill(reply);
  await worker.route("**/actions", route => route.fulfill({ status: 503, json: { error: "合成网络故障" } }), { times: 1 });
  await worker.locator('[data-action="humanReply"]').click();
  await worker.getByRole("button", { name: "发送", exact: true }).click();
  await seen(worker, "上次发送结果未确认");
  assert.ok(!(await snapshot()).messages.some(message => message.body === reply));
  await act(worker, "humanReply");
  await seen(customer, reply);
  await seen(customer, "专属理赔顾问已接手，已说明处理安排");
  await (await openWorkbench(customer)).getByText("已有效回复", { exact: true }).waitFor();
  const { messages, events } = await snapshot();
  assert.equal(messages.filter(message => message.body === reply).length, 1);
  const notice = message => message.card?.type === "handover_notice";
  assert.equal(messages.filter(notice).length, 1);
  assert.ok(!messages.slice(messages.findIndex(notice) + 1).some(message => message.senderRole === "agent"));
  assert.deepEqual(events.map(event => event.key).filter(key => key.startsWith("human")),
    ["human", "humanClaim", "humanReply"]);
  const actualTimes = events.filter(item => ["human", "humanClaim", "humanReply"].includes(item.key))
    .map(item => new Date(item.at).toISOString());
  assert.deepEqual(await board.locator("time").evaluateAll(times => times.map(time => time.dateTime)), actualTimes);
  await close(board);
  await customer.locator(".stream").evaluate(node => { node.scrollTop = 0; });
  const followUp = "已收到，稍后在这里继续跟进。";
  await worker.getByRole("textbox", { name: "群消息", exact: true }).fill(followUp);
  await worker.getByRole("button", { name: "发送", exact: true }).click();
  await seen(customer, followUp);
  for (const page of [customer, worker]) {
    assert.ok(await page.locator(".stream").evaluate(node =>
      node.scrollHeight - node.clientHeight - node.scrollTop <= 1));
  }
  await openWorkbench(customer);
  await board.getByText("已有效回复", { exact: true }).waitFor();
  await customer.reload();
  await board.getByText("已有效回复", { exact: true }).waitFor();
  await close(board);
  await customer.reload();
  await customer.getByRole("button", { name: "更多", exact: true }).first().waitFor();
  assert.equal(await board.count(), 0);
  console.log("投诉交接：一次请求、静默、接手和首次回复通过");
}

async function verifyWorkbenchReauthorization(customer, worker) {
  const roomId = new URL(customer.url()).searchParams.get("case");
  const customerRoom = new URL("api/journeys/" + roomId, customer.url()).href;
  const rotateUrl = new URL("api/rooms/" + roomId + "/tokens/rotate", worker.url()).href;
  const advisorKey = "journey:" + roomId + ":adjuster";
  let advisor = await customer.evaluate(key => JSON.parse(sessionStorage.getItem(key)), advisorKey);
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const board = customer.getByRole("dialog", { name: "岗位预警", exact: true });
  const overview = customer.getByRole("dialog", { name: "案件概况", exact: true });
  const switchRole = button(board, "切到理赔岗办理");
  const waiting = board.getByText("等待认领", { exact: true });
  async function openWorkbench() {
    await openMoreAction(customer, "群详情");
    await button(customer.getByRole("dialog", { name: "群详情", exact: true }), "查看岗位预警").click();
  }
  async function rotateAdvisor() {
    const response = await worker.request.post(rotateUrl, {
      headers: { "X-Claim-Token": advisor.token }, data: { role: "adjuster" },
    });
    assert.equal(response.status(), 200);
    advisor = await response.json();
  }
  async function withDelayedCheck(token, expected, transition) {
    const captured = Promise.withResolvers();
    const release = Promise.withResolvers();
    const forAdvisor = request => request.method() === "GET" && request.url() === customerRoom &&
      request.headers()["x-claim-token"] === token;
    const routeAdvisor = async route => {
      if (!forAdvisor(route.request())) return route.fallback();
      try {
        const response = await route.fetch();
        captured.resolve(response.status());
        await release.promise;
        await route.fulfill({ response });
      } catch (error) {
        captured.reject(error);
        await route.abort().catch(() => {});
      }
    };
    await customer.route(customerRoom, routeAdvisor);
    try {
      await Promise.all([customer.waitForRequest(forAdvisor), transition()]);
      assert.equal(await captured.promise, expected);
      await board.getByText("正在读取岗位进展", { exact: true }).waitFor();
      assert.equal(await waiting.count(), 0);
      assert.equal(await switchRole.count(), 0);
      assert.equal(await button(board, "查看案件概况").count(), 0);
    } finally {
      release.resolve();
      await customer.unroute(customerRoom, routeAdvisor);
    }
    await board.getByText(expected === 401 ? "暂时无法读取岗位进展" : "等待认领", { exact: true }).waitFor();
    assert.equal(await switchRole.count(), expected === 401 ? 0 : 1);
  }

  await customer.getByRole("textbox", { name: "群消息", exact: true }).fill("我要投诉");
  await button(customer, "发送").click();
  await seen(customer, "已发出人工接手请求");
  await openWorkbench();
  await waiting.waitFor();
  await switchRole.waitFor();
  await button(board, "关闭").click();

  const expired = advisor.token;
  await rotateAdvisor();
  await withDelayedCheck(expired, 401, openWorkbench);
  await customer.evaluate(({ key, session }) => sessionStorage.setItem(key, JSON.stringify(session)),
    { key: advisorKey, session: advisor });
  await withDelayedCheck(advisor.token, 200, () => customer.reload());
  await button(board, "查看案件概况").click();
  await overview.waitFor();

  const expiredWhileNested = advisor.token;
  await rotateAdvisor();
  await withDelayedCheck(expiredWhileNested, 401, () => button(overview, "返回").click());
  assert.equal(await board.locator("#sheet-title").evaluate(node => node === document.activeElement), true);
  await button(board, "返回").click();
  const entry = button(customer.getByRole("dialog", { name: "群详情", exact: true }), "查看岗位预警");
  assert.equal(await entry.evaluate(node => node === document.activeElement), true);
  console.log("岗位预警：重开、重载与下钻返回均先核验，撤权后的延迟回执不复用旧内容");
}

async function testScenario(browser, origin, id, otherCase, storageState, onJoined) {
  const mobile = { ...devices["iPhone 15 Pro Max"] };
  delete mobile.defaultBrowserType;
  if (storageState) mobile.storageState = storageState;
  const customerContext = await browser.newContext(mobile);
  const workerContext = await browser.newContext(mobile);
  const customer = await customerContext.newPage();
  const worker = await workerContext.newPage();
  const errors = [];
  const wsFrames = [];
  for (const page of [customer, worker]) page.on("pageerror", error => errors.push(error.message));
  worker.on("websocket", socket => socket.on("framereceived", frame => wsFrames.push(String(frame.payload))));
  try {
    await customer.goto(origin + "/demos/chat/");
    await customer.locator("details.legacy-archive summary").click();
    await customer.getByRole("link", { name: /实时交互体验/ }).click();
    await customer.locator("[data-scenario=quick]").waitFor();
    assert.equal(new URL(customer.url()).pathname, "/demos/chat/live.html");
    if (id === "quick" && process.env.CLAIM_JOURNEY_CAPTURE_DIR) {
      await customer.screenshot({ path: process.env.CLAIM_JOURNEY_CAPTURE_DIR + "/lobby.png" });
    }
    if (onJoined) {
      const practice = customer.getByRole("button", { name: "双人实时对练" });
      let created;
      await customer.route("**/api/journeys", async route => {
        const response = await route.fetch();
        created = (await response.json()).roomId;
        await route.abort();
      }, { times: 1 });
      await practice.click();
      await practice.click();
      await seen(customer, "添加专属理赔顾问");
      assert.ok(created);
      assert.equal(new URL(customer.url()).searchParams.get("case"), created);
    } else {
      await customer.locator(`[data-scenario="${id}"]`).click();
      await customer.getByLabel("已确认安全", { exact: true }).check();
      await customer.getByLabel("无人受伤", { exact: true }).check();
      await customer.getByRole("button", { name: "提交报案", exact: true }).click();
    }
    await seen(customer, "添加专属理赔顾问");
    await openMoreAction(customer, "接待详情");
    const share = await customer.getByRole("link", { name: "在另一窗口打开企业微信 · 理赔岗", exact: true }).getAttribute("href");
    assert.match(share, /#join=[A-Z0-9]{6}$/);
    // 小额案从旧版入口加入，其他案件直接打开新版邀请。
    await worker.goto(id === "quick" ? origin + "/demos/chat/" + new URL(share).hash : share);
    await seen(worker, "等待客户通过企微名片联系");
    await customer.getByRole("button", { name: "关闭", exact: true }).click();
    assert.equal(await customer.locator(".composer").isVisible(), false);
    if (id === "quick") {
      await worker.getByRole("button", { name: "查看企微名片和添加话术", exact: true }).click();
      const modal = worker.getByRole("dialog");
      const link = await modal.getByRole("link", { name: "打开添加顾问链接" }).getAttribute("href");
      const path = new URL(link);
      assert.equal(path.searchParams.get("as"), "customer");
      assert.equal(path.hash, "");
      const outside = await worker.context().newPage();
      await outside.goto(link);
      await seen(outside, "双人实时对练");
      assert.equal(await outside.locator(".composer").isVisible(), false);
      await outside.close();
      await modal.getByRole("button", { name: "关闭", exact: true }).click();
    }

    await customer.getByRole("button", { name: "查看企微名片和二维码" }).click();
    await customer.getByRole("img", { name: "添加专属理赔顾问的演练二维码" }).waitFor();
    await customer.waitForFunction(() => document.querySelector(".contact-qr")?.naturalWidth > 0);
    if (id === "quick") {
      const cardLink = await customer.getByRole("link", { name: "打开添加顾问链接" }).getAttribute("href");
      const independent = await customer.context().newPage();
      await independent.goto(cardLink);
      await seen(independent, "确认已添加理赔顾问");
      assert.equal(await independent.locator(".composer").isVisible(), false);
      await independent.close();
    }
    await customer.getByRole("button", { name: "关闭", exact: true }).click();
    await act(customer, "contacted");
    if (id === "quick") {
      const staffData = (await readState(worker, "adjuster")).data;
      assert.equal(staffData.customerInviteCode, undefined);
      assert.equal(staffData.contactCardCode, undefined);
      await worker.getByRole("button", { name: "案件工单", exact: true }).click();
      const panel = worker.getByRole("dialog");
      const ownerTask = panel.locator('[data-order="invite"]');
      await ownerTask.getByText("专属理赔顾问", { exact: false }).waitFor();
      for (let i = 0; i < 3; i++) {
        await panel.getByRole("button", { name: "模拟过去 1 小时", exact: true }).click();
        await panel.getByText("合成时钟已额外推进 " + (i + 1) + " 小时", { exact: false }).waitFor();
      }
      await ownerTask.getByText(/橙色提醒 · 责任岗位/).waitFor();
      await panel.getByRole("combobox", { name: "筛选工单" }).selectOption("alerts");
      assert.equal(await panel.locator(".work-order").count(), 1);
      const noteOrder = ownerTask.getByRole("button", { name: "记录处置进展", exact: true });
      await noteOrder.evaluate(button => button.click());
      await panel.getByRole("button", { name: "返回", exact: true }).click();
      assert.ok(await noteOrder.evaluate(node => node === document.activeElement));
      await noteOrder.click();
      const note = panel.getByRole("textbox", { name: "处置进展" });
      const save = panel.getByRole("button", { name: "保存处置记录" });
      const original = "已核对合成联系记录。";
      const noteRequests = [];
      const actions = "**/api/journeys/*/actions";
      const releaseReceipt = Promise.withResolvers();
      const releaseRetryReceipt = Promise.withResolvers();
      const loseNoteReceipt = async route => {
        const request = route.request();
        if (request.method() !== "POST") return route.fallback();
        const payload = request.postDataJSON();
        if (payload?.action !== "noteWorkOrder") return route.fallback();
        noteRequests.push(payload);
        if (noteRequests.length === 2) {
          const response = await route.fetch();
          if (!response.ok()) return route.fulfill({ response });
          await releaseReceipt.promise;
          return route.fulfill({ status: 503, json: { error: "合成处置记录回执丢失" } });
        }
        if (noteRequests.length === 3) {
          const response = await route.fetch();
          await releaseRetryReceipt.promise;
          return route.fulfill({ response });
        }
        return route.fallback();
      };
      await worker.route(actions, loseNoteReceipt);
      await note.fill("   ");
      await save.click();
      await seen(worker, "请输入 1 至 500 字的处置记录");
      assert.ok(await note.isEditable(), "服务端明确拒绝后，原草稿可以修改");
      await note.fill(original);
      await save.click();
      const pending = panel.getByRole("button", { name: "正在保存…" });
      try {
        assert.ok(await pending.isDisabled());
        assert.equal(await note.isEditable(), false, "处理中冻结载荷，避免发送编辑中的文字");
        await panel.getByRole("button", { name: "返回", exact: true }).click();
        await noteOrder.click();
        assert.equal(await note.inputValue(), original);
        assert.ok(await pending.isDisabled(), "重新打开处理中工单不得再次发请求");
      } finally {
        releaseReceipt.resolve();
      }
      await seen(worker, "合成处置记录回执丢失");
      const workNotes = async () => (await readState(worker, "adjuster")).data.workNotes.map(entry => entry.note);
      assert.deepEqual(await workNotes(), [original], "回执丢失前原记录已真实落库");
      assert.equal(await note.isEditable(), false, "回执未知时，原已提交记录不可被改写");
      await panel.getByText("保存结果待核对，请按原内容重试。", { exact: true }).waitFor();
      await note.focus();
      await note.press("ControlOrMeta+a");
      await note.press("B");
      assert.equal(await note.inputValue(), original);
      await panel.getByRole("button", { name: "返回", exact: true }).click();
      await noteOrder.click();
      assert.equal(await note.inputValue(), original);
      assert.equal(await note.isEditable(), false, "重新打开同一工单仍保护原载荷");
      await panel.getByRole("button", { name: "重试保存原记录" }).click();
      try {
        await panel.getByRole("button", { name: "返回", exact: true }).click();
        await noteOrder.click();
        assert.ok(await pending.isDisabled());
      } finally {
        releaseRetryReceipt.resolve();
      }
      await panel.getByText("上一条处置记录已保存，可继续填写。", { exact: true }).waitFor();
      assert.equal(await note.inputValue(), "");
      assert.ok(await note.isEditable(), "迟到成功保留重开的表单，并清空已确认内容");
      await worker.unroute(actions, loseNoteReceipt);
      assert.equal(noteRequests.length, 3);
      assert.notEqual(noteRequests[1].requestId, noteRequests[0].requestId, "明确拒绝后修改内容应生成新请求编号");
      assert.deepEqual(noteRequests[2], noteRequests[1], "回执未知只能按原内容、原编号重试");
      assert.deepEqual(await workNotes(), [original], "重试后仍只有一条真实处置记录");
      const next = "已补记合成交接时间。";
      await note.fill(next);
      await save.click();
      await ownerTask.getByText(/已补记合成交接时间/).waitFor();
      assert.deepEqual(await workNotes(), [original, next]);
      assert.equal(await panel.getByRole("button", { name: "返回", exact: true }).count(), 0,
        "保存处置记录后应返回原工单层");
      assert.ok(await noteOrder.evaluate(node => node === document.activeElement));
      await noteOrder.click();
      assert.equal(await note.inputValue(), "");
      assert.ok(await note.isEditable(), "已收到回执后可以新增处置记录");
      await panel.getByRole("button", { name: "返回", exact: true }).click();
      assert.equal((await readState(customer, "customer")).data.workOrders, undefined);
      await panel.getByRole("button", { name: "关闭", exact: true }).click();
      console.log("企微名片、跨标签联系页、工单筛选、督办和处置留痕通过");
    }
    await act(worker, "groupCreated");
    await seen(customer, "企业微信入群邀请");
    await seen(worker, "等待客户接受邀请");
    const staffData = (await readState(worker, "adjuster")).data;
    assert.equal(staffData.customerInviteCode, undefined);
    await act(customer, "joined");
    if (onJoined) {
      await seen(worker, "报案已受理");
      await onJoined(customer, worker);
      assert.deepEqual(errors, []);
      return;
    }
    await seen(customer, "事故方数尚未记录");
    await seen(worker, "事故方数尚未记录");
    if (id === "quick") await verifyShortcuts(customer, worker);
    assert.ok(wsFrames.some(frame => frame.includes("room-changed")), "入群后企微端收到真实 WebSocket 事件");
    await customer.getByRole("textbox", { name: "群消息", exact: true }).fill("是单方事故，已确认车辆停好。");
    await customer.getByRole("button", { name: "发送", exact: true }).click();
    await seen(worker, "是单方事故，已确认车辆停好。");

    if (id === "night") {
      await act(worker, "humanClaim");
      await act(worker, "humanReply", "我已接手，先确认合成救援和现场安排。");
      await act(worker, "rescueClaim");
      await act(worker, "rescueDone");
      await seen(customer, "已确认合成救援安排");
    } else {
      await act(worker, "firstReply", "我已收到案情，接下来核对查勘材料。");
    }

    const customerState = await readState(customer, "customer");
    assert.equal(customerState.status, 200);
    const roomId = customerState.data.roomId;
    assert.equal(customerState.data.bill, null);
    assert.match(customerState.data.reportLine, /单方事故/);
    if (otherCase) {
      assert.notEqual(roomId, otherCase);
      assert.equal((await readState(customer, "customer", { room: otherCase })).status, 403);
    }
    assert.equal((await readState(customer, "customer", {
      suffix: "/actions", json: { action: "approved", requestId: crypto.randomUUID() },
    })).status, 403);
    assert.equal((await readState(worker, "adjuster", {
      legacy: true, suffix: "/guardrails/assessment", json: { action: "approve_and_send" },
    })).status, 409);
    assert.equal((await readState(worker, "adjuster", {
      suffix: "/actions", json: { action: "approved", requestId: crypto.randomUUID() },
    })).status, 409);

    if (id === "quick") {
      await openMoreAction(customer, "补传资料");
      const materials = customer.getByRole("dialog");
      const question = materials.getByRole("button", { name: "照片要怎么拍？", exact: true });
      await question.focus();
      assert.equal((await readState(customer, "customer", {
        suffix: "/actions", json: { action: "self", requestId: crypto.randomUUID() },
      })).status, 200);
      await materials.locator('[data-material="photo"]').waitFor();
      assert.equal(await question.evaluate(node => node === document.activeElement), true,
        "新出现的材料办理按钮不能抢走原提问的焦点");
      const questionIds = async () => (await readState(customer, "customer")).data.messages
        .filter(message => message.senderRole === "customer" && message.body === "照片要怎么拍？").map(message => message.id);
      const beforeQuestion = await questionIds();
      await customer.keyboard.press("Enter");
      await customer.getByRole("dialog", { name: "发消息" }).waitFor({ state: "visible" });
      assert.deepEqual(await questionIds(), beforeQuestion,
        "键盘选择问题时不能直接提交群消息");
      await confirmPracticeMessage(customer, worker, "customer", "照片要怎么拍？", { keyboard: true });
      await customer.getByRole("dialog", { name: "更多功能", exact: true }).waitFor();
      await customer.keyboard.press("Escape");
      await customer.getByRole("dialog").waitFor({ state: "hidden" });
      assert.ok(!(await readState(customer, "customer")).data.events.some(event => event.key === "photo"),
        "键盘发送问题时不得误提交照片");
    }
    else await act(worker, "onsite");
    await act(customer, "photo");
    await seen(worker, "上传了合成车损照");
    if (id !== "night") await seen(customer, "示例预检发现这张车损照片反光");
    if (id === "quick") await submitMaterial(customer, "rephoto");
    else await act(customer, "rephoto");
    if (id === "quick") {
      await openMoreAction(customer, "补传资料");
      await customer.getByRole("dialog").getByText("已提交，待核对", { exact: true }).waitFor();
      await customer.getByRole("dialog").getByText("反光，原照保留", { exact: true }).waitFor();
      await customer.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click();
    }
    await worker.getByRole("button", { name: "查看合成照片" }).first().waitFor();
    await act(worker, "photoConfirmed");
    if (id === "quick") {
      await openMoreAction(customer, "补传资料");
      await customer.getByRole("dialog").getByText("已确认齐全", { exact: true }).waitFor();
      await customer.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click();
    }
    await act(worker, "plan");

    if (id === "onsite") {
      await customer.getByRole("textbox", { name: "群消息", exact: true }).fill("修理厂建议换件，为什么只安排修复？");
      await customer.getByRole("button", { name: "发送", exact: true }).click();
      await seen(customer, "依据是裂纹范围与合成修复工艺清单");
      await act(customer, "review");
      await act(worker, "reviewClaim");
      await act(worker, "reviewDone", "核对现场照片后确认此示例可修复，复核结果已记录。");
      await seen(customer, "核对现场照片后确认此示例可修复");
    }
    await act(worker, "assessment");
    if (id === "onsite") {
      for (const round of [1, 2]) {
        await act(worker, "returned");
        if (round === 2) {
          const stale = await readState(customer, "customer", {
            suffix: "/actions", json: { action: "clientClaim", requestId: crypto.randomUUID(), round: 1 },
          });
          assert.equal(stale.status, 409);
        }
        await submitMaterial(customer, "clientClaim", round);
        await act(worker, "staffClaim");
        await submitMaterial(customer, "clientSupply", round);
        await act(worker, "staffSupply");
        const client = (await readState(customer, "customer")).data;
        assert.ok(!client.events.some(event => event.key === "staffClaim"));
        assert.ok(!client.elapsed.some(item => item.label.includes("内部补件")));
        const staff = (await readState(worker, "adjuster")).data;
        assert.ok(staff.elapsed.some(item => item.label === `第 ${round} 轮 · 内部补件` && item.actualMs >= 0));
        assert.ok(staff.events.some(event => event.key === "supplied" && event.round === round));
        if (round === 2) {
          await openMoreAction(customer, "补传资料");
          const materials = customer.getByRole("dialog");
          await materials.getByText("第 1 轮 · 现场照片", { exact: true }).waitFor();
          await materials.getByText("第 2 轮 · 现场照片", { exact: true }).waitFor();
          assert.equal(await materials.getByText("定损复核说明", { exact: false }).count(), 0);
          await materials.getByRole("button", { name: "关闭", exact: true }).click();
        }
      }
    }
    await act(worker, "approved");
    await act(worker, "bill");
    await customer.getByRole("button", { name: /合成赔款账单/ }).click();
    await seen(customer, id === "quick" ? "¥1,800" : "最终应赔");
    const dialog = customer.getByRole("dialog");
    await dialog.locator("summary").first().click();
    await seen(customer, "核定");
    const bill = (await readState(customer, "customer")).data.bill;
    assert.equal(bill.total, bill.items.reduce((sum, item) => sum + item.amount - item.deduction, 0));
    await dialog.getByRole("tab", { name: "AI 验真 JSON", exact: true }).click();
    const structured = JSON.parse(await dialog.locator(".bill-structured").innerText());
    assert.equal(structured.payable, bill.total);
    assert.equal(structured.assessed - structured.deductions, bill.total);
    assert.deepEqual(structured.items.map(item => item.payable), bill.items.map(item => item.amount - item.deduction));
    await dialog.getByRole("tab", { name: "白话明细", exact: true }).click();
    await dialog.getByText("付款状态 · 待发起付款", { exact: true }).waitFor();
    if (id === "quick" && process.env.CLAIM_JOURNEY_CAPTURE_DIR) {
      await customer.screenshot({ path: process.env.CLAIM_JOURNEY_CAPTURE_DIR + "/bill.png" });
    }
    if (id === "onsite") {
      await dialog.getByRole("button", { name: "对账单有异议", exact: true }).click();
      await dialog.getByRole("textbox").fill("请核对账单中的扣减依据。");
      await dialog.getByRole("button", { name: "提交", exact: true }).click();
      await dialog.waitFor({ state: "hidden" });
    } else {
      await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    }
    if (id === "quick") await act(customer, "quickConfirm");
    if (id === "onsite") {
      assert.ok(!(await readState(worker, "adjuster")).data.actions.some(action => action.id === "payout"));
      await act(worker, "billReviewClaim");
      await act(customer, "human");
      await seen(worker, "接手群聊");
      assert.equal((await readState(worker, "adjuster", { suffix: "/actions",
        json: { action: "billReviewDone", note: "尚未接手", requestId: crypto.randomUUID() } })).status, 409);
      await act(worker, "humanClaim");
      await act(worker, "humanReply", "我已接手，接下来核对账单。");
      await act(worker, "billReviewDone", "已核对合成清单，扣减依据与账单一致。");
      await seen(customer, "账单异议 · 已答复");
    }

    await customer.getByRole("button", { name: /合成赔款账单/ }).click();
    if (id === "quick") {
      await dialog.getByText("客户已确认快赔", { exact: true }).waitFor();
      await dialog.getByText("付款状态 · 待发起付款", { exact: true }).waitFor();
    }
    await act(worker, "payout");
    assert.match((await readState(customer, "customer")).data.bill.payment, /等待回执/);
    await dialog.getByText("付款状态 · 已发起付款，等待回执", { exact: true }).waitFor();
    await act(worker, "receipt");
    await dialog.getByText("付款状态 · 已到账（合成）", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await act(worker, "closed");
    if (id === "night") {
      await act(customer, "low", "我没看懂之前的安排，希望进一步核实。");
      await act(worker, "followup", "已说明实际处理和联系方式，有需要可继续提出。");
      await act(worker, "escalated");
      await act(worker, "supervisor", "主管已核对，补充说明后续问题的处理路径。");
      await act(customer, "supervisorPending");
      assert.notEqual((await readState(customer, "customer")).data.feedback, "closed");
      await act(worker, "supervisorAgain", "主管已跟进并明确问题处理结果。");
      await act(customer, "supervisorFeedback");
      await seen(customer, "回访已完成");
    } else {
      await act(customer, "good");
    }

    const final = (await readState(worker, "adjuster")).data;
    assert.equal(final.stage, 7);
    assert.equal(final.feedback, "closed");
    for (const milestone of ["reported", "contacted", "groupCreated", "joined", "welcome", "firstReply", "photoConfirmed", "plan",
      "assessment", "approved", "bill", "payout", "receipt", "closed"]) {
      assert.ok(final.events.some(event => event.key === milestone), milestone);
    }
    if (id === "night") {
      assert.equal(final.events.filter(event => event.key === "human").length, 1);
      assert.ok(final.messages.filter(message => message.senderRole === "agent" && message.visibility === "all").length === 1,
        "人工接管之后暂停自动对客发言");
      const escalateEvent = final.events.find(event => event.key === "escalated");
      assert.ok(escalateEvent.simulatedAt > escalateEvent.at);
    }
    if (id === "quick") await customer.goto(origin + "/demos/chat/" + new URL(customer.url()).search);
    else await customer.reload();
    await seen(customer, "回访已完成");
    assert.equal(new URL(customer.url()).searchParams.get("case"), roomId);
    await openMoreAction(customer, "进度与时间 ›");
    await seen(customer, "工作人员首次有效响应");
    const dimensions = await customer.evaluate(() => [
      document.documentElement.scrollWidth, document.documentElement.clientWidth,
      document.querySelector(".phone").getBoundingClientRect().width,
    ]);
    assert.equal(dimensions[0], dimensions[1], "固定手机视口下没有页面横向溢出");
    assert.equal(dimensions[2], 430);
    await customer.getByRole("dialog").getByRole("button", { name: "关闭", exact: true }).click();
    if (id === "quick") {
      await customer.getByRole("button", { name: "‹ 案件", exact: true }).click();
      await customer.locator('[data-scenario="onsite"]').click();
      await customer.getByLabel("已确认安全", { exact: true }).check();
      await customer.getByLabel("无人受伤", { exact: true }).check();
      await customer.getByRole("button", { name: "提交报案", exact: true }).click();
      await seen(customer, "添加专属理赔顾问");
      const separate = (await readState(customer, "customer")).data;
      assert.notEqual(separate.roomId, roomId);
      assert.deepEqual(separate.events.map(event => event.key), ["reported"]);
      assert.equal(separate.intake, "contact");
      await customer.getByRole("button", { name: "‹ 案件", exact: true }).click();
      await customer.getByText("继续已有案件", { exact: true }).click();
      await customer.getByRole("button", { name: /^继续小额自助快赔/ }).click();
      await seen(customer, "回访已完成");
      assert.equal((await readState(customer, "customer")).data.roomId, roomId);
    }
    assert.deepEqual(errors, []);
    console.log(`${id}: 双端实时、七环节、账单复算与留痕通过`);
    return roomId;
  } finally {
    await customerContext.close();
    await workerContext.close();
  }
}

export async function verifyMobileJourneys(browser, origin, storageState) {
  const a = await testScenario(browser, origin, "quick", undefined, storageState);
  await testScenario(browser, origin, "onsite", a, storageState);
  await testScenario(browser, origin, "night", a, storageState);
  await testScenario(browser, origin, "onsite", undefined, storageState, verifyComplaint);
  await testScenario(browser, origin, "onsite", undefined, storageState, verifyWorkbenchReauthorization);
}

const editions = [
  { pageName: "series.local.html", source: "story.local.mp4", count: 10 },
  { pageName: "full.local.html", source: "full.local.mp4", count: 12 },
];

// 实速有声播放。不拖动、静音或自动恢复，异常时保留首个停顿的媒体状态。
async function naturalPlayback(browser, origin, { pageName, source, count }) {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await page.goto(origin + "/demos/chat/" + pageName);
    await page.locator("#start").click();
    const result = await page.locator("video").evaluate((video, source) => new Promise(resolve => {
      const ids = [];
      let last = 0;
      let lastProgress = performance.now();
      const started = lastProgress;
      function finish(reason) {
        clearInterval(timer);
        resolve({ reason, ids, time: video.currentTime, duration: video.duration,
          elapsed: (performance.now() - started) / 1000, paused: video.paused,
          muted: video.muted, ready: video.readyState, error: video.error?.code });
      }
      function check() {
        const now = performance.now();
        const id = document.querySelector('nav [aria-current="true"]')?.dataset.id;
        if (id && id !== ids.at(-1)) ids.push(id);
        if (video.error) return finish("媒体错误");
        if (video.muted || !video.volume || video.playbackRate !== 1) return finish("静音或变速");
        if (video.currentSrc && !video.currentSrc.endsWith("/" + source)) return finish("错误片源");
        if (video.currentTime > last) lastProgress = now;
        if (video.currentTime < last) return finish("进度倒退");
        last = video.currentTime;
        if (video.ended) return finish("自然结束");
        if (now - lastProgress > 12000) return finish("超过 12 秒未推进");
        if (now - started > 300000) return finish("播放超时");
      }
      const timer = setInterval(check, 500);
      video.addEventListener("timeupdate", check);
      video.addEventListener("pause", () => { if (!video.ended) finish("中途暂停"); });
      video.addEventListener("emptied", () => finish("换源"));
      video.addEventListener("ended", check);
      check();
    }), source);
    console.log(pageName, result);
    assert.equal(result.reason, "自然结束");
    assert.deepEqual(result.ids, Array.from({ length: count }, (_, i) => String(i + 1).padStart(2, "0")));
    assert.ok(Math.abs(result.time - result.duration) < 0.1 && result.elapsed >= result.duration - 2);
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
}

async function verifyPlayer(page, base, { pageName, source, count }) {
  const video = page.locator("video");
  const buttons = page.locator("nav button");
  const mode = page.locator("#auto");
  const single = page.locator("#single");
  const selected = (id, combined, paused = false) => page.waitForFunction(({ id, file, paused }) => {
    const media = document.querySelector("video");
    return media.paused === paused && !media.seeking && media.readyState >= 2 &&
      media.currentSrc.endsWith("/" + file) && media.playbackRate === 1 &&
      document.querySelector('nav [aria-current="true"]')?.dataset.id === id;
  }, { id, file: combined ? source : id + ".local.mp4", paused });
  const finish = () => video.evaluate(v => { v.currentTime = v.duration - .15; });
  await buttons.first().waitFor();
  assert.equal(new URL(page.url()).pathname, new URL(pageName, base).pathname);
  assert.equal(await buttons.count(), count);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await buttons.nth(4).click();
  await selected("05", true);
  const offset = Number(await buttons.nth(4).getAttribute("data-start"));
  assert.ok(Math.abs(await video.evaluate(v => v.currentTime) - offset) < 2);
  await single.check();
  await selected("05", false);
  await finish();
  await seen(page, "本段已结束");
  assert.equal(await video.evaluate(v => v.ended), true);
  await mode.check();
  await selected("05", true, true);
  await page.locator("#start").click();
  await selected("01", true);
  // 快速冒烟只跳到章节交界前。让播放时钟越过边界，若重新加载同一地址也会触发 emptied。
  await video.evaluate(v => {
    v.dataset.loads = "0";
    v.addEventListener("emptied", () => { v.dataset.loads = String(Number(v.dataset.loads) + 1); });
  });
  for (let i = 1; i < count; i++) {
    const at = Number(await buttons.nth(i).getAttribute("data-start"));
    await video.evaluate((v, at) => { v.currentTime = at - .25; }, at);
    await selected(String(i + 1).padStart(2, "0"), true);
  }
  await finish();
  await seen(page, "已播至最后一段");
  assert.equal(await video.getAttribute("data-loads"), "0");
  assert.ok(await page.locator("#next").isDisabled());
  await page.locator("#prev").click();
  await selected(String(count - 1).padStart(2, "0"), true);
  await page.goto(base + pageName + "#04");
  await selected("04", true, true);
  await single.check();
  await selected("04", false, true);
  await page.route("**/07.local.mp4", route => route.fulfill({ status: 404 }));
  await buttons.nth(6).click();
  await seen(page, "视频加载失败");
  await page.unroute("**/07.local.mp4");
  await page.locator("#retry").click();
  await selected("07", false);
  await page.locator("#next").click();
  await selected("08", false);
  await mode.check();
  await selected("08", true);
  // 鼠标点击原生控制条可能没有页面级指针事件。用真实控件和键盘分别验证。
  if (page.viewportSize().width === 1440) {
    const box = await video.boundingBox();
    await page.mouse.click(box.x + 24, box.y + box.height - 26);
  } else {
    await video.focus();
    await page.keyboard.press("Space");
  }
  await page.locator("#resume").waitFor();
  assert.equal(await video.evaluate(v => v.paused), true);
  await page.locator("#resume").click();
  await selected("08", true);
  if (count === 12 && page.viewportSize().width === 1440) {
    // 在页面定时器内模拟两次意外暂停，避免浏览器把测试指令当成用户激活。
    await buttons.nth(10).click();
    await selected("11", true);
    await video.evaluate(v => {
      const start = v.currentTime;
      let times = 0;
      v.addEventListener("timeupdate", () => {
        if (times < 2 && v.currentTime >= start + 7 * (times + 1)) {
          v.dataset.interruptions = String(++times);
          v.pause();
        }
      });
    });
    await page.waitForFunction(() => {
      const v = document.querySelector("video");
      return v.dataset.interruptions === "2" && !v.paused &&
        v.currentTime > Number(document.querySelector('[data-id="11"]').dataset.start) + 15;
    }, null, { timeout: 22000 });
  }
  console.log(pageName, "切换模式、原片停止、连续跨段、末段停止、定位、重试与暂停恢复通过");
}

async function verifySeries(browser, origin) {
  const available = editions.filter(({ pageName, source }) =>
    existsSync("web/chat/" + pageName) && existsSync("web/chat/" + source));
  for (const [width, path] of [[1440, "/demos/chat/"], [390, "/demos/claimagent/chat/"]]) {
    const base = origin + path;
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(base);
      const archive = page.locator("details.legacy-archive");
      assert.equal(await archive.evaluate(el => el.open), false);
      await archive.locator("summary").click();
      await seen(page, "理赔仿真演示");
      if (!available.some(edition => edition.count === 10)) {
        await page.getByText(/未安装短片|短片暂不可用/).waitFor();
        assert.equal(await page.locator("#simulation").getAttribute("href"), null);
      }
      await page.getByRole("link", { name: /实时交互体验/ }).waitFor();
      await page.getByRole("link", { name: /项目路演/ }).click();
      await page.locator("#steps").waitFor();
      assert.equal(new URL(page.url()).pathname, path + "roadshow.html");
      assert.equal(await page.locator("main section").count(), 12);
      await page.locator("#next").click();
      await page.locator('section[id="02"]').waitFor();
      await page.locator('nav a[href="#11"]').click();
      await page.locator('section[id="11"]').waitFor();
      for (const edition of available) {
        if (edition.count === 12) {
          await page.goto(base + "roadshow.html");
          await page.locator('a[href="full.local.html"]').click();
        } else {
          await page.goto(base);
          await page.locator("details.legacy-archive summary").click();
          await page.getByRole("link", { name: /理赔仿真演示/ }).click();
        }
        await verifyPlayer(page, base, edition);
      }
      if (available.length === editions.length) {
        await page.goto(base + "series.local.html#11");
        await page.waitForFunction(() => location.href.endsWith("/full.local.html#11") &&
          document.querySelector('nav [aria-current="true"]')?.dataset.id === "11");
      }
      assert.deepEqual(errors, []);
      console.log(path, "入口与路演通过，已验证合辑数", available.length);
    } finally {
      await page.close();
    }
  }
}

async function runLocal() {
  const provider = process.env.CLAIM_JOURNEY_ENGINE === "webkit" ? webkit : chromium;
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close(err => err ? reject(err) : resolve()));
  const origin = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: String(port), DB_PATH: ":memory:",
      BASE_PATH: "/demos/claimagent", CHAT_BASE_PATH: "/demos/chat", DEEPSEEK_BASE_URL: "", DEEPSEEK_API_KEY: "" },
    stdio: ["ignore", "pipe", "inherit"],
  });

  let browser;
  try {
    const [line] = await Promise.race([once(server.stdout, "data"), once(server, "exit").then(([code]) => {
      throw new Error(`服务提前退出（${code}）`);
    })]);
    assert.ok(line.toString().includes(origin));
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH;
    browser = await provider.launch({ headless: true, ...(provider === chromium && executablePath ? { executablePath } : {}) });
    if (process.env.CLAIM_SERIES_NATURAL === "1") {
      await Promise.all(editions.map(edition => naturalPlayback(browser, origin, edition)));
      return;
    }
    await verifySeries(browser, origin);
    await verifyMobileJourneys(browser, origin);
    console.log(`${provider.name()} ${browser.version()} · iPhone 15 Pro Max 竖屏 ${devices["iPhone 15 Pro Max"].viewport.width}×${devices["iPhone 15 Pro Max"].viewport.height}`);
  } finally {
    await browser?.close();
    server.kill();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runLocal();
}
