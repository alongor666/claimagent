/** 单个案件节点、单次发生的时限计算，时间戳统一使用毫秒。 */
export type TimingDuration =
  | { unit: "minute" | "hour"; amount: number }
  | { unit: "workday"; amount: number };

export interface WorkCalendar {
  timeZone: string;
  /** 按当地日期闭区间声明日历覆盖范围。 */
  from: string;
  through: string;
  nonWorkingDates: readonly string[];
  workingDates: readonly string[];
}

export interface TimingNode {
  startEvent: string;
  endEvent: string;
  deadline: TimingDuration;
  warning?: TimingDuration;
  escalation?: TimingDuration;
}

export type TimingResult =
  | { state: "awaiting_start" | "calendar_unavailable" }
  | {
      state: "on_track" | "warning" | "escalated" | "overdue" | "completed_on_time" | "completed_late";
      startedAt: number;
      deadlineAt: number;
      warningAt?: number;
      escalationAt?: number;
      completedAt?: number;
    };

const DAY_MS = 86_400_000;

function localDateAt(timestamp: number, format: Intl.DateTimeFormat): string {
  const values = format.formatToParts(timestamp);
  const get = (type: Intl.DateTimeFormatPartTypes) => values.find((part) => part.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function dateKey(timestamp: number): string {
  return new Date(timestamp).toISOString().slice(0, 10);
}

function parseDate(date: string): number {
  const utc = Date.parse(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(utc) || dateKey(utc) !== date) {
    throw new RangeError("日历日期须为有效的 YYYY-MM-DD");
  }
  return utc;
}

function endOfLocalDate(date: string, format: Intl.DateTimeFormat): number {
  const utc = parseDate(date);
  let lower = utc - DAY_MS;
  let upper = utc + 2 * DAY_MS;
  // 找到下一当地日期开始的第一个毫秒，遇到夏令时也以日历日期为准。
  while (lower + 1 < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (localDateAt(middle, format) <= date) lower = middle;
    else upper = middle;
  }
  return lower;
}

function addWorkdays(startedAt: number, days: number, calendar?: WorkCalendar): number | undefined {
  if (!calendar) return undefined;
  const from = parseDate(calendar.from);
  const through = parseDate(calendar.through);
  if (from > through) throw new RangeError("日历覆盖区间倒置");
  const working = new Set(calendar.workingDates);
  const closed = new Set(calendar.nonWorkingDates);
  for (const date of [...working, ...closed]) {
    const parsed = parseDate(date);
    if (parsed < from || parsed > through || (working.has(date) && closed.has(date))) {
      throw new RangeError("日历例外须在覆盖范围内且互不冲突");
    }
  }
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone: calendar.timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const start = parseDate(localDateAt(startedAt, format));
  if (start < from || start > through) return undefined;
  for (let cursor = start + DAY_MS; cursor <= through; cursor += DAY_MS) {
    const key = dateKey(cursor);
    const weekday = new Date(cursor).getUTCDay();
    if (closed.has(key) || (!working.has(key) && (weekday === 0 || weekday === 6))) continue;
    const end = endOfLocalDate(key, format);
    if (localDateAt(end, format) !== key) continue;
    if (--days === 0) return end;
  }
  return undefined;
}

function addDuration(startedAt: number, duration: TimingDuration, calendar?: WorkCalendar): number | undefined {
  if (!Number.isSafeInteger(duration.amount) || duration.amount <= 0) {
    throw new RangeError("时限长度须为正整数");
  }
  if (duration.unit === "workday") return addWorkdays(startedAt, duration.amount, calendar);
  if (duration.unit !== "minute" && duration.unit !== "hour") throw new RangeError("未知的计时单位");
  const cutoff = startedAt + duration.amount * (duration.unit === "hour" ? 3_600_000 : 60_000);
  validateTimestamp(cutoff);
  return cutoff;
}

function validateTimestamp(timestamp: number): void {
  if (!Number.isSafeInteger(timestamp) || !Number.isFinite(new Date(timestamp).getTime())) {
    throw new RangeError("节点时间戳须为有效的整数毫秒");
  }
}

/** 升级与红线分别计算。日历不足时返回待补状态，禁止默认为自然日。 */
export function evaluateTimingNode(
  node: TimingNode,
  events: Readonly<Record<string, number | undefined>>,
  asOf: number,
  calendar?: WorkCalendar,
): TimingResult {
  validateTimestamp(asOf);
  if (!node.startEvent || !node.endEvent || node.startEvent === node.endEvent) {
    throw new RangeError("须指定不同的起止事件");
  }
  const startedAt = Object.hasOwn(events, node.startEvent) ? events[node.startEvent] : undefined;
  const completedAt = Object.hasOwn(events, node.endEvent) ? events[node.endEvent] : undefined;
  if (startedAt !== undefined) validateTimestamp(startedAt);
  if (completedAt !== undefined) validateTimestamp(completedAt);
  if (startedAt === undefined || startedAt > asOf) return { state: "awaiting_start" };
  if (completedAt !== undefined && completedAt < startedAt) throw new RangeError("完成时间早于起算时间");

  const deadlineAt = addDuration(startedAt, node.deadline, calendar);
  const warningAt = node.warning && addDuration(startedAt, node.warning, calendar);
  const escalationAt = node.escalation && addDuration(startedAt, node.escalation, calendar);
  if (deadlineAt === undefined || (node.warning && warningAt === undefined) ||
      (node.escalation && escalationAt === undefined)) {
    return { state: "calendar_unavailable" };
  }
  if ((warningAt !== undefined && warningAt >= (escalationAt ?? deadlineAt)) ||
      (escalationAt !== undefined && escalationAt >= deadlineAt)) {
    throw new RangeError("提醒、升级、截止应严格递增");
  }
  const timing = { startedAt, deadlineAt, warningAt, escalationAt };
  if (completedAt !== undefined && completedAt <= asOf) {
    return { ...timing, completedAt, state: completedAt > deadlineAt ? "completed_late" : "completed_on_time" };
  }
  if (asOf > deadlineAt) return { ...timing, state: "overdue" };
  if (escalationAt !== undefined && asOf >= escalationAt) return { ...timing, state: "escalated" };
  if (warningAt !== undefined && asOf >= warningAt) return { ...timing, state: "warning" };
  return { ...timing, state: "on_track" };
}
