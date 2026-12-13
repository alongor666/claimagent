#!/usr/bin/env python3
"""
ClaimAgent Open-Source Sanitization Gate.
Scans all git-tracked / non-ignored files for:
1. Generic leakage patterns (share tokens, API keys, internal red-header doc IDs, phone numbers).
2. Optional local denylist loaded from `private/sanitization-denylist.txt` (gitignored).

Exit code 0 = PASS (safe to commit/push); Exit code 1 = BLOCKED (findings detected).
"""

from __future__ import annotations

import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOCAL_DENYLIST = ROOT / "private" / "sanitization-denylist.txt"

GENERIC_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("Red-header document ID", re.compile(r"[〔【\[]20\d{2}[〕】\]]\d+号")),
    ("Share token / private URL", re.compile(r"share_token=|shr-[A-Za-z0-9]{12,}")),
    ("WeCom webhook URL", re.compile(r"qyapi\.weixin\.qq\.com/cgi-bin/webhook/send\?key=[0-9a-fA-F-]{20,}")),
    ("API key / secret token", re.compile(r"(sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,})")),
    ("Local macOS absolute user path", re.compile(r"/Users/[A-Za-z0-9._-]+/")),
    ("Mainland China mobile number", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")),
]


def list_candidate_files() -> list[Path]:
    """List all non-ignored files in the repository (tracked + untracked non-ignored)."""
    res = subprocess.run(
        ["git", "ls-files", "--cached", "--others", "--exclude-standard"],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
    )
    files: list[Path] = []
    for rel in res.stdout.splitlines():
        rel = rel.strip()
        if not rel:
            continue
        p = ROOT / rel
        if p.is_file():
            files.append(p)
    return files


def load_local_denylist() -> list[str]:
    if not LOCAL_DENYLIST.exists():
        return []
    terms: list[str] = []
    for line in LOCAL_DENYLIST.read_text(encoding="utf-8").splitlines():
        s = line.strip()
        if not s or s.startswith("#"):
            continue
        terms.append(s)
    return terms


def main() -> int:
    files = list_candidate_files()
    deny_terms = load_local_denylist()
    findings: list[str] = []

    for fpath in files:
        rel = fpath.relative_to(ROOT).as_posix()
        # Verify nothing under private/ ever slips in
        if rel.startswith("private/") or rel.startswith(".local/"):
            findings.append(f"[FORBIDDEN PATH] {rel}")
            continue

        # File and directory names must not leak protected terms either
        rel_lower = rel.lower()
        for term in deny_terms:
            if term.lower() in rel_lower:
                findings.append(f"[PATH DENYLIST] {rel} -> path contains protected term (len={len(term)})")
                break

        # Skip this scanner script's own regex definitions
        if rel == "scripts/check-sanitization.py":
            continue

        try:
            text = fpath.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            findings.append(f"[BINARY FILE] {rel} (binary assets should not be pushed without review)")
            continue

        for lineno, line in enumerate(text.splitlines(), 1):
            for label, pat in GENERIC_PATTERNS:
                if pat.search(line):
                    findings.append(f"[GENERIC:{label}] {rel}:{lineno} -> {line.strip()[:100]}")
            for term in deny_terms:
                if term.lower() in line.lower():
                    findings.append(f"[DENYLIST] {rel}:{lineno} matched protected term (len={len(term)})")

    print(f"Scanned {len(files)} publishable file(s); local denylist loaded: {len(deny_terms)} term(s).")
    if findings:
        print(f"FAILED: {len(findings)} sanitization finding(s) detected:")
        for item in findings:
            print("  -", item)
        return 1

    print("PASSED: 0 sanitization findings. Safe for public commit/push.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
