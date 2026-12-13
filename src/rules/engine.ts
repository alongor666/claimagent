import { loadThresholds } from "../config";
import type { CaseFacts, Decision, LowCarbonResult, PhotoMeta } from "../types";

/**
 * 行业参考默认值。生产使用前必须由业务与合规重新校准。
 * 启动时按配置加载已实现的参数，未指定的参数沿用下列默认值。
 */
export const THRESHOLDS = {
  selfServiceStartHour: 6,
  selfServiceEndHour: 22,
  smallClaim: 5000,
  majorCase: 10000,
  injuryMajor: 30000,
  videoFuseMinutes: 20,
  l1Hours: 3,
  l2Hours: 18,
  l3Hours: 24,
  gpsDeviationKm: 1.0,
  bumperCrackCm: 10,
  acceptanceOnsiteAbove: 50000,
} as const;

const limits = loadThresholds(THRESHOLDS);

/** 业务时区固定，避免在 UTC 的 CI / 服务器上把日间误判为夜间。 */
export const BUSINESS_TIMEZONE = process.env.BUSINESS_TIMEZONE ?? "Asia/Shanghai";

export function hourInTimeZone(iso: string, timeZone = BUSINESS_TIMEZONE): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  return Number(parts.find((p) => p.type === "hour")?.value ?? "0");
}

export function isNight(iso: string): boolean {
  const hour = hourInTimeZone(iso);
  return hour < limits.selfServiceStartHour || hour >= limits.selfServiceEndHour;
}

/**
 * 动态路径分流闸（D9）。
 * 优先级：重案 > 强制现场 > 自助 > 转人工。
 */
export function route(facts: CaseFacts): Decision {
  const isMajor =
    facts.estimatedAmount >= limits.majorCase ||
    (facts.hasInjury && facts.estimatedAmount >= limits.injuryMajor) ||
    facts.riskFlags.includes("major_case");

  if (isMajor) {
    return {
      effect: "allow",
      ruleId: "R5_MAJOR_CASE",
      reason: "达到重案门槛，进入分级管控轨：强制现场 + 先报后审",
      track: "major",
    };
  }

  const forcedOnsite =
    isNight(facts.reportedAt) ||
    facts.customerWantsOnsite ||
    facts.hasInjury ||
    facts.estimatedAmount > limits.smallClaim ||
    facts.riskFlags.length > 0;

  if (forcedOnsite) {
    return {
      effect: "allow",
      ruleId: "D9_FORCED_ONSITE",
      reason: "命中夜间 / 客户要求到场 / 涉人伤 / 超小额门槛 / 风险红旗，强制现场查勘",
      track: "onsite",
    };
  }

  if (facts.consentSelfService) {
    return {
      effect: "allow",
      ruleId: "D9_SELF_SERVICE",
      reason: "四重条件全部满足，放行极速自助/视频快处轨",
      track: "self_service",
    };
  }

  return {
    effect: "require_human",
    ruleId: "D9_NEED_CONSENT",
    reason: "客户未明确同意线上自助，转人工确认服务方式",
    track: "handover",
  };
}

/** R4：核损终审通过前，禁止生成/推送正式电子定损单。 */
export function checkAssessmentLock(assessmentApproved: boolean): Decision {
  if (!assessmentApproved) {
    return {
      effect: "deny",
      ruleId: "R4_ASSESSMENT_LOCK",
      reason: "核损未通过，禁止生成或推送正式电子定损单",
    };
  }
  return { effect: "allow", ruleId: "R4_ASSESSMENT_LOCK", reason: "核损已通过，可下发正式定损单" };
}

/** R3：验收人与定损人必须是不同的人。 */
export function checkAcceptance(
  lossAssessorId: string,
  acceptorId: string,
  amount: number,
  onsite = false,
): Decision {
  if (lossAssessorId === acceptorId) {
    return {
      effect: "deny",
      ruleId: "R3_ACCEPTANCE_SEPARATION",
      reason: "验收人不得与定损人相同",
    };
  }
  if (amount >= limits.acceptanceOnsiteAbove && !onsite) {
    return {
      effect: "require_human",
      ruleId: "R3_ONSITE_ACCEPTANCE",
      reason: "高价值案件必须现场验收",
    };
  }
  return { effect: "allow", ruleId: "R3_ACCEPTANCE_SEPARATION", reason: "回避校验通过" };
}

/** R8：影像五维防伪的最小实现（来源 / GPS）。 */
export function checkPhoto(photo: PhotoMeta): Decision {
  if (photo.source === "gallery") {
    return {
      effect: "deny",
      ruleId: "R8_IMAGE_SOURCE",
      reason: "相册导入的影像不可作为查勘证据，必须实时拍摄",
    };
  }
  if (photo.gpsKm !== undefined && photo.gpsKm > limits.gpsDeviationKm) {
    return {
      effect: "escalate",
      ruleId: "R8_GPS_DEVIATION",
      reason: `拍摄地点偏离报案地点 ${photo.gpsKm.toFixed(1)}km，转人工复核`,
    };
  }
  return { effect: "allow", ruleId: "R8_IMAGE_SOURCE", reason: "影像来源与位置校验通过" };
}

/** R9：低碳修复物理阈值（示例：保险杠开裂）。 */
export function lowCarbonDecision(input: {
  part: "bumper" | "lamp" | "glass";
  damageCm: number;
  replaceQuote: number;
  repairLabor?: number;
}): LowCarbonResult {
  const thresholdCm =
    input.part === "bumper" ? limits.bumperCrackCm : input.part === "glass" ? 2 : 0.1;

  if (input.damageCm <= thresholdCm) {
    const labor = input.repairLabor ?? Math.round(input.replaceQuote * 0.23);
    return {
      action: "repair",
      ruleId: "R9_LOW_CARBON",
      reason: `损伤 ${input.damageCm}cm 未超过可修阈值 ${thresholdCm}cm，强制修复`,
      savedAmount: Math.max(0, input.replaceQuote - labor),
    };
  }

  return {
    action: "replace",
    ruleId: "R9_LOW_CARBON",
    reason: `损伤 ${input.damageCm}cm 超过可修阈值，允许更换（须附《无法修复证明》）`,
  };
}

/** 三级熔断：3h / 18h / 24h。 */
export function fuseLevel(hours: number): "none" | "L1" | "L2" | "L3" {
  if (hours >= limits.l3Hours) return "L3";
  if (hours >= limits.l2Hours) return "L2";
  if (hours >= limits.l1Hours) return "L1";
  return "none";
}
