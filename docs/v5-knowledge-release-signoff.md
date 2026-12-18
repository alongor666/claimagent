# V5 知识准答发布前签收

对应 [#196](https://github.com/alongor666/claimagent/issues/196)，承接 [#195](https://github.com/alongor666/claimagent/issues/195) 的需求追溯和 [#197](https://github.com/alongor666/claimagent/issues/197) 的演练验收。主题表与 PDF 转换见 [#193](https://github.com/alongor666/claimagent/pull/193) 和 [#194](https://github.com/alongor666/claimagent/issues/194)。

## 已实现的合成核验

```sh
node --import tsx scripts/kb/check-v5-release.ts
bun run test tests/v3-access.test.ts tests/knowledge-answer.test.ts tests/v5-store-contract.test.mjs
```

脚本用临时文件复用 V5 实际解析、检索、主题门槛和出站检查。清除继承的知识配置，使用合成短句和确定性分支，拦截网络请求。逐条输出来源、知识版本、裁定和原因，任一结果不符即返回非零。

| 合成样例 | 预期裁定 | 判据 |
| --- | --- | --- |
| 手册、批准主题及获准短句一致 | 准答 | 本地来源、版本、主题、引用和逐字对客答复全部匹配 |
| 只有调研，条目带有短句 | 转人工 | `survey_only` |
| 有手册和短句，主题未列入批准清单 | 转人工 | `policy_restricted` |
| 本地库缺失版本 | 转人工 | `broken_local`，即使备用合成库可答也不放行 |
| 来源层错误 | 转人工 | `broken_local`，同上 |
| 获准字段含有赔付承诺 | 转人工 | `outbound_blocked` |

脚本核对知识裁定。现有应用测试另查实际回执、访客视图与岗位视图。确定性分支的合格结果仅证明该分支，若计划使用模型复核，须验证上线配置下的原样通过、模型故障及短句不一致时的转接。

## 待人工签收的证据

| 签收项 | 受控记录内容 |
| --- | --- |
| 业务来源 | 正本编号、版本或生效日期、章节／页码、适用案型与例外。确认角色、授权依据、签收人和时间。冲突时记录待裁项和负责岗位。 |
| 对客范围 | 按主题逐条写明可用问法、手册引用、允许披露的原子事实、员工专用内容、签收后的逐字短句和必须转人工的场景。短句按运行时 NFKC 归一并去除首尾空白后的实际呈现签收。 |
| 发布绑定 | 每次更换内容重发知识版本。在签收记录绑定候选包字节的 SHA-256、知识版本、批准主题完整清单、每主题的引用和逐字短句、拟发布应用版本以及复核方式。部署前核对候选包字节和实际配置与签收记录逐项一致。 |
| 操作取证 | 记录环境、应用版本、知识版本、合成用例、岗位角色、操作时间和客户问题消息标识。对准答保存 `knowledge_auto` 回执中的 `knowledgeSource`、`knowledgeVersion`、`citationTopic`、`citationRef`、`citationLayer` 和 `replyMessageId`，与签收记录、该问题下的实际回复逐一核对。 |
| 转接取证 | 独立合成问题触发失败路径，核对 `knowledge_gap_handoff` 的原因、`handoffMessageId`、`handoffEventAt`、`proposalId` 与客户转接提示、岗位接手记录。客户回复不能带员工参考或错误短句。 |

运行回执记录知识版本与引用，候选包摘要和人工签收在受控记录中管理。只比对版本字符串无法证明内容相同。任何缺签、歧义、来源冲突或包摘要不符均暂停放行该主题，继续由岗位核实。估损依据、赔付承诺及双方责任由相应岗位处理。

## 当前边界

合成脚本实跑 6/6，外发请求 0。当前切片缺少经授权的正式 SOP 正本确认、签收角色和对客短句，正式主题留待人工签收。线上装配与回执复验待获授权后另行登记。受控记录保存签收材料，公开仓使用合成内容。
