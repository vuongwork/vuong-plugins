"""Draw an Excel chart as SVG from the chart part of the file (docsync/DESIGN.md §3, "Biểu đồ").

The data is Excel's own cache in the chart part (c:numCache / c:strCache): what Excel showed when the file
was saved, so no formula has to be evaluated. Drawn: column / bar (clustered, stacked, 100% stacked), line,
area, pie, doughnut, and bar + line + area on one plot. Anything else returns None: the caller falls back to
the picture cut from the printed page (pdfcrop), or to the "open the original" box.
"""
from __future__ import annotations

import html
import math
from dataclasses import dataclass, field

from lxml import etree

C = "http://schemas.openxmlformats.org/drawingml/2006/chart"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
N = {"c": C, "a": A}
FONT = "Calibri,Carlito,'Segoe UI',sans-serif"
INK, LINE = "#595959", "#d9d9d9"
TEXT_PX, TITLE_PX = 12, 18.7          # Excel's defaults: 9 pt and 14 pt at 96 dpi
DRAWN = {"barChart", "lineChart", "areaChart", "pieChart", "doughnutChart"}
esc = lambda s: html.escape(str(s), quote=True)  # noqa: E731


@dataclass
class Series:
    name: str
    cats: list[str]
    vals: list[float | None]
    color: str
    line: str | None = None             # stroke colour of a line series
    marker: bool = True


@dataclass
class Plot:
    kind: str                           # barChart / lineChart / areaChart / pieChart / doughnutChart
    series: list[Series] = field(default_factory=list)
    horizontal: bool = False            # bar chart with barDir="bar"
    grouping: str = "clustered"         # clustered / stacked / percentStacked / standard
    gap: float = 150.0                  # c:gapWidth, % of a bar's width
    hole: float = 50.0                  # c:holeSize of a doughnut


def _v(el, path: str, default=None):
    x = el.find(path, N) if el is not None else None
    return x.get("val", default) if x is not None else default


def _cache(ref, lookup=None) -> list[tuple[int, str]]:
    """(index, text) points of a c:strRef / c:numRef / c:strLit / c:numLit cache. A file written without the
    cache (openpyxl, some tools; Excel always writes it): the cells of the reference, through lookup(ref)."""
    if ref is None:
        return []
    pts = [(int(p.get("idx", "0")), (p.findtext("c:v", "", N) or "")) for p in ref.iter(f"{{{C}}}pt")]
    f = ref.findtext(".//c:f", None, N)
    if not pts and f and lookup:
        pts = [(i, v) for i, v in enumerate(lookup(f)) if v != ""]
    return pts


def _num(s: str) -> float | None:
    try:
        f = float(s)
    except ValueError:
        return None
    return f if math.isfinite(f) else None


def _rich(el) -> str:
    return "".join(t.text or "" for t in el.iter(f"{{{A}}}t")) if el is not None else ""


class Chart:
    def __init__(self, xml: bytes, color, accents: list[str], lookup=None):
        """color(element) -> css colour or None (drawing_html's theme-aware reader); accents: accent1..6;
        lookup("'Sheet'!$A$1:$A$9") -> the cells' values as text, for a chart saved without its data cache."""
        self.lookup = lookup
        self.root = etree.fromstring(xml)
        self.color, self.accents = color, accents or ["#4472c4", "#ed7d31", "#a5a5a5", "#ffc000", "#5b9bd5", "#70ad47"]
        self.chart = self.root.find("c:chart", N)
        self.area = self.chart.find("c:plotArea", N) if self.chart is not None else None
        self.plots: list[Plot] = []
        self.ok = self.area is not None and self._read()

    # ------------------------------------------------------------ reading
    def _accent(self, i: int) -> str:
        """Excel's series colours: accent 1..6, then the same darker, then lighter."""
        base = self.accents[i % len(self.accents)].lstrip("#")
        k = (1.0, 0.6, 1.4)[(i // len(self.accents)) % 3]
        rgb = [int(base[j:j + 2], 16) for j in (0, 2, 4)]
        rgb = [round(c * k) if k < 1 else round(c + (255 - c) * (k - 1)) for c in rgb]
        return "#" + "".join(f"{min(255, max(0, c)):02x}" for c in rgb)

    def _fill(self, sppr, default: str | None) -> str | None:
        if sppr is None:
            return default
        if sppr.find("a:noFill", N) is not None:
            return None
        f = sppr.find("a:solidFill", N)
        return (self.color(f) or default) if f is not None else default

    def _stroke(self, sppr, default: str | None) -> str | None:
        ln = sppr.find("a:ln", N) if sppr is not None else None
        if ln is None:
            return default
        if ln.find("a:noFill", N) is not None:
            return None
        f = ln.find("a:solidFill", N)
        return (self.color(f) or default) if f is not None else default

    def _read(self) -> bool:
        kinds = [k for k in self.area if isinstance(k.tag, str) and etree.QName(k).localname.endswith("Chart")]
        if not kinds or any(etree.QName(k).localname not in DRAWN for k in kinds):
            return False
        pies = [k for k in kinds if etree.QName(k).localname in ("pieChart", "doughnutChart")]
        if pies and len(kinds) > 1:
            return False
        axes = {tuple(a.get("val") for a in k.findall("c:axId", N)) for k in kinds}
        if len(axes) > 1:                                   # a secondary axis: not drawn here
            return False
        n = 0
        for k in kinds:
            kind = etree.QName(k).localname
            p = Plot(kind, horizontal=_v(k, "c:barDir") == "bar",
                     grouping=_v(k, "c:grouping", "clustered" if kind == "barChart" else "standard"),
                     gap=float(_v(k, "c:gapWidth", "150")), hole=float(_v(k, "c:holeSize", "50")))
            markers = _v(k, "c:marker", "1") not in ("0", "false")
            for s in k.findall("c:ser", N):
                tx = s.find("c:tx", N)
                name = (_cache(tx, self.lookup)[0][1] if _cache(tx, self.lookup) else (tx.findtext("c:v", "", N) if tx is not None else "")) \
                    or f"Series{n + 1}"
                cat = s.find("c:cat", N)
                vals = _cache(s.find("c:val", N), self.lookup)
                count = max([int(x.get("val")) for x in s.iter(f"{{{C}}}ptCount")] + [i + 1 for i, _ in vals] + [0])
                cats = dict(_cache(cat, self.lookup))
                vmap = dict(vals)
                sppr = s.find("c:spPr", N)
                fill = self._fill(sppr, self._accent(n))
                line = self._stroke(sppr, self._accent(n)) if kind == "lineChart" else None
                sym = _v(s, "c:marker/c:symbol")
                p.series.append(Series(name, [cats.get(i, str(i + 1)) for i in range(count)],
                                       [_num(vmap[i]) if i in vmap else None for i in range(count)],
                                       fill or "none", line, markers and sym != "none"))
                n += 1
            self.plots.append(p)
        return bool(self.plots)

    def title(self) -> str | None:
        t = self.chart.find("c:title", N)
        if _v(self.chart, "c:autoTitleDeleted") in ("1", "true"):
            return None if t is None else (_rich(t.find("c:tx", N)) or None)
        if t is not None:
            tx = t.find("c:tx", N)
            text = _rich(tx) or ("".join(v for _, v in _cache(tx)) if tx is not None else "")
            if text:
                return text
        every = [s for p in self.plots for s in p.series]
        if len(every) == 1:
            return every[0].name                            # Excel titles a one-series chart with its name
        return "Chart Title" if t is not None else None

    # ------------------------------------------------------------ drawing
    def svg(self, w: float, h: float) -> str:
        out: list[str] = []
        bg = self._fill(self.root.find("c:spPr", N), "#ffffff")
        border = self._stroke(self.root.find("c:spPr", N), LINE)
        out.append(f'<rect x="0.5" y="0.5" width="{w - 1:.1f}" height="{h - 1:.1f}" fill="{bg or "none"}"'
                   f' stroke="{border or "none"}"/>')
        top, left, right, bottom = 8.0, 10.0, w - 10, h - 8
        title = self.title()
        if title:
            out.append(_text(w / 2, top + TITLE_PX, title, TITLE_PX, "middle"))
            top += TITLE_PX + 10
        legend = self.chart.find("c:legend", N)
        pie = self.plots[0].kind in ("pieChart", "doughnutChart")
        entries = ([(c, self._accent(i)) for i, c in enumerate(self.plots[0].series[0].cats)] if pie and self.plots[0].series
                   else [(s.name, s.line or s.color) for p in self.plots for s in p.series])
        if legend is not None and entries:
            pos = _v(legend, "c:legendPos", "r")
            box, out_l = _legend(entries, pos, left, top, right, bottom)
            out += out_l
            left, top, right, bottom = box
        if pie:
            out += self._pie(left, top, right, bottom)
        else:
            out += self._axes_and_plots(left, top, right, bottom)
        return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:.1f} {h:.1f}" width="100%" height="100%" '
                f'preserveAspectRatio="none" font-family="{FONT}">{"".join(out)}</svg>')

    def _scale(self, plot_h: float) -> tuple[float, float, float]:
        vals: list[float] = []
        for p in self.plots:
            if p.grouping in ("stacked", "percentStacked") and p.kind != "lineChart":
                if p.grouping == "percentStacked":
                    vals += [0.0, 1.0]
                    continue
                n = max((len(s.vals) for s in p.series), default=0)
                for i in range(n):
                    col = [s.vals[i] for s in p.series if i < len(s.vals) and s.vals[i] is not None]
                    vals += [sum(v for v in col if v > 0), sum(v for v in col if v < 0)]
            else:
                vals += [v for s in p.series for v in s.vals if v is not None]
        ax = self.area.find("c:valAx", N)
        lo, hi = _v(ax, "c:scaling/c:min"), _v(ax, "c:scaling/c:max")
        return _nice(min(vals + [0.0]), max(vals + [0.0]), _num(lo or "") if lo else None,
                     _num(hi or "") if hi else None, max(2, min(10, int(plot_h // 22))))

    def _axes_and_plots(self, left, top, right, bottom) -> list[str]:
        out: list[str] = []
        horizontal = any(p.horizontal for p in self.plots)
        cat_ax, val_ax = self.area.find("c:catAx", N), self.area.find("c:valAx", N)
        show_cat = _v(cat_ax, "c:delete", "0") not in ("1", "true")
        show_val = _v(val_ax, "c:delete", "0") not in ("1", "true")
        n = max((len(s.vals) for p in self.plots for s in p.series), default=0) or 1
        cats = next((s.cats for p in self.plots for s in p.series if s.cats), [str(i + 1) for i in range(n)])
        length = (right - left) if horizontal else (bottom - top)
        lo, hi, step = self._scale(length - 2 * TEXT_PX)
        pct = any(p.grouping == "percentStacked" for p in self.plots)
        ticks = [lo + i * step for i in range(int(round((hi - lo) / step)) + 1)]
        labels = [_fmt(t, step, pct) for t in ticks]
        lab_w = max((len(x) for x in labels), default=1) * TEXT_PX * 0.55
        cat_w = max((len(str(c)) for c in cats), default=1) * TEXT_PX * 0.55
        if horizontal:
            pl, pr, pt, pb = left + (cat_w + 6 if show_cat else 0), right - 4, top + 2, bottom - (TEXT_PX + 6 if show_val else 0)
        else:
            pl, pr, pt, pb = left + (lab_w + 6 if show_val else 0), right - 4, top + 6, bottom - (TEXT_PX + 8 if show_cat else 0)

        def vpos(v: float) -> float:
            f = (v - lo) / (hi - lo) if hi > lo else 0
            return pl + f * (pr - pl) if horizontal else pb - f * (pb - pt)

        grid = val_ax is not None and val_ax.find("c:majorGridlines", N) is not None
        for t, lab in zip(ticks, labels):
            p = vpos(t)
            if grid:
                out.append(_line(p, pt, p, pb) if horizontal else _line(pl, p, pr, p))
            if show_val:
                out.append(_text(p, pb + TEXT_PX + 3, lab, TEXT_PX, "middle") if horizontal
                           else _text(pl - 5, p + TEXT_PX * 0.35, lab, TEXT_PX, "end"))
        base = vpos(max(lo, min(0.0, hi)))
        out.append(_line(base, pt, base, pb) if horizontal else _line(pl, base, pr, base))
        slot = ((pb - pt) if horizontal else (pr - pl)) / n

        def cpos(i: int) -> float:                           # the middle of category i
            return (pt + slot * (i + 0.5)) if horizontal else (pl + slot * (i + 0.5))

        if show_cat:
            every = max(1, math.ceil(n * cat_w / max(1.0, (pb - pt) if horizontal else (pr - pl))))
            for i in range(0, n, every if not horizontal else 1):
                c = cats[i] if i < len(cats) else str(i + 1)
                out.append(_text(pl - 5, cpos(i) + TEXT_PX * 0.35, c, TEXT_PX, "end") if horizontal
                           else _text(cpos(i), pb + TEXT_PX + 3, c, TEXT_PX, "middle"))
        for p in self.plots:
            if p.kind == "barChart":
                out += _bars(p, n, slot, cpos, vpos, horizontal)
            elif p.kind == "areaChart":
                out += _areas(p, n, cpos, vpos, base)
            else:
                out += _lines(p, n, cpos, vpos)
        return out

    def _pie(self, left, top, right, bottom) -> list[str]:
        p = self.plots[0]
        if not p.series:
            return []
        vals = [max(0.0, v or 0.0) for v in p.series[0].vals]
        total = sum(vals)
        cx, cy = (left + right) / 2, (top + bottom) / 2
        r = max(4.0, min(right - left, bottom - top) / 2 - 4)
        if total <= 0:
            return [f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="none" stroke="{LINE}"/>']
        out, a = [], -math.pi / 2
        hole = r * p.hole / 100 if p.kind == "doughnutChart" else 0
        for i, v in enumerate(vals):
            if v <= 0:
                continue
            b = a + 2 * math.pi * v / total
            out.append(f'<path d="{_arc(cx, cy, r, hole, a, b)}" fill="{self._accent(i)}" stroke="#fff"/>')
            a = b
        return out


# ------------------------------------------------------------------ pieces
def _text(x, y, s, size, anchor) -> str:
    return (f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" fill="{INK}" text-anchor="{anchor}">'
            f'{esc(s)}</text>')


def _line(x1, y1, x2, y2, color=LINE) -> str:
    return f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{color}" stroke-width="1"/>'


def _legend(entries, pos, left, top, right, bottom):
    """Legend entries at pos (r, l, t, b, tr): -> (plot box left, top, right, bottom, what was drawn)."""
    out, sw = [], 8
    widths = [sw + 4 + len(name) * TEXT_PX * 0.55 for name, _ in entries]
    if pos in ("t", "b"):                                 # in rows, centred, wrapped as Excel does
        rows, cur, cur_w, room = [], [], 0.0, right - left
        for e, wd in zip(entries, widths):
            if cur and cur_w + 12 + wd > room:
                rows.append((cur, cur_w)); cur, cur_w = [], 0.0
            cur_w += (12 if cur else 0) + wd
            cur.append((e, wd))
        rows.append((cur, cur_w))
        lh = TEXT_PX + 4
        y = top + TEXT_PX if pos == "t" else bottom - (len(rows) - 1) * lh - 2
        for row, row_w in rows:
            x = (left + right - row_w) / 2
            for (name, color), wd in row:
                out.append(f'<rect x="{x:.1f}" y="{y - sw:.1f}" width="{sw}" height="{sw}" fill="{color}"/>')
                out.append(_text(x + sw + 4, y, name, TEXT_PX, "start"))
                x += wd + 12
            y += lh
        used = len(rows) * lh + 6
        return ((left, top + used, right, bottom) if pos == "t" else (left, top, right, bottom - used)), out
    wd = max(widths) + 6
    x = right - wd if pos in ("r", "tr") else left
    y = (top + bottom) / 2 - len(entries) * (TEXT_PX + 4) / 2 + TEXT_PX if pos != "tr" else top + TEXT_PX
    for name, color in entries:
        out.append(f'<rect x="{x:.1f}" y="{y - sw:.1f}" width="{sw}" height="{sw}" fill="{color}"/>')
        out.append(_text(x + sw + 4, y, name, TEXT_PX, "start"))
        y += TEXT_PX + 4
    return ((left, top, right - wd - 6, bottom) if pos in ("r", "tr") else (left + wd + 6, top, right, bottom)), out


def _bars(p: Plot, n, slot, cpos, vpos, horizontal) -> list[str]:
    out = []
    stacked = p.grouping in ("stacked", "percentStacked")
    k = 1 if stacked else max(1, len(p.series))
    bw = slot / (k + p.gap / 100)
    for i in range(n):
        totals = [s.vals[i] for s in p.series if i < len(s.vals) and s.vals[i] is not None]
        whole = sum(abs(v) for v in totals) or 1.0
        pos_acc = neg_acc = 0.0
        for j, s in enumerate(p.series):
            v = s.vals[i] if i < len(s.vals) else None
            if v is None:
                continue
            if p.grouping == "percentStacked":
                v = v / whole
            if stacked:
                start = pos_acc if v >= 0 else neg_acc
                end = start + v
                if v >= 0:
                    pos_acc = end
                else:
                    neg_acc = end
                off = -bw / 2
            else:
                start, end = 0.0, v
                off = -k * bw / 2 + j * bw
            a, b = sorted((vpos(start), vpos(end)))
            c = cpos(i) + off
            out.append(f'<rect x="{a:.1f}" y="{c:.1f}" width="{b - a:.1f}" height="{bw:.1f}" fill="{s.color}"/>'
                       if horizontal else
                       f'<rect x="{c:.1f}" y="{a:.1f}" width="{bw:.1f}" height="{b - a:.1f}" fill="{s.color}"/>')
    return out


def _stacked_vals(p: Plot, n: int) -> list[list[float | None]]:
    """Each series' values as drawn: stacked on the ones before it when the plot is stacked."""
    if p.grouping not in ("stacked", "percentStacked"):
        return [s.vals for s in p.series]
    out, acc = [], [0.0] * n
    whole = [sum(abs(s.vals[i] or 0) for s in p.series if i < len(s.vals)) or 1.0 for i in range(n)]
    for s in p.series:
        row = []
        for i in range(n):
            v = s.vals[i] if i < len(s.vals) else None
            if v is None:
                row.append(None)
                continue
            acc[i] += v / whole[i] if p.grouping == "percentStacked" else v
            row.append(acc[i])
        out.append(row)
    return out


def _lines(p: Plot, n, cpos, vpos) -> list[str]:
    out = []
    for s, vals in zip(p.series, _stacked_vals(p, n)):
        color = s.line or s.color
        pts = [(cpos(i), vpos(v)) for i, v in enumerate(vals[:n]) if v is not None]
        if len(pts) > 1:
            out.append(f'<polyline points="{" ".join(f"{x:.1f},{y:.1f}" for x, y in pts)}" fill="none" '
                       f'stroke="{color}" stroke-width="2.25" stroke-linejoin="round"/>')
        if s.marker:
            out += [f'<circle cx="{x:.1f}" cy="{y:.1f}" r="2.5" fill="{color}"/>' for x, y in pts]
    return out


def _areas(p: Plot, n, cpos, vpos, base) -> list[str]:
    out, below = [], None
    for s, vals in zip(p.series, _stacked_vals(p, n)):
        pts = [(cpos(i), vpos(v if v is not None else 0)) for i, v in enumerate(vals[:n])]
        if not pts:
            continue
        floor = below if below and p.grouping != "standard" else [(x, base) for x, _ in pts]
        poly = pts + list(reversed(floor))
        out.append(f'<polygon points="{" ".join(f"{x:.1f},{y:.1f}" for x, y in poly)}" fill="{s.color}" '
                   f'fill-opacity="{1 if p.grouping != "standard" else 0.85}"/>')
        below = pts
    return out


def _arc(cx, cy, r, hole, a, b) -> str:
    large = 1 if b - a > math.pi else 0
    if b - a >= 2 * math.pi - 1e-6:
        b = a + 2 * math.pi - 1e-4
    p = lambda rr, t: (cx + rr * math.cos(t), cy + rr * math.sin(t))  # noqa: E731
    (x1, y1), (x2, y2) = p(r, a), p(r, b)
    if hole:
        (x3, y3), (x4, y4) = p(hole, b), p(hole, a)
        return (f"M{x1:.1f},{y1:.1f}A{r:.1f},{r:.1f} 0 {large} 1 {x2:.1f},{y2:.1f}"
                f"L{x3:.1f},{y3:.1f}A{hole:.1f},{hole:.1f} 0 {large} 0 {x4:.1f},{y4:.1f}Z")
    return f"M{cx:.1f},{cy:.1f}L{x1:.1f},{y1:.1f}A{r:.1f},{r:.1f} 0 {large} 1 {x2:.1f},{y2:.1f}Z"


def _nice(lo: float, hi: float, fix_lo: float | None, fix_hi: float | None, most: int) -> tuple[float, float, float]:
    """Axis (min, max, step) on round numbers, about `most` steps at most; no data: 0 to 1 as Excel."""
    if fix_lo is not None:
        lo = fix_lo
    if fix_hi is not None:
        hi = fix_hi
    if hi <= lo:
        hi = lo + 1
    raw = (hi - lo) / most
    mag = 10 ** math.floor(math.log10(raw))
    step = next(m * mag for m in (1, 2, 5, 10) if m * mag >= raw - 1e-12)
    lo2 = lo if fix_lo is not None else math.floor(lo / step + 1e-9) * step
    hi2 = hi if fix_hi is not None else math.ceil(hi / step - 1e-9) * step
    return lo2, hi2, step


def _fmt(v: float, step: float, pct: bool) -> str:
    if pct:
        return f"{v * 100:.0f}%"
    dec = max(0, -math.floor(math.log10(step) + 1e-9)) if step < 1 else 0
    s = f"{v:,.{dec}f}"
    if "." in s:                                        # Excel's General format: 1, 0.8, 2.5
        s = s.rstrip("0").rstrip(".")
    return "0" if s.strip("-0.,") == "" else s


def chart_svg(xml: bytes, w_px: float, h_px: float, color, accents: list[str], lookup=None) -> str | None:
    """The chart part's SVG at that size, or None when this chart is not one drawn here."""
    try:
        ch = Chart(xml, color, accents, lookup)
    except etree.XMLSyntaxError:
        return None
    return ch.svg(w_px, h_px) if ch.ok else None
