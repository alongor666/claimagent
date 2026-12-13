import type { CaseFacts, Decision } from "../types";
import { lowCarbonDecision, route } from "../rules/engine";

export interface OrchestrationResult {
  caseId: string;
  decision: Decision;
  steps: string[];
  finance: { preventedLoss: number };
}

/**
 * 最小可用的统筹 Agent 样例：读懂案情 → 分流 → 生成处置步骤。
 * 真实实现会在这里接模型抽取与工具调用；骨架只演示契约与顺序。
 */
export function orchestrate(facts: CaseFacts): OrchestrationResult {
  const decision = route(facts);
  const steps: string[] = [];

  switch (decision.track) {
    case "self_service":
      steps.push("推送短信/群自助拍照卡片", "影像五维防伪校验", "OCR + SOP 预检");
      break;
    case "onsite":
      steps.push("派专职查勘或合规代查勘", "14 类风险脚本取照", "3h 留痕 / 18h 督办");
      break;
    case "major":
      steps.push("锁定重案轨", "先报后审再立案", "抵场 30min 首传并建一案一群");
      break;
    default:
      steps.push("转人工确认服务方式");
  }

  let preventedLoss = 0;
  if (facts.demoLowCarbon) {
    const r = lowCarbonDecision(facts.demoLowCarbon);
    if (r.action === "repair") preventedLoss += r.savedAmount ?? 0;
  }

  return { caseId: facts.id, decision, steps, finance: { preventedLoss } };
}
