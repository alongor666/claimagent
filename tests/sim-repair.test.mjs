import { expect, test } from "vitest";
import { createRepair } from "../web/chat/sim-repair.js";

function completeStep(repair, id) {
  expect(repair.view().actions.find(action => action.kind === "primary")?.id).toBe(id);
  repair.act(id);
}

function progression(repair) {
  return Object.fromEntries(repair.view().facts);
}

test("合成网点交接逐步生成同案回执，凭证核验、发送与客户收件分别记录", () => {
  const repair = createRepair();
  for (const id of ["choose", "appointment", "pickup", "start", "progress", "complete", "proof"]) {
    completeStep(repair, id);
  }
  expect(progression(repair)).toMatchObject({
    合成案号: "SIM-02", 合成维修凭证: "SHOP-SIM-02-PROOF", 客户通知: "待顾问核验及发送",
  });
  repair.act("wrong-proof");
  expect(repair.view().blocked).toContain("凭证归属其他案件，核验已拒绝");
  expect(progression(repair).客户通知).toBe("待顾问核验及发送");
  completeStep(repair, "resume");
  completeStep(repair, "verify");
  expect(progression(repair).客户通知).toBe("已核验，待顾问发送");
  repair.act("cross-case");
  expect(progression(repair).客户通知).toBe("已核验，待顾问发送");
  completeStep(repair, "resume");
  completeStep(repair, "notify");
  expect(progression(repair).客户通知).toBe("顾问已发送，待客户核对");
  completeStep(repair, "delivered");
  const { title, actions, blocked, history } = repair.view();
  expect(title).toBe("合成交接完成");
  expect(actions).toEqual([{ id: "inspect-handoff", label: "按角色核对合成交接", kind: "secondary" }]);
  expect(blocked).toBe("");
  expect(progression(repair).客户通知).toBe("客户已核对合成收件");
  const completed = history.filter(entry => entry.includes("，回执 "));
  expect(completed.map(entry => entry.match(/回执 (.*?)。$/)?.[1])).toEqual([
    "CUSTOMER-SIM-02-SELECTION", "SHOP-SIM-02-APPOINTMENT", "SHOP-SIM-02-PICKUP", "CUSTOMER-SIM-02-START",
    "SHOP-SIM-02-PROGRESS", "SHOP-SIM-02-COMPLETE", "SHOP-SIM-02-PROOF", "ADVISOR-SIM-02-VERIFY",
    "ADVISOR-SIM-02-NOTIFY", "CUSTOMER-SIM-02-DELIVERED",
  ]);
  expect(completed[7]).toContain("顾问核验本案凭证 SHOP-SIM-02-PROOF");
  repair.act("notify");
  expect(repair.view().history).toEqual(history);
});

test("返修争议暂停完工通知，原凭证保留到质量复核", () => {
  const repair = createRepair();
  for (const id of ["choose", "appointment", "pickup", "start", "progress", "complete", "proof"]) completeStep(repair, id);
  repair.act("rework");
  expect(repair.view().blocked).toContain("暂停完工通知");
  completeStep(repair, "review-quality");
  const pending = repair.view();
  repair.act("notify");
  repair.act("verify");
  expect(repair.view()).toEqual(pending);
  completeStep(repair, "resolve-quality");
  expect(progression(repair)).toMatchObject({ 质量复核: "模拟复查完成 · 无需改派", 合成维修凭证: "SHOP-SIM-02-PROOF" });
  completeStep(repair, "verify");
});

test("跨案、越序和重复回传均保留原办理进度", () => {
  const repair = createRepair();
  const initial = repair.view();
  repair.act("proof");
  expect(repair.view()).toEqual(initial);
  expect(initial.actions).toContainEqual({ id: "cross-case", label: "模拟跨案访问", kind: "risk" });
  repair.act("cross-case");
  expect(repair.view().blocked).toContain("跨案读写已拒绝");
  expect(repair.view().facts).toEqual(initial.facts);
  repair.act("choose");
  expect(repair.view().title).toBe(initial.title);
  completeStep(repair, "resume");
  completeStep(repair, "choose");
  completeStep(repair, "appointment");
  const before = repair.view();
  repair.act("repeat");
  expect(repair.view().blocked).toContain("SHOP-SIM-02-APPOINTMENT");
  expect(repair.view().title).toBe(before.title);
  expect(repair.view().facts).toEqual(before.facts);
  completeStep(repair, "resume");
  expect(repair.view().history.filter(entry => entry.startsWith("网点确认预约"))).toHaveLength(1);
  completeStep(repair, "pickup");
});

test.each([["revoke", "授权已撤销"], ["disable", "接入已停用"]])(
  "网点 %s 后拒绝旧回执，保留已确认状态并由顾问补办剩余流程",
  (failure, message) => {
    const repair = createRepair();
    for (const id of ["choose", "appointment", "pickup", "start"]) completeStep(repair, id);
    repair.act(failure);
    expect(repair.view().blocked).toContain(message);
    repair.act("stale");
    expect(repair.view().blocked).toContain("旧网点回执 SHOP-SIM-02-PICKUP 已拒绝重放");
    const stopped = repair.view();
    repair.act("progress");
    expect(repair.view()).toEqual(stopped);
    repair.act("inspect-handoff");
    repair.act("view-shop");
    expect(repair.view().blocked).toContain(message);
    expect(repair.view().facts).toEqual([]);
    expect(repair.view().history).toEqual([]);
    repair.act("view-advisor");
    expect(progression(repair).接车交接).toBe("SHOP-SIM-02-PICKUP");
    repair.act("back-to-repair");
    expect(repair.view()).toEqual(stopped);
    completeStep(repair, "phone");
    expect(progression(repair).交接方式).toBe("顾问模拟电话");
    expect(repair.view().title).toBe("维修进展");
    for (const id of ["progress", "complete", "proof", "verify", "notify", "delivered"]) completeStep(repair, id);
    expect(repair.view().history).toContain("网点确认接车，回执 SHOP-SIM-02-PICKUP。");
    expect(repair.view().history).toContain("顾问电话登记维修进展，回执 PHONE-SIM-02-PROGRESS。");
    expect(progression(repair).合成维修凭证).toBe("PHONE-SIM-02-PROOF");
  },
);

test("客户选择独立维修机构时由顾问接续，两个实例的记录各自独立", () => {
  const repair = createRepair();
  const second = createRepair();
  repair.act("independent");
  expect(progression(repair)).toMatchObject({ 维修机构: "客户自选机构（合成）", 交接方式: "顾问模拟电话" });
  expect(repair.view().actions.map(({ id }) => id)).toEqual(["appointment", "cross-case", "inspect-handoff"]);
  completeStep(repair, "appointment");
  expect(repair.view().history.at(-1)).toContain("PHONE-SIM-02-APPOINTMENT");
  expect(second.view().history).toEqual([]);
  expect(second.view().title).toBe("客户自主选店");
});

test("同案逐席核对获准回执，观察只读，客户收件与顾问发送分开", () => {
  const repair = createRepair();
  for (const id of ["choose", "appointment", "pickup", "start", "progress", "complete", "proof"]) completeStep(repair, id);
  const before = repair.view();
  repair.act("inspect-handoff");
  const observed = progression(repair);
  expect(observed).toMatchObject({
    合成场次: "BATCH-SIM-REPAIR-01", 合成案号: "SIM-02", 权限: "只读核对", 维修完工: "SHOP-SIM-02-COMPLETE",
  });
  expect(observed).not.toHaveProperty("维修凭证交接");
  repair.act("observer-write");
  expect(repair.view().blocked).toContain("只有读取权限");
  repair.act("notify");
  expect(progression(repair)).toEqual(observed);
  repair.act("resume-projection");
  repair.act("view-shop");
  expect(progression(repair)).toMatchObject({
    合成场次: "BATCH-SIM-REPAIR-01", 合成案号: "SIM-02", 维修凭证交接: "SHOP-SIM-02-PROOF",
  });
  expect(progression(repair)).not.toHaveProperty("客户确认开修");
  for (const negative of ["read-other-batch", "read-other-shop"]) {
    repair.act(negative);
    expect(repair.view().blocked).toMatch(/不匹配/);
    expect(repair.view().facts).toEqual([]);
    expect(repair.view().history).toEqual([]);
    repair.act("resume-projection");
  }
  repair.act("view-advisor");
  expect(progression(repair).维修凭证交接).toBe("SHOP-SIM-02-PROOF");
  expect(progression(repair)).not.toHaveProperty("顾问核验凭证");
  repair.act("view-customer");
  expect(progression(repair)).toMatchObject({ 合成案号: "SIM-02", 客户选店: "CUSTOMER-SIM-02-SELECTION" });
  expect(progression(repair)).not.toHaveProperty("维修凭证交接");
  expect(progression(repair)).not.toHaveProperty("客户通知");
  repair.act("back-to-repair");
  expect(repair.view()).toEqual(before);
  completeStep(repair, "verify");
  completeStep(repair, "notify");
  repair.act("inspect-handoff");
  expect(progression(repair)).toMatchObject({
    顾问核验凭证: "ADVISOR-SIM-02-VERIFY", 客户通知: "ADVISOR-SIM-02-NOTIFY",
  });
  repair.act("view-customer");
  expect(progression(repair).客户通知).toBe("ADVISOR-SIM-02-NOTIFY");
  expect(progression(repair)).not.toHaveProperty("客户收件核对");
  repair.act("back-to-repair");
  completeStep(repair, "delivered");
  repair.act("inspect-handoff");
  expect(progression(repair).客户收件核对).toBe("CUSTOMER-SIM-02-DELIVERED");
});

test("同编号变更内容时原凭证保持唯一，按原内容重传后才恢复顾问核验", () => {
  const repair = createRepair();
  for (const id of ["choose", "appointment", "pickup", "start", "progress", "complete", "proof"]) {
    completeStep(repair, id);
  }
  const before = repair.view();
  repair.act("conflicting-proof");
  expect(repair.view().blocked).toContain("同一回执 SHOP-SIM-02-PROOF 的内容不一致");
  expect(repair.view().facts).toEqual(before.facts);
  const blocked = repair.view();
  for (const id of ["verify", "notify", "resume", "proof"]) repair.act(id);
  expect(repair.view()).toEqual(blocked);
  repair.act("inspect-handoff");
  repair.act("view-advisor");
  expect(repair.view().facts.filter(([label]) => label === "维修凭证交接"))
    .toEqual([["维修凭证交接", "SHOP-SIM-02-PROOF"]]);
  expect(progression(repair)).not.toHaveProperty("顾问核验凭证");
  repair.act("back-to-repair");
  expect(repair.view()).toEqual(blocked);
  completeStep(repair, "retry-original-proof");
  expect(repair.view().blocked).toBe("");
  expect(repair.view().facts).toEqual(before.facts);
  for (const id of ["verify", "notify", "delivered"]) completeStep(repair, id);
  repair.act("inspect-handoff");
  repair.act("view-advisor");
  expect(repair.view().facts.filter(([label]) => label === "维修凭证交接"))
    .toEqual([["维修凭证交接", "SHOP-SIM-02-PROOF"]]);
  expect(progression(repair)).toMatchObject({
    顾问核验凭证: "ADVISOR-SIM-02-VERIFY",
    客户通知: "ADVISOR-SIM-02-NOTIFY",
    客户收件核对: "CUSTOMER-SIM-02-DELIVERED",
  });
});
