# Changelog

本项目遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与 [语义化版本](https://semver.org/lang/zh-CN/)。

## [Unreleased]

### Added
- 治理基线：`AGENTS.md`、`docs/governance/`、`docs/decisions/`、PR 模板、任务卡 Issue 模板、`scripts/check-governance.py`。
- 可运行纵切骨架：Express + TypeScript + `node:sqlite`，双屏演示界面。
- 规则引擎：D9 分流闸、R3/R4/R8/R9 护栏、三级熔断。
- 统筹 Agent 样例与合成案件种子数据。
- 任务卡 / Agent 卡 / 决策记录模板。
- Dockerfile、nginx 子路径反代片段、CI（类型检查 + 单测 + 脱敏）。
- 协作与交付模型文档 `docs/09-collaboration-and-delivery.md`。
- 行业通用版架构文档（分层、双引擎、插件化）。
- 12 条制度硬护栏与 14 类高风险场景取证脚本。
- 双阈值、5 大 SLA 黑洞与三级熔断模型。
- 全触点入口与对客信息边界（白名单 / 黑名单 / HITL 分级）。
- 财务硬账 ROI 核算口径。
- 三阶段落地路线与组织编队。
- 可交互 Demo 双屏设计与三条演示剧本。
- 开源脱敏策略、扫描门禁与 CI 集成。
- 可配置阈值样例 `config/claimagent.example.yaml`。

## [0.1.0] - 2026-12-13

### Added
- 初始化仓库结构与 MIT License。
- 脱敏扫描脚本与本地敏感词表隔离机制。
