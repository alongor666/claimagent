import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CaseFacts } from "../src/types";

// 合成案例。使用独立子进程和内存库，通过真实 HTTP 验证请求边界。
const facts: CaseFacts = {
  id: "C-API-TEST",
  reportedAt: "2026-01-12T10:00:00+08:00",
  estimatedAmount: 3200,
  hasInjury: false,
  customerWantsOnsite: false,
  consentSelfService: true,
  riskFlags: [],
  photos: [],
};
const acceptance = { lossAssessorId: "u1", acceptorId: "u2", amount: 50000, onsite: true };

let server: ChildProcess | undefined;
let origin: string;

beforeAll(async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  await new Promise<void>((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
  origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
    env: {
      ...process.env,
      PORT: String(port),
      BASE_PATH: "",
      DB_PATH: ":memory:",
      BUSINESS_TIMEZONE: "Asia/Shanghai",
    },
    stdio: ["ignore", "pipe", "ignore"],
  });
  const [line] = await Promise.race([
    once(server.stdout!, "data"),
    once(server, "exit").then(([code]) => { throw new Error(`服务提前退出（${code}）`); }),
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

function post(path: string, payload: unknown) {
  return fetch(origin + "/api/" + path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

it("仅在超过 24 小时后返回三级熔断", async () => {
  for (const [hours, level] of [[23.99, "L2"], [24, "L2"], [24.01, "L3"]] as const) {
    const response = await fetch(origin + "/api/fuse/" + hours);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ hours, level });
  }
});

describe("分流接口", () => {
  it.each([
    [facts, "D9_SELF_SERVICE"],
    [{ ...facts, consentSelfService: false }, "D9_NEED_CONSENT"],
    [{ ...facts, estimatedAmount: 10000 }, "R5_MAJOR_CASE"],
    [{ ...facts, estimatedAmount: 0, riskFlags: ["major_case"] }, "R5_MAJOR_CASE"],
    [{ ...facts, reportedAt: "2026-01-12T15:00:00Z" }, "D9_FORCED_ONSITE"],
  ])("接受合规案情并返回 %s 对应的规则", async (body, ruleId) => {
    const response = await post("route", body);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ decision: { ruleId } });
  });

  it("接受所有既有合成样例", async () => {
    const list = await fetch(origin + "/api/cases");
    const { cases } = await list.json();
    expect(cases.length).toBeGreaterThan(0);
    for (const item of cases) {
      const response = await post("route", item.facts);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ caseId: item.facts.id, decision: item.decision });
    }
  });

  it.each([
    ["id", "  "],
    ["reportedAt", undefined],
    ["reportedAt", "2026-02-30T10:00:00+08:00"],
    ["reportedAt", "2026-01-12T10:00:00"],
    ["reportedAt", "无效时间"],
    ["estimatedAmount", -1],
    ["estimatedAmount", "3200"],
    ["hasInjury", "false"],
    ["customerWantsOnsite", "false"],
    ["consentSelfService", "false"],
    ["riskFlags", undefined],
    ["riskFlags", "major_case"],
    ["riskFlags", [null]],
    ["photos", [{}]],
    ["assessmentApproved", "false"],
    ["demoLowCarbon", { part: "bumper", damageCm: -1, replaceQuote: 2500 }],
  ])("拒绝无效案情字段 %s（%j）", async (field, value) => {
    const response = await post("route", { ...facts, [field]: value });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining(field) });
  });

  it("为格式错误的 JSON 返回明确的 400", async () => {
    const response = await fetch(origin + "/api/route", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{",
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("JSON") });
  });

  it("拒绝 JSON 指数溢出的金额", async () => {
    const response = await fetch(origin + "/api/route", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(facts).replace("3200", "1e999"),
    });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining("estimatedAmount") });
  });
});

describe("护栏接口", () => {
  it.each([
    ["assessment", { approved: false }, "R4_ASSESSMENT_LOCK", "deny"],
    ["assessment", { approved: true }, "R4_ASSESSMENT_LOCK", "allow"],
    ["photo", { source: "gallery" }, "R8_IMAGE_SOURCE", "deny"],
    ["photo", { source: "camera", gpsKm: 1 }, "R8_IMAGE_SOURCE", "allow"],
    ["photo", { source: "camera", gpsKm: 1.1 }, "R8_GPS_DEVIATION", "escalate"],
    ["acceptance", { ...acceptance, onsite: false }, "R3_ONSITE_ACCEPTANCE", "require_human"],
    ["acceptance", { ...acceptance, onsite: undefined }, "R3_ONSITE_ACCEPTANCE", "require_human"],
    ["acceptance", acceptance, "R3_ACCEPTANCE_SEPARATION", "allow"],
    ["acceptance", { lossAssessorId: "u1", acceptorId: " u1 ", amount: 1000 }, "R3_ACCEPTANCE_SEPARATION", "deny"],
  ])("%s 接收合法载荷 %j 并保留规则结果", async (kind, body, ruleId, effect) => {
    const response = await post("guardrails/" + kind, body);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ruleId, effect });
  });

  it.each([
    ["assessment", {}, "approved"],
    ["assessment", { approved: "false" }, "approved"],
    ["photo", {}, "source"],
    ["photo", { source: "unknown" }, "source"],
    ["photo", { source: "camera", gpsKm: "1.1" }, "gpsKm"],
    ["photo", { source: "camera", gpsKm: -0.1 }, "gpsKm"],
    ["photo", { source: "camera", takenAt: "无效时间" }, "takenAt"],
    ["acceptance", { ...acceptance, lossAssessorId: "" }, "lossAssessorId"],
    ["acceptance", { ...acceptance, acceptorId: undefined }, "acceptorId"],
    ["acceptance", { ...acceptance, amount: undefined }, "amount"],
    ["acceptance", { ...acceptance, amount: -1 }, "amount"],
    ["acceptance", { ...acceptance, amount: "50000" }, "amount"],
    ["acceptance", { ...acceptance, onsite: "false" }, "onsite"],
  ])("%s 拒绝无效载荷 %j", async (kind, body, field) => {
    const response = await post("guardrails/" + kind, body);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining(field) });
  });
});
