// 合成资料。编号仅用于选择剧本，实际案件归属由平台身份与本轮分配确定。
export interface ScenarioPack {
  scenario: "quick" | "onsite" | "night";
  title: string;
  summary: string;
  rephoto: boolean;
  collision: "single" | "multiple";
  v5?: {
    scenario: "quick" | "onsite";
    title: string;
    packFacts: {
      version: string;
      reportedAt: string;
      estimatedAmount: number;
      vehicleModel: string;
      incidentTimeLabel: string;
      reporterDriverRelation: string;
    };
  };
}

export const v3Packs: Record<string, ScenarioPack> = {
  "01": { scenario: "quick", title: "地库轻微刮擦", summary: "自助拍照与账单确认", rephoto: false, collision: "single", v5: { scenario: "quick", title: "地库轻微刮擦", packFacts: {
    version: "v5.1", reportedAt: "2026-12-18T10:00:00+08:00", estimatedAmount: 2400, vehicleModel: "常见乘用车（合成示例）",
    incidentTimeLabel: "工作日白天（合成）", reporterDriverRelation: "报案人即驾驶人（合成）",
  } } },
  "02": { scenario: "quick", title: "倒车碰柱", summary: "一张近照反光，精准补拍", rephoto: true, collision: "single", v5: { scenario: "quick", title: "倒车碰柱", packFacts: {
    version: "v5.1", reportedAt: "2026-12-18T10:15:00+08:00", estimatedAmount: 2800, vehicleModel: "未录品牌车型（合成示例）",
    incidentTimeLabel: "工作日白天（合成）", reporterDriverRelation: "报案人即驾驶人（合成）",
  } } },
  "03": { scenario: "onsite", title: "两车追尾", summary: "多方事故与责任说明", rephoto: false, collision: "multiple",
    v5: { scenario: "quick", title: "两车追尾（小额纯车损）", packFacts: {
      version: "v5.1", reportedAt: "2026-12-18T10:30:00+08:00", estimatedAmount: 3200,
      vehicleModel: "合成紧凑型轿车（示例）", incidentTimeLabel: "工作日白天（合成）",
      reporterDriverRelation: "报案人即驾驶人（合成）",
    } },
  },
  "04": { scenario: "quick", title: "申请到场查勘", summary: "小额案按客户意愿改为到场", rephoto: false, collision: "single" },
  "05": { scenario: "onsite", title: "保险杠修换复核", summary: "核实修换依据并答复", rephoto: true, collision: "single" },
  "06": { scenario: "quick", title: "账单扣减异议", summary: "核对项目与扣减依据", rephoto: false, collision: "single" },
  "07": { scenario: "onsite", title: "等待进展", summary: "查询工单与模拟督办", rephoto: false, collision: "single" },
  "08": { scenario: "onsite", title: "投诉与人工接手", summary: "接手请求、认领与有效回复", rephoto: false, collision: "single" },
  "09": { scenario: "night", title: "夜间车辆无法行驶", summary: "救援协调与人工跟进", rephoto: true, collision: "single" },
  "10": { scenario: "onsite", title: "到账延迟与回访", summary: "查询到账回执并跟进低分", rephoto: false, collision: "single" },
};

// 独立单案扩展剧本（ADR 0042）：与常驻十组 v3Packs 物理分离，不进入十组演练。
export const singleCaseOnlyPacks: Record<string, ScenarioPack> = {
  "11": {
    scenario: "onsite",
    title: "双车碰撞涉第三者人伤",
    summary: "双方事故涉第三者人伤、责任与车损代位、无忧托管与双 Exposure 调解结案（示例/合成）",
    rephoto: false,
    collision: "multiple",
    v5: {
      scenario: "onsite",
      title: "双车碰撞涉第三者人伤（合成）",
      packFacts: {
        version: "v5.1",
        reportedAt: "2026-12-18T10:45:00+08:00",
        estimatedAmount: 8000,
        vehicleModel: "常见乘用车（合成示例）",
        incidentTimeLabel: "工作日白天（合成）",
        reporterDriverRelation: "报案人即驾驶人（合成）",
      },
    },
  },
};

export function getScenarioPack(packId: string | undefined): ScenarioPack | undefined {
  if (!packId) return undefined;
  if (Object.hasOwn(v3Packs, packId)) return v3Packs[packId];
  if (Object.hasOwn(singleCaseOnlyPacks, packId)) return singleCaseOnlyPacks[packId];
  return undefined;
}

export function hasScenarioPack(packId: unknown): packId is string {
  return typeof packId === "string" && (Object.hasOwn(v3Packs, packId) || Object.hasOwn(singleCaseOnlyPacks, packId));
}
