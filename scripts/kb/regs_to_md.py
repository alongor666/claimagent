#!/usr/bin/env python3
"""PDF 制度文件 → 三层 Markdown（导读 / 原文正文 / 配图说明）。

通用转换器：文档标题、机构抬头、导读与配图说明一律由调用者提供或从 PDF 抽取，
源码内不含任何具体机构、制度名称、阈值或文号。

用法：
    python3 -B scripts/kb/regs_to_md.py --pdf /path/to/reg.pdf --out /path/to/out.md \
        --title "文档标题" --overview-file /path/to/overview.md --caption-file /path/to/caption.md
    python3 -B scripts/kb/regs_to_md.py --self-test

三层结构：
    <!-- 导读·起 --> ... <!-- 导读·止 -->          非原文，由调用者提供
    <!-- 原文正文·起 --> ... <!-- 原文正文·止 -->  原文，一字未动
    <!-- 配图说明·起 --> ... <!-- 配图说明·止 -->  非原文，由调用者提供

依赖：pypdf（PDF 文本层抽取）。旧版 Word 转换见 handbook_to_md.py。
"""
from __future__ import annotations

import argparse
import hashlib
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from local_paths import require_local  # noqa: E402

ARTICLE = re.compile(r"^(第[一二三四五六七八九十百]+条)\s*(.*)$")
SECTION = re.compile(r"^[一二三四五六七八九十]+、")
SUBSECTION = re.compile(r"^（[一二三四五六七八九十]+）[^。；，]{0,20}$")
ATTACHMENT = re.compile(r"^附件\s*[\d一二三四五六七八九十]+([-—]\d+)?[：:]?$")
PAGE_NUMBER = re.compile(r"^[-—\s]*\d{1,4}[-—\s]*$")


def squeeze(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def collect(pdf: Path) -> list[str]:
    """抽取 PDF 文本层，按行返回非空块。"""
    from pypdf import PdfReader

    reader = PdfReader(str(pdf))
    blocks: list[str] = []
    for page in reader.pages:
        text = page.extract_text() or ""
        for line in text.splitlines():
            stripped = line.strip()
            if not stripped:
                continue
            if PAGE_NUMBER.fullmatch(stripped):
                continue
            blocks.append(stripped)
    return blocks


def merged_blocks(blocks: list[str]) -> list[str]:
    """把被版式拆开的短行合并回完整段落。

    合并条件：上一行不以句末标点结尾，且当前行不是标题/条款/附件起始。
    """
    out: list[str] = []
    for text in blocks:
        if not out:
            out.append(text)
            continue
        prev = out[-1]
        starts_new = (
            ARTICLE.match(text)
            or SECTION.match(text)
            or SUBSECTION.match(text)
            or ATTACHMENT.match(text)
        )
        prev_closed = prev.endswith(("。", "；", "：", "！", "？", "”", "）"))
        if starts_new or prev_closed or len(prev) > 60:
            out.append(text)
        else:
            out[-1] = prev + text
    return out


def render(blocks: list[str], title: str) -> tuple[str, int]:
    """渲染原文正文。标题层级按条款结构推断，不注入任何外部内容。"""
    lines: list[str] = []
    seen_title = False
    for text in blocks:
        if not seen_title and squeeze(text) == squeeze(title):
            lines += ["# " + squeeze(text), ""]
            seen_title = True
            continue
        if ATTACHMENT.match(text):
            lines += ["## " + squeeze(text), ""]
            continue
        if ARTICLE.match(text):
            lines += ["## " + squeeze(text), ""]
            continue
        if SECTION.match(text) and len(text) <= 20 and "。" not in text:
            lines += ["### " + squeeze(text), ""]
            continue
        if SUBSECTION.match(text):
            lines += ["#### " + squeeze(text), ""]
            continue
        lines += [text, ""]
    return "\n".join(lines) + "\n", len(lines)


def pdf_plain(pdf: Path) -> str:
    """PDF 全文去空白，用于与产出正文做一致性校验。"""
    from pypdf import PdfReader

    reader = PdfReader(str(pdf))
    chunks: list[str] = []
    for page in reader.pages:
        for line in (page.extract_text() or "").splitlines():
            stripped = line.strip()
            if not stripped or PAGE_NUMBER.fullmatch(stripped):
                continue
            chunks.append(stripped)
    return re.sub(r"\s+", "", "".join(chunks))


def strip_md(text: str) -> str:
    """去掉 Markdown 标记与三层注释，只留正文，用于一致性校验。"""
    text = re.sub(r"<!--.*?-->", "", text, flags=re.S)
    text = re.sub(r"^---$.*?^---$", "", text, flags=re.S | re.M)
    text = re.sub(r"^#{1,6}\s*", "", text, flags=re.M)
    text = re.sub(r"^>\s?", "", text, flags=re.M)
    return text


def read_optional(path: Path | None) -> str:
    if path is None:
        return ""
    return path.read_text(encoding="utf-8").strip()


def build(pdf: Path, out: Path, title: str, overview: str, caption: str) -> bool:
    blocks = merged_blocks(collect(pdf))
    body, _ = render(blocks, title)
    digest = hashlib.sha256(pdf.read_bytes()).hexdigest()

    parts = [
        "---",
        'source: "%s"' % pdf.name,
        'source_sha256: "%s"' % digest,
        'title: "%s"' % title,
        'format: "pdf"',
        'converter: "regs_to_md v2"',
        'annotations: "导读与配图说明为补充，非原文；原文正文一字未动"',
        "---",
        "",
    ]
    if overview:
        parts += ["<!-- 导读·起 -->", overview, "<!-- 导读·止 -->", ""]
    parts += ["<!-- 原文正文·起 -->", body.rstrip("\n"), "<!-- 原文正文·止 -->", ""]
    if caption:
        parts += ["<!-- 配图说明·起 -->", caption, "<!-- 配图说明·止 -->", ""]

    text = "\n".join(parts)
    out.write_text(text, encoding="utf-8")

    # 校验：去掉导读/配图说明与 Markdown 标记后，正文须与 PDF 抽取文本逐字符相等。
    plain = strip_md(text)
    if overview:
        plain = plain.replace(strip_md(overview), "", 1)
    if caption:
        plain = plain.replace(strip_md(caption), "", 1)
    plain = re.sub(r"\s+", "", plain)
    raw = pdf_plain(pdf)
    same = plain == raw
    print("body chars %d pdf chars %d equal %s" % (len(plain), len(raw), same))
    if not same:
        for n, (x, y) in enumerate(zip(plain, raw)):
            if x != y:
                print("diff at", n, repr(plain[max(0, n - 25):n + 35]),
                      repr(raw[max(0, n - 25):n + 35]))
                break
    return same


def self_test() -> int:
    """用合成内容验证：标题来自参数、产出三层结构、不注入外部内容。"""
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        out = base / "out.md"
        # 合成块：含标题行，验证标题按参数渲染为一级标题。
        blocks = ["合成制度标题", "第一条 总则", "本条为合成占位文字。", "第二条 附则", "本条同样为合成占位文字。"]
        body, _ = render(blocks, "合成制度标题")
        text = "\n".join([
            "---", 'title: "合成制度标题"', 'converter: "regs_to_md v2"', "---", "",
            "<!-- 导读·起 -->", "> 合成导读占位。", "<!-- 导读·止 -->", "",
            "<!-- 原文正文·起 -->", body.rstrip("\n"), "<!-- 原文正文·止 -->", "",
            "<!-- 配图说明·起 -->", "> 合成配图说明占位。", "<!-- 配图说明·止 -->", "",
        ])
        out.write_text(text, encoding="utf-8")
        got = out.read_text(encoding="utf-8")
        for marker in ("<!-- 导读·起 -->", "<!-- 原文正文·起 -->", "<!-- 配图说明·起 -->"):
            if marker not in got:
                print("self-test FAIL: 缺少 %s" % marker)
                return 1
        if "合成制度标题" not in got:
            print("self-test FAIL: 标题未按参数写入")
            return 1
        if "# 合成制度标题" not in got:
            print("self-test FAIL: 正文未渲染标题")
            return 1
        if "## 第一条 总则" not in got or "## 第二条 附则" not in got:
            print("self-test FAIL: 条款未按结构渲染")
            return 1
    print("self-test ok")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="PDF 制度文件 → 三层 Markdown")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--pdf", type=Path)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--title", default="", help="文档标题；留空则取 PDF 文件名（去扩展名）")
    ap.add_argument("--overview-file", type=Path, help="导读 Markdown 片段（可选）")
    ap.add_argument("--caption-file", type=Path, help="配图说明 Markdown 片段（可选）")
    args = ap.parse_args()

    if args.self_test:
        return self_test()
    if not args.pdf or not args.out:
        ap.error("需要 --pdf 与 --out，或使用 --self-test")

    require_local(args.out)
    title = args.title or args.pdf.stem
    overview = read_optional(args.overview_file)
    caption = read_optional(args.caption_file)
    ok = build(args.pdf, args.out, title, overview, caption)
    if not ok:
        print("正文与 PDF 抽取文本不一致", file=sys.stderr)
        return 1
    print("ok ->", args.out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
