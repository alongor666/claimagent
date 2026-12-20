import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { customerNeedsRuleVersion } from "../src/learning/customer-needs";
import {
  SHADOW_CLASSIFIER_ID,
  SHADOW_PROMPT_SHA256,
  assertLoopbackEndpoint,
  auditObservationRecords,
  buildShadowResponseSchema,
  classifyRisksWithLocalShadow,
  mergeShadowNeeds,
  projectCustomerNeedsOffline,
  segmentMessageForEvidence,
  validateAndNormalizeShadowOutput,
} from "../src/learning/shadow-risk-classifier";

const servers: Array<ReturnType<typeof createServer>> = [];

async function startStubServer(handler: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<string> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", chunk => chunks.push(Buffer.from(chunk)));
    req.on("end", () => handler(req, res, Buffer.concat(chunks).toString("utf8")));
  });
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", () => resolve()));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

describe("离线本机回环语义影子层", () => {
  it("仅允许无凭据无参数的本机回环 HTTP 地址", () => {
    expect(assertLoopbackEndpoint("http://127.0.0.1:8080").origin).toBe("http://127.0.0.1:8080");
    expect(assertLoopbackEndpoint("http://localhost:8080").origin).toBe("http://localhost:8080");
    expect(assertLoopbackEndpoint("http://[::1]:8080").origin).toBe("http://[::1]:8080");
    expect(() => assertLoopbackEndpoint("https://127.0.0.1:8080")).toThrow("http 本机回环");
    expect(() => assertLoopbackEndpoint("https://example.com")).toThrow("http 本机回环");
    expect(() => assertLoopbackEndpoint("http://10.0.0.1:8080")).toThrow("本机回环主机");
    expect(() => assertLoopbackEndpoint("http://user:pass@127.0.0.1:8080")).toThrow("凭据");
    expect(() => assertLoopbackEndpoint("http://127.0.0.1:8080?x=1")).toThrow("查询参数");
  });

  it("分句保真拼接并构造严格 JSON Schema", () => {
    const text = "第一句，第二句。\n第三句！？";
    const parts = segmentMessageForEvidence(text);
    expect(parts.join("")).toBe(text);
    expect(parts.length).toBeGreaterThanOrEqual(3);
    expect(segmentMessageForEvidence("")).toEqual([]);

    const schema = buildShadowResponseSchema(parts.length);
    expect(schema.required).toEqual(["complaint", "claim_handling_change", "handoff"]);
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.complaint.properties.segments.maxItems).toBe(Math.min(parts.length, 4));
    expect(() => buildShadowResponseSchema(0)).toThrow("分句数量无效");
  });

  it("按 claim_handling_change 强绑定角色并拒绝非法输出", () => {
    const parts = segmentMessageForEvidence("这份申诉材料请代交窗口，理赔仍由原岗推进。");
    const keepExisting = validateAndNormalizeShadowOutput({
      complaint: { status: "confirmed", segments: [1] },
      claim_handling_change: "keep_existing",
      // 即使模型在 handoff 上误给 confirmed，也会按角色绑定归零。
      handoff: { status: "confirmed", segments: [2] },
    }, parts);
    expect(keepExisting.handoff).toEqual({ status: "none", segments: [] });
    expect(keepExisting.confirmedRisks).toEqual(["complaint"]);

    const conduitOnly = validateAndNormalizeShadowOutput({
      complaint: { status: "confirmed", segments: [1] },
      claim_handling_change: "complaint_conduit_only",
      handoff: { status: "confirmed", segments: [1] },
    }, parts);
    expect(conduitOnly.handoff).toEqual({ status: "none", segments: [] });

    const unclear = validateAndNormalizeShadowOutput({
      complaint: { status: "unclear", segments: [1] },
      claim_handling_change: "unclear",
      handoff: { status: "confirmed", segments: [2] },
    }, parts);
    expect(unclear.complaint).toEqual({ status: "unclear", segments: [] });
    expect(unclear.handoff).toEqual({ status: "unclear", segments: [] });
    expect(unclear.confirmedRisks).toEqual([]);
    expect(unclear.unclearRisks).toEqual(["complaint", "handoff"]);

    const takeover = validateAndNormalizeShadowOutput({
      complaint: { status: "confirmed", segments: [1] },
      claim_handling_change: "takeover_or_reassign",
      handoff: { status: "confirmed", segments: [2] },
    }, parts);
    expect(takeover.confirmedRisks).toEqual(["complaint", "handoff"]);

    expect(() => validateAndNormalizeShadowOutput({
      complaint: { status: "none", segments: [] },
      claim_handling_change: "takeover_or_reassign",
      handoff: { status: "none", segments: [] },
    }, parts)).toThrow("必须为 confirmed");
    expect(() => validateAndNormalizeShadowOutput({
      complaint: { status: "confirmed", segments: [9] },
      claim_handling_change: "none",
      handoff: { status: "none", segments: [] },
    }, parts)).toThrow("编号越界");
    expect(() => validateAndNormalizeShadowOutput({
      complaint: { status: "confirmed", segments: [1, 1] },
      claim_handling_change: "none",
      handoff: { status: "none", segments: [] },
    }, parts)).toThrow("重复编号");
    expect(() => validateAndNormalizeShadowOutput({
      complaint: { status: "confirmed", segments: [1] },
      claim_handling_change: "none",
      handoff: { status: "none", segments: [] },
      extra: true,
    }, parts)).toThrow("顶层字段集合非法");
    expect(() => validateAndNormalizeShadowOutput({
      complaint: { status: "confirmed", segments: [1] },
      claim_handling_change: "none",
      handoff: { status: "none", segments: [] },
    }, ["，。"])).toThrow("缺少有效证据分句");
  });

  it("真实本机回环 HTTP 往返校验正常、截断、非 200 与空白文本", async () => {
    let requests = 0;
    const baseUrl = await startStubServer((req, res, body) => {
      requests++;
      expect(req.url).toBe("/v1/chat/completions");
      const parsed = JSON.parse(body) as {
        temperature: number;
        chat_template_kwargs: { enable_thinking: boolean };
      };
      expect(parsed.temperature).toBe(0);
      expect(parsed.chat_template_kwargs.enable_thinking).toBe(false);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        choices: [{
          finish_reason: "stop",
          message: {
            content: JSON.stringify({
              complaint: { status: "confirmed", segments: [1] },
              claim_handling_change: "takeover_or_reassign",
              handoff: { status: "confirmed", segments: [2] },
            }),
          },
        }],
      }));
    });

    const empty = await classifyRisksWithLocalShadow("   ", { baseUrl });
    expect(requests).toBe(0);
    expect(empty.confirmedRisks).toEqual([]);

    const result = await classifyRisksWithLocalShadow("把正式投诉登记下来，另外换由值班专员接办。", { baseUrl });
    expect(requests).toBe(1);
    expect(result.confirmedRisks).toEqual(["complaint", "handoff"]);

    const truncatedUrl = await startStubServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ choices: [{ finish_reason: "length", message: { content: "{}" } }] }));
    });
    await expect(classifyRisksWithLocalShadow("合成校验句。", { baseUrl: truncatedUrl })).rejects.toThrow("截断");

    const errorUrl = await startStubServer((_req, res) => {
      res.writeHead(503, { "Content-Type": "application/json" });
      res.end("{}");
    });
    await expect(classifyRisksWithLocalShadow("合成校验句。", { baseUrl: errorUrl })).rejects.toThrow("HTTP 503");
  });

  it("融合普通服务诉求与伤情线索，unclear 仅进入人工复核", () => {
    const merged = mergeShadowNeeds("赔款还没到账，对方流血了，我可能考虑投诉。", {
      complaint: { status: "unclear", segments: [] },
      claimHandlingChange: "unclear",
      handoff: { status: "unclear", segments: [] },
      confirmedRisks: [],
      unclearRisks: ["complaint", "handoff"],
    });
    expect(merged).toEqual({
      labels: ["payment", "injury"],
      risks: ["injury"],
      reviewRequired: true,
    });

    const unclearOnly = mergeShadowNeeds("赔款还没到账，我还没决定要不要投诉。", {
      complaint: { status: "unclear", segments: [] },
      claimHandlingChange: "none",
      handoff: { status: "none", segments: [] },
      confirmedRisks: [],
      unclearRisks: ["complaint"],
    });
    expect(unclearOnly).toEqual({
      labels: ["payment"],
      risks: [],
      reviewRequired: true,
    });
  });

  it("离线整案投影支持多案隔离、双标签独立办结重开并记录溯源摘要", async () => {
    const modelSha = "a".repeat(64);
    const projection = await projectCustomerNeedsOffline(
      [
        { caseId: "合成案A", eventId: "m1", at: 1, kind: "message", text: "合成隐私文本甲" },
        { caseId: "合成案B", eventId: "m1", at: 2, kind: "message", text: "合成隐私文本乙" },
        { caseId: "合成案A", eventId: "r1", at: 3, kind: "resolved", label: "complaint", openedBy: "m1" },
        { caseId: "合成案A", eventId: "o1", at: 4, kind: "reopened", label: "complaint", openedBy: "m1" },
        { caseId: "合成案A", eventId: "future", at: 99, kind: "message", text: "超窗文本" },
      ],
      10,
      {
        classifyMessage: async (text) => (text === "合成隐私文本甲" ? ["complaint", "handoff"] : []),
        provenance: {
          classifier: SHADOW_CLASSIFIER_ID,
          ruleVersion: null,
          promptSha256: SHADOW_PROMPT_SHA256,
          modelSha256: modelSha,
        },
      },
    );
    expect(projection.observedCases).toBe(2);
    expect(projection.abstainedCases).toBe(1);
    expect(projection.provenance).toEqual({
      classifier: SHADOW_CLASSIFIER_ID,
      ruleVersion: null,
      promptSha256: SHADOW_PROMPT_SHA256,
      modelSha256: modelSha,
    });
    expect(projection.counts.find(row => row.label === "complaint")).toMatchObject({
      cases: { numerator: 1, denominator: 2, ratio: 0.5 }, demands: 1, open: 1, reopens: 1,
    });
    expect(projection.counts.find(row => row.label === "handoff")).toMatchObject({
      cases: { numerator: 1, denominator: 2, ratio: 0.5 }, demands: 1, open: 1, reopens: 0,
    });
    expect(JSON.stringify(projection)).not.toContain("合成隐私文本甲");
    expect(JSON.stringify(projection)).not.toContain("超窗文本");
  });

  it("只读混合版本审计兼容旧记录并拦截违禁字段与非法指纹", () => {
    const validSha = "b".repeat(64);
    const records = [
      { eventId: "e0", caseId: "c1", payloadJson: JSON.stringify({ labels: ["progress"] }) },
      { eventId: "e1", caseId: "c1", payloadJson: JSON.stringify({ labels: ["complaint"], ruleVersion: 5 }) },
      { eventId: "e2", caseId: "c2", payloadJson: JSON.stringify({ labels: ["handoff"], ruleVersion: 6 }) },
      { eventId: "e3", caseId: "c2", payloadJson: JSON.stringify({ labels: ["complaint", "handoff"], ruleVersion: customerNeedsRuleVersion }) },
      {
        eventId: "e4",
        caseId: "c3",
        payloadJson: JSON.stringify({
          labels: ["complaint"],
          ruleVersion: null,
          classifier: SHADOW_CLASSIFIER_ID,
          promptSha256: SHADOW_PROMPT_SHA256,
          modelSha256: validSha,
        }),
      },
    ];
    const firstAudit = auditObservationRecords(records);
    const secondAudit = auditObservationRecords(records);
    expect(firstAudit.passed).toBe(true);
    expect(firstAudit.total).toBe(5);
    expect(firstAudit.valid).toBe(5);
    expect(firstAudit.byRuleVersion).toEqual({ missing: 2, "5": 1, "6": 1, "7": 1 });
    expect(firstAudit.byClassifier).toEqual({ rules: 4, [SHADOW_CLASSIFIER_ID]: 1 });
    expect(firstAudit.recordsSha256).toBe(secondAudit.recordsSha256);

    const badAudit = auditObservationRecords([
      { eventId: "bad-text", payloadJson: JSON.stringify({ labels: ["progress"], text: "不可落盘原文" }) },
      { eventId: "bad-room", payloadJson: JSON.stringify({ labels: ["progress"], roomId: "r-1" }) },
      { eventId: "bad-label", payloadJson: JSON.stringify({ labels: ["unknown_label"] }) },
      { eventId: "bad-hash", payloadJson: JSON.stringify({ labels: ["complaint"], modelSha256: "short" }) },
    ]);
    expect(badAudit.passed).toBe(false);
    expect(badAudit.violations).toHaveLength(4);
    expect(badAudit.violations.map(item => item.eventId)).toEqual([
      "bad-text",
      "bad-room",
      "bad-label",
      "bad-hash",
    ]);
  });
});
