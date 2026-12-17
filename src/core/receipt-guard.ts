/**
 * 到账只能以回执为准（ADR 0017 核心合规红线，下沉至 src/core 消除反向依赖）。
 * 逐句处理：明确疑问/否定/条件前缀不视为到账声明；包含“确认/核实/已于…到账”等断言的句子，
 * 即使句尾带“吧？/吗？”反问确认仍判定为宣称到账。
 */
const ASSERTIVE_RECEIPT_PREFIX = /(?:已(?:经)?(?:确认|核实|完成)|确认|核实|显示)(?:您|您的)?(?:款项|赔款|理赔款)?(?:已(?:经)?)/;

const RECEIPT_CLAIM_PATTERN =
  /(?:已(?:经)?(?:成功|全部|顺利|实际)?|确认|核实|显示)(?:您|您的)?(?:款项|赔款|理赔款)?(?:已(?:经)?)?(?:于[^，。！？；]{0,12}|在[^，。！？；]{0,12}|向[^，。！？；]{0,12})?(?:成功|全部|顺利|实际)?(?:到账|入账)|已(?:经)?(?:于[^，。！？；]{0,12}|在[^，。！？；]{0,12}|向[^，。！？；]{0,12})(?:成功|全部|顺利|实际)?(?:到账|入账)|(?:到账|入账)(?:了|成功|完毕)|(?:收到|取得|拿到)(?:了)?(?:银行|本次)?(?:的)?到账回执|(?:款项|赔款|理赔款)(?:到账|入账)$/;

const NEGATED_OR_CONDITIONAL_PREFIX =
  /(?:是否|有无|如果|假如|若|如|还未|未|尚未|没有|没|不能|无法|请您?|需要|等待|正在|再|待|尚不|何时|什么时候|预计|并非|不是)(?:核实|核对|确认|确定|查询|收到|看到|说明|代表|您|您的|款项|赔款|理赔款|银行|回执|的)*$/;

export function claimsReceipt(message: string): boolean {
  return message
    .normalize("NFKC")
    .replace(/[\s\p{Cf}]/gu, "")
    .replace(/帐/g, "账")
    .split(/[。.,!;]|但是|不过|但|其实/u)
    .some((part) => {
      const text = part.replace(/\p{P}/gu, "");
      const claim = RECEIPT_CLAIM_PATTERN.exec(text);
      if (!claim) return false;
      const prefix = text.slice(0, claim.index);
      if (NEGATED_OR_CONDITIONAL_PREFIX.test(prefix)) return false;
      // 纯粹询问句（例如“赔款到账了吗？”）豁免，但前文已明确断言（如“确认赔款已经到账了没问题吧？”）不豁免
      if (/(?:吗|么|呢|\?)$/.test(part) && !ASSERTIVE_RECEIPT_PREFIX.test(text)) {
        return false;
      }
      return true;
    });
}
