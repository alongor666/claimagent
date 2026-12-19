import {
  doubleNegationCue,
  normalizeIntentText,
  sharedHypotheticalCue,
  splitWithDelimiters,
} from "./text-intent-utils";

export type CustomerInjury = "none" | "possible" | "affirmed";

const personMention =
  /另一(?:个|名|位)?(?:人|司机|乘客|乘员|骑手|路人)|(?:后排|前排|后座|副驾|同车|车里|车上|车外)(?:的)?(?:乘客|乘员|行人|小孩|儿童|老人|人)?|(?:电动车|自行车|三轮车|摩托车)(?:的)?[那这]?位|对方(?:司机|乘客|乘员|车主|骑手)?|副驾驶|驾驶员|司机|乘客|乘员|行人|骑手|骑车人|路人|伤员|车主|乘车人|同行(?:的人)?|工作人员|我(?:的)?(?:朋友|家人|爱人|老婆|老公|孩子|同事)|我方|他(?:们)?|她(?:们)?|我(?:们)?/g;

const humanHead = /(?:头部|额头|脑袋|脑门|(?<![车前后里外木石桥砖门])头(?!灯|枕|盔))/;
const humanFace = /(?:(?<![漆表侧正前后背])面部|脸(?:部)?|面颊|脸颊)/;
const humanHand = /(?<![把扶助推])手(?!机|套|刹|柄|续|工)/;
const humanWaist = /(?<!车)腰部?(?!线)/;
const humanBack = /(?:后背|(?<![椅靠])背部?(?!箱|景|面))/;
const humanFoot = /(?<![门墙])脚(?!垫|踏|刹|踩)/;

const bodyPart = new RegExp(
  `(?:${[
    humanHead.source,
    humanFace.source,
    /眉骨|眼角|眼皮|鼻子|鼻梁|嘴角|嘴唇|下巴|脖子|颈部?|肩膀?|锁骨|胸口|胸部?|肋骨/.source,
    humanWaist.source,
    humanBack.source,
    /手指|手掌|手背|手腕|手臂|胳膊|手肘/.source,
    humanHand.source,
    /大腿|小腿|腿|膝盖|脚踝|脚背|脚掌|脚趾/.source,
    humanFoot.source,
    /耳朵?/.source,
  ].join("|")})`,
);

const woundInstrument =
  /(?:被|让|给)?(?:飞溅的|车窗|挡风|车门)?(?:碎)?(?:玻璃|铁片|金属片?|锐物|石子|石头|护栏|车门|方向盘|安全带)?(?:给)?/;

const directSigns =
  /有没有(?:人员|人)?(?:受伤|伤)|人伤|受(?:了|到)?伤|伤者|伤亡|轻伤|重伤|骨折|内伤|脑震荡|昏迷|晕倒|昏倒|外伤|扭到(?:了)?|拉伤|闪到(?:腰)?|(?<![刮磨蹭掉脱划擦碰磕受割扎刺摔扭拉挫裂砸压烫烧车门漆杠盖镜窗轮])伤(?:了|到(?:了)?|着(?:了)?)|(?<![车漆门杠盖镜窗轮])(?:割|扎|刺|摔|扭|拉|挫|裂|砸|压|烫|烧)伤|[有负]伤(?!口|疤)|(?<=[没无])伤(?!口|疤|害)|流血|出血|血(?:还)?(?:一直)?(?:在)?往下滴|撞(?:到|了)人|住院|送医|送往医院|送去医院|抢救/;

const bodyWound = new RegExp(
  [
    `${bodyPart.source}${woundInstrument.source}(?:(?:撞|磕|划|割|扎|刺|擦|碰|砸|摔|压|扭|挤)?(?:破|开|伤|裂|出血)|(?:已经|有点|有些)?(?:裂开|裂了|破皮))`,
    `(?:被)?(?:车窗|挡风|车门)?(?:碎)?(?:玻璃|铁片|金属片?)?(?:撞|磕|划|割|扎|刺)(?:破|开|伤)(?:了)?(?:我的|他的|她的|乘客的|司机的)?${bodyPart.source}`,
    `(?:被)?(?:飞溅的|车窗|挡风|车门)?(?:碎)?(?:玻璃|铁片|金属片?)(?:给)?(?:划伤|擦伤|割伤|划破|割破|割开|划开)`,
  ].join("|"),
);

const painfulPart = new RegExp(
  `(?:${[
    humanHead.source,
    /脑袋|太阳穴|脖子|颈部?|颈椎/.source,
    humanBack.source,
    humanWaist.source,
    /肩膀?|肩部?|胸口|胸部?|肋骨|肚子|腹部|胳膊|手臂|手肘|手腕|手指/.source,
    humanHand.source,
    /大腿|小腿|腿部?|膝盖|脚踝|脚腕/.source,
    humanFoot.source,
    /浑身|全身/.source,
  ].join("|")})`,
);

const possibleSigns = new RegExp(
  [
    /头(?:有点|有些|一直|一阵)?(?:发)?晕|晕眩|眩晕|恶心|想吐|呕吐|耳鸣|胸闷|胸口(?:憋得慌|憋闷|发闷|闷|发紧)|喘不上气|呼吸(?:困难|不畅)|心慌|手脚发麻|全身酸痛|浑身疼|有点迷糊|神志不清|意识(?:模糊|不清)|救护车|急救车|(?<!\d)120(?![\d元块万分秒小时台天])/.source,
    `${painfulPart.source}(?:现在|目前|一直|特别|有点|有些|已经|开始|隐隐|微微|略微|稍微){0,2}(?:疼痛|酸痛|胀痛|剧痛|隐痛|刺痛|发疼|痛|疼|发麻|麻木|发肿|红肿|肿胀|肿了|淤青|僵硬|无力|动不了|不敢动|使不上劲|站不稳)`,
    /(?:去|送往?|拉去)医院(?:检查|拍片|看医生|包扎|急诊)|挂急诊|拍个?片|做个?(?:CT|核磁)|检查(?:一下)?身体/.source,
  ].join("|"),
);

const injurySignal = new RegExp([directSigns.source, bodyWound.source, possibleSigns.source].join("|"), "g");
const idiomaticHeadache = /(?:让人|令人|叫人|实在|真|太|好)$/;
const vehiclePart =
  /(?:车(?:身|门|头|尾|漆|顶|窗|灯|轮|架|壳|体)?|漆面|表面|侧面|保险杠|前杠|后杠|引擎盖|机盖|翼子板|叶子板|后视镜|轮毂|轮胎|挡风玻璃|车窗|大灯|尾灯|门把手|扶手|底盘|后备箱)/g;
const vehicleDamageTerm = /(?:划伤|擦伤|划破|磕破|撞破|裂开|裂了)/;

const uncertainty =
  /不清楚|不知道|不确定|说不准|说不清|说不好|不好说|难说|没看清|看不太清|无法确认|没法确认|没法确定|暂不确定|尚不确定|不好判断|没把握|不排除|不敢保证|不敢说|可能|疑似|怀疑|恐怕|好像|似乎|是否|是不是|有没有|会不会|也许/;

const denialVerbStem =
  /(?:不用|不必|不需要|不要|别|不存在|暂无|暂未|没有|没|无人|没人|无|未|并未|不)(?:再|都)?(?:发现|看(?:见|到)|见|听说|出现|发生|造成|安排|让|叫|喊|拨(?:打)?|打|联系|派|需要|给|帮|替|为){0,3}(?:任何|一(?:名|个|位)?)?(?:有人|人员|人)?(?:再)?(?:需要|出现|发生|造成)?/;

const preposedQualifier = new RegExp(
  `(?:(?:${doubleNegationCue.source})?(?:${uncertainty.source}|${denialVerbStem.source})(?:有)?)$`,
);

const denial = new RegExp(
  `(?:${denialVerbStem.source}$)|(?:(?:不是|并非|没)(?:说|指)(?:这次|本案|现在|这里)?$)`,
);
const questionOrUncertain =
  /^(?:了)?(?:吗|么|[?？]|说不清|说不好|不确定|不清楚|没法确认|还没(?:确认|核实|检查)|待确认|待核实)/;
const ambulanceNotArrived = /^(?:也|并)?(?:没有|没|未)(?:来|到|出车|过来)(?:了)?$/;
const transported = /(?:坐上|送上|抬上|送进|上|乘坐)(?:了)?$/;
const jointSubject = /^(?:、|和|以及|及|同|与)$/;

const exampleCue = /(?:举个?例子|举例来说|打个?比方|只是设想)/;
const conditionalTail =
  /^(?:了)?(?:的话)(?:[,，]?\s*)?(?:怎么办|怎么赔|怎么算|怎么走|怎么处理|怎么报销?|怎么定|(?:能|会|给|管)?(?:赔|报销?)吗|管不管|保险管吗|需要什么|要什么手续|流程是什么|怎么走流程|就|才|再)?/;
const conditionalContinuation = /^(?:那就|就|再|才|才会|就要|就得|也得|还得|需要|会|得|甚至|或者|以及|并且|还)/;
const hypotheticalQuestionTail =
  /(?:怎么办|怎么赔|怎么算|怎么走|怎么处理|怎么报销?|怎么定|(?:能|会|给|管)?(?:赔|报销?)吗|管不管|保险管吗|需要什么手续|怎么走流程)[?？]?$/;
const realityAnchor = /(?:其实|实际上|事实上|结果|现在|目前|刚才|刚刚|确实)/;
const pastIncident = /(?:去年|前年|前几年|上回|上次|以前|曾经|那年|早年|早些年|几年前|之前那(?:次|起|单|回))/;
const currentAnchor = /(?:现在|这次|这回|今天|目前|当前|仍在|还在)/;
const ongoingHospital = /(?:住院中|还在医院|仍在住院)/;
const clauseDelimiter = /([，,。！!；;]+|但(?:是)?|不过|然而)/;

function isVehicleOnlyDamage(preceding: string, term: string, after: string): boolean {
  if (!vehicleDamageTerm.test(term)) return false;
  if (new RegExp(`${bodyPart.source}`).test(term)) return false;
  if (new RegExp(`^(?:了)?(?:我的|他的|她的|乘客的|司机的)?(?:${personMention.source}|${bodyPart.source})`).test(after)) {
    return false;
  }
  const lastVehicle = [...preceding.matchAll(vehiclePart)].at(-1);
  if (!lastVehicle) return false;
  const afterVehicle = preceding.slice(lastVehicle.index + lastVehicle[0].length);
  return [...afterVehicle.matchAll(personMention)].length === 0 && !new RegExp(bodyPart.source).test(afterVehicle);
}

function focusOnPerson(before: string): string {
  const people = [...before.matchAll(personMention)];
  if (people.length === 0) return before.trimEnd();

  const last = people[people.length - 1];
  let start = last.index;
  // “司机和乘客”共享同一组修饰；换到另一人物后重新判定。
  for (let i = people.length - 2; i >= 0; i--) {
    const previous = people[i];
    const between = before.slice(previous.index + previous[0].length, start).trim();
    if (!jointSubject.test(between)) break;
    start = previous.index;
  }
  const lead = before.slice(0, start).trimEnd();
  const qualifier = lead.match(preposedQualifier)?.[0];
  const own = before.slice(last.index + last[0].length).trim();
  return (qualifier ?? "") + own;
}

function hasTrailingHypotheticalTail(
  items: Array<{ clause: string; separatorBefore: string }>,
  fromIndex: number,
): boolean {
  for (let j = fromIndex; j < items.length; j++) {
    const item = items[j];
    if (j > fromIndex && (/^(?:但|不过|然而|。)/.test(item.separatorBefore) || realityAnchor.test(item.clause))) {
      return false;
    }
    if (conditionalContinuation.test(item.clause) || hypotheticalQuestionTail.test(item.clause) || /的话/.test(item.clause)) {
      return true;
    }
  }
  return false;
}

/** 合成理赔消息中的伤情线索。疑似只用于请顾问核实。 */
export function classifyCustomerInjury(text: string): CustomerInjury {
  const normalized = normalizeIntentText(text).replace(/\s+/g, "");
  const items = splitWithDelimiters(normalized, clauseDelimiter);
  let result: CustomerInjury = "none";
  let inHypothetical = false;
  let inExample = false;

  for (let i = 0; i < items.length; i++) {
    const { clause, separatorBefore } = items[i];

    if (/^(?:但|不过|然而|。)/.test(separatorBefore) || /^(?:其实|实际上|事实上|结果|现在已经|目前已)/.test(clause)) {
      inHypothetical = false;
      inExample = false;
    }

    if (inHypothetical && (realityAnchor.test(clause) || !hasTrailingHypotheticalTail(items, i))) {
      inHypothetical = false;
    }

    if (!inExample && exampleCue.test(clause)) {
      inExample = true;
    } else if (inExample && !/(?:怎么办|怎么赔|怎么算|怎么走|怎么处理|比如|像)/.test(clause)) {
      inExample = false;
    }

    if (pastIncident.test(clause) && !currentAnchor.test(clause) && !ongoingHospital.test(clause)) {
      continue;
    }

    for (const match of clause.matchAll(injurySignal)) {
      const term = match[0];
      const preceding = clause.slice(0, match.index);
      const after = clause.slice(match.index + term.length).trimStart();

      if (/头疼$/.test(term) && idiomaticHeadache.test(preceding)) continue;
      if (term === "救护车" && ambulanceNotArrived.test(after)) continue;
      if (isVehicleOnlyDamage(preceding, term, after)) continue;

      if (
        sharedHypotheticalCue.test(preceding) ||
        conditionalTail.test(after) ||
        inHypothetical ||
        inExample
      ) {
        inHypothetical = true;
        continue;
      }

      const before = focusOnPerson(preceding);
      const unclear = uncertainty.test(before) || uncertainty.test(term) || questionOrUncertain.test(after);
      const negated = denial.exec(before);
      if (!unclear && negated && !doubleNegationCue.test(before.slice(0, negated.index))) continue;

      if (unclear || (possibleSigns.test(term) && !(term === "救护车" && transported.test(before)))) {
        result = "possible";
      } else {
        return "affirmed";
      }
    }

    if (sharedHypotheticalCue.test(clause)) {
      inHypothetical = true;
    }
  }
  return result;
}
