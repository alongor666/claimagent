import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { lookup } from "../src/group/knowledge";
import { generateAnswer, finishAnswer, prepareAnswer, v5KnowledgeEvidence } from "../src/group/knowledge-answer";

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
  it("两份手册相互冲突时，调换顺序也不准答，两份资料仍在岗位卡中", () => {
    const topic = library.topics[0];
    const first = topic.refs[0];
    const second = { ...first, ref: "H-example-2", summary: "合成蓝卡只需拍中央。", approvedReply: "请只拍蓝卡中央。" };
    for (const refs of [[first, second], [second, first]]) {
      const result = lookup(question, { ...library, topics: [{ ...topic, refs }] });
      expect(result.evidence).toBeUndefined();
      expect(result.reason).toBe("policy_restricted");
      expect(result.card.rows?.map(row => row.value)).toEqual(["拍照", ...refs.map(ref => ref.summary)]);
    }
  });
  it("同名主题的匹配得分不同时也不能凭排名准答", () => {
    const topic = library.topics[0];
    const duplicate = { ...topic, title: "示例 拍照", terms: ["蓝卡拍照"], refs: [
      { ...topic.refs[0], ref: "H-example-2", approvedReply: "请只拍蓝卡中央。" },
    ] };
    const result = lookup(question, { ...library, topics: [topic, duplicate] });
    expect(result.reason).toBe("policy_restricted");
    expect(result.evidence).toBeUndefined();
  });
  it("岗位卡只列出实际命中的检索词", () => {
    const topic = library.topics[0];
    const source = { ...library, topics: [{ ...topic, terms: [...topic.terms, "上传附件"] }] };
    expect(lookup("拍 照怎么拍？", source).card.rows).toContainEqual({ label: "匹配词", value: "拍照" });
    expect(JSON.stringify(lookup("拍 照怎么拍？", source).card)).not.toContain("上传附件");
    expect(lookup("绿卡", source).card.rows).toEqual([]);
    expect(lookup("拍照", null).card.rows).toEqual([]);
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
  function join(report: Record<string, unknown> = {}) {
    const { roomId } = journey.startJourney({ scenario: "onsite", requestId: crypto.randomUUID(),
      safe: true, injury: false, drivable: true, rescue: false, ...report });
    journey.applyJourneyAction(roomId, "customer", { action: "contacted", requestId: crypto.randomUUID() });
    journey.applyJourneyAction(roomId, "adjuster", { action: "groupCreated", requestId: crypto.randomUUID() });
    const action = { action: "joined", requestId: crypto.randomUUID() };
    journey.applyJourneyAction(roomId, "customer", action);
    journey.applyJourneyAction(roomId, "customer", action);
    return roomId;
  }
  function talk(roomId: string, text: string) {
    return journey.talkInJourney(roomId, "customer", { text, requestId: crypto.randomUUID() });
  }
  it("欢迎复用报案要点，只追问缺失方数，重复入群不会重复欢迎", () => {
    const known = journey.journeySnapshot(join({ collision: "single" }), "customer");
    expect(known.events.filter(event => event.key === "welcome")).toHaveLength(1);
    const welcome = known.messages.find(message => message.senderRole === "agent")?.body;
    expect(welcome).toContain("我是本群的理赔服务助理");
    expect(welcome).toContain("单方事故");
    expect(welcome).toContain("理赔顾问");
    expect(welcome).not.toContain("单方事故”或“多方事故");
    const unknown = journey.journeySnapshot(join(), "customer");
    expect(unknown.messages.find(message => message.senderRole === "agent")?.body).toContain("单方事故”或“多方事故");
  });
  it("救援和现场安全分开提示，顾问接手前仍显示请求状态", () => {
    const rescue = journey.journeySnapshot(join({ drivable: false }), "customer");
    expect(rescue.messages[0]?.body).toContain("救援安排");
    expect(rescue.messages[0]?.body).not.toMatch(/已派车|已安排救援/);
    const unsafe = journey.journeySnapshot(join({ safe: false, injury: true }), "customer");
    expect(unsafe.messages[0]?.body).toContain("现场安全和人伤");
    expect(unsafe.messages[0]?.body).not.toContain("单方事故”或“多方事故");
    expect(unsafe.messages.some(message => message.card?.title === "已发出人工接手请求")).toBe(true);
    expect(unsafe.assigned).toBeNull();
  });
  it("本案查询按事件作答，人工协助优先且接手中继续保留内部知识卡", () => {
    const roomId = join({ collision: "single" });
    talk(roomId, "查我的案件");
    expect(journey.journeySnapshot(roomId, "customer").messages.at(-1)?.body).toContain("报案已受理");
    talk(roomId, "补传资料");
    expect(journey.journeySnapshot(roomId, "customer").messages.at(-1)?.body).toContain("当前没有需要您补交的材料");
    talk(roomId, "别的案件现在到哪一步");
    expect(journey.journeySnapshot(roomId, "customer").messages.at(-1)?.senderRole).toBe("customer");
    talk(roomId, "我想投诉，查我的案件");
    expect(journey.journeySnapshot(roomId, "customer").messages.at(-1)?.card?.title).toBe("已发出人工接手请求");
    expect(journey.journeySnapshot(roomId, "adjuster").messages.at(-1)?.card?.rows)
      .toContainEqual({ label: "规则", value: "人工协助" });
    journey.applyJourneyAction(roomId, "adjuster", { action: "humanClaim", requestId: crypto.randomUUID() });
    talk(roomId, "补传资料");
    expect(journey.journeySnapshot(roomId, "customer").messages.at(-1)?.senderRole).toBe("customer");
    expect(journey.journeySnapshot(roomId, "adjuster").messages.at(-1)?.card?.title).toBe("岗位知识参考");
  });
  it("拍照和补传快捷问题依本案的首张照片、预检与补拍结果答复", () => {
    const roomId = join({ collision: "single" });
    const photo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    const reply = () => journey.journeySnapshot(roomId, "customer").messages.at(-1)?.body;
    talk(roomId, "照片要怎么拍？");
    expect(reply()).toContain("群内任务的指引");
    journey.applyJourneyAction(roomId, "adjuster", {
      action: "firstReply", requestId: crypto.randomUUID(), note: "我来安排现场查勘。",
    });
    journey.applyJourneyAction(roomId, "adjuster", { action: "onsite", requestId: crypto.randomUUID() });
    talk(roomId, "我的案件到哪一步了？");
    expect(reply()).toContain("已确认完成现场查勘");
    talk(roomId, "我还要补什么资料？");
    expect(reply()).toContain("提交首张车损照片");
    journey.applyJourneyAction(roomId, "customer", { action: "photo", requestId: crypto.randomUUID(), photo });
    talk(roomId, "照片要怎么拍？");
    expect(reply()).toContain("清晰的受损部位近照");
    journey.applyJourneyAction(roomId, "customer", { action: "rephoto", requestId: crypto.randomUUID(), photo });
    talk(roomId, "我还要补什么资料？");
    expect(reply()).toContain("已收到您补拍的近照");
    for (const action of ["photoConfirmed", "plan"]) {
      journey.applyJourneyAction(roomId, "adjuster", { action, requestId: crypto.randomUUID() });
    }
    journey.applyJourneyAction(roomId, "customer", { action: "review", requestId: crypto.randomUUID() });
    talk(roomId, "我的案件到哪一步了？");
    expect(reply()).toContain("复核申请，等待定损员接收");
    expect(journey.journeySnapshot(roomId, "customer").messages.some(m => m.card?.title === "群内规则执行")).toBe(false);
    const rules = journey.journeySnapshot(roomId, "adjuster").messages
      .filter(m => m.card?.title === "群内规则执行").flatMap(m => m.card?.rows ?? []);
    expect(rules).toContainEqual({ label: "规则", value: "本案进度查询" });
    expect(rules).toContainEqual({ label: "规则", value: "本案补件查询" });
    expect(rules).toContainEqual({ label: "规则", value: "拍照指引" });
  });
  function start(text = "拍照有什么要求？") {
    vi.stubEnv("CLAIM_KNOWLEDGE_MODEL", config.model);
    vi.stubEnv("CLAIM_KNOWLEDGE_BASE", config.baseUrl);
    vi.stubEnv("CLAIM_KNOWLEDGE_KEY_FILE", "synthetic-key");
    vi.stubEnv("CLAIM_KNOWLEDGE_AUTO_TOPICS", "示例拍照");
    const { roomId } = journey.startJourney({ scenario: "onsite", requestId: crypto.randomUUID(),
      safe: true, injury: false, drivable: true, rescue: false });
    journey.applyJourneyAction(roomId, "customer", { action: "contacted", requestId: crypto.randomUUID() });
    journey.applyJourneyAction(roomId, "adjuster", { action: "groupCreated", requestId: crypto.randomUUID() });
    journey.applyJourneyAction(roomId, "customer", { action: "joined", requestId: crypto.randomUUID() });
    const { message } = store.appendMessage({ roomId, senderRole: "agent", senderName: "合成", visibility: "internal" });
    return prepareAnswer(roomId, message.id, text, evidence)!;
  }
  it("常规拍法才使用拍照手册，不能用它回答数量、上传或理赔争议", async () => {
    vi.stubGlobal("fetch", vi.fn().mockImplementation(async () => response("请拍全蓝卡四角。")));
    for (const text of ["怎么拍照", "拍照有要求吗？", "照片要怎么拍？"]) {
      const job = start(text);
      expect(job.automatic).toBe(true);
      expect(await finishAnswer(job)).toBe(true);
      const customer = journey.journeySnapshot(job.roomId, "customer").messages;
      const staff = journey.journeySnapshot(job.roomId, "adjuster").messages;
      expect(customer.some(m => m.body?.includes("蓝卡"))).toBe(true);
      expect(JSON.stringify(customer)).not.toContain("H-example");
      expect(staff.at(-1)?.card?.note).toContain("H-example");
      expect(await finishAnswer(job)).toBe(false);
    }
    for (const text of ["拍几张照片？", "怎么上传照片", "拍照后赔多少", "照片怎么拍和上传？"]) {
      expect(prepareAnswer("room", "ref", text, evidence)).toBeUndefined();
    }
    expect(prepareAnswer("room", "ref", "照片怎么拍？", {
      ...evidence, summary: "合成照片上传后由顾问复核。",
    })).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(3);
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
  it("支持口语材料问法、受损部位前缀拍照及非生产五主题示范直答放行", () => {
    vi.stubEnv("CLAIM_KNOWLEDGE_MODEL", config.model);
    vi.stubEnv("CLAIM_KNOWLEDGE_BASE", config.baseUrl);
    vi.stubEnv("CLAIM_KNOWLEDGE_KEY_FILE", "synthetic-key");
    vi.stubEnv("CLAIM_KNOWLEDGE_AUTO_TOPICS", "示例拍照|材料清单|定损与核损|争议复核|赔款支付");
    const docsEvidence = { topic: "材料清单", terms: ["材料"], ref: "H-docs",
      summary: "合成材料说明。", approvedReply: "请准备合成材料清单。" };
    const lossEvidence = { topic: "定损与核损", terms: ["定损单"], ref: "H-loss",
      summary: "合成定损流程说明。", approvedReply: "定损单由顾问核对。" };
    const disputeEvidence = { topic: "争议复核", terms: ["复核"], ref: "H-dispute",
      summary: "合成争议复核说明。", approvedReply: "可在群内提出复核申请。" };
    const payEvidence = { topic: "赔款支付", terms: ["赔款"], ref: "H-pay",
      summary: "合成赔款支付说明。", approvedReply: "请核对合成收款账户信息。" };

    expect(prepareAnswer("room", "ref", "尾灯被撞了，照片怎么拍？", evidence)?.automatic).toBe(true);
    expect(prepareAnswer("room", "ref", "理赔需要准备什么材料？", docsEvidence)?.automatic).toBe(true);
    expect(prepareAnswer("room", "ref", "要交哪些材料，能免审核吗？", docsEvidence)?.automatic).toBe(false);
    expect(prepareAnswer("room", "ref", "定损单和核损流程是什么？", lossEvidence)?.automatic).toBe(false);

    vi.stubEnv("CLAIM_KNOWLEDGE_DEMO_TOPICS_OPEN", "1");
    expect(prepareAnswer("room", "ref", "定损单和核损流程是什么？", lossEvidence)?.automatic).toBe(true);
    expect(prepareAnswer("room", "ref", "对维修和更换方案有争议怎么复核？", disputeEvidence)?.automatic).toBe(true);
    expect(prepareAnswer("room", "ref", "赔款支付和收款怎么办理？", payEvidence)?.automatic).toBe(true);
    for (const risky of ["4S 店喷漆能按原厂件全额报销吗？", "能赔多少钱，多久到账？", "对方全责怎么办？", "要交哪些材料，能免审核吗？"]) {
      expect(prepareAnswer("room", "ref", risky, payEvidence)?.automatic).toBe(false);
    }

    vi.stubEnv("CLAIM_ENV", "prod");
    expect(prepareAnswer("room", "ref", "定损单和核损流程是什么？", lossEvidence)?.automatic).toBe(false);
    vi.stubEnv("CLAIM_ENV", "demo");

    const scratch = mkdtempSync(joinPath(tmpdir(), "claim-kb-demo-"));
    const prevCwd = process.cwd();
    try {
      mkdirSync(joinPath(scratch, "data"), { recursive: true });
      writeFileSync(joinPath(scratch, "data/knowledge.local.json"), JSON.stringify({
        version: "demo-test-1",
        topics: [
          { title: "材料清单", terms: ["材料"], refs: [{ kind: "handbook", ref: "H-1", summary: "合成材料说明。", approvedReply: "请准备合成材料清单。" }] },
          { title: "定损与核损", terms: ["定损单"], refs: [{ kind: "handbook", ref: "H-2", summary: "合成定损流程说明。", approvedReply: "定损单由顾问核对。" }] },
          { title: "争议复核", terms: ["复核"], refs: [{ kind: "handbook", ref: "H-3", summary: "合成争议复核说明。", approvedReply: "可在群内提出复核申请。" }] },
          { title: "赔款支付", terms: ["赔款"], refs: [{ kind: "handbook", ref: "H-4", summary: "合成赔款支付说明。", approvedReply: "请核对合成收款账户信息。" }] },
        ],
      }));
      process.chdir(scratch);
      expect(v5KnowledgeEvidence("理赔需要准备什么材料？").reason).toBeNull();
      expect(v5KnowledgeEvidence("定损单和核损流程是什么？").reason).toBeNull();
      expect(v5KnowledgeEvidence("对维修和更换方案有争议怎么复核？").reason).toBeNull();
      expect(v5KnowledgeEvidence("赔款支付和收款怎么办理？").reason).toBeNull();
      expect(v5KnowledgeEvidence("4S 店喷漆能按原厂件全额报销吗？").reason).toBe("policy_restricted");
      expect(v5KnowledgeEvidence("能赔多少钱，多久到账？").reason).toBe("policy_restricted");
      expect(v5KnowledgeEvidence("对方全责怎么办？").reason).toBe("policy_restricted");
      vi.stubEnv("CLAIM_ENV", "prod");
      expect(v5KnowledgeEvidence("定损单和核损流程是什么？").reason).toBe("policy_restricted");
    } finally {
      process.chdir(prevCwd);
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
