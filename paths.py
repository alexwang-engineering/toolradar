"""Where the collected list lives."""
import shutil
import sys
from pathlib import Path

BUNDLED = Path(__file__).parent / "data"
SUPPORT = Path.home() / "Library" / "Application Support" / "ToolRadar"


def data_dir(frozen: bool | None = None, support: Path = SUPPORT, bundled: Path = BUNDLED) -> Path:
    """data/ beside the code; for the packaged app a folder of its own.

    Writing inside ToolRadar.app breaks its signature, fails when the app is in a
    folder the user cannot write to, and loses the history with every update.
    """
    if not (getattr(sys, "frozen", False) if frozen is None else frozen):
        return bundled
    support.mkdir(parents=True, exist_ok=True)
    for name in ("tools.json", "history.json"):
        if not (support / name).exists() and (bundled / name).exists():
            shutil.copyfile(bundled / name, support / name)
    return support
