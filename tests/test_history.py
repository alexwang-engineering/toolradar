import json

import history


def _data(stamp, tools):
    return {"last_updated": stamp, "categories": [
        {"id": "ai", "name": "AI & Productivity", "tools": [
            {"name": n, "url": f"https://github.com/o/{n}", "score": s, "rank": i + 1, "tags": ["Python"]}
            for i, (n, s) in enumerate(tools)]}]}


def test_snapshot_keeps_name_score_rank_category_and_language():
    snap = history.snapshot(_data("2026-12-11T11:00:00", [("a", 10)]))
    assert snap["week"] == "2026-W50"
    assert snap["date"] == "2026-12-11"
    assert snap["tools"]["https://github.com/o/a"] == ["a", 10, 1, "ai", "Python", "stars"]


def test_update_replaces_same_week_and_appends_new_week(tmp_path):
    tools, hist = tmp_path / "tools.json", tmp_path / "history.json"
    tools.write_text(json.dumps(_data("2026-12-07T05:00:00", [("a", 10)])))
    history.update(tools, hist)
    tools.write_text(json.dumps(_data("2026-12-11T11:00:00", [("a", 12)])))
    h = history.update(tools, hist)
    assert [w["date"] for w in h["weeks"]] == ["2026-12-11"]
    tools.write_text(json.dumps(_data("2026-12-14T05:00:00", [("a", 15)])))
    h = history.update(tools, hist)
    assert [w["date"] for w in h["weeks"]] == ["2026-12-11", "2026-12-14"]


def test_update_keeps_only_the_last_weeks(tmp_path):
    tools, hist = tmp_path / "tools.json", tmp_path / "history.json"
    for week in range(history.MAX_WEEKS + 3):
        day = 1 + week * 7
        month, d = (1, day) if day <= 31 else (2, day - 31) if day <= 59 else (3, day - 59)
        tools.write_text(json.dumps(_data(f"2026-{month:02d}-{d:02d}T05:00:00", [("a", week)])))
        h = history.update(tools, hist)
    assert len(h["weeks"]) == history.MAX_WEEKS


def test_update_survives_missing_or_broken_files(tmp_path):
    hist = tmp_path / "history.json"
    hist.write_text("not json")
    h = history.update(tmp_path / "missing.json", hist)
    assert h == {"weeks": []}
