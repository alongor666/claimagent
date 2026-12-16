// 合成资料。编号仅用于选择剧本，实际案件归属由平台身份与本轮分配确定。
export const v3Packs: Record<string, {
  scenario: "quick" | "onsite" | "night";
  title: string;
  summary: string;
  rephoto: boolean;
  collision: "single" | "multiple";
}> = {
  "01": { scenario: "quick", title: "地库轻微刮擦", summary: "自助拍照与账单确认", rephoto: false, collision: "single" },
  "02": { scenario: "quick", title: "倒车碰柱", summary: "一张近照反光，精准补拍", rephoto: true, collision: "single" },
  "03": { scenario: "onsite", title: "两车追尾", summary: "多方事故与责任说明", rephoto: false, collision: "multiple" },
  "04": { scenario: "quick", title: "申请到场查勘", summary: "小额案按客户意愿改为到场", rephoto: false, collision: "single" },
  "05": { scenario: "onsite", title: "保险杠修换复核", summary: "核实修换依据并答复", rephoto: true, collision: "single" },
  "06": { scenario: "quick", title: "账单扣减异议", summary: "核对项目与扣减依据", rephoto: false, collision: "single" },
  "07": { scenario: "onsite", title: "等待进展", summary: "查询工单与模拟督办", rephoto: false, collision: "single" },
  "08": { scenario: "onsite", title: "投诉与人工接手", summary: "接手请求、认领与有效回复", rephoto: false, collision: "single" },
  "09": { scenario: "night", title: "夜间车辆无法行驶", summary: "救援协调与人工跟进", rephoto: true, collision: "single" },
  "10": { scenario: "onsite", title: "到账延迟与回访", summary: "查询到账回执并跟进低分", rephoto: false, collision: "single" },
};
