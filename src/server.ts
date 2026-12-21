import { existsSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import express from "express";
import { DatabaseSync } from "node:sqlite";
import { createProdAssembly } from "./adapters/prod/assembly";
import { InputError } from "./api-input";
import { resolveClaimEnv } from "./core/runtime";
import { initPlanRouter } from "./plan";

const PORT = Number(process.env.PORT ?? 8790);
/** 部署在子路径时设置，例如 /demos/claimagent */
const BASE = (process.env.BASE_PATH ?? "").replace(/\/$/, "");
/** 专项群体验路径，默认 /demos/chat */
const CHAT_BASE = (process.env.CHAT_BASE_PATH ?? "/demos/chat").replace(/\/$/, "");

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

async function launch() {
  const claimEnv = resolveClaimEnv(process.env.CLAIM_ENV);
  const app = express();
  const server = http.createServer(app);
  const router = express.Router();
  router.use(express.json({ limit: "1mb" }));

  const planBase = `${BASE}/plan`;
  const plan = initPlanRouter((filename) => new DatabaseSync(filename));
  const planEnabled = plan !== null;
  const portalEnabled = () => existsSync(path.join(process.cwd(), "web", "portal", "index.html"));

  // 合成能力仅由演练分支加载。正式分支完成脱敏网关检查后才挂载既有公共能力并监听。
  const demoHttp = claimEnv === "demo" ? await import("./adapters/demo/http") : undefined;
  const runtime = demoHttp
    ? demoHttp.mountDemoHttp(app, server, router, BASE, CHAT_BASE, { planEnabled, portalEnabled })
    : createProdAssembly();

  router.get("/api/health", (_req, res) => {
    const ok = runtime.modelGateway.isReady();
    res.status(ok ? 200 : 503).json({
      ok,
      service: "claimagent",
      env: runtime.env,
      base: BASE || "/",
      planEnabled,
      portalEnabled: portalEnabled(),
      now: new Date(runtime.clock.wallNow()).toISOString(),
    });
  });

  app.get(planBase, (req, res, next) => {
    if (!req.path.endsWith("/")) res.redirect(302, `${planBase}/`);
    else next();
  });
  app.use(planBase, plan ?? ((req, res) => {
    const isApi = /\/api(?:\/|$)/.test(req.path);
    if (!isApi && req.method === "GET" && req.accepts(["json", "html"]) === "html") {
      res.status(503).type("html").send(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>方案收集暂未启用 · ClaimAgent</title>
  <style>
    body{margin:0;min-height:100svh;display:grid;place-items:center;padding:24px;background:#F5F5F7;color:#1D1D1F;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}
    main{width:min(520px,100%);background:#fff;border:1px solid rgba(0,0,0,.08);border-radius:18px;padding:28px;box-shadow:0 8px 28px rgba(0,0,0,.06)}
    h1{margin:0 0 8px;font-size:20px}
    p{margin:0 0 18px;color:#6E6E73;font-size:14px;line-height:1.6}
    .links{display:flex;flex-wrap:wrap;gap:10px}
    a{display:inline-block;padding:9px 14px;border-radius:999px;font-size:13px;font-weight:600;text-decoration:none;background:#0071E3;color:#fff}
    a.alt{background:#F2F2F7;color:#1D1D1F}
  </style>
</head>
<body>
  <main>
    <h1>方案收集服务当前环境暂未启用</h1>
    <p>本环境未配置外部汇总智能表格凭据，因此暂不开放表单提交。你可返回项目总导航或理赔演练中心继续体验其他功能。</p>
    <div class="links">
      <a href="${BASE}/nav/">返回项目总导航</a>
      <a class="alt" href="${CHAT_BASE}/">前往理赔演练中心</a>
    </div>
  </main>
</body>
</html>`);
      return;
    }
    res.status(503).json({ status: "unavailable", message: "方案收集暂未启用" });
  }));

  app.use(BASE || "/", router);
  demoHttp?.mountDemoStatic(app, BASE);
  app.use(handleInputError);

  server.listen(PORT, process.env.HOST ?? "127.0.0.1", () => {
    console.log(`ClaimAgent skeleton listening on http://127.0.0.1:${PORT}${BASE || "/"}`);
  });
}

void launch().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "ClaimAgent 启动失败");
  process.exitCode = 1;
});
