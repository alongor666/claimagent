# 理赔服务管家 · ClaimAgent

[![主干持续集成](https://github.com/alongor666/claimagent/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/alongor666/claimagent/actions/workflows/ci.yml)
[![主干脱敏检查](https://github.com/alongor666/claimagent/actions/workflows/sanitization.yml/badge.svg?branch=main)](https://github.com/alongor666/claimagent/actions/workflows/sanitization.yml)
[MIT 许可证](LICENSE)

**一套可运行的车险理赔人机协同参考实现。** 客户在同一个服务群里报案、补交材料、查看进度。AI 助理「安安」提示下一步、跟进待办，专属理赔管家接手需要判断或承诺的问题。

[快速开始](#快速开始) · [试跑一宗报案](#试跑一宗报案) · [三端演练](#三端演练) · [系统架构](#系统架构) · [文档导航](#文档导航) · [参与贡献](#参与贡献)

> [!IMPORTANT]
> **线上真实运行，业务全程合成。** 线上服务使用既有平台登录，实际校验权限并记录操作。所有环境只使用合成案情、附件、账单、支付和到账回执。禁止使用真实业务资料（含脱敏副本），也禁止只读接入正式业务系统。详见[项目边界](AGENTS.md#0-第一原则线上真实运行业务全程合成)。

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

## 系统架构

本地双屏演示从报案文字中提取估损、客户意愿等字段。可以沿着下图追踪一次「运行分流」的结果。

```mermaid
flowchart TD
    A["前台提取案情字段"] --> B["服务端校验输入"]
    B --> C["统筹助手调用规则引擎"]
    C --> D["返回分流决定与处置步骤"]
    D --> E["客户前台 · 下一步提示"]
    D --> F["后台驾驶舱 · 规则、原因与步骤"]
```

[前台解析](web/app.js) → [演示接口](src/adapters/demo/http.ts) → [输入校验](src/api-input.ts) → [流程编排](src/agents/orchestrator.ts) → [规则引擎](src/rules/engine.ts)

在[专项群](src/group/)中，安安按获准的知识和话术提供指引，证据不足时交给人工。责任认定、金额判断和对客承诺由授权岗位负责。开发与验证仅使用本地测试实现或获准的国产模型，禁止接入境外大模型服务。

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
| 如何扩展与验证 | [架构设计](docs/01-architecture.md) · [技术决策](docs/decisions/README.md) · [浏览器验证](docs/browser-smoke.md) · [平台访问控制](docs/governance/internal-platform.md) |
| 如何评估业务价值 | [收益核算方法](docs/05-roi.md) · [阶段规划](docs/06-roadmap.md) |

架构设计和阶段规划中的正式渠道、核心理赔与财务接入均待专项授权，须经过[变更审批](docs/governance/change-gate.md)。

## 参与贡献

在 [Issues](https://github.com/alongor666/claimagent/issues) 搜索或提交问题，附上合成输入、复现步骤、预期与实际结果。请勿粘贴真实案件、内部资料、地址或凭据。

先读[贡献指南](CONTRIBUTING.md)、[脱敏规范](docs/08-sanitization.md)和[仓库规约](AGENTS.md)。关联任务卡，在独立分支修改。`private/`、`.env`、本地数据库和 `dist/` 不得提交。提交前运行以下检查。

```bash
bun run check
python3 scripts/check-governance.py
python3 scripts/check-sanitization.py
```

Windows 将 `python3` 换成 `python`。请用 `bun run test` 单独运行单元测试。按[提交与核验流程](docs/pr-verification.md)扫描提交区间，创建可评审的拉取请求（PR），在正文用 `Closes #编号` 关联任务并附验证结果。

## 许可证

代码采用 [MIT 许可证](LICENSE)。本项目仅供技术参考，示例不构成保险产品说明、理赔结论或法律意见。
