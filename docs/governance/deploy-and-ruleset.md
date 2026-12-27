# 部署与主干规则集

本文件是部署与分支保护的实操说明。命令与阈值以本文件为准，其他文档只留指针。

---

## 1. 构建

```bash
bun run check                                   # typecheck + test
bunx esbuild src/server.ts --bundle \
  --platform=node --format=cjs --target=node22 \
  --outfile=dist/server.cjs --external:node:sqlite
```

产物：`dist/server.cjs`（单文件，仅依赖 Node 内置 `node:sqlite`）。
运行时要求 Node ≥ 22.5，且 `node:sqlite` 可用（本地实测 v22.23.5 无需额外 flag）。

## 2. 部署

```bash
# 1) 上传产物与静态资源
rsync -az dist/server.cjs <host>:/opt/claimagent/
# 从仓库根目录运行。预演与执行使用同一排除清单。
rsync -aniv --exclude-from=deploy/web-rsync.exclude "web/" <host>:/opt/claimagent/web/
rsync -az --exclude-from=deploy/web-rsync.exclude "web/" <host>:/opt/claimagent/web/
rsync -az data/seed.json <host>:/opt/claimagent/data/

# 2) 首次安装 systemd 服务（后续只需 restart）
systemctl daemon-reload && systemctl enable --now claimagent

# 3) 重启并验证
systemctl restart claimagent
curl -s http://127.0.0.1:8790/<base>/api/health
```

同步前备份受管静态文件并记录现有门户的可用性。禁止清空目标目录或镜像删除。预演清单不得包含独立门户、状态快照或删除项。同步后分别复核双屏、项目动态和已启用的门户，并确认两份状态快照的线上摘要与同步前一致。旧版静态文件如需清理，单独列出清单取得确认。

普通静态发布排除 `status/status.json` 和 `status/lifecycle-data.json`。更新这两份数据须单列发布范围，使用 `Main status snapshot` 的成功工件，核对 `status.json` 的 `metrics.lastCiSha`、`lifecycle-data.json` 的 `main.sha` 和两项必需检查均对应同一个已批准主干提交。更新前备份当前快照与批准基线。更新后核对两个线上响应的 SHA-256，并重跑生产漂移巡检。演练功能发布沿用现有场次批准记录。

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
4. 按平台登录规则验证，未登录返回 302 或 401，登录后健康检查、首页、静态资源和关键 API 返回 200。

## 4. 主干规则集

公开仓不启用 CODEOWNERS。仅做只读核查，避免用过时的配置示例覆盖在线保护。

```bash
gh api "repos/{owner}/{repo}/branches/main/protection" \
  --jq '{reviews: .required_pull_request_reviews, checks: .required_status_checks, admins: .enforce_admins.enabled, force: .allow_force_pushes.enabled, delete: .allow_deletions.enabled}'
gh api "repos/{owner}/{repo}/rules/branches/main"
```

- 核查传统保护和有效规则集。要求 PR、批准人数为 0、保留旧批准失效设置、禁强推与删除。
- GitHub Actions 的两项必需检查为 `Typecheck, test and sanitize` 和 `Scan for sensitive content`。不得清空必需检查。
- 当前未强制管理员执行保护。此配置不授予跳过检查的权限。出现偏差时交 owner 核实，Agent 不得擅自更改保护。

## 5. 回滚

| 层级 | 回滚动作 |
| :--- | :--- |
| 静态资源 | 从备份恢复受管文件，保留独立目录，复查入口 |
| 应用 | 重新上传上一版 `server.cjs` + `systemctl restart claimagent` |
| 反向代理 | 恢复备份片段 + `systemctl reload nginx` |
| 规则集 | 由 owner 从变更前备份恢复完整保护并复核两项必需检查，禁止删除保护 |

回滚后必须重新跑健康检查与首页验证，不能只看服务 `active`。
