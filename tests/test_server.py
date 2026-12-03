import json
from datetime import datetime, timedelta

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
