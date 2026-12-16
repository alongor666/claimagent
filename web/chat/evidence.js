import { el } from "./client.js";

const ROLE_ADJUSTER = "adjuster";
const KNOWLEDGE_TITLE = "岗位知识参考";
const RULE_TITLE = "群内规则执行";

export function isReference(message) {
  return message.visibility === "internal" && [KNOWLEDGE_TITLE, RULE_TITLE].includes(message.card?.title);
}

function records(items, render) {
  const list = el("div", "evidence-list");
  list.append(render(items[0]));
  if (items.length > 1) {
    const history = el("details", "evidence-history");
    history.append(el("summary", "", "查看此前 " + (items.length - 1) + " 条记录"));
    for (const item of items.slice(1)) history.append(render(item));
    list.append(history);
  }
  return list;
}

function timeLabel(value) {
  if (!Number.isFinite(value)) return "时间未提供";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "时间未提供" : new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).format(date);
}

function referenceCard(message) {
  const card = message.card;
  const item = el("article", "evidence-card evidence-card--knowledge");
  const heading = el("div", "evidence-card__heading");
  heading.append(el("strong", "", card.title), el("time", "", timeLabel(message.createdAt)));
  item.append(heading);
  if (card.subtitle) item.append(el("p", "evidence-card__summary", card.subtitle));

  for (const row of card.rows || []) {
    const label = String(row.label || "");
    const isKeyword = label === "匹配词" || label === "关键词";
    const kind = label.startsWith("手册") ? "手册参考" : label.startsWith("调研") ? "调研参考" : "知识参考";
    const entry = el("section", `evidence-reference${isKeyword ? " evidence-reference--keywords" : ""}`);
    entry.append(el("span", "evidence-reference__kind", isKeyword ? "命中关键词" : kind));
    if (label && !isKeyword) entry.append(el("strong", "evidence-reference__source", label));
    entry.append(el("p", "", row.value || ""));
    item.append(entry);
  }
  if (card.note) item.append(el("small", "evidence-card__note", card.note));
  return item;
}

function ruleCard(message) {
  const card = message.card;
  const item = el("article", "evidence-card evidence-card--event");
  const heading = el("div", "evidence-card__heading");
  heading.append(el("strong", "", card.title), el("time", "", timeLabel(message.createdAt)));
  item.append(heading);
  const rows = Array.isArray(card.rows) ? card.rows : [];
  for (const row of rows) {
    const detail = el("section", "evidence-rule-row");
    detail.append(el("span", "evidence-reference__kind", row.label || "规则记录"));
    detail.append(el("p", "", row.value || ""));
    item.append(detail);
  }
  return item;
}

export function renderEvidence(state, role) {
  if (role !== ROLE_ADJUSTER) return null;

  const panel = el("aside", "evidence-panel");
  panel.setAttribute("aria-label", "理赔岗知识与规则证据");
  panel.append(el("p", "evidence-panel__visibility", "仅理赔岗可见"));

  const messages = Array.isArray(state?.messages) ? state.messages : [];
  const newestFirst = [...messages].reverse();
  const knowledge = newestFirst
    .filter(message => message.visibility === "internal" && message.card?.title === KNOWLEDGE_TITLE)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const knowledgeSection = el("section", "evidence-section");
  knowledgeSection.append(el("h2", "", "知识库参考"));
  knowledgeSection.append(el("p", "evidence-section__hint", "手册供核对，调研只作参考。请结合本案确认。"));
  if (knowledge.length) {
    knowledgeSection.append(records(knowledge, referenceCard));
  } else {
    knowledgeSection.append(el("p", "evidence-empty", "当前没有知识库检索记录。"));
  }
  panel.append(knowledgeSection);

  const rules = newestFirst
    .filter(message => message.visibility === "internal" && message.card?.title === RULE_TITLE)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const eventSection = el("section", "evidence-section");
  eventSection.append(el("h2", "", "规则命中记录"));
  eventSection.append(el("p", "evidence-section__hint", "按执行时间倒序列出，规则记录与知识检索分别更新。"));
  if (rules.length) {
    eventSection.append(records(rules, ruleCard));
  } else {
    eventSection.append(el("p", "evidence-empty", "暂无规则执行记录。"));
  }
  panel.append(eventSection);
  return panel;
}
