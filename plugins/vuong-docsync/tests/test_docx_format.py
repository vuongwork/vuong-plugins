"""Word formatting: what a person applies by hand is a mark in content.md, and a change of formatting only (a
customer highlights a word, makes a line a heading) is a change of its own in CHANGES.md and in the report."""
from __future__ import annotations

import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path

from docsync import kinds, textreport
from docsync.overview import sheet_stats

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
STYLES = (f'<w:styles {W}>'
          '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/></w:style>'
          '<w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:b/></w:rPr></w:style>'
          '<w:style w:type="character" w:styleId="Strong"><w:name w:val="Strong"/><w:rPr><w:b/></w:rPr></w:style>'
          '</w:styles>')
NUMBERING = (f'<w:numbering {W}><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl>'
             '</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/></w:lvl>'
             '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>'
             '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>')


def r(text: str, rpr: str = "") -> str:
    return f'<w:r>{f"<w:rPr>{rpr}</w:rPr>" if rpr else ""}<w:t xml:space="preserve">{text}</w:t></w:r>'


def p(*runs: str, ppr: str = "") -> str:
    return f'<w:p>{f"<w:pPr>{ppr}</w:pPr>" if ppr else ""}{"".join(runs)}</w:p>'


def docx(path: Path, *paras: str) -> Path:
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("word/document.xml", f'<w:document {W}><w:body>{"".join(paras)}</w:body></w:document>')
        z.writestr("word/styles.xml", STYLES)
        z.writestr("word/numbering.xml", NUMBERING)
    return path


class TestDocxFormat(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.t)

    def lines(self, *paras: str) -> list[str]:
        return kinds.sections(docx(self.t / "a.docx", *paras), ".docx")[0][1]

    def test_marks_of_what_is_applied_by_hand(self):
        sz = '<w:sz w:val="24"/>'                                         # 12 pt on most text: not a mark
        got = self.lines(
            p(r("Đăng nhập"), ppr='<w:pStyle w:val="Heading2"/>'),
            p(r("Nút ", sz), r("Lưu", sz + '<w:b/><w:highlight w:val="yellow"/>'), r(" và ", sz),
              r("Gửi", sz + '<w:color w:val="FF0000"/>'), r(" xem ", sz), r("lưu ý", sz + '<w:highlight w:val="green"/>')),
            p(r("Mục một", sz), ppr='<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'),
            p(r("Bước một", sz), ppr='<w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr><w:jc w:val="center"/>'),
            p(r("To", '<w:sz w:val="36"/>'), r(" đậm", sz + '<w:rStyle w:val="Strong"/>'), r(" xám", sz + '<w:color w:val="808080"/>'),
              r(" trắng", sz + '<w:highlight w:val="white"/>')),
            p(r("Đoạn style Normal (đậm theo style)", sz)))
        self.assertEqual([str(x) for x in got], [
            "## Đăng nhập",
            "Nút ==**Lưu**== và {đỏ}Gửi{/} xem =={xanh lá}lưu ý==",
            "- Mục một",
            "1. {giữa} Bước một",
            "{cỡ 18}To{/} **đậm** xám trắng",                               # grey text, white highlight: not marks
            "Đoạn style Normal (đậm theo style)"])                           # style formatting: not a mark
        self.assertEqual(got[1].plain, "Nút Lưu và Gửi xem lưu ý")

    def test_formatting_only_is_a_change_of_its_own(self):
        old = kinds.sections(docx(self.t / "a.docx", p(r("Nút Lưu và Gửi")), p(r("Ghi chú")), p(r("Tiêu đề"))), ".docx")
        new = kinds.sections(docx(self.t / "b.docx", p(r("Nút "), r("Lưu", '<w:highlight w:val="yellow"/>'), r(" và Gửi")),
                                  p(r("Ghi chú mới")), p(r("Tiêu đề"), ppr='<w:pStyle w:val="Heading2"/>')), ".docx")
        diff = kinds.diff_sections(old, new)
        self.assertEqual(diff, [
            "@@ Nội dung · formatting only @@",
            "! line 1: thêm highlight vàng “Lưu”", "- Nút Lưu và Gửi", "+ Nút ==Lưu== và Gửi",
            "@@ Nội dung · line 2 @@", "- Ghi chú", "+ Ghi chú mới",
            "@@ Nội dung · formatting only @@",
            "! line 3: đoạn: thường → Heading 2", "- Tiêu đề", "+ ## Tiêu đề"])
        self.assertEqual(sheet_stats("\n".join(diff)), {"Nội dung": {"format": 1, "edited": 1}})
        page = textreport.build(old, new, "DD/A.docx", {"author": "a", "when": "x"})
        self.assertIn('class="ln fmt" data-c="0">Nút <mark style="background:#FFF26B">Lưu</mark> và Gửi', page)
        self.assertIn("Định dạng: thêm highlight vàng “Lưu”", page)
        self.assertIn('class="ln del" data-c="1">Ghi chú</div>', page)

    def test_old_mirror_lines_from_content_md_are_text(self):
        """A version mirrored before the marks: its lines come from content.md, without marks; the same text with
        formatting added is a change of formatting, described as well."""
        old = [("Nội dung", ["Nút Lưu"])]
        new = kinds.sections(docx(self.t / "b.docx", p(r("Nút "), r("Lưu", "<w:b/>"))), ".docx")
        self.assertEqual(kinds.diff_sections(old, new), [
            "@@ Nội dung · formatting only @@", "! line 1: thêm in đậm “Lưu”", "- Nút Lưu", "+ Nút **Lưu**"])


if __name__ == "__main__":
    unittest.main()
