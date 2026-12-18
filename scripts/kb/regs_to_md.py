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
    <!-- 原文正文·起 --> ... <!-- 原文正文·止 -->  PDF 文本层的提取结果
    <!-- 配图说明·起 --> ... <!-- 配图说明·止 -->  非原文，由调用者提供

依赖：pypdf（PDF 文本层抽取）。旧版 Word 转换见 handbook_to_md.py。
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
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
LAYER_MARKER = re.compile(r"<!--\s*(?:导读|原文正文|配图说明)·[起止]\s*-->")


def squeeze(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def collect(pdf: bytes) -> list[str]:
    """抽取 PDF 文本层，保留页码和其他纯数字行。"""
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(pdf))
    return [line.strip() for page in reader.pages
            for line in (page.extract_text() or "").splitlines() if line.strip()]


def render(blocks: list[str], title: str) -> str:
    """渲染原文正文。标题层级按条款结构推断，不注入任何外部内容。"""
    lines: list[str] = []
    seen_title = False
    for text in blocks:
        article = ARTICLE.match(text)
        if article and article[2]:
            # 同行条款是可引用条文。索引将 Markdown 标题用作路径，不能把条文放进标题。
            lines.append(text)
        elif not seen_title and squeeze(text) == squeeze(title):
            lines.append("# " + text)
            seen_title = True
        elif ATTACHMENT.match(text) or article:
            lines.append("## " + text)
        elif SECTION.match(text) and len(text) <= 20 and "。" not in text:
            lines.append("### " + text)
        elif SUBSECTION.match(text):
            lines.append("#### " + text)
        else:
            lines.append(text)
    return "\n\n".join(lines)


def read_optional(path: Path | None) -> str:
    if path is None:
        return ""
    return path.read_text(encoding="utf-8").strip()


def output_path(path: Path) -> Path:
    out = path.parent.resolve(strict=True) / path.name
    if os.path.lexists(out):
        raise FileExistsError(out)
    require_local(out)
    return out


def build(pdf: Path, out: Path, title: str, overview: str, caption: str) -> None:
    source = pdf.read_bytes()
    blocks = collect(source)
    if not blocks:
        raise ValueError("未抽取到 PDF 文本，请先核对来源或在受控环境完成文字识别")
    if any(LAYER_MARKER.search(text) for text in (*blocks, overview, caption)):
        raise ValueError("正文或注释包含三层分隔标记，请先核对输入")
    body = render(blocks, title)
    rendered = body.split("\n\n")
    if len(rendered) != len(blocks) or any(
        actual != original and re.sub(r"^#{1,6} ", "", actual, count=1) != original
        for actual, original in zip(rendered, blocks)
    ):
        raise ValueError("转换正文与 PDF 提取文本不一致")

    parts = [
        "---",
        "source: " + json.dumps(pdf.name, ensure_ascii=False),
        "source_sha256: " + hashlib.sha256(source).hexdigest(),
        "title: " + json.dumps(title, ensure_ascii=False),
        'format: "pdf"',
        'converter: "regs_to_md"',
        'annotations: "导读与配图说明为补充，原文正文为 PDF 文本层提取结果"',
        "---",
        "",
    ]
    if overview:
        parts += ["<!-- 导读·起 -->", overview, "<!-- 导读·止 -->", ""]
    parts += ["<!-- 原文正文·起 -->", body, "<!-- 原文正文·止 -->", ""]
    if caption:
        parts += ["<!-- 配图说明·起 -->", caption, "<!-- 配图说明·止 -->", ""]

    # 先写同目录临时文件，校验完成后独占发布，避免覆盖已有派生产物。
    with tempfile.TemporaryDirectory(dir=out.parent) as temp:
        staged = Path(temp) / "converted.md"
        staged.write_text("\n".join(parts), encoding="utf-8")
        out.hardlink_to(staged)


def self_test() -> int:
    """用合成文本验证正文、注释、空文本和已有输出边界。"""
    from unittest.mock import patch

    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        source = base / "synthetic.pdf"
        source.write_bytes(b"synthetic test input")
        out = base / "out.md"
        title, repeated = '合成"示例"制度标题', "合成占位文字。"
        first = "第一条 核对合成事项甲。"
        second = "第二条 登记合成事项乙。"
        blocks = [title, first, repeated, "0042", second, "第三条"]
        with patch.object(sys.modules[__name__], "collect", return_value=blocks):
            build(source, out, title, repeated, repeated)
            try:
                build(source, out, title, "新的合成导读", "")
            except FileExistsError:
                pass
            else:
                raise AssertionError("已有输出未拒绝重写")
        got = out.read_text(encoding="utf-8")
        header = next(line for line in got.splitlines() if line.startswith("title: "))
        assert json.loads(header.removeprefix("title: ")) == title
        assert f"<!-- 导读·起 -->\n{repeated}\n<!-- 导读·止 -->" in got
        assert f"<!-- 配图说明·起 -->\n{repeated}\n<!-- 配图说明·止 -->" in got
        assert f"<!-- 原文正文·起 -->\n# {title}\n\n{first}\n\n{repeated}\n\n0042\n\n{second}\n\n## 第三条\n<!-- 原文正文·止 -->" in got
        empty = base / "empty.md"
        with patch.object(sys.modules[__name__], "collect", return_value=[]):
            try:
                build(source, empty, title, "", "")
            except ValueError:
                pass
            else:
                raise AssertionError("空文本提取未被拒绝")
        assert not empty.exists()
        if os.name != "nt":
            alias = base / "dangling.md"
            alias.symlink_to(empty)
            try:
                output_path(alias)
            except FileExistsError:
                pass
            else:
                raise AssertionError("已有悬空链接未被拒绝")
            assert alias.is_symlink() and not empty.exists()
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

    try:
        from pypdf.errors import PdfReadError
    except ImportError:
        print("请使用已安装 pypdf 的 Python 执行转换", file=sys.stderr)
        return 1
    try:
        out = output_path(args.out)
        title = args.title or args.pdf.stem
        overview = read_optional(args.overview_file)
        caption = read_optional(args.caption_file)
        build(args.pdf, out, title, overview, caption)
    except FileExistsError:
        print("输出文件已存在，请使用新的输出路径", file=sys.stderr)
        return 1
    except (OSError, ValueError, PdfReadError) as error:
        print(f"转换失败：{error}", file=sys.stderr)
        return 1
    print("ok ->", out)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
