// 用实际 Chrome 会话窗口及本机合成案件核对话术岗位与当前发布版本。
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const f = await fixture({ experience: true, scripts: true });
const alias = f.base.replace("/demos/chat/", "/demos/claimagent/chat/");
let browser;
try {
  const tool = async (id, payload, { base = f.base, mode = "regular", status = 200 } = {}) => {
    const response = await fetch(new URL("api/v3/quality?view=script", base), {
      method: payload ? "POST" : "GET",
      headers: { ...(id ? { cookie: "demoSeat=" + id } : {}),
        "x-claim-platform-mode": mode, "x-claim-script": "1", "content-type": "application/json" },
      body: payload && JSON.stringify(payload),
    });
    const data = await response.json();
    if (Array.isArray(status)) assert.ok(status.includes(response.status), JSON.stringify(data));
    else assert.equal(response.status, status, JSON.stringify(data));
    assert.equal(response.headers.get("cache-control"), "no-store");
    return data;
  };
  const caseFor = async (id, base = f.base) => (await tool(id, undefined, { base })).cases.find(row => row.id === "01");
  const api = async (who, route, payload, token) => {
    const response = await fetch(new URL("api/" + route, f.base), {
      method: payload ? "POST" : "GET",
      headers: { cookie: "demoSeat=" + who, "content-type": "application/json", ...(token ? { "x-claim-token": token } : {}) },
      body: payload && JSON.stringify(payload),
    });
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  };
  const { rooms: [room] } = await api("c01", "v3/rooms");
  const customer = (await api("c01", "v3/rooms/" + room.roomId + "/session", {})).token;
  const advisor = (await api("a01", "v3/rooms/" + room.roomId + "/session", {})).token;
  const act = (who, action, extra = {}) => api(who, "journeys/" + room.roomId + "/actions",
    { action, requestId: crypto.randomUUID(), ...extra }, who === "c01" ? customer : advisor);
  await act("c01", "contacted");
  await act("a01", "groupCreated");
  await act("c01", "joined");
  await act("a01", "firstReply", { note: "我负责核实查勘安排，再在群里回复下一步。" });
  const state = await act("a01", "promise", { seconds: 60 });
  await act("a01", "fulfillPromise", { dueAt: state.promises[0].dueAt, message: "已核对查勘进度，下一步联系定损人员。" });

  await tool("", undefined, { status: 401 });
  await tool("a01", undefined, { status: 401 });
  await tool("simulator", undefined, { status: 401 });
  await tool("publisher", undefined, { mode: "experience", status: 403 });
  await tool("manager", undefined, { status: 403 });
  const regular = (await tool("business")).cases;
  assert.equal(regular.length, 9);
  assert.deepEqual((await tool("other", undefined, { base: alias })).cases.map(item => item.id), ["10"]);
  assert.equal((await tool("publisher")).announcement.status, "待发布");
  f.recordScriptNotice();
  assert.equal((await tool("publisher")).announcement.receiptRef, "fixture-notice");
  assert.equal((await tool("publisher")).announcement.status, "已发布");
  const initial = await caseFor("proposer");
  assert.ok(initial.evidence.length);
  const payload = (action, revision, version, extra = {}) => ({
    action, caseId: "01", requestId: crypto.randomUUID(), revision, version, reason: "核对合成案内证据", ...extra,
  });
  const example = { stage: "progress", evidenceId: initial.evidence[0].id,
    condition: "查勘进度待进一步核实", wording: "我会核对当前办理环节，并向您说明下一步安排。" };
  await tool("business", payload("propose", initial.revision, undefined, example), { status: 403 });
  await tool("other", payload("propose", initial.revision, undefined, example), { status: 403 });
  await tool("proposer", payload("propose", initial.revision, undefined, { ...example, evidenceId: "b".repeat(64) }), { status: 404 });

  browser = await chromium.launch({ channel: "chrome", headless: true });
  const orders = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await orders.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(f.base).origin });
  await orders.context().addCookies([{ name: "demoSeat", value: "a01", url: f.base }]);
  await orders.goto(f.base + "v3.html");
  await orders.getByRole("button", { name: /^案件工单/ }).click();
  await orders.getByRole("button", { name: "复制本案话术入口" }).click();
  await orders.getByText("已复制。在普通平台账号窗口打开即可。", { exact: true }).waitFor();
  const caseAddress = await orders.evaluate(() => navigator.clipboard.readText());
  assert.equal(caseAddress, new URL("manager.html?scriptCase=01#script-panel", f.base).href);
  const open = async (id, base, address = base + "manager-workspace.html", fromCenter = false) => {
    const page = await browser.newPage();
    await page.context().addCookies([{ name: "demoSeat", value: id, url: base }]);
    await page.route(url => url.pathname.endsWith("/api/v3/quality"),
      route => route.continue({ headers: { ...route.request().headers(), "x-claim-platform-mode": "regular" } }));
    await page.goto(address);
    if (fromCenter) {
      await page.getByRole("link", { name: /打开实时管理看板/ }).click();
      await page.getByText("当前会话无权查看管理案件。", { exact: true }).waitFor();
      await page.locator('a[href="manager-workspace.html"]').click();
    }
    await page.locator("#script-panel").waitFor();
    return page;
  };
  const proposer = await open("proposer", f.base, caseAddress);
  const business = await open("business", alias, alias + "index.html", true);
  const compliance = await open("compliance", f.base);
  const publisher = await open("publisher", alias);
  const propose = proposer.locator("#script-proposal");
  await propose.getByLabel("合成证据").selectOption(example.evidenceId);
  await propose.getByLabel("适用条件").fill(example.condition);
  await propose.getByLabel("候选话术").fill(example.wording);
  await propose.locator('[data-script-action="propose"]').click();
  await proposer.locator("#script-versions").getByText(example.wording, { exact: true }).waitFor();
  const first = (await caseFor("business")).versions[0].id;
  const pending = await caseFor("proposer");
  assert.equal(pending.suggestion, null);
  await tool("proposer", payload("adopt", pending.revision, first), { status: 409 });
  await tool("publisher", payload("publish", (await caseFor("publisher")).revision, first), { status: 409 });

  const press = async (page, version, action) => {
    const card = page.locator(`[data-script-version="${version}"]`);
    await card.getByLabel("操作理由").fill("核对合成案件和当前版本");
    await card.locator(`[data-script-action="${action}"]`).click();
  };
  await press(business, first, "business");
  await business.locator(`[data-script-version="${first}"]`).getByText(/业务审核：通过/).waitFor();
  await compliance.locator(`[data-script-version="${first}"]`).getByText(/业务审核：通过/).waitFor();
  await press(compliance, first, "compliance");
  await compliance.locator(`[data-script-version="${first}"]`).getByText(/合规审核：通过/).waitFor();
  await press(publisher, first, "publish");
  await publisher.locator(`[data-script-version="${first}"]`).getByText("当前生效", { exact: true }).waitFor();
  await proposer.locator('#script-suggestion [data-script-action="adopt"]').click();
  await proposer.getByText("已核验，可在原案件工单中人工使用。", { exact: true }).waitFor();

  const current = async who => (await caseFor(who)).revision;
  const proposeTwo = await tool("proposer", payload("propose", await current("proposer"), undefined,
    { ...example, wording: "下一步由我核对查勘安排，确认后向您反馈。" }));
  const second = proposeTwo.id;
  const businessInput = payload("business", await current("business"), second);
  await tool("business", businessInput);
  assert.equal((await tool("business", businessInput)).id, second);
  await tool("business", { ...businessInput, reason: "修改重复操作的理由" }, { status: 409 });
  await tool("compliance", payload("compliance", await current("compliance"), second));
  const competingRevision = await current("publisher");
  const turn = payload("publish", competingRevision, second);
  const race = await Promise.all([tool("publisher", turn, { status: [200, 409] }),
    tool("publisher", payload("publish", competingRevision, second), { status: [200, 409] })]);
  assert.equal(race.filter(result => result.id === second).length, 1);
  assert.equal(race.filter(result => result.error).length, 1);
  await tool("publisher", payload("withdraw", competingRevision, first), { status: 409 });
  await tool("publisher", payload("withdraw", await current("publisher"), second));
  const withdrawn = await caseFor("proposer");
  assert.equal(withdrawn.suggestion, null);
  assert.equal(withdrawn.versions.find(item => item.id === second).status, "已撤回");
  await tool("proposer", payload("adopt", withdrawn.revision, second), { status: 409 });
  await tool("publisher", payload("restore", await current("publisher"), first));
  const restored = await caseFor("proposer");
  assert.equal(restored.suggestion.version, first);
  await tool("proposer", payload("adopt", restored.revision, second), { status: 409 });
  await tool("publisher", payload("restore", await current("publisher"), second), { status: 409 });

  const adopt = payload("adopt", await current("proposer"), first);
  await tool("proposer", adopt);
  f.configureScripts(2, "successor");
  await tool("business", undefined, { status: 403 });
  assert.equal((await caseFor("proposer")).suggestion, null);
  await tool("proposer", adopt, { status: 409 });
  await tool("publisher", payload("restore", await current("publisher"), first), { status: 409 });
  await tool("successor", payload("business", await current("successor"), first));
  await tool("compliance", payload("compliance", await current("compliance"), first));
  await tool("publisher", payload("restore", await current("publisher"), first));
  assert.equal((await caseFor("proposer")).suggestion.version, first);
  f.configureScripts(3, "successor", { seat: { "01": "wrong-seat-fixture" } });
  assert.equal(await caseFor("proposer"), undefined);
  f.configureScripts(4, "successor", { organization: { "01": "test-b" } });
  await tool("other", undefined, { status: 403 });
  f.configureScripts(5, "successor");
  assert.equal((await caseFor("proposer")).suggestion, null);
  const priorPolicy = f.holdScriptFiles();
  f.configureScripts(6, "successor", { disabled: true });
  await tool("publisher", undefined, { status: 403 });
  priorPolicy();
  await f.restart();
  await tool("publisher", undefined, { status: 403 });
  f.configureScripts(7, "successor");
  await tool("publisher");
  await publisher.reload();
  await publisher.locator("#script-panel").waitFor();
  f.revokeScripts();
  const started = performance.now();
  await tool("publisher", undefined, { status: 403 });
  await publisher.locator("#script-panel").waitFor({ state: "hidden", timeout: 6200 });
  const elapsed = Math.round(performance.now() - started);
  assert.ok(elapsed <= 6000, `撤权实测 ${elapsed} 毫秒`);
  f.restoreScriptFiles();
  await f.restart();
  await tool("publisher", undefined, { status: 403 });
  console.log(`Chrome 两套入口：十组授权边界、同案提报、双审、发布、建议采用、撤回与恢复、换人重审、幂等与旧配置防重放通过。撤权界面 ${elapsed} 毫秒收起。`);
} finally {
  await browser?.close();
  await f.stop();
}
