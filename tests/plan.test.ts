import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import type { DatabaseSync } from "node:sqlite";
import type { AddressInfo } from "node:net";
import express from "express";
import { describe, expect, it, vi } from "vitest";
import { createPlanRouter } from "../src/plan";
import fields from "../src/plan-fields.json";

const sqlite: typeof import("node:sqlite") = createRequire(import.meta.url)("node:sqlite");
const fieldIds = Object.fromEntries(fields.map((field, index) => [field.key, "fTest" + index]));
const webhookUrl = "https://qyapi.weixin.qq.com/cgi-bin/wedoc/smartsheet/webhook?key=example";
const tableUrl = "https://doc.weixin.qq.com/smartsheet/example";
const example = Object.fromEntries(fields.filter((field) => field.required).map((field) => [field.key, "【合成】填写内容"]));
const providerReceipt = () => Response.json({ errcode: 0, add_records: [{ record_id: "test-row" }] });

async function exercise(check: (context: {
  base: string;
  submit: (body: Record<string, unknown>, cookie?: string) => Promise<Response>;
  send: ReturnType<typeof vi.fn<typeof fetch>>;
  db: DatabaseSync;
}) => Promise<void>) {
  const db = new sqlite.DatabaseSync(":memory:");
  const send = vi.fn<typeof fetch>().mockImplementation(async () => providerReceipt());
  const app = express();
  app.use("/demos/example/plan", createPlanRouter({
    db, send,
    config: {
      tableUrl, webhookUrl, fieldIds, nameOptions: ["示例管家", "自拟名字"],
      session: { socketPath: "/tmp/example.sock", path: "/session", cookie: "test" },
    },
    identity: async (cookie) => {
      if (cookie === "test=one") return "填报人一";
      if (cookie === "test=two") return "填报人二";
      return null;
    },
  }));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/demos/example/plan/`;
  const submit = (body: Record<string, unknown>, cookie = "test=one") => fetch(base + "api/submit", {
    method: "POST",
    headers: { cookie, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  try {
    await check({ base, submit, send, db });
  } finally {
    server.close();
    await once(server, "close");
    db.close();
  }
}

describe("理赔方案提交", () => {
  it("复用登录态并拒绝未授权请求，公开页面契约不含写入配置", async () => {
    await exercise(async ({ base, submit, send }) => {
      expect((await fetch(base)).status).toBe(401);
      expect((await fetch(base + "api/contract")).status).toBe(401);
      expect((await submit({ ...example, requestId: randomUUID() }, "")).status).toBe(401);
      const contract = await fetch(base + "api/contract", { headers: { cookie: "test=one" } });
      expect(contract.status).toBe(200);
      const text = await contract.text();
      expect(text).toContain(tableUrl);
      expect(text).not.toContain(webhookUrl);
      expect(text).not.toContain(fieldIds.name);
      expect(send).not.toHaveBeenCalled();
    });
  });

  it("确认企微回执后完成，重复提交同一编号只新增一行", async () => {
    await exercise(async ({ submit, send, db }) => {
      const payload = { ...example, requestId: randomUUID(), selectedName: "自拟名字", customName: "示例名称", opening: "第一句\r\n第二句" };
      expect(await (await submit(payload)).json()).toEqual({ status: "written", receipt: payload.requestId });
      expect(await (await submit({ ...payload, requestId: payload.requestId.toUpperCase() })).json())
        .toEqual({ status: "written", receipt: payload.requestId });
      expect((await submit(payload, "test=two")).status).toBe(409);
      expect((await submit({ ...payload, customName: "不同内容" })).status).toBe(409);
      expect(send).toHaveBeenCalledTimes(1);
      const sent = JSON.parse(send.mock.calls[0][1]!.body as string).add_records;
      expect(sent).toEqual([{
        values: {
          ...Object.fromEntries(Object.entries(example).map(([key, value]) => [fieldIds[key], value])),
          [fieldIds.selectedName]: [{ text: "自拟名字" }],
          [fieldIds.customName]: "示例名称",
          [fieldIds.opening]: "第一句；第二句",
        },
      }]);
      expect(db.prepare("SELECT record_id FROM plan_submissions").get()?.record_id).toBe("test-row");
    });
  });

  it("并发及不确定结果保持原编号，只有明确拒绝才允许再次写入", async () => {
    await exercise(async ({ submit, send }) => {
      let dispatched!: () => void;
      let finish!: (response: Response) => void;
      const started = new Promise<void>((resolve) => { dispatched = resolve; });
      send.mockImplementationOnce(() => new Promise<Response>((resolve) => { finish = resolve; dispatched(); }));
      const payload = { ...example, requestId: randomUUID() };
      const first = submit(payload);
      await started;
      try {
        expect((await submit(payload)).status).toBe(202);
      } finally {
        finish(Response.json({ errcode: 0, add_records: [] }));
      }
      expect((await first).status).toBe(202);
      expect((await submit(payload)).status).toBe(202);
      expect(send).toHaveBeenCalledTimes(1);
      const rejected = { ...example, requestId: randomUUID() };
      send.mockResolvedValueOnce(Response.json({ errcode: 45033 }));
      expect((await submit(rejected)).status).toBe(502);
      expect((await submit(rejected)).status).toBe(200);
      expect(send).toHaveBeenCalledTimes(3);
    });
  });

  it("必填字段和现有单选选项由服务端校验", async () => {
    await exercise(async ({ submit, send }) => {
      const response = await submit({ ...example, requestId: randomUUID(), name: "", selectedName: " 自拟名字 " });
      expect(response.status).toBe(400);
      expect(Object.keys((await response.json()).fields)).toEqual(["name", "customName"]);
      const badOption = await submit({ ...example, requestId: randomUUID(), selectedName: "表外名称" });
      expect(Object.keys((await badOption.json()).fields)).toEqual(["selectedName"]);
      expect(send).not.toHaveBeenCalled();
    });
  });

  it("每个平台账户的一分钟窗口最多接收十次新提交", async () => {
    await exercise(async ({ submit, send }) => {
      for (let i = 0; i < 10; i++) {
        expect((await submit({ ...example, requestId: randomUUID() })).status).toBe(200);
      }
      expect((await submit({ ...example, requestId: randomUUID() })).status).toBe(429);
      expect((await submit({ ...example, requestId: randomUUID() }, "test=two")).status).toBe(200);
      expect(send).toHaveBeenCalledTimes(11);
    });
  });
});
