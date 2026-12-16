import { createHash } from "node:crypto";
import { closeSync, openSync, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import type { DatabaseSync } from "node:sqlite";
import express from "express";
import fields from "./plan-fields.json";

interface PlanConfig {
  tableUrl: string;
  webhookUrl: string;
  fieldIds: Record<string, string>;
  nameOptions: string[];
  session: { socketPath: string; path: string; cookie: string };
}

type Submission = { user_hash: string; fingerprint: string; record_id: string | null };
type Options = {
  db: DatabaseSync;
  config: PlanConfig;
  identity: (cookie: string | undefined) => Promise<string | null>;
  send?: typeof fetch;
  webRoot?: string;
};

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const rejectedWriteCodes = new Set([40014, 45033, 2023001, 2023010]);

function loadConfig(filename: string): PlanConfig {
  const config: PlanConfig = JSON.parse(readFileSync(filename, "utf8"));
  const webhook = new URL(config.webhookUrl);
  const table = new URL(config.tableUrl);
  const ids = fields.map((field) => config.fieldIds?.[field.key]);
  if (webhook.origin !== "https://qyapi.weixin.qq.com" || webhook.username || webhook.password ||
      webhook.pathname !== "/cgi-bin/wedoc/smartsheet/webhook" || !webhook.searchParams.get("key") ||
      table.origin !== "https://doc.weixin.qq.com" || table.username || table.password ||
      !table.pathname.startsWith("/smartsheet/") || table.search || table.hash ||
      ids.some((id) => typeof id !== "string" || !/^f[A-Za-z0-9_-]+$/.test(id)) ||
      new Set(ids).size !== fields.length ||
      !Array.isArray(config.nameOptions) || config.nameOptions.some((value) => typeof value !== "string" || !value || value.length > 20) ||
      new Set(config.nameOptions).size !== config.nameOptions.length || !config.nameOptions.includes("自拟名字") ||
      !path.isAbsolute(config.session?.socketPath ?? "") || !/^\/[A-Za-z0-9/_-]+$/.test(config.session?.path ?? "") ||
      !/^[A-Za-z0-9_-]+$/.test(config.session?.cookie ?? "")) {
    throw new Error("方案收集配置无效");
  }
  return config;
}

function resolveIdentity(config: PlanConfig["session"], cookies?: string): Promise<string | null> {
  const session = cookies?.split(";").map((value) => value.trim())
    .find((value) => value.startsWith(config.cookie + "="));
  if (!session || session.length === config.cookie.length + 1) return Promise.resolve(null);

  return new Promise((resolve, reject) => {
    const request = http.get({
      socketPath: config.socketPath,
      path: config.path,
      headers: { cookie: session },
      signal: AbortSignal.timeout(3000),
    }, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        if (response.statusCode === 401 || response.statusCode === 403) resolve(null);
        else reject(new Error("平台会话服务不可用"));
        return;
      }
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => {
        body += chunk;
        if (body.length > 65536) request.destroy(new Error("平台会话响应过大"));
      });
      response.on("error", reject);
      response.on("end", () => {
        try {
          const { success, data } = JSON.parse(body);
          resolve(success === true && data?.tokenType === "session" && data.mustChangePassword !== true &&
            typeof data.username === "string" && data.username ? data.username : null);
        } catch {
          reject(new Error("平台会话响应无效"));
        }
      });
    });
    request.on("error", reject);
  });
}

export function createPlanRouter({ db, config, identity, send = fetch, webRoot = path.resolve("web/plan") }: Options) {
  db.exec(`
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS plan_submissions (
      id TEXT PRIMARY KEY, user_hash TEXT NOT NULL, fingerprint TEXT NOT NULL,
      attempted_at INTEGER NOT NULL, record_id TEXT
    );
    CREATE TABLE IF NOT EXISTS plan_attempts (user_hash TEXT NOT NULL, timestamp INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS plan_attempts_time ON plan_attempts(timestamp);
  `);
  const select = db.prepare("SELECT user_hash, fingerprint, record_id FROM plan_submissions WHERE id = ?");
  const claim = db.prepare("INSERT INTO plan_submissions (id, user_hash, fingerprint, attempted_at) VALUES (?, ?, ?, ?)");
  const record = db.prepare("UPDATE plan_submissions SET record_id = ? WHERE id = ?");
  const release = db.prepare("DELETE FROM plan_submissions WHERE id = ? AND record_id IS NULL");
  const prune = db.prepare("DELETE FROM plan_attempts WHERE timestamp <= ?");
  const attempts = db.prepare("SELECT count(*) AS count FROM plan_attempts WHERE user_hash = ?");
  const attempt = db.prepare("INSERT INTO plan_attempts VALUES (?, ?)");
  const router = express.Router();

  router.use(async (req, res, next) => {
    res.set("Cache-Control", "no-store");
    try {
      const account = await identity(req.headers.cookie);
      if (!account) {
        res.status(401).json({ status: "unauthorized", message: "请重新登录平台后继续，草稿已保留。" });
        return;
      }
      res.locals.actor = digest(account);
      next();
    } catch {
      res.status(503).json({ status: "unavailable", message: "暂时无法验证平台登录，请稍后重试。" });
    }
  });
  router.get("/api/contract", (_req, res) => {
    res.json({
      fields: fields.map((field) => field.type === "single_select" ? { ...field, options: config.nameOptions } : field),
      tableUrl: config.tableUrl,
      draftScope: String(res.locals.actor).slice(0, 24),
    });
  });
  router.post("/api/submit", express.json({ limit: "64kb" }), async (req, res) => {
    const suppliedId = req.body?.requestId;
    if (typeof suppliedId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(suppliedId)) {
      res.status(400).json({ status: "invalid", message: "提交编号无效，请刷新后重试。" });
      return;
    }

    const id = suppliedId.toLowerCase();
    const selectedName = typeof req.body.selectedName === "string" ? req.body.selectedName.trim() : "";
    const invalid: Record<string, string> = {};
    const values: Record<string, string | { text: string }[]> = {};
    for (const field of fields) {
      const input: unknown = req.body[field.key];
      const value = typeof input === "string" ? input.trim().replace(/[\r\n\t]+/g, "；") : "";
      const conditional = field.requiredWhen && selectedName === field.requiredWhen.equals;
      if ((input != null && typeof input !== "string") || value.length > field.maxLength) {
        invalid[field.key] = `请填写不超过 ${field.maxLength} 字的内容。`;
      } else if (!value && (field.required || conditional)) {
        invalid[field.key] = "请填写本项。";
      } else if (value && field.type === "single_select" && !config.nameOptions.includes(value)) {
        invalid[field.key] = "请选择表格中的选项。";
      } else if (value) {
        values[config.fieldIds[field.key]] = field.type === "single_select" ? [{ text: value }] : value;
      }
    }
    if (Object.keys(invalid).length) {
      res.status(400).json({ status: "invalid", fields: invalid, message: "请核对标出的填写项。" });
      return;
    }

    const actor: string = res.locals.actor;
    const fingerprint = digest(JSON.stringify(values));
    let existing: Submission | undefined;
    let rateLimited = false;
    try {
      db.exec("BEGIN IMMEDIATE");
      try {
        existing = select.get(id) as Submission | undefined;
        if (!existing) {
          const now = Date.now();
          prune.run(now - 60_000);
          rateLimited = Number(attempts.get(actor)?.count) >= 10;
          if (!rateLimited) {
            claim.run(id, actor, fingerprint, now);
            attempt.run(actor, now);
          }
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    } catch {
      res.status(503).json({ status: "unavailable", message: "提交服务暂不可用，草稿已保留。" });
      return;
    }

    if (existing && (existing.user_hash !== actor || existing.fingerprint !== fingerprint)) {
      res.status(409).json({ status: "conflict", message: "此提交编号与当前方案不匹配，请联系管理员核对。" });
      return;
    }
    if (rateLimited) {
      res.set("Retry-After", "60").status(429).json({ status: "rate_limited", message: "提交较频繁，请稍后重试。" });
      return;
    }

    const confirmed = () => res.json({ status: "written", receipt: id });
    const uncertain = () => res.status(202).json({ status: "pending", receipt: id, message: "汇总表尚未确认写入。若稍后查询仍未确认，请保留草稿和提交编号，联系管理员核对。" });

    if (existing) {
      if (existing.record_id) confirmed();
      else uncertain();
      return;
    }

    try {
      const upstream = await send(config.webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ add_records: [{ values }] }),
        signal: AbortSignal.timeout(10_000),
        redirect: "error",
      });
      const result = upstream.ok ? await upstream.json() : null;
      if (rejectedWriteCodes.has(result?.errcode)) {
        release.run(id);
        res.status(502).json({ status: "rejected", message: "智能表格拒绝了本次写入，草稿已保留，请联系管理员或稍后重试。" });
        return;
      }
      const recordId = result?.add_records?.length === 1 ? result.add_records[0]?.record_id : undefined;
      if (result?.errcode === 0 && typeof recordId === "string" && recordId.trim()) {
        record.run(recordId, id);
        confirmed();
        return;
      }
    } catch {
      // 连接中断或确认落盘失败时，只保留待核对状态，避免再次新增。
    }
    uncertain();
  });
  router.use(express.static(webRoot, { maxAge: 0, cacheControl: false }));
  return router;
}

export function initPlanRouter(openDatabase: (filename: string) => DatabaseSync) {
  const filename = process.env.CLAIM_PLAN_CONFIG;
  if (!filename) return null;
  try {
    const config = loadConfig(filename);
    const databasePath = process.env.CLAIM_PLAN_DB ?? path.resolve("data/claim-plan.db");
    if (databasePath !== ":memory:") closeSync(openSync(databasePath, "a", 0o600));
    const db = openDatabase(databasePath);
    return createPlanRouter({ db, config, identity: (cookies) => resolveIdentity(config.session, cookies) });
  } catch {
    console.error("[claim-plan] 方案收集配置或回执数据库不可用");
    return null;
  }
}
