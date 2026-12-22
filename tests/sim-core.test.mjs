import { expect, it } from "vitest";
import { createCore } from "../web/chat/sim-core.js";

function advance(core) {
  const primary = core.view().actions.filter(item => item.kind === "primary");
  expect(primary).toHaveLength(1);
  core.act(primary[0].id);
}

it("合成案 SIM-02 顺序通过五端口检查、分派、起草、确认及回执，重置无残留", () => {
  const core = createCore();
  const initial = core.view();
  expect(initial.facts.map(([name]) => name)).toEqual(["身份", "消息", "理赔核心", "脱敏模型", "时钟"]);
  for (let step = 0; step < 5; step++) advance(core);
  expect(core.view()).toMatchObject({ actions: [], blocked: "", detail: expect.stringContaining("SIM-02") });
  expect(core.view().history).toHaveLength(5);
  expect(createCore().view()).toEqual(initial);
});

it("未分派案、只读观察席和过期提案均受阻，只能确认本案的新提案", () => {
  const core = createCore();
  advance(core);
  expect(core.view().facts).toContainEqual(["装配范围", "五个端口为合成装配，正式接入待授权和联验"]);
  advance(core);
  core.act("outside");
  expect(core.view().blocked).toContain("未读取另一合成案");
  core.act("draft");
  expect(core.view().actions.map(action => action.id)).toEqual(["recover-outside"]);
  advance(core);
  advance(core);
  expect(core.view().facts).toContainEqual(["待确认提案", "本案合成提案 1 · 待顾问确认"]);
  core.act("observer");
  core.act("review");
  expect(core.view().blocked).toContain("观察席只能查看回执");
  expect(core.view().facts).toContainEqual(["当前模拟角色", "观察席（只读）"]);
  expect(core.view().facts).toContainEqual(["案件授权", "本案顾问 · 第 1 次授权"]);
  expect(core.view().facts.map(([name]) => name)).not.toContain("身份");
  expect(core.view().facts.map(([name]) => name)).not.toContain("待确认提案");
  expect(core.view().facts.map(([name]) => name)).not.toContain("合成草稿");
  advance(core);
  expect(core.view().facts).toContainEqual(["身份", "本案顾问 · 第 1 次授权"]);
  expect(core.view().facts).toContainEqual(["待确认提案", "本案合成提案 1 · 待顾问确认"]);
  expect(core.view().facts.map(([name]) => name)).not.toContain("当前模拟角色");
  expect(core.view().facts.map(([name]) => name)).not.toContain("案件授权");
  core.act("stale");
  core.act("review");
  expect(core.view().facts).toContainEqual(["最新事件", "本案合成补件已到 · 旧提案 1 已作废"]);
  expect(core.view().facts.map(([name]) => name)).not.toContain("合成草稿");
  advance(core);
  advance(core);
  expect(core.view().facts).toContainEqual(["待确认提案", "本案合成提案 2 · 待顾问确认"]);
  advance(core);
  advance(core);
  expect(core.view().history.filter(item => item.includes("已登记模拟发送"))).toHaveLength(1);
});

it.each(["identity", "message", "claim", "gateway", "clock"])("缺少 %s 时拒绝装配，补齐后才可分派", fault => {
  const core = createCore();
  core.act(fault);
  expect(core.view().facts.filter(([, value]) => value.includes("拒绝启动"))).toHaveLength(1);
  core.act("assembly");
  expect(core.view().actions.map(action => action.id)).toEqual(["recover-" + fault]);
  advance(core);
  expect(core.view().title).toBe("检查五个端口");
  advance(core);
  expect(core.view().title).toBe("核对案件分派");
});

it.each([[0, "gateway"], [1, "scope"], [2, "revoked"], [3, "revoked"], [4, "delay"]])(
  "合成第 %i 步遭遇 %s 后阻断原操作，恢复后可办完", (step, fault) => {
    const core = createCore();
    for (let index = 0; index < step; index++) advance(core);
    const before = core.view();
    const original = before.actions.find(item => item.kind === "primary");
    core.act(fault);
    const blocked = core.view();
    expect(blocked.blocked).toBeTruthy();
    expect(blocked.next).toBeTruthy();
    expect(blocked.history.at(-1)).toBe(blocked.blocked);
    core.act(original.id);
    core.act("unknown");
    expect(core.view()).toEqual(blocked);
    if (fault === "revoked") {
      expect(blocked.facts).toContainEqual(["理赔核心", "不可读取"]);
      expect(JSON.stringify(blocked)).not.toContain("已收到您的补充材料");
    }
    advance(core);
    expect(core.view().blocked).toBe("");
    if (fault === "revoked") {
      expect(core.view().title).toBe("生成顾问草稿");
      expect(core.view().facts).toContainEqual(["身份", "本案顾问 · 第 2 次授权"]);
      advance(core);
      core.act("observer");
      expect(core.view().facts).toContainEqual(["当前模拟角色", "观察席（只读）"]);
      expect(core.view().facts).toContainEqual(["案件授权", "本案顾问 · 第 2 次授权"]);
      expect(core.view().facts.map(([name]) => name)).not.toContain("身份");
      advance(core);
      expect(core.view().facts).toContainEqual(["身份", "本案顾问 · 第 2 次授权"]);
    }
    for (let index = 0; index < 5 && core.view().actions.length; index++) advance(core);
    expect(core.view().facts).toContainEqual(["消息", "模拟消息 01 · 已回执"]);
    expect(core.view().history.filter(item => item.includes("已登记模拟发送"))).toHaveLength(1);
  },
);
