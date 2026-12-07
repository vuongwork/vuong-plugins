"""Pictures of what the converter cannot draw (charts, SmartArt, OLE), cut from render.pdf.

SharePoint renders the workbook to PDF (graph.download_pdf) exactly as Excel prints it. To find where a
drawing is on a page, cells with a unique one-word text are looked up in the page's text layer: their
position on the sheet and on the page give, per page, a linear map sheet point -> page point (x and
y apart: printing scales and pages break the sheet). The drawing's anchor goes through that map and
the region is rendered to PNG. No match, no picture: the report keeps its "open the original" box.

Needs pypdfium2 (optional: without it, nothing is cut). PNG written with zlib, no imaging library.
"""
from __future__ import annotations

import base64
import re
import struct
import zlib
from dataclasses import dataclass
from pathlib import Path

from openpyxl.utils import column_index_from_string

from .xlsx import stored_rows

EMU_PT = 12700
_TEXT = re.compile(r"^\S+(?: \S+){0,3}$")   # up to 4 words
MAX_WORDS = 4
MIN_ANCHORS = 3      # cells found on a page to trust its map
TOLERANCE = 4.0      # points: a found cell further than this from the fitted map is not counted


# ------------------------------------------------------------------ sheet geometry (points)
def _col_pt(width_chars: float) -> float:
    """Excel column width (characters of the default font, Calibri 11: 7 px) -> points."""
    px = int(((256 * width_chars + int(128 / 7)) / 256) * 7)
    return px * 0.75


@dataclass
class Grid:
    col_x: list[float]     # left edge of column i (1-based; index 0 unused)
    row_y: list[float]     # top edge of row i

    def x(self, col: int, off_emu: int = 0) -> float:
        return self.col_x[min(col, len(self.col_x) - 1)] + off_emu / EMU_PT

    def y(self, row: int, off_emu: int = 0) -> float:
        return self.row_y[min(row, len(self.row_y) - 1)] + off_emu / EMU_PT


def grid(ws, max_col: int = 200, max_row: int = 2000) -> Grid:
    fmt = ws.sheet_format
    dflt_w = fmt.defaultColWidth or (fmt.baseColWidth or 8) + 0.71
    dflt_h = fmt.defaultRowHeight or 15
    widths = {}
    for key, d in ws.column_dimensions.items():
        lo = d.min or column_index_from_string(key)
        hi = d.max or lo
        for c in range(lo, min(hi, max_col) + 1):
            widths[c] = 0.0 if d.hidden else _col_pt(d.width if d.width else dflt_w)
    col_x, x = [0.0, 0.0], 0.0
    for c in range(1, max_col + 1):
        x += widths.get(c, _col_pt(dflt_w))
        col_x.append(x)
    row_y, y = [0.0, 0.0], 0.0
    for r in range(1, max_row + 1):
        d = ws.row_dimensions.get(r) if r in ws.row_dimensions else None
        y += 0.0 if d is not None and d.hidden else (d.height if d is not None and d.height else dflt_h)
        row_y.append(y)
    return Grid(col_x, row_y)


def anchors_on_sheet(ws, g: Grid) -> dict[str, tuple[float, float, str]]:
    """Unique short cell texts (1-4 words) -> (x, y) of where the text sits on the sheet, and its alignment."""
    merged = {}
    for rng in ws.merged_cells.ranges:
        merged[(rng.min_row, rng.min_col)] = (rng.max_row, rng.max_col)
    seen: dict[str, list] = {}
    for row in stored_rows(ws):
        for c in row:
            v = c.value
            v = " ".join(str(v).split()) if v is not None else ""
            if len(v) < 2 or len(v) > 60 or not _TEXT.match(v):
                continue
            r2, c2 = merged.get((c.row, c.column), (c.row, c.column))
            left, right = g.x(c.column), g.x(c2 + 1)
            top, bottom = g.y(c.row), g.y(r2 + 1)
            default = "right" if isinstance(c.value, (int, float)) else "left"     # Excel's "General"
            h = (c.alignment.horizontal if c.alignment else None) or default
            x = {"center": (left + right) / 2, "centerContinuous": (left + right) / 2, "right": right}.get(h, left)
            seen.setdefault(v, []).append((x, (top + bottom) / 2, "center" if "center" in h else h))
    return {t: v[0] for t, v in seen.items() if len(v) == 1}


# ------------------------------------------------------------------ pdf words and per-page maps
def page_words(page) -> dict[str, tuple[float, float, float, float]]:
    """Words and runs of up to 4 words on one line, found once on the page -> (left, top, right, bottom),
    top-down points."""
    tp = page.get_textpage()
    n = tp.count_chars()
    text = tp.get_text_range(0, n) if n else ""
    h = page.get_height()
    words: list[tuple[str, tuple]] = []
    cur, box = [], None
    for i, ch in enumerate(text[:n]):
        if ch.isspace():
            if cur:
                words.append(("".join(cur), box))
            cur, box = [], None
            continue
        l, b, r, t = tp.get_charbox(i)
        cur.append(ch)
        box = (l, h - t, r, h - b) if box is None else (min(box[0], l), min(box[1], h - t), max(box[2], r), max(box[3], h - b))
    if cur:
        words.append(("".join(cur), box))
    seen: dict[str, list] = {}
    for i in range(len(words)):
        bx = None
        for k in range(i, min(i + MAX_WORDS, len(words))):
            w, b = words[k]
            if bx is not None and abs(b[1] - bx[1]) > 3:      # next line: stop the run
                break
            bx = b if bx is None else (min(bx[0], b[0]), min(bx[1], b[1]), max(bx[2], b[2]), max(bx[3], b[3]))
            seen.setdefault(" ".join(x for x, _ in words[i:k + 1]), []).append(bx)
    return {w: v[0] for w, v in seen.items() if len(v) == 1}


def _fit(pairs: list[tuple[float, float]]) -> tuple[float, float] | None:
    """Robust line page = a * sheet + b (median of pairwise slopes)."""
    slopes = sorted((q2 - q1) / (p2 - p1) for i, (p1, q1) in enumerate(pairs) for p2, q2 in pairs[i + 1:]
                    if abs(p2 - p1) > 5)
    if not slopes:
        return None
    a = slopes[len(slopes) // 2]
    if a <= 0:
        return None
    bs = sorted(q - a * p for p, q in pairs)
    return a, bs[len(bs) // 2]


@dataclass
class PageMap:
    page: int
    ax: float
    bx: float
    ay: float
    by: float
    found: int

    def to_page(self, x: float, y: float) -> tuple[float, float]:
        return self.ax * x + self.bx, self.ay * y + self.by

    def to_sheet(self, px: float, py: float) -> tuple[float, float]:
        return (px - self.bx) / self.ax, (py - self.by) / self.ay


def page_map(sheet_anchors: dict, words: dict, page: int) -> PageMap | None:
    xs, ys = [], []
    for t, (x, y, h) in sheet_anchors.items():
        if t in words:
            l, top, r, b = words[t]
            xs.append((x, {"center": (l + r) / 2, "right": r}.get(h, l)))
            ys.append((y, (top + b) / 2))
    if len(xs) < MIN_ANCHORS:
        return None
    fx, fy = _fit(xs), _fit(ys)
    if not fx or not fy:
        return None
    good = sum(1 for (x, px), (y, py) in zip(xs, ys)
               if abs(fx[0] * x + fx[1] - px) <= TOLERANCE and abs(fy[0] * y + fy[1] - py) <= TOLERANCE)
    return PageMap(page, fx[0], fx[1], fy[0], fy[1], good) if good >= MIN_ANCHORS else None


# ------------------------------------------------------------------ png
def _png(rgb: bytes, w: int, h: int, stride: int, n: int = 3) -> bytes:
    """n = 3: RGB, n = 4: RGBA."""
    raw = b"".join(b"\x00" + rgb[y * stride:y * stride + w * n] for y in range(h))

    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2 if n == 3 else 6, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def _print_box(ws, g: Grid) -> tuple[float, float, float, float]:
    """The sheet's print area in points (the whole sheet when none is set)."""
    from openpyxl.utils.cell import range_boundaries
    try:
        area = ws.print_area
        ref = (area[0] if isinstance(area, (list, tuple)) else area or "").split("!")[-1].replace("$", "")
        c1, r1, c2, r2 = range_boundaries(ref)
        return g.x(c1), g.y(r1), g.x(c2 + 1), g.y(r2 + 1)
    except Exception:
        return float("-inf"), float("-inf"), float("inf"), float("inf")


def _hatch(w: int, h: int) -> bytearray:
    """Light grey diagonal stripes on white (RGBA, opaque): the part of a drawing the PDF does not hold."""
    row = lambda y: b"".join(b"\xdd\xdd\xdd\xff" if (x + y) % 12 < 2 else b"\xff\xff\xff\xff" for x in range(w))
    return bytearray(b"".join(row(y) for y in range(h)))


def _paste(canvas: bytearray, cw: int, rgba: bytes, w: int, h: int, stride: int, ox: int, oy: int) -> None:
    ch = len(canvas) // (cw * 4)
    for y in range(h):
        cy = oy + y
        if not 0 <= cy < ch:
            continue
        x0, x1 = max(0, ox), min(cw, ox + w)
        if x1 > x0:
            canvas[(cy * cw + x0) * 4:(cy * cw + x1) * 4] = rgba[y * stride + (x0 - ox) * 4:y * stride + (x1 - ox) * 4]


def _under(page, box: tuple[float, float, float, float]) -> list:
    """What the page draws before the drawing in box (l, t, r, b, from the top) and that reaches into it: the
    cells beneath (text, fill, borders). The drawing starts at its frame, the first object of about the box's
    size there (Excel and LibreOffice print cells first, then the drawings over them). No frame: []."""
    l, t, r, b = box
    ph, bw, bh = page.get_height(), r - l, b - t
    objs = list(page.get_objects(max_depth=1))
    for i, o in enumerate(objs):
        L, B, R, T = o.get_bounds()
        if (abs((R - L) - bw) <= .08 * bw and abs((T - B) - bh) <= .08 * bh
                and abs((L + R - l - r) / 2) <= .15 * bw and abs((2 * ph - T - B - t - b) / 2) <= .15 * bh):
            return [o for o in objs[:i] if _meets(o, l, t, r, b, ph)]
    return []


def _meets(o, l, t, r, b, ph) -> bool:
    L, B, R, T = o.get_bounds()
    return R > l and L < r and ph - B > t and ph - T < b


# ------------------------------------------------------------------ public
class Cutter:
    """Open render.pdf once; cut(sheet ws, anchor) -> PNG bytes or None."""

    def __init__(self, pdf: Path | bytes | None):
        self.doc = None
        if not pdf:
            return
        try:
            import pypdfium2 as pdfium
        except ImportError:
            return
        self.doc = pdfium.PdfDocument(pdf if isinstance(pdf, bytes) else str(pdf))
        self.maps: dict[str, list[PageMap]] = {}

    def assign(self, wb) -> None:
        """Give each page to one sheet. Sheets print in workbook order, so pages go to sheets in order
        (non-decreasing), choosing the order that finds the most cells; template headers repeated on
        every sheet then do not pull a page to the wrong sheet."""
        self.words = [page_words(self.doc[i]) for i in range(len(self.doc))]   # only when a chart is cut
        sheets = [ws for ws in wb.worksheets if ws.sheet_state == "visible"]
        grids = [grid(ws) for ws in sheets]
        cand = [[page_map(anchors_on_sheet(ws, g), w, p) for ws, g in zip(sheets, grids)]
                for p, w in enumerate(self.words)]
        n, k = len(cand), len(sheets)
        best = [[0] * k for _ in range(n + 1)]
        for p in range(n - 1, -1, -1):
            for s in range(k - 1, -1, -1):
                here = (cand[p][s].found if cand[p][s] else 0) + best[p + 1][s]
                best[p][s] = max(here, best[p][s + 1] if s + 1 < k else 0)
        self.maps = {ws.title: ([], g) for ws, g in zip(sheets, grids)}
        s = 0
        for p in range(n):
            while s + 1 < k and best[p][s + 1] > (cand[p][s].found if cand[p][s] else 0) + best[p + 1][s]:
                s += 1
            if cand[p][s]:
                self.maps[sheets[s].title][0].append(cand[p][s])

    def _maps(self, ws) -> tuple[list[PageMap], Grid]:
        if ws.title not in self.maps:
            self.assign(ws.parent)
        return self.maps.get(ws.title) or ([], grid(ws))

    def cut(self, ws, frm: tuple[int, int, int, int], to: tuple[int, int, int, int] | None = None,
            ext_emu: tuple[int, int] | None = None, scale: float = 2.0) -> bytes | None:
        """frm / to = (col, row, col offset, row offset), 0-based as in the drawing XML."""
        if self.doc is None:
            return None
        maps, g = self._maps(ws)
        x1, y1 = g.x(frm[0] + 1, frm[2]), g.y(frm[1] + 1, frm[3])
        if to:
            x2, y2 = g.x(to[0] + 1, to[2]), g.y(to[1] + 1, to[3])
        elif ext_emu:
            x2, y2 = x1 + ext_emu[0] / EMU_PT, y1 + ext_emu[1] / EMU_PT
        else:
            return None
        px1, py1, px2, py2 = _print_box(ws, g)            # outside the print area nothing is printed
        parts = []              # (sheet box of the part, map): a drawing across a page break is on two pages
        for m in maps:
            page = self.doc[m.page]
            pw, ph = page.get_width(), page.get_height()
            sl, st = max(x1, px1), max(y1, py1)
            sr, sb = min(x2, px2), min(y2, py2)
            (l, t), (r, b) = m.to_page(sl, st), m.to_page(sr, sb)
            l, t, r, b = max(l, 0), max(t, 0), min(r, pw), min(b, ph)
            if r - l > 1 and b - t > 1:
                parts.append((m.to_sheet(l, t) + m.to_sheet(r, b), m))
        if not parts:
            return None
        import pypdfium2.raw as pdfium_c
        k = scale * max(m.ax for _, m in parts)                 # canvas pixels per sheet point
        w, h = max(1, round((x2 - x1) * k)), max(1, round((y2 - y1) * k))
        canvas = _hatch(w, h)                                   # not printed: hatched, not a blank chart
        for (sl, st, sr, sb), m in parts:
            page = self.doc[m.page]
            pw, ph = page.get_width(), page.get_height()
            (l, t), (r, b) = m.to_page(sl, st), m.to_page(sr, sb)
            # the cells beneath are drawn by the grid: out of the picture, its background clear (Excel shows
            # them through a chart without fill; two copies of a cell's text would not line up)
            under = _under(page, m.to_page(x1, y1) + m.to_page(x2, y2))
            for o in under:
                page.remove_obj(o)
            bm = page.render(scale=k / m.ax, crop=(l, ph - b, pw - r, t), rev_byteorder=True,
                             fill_color=(255, 255, 255, 0 if under else 255),
                             force_bitmap_format=pdfium_c.FPDFBitmap_BGRA)
            page.close()                     # loaded again from the file next time, with what was removed
            _paste(canvas, w, bytes(bm.buffer), bm.width, bm.height, bm.stride,
                   round((sl - x1) * k), round((st - y1) * k))
        return _png(bytes(canvas), w, h, w * 4, 4)

    def data_uri(self, *a, **kw) -> str | None:
        return png_uri(self.cut(*a, **kw))


def asset_name(sheet: str, frm: tuple[int, ...], to: tuple[int, ...]) -> str:
    """Where the picture of a chart is kept in the mirror: assets/pdf-<sheet>-<from>-<to>.png, by its anchor cells
    (0-based col, row as in the drawing XML). By anchor, not by number: `docs view` finds the picture of a version
    whose render.pdf is not committed from the chart's own anchor."""
    from openpyxl.utils import get_column_letter
    from .convert import safe_name
    a = f"{get_column_letter(frm[0] + 1)}{frm[1] + 1}-{get_column_letter(to[0] + 1)}{to[1] + 1}"
    return f"assets/pdf-{safe_name(sheet)}-{a}.png"


def png_uri(png: bytes | None) -> str | None:
    return "data:image/png;base64," + base64.b64encode(png).decode() if png else None
