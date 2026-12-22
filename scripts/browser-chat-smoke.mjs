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
const liveOrigin = origin + "/demos/chat/live.html";
let browser;
try {
  browser = await chromium.launch({
    headless: true,
    ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : {}),
  });

  // 1. 完整保留二期模拟验证（三个挂载路径）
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

  // 2. 验证已下线旧版页面返回 404
  for (const retired of ["classic.html", "roadshow.html", "v3-show.html"]) {
    const res = await fetch(`${origin}/demos/chat/${retired}`);
    assert.equal(res.status, 404, `已下线页面 /demos/chat/${retired} 应返回 404，实得 ${res.status}`);
  }
  console.log("已下线页面 classic.html / roadshow.html / v3-show.html 均返回 404");

  // 3. 在 live.html 执行双端实时演练冒烟（客户 393×844 + 同案理赔岗 1440×900）
  const cusCtx = await browser.newContext({ viewport: { width: 393, height: 844 } });
  const cusPage = await cusCtx.newPage();
  const cusErrors = [];
  cusPage.on("pageerror", (e) => cusErrors.push(e.message));

  await cusPage.goto(liveOrigin, { waitUntil: "domcontentloaded" });
  const authReqPromise = cusPage.waitForRequest((req) =>
    req.url().includes("/api/journeys/") && req.method() === "GET");
  await cusPage.getByRole("button", { name: "双人实时对练" }).click();
  const authReq = await authReqPromise;
  const authHeaders = authReq.headers();
  assert.ok(authHeaders["x-claim-token"], "实时对练凭据应使用 x-claim-token 请求头");
  assert.ok(!authHeaders.authorization, "实时对练凭据不能占用 authorization 请求头");
  await cusPage.locator(".phone--customer").waitFor({ state: "visible" });
  console.log("live.html 创建合成群成功，x-claim-token 请求头隔离通过");

  // 客户确认添加 -> 理赔岗建群 -> 客户入群
  const openDetails = async (page, label) => {
    await page.getByRole("button", { name: "更多", exact: true }).first().click();
    await page.getByRole("dialog", { name: "更多功能" }).getByRole("button", { name: label }).click();
  };
  await cusPage.locator('[data-action="contacted"]').click();
  await cusPage.locator('[data-action="contacted"]').waitFor({ state: "hidden" });
  await openDetails(cusPage, "接待详情");
  await cusPage.getByRole("dialog").getByRole("button", { name: "切到企业微信 · 理赔岗" }).click();
  await cusPage.locator(".phone--adjuster").waitFor({ state: "visible" });

  await cusPage.locator('[data-action="groupCreated"]').click();
  await cusPage.locator('[data-action="groupCreated"]').waitFor({ state: "hidden" });
  await openDetails(cusPage, "接待详情");
  await cusPage.getByRole("dialog").getByRole("button", { name: "切到微信 · 客户" }).click();
  await cusPage.locator(".phone--customer").waitFor({ state: "visible" });

  await cusPage.locator('[data-action="joined"]').click();
  await cusPage.locator('[data-action="joined"]').waitFor({ state: "hidden" });

  // 4. 客户 393×844 视口群聊不泄露内部黑名单字段
  const cusStreamText = await cusPage.locator(".stream").innerText();
  assert.doesNotMatch(cusStreamText, /D9_|R5_|R8_|内部估损/);
  console.log("客户 393×844 视口进入群聊，黑名单内部词零泄露");

  // 5. 客户发送合成消息并切换/打开同案理赔岗视角验证可见
  const smokeMsg = "合成冒烟消息：请问照片需要拍哪些角度？";
  await cusPage.locator('[data-tab="chat"]').click();
  const msgDialog = cusPage.getByRole("dialog", { name: "发消息" });
  await msgDialog.getByRole("textbox", { name: "群消息", exact: true }).fill(smokeMsg);
  const talkResPromise = cusPage.waitForResponse((res) =>
    res.url().endsWith("/talk") && res.request().method() === "POST");
  await msgDialog.getByRole("button", { name: "发送", exact: true }).click();
  const talkRes = await talkResPromise;
  assert.equal(talkRes.status(), 200, "客户发送合成消息应返回 200");
  await msgDialog.locator("[data-sent-message-id]").waitFor({ state: "visible" });
  await cusPage.keyboard.press("Escape");
  await msgDialog.waitFor({ state: "hidden" });

  await openDetails(cusPage, "群详情");
  const adjHref = await cusPage.getByRole("dialog").getByRole("link", { name: "在另一窗口打开企业微信 · 理赔岗" }).getAttribute("href");
  assert.ok(adjHref, "群详情应提供同案理赔岗独立入口");

  const adjCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const adjPage = await adjCtx.newPage();
  const adjErrors = [];
  adjPage.on("pageerror", (e) => adjErrors.push(e.message));
  const adjReqPromise = adjPage.waitForRequest((req) =>
    req.url().includes("/api/journeys/") && req.method() === "GET");
  await adjPage.goto(adjHref, { waitUntil: "domcontentloaded" });
  const adjReq = await adjReqPromise;
  assert.ok(adjReq.headers()["x-claim-token"], "理赔岗独立窗口应使用 x-claim-token 请求头");
  assert.ok(!adjReq.headers().authorization, "理赔岗独立窗口不能占用 authorization 请求头");
  await adjPage.locator(".phone--adjuster").waitFor({ state: "visible" });
  await adjPage.locator(".stream", { hasText: smokeMsg }).waitFor({ state: "visible" });
  console.log("客户发送合成消息后，同案理赔岗独立视角可见");

  assert.deepEqual(stageErrors, [], `stageErrors: ${stageErrors.join("; ")}`);
  assert.deepEqual(cusErrors, [], `cusErrors: ${cusErrors.join("; ")}`);
  assert.deepEqual(adjErrors, [], `adjErrors: ${adjErrors.join("; ")}`);
  console.log(`live.html 双端实时演练冒烟通过（Chromium ${browser.version()}，393×844 微信端 + 1440×900 企微端）`);

  await adjCtx.close();
  await cusCtx.close();
  await stageCtx.close();
} finally {
  server.kill();
  await browser?.close();
}
