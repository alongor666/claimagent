import type { CustomerNeed } from "../src/learning/customer-needs";
import type { reconcileCustomerExperience } from "../src/learning/customer-experience";

type Report = ReturnType<typeof reconcileCustomerExperience>;
type CaseRow = Report["cases"][number];
type Rate = Report["totals"]["feedbackRead"];

const labels: Record<CustomerNeed, string> = {
  progress: "案件进度", materials: "补传材料", payment: "赔款与账单", inspection: "查勘与定损",
  repair: "维修安排", follow_up: "联系与跟进", complaint: "投诉", injury: "人伤", handoff: "转人工",
};
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const number = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const seconds = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 3 });
const entities: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value: string) => value.replace(/[&<>"']/g, character => entities[character]);
const time = (at: number) => `${seconds.format(at / 1000)} 秒`;
const proof = ({ id, at }: { id: string; at: number }) => `${escape(id)} · ${time(at)}`;
const list = (items: string[], empty: string) => items.length
  ? `<ul>${items.map(item => `<li>${item}</li>`).join("")}</ul>` : `<p class="muted">${empty}</p>`;
const rate = ({ numerator, denominator, ratio }: Rate) => ratio === null
  ? `${numerator}/${denominator} · 暂无分母` : `${numerator}/${denominator} · ${percent.format(ratio)}`;

function caseDetails(row: CaseRow, dimensions: Report["totals"]["dimensions"]) {
  const observations = row.needObservation.map(proof);
  const needs = row.needs.map(item => {
    const evidence = item.evidence.map(({ eventId, at }) => proof({ id: eventId, at })).join("；");
    const status = item.status === "open" ? "待办" : "已办结";
    return `<strong>${labels[item.label]}</strong> · ${status} · 追问 ${item.followUps} 次 · 重开 ${item.reopens} 次<div class="muted">${evidence}</div>`;
  });
  const observed = observations.length === 0 ? "暂无客户观察证据" : `有 ${observations.length} 条客户观察`;
  const { service } = row;
  const handoff = ([
    ["请求人工", service.requestedAt], ["顾问认领", service.claimedAt], ["首次有效回应", service.firstReplyAt],
  ] as const).flatMap(([label, at]) => at === null ? [] : [`${label} · ${time(at)}`]);
  const promises = service.promises.map(item => {
    const sent = item.sentAt === null ? "暂无发送回执" : `已发 · ${time(item.sentAt)}`;
    const result = item.eligible ? (item.onTime ? "按约" : "未按约") : "未到期";
    return `反馈期限 ${time(item.dueAt)} · ${sent} · ${result}`;
  });
  const feedback = row.feedback.map(item => `已发送 ${proof(item.sent)}${item.read
    ? `；客户已读 ${proof(item.read)}` : "；暂无逐条已读回执"}`);
  const survey = row.surveyEligibility.map(item => {
    const delivered = row.invitations.filter(invitation => invitation.eligibleId === item.id).map(proof);
    return `具备邀评资格 ${proof(item)}${delivered.length ? `；已触达 ${delivered.join("；")}` : "；暂无邀评触达回执"}`;
  });
  const rating = row.rating;
  const score = rating ? `<p>${rating.invitation === null ? "自主评分" : `邀评后评分（关联 ${escape(rating.invitation)}）`} · ${proof(rating)}</p>
  <p>${dimensions.map(({ label }, index) => `${escape(label)} ${rating.scores[index]} 分`).join(" · ")}</p>`
    : `<p class="muted">${row.missing.invitedRating ? "已触达，暂无关联评分" : "暂无评分回执"}</p>`;

  return `<details><summary><strong>${escape(row.id)}</strong><span>${observed} · ${needs.length} 项需求</span></summary>
  <div class="details-grid">
    <section><h3>诉求和证据</h3>${list(needs, observations.length ? "暂无可归类的需求" : "暂无客户观察证据")}
      ${observations.length ? `<p class="muted">客户观察 ${observations.join("；")}</p>` : ""}</section>
    <section><h3>办理和承诺</h3>${service.simulated ? '<p class="muted">代演单列，不计入真人有效回应。</p>' : ""}
      ${list(handoff, "暂无人工交接记录")}${list(promises, "暂无承诺记录")}</section>
    <section><h3>发送、邀评和评分</h3>${list(feedback, "暂无反馈发送记录")}${list(survey, "暂无邀评资格证据")}${score}
      ${rating?.invitation === null && row.missing.invitedRating ? '<p class="muted">本案另有已触达邀评，暂无关联评分。</p>' : ""}</section>
  </div></details>`;
}

export function renderCustomerExperience(report: Report) {
  const { cases, totals } = report;
  const metrics = [
    ["客户观察覆盖", totals.needCoverage], ["及时有效回应", totals.timelyResponse], ["按约反馈", totals.timelyPromise],
    ["逐条消息已读", totals.feedbackRead], ["邀评触达", totals.invitationDelivery], ["邀评后评分", totals.invitedRating],
  ] as const;
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>理赔体验证据核对 · 合成预览</title>
<style>
:root{color-scheme:light;font:16px/1.55 system-ui,sans-serif;color:#122d29;background:#eef4f1}
*{box-sizing:border-box}body{margin:0}main{max-width:68rem;margin:auto;padding:2rem 1rem 3rem}
h1,h2,h3,p{margin:0 0 .55rem}h1{font-size:clamp(1.7rem,4vw,2.55rem);line-height:1.15}h2{font-size:1.2rem}h3{font-size:1rem}
section{min-width:0}.muted{color:#4e625d}.lead{margin-bottom:1.3rem}.panel,details{background:white;border:1px solid #cadbd4;border-radius:.85rem;padding:1rem;margin-bottom:1rem}
.metrics,.scores{display:grid;gap:.65rem;grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr));padding:0;margin:.5rem 0;list-style:none}
.metrics li,.scores li{background:#ecf5ef;border-radius:.5rem;padding:.65rem;overflow-wrap:anywhere}.metrics strong,.scores strong{display:block;font-variant-numeric:tabular-nums}
.demand-list{list-style:none;margin:0;padding:0}.demand-list li{padding:.35rem 0;border-bottom:1px solid #e1e9e4;overflow-wrap:anywhere}
summary{cursor:pointer;overflow-wrap:anywhere}summary span{display:inline-block;margin-left:.65rem;color:#4e625d}summary:focus-visible{outline:3px solid #185b49;outline-offset:.3rem}
.details-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,16rem),1fr));gap:1rem;margin-top:1rem}
.details-grid section{border-top:1px solid #cadbd4;padding-top:.7rem;overflow-wrap:anywhere}.details-grid ul{padding-left:1.15rem;margin:.25rem 0 .65rem}
</style></head><body><main>
<header class="lead"><h1>理赔体验证据核对</h1><p class="muted">合成评审样本 · ${escape(report.batch)} · 截至批次开始后 ${time(report.asOf)} · ${cases.length} 个案件</p>
<p class="muted">实时经理数据未接入。逐案「暂无回执」指该合成案件在截止时缺少对应证据。</p></header>
<section class="panel" aria-labelledby="overview"><h2 id="overview">指标与样本</h2><ul class="metrics">${metrics.map(([label, value]) => `<li>${label}<strong>${rate(value)}</strong></li>`).join("")}</ul>
<ul class="scores">${totals.dimensions.map(item => `<li>${escape(item.label)} · ${item.valid} 份<strong>${item.mean === null ? "暂无评分" : `${number.format(item.mean)} / 5`}</strong></li>`).join("")}</ul>
<p class="muted">另有 ${totals.unsolicitedRatings} 份自主评分，计入四项体验评分。</p></section>
<section class="panel" aria-labelledby="demands"><h2 id="demands">需求分布</h2><ul class="demand-list">${totals.needs.map(item => `<li>${labels[item.label]} · ${rate(item.cases)} · ${item.demands} 项需求 · 追问 ${item.followUps} · 重开 ${item.reopens}</li>`).join("")}</ul></section>
<section aria-labelledby="cases"><h2 id="cases">逐案查看证据</h2>${cases.map(row => caseDetails(row, totals.dimensions)).join("")}</section>
</main></body></html>`;
}
