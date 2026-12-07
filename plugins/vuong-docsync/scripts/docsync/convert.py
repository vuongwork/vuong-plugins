"""xlsx -> text layers, with an independent coverage check.

Output for one workbook (dest/):
  _coverage.txt        what was extracted vs what the raw XML contains
  cells/<sheet>.txt    one cell per line, rows separated by a blank line, NO row
                       numbers -> inserting/deleting rows does not touch other
                       lines, so `git blame` stays per cell.
  view/<sheet>.md      one row per line WITH row numbers + drawings: for reading (AI / human)
  assets/<sha1>.<ext>  embedded images, byte-for-byte copies

Principle: nothing is interpreted that cannot be verified. What is not
converted (charts, OLE, ...) is reported with a warning instead of being dropped.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import posixpath
import re
import shutil
import warnings
import zipfile
from dataclasses import dataclass, field
from pathlib import Path

import openpyxl
from lxml import etree
from openpyxl.cell.rich_text import CellRichText

from .numfmt import display as numfmt_display
from .xlsx import load as load_xlsx, stored_rows
from openpyxl.utils import column_index_from_string, get_column_letter

warnings.filterwarnings("ignore", module="openpyxl")

NS = {
    "m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
    "rel": "http://schemas.openxmlformats.org/package/2006/relationships",
    "xdr": "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "mc": "http://schemas.openxmlformats.org/markup-compatibility/2006",
}
REL_DRAWING = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing"


# ---------------------------------------------------------------- data model
@dataclass
class Cell:
    col: str        # "E" or "E-I" for a merged range; "↓n" suffix for row spans
    text: str


@dataclass
class Row:
    number: int
    cells: list[Cell]

    def line(self) -> str:
        return " | ".join(f"{c.col}: {c.text}" for c in self.cells)


@dataclass
class Drawing:
    kind: str       # picture / shape / connector / group / chart / other
    name: str
    anchor: str     # "B10:AI17"
    text: str = ""
    extra: str = ""


@dataclass
class Sheet:
    name: str
    state: str
    rows: list[Row] = field(default_factory=list)
    drawings: list[Drawing] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    coverage: dict = field(default_factory=dict)
    rules: list[str] = field(default_factory=list)   # dropdowns, hidden columns, ...


# ---------------------------------------------------------------- helpers
def fmt_value(v) -> str:
    if isinstance(v, dt.datetime):
        return v.date().isoformat() if v.time() == dt.time(0) else v.isoformat(sep=" ")
    if isinstance(v, (dt.date, dt.time)):
        return v.isoformat()
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    s = str(v)
    return s.replace("\\", "\\\\").replace("\r\n", "\n").replace("\n", "\\n")


def _rels(z: zipfile.ZipFile, part: str) -> dict[str, str]:
    """rId -> absolute part path, for the given part."""
    d, b = posixpath.split(part)
    rel_path = posixpath.join(d, "_rels", b + ".rels")
    if rel_path not in z.namelist():
        return {}
    out = {}
    for r in etree.fromstring(z.read(rel_path)).findall("rel:Relationship", NS):
        if r.get("TargetMode") == "External":
            continue
        target = r.get("Target")
        out[r.get("Id")] = target.lstrip("/") if target.startswith("/") \
            else posixpath.normpath(posixpath.join(d, target))
    return out


def _sheet_parts(z: zipfile.ZipFile) -> dict[str, str]:
    """sheet name -> worksheet xml part."""
    wb = etree.fromstring(z.read("xl/workbook.xml"))
    rels = _rels(z, "xl/workbook.xml")
    return {s.get("name"): rels[s.get(f"{{{NS['r']}}}id")]
            for s in wb.find("m:sheets", NS)}


# ---------------------------------------------------------------- styles
# Only formatting that carries meaning in design docs: fill colour, font colour,
# bold / italic / strike / underline. Borders are layout in 方眼紙 and are skipped.
_THEME_ORDER = ["lt1", "dk1", "lt2", "dk2", "accent1", "accent2", "accent3",
                "accent4", "accent5", "accent6", "hlink", "folHlink"]


def theme_palette(z: zipfile.ZipFile) -> list[str]:
    name = next((n for n in z.namelist() if re.fullmatch(r"xl/theme/theme\d*\.xml", n)), None)
    if not name:
        return []
    root = etree.fromstring(z.read(name))
    scheme = root.find(".//a:clrScheme", NS)
    colors = {}
    for el in scheme:
        tag = etree.QName(el).localname
        srgb = el.find("a:srgbClr", NS)
        sys_ = el.find("a:sysClr", NS)
        colors[tag] = (srgb.get("val") if srgb is not None else sys_.get("lastClr")).upper()
    return [colors.get(k, "000000") for k in _THEME_ORDER]


def _apply_tint(hex_rgb: str, tint: float) -> str:
    import colorsys
    r, g, b = (int(hex_rgb[i:i + 2], 16) / 255 for i in (0, 2, 4))
    h, l, s = colorsys.rgb_to_hls(r, g, b)
    l = l * (1 + tint) if tint < 0 else l * (1 - tint) + tint
    r, g, b = colorsys.hls_to_rgb(h, l, s)
    return "".join(f"{round(x * 255):02X}" for x in (r, g, b))


class StyleReader:
    def __init__(self, z: zipfile.ZipFile):
        from openpyxl.styles.colors import COLOR_INDEX
        self.palette = theme_palette(z)
        self.indexed = COLOR_INDEX
        self._tokens: dict[tuple, str] = {}

    def rgb(self, c) -> str | None:
        if c is None:
            return None
        try:
            if c.type == "rgb" and isinstance(c.rgb, str):
                v = c.rgb[-6:].upper()
            elif c.type == "theme" and c.theme is not None and c.theme < len(self.palette):
                v = self.palette[c.theme]
            elif c.type == "indexed" and c.indexed is not None and c.indexed < len(self.indexed):
                if c.indexed >= 64:      # 64/65 = system foreground/background
                    return None
                v = self.indexed[c.indexed][-6:].upper()
            else:
                return None
        except (TypeError, ValueError):
            return None
        if c.tint:
            v = _apply_tint(v, c.tint)
        return v

    def token(self, cell, empty: bool = False) -> str:
        """empty=True: only the fill matters (font of an empty cell is invisible).
        Cached per (font, fill) id pair: a sheet has millions of cells but a few hundred styles."""
        st = getattr(cell, "_style", None)
        if st is None:
            return self._token(cell, empty)
        key = (st.fontId, st.fillId, empty)
        tok = self._tokens.get(key)
        if tok is None:
            tok = self._tokens[key] = self._token(cell, empty)
        return tok

    def _token(self, cell, empty: bool) -> str:
        parts = []
        f = cell.fill
        if f is not None and f.fill_type == "solid":
            fill = self.rgb(f.fgColor)
            if fill and fill != "FFFFFF":
                parts.append(f"fill:#{fill}")
        elif f is not None and f.fill_type not in (None, "none"):
            parts.append(f"fill:{f.fill_type}")
        if cell.font is not None and not empty:
            parts += self.font_parts(cell.font)
        return "{" + " ".join(parts) + "}" if parts else ""

    def font_parts(self, fo) -> list[str]:
        parts = []
        color = self.rgb(fo.color)
        if color and color != "000000":
            parts.append(f"color:#{color}")
        if fo.b:
            parts.append("bold")
        if fo.i:
            parts.append("italic")
        if fo.strike:
            parts.append("strike")
        if fo.u and fo.u != "none":
            parts.append("underline")
        return parts

    def rich(self, value, cell_font) -> str:
        """Rich text (several formats inside one cell): mark runs whose format
        differs from the cell's own font, e.g.  abc[color:#FF0000 strike]def[/]"""
        base = set(self.font_parts(cell_font)) if cell_font is not None else set()
        out = []
        for block in value:
            if isinstance(block, str):
                out.append(fmt_value(block))
                continue
            parts = [p for p in self.font_parts(block.font) if p not in base] if block.font is not None else []
            text = fmt_value(block.text)
            out.append(f"[{' '.join(parts)}]{text}[/]" if parts else text)
        return "".join(out)


# ---------------------------------------------------------------- comments / rules
TC_NS = "http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments"


def threaded_comments(z: zipfile.ZipFile, sheet_part: str) -> dict[str, list[str]]:
    """Modern (threaded) comments: cell -> ["author: text", ...] in thread order."""
    persons = {}
    for n in z.namelist():
        if n.startswith("xl/persons/") and n.endswith(".xml"):
            for p in etree.fromstring(z.read(n)).iter(f"{{{TC_NS}}}person"):
                persons[p.get("id")] = p.get("displayName")
    out: dict[str, list[str]] = {}
    for rid, part in _rels(z, sheet_part).items():
        if "threadedComment" not in part:
            continue
        for tc in etree.fromstring(z.read(part)).iter(f"{{{TC_NS}}}threadedComment"):
            text = "".join(tc.find(f"{{{TC_NS}}}text").itertext()) if tc.find(f"{{{TC_NS}}}text") is not None else ""
            who = persons.get(tc.get("personId"), "?")
            done = " (resolved)" if tc.get("done") == "1" else ""
            out.setdefault(tc.get("ref"), []).append(f"{who}: {fmt_value(text)}{done}")
    return out


def validation_rules(ws) -> list[str]:
    out = []
    for dv in ws.data_validations.dataValidation:
        kind = dv.type or "any"
        rule = dv.formula1 or ""
        if dv.operator and kind not in ("list", "custom"):
            rule = f"{dv.operator} {dv.formula1 or ''}{' and ' + dv.formula2 if dv.formula2 else ''}"
        out.append(f"validation {kind} @{dv.sqref}: {rule}".rstrip())
    return sorted(out)


# ------------------------------------------------- independent raw cell count
def raw_cells(z: zipfile.ZipFile, part: str) -> set[str]:
    """Coordinates holding a value, read straight from XML (not via openpyxl)."""
    root = etree.fromstring(z.read(part))
    out = set()
    for c in root.iter(f"{{{NS['m']}}}c"):
        v = c.find("m:v", NS)
        is_ = c.find("m:is", NS)
        f = c.find("m:f", NS)
        if (v is not None and v.text is not None) or is_ is not None or f is not None:
            out.add(c.get("r"))
    return out


# ---------------------------------------------------------------- pictures in cells
RD = "http://schemas.microsoft.com/office/spreadsheetml/2017/richdata"


def _rich_images(z: zipfile.ZipFile) -> list[tuple[str, str] | None]:
    """Excel "Place in Cell" pictures. Index = value-metadata block (vm - 1) -> (media part, alt text).
    Chain: cell vm -> metadata.xml valueMetadata -> futureMetadata XLRICHVALUE rvb i
           -> richData/rdrichvalue.xml rv (keys from rdrichvaluestructure.xml)
           -> _rvRel:LocalImageIdentifier -> richData/richValueRel.xml rel -> image part."""
    names = set(z.namelist())
    if "xl/metadata.xml" not in names or "xl/richData/rdrichvalue.xml" not in names:
        return []
    meta = etree.fromstring(z.read("xl/metadata.xml"))
    types = [t.get("name") for t in meta.iterfind("m:metadataTypes/m:metadataType", NS)]
    future = {}
    for fm in meta.iterfind("m:futureMetadata", NS):
        future[fm.get("name")] = [next((int(e.get("i")) for e in bk.iter(f"{{{RD}}}rvb")), None)
                                  for bk in fm.iterfind("m:bk", NS)]
    structs = []
    if "xl/richData/rdrichvaluestructure.xml" in names:
        for st in etree.fromstring(z.read("xl/richData/rdrichvaluestructure.xml")).iter(f"{{{RD}}}s"):
            structs.append([k.get("n") for k in st.iter(f"{{{RD}}}k")])
    values = []
    for rv in etree.fromstring(z.read("xl/richData/rdrichvalue.xml")).iter(f"{{{RD}}}rv"):
        keys = structs[int(rv.get("s"))] if rv.get("s") and int(rv.get("s")) < len(structs) else []
        values.append(dict(zip(keys, [v.text or "" for v in rv.iter(f"{{{RD}}}v")])))
    rels_part = next((n for n in names if re.fullmatch(r"xl/richData/richValueRel\.xml", n, re.I)), None)
    targets = []
    if rels_part:
        rid_map = _rels(z, rels_part)
        for rel in etree.fromstring(z.read(rels_part)):
            rid = next((v for k, v in rel.attrib.items() if k.endswith("}id")), None)
            targets.append(rid_map.get(rid))
    out = []
    for bk in meta.iterfind("m:valueMetadata/m:bk", NS):
        rc = bk.find("m:rc", NS)
        img = None
        if rc is not None:
            t, v = int(rc.get("t")), int(rc.get("v"))
            name = types[t - 1] if 0 < t <= len(types) else None
            lst = future.get(name, [])
            i = lst[v] if v < len(lst) else None
            val = values[i] if i is not None and i < len(values) else {}
            ref = val.get("_rvRel:LocalImageIdentifier")
            if ref is not None and ref.isdigit() and int(ref) < len(targets) and targets[int(ref)]:
                img = (targets[int(ref)], val.get("Text", ""))
        out.append(img)
    return out


def _rich_all_pictures(z: zipfile.ZipFile) -> tuple[bool, set[str]]:
    """(every rich value is a resolvable in-cell picture, media parts they use)."""
    names = set(z.namelist())
    if "xl/richData/rdrichvalue.xml" not in names:
        return True, set()
    n_rv = sum(1 for _ in etree.fromstring(z.read("xl/richData/rdrichvalue.xml")).iter(f"{{{RD}}}rv"))
    imgs = [x for x in _rich_images(z) if x]
    meta = etree.fromstring(z.read("xl/metadata.xml")) if "xl/metadata.xml" in names else None
    n_bk = len(meta.findall("m:valueMetadata/m:bk", NS)) if meta is not None else 0
    return (n_rv > 0 and len(imgs) == n_bk and n_bk >= n_rv), {m for m, _ in imgs}


def cell_images(z: zipfile.ZipFile, sheet_part: str, rich: list | None = None) -> dict[str, tuple[str, str]]:
    """Coordinate -> (media part, alt text) for every picture placed in a cell of this sheet."""
    rich = _rich_images(z) if rich is None else rich
    if not rich:
        return {}
    out = {}
    for c in etree.fromstring(z.read(sheet_part)).iter(f"{{{NS['m']}}}c"):
        vm = c.get("vm")
        if vm and vm.isdigit() and 0 < int(vm) <= len(rich) and rich[int(vm) - 1]:
            out[c.get("r")] = rich[int(vm) - 1]
    return out


def save_asset(data: bytes, ext: str, assets_dir: Path) -> str:
    h = hashlib.sha1(data).hexdigest()[:12]
    assets_dir.mkdir(parents=True, exist_ok=True)
    (assets_dir / f"{h}{ext}").write_bytes(data)
    return f"assets/{h}{ext}"


PIC_IN_CELL = re.compile(r"\[picture in cell: (assets/[^\]\s]+)\]")


# ---------------------------------------------------------------- drawings
def _anchor(el) -> str:
    def pos(tag):
        p = el.find(f"xdr:{tag}", NS)
        if p is None:
            return None
        col = int(p.find("xdr:col", NS).text) + 1
        row = int(p.find("xdr:row", NS).text) + 1
        return f"{get_column_letter(col)}{row}"
    a, b = pos("from"), pos("to")
    return f"{a}:{b}" if a and b else (a or "absolute")


def _text(el) -> str:
    paras = []
    for p in el.iter(f"{{{NS['a']}}}p"):
        t = "".join(x.text or "" for x in p.iter(f"{{{NS['a']}}}t"))
        if t:
            paras.append(t)
    return "\\n".join(paras)


C_NS = "http://schemas.openxmlformats.org/drawingml/2006/chart"
CHART_VALUES = 40           # values listed per series; the rest is counted


def chart_text(z, part: str) -> str:
    """A chart part (xl/charts/chartN.xml) as one line of text: type, title, axis titles, and per series its name,
    the cells it reads and the values Excel cached from them. Empty when the part cannot be read."""
    try:
        root = etree.fromstring(z.read(part))
    except (KeyError, etree.XMLSyntaxError):
        return ""
    c = lambda tag: f"{{{C_NS}}}{tag}"

    def title(el) -> str:
        t = el.find(c("tx")) if el is not None else None
        if t is None:
            return _text(el).replace("\\n", " ") if el is not None else ""
        return _ref_text(t)

    def _ref_text(el) -> str:
        """tx / cat / val: 'formula' [cached values] or its literal text."""
        if el is None:
            return ""
        f = el.find(f".//{c('f')}")
        pts = [(int(pt.get("idx", "0")), (pt.findtext(c("v")) or "")) for pt in el.iter(c("pt"))]
        vals = [v for _, v in sorted(pts)]
        lit = _text(el).replace("\\n", " ") if not pts else ""
        shown = ", ".join(vals[:CHART_VALUES]) + (f", … ({len(vals)} values)" if len(vals) > CHART_VALUES else "")
        if f is not None and f.text:
            return f"{f.text} [{shown}]" if vals else f.text
        return shown or lit

    plot = root.find(f".//{c('plotArea')}")
    types, series = [], []
    for ch in (plot if plot is not None else []):
        tag = etree.QName(ch).localname
        if not tag.endswith("Chart"):
            continue
        types.append(tag[:-5])
        for ser in ch.findall(c("ser")):
            name = _ref_text(ser.find(c("tx"))) or f"#{len(series) + 1}"
            cat = ser.find(c("cat")) if ser.find(c("cat")) is not None else ser.find(c("xVal"))
            val = ser.find(c("val")) if ser.find(c("val")) is not None else ser.find(c("yVal"))
            part_ = f"series {name}: values {_ref_text(val) or '-'}"
            if cat is not None:
                part_ += f"; categories {_ref_text(cat)}"
            series.append(part_)
    head = (" + ".join(dict.fromkeys(types)) or "?") + " chart"
    t = root.find(f".//{c('chart')}/{c('title')}")
    if t is not None:
        head += f", title: {title(t) or '(auto)'}"
    axes = [title(a.find(c("title"))) for a in (plot if plot is not None else [])
            if etree.QName(a).localname.endswith("Ax") and a.find(c("title")) is not None]
    if axes:
        head += "; axis titles: " + ", ".join(x for x in axes if x)
    return " · ".join([head] + series)


def _walk_drawing(el, anchor, ids, out, z, rels, assets_dir, kind_counts):
    """Recursively collect drawing objects; skip mc:Fallback duplicates."""
    for child in el:
        tag = etree.QName(child).localname
        if tag == "AlternateContent":
            choice = child.find("mc:Choice", NS)
            if choice is not None:
                _walk_drawing(choice, anchor, ids, out, z, rels, assets_dir, kind_counts)
            continue
        if tag not in ("sp", "pic", "cxnSp", "grpSp", "graphicFrame"):
            continue
        nv = child.find(".//xdr:cNvPr", NS)
        sid = nv.get("id") if nv is not None else "?"
        name = nv.get("name") if nv is not None else "?"
        ids[sid] = name
        descr = (nv.get("descr") or "") if nv is not None else ""
        if tag == "sp":
            kind_counts["shape"] += 1
            geom = child.find(".//a:prstGeom", NS)
            out.append(Drawing("shape", name, anchor, _text(child),
                               f"geom={geom.get('prst')}" if geom is not None else ""))
        elif tag == "pic":
            kind_counts["picture"] += 1
            blip = child.find(".//a:blip", NS)
            rid = blip.get(f"{{{NS['r']}}}embed") if blip is not None else None
            extra = "⚠ image not embedded (linked)"
            if rid and rid in rels:
                data = z.read(rels[rid])
                h = hashlib.sha1(data).hexdigest()[:12]
                ext = posixpath.splitext(rels[rid])[1]
                assets_dir.mkdir(parents=True, exist_ok=True)
                (assets_dir / f"{h}{ext}").write_bytes(data)
                extra = f"assets/{h}{ext}"
            out.append(Drawing("picture", name, anchor, descr, extra))
        elif tag == "cxnSp":
            kind_counts["connector"] += 1
            st = child.find(".//a:stCxn", NS)
            en = child.find(".//a:endCxn", NS)
            out.append(Drawing("connector", name, anchor, _text(child),
                               f"from_id={st.get('id') if st is not None else '-'} "
                               f"to_id={en.get('id') if en is not None else '-'}"))
        elif tag == "grpSp":
            kind_counts["group"] += 1
            out.append(Drawing("group", name, anchor))
            _walk_drawing(child, anchor, ids, out, z, rels, assets_dir, kind_counts)
        elif tag == "graphicFrame":
            kind_counts["chart/other"] += 1
            ref = child.find(f".//{{{C_NS}}}chart")
            part = rels.get(ref.get(f"{{{NS['r']}}}id")) if ref is not None else None
            text = chart_text(z, part) if part else ""
            out.append(Drawing("chart", name, anchor, text,
                               "" if text else "⚠ chart/SmartArt/OLE not converted: see rendered page"))


def read_drawings(z, sheet_part, assets_dir) -> tuple[list[Drawing], dict]:
    out: list[Drawing] = []
    counts = {"shape": 0, "picture": 0, "connector": 0, "group": 0, "chart/other": 0}
    srels = _rels(z, sheet_part)
    root = etree.fromstring(z.read(sheet_part))
    for d in root.findall("m:drawing", NS):
        dpart = srels.get(d.get(f"{{{NS['r']}}}id"))
        if not dpart:
            continue
        drels = _rels(z, dpart)
        droot = etree.fromstring(z.read(dpart))
        ids: dict[str, str] = {}
        for anc in droot:
            if etree.QName(anc).localname not in ("twoCellAnchor", "oneCellAnchor", "absoluteAnchor"):
                continue
            _walk_drawing(anc, _anchor(anc), ids, out, z, drels, assets_dir, counts)
        # resolve connector endpoints to shape names -> a graph
        for dr in out:
            if dr.kind == "connector":
                dr.extra = re.sub(r"(from_id|to_id)=(\d+)",
                                  lambda m: f"{m.group(1)[:-3]}={ids.get(m.group(2), m.group(2))!r}", dr.extra)
    # raw count, independent of the walk above (anything under Fallback excluded)
    return out, counts


def raw_drawing_count(z, sheet_part) -> int:
    n = 0
    srels = _rels(z, sheet_part)
    root = etree.fromstring(z.read(sheet_part))
    for d in root.findall("m:drawing", NS):
        dpart = srels.get(d.get(f"{{{NS['r']}}}id"))
        if dpart:
            droot = etree.fromstring(z.read(dpart))
            for el in droot.iter():
                if not isinstance(el.tag, str):
                    continue
                if etree.QName(el).localname in ("sp", "pic", "cxnSp", "grpSp", "graphicFrame") \
                        and not any(etree.QName(a).localname == "Fallback" for a in el.iterancestors()):
                    n += 1
    return n


# ---------------------------------------------------------------- main
def convert(xlsx: Path, dest: Path, render_pdf: Path | None = None) -> list[Sheet]:
    """render_pdf: the same version rendered by SharePoint; charts / SmartArt get a picture cut from it."""
    from .pdfcrop import Cutter
    cutter = Cutter(render_pdf)
    wb = load_xlsx(xlsx, rich_text=True)    # formulas + rich text runs
    wbv = None                              # cached values: a second load, only when a formula is met
    z = zipfile.ZipFile(xlsx)
    parts = _sheet_parts(z)
    styles = StyleReader(z)
    rich = _rich_images(z)
    # Replace the contents, never the folder itself: on Windows a folder that is
    # open in Explorer / an editor / a terminal cannot be removed.
    dest.mkdir(parents=True, exist_ok=True)
    for child in dest.iterdir():
        shutil.rmtree(child) if child.is_dir() else child.unlink()
    (dest / "cells").mkdir()
    (dest / "view").mkdir()

    sheets: list[Sheet] = []
    for ws in wb.worksheets:
        sh = Sheet(ws.title, ws.sheet_state)
        merged = {}
        covered = set()
        for rng in ws.merged_cells.ranges:
            merged[(rng.min_row, rng.min_col)] = rng
            for r in range(rng.min_row, rng.max_row + 1):
                for c in range(rng.min_col, rng.max_col + 1):
                    if (r, c) != (rng.min_row, rng.min_col):
                        covered.add((r, c))

        emitted = set()
        tcomments = threaded_comments(z, parts[ws.title])
        in_cell = cell_images(z, parts[ws.title], rich)
        hidden_rows = {r for r, d in ws.row_dimensions.items() if d.hidden}
        hidden_cols = sorted({c for key, d in ws.column_dimensions.items() if d.hidden
                              for c in range(d.min or 1, (d.max or d.min or 1) + 1)})
        if hidden_cols:
            sh.rules.append("hidden columns: " + ", ".join(get_column_letter(c) for c in hidden_cols))
        tab = styles.rgb(ws.sheet_properties.tabColor)
        if tab:
            sh.rules.append(f"tab colour: #{tab}")
        sh.rules += validation_rules(ws)
        for row in stored_rows(ws):
            cells: list[Cell] = []
            if row and row[0].row in hidden_rows:
                cells.append(Cell("#row", "hidden"))
            run = None  # [start_col, end_col, token] of consecutive empty filled cells

            def flush():
                nonlocal run
                if run:
                    a, b, tok = run
                    col = get_column_letter(a) if a == b else f"{get_column_letter(a)}-{get_column_letter(b)}"
                    cells.append(Cell(col, f"∅ {tok}"))
                    run = None

            for c in row:
                if (c.row, c.column) in covered:
                    if c.value is not None:
                        sh.warnings.append(f"value hidden under merge at {c.coordinate}: {fmt_value(c.value)!r}")
                    continue
                rng = merged.get((c.row, c.column))
                last_col = rng.max_col if rng is not None else c.column
                if c.value is None and (c.comment is not None or c.coordinate in tcomments):
                    flush()
                    note = (" / ".join(tcomments[c.coordinate]) if c.coordinate in tcomments
                            else _note(c.comment))
                    cells.append(Cell(c.column_letter, f"∅  [comments: {note}]"))
                    continue
                if c.value is None:
                    tok = styles.token(c, empty=True)
                    if tok and run and run[2] == tok and run[1] == c.column - 1 \
                            and not (rng is not None and rng.max_row > rng.min_row):
                        run[1] = last_col
                    else:
                        flush()
                        if tok:
                            if rng is not None and rng.max_row > rng.min_row:
                                col = f"{get_column_letter(c.column)}-{get_column_letter(last_col)}" \
                                    if last_col > c.column else c.column_letter
                                cells.append(Cell(f"{col}↓{rng.max_row - rng.min_row + 1}", f"∅ {tok}"))
                            else:
                                run = [c.column, last_col, tok]
                    continue
                flush()
                col = c.column_letter
                if rng is not None:
                    if rng.max_col > rng.min_col:
                        col = f"{get_column_letter(rng.min_col)}-{get_column_letter(rng.max_col)}"
                    if rng.max_row > rng.min_row:
                        col += f"↓{rng.max_row - rng.min_row + 1}"
                if c.coordinate in in_cell:   # "Place in Cell" picture: Excel shows the image, not the stored #VALUE!
                    media, alt = in_cell[c.coordinate]
                    text = f"[picture in cell: {save_asset(z.read(media), posixpath.splitext(media)[1], dest / 'assets')}]"
                    if alt:
                        text += f" {fmt_value(alt)}"
                    sh.coverage["pictures_in_cells"] = sh.coverage.get("pictures_in_cells", 0) + 1
                elif isinstance(c.value, CellRichText):
                    text = styles.rich(c.value, c.font)
                elif c.data_type == "f" and isinstance(c.value, str):   # a real formula, not text that starts with "="
                    if wbv is None:
                        wbv = load_xlsx(xlsx, data_only=True)
                    cached = wbv[ws.title][c.coordinate].value
                    text = f"{fmt_value(c.value)}  ⇒ " + (_shown(cached, c.number_format, sh)
                                                          if cached is not None else "(no cached value)")
                else:
                    text = _shown(c.value, c.number_format, sh)
                tok = styles.token(c)
                if tok:
                    text += f"  {tok}"
                if c.hyperlink is not None:
                    text += f"  <link: {c.hyperlink.target or ('#' + (c.hyperlink.location or ''))}>"
                if c.coordinate in tcomments:
                    text += "  [comments: " + " / ".join(tcomments[c.coordinate]) + "]"
                elif c.comment is not None:
                    text += f"  [note: {_note(c.comment)}]"
                cells.append(Cell(col, text))
                emitted.add(c.coordinate)
            flush()
            if cells and cells != [Cell("#row", "hidden")]:
                sh.rows.append(Row(row[0].row, cells))

        sh.drawings, kinds = read_drawings(z, parts[ws.title], dest / "assets")

        # ---- coverage: compare with an independent parse of the raw XML
        raw = raw_cells(z, parts[ws.title])
        missing, extra = raw - emitted, emitted - raw
        raw_dr = raw_drawing_count(z, parts[ws.title])
        sh.coverage = {**sh.coverage, "cells_raw": len(raw), "cells_out": len(emitted),
                       "missing": sorted(missing)[:20], "extra": sorted(extra)[:20],
                       "drawings_raw": raw_dr, "drawings_out": len(sh.drawings), **kinds}
        if missing or extra:
            sh.warnings.append(f"cell mismatch: missing={sorted(missing)[:20]} extra={sorted(extra)[:20]}")
        if raw_dr != len(sh.drawings):
            sh.warnings.append(f"drawing mismatch: raw={raw_dr} out={len(sh.drawings)}")
        for n, d in enumerate(sh.drawings):
            if d.kind == "chart" and cutter.doc and (cut := _cut_anchor(cutter, ws, d.anchor)):
                rel, png = cut
                (dest / "assets").mkdir(parents=True, exist_ok=True)
                (dest / rel).write_bytes(png)
                if d.text:              # data read from the chart part: the picture is only how it looks
                    d.text, d.extra = d.text + " · picture cut from render.pdf", rel
                else:
                    d.text, d.extra = "picture cut from render.pdf (as SharePoint renders it); its data is not text", rel
                    sh.warnings.append(f"chart as a picture only: {d.name} at {d.anchor}")
            elif d.kind == "chart" and not d.text:
                sh.warnings.append(f"not converted: {d.name} at {d.anchor}")
            if d.kind == "connector" and "'-'" in d.extra:
                sh.warnings.append(f"connector {d.name} not attached to shapes: arrow meaning only visible in rendered page")
        sheets.append(sh)
        _write_sheet(sh, dest)

    _write_coverage(sheets, xlsx, dest, z)
    return sheets


def _cut_anchor(cutter, ws, anchor: str) -> tuple[str, bytes] | None:
    """'E2:M16' -> (assets path, picture of that range in render.pdf, to the top-left of the end cell, as anchored)."""
    from .pdfcrop import asset_name
    m = re.fullmatch(r"([A-Z]+)(\d+):([A-Z]+)(\d+)", anchor)
    if not m:
        return None
    c1, r1, c2, r2 = column_index_from_string(m[1]), int(m[2]), column_index_from_string(m[3]), int(m[4])
    frm, to = (c1 - 1, r1 - 1, 0, 0), (c2 - 1, r2 - 1, 0, 0)
    png = cutter.cut(ws, frm, to)
    return (asset_name(ws.title, frm, to), png) if png else None


def _note(comment) -> str:
    text = fmt_value(comment.text)
    return f"{comment.author}: {text}" if comment.author and not text.startswith(comment.author) else text


def _shown(value, number_format: str, sh: "Sheet") -> str:
    """What Excel displays, plus the stored value when they differ.
    Unsupported formats keep the raw value and say so (never guess)."""
    raw = fmt_value(value)
    if not number_format or number_format == "General" or isinstance(value, str) and "@" in number_format:
        return raw
    shown = numfmt_display(value, number_format)
    if shown is None:
        sh.coverage.setdefault("unrendered_formats", set()).add(number_format)
        return f"{raw}  {{numfmt:{number_format}}}"
    shown = fmt_value(shown)
    return shown if shown == raw else f"{shown}  {{value:{raw}}}"


_TAIL_STYLE = re.compile(r"  \{((?:fill|color|bold|italic|strike|underline)[^{}]*)\}")


def _span(col: str) -> tuple[str, int]:
    """'C-D↓3' -> ('C-D', 3)"""
    base, _, n = col.partition("↓")
    return base, int(n) if n else 1


def _header(cells: list[Cell]) -> tuple[dict[str, str], str] | None:
    """A table header row: >= 3 short texts, all on the same fill (empty filled cells ignored)."""
    named = [c for c in cells if c.col != "#row" and not c.text.startswith("∅")]
    if len(named) < 3:
        return None
    fills, out = set(), {}
    for c in named:
        m = _TAIL_STYLE.search(c.text)
        fill = m and next((t for t in m.group(1).split() if t.startswith("fill:")), None)
        name = c.text[:m.start()].strip() if m else ""
        if not fill or not name or len(name) > 40 or "\\n" in name or "[" in name and "[/]" in name:
            return None
        fills.add(fill)
        out[_span(c.col)[0]] = name
    return (out, fills.pop()) if len(fills) == 1 else None


def _cols(key: str) -> tuple[int, int]:
    from openpyxl.utils import column_index_from_string as ci
    a, _, b = key.partition("-")
    return ci(a), ci(b or a)


def column_labels(rows: list[Row]) -> dict[int, dict[str, str]]:
    """Row number -> {cell col: column title}. A cell gets the title of the header cell above it
    that covers exactly the same columns, while the table's rows follow each other without a gap.
    Two header rows on the same fill stacked directly are one header: "Initial Mode › State"."""
    out: dict[int, dict[str, str]] = {}
    hdr, hfill, end, last_hdr = None, None, 0, -1
    for r in rows:
        if hdr is not None and r.number > end + 1:
            hdr = None
        h = _header(r.cells)
        # inside a table, only a row on the header's own fill is another header row
        if h is not None and (hdr is None or h[1] == hfill):
            names, fill = h
            if hdr is not None and last_hdr == r.number - 1 or hdr is not None and r.number <= end:
                merged = dict(hdr)
                for k, v in names.items():
                    a, b = _cols(k)
                    parent = next((pv for pk, pv in hdr.items()
                                   if pk != k and _cols(pk)[0] <= a and b <= _cols(pk)[1]), None)
                    merged[k] = f"{parent} › {v}" if parent else v
                names = merged
            hdr, hfill, last_hdr = names, fill, r.number
        elif hdr is not None:
            lab = {}
            for c in r.cells:
                key = _span(c.col)[0]
                m = _TAIL_STYLE.search(c.text)
                on_header_fill = bool(m) and hfill in m.group(1).split()
                if key in hdr and not c.text.startswith("∅") and not on_header_fill:
                    lab[c.col] = hdr[key]
            if lab:
                out[r.number] = lab
        end = max([end, r.number] + [r.number + _span(c.col)[1] - 1 for c in r.cells])
    return out


def labelled(col: str, labels: dict[str, str] | None) -> str:
    return f"{col} ({labels[col]})" if labels and col in labels else col


def safe_name(s: str) -> str:
    return re.sub(r'[\\/:*?"<>|]+', "_", s).strip()


def _write_sheet(sh: Sheet, dest: Path) -> None:
    fn = safe_name(sh.name)
    # cells: one cell per line, blank line between rows, no row numbers
    lines = [f"# sheet: {sh.name}" + ("  (hidden)" if sh.state != "visible" else "")]
    for r in sh.rows:
        lines.append("")
        lines += [f"{c.col}: {c.text}" for c in r.cells]
    if sh.rules:
        lines += ["", "# rules"] + sh.rules
    if sh.drawings:
        lines += ["", "# drawings"]
        lines += [f"{d.kind} {d.name!r} @{d.anchor}: {d.text} {d.extra}".rstrip() for d in sh.drawings]
    (dest / "cells" / f"{fn}.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")

    # view: one row per line with row numbers
    md = [f"# {sh.name}" + ("  _(hidden sheet)_" if sh.state != "visible" else ""), ""]
    if sh.warnings:
        md += ["> ⚠ " + w for w in sh.warnings] + [""]
    labels = column_labels(sh.rows)
    md += [f"- r{r.number}: " + " | ".join(
        f"{labelled(c.col, labels.get(r.number))}: " + PIC_IN_CELL.sub(r"![picture in cell](../\1)", c.text)
        for c in r.cells) for r in sh.rows]
    if sh.rules:
        md += ["", "## Rules (tab colour, dropdowns, hidden columns)", ""] + [f"- {x}" for x in sh.rules]
    if sh.drawings:
        md += ["", "## Drawings", ""]
        for d in sh.drawings:
            target = f"![{d.name}]({'../' + d.extra})" if d.kind in ("picture", "chart") and d.extra.startswith("assets/") else d.extra
            md.append(f"- **{d.kind}** `{d.name}` at {d.anchor}: {d.text} {target}".rstrip())
    (dest / "view" / f"{fn}.md").write_text("\n".join(md) + "\n", encoding="utf-8")


def _write_coverage(sheets: list[Sheet], xlsx: Path, dest: Path, z) -> None:
    linked = sum(1 for n in z.namelist() if n.startswith("xl/externalLinks/externalLink"))
    out = [f"source: {xlsx.name}", f"sha1: {hashlib.sha1(xlsx.read_bytes()).hexdigest()}", ""]
    ok_all = True
    for sh in sheets:
        c = sh.coverage
        for f in sorted(c.get("unrendered_formats", ())):
            sh.warnings.append(f"number format not rendered (raw value kept): {f}")
        ok = not sh.warnings
        ok_all &= ok
        out.append(f"{'OK ' if ok else 'WARN'} {sh.name}{' (hidden)' if sh.state != 'visible' else ''}: "
                   f"cells {c['cells_out']}/{c['cells_raw']}, drawings {c['drawings_out']}/{c['drawings_raw']} "
                   f"(shape {c['shape']}, picture {c['picture']}, connector {c['connector']}, "
                   f"group {c['group']}, chart/other {c['chart/other']})")
        out += [f"     ⚠ {w}" for w in sh.warnings]
    unknown, notes = inventory(z, sheets)
    if unknown:
        ok_all = False
        out.append("\nPARTS NOT CONVERTED (open the original / rendered page):")
        out += [f"     ⚠ {u}" for u in unknown]
    if notes:
        out.append("\nNOTES:")
        out += [f"     - {n}" for n in notes]
    out.insert(3, f"RESULT: {'all content extracted' if ok_all else 'see warnings'}\n")
    (dest / "_coverage.txt").write_text("\n".join(out) + "\n", encoding="utf-8")


# ---------------------------------------------------------------- safety net
# Every part inside the xlsx (a zip) must be either converted, or known to carry
# no document content. Anything else is reported, never silently skipped.
_HANDLED = [
    r"\[Content_Types\]\.xml", r".*\.rels", r"xl/workbook\.xml", r"xl/worksheets/sheet\d+\.xml",
    r"xl/sharedStrings\.xml", r"xl/styles\.xml", r"xl/theme/theme\d+\.xml",
    r"xl/drawings/drawing\d+\.xml", r"xl/media/.*",
    r"xl/comments\d*\.xml", r"xl/comments/comment\d+\.xml",
    r"xl/threadedComments/.*\.xml", r"xl/persons/person\d*\.xml",
    r"xl/drawings/\w+\.vml",   # legacy comment boxes (text read via comments)
    r"xl/charts/chart\d+\.xml",   # chart data as text (chart_text); its look: picture from render.pdf
]
_NO_CONTENT = [
    r"docProps/.*", r"customXml/.*", r"xl/printerSettings/.*", r"xl/calcChain\.xml",
    r"docMetadata/.*", r"xl/metadata\.xml", r"xl/charts/(colors|style)\d+\.xml", r"xl/webextensions/.*", r"xl/tables/table\d+\.xml",
]
_KNOWN_UNCONVERTED = {
    r"xl/charts/.*": "chart",
    r"xl/embeddings/.*": "embedded object (OLE: Excel/Word/PDF inside the sheet)",
    r"xl/richData/.*": "picture placed in a cell",
    r"xl/ctrlProps/.*": "form control (checkbox/button)",
    r"xl/activeX/.*": "ActiveX control",
    r"xl/vbaProject\.bin": "VBA macros",
    r"xl/pivot(Tables|Cache)/.*": "pivot table definition",
    r"xl/diagrams/.*": "SmartArt",
    r"xl/model/.*": "data model",
    r"xl/queryTables/.*|xl/connections\.xml": "external data query",
    r"xl/slicers?/.*|xl/slicerCaches/.*|xl/timeline.*": "slicer/timeline",
    r"xl/externalLinks/externalLink\d+\.xml": None,   # note only: values are cached in cells
}


def inventory(z: zipfile.ZipFile, sheets) -> tuple[list[str], list[str]]:
    unknown: dict[str, int] = {}
    notes = []
    linked = 0
    # richData is converted when every rich value in it is a picture placed in a cell
    # (other rich values, e.g. Stocks / Geography data types, are not)
    rich_ok, rich_media = _rich_all_pictures(z)
    for name in z.namelist():
        if name.endswith("/") or any(re.fullmatch(p, name) for p in _HANDLED + _NO_CONTENT):
            continue
        if rich_ok and name.startswith("xl/richData/"):
            continue
        for pat, label in _KNOWN_UNCONVERTED.items():
            if re.fullmatch(pat, name):
                if label is None:
                    linked += 1
                else:
                    unknown[label] = unknown.get(label, 0) + 1
                break
        else:
            unknown[f"unknown part: {name}"] = 1
    # an image file that no sheet drawing places would be lost silently
    used = {d.extra for sh in sheets for d in sh.drawings if d.kind == "picture"}
    media = [n for n in z.namelist() if n.startswith("xl/media/")]
    if len(media) > len(used) + len(rich_media):
        notes.append(f"{len(media) - len(used) - len(rich_media)} image file(s) not placed by a sheet drawing "
                     "(header/footer or picture in cell?): check the original")
    if linked:
        notes.append(f"{linked} external workbook link(s): values from other files are the cached values")
    return [k if k.startswith("unknown") else f"{k} x{v}" for k, v in unknown.items()], notes
