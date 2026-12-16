/**
 * 到账只能以回执为准（ADR 0017 核心合规红线，下沉至 src/core 消除核心层反向依赖演练模块）。
 * 逐句处理，询问、否定、条件句不视为已到账声明。
 */
export function claimsReceipt(message: string): boolean {
  return message
    .normalize("NFKC")
    .replace(/[\s\p{Cf}]/gu, "")
    .replace(/帐/g, "账")
    .split(/[。.,!;]|但是|不过|但|其实/u)
    .some((part) => {
      if (/(?:吗|么|呢|\?)$/.test(part)) return false;
      const text = part.replace(/\p{P}/gu, "");
      const claim =
        /(?:已(?:经)?(?:成功|全部|顺利|实际)?|确认|核实|显示)(?:款项|赔款|理赔款)?(?:已(?:经)?)?(?:成功|全部|顺利|实际)?(?:到账|入账)|(?:到账|入账)(?:了|成功|完毕)|(?:收到|取得|拿到)(?:了)?(?:银行|本次)?(?:的)?到账回执|(?:款项|赔款|理赔款)(?:到账|入账)$/.exec(
          text,
        );
      if (!claim) return false;
      const prefix = text.slice(0, claim.index);
      return !/(?:是否|有无|如果|假如|若|如|还未|未|尚未|没有|没|不能|无法|请您?|需要|等待|正在|再|待|尚不|何时|什么时候|预计|并非|不是)(?:核实|核对|确认|确定|查询|收到|看到|说明|代表|您|您的|款项|赔款|理赔款|银行|回执|的)*$/.test(
        prefix,
      );
    });
}
