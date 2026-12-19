# 开发拓扑与协作枢纽

> **定位**：本文定义 ClaimAgent 的抽象节点角色、代码与发布流、研发态与运维态双轨边界及跨环境工作原则。**只描述公开、通用的拓扑事实**；具体主机、地址、账号、私有脚本与常驻服务标识仅存放在不入库的 `private/` 目录。历史沿革查 `git log` 与 [决策记录](decisions/README.md)。

---

## 一、事实源与优先级

| 类别 | 唯一事实源 | 边界说明 |
| :--- | :--- | :--- |
| 代码、规则、治理与门禁 | 本仓 `main`（[AGENTS.md](../AGENTS.md)、[governance/](governance/README.md)、[decisions/](decisions/README.md)） | 所有研发与代理会话先以刷新后的 `origin/main` 为准 |
| 私有运维、部署参数与平台接入 | 主维护端本地 `private/` | `user-only`，永不入库；真实主机、域名、账号、Webhook 与敏感词清单仅留此层 |
| CI 必需检查与合并状态 | GitHub Actions 与分支保护规则 | 活状态以 GitHub API 为唯一权威，文档只记设计意图 |
| 外部共享记忆 / 聊天记录 | 仅作导航线索 | 与代码或文档冲突时一律以本仓和现查结果为准 |

---

## 二、抽象节点角色

> 下表仅记**角色与边界**；不登记真实主机名、SSH 别名、IP、域名、个人目录路径、登录账号或跨仓私有基础设施。

| 角色 | 检出与资产（占位） | 职责与边界 |
| :--- | :--- | :--- |
| **开发终端** | 隔离 Git worktree（`<dev-worktree>`） | 日常编码、分支隔离、本地类型检查/测试/浏览器回归与合成预览。**无生产服务**，不持有生产发布入口与线上凭据 |
| **受控主维护与发布节点** | 主维护检出（`<maintainer-repo>`）+ 完整 `private/` | 保管完整私有运维档案、发布记录、本地敏感词清单、内部知识/门户派生脚本及受控生产发布入口。多检出并存时须核对跟踪 `origin/main` 且含完整 `private/` 的目录，勿误用历史旧检出 |
| **其他跨仓宿主** | 独立仓库与设施 | 非本项目职责的 ETL、数仓或跨仓发布宿主**不托管** ClaimAgent 发布入口，排查本项目时勿跨仓误查 |
| **内部知识共享节点** | 内网受控共享目录 | 仅按获准清单接收脱敏/受控知识镜像，与公开仓严格隔离 |
| **托管生产环境** | `<host>` · `<base>` | 复用既有平台登录闸承载应用与受管静态资源（含 `/demos/claimagent/` 及独立挂载）。**仅跑合成业务数据**；独立门户 `/portal/` 不随公开仓发布 |

---

## 三、代码、知识与发布流

```text
开发终端 / 任意授权终端 (隔离 Git worktree)
  │  小步提交 → 分支 → PR (禁止直推 main)
  ▼
GitHub 仓 (main)
  ├── 仓内必需门禁 (ADR 0031):
  │     ├── Typecheck, test and sanitize (ci.yml)
  │     └── Scan for sensitive content (sanitization.yml)
  └── 状态快照 (status.yml, 产物不写回 main)
  │
  ▼  (须人工明确授权本次发布后执行；Agent 不得自行发布)
受控主维护与发布节点 (<maintainer-repo> + private/)
  ├── 发布前预检 → 构建产物与受管静态资源 (排除独立 /portal/)
  └── 备份 → 预演同步 → 同步 → 重启 → 健康检查与登录态探针
  ▼
托管生产环境 (<host> · 复用平台登录闸)
  └── 线上复验: 未登录 302/401、登录后 200、授权会话 + 合成案取证

私有协作旁路 (不入公开仓，细则见 private/):
  ├── 内部群协作服务 ── 通知与协同
  └── 私有知识/门户发布流程 ── 须显式批准后同步
```

> 门禁解耦说明：依 [ADR 0031](decisions/0031-decouple-production-drift-from-pr-gate.md)，外部 `Production drift gate` 已与主干 PR 合并门禁解耦，仅保留只读线上巡检、发布预检与基线核验用于运维和发布侧。线上漂移阻断下一次发布，但不锁死无关代码合入 `main`。

---

## 四、研发态与运维态双轨边界

| 维度 | 研发态（PR 合入） | 运维态（发布与线上复验） |
| :--- | :--- | :--- |
| **前置条件** | 关联本仓 `OPEN` 任务卡（`Closes #N`）、非草稿、同步最新 `main`、无冲突 | 明确取得本次发布授权、基于已合并且主干 CI 全绿的提交 |
| **自动化检查** | `Typecheck, test and sanitize`、`Scan for sensitive content` | 发布预检、备份、同步预演、健康检查、登录态 302/401 与 200 探针 |
| **执行权限** | 普通 PR 可按 [ADR 0015](decisions/0015-agent-pr-merge.md) 在职责范围内通过门禁后由 Agent 合并；**普通冻结路径变更须 Owner 显式授权（含 `[policy-override]`）**；**涉及 `AGENTS.md`、`AGENTS.override.md` 及等效工具加载入口的 PR 不适用 ADR 0015，依 [ADR 0029](decisions/0029-owner-only-agent-policy.md) 须所有者本人审批最新提交并手动合并** | **Agent 不得自行发布**；分支保护与规则集变更须 Owner 专项授权 |
| **失败语义** | 任一必需检查红、存在未解决阻断项或越过授权边界 → 禁止合并 | 任一预检/探针失败 → 中止或按备份回滚 |
| **证据口径** | 本地/CI 合成验证标为「已实现」 | 仅线上真实平台会话 + 合成案核对完成的结果可标为「部署后已验证」 |

构建、同步、回滚、分支保护只读核查与 PR 核验命令以 [部署与主干规则集](governance/deploy-and-ruleset.md) 和 [只读核验 PR](pr-verification.md) 为准，本文不重复维护命令副本。

---

## 五、安全与脱敏红线

- 公开仓内容边界、敏感模式与贡献者自查清单以 [08 · 脱敏策略](08-sanitization.md) 和 [AGENTS.md](../AGENTS.md) 为准；任何 `private/` 资产、个人目录路径、真实主机/别名、内部服务标识与凭据均不得入库。
- 平台接入与线上访问控制边界以 [AGENTS.md §11](../AGENTS.md#11-内部平台与访问控制) 与 [内部平台约定](governance/internal-platform.md) 为准；受保护的观察镜像页（如 `v4-live-stage.html`、`v5-show.html`）在匿名访问时返回 `401`，本机预览应在带隔离会话 Cookie 的独立浏览器窗口中查看。
- 跨环境连接参数一律通过受控本地配置提供并 fail-closed 报错，禁止在仓库脚本中硬编码真实地址或凭据。

---

## 六、跨环境工作选路

| 场景 | 推荐通道 | 说明 |
| :--- | :--- | :--- |
| 同仓改代码、修界面、补测试、提 PR | 开发终端 + 隔离 Git worktree | 保持分支与 `origin/main` 同步，不在远端拼 shell 脚本隔空改业务代码 |
| 查完整 `private/` 运维档案、执行获准发布、维护私有协作服务 | 受控主维护与发布节点（`<maintainer-repo>`） | 真实主机别名、目录路径、连通排障与非交互 `PATH` 说明仅记录于 `private/` |
| 查跨仓业务数据或独立 ETL 链路 | 对应责任仓库与宿主 | 与 ClaimAgent 无关，不混用发布入口 |

推送前检查与 PR 只读核验命令入口：

- 常用检查命令（含 Windows `python` 差异）：见 [AGENTS.md §5](../AGENTS.md#5-常用命令)（全量验证统一使用 `bun run check`，依 [ADR 0026](decisions/0026-bun-package-manager.md)）。
- 推送前工作区与提交区间扫描（含 `scripts/scan-commits.sh`）及 PR 核验：见 [只读核验 PR](pr-verification.md)。
- 部署、反代、回滚与分支保护只读核查：见 [部署与主干规则集](governance/deploy-and-ruleset.md)。

---

## 七、维护约定与关联文档

- **维护约定**：抽象角色、门禁策略或研发/运维边界变化时，同 PR 更新本文；涉及不可逆拓扑、权限模型、公开仓边界或门禁契约变更，须先走 [变更闸门](governance/change-gate.md) 新增 ADR。
- **关联文档**：
  - [08 · 开源脱敏策略](08-sanitization.md)
  - [09 · 协作与交付模型](09-collaboration-and-delivery.md)
  - [部署与主干规则集](governance/deploy-and-ruleset.md)
  - [只读核验 PR](pr-verification.md)
  - [ADR 0015 · Agent 按经验证的门禁合并 PR](decisions/0015-agent-pr-merge.md)
  - [ADR 0026 · 统一使用 Bun 包管理器](decisions/0026-bun-package-manager.md)
  - [ADR 0029 · 仓库指令文件由所有者本人审批合并](decisions/0029-owner-only-agent-policy.md)
  - [ADR 0031 · 生产漂移检查与 PR 合并门禁解耦](decisions/0031-decouple-production-drift-from-pr-gate.md)
