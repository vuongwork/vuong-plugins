"""Converted sheets kept between runs: a version is converted once, not again as "the old side" of the next diff.

A sync converts the new version into the mirror; the next sync of that document needs the same version as the old
side of its comparison, and `docs view` needs both sides again. Converting is the slow step (a 2.5-million-cell
workbook: ~30 s), reading the cached result back takes milliseconds.

Key: the file's bytes + the code that produced the sheets (convert, numfmt, xlsx), so a new converter never reuses
an old result. Only conversions without render.pdf are cached: that is what the comparison uses.
Folder: STATE_DIR/sheets/, pruned to MAX_BYTES (least recently used first). Every failure to read or write the cache
falls back to converting: the cache can be deleted at any time.
"""
from __future__ import annotations

import hashlib
import os
import pickle
import tempfile
from functools import lru_cache
from pathlib import Path

MAX_BYTES = 1 << 30
_CODE = ("convert.py", "numfmt.py", "xlsx.py", "sheetcache.py")


@lru_cache(maxsize=1)
def _code_hash() -> str:
    here = Path(__file__).parent
    h = hashlib.sha1()
    for name in _CODE:
        h.update((here / name).read_bytes())
    return h.hexdigest()


def _folder() -> Path:
    from .settings import STATE_DIR
    return STATE_DIR / "sheets"


def _key(data: bytes) -> str:
    return hashlib.sha1(_code_hash().encode() + data).hexdigest()


def has(data: bytes) -> bool:
    return (_folder() / f"{_key(data)}.pkl").is_file()


def get(data: bytes) -> list | None:
    f = _folder() / f"{_key(data)}.pkl"
    try:
        sheets = pickle.loads(f.read_bytes())
        os.utime(f)                    # recently used: pruned last
        return sheets
    except (OSError, pickle.PickleError, EOFError, AttributeError, ImportError):
        return None


def put(data: bytes, sheets: list) -> None:
    folder = _folder()
    try:
        folder.mkdir(parents=True, exist_ok=True)
        tmp = folder / f".{os.getpid()}.tmp"
        tmp.write_bytes(pickle.dumps(sheets, protocol=pickle.HIGHEST_PROTOCOL))
        tmp.replace(folder / f"{_key(data)}.pkl")
        _prune(folder)
    except OSError:
        pass


def _prune(folder: Path) -> None:
    files = sorted(folder.glob("*.pkl"), key=lambda p: p.stat().st_mtime, reverse=True)
    total = 0
    for f in files:
        total += f.stat().st_size
        if total > MAX_BYTES:
            f.unlink(missing_ok=True)


def sheets_of(path: Path, data: bytes | None = None) -> list:
    """The converted sheets of a workbook (no render.pdf): from the cache, else converted now and cached."""
    from .convert import convert
    data = Path(path).read_bytes() if data is None else data
    if (hit := get(data)) is not None:
        return hit
    with tempfile.TemporaryDirectory() as t:
        sheets = convert(Path(path), Path(t) / "out")
    put(data, sheets)
    return sheets
