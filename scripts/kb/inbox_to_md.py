#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""inbox_to_md.py

把 inbox 下的 docx / md 批量转成统一、AI 可读的 Markdown，输出到 inbox/_processed_md/。
源文件原地保留、不改一字。

- 纯确定性提取：不调用模型改写、不总结、不补全。
- 每份产物带 YAML 头：源文件、源 sha256、标题、转换时间、脚本版本、警告项。
- 转换后逐份校验：
    1) 正文文本流（含表格单元格）与源文档逐字符对账（去空白后全等）；
    2) 每张表逐格对账；标题数量与层级序列对账。
  对不上的写入校验报告，不静默通过。
- 幂等：manifest 里记录的源 sha256 未变且产物存在时跳过（--force 强制重跑）。
- 输出目录与 _tools/ 自身排除在扫描之外；并断言输出目录不在 git 跟踪范围内。

用法：
  python3 scripts/kb/inbox_to_md.py            # 增量转换
  python3 scripts/kb/inbox_to_md.py --force    # 全量重跑
  python3 scripts/kb/inbox_to_md.py --self-test
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import tempfile
import time
import zipfile
from pathlib import Path
import xml.etree.ElementTree as ET

W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W = "{%s}" % W_NS
CONVERTER = "inbox_to_md v1"
FM_START = "---"

SUPPORTED = {".docx", ".md"}
SKIP_DIRS = {"_processed_md", "_processed_handbook", "_tools", "车险理赔业务手册（SOP）"}
SKIP_FILES = {".DS_Store"}


# ----------------------------------------------------------------------------
# 基础工具
# ----------------------------------------------------------------------------
def sha256_file(p: Path) -> str:
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def esc_md(s: str) -> str:
    return s.replace("\\", "\\\\").replace("|", "\\|").replace("*", "\\*")


def unesc_md(s: str) -> str:
    return s.replace("\\|", "|").replace("\\*", "*").replace("\\\\", "\\")


def md_plain_text(s: str) -> str:
    """去掉 Markdown 强调标记并反转义，得到展示文本。"""
    out = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch == "\\" and i + 1 < n:
            out.append(s[i + 1])
            i += 2
            continue
        if ch == "*" and i + 1 < n and s[i + 1] == "*":
            i += 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def norm_ws(s: str) -> str:
    return re.sub(r"\s+", "", s)


LIST_PREFIX_RE = re.compile(r"^\s{0,3}(?:[-*+]|\d+(?:\.\d+)*[.)、]?)\s+")


def strip_list_prefix(s: str) -> str:
    return LIST_PREFIX_RE.sub("", s, count=1)


# ----------------------------------------------------------------------------
# docx 解析
# ----------------------------------------------------------------------------
def load_styles(root):
    out = {}
    if root is None:
        return out
    for s in root.findall(W + "style"):
        sid = s.get(W + "styleId")
        name_el = s.find(W + "name")
        name = name_el.get(W + "val") if name_el is not None else ""
        bo = s.find(W + "basedOn")
        based = bo.get(W + "val") if bo is not None else None
        numpr = None
        ppr = s.find(W + "pPr")
        if ppr is not None:
            np = ppr.find(W + "numPr")
            if np is not None:
                nid = np.find(W + "numId")
                ilvl = np.find(W + "ilvl")
                numpr = (
                    nid.get(W + "val") if nid is not None else None,
                    int(ilvl.get(W + "val")) if ilvl is not None else 0,
                )
        out[sid] = {"name": name, "basedOn": based, "numPr": numpr}
    return out


def style_name(sid, styles):
    seen = set()
    while sid and sid not in seen:
        seen.add(sid)
        st = styles.get(sid)
        if not st:
            return ""
        if st["name"]:
            return st["name"]
        sid = st["basedOn"]
    return ""


def heading_level(name: str):
    n = (name or "").lower()
    m = re.search(r"heading\s*(\d+)", n)
    if m:
        return int(m.group(1))
    if n in ("title",):
        return 1
    return None


def load_numbering(root):
    if root is None:
        return {"nums": {}, "abs": {}}
    nums = {}
    for n in root.findall(W + "num"):
        ab = n.find(W + "abstractNumId")
        if ab is not None:
            nums[n.get(W + "numId")] = ab.get(W + "val")
    absd = {}
    for a in root.findall(W + "abstractNum"):
        aid = a.get(W + "abstractNumId")
        lv = {}
        for l in a.findall(W + "lvl"):
            il = int(l.get(W + "ilvl"))
            fmt = l.find(W + "numFmt")
            txt = l.find(W + "lvlText")
            st = l.find(W + "start")
            lv[il] = {
                "fmt": fmt.get(W + "val") if fmt is not None else "decimal",
                "text": txt.get(W + "val") if txt is not None else "",
                "start": int(st.get(W + "val")) if st is not None else 1,
            }
        absd[aid] = lv
    return {"nums": nums, "abs": absd}


class NumRenderer:
    def __init__(self, numbering):
        self.n = numbering
        self.counters = {}

    def prefix(self, numid, ilvl):
        ab = self.n["nums"].get(numid)
        lv = self.n["abs"].get(ab, {}) if ab is not None else {}
        if ilvl not in lv:
            return ""
        d = lv[ilvl]
        if d["fmt"] == "none":
            return ""
        if d["fmt"] == "bullet":
            return "- "
        c = self.counters.setdefault(numid, {})
        c[ilvl] = c.get(ilvl, d["start"] - 1) + 1
        for k in list(c):
            if k > ilvl:
                c.pop(k)
        tpl = d["text"] or ("%" + str(ilvl + 1) + ".")

        cn = d["fmt"] in ("chineseCounting", "chineseCountingThousand", "ideographDigital", "japaneseCounting", "koreanCounting", "taiwaneseCounting")

        def _cn(n: int) -> str:
            digits = "零一二三四五六七八九"
            if n <= 10:
                return "十" if n == 10 else digits[n]
            if n < 20:
                return "十" + digits[n - 10]
            if n < 100:
                return digits[n // 10] + "十" + (digits[n % 10] if n % 10 else "")
            return str(n)

        def rep(m):
            idx = int(m.group(1)) - 1
            v = c.get(idx, lv.get(idx, {}).get("start", 1))
            return _cn(v) if cn else str(v)

        return re.sub(r"%(\d)", rep, tpl) + " "


def para_numpr(p, styles):
    ppr = p.find(W + "pPr")
    sid = None
    if ppr is not None:
        s = ppr.find(W + "pStyle")
        if s is not None:
            sid = s.get(W + "val")
        np = ppr.find(W + "numPr")
        if np is not None:
            nid = np.find(W + "numId")
            ilvl = np.find(W + "ilvl")
            n = nid.get(W + "val") if nid is not None else None
            l = int(ilvl.get(W + "val")) if ilvl is not None else 0
            if n:
                return (n, l)
    seen = set()
    while sid and sid not in seen:
        seen.add(sid)
        st = styles.get(sid)
        if not st:
            break
        if st["numPr"] and st["numPr"][0]:
            return st["numPr"]
        sid = st["basedOn"]
    return None


def collect_runs(el, bold, out, warn):
    tag = el.tag
    if tag == W + "r":
        rpr = el.find(W + "rPr")
        b = bold
        if rpr is not None:
            bel = rpr.find(W + "b")
            if bel is not None:
                b = bel.get(W + "val") not in ("0", "false", "none")
        for ch in el:
            t = ch.tag
            if t == W + "t":
                if ch.text:
                    out.append((ch.text, b))
            elif t == W + "tab":
                out.append((" ", b))
            elif t == W + "br":
                out.append(("\n", b))
            elif t == W + "noBreakHyphen":
                out.append(("-", b))
            elif t == W + "sym":
                ch_hex = (ch.get(W + "char") or "").lower()
                font = (ch.get(W + "font") or "")
                if ch_hex in ("00a3", "f0a3") and font.lower().startswith("wingdings"):
                    out.append(("☐", b))
                elif ch_hex in ("00fe", "f0fe") and font.lower().startswith("wingdings"):
                    out.append(("☑", b))
                else:
                    out.append(("［符号:%s/%s］" % (font, ch_hex), b))
                warn["symbols"] = warn.get("symbols", 0) + 1
            elif t in (W + "drawing", W + "pict"):
                warn["images"] += 1
        return
    if tag in (W + "pPr", W + "rPr", W + "instrText", W + "fldChar", W + "sectPr"):
        return
    if tag == W + "del":
        warn["deleted"] += 1
        return
    for ch in el:
        collect_runs(ch, bold, out, warn)


def field_info(p):
    instr = []
    begins = ends = 0
    for fc in p.iter(W + "fldChar"):
        typ = fc.get(W + "fldCharType")
        if typ == "begin":
            begins += 1
        elif typ == "end":
            ends += 1
    for it in p.iter(W + "instrText"):
        if it.text:
            instr.append(it.text)
    return begins, ends, " ".join(instr)


def iter_block_elems(body):
    for el in list(body):
        if el.tag == W + "p" or el.tag == W + "tbl":
            yield el
        elif el.tag in (W + "sdt",):
            sc = el.find(W + "sdtContent")
            if sc is not None:
                yield from iter_block_elems(sc)
        elif el.tag == W + "sdtContent":
            yield from iter_block_elems(el)


def md_inline(segs):
    merged = []
    for t, b in segs:
        if not t:
            continue
        if merged and merged[-1][1] == b:
            merged[-1][0] += t
        else:
            merged.append([t, b])
    out = []
    for t, b in merged:
        if b and t.strip():
            stripped = t.strip()
            lead = t[: len(t) - len(t.lstrip())]
            trail = t[len(t.rstrip()) :]
            out.append(lead + "**" + esc_md(stripped) + "**" + trail)
        else:
            out.append(esc_md(t))
    return "".join(out).replace("\n", "<br>")


MC = "{http://schemas.openxmlformats.org/markup-compatibility/2006}"


def textbox_texts(p, warn):
    """段落里内嵌文本框（Word 画的流程图节点）的文字，按出现顺序。
    跳过 mc:Fallback 分支（与 Choice 同内容，否则每条会写两遍）。"""
    out = []
    skip = set()
    for fb in p.iter(MC + "Fallback"):
        for d in fb.iter():
            skip.add(id(d))
    for tb in p.iter(W + "txbxContent"):
        if id(tb) in skip:
            continue
        for q in tb.findall(W + "p"):
            segs = []
            collect_runs(q, False, segs, warn)
            t = "".join(x for x, _ in segs).strip()
            if not t or (out and out[-1] == t):
                continue
            out.append(t)
    if out:
        warn["textboxes"] = warn.get("textboxes", 0) + 1
    return out


class DocxConverter:
    def __init__(self, path: Path):
        self.path = path
        with zipfile.ZipFile(path) as z:
            names = set(z.namelist())
            self.doc = ET.fromstring(z.read("word/document.xml"))
            self.styles = load_styles(
                ET.fromstring(z.read("word/styles.xml")) if "word/styles.xml" in names else None
            )
            self.numbering = load_numbering(
                ET.fromstring(z.read("word/numbering.xml")) if "word/numbering.xml" in names else None
            )
        self.warn = {
            "images": 0,
            "deleted": 0,
            "tables": 0,
            "merged_cells": 0,
            "expanded_cells": 0,
            "footnotes": 0,
            "headings_shifted": 0,
            "bold_only_paragraphs": 0,
            "symbols": 0,
            "textboxes": 0,
        }

    def style_of(self, p):
        ppr = p.find(W + "pPr")
        if ppr is not None:
            s = ppr.find(W + "pStyle")
            if s is not None:
                return s.get(W + "val")
        return None

    def convert(self):
        body = self.doc.find(W + "body")
        numr = NumRenderer(self.numbering)
        blocks = []
        toc_depth = 0
        pending_tb = []

        def flush_tb():
            nonlocal pending_tb
            if pending_tb:
                blocks.extend(pending_tb)
                pending_tb = []

        for el in iter_block_elems(body):
            if el.tag == W + "tbl":
                flush_tb()
                blocks.append(self.table_block(el, numr))
                continue
            flush_tb()
            p = el
            if p.tag == W + "p":
                tbs = textbox_texts(p, self.warn)
                pending_tb = [{"type": "para", "plain": t, "line": esc_md(t)} for t in tbs]
            begins, ends, instr = field_info(p)
            inside = toc_depth > 0
            starts_toc = ("TOC" in instr.upper()) and begins > 0
            if inside or starts_toc:
                toc_depth = max(0, toc_depth + begins - ends)
                continue
            sid = self.style_of(p)
            nm = style_name(sid, self.styles)
            low = nm.lower()
            if low.startswith("toc") or low.startswith("目录"):
                continue
            segs = []
            collect_runs(p, False, segs, self.warn)
            plain = "".join(t for t, _ in segs).strip()
            if not plain:
                continue
            if re.sub(r"\s+", "", plain) == "目录":
                continue
            lvl = heading_level(nm)
            if lvl:
                hp = para_numpr(p, self.styles)
                htext = plain
                if hp:
                    hpre = numr.prefix(*hp)
                    hp_s = hpre.strip()
                    if hp_s and not plain.startswith(hp_s):
                        sep = "" if hp_s[-1] in "、．.）):：　" else " "
                        htext = hp_s + sep + plain
                blocks.append({"type": "heading", "level": lvl, "text": htext})
                continue
            inline = md_inline(segs).strip()
            prefix = ""
            np = para_numpr(p, self.styles)
            if np:
                prefix = numr.prefix(*np)
            if prefix and not plain.startswith(prefix.strip()):
                line = prefix + inline
                plain_out = prefix + plain
            else:
                line = inline
                plain_out = plain
            if "quote" in low.split("_") or low in ("quote", "blockquote"):
                blocks.append({"type": "quote", "plain": plain_out, "line": line})
            else:
                blocks.append({"type": "para", "plain": plain_out, "line": line})
                vis = [b for t, b in segs if t.strip()]
                if vis and all(vis) and len(plain) <= 40:
                    self.warn["bold_only_paragraphs"] += 1

        flush_tb()

        # 标题层级归一：文档里最小级别视为 H1
        levels = [b["level"] for b in blocks if b["type"] == "heading"]
        if levels:
            mn = min(levels)
            if mn > 1:
                self.warn["headings_shifted"] = mn - 1
                for b in blocks:
                    if b["type"] == "heading":
                        b["level"] = b["level"] - mn + 1

        md_parts = []
        for b in blocks:
            if b["type"] == "heading":
                md_parts.append("#" * min(b["level"], 6) + " " + b["text"])
            elif b["type"] == "quote":
                md_parts.append("> " + b["line"])
            elif b["type"] == "para":
                md_parts.append(b["line"])
            elif b["type"] == "table":
                md_parts.append(b["md"])
        # 标题：优先封面区（第一个标题前）的 1–2 行正文，其次第一个标题
        title = ""
        lead = []
        for b in blocks:
            if b["type"] == "heading":
                break
            if b["type"] == "para" and b["plain"].strip():
                lead.append(b["plain"].strip())
                if len(lead) == 2:
                    break
        if lead:
            title = re.sub(r"\s+", " ", " · ".join(lead)).strip()[:120]
        if not title:
            for b in blocks:
                if b["type"] == "heading":
                    title = b["text"]
                    break
        if not title:
            for b in blocks:
                if b["type"] == "para":
                    title = b["plain"]
                    break
        return {"blocks": blocks, "body": "\n\n".join(md_parts) + "\n", "title": title}

    def table_block(self, tbl, numr):
        self.warn["tables"] += 1
        rows = []
        max_cols = 0
        for tr in tbl.findall(W + "tr"):
            cells = []
            for tc in tr.findall(W + "tc"):
                tcpr = tc.find(W + "tcPr")
                if tcpr is not None:
                    if tcpr.find(W + "gridSpan") is not None:
                        self.warn["merged_cells"] += 1
                    if tcpr.find(W + "vMerge") is not None:
                        self.warn["merged_cells"] += 1
                texts = []
                for p in tc.findall(W + "p"):
                    segs = []
                    collect_runs(p, False, segs, self.warn)
                    t = "".join(x for x, _ in segs).strip()
                    if t:
                        cp = para_numpr(p, self.styles)
                        if cp:
                            cpre = numr.prefix(*cp).strip()
                            if cpre and not t.startswith(cpre):
                                t = cpre + t
                        texts.append(t)
                cell = "<br>".join(texts)
                cells.append(cell)
            rows.append(cells)
            max_cols = max(max_cols, len(cells))
        # 单格提示框 → 引用块
        if len(rows) == 1 and len(rows[0]) == 1:
            cell = rows[0][0]
            if cell.strip():
                lines = cell.split("<br>")
                md = "\n".join("> " + l for l in lines)
            else:
                md = ""
            return {"type": "table", "rows": rows, "md": md, "single": True}
        # 补齐列数
        for r in rows:
            while len(r) < max_cols:
                r.append("")

        def cell_md(c):
            return esc_md(c).replace("\n", "<br>")

        out = []
        if rows:
            out.append("| " + " | ".join(cell_md(c) for c in rows[0]) + " |")
            out.append("| " + " | ".join("---" for _ in range(max_cols)) + " |")
            for r in rows[1:]:
                out.append("| " + " | ".join(cell_md(c) for c in r) + " |")
        return {"type": "table", "rows": rows, "md": "\n".join(out)}


# ----------------------------------------------------------------------------
# Markdown 解析（用于校验）
# ----------------------------------------------------------------------------
def split_md_row(line: str):
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith("\\|"):
        s = s[:-1]
    cells = []
    cur = []
    i = 0
    while i < len(s):
        ch = s[i]
        if ch == "\\" and i + 1 < len(s):
            cur.append(s[i : i + 2])
            i += 2
            continue
        if ch == "|":
            cells.append("".join(cur))
            cur = []
        else:
            cur.append(ch)
        i += 1
    cells.append("".join(cur))
    return [md_plain_text(c).strip() for c in cells]


def strip_front_matter(text: str):
    lines = text.splitlines()
    if lines and lines[0].strip() == FM_START:
        j = 1
        while j < len(lines) and lines[j].strip() != FM_START:
            j += 1
        if j < len(lines):
            return "\n".join(lines[j + 1 :])
    return text


def parse_md(body: str):
    """把渲染出来的 md 正文解析成 stream / tables / headings。"""
    stream = []
    tables = []
    headings = []
    cur_table = None
    for raw in body.splitlines():
        s = raw.rstrip()
        if not s.strip():
            cur_table = None
            continue
        st = s.strip()
        if st.startswith("|") and st.endswith("|"):
            cells = split_md_row(st)
            if all(re.fullmatch(r":?-{2,}:?", c.strip()) for c in cells if c.strip()) and any(
                c.strip() for c in cells
            ):
                continue
            if cur_table is None:
                cur_table = {"rows": []}
                tables.append(cur_table)
            cur_table["rows"].append(cells)
            stream.extend(cells)
            continue
        cur_table = None
        if st.startswith("#"):
            m = re.match(r"^(#{1,6})\s+(.*)$", st)
            if m:
                lvl = len(m.group(1))
                txt = md_plain_text(m.group(2).strip())
                headings.append((lvl, txt))
                stream.append(txt)
                continue
        if st.startswith("> "):
            stream.append(md_plain_text(st[2:].strip()))
            continue
        t = strip_list_prefix(st)
        stream.append(md_plain_text(t.strip()))
    return {"stream": stream, "tables": tables, "headings": headings}


# ----------------------------------------------------------------------------
# 校验
# ----------------------------------------------------------------------------
def first_diff(a: str, b: str):
    n = min(len(a), len(b))
    for i in range(n):
        if a[i] != b[i]:
            return i
    if len(a) != len(b):
        return n
    return -1


def verify_docx(blocks, md_body, warnings):
    """返回 (ok, details)。"""
    parsed = parse_md(md_body)

    # --- 正文文本流 ---
    src_stream = []
    for b in blocks:
        if b["type"] == "heading":
            src_stream.append(b["text"])
        elif b["type"] == "para":
            src_stream.append(b["plain"])
        elif b["type"] == "quote":
            src_stream.append(b["plain"])
        elif b["type"] == "table":
            for row in b["rows"]:
                src_stream.extend(c.replace("<br>", "\n") for c in row)

    def cmp_norm(seq):
        return norm_ws("".join(strip_list_prefix(strip_list_prefix(x)) for x in seq))

    src_all = cmp_norm(src_stream)
    md_all = cmp_norm([c.replace("<br>", "\n") for c in parsed["stream"]])
    stream_ok = src_all == md_all

    # --- 表格逐格 ---
    src_tables = []
    for b in blocks:
        if b["type"] == "table" and not b.get("single"):
            src_tables.append([row for row in b["rows"]])
    tables_ok = True
    table_notes = []
    if len(src_tables) != len(parsed["tables"]):
        tables_ok = False
        table_notes.append(f"表数不一致: 源 {len(src_tables)} / md {len(parsed['tables'])}")
    else:
        for ti, (sr, mr) in enumerate(zip(src_tables, parsed["tables"])):
            s_rows = [[norm_ws(c.replace("<br>", "\n")) for c in row] for row in sr]
            m_rows = [[norm_ws(c.replace("<br>", "\n")) for c in row] for row in mr["rows"]]
            if s_rows != m_rows:
                tables_ok = False
                table_notes.append(f"第 {ti+1} 张表不一致")
    # --- 标题序列 ---
    src_head = [(b["level"], norm_ws(b["text"])) for b in blocks if b["type"] == "heading"]
    md_head = [(l, norm_ws(t)) for l, t in parsed["headings"]]
    headings_ok = src_head == md_head

    ok = stream_ok and tables_ok and headings_ok
    details = {
        "stream_ok": stream_ok,
        "tables_ok": tables_ok,
        "headings_ok": headings_ok,
        "source_chars": len(src_all),
        "md_chars": len(md_all),
        "headings": len(src_head),
        "tables": len(src_tables),
        "table_notes": table_notes,
        "warnings": warnings,
    }
    if not stream_ok:
        i = first_diff(src_all, md_all)
        details["first_diff_at"] = i
        details["source_ctx"] = src_all[max(0, i - 30) : i + 30]
        details["md_ctx"] = md_all[max(0, i - 30) : i + 30]
    return ok, details


def verify_md(src_body, md_text):
    out_body = strip_front_matter(md_text)
    ok = out_body.strip() == src_body.strip()
    return ok, {
        "verbatim": ok,
        "chars": len(src_body),
        "headings": len(re.findall(r"^#{1,6}\s", src_body, flags=re.M)),
    }


# ----------------------------------------------------------------------------
# manifest / 元信息
# ----------------------------------------------------------------------------
SCOPE_PATTERNS = [
    (r"非车险", "非车险 S1–S7"),
    (r"人伤H1|人伤 H1|人伤理赔", "人伤 H1–H7"),
    (r"S5-S6|S5S6", "S5–S6 核损理算"),
    (r"S3现场查勘|S3 现场查勘|S3现场", "S3 现场查勘"),
    (r"S6", "S6 理算结案快赔"),
    (r"S1-S3|S1–S3", "个人车险 S1–S3"),
    (r"个人车险", "个人车险 S1–S7"),
    (r"含反欺诈诉讼|车险理赔全流程", "车险全流程（含反欺诈/人伤专项）"),
]


def guess_meta(name: str):
    submitter = None
    m = re.match(r"理赔需求调研_([^_]+)_", name)
    if m:
        cand = m.group(1)
        if 2 <= len(cand) <= 4 and not re.search(r"车险|人伤|S\d|H\d", cand):
            submitter = cand
    scope = None
    for pat, label in SCOPE_PATTERNS:
        if re.search(pat, name):
            scope = label
            break
    return submitter, scope


def yaml_str(v: str) -> str:
    return json.dumps(v, ensure_ascii=False)


def make_front_matter(meta: dict) -> str:
    order = [
        "source",
        "source_sha256",
        "title",
        "submitter",
        "scope",
        "format",
        "converted_at",
        "converter",
        "warnings",
    ]
    lines = [FM_START]
    for k in order:
        if k not in meta:
            continue
        v = meta[k]
        if isinstance(v, (dict, list)):
            lines.append(f"{k}: {json.dumps(v, ensure_ascii=False)}")
        elif v is None:
            lines.append(f"{k}: null")
        else:
            lines.append(f"{k}: {yaml_str(str(v))}")
    lines.append(FM_START)
    return "\n".join(lines) + "\n"


def scan_sources(inbox: Path):
    out = []
    for p in sorted(inbox.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(inbox)
        if any(part.startswith("_") or part in SKIP_DIRS for part in rel.parts[:-1]):
            continue
        if p.name in SKIP_FILES:
            continue
        out.append(p)
    return out



# 主流程
# ----------------------------------------------------------------------------
def run(inbox: Path, force=False):
    outdir = inbox / "_processed_md"
    from local_paths import require_local
    require_local(outdir)
    outdir.mkdir(parents=True, exist_ok=True)
    manifest_path = outdir / "manifest.json"
    prev = {}
    if manifest_path.exists():
        try:
            prev = {e["source"]: e for e in json.loads(manifest_path.read_text(encoding="utf-8")).get("entries", [])}
        except Exception:
            prev = {}

    sources = scan_sources(inbox)
    # 先规划输出路径，处理同名碰撞
    plan = []
    used = {}
    for p in sources:
        rel = p.relative_to(inbox)
        ext = p.suffix.lower()
        if ext in SUPPORTED:
            stem = rel.stem
            key = (str(rel.parent), stem)
            used.setdefault(key, []).append(ext)
    for p in sources:
        rel = p.relative_to(inbox)
        ext = p.suffix.lower()
        if ext not in SUPPORTED:
            plan.append({"source": p, "rel": rel, "action": "skip", "ext": ext})
            continue
        key = (str(rel.parent), rel.stem)
        stem = rel.stem
        if len(used.get(key, [])) > 1:
            stem = stem + ("" if ext == ".md" else "__from_docx")
            if ext == ".md":
                stem = stem + "__from_md"
        out_rel = Path(rel.parent) / (stem + ".md")
        plan.append({"source": p, "rel": rel, "out_rel": out_rel, "action": "convert", "ext": ext})

    entries = []
    skipped = []
    ts = time.strftime("%Y-%m-%d %H:%M:%S %z")
    for item in plan:
        src = item["source"]
        rel = str(item["rel"])
        if item["action"] == "skip":
            reason = "暂不支持的格式" if item["ext"] != ".html" else "HTML 统计页，正文由脚本渲染，无静态正文（仅为报告页）"
            skipped.append({"source": rel, "reason": reason})
            continue
        sha = sha256_file(src)
        old = prev.get(rel)
        out_path = outdir / item["out_rel"]
        if (
            not force
            and old
            and old.get("sha256") == sha
            and out_path.exists()
            and old.get("converter") == CONVERTER
        ):
            entries.append(old)
            continue
        submitter, scope = guess_meta(src.stem)
        if item["ext"] == ".docx":
            conv = DocxConverter(src)
            res = conv.convert()
            title = res["title"]
            warnings = {
                k: v
                for k, v in conv.warn.items()
                if v and k in ("images", "deleted", "merged_cells", "expanded_cells", "footnotes", "bold_only_paragraphs", "symbols")
            }
            if not scope:
                _, scope = guess_meta(title)
            meta = {
                "source": rel,
                "source_sha256": sha,
                "title": title,
                "submitter": submitter,
                "scope": scope,
                "format": "docx",
                "converted_at": ts,
                "converter": CONVERTER,
                "warnings": warnings,
            }
            fm = make_front_matter(meta)
            md_text = fm + "\n" + res["body"]
            ok, det = verify_docx(res["blocks"], res["body"], warnings)
            entry_extra = {"checks": det, "chars": len(norm_ws("".join(
                [b["text"] if b["type"] == "heading" else (b["plain"] if b["type"] in ("para", "quote") else " ".join(c for r in b["rows"] for c in r)) for b in res["blocks"]]
            )))}
        else:
            src_text = src.read_text(encoding="utf-8")
            title = ""
            for line in src_text.splitlines():
                if line.startswith("#"):
                    title = line.lstrip("#").strip().replace("\\_", "_").replace("\\*", "*")
                    break
            if not title:
                title = src.stem
            if not scope:
                _, scope = guess_meta(title)
            meta = {
                "source": rel,
                "source_sha256": sha,
                "title": title,
                "submitter": submitter,
                "scope": scope,
                "format": "md",
                "converted_at": ts,
                "converter": CONVERTER,
                "warnings": {},
            }
            fm = make_front_matter(meta)
            md_text = fm + "\n" + src_text
            ok, det = verify_md(src_text, md_text)
            entry_extra = {"checks": det, "chars": len(norm_ws(src_text))}

        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_text(md_text, encoding="utf-8")
        entry = {
            "source": rel,
            "output": str(out_path.relative_to(outdir)),
            "sha256": sha,
            "format": item["ext"].lstrip("."),
            "title": title,
            "submitter": submitter,
            "scope": scope,
            "converter": CONVERTER,
            "converted_at": ts,
            "bytes": src.stat().st_size,
            "chars": entry_extra["chars"],
            "verified": bool(ok),
            "checks": det,
        }
        entries.append(entry)
        print(("OK   " if ok else "FAIL ") + rel + " -> " + entry["output"])

    # 重复内容分组
    groups = {}
    for e in entries:
        groups.setdefault(e["sha256"], []).append(e["source"])
    duplicates = [v for v in groups.values() if len(v) > 1]

    manifest = {
        "generated_at": ts,
        "converter": CONVERTER,
        "inbox": str(inbox),
        "output_dir": "_processed_md",
        "entries": entries,
        "skipped": skipped,
        "duplicate_contents": duplicates,
        "excluded_dirs": sorted(d for d in SKIP_DIRS if d in {p.name for p in inbox.iterdir() if p.is_dir()}),
    }
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")

    # index.md
    lines = ["# inbox 转换清单", "", f"生成时间：{ts}　转换器：{CONVERTER}", ""]
    lines.append("| 提交人 | 范围 | 标题 | 格式 | 字数 | 校验 | 产物 |")
    lines.append("| --- | --- | --- | --- | --- | --- | --- |")
    for e in entries:
        lines.append(
            "| "
            + " | ".join(
                [
                    e.get("submitter") or "—",
                    e.get("scope") or "—",
                    (e.get("title") or "").replace("|", "\\|")[:40],
                    e["format"],
                    str(e.get("chars", "")),
                    "通过" if e.get("verified") else "**不通过**",
                    e["output"].replace("|", "\\|"),
                ]
            )
            + " |"
        )
    if skipped:
        lines += ["", "## 未转换", ""]
        for s in skipped:
            lines.append(f"- {s['source']}：{s['reason']}")
    if duplicates:
        lines += ["", "## 内容完全相同的文件（sha256 一致）", ""]
        for d in duplicates:
            lines.append("- " + " ｜ ".join(d))
    (outdir / "index.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    # 校验报告
    bad = [e for e in entries if not e.get("verified")]
    rep = ["# 转换校验报告", "", f"生成时间：{ts}", ""]
    rep.append(f"共 {len(entries)} 份产物，通过 {len(entries) - len(bad)}，未通过 {len(bad)}。未转换 {len(skipped)} 份。")
    rep.append("")
    rep.append("校验口径：源文档正文文本流（含表格单元格）与产物 md 去空白后逐字符全等；每张表逐格对账；标题层级序列对账。")
    rep.append("")
    for e in entries:
        c = e.get("checks", {})
        rep.append(f"## {'通过' if e.get('verified') else '未通过'}　{e['output']}")
        rep.append("")
        rep.append(f"- 源文件：{e['source']}")
        rep.append(f"- 字数（去空白）：{e.get('chars')}　sha256：{e['sha256'][:16]}…")
        if e["format"] == "docx":
            rep.append(
                f"- 文本流：{'一致' if c.get('stream_ok') else '不一致'}　表格：{'一致' if c.get('tables_ok') else '不一致'}"
                f"　标题：{'一致' if c.get('headings_ok') else '不一致'}"
            )
            if c.get("table_notes"):
                rep.append(f"- 表格问题：{'; '.join(c['table_notes'])}")
            if c.get("warnings"):
                rep.append(f"- 警告项：{json.dumps(c['warnings'], ensure_ascii=False)}")
            if not c.get("stream_ok"):
                rep.append(f"- 首个差异位置 {c.get('first_diff_at')}：源「{c.get('source_ctx')}」/ md「{c.get('md_ctx')}」")
        else:
            rep.append(f"- md 源文逐字一致：{'是' if c.get('verbatim') else '否'}　标题数：{c.get('headings')}")
        rep.append("")
    (outdir / "verification_report.md").write_text("\n".join(rep) + "\n", encoding="utf-8")
    print(f"done: {len(entries)} entries, {len(bad)} failed, {len(skipped)} skipped")
    return entries, bad, skipped


# ----------------------------------------------------------------------------
# 自检：用一个合成 docx 跑完整链路
# ----------------------------------------------------------------------------
def self_test():
    doc_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:pStyle w:val="toc1"/></w:pPr><w:r><w:t>1. 合成章节1</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>合成章节</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="ListNumber"/></w:pPr><w:r><w:t>第一条</w:t></w:r></w:p>
<w:p><w:pPr><w:pStyle w:val="ListNumber"/></w:pPr><w:r><w:t>第二条</w:t></w:r></w:p>
<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>加粗</w:t></w:r><w:r><w:t>与 A&amp;B 说明</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>列一</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>列二</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>甲乙</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>丙丁</w:t></w:r></w:p><w:p><w:r><w:t>换行</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>"""
    styles_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style>
<w:style w:type="paragraph" w:styleId="ListNumber"><w:name w:val="List Number"/><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="5"/></w:numPr></w:pPr></w:style>
<w:style w:type="paragraph" w:styleId="toc1"><w:name w:val="toc 1"/></w:style>
</w:styles>"""
    numbering_xml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum>
<w:num w:numId="5"><w:abstractNumId w:val="0"/></w:num></w:numbering>"""
    ct = """<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/></Types>"""
    rels = """<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>"""
    with tempfile.TemporaryDirectory() as td:
        td = Path(td)
        src = td / "sample.docx"
        with zipfile.ZipFile(src, "w") as z:
            z.writestr("[Content_Types].xml", ct)
            z.writestr("_rels/.rels", rels)
            z.writestr("word/document.xml", doc_xml)
            z.writestr("word/styles.xml", styles_xml)
            z.writestr("word/numbering.xml", numbering_xml)
        inbox = td / "inbox"
        inbox.mkdir()
        (inbox / "sample.docx").write_bytes(src.read_bytes())
        entries, bad, skipped = run(inbox, force=True)
        assert len(entries) == 1, entries
        e = entries[0]
        assert e["verified"], e["checks"]
        text = (inbox / "_processed_md" / "sample.md").read_text(encoding="utf-8")
        assert "合成章节" in text and "1. 第一条" in text and "**加粗**" in text and "A&B" in text
        assert "1. 合成章节" not in text.split("---", 2)[2], text  # 目录项被剔除
        # 故意破坏校验：确认能失败
        parsed = parse_md(text)
        blocks = DocxConverter(src).convert()["blocks"]
        ok_bad, det = verify_docx(blocks, text.replace("甲乙", "甲丙"), {})
        assert not ok_bad and not det["stream_ok"], det
        print("self-test passed")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    ap.add_argument("--inbox", type=Path)
    args = ap.parse_args()
    if args.self_test:
        self_test()
        return
    if args.inbox is None:
        ap.error("须指定 --inbox")
    inbox = args.inbox.resolve()
    _, bad, _ = run(inbox, force=args.force)
    if bad:
        print("存在未通过校验的产物：" + ", ".join(e["source"] for e in bad), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
