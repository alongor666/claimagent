# AGENTS.md

> 给所有编码代理（人 + Agent）的仓库工作地图。先读本文件，再按任务进入 `docs/governance/`。
> 本文件是治理正本；子目录规则（如 `docs/governance/rules.md`）只加严、不放松。

## 1. 语言与优先级

- 回复与文档使用中文；指标用中文全称，不堆英文缩写。
- 指令优先级：系统指令 > 开发者指令 > 本文件 > `docs/governance/` > 其他文档。
- 下层与上层冲突时以上层为准。
- 发现治理条款与工程实践冲突：**举证 + 走 CHANGE GATE 提修法**，不得沉默绕过。

## 2. 合并链与评审

- **一切改动走分支 + PR**；禁止直推 `main`，禁止强推、禁止删除主干。
- 合并前必需检查全绿：`CI`（typecheck + unit test + governance + sanitization）。
- PR 不要求固定批准人数。按需发起独立评审，结论直接留在 PR，详见 [决策 0004](docs/decisions/0004-optional-pr-review.md)。
- **Agent 权限**：可建分支、提 PR、评论，并按 [决策 0015](docs/decisions/0015-agent-pr-merge.md) 合并职责范围内通过门禁的 PR。不得自行发布或擅改保护规则。
- 未解决的严重正确性、安全或数据问题阻塞合并；作者不得单方降级或关闭。
- 合并后检查实际合并提交；主干 CI 绿才算完成。

## 3. 工作方式

- 动手前先搜现有实现与文档，禁止凭空假设「不存在」。
- **先删后加**：新增模块/脚本前先 grep 既有实现，并在 PR 写明为何不够用；一次性脚本随任务同一个 PR 删除。
- 小步提交；范围过大先拆，避免把独立问题混成一个难以验证的改动。
- 保留无关改动，不擅自回滚或清理他人的工作。
- 包管理器统一 `bun`（`bun install` / `bun run`，锁文件 `bun.lock`）；运行引擎保持 Node ≥ 22.5（`node:sqlite` 依赖，Bun 运行时暂不支持）。
- 不提交：`private/`、`.env`、`data/*.db`、`dist/`、真实客户数据、内部名单与地址。
- 演示与测试数据一律合成，并在文中标注「示例/合成」。

## 4. 验证原则

- 先执行验证，再声称完成；给出**可复现命令 + 真实输出**。
- 声称「已完成」至少满足：`bun run check` 通过 + CI 绿 + 可预览。
- 前端改动至少 `bun run typecheck` 并打开页面走一遍。
- 禁止把「应该能过」「看着对」当证据；未运行项要说明原因。

## 5. 常用命令

```bash
bun install          # 安装依赖（本地缓存冲突时加 --cache-dir ./.bun-cache）
bun run dev          # 启动开发服务 http://127.0.0.1:8790
bun run typecheck    # 类型检查
bun run test         # 单元测试（不要用内置 bun test）
bun run check        # typecheck + test
python3 scripts/check-sanitization.py   # 脱敏门禁；Windows 用 python
python3 scripts/check-governance.py     # 治理门禁；Windows 用 python
```

## 6. 仓库地图

| 路径 | 用途 | 修改约束 |
| :--- | :--- | :--- |
| `src/rules/` | 规则引擎与阈值 | frozen，改阈值须 ADR |
| `src/agents/` | Agent 编排样例 | 需对应任务卡 |
| `src/server.ts` | API 与静态服务 | 需测试 |
| `web/` | 双屏演示界面 | 需页面自查 |
| `tests/` | 单元与边界测试 | 不允许孤儿测试 |
| `docs/governance/` | 治理规则 | frozen |
| `docs/decisions/` | 决策记录（ADR） | append-only |
| `templates/` | 任务卡 / Agent 卡 / 决策模板 | 可增改 |
| `deploy/` | 部署片段 | 需回滚方案 |
| `private/` | 内部原件 | user-only，永不入库 |

## 7. 交付要求

- PR 一律 ready（非 draft）；描述包含：改了什么、如何验证、数据与脱敏、剩余风险与回滚。
- 多文件重构完成后，同步更新受影响的索引与文档。
- 需要提交、推送、建 PR 时直接执行，不要只停留在建议层。
- 任务卡必须写清：目标、范围（含禁止项）、验收判据、约束、证据。

## 8. 治理分层

| 档位 | 路径 | 规则 |
| :--- | :--- | :--- |
| **frozen** | `AGENTS.md`、`docs/governance/**`、`src/rules/engine.ts` 阈值、`scripts/check-sanitization.py` | 修改须 owner 显式授权，PR 标题或提交信息含 `[policy-override]` |
| **append-only** | `docs/decisions/**` | 只新增，不改历史；编号递增，五要素齐全 |
| **user-only** | `private/**`、本机共享记忆、本机配置 | 永不提交、永不外发 |

## 9. 变更闸门（CHANGE GATE）

以下改动必须先写 ADR（`docs/decisions/NNNN-*.md`），未登记不得实施：

- 不可逆或难以回滚的改动（数据模型、公开 API、部署拓扑）。
- 跨模块契约变更（`CaseEvent` / `Decision` / `OutboundMessage`）。
- 规则阈值、权限模型、合并链、可见性的变更。
- 公开仓内容边界的变化。

ADR 五要素：**背景 / 选项 / 决定 / 后果 / 回滚**。细节见 `docs/governance/change-gate.md`。

## 10. 共享记忆

- 外部共享记忆只做导航与历史压缩；**项目事实以本仓代码与文档为准**。
- 记忆与本仓冲突时，更新记忆或标记「待验证/已过期」。
- 不写入密码、token、真实客户数据、完整对话、内部名单。
- 本地桥接文件（`MEMORY.md`、`.trae/`、`.agents/`）不入库。

## 11. 内部平台与访问控制

- 本项目是公司内部项目，部署在既有生产平台上：**优先复用，不重复建设**。
- 所有页面与接口默认继承平台登录态；禁止自建账号体系、共享访问码或匿名入口。
- 新路由上线前必须验证：未登录访问返回 302/401，登录后返回 200。
- 共享能力：托管、反向代理、登录会话、日志、监控、模型网关。改动共享网关配置须：备份 → `nginx -t` → reload → 验证 → 保留回滚命令。
- 具体平台集成细节只写在 `private/`，不进入公开文档。
