// 两种挂载、三份独立平台会话和真实合成服务。此验收不连接外部业务系统。
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import { fixture, sampleAnswer } from "./v3-fixture.mjs";

const app = await fixture({ v5: true, liveStage: true });
let browser;
const proxy = { "x-claim-platform-mode": "regular" };
const errors = [];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const shown = (page, text) => page.getByText(text, { exact: false }).first().waitFor();
const observerData = page => page.locator("#observation");
const quality = "**/api/v3/quality?view=mirror&pack=**";
const request = (page, base, target, options = {}) => page.request.get(base + target, {
  headers: proxy, maxRedirects: 0, ...options,
});

async function session(base, who, width = 1440) {
  const page = await browser.newPage({ viewport: { width, height: width < 600 ? 844 : 920 }, extraHTTPHeaders: proxy });
  page.setDefaultTimeout(12_000);
  page.on("pageerror", error => errors.push(error.message));
  if (who) await page.context().addCookies([{ name: "demoSeat", value: who, url: base }]);
  return page;
}

async function act(page, id, note, kind) {
  const target = page.locator(`[data-action="${id}"]` + (kind ? `[data-document-kind="${kind}"]` : "")).first();
  await target.click();
  if (note) {
    await page.locator("dialog textarea").fill(note);
    await button(page, "提交").click();
  }
  await target.waitFor({ state: "hidden" });
}

// 先让指定提案实际发送，再丢弃浏览器收到的响应，按同一提案和消息编号验收回执。
async function verifyProposalReceipt(advisor, customer, proposalId, resolution, text, trigger) {
  assert.ok(proposalId, `${resolution} 缺少提案编号`);
  const actions = "**/api/journeys/*/actions";
  const saved = Promise.withResolvers();
  let receiptUrl;
  let submissions = 0;
  const dropResponse = async route => {
    const req = route.request();
    if (req.method() !== "POST" || !req.headers()["content-type"]?.startsWith("application/json")) {
      return route.fallback();
    }
    const payload = req.postDataJSON();
    if (payload?.action !== "resolveProposal" || payload.proposalId !== proposalId ||
        payload.resolution?.action !== resolution) return route.fallback();
    if (++submissions !== 1) return route.fallback();
    receiptUrl = new URL("proposals", req.url());
    receiptUrl.searchParams.set("proposalId", proposalId);
    try {
      const response = await route.fetch();
      assert.equal(response.status(), 200, `${resolution} 提案提交未成功`);
      const result = await response.json();
      assert.ok(result.sentMessageId, `${resolution} 提案提交未返回消息编号`);
      await route.abort();
      saved.resolve(result.sentMessageId);
    } catch (error) {
      saved.reject(error);
      await route.abort().catch(() => {});
    }
  };
  await advisor.route(actions, dropResponse);
  try {
    const receipt = advisor.waitForResponse(res => res.request().method() === "GET" && res.url() === receiptUrl?.href)
      .catch(error => { throw new Error(`${resolution} 未收到指定提案回执，匹配的提交次数 ${submissions}`, { cause: error }); });
    const [response, messageId] = await Promise.all([receipt, saved.promise, trigger.click()]);
    assert.equal(response.status(), 200, `${resolution} 提案回执读取未成功`);
    const result = await response.json();
    assert.equal(result.proposal.id, proposalId);
    assert.equal(result.proposal.finalBody, text);
    assert.equal(result.sentMessageId, messageId);
    const sent = advisor.locator(`.v5-send-status[data-message-id="${messageId}"]`);
    await sent.filter({ hasText: /^✅ 已发送$/ }).waitFor();
    const delivered = customer.locator(`.message[data-message-id="${messageId}"]`).getByText(text, { exact: true });
    await delivered.waitFor();
    assert.equal(await customer.locator(".message").getByText(text, { exact: true }).count(), 1);
    assert.equal(submissions, 1);
  } finally {
    await advisor.unroute(actions, dropResponse);
  }
}

async function waitCleared(page) {
  await observerData(page).waitFor({ state: "hidden" });
  assert.equal(await observerData(page).locator("*").count(), 0);
}

async function verifyAuthorizedPicker(base) {
  app.allowMirrorPacks(["02"]);
  const observer = await session(base, "manager");
  const picker = observer.locator("#pack");
  const methods = [];
  const batchRecap = "**/api/v3/quality?view=scope";
  const scopeHeld = Promise.withResolvers();
  const releaseScope = Promise.withResolvers();
  const departedScopeHeld = Promise.withResolvers();
  const releaseDepartedScope = Promise.withResolvers();
  const departedScopeReleased = Promise.withResolvers();
  const returnScopeHeld = Promise.withResolvers();
  const releaseReturnScope = Promise.withResolvers();
  observer.on("request", req => { if (req.url().startsWith(base)) methods.push(req.method()); });
  const waitForPacks = expected => observer.waitForFunction(values => {
    const actual = Array.from(document.querySelector("#pack").options, item => item.value).filter(Boolean);
    return JSON.stringify(actual) === JSON.stringify(values);
  }, expected);
  try {
    await observer.route(batchRecap, async route => {
      const response = await route.fetch();
      scopeHeld.resolve();
      await releaseScope.promise;
      await route.fulfill({ response }).catch(() => {});
    }, { times: 1 });
    await observer.goto(base + "v5-show.html");
    assert.equal(await picker.locator('option[value]:not([value=""])').count(), 0, "未验权时不应显示资料组");
    await scopeHeld.promise;
    releaseScope.resolve();
    await waitForPacks(["02"]);
    await picker.selectOption("02");
    await button(observer, "同屏演练").click();
    await observerData(observer).locator(".case-heading").getByText(/^02 组 · /).waitFor();

    app.allowMirrorPacks(["02", "03"]);
    await waitForPacks(["02", "03"]);
    await picker.selectOption("03");
    await observerData(observer).locator(".case-heading").getByText(/^03 组 · /).waitFor();
    assert.equal(await observerData(observer).locator(".case-heading").getByText(/^02 组 · /).count(), 0);
    await picker.selectOption("02");
    await observerData(observer).locator(".case-heading").getByText(/^02 组 · /).waitFor();
    app.allowMirrorPacks(["02"]);
    await waitForPacks(["02"]);
    assert.equal(await picker.inputValue(), "02");
    await observerData(observer).locator(".case-heading").getByText(/^02 组 · /).waitFor();

    app.allowMirrorPacks(["03"]);
    await waitCleared(observer);
    await waitForPacks(["03"]);
    assert.equal(await picker.inputValue(), "");
    assert.equal(await button(observer, "同屏演练").isDisabled(), true);
    await button(observer, "实时复盘").click();
    await observerData(observer).locator(".case-heading").getByText(/^03 组 · 截至/).waitFor();
    await picker.selectOption("03");
    await button(observer, "同屏演练").click();
    await observerData(observer).locator(".case-heading").getByText(/^03 组 · /).waitFor();

    app.revokeManager();
    await waitCleared(observer);
    await waitForPacks([]);
    app.allowMirrorPacks(["02"]);
    await button(observer, "实时复盘").click();
    await observerData(observer).locator(".case-heading").getByText(/^02 组 · 截至/).waitFor();
    await waitForPacks(["02"]);
    await button(observer, "停止展示").click();
    await observer.route(batchRecap, async route => {
      const response = await route.fetch();
      departedScopeHeld.resolve();
      await releaseDepartedScope.promise;
      await route.fulfill({ response }).catch(() => {});
      departedScopeReleased.resolve();
    }, { times: 1 });
    await observer.evaluate(() => window.dispatchEvent(new Event("focus")));
    await departedScopeHeld.promise;
    app.allowMirrorPacks(["03"]);
    const holdReturns = async route => {
      const response = await route.fetch();
      returnScopeHeld.resolve();
      await releaseReturnScope.promise;
      await route.fulfill({ response }).catch(() => {});
    };
    await observer.route(batchRecap, holdReturns);
    await observer.evaluate(() => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
      window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    });
    await returnScopeHeld.promise;
    assert.deepEqual(await picker.locator("option").evaluateAll(options => options.map(option => option.value)), [""]);
    assert.equal(await picker.isDisabled(), true);
    releaseDepartedScope.resolve();
    await departedScopeReleased.promise;
    await observer.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.deepEqual(await picker.locator("option").evaluateAll(options => options.map(option => option.value)), [""]);
    releaseReturnScope.resolve();
    await waitForPacks(["03"]);
    await observer.unroute(batchRecap, holdReturns);
    await waitCleared(observer);
    app.revokeManager();
    await waitForPacks([]);
    assert.equal(await picker.isDisabled(), true);
    await waitCleared(observer);
    assert.ok(methods.length > 0 && methods.every(method => method === "GET"));
    console.log(`${new URL(base).pathname} · V5 只显示获准组，换组重选、撤权清屏和批次复盘通过`);
  } finally {
    releaseScope.resolve();
    releaseDepartedScope.resolve();
    releaseReturnScope.resolve();
    await observer.context().close();
  }
}

async function verifyMount(base, pack, full) {
  const customer = await session(base, "c" + pack, 390);
  const advisor = await session(base, "a" + pack, 430);
  const observer = await session(base, "manager", full ? 1440 : 430);
  const stage = await session(base, app.liveStageLogin, 1440);
  const anonymous = await session(base, null);
  const observedMethods = [];
  const stageMethods = [];
  observer.on("request", req => { if (req.url().startsWith(base)) observedMethods.push(req.method()); });
  stage.on("request", req => { if (req.url().startsWith(base)) stageMethods.push(req.method()); });
  try {
    assert.equal((await request(anonymous, base, "v5-show.html")).status(), 401);
    assert.equal((await request(anonymous, base, "%765-show.html")).status(), 401);
    assert.equal((await request(customer, base, "v5-show.html")).status(), 403);
    assert.equal((await request(advisor, base, "api/v3/quality?view=mirror&pack=" + pack)).status(), 403);
    const opened = await observer.goto(base + "v5-show.html");
    assert.equal(opened.status(), 200);
    const policy = opened.headers()["content-security-policy"];
    assert.match(policy, /connect-src 'self'/);
    assert.match(policy, /frame-src 'none'/);
    assert.match(opened.headers()["cache-control"], /no-store/);
    assert.equal(await observer.locator("iframe,input,textarea,form").count(), 0);
    await observer.evaluate(() => {
      window.cspBlocked = false;
      window.addEventListener("securitypolicyviolation", event => {
        if (event.violatedDirective === "img-src") window.cspBlocked = true;
      });
      const test = new Image();
      test.src = "https://asset.invalid/test.png";
      document.body.append(test);
    });
    await observer.waitForFunction(() => window.cspBlocked);
    await customer.goto(base + "v3.html");
    await advisor.goto(base + "v3.html");
    await act(customer, "contacted");
    await act(advisor, "groupCreated");
    await act(customer, "joined");
    await act(advisor, "firstReply", "我负责本案，下一步核对车辆和查勘安排。");
    await observer.locator("#pack").selectOption(pack);
    await button(observer, "同屏演练").click();
    await observerData(observer).waitFor({ state: "visible" });
    assert.equal(await observerData(observer).locator(".pane").count(), 2);

    await button(customer, "发消息").click();
    const suggestion = customer.locator(".suggestions button").filter({ hasText: "照片怎么拍" });
    let customerPosts = 0;
    customer.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/talk")) customerPosts++; });
    await suggestion.click();
    assert.equal(await suggestion.getAttribute("aria-pressed"), "true");
    assert.equal(customerPosts, 0);
    await button(customer, "取消草稿").click();
    assert.equal(await customer.locator("#sheet .composer-input").inputValue(), "");
    await suggestion.click();
    if (full) {
      // 保留真实服务端写入，仅让浏览器丢失响应，随后按原请求号回查。
      await customer.route("**/api/journeys/*/talk", async route => {
        await route.fetch();
        await route.abort();
      }, { times: 1 });
    }
    await customer.locator("#sheet .send").click();
    await shown(customer, "✅ 已发送");
    const markedId = await suggestion.getAttribute("data-sent-message-id");
    assert.ok(markedId);
    await button(customer, "关闭").click();
    await shown(customer, sampleAnswer);
    const own = customer.locator(".message.mine").filter({ hasText: "照片怎么拍？" });
    const ownId = await own.first().getAttribute("data-message-id");
    assert.equal(await customer.locator(".v5-send-status").getAttribute("data-message-id"), ownId);
    assert.equal(markedId, ownId);
    assert.equal(await customer.locator(`.messages [data-message-id="${ownId}"]`).count(), 1);
    const reply = customer.locator(".message").filter({ hasText: sampleAnswer }).first();
    const replyId = await reply.getAttribute("data-message-id");
    assert.ok(replyId);
    await reply.locator(".message-feedback").click();
    await customer.locator("dialog select").selectOption("up");
    const literal = "<img> 合成评价";
    await customer.getByRole("textbox", { name: "独立评论" }).fill(literal);
    await button(customer, "保存逐条评价").click();
    await shown(customer, "已赞 · 修改评价");
    await observer.locator(`[data-message-id="${replyId}"]`).first().waitFor();
    const comment = observer.locator(`[data-message-id="${replyId}"]`).first().getByText(literal, { exact: false });
    await comment.waitFor();
    assert.equal(await comment.locator("img").count(), 0);
    assert.equal(await advisor.locator(`[data-message-id="${replyId}"]`).count(), 1);

    await act(customer, "self");
    await act(customer, "photo");
    if (pack === "02") {
      let firstSubmission;
      await customer.route("**/api/journeys/*/actions", async route => {
        firstSubmission = route.request();
        await route.fetch();
        await route.abort();
      }, { times: 1 });
      await act(customer, "rephoto");
      assert.equal(firstSubmission.postDataJSON().action, "rephoto");
      const response = await customer.request.post(firstSubmission.url(), {
        headers: { "X-Claim-Token": firstSubmission.headers()["x-claim-token"] },
        data: firstSubmission.postDataJSON(),
      });
      assert.equal(response.status(), 200);
      const snapshot = await response.json();
      assert.equal(snapshot.events.filter(event => event.key === "rephoto").length, 1);
      assert.equal(new Set([snapshot.intakeMaterials.panorama.mediaId, snapshot.intakeMaterials.closeup.mediaId]).size, 2);
    }
    await customer.locator('[data-action="submitIntakeDocs"]').first().waitFor({ timeout: 20000 });
    const snapshotPath = "api/v4/live-stage/snapshot?" + new URLSearchParams({ session: app.liveStageSession, pack });
    const fullEvidence = stage.locator("[data-pane=manager]").getByRole("dialog", { name: "查看完整证据" });
    const receipt = fullEvidence.getByRole("heading", { name: "合成收单回执" }).locator("..");
    const openStage = await stage.goto(base + "v4-live-stage.html?session=" + app.liveStageSession + "&pack=" + pack);
    assert.equal(openStage.status(), 200);
    await button(stage, "确认同案并展示").click();
    await button(stage, "查看完整证据").click();
    await fullEvidence.getByText("同案办理时间线").waitFor();
    assert.equal(await receipt.count(), 0);
    const observation = observerData(observer);
    assert.equal(await observation.getByText(/^收单确认时间 /).count(), 0);

    for (const kind of ["driver_license", "vehicle_license"]) {
      await act(customer, "submitIntakeDocs", undefined, kind);
    }
    await act(advisor, "verifyIntakeDocs", undefined, "driver_license");
    const incomplete = await request(stage, base, snapshotPath);
    assert.equal(incomplete.status(), 200);
    assert.equal((await incomplete.json()).evidence.intakeReceipt, undefined);

    const finalVerification = advisor.waitForResponse(response => {
      const req = response.request();
      return req.method() === "POST" && req.url().endsWith("/actions") &&
        req.postDataJSON().action === "verifyIntakeDocs";
    });
    await act(advisor, "verifyIntakeDocs", undefined, "vehicle_license");
    const accepted = await finalVerification;
    assert.equal(accepted.status(), 200);
    const acceptedState = await accepted.json();
    const { panorama, closeup, documents, confirmation } = acceptedState.intakeMaterials;
    assert.equal(confirmation.version, "v5-intake-1");
    assert.equal(new Set(confirmation.evidence).size, 4);
    assert.deepEqual(confirmation.evidence,
      [panorama.mediaId, closeup.mediaId, documents.driver_license.id, documents.vehicle_license.id]);
    assert.equal(acceptedState.events.filter(event => event.key === "intakeConfirmed").length, 1);
    const retry = await advisor.request.post(accepted.url(), {
      headers: { "X-Claim-Token": accepted.request().headers()["x-claim-token"] },
      data: accepted.request().postDataJSON(),
    });
    assert.equal(retry.status(), 200);
    const retried = await retry.json();
    assert.deepEqual(retried.intakeMaterials.confirmation, confirmation);
    assert.equal(retried.events.filter(event => event.key === "intakeConfirmed").length, 1);

    await customer.locator(".stage-label").filter({ hasText: "收单确认（材料齐备待定损）" }).waitFor();
    assert.equal(await advisor.locator('[data-action="plan"]').count(), 0);
    await observation.getByText("收单确认（材料齐备待定损）", { exact: true }).first().waitFor();
    await observation.getByText(/^收单确认时间 \d{2}:\d{2}:\d{2}$/).waitFor();
    const v5Snapshot = await request(observer, base, "api/v3/quality?view=mirror&pack=" + pack);
    assert.equal(v5Snapshot.status(), 200);
    assert.equal((await v5Snapshot.json()).intakeConfirmedAt, confirmation.at);

    await receipt.waitFor();
    await fullEvidence.getByText("合成案件 " + acceptedState.caseId, { exact: true }).waitFor();
    await receipt.getByText("收单清单 " + confirmation.version, { exact: true }).waitFor();
    assert.equal(await receipt.locator("time").getAttribute("datetime"), new Date(confirmation.at).toISOString());
    assert.equal(await receipt.getByText("已核验", { exact: true }).count(), 4);
    for (const title of ["现场全景", "清晰受损近照", "驾驶证", "行驶证"]) {
      await receipt.getByText(title, { exact: true }).waitFor();
    }
    const snapshot = await request(stage, base, snapshotPath);
    assert.equal(snapshot.status(), 200);
    const stageEvidence = (await snapshot.json()).evidence;
    assert.deepEqual(stageEvidence.intakeReceipt, {
      version: confirmation.version, at: confirmation.at,
      verifiedMaterials: ["panorama", "closeup", "driverLicense", "vehicleLicense"],
    });
    for (const id of confirmation.evidence) assert.ok(!JSON.stringify(stageEvidence).includes(id));
    assert.equal(stageEvidence.events.filter(event => event.key === "intakeConfirmed").length, 1);
    assert.equal(stageEvidence.events.filter(event => ["plan", "assessment", "approved"].includes(event.key)).length, 0);

    const denial = stage.waitForResponse(response => response.url().includes("/live-stage/snapshot?") && response.status() === 403);
    app.revokeLiveStage();
    await denial;
    await stage.locator(".claim-live-grid").waitFor({ state: "hidden" });
    assert.equal(await receipt.count(), 0);
    assert.ok(stageMethods.length > 0 && stageMethods.every(method => method === "GET"));
    const image = observation.locator("img[data-media-id]").first();
    await image.waitFor();
    assert.match(await image.getAttribute("src"), /^blob:/);
    const mediaId = await image.getAttribute("data-media-id");
    const media = await request(observer, base, "api/v3/mirror/media/" + mediaId + "?pack=" + pack);
    assert.equal(media.status(), 200);
    assert.equal(media.headers()["x-content-type-options"], "nosniff");
    assert.match(media.headers()["cache-control"], /no-store/);
    assert.equal((await request(observer, base, "api/v3/mirror/media/" + mediaId + "?pack=01")).status(), 403);

    if (full) {
      const actions = [];
      customer.on("request", req => { if (req.method() === "POST" && req.url().endsWith("/actions")) actions.push(req); });
      await button(customer, "转人工").click();
      await button(customer, "取消").click();
      assert.equal(actions.length, 0);
      await button(advisor, "约定下次反馈").click();
      await button(advisor, "关闭").click();
      await button(advisor, "约定下次反馈").click();
      await button(advisor, "发送反馈约定").click();
      await shown(customer, "下次反馈约定");
      await advisor.getByRole("button", { name: /^反馈进展/ }).click();
      const followup = "我已核对四项合成材料，下一步会在群里说明查勘安排。";
      await advisor.locator("dialog textarea").fill(followup);
      await button(advisor, "发送跟进结果").click();
      await shown(customer, followup);
      await observerData(observer).getByText(followup, { exact: false }).first().waitFor();

      await customer.locator("#mobile .composer-input").fill("4S 店喷漆能按原厂件全额报销吗？");
      await customer.locator("#mobile .send").click();
      await shown(customer, "知识不足");
      await act(advisor, "humanClaim");
      const proposalPanel = advisor.locator(".proposal-panel");
      const head = proposalPanel.locator(".proposal-panel__summary");
      const proposalDialog = advisor.getByRole("dialog", { name: "协同建议提案" });
      await head.click();
      await proposalDialog.waitFor({ state: "visible" });
      const writes = [];
      advisor.on("request", req => { if (req.method() === "POST") writes.push(req.url()); });
      const copy = button(advisor, "复制建议");
      await copy.click();
      assert.equal(writes.length, 0);
      const activeProposal = proposalDialog.locator("[data-proposal-id]");
      const proposalId = await activeProposal.getAttribute("data-proposal-id");
      const proposal = advisor.locator(`[data-proposal-id="${proposalId}"]`);
      const edited = "我已接手，下一步核对维修范围与办理材料。";
      await button(proposal, "载入微调").click();
      await proposalDialog.waitFor({ state: "hidden" });
      await advisor.locator("#mobile .composer-input").fill(edited);
      await verifyProposalReceipt(advisor, customer, proposalId, "edit_send", edited, advisor.locator("#mobile .send"));

      // 接管后的新提案从同一个办案页编辑、回填和核对实际回调回执。
      await customer.locator("#mobile .composer-input").fill("接下来怎么核对材料？");
      await customer.locator("#mobile .send").click();
      await head.waitFor({ state: "visible" });
      if (!await proposalDialog.isVisible()) await head.click();
      await proposalDialog.waitFor({ state: "visible" });
      const nextId = await proposalDialog.locator(`[data-proposal-id]:not([data-proposal-id="${proposalId}"])`)
        .getAttribute("data-proposal-id");
      const nextProposal = proposalDialog.locator(`[data-proposal-id="${nextId}"]`);
      const prefilled = "我会核对本案材料清单，再向您反馈需要补交的资料。";
      await button(nextProposal, "载入微调").click();
      await proposalDialog.waitFor({ state: "hidden" });
      await advisor.locator("#mobile .composer-input").fill(prefilled);
      await head.click();
      await proposalDialog.waitFor({ state: "visible" });
      await button(nextProposal, "回填并等待回执").click();
      const confirm = button(nextProposal, "确认演练回执");
      await confirm.waitFor();
      assert.equal(await advisor.locator("#mobile .composer-input").inputValue(), "");
      await verifyProposalReceipt(advisor, customer, nextId, "confirm_callback", prefilled, confirm);

    }
    await button(observer, "实时复盘").click();
    await observerData(observer).getByRole("heading", { name: "首次有效回应平均耗时" }).waitFor();
    assert.equal(await observerData(observer).locator(".recap > .panel").count(), 12);
    await button(observer, "同屏演练").click();
    await observerData(observer).locator("img").first().waitFor();
    const src = await observerData(observer).locator("img").first().getAttribute("src");
    await observer.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await waitCleared(observer);
    assert.equal(await observer.evaluate(async url => fetch(url).then(() => true, () => false), src), false);
    await observer.evaluate(() => {
      delete document.visibilityState;
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await observerData(observer).waitFor({ state: "visible" });

    if (full) {
      for (const status of [401, 403, 503]) {
        const reject = route => route.fulfill({ status, contentType: "application/json", body: "{}" });
        await observer.route(quality, reject, { times: 1 });
        await waitCleared(observer);
        await observer.unroute(quality, reject);
        await button(observer, "同屏演练").click();
        await observerData(observer).waitFor({ state: "visible" });
      }
      let delayed;
      const started = new Promise(resolve => { delayed = resolve; });
      const slow = async route => {
        delayed();
        const response = await route.fetch();
        await wait(3200);
        await route.fulfill({ response }).catch(() => {});
      };
      await observer.route(quality, slow, { times: 1 });
      await started;
      await waitCleared(observer);
      await wait(3300);
      assert.equal(await observerData(observer).locator("*").count(), 0);
      await observer.unroute(quality, slow);
      await button(observer, "同屏演练").click();
      await observerData(observer).waitFor({ state: "visible" });
      app.allowMirrorPacks(["03"]);
    } else {
      app.revokeManager();
    }
    await waitCleared(observer);
    assert.equal((await request(observer, base, "api/v3/mirror/media/" + mediaId + "?pack=" + pack)).status(), 403);
    assert.ok(observedMethods.length > 0 && observedMethods.every(method => method === "GET"));
    console.log(`${new URL(base).pathname} · ${pack} 组合成办理、评价、复盘、媒体校验与撤权清屏通过`);
  } finally {
    app.restoreLiveStage();
    await Promise.all([customer, advisor, observer, stage, anonymous].map(page => page.context().close()));
  }
}

async function verifyRepairPreparation() {
  const prep = await fixture({ v5: true });
  const shop = "示例甲号认证钣喷中心（高新区店）";
  const title = "四层事实与推修备料";
  try {
    prep.allowMirrorPacks(["01", "02"]);
    const observer = await session(prep.base, "manager");
    for (const pack of ["01", "02"]) {
      const customer = await session(prep.base, "c" + pack, 390);
      const staff = await session(prep.base, "a" + pack, 430);
      try {
        await customer.goto(prep.base + "v3.html");
        await staff.goto(prep.base + "v3.html");
        await act(customer, "contacted");
        await act(staff, "groupCreated");
        await act(customer, "joined");
        await act(staff, "firstReply", "我来核对本案查勘安排。");
        await act(customer, "self");
        await act(customer, "photo");
        if (pack === "02") await act(customer, "rephoto");
        await customer.locator('[data-action="submitIntakeDocs"]').first().waitFor({ timeout: 20000 });

        const writes = [];
        staff.on("request", req => { if (req.method() !== "GET") writes.push(req.method()); });
        await button(staff, "更多").click();
        await button(staff.getByRole("dialog", { name: "更多功能" }), title).click();
        const sheet = staff.getByRole("dialog", { name: title });
        await sheet.getByText(/目录版本 synthetic-shops-1/).waitFor();
        await sheet.getByText(/自主选择维修机构不影响正常理赔赔付/).waitFor();
        const shops = sheet.getByRole("list", { name: "合成适配网点" });
        const ready = pack === "01";
        if (ready) {
          const item = shops.getByRole("listitem");
          assert.equal(await item.count(), 1);
          await item.getByText(shop, { exact: true }).waitFor();
          await item.getByText("适配品牌 新能源通用、常见乘用车", { exact: true }).waitFor();
        } else {
          await sheet.getByText("待人工核实车型", { exact: true }).waitFor();
          assert.equal(await shops.count(), 0);
        }
        assert.deepEqual(writes, []);
        assert.equal(await button(customer, title).count(), 0);
        assert.doesNotMatch(await customer.locator("body").innerText(), /示例甲号认证钣喷中心|synthetic-shops-1/);
        const mirror = await request(observer, prep.base, "api/v3/quality?view=mirror&pack=" + pack);
        assert.equal(mirror.status(), 200);
        const projection = await mirror.json();
        assert.deepEqual(projection.staffPane.repairPrep,
          ready ? { status: "ready", candidateCount: 1 } : { status: "pending_manual_verify", candidateCount: 0 });
        assert.doesNotMatch(JSON.stringify(projection), /示例甲号认证钣喷中心|SHOP-SYN-01|synthetic-shops-1/);
      } finally {
        await Promise.all([customer, staff].map(page => page.context().close()));
      }
    }
    await observer.context().close();
    console.log("V5 01/02 组成案查勘后备料验证通过：适配详情只供顾问，缺车型待人工核实，镜像仅展示数量。");
  } finally {
    await prep.stop();
  }
}

try {
  browser = await chromium.launch({ headless: true });
  if (process.env.V5_REPAIR_PREP_ONLY !== "1") {
    for (const base of [app.base, new URL("/demos/claimagent/chat/", app.base).href]) await verifyAuthorizedPicker(base);
  }
  if (process.env.V5_PICKER_ONLY !== "1") await verifyRepairPreparation();
  if (process.env.V5_REPAIR_PREP_ONLY !== "1" && process.env.V5_PICKER_ONLY !== "1") {
    app.allowMirrorPacks(["02", "03"]);
    await verifyMount(app.base, "02", true);
    await verifyMount(new URL("/demos/claimagent/chat/", app.base).href, "03", false);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await app.stop();
}
