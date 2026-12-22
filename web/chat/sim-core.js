// 仅在当前页面内演示合成案。无平台会话、网络请求、真实授权或外发。
export function createCore() {
  const history = [];
  let stage = "assembly";
  let fault = "";
  let generation = 0;
  let proposal = 0;
  const stages = {
    assembly: ["检查五个端口", "合成案 SIM-02 尚未启动。", "检查身份、消息、理赔核心、脱敏模型和时钟。", "检查并装配"],
    assign: ["核对案件分派", "模拟装配通过，顾问还不能查阅案件。", "核对同机构归属，仅给本案顾问分派 SIM-02。", "模拟分派本案"],
    draft: ["生成顾问草稿", "本案顾问已获授权。", "读取合成进度，交给模拟脱敏模型起草。", "模拟起草"],
    review: ["顾问确认", "合成草稿待确认，尚未发送。", "核对草稿后模拟发送，等待站内回执。", "确认并模拟发送"],
    receipt: ["核对消息回执", "已登记模拟发送，送达情况待核对。", "按原消息编号回查，不重复发送。", "回查模拟回执"],
    done: ["合成演练完成", "已核对 SIM-02 的模拟站内回执。未连接外部系统。", "可重置后演练端口缺失或撤权。"],
  };
  const faults = {
    identity: ["身份服务不可用，无法核实顾问。", "恢复模拟身份服务后重新检查。", "恢复身份服务"],
    message: ["消息通道未配置，不能发送通知。", "补齐模拟通道后重新检查。", "补齐消息通道"],
    claim: ["理赔核心未连接，无法查询案件。", "恢复合成案件查询后重新检查。", "恢复理赔核心"],
    clock: ["时钟不可用，无法核对回执时间。", "恢复模拟时钟后重新检查。", "恢复时钟"],
    gateway: ["脱敏模型网关未就绪，启动被拦截。", "补齐模拟网关配置，再检查全部端口。", "模拟补齐网关"],
    scope: ["顾问和案件分属不同机构，拒绝分派。", "改选本机构顾问，重新核对分派。", "改选本机构顾问"],
    revoked: ["顾问授权已撤销，案件进度和草稿已清空，禁止发送。", "重新分派并生成新草稿，旧授权不能恢复。", "重新模拟分派"],
    outside: ["当前顾问只获分派 SIM-02。未读取另一合成案，也未生成草稿。", "回到已分派案件再起草。", "返回本案"],
    observer: ["管理观察席只能查看回执，不能确认或发送提案。草稿仍待本案顾问处理。", "返回本案顾问席后核对草稿。", "返回本案顾问席"],
    stale: ["收到新的合成补件事件，原提案已过期，禁止发送。", "先按最新案情重新起草，再由顾问确认。", "查看最新进度"],
    delay: ["回执延迟，无法确认送达。", "保留原消息编号，稍后再次回查。", "模拟回执到达"],
  };
  const risks = {
    assembly: ["gateway", "模拟缺少网关"],
    assign: ["scope", "模拟跨机构分派"],
    draft: ["revoked", "模拟撤权"],
    review: ["revoked", "模拟撤权"],
    receipt: ["delay", "模拟回执延迟"],
  };
  function view() {
    const [title, detail, next, label] = stages[stage];
    const problem = faults[fault];
    const actions = [];
    if (problem) {
      actions.push({ id: "recover-" + fault, label: problem[2], kind: "primary" });
    } else if (label) {
      const [id, riskLabel] = risks[stage];
      actions.push({ id: stage, label, kind: "primary" }, { id, label: riskLabel, kind: "risk" });
      if (stage === "draft") actions.push({ id: "outside", label: "模拟读取未分派案", kind: "risk" });
      if (stage === "review") {
        actions.push(
          { id: "observer", label: "模拟观察席确认", kind: "risk" },
          { id: "stale", label: "模拟新补件使提案过期", kind: "risk" },
        );
      }
      if (stage === "assembly") {
        for (const [port, name] of Object.entries({ identity: "身份", message: "消息", claim: "理赔核心", clock: "时钟" })) {
          actions.push({ id: port, label: "模拟" + name + "故障", kind: "risk" });
        }
      }
    }
    const ready = stage !== "assembly";
    const assigned = ready && stage !== "assign";
    const sent = stage === "receipt" || stage === "done";
    const advisorAuth = assigned ? "本案顾问 · 第 " + generation + " 次授权" : fault === "revoked" ? "已撤权" : "未授权";
    const roleFacts = fault === "observer"
      ? [["当前模拟角色", "观察席（只读）"], ["案件授权", advisorAuth]]
      : [["身份", advisorAuth]];
    const facts = [
      ...roleFacts,
      ["消息", sent ? "模拟消息 01 · " + (stage === "done" ? "已回执" : "待回执") : ready ? "未发送" : "待检查"],
      ["理赔核心", assigned ? "仅限 SIM-02" : "不可读取"],
      ["脱敏模型", ready ? "模拟就绪" : "待检查"],
      ["时钟", ready ? "模拟墙钟 · 不可快进" : "待检查"],
    ];
    if (stage === "assembly" && fault) {
      const port = { identity: "身份", message: "消息", claim: "理赔核心", gateway: "脱敏模型", clock: "时钟" }[fault];
      const entry = facts.find(([name]) => name === port);
      if (entry) entry[1] = "未就绪 · 拒绝启动";
    }
    if (ready) facts.push(["装配范围", "五个端口为合成装配，正式接入待授权和联验"]);
    if (stage === "review" && !fault) {
      facts.push(
        ["待确认提案", "本案合成提案 " + proposal + " · 待顾问确认"],
        ["合成草稿", "已收到您的补充材料，顾问正在核对。"],
      );
    }
    if (fault === "stale") facts.push(["最新事件", "本案合成补件已到 · 旧提案 " + proposal + " 已作废"]);
    return {
      title, detail: problem ? "当前操作已暂停，未推进后续步骤。" : detail,
      blocked: problem?.[0] ?? "", next: problem?.[1] ?? next, facts, actions, history: [...history],
    };
  }
  function act(id) {
    const action = view().actions.find(item => item.id === id);
    if (!action) return;
    if (fault) {
      if (fault === "revoked") {
        generation++;
        stage = "draft";
      }
      if (fault === "stale") stage = "draft";
      fault = "";
      history.push(action.label);
    } else if (action.kind === "risk") {
      fault = id;
      if (fault === "revoked") stage = "assign";
      history.push(faults[fault][0]);
    } else {
      if (stage === "assign") generation++;
      if (stage === "draft") proposal++;
      stage = { assembly: "assign", assign: "draft", draft: "review", review: "receipt", receipt: "done" }[stage];
      history.push(stages[stage][1]);
    }
  }
  return { view, act };
}
