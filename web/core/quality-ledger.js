function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

const STATUS_BADGE = {
  pass: "通过",
  warn: "建议辅导",
  high_risk: "高风险复核",
};

/**
 * 共享协同提案飞轮与群聊语料四项质检账本（ADR 0016 / 0017 / 0018）：
 * 可直接嵌入演练页 v3-quality.js 与生产质检看板 web/prod/ops.html。
 */
export function renderQualityLedger({ proposalStats, qualityReview, onJumpMessage }) {
  const wrap = node("section", "ledger-section");
  wrap.setAttribute("aria-label", "协同提案飞轮与话术质检");

  if (proposalStats) {
    wrap.append(node("strong", "", "协同提案采纳与飞轮"));
    const dl = node("dl");
    const rate = proposalStats.adoptionRate === null || proposalStats.adoptionRate === undefined
      ? "暂无样本"
      : `${(proposalStats.adoptionRate * 100).toFixed(1)}%`;
    const rows = [
      ["提案采纳率（一键 + 轻改）", rate],
      [
        "提案分布（采纳 / 微调 / 驳回 / 过期）",
        `${proposalStats.approved ?? 0} / ${proposalStats.editedAndSent ?? 0} / ${proposalStats.rejected ?? 0} / ${proposalStats.expired ?? 0}`,
      ],
      ["当前待批 / 等待回调", `${proposalStats.pending ?? 0} / ${proposalStats.awaitingCallback ?? 0}`],
    ];
    for (const [k, v] of rows) dl.append(node("dt", "", k), node("dd", "", v));
    wrap.append(dl);
  }

  if (qualityReview && Array.isArray(qualityReview.findings)) {
    wrap.append(
      node(
        "strong",
        "",
        `群聊语料合规质检（已检 ${qualityReview.checkedMessages} 条 · 高风险 ${qualityReview.highRiskCount} · 建议辅导 ${qualityReview.warnCount}）`,
      ),
    );
    for (const item of qualityReview.findings) {
      const card = node("div", `ledger-finding ledger-finding--${item.status}`);
      const head = node("div", "ledger-finding__head");
      head.append(node("span", "", item.label), node("span", "", STATUS_BADGE[item.status] ?? item.status));
      card.append(head, node("small", "", `原话摘录：${item.excerpt}`));
      if (item.suggestion && item.suggestion !== "—") {
        card.append(node("small", "", `改进建议：${item.suggestion}`));
      }
      if (item.messageId && item.status !== "pass" && typeof onJumpMessage === "function") {
        const jump = node("button", "ledger-finding__jump", "定位原消息 ↗");
        jump.type = "button";
        jump.onclick = () => onJumpMessage(item.messageId);
        card.append(jump);
      }
      wrap.append(card);
    }
  }

  return wrap;
}
