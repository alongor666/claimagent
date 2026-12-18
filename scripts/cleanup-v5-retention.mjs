// 示例：node scripts/cleanup-v5-retention.mjs /绝对路径/合成演练.db [--apply]
// 默认只统计。运行前由运维确认数据库、备份及结项范围。
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DatabaseSync } from "node:sqlite";

const [path, option, ...extra] = process.argv.slice(2);
if (!path || !isAbsolute(path) || (option !== undefined && option !== "--apply") || extra.length) {
  console.error("用法：node scripts/cleanup-v5-retention.mjs <合成演练数据库绝对路径> [--apply]");
  process.exit(2);
}
if (!statSync(path).isFile()) throw new Error("指定路径不是数据库文件");

const apply = option === "--apply";
const db = new DatabaseSync(path, { readOnly: !apply });
const cutoff = Date.now() - 30 * 86400_000;
const removed = "（原话已清理）";
const scope = `room_id IN (SELECT v.room_id FROM group_v3_rooms v JOIN group_journeys j USING(room_id)
  WHERE json_type(j.state_json, '$.stopAfterIntakeConfirmation') IN ('true','false')
    AND (v.active=0 OR created_at < ?))`;
const updates = [
  ["publicMessages", "group_messages", "body = ?", "visibility='all' AND body NOT IN ('',?)"],
  ["questionExcerpts", "group_question_resolutions", "question_excerpt = ?", "question_excerpt NOT IN ('',?)"],
  ["feedbackComments", "group_message_feedback", "comment = ?", "comment NOT IN ('',?)"],
  ["feedbackReceipts", "group_feedback_requests",
    "response_json = json_set(response_json, '$.feedback.comment', ?)",
    "json_extract(response_json, '$.feedback.comment') NOT IN ('',?)"],
];

try {
  db.exec("PRAGMA busy_timeout = 5000");
  db.exec(apply ? "BEGIN IMMEDIATE" : "BEGIN");
  const counts = {};
  for (const [key, table, set, where] of updates) {
    counts[key] = apply
      ? Number(db.prepare(`UPDATE ${table} SET ${set} WHERE ${where} AND ${scope}`).run(removed, removed, cutoff).changes)
      : Number(db.prepare(`SELECT count(*) AS count FROM ${table} WHERE ${where} AND ${scope}`).get(removed, cutoff).count);
  }
  db.exec("COMMIT");
  console.log(JSON.stringify({ applied: apply, counts }));
} catch (error) {
  if (db.isTransaction) db.exec("ROLLBACK");
  throw error;
} finally {
  db.close();
}
