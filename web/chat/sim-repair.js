const caseId = "SIM-02";
const steps = [
  { id: "appointment", title: "维修预约", label: "网点确认预约", phone: "顾问电话登记预约" },
  { id: "pickup", title: "接车交接", label: "网点确认接车", phone: "顾问电话登记接车" },
  { id: "start", title: "客户确认开修", label: "客户确认按核准方案开修", source: "CUSTOMER" },
  { id: "progress", title: "维修进展", label: "网点回传维修进展", phone: "顾问电话登记维修进展" },
  { id: "complete", title: "维修完工", label: "网点回传完工", phone: "顾问电话登记完工" },
  { id: "proof", title: "维修凭证交接", label: "网点提交合成维修凭证", phone: "顾问登记电话核实的合成凭证待核" },
  { id: "verify", title: "顾问核验凭证", label: "顾问核验同案合成凭证", source: "ADVISOR" },
  { id: "notify", title: "客户通知", label: "顾问发送已核验进展给客户", source: "ADVISOR" },
  { id: "delivered", title: "客户收件核对", label: "客户查看合成通知回执", source: "CUSTOMER" },
];

const primary = (id, label) => ({ id, label, kind: "primary" });
const secondary = (id, label) => ({ id, label, kind: "secondary" });
const risk = (id, label) => ({ id, label, kind: "risk" });

// 独立合成旅程。回执、权限演示和角色可见性均在本页内存中模拟。
export function createRepair() {
  let channel = "";
  let provider = "待客户选择";
  let cursor = 0;
  let issue = null;
  let proofId = "";
  let qualityReview = "";
  const receipts = [];
  const history = [];

  function record(id, source, description) {
    const receiptId = `${source}-${caseId}-${id.toUpperCase()}`;
    receipts.push({ source, receiptId });
    history.push(`${description}，回执 ${receiptId}。`);
    return receiptId;
  }

  function currentLabel(step) {
    return channel === "phone" && step.phone ? step.phone : step.label;
  }

  function view() {
    const current = steps[cursor];
    const lastShopReceipt = receipts.findLast(({ source }) => source === "SHOP");
    let actions = [];
    if (issue?.quality) {
      actions = [primary("review-quality", "顾问登记返修并请求质量复核")];
    } else if (issue?.reviewing) {
      actions = [primary("resolve-quality", "模拟质量岗复查并获客户确认无需返修")];
    } else if (issue) {
      actions = issue.phone
        ? [primary("phone", "切回顾问模拟电话登记"), ...(lastShopReceipt
          ? [secondary("stale", "尝试重放旧网点回执")] : [])]
        : [primary("resume", "返回本案继续")];
    } else if (!channel) {
      actions = [
        primary("choose", "客户选择合成合作网点"),
        secondary("independent", "客户自行选择维修机构"),
        risk("cross-case", "模拟跨案访问"),
      ];
    } else if (current) {
      actions = [primary(current.id, currentLabel(current)), risk("cross-case", "模拟跨案访问")];
      if (current.id === "verify") {
        actions.push(risk("wrong-proof", "模拟核验错案凭证"));
        if (!qualityReview) actions.push(risk("rework", "模拟客户反馈维修质量问题"));
      }
      if (channel === "shop") {
        actions.push(risk("revoke", "模拟撤销网点授权"), risk("disable", "模拟停用网点接入"));
        if (lastShopReceipt) actions.push(secondary("repeat", "重放最近网点回执"));
      }
    }

    return {
      title: !channel ? "客户自主选店" : current?.title ?? "合成交接完成",
      detail: issue ? "办理进度已保留，当前步骤尚未推进。" :
        history.at(-1) ?? "合成案件已完成定损核准。客户自主选店，不影响赔付。选店后才开始登记预约。",
      blocked: issue?.reason ?? "",
      next: actions[0]?.label ?? "在回执记录中核对客户选店、凭证核验和客户通知。",
      facts: [
        ["合成案号", caseId],
        ["维修机构", provider],
        ["交接方式", channel === "shop" ? "合成网点回传" : channel === "phone" ? "顾问模拟电话" : "待选择"],
        ["合成维修凭证", proofId || "待交接"],
        ...(qualityReview ? [["质量复核", qualityReview]] : []),
        ["客户通知", !current ? "客户已核对合成收件" : current.id === "delivered" ? "顾问已发送，待客户核对" : "待顾问核验及发送"],
      ],
      actions,
      history: [...history],
    };
  }

  function block(reason, phone = false) {
    issue = { reason, phone };
    history.push(reason);
  }

  function act(id) {
    if (!view().actions.some(action => action.id === id)) return;
    switch (id) {
      case "choose":
      case "independent":
        channel = id === "choose" ? "shop" : "phone";
        provider = channel === "shop" ? "合成合作网点 SHOP-SYN-01" : "客户自选机构（合成）";
        record("selection", "CUSTOMER", `客户确认选择${provider}`);
        return;
      case "cross-case":
        block("跨案读写已拒绝。合成网点须在客户选店后，才获准回传 SIM-02 的交接进展。");
        return;
      case "wrong-proof":
        block(`凭证归属其他案件，核验已拒绝。请核对本案凭证 ${proofId}。`);
        return;
      case "rework":
        qualityReview = "暂缓核验 · 等待登记";
        block("客户提出返修。原凭证已保留，暂停完工通知，不能自动改派或承诺赔付。");
        issue.quality = true;
        return;
      case "review-quality":
        record("rework", "ADVISOR", "顾问登记客户返修申请，原维修凭证保留待查");
        qualityReview = "待人工复核 · 未改派";
        issue = { reason: "等待质量岗复核。真实返修制度与改派权限待确认。", reviewing: true };
        return;
      case "resolve-quality":
        record("quality", "REVIEWER", "模拟质量岗复查与客户确认，问题已排除，无需改派");
        qualityReview = "模拟复查完成 · 无需改派";
        issue = null;
        return;
      case "revoke":
        block("网点授权已撤销，旧网点回执重放和后续回传均被拒绝。已接收回执保留供顾问核对。", true);
        return;
      case "disable":
        block("网点接入已停用。已接收回执保留，后续进度等待顾问登记。", true);
        return;
      case "repeat": {
        const { receiptId } = receipts.findLast(({ source }) => source === "SHOP");
        block(`重复回传返回原回执 ${receiptId}，阶段保持原样。`);
        return;
      }
      case "stale": {
        const { receiptId } = receipts.findLast(({ source }) => source === "SHOP");
        block(`旧网点回执 ${receiptId} 已拒绝重放。请切回顾问模拟电话登记。`, true);
        return;
      }
      case "phone":
        channel = "phone";
        issue = null;
        history.push("顾问已接续模拟电话登记，沿用已接收的同案回执。");
        return;
      case "resume":
        issue = null;
        return;
      default: {
        const step = steps[cursor];
        const source = step.source ?? (channel === "shop" ? "SHOP" : "PHONE");
        const description = id === "verify" ? `顾问核验本案凭证 ${proofId}` : currentLabel(step);
        const receiptId = record(id, source, description);
        if (id === "proof") proofId = receiptId;
        cursor += 1;
      }
    }
  }

  return { view, act };
}
