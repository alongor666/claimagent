# 0022 · 包管理器由 npm 切换为 Bun

```yaml
id: 0022
date: 2026-12-17
owner: 薛成龙
status: accepted
```

## 背景

项目此前以 `npm` 作为唯一包管理器与脚本入口（`package-lock.json`、`npm ci`、`npm run`、`npx`），团队决定全仓统一使用 Bun。若只改个别脚本，会出现两套锁文件、CI 与本地安装结果不一致、文档与门禁命令漂移。需要明确 Bun 的使用范围，同时保留对 `node:sqlite` 的运行兼容性。

## 选项

| 选项 | 做法 | 优点 | 代价 |
| :--- | :--- | :--- | :--- |
| A | 维持 `npm` | 无需迁移 | 与全仓统一 Bun 的决定不一致 |
| B | 包管理器、脚本命令、锁文件与 CI/容器安装全部切到 Bun，运行引擎保持 Node ≥ 22.5 | 单一 `bun.lock`，命令全仓统一，`node:sqlite` 不受影响 | 需同步修改 CI、Dockerfile、文档与冻结的治理说明 |
| C | 连运行引擎也切到 Bun | 完全使用 Bun 生态 | Bun 1.3.14 不支持 `node:sqlite`，`src/server.ts` 等无法启动，风险不可接受 |

## 决定

采用 B。全仓以 Bun 1.3.14 作为包管理器与脚本命令：锁文件为 `bun.lock`（删除 `package-lock.json`），安装用 `bun install`（CI 用 `bun install --frozen-lockfile`），脚本用 `bun run`，一次性可执行用 `bunx`；`package.json` 标注 `packageManager`。运行引擎保持 Node ≥ 22.5（`node:sqlite` 依赖），CI 同时安装 Node 24 与 Bun 1.3.14，Docker 采用 Bun 安装依赖、Node 运行服务。

## 后果

- 影响 `package.json`、`bun.lock`（新增）、`package-lock.json`（删除）、`.github/workflows/ci.yml`、`Dockerfile`、`.gitignore`、`AGENTS.md`、`README.md`、`docs/**` 与模板中的命令示例。
- `bun test` 是 Bun 自带测试器，项目单测仍用 `bun run test`（Vitest）；依赖 `node:sqlite` 的代码不得改用 Bun 运行时直接执行。
- `AGENTS.md` 与 `docs/governance/**` 属冻结项，本次修改已在提交信息与 PR 标题标注 `[policy-override]` 并获 Owner 授权。

## 回滚

恢复 `package-lock.json`，将 `package.json` 的 `check` 脚本、CI、Dockerfile 与文档命令改回 `npm`，删除 `bun.lock`；运行 `npm ci && npm run check` 验证。代码无行为变更，回滚仅涉及构建与命令层。
