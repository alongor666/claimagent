import type { reconcileCustomerExperience } from "./customer-experience";

type Report = ReturnType<typeof reconcileCustomerExperience>;
export type ImprovementScope = Record<string, {
  caseType: string;
  responsibleRole: string;
  sends?: Record<number, string>;
}>;
type Period = { report: Report; scope: ImprovementScope };

function evidenceFor({ report, scope }: Period) {
  let invalid = false;
  const pairs: string[] = [];
  const evidence = report.cases.flatMap(row => {
    const declared = Object.hasOwn(scope, row.id) ? scope[row.id] : undefined;
    if (!declared?.caseType.trim() || !declared.responsibleRole.trim()) invalid = true;
    pairs.push(JSON.stringify([row.id, declared?.caseType, declared?.responsibleRole]));
    const used = new Set<string>();
    return row.service.promises.flatMap(item => {
      const eligible = item.dueAt <= report.asOf || item.sentAt !== null;
      const onTime = item.sentAt !== null && item.sentAt <= item.dueAt;
      const sentId = declared?.sends?.[item.dueAt];
      if (!Number.isSafeInteger(item.dueAt) || item.dueAt < 0 || item.eligible !== eligible || item.onTime !== onTime) invalid = true;
      if (item.sentAt !== null) {
        const found = row.feedback.filter(entry => entry.sent.id === sentId && entry.sent.at === item.sentAt);
        if (!sentId || found.length !== 1 || used.has(sentId) || !Number.isSafeInteger(item.sentAt) ||
            item.sentAt < 0 || item.sentAt > report.asOf) invalid = true;
        if (sentId) used.add(sentId);
      } else if (sentId) invalid = true;
      return eligible ? [{ caseId: row.id, caseType: declared?.caseType, responsibleRole: declared?.responsibleRole,
        dueAt: item.dueAt, sentAt: item.sentAt, sendEvidenceId: sentId ?? null, onTime }] : [];
    });
  });
  return { evidence, invalid, pairs: pairs.sort() };
}

type Evidence = ReturnType<typeof evidenceFor>["evidence"];
const scopedKeys = (promises: Evidence) => promises.map(item => JSON.stringify([item.caseId, item.dueAt])).sort();
const aligned = (left: string[], right: string[]) => left.length === right.length &&
  new Set(left).size === left.length && left.every((key, index) => key === right[index]);
const supportedBy = (summary: Report["totals"]["timelyPromise"], evidence: Evidence) =>
  summary.denominator === evidence.length && summary.numerator === evidence.filter(item => item.onTime).length &&
  summary.ratio === (summary.denominator ? summary.numerator / summary.denominator : null);

/** 仅用于同指标、同相对观察窗口且能逐案配对的合成整改演练。 */
export function reviewPromiseImprovement(before: Period, after: Period, goal: {
  responsibleRole: string; action: string; targetBasisPoints: number;
}) {
  if (before.report.synthetic !== true || after.report.synthetic !== true || !goal.responsibleRole.trim() || !goal.action.trim() ||
      !Number.isInteger(goal.targetBasisPoints) || goal.targetBasisPoints < 0 || goal.targetBasisPoints > 10_000) {
    throw new Error("合成整改目标无效");
  }
  const baseline = before.report.totals.timelyPromise;
  const observed = after.report.totals.timelyPromise;
  const previous = evidenceFor(before);
  const current = evidenceFor(after);
  const reasons = [
    ...(before.report.batch === after.report.batch ? ["基线与复验应为各自的合成批次"] : []),
    ...(before.report.asOf !== after.report.asOf ? ["相对观察窗口不一致"] : []),
    ...(!baseline.denominator || !observed.denominator ? ["缺少可计算分母"] : []),
    ...(!aligned(previous.pairs, current.pairs) ? ["两期案型或服务角色不一致"] : []),
    ...(!aligned(scopedKeys(previous.evidence), scopedKeys(current.evidence)) ? ["案件和承诺时限无法逐项配对"] : []),
    ...(previous.invalid || current.invalid ? ["承诺状态或独立发送回执无法核实"] : []),
    ...(!supportedBy(baseline, previous.evidence) || !supportedBy(observed, current.evidence) ? ["汇总与逐案证据不一致"] : []),
  ];
  // 用整数交叉相乘判断百分点门槛，避免边界由浮点舍入决定。
  const difference = observed.numerator * baseline.denominator - baseline.numerator * observed.denominator;
  const denominator = observed.denominator * baseline.denominator;
  const canConclude = reasons.length === 0;
  return {
    synthetic: true, metric: "按约反馈率", goal,
    baseline: { batch: before.report.batch, asOf: before.report.asOf, ...baseline, evidence: previous.evidence },
    review: { batch: after.report.batch, asOf: after.report.asOf, ...observed, evidence: current.evidence },
    differencePercentagePoints: canConclude ? difference * 100 / denominator : null,
    outcome: !canConclude ? "待取证" : difference * 10_000 >= goal.targetBasisPoints * denominator ? "达标" : "未达标",
    reasons,
  };
}
