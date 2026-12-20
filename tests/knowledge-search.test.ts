import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  chunkRef, parseIndex, parseSearchQuery, searchKnowledge, tokenize,
  type KnowledgeIndex, type SearchChunk,
} from "../src/group/knowledge-search";
import type { GroupRealtimeHub } from "../src/group/realtime";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("../src/group/v3-access-identity", async () => ({
  ...await vi.importActual<typeof import("../src/group/v3-access-identity")>("../src/group/v3-access-identity"),
  resolveIdentity: async (_: unknown, cookie?: string) => cookie?.split("=")[1] || null,
}));

const chunk = (over: Partial<SearchChunk> & { doc_title: string }): SearchChunk => ({
  kind: "handbook", file: "_processed_handbook/09 车险现场查勘SOP.md", layer: "source",
  heading_path: ["三 现场查勘"], start: 10, end: 20, ...over,
});

function buildIndex(rows: { chunk: SearchChunk; text: string }[]): KnowledgeIndex {
  const postings: Record<string, Record<string, number>> = {};
  const df: Record<string, number> = {};
  const lengths: number[] = [];
  rows.forEach(({ text }, i) => {
    const tokens = tokenize(text);
    lengths.push(tokens.length);
    for (const token of new Set(tokens)) {
      df[token] = (df[token] ?? 0) + 1;
      const tf = tokens.filter(item => item === token).length;
      (postings[token] ??= {})[String(i)] = tf;
    }
  });
  const avgdl = lengths.reduce((sum, value) => sum + value, 0) / lengths.length;
  return { n_chunks: rows.length, avgdl, chunks: rows.map(row => row.chunk), df, lengths, postings };
}

const index = buildIndex([
  { chunk: chunk({ doc_title: "09 车险现场查勘SOP" }), text: "现场查勘须拍摄车辆损失照片与车牌VIN照片，照片应当清晰可辨。" },
  { chunk: chunk({ doc_title: "15 车险竣工验收SOP", layer: "overview", heading_path: [], start: 12, end: 18 }),
    text: "导读 竣工验收由定损人员通知被保险人及承修单位。" },
]);
const aliases = [{ query: "照片.*要求|拍摄要点", expand: "查勘照片", source: "_processed_handbook/09 ", boost: 8 }];

describe("知识检索的纯函数", () => {
  it("分词：中文切二元组加单字，英文数字按词", () => {
    expect(tokenize("查勘照片 5000元 VIN")).toEqual(["查勘", "勘照", "照片", "查", "勘", "照", "片", "5000", "元", "vin"]);
  });

  it("BM25 检索命中相关段落，别名规则加权，返回最小投影不含正文", () => {
    const hits = searchKnowledge(index, "照片拍摄要点", aliases);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].title).toBe("09 车险现场查勘SOP");
    expect(Object.keys(hits[0]).sort()).toEqual(["heading", "kind", "layer", "ref", "score", "title"]);
    expect(JSON.stringify(hits)).not.toContain("照片应当清晰");
    expect(hits.every(hit => !("text" in hit))).toBe(true);
  });

  it("ref 用 H-/S-/I- 前缀加相对路径摘要与行号区间", () => {
    expect(chunkRef(chunk({ doc_title: "x" }))).toMatch(/^H-[0-9a-f]{8}:10-20$/);
    expect(chunkRef(chunk({ kind: "survey", file: "_processed_md/x.md", doc_title: "x" }))).toMatch(/^S-[0-9a-f]{8}:10-20$/);
    expect(chunkRef(chunk({ kind: "image_ocr", file: "_handbook_images/ocr/x.txt", doc_title: "x" }))).toMatch(/^I-[0-9a-f]{8}:10-20$/);
  });

  it("kind 过滤与空命中", () => {
    expect(searchKnowledge(index, "竣工验收", [], 5, "handbook").every(hit => hit.kind === "handbook")).toBe(true);
    expect(searchKnowledge(index, "完全无关的词汇", aliases)).toEqual([]);
  });

  it("入参校验：只收 q/top/kind，拒绝越界与路径串", () => {
    expect(parseSearchQuery(new URLSearchParams("q=查勘照片"))).toEqual({ q: "查勘照片", top: 5 });
    expect(parseSearchQuery(new URLSearchParams("q=查勘照片&top=3&kind=survey")))
      .toEqual({ q: "查勘照片", top: 3, kind: "survey" });
    for (const bad of ["", "q=", "q=短", "q=" + "长".repeat(81), "q=../../etc/passwd", "q=a/b",
      "q=查勘&q=照片", "q=查勘&top=0", "q=查勘&top=11", "q=查勘&top=x", "q=查勘&kind=other", "q=查勘&extra=1"]) {
      expect(parseSearchQuery(new URLSearchParams(bad)), bad).toBeNull();
    }
  });

  it("索引结构校验：拒绝缺字段或数量不一致的索引", () => {
    expect(parseIndex(JSON.stringify(index))?.n_chunks).toBe(2);
    expect(parseIndex("{}")).toBeNull();
    expect(parseIndex(JSON.stringify({ ...index, n_chunks: 3 }))).toBeNull();
    expect(parseIndex(JSON.stringify({ ...index, chunks: [{ doc_title: "x" }] }))).toBeNull();
    expect(parseIndex("not json")).toBeNull();
  });
});

describe("受控知识检索接口", () => {
  let appStore: typeof import("../src/store");
  let group: typeof import("../src/group/store");
  let createGroupRouter: typeof import("../src/group/router").createGroupRouter;
  const dir = mkdtempSync(join(tmpdir(), "kb-search-"));
  const root = join(dir, "index-root");
  const seatsPath = join(dir, "seats.json");

  beforeAll(async () => {
    vi.stubEnv("DB_PATH", ":memory:");
    mkdirSync(join(root, "knowledge-index", "20261220-1"), { recursive: true });
    writeFileSync(join(root, "knowledge-index", "20261220-1", "index-v2.json"), JSON.stringify(index));
    writeFileSync(join(root, "knowledge-index", "20261220-1", "aliases.json"), JSON.stringify(aliases));
    vi.stubEnv("CLAIM_KNOWLEDGE_INDEX_DIR", root);
    appStore = await import("../src/store");
    appStore.initStore();
    group = await import("../src/group/store");
    group.initGroupStore();
    createGroupRouter = (await import("../src/group/router")).createGroupRouter;
  });
  afterAll(() => {
    appStore.getDb().close();
    rmSync(dir, { recursive: true, force: true });
    vi.unstubAllEnvs();
  });

  async function withApp(work: (call: (who: string, route: string, status?: number) => Promise<{ status: number; body: any; text: string }>) => Promise<void>) {
    writeFileSync(seatsPath, JSON.stringify({ batch: "kb-search", seats: [{ packId: "02", customer: "c02", adjuster: "a02" }],
      session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" } }));
    vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);
    const hub = { issueTicket: () => "test-ticket", notifyRoom() {}, disconnectRole() {}, close() {} } satisfies GroupRealtimeHub;
    const server = express().use(createGroupRouter(hub, { proposalEngineEnabled: false })).listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/";
    const call = async (who: string, route: string, status = 200) => {
      const response = await fetch(base + route, { headers: { cookie: "example=" + who } });
      expect(response.status, route).toBe(status);
      if (response.status === 200) expect(response.headers.get("cache-control")).toBe("private, no-store");
      const text = await response.text();
      return { status: response.status, text, body: response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
    };
    try { await work(call); } finally { server.close(); }
  }

  it("登录的理赔岗能查，返回最小字段；客户席、未登录、越权参数全部拒绝", async () => {
    await withApp(async call => {
      const ok = await call("a02", "knowledge/search?q=" + encodeURIComponent("照片拍摄要点"));
      expect(ok.body.hits[0].title).toBe("09 车险现场查勘SOP");
      expect(Object.keys(ok.body.hits[0]).sort()).toEqual(["heading", "kind", "layer", "ref", "score", "title"]);
      expect(ok.text).not.toContain("照片应当清晰");
      expect(ok.text).not.toContain("_processed_handbook");
      await call("c02", "knowledge/search?q=" + encodeURIComponent("查勘照片"), 403);
      await call("", "knowledge/search?q=" + encodeURIComponent("查勘照片"), 401);
      await call("a02", "knowledge/search?q=" + encodeURIComponent("a/../b"), 400);
      await call("a02", "knowledge/search", 400);
    });
  });

  it("索引缺失时返回 503，不带内部路径", async () => {
    vi.stubEnv("CLAIM_KNOWLEDGE_INDEX_DIR", join(dir, "missing"));
    try {
      await withApp(async call => {
        const res = await call("a02", "knowledge/search?q=" + encodeURIComponent("查勘照片"), 503);
        expect(res.text).not.toContain(dir);
        expect(res.text).not.toContain("knowledge-index");
      });
    } finally {
      vi.stubEnv("CLAIM_KNOWLEDGE_INDEX_DIR", root);
    }
  });
});
