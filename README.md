# 理赔服务管家 · ClaimAgent

[![主干持续集成](https://github.com/alongor666/claimagent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/alongor666/claimagent/actions/workflows/ci.yml)
[![主干脱敏检查](https://github.com/alongor666/claimagent/actions/workflows/sanitization.yml/badge.svg?branch=main)](https://github.com/alongor666/claimagent/actions/workflows/sanitization.yml)
[MIT 许可证](LICENSE)

**让车险理赔从「客户催着办」变成「公司主动办」。**

ClaimAgent 是一套可运行的车险理赔人机协同参考实现。客户报案后，在同一个服务群里补交材料、查看进度、找人处理异议。AI 助理「安安」整理案情、提示缺项、跟进待办。专属理赔管家负责核实事实、作出判断并兑现承诺。

[使命与价值](#使命愿景与价值) · [需求来源](#需求从哪里来) · [快速开始](#快速开始) · [三端演练](#三端演练) · [技术栈](#技术栈与系统架构) · [模型与智能体](#模型与智能体) · [开发指南](#开发指南) · [协作方式](#团队如何协作) · [文档导航](#文档导航)

> [!IMPORTANT]
> **线上真实运行，业务全程合成。** 线上服务使用既有平台登录，实际校验权限并记录操作。所有环境只使用合成案情、附件、账单、支付和到账回执。禁止使用真实业务资料（含脱敏副本），也禁止只读接入正式业务系统。详见[项目边界](AGENTS.md#0-第一原则线上真实运行业务全程合成)。

## 使命、愿景与价值

**使命是减少客户在出险后的不确定感。** 客户每次打开服务群，都应能找到三个问题的答案。「现在办到哪了？我还需要做什么？谁会在什么时候回复我？」

**愿景是让信息和责任随案件传递。** 从报案、查勘、定损、核损到赔付与回访，下一位经办人能接着已有记录处理，客户不用从头讲一遍。即使案件已经结案，尚未解决的回访问题也有人跟进。

| 对谁有价值 | 希望改变什么 | 在合成演练中看什么 |
| --- | --- | --- |
| 车主 | 少跑一趟、少交一次材料，能选择自助或到场 | 已收材料是否保留，补件提示是否说明缺哪一项 |
| 理赔管家 | 接手时已有案情和待办，能赶在客户追问前回复 | 认领后有没有实际回应，约定反馈前有没有提醒 |
| 管理者 | 找到案件在哪个环节停住、谁能继续处理 | 按同一案号复查责任人、等待时长、交接和回访结果 |

客户体验从关怀、掌控感、速度和便捷四方面观察。评估组织收益时，按[收益核算方法](docs/05-roi.md)汇总控损减损净额和委外、人力降本，扣除系统与团队投入、误拦成本，避免重复计数。合成演练只能验证计算与流程。

## 需求从哪里来

团队用 WorkBuddy 辅助一线访谈，围绕客户和经办人各自遇到的困难形成原型。业务人员用[采访确认后的七环节需求](docs/10-claim-chat-requirements.md)界定场景，再用[岗位作业说明](docs/11-claim-chat-sop.md)写清谁来处理、什么时候算办完。后续讨论按原编号进入[语音纪要需求台账 #203](https://github.com/alongor666/claimagent/issues/203)，分别记录实现证据、待签收项和暂缓项。

**一条需求怎样变成可验收的功能？** 以台账第 9 项中的查勘交件为例，以下为合成示例。

| 步骤 | 团队要回答的问题 | 对应产物 |
| --- | --- | --- |
| 发现问题 | 已交全景，只有近照反光，为什么要重交整套照片？ | [查勘与补拍需求](docs/10-claim-chat-requirements.md) |
| 定义动作 | 保留全景和首次近照，只提示补一张清晰近照。无法判断时请查勘岗核实 | [02 组演练脚本](docs/15-v5-roadshow-and-rehearsal.md) |
| 实现与验证 | 系统怎样判断要补拍？全景和近照能否被误当成同一张？ | [查勘流程](src/group/journey.ts) · [影像预检测试](tests/vision-precheck.test.mjs) · [材料记录测试](tests/v5-store-contract.test.mjs) |
| 回到现场 | 客户只补了近照，顾问能否看见原图与新图，观察端能否核对收单结果？ | [三端验收步骤](docs/v4-single-case-rehearsal.md) · [浏览器复验](scripts/browser-v5-show.mjs) |

访谈和调研帮助发现问题，原件留在受控环境。进入演练的材料重新合成。岗位手册提供知识依据，调研意见与客户评价用于复盘，不能直接变成对客承诺。

## 快速开始

本地双屏演示无需模型密钥。推荐使用与[持续集成](.github/workflows/ci.yml)一致的 **Node.js 24** 和 **Bun 1.3.14**。Bun 管理依赖和脚本，Node.js 运行服务并提供内置 SQLite。运行测试和检查还需要 Python 3.10 或更高版本。

```bash
git clone https://github.com/alongor666/claimagent.git
cd claimagent
bun install --frozen-lockfile
bun run dev
```

打开[双屏演示](http://127.0.0.1:8790/)，右上角应显示「在线」。也可以查看[健康检查](http://127.0.0.1:8790/api/health)，默认返回 `"ok": true` 和 `"env": "demo"`。按 `Ctrl+C` 停止服务。

## 试跑一宗报案

在左侧「C 端前台」输入下列**合成示例**，点击「运行分流」。左侧看客户收到的下一步提示，右侧看「后台驾驶舱」中的分流依据和处置步骤。

| 输入内容（每次一行） | 客户看到的下一步 | 后台分流规则 |
| --- | --- | --- |
| `倒车碰柱，估损 12000 元，同意自助` | 等待理赔人员联系，确认现场情况 | 重案优先 `R5_MAJOR_CASE` |
| `倒车碰柱，估损 3200 元，要求到场` | 留意查勘人员来电 | 现场查勘 `D9_FORCED_ONSITE` |
| `倒车碰柱，估损 3200 元` | 等待工作人员确认办理方式 | 征求意愿 `D9_NEED_CONSENT` |
| `倒车碰柱，估损 3200 元，同意自助` | 按提示线上拍照 | 自助查勘 `D9_SELF_SERVICE` |

**为什么同意自助还要到场？** 页面按提交时刻判断。默认北京时间 06:00 至 22:00（不含 22:00）可复现表中全部结果。夜间最后两行也会转现场查勘。想随时复现白天的结果，可运行[固定在上午 10 点的浏览器测试](docs/browser-smoke.md)。

再试两个不受报案时刻影响的操作。

- 点击「核损锁 R4」，应看到 `R4_ASSESSMENT_LOCK` 和 `deny`。核损未通过时，系统阻止生成或推送正式电子定损单。
- 拖动「三级熔断」时间轴。默认 3 小时显示 `L1`，18 小时显示 `L2`，24 小时仍为 `L2`，拖至 25 小时变为 `L3`。

顶部的案件数和示例减损只汇总[预置合成案例](data/seed.json)。临时输入不会累加，示例金额不代表实际收益。

## 三端演练

从[项目总导航](http://127.0.0.1:8790/nav/)浏览功能，或进入[理赔演练中心](http://127.0.0.1:8790/demos/chat/)。线上办理和观察需要同一场次下三个独立的授权会话。

以「倒车碰柱」为例，客户提交的近照反光时，系统保留全景，只提示补拍近照。客户追问能否全额赔付时，安安将问题交给理赔管家核实。

| 角色 | 在同一案件里做什么 | 如何核对结果 |
| --- | --- | --- |
| 客户 | 选择查勘方式，补拍近照，提交合成证件 | 查看补拍提示、材料状态和回复 |
| 理赔管家 | 核验材料，接手问题，约定反馈时间 | 查阅原图与补拍记录，确认实际发送回执 |
| 管理观察者 | 只读查看客户与管家两端，复盘交接过程 | 按同一案号对照消息、事件与评价，不能代办 |

### 按演练目标选入口

- **一个人先看流程**。在项目总导航的「第 3 站」选择「进入 6 步互动模拟」。操作只在页面上演示，不写入案件记录。
- **走完一宗案件**。[V4 单案三端](docs/v4-single-case-rehearsal.md) 从报案走到维修、模拟支付、到账核验、结案与回访。26 步实操依赖独立的单案服务，默认启动命令只启动主应用。
- **练习多人协作**。从「我的服务群」进入[十组常驻演练](docs/12-v3-experience.md)。[V5 演练与复盘](docs/15-v5-roadshow-and-rehearsal.md)重点核对答复依据、人工接手和实时镜像。02 组的材料流程停在「材料齐备待定损」。
- **准备现场讲解**。按 [V4 正式路演手册](docs/14-v4-roadshow.md) 区分静态分镜、现场办理与只读观察。

本地测试只验证对应代码路径。线上验收须另外记录版本、场次、角色、动作和回执，区分真人操作、智能体执行、后台代演和模拟时钟。

## 技术栈与系统架构

| 层次 | 技术选择 | 从哪里读代码 |
| --- | --- | --- |
| 浏览器 | 原生 HTML、CSS、JavaScript 模块 | [双屏首页](web/index.html) · [客户与管家工作台](web/chat/v3.html) · [管理工作台](web/chat/manager-workspace.html) |
| 服务与实时同步 | Node.js、TypeScript、Express、WebSocket（`ws`） | [服务入口](src/server.ts) · [专项群路由](src/group/router.ts) · [会话通知](src/group/realtime.ts) |
| 案件与记录 | SQLite（`node:sqlite`），本地合成种子数据 | [案例初始化](src/store.ts) · [群消息与审计](src/group/store.ts) · [领域事件](src/core/domain-events.ts) |
| 规则与时效 | TypeScript 规则函数、YAML 参数、定时触发器 | [规则引擎](src/rules/engine.ts) · [节点计时](src/sla/node-timing.ts) · [主动跟进](src/core/proactive-worker.ts) |
| 开发与验证 | Bun、`tsx`、TypeScript、Vitest、Playwright、Python、GitHub Actions | [依赖与命令](package.json) · [锁文件](bun.lock) · [持续集成](.github/workflows/ci.yml) |

**两条路径可以分别调试。** 双屏首页演示一次分流，专项群则让不同角色持续办理同一案件。专项群按场次、案件和角色校验权限。

```mermaid
flowchart TD
    A["双屏首页 · 报案描述"] --> B["校验案情并调用分流规则"]
    B --> C["客户看下一步 · 后台看依据"]
    D["专项群 · 客户和管家操作"] --> E["核验身份、案号与可执行动作"]
    E --> F["办理流程 · 人工确认与规则检查"]
    G["知识检索与可选模型"] -->|提供建议| F
    H["承诺与时效巡检"] -->|提示待办| F
    F --> I["SQLite · 消息、事件与回执"]
    I --> J["各席位按权限查看进度和复盘"]
```

### 模型与智能体

安安是客户在群里看到的 AI 助理。服务端根据案件事实、规则和知识证据决定可以提供哪些帮助。**判断责任、核定金额、作出承诺和确认到账各有授权与回执要求。** 模型没有直接改写案件或执行付款的权限。

| 场景 | 默认行为 | 启用模型后的边界 |
| --- | --- | --- |
| [双屏分流](src/agents/orchestrator.ts) | 前台提取字段，服务端按规则分流 | 这条路径无需模型，客户意愿和金额门槛由代码判断 |
| [基础群聊与草稿](src/group/agent.ts) | 离线处理 | 可选 DeepSeek 文本增强，默认模型名为 `deepseek-chat`，由 `DEEPSEEK_MODEL` 指定 |
| [V5 知识问答](src/group/knowledge-answer.ts) | 未配置模型时，合成知识包可按规则返回获准短句 | 独立知识通道只发送受控主题、关键词、手册摘要和候选短句。自动答复要求与核准文本一致，超时、空答或异文交人工 |
| [照片预检](src/group/vision-precheck.ts) | 按合成剧本预设处理 | 01、02 组启用 `CLAIM_VISION_DEMO=1` 且知识通道使用 `deepseek-flash` 时，只分析服务端生成的合成样图。失败或看不清时交查勘岗复核 |

业务推理的开发与验证只使用本地测试实现或获准的国产模型。禁止在应用中接入境外大模型服务。本地试跑不需要凭据。线上是否实际调用模型须查当次记录。

<details>
<summary>怎样区分离线回答、模型核验与人工复核？</summary>

- 基础群聊读取 [`DEEPSEEK_*` 配置](.env.example)。[专项群知识通道](src/group/knowledge-answer.ts)单独读取 `CLAIM_KNOWLEDGE_BASE`、`CLAIM_KNOWLEDGE_MODEL` 和 `CLAIM_KNOWLEDGE_KEY_FILE`，由受控环境提供。不要把密钥写进代码或任务卡。
- 在 V5 知识核验结果中，`deterministic_handbook` 表示按手册规则选用核准短句，`model_verified_handbook` 表示模型返回的文本与核准短句一致。两者都要再看发送记录，才能确认客户收到答复。
- 已配置知识模型却调用失败时，`model_fallback` 表示需要人工核实。不能把失败记为离线答对。查阅[问答测试](tests/knowledge-answer.test.ts)和[知识发布核验](docs/v5-knowledge-release-signoff.md)了解反例。

</details>

### 智能体如何受控运行

以「尾灯被撞了，照片怎么拍？」和「维修费能全额报销吗？」两条合成问句为例。

1. **查依据**。系统从[知识主题表](docs/18-knowledge-topic-table.md)匹配手册。拍照问题只有在主题获准、依据唯一、答复通过检查时才可直答。涉及赔付的问题交给管家。
2. **分配操作权**。[提案引擎](src/core/proposal-engine.ts)区分自动处理、顾问确认和人工接管。管家可编辑或拒绝草稿。人工接管后，安安停止自动对客发言，继续提供岗位辅助。
3. **检查再发送**。[发送前检查](src/core/outbound-filter.ts)限制越权承诺和内部信息外露，[回执校验](src/core/receipt-guard.ts)约束到账表述。新消息或接管改变上下文时，旧答案不能迟到补发。
4. **跟进到有结果**。[后台巡检](src/core/proactive-worker.ts)检查承诺时间和停滞节点。管理者可按消息与事件核对谁认领、何时实际回复，以及客户是否仍有异议。

## 开发指南

在[快速开始](#快速开始)的基础上，先从一个可复现的问题入手。开发服务由 `tsx watch` 启动。修改前端静态文件后刷新页面，在另一个终端运行测试。

**客户没有明确同意时，怎样避免自动进入自助查勘？**

1. 在默认日间时段用[报案示例](#试跑一宗报案)最后两行做对照，只改变「同意自助」这一个条件。夜间可以直接运行下方固定时刻的浏览器测试。
2. 在 [`readRouteFacts`](web/app.js) 检查意愿提取，在浏览器网络面板查看 `POST /api/route` 的 `consentSelfService`。再沿[演示接口](src/adapters/demo/http.ts) → [输入校验](src/api-input.ts) → [编排](src/agents/orchestrator.ts) → [分流规则](src/rules/engine.ts)定位差异。
3. 在[规则测试](tests/rules.test.ts)核对未同意、已同意与夜间分支。涉及文字解析或客户提示时，同时检查[双屏浏览器用例](scripts/browser-smoke.mjs)。不要为了让示例通过而修改冻结阈值。

```bash
bun run test tests/rules.test.ts
bunx playwright install --only-shell chromium
bun run test:browser
```

| 如果要改动 | 先读 | 定向验证 |
| --- | --- | --- |
| 知识命中与转人工 | [检索](src/group/knowledge.ts) · [答复](src/group/knowledge-answer.ts) | `bun run test tests/knowledge-answer.test.ts` |
| 反光识别与补拍 | [预检](src/group/vision-precheck.ts) · [流程](src/group/journey.ts) | `bun run test tests/vision-precheck.test.mjs` |
| 承诺提醒与顾问待办 | [主动跟进](src/core/proactive-worker.ts) · [群内衔接](src/group/proactive-bridge.ts) | `bun run test tests/proactive-bridge.test.ts` |
| 手机端全流程 | [专项群页面](web/chat/) · [浏览器验证](docs/browser-smoke.md) | `bun run test:browser:journey` |

想评估安安是否该答、有没有越权，可运行 `node --import tsx scripts/evaluate-v5-answer.ts`。这项[离线评估](docs/v5-offline-answer-evaluation.md)使用固定合成样本，不调用线上模型。

<details>
<summary>运行配置与常见问题</summary>

- **端口占用**　macOS 或 Linux 可用 `PORT=18790 bun run dev`，PowerShell 先执行 `$env:PORT = "18790"` 再运行 `bun run dev`。按终端显示的地址访问。
- **只想试跑一次**　默认数据库是 `data/claimagent.db`。macOS 或 Linux 可用 `DB_PATH=:memory: bun run dev`，PowerShell 可先执行 `$env:DB_PATH = ":memory:"`。退出后内存中的演练记录消失，也不会留下该库的临时文件。
- **运行模式**　[`CLAIM_ENV`](src/core/runtime.ts) 默认为 `demo`。线上地址与登录状态不能说明运行模式。子路径由 [`BASE_PATH` 和 `CHAT_BASE_PATH`](src/server.ts) 控制，修改后请相应调整上面的链接。
- **容器试跑**　从干净检出执行 `docker build -t claimagent .`，再运行 `docker run --rm -p 127.0.0.1:8790:8790 -e BASE_PATH= claimagent`。这里将 [Dockerfile](Dockerfile) 的默认子路径置空，以便复用上面的本地链接。
- **规则参数**　macOS 或 Linux 可用 `CLAIMAGENT_CONFIG=config/claimagent.example.yaml bun run start` 加载[示例配置](config/claimagent.example.yaml)。自定义文件用 `config/claimagent.local.yaml`，显式指定路径后重启。只有[加载器](src/config.ts)读取的字段生效。未指定项沿用默认值，文件不可读或已支持字段校验失败会阻止启动。业务时区由 `BUSINESS_TIMEZONE` 控制。
- **估损口径**　当前只收一个估损金额。默认小额上限为 5,000 元，达到 10,000 元优先进入重案。车物与人伤分项判定仍[待业务确认](docs/decisions/0005-injury-estimate.md)。新配置作用于新判定，已有案例保留原判定。
- **方案收集返回 503**　未配置时 `plan/` 暂停服务，不影响双屏演示。平台负责人通过 `CLAIM_PLAN_CONFIG` 指定配置，可用 `CLAIM_PLAN_DB` 指定回执库。只有收到新增记录回执才算成功，结果待核对时避免重复提交，回滚须保留回执库。详见[方案收集实现](src/plan.ts)。

</details>

## 文档导航

| 我想了解 | 从这里开始 |
| --- | --- |
| 客户如何获得帮助 | [服务触点](docs/04-touchpoints.md) · [专项群作业流程](docs/11-claim-chat-sop.md) · [管理复盘](docs/13-management-review.md) |
| 哪些动作应拦截或升级 | [规则与风险场景设计](docs/02-guardrails.md) · [时效与三级熔断](docs/03-sla-and-fuse.md) · [规则测试](tests/rules.test.ts) |
| 安安的答复依据从哪里来 | [知识主题表](docs/18-knowledge-topic-table.md) · [本地检索与评测](scripts/kb/README.md) · [知识发布核验](docs/v5-knowledge-release-signoff.md) |
| 如何扩展与验证 | [架构设计](docs/01-architecture.md) · [智能化能力检查清单](docs/19-architecture-capability-checklist.md) · [技术决策](docs/decisions/README.md) · [浏览器验证](docs/browser-smoke.md) · [平台访问控制](docs/governance/internal-platform.md) |
| 如何评估业务价值 | [收益核算方法](docs/05-roi.md) · [阶段规划](docs/06-roadmap.md) |

架构设计和阶段规划中的正式渠道、核心理赔与财务接入均待专项授权，须经过[变更审批](docs/governance/change-gate.md)。

## 团队如何协作

**人负责定义问题、裁决和验收，智能体协助拆解、实现与验证。** 每个模块由业务与技术负责人共同把关。业务负责人确认口径和验收场景，技术负责人守住接口与质量，平台组维护公共能力，合规人员核对数据与权限边界。详见[协作与交付模型](docs/09-collaboration-and-delivery.md)。

### 研发工具与 Harness

这里的 Harness 指让智能体读取任务、使用工具、在限定范围内修改文件并交回验证结果的执行环境。团队可以换工具，交接依据始终是任务卡、分支、提交和可复现证据。

| 环节 | 项目复盘中的工具 | 下一位接手人需要拿到什么 |
| --- | --- | --- |
| 访谈与派工 | WorkBuddy 辅助访谈、整理原型，Orca 用于移动派工和续办 | 问题、涉及岗位、正反例和[任务卡](templates/task-card.md) |
| 研发与评审 | Codex、DeepSeek Harness（DSH）、Antigravity 等协助拆解、实现和复核 | 可修改范围、[智能体能力与权限](templates/agent-card.md)、分支、差异和测试结果 |
| 验收与复盘 | Playwright 复跑合成用例，WorkBuddy 可按[单案演练技能](templates/workbuddy-skills/v4-single-case-demo/SKILL.md)操作获授权的窗口 | 版本、角色、合成案、实际执行者、动作及回执 |

[项目开发复盘](web/chat/v3-show-extension.js)还记录了当时的模型分工。团队用 GPT 系列辅助规划、开发与评审，用 Gemini 辅助探索和文案，用 Hy-Flash 处理日常任务。这份历史分工不代表当前线上模型配置。本地启动应用无需安装这些研发工具。

**换一个 Harness 怎样接续？** 交接时给出任务号、主干基线、工作分支、已推送提交、已跑命令与未验证项。接手人先核对远端差异和验收判据，只在自己的工作树操作。共享文件的改动通过主干与 PR 交接，具体边界见[工作树与会话隔离](docs/decisions/0034-worktree-branch-session-isolation.md)。

### 从任务卡到拉取请求

在 [Issues](https://github.com/alongor666/claimagent/issues) 搜索或提交问题，附上合成输入、复现步骤、预期与实际结果。请勿粘贴真实案件、内部资料、地址或凭据。

1. **认领任务**。先读[贡献指南](CONTRIBUTING.md)、[脱敏规范](docs/08-sanitization.md)和[仓库规约](AGENTS.md)。用[任务模板](.github/ISSUE_TEMPLATE/task-card.yml)写明目标、允许改动与禁止项、验收判据、约束和证据。
2. **隔离改动**。从最新 `origin/main` 建分支。并行时每个会话使用独立 Git 工作树，通过 PR 或明确交接协作。涉及阈值、权限、跨模块契约时，先走[变更审批](docs/governance/change-gate.md)并登记决策。
3. **提交证据**。附合成输入、操作、预期与实测结果、剩余风险及回滚方法。涉及多个角色时，在同一案号下核对各端结果。

`private/`、`.env`、本地数据库和 `dist/` 不得提交。提交前运行以下检查。

```bash
bun run check
python3 scripts/check-governance.py
python3 scripts/check-sanitization.py
```

Windows 将 `python3` 换成 `python`。按[提交与核验流程](docs/pr-verification.md)扫描提交区间，创建可评审的拉取请求（PR），正文用 `Closes #编号` 关联任务。合并前核对最终提交的必需检查和未解决评审，合并后再核对主干检查。部署须另行授权，详见[开发与发布分工](docs/dev-topology.md)。

## 许可证

代码采用 [MIT 许可证](LICENSE)。本项目仅供技术参考，示例不构成保险产品说明、理赔结论或法律意见。
