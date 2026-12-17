function node(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined && text !== null) el.textContent = String(text);
  return el;
}

/**
 * 共享待办优先级收件箱（Next Best Action，ADR 0017 / 0018）：
 * 供演练工作台 v3.html 与生产桌面统筹台 workbench.html 共用。
 */
export function sortByNbaPriority(rows) {
  return [...rows].sort((a, b) => {
    const scoreA = Number(a.nba?.priorityScore ?? (a.urgent ? 800 : 0));
    const scoreB = Number(b.nba?.priorityScore ?? (b.urgent ? 800 : 0));
    return scoreB - scoreA || Number(b.urgent) - Number(a.urgent) || (b.unread ?? 0) - (a.unread ?? 0) ||
      String(a.packId ?? a.caseId ?? "").localeCompare(String(b.packId ?? b.caseId ?? ""));
  });
}

export function renderNbaInboxItem(row, { activeRoomId, phaseLabel, onSelect }) {
  const band = row.nba?.urgencyBand ?? (row.urgent ? "critical" : "normal");
  const classes = [row.urgent || band === "critical" ? "urgent" : "", band === "high" ? "nba-high" : ""].filter(Boolean).join(" ");
  const entry = node("button", classes);
  entry.type = "button";
  entry.setAttribute("aria-current", String(activeRoomId === row.roomId));
  entry.dataset.roomId = row.roomId;
  entry.dataset.urgency = band;

  const badge = row.packId || row.caseId || "案件";
  const headline = row.nba?.headline || (row.urgent ? "需优先处理" : phaseLabel);
  const subParts = [
    headline,
    row.nba?.pendingProposals ? `${row.nba.pendingProposals} 提案待批` : "",
    row.unread ? `${row.unread} 未读` : "",
    row.caseId,
  ].filter(Boolean);

  entry.append(node("span", "", badge), node("b", "", row.title), node("small", "", subParts.join(" · ")));
  entry.onclick = () => onSelect(row);
  return entry;
}
