import type { reconcileCustomerExperience } from "./customer-experience";

type Report = ReturnType<typeof reconcileCustomerExperience>;
type PromiseProof = Report["cases"][number]["service"]["promises"][number] & { caseId: string };

function eligiblePromises(report: Report) {
  return report.cases.flatMap(row => row.service.promises.filter(item => item.eligible)
    .map(item => ({ caseId: row.id, ...item })));
}

function scopedKeys(promises: PromiseProof[]) {
  return promises.map(item => JSON.stringify([item.caseId, item.dueAt])).sort();
}

const aligned = (left: string[], right: string[]) => left.length === right.length &&
  new Set(left).size === left.length && left.every((key, index) => key === right[index]);

const supportedBy = (summary: Report["totals"]["timelyPromise"], evidence: PromiseProof[]) =>
  summary.denominator === evidence.length && summary.numerator === evidence.filter(item => item.onTime).length;

/** 仅用于同指标、同相对观察窗口且能逐案配对的合成整改演练。 */
export function reviewPromiseImprovement(before: Report, after: Report, goal: {
  responsibleRole: string; action: string; targetBasisPoints: number;
}) {
  if (before.synthetic !== true || after.synthetic !== true || !goal.responsibleRole.trim() || !goal.action.trim() ||
      !Number.isInteger(goal.targetBasisPoints) || goal.targetBasisPoints < 0 || goal.targetBasisPoints > 10_000) {
    throw new Error("合成整改目标无效");
  }
  const baseline = before.totals.timelyPromise;
  const observed = after.totals.timelyPromise;
  const previous = eligiblePromises(before);
  const current = eligiblePromises(after);
  const sameCases = aligned(before.cases.map(row => row.id).sort(), after.cases.map(row => row.id).sort());
  const reasons = [
    ...(before.batch === after.batch ? ["基线与复验应为各自的合成批次"] : []),
    ...(before.asOf !== after.asOf ? ["相对观察窗口不一致"] : []),
    ...(!baseline.denominator || !observed.denominator ? ["缺少可计算分母"] : []),
    ...(!sameCases || !aligned(scopedKeys(previous), scopedKeys(current)) ? ["案件和承诺时限无法逐项配对"] : []),
    ...(!supportedBy(baseline, previous) || !supportedBy(observed, current) ? ["汇总与逐案证据不一致"] : []),
  ];
  // 用整数交叉相乘判断百分点门槛，避免边界由浮点舍入决定。
  const difference = observed.numerator * baseline.denominator - baseline.numerator * observed.denominator;
  const denominator = observed.denominator * baseline.denominator;
  const canConclude = reasons.length === 0;
  return {
    synthetic: true, metric: "按约反馈率", goal,
    baseline: { batch: before.batch, asOf: before.asOf, ...baseline, evidence: previous },
    review: { batch: after.batch, asOf: after.asOf, ...observed, evidence: current },
    differencePercentagePoints: canConclude ? difference * 100 / denominator : null,
    outcome: !canConclude ? "待取证" : difference * 10_000 >= goal.targetBasisPoints * denominator ? "达标" : "未达标",
    reasons,
  };
}
