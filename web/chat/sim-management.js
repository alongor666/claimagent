// SIM-02 使用固定合成回执，所有动作只更新当前页面内存。
const spokenSource = "刚才点错了，我希望工作人员到现场查勘。";
const offlineTranscript = "刚才点错了,我希望工作人员到现场查看。";
const stages = [
  {
    id: "inspect",
    title: "核对管理证据",
    detail: "先核对诉求、邀评和评分各自的证据。",
    next: "核对本案材料追问和邀评回执。",
    facts: [["材料诉求", "1 条，追问 1 次"], ["邀评触达", "0 / 1，只有邀评资格"], ["邀请后评分", "0 / 0，暂无分母"]],
    label: "核对并登记整改",
    record: "材料追问归到原诉求。缺独立触达回执，未把邀评资格计入评分分母。",
    failures: [{
      id: "missing-receipt",
      label: "模拟收到缺回执的评分",
      reason: "评分引用了邀评，但缺少本案的客户触达回执，不能纳入邀请后评分。",
      recoverLabel: "登记待取证并重新核对",
      recovered: "缺回执的评分已标为待取证。评分分母仍为零。",
    }],
  },
  {
    id: "audio-consent",
    title: "确认报案录音使用范围",
    detail: "同意后可核对离线合成音频的实测结果，仅供顾问核对本案查勘偏好。此页不录音、不上传，也不运行转写。",
    next: "可拒绝使用录音，改由顾问直接核对客户确认回执。",
    facts: [["使用字段", "本案查勘意向摘录"], ["留存", "仅在核对时展示，退出后不保留摘录"], ["授权", "尚未同意"]],
    label: "客户同意本次模拟核对",
    record: "客户同意仅为本案查勘偏好核对使用合成转写。",
  },
  {
    id: "check",
    title: "核对合成音频的离线转写",
    detail: "对照离线首验的原句和转写结果。试听仅在浏览器本机朗读预置原句。可随时撤回授权。",
    next: "结束转写核对后，由顾问独立核对客户确认回执。",
    facts: [
      ["授权", "仅限本次合成核对"],
      ["合成原句", spokenSource],
      ["离线实测转写", offlineTranscript],
      ["待人工核对", "「查勘」被识别为「查看」，须以客户确认回执为准"],
      ["当前画像", "线上自助，待复核"],
    ],
    label: "结束转写核对，转人工复核",
    record: "已结束本次转写核对，不保留摘录。画像仍待顾问复核。",
    failures: [{
      id: "audio-timeout",
      label: "模拟转写超时",
      reason: "模拟转写超时，当前无可核对的摘录。查勘偏好更正暂停。",
      facts: [["转写", "未返回"], ["当前画像", "线上自助，待复核"]],
      recoverLabel: "模拟重试转写",
      recovered: "模拟重试完成，恢复离线结果供核对。顾问仍须确认客户意向。",
    }],
  },
  {
    id: "correct",
    title: "人工抽检并纠正画像",
    detail: "画像审计助手只比对本案画像与客户选择。两者不一致时抽检，助手无权改写偏好。",
    next: "顾问核对客户确认回执，保留原值、更正结果和依据。",
    facts: [["原画像", "线上自助，待复核"], ["更正依据", "SIM-02 客户现场查勘确认回执"], ["复核人", "当案顾问"]],
    label: "采信客户确认并记录更正",
    record: "当案顾问完成画像抽检，依据 SIM-02 客户确认回执将线上自助更正为现场查勘。",
    failures: [{
      id: "profile-missing",
      label: "模拟缺少客户确认",
      reason: "画像审计助手未找到本案确认回执，保留原画像，不能凭转写更正。",
      facts: [["原画像", "线上自助，待复核"], ["更正依据", "缺少客户确认"]],
      recoverLabel: "顾问重新向客户核实",
      recovered: "顾问取得本案客户确认回执，恢复画像抽检。",
    }],
  },
  {
    id: "risk-review",
    title: "人工复核反欺诈提示",
    detail: "风险助手只比对本案车牌末位，差异仅作待核实提示，不构成欺诈认定。客户仅见材料核验进度。",
    next: "模拟风控复核岗核对本案原件与补件回执，不自动拒赔或改变赔付。",
    facts: [
      ["初次录入", "末位 3"],
      ["SIM-02 报案原件", "末位 8"],
      ["SIM-02 补件回执", "末位 8"],
      ["核查状态", "待风控岗复核"],
      ["岗位待办", "核实车牌录入差异"],
    ],
    label: "风控复核岗确认录入差异",
    record: "风控复核岗比对原件与补件，确认仅为录入差异，未作欺诈认定。",
    failures: [
      {
        id: "risk-missing",
        label: "模拟补件回执跨案",
        reason: "风险助手拒绝引用他案补件。缺少同案补件，疑点待人工核实。",
        facts: [
          ["初次录入", "末位 3"],
          ["SIM-02 报案原件", "末位 8"],
          ["补件回执", "跨案，已排除"],
          ["核查状态", "待核实，无法确认差异原因"],
        ],
        recoverLabel: "复核岗调取同案合成补件",
        recovered: "风控复核岗已取得同案补件，仍须人工核查。",
      },
      {
        id: "risk-original-missing",
        label: "模拟无法调取报案原件",
        reason: "风险助手只取得本案补件。缺少报案原件，疑点待人工核实。",
        facts: [
          ["初次录入", "末位 3"],
          ["SIM-02 报案原件", "待调取"],
          ["SIM-02 补件回执", "末位 8"],
          ["核查状态", "待核实，无法确认差异原因"],
        ],
        recoverLabel: "复核岗调取同案合成原件",
        recovered: "风控复核岗已取得同案原件，仍须人工核查。",
      },
    ],
  },
  {
    id: "handoff",
    title: "处理后台建议冲突",
    detail: "查勘助手建议安排现场，流程助手仍引用旧的线上自助记录。两条建议发生冲突，系统暂停自动发送。",
    next: "由当案顾问按已确认的现场查勘偏好选择一条办理路径。",
    facts: [["助手权限", "同案只读，仅提建议"], ["自动发送", "暂停"], ["处理人", "当案顾问"]],
    label: "人工接手并保留现场查勘建议",
    record: "当案顾问接手，旧建议失效。只保留符合当前客户确认的现场查勘建议。",
    blocked: "两条后台建议冲突，等待当案顾问裁决。",
    failures: [
      {
        id: "survey-timeout", label: "模拟查勘助手超时",
        reason: "查勘助手未能复查现场安排，暂停发送，不能自动采用旧流程。",
        recoverLabel: "顾问人工核对查勘安排",
        recovered: "顾问已核实现场安排，仍须裁决两条建议。",
      },
      {
        id: "flow-timeout", label: "模拟流程助手超时",
        reason: "流程助手未能刷新办理记录，暂停发送，不能沿用旧偏好。",
        recoverLabel: "顾问调取本案更正记录",
        recovered: "顾问已找回本案更正记录，仍须裁决两条建议。",
      },
    ],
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
    failures: [{
      id: "early-publish",
      label: "尝试未双审发布",
      reason: "缺业务和合规审核。发布请求被拒绝，未生成可采纳版本。",
      recoverLabel: "返回业务审核",
      recovered: "已回到待审核候选。",
    }],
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

const audioTouchpoints = {
  "audio-phone": {
    label: "电话报案",
    source: "SIM-02 预置合成电话音频和离线转写",
    purpose: "核对报案时的查勘意向",
  },
  "audio-advisor": {
    label: "顾问侧会话",
    source: "SIM-02 预置合成会话摘要",
    purpose: "核对会话中的客户摘要和查勘意向",
  },
};

export function createManagement() {
  let index = 0;
  let interrupted;
  const preHistory = [];
  const postHistory = [];
  let touchpoint = "audio-phone";
  let audioBasis;
  const consentIndex = stages.findIndex(stage => stage.id === "audio-consent");
  const checkIndex = stages.findIndex(stage => stage.id === "check");
  const audioSessions = Object.fromEntries(Object.keys(audioTouchpoints).map(id => [
    id, { index: consentIndex, interrupted: undefined, receipts: [], history: [] },
  ]));

  function recordHistory(entry) {
    if (index < consentIndex) {
      preHistory.push(entry);
    } else if (index <= checkIndex) {
      audioSessions[touchpoint].history.push(`${audioTouchpoints[touchpoint].label}：${entry}`);
    } else {
      postHistory.push(entry);
    }
  }

  function receipt(event, role, basis) {
    audioSessions[touchpoint].receipts.push({ touchpoint, event, role, ...(basis ? { basis } : {}) });
  }

  function receiptLabel(event) {
    if (event === "同意") return "同意回执";
    if (event === "撤回") return "撤回回执";
    if (event === "拒绝") return "拒绝回执";
    if (event === "凭证缺失转人工") return "凭证缺失回执";
    if (event.startsWith("已核")) return "核实回执";
    return "合成回执";
  }

  function view() {
    const stage = stages[index];
    const actions = [];
    const reviewAudioBasis = stage.id === "correct" && !interrupted ? audioBasis : undefined;
    if (interrupted) {
      actions.push({ id: "recover", label: interrupted.recoverLabel, kind: "primary" });
    } else {
      if (stage.id) {
        let label = stage.label;
        if (stage.id === "check" && touchpoint === "audio-advisor") label = "结束摘要核对，转人工复核";
        if (reviewAudioBasis) label = "核对" + reviewAudioBasis + "依据并确认客户意向";
        actions.push({ id: stage.id, label, kind: "primary" });
      }
      for (const { id, label } of stage.failures ?? []) {
        if (id !== "audio-timeout" || touchpoint === "audio-phone") actions.push({ id, label, kind: "risk" });
      }
      if (stage.id === "audio-consent") actions.push({ id: "audio-deny", label: "拒绝录音，改人工核对", kind: "secondary" });
    }
    if (stage.id === "check") actions.push({ id: "audio-revoke", label: "撤回授权，改人工核对", kind: "secondary" });
    const inAudio = stage.id === "audio-consent" || stage.id === "check";
    const phone = touchpoint === "audio-phone";
    const source = audioTouchpoints[touchpoint];
    const receipts = audioSessions[touchpoint].receipts;
    if (inAudio) {
      for (const [id, option] of Object.entries(audioTouchpoints)) {
        if (id !== touchpoint) actions.push({ id, label: "切换到" + option.label, kind: "secondary" });
      }
      actions.push({ id: "audio-missing", label: "模拟凭证缺失，转人工", kind: "secondary" });
    }
    const stageFacts = !phone && stage.id === "check"
      ? [["授权", "仅限本次合成核对"], ["待核对摘要", "客户有现场查勘意向，须以独立确认回执为准"]]
      : interrupted?.facts ?? stage.facts;
    const title = !phone && inAudio
      ? stage.id === "check" ? "核对顾问侧会话摘要" : "确认顾问侧会话录音使用范围"
      : stage.title;
    const detail = !phone && inAudio
      ? "顾问侧会话仅使用预置合成摘要。仅当案顾问可凭独立回执核实。"
      : stage.detail;
    return {
      ...(phone && stage.id === "check" && !interrupted ? { audio: spokenSource } : {}),
      title,
      detail: interrupted ? "办理记录已保留，当前步骤暂停。" : detail,
      blocked: interrupted?.reason ?? stage.blocked ?? "",
      next: interrupted?.recoverLabel ?? (!phone && stage.id === "check"
        ? "由当案顾问凭独立客户确认回执核实会话摘要和查勘意向。"
        : stage.next),
      facts: [
        ["案件", "SIM-02 · 合成演练"],
        ...(inAudio || receipts.length ? [
          ["录音触点", source.label], ["合成来源", source.source], ["用途", source.purpose],
          ...receipts.map(({ event, role }) => [receiptLabel(event), event + " · " + role]),
        ] : []),
        ...stageFacts,
        ...(reviewAudioBasis ? [["待当案顾问核对", reviewAudioBasis + "依据与独立客户确认回执"]] : []),
      ]
        .map(([label, value]) => [label, value]),
      actions,
      history: [...preHistory, ...audioSessions[touchpoint].history, ...postHistory],
      audioReceipts: receipts.map(item => ({ ...item })),
    };
  }

  function act(id) {
    const stage = stages[index];
    if (!view().actions.some(action => action.id === id)) return;
    const failure = stage.failures?.find(item => item.id === id);
    if (id in audioTouchpoints) {
      Object.assign(audioSessions[touchpoint], { index, interrupted });
      touchpoint = id;
      ({ index, interrupted } = audioSessions[touchpoint]);
      return;
    }
    if (id === "audio-missing") {
      receipt("凭证缺失转人工", "演练记录");
      interrupted = undefined;
      recordHistory("凭证缺失，已隐藏核对内容，转当案顾问人工核实。");
      index = stages.findIndex(item => item.id === "correct");
    } else if (id === "audio-deny" || id === "audio-revoke") {
      const phone = touchpoint === "audio-phone";
      receipt(id === "audio-deny" ? "拒绝" : "撤回", "合成客户");
      interrupted = undefined;
      recordHistory(id === "audio-deny"
        ? (phone ? "客户拒绝录音，改由顾问人工核对。" : "客户拒绝使用会话摘要，改由顾问人工核对。")
        : (phone ? "客户撤回授权，已停止展示转写，改由顾问人工核对。" : "客户撤回授权，已停止展示会话摘要，改由顾问人工核对。"));
      index = stages.findIndex(item => item.id === "correct");
    } else if (interrupted) {
      recordHistory(interrupted.recovered);
      interrupted = undefined;
    } else if (failure) {
      interrupted = failure;
      recordHistory(failure.reason);
    } else {
      if (id === "audio-consent") receipt("同意", "合成客户");
      if (id === "check") audioBasis = touchpoint === "audio-phone" ? "电话转写" : "会话摘要";
      if (id === "correct") {
        const event = audioBasis ? "已核对" + audioBasis + "依据并核实客户意向" : "已核实客户意向";
        receipt(event, "当案顾问", audioBasis);
      }
      if (touchpoint === "audio-advisor" && id === "audio-consent") {
        recordHistory("客户同意仅为本案沟通意向核对使用合成摘要。");
      } else if (touchpoint === "audio-advisor" && id === "check") {
        recordHistory("已结束本次摘要核对，待当案顾问确认客户意向。");
      } else {
        recordHistory(stage.record);
      }
      index += 1;
    }
  }

  return { view, act };
}
