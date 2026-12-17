function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

export function deriveUrgencyBand(row) {
  const rank = Number(row?.nba?.priorityRank);
  if (rank === 1 || rank === 2) return "critical";
  if (rank === 3 || rank === 4) return "high";
  if (rank === 5) return "normal";
  return row?.urgent ? "critical" : "normal";
}

/** 后端 priorityRank 缺失/null 时按 urgent 兜底，不能用 Number(null)===0 把缺失误算成最高级 */
function rankOf(row) {
  const raw = row?.nba?.priorityRank;
  if (raw === null || raw === undefined || raw === "") return row?.urgent ? 2 : 5;
  const rank = Number(raw);
  return Number.isFinite(rank) ? rank : (row?.urgent ? 2 : 5);
}

/**
 * 共享待办优先级收件箱（Next Best Action，ADR 0017 / 0018 / #89）：
 * 与后端 RankedNbaItem（priorityRank / urgencyScore / reasonTag）保持单一事实源契约。
 */
export function sortByNbaPriority(rows) {
  return [...rows].sort((a, b) => {
    const rankA = rankOf(a);
    const rankB = rankOf(b);
    if (rankA !== rankB) return rankA - rankB;

    const scoreA = Number(a?.nba?.urgencyScore ?? (a?.urgent ? 1000 : 0));
    const scoreB = Number(b?.nba?.urgencyScore ?? (b?.urgent ? 1000 : 0));
    if (scoreA !== scoreB) return scoreB - scoreA;

    const updatedDiff = Number(b?.updatedAt ?? 0) - Number(a?.updatedAt ?? 0);
    if (updatedDiff !== 0) return updatedDiff;

    const unreadDiff = Number(b?.unread ?? 0) - Number(a?.unread ?? 0);
    if (unreadDiff !== 0) return unreadDiff;

    return String(a?.packId ?? a?.caseId ?? "").localeCompare(String(b?.packId ?? b?.caseId ?? ""));
  });
}

export function renderNbaInboxItem(row, { activeRoomId, phaseLabel, onSelect }) {
  const band = deriveUrgencyBand(row);
  const classes = [
    row.urgent || band === "critical" ? "urgent" : "",
    band === "high" ? "nba-high" : "",
  ].filter(Boolean).join(" ");
  const entry = node("button", classes);
  entry.type = "button";
  entry.setAttribute("aria-current", String(activeRoomId === row.roomId));
  entry.dataset.roomId = row.roomId;
  entry.dataset.urgency = band;
  if (row.nba?.priorityRank !== undefined) {
    entry.dataset.priorityRank = String(row.nba.priorityRank);
  }

  const badge = row.packId || row.caseId || "案件";
  const reasonTag = typeof row.nba?.reasonTag === "string" && row.nba.reasonTag.trim()
    ? row.nba.reasonTag.trim()
    : "";
  const headline = reasonTag || (row.urgent ? "需优先处理" : phaseLabel);
  const pendingCount = Number(row.nba?.pendingProposals ?? 0);
  const subParts = [
    headline,
    pendingCount > 0 && !headline.includes("提案") ? `${pendingCount} 提案待批` : "",
    row.unread && !headline.includes("未读") ? `${row.unread} 未读` : "",
    row.caseId,
  ].filter(Boolean);

  entry.append(node("span", "", badge), node("b", "", row.title), node("small", "", subParts.join(" · ")));
  entry.onclick = () => onSelect(row);
  return entry;
}
