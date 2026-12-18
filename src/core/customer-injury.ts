export type CustomerInjury = "none" | "possible" | "affirmed";

const personMention =
  /另一(?:个|名|位)?(?:人|司机|乘客|乘员|骑手|路人)|(?:后排|前排|后座|副驾|同车|车里|车上|车外)(?:的)?(?:乘客|乘员|行人|小孩|儿童|老人|人)?|(?:电动车|自行车|三轮车|摩托车)(?:的)?[那这]?位|对方(?:司机|乘客|乘员|车主|骑手)?|副驾驶|驾驶员|司机|乘客|乘员|行人|骑手|骑车人|路人|伤员|车主|乘车人|同行(?:的人)?|我(?:的)?(?:朋友|家人|爱人|老婆|老公|孩子|同事)|我方|他(?:们)?|她(?:们)?|我(?:们)?/g;

const bodyPart =
  /(?:头部?|额头|脑袋|脑门|脸(?:部)?|面部?|眉骨|眼角|眼皮|鼻子|鼻梁|嘴角|嘴唇|下巴|脖子|颈部?|肩膀?|锁骨|胸口|胸部?|肋骨|腰部?|背部?|手指|手掌|手背|手腕|手臂|胳膊|手肘|手|大腿|小腿|腿|膝盖|脚踝|脚背|脚掌|脚趾|脚|耳朵?)/;

const woundInstrument =
  /(?:被|让|给)?(?:飞溅的|车窗|挡风|车门)?(?:碎)?(?:玻璃|铁片|金属片?|锐物|石子|石头|护栏|车门|方向盘|安全带)?(?:给)?/;

const directSigns =
  /有没有(?:人员|人)?(?:受伤|伤)|人伤|受(?:了|到)?伤|伤者|伤亡|轻伤|重伤|骨折|内伤|脑震荡|昏迷|晕倒|昏倒|外伤|(?<![划擦碰磕受割扎刺摔扭挫裂砸压烫烧车门漆杠盖镜窗轮])伤(?:了|到(?:了)?|着(?:了)?)|(?<![车漆门杠盖镜窗轮])(?:割|扎|刺|摔|扭|挫|裂|砸|压|烫|烧)伤|[有负]伤(?!口|疤)|(?<=[没无])伤(?!口|疤|害)|流血|出血|血(?:还)?(?:一直)?(?:在)?往下滴|撞(?:到|了)人|住院|送医|送往医院|送去医院|抢救/;

const bodyWound = new RegExp(
  [
    `${bodyPart.source}${woundInstrument.source}(?:(?:撞|磕|划|割|扎|刺|擦|碰|砸|摔|压|扭|挤)?(?:破|开|伤|裂|出血)|(?:已经|有点|有些)?(?:裂开|裂了|破皮))`,
    `(?:被)?(?:车窗|挡风|车门)?(?:碎)?(?:玻璃|铁片|金属片?)?(?:撞|磕|划|割|扎|刺)(?:破|开|伤)(?:了)?(?:我的|他的|她的|乘客的|司机的)?${bodyPart.source}`,
    `(?:被)?(?:飞溅的|车窗|挡风|车门)?(?:碎)?(?:玻璃|铁片|金属片?)(?:给)?(?:划伤|擦伤|割伤|划破|割破|割开|划开)`,
  ].join("|"),
);

const painfulPart =
  /(?:头|脑袋|太阳穴|脖子|颈椎|后背|背|腰|肩膀|肩|胸口|胸|肋骨|肚子|腹部|胳膊|手臂|手肘|手腕|手指|手|大腿|小腿|腿|膝盖|脚踝|脚腕|脚|浑身|全身)/;

const possibleSigns = new RegExp(
  [
    /头(?:有点|有些|一直|一阵)?(?:发)?晕|晕眩|眩晕|恶心|想吐|呕吐|耳鸣|胸闷|胸口(?:憋得慌|憋闷|发闷|闷|发紧)|喘不上气|呼吸(?:困难|不畅)|心慌|手脚发麻|全身酸痛|浑身疼|有点迷糊|神志不清|意识(?:模糊|不清)|救护车|急救车|(?<!\d)120(?![\d元块万分秒小时台天])/.source,
    `${painfulPart.source}(?:现在|目前|一直|特别|有点|有些|已经|开始)?(?:痛|疼|酸痛|剧痛|发麻|麻木|发肿|红肿|肿胀|肿了|淤青|僵硬|无力|动不了|不敢动|使不上劲|站不稳)`,
    /(?:去|送往?|拉去)医院(?:检查|拍片|看医生|包扎|急诊)|挂急诊|拍个?片|做个?(?:CT|核磁)|检查(?:一下)?身体/.source,
  ].join("|"),
);

const injurySignal = new RegExp([directSigns.source, bodyWound.source, possibleSigns.source].join("|"), "g");
const idiomaticHeadache = /(?:让人|令人|叫人|实在|真|太|好)$/;

const uncertainty =
  /不清楚|不知道|不确定|说不准|说不清|说不好|不好说|难说|没看清|看不太清|无法确认|没法确认|没法确定|暂不确定|尚不确定|不好判断|没把握|不排除|不敢保证|不敢说|可能|疑似|怀疑|恐怕|好像|似乎|是否|是不是|有没有|会不会|也许/;

const preposedQualifier = new RegExp(
  `(?:${uncertainty.source}|不存在|暂无|暂未|没有(?:发现|看到|出现|造成)?|没(?:发现|看到|出现|造成)?|未(?:发现|看到|见|出现|造成)?|并未)(?:任何|一(?:名|个|位)?)?(?:有)?$`,
);

const denial =
  /(?:不用|不必|不需要|不要|别|不存在|暂无|暂未|没有|没|无人|没人|无|未|不)(?:再|都)?(?:发现|看(?:见|到)|见|听说|出现|发生|造成|安排|叫|喊|拨(?:打)?|打|联系|派|需要)?(?:任何|一(?:名|个|位)?)?(?:有人|人员|人)?(?:再)?(?:需要|出现|发生|造成)?$|(?:不是|并非|没)(?:说|指)(?:这次|本案|现在|这里)?$/;
const doubleNegation = /(?:不是|并非|不能|不得|并不是)$/;
const questionOrUncertain =
  /^(?:了)?(?:吗|么|[?？]|说不清|说不好|不确定|不清楚|没法确认|还没(?:确认|核实|检查)|待确认|待核实)/;
const ambulanceNotArrived = /^(?:也|并)?(?:没有|没|未)(?:来|到|出车|过来)(?:了)?$/;
const transported = /(?:坐上|送上|抬上|送进|上|乘坐)(?:了)?$/;
const jointSubject = /^(?:、|和|以及|及|同|与)$/;

const hypotheticalCue =
  /(?:如果|假如|假设|倘若|若是|要是|万一|设想|举个?例子|举例来说|打个?比方|(?<![如假倘])若(?=(?:真|确实|有|发生|出现|撞|受|伤|司机|乘客|对方|行人|车)))/;
const exampleCue = /(?:举个?例子|举例来说|打个?比方|只是设想)/;
const conditionalTail =
  /^(?:了)?(?:的话)(?:[,，]?\s*)?(?:怎么办|怎么赔|怎么算|怎么走|怎么处理|怎么报|怎么定|能赔吗|会赔吗|管不管|保险管吗|需要什么|要什么手续|流程是什么|怎么走流程|就|才|再)?/;
const conditionalContinuation = /^(?:那就|就|再|才|才会|就要|就得|也得|还得|需要|会|得|甚至|或者|以及|并且|还)/;
const contrastReset = /^(?:其实|实际上|事实上|结果|现在已经|目前已|刚才确实|刚刚确实)/;
const clauseDelimiter = /([，,。！!；;]+|但(?:是)?|不过|然而)/;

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

/** 合成理赔消息中的伤情线索。疑似只用于请顾问核实。 */
export function classifyCustomerInjury(text: string): CustomerInjury {
  const normalized = text.normalize("NFKC").replace(/\r?\n/g, "。").replace(/[\s\p{Cf}]/gu, "");
  const parts = normalized.split(clauseDelimiter);
  let result: CustomerInjury = "none";
  let inHypothetical = false;
  let inExample = false;

  for (let i = 0; i < parts.length; i += 2) {
    const clause = parts[i];
    const separatorBefore = i > 0 ? parts[i - 1] : "";
    if (!clause) continue;

    if (/^(?:但|不过|然而)/.test(separatorBefore) || contrastReset.test(clause)) {
      inHypothetical = false;
      inExample = false;
    }

    const continuesHypothetical = inHypothetical && conditionalContinuation.test(clause);
    if (!continuesHypothetical && !hypotheticalCue.test(clause)) {
      inHypothetical = false;
    }
    if (!inExample && exampleCue.test(clause)) {
      inExample = true;
    } else if (inExample && !/(?:怎么办|怎么赔|怎么算|怎么走|怎么处理|比如|像)/.test(clause)) {
      inExample = false;
    }

    for (const match of clause.matchAll(injurySignal)) {
      const term = match[0];
      const preceding = clause.slice(0, match.index);
      const after = clause.slice(match.index + term.length).trimStart();

      if (term === "头疼" && idiomaticHeadache.test(preceding)) continue;
      if (term === "救护车" && ambulanceNotArrived.test(after)) continue;

      if (
        hypotheticalCue.test(preceding) ||
        conditionalTail.test(after) ||
        (inHypothetical && conditionalContinuation.test(clause)) ||
        inExample
      ) {
        inHypothetical = true;
        continue;
      }

      const before = focusOnPerson(preceding);
      const unclear = uncertainty.test(before) || uncertainty.test(term) || questionOrUncertain.test(after);
      const negated = denial.exec(before);
      if (!unclear && negated && !doubleNegation.test(before.slice(0, negated.index))) continue;

      if (unclear || (possibleSigns.test(term) && !(term === "救护车" && transported.test(before)))) {
        result = "possible";
      } else {
        return "affirmed";
      }
    }
  }
  return result;
}
