// SIM-02 使用固定合成回执，所有动作只更新当前页面内存。
const stages = [
  {
    id: "inspect",
    title: "核对管理证据",
    detail: "先核对诉求、邀评和评分各自的证据。",
    next: "核对本案材料追问和邀评回执。",
    facts: [["材料诉求", "1 条，追问 1 次"], ["邀评触达", "0 / 1，只有邀评资格"], ["邀请后评分", "0 / 0，暂无分母"]],
    label: "核对并登记整改",
    record: "材料追问归到原诉求。缺独立触达回执，未把邀评资格计入评分分母。",
    failure: {
      id: "missing-receipt",
      label: "模拟收到缺回执的评分",
      reason: "评分引用了邀评，但缺少本案的客户触达回执，不能纳入邀请后评分。",
      recoverLabel: "登记待取证并重新核对",
      recovered: "缺回执的评分已标为待取证。评分分母仍为零。",
    },
  },
  {
    id: "correct",
    title: "复核报案转写与画像",
    detail: "本页模拟录音接口返回预置转写。顾问可依据合成客户的明确选择修正查勘偏好。",
    next: "比对原投影与本案客户办理记录，留下更正依据。",
    facts: [["转写摘录", "刚才点错了，我希望工作人员到现场查勘。"], ["当前画像", "线上自助，待复核"], ["更正依据", "SIM-02 客户现场查勘确认回执"]],
    label: "采信客户确认并记录更正",
    record: "顾问按本案客户确认将查勘偏好更正为现场查勘，保留原记录及更正依据。",
    failure: {
      id: "audio-timeout",
      label: "模拟录音接口超时",
      reason: "合成录音接口超时，转写未返回。查勘偏好更正暂停。",
      facts: [["转写", "未返回"], ["当前画像", "线上自助，待复核"]],
      recoverLabel: "重试合成录音接口",
      recovered: "合成录音接口重试返回预置转写，现在可以核对客户确认。",
    },
  },
  {
    id: "risk-review",
    title: "人工复核风险提示",
    detail: "复核助手发现车牌末位与材料参考值不一致，顾问需要核对来源。提示状态为待核实。",
    next: "用本案的合成补件回执复核疑点。",
    facts: [["证据", "初次提交与补件回执"], ["对客可见", "材料核验进度"], ["岗位待办", "核实车牌录入差异"]],
    label: "确认录入差异并结束核查",
    record: "顾问核对合成凭证，确认仅为录入差异并记录核查依据。",
  },
  {
    id: "handoff",
    title: "处理后台建议冲突",
    detail: "查勘助手建议安排现场，流程助手仍引用旧的线上自助记录。两条建议发生冲突，系统暂停自动发送。",
    next: "由当案顾问按已确认的现场查勘偏好选择一条办理路径。",
    facts: [["建议范围", "同案内部可见"], ["自动发送", "暂停"], ["处理人", "当案顾问"]],
    label: "人工接手并保留现场查勘建议",
    record: "当案顾问接手，旧建议失效。只保留符合当前客户确认的现场查勘建议。",
    blocked: "两条后台建议冲突，等待当案顾问裁决。",
  },
  {
    id: "draft",
    title: "提交整改复验与话术候选",
    detail: "按原承诺和同一时间口径重算合成反馈，登记比对结果。",
    next: "用合成反馈证据登记话术候选，交业务岗审核。",
    facts: [["按约反馈", "复验前 0 / 1，复验后 1 / 1"], ["候选话术", "我会核对现场查勘安排，确认后在群里告知您。"]],
    label: "登记复验结果并提交候选",
    record: "已登记按约反馈复验结果。话术候选尚未生效。",
  },
  {
    id: "business",
    title: "业务岗审核",
    detail: "业务岗核对候选对应的办理动作与本案证据。",
    next: "登记业务审核，再交独立的合规岗。",
    facts: [["版本", "SIM-02 话术第 1 版"], ["合规审核", "待审"], ["建议采纳", "不可用"]],
    label: "通过业务审核",
    record: "业务岗审核通过。合规审核仍待完成。",
    failure: {
      id: "early-publish",
      label: "尝试未双审发布",
      reason: "缺业务和合规审核。发布请求被拒绝，未生成可采纳版本。",
      recoverLabel: "返回业务审核",
      recovered: "已回到待审核候选。",
    },
  },
  {
    id: "compliance",
    title: "合规岗审核",
    detail: "合规岗核对适用范围与承诺边界。",
    next: "用独立岗位完成审核，再交发布岗。",
    facts: [["业务审核", "已通过"], ["对客承诺", "说明反馈安排"], ["建议采纳", "不可用"]],
    label: "通过合规审核",
    record: "合规岗审核通过，候选可由发布岗启用。",
  },
  {
    id: "publish",
    title: "发布岗启用版本",
    detail: "两个审核回执均已绑定当前版本。",
    next: "确认版本及案范围，仅发布本案合成建议。",
    facts: [["适用案件", "SIM-02"], ["审核回执", "业务、合规各 1 份"]],
    label: "发布本案话术",
    record: "发布岗启用了本案第 1 版，顾问可采纳。",
  },
  {
    id: "adopt",
    title: "顾问采纳当前版本",
    detail: "第 1 版已进入本案建议，留存顾问的采纳回执。",
    next: "由当案顾问核对内容并采纳。",
    facts: [["当前建议", "第 1 版，已生效"], ["采纳范围", "当案顾问"]],
    label: "采纳当前话术",
    record: "当案顾问成功采纳第 1 版。",
  },
  {
    id: "withdraw",
    title: "撤回话术并复验",
    detail: "发布岗撤回第 1 版后，旧版本仍保留在审计记录中。",
    next: "撤回版本，再核验旧建议的采纳请求是否被拒绝。",
    facts: [["当前建议", "第 1 版，已生效"], ["采纳回执", "1 份"]],
    label: "撤回话术并核验旧版采纳",
    record: "发布岗撤回第 1 版。再次采纳被拒绝，历史仍可查看。",
  },
  {
    title: "合成管理复验完成",
    detail: "已留存分母核对、画像更正、风险复核、后台冲突裁决、双审与撤回结果。",
    next: "查看办理记录。正式接线须经各项专项授权和验收。",
    facts: [["当前可采纳话术", "无"], ["历史审计", "保留第 1 版和撤回记录"], ["演练数据", "SIM-02 固定合成回执"]],
  },
];

export function createManagement() {
  let index = 0;
  let interrupted = false;
  const history = [];

  function view() {
    const stage = stages[index];
    const actions = [];
    if (interrupted) {
      actions.push({ id: "recover", label: stage.failure.recoverLabel, kind: "primary" });
    } else {
      if (stage.id) actions.push({ id: stage.id, label: stage.label, kind: "primary" });
      if (stage.failure) actions.push({ id: stage.failure.id, label: stage.failure.label, kind: "risk" });
    }
    return {
      title: stage.title,
      detail: stage.detail,
      blocked: interrupted ? stage.failure.reason : stage.blocked ?? "",
      next: interrupted ? stage.failure.recoverLabel : stage.next,
      facts: [["案件", "SIM-02 · 合成演练"], ...(interrupted && stage.failure.facts ? stage.failure.facts : stage.facts)]
        .map(([label, value]) => [label, value]),
      actions,
      history: [...history],
    };
  }

  function act(id) {
    const stage = stages[index];
    if (!view().actions.some(action => action.id === id)) return;
    if (interrupted) {
      interrupted = false;
      history.push(stage.failure.recovered);
    } else if (id === stage.failure?.id) {
      interrupted = true;
      history.push(stage.failure.reason);
    } else {
      history.push(stage.record);
      index += 1;
    }
  }

  return { view, act };
}
