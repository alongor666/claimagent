// 本机合成演练。用真实页面与独立席位核对文字层级，不请求外部字体。
import assert from "node:assert/strict";
import { readdir, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { fixture } from "./v3-fixture.mjs";

const app = await fixture({ experience: true, v5: true, liveStage: true });
const widths = [
  { width: 390, height: 844 },
  { width: 440, height: 956 },
  { width: 1920, height: 1080 },
];
const captures = process.env.CLAIM_TYPE_CAPTURE_DIR;
const size = locator => locator.evaluate(node => parseFloat(getComputedStyle(node).fontSize));
const button = (page, name) => page.getByRole("button", { name, exact: true });
const pages = (await readdir("web/chat")).filter(name => name.endsWith(".html")).sort();
const foreignFonts = [];
let browser;

try {
  browser = await chromium.launch({ channel: "chrome", headless: true });
  if (captures) await mkdir(captures, { recursive: true });

  async function open(seat, route, viewport = widths[1]) {
    const page = await browser.newPage({ viewport, ...(seat === "manager" ? {
      extraHTTPHeaders: { "x-claim-platform-mode": "regular" },
    } : {}) });
    if (seat) await page.context().addCookies([{ name: "demoSeat", value: seat, url: app.base }]);
    page.on("request", request => {
      if (request.resourceType() === "font" && new URL(request.url()).origin !== new URL(app.base).origin) {
        foreignFonts.push(request.url());
      }
    });
    const response = await page.goto(app.base + route);
    assert.ok(response.ok(), route);
    return page;
  }

  for (const name of pages) {
    for (const viewport of widths) {
      const seat = name === "v5-show.html" ? "manager" : name === "v4-live-stage.html" ? app.liveStageLogin : "c02";
      const page = await open(seat, name, viewport);
      const styles = await page.evaluate(() => {
        const root = getComputedStyle(document.documentElement);
        return {
          css: [...document.styleSheets].filter(sheet => sheet.href?.endsWith("/typography.css")).length,
          font: root.fontFamily,
          viewport: innerWidth,
          width: document.documentElement.scrollWidth,
        };
      });
      assert.equal(styles.css, 1, name);
      assert.match(styles.font, /PingFang SC/, name);
      assert.ok(styles.width <= styles.viewport + 1, name + " 页面横向溢出 " + JSON.stringify(styles));
      await page.close();
    }
  }

  const customer = await open("c02", "v3.html");
  const employee = await open("a02", "v3.html");
  const manager = await open("manager", "manager-workspace.html", widths[2]);

  await customer.locator('[data-action="contacted"]').click();
  await employee.locator('[data-action="groupCreated"]').click();
  await customer.locator('[data-action="joined"]').click();
  await employee.locator('[data-action="firstReply"]').click();
  const reply = "示例反馈，我来核对本次查勘安排。";
  await employee.getByRole("dialog").locator("textarea").fill(reply);
  await button(employee.getByRole("dialog"), "提交").click();

  for (const page of [customer, employee]) {
    const message = page.locator(".bubble").filter({ hasText: reply }).first();
    await message.waitFor();
    for (const viewport of widths) {
      await page.setViewportSize(viewport);
      assert.equal(await size(message), 16);
      assert.equal(await size(page.locator(".sender").first()), 12);
      assert.equal(await size(page.locator(".bar-title")), 18);
      assert.ok(await size(page.locator(".shortcuts button").first()) >= 14);
    }
  }

  const panels = [
    [customer, "查看我的案件", true],
    [customer, "补传资料", true],
    [employee, "案件工单", false],
    [employee, "知识参考与规则", true],
  ];
  for (const [page, title, viaMore] of panels) {
    await page.setViewportSize(widths[0]);
    if (viaMore) {
      await page.getByRole("button", { name: "更多", exact: true }).click();
      await page.getByRole("dialog", { name: "更多功能" }).getByRole("button", { name: title, exact: true }).click();
    } else {
      await page.getByRole("button", { name: title, exact: true }).click();
    }
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    assert.equal(await size(dialog.locator("#sheet-title")), 16, title);
    assert.ok(await dialog.evaluate(node => node.getBoundingClientRect().width <= innerWidth), title);
    await button(dialog, "关闭").click();
  }

  await manager.locator("#groups button").first().waitFor();
  assert.ok(await size(manager.locator(".measures strong:not(.measure-empty)").first()) >
    await size(manager.locator(".measures .measure-empty").first()), "空样本说明弱于实际数值");
  for (const viewport of widths) {
    await manager.setViewportSize(viewport);
    assert.ok(await size(manager.locator("main h1")) > await size(manager.locator("#flow-title")));
    assert.ok(await size(manager.locator("#flow-title")) > await size(manager.locator("#manager-shortcuts a").first()));
    assert.ok(await size(manager.locator("#observed")) < await size(manager.locator("#detail > p").first()));
  }

  const roadshow = await open(app.liveStageLogin, "v4-show.html", widths[2]);
  await button(roadshow, "进入现场互动").click();
  await roadshow.getByLabel("案件", { exact: true }).selectOption("02");
  await button(roadshow, "确认同案并展示").click();
  const customerPane = roadshow.locator('.claim-live-grid [data-pane="customer"]');
  const timeline = customerPane.locator(".claim-frame-scroll");
  const displayedReply = timeline.getByText(reply, { exact: true });
  await displayedReply.waitFor();
  const headingSizes = await Promise.all((await roadshow.locator(".claim-live-grid .claim-frame-head h2").all()).map(size));
  assert.deepEqual(headingSizes, [16, 16, 16]);
  assert.equal(await size(displayedReply), 16);
  assert.equal(await size(timeline.locator("time").first()), 12);

  if (captures) {
    await customer.setViewportSize(widths[1]);
    await employee.setViewportSize(widths[1]);
    await customer.screenshot({ path: join(captures, "客户-手机.png") });
    await employee.screenshot({ path: join(captures, "员工-手机.png") });
    await manager.screenshot({ path: join(captures, "管理-桌面.png") });
    await roadshow.screenshot({ path: join(captures, "实操-宽屏.png") });
  }
  assert.deepEqual(foreignFonts, []);
  console.log(`Chrome ${pages.length} 个页面 × ${widths.length} 档屏幕通过，共用字体、手机弹层与宽屏三端层级通过。`);
} finally {
  await browser?.close();
  await app.stop();
}
