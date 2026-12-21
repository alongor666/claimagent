// 三份独立合成平台会话。业务动作从公开的办理页面进入，管理席只读。
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import { fixture, sampleAnswer } from "./v3-fixture.mjs";
import { singleCaseSteps, verifySingleCaseEvidence } from "./audit-v4-single-case-evidence.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const visible = (page, text) => page.getByText(text).first().waitFor();

async function role(browser, base, login, viewport) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(27_000);
  await page.context().addCookies([{ name: "demoSeat", value: login, url: base }]);
  return page;
}

async function action(page, id, { note, selector = "" } = {}) {
  const control = page.locator(`[data-action="${id}"]${selector}`).first();
  const result = page.waitForResponse(response => response.url().endsWith("/actions") &&
    response.request().method() === "POST" && response.request().postDataJSON().action === id);
  await control.click();
  if (note) {
    await page.locator("dialog textarea").fill(note);
    await button(page, "提交").click();
  }
  const response = await result;
  assert.ok(response.ok(), id + " " + await response.text());
  return response.json();
}

async function say(page, text) {
  await page.locator("#mobile .composer-input").fill(text);
  await page.locator("#mobile .send").click();
  await visible(page, text);
}

async function mirror(page, mirrorUrl) {
  const response = await page.request.get(mirrorUrl);
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function verifyReportRecovery(browser, embedded = false) {
  const app = await fixture({ liveStage: true, singleCaseRehearsal: true });
  const base = embedded ? app.base.replace("/demos/chat/", "/demos/claimagent/chat/") : app.base;
  const handset = { width: 440, height: 956 };
  const customer = await role(browser, base, "c02", handset);
  const staff = await role(browser, base, "a02", handset);
  const observer = await role(browser, base, app.liveStageLogin, { width: 1440, height: 900 });
  const path = "**/api/v3/single-case/report";
  const requests = [];
  const firstRequest = Promise.withResolvers();
  const releaseFirst = Promise.withResolvers();
  const staleLookup = Promise.withResolvers();
  const releaseLookup = Promise.withResolvers();
  const reported = Promise.withResolvers();
  let holdLookup = false;
  let failLookup = false;
  const submit = button(customer, "提交合成报案");
  const scope = new URLSearchParams({ session: app.liveStageSession, pack: "02" });
  const mirrorUrl = base + "api/v4/live-stage/snapshot?" + scope;
  const intercept = async route => {
    const payload = route.request().postDataJSON();
    requests.push(payload);
    if (requests.length === 1) {
      firstRequest.resolve();
      await releaseFirst.promise;
      await route.abort().catch(() => {});
      return;
    }
    try {
      const response = await route.fetch();
      assert.equal(response.status(), 201, await response.text());
      reported.resolve(await response.json());
      // 已经入案，手机故意收不到提交回包。
      await route.abort();
    } catch (error) {
      reported.reject(error);
    }
  };
  await customer.route(path, intercept);
  await customer.route("**/api/v3/rooms", async route => {
    if (holdLookup) {
      holdLookup = false;
      const response = await route.fetch();
      staleLookup.resolve(await response.json());
      await releaseLookup.promise;
      await route.fulfill({ response }).catch(() => {});
    } else if (failLookup) {
      failLookup = false;
      await route.fulfill({ status: 503, json: { error: "合成演练连接暂不可用" } });
    } else {
      await route.continue();
    }
  });
  try {
    await Promise.all([
      customer.goto(base + "v3.html?case=old-synthetic-case"),
      staff.goto(base + "v3.html"),
      observer.goto(base + "v4-live-stage.html?" + scope),
    ]);
    await button(observer, "确认同案并展示").click();
    await visible(observer, "已验权 · 等待客户提交合成报案");
    await customer.getByRole("checkbox", { name: /确认现场安全/ }).check();
    await submit.click();
    await firstRequest.promise;
    await customer.waitForFunction(() => document.querySelector("#rooms form button[type=submit]:enabled"),
      undefined, { timeout: 12_000 });
    await visible(customer, "暂未核对到报案回执");
    assert.equal(requests.length, 1, "待核对时不能自动补提");
    assert.equal((await mirror(observer, mirrorUrl)).awaitingReport, true, "未到服务端时没有案");
    releaseFirst.resolve();

    holdLookup = true;
    await customer.locator("#sync").click();
    assert.equal((await staleLookup.promise).singleCase.awaitingReport, true);
    await submit.evaluate(node => {
      window.prematureReportRetry = false;
      new MutationObserver(() => {
        if (node.isConnected && !node.disabled && document.querySelector("#connection").textContent.includes("暂未核对到报案回执")) {
          window.prematureReportRetry = true;
        }
      }).observe(node, { attributeFilter: ["disabled"] });
    });
    await submit.click();
    const receipt = await reported.promise;
    assert.deepEqual(requests, [requests[0], requests[0]], "同一次报案重试沿用原请求编号");
    await visible(customer, "正在核对本案报案回执");
    if (embedded) {
      failLookup = true;
      const outage = customer.waitForResponse(response => response.url().endsWith("/api/v3/rooms") && response.status() === 503);
      releaseLookup.resolve();
      await outage;
      await visible(customer, "暂时无法核对报案，请刷新。");
      await customer.locator("#sync").click();
    } else {
      releaseLookup.resolve();
    }
    await Promise.all([customer, staff].map(page => page.waitForURL(url => url.searchParams.get("case") === receipt.roomId)));
    await observer.locator(".claim-live-grid").waitFor();
    await observer.locator(".claim-live-toggle").click();
    await observer.locator(".claim-live-case").filter({ hasText: receipt.caseId }).waitFor();
    await observer.locator(".claim-live-toggle").click();
    const snapshot = await mirror(observer, mirrorUrl);
    assert.equal(snapshot.mirror.caseId, receipt.caseId);
    assert.deepEqual(snapshot.evidence.events.filter(event => event.key === "reported").map(event => event.eventId),
      [requests[0].requestId]);
    await submit.waitFor({ state: "hidden" });
    assert.equal(await customer.evaluate(() => window.prematureReportRetry), false, "旧列表不能裁决已提交的请求");
    assert.equal(requests.length, 2, "回包丢失后恢复读同案，不额外报案");
    console.log(new URL(base).pathname + " · 报案超时同号重试、丢回包与过期列表后恢复三端通过" +
      (embedded ? "，覆盖核对时 503" : ""));
  } finally {
    releaseFirst.resolve();
    releaseLookup.resolve();
    await Promise.all([customer.context().close(), staff.context().close(), observer.context().close()]);
    await app.stop();
  }
}

async function verifyRevokedReport(browser) {
  const app = await fixture({ liveStage: true, singleCaseRehearsal: true });
  const page = await role(browser, app.base, "c02", { width: 440, height: 956 });
  const stored = Promise.withResolvers();
  const release = Promise.withResolvers();
  const path = "**/api/v3/single-case/report";
  await page.route(path, async route => {
    try {
      const response = await route.fetch();
      assert.equal(response.status(), 201, await response.text());
      stored.resolve();
      await release.promise;
      await route.fulfill({ response });
    } catch (error) {
      stored.reject(error);
    }
  });
  try {
    await page.goto(app.base + "v3.html");
    await page.getByRole("checkbox", { name: /确认现场安全/ }).check();
    await button(page, "提交合成报案").click();
    await stored.promise;
    await page.context().clearCookies();
    await page.locator("#sync").click();
    await visible(page, "请重新登录平台。");
    await page.locator("#connection").evaluate(node => {
      window.reportOverwroteLogin = false;
      new MutationObserver(() => {
        if (node.textContent !== "请重新登录平台。") window.reportOverwroteLogin = true;
      }).observe(node, { childList: true, characterData: true, subtree: true });
    });
    const original = page.waitForResponse(response => response.url().endsWith("/single-case/report") && response.status() === 201);
    release.resolve();
    await (await original).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await page.evaluate(() => window.reportOverwroteLogin), false, "迟到受理回包不得改写登录提示");
    assert.equal(await page.locator("#rooms form").count(), 0);
    assert.equal(await page.locator("body[data-active]").count(), 0);
    console.log("会话失效后旧报案回包不恢复表单、案件或受理提示");
  } finally {
    release.resolve();
    await page.context().close();
    await app.stop();
  }
}

async function receiveAfterChangingSheet(page, actionId, submitLabel, confirmation, endpoint = "actions") {
  const committed = Promise.withResolvers();
  const release = Promise.withResolvers();
  const path = "**/api/journeys/*/" + endpoint;
  const holdReceipt = async route => {
    const request = route.request();
    if (request.method() !== "POST" || (actionId && request.postDataJSON()?.action !== actionId)) return route.fallback();
    const response = await route.fetch();
    committed.resolve(response);
    await release.promise;
    await route.fulfill({ response });
  };
  await page.route(path, holdReceipt);
  try {
    await button(page, submitLabel).click();
    const response = await committed.promise;
    assert.equal(response.status(), 200, await response.text());
    const state = await response.json();
    await button(page, "关闭").click();
    const more = button(page, "更多");
    await more.click();
    const details = button(page.getByRole("dialog", { name: "更多功能" }), "群详情");
    await details.click();
    const sheet = page.getByRole("dialog", { name: "群详情" });
    const close = button(sheet, "关闭");
    await close.focus();

    release.resolve();
    await page.waitForFunction(text => document.querySelector("#announcement").textContent === text, confirmation);
    assert.equal(await sheet.isVisible(), true, "已提交旧弹层的回执不能关闭当前群详情");
    assert.equal(await close.evaluate(node => node === document.activeElement), true);
    assert.equal(await page.locator("#mobile").evaluate(node => node.inert), true);
    await close.click();
    assert.equal(await more.evaluate(node => node === document.activeElement), true);
    return state;
  } finally {
    release.resolve();
    await page.unroute(path, holdReceipt);
  }
}

async function verifyFeedbackReloadFocus(page, reply) {
  await button(reply, "已赞 · 修改评价").click();
  await page.getByLabel("态度").selectOption("down");
  await button(page, "保存逐条评价").click();
  await page.waitForFunction(() => document.activeElement?.textContent === "已踩 · 修改评价");
  await page.locator("#announcement.visible").waitFor({ state: "hidden" });

  await button(reply, "已踩 · 修改评价").click();
  await page.getByLabel("态度").selectOption("up");
  const fetched = Promise.withResolvers();
  const release = Promise.withResolvers();
  const snapshot = url => /\/api\/journeys\/[^/]+$/.test(url.pathname);
  const holdSnapshot = async route => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    fetched.resolve(response);
    await release.promise;
    await route.fulfill({ response });
  };
  await page.route(snapshot, holdSnapshot);
  try {
    await button(page, "保存逐条评价").click();
    await page.getByRole("dialog").waitFor({ state: "hidden" });
    const response = await fetched.promise;
    assert.equal(response.status(), 200, await response.text());

    const more = button(page, "更多");
    await more.click();
    await button(page.getByRole("dialog", { name: "更多功能" }), "群详情").click();
    await button(page.getByRole("dialog", { name: "群详情" }), "关闭").click();
    assert.equal(await more.evaluate(node => node === document.activeElement), true);

    release.resolve();
    await page.waitForFunction(() => document.querySelector("#announcement.visible")?.textContent === "逐条评价已保存");
    await button(reply, "已赞 · 修改评价").waitFor();
    assert.equal(await more.evaluate(node => node === document.activeElement), true,
      "已保存评价的晚回读取不得把焦点抢回评价入口");
  } finally {
    release.resolve();
    await page.unroute(snapshot, holdSnapshot);
  }
}

async function run(browser, { embedded = false, keepOpen = false, singleCaseMounts = false } = {}) {
  const app = await fixture({ liveStage: true, singleCaseRehearsal: true, vision: true, singleCaseMounts });
  const embeddedPath = singleCaseMounts ? "/demos/claimagent-v4-single/chat/" : "/demos/claimagent/chat/";
  const base = embedded ? new URL(embeddedPath, app.base).href : app.base;
  const mount = new URL(base).pathname;
  const entry = embedded ? "v4-show.html" : "v4-live-stage.html";
  const query = new URLSearchParams({ session: app.liveStageSession, pack: "02" });
  const mirrorUrl = base + "api/v4/live-stage/snapshot?" + query;
  const handset = { width: 440, height: 956 };
  const customer = await role(browser, base, "c02", handset);
  const staff = await role(browser, base, "a02", handset);
  const observer = await role(browser, base, app.liveStageLogin, keepOpen ? null : { width: 1440, height: 900 });
  const errors = [];
  for (const page of [customer, staff, observer]) page.on("pageerror", error => errors.push(error.message));
  const observerWrites = [];
  const mirrorResponses = [];
  observer.on("request", request => {
    if (request.method() !== "GET") observerWrites.push(request.method());
  });
  observer.on("response", response => {
    if (response.url() === mirrorUrl) mirrorResponses.push(response.status());
  });
  const steps = [];
  let wallAt;
  const mark = (id) => steps.push({ step: steps.length + 1, id, label: singleCaseSteps[id],
    elapsedMs: wallAt === undefined ? 0 : Math.round(performance.now() - wallAt) });
  try {
    if (embedded) await observer.route(/\.mp3(?:\?|$)/, route => route.abort());
    await Promise.all([
      customer.goto(base + "v3.html"), staff.goto(base + "v3.html"),
      observer.goto(base + entry + "?" + query),
    ]);
    const grid = observer.locator(".claim-live-grid");
    if (embedded) {
      assert.equal(await observer.locator("#live-stage").isVisible(), false);
      await button(observer, "进入现场互动").click();
      await observer.locator("#live-stage").waitFor();
      assert.equal(await observer.locator("iframe").count(), 0);
    }
    await button(observer, "确认同案并展示").click();
    await visible(observer, "已验权 · 等待客户提交合成报案");
    assert.equal(await grid.isVisible(), false, "提交前不得显示预建案件");
    await customer.getByRole("checkbox", { name: /确认现场安全/ }).check();
    mark("safety-check");

    const reportResponse = customer.waitForResponse(response => response.url().endsWith("/single-case/report") &&
      response.request().method() === "POST");
    wallAt = performance.now();
    await button(customer, "提交合成报案").click();
    const submitted = await reportResponse;
    assert.ok(new URL(submitted.url()).pathname.startsWith(mount), "报案从当前挂载提交");
    assert.equal(submitted.status(), 201, await submitted.text());
    const report = await submitted.json();
    mark("report-submit");
    await grid.waitFor();
    await observer.locator(".claim-live-toggle").click();
    await observer.locator(".claim-live-case").filter({ hasText: report.caseId }).waitFor();
    await observer.locator(".claim-live-toggle").click();
    assert.equal((await mirror(observer, mirrorUrl)).mirror.caseId, report.caseId);
    mark("report-observe");

    await action(staff, "contactOffered");
    await button(customer, "查看企微名片和二维码").click();
    await visible(customer, "演示名片 · 安心@华安保险");
    await button(customer, "关闭").click();
    await action(customer, "contacted");
    await action(staff, "groupCreated");
    await action(customer, "joined");
    await visible(customer, "我是安安 Agent");
    await action(staff, "firstReply", { note: "我来核对查勘准备，再向您说明下一步安排。" });
    await visible(customer, "我是本案的理赔管家安心");
    if (embedded) {
      await button(staff, "约定下次反馈").click();
      const promise = await receiveAfterChangingSheet(staff, "promise", "发送反馈约定", "已发送至本群");
      assert.equal(promise.promises.length, 1);
      await staff.getByRole("button", { name: /^反馈进展/ }).click();
      await staff.locator("dialog textarea").fill("已核对本次合成查勘安排，下一步会在群里告知结果。");
      await button(staff, "发送跟进结果").click();
      await staff.getByRole("dialog").waitFor({ state: "hidden" });
      const reply = customer.locator("[data-message-id]").filter({ hasText: "我来核对查勘准备，再向您说明下一步安排。" });
      await button(reply, "评价这条回复").click();
      await customer.getByLabel("态度").selectOption("up");
      const rating = await receiveAfterChangingSheet(customer, null, "保存逐条评价", "逐条评价已保存", "feedback");
      assert.equal(rating.idempotentReplay, false);
      await button(reply, "已赞 · 修改评价").waitFor();
      await verifyFeedbackReloadFocus(customer, reply);
    }
    mark("group-join");

    await action(customer, "self");
    mark("survey-select");
    await say(customer, "照片怎么拍？");
    await visible(customer, sampleAnswer);
    mark("knowledge-answer");

    const first = await action(customer, "photo");
    assert.ok(first.intakeMaterials.panorama.mediaId);
    assert.ok(first.intakeMaterials.closeup.mediaId);
    mark("photos-submit");
    await visible(customer, "受损近照有反光，请只补拍一张清晰近照。");
    mark("vision-precheck");
    const rephoto = await action(customer, "rephoto");
    assert.equal(first.intakeMaterials.panorama.mediaId, rephoto.intakeMaterials.panorama.mediaId);
    assert.notEqual(first.intakeMaterials.closeup.mediaId, rephoto.intakeMaterials.closeup.mediaId);
    mark("photo-retake");
    await customer.locator('[data-action="submitIntakeDocs"][data-document-kind="driver_license"]').waitFor();
    mark("photos-confirm");
    await action(customer, "submitIntakeDocs", { selector: '[data-document-kind="driver_license"]' });
    await action(staff, "verifyIntakeDocs", { selector: '[data-document-kind="driver_license"]' });
    await say(customer, "我还需要补什么材料？");
    await visible(customer, "目前只需补交合成行驶证");
    await action(customer, "submitIntakeDocs", { selector: '[data-document-kind="vehicle_license"]' });
    await action(staff, "verifyIntakeDocs", { selector: '[data-document-kind="vehicle_license"]' });
    mark("documents-intake");

    await action(customer, "review");
    mark("repair-review-request");
    await visible(customer, "示例前杠符合修复条件");
    await visible(customer, "线上核准已完成，可以选择维修机构");
    mark("repair-approve");
    await action(staff, "requestRepairReferral");
    const proposals = staff.locator(".proposal-panel");
    await proposals.locator(".proposal-panel__summary").click();
    mark("referral-request");
    let rewrittenReferral;
    if (embedded) {
      const original = await staff.locator(".proposal-slot .proposal-bar__body").innerText();
      const rewriteResult = staff.waitForResponse(response => response.url().endsWith("/actions") &&
        response.request().method() === "POST" && response.request().postDataJSON().action === "rewriteDraft");
      await button(staff, "专业稳重").click();
      const preview = await rewriteResult;
      assert.ok(preview.ok(), await preview.text());
      ({ rewritten: rewrittenReferral } = await preview.json());
      assert.notEqual(rewrittenReferral, original);
      await visible(staff, "已生成「专业稳重」改写，点击发送将记录为改写采纳");
    }
    const referralResponse = staff.waitForResponse(response => response.url().endsWith("/actions") &&
      response.request().method() === "POST" && response.request().postDataJSON().action === "resolveProposal");
    await button(staff, "采纳并发送给客户").click();
    const sent = await referralResponse;
    assert.ok(sent.ok(), await sent.text());
    const sending = await sent.json();
    assert.ok(sending.sentMessageId);
    await visible(customer, "完全可以自主选择任意维修机构");
    if (rewrittenReferral) {
      assert.equal(sent.request().postDataJSON().resolution.editedBody, rewrittenReferral);
      await visible(customer, rewrittenReferral);
    }
    mark("referral-send");
    await action(customer, "selectRepairShop", { selector: '[data-shop-id="SHOP-SYN-01"]' });
    await action(staff, "repairContact", { note: "本场模拟电话已核对接车时段和交接地点。" });
    mark("shop-select");
    await action(customer, "startRepair");
    mark("repair-start");
    await action(staff, "repairProgress", { note: "合作网点模拟反馈：正按已核准方案修复保险杠。" });
    mark("repair-progress");
    await action(staff, "repairComplete", { note: "已模拟核对完工结果和客户验车交接。" });
    mark("repair-complete");
    const submittedRepair = await action(customer, "submitRepairEvidence");
    assert.ok(submittedRepair.singleCase.repairEvidenceId);
    mark("repair-proof-submit");
    await action(staff, "verifyRepairEvidence");
    mark("repair-proof-verify");
    await visible(customer, "合成赔款账单");
    mark("settlement-bill");
    await button(customer, "转人工").click();
    if (embedded) {
      const handover = await receiveAfterChangingSheet(customer, "human", "确认请求理赔管家", "已请求人工协助，请等待理赔管家接手");
      assert.equal(handover.handover, true);
      assert.equal(handover.events.filter(event => event.key === "human").length, 1);
    } else {
      await button(customer, "确认请求理赔管家").click();
    }
    await action(staff, "humanClaim");
    await action(staff, "humanReply", { note: "我已接手，下一步为您核对本案赔款和收款安排。" });
    await action(staff, "confirmRecipientCheck", { note: "我已核对合成赔款收款对象，确认后提交模拟支付。" });
    await action(customer, "confirmRecipient");
    mark("human-takeover-recipient");

    await staff.locator('[data-action="receipt"]').click();
    const receiptSheet = staff.getByRole("dialog");
    await receiptSheet.getByText("来源 · 合成结算模拟器").waitFor();
    const selectReceipt = receiptSheet.getByRole("checkbox", { name: "1. 选择这份合成回执" });
    const confirmReceipt = receiptSheet.getByRole("button", { name: "核验并登记" });
    assert.equal(await confirmReceipt.isDisabled(), true);
    await selectReceipt.check();
    assert.equal(await confirmReceipt.isEnabled(), true);
    const beforeVerification = await mirror(observer, mirrorUrl);
    assert.equal(beforeVerification.evidence.singleCase.receipt, undefined);
    assert.equal(beforeVerification.evidence.events.some(event => event.key === "receipt"), false);
    const management = grid.locator('[data-pane="manager"]');
    await button(management, "查看完整证据").click();
    const fullEvidence = management.getByRole("dialog", { name: "查看完整证据" });
    assert.equal(await fullEvidence.getByText("匹配的合成到账回执", { exact: true }).count(), 0,
      "结算待核对时不能显示到账凭证");
    const verified = staff.waitForResponse(response => response.url().endsWith("/actions") &&
      response.request().method() === "POST" && response.request().postDataJSON().action === "receipt");
    await confirmReceipt.click();
    const receiptResponse = await verified;
    assert.ok(receiptResponse.ok(), await receiptResponse.text());
    const receipt = await receiptResponse.json();
    const submittedReceipt = receiptResponse.request().postDataJSON();
    assert.deepEqual(Object.keys(submittedReceipt).sort(), ["action", "receiptId", "requestId"]);
    assert.equal(submittedReceipt.receiptId, receipt.singleCase.receipt.receiptId);
    assert.equal(receipt.singleCase.receipt.source, "synthetic_settlement");
    assert.equal(receipt.singleCase.payment.payoutId, receipt.singleCase.receipt.payoutId);
    assert.equal(receipt.singleCase.payment.amount, receipt.singleCase.receipt.amount);
    mark("settlement-receipt");
    await action(staff, "closed");
    mark("case-close");
    await button(customer, "评价本次服务").click();
    for (const input of await customer.locator("dialog select").all()) await input.selectOption("5");
    if (embedded) {
      const ratings = await receiveAfterChangingSheet(customer, "good", "提交评价", "谢谢您的反馈");
      assert.equal(ratings.events.filter(event => event.key === "good").length, 1);
    } else {
      await button(customer, "提交评价").click();
    }
    const lastEvent = grid.locator('[data-pane="manager"] [data-event="good"]');
    await lastEvent.first().waitFor();
    mark("feedback-observe");
    const elapsedMs = steps.at(-1).elapsedMs;

    const final = await mirror(observer, mirrorUrl);
    assert.equal(final.mirror.caseId, report.caseId);
    assert.equal(final.mirror.stageLabel, "回访已提交");
    assert.equal(final.mirror.intakeConfirmed, true);
    const evidence = key => final.evidence.events.find(event => event.key === key);
    assert.equal(evidence("reported")?.eventId, report.reportId);
    assert.equal(evidence("good")?.role, "customer");
    assert.equal(final.evidence.singleCase.referral.messageId, sending.sentMessageId);
    assert.equal(final.evidence.singleCase.referral.source, "staff");
    assert.equal(final.evidence.singleCase.repairEvidenceId, submittedRepair.singleCase.repairEvidenceId);
    assert.equal(final.evidence.singleCase.payment.payoutId, receipt.singleCase.payment.payoutId);
    assert.equal(final.evidence.singleCase.receipt.receiptId, receipt.singleCase.receipt.receiptId);
    assert.equal(evidence("receipt")?.source, "合成结算模拟器");
    assert.equal(evidence("photoCheck")?.source, "视觉模型");
    assert.ok(evidence("humanClaim") && evidence("humanReply"));
    assert.ok(evidence("intakeConfirmed") && evidence("approved") && evidence("closed"));
    const receiptsCard = fullEvidence.locator("section").filter({
      has: observer.getByRole("heading", { name: "同案关键回执", exact: true }),
    });
    for (const [label, id] of [
      ["合作网点推荐", final.evidence.singleCase.referral.messageId],
      ["合成维修凭证", final.evidence.singleCase.repairEvidenceId],
      ["模拟付款流水", final.evidence.singleCase.payment.payoutId],
      ["匹配的合成到账回执", final.evidence.singleCase.receipt.receiptId],
    ]) {
      assert.ok(id, label + "缺少同案编号");
      const displayed = receiptsCard.locator("[data-evidence-id]").filter({ hasText: label });
      await displayed.first().waitFor({ timeout: 5000 });
      assert.deepEqual(await displayed.evaluateAll(rows => rows.map(row => row.dataset.evidenceId)), [id]);
    }
    await fullEvidence.getByText(report.caseId, { exact: false }).first().waitFor();
    const displayedReceipt = receiptsCard.locator("[data-evidence-id]").filter({ hasText: "匹配的合成到账回执" });
    assert.equal(await displayedReceipt.getByText("合成结算模拟器", { exact: true }).count(), 1);
    assert.equal(await displayedReceipt.locator("time").getAttribute("datetime"),
      new Date(final.evidence.singleCase.receipt.settledAt).toISOString());
    await button(fullEvidence, "关闭").click();
    assert.deepEqual(observerWrites, []);
    assert.ok(mirrorResponses.length >= 2 && mirrorResponses.every(status => status === 200),
      "待报案和后续同案展示均读取当前挂载的实际快照");
    assert.deepEqual(errors, []);
    const limitMs = embedded ? 300_000 : null;
    if (limitMs) assert.ok(elapsedMs <= limitMs, "同案实操超时 " + elapsedMs + "ms");

    const { repairEvidenceId, bill, payment, receipt: settlement } = final.evidence.singleCase;
    const result = { caseId: report.caseId, elapsedMs, steps, reportId: report.reportId, visibility: "independent synthetic platform sessions",
      evidenceVersion: 3,
      entry, mount, limitMs,
      trace: {
        caseId: final.mirror.caseId, report: evidence("reported"), close: evidence("closed"), repairEvidenceId,
        bill, payment, receipt: settlement,
        handling: {
          repairCaseId: submittedRepair.caseId, repairEvidenceId: submittedRepair.singleCase.repairEvidenceId,
          settlementCaseId: receipt.caseId, selectedReceiptId: submittedReceipt.receiptId,
          receiptRequestId: submittedReceipt.requestId,
          bill: receipt.singleCase.bill, payment: receipt.singleCase.payment, receipt: receipt.singleCase.receipt,
        },
      },
      evidence: {
        knowledge: final.mirror.customerPane.messages.find(message => message.body?.includes(sampleAnswer))?.id,
        photos: { panorama: first.intakeMaterials.panorama.mediaId, glare: first.intakeMaterials.closeup.mediaId,
          rephoto: rephoto.intakeMaterials.closeup.mediaId },
        vision: evidence("photoCheck"), referral: final.evidence.singleCase.referral,
        takeover: [evidence("human"), evidence("humanClaim"), evidence("humanReply")],
        intake: evidence("intakeConfirmed"), notifications: [evidence("approved"), evidence("bill"), evidence("payout"), evidence("receipt")],
        feedback: evidence("good"),
      } };
    verifySingleCaseEvidence(result, { requireTraceable: true });
    console.log(`${embedded ? "路演内嵌计时" : "独立镜像不限时"} ${mount} · ${report.caseId} · ${steps.length} 步 · ${elapsedMs} ms · 管理席回访可见`);
    if (keepOpen) {
      await observer.bringToFront();
      const display = await observer.locator(".claim-live-grid").evaluate(node => ({
        width: window.innerWidth, height: window.innerHeight, bottom: Math.round(node.getBoundingClientRect().bottom),
        sides: [node.getBoundingClientRect().left, window.innerWidth - node.getBoundingClientRect().right],
      }));
      if (display.width > 900) {
        assert.ok(display.bottom <= display.height && display.sides.every(gap => Math.abs(gap - 30) <= 1),
          "实际 Chrome 窗口须完整显示三栏并保留 30px 外侧留白");
      }
      console.log(`电脑静音预览已在独立 Chrome 会话打开：${observer.url()}（${display.width}×${display.height}）`);
      await new Promise(resolve => {
        observer.once("close", resolve);
        process.once("SIGINT", resolve);
      });
    }
    return result;
  } finally {
    await Promise.all([customer.context().close(), staff.context().close(), observer.context().close()]);
    await app.stop();
  }
}

const preview = process.env.V4_SINGLE_CASE_PREVIEW === "1";
const recoveryOnly = process.env.V4_REPORT_RECOVERY_ONLY === "1";
const browser = await chromium.launch({
  headless: !preview,
  ...(preview ? { args: ["--start-maximized"] } : {}),
  ...(process.env.CI ? {} : { channel: "chrome" }),
});
try {
  if (!preview || recoveryOnly) {
    await verifyReportRecovery(browser);
    await verifyReportRecovery(browser, true);
    await verifyRevokedReport(browser);
  }
  if (!recoveryOnly) {
    const runs = [await run(browser)];
    runs.push(await run(browser, { embedded: true, keepOpen: preview }));
    if (!preview) {
      runs.push(await run(browser, { singleCaseMounts: true }));
      runs.push(await run(browser, { singleCaseMounts: true, embedded: true }));
    }
    if (process.env.V4_SINGLE_CASE_EVIDENCE_FILE) {
      await writeFile(process.env.V4_SINGLE_CASE_EVIDENCE_FILE, JSON.stringify(runs, null, 2) + "\n");
    }
  }
} finally {
  await browser.close();
}
