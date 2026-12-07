"""The speed-ups must not change what is mirrored: the sheet cache, sheets with whole-row formats."""
from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest import mock

from docsync import sheetcache
from tests.sample import save
from tests.scenarios import base

DOCS = ["BD/(SCR001) Login", "DD/(PGM002) Export"]


class TestSpeed(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        # an empty cache: here (settings.STATE_DIR) and in the worker processes (they read the environment)
        self.home = [mock.patch.dict(os.environ, {"DOCSYNC_HOME": str(self.t / "home")}),
                     mock.patch("docsync.settings.STATE_DIR", self.t / "home")]
        for p in self.home:
            p.start()
        self.src = self.t / "src"
        self.rows = {d: base(20, seed=k + 1) for k, d in enumerate(DOCS)}
        for d in DOCS:
            save(self.src, d, self.rows[d], "author0")

    def tearDown(self):
        for p in self.home:
            p.stop()
        shutil.rmtree(self.t)

    def test_sheet_cache_is_used(self):
        path = self.src / f"{DOCS[0]}.xlsx"
        first = sheetcache.sheets_of(path)
        with mock.patch("docsync.convert.convert", side_effect=AssertionError("converted again")):
            again = sheetcache.sheets_of(path)
        self.assertEqual([s.rows for s in first], [s.rows for s in again])


class TestWholeRowFormat(unittest.TestCase):
    """A row highlighted in Excel is stored as 16,384 filled cells (A:XFD): converting it walked 58 million cells."""

    def setUp(self):
        from openpyxl import Workbook
        from openpyxl.styles import PatternFill
        self.t = Path(tempfile.mkdtemp())
        wb = Workbook(); ws = wb.active
        ws["A1"], ws["B2"] = "ID", "value"
        fill = PatternFill("solid", fgColor="FFFF00")
        for c in range(1, 16385):
            ws.cell(4, c).fill = fill
        ws.cell(20, 3).value = None
        self.path = self.t / "x.xlsx"
        wb.save(self.path)

    def tearDown(self):
        shutil.rmtree(self.t)

    def test_extent_ignores_the_fill_and_the_declared_range(self):
        from docsync.xlsx import extent, load
        ws = load(self.path).active
        self.assertEqual(ws.max_column, 16384)
        self.assertEqual(extent(ws), (2, 2))

    def test_convert_does_not_create_the_declared_range(self):
        from docsync.convert import convert
        from docsync.xlsx import load
        sheets = convert(self.path, self.t / "out")
        self.assertLess(len(load(self.path).active._cells), 16400)          # nothing created beyond the file
        self.assertIn("∅ {fill:#FFFF00}", " ".join(c.text for r in sheets[0].rows for c in r.cells))


if __name__ == "__main__":
    unittest.main()
