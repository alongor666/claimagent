import type http from "node:http";
import express from "express";
import path from "node:path";
import { orchestrate } from "../../agents/orchestrator";
import { parseAcceptance, parseAssessment, parseCaseFacts, parsePhoto } from "../../api-input";
import { openCoreStores } from "../../core/ports";
import { activeV3Batch } from "../../group/v3-access";
import { scanWorkOrders, scanV3Services } from "../../group/journey";
import { attachGroupRealtime } from "../../group/realtime";
import { createGroupRouter } from "../../group/router";
import { initGroupStore } from "../../group/store";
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

  for (const mount of chatMounts) {
    app.use((req, res, next) => {
      if (req.path === mount) {
        const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
        res.redirect(302, `${mount}/${qs}`);
        return;
      }
      next();
    });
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
  return runtime;
}

export function mountDemoStatic(app: express.Express, base: string) {
  app.use(base || "/", express.static(path.join(process.cwd(), "web")));
}
