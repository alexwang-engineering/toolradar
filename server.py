#!/usr/bin/env python3
"""
ToolRadar Server
Serves the web UI from web/ and exposes:
  GET /api/tools    — returns data/tools.json
  GET /api/refresh  — triggers background rescrape
  GET /api/status   — returns scraper status
"""

import http.server
import json
import os
import threading
import time
import webbrowser
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse

import history
import scraper

PORT      = 8742
HOST      = "127.0.0.1"
BASE_DIR  = Path(__file__).parent
DATA_FILE = scraper.DATA_FILE
WEB_DIR   = BASE_DIR / "web"

_lock  = threading.Lock()
_state = {"running": False, "last_error": None}


def collect_in_background() -> bool:
    """Collect a new list and add it to the history. False when one is already running.

    Runs in this process: in the packaged app sys.executable is ToolRadar itself,
    so starting scraper.py with it opened a second window instead.
    """
    with _lock:
        if _state["running"]:
            return False
        _state.update(running=True, last_error=None)

    def _run():
        try:
            scraper.run_scraper()
            history.update(DATA_FILE, DATA_FILE.parent / "history.json")
        except Exception as e:
            _state["last_error"] = str(e)[:300]
        finally:
            _state["running"] = False

    threading.Thread(target=_run, daemon=True).start()
    return True


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(WEB_DIR), **kwargs)

    def do_GET(self):
        path = urlparse(self.path).path
        if not self._is_ours(path):
            self._send_json(403, b'{"error": "only the ToolRadar page may ask"}')
            return
        if   path == "/api/tools":   self._tools()
        elif path == "/api/history": self._history()
        elif path == "/api/refresh": self._refresh()
        elif path == "/api/status":  self._status()
        else:                        super().do_GET()

    def _is_ours(self, path: str) -> bool:
        """Whether the request comes from the page itself.

        Any website open in a browser can send requests to this port. One with a
        name that points at 127.0.0.1 is known by its Host, one that starts a
        collection from elsewhere by Sec-Fetch-Site.
        """
        host = self.headers.get("Host", "").rsplit(":", 1)[0]
        if host not in (HOST, "localhost"):
            return False
        return not path.startswith("/api/") or self.headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin")

    # ── API handlers ──────────────────────────────────────────────────────────

    def _tools(self):
        if DATA_FILE.exists():
            body = DATA_FILE.read_bytes()
        else:
            body = json.dumps({
                "last_updated": None, "total_tools": 0,
                "categories": [], "suggestion_of_the_day": None,
            }).encode()
        self._send_json(200, body)

    def _history(self):
        hist = DATA_FILE.parent / "history.json"
        body = hist.read_bytes() if hist.exists() else b'{"weeks":[]}'
        self._send_json(200, body)

    def _refresh(self):
        started = collect_in_background()
        self._send_json(202 if started else 200,
                        json.dumps({"status": "started" if started else "already_running"}).encode())

    def _status(self):
        self._send_json(200, json.dumps(_state).encode())

    def _send_json(self, code: int, body: bytes):
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass  # silence per-request logs


# ── Helpers ───────────────────────────────────────────────────────────────────

def _needs_update() -> bool:
    if not DATA_FILE.exists():
        return True
    try:
        data = json.loads(DATA_FILE.read_text())
        last = data.get("last_updated")
        if not last:
            return True
        age = (datetime.now() - datetime.fromisoformat(last)).days
        return age >= 7
    except Exception:
        return True


def main():
    print("⚡ ToolRadar")
    print("━" * 40)

    if DATA_FILE.exists():
        data = json.loads(DATA_FILE.read_text())
        last = data.get("last_updated", "")[:10]
        print(f"✅ {data.get('total_tools', 0)} tools loaded  (last updated: {last})")
    else:
        print("📡 No cached data yet — will fetch in the background...")

    if _needs_update():
        print("📡 Data missing or stale — refreshing in the background...\n")

        collect_in_background()

    if not os.environ.get("TOOLRADAR_NO_BROWSER"):
        def _open():
            time.sleep(1.2)
            webbrowser.open(f"http://{HOST}:{PORT}")
        threading.Thread(target=_open, daemon=True).start()

    with http.server.ThreadingHTTPServer((HOST, PORT), Handler) as httpd:
        print(f"\n🚀 Running at http://{HOST}:{PORT}")
        print("   Press Ctrl+C to stop\n")
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\n👋 Stopped")


if __name__ == "__main__":
    main()
