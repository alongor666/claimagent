// 合成复盘夹具。时间为各案入群后的秒数。现场操作者的数据不会进入这份夹具。
const photo = "补件范围";
const progress = "反馈时点";
const routing = "人工协助";

export const cases = [
  {
    id: "02", title: "照片反光，只补一张", age: 160, request: 20, claim: 35, reply: 65,
    promise: { due: 145, sent: 132 }, review: 5,
    needs: [{ label: photo, repeats: 0, closed: true }, { label: progress, repeats: 0, closed: true }],
    owner: "专属理赔顾问", blocker: "补拍已解决",
    customer: "这张近照反光，要全部重拍吗？什么时候会有消息？",
    evidence: "顾问已核对全景合格。另一张近照有反光，无法确认受损位置。",
    replyText: "已核对您发来的全景，不用重拍。这次只补拍一张能看清受损位置的近照。我先核对查勘安排，并按群内约定时间更新。",
    action: "保留已有全景，只发一项补拍任务。确认能按时更新后，记录下次反馈承诺。",
    followup: "顾问按约发送进展，客户确认材料已补齐。",
    finding: "客户少交一项材料，知道谁跟进及何时会再联系。",
    change: "质检核对材料、发送记录和客户确认后，提交适用话术供业务审核。",
  },
  {
    id: "07", title: "已认领，客户还在等", age: 150, request: 10, claim: 28, reply: null,
    promise: { due: 100, sent: null }, review: null,
    needs: [{ label: progress, repeats: 2, closed: false }, { label: routing, repeats: 1, closed: false }],
    owner: "专属理赔顾问 · 已通知模拟主管", blocker: "查勘排班待确认",
    customer: "已经有人接手了吗？还要多久才能安排查勘？",
    evidence: "工单已认领，查勘排班仍待核对。已到约定反馈时点，群内尚无说明。",
    replyText: "我已接手，请您再等等。",
    action: "60 秒触发主管提醒。120 秒仍无有效回应，继续上报。",
    followup: "顾问需要反馈当前查勘安排和下一次联系时点。",
    finding: "已认领也已发消息，但客户仍不知道下一步。",
    change: "先核对顾问能否查看排班、谁能确认到场时间，再决定补信息、调度替班或调整授权。",
  },
  {
    id: "08", title: "刚请求人工协助", age: 44, request: 20, claim: null, reply: null,
    promise: null, review: null,
    needs: [{ label: routing, repeats: 0, closed: false }],
    owner: "专属理赔顾问", blocker: "待认领",
    customer: "我想找理赔顾问确认一下。",
    evidence: "请求已入队，合成快照距请求 24 秒。",
    replyText: "等待理赔顾问接手。",
    action: "待顾问认领。到 30 秒仍无人认领时提醒替班。",
    followup: "先明确接手人，再确认客户要核对的事项。",
    finding: "处理窗口尚未到期。",
    change: "继续跟踪。满 60 秒前，未产生有效回应的请求不进入达标率分母。",
  },
];

export const measures = {
  response: {
    label: "60 秒内有效回应", numerator: c => c.reply !== null && c.reply - c.request <= 60,
    denominator: c => c.reply !== null || c.age - c.request >= 60,
    scope: "分母为已有有效回应或已等待满 60 秒的人工请求。问候和认领不算有效回应。",
  },
  promise: {
    label: "按约反馈", numerator: c => !!c.promise && c.promise.sent !== null && c.promise.sent <= c.promise.due,
    denominator: c => !!c.promise && (c.promise.sent !== null || c.age >= c.promise.due),
    scope: "分母为已发送反馈或已到期的承诺。未到期且待反馈另列。",
  },
  review: {
    label: "提交回访评价", numerator: c => c.review !== null,
    denominator: () => true,
    scope: "分母为合成样本全部案件。实际回访需独立记录邀评触达，未评价保留缺失。",
  },
};

export function measure(rows, key) {
  const m = measures[key];
  const eligible = rows.filter(m.denominator);
  return { eligible, passed: eligible.filter(m.numerator) };
}

export function demandSummary(rows) {
  const groups = new Map();
  for (const item of rows) {
    for (const need of item.needs) {
      const previous = groups.get(need.label) ?? { label: need.label, cases: new Set(), count: 0, repeats: 0, open: 0 };
      previous.cases.add(item.id);
      previous.count++;
      previous.repeats += need.repeats;
      if (!need.closed) previous.open++;
      groups.set(need.label, previous);
    }
  }
  return [...groups.values()].sort((a, b) => b.count - a.count);
}
