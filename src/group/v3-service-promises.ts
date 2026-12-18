import { serviceDetails } from "./v3-service";
import { appendMessage } from "./store";

export interface ServicePromise {
  dueAt: number;
  promisedAt?: number;
  sentAt?: number;
  remindedAt?: number;
  promiseMessageId?: string;
  feedbackMessageId?: string;
  adapterRequest?: { id: string; fingerprint: string };
}

export function dueTime(dueAt: number) {
  return new Date(dueAt).toLocaleTimeString("zh-CN", { timeZone: "Asia/Shanghai", hour12: false });
}

// 扫描只补逾期当时仍未兑现的约定。结案、离线、迟到补发都不覆盖原始时间。
export function remindOverdue(roomId: string, promises: ServicePromise[], now: number) {
  let changed = false;
  for (const promise of promises) {
    if (promise.remindedAt !== undefined || promise.dueAt > now ||
        (promise.sentAt !== undefined && promise.sentAt <= promise.dueAt)) continue;
    appendMessage({ roomId, senderRole: "system", senderName: "主动反馈提醒", visibility: "internal", kind: "card",
      card: { type: "internal_alert", badge: "仅顾问可见", title: "约定反馈已超时",
        subtitle: `约定在北京时间 ${dueTime(promise.dueAt)} 前反馈。` +
          (promise.sentAt === undefined ? "请主动向客户说明当前进度和下一步。" : "已逾期补发。") } });
    promise.remindedAt = now;
    changed = true;
  }
  return changed;
}

export function concreteUpdate(message: string) {
  const text = serviceDetails(message);
  const subject = /查勘|定损|核损|救援|照片|材料|补件|维修|账单|到账|赔款|案件|理赔|核赔|复核|回执|支付|报案|现场|审核|进度|工单|受理|影像|保单|发票|证件/;
  const progress = /已(?:经)?(?:为您|帮您)?(?:核对|核实|确认|查|收|联系|提交|补|派|发|办|安排|受理|转|到|处理|审|通知|寄|报|更新|回电|进入|交|签)|正在|还在|暂未|尚未|仍在|仍需/;
  const result = /待(?:复核|查勘|确认|审核|补|审|核|回执)|需要|还需|完成|通过|齐全|清晰|显示|安排好|确认了|核对了|未到账/;
  return text.length >= 5 && subject.test(text) && (progress.test(text) || result.test(text));
}
