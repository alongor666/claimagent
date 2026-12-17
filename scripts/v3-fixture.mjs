// 仅供本机合成演练使用。平台校验使用临时监听，模型不发起任何网络请求。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fork } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";

export const seats = Array.from({ length: 10 }, (_, i) => String(i + 1).padStart(2, "0"));
export const sampleAnswer = "请拍摄全景和受损部位的清晰近照。避开反光。";

if (process.send && process.argv[2] === "--fixture") {
  process.chdir(process.argv[3]);
  globalThis.fetch = async (url, init) => {
    assert.equal(url, "https://model.invalid/chat/completions");
    const { candidate } = JSON.parse(JSON.parse(init.body).messages[1].content);
    await wait(90, undefined, { signal: init.signal });
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answer: candidate || sampleAnswer }) } }] });
  };
  process.on("disconnect", () => process.exit());
  await import("../src/server.ts");
}

export async function fixture({ shared = false, port = 0, simulate, experience = false, improvement = false } = {}) {
  assert(Number.isInteger(port) && port >= 0 && port <= 65535);
  assert(!simulate || ["customer", "adjuster"].includes(simulate));
  assert(!improvement || experience);
  const dir = mkdtempSync(join(tmpdir(), "v3-demo-"));
  const socketPath = process.platform === "win32" ? "\\\\.\\pipe\\v3-" + crypto.randomUUID() : join(dir, "id.sock");
  const platform = createServer((req, res) => {
    const id = /^demoSeat=([ca](?:0[1-9]|10)|manager)$/.exec(req.headers.cookie || "")?.[1];
    if (!id) { res.writeHead(401).end(); return; }
    if (id === "manager" && !experience) { res.writeHead(401).end(); return; }
    res.end(JSON.stringify({ success: true, data: { username: id, tokenType: "session", mustChangePassword: false } }));
  });
  let worker;
  const stop = async () => {
    if (worker && worker.exitCode === null && worker.signalCode === null) {
      worker.kill();
      await once(worker, "exit");
    }
    platform.close();
    rmSync(dir, { recursive: true, force: true });
  };
  try {
    mkdirSync(join(dir, "data"));
    copyFileSync("data/seed.json", join(dir, "data/seed.json"));
    symlinkSync(resolve("web"), join(dir, "web"), "junction");
    writeFileSync(join(dir, "data/knowledge.local.json"), JSON.stringify({ version: "demo", topics: [{
      title: "拍摄", terms: ["照片怎么拍"], refs: [{ ref: "S-1", kind: "handbook", summary: "演练拍照要点", approvedReply: sampleAnswer }],
    }] }));
    writeFileSync(join(dir, "mock"), "fixture");
    writeFileSync(join(dir, "seats.json"), JSON.stringify({
      session: { socketPath, path: "/identity", cookie: "demoSeat" }, batch: "fixture",
      seats: seats.map(packId => ({ packId, customer: "c" + packId, adjuster: "a" + (shared ? "01" : packId), simulate })),
    }));
    const managerConfig = join(dir, "manager.json");
    const improvementConfig = join(dir, "improvement.json");
    const hash = value => createHash("sha256").update(value).digest("hex");
    const managerAccess = names => writeFileSync(managerConfig, JSON.stringify({
      batch: "fixture", session: { socketPath, path: "/identity", cookie: "demoSeat" },
      managerHashes: names.map(hash),
    }), { mode: 0o600 });
    if (experience) managerAccess(["manager"]);
    if (improvement) {
      const policy = JSON.stringify({ batch: "fixture", managerHash: hash("manager"),
        configuredByHash: hash("configuration"), reviewerHash: hash("reviewer"), expiresAt: Date.now() + 3_600_000 });
      writeFileSync(improvementConfig, policy, { mode: 0o600 });
      writeFileSync(improvementConfig + ".review.json", JSON.stringify({
        policyDigest: hash(policy), reviewedByHash: hash("reviewer"), reviewedAt: Date.now(), approvalRef: "fixture-grant",
      }), { mode: 0o600 });
    }
    platform.listen(socketPath);
    await once(platform, "listening");
    if (!port) {
      const probe = createServer().listen(0, "127.0.0.1");
      await once(probe, "listening");
      port = probe.address().port;
      await new Promise(resolve => probe.close(resolve));
    }
    const base = "http://127.0.0.1:" + port + "/demos/chat/";
    worker = fork(fileURLToPath(import.meta.url), ["--fixture", dir], {
      execArgv: ["--import", "tsx"],
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOST: "127.0.0.1", PORT: String(port),
        DB_PATH: ":memory:", CLAIM_V3_CONFIG: join(dir, "seats.json"), CLAIM_KNOWLEDGE_MODEL: "fixture",
        CLAIM_KNOWLEDGE_BASE: "https://model.invalid", CLAIM_KNOWLEDGE_KEY_FILE: join(dir, "mock"),
        CLAIM_KNOWLEDGE_AUTO_TOPICS: "拍摄", ...(experience ? {
          CLAIM_V3_EXPERIENCE_BATCH: "fixture", CLAIM_V3_MANAGER_CONFIG: managerConfig,
        } : {}), ...(improvement ? { CLAIM_V3_IMPROVEMENT_CONFIG: improvementConfig } : {}) },
    });
    for (let i = 0; i < 150 && worker.exitCode === null; i++) {
      await wait(100);
      const result = await fetch(base + "api/v3/rooms", { redirect: "error" }).catch(() => null);
      if (result?.status === 401) return { base, stop, revokeManager: () => managerAccess([]),
        revokeImprovement: () => writeFileSync(improvementConfig + ".review.json", "{}", { mode: 0o600 }) };
    }
    throw new Error("演练服务未就绪");
  } catch (error) {
    await stop();
    throw error;
  }
}
