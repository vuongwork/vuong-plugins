"""Row matching: every scenario of tests/scenarios.py must keep its accuracy floor.

Scoreboard:  .venv/bin/python -m tests.scenarios
"""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from docsync.convert import convert
from docsync.diff import counter_columns, diff_files, key_column
from docsync.report import build_items
from tests.scenarios import SCENARIOS, base, renumber, score, write

FLOOR: dict[str, float] = {}     # scenario -> least accuracy, when below 100% is accepted


class TestScenarios(unittest.TestCase):
    def test_each_scenario(self):
        for name in SCENARIOS:
            with self.subTest(name):
                ok, n, bad = score(name)
                self.assertGreaterEqual(ok / n, FLOOR.get(name, 1.0), bad[:3])


class TestColumns(unittest.TestCase):
    def _sheets(self, old, new):
        t = Path(tempfile.mkdtemp())
        return convert(write(old, t / "a.xlsx"), t / "ca")[0], convert(write(new, t / "b.xlsx"), t / "cb")[0]

    def test_counter_and_key_found_from_values(self):
        o = base()
        sa, sb = self._sheets(o, o)
        self.assertEqual(counter_columns(sa, sb), frozenset({"A"}))
        self.assertEqual(key_column(sa, sb, counter_columns(sa, sb)), "B")

    def test_no_key_when_values_repeat(self):
        o = [[i, "same", f"text {i % 3}", "x", "y", "z"] for i in range(1, 20)]
        sa, sb = self._sheets(o, o)
        self.assertIsNone(key_column(sa, sb, counter_columns(sa, sb)))


class TestOutput(unittest.TestCase):
    def test_delete_with_renumbering_is_one_removal(self):
        o = base(); n = renumber([list(r) for r in o]); del n[15]; renumber(n)
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            out = diff_files(write(o, t / "a.xlsx"), write(n, t / "b.xlsx"))
        self.assertEqual(out.count("(content removed)"), 1)
        self.assertNotIn("(new content)", out)

    def test_removed_row_among_blank_rows_stays_in_place(self):
        """A row deleted from a run of blank rows is shown where it was, not before the next row with
        content (a deleted row 16 once showed between rows 33 and 34)."""
        blank = [[None]] * 6
        old = [["Head"]] + blank + [["gone"]] + blank * 2 + [["Next"]]       # rows 2, 9 and 22 (row 1: header)
        new = [["Head"]] + blank * 3 + [["Next"]]                             # row 9 deleted: Next is row 21
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            sa, sb = convert(write(old, t / "a.xlsx"), t / "ca")[0], convert(write(new, t / "b.xlsx"), t / "cb")[0]
        from docsync.diff import alignment
        removed = [(e.old, at) for e, at in alignment(sa, sb)[0] if e.kind == "-"]
        self.assertEqual(removed, [(9, 9)])

    def test_moved_row_text_and_report(self):
        old, new, _ = SCENARIOS["move_row_down"]()
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            a, b = write(old, t / "a.xlsx"), write(new, t / "b.xlsx")
            self.assertIn("! moved from row 7", diff_files(a, b))
            items = build_items(convert(a, t / "ca")[0], convert(b, t / "cb")[0])[0]
        moved = [it for it in items if "dời đến dòng 27" in it["title"]]
        self.assertEqual(len(moved), 1)
        self.assertTrue(moved[0].get("area"))

    def _both(self, name_or_rows):
        old, new = name_or_rows if isinstance(name_or_rows, tuple) else SCENARIOS[name_or_rows]()[:2]
        t = Path(tempfile.mkdtemp())
        a, b = write(old, t / "a.xlsx"), write(new, t / "b.xlsx")
        return diff_files(a, b), build_items(convert(a, t / "ca")[0], convert(b, t / "cb")[0])[0]

    def test_sort_is_one_change_plus_real_edits(self):
        out, items = self._both("sorted_desc_and_edited")
        self.assertIn("! table sorted by B, descending (39 rows moved)", out)
        self.assertNotIn("moved from", out)
        self.assertIn("+ D: edited while sorting", out)
        self.assertNotIn("- A:", out)                       # No. renumbered by the sort: not an edit
        sorts = [it for it in items if it["title"].startswith("Bảng sắp xếp lại theo cột B")]
        self.assertEqual(len(sorts), 1)
        self.assertEqual(len(sorts[0]["cells"]), 39)

    def test_renumbering_listed_once(self):
        out, items = self._both("insert_one")
        self.assertIn("! A renumbered on A13:A42", out)
        self.assertNotIn("- A:", out)
        self.assertEqual(sum(it["title"].startswith("đánh lại số thứ tự cột A") for it in items), 1)

    def test_weak_pair_flagged(self):
        o = base(keyed=False); n = [list(r) for r in o]
        n[8][2], n[8][3] = "Rewritten item", "description rewritten too"
        out, items = self._both((o, n))
        self.assertIn("? paired with old row 10 on likeness only", out)
        self.assertTrue(any("cần kiểm tra" in it["title"] for it in items))

    def test_shuffle_is_not_called_a_sort(self):
        out, _ = self._both("shuffled_some")
        self.assertNotIn("table sorted", out)
        self.assertIn("! moved from row", out)


if __name__ == "__main__":
    unittest.main()
