"""Draw a sheet's DrawingML objects (pictures, shapes, text boxes, connectors, groups) as HTML.

Part of the *document* layer (docsync/DESIGN.md §3): drawn over the cells at their anchor, like Excel.
Positions are emitted as anchors (cell + EMU offset); the page's JS turns them into pixels from the
real grid, so they follow column widths, row heights, removed-row bands and zoom.
Inside an anchor, children of groups are placed in percent of the group box.
What cannot be drawn faithfully is counted in `gaps` and shown in the "Chưa hiển thị" line.
"""
from __future__ import annotations

import base64
import colorsys
import html
import posixpath
from collections import Counter

from lxml import etree

from .chart_svg import C as CHART, chart_svg
from .convert import NS, _rels, theme_palette

EMU_PX = 9525          # 914400 EMU per inch / 96 px per inch
EMU_PT = 12700
A = NS["a"]
_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
         ".bmp": "image/bmp", ".svg": "image/svg+xml", ".emf": "image/emf", ".wmf": "image/wmf"}
_SCHEME = {"lt1": 0, "bg1": 0, "dk1": 1, "tx1": 1, "lt2": 2, "bg2": 2, "dk2": 3, "tx2": 3,
           "accent1": 4, "accent2": 5, "accent3": 6, "accent4": 7, "accent5": 8, "accent6": 9,
           "hlink": 10, "folHlink": 11}
_EXACT = {"rect", "roundRect", "ellipse", "line", "straightConnector1"}  # drawn exactly; others ≈ rect
esc = lambda s: html.escape(str(s), quote=True)  # noqa: E731


def _q(el, path):
    return el.find(path, NS) if el is not None else None


class _Ctx:
    def __init__(self, z, rels):
        self.z, self.rels = z, rels
        self.palette = theme_palette(z)
        self.gaps: Counter = Counter()
        self.picture: str | None = None    # data URI cut from render.pdf for the current anchor
        self.size: tuple[float, float] | None = None   # px size of the current anchor, for charts
        self.lookup = None                                # ref -> cell values (chart_svg)

    # ------------------------------------------------------------ colour
    def color(self, el) -> str | None:
        """a:solidFill / a:*Clr container -> css colour (None = not set)."""
        if el is None:
            return None
        c = next((x for x in el if isinstance(x.tag, str) and etree.QName(x).localname.endswith("Clr")), None)
        if c is None:
            return None
        tag = etree.QName(c).localname
        if tag == "srgbClr":
            rgb = c.get("val")
        elif tag == "sysClr":
            rgb = c.get("lastClr") or "000000"
        elif tag == "schemeClr":
            i = _SCHEME.get(c.get("val"))
            rgb = self.palette[i] if i is not None and i < len(self.palette) else "000000"
        elif tag == "prstClr":
            return {"black": "#000", "white": "#fff", "red": "#f00"}.get(c.get("val"), "#000")
        else:
            return None
        r, g, b = (int(rgb[i:i + 2], 16) / 255 for i in (0, 2, 4))
        alpha = 1.0
        for m in c:
            if not isinstance(m.tag, str):
                continue
            n, v = etree.QName(m).localname, int(m.get("val", "100000")) / 100000
            if n in ("lumMod", "lumOff"):
                h, l, s = colorsys.rgb_to_hls(r, g, b)
                l = min(1.0, l * v) if n == "lumMod" else min(1.0, l + v)
                r, g, b = colorsys.hls_to_rgb(h, l, s)
            elif n == "shade":
                r, g, b = r * v, g * v, b * v
            elif n == "tint":
                r, g, b = (x + (1 - x) * (1 - v) for x in (r, g, b))
            elif n == "alpha":
                alpha = v
        rgb = "".join(f"{round(max(0, min(1, x)) * 255):02x}" for x in (r, g, b))
        return f"#{rgb}" if alpha >= 1 else f"rgba({int(rgb[:2], 16)},{int(rgb[2:4], 16)},{int(rgb[4:], 16)},{alpha:.2f})"

    def fill(self, sppr, style) -> str:
        if _q(sppr, "a:noFill") is not None:
            return "transparent"
        c = self.color(_q(sppr, "a:solidFill"))
        if c:
            return c
        if _q(sppr, "a:gradFill") is not None:      # gradient: use its first stop
            return self.color(_q(sppr, "a:gradFill/a:gsLst/a:gs")) or "transparent"
        ref = _q(style, "a:fillRef")
        if ref is not None and ref.get("idx", "0") != "0":
            return self.color(ref) or "transparent"
        return "transparent"

    def line(self, sppr, style) -> tuple[str, float, str]:
        """-> (colour or 'none', width px, css style)."""
        ln = _q(sppr, "a:ln")
        if ln is not None and _q(ln, "a:noFill") is not None:
            return "none", 0, "solid"
        c = self.color(_q(ln, "a:solidFill"))
        if c is None:
            ref = _q(style, "a:lnRef")
            c = self.color(ref) if ref is not None and ref.get("idx", "0") != "0" else None
        if c is None:
            return "none", 0, "solid"
        w = int(ln.get("w")) / EMU_PX if ln is not None and ln.get("w") else 0.75 * 4 / 3
        dash = _q(ln, "a:prstDash")
        kind = "solid" if dash is None or dash.get("val") == "solid" else (
            "dotted" if "Dot" in dash.get("val") and "Dash" not in dash.get("val") else "dashed")
        return c, max(w, 1.0), kind

    # ------------------------------------------------------------ text
    def text(self, el, style) -> str:
        body = _q(el, ".//xdr:txBody") if el is not None else None
        if body is None:
            return ""
        font_c = self.color(_q(style, "a:fontRef")) or "#000"
        bp = _q(body, "a:bodyPr")
        anchor = {"t": "flex-start", "ctr": "center", "b": "flex-end"}.get(bp.get("anchor") if bp is not None else "t", "flex-start")
        ins = [int(bp.get(k, d)) / EMU_PX if bp is not None else d / EMU_PX
               for k, d in (("tIns", 45720), ("rIns", 91440), ("bIns", 45720), ("lIns", 91440))]
        wrap = "normal" if bp is None or bp.get("wrap") != "none" else "nowrap"
        paras, any_text = [], False
        for p in body.findall("a:p", NS):
            ppr = _q(p, "a:pPr")
            align = {"ctr": "center", "r": "right", "just": "justify"}.get(ppr.get("algn") if ppr is not None else "", "left")
            runs, size, has = [], None, False
            for r in p:
                if not isinstance(r.tag, str):
                    continue
                n = etree.QName(r).localname
                if n == "br":
                    runs.append("<br>")
                    continue
                if n not in ("r", "fld"):
                    continue
                rpr = _q(r, "a:rPr")
                css = []
                if rpr is not None:
                    if rpr.get("sz"):
                        size = int(rpr.get("sz")) / 100
                        css.append(f"font-size:{size}pt")
                    if rpr.get("b") == "1":
                        css.append("font-weight:700")
                    if rpr.get("i") == "1":
                        css.append("font-style:italic")
                    if rpr.get("u") and rpr.get("u") != "none":
                        css.append("text-decoration:underline")
                    c = self.color(_q(rpr, "a:solidFill"))
                    if c:
                        css.append(f"color:{c}")
                    face = _q(rpr, "a:latin")
                    if face is not None and face.get("typeface") and not face.get("typeface").startswith("+"):
                        css.append(f"font-family:'{esc(face.get('typeface'))}',sans-serif")
                t = esc(_q(r, "a:t").text or "") if _q(r, "a:t") is not None else ""
                has = has or bool(t.strip())
                runs.append(f'<span style="{";".join(css)}">{t}</span>' if css else t)
            end = _q(p, "a:endParaRPr")
            if not runs and end is not None and end.get("sz"):
                size = int(end.get("sz")) / 100
            any_text = any_text or has
            paras.append(f'<p style="text-align:{align}{f";font-size:{size}pt" if size and not runs else ""}">'
                         f'{"".join(runs) or "&#8203;"}</p>')
        if not any_text:
            return ""
        return (f'<div class="tx" style="justify-content:{anchor};color:{font_c};white-space:{wrap};'
                f'padding:{ins[0]:.1f}px {ins[1]:.1f}px {ins[2]:.1f}px {ins[3]:.1f}px">{"".join(paras)}</div>')

    # ------------------------------------------------------------ objects
    def chart(self, frame) -> str | None:
        """A chart frame drawn from its chart part (chart_svg), or None: not a chart, or not one drawn there."""
        ref = frame.find(f".//{{{CHART}}}chart")
        part = self.rels.get(ref.get(f"{{{NS['r']}}}id")) if ref is not None else None
        if not part or part not in self.z.namelist():
            return None
        ext = _q(frame, "xdr:xfrm/a:ext")
        w, h = self.size or ((int(ext.get("cx", 0)) / EMU_PX, int(ext.get("cy", 0)) / EMU_PX) if ext is not None else (0, 0))
        if w < 20 or h < 20:
            w, h = 480, 288                                  # Excel's default chart size
        return chart_svg(self.z.read(part), w, h, self.color, ["#" + c for c in self.palette[4:10]], self.lookup)

    def obj(self, el, box: str) -> str:
        tag = etree.QName(el).localname
        if tag == "AlternateContent":
            choice = _q(el, "mc:Choice")
            kids = [k for k in (choice if choice is not None else []) if isinstance(k.tag, str)]
            return "".join(self.obj(k, box) for k in kids)
        style = _q(el, "xdr:style")
        if tag == "grpSp":
            g = _q(el, "xdr:grpSpPr/a:xfrm")
            ch = (_xfrm(g, "a:chOff"), _xfrm(g, "a:chExt")) if g is not None else None
            kids = []
            for k in el:
                if not isinstance(k.tag, str) or etree.QName(k).localname in ("nvGrpSpPr", "grpSpPr"):
                    continue
                src = k
                if etree.QName(k).localname == "AlternateContent":
                    c = _q(k, "mc:Choice")
                    src = c[0] if c is not None and len(c) else None
                kx = None
                if src is not None:
                    kx = _q(src, "xdr:spPr/a:xfrm")
                    if kx is None:
                        kx = _q(src, "xdr:grpSpPr/a:xfrm")
                kids.append(self.obj(k, _child_box(kx, ch)))
            return f'<div class="dg" style="{box}">{"".join(kids)}</div>'
        if tag == "graphicFrame":
            svg = self.chart(el)
            if svg:
                return (f'<div class="dchart" style="{box}" title="Biểu đồ vẽ lại từ dữ liệu trong file '
                        f'(không giống Excel 100%)">{svg}</div>')
        if tag == "graphicFrame" and self.picture:
            return (f'<img class="dpdf" style="{box}object-fit:fill" src="{self.picture}" '
                    f'alt="biểu đồ" title="Ảnh cắt từ bản in (PDF SharePoint xuất). Phần gạch chéo: không có trong bản in (ngoài vùng in), mở file gốc để xem">')
        if tag == "graphicFrame":
            self.gaps["biểu đồ / SmartArt"] += 1
            return f'<div class="dx" style="{box}"><span>Biểu đồ — mở file gốc để xem</span></div>'
        sppr = _q(el, "xdr:spPr")
        xf = _q(sppr, "a:xfrm")
        rot = int(xf.get("rot", 0)) / 60000 if xf is not None else 0
        flip = ("scaleX(-1) " if xf is not None and xf.get("flipH") == "1" else "") + \
               ("scaleY(-1)" if xf is not None and xf.get("flipV") == "1" else "")
        tf = f"transform:rotate({rot:g}deg) {flip};" if rot or flip else ""
        geom = _q(sppr, "a:prstGeom")
        prst = geom.get("prst") if geom is not None else ("custom" if _q(sppr, "a:custGeom") is not None else "rect")
        color, w, kind = self.line(sppr, style)
        if tag == "cxnSp" or prst in ("line", "straightConnector1") or prst.startswith(("bentConnector", "curvedConnector")):
            if prst.startswith("curvedConnector"):
                self.gaps["đường nối cong (vẽ thẳng)"] += 1
            ln = _q(sppr, "a:ln")
            head = _q(ln, "a:headEnd") is not None and _q(ln, "a:headEnd").get("type", "none") != "none"
            tail = _q(ln, "a:tailEnd") is not None and _q(ln, "a:tailEnd").get("type", "none") != "none"
            fh, fv = xf is not None and xf.get("flipH") == "1", xf is not None and xf.get("flipV") == "1"
            x1, x2 = (100, 0) if fh else (0, 100)
            y1, y2 = (100, 0) if fv else (0, 100)
            # path in percent of the box (no viewBox, so arrow heads keep their size)
            if prst == "bentConnector2":
                pts = [(x1, y1), (x2, y1), (x2, y2)]
            elif prst.startswith("bentConnector"):
                gd = _q(geom, "a:avLst/a:gd")
                adj = int(gd.get("fmla", "val 50000").split()[-1]) / 1000 if gd is not None else 50
                mx = x1 + (x2 - x1) * adj / 100
                pts = [(x1, y1), (mx, y1), (mx, y2), (x2, y2)]
            else:
                pts = [(x1, y1), (x2, y2)]
            c = color if color != "none" else "#000"
            rot_tf = f"transform:rotate({rot:g}deg);" if rot else ""
            mk = lambda end: (f'<marker id="{{m}}{end}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" '  # noqa: E731
                              f'orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="{c}"/></marker>')
            defs = (mk("h") if head else "") + (mk("t") if tail else "")
            segs = []
            for k, ((ax, ay), (bx, by)) in enumerate(zip(pts, pts[1:])):
                segs.append(f'<line x1="{ax:g}%" y1="{ay:g}%" x2="{bx:g}%" y2="{by:g}%" stroke="{c}" '
                            f'stroke-width="{w:.2f}" stroke-linecap="square"'
                            + (' stroke-dasharray="4 3"' if kind != "solid" else "")
                            + (' marker-start="url(#{m}h)"' if head and k == 0 else "")
                            + (' marker-end="url(#{m}t)"' if tail and k == len(pts) - 2 else "") + "/>")
            return (f'<svg class="dl" style="{box}{rot_tf}" overflow="visible">'
                    f'<defs>{defs}</defs>{"".join(segs)}</svg>')
        border = f"border:{w:.2f}px {kind} {color};" if color != "none" else ""
        radius = {"roundRect": "border-radius:12%;", "ellipse": "border-radius:50%;", "flowChartAlternateProcess": "border-radius:12%;"}.get(prst, "")
        if prst not in _EXACT and prst != "flowChartAlternateProcess" and tag != "pic":
            self.gaps["shape vẽ gần đúng"] += 1
        if tag == "pic":
            blip = _q(el, ".//a:blip")
            rid = blip.get(f"{{{NS['r']}}}embed") if blip is not None else None
            if not rid or rid not in self.rels:
                self.gaps["ảnh liên kết ngoài"] += 1
                return f'<div class="dx" style="{box}"><span>Ảnh liên kết ngoài — mở file gốc để xem</span></div>'
            part = self.rels[rid]
            ext = posixpath.splitext(part)[1].lower()
            if ext in (".emf", ".wmf"):
                self.gaps["ảnh EMF/WMF"] += 1
                return f'<div class="dx" style="{box}"><span>Ảnh EMF/WMF — mở file gốc để xem</span></div>'
            data = base64.b64encode(self.z.read(part)).decode()
            return (f'<img class="dp" style="{box}{border}{tf}" alt="{esc(_name(el))}" '
                    f'src="data:{_MIME.get(ext, "image/png")};base64,{data}">')
        return (f'<div class="ds" style="{box}background:{self.fill(sppr, style)};{border}{radius}{tf}">'
                f'{self.text(el, style)}</div>')


def _name(el) -> str:
    nv = el.find(".//xdr:cNvPr", NS)
    return nv.get("name", "") if nv is not None else ""


def _xfrm(xf, tag):
    e = _q(xf, tag)
    if e is None:
        return (0, 0)
    return (int(e.get("x", e.get("cx", 0))), int(e.get("y", e.get("cy", 0))))


def _child_box(kx, ch) -> str:
    """Child position in percent of its group box (group child coordinate space)."""
    if kx is None or ch is None or not ch[1][0] or not ch[1][1]:
        return "left:0;top:0;width:100%;height:100%;"
    (ox, oy), (ex, ey) = _xfrm(kx, "a:off"), _xfrm(kx, "a:ext")
    (cx, cy), (cw, chh) = ch
    return (f"left:{(ox - cx) / cw * 100:.3f}%;top:{(oy - cy) / chh * 100:.3f}%;"
            f"width:{ex / cw * 100:.3f}%;height:{ey / chh * 100:.3f}%;")


def _cell_pos(p) -> tuple[int, int, int, int]:
    return (int(p.find("xdr:col", NS).text), int(p.find("xdr:row", NS).text),
            int(p.find("xdr:colOff", NS).text), int(p.find("xdr:rowOff", NS).text))


def sheet_drawings(z, sheet_part, cut=None, size=None, lookup=None) -> tuple[str, Counter, tuple[int, int]]:
    """-> (html of the drawing layer, gaps, (max row, max col) reached, 1-based).
    cut(from, to, ext) -> data URI or None: a picture of a chart / SmartArt from render.pdf (pdfcrop).
    size(from, to) -> (w, h) px of a two-cell anchor as the grid draws it: the size a chart is drawn at.
    lookup(ref) -> the values of the cells of a reference: for a chart saved without its data cache."""
    out, gaps, reach = [], Counter(), (0, 0)
    srels = _rels(z, sheet_part)
    root = etree.fromstring(z.read(sheet_part))
    for d in root.findall("m:drawing", NS):
        dpart = srels.get(d.get(f"{{{NS['r']}}}id"))
        if not dpart:
            continue
        ctx = _Ctx(z, _rels(z, dpart))
        ctx.lookup = lookup
        for anc in etree.fromstring(z.read(dpart)):
            if not isinstance(anc.tag, str):
                continue
            kind = etree.QName(anc).localname
            if kind not in ("twoCellAnchor", "oneCellAnchor", "absoluteAnchor"):
                continue
            ctx.picture, ctx.size = None, None
            if kind == "absoluteAnchor":
                pos, ext = _q(anc, "xdr:pos"), _q(anc, "xdr:ext")
                ctx.size = (int(ext.get("cx")) / EMU_PX, int(ext.get("cy")) / EMU_PX)
                a = f'data-abs="{int(pos.get("x")) / EMU_PX:.1f},{int(pos.get("y")) / EMU_PX:.1f},' \
                    f'{int(ext.get("cx")) / EMU_PX:.1f},{int(ext.get("cy")) / EMU_PX:.1f}"'
            else:
                f = _cell_pos(_q(anc, "xdr:from"))
                if kind == "twoCellAnchor":
                    t = _cell_pos(_q(anc, "xdr:to"))
                    a = f'data-a="{",".join(map(str, f + t))}"'
                    ctx.size = size(f, t) if size else None
                    if cut and _q(anc, "xdr:graphicFrame") is not None:
                        ctx.picture = cut(f, t, None)
                    reach = (max(reach[0], t[1] + 1), max(reach[1], t[0] + 1))
                else:
                    ext = _q(anc, "xdr:ext")
                    ctx.size = (int(ext.get("cx")) / EMU_PX, int(ext.get("cy")) / EMU_PX)
                    if cut and _q(anc, "xdr:graphicFrame") is not None:
                        ctx.picture = cut(f, None, (int(ext.get("cx")), int(ext.get("cy"))))
                    a = f'data-a="{",".join(map(str, f))}" data-wh="{int(ext.get("cx")) / EMU_PX:.1f},{int(ext.get("cy")) / EMU_PX:.1f}"'
                    reach = (max(reach[0], f[1] + 1), max(reach[1], f[0] + 1))
            for el in anc:
                if not isinstance(el.tag, str) or etree.QName(el).localname in ("from", "to", "pos", "ext", "clientData"):
                    continue
                out.append(f'<div class="da" {a}>{ctx.obj(el, "left:0;top:0;width:100%;height:100%;")}</div>')
        gaps += ctx.gaps
    # SVG marker ids must be unique per page
    html_out = "".join(s.replace("{m}", f"mk{i}_") for i, s in enumerate(out))
    return (f'<div class="drawings">{html_out}</div>' if out else ""), gaps, reach
