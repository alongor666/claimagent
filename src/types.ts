export type Effect = "allow" | "deny" | "escalate" | "require_human";

export type Track = "self_service" | "onsite" | "major" | "handover";

export interface PhotoMeta {
  source: "camera" | "gallery";
  /** 与报案地点的直线距离，单位 km */
  gpsKm?: number;
  takenAt?: string;
}

export interface CaseFacts {
  id: string;
  reportedAt: string;
  estimatedAmount: number;
  hasInjury: boolean;
  customerWantsOnsite: boolean;
  consentSelfService: boolean;
  riskFlags: string[];
  photos?: PhotoMeta[];
  assessmentApproved?: boolean;
  /** 演示用的低碳修复参数，生产数据不应放在事实对象里 */
  demoLowCarbon?: {
    part: "bumper" | "lamp" | "glass";
    damageCm: number;
    replaceQuote: number;
    repairLabor?: number;
  };
}

export interface Decision {
  effect: Effect;
  ruleId: string;
  reason: string;
  track?: Track;
}

export interface LowCarbonResult {
  action: "repair" | "replace";
  ruleId: string;
  reason: string;
  savedAmount?: number;
}
