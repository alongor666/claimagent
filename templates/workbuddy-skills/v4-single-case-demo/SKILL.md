---
name: v4-single-case-demo
version: "1.1.0"
user_invocable: true
description: >-
  驱动 ClaimAgent V4 单案三端实操（#01–#26）可视化真实 Chrome 自动点击演示与双模式静音合屏录屏（1920×1080 三窗 + 1440×900 超管大屏），支持本机离线一键复位（local）与直连生产独立单案服务（remote）、节奏切换（demo/fast）及指定步骤停靠讲解。触发词：V4单案演示、单案三窗录屏、跑26步理赔实操、v4-single-case-demo、单案复位演练、停在第8步讲解。
---

# V4 单案三端实操演示与录屏指挥技能

本技能负责把用户的演示请求映射为确定性 CLI 参数，通过仓库脚本 `scripts/demo-v4-single-case.mjs` 驱动真实 Google Chrome 三窗口（客户席 / 理赔管家席 / 项目超管只读大屏）完成 `#01–#26` 双端同步步骤点击、实时可视化光标演示与双模式静音合屏录屏。

## 触发与边界

1. **区分查询与执行**：用户仅询问步骤分工、预制对话、推荐停靠点或环境要求时，直接查阅 [references/step-catalog-01-26.md](references/step-catalog-01-26.md) 回答，不启动浏览器或录屏。
2. **禁止凭视觉盲点浏览器**：演示执行必须走确定性 Playwright 脚本，不改用视觉盲点或手工模拟冒充完成。
3. **严守脱敏与凭据红线**：严禁询问、读取、记录或输出任何平台账号明文密码；远程登录态仅由 `--login-setup` 在本机专属 Chrome Profile（默认 `$HOME/workspace/claimagent/private/chrome-profiles/v4-single-case/`，可用 `--profiles-dir` 覆盖）内由用户本人完成。
4. **5 分钟推修时效提醒**：若指定 `--pause-after 13` 或 `--pause-after 14`，须提醒用户「核准完成后须在 5 分钟内推进 #14 主动发起合作网点推荐，否则后台定时推修提案将介入」。
5. **私有配置与覆盖参数**：远程地址、场次与复位提示默认从 `$HOME/workspace/claimagent/private/v4-single-case-remote.json` 读取（格式见 [references/private-config.example.json](references/private-config.example.json)），可用 `--private-config`、`--base-url`、`--session`、`--out-dir` 覆盖。

## 入口解析与缺失处理

- **首选入口**：调用技能同目录启动器 `scripts/run-v4-demo.mjs`（若已软链到 WorkBuddy，即 `$HOME/.workbuddy/skills/v4-single-case-demo/scripts/run-v4-demo.mjs`）。
- **入口缺失或拷贝安装未软链时的替代路径**：
  1. 若启动器报 `[入口缺失]`（退出码 2），设置 `CLAIMAGENT_REPO_ROOT=<ClaimAgent 仓库根目录>` 后重跑；或
  2. 直接在 ClaimAgent 仓库根目录执行 `node scripts/demo-v4-single-case.mjs <参数>`（完整参数见 `--help`）。
- **仓库脚本或远程私有配置均不可用时**：立即停止并如实报告缺失路径与补齐方式，不得虚报成功或退回盲点浏览器。

## 参数映射（按目标组合）

- **目标环境**：`--target local`（本机离线一键复位，默认）或 `--target remote`（直连独立单案服务；首次准备登录态加 `--login-setup`；非初态按终端提示在受控运维入口复位）。
- **成品模式**：`--mode both`（三窗 + 大屏双出静音 MP4，默认）、`--mode desktop-3win` 或 `--mode stage-only`。
- **节奏与停靠**：`--pace demo`（讲解节奏，默认）或 `--pace fast`（快速回归）；互动讲解按需加 `--pause-after 08,15,24`（完整步骤表见 [references/step-catalog-01-26.md](references/step-catalog-01-26.md)）。

示例（首选启动器；缺失时换为仓库内 `node scripts/demo-v4-single-case.mjs`）：

```bash
node templates/workbuddy-skills/v4-single-case-demo/scripts/run-v4-demo.mjs --target local --mode both --pace demo
```

## 输出与验收回执

仅在命令退出码为 0 且复验通过时报告成功，并给出真实观测值：
- 成片输出目录（默认 `$HOME/workspace/claimagent/private/recordings/latest/` 或 `--out-dir`）；
- 实际生成的 `desktop-3win.mp4`（1920×1080 静音）、`stage-only.mp4`（1440×900 静音）路径与时长；
- `v4-single-case-evidence.json` 经 `audit-v4-single-case-evidence.mjs --single-run` 复验的真实结果。

若脚本失败、被用户中断或某项未运行，须明确区分「实测失败」与「未执行」，据实回报退出码、失败阶段与恢复动作。
