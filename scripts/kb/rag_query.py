#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""查阅本地索引并列出命中段落和来源。"""
from __future__ import annotations

import argparse
import json
import math
import re
from collections import Counter
from pathlib import Path

CJK = re.compile(r"[\u4e00-\u9fff]")
K1, B = 1.2, 0.75


def tokenize(s: str):
    s = s.lower()
    toks = []
    for m in re.finditer(r"[a-z0-9]+(?:\.[0-9]+)?|[\u4e00-\u9fff]+", s):
        t = m.group(0)
        if CJK.match(t):
            if len(t) == 1:
                toks.append(t)
            else:
                toks.extend(t[i : i + 2] for i in range(len(t) - 1))
                toks.extend(list(t))
        else:
            toks.append(t)
    return toks


def search(index, query, top=5, kind=None, aliases=(), original_only=False):
    if top < 1:
        raise ValueError("top 须为正数")
    matching = [rule for rule in aliases if re.search(rule["query"], query)]
    q = tokenize(" ".join([query, *(rule.get("expand", "") for rule in matching)]))
    post = index["postings"]
    n = index["n_chunks"]
    avgdl = index["avgdl"]
    df = index["df"]
    lengths = index["lengths"]
    chunks = index["chunks"]
    scores = Counter()
    for t in sorted(set(q)):
        if t not in post:
            continue
        idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
        for i, tf in post[t].items():
            i = int(i)
            dl = lengths[i]
            scores[i] += idf * (tf * (K1 + 1)) / (tf + K1 * (1 - B + B * dl / avgdl))
    for i in scores:
        for rule in matching:
            chunk = chunks[i]
            heading = rule.get("heading")
            if (chunk["layer"] == "source" and chunk["file"].startswith(rule["source"])
                and (heading is None or heading in chunk["heading_path"])):
                scores[i] += rule.get("boost", 0)
    out = []
    for i, score in sorted(scores.items(), key=lambda item: (-item[1], item[0])):
        c = chunks[i]
        if (kind and c["kind"] != kind) or (original_only and c["layer"] != "source"):
            continue
        out.append((score, c))
        if len(out) >= top:
            break
    return out


def cite(c):
    who = f" ({c['submitter']})" if c.get("submitter") else ""
    path = " › ".join(c["heading_path"]) if c["heading_path"] else ""
    label = Path(c["file"]).stem if c["kind"] in ("handbook", "survey") else c["doc_title"]
    return f"{label}{who}{' / ' + path if path else ''} [{c['layer']}] <{c['file']}:{c['start']}–{c['end']}>"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("query")
    ap.add_argument("--index", type=Path, required=True)
    ap.add_argument("--aliases", type=Path)
    ap.add_argument("--original-only", action="store_true")
    ap.add_argument("--top", type=int, default=5)
    ap.add_argument("--kind", choices=["handbook", "survey", "image_ocr"])
    ap.add_argument("--full", action="store_true")
    a = ap.parse_args()
    index = json.loads(a.index.read_text(encoding="utf-8"))
    aliases = json.loads(a.aliases.read_text(encoding="utf-8")) if a.aliases else []
    hits = search(index, a.query, a.top, a.kind, aliases, a.original_only)
    for rank, (s, c) in enumerate(hits, 1):
        body = c["text"] if a.full else c["text"][:300].replace("\n", " / ")
        print(f"[{rank}] {s:.2f}  {cite(c)}\n    {body}\n")


if __name__ == "__main__":
    main()
