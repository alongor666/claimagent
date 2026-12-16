#!/usr/bin/env python3
"""检查检索是否覆盖必需条款，并可对外部答案运行同一批业务断言。"""
import argparse
import json
import re
import sys
import unicodedata
from pathlib import Path

from rag_query import search


def normalized(text):
    return re.sub(r"[\s*`\\]+", "", unicodedata.normalize("NFKC", text)).casefold()


def satisfies(text, patterns):
    return all(re.search(pattern, normalized(text)) for pattern in patterns)


def evidence(hits, case):
    return all(any(
        chunk["file"].startswith(part["source"]) and satisfies(chunk["text"], part["patterns"])
        for _, chunk in hits
    ) for part in case["evidence"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--index", type=Path, required=True)
    parser.add_argument("--cases", type=Path, required=True)
    parser.add_argument("--aliases", type=Path)
    parser.add_argument("--answers", type=Path, help="键为题号，值为实际回答的 JSON")
    args = parser.parse_args()
    read = lambda path: json.loads(path.read_text(encoding="utf-8"))
    index, suite = read(args.index), read(args.cases)
    aliases = read(args.aliases) if args.aliases else []
    answers = read(args.answers) if args.answers else None
    cases = suite["cases"]
    if len(cases) < suite["minimum_cases"] or len({c["id"] for c in cases}) != len(cases):
        parser.error("题量不足或题号重复")
    first = top5 = answers_pass = 0
    critical_pass = True
    for case in cases:
        hits = search(index, case["question"], 5, aliases=aliases, original_only=True)
        allowed = case.get("first_sources") or [part["source"] for part in case["evidence"]]
        hit_first = bool(hits and any(hits[0][1]["file"].startswith(source) for source in allowed))
        if "first_evidence" in case:
            hit_first = hit_first and evidence(hits[:1], {"evidence": case["first_evidence"]})
        strict = evidence(hits, case)
        answer_ok = None
        if answers is not None:
            answer = answers.get(case["id"], "")
            answer_ok = bool(answer) and satisfies(answer, case["answer_required"]) and not any(
                re.search(pattern, normalized(answer)) for pattern in case.get("answer_forbidden", [])
            )
        first += hit_first
        top5 += strict
        answers_pass += answer_ok is True
        if case.get("critical"):
            critical_pass &= hit_first and strict and answer_ok is not False
        if not strict or case.get("critical"):
            print(f"{case['id']}: first_source={hit_first}, evidence_at_5={strict}, answer={answer_ok}")
    print(f"first_source={first}/{len(cases)} evidence_at_5={top5}/{len(cases)}")
    if answers is not None:
        print(f"answers={answers_pass}/{len(cases)}")
    else:
        print("answers=未运行（未提供实际答案）")
    score = top5 / len(cases) >= suite["min_evidence_rate"]
    scored_answers = answers is None or answers_pass / len(cases) >= suite["min_answer_rate"]
    return int(not (score and scored_answers and critical_pass))


if __name__ == "__main__":
    sys.exit(main())
