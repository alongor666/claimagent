import assert from "node:assert/strict";
import { chromium } from "playwright";

const url = process.env.ROADSHOW_URL || "http://127.0.0.1:8790/demos/chat/roadshow.html";
const browser = await chromium.launch({ channel: "chrome", headless: true });

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const pageErrors = [];
  const businessWrites = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  page.on("request", request => {
    if (request.method() !== "GET" && /\/api\/(?:journeys|route|guardrails)/.test(request.url())) {
      businessWrites.push(`${request.method()} ${request.url()}`);
    }
  });

  await page.goto(url, { waitUntil: "networkidle" });
  assert.equal(await page.locator("main > section").count(), 12, "路演应保留十二页");
  assert.equal(await page.locator("nav[aria-label='四幕讲解'] a").count(), 4, "路演应保留四幕导航");

  await page.goto(`${url}#02`, { waitUntil: "networkidle" });
  const knowledge = await page.locator('section[id="02"]').innerText();
  for (const text of ["公司手册", "一线调研", "业务审核", "合成用例", "按角色展示"]) {
    assert.ok(knowledge.includes(text), `第 02 页缺少知识链节点：${text}`);
  }

  await page.goto(`${url}#09`, { waitUntil: "networkidle" });
  assert.equal(await page.locator("#ruleLabMount .rule-lab__trial").count(), 2, "第 09 页应显示两组规则对照");
  assert.ok((await page.locator('section[id="09"]').innerText()).includes("正式阈值须经业务与合规校准"));

  assert.deepEqual(businessWrites, []);
  const buttons = page.locator(".rule-lab__run");
  for (const button of await buttons.all()) await button.click();
  await page.getByText("规则服务已返回 5 组结果。").waitFor();
  await page.getByText("规则服务已返回 2 组结果。").waitFor();
  assert.deepEqual(await page.locator(".rule-lab__outcome").allTextContents(),
    ["自助查勘", "自助查勘", "现场查勘", "现场查勘", "重案处理", "拦截", "放行"]);
  assert.equal(businessWrites.length, 7);
  assert.ok(businessWrites.every(item => /\/api\/(?:route|guardrails\/assessment)$/.test(item)));
  businessWrites.length = 0;

  await page.goto(`${url}#12`, { waitUntil: "networkidle" });
  await page.locator("#prev").click();
  assert.equal(new URL(page.url()).hash, "#11", "上一页应回到第 11 页");
  await page.locator("#next").click();
  assert.equal(new URL(page.url()).hash, "#12", "下一页应回到第 12 页");
  const clips = page.locator('section[id="12"] .point-order__clips a');
  assert.equal(await clips.count(), 3, "第 12 页应有三段合成片段入口");
  assert.deepEqual(await clips.allTextContents(), ["观看第 04 段 ↗", "观看第 05 段 ↗", "观看第 06 段 ↗"]);
  assert.deepEqual(await clips.evaluateAll(links => links.map(link => link.getAttribute("href"))), [
    "series.local.html#04", "series.local.html#05", "series.local.html#06",
  ]);
  assert.deepEqual(await clips.evaluateAll(links => links.map(link => link.target)), ["_blank", "_blank", "_blank"]);
  const [clipPage] = await Promise.all([
    page.waitForEvent("popup"),
    clips.first().click(),
  ]);
  await clipPage.waitForLoadState("domcontentloaded");
  assert.equal(new URL(clipPage.url()).hash, "#04", "预录片段应打开所选段落");
  assert.equal(new URL(page.url()).hash, "#12", "观看片段后原路演页应保留在第 12 页");
  await clipPage.close();
  const liveLink = page.locator('section[id="12"] .point-order__live-link');
  assert.equal(await liveLink.getAttribute("href"), "live.html", "实时入口不应带预选案件参数");
  assert.equal(await liveLink.getAttribute("target"), "_blank", "离开路演时应保留原页位置");
  assert.ok((await page.locator('section[id="12"]').innerText()).includes("不预选、不创建案件"));
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(await clips.first().isVisible(), "窄屏仍应显示合成片段入口");
  assert.ok(await liveLink.isVisible(), "窄屏仍应显示实时对练入口");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "窄屏路演不应横向溢出");
  assert.deepEqual(businessWrites, [], "浏览路演不得发出规则写入或建案请求");
  assert.deepEqual(pageErrors, [], "路演页面不得出现未处理脚本异常");

  console.log("Chrome smoke passed: 4 acts, 12 pages, knowledge chain, rule lab mount, 3 synthetic clips, original-page return, narrow layout, live-entry boundary, no case-creation requests.");
} finally {
  await browser.close();
}
