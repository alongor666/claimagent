// 在本机合成环境验收逐条前台回执、04 组真实点击办结/照片重开和经理轮询。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const f = await fixture({ experience: true, multiSeat04: true });
const managerBrowser = await chromium.launch({ channel: "chrome", headless: true });
const customerBrowser = await chromium.launch({ channel: "chrome", headless: true });
const advisorBrowserA = await chromium.launch({ channel: "chrome", headless: true });
const advisorBrowserB = await chromium.launch({ channel: "chrome", headless: true });
try {
  const req = async (resource, who, body, token, expected = 200) => {
    const response = await fetch(new URL("api/" + resource, f.base), {
      method: body ? "POST" : "GET",
      headers: { cookie: `demoSeat=${who}`, "content-type": "application/json", ...(token ? { "x-claim-token": token } : {}) },
      body: body && JSON.stringify(body),
    });
    const text = await response.text();
    assert.equal(response.status, expected, text);
    return text ? JSON.parse(text) : null;
  };
  const get = (resource, who, body, token) => req(resource, who, body, token, 200);
  const { rooms: [room] } = await get("v3/rooms", "c01");
  const issue = async (roomId, who) => (await get(`v3/rooms/${roomId}/session`, who, {})).token;
  const customer = await issue(room.roomId, "c01");
  const adjuster = await issue(room.roomId, "a01");
  const journey = `journeys/${room.roomId}`;
  const act = (actor, action, data = {}) => get(journey + "/actions", actor === customer ? "c01" : "a01", {
    action, requestId: crypto.randomUUID(), ...data,
  }, actor);
  await act(customer, "contacted");
  await act(adjuster, "groupCreated");
  await act(customer, "joined");
  await act(adjuster, "firstReply", { note: "我负责核实查勘安排，再在群里回复下一步。" });
  await get(journey + "/talk", "c01", { text: "请问理赔进度，还缺哪些资料？示例原话检验", requestId: crypto.randomUUID() }, customer);
  await get(journey + "/talk", "c01", { text: "可不可以给我发补件清单？", requestId: crypto.randomUUID() }, customer);
  const promised = await act(adjuster, "promise", { seconds: 60 });

  const manager = await managerBrowser.newPage();
  await manager.context().addCookies([{ name: "demoSeat", value: "manager", url: f.base }]);
  await manager.route(url => url.pathname.endsWith("/api/v3/quality") && url.searchParams.get("view") === "manager", route =>
    route.continue({ headers: { ...route.request().headers(), "x-claim-platform-mode": "regular" } }));
  await manager.goto(f.base + "manager-workspace.html");
  const metric = manager.getByText("客户逐条已读", { exact: true }).locator("..");
  await metric.getByText("暂无分母", { exact: true }).waitFor();
  assert.equal(await manager.locator("#groups button").count(), 10);
  assert.equal(await manager.getByText("补传材料 · 1 / 1", { exact: true }).count(), 1);
  await manager.getByText(" · 诉求 1 · 已办结 0 · 未办结 1 · 追问 1 · 重开 0", { exact: true }).waitFor();
  assert.equal(await manager.getByText("示例原话检验", { exact: false }).count(), 0);
  assert.equal(await manager.getByText(room.roomId, { exact: false }).count(), 0);

  // 01 组先办结第 1 条补传材料诉求，验证 Chrome 看板 6 秒内实时对账
  const adjSnapshot = await get(journey, "a01", undefined, adjuster);
  const openedBy = adjSnapshot.experienceMaterials.demands[0].openedBy;
  const check = await act(adjuster, "verifyMaterials", { materialsCount: 2 });
  const resolved = await act(adjuster, "resolveMaterialDemand", {
    openedBy, credentialKind: check.credentialKind, credentialId: check.credentialId,
  });
  await manager.getByText(" · 诉求 1 · 已办结 1 · 未办结 0 · 追问 1 · 重开 0", { exact: true }).waitFor({ timeout: 6000 });
  await manager.getByText("客户需求证据", { exact: true }).click();
  await manager.locator('[data-section="customer-needs"]').getByText(/第 1 条（已办结 · 追问 1 次 · 重开 0 次）.*办结凭证/).waitFor();

  // 04 组（quick, rephoto: false）双顾问真实 Chrome 点击：丢响应重试幂等、办结、并发 409、照片两步重开、重复重开拦截、403 清屏
  const { rooms: [room04] } = await get("v3/rooms", "c04");
  const cus04 = await issue(room04.roomId, "c04");
  const adj04 = await issue(room04.roomId, "a04");
  const adj04b = await issue(room04.roomId, "a04b");
  const journey04 = `journeys/${room04.roomId}`;
  const act04 = (actor, who, action, data = {}, expected = 200) => req(journey04 + "/actions", who, {
    action, requestId: crypto.randomUUID(), ...data,
  }, actor, expected);
  await act04(cus04, "c04", "contacted");
  await act04(adj04, "a04", "groupCreated");
  await act04(cus04, "c04", "joined");
  await act04(adj04, "a04", "firstReply", { note: "我负责核对本案材料和照片。" });
  await get(journey04 + "/talk", "c04", { text: "还要补传哪些资料？示例04原话", requestId: crypto.randomUUID() }, cus04);
  await get(journey04 + "/talk", "c04", { text: "可不可以再发一下补件清单？", requestId: crypto.randomUUID() }, cus04);

  let dropWsA = false;
  const openAdvisorOrders = async (browser, seat, setup) => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
    if (setup) await setup(page);
    await page.context().addCookies([{ name: "demoSeat", value: seat, url: f.base }]);
    await page.goto(f.base + "v3.html");
    await page.getByRole("button", { name: /^案件工单/ }).click();
    await page.getByRole("heading", { name: "本案材料诉求核验", exact: true }).waitFor();
    return page;
  };
  const adjPageA = await openAdvisorOrders(advisorBrowserA, "a04", async page => {
    await page.routeWebSocket(/\/ws/, ws => {
      const server = ws.connectToServer();
      server.onMessage(msg => {
        if (!dropWsA) ws.send(msg);
      });
      ws.onMessage(msg => server.send(msg));
    });
  });
  const adjPageB = await openAdvisorOrders(advisorBrowserB, "a04b");

  // 丢响应重试：第一次 verifyMaterials 真实落库但中断回包，第二次点击须复用同一 requestId 且只生成 1 张凭证
  let droppedOnce = false;
  const verifyReqIds = [];
  await adjPageA.route(url => url.pathname.endsWith(`/api/journeys/${room04.roomId}/actions`), async route => {
    const body = route.request().postDataJSON();
    if (body?.action === "verifyMaterials") {
      verifyReqIds.push(body.requestId);
      if (!droppedOnce) {
        droppedOnce = true;
        await route.fetch();
        await route.abort("failed");
        return;
      }
    }
    await route.continue();
  });
  await adjPageA.getByLabel("核验材料项数").selectOption("2");
  await adjPageA.getByRole("button", { name: "登记材料核验凭证", exact: true }).click();
  await adjPageA.waitForFunction(() => Boolean(document.body.innerText.match(/Failed to fetch|网络|失败/) || document.getElementById("toast")?.textContent?.trim()), undefined, { timeout: 5000 });
  await adjPageA.waitForTimeout(150);
  await adjPageA.getByRole("button", { name: "登记材料核验凭证", exact: true }).click();
  await adjPageA.getByRole("button", { name: "办结此材料诉求", exact: true }).waitFor({ timeout: 6000 });
  assert.equal(verifyReqIds.length, 2);
  assert.equal(verifyReqIds[0], verifyReqIds[1]);
  assert.equal(await adjPageA.getByLabel("材料办结凭证").locator("option").count(), 1);
  // 确认 adjPageB 也同步看到办结按钮与凭证，并登记第 2 张核验凭证用于并发冲突 409 验证
  await adjPageB.getByRole("button", { name: "办结此材料诉求", exact: true }).waitFor({ timeout: 6000 });
  await adjPageB.getByLabel("核验材料项数").selectOption("3");
  const verifyBResp = adjPageB.waitForResponse(r => r.url().endsWith("/actions") &&
    r.request().postDataJSON()?.action === "verifyMaterials", { timeout: 6000 });
  await adjPageB.getByRole("button", { name: "登记材料核验凭证", exact: true }).click();
  assert.equal((await verifyBResp).status(), 200);
  const credBBody = await (await verifyBResp).json();
  await adjPageB.waitForFunction(() => document.querySelectorAll('select[aria-label="材料办结凭证"] option').length === 2, undefined, { timeout: 6000 });
  await adjPageA.waitForFunction(() => document.querySelectorAll('select[aria-label="材料办结凭证"] option').length === 2, undefined, { timeout: 6000 });

  // 暂停 adjPageB 的 GET 刷新：adjPageA 用凭证 1 办结，陈旧 adjPageB 用不同凭证 2 并发提交触发真实 409 并自动恢复
  const credBVal = await adjPageB.getByLabel("材料办结凭证").locator("option")
    .filter({ hasText: credBBody.credentialId.slice(0, 12) }).first().getAttribute("value");
  assert.ok(credBVal);
  await adjPageB.getByLabel("材料办结凭证").selectOption(credBVal);
  const credAVal = await adjPageA.getByLabel("材料办结凭证").locator("option").evaluateAll((opts, bId) =>
    opts.map(o => o.getAttribute("value")).find(v => v && !v.includes(bId)), credBBody.credentialId);
  assert.ok(credAVal);
  await adjPageA.getByLabel("材料办结凭证").selectOption(credAVal);
  let holdB = true;
  const heldB = [];
  await adjPageB.route(url => url.pathname.endsWith(`/api/journeys/${room04.roomId}`), async route => {
    if (route.request().method() === "GET" && holdB) {
      await new Promise(resolve => heldB.push(resolve));
    }
    await route.continue();
  });

  // 静默阻断 adjPageA 的 WS 推送，验证 POST 成功后仍由 await reload() 兜底刷新至「已办结」（同时击杀 M4 变异）
  dropWsA = true;
  const resolveRespA = adjPageA.waitForResponse(r => r.url().endsWith("/actions") &&
    r.request().postDataJSON()?.action === "resolveMaterialDemand", { timeout: 6000 });
  await adjPageA.getByRole("button", { name: "办结此材料诉求", exact: true }).click();
  assert.equal((await resolveRespA).status(), 200);
  await adjPageA.locator(".material-demands").getByText("已办结", { exact: true }).waitFor({ timeout: 6000 });
  dropWsA = false;
  assert.equal(await adjPageA.evaluate(() => Boolean(document.querySelector("dialog")?.contains(document.activeElement))), true);
  await manager.getByText(" · 诉求 2 · 已办结 2 · 未办结 0 · 追问 2 · 重开 0", { exact: true }).waitFor({ timeout: 6000 });
  assert.equal(await manager.getByText("示例04原话", { exact: false }).count(), 0);
  assert.equal(await manager.getByText(room04.roomId, { exact: false }).count(), 0);

  const resolveRespB = adjPageB.waitForResponse(r => r.url().endsWith("/actions") &&
    r.request().postDataJSON()?.action === "resolveMaterialDemand", { timeout: 6000 });
  await adjPageB.getByRole("button", { name: "办结此材料诉求", exact: true }).click();
  assert.equal((await resolveRespB).status(), 409);
  holdB = false;
  while (heldB.length) heldB.shift()();
  await adjPageB.locator(".material-demands").getByText("已办结", { exact: true }).waitFor({ timeout: 6000 });

  // 办结后客户在 04 组（quick, rephoto: false）执行 self + photo 上传合成车损照（addPhoto -> customer_media）
  await act04(cus04, "c04", "self");
  const samplePhoto = "data:image/gif;base64," + Buffer.from("GIF89a000000").toString("base64");
  await act04(cus04, "c04", "photo", { photo: samplePhoto });

  // 关闭并重开工单或等刷新后，出现「客户补充照片（登记回执并重开）」，点击自动串联两步接口
  await adjPageA.getByRole("button", { name: "关闭", exact: true }).click();
  await adjPageA.getByRole("button", { name: /^案件工单/ }).click();
  const reopenSelect = adjPageA.getByLabel("材料重开新证据");
  await reopenSelect.waitFor({ timeout: 6000 });
  const sourceValue = await reopenSelect.locator("option").filter({ hasText: "客户补充照片（登记回执并重开）" }).first().getAttribute("value");
  assert.ok(sourceValue, "未展示办结后的客户补充照片重开候选");
  await reopenSelect.selectOption(sourceValue);

  const receiptRespP = adjPageA.waitForResponse(r => r.url().endsWith("/actions") &&
    r.request().postDataJSON()?.action === "recordMaterialReopenReceipt", { timeout: 6000 });
  const reopenRespP = adjPageA.waitForResponse(r => r.url().endsWith("/actions") &&
    r.request().postDataJSON()?.action === "reopenMaterialDemand", { timeout: 6000 });
  await adjPageA.getByRole("button", { name: "凭新证据重开诉求", exact: true }).click();
  const receiptResp = await receiptRespP;
  const reopenResp = await reopenRespP;
  assert.equal(receiptResp.status(), 200);
  assert.equal(reopenResp.status(), 200);
  const receiptBody = await receiptResp.json();
  const reopenBody = await reopenResp.json();
  assert.equal(reopenBody.reopens, 1);
  await adjPageA.locator(".material-demands").getByText("未办结", { exact: true }).waitFor({ timeout: 6000 });
  await adjPageA.locator(".material-demands").getByText(/重开 1 次/).waitFor({ timeout: 6000 });
  await manager.getByText(" · 诉求 2 · 已办结 1 · 未办结 1 · 追问 2 · 重开 1", { exact: true }).waitFor({ timeout: 6000 });
  assert.equal(await manager.getByText(room04.roomId, { exact: false }).count(), 0);
  assert.equal(resolved.ok, true);

  // 重复重开拦截：同参数重放幂等不加计数，同底层照片换 requestId 二次包装返回 409
  const replayReopen = await act04(adj04, "a04", "reopenMaterialDemand", {
    openedBy: reopenBody.openedBy, resolvedId: reopenBody.resolvedId,
    evidenceKind: receiptBody.evidenceKind, evidenceId: receiptBody.evidenceId,
  }, 200);
  assert.equal(replayReopen.idempotent, true);
  assert.equal(replayReopen.reopens, 1);
  const pickedSource = JSON.parse(sourceValue);
  await act04(adj04, "a04", "recordMaterialReopenReceipt", {
    sourceKind: pickedSource.kind, sourceId: pickedSource.id,
  }, 409);

  // 移除次席顾问 a04b 后，adjPageB 点击触发真实 403 并自动退出清屏
  await f.setExtraAdjusters("04", []);
  const revokedRespP = adjPageB.waitForResponse(r => r.url().endsWith("/actions") &&
    r.request().postDataJSON()?.action === "verifyMaterials", { timeout: 6000 });
  await adjPageB.getByRole("button", { name: "登记材料核验凭证", exact: true }).click();
  assert.equal((await revokedRespP).status(), 403);
  await adjPageB.locator(".material-demands").waitFor({ state: "detached", timeout: 6000 });
  assert.equal(await adjPageB.locator(".material-demands").count(), 0);

  const client = await customerBrowser.newPage({ viewport: { width: 390, height: 844 } });
  await client.context().addCookies([{ name: "demoSeat", value: "c01", url: f.base }]);
  // 演练席位只能访问受平台支持的办理路径。
  await client.route(url => url.pathname.includes("/api/journeys/"), route =>
    /\/api\/journeys\/RM-[A-F0-9]{8}(?:\/(?:talk|actions))?$/.test(new URL(route.request().url()).pathname)
      ? route.continue() : route.fulfill({ status: 403 }));
  await client.goto(f.base + "v3.html");
  await client.bringToFront();
  await client.getByRole("button", { name: "更多", exact: true }).click();
  await client.getByRole("dialog", { name: "更多功能" }).getByRole("button", { name: "查看我的案件", exact: true }).click();
  await client.getByRole("dialog", { name: "我的案件" }).waitFor();
  await act(adjuster, "fulfillPromise", { dueAt: promised.promises[0].dueAt, message: "已核对查勘进度，下一步联系定损人员。" });
  await get(journey + "?peek=1", "c01", undefined, customer);
  await client.getByText("跟进反馈：已核对查勘进度，下一步联系定损人员。", { exact: true }).waitFor({ state: "attached" });
  await metric.getByText("0 / 1", { exact: true }).waitFor();
  const receipt = client.waitForResponse(response => response.url().endsWith("/actions") && response.ok() &&
    response.request().postDataJSON()?.action === "confirmExperienceDisplay", { timeout: 8000 });
  await client.getByRole("button", { name: "关闭", exact: true }).click();
  await receipt;
  const confirmedAt = performance.now();
  await metric.getByText("1 / 1", { exact: true }).waitFor({ timeout: 6000 });
  const visibleAfter = Math.round(performance.now() - confirmedAt);
  await manager.getByText("客户前台回执", { exact: true }).click();
  await manager.getByText(/已发送.*已读/).waitFor();
  f.revokeManager();
  await manager.getByText("当前会话无法查看实时管理数据。", { exact: true }).waitFor({ timeout: 6000 });
  assert.equal(await manager.locator("#detail").innerText(), "");
  assert.equal(await manager.locator("#customer-needs-rates li").count(), 0);
  console.log(`Chrome：十群、04 组真实点击办结与照片重开、并发 409、丢响应重试、次席撤权 403 清屏及逐条回执（${visibleAfter} 毫秒）通过。`);
} finally {
  await Promise.all([managerBrowser.close(), customerBrowser.close(), advisorBrowserA.close(), advisorBrowserB.close()]);
  await f.stop();
}
