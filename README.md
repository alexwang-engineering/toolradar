# ToolRadar

![Status: Active Development](https://img.shields.io/badge/status-active_development-blue.svg)
[![CI](https://github.com/alexwang-engineering/toolradar/actions/workflows/ci.yml/badge.svg)](https://github.com/alexwang-engineering/toolradar/actions/workflows/ci.yml)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)

> 🚧 **Work in progress** — under active development, not feature-complete.
> Feedback and review are welcome via GitHub issues.

A local tool/resource discovery app. Scrapes GitHub Trending, GitHub Topics, HackerNews (Show HN/Ask HN), and Dev.to weekly, then ranks and categorizes what it finds.

## Try it in your browser

**https://alexwang-engineering.github.io/toolradar/**

This is the same frontend as the desktop app, published by the
`Web page` workflow. Every Monday the workflow runs the scraper and
republishes the page, so the list stays current without anyone touching it.
If a scrape fails or comes back nearly empty, `tools/check_results.py` keeps
the last good results instead of publishing a blank page. The hosted page has
no server behind it, so the on-demand Refresh button is only in the desktop app.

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

- `scraper.py` — multi-source scraper. Pulls GitHub Trending (by language/timeframe), GitHub Topics, HN Algolia search, and Dev.to, then deduplicates and ranks results by an engagement score.
- `server.py` — serves the frontend from `web/` and exposes a small JSON API:
  - `GET /api/tools` — returns `data/tools.json` (the current scrape/ranking output)
  - `GET /api/refresh` — triggers a background rescrape
  - `GET /api/status` — scraper status
- `app.py` — wraps the server in a native macOS window via `pywebview`, so it runs as a standalone desktop app instead of "open a browser tab." External tool links open in an in-app child window.
- `web/` — frontend (`index.html`, `styles.css`, `app.js`). A radar shows every tool as a dot: its sector is its category and its distance from the centre is its stars or points on a log scale; a ring marks tools that climbed this week. Choosing a sector lists that category; search highlights matching dots; a drawer shows a tool's details, install commands and, in the desktop app, clone, star and watch actions. Fonts (Fira Sans, Source Serif 4, SIL Open Font License) are bundled in `web/fonts/` so the app works offline.
- `data/tools.json` — the scraped + ranked output; auto-refreshes if older than 7 days.

Results are grouped into categories (Dev Tools & Libraries, AI & Productivity, Learning Resources, Design & Media, DevOps & Infrastructure, Data & Analytics, Security & Privacy, Mobile & Desktop Apps), ranked by total engagement within each category.

## Run locally

```bash
./run.sh
```

This installs Python dependencies (`requests`, `bs4`, `webview`) if missing,
then launches `app.py`. The server listens only on `127.0.0.1:8742`, so it is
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
