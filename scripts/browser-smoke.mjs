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

  for (const [text, rule, reason, step] of [
    ["合成示例，车辆刮擦，估损 3200 元", "D9_SELF_SERVICE", "放行极速自助", "影像五维防伪校验"],
    ["合成示例，估损 3200 元，拒绝自助", "D9_NEED_CONSENT", "转人工确认服务方式", "转人工确认服务方式"],
  ]) {
    await page.getByPlaceholder("输入报案描述（演示用）").fill(text);
    await page.getByRole("button", { name: "运行分流" }).click();
    await visible("#chat .user", text);
    await visible("#chat .agent", reason);
    await visible("#decision", rule);
    await visible("#steps li", step);
    console.log(`${rule} 通过，前台和后台均显示预期结果`);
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
