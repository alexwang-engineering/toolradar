import http.client
import json
import threading
import time
from datetime import datetime, timedelta

import pytest

import server


def _write(tmp_path, monkeypatch, payload):
    f = tmp_path / "tools.json"
    f.write_text(payload)
    monkeypatch.setattr(server, "DATA_FILE", f)


def test_needs_update_when_missing(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "DATA_FILE", tmp_path / "none.json")
    assert server._needs_update()


def test_needs_update_by_age(tmp_path, monkeypatch):
    fresh = (datetime.now() - timedelta(days=2)).isoformat()
    _write(tmp_path, monkeypatch, json.dumps({"last_updated": fresh}))
    assert not server._needs_update()
    stale = (datetime.now() - timedelta(days=8)).isoformat()
    _write(tmp_path, monkeypatch, json.dumps({"last_updated": stale}))
    assert server._needs_update()


def test_needs_update_on_corrupt_file(tmp_path, monkeypatch):
    _write(tmp_path, monkeypatch, "{not json")
    assert server._needs_update()


def _wait():
    for _ in range(200):
        if not server._state["running"]:
            return
        time.sleep(0.01)
    raise AssertionError("the collection never finished")


def test_a_collection_is_added_to_the_history(tmp_path, monkeypatch):
    _write(tmp_path, monkeypatch, "{}")
    monkeypatch.setattr(server.scraper, "run_scraper", lambda: server.DATA_FILE.write_text(json.dumps(
        {"last_updated": "2026-12-31T13:00:00", "categories": []})))
    assert server.collect_in_background()
    _wait()
    assert server._state["last_error"] is None
    assert [w["week"] for w in json.loads((tmp_path / "history.json").read_text())["weeks"]] == ["2026-W53"]


def test_only_one_collection_runs_and_its_error_is_kept(tmp_path, monkeypatch):
    _write(tmp_path, monkeypatch, "{}")
    go = threading.Event()

    def fail():
        go.wait(2)
        raise RuntimeError("no network")

    monkeypatch.setattr(server.scraper, "run_scraper", fail)
    assert server.collect_in_background()
    assert not server.collect_in_background()
    go.set()
    _wait()
    assert server._state["last_error"] == "no network"


@pytest.fixture
def ask(tmp_path, monkeypatch):
    """Sends a request to a running server and returns the status and the body."""
    _write(tmp_path, monkeypatch, '{"total_tools": 3}')
    monkeypatch.setattr(server, "collect_in_background", lambda: True)
    httpd = server.http.server.ThreadingHTTPServer((server.HOST, 0), server.Handler)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()

    def send(path, **headers):
        c = http.client.HTTPConnection(server.HOST, httpd.server_port, timeout=5)
        c.request("GET", path, headers={k.replace("_", "-"): v for k, v in headers.items()})
        r = c.getresponse()
        return r.status, r.read()

    yield send
    httpd.shutdown()
    httpd.server_close()


def test_the_page_and_its_requests_are_answered(ask):
    assert ask("/")[0] == 200
    assert ask("/api/tools", Sec_Fetch_Site="same-origin") == (200, b'{"total_tools": 3}')
    assert ask("/api/refresh")[0] == 202


def test_other_websites_cannot_use_the_server(ask):
    assert ask("/api/refresh", Sec_Fetch_Site="cross-site")[0] == 403
    assert ask("/api/tools", Host="evil.example:8742")[0] == 403


def test_damaged_files_read_as_empty_ones(ask, tmp_path):
    (tmp_path / "tools.json").write_text('{"half a li')
    (tmp_path / "history.json").write_text("[]")
    assert json.loads(ask("/api/tools")[1])["categories"] == []
    assert json.loads(ask("/api/history")[1]) == {"weeks": []}


def test_the_age_is_right_with_and_without_a_time_zone(tmp_path, monkeypatch):
    for days, old in ((6, False), (8, True)):
        when = datetime.now() - timedelta(days=days)
        for stamp in (when.isoformat(), when.astimezone().isoformat()):
            _write(tmp_path, monkeypatch, json.dumps({"last_updated": stamp}))
            assert server._needs_update() is old, stamp
