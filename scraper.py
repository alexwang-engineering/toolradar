#!/usr/bin/env python3
"""
ToolRadar Scraper — quality-first edition.
Sources: GitHub Trending, HackerNews Show HN, GitHub Topics (authenticated).
Quality filters: 200+ stars for topic results, 40+ points for HN.
"""

import json
import re
import shutil
import subprocess
import time
import hashlib
from datetime import datetime, timedelta
from pathlib import Path

import requests
from bs4 import BeautifulSoup

from paths import data_dir

DATA_DIR  = data_dir()
DATA_FILE = DATA_DIR / "tools.json"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
    ),
}

# ── Quality thresholds ────────────────────────────────────────────────────────
MIN_GH_TOPIC_STARS = 200   # GitHub Topics results below this are filtered out
MIN_HN_POINTS      = 40    # HN stories below this are ignored
MAX_PER_CAT        = 30    # hard cap on tools shown per category
MIN_TOTAL_TOOLS    = 40    # a list with fewer tools or categories is not saved
MIN_CATEGORIES     = 4
# GitHub allows 30 searches a minute. Without the pause only the first 30 topics
# were collected, so Data & Analytics (last in the list) was missing altogether.
SEARCH_PAUSE       = 2.1   # seconds between searches
RETRY_PAUSE        = 5     # seconds before asking a busy page again
SEARCH_WINDOW      = 61    # seconds to wait once the limit is hit
MIN_CAT_TOOLS      = 10    # categories with fewer tools are hidden

# ── Categories ────────────────────────────────────────────────────────────────
CATEGORIES = {
    "AI & Productivity":       {"icon": "🤖", "color": "#A371F7", "id": "ai"},
    "Dev Tools & Libraries":   {"icon": "🛠",  "color": "#388BFD", "id": "dev"},
    "DevOps & Infrastructure": {"icon": "🚀", "color": "#58A6FF", "id": "devops"},
    "Security & Privacy":      {"icon": "🔐", "color": "#FF7B72", "id": "security"},
    "Data & Analytics":        {"icon": "📊", "color": "#FFA657", "id": "data"},
    "Design & Media":          {"icon": "🎨", "color": "#F78166", "id": "design"},
    "Mobile & Desktop Apps":   {"icon": "📱", "color": "#7EE787", "id": "mobile"},
    "Learning Resources":      {"icon": "📚", "color": "#3FB950", "id": "learn"},
}

# ── Category keyword sets ─────────────────────────────────────────────────────
# Only genuinely specific terms — no generic words that bleed across categories.

_AI = {
    "ai", "gpt", "llm", "machine learning", "neural network", "chatbot", "openai",
    "claude", "gemini", "copilot", "assistant", "generative ai", "language model",
    "diffusion", "rag", "embedding", "vector store", "langchain", "huggingface",
    "transformer", "nlp", "deep learning", "stable diffusion", "prompt engineering",
    "mistral", "ollama", "anthropic", "midjourney", "whisper", "text generation",
    "image generation", "fine-tuning", "finetuning", "ai inference", "groq",
    "local llm", "multimodal", "vision model", "speech recognition", "ai agent",
    "large language", "text-to-image", "text-to-speech",
}
_DEVOPS = {
    "docker", "kubernetes", "k8s", "ci/cd", "cicd", "ansible", "terraform",
    "helm", "prometheus", "grafana", "jenkins", "github actions", "gitlab ci",
    "aws", "gcp", "azure", "cloud", "infrastructure as code", "container",
    "serverless", "devops", "deployment", "orchestration", "nginx", "traefik",
    "caddy", "sre", "observability", "opentelemetry", "argocd", "flux", "gitops",
    "pulumi", "vagrant", "podman", "compose", "swarm", "service mesh", "istio",
    "envoy", "load balancer", "reverse proxy", "homelab", "self-hosted",
}
_SECURITY = {
    "security", "pentest", "penetration testing", "vulnerability", "exploit",
    "malware", "encryption", "cryptography", "authentication", "oauth", "jwt",
    "firewall", "vpn", "privacy", "hacking", "ssh", "tls", "ssl", "certificate",
    "password manager", "2fa", "mfa", "zero trust", "siem", "ids", "ips",
    "ctf", "reverse engineering", "nmap", "osint", "forensics", "threat",
    "phishing", "devsecops", "secret scanning", "waf", "network security",
}
_DATA = {
    "database", "sql", "mysql", "postgres", "postgresql", "sqlite", "mongodb",
    "redis", "elasticsearch", "kafka", "spark", "pandas", "numpy", "analytics",
    "data visualization", "dashboard", "business intelligence", "data warehouse",
    "etl", "data pipeline", "data science", "data engineering", "dbt",
    "snowflake", "bigquery", "clickhouse", "dask", "polars", "apache arrow",
    "parquet", "lakehouse", "delta lake", "time series", "metabase", "superset",
    "airflow", "prefect", "dagster",
}
_DESIGN = {
    "ui", "ux", "design system", "css", "svg", "icon", "figma", "tailwind",
    "animation", "font", "color palette", "theme", "visual design", "graphic",
    "component library", "storybook", "shadcn", "radix", "material ui",
    "chakra", "framer motion", "three.js", "webgl", "shader", "dark mode",
    "pixel art", "generative art", "creative coding",
}
_MOBILE = {
    "android", "ios", "swift", "swiftui", "kotlin", "flutter", "react native",
    "expo", "mobile app", "app store", "play store", "capacitor", "ionic",
    "xamarin", "maui", "tauri", "electron", "nativescript", "pwa",
    "progressive web app", "watchos", "tvos", "jetpack compose",
}
_LEARN = {
    "tutorial", "course", "learn", "guide", "book", "documentation",
    "cheatsheet", "roadmap", "awesome list", "resource", "article",
    "reference", "interview prep", "coding practice", "exercises", "algorithm",
    "data structure", "system design", "reading list", "curriculum",
    "beginner guide", "open textbook",
}

# First match (highest score) wins; order = priority when tied
_PRIORITY = [
    ("Security & Privacy",      _SECURITY),
    ("DevOps & Infrastructure", _DEVOPS),
    ("AI & Productivity",       _AI),
    ("Data & Analytics",        _DATA),
    ("Mobile & Desktop Apps",   _MOBILE),
    ("Design & Media",          _DESIGN),
    ("Learning Resources",      _LEARN),
]


# Whole-word matching: plain substring checks let short keywords such as "ai"
# or "ui" match inside unrelated words ("plain", "build").
_PATTERNS = [
    (cat, [re.compile(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])") for k in kws])
    for cat, kws in _PRIORITY
]


def _categorize(name: str, desc: str, lang: str = "") -> str:
    text = f"{name} {desc} {lang}".lower()
    scores = {cat: sum(1 for p in pats if p.search(text)) for cat, pats in _PATTERNS}
    best = max(scores.values())
    if best == 0:
        return "Dev Tools & Libraries"
    for cat, _ in _PRIORITY:
        if scores[cat] == best:
            return cat
    return "Dev Tools & Libraries"


# GitHub topics searched for tools, each with the category it stands for.
_TOPIC_CATEGORIES = [
    # Dev Tools
    ("command-line-interface",   "Dev Tools & Libraries"),
    ("developer-tools",          "Dev Tools & Libraries"),
    ("vscode-extension",         "Dev Tools & Libraries"),
    ("terminal",                 "Dev Tools & Libraries"),
    ("neovim",                   "Dev Tools & Libraries"),
    ("vim-plugin",               "Dev Tools & Libraries"),
    ("package-manager",          "Dev Tools & Libraries"),
    ("linter",                   "Dev Tools & Libraries"),
    ("testing",                  "Dev Tools & Libraries"),
    ("rest-api",                 "Dev Tools & Libraries"),
    ("cli",                      "Dev Tools & Libraries"),
    # AI
    ("llm",                      "AI & Productivity"),
    ("large-language-model",     "AI & Productivity"),
    ("openai",                   "AI & Productivity"),
    ("langchain",                "AI & Productivity"),
    ("stable-diffusion",         "AI & Productivity"),
    ("rag",                      "AI & Productivity"),
    ("prompt-engineering",       "AI & Productivity"),
    ("ollama",                   "AI & Productivity"),
    ("ai-agent",                 "AI & Productivity"),
    # DevOps
    ("docker",                   "DevOps & Infrastructure"),
    ("kubernetes",               "DevOps & Infrastructure"),
    ("terraform",                "DevOps & Infrastructure"),
    ("ansible",                  "DevOps & Infrastructure"),
    ("self-hosted",              "DevOps & Infrastructure"),
    ("monitoring",               "DevOps & Infrastructure"),
    ("ci-cd",                    "DevOps & Infrastructure"),
    ("observability",            "DevOps & Infrastructure"),
    ("homelab",                  "DevOps & Infrastructure"),
    # Security
    ("security",                 "Security & Privacy"),
    ("penetration-testing",      "Security & Privacy"),
    ("cybersecurity",            "Security & Privacy"),
    ("cryptography",             "Security & Privacy"),
    ("privacy",                  "Security & Privacy"),
    ("osint",                    "Security & Privacy"),
    ("vulnerability-scanner",    "Security & Privacy"),
    ("hacking",                  "Security & Privacy"),
    # Data
    ("database",                 "Data & Analytics"),
    ("data-visualization",       "Data & Analytics"),
    ("data-science",             "Data & Analytics"),
    ("data-engineering",         "Data & Analytics"),
    ("sql",                      "Data & Analytics"),
    ("time-series",              "Data & Analytics"),
    ("apache-kafka",             "Data & Analytics"),
    ("clickhouse",               "Data & Analytics"),
    # Design
    ("design-system",            "Design & Media"),
    ("css-framework",            "Design & Media"),
    ("tailwindcss",              "Design & Media"),
    ("animation",                "Design & Media"),
    ("icons",                    "Design & Media"),
    ("ui-components",            "Design & Media"),
    # Mobile
    ("android",                  "Mobile & Desktop Apps"),
    ("ios",                      "Mobile & Desktop Apps"),
    ("flutter",                  "Mobile & Desktop Apps"),
    ("react-native",             "Mobile & Desktop Apps"),
    ("electron",                 "Mobile & Desktop Apps"),
    ("swiftui",                  "Mobile & Desktop Apps"),
    ("jetpack-compose",          "Mobile & Desktop Apps"),
    # Learning
    ("awesome",                  "Learning Resources"),
    ("roadmap",                  "Learning Resources"),
    ("interview",                "Learning Resources"),
    ("algorithms",               "Learning Resources"),
    ("system-design",            "Learning Resources"),
    ("computer-science",         "Learning Resources"),
]

# More topics that only vote (they are not searched): a repo tagged with them
# is a learning resource whatever topic search found it.
_VOTE_ONLY_TOPICS = {
    t: "Learning Resources"
    for t in ("algorithm", "data-structures", "education", "tutorial", "tutorials",
              "book", "books", "learning", "course", "courses", "interview-questions",
              "leetcode", "cheatsheet", "cheatsheets")
}
_TOPIC_TO_CATEGORY = {**_VOTE_ONLY_TOPICS, **dict(_TOPIC_CATEGORIES)}


def _is_curated_list(name: str, topics=()) -> bool:
    """An "awesome" list: a list of links to other projects, not a tool."""
    repo = name.split("/")[-1].lower()
    return repo.startswith("awesome") or "awesome-list" in topics


def _categorize_repo(name: str, desc: str, lang: str, topics: list, searched_cat: str) -> str:
    """Category for a repo found by topic search.

    The repo's own topics vote (the topic it was found by counts once more),
    so a repo tagged both "cryptography" and "algorithms", "data-structures"
    lands in Learning rather than wherever the first search happened to find
    it. Ties go to the description's keywords, then to the searched topic.
    """
    if _is_curated_list(name, topics):
        return "Learning Resources"
    votes: dict = {}
    for t in topics:
        cat = _TOPIC_TO_CATEGORY.get(t)
        if cat:
            votes[cat] = votes.get(cat, 0) + 1
    votes[searched_cat] = votes.get(searched_cat, 0) + 1
    best = max(votes.values())
    tied = [c for c, v in votes.items() if v == best]
    if len(tied) == 1:
        return tied[0]
    by_words = _categorize(name, desc, lang)
    if by_words in tied:
        return by_words
    return searched_cat if searched_cat in tied else tied[0]


def _score_label(score: int, source: str) -> str:
    if source in ("GitHub Trending", "GitHub"):
        if score >= 999_950:   return f"⭐ {score/1_000_000:.1f}M"
        if score >= 1000:      return f"⭐ {score/1000:.1f}k"
        return f"⭐ {score}"
    if source == "HackerNews":
        return f"▲ {score}"
    return f"⭐ {score}"


# ── GitHub Trending ───────────────────────────────────────────────────────────

def fetch_github_trending() -> list:
    tools, seen = [], set()
    print("  → GitHub Trending...")

    periods = ["weekly", "monthly"]
    langs   = [
        "", "python", "javascript", "typescript", "go", "rust",
        "java", "kotlin", "swift", "c++", "shell", "c#",
    ]

    for period in periods:
        for lang in langs:
            path = f"/{lang}" if lang else ""
            url  = f"https://github.com/trending{path}?since={period}"
            try:
                r = requests.get(url, headers=HEADERS, timeout=15)
                if r.status_code == 429 or r.status_code >= 500:
                    time.sleep(RETRY_PAUSE)
                    r = requests.get(url, headers=HEADERS, timeout=15)
                r.raise_for_status()
                soup = BeautifulSoup(r.text, "html.parser")
                for art in soup.select("article.Box-row"):
                    a = art.select_one("h2 a")
                    if not a:
                        continue
                    repo = a["href"].strip("/")
                    if repo in seen:
                        continue
                    seen.add(repo)

                    desc_el  = art.select_one("p")
                    stars_el = art.select_one('a[href$="stargazers"]')
                    lang_el  = art.select_one('[itemprop="programmingLanguage"]')

                    desc      = (desc_el.text.strip()  if desc_el  else "")
                    repo_lang = (lang_el.text.strip()  if lang_el  else "")
                    stars_raw = (stars_el.text.strip() if stars_el else "0")
                    stars     = int(re.sub(r"[^\d]", "", stars_raw) or "0")

                    tools.append({
                        "id":          f"gh_{repo.replace('/', '_')}",
                        "name":        repo,
                        "description": desc or f"Trending {repo_lang} project",
                        "url":         f"https://github.com/{repo}",
                        "source":      "GitHub Trending",
                        "category":    "Learning Resources" if _is_curated_list(repo) else _categorize(repo, desc, repo_lang),
                        "score":       stars,
                        "score_label": _score_label(stars, "GitHub Trending"),
                        "tags":        [repo_lang] if repo_lang else [],
                        "added":       datetime.now().isoformat(),
                    })
            except Exception as e:
                print(f"    [!] Trending ({period},{lang or 'all'}): {e}")
            time.sleep(0.4)

    print(f"     {len(tools)} repos")
    return tools


# ── HackerNews Show HN ────────────────────────────────────────────────────────

def fetch_hackernews() -> list:
    tools, seen = [], set()
    print("  → HackerNews Show HN...")

    cutoff = int((datetime.now() - timedelta(days=90)).timestamp())

    # Without words to look for, /search puts the most points first. The newest
    # 100 (/search_by_date) reached back three weeks and missed the best posts.
    # Only Show HN posts: people showing something they built. Ask HN and
    # Tell HN are questions and announcements, not tools, so they are left out.
    for tag in ("show_hn",):
        try:
            r = requests.get(
                "https://hn.algolia.com/api/v1/search",
                params={
                    "tags":           f"story,{tag}",
                    "hitsPerPage":    "100",
                    "numericFilters": f"created_at_i>{cutoff},points>{MIN_HN_POINTS}",
                },
                timeout=12,
            )
            r.raise_for_status()
            for h in r.json().get("hits", []):
                oid = h.get("objectID", "")
                if oid in seen:
                    continue
                seen.add(oid)
                title = h.get("title", "").strip()
                if not title or re.match(r"^(Ask|Tell) HN\b", title, flags=re.I):
                    continue
                pts  = h.get("points", 0)
                link = h.get("url") or f"https://news.ycombinator.com/item?id={oid}"
                clean = re.sub(r"^(Show|Launch) HN:\s*", "", title, flags=re.I).strip()
                tools.append({
                    "id":          f"hn_{oid}",
                    "name":        clean or title,
                    "description": f"HackerNews · {pts} points",
                    "url":         link,
                    "source":      "HackerNews",
                    "category":    _categorize(title, title),
                    "score":       pts,
                    "score_label": _score_label(pts, "HackerNews"),
                    "tags":        [],
                    "added":       datetime.now().isoformat(),
                })
        except Exception as e:
            print(f"    [!] HN ({tag}): {e}")
        time.sleep(0.3)

    print(f"     {len(tools)} posts")
    return tools


# ── GitHub Topics (authenticated via gh CLI) ──────────────────────────────────

def _gh_bin() -> str | None:
    gh = shutil.which("gh")
    if gh:
        return gh
    for p in ("/opt/homebrew/bin/gh", "/usr/local/bin/gh"):
        if Path(p).exists():
            return p
    return None


def fetch_github_topics() -> list:
    tools, seen = [], set()
    print("  → GitHub Topics (authenticated)...")

    gh = _gh_bin()
    if not gh:
        print("    [!] gh CLI not found — skipping")
        return []

    def search(topic):
        return subprocess.run(
            [gh, "api",
             f"search/repositories"
             f"?q=topic:{topic}+pushed:>2024-01-01+stars:>{MIN_GH_TOPIC_STARS}"
             f"&sort=stars&order=desc&per_page=12"],
            capture_output=True, text=True, timeout=15,
        )

    for topic, cat in _TOPIC_CATEGORIES:
        try:
            r = search(topic)
            if r.returncode != 0 and "rate limit" in r.stderr.lower():
                time.sleep(SEARCH_WINDOW)
                r = search(topic)
            if r.returncode != 0:
                reason = (r.stderr.strip().splitlines() or ["no reason given"])[0]
                print(f"    [!] Topics ({topic}): {reason}")
                if r.returncode == 4:  # gh is not signed in; every topic would fail
                    break
                time.sleep(SEARCH_PAUSE)
                continue
            for repo in json.loads(r.stdout).get("items", []):
                rid = str(repo.get("id", ""))
                if rid in seen:
                    continue
                seen.add(rid)
                stars = repo.get("stargazers_count", 0)
                lang  = repo.get("language", "") or ""
                tools.append({
                    "id":          f"ghapi_{rid}",
                    "name":        repo.get("full_name", ""),
                    "description": repo.get("description", "") or "",
                    "url":         repo.get("html_url", ""),
                    "source":      "GitHub",
                    "category":    _categorize_repo(repo.get("full_name", ""), repo.get("description", "") or "",
                                                    lang, repo.get("topics", []) or [], cat),
                    "score":       stars,
                    "score_label": _score_label(stars, "GitHub"),
                    "tags":        [lang] if lang else [],
                    "added":       datetime.now().isoformat(),
                })
        except Exception as e:
            print(f"    [!] Topics ({topic}): {e}")
        time.sleep(SEARCH_PAUSE)

    print(f"     {len(tools)} repos")
    return tools


# ── Rank history ──────────────────────────────────────────────────────────────

def _load_prev_ranks() -> tuple[dict, dict]:
    if not DATA_FILE.exists():
        return {}, {}
    try:
        prev = json.loads(DATA_FILE.read_text())
        tool_ranks, cat_ranks = {}, {}
        for cat in prev.get("categories", []):
            cat_ranks[cat["name"]] = cat["rank"]
            for t in cat.get("tools", []):
                tool_ranks[t["url"]] = t["rank"]
        return tool_ranks, cat_ranks
    except Exception:
        return {}, {}


def _rank_change(prev_rank, current_rank) -> int | None:
    if prev_rank is None:
        return None
    return prev_rank - current_rank


# ── Data assembly ─────────────────────────────────────────────────────────────

# Tools left out of the published list. The list is public and part of a
# portfolio, so adult content and offensive kits (phishing, credential
# stealing, malware) are dropped. Matched against the name and description.
_UNSUITABLE = re.compile(
    r"hentai|porn|nsfw|onlyfans|\bxxx\b|\bsex|"
    r"phish|credential[ -]?harvest|keylogger|ransomware|infostealer|"
    r"\bstealer\b|\bbotnet\b|\bddos\b",
    re.IGNORECASE,
)


def _is_unsuitable(tool: dict) -> bool:
    text = f"{tool.get('name', '')} {tool.get('description', '')}"
    return bool(_UNSUITABLE.search(text))


def build_data(raw: list) -> dict:
    prev_tool_ranks, prev_cat_ranks = _load_prev_ranks()

    # Deduplicate by URL (first occurrence wins — trending before topics)
    # A repo in both keeps its place but takes the category from the topic search,
    # which knows the repo's own topics instead of guessing from a sentence.
    by_url: dict = {}
    for t in raw:
        if _is_unsuitable(t):
            continue
        url = t.get("url", "")
        if not url:
            continue
        first = by_url.setdefault(url.lower().rstrip("/"), t)
        if first is not t and t.get("source") == "GitHub":
            first["category"] = t["category"]
    tools = list(by_url.values())

    # Group by category
    grouped: dict = {c: [] for c in CATEGORIES}
    for t in tools:
        cat = t.get("category", "Dev Tools & Libraries")
        grouped.setdefault(cat, []).append(t)

    # Sort, cap, rank, add rank_change
    for lst in grouped.values():
        lst.sort(key=lambda x: x["score"], reverse=True)
        del lst[MAX_PER_CAT:]   # hard cap

    for lst in grouped.values():
        for i, t in enumerate(lst):
            t["rank"]        = i + 1
            t["rank_change"] = _rank_change(prev_tool_ranks.get(t["url"]), i + 1)

    # Rank categories by total engagement; skip thin categories
    cat_totals   = {c: sum(t["score"] for t in lst) for c, lst in grouped.items()}
    ranked_cats  = sorted(
        [c for c, lst in grouped.items() if len(lst) >= MIN_CAT_TOOLS],
        key=cat_totals.get, reverse=True,
    )

    # Daily suggestion — stable per calendar day
    today     = datetime.now().strftime("%Y-%m-%d")
    seed      = int(hashlib.md5(today.encode()).hexdigest(), 16)
    top_tools = [t for lst in grouped.values() for t in lst if t["rank"] <= 3 and t["score"] > 0]
    suggestion = top_tools[seed % len(top_tools)] if top_tools else None

    categories = []
    for pos, cat in enumerate(ranked_cats, 1):
        info = CATEGORIES.get(cat, {"icon": "📦", "color": "#58A6FF", "id": "other"})
        categories.append({
            "id":          info["id"],
            "name":        cat,
            "icon":        info["icon"],
            "color":       info["color"],
            "rank":        pos,
            "rank_change": _rank_change(prev_cat_ranks.get(cat), pos),
            "total_score": cat_totals[cat],
            "tool_count":  len(grouped[cat]),
            "tools":       grouped[cat],
        })

    return {
        "last_updated":          datetime.now().astimezone().isoformat(),
        "next_update":           (datetime.now() + timedelta(days=7)).astimezone().isoformat(),
        "total_tools":           sum(len(c["tools"]) for c in categories),
        "suggestion_of_the_day": suggestion,
        "categories":            categories,
    }


# ── Entry point ───────────────────────────────────────────────────────────────

def run_scraper() -> dict:
    print("🔍 ToolRadar — quality scrape...")
    DATA_DIR.mkdir(parents=True, exist_ok=True)

    raw  = []
    raw += fetch_github_trending()
    raw += fetch_hackernews()
    raw += fetch_github_topics()

    print(f"\n  {len(raw)} items before dedup → filtering and ranking...")
    data = build_data(raw)

    # Offline or with a source down there is next to nothing to show. Keep the
    # list there is instead of replacing it.
    if DATA_FILE.exists() and (data["total_tools"] < MIN_TOTAL_TOOLS or len(data["categories"]) < MIN_CATEGORIES):
        raise RuntimeError(f"Only {data['total_tools']} tools came back, so the last list was kept")

    # Written beside the file and then moved, so nobody reads half a list.
    part = DATA_FILE.with_suffix(".part")
    part.write_text(json.dumps(data, indent=2))
    part.replace(DATA_FILE)

    print(f"\n  ✓ {data['total_tools']} tools saved")
    for cat in data["categories"]:
        print(f"    #{cat['rank']} {cat['icon']} {cat['name']}: {cat['tool_count']} tools")
    print()
    return data


if __name__ == "__main__":
    run_scraper()
