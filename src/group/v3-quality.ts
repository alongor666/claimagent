import { HttpClientError } from "../http-hardening";
import { getDb } from "../store";

// 四项自愿评分依次为关怀、掌控感、速度、便捷。与原回访事件同一事务，只收一次。
export function readRatings(roomId: string): number[] | null {
  const row = getDb().prepare("SELECT scores FROM group_v3_ratings WHERE room_id = ?")
    .get(roomId) as { scores: string } | undefined;
  return row ? JSON.parse(row.scores) : null;
}

export function saveRatings(roomId: string, scores: unknown, action: "good" | "low") {
  if (!Array.isArray(scores) || scores.length !== 4 ||
      !scores.every(value => Number.isInteger(value) && value >= 1 && value <= 5)) {
    throw new HttpClientError(400, "请为四项体验各选择一至五星");
  }
  if (action === "good" && scores.some(value => value <= 2)) {
    throw new HttpClientError(400, "体验不佳，请记录待跟进的问题");
  }
  getDb().prepare("INSERT INTO group_v3_ratings(room_id, scores, recorded_at) VALUES (?, ?, ?)")
    .run(roomId, JSON.stringify(scores), Date.now());
}
