"""The three sources, with the network and the gh command replaced by fakes."""
import json
import subprocess

import pytest

import scraper


@pytest.fixture
def naps(monkeypatch):
    """Seconds slept, without sleeping."""
    slept = []
    monkeypatch.setattr(scraper.time, "sleep", slept.append)
    return slept


def _gh(monkeypatch, answers):
    """gh answers each call with the next (exit code, stdout, stderr)."""
    left = iter(answers)
    monkeypatch.setattr(scraper, "_gh_bin", lambda: "gh")
    monkeypatch.setattr(scraper.subprocess, "run",
                        lambda cmd, **kw: subprocess.CompletedProcess(cmd, *next(left)))


def _repo(n):
    return json.dumps({"items": [{"id": n, "full_name": f"o/r{n}", "html_url": f"https://github.com/o/r{n}",
                                  "stargazers_count": 500}]})


def test_topics_wait_and_ask_again_when_the_search_limit_is_hit(monkeypatch, naps):
    monkeypatch.setattr(scraper, "_TOPIC_CATEGORIES", [("sql", "Data & Analytics"), ("ios", "Mobile & Desktop Apps")])
    _gh(monkeypatch, [(1, "", "gh: API rate limit exceeded (HTTP 403)"), (0, _repo(1), ""), (0, _repo(2), "")])
    assert [t["name"] for t in scraper.fetch_github_topics()] == ["o/r1", "o/r2"]
    assert scraper.SEARCH_WINDOW in naps


def test_topics_stay_under_thirty_searches_a_minute(monkeypatch, naps):
    _gh(monkeypatch, [(0, _repo(n), "") for n, _ in enumerate(scraper._TOPIC_CATEGORIES)])
    assert len(scraper.fetch_github_topics()) == len(scraper._TOPIC_CATEGORIES)
    assert min(naps) * 30 >= 60


def test_topics_stop_at_once_when_gh_is_not_signed_in(monkeypatch, naps):
    _gh(monkeypatch, [(4, "", "To get started with GitHub CLI, please run:  gh auth login")])
    assert scraper.fetch_github_topics() == []


class Answer:
    def __init__(self, status=200, text="", data=None):
        self.status_code, self.text, self._data = status, text, data

    def json(self):
        return self._data

    def raise_for_status(self):
        if self.status_code >= 400:
            raise scraper.requests.HTTPError(f"HTTP {self.status_code}")


def test_hacker_news_asks_for_the_posts_with_the_most_points(monkeypatch, naps):
    asked = []

    def get(url, **kw):
        asked.append(url)
        return Answer(data={"hits": [{"objectID": "7", "title": "Show HN: A thing", "points": 900, "url": "https://thing.example"}]})

    monkeypatch.setattr(scraper.requests, "get", get)
    assert [(t["name"], t["score"]) for t in scraper.fetch_hackernews()] == [("A thing", 900)]
    assert asked == ["https://hn.algolia.com/api/v1/search"]


ROW = """<article class="Box-row"><h2><a href="/o/busy">o / busy</a></h2><p>A tool</p>
<a href="/o/busy/stargazers">1,234</a></article>"""


def test_trending_asks_a_busy_page_again(monkeypatch, naps):
    answers = iter([Answer(429)] + [Answer(text=ROW)] * 100)
    monkeypatch.setattr(scraper.requests, "get", lambda url, **kw: next(answers))
    assert [(t["name"], t["score"]) for t in scraper.fetch_github_trending()] == [("o/busy", 1234)]
    assert scraper.RETRY_PAUSE in naps


def test_trending_reports_a_page_that_stays_down(monkeypatch, naps, capsys):
    monkeypatch.setattr(scraper.requests, "get", lambda url, **kw: Answer(503))
    assert scraper.fetch_github_trending() == []
    assert "HTTP 503" in capsys.readouterr().out


def _run(monkeypatch, tmp_path, tools):
    monkeypatch.setattr(scraper, "DATA_DIR", tmp_path)
    monkeypatch.setattr(scraper, "DATA_FILE", tmp_path / "tools.json")
    monkeypatch.setattr(scraper, "fetch_github_trending", lambda: tools)
    monkeypatch.setattr(scraper, "fetch_hackernews", list)
    monkeypatch.setattr(scraper, "fetch_github_topics", list)
    return scraper.run_scraper()


def test_a_poor_collection_does_not_replace_the_list(monkeypatch, tmp_path):
    (tmp_path / "tools.json").write_text('{"total_tools": 200}')
    with pytest.raises(RuntimeError, match="last list was kept"):
        _run(monkeypatch, tmp_path, [])
    assert json.loads((tmp_path / "tools.json").read_text()) == {"total_tools": 200}


def test_a_good_collection_is_saved(monkeypatch, tmp_path):
    (tmp_path / "tools.json").write_text('{"total_tools": 200}')
    tools = [{"name": f"o/{i}", "url": f"https://github.com/o/{i}", "score": i, "source": "GitHub",
              "category": list(scraper.CATEGORIES)[i % 4]} for i in range(60)]
    _run(monkeypatch, tmp_path, tools)
    assert json.loads((tmp_path / "tools.json").read_text())["total_tools"] == 60
    assert [f.name for f in tmp_path.iterdir()] == ["tools.json"]
