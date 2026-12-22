// 全部测试数据均为合成演练数据，不含真实客户、保单、车辆或机构信息。
import crypto, { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));

const dir = mkdtempSync(join(tmpdir(), "claimagent-cap-zero-noise-"));
const socketPath = process.platform === "win32"
  ? `\\\\.\\pipe\\claimagent-cap-${process.pid}-${crypto.randomUUID()}`
  : join(dir, "platform.sock");
const seatsPath = join(dir, "seats.json");
const managerPath = join(dir, "manager.json");
const liveStagePath = join(dir, "live-stage.json");

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

type IdentityBehavior = {
  seatEndpoint404ForNonSeat?: boolean;
  seatEndpointAlways404?: boolean;
  meEndpointDown?: boolean;
  upstreamDown?: boolean;
};
const behavior: IdentityBehavior = {};

const seatAccounts = new Set(["c02", "a02", "c11", "a11"]);
const validUsers = new Set(["c02", "a02", "c11", "a11", "superadmin", "pure-mgr", "outsider"]);

let platformServer: http.Server;
let appStore: typeof import("../src/store");
let groupStore: typeof import("../src/group/store");
let demoHttp: typeof import("../src/adapters/demo/http");

beforeAll(async () => {
  vi.stubEnv("DB_PATH", ":memory:");
  vi.stubEnv("HOST", "127.0.0.1");

  platformServer = http.createServer((req, res) => {
    if (behavior.upstreamDown) {
      res.writeHead(500).end();
      return;
    }
    if (req.url === "/api/auth/me" && behavior.meEndpointDown) {
      res.writeHead(500).end();
      return;
    }
    if (req.url === "/api/auth/claim-demo/identity" && behavior.seatEndpointAlways404) {
      res.writeHead(404).end();
      return;
    }
    const cookie = String(req.headers.cookie ?? "");
    const match = /^demo_session=([a-z0-9-]+)$/.exec(cookie);
    const user = match?.[1];
    if (!user || !validUsers.has(user)) {
      res.writeHead(401).end();
      return;
    }
    if (req.url === "/api/auth/claim-demo/identity" && behavior.seatEndpoint404ForNonSeat && !seatAccounts.has(user)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      success: true,
      data: {
        id: user,
        username: user,
        tokenType: "session",
        mustChangePassword: false,
        organization: "syn-org",
        branchScope: { defaultBranch: "syn-branch" },
      },
    }));
  });
  platformServer.listen(socketPath);
  await once(platformServer, "listening");

  appStore = await import("../src/store");
  appStore.initStore();
  groupStore = await import("../src/group/store");
  groupStore.initGroupStore();
  demoHttp = await import("../src/adapters/demo/http");
});

afterAll(async () => {
  behavior.upstreamDown = false;
  behavior.meEndpointDown = false;
  behavior.seatEndpointAlways404 = false;
  behavior.seatEndpoint404ForNonSeat = false;
  appStore.getDb().close();
  platformServer.close();
  await once(platformServer, "close");
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

async function withMountedInstance(
  opts: {
    batch: string;
    singleCasePack?: "02" | "11";
    withManager?: boolean;
    withMirror?: boolean;
    withLiveStage?: boolean;
    seatIdentityPath?: string;
    base?: string;
    chatBase?: string;
  },
  run: (ctx: {
    origin: string;
    base: string;
    chatBase: string;
    request: (
      path: string,
      options?: { user?: string; mode?: "regular" | "experience"; method?: string; accept?: string },
    ) => Promise<{ status: number; body: any; rawText: string; headers: Headers }>;
  }) => Promise<void>,
) {
  const base = opts.base ?? "/demos/claimagent";
  const chatBase = opts.chatBase ?? "/demos/chat";
  const seatPath = opts.seatIdentityPath ?? "/api/auth/me";
  const seats = opts.singleCasePack
    ? [{ packId: opts.singleCasePack, customer: `c${opts.singleCasePack}`, adjuster: `a${opts.singleCasePack}` }]
    : [{ packId: "02", customer: "c02", adjuster: "a02" }];

  writeFileSync(seatsPath, JSON.stringify({
    batch: opts.batch,
    ...(opts.singleCasePack ? { singleCaseRehearsal: true, stopAfterIntakeConfirmation: false } : {}),
    seats,
    session: { socketPath, path: seatPath, cookie: "demo_session" },
  }), { mode: 0o600 });
  vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);

  if (opts.withManager) {
    writeFileSync(managerPath, JSON.stringify({
      batch: opts.batch,
      managerHashes: [sha256("superadmin"), sha256("pure-mgr")],
      session: { socketPath, path: "/api/auth/me", cookie: "demo_session" },
      ...(opts.withMirror ? { mirrorAccess: { observerHashes: [sha256("superadmin")], packs: ["02"] } } : {}),
    }), { mode: 0o600 });
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", managerPath);
  } else {
    vi.stubEnv("CLAIM_V3_MANAGER_CONFIG", "");
  }

  if (opts.withLiveStage) {
    writeFileSync(liveStagePath, JSON.stringify({
      session: { socketPath, path: "/api/auth/me", cookie: "demo_session" },
      ownerSubjectHash: sha256(JSON.stringify("superadmin")),
    }), { mode: 0o600 });
    vi.stubEnv("CLAIM_V4_LIVE_STAGE_CONFIG", liveStagePath);
  } else {
    vi.stubEnv("CLAIM_V4_LIVE_STAGE_CONFIG", "");
  }

  const app = express();
  const server = http.createServer(app);
  const router = express.Router();
  router.use(express.json({ limit: "1mb" }));
  const runtime = demoHttp.mountDemoHttp(app, server, router, base, chatBase, {
    planEnabled: false,
    portalEnabled: () => false,
  });
  router.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      service: "claimagent",
      env: runtime.env,
      base,
      planEnabled: false,
      portalEnabled: false,
      ...demoHttp.readInstanceHealthCapabilities(),
      now: new Date(runtime.clock.wallNow()).toISOString(),
    });
  });
  app.use(base, router);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const origin = `http://127.0.0.1:${port}`;

  const request = async (
    relPath: string,
    options: { user?: string; mode?: "regular" | "experience"; method?: string; accept?: string } = {},
  ) => {
    const headers: Record<string, string> = {};
    if (options.user) headers.cookie = `demo_session=${options.user}`;
    if (options.mode) headers["x-claim-platform-mode"] = options.mode;
    if (options.accept) headers.accept = options.accept;
    const response = await fetch(`${origin}${relPath}`, {
      method: options.method ?? "GET",
      headers,
      redirect: "manual",
    });
    const rawText = await response.text();
    let body: any = null;
    try {
      body = JSON.parse(rawText);
    } catch {
      body = null;
    }
    return { status: response.status, body, rawText, headers: response.headers };
  };

  try {
    await run({ origin, base, chatBase, request });
  } finally {
    server.close();
    await once(server, "close");
  }
}

describe("全角色零噪化：/api/health 扩展、quality?view=capabilities 只读聚合与 403/503 回归保护", () => {
  it("readInstanceHealthCapabilities 按磁盘实际文件返回 seriesMediaAvailable / v4AudioAvailable", () => {
    const mediaDir = mkdtempSync(join(dir, "media-check-"));
    mkdirSync(join(mediaDir, "web", "chat"), { recursive: true });
    try {
      const empty = demoHttp.readInstanceHealthCapabilities(mediaDir);
      expect(empty.seriesMediaAvailable).toBe(false);
      expect(empty.v4AudioAvailable).toBe(false);

      // 仅有 html 无 mp4 仍应为 false
      writeFileSync(join(mediaDir, "web", "chat", "series.local.html"), "<!doctype html>");
      expect(demoHttp.readInstanceHealthCapabilities(mediaDir).seriesMediaAvailable).toBe(false);

      // html 与 mp4 同时存在时 seriesMediaAvailable 为 true
      writeFileSync(join(mediaDir, "web", "chat", "story.local.mp4"), "synthetic-mp4");
      writeFileSync(join(mediaDir, "web", "chat", "v4-show-original.local.mp3"), "synthetic-mp3");
      const ready = demoHttp.readInstanceHealthCapabilities(mediaDir);
      expect(ready.seriesMediaAvailable).toBe(true);
      expect(ready.v4AudioAvailable).toBe(true);
    } finally {
      rmSync(mediaDir, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  it("8790 十组模式：/api/health 暴露实例能力，view=capabilities 全角色 200 且零 DB 写，既有 403/503 硬鉴权不倒退", async () => {
    behavior.seatEndpoint404ForNonSeat = true;
    behavior.upstreamDown = false;
    const batch = `syn-cap-8790-${crypto.randomUUID().slice(0, 8)}`;

    await withMountedInstance(
      {
        batch,
        withManager: true,
        withMirror: true,
        withLiveStage: true,
        seatIdentityPath: "/api/auth/claim-demo/identity",
      },
      async ({ base, chatBase, request }) => {
        for (const healthPath of [`${base}/api/health`, `${chatBase}/api/health`, `${base}/chat/api/health`]) {
          const res = await request(healthPath);
          expect(res.status).toBe(200);
          expect(res.body).toMatchObject({
            ok: true,
            service: "claimagent",
            planEnabled: false,
            portalEnabled: false,
            singleCaseRehearsal: false,
            singleCasePackId: null,
            managerEnabled: true,
            mirrorEnabled: true,
            liveStageEnabled: true,
          });
          expect(typeof res.body.seriesMediaAvailable).toBe("boolean");
          expect(typeof res.body.v4AudioAvailable).toBe("boolean");
        }

        const capUrl = `${chatBase}/api/v3/quality?view=capabilities`;

        // 1. 未登录返回 401，非法参数返回 400，非 GET 返回 405
        expect((await request(capUrl, { mode: "regular" })).status).toBe(401);
        expect((await request(`${capUrl}&extra=1`, { user: "superadmin", mode: "regular" })).status).toBe(400);
        expect((await request(`${capUrl}&view=capabilities`, { user: "superadmin", mode: "regular" })).status).toBe(400);
        const postCap = await request(capUrl, { user: "superadmin", mode: "regular", method: "POST" });
        expect(postCap.status).toBe(405);
        expect(postCap.headers.get("allow")).toBe("GET");

        const db = appStore.getDb();
        const changesBefore = Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);

        // 2. 超管（同时具 manager + observer + liveStage，且 /api/auth/claim-demo/identity 返回 404）-> HTTP 200
        const adminCap = await request(capUrl, { user: "superadmin", mode: "regular" });
        expect(adminCap.status).toBe(200);
        expect(adminCap.body).toEqual({
          ok: true,
          authenticated: true,
          capabilities: {
            manager: true,
            observer: true,
            liveStage: true,
            seat: false,
            singleCaseRehearsal: false,
            singleCasePackId: null,
          },
        });
        expect(adminCap.rawText).not.toContain("superadmin");
        expect(adminCap.rawText).not.toContain(batch);

        // 3. 纯经理（仅 manager=true）-> HTTP 200
        const mgrCap = await request(capUrl, { user: "pure-mgr", mode: "regular" });
        expect(mgrCap.status).toBe(200);
        expect(mgrCap.body).toEqual({
          ok: true,
          authenticated: true,
          capabilities: {
            manager: true,
            observer: false,
            liveStage: false,
            seat: false,
            singleCaseRehearsal: false,
            singleCasePackId: null,
          },
        });

        // 4. 办理席（客户 c02 与顾问 a02）-> HTTP 200，仅 seat=true
        for (const seatUser of ["c02", "a02"]) {
          const seatCap = await request(capUrl, { user: seatUser, mode: "regular" });
          expect(seatCap.status).toBe(200);
          expect(seatCap.body).toEqual({
            ok: true,
            authenticated: true,
            capabilities: {
              manager: false,
              observer: false,
              liveStage: false,
              seat: true,
              singleCaseRehearsal: false,
              singleCasePackId: null,
            },
          });
        }

        // 5. 已认证但无任何席位/管理权限的普通平台账号 -> 恒返 HTTP 200（全 false）
        const outsiderCap = await request(capUrl, { user: "outsider", mode: "regular" });
        expect(outsiderCap.status).toBe(200);
        expect(outsiderCap.body).toEqual({
          ok: true,
          authenticated: true,
          capabilities: {
            manager: false,
            observer: false,
            liveStage: false,
            seat: false,
            singleCaseRehearsal: false,
            singleCasePackId: null,
          },
        });

        // 6. 零 DB 写副作用
        const changesAfter = Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);
        expect(changesAfter).toBe(changesBefore);

        // 7. 既有 403 硬鉴权与 mirror-access-contract 100% 保持原样
        expect((await request(`${chatBase}/api/v3/rooms`, { user: "superadmin", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/api/v3/rooms`, { user: "outsider", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/api/v3/quality?view=manager`, { user: "c02", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/api/v3/quality?view=scope`, { user: "pure-mgr", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/api/v4/live-stage/sessions`, { user: "c02", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/v5-show.html`, { user: "c02", mode: "regular" })).status).toBe(403);
        const stageJson403 = await request(`${chatBase}/v4-live-stage.html`, { user: "c02", mode: "regular", accept: "application/json" });
        expect(stageJson403.status).toBe(403);
        expect(stageJson403.headers.get("content-type")).toContain("application/json");
        expect(stageJson403.body).toEqual({ error: "当前会话无法查看项目演练镜像" });

        // 浏览器直访 v4-live-stage.html（Accept: text/html）遇 403 返回中文友好提示页且零内联样式/脚本
        const stageHtml403 = await request(`${chatBase}/v4-live-stage.html`, {
          user: "c02",
          mode: "regular",
          accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        });
        expect(stageHtml403.status).toBe(403);
        expect(stageHtml403.headers.get("content-type")).toContain("text/html");
        expect(stageHtml403.rawText).toContain("当前账号暂不可查看三端投屏镜像");
        expect(stageHtml403.rawText).toContain('href="./"');
        expect(stageHtml403.rawText).toContain('href="v3.html"');
        expect(stageHtml403.rawText).not.toContain("<style");
        expect(stageHtml403.rawText).not.toContain("<script");

        // 匿名访问仍恒返 401 JSON（与 mirror-access-contract.json 摘要一致）
        expect((await request(`${chatBase}/v5-show.html`)).status).toBe(401);
        const stageAnonHtml = await request(`${chatBase}/v4-live-stage.html`, { accept: "text/html,*/*;q=0.8" });
        expect(stageAnonHtml.status).toBe(401);
        expect(stageAnonHtml.headers.get("content-type")).toContain("application/json");
      },
    );
    behavior.seatEndpoint404ForNonSeat = false;
  });

  it.each(["02", "11"] as const)("8791/8792 单案模式（pack=%s，无 CLAIM_V3_MANAGER_CONFIG）：全角色 200 能力聚合且既有 manager/scope/v5-show 维持 403", async (packId) => {
    const batch = `syn-cap-single-${packId}-${crypto.randomUUID().slice(0, 8)}`;
    const slug = packId === "11" ? "v4-injury" : "v4-single";

    await withMountedInstance(
      {
        batch,
        singleCasePack: packId,
        withManager: false,
        withMirror: false,
        withLiveStage: true,
        base: `/demos/claimagent-${slug}`,
        chatBase: `/demos/chat-${slug}`,
      },
      async ({ base, chatBase, request }) => {
        const health = await request(`${chatBase}/api/health`);
        expect(health.status).toBe(200);
        expect(health.body).toMatchObject({
          ok: true,
          singleCaseRehearsal: true,
          singleCasePackId: packId,
          managerEnabled: false,
          mirrorEnabled: false,
          liveStageEnabled: true,
        });

        const baseHealth = await request(`${base}/api/health`);
        expect(baseHealth.status).toBe(200);
        expect(baseHealth.body).toMatchObject({
          singleCaseRehearsal: true,
          singleCasePackId: packId,
          managerEnabled: false,
          mirrorEnabled: false,
          liveStageEnabled: true,
        });

        const capUrl = `${chatBase}/api/v3/quality?view=capabilities`;
        const db = appStore.getDb();
        const changesBefore = Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);

        // 未登录返 401
        expect((await request(capUrl, { mode: "regular" })).status).toBe(401);

        // 超管返 200，liveStage=true，manager/observer/seat 均 false
        const adminCap = await request(capUrl, { user: "superadmin", mode: "regular" });
        expect(adminCap.status).toBe(200);
        expect(adminCap.body).toEqual({
          ok: true,
          authenticated: true,
          capabilities: {
            manager: false,
            observer: false,
            liveStage: true,
            seat: false,
            singleCaseRehearsal: true,
            singleCasePackId: packId,
          },
        });

        // 本场客户与顾问返 200，仅 seat=true
        for (const seatUser of [`c${packId}`, `a${packId}`]) {
          const seatCap = await request(capUrl, { user: seatUser, mode: "regular" });
          expect(seatCap.status).toBe(200);
          expect(seatCap.body).toEqual({
            ok: true,
            authenticated: true,
            capabilities: {
              manager: false,
              observer: false,
              liveStage: false,
              seat: true,
              singleCaseRehearsal: true,
              singleCasePackId: packId,
            },
          });
        }

        // 其他已登录用户返 200，全 false
        const outsiderCap = await request(capUrl, { user: "outsider", mode: "regular" });
        expect(outsiderCap.status).toBe(200);
        expect(outsiderCap.body).toEqual({
          ok: true,
          authenticated: true,
          capabilities: {
            manager: false,
            observer: false,
            liveStage: false,
            seat: false,
            singleCaseRehearsal: true,
            singleCasePackId: packId,
          },
        });

        // 零 DB 写
        const changesAfter = Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);
        expect(changesAfter).toBe(changesBefore);

        // 单案服遵循 ADR 0035：view=manager / view=scope / v5-show.html 与超管 rooms 仍维持 403
        expect((await request(`${chatBase}/api/v3/quality?view=manager`, { user: "superadmin", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/api/v3/quality?view=scope`, { user: "superadmin", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/api/v3/rooms`, { user: "superadmin", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/v5-show.html`, { user: "superadmin", mode: "regular" })).status).toBe(403);
        expect((await request(`${chatBase}/v5-show.html`)).status).toBe(403);
      },
    );
  });

  it("8790 体验态（X-Claim-Platform-Mode: experience）：非席位有效平台登录返 200 全 false，席位返 200 seat=true，匿名/无效仍 401，上游故障仍 503，受控资源仍 403", async () => {
    behavior.seatEndpoint404ForNonSeat = true;
    behavior.seatEndpointAlways404 = false;
    behavior.meEndpointDown = false;
    behavior.upstreamDown = false;
    const batch = `syn-cap-exp-${crypto.randomUUID().slice(0, 8)}`;

    try {
      await withMountedInstance(
        {
          batch,
          withManager: true,
          withMirror: true,
          withLiveStage: true,
          seatIdentityPath: "/api/auth/claim-demo/identity",
        },
        async ({ chatBase, request }) => {
          const capUrl = `${chatBase}/api/v3/quality?view=capabilities`;
          const db = appStore.getDb();
          const changesBefore = Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);

          // 1. 体验态下非席位但有有效平台会话的普通用户 / 管理账号 -> 200（体验态拒绝管理/大屏，全部能力为 false）
          for (const nonSeatUser of ["outsider", "superadmin", "pure-mgr"]) {
            const cap = await request(capUrl, { user: nonSeatUser, mode: "experience" });
            expect(cap.status).toBe(200);
            expect(cap.body).toEqual({
              ok: true,
              authenticated: true,
              capabilities: {
                manager: false,
                observer: false,
                liveStage: false,
                seat: false,
                singleCaseRehearsal: false,
                singleCasePackId: null,
              },
            });
            expect(cap.rawText).not.toContain(nonSeatUser);
            expect(cap.rawText).not.toContain(batch);
          }

          // 2. 体验态下演练席位账号（c02 / a02）语义不变 -> 200 且 seat=true
          for (const seatUser of ["c02", "a02"]) {
            const seatCap = await request(capUrl, { user: seatUser, mode: "experience" });
            expect(seatCap.status).toBe(200);
            expect(seatCap.body).toEqual({
              ok: true,
              authenticated: true,
              capabilities: {
                manager: false,
                observer: false,
                liveStage: false,
                seat: true,
                singleCaseRehearsal: false,
                singleCasePackId: null,
              },
            });
          }

          // 3. 常规态（regular）下管理/观察/投屏回归语义完全不变
          const regularAdmin = await request(capUrl, { user: "superadmin", mode: "regular" });
          expect(regularAdmin.status).toBe(200);
          expect(regularAdmin.body.capabilities).toMatchObject({
            manager: true,
            observer: true,
            liveStage: true,
            seat: false,
          });

          // 4. 匿名会话、无效会话在体验态下仍严格返回 401（即使席位端点先返回 404 也不得误判为 200）
          expect((await request(capUrl, { mode: "experience" })).status).toBe(401);
          expect((await request(capUrl, { user: "invalid-account", mode: "experience" })).status).toBe(401);
          behavior.seatEndpointAlways404 = true;
          try {
            expect((await request(capUrl, { mode: "experience" })).status).toBe(401);
            expect((await request(capUrl, { user: "invalid-account", mode: "experience" })).status).toBe(401);
            expect((await request(capUrl, { user: "outsider", mode: "experience" })).status).toBe(200);
          } finally {
            behavior.seatEndpointAlways404 = false;
          }

          // 5. 体验态下兜底平台身份上游异常仍严格返回 503
          behavior.meEndpointDown = true;
          try {
            const downRes = await request(capUrl, { user: "outsider", mode: "experience" });
            expect(downRes.status).toBe(503);
          } finally {
            behavior.meEndpointDown = false;
          }

          // 6. 零数据库写副作用且既有 403 硬鉴权在体验态下绝不放宽
          const changesAfter = Number((db.prepare("SELECT total_changes() AS n").get() as { n: number }).n);
          expect(changesAfter).toBe(changesBefore);
          expect((await request(`${chatBase}/api/v3/quality?view=manager`, { user: "superadmin", mode: "experience" })).status).toBe(403);
          expect((await request(`${chatBase}/api/v3/quality?view=scope`, { user: "superadmin", mode: "experience" })).status).toBe(403);
          expect((await request(`${chatBase}/api/v4/live-stage/sessions`, { user: "superadmin", mode: "experience" })).status).toBe(403);
          expect((await request(`${chatBase}/api/v3/rooms`, { user: "outsider", mode: "experience" })).status).toBe(403);
        },
      );

      // 7. 无 manager/liveStage 配置文件时，仅凭 seats.json (/api/auth/claim-demo/identity) 亦可向同 socket /api/auth/me 只读兜底核验
      const bareBatch = `syn-cap-exp-bare-${crypto.randomUUID().slice(0, 8)}`;
      await withMountedInstance(
        {
          batch: bareBatch,
          withManager: false,
          withMirror: false,
          withLiveStage: false,
          seatIdentityPath: "/api/auth/claim-demo/identity",
        },
        async ({ chatBase, request }) => {
          const capUrl = `${chatBase}/api/v3/quality?view=capabilities`;
          const outsiderCap = await request(capUrl, { user: "outsider", mode: "experience" });
          expect(outsiderCap.status).toBe(200);
          expect(outsiderCap.body.authenticated).toBe(true);
          expect(outsiderCap.body.capabilities.seat).toBe(false);
          expect((await request(capUrl, { user: "invalid-account", mode: "experience" })).status).toBe(401);
        },
      );
    } finally {
      behavior.seatEndpoint404ForNonSeat = false;
      behavior.seatEndpointAlways404 = false;
      behavior.meEndpointDown = false;
      behavior.upstreamDown = false;
    }
  });

  it("平台会话上游故障时 view=capabilities 返回 503 且不误判为 200", async () => {
    const batch = `syn-cap-503-${crypto.randomUUID().slice(0, 8)}`;
    await withMountedInstance(
      { batch, withManager: true, withMirror: false, withLiveStage: true },
      async ({ chatBase, request }) => {
        behavior.upstreamDown = true;
        try {
          const res = await request(`${chatBase}/api/v3/quality?view=capabilities`, { user: "superadmin", mode: "regular" });
          expect(res.status).toBe(503);
        } finally {
          behavior.upstreamDown = false;
        }
      },
    );
  });

  it("deploy/mirror-access-contract.json 保持原样未放宽，v4-show.js 在 v4AudioAvailable=false 时跳过挂载 mp3", () => {
    const contract = JSON.parse(readFileSync("deploy/mirror-access-contract.json", "utf8"));
    expect(contract.schema).toBe(1);
    expect(contract.routes["chat/v5-show.html"].disabled.anonymousStatus).toBe(403);
    expect(contract.routes["chat/v5-show.html"].enabled.ordinarySeatStatus).toBe(403);
    expect(contract.routes["chat/v4-live-stage.html"].enabled.ordinarySeatStatus).toBe(403);

    const v4Show = readFileSync("web/chat/v4-show.js", "utf8");
    expect(v4Show).toContain("async function initCastAudio()");
    expect(v4Show).toContain("data?.v4AudioAvailable === false");
    expect(v4Show).toContain('fail("录制配音未安装，可静音或看字幕继续")');
    expect(v4Show).toContain("void initCastAudio();");
  });
});
