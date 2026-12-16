// 合成演练。仅检查服务端实际时钟，和可快进的业务工单时钟分开。
export interface Escalation {
  seconds: 30 | 60 | 120;
  target: string;
  at: number;
}
export type Simulation = "后台模拟" | "客户代演" | "顾问代演";

const stages = [
  { seconds: 30, target: "替班理赔顾问" },
  { seconds: 60, target: "机构理赔主管" },
  { seconds: 120, target: "上级值守岗" },
] as const;

export function dueEscalations(events: { key: string; at: number }[], previous: Escalation[], now: number): Escalation[] {
  const requested = events.find(e => e.key === "human");
  if (!requested) return [];
  const claimed = events.find(e => e.key === "humanClaim");
  const replied = events.find(e => e.key === "humanReply");
  return stages.flatMap(stage => {
    const due = requested.at + stage.seconds * 1000;
    const completed = stage.seconds === 30 ? claimed : replied;
    if (now < due || (completed && completed.at <= due) || previous.some(e => e.seconds === stage.seconds)) return [];
    return [{ ...stage, at: now }];
  });
}

// 逐句判断，避免否认履责、催等或单纯接单算作办理，也保留同条消息里另行给出的安排。
export function serviceDetails(note: string) {
  const decline = /无法|不能|不便|不愿|不会|不负责|不再|拒绝|没法|没办法|不予|不归我|不处理|不受理|不跟进|不核对|不安排|不办理|不提供/;
  const waiting = /(?:请您?)?(?:正在|还在|仍在|继续|再|耐心)*(?:稍等|等待|等候|等一下)/g;
  const acceptance = /已(?:经)?(?:接手|认领|接单|收到(?:您)?(?:的)?(?:报案|理赔|案件|信息|消息|请求|反馈)?$)/g;
  return note.normalize("NFKC").replace(/[\s\p{Cf}]/gu, "").split(/[。.,!?;:、]|但是|不过|但我/u)
    .map(part => part.replace(/\p{P}/gu, "").replace(waiting, "").replace(acceptance, ""))
    .filter(part => !decline.test(part))
    .join("");
}

export function hasArrangement(note: string) {
  const content = serviceDetails(note);
  return content.length >= 4 && /(?:查勘|定损|核损|赔款|支付|到账|照片|影像|材料|现场|救援|维修|保单|责任|账单|补件|修换|进度|报案|回访|争议|理赔|事故|车损|案情|案件|异议|服务单|修理厂|保费|证件|发票)/.test(content) &&
    /(?:安排|核对|确认|复核|检查|查看|查询|联系|跟进|处理|提交|更新|反馈|回复|补充|通知|说明|调取|核实|核查|查阅|调度|转交|查验|协调|派遣|预约|上报|指引|前往|到场|上传|受理|发起|接收|发送|引导|跟踪|完成|回电|办理|启动|协助|解释)/.test(content);
}

// 到账只能以回执为准。逐句处理，询问、否定、条件句不视为已到账声明。
export function claimsReceipt(message: string) {
  return message.normalize("NFKC").replace(/[\s\p{Cf}]/gu, "").replace(/帐/g, "账")
    .split(/[。.,!;]|但是|不过|但|其实/u).some(part => {
      if (/(?:吗|么|呢|\?)$/.test(part)) return false;
      const text = part.replace(/\p{P}/gu, "");
      const claim = /(?:已(?:经)?(?:成功|全部|顺利|实际)?|确认|核实|显示)(?:款项|赔款|理赔款)?(?:到账|入账)|(?:到账|入账)(?:了|成功|完毕)|(?:收到|取得|拿到)(?:了)?(?:银行|本次)?(?:的)?到账回执|(?:款项|赔款|理赔款)(?:到账|入账)$/.exec(text);
      if (!claim) return false;
      const prefix = text.slice(0, claim.index);
      return !/(?:是否|有无|如果|假如|若|如|还未|未|尚未|没有|没|不能|无法|请您?|需要|等待|正在|再|待|尚不|何时|什么时候|预计|并非|不是)(?:核实|核对|确认|确定|查询|收到|看到|说明|代表|您|您的|款项|赔款|理赔款|银行|回执|的)*$/.test(prefix);
    });
}

// 演练后台只能沿已开放的业务路径推进，不能提交顾问或客户的动作。
const backend = new Set([
  "rescueClaim", "rescueDone", "onsite", "photoConfirmed", "plan", "reviewClaim", "reviewDone",
  "assessment", "returned", "staffClaim", "staffSupply", "approved", "bill", "billReviewClaim",
  "billReviewDone", "paymentApproved", "payout", "receipt", "supervisor", "supervisorAgain",
]);
export function isBackend(action: string) { return backend.has(action); }

const notes: Record<string, string> = {
  firstReply: "我来跟进本案，先为您核对查勘安排。",
  humanReply: "我已接手，接下来由我核对案件进度，再在群里向您说明。",
  followup: "我已核对本次回访反馈，请确认当前问题是否已解决。",
  reviewDone: "已复核合成照片与维修工艺说明，示例前杠符合修复条件，保留修复方案。",
  billReview: "我想核对这次账单中的扣减项目。",
  billReviewDone: "已复核合成账单，扣减项目与本轮核准清单一致，您可展开各项核对。",
  supervisor: "已复查本次回访问题与处理记录，相关事项已经再次核对。请您确认是否解决。",
  supervisorAgain: "已再次核对处理经过，后续由我持续跟进。请确认是否解决。",
  low: "到账回执等得有些久，希望有人跟进。",
};

export function simulatedStep(packId: string, customer: string[], staff: string[], elapsedMs: number) {
  if (elapsedMs < 4000) return;
  // 给真人留出检查方案、发起复核以及体验回执延迟的时间。
  const rank = [
    "humanClaim", "humanReply", "safety", "rescueClaim", "rescueDone", "contacted", "groupCreated", "joined", "firstReply",
    ...(packId === "08" ? ["human"] : []), ...(packId === "04" ? ["requestOnsite"] : []),
    ...(packId === "05" ? ["review"] : []), ...(packId === "06" ? ["billReview"] : []),
    ...(packId === "10" ? ["low"] : []),
    "self", "photo", "rephoto", "clientClaim", "clientSupply", "approved", "quickConfirm", "closed",
    "followup", "feedback", "supervisorFeedback", "good",
  ];
  const action = rank.find(id => customer.includes(id) || staff.includes(id)) ?? staff.find(isBackend);
  if (!action) return;
  if (action === "assessment" && elapsedMs < (packId === "05" ? 30_000 : 12_000)) return;
  if (action === "paymentApproved" && elapsedMs < (packId === "06" ? 30_000 : 12_000)) return;
  if (action === "receipt" && packId === "10" && elapsedMs < 30_000) return;
  const role = customer.includes(action) ? "customer" : "adjuster";
  const source: Simulation = isBackend(action) ? "后台模拟" : role === "customer" ? "客户代演" : "顾问代演";
  return { action, role, source, note: notes[action] } as const;
}
