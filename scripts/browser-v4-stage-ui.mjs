// 管理端和撤权使用本机授权 fixture；镜像的内容变化和延迟由同源合成响应驱动。
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const app = await fixture({ experience: true, scripts: true, liveStage: true });
let browser;
const errors = [];
const sessions = [
  { id: "active-rehearsal", title: "今日合成演练", active: true, cases: [{ pack: "02", title: "倒车碰柱" }, { pack: "03", title: "旧案复演" }] },
  { id: "past-rehearsal", title: "上一场合成演练", active: false, cases: [{ pack: "02", title: "定损说明回放" }] },
];
const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2t8AAAAASUVORK5CYII=", "base64");
const staffHint = "示例岗位依据";

function snapshot(session, pack, version, showPhoto) {
  const open = session === sessions[0].id;
  const asOf = Date.now();
  const messages = [{
    id: "synthetic-msg-" + pack, senderRole: "customer", senderDisplayName: "示例客户", senderStandIn: "real",
    body: open ? "合成说明 " + pack + " 第 " + version + " 轮" : null, createdAt: asOf - 40,
    mediaIds: open && showPhoto ? ["synthetic-photo"] : [], ...(!open && { redactedReason: "retention_expired" }),
  }];
  const pane = { timer: { mode: "idle" }, progress: { closeup: { status: "confirmed", confirmedAt: asOf - 20 } }, messages };
  return { session, pack, asOf, mirror: {
    asOf, batch: session, signature: pack.repeat(32), packId: pack, caseId: "SIM-" + pack, stage: 4,
    stageLabel: "查勘确认", title: "合成演练", customerPane: pane,
    staffPane: { ...pane, internalHints: open ? [{ topic: staffHint, ref: "合成依据编号" }] : [] },
  }, evidence: {
    events: [
      { eventId: "synthetic-event-intake", key: "rephoto", role: "customer", label: "补拍合成近照", at: asOf - 40 },
      { eventId: "synthetic-event-review", key: "photoConfirmed", role: "system", label: "查勘确认", simulatedBy: "后台模拟", at: asOf - 20 },
    ],
    promises: [{ dueAt: asOf + 10000, sentAt: version > 1 ? asOf - 5 : null, onTime: version > 1 }],
    workOrders: [],
  } };
}

try {
  browser = await chromium.launch({ headless: true, ...(process.env.CI ? {} : { channel: "chrome" }) });
  const manager = await browser.newPage({
    viewport: { width: 1440, height: 900 }, extraHTTPHeaders: { "x-claim-platform-mode": "regular" },
  });
  manager.on("pageerror", error => errors.push(error.message));
  manager.setDefaultTimeout(10000);
  await manager.context().addCookies([{ name: "demoSeat", value: "manager", url: app.base }]);
  await manager.goto(app.base + "manager.html");
  await manager.getByText("授权案件 · 实时更新").waitFor();
  assert.ok(Math.abs((await manager.locator("main").boundingBox()).width - (1440 - 120) / 3) <= 1);
  await manager.getByLabel("选择合成案件").selectOption("05");
  await manager.locator("#board-content").getByText("05 组合成演练", { exact: false }).waitFor();
  for (const label of ["案件总览", "客户留痕", "岗位留痕"]) {
    const open = manager.getByRole("button", { name: label, exact: true });
    await open.click();
    const dialog = manager.getByRole("dialog", { name: label });
    await dialog.getByRole("button", { name: "关闭" }).click();
    assert.equal(await open.evaluate(node => node === document.activeElement), true);
  }
  const evidence = manager.getByRole("button", { name: "查看完整证据" });
  await evidence.click();
  await manager.getByRole("dialog").getByText("同案办理时间线").waitFor();
  assert(await manager.locator(".claim-frame-base").evaluate(node => node.inert));
  await manager.keyboard.press("Escape");
  assert.equal(await evidence.evaluate(node => node === document.activeElement), true);
  await manager.setViewportSize({ width: 390, height: 844 });
  assert.deepEqual(await manager.evaluate(() => [document.documentElement.scrollWidth, innerWidth]), [390, 390]);
  await manager.getByRole("link", { name: "管理工作台" }).click();
  await manager.getByRole("heading", { name: "理赔服务管理工作台" }).waitFor();
  await manager.goto(app.base + "manager.html?scriptCase=02#script-panel");
  await manager.waitForURL(/manager-workspace\.html\?scriptCase=02#script-panel$/);
  await manager.goto(app.base + "manager.html");
  await manager.getByText("授权案件 · 实时更新").waitFor();
  await evidence.click();
  await manager.getByRole("dialog").getByText("同案办理时间线").waitFor();
  const managerDenial = manager.waitForResponse(response =>
    new URL(response.url()).searchParams.get("view") === "manager" && response.status() === 403);
  app.revokeManager();
  await managerDenial;
  await manager.getByText("当前会话无权查看管理案件。").waitFor();
  assert.equal(await manager.locator("#board-content .claim-caseboard").count(), 0);
  assert.equal(await manager.locator("dialog[open]").count(), 0);
  assert.equal(await manager.locator("#board-case option").count(), 0);
  await manager.close();

  const stage = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  await stage.context().addCookies([{ name: "demoSeat", value: app.liveStageLogin, url: app.base }]);
  stage.setDefaultTimeout(10000);
  stage.on("pageerror", error => errors.push(error.message));
  const methods = new Set();
  let denied = false;
  let showPhoto = true;
  let version = 1;
  let stall = false;
  let stalledRequests = 0;
  let completeStall;
  const stalledDelivery = new Promise(resolve => { completeStall = resolve; });
  await stage.route("**/api/v4/live-stage/**", async route => {
    const url = new URL(route.request().url());
    methods.add(route.request().method());
    const name = url.pathname.split("/").at(-1);
    if (denied) return route.continue();
    if (name === "sessions") return route.fulfill({ json: { sessions } });
    if (name === "synthetic-photo") return route.fulfill({ contentType: "image/png", body: photo });
    if (name !== "snapshot") return route.fulfill({ status: 404 });
    const session = url.searchParams.get("session");
    const pack = url.searchParams.get("pack");
    const payload = snapshot(session, pack, version, showPhoto);
    if (!stall) return route.fulfill({ json: payload });
    stalledRequests++;
    await wait(3000);
    // 展示租期先过期时，浏览器可以取消这个已发出的请求。
    await route.fulfill({ json: payload }).catch(() => {});
    completeStall();
  });
  const stagePage = await stage.goto(app.base + "v4-live-stage.html?session=active-rehearsal&pack=02");
  assert.equal(stagePage.status(), 200);
  const chooseSession = stage.getByLabel("场次", { exact: true });
  const choosePack = stage.getByLabel("案件", { exact: true });
  const confirm = stage.getByRole("button", { name: "确认同案并展示" });
  const grid = stage.locator(".claim-live-grid");
  await confirm.waitFor();
  await stage.waitForFunction(() => !document.querySelector(".claim-live-toolbar button").disabled);
  await confirm.click();
  await grid.waitFor();
  const toggle = stage.locator(".claim-live-toggle");
  const chrome = stage.locator(".claim-live-chrome");
  assert.equal(await chrome.isVisible(), false);
  assert.equal(await toggle.isVisible(), true);
  const panes = ["customer", "desk", "manager"].map(role => grid.locator("[data-pane='" + role + "']"));
  const boxes = await Promise.all(panes.map(pane => pane.boundingBox()));
  const stageTopbarH = await stage.evaluate(() => (
    document.body.classList.contains("has-codex-shell")
      ? (parseFloat(getComputedStyle(document.body).getPropertyValue("--ca-shell-topbar-h")) || 36)
      : 0
  ));
  for (const box of boxes) {
    assert.ok(Math.abs(box.width - (1600 - 120) / 3) <= 1, JSON.stringify(box));
    assert.ok(Math.abs(box.height - (1000 - stageTopbarH - 60)) <= 1, JSON.stringify({ box, stageTopbarH }));
  }
  assert.ok(boxes[1].x > boxes[0].x + boxes[0].width);
  assert.ok(boxes[2].x > boxes[1].x + boxes[1].width);
  for (const pane of panes.slice(0, 2)) await pane.getByText("合成说明 02 第 1 轮").waitFor();
  const managerPane = panes[2];
  await managerPane.getByText("等待反馈", { exact: true }).waitFor();
  await managerPane.locator('[data-event="rephoto"][data-evidence-id="synthetic-event-intake"]').waitFor();
  for (const [index, label] of [[0, "资料与进度"], [1, "案件与工具"], [2, "案件总览"], [2, "客户留痕"], [2, "岗位留痕"]]) {
    const trigger = panes[index].getByRole("button", { name: label, exact: true });
    await trigger.click();
    const dialog = panes[index].getByRole("dialog", { name: label });
    const hint = dialog.getByText(staffHint, { exact: false });
    if (index === 1) await hint.waitFor();
    else assert.equal(await hint.count(), 0, "岗位依据不得进入客户或管理面板");
    await dialog.getByRole("button", { name: "关闭" }).click();
    assert.equal(await trigger.evaluate(node => node === document.activeElement), true);
  }

  await panes[0].getByRole("button", { name: "查看已核验的合成影像" }).click();
  await panes[0].getByRole("dialog").getByAltText("已核验的合成影像").waitFor();
  for (const [index, pane] of panes.entries()) {
    assert.equal(await pane.locator(".claim-frame-base").evaluate(node => node.inert), index === 0);
  }
  await managerPane.getByRole("button", { name: "查看完整证据" }).click();
  await managerPane.getByRole("dialog").getByText("同案办理时间线").waitFor();
  version = 2;
  await managerPane.getByRole("dialog").getByText("按约发送", { exact: true }).waitFor({ timeout: 6000 });
  await managerPane.getByRole("dialog").getByRole("button", { name: "关闭" }).click();
  showPhoto = false;
  await panes[0].getByRole("dialog").waitFor({ state: "hidden" });
  assert.equal(await panes[0].getByRole("button", { name: "查看已核验的合成影像" }).count(), 0);

  await toggle.click();
  assert.equal(await chrome.isVisible(), true);
  await stage.keyboard.press("Escape");
  assert.equal(await chrome.isVisible(), false);
  await toggle.click();
  await choosePack.selectOption("03");
  await grid.waitFor({ state: "hidden" });
  assert.equal(await chrome.isVisible(), true);
  assert.equal(await stage.getByText("合成说明 02 第 2 轮").count(), 0);
  await confirm.click();
  await panes[0].getByText("合成说明 03 第 2 轮").waitFor();
  assert.equal(await chrome.isVisible(), false);
  await toggle.click();
  await chooseSession.selectOption("past-rehearsal");
  await grid.waitFor({ state: "hidden" });
  await confirm.click();
  await panes[0].getByText("原话保留期限已过").waitFor();
  const completeEvidence = managerPane.getByRole("button", { name: "查看完整证据" });
  await completeEvidence.click();
  await managerPane.getByRole("dialog").getByText("同案办理时间线").waitFor();

  stall = true;
  await grid.waitFor({ state: "hidden", timeout: 6000 });
  assert.ok(stalledRequests > 0);
  await stalledDelivery;
  assert.equal(await stage.getByText("原话保留期限已过").count(), 0);
  assert.equal(await grid.locator("dialog[open]").count(), 0);
  assert.equal(await grid.getByText("同案办理时间线").count(), 0);
  stall = false;
  await stage.waitForFunction(() => !document.querySelector(".claim-live-toolbar button").disabled);
  await confirm.click();
  await grid.waitFor();
  await completeEvidence.click();
  const stageDenial = stage.waitForResponse(response =>
    new URL(response.url()).pathname.endsWith("/live-stage/sessions") && response.status() === 403);
  denied = true;
  app.revokeLiveStage();
  await stageDenial;
  await grid.waitFor({ state: "hidden", timeout: 6000 });
  await stage.getByRole("status").filter({ hasText: "当前会话没有项目超管权限" }).waitFor();
  assert.equal(await chooseSession.locator("option").count(), 0);
  assert.equal(await choosePack.locator("option").count(), 0);
  assert.equal(await grid.locator("dialog[open]").count(), 0);
  assert.deepEqual([...methods], ["GET"]);
  assert.deepEqual(errors, []);
  console.log("管理端手机单栏、授权案切换、管理工作台兼容与撤权清屏均通过");
  console.log("三栏比例、同案回执刷新、单栏焦点隔离、媒体撤回、切场切案、旧响应清屏与只读请求均通过");
} finally {
  await browser?.close();
  await app.stop();
}
