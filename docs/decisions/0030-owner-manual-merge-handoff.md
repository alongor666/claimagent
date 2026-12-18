# 0030 · 所有者本人合并的可信交接

```yaml
id: 0030
date: 2026-12-18
owner: 仓库所有者
status: proposed
```

## 背景

ADR 0028 的可信 App 只在合并事务内签发 `Production drift gate` 成功状态，随后立即按同一头提交请求合并。ADR 0029 要求指令类 PR 由所有者本人审批实际头提交，必需检查通过后本人在 GitHub 网页手动合并。当前门禁缺少交接路径。主控只读核对发现，主干要求严格同步和 CI、脱敏、生产漂移检查，管理员也受约束，通用必需审批数为 0。仓库沿用[无 CODEOWNERS 的治理约定](../governance/deploy-and-ruleset.md)。现有 [PR 只读核验](../../scripts/verify-pr.mjs)会把所有者作为 PR 作者用于通用冻结授权，ADR 0029 的正式审批须独立验真。#205 / #220 继续待核验。

## 选项

| 选项 | 收益与限制 |
| :--- | :--- |
| GitHub 原生评审保护 | 可选指定状态来源 App、严格同步和旧审批失效。按文件要求评审可用基础分支的 CODEOWNERS 或规则集中的指定团队。GitHub 禁止 PR 作者审批自己的 PR。按文件审批约束评审者，主干更新权限仍按分支配置。 |
| App 签发状态后等待所有者 | 可独立核验身份、提交和生产证据。GitHub 提交状态按仓库、提交及状态名生效，无法将一次成功限定给特定 PR、合并操作者或生产证据时点，也无状态过期参数。过期后补发阻断状态有竞态，断网时还可能保留旧成功。 |
| 独立影子验证，保留现行阻断 | 先验证指令入口识别、身份分离、证据新鲜度及自动合并拒绝。待独立批准并用合成仓证明平台门禁能满足约束后，再提正式切换。 |

[GitHub 规则集能力](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets) · [CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners) · [GitHub 审批限制](https://docs.github.com/en/pull-requests/how-tos/review-pull-requests/approving-a-pull-request-with-required-reviews) · [GitHub 提交状态](https://docs.github.com/en/rest/commits/statuses#create-a-commit-status)

## 决定

提议先做第三项。影子结果只供核对，普通 PR 沿用 ADR 0028 的可信 App 事务。识别到指令变化，或无法完整读取差异或可信入口清单时，拒绝进入自动合并。受保护 PR 保持待合并，直至正式交接另获批准并落实前置验收。

1. **可信输入**。可信侧运行已获准版本的识别器，读取完整、与 PR 头提交和目标主干绑定的差异。默认识别各层 `AGENTS.md`、`AGENTS.override.md`、已知等效文件和工具加载配置，检查改名前后路径。可信侧另维护获准加载器的入口、导入、配置及链接来源清单，可登记精确路径、各层加载的文件名，以及纳入识别的完整目录，为新增入口留出覆盖。候选文本只供审阅，候选中删改清单、规则或配置不会缩窄识别集合。清单缺失、互相矛盾、工具加载链不明或差异不完整时保持阻断。后续录入新的工具加载链须先受控核验。
2. **提交人与审批人分离**。由具备独立授权的协作者使用自己的 GitHub 身份提交 PR，以便所有者用个人账号提交 GitHub 正式评审。所有者的稳定 GitHub 用户 ID 由可信侧核对。以 GitHub 最新有效的所有者评审记录为准，核对评审 ID、提交时间、`APPROVED`、完整头提交及评审者身份。自审、作者字段、普通评论、其他人批准和已撤回评审均无效。可信侧仅使用现有 GitHub 评审作为本人审批，现场准备与回读本身不产生授权。
3. **证据绑定与撤销**。先为同一仓库与 PR 核对目标分支、完整头和基线 SHA、起草状态、既有创建回执、任务授权、主干同步、必需检查及批准生产证据。影子交接记录绑定该上下文、生产证据摘要、可信识别清单版本和取证轮次，并关联该轮次开始后提交的正式评审 ID。重新读取当前数据时须逐项相符。候选或基线变化、评审撤回、证据变化或过期、任务授权撤回、PR 状态变化、读数不全或观察中断时撤销。本期只在离线模型表达这些条件。正式候选需用评审及 PR 事件触发重验，配合权威回读和崩溃恢复，验证旧授权不可恢复。
4. **合并操作者与受理渠道**。依 ADR 0029，审批通过后由本人使用 GitHub 网页合并。禁止把受保护 PR 加入自动合并或合并队列。切换前须独立确认主干写权限和全部豁免，证明协作者及 Agent 无法合并该类 PR，且保留普通 PR 的可信事务。若用分支级权限配可信 App，App 仍受信任来拒绝指令类事务，管理员及其他有权主体也须纳入控制。GitHub 提供网页和具权限的 API 合并入口，公开规则没有按指令路径限制到个人网页操作的机制。合并后可回读 `mergedBy` 和实际主干提交，`mergedBy` 只记录操作者，网页点击需由本人操作流程取证。

[GitHub 评审记录](https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request) · [评审事件](https://docs.github.com/en/webhooks/webhook-events-and-payloads#pull_request_review) · [分支权限](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches#restrict-who-can-push-to-matching-branches) · [网页合并与 CLI](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/merging-a-pull-request) · [合并 API 权限](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request) · [合并操作者字段](https://docs.github.com/en/graphql/reference/pulls#pullrequest)

## 后果

- 已实现的影子模块仅计算结果，无 GitHub、生产或状态写入能力。可信运行侧仍需提供完整可信输入、评审当前有效性的判定、生产取证与实际撤回机制。本提案未变更现行门禁、权限或受保护指令。
- 正式切换前，在合成仓验证两条路径并保留证据。普通 PR 验证既有可信事务。受保护 PR 验证完整差异与入口清单、精确批准和提交身份分离、非所有者与自动队列均被拒、所有者本人网页合并，以及合并后主干回读与 CI。额外验证两个 PR 共用头提交、主干或证据变更、撤回、到期、网络故障与维护服务重启。影子用例绿灯及同一 SHA 上的状态成功均不能证明正式切换。
- 若 GitHub 无法提供足以约束合并操作者和过期竞态的机制，继续阻断受保护 PR，并将待裁的技术边界提交所有者。规则和门禁变更另经批准，沿用现行 CHANGE GATE。#220 待核验，保留原有审批及待合并约束。

## 回滚

停用影子读取，既有合并门禁继续运行，受保护 PR 保持待合并。未来切换失败时先回收未消费的状态并复核平台实际阻断，再按批准的配置备份恢复普通 PR 门禁，核对普通 PR、受保护 PR 和主干 CI。

## 关联

- #221、#205、#220、ADR 0006、ADR 0028、ADR 0029
