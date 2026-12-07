"""Charts drawn from the chart part's own data (docsync/chart_svg.py), not from the printed page.

A real design document: a chart reaching past the sheet's print area showed half hatched (the PDF holds the printed part
only). Drawn from its data it is whole, at every version, with or without render.pdf.
"""
from __future__ import annotations

import re
import tempfile
import unittest
import zipfile
from pathlib import Path

from openpyxl import Workbook
from openpyxl.chart import AreaChart, BarChart, DoughnutChart, LineChart, PieChart, Reference, ScatterChart

from docsync.chart_svg import chart_svg
from docsync.report import _ref_values, build_report

FX = Path(__file__).parent / "fixtures"


def workbook(path: Path, chart, rows=(("Mon", 3, 5), ("Tue", 4, 2), ("Wed", 6, 1))) -> Path:
    wb = Workbook()
    ws = wb.active
    ws.append(("Day", "North", "South"))
    for r in rows:
        ws.append(r)
    chart.add_data(Reference(ws, min_col=2, max_col=3, min_row=1, max_row=1 + len(rows)), titles_from_data=True)
    chart.set_categories(Reference(ws, min_col=1, min_row=2, max_row=1 + len(rows)))
    ws.add_chart(chart, "E2")
    wb.save(path)
    return path


def drawn(path: Path) -> str | None:
    with zipfile.ZipFile(path) as z:
        part = next(n for n in z.namelist() if re.fullmatch(r"xl/charts/chart\d+\.xml", n))
        return chart_svg(z.read(part), 480, 288, lambda el: None, [], lambda ref: _ref_values(path, ref))


class TestChartSvg(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())

    def test_clustered_columns(self):
        c = BarChart()
        c.title = "Orders"
        svg = drawn(workbook(self.t / "a.xlsx", c))
        self.assertIn(">Orders</text>", svg)
        self.assertEqual(svg.count("<rect") - 1 - 2, 6)              # frame, 2 legend keys, 3 days x 2 series
        for label in ("Mon", "Wed", "North", "South"):
            self.assertIn(f">{label}</text>", svg)

    def test_stacked_and_horizontal_bars(self):
        c = BarChart()
        c.type, c.grouping, c.overlap = "bar", "stacked", 100
        svg = drawn(workbook(self.t / "b.xlsx", c))
        self.assertIsNotNone(svg)
        self.assertIn(">8</text>", svg)                         # axis up to the largest stack (6 + 1 = 7)

    def test_line_area_pie_doughnut(self):
        for name, c, mark in (("line", LineChart(), "<polyline"), ("area", AreaChart(), "<polygon"),
                              ("pie", PieChart(), "<path"), ("doughnut", DoughnutChart(), "<path")):
            with self.subTest(name):
                svg = drawn(workbook(self.t / f"{name}.xlsx", c))
                self.assertIn(mark, svg)

    def test_empty_chart_has_axes_0_to_1(self):
        """The real document's chart: its cells are empty, Excel draws the axis 0 to 1 and the legend."""
        svg = drawn(workbook(self.t / "e.xlsx", BarChart(), rows=(("Mon", None, None), ("Tue", None, None))))
        self.assertIn(">0</text>", svg)
        self.assertIn(">1</text>", svg)

    def test_other_kinds_are_not_drawn(self):
        self.assertIsNone(drawn(workbook(self.t / "s.xlsx", ScatterChart())))

    def test_report_draws_the_chart_and_keeps_the_pdf_for_the_rest(self):
        html = build_report(None, FX / "chart.xlsx", "t", {}, render_pdf=FX / "chart.pdf")
        self.assertIn('class="dchart"', html)                   # drawn, not the picture from the PDF
        self.assertNotIn('class="dpdf"', html)
        self.assertNotIn("Biểu đồ — mở file gốc", html)
        scatter = build_report(None, workbook(self.t / "s.xlsx", ScatterChart()), "t", {})
        self.assertIn("Biểu đồ — mở file gốc", scatter)          # not drawn here, no PDF: the box


if __name__ == "__main__":
    unittest.main()
