#!/usr/bin/env python3
"""ClaimAgent governance gate.

Checks (no third-party dependencies):
1. Required governance files exist.
2. No forbidden paths are tracked (private/, .env, *.db, dist/).
3. Every ADR under docs/decisions/ carries the five sections.
4. Relative Markdown links resolve.
5. No absolute local user paths leak into tracked files.

Exit code 0 = PASS, 1 = BLOCKED.
"""

from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

REQUIRED = [
    "AGENTS.md",
    "docs/governance/README.md",
    "docs/governance/rules.md",
    "docs/governance/change-gate.md",
    "docs/decisions/README.md",
    ".github/pull_request_template.md",
]

FORBIDDEN_PREFIXES = ("private/", "dist/")
FORBIDDEN_EXACT = {".env"}
FORBIDDEN_SUFFIXES = (".db",)

ADR_SECTIONS = ["## 背景", "## 选项", "## 决定", "## 后果", "## 回滚"]

# Built piecewise so this file itself does not contain a literal local path.
ABSOLUTE_PATH = re.compile("/" + "Users" + r"/[A-Za-z0-9._-]+/")
LINK = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
ADR_NAME = re.compile(r"^\d{4}-[a-z0-9-]+\.md$")


def tracked_files() -> list[str]:
    res = subprocess.run(
        ["git", "ls-files", "-z"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return [name for name in res.stdout.split("\0") if name]


def check_required(findings: list[str]) -> None:
    for rel in REQUIRED:
        if not (ROOT / rel).exists():
            findings.append(f"[MISSING] {rel}")


def check_forbidden(files: list[str], findings: list[str]) -> None:
    for rel in files:
        if rel.startswith(FORBIDDEN_PREFIXES):
            findings.append(f"[FORBIDDEN PATH] {rel}")
        elif rel in FORBIDDEN_EXACT:
            findings.append(f"[FORBIDDEN FILE] {rel}")
        elif rel.endswith(FORBIDDEN_SUFFIXES):
            findings.append(f"[FORBIDDEN ARTIFACT] {rel}")


def check_adr(findings: list[str], root: Path = ROOT) -> None:
    adr_dir = root / "docs" / "decisions"
    records = sorted(p for p in adr_dir.glob("*.md") if p.name != "README.md")
    if not records:
        findings.append("[ADR] no decision records")
    for number, path in enumerate(records, start=1):
        if not ADR_NAME.match(path.name):
            findings.append(f"[ADR] invalid name: {path.name}")
            continue
        if int(path.name[:4]) != number:
            findings.append(f"[ADR] expected {number:04d}, found {path.name}")
        text = re.sub(r"<!--.*?-->", "", path.read_text(encoding="utf-8"), flags=re.S)
        sections = set()
        heading = fence = ""
        for line in text.splitlines():
            line = line.strip()
            if fence:
                if line.startswith(fence) and not line.strip(fence[0]):
                    fence = ""
            elif match := re.match(r"^`{3,}|^~{3,}", line):
                fence = match.group()
            elif line.startswith(("## ", "# ")):
                heading = line
            elif heading and line:
                sections.add(heading)
        missing = [s for s in ADR_SECTIONS if s not in sections]
        if missing:
            findings.append(f"[ADR] {path.name} missing sections: {', '.join(missing)}")


def iter_links(text: str):
    in_fence = False
    for line in text.splitlines():
        if line.strip().startswith("```"):
            in_fence = not in_fence
            continue
        if in_fence:
            continue
        for match in LINK.finditer(line):
            yield match.group(1)


def check_links(files: list[str], findings: list[str], root: Path = ROOT) -> None:
    decisions_dir = (root / "docs" / "decisions").resolve()
    for rel in files:
        if not rel.endswith(".md"):
            continue
        path = root / rel
        is_historical_adr = rel.startswith("docs/decisions/") and ADR_NAME.match(path.name) is not None
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        for ref in iter_links(text):
            ref = ref.strip()
            if not ref or ref.startswith(("#", "http://", "https://", "mailto:", "<")):
                continue
            if "://" in ref or "{{" in ref:
                continue
            target = ref.split("#", 1)[0].split("?", 1)[0]
            if not target:
                continue
            resolved = (path.parent / target).resolve()
            # 历史 ADR 只增不改；指向 docs/decisions/ 之外的已退场源码/页面链接不再阻断。
            if is_historical_adr and not (resolved == decisions_dir or decisions_dir in resolved.parents):
                continue
            if not resolved.exists():
                findings.append(f"[LINK] {rel} -> {ref} (not found)")


def check_absolute_paths(files: list[str], findings: list[str]) -> None:
    for rel in files:
        path = ROOT / rel
        try:
            text = path.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for lineno, line in enumerate(text.splitlines(), 1):
            if ABSOLUTE_PATH.search(line):
                findings.append(f"[LOCAL PATH] {rel}:{lineno}")


def main() -> int:
    files = tracked_files()
    findings: list[str] = []

    check_required(findings)
    check_forbidden(files, findings)
    check_adr(findings)
    check_links(files, findings)
    check_absolute_paths(files, findings)

    print(f"Governance scan: {len(files)} tracked file(s).")
    if findings:
        print(f"FAILED: {len(findings)} finding(s):")
        for item in findings:
            print("  -", item)
        return 1

    print("PASSED: governance checks are clean.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
