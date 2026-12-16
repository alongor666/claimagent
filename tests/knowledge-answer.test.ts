import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { lookup } from "../src/group/knowledge";
import { generateAnswer, finishAnswer, prepareAnswer } from "../src/group/knowledge-answer";

vi.hoisted(() => { process.env.DB_PATH = ":memory:"; });
// 旧版测试加载器尚未登记 node:sqlite，仍使用 Node 的真实内存数据库。
vi.mock("node:sqlite", () => process.getBuiltinModule("node:sqlite"));
vi.mock("node:fs", async importActual => {
  const fs = await importActual<typeof import("node:fs")>();
  return { ...fs, readFileSync: (path: string, options: BufferEncoding) =>
    path === "synthetic-key" ? "synthetic" : fs.readFileSync(path, options) };
});

const library = { version: "demo", topics: [{
  title: "示例拍照", terms: ["拍照"], refs: [
    { kind: "handbook" as const, ref: "H-example", summary: "合成蓝卡要拍全四个角。", approvedReply: "请拍全蓝卡四角。" },
    { kind: "survey" as const, ref: "S-example", summary: "内部测试建议。" },
  ],
}] };
const question = "合成用户编号 ABC-90 问，蓝卡拍照有要求吗？";
const evidence = lookup(question, library).evidence!;
const config = { apiKey: "synthetic", baseUrl: "https://example.invalid", model: "synthetic", jsonAnswer: true };
function response(answer: string) {
  return Response.json({ choices: [{ message: { content: JSON.stringify({ answer }) } }] });
}
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("合成问答的检索和生成", () => {
  it("无匹配、仅调研、排名并列均不自动生成", () => {
    expect(lookup("绿卡", library).evidence).toBeUndefined();
    const topic = library.topics[0];
    expect(lookup(question, { ...library, topics: [{ ...topic, refs: topic.refs.slice(1) }] }).evidence).toBeUndefined();
    expect(lookup(question, { ...library, topics: [topic, topic] }).evidence).toBeUndefined();
  });
  it("只外发受控主题词和一条手册摘要，不夹带客户原话或内部标识", async () => {
    const request = vi.fn().mockResolvedValue(response("请把蓝卡四角都拍进画面。"));
    vi.stubGlobal("fetch", request);
    expect(await generateAnswer(evidence, config)).toContain("四角");
    const [url, options] = request.mock.calls[0];
    expect(url).toBe("https://example.invalid/chat/completions");
    expect(options.redirect).toBe("error");
    expect(options.body).not.toMatch(/ABC-90|内部测试建议|H-example|S-example/);
    expect(JSON.parse(JSON.parse(options.body).messages[1].content)).toEqual({
      topic: "示例拍照", terms: ["拍照"], summary: "合成蓝卡要拍全四个角。",
    });
  });
  it("拒绝不安全答复、原文照搬、错误格式和网关异常", async () => {
    const request = vi.fn();
    vi.stubGlobal("fetch", request);
    for (const value of ["", "保证全赔", "估损金额3000元", "反欺诈评分", evidence.summary]) {
      request.mockResolvedValueOnce(response(value));
      expect(await generateAnswer(evidence, config)).toBeNull();
    }
    request.mockResolvedValueOnce(new Response("bad")).mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockRejectedValueOnce(new Error("Timeout"));
    for (let i = 0; i < 3; i++) expect(await generateAnswer(evidence, config)).toBeNull();
  });
});

describe("实时演练的异步问答（合成）", () => {
  let journey: typeof import("../src/group/journey");
  let store: typeof import("../src/group/store");
  beforeAll(async () => {
    (await import("../src/store")).initStore();
    store = await import("../src/group/store");
    store.initGroupStore();
    journey = await import("../src/group/journey");
  });
  function start(text = "拍照有什么要求？") {
    vi.stubEnv("CLAIM_KNOWLEDGE_MODEL", config.model);
    vi.stubEnv("CLAIM_KNOWLEDGE_BASE", config.baseUrl);
    vi.stubEnv("CLAIM_KNOWLEDGE_KEY_FILE", "synthetic-key");
    vi.stubEnv("CLAIM_KNOWLEDGE_AUTO_TOPICS", "示例拍照");
    const { roomId } = journey.startJourney({ scenario: "onsite", requestId: crypto.randomUUID(),
      safe: true, injury: false, drivable: true, rescue: false });
    journey.applyJourneyAction(roomId, "customer", { action: "joined", requestId: crypto.randomUUID() });
    const { message } = store.appendMessage({ roomId, senderRole: "agent", senderName: "合成", visibility: "internal" });
    return prepareAnswer(roomId, message.id, text, evidence)!;
  }
  it("常规问题才自动发言，涉及理赔争议只能产生草稿", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => response("请拍全蓝卡四角。")));
    for (const [text, automatic] of [["怎么拍照", true], [question, false], ["拍照后赔多少", false]] as const) {
      const job = start(text);
      expect(job.automatic).toBe(automatic);
      expect(await finishAnswer(job)).toBe(true);
      const customer = journey.journeySnapshot(job.roomId, "customer").messages;
      const staff = journey.journeySnapshot(job.roomId, "adjuster").messages;
      expect(customer.some(m => m.body?.includes("蓝卡"))).toBe(automatic);
      expect(JSON.stringify(customer)).not.toContain("H-example");
      expect(staff.at(-1)?.card?.note).toContain("H-example");
      expect(await finishAnswer(job)).toBe(false);
    }
  });
  it.each(["明天就能拿到赔款", "责任由您承担"])("不向客户发送未经批准的话术“%s”", async text => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(text)));
    const job = start();
    expect(job.automatic).toBe(true);
    await finishAnswer(job);
    expect(JSON.stringify(journey.journeySnapshot(job.roomId, "customer"))).not.toContain(text);
    expect(journey.journeySnapshot(job.roomId, "adjuster").messages.at(-1)?.card?.subtitle).toBe(text);
    expect(prepareAnswer("room", "ref", "怎么拍照", { ...evidence, approvedReply: undefined })?.automatic).toBe(false);
  });
  it.each(["我要转 人工，拍照怎么办", "１２３７８，拍照怎么办", "我要人工，拍照怎么办"])("优先处理“%s”并保留原话", text => {
    const { roomId } = start();
    expect(journey.talkInJourney(roomId, "customer", { text, requestId: crypto.randomUUID() })).toBeUndefined();
    const view = journey.journeySnapshot(roomId, "customer");
    expect(view.handover).toBe(true);
    expect(view.messages.some(m => m.body === text)).toBe(true);
  });
  it.each(["转人工", "新的问题"])("模型响应期间收到“%s”，丢弃迟到回复", async text => {
    const job = start();
    let resolve!: (value: Response) => void;
    vi.stubGlobal("fetch", () => new Promise<Response>(done => { resolve = done; }));
    const pending = finishAnswer(job);
    journey.talkInJourney(job.roomId, "customer", { text, requestId: crypto.randomUUID() });
    resolve(response("请拍全蓝卡四角。"));
    expect(await pending).toBe(false);
    expect(JSON.stringify(journey.journeySnapshot(job.roomId, "customer"))).not.toContain("蓝卡");
  });
  it("关停配置不调用外网", () => {
    vi.stubEnv("CLAIM_KNOWLEDGE_KEY_FILE", "");
    expect(prepareAnswer("room", "ref", question, evidence)).toBeUndefined();
  });
});
