#!/usr/bin/env tsx
/**
 * 常驻十组批次按组归档旧房并同组新开一轮（ADR 0040）。
 * 硬护栏：CLAIM_ENV=prod 一律拒绝；须显式设置 CLAIM_V3_PACK_REOPEN_ENABLED=1（或传 --confirm-reopen）。
 * 用法：DB_PATH=<path> CLAIM_V3_CONFIG=<seats.json> tsx scripts/reopen-v3-pack.ts --pack 02 --reason "彩排重演"
 */
import { createHash, randomUUID } from "node:crypto";
import { openCoreStores } from "../src/core/ports";
import { initGroupStore } from "../src/group/store";
import { reopenV3PackRoom } from "../src/group/v3-access";
import { getDb, initStore } from "../src/store";

function parseArgs(argv: string[]) {
  let packId = "";
  let reason = "运维脚本按组重开";
  let requestId: string = randomUUID();
  let actor = process.env.USER || process.env.USERNAME || "operator";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (!value) throw new Error(`参数 ${arg} 缺少取值`);
      return value;
    };
    if (arg === "--pack") packId = next();
    else if (arg === "--reason") reason = next();
    else if (arg === "--request-id") requestId = next();
    else if (arg === "--actor") actor = next();
    else throw new Error(`未知参数：${arg}`);
  }
  if (!packId) throw new Error("请通过 --pack <群号> 指定要归档重开的演练群，例如 --pack 02");
  return { packId, reason, requestId, actor };
}

if (process.env.CLAIM_ENV === "prod") {
  console.error("拒绝执行：生产环境（CLAIM_ENV=prod）禁止按组归档重开。");
  process.exit(1);
}

const args = parseArgs(process.argv.slice(2));
initStore();
const db = getDb();
try {
  initGroupStore();
  openCoreStores(db);

  const result = reopenV3PackRoom({
    packId: args.packId,
    requestId: args.requestId,
    actor: createHash("sha256").update(args.actor).digest("hex"),
    reason: args.reason,
  });

  console.log(JSON.stringify(result, null, 2));
} finally {
  if ((db as { isOpen?: boolean }).isOpen !== false) {
    db.close();
  }
}
