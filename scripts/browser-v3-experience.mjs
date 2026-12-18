// 在本机合成环境验收逐条前台回执和经理轮询。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const f = await fixture({ experience: true });
const managerBrowser = await chromium.launch({ channel: "chrome", headless: true });
const customerBrowser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const get = async (resource, who, body, token) => {
    const response = await fetch(new URL("api/" + resource, f.base), {
      method: body ? "POST" : "GET",
      headers: { cookie: `demoSeat=${who}`, "content-type": "application/json", ...(token ? { "x-claim-token": token } : {}) },
      body: body && JSON.stringify(body),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const { rooms: [room] } = await get("v3/rooms", "c01");
  const issue = async who => (await get(`v3/rooms/${room.roomId}/session`, who, {})).token;
  const customer = await issue("c01");
  const adjuster = await issue("a01");
  const journey = `journeys/${room.roomId}`;
  const act = (actor, action, data = {}) => get(journey + "/actions", actor === customer ? "c01" : "a01", {
    action, requestId: crypto.randomUUID(), ...data,
  }, actor);
  await act(customer, "contacted");
  await act(adjuster, "groupCreated");
  await act(customer, "joined");
  await act(adjuster, "firstReply", { note: "我负责核实查勘安排，再在群里回复下一步。" });
  await get(journey + "/talk", "c01", { text: "请问理赔进度，还缺哪些资料？示例原话检验", requestId: crypto.randomUUID() }, customer);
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
  assert.equal(await manager.getByText("示例原话检验", { exact: false }).count(), 0);

  const client = await customerBrowser.newPage({ viewport: { width: 390, height: 844 } });
  await client.context().addCookies([{ name: "demoSeat", value: "c01", url: f.base }]);
  // 演练席位只能访问受平台支持的办理路径。
  await client.route(url => url.pathname.includes("/api/journeys/"), route =>
    /\/api\/journeys\/RM-[A-F0-9]{8}(?:\/(?:talk|actions))?$/.test(new URL(route.request().url()).pathname)
      ? route.continue() : route.fulfill({ status: 403 }));
  await client.goto(f.base + "v3.html");
  await client.bringToFront();
  await client.getByRole("button", { name: "查看我的案件", exact: true }).click();
  await client.getByRole("dialog").waitFor();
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
  console.log(`Chrome：十群、客户前台真实展示和撤权清屏通过。逐条回执提交后 ${visibleAfter} 毫秒可见。`);
} finally {
  await Promise.all([managerBrowser.close(), customerBrowser.close()]);
  await f.stop();
}
