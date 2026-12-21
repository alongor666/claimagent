import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { chromium } from "playwright";

// 独立临时端口和内存库，按需复用与部署相同的聊天挂载前缀。
async function startService(basePath) {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  probe.close();
  await once(probe, "close");

  const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      BASE_PATH: basePath,
      CHAT_BASE_PATH: "/demos/chat",
      DB_PATH: ":memory:",
      CLAIM_ENV: "demo",
      BUSINESS_TIMEZONE: "Asia/Shanghai",
      DEEPSEEK_API_KEY: "",
    },
    stdio: ["ignore", "pipe", "inherit"],
    timeout: 60_000,
  });

  try {
    const [line] = await Promise.race([
      once(server.stdout, "data"),
      once(server, "exit").then(([code]) => {
        throw new Error(`服务提前退出（${code}）`);
      }),
    ]);
    const origin = `http://127.0.0.1:${port}`;
    assert.ok(line.toString().includes(origin), "服务启动地址异常");
    return { server, origin };
  } catch (error) {
    server.kill();
    throw error;
  }
}

async function verifySimulation(page, origin, root) {
  await page.goto(origin + root);
  await page.locator("#open-simulator").click();
  const panel = page.locator("#simulator");
  const tabs = panel.locator(".sim-switch button");
  for (let i = 0; i < 4; i++) {
    await tabs.nth(i).click();
    await panel.locator('[data-kind="risk"]').first().click();
    assert.ok(await panel.locator("#sim-block").isVisible());
    assert.ok((await panel.locator("#sim-next").innerText()).trim());
    const reason = await panel.locator("#sim-block").innerText();
    await tabs.nth((i + 1) % 4).click();
    await tabs.nth(i).click();
    await panel.locator("#sim-block").waitFor({ state: "visible" });
    assert.equal(await panel.locator("#sim-block").innerText(), reason);
    const advance = panel.locator('[data-kind="primary"]');
    for (let count = 0; count < 20 && await advance.count(); count++) await advance.first().click();
    assert.equal(await tabs.nth(i).getAttribute("data-status"), "已完成");
    assert.ok(await panel.locator("li").count() > 1);
    await panel.locator("#sim-reset").click();
    await panel.getByText("尚无操作", { exact: true }).waitFor();
  }
  await verifyIntake(panel);
  await verifyRevokedNotice(page, panel);
  await page.keyboard.press("Escape");
  assert.ok(await panel.isHidden());
  console.log(root + " 二期四个合成场景：阻断、切换保持、恢复、完成、重置和撤权重开通过");
}

async function verifyIntake(panel) {
  const tabs = panel.locator(".sim-switch button");
  const act = id => panel.locator('[data-action="' + id + '"]').click();
  const fact = panel.locator("dl");
  await tabs.nth(3).click();
  for (const port of ["identity", "message", "claim", "gateway", "clock"]) {
    await act(port);
    assert.match(await fact.innerText(), /拒绝启动/);
    assert.equal(await panel.locator('[data-action="assembly"]').count(), 0);
    await act("recover-" + port);
  }
  await act("assembly");
  assert.match(await fact.innerText(), /正式接入待授权和联验/);
  await act("assign");
  await act("outside");
  assert.match(await panel.locator("#sim-block").innerText(), /未读取另一合成案/);
  await act("recover-outside");
  await act("draft");
  await act("observer");
  assert.match(await panel.locator("#sim-block").innerText(), /观察席只能查看回执/);
  await act("recover-observer");
  await act("stale");
  assert.match(await panel.locator("#sim-block").innerText(), /原提案已过期/);
  assert.equal(await panel.locator('[data-action="review"]').count(), 0);
  await act("recover-stale");
  await act("draft");
  assert.match(await fact.innerText(), /本案合成提案 2/);
  await act("review");
  await act("receipt");

  await tabs.nth(1).click();
  for (const id of ["choose", "appointment", "inspect-handoff", "observer-write"]) await act(id);
  assert.match(await panel.locator("#sim-block").innerText(), /只有读取权限/);
  await act("view-shop");
  assert.match(await fact.innerText(), /维修预约/);
  await act("read-other-batch");
  assert.equal(await fact.innerText(), "");
  await act("back-to-repair");
  await act("disable");
  await act("phone");
  assert.match(await fact.innerText(), /电话/);

  await tabs.nth(2).click();
  await act("inspect");
  const play = panel.getByRole("button", { name: "试听合成语音" });
  assert.equal(await play.count(), 0);
  await act("audio-consent");
  assert.ok(await play.isVisible());
  await act("audio-timeout");
  assert.equal(await play.count(), 0);
  await act("recover");
  assert.match(await fact.innerText(), /刚才点错了/);
  await act("audio-revoke");
  assert.doesNotMatch(await panel.innerText(), /刚才点错了/);
  assert.equal(await play.count(), 0);
}

async function verifyRevokedNotice(page, panel) {
  const opener = page.locator("#open-simulator");
  const preview = panel.getByText("「已收到您的合成报案，理赔管家会在群内跟进。」", { exact: true });
  const send = panel.getByRole("button", { name: "确认并模拟发送", exact: true });
  const act = id => panel.locator('[data-action="' + id + '"]').click();

  await panel.getByRole("button", { name: /报案与企微/ }).click();
  for (const id of ["web", "policy", "report", "contact", "group", "draft", "send"]) await act(id);
  await preview.waitFor({ state: "visible" });
  assert.ok(await send.isVisible());
  await act("revoked");

  async function assertRevoked() {
    const block = panel.locator("#sim-block");
    await block.waitFor({ state: "visible" });
    assert.match(await block.innerText(), /草稿已清除，未发送/);
    assert.match(await panel.locator("#sim-next").innerText(), /重新核验群成员/);
    assert.equal(await preview.count(), 0);
    assert.equal(await send.count(), 0);
  }
  await assertRevoked();
  await page.keyboard.press("Escape");
  await panel.waitFor({ state: "hidden" });
  await opener.click();
  await assertRevoked();

  await act("recover");
  await panel.getByText("核对入群事件", { exact: true }).waitFor({ state: "visible" });
  assert.equal(await preview.count(), 0);
  assert.equal(await send.count(), 0);
  await act("draft");
  await act("send");
  await preview.waitFor({ state: "visible" });
  await send.click();
  await panel.getByText("M-02 · 已发送，送达未知", { exact: true }).waitFor({ state: "visible" });
}

const { server, origin } = await startService("");
const chatOrigin = origin + "/demos/chat/classic.html";
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });

  // 1. 通过大厅创建专项群并进入同屏双端演练台
  const stageCtx = await browser.newContext({ viewport: { width: 1440, height: 920 } });
  const stagePage = await stageCtx.newPage();
  const stageErrors = [];
  stagePage.on("pageerror", (e) => stageErrors.push(e.message));
  await verifySimulation(stagePage, origin, "/chat/");
  const deployed = await startService("/demos/claimagent");
  try {
    for (const root of ["/demos/chat/", "/demos/claimagent/chat/"]) {
      await verifySimulation(stagePage, deployed.origin, root);
    }
  } finally {
    deployed.server.kill();
  }
  await stagePage.goto(chatOrigin);
  await stagePage.locator('[data-launch-scenario="C-DAY-001"]').click();
  await stagePage.waitForURL(/view=stage/);
  await stagePage.locator(".stage-code").waitFor({ state: "visible" });
  const codeBanner = await stagePage.locator(".stage-code").innerText();
  const match = codeBanner.match(/客户口令：([A-Z0-9]{6})/);
  assert.ok(match, `未找到 6 位客户口令：${codeBanner}`);
  const customerJoinCode = match[1];
  console.log("同屏演练台加载成功，已签发客户口令");

  // 2. 独立浏览器上下文 A：理赔岗（企业微信桌面端 1440×900）
  const adjUrl = await stagePage.getByRole("link", { name: "新窗口开理赔岗企微端" }).getAttribute("href");
  const adjCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const adjPage = await adjCtx.newPage();
  const adjErrors = [];
  adjPage.on("pageerror", (e) => adjErrors.push(e.message));
  const adjusterMessage = new Promise((resolve) => {
    adjPage.on("websocket", (socket) => {
      if (socket.url().endsWith("/ws")) socket.on("framereceived", resolve);
    });
  });
  await adjPage.goto(adjUrl);
  await adjPage.locator(".role-shell--adjuster").waitFor({ state: "visible" });

  // 3. 独立浏览器上下文 B：客户（个人微信手机视口 393×844，凭扫码直达链接入群）
  const cusCtx = await browser.newContext({ viewport: { width: 393, height: 844 } });
  const cusPage = await cusCtx.newPage();
  const cusErrors = [];
  cusPage.on("pageerror", (e) => cusErrors.push(e.message));
  const snapshotRequest = cusPage.waitForRequest((req) => req.url().endsWith("/snapshot"));
  await cusPage.goto(`${chatOrigin}?join=${customerJoinCode}`);
  await cusPage.locator(".role-shell--customer").waitFor({ state: "visible" });
  const snapshotHeaders = (await snapshotRequest).headers();
  assert.ok(snapshotHeaders["x-claim-token"], "专项群角色凭据应使用专用请求头");
  assert.ok(!snapshotHeaders.authorization, "专项群角色凭据不能抢占网关的登录会话");
  assert.ok(!cusPage.url().includes("join="), "口令应从地址栏清除");

  // 4. 客户侧绝不能看到内部规则号或估损金额
  const cusInitText = await cusPage.locator(".stream").innerText();
  assert.match(cusInitText, /专属理赔服务群已建立/);
  assert.doesNotMatch(cusInitText, /D9_|R5_|R8_|3,200|内部估损/);
  console.log("客户微信端初始化通过，黑名单信息完全不可见");

  // 5. 客户点击「自愿线上自助拍照」-> 实时同步到理赔岗企微端
  await cusPage.locator('[data-card-action="consent_self_service"]').first().click();
  await cusPage.locator(".claim-card-title", { hasText: "已为您开启极速线上自助通道" }).waitFor({ state: "visible" });
  await adjPage.locator(".claim-card-title", { hasText: "客户意愿变更 → 重分流" }).waitFor({ state: "visible" });
  assert.match(String((await adjusterMessage).payload), /room-changed/);
  console.log("客户切换自助意愿 → 理赔岗 WebSocket 实时收到重分流卡");

  // 6. 客户提交「相册导入」合成查勘照 -> 触发 R8 后台红牌 + L2 中性草稿
  await cusPage.getByLabel("上传查勘照片").click();
  await cusPage.getByLabel("照片来源").selectOption("gallery");
  await cusPage.getByRole("button", { name: "一键生成合成车损照并提交" }).click();
  await adjPage.locator(".claim-card-title", { hasText: "影像防伪告警：R8_IMAGE_SOURCE" }).waitFor({ state: "visible" });
  await adjPage.locator(".draft-item").first().waitFor({ state: "visible" });
  console.log("客户提交相册旧图 → 理赔岗实时收到 R8 红牌告警与 L2 中性草稿");

  // 7. 改写响应送达前用另一条同案消息触发真实 WS 刷新，确保预览出现于当前草稿卡。
  const editor = adjPage.locator(".draft-editor").first();
  const originalDraft = await editor.inputValue();
  const warmer = adjPage.getByRole("button", { name: "AI 更温和" }).first();
  let rewriteStatus = Promise.withResolvers();
  let releaseRewrite = Promise.withResolvers();
  const releaseFollowups = Promise.withResolvers();
  const syntheticMessage = "合成时序核验，先刷新一次。";
  const rewritePath = "**/rewrite";
  const snapshotPath = "**/snapshot";
  let refreshed = false;
  const holdRewrite = async route => {
    const status = rewriteStatus;
    const release = releaseRewrite;
    try {
      const response = await route.fetch();
      status.resolve(response.status());
      await release.promise;
      await route.fulfill({ response });
    } catch (error) {
      status.reject(error);
    }
  };
  const holdFollowups = async route => {
    if (refreshed) {
      await releaseFollowups.promise;
      return route.continue();
    }
    const response = await route.fetch();
    const snapshot = await response.json();
    refreshed = snapshot.messages.some(message => message.body === syntheticMessage);
    return route.fulfill({ response });
  };
  await adjPage.route(rewritePath, holdRewrite);
  await adjPage.route(snapshotPath, holdFollowups);
  await adjPage.evaluate(() => document.addEventListener("click", event => {
    window.originalRewriteCard = event.target.closest(".draft-item");
  }, { capture: true, once: true }));
  const applyRewrite = adjPage.getByRole("button", { name: "替换草稿" });
  try {
    await warmer.click();
    assert.equal(await rewriteStatus.promise, 200);
    await cusPage.getByLabel("客户输入消息").fill(syntheticMessage);
    await cusPage.locator(".role-shell--customer .composer-send").click();
    await adjPage.locator(".bubble-text", { hasText: syntheticMessage }).waitFor({ state: "visible" });
    await adjPage.waitForFunction(() => window.originalRewriteCard && !window.originalRewriteCard.isConnected,
      undefined, { timeout: 5000 });
    releaseRewrite.resolve();
    await applyRewrite.click({ timeout: 5000 });
  } finally {
    releaseRewrite.resolve();
    releaseFollowups.resolve();
  }
  await adjPage.unroute(snapshotPath, holdFollowups);
  assert.match(await editor.inputValue(), /非常理解您的心情/);

  // 恢复原文同时取消尚未送达的预览，迟到响应不得重新打开。
  rewriteStatus = Promise.withResolvers();
  releaseRewrite = Promise.withResolvers();
  await adjPage.evaluate(() => document.addEventListener("click", event => {
    window.pendingRewriteButton = event.target;
  }, { capture: true, once: true }));
  try {
    await adjPage.getByRole("button", { name: "AI 更专业" }).first().click();
    assert.equal(await rewriteStatus.promise, 200);
    await adjPage.getByRole("button", { name: "恢复原文" }).click();
    assert.equal(await editor.inputValue(), originalDraft);
  } finally {
    releaseRewrite.resolve();
  }
  await adjPage.waitForFunction(() => window.pendingRewriteButton && !window.pendingRewriteButton.disabled,
    undefined, { timeout: 5000 });
  assert.equal(await applyRewrite.count(), 0, "已撤回的预览不接受迟到改写");
  await adjPage.unroute(rewritePath, holdRewrite);
  await warmer.click();
  await applyRewrite.click();
  await adjPage.getByRole("button", { name: "确认发给客户" }).first().click();
  await cusPage.locator(".bubble-text", { hasText: "非常理解您的心情" }).waitFor({ state: "visible" });
  console.log("理赔岗 AI 改写并确认 L2 草稿 → 客户微信端实时收到");

  // 8. 理赔岗直接输入含「骗保」的违规文案 -> 被对客边界过滤器原位拦截
  await adjPage.getByLabel("理赔岗输入消息").fill("系统判定您涉嫌骗保");
  await adjPage.locator(".role-shell--adjuster .composer-send").click();
  await adjPage.locator(".send-feedback", { hasText: "对客边界过滤器拦截" }).waitFor({ state: "visible" });
  const cusTextAfterBlock = await cusPage.locator(".stream").innerText();
  assert.doesNotMatch(cusTextAfterBlock, /骗保/);
  console.log("理赔岗违规外发被对客过滤器拦截，客户侧零泄露");

  // 9. 理赔岗通过 @Agent 提及呼出 @维修Agent 执行 R9 低碳核价，再核损通过下发正式电子定损单
  await adjPage.getByLabel("理赔岗输入消息").fill("@");
  await adjPage.locator(".agent-option", { hasText: "@维修Agent" }).click();
  await adjPage.getByLabel("理赔岗输入消息").fill("核查前杠是否满足低碳修复");
  await adjPage.locator(".role-shell--adjuster .composer-send").click();
  await adjPage.locator(".claim-card-title", { hasText: "维修 Agent 核价结论" }).waitFor({ state: "visible" });

  await adjPage.locator('[data-cockpit-action="r4-approve"]').click();
  await cusPage.locator(".claim-card-title", { hasText: "正式电子定损单（已核损通过）" }).waitFor({ state: "visible" });
  console.log("R9 低碳核价与 R4 核损放行推送正式电子定损单通过");

  await adjPage.locator('[data-cockpit-action="payout"]').click();
  await cusPage.locator(".claim-card-title", { hasText: "赔款到账播报" }).waitFor({ state: "visible" });
  console.log("赔款播报到达客户，案件结案");

  assert.deepEqual(stageErrors, [], `stageErrors: ${stageErrors.join("; ")}`);
  assert.deepEqual(adjErrors, [], `adjErrors: ${adjErrors.join("; ")}`);
  assert.deepEqual(cusErrors, [], `cusErrors: ${cusErrors.join("; ")}`);
  console.log(`双端真实浏览器全流程验收通过（Chromium ${browser.version()}，393×844 微信端 + 1440×900 企微端）`);

  await cusCtx.close();
  await adjCtx.close();
  await stageCtx.close();
} finally {
  server.kill();
  await browser?.close();
}
