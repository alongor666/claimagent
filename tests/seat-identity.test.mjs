import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { createSeatIdentity } from "../web/core/seat-identity.js";

function fakeElement() {
  const nodes = new Map([
    ["strong", { textContent: "" }],
    ["span", { textContent: "" }],
  ]);
  return {
    classList: { add() {} },
    dataset: {},
    hasAttribute: () => true,
    querySelector: tag => nodes.get(tag),
    read: () => [...nodes.values()].map(node => node.textContent),
  };
}

function platformSession(displayName, overrides = {}) {
  return Response.json({ success: true, data: {
    displayName, tokenType: "session", mustChangePassword: false, ...overrides,
  } });
}

const seat = (role, status = "ready") => ({ role, scope: "独立单案 · 02 组", status });

describe("当前平台登录人与演练席位", () => {
  it("从平台读取本人姓名，席位由应用的授权结果决定", async () => {
    const element = fakeElement();
    const viewer = createSeatIdentity(element, {
      fetch(url, options) {
        assert.equal(url, "/api/auth/me");
        assert.equal(options.credentials, "same-origin");
        assert.equal(options.cache, "no-store");
        return platformSession("合成人员甲", { role: "super_admin" });
      },
    });
    await viewer.update(seat("customer"));
    assert.deepEqual(element.read(), ["当前登录 · 合成人员甲", "客户席 · 独立单案 · 02 组"]);
    await viewer.update(seat("adjuster", "unassigned"));
    assert.deepEqual(element.read(), ["当前登录 · 合成人员甲", "本场无办理席位 · 独立单案 · 02 组"]);
  });

  it("失权后清除姓名，旧会话响应不能重新显示", async () => {
    const element = fakeElement();
    let finish;
    const viewer = createSeatIdentity(element, {
      fetch: () => new Promise(resolve => { finish = resolve; }),
    });
    const pending = viewer.update(seat("adjuster"));
    await Promise.resolve();
    viewer.update({ status: "unauthenticated" });
    finish(platformSession("旧合成账号"));
    await pending;
    assert.deepEqual(element.read(), ["", "未登录演练平台"]);
  });

  it("普通平台会话以外的身份和暂时不可用结果均不显示姓名", async () => {
    const element = fakeElement();
    let response = platformSession("临时演练账号", { tokenType: "experience" });
    const viewer = createSeatIdentity(element, { fetch: () => response });
    await viewer.update(seat("observer"));
    assert.deepEqual(element.read(), ["", "未登录演练平台"]);
    response = new Response(null, { status: 503 });
    await viewer.refresh();
    assert.deepEqual(element.read(), ["", "身份服务暂不可用"]);
  });
});
