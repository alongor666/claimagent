import http, { createServer, type Server } from "node:http";
import { EventEmitter, once } from "node:events";
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import express from "express";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InputError } from "../src/api-input";

vi.mock("node:sqlite", () => (process as NodeJS.Process & { getBuiltinModule(name: string): unknown }).getBuiltinModule("node:sqlite"));
import {
  ALLOWED_CLIENT_ERROR_STATUSES,
  HttpClientError,
  asyncHandler,
  classifyErrorCategory,
  createGlobalErrorHandler,
  createRequestIdMiddleware,
  getExpressBodyParserError,
  isExpressBodyParserError,
  isHttpClientError,
  isManagedStaticPath,
  isMirrorGatePath,
} from "../src/http-hardening";

const sqlite: typeof import("node:sqlite") = createRequire(import.meta.url)("node:sqlite");

const tempDirs: string[] = [];
const openServers: Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeSocketPath(dir: string, name: string): string {
  return process.platform === "win32"
    ? `\\\\.\\pipe\\claimagent-hardening-${name}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`
    : path.join(dir, `${name}.sock`);
}

async function startApp(app: express.Express): Promise<{ server: Server; origin: string }> {
  const server = createServer(app);
  openServers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  return { server, origin: `http://127.0.0.1:${port}` };
}

async function httpGetRaw(url: string, headers: Record<string, string> = {}) {
  const parsed = new URL(url);
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const req = http.get(
      {
        hostname: parsed.hostname,
        port: Number(parsed.port),
        path: `${parsed.pathname}${parsed.search}`,
        headers,
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers }));
      },
    );
    req.on("error", reject);
  });
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.doUnmock("../src/group/store");
  vi.doUnmock("../src/group/core-bridge");
  vi.doUnmock("../src/group/journey");
  vi.doUnmock("../src/group/v3-access");
  vi.doUnmock("../src/group/v3-access-identity");
  vi.doUnmock("../src/group/v3-manager");
  vi.doUnmock("../src/group/v4-live-stage");
  vi.doUnmock("../src/group/v5-observation-route");
  vi.doUnmock("../src/group/v3-script-route");
  while (openServers.length > 0) {
    const server = openServers.pop()!;
    if (server.listening) {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("http-hardening 基础原语", () => {
  it("HttpClientError 仅接受白名单状态码且拒绝伪造对象", () => {
    for (const status of ALLOWED_CLIENT_ERROR_STATUSES) {
      const err = new HttpClientError(status, `msg-${status}`);
      expect(isHttpClientError(err)).toBe(true);
      expect(err.status).toBe(status);
      expect(err.message).toBe(`msg-${status}`);
    }
    expect(() => new HttpClientError(500 as never, "boom")).toThrow(RangeError);
    expect(() => new HttpClientError(418 as never, "teapot")).toThrow(RangeError);
    expect(isHttpClientError(Object.assign(new Error("fake"), { status: 400 }))).toBe(false);
    expect(isHttpClientError({ status: 409, message: "fake" })).toBe(false);
  });

  it("Express body-parser 错误映射为固定中文提示且拒绝原型键与非 Error", () => {
    const cases = [
      ["entity.parse.failed", 400, "JSON"],
      ["entity.too.large", 413, "过大"],
      ["encoding.unsupported", 415, "编码"],
      ["charset.unsupported", 415, "字符集"],
      ["request.aborted", 400, "中断"],
    ] as const;
    for (const [type, status, keyword] of cases) {
      const err = Object.assign(new SyntaxError("SECRET_PARSER_DETAIL"), { type });
      expect(isExpressBodyParserError(err)).toBe(true);
      const info = getExpressBodyParserError(err);
      expect(info?.status).toBe(status);
      expect(info?.message).toContain(keyword);
      expect(info?.message).not.toContain("SECRET_PARSER_DETAIL");
    }
    expect(isExpressBodyParserError(Object.assign(new Error("x"), { type: "toString" }))).toBe(false);
    expect(isExpressBodyParserError({ type: "entity.parse.failed" })).toBe(false);
  });

  it("classifyErrorCategory 仅返回封闭六枚举值", () => {
    expect(classifyErrorCategory(new InputError("bad"))).toBe("input");
    expect(classifyErrorCategory(new HttpClientError(409, "conflict"))).toBe("input");
    expect(classifyErrorCategory(Object.assign(new SyntaxError("bad"), { type: "entity.parse.failed" }))).toBe("body_parser");
    expect(classifyErrorCategory(Object.assign(new Error("busy"), { code: "SQLITE_BUSY" }))).toBe("sqlite");
    expect(classifyErrorCategory(Object.assign(new Error("err"), { code: "ERR_SQLITE_ERROR" }))).toBe("sqlite");
    expect(classifyErrorCategory(Object.assign(new Error("err"), { errcode: 5 }))).toBe("sqlite");
    expect(classifyErrorCategory(Object.assign(new Error("missing"), { code: "ENOENT" }))).toBe("filesystem");
    expect(classifyErrorCategory(Object.assign(new Error("reset"), { code: "ECONNRESET" }))).toBe("network");
    expect(classifyErrorCategory(new Error("weird"))).toBe("unknown");
    expect(classifyErrorCategory("raw-string")).toBe("unknown");
  });

  it("isManagedStaticPath 精确覆盖受管路径并显式排除 /portal 与 /portal/**", () => {
    const managed = [
      "/",
      "/index.html",
      "/nav",
      "/nav/",
      "/nav/index.html",
      "/core/nav-app.js",
      "/status",
      "/status/",
      "/status/status-shell.css",
      "/workbuddy",
      "/workbuddy/",
      "/app.js",
      "/styles.css",
      "/portal-link.js",
      "/portal/../nav/index.html",
    ];
    for (const p of managed) {
      expect(isManagedStaticPath(p, ""), p).toBe(true);
    }
    expect(isManagedStaticPath("/demos/claimagent/nav/", "/demos/claimagent")).toBe(true);
    expect(isManagedStaticPath("/demos/chat/core/nav-app.js", "/demos/chat")).toBe(true);
    expect(isManagedStaticPath("/demos/claimagent", "/demos/claimagent")).toBe(true);

    const excluded = [
      "/portal",
      "/portal/",
      "/portal/index.html",
      "/portal/assets/app.js",
      "/nav/../portal/index.html",
      "/chat/index.html",
      "/api/health",
      "/%E0%A4%A",
      "/nav/%00index.html",
    ];
    for (const p of excluded) {
      expect(isManagedStaticPath(p, ""), p).toBe(false);
    }
    expect(isManagedStaticPath("/demos/claimagent/portal/index.html", "/demos/claimagent")).toBe(false);
  });

  it("isMirrorGatePath 覆盖双挂载及编码变形镜像页面与镜像接口", () => {
    const mounts = ["/demos/chat", "/demos/claimagent/chat"];
    expect(isMirrorGatePath("/demos/chat/v4-live-stage.html", mounts)).toBe(true);
    expect(isMirrorGatePath("/demos/claimagent/chat/v5-show.html", mounts)).toBe(true);
    expect(isMirrorGatePath("/demos/chat/%765-show.html", mounts)).toBe(true);
    expect(isMirrorGatePath("/demos/chat\\v4-live-stage.html", mounts)).toBe(true);
    expect(isMirrorGatePath("/demos/chat/api/v4/live-stage/sessions", mounts)).toBe(true);
    expect(isMirrorGatePath("/demos/claimagent/chat/api/v3/mirror/media/MED-1", mounts)).toBe(true);
    expect(isMirrorGatePath("/demos/chat/api/v3/rooms", mounts)).toBe(false);
    expect(isMirrorGatePath("/demos/claimagent/nav/", mounts)).toBe(false);
  });
});

describe("全局错误处理器与 headersSent 行为", () => {
  it("保留 InputError 400 中文提示，脱敏带任意数字 .status 的未知异常", async () => {
    const logs: string[] = [];
    const app = express();
    app.disable("x-powered-by");
    app.use(createRequestIdMiddleware(["/demos/chat"]));
    app.get("/input-error", () => {
      throw new InputError("estimatedAmount 必须是非负有限数");
    });
    app.get("/spoofed/:status", (req) => {
      throw Object.assign(new Error("SECRET_INTERNAL_STACK_VALUE"), { status: Number(req.params.status) });
    });
    app.get("/body-large", (_req, _res, next) => {
      next(Object.assign(new Error("SECRET_BODY_BYTES"), { type: "entity.too.large" }));
    });
    app.get("/sqlite-fail", () => {
      throw Object.assign(new Error("SQLITE_SECRET_PATH=/opt/secret.db"), { code: "SQLITE_BUSY" });
    });
    app.get("/async-reject", asyncHandler(async () => {
      await Promise.resolve();
      throw Object.assign(new Error("ASYNC_SECRET_ERR"), { status: 403 });
    }));
    app.use(createGlobalErrorHandler({ log: (line) => logs.push(line) }));

    const { origin } = await startApp(app);

    const inputRes = await fetch(`${origin}/input-error`, {
      headers: { "x-request-id": "client-spoofed-id" },
    });
    expect(inputRes.status).toBe(400);
    expect(inputRes.headers.get("x-powered-by")).toBeNull();
    expect(inputRes.headers.get("x-request-id")).not.toBe("client-spoofed-id");
    expect(inputRes.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
    expect(await inputRes.json()).toEqual({ error: "estimatedAmount 必须是非负有限数" });

    for (const status of [400, 403, 404, 409, 418, 503]) {
      const res = await fetch(`${origin}/spoofed/${status}`);
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body.error).toBe("服务内部处理异常，请稍后重试");
      expect(body.code).toBe("INTERNAL_ERROR");
      expect(body.requestId).toBe(res.headers.get("x-request-id"));
      expect(JSON.stringify(body)).not.toContain("SECRET_INTERNAL_STACK_VALUE");
    }

    const largeRes = await fetch(`${origin}/body-large`);
    expect(largeRes.status).toBe(413);
    const largeBody = await largeRes.json();
    expect(largeBody).toEqual({ error: "请求体过大，请精简后重试" });

    const sqliteRes = await fetch(`${origin}/sqlite-fail`);
    expect(sqliteRes.status).toBe(500);
    expect(JSON.stringify(await sqliteRes.json())).not.toContain("SQLITE_SECRET_PATH");

    const asyncRes = await fetch(`${origin}/async-reject`);
    expect(asyncRes.status).toBe(500);
    expect(JSON.stringify(await asyncRes.json())).not.toContain("ASYNC_SECRET_ERR");

    const joinedLogs = logs.join("\n");
    expect(joinedLogs).toContain("category=sqlite");
    expect(joinedLogs).toContain("category=unknown");
    expect(joinedLogs).not.toContain("SECRET_INTERNAL_STACK_VALUE");
    expect(joinedLogs).not.toContain("SQLITE_SECRET_PATH");
    expect(joinedLogs).not.toContain("ASYNC_SECRET_ERR");
    expect(joinedLogs).not.toContain("at ");
  });

  it("headersSent 两态（已写完与未写完）均零栈打印且绝不调用 next", () => {
    const logs: string[] = [];
    const handler = createGlobalErrorHandler({ log: (line) => logs.push(line) });
    const next = vi.fn();
    const secretError = Object.assign(new Error("SENSITIVE_HEADERS_SENT_MSG"), { code: "ECONNRESET" });

    const endedRes = {
      headersSent: true,
      writableEnded: true,
      locals: { requestId: "req-ended" },
      destroy: vi.fn(),
    } as unknown as express.Response;
    handler(secretError, { method: "GET" } as express.Request, endedRes, next);
    expect(next).not.toHaveBeenCalled();
    expect(endedRes.destroy).not.toHaveBeenCalled();
    expect(logs[0]).toContain("requestId=req-ended");
    expect(logs[0]).toContain("category=network");
    expect(logs[0]).toContain("phase=headers_sent_ended");
    expect(logs[0]).not.toContain("SENSITIVE_HEADERS_SENT_MSG");
    expect(logs[0]).not.toContain("\n");

    const abortedRes = {
      headersSent: true,
      writableEnded: false,
      locals: { requestId: "req-aborted" },
      destroy: vi.fn(),
    } as unknown as express.Response;
    handler(secretError, { method: "POST" } as express.Request, abortedRes, next);
    expect(next).not.toHaveBeenCalled();
    expect(abortedRes.destroy).toHaveBeenCalledTimes(1);
    expect(logs[1]).toContain("requestId=req-aborted");
    expect(logs[1]).toContain("category=network");
    expect(logs[1]).toContain("phase=headers_sent_aborted");
    expect(logs[1]).not.toContain("SENSITIVE_HEADERS_SENT_MSG");
    expect(logs[1]).not.toContain("\n");
  });

  it("镜像路径跳过 X-Request-Id 响应头", async () => {
    const app = express();
    app.disable("x-powered-by");
    app.use(createRequestIdMiddleware(["/demos/chat", "/demos/claimagent/chat"]));
    app.all("*", (_req, res) => res.status(200).json({ ok: true }));
    const { origin } = await startApp(app);

    for (const p of [
      "/demos/chat/v4-live-stage.html",
      "/demos/claimagent/chat/v5-show.html",
      "/demos/chat/api/v4/live-stage/sessions",
      "/demos/chat/api/v3/mirror/media/MED-1",
    ]) {
      const res = await fetch(`${origin}${p}`);
      expect(res.headers.get("x-request-id"), p).toBeNull();
    }
    const normal = await fetch(`${origin}/demos/claimagent/nav/`);
    expect(normal.headers.get("x-request-id")).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("受管静态缓存头与 /portal/ 回归", () => {
  it("受管非门户带旧条件头返回 200 private, no-store；/portal/ 保留 ETag/304；${mount}/core 无条件缓存", async () => {
    const root = makeTempDir("claimagent-static-");
    const origCwd = process.cwd();
    const origDbPath = process.env.DB_PATH;
    const tmpWeb = path.join(root, "web");
    mkdirSync(path.join(tmpWeb, "nav"), { recursive: true });
    mkdirSync(path.join(tmpWeb, "core"), { recursive: true });
    mkdirSync(path.join(tmpWeb, "portal"), { recursive: true });
    mkdirSync(path.join(tmpWeb, "chat"), { recursive: true });
    writeFileSync(path.join(tmpWeb, "index.html"), "<html>home</html>");
    writeFileSync(path.join(tmpWeb, "portal-link.js"), "export const ok = true;");
    writeFileSync(path.join(tmpWeb, "nav", "index.html"), "<html>nav</html>");
    writeFileSync(path.join(tmpWeb, "core", "nav-app.js"), "export const nav = 1;");
    writeFileSync(path.join(tmpWeb, "portal", "index.html"), "<html>portal</html>");
    mkdirSync(path.join(root, "data"), { recursive: true });
    copyFileSync(path.join(origCwd, "data", "seed.json"), path.join(root, "data", "seed.json"));

    process.chdir(root);
    process.env.DB_PATH = ":memory:";
    try {
      vi.resetModules();
      const { mountDemoHttp, mountDemoStatic } = await import("../src/adapters/demo/http");
      const app = express();
      app.disable("x-powered-by");
      app.use(createRequestIdMiddleware(["/demos/chat", "/demos/claimagent/chat"]));
      const server = createServer(app);
      openServers.push(server);
      const router = express.Router();
      mountDemoHttp(app, server, router, "/demos/claimagent", "/demos/chat");
      app.use("/demos/claimagent", router);
      mountDemoStatic(app, "/demos/claimagent");
      app.use(createGlobalErrorHandler({ log: () => {} }));

      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      const { port } = server.address() as AddressInfo;
      const origin = `http://127.0.0.1:${port}`;

      for (const managedPath of [
        "/demos/claimagent/nav/",
        "/demos/claimagent/portal-link.js",
        "/demos/claimagent/core/nav-app.js",
        "/demos/chat/core/nav-app.js",
      ]) {
        const res = await httpGetRaw(`${origin}${managedPath}`, {
          "If-None-Match": '"stale-etag"',
          "If-Modified-Since": "Wed, 21 Oct 2015 07:28:00 GMT",
        });
        expect(res.status, managedPath).toBe(200);
        expect(res.headers["cache-control"], managedPath).toBe("private, no-store");
        expect(res.headers["x-content-type-options"], managedPath).toBe("nosniff");
        expect(res.headers.etag, managedPath).toBeUndefined();
        expect(res.headers["last-modified"], managedPath).toBeUndefined();

        // 单独发送 If-None-Match: *，验证请求头剥离真实生效（若未剥离则 send 会返回 304）
        const starRes = await httpGetRaw(`${origin}${managedPath}`, {
          "If-None-Match": "*",
        });
        expect(starRes.status, `${managedPath} (If-None-Match: *)`).toBe(200);
        expect(starRes.headers["cache-control"], `${managedPath} (If-None-Match: *)`).toBe("private, no-store");
        expect(starRes.headers.etag, `${managedPath} (If-None-Match: *)`).toBeUndefined();
      }

      const redirectHeaders: Record<string, string>[] = [
        {
          "If-None-Match": '"stale-etag"',
          "If-Modified-Since": "Wed, 21 Oct 2015 07:28:00 GMT",
        },
        { "If-None-Match": "*" },
      ];
      for (const headers of redirectHeaders) {
        const rootRedirect = await httpGetRaw(`${origin}/demos/claimagent/`, headers);
        expect(rootRedirect.status, "/demos/claimagent/").toBe(302);
        expect(rootRedirect.headers.location, "/demos/claimagent/").toBe("/demos/claimagent/nav/");
        expect(rootRedirect.headers["cache-control"], "/demos/claimagent/").toBe("private, no-store");
      }

      const portalFirst = await httpGetRaw(`${origin}/demos/claimagent/portal/`);
      expect(portalFirst.status).toBe(200);
      const portalEtag = portalFirst.headers.etag;
      expect(portalEtag).toBeTruthy();
      expect(portalFirst.headers["last-modified"]).toBeTruthy();
      const portalSecond = await httpGetRaw(`${origin}/demos/claimagent/portal/`, {
        "If-None-Match": String(portalEtag),
      });
      expect(portalSecond.status).toBe(304);

      const mirrorGet = await fetch(`${origin}/demos/chat/v4-live-stage.html`, { redirect: "manual" });
      expect(mirrorGet.headers.get("x-request-id")).toBeNull();
      const mirrorPost = await fetch(`${origin}/demos/chat/v5-show.html`, { method: "POST" });
      expect(mirrorPost.status).toBe(405);
      expect(mirrorPost.headers.get("allow")).toBe("GET, HEAD");
      expect(mirrorPost.headers.get("x-request-id")).toBeNull();
    } finally {
      process.chdir(origCwd);
      if (origDbPath === undefined) delete process.env.DB_PATH;
      else process.env.DB_PATH = origDbPath;
    }
  });
});

describe("端点级错误处理与日志脱敏", () => {
  it("reopen_pack 移出外层 503 catch，仅 HttpClientError 返业务 JSON，未知异常上抛", async () => {
    const tmp = makeTempDir("claimagent-reopen-");
    const socketPath = makeSocketPath(tmp, "platform");
    const authServer = createServer((_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: true, data: { tokenType: "session", mustChangePassword: false, username: "mgr1" } }));
    });
    openServers.push(authServer);
    authServer.listen(socketPath);
    await once(authServer, "listening");

    const mgrHash = crypto.createHash("sha256").update("mgr1").digest("hex");
    const cfgPath = path.join(tmp, "manager.json");
    writeFileSync(cfgPath, JSON.stringify({
      batch: "batch-test",
      managerHashes: [mgrHash],
      session: { socketPath, path: "/api/auth/me", cookie: "sid" },
    }), { mode: 0o600 });

    const prevCfg = process.env.CLAIM_V3_MANAGER_CONFIG;
    const prevHost = process.env.HOST;
    process.env.CLAIM_V3_MANAGER_CONFIG = cfgPath;
    process.env.HOST = "127.0.0.1";
    process.env.DB_PATH = ":memory:";

    const reopenMock = vi.fn();
    try {
      vi.resetModules();
      const storeMod = await import("../src/store");
      storeMod.initStore();
      const groupStoreMod = await import("../src/group/store");
      groupStoreMod.initGroupStore();
      vi.doMock("../src/group/v3-access", () => ({
        isPackReopenEnabled: () => true,
        isSingleCaseV3Batch: () => false,
        reopenV3PackRoom: reopenMock,
      }));
      const { managerQuality } = await import("../src/group/v3-manager");
      const hardeningMod = await import("../src/http-hardening");
      const logs: string[] = [];
      const app = express();
      app.use(express.json());
      app.use(hardeningMod.createRequestIdMiddleware(["/demos/chat"]));
      app.post("/api/v3/quality", hardeningMod.asyncHandler((req, res) => managerQuality(req, res, () => "batch-test")));
      app.use(hardeningMod.createGlobalErrorHandler({ log: (line) => logs.push(line) }));
      const { origin } = await startApp(app);

      const postReopen = () => fetch(`${origin}/api/v3/quality`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: "sid=valid-cookie",
          "x-claim-platform-mode": "regular",
          "x-claim-reopen-pack": "1",
          "sec-fetch-site": "same-origin",
        },
        body: JSON.stringify({ action: "reopen_pack", packId: "02", confirmPackId: "02", requestId: crypto.randomUUID() }),
      });

      reopenMock.mockImplementationOnce(() => {
        throw new hardeningMod.HttpClientError(409, "重开请求编号已用于其他场次或群组");
      });
      const bizRes = await postReopen();
      expect(bizRes.status).toBe(409);
      expect(await bizRes.json()).toEqual({ error: "重开请求编号已用于其他场次或群组" });

      reopenMock.mockImplementationOnce(() => {
        throw Object.assign(new Error("REOPEN_INTERNAL_DB_SECRET"), { status: 400 });
      });
      const unknownRes = await postReopen();
      expect(unknownRes.status).toBe(500);
      const unknownBody = await unknownRes.json();
      expect(unknownBody.code).toBe("INTERNAL_ERROR");
      expect(JSON.stringify(unknownBody)).not.toContain("REOPEN_INTERNAL_DB_SECRET");
      expect(logs.join("\n")).not.toContain("REOPEN_INTERNAL_DB_SECRET");
    } finally {
      if (prevCfg === undefined) delete process.env.CLAIM_V3_MANAGER_CONFIG;
      else process.env.CLAIM_V3_MANAGER_CONFIG = prevCfg;
      if (prevHost === undefined) delete process.env.HOST;
      else process.env.HOST = prevHost;
    }
  });

  it("ws-ticket / 图片上传 / /talk 日志脱敏 / async 拒绝转发", async () => {
    process.env.DB_PATH = ":memory:";
    vi.resetModules();
    let saveMediaOverride: (() => never) | null = null;
    vi.doMock("../src/group/store", async () => {
      const actual = await vi.importActual<typeof import("../src/group/store")>("../src/group/store");
      return {
        ...actual,
        saveMedia: (input: Parameters<typeof actual.saveMedia>[0]) => {
          if (saveMediaOverride) return saveMediaOverride();
          return actual.saveMedia(input);
        },
      };
    });
    vi.doMock("../src/group/core-bridge", async () => {
      const actual = await vi.importActual<typeof import("../src/group/core-bridge")>("../src/group/core-bridge");
      return {
        ...actual,
        onCustomerMessageGenerateProposal: () => {
          throw Object.assign(new Error("TALK_SECRET_PII_12345"), { code: "SQLITE_BUSY" });
        },
      };
    });

    const storeMod = await import("../src/store");
    storeMod.initStore();
    const groupStoreActual = await import("../src/group/store");
    groupStoreActual.initGroupStore();

    const { createGroupRouter } = await import("../src/group/router");
    const hardeningMod = await import("../src/http-hardening");
    const { bootstrapDemoRoom } = await import("../src/group/agent");
    const created = bootstrapDemoRoom({ scenarioKey: "C-DAY-001", title: "加固合成测试群", aiMode: "offline" });
    const room = created.room;
    const customerToken = created.customerToken.token;
    const adjusterToken = created.adjusterToken.token;
    const issueTicketMock = vi.fn();
    const realtime = {
      issueTicket: issueTicketMock,
      notifyRoom: vi.fn(),
      disconnectRole: vi.fn(),
      close: vi.fn(),
    };
    const router = createGroupRouter(realtime);

    const logs: string[] = [];
    const app = express();
    app.use(hardeningMod.createRequestIdMiddleware(["/demos/chat"]));
    app.use("/demos/chat", router);
    app.use(hardeningMod.createGlobalErrorHandler({ log: (line) => logs.push(line) }));
    const { origin } = await startApp(app);

    // ws-ticket: HttpClientError(429) 保留；伪造 { status: 409 } 上抛脱敏 500
    issueTicketMock.mockImplementationOnce(() => {
      throw new hardeningMod.HttpClientError(429, "实时通道暂不可用，请稍后重试");
    });
    const ticket429 = await fetch(`${origin}/demos/chat/api/ws-ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${adjusterToken}` },
    });
    expect(ticket429.status).toBe(429);
    expect(await ticket429.json()).toEqual({ error: "实时通道暂不可用，请稍后重试" });

    issueTicketMock.mockImplementationOnce(() => {
      throw Object.assign(new Error("WS_SECRET_TOKEN"), { status: 409 });
    });
    const ticket500 = await fetch(`${origin}/demos/chat/api/ws-ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${adjusterToken}` },
    });
    expect(ticket500.status).toBe(500);
    expect(JSON.stringify(await ticket500.json())).not.toContain("WS_SECRET_TOKEN");

    // 图片上传：非图片 415，超限 413，伪造 { status: 400 } 上抛脱敏 500
    const badImg = await fetch(`${origin}/demos/chat/api/rooms/${room.id}/media`, {
      method: "POST",
      headers: { authorization: `Bearer ${customerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ dataBase64: Buffer.from("not-an-image").toString("base64") }),
    });
    expect(badImg.status).toBe(415);

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const bigBuf = Buffer.concat([pngHeader, Buffer.alloc(5 * 1024 * 1024 + 1)]);
    const bigImg = await fetch(`${origin}/demos/chat/api/rooms/${room.id}/media`, {
      method: "POST",
      headers: { authorization: `Bearer ${customerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ dataBase64: bigBuf.toString("base64") }),
    });
    expect(bigImg.status).toBe(413);

    saveMediaOverride = () => {
      throw Object.assign(new Error("MEDIA_INTERNAL_SECRET"), { status: 400 });
    };
    const fakeErrImg = await fetch(`${origin}/demos/chat/api/rooms/${room.id}/media`, {
      method: "POST",
      headers: { authorization: `Bearer ${customerToken}`, "content-type": "application/json" },
      body: JSON.stringify({ dataBase64: pngHeader.toString("base64") }),
    });
    saveMediaOverride = null;
    expect(fakeErrImg.status).toBe(500);
    expect(JSON.stringify(await fakeErrImg.json())).not.toContain("MEDIA_INTERNAL_SECRET");

    // /talk 日志脱敏：仅输出 category=...，保留原执行顺序
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { startJourney, applyJourneyHttpAction } = await import("../src/group/journey");
    const started = startJourney({
      scenario: "quick",
      requestId: crypto.randomUUID(),
      safe: true,
      injury: false,
      drivable: true,
      rescue: false,
      collision: "single",
    });
    await applyJourneyHttpAction(started.roomId, "customer", {
      action: "contacted",
      requestId: crypto.randomUUID(),
    });
    await applyJourneyHttpAction(started.roomId, "adjuster", {
      action: "groupCreated",
      requestId: crypto.randomUUID(),
    });
    await applyJourneyHttpAction(started.roomId, "customer", {
      action: "joined",
      requestId: crypto.randomUUID(),
    });
    const talkRes = await fetch(`${origin}/demos/chat/api/journeys/${started.roomId}/talk`, {
      method: "POST",
      headers: { authorization: `Bearer ${started.customer.token}`, "content-type": "application/json" },
      body: JSON.stringify({ text: "合成测试消息", requestId: crypto.randomUUID() }),
    });
    expect(talkRes.status).toBe(200);
    const logged = errSpy.mock.calls.flat().map(String).join("\n");
    expect(logged).toContain("[core-bridge] 生成协同提案失败: category=sqlite");
    expect(logged).not.toContain("TALK_SECRET_PII_12345");
    expect(logs.join("\n")).not.toContain("WS_SECRET_TOKEN");
    expect(logs.join("\n")).not.toContain("MEDIA_INTERNAL_SECRET");
  });

  it("demo-ports 409 仅透出 HttpClientError，未知异常零泄露（响应/回执/审计）", async () => {
    process.env.DB_PATH = ":memory:";
    vi.resetModules();
    let promiseErr: unknown = null;
    vi.doMock("../src/group/journey", async () => {
      const actual = await vi.importActual<typeof import("../src/group/journey")>("../src/group/journey");
      return {
        ...actual,
        getJourney: () => ({ packId: "02", events: [{ key: "joined" }], report: { safe: true, injury: false } }),
        registerAdapterPromise: () => {
          throw promiseErr;
        },
      };
    });

    const storeMod = await import("../src/store");
    storeMod.initStore();
    const groupStoreMod = await import("../src/group/store");
    groupStoreMod.initGroupStore();

    const { createDemoCoreClaimPort } = await import("../src/adapters/demo/demo-ports");
    const { HttpClientError: FreshHttpClientError } = await import("../src/http-hardening");
    const { bootstrapDemoRoom } = await import("../src/group/agent");
    const { openCoreStores } = await import("../src/core/ports");
    const { resolveJourneyProposal } = await import("../src/group/core-bridge");
    const port = createDemoCoreClaimPort();
    const room = bootstrapDemoRoom({ scenarioKey: "C-DAY-001", title: "端口脱敏测试群", aiMode: "offline" }).room;

    promiseErr = new FreshHttpClientError(409, "请求编号已用于其他操作");
    const known = port.executeAction({
      roomId: room.id,
      caseId: room.caseId,
      operatorId: "adj-1",
      kind: "set_promise",
      params: { seconds: 120, requestId: crypto.randomUUID() },
    });
    expect(known).toEqual({ ok: false, skipped: true, detail: "请求编号已用于其他操作" });

    promiseErr = Object.assign(new Error("DEMO_PORT_SECRET_LEAK"), { status: 409 });
    const unknown = port.executeAction({
      roomId: room.id,
      caseId: room.caseId,
      operatorId: "adj-1",
      kind: "set_promise",
      params: { seconds: 120, requestId: crypto.randomUUID() },
    });
    expect(unknown).toEqual({ ok: false, detail: "主动反馈约定登记失败" });
    expect(JSON.stringify(unknown)).not.toContain("DEMO_PORT_SECRET_LEAK");

    // 经真实 core-bridge.resolveJourneyProposal 提案审批链执行 set_promise，验证回执与审计零泄露
    const msg = groupStoreMod.appendMessage({
      roomId: room.id,
      senderRole: "customer",
      senderName: "合成客户",
      visibility: "all",
      body: "请问什么时候反馈进度？",
    }).message;
    const proposalId = `prop_leak_${crypto.randomUUID().slice(0, 8)}`;
    const nowMs = Date.now();
    const stores = openCoreStores(storeMod.getDb());
    stores.agentProposals.create({
      proposalId,
      caseId: room.caseId,
      roomId: room.id,
      diagnosis: "客户询问进度反馈时间",
      suggestedBody: "收到，我已核实当前进度，稍后第一时间向您同步。",
      actionsJson: JSON.stringify([{ type: "set_promise", label: "登记120秒反馈", params: { seconds: 120, requestId: crypto.randomUUID() } }]),
      evidenceJson: JSON.stringify({
        category: "status",
        items: [],
        confidence: "high",
        riskFlags: [],
        traceId: `tr_${crypto.randomUUID()}`,
      }),
      intervention: "advisor",
      expiresOnMessageId: msg.id,
      createdAt: nowMs,
    });
    const outcome = resolveJourneyProposal({
      roomId: room.id,
      proposalId,
      action: "approve",
      operatorId: "adj-1",
      requestId: crypto.randomUUID(),
    });
    expect(outcome.ok).toBe(true);
    expect(outcome.skippedBundledActions).toEqual(["set_promise: 主动反馈约定登记失败"]);
    expect(JSON.stringify(outcome)).not.toContain("DEMO_PORT_SECRET_LEAK");
    const auditRows = storeMod.getDb().prepare("SELECT * FROM group_audit_logs WHERE room_id = ?").all(room.id);
    expect(JSON.stringify(auditRows)).toContain("主动反馈约定登记失败");
    expect(JSON.stringify(auditRows)).not.toContain("DEMO_PORT_SECRET_LEAK");
  });

  it("令牌桥接、qualityManager、mirrorMediaRoute、真实 v4-live-stage 与 plan 异步拒绝转发至全局错误处理器", async () => {
    const tmp = makeTempDir("claimagent-async-");
    const socketPath = makeSocketPath(tmp, "platform");
    let authStatus = 200;
    let hangAuth = false;
    const pendingAuthResponses: http.ServerResponse[] = [];
    let notifyAuthHung: (() => void) | null = null;
    const authServer = createServer((req, res) => {
      if (hangAuth) {
        pendingAuthResponses.push(res);
        notifyAuthHung?.();
        return;
      }
      if (authStatus !== 200) {
        res.writeHead(authStatus, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "auth unavailable" }));
        return;
      }
      const isStage = typeof req.headers.cookie === "string" && req.headers.cookie.includes("sid=stage");
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        success: true,
        data: isStage
          ? { tokenType: "session", mustChangePassword: false, username: "stage-owner", id: "sub-stage" }
          : { tokenType: "session", mustChangePassword: false, username: "u01", id: "sub-01" },
      }));
    });
    openServers.push(authServer);
    authServer.listen(socketPath);
    await once(authServer, "listening");

    const v3CfgPath = path.join(tmp, "v3.json");
    writeFileSync(v3CfgPath, JSON.stringify({
      batch: "b-async",
      session: { socketPath, path: "/api/auth/me", cookie: "sid" },
      seats: [{ packId: "02", customer: "u01", adjuster: "u02" }],
    }), { mode: 0o600 });

    const stageCfgPath = path.join(tmp, "stage.json");
    const ownerSubjectHash = crypto.createHash("sha256").update(JSON.stringify("sub-stage")).digest("hex");
    writeFileSync(stageCfgPath, JSON.stringify({
      session: { socketPath, path: "/api/auth/me", cookie: "sid" },
      ownerSubjectHash,
    }), { mode: 0o600 });

    const prevV3 = process.env.CLAIM_V3_CONFIG;
    const prevStage = process.env.CLAIM_V4_LIVE_STAGE_CONFIG;
    const prevHost = process.env.HOST;
    process.env.CLAIM_V3_CONFIG = v3CfgPath;
    process.env.CLAIM_V4_LIVE_STAGE_CONFIG = stageCfgPath;
    process.env.HOST = "127.0.0.1";
    process.env.DB_PATH = ":memory:";

    try {
      vi.resetModules();
      const storeMod = await import("../src/store");
      storeMod.initStore();
      const groupStoreActual = await import("../src/group/store");
      groupStoreActual.initGroupStore();

      vi.doMock("../src/group/v3-manager", () => ({
        managerQuality: async () => {
          await Promise.resolve();
          throw new Error("MANAGER_ASYNC_SECRET");
        },
        authenticateManagerRequest: async () => null,
      }));
      vi.doMock("../src/group/v5-observation-route", () => ({
        observationQuality: async () => {
          await Promise.resolve();
          throw new Error("OBS_ASYNC_SECRET");
        },
        mirrorMediaRoute: async () => {
          await Promise.resolve();
          throw new Error("MIRROR_MEDIA_SECRET");
        },
      }));
      vi.doMock("../src/group/v3-script-route", () => ({
        scriptQuality: async () => {
          await Promise.resolve();
          throw new Error("SCRIPT_ASYNC_SECRET");
        },
        advisorScriptDesk: () => undefined,
      }));
      // 保留真实 mountLiveStage（不再 mock v4-live-stage），直测生产路由异步转发
      vi.doUnmock("../src/group/v4-live-stage");

      const { mountV3Access } = await import("../src/group/v3-access");
      const { mountLiveStage } = await import("../src/group/v4-live-stage");
      const { createPlanRouter } = await import("../src/plan");

      const app = express();
      app.use(createRequestIdMiddleware(["/demos/chat"]));

      let armStageThrow = false;
      let stageInjected = 0;
      let identifyBridgeInjected = 0;
      let bridgeMemberInjected = 0;
      type LifecycleEntry = { event: "finish" | "close"; listener: (...args: unknown[]) => void };
      const spyLifecycle = (target: EventEmitter) => {
        const registered: LifecycleEntry[] = [], removed: LifecycleEntry[] = [];
        const origOnce = target.once.bind(target), origOff = target.off.bind(target);
        target.once = ((event: string | symbol, listener: (...args: unknown[]) => void) => {
          if (event === "finish" || event === "close") registered.push({ event, listener });
          return origOnce(event, listener);
        }) as typeof target.once;
        target.off = ((event: string | symbol, listener: (...args: unknown[]) => void) => {
          if (event === "finish" || event === "close") removed.push({ event, listener });
          return origOff(event, listener);
        }) as typeof target.off;
        return { registered, removed };
      };
      const sharedListener = (registered: LifecycleEntry[]) => {
        const finishSet = new Set(registered.filter((x) => x.event === "finish").map((x) => x.listener));
        const shared = [...finishSet].filter((fn) => registered.some((x) => x.event === "close" && x.listener === fn));
        expect(shared).toHaveLength(1);
        return shared[0]!;
      };
      let bridgeProbeCalls = 0;
      let bridgeTrace: (ReturnType<typeof spyLifecycle> & { res: express.Response; finished: Promise<void> }) | null = null;

      // 在真实 mountLiveStage await authenticateLiveStage 通过后的一次性开关点注入异常
      // 备注：authenticateLiveStage 在内部调用 resolveProjectIdentity 后立即调用 isDedicatedSeat，
      //       而 mountLiveStage 在 await 返回后紧接着读取 req.path / req.originalUrl
      app.use((req, _res, next) => {
        if (req.path === "/real-stage/api/v4/live-stage/sessions") {
          let origUrl = req.originalUrl;
          Object.defineProperty(req, "originalUrl", {
            get() {
              if (armStageThrow) {
                armStageThrow = false;
                stageInjected += 1;
                throw new Error("STAGE_ASYNC_SECRET");
              }
              return origUrl;
            },
            set(value: string) {
              origUrl = value;
            },
            configurable: true,
          });
        }
        next();
      });

      const realStageRouter = express.Router();
      mountLiveStage(realStageRouter, () => "b-async", () => {
        armStageThrow = true;
        return false;
      });
      app.use("/real-stage", realStageRouter);

      // 令牌桥接定点注入中间件：不截断 db.prepare，让 authenticateToken + isV3Room 真实通过
      app.use((req, res, next) => {
        if (req.headers["x-spy-bridge-listeners"] === "1") {
          const trace = spyLifecycle(res);
          const finished = new Promise<void>((resolve) => { res.on("finish", () => setImmediate(resolve)); });
          bridgeTrace = { ...trace, res, finished };
        }
        if (req.headers["x-inject-identify-bridge"] === "1") {
          let fired = false;
          const origStatus = res.status.bind(res);
          res.status = ((code: number) => {
            if (!fired && code === 503) {
              fired = true;
              identifyBridgeInjected += 1;
              throw new Error("IDENTIFY_BRIDGE_ASYNC_SECRET");
            }
            return origStatus(code);
          }) as typeof res.status;
        }
        if (req.headers["x-inject-bridge-member"] === "1") {
          let fired = false;
          let storedV3: unknown;
          Object.defineProperty(res.locals, "v3", {
            get() {
              if (!fired) {
                fired = true;
                bridgeMemberInjected += 1;
                throw new Error("BRIDGE_MEMBER_SECRET");
              }
              return storedV3;
            },
            set(val) {
              storedV3 = val;
            },
            configurable: true,
          });
        }
        next();
      });

      const v3Router = express.Router();
      mountV3Access(v3Router, (req) => {
        const auth = req.header("authorization") ?? "";
        return auth.startsWith("Bearer ") ? auth.slice(7) : "";
      });
      const bridgeLayer = v3Router.stack.at(-1) as { route?: unknown; handle: express.RequestHandler } | undefined;
      expect(bridgeLayer?.route).toBeUndefined();
      expect(typeof bridgeLayer?.handle).toBe("function");
      const roomRow = storeMod.getDb().prepare("SELECT room_id FROM group_v3_rooms WHERE batch='b-async' LIMIT 1").get() as { room_id: string };
      const v3Token = groupStoreActual.issueRoleToken(roomRow.room_id, "customer", "合成客户").token;
      v3Router.get("/api/bridge-probe", (_req, res) => {
        bridgeProbeCalls += 1;
        res.json({ ok: true });
      });
      app.use("/demos/chat", v3Router);

      const planDb = new sqlite.DatabaseSync(":memory:");
      let planAuthInjected = 0;
      let planSubmitInjected = 0;
      let planIdentityReject = false;
      const planRouter = createPlanRouter({
        db: planDb,
        config: {
          tableUrl: "https://doc.weixin.qq.com/smartsheet/test",
          webhookUrl: "https://qyapi.weixin.qq.com/cgi-bin/wedoc/smartsheet/webhook?key=dummy",
          fieldIds: {
            get selectedName(): string {
              planSubmitInjected += 1;
              throw new Error("PLAN_SUBMIT_ASYNC_SECRET");
            },
          },
          nameOptions: ["自拟名字"],
          session: { socketPath, path: "/api/auth/me", cookie: "sid" },
        },
        identity: async () => {
          if (planIdentityReject) {
            throw new Error("auth down");
          }
          return "plan-user";
        },
      });
      app.use((req, res, next) => {
        if (req.headers["x-inject-plan-auth"] === "1") {
          let fired = false;
          const origStatus = res.status.bind(res);
          res.status = ((code: number) => {
            if (!fired && code === 503) {
              fired = true;
              planAuthInjected += 1;
              throw new Error("PLAN_AUTH_ASYNC_SECRET");
            }
            return origStatus(code);
          }) as typeof res.status;
        }
        next();
      });
      app.use("/plan", planRouter);

      const logs: string[] = [];
      app.use(createGlobalErrorHandler({ log: (line) => logs.push(line) }));
      const { origin } = await startApp(app);

      // qualityManager / mirrorMediaRoute / 真实 v4-live-stage 异步拒绝均返回脱敏 500
      for (const [url, secret, cookie] of [
        [`${origin}/demos/chat/api/v3/quality?view=manager`, "MANAGER_ASYNC_SECRET", "sid=ok"],
        [`${origin}/demos/chat/api/v3/quality?view=scope`, "OBS_ASYNC_SECRET", "sid=ok"],
        [`${origin}/demos/chat/api/v3/quality?view=script`, "SCRIPT_ASYNC_SECRET", "sid=ok"],
        [`${origin}/demos/chat/api/v3/mirror/media/MED-1?pack=02`, "MIRROR_MEDIA_SECRET", "sid=ok"],
        [`${origin}/real-stage/api/v4/live-stage/sessions`, "STAGE_ASYNC_SECRET", "sid=stage"],
      ] as const) {
        const res = await fetch(url, { headers: { cookie } });
        const body = await res.json();
        expect(res.status, `${url} -> ${JSON.stringify(body)}`).toBe(500);
        expect(JSON.stringify(body), url).not.toContain(secret);
      }
      expect(stageInjected).toBe(1);

      // 令牌桥接正常放行
      const bridgeRes = await fetch(`${origin}/demos/chat/api/bridge-probe`, {
        headers: { authorization: `Bearer ${v3Token}`, cookie: "sid=ok" },
      });
      expect(bridgeRes.status).toBe(200);

      // identify 直接响应 401 时桥接 Promise 经 finish 结算、监听完整摘除且下游未执行
      const probeCallsBefore401 = bridgeProbeCalls;
      bridgeTrace = null;
      const bridgeNoCookie = await fetch(`${origin}/demos/chat/api/bridge-probe`, {
        headers: { authorization: `Bearer ${v3Token}`, "x-spy-bridge-listeners": "1" },
      });
      expect(bridgeNoCookie.status).toBe(401);
      expect(bridgeTrace).not.toBeNull();
      const trace401 = bridgeTrace!;
      await trace401.finished;
      const bridgeFn401 = sharedListener(trace401.registered);
      expect(trace401.removed.some((x) => x.event === "finish" && x.listener === bridgeFn401)).toBe(true);
      expect(trace401.removed.some((x) => x.event === "close" && x.listener === bridgeFn401)).toBe(true);
      expect(trace401.res.listeners("finish")).not.toContain(bridgeFn401);
      expect(trace401.res.listeners("close")).not.toContain(bridgeFn401);
      expect(bridgeProbeCalls).toBe(probeCallsBefore401);

      // 令牌桥接连接提前 close + 重复 finish：仅结算一次、立即清理监听且无 unhandledRejection
      const unhandledRejections: unknown[] = [];
      const onUnhandledRejection = (reason: unknown) => { unhandledRejections.push(reason); };
      process.on("unhandledRejection", onUnhandledRejection);
      hangAuth = true;
      const authHung = new Promise<void>((resolve) => { notifyAuthHung = resolve; });
      try {
        const fakeRes = Object.assign(new EventEmitter(), { locals: {} as Record<string, unknown>, status: vi.fn(), json: vi.fn() });
        fakeRes.status.mockReturnValue(fakeRes);
        fakeRes.json.mockReturnValue(fakeRes);
        const traceB = spyLifecycle(fakeRes);
        const identifyCallbackReached = new Promise<void>((resolve) => {
          let storedV3: unknown;
          Object.defineProperty(fakeRes.locals, "v3", {
            configurable: true,
            get: () => storedV3,
            set: (value: unknown) => { storedV3 = value; setImmediate(resolve); },
          });
        });
        const fakeReq = {
          headers: { authorization: `Bearer ${v3Token}`, cookie: "sid=hang" },
          header: (name: string) => name.toLowerCase() === "authorization" ? `Bearer ${v3Token}` : undefined,
        } as unknown as express.Request;
        const fakeNext = vi.fn();

        bridgeLayer!.handle(fakeReq, fakeRes as unknown as express.Response, fakeNext);
        const bridgeFnB = sharedListener(traceB.registered);
        expect(fakeRes.listenerCount("finish")).toBe(1);
        expect(fakeRes.listenerCount("close")).toBe(1);

        fakeRes.emit("close");
        expect(traceB.removed.filter((x) => x.event === "finish" && x.listener === bridgeFnB)).toHaveLength(1);
        expect(traceB.removed.filter((x) => x.event === "close" && x.listener === bridgeFnB)).toHaveLength(1);
        expect(fakeRes.listenerCount("finish")).toBe(0);
        expect(fakeRes.listenerCount("close")).toBe(0);

        // 补发 finish 及放行挂起鉴权后均不得二次清理或调用 next/status
        fakeRes.emit("finish");
        expect(traceB.removed).toHaveLength(2);
        await authHung;
        hangAuth = false;
        while (pendingAuthResponses.length > 0) {
          const authRes = pendingAuthResponses.pop()!;
          authRes.writeHead(200, { "content-type": "application/json" });
          authRes.end(JSON.stringify({ success: true, data: { tokenType: "session", mustChangePassword: false, username: "u01", id: "sub-01" } }));
        }
        await identifyCallbackReached;
        expect(traceB.removed).toHaveLength(2);
        expect(fakeNext).not.toHaveBeenCalled();
        expect(fakeRes.status).not.toHaveBeenCalled();
        expect(unhandledRejections).toEqual([]);
      } finally {
        hangAuth = false;
        notifyAuthHung = null;
        while (pendingAuthResponses.length > 0) {
          const authRes = pendingAuthResponses.pop()!;
          authRes.writeHead(503, { "content-type": "application/json" });
          authRes.end(JSON.stringify({ error: "auth closed" }));
        }
        process.off("unhandledRejection", onUnhandledRejection);
      }

      // 令牌桥接路径 1：identify 异步 catch 中抛错经 asyncHandler + 桥接 err 回调达全局 500
      authStatus = 500;
      const bridgeIdentifyErr = await fetch(`${origin}/demos/chat/api/bridge-probe`, {
        headers: {
          authorization: `Bearer ${v3Token}`,
          cookie: "sid=ok",
          "x-inject-identify-bridge": "1",
        },
      });
      expect(identifyBridgeInjected).toBe(1);
      expect(bridgeIdentifyErr.status).toBe(500);
      expect(JSON.stringify(await bridgeIdentifyErr.json())).not.toContain("IDENTIFY_BRIDGE_ASYNC_SECRET");
      authStatus = 200;

      // 令牌桥接路径 2：identify 成功后的桥接成员校验抛错达全局 500
      const bridgeMemberErr = await fetch(`${origin}/demos/chat/api/bridge-probe`, {
        headers: {
          authorization: `Bearer ${v3Token}`,
          cookie: "sid=ok",
          "x-inject-bridge-member": "1",
        },
      });
      expect(bridgeMemberInjected).toBeGreaterThanOrEqual(1);
      expect(bridgeMemberErr.status).toBe(500);
      expect(JSON.stringify(await bridgeMemberErr.json())).not.toContain("BRIDGE_MEMBER_SECRET");

      // plan.ts L67 (router.use) 异步鉴权失败进入 catch 后抛错经 asyncHandler 达全局 500
      planIdentityReject = true;
      const planAuthErr = await fetch(`${origin}/plan/api/contract`, {
        headers: { cookie: "sid=ok", "x-inject-plan-auth": "1" },
      });
      expect(planAuthInjected).toBe(1);
      expect(planAuthErr.status).toBe(500);
      expect(JSON.stringify(await planAuthErr.json())).not.toContain("PLAN_AUTH_ASYNC_SECRET");
      planIdentityReject = false;

      // plan.ts L88 (POST /api/submit) 非法 JSON 走 400
      const planBadJson = await fetch(`${origin}/plan/api/submit`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "sid=ok" },
        body: "{bad",
      });
      expect(planBadJson.status).toBe(400);

      // plan.ts L88 (POST /api/submit) 合法输入进入异步处理器并在 config.fieldIds 读取点抛错
      const { fields: planFields } = await import("../src/plan").then(() => ({
        fields: [
          { key: "selectedName", value: "自拟名字" },
        ],
      }));
      const contractRes = await fetch(`${origin}/plan/api/contract`, {
        headers: { cookie: "sid=ok" },
      });
      expect(contractRes.status).toBe(200);
      const contract = await contractRes.json() as { fields: Array<{ key: string; type: string; required?: boolean; requiredWhen?: unknown; options?: string[] }> };
      const validBody: Record<string, string> = { requestId: crypto.randomUUID() };
      for (const f of contract.fields) {
        if (f.type === "single_select") validBody[f.key] = f.options?.[0] ?? "自拟名字";
        else if (f.required || f.requiredWhen) validBody[f.key] = "合成必填测试内容";
      }
      void planFields;
      const planSubmitErr = await fetch(`${origin}/plan/api/submit`, {
        method: "POST",
        headers: { "content-type": "application/json", cookie: "sid=ok" },
        body: JSON.stringify(validBody),
      });
      expect(planSubmitInjected).toBe(1);
      expect(planSubmitErr.status).toBe(500);
      expect(JSON.stringify(await planSubmitErr.json())).not.toContain("PLAN_SUBMIT_ASYNC_SECRET");

      const allLogs = logs.join("\n");
      expect(allLogs).not.toContain("MANAGER_ASYNC_SECRET");
      expect(allLogs).not.toContain("STAGE_ASYNC_SECRET");
      expect(allLogs).not.toContain("IDENTIFY_BRIDGE_ASYNC_SECRET");
      expect(allLogs).not.toContain("BRIDGE_MEMBER_SECRET");
      expect(allLogs).not.toContain("PLAN_AUTH_ASYNC_SECRET");
      expect(allLogs).not.toContain("PLAN_SUBMIT_ASYNC_SECRET");
      planDb.close();
    } finally {
      if (prevV3 === undefined) delete process.env.CLAIM_V3_CONFIG;
      else process.env.CLAIM_V3_CONFIG = prevV3;
      if (prevStage === undefined) delete process.env.CLAIM_V4_LIVE_STAGE_CONFIG;
      else process.env.CLAIM_V4_LIVE_STAGE_CONFIG = prevStage;
      if (prevHost === undefined) delete process.env.HOST;
      else process.env.HOST = prevHost;
    }
  });
});
