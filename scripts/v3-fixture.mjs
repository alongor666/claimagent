// 仅供本机合成演练使用。平台校验使用临时监听，模型不发起任何网络请求。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
    const content = JSON.parse(init.body).messages[1].content;
    if (Array.isArray(content)) {
      const image = content[1].image_url.url;
      const { syntheticVisionPhoto } = await import("../src/group/vision-samples.ts");
      const result = image === syntheticVisionPhoto("glare") ? "glare"
        : image === syntheticVisionPhoto("clear") ? "clear" : "uncertain";
      return Response.json({ choices: [{ message: { content: JSON.stringify({ result }) } }] });
    }
    const { candidate } = JSON.parse(content);
    await wait(90, undefined, { signal: init.signal });
    return Response.json({ choices: [{ message: { content: JSON.stringify({ answer: candidate || sampleAnswer }) } }] });
  };
  process.on("disconnect", () => process.exit());
  await import("../src/server.ts");
}

export async function fixture({ shared = false, port = 0, simulate, experience = false, improvement = false, scripts = false, vision = false, v5 = false,
  liveStage = false, singleCaseRehearsal = false, singleCasePack = "02", singleCaseMounts = false, multiSeat04 = false } = {}) {
  assert(!singleCaseMounts || (liveStage && singleCaseRehearsal));
  assert(["02", "11"].includes(singleCasePack), "singleCasePack 仅支持 02 或 11");
  assert(Number.isInteger(port) && port >= 0 && port <= 65535);
  assert(!simulate || ["customer", "adjuster"].includes(simulate));
  assert(!(improvement || scripts) || experience);
  const dir = mkdtempSync(join(tmpdir(), "v3-demo-"));
  const socketPath = process.platform === "win32" ? "\\\\.\\pipe\\v3-" + crypto.randomUUID() : join(dir, "id.sock");
  const liveStageLogin = "stage-admin";
  let liveStageIdentityPause;
  const platform = createServer(async (req, res) => {
    const id = /^demoSeat=([ca](?:0[1-9]|1[01])b?|manager|proposer|business|compliance|publisher|successor|other|simulator|stage-admin)$/.exec(req.headers.cookie || "")?.[1];
    if (!id) { res.writeHead(401).end(); return; }
    if (id === "manager" && !experience && !v5) { res.writeHead(401).end(); return; }
    const stageAccount = liveStage && id === liveStageLogin;
    const isSeat = /^[ca](?:0[1-9]|1[01])b?$/.test(id);
    if (!isSeat && id !== "manager" && !stageAccount && !scripts) { res.writeHead(401).end(); return; }
    if (stageAccount && liveStageIdentityPause) {
      const { entered, hold } = liveStageIdentityPause;
      liveStageIdentityPause = undefined;
      entered();
      await hold;
    }
    const settled = id.length > 3 || liveStage || singleCaseRehearsal ? { id, organization: id === "other" ? "test-b" : "test-a",
      branchScope: { defaultBranch: "fixture" } } : {};
    res.end(JSON.stringify({ success: true, data: { username: id, tokenType: id === "simulator" ? "experience" : "session",
      mustChangePassword: false, ...settled } }));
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
      title: "拍摄", terms: ["照片"], refs: [{ ref: "S-1", kind: "handbook",
        summary: "合成查勘照片的取景顺序为先整体后局部，从车辆全景到受损位置近照。", approvedReply: sampleAnswer }],
    }] }));
    writeFileSync(join(dir, "mock"), "fixture");
    const platformSession = { socketPath, path: "/identity", cookie: "demoSeat" };
    const configureBatch = (batch, packs, extraAdjusters = multiSeat04 ? { "04": ["a04b"] } : {}) => writeFileSync(join(dir, "seats.json"), JSON.stringify({
      session: platformSession, batch,
      ...(v5 && { stopAfterIntakeConfirmation: true }),
      ...(singleCaseRehearsal && { singleCaseRehearsal: true, stopAfterIntakeConfirmation: false }),
      seats: (singleCaseRehearsal ? [singleCasePack] : packs).map(packId => {
        const primary = "a" + (shared ? "01" : packId);
        const extras = extraAdjusters[packId] ?? [];
        return { packId, customer: "c" + packId, adjuster: primary,
          ...(extras.length ? { adjusters: [primary, ...extras] } : {}), simulate };
      }),
    }));
    configureBatch("fixture", seats);
    const managerConfig = join(dir, "manager.json");
    const improvementConfig = join(dir, "improvement.json");
    const scriptConfig = join(dir, "scripts.json");
    const hash = value => createHash("sha256").update(value).digest("hex");
    const liveStageConfig = join(dir, "live-stage.json");
    const liveStageAccess = (owner = liveStageLogin) => writeFileSync(liveStageConfig, JSON.stringify({
      session: platformSession, ownerSubjectHash: hash(JSON.stringify(owner)),
    }), { mode: 0o600 });
    if (liveStage) liveStageAccess();
    const managerAccess = (names, packs = ["02", "03"]) => writeFileSync(managerConfig, JSON.stringify({
      batch: "fixture", session: { socketPath, path: "/identity", cookie: "demoSeat" },
      managerHashes: names.map(hash),
      ...(v5 && names.includes("manager") && { mirrorAccess: { observerHashes: [hash("manager")], packs } }),
    }), { mode: 0o600 });
    if (experience || v5) managerAccess(["manager"]);
    if (improvement) {
      const policy = JSON.stringify({ batch: "fixture", managerHash: hash("manager"),
        configuredByHash: hash("configuration"), reviewerHash: hash("reviewer"), expiresAt: Date.now() + 3_600_000 });
      writeFileSync(improvementConfig, policy, { mode: 0o600 });
      writeFileSync(improvementConfig + ".review.json", JSON.stringify({
        policyDigest: hash(policy), reviewedByHash: hash("reviewer"), reviewedAt: Date.now(), approvalRef: "fixture-grant",
      }), { mode: 0o600 });
    }
    let activeScript;
    const configureScripts = (generation, business = "business", options = {}) => {
      const subject = id => hash(JSON.stringify(id));
      const notBefore = Date.now() - 1500;
      const policy = JSON.stringify({ generation, notBefore, expiresAt: options.expiresAt ?? Date.now() + 3_600_000,
        batch: "fixture", disabled: options.disabled ?? false,
        session: { socketPath, path: "/identity", cookie: "demoSeat" },
        roles: { business: subject(business), compliance: subject("compliance"), publisher: subject("publisher") },
        configuredBy: subject("configuration"), reviewer: subject("reviewer"),
        cases: seats.map(id => ({ id, organization: subject(["fixture", options.organization?.[id] ?? (id === "10" ? "test-b" : "test-a")]),
          proposer: subject(id === "10" ? "other" : "proposer"), seat: hash(options.seat?.[id] ?? "a" + (shared ? "01" : id)) })),
      });
      activeScript = [policy, JSON.stringify({
        policyDigest: hash(policy), reviewedBy: subject("reviewer"), reviewedAt: Date.now(), approvalRef: "script-fixture",
      })];
      restoreScriptFiles();
    };
    const restoreScriptFiles = () => {
      const [policy, review] = activeScript;
      writeFileSync(scriptConfig, policy, { mode: 0o600 });
      writeFileSync(scriptConfig + ".review.json", review, { mode: 0o600 });
    };
    if (scripts) configureScripts(1);
    platform.listen(socketPath);
    await once(platform, "listening");
    if (!port) {
      const probe = createServer().listen(0, "127.0.0.1");
      await once(probe, "listening");
      port = probe.address().port;
      await new Promise(resolve => probe.close(resolve));
    }
    const mountSlug = singleCasePack === "11" ? "v4-injury" : "v4-single";
    const chatPath = singleCaseMounts ? `/demos/chat-${mountSlug}` : "/demos/chat";
    const appPath = singleCaseMounts ? `/demos/claimagent-${mountSlug}` : "/demos/claimagent";
    const base = "http://127.0.0.1:" + port + chatPath + "/";
    const start = () => fork(fileURLToPath(import.meta.url), ["--fixture", dir], {
      execArgv: ["--import", "tsx"],
      env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, HOST: "127.0.0.1", PORT: String(port),
        ...(scripts || v5 || liveStage ? { BASE_PATH: appPath } : {}),
        ...(singleCaseMounts ? { CHAT_BASE_PATH: chatPath } : {}),
        DB_PATH: scripts || liveStage || multiSeat04 ? join(dir, "data", "rehearsal.db") : ":memory:",
        CLAIM_V3_CONFIG: join(dir, "seats.json"), CLAIM_KNOWLEDGE_MODEL: vision ? "deepseek-flash" : "fixture",
        ...(vision ? { CLAIM_VISION_DEMO: "1" } : {}),
        CLAIM_KNOWLEDGE_BASE: "https://model.invalid", CLAIM_KNOWLEDGE_KEY_FILE: join(dir, "mock"),
        CLAIM_KNOWLEDGE_AUTO_TOPICS: "拍摄", ...(experience ? {
          CLAIM_V3_EXPERIENCE_BATCH: "fixture", CLAIM_V3_MANAGER_CONFIG: managerConfig,
        } : {}), ...(v5 ? { CLAIM_V3_MANAGER_CONFIG: managerConfig } : {}), ...(improvement ? { CLAIM_V3_IMPROVEMENT_CONFIG: improvementConfig } : {}),
        ...(scripts ? { CLAIM_V3_SCRIPT_CONFIG: scriptConfig } : {}),
        ...(liveStage ? { CLAIM_V4_LIVE_STAGE_CONFIG: liveStageConfig } : {}) },
    });
    const ready = async () => {
      for (let i = 0; i < 150 && worker.exitCode === null; i++) {
        await wait(100);
        const result = await fetch(base + "api/v3/rooms", { redirect: "error" }).catch(() => null);
        if (result?.status === 401) return;
      }
      throw new Error("演练服务未就绪");
    };
    worker = start();
    await ready();
    const restart = async () => {
      worker.kill();
      await once(worker, "exit");
      worker = start();
      await ready();
    };
    return {
      base, stop, revokeManager: () => managerAccess([]),
      ...(liveStage && {
        liveStageLogin, liveStageSession: "fixture", liveStageDb: join(dir, "data", "rehearsal.db"),
        revokeLiveStage: () => liveStageAccess("stage-disabled"),
        restoreLiveStage: () => liveStageAccess(),
        activateLiveStageBatch: async (batch, packs = seats) => {
          configureBatch(batch, packs);
          await restart();
        },
        pauseNextLiveStageIdentity: () => {
          let entered;
          let release;
          const arrived = new Promise(resolve => { entered = resolve; });
          const hold = new Promise(resolve => { release = resolve; });
          liveStageIdentityPause = { entered, hold };
          return { arrived, release };
        },
      }),
      allowMirrorPacks: packs => managerAccess(["manager"], packs),
      revokeImprovement: () => writeFileSync(improvementConfig + ".review.json", "{}", { mode: 0o600 }),
      configureScripts, restoreScriptFiles,
      holdScriptFiles: () => {
        const current = activeScript;
        return () => { activeScript = current; restoreScriptFiles(); };
      },
      recordScriptNotice: () => {
        const [policy] = activeScript;
        const { generation, roles } = JSON.parse(policy);
        const people = join(dir, "people.json");
        const output = join(dir, "script-notice-" + generation + ".md");
        writeFileSync(people, JSON.stringify({
          [roles.business]: "合成业务岗", [roles.compliance]: "合成合规岗", [roles.publisher]: "合成发布岗",
        }), { mode: 0o600 });
        const result = JSON.parse(execFileSync(process.execPath, ["--import", "tsx",
          "scripts/prepare-script-assignment-notice.ts", "fixture", people, output], {
          encoding: "utf8", env: { ...process.env, CLAIM_V3_SCRIPT_CONFIG: scriptConfig, CLAIM_ENV: "demo" },
        }));
        const announcement = readFileSync(output, "utf8");
        assert.match(announcement, /合成业务岗/);
        assert.equal(result.announcementDigest, hash(announcement));
        writeFileSync(scriptConfig + ".notice.json", JSON.stringify({ ...result, receiptRef: "fixture-notice",
          publishedAt: Date.now() }), { mode: 0o600 });
      },
      revokeScripts: () => writeFileSync(scriptConfig + ".review.json", "{}", { mode: 0o600 }),
      setExtraAdjusters: async (packId, list) => {
        configureBatch("fixture", seats, list.length ? { [packId]: list } : {});
        await restart();
      },
      restart,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
