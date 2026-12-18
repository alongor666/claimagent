import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, expect, vi } from "vitest";
import { auditRoadshow, collectDeployment } from "../scripts/audit-roadshow-sync.mjs";

const oldVersion = "a".repeat(40);
const deployed = "b".repeat(40);
const datum = "2026-12-18T12:00:00.000Z";
const make = (id, check, expected, extra = {}) => ({
  id, check, expected, screen: "screen-one", path: "path-one", role: "staff", caseId: "sim-case-a",
  section: "live", kind: "runtime", assets: [{ id: "caption-one", track: "subtitle" }], refs: ["candidate-one"], ...extra,
});
const observation = (id, value, extras = {}) => ({
  id, value, status: "observed", role: "staff", caseId: "sim-case-a", refs: ["browser-run-one"], ...extras,
});

function evidence() {
  const air = { device: "air-demo", tool: "codex", session: "session-a", total: 100, cached: 70, observedAt: datum };
  return {
    schema: "claimagent-roadshow-sync-v1",
    materials: {
      synthetic: true, revision: oldVersion, targetRevision: oldVersion,
      media: [{ id: "audio-one", sha256: "a".repeat(64) }],
      rows: [
        make("controls", "control", ["open-chat", "choose-file"]),
        make("steps", "steps", ["start-case", "upload-photo"]),
        make("disabled", "entry", "v4-review", { feature: "v4-mirror" }),
        make("unknown-flag", "entry", "v4-review", { feature: "constructor" }),
        make("permission", "permission", true),
        make("timing", "timing", 6000),
        make("static", "copy", "demo-panorama", { kind: "illustration", section: "demo" }),
        make("gap", "receipt", true),
        make("scope", "receipt", true),
        make("exception", "copy", "stage-large", { exception: {
          actual: "stage-small", until: "2026-12-19T00:00:00Z", ref: "known-exception",
        } }),
        make("version", "release", oldVersion),
        make("audio", "media", "a".repeat(64), { assets: [{ id: "audio-one", track: "audio" }], section: "bonus" }),
        make("snapshot", "usage", ["t20261218000000", "t20261219000000", "air-demo", "imac-demo", 200, 110],
          { kind: "snapshot", section: "recap" }),
      ],
    },
    deployment: {
      synthetic: true, environment: "online-demo", status: "observed", revisionStart: deployed, revisionEnd: deployed,
      observedAt: datum, refs: ["release-proof"], features: { "v4-mirror": false },
      media: [{ id: "audio-one", sha256: "b".repeat(64), refs: ["audio-proof"] }],
      rows: [
        observation("controls", ["open-chat", "pick-file"]),
        observation("steps", ["start-case", "upload-photo"]),
        { id: "permission", role: "staff", caseId: "sim-case-a", status: "denied", refs: ["access-proof"] },
        observation("timing", 5400),
        observation("scope", true, { caseId: "sim-case-b" }),
        observation("exception", "stage-small"),
      ],
      usage: {
        start: "2026-12-18T00:00:00Z", end: "2026-12-19T00:00:00Z", devices: ["air-demo", "imac-demo"],
        sessions: [air, { ...air }, { ...air, device: "imac-demo", tool: "dsh", total: 100, cached: 40 }],
        refs: ["usage-export"],
      },
    },
  };
}

function report(input = evidence()) {
  const { report: result } = auditRoadshow(input);
  return { ...result, byId: Object.fromEntries(result.rows.map(row => [row.id, row])) };
}

describe("路演同步核验", () => {
  it("逐屏区分实际差异、批准差异、缺失和相符；更新候选带轨道及来源", () => {
    const { byId, version, usage, updates } = report();
    expect(version).toMatchObject({ status: "待更新", observation: deployed });
    for (const id of ["controls", "disabled", "version", "audio"]) expect(byId[id].status).toBe("待更新");
    for (const id of ["steps", "timing", "snapshot"]) expect(byId[id].status).toBe("一致");
    for (const id of ["static", "exception"]) expect(byId[id].status).toBe("已知演示差异");
    for (const id of ["gap", "permission", "scope", "unknown-flag"]) expect(byId[id].status).toBe("缺少证据");
    expect(usage).toMatchObject({ total: 200, cached: 110, distinctSessions: 2, missingDevices: [] });
    expect(updates).toContainEqual(expect.objectContaining({ id: "controls",
      assets: [{ id: "caption-one", track: "subtitle" }], evidence: ["browser-run-one"] }));
    expect(updates.some(row => row.id === "static")).toBe(false);
  });

  it("切版与无权只记缺证，批准差异到期后恢复正常比对", () => {
    const input = evidence();
    input.deployment.revisionEnd = oldVersion;
    expect(report(input).byId.steps.status).toBe("缺少证据");
    expect(report(input).byId.static.status).toBe("已知演示差异");
    input.deployment.revisionEnd = deployed;
    input.deployment.observedAt = "2026-12-19T00:00:00.001Z";
    expect(report(input).byId.exception.status).toBe("待更新");
    input.deployment = { status: "denied", synthetic: true, environment: "online-demo" };
    expect(report(input).byId.permission.reason).toMatch(/无访问权限/);
  });

  it("用量去重、缓存独立、设备漏计和冲突均可复算", () => {
    const input = evidence();
    input.deployment.usage.sessions.pop();
    expect(report(input).byId.snapshot.status).toBe("缺少证据");
    expect(report(input).usage.missingDevices).toEqual(["imac-demo"]);
    input.deployment.usage.sessions[1].cached++;
    expect(report(input).usage.problem).toBe("同设备、工具和会话记录冲突");
    input.deployment.usage.sessions[0].observedAt = "2026-02-30T00:00:00Z";
    expect(() => report(input)).toThrow("去标识用量快照");
  });

  it("拒绝原始口播、访问凭证字段、含地址和私人路径的证据引用", () => {
    const input = evidence();
    input.materials.rows[0].refs = ["https://artifact.invalid/private"];
    expect(() => auditRoadshow(input)).toThrow("逐屏材料");
    input.materials.rows[0].refs = ["candidate-one"];
    input.deployment.rows[0].cookie = "unknown";
    expect(() => auditRoadshow(input)).toThrow("部署版本、功能开关与逐路径回执");
  });

  it("CLI 留存包字节可复现，摘要被改则拒绝，错误不回显证据或路径", () => {
    const dir = mkdtempSync(join(tmpdir(), "roadshow-sync-"));
    try {
      const file = (name, content) => {
        const path = join(dir, name);
        writeFileSync(path, JSON.stringify(content));
        return path;
      };
      const input = evidence();
      const cli = ["scripts/audit-roadshow-sync.mjs"];
      const output = execFileSync(process.execPath, [...cli, "--materials", file("materials.json", input.materials),
        "--deployment", file("deployment.json", input.deployment)], { encoding: "utf8" });
      const saved = JSON.parse(output);
      expect(execFileSync(process.execPath, [...cli, "--replay", file("saved.json", saved)], { encoding: "utf8" })).toBe(output);
      saved.bundle.materials.rows[0].expected = "changed";
      const corrupt = spawnSync(process.execPath, [...cli, "--replay", file("corrupt.json", saved)], { encoding: "utf8" });
      expect(corrupt.status).toBe(1);
      expect(corrupt.stderr).not.toContain(dir);
      expect(corrupt.stdout).toBe("");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("只读摘要两次取证识别切版，不发送会话凭据，也不跟随登录重定向", async () => {
    const input = evidence();
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json(input.deployment))
      .mockResolvedValueOnce(Response.json({ ...input.deployment, revisionStart: oldVersion }));
    vi.stubGlobal("fetch", request);
    try {
      input.deployment = await collectDeployment("https://audit.invalid/demo-evidence");
      expect(input.deployment.revisionEnd).toBe(oldVersion);
      expect(report(input).byId.steps.status).toBe("缺少证据");
      expect(request).toHaveBeenCalledTimes(2);
      expect(request.mock.calls[0][1]).toMatchObject({ method: "GET", credentials: "omit", redirect: "error",
        headers: { accept: "application/json" } });
      request.mockResolvedValueOnce(new Response(null, { status: 403 }));
      expect(await collectDeployment("https://audit.invalid/demo-evidence")).toMatchObject({ status: "denied" });
      await expect(collectDeployment("https://audit.invalid/path?key=private")).rejects.toThrow("无凭据");
      expect(request).toHaveBeenCalledTimes(3);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("部署提交未变而功能开关变化时同样保留缺证", async () => {
    const initial = evidence().deployment;
    const second = { ...initial, features: { "v4-mirror": true } };
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(Response.json(initial)).mockResolvedValueOnce(Response.json(second)));
    try {
      const deployment = await collectDeployment("https://audit.invalid/demo-evidence");
      expect(deployment.revisionEnd).toBe(initial.revisionStart);
      expect(deployment.stateStable).toBe(false);
      expect(report({ ...evidence(), deployment }).byId.steps.status).toBe("缺少证据");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
