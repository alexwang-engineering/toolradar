import xml.etree.ElementTree as ET

import feed

ATOM = "{http://www.w3.org/2005/Atom}"
PAGE = "https://example.github.io/toolradar"


def _week(key, day, tools):
    return {"week": key, "date": day, "tools": {
        f"https://github.com/o/{n}": [f"o/{n}", s, i + 1, "ai", "Python"] for i, (n, s) in enumerate(tools)}}


HISTORY = {"weeks": [
    _week("2026-W50", "2026-12-11", [("a", 10), ("b", 5)]),
    _week("2026-W49", "2026-12-04", [("a", 9)]),
    _week("2026-W51", "2026-12-14", [("a", 11), ("b", 6), ("c", 50), ("d", 2)]),
]}
TOOLS = {"categories": [{"id": "ai", "name": "AI & Productivity", "tools": [
    {"url": "https://github.com/o/c", "name": "o/c", "description": "Does <things> & more"}]}]}


def test_new_tools_compares_each_week_with_the_one_before():
    got = [(w["week"], [k.rsplit("/", 1)[1] for k, _ in fresh]) for w, fresh in feed.new_tools(HISTORY["weeks"])]
    assert got == [("2026-W51", ["c", "d"]), ("2026-W50", ["b"])]


def test_feed_is_valid_atom_with_one_entry_per_compared_week():
    root = ET.fromstring(feed.build(HISTORY, TOOLS, PAGE))
    assert root.find(f"{ATOM}id").text == PAGE + "/"
    assert root.find(f"{ATOM}updated").text == "2026-12-14T05:17:00Z"
    entries = root.findall(f"{ATOM}entry")
    assert [e.find(f"{ATOM}title").text for e in entries] == [
        "2 new tools in the collection of 14 December 2026",
        "1 new tool in the collection of 11 December 2026",
    ]
    assert entries[0].find(f"{ATOM}link").get("href") == PAGE + "/#week=2026-W51"
    html = entries[0].find(f"{ATOM}content").text
    # Highest score first, category name and description, HTML-escaped inside the entry.
    assert html.index("o/c") < html.index("o/d")
    assert "AI &amp; Productivity, Python, 50 stars" in html
    assert "Does &lt;things&gt; &amp; more" in html


def test_a_single_week_or_missing_files_still_give_a_valid_empty_feed(tmp_path):
    root = ET.fromstring(feed.build({"weeks": HISTORY["weeks"][:1]}, {}, PAGE))
    assert root.findall(f"{ATOM}entry") == []
    assert feed.main(["feed.py", str(tmp_path / "none.json"), str(tmp_path / "none.json"), PAGE]) == 0


def test_dates_with_a_time_are_accepted():
    weeks = [_week("2026-W49", "2026-12-04T05:17:00", [("a", 1)]), _week("2026-W50", "2026-12-07T05:17:00", [("a", 1), ("b", 2)])]
    root = ET.fromstring(feed.build({"weeks": weeks}, {}, PAGE))
    assert root.find(f"{ATOM}entry/{ATOM}updated").text == "2026-12-07T05:17:00Z"


def test_long_lists_are_cut_with_a_count():
    many = _week("2026-W51", "2026-12-14", [(f"t{i}", i) for i in range(30)])
    root = ET.fromstring(feed.build({"weeks": [HISTORY["weeks"][1], many]}, {}, PAGE))
    html = root.find(f"{ATOM}entry/{ATOM}content").text
    assert html.count("<li>") == feed.MAX_TOOLS
    assert "And 5 more on the radar." in html


def test_hacker_news_tools_count_points_wherever_they_link():
    week = {"week": "2026-W53", "date": "2026-12-31", "tools": {
        "https://thing.example": ["Old thing", 90, 1, "ai", None],
        "https://github.com/o/shown": ["Shown", 80, 2, "ai", None, "points"],
        "https://github.com/o/repo": ["Repo", 70, 3, "ai", None, "stars"]}}
    out = feed.build({"weeks": [{"week": "2026-W52", "date": "2026-12-24", "tools": {}}, week]}, {}, "https://x.example")
    assert "90 points" in out and "80 points" in out and "70 stars" in out


def test_a_tool_that_comes_back_is_not_new_again():
    weeks = [_week("2026-W51", "2026-12-17", [("a", 5)]), _week("2026-W52", "2026-12-24", [("b", 5)]),
             _week("2026-W53", "2026-12-31", [("a", 6), ("c", 5)])]
    assert [[t[0] for _, t in fresh] for _, fresh in feed.new_tools(weeks)] == [["o/c"], ["o/b"]]
