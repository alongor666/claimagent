import { afterAll, beforeAll, expect, it } from "vitest";
import { fixture } from "../scripts/v3-fixture.mjs";

let app;
beforeAll(async () => { app = await fixture({ experience: true, scripts: true }); }, 15000);
afterAll(async () => { await app?.stop(); });

async function script(who, body, mode = "regular") {
  const response = await fetch(app.base + "api/v3/quality?view=script", {
    method: body ? "POST" : "GET",
    headers: { cookie: "demoSeat=" + who, "x-claim-platform-mode": mode, "x-claim-script": "1",
      "content-type": "application/json" },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: await response.json() };
}

it("话术岗位的案范围取普通会话和已批准案的交集，工作台不复用经理或代演权限", async () => {
  expect((await script("business")).data.cases.map(item => item.id)).toEqual(["01", "02", "03", "04", "05", "06", "07", "08", "09"]);
  expect((await script("other")).data.cases.map(item => item.id)).toEqual(["10"]);
  expect((await script("business", undefined, "experience")).status).toBe(403);
  expect((await script("simulator")).status).toBe(401);
  expect((await script("a01")).status).toBe(401);
  expect((await script("manager")).status).toBe(403);
  expect((await script("proposer", { action: "publish", requestId: crypto.randomUUID(), caseId: "01",
    revision: "a".repeat(64), version: "b".repeat(64), reason: "合成记录请求" })).status).toBe(403);
});

it("绑定公告回执，撤权记录跨重启拒绝低代次，并阻止同批案件重绑机构", async () => {
  expect((await script("publisher")).data.announcement.status).toBe("待发布");
  app.recordScriptNotice();
  const result = await script("publisher");
  expect(result.data.announcement).toMatchObject({ status: "已发布", generation: 1, receiptRef: "fixture-notice" });
  expect((await script("publisher")).data.announcement).toEqual(result.data.announcement);
  const restore = app.holdScriptFiles();
  app.configureScripts(2, "business", { disabled: true });
  expect((await script("publisher")).status).toBe(403);
  restore();
  await app.restart();
  expect((await script("publisher")).status).toBe(403);
  app.configureScripts(3, "successor");
  expect((await script("successor")).status).toBe(200);
  expect((await script("business")).status).toBe(403);
  app.configureScripts(4, "successor", { organization: { "01": "test-b" } });
  expect((await script("other")).status).toBe(403);
}, 15000);
