// V4 11 组（双方事故涉第三者人伤）三端独立合成平台会话真浏览器 E2E 验收脚本（ADR 0042）。
// 业务动作全部从公开办理页面触发，项目超管镜像只读零写入。
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { performance } from "node:perf_hooks";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";
import { injuryCaseSteps, verifyInjuryCaseEvidence } from "./audit-v4-injury-case-evidence.mjs";

const button = (page, name) => page.getByRole("button", { name, exact: true });
const visible = (page, text) => page.getByText(text).first().waitFor();

async function role(browser, base, login, viewport) {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(35_000);
  await page.context().addCookies([{ name: "demoSeat", value: login, url: base }]);
  return page;
}

async function clickStep(page, stepId, expectedAction) {
  const stepBtn = page.locator(`[data-single-step="${stepId}"]`).first();
  await stepBtn.waitFor({ state: "visible" });
  if (!expectedAction) {
    await stepBtn.click();
    return null;
  }
  const waitRes = page.waitForResponse(response => {
    if (response.request().method() !== "POST") return false;
    if (expectedAction === "talk") return response.url().endsWith("/talk");
    if (expectedAction === "resolveProposal") {
      return response.url().endsWith("/actions") && response.request().postDataJSON()?.action === "resolveProposal";
    }
    return response.url().endsWith("/actions") && response.request().postDataJSON()?.action === expectedAction;
  });
  await stepBtn.click();
  const res = await waitRes;
  assert.ok(res.ok(), `PI-${stepId} (${expectedAction}) failed: ${res.status()} ${await res.text()}`);
  return res.json();
}

async function mirror(page, mirrorUrl) {
  const response = await page.request.get(mirrorUrl);
  assert.ok(response.ok(), await response.text());
  return response.json();
}

async function fetchCustomerSnapshot(customer, base, roomId) {
  const sessionRes = await customer.request.post(base + `api/v3/rooms/${encodeURIComponent(roomId)}/session`, { data: {} });
  assert.ok(sessionRes.ok(), await sessionRes.text());
  const { token } = await sessionRes.json();
  const snapRes = await customer.request.get(base + `api/journeys/${encodeURIComponent(roomId)}?peek=1`, {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.ok(snapRes.ok(), await snapRes.text());
  return snapRes.json();
}

async function run(browser, { singleCaseMounts = true, screenshotDir = "" } = {}) {
  const app = await fixture({
    liveStage: true,
    singleCaseRehearsal: true,
    singleCasePack: "11",
    vision: true,
    singleCaseMounts,
  });
  const base = app.base;
  const mount = new URL(base).pathname;
  const entry = "v4-live-stage.html";
  const query = new URLSearchParams({ session: app.liveStageSession, pack: "11" });
  const mirrorUrl = base + "api/v4/live-stage/snapshot?" + query;
  const handset = { width: 440, height: 956 };
  const customer = await role(browser, base, "c11", handset);
  const staff = await role(browser, base, "a11", handset);
  const observer = await role(browser, base, app.liveStageLogin, { width: 1440, height: 900 });

  const errors = [];
  for (const page of [customer, staff, observer]) {
    page.on("pageerror", error => errors.push(error.message));
  }
  const observerWrites = [];
  observer.on("request", request => {
    if (request.method() !== "GET") observerWrites.push(request.method());
  });

  const steps = [];
  let wallAt;
  const mark = id => steps.push({
    step: steps.length + 1,
    id,
    label: injuryCaseSteps[id],
    elapsedMs: wallAt === undefined ? 0 : Math.round(performance.now() - wallAt),
  });

  try {
    await Promise.all([
      customer.goto(base + "v3.html"),
      staff.goto(base + "v3.html"),
      observer.goto(base + entry + "?" + query),
    ]);

    const grid = observer.locator(".claim-live-grid");
    await button(observer, "确认同案并展示").click();
    await visible(observer, "已验权 · 等待客户提交合成报案");
    assert.equal(await grid.isVisible(), false, "提交前不得显示预建案件");

    // PI-01: 核对双方涉人伤受控表单与 PI-01 步骤前缀
    await visible(customer, "双方涉人伤单案实操（合成演练）");
    await visible(customer, "单案同步步骤 · PI-01 / 18");
    await customer.locator('[data-single-step="01"]').click();
    await visible(customer, "ADR 0005");
    mark("safety-check");

    // PI-02: 提交双方涉人伤合成报案（计时零点）
    const reportResponse = customer.waitForResponse(response =>
      response.url().endsWith("/single-case/report") && response.request().method() === "POST");
    wallAt = performance.now();
    await customer.locator('[data-single-step="02"]').click();
    const submitted = await reportResponse;
    assert.equal(submitted.status(), 201, await submitted.text());
    const report = await submitted.json();
    mark("report-submit");

    // PI-03: 管理席切到同案并核对三栏几何规范（ADR 0036）
    await grid.waitFor();
    await observer.locator(".claim-live-toggle").click();
    await observer.locator(".claim-live-case").filter({ hasText: report.caseId }).waitFor();
    await observer.locator(".claim-live-toggle").click();
    const initMirror = await mirror(observer, mirrorUrl);
    assert.equal(initMirror.mirror.caseId, report.caseId);
    const geometry = await observer.locator(".claim-live-grid").evaluate(node => ({
      width: window.innerWidth,
      left: Math.round(node.getBoundingClientRect().left),
      rightGap: Math.round(window.innerWidth - node.getBoundingClientRect().right),
    }));
    assert.ok(Math.abs(geometry.left - 30) <= 2 && Math.abs(geometry.rightGap - 30) <= 2,
      `三栏几何须保留 30px 外侧留白，实测 left=${geometry.left}, rightGap=${geometry.rightGap}`);
    mark("report-observe");

    // PI-04: 名片/添加/建三方群/入群，安安发 120/122 与防私了引导且保持 active
    await clickStep(staff, "04-1", "contactOffered");
    await clickStep(customer, "04-2", "contacted");
    await clickStep(staff, "04-3", "groupCreated");
    const afterJoin = await clickStep(customer, "04-4", "joined");
    assert.equal(afterJoin.handover, false, "PI-04 入群后不得提前抢跑 L3");
    await visible(customer, "120");
    await visible(customer, "切勿私下现金私了");
    mark("group-join");

    // PI-05: 描述伤情实触发 L3 人工接管
    await clickStep(customer, "05", "talk");
    await staff.locator('[data-single-step="06-1"]').waitFor({ state: "visible" });
    mark("injury-l3-handover");

    // PI-06: 管家认领 + safety + 首次有效人工回应解锁稳态
    await clickStep(staff, "06-1", "humanClaim");
    await clickStep(staff, "06-2", "safety");
    await clickStep(staff, "06-3", "humanReply");
    mark("human-safety-reply");

    // PI-07: 双岗合成派单
    const dispatched = await clickStep(staff, "07", "dispatchOnsiteAndInjury");
    assert.ok(dispatched.singleCase?.injuryCase?.dispatch?.dispatchId?.startsWith("DISP-SYN-"));
    mark("dispatch-onsite-injury");

    // PI-08: 现场照 + 自动核验 + 双证提交与核验
    const photoSnap = await clickStep(customer, "08-1", "photo");
    const panoramaId = photoSnap.intakeMaterials?.panorama?.mediaId;
    const closeupId = photoSnap.intakeMaterials?.closeup?.mediaId;
    await customer.locator('[data-single-step="08-3"]').waitFor({ state: "visible" });
    await clickStep(customer, "08-3", "submitIntakeDocs");
    await clickStep(staff, "08-4", "verifyIntakeDocs");
    await clickStep(customer, "08-5", "submitIntakeDocs");
    await clickStep(staff, "08-6", "verifyIntakeDocs");
    mark("scene-and-docs");

    // PI-09: 提交并核验事故认定书（70%/30%）
    const afterAcc = await clickStep(customer, "09-1", "submitLiabilityDoc");
    assert.ok(afterAcc.singleCase?.injuryCase?.liability?.docId?.startsWith("ACC-SYN-"));
    const afterVerifyAcc = await clickStep(staff, "09-2", "verifyLiability");
    assert.equal(afterVerifyAcc.singleCase?.injuryCase?.liability?.otherPartyShare, 70);
    assert.equal(afterVerifyAcc.singleCase?.injuryCase?.liability?.insuredShare, 30);
    mark("liability-confirm");

    // PI-10: 稳态下客户咨询代位 -> subrogation L2 提案 -> 管家审批外发 -> 客户确认
    await clickStep(customer, "10-1", "talk");
    await staff.locator('[data-single-step="10-2"]').waitFor({ state: "visible" });
    const staffBeforeApprove = await staff.locator(".proposal-panel").textContent();
    assert.ok(staffBeforeApprove?.includes("车损代位求偿指引"), "提案胶囊须显示 subrogation 中文标签");
    const resolvedSubro = await clickStep(staff, "10-2", "resolveProposal");
    assert.ok(resolvedSubro.sentMessageId, "代位 L2 提案须成功外发");
    const subroProposalId = resolvedSubro.proposal?.id ?? resolvedSubro.snapshot?.singleCase?.injuryCase?.subrogationAdvisedProposalId;
    const afterSubro = await clickStep(customer, "10-3", "confirmSubrogation");
    assert.ok(afterSubro.singleCase?.injuryCase?.subrogation?.subrogationId?.startsWith("SUBRO-SYN-"));
    mark("subrogation-copilot");

    // PI-11: 无忧托管发卡与签署授权
    await clickStep(staff, "11-1", "offerInjuryCustody");
    const afterCustody = await clickStep(customer, "11-2", "confirmInjuryCustody");
    assert.ok(afterCustody.singleCase?.injuryCase?.custody?.custodyId?.startsWith("CUSTODY-SYN-"));
    mark("injury-custody");

    // PI-12: 模拟医院探视（内部医疗审核仅留员工页）
    const afterVisit = await clickStep(staff, "12", "recordHospitalVisit");
    assert.ok(afterVisit.singleCase?.injuryCase?.hospitalVisit?.visitId?.startsWith("VISIT-SYN-"));
    mark("hospital-visit");

    // PI-13: 客户提交合成医疗票据组
    const afterMedBills = await clickStep(customer, "13", "submitMedicalBills");
    assert.ok(afterMedBills.singleCase?.injuryCase?.medicalBills?.bundleId?.startsWith("MED-SYN-"));
    mark("medical-bills-submit");

    // PI-14: 核验医疗票据 + 车损 R4 + 阶段费用播报
    const afterBroadcast = await clickStep(staff, "14", "verifyAndBroadcastExpenses");
    assert.ok(afterBroadcast.singleCase?.injuryCase?.expenseBroadcast?.broadcastId?.startsWith("EXP-SYN-"));
    mark("expenses-verify-broadcast");

    // PI-15: 三方诉前调解草案与签署
    await clickStep(staff, "15-1", "proposeMediation");
    const afterMedSign = await clickStep(customer, "15-2", "signMediation");
    assert.ok(afterMedSign.singleCase?.injuryCase?.mediation?.agreementId?.startsWith("MED-AGREE-"));
    mark("mediation-sign");

    // PI-16: 双 Exposure 账单 -> 核对收款 -> 客户确认 -> 独立结算五一致 -> 核验到账 + 第三者直赔回执
    await staff.locator('[data-single-step="16-2"]').waitFor({ state: "visible" });
    await visible(customer, "双 Exposure 合成赔款账单");
    await clickStep(staff, "16-2", "confirmRecipientCheck");
    await clickStep(customer, "16-3", "confirmRecipient");
    await staff.locator('[data-single-step="16-4"]').waitFor({ state: "visible" });
    const afterReceipt = await clickStep(staff, "16-4", "receipt");
    assert.equal(afterReceipt.singleCase?.receipt?.source, "synthetic_settlement");
    assert.equal(afterReceipt.singleCase?.injuryExposure?.directPayoutReceipt?.recipientId, "SYN-THIRD-PARTY");
    mark("dual-exposure-settlement");

    // PI-17: 结案并发起回访
    await clickStep(staff, "17", "closed");
    mark("case-close");

    // PI-18: 四项评价 + 管理席全链核验
    await clickStep(customer, "18", "good");
    const lastEvent = grid.locator('[data-pane="manager"] [data-event="good"]');
    await lastEvent.first().waitFor();
    mark("feedback-observe");

    const elapsedMs = steps.at(-1).elapsedMs;
    const finalMirror = await mirror(observer, mirrorUrl);
    const finalCustomer = await fetchCustomerSnapshot(customer, base, report.roomId);

    // 验证管理端呈现双 Exposure 分账与 ADR 0005 口径声明
    const management = grid.locator('[data-pane="manager"]');
    await visible(management, "双 Exposure 分账明细");
    await visible(management, "ADR 0005");
    await visible(management, "SYN-THIRD-PARTY");
    await visible(management, "SYN-INSURED");

    if (screenshotDir) {
      await mkdir(screenshotDir, { recursive: true });
      await observer.screenshot({ path: `${screenshotDir}/v4-injury-live-stage.png`, fullPage: false });
      await customer.screenshot({ path: `${screenshotDir}/v4-injury-customer.png`, fullPage: false });
      await staff.screenshot({ path: `${screenshotDir}/v4-injury-staff.png`, fullPage: false });
    }

    // 撤权 403 验证
    app.revokeLiveStage();
    const revokedRes = await observer.request.get(mirrorUrl);
    const revokedObserverStatus = revokedRes.status();
    assert.equal(revokedObserverStatus, 403, "撤权后管理席镜像必须返回 403");
    app.restoreLiveStage();

    assert.deepEqual(observerWrites, [], "项目超管镜像必须零写入");
    assert.deepEqual(errors, [], "三端页面不得出现控制台未捕获错误");

    const ev = key => finalMirror.evidence.events.find(item => item.key === key);
    const sc = finalMirror.evidence.singleCase;
    const ic = sc.injuryCase;

    const result = {
      evidenceVersion: 1,
      packId: "11",
      caseId: report.caseId,
      reportId: report.reportId,
      entry,
      mount,
      limitMs: 300_000,
      elapsedMs,
      steps,
      evidence: {
        routingRuleId: "D9_FORCED_ONSITE",
        joinedAgentMode: "active",
        takeover: [ev("human"), ev("humanClaim"), ev("safety"), ev("humanReply")],
        photos: { panorama: panoramaId, closeup: closeupId },
        intake: ev("intakeConfirmed"),
        liabilityRatio: {
          otherParty: ic.liability.otherPartyShare,
          insuredParty: ic.liability.insuredShare,
        },
        subrogationProposal: {
          category: "subrogation",
          hitlLevel: "L2_COPILOT",
          proposalId: subroProposalId,
          sentMessageId: resolvedSubro.sentMessageId,
        },
        receipts: {
          dispatchId: ic.dispatch.dispatchId,
          liabilityDocId: ic.liability.docId,
          subrogationId: ic.subrogation.subrogationId,
          custodyId: ic.custody.custodyId,
          hospitalVisitId: ic.hospitalVisit.visitId,
          medicalBillsId: ic.medicalBills.bundleId,
          expenseBroadcastId: ic.expenseBroadcast.broadcastId,
          mediationAgreementId: ic.mediation.agreementId,
        },
        feedback: ev("good"),
        observerWrites,
        revokedObserverStatus,
      },
      trace: {
        caseId: finalMirror.mirror.caseId,
        report: ev("reported"),
        close: ev("closed"),
        bill: sc.bill,
        payment: sc.payment,
        receipt: sc.receipt,
        dualExposure: {
          propertyExposure: sc.propertyExposure,
          injuryExposure: sc.injuryExposure,
        },
        publicTimeline: {
          customerMessageIds: finalCustomer.messages.map(m => m.id),
          mirrorCustomerMessageIds: finalMirror.mirror.customerPane.messages.map(m => m.id),
          mirrorStaffMessageIds: finalMirror.mirror.staffPane.messages.map(m => m.id),
          customerInternalCount: finalCustomer.messages.filter(m => m.visibility === "internal").length,
          mirrorInternalCount: [
            ...finalMirror.mirror.customerPane.messages,
            ...finalMirror.mirror.staffPane.messages,
          ].filter(m => m.visibility === "internal").length,
        },
      },
    };

    const summary = verifyInjuryCaseEvidence(result);
    console.log(`${entry} · ${mount} · ${report.caseId} · ${summary}`);
    return result;
  } finally {
    await Promise.all([customer.context().close(), staff.context().close(), observer.context().close()]);
    await app.stop();
  }
}

const screenshotDir = process.env.V4_INJURY_SCREENSHOT_DIR || "";
const browser = await chromium.launch({
  headless: true,
  ...(process.env.CI ? {} : { channel: "chrome" }),
});
try {
  const runs = [await run(browser, { singleCaseMounts: true, screenshotDir })];
  if (process.env.V4_INJURY_EVIDENCE_FILE) {
    await mkdir(dirname(process.env.V4_INJURY_EVIDENCE_FILE), { recursive: true });
    await writeFile(process.env.V4_INJURY_EVIDENCE_FILE, JSON.stringify(runs, null, 2) + "\n");
  }
} finally {
  await browser.close();
}
