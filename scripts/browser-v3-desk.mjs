// 本机隔离平台与合成材料。Chrome 逐案操作，覆盖账号重开、人工接管、即时报案后续及回访。
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
import { chromium } from "playwright";
import { fixture, sampleAnswer, seats } from "./v3-fixture.mjs";

const paired = process.argv.includes("--pair");
const browser = await chromium.launch({channel:"chrome", headless:!paired});
const errors = [];
const capture = process.env.V3_CAPTURE_DIR;
const visible = (page, text) => page.getByText(text,{exact:false}).first().waitFor();
const button = (page, name) => page.getByRole("button",{name,exact:true});
const snap = (page, label) => capture && page.screenshot({path:capture+"/"+label+".png"});
async function open(base, user, width=1440) {
  const page=await browser.newPage({ viewport:{width,height:width<500?844:900} });
  page.setDefaultTimeout(15000);
  page.on("pageerror",e=>errors.push(e.message));
  if (user) await page.context().addCookies([{name:"demoSeat",value:user,url:base}]);
  await page.goto(base+"v3.html");
  return page;
}
async function act(page, id, note) {
  const action=page.locator('[data-action="'+id+'"]').first();
  await action.click();
  if (note) {
    await page.locator("dialog textarea").fill(note);
    await button(page,"提交").click();
  }
  await action.waitFor({state:"hidden"});
}
// 供讲解人本机彩排。两个独立 Chrome 上下文，无需粘贴身份信息或访问生产服务。
async function rehearsal() {
  const f = await fixture({shared:true});
  try {
    const advisor = await open(f.base,"a01");
    await advisor.locator("#rooms button").filter({has:advisor.locator("span",{hasText:"08"})}).click();
    await visible(advisor,"08 · 理赔联系");
    const customer = await open(f.base,"c08",390);
    await visible(customer,"08 · 理赔联系");
    console.log("合成第 08 群已打开。请在两个窗口交替操作，关闭窗口后退出。");
    await Promise.all([customer,advisor].map(page=>page.waitForEvent("close",{timeout:0})));
  } finally { await f.stop(); }
}
async function shared() {
  const f=await fixture({shared:true});
  try {
    const advisor=await open(f.base,"a01");
    await advisor.locator("#rooms button").nth(9).waitFor();
    const select=async id=>{
      const back=button(advisor,"‹ 服务群");
      if (await back.isVisible()) await back.click();
      await advisor.locator("#rooms button").filter({has:advisor.locator("span",{hasText:id})}).click();
    };
    await button(advisor,"两分钟现场指令").click();
    await visible(advisor,"一位 WorkBuddy 专家");
    await button(advisor,"关闭").click();
    await select("08");
    await visible(advisor,"08 · 理赔联系");
    await advisor.locator("#inbox").waitFor({state:"hidden"});
    const shellWidth=await advisor.locator("#mobile").evaluate(node=>node.getBoundingClientRect().width);
    assert.ok(shellWidth<=430);
    await snap(advisor,"ten-groups");
    const customer=await open(f.base,"c08",390);
    await button(customer,"合成资料").click();
    await visible(customer,"DEMO-POL-08");
    await customer.getByText("影像示意",{exact:false}).click();
    await customer.locator("dialog img[src]").first().waitFor();
    await snap(customer,"materials");
    await button(customer,"关闭").click();
    await button(customer,"查看企微名片和二维码").click();
    await customer.locator(".contact-qr").waitFor();
    assert.ok(!(await customer.getByRole("link",{name:"打开添加顾问链接"}).getAttribute("href")).includes("join="));
    await button(customer,"关闭").click();
    await act(customer,"contacted");
    await act(advisor,"groupCreated");
    await act(customer,"joined");
    const ask = async text => {
      await customer.locator(".composer-input").fill(text);
      await customer.locator(".send").click();
    };
    await button(customer,"发消息").click();
    const option=customer.locator("#sheet .suggestions button").filter({hasText:"照片怎么拍？"});
    const own=customer.locator("#sheet .suggestions button").filter({hasText:"自己输入"});
    const editor=customer.locator("#sheet .composer-input");
    await option.click();
    assert.equal(await option.getAttribute("aria-pressed"),"true");
    assert.equal(await option.getAttribute("data-sent-message-id"),null);
    await editor.fill("照片要怎么拍？");
    assert.equal(await option.getAttribute("aria-pressed"),"false");
    assert.equal(await own.getAttribute("aria-pressed"),"true");
    let releaseRejectedSend;
    const rejectedSend=new Promise(resolve=>{ releaseRejectedSend=resolve; });
    await customer.route("**/api/journeys/*/talk",async route=>{
      await rejectedSend;
      await route.fulfill({status:422,json:{error:"合成拒绝发送"}});
    },{times:1});
    await customer.locator("#sheet .send").click();
    await visible(customer,"正在等待消息回执");
    assert.equal(await option.getAttribute("data-sent-message-id"),null);
    releaseRejectedSend();
    await visible(customer,"发送未完成");
    assert.equal(await option.getAttribute("data-sent-message-id"),null);
    assert.equal(await own.getAttribute("data-sent-message-id"),null);
    assert.equal(await editor.inputValue(),"照片要怎么拍？");
    await customer.locator("#sheet .send").click();
    await customer.locator("#sheet .suggestions button[data-sent-message-id]").waitFor();
    assert.equal(await option.getAttribute("data-sent-message-id"),null);
    assert.ok(await own.getAttribute("data-sent-message-id"));
    await button(customer,"关闭").click();
    await visible(customer,sampleAnswer);
    await ask("拍几张照片？");
    await visible(customer,"张数请由理赔顾问核实");
    await ask("怎么上传照片");
    await visible(customer,"当前暂未开放上传");
    const photoQuality = await advisor.request.get(f.base+"api/v3/quality");
    assert.equal(photoQuality.status(),200);
    const {cases:photoCases} = await photoQuality.json();
    assert.equal(photoCases.find(entry=>entry.packId==="08").answerStats.generated,1);
    console.log("Chrome 同案三问通过：拍法生成一次知识答复，张数待核实，上传按案件状态提示");
    await button(advisor,"群详情").click();
    await button(advisor,"查看岗位预警").click();
    await advisor.getByRole("dialog",{name:"岗位预警"}).waitFor();
    assert.equal(await advisor.getByRole("dialog").count(),1);
    await button(advisor,"返回").click();
    await advisor.getByRole("dialog",{name:"群详情"}).waitFor();
    assert.equal(await button(advisor,"查看岗位预警").evaluate(node=>node===document.activeElement),true);
    await button(advisor,"关闭").click();
    await button(advisor,"知识参考与规则").click();
    await visible(advisor,"仅理赔岗可见");
    await button(advisor,"关闭").click();
    const caseButton=button(customer,"查看我的案件");
    await caseButton.click();
    assert.equal(await customer.locator("#mobile").evaluate(node=>node.inert),true);
    assert.equal(await customer.locator("#mobile").evaluate(node=>getComputedStyle(node).filter.includes("blur")),true);
    await customer.keyboard.press("Escape");
    assert.equal(await caseButton.evaluate(node=>node===document.activeElement),true);
    assert.equal(await customer.locator("#mobile").evaluate(node=>node.inert),false);
    await button(customer,"补传资料").click();
    await button(customer,"关闭").click();
    await button(customer,"转人工").click();
    await act(advisor,"humanClaim");
    await act(advisor,"humanReply","我已接手，下一步核对查勘安排。");
    await visible(customer,"下一步核对查勘安排");
    await button(advisor,"约定下次反馈").click();
    await button(advisor,"发送反馈约定").click();
    await visible(customer,"下次反馈约定");
    await advisor.getByRole("button",{name:/^反馈进展/}).click();
    await advisor.locator("dialog textarea").fill("我正在联系查勘员核实到场安排，确认后会在群里告诉您。");
    await button(advisor,"发送跟进结果").click();
    await visible(customer,"正在联系查勘员核实到场安排");
    await snap(customer,"customer");
    await snap(advisor,"advisor");
    await select("01");
    await visible(advisor,"01 · 理赔联系");
    assert.ok(!((await advisor.locator("#mobile").innerText()).includes("下一步核对查勘安排")));
    await select("08");
    await visible(advisor,"下一步核对查勘安排");
    await advisor.reload();
    await visible(advisor,"下一步核对查勘安排");
    await button(advisor,"‹ 服务群").click();
    await button(advisor,"服务质量与交接记录").click();
    await visible(advisor,"60 秒内有效回复");
    await visible(advisor,"按时反馈");
    await snap(advisor,"quality");
    assert.equal(await customer.locator("#quality:visible").count(),0);
    await Promise.all([customer.close(),advisor.close()]);
    console.log("十群切换、重开、客户名片、资料、知识答复、转人工及质量明细通过");
  } finally { await f.stop(); }
}
// 关掉两端再用新上下文登录，排除靠前端定时器升级、打开页面才补发的情况。
async function offline() {
  const f=await fixture();
  try {
    const customer=await open(f.base,"c08",390);
    const advisor=await open(f.base,"a08");
    await act(customer,"contacted");
    await act(advisor,"groupCreated");
    await act(customer,"joined");
    await button(customer,"转人工").click();
    await visible(customer,"正在等待专属顾问接手");
    await Promise.all([customer.close(),advisor.close()]);
    await wait(122000);
    const staff=await open(f.base,"a08");
    const client=await open(f.base,"c08",390);
    await visible(client,"已提醒同事协助");
    assert.equal(await client.getByText(/替班理赔顾问|机构理赔主管|上级值守岗/).count(),0);
    await visible(staff,"已提醒上级值守岗");
    const response=await staff.request.get(f.base+"api/v3/quality");
    assert.equal(response.status(),200);
    const {cases:[{events,escalations}]}=await response.json();
    const start=events.find(e=>e.key==="human").at;
    assert.deepEqual(escalations.map(e=>e.seconds),[30,60,120]);
    for (const step of escalations) {
      const lag=step.at-start-step.seconds*1000;
      assert(lag>=0 && lag<2000);
      console.log(step.seconds,"秒离线升级，实际经过",step.at-start,"毫秒");
    }
    await act(staff,"humanClaim");
    await act(staff,"humanReply","我先为您核实查勘安排。");
    await visible(client,"已说明处理安排");
    assert.equal(await client.getByText("已提醒同事协助",{exact:false}).count(),0);
  } finally { await f.stop(); }
}
async function journey() {
  const f=await fixture({simulate:"adjuster"});
  try {
    await Promise.all(seats.map(async id=>{
      const customer=await open(f.base,"c"+id,Number(id)%2===0?390:1440);
      const actOn=(key,note)=>act(customer,key,note);
      await actOn("contacted");
      await actOn("joined");
      customer.setDefaultTimeout(80000);
      if (id==="08") await actOn("human");
      if (["01","02","06"].includes(id)) await actOn("self");
      if (id==="04") await actOn("requestOnsite");
      await actOn("photo");
      if (["02","05","09"].includes(id)) await actOn("rephoto");
      if (id==="05") await actOn("review");
      if (["03","05","07","08","10"].includes(id)) {
        await actOn("clientClaim");
        await actOn("clientSupply");
      }
      if (id==="06") {
        await actOn("billReview","请核对保险杠扣减项目。");
        await visible(customer,"已答复");
      }
      if (["01","02","06"].includes(id)) await actOn("quickConfirm");
      await button(customer,"评价本次服务").click();
      for (const entry of await customer.locator("dialog select").all()) await entry.selectOption(id==="10"?"2":"5");
      await button(customer,"提交评价").click();
      if (id==="10") await actOn("feedback");
      await visible(customer,"回访已完成");
      assert.equal(await customer.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
      await customer.reload();
      await visible(customer,"回访已完成");
      await customer.close();
      console.log("合成案",id,"顾问代演至回访通过");
    }));
  } finally { await f.stop(); }
}

try {
  if (paired) await rehearsal();
  else if (process.argv.includes("--offline")) await offline();
  else {
    if (!process.argv.includes("--journey-only")) await shared();
    if (!process.argv.includes("--desk-only")) await journey();
  }
  assert.deepEqual(errors,[]);
} finally { await browser.close(); }
