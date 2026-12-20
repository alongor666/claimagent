import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";

// 受控知识检索（ADR 0039）：索引留在静态根之外，返回定位的最小投影，含原文正文的 chunk 不出后端。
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

export interface CompiledAlias {
  source: string;
  expand: string;
  heading?: string;
  boost: number;
  regex: RegExp;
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

export interface KnowledgeSearchResponse {
  version: string;
  query: string;
  hits: SearchHit[];
}

export interface LoadedKnowledgeIndex {
  version: string;
  index: KnowledgeIndex;
  aliases: CompiledAlias[];
}

const K1 = 1.2;
const B = 0.75;
const CJK = /[\u4e00-\u9fff]/;
const KINDS: SearchKind[] = ["handbook", "survey", "image_ocr"];
const LAYERS: SearchLayer[] = ["source", "overview", "caption", "ocr"];
const REF_PREFIX: Record<SearchKind, string> = { handbook: "H", survey: "S", image_ocr: "I" };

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
  return `${REF_PREFIX[chunk.kind]}-${digest(chunk.file)}:${chunk.start}-${chunk.end}`;
}

// 字段白名单：ref/kind/layer/title/heading/score。title 取材料名、heading 取章节路径，属内部定位信息。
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

export function searchKnowledge(index: KnowledgeIndex, query: string, aliases: readonly CompiledAlias[] = [],
  top = 5, kind?: SearchKind): SearchHit[] {
  const rules = aliases.filter(rule => {
    try {
      return rule.regex.test(query);
    } catch {
      return false;
    }
  });
  const terms = tokenize([query, ...rules.map(rule => rule.expand)].join(" "));
  const scores = new Map<number, number>();
  for (const term of [...new Set(terms)].sort()) {
    const postings = index.postings[term];
    const df = index.df[term];
    if (!postings || !Number.isFinite(df)) continue;
    const idf = Math.log(1 + (index.n_chunks - df + 0.5) / (df + 0.5));
    if (!Number.isFinite(idf)) continue;
    for (const [key, tf] of Object.entries(postings)) {
      const i = Number(key);
      if (!Number.isInteger(i) || i < 0 || i >= index.chunks.length) continue;
      const dl = index.lengths[i];
      if (!Number.isFinite(tf) || !Number.isFinite(dl)) continue;
      const weight = idf * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * dl / index.avgdl));
      if (Number.isFinite(weight)) scores.set(i, (scores.get(i) ?? 0) + weight);
    }
  }
  for (const i of scores.keys()) {
    const chunk = index.chunks[i];
    if (chunk.layer !== "source") continue;
    for (const rule of rules) {
      if (rule.source && chunk.file.startsWith(rule.source)
        && (rule.heading === undefined || chunk.heading_path.includes(rule.heading))) {
        scores.set(i, (scores.get(i) ?? 0) + rule.boost);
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
    && LAYERS.includes(chunk.layer as SearchLayer)
    && Array.isArray(chunk.heading_path) && chunk.heading_path.every(item => typeof item === "string")
    && Number.isInteger(chunk.start) && Number.isInteger(chunk.end);
}

const finiteNumbers = (value: unknown): value is Record<string, number> =>
  !!value && typeof value === "object" && !Array.isArray(value)
  && Object.values(value as Record<string, unknown>).every(item => typeof item === "number" && Number.isFinite(item));

export function parseIndex(bytes: string): KnowledgeIndex | null {
  try {
    const data = JSON.parse(bytes) as Partial<KnowledgeIndex>;
    if (!data || !Number.isInteger(data.n_chunks) || typeof data.avgdl !== "number" || !Number.isFinite(data.avgdl)
      || !(data.avgdl > 0)
      || !Array.isArray(data.chunks) || data.chunks.length !== data.n_chunks || !data.chunks.every(validChunk)
      || !Array.isArray(data.lengths) || data.lengths.length !== data.n_chunks
      || !data.lengths.every(item => typeof item === "number" && Number.isFinite(item) && item >= 0)
      || !finiteNumbers(data.df) || !data.postings || typeof data.postings !== "object" || Array.isArray(data.postings)
      || !Object.values(data.postings).every(finiteNumbers)) return null;
    return data as KnowledgeIndex;
  } catch {
    return null;
  }
}

// 别名的正则方言：JavaScript RegExp，忽略大小写用开头的 (?i) 声明。加载时编译校验，非法规则丢弃并告警。
export function compileAlias(rule: AliasRule): CompiledAlias | null {
  if (!rule || typeof rule !== "object" || typeof rule.query !== "string" || !rule.query) return null;
  if (rule.expand !== undefined && typeof rule.expand !== "string") return null;
  if (rule.source !== undefined && typeof rule.source !== "string") return null;
  if (rule.heading !== undefined && typeof rule.heading !== "string") return null;
  if (rule.boost !== undefined && (typeof rule.boost !== "number" || !Number.isFinite(rule.boost))) return null;
  let pattern = rule.query;
  let flags = "";
  if (pattern.startsWith("(?i)")) {
    pattern = pattern.slice(4);
    flags = "i";
  }
  try {
    return {
      source: rule.source ?? "",
      expand: rule.expand ?? "",
      ...(rule.heading === undefined ? {} : { heading: rule.heading }),
      boost: rule.boost ?? 0,
      regex: new RegExp(pattern, flags),
    };
  } catch {
    return null;
  }
}

export function parseAliases(bytes: string, warn: (message: string) => void = () => {}): CompiledAlias[] {
  let data: unknown;
  try {
    data = JSON.parse(bytes);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const compiled: CompiledAlias[] = [];
  data.forEach((rule, i) => {
    const item = compileAlias(rule as AliasRule);
    if (item) compiled.push(item);
    else warn(`知识检索别名表第 ${i + 1} 条无效，已忽略`);
  });
  return compiled;
}

interface CacheEntry {
  idxMtime: number;
  idxSize: number;
  aliasMtime: number;
  aliasSize: number;
  value: LoadedKnowledgeIndex | null;
}

const cache = new Map<string, CacheEntry>();

const statKey = (file: string): { mtime: number; size: number } | null => {
  try {
    const stat = statSync(file);
    return { mtime: stat.mtimeMs, size: stat.size };
  } catch {
    return null;
  }
};

export const defaultKnowledgeRoot = () => process.env.CLAIM_KNOWLEDGE_INDEX_DIR || join(process.cwd(), "data");

// 索引目录约定：<root>/knowledge-index/<版本>/{index-v2.json, aliases.json}。
// 版本按目录名字典序倒序试读，取第一个存在且能通过结构校验的版本；损坏或半成品版本跳过，不回退其它版本的就近拼凑。
export function loadKnowledgeIndex(root?: string): LoadedKnowledgeIndex | null {
  const base = join(root ?? defaultKnowledgeRoot(), "knowledge-index");
  let names: string[];
  try {
    names = readdirSync(base, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => entry.name).sort().reverse();
  } catch {
    cache.clear();
    return null;
  }
  for (const [key] of cache) if (!names.includes(key)) cache.delete(key);
  for (const name of names) {
    const dir = join(base, name);
    const file = join(dir, "index-v2.json");
    const idxStat = statKey(file);
    if (!idxStat) continue;
    const aliasFile = join(dir, "aliases.json");
    const aliasStat = statKey(aliasFile);
    const aliasMtime = aliasStat?.mtime ?? -1;
    const aliasSize = aliasStat?.size ?? -1;
    const hit = cache.get(name);
    if (hit && hit.idxMtime === idxStat.mtime && hit.idxSize === idxStat.size
      && hit.aliasMtime === aliasMtime && hit.aliasSize === aliasSize) {
      if (hit.value) return hit.value;
      continue;
    }
    let index: KnowledgeIndex | null = null;
    try {
      index = parseIndex(readFileSync(file, "utf8"));
    } catch {
      index = null;
    }
    let aliases: CompiledAlias[] = [];
    if (index && aliasStat) {
      try {
        aliases = parseAliases(readFileSync(aliasFile, "utf8"), message => console.warn("[knowledge-search]", message));
      } catch {
        aliases = [];
      }
    }
    const value = index ? { version: basename(dirname(file)), index, aliases } : null;
    cache.set(name, { idxMtime: idxStat.mtime, idxSize: idxStat.size, aliasMtime, aliasSize, value });
    if (value) return value;
  }
  return null;
}

export interface SearchRequest {
  q: string;
  top: number;
  kind?: SearchKind;
}

const MAX_QUERY = 80;
const MAX_TOP = 10;
const CONTROL = /[\u0000-\u001f\u007f\u2028\u2029]/;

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
