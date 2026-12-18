import { el } from "./client.js";
import { cases, demandSummary, measure, measures } from "./manager-data.js";

const byId = id => document.getElementById(id);
const content = (id, value) => { byId(id).textContent = value; };

const resultText = ({ eligible, passed }) => eligible.length ? passed.length + " / " + eligible.length : "暂无样本";

function pickCase(item) {
  content("detail-title", item.id + " 群 · " + item.title);
  content("question", item.customer);
  content("case-needs", item.needs.map(n => n.label + (n.repeats ? "（追问 " + n.repeats + " 次）" : "")).join(" · "));
  content("responsibility", "负责岗位 · " + item.owner + "　进展 · " + item.blocker);
  content("reply", item.replyText);
  content("evidence", item.evidence);
  content("finding", item.finding);
  content("change", item.change);
  const events = [
    item.request + " 秒 · 请求转人工",
    item.claim === null ? "顾问待认领" : item.claim + " 秒 · 顾问已认领",
    item.reply === null ? "尚无有效回应" : item.reply + " 秒 · 顾问明确处理安排",
    ...(item.promise ? [
      item.promise.sent === null ? "未发送反馈" : item.promise.sent + " 秒 · 已发送反馈",
      item.promise.due + " 秒 · 反馈承诺到期",
    ] : ["暂无反馈承诺"]),
    item.action,
    item.followup,
    item.age + " 秒 · 样本观察截止（从入群时计算）",
  ];
  byId("timeline").replaceChildren(...events.map(text => el("li", "", text)));
  for (const choice of document.querySelectorAll("#case-list button, #queue button")) {
    choice.setAttribute("aria-pressed", String(choice.dataset.caseId === item.id));
  }
}

function pickMeasure(key) {
  const m = measures[key];
  const { eligible, passed } = measure(cases, key);
  for (const choice of byId("measures").querySelectorAll("button")) {
    choice.setAttribute("aria-pressed", String(choice.dataset.measure === key));
  }
  content("measure-title", m.label + " · " + resultText({ eligible, passed }));
  content("scope", m.scope);
  const ordered = [...eligible, ...cases.filter(c => !eligible.includes(c))];
  byId("case-list").replaceChildren(...ordered.map(item => {
    const state = passed.includes(item) ? "已达成" : eligible.includes(item) ? "待复盘" : "未纳入分母";
    const choice = el("button", "", item.id + " 群 · " + state);
    choice.dataset.caseId = item.id;
    choice.type = "button";
    choice.onclick = () => pickCase(item);
    return choice;
  }));
  const first = eligible.find(item => !passed.includes(item)) ?? ordered[0];
  if (first) pickCase(first);
}

for (const [key, m] of Object.entries(measures)) {
  const { eligible, passed } = measure(cases, key);
  const button = el("button");
  button.type = "button";
  button.dataset.measure = key;
  button.append(el("span", "", m.label), el("strong", eligible.length ? "" : "measure-empty", resultText({ eligible, passed })));
  button.onclick = () => pickMeasure(key);
  byId("measures").append(button);
}

for (const item of cases.filter(c => c.reply === null)) {
  const button = el("button", "", item.id + " 群 · " + item.blocker + " · 已等待 " + (item.age - item.request) + " 秒");
  button.type = "button";
  button.dataset.caseId = item.id;
  button.onclick = () => pickCase(item);
  byId("queue").append(button);
}

for (const group of demandSummary(cases)) {
  const row = el("tr");
  for (const [i, value] of [group.label, group.cases.size + " / " + cases.length, group.count, group.repeats, group.open].entries()) {
    const cell = el(i === 0 ? "th" : "td", "", String(value));
    if (i === 0) cell.scope = "row";
    row.append(cell);
  }
  byId("demand").append(row);
}
const candidate = cases[0];
content("candidate", candidate.replyText);
content("candidate-action", candidate.action);
pickMeasure("response");
