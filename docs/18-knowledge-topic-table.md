# 知识主题表

岗位知识参考与知识问答的主题表，是部署端单独提供的受控数据文件。当前项目使用合成演练材料。公开仓保留程序、合成样例和本说明。

## 文件位置与加载

| 项 | 值 |
| :--- | :--- |
| 本地受控主题表 | 部署端 `data/knowledge.local.json`，保存在静态根和公开仓之外 |
| 合成样例 | 仓内 `data/knowledge.synthetic.json`，仅供格式参考与测试 |
| 加载时机 | V5 处理知识请求时读取。旧版岗位知识卡在模块加载时读取默认表 |
| 校验实现 | `src/group/knowledge.ts` 的 `parseLibrary()` |

## 字段约束

字段格式、长度和来源层以 [V5 知识包契约](15-v5-roadshow-and-rehearsal.md#分层知识包与自动直答) 为准。任一条目格式不合法时，校验拒绝整份主题表。

## ref 编码

`ref` 指向内部材料的定位串，格式为 `<来源前缀>-<路径摘要前 8 位>:<起>-<止>`：

- 来源前缀：`H-` 表示手册类（`kind: handbook`），`S-` 表示调研类（`kind: survey`），`I-` 表示图注与 OCR 层（`kind: image_ocr`）。
- 路径摘要：来源文件**相对材料根目录**的路径以斜杠分隔，对其 UTF-8 字节计算 SHA-256，取前 8 位。手册类形如 `_processed_handbook/<文件名>`，调研类形如 `_processed_md/<子目录>/<文件名>`。同一份材料使用统一的根目录。
- 起止：原文行号区间，闭区间。

合成示例中，`H-1a2b3c4d:110-124` 指向手册类材料第 110 至 124 行。路径摘要和行号为示意。旧样例沿用自己的引用编号。格式校验只检查引用字符和长度，维护者仍须核对编号能追溯到该版本正文。

`ref` 只用于内部定位，**不出现在对客内容中**，也不作为对外引用格式。`summary` 是脱敏摘要，不是原文摘录。

## 检索与答复边界

- `terms` 用于问句匹配；命中后产出岗位知识卡，并取第一条手册类证据供知识问答使用。
- 检索可能返回 `no_match`、`survey_only`、`tie_score`、`knowledge_unavailable` 等原因；`tie_score` 表示多个主题得分相同，此时不给出证据。
- 命中主题有多份手册引用或主题标题重复时，岗位仍可看匹配资料，直答按 `policy_restricted` 转人工。发出对客答复前再次核对候选的来源、版本和证据。已改动的候选交由岗位核实。
- 使用本地受控表时，知识直答还要求显式批准主题、核准手册短句、适用问句及出站检查。合成包及各答复通道的规则见 [自动直答契约](15-v5-roadshow-and-rehearsal.md#分层知识包与自动直答)。
- `approvedReply` 是对客短句，由业务负责人核准后填写。

## 受控知识检索接口

检索索引含可还原的原文片段，只由后端读取并返回定位，不新增静态托管。部署契约如下（决策见 [ADR 0039](decisions/0039-knowledge-search-route.md)）：

- 目录：`<数据根>/knowledge-index/<版本>/index-v2.json` 与同目录 `aliases.json`。数据根默认 `data/`（相对服务进程工作目录），可用环境变量 `CLAIM_KNOWLEDGE_INDEX_DIR` 覆盖。索引、别名表与原文都在静态根之外。
- 版本：按目录名字典序倒序试读，取第一个存在且通过结构校验的版本；损坏或半写坏的版本跳过并告警，不拼凑其它版本。需要日期顺序时版本名使用零填充，如 `20261218-1`。
- 索引由 `scripts/kb/rag_build.py --index <目录>/index-v2.json` 产出；字段沿用该脚本的 `n_chunks`、`avgdl`、`chunks`、`df`、`lengths`、`postings`。
- 别名表是 JSON 数组，每条 `{"query", "expand"?, "source"?, "heading"?, "boost"?}`：`query` 为正则，`expand` 为追加的检索词，`source` 为命中的相对路径前缀，`heading` 为须出现的章节名，`boost` 为命中加分。正则方言是 JavaScript `RegExp`，忽略大小写写在开头的 `(?i)`；加载时编译校验，非法规则丢弃并告警。
- 接口：`GET <CHAT_BASE>/api/knowledge/search?q=<问句>[&top=1..10][&kind=handbook|survey|image_ocr]`。组路由挂在群体验路径上，`CHAT_BASE` 默认 `/demos/chat`，同时也在 `<BASE_PATH>/chat`（默认 `/demos/claimagent/chat`）可达；不是 `<BASE_PATH>/api/...`。`q` 去空白后 2–80 字，不接受控制字符、`..` 与斜杠；只收这三个参数，重复或越界返 400。非 GET 返 405 并带 `Allow: GET`。
- 授权：挂平台既有登录态，仅理赔岗可查。未登录 401，非理赔岗 403，索引不可用 503；错误分支只回固定文案，不带路径或文件名。响应沿用组路由的 `Cache-Control: private, no-store`。
- 响应：`{"version", "query", "hits": [...]}`，每条命中只有 `ref`、`kind`、`layer`、`title`、`heading`、`score`。`title` 是材料名（文件名主干），`heading` 是章节路径，均属内部定位信息，只用于岗位回查材料，不进对客内容，不返回原文正文。
- 打分：与 `scripts/kb/rag_query.py` 同口径（CJK 二元组加单字、英文数字按词、BM25 K1=1.2 B=0.75、别名加分只作用于 `source` 层）。

## 维护流程

1. 在受控目录准备候选主题表，保留已批准的版本。
2. 在安装了仓库依赖的工作区调用服务端同一读取器。命令只输出来源判定，表内容留在受控目录。

```bash
node --import tsx --input-type=module -e 'import { loadV5Library } from "./src/group/knowledge.ts"; const { kind } = loadV5Library(process.argv[1]); console.log(kind); process.exitCode = kind === "local" ? 0 : 1;' -- /path/to/local/package
```

3. 候选目录中的文件名为 `knowledge.local.json`。核对 `local`，再回归既有匹配问句和转人工样例。合法性与对客权限分别签收，格式通过后仍须核对主题、版本和引用的批准记录。

> 本地表不存在时才尝试加载合成包。本地表损坏时记 `broken_local` 并转人工。健康检查只用于确认应用可用，知识来源以独立校验结果为准。

## 新增主题的注意事项

- 新增主题的 `terms` 与既有主题重叠时，可能造成既有主题变成 `tie_score` 而不再给出证据。新增后须回归既有主题的问句。
- `summary` 必须是可核对的摘要：能在对应 `ref` 行号区间内找到依据。材料未规定的，写「手册未规定，待业务确认」，不推断、不补全。
- **`ref` 必须指向原文正文，不得指向导读或配图说明注释层。** 三层 Markdown 中导读与配图说明属补充内容，不是原文；引用它们会把推断当作依据。
- 主题只有调研类证据时，命中会返回 `survey_only`：产出岗位卡但不给出答复证据。调研只供岗位参考，不用于生成对客答复。若某问题域材料确实无手册条款，可如实建成调研类主题，但 summary 须写明手册未规定。
- 合成样例与测试数据一律标注「示例/合成」。

## 相关文档

- [ADR 0009 · 实时演练的知识问答与人工交接](decisions/0009-journey-grounded-answers.md)
- [08 · 脱敏与公开边界](08-sanitization.md)
- [11 · 理赔群聊 SOP](11-claim-chat-sop.md)
