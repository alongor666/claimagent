// 合成演练质量复算。输入仅包含结构化事件、时限和评分。
import { dueEscalations, type Escalation } from "./v3-service";

type Event = { key: string; at: number; simulatedBy?: string };
type Counts = { passed: number; eligible: number };
interface Sample {
  id: string;
  batch: string;
  events: Event[];
  standIn?: string | null;
  escalations: Escalation[];
  promises: { dueAt: number; sentAt?: number | null }[];
  ratings?: number[] | null;
}

const count = (passed = 0, eligible = 0): Counts => ({ passed, eligible });
const known = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const before = (value: unknown, asOf: number): value is number => known(value) && value <= asOf;
const eventKeys = ["human", "humanClaim", "humanReply"];
const notReady = ["请求唯一编号", "责任人", "客户已见", "邀评触达", "需求重开", "话术审批"];

function row(sample: Sample, asOf: number) {
  const events = sample.events.filter(event => eventKeys.includes(event.key));
  for (const [i, event] of events.entries()) {
    if (!before(event.at, asOf) || (i > 0 && event.at < events[i - 1].at)) {
      throw new Error("交接时间无效，待核对");
    }
  }
  const request = events.find(event => event.key === "human");
  const claim = events.find(event => event.key === "humanClaim");
  const reply = events.find(event => event.key === "humanReply");
  if ([claim, reply].some(event => event && (!request || events.indexOf(event) < events.indexOf(request)))) {
    throw new Error("交接动作早于请求，待核对");
  }
  if (reply && (!claim || events.indexOf(claim) > events.indexOf(reply))) {
    throw new Error("有效回应缺少前置认领，待核对");
  }
  const simulated = Boolean(sample.standIn || events.some(event => event.simulatedBy));
  const elapsed = request && (reply?.at ?? asOf) - request.at;
  const response = elapsed === undefined || simulated
    ? count()
    : count(Number(Boolean(reply && elapsed <= 60000)), Number(Boolean(reply || elapsed >= 60000)));
  const expected = new Set(dueEscalations(events, [], asOf).map(stage => stage.seconds));
  const thresholds = request ? dueEscalations([request], [], asOf) : [];
  const escalations = new Map<number, number>();
  for (const item of sample.escalations) {
    const stage = thresholds.find(stage => stage.seconds === item.seconds);
    const dueAt = (request?.at ?? 0) + item.seconds * 1000;
    const completed = item.seconds === 30 ? claim : reply;
    // 巡检先落库、同毫秒完成时，两条证据同样有效。
    const completedInSameTick = completed?.at === dueAt && item.at === dueAt;
    if (!stage || item.target !== stage.target || !before(item.at, asOf) || item.at < dueAt ||
      (!expected.has(item.seconds) && !completedInSameTick) || escalations.has(item.seconds)) {
      throw new Error("升级证据无效，待核对");
    }
    escalations.set(item.seconds, item.at);
  }
  const escalation = thresholds.filter(({ seconds }) => expected.has(seconds) || escalations.has(seconds)).map(({ seconds }) => {
    const dueAt = request!.at + seconds * 1000;
    const sentAt = escalations.get(seconds) ?? null;
    return { seconds, dueAt, sentAt, onTime: sentAt !== null && sentAt - dueAt <= 1000 };
  });
  const promises = sample.promises.map(({ dueAt, sentAt }) => {
    if (!known(dueAt) || (sentAt != null && !before(sentAt, asOf))) throw new Error("承诺时间无效，待核对");
    return {
      dueAt, sentAt: sentAt ?? null,
      eligible: dueAt <= asOf || sentAt != null,
      onTime: sentAt != null && sentAt <= dueAt,
    };
  });
  if (sample.ratings != null && (sample.ratings.length !== 4 ||
    sample.ratings.some(n => !Number.isInteger(n) || n < 1 || n > 5))) {
    throw new Error("回访评分无效，待核对");
  }
  return {
    id: sample.id, simulated, requestedAt: request?.at ?? null, claimedAt: claim?.at ?? null,
    firstReplyAt: reply?.at ?? null, response, escalation, promises, ratings: sample.ratings?.slice() ?? null,
  };
}

export function reconcileClaims(input: { synthetic: true; batch: string; asOf: number; cases: Sample[] }) {
  if (input.synthetic !== true || input.batch.trim().length === 0 || !known(input.asOf)) {
    throw new Error("需要带有观察时点的合成批次");
  }
  const ids = new Set<string>();
  const cases = input.cases.map(sample => {
    if (!sample.id || sample.batch !== input.batch || ids.has(sample.id)) {
      throw new Error("批次错配或重复案件，待核对");
    }
    ids.add(sample.id);
    return row(sample, input.asOf);
  });
  const escalation = cases.flatMap(item => item.escalation);
  const promises = cases.flatMap(item => item.promises).filter(item => item.eligible);
  const response = cases.reduce((total, item) => count(total.passed + item.response.passed,
    total.eligible + item.response.eligible), count());
  return {
    batch: input.batch, asOf: input.asOf, cases,
    totals: {
      response,
      escalation: count(escalation.filter(event => event.onTime).length, escalation.length),
      promise: count(promises.filter(p => p.onTime).length, promises.length),
      ratings: cases.filter(item => item.ratings !== null).length,
    },
    notReady: [...notReady],
  };
}
