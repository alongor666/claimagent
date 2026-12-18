import { readFileSync } from "node:fs";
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

export function loadV5Library(root = join(process.cwd(), "data")): {
  kind: KnowledgeSourceKind;
  library: Library | null;
} {
  try {
    const local = parseLibrary(readFileSync(join(root, "knowledge.local.json"), "utf8"));
    return { kind: local ? "local" : "broken_local", library: local };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") return { kind: "broken_local", library: null };
  }
  const synthetic = readLibrary(join(root, "knowledge.synthetic.json"));
  return { kind: synthetic ? "synthetic" : "none", library: synthetic };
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
  reason?: "no_match" | "survey_only" | "tie_score" | "knowledge_unavailable";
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
  // 只把排名第一的主题交给模型。只有调研或主题并列时，留给理赔岗判断。
  const best = hits[0];
  const handbook = best?.topic.refs.find(item => item.kind === "handbook");
  if (!best) return { card, reason: "no_match" };
  if (hits[1]?.score === best.score) return { card, reason: "tie_score" };
  if (!handbook) return { card, reason: "survey_only" };
  return { card, evidence: {
    topic: best.topic.title, terms: best.terms.slice(0, 4),
    summary: handbook.summary, ref: handbook.ref,
    approvedReply: short(handbook.approvedReply, 120) ? handbook.approvedReply.normalize("NFKC").trim() : undefined,
  } };
}
