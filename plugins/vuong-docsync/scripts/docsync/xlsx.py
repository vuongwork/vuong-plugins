"""Opening workbooks: once per file and mode, and fast with many merged cells.

openpyxl, while loading, re-applies the border of every merged range to each of its edge cells
(MergedCellRange.format). With tens of thousands of merges that costs minutes (a design document
with 53,000 merges: 205 s of 247 s) and adds nothing here: Excel already stores each cell's own
border in the file, and that is what the converter and the report read. So it is skipped while
loading. Workbooks are kept for the length of one version (a few files), since the converter, the
comparison and the report all read the same file.
"""
from __future__ import annotations

import contextlib
from collections import OrderedDict
from pathlib import Path

import openpyxl
from openpyxl.worksheet.merge import MergedCellRange

_CACHE: "OrderedDict[tuple, object]" = OrderedDict()
CACHE_SIZE = 4


@contextlib.contextmanager
def _no_merge_format():
    orig = MergedCellRange.format
    MergedCellRange.format = lambda self: None
    try:
        yield
    finally:
        MergedCellRange.format = orig


def load(path: Path, **kw):
    """openpyxl.load_workbook(path, **kw), cached by (file, size, mtime, options). Read only: do not edit."""
    p = Path(path)
    st = p.stat()
    key = (str(p.resolve()), st.st_size, st.st_mtime_ns, tuple(sorted(kw.items())))
    if key in _CACHE:
        _CACHE.move_to_end(key)
        return _CACHE[key]
    with _no_merge_format():
        wb = openpyxl.load_workbook(p, **kw)
    _CACHE[key] = wb
    while len(_CACHE) > CACHE_SIZE:
        _CACHE.popitem(last=False)
    return wb


def stored_rows(ws):
    """The cells the file holds, row by row, in column order. Not ws.iter_rows(): that walks the sheet's declared
    range and creates every cell in it, and a whole-row format declares A1:XFD<n> (16,384 columns): a sheet of
    20,000 cells became 58 million objects (gigabytes). A cell the file does not hold has no value and no style."""
    rows: dict[int, list] = {}
    for (r, _), cell in ws._cells.items():
        rows.setdefault(r, []).append(cell)
    for r in sorted(rows):
        yield sorted(rows[r], key=lambda c: c.column)


_SIDES = ("left", "right", "top", "bottom")


def extent(ws) -> tuple[int, int]:
    """(last row, last column) holding a value or a border, merged ranges included: what is drawn.
    ws.max_row / max_column are the declared range, which a whole-row format stretches to column XFD. A fill alone
    does not stretch it either: a row highlighted in Excel is stored as 16,384 filled cells; drawn, its colour stops
    at the edge of the content, as Excel's window does."""
    r = c = 1
    for (rr, cc), cell in ws._cells.items():
        if rr <= r and cc <= c:
            continue
        if cell.value is not None or (cell.has_style and any(getattr(cell.border, s).style for s in _SIDES)):
            r, c = max(r, rr), max(c, cc)
    for rng in ws.merged_cells.ranges:
        r, c = max(r, rng.max_row), max(c, rng.max_col)
    return r, c
