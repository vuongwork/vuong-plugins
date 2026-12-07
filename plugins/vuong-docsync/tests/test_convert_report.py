"""Converter (xlsx -> text the AI reads) and HTML report: what each kind of cell becomes."""
from __future__ import annotations

import datetime
import re
import tempfile
import unittest
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Font, PatternFill

from docsync.convert import convert
from docsync.report import build_items, build_report


def make(path: Path, name="Login", deleted=False) -> Path:
    wb = Workbook()
    ws = wb.active
    ws.title = "Spec"
    ws["A1"], ws["B1"] = "No", "Name"
    ws.merge_cells("B1:D1")
    ws["A2"], ws["B2"] = 1, name
    ws["B2"].fill = PatternFill("solid", fgColor="FFFF00")
    ws["A3"], ws["B3"] = 2, "Hidden row"
    ws.row_dimensions[3].hidden = True
    ws["A4"], ws["B4"] = 3, datetime.date(2026, 12, 5)
    ws["B4"].number_format = "d/mmm/yy"
    ws["A5"], ws["B5"], ws["C5"] = 4, "=A5*2", "bold"
    ws["C5"].font = Font(bold=True)
    if not deleted:
        ws["A6"], ws["B6"] = 5, "noted"
        ws["B6"].comment = Comment("check this", "me")
    old = wb.create_sheet("Old")
    old["A1"] = "x"
    old.sheet_state = "hidden"
    wb.save(path)
    return path


class TestConvert(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.sheets = {s.name: s for s in convert(make(self.t / "a.xlsx"), self.t / "out")}
        self.lines = {r.number: r.line() for r in self.sheets["Spec"].rows}

    def test_cells(self):
        self.assertEqual(self.lines[1], "A: No | B-D: Name")                      # merged range
        self.assertEqual(self.lines[2], "A: 1 | B: Login  {fill:#FFFF00}")         # fill
        self.assertEqual(self.lines[3], "#row: hidden | A: 2 | B: Hidden row")     # hidden row
        self.assertEqual(self.lines[4], "A: 3 | B: 5/Dec/26  {value:2026-12-05}")  # shown as Excel shows it
        self.assertIn("B: =A5*2", self.lines[5])                                   # formula kept
        self.assertIn("C: bold  {bold}", self.lines[5])
        self.assertEqual(self.lines[6], "A: 5 | B: noted  [note: me: check this]")        # comment

    def test_sheets_and_files(self):
        self.assertEqual(self.sheets["Old"].state, "hidden")
        self.assertTrue((self.t / "out" / "cells" / "Spec.txt").exists())
        self.assertIn("B: Login", (self.t / "out" / "cells" / "Spec.txt").read_text(encoding="utf-8"))


class TestReport(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.a = make(self.t / "a.xlsx")
        self.b = make(self.t / "b.xlsx", name="Login screen", deleted=True)

    def test_items(self):
        sa = {s.name: s for s in convert(self.a, self.t / "ca")}["Spec"]
        sb = {s.name: s for s in convert(self.b, self.t / "cb")}["Spec"]
        titles = [it["title"] for it in build_items(sa, sb)[0]]
        self.assertIn("Sửa B2", titles)
        self.assertTrue(any(t.startswith("Dòng 6 (bản cũ) bị xóa") for t in titles), titles)

    def test_html_shows_values_like_excel(self):
        html = build_report(self.a, self.b, "Spec test", {"author": "someone", "warnings": ["a note"]})
        text = re.sub(r"<script.*?</script>|<style.*?</style>", "", html, flags=re.S)
        self.assertIn("Login screen", text)
        self.assertIn("5/Dec/26", text)
        self.assertNotIn("{value:", text)       # DESIGN.md §3: storage tokens never shown
        self.assertNotIn("{fill:", text)
        self.assertIn("Ghi chú đồng bộ", text)   # sync warnings reach the report

    def test_new_document_report(self):
        html = build_report(None, self.a, "New", {})
        self.assertIn("Version đầu tiên", html)


if __name__ == "__main__":
    unittest.main()
