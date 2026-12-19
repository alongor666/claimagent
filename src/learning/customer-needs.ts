import { classifyCustomerInjury } from "../core/customer-injury";
import { currentCustomerRisks } from "../core/customer-risk-intent";

const servicePatterns = {
  progress: /进[度展]|办到哪|走到哪|到哪一步|处理到哪|案件状态/,
  materials: /补[传交拍]|上传|拍照|(?:缺|少|要|需|提交|提供|准备).{0,8}(?:资料|材料|证件|发票|照片)|(?:资料|材料|证件|发票|照片).{0,8}(?:提交|提供|补)/,
  payment: /到账|赔款|赔付|账单|付款|打款|(?:没(?:有)?|未)收到(?:这|那)笔钱/,
  inspection: /查勘|定损|现场勘查|勘查(?:人员|员|师傅)/,
  repair: /修理厂|维修点|钣金[店厂]|修哪里|换件|维修方案|返修/,
  follow_up: /回访|约[的定]|跟进|催办|还没回[复应]|联系我|等到现在(?:连)?(?:电话|消息|回复)(?:都|也)?(?:没|未)(?:响|到|收到)/,
};

type ServiceNeed = keyof typeof servicePatterns;

// 新增的名词叫法仍需同一分句有求助或询问信号。
const requestedServiceTerms: Partial<Record<ServiceNeed, RegExp>> = {
  materials: /补件(?:的)?(?:清单|列表|目录)/g,
  inspection: /勘查/g,
};
const serviceRequestLead = /^(?:能|可以)(?:先|再)?(?:把|给|发|安排|预约|上门|派人)/;
const serviceDenial = /(?:无需|不用|不必|不要|不需要|别|没必要)(?:再)?(?:先|给我|给我们|发|提供|看|查|预约|约|安排|派人|来|上门|现场|做|一份){0,5}$/;
// 等待中的回电或答复本身就是跟进诉求，客户不一定用问句。
const replyPending = /(?:还|仍(?:然)?|一直|至今|到现在)(?:都|也)?(?:没(?:有)?(?:人)?|未)(?:给(?:我们|我))?(?:(?:等到|收到)(?:(?:你们|您|贵司)的)?)?(?:回(?:我们|我|话|消息|电话|电|复)|答复|回应)/;

const riskOrder = ["complaint", "injury", "handoff"] as const;
type Risk = typeof riskOrder[number];
export type CustomerNeed = ServiceNeed | Risk;
export const customerNeedsRuleVersion = 7;

export const customerNeeds = [
  ...Object.keys(servicePatterns), ...riskOrder,
] as CustomerNeed[];

const request = /[?？]|请|麻烦|帮我|想问|想查|想知道|查一下|怎么|如何|何时|什么时候|多久|能否|能不能|可不可以|为什么|哪|几天|还没|没收到|等了|等到现在|吗|要[交补办换]/;
const doubleNegation = /(?:不是|并非|不能|不得)$/;

function hasAffirmedMatch(clause: string, pattern: RegExp, denialPattern: RegExp): boolean {
  // 每项线索按邻近的否定判断。
  for (const match of clause.matchAll(pattern)) {
    const before = clause.slice(0, match.index).trimEnd();
    const denial = denialPattern.exec(before);
    if (denial && !doubleNegation.test(before.slice(0, denial.index))) continue;
    return true;
  }
  return false;
}

export function identifyCustomerNeeds(text: string): { labels: CustomerNeed[]; risks: Risk[]; reviewRequired: boolean } {
  const normalized = text.normalize("NFKC");
  const clauses = normalized.split(/[，,。！!；;\n]+|但(?:是)?|不过|然而/).map(value => value.trim());
  const injury = classifyCustomerInjury(normalized);
  const explicitRisks = currentCustomerRisks(normalized);
  const risks = riskOrder.filter(risk => (risk === "injury" ? injury === "affirmed" : explicitRisks.has(risk)));
  const requestedText = clauses.filter(clause => request.test(clause));
  const labels = (Object.keys(servicePatterns) as ServiceNeed[]).filter(label => {
    const alternate = requestedServiceTerms[label];
    return requestedText.some(clause => servicePatterns[label].test(clause))
      || (alternate !== undefined && clauses.some(clause =>
        (request.test(clause) || serviceRequestLead.test(clause)) && hasAffirmedMatch(clause, alternate, serviceDenial),
      ))
      || (label === "follow_up" && clauses.some(clause => replyPending.test(clause)));
  });
  return { labels: [...labels, ...risks], risks, reviewRequired: risks.length > 0 || injury === "possible" };
}

interface EventScope {
  caseId: string;
  eventId: string;
  at: number;
}

export type NeedObservation = EventScope & (
  | { kind: "message"; text: string }
  | { kind: "resolved" | "reopened"; label: CustomerNeed; openedBy: string }
);

export interface NeedEpisode {
  caseId: string;
  label: CustomerNeed;
  openedBy: string;
  status: "open" | "resolved";
  followUps: number;
  reopens: number;
  evidence: Pick<NeedObservation, "at" | "eventId" | "kind">[];
}

interface CaseNeeds {
  events: Map<string, string>;
  active: Map<CustomerNeed, NeedEpisode>;
  episodes: Map<string, Map<CustomerNeed, NeedEpisode>>;
  observed: boolean;
}

function recordKey(event: NeedObservation) {
  return event.kind === "message"
    ? JSON.stringify([event.at, event.kind, event.text])
    : JSON.stringify([event.at, event.kind, event.label, event.openedBy]);
}

export function createNeedEpisodeTracker() {
  const cases = new Map<string, CaseNeeds>();
  const episodes: NeedEpisode[] = [];
  const abstained = { messages: 0, cases: new Set<string>() };

  function ensureCase(caseId: string): CaseNeeds {
    let history = cases.get(caseId);
    if (!history) {
      history = { events: new Map(), active: new Map(), episodes: new Map(), observed: false };
      cases.set(caseId, history);
    }
    return history;
  }

  function registerEvent(history: CaseNeeds, eventId: string, payloadKey: string): "new" | "duplicate" | "conflict" {
    const previous = history.events.get(eventId);
    if (previous !== undefined) {
      return previous === payloadKey ? "duplicate" : "conflict";
    }
    history.events.set(eventId, payloadKey);
    return "new";
  }

  return {
    observe(
      caseId: string,
      eventId: string,
      at: number,
      labels: readonly CustomerNeed[],
      payloadKey = JSON.stringify([at, "message", labels]),
    ): "applied" | "duplicate" | "conflict" {
      const history = ensureCase(caseId);
      const status = registerEvent(history, eventId, payloadKey);
      if (status !== "new") return status;
      history.observed = true;
      if (labels.length === 0) {
        abstained.messages++;
        abstained.cases.add(caseId);
      }
      const evidence = { at, eventId, kind: "message" as const };
      for (const label of labels) {
        const current = history.active.get(label);
        if (current?.status === "open") {
          current.followUps++;
          current.evidence.push(evidence);
        } else {
          const episode: NeedEpisode = {
            caseId, label, openedBy: eventId, status: "open",
            followUps: 0, reopens: 0, evidence: [evidence],
          };
          episodes.push(episode);
          history.active.set(label, episode);
          const openedHere = history.episodes.get(eventId) ?? new Map();
          openedHere.set(label, episode);
          history.episodes.set(eventId, openedHere);
        }
      }
      return "applied";
    },

    applyDisposition(
      caseId: string,
      eventId: string,
      at: number,
      kind: "resolved" | "reopened",
      label: CustomerNeed,
      openedBy: string,
      payloadKey = JSON.stringify([at, kind, label, openedBy]),
    ): { ok: true; status: "applied" | "duplicate"; episode?: NeedEpisode } | { ok: false; reason: "conflict" | "unmatched" | "status_conflict" } {
      const history = ensureCase(caseId);
      const status = registerEvent(history, eventId, payloadKey);
      if (status === "conflict") return { ok: false, reason: "conflict" };
      if (status === "duplicate") return { ok: true, status: "duplicate" };
      const episode = history.episodes.get(openedBy)?.get(label);
      if (!episode) return { ok: false, reason: "unmatched" };
      if (kind === "resolved" && episode.status === "open") {
        episode.status = "resolved";
        history.active.delete(label);
      } else if (kind === "reopened" && episode.status === "resolved" && !history.active.has(label)) {
        episode.status = "open";
        episode.reopens++;
        history.active.set(label, episode);
      } else {
        return { ok: false, reason: "status_conflict" };
      }
      episode.evidence.push({ at, eventId, kind });
      return { ok: true, status: "applied", episode };
    },

    episodeOf(caseId: string, openedBy: string, label: CustomerNeed): NeedEpisode | undefined {
      return cases.get(caseId)?.episodes.get(openedBy)?.get(label);
    },

    activeOf(caseId: string, label: CustomerNeed): NeedEpisode | undefined {
      return cases.get(caseId)?.active.get(label);
    },

    summarize(observedThrough: number) {
      const observedCases = [...cases.values()].filter(scope => scope.observed).length;
      const counts = customerNeeds.map(label => {
        const matching = episodes.filter(episode => episode.label === label);
        const numerator = new Set(matching.map(episode => episode.caseId)).size;
        return {
          label, cases: { numerator, denominator: observedCases, ratio: observedCases ? numerator / observedCases : null },
          demands: matching.length, open: matching.filter(episode => episode.status === "open").length,
          followUps: matching.reduce((sum, episode) => sum + episode.followUps, 0),
          reopens: matching.reduce((sum, episode) => sum + episode.reopens, 0),
        };
      });
      return { observedThrough, observedCases, counts, episodes, abstainedCases: abstained.cases.size, abstainedMessages: abstained.messages };
    },
  };
}

/** 离线复算同一批次从记录起点到观察截止时刻的需求。输入顺序决定同毫秒的先后。 */
export function projectCustomerNeeds(observations: readonly NeedObservation[], observedThrough: number) {
  if (!Number.isSafeInteger(observedThrough) || observedThrough < 0) {
    throw new Error("观察截止时刻无效");
  }
  const tracker = createNeedEpisodeTracker();
  const ordered = observations.filter(event => {
    if (!Number.isSafeInteger(event.at) || event.at < 0) throw new Error("需求事件时刻无效");
    return event.at <= observedThrough;
  }).sort((left, right) => left.at - right.at);
  for (const event of ordered) {
    if (!event.caseId.trim() || !event.eventId.trim()) throw new Error("需求事件标识缺失");
    const payload = recordKey(event);
    if (event.kind === "message") {
      const { labels } = identifyCustomerNeeds(event.text);
      if (tracker.observe(event.caseId, event.eventId, event.at, labels, payload) === "conflict") {
        throw new Error("同案需求事件标识冲突");
      }
    } else {
      const result = tracker.applyDisposition(event.caseId, event.eventId, event.at, event.kind, event.label, event.openedBy, payload);
      if (!result.ok) {
        if (result.reason === "conflict") throw new Error("同案需求事件标识冲突");
        if (result.reason === "unmatched") throw new Error("需求处置证据未匹配事项");
        throw new Error("需求处置状态冲突");
      }
    }
  }
  return tracker.summarize(observedThrough);
}
