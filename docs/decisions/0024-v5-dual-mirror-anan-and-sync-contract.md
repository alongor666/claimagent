# 决策记录：路演 V5 同源双端只读镜像、安安零编造裁定链、逐条评价与双证收单契约

```yaml
id: 0024
date: 2026-12-18
owner: 项目负责人（阶段 2 A1–A4 拍板）
status: accepted
```

## 背景

V5 在项目线上服务通过三个独立授权会话运行同一组合成理赔旅程。需要在实施前固定权限与披露范围、跨模块事件和证据、存储迁移、正式构件边界及停机恢复顺序，否则无法从同一条持久化证据链复算墙钟时效和复盘指标。项目负责人在阶段 2 裁定 A1–A4，阶段 3 按 v4.2 定稿核签 8 项门槛全部通过。S1a 仅登记契约，业务实现及线上验收待后续切片。

## 选项

| 选项 | 优点 | 代价 |
| :--- | :--- | :--- |
| A. 继续用既有经理聚合看板 | 复用现有只读统计与权限 | 无法核对客户与顾问的同案操作、逐问证据和单证回执 |
| B. 在既有办理内核上增加授权后的逐字段投影，以持久化事件和回执复算 | 三端可用同一案、同一消息和同一服务端墙钟验证，保留经理权限隔离 | 需新增兼容存储、逐次授权、证据双闸与专项反例测试 |

## 决定

选择 B。A1 授权观察者只读观看左客右员与侧栏，两名办理人各自登录。A2 以项目线上平台登录和全程合成业务交付三角色群、受控答疑与交接、建议话术复制与发送、收单、推修、评价和画像。A3 保持冻结阈值，覆盖单方与双方纯车损小案、服务端收单截止、推修两段式及安安和顾问公开回复的逐条评价。A4 用分层知识、依据引用和零编造兜底贯通开发过程、同案演练和实时复盘。真实企业微信、外部完整检索增强生成及正式业务系统接入须另走专项授权。

### 历史决策边界

| 决策 | 承接、扩展与取代范围 |
| :--- | :--- |
| [0006](0006-production-drift-pr-gates.md) | 受管合成知识包 `data/knowledge.synthetic.json` 纳入代码、网页、规则和知识的版本清单。 |
| [0007](0007-claim-group-demo.md) | 保留平台登录、同案角色口令、对客过滤和接管静默。观察者独立授权，原入群口令不授予观察资格。 |
| [0013](0013-v3-experience.md) | 保留十组隔离、代演标识、首次人工请求真实墙钟与 30/60/120 秒升级。 |
| [0014](0014-live-rehearsal-manager.md) | 有限取代观察披露条款。只在显式授予 `mirrorAccess` 的 `view=mirror`、`view=recap` 与 `mirror/media` 放开白名单公开对话、受控合成媒体、员工侧栏摘要和限期脱敏评论。原 `view=manager` 回包及禁止正文披露规则继续有效。 |
| [0016](0016-unified-event-and-proposal-contract.md) | 复用 `domain_events`、`agent_proposals` 四态存储和 `scheduled_triggers`，增量表为评价主表、幂等请求表和绑定 `domain_event_id` 的逐问裁定表。 |
| [0017](0017-proactive-worker-and-llm-boundary.md) | `CLAIM_ENV=demo` 是可运行于项目线上的合成演练态，执行确定性硬校验。`CLAIM_ENV=prod` 是未来正式运行态，沿用该决策的非阻塞质量判断和专项授权。确定性短句限合成演练白名单或显式批准的受控主题，正式启用前须黄金用例与影子验证。扩展查勘后员工侧只读备料，保留定损核准后顾问确认的正式 L2 推修、自主选择不影响赔付硬锁与接管静默。 |
| [0018](0018-single-core-dual-shell-ui.md) | V3 办理，V5 观察与复盘。复制只产生剪贴板回执，真实发送凭服务端发送回执核验。 |
| [0019](0019-live-synthetic-experience-evidence.md) | 保留原曝光回执、按案邀评及四项评分。逐条评价独立建表和计算分母，原话披露须同时满足 30 天和活动批次条件。禁止进入普通经理看板和模型训练。 |
| [0020](0020-claim-access-management-proposal.md) | 状态为 `proposed`，仅作设计参考，不作为生产权限依据。 |
| [0021](0021-ten-group-improvement-pilot.md) | 观察权限独立，禁止观测会话继承整改写入权限。 |
| [0022](0022-ten-group-script-permissions.md) | 观察权限独立，禁止观测会话读取候选话术正文或审核、发布话术。 |
| [0023](0023-formal-build-isolation.md) | 继续执行 `scripts/build-formal.mjs` 的入口白名单与隔离测试，演练构件与知识样例禁止混入正式构件。 |

### 观察授权、零写入投影与披露

- `CLAIM_V3_MANAGER_CONFIG` 可选项 `mirrorAccess?: { observerHashes: string[]; packs?: string[] }` 默认关闭。缺失或无效时，三个观察接口均返回 403。观察者哈希非空、最多 32 项、匹配 `^[a-f0-9]{64}$`，且 `observerHashes ⊆ managerHashes`。`packs` 提供时须非空、去重且全属 `v3Packs`，省略时允许当前批次全部活动组。
- 每次请求用 `authenticateManagerRequest(req, res, batch, mode)` 核对 `HOST` 为 `127.0.0.1` 或 `::1`、平台模式为 `regular`，调用 `resolveIdentity`。身份异步返回后重读配置和当前批次，复核会话端点、经理及观察者名单、授权组，并排除在任何活动房担任客户或顾问的身份。镜像模式先求 `authorizedRooms = activeBatchRooms ∩ allowedPacks`。指定 `pack` 从交集定位唯一房间，未授权返回 403。不带 `pack` 的复盘仅聚合交集，空集返回 403 或空结果，禁止回退全批快照。拒绝响应不携带业务数据。
- 顾问无参 `GET /api/v3/quality`、原经理整改 `view=manager` 和话术工作台 `view=script` 沿用各自读写鉴权。观察接口仅 GET，参数名和值均按白名单，禁止重复和多余参数。

| 观察接口 | 参数 |
| :--- | :--- |
| `GET /api/v3/quality?view=mirror&pack=<01..10>` | 必需 `view`、`pack` |
| `GET /api/v3/quality?view=recap[&pack=<01..10>]` | 必需 `view`，可选 `pack` |
| `GET /api/v3/mirror/media/:mediaId?pack=<01..10>` | 仅 `pack` |

`buildMirrorProjection(authorizedRoom, batch, asOf)` 逐字段只读构造，禁止调用 `getRoomSnapshot`、`journeyResponse`、`markV3Read`、`experienceObservation` 或任何写表、审计操作。顶层白名单为 `asOf, batch, packId, title, caseId, stage, stageLabel, standIn, intakeStopEnabled, intakeConfirmed, intakeConfirmedAt, signature, customerPane, staffPane`。

- `customerPane` 仅含合成角色展示名、公开未撤回消息、计时与办理进度。消息仅投影 `id, senderRole, senderDisplayName, senderStandIn, kind, body, mediaIds, createdAt, feedback`，媒体经合成来源复核，评价仅投影 `sentiment, hasComment, commentText, version, updatedAt` 并复检期限和脱敏。`timer` 含 `mode, sinceAt, claimed`，思考锚定最新待决问题创建时间，等待锚定首次 `human.at`，直到首次有效回应。`progress` 含入群、收单状态和四项单证状态与确认时点。
- `staffPane` 可增列内部提示的标题、引用编号、主题与状态，以及待决提案（含派生的待回调态）。公开提案字段为 `id, category, hitlLevel, displayStatus, intentSummary, createdAt`，证据仅含 `sourceType, title, ref, layer`，禁止 `excerpt`。侧栏包含 `ananStatus, caseSummary, profileSummary, repairPrep`。画像每条带层级、事实、来源、观察时间和状态，无证据显示未提供或待核实，并注明待核实信号须人工复核、不构成反欺诈认定。推修无匹配车型返回 `pending_manual_verify`。
- 从源头禁止拼接私有手册 `summary` 到可发送 `suggestedBody`。该摘要仅供授权岗位参考。可发送正文由受批 `approvedReply` 或脱敏模板生成，只有 `evidence_json.meta.mirrorApproved === true` 的建议正文才可投影。编辑后的最终正文发送前须重新校验内容边界，禁止沿用编辑前标记直接放行。两栏投影复检公开正文与历史消息，遮蔽未获准或命中受控原件片段的内容。
- 全端用 `textContent`，写入和展示均复检脱敏与控制字符。两栏公开消息正文、逐条评价 `comment`、逐问 `question_excerpt` 均须满足 `batch.active === 1 && (asOf - record.created_at <= 30 * 86400_000)`。任一条件失败即屏蔽原话并返回 `redactedReason: "retention_expired"`，保留可授权的聚合计数。底层业务表及请求回执按受控数据库生命周期留存，原话禁止进入公共应用日志、自动截图或训练。S3 交付受控清理脚本 `scripts/cleanup-v5-retention.mjs`，在批次结项或超期时清理原话和 `response_json` 副本。

### 合成媒体批准与展示租期

- S1b 定义 `SyntheticMediaVerification` 和向后兼容解析，缺失即返回 `null`。允许的独立批准依据只有两类。主路径 `server_generated_sample` 由 `syntheticVisionPhoto()` 根据旅程样例参数生成 `panorama`、`closeup_glare`、`closeup_clear` 的字节，客户端只提交样例或步骤参数。可选路径 `managed_synthetic_manifest` 要求服务端实算入库字节 SHA-256 命中服务端只读预批准清单。普通上传即使通过图片头、大小和摘要校验也不能取得批准，历史无来源媒体同样禁止披露。
- 服务端将 `{ source, assetKind, sampleId, contentSha256, verifiedByServer: true }` 落入 `group_media.meta_json.syntheticVerification`。列表和取图共用 `isMirrorReadableMedia(roomId, mediaId)`，校验当前授权房、媒体编号与房间一致、受信源和标记、现存字节的 SHA-256 与记录一致，清单来源仍在现行清单，并绑定至少一条同房公开未撤回消息。失败返回 403/404。
- 媒体仅允许 JPEG、PNG、GIF、WebP，返回 `X-Content-Type-Options: nosniff` 和 `Cache-Control: private, no-store`。V5 内容安全策略为 `default-src 'self'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-src 'none'`。前端同源获取 Blob 并创建对象地址，清屏时立即取消请求和释放全部地址。角色令牌禁止进入网址、页面节点或浏览器存储。
- 租期 `LEASE_MS = 3000` 从请求发起前的单调时钟计时，轮询间隔 `POLL_INTERVAL_MS = 1800`，请求超时为 `min(2200, 剩余租期)`。用单调 `generation`、唯一在途 `AbortController`、`signature` 和单调 `asOf` 校验，异步返回后及绘制前重验代次、可见性、活动状态和租期，迟到响应不能续租或重新绘制。到期、401/403/503、重定向、网络错误、非法返回、切组、签名或批次变化、`asOf` 倒退、转后台、离页与缓存页恢复统一走 `clearAll()`，清空页面、内存、计时器、请求和图片，休眠恢复先清屏再验权。

### 增量存储、逐问裁定与可达恢复

| 存储 | 约束 |
| :--- | :--- |
| `group_message_feedback` | 评价主表。主键 `id`，同 `(room_id, message_id, actor_role)` 唯一，房间和消息双外键。仅客户评价本案公开未撤回的安安或顾问回复。赞踩可空，评论独立且最多 200 字，至少有赞踩或非空评论。版本从 1 起，保存前后时间和评价者、目标消息各自的固化来源。 |
| `group_feedback_requests` | 幂等历史表，主键 `(room_id, message_id, actor_role, request_id)`，保存 `payload_hash, response_json, created_at`。载荷按键名字典序稳定序列化后取 SHA-256。 |
| `group_question_resolutions` | 逐问裁定表，主键 `(room_id, customer_message_id)`，房间和客户消息双外键，按房间和创建时间建索引。保存 `domain_event_id, reference_message_id, resolution_type, reason`、最多 120 字的脱敏 `question_excerpt`、知识来源与版本、主题、引用、层级、回复与交接消息编号、首次交接时点、提案和人工回应消息编号，以及来源和创建、修改时间。知识来源为 `local, synthetic, broken_local, none`，层级为 `handbook, survey` 或空。 |

`initGroupStore` 通过 `PRAGMA table_info(group_messages)` 检列，缺列执行 `ALTER TABLE group_messages ADD COLUMN sender_stand_in TEXT`，异常必须显式传播。新消息写入时固化 `real, customer_stand_in, adjuster_stand_in, backend_sim, unknown` 之一，历史空值读为 `unknown`。客户与评价者来源限 `real, customer_stand_in, unknown`。接管后的角色状态变动不得改写历史消息来源。

`POST /api/journeys/:roomId/feedback` 在读取幂等历史前核验当前平台身份、活动批次和客户席位。事务中同号同载荷返回原回执且零重复审计，同号异载返 `409 IDEMPOTENCY_CONFLICT`。校验已入群及目标消息后，已有评价必须提供等于当前版本的 `expectedVersion`，缺失或冲突返 `409 FEEDBACK_VERSION_CONFLICT`。评价、回执和审计在同一事务落盘。重放旧请求不能覆盖新评价。

`POST /api/journeys/:roomId/talk` 采用单一裁定链。校验消息与请求号，在同一事务写入消息、唯一 `customer-msg:${roomId}:${msgId}` 领域事件，使本房旧客户消息锚点的普通待决提案过期，再插入逐问 `pending`。插入须校验目标客户消息同房，且 `domain_event_id` 同房同案、类型为 `customer.message` 且载荷 `messageId` 一致。重复请求返回当前快照，未终结且无活跃任务时进入恢复。

按纯寒暄、人工接管中、显式交接、问修、案内确定事实、知识检索顺序互斥裁定，失效上下文只终结。条件更新锁定同房同客户消息且原状态为 `pending`，检查单行变更并与回复、事件和提案原子提交。八种终态分别约束如下。

| 终态 | 强制证据与动作 |
| :--- | :--- |
| `chitchat` | 非空 `reason`，零回复、零提案、零交接。 |
| `takeover_assist` | 安安对客静默，记录 `handoff_event_at` 与绑定当前消息的同案辅助 `proposal_id`。 |
| `explicit_handover` | 显式找人、投诉或人伤红线写首次 `handoff_event_at`、交接通知 `handoff_message_id` 与接管简报 `proposal_id`。 |
| `repair_inquiry` | 未结案须有 `repair_guidance` 或 `repair_referral` 的 `proposal_id`，已结案且未接管须有结案说明的 `reply_message_id`。 |
| `case_fact` | 以已发生案内事实作答，绑定同房公开未撤回实际发送的 `reply_message_id`。 |
| `knowledge_auto` | `knowledge_version, citation_topic, citation_ref, citation_layer='handbook', reply_message_id` 均有效。知识渠道与白名单按[演练手册](../15-v5-roadshow-and-rehearsal.md)执行。 |
| `knowledge_gap_handoff` | 同一事务重核批次、房间、最新上下文及接管状态后，记录固定示弱消息「我的知识不足以回答您的问题，已请专属理赔管家为您回复。」的 `handoff_message_id`、首次 `handoff_event_at` 和本问专用顾问辅助 `proposal_id`。保留首次 `human.at`，上下文失效仅写过期。 |
| `expired` | 非空 `reason`，零回复、零交接。队列替换返回空和知识链所有早退均进入统一条件终结，按结果写过期或缺口交接。 |

- 批次停用路径在 `provision()` 同一事务完成全部席位重激活后，与吊销停用房的旧凭据同位处理。仅最终 `active=0` 房间的待决记录终结为 `expired(batch_deactivated)`，零补发、零重激活，同批保留房交给启动恢复。
- 启动和每 5 秒巡检扫描全表，包括停用批次。超宽限期 `now - created_at >= 15_000` 且无在途内存任务的待决记录在互斥扫描中分流。非当前活动批次或停用房只写 `expired(batch_deactivated)`。活动房须同时满足 `getLatestCustomerMessageId(roomId) === customer_message_id`、`isLatestMessage(roomId, reference_message_id)` 与 `room.agentMode === 'active'` 才能进入同一受控裁定。任一检查失败写 `expired(recovered_stale)`，即使最新客户消息没变，顾问已先公开回应也不得补发或重复交接。重复执行由条件更新保护。
- 提案批准、编辑发送、回调确认只依据自身 `proposal.anchorMessageId`，以 `room_id, customer_message_id, human_reply_message_id IS NULL` 条件单点回填实际对客消息编号，影响零或一行。手动 `humanReply` 的 `post()` 返回 `{ ok, messageId }`，支持同房且不晚于本次回应、尚未回填的单条 `targetCustomerMessageId`。未指定时连接原始 `group_messages m ON m.id = q.customer_message_id`，限定本房、`m.created_at <= replyAt`、裁定为 `knowledge_gap_handoff, explicit_handover, takeover_assist` 之一且人工回复尚为空，按 `m.created_at DESC, m.rowid DESC LIMIT 1` 选一条。条件更新与回复同事务，防止同毫秒错绑、批量虚记和竞争覆写。

### 提案记账、真实回查与推修

`agent_proposals` 物理状态保持 `pending, approved, rejected, expired`。真实发送保存 `approved` 和 `final_body`，查询投影才区分待回调和编辑已发送，六态为 `pending, awaiting_callback, approved, edited_and_sent, rejected, expired`。消息幂等键 `prop-send:${proposalId}` 精确 51 字符（前缀 10、`prop_` 5、UUID 36），独立于外部 36 字符请求号。

| 互斥现态 | 实际发送的事件记账 |
| :--- | :--- |
| 无 `human`、无 `firstReply` | 正常发送，正文通过 `hasArrangement` 时补记 `firstReply`，零 `humanReply`。 |
| 无 `human`、已有 `firstReply` | 正常发送并更新为 `approved`，零 `humanReply`。 |
| 有 `human`、未 `humanClaim` | 返回 `409 HUMAN_CLAIM_REQUIRED`，零写入。 |
| 有 `human`、已认领、尚无有效回应 | 强制 `hasArrangement(finalBody)`，空泛返 400。唯一对客消息、提案 `approved`、`recordHumanReplyEventInTx`、缺失时补记 `firstReply`、单点回填和审计同事务，任一步失败整笔回滚。 |
| 有 `human`、已有有效回应 | 正常发送审计并按锚点回填对应问题，保留首次 `humanReply.at`。 |

认领不停表，首次 `humanReply` 落盘才停表。耗时必须满足同一交接链事件顺序，禁止截断负值。批准、编辑发送、预填（含 `markProposalPrefilled`）、回调确认共享 `isAuthorizedTakeoverAssist(roomId, existing, operatorRole, latestCustomerMsgId)`。四项同时满足方可解除接管抑制：活动房且有有效 `human`，接管简报 `handover` 或绑定首次 `human.at` 的 `takeover_assist`（`meta.handoffEventAt === firstHuman.at`），提案锚点仍是最新客户发言，且已认领并由当前获授权顾问操作。普通、旧周期、换人后不匹配提案仍过期，原始 `manualTakeover` 禁止覆盖共享判断结果。

`GET /api/journeys/:roomId/proposals?proposalId=<id>` 使用已注册旅程路由和原顾问鉴权。无参保持最近 20 条，有参用 `getRoomProposal(db, roomId, proposalId)` 精确查本房提案并从审计返回实际 `sentMessageId`，直接发送与 `confirm_callback` 均须同步记入。发送丢回包按号回查。复制待剪贴板成功，零接口、零审计、不停表。过期草稿仅可读，禁止降级成普通发送，员工内部卡禁止绕过提案直填。

查勘后仅员工侧备料，无适配车型待人工核实。核准前全入口禁止具体网点推荐，问修只生成无网点、保留自主选择不影响赔付的普通引导。核准后未结案的具体推荐必须绑定正式 L2 `repair_referral` 并经顾问确认发送，普通输入框手输也拦截并引导走正式提案。已结案禁止正式推荐，未接管问修以 `repair_inquiry(case_closed_notice)` 终结，已接管优先 `takeover_assist` 且安安对客静默。接管时抑制自动推修并分列 `executed`、`skipped`。02 组验备料与接管，01 组在关闭截止的独立未接管批次验核准后五分钟触发和第二段发送回执。

### 小案、独立双证与服务端截止

03 组在 `v3-packs.ts` 使用 `scenario="quick"`、`collision="multiple"`、`rephoto=false` 和版本化 `packFacts`。按[完整合成模板和试算](../15-v5-roadshow-and-rehearsal.md#03-组事实模板与规则试算)构造合规 `CaseFacts`，初始落库 `consentSelfService: false`，规则资格试算与客户实际点击同意分离。冻结规则阈值及 `data/seed.json` 保持原样。旅程、入口、经理看板读标题优先用落盘 `group_rooms.title`，缺失才回退组模板。

- 首拍 `photo` 由服务端一次生成两份独立媒体，`panorama_photo` 绑定 `panorama`，`damage_closeup` 绑定 02 组反光近照或 01/03 组清晰近照，记录各自媒体编号、来源、上传时间和状态。反光组近照状态为 `rephoto_needed`，补拍 `rephoto` 只更新近照为独立的清晰媒体，原全景保留。
- `photoConfirmed` 校验真实全景与清晰近照的媒体类型和两个不同的 `mediaId`，逐项确认。客户 `submitIntakeDocs` 分别产生合成驾驶证 `driver_license`、合成行驶证 `vehicle_license` 的唯一提交编号、来源和时间。顾问或演练核验岗 `verifyIntakeDocs` 须引用本房已提交的对应证件编号，记录核验角色与时间。后台代演资料带 `standIn`，禁止伪记为真人提交。
- `getBatchPolicy(batch)` 暴露 `stopAfterIntakeConfirmation`，默认关闭。开启即由 `allowed()` 和 `simulatedStep()` 同时拦截 `FORBIDDEN_AFTER_INTAKE = {"plan","assessment","approved","bill","payout","receipt","closed"}`，缺件期与确认后均拦截。保留建群、入群、首回、自助同意、首拍、补拍、查勘照片确认、证件提交核验、交接、30/60/120 秒升级、反馈约定与人工回应。四项均已确认且有独立合法证据编号时，同事务写唯一 `intakeConfirmed`（清单版本 `v5-intake-1`），重启从状态恢复且禁止重复签收。

## 后果

- S1a 仅交 ADR、索引与演练手册，过门禁并实际合并后，从该合并提交启动 S1b。后续按 S1b、S2、S3、S4 串行交付，分别承担存储、业务裁定与媒体生成、观察授权与评价复盘、同源前端与验收。
- 新表、新列为向后兼容增量。持久化事件、消息、提案、评价和回执作为同一证据链，复盘按授权房间和来源复算。评价用于复盘，禁止进入训练。
- 合成演练与正式构件分别取证，实际线上三会话同版本回执才可签收「部署后已验证」。详见[演练手册与验收矩阵](../15-v5-roadshow-and-rehearsal.md)。

## 回滚

S1a 文档可用反向 PR 一并撤回。后续运行时回滚需先备份服务构件、受管网页、合成知识包状态和两份受控配置版本，经批准后严格按顺序执行。

1. 撤销受控配置的 `mirrorAccess`，立即验证 `view=mirror`、`view=recap`、`mirror/media` 均返回 403。
2. `systemctl stop claimagent`，确认运行进程及在途任务停止，巡检、恢复、确定性直答和新业务写入均停用。
3. 恢复旧版 `server.cjs`、受管网页和合成知识包，首发前无合成知识包则按登记移除新增包，保留数据库增量表和历史数据。
4. 恢复兼容旧配置并显式指定旧版继续使用的兼容批次，例如原 V4 或独立非截止批次。仍须停驻收单的 V5 活动批次不得由旧服务加载，避免误推进及存量标题漂移。
5. `systemctl start claimagent` 启动旧版。
6. 按[验收矩阵 V5-17](../15-v5-roadshow-and-rehearsal.md#机械验收矩阵)核验健康检查及授权首页 200、未登录 302/401、经理看板可用、指定旧批次标题与事实一致、V5 新能力关闭和停驻案零推进。配置仅记录版本和校验结果。

## 关联

- 上位规则见[变更闸门](../governance/change-gate.md)与[仓库治理](../../AGENTS.md)。
- 拍板依据为阶段 2 A1–A4 裁定与阶段 3 v4.2 核签。规划 SHA-256 为 `4fcba9eb680635c8102bd4e467fd5fe6e1de3aed1e9ba501476fdc22a0ab88bc`。
