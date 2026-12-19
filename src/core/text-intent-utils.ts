/** 伤情识别与风险意图识别共用的基础文本归一化与分句工具。 */

export function normalizeIntentText(rawText: string): string {
  return rawText
    .normalize("NFKC")
    .replace(/\r?\n/g, "。")
    .replace(/\p{Cf}+/gu, "")
    .replace(/(?<=[\p{Script=Han}])\s+(?=[\p{Script=Han}])/gu, "");
}

export const doubleNegationCue = /(?:不是|并非|不能|不得|并不是)$/;

export const sharedHypotheticalCue =
  /(?:如果|假如|假设|倘若|若是|要是|万一|设想|举个?例子|举例来说|打个?比方|(?<![如假倘])若(?=(?:真|确实|有|发生|出现|撞|受|伤|司机|乘客|对方|行人|车)))/;

export function splitWithDelimiters(text: string, delimiter: RegExp): Array<{ clause: string; separatorBefore: string }> {
  const parts = text.split(delimiter);
  const items: Array<{ clause: string; separatorBefore: string }> = [];
  for (let i = 0; i < parts.length; i += 2) {
    const clause = parts[i]?.trim() ?? "";
    if (!clause) continue;
    items.push({ clause, separatorBefore: i > 0 ? (parts[i - 1] ?? "") : "" });
  }
  return items;
}
