#!/usr/bin/env python3
"""An Atom feed of the tools that are new in each collection.

Usage: feed.py <history.json> <tools.json> <page url> > feed.xml

One entry per week in the history (newest first), listing the tools that were
not in the week before it, highest score first. The oldest week has nothing to
compare with, so it gets no entry. Descriptions come from tools.json when the
tool is still in the current list.
"""

import json
import sys
from datetime import date
from html import escape as html_escape
from pathlib import Path
from xml.sax.saxutils import escape

MAX_TOOLS = 25


def _load(path: Path) -> dict:
    try:
        data = json.loads(path.read_text())
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def new_tools(weeks: list[dict]) -> list[tuple[dict, list[tuple[str, list]]]]:
    """(week, [(url, [name, score, rank, category, language]), ...]) for every week after the first."""
    ordered = sorted(weeks, key=lambda w: w.get("date", ""))
    out = []
    for before, week in zip(ordered, ordered[1:]):
        seen = before.get("tools", {})
        fresh = [(key, t) for key, t in week.get("tools", {}).items() if key not in seen]
        fresh.sort(key=lambda kt: -(kt[1][1] or 0))
        out.append((week, fresh))
    return list(reversed(out))


def _nice_date(iso: str) -> str:
    d = date.fromisoformat(iso)
    return f"{d.day} {d:%B %Y}"


def build(history: dict, tools: dict, page: str) -> str:
    page = page.rstrip("/") + "/"
    cats = {c.get("id"): c.get("name", c.get("id")) for c in tools.get("categories", [])}
    descs = {t.get("url"): t.get("description") or "" for c in tools.get("categories", []) for t in c.get("tools", [])}
    entries = []
    for week, fresh in new_tools(history.get("weeks", [])):
        when = (week.get("date") or "1970-01-01")[:10]
        count = len(fresh)
        title = f"{count} new tool{'' if count == 1 else 's'} in the collection of {_nice_date(when)}"
        items = []
        for url, (name, score, _rank, cat, lang) in fresh[:MAX_TOOLS]:
            unit = "points" if "news.ycombinator.com" in url else "stars"
            bits = [cats.get(cat, cat or ""), lang or "", f"{score:,} {unit}" if score else ""]
            meta = ", ".join(b for b in bits if b)
            desc = descs.get(url, "")
            items.append(
                f'<li><a href="{html_escape(url)}">{html_escape(name)}</a> ({html_escape(meta)})'
                + (f"<br>{html_escape(desc)}" if desc else "") + "</li>")
        more = f"<p>And {count - MAX_TOOLS} more on the radar.</p>" if count > MAX_TOOLS else ""
        body = (f"<ul>{''.join(items)}</ul>{more}" if items else "<p>No new tools this time.</p>")
        link = f"{page}#week={week.get('week', '')}"
        entries.append(
            "  <entry>\n"
            f"    <title>{escape(title)}</title>\n"
            f'    <link href="{escape(link)}"/>\n'
            f"    <id>{escape(page)}#collection-{escape(week.get('week', when))}</id>\n"
            f"    <updated>{when}T05:17:00Z</updated>\n"
            f'    <content type="html">{escape(body)}</content>\n'
            "  </entry>\n")
    newest = max(((w.get("date") or "")[:10] for w in history.get("weeks", [])), default="") or date.today().isoformat()
    return (
        '<?xml version="1.0" encoding="utf-8"?>\n'
        '<feed xmlns="http://www.w3.org/2005/Atom">\n'
        "  <title>ToolRadar: new developer tools</title>\n"
        "  <subtitle>Tools that entered the ranked list from GitHub Trending, GitHub Topics and Hacker News, twice a week.</subtitle>\n"
        f'  <link href="{escape(page)}"/>\n'
        f'  <link rel="self" href="{escape(page)}feed.xml"/>\n'
        f"  <id>{escape(page)}</id>\n"
        f"  <updated>{newest}T05:17:00Z</updated>\n"
        "  <author><name>ToolRadar</name></author>\n"
        + "".join(entries)
        + "</feed>\n")


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print(__doc__.strip().splitlines()[2], file=sys.stderr)
        return 2
    sys.stdout.write(build(_load(Path(argv[1])), _load(Path(argv[2])), argv[3]))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
