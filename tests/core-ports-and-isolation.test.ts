import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createDemoClock } from "../src/adapters/demo/demo-clock";
import { createProdAssembly } from "../src/adapters/prod/assembly";
import { createPiiVault, createProdModelGateway, redactPii, restorePii } from "../src/adapters/prod/pii-gateway";
import { createProdClock } from "../src/adapters/prod/prod-clock";
import { openCoreStores } from "../src/core/ports";
import { assertRuntimeAssembly, resolveClaimEnv } from "../src/core/runtime";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const require = createRequire(import.meta.url);
const { DatabaseSync: SqliteDatabase } = require("node:sqlite") as {
  DatabaseSync: new (filename: string) => DatabaseSync;
};

const tempDirs: string[] = [];
const processes = new Set<ReturnType<typeof spawn>>();

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterAll(async () => {
  await Promise.all([...processes].map(proc => new Promise<void>((resolve) => {
    proc.once("close", () => resolve());
    proc.kill("SIGKILL");
  })));
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
}, 10_000);

/** 用 TypeScript 语法和仓库的 Bundler 解析方式检查直接与间接依赖（#79、#85）。 */
function collectDependencyClosure(entry: string, includeDeferred: boolean): Set<string> {
  const visited = new Set<string>();
  const queue = [entry];
  while (queue.length) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    const source = ts.createSourceFile(current, fs.readFileSync(current, "utf8"), ts.ScriptTarget.Latest, true);
    function resolveLocal(specifier?: ts.Expression) {
      if (!specifier || !ts.isStringLiteralLike(specifier) || !specifier.text.startsWith(".")) return;
      const { resolvedModule } = ts.resolveModuleName(specifier.text, current, {
        module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
      }, ts.sys);
      if (!resolvedModule) throw new Error(`${current} 无法解析本地依赖 ${specifier.text}`);
      queue.push(path.normalize(resolvedModule.resolvedFileName));
    }
    function visit(node: ts.Node) {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        resolveLocal(node.moduleSpecifier);
      } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
        resolveLocal(node.moduleReference.expression);
      } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        resolveLocal(node.argument.literal);
      } else if (includeDeferred && ts.isCallExpression(node) &&
          (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
           (ts.isIdentifier(node.expression) && node.expression.text === "require"))) {
        const specifier = node.arguments[0];
        if (!specifier || !ts.isStringLiteralLike(specifier)) {
          throw new Error(`${current} 含无法核对的延迟模块引用`);
        }
        resolveLocal(specifier);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  return visited;
}

function assertRehearsalIsolation(root: string, entry: string, strict: boolean) {
  // server.ts 同时承载方案收集和按环境加载的演练入口。内核与独立正式适配器不依赖专项群。
  const forbidden = strict ? /^src\/adapters\/demo\/|^src\/group\// :
    /^src\/adapters\/demo\/|^src\/group\/(journey|v3-service|v3-packs|router)\.ts$/;
  for (const dep of collectDependencyClosure(entry, strict)) {
    const rel = path.relative(root, dep).replaceAll(path.sep, "/");
    if (forbidden.test(rel)) {
      throw new Error(`${path.relative(root, entry)} 不应直接或间接依赖演练模块 ${rel}`);
    }
    const content = fs.readFileSync(dep, "utf8");
    expect(content, `${rel} 不应引用演练字段 packId`).not.toMatch(/\bpackId\b/);
    expect(content, `${rel} 不应引用演练字段 simulatedStep`).not.toMatch(/\bsimulatedStep\b/);
  }
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("无法分配临时端口")));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

describe("Phase 0.5 静态架构门禁与内核存储复用（#79）", () => {
  it("内核和独立正式适配器的依赖闭包不得指向演练适配器或专项群", () => {
    const root = process.cwd();
    const listTs = (dir: string) =>
      fs.readdirSync(dir, { encoding: "utf8", recursive: true })
        .filter((name) => /\.(?:ts|tsx|mts|cts)$/.test(name) && fs.statSync(path.join(dir, name)).isFile())
        .map((name) => path.join(dir, name));

    const coreFiles = listTs(path.join(root, "src", "core"));
    const prodFiles = listTs(path.join(root, "src", "adapters", "prod"));
    expect(coreFiles.length).toBeGreaterThanOrEqual(5);
    expect(prodFiles.length).toBeGreaterThanOrEqual(3);

    for (const entry of [...coreFiles, ...prodFiles]) assertRehearsalIsolation(root, entry, true);
  });

  it("双模式启动入口不静态加载演练适配器或剧本", () => {
    const root = process.cwd();
    assertRehearsalIsolation(root, path.join(root, "src", "server.ts"), false);
  });

  it.each([
    'export { value } from "./group/evidence.js";',
    'export const load = () => import("./group/evidence");',
    'export const load = () => require("./group/evidence");',
    'export type Evidence = typeof import("./group/evidence");',
  ])("经重导、类型或延迟引用引入专项群应被拒绝：%s", (bridgeSource) => {
    const root = makeTempDir("claimagent-isolation-");
    fs.mkdirSync(path.join(root, "src", "core"), { recursive: true });
    fs.mkdirSync(path.join(root, "src", "group"));
    fs.writeFileSync(path.join(root, "src", "group", "evidence.ts"), "export const value = 1;\n");
    fs.writeFileSync(path.join(root, "src", "bridge.ts"), bridgeSource);
    const entry = path.join(root, "src", "core", "entry.ts");
    fs.writeFileSync(entry, 'export * from "../bridge";\n');
    expect(() => assertRehearsalIsolation(root, entry, true)).toThrow("src/group/evidence.ts");
  });

  it("openCoreStores 直接复用主干三张 STRICT 表，并支持同事务提交与双时钟隔离", () => {
    const db = new SqliteDatabase(":memory:");
    const stores = openCoreStores(db);

    const baseWall = 1_760_000_000_000;
    const demoClock = createDemoClock(() => baseWall);
    expect(demoClock.canAdvanceWorkOrderClock).toBe(true);

    // 同一事务写入领域事件、协同提案与两条不同类型时钟的触发器
    stores.withTransaction(() => {
      const evStatus = stores.domainEvents.append({
        eventId: "ev-001",
        caseId: "SIM-79-01",
        roomId: "room-79-01",
        type: "customer.message",
        source: "customer",
        payloadJson: JSON.stringify({ text: "定损进展如何" }),
        idempotencyKey: "idem-ev-001",
        occurredAt: demoClock.wallNow(),
        traceId: "trace-001",
      });
      expect(evStatus).toBe("appended");

      stores.agentProposals.create({
        proposalId: "prop-001",
        caseId: "SIM-79-01",
        roomId: "room-79-01",
        diagnosis: "客户催问定损进度",
        suggestedBody: "您好，当前已完成定损初审，正在核对配件明细。",
        actionsJson: JSON.stringify([]),
        evidenceJson: JSON.stringify([{ source: "case_state", ref: "SIM-79-01" }]),
        intervention: "advisor",
        expiresOnMessageId: "msg-1",
        createdAt: demoClock.wallNow(),
      });

      expect(
        stores.scheduledTriggers.schedule({
          triggerId: "trg-wall-1",
          caseId: "SIM-79-01",
          roomId: "room-79-01",
          kind: "handover_30s",
          clockType: "wall",
          dueAt: baseWall + 30_000,
          dedupeKey: "wall:SIM-79-01:30s",
        }),
      ).toBe("scheduled");

      expect(
        stores.scheduledTriggers.schedule({
          triggerId: "trg-wo-1",
          caseId: "SIM-79-01",
          roomId: "room-79-01",
          kind: "sla_warning",
          clockType: "work_order",
          dueAt: baseWall + 3_600_000,
          dedupeKey: "wo:SIM-79-01:1h",
        }),
      ).toBe("scheduled");
    });

    // 快进工单时钟 2 小时：work_order 触发器必须到期，但 wall 时钟触发器绝对不能提前生效！
    demoClock.advanceWorkOrderMs!(2 * 3_600_000);
    expect(demoClock.wallNow()).toBe(baseWall);
    expect(demoClock.workOrderNow()).toBe(baseWall + 2 * 3_600_000);

    const wallEarly = stores.scheduledTriggers.claimDue(
      { caseId: "SIM-79-01", roomId: "room-79-01" },
      { clockType: "wall", wallNow: demoClock.wallNow(), leaseMilliseconds: 10_000 },
    );
    expect(wallEarly).toBeUndefined();

    const woLease = stores.scheduledTriggers.claimDue(
      { caseId: "SIM-79-01", roomId: "room-79-01" },
      {
        clockType: "work_order",
        wallNow: demoClock.wallNow(),
        workOrderNow: demoClock.workOrderNow(),
        leaseMilliseconds: 10_000,
      },
    );
    expect(woLease?.triggerId).toBe("trg-wo-1");
    // 租约到期时间严格基于真实墙钟而非快进后的工单时钟
    expect(woLease?.leaseUntil).toBe(baseWall + 10_000);

    // 同一案件已有活跃墙钟租约时，不能被重复认领，完成之后释放
    const secondClaim = stores.scheduledTriggers.claimDue(
      { caseId: "SIM-79-01", roomId: "room-79-01" },
      {
        clockType: "work_order",
        wallNow: demoClock.wallNow() + 1_000,
        workOrderNow: demoClock.workOrderNow(),
        leaseMilliseconds: 10_000,
      },
    );
    expect(secondClaim).toBeUndefined();
    expect(stores.scheduledTriggers.complete(woLease!, demoClock.wallNow() + 1_000)).toBe(true);

    // 提案在消息锚点一致时通过审定
    const decision = stores.agentProposals.review(
      { proposalId: "prop-001", caseId: "SIM-79-01", roomId: "room-79-01" },
      {
        currentMessageId: "msg-1",
        manualTakeover: false,
        reviewerId: "advisor-1",
        reviewedAt: demoClock.wallNow() + 2_000,
        decision: { status: "approved", finalBody: "您好，当前定损已核对完毕，预计半小时内同步结果。" },
      },
    );
    expect(decision).toBe("approved");

    // 嵌套 withTransaction（SAVEPOINT）内层异常仅回滚内层，不破坏外层事务提交
    stores.withTransaction(() => {
      stores.domainEvents.append({
        eventId: "ev-outer",
        caseId: "SIM-79-01",
        roomId: "room-79-01",
        type: "outer.ok",
        source: "system",
        payloadJson: "{}",
        idempotencyKey: "idem-outer",
        occurredAt: demoClock.wallNow() + 3_000,
        traceId: "trace-outer",
      });
      expect(() =>
        stores.withTransaction(() => {
          stores.domainEvents.append({
            eventId: "ev-inner-rollback",
            caseId: "SIM-79-01",
            roomId: "room-79-01",
            type: "inner.fail",
            source: "system",
            payloadJson: "{}",
            idempotencyKey: "idem-inner-fail",
            occurredAt: demoClock.wallNow() + 3_001,
            traceId: "trace-inner",
          });
          throw new Error("模拟内层异常");
        }),
      ).toThrow("模拟内层异常");
    });
    const replayedIds = stores.domainEvents.replay("SIM-79-01", "room-79-01").map((e) => e.eventId);
    expect(replayedIds).toContain("ev-outer");
    expect(replayedIds).not.toContain("ev-inner-rollback");
    db.close();
  });

  it("启动事务失败不改变下一次事务深度，异步回调及 thenable 不予提交", () => {
    const db = new SqliteDatabase(":memory:");
    const stores = openCoreStores(db);
    db.exec("CREATE TABLE sync_check (value INTEGER)");
    const exec = db.exec.bind(db);
    const calls = vi.spyOn(db, "exec");
    calls.mockImplementationOnce(() => { throw new Error("合成锁冲突"); });
    expect(() => stores.withTransaction(() => undefined)).toThrow("合成锁冲突");

    stores.withTransaction(() => db.prepare("INSERT INTO sync_check VALUES (1)").run());
    expect(calls.mock.calls[1]).toEqual(["BEGIN IMMEDIATE"]);
    calls.mockRestore();

    const asynchronous = vi.fn();
    expect(() => stores.withTransaction(async () => asynchronous())).toThrow("事务回调必须同步完成");
    expect(asynchronous).not.toHaveBeenCalled();
    expect(() => stores.withTransaction(() => {
      exec("INSERT INTO sync_check VALUES (2)");
      return { then() {} };
    })).toThrow("事务回调必须同步完成");
    expect(db.prepare("SELECT value FROM sync_check ORDER BY value").all().map(row => row.value)).toEqual([1]);
    db.close();
  });
});

describe("Phase 0.5 五端口合成装配与双环境硬隔离（#79）", () => {
  it("resolveClaimEnv 与 assertRuntimeAssembly 严格执行环境与脱敏网关守卫", () => {
    expect(resolveClaimEnv(undefined)).toBe("demo");
    expect(resolveClaimEnv("")).toBe("demo");
    expect(resolveClaimEnv("DEMO")).toBe("demo");
    expect(resolveClaimEnv("prod")).toBe("prod");
    expect(() => resolveClaimEnv("staging")).toThrow(/无效的运行环境/);

    const readyGateway = createProdModelGateway({ invoke: async () => "ok" });
    const unreadyGateway = createProdModelGateway({ endpoint: "", apiKey: "", model: "" });

    expect(() =>
      assertRuntimeAssembly({
        env: "prod",
        allowSimulation: true,
        clock: createProdClock(),
        modelGateway: readyGateway,
      }),
    ).toThrow(/演练代演/);

    expect(() =>
      assertRuntimeAssembly({
        env: "prod",
        allowSimulation: false,
        clock: createDemoClock(),
        modelGateway: readyGateway,
      }),
    ).toThrow(/演练业务时钟/);

    expect(() =>
      assertRuntimeAssembly({
        env: "prod",
        allowSimulation: false,
        clock: createProdClock(),
        modelGateway: unreadyGateway,
      }),
    ).toThrow(/脱敏模型网关/);

    const prod = createProdAssembly({ modelGateway: readyGateway });
    expect(prod.env).toBe("prod");
    expect(prod.allowSimulation).toBe(false);
    expect(prod.clock.canAdvanceWorkOrderClock).toBe(false);
    expect(prod.modelGateway.requiresDesensitization).toBe(true);
  });

  it("演练侧五端口复用既有专项群与对客过滤规则且支持幂等发送", async () => {
    vi.stubEnv("DB_PATH", ":memory:");
    const appStore = await import("../src/store");
    appStore.initStore();
    const groupStore = await import("../src/group/store");
    groupStore.initGroupStore();
    const { startJourney, applyJourneyAction, getJourney, journeyManagerSnapshot } = await import("../src/group/journey");
    const { createDemoAssembly } = await import("../src/adapters/demo/assembly");

    const started = startJourney({
      scenario: "quick",
      requestId: "11111111-1111-4111-8111-111111111111",
      safe: true,
      injury: false,
      drivable: true,
      rescue: false,
      collision: "single",
    });
    const roomId = started.roomId;
    const room = groupStore.getRoom(roomId)!;

    const demo = createDemoAssembly({
      identityOptions: {
        adjusterRooms: { "demo-adj-1": [roomId] },
        managers: ["demo-mgr-1"],
        resolveAccount: async (cookie) => (cookie === "sid=adj1" ? "demo-adj-1" : null),
      },
    });

    const actor = await demo.identity!.resolveActor({ cookie: "sid=adj1" });
    expect(actor?.roles).toEqual(["adjuster"]);
    expect(demo.identity!.canAccessCase(actor!.actorHash, roomId, "adjuster")).toBe(true);
    expect(demo.identity!.canAccessCase(actor!.actorHash, "other-room", "adjuster")).toBe(false);
    expect(demo.identity!.canAccessCase(actor!.actorHash, roomId, "manager")).toBe(false);

    const state = demo.coreClaim!.getCaseState(roomId);
    expect(state?.caseId).toBe(room.caseId);
    expect(demo.coreClaim!.listPartnerRepairShops(roomId).every((s) => s.synthetic)).toBe(true);

    // 复用既有出站过滤器：未核损前严禁承诺已赔付/泄露内部评分
    const blocked = await demo.messaging!.sendOutbound({
      roomId,
      caseId: room.caseId,
      body: "风险评分 92 分，属于黑名单案件。",
      mode: "direct_send",
      idempotencyKey: "msg-blocked-1",
    });
    expect(blocked.ok).toBe(false);

    // 合法消息按幂等键防重复写入
    const sent1 = await demo.messaging!.sendOutbound({
      roomId,
      caseId: room.caseId,
      body: "您好，已为您核对查勘进展，后续结果第一时间同步。",
      mode: "direct_send",
      idempotencyKey: "msg-idem-1",
    });
    const sent2 = await demo.messaging!.sendOutbound({
      roomId,
      caseId: room.caseId,
      body: "您好，已为您核对查勘进展，后续结果第一时间同步。",
      mode: "direct_send",
      idempotencyKey: "msg-idem-1",
    });
    expect(sent1.ok).toBe(true);
    expect(sent2.externalMessageId).toBe(sent1.externalMessageId);

    const conflicting = await demo.messaging!.sendOutbound({
      roomId,
      caseId: room.caseId,
      body: "您好，演练改写后的正文。",
      mode: "direct_send",
      idempotencyKey: "msg-idem-1",
    });
    const prefill = await demo.messaging!.sendOutbound({
      roomId,
      caseId: room.caseId,
      body: "您好，已为您核对查勘进展，后续结果第一时间同步。",
      mode: "wecom_prefill",
      idempotencyKey: "msg-idem-1",
    });
    expect(conflicting).toMatchObject({ ok: false, mode: "direct_send" });
    expect(prefill).toMatchObject({ ok: false, mode: "wecom_prefill" });
    expect(prefill.externalMessageId).toBeUndefined();

    for (const kind of ["request_rephoto", "urge_work_order", "schedule_repair_referral"] as const) {
      expect(demo.coreClaim!.executeAction({
        roomId, caseId: room.caseId, kind, operatorId: "demo-adj-1", params: {},
      })).toMatchObject({ ok: false, skipped: true });
    }

    // 空幂等键与跨案 caseId 不一致均必须拒绝
    const emptyIdem = await demo.messaging!.sendOutbound({
      roomId,
      caseId: room.caseId,
      body: "您好，测试空幂等键。",
      mode: "direct_send",
      idempotencyKey: "   ",
    });
    expect(emptyIdem.ok).toBe(false);

    const wrongCase = await demo.messaging!.sendOutbound({
      roomId,
      caseId: "WRONG-CASE-ID",
      body: "您好，测试跨案编号。",
      mode: "direct_send",
      idempotencyKey: "msg-wrong-case",
    });
    expect(wrongCase.ok).toBe(false);

    // set_promise 只有多群演练满足前置且实际登记后才返回成功。
    const skippedNonPack = demo.coreClaim!.executeAction({
      roomId,
      caseId: room.caseId,
      kind: "set_promise",
      operatorId: "demo-adj-1",
      params: { minutes: 2 },
    });
    expect(skippedNonPack.ok).toBe(false);
    expect(skippedNonPack.skipped).toBe(true);

    const packStarted = startJourney({
      packId: "01",
      requestId: "22222222-2222-4222-8222-222222222222",
      safe: true,
      injury: false,
      drivable: true,
      rescue: false,
      collision: "single",
    });
    const packRoom = groupStore.getRoom(packStarted.roomId)!;
    // 前置未满足（尚未入群/首回）返回 skipped 不崩溃
    const skippedPre = demo.coreClaim!.executeAction({
      roomId: packRoom.id,
      caseId: packRoom.caseId,
      kind: "set_promise",
      operatorId: "demo-adj-1",
      params: { seconds: 120 },
    });
    expect(skippedPre.ok).toBe(false);
    expect(skippedPre.skipped).toBe(true);

    // 完成建群入群与首次有效安排后，set_promise 正常登记成功
    applyJourneyAction(packRoom.id, "customer", {
      action: "contacted",
      requestId: "33333333-3333-4333-8333-333333333331",
    });
    applyJourneyAction(packRoom.id, "adjuster", {
      action: "groupCreated",
      requestId: "33333333-3333-4333-8333-333333333332",
    });
    applyJourneyAction(packRoom.id, "customer", {
      action: "joined",
      requestId: "33333333-3333-4333-8333-333333333333",
    });
    applyJourneyAction(packRoom.id, "adjuster", {
      action: "firstReply",
      note: "我已核对您的车损照片并安排查勘跟进。",
      requestId: "33333333-3333-4333-8333-333333333334",
    });
    const promiseRequest = {
      roomId: packRoom.id,
      caseId: packRoom.caseId,
      kind: "set_promise" as const,
      operatorId: "demo-adj-1",
    };
    const existingMessageId = "33333333-3333-4333-8333-333333333335";
    groupStore.appendMessage({
      roomId: packRoom.id, senderRole: "adjuster", senderName: packRoom.adjusterName,
      body: "合成办理记录。", clientTxnId: existingMessageId,
    });
    expect(demo.coreClaim!.executeAction({
      ...promiseRequest, params: { seconds: 120, requestId: existingMessageId },
    })).toMatchObject({ ok: false });
    expect(demo.coreClaim!.executeAction({
      ...promiseRequest, params: { seconds: 120, requestId: "33333333-3333-4333-8333-333333333334" },
    })).toMatchObject({ ok: false });
    expect(getJourney(packRoom.id)?.promises ?? []).toHaveLength(0);

    const requestId = "33333333-3333-4333-8333-333333333336";
    const promiseOk = demo.coreClaim!.executeAction({ ...promiseRequest, params: { seconds: 120, requestId } });
    expect(promiseOk.ok).toBe(true);
    expect(promiseOk.skipped).toBeUndefined();
    expect(demo.coreClaim!.executeAction({ ...promiseRequest, params: { minutes: 2, requestId } })).toEqual(promiseOk);
    expect(demo.coreClaim!.executeAction({ ...promiseRequest, params: { seconds: 300, requestId } })).toMatchObject({ ok: false });
    expect(demo.coreClaim!.executeAction({
      ...promiseRequest, operatorId: "demo-adj-2", params: { seconds: 120, requestId },
    })).toMatchObject({ ok: false });
    const promises = getJourney(packRoom.id)?.promises ?? [];
    expect(promises).toHaveLength(1);
    expect(promises[0].dueAt - promises[0].promisedAt!).toBe(120_000);
    expect(groupStore.findMessageByTransaction(packRoom.id, "adjuster", requestId)).not.toBeNull();
    expect(journeyManagerSnapshot(packRoom.id, "01", Date.now()).promises[0]).not.toHaveProperty("adapterRequest");
  });
});

describe("生产脱敏模型网关对抗样本与 fail-closed 回退（ADR 0017 / #79）", () => {
  it("对数字前缀邮箱、带分隔符银行卡/手机号、含X身份证、特殊号牌、带分隔VIN、占位符碰撞与 ReDoS 零漏洞", async () => {
    const mobilePlain = ["139", "0000", "1234"].join("");
    const mobileSpaced = ["138", "0001", "5678"].join("-");
    const mobileWith86 = `86${["137", "0002", "5678"].join("")}`;
    const mobile443 = ["1360", "0003", "567"].join(" ");
    const bankSpaced = ["6222", "0200", "1234", "5678"].join(" ");
    const bankWithPhoneSegment = ["6228", "139", "0013", "8000", "1234"].join("-");
    const emailNum = `${mobilePlain}@example.com`;
    const idCardSpacedX = ["110101", "19900101", "123X"].join(" ");
    const plateLower = "粤b·d12345";
    const plateSpecial = "粤B1234挂";
    const vinSpaced = "LSVAU 2180C 2183921";
    const decoy = "[PHONE_1] «PII:deadbeef:PHONE:1»";

    const raw = [
      `邮箱 ${emailNum}`,
      `手机 ${mobileSpaced} / ${mobileWith86} / ${mobile443}`,
      `银行卡 ${bankSpaced} 与 ${bankWithPhoneSegment} 请查收`,
      `证件 ${idCardSpacedX}`,
      `车牌 ${plateLower} / ${plateSpecial}`,
      `车架号 ${vinSpaced}`,
      `混淆 ${decoy}`,
    ].join("，");

    // 随机串可以恰好包含银行卡前缀，扫描明文时只排除已签发占位符的随机串。
    const vault = { ...createPiiVault(), nonce: "8c6228c1" };
    const out = redactPii(raw, vault);
    const textWithoutNonce = out.redactedText.replaceAll(`«PII:${vault.nonce}:`, "«PII:");

    expect(out.redactionCount).toBe(10);
    for (const secret of [
      emailNum,
      mobilePlain,
      mobileSpaced,
      mobileWith86,
      mobile443,
      bankSpaced,
      bankWithPhoneSegment,
      "6228",
      idCardSpacedX,
      "123X",
      plateLower,
      plateSpecial,
      vinSpaced,
    ]) {
      expect(textWithoutNonce, `不得明文泄露 ${secret}`).not.toContain(secret);
    }
    // 银行卡号后的空格不得被吞入 token
    expect(out.redactedText).toContain(" 请查收");
    expect(out.redactedText).toContain(decoy);

    const restored = restorePii(out.redactedText, vault);
    expect(restored).toBe(raw);

    // ReDoS 线性耗时回归（50KB 恶意连续点号邮箱片段应在 200ms 内完成）
    const evilEmail = `a@${"a.".repeat(25_000)}!`;
    const t0 = Date.now();
    const evilOut = redactPii(evilEmail);
    expect(Date.now() - t0).toBeLessThan(200);
    expect(evilOut.redactionCount).toBe(0);

    // 两段输入共用同一 vault，回包与调用链字段均不向默认接收人恢复原文。
    let capturedSystem = "";
    let capturedUser = "";
    let capturedTrace = "";
    const gw = createProdModelGateway({
      invoke: async (p) => {
        capturedSystem = p.systemPrompt;
        capturedUser = p.userPayload;
        capturedTrace = p.traceId;
        return `核实记录：${p.userPayload} / ${emailNum}`;
      },
    });
    const res = await gw.complete({
      traceId: emailNum,
      systemPrompt: `案件车牌 ${plateLower}`,
      userPayload: `联系邮箱 ${emailNum}，银行卡 ${bankWithPhoneSegment}`,
    });
    expect(res.ok).toBe(true);
    expect(res.desensitized).toBe(true);
    expect(capturedSystem).not.toContain(plateLower);
    expect(capturedUser).toMatch(/^联系邮箱 «PII:([0-9a-f]{8}):EMAIL:\d+»，银行卡 «PII:\1:BANK:\d+»$/u);
    expect(capturedTrace).toMatch(/^[0-9a-f-]{36}$/);
    expect(capturedTrace).not.toContain(emailNum);
    expect(res.text).not.toContain(emailNum);
    expect(res.text).not.toContain(bankWithPhoneSegment);
    expect(res.text).toContain("〔已脱敏〕");
  });

  it("SSRF 风险主机、非法 timeout、异常输入与模型故障均严格 fail-closed", async () => {
    for (const badEndpoint of [
      "https://127.0.0.1/v1/chat",
      "https://localhost/v1/chat",
      "https://localhost./v1/chat",
      "https://sub.localhost./v1/chat",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/v1/chat",
      "https://[::ffff:127.0.0.1]/v1/chat",
      "https://[::ffff:169.254.169.254]/latest/meta-data",
      "https://[fe90::1]/v1/chat",
      "https://[febf::1]/v1/chat",
      "http://gateway.example.invalid/v1/chat",
    ]) {
      const gw = createProdModelGateway({
        endpoint: badEndpoint,
        apiKey: "synthetic-key",
        model: "synthetic-model",
      });
      expect(gw.isReady(), `${badEndpoint} 必须被拒绝`).toBe(false);
    }

    expect(
      createProdModelGateway({
        endpoint: "https://gateway.example.invalid/v1/chat",
        apiKey: "synthetic-key",
        model: "synthetic-model",
        timeoutMs: 0,
      }).isReady(),
    ).toBe(false);

    const failing = createProdModelGateway({
      invoke: async () => {
        throw new Error("合成内部诊断信息");
      },
    });
    const r1 = await failing.complete({ traceId: "t1", systemPrompt: "s", userPayload: "u" });
    expect(r1.ok).toBe(false);
    expect(r1.fallbackToManual).toBe(true);
    expect(r1.text).toBe("");
    expect(r1.reason).not.toContain("合成内部诊断信息");

    // 非字符串异常输入不得抛出未捕获 TypeError
    const rInvalid = await failing.complete({
      traceId: "t-bad",
      systemPrompt: undefined as unknown as string,
      userPayload: "u",
    });
    expect(rInvalid.ok).toBe(false);
    expect(rInvalid.fallbackToManual).toBe(true);

    const empty = createProdModelGateway({ invoke: async () => "   " });
    const r2 = await empty.complete({ traceId: "t2", systemPrompt: "s", userPayload: "u" });
    expect(r2.ok).toBe(false);
    expect(r2.fallbackToManual).toBe(true);
  });
});

describe("入口子进程启动与环境隔离验收（#79）", () => {
  const exits = new WeakMap<ReturnType<typeof spawn>, Promise<{ code: number | null; stderr: string }>>();

  function spawnServer(extraEnv: Record<string, string>) {
    const tmp = makeTempDir("claimagent-proc-79-");
    const proc = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        DB_PATH: path.join(tmp, "test.db"),
        CLAIM_PROD_MODEL_ENDPOINT: "",
        CLAIM_PROD_MODEL_KEY: "",
        CLAIM_PROD_MODEL_NAME: "",
        ...extraEnv,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    processes.add(proc);
    let stderr = "";
    proc.stderr?.on("data", chunk => { stderr += String(chunk); });
    exits.set(proc, new Promise(resolve => {
      proc.once("close", code => {
        processes.delete(proc);
        resolve({ code, stderr });
      });
    }));
    return proc;
  }

  async function waitExit(proc: ReturnType<typeof spawn>, timeoutMs = 10_000) {
    const exit = exits.get(proc);
    if (!exit) throw new Error("子进程未登记");
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([exit, new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          proc.kill("SIGKILL");
          reject(new Error("子进程未按预期退出"));
        }, timeoutMs);
      })]);
    } finally {
      clearTimeout(timer);
    }
  }

  async function waitHttpReady(port: number, proc: ReturnType<typeof spawn>) {
    for (let i = 0; i < 60; i++) {
      if (proc.exitCode !== null) {
        throw new Error(`服务提前退出，exitCode=${proc.exitCode}`);
      }
      try {
        const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(600) });
        if (res.ok) return res;
      } catch {
        // 等待监听就绪
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error("服务启动超时");
  }

  it("非法 CLAIM_ENV 在监听前立即非零退出", async () => {
    const port = await getFreePort();
    const proc = spawnServer({ PORT: String(port), CLAIM_ENV: "invalid-env" });
    const { code, stderr } = await waitExit(proc);
    expect(code).not.toBe(0);
    expect(stderr).toContain("无效的运行环境");
  }, 15_000);

  it("CLAIM_ENV=prod 缺少脱敏模型网关时在监听前立即非零退出", async () => {
    const port = await getFreePort();
    const proc = spawnServer({ PORT: String(port), CLAIM_ENV: "prod" });
    const { code, stderr } = await waitExit(proc);
    expect(code).not.toBe(0);
    expect(stderr).toContain("脱敏模型网关");
  }, 15_000);

  it("默认演练入口健康可用；CLAIM_ENV=prod 彻底阻断演练页、演练 API 与种子数据", async () => {
    const demoPort = await getFreePort();
    const demoProc = spawnServer({ PORT: String(demoPort), CLAIM_ENV: "demo", NODE_DEBUG: "esm" });
    let demoModules = "";
    demoProc.stderr?.on("data", chunk => { demoModules += String(chunk); });
    try {
      const health = await waitHttpReady(demoPort, demoProc);
      expect(health.status).toBe(200);
      const demoChat = await fetch(`http://127.0.0.1:${demoPort}/demos/chat/v3.html`);
      expect(demoChat.status).toBe(200);
      // 就绪响应可能先于模块跟踪输出送达，终止进程前等诊断流到齐。
      await expect.poll(() => /\/src\/group\/v3-packs\.ts/.test(demoModules)).toBe(true);
    } finally {
      demoProc.kill("SIGTERM");
      await waitExit(demoProc);
    }
    expect(demoModules).toMatch(/\/src\/adapters\/demo\/http\.ts/);
    expect(demoModules).toMatch(/\/src\/group\/v3-packs\.ts/);

    const prodTmp = makeTempDir("claimagent-prod-isolated-");
    const prodDbPath = path.join(prodTmp, "prod-should-not-seed.db");
    const prodPort = await getFreePort();
    const prodProc = spawnServer({
      PORT: String(prodPort),
      DB_PATH: prodDbPath,
      CLAIM_ENV: "prod",
      NODE_DEBUG: "esm",
      CLAIM_PROD_MODEL_ENDPOINT: "https://gateway.example.invalid/v1/chat/completions",
      CLAIM_PROD_MODEL_KEY: "synthetic-test-key",
      CLAIM_PROD_MODEL_NAME: "synthetic-model",
    });
    let prodModules = "";
    prodProc.stderr?.on("data", chunk => { prodModules += String(chunk); });
    try {
      const health = await waitHttpReady(prodPort, prodProc);
      expect(health.status).toBe(200);
      const body = (await health.json()) as { env?: string };
      expect(body.env).toBe("prod");

      // 正式态绝不暴露任何演练静态页（/demos/chat/*、/chat/*、根双屏演示页 /）或演练 API
      for (const forbidden of [
        "/demos/chat/v3.html",
        "/chat/v3.html",
        "/chat/manager.html",
        "/",
        "/api/cases",
        "/api/metrics",
      ]) {
        const res = await fetch(`http://127.0.0.1:${prodPort}${forbidden}`);
        expect(res.status, `prod 下 ${forbidden} 必须返回 404`).toBe(404);
      }
      const routeRes = await fetch(`http://127.0.0.1:${prodPort}/api/route`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(routeRes.status).toBe(404);
      // 正式态未调用演练 initStore，不灌入 data/seed.json
      expect(fs.existsSync(prodDbPath)).toBe(false);
    } finally {
      prodProc.kill("SIGTERM");
      await waitExit(prodProc);
    }
    expect(prodModules).toMatch(/\/src\/adapters\/prod\/assembly\.ts/);
    expect(prodModules).not.toMatch(/\/src\/(?:adapters\/demo\/|group\/(?:journey|v3-packs|router|realtime)\.ts)/);
  }, 30_000);
});
