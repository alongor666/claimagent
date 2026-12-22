import { existsSync } from "node:fs";
import type http from "node:http";
import express from "express";
import path from "node:path";
import { orchestrate } from "../../agents/orchestrator";
import { parseAcceptance, parseAssessment, parseCaseFacts, parsePhoto } from "../../api-input";
import { openCoreStores } from "../../core/ports";
import { drainDueProactiveTriggers } from "../../core/proactive-worker";
import { activeSingleCasePack, activeV3Batch, isSingleCaseV3Batch } from "../../group/v3-access";
import { authenticateManagerRequest, readManagerCapabilities } from "../../group/v3-manager";
import { evaluateLiveStageRequest, isLiveStageEnabled } from "../../group/v4-live-stage";
import { isActiveJourneyTrigger, reconcileProactiveTriggers } from "../../group/proactive-bridge";
import { recoverV5Questions, scanWorkOrders, scanV3Services } from "../../group/journey";
import { attachGroupRealtime } from "../../group/realtime";
import { createGroupRouter } from "../../group/router";
import { getRoomSnapshot, initGroupStore } from "../../group/store";
import { checkAssessmentLock, checkAcceptance, checkPhoto, fuseLevel, lowCarbonDecision } from "../../rules/engine";
import { getCase, getDb, initStore, listCases } from "../../store";
import { asyncHandler, isManagedStaticPath } from "../../http-hardening";
import { isDraining, registerShutdownCleanup } from "../../shutdown";
import { createDemoAssembly } from "./assembly";

export interface HealthCapabilities {
  planEnabled?: boolean;
  portalEnabled?: () => boolean;
}

export interface InstanceHealthCapabilities {
  singleCaseRehearsal: boolean;
  singleCasePackId: string | null;
  managerEnabled: boolean;
  mirrorEnabled: boolean;
  liveStageEnabled: boolean;
  seriesMediaAvailable: boolean;
  v4AudioAvailable: boolean;
  v41AudioAvailable: boolean;
}

export function readInstanceHealthCapabilities(cwd = process.cwd()): InstanceHealthCapabilities {
  const { managerEnabled, mirrorEnabled } = readManagerCapabilities(activeV3Batch());
  return {
    singleCaseRehearsal: isSingleCaseV3Batch(),
    singleCasePackId: activeSingleCasePack(),
    managerEnabled,
    mirrorEnabled,
    liveStageEnabled: isLiveStageEnabled(),
    seriesMediaAvailable:
      existsSync(path.join(cwd, "web", "chat", "series.local.html")) &&
      existsSync(path.join(cwd, "web", "chat", "story.local.mp4")),
    v4AudioAvailable: existsSync(path.join(cwd, "web", "chat", "v4-show-original.local.mp3")),
    v41AudioAvailable: existsSync(path.join(cwd, "web", "chat", "v4.1-show-original.local.mp3")),
  };
}

export function renderLiveStageForbiddenHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="referrer" content="no-referrer">
  <title>暂不可查看三端投屏镜像 · ClaimAgent</title>
  <link rel="stylesheet" href="typography.css">
  <link rel="stylesheet" href="home.css">
</head>
<body>
  <main class="hub-shell">
    <section class="portal-hero" aria-labelledby="forbidden-title">
      <div class="hero-copy">
        <small>只读观察权限隔离 · ClaimAgent</small>
        <h2 id="forbidden-title">当前账号暂不可查看三端投屏镜像</h2>
        <p>三端同案投屏镜像仅限已授权的项目只读观察席使用，办理席与观察席物理隔离。请返回演练中心，或进入「我的服务群」继续办理当前合成案件。</p>
      </div>
      <div class="hero-actions">
        <a class="hero-primary" href="./">返回演练中心</a>
        <a class="hero-secondary" href="v3.html">进入我的服务群</a>
      </div>
    </section>
  </main>
</body>
</html>`;
}

export function mountDemoHttp(
  app: express.Express,
  server: http.Server,
  router: express.Router,
  base: string,
  chatBase: string,
  capabilities?: HealthCapabilities,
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
  const groupRouter = createGroupRouter(realtime, runtime.flags);
  const hardenedStaticPages = new Set([
    "manager.html",
    "manager-workspace.html",
    "manager-replay.html",
    "v4-show.html",
    "v4.1-show.html",
  ]);
  const chatStatic = express.static(path.join(process.cwd(), "web", "chat"), {
    setHeaders(res, filePath) {
      if (hardenedStaticPages.has(path.posix.basename(filePath.replace(/\\/g, "/")))) {
        res.setHeader("Cache-Control", "private, no-store");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("X-Frame-Options", "SAMEORIGIN");
        res.setHeader("Referrer-Policy", "no-referrer");
        res.setHeader(
          "Content-Security-Policy",
          "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'self'; form-action 'none'",
        );
      }
    },
  });
  // 共享内核前端组件（待办优先级收件箱、提案栏等）挂在 <mount>/core，缺失会让 v3 页面模块加载 404
  const coreStatic = express.static(path.join(process.cwd(), "web", "core"), {
    etag: false,
    lastModified: false,
    cacheControl: false,
    setHeaders(res) {
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  });

  const v5Pages = new Set(chatMounts.map(mount => mount + "/v5-show.html"));
  const stagePages = new Set(chatMounts.map(mount => mount + "/v4-live-stage.html"));
  // 在两个静态挂载前校验入口，编码路径和回退静态服务走相同门禁。
  app.use(asyncHandler(async (req, res, next) => {
    let file: string;
    try {
      file = path.posix.normalize(decodeURIComponent(req.path).replace(/\\/g, "/")).toLowerCase();
    } catch {
      return next();
    }
    const page = path.posix.basename(file);
    const stage = page === "v4-live-stage.html";
    if (page !== "v5-show.html" && !stage) return next();
    if (!(stage ? stagePages : v5Pages).has(file)) return void res.status(404).end();
    if (req.method !== "GET" && req.method !== "HEAD") return void res.set("Allow", "GET, HEAD").status(405).end();
    res.set({
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'",
    });
    if (stage) {
      const stageEval = await evaluateLiveStageRequest(req);
      if (stageEval.ok) {
        res.sendFile(path.join(process.cwd(), "web", "chat", page), { cacheControl: false });
        return;
      }
      const acceptHeader = String(req.headers.accept ?? "");
      if (stageEval.status === 403 && req.method === "GET" && acceptHeader.includes("text/html") &&
          req.accepts(["json", "html"]) === "html") {
        res.status(403).type("html").send(renderLiveStageForbiddenHtml());
        return;
      }
      res.status(stageEval.status).json({ error: stageEval.error });
      return;
    }
    const authorized = await authenticateManagerRequest(req, res, activeV3Batch, "mirror", true);
    if (authorized) res.sendFile(path.join(process.cwd(), "web", "chat", page), { cacheControl: false });
  }));

  for (const mount of chatMounts) {
    app.use((req, res, next) => {
      if (req.path === mount) {
        const qs = req.url.includes("?") ? req.url.slice(req.url.indexOf("?")) : "";
        res.redirect(302, `${mount}/${qs}`);
        return;
      }
      next();
    });
    app.use(`${mount}/core`, (req, res, next) => {
      delete req.headers["if-none-match"];
      delete req.headers["if-modified-since"];
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      next();
    }, coreStatic);
    app.get(`${mount}/api/health`, (_req, res) => {
      const draining = isDraining();
      const ok = !draining && runtime.modelGateway.isReady();
      res.status(ok ? 200 : 503).json({
        ok,
        ...(draining ? { draining: true } : {}),
        service: "claimagent",
        env: runtime.env,
        base: mount,
        ...(typeof capabilities?.planEnabled === "boolean" ? { planEnabled: capabilities.planEnabled } : {}),
        ...(typeof capabilities?.portalEnabled === "function" ? { portalEnabled: capabilities.portalEnabled() } : {}),
        ...readInstanceHealthCapabilities(),
        now: new Date(runtime.clock.wallNow()).toISOString(),
      });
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

  const cleanups: Array<() => void> = [() => realtime.close()];
  const runDemoCleanups = () => {
    const errors: unknown[] = [];
    for (const fn of cleanups.splice(0)) {
      try { fn(); } catch (err) {
        console.error("[demo] 清理回调失败:", err instanceof Error ? err.message : String(err));
        errors.push(err);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "演练资源清理失败");
  };
  const unregisterShutdown = registerShutdownCleanup(runDemoCleanups);
  server.on("close", () => {
    unregisterShutdown();
    try {
      runDemoCleanups();
    } catch (err) {
      console.error("[demo-http] 关闭清理失败:", err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    }
  });

  const batch = activeV3Batch();
  if (batch) {
    const tick = () => {
      if (isDraining()) return;
      try {
        scanV3Services(roomId => realtime.notifyRoom(roomId), batch);
      } catch {
        console.error("多群演练巡检失败");
      }
    };
    tick();
    const timer = setInterval(tick, 1000).unref();
    cleanups.push(() => clearInterval(timer));
  }

  let recoveringQuestions = false;
  const recoverQuestions = async () => {
    if (isDraining() || recoveringQuestions) return;
    recoveringQuestions = true;
    try {
      await recoverV5Questions(roomId => realtime.notifyRoom(roomId));
    } catch {
      console.error("逐问裁定恢复巡检失败");
    } finally {
      recoveringQuestions = false;
    }
  };
  void recoverQuestions();
  const recoverTimer = setInterval(recoverQuestions, 5000).unref();
  cleanups.push(() => clearInterval(recoverTimer));

  const workOrderScan = setInterval(() => {
    if (isDraining()) return;
    try {
      scanWorkOrders(roomId => realtime.notifyRoom(roomId));
    } catch {
      console.error("演练工单巡检失败");
    }
  }, 60_000).unref();
  cleanups.push(() => clearInterval(workOrderScan));

  // 此巡检只生成提案。暂停时保留待执行触发器，普通工单与交接巡检继续运行。
  if (runtime.flags.proactiveWorkerEnabled && runtime.flags.proposalEngineEnabled) {
    let proactiveDraining = false;
    const proactiveScan = setInterval(() => {
      if (isDraining() || proactiveDraining) return;
      proactiveDraining = true;
      try {
        const db = getDb();
        const wallNow = runtime.clock.wallNow();
        const workOrderNow = runtime.clock.workOrderNow();
        const { workOrderOffsets, activeTriggerIds, slaWorkOrderIds } = reconcileProactiveTriggers(db, {
          wallNow,
          workOrderNow,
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
            wallNow,
            workOrderNow,
            workOrderOffsets,
            activeTriggerIds,
            slaWorkOrderIds,
            validateTrigger: isActiveJourneyTrigger,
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
    cleanups.push(() => clearInterval(proactiveScan));
  }

  return runtime;
}

export function mountDemoStatic(app: express.Express, base: string) {
  const navTarget = `${base}/nav/`;
  const redirectRoot: express.RequestHandler = (_req, res) => {
    res.setHeader("Cache-Control", "private, no-store");
    res.redirect(302, navTarget);
  };
  app.get(base || "/", redirectRoot);
  if (base) {
    app.get(`${base}/`, redirectRoot);
  }
  const webRoot = path.join(process.cwd(), "web");
  const managedStatic = express.static(webRoot, {
    etag: false,
    lastModified: false,
    cacheControl: false,
    setHeaders(res) {
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
    },
  });
  const defaultStatic = express.static(webRoot);
  app.use(base || "/", (req, res, next) => {
    if (isManagedStaticPath(req.path, "")) {
      delete req.headers["if-none-match"];
      delete req.headers["if-modified-since"];
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("X-Content-Type-Options", "nosniff");
      managedStatic(req, res, next);
      return;
    }
    defaultStatic(req, res, next);
  });
}
