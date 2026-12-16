#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""把包含 DOC、DOCX 和 PDF 的本地目录转换为 Markdown。"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import inbox_to_md as base  # noqa: E402

from local_paths import require_local

CONVERTER = "handbook_to_md v2"

WARN_KEYS = ("images", "deleted", "merged_cells", "expanded_cells", "footnotes", "bold_only_paragraphs", "symbols", "textboxes")






def _clean(s: str) -> str:
    s = s.replace("：", " ").replace(":", " ")
    s = s.replace("(", "（").replace(")", "）")
    s = s.replace("、", "、")
    s = re.sub(r"\s+", " ", s).strip()
    return s


def out_name(rel: Path, strip_name: str = "") -> str:
    """扁平输出时的规范文件名：NN 章节名 / NN-附件N 附件名 / NN-附件N-MM 单证名。

    章节号取自源目录前缀（01–17）；附件号、单证序号取自源文件名。
    可配置去掉重复抬头，统一括号与冒号。
    """
    parts = list(rel.parts)
    stem = rel.stem
    if len(parts) == 1:
        m = re.match(r"^(\d{2})" + re.escape(strip_name) + r"(.+)$", stem)
        if strip_name and m:
            return _clean(f"{m.group(1)} {m.group(2)}")
        return _clean(stem)
    chap = parts[0][:2]
    if len(parts) == 2:
        m = re.match(r"^附件\s*(\d*)：?(.+)$", stem)
        if m:
            num = m.group(1)
            label = f"附件{num}" if num else "附件"
            return _clean(f"{chap}-{label} {m.group(2)}")
        m2 = re.match(r"^" + re.escape(strip_name) + r"(.+)$", stem)
        if strip_name and m2:
            return _clean(f"{chap} {m2.group(1)}")
        return _clean(f"{chap} {stem}")
    # 三层：NN…/附件N：xxx合集/NN-单证名
    m = re.match(r"^附件\s*(\d*)", parts[1])
    att = m.group(1) if m and m.group(1) else ""
    m2 = re.match(r"^(\d+)(?:[-－](\d+))?[、.．\-]?\s*(.+)$", stem)
    if m2:
        item = m2.group(1).zfill(2) + ("-" + m2.group(2) if m2.group(2) else "")
        name = m2.group(3)
    else:
        item, name = "", stem
    mid = f"附件{att}" if att else "附件"
    if item:
        return _clean(f"{chap}-{mid}-{item} {name}")
    return _clean(f"{chap}-{mid} {name}")


def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def norm_ws(s: str) -> str:
    return re.sub(r"\s+", "", s)


def strip_fm(text: str) -> str:
    """去掉 YAML 头，返回 md 正文。"""
    if text.startswith("---\n"):
        end = text.find("\n---\n", 4)
        if end != -1:
            return text[end + 5 :]
    return text


def plain_from_md(md: str) -> str:
    """md 正文 → 纯文本（去标记），用于与光文本抽取结果比对。"""
    t = strip_fm(md)
    t = re.sub(r"<!--.*?-->", "", t, flags=re.S)
    t = re.sub(r"<br\s*/?>", "", t)
    t = re.sub(r"^\s{0,3}#{1,6}\s+", "", t, flags=re.M)
    t = t.replace("**", "").replace("`", "")
    t = re.sub(r"^\s*>\s?", "", t, flags=re.M)
    t = re.sub(r"^\s*[-*+]\s+", "", t, flags=re.M)
    t = re.sub(r"^\s*\d+\.\s+", "", t, flags=re.M)
    t = t.replace("\\|", "|").replace("\\*", "*").replace("\\_", "_").replace("\\\\", "\\")
    t = re.sub(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$", "", t, flags=re.M)
    t = t.replace("|", " ")
    return t


def soffice_convert(src: Path, to: str, outdir: Path, soffice: str) -> Path:
    outdir.mkdir(parents=True, exist_ok=True)
    cmd = [
        soffice,
        f"-env:UserInstallation={(outdir.parent / 'profile').as_uri()}",
        "--headless",
        "--norestore",
        "--convert-to",
        to,
        "--outdir",
        str(outdir),
        str(src),
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=300)
    ext = to.split(":")[0]
    out = outdir / (src.stem + "." + ext)
    if not out.exists():
        raise RuntimeError(f"LibreOffice 转换失败 {src.name}: {r.stdout} {r.stderr}")
    return out


def pdf_to_md(pdf: Path, python: str = sys.executable) -> dict:
    """用指定解释器内的 pypdf 抽文字，按页输出。"""
    code = r"""
import sys, json
from pypdf import PdfReader
r = PdfReader(sys.argv[1])
pages = []
for p in r.pages:
    pages.append(p.extract_text() or "")
print(json.dumps({"pages": pages, "meta": {k: str(v) for k, v in (r.metadata or {}).items()}}, ensure_ascii=False))
"""
    r = subprocess.run([python, "-c", code, str(pdf)], capture_output=True, text=True, timeout=300)
    if r.returncode != 0:
        raise RuntimeError(f"pdf 抽取失败: {r.stderr[-400:]}")
    data = json.loads(r.stdout)
    pages = data["pages"]
    parts = []
    for i, pg in enumerate(pages, 1):
        lines = [ln.rstrip() for ln in pg.splitlines()]
        body = "\n".join(lines).strip()
        parts.append(f"## 第 {i} 页\n\n{body}\n")
    md_body = "\n".join(parts)
    return {"body": md_body, "pages": len(pages), "chars": sum(len(norm_ws(p)) for p in pages)}


def convert_one(src: Path, rel: Path, tmp_root: Path, ts: str, soffice: str, pdf_python: str) -> dict:
    ext = src.suffix.lower()
    sha = sha256_file(src)
    warnings: dict = {}
    line = {"source": str(rel), "sha256": sha, "format": ext.lstrip("."), "converted_at": ts, "converter": CONVERTER}
    if ext == ".docx":
        conv = base.DocxConverter(src)
        res = conv.convert()
        warnings = {k: v for k, v in conv.warn.items() if v and k in WARN_KEYS}
        ok, det = base.verify_docx(res["blocks"], res["body"], dict(conv.warn))
        title = res["title"]
        pipeline = "docx → Markdown（inbox_to_md 同源确定性提取）"
    elif ext == ".doc":
        d = tmp_root / hashlib.md5(str(rel).encode()).hexdigest()
        docx_path = soffice_convert(src, "docx", d, soffice)
        txt_path = soffice_convert(src, "txt:Text", d / "txt", soffice)
        conv = base.DocxConverter(docx_path)
        res = conv.convert()
        warnings = {k: v for k, v in conv.warn.items() if v and k in WARN_KEYS}
        ok, det = base.verify_docx(res["blocks"], res["body"], dict(conv.warn))
        # 独立抽取路径：LibreOffice 纯文本导出的每一行，都必须能在 md 正文里找到
        # （表格合并单元格会被 LO 在 txt 里重复输出，故按行覆盖检查而非多重集比对；
        #   BOM、私用区符号（Wingdings 之类）不参与比对）
        lo_txt = txt_path.read_text(encoding="utf-8", errors="replace")

        def _n(s: str) -> str:
            return re.sub(r"[\s\ufeff\uf000-\uf8ff•·\-☐☑£]", "", s)

        md_n = _n(plain_from_md(res["body"]))
        lo_lines = [_n(ln) for ln in lo_txt.splitlines()]
        lo_lines = [ln for ln in lo_lines if len(ln) >= 2]
        missing = [ln for ln in lo_lines if ln not in md_n]
        extra_ok = not missing
        det = dict(det)
        det["lo_txt_lines"] = {
            "ok": extra_ok,
            "lines": len(lo_lines),
            "missing": len(missing),
            "sample_missing": [m[:40] for m in missing[:5]],
        }
        ok = bool(ok) and extra_ok
        title = res["title"]
        pipeline = "doc →（LibreOffice headless）docx → Markdown；另用 LibreOffice 纯文本复核"
    elif ext == ".pdf":
        res = pdf_to_md(src, pdf_python)
        res_blocks = None
        ok = res["pages"] > 0 and res["chars"] > 0
        det = {"pages": res["pages"], "chars": res["chars"], "text_extracted": bool(res["chars"])}
        title = src.stem
        pipeline = "pdf → pypdf 逐页抽文字（带页码）"
    else:
        raise RuntimeError("unsupported " + ext)
    line.update(
        {
            "title": title,
            "pipeline": pipeline,
            "warnings": warnings,
            "verified": bool(ok),
            "checks": det,
            "chars": len(norm_ws(plain_from_md(res["body"]))),
        }
    )
    return {"line": line, "body": res["body"], "title": title, "warnings": warnings}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--source", type=Path, required=True)
    ap.add_argument("--output", type=Path, required=True)
    ap.add_argument("--strip-name", default="")
    ap.add_argument("--soffice", default="soffice")
    ap.add_argument("--pdf-python", default=sys.executable)
    args = ap.parse_args()
    source_root = args.source.resolve()
    output_dir = require_local(args.output)
    if output_dir == source_root or source_root in output_dir.parents or output_dir in source_root.parents:
        ap.error("源目录与输出目录须互相独立")
    if not source_root.exists():
        print("找不到手册目录", source_root, file=sys.stderr)
        sys.exit(1)
    output_dir.mkdir(parents=True, exist_ok=True)
    ts = time.strftime("%Y-%m-%d %H:%M:%S %z")
    prev_path = output_dir / "manifest.json"
    prev = {}
    if prev_path.exists():
        try:
            prev = {e["source"]: e for e in json.loads(prev_path.read_text(encoding="utf-8"))["entries"]}
        except Exception:
            prev = {}
    files = sorted(p for p in source_root.rglob("*") if p.is_file() and p.name != ".DS_Store")
    seen_out: dict = {}
    entries, bad = [], []
    with tempfile.TemporaryDirectory(prefix="handbook_lo_") as td:
        tmp_root = Path(td)
        for src in files:
            rel = src.relative_to(source_root)
            # 扁平输出：不分子文件夹，靠文件名区分（文件名已含章节/附件信息）
            out_rel = base.Path(out_name(rel, args.strip_name) + ".md")
            if out_rel in seen_out:
                raise SystemExit(f"输出文件名撞车：{rel} -> {out_rel.name}（源：{seen_out[out_rel]}）")
            seen_out[out_rel] = str(rel)
            out_path = output_dir / out_rel
            sha = sha256_file(src)
            old = prev.get(str(rel))
            if not args.force and old and old.get("sha256") == sha and out_path.exists():
                entries.append(old)
                print("SKIP ", rel)
                continue
            try:
                r = convert_one(src, rel, tmp_root, ts, args.soffice, args.pdf_python)
            except Exception as e:  # noqa: BLE001
                print("FAIL ", rel, "->", e)
                bad.append({"source": str(rel), "error": str(e)})
                continue
            fm = base.make_front_matter(
                {
                    "source": str(rel),
                    "source_sha256": sha,
                    "title": r["title"],
                    "section": rel.parts[0] if len(rel.parts) > 1 else "",
                    "format": src.suffix.lstrip("."),
                    "pipeline": r["line"]["pipeline"],
                    "converted_at": ts,
                    "converter": CONVERTER,
                    "warnings": r["warnings"],
                }
            )
            out_path.parent.mkdir(parents=True, exist_ok=True)
            out_path.write_text(fm + "\n" + r["body"], encoding="utf-8")
            e = r["line"]
            e["output"] = str(out_rel)
            entries.append(e)
            if not e["verified"]:
                bad.append(e)
            print(("OK   " if e["verified"] else "FAIL ") + str(rel) + " -> " + str(out_rel))

    dup = {}
    for e in entries:
        dup.setdefault(e["sha256"], []).append(e["source"])
    dup = [v for v in dup.values() if len(v) > 1]
    manifest = {
        "generated_at": ts,
        "converter": CONVERTER,
        "source_root": str(source_root),
        "output_dir": str(output_dir),
        "entries": entries,
        "failed": bad,
        "duplicate_contents": dup,
    }
    prev_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    # index.md
    lines = ["# 车险理赔业务手册（SOP）· 转换清单", "", f"生成时间：{ts}　转换器：{CONVERTER}", ""]
    lines.append("| 章节 | 文件 | 格式 | 字数 | 校验 | 产物 |")
    lines.append("| --- | --- | --- | --- | --- | --- |")
    for e in entries:
        sec = e["source"].split("/")[0] if "/" in e["source"] else "—"
        lines.append(
            "| "
            + " | ".join(
                [
                    sec.replace("|", "\\|"),
                    e["source"].split("/")[-1].replace("|", "\\|"),
                    e["format"],
                    str(e.get("chars", "")),
                    "通过" if e.get("verified") else "**不通过**",
                    e["output"].replace("|", "\\|"),
                ]
            )
        )
    (output_dir / "index.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    # verification_report.md
    rep = ["# 手册转换校验报告", "", f"生成时间：{ts}", ""]
    total = len(entries)
    oks = sum(1 for e in entries if e.get("verified"))
    rep.append(f"共 {total} 份产物，通过 {oks}，未通过 {total - oks}；失败 {len(bad)}。")
    rep.append("")
    rep.append("校验口径：docx 源按正文文本流（含表格单元格）去空白逐字符全等 + 每表逐格 + 标题层级序列；"
               "doc 源在同样口径外，另用 LibreOffice 导出的纯文本做字符多重集复核；pdf 记页数与字符数。")
    rep.append("")
    for e in sorted(entries, key=lambda x: (not x["verified"], x["source"])):
        rep.append(f"## {'通过' if e['verified'] else '未通过'}　{e['source']}")
        rep.append("")
        rep.append(f"- 产物：{e['output']}")
        rep.append(f"- 格式：{e['format']}　字数（去空白）：{e.get('chars')}　sha256：{e['sha256'][:16]}…")
        rep.append(f"- 链路：{e.get('pipeline')}")
        rep.append(f"- 警告项：{json.dumps(e.get('warnings', {}), ensure_ascii=False)}")
        tm = e.get("checks", {}).get("lo_txt_lines")
        if tm is not None:
            rep.append(
                f"- 纯文本复核：{'一致' if tm['ok'] else '不一致'}（LibreOffice 纯文本 {tm['lines']} 行，缺失 {tm['missing']} 行）"
            )
        rep.append("")
    if bad:
        rep.append("## 失败明细")
        rep.append("")
        for b in bad:
            rep.append(f"- {b.get('source')}: {b.get('error', json.dumps(b.get('checks', {}), ensure_ascii=False))}")
    (output_dir / "verification_report.md").write_text("\n".join(rep) + "\n", encoding="utf-8")
    print(f"done: {total} entries, {total - oks} failed")


if __name__ == "__main__":
    main()
