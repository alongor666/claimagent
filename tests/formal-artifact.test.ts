import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const sourceRoot = process.cwd();
const bundle = "./formal-health.cjs";
const digest = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
// 进程内注入的测试端口只存在于测试，不进入构件。任何业务调用都使测试失败。
const isolatedAdapters = `
  const { startFormalHealthProbe } = require("./formal-health.cjs");
  const unexpected = () => { throw new Error("探针不应请求业务或外部模型"); };
  const ports = {
    identity: { resolveActor: unexpected, canAccessCase: unexpected },
    messaging: { deliveryMode: "direct_send", sendOutbound: unexpected },
    coreClaim: {
      getCaseState: unexpected, searchKnowledge: unexpected,
      listPartnerRepairShops: unexpected, executeAction: unexpected,
    },
    modelGatewayOptions: { invoke: unexpected },
  };
`;

describe("独立正式构件", () => {
  let isolated: string;
  beforeAll(() => {
    isolated = mkdtempSync(join(tmpdir(), "claimagent-formal-"));
    execFileSync(process.execPath, ["scripts/build-formal.mjs", isolated], { cwd: sourceRoot, timeout: 15_000 });
  }, 20_000);
  afterAll(() => {
    if (isolated) rmSync(isolated, { recursive: true, force: true });
  });

  function run(...args: string[]) {
    return spawnSync(process.execPath, args, { cwd: isolated, encoding: "utf8", timeout: 8_000 });
  }

  it("只产出构件和清单，并绑定当前提交、锁文件、实际输入和程序摘要", () => {
    expect(readdirSync(isolated).sort()).toEqual(["formal-health.cjs", "manifest.json"]);
    const manifest = JSON.parse(readFileSync(join(isolated, "manifest.json"), "utf8"));
    const expectedSource = (path: string) => manifest.dirty
      ? readFileSync(path)
      : execFileSync("git", ["show", `${manifest.commit}:${path}`]);
    const lockText = expectedSource("bun.lock").toString("utf8");
    const esbuildVersion = /"esbuild":\s*\[\s*"esbuild@([^"@]+)"/.exec(lockText)?.[1];
    expect(manifest).toMatchObject({
      commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
      lockSha256: digest(expectedSource("bun.lock")),
      esbuild: esbuildVersion,
      bundle: { file: "formal-health.cjs", sha256: digest(readFileSync(join(isolated, bundle))) },
      external: ["node:crypto", "node:http", "node:net"],
    });
    const expectedInputs = [
      "src/adapters/prod/assembly.ts", "src/adapters/prod/formal-health.ts",
      "src/adapters/prod/pii-gateway.ts", "src/adapters/prod/prod-clock.ts", "src/core/runtime.ts",
    ];
    expect(manifest.inputs).toEqual(Object.fromEntries(expectedInputs.map(path => [path, digest(expectedSource(path))])));
  });

  it("直接运行构件时缺正式端口，退出且不监听", () => {
    const result = run(bundle);
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("正式身份端口缺失或不完整");
    expect(result.stdout).toBe("");
  });

  it.each([
    ["测试缺失身份", "ports.identity = undefined;", "正式身份端口缺失或不完整"],
    ["测试缺失消息", "ports.messaging = undefined;", "正式消息端口缺失或不完整"],
    ["测试缺失核心", "ports.coreClaim = undefined;", "正式理赔核心端口缺失或不完整"],
    ["身份只能登录不能核验案件", "delete ports.identity.canAccessCase;", "正式身份端口缺失或不完整"],
    ["消息只有模式无发送方法", "delete ports.messaging.sendOutbound;", "正式消息端口缺失或不完整"],
    ["核心不能读取案件", "delete ports.coreClaim.getCaseState;", "正式理赔核心端口缺失或不完整"],
    ["测试缺少核心方法", "delete ports.coreClaim.executeAction;", "正式理赔核心端口缺失或不完整"],
    ["测试空身份对象", "ports.identity = {};", "正式身份端口缺失或不完整"],
    ["测试无效消息模式", "ports.messaging.deliveryMode = 'invalid';", "正式消息端口缺失或不完整"],
    ["测试无效模型调用配置", "ports.modelGatewayOptions.invoke = 'invalid';", "正式脱敏模型网关配置无效"],
    ["测试网关未就绪", "ports.modelGatewayOptions.timeoutMs = 0;", "正式环境缺少已就绪的敏感信息脱敏模型网关"],
  ])("%s 时先拒绝启动", (_name, brokenConfiguration, error) => {
    const result = run("-e", isolatedAdapters + brokenConfiguration + "startFormalHealthProbe(ports, 0);");
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(error);
    expect(result.stdout).toBe("");
  });

  it("拒绝非数字端口参数", () => {
    const result = run("-e", isolatedAdapters + 'startFormalHealthProbe(ports, "invalid");');
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("正式探针监听端口无效");
  });

  it("无源码和静态目录时只提供本机健康探针", () => {
    const result = run("-e", isolatedAdapters + `
      const assert = require("node:assert/strict");
      const { once } = require("node:events");
      (async () => {
        const server = startFormalHealthProbe(ports, 0);
        try {
          await once(server, "listening");
          const { address, port } = server.address();
          assert.equal(address, "127.0.0.1");
          const base = "http://" + address + ":" + port;
          const healthy = await fetch(base + "/healthz");
          assert.equal(healthy.status, 200);
          assert.deepEqual(await healthy.json(), { ok: true, environment: "prod" });
          for (const prefix of ["", "/demos/chat", "/demos/claimagent/chat"]) {
            for (const [method, path] of [
              ["GET", "/api/v3/rooms"], ["POST", "/api/v3/rooms/example/session"],
              ["GET", "/api/journeys/example"], ["POST", "/api/journeys/example/actions"],
              ["POST", "/api/journeys/example/proposals/example/resolve"],
            ]) {
              const denied = await fetch(base + prefix + path, { method, redirect: "manual" });
              assert.equal(denied.status, 404, method + " " + prefix + path);
              assert.equal(await denied.text(), "");
            }
          }
          for (const route of ["/", "/plan", "/data/seed.json", "/demos/chat/v3.html",
              "/demos/claimagent/chat/v3.html", "/demos/chat/api/journeys",
              "/demos/claimagent/chat/api/journeys", "/demos/chat/v4-show.html",
              "/demos/claimagent/chat/v4-show.html"]) {
            const response = await fetch(base + route);
            assert.equal(response.status, 404, route);
          }
          assert.equal((await fetch(base + "/healthz", { method: "POST" })).status, 404);
          for (const path of ["/demos/chat/ws", "/demos/claimagent/chat/ws"]) {
            const socket = new WebSocket("ws://" + address + ":" + port + path);
            await new Promise((resolve, reject) => {
              socket.addEventListener("error", resolve, { once: true });
              socket.addEventListener("open", () => reject(new Error("演练通道意外开放")), { once: true });
            });
          }
        } finally {
          await new Promise((resolve) => server.close(resolve));
        }
      })().catch((failure) => { console.error(failure); process.exitCode = 1; });
    `);
    expect(result.error).toBeUndefined();
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
  }, 10_000);
});
