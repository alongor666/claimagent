import { doubleNegationCue, normalizeIntentText, sharedHypotheticalCue } from "./text-intent-utils";

export type RiskIntent = "complaint" | "handoff";

type Channel = RiskIntent | "escalation";
type Subject = "customer" | "other";
type Time = "current" | "non_current";
type Attitude = "request" | "denial" | "inquiry" | "hypothetical" | "statement";

interface Cue {
  start: number;
  end: number;
  text: string;
}

interface Candidate {
  channel: Channel;
  action: Cue;
  bareRequest?: boolean;
}

interface Context {
  subject: Subject;
  reported: boolean;
  regulatoryDistance: number;
  namedHuman: boolean;
  previousConditional: boolean;
  previousCounterfactual: boolean;
  previousCommitment: boolean;
}

const complaint = /投诉|举报|申诉/g;
const hotline = /(?<!\d)(?:12378|12315)(?!\d)|消协/g;
const escalationCue = /起诉|法院|气死了|骗人|报警纠纷|媒体曝光|(?<!没|没有|不|不算|算不上|谈不上|并非)太慢了/g;
const report = /反映|反馈|说明|报告|上报|报送|呈报|递交|递送|提交|送交|投递|报给|介入/g;
const formalReportAction = /^(?:反映|上报|报送|呈报|介入)$/;
const formalWrittenReport = /(?:书面|正式|实名)(?:反映|反馈|说明|递交|提交|报告)|递交书面材料/;

const humanAction =
  /接(?:下|走|手|管|办|过(?:来|去)?|着(?:办|处理)|通|入)?|负责|经办|跟办|继续(?:办(?:理)?|处理)|处理|办理|办下去|办(?=这|我|理赔|案|$)|跟进|介入|对接|联系|回(?:个?电话|电)|[打拨](?:个)?电话|转(?:接)?|切换?|换(?:成)?|划(?:到|归)|找|叫|请|交(?:给|由)|安排|指派|指定|派|沟通|说(?:两|几)句|说话|聊(?:聊|一下)?/g;
const handTowardHuman = /^(?:转(?:接)?|接(?:通|入)?|切换?|换(?:成)?|划(?:到|归)|找|叫|请|交(?:给|由)|指派|指定|安排|派)$/;
const human =
  /真人(?:客服|顾问)?|活人|人工(?:客服|[坐座]席|服务|专员)?|客服本人|(?:理赔|定损|保险|当班|值班|值守|当值|负责本案)(?:的)?(?:负责人|经办人|经办岗|专员|人员|客服|顾问|经理|主管|领导|同事|[坐座]席|人|岗)|(?:负责理赔|(?:真正)?能办事|能拍板|能做主|有工号|有权限)的人(?:员)?|有人值守的席位|专门人员|理赔员|顾问|专人|专员|工作(?:人员|岗)|[坐座]席|经办人|负责人|主管|经理|领导|(?<=[派叫让])人/g;

const regulator =
  /金融监督管理(?:总局|分局|支局|局)|银行保险监督管理(?:委员会|局)|(?:金融|保险|银保)?监管(?:部门|机构|机关|总局|分局|支局|处|局|那边)?|银保监(?:会|局)?|金监(?:局|分局|支局)|管[^,，。!！?？;；]{0,8}保险的部门/g;
const regulatorContactVerb =
  /(?:向|往|去|给|跟|找|联系|让|请|要求)(?:(?:当地|本地|属地)(?:的)?|[\p{Script=Han}]{1,6}[省市区](?:的)?)?$/u;

const past =
  /本来|以前|之前|先前|此前|昨天|昨晚|前天|上次|上回|前几天|去年|刚才|刚刚|那时|那会儿|当时|曾经|已经|早就|每次|平时/g;
const current = /现在|这次|这回|这会儿|如今|目前|此刻|眼下/g;
const deferred = /哪天|某天|以后|将来|等到|届时|到时候|到时|有需要(?:的话)?/;
const counterfactual = /(?:当时|当初|那会儿|那天|昨天|去年|前年|之前|换作|换成|如果是别人|假如我是|早就|本来就)/;
const reported =
  /(?:听说|据说|听到|看到|记得|(?:客服|顾问|经理|同事|朋友|工作人员|对方|他们|她们)(?:跟我|和我|以前|曾经|当时|后来)?(?:说|建议|表示|提到|告知|留言|提议)|(?:记录|页面|短信|书上)(?:里)?(?:写|提到))/;
const thirdPerson =
  /^(?:(?:前段时间|之前|去年|昨天|上次|刚才|当时|此前|后来)[,， ]*)?(?:他们|她们|他|她|其他人|别人|有人(?!能|可|愿)|对方(?:车主|司机)?|另一位(?:客户|车主|司机|同事|顾问)?|(?:我(?:的)?|一位|一名|我的一位)?(?:家人|家属|妈妈?|爸爸?|同事|邻居|朋友|亲戚|哥哥?|姐姐?|弟弟?|妹妹?|老公|老婆|孩子)|(?:那位|上回的)(?:车主|司机|顾问|同事))(?!想请我)/;
const ourNewRequest =
  /(?:现在|这次|这回|这会儿)?我(?:们)?(?:这就|就要?|想|要|会|得|打算|准备|决定|希望|要求|坚持|一定|正式|必须)/g;
const currentDirective =
  /(?:现在|这次|这回|这会儿|眼下|立刻|立即|马上|赶快|赶紧)(?:就|先|直接)?(?:请(?!问|教)|麻烦|给我|让|安排|要求|找|转|由|打(?![算折印听])|拨)/g;
const request =
  /(?:请(?!问|教)|麻烦|劳烦|烦请|拜托|务必|帮(?:忙|我|我们)|给(?:我们|我)|该由|直接由|安排|指定|指派|交(?:给|由)|换成|让|派|接(?:着)?由|打(?![算折印听])|拨(?:打)?)|(?:这就|就要|要|想|准备|打算|决定|必须|要求|希望|会|坚持|一定|得|不得不|还是|立刻|立即|马上|赶快|赶紧|直接)/g;
const handoffCall = /叫(?!做|作|什么)/;
const afterTopicRequest =
  /^(?:这件事|这个)?(?:我(?:们)?(?:就|还是|依然|仍然|一定|肯定|必须|决定|坚持|准备|打算)|一定|肯定|必须|还是)(?:要|会|得|去|继续|办理?|坚持|进行)/;
const afterDenial =
  /^(?:这件事|这个)?(?:我(?:们)?)?(?:不用|不必|不需要|不要|别|不会|不想|不打算|没打算|没必要|不要求|不考虑)/;

const humanQuestion = /能(?:不)?能|可(?:不)?可以|能否|方便|有谁|有没有人|找谁帮/;
const information =
  /请问|请教|咨询|想问|想知道|想了解|问的是|怎么|如何|怎样|哪里|在哪|哪个|哪条|哪种|什么(?:意思|时间|渠道|电话)|要点|要不要|有没有|是否|可以吗|能否|能不能|可不可以|能去|能找|有什么用|干嘛/;
const informationAction = /想(?:问|知道|了解)|要怎么|怎么|如何|怎样|哪个|哪种|问的是/;
const route =
  /热线|电话(?:号码|是多少)|号码|地址|联系方式|按钮|页面|菜单|入口|渠道|路径|途径|方式|流程|步骤|工作时间|上班|办公|窗口|网站|邮箱|回执|记录|编号|这个词|手册/;
const denial =
  /(?:否认|不算|算不上|谈不上|不是|并非|没(?:有)?|未|无需|不用|不必|不想|不打算|不考虑|不希望|没必要|不需要|拒绝|不要|别|不再|不愿|不要求|不接受|不(?:会|去|让|投诉|举报|申诉|转人工))/g;
const negatedQuote = /(?:没说|并不是说|不是说|并非说)$/;
const quoteAttribution = /(?:说|写着?|提到|显示|提示|写的是|写了|标着|标注|回复说?)$/;

const revocation =
  /^(?:(?:请|麻烦|帮我)?(?:我(?:们)?)?(?:这会儿|现在|这次|如今|刚才)?(?:又|还是|先)?)?(?:不用了|不必了|算了|(?:取消|撤回|收回|撤销|作废)(?:吧|了)?|取消(?:这个|刚才的?)?(?:请求|安排|投诉|转人工)(?:了|吧)?|我?收回(?:这个|刚才的?)?(?:要求|请求|话|投诉|举报|申诉|转人工)(?:了|吧)?|仅是(?:个)?(?:例子|选项|假设))$/;
const withdraw =
  /^(?:(?:请|麻烦|帮我)?(?:我(?:们)?)?(?:现在|这会儿|这次|刚才)?(?:想|要|先|还是|决定|已经|刚)?说?(?:先)?)?(?:(?:撤回|取消|收回|撤销|作废)(?:了)?(?:这[个两]|刚才的?|前面说的)?(?:投诉|举报|申诉|转接|转人工|人工接手|申请|请求|安排|两项)(?:的?(?:请求|申请|要求|安排|事项))?(?:了|吧)?|(?:这[个两]|刚才的?|前面说的)?(?:投诉|举报|申诉|转接|转人工|人工接手|申请|请求|安排|两项)(?:的?(?:请求|申请|要求|安排|事项))?(?:先|都)?(?:取消|撤回|收回|撤销|作废)(?:了|吧)?|刚才说错了先(?:撤回|取消)(?:吧)?)$/;

const mentionOnly = /(?:只是|仅是|不过是|举例).{0,14}(?:选项|示例|例子|说法|假设)|(?:怎么|如何)(?:说|写|表达).{0,10}这(?:个词|句话)/;
const completed = /^(?:过|好了|办完了|完了|成功了|结束了|了|(?:这单|本案|这件事|这起理赔|你们|一次)(?:了|过)|了吗)/;
const objectOfCase = /这(?:单|起|件|个)(?:事|问题|案子|理赔)?|本案|此事|我的(?:理赔|案子|案件)|材料拖延|处理拖延/;
const nonRegulatoryObject =
  /(?:网站|网页|页面|系统|小程序|APP|手机号码?|电话号码?|验证码|驾照|驾驶证|行驶证|身份证|发票|定损单|理赔材料|照片|补件|车牌)(?:的)?(?:问题)?/;
const regulatorPointer = /(?:向|找|给|跟|联系|往)(?:他们|那边|该部门|那个部门|该处)/;
const humanPointer = /(?:请|让|给|交给|由)(?:他|她|人家)/;
const humanLink =
  /^(?:一下|过来|过去)?(?:到|给|成)?(?:你们(?:的)?(?:[\p{Script=Han}]{1,6}(?:部|部门|中心|团队|组|科|室)(?:的)?)?)?(?:[那这]?一?[名位个])?(?:(?:有|具备)(?:工号|权限)的|负责(?:我?这(?:[个宗起])?|本)(?:单|案|件|理赔)的)?$/u;
const joinedAction =
  /(?:并且?|同时|另外|接下来|然后|随后|再|也|还|和|以及)(?=(?:我|请|要求|要|会|想|打算|希望|决定|准备|由|向|给|把|将|联系|找|去|提交|交给|派|安排|让|转接|换成|打))/g;
const affiliatedAction = /^(?:并且?|同时|然后|随后|再|还|也|和|以及)(?:向|给|把|将|联系|找|去|提交|交给|派|安排|让|转接|换成)/;
const jointDenial = /(?:别|不|没|未|勿|不要|不用|不必|无需|没必要|不能)$/;
const ownsRequest =
  /^(?:(?:另外|接下来|随后|同时|然后|而且|并且?|也|还|以及|那|那么|再)?(?:现在|这次|这回|目前|此刻|眼下|这(?:一单|单|个案子)|本案)?)(?:我(?:们)?(?![的家妈爸哥姐弟妹朋友同事邻居亲])|请|麻烦|劳烦|拜托|务必|给我|帮我|能(?:不)?能|可(?:不)?可以|转(?:接)?(?:到|给)?(?:人工|真人|活人)$)/;
const newRecipient = /(?:给|向|找|联系|跟|去找)(?:你们|公司|经理|顾问|客服|理赔员|他|她|工作人员|对方|修理厂|网点)/;
const reportIntroduction =
  /(?:我(?:说|问|指|找|提|查|联系)的是|刚才(?:说|问|提)到的是|前面说的(?:是)?|目标是|对象是|是要找|我要找的(?:人|部门|机构)是)/;
const namedContact =
  /(?:向|往|找|联系|给)(?:(?:当地|本地|属地)(?:的)?)?(?:金融|保险|银保|监管|金监)|哪(?:一)?家(?:机构|部门)?|(?:哪个|哪个是)(?:机构|部门|局)/;

function cues(text: string, pattern: RegExp): Cue[] {
  return [...text.matchAll(pattern)].map(match => ({
    start: match.index,
    end: match.index + match[0].length,
    text: match[0],
  }));
}

function regulatoryRecipient(clause: string, action: Cue, targets: Cue[], staff: Cue[]) {
  return targets.some(target => {
    const preceding = target.end <= action.start;
    const start = preceding ? target.end : action.end;
    const end = preceding ? action.start : target.start;
    if (start > end || staff.some(person => person.start >= start && person.end <= end)) return false;
    const gap = clause.slice(start, end);
    if (!preceding) return /^(?:给|到|至|向|交给|提交到)/.test(gap) || (gap.length === 0 && target.text !== "监管");
    const directed = regulatorContactVerb.test(clause.slice(0, target.start));
    return (
      (directed && !/(?:是否|能不能|可不可以|建议|说|或者|还是)/.test(gap)) ||
      (action.text === "介入" && /^(?:来|先|尽快)?$/.test(gap))
    );
  });
}

function candidates(clause: string, context: Context): Candidate[] {
  const humanAt = cues(clause, human);
  const regulatorAt = cues(clause, regulator);
  const directed = (action: Cue) => regulatoryRecipient(clause, action, regulatorAt, humanAt);

  const intents: Candidate[] = cues(clause, complaint).map(action => ({
    channel: "complaint",
    action,
  }));

  for (const action of cues(clause, hotline)) {
    intents.push({ channel: "complaint", action, bareRequest: true });
  }

  for (const target of regulatorAt) {
    const lead = clause.slice(0, target.start);
    const tail = clause.slice(target.end);
    if (regulatorContactVerb.test(lead) && !/(?:电话|热线|号码|地址|联系方式|咨询|请教|了解|问|查)/.test(tail)) {
      intents.push({ channel: "complaint", action: target });
    }
  }

  for (const action of cues(clause, report)) {
    const before = clause.slice(0, action.start);
    const hasHumanBefore = humanAt.some(person => person.start < action.start);
    const isFormalOrPointer =
      regulatorPointer.test(before) ||
      formalReportAction.test(action.text) ||
      formalWrittenReport.test(clause);
    const inherited =
      context.regulatoryDistance > 0 &&
      isFormalOrPointer &&
      (!newRecipient.test(clause) || regulatorPointer.test(before)) &&
      !hasHumanBefore &&
      !nonRegulatoryObject.test(clause) &&
      (regulatorPointer.test(before) ||
        ownsRequest.test(clause) ||
        objectOfCase.test(clause) ||
        (context.subject === "customer" && clause.length < 18));
    if (directed(action) || inherited) {
      intents.push({ channel: "complaint", action });
    }
  }

  let matchedHuman = false;
  for (const action of cues(clause, humanAction)) {
    if (/^(?:结果|进度|流程|方式|记录|经验)/.test(clause.slice(action.end))) continue;
    const target = humanAt.find(person =>
      handTowardHuman.test(action.text)
        ? person.start >= action.end && humanLink.test(clause.slice(action.end, person.start))
        : person.end <= action.start && action.start - person.end <= 20,
    );
    if (target || (context.namedHuman && humanPointer.test(clause.slice(0, action.start)))) {
      intents.push({ channel: "handoff", action });
      matchedHuman = true;
    }
  }

  if (!matchedHuman) {
    for (const target of humanAt) {
      if (/^(?:真人(?:客服|顾问)?|活人|人工(?:客服|[坐座]席|服务|专员)?|经理|主管|领导)$/.test(target.text)) {
        intents.push({ channel: "handoff", action: target, bareRequest: true });
      }
    }
  }

  for (const action of cues(clause, escalationCue)) {
    intents.push({ channel: "escalation", action, bareRequest: true });
  }

  return intents.sort((a, b) => a.action.start - b.action.start);
}

function interpret(
  clause: string,
  entry: Candidate,
  context: Context,
): { channel: Channel; subject: Subject; time: Time; attitude: Attitude } {
  const { action, channel, bareRequest } = entry;
  const before = clause.slice(0, action.start);
  const after = clause.slice(action.end);
  const direct = cues(before + action.text, currentDirective).at(-1);
  const newRequest = cues(before, ourNewRequest).at(-1);
  const speakerNow = direct ?? newRequest;

  const inheritedSpeaker = context.subject === "other" && !ownsRequest.test(clause) && !direct;
  const quotedSpeaker = (reported.test(before) || context.reported) && !direct && !ownsRequest.test(clause);
  const subject: Subject = inheritedSpeaker || quotedSpeaker || (thirdPerson.test(clause) && !direct) ? "other" : "customer";

  const old = cues(before, past).at(-1)?.start ?? -1;
  const now = Math.max(cues(before, current).at(-1)?.start ?? -1, speakerNow?.start ?? -1);
  const time: Time = old > now || (deferred.test(before) && now < 0) ? "non_current" : "current";

  const requests = cues(before, request);
  const denialCue = cues(before + action.text, denial).at(-1);
  const negatedNewRequest = newRequest !== undefined && negatedQuote.test(before.slice(0, newRequest.start));
  const hasDenial = Boolean(
    (denialCue &&
      !doubleNegationCue.test(before.slice(0, denialCue.start)) &&
      (negatedNewRequest || denialCue.start >= (newRequest?.start ?? 0))) ||
      afterDenial.test(after),
  );

  const politeDirective = /^(?:现在|这单|这会儿)?(?:能|可以)(?:先|帮我|给我|马上)*$/.test(before.trim()) && /吗$/.test(after);
  const substantiveHumanRequest =
    channel === "handoff" && !route.test(after) && (humanQuestion.test(before) || politeDirective);
  const asking =
    mentionOnly.test(clause) ||
    informationAction.test(before) ||
    (information.test(before) && !substantiveHumanRequest && !speakerNow) ||
    ((route.test(after) ||
      /^(?:的话)?(?:怎么办|可以吗)/.test(after) ||
      (channel !== "escalation" && /吗$/.test(after) && !substantiveHumanRequest)) &&
      !speakerNow);

  const isCounterfactual =
    counterfactual.test(before) ||
    context.previousCounterfactual ||
    ((context.previousConditional || sharedHypotheticalCue.test(before)) &&
      (completed.test(after) || /(?:只是假设|举个例子|那种情况|这种事)/.test(before)));
  const commitment = /(?:我(?:们)?(?:就|一定|肯定)|否则)/.test(before) && !isCounterfactual;
  const conditional =
    (context.previousConditional || sharedHypotheticalCue.test(before)) &&
    !commitment &&
    !(
      channel === "handoff" &&
      requests.length > 0 &&
      /请|麻烦|劳烦/.test(before) &&
      (cues(clause, current).length > 0 || substantiveHumanRequest || context.previousConditional)
    );

  const directCall =
    channel === "handoff" &&
    /^(?:立刻|立即|马上|赶快|赶紧|直接|先|快(?:点|去)?)?(?:转(?:接)?|接(?:通)?|切换?|换(?:成)?|找|叫|安排|派|让|请)/.test(clause) &&
    handTowardHuman.test(action.text);
  const handoffCallRequest = channel === "handoff" && handoffCall.test(before);
  const reAffirmed =
    /(?:^|现在|这会儿|我|们|最终|最后)(?:还是|依然|仍然)(?:决定)?$/.test(before.trim()) ||
    /^(?:还是|依然|仍然|决定还是|还是决定)/.test(before.trim());
  const bareHumanDemand =
    channel === "handoff" &&
    Boolean(bareRequest) &&
    (/^(?:(?:我(?:们)?(?:就|还是)?(?:要|需要|想要))|(?:不要机器人[,，]?)?要|请|麻烦)?(?:[一]?[位名个])?$/.test(before.trim()) ||
      /^(?:真人客服|人工客服)$/.test(clause));
  const bareComplaintDemand =
    channel === "complaint" &&
    (/^(?:投诉|举报|申诉|打?12378|打?12315|找消协)$/.test(clause) ||
      (Boolean(bareRequest) && (/(?:打|拨打?|找|向|给|联系)$/.test(before) || before.trim() === "")));
  const topicAfterDemand = channel !== "escalation" && afterTopicRequest.test(after);
  const coordinatedRequest = context.previousCommitment && affiliatedAction.test(clause);

  const voicedRequest =
    channel === "escalation" ||
    requests.length > 0 ||
    Boolean(direct) ||
    substantiveHumanRequest ||
    directCall ||
    handoffCallRequest ||
    reAffirmed ||
    bareHumanDemand ||
    bareComplaintDemand ||
    topicAfterDemand ||
    commitment ||
    coordinatedRequest;

  const ended = completed.test(after) && !speakerNow && !/(?:请|麻烦|劳烦|要求|这就)/.test(before) && !topicAfterDemand;
  const attitude: Attitude =
    subject === "other"
      ? "statement"
      : hasDenial
        ? "denial"
        : asking
          ? "inquiry"
          : conditional
            ? "hypothetical"
            : !voicedRequest || ended
              ? "statement"
              : "request";

  return { channel, subject, time, attitude };
}

function unwrapQuotes(text: string): string {
  return text.replace(
    /“([^”]*)”|‘([^’]*)’|「([^」]*)」|『([^』]*)』|"([^"]*)"/g,
    (match, ...parts: Array<string | number | undefined>) => {
      const offset = parts[5] as number;
      const whole = parts[6] as string;
      const inner = parts.slice(0, 5).find((value): value is string => typeof value === "string");
      if (!inner) return " ";
      const lead = whole.slice(0, offset).trimEnd();
      if (quoteAttribution.test(lead)) return " ";
      return inner;
    },
  );
}

export function analyzeCustomerRiskSignals(rawText: string): { risks: Set<RiskIntent>; escalation: boolean } {
  const selected = new Set<RiskIntent>();
  let escalation = false;
  const text = normalizeIntentText(rawText);
  const clauses = unwrapQuotes(text)
    .replace(/(?<=算了)[,，\s]*(?=还是)/g, "\n")
    .replace(joinedAction, (boundary, at, input) => (jointDenial.test(input.slice(0, at)) ? boundary : `\n${boundary}`))
    .split(/[,，。！？!?;；\n]+|但(?:是)?|不过|然而|可是|又(?=请|要求)/)
    .map(clause => clause.trim())
    .filter(Boolean);

  let context: Context = {
    subject: "customer",
    reported: false,
    regulatoryDistance: 0,
    namedHuman: false,
    previousConditional: false,
    previousCounterfactual: false,
    previousCommitment: false,
  };
  let lastRequested = new Set<RiskIntent>();

  for (const clause of clauses) {
    const requested = new Set<RiskIntent>();
    const reporter = reported.test(clause);
    const other = thirdPerson.test(clause) || (reporter && !ownsRequest.test(clause));
    const own = ownsRequest.test(clause) && !other;
    if (own) context = { ...context, subject: "customer", reported: false };

    if (!other && (revocation.test(clause) || withdraw.test(clause))) {
      const targeted = /投诉|举报|申诉/.test(clause)
        ? (["complaint"] as const)
        : /转接|转人工|人工接手/.test(clause)
          ? (["handoff"] as const)
          : /两项/.test(clause)
            ? selected
            : lastRequested;
      for (const risk of targeted) {
        selected.delete(risk);
        lastRequested.delete(risk);
      }
      if (!/投诉|举报|申诉|转接|转人工|人工接手/.test(clause)) escalation = false;
      context = { ...context, previousCommitment: false };
      continue;
    }

    for (const entry of candidates(clause, context)) {
      const intent = interpret(clause, entry, context);
      if (intent.channel === "escalation") {
        if (intent.subject === "customer" && intent.time === "current" && intent.attitude === "request") {
          escalation = true;
        } else if (intent.attitude === "denial" && intent.time === "current") {
          escalation = false;
        }
        continue;
      }
      if (intent.subject === "customer" && intent.time === "current" && intent.attitude === "request") {
        selected.add(intent.channel);
        requested.add(intent.channel);
      } else if (intent.attitude === "denial" && intent.time === "current") {
        selected.delete(intent.channel);
      }
    }

    const namedRegulator =
      !other &&
      cues(clause, regulator).length > 0 &&
      (namedContact.test(clause) ||
        route.test(clause) ||
        reportIntroduction.test(clause) ||
        cues(clause, regulator).some(target => target.text === clause || /^(?:的)?电话/.test(clause.slice(target.end))));

    context = {
      subject: other ? "other" : own ? "customer" : context.subject,
      reported: other ? reporter : !own && context.reported,
      regulatoryDistance:
        other || (newRecipient.test(clause) && !route.test(clause))
          ? 0
          : namedRegulator
            ? 3
            : Math.max(0, context.regulatoryDistance - 1),
      namedHuman: !other && cues(clause, human).length > 0,
      previousConditional: /^(?:万一|假设|假如|如果|要是|倘若)/.test(clause),
      previousCounterfactual: counterfactual.test(clause) && !/现在/.test(clause),
      previousCommitment: !other && requested.size > 0,
    };

    if (requested.size > 0) {
      if (affiliatedAction.test(clause)) {
        for (const risk of requested) lastRequested.add(risk);
      } else {
        lastRequested = requested;
      }
    }
  }

  return { risks: selected, escalation };
}

/** 识别客户当前有效、且由本人发起的投诉与人工接手诉求。 */
export function currentCustomerRisks(text: string): Set<RiskIntent> {
  return analyzeCustomerRiskSignals(text).risks;
}

/** 识别实时对客场景下需强制人工接管的非标签类升级信号（如起诉、媒体曝光、情绪激化）。 */
export function hasTakeoverEscalation(text: string): boolean {
  return analyzeCustomerRiskSignals(text).escalation;
}
