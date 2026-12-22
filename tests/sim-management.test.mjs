import { expect, it } from "vitest";
import { createManagement } from "../web/chat/sim-management.js";

const spokenSource = "刚才点错了，我希望工作人员到现场查勘。";
const offlineTranscript = "刚才点错了,我希望工作人员到现场查看。";

function expectAudioEvidenceHidden(view) {
  expect(view).not.toHaveProperty("audio");
  expect(JSON.stringify(view)).not.toContain(spokenSource);
  expect(JSON.stringify(view)).not.toContain(offlineTranscript);
}

it("合成管理演练暴露缺回执、录音超时和话术早发，恢复后按岗位办到撤回终态", () => {
  const management = createManagement();
  const advance = () => management.act(management.view().actions.find(action => action.kind === "primary").id);

  expect(management.view().facts).toContainEqual(["邀请后评分", "0 / 0，暂无分母"]);
  management.act("missing-receipt");
  expect(management.view().blocked).toContain("缺少本案的客户触达回执");
  expect(management.view().next).toBe("登记待取证并重新核对");
  const beforeInvalid = management.view();
  management.act("inspect");
  expect(management.view()).toEqual(beforeInvalid);
  advance();
  expect(management.view().blocked).toBe("");
  expect(management.view().facts).toContainEqual(["邀请后评分", "0 / 0，暂无分母"]);
  advance();

  expectAudioEvidenceHidden(management.view());
  advance();
  expect(management.view().audio).toBe(spokenSource);
  expect(management.view().facts).toEqual(expect.arrayContaining([
    ["合成原句", spokenSource],
    ["离线实测转写", offlineTranscript],
    ["待人工核对", "「查勘」被识别为「查看」，须以客户确认回执为准"],
  ]));
  management.act("audio-timeout");
  expect(management.view().blocked).toContain("更正暂停");
  expect(management.view().facts).toContainEqual(["转写", "未返回"]);
  expectAudioEvidenceHidden(management.view());
  advance();
  expect(management.view().audio).toBe(spokenSource);
  expect(management.view().facts).toContainEqual(["离线实测转写", offlineTranscript]);
  advance();
  expectAudioEvidenceHidden(management.view());
  expect(management.view().facts).toContainEqual(["更正依据", "SIM-02 客户现场查勘确认回执"]);
  advance();
  expect(management.view().facts).toContainEqual(["岗位待办", "核实车牌录入差异"]);
  advance();
  expect(management.view().blocked).toContain("等待当案顾问裁决");
  advance();
  expect(management.view().blocked).toBe("");
  advance();

  management.act("early-publish");
  expect(management.view().blocked).toContain("发布请求被拒绝");
  advance();
  const remaining = [];
  for (let order = 0; order < 5; order += 1) {
    remaining.push(management.view().actions.find(action => action.kind === "primary").id);
    advance();
  }
  expect(remaining).toEqual(["business", "compliance", "publish", "adopt", "withdraw"]);
  const finished = management.view();
  expect(finished.actions).toEqual([]);
  expect(finished.facts).toContainEqual(["当前可采纳话术", "无"]);
  expect(finished.history.at(-1)).toContain("再次采纳被拒绝");
  management.act("publish");
  expect(management.view()).toEqual(finished);
  expect(createManagement().view().history).toEqual([]);
});

it.each([
  ["拒绝", ["audio-deny"]],
  ["撤回", ["audio-consent", "audio-revoke"]],
  ["超时后撤回", ["audio-consent", "audio-timeout", "audio-revoke"]],
])("录音%s后不再显示转写，人工抽检与风险核查仍能继续", (_, choices) => {
  const session = createManagement();
  session.act("inspect");
  session.act("check");
  expectAudioEvidenceHidden(session.view());
  for (const id of choices) session.act(id);
  const manual = session.view();
  expect(manual.title).toContain("人工抽检");
  expect(manual.history.at(-1)).toContain("人工核对");
  for (const id of ["recover", "check", "audio-consent", "audio-timeout"]) session.act(id);
  expect(session.view()).toEqual(manual);
  for (const id of ["correct", "risk-review", "handoff", "draft", "business", "compliance", "publish", "adopt", "withdraw"]) {
    expectAudioEvidenceHidden(session.view());
    session.act(id);
  }
  expect(session.view().actions).toEqual([]);
  expectAudioEvidenceHidden(session.view());
});

it("助手失败时不放行，顾问及风控复核岗按同案凭证恢复并留痕", () => {
  const session = createManagement();
  session.act("inspect");
  session.act("audio-deny");
  for (const [fault, reason, action] of [
    ["profile-missing", "画像审计助手", "correct"],
    ["risk-missing", "风险助手", "risk-review"],
    ["survey-timeout", "查勘助手", "handoff"],
    ["flow-timeout", "流程助手", "handoff"],
  ]) {
    session.act(fault);
    const blocked = session.view();
    expect(blocked.blocked).toContain(reason);
    expect(blocked.next).toBeTruthy();
    session.act(action);
    expect(session.view()).toEqual(blocked);
    session.act("recover");
    expect(session.view().actions[0].id).toBe(action);
    if (action === "handoff") {
      expect(session.view().blocked).toContain("顾问裁决");
      expect(session.view().facts).toContainEqual(["自动发送", "暂停"]);
    } else session.act(action);
  }
  session.act("handoff");
  const history = session.view().history.join(" ");
  expect(history).toContain("线上自助更正为现场查勘");
  expect(history).toContain("未作欺诈认定");
  expect(history).toContain("当案顾问接手");
});

it.each([
  ["risk-missing", ["补件回执", "跨案，已排除"], ["SIM-02 报案原件", "末位 8"]],
  ["risk-original-missing", ["SIM-02 报案原件", "待调取"], ["SIM-02 补件回执", "末位 8"]],
])("风控复核凭证不足时保留同案依据并禁止确认差异（%s）", (fault, excludedEvidence, retainedEvidence) => {
  const session = createManagement();
  for (const id of ["inspect", "audio-deny", "correct", fault]) session.act(id);

  const blocked = session.view();
  expect(blocked.facts).toEqual(expect.arrayContaining([
    excludedEvidence,
    retainedEvidence,
    ["核查状态", "待核实，无法确认差异原因"],
  ]));
  expect(blocked.actions.map(action => action.id)).toEqual(["recover"]);
  session.act("risk-review");
  expect(session.view()).toEqual(blocked);

  session.act("recover");
  expect(session.view().facts).toEqual(expect.arrayContaining([
    ["SIM-02 报案原件", "末位 8"],
    ["SIM-02 补件回执", "末位 8"],
    ["核查状态", "待风控岗复核"],
  ]));
  expect(session.view().history.at(-1)).toContain("仍须人工核查");
  session.act("risk-review");
  expect(session.view().history.at(-1)).toContain("未作欺诈认定");
});

it.each([
  ["电话报案", "audio-phone", "离线实测转写"],
  ["顾问侧会话", "audio-advisor", "待核对摘要"],
])("合成%s须独立授权，撤回及凭证缺失均交当案顾问", (label, touchpoint, contentField) => {
  for (const [exit, expected] of [["audio-revoke", "撤回"], ["audio-missing", "凭证缺失转人工"]]) {
    const session = createManagement();
    session.act("inspect");
    if (touchpoint === "audio-advisor") session.act(touchpoint);
    expect(session.view().facts).toContainEqual(["录音触点", label]);
    expect(session.view().audioReceipts).toEqual([]);
    expect(session.view().facts.some(([field]) => field === contentField)).toBe(false);
    session.act("audio-consent");
    expect(session.view().facts.some(([field]) => field === contentField)).toBe(true);
    session.act(exit);
    const manual = session.view();
    expectAudioEvidenceHidden(manual);
    expect(manual.facts.some(([field]) => field === contentField)).toBe(false);
    expect(manual.audioReceipts).toEqual([
      { touchpoint, event: "同意", role: "合成客户" },
      { touchpoint, event: expected, role: exit === "audio-revoke" ? "合成客户" : "演练记录" },
    ]);
    session.act("profile-missing");
    session.act("correct");
    expect(session.view().audioReceipts).toEqual(manual.audioReceipts);
    session.act("recover");
    session.act("correct");
    expect(session.view().audioReceipts.at(-1)).toEqual({
      touchpoint, event: "已核实客户意向", role: "当案顾问",
    });
    expect(session.view().title).toBe("人工复核反欺诈提示");
  }
});

it("触点切换不继承授权、摘录、操作历史或结构化回执", () => {
  const session = createManagement();
  session.act("inspect");
  session.act("audio-consent");
  expect(session.view().audio).toBe(spokenSource);
  expect(session.view().history.at(-1)).toBe("电话报案：客户同意仅为本案查勘偏好核对使用合成转写。");
  session.act("audio-timeout");
  expect(session.view().history.at(-1)).toContain("电话报案：模拟转写超时");
  session.act("audio-advisor");
  expectAudioEvidenceHidden(session.view());
  expect(session.view().audioReceipts).toEqual([]);
  expect(session.view().history.some(entry => entry.includes("电话报案") || entry.includes("转写"))).toBe(false);
  session.act("audio-consent");
  expectAudioEvidenceHidden(session.view());
  expect(session.view().facts.some(([field]) => field === "待核对摘要")).toBe(true);
  expect(session.view().history.at(-1)).toBe("顾问侧会话：客户同意仅为本案沟通意向核对使用合成摘要。");
  expect(session.view().history.some(entry => entry.includes("电话报案"))).toBe(false);
  session.act("audio-phone");
  expect(session.view().facts.some(([field]) => field === "待核对摘要")).toBe(false);
  expect(session.view().audioReceipts).toEqual([
    { touchpoint: "audio-phone", event: "同意", role: "合成客户" },
  ]);
  expect(session.view().history.some(entry => entry.includes("顾问侧会话"))).toBe(false);
  expect(session.view().history.filter(entry => entry.startsWith("电话报案："))).toHaveLength(2);
});

it("顾问侧会话撤回授权与拒绝退出仅使用会话摘要文案且不含转写", () => {
  const revoked = createManagement();
  for (const action of ["inspect", "audio-advisor", "audio-consent", "audio-revoke"]) revoked.act(action);
  expect(revoked.view().history.at(-1)).toBe("顾问侧会话：客户撤回授权，已停止展示会话摘要，改由顾问人工核对。");
  expect(revoked.view().history.at(-1)).not.toContain("转写");

  const denied = createManagement();
  for (const action of ["inspect", "audio-advisor", "audio-deny"]) denied.act(action);
  expect(denied.view().history.at(-1)).toBe("顾问侧会话：客户拒绝使用会话摘要，改由顾问人工核对。");
  expect(denied.view().history.at(-1)).not.toContain("转写");
  expect(denied.view().history.at(-1)).not.toContain("录音");

  const phoneRevoked = createManagement();
  for (const action of ["inspect", "audio-consent", "audio-revoke"]) phoneRevoked.act(action);
  expect(phoneRevoked.view().history.at(-1)).toBe("电话报案：客户撤回授权，已停止展示转写，改由顾问人工核对。");
});

it.each([
  ["audio-phone", "电话转写"],
  ["audio-advisor", "会话摘要"],
])("授权后顾问凭独立回执核对触点依据与客户意向（%s）", (touchpoint, basis) => {
  const session = createManagement();
  session.act("inspect");
  if (touchpoint === "audio-advisor") session.act(touchpoint);
  session.act("audio-consent");
  session.act("check");
  expect(session.view().facts).toContainEqual(["待当案顾问核对", basis + "依据与独立客户确认回执"]);
  expect(session.view().actions[0].label).toBe("核对" + basis + "依据并确认客户意向");

  session.act("profile-missing");
  session.act("correct");
  expect(session.view().audioReceipts).toEqual([{ touchpoint, event: "同意", role: "合成客户" }]);
  session.act("recover");
  session.act("correct");
  expect(session.view().audioReceipts.at(-1)).toEqual({
    touchpoint, event: "已核对" + basis + "依据并核实客户意向", role: "当案顾问", basis,
  });
  expectAudioEvidenceHidden(session.view());
});

it("拒绝使用顾问侧会话后只留当案顾问意向确认回执", () => {
  const session = createManagement();
  for (const action of ["inspect", "audio-advisor", "audio-deny", "correct"]) session.act(action);
  expect(session.view().audioReceipts.at(-1)).toEqual({
    touchpoint: "audio-advisor", event: "已核实客户意向", role: "当案顾问",
  });
  expect(session.view().facts).toContainEqual(["拒绝回执", "拒绝 · 合成客户"]);
  expect(session.view().facts).toContainEqual(["核实回执", "已核实客户意向 · 当案顾问"]);
});

it("右侧回执表按事件类型区分中文回执标签，不再统一标为合成回执", () => {
  const revokeFlow = createManagement();
  for (const action of ["inspect", "audio-advisor", "audio-consent", "audio-revoke", "correct"]) {
    revokeFlow.act(action);
  }
  expect(revokeFlow.view().facts).toEqual(expect.arrayContaining([
    ["同意回执", "同意 · 合成客户"],
    ["撤回回执", "撤回 · 合成客户"],
    ["核实回执", "已核实客户意向 · 当案顾问"],
  ]));
  expect(revokeFlow.view().facts.some(([label]) => label === "合成回执")).toBe(false);

  const missingFlow = createManagement();
  for (const action of ["inspect", "audio-missing"]) missingFlow.act(action);
  expect(missingFlow.view().facts).toContainEqual(["凭证缺失回执", "凭证缺失转人工 · 演练记录"]);
  expect(missingFlow.view().facts.some(([label]) => label === "合成回执")).toBe(false);

  const basisFlow = createManagement();
  for (const action of ["inspect", "audio-advisor", "audio-consent", "check", "correct"]) basisFlow.act(action);
  expect(basisFlow.view().facts).toContainEqual(["核实回执", "已核对会话摘要依据并核实客户意向 · 当案顾问"]);
});
