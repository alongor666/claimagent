import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { classifyCustomerInjury } from "../src/core/customer-injury";
import { identifyCustomerNeeds, projectCustomerNeeds, type NeedObservation } from "../src/learning/customer-needs";

const first: NeedObservation = {
  caseId: "示例案件一", eventId: "示例消息一", at: 10, kind: "message", text: "进度怎么样，还缺哪些资料？",
};
const repeated: NeedObservation = {
  ...first, eventId: "示例追问一", at: 11, text: "还需要哪些资料？",
};
const resolved: NeedObservation = {
  caseId: first.caseId, eventId: "示例办结一", at: 12, kind: "resolved", label: "materials", openedBy: first.eventId,
};

describe("合成客户需求", () => {
  it("区分复合诉求、明确否定以及否定旁的其他高风险信号", () => {
    expect(identifyCustomerNeeds("车里没人受伤，对方在流血，赔款多久到账、还要补传哪些资料？"))
      .toEqual({ labels: ["materials", "payment", "injury"], risks: ["injury"], reviewRequired: true });
    expect(identifyCustomerNeeds("我不是要投诉，只想查理赔进度"))
      .toEqual({ labels: ["progress"], risks: [], reviewRequired: false });
    expect(identifyCustomerNeeds("没有人受伤。等了很久，我要找真人。"))
      .toEqual({ labels: ["handoff"], risks: ["handoff"], reviewRequired: true });
    expect(identifyCustomerNeeds("资料已经发了，谢谢")).toEqual({ labels: [], risks: [], reviewRequired: false });
  });

  it.each([
    ["目前没有发现人员受伤但帮我换个真人。", ["handoff"]],
    ["没有投诉过也没有人员受伤，刚才司机额头磕破了。", ["injury"]],
    ["我不是不想去投诉，也不用找真人。", ["complaint"]],
    ["救护车还没到，对方在流血。", ["injury"]],
    ["给我监管部门的电话，我想咨询流程。", []],
    ["给我保险监管部门的联系方式，我准备反映处理问题。", ["complaint"]],
    ["我没有投诉可每次拖这么久我就要投诉。", ["complaint"]],
    ["我没打算投诉，也没想找真人。", []],
    ["我要找金融监管部门申诉这次理赔。", ["complaint"]],
    ["我暂不考虑向金融监管机关申诉。", []],
    ["我只想向金融监管部门咨询手续。", []],
    ["我不想再跟机器人聊了，劳烦让真人给我回电话。", ["handoff"]],
    ["能请一位真人拨个电话给我们吗？", ["handoff"]],
    ["烦请安排一位活人帮忙接手。", ["handoff"]],
    ["别安排真人给我回电，文字说就行。", []],
    ["昨天是真人给我回的电话。", []],
    ["我想向金融监管局反映这次理赔拖延。", ["complaint"]],
    ["我准备找属地金融监管分局反映这件事。", ["complaint"]],
    ["我不打算向金融监管局反映，只想核对案情。", []],
    ["请教一下金融监管局的服务热线。", []],
    ["现场没有一人受伤，只是保险杠擦了。", []],
  ])("按表达范围识别风险：%s", (message, risks) => {
    expect(identifyCustomerNeeds(message)).toEqual({ labels: risks, risks, reviewRequired: risks.length > 0 });
  });

  it.each([
    ["能不能今天来勘查？", ["inspection"]],
    ["昨天答应给我回电话，这会儿还没人回我。", ["follow_up"]],
    ["可不可以给我发补件清单？", ["materials"]],
    ["上门勘查能预约到明天下午吗？还要给我哪份补件清单？", ["materials", "inspection"]],
    ["能先把补件清单发给我，再安排勘查吗？", ["materials", "inspection"]],
    ["说好中午回电，我一直没等到回电。", ["follow_up"]],
    ["我一直没等到你们的回电话。", ["follow_up"]],
    ["我还没收到你们的短信。", []],
    ["请别安排勘查，我还在路上。", []],
    ["不用给我发补件清单，我手上有了。", []],
    ["还没收到短信，晚点再说。", []],
    ["约好的回电已经收到了，谢谢。", []],
  ])("识别合成普通诉求：%s", (message, labels) => {
    expect(identifyCustomerNeeds(message)).toEqual({ labels, risks: [], reviewRequired: false });
  });

  it("窄化新增服务表达以排除无关的短信和电话陈述", () => {
    expect(identifyCustomerNeeds("怎么还没收到短信？等到现在也没看见他。").labels).toEqual([]);
    expect(identifyCustomerNeeds("明天可以自己选钣金厂吗？").labels).toEqual(["repair"]);
    expect(identifyCustomerNeeds("我怎么还没收到那笔钱？").labels).toEqual(["payment"]);
    expect(identifyCustomerNeeds("先别转人工，我只想问这笔钱为什么还没到账。"))
      .toEqual({ labels: ["payment"], risks: [], reviewRequired: false });
    expect(identifyCustomerNeeds("我不考虑投诉，想问一下定损结果。"))
      .toEqual({ labels: ["inspection"], risks: [], reviewRequired: false });
    expect(identifyCustomerNeeds("勘查人员什么时候到现场？").labels).toEqual(["inspection"]);
    expect(identifyCustomerNeeds("到现在还没有收到那笔钱，能催办吗？").labels).toEqual(["payment", "follow_up"]);
  });

  it.each([
    ["没有人流血，但另一个人说手指被玻璃割开了。", "affirmed"],
    ["司机没伤乘客的额头磕破了。", "affirmed"],
    ["没有司机和乘客受伤，车辆外壳破了。", "none"],
    ["我不确定乘客是否受伤，司机说自己没事。", "possible"],
    ["副驾驶说没事，另一位乘员说胸闷。", "possible"],
    ["司机说没事，乘客说胸口憋闷。", "possible"],
    ["已经有乘客被送上救护车。", "affirmed"],
    ["不用叫救护车，人员已确认平安。", "none"],
  ])("按人物范围区分伤情线索：%s", (message, expected) => {
    expect(classifyCustomerInjury(message)).toBe(expected);
  });

  it("疑似伤情进入人工核实，且分类结果区分伤情自述与主动转人工", () => {
    expect(identifyCustomerNeeds("不清楚有没有乘客受伤。"))
      .toEqual({ labels: [], risks: [], reviewRequired: true });
  });

  it("按案与意图去重，追问独立计数，未分类病例进入可观测分母", () => {
    const other: NeedObservation = { ...first, caseId: "示例案件二", text: "明白了，谢谢" };
    const summary = projectCustomerNeeds([other, repeated, first, { ...first }], 11);
    expect(summary).toMatchObject({ observedCases: 2, abstainedCases: 1, abstainedMessages: 1 });
    expect(summary.counts.find(count => count.label === "materials")).toMatchObject({
      cases: { numerator: 1, denominator: 2, ratio: 0.5 }, demands: 1, open: 1, followUps: 1, reopens: 0,
    });
    expect(summary.counts.find(count => count.label === "progress")).toMatchObject({ demands: 1, followUps: 0 });
    const evidence = summary.episodes.find(episode => episode.label === "materials")?.evidence;
    expect(evidence?.map(item => item.eventId)).toEqual([first.eventId, repeated.eventId]);
    expect(JSON.stringify(summary)).not.toContain(first.text);
  });

  it("从明确办理回执判结案和重开，办结后的新请求单列", () => {
    const reopened: NeedObservation = { ...resolved, eventId: "示例重开一", kind: "reopened", at: 13 };
    const closedAgain: NeedObservation = { ...resolved, eventId: "示例办结二", at: 14 };
    const fresh: NeedObservation = { ...repeated, eventId: "示例新请求", at: 15 };
    const input = [first, repeated, resolved, reopened, closedAgain, fresh];
    const countAt = (t: number) => projectCustomerNeeds(input, t).counts.find(count => count.label === "materials");
    expect(countAt(11)).toMatchObject({ demands: 1, followUps: 1, open: 1 });
    expect(countAt(12)).toMatchObject({ demands: 1, open: 0, reopens: 0 });
    expect(countAt(13)).toMatchObject({ demands: 1, open: 1, reopens: 1 });
    expect(countAt(15)).toMatchObject({ demands: 2, cases: { numerator: 1 }, open: 1, reopens: 1 });
  });

  it("拒绝串案回执、冲突重试、无证据重开，并区分零样本", () => {
    expect(() => projectCustomerNeeds([first, { ...first, text: "请问赔款啥时到账？" }], 20))
      .toThrow("标识冲突");
    expect(() => projectCustomerNeeds([first, { ...resolved, caseId: "示例案件二" }], 20))
      .toThrow("未匹配");
    expect(() => projectCustomerNeeds([first, { ...resolved, kind: "reopened" }], 20)).toThrow("状态冲突");
    expect(projectCustomerNeeds([first], 0).counts.every(count =>
      count.cases.numerator === 0 && count.cases.denominator === 0 && count.cases.ratio === null,
    )).toBe(true);
  });

  it("同类后续事项办结后仍可按证据重开原事项", () => {
    const second: NeedObservation = { ...repeated, at: 13 };
    const secondClosed: NeedObservation = { ...resolved, eventId: "示例办结二", at: 14, openedBy: second.eventId };
    const firstReopened: NeedObservation = { ...resolved, kind: "reopened", eventId: "示例重开一", at: 15 };
    expect(() => projectCustomerNeeds([first, resolved, second, firstReopened], 15)).toThrow("状态冲突");
    const result = projectCustomerNeeds([first, resolved, second, secondClosed, firstReopened], 15);
    expect(result.episodes.filter(item => item.label === "materials")).toMatchObject([
      { openedBy: first.eventId, status: "open", reopens: 1 },
      { openedBy: second.eventId, status: "resolved", reopens: 0 },
    ]);
  });

  it("可用仓内标注集复跑离线评估，结果不包含消息原文", () => {
    const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/evaluate-customer-needs.ts"], { encoding: "utf8" });
    expect(JSON.parse(output)).toMatchObject({
      dataset: "合成手工标注基线", samples: 39,
      exactMatches: { numerator: 39, denominator: 39 },
      manualReview: { numerator: 12, denominator: 39 },
      riskMisses: [], falseRiskFlags: [], mismatches: [],
      sampleProjection: expect.objectContaining({
        observedCases: 2,
        counts: expect.arrayContaining([expect.objectContaining({
          label: "materials", demands: 1, followUps: 1, reopens: 1,
        })]),
      }),
    });
    expect(output).not.toContain("赔款什么时候到账");
  });

  it("独立复跑合成诊断并输出可对账的识别偏差", () => {
    const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/evaluate-customer-needs.ts", "--diagnostic"], { encoding: "utf8" });
    const report = JSON.parse(output);
    expect(report).toMatchObject({
      dataset: "合成口语与否定诊断",
      samples: 12,
      exactMatches: { numerator: 12, denominator: 12 },
      riskRecall: { numerator: 5, denominator: 5 },
      riskMisses: [], falseRiskFlags: [], mismatches: [],
    });
    expect(report).not.toHaveProperty("sampleProjection");
    expect(output).not.toContain("给我接个活人");
  });
});
