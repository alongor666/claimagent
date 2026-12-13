import { readFileSync } from "node:fs";
import { parse } from "yaml";
import type { THRESHOLDS } from "./rules/engine";

type Limits = Record<keyof typeof THRESHOLDS, number>;

/** 只读已实现的规则参数。未配置沿用默认值，显式错误在启动时报告。 */
export function loadThresholds(defaults: Limits): Limits {
  const file = process.env.CLAIMAGENT_CONFIG;
  if (!file) return defaults;
  const config: unknown = parse(readFileSync(file, "utf8"), { prettyErrors: false });
  function value(path: string): unknown {
    let node = config;
    for (const part of path.split(".")) {
      if (!node || typeof node !== "object" || Array.isArray(node)) {
        throw new Error("配置层级错误 " + path);
      }
      if (!Object.hasOwn(node, part)) return undefined;
      node = (node as Record<string, unknown>)[part];
    }
    return node;
  }

  const limits = { ...defaults };
  function positive(key: keyof Limits, path: string) {
    const n = value(path);
    if (n === undefined) return;
    if (typeof n !== "number" || !Number.isFinite(n) || n <= 0) {
      throw new Error("配置须为正数 " + path);
    }
    limits[key] = n;
  }
  function hour(key: keyof Limits, path: string) {
    const time = value(path);
    if (time === undefined) return;
    if (typeof time !== "string" || !/^([01]\d|2[0-3]):00$/.test(time)) {
      throw new Error("配置须为整点 HH:00 " + path);
    }
    limits[key] = Number(time.slice(0, 2));
  }

  hour("selfServiceStartHour", "routing.self_service.window.start");
  hour("selfServiceEndHour", "routing.self_service.window.end");
  positive("smallClaim", "routing.self_service.max_estimated_amount");
  positive("majorCase", "routing.major_case.vehicle_property_threshold");
  positive("injuryMajor", "routing.major_case.injury_threshold");
  positive("l1Hours", "sla.fuse.l1_remind_hours");
  positive("l2Hours", "sla.fuse.l2_escalate_hours");
  positive("l3Hours", "sla.fuse.l3_breach_hours");
  positive("gpsDeviationKm", "guardrails.r8_image_five_dimension.gps_deviation_km");
  positive("bumperCrackCm", "guardrails.r9_pricing_and_low_carbon.low_carbon.bumper_crack_cm");
  positive("acceptanceOnsiteAbove", "guardrails.r3_acceptance_separation.onsite_required_above");
  if (limits.selfServiceStartHour >= limits.selfServiceEndHour ||
      limits.smallClaim >= limits.majorCase ||
      !(limits.l1Hours < limits.l2Hours && limits.l2Hours < limits.l3Hours)) {
    throw new Error("请检查配置中的日间窗口、小额与重案边界、三级熔断顺序");
  }
  return limits;
}
