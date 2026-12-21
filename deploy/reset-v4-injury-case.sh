#!/usr/bin/env bash
# V4 双方涉人伤单案隔离服务（8792）一键复位脚本（部署于 /opt/claimagent-v4-injury/ops/reset.sh，ADR 0042）。
# 硬护栏：仅允许操作 /opt/claimagent-v4-injury/data/v4-injury.db 与 claimagent-v4-injury.service，
# 绝不触碰现役十组常驻目录 /opt/claimagent/（8790）或单方车损目录 /opt/claimagent-v4-single/（8791）。
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "请以 root 身份执行复位脚本" >&2; exit 1; }

readonly SERVICE="claimagent-v4-injury.service"
readonly TARGET_DB="/opt/claimagent-v4-injury/data/v4-injury.db"
readonly SEATS_JSON="/opt/claimagent-v4-injury/ops/seats.json"
readonly ARCHIVE_DIR="/opt/claimagent-v4-injury/ops/archive"

case "$TARGET_DB" in
  /opt/claimagent-v4-injury/data/v4-injury.db) ;;
  *) echo "安全拦截：非法目标库路径 $TARGET_DB" >&2; exit 1 ;;
esac

mode="${1:---clean}"
archive="0"
new_batch=""

while [ $# -gt 0 ]; do
  case "$1" in
    --clean) mode="--clean"; shift ;;
    --archive) archive="1"; shift ;;
    --new-batch)
      mode="--new-batch"
      new_batch="${2:-}"
      [ -n "$new_batch" ] || { echo "--new-batch 缺少批次号" >&2; exit 1; }
      shift 2
      ;;
    *) echo "用法：$0 [--clean] [--archive] | [--new-batch <batch-id>]" >&2; exit 1 ;;
  esac
done

wait_health() {
  local url="$1"
  local label="$2"
  for _ in $(seq 1 20); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' "$url" || true)" = "200" ]; then
      echo "✓ ${label} 健康检查 200"
      return 0
    fi
    sleep 0.5
  done
  echo "✗ ${label} 健康检查未就绪：$url" >&2
  return 1
}

if [ "$mode" = "--new-batch" ]; then
  node -e '
    const fs = require("node:fs");
    const [file, batch] = process.argv.slice(1);
    if (!/^[\w-]{1,64}$/.test(batch)) throw new Error("批次号须为 1-64 位字母/数字/下划线/短横线");
    const cfg = JSON.parse(fs.readFileSync(file, "utf8"));
    cfg.batch = batch;
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
  ' "$SEATS_JSON" "$new_batch"
  systemctl restart "$SERVICE"
  wait_health "http://127.0.0.1:8792/demos/claimagent-v4-injury/api/health" "8792 双方涉人伤单案服务"
  wait_health "http://127.0.0.1:8790/demos/claimagent/api/health" "8790 十组常驻"
  echo "已切换双方涉人伤单案批次为：${new_batch}"
  exit 0
fi

systemctl stop "$SERVICE"
if [ "$archive" = "1" ] && [ -f "$TARGET_DB" ]; then
  mkdir -p "$ARCHIVE_DIR"
  chmod 700 "$ARCHIVE_DIR"
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  cp -a "$TARGET_DB" "${ARCHIVE_DIR}/v4-injury-${ts}.db"
  chmod 600 "${ARCHIVE_DIR}/v4-injury-${ts}.db"
fi
rm -f -- "$TARGET_DB" "${TARGET_DB}-wal" "${TARGET_DB}-shm"
systemctl start "$SERVICE"
wait_health "http://127.0.0.1:8792/demos/claimagent-v4-injury/api/health" "8792 双方涉人伤单案服务"
wait_health "http://127.0.0.1:8790/demos/claimagent/api/health" "8790 十组常驻"
echo "✓ V4 双方涉人伤单案隔离库已复位至待报案初态"
