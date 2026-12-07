"""Charts shown from render.pdf: a picture cut where the chart is on the printed page.

Fixture: tests/fixtures/chart.xlsx (a bar chart anchored D2:I17) and chart.pdf, the same file printed
(LibreOffice; SharePoint renders the same way through Graph ?format=pdf). chart-over-text.xlsx/.pdf: a chart
without fill at D2, over the text of C10 that overflows under it.
"""
from __future__ import annotations

import importlib.util
import struct
import tempfile
import unittest
import zlib
from pathlib import Path
from unittest import mock

import openpyxl

from docsync.convert import convert
from docsync.pdfcrop import Cutter
from docsync.report import build_report

FX = Path(__file__).parent / "fixtures"
HAS_PDFIUM = importlib.util.find_spec("pypdfium2") is not None
# The report draws a column chart itself (chart_svg.py); the picture from the PDF is for the charts it does
# not draw, and for SmartArt. Report tests here stand for those: chart_svg draws nothing.
NOT_DRAWN = mock.patch("docsync.drawing_html.chart_svg", return_value=None)


@unittest.skipUnless(HAS_PDFIUM, "pypdfium2 not installed")
def pixels(png: bytes) -> tuple[int, int, bytes]:
    """(w, h, RGBA rows without the filter bytes) of a PNG written by pdfcrop."""
    w, h = struct.unpack(">II", png[16:24])
    i = png.index(b"IDAT") - 4
    raw = zlib.decompress(png[i + 8:i + 8 + struct.unpack(">I", png[i:i + 4])[0]])
    return w, h, b"".join(raw[y * (w * 4 + 1) + 1:(y + 1) * (w * 4 + 1)] for y in range(h))


class TestPdfCrop(unittest.TestCase):
    def test_page_found_and_chart_cut(self):
        wb = openpyxl.load_workbook(FX / "chart.xlsx")
        c = Cutter(FX / "chart.pdf")
        maps, _ = c._maps(wb["Data"])
        self.assertTrue(maps)
        self.assertAlmostEqual(maps[0].ax, maps[0].ay, delta=0.1)      # the same print scale both ways
        png = c.cut(wb["Data"], (3, 1, 0, 0), (8, 16, 0, 0))
        self.assertTrue(png.startswith(b"\x89PNG"))
        w, h = struct.unpack(">II", png[16:24])
        self.assertGreater(w, 200); self.assertGreater(h, 200)

    def test_part_outside_the_print_area_is_hatched(self):
        """A chart reaching past the print area (a real document: chart AS8:BM19, print area A1:AZ116) is printed in
        part only: the picture keeps the chart's size, the part not printed is hatched, not left blank."""
        wb = openpyxl.load_workbook(FX / "chart.xlsx")
        wb["Data"].print_area = "A1:F40"                          # the chart D2:I17 is cut at column G
        png = Cutter(FX / "chart.pdf").cut(wb["Data"], (3, 1, 0, 0), (8, 16, 0, 0))
        full = Cutter(FX / "chart.pdf").cut(openpyxl.load_workbook(FX / "chart.xlsx")["Data"], (3, 1, 0, 0), (8, 16, 0, 0))
        w, h, px = pixels(png)
        self.assertEqual((w, h), struct.unpack(">II", full[16:24]))
        right = {px[(y * w + w - 1 - k) * 4:(y * w + w - k) * 4] for y in range(h) for k in range(3)}
        self.assertEqual(right, {b"\xdd\xdd\xdd\xff", b"\xff\xff\xff\xff"})   # stripes only: nothing printed there

    def test_cells_under_the_chart_are_left_to_the_grid(self):
        """A real document: the text of a cell runs under a chart without fill. In the picture it showed a second time,
        not in line with the grid's own. The picture holds the chart only, clear where the chart is."""
        wb = openpyxl.load_workbook(FX / "chart-over-text.xlsx")
        a = wb["Data"]._charts[0].anchor
        png = Cutter(FX / "chart-over-text.pdf").cut(wb["Data"], (a._from.col, a._from.row, 0, 0), None,
                                                    (a.ext.width, a.ext.height))
        w, h, px = pixels(png)
        alpha = [px[i + 3] for i in range(0, len(px), 4)]
        self.assertGreater(alpha.count(0), len(alpha) // 4)              # the grid shows through
        # where C10's text runs under the chart (page: y 210-220 of the frame 87-300, x from 198): no dark pixel
        band = [px[(y * w + x) * 4:(y * w + x) * 4 + 4] for y in range(int(h * .585), int(h * .62))
                for x in range(int(w * .06), int(w * .20))]
        self.assertFalse([p for p in band if p[3] and max(p[:3]) < 128], "cell text still in the picture")

    @NOT_DRAWN
    def test_report_and_view_use_the_picture(self, _):
        html = build_report(None, FX / "chart.xlsx", "t", {}, render_pdf=FX / "chart.pdf")
        self.assertIn('class="dpdf"', html)
        self.assertNotIn("Biểu đồ — mở file gốc", html)
        with tempfile.TemporaryDirectory() as t:
            convert(FX / "chart.xlsx", Path(t), FX / "chart.pdf")
            md = (Path(t) / "view" / "Data.md").read_text(encoding="utf-8")
            self.assertIn("![Chart 1](../assets/pdf-Data-D2-I17.png)", md)
            self.assertTrue((Path(t) / "assets" / "pdf-Data-D2-I17.png").is_file())

    @NOT_DRAWN
    def test_without_pdf_the_picture_cut_at_sync_is_shown(self, _):
        """render.pdf is not committed: docs view shows the chart from the picture kept in assets/."""
        with tempfile.TemporaryDirectory() as t:
            convert(FX / "chart.xlsx", Path(t), FX / "chart.pdf")
            asked = []

            def pictures(path):
                asked.append(path)
                f = Path(t) / path
                return f.read_bytes() if f.is_file() else None
            html = build_report(None, FX / "chart.xlsx", "t", {}, pictures=pictures)
        self.assertEqual(asked, ["assets/pdf-Data-D2-I17.png"])
        self.assertIn('class="dpdf"', html)
        self.assertNotIn("Biểu đồ — mở file gốc", html)

    @NOT_DRAWN
    def test_without_pdf_the_box_stays(self, _):
        html = build_report(None, FX / "chart.xlsx", "t", {})
        self.assertIn("Biểu đồ — mở file gốc", html)


if __name__ == "__main__":
    unittest.main()
