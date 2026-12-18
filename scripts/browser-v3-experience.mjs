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

  // 顾问核验材料并显式办结第 1 条补传材料诉求，验证 Chrome 看板 6 秒内实时对账
  const adjSnapshot = await get(journey, "a01", undefined, adjuster);
  const openedBy = adjSnapshot.experienceMaterials.demands[0].openedBy;
  const check = await act(adjuster, "verifyMaterials", { materialsCount: 2 });
  const resolved = await act(adjuster, "resolveMaterialDemand", {
    openedBy, credentialKind: check.credentialKind, credentialId: check.credentialId,
  });
  await manager.getByText(" · 诉求 1 · 已办结 1 · 未办结 0 · 追问 1 · 重开 0", { exact: true }).waitFor({ timeout: 6000 });
  await manager.getByText("客户需求证据", { exact: true }).click();
  await manager.locator('[data-section="customer-needs"]').getByText(/第 1 条（已办结 · 追问 1 次 · 重开 0 次）.*办结凭证/).waitFor();

  // 02 组补拍新证据重开原补传材料诉求，并在 Chrome 看板核对跨案合计
  const { rooms: [room02] } = await get("v3/rooms", "c02");
  const cus02 = await (await get(`v3/rooms/${room02.roomId}/session`, "c02", {})).token;
  const adj02 = await (await get(`v3/rooms/${room02.roomId}/session`, "a02", {})).token;
  const act02 = (actor, action, data = {}) => get(`journeys/${room02.roomId}/actions`, actor === cus02 ? "c02" : "a02", {
    action, requestId: crypto.randomUUID(), ...data,
  }, actor);
  await act02(cus02, "contacted");
  await act02(adj02, "groupCreated");
  await act02(cus02, "joined");
  await act02(adj02, "firstReply", { note: "我负责核对本案材料和照片。" });
  await get(`journeys/${room02.roomId}/talk`, "c02", { text: "还要补传哪些资料？", requestId: crypto.randomUUID() }, cus02);
  const openedBy02 = (await get(`journeys/${room02.roomId}`, "a02", undefined, adj02)).experienceMaterials.demands[0].openedBy;
  const check02 = await act02(adj02, "verifyMaterials", { materialsCount: 1 });
  const resolved02 = await act02(adj02, "resolveMaterialDemand", {
    openedBy: openedBy02, credentialKind: check02.credentialKind, credentialId: check02.credentialId,
  });
  await act02(cus02, "self");
  const samplePhoto = "data:image/gif;base64," + Buffer.from("GIF89a000000").toString("base64");
  await act02(cus02, "photo", { photo: samplePhoto });
  const rephotoReq = crypto.randomUUID();
  await get(`journeys/${room02.roomId}/actions`, "c02", { action: "rephoto", requestId: rephotoReq, photo: samplePhoto }, cus02);
  await act02(adj02, "reopenMaterialDemand", {
    openedBy: openedBy02, resolvedId: resolved02.resolvedId, evidenceKind: "rephoto", evidenceId: rephotoReq,
  });
  await manager.getByText(" · 诉求 2 · 已办结 1 · 未办结 1 · 追问 1 · 重开 1", { exact: true }).waitFor({ timeout: 6000 });
  assert.equal(await manager.getByText(room02.roomId, { exact: false }).count(), 0);
  assert.equal(resolved.ok && resolved02.ok, true);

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
