import type { GroupRoomRecord } from "./types";
import { getScenarioPack } from "./v3-packs";

type Status = "verified" | "unprovided" | "pending_verify";
type Event = { key: string; at: number; role: string; simulatedBy?: string };

export function buildV5Profile(room: GroupRoomRecord, packId: string, collision: "single" | "multiple" | null,
  events: Event[]) {
  const facts = getScenarioPack(packId)?.v5?.packFacts;
  const self = events.find(event => event.key === "self" && event.role === "customer" && !event.simulatedBy);
  const onsite = events.find(event => (event.key === "requestOnsite" && event.role === "customer" && !event.simulatedBy)
    || event.key === "dispatchOnsiteAndInjury");
  const preference = onsite ?? self;
  const submitted = events.find(event => event.key === "reported" && event.role === "customer" && !event.simulatedBy);
  const liabilityVerified = events.find(event => event.key === "verifyLiability");
  const item = (layer: number, label: string, value: string | undefined, source: string, observedAt: number, status: Status) =>
    ({ layer, label, value: value ?? "未提供", source, observedAt, status });
  const formatCnTime = (ms: number) => {
    const parts = new Intl.DateTimeFormat("zh-CN", {
      timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
    }).formatToParts(new Date(ms));
    const get = (type: string) => parts.find(p => p.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
  };
  return [
    item(1, "报案时间", submitted ? formatCnTime(submitted.at) : room.facts.reportedAt, "本案报案记录",
      submitted?.at ?? room.createdAt, "verified"),
    item(1, "出险时段", facts?.incidentTimeLabel, "合成案情模板", room.createdAt, facts ? "verified" : "unprovided"),
    item(1, "报案人与驾驶人关系", facts?.reporterDriverRelation, "合成案情模板", room.createdAt, facts ? "verified" : "unprovided"),
    item(2, "本案查勘偏好", preference ? onsite ? "已选择现场查勘" : "已选择线上自助" : undefined,
      "本案客户办理记录", preference?.at ?? room.createdAt, preference ? "verified" : "unprovided"),
    item(3, "事故方数", collision === "multiple" ? "多方" : collision === "single" ? "单方" : undefined,
      "本案事故记录", events.find(event => event.key === "clarified")?.at ?? room.createdAt, collision ? "verified" : "unprovided"),
    item(4, "责任核查", liabilityVerified
      ? "对方主责（70%）/ 本方次责（30%），伤者为对方车辆乘员（第三者，示例/合成）"
      : "仅合成演练待核实信号，须人工复核，不构成反欺诈认定",
      "授权理赔岗位复核", liabilityVerified?.at ?? room.createdAt, liabilityVerified ? "verified" : "pending_verify"),
  ];
}
