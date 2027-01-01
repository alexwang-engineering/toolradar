# ToolRadar

![Status: Active Development](https://img.shields.io/badge/status-active_development-blue.svg)
[![CI](https://github.com/alexwang-engineering/toolradar/actions/workflows/ci.yml/badge.svg)](https://github.com/alexwang-engineering/toolradar/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

> 🚧 **Work in progress** — under active development, not feature-complete.
> Feedback and review are welcome via GitHub issues.

A local tool/resource discovery app. Scrapes GitHub Trending, GitHub Topics and Hacker News (Show HN), then ranks and categorizes what it finds. The desktop app collects when you ask; the web page collects twice a week.

## Try it in your browser

**https://alexwang-engineering.github.io/toolradar/**

This is the same frontend as the desktop app, published by the
`Web page` workflow. Every Monday and Thursday the workflow runs the scraper and
republishes the page, so the list stays current without anyone touching it.
If a scrape fails or comes back nearly empty, `tools/check_results.py` keeps
the last good results instead of publishing a blank page. The hosted page has
no server behind it, so the on-demand Refresh button is only in the desktop app.

To hear about new tools without opening the page, add
**https://alexwang-engineering.github.io/toolradar/feed.xml** to a feed reader.
`feed.py` writes it from the saved history when the page is published: one
entry per collection, listing the tools that were in none of the earlier ones.

## A tour

Real screenshots of the [web version](https://alexwang-engineering.github.io/toolradar/)
with the collection of 1 January 2027 (240 tools). The list changes every
Monday and Thursday, so the page you open will show different tools.

### The radar

Each dot is a tool. Its sector is its category and its distance from the centre
is its stars or points on a log scale. A ring marks a tool that climbed since
the previous collection, and a short line shows where it was before. On the
right: a pick of the day, the tools that climbed most, those that gained the
most stars, and the new ones. After a longer break, new means since your last visit.

![The radar with eight category sectors, 240 tools as coloured dots, and on the right the pick of the day and the list of tools climbing since 24 December](docs/screenshots/radar.jpg)

Hovering a row lights its dot, and hovering a dot lights its row:

![Hovering OpenHands/OpenHands in the list lights its dot on the radar with a label "OpenHands/OpenHands 96.8k stars"](docs/screenshots/hover.jpg)

### One category at a time

Choosing a sector opens it into a wide fan with names on the largest tools, and
the list on the right becomes that category. It can be ordered by stars, climb,
gain or name, and downloaded as CSV:

![The Data & Analytics sector opened as a fan, names on the biggest tools, and the category's 30 tools ranked on the right](docs/screenshots/category.jpg)

Language chips filter the radar and the list together, inside a category too.
The search box takes several words:

![Python selected: 53 matches across every category, with the other dots faded on the radar](docs/screenshots/language.jpg)

### A tool

<img src="docs/screenshots/tool-panel.jpg" width="340" align="right" alt="The tool panel for stablyai/orca: 228.7k stars, 18.9k more than before, language TypeScript, rank 5 in its category, a small chart of stars, buttons to compare, save and copy a link, install commands and Open on GitHub">

Opening a tool shows its stars, language, rank in its category and how far it
moved since the previous collection, with its stars over the saved collections.
Previous and Next go through the list.
Saved tools stay in this browser. Up to three tools can be compared side by side. The clone command and guessed
install commands can be copied; the desktop app adds "On this Mac" buttons
(clone, star, watch, open in GitHub Desktop).

The address keeps the current view (category, language, search, week,
comparison, open tool), so a link opens exactly what you were looking at, and
the browser's Back button closes a tool or a category.

<br clear="right">

### On a phone

<img src="docs/screenshots/phone.jpg" width="300" alt="ToolRadar on a phone: the title, the week slider and a smaller radar with short sector names">

The layout stacks into one column, and the sector names shorten to fit. In an open category a tap beside a dot opens the
nearest tool.


## Highlights

- Collects from four source families, then normalises, deduplicates and ranks
  the results by engagement.
- Groups tools into eight practical categories for faster discovery.
- Serves cached results immediately while a refresh runs in the background.
- Packages the local server and frontend into a standalone macOS window with
  `pywebview` and PyInstaller.
- Uses an original, code-generated radar icon; `make_icon.py` reproducibly
  builds every macOS icon size without external artwork or machine-specific
  paths.

## How it works

- `scraper.py` — multi-source scraper. Pulls GitHub Trending (by language/timeframe), GitHub Topics and HN Algolia search (Show HN posts from the last 90 days; Ask HN and Tell HN are questions, not tools, so they are skipped), then deduplicates and ranks results by an engagement score. A tool's category comes from its own GitHub topics (the topic it was found by gets one extra vote; ties go to keywords in its description), and curated `awesome-*` lists always go to Learning Resources.
- `server.py` — serves the frontend from `web/` and exposes a small JSON API:
  - `GET /api/tools` — returns `data/tools.json` (the current scrape/ranking output)
  - `GET /api/refresh` — triggers a background rescrape
  - `GET /api/status` — scraper status
- `app.py` — wraps the server in a native macOS window via `pywebview`, so it runs as a standalone desktop app instead of "open a browser tab." External tool links open in an in-app child window.
- `web/` — frontend (`index.html`, `styles.css`, `app.js`). A radar shows every tool as a dot: its sector is its category and its distance from the centre is its stars or points on a log scale. Fonts (Fira Sans, Source Serif 4, SIL Open Font License) are bundled in `web/fonts/` so the app works offline. Interactions:
  - hovering a list row lights its dot and the other way round;
  - choosing a sector opens it into a wide fan with names on the largest tools;
  - a sweep line lights the dots on first load (skipped when the system asks for reduced motion);
  - trails show where each tool was in the previous collection, and a ring marks tools that climbed;
  - a week slider (with Play) steps through up to 12 saved collections;
  - language chips filter the radar and the list;
  - up to three tools can be compared side by side, with their stars over time;
  - the radar works from the keyboard (arrow keys, Enter, Escape) and announces each tool to screen readers;
  - `/` jumps to search and Escape clears it; a skip link goes straight to the list, and while a tool or comparison is open the page behind it is inert, so Tab stays inside;
  - tools that are new since the previous collection get their own list in the overview, and a "new" label in every list;
  - the address keeps the current view (category, language, search, week, comparison, open tool), so a link opens the same view.
- `feed.py` — writes `feed.xml`, an Atom feed with one entry per weekly collection listing its new tools (hosted page only).
- `paths.py` — where the data is kept: `data/` when run from the source, `~/Library/Application Support/ToolRadar` in the packaged app.
- `history.py` — keeps one snapshot per ISO week (the last 12) in `data/history.json`, used by the trails and the week slider. The desktop app updates it after each successful collection; the web workflow updates it after each fresh weekly collection.
- `data/tools.json` — the scraped + ranked output. Collecting takes about four minutes, because GitHub allows 30 searches a minute. Auto-refreshes if older than 7 days.

Results are grouped into categories (Dev Tools & Libraries, AI & Productivity, Learning Resources, Design & Media, DevOps & Infrastructure, Data & Analytics, Security & Privacy, Mobile & Desktop Apps), ranked by total engagement within each category.

## Run locally

```bash
./run.sh
```

The first run installs the Python dependencies (`requests`, `bs4`, `webview`)
into `.venv`; then it launches `app.py`. The server listens only on `127.0.0.1:8742`, so it is
not exposed to other machines on the network.

## Build a standalone app

```bash
pyinstaller ToolRadar.spec
```

## Verify

```bash
python -m pip install -r requirements-dev.txt
python -m compileall -q app.py safety.py scraper.py server.py make_icon.py tools
python -m json.tool data/tools.json > /dev/null
python -m pytest -q
(cd tools/a11y && npm ci && node behaviour.mjs)   # the page in Chromium, with a made-up list
```

GitHub Actions runs these offline checks on every push and pull request. The
pytest suite covers categorisation, scoring and ranking in the scraper, data
freshness in the server, and the input checks in `safety.py` that stop scraped
names and URLs from being used for option injection (`pip install --index-url=…`)
or path traversal (`~/tools/../..`) before any `git`, `pip` or `open` call. Live
source scraping is deliberately excluded from CI because upstream sites and
network conditions are not deterministic.

## License

Licensed under the [Apache License 2.0](LICENSE).
