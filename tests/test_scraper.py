import json

import pytest

import scraper


@pytest.mark.parametrize("name, desc, expected", [
    ("ollama/ollama", "Run large language models locally", "AI & Productivity"),
    ("hashicorp/terraform", "Infrastructure as code", "DevOps & Infrastructure"),
    ("nmap/nmap", "Network security scanner", "Security & Privacy"),
    ("plain/thing", "Does something useful", "Dev Tools & Libraries"),
])
def test_categorize(name, desc, expected):
    assert scraper._categorize(name, desc) == expected


def test_categorize_breaks_ties_by_priority():
    # One security keyword and one AI keyword: security comes first in _PRIORITY.
    assert scraper._categorize("x", "encryption for chatbot logs") == "Security & Privacy"


@pytest.mark.parametrize("score, source, label", [
    (999, "GitHub", "⭐ 999"),
    (12_345, "GitHub Trending", "⭐ 12.3k"),
    (2_500_000, "GitHub", "⭐ 2.5M"),
    (87, "HackerNews", "▲ 87"),
])
def test_score_label(score, source, label):
    assert scraper._score_label(score, source) == label


def test_rank_change():
    assert scraper._rank_change(None, 3) is None
    assert scraper._rank_change(5, 2) == 3
    assert scraper._rank_change(1, 4) == -3


def _tool(i, cat, score, url=None):
    return {"id": str(i), "name": f"t{i}", "url": url or f"https://x/{i}",
            "category": cat, "score": score, "source": "GitHub"}


def test_build_data_dedups_caps_ranks_and_hides_thin_categories(tmp_path, monkeypatch):
    monkeypatch.setattr(scraper, "DATA_FILE", tmp_path / "tools.json")
    ai = [_tool(i, "AI & Productivity", score=i) for i in range(40)]
    duplicate = _tool(999, "AI & Productivity", score=10_000, url="https://x/0")
    thin = [_tool(100 + i, "Design & Media", score=1) for i in range(3)]

    data = scraper.build_data(ai + [duplicate] + thin)

    names = [c["name"] for c in data["categories"]]
    assert names == ["AI & Productivity"]  # Design has < MIN_CAT_TOOLS tools
    tools = data["categories"][0]["tools"]
    assert len(tools) == scraper.MAX_PER_CAT
    assert [t["rank"] for t in tools] == list(range(1, scraper.MAX_PER_CAT + 1))
    assert tools[0]["score"] == 39  # the duplicate URL lost to the first occurrence
    assert all(t["rank_change"] is None for t in tools)  # no previous data
    assert data["suggestion_of_the_day"]["rank"] <= 3


def test_build_data_reports_rank_changes_from_previous_run(tmp_path, monkeypatch):
    data_file = tmp_path / "tools.json"
    monkeypatch.setattr(scraper, "DATA_FILE", data_file)
    tools = [_tool(i, "AI & Productivity", score=i) for i in range(12)]
    data_file.write_text(json.dumps(scraper.build_data(tools)))

    tools[0]["score"] = 1_000  # previously last, now first
    data = scraper.build_data(tools)
    top = data["categories"][0]["tools"][0]
    assert top["url"] == "https://x/0"
    assert top["rank_change"] == 11


def test_committed_snapshot_has_expected_shape():
    data = json.loads(scraper.DATA_FILE.read_text())
    assert {"last_updated", "total_tools", "categories"} <= data.keys()
    assert data["total_tools"] == sum(len(c["tools"]) for c in data["categories"])


@pytest.mark.parametrize("text", ["plain explained", "build guild", "obtain certain"])
def test_categorize_does_not_match_keywords_inside_words(text):
    assert scraper._categorize("x", text) == "Dev Tools & Libraries"


@pytest.mark.parametrize("name,desc", [
    ("twobirdsfly/Hentai-Park", ""),
    ("htr-tech/nexphisher", "Advanced phishing tool"),
    ("someone/thing", "A browser credential stealer for Windows"),
    ("x/y", "Simple ransomware builder"),
])
def test_unsuitable_tools_are_detected(name, desc):
    assert scraper._is_unsuitable({"name": name, "description": desc})


@pytest.mark.parametrize("name,desc", [
    ("FiloSottile/age", "A simple, modern and secure encryption tool"),
    ("mitmproxy/mitmproxy", "An interactive TLS-capable intercepting HTTP proxy"),
    ("essex/maps", "Maps of Essex"),
    ("sherlock-project/sherlock", "Hunt down social media accounts by username"),
])
def test_ordinary_tools_are_kept(name, desc):
    assert not scraper._is_unsuitable({"name": name, "description": desc})


def test_build_data_drops_unsuitable_tools(tmp_path, monkeypatch):
    monkeypatch.setattr(scraper, "DATA_FILE", tmp_path / "tools.json")
    tools = [
        {"id": f"t{i}", "name": f"owner/tool{i}", "description": "A security scanner",
         "url": f"https://github.com/owner/tool{i}", "source": "GitHub",
         "category": "Security & Privacy", "score": 100 - i, "score_label": "", "tags": []}
        for i in range(scraper.MIN_CAT_TOOLS + 2)
    ]
    tools.append({"id": "bad", "name": "htr-tech/nexphisher", "description": "phishing kit",
                  "url": "https://github.com/htr-tech/nexphisher", "source": "GitHub",
                  "category": "Security & Privacy", "score": 999, "score_label": "", "tags": []})
    data = scraper.build_data(tools)
    names = [t["name"] for c in data["categories"] for t in c["tools"]]
    assert "htr-tech/nexphisher" not in names
    assert "owner/tool0" in names


def test_hackernews_keeps_show_hn_and_drops_questions(monkeypatch):
    asked = []

    class Reply:
        def __init__(self, hits):
            self._hits = hits

        def json(self):
            return {"hits": self._hits}

        def raise_for_status(self):
            pass

    def fake_get(url, params, timeout):
        asked.append(params["tags"])
        return Reply([
            {"objectID": "1", "title": "Show HN: Bramble – Local-first password manager", "points": 120, "url": "https://github.com/o/bramble"},
            {"objectID": "2", "title": "Tell HN: Something happened to my phone", "points": 300, "url": None},
            {"objectID": "3", "title": "Ask HN: What do you use for notes?", "points": 90, "url": None},
            {"objectID": "4", "title": "Show HN: A tiny Redis in Rust", "points": 80, "url": None},
        ])

    monkeypatch.setattr(scraper.requests, "get", fake_get)
    monkeypatch.setattr(scraper.time, "sleep", lambda s: None)
    tools = scraper.fetch_hackernews()
    assert asked == ["story,show_hn"]
    assert [t["name"] for t in tools] == ["Bramble – Local-first password manager", "A tiny Redis in Rust"]
    assert tools[1]["url"] == "https://news.ycombinator.com/item?id=4"


@pytest.mark.parametrize("name,topics,expected", [
    ("sindresorhus/awesome", [], True),
    ("x/awesome-python", [], True),
    ("x/lists", ["awesome-list"], True),
    ("FortAwesome/Font-Awesome", ["icons"], False),
])
def test_is_curated_list(name, topics, expected):
    assert scraper._is_curated_list(name, topics) is expected


def test_categorize_repo_sends_curated_lists_to_learning():
    assert scraper._categorize_repo("x/awesome-selfhosted", "self-hosted apps", "", ["self-hosted"], "DevOps & Cloud") == "Learning Resources"


def test_categorize_repo_uses_the_repos_own_topics():
    # Found via a "javascript" search, but every own topic says it is a learning resource.
    got = scraper._categorize_repo("TheAlgorithms/JavaScript", "Algorithms implemented in JavaScript", "JavaScript",
                                   ["algorithms", "algorithm", "data-structures", "education"], "Dev Tools & Libraries")
    assert got == "Learning Resources"


def test_categorize_repo_keeps_the_searched_category_without_other_votes():
    assert scraper._categorize_repo("x/y", "a thing", "", [], "Security & Privacy") == "Security & Privacy"


def test_categorize_repo_ties_fall_back_to_the_description():
    # One own topic (security) vs the searched category (devops): a 1-1 tie,
    # broken by the description's keywords.
    sec = next(t for t, c in scraper._TOPIC_CATEGORIES if c == "Security & Privacy")
    got = scraper._categorize_repo("x/y", "vulnerability scanner", "", [sec], "DevOps & Cloud")
    assert got == scraper._categorize("x/y", "vulnerability scanner", "") == "Security & Privacy"


def test_a_trending_repo_takes_its_category_from_its_topics():
    def tool(source, category, url):
        return {"name": "o/db", "description": "", "url": url, "source": source, "category": category, "score": 9}

    raw = [tool("GitHub Trending", "Dev Tools & Libraries", "https://github.com/O/db"),
           tool("GitHub", "Data & Analytics", "https://github.com/o/db")]
    raw += [dict(tool("GitHub", "Data & Analytics", f"https://github.com/o/{i}"), score=1) for i in range(10)]
    data = scraper.build_data(raw)
    assert [(c["id"], c["tool_count"]) for c in data["categories"]] == [("data", 11)]
    assert data["categories"][0]["tools"][0]["source"] == "GitHub Trending"


def test_score_label_goes_from_thousands_to_millions():
    assert [scraper._score_label(n, "GitHub") for n in (999, 1000, 999_949, 999_950)] == ["⭐ 999", "⭐ 1.0k", "⭐ 999.9k", "⭐ 1.0M"]
