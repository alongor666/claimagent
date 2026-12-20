/**
 * 共享合规判定正则（单一事实源，ADR 0036）：
 * 同时被提案出站硬闸门（proposal-engine）与群聊语料质检（quality-judge）引用，
 * 避免跨文件复制导致的规则语义漂移。
 */
export const REPAIR_REFERRAL_TRIGGER = /推荐[\s\S]*修理厂|合作修理厂|返修|去我们指定|合作厂/;

export const PROHIBITED_PROMISE_PATTERN =
  /(?:肯定|一定|保证|绝对)(?:全额|全部)?(?:能)?赔|免审核|无需核实|直接全额赔付|包赔|绝对给您赔/;
