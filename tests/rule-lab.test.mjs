import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { checkAssessmentLock, route } from "../src/rules/engine.ts";
import { runRuleLab } from "../web/chat/rule-lab.js";

// 合成试验只向独立的本机 HTTP 服务提交数据，案件库在内存中。
const base = "/demos/claimagent";
let server;
let origin;

beforeAll(async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: { ...process.env, PORT: String(port), BASE_PATH: base, CHAT_BASE_PATH: "/demos/chat", DB_PATH: ":memory:" },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const [line] = await Promise.race([
    once(server.stdout, "data"),
    once(server, "exit").then(([code]) => { throw new Error(`规则试验服务提前退出（${code}）`); }),
  ]);
  expect(line.toString()).toContain(origin);
});

afterAll(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
});

it.each(["/demos/chat", `${base}/chat`])("两个挂载入口均取得规则引擎判定，试验不新增案件（%s）", async (chatMount) => {
  const lab = `${origin}${chatMount}/rule-lab.js`;
  const cases = `${origin}${base}/api/cases`;
  const before = await (await fetch(cases)).json();

  expect(await runRuleLab("assessment", lab)).toEqual([
    { label: "核损未通过", decision: checkAssessmentLock(false) },
    { label: "核损已通过", decision: checkAssessmentLock(true) },
  ]);
  const amounts = [4999, 5000, 5001, 9999, 10000];
  const outcomes = await runRuleLab("routing", lab);
  expect(outcomes.map(item => item.label)).toEqual(amounts.map(amount => `${amount.toLocaleString("zh-CN")} 元`));
  expect(outcomes.map(item => item.decision)).toEqual(amounts.map(estimatedAmount => route({
    id: "SIM-RULE-LAB",
    reportedAt: "2026-01-12T10:00:00+08:00",
    hasInjury: false,
    customerWantsOnsite: false,
    consentSelfService: true,
    riskFlags: [],
    estimatedAmount,
  })));

  expect(await (await fetch(cases)).json()).toEqual(before);
});

it("同源地址没有经过规则服务身份确认时，不发送试验数据", async () => {
  const request = vi.spyOn(globalThis, "fetch").mockImplementation(async () => Response.json({ ok: true, service: "other" }));
  try {
    await expect(runRuleLab("assessment", `${origin}/demos/chat/rule-lab.js`)).rejects.toThrow("规则服务不可用");
    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls.every(([url, options]) => url.pathname.endsWith("/api/health") && !options.method)).toBe(true);
  } finally {
    request.mockRestore();
  }
});
