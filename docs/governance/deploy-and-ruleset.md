# 部署与主干规则集

本文件是部署与分支保护的实操说明。命令与阈值以本文件为准，其他文档只留指针。

---

## 1. 构建

```bash
npm run check                                   # typecheck + test
npx esbuild src/server.ts --bundle \
  --platform=node --format=cjs --target=node22 \
  --outfile=dist/server.cjs --external:node:sqlite
```

产物：`dist/server.cjs`（单文件，仅依赖 Node 内置 `node:sqlite`）。
运行时要求 Node ≥ 22.5，且 `node:sqlite` 可用（本地实测 v22.23.5 无需额外 flag）。

## 2. 部署

```bash
# 1) 上传产物与静态资源
rsync -az dist/server.cjs <host>:/opt/claimagent/
rsync -az --delete web/ <host>:/opt/claimagent/web/
rsync -az data/seed.json <host>:/opt/claimagent/data/

# 2) 首次安装 systemd 服务（后续只需 restart）
systemctl daemon-reload && systemctl enable --now claimagent

# 3) 重启并验证
systemctl restart claimagent
curl -s http://127.0.0.1:8790/<base>/api/health
```

systemd 关键项：

```ini
[Service]
WorkingDirectory=/opt/claimagent
Environment=PORT=8790
Environment=BASE_PATH=/demos/claimagent
ExecStart=/usr/local/bin/node /opt/claimagent/server.cjs
Restart=always
```

## 3. 反向代理

1. 备份现有 nginx 片段（带时间戳）。
2. 追加 `deploy/nginx-claimagent.conf` 中的 location。
3. `nginx -t` 通过后再 `systemctl reload nginx`。
4. 公网验证：健康检查、首页、静态资源、关键 API 均 200。

## 4. 主干规则集

公开仓不启用 CODEOWNERS 文件；用 GitHub 分支保护强制「PR + 1 人类 approve」：

```bash
gh api --method PUT repos/<owner>/<repo>/branches/main/protection \
  --input - <<'JSON'
{
  "required_status_checks": null,
  "enforce_admins": false,
  "required_pull_request_reviews": {
    "required_approving_review_count": 1,
    "dismiss_stale_reviews": true
  },
  "restrictions": null,
  "allow_force_pushes": false,
  "allow_deletions": false
}
JSON
```

- `enforce_admins: false`：owner 保留 bypass，避免被自己的规则锁死。
- 必需检查由 CI 展示；如需强制，先把 job 名固定为稳定上下文再加 `required_status_checks`。
- 协作者只能通过 PR 进入主干；Agent 无合并权。

验证：

```bash
gh api repos/<owner>/<repo>/branches/main/protection \
  --jq '{reviews: .required_pull_request_reviews.required_approving_review_count, admins: .enforce_admins.enabled}'
```

## 5. 回滚

| 层级 | 回滚动作 |
| :--- | :--- |
| 应用 | 重新上传上一版 `server.cjs` + `systemctl restart claimagent` |
| 反向代理 | 恢复备份片段 + `systemctl reload nginx` |
| 规则集 | `gh api --method DELETE repos/<owner>/<repo>/branches/main/protection` |

回滚后必须重新跑健康检查与首页验证，不能只看服务 `active`。
