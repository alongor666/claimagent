import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { isAbsolute } from "node:path";

const digestShape = /^[a-f0-9]{64}$/;
const referenceShape = /^[A-Za-z0-9_-]{8,80}$/;

// 配置快照与复核回执由受控运维入口装载，应用只读。
export function readPrivateV3Config(path: string | undefined) {
  if (!path || !isAbsolute(path)) return null;
  try {
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
    try {
      const metadata = fstatSync(fd);
      if (!metadata.isFile() || metadata.size > 8192 ||
          (process.platform !== "win32" && (metadata.mode & 0o027) !== 0)) return null;
      const bytes = Buffer.alloc(8193);
      const count = readSync(fd, bytes);
      return count > 0 && count <= 8192 ? bytes.subarray(0, count) : null;
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }
}

export interface ImprovementGrant {
  batch: string;
  managerHash: string;
  expiresAt: number;
  approvalRef: string;
  policyDigest: string;
}

export function readImprovementGrant(batch: string | undefined, now = Date.now()): ImprovementGrant | null {
  const path = process.env.CLAIM_V3_IMPROVEMENT_CONFIG;
  if (!path || !batch || batch !== process.env.CLAIM_V3_EXPERIENCE_BATCH) return null;
  const policy = readPrivateV3Config(path);
  const proof = readPrivateV3Config(path + ".review.json");
  if (!policy || !proof) return null;
  try {
    const config = JSON.parse(policy.toString("utf8"));
    const review = JSON.parse(proof.toString("utf8"));
    const { managerHash, configuredByHash, reviewerHash, expiresAt } = config;
    const { reviewedByHash, reviewedAt, approvalRef, policyDigest } = review;
    const roles = [managerHash, configuredByHash, reviewerHash];
    if (config.batch !== batch || roles.some(value => typeof value !== "string" || !digestShape.test(value)) ||
        new Set(roles).size !== roles.length || reviewedByHash !== reviewerHash ||
        !Number.isSafeInteger(expiresAt) || expiresAt <= now ||
        !Number.isSafeInteger(reviewedAt) || reviewedAt <= 0 || reviewedAt > now ||
        typeof approvalRef !== "string" || !referenceShape.test(approvalRef) ||
        policyDigest !== createHash("sha256").update(policy).digest("hex")) return null;
    return { batch, managerHash, expiresAt, approvalRef, policyDigest };
  } catch {
    return null;
  }
}
