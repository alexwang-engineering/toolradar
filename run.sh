#!/usr/bin/env bash
set -e

cd "$(dirname "${BASH_SOURCE[0]}")"

# The dependencies go into .venv, so the Python of the Mac stays as it is.
if ! .venv/bin/python -c "import requests, bs4, webview" 2>/dev/null; then
  echo "📦 Installing dependencies into .venv..."
  python3 -m venv .venv
  .venv/bin/python -m pip install -q -r requirements.txt
fi

exec .venv/bin/python app.py
