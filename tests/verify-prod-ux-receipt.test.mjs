import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { runCli, validateProdUxReceipt } from "../scripts/verify-prod-ux-receipt.mjs";

const VALID_SHA = "bc685e9a4233a29e9ef303a564d342e0dde1e884";

function makeValidReceipt(overrides = {}) {
  return {
    schemaVersion: 1,
    commitSha: VALID_SHA,
    env: "prod",
    engine: "codex-chrome-cdp",
    seatRole: "项目超管只读观察席（合成演示环境）",
    verifiedAt: "2026-12-21T02:00:00Z",
    userManualHandoff: false,
    tempTabClosed: true,
    noCredentialsRead: true,
    blockingIssues: [],
    routes: [
      {
        path: "/demos/claimagent/nav/",
        httpStatus: 200,
        consoleErrors: 0,
        cspErrors: 0,
        horizontalOverflow: false,
        controlsChecked: ["筛选 Tab 切换", "V4 单案 26 步实操入口核验"],
        verdict: "PASS",
      },
    ],
    ...overrides,
  };
}

const tempDirs = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop(), { recursive: true, force: true });
  }
});

function writeTempReceipt(name, content) {
  const dir = mkdtempSync(join(tmpdir(), "claimagent-ux-receipt-"));
  tempDirs.push(dir);
  const filePath = join(dir, name);
  writeFileSync(filePath, typeof content === "string" ? content : JSON.stringify(content, null, 2), "utf8");
  return filePath;
}

describe("verify-prod-ux-receipt", () => {
  it("accepts a complete sanitized receipt with valid browser engine", () => {
    const result = validateProdUxReceipt(makeValidReceipt());
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it("accepts every whitelisted authenticated browser engine", () => {
    for (const engine of [
      "skydive",
      "codex-chrome-cdp",
      "orca-computer",
      "gemini-helium",
      "playwright-authenticated",
    ]) {
      expect(validateProdUxReceipt(makeValidReceipt({ engine })).ok).toBe(true);
    }
  });

  it("rejects curl-only, manual-user, unverified, and static-check engines", () => {
    for (const engine of ["curl-only", "manual-user", "unverified", "static-check"]) {
      const result = validateProdUxReceipt(makeValidReceipt({ engine }));
      expect(result.ok).toBe(false);
      expect(result.errors.some((e) => e.includes("禁止"))).toBe(true);
    }
  });

  it("rejects manual handoff, unclosed tab, credential reads, and blocking issues", () => {
    const result = validateProdUxReceipt(
      makeValidReceipt({
        userManualHandoff: true,
        tempTabClosed: false,
        noCredentialsRead: false,
        blockingIssues: ["遗留阻断问题"],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining("userManualHandoff"),
        expect.stringContaining("tempTabClosed"),
        expect.stringContaining("noCredentialsRead"),
        expect.stringContaining("blockingIssues"),
      ]),
    );
  });

  it("rejects invalid route telemetry and empty controlsChecked", () => {
    const baseRoute = makeValidReceipt().routes[0];
    const result = validateProdUxReceipt(
      makeValidReceipt({
        routes: [
          {
            ...baseRoute,
            path: "https://" + "example.invalid" + "/demos/chat/",
            httpStatus: 403,
            consoleErrors: 1,
            cspErrors: 2,
            horizontalOverflow: true,
            controlsChecked: [],
            verdict: "FAIL",
          },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(7);
  });

  it("rejects protocol-relative route paths and empty routes", () => {
    expect(validateProdUxReceipt(makeValidReceipt({ routes: [] })).ok).toBe(false);
    const badPath = validateProdUxReceipt(
      makeValidReceipt({
        routes: [
          {
            ...makeValidReceipt().routes[0],
            path: "//example.invalid/demos/chat/",
          },
        ],
      }),
    );
    expect(badPath.ok).toBe(false);
  });

  it("rejects invalid commitSha, env, schemaVersion, and verifiedAt", () => {
    const result = validateProdUxReceipt(
      makeValidReceipt({
        schemaVersion: 2,
        commitSha: "shortsha",
        env: "local",
        verifiedAt: "not-a-timestamp",
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBe(4);
  });

  it("rejects local absolute user path and secret/cookie leaks in rawText", () => {
    const localPathLeak = "/" + "Users" + "/demo" + "/shot.png";
    const r1 = validateProdUxReceipt(makeValidReceipt({ note: localPathLeak }));
    expect(r1.ok).toBe(false);
    expect(r1.errors.some((e) => e.includes("本机绝对用户路径"))).toBe(true);

    const tokenLeak = "ghp" + "_" + "A".repeat(24);
    const r2 = validateProdUxReceipt(makeValidReceipt({ note: tokenLeak }));
    expect(r2.ok).toBe(false);
    expect(r2.errors.some((e) => e.includes("API key"))).toBe(true);

    const cookieLeak = "Set-" + "Cookie: sid=abc";
    const r3 = validateProdUxReceipt(makeValidReceipt(), JSON.stringify(makeValidReceipt({ note: cookieLeak })));
    expect(r3.ok).toBe(false);
    expect(r3.errors.some((e) => e.includes("Cookie header"))).toBe(true);

    const shareLeak = "share_" + "token=abc123";
    const r4 = validateProdUxReceipt(makeValidReceipt({ note: shareLeak }));
    expect(r4.ok).toBe(false);
    expect(r4.errors.some((e) => e.includes("Share token"))).toBe(true);
  });

  it("CLI returns exit 0 on valid receipt and exit 1 on invalid receipt", () => {
    const okFile = writeTempReceipt("ok.json", makeValidReceipt());
    const badFile = writeTempReceipt("bad.json", makeValidReceipt({ engine: "curl-only" }));
    const brokenFile = writeTempReceipt("broken.json", "{bad json");

    const okLogs = [];
    const okErrs = [];
    expect(runCli([okFile], { log: (m) => okLogs.push(m), error: (m) => okErrs.push(m) })).toBe(0);
    expect(okLogs[0]).toContain("PASS");
    expect(okErrs).toEqual([]);

    const badErrs = [];
    expect(runCli([badFile], { log: () => {}, error: (m) => badErrs.push(m) })).toBe(1);
    expect(badErrs.some((m) => m.startsWith("BLOCKED"))).toBe(true);

    expect(runCli([brokenFile], { log: () => {}, error: () => {} })).toBe(1);
    expect(runCli([], { log: () => {}, error: () => {} })).toBe(2);
    expect(runCli([join(tmpdir(), "nonexistent-receipt-xyz.json")], { log: () => {}, error: () => {} })).toBe(2);
  });
});
