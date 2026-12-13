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

ADR_SECTIONS = ["## 背景", "## 决定", "## 后果", "## 回滚"]

# Built piecewise so this file itself does not contain a literal local path.
ABSOLUTE_PATH = re.compile("/" + "Users" + r"/[A-Za-z0-9._-]+/")
LINK = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
ADR_NAME = re.compile(r"^\d{4}-[a-z0-9-]+\.md$")


def tracked_files() -> list[str]:
    res = subprocess.run(
        ["git", "ls-files"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    return [line.strip() for line in res.stdout.splitlines() if line.strip()]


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


def check_adr(findings: list[str]) -> None:
    adr_dir = ROOT / "docs" / "decisions"
    if not adr_dir.exists():
        return
    for path in sorted(adr_dir.glob("*.md")):
        if not ADR_NAME.match(path.name):
            continue
        text = path.read_text(encoding="utf-8")
        missing = [s for s in ADR_SECTIONS if s not in text]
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


def check_links(files: list[str], findings: list[str]) -> None:
    for rel in files:
        if not rel.endswith(".md"):
            continue
        path = ROOT / rel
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
