import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { V41_AUDIO_FILE, V41_AVATARS, V41_DURATION_SEC } from "../web/chat/v4.1-show-media.js";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
import {
  V41_CHAPTERS,
  V41_CUES,
  V41_NBA_CASES,
  V41_NEEDS_9,
  V41_PARTS,
  V41_PROPOSAL_STYLES,
} from "../web/chat/v4.1-show-data.js";
import { computeTheaterState } from "../web/chat/v4.1-show-state.js";
import { inferUltimateView, resolveCodexShellModel } from "../web/core/ultimate-rail.js";
import { resolveShellModel } from "../web/core/route-registry.js";

const read = (relPath) => readFileSync(relPath, "utf8");
const LOCAL_USER_PATH_RE = new RegExp("/" + "Users" + "/");

describe("V4.1 六分钟自动演播剧场（契约、隔离、CSP 与路由）", () => {
  it("媒体、章节、42 条台词与头像 data URL 契约完整", () => {
    expect(V41_AUDIO_FILE).toBe("v4.1-show-original.local.mp3");
    expect(V41_DURATION_SEC).toBe(361.85);

    // 4 大板块完整覆盖 0..7 幕
    const covered = V41_PARTS.flatMap((p) => p.chapterIndices);
    expect(covered).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);

    // 8 幕连续覆盖 [0, 361.85]
    expect(V41_CHAPTERS).toHaveLength(8);
    expect(V41_CHAPTERS[0].startSec).toBe(0);
    expect(V41_CHAPTERS.at(-1).endSec).toBe(V41_DURATION_SEC);
    for (let i = 1; i < V41_CHAPTERS.length; i++) {
      expect(V41_CHAPTERS[i].index).toBe(i);
      expect(V41_CHAPTERS[i].startSec).toBe(V41_CHAPTERS[i - 1].endSec);
      expect(V41_CHAPTERS[i].endSec).toBeGreaterThan(V41_CHAPTERS[i].startSec);
    }

    // 42 条台词时间严格单调递增、无空文本、role 合法
    expect(V41_CUES).toHaveLength(42);
    const validRoles = new Set(["narrator", "customer", "staff", "ai"]);
    for (let i = 0; i < V41_CUES.length; i++) {
      const cue = V41_CUES[i];
      expect(cue.id).toBe(`B${String(i + 1).padStart(3, "0")}`);
      expect(cue.index).toBe(i);
      expect(validRoles.has(cue.role)).toBe(true);
      expect(cue.roleLabel.trim().length).toBeGreaterThan(0);
      expect(cue.text.trim().length).toBeGreaterThan(0);
      expect(cue.stopSec).toBeGreaterThan(cue.startSec);
      expect(cue.stopSec).toBeLessThanOrEqual(V41_DURATION_SEC);
      if (i > 0) {
        expect(cue.startSec).toBeGreaterThan(V41_CUES[i - 1].startSec);
        expect(cue.startSec).toBeGreaterThanOrEqual(V41_CUES[i - 1].stopSec - 1e-6);
      }
    }

    // 3 张 AI 演示头像均为有效 JPEG data URL
    for (const key of ["customer", "staff", "ai"]) {
      const url = V41_AVATARS[key];
      expect(typeof url).toBe("string");
      expect(url.startsWith("data:image/jpeg;base64,")).toBe(true);
      const b64 = url.slice("data:image/jpeg;base64,".length);
      const buf = Buffer.from(b64, "base64");
      expect(buf.length).toBeGreaterThan(1000);
      // JPEG SOI 魔数 0xFF 0xD8 0xFF
      expect(buf[0]).toBe(0xff);
      expect(buf[1]).toBe(0xd8);
      expect(buf[2]).toBe(0xff);
    }

    // 四档提案均锁死自主选择维修机构条款；待办置顶 SIM-08；9 类需求齐全
    for (const style of ["orig", "warm", "pro", "brief"]) {
      expect(V41_PROPOSAL_STYLES[style]).toContain("您可自主选择维修机构，权益不变");
    }
    expect(V41_NBA_CASES[0].id).toBe("SIM-08");
    expect(V41_NEEDS_9).toHaveLength(9);
  });

  it("全时间轴每 0.5s 采样严守客户/员工物理隔离且核心状态单调演进", () => {
    let staffInternalHits = 0;
    let prevStep = -1;
    for (let i = 0; i <= Math.ceil(V41_DURATION_SEC * 2); i++) {
      const t = Math.min(V41_DURATION_SEC, i * 0.5);
      const st = computeTheaterState(t);

      // stepNo 单调不减，覆盖 0..26
      expect(st.stepNo).toBeGreaterThanOrEqual(prevStep);
      expect(st.stepNo).toBeLessThanOrEqual(26);
      prevStep = st.stepNo;

      // 客户栏消息严禁出现 internal 或内部协同文案
      for (const msg of st.customer.messages) {
        expect(msg.role).not.toBe("internal");
        expect(String(msg.tag ?? "")).not.toContain("内部协同");
        expect(String(msg.body ?? "")).not.toContain("内部协同");
      }

      if (st.staff.messages.some((m) => m.role === "internal")) {
        staffInternalHits += 1;
      }
    }

    // 防止空断言：员工栏确实在后续幕次收到琥珀色内部协同卡
    expect(staffInternalHits).toBeGreaterThan(100);
    expect(prevStep).toBe(26);

    // 异常边界值夹逼不抛错
    expect(computeTheaterState(-5).timeSec).toBe(0);
    expect(computeTheaterState(999).timeSec).toBe(V41_DURATION_SEC);
    expect(computeTheaterState(Number.NaN).timeSec).toBe(0);
  });

  it("正向与反向 seek 完全幂等（deepEqual）", () => {
    const direct100 = computeTheaterState(100);
    // 先跳 300s 再回跳 100s
    const after300 = computeTheaterState(300);
    expect(after300.chapterIndex).toBe(6);
    const back100 = computeTheaterState(100);
    assert.deepStrictEqual(back100, direct100);

    // 多段往返验证
    const probes = [0, 35, 106, 182, 212, 279, 294, 348, 361.85];
    const baseline = new Map(probes.map((t) => [t, computeTheaterState(t)]));
    for (const t of [...probes].reverse()) {
      assert.deepStrictEqual(computeTheaterState(t), baseline.get(t));
    }

    // 抽检关键剧情状态（03 反光/清晰、05 四档、06 督办时钟、07 双读账单、08 规则实验室）
    expect(computeTheaterState(106).manager.visionTag).toContain("620ms");
    expect(computeTheaterState(127).manager.visionTag).toContain("540ms");
    expect(computeTheaterState(201).staff.proposalStyle).toBe("orig");
    expect(computeTheaterState(203).staff.proposalStyle).toBe("warm");
    expect(computeTheaterState(205).staff.proposalStyle).toBe("pro");
    expect(computeTheaterState(207).staff.proposalStyle).toBe("brief");
    expect(computeTheaterState(279).manager.simWatermark).toBe(true);
    expect(computeTheaterState(279).manager.fuseHours).toBe(25);
    expect(computeTheaterState(294).customer.sheet).toEqual({ type: "bill", tab: "human" });
    expect(computeTheaterState(299).customer.sheet).toEqual({ type: "bill", tab: "json" });
    expect(computeTheaterState(345).directorOverlay?.ruleAmt).toBe(4999);
    expect(computeTheaterState(349).directorOverlay?.ruleAmt).toBe(5000);
    expect(computeTheaterState(352).directorOverlay?.ruleAmt).toBe(10000);
  });

  it("v4.1-show.html/.js/.css 通过静态零内联 CSP 安全门禁与合规标注检查", () => {
    const html = read("web/chat/v4.1-show.html");
    const js = read("web/chat/v4.1-show.js");
    const css = read("web/chat/v4.1-show.css");

    // 禁用 <style>、style=、内联事件、.style.、cssText、DOM 注入及本地绝对路径
    for (const [name, content] of [
      ["v4.1-show.html", html],
      ["v4.1-show.js", js],
      ["v4.1-show.css", css],
    ]) {
      expect(content, `${name} 禁含 <style>`).not.toMatch(/<style\b/i);
      expect(content, `${name} 禁含 style= 属性`).not.toMatch(/\bstyle\s*=(?!=)/i);
      expect(content, `${name} 禁含 setAttribute("style", ...)`).not.toMatch(/setAttribute\s*\(\s*["']style["']/i);
      expect(content, `${name} 禁含内联事件属性`).not.toMatch(/\bon(?:click|change|input|load|error|keydown|keyup|submit|mouseover|focus|blur)\s*=/i);
      expect(content, `${name} 禁含 .style. / cssText`).not.toMatch(/\.style\.|cssText/);
      expect(content, `${name} 禁含 innerHTML/outerHTML/insertAdjacentHTML/document.write`).not.toMatch(
        /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/,
      );
      expect(content, `${name} 禁含本地绝对路径`).not.toMatch(LOCAL_USER_PATH_RE);
    }

    // HTML 中所有 <script> 必须为外链模块脚本且无内联正文
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const [, attrs, body] of scripts) {
      expect(attrs).toMatch(/\bsrc\s*=/i);
      expect(body.trim()).toBe("");
    }

    // meta CSP 不含无效的 frame-ancestors（由 HTTP 响应头下发），且含合规提示
    const metaCsp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i)?.[1] ?? "";
    expect(metaCsp).toContain("default-src 'self'");
    expect(metaCsp).not.toContain("frame-ancestors");
    expect(html).toContain("示例/合成数据");
    expect(html).toContain("AI 生成");
  });

  it("后端 hardenedStaticPages、v41AudioAvailable 布尔契约与导航双入口完备", async () => {
    const { readInstanceHealthCapabilities } = await import("../src/adapters/demo/http.ts");
    const httpTs = read("src/adapters/demo/http.ts");
    expect(httpTs).toContain('"v4.1-show.html"');
    expect(httpTs).toMatch(/hardenedStaticPages\s*=\s*new Set\(\[[\s\S]*?"v4\.1-show\.html"[\s\S]*?\]\)/);
    expect(httpTs).toContain("v41AudioAvailable:");

    const serverTs = read("src/server.ts");
    expect(serverTs).toContain("v41AudioAvailable: false");

    // 真实目录验证 readInstanceHealthCapabilities 返回布尔值
    const tmp = mkdtempSync(path.join(tmpdir(), "v41-cap-"));
    try {
      const absent = readInstanceHealthCapabilities(tmp);
      expect(typeof absent.v41AudioAvailable).toBe("boolean");
      expect(absent.v41AudioAvailable).toBe(false);

      mkdirSync(path.join(tmp, "web", "chat"), { recursive: true });
      writeFileSync(path.join(tmp, "web", "chat", "v4.1-show-original.local.mp3"), "stub");
      const present = readInstanceHealthCapabilities(tmp);
      expect(typeof present.v41AudioAvailable).toBe("boolean");
      expect(present.v41AudioAvailable).toBe(true);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // 导航页并列保留 v4-show.html 并提供 v4.1-show.html 入口
    const chatIndex = read("web/chat/index.html");
    const navIndex = read("web/nav/index.html");
    expect(chatIndex).toContain('href="v4-show.html"');
    expect(chatIndex).toContain('href="v4.1-show.html"');
    expect(navIndex).toContain('href="../chat/v4-show.html"');
    expect(navIndex).toContain('href="../chat/v4.1-show.html"');
    expect(navIndex).toContain('data-route-id="v4.1-show"');

    // ultimate-rail 与 route-registry 一致识别 roadshow 视图与分段切换
    expect(inferUltimateView("/demos/chat/v4.1-show.html")).toBe("roadshow");
    const railModel = resolveCodexShellModel({ pathname: "/demos/chat/v4.1-show.html", caps: { liveStage: false } });
    const regModel = resolveShellModel({ pathname: "/demos/chat/v4.1-show.html", caps: { liveStage: false } });
    expect(railModel.breadcrumbs).toEqual([{ label: "V4.1 六分钟剧场" }]);
    expect(regModel.breadcrumbs).toEqual([{ label: "V4.1 六分钟剧场" }]);
    expect(railModel.viewSegments.find((s) => s.id === "seg-roadshow")?.active).toBe(false);
    expect(railModel.viewSegments.find((s) => s.id === "seg-roadshow-v41")?.active).toBe(true);
    expect(regModel.viewSegments.find((s) => s.id === "seg-roadshow-v41")?.active).toBe(true);
  });
});
