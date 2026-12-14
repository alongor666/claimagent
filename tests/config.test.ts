import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";

// 合成配置覆盖，使用进程内模拟文件，避免改动本地配置。
const sample = readFileSync("config/claimagent.example.yaml", "utf8");
const facts = {
  id: "sample", reportedAt: "2026-12-14T10:00:00+08:00", hasInjury: false,
  customerWantsOnsite: false, consentSelfService: true, riskFlags: [],
};
async function load(yaml: string) {
  vi.resetModules();
  vi.stubEnv("CLAIMAGENT_CONFIG", "sample.local.yaml");
  vi.doMock("node:fs", async (original) => ({
    ...await original<typeof import("node:fs")>(), readFileSync: () => yaml,
  }));
  return import("../src/rules/engine");
}
afterEach(() => {
  vi.doUnmock("node:fs");
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("配置改变小额上限，等于仍可自助，超过转现场", async () => {
  const { route } = await load(sample.replace("max_estimated_amount: 5000", "max_estimated_amount: 1000"));
  expect([999, 1000, 1001, 3200, 10000].map(estimatedAmount =>
    route({ ...facts, estimatedAmount }).track
  )).toEqual(["self_service", "self_service", "onsite", "onsite", "major"]);
});

it("完整示例与默认口径一致", async () => {
  const { route } = await load(sample);
  expect(route({ ...facts, estimatedAmount: 5000 }).track).toBe("self_service");
  expect(route({ ...facts, estimatedAmount: 5001 }).track).toBe("onsite");
});

it.each(["", "[]", "routing: 42", "routing: {self_service: {max_estimated_amount: -1}}",
  "routing: {self_service: {max_estimated_amount: '1000'}}",
  "routing: {self_service: {max_estimated_amount: 10000}}",
  "routing: {self_service: {window: {start: '06:30'}}}",
  "sla: {fuse: {l1_remind_hours: 20}}",
])("错误配置阻止启动 %s", async yaml => {
  await expect(load(yaml)).rejects.toThrow();
});

it("合成配置覆盖时段、重案、熔断、验收、定位与低碳修复边界", async () => {
  const rules = await load(`
routing:
  self_service: {window: {start: "10:00", end: "11:00"}}
  major_case: {vehicle_property_threshold: 40000, injury_threshold: 30000}
sla: {fuse: {l1_remind_hours: 2, l2_escalate_hours: 4, l3_breach_hours: 6}}
guardrails:
  r3_acceptance_separation: {onsite_required_above: 20000}
  r8_image_five_dimension: {gps_deviation_km: 2}
  r9_pricing_and_low_carbon: {low_carbon: {bumper_crack_cm: 5}}
`);
  expect(rules.isNight(facts.reportedAt)).toBe(false);
  expect(rules.isNight("2026-12-14T11:00:00+08:00")).toBe(true);
  expect(rules.route({ ...facts, estimatedAmount: 30000 }).track).toBe("onsite");
  expect(rules.route({ ...facts, estimatedAmount: 30000, hasInjury: true }).track).toBe("major");
  expect([1, 2, 4, 6, 6.01].map(rules.fuseLevel)).toEqual(["none", "L1", "L2", "L2", "L3"]);
  expect(rules.checkAcceptance("a", "b", 20000).effect).toBe("require_human");
  expect(rules.checkPhoto({ source: "camera", gpsKm: 2 }).effect).toBe("allow");
  expect(rules.lowCarbonDecision({ part: "bumper", damageCm: 6, replaceQuote: 500 }).action).toBe("replace");
});
