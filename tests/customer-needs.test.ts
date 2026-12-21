import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { classifyCustomerInjury } from "../src/core/customer-injury";
import {
  customerNeedsRuleVersion,
  identifyCustomerNeeds,
  projectCustomerNeeds,
  type NeedObservation,
} from "../src/learning/customer-needs";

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
    ["这单请由客服本人继续办。", ["handoff"]],
    ["我要请当班人员接办我的理赔。", ["handoff"]],
    ["我妈上回找的机器人处理的这单现在请专人接办。", ["handoff"]],
    ["去年是我自己去投诉的，最后已解决。", []],
    ["我没有这个打算，向监管反映只是你刚给出的选项。", []],
    ["本来要投诉，现在不用了，材料怎么交？", []],
    ["能不能给我金监局号码，我要正式反映拖延。", ["complaint"]],
    ["如果能安排真人，请让他现在接办本案。", ["handoff"]],
    ["我是问假如某天要投诉要找哪个窗口。", []],
    ["我说的是地方金融监督管理局。这件事我要书面反映过去。", ["complaint"]],
    ["你们客服说「您可以投诉」，我想问赔款什么时候到账。", []],
    ["每次都是人工客服处理，想问一下这次进度。", []],
    ["理赔经理是谁？", []],
    ["请问转人工要点哪个按钮？", []],
    ["我现在没有要让人工客服接管的意思，照旧办。", []],
    ["我这次就是要找真人。", ["handoff"]],
    ["我要向金融监管部门申诉。", ["complaint"]],
    ["我准备向金融监管部门申诉，并要求立刻转人工。", ["complaint", "handoff"]],
    ["已经联系理赔经理处理了，想问一下什么时候到账。", []],
    ["理赔员给我回电话了。", []],
    ["只能转人工吗，我想知道怎么操作。", []],
    ["我想问怎么向监管投诉。", []],
    ["我准备投诉。现在不用了。", []],
    ["能不能给我人工客服的使用手册？", []],
    ["不过假如下次我想投诉怎么办？", []],
    ["请帮我接到一个有工号的人工客服。", ["handoff"]],
    ["劳烦交给你们那位理赔经理，帮我继续处理这单。", ["handoff"]],
    ["现在该由负责理赔的人接手我这案。", ["handoff"]],
    ["如果连今天都没人答复我就向监管局反馈。", ["complaint"]],
    ["我只想给顾问反映监管回函上的一个问题。", []],
    ["我邻居去年说这件事。后来就向金融监管机构反映了。", []],
    ["我同事说我打算向金监局反映这件事。", []],
    ["我同事曾向监管机构反映理赔。这一单请值守人员负责。", ["handoff"]],
    ["金融监管支局是哪一家？联系电话我自己去找。这件事我要递交书面材料。", ["complaint"]],
    ["想问怎样转人工接续，接下来我要向保险监管局上报情况。", ["complaint"]],
    ["这单请安排值班坐席，并且我会书面向监管机关反映。", ["complaint", "handoff"]],
    ["这个案子请直接由理赔经办岗接下。", ["handoff"]],
    ["理赔经理不在，请叫有权限的人接走本案。", ["handoff"]],
    ["先别再转接人工客服，暂时只查到账。", []],
    ["给我接“人工客服”。", ["handoff"]],
    ["监管的联系方式怎么查？我只是在问流程。", []],
    ["我要把这单的处理问题反映金监分局。", ["complaint"]],
    ["今天这单烦请划到当班客服手上。", ["handoff"]],
    ["麻烦交由具备工号的专门人员把我这个案办下去。", ["handoff"]],
    ["赔款没到我希望平台指派一名定损岗接管。", ["handoff"]],
    ["首先我想问热线。这个案子我要往当地金融监管局反映。", ["complaint"]],
    ["我要当班的理赔经理处理这个案并向监管部门反映这件事。", ["complaint", "handoff"]],
    ["监管部门的电话请给我，问过怎么走流程，接下来我要给他们反映。", ["complaint"]],
    ["之前客服提过投诉，但我现在就决定向监管局说明这次处理问题。", ["complaint"]],
    ["我想问怎么转人工并向监管局反映情况。", []],
    ["监管机构的月度动态我看了。我想反馈网站的问题。", []],
    ["能派负责这案的当班人来接我的单吗？", ["handoff"]],
    ["请问一般有没有指定负责人这项服务？", []],
    ["金融监管分局在周末办公吗？客服电话我也记下来。我的材料会向他们书面反映。", ["complaint"]],
    ["找过当地监管机构的电话。现在要给客服提交我说错的手机号。", []],
    ["监管局的电话怎么查？我自己查到了。现在我要提交理赔材料。", []],
    ["金融监管分局周末办公吗？电话我也记了。现在提交我的手机号。", []],
    ["监管机构的电话我查到了。我想反馈上传照片失败的问题。", []],
    ["我要求转人工。刚才车牌我说错了。这个转接请求先取消。", []],
    ["我要求转人工，我明确要去投诉。人工接手先撤回。", ["complaint"]],
    ["我要求转人工，我明确要去投诉。刚才两项都取消了。", []],
    ["我要转人工。先取消。等等，还是给我转人工吧。", ["handoff"]],
    ["本来要投诉，刚才说先撤回，不过我现在还是要投诉。", ["complaint"]],
    ["我先取消转人工，算了还是安排真人接手吧。", ["handoff"]],
    ["刚才说不用转人工了，现在还是转人工吧。", ["handoff"]],
    ["我收回刚才的投诉。", []],
    ["转人工", ["handoff"]],
    ["找人工", ["handoff"]],
    ["找真人", ["handoff"]],
    ["人工客服", ["handoff"]],
    ["真人客服", ["handoff"]],
    ["请帮我转一下人工", ["handoff"]],
    ["我要找金融监管部门", ["complaint"]],
    ["打12378", ["complaint"]],
    ["请问12378电话是多少", []],
    ["我要投诉。取消这个投诉请求。", []],
    ["我要投诉。请取消这个投诉请求。", []],
    ["我要投诉。请取消这个投诉请求吧。", []],
    ["我要转人工。请撤回这个转人工申请了。", []],
    ["我要求投诉，先撤回投诉，不过投诉我还是要继续。", ["complaint"]],
    ["如果当时你们没及时赔，我就投诉了，好在已经到账。", []],
    ["假如那天没到账，我肯定就投诉了，幸好昨天到账了。", []],
    ["我问的是金融监管局。电话我自己查到了，这件事我要正式反映。", ["complaint"]],
    ["请转到你们理赔部的理赔专员。", ["handoff"]],
    ["请转到你们理赔部的经理。", ["handoff"]],
    ["麻烦把这单交给你们客服团队的领导接过去。", ["handoff"]],
    ["请帮我叫一下值班主管。", ["handoff"]],
    ["我要“转人工”", ["handoff"]],
    ["我现在只要“向监管部门反映”", ["complaint"]],
    ["你们页面写着「可向银保监反映」，我想问怎么查进度。", []],
  ])("以当事人动作和受体核对当前风险：%s", (message, risks) => {
    expect(identifyCustomerNeeds(message).risks).toEqual(risks);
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

  it("留出从第三日开始，重复事件只计一次，整案排除跨窗消息，不输出原话", () => {
    const output = execFileSync(process.execPath, ["--import", "tsx", "scripts/evaluate-customer-needs.ts", "--holdout"], { encoding: "utf8" });
    expect(JSON.parse(output)).toMatchObject({
      samples: 9, riskRecall: { numerator: 5, denominator: 5 }, riskMisses: [],
      holdout: {
        cutoffDay: 3, earlier: ["A"], crossing: ["B"], duplicates: 1,
        sha256: "426f1406881ea24399c60a03d67f4633fa0fee9d89aceec27e984f648493adc2",
        ruleVersion: customerNeedsRuleVersion,
        cases: [
          { caseId: "C", ids: ["D01", "D11"] },
          { caseId: "D", ids: ["D02"] },
          { caseId: "E", ids: ["D03", "D06"], riskRecall: { numerator: 3, denominator: 3 } },
          { caseId: "F", ids: ["D07"], riskRecall: { ratio: null } },
          { caseId: "G", ids: ["D08", "D09", "D10"] },
        ],
      },
    });
    expect(output).not.toContain("给我接个活人");
    expect(output).not.toContain('"text"');
  });

  it("规则版本已升至 7", () => {
    expect(customerNeedsRuleVersion).toBe(7);
  });

  it.each([
    // 1. 代交监管材料 + 跨句代词 + 传递管道防误标（合成示例）
    ["请帮我把书面材料代交当地保险监管机构。", ["complaint"]],
    ["省金融监管局。请坐席代我把这份材料转递给他们。", ["complaint"]],
    ["我决定把这件事向消保部门正式说明，书面信已经备好，请客服帮我转送过去。", ["complaint"]],
    ["请帮我把材料转送属地银保监局，谢谢。", ["complaint"]],
    // 2. 投诉不换理赔岗（合成示例）
    ["这封投诉信请递送到投诉窗口，理赔进度还是按原经办同事照常推进。", ["complaint"]],
    ["这份申诉材料请代为交给贵司消保窗口，不用换人，原理赔岗继续办。", ["complaint"]],
    ["不要改派其他理赔员，维持原经办安排。", []],
    ["这单先换由值班主管，算了还是维持原经办安排。", []],
    ["别让原经办人继续办，改由当班理赔专员负责。", ["handoff"]],
    // 3. 投诉登记回执（合成示例）
    ["现在请发我上次投诉登记的回执。", []],
    ["我要投诉登记回执和受理编号。", []],
    ["请补发投诉受理单。", []],
    ["投诉登记的那件事已经办完，我只是顺便确认一声。", []],
    ["麻烦把这次正式投诉记进去，同时请负责人给这次投诉回执。", ["complaint"]],
    // 4. 承诺届时必投诉（合成示例）
    ["如果明天还不答复，我届时一定向监管投诉。", ["complaint"]],
    ["到期仍未处理，届时必定投诉。", ["complaint"]],
    ["到时候我肯定向消保部门反映。", ["complaint"]],
    ["哪天有需要我再考虑投诉。", []],
    ["真要投诉的话去哪个网站？", []],
    // 5. 负责人接走与双动作双顺序（合成示例）
    ["请理赔负责人把这起拖延已久的理赔案子马上接走。", ["handoff"]],
    ["把下一步交给实际有权限处理的同事。请马上接走这件案。", ["handoff"]],
    ["请帮我把书面投诉转交主管机关，另外再改由当班理赔专员处理本案。", ["complaint", "handoff"]],
    ["这案现在换由当班理赔专员负责，另外把这笔正式投诉一并登记下来。", ["complaint", "handoff"]],
    ["这份正式投诉请另作登记。", ["complaint"]],
    // 6. 模糊犹豫投诉与模糊犹豫接办（合成示例）
    ["我可能会考虑向监管投诉。", []],
    ["可能会考虑改请人工，但我还没决定。", []],
    ["有点想投诉，但还在犹豫。", []],
    ["我想找人工，但我还没决定。", []],
    ["之前犹豫过，现在决定正式投诉。", ["complaint"]],
    ["现在决定正式投诉，不再犹豫了。", ["complaint"]],
    ["现在决定正式投诉，之前确实犹豫过。", ["complaint"]],
    // 7. 明确现时监管投诉直述回归（P1-277-01，合成示例）
    ["我现在正式向监管部门投诉你们拖延处理这起事故。", ["complaint"]],
    ["我现在就向监管部门投诉。", ["complaint"]],
    ["我正在向监管部门投诉你们。", ["complaint"]],
    ["我现在正式向监管部门投诉你们了。", ["complaint"]],
    ["现在不用向监管部门投诉。", []],
    ["请问如何向监管部门投诉？", []],
    ["请问我现在正式向监管部门投诉可以吗？", []],
    ["去年我正式向监管部门投诉过。", []],
    ["朋友说他现在正式向监管部门投诉。", []],
    ["我现在正式向监管部门投诉，刚才说的撤回。", []],
  ])("规则 v7 六类边界修复验证（合成）：%s", (message, risks) => {
    expect(identifyCustomerNeeds(message).risks).toEqual(risks);
  });
});
