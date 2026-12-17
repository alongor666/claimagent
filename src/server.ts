import http from "node:http";
import express from "express";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createDemoClock } from "./adapters/demo/demo-clock";
import { createDemoCoreClaimPort } from "./adapters/demo/demo-ports";
import { createProdAssembly } from "./adapters/prod/assembly";
import { orchestrate } from "./agents/orchestrator";
import { InputError, parseAcceptance, parseAssessment, parseCaseFacts, parsePhoto } from "./api-input";
import { drainDueProactiveTriggers } from "./core/proactive-worker";
import { resolveClaimEnv } from "./core/runtime";
import { activeV3Batch } from "./group/v3-access";
import { reconcileProactiveTriggers } from "./group/proactive-bridge";
import { scanWorkOrders, scanV3Services } from "./group/journey";
import { attachGroupRealtime } from "./group/realtime";
import { createGroupRouter } from "./group/router";
import { getRoomSnapshot, initGroupStore } from "./group/store";
import { initPlanRouter } from "./plan";
import {
  checkAssessmentLock,
  checkAcceptance,
  checkPhoto,
  fuseLevel,
  lowCarbonDecision,
} from "./rules/engine";
import { getCase, getDb, initStore, listCases } from "./store";

const PORT = Number(process.env.PORT ?? 8790);
/** 部署在子路径时设置，例如 /demos/claimagent */
const BASE = (process.env.BASE_PATH ?? "").replace(/\/$/, "");
/** 专项群体验路径，默认 /demos/chat */
const CHAT_BASE = (process.env.CHAT_BASE_PATH ?? "/demos/chat").replace(/\/$/, "");

const claimEnv = resolveClaimEnv(process.env.CLAIM_ENV);
if (claimEnv === "prod") {
  // 正式环境在初始化存储、挂载路由与监听端口前完成受控脱敏网关与运行时隔离校验（ADR 0017 / #79）。
  createProdAssembly();
}

const app = express();
const server = http.createServer(app);

const router = express.Router();
router.use(express.json({ limit: "1mb" }));

router.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "claimagent", env: claimEnv, base: BASE || "/", now: new Date().toISOString() });
});

if (claimEnv !== "prod") {
  initStore();
  initGroupStore();

  const chatMounts = [...new Set([CHAT_BASE, `${BASE}/chat`].filter(Boolean))];
  const realtime = attachGroupRealtime(
    server,
    chatMounts.map((mount) => `${mount}/ws`),
  );
  const groupRouter = createGroupRouter(realtime);
  const chatStatic = express.static(path.join(process.cwd(), "web", "chat"));
  const coreStatic = express.static(path.join(process.cwd(), "web", "core"));

  for (const mount of chatMounts) {
    app.use((req, res, next) => {
      if (req.path === mount) {
        const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
        res.redirect(302, `${mount}/${qs}`);
        return;
      }
      next();
    });
    app.use(`${mount}/core`, coreStatic);
    app.use(mount, groupRouter);
    app.use(mount, chatStatic);
  }

  router.get("/api/cases", (_req, res) => {
    res.json({ cases: listCases() });
  });

  router.get("/api/cases/:id", (req, res) => {
    const found = getCase(req.params.id);
    if (!found) {
      res.status(404).json({ error: "case not found" });
      return;
    }
    res.json(found);
  });

  router.post("/api/route", (req, res) => {
    res.json(orchestrate(parseCaseFacts(req.body)));
  });

  router.post("/api/guardrails/assessment", (req, res) => {
    const { approved } = parseAssessment(req.body);
    res.json(checkAssessmentLock(approved));
  });

  router.post("/api/guardrails/photo", (req, res) => {
    res.json(checkPhoto(parsePhoto(req.body)));
  });

  router.post("/api/guardrails/acceptance", (req, res) => {
    const { lossAssessorId, acceptorId, amount, onsite } = parseAcceptance(req.body);
    res.json(checkAcceptance(lossAssessorId.trim(), acceptorId.trim(), amount, onsite));
  });

  router.get("/api/fuse/:hours", (req, res) => {
    res.json({ hours: Number(req.params.hours), level: fuseLevel(Number(req.params.hours)) });
  });

  router.get("/api/metrics", (_req, res) => {
    const cases = listCases();
    let preventedLoss = 0;
    for (const c of cases) {
      const lc = c.facts.demoLowCarbon;
      if (lc) {
        const r = lowCarbonDecision(lc);
        if (r.action === "repair") preventedLoss += r.savedAmount ?? 0;
      }
    }
    res.json({
      cases: cases.length,
      preventedLoss,
      generatedAt: new Date().toISOString(),
    });
  });

  const batch = activeV3Batch();
  if (batch) {
    const tick = () => {
      try {
        scanV3Services(roomId => realtime.notifyRoom(roomId), batch);
      } catch {
        console.error("多群演练巡检失败");
      }
    };
    tick();
    const timer = setInterval(tick, 1000).unref();
    server.on("close", () => clearInterval(timer));
  }

  const workOrderScan = setInterval(() => {
    try {
      scanWorkOrders(roomId => realtime.notifyRoom(roomId));
    } catch {
      console.error("演练工单巡检失败");
    }
  }, 60_000).unref();
  server.on("close", () => clearInterval(workOrderScan));

  // 后台事件驱动主动协同双时钟巡检（防重入 + 真实错误日志，仅演练态启用）
  const demoCorePort = createDemoCoreClaimPort();
  // 单个演练双时钟端口：墙钟用于租约/审计，工单钟用于 SLA 与沉默空档的到期比较（ADR 0016 / #79）
  const demoClock = createDemoClock();
  let syncedWorkClockMs = 0;
  let proactiveDraining = false;
  const proactiveScan = setInterval(() => {
    if (proactiveDraining) return;
    proactiveDraining = true;
    try {
      const db = getDb();
      // 演练工单快进（run.workClock）只推进工单时钟端口，绝不污染墙钟
      const maxWorkClock = Number((db.prepare(
        "SELECT COALESCE(MAX(json_extract(state_json,'$.workClock')),0) AS maxClock FROM group_journeys",
      ).get() as { maxClock: number } | undefined)?.maxClock ?? 0);
      if (maxWorkClock > syncedWorkClockMs && demoClock.canAdvanceWorkOrderClock) {
        demoClock.advanceWorkOrderMs!(maxWorkClock - syncedWorkClockMs);
        syncedWorkClockMs = maxWorkClock;
      }
      const wallNow = demoClock.wallNow();
      // 先把案件状态对齐成四个调度入口的持久化触发器，再按双时钟认领到期触发器
      reconcileProactiveTriggers(db, { wallNow, workOrderNow: demoClock.workOrderNow() });
      const latestCustomerMsg = (roomId: string): string | null => {
        const snap = getRoomSnapshot(roomId, "adjuster");
        if (!snap) return null;
        for (let i = snap.messages.length - 1; i >= 0; i -= 1) {
          if (snap.messages[i].senderRole === "customer") return snap.messages[i].id;
        }
        return null;
      };
      for (const clockType of ["wall", "work_order"] as const) {
        drainDueProactiveTriggers(db, {
          clockType,
          clock: demoClock,
          corePort: demoCorePort,
          getLatestCustomerMessageId: latestCustomerMsg,
          onProposalCreated: (roomId) => realtime.notifyRoom(roomId),
        });
      }
    } catch (error) {
      console.error(
        "[proactive-worker] 后台主动巡检异常:",
        error instanceof Error ? error.message : String(error),
      );
    } finally {
      proactiveDraining = false;
    }
  }, 5_000).unref();
  server.on("close", () => clearInterval(proactiveScan));
}

const planBase = `${BASE}/plan`;
const plan = initPlanRouter((filename) => new DatabaseSync(filename));
app.get(planBase, (req, res, next) => {
  if (!req.path.endsWith("/")) res.redirect(302, `${planBase}/`);
  else next();
});
app.use(planBase, plan ?? ((_req, res) => {
  res.status(503).json({ status: "unavailable", message: "方案收集暂未启用" });
}));

app.use(BASE || "/", router);
if (claimEnv !== "prod") {
  app.use(BASE || "/", express.static(path.join(process.cwd(), "web")));
}

const handleInputError: express.ErrorRequestHandler = (error: unknown, _req, res, next) => {
  if (error instanceof InputError) {
    res.status(400).json({ error: error.message });
    return;
  }
  if (error instanceof SyntaxError && "type" in error && error.type === "entity.parse.failed") {
    res.status(400).json({ error: "请求体必须是有效的 JSON 对象" });
    return;
  }
  if (error instanceof Error && "status" in error && typeof error.status === "number" &&
      [400, 403, 404, 409, 413, 415, 422, 503].includes(error.status)) {
    res.status(error.status).json({ error: error.message });
    return;
  }
  next(error);
};

app.use(handleInputError);

server.listen(PORT, process.env.HOST ?? "127.0.0.1", () => {
  console.log(`ClaimAgent skeleton listening on http://127.0.0.1:${PORT}${BASE || "/"}`);
});
