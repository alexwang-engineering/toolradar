"""
Input checks for values that reach subprocesses or the filesystem.

The desktop UI passes scraped repository names and URLs back to Python through
the pywebview bridge. Scraped data is untrusted, so every value is validated
here before it becomes a git/pip argument or a path under ~/tools.
"""

import re
from pathlib import Path

TOOLS_DIR = Path.home() / "tools"

# GitHub owner and repository names: letters, digits, '-', '_' and '.'.
_GH_NAME = re.compile(r"^[A-Za-z0-9_.-]{1,100}$")
_GH_URL = re.compile(r"^https?://github\.com/([^/?#]+)/([^/?#]+?)(?:\.git)?/?$")

# PyPI project names (PEP 508 "name"): must start and end with a letter or digit.
_PYPI_NAME = re.compile(r"^[A-Za-z0-9](?:[A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$")


def is_safe_name(name: str) -> bool:
    """A single path segment that cannot escape its parent directory."""
    return bool(isinstance(name, str) and _GH_NAME.match(name)) and name not in (".", "..")


def parse_github_url(url: str) -> tuple[str | None, str | None]:
    """Returns (owner, repo) for a plain github.com repository URL, else (None, None)."""
    if not isinstance(url, str):
        return None, None
    m = _GH_URL.match(url)
    if not m:
        return None, None
    owner, repo = m.group(1), m.group(2)
    if not (is_safe_name(owner) and is_safe_name(repo)):
        return None, None
    return owner, repo


def canonical_clone_url(owner: str, repo: str) -> str:
    """Rebuilds the clone URL from validated parts instead of passing user input to git."""
    return f"https://github.com/{owner}/{repo}.git"


def is_valid_pypi_name(name: str) -> bool:
    """True for a bare project name — rejects options (-r, --index-url), paths and URLs."""
    return bool(isinstance(name, str) and _PYPI_NAME.match(name))


def tool_path(repo: str, base: Path = TOOLS_DIR) -> Path | None:
    """Path of a cloned tool under base, or None if repo is not a safe single segment."""
    return base / repo if is_safe_name(repo) else None


def is_within(path: str, base: Path = TOOLS_DIR) -> bool:
    """True when path resolves to somewhere inside base (symlinks resolved)."""
    try:
        return Path(path).expanduser().resolve().is_relative_to(base.resolve())
    except (OSError, TypeError, ValueError):
        return False
