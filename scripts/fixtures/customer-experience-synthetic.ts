import type { reconcileCustomerExperience, ExperienceObservation, ExperienceReceipt } from "../../src/learning/customer-experience";

type Input = Parameters<typeof reconcileCustomerExperience>[0];
const batch = "合成体验十案";
const asOf = 180_000;
const caseIds = Array.from({ length: 10 }, (_, index) => `SYN-${String(index + 1).padStart(2, "0")}`);
const request = { key: "human", at: 10_000 };
const claim = { key: "humanClaim", at: 20_000 };
const reply = { key: "humanReply", at: 40_000 };
const cases: Input["cases"][number][] = caseIds.map(id => ({
  id, batch, events: [], escalations: [], promises: [],
}));
cases[0].events = [request, claim, reply];
cases[1].events = [request, claim, { ...reply, at: 90_000 }];
cases[2].events = [request];
cases[5].events = [request, claim, { ...reply, simulatedBy: "顾问代演" }];
cases[6].events = [{ ...request, at: 160_000 }];
cases[7].events = [request, claim, { ...reply, at: 70_000 }];

cases[0].promises = [{ recordedAt: 41_000, dueAt: 65_000, sentAt: 60_000 }];
cases[1].promises = [{ recordedAt: 40_000, dueAt: 70_000, sentAt: 75_000 }];
cases[2].promises = [{ recordedAt: 50_000, dueAt: 75_000 }];
cases[3].promises = [{ recordedAt: 120_000, dueAt: 210_000 }];
cases[4].promises = [{ recordedAt: 70_000, dueAt: 95_000, sentAt: 95_000 }];

const messages = [
  "进度怎么样，还缺哪些资料？", "发票在哪里上传？", "赔款什么时候到账？", "好的，谢谢",
  "还缺哪些资料？", "麻烦转接人工", "查勘什么时候到，能不能自己选修理厂？", "已经收到，谢谢",
];
const observations: ExperienceObservation[] = messages.map((text, index) => ({
  batch, caseId: caseIds[index], eventId: `合成消息-${index + 1}`, at: 10_000, kind: "message", text,
}));
observations.push(
  { batch, caseId: caseIds[0], eventId: "合成追问-01", at: 59_000, kind: "message", text: "还要交哪些材料？" },
  { batch, caseId: caseIds[4], eventId: "合成补件办结-05", at: 100_000, kind: "resolved", label: "materials", openedBy: "合成消息-5" },
  { batch, caseId: caseIds[4], eventId: "合成补件重开-05", at: 125_000, kind: "reopened", label: "materials", openedBy: "合成消息-5" },
  { batch, caseId: caseIds[9], eventId: "合成消息-10", at: asOf + 1, kind: "message", text: "在哪里上传现场照片？" },
);

const scope = (index: number, id: string, at: number) => ({ batch, caseId: caseIds[index], id, at });
const receipts: ExperienceReceipt[] = [
  { ...scope(0, "合成发送-01", 60_000), kind: "feedback_sent" },
  { ...scope(1, "合成发送-02", 75_000), kind: "feedback_sent" },
  { ...scope(3, "合成发送-04", 90_000), kind: "feedback_sent" },
  { ...scope(4, "合成发送-05", 95_000), kind: "feedback_sent" },
  { ...scope(6, "合成发送-07", 172_000), kind: "feedback_sent" },
  { ...scope(0, "合成已读-01", 60_001), kind: "feedback_read", reference: "合成发送-01" },
  { ...scope(4, "合成已读-05", 140_000), kind: "feedback_read", reference: "合成发送-05" },
  { ...scope(6, "合成已读-07", asOf + 1), kind: "feedback_read", reference: "合成发送-07" },
  ...[0, 1, 2, 3, 4, 7].map(index => ({ ...scope(index, `合成资格-${index + 1}`, 100_000), kind: "survey_eligible" as const })),
  ...[0, 1, 3, 7].map(index => ({
    ...scope(index, `合成触达-${index + 1}`, 140_000), kind: "survey_delivered" as const, reference: `合成资格-${index + 1}`,
  })),
  { ...scope(0, "合成评分-01", 150_000), kind: "rating", invitation: "合成触达-1", scores: [5, 4, 3, 4] },
  { ...scope(3, "合成评分-04", 155_000), kind: "rating", invitation: "合成触达-4", scores: [3, 3, 3, 4] },
  { ...scope(4, "合成评分-05", 158_000), kind: "rating", scores: [4, 5, 4, 5] },
  { ...scope(7, "合成评分-08", asOf + 1), kind: "rating", invitation: "合成触达-8", scores: [5, 5, 5, 5] },
];

export const syntheticExperience: Input = { synthetic: true, batch, asOf, cases, observations, receipts };
