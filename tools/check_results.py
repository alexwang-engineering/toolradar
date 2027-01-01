#!/usr/bin/env python3
"""Decide which results file the web page publishes.

Usage: check_results.py <fresh.json> <saved.json>

A weekly scrape can fail or come back nearly empty (a source is down, a rate
limit is hit). The page should not go blank because of that, so the fresh file
is kept only if it is valid and holds a reasonable number of tools; otherwise
the saved file is copied back over it.
"""

import json
import shutil
import sys
from pathlib import Path

MIN_TOOLS = 40
MIN_CATEGORIES = 4


def is_good(path: Path) -> bool:
    try:
        data = json.loads(path.read_text())
    except (OSError, ValueError):
        return False
    if not isinstance(data, dict) or not data.get("last_updated"):
        return False
    cats = [c for c in data.get("categories") or [] if c.get("tools")]
    total = sum(len(c["tools"]) for c in cats)
    return len(cats) >= MIN_CATEGORIES and total >= MIN_TOOLS


def choose(fresh: Path, saved: Path) -> str:
    if is_good(fresh):
        return "fresh"
    if saved.exists() and is_good(saved):
        shutil.copyfile(saved, fresh)
        return "saved"
    return "none"


def lost_categories(fresh: Path, saved: Path) -> list[str]:
    """Categories of the saved list that the new one no longer has."""
    def names(path):
        try:
            return [c["name"] for c in json.loads(path.read_text())["categories"]]
        except (OSError, ValueError, KeyError, TypeError):
            return []
    now = names(fresh)
    return [n for n in names(saved) if n not in now]


if __name__ == "__main__":
    for name in lost_categories(Path(sys.argv[1]), Path(sys.argv[2])):
        # Shown on the run's page in GitHub Actions. Data & Analytics was missing
        # for weeks because nothing said so.
        print(f"::warning::{name} has too few tools this time and is not on the page", file=sys.stderr)
    result = choose(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"results used: {result}")
    sys.exit(0 if result != "none" else 1)
