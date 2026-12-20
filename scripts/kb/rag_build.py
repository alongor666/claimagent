#!/usr/bin/env python3
"""按标题、来源层与行号建立本地 BM25 索引。"""
import argparse
import json
import re
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

from local_paths import require_local
from rag_query import tokenize

HEADING = re.compile(r"^(#{1,6})\s+(.+)$")
SECTION = re.compile(r"^\*\*[（(][一二三四五六七八九十]+[）)]([^*]+)\*\*$")
LAYER_MARK = re.compile(r"^<!-- (导读|原文正文|配图说明)·(起|止) -->$")
LAYERS = {"导读": "overview", "原文正文": "source", "配图说明": "caption"}


def read_markdown(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    if not lines or lines[0] != "---":
        return {}, list(enumerate(lines, 1))
    try:
        split = lines.index("---", 1)
    except ValueError:
        return {}, list(enumerate(lines, 1))
    meta = {}
    for line in lines[1:split]:
        if ":" in line:
            key, value = line.split(":", 1)
            meta[key] = value.strip().strip('"')
    return meta, list(enumerate(lines[split + 1:], split + 2))


def make_chunks(doc, lines):
    headings = []
    paragraphs = []
    current = []
    layer = "ocr" if doc["kind"] == "image_ocr" else "source"

    def end_paragraph():
        if current:
            paragraphs.append((layer, tuple(title for _, title in headings), current[:]))
            current.clear()

    for number, line in lines:
        if doc["kind"] == "handbook":
            mark = LAYER_MARK.fullmatch(line)
            if mark:
                end_paragraph()
                layer = LAYERS[mark[1]] if mark[2] == "起" else "source"
                continue
        heading = HEADING.match(line)
        section = SECTION.match(line) if doc["kind"] == "handbook" else None
        if layer == "source" and (heading or section):
            end_paragraph()
            level, title = (len(heading[1]), heading[2]) if heading else (7, section[1].strip())
            while headings and headings[-1][0] >= level:
                headings.pop()
            headings.append((level, title))
        elif line.strip():
            current.append((number, line))
        else:
            end_paragraph()
    end_paragraph()
    chunks = []
    for layer, trail, paragraph in paragraphs:
        start, end = paragraph[0][0], paragraph[-1][0]
        body = "\n".join(line for _, line in paragraph)
        if chunks:
            previous = chunks[-1]
            if (previous["layer"] == layer and previous["heading_path"] == trail
                and len(previous["text"]) + len(body) + 2 <= 540):
                previous["text"] += "\n\n" + body
                previous["end"] = end
                continue
        chunks.append({**doc, "layer": layer, "heading_path": trail,
                       "start": start, "end": end, "text": body})
    return chunks


def iter_documents(root):
    groups = (("handbook", "_processed_handbook", "*.md"),
              ("survey", "_processed_md", "**/*.md"),
              ("image_ocr", "_handbook_images/ocr", "*.txt"))
    for kind, directory, pattern in groups:
        for path in sorted((root / directory).glob(pattern)):
            if path.name in {"README.md", "index.md", "verification_report.md"}:
                continue
            meta, lines = read_markdown(path)
            doc = {
                "kind": kind, "file": path.relative_to(root).as_posix(),
                "doc_id": path.relative_to(root).as_posix(),
                "doc_title": path.stem if kind != "survey" else meta.get("title") or path.stem,
                "submitter": meta.get("submitter", ""),
            }
            yield doc, lines


def build(root, output):
    output = require_local(output)
    docs = []
    chunks = []
    for doc, lines in iter_documents(root):
        docs.append(doc)
        chunks.extend(make_chunks(doc, lines))
    if not chunks:
        raise ValueError("没有可索引的文档")
    posting = defaultdict(dict)
    lengths = []
    for i, chunk in enumerate(chunks):
        tokens = tokenize(" ".join([chunk["doc_title"], *chunk["heading_path"], chunk["text"]]))
        lengths.append(len(tokens))
        for token, count in Counter(tokens).items():
            posting[token][i] = count
    index = {
        "n_chunks": len(chunks), "avgdl": sum(lengths) / len(lengths), "docs": docs,
        "chunks": chunks, "df": {k: len(v) for k, v in posting.items()},
        "lengths": lengths, "postings": posting,
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent, delete=False) as handle:
        json.dump(index, handle, ensure_ascii=False)
    Path(handle.name).replace(output)
    print(f"docs={len(docs)} chunks={len(chunks)} layers={dict(Counter(c['layer'] for c in chunks))}")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--inbox", type=Path, required=True)
    parser.add_argument("--index", type=Path, required=True)
    args = parser.parse_args()
    build(args.inbox.resolve(), args.index)


if __name__ == "__main__":
    main()
