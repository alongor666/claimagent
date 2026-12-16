import { reconcileClaims } from "../group/manager-evidence";
import { projectCustomerNeeds, type NeedObservation } from "./customer-needs";

type ClaimsInput = Parameters<typeof reconcileClaims>[0];
type ClaimsCase = ClaimsInput["cases"][number];
type ExperienceCase = Omit<ClaimsCase, "promises" | "standIn" | "ratings"> & {
  promises: (ClaimsCase["promises"][number] & { recordedAt: number })[];
};
export type ExperienceObservation = NeedObservation & { batch: string };

interface ReceiptScope { batch: string; caseId: string; id: string; at: number }
export type ExperienceReceipt = ReceiptScope & (
  | { kind: "feedback_sent" | "survey_eligible" }
  | { kind: "feedback_read" | "survey_delivered"; reference: string }
  | { kind: "rating"; invitation?: string; scores: readonly number[] }
);

interface Evidence { id: string; at: number }
interface CaseReceipts {
  feedback: Map<string, { sent: Evidence; read: Evidence | null }>;
  eligibility: Map<string, Evidence>;
  invitations: Map<string, Evidence & { eligibleId: string }>;
  rating: (Evidence & { invitation: string | null; scores: readonly number[] }) | null;
}

const ratio = (numerator: number, denominator: number) => ({
  numerator, denominator, ratio: denominator ? numerator / denominator : null,
});
const evidence = ({ id, at }: ReceiptScope): Evidence => ({ id, at });
const validTime = (at: number) => Number.isSafeInteger(at) && at >= 0;

function serviceAt(sample: ExperienceCase, asOf: number): ClaimsCase {
  function seen(at: number) {
    if (!validTime(at)) throw new Error("合成办理记录时间无效");
    return at <= asOf;
  }
  const { id, batch, events, escalations, promises } = sample;
  return {
    id, batch,
    events: events.filter(event => seen(event.at)),
    escalations: escalations.filter(event => seen(event.at)),
    promises: promises.flatMap(({ recordedAt, dueAt, sentAt }) => {
      const recorded = seen(recordedAt);
      if (!validTime(dueAt) || dueAt < recordedAt || (sentAt != null && sentAt < recordedAt)) {
        throw new Error("合成承诺回执时间顺序无效");
      }
      const sent = sentAt != null && seen(sentAt) ? sentAt : null;
      return recorded ? [{ dueAt, sentAt: sent }] : [];
    }),
  };
}

function projectReceipts(batch: string, caseIds: ReadonlySet<string>, asOf: number, receipts: readonly ExperienceReceipt[]) {
  const cases = new Map<string, CaseReceipts>();
  const ids = new Map<string, string>();
  for (const receipt of [...receipts].sort((left, right) => left.at - right.at)) {
    if (!validTime(receipt.at)) throw new Error("体验回执时间无效");
    if (receipt.at > asOf) continue;
    if (receipt.batch !== batch || !caseIds.has(receipt.caseId) || !receipt.id.trim()) {
      throw new Error("体验回执批次或案件错配");
    }
    const { caseId, id, at, kind } = receipt;
    const key = JSON.stringify([caseId, id]);
    const payload = JSON.stringify([at, kind, "reference" in receipt ? receipt.reference : null,
      receipt.kind === "rating" ? [receipt.invitation, receipt.scores] : null]);
    if (ids.has(key)) {
      if (ids.get(key) !== payload) throw new Error("体验回执重复且内容冲突");
      continue;
    }
    ids.set(key, payload);
    const current: CaseReceipts = cases.get(caseId) ?? {
      feedback: new Map(), eligibility: new Map(), invitations: new Map(), rating: null,
    };
    cases.set(caseId, current);
    const proof = evidence(receipt);
    switch (receipt.kind) {
      case "feedback_sent":
        current.feedback.set(id, { sent: proof, read: null });
        break;
      case "feedback_read": {
        const sent = current.feedback.get(receipt.reference);
        if (!sent) throw new Error("客户已读回执没有同案的发送记录");
        sent.read ??= proof;
        break;
      }
      case "survey_eligible":
        current.eligibility.set(id, proof);
        break;
      case "survey_delivered":
        if (!current.eligibility.has(receipt.reference)) throw new Error("邀评触达没有同案的邀评资格记录");
        current.invitations.set(id, { ...proof, eligibleId: receipt.reference });
        break;
      case "rating": {
        const { invitation, scores } = receipt;
        if (invitation !== undefined && !current.invitations.has(invitation)) {
          throw new Error("关联邀评的评分没有同案的邀评触达回执");
        }
        if (scores.length !== 4 || [...scores].some(value => !Number.isInteger(value) || value < 1 || value > 5)) {
          throw new Error("四项体验评分无效");
        }
        if (current.rating) throw new Error("合成案件出现多个未定义版本的评分");
        current.rating = { ...proof, invitation: invitation ?? null, scores: [...scores] };
        break;
      }
    }
  }
  return cases;
}

/** 合成样本从批次起点复算至截止时刻。同毫秒的回执按输入证据顺序处理。 */
export function reconcileCustomerExperience(input: Omit<ClaimsInput, "cases"> & {
  cases: readonly ExperienceCase[]; observations: readonly ExperienceObservation[]; receipts: readonly ExperienceReceipt[];
}) {
  const { synthetic, batch, asOf, receipts } = input;
  const service = reconcileClaims({ synthetic, batch, asOf, cases: input.cases.map(sample => serviceAt(sample, asOf)) });
  const caseIds = new Set(service.cases.map(row => row.id));
  const observations = input.observations.filter(observation => {
    if (!validTime(observation.at)) throw new Error("需求观测时间无效");
    if (observation.at > asOf) return false;
    if (observation.batch !== batch || !caseIds.has(observation.caseId)) {
      throw new Error("需求观测未匹配本批合成案件");
    }
    return true;
  });
  const needs = projectCustomerNeeds(observations, asOf);
  const evidenceByCase = projectReceipts(batch, caseIds, asOf, receipts);
  const cases = service.cases.map(({ ratings: _legacyRatings, ...row }) => {
    const proofs = evidenceByCase.get(row.id);
    const feedback = [...(proofs?.feedback.values() ?? [])];
    const surveyEligibility = [...(proofs?.eligibility.values() ?? [])];
    const invitations = [...(proofs?.invitations.values() ?? [])];
    const rating = proofs?.rating ?? null;
    const needObservation = observations.filter(event => event.caseId === row.id && event.kind === "message" && event.at <= asOf);
    const uniqueObservations = new Map(needObservation.map(({ at, eventId }) => [eventId, { at, id: eventId }]));
    return {
      id: row.id,
      service: row,
      needObservation: [...uniqueObservations.values()],
      needs: needs.episodes.filter(episode => episode.caseId === row.id),
      feedback, surveyEligibility, invitations, rating,
      missing: {
        customerObservation: uniqueObservations.size === 0,
        customerRead: feedback.filter(entry => entry.read === null).map(entry => entry.sent.id),
        invitationDelivery: surveyEligibility.filter(entry => !invitations.some(item => item.eligibleId === entry.id))
          .map(entry => entry.id),
        invitedRating: invitations.length > 0 && rating?.invitation == null,
      },
    };
  });
  const feedback = cases.flatMap(row => row.feedback);
  const eligible = cases.filter(row => row.surveyEligibility.length > 0);
  const delivered = cases.filter(row => row.invitations.length > 0);
  const dimensions = ["关怀", "掌控感", "速度", "便捷"].map((label, index) => {
    const ratings = cases.flatMap(row => row.rating ? [row.rating.scores[index]] : []);
    const sum = ratings.reduce((total, value) => total + value, 0);
    return { label, valid: ratings.length, sum, mean: ratings.length ? sum / ratings.length : null };
  });
  return {
    synthetic: true, batch, asOf, cases,
    totals: {
      timelyResponse: ratio(service.totals.response.passed, service.totals.response.eligible),
      timelyPromise: ratio(service.totals.promise.passed, service.totals.promise.eligible),
      needCoverage: ratio(needs.observedCases, cases.length), needs: needs.counts,
      feedbackRead: ratio(feedback.filter(entry => entry.read !== null).length, feedback.length),
      invitationDelivery: ratio(delivered.length, eligible.length),
      invitedRating: ratio(delivered.filter(row => row.rating?.invitation != null).length, delivered.length),
      unsolicitedRatings: cases.filter(row => row.rating?.invitation === null).length,
      dimensions,
    },
  };
}
