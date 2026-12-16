#!/usr/bin/env python3
"""把逐图识图说明（captions/batch_*.md）按原文位置并回 _processed_handbook/*.md。

- 只增不改：源文每一行原样保留，插入块一律以 "> **【配图 N】**" 开头（引用块，一眼可辨是识图补充）。
- 定位：先按图片在源文档里紧跟的原文（preceding_text）找锚点，找不到退到最近标题的节尾。
- 可重复运行：已有配图块先剥掉再插，结果稳定。

用法：python3 handbook_captions_merge.py [--check]
"""
from __future__ import annotations
import argparse
import glob
import json
import os
import re
from pathlib import Path

from local_paths import require_local

def parse_captions(caption_dir):
    caps = {}
    for path in sorted(glob.glob(os.path.join(caption_dir, "batch_*.md"))):
        lines = open(path, encoding="utf-8").read().splitlines()
        cur = None
        for ln in lines:
            m = re.match(r"^## (\d+)\.\s+(.+?)\s*$", ln)
            if m:
                cur = {"file": m.group(2), "图示": "", "位置": ""}
                caps[cur["file"]] = cur
                continue
            if cur is None:
                continue
            m = re.match(r"^- (来源|位置|上文|图示)：\s*(.*)$", ln)
            if m:
                k, v = m.group(1), m.group(2).strip()
                if k == "图示":
                    cur["图示"] = v
                elif k == "位置":
                    cur["位置"] = v
            elif cur["图示"] and ln.strip():
                cur["图示"] = (cur["图示"] + " " + ln.strip()).strip()
    return caps


def strip_old(text):
    text = re.sub(r"\n*<!-- 配图说明·起 -->.*?<!-- 配图说明·止 -->\n?", "\n", text, flags=re.S)
    return text


def heading_span(text, heading):
    """找到与 heading 文本匹配的标题行，返回该节结尾（下一同级或更高级标题前）的偏移。"""
    if not heading:
        return None
    want = re.sub(r"[#\s]", "", heading)
    if not want:
        return None
    lines = text.splitlines(keepends=True)
    offs, pos = [], 0
    for ln in lines:
        offs.append(pos)
        pos += len(ln)
    for i, ln in enumerate(lines):
        m = re.match(r"^(#{1,6})\s+(.*)$", ln.rstrip("\n"))
        if not m:
            continue
        t = re.sub(r"\s", "", m.group(2))
        if t == want or t.endswith(want) or want.endswith(t) and len(t) > 3:
            lvl = len(m.group(1))
            end = len(text)
            for j in range(i + 1, len(lines)):
                m2 = re.match(r"^(#{1,6})\s+", lines[j])
                if m2 and len(m2.group(1)) <= lvl:
                    end = offs[j]
                    break
            return end
    return None


def find_anchor(text, cursor, prev):
    """在 cursor 之后找 prev 文本，返回插入偏移（段落结尾）。"""
    prev = re.sub(r"\s+", "", prev or "")
    if not prev:
        return None
    # 在去掉空白的文本上找 -> 映射回原文偏移
    skip = set("*\\`\u200b\ufeff")
    compact, idx_map = [], []
    for i, ch in enumerate(text):
        if ch.isspace() or ch in skip:
            continue
        compact.append(ch)
        idx_map.append(i)
    compact = "".join(compact)
    cpos = 0
    # cursor 对应 compact 位置
    import bisect

    cpos = bisect.bisect_left(idx_map, cursor)
    cands = [prev]
    half = len(prev) // 2
    if len(prev) % 2 == 0 and prev[:half] == prev[half:]:
        cands.append(prev[:half])  # 源文档里重复出现的文本框，抽出来会写两遍
    cands += [prev[:40], prev[-30:], prev[:20]]
    for needle in cands:
        if len(needle) < 4:
            continue
        k = compact.find(needle, cpos)
        if k >= 0:
            end = idx_map[k + len(needle) - 1] + 1
            nl = text.find("\n", end)
            return (nl + 1) if nl >= 0 else len(text), end
    return None


def split_front(text):
    if text.startswith("---\n"):
        end = text.find("\n---\n", 4)
        if end > 0:
            return text[: end + 5], text[end + 5 :]
    return "", text


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--handbook", type=Path, required=True)
    parser.add_argument("--images", type=Path, required=True)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--anchors", type=Path)
    args = parser.parse_args()
    check = args.check
    handbook = args.handbook.resolve() if check else require_local(args.handbook)
    caps = parse_captions(args.images / "captions")
    anchors = json.loads(args.anchors.read_text(encoding="utf-8")) if args.anchors else {}
    man = json.load(open(os.path.join(handbook, "manifest.json"), encoding="utf-8"))
    src2out = {e["source"]: e["output"] for e in man["entries"]}
    imgs = json.load(open(os.path.join(args.images, "images_manifest.json"), encoding="utf-8"))
    by_out = {}
    for im in imgs:
        out = src2out.get(im["source"])
        if not out:
            print("NO_OUT", im["source"], im["file"])
            continue
        by_out.setdefault(out, []).append(im)

    stats = {"files": 0, "figs": 0, "by_prev": 0, "by_prev_back": 0, "by_heading": 0, "by_override": 0, "by_tail": 0, "nocap": 0}
    would_change = 0
    for out, items in sorted(by_out.items()):
        path = os.path.join(handbook, out)
        original = Path(path).read_text(encoding="utf-8")
        raw = strip_old(original)
        front, body = split_front(raw)
        # frontmatter 注记
        if front:
            front = front.replace("}annotations:", "}\nannotations:")
            if "annotations:" not in front:
                body_fm = front[: -5]
                if not body_fm.endswith("\n"):
                    body_fm += "\n"
                front = body_fm + 'annotations: "配图说明（> **【配图 N】** 块）为视觉模型逐图识图补充，非原文；原文一字未动"\n---\n'
        items = sorted(items, key=lambda x: x["index"])
        inserts = []
        for im in items:
            c = caps.get(im["file"])
            if not c or not c["图示"]:
                stats["nocap"] += 1
                continue
            inserts.append((im, c))
        if not inserts:
            continue
        body_work = body
        placed = []
        # 逐个找锚点（在原始 body 上找，插入偏移记录后统一落笔，避免偏移互相影响）
        cursor = 0
        marks = []
        for im, c in inserts:
            if im["file"] in anchors:
                phrase = anchors[im["file"]]
                if not phrase or body.count(phrase) != 1:
                    raise ValueError(f"图注锚点须唯一：{im['file']}")
                end = body.index(phrase) + len(phrase)
                next_line = body.find("\n", end)
                marks.append((len(body) if next_line < 0 else next_line + 1, im, c, "override"))
                stats["by_override"] += 1
                continue
            r = find_anchor(body, cursor, im.get("preceding_text", ""))
            how = "prev"
            if not r:
                r = find_anchor(body, 0, im.get("preceding_text", ""))
                how = "prev_back"
            if r:
                at, found_end = r
                if how == "prev":
                    cursor = found_end
                # prev_back 说明前一张把游标顶过头了
            else:
                he = heading_span(body, c.get("位置") or im.get("heading", ""))
                if he is not None:
                    at, how = he, "heading"
                    cursor = max(cursor, at)
                else:
                    at, how = len(body), "tail"
            marks.append((at, im, c, how))
            stats["by_" + how] += 1
        marks.sort(key=lambda x: x[0])
        # 同位置多张：按 index 顺序拼接
        grouped = []
        for at, im, c, how in marks:
            if grouped and grouped[-1][0] == at:
                grouped[-1][1].append((im, c, how))
            else:
                grouped.append((at, [(im, c, how)]))
        chunks = []
        for at, group in reversed(grouped):
            blocks = []
            for im, c, how in group:
                n = im["index"]
                blocks.append(f"> **【配图 {n}】** {im['file'].rsplit('.', 1)[0]}\n> {c['图示']}\n")
                stats["figs"] += 1
            chunk = "\n" + "<!-- 配图说明·起 -->\n" + "\n".join(blocks) + "\n<!-- 配图说明·止 -->\n"
            # 保证前面有空行
            pre = body[:at]
            if pre and not pre.endswith("\n\n"):
                chunk = "\n" + chunk
            body = body[:at] + chunk + body[at:]
            # 重新计算分组偏移：下面直接用最终结果
        new = front + body
        if new == original:
            continue
        if check:
            print("WOULD_CHANGE", out)
            would_change += 1
        else:
            Path(path).write_text(new, encoding="utf-8")
            stats["files"] += 1
    print(json.dumps(stats, ensure_ascii=False))
    return int(bool(would_change or stats["nocap"]))


if __name__ == "__main__":
    raise SystemExit(main())
