"""docs diff on two files on disk: every kind it says it reads, an inserted slide, and what it refuses."""
from __future__ import annotations

import tempfile
import unittest
import zipfile
from pathlib import Path

import openpyxl

from . import sample  # noqa: F401  (puts scripts/ on sys.path)
from docsync.filediff import CannotCompare, compare_files

P = "http://schemas.openxmlformats.org/presentationml/2006/main"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"


def deck(path: Path, slides: list[list[str]], smartart: str = "") -> Path:
    def rels(items):
        return f'<Relationships xmlns="{REL}">' + "".join(
            f'<Relationship Id="r{i}" Type="{R}/{t}" Target="{x}"/>' for i, (t, x) in enumerate(items, 1)) + "</Relationships>"
    with zipfile.ZipFile(path, "w") as z:
        ids = "".join(f'<p:sldId id="{255 + i}" r:id="r{i}"/>' for i in range(1, len(slides) + 1))
        z.writestr("ppt/presentation.xml", f'<p:presentation xmlns:p="{P}" xmlns:r="{R}"><p:sldIdLst>{ids}</p:sldIdLst></p:presentation>')
        z.writestr("ppt/_rels/presentation.xml.rels", rels([("slide", f"slides/s{i}.xml") for i in range(1, len(slides) + 1)]))
        for i, texts in enumerate(slides, 1):
            sps = "".join(f'<p:sp><p:txBody><a:p><a:r><a:t>{t}</a:t></a:r></a:p></p:txBody></p:sp>' for t in texts)
            z.writestr(f"ppt/slides/s{i}.xml", f'<p:sld xmlns:p="{P}" xmlns:a="{A}"><p:cSld><p:spTree>{sps}</p:spTree></p:cSld></p:sld>')
            if smartart and i == 1:
                z.writestr("ppt/slides/_rels/s1.xml.rels", rels([("diagramData", "../diagrams/d.xml")]))
                z.writestr("ppt/diagrams/d.xml", f'<d xmlns:a="{A}"><a:p><a:r><a:t>{smartart}</a:t></a:r></a:p></d>')
    return path


class TestFileDiff(unittest.TestCase):
    def setUp(self):
        t = tempfile.TemporaryDirectory()
        self.addCleanup(t.cleanup)
        self.d = Path(t.name)

    def text(self, name: str, body: str) -> Path:
        (self.d / name).write_text(body, encoding="utf-8")
        return self.d / name

    def test_text(self):
        out = compare_files(self.text("a.md", "x\nold\n"), self.text("b.md", "x\nnew\n"))
        self.assertIn("- old\n+ new", out)

    def test_excel(self):
        for n, v in (("a", "Open"), ("b", "Closed")):
            wb = openpyxl.Workbook()
            wb.active.append(["No", "Status"])
            wb.active.append([1, v])
            wb.save(self.d / f"{n}.xlsx")
        out = compare_files(self.d / "a.xlsx", self.d / "b.xlsx")
        self.assertIn("Open", out)
        self.assertIn("Closed", out)

    def test_inserted_slide_is_the_only_change(self):
        one, two = ["Order flow", "Hold two days"], ["Payment", "Pay in thirty days"]
        out = compare_files(deck(self.d / "a.pptx", [one, two]), deck(self.d / "b.pptx", [one, ["Brand new"], two]))
        self.assertEqual(out, "@@ Slide 2 · added @@\n+ Brand new")

    def test_edited_slide_that_also_moved(self):
        one, two = ["Order flow", "Hold two days"], ["Payment", "Pay in thirty days"]
        out = compare_files(deck(self.d / "a.pptx", [one, two]),
                            deck(self.d / "b.pptx", [one, ["Zzz"], ["Payment", "Pay in sixty days"]]))
        self.assertIn("@@ Slide 3 (was Slide 2) · line 2 @@\n- Pay in thirty days\n+ Pay in sixty days", out)

    def test_smartart_text(self):
        out = compare_files(deck(self.d / "a.pptx", [["T"]], "Step A"), deck(self.d / "b.pptx", [["T"]], "Step B"))
        self.assertIn("- [SmartArt] Step A\n+ [SmartArt] Step B", out)

    def test_no_text_change_says_what_was_not_compared(self):
        a, b = deck(self.d / "a.pptx", [["T"]]), deck(self.d / "b.pptx", [["T"]])
        with zipfile.ZipFile(b, "a") as z:
            z.writestr("extra", "1")
        self.assertIn("positions, colours and arrows are not", compare_files(a, b))

    def test_refuses(self):
        for a, b in (("a.jpg", "b.jpg"), ("a.md", "b.txt")):
            with self.assertRaises(CannotCompare):
                compare_files(self.text(a, "1"), self.text(b, "2"))


if __name__ == "__main__":
    unittest.main()
