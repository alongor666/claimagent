import { el } from "./client.js";

export const stages = ["报案", "入群接待", "查勘", "定损", "核损", "赔付结案", "回访"];

const dateTime = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "numeric", day: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const milestones = new Set([
  "reported", "joined", "firstReply", "safety", "rescueDone", "onsite", "photo",
  "photoConfirmed", "plan", "assessment", "returned", "reviewReturned", "clientSupply",
  "approved", "bill", "paymentApproved", "payout", "receipt", "closed", "good", "low", "feedback", "supervisorFeedback",
]);
const supportActions = new Set(["human", "billReview"]);

function section(title) {
  const node = el("section", "case-info__card");
  node.append(el("h3", "", title));
  return node;
}

function details(rows) {
  const list = el("dl", "case-info__details");
  for (const [label, value] of rows) {
    const row = el("div", "case-info__detail");
    const description = el("dd");
    description.append(value);
    row.append(el("dt", "", label), description);
    list.append(row);
  }
  return list;
}

function eventTime(event) {
  const timestamp = new Date(event.at);
  const time = el("time", "", dateTime.format(timestamp));
  time.dateTime = timestamp.toISOString();
  return time;
}

function serviceState(state, events) {
  if (state.assigned) {
    return events.some(event => event.key === "humanReply")
      ? `${state.assigned}已接手并回复`
      : `${state.assigned}已接手，等待回复`;
  }
  if (state.handover) return "已请求人工服务，等待工作人员接手";
  return state.joined ? "AI 理赔管家正在值守" : "客户入群后由AI 理赔管家接待";
}

export function caseInfo(state, role) {
  const content = el("div", "sheet-content case-info");
  const events = state.events;
  const reported = events.find(event => event.key === "reported");
  const latest = events.findLast(event => milestones.has(event.key));
  const followup = state.stage === stages.length;
  const followupDone = followup && state.feedback === "closed";
  const followupWaiting = followup && !state.feedback;

  const summary = section("案件概况");
  const fields = [
    ["案件编号", state.caseId],
    ["演练场景", state.title],
    ["客户联系", state.joined ? "客户已加入专属群" : "等待客户加入专属群"],
  ];
  if (reported) fields.push(["报案受理", eventTime(reported)]);
  fields.push(["报案情况", state.reportLine]);
  summary.append(details(fields));

  const progress = section("办理进度");
  const steps = el("ol", "case-info__steps");
  for (const [index, label] of stages.entries()) {
    const stage = index + 1;
    const completed = stage < state.stage || (stage === state.stage && followupDone);
    const active = stage === state.stage && !followupDone;
    const inProgress = active && !followupWaiting;
    const status = completed ? "已完成" : inProgress ? "进行中" : "待处理";
    const tone = completed ? "complete" : inProgress ? "active" : "pending";
    const row = el("li", "case-info__step");
    if (active) row.setAttribute("aria-current", "step");
    row.append(el("span", "", label), el("span", `case-info__status case-info__status--${tone}`, status));
    steps.append(row);
  }
  progress.append(steps);

  const current = section("当前办理");
  const actions = state.role === role
    ? state.actions.filter(action => !supportActions.has(action.id)).map(action => action.label)
    : [];
  const status = followup
    ? followupDone ? "已结案，回访已完成"
      : followupWaiting ? "已结案，等待回访反馈" : "已结案，回访问题处理中"
    : stages[state.stage - 1];
  const currentFields = [["当前状态", status]];
  if (latest) {
    const activity = el("span", "case-info__activity");
    activity.append(el("span", "", latest.label), eventTime(latest));
    currentFields.push(["最近进展", activity]);
  }
  if (!followupDone && actions.length) currentFields.push(["可办理", actions.join("、")]);
  else if (state.joined && !followupDone && !state.handover) {
    currentFields.push(["下一步", role === "adjuster" ? "等待客户操作或新消息" : "等待工作人员在群内更新"]);
  }
  current.append(details(currentFields));

  const service = section("服务状态");
  service.append(el("p", "case-info__service", serviceState(state, events)));
  content.append(summary, current, service, progress);
  return content;
}
