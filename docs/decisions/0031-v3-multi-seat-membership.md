# 0031 · 分组演练多席位成员模型与跨包权限边界

```yaml
id: 0031
date: 2026-12-19
owner: alongor666
status: accepted
```

## 背景

在现有分组演练模型中，`group_v3_rooms` 表对每个案件仅保存单一 `customer` 与单一 `adjuster` 哈希列，`loadConfig` 强制要求各包的客户全局唯一，且身份核验、阅读位记账、客户逐条评价、顾问整改与话术视图、管理端及现场镜像的参与人排除均直接按单列比对。

在多人同组演练与多包交叉走查场景下（例如多位演练者在客户组或理赔顾问组内轮换进入多个合成资料包），单列模型无法让同组多个演练席位共享同一案件的同角色办理入口，也无法按真实登录账号独立记录阅读位。此前在生产实例以紧急热修方式先落地了成员表改造，需按变更闸门补登正式决策并同步回源码仓，消除源码与生产构件漂移，同时补齐整改归属与 V5 多顾问授权缺口。

## 选项

| 方案 | 优点 | 代价 |
| :--- | :--- | :--- |
| A：继续按单席位拆分更多演练批次或新增独立账号池 | 无需改表结构与鉴权查询 | 账号池名册受控上限不可随意扩充，拆批会割裂既有合成案上下文与消息基线 |
| B：引入向后兼容的成员表 `group_v3_room_members`，保留 `group_v3_rooms` 原列作为主席位/兼容列 | 不破坏既有房间、令牌、消息、阅读位与旧配置；支持同角色多席位与按真实账号记账；可安全回滚 | 需同步改造配置校验、建房回填以及成员/排除/整改/V5 鉴权查询，并补齐回归测试 |

## 决定

采用选项 B：新增 `group_v3_room_members` 成员表并向后兼容旧单席位配置。

1. **存储与兼容列**：新增 `group_v3_room_members(room_id, role, actor, PRIMARY KEY(room_id, role, actor))`，`role` 取值 `customer` 或 `adjuster`，`actor` 为账号名 SHA-256 摘要。保留 `group_v3_rooms.customer` / `group_v3_rooms.adjuster` 作为主席位/兼容列（取配置数组首元素），既有房间主列与历史数据不改写。
2. **配置与隔离约束**：席位配置新增可选数组字段 `customers[]` 与 `adjusters[]`，与既有 `customer` / `adjuster` 兼容；同时提供时要求首元素一致。`loadConfig` 取消客户跨包唯一限制，保持 `packId` 唯一、单包内成员数组非空去重、全局客户集合与全局顾问集合严格不相交；`singleCaseRehearsal` 单案实操仍限定单客户单顾问。
3. **启动回填与同步**：`provision` 在事务内先按既有 `group_v3_rooms` 单列执行 `INSERT OR IGNORE` 回填成员表，再按当前批次配置对每个活动房间执行成员表全量同步（先删后插）；主客户不可同批更换，主顾问轮换仍吊销原顾问令牌并释放 V5 认领。
4. **全路径成员鉴权与独立读位**：
   - 身份识别 `identify` 改为联表查询 `group_v3_room_members`，按真实登录账号返回可见房间及唯一角色；
   - 阅读位 `markV3Read(session, actor)` 按真实登录身份 `res.locals.v3.actor` 写入 `group_v3_seen`，避免同角色多席位互相覆盖；
   - 客户逐条评价、顾问体验证据与话术工作台改为按成员表核验对应角色；
   - 顾问整改查看与回填按成员表核验本案顾问身份，整改记录的 `owner` 仍锚定该房当前主顾问任期（`group_v3_rooms.adjuster`），`actor` 留痕实际操作席位，确保同案非主席位顾问可查看并回填经理登记的整改、经理复验通过，同时保持主顾问轮换后的任期隔离；
   - V5 人工接管协同提案（`authorizedAssist`）允许本案任一在编顾问成员操作，同时保持单案实操专用推修的单席位约束；
   - 经理看板、观察镜像与 V4 实时舞台继续禁止任一活动房间的在编客户或顾问成员访问。

## 后果

- 同组多个合成演练席位可按配置进入任意目标包，且客户与顾问角色集合全局不相交，越权请求仍返回 403。
- 既有单值席位配置无需改动即可启动，历史房间、令牌、消息、阅读位与整改/评价记录全部保留。
- 需同步更新 `src/group/store.ts`、`src/group/v3-access.ts`、`src/group/v3-improvements.ts`、`src/group/v3-manager.ts`、`src/group/v3-scripts.ts`、`src/group/v3-script-route.ts`、`src/group/v4-live-stage.ts`、`src/group/journey.ts`、`src/group/core-bridge.ts`、`src/group/router.ts` 及对应单元测试。
- 源码仓与生产构件对齐后，后续通过标准发布链构建部署不会再覆盖生产多席位能力。

## 回滚

将席位配置恢复为单值写法（或仅保留首元素），或在发布层回退至前版服务构件并重启服务。由于 `group_v3_rooms` 主列未被改写且前版代码不读取 `group_v3_room_members`，回滚后无需删表即可恢复单席位模式；核验方式为确认旧单席位配置正常启动、既有消息与令牌基线不变、非主席位访问返回 403。

## 关联

- 上位决策：[0013 双角色十群体验与演练时限](0013-v3-experience.md)、[0014 合成演练实时管理看板](0014-live-rehearsal-manager.md)、[0021 十组合成整改试点权限](0021-ten-group-improvement-pilot.md)、[0022 十组合成话术岗位权限与版本流转](0022-ten-group-script-permissions.md)、[0024 路演 V5 契约](0024-v5-dual-mirror-anan-and-sync-contract.md)、[0025 项目超管跨场次三端只读镜像](0025-v4-project-live-stage.md)、[0027 V4 单案合成实操](0027-v4-single-case-rehearsal.md)。
