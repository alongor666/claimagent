# 路演与线上证据同步核验

使用同一份脱敏证据核对演练实况、路演章节和附带媒体。一次调用产出版本对照、逐屏与逐路径结果、可审阅的候选更新。保留证据包即可在其他机器复算。[工作项 #173](https://github.com/alongor666/claimagent/issues/173)

## 执行

留存实际运行证据后，在仓根执行以下命令。输入文件和输出包放在获准的本机或受控共享位置。

```bash
node scripts/audit-roadshow-sync.mjs --materials materials.json --deployment deployment-evidence.json > roadshow-proof.json
node scripts/audit-roadshow-sync.mjs --replay roadshow-proof.json > roadshow-replay.json
cmp roadshow-proof.json roadshow-replay.json
```

有现成获准的脱敏 HTTPS 部署摘要时，把 `--deployment <文件>` 换为 `--deployment-url <摘要地址>`。工具在同一入口读取两次，只请求 JSON，记录开始和结束版本并核对配置、媒体摘要是否变化。访问被拒、取证失败、切版或配置变化时，受影响运行项记为缺证。旧材料、旧版本以及已知的静态示意仍按各自证据判定。地址通过调用方指定，应用入口与生产访问流程沿用现行授权。

## 准备可复算证据

使用 [V3 双端](12-v3-experience.md)、[V4 原速与现场互动](14-v4-roadshow.md#本机复验与上线核对)、[V5 机械验收](15-v5-roadshow-and-rehearsal.md#机械验收矩阵)已有脚本与现场签收。先记录真实运行版本、功能开关和允许验证的挂载，再以部署后实际观察填写路径结果。本机合成回归填 `local-demo`，已部署候选填 `candidate-demo`，线上合成演练实证填 `online-demo`。主干提交只能用于材料版本或仓库背景，线上版本应取发布收据和目标服务复核。

候选材料文件形状如下。完整样本另见 [回放与反例](../tests/roadshow-sync.test.mjs)。

| 字段 | 内容 |
| --- | --- |
| `synthetic` | 固定为 `true`。 |
| `revision`、`targetRevision` | 40 位 Git 提交。分别对应候选材料本身和材料宣称对应的运行版本。 |
| `media` | 需要比对的资产，填 `id` 和 64 位 `sha256`。在实际媒体文件上计算摘要。 |
| `rows` | 每个事实一条。填唯一 `id`，章节 `section`、画面 `screen`、操作路径 `path`、角色 `role`、合成案别名 `caseId`、核验类型 `check`、口径 `kind` 和短码或数值 `expected`。另填 `assets` 与 `refs`。 |

章节使用 `development`、`demo`、`live`、`recap`、`bonus` 或 `collateral`。角色使用 `customer`、`staff`、`manager`、`observer`、`presenter` 或 `system`。类型包括 `entry`、`permission`、`control`、`steps`、`case`、`receipt`、`timing`、`media`、`copy`、`release` 和 `usage`。时效的 `expected` 填允许的最大毫秒数，步骤填有序短码数组。

`kind` 可用 `runtime`、`illustration` 或 `snapshot`。确有静态示意时标为 `illustration` 并附材料证据索引。已批准的运行差异可写 `exception`，包含允许的准确 `actual`、UTC 有效期 `until` 和审批凭证别名 `ref`。资产填 `id` 与 `track`，轨道可用 `frame`、`screenshot`、`storyboard`、`narration`、`subtitle`、`audio`、`video` 或 `acceptance`。每条媒体核验指定一个与材料媒体目录对应的资产，`expected` 也填该摘要。依赖开关的运行项填 `feature`，方便区分未启用与状态未确认。

部署文件必填 `synthetic: true`、`environment` 和 `status`。观测成功用 `observed`，并附 `revisionStart`、`revisionEnd`、UTC `observedAt` 和发布凭证 `refs`。填 `features` 中开关短码及真假，未知可留空或填 `null`。已观测的媒体填 `id`、`sha256` 与取证 `refs`。对照材料行填相同 `id`、`role`、`caseId`、实际 `value`、`status` 和 `refs`。拒绝或未能核验的路径分别填 `denied`、`unavailable`，省略 `value`。整份部署不可读时仅填必填三项。取证期间配置发生变化时可用 `stateStable: false`。

`refs` 关联获准位置中的发布收据、脱敏浏览器记录、合成事件回执、截图资产或正式审批材料，以匿名短码填写。每个短码用拉丁字母起首，后接字母、数字、下划线或连字符，例如 `rehearsal-frame-a`。关键信息填写事实短码和摘要，业务原文、用户名、地址、现场记录原件、密钥和媒体文件保留在现有受控位置。输出内的摘要用于重放完整性，发布及实操的可信性继续由对应签收记录核对。

### 研发用量与复盘

使用去标识 `usage` 快照，填起止 UTC `start`、`end`，核验范围 `devices` 和来源 `refs`。每条 `sessions` 包含 `device`、`tool`、去标识 `session`、`observedAt`、总词元 `total` 和缓存读取 `cached`，统一为半开时间窗内同一口径的一条聚合结果。相同设备、工具和会话的完全相同记录只算一次，冲突或设备缺口保留待核。总词元和缓存读取分别披露。

材料中的用量行使用 `snapshot`。期望值依次填 `tYYYYMMDDhhmmss` 形式的 UTC 起止、按短码排序的设备、总词元、缓存读取。历史快照和当期统计分别保留各自范围与证据。工具与岗位、设备派工及模型分工可另用短码行与实际回执核对。

## 审片与现场签收

结果含四类状态和 `report.updates`。路演负责人可按画面、路径和轨道接受差异较小的候选更新，安排替换截图、调整字幕或重作音轨。缺证条目先补证再裁定。口播有改动时先按 [V4 静音审阅和原速规则](14-v4-roadshow.md#本机复验与上线核对)审定，保留原有发布流程。

现场观察员按[评分检查清单](15-roadshow-scoring.md)登记逐项证据、分段用时和复验。模拟评委用同一轮记录计算四维分，彩排负责人据此签出上场结论。
