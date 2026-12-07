"""Word, PDF and draw.io documents: mirrored next to the Excel ones, compared as text, shown in the same overview."""
from __future__ import annotations

import base64
import hashlib
import shutil
import tempfile
import time
import unittest
import urllib.parse
import zipfile
import zlib
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path

from docsync import kinds
from docsync.docread.drawio_read import page_lines, pages
from docsync.mirror import git, init
from docsync.overview import collect, group, report_for
from tests.sample import mirror_folder

W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


A = ('xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
     'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"')
PNG1 = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
PNG2 = PNG1 + b"\0"                                       # another picture (other bytes)


def docx(path: Path, paras: list[str], table: list[list[str]] = (), pics: dict[int, bytes] | None = None) -> None:
    """pics: paragraph index -> PNG bytes, a picture inline in that paragraph (after its text)."""
    pics = pics or {}
    blip = lambda i: (f'<w:r><w:drawing><a:graphic><a:graphicData><a:blip r:embed="rId{i}"/>'
                      f'</a:graphicData></a:graphic></w:drawing></w:r>' if i in pics else "")
    body = "".join(f"<w:p><w:r><w:t>{p}</w:t></w:r>{blip(i)}</w:p>" for i, p in enumerate(paras))
    body += "<w:tbl>" + "".join("<w:tr>" + "".join(f"<w:tc><w:p><w:r><w:t>{c}</w:t></w:r></w:p></w:tc>" for c in row)
                                + "</w:tr>" for row in table) + "</w:tbl>" if table else ""
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        z.writestr("[Content_Types].xml", '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>')
        z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document {W} {A}><w:body>{body}</w:body></w:document>')
        if pics:
            z.writestr("word/_rels/document.xml.rels",
                       '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
                       + "".join(f'<Relationship Id="rId{i}" Type="image" Target="media/image{i}.png"/>' for i in pics)
                       + "</Relationships>")
            for i, data in pics.items():
                z.writestr(f"word/media/image{i}.png", data)


def drawio(path: Path, boxes: dict[str, str], edges: list[tuple[str, str, str]], compress: bool = False) -> None:
    cells = '<mxCell id="0"/><mxCell id="1" parent="0"/>'
    for i, (cid, label) in enumerate(boxes.items()):
        cells += (f'<mxCell id="{cid}" value="{label}" style="rounded=1;html=1;" vertex="1" parent="1">'
                  f'<mxGeometry x="{40 + 200 * i}" y="40" width="120" height="60" as="geometry"/></mxCell>')
    for k, (s, t, label) in enumerate(edges):
        cells += (f'<mxCell id="e{k}" value="{label}" edge="1" parent="1" source="{s}" target="{t}">'
                  f'<mxGeometry relative="1" as="geometry"/></mxCell>')
    model = f"<mxGraphModel><root>{cells}</root></mxGraphModel>"
    if compress:
        c = zlib.compressobj(9, zlib.DEFLATED, -15)
        raw = c.compress(urllib.parse.quote(model).encode()) + c.flush()
        page = f'<diagram name="Flow">{base64.b64encode(raw).decode()}</diagram>'
    else:
        page = f'<diagram name="Flow">{model}</diagram>'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(f'<mxfile>{page}</mxfile>', encoding="utf-8")


def pdf(path: Path, pages_text: list[str]) -> None:
    """A minimal PDF with one line of real text per page."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for t in pages_text:
        stream = f"BT /F1 12 Tf 72 720 Td ({t}) Tj ET".encode()
        objs.append(f"<< /Length {len(stream)} >>\nstream\n{stream.decode()}\nendstream")
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {len(objs)} 0 R "
                    f"/Resources << /Font << /F1 3 0 R >> >> >>")
        kids.append(len(objs))
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(f'{k} 0 R' for k in kids)}] /Count {len(kids)} >>"
    out, offs = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n".encode()
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += b"".join(f"{o:010d} 00000 n \n".encode() for o in offs)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(out)


class TestReaders(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())

    def tearDown(self):
        shutil.rmtree(self.t)

    def test_drawio_plain_and_compressed_read_the_same(self):
        for compress in (False, True):
            f = self.t / f"f{compress}.drawio"
            drawio(f, {"a": "Saved", "b": "Submitted"}, [("a", "b", "Click Submit")], compress)
            self.assertEqual(page_lines(pages(f)[0]), ["[rect] Saved", "[rect] Submitted", "Saved → Submitted : Click Submit"])

    def test_docx_paragraphs_and_table_rows(self):
        f = self.t / "a.docx"
        docx(f, ["Mục đích", "Phạm vi"], [["Mã", "Tên"], ["01", "Hóa đơn"]])
        self.assertEqual(kinds.sections(f, ".docx"), [("Nội dung", ["Mục đích", "Phạm vi", "| Mã | Tên |", "| 01 | Hóa đơn |"])])

    def test_docx_pictures_are_lines_named_by_content(self):
        f = self.t / "a.docx"
        docx(f, ["Màn hình", "", "Ghi chú"], pics={0: PNG1, 1: PNG2})
        n1, n2 = (f"assets/{hashlib.sha1(x).hexdigest()[:12]}.png" for x in (PNG1, PNG2))
        self.assertEqual(kinds.sections(f, ".docx"),
                         [("Nội dung", ["Màn hình", f"![ảnh]({n1})", f"![ảnh]({n2})", "Ghi chú"])])
        self.assertEqual(kinds.assets(f, ".docx"), {n1: PNG1, n2: PNG2})

    def test_docx_contents_controls_and_text_boxes(self):
        f = self.t / "b.docx"
        box = ('<w:p><w:r><w:t>Sơ đồ</w:t></w:r><w:r><mc:AlternateContent><mc:Choice><w:drawing><w:txbxContent>'
               '<w:p><w:r><w:t>Bước 1</w:t></w:r></w:p><w:p><w:r><w:t>Bước 2</w:t></w:r></w:p></w:txbxContent></w:drawing>'
               '</mc:Choice><mc:Fallback><w:pict><w:txbxContent><w:p><w:r><w:t>Bước 1</w:t></w:r></w:p></w:txbxContent>'
               '</w:pict></mc:Fallback></mc:AlternateContent></w:r></w:p>')
        toc = '<w:sdt><w:sdtContent><w:p><w:r><w:t>1. Mục lục</w:t></w:r></w:p></w:sdtContent></w:sdt>'
        with zipfile.ZipFile(f, "w") as z:
            z.writestr("word/document.xml", f'<?xml version="1.0"?><w:document {W} '
                       'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">'
                       f'<w:body>{toc}{box}</w:body></w:document>')
        self.assertEqual(kinds.sections(f, ".docx"),
                         [("Nội dung", ["1. Mục lục", "Sơ đồ", "[khung chữ] Bước 1 ⏎ Bước 2"])])

    def test_drawio_lanes_and_pictures(self):
        f = self.t / "lane.drawio"
        png = "data:image/png," + base64.b64encode(PNG1).decode()
        f.write_text(
            '<mxfile><diagram name="P"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
            '<mxCell id="L" value="Kế toán" style="swimlane;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="400" height="200" as="geometry"/></mxCell>'
            '<mxCell id="a" value="Duyệt" style="rounded=1;" vertex="1" parent="L"><mxGeometry x="20" y="40" width="80" height="40" as="geometry"/></mxCell>'
            f'<mxCell id="p" value="" style="shape=image;image={png};" vertex="1" parent="1"><mxGeometry x="0" y="300" width="20" height="20" as="geometry"/></mxCell>'
            '</root></mxGraphModel></diagram></mxfile>', encoding="utf-8")
        name = f"assets/{hashlib.sha1(PNG1).hexdigest()[:12]}.png"
        self.assertEqual(page_lines(pages(f)[0]),
                         ["[swimlane] Kế toán", "[rect] Duyệt (trong: Kế toán)", f"[image] ![ảnh]({name})"])
        self.assertEqual(kinds.assets(f, ".drawio"), {name: PNG1})

    def test_pdf_pictures_per_page(self):
        f = self.t / "img.pdf"
        w = h = 16
        pixels = bytes([255, 0, 0]) * (w * h)                     # a red square
        objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
                b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R "
                b"/Resources << /XObject << /Im1 5 0 R >> >> >>"]
        draw = b"q 50 0 0 50 10 10 cm /Im1 Do Q"
        objs.append(b"<< /Length %d >>\nstream\n" % len(draw) + draw + b"\nendstream")
        objs.append(b"<< /Type /XObject /Subtype /Image /Width 16 /Height 16 /ColorSpace /DeviceRGB "
                    b"/BitsPerComponent 8 /Length %d >>\nstream\n" % len(pixels) + pixels + b"\nendstream")
        out, offs = b"%PDF-1.4\n", []
        for i, o in enumerate(objs, 1):
            offs.append(len(out))
            out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
        xref = len(out)
        out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
        out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, xref)
        f.write_bytes(out)
        (part, lines), = kinds.sections(f, ".pdf")
        self.assertEqual(lines[0], "(trang không có lớp chữ: ảnh scan / hình vẽ)")
        self.assertRegex(lines[1], r"^!\[ảnh\]\(assets/[0-9a-f]{12}\.png\)$")
        png = kinds.assets(f, ".pdf")[lines[1][7:-1]]
        self.assertTrue(png.startswith(b"\x89PNG"))
        import zlib                                           # first pixel row: filter byte, then red
        idat = png[png.index(b"IDAT") + 4:]
        self.assertEqual(zlib.decompressobj().decompress(idat)[:4], b"\x00\xff\x00\x00")

    def test_pdf_text_per_page(self):
        f = self.t / "a.pdf"
        pdf(f, ["Hello page one", "Second page"])
        self.assertEqual(kinds.sections(f, ".pdf"), [("Trang 1", ["Hello page one"]), ("Trang 2", ["Second page"])])

    def test_names(self):
        self.assertEqual(kinds.doc_name("DD/X.docx"), "DD/X.docx")
        self.assertEqual(kinds.doc_name("DD/X.xlsx"), "DD/X")
        self.assertEqual(kinds.source_name("DD/X.drawio"), "source.drawio")
        self.assertEqual(kinds.is_source("DD/X.pdf/source.pdf"), "DD/X.pdf")
        self.assertIsNone(kinds.is_source("DD/X.pdf/source.xlsx"))


class TestMirrorKinds(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.repo, self.src = self.t / "mirror", self.t / "src"
        init(self.repo)
        docx(self.src / "BD/Spec.docx", ["Màn hình đăng nhập", "Nút Lưu"])
        drawio(self.src / "BD/Flow.drawio", {"a": "Saved", "b": "Submitted"}, [("a", "b", "Submit")])
        pdf(self.src / "BD/Spec.pdf", ["Version 1"])
        (self.src / "BD/Slides.pptx").write_bytes(b"not followed")
        self.out = self.sync()

    def tearDown(self):
        shutil.rmtree(self.t)

    def sync(self) -> str:
        buf = StringIO()
        with redirect_stdout(buf):
            mirror_folder(self.repo, self.src)
        time.sleep(1.1)                                     # run stamps have a one-second grain
        return buf.getvalue()

    def test_mirrored_side_by_side_and_others_reported(self):
        tree = git(self.repo, "ls-tree", "-r", "--name-only", "HEAD").split()
        for f in ("BD/Spec.docx/source.docx", "BD/Spec.docx/content.md", "BD/Flow.drawio/content.md",
                  "BD/Spec.pdf/source.pdf"):
            self.assertIn(f, tree)
        self.assertFalse([f for f in tree if "Slides" in f])           # .pptx: not followed

    def test_changes_are_text_diffs_in_the_overview(self):
        docx(self.src / "BD/Spec.docx", ["Màn hình đăng nhập", "Nút Lưu và Gửi", "Ghi chú mới"])
        drawio(self.src / "BD/Flow.drawio", {"a": "Saved", "b": "Approved"}, [("a", "b", "Submit")])
        self.sync()
        md = (self.repo / "BD/Spec.docx/CHANGES.md").read_text(encoding="utf-8")
        self.assertIn("- Nút Lưu\n+ Nút Lưu và Gửi\n+ Ghi chú mới", md)
        self.assertIn("**Summary:** 1 part(s) changed: Nội dung", md)
        versions, _ = collect(self.repo)
        docs = {d.name: d for d in group(versions)}
        self.assertEqual(sorted(docs), ["BD/Flow.drawio", "BD/Spec.docx"])
        self.assertEqual(docs["BD/Spec.docx"].latest.sheets, {"Nội dung": {"edited": 2}})
        page = report_for(self.repo, docs["BD/Flow.drawio"].latest.commit, "BD/Flow.drawio").decode()
        self.assertIn('class="ln del" data-c="0">[rect] Submitted', page)
        self.assertIn('class="ln add" data-c="0">[rect] Approved', page)
        self.assertIn('href="source.drawio"', page)

    def test_docx_picture_replaced_shows_both_pictures(self):
        docx(self.src / "BD/Spec.docx", ["Màn hình đăng nhập", "Nút Lưu"], pics={0: PNG1})
        self.sync()
        docx(self.src / "BD/Spec.docx", ["Màn hình đăng nhập", "Nút Lưu"], pics={0: PNG2})
        self.sync()
        n1, n2 = (f"assets/{hashlib.sha1(x).hexdigest()[:12]}.png" for x in (PNG1, PNG2))
        tree = git(self.repo, "ls-tree", "-r", "--name-only", "HEAD").split()
        self.assertIn(f"BD/Spec.docx/{n2}", tree)
        self.assertNotIn(f"BD/Spec.docx/{n1}", tree)                   # only the pictures of this version
        md = (self.repo / "BD/Spec.docx/CHANGES.md").read_text(encoding="utf-8")
        self.assertIn(f"- ![ảnh]({n1})\n+ ![ảnh]({n2})", md)
        versions, _ = collect(self.repo)
        d = {d.name: d for d in group(versions)}["BD/Spec.docx"]
        page = report_for(self.repo, d.latest.commit, "BD/Spec.docx").decode()
        for data, cls in ((PNG1, "del"), (PNG2, "add")):            # old picture from the previous commit
            self.assertIn(f'class="ln {cls}" data-c="0"><img alt="ảnh" src="data:image/png;base64,'
                          f'{base64.b64encode(data).decode()}">', page)


if __name__ == "__main__":
    unittest.main()
