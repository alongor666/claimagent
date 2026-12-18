export type CustomerInjury = "none" | "possible" | "affirmed";

const personMention = /另一(?:个|名|位)?(?:人|司机|乘客|乘员)|(?:后排|前排|同车|车外)(?:的)?(?:乘客|乘员|行人)|对方(?:司机|乘客|乘员)?|副驾驶|驾驶员|司机|乘客|乘员|行人|同行(?:的人)?|我方|他(?:们)?|她(?:们)?|我(?:们)?/g;
const directSigns = /有没有(?:人员|人)?(?:受伤|伤)|人伤|受(?:了|到)?伤|伤者|伤亡|轻伤|重伤|骨折|[有负]伤(?!口|疤)|(?<=[没无])伤(?!口|疤|害)|流血|出血|血(?:还)?(?:一直)?(?:在)?往下滴|撞(?:到|了)人|住院|送医|抢救/;
const bodyWound = /(?:头部?|额头|脑袋|手指|手掌|手背|手臂|胳膊|腿|膝盖)(?:被)?(?:车窗|车门)?(?:碎)?(?:玻璃|铁片)?(?:撞破|磕破|划破|划开|割破|割开|摔伤)/;
const possibleSigns = /头晕|胸闷|胸口憋(?:得慌|闷)|手脚发麻|(?:肩膀|手腕|手臂|胸口|膝盖)(?:(?:现在)?(?:特别|有点|一直))?(?:痛|疼)|救护车|(?<!\d)120(?![\d元块万分秒小时台天])/;
const injurySignal = new RegExp([directSigns.source, bodyWound.source, possibleSigns.source].join("|"), "g");
const uncertainty = /不清楚|不知道|不确定|说不准|说不清|没看清|无法确认|可能|疑似|怀疑|恐怕|好像|似乎|是否|是不是|有没有|会不会|也许/;
const preposedQualifier = new RegExp(`(?:${uncertainty.source}|不存在|没有(?:发现|看到)?|没(?:发现|看到)?|未(?:发现|看到)?|并未)(?:任何|一(?:名|个)?|有)?$`);
const denial = /(?:不用|不必|不需要|不要|别|不存在|没有|没|无人|没人|无|未|不)(?:再)?(?:发现|看(?:见|到)|听说|出现|发生|安排|叫|喊|拨(?:打)?|打|联系|派|需要)?(?:任何|一(?:个|名)?)?(?:有人|人员|人)?$/;
const doubleNegation = /(?:不是|并非|不能|不得)$/;
const questionOrUncertain = /^(?:了)?(?:吗|么|[?？]|说不清|不确定|不清楚|还没(?:确认|核实))/;
const ambulanceNotArrived = /^(?:也|并)?(?:没有|没|未)(?:来|到|出车|过来)(?:了)?$/;
const transported = /(?:坐上|送上|抬上|送进|上|乘坐)(?:了)?$/;
const jointSubject = /^(?:、|和|以及|及|同|与)$/;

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
  const clauses = normalized.split(/[，,。！!；;]+|但(?:是)?|不过|然而/);
  let result: CustomerInjury = "none";
  for (const clause of clauses) {
    for (const match of clause.matchAll(injurySignal)) {
      const term = match[0];
      const before = focusOnPerson(clause.slice(0, match.index));
      const after = clause.slice(match.index + term.length).trimStart();
      if (term === "救护车" && ambulanceNotArrived.test(after)) continue;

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
