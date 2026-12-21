import { expect, test } from "vitest";
import { createChannel } from "../web/chat/sim-channel.js";

function run(...ids) {
  const channel = createChannel();
  for (const id of ids) {
    expect(channel.view().actions.map(a => a.id)).toContain(id);
    channel.act(id);
  }
  return channel;
}

test.each(["phone", "web", "mini", "official"])("%s 入口核对身份、承保和原案后才允许通知", source => {
  const channel = run(source, "mismatch");
  const blocked = channel.view();
  expect(blocked.blocked).toContain("未查询保单");
  channel.act("sent");
  expect(channel.view()).toEqual(blocked);
  for (const id of ["recover", "policy", "timeout", "recover", "lost", "recover", "group", "draft", "send"]) channel.act(id);
  const facts = () => Object.fromEntries(channel.view().facts);
  expect(facts()).toMatchObject({ 承保: "P-02 · 匹配有效", 报案: "R-02 · 已受理", 通知: "已预填 · 未发送" });
  channel.act("sent");
  channel.act("unknown");
  expect(facts().通知).toContain("送达未知");
  channel.act("sent");
  expect(channel.view().blocked).toContain("不能认定");
  channel.act("recover");
  expect(facts().通知).toContain("已读未知");
  channel.act("unread");
  channel.act("finish");
  expect(facts().通知).toContain("已读未知");
  expect(channel.view().actions).toEqual([]);
});

test("模拟复制不外发，撤权清稿，换岗后重新核群，独立阅读回执才计已读", () => {
  const channel = run("web", "policy", "report", "contact", "group", "wrongGroup", "recover", "draft", "toolbar", "recover");
  const notice = () => Object.fromEntries(channel.view().facts).通知;
  expect(notice()).toBe("仅复制 · 未发送");
  const preview = channel.view().detail;
  expect(preview).toContain("已收到您的合成报案");

  channel.act("revoked");
  const revoked = channel.view();
  expect(revoked.detail).toBe("");
  expect(revoked.blocked).toContain("草稿已清除");
  expect(revoked.next).toContain("重新核验群成员");
  expect(revoked.actions.map(action => action.id)).toEqual(["recover"]);
  expect(notice()).toBe("已清稿 · 未发送");
  channel.act("sent");
  expect(channel.view()).toEqual(revoked);

  channel.act("recover");
  expect(channel.view().title).toContain("入群");
  expect(channel.view().detail).not.toContain(preview);
  channel.act("draft");
  channel.act("send");
  expect(channel.view().detail).toBe(preview);
  for (const id of ["sent", "delivered", "read"]) channel.act(id);
  expect(notice()).toContain("已读回执 V-02");
});

test.each([["phone", "noisy"], ["mini", "denied"], ["web", "policy", "timeout"]])(
  "授权或服务不足时转人工不越过受理", (...path) => {
    const result = run(...path, "manual").view();
    expect(Object.fromEntries(result.facts)).toMatchObject({ 报案: "未受理", 通知: "未发送 · 转人工跟进" });
    expect(result.actions).toEqual([]);
  });

test("拒加企微仍保留已受理案件，并沿原渠道跟进", () => {
  const result = run("unavailable", "recover", "phone", "policy", "report", "contact", "declined", "recover").view();
  expect(Object.fromEntries(result.facts)).toMatchObject({ 报案: "R-02 · 已受理", 通知: "未发送 · 转人工跟进" });
  expect(result.history.at(-1)).toContain("原渠道");
});
