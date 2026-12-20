import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// 受控知识检索（ADR 0039）：索引留在静态根之外，返回最小投影，不含原文正文。
export type SearchKind = "handbook" | "survey" | "image_ocr";
export type SearchLayer = "source" | "overview" | "caption" | "ocr";

export interface SearchChunk {
  kind: SearchKind;
  file: string;
  doc_title: string;
  layer: SearchLayer;
  heading_path: string[];
  start: number;
  end: number;
}

export interface AliasRule {
  query: string;
  expand?: string;
  source?: string;
  boost?: number;
  heading?: string;
}

export interface KnowledgeIndex {
  n_chunks: number;
  avgdl: number;
  chunks: SearchChunk[];
  df: Record<string, number>;
  lengths: number[];
  postings: Record<string, Record<string, number>>;
}

export interface SearchHit {
  ref: string;
  kind: SearchKind;
  layer: SearchLayer;
  title: string;
  heading: string;
  score: number;
}

export interface KnowledgeSearchResult {
  version: string;
  hits: SearchHit[];
}

const K1 = 1.2;
const B = 0.75;
const CJK = /[\u4e00-\u9fff]/;
const KINDS: SearchKind[] = ["handbook", "survey", "image_ocr"];

export function tokenize(input: string): string[] {
  const tokens: string[] = [];
  for (const match of input.toLowerCase().matchAll(/[a-z0-9]+(?:\.[0-9]+)?|[\u4e00-\u9fff]+/g)) {
    const piece = match[0];
    if (!CJK.test(piece)) {
      tokens.push(piece);
      continue;
    }
    if (piece.length === 1) {
      tokens.push(piece);
      continue;
    }
    for (let i = 0; i + 1 < piece.length; i++) tokens.push(piece.slice(i, i + 2));
    for (const char of piece) tokens.push(char);
  }
  return tokens;
}

const digest = (file: string) => createHash("sha256").update(file).digest("hex").slice(0, 8);

export function chunkRef(chunk: Pick<SearchChunk, "kind" | "file" | "start" | "end">): string {
  const prefix = chunk.kind === "handbook" ? "H" : chunk.kind === "survey" ? "S" : "I";
  return `${prefix}-${digest(chunk.file)}:${chunk.start}-${chunk.end}`;
}

function project(chunk: SearchChunk, score: number): SearchHit {
  return {
    ref: chunkRef(chunk),
    kind: chunk.kind,
    layer: chunk.layer,
    title: chunk.doc_title,
    heading: chunk.heading_path.slice(-3).join(" › ").slice(0, 120),
    score: Math.round(score * 100) / 100,
  };
}

function aliasMatches(rule: AliasRule, query: string): boolean {
  try {
    return new RegExp(rule.query).test(query);
  } catch {
    return false;
  }
}

export function searchKnowledge(index: KnowledgeIndex, query: string, aliases: AliasRule[] = [],
  top = 5, kind?: SearchKind): SearchHit[] {
  const rules = aliases.filter(rule => rule && typeof rule.query === "string" && aliasMatches(rule, query));
  const terms = tokenize([query, ...rules.map(rule => rule.expand ?? "")].join(" "));
  const scores = new Map<number, number>();
  for (const term of [...new Set(terms)].sort()) {
    const postings = index.postings[term];
    const df = index.df[term];
    if (!postings || typeof df !== "number") continue;
    const idf = Math.log(1 + (index.n_chunks - df + 0.5) / (df + 0.5));
    for (const [key, tf] of Object.entries(postings)) {
      const i = Number(key);
      if (!Number.isInteger(i) || i < 0 || i >= index.chunks.length || typeof tf !== "number") continue;
      const dl = index.lengths[i] ?? 0;
      const weight = idf * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * dl / index.avgdl));
      scores.set(i, (scores.get(i) ?? 0) + weight);
    }
  }
  for (const i of scores.keys()) {
    const chunk = index.chunks[i];
    for (const rule of rules) {
      if (chunk.layer === "source" && rule.source && chunk.file.startsWith(rule.source)
        && (rule.heading === undefined || chunk.heading_path.includes(rule.heading))) {
        scores.set(i, (scores.get(i) ?? 0) + (typeof rule.boost === "number" ? rule.boost : 0));
      }
    }
  }
  return [...scores.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .filter(([i]) => !kind || index.chunks[i].kind === kind)
    .slice(0, Math.max(0, top))
    .map(([i, score]) => project(index.chunks[i], score));
}

function validChunk(value: unknown): value is SearchChunk {
  const chunk = value as Partial<SearchChunk> | null;
  return !!chunk && typeof chunk === "object" && KINDS.includes(chunk.kind as SearchKind)
    && typeof chunk.file === "string" && !!chunk.file
    && typeof chunk.doc_title === "string"
    && ["source", "overview", "caption", "ocr"].includes(chunk.layer as string)
    && Array.isArray(chunk.heading_path) && chunk.heading_path.every(item => typeof item === "string")
    && Number.isInteger(chunk.start) && Number.isInteger(chunk.end);
}

export function parseIndex(bytes: string): KnowledgeIndex | null {
  try {
    const data = JSON.parse(bytes) as Partial<KnowledgeIndex>;
    if (!data || !Number.isInteger(data.n_chunks) || typeof data.avgdl !== "number" || !(data.avgdl > 0)
      || !Array.isArray(data.chunks) || data.chunks.length !== data.n_chunks || !data.chunks.every(validChunk)
      || !Array.isArray(data.lengths) || data.lengths.length !== data.n_chunks
      || !data.df || typeof data.df !== "object" || !data.postings || typeof data.postings !== "object") return null;
    return data as KnowledgeIndex;
  } catch {
    return null;
  }
}

function parseAliases(bytes: string): AliasRule[] {
  try {
    const data = JSON.parse(bytes);
    return Array.isArray(data)
      ? data.filter((rule): rule is AliasRule => !!rule && typeof rule.query === "string") : [];
  } catch {
    return [];
  }
}

export interface LoadedKnowledgeIndex {
  version: string;
  index: KnowledgeIndex;
  aliases: AliasRule[];
}

let cache: { file: string; mtimeMs: number; size: number; value: LoadedKnowledgeIndex | null } | undefined;

// 索引目录：<data>/knowledge-index/<版本>/，取字典序最新的版本。
export function knowledgeIndexFile(root = process.env.CLAIM_KNOWLEDGE_INDEX_DIR || join(process.cwd(), "data")): string | null {
  const base = join(root, "knowledge-index");
  let names: string[];
  try {
    names = readdirSync(base, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => entry.name).sort();
  } catch {
    return null;
  }
  if (!names.length) return null;
  const dir = join(base, names[names.length - 1]);
  const file = join(dir, "index-v2.json");
  try {
    statSync(file);
  } catch {
    return null;
  }
  return file;
}

export function loadKnowledgeIndex(root?: string): LoadedKnowledgeIndex | null {
  const file = knowledgeIndexFile(root);
  if (!file) return null;
  try {
    const stat = statSync(file);
    if (cache && cache.file === file && cache.mtimeMs === stat.mtimeMs && cache.size === stat.size) return cache.value;
    const index = parseIndex(readFileSync(file, "utf8"));
    let aliases: AliasRule[] = [];
    try {
      aliases = parseAliases(readFileSync(join(file, "..", "aliases.json"), "utf8"));
    } catch {
      aliases = [];
    }
    const version = file.split("/").slice(-2)[0] ?? "";
    const value = index ? { version, index, aliases } : null;
    cache = { file, mtimeMs: stat.mtimeMs, size: stat.size, value };
    return value;
  } catch {
    cache = undefined;
    return null;
  }
}

export interface SearchRequest {
  q: string;
  top: number;
  kind?: SearchKind;
}

const MAX_QUERY = 80;
const MAX_TOP = 10;
const CONTROL = /[\u0000-\u001f\u007f]/;

export function parseSearchQuery(query: URLSearchParams): SearchRequest | null {
  for (const key of query.keys()) {
    if (key !== "q" && key !== "top" && key !== "kind") return null;
  }
  const qs = query.getAll("q");
  const tops = query.getAll("top");
  const kinds = query.getAll("kind");
  if (qs.length !== 1 || tops.length > 1 || kinds.length > 1) return null;
  const q = qs[0].trim();
  if (q.length < 2 || q.length > MAX_QUERY || CONTROL.test(q) || q.includes("..") || /[\\/]/.test(q)) return null;
  let top = 5;
  if (tops.length === 1) {
    if (!/^\d{1,2}$/.test(tops[0])) return null;
    top = Number(tops[0]);
    if (top < 1 || top > MAX_TOP) return null;
  }
  let kind: SearchKind | undefined;
  if (kinds.length === 1) {
    if (!KINDS.includes(kinds[0] as SearchKind)) return null;
    kind = kinds[0] as SearchKind;
  }
  return kind ? { q, top, kind } : { q, top };
}
