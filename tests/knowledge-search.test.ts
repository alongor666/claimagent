import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  chunkRef, compileAlias, loadKnowledgeIndex, parseAliases, parseIndex, parseSearchQuery,
  searchKnowledge, tokenize, type KnowledgeIndex, type SearchChunk,
} from "../src/group/knowledge-search";
import type { GroupRealtimeHub } from "../src/group/realtime";

vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("../src/group/v3-access-identity", async () => ({
  ...await vi.importActual<typeof import("../src/group/v3-access-identity")>("../src/group/v3-access-identity"),
  resolveIdentity: async (_: unknown, cookie?: string) => cookie?.split("=")[1] || null,
}));

// 以下夹具全部为合成示例，不是任何真实材料。
const HANDBOOK_A = "_processed_handbook/example-a.md";
const SURVEY_B = "_processed_md/example-b.md";
const chunkOf = (over: Partial<SearchChunk> & { doc_title: string }): SearchChunk => ({
  kind: "handbook", file: HANDBOOK_A, layer: "source",
  heading_path: ["合成示例 · 第三章"], start: 10, end: 20, ...over,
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
  { chunk: chunkOf({ doc_title: "合成示例 · 手册甲" }),
    text: "现场查勘须拍摄车辆损失照片与车牌VIN照片，照片应当清晰可辨。" },
  { chunk: chunkOf({ doc_title: "合成示例 · 调研乙", kind: "survey", file: SURVEY_B, start: 30, end: 42 }),
    text: "调研反馈称现场查勘照片上传常超时，照片压缩后可上传。" },
  { chunk: chunkOf({ doc_title: "合成示例 · 手册甲导读", layer: "overview", heading_path: [], start: 1, end: 6 }),
    text: "导读 本办法说明现场查勘照片的拍摄顺序。" },
  { chunk: chunkOf({ doc_title: "合成示例 · 图注", kind: "image_ocr", layer: "caption",
    file: "_handbook_images/caption/example-a.md", start: 2, end: 4 }),
    text: "图注 现场查勘照片示例。" },
]);
const aliasRules = [{ query: "拍摄要点|照片.*要求", expand: "查勘照片", source: "_processed_handbook/example-a", boost: 8 }];
const aliases = parseAliases(JSON.stringify(aliasRules));

describe("知识检索的纯函数", () => {
  it("分词：中文切二元组加单字，英文数字按词", () => {
    expect(tokenize("查勘照片 5000元 VIN")).toEqual(["查勘", "勘照", "照片", "查", "勘", "照", "片", "5000", "元", "vin"]);
  });

  it("BM25 检索命中相关段落，返回最小投影不含正文与文件路径", () => {
    const hits = searchKnowledge(index, "查勘照片", aliases);
    expect(hits.length).toBeGreaterThan(0);
    expect(Object.keys(hits[0]).sort()).toEqual(["heading", "kind", "layer", "ref", "score", "title"]);
    expect(JSON.stringify(hits)).not.toContain("清晰可辨");
    expect(JSON.stringify(hits)).not.toContain(HANDBOOK_A);
  });

  it("别名规则只在命中时加分：同一候选带规则比不带规则得分更高", () => {
    const plain = searchKnowledge(index, "拍摄要点", []);
    const boosted = searchKnowledge(index, "拍摄要点", aliases);
    const score = (hits: ReturnType<typeof searchKnowledge>, ref: string) => hits.find(hit => hit.ref === ref)?.score ?? 0;
    const target = chunkRef(chunkOf({ doc_title: "合成示例 · 手册甲" }));
    expect(score(boosted, target)).toBeGreaterThan(score(plain, target));
    // 不是 source 层的段落不吃别名加分
    const overview = chunkRef(chunkOf({ doc_title: "合成示例 · 手册甲导读", layer: "overview", heading_path: [], start: 1, end: 6 }));
    expect(score(boosted, overview)).toBeLessThanOrEqual(score(boosted, target));
  });

  it("ref 用 H-/S-/I- 前缀加相对路径 SHA-256 前 8 位与行号闭区间", () => {
    expect(chunkRef(chunkOf({ doc_title: "合成示例" }))).toBe("H-cf9fa9ea:10-20");
    expect(chunkRef(chunkOf({ kind: "survey", file: SURVEY_B, doc_title: "合成示例" }))).toMatch(/^S-[0-9a-f]{8}:10-20$/);
    expect(chunkRef(chunkOf({ kind: "image_ocr", file: "_handbook_images/ocr/example.txt", doc_title: "合成示例" })))
      .toMatch(/^I-[0-9a-f]{8}:10-20$/);
  });

  it("kind 过滤只留指定来源，空命中返回空数组", () => {
    const surveyHits = searchKnowledge(index, "查勘照片", [], 5, "survey");
    expect(surveyHits.length).toBeGreaterThan(0);
    expect(surveyHits.every(hit => hit.kind === "survey")).toBe(true);
    expect(searchKnowledge(index, "查勘照片", [], 5, "image_ocr").every(hit => hit.kind === "image_ocr")).toBe(true);
    expect(searchKnowledge(index, "xyzzy", aliases)).toEqual([]);
  });

  it("入参校验：只收 q/top/kind，拒绝越界与路径串，边界值放行", () => {
    expect(parseSearchQuery(new URLSearchParams("q=查勘照片"))).toEqual({ q: "查勘照片", top: 5 });
    expect(parseSearchQuery(new URLSearchParams("q=查勘照片&top=3&kind=survey")))
      .toEqual({ q: "查勘照片", top: 3, kind: "survey" });
    expect(parseSearchQuery(new URLSearchParams("q=查勘&top=1"))).toEqual({ q: "查勘", top: 1 });
    expect(parseSearchQuery(new URLSearchParams("q=查勘&top=10"))).toEqual({ q: "查勘", top: 10 });
    expect(parseSearchQuery(new URLSearchParams("q=" + "长".repeat(80)))?.q.length).toBe(80);
    for (const bad of ["", "q=", "q=短", "q=" + "长".repeat(81), "q=../../etc/passwd", "q=a/b", "q=a\\b",
      "q=查勘&q=照片", "q=查勘&top=0", "q=查勘&top=11", "q=查勘&top=x", "q=查勘&top=2&top=3",
      "q=查勘&kind=other", "q=查勘&kind=survey&kind=handbook", "q=查勘&extra=1",
      "q=" + encodeURIComponent("查勘\n照片"), "q=" + encodeURIComponent("查勘\u0000照片"),
      "q=" + encodeURIComponent("查勘\u2028照片")]) {
      expect(parseSearchQuery(new URLSearchParams(bad)), bad).toBeNull();
    }
  });

  it("索引结构校验：拒绝缺字段、数量不一致、非有限数值的索引", () => {
    expect(parseIndex(JSON.stringify(index))?.n_chunks).toBe(4);
    expect(parseIndex("{}")).toBeNull();
    expect(parseIndex("not json")).toBeNull();
    expect(parseIndex(JSON.stringify({ ...index, n_chunks: 9 }))).toBeNull();
    expect(parseIndex(JSON.stringify({ ...index, chunks: [{ doc_title: "x" }] }))).toBeNull();
    expect(parseIndex(JSON.stringify({ ...index, lengths: [1, null, 2, 3] }))).toBeNull();
    expect(parseIndex(JSON.stringify({ ...index, df: { 查勘: "3" } }))).toBeNull();
    expect(parseIndex(JSON.stringify({ ...index, postings: { 查勘: { 0: null } } }))).toBeNull();
  });

  it("别名正则：支持 (?i) 前缀，非法规则丢弃并告警", () => {
    expect(compileAlias({ query: "(?i)vin" })?.regex.test("VIN 码")).toBe(true);
    expect(compileAlias({ query: "照片[(" })).toBeNull();
    expect(compileAlias({ query: "照片", boost: Number.NaN })).toBeNull();
    expect(compileAlias({ query: "照片", expand: 3 as unknown as string })).toBeNull();
    const warnings: string[] = [];
    const compiled = parseAliases(JSON.stringify([{ query: "照片" }, { query: "坏[" }, { query: 7 }]), m => warnings.push(m));
    expect(compiled.length).toBe(1);
    expect(warnings.length).toBe(2);
  });
});

describe("索引加载与缓存", () => {
  const dir = mkdtempSync(join(tmpdir(), "kb-index-"));
  const put = (version: string, body: unknown, named = "index-v2.json") => {
    mkdirSync(join(dir, "knowledge-index", version), { recursive: true });
    writeFileSync(join(dir, "knowledge-index", version, named), typeof body === "string" ? body : JSON.stringify(body));
  };
  const writeAliases = (version: string, text: string) =>
    writeFileSync(join(dir, "knowledge-index", version, "aliases.json"), text);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("取字典序最新的有效版本，坏版本跳过并退到上一个可用版本", () => {
    put("20261219-1", index);
    writeAliases("20261219-1", JSON.stringify(aliasRules));
    expect(loadKnowledgeIndex(dir)?.version).toBe("20261219-1");

    put("20261220-1", "{ 半写入的坏索引");
    expect(loadKnowledgeIndex(dir)?.version).toBe("20261219-1");

    put("20261221-1", { ...index, chunks: [] });
    expect(loadKnowledgeIndex(dir)?.version).toBe("20261219-1");

    put("20261222-1", index);
    expect(loadKnowledgeIndex(dir)?.version).toBe("20261222-1");
  });

  it("只改别名表也要让缓存失效", () => {
    const root2 = mkdtempSync(join(tmpdir(), "kb-alias-"));
    try {
      mkdirSync(join(root2, "knowledge-index", "v1"), { recursive: true });
      writeFileSync(join(root2, "knowledge-index", "v1", "index-v2.json"), JSON.stringify(index));
      writeFileSync(join(root2, "knowledge-index", "v1", "aliases.json"), "[]");
      expect(loadKnowledgeIndex(root2)?.aliases.length).toBe(0);
      writeFileSync(join(root2, "knowledge-index", "v1", "aliases.json"), JSON.stringify(aliasRules));
      expect(loadKnowledgeIndex(root2)?.aliases.length).toBe(1);
    } finally {
      rmSync(root2, { recursive: true, force: true });
    }
  });

  it("目录不存在时返回空", () => {
    expect(loadKnowledgeIndex(join(dir, "missing"))).toBeNull();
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
    writeFileSync(join(root, "knowledge-index", "20261220-1", "aliases.json"), JSON.stringify(aliasRules));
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

  async function withApp(work: (call: (who: string, route: string, status?: number, method?: string) =>
    Promise<{ status: number; body: any; text: string; headers: Headers }>) => Promise<void>) {
    writeFileSync(seatsPath, JSON.stringify({ batch: "kb-search", seats: [{ packId: "02", customer: "c02", adjuster: "a02" }],
      session: { socketPath: join(dir, "mock.sock"), path: "/session", cookie: "example" } }));
    vi.stubEnv("CLAIM_V3_CONFIG", seatsPath);
    const hub = { issueTicket: () => "test-ticket", notifyRoom() {}, disconnectRole() {}, close() {} } satisfies GroupRealtimeHub;
    const server = express().use(createGroupRouter(hub, { proposalEngineEnabled: false })).listen(0, "127.0.0.1");
    await once(server, "listening");
    const base = "http://127.0.0.1:" + (server.address() as AddressInfo).port + "/api/";
    const call = async (who: string, route: string, status = 200, method = "GET") => {
      const response = await fetch(base + route, { method, headers: { cookie: "example=" + who } });
      expect(response.status, route).toBe(status);
      expect(response.headers.get("cache-control"), route).toBe("private, no-store");
      const text = await response.text();
      return { status: response.status, text, headers: response.headers,
        body: response.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text };
    };
    try { await work(call); } finally { server.close(); }
  }

  it("登录的理赔岗能查，只回白名单字段；客户席、未登录、越权参数、错方法全部拒绝", async () => {
    await withApp(async call => {
      const ok = await call("a02", "knowledge/search?q=" + encodeURIComponent("照片拍摄要点"));
      expect(ok.body.version).toBe("20261220-1");
      expect(ok.body.query).toBe("照片拍摄要点");
      expect(Object.keys(ok.body.hits[0]).sort()).toEqual(["heading", "kind", "layer", "ref", "score", "title"]);
      expect(ok.text).not.toContain("清晰可辨");
      expect(ok.text).not.toContain(HANDBOOK_A);
      expect(ok.text).not.toContain("_processed");
      await call("c02", "knowledge/search?q=" + encodeURIComponent("查勘照片"), 403);
      await call("", "knowledge/search?q=" + encodeURIComponent("查勘照片"), 401);
      await call("a02", "knowledge/search?q=" + encodeURIComponent("a/../b"), 400);
      await call("a02", "knowledge/search", 400);
      await call("a02", "knowledge/search?q=" + encodeURIComponent("查勘\n照片"), 400);
      const wrongMethod = await call("a02", "knowledge/search?q=" + encodeURIComponent("查勘照片"), 405, "POST");
      expect(wrongMethod.headers.get("allow")).toBe("GET");
      expect(wrongMethod.text).not.toContain(dir);
    });
  });

  it("索引缺失时返回 503，错误分支不带内部路径", async () => {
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
