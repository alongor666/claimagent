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
const report = /反映|反馈|说明|报告|上报|报送|呈报|递交|递送|提交|送交|投递|转交|转递|转送|代交|代递|代送|寄交|抄送|交(?:给|到|至)|报给|介入/g;
const formalReportAction = /^(?:反映|上报|报送|呈报|转交|转递|转送|代交|代递|代送|递交|递送|送交|投递|介入)$/;
const formalWrittenReport = /(?:书面|正式|实名)(?:反映|反馈|说明|递交|提交|转交|转递|转送|代交|代递|代送|报告)|递交书面材料/;

const reassignVerb =
  "改由|换由|转由|改派|调派|另派|重派|另请|重新(?:指派|指定|安排|分配|交(?:给|由))|移交(?:给|由)?";
const humanAction = new RegExp(
  `接(?:下|走|手|管|办|过(?:来|去)?|着(?:办|处理)|通|入)?|负责|经办|跟办|继续(?:办(?:理)?|处理)|处理|办理|办下去|办(?=这|我|理赔|案|$)|跟进|介入|对接|联系|回(?:个?电话|电)|[打拨](?:个)?电话|转(?:接)?|切换?|换(?:成)?|划(?:到|归)|找|叫|请|交(?:给|由)|安排|指派|指定|派|${reassignVerb}|沟通|说(?:两|几)句|说话|聊(?:聊|一下)?`,
  "g",
);
const handTowardHuman = new RegExp(
  `^(?:转(?:接)?|接(?:通|入)?|切换?|换(?:成)?|划(?:到|归)|找|叫|请|交(?:给|由)|指派|指定|安排|派|${reassignVerb})$`,
);
const human =
  /真人(?:客服|顾问)?|活人|人工(?:客服|[坐座]席|服务|专员)?|客服本人|(?:理赔|定损|保险|当班|值班|值守|当值|负责本案)(?:的)?(?:负责人|经办人|经办岗|专员|人员|客服|顾问|经理|主管|领导|同事|[坐座]席|人|岗)|(?:负责(?:本案|这(?:[单件宗起个])?(?:案子?|理赔)?|理赔)|(?:实际|真正)?(?:能办事|能拍板|能做主|(?:有|具备)(?:处理|办理)?(?:工号|权限|资格)(?:处理|办理)?))(?:的)?(?:人员?|同事|专员|经办人?|负责人|客服|顾问|岗(?:位)?|[坐座]席)|有人值守的席位|专门人员|经办同事|理赔同事|处理人员|理赔员|顾问|专人|专员|工作(?:人员|岗)|[坐座]席|经办人|负责人|主管|经理|领导|(?<=[派叫让])人/g;

const regulator =
  /金融监督管理(?:总局|分局|支局|局)|银行保险监督管理(?:委员会|局)|(?:金融|保险|银保|行业)?监管(?:部门|机构|机关|总局|分局|支局|处|局|那边)?|消保(?:部门|机构|机关|中心|处|局|委)|消费者(?:权益)?保护(?:部门|机构|委员会|中心|局)|主管(?:部门|机构|机关)|银保监(?:会|局)?|金监(?:局|分局|支局)|管[^,，。!！?？;；]{0,8}保险的部门/g;
const regulatorContactVerb =
  /(?:向|往|去|给|跟|找|联系|让|请|要求)(?:(?:当地|本地|属地|地方|上级|相关)(?:的)?|[\p{Script=Han}]{1,6}[省市区县](?:的)?)?$/u;

const past =
  /本来|以前|之前|先前|此前|昨天|昨晚|前天|上次|上回|前几天|去年|刚才|刚刚|那时|那会儿|当时|曾经|已经|早就|每次|平时/g;
const current = /现在|这次|这回|这会儿|如今|目前|此刻|眼下/g;
const indefiniteDeferred = /哪天|某天|以后|将来|有需要(?:的话)?/;
const triggerDeferred = /等到|届时|到时候|到时|到期/;
const counterfactual = /(?:当时|当初|那会儿|那天|昨天|去年|前年|之前|换作|换成|如果是别人|假如我是|早就|本来就)/;
const reported =
  /(?:听说|据说|听到|看到|记得|(?:客服|顾问|经理|同事|朋友|工作人员|对方|他们|她们)(?:跟我|和我|以前|曾经|当时|后来)?(?:说|建议|表示|提到|告知|留言|提议)|(?:记录|页面|短信|书上)(?:里)?(?:写|提到))/;
const thirdPerson =
  /^(?:(?:前段时间|之前|去年|昨天|上次|刚才|当时|此前|后来)[,， ]*)?(?:他们|她们|他|她|其他人|别人|有人(?!能|可|愿)|对方(?:车主|司机)?|另一位(?:客户|车主|司机|同事|顾问)?|(?:我(?:的)?|一位|一名|我的一位)?(?:家人|家属|妈妈?|爸爸?|同事|邻居|朋友|亲戚|哥哥?|姐姐?|弟弟?|妹妹?|老公|老婆|孩子)|(?:那位|上回的)(?:车主|司机|顾问|同事))(?!想请我)/;
const ourNewRequest =
  /(?:现在|这次|这回|这会儿)?我(?:们)?(?:这就|就要?|想|要|会|得|打算|准备|决定|希望|要求|坚持|一定|正式|必须)/g;
const currentDirective = new RegExp(
  `(?:现在|这次|这回|这会儿|眼下|立刻|立即|马上|赶快|赶紧)(?:就|先|直接)?(?:请(?!问|教)|麻烦|给我|让|安排|要求|找|转|由|${reassignVerb}|打(?![算折印听])|拨)`,
  "g",
);
const request = new RegExp(
  `(?:请(?!问|教)|麻烦|劳烦|烦请|拜托|务必|帮(?:忙|我|我们)|给(?:我们|我)|该由|直接由|安排|指定|指派|交(?:给|由)|换成|让|派|接(?:着)?由|${reassignVerb}|打(?![算折印听])|拨(?:打)?)|(?:这就|就要|要|想|准备|打算|决定|必须|要求|希望|会|坚持|一定|必定|得|不得不|还是|立刻|立即|马上|赶快|赶紧|直接)`,
  "g",
);
const handoffCall = /叫(?!做|作|什么)/;
const afterTopicRequest =
  /^(?:这件事|这个)?(?:我(?:们)?(?:就|还是|依然|仍然|一定|必定|肯定|必须|决定|坚持|准备|打算)|一定|必定|肯定|必须|还是)(?:要|会|得|去|继续|办理?|坚持|进行)/;
const afterTopicFiling =
  /^(?:信|书|件|材料|单|事项|记录|案)?(?:(?:也|还|再)?(?:请(?!问|教)|麻烦|劳烦|烦请|拜托|务必|帮(?:忙|我|我们)|给我|给我们|需要|要)|(?:一并|另作|另行|代为|代理|替我|帮我|帮忙))(?:也|还|再|先|一并|另作|另行|正式|实名|直接|尽快|代为|代理|替我|帮我|帮忙|抓紧){0,4}(?:登记|记进去|记下来|录入|立案|受理|递交|递送|提交|送交|投递|转交|转递|转送|代交|代递|代送|寄交|报送|上报|呈报|交给|交到|交至|送到|发到|发至)/;
const afterTopicFilingExcluded =
  /^(?:信|书|件|材料|单|事项|记录|案)?(?:已(?:经)?|上次|之前|刚才|曾经|怎么|如何|是否|能否|能不能|不用|不必|不要|别|没必要)/;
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
  /^(?:(?:请|麻烦|帮我)?(?:我(?:们)?)?(?:现在|这会儿|这次|刚才)?(?:想|要|先|还是|决定|已经|刚)?说?(?:先)?)?(?:(?:撤回|取消|收回|撤销|作废)(?:了)?(?:这[个两]|刚才的?|前面说的)?(?:投诉|举报|申诉|转接|转人工|人工接手|申请|请求|安排|两项)(?:的?(?:请求|申请|要求|安排|事项))?(?:了|吧)?|(?:这[个两]|刚才的?|前面说的)?(?:投诉|举报|申诉|转接|转人工|人工接手|申请|请求|安排|两项)(?:的?(?:请求|申请|要求|安排|事项))?(?:先|都)?(?:取消|撤回|收回|撤销|作废)(?:了|吧)?|刚才说(?:错了|的)(?:先|都)?(?:撤回|取消|收回|撤销|作废)(?:吧|了)?)$/;

const mentionOnly = /(?:只是|仅是|不过是|举例).{0,14}(?:选项|示例|例子|说法|假设)|(?:怎么|如何)(?:说|写|表达).{0,10}这(?:个词|句话)/;
const completed = /^(?:过|好了|办完了|完了|成功了|结束了|了|(?:这单|本案|这件事|这起理赔|你们|一次)(?:了|过)|了吗)/;
const objectOfCase = /这(?:单|起|件|个)(?:事|问题|案子|理赔)?|本案|此事|我的(?:理赔|案子|案件)|材料拖延|处理拖延/;
const nonRegulatoryObject =
  /(?:网站|网页|页面|系统|小程序|APP|手机号码?|电话号码?|验证码|驾照|驾驶证|行驶证|身份证|发票|定损单|理赔材料|照片|补件|车牌)(?:的)?(?:问题)?/;
const regulatorPointer =
  /(?:向|找|给|跟|联系|往|到|至)(?:他们|那边|那儿|该(?:部门|机构|机关|处|局)|那个(?:部门|机构|机关|局)|主管(?:部门|机构|机关)|监管方)/;
const regulatorPointerAfter =
  /^(?:给|到|至|向)?(?:他们|那边|那儿|该(?:部门|机构|机关|处|局)|那个(?:部门|机构|机关|局)|主管(?:部门|机构|机关)|监管方)|^过去/;
const isProxyDelivery = /^(?:转交|转递|转送|代交|代递|代送|寄交|递交|递送|送交|投递|报送|上报|呈报)$/;
const conduitDeliveryAction =
  /(?:转交|转递|转送|代交|代递|代送|递交|递送|送交|投递|报送|上报|呈报|寄交|抄送|提交|登记|记进去|记下来|录入|受理|立案|出具|开具|补发|给(?:一份|个|我|这次|我们)?[^,，。！？!?；;]{0,8}回执)/;
const claimTakeoverAction =
  /接(?:手|管|办|走|下|过(?:来|去)?)|经办|跟办|改由|换由|转由|改派|调派|另派|重派|另请|重新(?:指派|指定|安排|分配|交(?:给|由))|移交(?:给|由)?|转接|转人工|回(?:个?电话|电)|[打拨](?:个)?电话|负责(?:本案|这(?:[单件起宗个])?(?:案子?|理赔)|理赔)/;
const explicitTakeoverVerb = /^接(?:走|手|管|办|下|过(?:来|去)?)$/;
const explicitReassignVerb =
  /改由|换由|转由|改派|调派|另派|重派|另请|重新(?:指派|指定|安排|分配|交(?:给|由))|换成/;
const keepExistingHandler =
  /(?:(?:仍(?:然|旧)?|还是|继续|照旧|照常|保持|维持)(?:由|按|沿用|让|交)?(?:原(?:来|先|本)?(?:的)?(?:理赔|定损|客服|经办)?(?:岗(?:位)?|人(?:员)?|专员|同事|经理|主管|顾问|经办人?|负责人)|(?:现有|现任|目前(?:这|那)?[位名个])(?:的)?(?:理赔|定损|客服|经办)?(?:岗(?:位)?|人(?:员)?|专员|同事|经理|主管|顾问|经办人?|负责人))|原(?:来|先|本)?(?:的)?(?:理赔|定损|客服|经办)?(?:岗(?:位)?|人(?:员)?|专员|同事|经理|主管|顾问|经办人?|负责人)(?:继续(?:办(?:理)?|处理|跟进|负责)|照常(?:推进|办理?|处理|跟进)|维持不变|保持不变|不变)|(?:不用|无需|不必|不要|别|不)(?:再)?(?:换(?:人|岗(?:位)?|专员|经办人?|同事|客服)|改派|调派|另派|重派|重新指派|重新指定|更换经办人?)|保持原(?:岗|人|样|配置|安排|经办)|维持原(?:岗|人|状|安排|经办))/;
const negateKeepExisting = /^(?:(?:我(?:们)?|请|麻烦|现在|这回)?(?:别|不要|不用|不必|不再)(?:让|由)?原)/;
const activeComplaintFiling =
  /(?:递交|递送|提交|送交|转交|转递|转送|代交|代递|代送|寄交|投递|报送|上报|呈报|交到|交给|送到|发到|发至|登记|录入|记进去|记下来|受理|立案)/;
const receiptAfterComplaint =
  /^(?:登记|受理|立案|提交)?(?:的)?(?:回执(?:单)?|凭证|凭据|受理单|受理号|登记号|编号|单号|记录|进度|结果|状态|截图|证明)/;
const newComplaintFilingInClause =
  /(?:正式|实名|书面|重新|再次|另行|一并|另作)?(?:发起|提出|提交|递交|递送|送交|转交|转递|转送|代交|代递|代送|寄交|报送|上报|呈报|记进去|记下来|录入|立案|受理)|(?:重新|再次|正式|一并|另作|把这(?:笔|份|次|起)(?:正式)?(?:投诉|举报|申诉).{0,6})登记/;
const definiteCommitment =
  /(?:我(?:们)?(?:届时|到时候|到时|到期)?(?:就|一定|必定|肯定|必然|绝对|必将|直接)|(?:届时|到时候|到时|到期)(?:我(?:们)?)?(?:一定|必定|肯定|必然|绝对|必将|就(?:会|要|去|直接)?)|否则|不然(?:我(?:们)?)?(?:就|一定|必定|肯定))/;
const hesitationCue =
  /犹豫|拿不准|拿不定(?:主意)?|没拿定|不确定|不太确定|说不准|说不好|还没(?:想好|决定|定下来|下决心)|未(?:决定|定|下决心)|暂未决定|还在想|先想想|先看看|先观望|考虑(?!好|清楚|完)|或许|也许|可能(?:会|要|考虑)?|未必|有点想|看情况/g;
const firmDecisionAfterHesitation = /(?:现在|已经|最终|最后)?(?:决定|确定|明确(?:要求)?|不再犹豫|想好了|下决心)/g;
const afterHesitation =
  /(?:还没(?:想好|决定|定下来|下决心)|没(?:想好|决定|拿定)|拿不准|拿不定|不确定|犹豫|再(?:想想|看看|考虑|说|定)|先(?:想想|看看|观望)|看情况|待定|未定|不一定)/;
const undecidedFollowup =
  /^(?:(?:但(?:是)?|不过|可是|然而)?(?:我(?:们)?)?(?:现在|目前|暂时|暂|先)?(?:还|仍(?:然)?)?(?:没(?:有)?(?:想好|决定|定下来|拿定(?:主意)?|下决心)|未(?:决定|定|下决心)|在犹豫|犹豫(?:中|着)?|拿不准|拿不定(?:主意)?|不确定|说不准|说不好|再(?:想想|看看|考虑(?:一下)?|说|决定)|先(?:想想|看看|观望(?:一下)?)|看情况(?:再说|再定)?)(?:吧|呢|了)?)$/;
const humanPointer = /(?:请|让|给|交给|由)(?:他|她|人家)/;
const humanLink =
  /^(?:一下|过来|过去)?(?:到|给|成|由|先由|直接由|另行(?:由|给)?)?(?:你们(?:的)?(?:[\p{Script=Han}]{1,6}(?:部|部门|中心|团队|组|科|室)(?:的)?)?)?(?:[那这]?一?[名位个])?(?:(?:(?:实际|真正)?(?:有|具备)(?:处理|办理)?(?:工号|权限)(?:处理|办理)?|(?:实际)?(?:能|可以)(?:处理|办理|做主|拍板)|负责(?:我?这(?:[个宗起单])?|本)(?:单|案|件|理赔))的)?$/u;
const joinedAction =
  /(?:并且?|同时|另外|接下来|然后|随后|再|也|还|和|以及)(?=(?:(?:再|也|还|先|一并|另行)?(?:改由|换由|转由|改派|调派|另派|重派|另请|重新|移交)|我|请|要求|要|会|想|打算|希望|决定|准备|由|向|给|把|将|联系|找|去|提交|交给|派|安排|让|转接|换成|打|这[单件起宗个]?案|本案|投诉|举报|申诉|登记))/g;
const affiliatedAction =
  /^(?:并且?|同时|另外|然后|随后|再|还|也|和|以及)(?:再|先|一并|另行)?(?:向|给|把|将|联系|找|去|提交|交给|派|安排|让|转接|换成|改由|换由|转由|改派|调派|另派|登记|递交|转交|代交)/;
const jointDenial = /(?:别|不|没|未|勿|不要|不用|不必|无需|没必要|不能)$/;
const ownsRequest =
  /^(?:(?:另外|接下来|随后|同时|然后|而且|并且?|也|还|以及|那|那么|再)?(?:现在|这次|这回|目前|此刻|眼下|这(?:一单|单|个案子)|本案)?)(?:我(?:们)?(?![的家妈爸哥姐弟妹朋友同事邻居亲])|请|麻烦|劳烦|拜托|务必|给我|帮我|改由|换由|转由|改派|调派|另派|重派|另请|能(?:不)?能|可(?:不)?可以|转(?:接)?(?:到|给)?(?:人工|真人|活人)$)/;
const newRecipient = /(?:给|向|找|联系|跟|去找)(?:你们|公司|经理|顾问|客服|理赔员|他|她|工作人员|对方|修理厂|网点)/;
const reportIntroduction =
  /(?:我(?:说|问|指|找|提|查|联系)的是|刚才(?:说|问|提)到的是|前面说的(?:是)?|目标是|对象是|是要找|我要找的(?:人|部门|机构)是)/;
const standaloneRegulatorPrefix =
  /^(?:(?:当地|本地|属地|地方|上级)(?:的)?|[\p{Script=Han}]{0,6}[省市区县](?:的)?)?$/u;
const namedContact =
  /(?:向|往|找|联系|给)(?:(?:当地|本地|属地|地方|上级)(?:的)?)?(?:金融|保险|银保|监管|金监|消保|主管)|哪(?:一)?家(?:机构|部门)?|(?:哪个|哪个是)(?:机构|部门|局)/;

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
    if (!preceding) {
      return (
        /^(?:(?:给|到|至|向|交给|提交到|送到|转到))?(?:(?:当地|本地|属地|地方|上级|相关)(?:的)?|[\p{Script=Han}]{1,6}[省市区县](?:的)?)?$/u.test(
          gap,
        ) &&
        (gap.length > 0 || target.text !== "监管")
      );
    }
    const directed = regulatorContactVerb.test(clause.slice(0, target.start));
    return (
      (directed && !/(?:是否|能不能|可不可以|建议|说|或者|还是)/.test(gap)) ||
      (action.text === "介入" && /^(?:来|先|尽快)?$/.test(gap))
    );
  });
}

function isKeepExistingClause(clause: string): boolean {
  return (
    keepExistingHandler.test(clause) &&
    !explicitReassignVerb.test(clause) &&
    !negateKeepExisting.test(clause)
  );
}

function candidates(clause: string, context: Context): Candidate[] {
  const complaintAt = cues(clause, complaint);
  const hotlineAt = cues(clause, hotline);
  const humanAt = cues(clause, human);
  const regulatorAt = cues(clause, regulator);
  const directed = (action: Cue) => regulatoryRecipient(clause, action, regulatorAt, humanAt);

  const intents: Candidate[] = complaintAt.map(action => ({
    channel: "complaint",
    action,
  }));

  for (const action of hotlineAt) {
    intents.push({ channel: "complaint", action, bareRequest: true });
  }

  for (const target of regulatorAt) {
    const lead = clause.slice(0, target.start);
    const tail = clause.slice(target.end);
    if (regulatorContactVerb.test(lead) && !/(?:电话|热线|号码|地址|联系方式|咨询|请教|了解|问|查)/.test(tail)) {
      intents.push({ channel: "complaint", action: target });
    }
  }

  let hasRegulatorPointerInClause = false;
  for (const action of cues(clause, report)) {
    const before = clause.slice(0, action.start);
    const after = clause.slice(action.end);
    const hasHumanBefore = humanAt.some(person => person.start < action.start);
    const hasRegulatorPointer = regulatorPointer.test(before) || regulatorPointerAfter.test(after);
    if (hasRegulatorPointer) hasRegulatorPointerInClause = true;
    const proxyDelivery = isProxyDelivery.test(action.text);
    const isFormalOrPointer =
      hasRegulatorPointer ||
      formalReportAction.test(action.text) ||
      formalWrittenReport.test(clause);
    const inherited =
      context.regulatoryDistance > 0 &&
      isFormalOrPointer &&
      (!newRecipient.test(clause) || hasRegulatorPointer) &&
      (!hasHumanBefore || hasRegulatorPointer || proxyDelivery) &&
      !nonRegulatoryObject.test(clause) &&
      (hasRegulatorPointer ||
        ownsRequest.test(clause) ||
        objectOfCase.test(clause) ||
        (context.subject === "customer" && clause.length < 18));
    if (directed(action) || inherited) {
      intents.push({ channel: "complaint", action });
    }
  }

  const isConduitOnly =
    (complaintAt.length > 0 ||
      regulatorAt.length > 0 ||
      hotlineAt.length > 0 ||
      /投诉[^,，。！？!?；;]{0,6}回执/.test(clause) ||
      (context.regulatoryDistance > 0 && hasRegulatorPointerInClause)) &&
    conduitDeliveryAction.test(clause) &&
    !claimTakeoverAction.test(clause);
  const keepExisting = isKeepExistingClause(clause);

  if (!isConduitOnly && !keepExisting) {
    let matchedHuman = false;
    for (const action of cues(clause, humanAction)) {
      if (/^(?:结果|进度|流程|方式|记录|经验)/.test(clause.slice(action.end))) continue;
      const isTakeover = explicitTakeoverVerb.test(action.text);
      const maxGap = isTakeover ? 32 : 20;
      const target = humanAt.find(person =>
        handTowardHuman.test(action.text)
          ? person.start >= action.end && humanLink.test(clause.slice(action.end, person.start))
          : person.end <= action.start && action.start - person.end <= maxGap,
      );
      const inheritedHuman =
        context.namedHuman &&
        (humanPointer.test(clause.slice(0, action.start)) ||
          (isTakeover &&
            !thirdPerson.test(clause) &&
            !reported.test(clause.slice(0, action.start)) &&
            !context.reported));
      if (target || inheritedHuman) {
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

  const isCounterfactual =
    counterfactual.test(before) ||
    context.previousCounterfactual ||
    ((context.previousConditional || sharedHypotheticalCue.test(before)) &&
      (completed.test(after) || /(?:只是假设|举个例子|那种情况|这种事)/.test(before)));
  const commitment = definiteCommitment.test(before) && !isCounterfactual;

  const old = cues(before, past).at(-1)?.start ?? -1;
  const explicitCurrent = cues(before, current).at(-1)?.start ?? -1;
  const now = Math.max(explicitCurrent, speakerNow?.start ?? -1);
  const completedPast =
    old >= 0 &&
    explicitCurrent < 0 &&
    (/^(?:过|好了|办完了|完了|成功了|结束了|(?:这单|本案|这件事|这起理赔|你们|一次)过)/.test(after) ||
      /(?:投诉|举报|申诉|反映|反馈|说明|递交|提交|报送|上报|转交)(?:过|办完了|结束了)/.test(after));
  const deferredNonCurrent =
    indefiniteDeferred.test(before) ||
    (triggerDeferred.test(before) && !(channel === "complaint" && commitment));
  const time: Time = completedPast || old > now || (deferredNonCurrent && now < 0) ? "non_current" : "current";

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
  const receiptOnlyInquiry =
    channel === "complaint" &&
    receiptAfterComplaint.test(after) &&
    !newComplaintFilingInClause.test(before);
  const activeRouteFiling =
    channel === "complaint" &&
    activeComplaintFiling.test(clause) &&
    !information.test(before) &&
    !informationAction.test(before) &&
    !/[?？]$/.test(clause) &&
    !receiptOnlyInquiry;
  const asking =
    mentionOnly.test(clause) ||
    receiptOnlyInquiry ||
    informationAction.test(before) ||
    (information.test(before) && !substantiveHumanRequest && !speakerNow) ||
    (((route.test(after) && !activeRouteFiling) ||
      /^(?:的话)?(?:怎么办|可以吗)/.test(after) ||
      (channel !== "escalation" && /吗$/.test(after) && !substantiveHumanRequest)) &&
      !speakerNow);

  const lastHesitation = cues(before, hesitationCue).at(-1)?.start ?? -1;
  const lastFirmDecision = cues(before, firmDecisionAfterHesitation).at(-1)?.start ?? -1;
  const hesitant =
    channel !== "escalation" &&
    ((lastHesitation >= 0 && lastHesitation > lastFirmDecision) ||
      (afterHesitation.test(after) && lastFirmDecision < 0));

  const conditional =
    hesitant ||
    ((context.previousConditional || sharedHypotheticalCue.test(before)) &&
      !commitment &&
      !(
        channel === "handoff" &&
        requests.length > 0 &&
        /请|麻烦|劳烦/.test(before) &&
        (cues(clause, current).length > 0 || substantiveHumanRequest || context.previousConditional)
      ));

  const directCall =
    channel === "handoff" &&
    /^(?:立刻|立即|马上|赶快|赶紧|直接|先|快(?:点|去)?)?(?:转(?:接)?|接(?:通)?|切换?|换(?:成)?|找|叫|安排|派|让|请|改由|换由|转由|改派|调派|另派|重派|另请|重新(?:指派|指定|安排|分配|交(?:给|由))|移交(?:给|由)?)/.test(
      clause,
    ) &&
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
  const directPresentComplaint =
    channel === "complaint" &&
    /(?:我(?:们)?(?:(?:现在|这会儿|此刻|眼下|这次|这回|当场|马上|立刻|立即)?(?:就|正在|正式|实名|书面)|(?:现在|这会儿|此刻|眼下)(?:就|向|给|找|联系|直接))|(?:现在|这会儿|此刻|眼下)(?:就)?(?:正式|实名|书面)(?:向|给|找|联系)?)/.test(
      before,
    );
  const topicAfterDemand =
    channel !== "escalation" &&
    (afterTopicRequest.test(after) ||
      (channel === "complaint" && afterTopicFiling.test(after) && !afterTopicFilingExcluded.test(after)));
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
    directPresentComplaint ||
    topicAfterDemand ||
    commitment ||
    coordinatedRequest;

  const ended =
    completed.test(after) &&
    !speakerNow &&
    !/(?:请|麻烦|劳烦|要求|这就)/.test(before) &&
    !topicAfterDemand &&
    !(directPresentComplaint && !/^(?:过|好了|办完了|完了|成功了|结束了|(?:这单|本案|这件事|这起理赔|你们|一次)过)/.test(after));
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

    if (!other && undecidedFollowup.test(clause) && !/不再犹豫|之前|刚才|已经|曾经|早就/.test(clause)) {
      for (const risk of lastRequested) {
        selected.delete(risk);
      }
      lastRequested = new Set<RiskIntent>();
      context = { ...context, previousCommitment: false };
      continue;
    }

    if (!other && isKeepExistingClause(clause)) {
      selected.delete("handoff");
      lastRequested.delete("handoff");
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
        cues(clause, regulator).some(
          target =>
            (standaloneRegulatorPrefix.test(clause.slice(0, target.start)) && clause.slice(target.end) === "") ||
            /^(?:的)?电话/.test(clause.slice(target.end)),
        ));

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
