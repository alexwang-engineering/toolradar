"""The pywebview bridge must refuse unsafe input before any subprocess runs."""
import subprocess

import pytest

import app


@pytest.fixture
def no_subprocess(monkeypatch):
    calls = []

    def fake(*args, **kwargs):
        calls.append(args)
        raise AssertionError(f"subprocess should not run: {args}")

    monkeypatch.setattr(subprocess, "run", fake)
    monkeypatch.setattr(subprocess, "Popen", fake)
    return calls


def test_pip_install_rejects_option_injection(no_subprocess):
    result = app.Api().pip_install("--index-url=https://evil.example/simple")
    assert result == {"success": False, "error": "Invalid package name"}


def test_update_repo_rejects_path_traversal(no_subprocess):
    result = app.Api().update_repo("../../.ssh")
    assert result == {"success": False, "error": "Invalid repository name"}


def test_clone_repo_rejects_non_github_urls(no_subprocess):
    assert app.Api().clone_repo("https://evil.example/a/b")["success"] is False


def test_reveal_path_ignores_paths_outside_tools(no_subprocess):
    app.Api().reveal_path("/Applications")


def test_pip_install_passes_a_valid_name_after_double_dash(monkeypatch):
    seen = {}

    def fake_run(cmd, **kwargs):
        seen["cmd"] = cmd
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(subprocess, "run", fake_run)
    assert app.Api().pip_install("requests") == {"success": True}
    assert seen["cmd"] == ["pip3", "install", "--", "requests"]


def test_clone_repo_uses_canonical_url(monkeypatch, tmp_path):
    monkeypatch.setattr(app, "tool_path", lambda repo: tmp_path / repo)
    seen = {}

    def fake_run(cmd, **kwargs):
        seen["cmd"] = cmd
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(subprocess, "run", fake_run)
    result = app.Api().clone_repo("https://github.com/psf/requests/")
    assert result["success"] is True
    assert seen["cmd"][:4] == ["git", "clone", "--depth=1", "--"]
    assert seen["cmd"][4] == "https://github.com/psf/requests.git"


URL = "https://github.com/o/r"


def _state(monkeypatch, tmp_path, star, watch):
    """check_repo_state() with gh answering (exit code, stdout, stderr)."""
    monkeypatch.setattr(app, "tool_path", lambda repo: tmp_path / repo)
    monkeypatch.setattr(app.Api, "_gh", lambda self, args, timeout=8: star if "starred" in args[1] else watch)
    return app.Api().check_repo_state(URL)


@pytest.mark.parametrize("answer, watching", [
    ('{"subscribed":true,"ignored":false}', True), ('{"subscribed": true}', True),
    ('{"subscribed":false}', False), ("", False)])
def test_watching_is_read_from_any_json_spacing(monkeypatch, tmp_path, answer, watching):
    assert _state(monkeypatch, tmp_path, (0, "", ""), (0, answer, ""))["watching"] is watching


@pytest.mark.parametrize("code, available", [(0, True), (1, True), (4, False), (-2, False)])
def test_star_and_watch_need_a_signed_in_gh(monkeypatch, tmp_path, code, available):
    assert _state(monkeypatch, tmp_path, (code, "", ""), (code, "", ""))["gh_available"] is available


@pytest.mark.parametrize("origin, ours", [
    ("https://github.com/o/r.git", True), ("git@github.com:O/r.git", True), ("https://github.com/other/r.git", False)])
def test_a_folder_with_another_repo_of_the_same_name_is_not_ours(monkeypatch, tmp_path, origin, ours):
    subprocess.run(["git", "init", "-q", str(tmp_path / "r")], check=True)
    subprocess.run(["git", "-C", str(tmp_path / "r"), "remote", "add", "origin", origin], check=True)
    assert _state(monkeypatch, tmp_path, (0, "", ""), (0, "", ""))["cloned"] is ours
    assert app.Api().clone_repo(URL)["success"] is ours


def test_a_plain_folder_is_not_a_clone(monkeypatch, tmp_path):
    (tmp_path / "r").mkdir()
    assert _state(monkeypatch, tmp_path, (0, "", ""), (0, "", ""))["cloned"] is False


def test_git_never_waits_for_a_password_or_merges(monkeypatch, tmp_path):
    monkeypatch.setattr(app, "tool_path", lambda repo: tmp_path / repo)
    calls = []

    def fake_run(cmd, **kw):
        calls.append((cmd, kw["env"]["GIT_TERMINAL_PROMPT"]))
        return subprocess.CompletedProcess(cmd, 0, "", "")

    monkeypatch.setattr(subprocess, "run", fake_run)
    assert app.Api().clone_repo(URL)["success"]
    (tmp_path / "r").mkdir()
    assert app.Api().update_repo("r")["success"]
    assert [quiet for _, quiet in calls] == ["0", "0"]
    assert calls[1][0] == ["git", "pull", "--ff-only"]
