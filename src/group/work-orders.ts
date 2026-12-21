import { fuseLevel } from "../rules/engine";

interface WorkEvent {
  key: string;
  label: string;
  at: number;
  simulatedAt: number;
  round?: number;
}

interface Milestone {
  key: string;
  stage: string;
  title: string;
  owner: string;
  promise: string;
  starts: readonly string[];
  ends: readonly string[];
  external?: boolean;
  round?: number;
}

const milestones: Milestone[] = [
  { key: "contact", stage: "报案", title: "联系专属顾问", owner: "客户", promise: "用名片链接或二维码联系顾问", starts: ["reported"], ends: ["contacted"], external: true },
  { key: "invite", stage: "入群接待", title: "建群并发邀请", owner: "专属理赔顾问", promise: "确认是本案客户，将客户和数字客服纳入同一专属群", starts: ["contacted"], ends: ["groupCreated"] },
  { key: "join", stage: "入群接待", title: "接受群邀请", owner: "客户", promise: "核对邀请人和群成员后入群", starts: ["groupCreated"], ends: ["joined"], external: true },
  { key: "welcome", stage: "入群接待", title: "首次接待", owner: "理赔数字客服", promise: "复用案情，只补问缺项并告知下一步", starts: ["joined"], ends: ["welcome"] },
  { key: "first", stage: "入群接待", title: "首次有效响应", owner: "专属理赔顾问", promise: "告知当前处理动作或下一步责任人", starts: ["joined"], ends: ["firstReply"] },
  { key: "handover", stage: "入群接待", title: "人工认领", owner: "专属理赔顾问", promise: "接收客户求助及已收集的案情", starts: ["human"], ends: ["humanClaim"] },
  { key: "humanReply", stage: "入群接待", title: "接手后有效回应", owner: "专属理赔顾问", promise: "说明已接手及具体安排，保留首次有效回复", starts: ["humanClaim"], ends: ["humanReply"] },
  { key: "survey", stage: "查勘", title: "确认查勘方式", owner: "查勘员", promise: "先确认安全和客户意愿，按分流规则办理", starts: ["firstReply"], ends: ["self", "onsite", "dispatchOnsiteAndInjury"] },
  { key: "photos", stage: "查勘", title: "提交及补拍照片", owner: "客户", promise: "按缺项补拍，保留原照", starts: ["self", "onsite", "dispatchOnsiteAndInjury"], ends: ["rephoto"], external: true },
  { key: "photoCheck", stage: "查勘", title: "核对查勘材料", owner: "查勘员", promise: "逐项确认影像齐全，未确认保持待核对", starts: ["rephoto"], ends: ["photoConfirmed"] },
  { key: "plan", stage: "定损", title: "定损及修换说明", owner: "定损员", promise: "说明部件、修换依据和下一步", starts: ["photoConfirmed"], ends: ["plan"] },
  { key: "review", stage: "定损", title: "处理修换复核", owner: "定损员", promise: "领单后核对证据并正式答复", starts: ["review"], ends: ["reviewDone"] },
  { key: "assessment", stage: "核损", title: "核损审查与决定", owner: "核损岗", promise: "核验材料，给出明确退回清单或通过结论", starts: ["assessment"], ends: ["returned", "approved"] },
  { key: "bill", stage: "赔付结案", title: "发布核准账单", owner: "理算岗", promise: "账单金额可复算，扣减可核对", starts: ["approved"], ends: ["bill"] },
  { key: "billReview", stage: "赔付结案", title: "答复账单异议", owner: "理算岗", promise: "逐项核对并解释依据，争议未回复时保留待办", starts: ["billReview"], ends: ["billReviewDone"] },
  { key: "payout", stage: "赔付结案", title: "发起付款", owner: "支付岗", promise: "核对付款前置条件，按授权发起模拟付款", starts: ["bill"], ends: ["payout"] },
  { key: "receipt", stage: "赔付结案", title: "核对到账回执", owner: "支付岗", promise: "跟进回执，核实后告知客户到账", starts: ["payout"], ends: ["receipt"] },
  { key: "close", stage: "赔付结案", title: "确认结案", owner: "原经办人", promise: "核对到账与结案条件并发起回访", starts: ["receipt"], ends: ["closed"] },
  { key: "rating", stage: "回访", title: "服务评价", owner: "客户", promise: "自愿确认体验，记录尚未解决的问题", starts: ["closed"], ends: ["good", "low"], external: true },
  { key: "followup", stage: "回访", title: "跟进低分回访", owner: "原经办人", promise: "记录处理过程，等待客户确认；未解决交主管", starts: ["low"], ends: ["feedback", "supervisorFeedback"] },
];

const branch = {
  safety: { key: "safety", stage: "报案", title: "核实人伤和现场安全", owner: "专属理赔顾问", promise: "优先核实安全并告知客户求助安排", starts: ["reported"], ends: ["safety"] },
  rescue: { key: "rescue", stage: "报案", title: "接收并确认救援安排", owner: "救援经办岗", promise: "确认接单和安排并向客户反馈", starts: ["reported"], ends: ["rescueDone"] },
  payConfirm: { key: "quickConfirm", stage: "赔付结案", title: "确认小额快赔", owner: "客户", promise: "核对账单后自主确认", starts: ["bill"], ends: ["quickConfirm"], external: true },
} satisfies Record<string, Milestone>;

type Level = Exclude<ReturnType<typeof fuseLevel>, "none">;
export const noticeTargets = { L1: "责任岗位", L2: "机构理赔经理", L3: "分公司车物或风控管理岗" } as const;
export interface WorkNotice { key: string; level: Level; at: number; simulatedAt: number }

export function evaluateWorkOrders(events: readonly WorkEvent[], scope: { safety: boolean; rescue: boolean; rephoto?: boolean; paymentApproval?: boolean; injuryCase?: boolean },
  now: number, staged: boolean) {
  const find = (keys: readonly string[], round?: number) =>
    events.find(e => keys.includes(e.key) && (round === undefined || round === e.round));
  const last = (keys: readonly string[]) => events.filter(event => keys.includes(event.key)).at(-1);
  const definitions = milestones.filter(node => staged || !["contact", "invite"].includes(node.key));
  if (scope.rephoto === false) {
    const index = definitions.findIndex(node => node.key === "photos");
    definitions[index] = { ...definitions[index], title: "提交照片", promise: "按清单提交合成照片", ends: ["photo"] };
    definitions[index + 1] = { ...definitions[index + 1], starts: ["photo"] };
  }
  if (scope.paymentApproval) {
    const index = definitions.findIndex(node => node.key === "payout");
    definitions[index] = { ...definitions[index], starts: ["paymentApproved"] };
    definitions.splice(index, 0, {
      key: "paymentApproved", stage: "赔付结案", title: "核赔授权", owner: "核赔岗",
      promise: "核对客户确认及异议处理凭证，通过后交支付岗", starts: ["bill"], ends: ["paymentApproved"],
    });
  }
  if (scope.injuryCase) {
    const surveyIndex = definitions.findIndex(node => node.key === "survey");
    if (surveyIndex >= 0) {
      definitions[surveyIndex] = {
        ...definitions[surveyIndex],
        title: "派出「现场查勘 + 人伤专员」双岗工单",
        owner: "理赔管家",
        promise: "确认人伤安全后显式派出现场查勘与人伤专员并推送时间轴",
        ends: ["dispatchOnsiteAndInjury"],
      };
    }
    const planIndex = definitions.findIndex(node => node.key === "plan");
    const assessmentIndex = definitions.findIndex(node => node.key === "assessment");
    if (planIndex >= 0 && assessmentIndex >= planIndex) {
      definitions.splice(planIndex, assessmentIndex - planIndex + 1,
        { key: "liability", stage: "责任与代位", title: "核验事故认定书与责任比例", owner: "理赔管家", promise: "核验对方主责 70% / 本方次责 30%，严禁 AI 定责", starts: ["intakeConfirmed"], ends: ["verifyLiability"] },
        { key: "custody", stage: "无忧托管", title: "人伤无忧托管与医院探视", owner: "人伤专员", promise: "客户授权托管后登记模拟医院探视，内部审核留员工页", starts: ["verifyLiability"], ends: ["recordHospitalVisit"] },
        { key: "medicalVerify", stage: "费用播报", title: "医疗票据核验与车损 R4 核准", owner: "核损岗", promise: "核验医疗票据与车损 R4 终审通过后发布阶段费用播报", starts: ["submitMedicalBills"], ends: ["verifyAndBroadcastExpenses"] },
        { key: "mediation", stage: "调解结案", title: "三方诉前调解与协议签署", owner: "理赔管家", promise: "未签调解协议前禁宣称人伤最终赔付并阻断出账付款", starts: ["verifyAndBroadcastExpenses"], ends: ["signMediation"] },
      );
    }
    const billIndex = definitions.findIndex(node => node.key === "bill");
    if (billIndex >= 0) {
      definitions[billIndex] = { ...definitions[billIndex], starts: ["signMediation"] };
    }
  }
  if (scope.safety) definitions.splice(1, 0, branch.safety);
  if (scope.rescue) definitions.splice(1, 0, branch.rescue);
  const self = find(["self"]);
  if (find(["low"])) {
    const followup = definitions.findIndex(node => node.key === "followup");
    definitions.splice(followup, 1, {
      ...milestones[milestones.length - 1], title: "首次回访并记录结果", ends: ["followup", "escalated"],
    }, {
      key: "supervisor", stage: "回访", title: "主管接手低分问题", owner: "机构理赔经理",
      promise: "复核未解决事项，说明处理结果", starts: ["escalated"], ends: ["supervisor"],
    }, {
      key: "feedback", stage: "回访", title: "回访结果确认", owner: "客户", external: true,
      promise: "确认是否解决，保留未解决事项", starts: ["followup", "supervisor"], ends: ["feedback", "supervisorFeedback"],
    });
  }
  if (self) {
    const target = scope.paymentApproval ? "paymentApproved" : "payout";
    definitions.splice(definitions.findIndex(node => node.key === target), 0, branch.payConfirm);
  }
  for (const request of events.filter(event => event.key === "returned")) {
    const round = request.round;
    if (!round) continue;
    const batch: Milestone[] = [
      { key: "customerSupply", stage: "核损", title: "补交现场照片", owner: "客户", promise: "补一张清单要求的合成照片", starts: ["returned"], ends: ["clientSupply"], external: true },
      { key: "staffSupply", stage: "核损", title: "补齐定损复核说明", owner: "定损员", promise: "领取该轮任务，提交复核说明", starts: ["returned"], ends: ["staffSupply"] },
      { key: "recheck", stage: "核损", title: "补齐后复审", owner: "核损岗", promise: "双方补齐后复审，记录通过或退回", starts: ["supplied"], ends: ["reviewReturned", "approved"] },
    ];
    definitions.splice(definitions.findIndex(node => node.key === "bill"), 0, ...batch.map(node => ({ ...node, round })));
  }
  return definitions.map(node => {
    const started = find(node.starts, node.round);
    const done = node.key === "recheck" ? find(["reviewReturned"], node.round) ??
      (node.round === last(["returned"])?.round ? find(["approved"]) : undefined)
      : find(node.ends, node.round);
    const preSurvey = node.key === "survey" && started
      ? (scope.safety && !find(["safety"]) ? "等待安全核实" :
        scope.rescue && !find(["rescueDone"]) ? "等待救援安排" :
        find(["human"]) && !find(["humanReply"]) ? "等待首次人工接管回应" : null) : null;
    const confirming = node.key === (scope.paymentApproval ? "paymentApproved" : "payout");
    const waiting = preSurvey ?? (confirming && !done
      ? (self && !find(["quickConfirm"]) ? "等待客户确认快赔" :
        find(["billReview"]) && !find(["billReviewDone"]) ? "等待理算岗答复异议" : null) : null);
    const payoutStart = confirming ? last(["bill", "quickConfirm", "billReviewDone"]) : undefined;
    const timingStart = payoutStart ?? started;
    const amount = timingStart ? Math.max(0, (done?.simulatedAt ?? now) - timingStart.simulatedAt) : null;
    const level = amount !== null && started && !done && !waiting && !node.external ? fuseLevel(amount / 3600000) : "none";
    const status = done ? "completed" : !started ? "pending" : waiting || node.external ? "waiting" : "active";
    return { key: node.round ? node.key + "-" + node.round : node.key, stage: node.stage,
      title: node.round ? "第 " + node.round + " 轮 · " + node.title : node.title,
      owner: node.owner, promise: node.promise, status, level, waiting,
      startedAt: timingStart?.at ?? null, workStartedAt: timingStart?.simulatedAt ?? null,
      elapsedMs: amount, completedAt: done?.at ?? null, evidence: done?.label ?? null };
  });
}
