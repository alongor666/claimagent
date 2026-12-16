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

async function verifyComplaint(customer, worker) {
  const snapshot = async () => (await readState(customer, "customer")).data;
  assert.equal((await snapshot()).handover, false);
  for (const message of ["我要投诉", "转人工", "为什么只给修"]) {
    await customer.getByRole("textbox", { name: "群消息", exact: true }).fill(message);
    await customer.getByRole("button", { name: "发送", exact: true }).click();
    await seen(worker, message);
    if (message === "我要投诉") {
      await seen(customer, "已发出人工接手请求");
      await seen(worker, "接手群聊");
    }
  }
  await seen(customer, "正在等待专属顾问接手");
  const pending = await snapshot();
  assert.equal(pending.assigned, null);
  assert.doesNotMatch(await customer.locator("body").innerText(), /已为您接入|已接手/);
  assert.ok(pending.messages.every(item => item.visibility === "all"));
  assert.doesNotMatch(JSON.stringify(pending), /岗位知识参考/);
  await worker.getByRole("button", { name: /^知识参考/ }).click();
  await seen(worker, "仅理赔岗可见");
  await worker.getByRole("button", { name: "关闭", exact: true }).click();
  assert.equal((await readState(worker, "adjuster", {
    suffix: "/talk", json: { text: "尚未接手的消息", requestId: crypto.randomUUID() },
  })).status, 409);
  await act(worker, "humanClaim");
  await seen(customer, "专属理赔顾问已接手，待说明处理安排");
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
  const { messages, events } = await snapshot();
  assert.equal(messages.filter(message => message.body === reply).length, 1);
  const notice = message => message.card?.type === "handover_notice";
  assert.equal(messages.filter(notice).length, 1);
  assert.ok(!messages.slice(messages.findIndex(notice) + 1).some(message => message.senderRole === "agent"));
  assert.deepEqual(events.map(event => event.key).filter(key => key.startsWith("human")),
    ["human", "humanClaim", "humanReply"]);
  await customer.locator(".stream").evaluate(node => { node.scrollTop = 0; });
  const followUp = "已收到，稍后在这里继续跟进。";
  await worker.getByRole("textbox", { name: "群消息", exact: true }).fill(followUp);
  await worker.getByRole("button", { name: "发送", exact: true }).click();
  await seen(customer, followUp);
  for (const page of [customer, worker]) {
    assert.ok(await page.locator(".stream").evaluate(node =>
      node.scrollHeight - node.clientHeight - node.scrollTop <= 1));
  }
  console.log("投诉交接：一次请求、静默、接手和首次回复通过");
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
    if (id === "quick" && process.env.CLAIM_JOURNEY_CAPTURE_DIR) {
      await customer.locator("[data-scenario=quick]").waitFor();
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
      await seen(customer, "企业微信入群邀请");
      assert.ok(created);
      assert.equal(new URL(customer.url()).searchParams.get("case"), created);
    } else {
      await customer.locator(`[data-scenario="${id}"]`).click();
      await customer.getByLabel("已确认安全", { exact: true }).check();
      await customer.getByLabel("无人受伤", { exact: true }).check();
      await customer.getByRole("button", { name: "提交报案", exact: true }).click();
    }
    await seen(customer, "企业微信入群邀请");
    await customer.getByRole("button", { name: "群详情", exact: true }).click();
    const share = await customer.getByRole("link", { name: "在另一窗口打开企业微信 · 理赔岗", exact: true }).getAttribute("href");
    assert.match(share, /#join=[A-Z0-9]{6}$/);
    await worker.goto(share);
    await seen(worker, "等待客户接受邀请");
    await customer.getByRole("button", { name: "关闭", exact: true }).click();
    await act(customer, "joined");
    if (onJoined) {
      await seen(worker, "已收到报案");
      await onJoined(customer, worker);
      assert.deepEqual(errors, []);
      return;
    }
    await seen(customer, "事故方数尚未记录");
    await seen(worker, "事故方数尚未记录");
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

    if (id === "quick") await act(customer, "self");
    else await act(worker, "onsite");
    await act(customer, "photo");
    await seen(worker, "上传了合成车损照");
    if (id !== "night") await seen(customer, "示例预检发现这张车损照片反光");
    await act(customer, "rephoto");
    await worker.getByRole("button", { name: "查看合成照片" }).first().waitFor();
    await act(worker, "photoConfirmed");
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
        await act(customer, "clientClaim");
        await act(worker, "staffClaim");
        await act(customer, "clientSupply");
        await act(worker, "staffSupply");
        const client = (await readState(customer, "customer")).data;
        assert.ok(!client.events.some(event => event.key === "staffClaim"));
        assert.ok(!client.elapsed.some(item => item.label.includes("内部补件")));
        const staff = (await readState(worker, "adjuster")).data;
        assert.ok(staff.elapsed.some(item => item.label === `第 ${round} 轮 · 内部补件` && item.actualMs >= 0));
        assert.ok(staff.events.some(event => event.key === "supplied" && event.round === round));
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
    if (id === "quick" && process.env.CLAIM_JOURNEY_CAPTURE_DIR) {
      await customer.screenshot({ path: process.env.CLAIM_JOURNEY_CAPTURE_DIR + "/bill.png" });
    }
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    if (id === "quick") await act(customer, "quickConfirm");
    if (id === "onsite") {
      await act(customer, "billReview", "请核对账单中的扣减依据。");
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

    await act(worker, "payout");
    assert.match((await readState(customer, "customer")).data.bill.payment, /等待回执/);
    await act(worker, "receipt");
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
    for (const milestone of ["reported", "groupCreated", "joined", "welcome", "firstReply", "photoConfirmed", "plan",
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
    await customer.reload();
    await seen(customer, "回访已完成");
    await customer.getByRole("button", { name: "进度与时间 ›", exact: true }).click();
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
      await seen(customer, "企业微信入群邀请");
      const separate = (await readState(customer, "customer")).data;
      assert.notEqual(separate.roomId, roomId);
      assert.equal(separate.events.length, 2);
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
}

async function verifySeries(browser, origin) {
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    try {
      await page.goto(origin + "/demos/chat/");
      await page.getByRole("link", { name: /四幕十二段/ }).click();
      const video = page.locator("video");
      const buttons = page.locator("nav button");
      const mode = page.getByRole("radio", { name: "连播" });
      const playing = id => page.waitForFunction(id => {
        const media = document.querySelector("video");
        return !media.paused && media.readyState >= 2 && media.currentSrc.endsWith(id + ".local.mp4")
          && media.playbackRate === 1 && document.querySelector('[aria-current="true"]').dataset.id === id;
      }, id);
      const finish = () => video.evaluate(v => { v.currentTime = v.duration - .15; });
      assert.equal(await buttons.count(), 12);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
      await page.getByRole("radio", { name: "单段" }).check();
      await buttons.nth(4).click();
      await playing("05");
      await finish();
      await seen(page, "本段已结束");
      assert.equal(await video.evaluate(v => v.ended), true);
      await page.locator("#start").click();
      assert.ok(await mode.isChecked());
      for (let i = 1; i <= 12; i++) {
        await playing(String(i).padStart(2, "0"));
        await finish();
      }
      await seen(page, "已播至最后一段");
      assert.equal(await page.locator("#next").isDisabled(), true);
      await page.locator("#prev").click();
      await playing("11");
      await page.goto(origin + "/demos/claimagent/chat/series.local.html#04");
      assert.equal(await page.locator("[aria-current=true]").getAttribute("data-id"), "04");
      await page.route("**/07.local.mp4", route => route.fulfill({ status: 404 }));
      await buttons.nth(6).click();
      await seen(page, "视频加载失败");
      await page.unroute("**/07.local.mp4");
      await page.locator("#retry").click();
      await playing("07");
      await page.locator("#next").click();
      await playing("08");
      assert.deepEqual(errors, []);
      console.log(width, "十二段切换、单段停止、末段停止、定位与重试通过");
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
    browser = await provider.launch({ headless: true });
    if (existsSync("web/chat/series.local.html")) await verifySeries(browser, origin);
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
