import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { ClaimCard, KnowledgeSourceKind } from "./types";

interface Evidence {
  kind: "handbook" | "survey";
  ref: string;
  summary: string;
  approvedReply?: string;
}
interface Topic {
  title: string;
  terms: string[];
  refs: Evidence[];
}
interface Library {
  version: string;
  topics: Topic[];
}

function short(value: unknown, limit: number): value is string {
  return typeof value === "string" && !!value.trim() && value.length <= limit;
}

// 只加载部署时单独提供的脱敏摘要。原件、索引路径和未命中的词不出现在岗位卡上。
function parseLibrary(bytes: string): Library | null {
  try {
    const data: Library = JSON.parse(bytes);
    if (!data || !short(data.version, 32) || !/^[a-z0-9._-]+$/i.test(data.version)
      || !Array.isArray(data.topics) || !data.topics.length
      || !data.topics.every(topic => topic && short(topic.title, 40)
        && Array.isArray(topic.terms) && topic.terms.length
        && topic.terms.every(word => short(word, 40) && word.trim().length >= 2)
        && Array.isArray(topic.refs) && topic.refs.length
        && topic.refs.every(item => item && ["handbook", "survey"].includes(item.kind)
          && short(item.ref, 60) && /^[A-Za-z0-9:-]+$/.test(item.ref) && short(item.summary, 300)
          && (item.approvedReply === undefined || short(item.approvedReply, 120))))) return null;
    return data;
  } catch {
    return null;
  }
}

export function readLibrary(file: string): Library | null {
  try {
    return parseLibrary(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const libraryCache = new Map<string, { mtimeMs: number; size: number; value: { kind: KnowledgeSourceKind; library: Library | null } }>();

function readCachedLibrary(file: string, kind: "local" | "synthetic"): {
  found: boolean;
  value: { kind: KnowledgeSourceKind; library: Library | null };
} {
  try {
    const st = statSync(file);
    const cached = libraryCache.get(file);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return { found: true, value: cached.value };
    }
    const parsed = parseLibrary(readFileSync(file, "utf8"));
    const value: { kind: KnowledgeSourceKind; library: Library | null } =
      kind === "local"
        ? { kind: parsed ? "local" : "broken_local", library: parsed }
        : { kind: parsed ? "synthetic" : "none", library: parsed };
    libraryCache.set(file, { mtimeMs: st.mtimeMs, size: st.size, value });
    return { found: true, value };
  } catch (error) {
    libraryCache.delete(file);
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return { found: false, value: { kind: "none", library: null } };
    }
    return { found: true, value: { kind: kind === "local" ? "broken_local" : "none", library: null } };
  }
}

export function loadV5Library(root = join(process.cwd(), "data")): {
  kind: KnowledgeSourceKind;
  library: Library | null;
} {
  const local = readCachedLibrary(join(root, "knowledge.local.json"), "local");
  if (local.found) return local.value;
  return readCachedLibrary(join(root, "knowledge.synthetic.json"), "synthetic").value;
}

const library = readLibrary(join(process.cwd(), "data", "knowledge.local.json"));
const normalize = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s/g, "");

export function knowledgeCard(question: string, source = library): ClaimCard {
  return lookup(question, source).card;
}

export interface AnswerEvidence {
  topic: string;
  terms: string[];
  summary: string;
  ref: string;
  approvedReply?: string;
}

export function lookup(question: string, source = library): {
  card: ClaimCard;
  evidence?: AnswerEvidence;
  reason?: "no_match" | "survey_only" | "tie_score" | "knowledge_unavailable" | "policy_restricted";
} {
  const card: ClaimCard = {
    type: "internal_alert", title: "岗位知识参考", badge: "仅理赔岗可见",
    subtitle: "知识库未就绪，请人工核实。", rows: [],
  };
  if (!source) return { card, reason: "knowledge_unavailable" };

  const query = normalize(question);
  const hits = source.topics.map(topic => {
    const terms = topic.terms.filter(term => query.includes(normalize(term)));
    return { topic, terms, score: terms.reduce((sum, term) => sum + term.length, 0) };
  }).filter(hit => hit.score > 0).sort((a, b) => b.score - a.score).slice(0, 2);
  card.subtitle = hits.length ? "找到相关资料。调研仅供参考，个案请由理赔岗核实。"
    : "没有匹配的知识，请向经办人员核实。";
  card.note = "资料版本 " + source.version;
  if (hits.length) {
    const matchedTerms = [...new Set(hits.flatMap(hit => hit.terms))];
    card.rows = [
      { label: "匹配词", value: matchedTerms.join("、") },
      ...hits.flatMap(({ topic }) => topic.refs.map(item => ({
        label: [item.kind === "handbook" ? "手册" : "调研", topic.title, item.ref].join(" · "),
        value: item.summary,
      }))),
    ];
  }
  // 主题白名单按标题批准。重复标题或多份手册不能由数组顺序决定对客依据。
  const best = hits[0];
  if (!best) return { card, reason: "no_match" };
  if (hits[1]?.score === best.score) return { card, reason: "tie_score" };
  const title = normalize(best.topic.title);
  const handbooks = best.topic.refs.filter(item => item.kind === "handbook");
  if (handbooks.length > 1 || source.topics.some(topic => topic !== best.topic && normalize(topic.title) === title)) {
    card.subtitle = "手册依据不唯一或主题重复，请理赔岗核实。";
    return { card, reason: "policy_restricted" };
  }
  const [handbook] = handbooks;
  if (!handbook) return { card, reason: "survey_only" };
  return { card, evidence: {
    topic: best.topic.title, terms: best.terms.slice(0, 4),
    summary: handbook.summary, ref: handbook.ref,
    approvedReply: short(handbook.approvedReply, 120) ? handbook.approvedReply.normalize("NFKC").trim() : undefined,
  } };
}
