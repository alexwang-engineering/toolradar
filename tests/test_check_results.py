import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "tools"))
import check_results  # noqa: E402


def _data(n_cats, per_cat):
    return {
        "last_updated": "2026-01-01T00:00:00",
        "categories": [
            {"id": f"c{i}", "tools": [{"id": f"t{i}-{j}"} for j in range(per_cat)]}
            for i in range(n_cats)
        ],
    }


def test_good_fresh_file_is_kept(tmp_path):
    fresh, saved = tmp_path / "fresh.json", tmp_path / "saved.json"
    fresh.write_text(json.dumps(_data(8, 20)))
    saved.write_text(json.dumps(_data(8, 30)))
    assert check_results.choose(fresh, saved) == "fresh"
    assert len(json.loads(fresh.read_text())["categories"][0]["tools"]) == 20


def test_thin_scrape_falls_back_to_saved(tmp_path):
    fresh, saved = tmp_path / "fresh.json", tmp_path / "saved.json"
    fresh.write_text(json.dumps(_data(2, 3)))
    saved.write_text(json.dumps(_data(8, 30)))
    assert check_results.choose(fresh, saved) == "saved"
    assert len(json.loads(fresh.read_text())["categories"]) == 8


def test_broken_scrape_falls_back_to_saved(tmp_path):
    fresh, saved = tmp_path / "fresh.json", tmp_path / "saved.json"
    fresh.write_text("{not json")
    saved.write_text(json.dumps(_data(8, 30)))
    assert check_results.choose(fresh, saved) == "saved"


def test_nothing_usable(tmp_path):
    fresh, saved = tmp_path / "fresh.json", tmp_path / "saved.json"
    fresh.write_text("{}")
    assert check_results.choose(fresh, saved) == "none"


def test_committed_results_pass():
    repo = Path(__file__).parent.parent
    assert check_results.is_good(repo / "data" / "tools.json")


def test_a_category_that_disappears_is_named(tmp_path):
    def write(name, cats):
        (tmp_path / name).write_text(json.dumps({"categories": [{"name": c} for c in cats]}))
        return tmp_path / name

    saved, fresh = write("saved.json", ["AI", "Data"]), write("fresh.json", ["AI", "Design"])
    assert check_results.lost_categories(fresh, saved) == ["Data"]
    assert check_results.lost_categories(fresh, tmp_path / "missing.json") == []
