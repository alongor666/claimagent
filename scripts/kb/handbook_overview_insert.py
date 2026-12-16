#!/usr/bin/env python3
"""把「导读」并进 _processed_handbook/*.md 的 frontmatter 之后。

导读数据：指定目录下的 overview_*.json —— {"<md 文件名>": {"适用": "...", "角色": "...", "主线": "...", "关键数字": "..."}}
可重复运行：旧导读块先剥再插，只增不改原文。
"""
from __future__ import annotations
import argparse
import glob
import json
import os
import re
from pathlib import Path

from local_paths import require_local

BLOCK = re.compile(r"\n*<!-- 导读·起 -->.*?<!-- 导读·止 -->\n*", re.S)
FIELDS = ["适用", "角色", "主线", "关键数字", "出处", "原件结构"]


def load(overview):
    data = {}
    for p in sorted(glob.glob(os.path.join(overview, "overview_*.json"))):
        d = json.load(open(p, encoding="utf-8"))
        for k, v in d.items():
            if isinstance(v, str):
                v = dict(x.split("：", 1) for x in v.splitlines() if "：" in x)
            data[k] = v
    return data


def render(entry):
    lines = ["> **导读**（据原文归纳，非原文）"]
    for f in FIELDS:
        val = (entry.get(f) or "").strip()
        if not val:
            continue
        lines.append(f"> - **{f}**：{val}")
    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--handbook", type=Path, required=True)
    parser.add_argument("--overview", type=Path, required=True)
    args = parser.parse_args()
    handbook = require_local(args.handbook)
    data = load(args.overview)
    done = 0
    missing = []
    for path in sorted(glob.glob(os.path.join(handbook, "*.md"))):
        name = os.path.basename(path)
        original = Path(path).read_text(encoding="utf-8")
        raw = original
        raw = BLOCK.sub("\n", raw)
        entry = data.get(name)
        if not entry:
            missing.append(name)
            continue
        m = re.match(r"^---\n.*?\n---\n", raw, re.S)
        if not m:
            print("NO_FRONT", name)
            continue
        head, rest = raw[: m.end()], raw[m.end():]
        rest = rest.lstrip("\n")
        new = head + "\n<!-- 导读·起 -->\n" + render(entry) + "\n<!-- 导读·止 -->\n\n" + rest
        if new != original:
            Path(path).write_text(new, encoding="utf-8")
        done += 1
    print(json.dumps({"with_overview": done, "missing": missing}, ensure_ascii=False))


if __name__ == "__main__":
    main()
