# 贡献指南

感谢你愿意参与 ClaimAgent。本项目面向车险理赔场景，涉及大量合规与隐私边界，因此在代码之外，**流程纪律同样重要**。

开始之前请先读 [AGENTS.md](AGENTS.md) 与 [docs/governance/](docs/governance/README.md)；涉及阈值、权限、部署、公开边界变更时，走 [变更闸门](docs/governance/change-gate.md)。

---

## 1. 可以贡献什么

- **架构与规则设计**：更清晰的护栏建模、更严谨的状态机、更可测的决策表。
- **文档**：把复杂流程讲清楚、补充示例、修正错误。
- **Demo 与工具**：规则引擎、可视化驾驶舱、脱敏扫描器。
- **测试**：黄金用例、边界值、对抗样本。
- **翻译**：英文文档与术语表。

暂不接受：

- 真实案件数据、真实客户信息、内部制度原文。
- 任何机构的名称、文号、热线、分支机构名、人员姓名。
- 未脱敏的截图、录音、PDF、Office 原件。
- 针对具体保险产品的销售话术或理赔承诺。

---

## 2. 隐私与脱敏红线

提交前请确认：

1. 没有出现任何真实机构名、内部文号、客服热线、分支机构名。
2. 没有真实人名、联系方式、证件号、车牌号、保单号。
3. 示例数据全部为合成数据，并在文中标注「合成」或「示例」。
4. 没有提交二进制素材（图片、音频、PDF、压缩包），除非是经过审查的架构图源文件。
5. 没有提交本地绝对路径、个人账号、协作工具深链。
6. 脱敏扫描输出 `PASSED`：macOS/Linux 用 `python3 scripts/check-sanitization.py`，Windows 用 `python scripts/check-sanitization.py`。

如果不确定某个内容是否可以公开，**默认不提交**，先开 Issue 讨论。

---

## 3. 开发环境

前置：Node ≥ 22.5（提供内置 `node:sqlite`）、Bun（统一包管理器，见 [ADR 0026](docs/decisions/0026-bun-package-manager.md)）、Python ≥ 3.10。macOS/Linux 用 `python3`；Windows 用 `python`（`python3` 可能是 Microsoft Store 的空壳）。测试默认 Windows 用 `python`、其他平台用 `python3`，可用 `PYTHON` 指定解释器。

```bash
git clone https://github.com/<your-org>/claimagent.git
cd claimagent

# 安装依赖并运行类型检查与单元测试
bun install --frozen-lockfile
bun run check

# 运行治理与脱敏门禁
# macOS/Linux:
python3 scripts/check-governance.py
python3 scripts/check-sanitization.py
# Windows:
python scripts/check-governance.py
python scripts/check-sanitization.py

# 复制配置样例（按需修改）
cp config/claimagent.example.yaml config/claimagent.local.yaml
```

> `config/*.local.*` 与 `.env` 已被 `.gitignore` 排除，请勿提交。
>
> **Windows 旧 clone 迁移**：如果 `.mjs` 仍是 CRLF，最稳是删掉旧目录重新 clone；不想删就先 commit/stash，再执行 `git rm --cached -r . && git reset --hard`（会丢弃未提交改动，务必先保存）。自检：`git ls-files --eol "*.mjs"` 应无 `w/crlf`。

---

## 4. 提交规范

采用 [Conventional Commits](https://www.conventionalcommits.org/)：

```
feat: 增加低碳修复阈值配置
fix: 修复 18h 升级未抄送经理的问题
docs: 补充三级熔断状态机说明
refactor: 拆分规则引擎与编排层
test: 补充 R4 核损锁的边界用例
chore: 更新扫描脚本依赖
```

要求：

- 一个提交只做一件事。
- 提交信息说明「为什么」，而不只是「改了什么」。
- 涉及规则阈值变更的提交，必须同时更新测试与文档。

---

## 5. 代码风格

- TypeScript / JavaScript（ESM）：保持类型完整、纯逻辑与 I/O 分离，前端静态页面与后端路由保持契约一致。
- Python（治理、脱敏与知识脚本）：遵循 PEP 8，使用类型注解，函数保持短小。
- 配置：YAML，字段命名清晰，阈值必须带单位与注释。
- 文档：Markdown，中文优先，关键术语保留英文原词。
- 注释：解释「为什么」，不解释「是什么」。

---

## 6. 测试要求

新增或修改护栏规则时，至少提供：

1. **正常路径**：满足条件时放行。
2. **拒绝路径**：违反条件时拦截。
3. **边界值**：恰好等于阈值、略高、略低。
4. **回归用例**：确保没有破坏既有规则。

规则引擎的合并逻辑（`DENY > REQUIRE_HUMAN > ESCALATE > ALLOW`）必须有独立测试。

---

## 7. PR 检查清单

- [ ] 变更范围清晰，没有夹带无关修改，并用 `Closes #N` 关联本仓待关闭任务卡（由 `Check PR evidence` 自动核验）。
- [ ] 已运行 `bun run check`、`check-governance.py` 与 `check-sanitization.py` 并全部通过。
- [ ] 新增/修改的规则有对应测试。
- [ ] 文档与受影响副本同步更新。
- [ ] 没有提交敏感信息或二进制素材。
- [ ] 提交信息符合规范；涉及冻结条款或仓库指令入口时已遵循 [ADR 0029](docs/decisions/0029-owner-only-agent-policy.md) 与 [只读核验 PR](docs/pr-verification.md)。

CI 与 `Sanitization Gate` 会在合并前自动执行检查；存在未解决阻断项或脱敏复核不通过时不得合并。

---

## 8. 行为准则

- 就事论事，不人身攻击。
- 尊重一线从业者的经验，避免「何不食肉糜」式的设计。
- 对合规问题保持敬畏，不确定就问。
- 不利用本项目获取或推断任何真实客户信息。

---

## 9. License

贡献即表示你同意以 [MIT](LICENSE) 协议授权你的贡献。
