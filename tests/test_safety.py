from pathlib import Path

import pytest

from safety import (
    canonical_clone_url,
    is_valid_pypi_name,
    is_within,
    parse_github_url,
    tool_path,
)


@pytest.mark.parametrize("url, expected", [
    ("https://github.com/psf/requests", ("psf", "requests")),
    ("https://github.com/psf/requests.git", ("psf", "requests")),
    ("http://github.com/a-b/c.d_e/", ("a-b", "c.d_e")),
])
def test_parse_github_url_accepts_repo_urls(url, expected):
    assert parse_github_url(url) == expected


@pytest.mark.parametrize("url", [
    "https://github.com/psf/requests/issues",
    "https://evil.example/github.com/a/b",
    "https://github.com/a/..",
    "https://github.com/../b",
    "https://github.com/a/b;rm -rf ~",
    "file:///etc/passwd",
    "",
    None,
])
def test_parse_github_url_rejects_everything_else(url):
    assert parse_github_url(url) == (None, None)


def test_clone_url_is_rebuilt_from_validated_parts():
    assert canonical_clone_url("psf", "requests") == "https://github.com/psf/requests.git"


@pytest.mark.parametrize("name", ["requests", "beautifulsoup4", "zope.interface", "my-pkg_2"])
def test_valid_pypi_names(name):
    assert is_valid_pypi_name(name)


@pytest.mark.parametrize("name", [
    "-r", "--index-url=https://evil", "-e.", "../pkg", "pkg/../../x",
    "git+https://github.com/a/b", "pkg==1.0", "pkg;rm", "", "-", None,
])
def test_invalid_pypi_names_are_rejected(name):
    assert not is_valid_pypi_name(name)


def test_tool_path_stays_inside_base(tmp_path):
    assert tool_path("requests", base=tmp_path) == tmp_path / "requests"
    for bad in ("..", ".", "../x", "a/b", ""):
        assert tool_path(bad, base=tmp_path) is None


def test_is_within(tmp_path):
    inside = tmp_path / "repo"
    inside.mkdir()
    assert is_within(str(inside), base=tmp_path)
    assert not is_within(str(tmp_path / ".." / "elsewhere"), base=tmp_path)
    assert not is_within("/etc", base=tmp_path)

    link = tmp_path / "link"
    link.symlink_to(Path("/"))
    assert not is_within(str(link), base=tmp_path)
