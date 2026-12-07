"""Tests for the moved-aware rules/drawings comparison.

Run:  .venv/bin/python -m unittest discover -s tests -t . -v     (from the tool folder)
"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from openpyxl import Workbook
from openpyxl.worksheet.datavalidation import DataValidation

from docsync.convert import convert
from docsync.diff import _remap_refs, alignment, diff_files, moved_aware_changes

ROWS = [(f"ID-{i:03}", f"Item {i}", f"Description of item {i}", "TextBox" if i % 2 else "Label") for i in range(1, 41)]


def make_xlsx(path: Path, rows=ROWS, dv_ranges: str | None = None, extra: str | None = None) -> Path:
    wb = Workbook()
    ws = wb.active
    ws.title = "Screen"
    ws.append(("ID", "Item", "Description", "Type"))
    for r in rows:
        ws.append(r)
    if extra:
        ws["F2"] = extra
    if dv_ranges:
        dv = DataValidation(type="list", formula1='"Label,TextBox"')
        dv.add(dv_ranges)
        ws.add_data_validation(dv)
    path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(path)
    return path


class TestMovedAware(unittest.TestCase):
    def test_remap_after_deleted_row(self):
        g = lambda r: None if r == 50 else (r if r < 50 else r - 1)  # noqa: E731
        self.assertEqual(_remap_refs("AE49:AE50 AE53:AE62", g), "AE49 AE52:AE61")
        self.assertEqual(_remap_refs("M49:P50", g), "M49:P49")

    def test_remap_with_a_row_inserted_inside_the_range(self):
        """A row deleted and another inserted inside D5:D16: Excel keeps D5:D16 (an insert inside a range widens
        it), so the rule is unchanged. It was reported as removed and added, both lines D5:D16."""
        g = lambda r: None if r == 13 else r if r < 13 else 13 if r == 14 else r  # noqa: E731  (new row 14 inserted)
        self.assertEqual(_remap_refs("D5:D16", g), "D5:D16")
        self.assertEqual(_remap_refs("D5:D8 D11:D16", g), "D5:D8 D11:D16")   # rows 9-10 not in it: kept apart

    def test_rules_unchanged_when_only_rows_move(self):
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            old = make_xlsx(t / "a.xlsx", dv_ranges="D2:D41")
            new = make_xlsx(t / "b.xlsx", rows=ROWS[:9] + ROWS[10:], dv_ranges="D2:D40")   # row 11 deleted
            out = diff_files(old, new)
            self.assertIn("content removed", out)
            self.assertNotIn("rules", out)

    def test_real_rule_change_is_reported(self):
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            old = make_xlsx(t / "a.xlsx", dv_ranges="D2:D41")
            new = make_xlsx(t / "b.xlsx", dv_ranges="D2:D20")
            sa = {s.name: s for s in convert(old, t / "ca")}["Screen"]
            sb = {s.name: s for s in convert(new, t / "cb")}["Screen"]
            removed, added = moved_aware_changes(sa.rules, sb.rules, alignment(sa, sb)[1])
            self.assertEqual(len(removed), 1)
            self.assertEqual(len(added), 1)


if __name__ == "__main__":
    unittest.main()
