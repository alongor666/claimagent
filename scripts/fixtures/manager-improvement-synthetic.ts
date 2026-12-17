import type { ImprovementScope } from "../../src/learning/manager-improvement";

const types = ["资料补充", "资料补充", "赔款查询", "自主反馈", "资料补充", "人工交接", "查勘维修", "体验反馈", "基础理赔", "资料补充"];
const sends: Record<string, Record<number, string>> = {
  "SYN-01": { 65_000: "合成发送-01" },
  "SYN-02": { 70_000: "合成发送-02" },
  "SYN-05": { 95_000: "合成发送-05" },
};

export const improvementScope: ImprovementScope = Object.fromEntries(types.map((caseType, index) => {
  const caseId = `SYN-${String(index + 1).padStart(2, "0")}`;
  return [caseId, { caseType, responsibleRole: "专属理赔顾问", sends: sends[caseId] }];
}));
