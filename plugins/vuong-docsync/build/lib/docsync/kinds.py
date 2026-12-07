"""What kinds of file docsync follows, and the one place that knows how each is named, read and compared.

  Excel  .xlsx .xlsm   the full path: cells, formats, drawings, row alignment (convert.py, diff.py, report.py)
  Word   .docx         paragraphs and tables, headers / footers / notes / comments, pictures (docread/_shared/docx_read.py, from shared/docread)
  PDF    .pdf          the text of each page and its pictures (pypdfium2, already a dependency)
  draw.io .drawio      per page: shapes (with the lane / group they are in), pictures, connections "A → B"
                       (docread/drawio_read.py)

Mirror layout: an Excel document keeps its name without the extension (DD/X.xlsx -> DD/X/source.xlsx), as always;
any other kind keeps it (DD/X.docx -> DD/X.docx/source.docx), so "X.xlsx" and "X.docx" side by side stay two
documents. Next to the source: content.md, the text the diff is made from (and an AI reads).
The diff of a text kind is written in the Excel diff's format ("@@ <part> · lines a–b @@", "- old", "+ new"), so
CHANGES.md, the overview's counts and the summaries work the same for every kind.
"""
from __future__ import annotations

import difflib
import re
from pathlib import Path

EXCEL = (".xlsx", ".xlsm")
TEXT = {".docx": "Word", ".pdf": "PDF", ".drawio": "draw.io"}
SUFFIXES = EXCEL + tuple(TEXT)
CONTENT = "content.md"


def suffix_of(name: str) -> str:
    return Path(name).suffix.lower()


def doc_name(rel: str) -> str:
    """'DD/X.xlsx' -> 'DD/X'; 'DD/X.docx' -> 'DD/X.docx' (see the module text)."""
    return rel[: -len(Path(rel).suffix)] if suffix_of(rel) in EXCEL else rel


def text_kind(doc: str) -> str | None:
    """The extension of a non-Excel document ('.docx', ...), None for Excel."""
    s = suffix_of(doc)
    return s if s in TEXT else None


def source_name(doc: str) -> str:
    return f"source{text_kind(doc) or '.xlsx'}"


def is_source(path: str) -> str | None:
    """'DD/X/source.xlsx' -> 'DD/X' (the document), for any kind; None for any other file."""
    folder, _, leaf = path.rpartition("/")
    return folder if folder and leaf == source_name(folder) else None


# ------------------------------------------------------------------ reading
def _clean(s: str) -> str:
    return " ".join(s.replace("\n", " ⏎ ").split())


IMG_LINE = re.compile(r"!\[[^\]]*\]\((assets/[^)\s]+)\)")    # a picture of a Word document in content.md


def _docx_pictures(z, part: str, el, rels: dict, names: set) -> list[tuple[str, bytes]]:
    """(assets/<sha1>.<ext>, bytes) of every embedded picture under `el` (text boxes included), in order.
    Named by content as Excel pictures (convert.save_asset): replacing a picture changes its line in content.md."""
    import hashlib
    import posixpath
    from .docread._shared.docx_read import A_BLIP, R, V_IMAGEDATA
    out = []
    for b in el.iter(A_BLIP, V_IMAGEDATA):
        if _in_fallback(b):
            continue
        media = rels.get(b.get(R + "embed") if b.tag == A_BLIP else b.get(R + "id"))
        if media and media in names:
            data = z.read(media)
            out.append((f"assets/{hashlib.sha1(data).hexdigest()[:12]}{posixpath.splitext(media)[1].lower()}", data))
    return out


MC_FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"


def _in_fallback(el) -> bool:
    """Inside mc:Fallback: the older copy (VML) of a shape Word also writes as DrawingML; read once, not twice."""
    el = el.getparent()
    while el is not None:
        if el.tag == MC_FALLBACK:
            return True
        el = el.getparent()
    return False


def _blocks(parent, W: str):
    """The paragraphs and tables of a body / cell, also inside content controls (w:sdt: table of contents, forms)
    and w:customXml, which wrap them one level down."""
    for el in parent:
        if el.tag in (W + "p", W + "tbl"):
            yield el
        elif el.tag == W + "sdt":
            c = el.find(W + "sdtContent")
            if c is not None:
                yield from _blocks(c, W)
        elif el.tag == W + "customXml":
            yield from _blocks(el, W)


def _docx_read(path: Path) -> tuple[list[tuple[str, list[str]]], dict[str, bytes]]:
    import zipfile
    from lxml import etree
    from .docread.docx_format import Doc, framed, join, paragraph
    from .docread._shared.docx_read import W, _ancestor, _rels, parts
    out, assets = [], {}
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        doc = Doc(z)
        for part in parts(z):
            root = etree.fromstring(z.read(part))
            rels = _rels(z, part)

            def pics(el) -> list[str]:
                found = _docx_pictures(z, part, el, rels, names)
                assets.update(found)
                return [f"![ảnh]({name})" for name, _ in found]

            def boxes(p) -> list[str]:
                """The text of the text boxes / shapes anchored in paragraph `p`, one line per box."""
                out = []
                for tb in p.iter(W + "txbxContent"):
                    if _in_fallback(tb) or _ancestor(tb, W + "txbxContent") is not None:
                        continue
                    t = [x for x in (paragraph(q, doc) for q in tb.iter(W + "p")) if x]
                    if t:
                        out.append(framed("[khung chữ] ", join(t, " ⏎ ")))
                return out

            lines: list[str] = []
            body = root.find(W + "body")
            top = list(_blocks(body, W)) if body is not None else [
                p for p in root.iter(W + "p") if _ancestor(p, W + "txbxContent") is None]
            for el in top:
                if el.tag == W + "p":
                    lines += [paragraph(el, doc)] + boxes(el) + pics(el)
                elif el.tag == W + "tbl":
                    for tr in el.iter(W + "tr"):
                        cells = [join([t for p in tc.iter(W + "p") if _ancestor(p, W + "txbxContent") is None
                                       for t in [paragraph(p, doc)] + boxes(p) + pics(p) if t], " ⏎ ")
                                 for tc in tr.iter(W + "tc")]
                        if any(cells):
                            lines.append(framed("| ", join(cells, " | "), " |"))
            lines = [x for x in lines if x]
            if lines:
                name = Path(part).stem
                out.append(("Nội dung" if name == "document" else name, lines))
    return out, assets


def _docx(path: Path) -> list[tuple[str, list[str]]]:
    """Body (paragraphs; a table row as | a | b |), then headers, footers, notes, comments. Paragraphs inside
    content controls (table of contents...) too; a text box is a line "[khung chữ] ..." after its paragraph.
    A picture is a line ![ảnh](assets/<sha1>.<ext>) after its paragraph's text (in a table cell: in the cell)."""
    return _docx_read(path)[0]


def assets(path: Path, kind: str) -> dict[str, bytes]:
    """The pictures content.md links to (assets/<name> -> bytes)."""
    if kind == ".docx":
        return _docx_read(path)[1]
    if kind == ".pdf":
        return _pdf_read(path)[1]
    return _drawio_assets(path) if kind == ".drawio" else {}


def _pdf_png(img) -> bytes | None:
    """An image object of a PDF page as PNG (its own pixels, not the page around it); None when it cannot be read."""
    from .pdfcrop import _png
    try:
        bm = img.get_bitmap(render=False)
    except Exception:
        return None
    w, h, st, n = bm.width, bm.height, bm.stride, bm.n_channels
    buf = bytes(bm.buffer)
    if w < 16 or h < 16:                                  # bullets, lines: not a picture worth a line
        return None
    rows = b"".join(buf[y * st:y * st + w * n] for y in range(h))
    if n == 1:                                            # grey
        rgb = bytearray(w * h * 3)
        rgb[0::3] = rgb[1::3] = rgb[2::3] = rows
        return _png(bytes(rgb), w, h, w * 3, 3)
    px = bytearray(rows)
    if not bm.rev_byteorder:                              # pdfium: BGR / BGRx / BGRA -> RGB(A)
        px[0::n], px[2::n] = rows[2::n], rows[0::n]
    if n == 4 and bm.format == 3:                         # BGRx: the 4th byte is not alpha
        px = bytearray(b"".join(bytes(px[i:i + 3]) for i in range(0, len(px), 4)))
        return _png(bytes(px), w, h, w * 3, 3)
    return _png(bytes(px), w, h, w * n, n)


def _pdf_read(path: Path) -> tuple[list[tuple[str, list[str]]], dict[str, bytes]]:
    import hashlib
    import pypdfium2 as pdfium
    import pypdfium2.raw as raw
    out, assets = [], {}
    doc = pdfium.PdfDocument(str(path))
    try:
        for i in range(len(doc)):
            page = doc[i]
            text = page.get_textpage().get_text_range()
            lines = [x for x in (" ".join(t.split()) for t in text.splitlines()) if x]
            pics = []
            for obj in page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE], max_depth=5):
                png = _pdf_png(obj)
                if png:
                    name = f"assets/{hashlib.sha1(png).hexdigest()[:12]}.png"
                    assets[name] = png
                    pics.append(f"![ảnh]({name})")
            if not lines:
                lines = ["(trang không có lớp chữ: ảnh scan / hình vẽ)"]
            out.append((f"Trang {i + 1}", lines + pics))
    finally:
        doc.close()
    return out, assets


def _pdf(path: Path) -> list[tuple[str, list[str]]]:
    """The text of each page, then its pictures (![ảnh](assets/<sha1>.png), the image's own pixels)."""
    return _pdf_read(path)[0]


def _drawio(path: Path) -> list[tuple[str, list[str]]]:
    from .docread.drawio_read import page_lines, pages
    return [(p["name"], page_lines(p) or ["(trang trống)"]) for p in pages(path)]


def _drawio_assets(path: Path) -> dict[str, bytes]:
    from .docread.drawio_read import pages
    return {c["image"][0]: c["image"][1] for p in pages(path) for c in p["cells"]
            if c.get("image") and c["image"][1] is not None}


READERS = {".docx": _docx, ".pdf": _pdf, ".drawio": _drawio}


def read_bytes(data: bytes, kind: str) -> tuple[list[tuple[str, list[str]]], dict[str, bytes]]:
    """(sections, assets) of a version kept as bytes (a source.* from git). Comparing from the source, not from its
    content.md, keeps a diff free of what a newer reader adds (pictures, text boxes) to every line of an old version."""
    import tempfile
    with tempfile.TemporaryDirectory() as t:
        f = Path(t) / f"source{kind}"
        f.write_bytes(data)
        return sections(f, kind), assets(f, kind)


def sections(path: Path, kind: str) -> list[tuple[str, list[str]]]:
    return READERS[kind](path)


def to_markdown(secs: list[tuple[str, list[str]]]) -> str:
    return "".join(f"## {name}\n\n" + "\n".join(lines) + "\n\n" for name, lines in secs)


def from_markdown(text: str) -> list[tuple[str, list[str]]]:
    out: list[tuple[str, list[str]]] = []
    for block in re.split(r"(?m)^## ", text)[1:]:
        name, _, body = block.partition("\n")
        out.append((name.strip(), [x for x in body.splitlines() if x.strip()]))
    return out


# ------------------------------------------------------------------ comparing
def _span(a: int, b: int) -> str:
    return f"line {a + 1}" if b - a <= 1 else f"lines {a + 1}–{b}"


def describe(old: str, new: str) -> str:
    from .docread.docx_format import describe as d
    return d(old, new)


def diff_sections(old: list[tuple[str, list[str]]], new: list[tuple[str, list[str]]]) -> list[str]:
    """Excel-diff format, per part (page / diagram page / document part), parts matched by name."""
    out: list[str] = []
    a, b = dict(old), dict(new)
    for name in [n for n, _ in new] + [n for n, _ in old if n not in b]:
        if name not in a:
            out += [f"@@ {name} @@", f"+ sheet added ({len(b[name])} lines)"]
            continue
        if name not in b:
            out += [f"@@ {name} @@", f"- sheet removed ({len(a[name])} lines)"]
            continue
        for op, i1, i2, j1, j2 in hunks(a[name], b[name]):
            if op == "format":                 # same text, other formatting (Word): counted apart, as Excel's
                out.append(f"@@ {name} · formatting only @@")
                for k in range(i2 - i1):
                    out += [f"! {_span(j1 + k, j1 + k + 1)}: {describe(a[name][i1 + k], b[name][j1 + k])}",
                            f"- {a[name][i1 + k]}", f"+ {b[name][j1 + k]}"]
                continue
            what = {"insert": f"{_span(j1, j2)} (new content)", "delete": f"{_span(i1, i2)} (content removed)",
                    "replace": _span(j1, j2)}[op]
            out.append(f"@@ {name} · {what} @@")
            out += [f"- {x}" for x in a[name][i1:i2]] + [f"+ {x}" for x in b[name][j1:j2]]
    return out


def hunks(old: list[str], new: list[str]):
    """difflib's opcodes without "equal", a replaced block split where lines keep their text and change only
    their formatting: op "format" for those (Word), "replace" for the others. Only lines read from a source
    (docx_format.Line) know their text apart from their marks; any other line is its own text."""
    plain = lambda x: getattr(x, "plain", x)    # noqa: E731
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
        if op == "equal":
            continue
        if op != "replace" or i2 - i1 != j2 - j1:
            yield op, i1, i2, j1, j2
            continue
        k = 0
        while k < i2 - i1:                     # runs of pairs of one kind
            same = plain(old[i1 + k]) == plain(new[j1 + k])
            e = k
            while e < i2 - i1 and (plain(old[i1 + e]) == plain(new[j1 + e])) == same:
                e += 1
            yield ("format" if same else "replace"), i1 + k, i1 + e, j1 + k, j1 + e
            k = e


def compare_text(old: list | None, new: list) -> str:
    if old is None:
        return "(first version in the mirror)"
    lines = diff_sections(old, new)
    return "\n".join(lines) if lines else "(no content changes)"
