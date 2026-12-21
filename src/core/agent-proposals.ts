import type { DatabaseSync } from "node:sqlite";
import { resolveSqliteBusyTimeoutMs } from "../shutdown";

export interface ProposalKey {
  proposalId: string;
  caseId: string;
  roomId: string;
}

export interface NewProposal extends ProposalKey {
  diagnosis: string;
  suggestedBody: string;
  actionsJson: string;
  evidenceJson: string;
  intervention: "automatic" | "advisor" | "human_takeover";
  expiresOnMessageId: string | null;
  createdAt: number;
}

type ReviewDecision =
  | { status: "approved"; finalBody: string }
  | { status: "rejected"; rejectReason: string };

interface Review {
  currentMessageId: string | null;
  manualTakeover: boolean;
  reviewerId: string;
  reviewedAt: number;
  decision: ReviewDecision;
}

type ProposalStatus = "pending" | "approved" | "rejected" | "expired";
interface Proposal extends NewProposal {
  status: ProposalStatus;
  finalBody: string | null;
  rejectReason: string | null;
  reviewerId: string | null;
  reviewedAt: number | null;
}

// 与领域事件使用同一连接时，提案处置和审计事件可以参加调用方的同一事务。
export function openAgentProposals(db: DatabaseSync) {
  db.exec(`
    PRAGMA busy_timeout = ${resolveSqliteBusyTimeoutMs()};
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS agent_proposals (
      proposal_id TEXT PRIMARY KEY NOT NULL,
      case_id TEXT NOT NULL,
      room_id TEXT NOT NULL,
      diagnosis TEXT NOT NULL,
      suggested_body TEXT NOT NULL,
      actions_json TEXT NOT NULL CHECK (json_valid(actions_json)),
      evidence_json TEXT NOT NULL CHECK (json_valid(evidence_json)),
      intervention TEXT NOT NULL CHECK (intervention IN ('automatic', 'advisor', 'human_takeover')),
      expires_on_message_id TEXT,
      created_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'expired')),
      final_body TEXT,
      reject_reason TEXT,
      reviewer_id TEXT,
      reviewed_at INTEGER
    ) STRICT;
  `);

  const insert = db.prepare(`
    INSERT INTO agent_proposals (
      proposal_id, case_id, room_id, diagnosis, suggested_body, actions_json, evidence_json,
      intervention, expires_on_message_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const read = db.prepare(`
    SELECT proposal_id AS proposalId, case_id AS caseId, room_id AS roomId, diagnosis,
      suggested_body AS suggestedBody, actions_json AS actionsJson, evidence_json AS evidenceJson,
      intervention, expires_on_message_id AS expiresOnMessageId, created_at AS createdAt, status,
      final_body AS finalBody, reject_reason AS rejectReason, reviewer_id AS reviewerId, reviewed_at AS reviewedAt
    FROM agent_proposals WHERE proposal_id = ? AND case_id = ? AND room_id = ?
  `);
  // 在更新前固定一次裁定，让状态和留痕使用同一个结果。
  const settle = db.prepare(`
    WITH outcome AS MATERIALIZED (
      SELECT proposal_id,
        CASE WHEN expires_on_message_id IS NOT ? OR ? = 1 THEN 'expired' ELSE ? END AS next_status
      FROM agent_proposals
      WHERE proposal_id = ? AND case_id = ? AND room_id = ? AND status = 'pending' AND intervention = 'advisor'
    )
    UPDATE agent_proposals AS proposal
    SET status = outcome.next_status,
      final_body = CASE WHEN outcome.next_status = 'approved' THEN ? END,
      reject_reason = CASE WHEN outcome.next_status = 'rejected' THEN ? END,
      reviewer_id = ?, reviewed_at = ?
    FROM outcome
    WHERE proposal.proposal_id = outcome.proposal_id
    RETURNING status
  `);

  return {
    create(proposal: NewProposal) {
      insert.run(
        proposal.proposalId, proposal.caseId, proposal.roomId, proposal.diagnosis,
        proposal.suggestedBody, proposal.actionsJson, proposal.evidenceJson, proposal.intervention,
        proposal.expiresOnMessageId, proposal.createdAt,
      );
    },

    get(key: ProposalKey): Proposal | undefined {
      return read.get(key.proposalId, key.caseId, key.roomId) as unknown as Proposal | undefined;
    },

    // 当前消息和接管状态由已授权调用方在业务事务内读取后传入。
    // 采纳只记录顾问决策，后续发送及回执仍由业务编排处理。
    review(key: ProposalKey, review: Review): Exclude<ProposalStatus, "pending"> | undefined {
      const { decision } = review;
      const result = settle.get(
        review.currentMessageId, Number(review.manualTakeover), decision.status,
        key.proposalId, key.caseId, key.roomId,
        decision.status === "approved" ? decision.finalBody : null,
        decision.status === "rejected" ? decision.rejectReason : null,
        review.reviewerId, review.reviewedAt,
      );
      return result?.status as Exclude<ProposalStatus, "pending"> | undefined;
    },
  };
}
