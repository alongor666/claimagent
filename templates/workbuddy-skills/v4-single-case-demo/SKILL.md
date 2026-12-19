---
name: v4-single-case-demo
version: "1.0.0"
user_invocable: true
description: >-
  驱动 ClaimAgent V4 单案三端实操（#01–#26）可视化真实 Chrome 自动点击演示与双模式静音合屏录屏（1920×1080 三窗 + 1440×900 超管大屏），支持本机离线一键复位（local）与直连生产独立单案服务（remote）、节奏切换（demo/fast）及指定步骤停靠讲解。触发词：V4单案演示、单案三窗录屏、跑26步理赔实操、v4-single-case-demo、单案复位演练、停在第8步讲解。
---

# V4 单案三端实操演示与录屏指挥技能

本技能负责把用户的自然语言演示指令编排为确定性 CLI 参数，调用仓库内的 `scripts/demo-v4-single-case.mjs` 驱动真实 Google Chrome 三窗口（客户席 / 理赔管家席 / 项目超管只读大屏）完成 `#01–#26` 双端同步步骤点击、实时可视化光标演示与双模式静音合屏录屏。

## 核心规则

1. **禁止凭视觉盲点浏览器**：一律通过同目录启动器 `scripts/run-v4-demo.mjs` 执行确定性 Playwright 驱动，确保 26 步 100% 稳定在 5 分钟红线内。
2. **严守脱敏与凭据红线**：严禁询问、读取、记录或输出任何平台账号明文密码；远程登录态仅由 `--login-setup` 在本机专属 Chrome Profile（`$HOME/workspace/claimagent/private/chrome-profiles/v4-single-case/`）内由用户本人完成。
3. **5 分钟推修时效提醒**：若指定 `--pause-after 13` 或 `--pause-after 14`，须醒目提醒用户「核准完成后须在 5 分钟内推进 #14 主动发起合作网点推荐，否则后台定时推修提案将介入」。
4. **私有配置位置**：远程地址、场次与复位命令仅从 `$HOME/workspace/claimagent/private/v4-single-case-remote.json` 读取，格式参照 [references/private-config.example.json](references/private-config.example.json)。完整 26 步分工与 8 处预制对话见 [references/step-catalog-01-26.md](references/step-catalog-01-26.md)。

## 四种标准意图路由

1. **本机一键演练并双出静音录屏**（默认推荐）：
   ```bash
   node "$HOME/.workbuddy/skills/v4-single-case-demo/scripts/run-v4-demo.mjs" --target local --mode both --pace demo
   ```
   - 极速回归把 `--pace demo` 换为 `--pace fast`。
   - 仅出三窗或仅出大屏可设 `--mode desktop-3win` 或 `--mode stage-only`。

2. **首次准备线上独立单案三席登录态**：
   ```bash
   node "$HOME/.workbuddy/skills/v4-single-case-demo/scripts/run-v4-demo.mjs" --target remote --login-setup
   ```

3. **直连线上独立单案服务现场演练并录屏**：
   - 先确认线上独立单案场次处于「待报案」初态（若报已有旧案，按终端提示在受控运维入口执行独立单案复位脚本）。
   ```bash
   node "$HOME/.workbuddy/skills/v4-single-case-demo/scripts/run-v4-demo.mjs" --target remote --mode both --pace demo
   ```

4. **指定关键步骤停靠讲解（互动演示模式）**：
   ```bash
   node "$HOME/.workbuddy/skills/v4-single-case-demo/scripts/run-v4-demo.mjs" --target local --mode both --pace demo --pause-after 08,15,24
   ```

## 输出与验收回执

每次执行成功后向用户报告：
- 成片输出目录（默认 `$HOME/workspace/claimagent/private/recordings/latest/`）；
- `desktop-3win.mp4`（1920×1080 静音）、`stage-only.mp4`（1440×900 静音）分辨率与时长；
- 证据文件 `v4-single-case-evidence.json` 是否通过 `audit-v4-single-case-evidence.mjs --single-run` 复验。
