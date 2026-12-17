import type http from "node:http";
import express from "express";
import path from "node:path";
import { orchestrate } from "../../agents/orchestrator";
import { parseAcceptance, parseAssessment, parseCaseFacts, parsePhoto } from "../../api-input";
import { openCoreStores } from "../../core/ports";
import { drainDueProactiveTriggers } from "../../core/proactive-worker";
import { activeV3Batch } from "../../group/v3-access";
import { reconcileProactiveTriggers } from "../../group/proactive-bridge";
import { scanWorkOrders, scanV3Services } from "../../group/journey";
import { attachGroupRealtime } from "../../group/realtime";
import { createGroupRouter } from "../../group/router";
import { getRoomSnapshot, initGroupStore } from "../../group/store";
import { checkAssessmentLock, checkAcceptance, checkPhoto, fuseLevel, lowCarbonDecision } from "../../rules/engine";
import { getCase, getDb, initStore, listCases } from "../../store";
import { createDemoAssembly } from "./assembly";

export function mountDemoHttp(
  app: express.Express,
  server: http.Server,
  router: express.Router,
  base: string,
  chatBase: string,
) {
  initStore();
  initGroupStore();
  openCoreStores(getDb());

  const chatMounts = [...new Set([chatBase, `${base}/chat`].filter(Boolean))];
  const realtime = attachGroupRealtime(
    server,
    chatMounts.map((mount) => `${mount}/ws`),
  );
  const runtime = createDemoAssembly({ onNotifyRoom: (roomId) => realtime.notifyRoom(roomId) });
  const groupRouter = createGroupRouter(realtime);
  const chatStatic = express.static(path.join(process.cwd(), "web", "chat"));
  // 共享内核前端组件（待办优先级收件箱、提案栏等）挂在 <mount>/core，缺失会让 v3 页面模块加载 404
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
      generatedAt: new Date(runtime.clock.wallNow()).toISOString(),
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
  if (runtime.flags.proactiveWorkerEnabled) {
    let syncedWorkClockMs = 0;
    let proactiveDraining = false;
    const proactiveScan = setInterval(() => {
      if (proactiveDraining) return;
      proactiveDraining = true;
      try {
        const db = getDb();
        // 演练工单快进（run.workClock）只推进工单时钟端口，绝不污染墙钟（ADR 0016 / #79）
        const maxWorkClock = Number((db.prepare(
          "SELECT COALESCE(MAX(json_extract(state_json,'$.workClock')),0) AS maxClock FROM group_journeys",
        ).get() as { maxClock: number } | undefined)?.maxClock ?? 0);
        if (maxWorkClock > syncedWorkClockMs && runtime.clock.canAdvanceWorkOrderClock) {
          runtime.clock.advanceWorkOrderMs?.(maxWorkClock - syncedWorkClockMs);
          syncedWorkClockMs = maxWorkClock;
        }
        reconcileProactiveTriggers(db, {
          wallNow: runtime.clock.wallNow(),
          workOrderNow: runtime.clock.workOrderNow(),
          leadSeconds: runtime.flags.preAlertLeadSeconds,
        });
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
            clock: runtime.clock,
            corePort: runtime.coreClaim!,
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

  return runtime;
}

export function mountDemoStatic(app: express.Express, base: string) {
  app.use(base || "/", express.static(path.join(process.cwd(), "web")));
}
