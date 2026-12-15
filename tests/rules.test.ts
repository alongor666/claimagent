import { describe, expect, it } from "vitest";
import {
  checkAcceptance,
  checkAssessmentLock,
  checkPhoto,
  fuseLevel,
  isNight,
  lowCarbonDecision,
  route,
} from "../src/rules/engine";
import type { CaseFacts } from "../src/types";

const base: CaseFacts = {
  id: "C-001",
  reportedAt: "2026-12-14T10:20:00+08:00",
  estimatedAmount: 3200,
  hasInjury: false,
  customerWantsOnsite: false,
  consentSelfService: true,
  riskFlags: [],
};

describe("D9 分流闸", () => {
  it("日间小额 + 客户自愿 → 极速自助", () => {
    expect(route(base).track).toBe("self_service");
  });

  it("夜间 → 强制现场", () => {
    expect(route({ ...base, reportedAt: "2026-12-14T23:15:00+08:00" }).track).toBe("onsite");
  });

  it("达到重案门槛 → 重案轨", () => {
    expect(route({ ...base, estimatedAmount: 28000 }).track).toBe("major");
  });

  it("客户要求到场 → 强制现场", () => {
    expect(route({ ...base, customerWantsOnsite: true }).track).toBe("onsite");
  });

  it("客户未同意自助 → 转人工", () => {
    expect(route({ ...base, consentSelfService: false }).track).toBe("handover");
  });

  it("命中风险红旗 → 强制现场", () => {
    expect(route({ ...base, riskFlags: ["short_policy"] }).track).toBe("onsite");
  });
});

describe("R4 核损锁", () => {
  it("未核损通过 → 拦截", () => {
    expect(checkAssessmentLock(false).effect).toBe("deny");
  });
  it("已核损通过 → 放行", () => {
    expect(checkAssessmentLock(true).effect).toBe("allow");
  });
});

describe("R3 验收回避", () => {
  it("定损人 = 验收人 → 拒绝", () => {
    expect(checkAcceptance("u1", "u1", 1000).effect).toBe("deny");
  });
  it("高价值未现场验收 → 要求人工", () => {
    expect(checkAcceptance("u1", "u2", 60000, false).effect).toBe("require_human");
  });
  it("正常回避 → 放行", () => {
    expect(checkAcceptance("u1", "u2", 1000).effect).toBe("allow");
  });
});

describe("R8 影像防伪", () => {
  it("相册导入 → 拒绝", () => {
    expect(checkPhoto({ source: "gallery" }).effect).toBe("deny");
  });
  it("GPS 偏离 → 升级复核", () => {
    expect(checkPhoto({ source: "camera", gpsKm: 4.2 }).effect).toBe("escalate");
  });
  it("实时拍摄且位置正常 → 放行", () => {
    expect(checkPhoto({ source: "camera", gpsKm: 0.3 }).effect).toBe("allow");
  });
});

describe("R9 低碳修复", () => {
  it("前杠开裂 6cm < 10cm → 修复并计算减损", () => {
    const r = lowCarbonDecision({ part: "bumper", damageCm: 6, replaceQuote: 2400, repairLabor: 550 });
    expect(r.action).toBe("repair");
    expect(r.savedAmount).toBe(1850);
  });
  it("前杠开裂 12cm → 允许更换", () => {
    expect(lowCarbonDecision({ part: "bumper", damageCm: 12, replaceQuote: 2400 }).action).toBe("replace");
  });
});

describe("三级熔断", () => {
  it("边界值", () => {
    expect(fuseLevel(2)).toBe("none");
    expect(fuseLevel(3)).toBe("L1");
    expect(fuseLevel(18)).toBe("L2");
    expect(fuseLevel(23.99)).toBe("L2");
    expect(fuseLevel(24)).toBe("L2");
    expect(fuseLevel(24.01)).toBe("L3");
  });
});

describe("时段判断", () => {
  it("日间 / 夜间（带偏移）", () => {
    expect(isNight("2026-12-14T10:20:00+08:00")).toBe(false);
    expect(isNight("2026-12-14T23:15:00+08:00")).toBe(true);
  });

  it("UTC 输入按业务时区判定，不受 CI 时区影响", () => {
    // 02:20 UTC = 10:20 Asia/Shanghai
    expect(isNight("2026-12-14T02:20:00Z")).toBe(false);
    // 15:15 UTC = 23:15 Asia/Shanghai
    expect(isNight("2026-12-14T15:15:00Z")).toBe(true);
  });
});
