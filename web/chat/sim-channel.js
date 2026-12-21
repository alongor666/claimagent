// 固定合成案。只接受当前可见的操作，不创建账号、不读剪贴板、不调用企业微信。
const entries = {
  web: ["网页", "核对平台登录人和本案登记人", "网页身份已核对"],
  phone: ["电话", "接报岗确认现场安全，核对来电人与报案人关系", "接报岗已确认安全和身份"],
  mini: ["小程序", "取得登录授权，确认是否同意建立演练档案", "已同意模拟建档，仅复用本案身份"],
  official: ["公众号", "核对关注者与平台身份绑定，关注本身不能证明案件归属", "绑定与案件归属已核对"],
};
const steps = {
  choose: ["选择报案入口", "使用同一份合成车损资料，体验不同入口怎样核对身份、查保单和通知客户。", "选一个入口，或先试试身份服务中断。"],
  identity: ["核实身份与案件归属", "", "核验通过后才查询承保状态。"],
  policy: ["查询承保状态", "客户身份已核对，尚未取得承保回执。", "按原请求查询合成保单，承保有效不代表同意赔付。"],
  report: ["受理合成报案", "承保回执 P-02 已匹配车辆与报案时间。", "以同一请求号受理，重复提交沿用原案。"],
  contact: ["联系专属顾问", "已受理 SIM-02。专用顾问账号须与本案匹配。", "模拟加好友。拒绝添加时沿原渠道继续。"],
  group: ["核对入群事件", "已收到加好友事件。客户尚未确认入群。", "等客户接受邀请，并核对群成员和本案身份。"],
  draft: ["在侧栏准备通知", "本案客户与顾问在同一模拟群。顾问可选用合成话术。", "核对当前会话和通知正文，再由顾问确认发送。"],
  send: ["顾问确认通知", "「已收到您的合成报案，理赔管家会在群内跟进。」", "确认接收方。复制或预填都不会产生发送回执。"],
  sent: ["核对送达", "已有模拟发送编号 M-02，尚无送达凭证。", "只回查原编号，避免重复发送。"],
  delivered: ["核对客户阅读情况", "模拟送达凭证 D-02 已匹配 M-02。客户是否阅读仍未知。", "取得独立阅读回执，或保留未知状态结束。"],
  done: ["本场演练完成", "结果仅保留在本场，未产生真实账号、保单或外部消息。", "可重置本场，换一个入口再试。"],
};
const faults = {
  unavailable: ["身份服务不可用，尚未创建案件。", "恢复身份服务后重新选择入口。", "模拟恢复服务"],
  mismatch: ["身份或案件归属不符，未查询保单。", "由接报岗核对本人授权及归属，再重新确认身份。", "返回人工核对"],
  noisy: ["通话不清，无法确认现场情况。已暂停自动受理。", "由人工接手并复述已知信息，优先确认现场安全。", "模拟人工接通"],
  denied: ["客户未同意建档，未注册账号。", "可转人工继续，或重新征得授权。", "返回授权确认"],
  timeout: ["承保查询超时，不能推断有保或无保。", "保留已核验身份，按原请求重查或转人工。", "重查并取得承保回执"],
  lost: ["报案响应丢失，受理结果未知。", "查询原请求 R-02，不新建第二宗案件。", "回查原案"],
  declined: ["客户暂不加好友，原案仍有效。", "由管家沿原渠道跟进，不发群邀请。", "登记原渠道跟进"],
  wrongGroup: ["入群事件与本案不符，未向群内披露案情。", "重新核对群号和成员，等待正确事件。", "重新核对群成员"],
  toolbar: ["侧栏不可用，未发送通知。", "模拟复制到草稿，再由顾问核对会话和正文。", "模拟复制到草稿"],
  revoked: ["顾问授权已撤回，草稿已清除，未发送。", "改由获授权的本案顾问重新核验群成员。", "模拟重新分派"],
  unknown: ["未取得送达回执，不能认定客户已收到。", "保留 M-02，回查原消息或交人工核对。", "重查原消息"],
  unread: ["没有独立阅读证据，已读状态未知。", "可保留未知结束，或补查合成阅读凭证。", "补查阅读凭证"],
};
const action = (id, label, kind = "primary") => ({ id, label, kind });

export function createChannel() {
  const history = [];
  let stage = "choose", fault = "", source = "", notice = "未发送";
  const route = () => {
    const risk = (id, label) => action(id, label, "risk");
    const manual = action("manual", "转人工跟进", "secondary");
    const finish = action("finish", "保留已读未知", "secondary");
    if (fault) {
      const options = [action("recover", faults[fault][2])];
      if (["timeout", "denied", "unknown", "noisy"].includes(fault)) options.push(manual);
      if (fault === "unread") options.push(finish);
      return options;
    }
    switch (stage) {
      case "choose": return [...Object.entries(entries).map(([id, [label]]) =>
        action(id, label + "报案", id === "web" ? "primary" : "secondary")), risk("unavailable", "模拟身份服务中断")];
      case "identity": return [action("policy", source === "mini" ? "同意模拟建档并核验" : "确认身份与归属"),
        risk("mismatch", "模拟身份不符"), ...(source === "phone" ? [risk("noisy", "模拟通话不清")] : []),
        ...(source === "mini" ? [risk("denied", "模拟拒绝建档")] : [])];
      case "policy": return [action("report", "查询合成保单"), risk("timeout", "模拟承保超时")];
      case "report": return [action("contact", "提交合成报案"), risk("lost", "模拟报案响应丢失")];
      case "contact": return [action("group", "确认添加顾问"), risk("declined", "模拟拒绝添加")];
      case "group": return [action("draft", "确认客户入群"), risk("wrongGroup", "模拟群号不符")];
      case "draft": return [action("send", "预填侧栏话术"), risk("toolbar", "模拟侧栏不可用")];
      case "send": return [action("sent", "确认并模拟发送"), risk("revoked", "模拟撤权")];
      case "sent": return [action("delivered", "取得模拟送达回执"), risk("unknown", "模拟回执超时")];
      case "delivered": return [action("read", "取得模拟已读回执"), risk("unread", "模拟缺少已读"), finish];
      default: return [];
    }
  };
  let identity = "未核验", coverage = "待核对", report = "未受理";
  function view() {
    const [title, stepDetail, next] = steps[stage];
    const detail = stage === "identity" ? entries[source][1] : stepDetail;
    return { title, detail: fault === "revoked" ? "" : detail,
      blocked: fault ? faults[fault][0] : "", next: fault ? faults[fault][1] : next,
      facts: [["报案入口", entries[source]?.[0] ?? "待选择"], ["身份", identity], ["承保", coverage], ["报案", report], ["通知", notice]],
      actions: route(), history: [...history] };
  }
  function act(id) {
    const selected = route().find(item => item.id === id);
    if (!selected) return;
    if (selected.kind === "risk") {
      fault = id;
      if (id === "lost") report = "R-02 · 待回查";
      if (id === "revoked") notice = "已清稿 · 未发送";
      history.push(faults[id][0]);
      return;
    }
    if (id === "recover") {
      const recovery = { timeout: "report", lost: "contact", declined: "manual", toolbar: "send",
        revoked: "group", unknown: "delivered", unread: "read" };
      id = recovery[fault] ?? stage;
    }
    const previousFault = fault;
    fault = "";
    if (Object.hasOwn(entries, id)) {
      source = id;
      stage = "identity";
    } else {
      if (id === "policy") identity = entries[source][2];
      if (id === "report") coverage = "P-02 · 匹配有效";
      if (id === "contact") report = "R-02 · 已受理";
      if (id === "send") notice = previousFault === "toolbar" ? "仅复制 · 未发送" : "已预填 · 未发送";
      if (id === "sent") notice = "M-02 · 已发送，送达未知";
      if (id === "delivered") notice = "D-02 · 已送达，已读未知";
      if (id === "read") notice = "M-02 · 已读回执 V-02";
      if (id === "manual") notice += " · 转人工跟进";
      stage = ["read", "finish", "manual"].includes(id) ? "done" : id;
    }
    history.push(selected.label + " · " + (stage === "done" ? notice : steps[stage][0]));
  }
  return { view, act };
}
