import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { chromium } from "playwright";

// 只连接本次启动的服务，使用合成数据和独立内存数据库。
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const { port } = probe.address();
probe.close();
await once(probe, "close");

const server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
  env: { ...process.env, PORT: String(port), BASE_PATH: "", DB_PATH: ":memory:", BUSINESS_TIMEZONE: "Asia/Shanghai" },
  stdio: ["ignore", "pipe", "inherit"],
  timeout: 60_000,
});

let browser;
try {
  // 必须等子进程成功监听，端口争用或启动失败不能误测其他服务。
  const [line] = await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(([code]) => { throw new Error(`服务提前退出（${code}）`); }),
  ]);
  const origin = `http://127.0.0.1:${port}/`;
  assert.ok(line.toString().includes(origin), "服务启动地址与预期不一致");

  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(8_000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.clock.setFixedTime(new Date("2026-01-12T10:00:00+08:00"));
  // 等初始化末尾的时间轴请求，确保分流和护栏按钮已经绑定。
  await Promise.all([page.waitForResponse(origin + "api/fuse/0"), page.goto(origin)]);

  const visible = (selector, hasText) => page.locator(selector).filter({ hasText }).waitFor({ state: "visible" });
  await visible("#health", "在线");

  const routeUrl = origin + "api/route";
  const input = page.getByPlaceholder("输入报案描述（演示用）");
  const run = async (text) => {
    await input.fill(text);
    await page.getByRole("button", { name: "运行分流" }).click();
  };
  const assertRoute = async (text, rule, reason, step, customerMessage) => {
    await visible("#chat .user", text);
    await visible("#chat .agent", customerMessage);
    await visible("#decision", rule);
    await visible("#decision", reason);
    await visible("#steps li", step);
    const customerText = await page.locator("#chat .agent").allTextContents();
    assert.deepEqual(customerText, [customerMessage]);
    assert.doesNotMatch(customerText[0], /D9_|R5_|护栏|门槛|风控|¥|\d+\s*元/);
  };

  // 旧请求的响应取自真实服务，等新操作完成后才交给 Chromium。
  for (const scenario of ["重案", "空输入", "请求失败", "旧请求失败后的重案"]) {
    const latestIsMajor = scenario === "重案" || scenario === "旧请求失败后的重案";
    const older = "合成示例，估损 3200 元，同意自助";
    const newer = {
      重案: "合成示例，估损 18000 元",
      空输入: "",
      请求失败: "合成示例，估损 6300 元",
      旧请求失败后的重案: "合成示例，估损 18000 元",
    }[scenario];
    const responseReady = Promise.withResolvers();
    const releaseResponse = Promise.withResolvers();
    const delayOlder = async (route) => {
      const { estimatedAmount } = route.request().postDataJSON();
      if (estimatedAmount === 3200) {
        try {
          const reply = scenario === "旧请求失败后的重案"
            ? { status: 503 }
            : { response: await route.fetch({ timeout: 8_000 }) };
          responseReady.resolve();
          await releaseResponse.promise;
          await route.fulfill(reply);
        } catch (error) {
          responseReady.reject(error);
          throw error;
        }
      } else if (scenario === "请求失败") {
        await route.fulfill({ status: 503 });
      } else {
        await route.continue();
      }
    };
    await page.route(routeUrl, delayOlder);
    try {
      await Promise.all([page.waitForRequest(routeUrl), run(older), responseReady.promise]);
      await visible("#decision", "正在分流");
      assert.equal(await page.locator("#steps li").count(), 0);
      await run(newer);
      if (latestIsMajor) {
        await assertRoute(newer, "R5_MAJOR_CASE", "达到重案门槛", "锁定重案轨", "后续由理赔人员与您联系，确认现场情况。");
      } else {
        const message = scenario === "空输入" ? "请输入报案描述" : "分流请求失败，请重试";
        await visible("#chat .agent", message);
        await visible("#decision", message);
        assert.equal(await page.locator("#steps li").count(), 0);
      }
      const screens = page.locator("#chat, #decision, #steps");
      const latest = await screens.allTextContents();
      const oldResponse = page.waitForResponse((response) =>
        response.url() === routeUrl && response.request().postDataJSON()?.estimatedAmount === 3200);
      releaseResponse.resolve();
      await (await oldResponse).finished();
      await page.waitForLoadState("networkidle");
      assert.deepEqual(await screens.allTextContents(), latest, `迟到响应覆盖了${scenario}`);
      console.log(`迟到响应不会覆盖最新${scenario}`);
    } finally {
      releaseResponse.resolve();
      await page.unroute(routeUrl, delayOlder);
    }
  }

  const selfService = ["D9_SELF_SERVICE", "放行极速自助", "影像五维防伪校验", "您可以按提示继续线上自助拍照。"];
  const handover = ["D9_NEED_CONSENT", "转人工确认服务方式", "转人工确认服务方式", "后续由工作人员与您确认办理方式。"];
  const onsite = ["D9_FORCED_ONSITE", "强制现场查勘", "派专职查勘或合规代查勘", "后续由查勘人员与您联系，请留意来电。"];
  const major = ["R5_MAJOR_CASE", "达到重案门槛", "锁定重案轨", "后续由理赔人员与您联系，确认现场情况。"];
  for (const [description, expectedFacts, expectedRoute] of [
    ["车辆刮擦，估损 3200 元", { consentSelfService: false }, handover],
    ["估损 3200 元，拒绝自助", { consentSelfService: false }, handover],
    ["估损 3200 元，不同意自助", { consentSelfService: false }, handover],
    ["估损 3200 元，请转人工", { consentSelfService: false }, handover],
    ["估损 3200 元，同意自助，请转人工", { consentSelfService: false }, handover],
    ["估损 3200 元，同意自助？", { consentSelfService: false }, handover],
    ["估损 3200 元，同意自助，不同意自助", { consentSelfService: false }, handover],
    ["估损 3200 元，愿意线上自助，无人伤，不需要到场", { consentSelfService: true, hasInjury: false, customerWantsOnsite: false }, selfService],
    ["估损 3200 元，同意自助，无人受伤，不要现场查勘", { consentSelfService: true, hasInjury: false, customerWantsOnsite: false }, selfService],
    ["估损 3200 元，同意自助，有人受伤", { hasInjury: true }, onsite],
    ["估损 3200 元，同意自助，请查勘员到场", { customerWantsOnsite: true }, onsite],
    ...["1.2 万元", "12,000 元", "12000 元"].map((amount) => [`估损 ${amount}`, { estimatedAmount: 12000 }, major]),
    ...["水淹", "火烧", "盗抢"].map((risk) => [`车辆${risk}，估损 3200 元，同意自助`, { riskFlags: ["major_case"] }, major]),
  ]) {
    const text = `合成示例，${description}`;
    const [request] = await Promise.all([page.waitForRequest(routeUrl), run(text)]);
    const facts = request.postDataJSON();
    for (const [field, value] of Object.entries({ estimatedAmount: 3200, ...expectedFacts })) {
      assert.deepEqual(facts[field], value, `${description} 的 ${field}`);
    }
    await assertRoute(text, ...expectedRoute);
    console.log(`${description} → ${expectedRoute[0]}，前后台一致`);
  }

  const routeRequests = [];
  const collectRouteRequest = (request) => { if (request.url() === routeUrl) routeRequests.push(request); };
  page.on("request", collectRouteRequest);
  try {
    for (const text of ["", "合成示例，估损不清楚，编号 12345", "合成示例，保费 3200 元，同意自助", "合成示例，估损 8000 到 12000 元", "合成示例，保费 3200 元，估损不清楚", "合成示例，估损不确定是否 3200 元"]) {
      await run(text);
      const message = text ? "请输入明确的估损金额" : "请输入报案描述";
      await visible("#chat .agent", message);
      await visible("#decision", message);
      assert.equal(await page.locator("#steps li").count(), 0);
    }
    await page.waitForLoadState("networkidle");
    assert.deepEqual(routeRequests, [], "无有效金额时发送了分流请求");
    console.log("空输入和不明确金额不会提交分流");
  } finally {
    page.off("request", collectRouteRequest);
  }

  await page.getByRole("button", { name: "核损锁 R4" }).click();
  await visible("#guard-out", "R4_ASSESSMENT_LOCK");
  assert.equal(JSON.parse(await page.locator("#guard-out").innerText()).effect, "deny");
  assert.deepEqual(errors, []);
  console.log(`R4_ASSESSMENT_LOCK 通过，核损未通过时拒绝下发。Chromium ${browser.version()}，1440×960`);
} finally {
  server.kill();
  await browser?.close();
}
