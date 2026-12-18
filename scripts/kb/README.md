# 本地知识库脚本

使用 Python 3，旧 Word 文件转换需要 LibreOffice，PDF 文本层转换需要能导入 `pypdf` 的 Python。路径、机构抬头和语料均由本地调用者提供。转换输出与源目录分开，输出位置须是仓外目录或被 Git 排除跟踪的目录。

```bash
python3 -B scripts/kb/inbox_to_md.py --self-test
python3 -B scripts/kb/inbox_to_md.py --inbox /path/to/local/inbox
python3 -B scripts/kb/handbook_to_md.py --source /path/to/handbook --output /path/to/local/inbox/_processed_handbook
python3 -B scripts/kb/handbook_overview_insert.py --handbook /path/to/local/inbox/_processed_handbook --overview /path/to/local/overviews
python3 -B scripts/kb/handbook_captions_merge.py --handbook /path/to/local/inbox/_processed_handbook --images /path/to/local/inbox/_handbook_images --check
python3 -B scripts/kb/rag_build.py --inbox /path/to/local/inbox --index /path/to/local/index.json
python3 -B scripts/kb/rag_query.py '示例查询' --index /path/to/local/index.json --original-only
python3 -B scripts/kb/rag_eval.py --index /path/to/local/index.json --cases /path/to/local/cases.json
python3 -B scripts/kb/regs_to_md.py --self-test
python3 -B scripts/kb/regs_to_md.py --pdf /path/to/reg.pdf --out /path/to/local/out.md \
  --title 文档标题 --overview-file /path/to/overview.md --caption-file /path/to/caption.md
```

附有导读与图注的输出建议在独立目录重转、对账和合并，再替换派生产物。PDF 转换输出可提取文字；页内的图示仍需逐页核对。配图脚本的 `--check` 在检测到补注变化或缺失时返回非零；`--anchors` 可传入本地 JSON，键为图名，值为正文中唯一的上文锚点。

索引保留文档类型、来源层及行号。评测输入包含题量与通过率，以及每题的 `id`、`question`、`evidence` 和 `answer_required`。`evidence` 每项声明来源路径前缀和必须同时命中的文本模式。`first_evidence` 可约束首条必须覆盖的证据，`critical` 标记必过题。提供 `--answers` 后会评估实际答案，该文件为题号到答案文本的映射。题库、原始材料、派生产物及本地检索索引在内部环境维护。

`regs_to_md.py` 把 PDF 制度文件转成三层 Markdown（导读 / 原文正文 / 配图说明）。文档标题、导读与配图说明均由调用者通过参数或片段文件提供，脚本本身不含任何机构抬头、制度名称、阈值或文号。导读与配图说明属补充内容，须在片段文件中自行标注出处与「非原文」；原文正文按条款结构推断标题层级，不注入外部内容。转换后会校验去标记后的正文与 PDF 抽取文本逐字符一致，不一致返回非零。该脚本依赖 `pypdf` 读取 PDF 文本层；页内图示仍需逐页人工核对。
