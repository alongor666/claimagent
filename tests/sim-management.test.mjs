import { expect, it } from "vitest";
import { createManagement } from "../web/chat/sim-management.js";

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

  management.act("audio-timeout");
  expect(management.view().blocked).toContain("更正暂停");
  expect(management.view().facts).toContainEqual(["转写", "未返回"]);
  advance();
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
