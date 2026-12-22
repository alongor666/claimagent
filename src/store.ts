import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { route } from "./rules/engine";
import { resolveSqliteBusyTimeoutMs } from "./shutdown";
import type { CaseFacts, Decision } from "./types";

const DB_PATH = process.env.DB_PATH ?? path.join("data", "claimagent.db");
const SEED_PATH = path.join("data", "seed.json");

export interface CaseRecord {
  id: string;
  label: string;
  facts: CaseFacts;
  decision: Decision;
  demo?: Record<string, unknown>;
}

let db: DatabaseSync | null = null;

function seedRows(): CaseRecord[] {
  const raw = fs.readFileSync(SEED_PATH, "utf-8");
  const seeds = JSON.parse(raw) as Array<{
    id: string;
    label: string;
    facts: CaseFacts;
    demo?: Record<string, unknown>;
  }>;
  return seeds.map((s) => ({
    id: s.id,
    label: s.label,
    facts: s.facts,
    decision: route(s.facts),
    demo: s.demo,
  }));
}

export function initStore(): void {
  if (db) {
    try { closeStore(); } catch (err) {
      console.error("[store] 重开前关闭旧数据库失败:", err instanceof Error ? err.message : String(err));
    }
  }
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(`PRAGMA busy_timeout = ${resolveSqliteBusyTimeoutMs()};`);
  db.exec(`
    CREATE TABLE IF NOT EXISTS cases (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      facts TEXT NOT NULL,
      decision TEXT NOT NULL,
      demo TEXT
    )
  `);

  const count = db.prepare("SELECT COUNT(*) AS c FROM cases").get()?.c as number;
  if (count > 0) return;

  const insert = db.prepare(
    "INSERT INTO cases (id, label, facts, decision, demo) VALUES (?, ?, ?, ?, ?)",
  );
  for (const row of seedRows()) {
    insert.run(
      row.id,
      row.label,
      JSON.stringify(row.facts),
      JSON.stringify(row.decision),
      row.demo ? JSON.stringify(row.demo) : null,
    );
  }
}

export function getDb(): DatabaseSync {
  if (!db) throw new Error("store not initialized");
  return db;
}

export function closeStore(): void {
  const current = db;
  db = null;
  if (!current) return;
  current.close();
}

export function listCases(): CaseRecord[] {
  if (!db) throw new Error("store not initialized");
  const rows = db.prepare("SELECT * FROM cases ORDER BY id").all() as Array<{
    id: string;
    label: string;
    facts: string;
    decision: string;
    demo: string | null;
  }>;
  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    facts: JSON.parse(r.facts) as CaseFacts,
    decision: JSON.parse(r.decision) as Decision,
    demo: r.demo ? (JSON.parse(r.demo) as Record<string, unknown>) : undefined,
  }));
}

export function getCase(id: string): CaseRecord | undefined {
  return listCases().find((c) => c.id === id);
}
