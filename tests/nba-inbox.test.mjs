import { describe, expect, it } from "vitest";
import { deriveUrgencyBand, renderNbaInboxItem, sortByNbaPriority } from "../web/core/nba-inbox.js";

function fakeDocument() {
  return {
    createElement(tag) {
      return {
        tag,
        className: "",
        textContent: "",
        children: [],
        dataset: {},
        attrs: {},
        setAttribute(key, value) {
          this.attrs[key] = value;
        },
        append(...nodes) {
          this.children.push(...nodes);
        },
      };
    },
  };
}

describe("共享待办优先级收件箱（Next Best Action）", () => {
  it("按后端 priorityRank → urgencyScore 排序，缺 nba 的旧数据按 urgent 兜底", () => {
    const rows = [
      { roomId: "a", packId: "P-A", urgent: false, nba: { priorityRank: 5, urgencyScore: 10 } },
      { roomId: "b", packId: "P-B", urgent: true },
      { roomId: "c", packId: "P-C", urgent: false, nba: { priorityRank: 2, urgencyScore: 100 } },
      { roomId: "d", packId: "P-D", urgent: false, nba: { priorityRank: 2, urgencyScore: 200 } },
    ];
    expect(sortByNbaPriority(rows).map((row) => row.roomId)).toEqual(["b", "d", "c", "a"]);
  });

  it("priorityRank 为 null/空值时按 urgent 兜底，不因 Number(null)=0 假充最高级", () => {
    const rows = [
      { roomId: "null-rank", packId: "P-N", urgent: false, nba: { priorityRank: null, urgencyScore: 5 } },
      { roomId: "rank-1", packId: "P-1", urgent: false, nba: { priorityRank: 1, urgencyScore: 5000 } },
      { roomId: "rank-5", packId: "P-5", urgent: false, nba: { priorityRank: 5, urgencyScore: 10 } },
    ];
    expect(sortByNbaPriority(rows).map((row) => row.roomId)).toEqual(["rank-1", "rank-5", "null-rank"]);
  });

  it("urgency band 与后端 5 级优先级一一对应", () => {
    expect(deriveUrgencyBand({ nba: { priorityRank: 1 } })).toBe("critical");
    expect(deriveUrgencyBand({ nba: { priorityRank: 2 } })).toBe("critical");
    expect(deriveUrgencyBand({ nba: { priorityRank: 3 } })).toBe("high");
    expect(deriveUrgencyBand({ nba: { priorityRank: 4 } })).toBe("high");
    expect(deriveUrgencyBand({ nba: { priorityRank: 5 } })).toBe("normal");
    expect(deriveUrgencyBand({ urgent: true })).toBe("critical");
    expect(deriveUrgencyBand({})).toBe("normal");
  });

  it("渲染直接采用后端 reasonTag 与 priorityRank，不重复提示提案与未读", () => {
    const previous = globalThis.document;
    globalThis.document = fakeDocument();
    try {
      const row = {
        roomId: "r1",
        caseId: "C-1",
        title: "合成案",
        unread: 3,
        urgent: true,
        nba: { priorityRank: 3, urgencyScore: 3000, reasonTag: "待秒批提案 ×1", pendingProposals: 1 },
      };
      const entry = renderNbaInboxItem(row, { activeRoomId: "r1", phaseLabel: "已核损", onSelect: () => {} });
      expect(entry.dataset.priorityRank).toBe("3");
      expect(entry.dataset.urgency).toBe("high");
      expect(entry.className).toContain("urgent");
      expect(entry.className).toContain("nba-high");
      expect(entry.children.at(-1).textContent).toBe("待秒批提案 ×1 · 3 未读 · C-1");
    } finally {
      globalThis.document = previous;
    }
  });
});
