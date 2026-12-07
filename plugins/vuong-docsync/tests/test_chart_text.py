"""Excel charts: their data (type, title, series, cells, cached values) is text in view/<sheet>.md, for an AI and
for the diff; only the look comes from render.pdf."""
from __future__ import annotations

import shutil
import tempfile
import unittest
from pathlib import Path

import openpyxl
from openpyxl.chart import BarChart, Reference

from docsync.convert import convert


class TestChartText(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.t)

    def test_chart_data_is_text_and_not_a_warning(self):
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = "KPI"
        for row in [["Tháng", "Doanh thu"], ["T1", 10], ["T2", 25], ["T3", 17]]:
            ws.append(row)
        ch = BarChart()
        ch.title = "Doanh thu quý 1"
        ch.y_axis.title = "Triệu"
        ch.add_data(Reference(ws, min_col=2, min_row=1, max_row=4), titles_from_data=True)
        ch.set_categories(Reference(ws, min_col=1, min_row=2, max_row=4))
        ws.add_chart(ch, "D2")
        wb.save(self.t / "a.xlsx")
        convert(self.t / "a.xlsx", self.t / "out")
        view = (self.t / "out/view/KPI.md").read_text(encoding="utf-8")
        line = next(x for x in view.splitlines() if x.startswith("- **chart**"))
        self.assertIn("bar chart, title: Doanh thu quý 1; axis titles: Triệu", line)
        self.assertIn("values 'KPI'!$B$2:$B$4", line)
        self.assertIn("categories 'KPI'!$A$2:$A$4", line)
        self.assertNotIn("not converted", view)
        cov = (self.t / "out/_coverage.txt").read_text(encoding="utf-8")
        self.assertNotIn("chart x", cov)                     # chart parts count as converted


if __name__ == "__main__":
    unittest.main()
