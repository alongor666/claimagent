import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";
import { attachGroupRealtime } from "../src/group/realtime";
import http from "node:http";
import { hasRepairChoiceNotice } from "../src/core/outbound-filter";
import { validateProposalOutbound } from "../src/core/proposal-engine";
import { filterOutbound } from "../src/group/outbound-filter";
import { knowledgeCard } from "../src/group/knowledge";

describe("岗位知识检索（合成）", () => {
  const source = { version: "demo", topics: [{
    title: "样例任务", terms: ["蓝色卡片", "蓝卡"], refs: [
      { kind: "handbook" as const, ref: "H-test:1-2", summary: "核对样例颜色。" },
      { kind: "survey" as const, ref: "S-test:3-4", summary: "建议增加图标。" },
    ],
  }] };
  it("命中时区分手册与调研，只列匹配词，不返回完整词表或原问题", () => {
    const card = knowledgeCard("蓝 卡是什么？", source);
    expect(card.rows?.map(row => row.label)).toEqual(["匹配词", "手册 · 样例任务 · H-test:1-2", "调研 · 样例任务 · S-test:3-4"]);
    expect(JSON.stringify(card)).not.toMatch(/蓝色卡片|蓝 卡/);
  });
  it("未命中和知识未就绪分别提示，不编造答案", () => {
    expect(knowledgeCard("红色卡片", source).subtitle).toContain("没有匹配");
    expect(knowledgeCard("蓝卡", null).subtitle).toContain("未就绪");
  });
});

// 最小合法 1x1 PNG（用于真实二进制魔法字节校验测试）
const TINY_PNG_BASE64 =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";

describe("对客出站边界过滤器（filterOutbound）", () => {
  it("放行合规的对客进度与温和沟通消息", () => {
    const res = filterOutbound(
      { body: "您好，您的理赔案件正在定损核价中，预计今日 18:00 前完成，专属顾问李顾问为您跟进。" },
      { assessmentApproved: false },
    );
    expect(res.allowed).toBe(true);
  });

  it("拦截内部规则编号、骗保定性、内部折扣与内部督办", () => {
    for (const bad of [
      "系统命中 R8_IMAGE_SOURCE 规则",
      "您的照片疑似骗保，需要核查",
      "当前配件直供底价为七折，核价折扣已超限",
      "已触发内部督办并下调派单权重",
    ]) {
      const res = filterOutbound({ body: bad }, { assessmentApproved: true });
      expect(res.allowed).toBe(false);
      expect(res.ruleId).toBeTruthy();
    }
  });

  it("核损通过前拦截预估金额与正式定损单卡，核损通过后放行", () => {
    for (const body of ["当前预估估损金额 28000 元", "预估金额约为 3,200 元", "预计赔付金额 ¥2500"]) {
      const blockedText = filterOutbound({ body }, { assessmentApproved: false });
      expect(blockedText).toMatchObject({ allowed: false, ruleId: "OB_UNAPPROVED_AMOUNT" });
    }
    expect(filterOutbound(
      { body: "预计 10 分钟后联系您，赔款金额以核损结果为准。" },
      { assessmentApproved: false },
    ).allowed).toBe(true);

    const blockedCard = filterOutbound(
      { card: { type: "formal_assessment", title: "正式电子定损单" } },
      { assessmentApproved: false },
    );
    expect(blockedCard.allowed).toBe(false);
    expect(blockedCard.ruleId).toBe("R4_ASSESSMENT_LOCK");

    const allowedCard = filterOutbound(
      { card: { type: "formal_assessment", title: "正式电子定损单", subtitle: "核定金额 ¥1350" } },
      { assessmentApproved: true },
    );
    expect(allowedCard.allowed).toBe(true);
  });

  it("始终拦截 internal_alert 卡片发往客户侧", () => {
    const res = filterOutbound(
      { card: { type: "internal_alert", title: "内部告警" } },
      { assessmentApproved: true },
    );
    expect(res.allowed).toBe(false);
    expect(res.ruleId).toBe("OB_INTERNAL_CARD");
  });

  it("推修须明确告知选择权和赔付保障，拒绝直接否定其中任一项", () => {
    const recommendation = "您好，建议您前往邻近的合成钣喷中心。";
    const context = { assessmentApproved: true, receiptReceived: false, category: "repair_referral" as const, enforceV5Referral: true };
    const allowed = [
      "您完全可以自主选择维修机构。\n无论是否选择合作厂，均不影响您的正常理赔赔付。",
      "不影响正常理赔赔付。您如果不想去合作厂，仍可自行选择。",
    ];
    const rejected = [
      "您不能自主选择维修机构。不影响正常理赔赔付。",
      "您可自主选择维修机构，但这并非不影响正常理赔赔付。",
      "您不 可自择维修机构，不影响赔付。",
      "您可以自由选择，不影响赔付。您不得自行选择维修机构。",
      "您可自主选择维修机构。",
      "不影响正常理赔赔付。",
    ];
    for (const notice of allowed) {
      const body = recommendation + notice;
      expect(hasRepairChoiceNotice(body), notice).toBe(true);
      expect(validateProposalOutbound(body, context).allowed, notice).toBe(true);
    }
    for (const notice of rejected) {
      const body = recommendation + notice;
      expect(hasRepairChoiceNotice(body), notice).toBe(false);
      expect(validateProposalOutbound(body, context).ruleIds, notice).toContain("OB_REPAIR_CHOICE_NOTICE_REQUIRED");
    }
    expect(validateProposalOutbound("您好，目前不需要补交资料，我来核对查勘安排。",
      { ...context, category: "progress" }).allowed).toBe(true);
  });
});

it("已升级的实时会话在一次性票据过期之后仍接收变更", async () => {
  const server = http.createServer().listen(0, "127.0.0.1");
  const realtime = attachGroupRealtime(server, ["/ws"]);
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const ticket = realtime.issueTicket({
    roomId: "synthetic-room",
    role: "customer",
    displayName: "演示客户",
    tokenHash: "fixture",
    expiresAt: Date.now() + 60_000,
  });
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, ["claimagent-v1", ticket]);
  try {
    await once(ws, "open");
    const received = once(ws, "message");
    vi.setSystemTime(Date.now() + 31_000);
    realtime.notifyRoom("synthetic-room");
    const [raw] = await received;
    expect(JSON.parse(raw.toString())).toMatchObject({ type: "room-changed", roomId: "synthetic-room" });
  } finally {
    vi.useRealTimers();
    ws.terminate();
    realtime.close();
    server.close();
  }
});

describe("理赔专项群 HTTP + WebSocket 全流程与权限边界", () => {
  let server: ChildProcess | undefined;
  let origin: string;
  let base: string;
  let wsBase: string;

  beforeAll(async () => {
    const probe = createServer().listen(0, "127.0.0.1");
    await once(probe, "listening");
    const { port } = probe.address() as AddressInfo;
    await new Promise<void>((resolve, reject) => probe.close((err) => (err ? reject(err) : resolve())));
    origin = `http://127.0.0.1:${port}`;
    base = `${origin}/demos/chat`;
    wsBase = `ws://127.0.0.1:${port}/demos/chat/ws`;

    server = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env: {
        ...process.env,
        PORT: String(port),
        BASE_PATH: "",
        CHAT_BASE_PATH: "/demos/chat",
        DB_PATH: ":memory:",
        BUSINESS_TIMEZONE: "Asia/Shanghai",
        DEEPSEEK_API_KEY: "",
      },
      stdio: ["ignore", "pipe", "ignore"],
    });

    const [line] = await Promise.race([
      once(server.stdout!, "data"),
      once(server, "exit").then(([code]) => {
        throw new Error(`服务提前退出（${code}）`);
      }),
    ]);
    expect(line.toString()).toContain(origin);
  });

  afterAll(async () => {
    if (server && server.exitCode === null && server.signalCode === null) {
      const stopped = once(server, "exit");
      server.kill();
      await stopped;
    }
  });

  async function req(
    path: string,
    { method = "GET", token, json }: { method?: string; token?: string; json?: unknown } = {},
  ) {
    const headers: Record<string, string> = {};
    if (token) headers["X-Claim-Token"] = token;
    if (json !== undefined) headers["Content-Type"] = "application/json";
    return fetch(`${base}/${path}`, {
      method,
      headers,
      redirect: "manual",
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
  }

  it("GET /demos/chat 自动补尾斜杠并保留口令查询参数", async () => {
    const res = await fetch(`${base}?join=ABC234`, { redirect: "manual" });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/demos/chat/?join=ABC234");
  });

  it("完整走通建群、口令加入、角色隔离、R8/R9/R4/R3/SLA、L2 审改、L3 接管、WS 推送与吊销", async () => {
    // 1. 建群
    const createRes = await req("api/rooms", {
      method: "POST",
      json: { scenarioKey: "C-DAY-001" },
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      room: { id: string; caseId: string };
      adjuster: { token: string; joinCode: string };
      customer: { token: string; joinCode: string };
    };
    const roomId = created.room.id;
    const adjToken = created.adjuster.token;

    // 2. 客户凭 6 位加入口令换取独立会话令牌
    const badJoin = await req("api/join", { method: "POST", json: { joinCode: "INVALID" } });
    expect(badJoin.status).toBe(401);

    const joinRes = await req("api/join", {
      method: "POST",
      json: { joinCode: created.customer.joinCode },
    });
    expect(joinRes.status).toBe(200);
    const joined = (await joinRes.json()) as { token: string; role: string; roomId: string };
    expect(joined.role).toBe("customer");
    expect(joined.roomId).toBe(roomId);
    const cusToken = joined.token;

    // 3. 离线 SVG 二维码接口可用
    const qrRes = await req("api/qr", {
      method: "POST",
      json: { text: `${base}/#join=${created.customer.joinCode}` },
    });
    expect(qrRes.status).toBe(200);
    expect(qrRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(await qrRes.text()).toContain("<svg");

    // 4. 严格视角隔离：客户快照绝不包含 internal 消息、草稿、审计日志、内部估损与减损
    const cusSnapRes = await req(`api/rooms/${roomId}/snapshot`, { token: cusToken });
    expect(cusSnapRes.status).toBe(200);
    const cusSnap = (await cusSnapRes.json()) as Record<string, unknown>;
    expect(cusSnap.role).toBe("customer");
    expect(cusSnap.drafts).toBeUndefined();
    expect(cusSnap.auditLogs).toBeUndefined();
    expect(cusSnap.facts).toBeUndefined();
    expect(cusSnap.preventedLoss).toBeUndefined();
    expect(cusSnap.formalAmount).toBeNull();
    const cusMsgs = cusSnap.messages as Array<{ visibility: string }>;
    expect(cusMsgs.length).toBeGreaterThan(0);
    expect(cusMsgs.every((m) => m.visibility === "all")).toBe(true);

    // 5. 客户尝试越权调用理赔岗接口全部返回 403
    for (const [path, json] of [
      [`api/rooms/${roomId}/messages`, { body: "内部消息", visibility: "internal" }],
      [`api/rooms/${roomId}/messages`, { body: "查核价", mentionAgent: "repair" }],
      [`api/rooms/${roomId}/guardrails/low-carbon`, {}],
      [`api/rooms/${roomId}/guardrails/assessment`, { action: "approve_and_send" }],
      [`api/rooms/${roomId}/fuse`, { hours: 24 }],
      [`api/rooms/${roomId}/tokens/revoke`, { role: "customer" }],
    ] as Array<[string, unknown]>) {
      const forbidden = await req(path, { method: "POST", token: cusToken, json });
      expect(forbidden.status).toBe(403);
    }

    // 6. 建立理赔岗 WebSocket 实时订阅，验证客户发消息时毫秒级收到 room-changed
    const ticketRes = await req("api/ws-ticket", { method: "POST", token: adjToken });
    expect(ticketRes.status).toBe(200);
    const { ticket } = (await ticketRes.json()) as { ticket: string };
    const ws = new WebSocket(wsBase, ["claimagent-v1", ticket]);
    await once(ws, "open");
    const wsEventPromise = once(ws, "message");

    // 7. 客户发送幂等消息（同一 clientTxnId 发两次不重复）
    const txn = "txn-dedup-001";
    const msg1 = await req(`api/rooms/${roomId}/messages`, {
      method: "POST",
      token: cusToken,
      json: { body: "请问我的理赔现在进展到哪了？", clientTxnId: txn },
    });
    expect(msg1.status).toBe(201);
    const m1Body = (await msg1.json()) as { message: { id: string } };

    const [rawWsEvent] = await wsEventPromise;
    expect(JSON.parse(rawWsEvent.toString())).toMatchObject({ type: "room-changed", roomId });
    ws.close();

    const msg1Dup = await req(`api/rooms/${roomId}/messages`, {
      method: "POST",
      token: cusToken,
      json: { body: "请问我的理赔现在进展到哪了？", clientTxnId: txn },
    });
    expect(msg1Dup.status).toBe(201);
    const m1DupBody = (await msg1Dup.json()) as { message: { id: string } };
    expect(m1DupBody.message.id).toBe(m1Body.message.id);

    // 8. 客户上传合成照片并重试。附件、消息、影像判定各只写入一次。
    const png = Buffer.from(TINY_PNG_BASE64.split(",")[1], "base64");
    const upload = {
      method: "POST",
      token: cusToken,
      json: {
        dataBase64: Buffer.concat([png, Buffer.alloc(1024 * 1024)]).toString("base64"),
        survey: true,
        clientTxnId: "survey-fixture",
        meta: { source: "gallery", gpsKm: 4.2 },
      },
    };
    const photoRes = await req(`api/rooms/${roomId}/media`, upload);
    expect(photoRes.status).toBe(201);
    const photoBody = (await photoRes.json()) as { id: string; decision?: unknown; message: { id: string } };
    expect(photoBody.decision).toBeUndefined();
    const retried = await req(`api/rooms/${roomId}/media`, upload);
    expect(await retried.json()).toMatchObject({ id: photoBody.id, message: { id: photoBody.message.id } });

    const uploadedInternal = await req(`api/rooms/${roomId}/media`, {
      method: "POST",
      token: adjToken,
      json: { dataBase64: TINY_PNG_BASE64 },
    });
    const { id: internalId } = await uploadedInternal.json() as { id: string };
    const internal = await req(`api/rooms/${roomId}/messages`, {
      method: "POST",
      token: adjToken,
      json: { visibility: "internal", body: "合成内部查勘照片", mediaIds: [internalId] },
    });
    expect(internal.status).toBe(201);
    expect((await req(`api/rooms/${roomId}/media/${internalId}`, { token: cusToken })).status).toBe(404);
    expect((await req(`api/rooms/${roomId}/media/${photoBody.id}`, { token: adjToken })).status).toBe(200);
    expect((await req(`api/rooms/${roomId}/messages/${photoBody.message.id}`, {
      method: "DELETE", token: cusToken,
    })).status).toBe(200);
    expect((await req(`api/rooms/${roomId}/media/${photoBody.id}`, { token: adjToken })).status).toBe(404);

    const adjSnapAfterPhoto = (await (
      await req(`api/rooms/${roomId}/snapshot`, { token: adjToken })
    ).json()) as {
      drafts: Array<{ id: string; ruleId: string; editedBody: string; status: string }>;
      auditLogs: Array<{ ruleId: string }>;
    };
    expect(adjSnapAfterPhoto.auditLogs.filter((l) => l.ruleId === "R8_IMAGE_SOURCE")).toHaveLength(1);
    const r8Draft = adjSnapAfterPhoto.drafts.find((d) => d.ruleId === "R8_IMAGE_SOURCE" && d.status === "pending");
    expect(r8Draft).toBeTruthy();

    for (const action of ["request_onsite", "consent_self_service"]) {
      await req(`api/rooms/${roomId}/card-action`, { method: "POST", token: cusToken, json: { action } });
    }
    const afterChoice = await (await req(`api/rooms/${roomId}/snapshot`, { token: adjToken })).json();
    expect(afterChoice).toMatchObject({ track: "onsite" });

    // 9. 理赔岗尝试发送含「骗保」字样的对客消息 -> 被出站过滤器 422 拦截
    const blockedRes = await req(`api/rooms/${roomId}/messages`, {
      method: "POST",
      token: adjToken,
      json: { body: "系统提示您涉嫌骗保，请重新拍照" },
    });
    expect(blockedRes.status).toBe(422);

    // 10. 理赔岗对 L2 草稿执行 AI 改写（更温和），然后确认发给客户
    const rwRes = await req(`api/rooms/${roomId}/rewrite`, {
      method: "POST",
      token: adjToken,
      json: { text: r8Draft!.editedBody, style: "warmer" },
    });
    expect(rwRes.status).toBe(200);
    const rw = (await rwRes.json()) as { text: string; summary: string };
    expect(rw.text.length).toBeGreaterThan(10);

    const sendDraftRes = await req(`api/rooms/${roomId}/drafts/${r8Draft!.id}/send`, {
      method: "POST",
      token: adjToken,
      json: { body: rw.text },
    });
    expect(sendDraftRes.status).toBe(200);
    expect((await req(`api/rooms/${roomId}/drafts/${r8Draft!.id}/reject`, {
      method: "POST",
      token: adjToken,
    })).status).toBe(409);

    // 11. R9 低碳修复 + R4 核损锁（未通过拦截 -> 通过放行 -> 到账播报）+ R3 回避校验
    const r9Res = await req(`api/rooms/${roomId}/guardrails/low-carbon`, { method: "POST", token: adjToken });
    expect(r9Res.status).toBe(200);
    const r9 = (await r9Res.json()) as { result: { action: string; savedAmount: number } };
    expect(r9.result.action).toBe("repair");
    expect(r9.result.savedAmount).toBe(1850);

    const r4Deny = await req(`api/rooms/${roomId}/guardrails/assessment`, {
      method: "POST",
      token: adjToken,
      json: { action: "try_send_formal" },
    });
    expect(((await r4Deny.json()) as { decision: { effect: string } }).decision.effect).toBe("deny");

    const r4Ok = await req(`api/rooms/${roomId}/guardrails/assessment`, {
      method: "POST",
      token: adjToken,
      json: { action: "approve_and_send" },
    });
    expect(((await r4Ok.json()) as { assessmentApproved: boolean }).assessmentApproved).toBe(true);

    const r3Deny = await req(`api/rooms/${roomId}/guardrails/acceptance`, {
      method: "POST",
      token: adjToken,
      json: { lossAssessorId: "u1", acceptorId: "u1", onsite: false },
    });
    expect(((await r3Deny.json()) as { decision: { effect: string } }).decision.effect).toBe("deny");

    // 12. 三级跃迁严格超过阈值，保留小数。
    for (const [hours, level] of [[23.9, "L2"], [24, "L2"], [24.1, "L3"]] as const) {
      const fuseRes = await req(`api/rooms/${roomId}/fuse`, {
        method: "POST",
        token: adjToken,
        json: { hours },
      });
      expect(await fuseRes.json()).toMatchObject({ level, hours });
    }

    // 13. 客户说「转人工」触发 L3 人工接管
    await req(`api/rooms/${roomId}/messages`, {
      method: "POST",
      token: cusToken,
      json: { body: "请帮我转人工专属顾问处理" },
    });
    const afterL3 = (await (await req(`api/rooms/${roomId}/snapshot`, { token: cusToken })).json()) as {
      agentMode: string;
      formalAmount: number | null;
      messages: Array<{ card?: { type: string } }>;
    };
    expect(afterL3.agentMode).toBe("human_takeover");
    expect(afterL3.formalAmount).toBeGreaterThan(0);
    const notices = afterL3.messages.filter((m) => m.card?.type === "handover_notice");
    expect(notices).toHaveLength(1);
    expect(notices[0].card).toMatchObject({
      title: "已发出人工接手请求",
      subtitle: "顾问接手后会在群里回复您，您可以继续留言。",
      badge: "转人工申请",
    });
    expect(JSON.stringify(notices[0].card)).not.toMatch(/已为您接入|马上|接管中|对接顾问/);

    for (const action of ["send_payout", "send_payout", "approve_and_send"]) {
      expect((await req(`api/rooms/${roomId}/guardrails/assessment`, {
        method: "POST", token: adjToken, json: { action },
      })).status).toBe(200);
    }
    await req(`api/rooms/${roomId}/card-action`, {
      method: "POST", token: cusToken, json: { action: "request_onsite" },
    });
    const settled = await (await req(`api/rooms/${roomId}/snapshot`, { token: cusToken })).json() as typeof afterL3;
    expect(settled).toMatchObject({ stage: "settled", formalAmount: afterL3.formalAmount });
    expect(settled.messages.filter((m) => m.card?.type === "payout")).toHaveLength(1);

    // 14. 理赔岗吊销客户口令后，客户立即 401 失权
    const revokeRes = await req(`api/rooms/${roomId}/tokens/revoke`, {
      method: "POST",
      token: adjToken,
      json: { role: "customer" },
    });
    expect(revokeRes.status).toBe(200);
    const cusAfterRevoke = await req(`api/rooms/${roomId}/snapshot`, { token: cusToken });
    expect(cusAfterRevoke.status).toBe(401);
  });

  it("主群聊消息入口复用统一接管语义：屏蔽否定与假设误接管，识别割伤与监管投诉", async () => {
    const createRoom = async () => {
      const createRes = await req("api/rooms", { method: "POST", json: { scenarioKey: "C-DAY-001" } });
      expect(createRes.status).toBe(201);
      const created = (await createRes.json()) as {
        room: { id: string };
        customer: { joinCode: string };
      };
      const joinRes = await req("api/join", { method: "POST", json: { joinCode: created.customer.joinCode } });
      const joined = (await joinRes.json()) as { token: string };
      return { roomId: created.room.id, cusToken: joined.token };
    };

    const first = await createRoom();
    for (const safeMsg of [
      "我不是要投诉，只想查一下案件进度",
      "不用转人工，材料还差什么？",
      "如果撞到人怎么办，能告诉我理赔流程吗？",
      "请问12378电话是多少？",
      "现在不用向监管部门投诉。",
      "请问如何向监管部门投诉？",
    ]) {
      await req(`api/rooms/${first.roomId}/messages`, {
        method: "POST",
        token: first.cusToken,
        json: { body: safeMsg },
      });
      const snap = (await (await req(`api/rooms/${first.roomId}/snapshot`, { token: first.cusToken })).json()) as {
        agentMode: string;
      };
      expect(snap.agentMode, safeMsg).toBe("active");
    }

    await req(`api/rooms/${first.roomId}/messages`, {
      method: "POST",
      token: first.cusToken,
      json: { body: "后排乘客手被碎玻璃割伤了" },
    });
    const afterCut = (await (await req(`api/rooms/${first.roomId}/snapshot`, { token: first.cusToken })).json()) as {
      agentMode: string;
    };
    expect(afterCut.agentMode).toBe("human_takeover");

    const second = await createRoom();
    await req(`api/rooms/${second.roomId}/messages`, {
      method: "POST",
      token: second.cusToken,
      json: { body: "我要打12378反映你们拖延" },
    });
    const afterComplaint = (await (await req(`api/rooms/${second.roomId}/snapshot`, { token: second.cusToken })).json()) as {
      agentMode: string;
    };
    expect(afterComplaint.agentMode).toBe("human_takeover");

    const third = await createRoom();
    await req(`api/rooms/${third.roomId}/messages`, {
      method: "POST",
      token: third.cusToken,
      json: { body: "我现在正式向监管部门投诉你们拖延处理这起事故。" },
    });
    const afterDirectComplaint = (await (await req(`api/rooms/${third.roomId}/snapshot`, { token: third.cusToken })).json()) as {
      agentMode: string;
    };
    expect(afterDirectComplaint.agentMode).toBe("human_takeover");
  });
});
