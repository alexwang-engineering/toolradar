#!/usr/bin/env python3
"""Weekly snapshots of the ranked list, for movement trails and the week slider.

Usage: history.py <tools.json> <history.json>

Each collection is stored once per ISO week (a later collection in the same
week replaces the earlier one). Only the last MAX_WEEKS weeks are kept. A tool
is stored as [name, score, rank, category id, language, unit]; the
unit (stars or points) is missing in weeks saved before 2027.
"""

import json
import sys
from datetime import datetime
from pathlib import Path

MAX_WEEKS = 12


def snapshot(data: dict) -> dict | None:
    stamp = data.get("last_updated")
    if not stamp:
        return None
    when = datetime.fromisoformat(stamp)
    year, week, _ = when.isocalendar()
    tools = {}
    for cat in data.get("categories", []):
        for t in cat.get("tools", []):
            key = t.get("url") or t.get("name")
            if not key:
                continue
            lang = (t.get("tags") or [None])[0]
            unit = "points" if t.get("source") == "HackerNews" else "stars"
            tools[key] = [t.get("name", ""), t.get("score", 0), t.get("rank"), cat.get("id"), lang, unit]
    return {"week": f"{year}-W{week:02d}", "date": when.date().isoformat(), "tools": tools}


def read_json(path: Path) -> dict:
    """The object in a file, or an empty one when the file is missing or damaged."""
    try:
        data = json.loads(path.read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def load(path: Path) -> dict:
    data = read_json(path)
    return data if isinstance(data.get("weeks"), list) else {"weeks": []}


def update(tools_path: Path, history_path: Path) -> dict:
    hist = load(history_path)
    try:
        snap = snapshot(json.loads(tools_path.read_text()))
    except (OSError, ValueError):
        snap = None
    if snap:
        weeks = [w for w in hist["weeks"] if w.get("week") != snap["week"]]
        weeks.append(snap)
        weeks.sort(key=lambda w: w["date"])
        hist["weeks"] = weeks[-MAX_WEEKS:]
    history_path.write_text(json.dumps(hist, separators=(",", ":"), ensure_ascii=False))
    return hist


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    h = update(Path(sys.argv[1]), Path(sys.argv[2]))
    print(f"history: {len(h['weeks'])} weeks ({', '.join(w['date'] for w in h['weeks'])})")
