// 用真实 Chrome 在本机合成十群验证经理、顾问及撤权。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const f = await fixture({ experience: true, improvement: true });
let browser;
try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const manager = await browser.newPage();
  const advisor = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await manager.context().addCookies([{ name: "demoSeat", value: "manager", url: f.base }]);
  await advisor.context().addCookies([{ name: "demoSeat", value: "a01", url: f.base }]);
  await manager.route(url => url.pathname.endsWith("/api/v3/quality") && url.searchParams.get("view") === "manager", route =>
    route.continue({ headers: { ...route.request().headers(), "x-claim-platform-mode": "regular" } }));

  const api = async (who, route, payload, token) => {
    const response = await fetch(new URL("api/" + route, f.base), {
      method: payload ? "POST" : "GET",
      headers: { "content-type": "application/json", cookie: "demoSeat=" + who, ...(token ? { "x-claim-token": token } : {}) },
      body: payload && JSON.stringify(payload),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const { rooms: [room] } = await api("c01", "v3/rooms");
  const issue = async who => (await api(who, "v3/rooms/" + room.roomId + "/session", {})).token;
  const customer = await issue("c01");
  const adjuster = await issue("a01");
  const act = (token, action, extra = {}) => api(token === customer ? "c01" : "a01",
    "journeys/" + room.roomId + "/actions", { action, requestId: crypto.randomUUID(), ...extra }, token);
  const feedback = async () => {
    const state = await act(adjuster, "promise", { seconds: 60 });
    const current = state.promises.find(row => row.sentAt === undefined);
    await act(adjuster, "fulfillPromise", { dueAt: current.dueAt, message: "已核对查勘进度，下一步联系定损人员。" });
  };
  await act(customer, "contacted");
  await act(adjuster, "groupCreated");
  await act(customer, "joined");
  await act(adjuster, "firstReply", { note: "我负责核实查勘安排，再在群里回复下一步。" });
  await feedback();

  await manager.goto(f.base + "manager-workspace.html");
  const panel = manager.locator("#improvement-panel");
  await panel.getByRole("button", { name: "登记并指派给本案顾问" }).waitFor();
  for (const viewport of [{ width: 1920, height: 1080 }, { width: 440, height: 956 }, { width: 390, height: 844 }]) {
    await manager.setViewportSize(viewport);
    const navigation = manager.getByRole("navigation", { name: "管理端快捷查看" });
    const bounds = await navigation.boundingBox();
    assert.ok(bounds && Math.abs(bounds.y + bounds.height - viewport.height) < 1);
    const [cases, experience] = await Promise.all([".manager-cases", "#live > .split"].map(selector => manager.locator(selector).boundingBox()));
    assert.equal(experience.x > cases.x, viewport.width >= 1100);
    assert.equal(await manager.evaluate(() => document.documentElement.scrollWidth), viewport.width);
    await navigation.getByRole("link", { name: "案件与办理证据" }).click();
    assert.equal(new URL(manager.url()).hash, "#flow-title");
  }
  await manager.setViewportSize({ width: 1440, height: 900 });
  assert.equal(await manager.locator("#groups button").count(), 10);
  await panel.getByLabel("按约反馈基线").selectOption({ index: 1 });
  await panel.getByRole("button", { name: "登记并指派给本案顾问" }).click();
  await panel.getByText("服务 · 已指派，待顾问回填", { exact: true }).waitFor();
  await feedback();
  await advisor.goto(f.base + "v3.html");
  await advisor.getByRole("button", { name: /^案件工单/ }).click();
  await advisor.getByRole("heading", { name: "本案整改工单" }).waitFor();
  const evidence = advisor.getByRole("combobox", { name: "整改回填证据" });
  const submit = advisor.getByRole("button", { name: "提交整改回填" });
  await evidence.selectOption({ index: 1 });
  const chosenEvidence = await evidence.inputValue();
  const requests = [];
  const responseReady = Promise.withResolvers();
  const releaseResponse = Promise.withResolvers();
  await advisor.route("**/api/journeys/*/actions", async route => {
    if (route.request().method() !== "POST") return route.fallback();
    const payload = route.request().postDataJSON();
    if (payload?.action !== "reportImprovement") return route.fallback();
    requests.push(payload);
    if (requests.length === 1) return route.fulfill({ status: 503, json: { error: "合成回填暂时失败" } });
    try {
      const response = await route.fetch();
      responseReady.resolve(response.status());
      await releaseResponse.promise;
      await route.fulfill({ response });
    } catch (error) {
      responseReady.reject(error);
      await route.abort().catch(() => {});
    }
  });
  await submit.click();
  await advisor.getByText("合成回填暂时失败", { exact: true }).waitFor();
  assert.equal(await evidence.inputValue(), chosenEvidence);
  const received = advisor.waitForResponse(response => response.request().method() === "POST" &&
    response.url().endsWith("/actions") && response.request().postDataJSON()?.action === "reportImprovement");
  await submit.click();
  try {
    const accepted = await Promise.race([responseReady.promise, received.then(response => response.status())]);
    assert.equal(accepted, 200);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1], requests[0], "结果未知的回填使用原请求与证据");
    await advisor.getByRole("dialog", { name: "案件工单" }).getByRole("button", { name: "关闭" }).click();
    await advisor.getByRole("button", { name: "更多", exact: true }).click();
    await advisor.getByRole("dialog", { name: "更多功能" }).getByRole("button", { name: "群详情" }).click();
    await advisor.getByRole("dialog", { name: "群详情" }).waitFor();
  } finally {
    releaseResponse.resolve();
  }
  assert.ok((await received).ok());
  await panel.getByRole("button", { name: "复验本项整改" }).click();
  await panel.getByText("跟进反馈复验 · 已达标", { exact: true }).waitFor();
  assert.equal(await advisor.getByRole("dialog", { name: "案件工单" }).waitFor({ timeout: 1500 }).then(
    () => true, () => false), false, "迟到回填不应打开已经关闭的工单面板");
  await advisor.getByRole("dialog", { name: "群详情" }).getByRole("button", { name: "关闭" }).click();
  await advisor.getByRole("button", { name: /^案件工单/ }).click();
  await advisor.getByRole("dialog", { name: "案件工单" }).getByText("跟进反馈复验 · 已达标").waitFor();
  assert.equal(await panel.getByText(/^基线 1 \/ 1/).count(), 1);
  assert.equal(await panel.getByText(/^复验 1 \/ 1/).count(), 1);
  f.revokeImprovement();
  const revokedAt = performance.now();
  await panel.waitFor({ state: "hidden", timeout: 6000 });
  assert.equal(await manager.locator("#groups button").count(), 10);
  console.log("Chrome：十群、经理登记指派、同案顾问回填、1/1 同口径复验和撤权通过。撤权界面刷新 " +
    Math.round(performance.now() - revokedAt) + " 毫秒。");
} finally {
  await browser?.close();
  await f.stop();
}
