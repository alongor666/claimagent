#!/usr/bin/env bash
# 校验官方发布包后扫描提交区间。先验证两端，避免缺失历史被当成空结果。
set -euo pipefail
base=$(git rev-parse --verify --end-of-options "${1:-origin/main}^{commit}")
head=$(git rev-parse --verify --end-of-options "${2:-HEAD}^{commit}")
git merge-base "$base" "$head" >/dev/null
version=8.30.1
case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) target=linux_x64; digest=551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb ;;
  Linux-aarch64) target=linux_arm64; digest=e4a487ee7ccd7d3a7f7ec08657610aa3606637dab924210b3aee62570fb4b080 ;;
  Darwin-arm64) target=darwin_arm64; digest=b40ab0ae55c505963e365f271a8d3846efbc170aa17f2607f13df610a9aeb6a5 ;;
  Darwin-x86_64) target=darwin_x64; digest=dfe101a4db2255fc85120ac7f3d25e4342c3c20cf749f2c20a18081af1952709 ;;
  *) echo '未登记该平台的校验和' >&2; exit 2 ;;
esac
asset="gitleaks_${version}_${target}.tar.gz"
archive="$HOME/.gitleaks-ci/v$version/$asset"
work=$(mktemp -d)
trap 'rm -f "$work/$asset" "$work/gitleaks"; rmdir "$work"' EXIT
if [[ ! -f "$archive" ]]; then
  archive="$work/$asset"
  curl -fsSL --retry 3 --max-time 90 -o "$archive" \
    "https://github.com/gitleaks/gitleaks/releases/download/v$version/$asset"
fi
[[ "$(shasum -a 256 "$archive" | cut -d ' ' -f 1)" == "$digest" ]] || {
  echo '发布包校验失败' >&2; exit 2;
}
tar -xzf "$archive" -C "$work" gitleaks
"$work/gitleaks" git --redact --no-banner --log-opts="--diff-merges=first-parent $base..$head" .
