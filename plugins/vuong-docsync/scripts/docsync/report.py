"""Visual change report: the new version drawn like Excel (merges, fills, borders,
red / struck text), with every change marked on the grid.

Layout: sheets on the left, the sheet in the middle, the list of changes on the
right. One self-contained HTML file, no external resources.
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
import warnings
import zipfile
from pathlib import Path

import openpyxl
from openpyxl.cell.rich_text import CellRichText
from openpyxl.utils import column_index_from_string, get_column_letter, range_boundaries

from .convert import StyleReader, _rich_images, _sheet_parts, cell_images, column_labels
from .drawing_html import sheet_drawings
from .pdfcrop import Cutter, asset_name, png_uri
from .xlsx import load as load_xlsx, extent
from .diff import NONE, _split_style, alignment, compare, moved_aware_changes
from .numfmt import display as numfmt_display

warnings.filterwarnings("ignore", module="openpyxl")
MAX_CELLS = 250_000
esc = html.escape


# ================================================================= change items
def _col_span(col: str) -> tuple[int, int] | None:
    """'K-R' / 'C-D↓2' / 'B↓21' / 'X→Y' -> (first, last) column index."""
    col = col.split("→")[-1].split("↓")[0]
    m = re.fullmatch(r"([A-Z]+)(?:-([A-Z]+))?", col)
    if not m:
        return None
    a = column_index_from_string(m.group(1))
    return a, column_index_from_string(m.group(2)) if m.group(2) else a


def _pretty(v: str) -> str:
    return "(trống)" if v == NONE or v.startswith("∅") else v.replace("\\n", "\n")


_FMT_WORDS = {"fill": "nền", "color": "màu chữ", "bold": "in đậm", "italic": "in nghiêng",
              "strike": "gạch ngang", "underline": "gạch chân"}


def _fmt_text(delta: str) -> str:
    """'+fill:#FFD966 -bold' -> 'thêm nền #FFD966, bỏ in đậm'"""
    parts = []
    for tok in delta.split():
        sign, body = tok[0], tok[1:]
        name, _, val = body.partition(":")
        word = _FMT_WORDS.get(name, name)
        parts.append(f"{'thêm' if sign == '+' else 'bỏ'} {word}{' ' + val if val else ''}")
    return ", ".join(parts)


def _swatches(text: str) -> str:
    return re.sub(r"#([0-9A-F]{6})", r'<i class="sw" style="background:#\1"></i>#\1', esc(text))


def _cap(s: str) -> str:
    return s[:1].upper() + s[1:]


def build_items(old_sheet, new_sheet):
    """-> items, cell marks {(r,c): [item ids]}, added rows, removed rows {anchor: [(old_row, text, id)]}"""
    items: list[dict] = []
    marks: dict[tuple[int, int], list[int]] = {}
    added: set[int] = set()
    removed: dict[int | None, list[tuple[int, str, int]]] = {}
    fmt_by_key: dict[str, dict] = {}

    def new_item(**kw) -> dict:
        kw["id"] = len(items)
        kw.setdefault("cells", [])
        items.append(kw)
        return kw

    def mark_area(item, line: str, rows=lambda r: r):
        """Select a drawing's anchor range (no cell marker, no row-number shading: DESIGN.md §3)."""
        m = _ANCHOR.search(line)
        if not m:
            return
        c1, r1, c2, r2 = range_boundaries(m.group(1).replace("$", ""))
        item["area"] = m.group(1)
        for r in range(r1, r2 + 1):
            nr = rows(r)
            if nr is None:
                continue
            for c in range(c1, c2 + 1):
                marks.setdefault((nr, c), []).append(item["id"])
            item["cells"].append((nr, c1, c2))

    def mark(item, row, col):
        span = _col_span(col)
        if not span or row is None:
            return
        for c in range(span[0], span[1] + 1):
            marks.setdefault((row, c), []).append(item["id"])
        item["cells"].append((row, span[0], span[1]))

    if old_sheet is None:
        new_item(kind="rows", title="Sheet mới", detail=f"{len(new_sheet.rows)} dòng có nội dung")
        added.update(r.number for r in new_sheet.rows)
        return items, marks, added, removed

    events, rowmap = alignment(old_sheet, new_sheet)
    new_sheet_width = max((_col_span(c.col)[1] for r in new_sheet.rows for c in r.cells if _col_span(c.col)),
                          default=1)
    for ev, anchor in events:
        if ev.kind == "-":
            line = "  |  ".join(f"{c[1]}: {_pretty(c[2])}" for c in ev.changes if c[0] == "cell")
            it = new_item(kind="rows", title=f"Dòng {ev.old} (bản cũ) bị xóa", detail=line, anchor=anchor)
            removed.setdefault(anchor, []).append((ev.old, line, it["id"]))
            continue
        if ev.kind == "+":
            added.add(ev.new)
        for ch in ev.changes:
            if ch[0] == "cell":
                _, col, a, b = ch
                empty_a = a == NONE or a.startswith("∅")
                empty_b = b == NONE or b.startswith("∅")
                if empty_a and empty_b:                       # fill of an empty cell only
                    tok = (b if b != NONE else a)[1:].strip(" {}")
                    key = _fmt_text(("+" if b != NONE else "-") + tok.replace(" ", " +" if b != NONE else " -"))
                else:
                    first = get_column_letter(_col_span(col)[0]) if _col_span(col) else col
                    verb = "Thêm" if empty_a else "Xóa nội dung" if empty_b else "Sửa"
                    va, fa = _split_style(a) if not empty_a else ("", frozenset())
                    vb, fb = _split_style(b) if not empty_b else ("", frozenset())
                    note = ""
                    if fa != fb and not (empty_a or empty_b):
                        note = "Định dạng: " + _fmt_text(" ".join([f"+{t}" for t in sorted(fb - fa)]
                                                                  + [f"-{t}" for t in sorted(fa - fb)]))
                    elif fb and empty_a:
                        note = "Định dạng: " + _fmt_text(" ".join(f"+{t}" for t in sorted(fb)))
                    it = new_item(kind="value", title=f"{verb} {first}{ev.new}",
                                  old=_pretty(va) if not empty_a else "", new=_pretty(vb) if not empty_b else "",
                                  detail=note)
                    mark(it, ev.new, col)
                    continue
            elif ch[0] == "move":     # the whole new row is selected, nothing marked (DESIGN.md §3)
                it = new_item(kind="rows", title=f"Dòng {ch[1]} (bản cũ) dời đến dòng {ch[2]}")
                mark_area(it, f"@A{ch[2]}:{get_column_letter(new_sheet_width)}{ch[2]}")
                continue
            elif ch[0] == "sorted":   # one item for the whole sort, every moved row selected
                key = f"sorted {ch[1]}"
                if key not in fmt_by_key:
                    lbl = column_labels(new_sheet.rows).get(ev.new, {}).get(ch[1])
                    fmt_by_key[key] = new_item(
                        kind="rows", title=f"Bảng sắp xếp lại theo cột {ch[1]}{f' ({lbl})' if lbl else ''}"
                                           f"{' (giảm dần)' if ch[2] == 'desc' else ''}",
                        detail="Các dòng chỉ đổi chỗ; nội dung sửa (nếu có) được liệt kê riêng")
                mark_area(fmt_by_key[key], f"@A{ev.new}:{get_column_letter(new_sheet_width)}{ev.new}")
                continue
            elif ch[0] == "renumber":
                key = f"đánh lại số thứ tự cột {ch[1]}"
                it = fmt_by_key.get(key) or fmt_by_key.setdefault(key, new_item(kind="format", title=key))
                mark(it, ev.new, ch[1])
                continue
            elif ch[0] == "unsure":
                it = new_item(kind="rows", title=f"Dòng {ev.new} ghép với dòng {ev.old} (bản cũ): cần kiểm tra",
                              detail=f"Ghép chỉ dựa trên độ giống nhau ({ch[1]}%), không có cột mã")
                mark_area(it, f"@A{ev.new}:{get_column_letter(new_sheet_width)}{ev.new}")
                continue
            elif ch[0] == "merge":
                key = f"đổi vùng gộp ô {ch[1]} → {ch[2]}"
                it = fmt_by_key.get(key) or fmt_by_key.setdefault(key, new_item(kind="format", title=key))
                mark(it, ev.new, ch[2])
                continue
            else:
                key = _fmt_text(ch[2])
                it = fmt_by_key.get(key) or fmt_by_key.setdefault(key, new_item(kind="format", title=key))
                for c in ch[1].split(", "):
                    mark(it, ev.new, c)
                continue
            it = fmt_by_key.get(key) or fmt_by_key.setdefault(key, new_item(kind="format", title=key))
            mark(it, ev.new, col)

    # drawings / dropdowns / hidden columns
    for title, la, lb in (("Hình/shape", [f"{d.kind} {d.name} @{d.anchor} {d.text}" for d in old_sheet.drawings],
                           [f"{d.kind} {d.name} @{d.anchor} {d.text}" for d in new_sheet.drawings]),
                          ("Quy tắc", old_sheet.rules, new_sheet.rules)):
        removed_lines, added_lines = moved_aware_changes(la, lb, rowmap)
        drawing = title == "Hình/shape"
        for x in removed_lines:
            it = new_item(kind="format", title=f"{title}: bỏ", detail=x)
            if drawing:
                mark_area(it, x, rowmap)
        for x in added_lines:
            it = new_item(kind="format", title=f"{title}: thêm", detail=x)
            if drawing:
                mark_area(it, x)
    if old_sheet.state != new_sheet.state:
        new_item(kind="format", title=f"Trạng thái sheet: {old_sheet.state} → {new_sheet.state}")

    # order by position in the sheet
    def pos(it):
        if it["cells"]:
            return min((r, c) for r, c, _ in it["cells"])
        if it.get("anchor") is not None:
            return (it["anchor"] - 0.5, 0)
        return (10 ** 9, 0)
    order = sorted(items, key=pos)
    remap = {it["id"]: i for i, it in enumerate(order)}
    for it in order:
        it["id"] = remap[it["id"]]
    marks = {k: [remap[i] for i in v] for k, v in marks.items()}
    removed = {k: [(o, t, remap[i]) for o, t, i in v] for k, v in removed.items()}
    return order, marks, added, removed


_ANCHOR = re.compile(r"@(\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)")


def _cells_label(cells: list[tuple[int, int, int]]) -> str:
    names = []
    for r, a, b in cells:
        names.append(f"{get_column_letter(a)}{r}" + (f":{get_column_letter(b)}{r}" if b > a else ""))
    names = list(dict.fromkeys(names))
    shown = ", ".join(names[:6])
    return shown + (f" … ({len(names)} vùng)" if len(names) > 6 else "")


# ================================================================= cell drawing
def _css_color(hexrgb: str | None) -> str | None:
    return f"#{hexrgb}" if hexrgb else None


def _border(side, styles: StyleReader) -> str | None:
    if side is None or side.style is None:
        return None
    width = {"thick": 3, "medium": 2, "double": 3}.get(side.style, 1)
    kind = {"dashed": "dashed", "dotted": "dotted", "hair": "dotted", "double": "double",
            "mediumDashed": "dashed", "dashDot": "dashed", "mediumDashDot": "dashed"}.get(side.style, "solid")
    color = _css_color(styles.rgb(side.color)) or "#000"
    return f"{width}px {kind} {color}"


def _cell_css(c, styles: StyleReader) -> str:
    css = []
    if c.fill is not None and c.fill.fill_type == "solid":
        bg = styles.rgb(c.fill.fgColor)
        if bg:
            css.append(f"background:#{bg}")
    f = c.font
    if f is not None:
        color = styles.rgb(f.color)
        if color and color != "000000":
            css.append(f"color:#{color}")
        if f.b:
            css.append("font-weight:bold")
        if f.i:
            css.append("font-style:italic")
        deco = [d for d, on in (("line-through", f.strike), ("underline", f.u and f.u != "none")) if on]
        if deco:
            css.append("text-decoration:" + " ".join(deco))
        if f.sz and abs(float(f.sz) - 11) > 0.1:
            css.append(f"font-size:{float(f.sz) * 4 / 3:.0f}px")
    b = c.border
    if b is not None:
        for side, name in ((b.left, "left"), (b.right, "right"), (b.top, "top"), (b.bottom, "bottom")):
            v = _border(side, styles)
            if v:
                css.append(f"border-{name}:{v}")
    a = c.alignment
    if a is not None:
        if a.horizontal in ("center", "centerContinuous", "right", "justify"):
            css.append("text-align:" + ("center" if a.horizontal.startswith("center") else a.horizontal))
        if a.vertical in ("center", "top"):
            css.append("vertical-align:" + ("middle" if a.vertical == "center" else "top"))
        if a.wrap_text:
            css.append("white-space:pre-wrap")
    return ";".join(css)


def _cell_html(value, cached, number_format, styles: StyleReader) -> str:
    if value is None:
        return ""
    if isinstance(value, CellRichText):
        out = []
        for block in value:
            if isinstance(block, str):
                out.append(esc(block))
                continue
            css = []
            if block.font is not None:
                color = styles.rgb(block.font.color)
                if color and color != "000000":
                    css.append(f"color:#{color}")
                if block.font.b:
                    css.append("font-weight:bold")
                if block.font.strike:
                    css.append("text-decoration:line-through")
            out.append(f'<span style="{";".join(css)}">{esc(block.text)}</span>' if css else esc(block.text))
        return "".join(out)
    if isinstance(value, str) and value.startswith("="):
        value = cached
        if value is None:
            return ""
    shown = numfmt_display(value, number_format) if not isinstance(value, str) else None
    if shown is None:
        if isinstance(value, dt.datetime) and value.time() == dt.time(0):
            shown = value.date().isoformat()
        elif isinstance(value, float) and value.is_integer():
            shown = str(int(value))
        else:
            shown = str(value)
    return esc(shown)


def _overflow_room(ws, cell, r, c, max_c, merged, covered, widths) -> int:
    """Width text may use: its own cell + empty cells to the right (0 = no overflow)."""
    if not isinstance(cell.value, (str, CellRichText)) or (r, c) in merged:
        return 0
    a = cell.alignment
    if a is not None and (a.wrap_text or a.horizontal in ("right", "center", "centerContinuous", "fill", "justify")):
        return 0
    extra = 0
    for cc in range(c + 1, max_c + 1):
        if (r, cc) in covered or (r, cc) in merged or ws.cell(r, cc).value is not None:
            break
        extra += widths[cc - 1]
    return widths[c - 1] + extra - 6 if extra else 0


def _formula(value, links: dict) -> str:
    """Formula as Excel's formula bar shows it; external workbook index [n] -> [file name]."""
    text = getattr(value, "text", None) if not isinstance(value, str) else value
    if not isinstance(text, str) or not text.startswith("="):
        return ""
    return re.sub(r"\[(\d+)\]", lambda m: f"[{links.get(int(m.group(1)), m.group(1))}]", text)


def _sync_notes_html(warnings) -> str:
    """Ghi chú đồng bộ (DESIGN.md §4): what the sync noticed about the source file, on every sheet."""
    if not warnings:
        return ""
    body = "<br>".join(esc(w[:1].upper() + w[1:]) for w in warnings)
    return f'<div class="gaps sync-notes"><b>⚠ Ghi chú đồng bộ:</b><br>{body}</div>'


def _gaps_html(gaps) -> str:
    if not gaps:
        return ""
    what = " · ".join(f"{n} {k}" for k, n in gaps.items())
    return (f'<div class="gaps" title="Báo cáo chưa vẽ được các phần này; nội dung vẫn có trong mirror">'
            f'ⓘ Chưa hiển thị trên lưới: {esc(what)} · <a href="#" class="open-orig">Mở file gốc</a></div>')


def render_sheet(ws, wsv, styles, items, marks, added, removed, css_classes: dict,
                 drawings: str = "", reach: tuple = (0, 0), links: dict | None = None,
                 in_cell: dict | None = None) -> str:
    """wsv(): the sheet with cached formula values, loaded only when a formula is drawn."""
    in_cell = in_cell or {}
    kind_of = {it["id"]: it["kind"] for it in items}
    area = {it["id"] for it in items if it.get("area")}    # drawings: selectable range only
    max_r, max_c = extent(ws)          # not ws.max_row / max_column: see xlsx.extent
    for (r, c) in marks:
        max_r, max_c = max(max_r, r), max(max_c, c)
    max_r, max_c = max(max_r, reach[0]), max(max_c, reach[1])   # room for pictures / shapes
    truncated = max_r * max_c > MAX_CELLS
    if truncated:
        max_r = max(1, MAX_CELLS // max_c)
    merged, covered = {}, set()
    for rng in ws.merged_cells.ranges:
        merged[(rng.min_row, rng.min_col)] = rng
        for r in range(rng.min_row, rng.max_row + 1):
            for c in range(rng.min_col, rng.max_col + 1):
                if (r, c) != (rng.min_row, rng.min_col):
                    covered.add((r, c))

    default_w = ws.sheet_format.defaultColWidth or 8.43
    widths = []
    for c in range(1, max_c + 1):
        d = ws.column_dimensions.get(get_column_letter(c))
        w = d.width if d is not None and d.width else default_w
        widths.append(0 if d is not None and d.hidden else round(w * 7 + 5))
    changed_rows = {r for (r, _), ids in marks.items() if set(ids) - area}
    value_rows = {r for (r, _), ids in marks.items() if any(kind_of[i] == "value" for i in ids)}
    nogrid = " nogrid" if ws.sheet_view.showGridLines is False else ""
    out = ['<div class="doc">', f'<table class="grid{nogrid}" style="width:{44 + sum(widths)}px"><colgroup><col style="width:44px">']
    out += [f'<col style="width:{w}px" data-w="{w}">' for w in widths]
    out.append('</colgroup><thead><tr><th class="corner"></th>')
    # .rz: the border to drag (double-click: fit the column); not on hidden columns
    rz = '<i class="rz"></i>'
    out += [f'<th data-c="{c}">{get_column_letter(c)}{rz if widths[c - 1] else ""}</th>' for c in range(1, max_c + 1)]
    out.append("</tr></thead><tbody>")

    # a removed row is never drawn inside a merged block (it would split the rowspan) nor below the grid
    inside = {r for rng in ws.merged_cells.ranges for r in range(rng.min_row + 1, rng.max_row + 1)}
    gone: dict = {}
    for at, rows in removed.items():
        while at is not None and at in inside:
            at += 1
        gone.setdefault(None if at is not None and at > max_r else at, []).extend(rows)

    def removed_rows(anchor):
        for old_no, line, iid in gone.get(anchor, []):
            out.append(f'<tr class="removed" data-items="{iid}" data-ref="Dòng {old_no} (cũ)"><th title="dòng bị xóa">✕</th>'
                       f'<td colspan="{max_c}"><b>Dòng {old_no} (bản cũ) đã bị xóa:</b> {_rich(line)}</td></tr>')

    for r in range(1, max_r + 1):
        removed_rows(r)
        rd = ws.row_dimensions.get(r)
        h = f' style="height:{rd.ht * 4 / 3:.0f}px"' if rd is not None and rd.ht else ""
        cls = []
        if rd is not None and rd.hidden:
            cls.append("hidden-row")
        th_cls = ("r-add" if r in added else "r-val" if r in value_rows
                  else "r-fmt" if r in changed_rows else "")
        out.append(f'<tr class="{" ".join(cls)}"{h}><th class="{th_cls}">{r}</th>')
        for c in range(1, max_c + 1):
            if (r, c) in covered:
                continue
            cell = ws.cell(r, c)
            attrs, classes = "", []
            rng = merged.get((r, c))
            span_cells = [(r, c)]
            if rng is not None:
                if rng.max_col > rng.min_col:
                    attrs += f' colspan="{rng.max_col - rng.min_col + 1}"'
                if rng.max_row > rng.min_row:
                    attrs += f' rowspan="{rng.max_row - rng.min_row + 1}"'
                span_cells = [(rr, cc) for rr in range(rng.min_row, rng.max_row + 1)
                              for cc in range(rng.min_col, rng.max_col + 1)]
            ids = sorted({i for sc in span_cells for i in marks.get(sc, [])})
            if ids:
                kinds = {kind_of[i] for i in ids if i not in area}
                if kinds:
                    classes.append("m-val" if "value" in kinds else "m-fmt")
                attrs += f' data-items="{" ".join(map(str, ids))}"'
            ref = f"{get_column_letter(c)}{r}"
            if rng is not None:
                ref += f":{get_column_letter(rng.max_col)}{rng.max_row}"
            attrs += f' data-ref="{ref}"'
            f = _formula(cell.value, links or {}) if cell.data_type == "f" else ""
            if f:
                attrs += f' data-f="{esc(f)}"'
            css = _cell_css(cell, styles)
            if css:
                classes.append(css_classes.setdefault(css, f"s{len(css_classes)}"))
            if ref.split(":")[0] in in_cell:
                # DESIGN.md §3: a "Place in Cell" picture, fitted to the cell (or merged area), aspect kept
                src, alt = in_cell[ref.split(":")[0]]
                rows_ = range(r, (rng.max_row if rng is not None else r) + 1)
                cols_ = range(c, (rng.max_col if rng is not None else c) + 1)
                hpx = sum((ws.row_dimensions[x].ht if ws.row_dimensions.get(x) is not None
                           and ws.row_dimensions[x].ht else (ws.sheet_format.defaultRowHeight or 15)) * 4 / 3
                          for x in rows_)
                wpx = sum(widths[x - 1] for x in cols_)
                content = (f'<img class="ci" src="{src}" alt="{esc(alt)}" '
                           f'style="max-width:{max(wpx - 4, 1):.0f}px;max-height:{max(hpx - 4, 1):.0f}px">')
                out.append(f'<td{attrs}{" class=" + chr(34) + " ".join(classes + ["pic"]) + chr(34)}>{content}</td>')
                continue
            v = cell.value
            cached = wsv().cell(r, c).value if isinstance(v, str) and v.startswith("=") else None
            content = _cell_html(v, cached, cell.number_format, styles)
            # Excel lets text run over empty cells to the right; draw it above them
            room = _overflow_room(ws, cell, r, c, max_c, merged, covered, widths) if content else 0
            if room:
                va = {"center": "center", "top": "flex-start"}.get(cell.alignment.vertical if cell.alignment else "", "flex-end")
                content = f'<span class="ov" style="width:{room}px;align-items:{va}">{content}</span>'
                classes.append("ovf")
            if classes:
                attrs += f' class="{" ".join(classes)}"'
            out.append(f"<td{attrs}>{content}</td>")
        out.append("</tr>")
    removed_rows(None)
    out.append("</tbody></table>" + drawings + "</div>")
    if truncated:
        out.append(f'<p class="note">Chỉ hiển thị {max_r} dòng đầu. Mở file gốc để xem đầy đủ.</p>')
    return "".join(out)


_PART = r"(?:bold|italic|strike|underline|color:#[0-9A-Fa-f]{6})"
_VALUE = re.compile(r"\s*\{value:[^{}]*\}")   # mirror-only raw value, not shown in the report
_RICH = re.compile(rf"\[({_PART}(?: {_PART})*)\](.*?)\[/\]", re.S)


_PIC = re.compile(r"\[picture in cell: assets/[^\]\s]+\]")


def _rich(text) -> str:
    """Escape, then turn the mirror's rich-text runs  [color:#FF0000 strike]abc[/]  into formatted text,
    exactly as the run looks in Excel (only these tokens; other brackets stay as they are)."""
    def run(m):
        css = []
        for part in m.group(1).split():
            if part.startswith("color:"):
                css.append(f"color:{part[6:]}")
            else:
                css.append({"bold": "font-weight:700", "italic": "font-style:italic",
                            "strike": "text-decoration:line-through", "underline": "text-decoration:underline"}[part])
        if "text-decoration:line-through" in css and "text-decoration:underline" in css:
            css = [c for c in css if not c.startswith("text-decoration")] + ["text-decoration:underline line-through"]
        return f'<span class="rt" style="{";".join(css)}">{m.group(2)}</span>'
    return _PIC.sub('<i class="pic-t">Ảnh trong ô</i>', _RICH.sub(run, esc(_VALUE.sub("", str(text)))))


def _item_html(it: dict) -> str:
    where = _cells_label(it["cells"]) if it["cells"] else ""
    body = ""
    if it["kind"] == "value":
        if it.get("old"):
            body += f'<div class="df old"><span class="lb">Cũ</span><span class="tx">{_rich(it["old"])}</span></div>'
        if it.get("new"):
            body += f'<div class="df new"><span class="lb">Mới</span><span class="tx">{_rich(it["new"])}</span></div>'
    if it.get("detail"):
        body += f'<div class="sub">{_rich(it["detail"])}</div>'
    if it["kind"] == "format" and where and not it.get("area"):
        body += f'<div class="sub">{esc(where)}</div>'
    return (f'<div class="it k-{it["kind"]}" data-id="{it["id"]}"><i class="k"></i>'
            f'<div class="body"><div class="t">{_swatches(_cap(it["title"]))}</div>{body}</div></div>')


# ================================================================= page
# Excel style (docsync/DESIGN.md): Excel green for chrome and selection; meaning colours as listed there.
_LIGHT = ("--bg:#f3f3f3;--fg:#111111;--fg2:#3a3a3a;--muted:#6b6b6b;--line:#e1e1e1;--line2:#c8c8c8;--card:#fff;"
          "--accent:#107c41;--accent-soft:#e9f5ee;--bar:#107c41;--pass:#107c41;--pass-soft:#e9f5ee;"
          "--fail:#b42318;--fail-soft:#fef3f2;--warn:#a15c07;--warn-soft:#fff7e8;--on:#fff")
_DARK = ("--bg:#1b1b1b;--fg:#ededed;--fg2:#c8c8c8;--muted:#9a9a9a;--line:#2e2e2e;--line2:#404040;--card:#242424;"
         "--accent:#3fae6e;--accent-soft:#17301f;--bar:#0b5a2f;--pass:#3fae6e;--pass-soft:#17301f;"
         "--fail:#ff8a80;--fail-soft:#2d1614;--warn:#f0b24a;--warn-soft:#2a2112;--on:#111111")
TOKENS = (f":root{{{_LIGHT}}}@media (prefers-color-scheme: dark){{:root:not([data-theme=\"light\"]){{{_DARK}}}}}"
          f":root[data-theme=\"dark\"]{{{_DARK}}}")

_ASSETS = Path(__file__).resolve().parent / "assets"
_ICON_SVG = (_ASSETS / "icon.svg").read_text(encoding="utf-8").strip()
FAVICON = "data:image/svg+xml;base64," + __import__("base64").b64encode(_ICON_SVG.encode()).decode()
ICON = (_ICON_SVG.replace(' xmlns="http://www.w3.org/2000/svg"', "")
        .replace('width="512" height="512"', 'width="28" height="28"')
        .replace('role="img" aria-label="docsync"', 'aria-hidden="true"'))
LOGO = ((_ASSETS / "vuong-logo.svg").read_text(encoding="utf-8").strip()
        .replace(' xmlns="http://www.w3.org/2000/svg"', "")
        .replace('width="1124" height="1124"', 'width="18" height="18" aria-hidden="true"')
        .replace('fill="#111111"', 'class="d"').replace('fill="#ffffff"', 'class="v"'))

_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="{c}">{d}</svg>'
ICONS = {
    "sun": _SVG.format(c="sun", d='<circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9"/>'),
    "moon": _SVG.format(c="moon", d='<path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z"/>'),
    "back": _SVG.format(c="", d='<path d="M9.5 3.5 5 8l4.5 4.5"/>'),
    "download": _SVG.format(c="", d='<path d="M8 2.5v7.5M4.8 7 8 10.2 11.2 7M3 13.5h10"/>'),
    "external": _SVG.format(c="", d='<path d="M9.5 2.5h4v4M13.5 2.5 8 8M11.5 9.5v3.2a.8.8 0 0 1-.8.8H3.3a.8.8 0 0 1-.8-.8V5.3a.8.8 0 0 1 .8-.8h3.2"/>'),
}
THEME_BTN = ('<button class="btn icon-btn theme" title="Giao diện sáng / tối" aria-label="Giao diện sáng / tối">'
             + ICONS["moon"] + ICONS["sun"] + '</button>')
HEADER_CSS = r"""
header .btn{height:32px;border-radius:0;gap:6px;font-weight:500}header .btn svg{display:block;flex:none}
header .icon-btn{width:32px;padding:0;display:inline-grid;place-items:center}
.theme .sun{display:none}.theme.is-dark .sun{display:block}.theme.is-dark .moon{display:none}
"""

CSS = TOKENS + HEADER_CSS + r"""
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;display:flex;flex-direction:column;background:var(--bg);color:var(--fg);
 font:13px/1.5 "Segoe UI",-apple-system,system-ui,Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
.btn{display:inline-flex;align-items:center;gap:6px;height:30px;padding:0 12px;border:1px solid var(--line2);border-radius:0;background:var(--card);color:var(--fg);text-decoration:none;font-size:13px;white-space:nowrap}
.btn:hover{border-color:var(--muted)}
.icon-btn{width:30px;justify-content:center;padding:0}
/* ---- top bar */
header{height:52px;flex:none;display:flex;align-items:center;gap:14px;padding:0 16px;background:var(--bar);color:#fff}
header .btn{background:transparent;border-color:rgba(255,255,255,.55);color:#fff}header .btn:hover{background:rgba(255,255,255,.14);border-color:#fff}
header .btn.primary{background:#fff;border-color:#fff;color:var(--bar);font-weight:600}header .btn.primary:hover{background:#e9f5ee}
.brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:13px;letter-spacing:.01em;padding-right:14px;border-right:1px solid rgba(255,255,255,.3)}
.brand svg{display:block;flex:none;border-radius:6.5px;outline:1px solid rgba(255,255,255,.35)}
.crumb{display:flex;align-items:baseline;gap:8px;min-width:0;flex:1}
.crumb .dir{color:rgba(255,255,255,.75);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 3 auto}.crumb .doc{min-width:0;flex:0 1 auto}.crumb .doc{font-weight:600;font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ver{flex:none;white-space:nowrap;font-size:11px;font-weight:600;color:#fff;border:1px solid rgba(255,255,255,.55);border-radius:0;padding:1px 6px}
.who{display:flex;align-items:center;gap:10px;color:rgba(255,255,255,.8);white-space:nowrap}
.av{width:26px;height:26px;border-radius:0;background:#fff;color:var(--bar);display:grid;place-items:center;font-size:11px;font-weight:700}
.who b{color:#fff;font-weight:600}
@media (max-width:1100px){.who>span:last-child{display:none}}   /* narrow: the avatar alone, the document name keeps its room */
@media (max-width:900px){.who,.crumb .kind,header .brand>span{display:none}}   /* narrower: the document name first */
/* ---- formula bar (Excel) */
.fbar{height:34px;flex:none;display:flex;align-items:center;background:var(--card);border-bottom:1px solid var(--line);font-size:13px}
.fbar .nb{width:120px;height:100%;display:flex;align-items:center;padding:0 12px;border-right:1px solid var(--line);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fbar .fx{padding:0 12px;color:var(--muted);font-style:italic;font-family:Georgia,serif;border-right:1px solid var(--line);height:100%;display:flex;align-items:center}
.fbar .fv{flex:1;min-width:0;padding:0 12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* ---- layout */
.layout{flex:1;display:grid;grid-template-columns:minmax(0,1fr) 360px;min-height:0}
.main{display:flex;flex-direction:column;min-width:0;min-height:0}
.pane{flex:1;overflow:auto;background:#fff;min-width:0}
.sheet{display:none}.sheet.on{display:block}
/* ---- sheet tabs (Excel) */
.tabs{container:tabs/inline-size;height:38px;flex:none;display:flex;align-items:stretch;background:var(--bg);border-top:1px solid var(--line2);position:relative}
.tabs .arw{width:30px;display:grid;place-items:center;color:var(--muted);font-size:15px}
.tabs .arw:hover{color:var(--fg);background:var(--accent-soft)}
.strip{flex:1;min-width:150px;display:flex;overflow-x:auto;scrollbar-width:thin;scrollbar-color:var(--line2) transparent;border-left:1px solid var(--line)}
.strip::-webkit-scrollbar{height:5px}.strip::-webkit-scrollbar-thumb{background:var(--line2);border-radius:0}
.tabs .arw.all{font-size:16px}.tabs .arw.all.open{color:var(--accent);background:var(--accent-soft)}
.menu{position:absolute;left:4px;bottom:calc(100% + 4px);z-index:40;min-width:260px;max-width:420px;max-height:min(60vh,520px);overflow:auto;
 background:var(--card);border:1px solid var(--line2);border-radius:0;box-shadow:0 6px 20px rgba(0,0,0,.18);padding:4px 0}
.menu[hidden]{display:none}
.menu .hd{padding:6px 14px 4px;font-size:11px;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.menu .sh{padding:6px 14px 6px 24px;border:0;height:auto}
.menu .sh .dot{position:absolute;left:12px}
.menu .sh.on{background:var(--accent-soft);box-shadow:inset 3px 0 0 var(--accent)}.menu .sh.on::after{display:none}
.menu .sh .c{margin-left:auto;padding-left:16px}
.sh{flex:none;display:flex;align-items:center;gap:6px;padding:0 14px;border-right:1px solid var(--line);color:var(--fg2);cursor:pointer;white-space:nowrap;position:relative}
.sh:hover{background:var(--accent-soft)}
.sh.on{background:var(--card);color:var(--accent);font-weight:600}
.sh.on::after{content:"";position:absolute;left:10px;right:10px;bottom:4px;height:2px;background:var(--accent);border-radius:0}
.sh .dot{width:6px;height:6px;border-radius:50%;flex:none}
.sh.k-value .dot{background:var(--warn)}.sh.k-format .dot{background:var(--fg)}
.sh .c{font-size:11px;color:var(--muted);font-weight:400;font-variant-numeric:tabular-nums}
.sh.hid .nm{font-style:italic;color:var(--muted)}
td.pic{text-align:center;vertical-align:middle}.ci{display:block;margin:auto;object-fit:contain}
.sh.tc .nm{background:var(--tab);color:var(--tab-ink);padding:1px 6px;border-radius:0}
.sh.tc.on .nm{background:none;color:inherit;padding:0}
.strip .sh.tc.on::after{background:var(--tab)}
/* ---- column widths: drag / double-click a header border, fit every column */
.grid thead th .rz{position:absolute;top:0;right:-4px;width:8px;height:100%;cursor:col-resize;z-index:8}
.grid thead th .rz:hover,body.resizing .rz.on{background:linear-gradient(90deg,transparent 3px,#107c41 3px,#107c41 5px,transparent 5px)}
body.resizing,body.resizing *{cursor:col-resize!important;user-select:none}
.grid td.wr{white-space:pre-wrap;word-break:break-word}.grid td.wr .ov{width:auto!important;display:block}
.fitb{flex:none;display:flex;align-items:center;padding:0 14px;border:0;border-left:2px solid var(--line2);border-radius:0;background:none;color:var(--fg2);font-size:12px;cursor:pointer;white-space:nowrap}
.fitb:hover{background:var(--accent-soft);color:var(--fg)}
.fitb .b,.fitb.on .a{display:none}.fitb.on .b{display:inline}.fitb.on{color:var(--accent);box-shadow:inset 0 -2px 0 var(--accent)}
/* ---- zoom (Excel status bar) */
.zoom{flex:none;display:flex;align-items:center;gap:4px;padding:0 12px;border-left:1px solid var(--line);color:var(--fg2)}
.zoom .zb{width:24px;height:24px;border-radius:0;font-size:16px;line-height:1;display:grid;place-items:center}
.zoom .zb:hover,.zoom .zv:hover{background:var(--accent-soft)}
.zoom input{width:110px;cursor:pointer;margin:0 2px;-webkit-appearance:none;appearance:none;height:4px;background:var(--line2)}.zoom input::-webkit-slider-thumb{-webkit-appearance:none;width:10px;height:16px;background:var(--accent);border:0;border-radius:0}.zoom input::-moz-range-thumb{width:10px;height:16px;background:var(--accent);border:0;border-radius:0}
.zoom .zv{min-width:46px;height:24px;border-radius:0;font-size:12px;font-variant-numeric:tabular-nums;text-align:right;padding:0 4px}
.brand-foot{flex:none;display:flex;align-items:center;gap:8px;padding:0 14px;font-size:12px;color:var(--muted);border-left:1px solid var(--line)}
@container tabs (max-width:960px){.brand-foot{display:none}.zoom input{display:none}}
@container tabs (max-width:720px){.fitb .t{display:none}.zoom .zb{display:none}.fitb{padding:0 12px}}
.brand-foot .d{fill:var(--fg)}.brand-foot .v{fill:var(--card)}
/* changes */
aside{background:var(--card);border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0}
.stats{display:flex;align-items:center;gap:4px;padding:6px 8px;border-bottom:1px solid var(--line);container:stats/inline-size}
.stat em{font-style:normal;white-space:nowrap}
@container stats (max-width:330px){.stat em{display:none}}   /* narrow: number + dot, the label in the tooltip */
.stepper .icon-btn{width:28px;height:28px}
.stat{display:flex;align-items:baseline;gap:5px;padding:3px 7px;border:1px solid var(--line);text-align:left}
.stat:hover{background:var(--bg)}
.stat b{font-size:13px;line-height:1.1;font-weight:700;font-variant-numeric:tabular-nums}
.stat span{display:flex;align-items:center;gap:4px;font-size:11.5px;color:var(--muted)}
.stat span i{width:8px;height:8px;border-radius:50%}
.stat.value span i{background:var(--warn)}.stat.format span i{background:var(--fg)}.stat.rows span i{background:var(--fail)}
.stat.off b,.stat.off span{opacity:.35;text-decoration:line-through}
.stepper{margin-left:auto;display:flex;align-items:center;gap:6px}
.list{flex:1;overflow:auto}
.lgh{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:8px;padding:7px 16px;background:var(--bg);border-bottom:1px solid var(--line);
 font-size:12px;font-weight:600;color:var(--fg2);cursor:pointer}
.lgh .nm{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lgh .c{font-size:11px;color:var(--muted);font-variant-numeric:tabular-nums}
.lgh .lgv{width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid currentColor;transition:transform .12s}
.lists.lfold .lgh .lgv{transform:rotate(-90deg)}.lists.lfold>:not(.lgh){display:none}
.lists.lcur .lgh{color:var(--accent);box-shadow:inset 3px 0 0 var(--accent)}
.it{display:flex;gap:12px;padding:12px 16px;border-bottom:1px solid var(--line);cursor:pointer}
.it:hover{background:var(--bg)}
.it.on{background:var(--accent-soft);box-shadow:inset 3px 0 0 var(--accent)}
.it .k{flex:none;width:8px;height:8px;border-radius:50%;margin-top:6px}
.k-value .k{background:var(--warn)}.k-format .k{background:var(--fg)}.k-rows .k{background:var(--fail)}
.it .body{min-width:0;flex:1}
.it .t{font-weight:600;color:var(--fg)}
.df{display:flex;gap:8px;margin-top:6px;padding:4px 8px;border-radius:0;font-size:12.5px;white-space:pre-wrap;word-break:break-word}
.df .lb{flex:none;width:24px;font-size:11px;font-weight:600;opacity:.75;padding-top:1px}
.df.old{background:var(--fail-soft);color:var(--fail)}.df.old .tx{text-decoration:line-through;text-decoration-thickness:1px}
.df.new{background:var(--pass-soft);color:var(--pass)}
.sub{margin-top:4px;color:var(--muted);font-size:12px;white-space:pre-wrap;word-break:break-word}
.sw{display:inline-block;width:10px;height:10px;border-radius:0;border:1px solid rgba(0,0,0,.2);vertical-align:-1px;margin:0 4px 0 3px}
.empty{color:var(--muted);padding:28px 16px;text-align:center}
.hint{padding:10px 16px;border-top:1px solid var(--line);color:var(--muted);font-size:11.5px;display:flex;gap:12px;flex-wrap:wrap}
kbd{font:11px/1 ui-monospace,Consolas,monospace;border:1px solid var(--line2);border-bottom-width:2px;border-radius:0;padding:1px 5px;color:var(--fg2)}
.hidden-x{display:none!important}
body.hide-value .it.k-value,body.hide-format .it.k-format,body.hide-rows .it.k-rows{display:none}
/* ---- grid: the document stays a light Excel-like sheet in every theme */
table.grid{border-collapse:collapse;table-layout:fixed;font-size:12px;color:#111;background:#fff}
.grid thead th{position:sticky;top:0;background:#fafafa;color:#8a8a8a;font-weight:400;border:0;z-index:5;font-size:11px;height:22px;box-shadow:inset -1px -1px 0 #e3e3e3}
.grid tbody th{position:sticky;left:0;z-index:4;background:#fafafa;color:#9a9a9a;font-weight:400;border:0;box-shadow:inset -1px -1px 0 #e3e3e3;text-align:right;padding-right:8px;font-size:11px;font-variant-numeric:tabular-nums}
.grid th.corner{left:0;z-index:6}
/* annotation layer only (DESIGN.md): never tint, dim or cover the document cells */
.grid th.r-val,.grid th.r-fmt,.grid th.r-add{font-weight:700}
.grid th.r-val{color:#a15c07}.grid th.r-fmt{color:#111}.grid th.r-add{color:#107c41}
/* headers of the selected range, as in Excel */
.grid thead th.hl{background:#e9f5ee;color:#107c41;font-weight:600;box-shadow:inset 0 -2px 0 #107c41,inset -1px 0 0 #e3e3e3}
.grid tbody th.hl{background:#e9f5ee;box-shadow:inset -2px 0 0 #107c41,inset 0 -1px 0 #e3e3e3}
.grid tbody th.hl:not(.r-val):not(.r-fmt):not(.r-add){color:#107c41;font-weight:600}
.grid td{border:1px solid #f1f1f1;padding:1px 3px;white-space:nowrap;overflow:hidden;vertical-align:bottom;max-width:0;position:relative}
.grid td.ovf{overflow:visible}  /* Excel: text runs on only over empty cells, else it is cut at the border */
.grid.nogrid td{border-color:transparent}
.ov{position:absolute;left:3px;top:0;bottom:0;display:flex;white-space:nowrap;overflow:hidden;z-index:1;pointer-events:none}
.grid td.m-val::after{content:"";position:absolute;right:0;top:0;border-top:7px solid #a15c07;border-left:7px solid transparent;z-index:2}
body.hide-value .grid td.m-val::after{display:none}
.grid tr.removed td{position:relative;z-index:3;background:#fef3f2;color:#b42318;white-space:normal;border:0;border-top:1px solid #f4cdc8;border-bottom:1px solid #f4cdc8;padding:5px 10px;font-size:12px}
.grid tr.removed th{background:#fef3f2;color:#b42318;border-color:#f4cdc8}
body.hide-rows .grid tr.removed{display:none}
.grid tr.hidden-row th{color:#c8c8c8}
.sheet{position:relative}
/* drawings: document layer, positioned by JS from their anchors (DESIGN.md §3) */
.doc{position:relative;width:max-content}
.drawings{position:absolute;left:0;top:0;width:0;height:0;z-index:2;pointer-events:none}
.da{position:absolute}.da>*,.dg>*{position:absolute;box-sizing:border-box}
.dp{object-fit:fill}.dl{overflow:visible}
.ds .tx{position:absolute;inset:0;display:flex;flex-direction:column;overflow:hidden;font:11pt Calibri,"Segoe UI",sans-serif;line-height:1.2}
.ds .tx p{margin:0}
.dx{border:1px dashed #9a9a9a;background:rgba(243,243,243,.7);display:grid;place-items:center;color:#6b6b6b;font-size:12px;text-align:center;padding:4px}
.gaps{margin:10px 12px 4px;padding:8px 10px;background:var(--bg);color:var(--muted);font-size:12px;border-radius:0;line-height:1.5}
.gaps a{color:var(--accent)}
.outline{position:absolute;left:0;top:0;pointer-events:none;z-index:3;overflow:visible}
#tip{position:fixed;display:none;z-index:50;max-width:440px;background:#111;color:#fff;padding:8px 10px;border-radius:0;white-space:pre-wrap;font-size:12px;
 pointer-events:none;box-shadow:0 6px 20px rgba(0,0,0,.2)}
#tip .o{color:#ff9b94;text-decoration:line-through}#tip .n{color:#6ee7a0}
.note{padding:8px 16px;color:var(--warn)}
@media (max-width:1180px){.layout{grid-template-columns:minmax(0,1fr) 320px}.who .when{display:none}.brand-foot span{display:none}}
"""

JS = r"""
const ITEMS = JSON.parse(document.getElementById('items').textContent);
let sheet = 0, cur = {};
const $ = (s, r=document) => r.querySelector(s), $$ = (s, r=document) => [...r.querySelectorAll(s)];
const B = document.body.classList;
function visible(i, s=sheet){ return !B.contains('hide-' + ITEMS[s][i].kind); }
// every change of every sheet, in order: n / p and the counter go across sheets
const ALL = ITEMS.flatMap((xs, s) => xs.map((_, i) => [s, i]));
function showSheet(i, fromList=false){
  sheet = i;
  $$('.sh').forEach(e=>e.classList.toggle('on', +e.dataset.i===i)); menu(false);
  $$('.sheet').forEach(e=>e.classList.toggle('on', +e.dataset.i===i));
  $$('.lists').forEach(e=>e.classList.toggle('lcur', +e.dataset.i===i));   // not .cur: select() clears that one
  const g=$(`.lists[data-i="${i}"]`); if(g && !fromList){ g.classList.remove('lfold'); g.scrollIntoView({block:'start'}); }
  const tab=$(`.strip .sh[data-i="${i}"]`); if(tab) tab.scrollIntoView({inline:'nearest', block:'nearest'});
  const sec=$(`.sheet[data-i="${i}"]`); $('.pane').scrollTo(0,0); loadWidths(sec); layoutDrawings(sec); fitUI();
  select(cur[i] ?? -1, false); showCell(null);
}
function counter(){
  const n = ALL.length, i = cur[sheet] ?? -1, k = ALL.findIndex(([s, x]) => s===sheet && x===i);
  const c = $('.psh[data-p="ch"] .n'); if (c) c.textContent = k>=0 ? `${k+1} / ${n}` : n;   // docs view's header
}
function select(idx, scroll=true){
  $$('.sel, .cur').forEach(e=>e.classList.remove('sel','cur'));
  $$('.it.on').forEach(e=>e.classList.remove('on'));
  const sec = $(`.sheet[data-i="${sheet}"]`);
  cur[sheet] = idx; counter();
  const els = idx<0 ? [] : $$(`[data-items~="${idx}"]`, sec);
  els.forEach(e=>e.classList.add('sel'));
  outline(sec, els);
  if (idx<0) return;
  const li = $(`.lists[data-i="${sheet}"] .it[data-id="${idx}"]`);
  if (li){ li.closest('.lists').classList.remove('lfold'); li.classList.add('on'); li.scrollIntoView({block:'nearest'}); }
  if (els.length) showCell(els[0]);
  if (scroll && els.length){ const el=els[0];
    // a removed row: one scroll, down to it and back to column A (two smooth scrolls of one pane cancel each other)
    if (el.tagName==='TR'){ const pane=el.closest('.pane')||$('.pane'), r=el.getBoundingClientRect(), pr=pane.getBoundingClientRect();
      pane.scrollTo({left:0, top:pane.scrollTop + r.top - pr.top - (pane.clientHeight - r.height)/2, behavior:'smooth'}); }
    else el.scrollIntoView({block:'center', inline:'nearest', behavior:'smooth'}); }
}
// One contour around the union of the selected cells: 2px ink outside a 1px white gap.
// Drawn as an SVG mask (grown rects minus the cells), so the cells themselves are untouched.
function outline(sec, els){
  headers(sec, els);
  let svg = $('.outline', sec);
  if (!els.length){ if(svg) svg.style.display='none'; return; }
  if (!svg){ svg=document.createElementNS('http://www.w3.org/2000/svg','svg'); svg.setAttribute('class','outline'); sec.appendChild(svg); }
  svg.style.display='';
  const o = sec.getBoundingClientRect();
  const R = els.map(e=>{const r=e.getBoundingClientRect(); return [r.left-o.left, r.top-o.top, r.width, r.height];});
  const rect=(g,f)=>R.map(([x,y,w,h])=>`<rect x="${x-g}" y="${y-g}" width="${w+2*g}" height="${h+2*g}" fill="${f}"/>`).join('');
  svg.setAttribute('width', sec.scrollWidth); svg.setAttribute('height', sec.scrollHeight);
  svg.innerHTML = `<mask id="mo${sheet}">${rect(3,'#fff')}${rect(0,'#000')}</mask><mask id="mi${sheet}">${rect(1,'#fff')}${rect(0,'#000')}</mask>`
    + `<rect width="100%" height="100%" fill="#107c41" mask="url(#mo${sheet})"/><rect width="100%" height="100%" fill="#fff" mask="url(#mi${sheet})"/>`;
}
// Excel shades the column letters and row numbers of the selection
const colNo = s => [...s].reduce((n,ch)=>n*26+ch.charCodeAt(0)-64, 0);
function headers(sec, els){
  $$('th.hl', sec).forEach(t=>t.classList.remove('hl'));
  if (!sec._rows){ sec._rows={}; $$('tbody tr:not(.removed) > th', sec).forEach(t=>sec._rows[t.textContent]=t); }
  const cols=$$('thead th', sec);
  els.forEach(e=>{ const m=/^([A-Z]+)(\d+)(?::([A-Z]+)(\d+))?$/.exec(e.dataset.ref||''); if(!m) return;
    const c1=colNo(m[1]), c2=m[3]?colNo(m[3]):c1, r1=+m[2], r2=m[4]?+m[4]:r1;
    for(let c=c1;c<=c2;c++) cols[c] && cols[c].classList.add('hl');
    for(let r=r1;r<=r2;r++) sec._rows[r] && sec._rows[r].classList.add('hl'); });
}
// ---- column widths, view only, remembered per document and sheet (localStorage):
// drag a border in the A B C header; double-click it to fit that column; "Vừa nội dung" fits every column
// (at most FIT_MAX px, longer text wraps). Pictures and shapes follow: they are anchored to cells (layoutDrawings).
const FIT_MAX=480, CV=document.createElement('canvas').getContext('2d'), FONT={};
const colEls = sec => $$('colgroup col', sec);
const wKey = sec => 'docsync-cols:' + location.pathname + ':' + sec.dataset.i;
function applyWidths(sec){
  const t=$('table.grid', sec); if(!t) return;
  t.style.width = colEls(sec).reduce((s,c)=>s+parseFloat(c.style.width), 0) + 'px';
  layoutDrawings(sec); const sel=$$('.sel', sec); outline(sec, sel.length ? sel : $$('.cur', sec));
}
function cellsByCol(sec){
  if (sec._byCol) return sec._byCol; const m={};
  $$('tbody td[data-ref]', sec).forEach(td=>{ if(td.colSpan>1) return;
    const c=colNo(/^[A-Z]+/.exec(td.dataset.ref)[0]); (m[c]=m[c]||[]).push(td); });
  return sec._byCol=m;
}
function natural(td){
  if (td._nw!=null) return td._nw;
  const k=td.className; if(!(k in FONT)) FONT[k]=getComputedStyle(td).font; CV.font=FONT[k];
  return td._nw = Math.ceil(Math.max(0, ...td.innerText.split('\n').map(l=>CV.measureText(l).width))) + 10;
}
function fitCol(sec, c){
  const col=colEls(sec)[c], tds=(cellsByCol(sec)[c]||[]).filter(td=>td.textContent.trim());
  if (!col || col.dataset.w==='0' || !tds.length) return;
  const w=Math.max(...tds.map(natural)); col.style.width=Math.min(w, FIT_MAX)+'px';
  tds.forEach(td=>td.classList.toggle('wr', natural(td)>FIT_MAX));
}
function saveWidths(sec){
  const w={}; colEls(sec).forEach((c,k)=>{ if(k && c.style.width!==c.dataset.w+'px') w[k]=parseFloat(c.style.width); });
  try{ localStorage.setItem(wKey(sec), JSON.stringify({fit:sec.classList.contains('fit'), w})); }catch(e){}
}
function loadWidths(sec){
  if (!sec || sec._wl) return; sec._wl=1; let s=null;
  try{ s=JSON.parse(localStorage.getItem(wKey(sec)) || 'null'); }catch(e){}
  if (!s) return;
  if (s.fit) setFit(sec, true, false);
  Object.entries(s.w||{}).forEach(([k,v])=>{ const c=colEls(sec)[k]; if(c) c.style.width=v+'px'; });
  applyWidths(sec);
}
function setFit(sec, on, save=true){
  sec.classList.toggle('fit', on);
  if (on) colEls(sec).forEach((c,k)=>{ if(k) fitCol(sec, k); });
  else { colEls(sec).forEach(c=>c.style.width=c.dataset.w+'px'); $$('td.wr', sec).forEach(td=>td.classList.remove('wr')); }
  applyWidths(sec); fitUI(); if(save) saveWidths(sec);
}
function fitUI(){ const sec=$(`.sheet[data-i="${sheet}"]`), b=$('.fitb'); if(b && sec) b.classList.toggle('on', sec.classList.contains('fit')); }
$('.fitb').addEventListener('click', ()=>{ const sec=$(`.sheet[data-i="${sheet}"]`); setFit(sec, !sec.classList.contains('fit')); });
let drag=null;
document.addEventListener('mousedown', e=>{
  const h=e.target.closest('.rz'); if(!h) return; e.preventDefault(); e.stopPropagation();
  const sec=h.closest('.sheet'), col=colEls(sec)[+h.parentElement.dataset.c];
  drag={sec, col, h, x:e.clientX, w:parseFloat(col.style.width), z:Z/100}; h.classList.add('on'); B.add('resizing');
});
addEventListener('mousemove', e=>{ if(!drag) return;
  drag.col.style.width=Math.max(4, Math.round(drag.w+(e.clientX-drag.x)/drag.z))+'px';
  const t=$('table.grid', drag.sec); t.style.width=colEls(drag.sec).reduce((s,c)=>s+parseFloat(c.style.width),0)+'px'; });
addEventListener('mouseup', ()=>{ if(!drag) return; B.remove('resizing'); drag.h.classList.remove('on');
  applyWidths(drag.sec); saveWidths(drag.sec); drag=null; });
document.addEventListener('dblclick', e=>{ const h=e.target.closest('.rz'); if(!h) return;
  const sec=h.closest('.sheet'); fitCol(sec, +h.parentElement.dataset.c); applyWidths(sec); saveWidths(sec); });
// ---- zoom, as in Excel: slider centre = 100%, left half 25-100%, right half 100-400%
const ZMIN=25, ZMAX=400; let Z=100;
const toSlider = z => z<=100 ? (z-ZMIN)/(100-ZMIN)*50 : 50+(z-100)/(ZMAX-100)*50;
const fromSlider = v => Math.round(v<=50 ? ZMIN+v/50*(100-ZMIN) : 100+(v-50)/50*(ZMAX-100));
function setZoom(z, ax, ay){
  z = Math.max(ZMIN, Math.min(ZMAX, Math.round(z))); if (z===Z) return;
  const pane=$('.pane'), r=z/Z, pr=pane.getBoundingClientRect();
  ax = ax ?? pr.width/2; ay = ay ?? pr.height/2;   // keep this point of the sheet under the cursor
  const x=pane.scrollLeft+ax, y=pane.scrollTop+ay;
  Z=z; $$('.doc').forEach(t=>t.style.zoom=Z/100);
  pane.scrollLeft=x*r-ax; pane.scrollTop=y*r-ay;
  zoomUI(); try{localStorage.setItem('docsync-zoom',Z)}catch(e){}
  const sec=$(`.sheet[data-i="${sheet}"]`); outline(sec, $$('.sel', sec).length ? $$('.sel', sec) : $$('.cur', sec));
}
function zoomUI(){ $('.zoom input').value=toSlider(Z); $('.zv').textContent=Z+'%'; }
$('.zoom input').addEventListener('input', e=>setZoom(fromSlider(+e.target.value)));
$('.zoom').addEventListener('click', e=>{ const b=e.target.closest('.zb'); if(b) setZoom(Math.round((Z+ +b.dataset.z)/10)*10);
  if(e.target.closest('.zv')) setZoom(100); });
$('.pane').addEventListener('wheel', e=>{ if(!e.ctrlKey) return; e.preventDefault();
  const pr=$('.pane').getBoundingClientRect(); setZoom(Z*(e.deltaY<0?1.1:1/1.1), e.clientX-pr.left, e.clientY-pr.top); }, {passive:false});
document.addEventListener('keydown', e=>{ if(!(e.ctrlKey||e.metaKey)) return;
  if(e.key==='='||e.key==='+'){ e.preventDefault(); setZoom(Math.round((Z+10)/10)*10); }
  else if(e.key==='-'){ e.preventDefault(); setZoom(Math.round((Z-10)/10)*10); }
  else if(e.key==='0'){ e.preventDefault(); setZoom(100); } });
try{ const z=+localStorage.getItem('docsync-zoom'); if(z) setZoom(z); }catch(e){}
zoomUI();
addEventListener('resize', ()=>{ const sec=$(`.sheet[data-i="${sheet}"]`); layoutDrawings(sec); outline(sec, $$('.sel', sec).length ? $$('.sel', sec) : $$('.cur', sec)); });
// Excel formula bar: address in the name box, cell text after fx
function showCell(el){
  $('.nb').textContent = el ? el.dataset.ref || '' : '';
  const v = !el ? '' : el.dataset.f || el.innerText || '';
  $('.fv').textContent = v.replace(/\s*\n\s*/g, ' ⏎ ').trim();
  $('.fv').title = v;
}
// place pictures / shapes from their anchors (cell + EMU offset) on the grid as it is laid out
function layoutDrawings(sec){
  const doc=$('.doc', sec); if(!doc || !$('.drawings', doc)) return;
  const t=$('table.grid', doc), f=t.getBoundingClientRect().width / parseFloat(t.style.width) || 1, o=doc.getBoundingClientRect();
  if (!sec._rows){ sec._rows={}; $$('tbody tr:not(.removed) > th', sec).forEach(h=>sec._rows[h.textContent]=h); }
  const cols=$$('thead th', sec);
  const X=(c,dx)=>{ const h=cols[c+1]; return h ? (h.getBoundingClientRect().left-o.left)/f + dx/9525 : null; };
  const Y=(r,dy)=>{ const h=sec._rows[r+1]; return h ? (h.getBoundingClientRect().top-o.top)/f + dy/9525 : null; };
  $$('.da', doc).forEach(d=>{
    let x,y,w,h;
    if (d.dataset.abs){ [x,y,w,h]=d.dataset.abs.split(',').map(Number); }
    else { const a=d.dataset.a.split(',').map(Number); x=X(a[0],a[2]); y=Y(a[1],a[3]);
      if (a.length>4){ w=X(a[4],a[6])-x; h=Y(a[5],a[7])-y; } else [w,h]=d.dataset.wh.split(',').map(Number); }
    if (x==null || y==null || !(w>=0) || !(h>=0)){ d.style.display='none'; return; }
    Object.assign(d.style, {left:x+'px', top:y+'px', width:Math.max(w,1)+'px', height:Math.max(h,1)+'px'}); });
}
document.addEventListener('click', e=>{ if(e.target.closest('.open-orig')){ e.preventDefault(); const b=$('header .btn.primary') || $('header a.btn'); if(b) b.click(); } });
function step(d){
  const n = ALL.length; if(!n) return;
  const i = cur[sheet] ?? -1;
  let k = ALL.findIndex(([s, x]) => s===sheet && x===i);
  if (k<0){ k = ALL.findIndex(([s]) => s>=sheet); k = k<0 ? (d>0 ? -1 : 0) : (d>0 ? k-1 : k); }
  for (let t=0;t<n;t++){ k=(k+d+n)%n; const [s, x]=ALL[k]; if(visible(x, s)) return pick(s, x); }
}
// a change of any sheet: its sheet comes up first
function pick(s, x){ if(s!==sheet){ cur[s]=-1; showSheet(s, true); } select(x); }
// all-sheets menu (Excel for the web: "All Sheets")
function menu(open){ const m=$('.menu'); if(!m) return; m.hidden=!open; $('.arw.all').classList.toggle('open', open);
  if(open){ const on=$('.sh.on', m); if(on) on.scrollIntoView({block:'nearest'}); } }
$('.strip').addEventListener('wheel', e=>{ if(e.ctrlKey || !e.deltaY || Math.abs(e.deltaX)>Math.abs(e.deltaY)) return;
  e.preventDefault(); $('.strip').scrollLeft += e.deltaY; }, {passive:false});
document.addEventListener('click', e=>{
  if (e.target.closest('.arw.all')) return menu($('.menu').hidden);
  if (!e.target.closest('.menu')) menu(false);
  const sh=e.target.closest('.sh'); if(sh) return showSheet(+sh.dataset.i);
  const st=e.target.closest('.stat'); if(st){ st.classList.toggle('off'); B.toggle('hide-'+st.dataset.k, st.classList.contains('off'));
    const i=cur[sheet]; if(i>=0 && !visible(i)) select(-1); return; }
  const it=e.target.closest('.it'); if(it){ const s=+it.closest('.lists').dataset.i, x=+it.dataset.id;
    return s===sheet && x===cur[sheet] ? select(-1) : pick(s, x); }
  const gh=e.target.closest('.lgh'); if(gh) return gh.parentElement.classList.toggle('lfold');
  const arw=e.target.closest('.arw'); if(arw) return $('.strip').scrollBy({left:+arw.dataset.d*240, behavior:'smooth'});
  const cell=e.target.closest('.pane td, .pane tr.removed');
  if (cell){ const own=cell.closest('[data-items]');
    if (own) select(+own.dataset.items.split(' ')[0], false);
    else { select(-1, false); cell.classList.add('cur'); outline($(`.sheet[data-i="${sheet}"]`), [cell]); }
    return showCell(cell.closest('[data-ref]')); }
  if (e.target.closest('.pane')) { select(-1, false); showCell(null); }
});
document.addEventListener('keydown', e=>{
  if (e.key==='n'||e.key==='j') step(1);
  if (e.key==='p'||e.key==='k') step(-1);
  if (e.key==='Escape'){ if(!$('.menu').hidden) return menu(false); select(-1, false); }
  if ((e.ctrlKey||e.metaKey) && (e.key==='PageUp'||e.key==='PageDown')){ e.preventDefault();
    showSheet((sheet + (e.key==='PageDown'?1:-1) + ITEMS.length) % ITEMS.length); }
});
const tip=$('#tip');
document.addEventListener('mouseover', e=>{
  const td=e.target.closest('td[data-items]'); if(!td){ tip.style.display='none'; return; }
  const ids=td.dataset.items.split(' ').map(Number);
  tip.innerHTML = `<b>${td.dataset.ref||''}</b>` + ids.map(i=>{const it=ITEMS[sheet][i];
    let s='\n'+esc(it.title); if(it.old) s+=`\n<span class="o">${rich(it.old)}</span>`; if(it.new) s+=`\n<span class="n">${rich(it.new)}</span>`; return s;}).join('');
  tip.style.display='block';
});
document.addEventListener('mousemove', e=>{ tip.style.left=Math.min(e.clientX+14, innerWidth-460)+'px'; tip.style.top=Math.min(e.clientY+16, innerHeight-140)+'px'; });
const RP='(?:bold|italic|strike|underline|color:#[0-9A-Fa-f]{6})';
const RICH=new RegExp(`\\[(${RP}(?: ${RP})*)\\]([\\s\\S]*?)\\[/\\]`, 'g');
function rich(s){ return esc(String(s).replace(/\s*\{value:[^{}]*\}/g, '')).replace(RICH, (_, p, t)=>{ const d=[], c=[];
  p.split(' ').forEach(x=>{ if(x.startsWith('color:')) c.push('color:'+x.slice(6)); else if(x==='bold') c.push('font-weight:700');
    else if(x==='italic') c.push('font-style:italic'); else d.push(x==='strike'?'line-through':'underline'); });
  if(d.length) c.push('text-decoration:'+d.join(' ')); return `<span class="rt" style="${c.join(';')}">${t}</span>`; })
  .replace(/\[picture in cell: assets\/[^\]\s]+\]/g, '<i class="pic-t">Ảnh trong ô</i>'); }
function esc(s){ return String(s).replace(/[&<>]/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])); }
const dark = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
function setTheme(t){ if(t) document.documentElement.dataset.theme=t; else document.documentElement.removeAttribute('data-theme');
  const b=$('.theme'); b.classList.toggle('is-dark', dark()); b.title = dark() ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'; }
let saved=null; try{saved=localStorage.getItem('docsync-theme')}catch(e){} setTheme(saved==='light'||saved==='dark' ? saved : null);
$('.theme').addEventListener('click',()=>{ const t = dark() ? 'light' : 'dark'; setTheme(t); try{localStorage.setItem('docsync-theme',t)}catch(e){} });
const H=new URLSearchParams(location.hash.slice(1));
const first = ITEMS.findIndex(x=>x.length);
showSheet(H.has('s') ? +H.get('s') : Math.max(first, 0)); if(H.has('i')) select(+H.get('i'));
if(H.has('r')){ const th=$$(`.sheet.on tbody th`).find(t=>t.textContent===H.get('r')); if(th) th.scrollIntoView({block:'center'}); }
if(H.has('z')) setZoom(+H.get('z'));
"""


# In every page's <head> (DESIGN.md §4): no flash between two pages of docs view. The theme is set before the
# first paint; the page is not drawn until the panel is built (#dsready, the last thing docs view adds; a page
# without it is drawn once read whole); Chrome fades from one page to the next.
HEAD_SMOOTH = ("<script>try{const t=localStorage.getItem('docsync-theme');"
               "if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}</script>"
               '<link rel="expect" href="#dsready" blocking="render">'
               "<style>@view-transition{navigation:auto}</style>")


# ‹ › on the line of the three counts (DESIGN.md §4): the previous / next change, across sheets
STEPPER = ('<span class="stepper"><button class="btn icon-btn" onclick="step(-1)" title="Thay đổi trước (p)">‹</button>'
           '<button class="btn icon-btn" onclick="step(1)" title="Thay đổi sau (n)">›</button></span>')


def version_label(meta: dict) -> str:
    """'v5.0', or 'v2.0 → v5.0' for a report between two versions (DESIGN.md §4: always from which version to which)."""
    v = f"v{meta['version']}"
    return f"v{meta['base_version']} → {v}" if meta.get("base_version") else v


def _kept_picture(pictures, sheet: str, frm, to) -> str | None:
    """The chart picture committed at sync time (pdfcrop.asset_name), as a data URI; None if there is none."""
    if to is None:
        return None
    return png_uri(pictures(asset_name(sheet, frm, to)))


def _ref_values(xlsx: Path, ref: str) -> list[str]:
    """"'Sheet 1'!$B$2:$B$9" -> the values of those cells as text, row by row (computed values, as Excel shows)."""
    from openpyxl.utils.cell import range_boundaries
    sheet, _, rng = ref.rpartition("!")
    sheet = sheet.strip("'").replace("''", "'")
    try:
        ws = load_xlsx(xlsx, data_only=True)[sheet]
        c1, r1, c2, r2 = range_boundaries(rng.replace("$", ""))
    except (KeyError, ValueError, TypeError):
        return []
    return ["" if c.value is None else str(c.value)
            for row in ws.iter_rows(min_row=r1, max_row=r2, min_col=c1, max_col=c2) for c in row]


def _anchor_px(ws, frm: tuple[int, ...], to: tuple[int, ...]) -> tuple[float, float]:
    """Size in px of a two-cell anchor (0-based col, row, EMU offsets), from the widths and heights the grid uses."""
    default_w = ws.sheet_format.defaultColWidth or 8.43
    default_h = ws.sheet_format.defaultRowHeight or 15

    def col(c):                                       # 0-based
        d = ws.column_dimensions.get(get_column_letter(c + 1))
        return 0 if d is not None and d.hidden else round(((d.width if d is not None and d.width else default_w)) * 7 + 5)

    def row(r):
        d = ws.row_dimensions.get(r + 1)
        return 0 if d is not None and d.hidden else (d.ht if d is not None and d.ht else default_h) * 4 / 3

    w = sum(col(c) for c in range(frm[0], to[0])) - frm[2] / 9525 + to[2] / 9525
    h = sum(row(r) for r in range(frm[1], to[1])) - frm[3] / 9525 + to[3] / 9525
    return w, h


def build_report(old_xlsx: Path | None, new_xlsx: Path, title: str, meta: dict | None = None,
                 precomputed: tuple | None = None, render_pdf: Path | None = None, pictures=None) -> str:
    """render_pdf: the version as SharePoint renders it; charts / SmartArt are shown cut from it.
    pictures(path) -> bytes | None: a file of the version's folder (assets/pdf-*.png), for a version whose
    render.pdf is not committed: its charts are shown from the pictures cut at sync time."""
    meta = meta or {}
    cutter = Cutter(render_pdf)
    if precomputed is not None:
        sa, sb = precomputed
    elif old_xlsx is not None:
        _, sa, sb = compare(old_xlsx, new_xlsx)
    else:
        from .sheetcache import sheets_of
        sb = {s.name: s for s in sheets_of(new_xlsx)}
        sa = None
    wb = load_xlsx(new_xlsx, rich_text=True)
    zx = zipfile.ZipFile(new_xlsx)
    styles = StyleReader(zx)
    parts = _sheet_parts(zx)
    links = {}
    for n, el in enumerate(getattr(wb, "_external_links", []), start=1):
        target = getattr(getattr(el, "file_link", None), "Target", "") or ""
        links[n] = target.replace("\\", "/").rsplit("/", 1)[-1] or str(n)

    rich = _rich_images(zx)
    pics = {}   # sheet -> {cell: (data uri, alt)} for "Place in Cell" pictures
    for name, part in parts.items():
        for ref, (media, alt) in cell_images(zx, part, rich).items():
            ext = media.rsplit(".", 1)[-1].lower()
            mime = {"jpg": "jpeg", "svg": "svg+xml"}.get(ext, ext)
            pics.setdefault(name, {})[ref] = (
                f"data:image/{mime};base64," + __import__("base64").b64encode(zx.read(media)).decode(), alt)
    sheets = []
    for ws in wb.worksheets:
        if sa is None:
            data = ([], {}, set(), {})
        else:
            data = build_items(sa.get(ws.title), sb[ws.title])
        sheets.append((ws, *data))
    removed_sheets = [n for n in (sa or {}) if n not in sb]
    order = sheets  # Excel order

    css_classes: dict[str, str] = {}
    nav, panes, lists, all_items = [], [], [], []
    totals = {"value": 0, "format": 0, "rows": 0}
    for i, (ws, items, marks, added, removed) in enumerate(order):
        for it in items:
            totals[it["kind"]] += 1
        kinds = {it["kind"] for it in items}
        cls = ("k-value" if "value" in kinds else "k-format") if items else ""
        hidden = ws.sheet_state != "visible"
        tip = esc(ws.title) + (" (sheet ẩn)" if hidden else "") + (f" · {len(items)} thay đổi" if items else "")
        tab = styles.rgb(ws.sheet_properties.tabColor)   # DESIGN.md §4: the document's own tab colour
        tc = ""
        if tab:
            r, g, b = (int(tab[k:k + 2], 16) for k in (0, 2, 4))
            ink = "#000000" if (0.299 * r + 0.587 * g + 0.114 * b) >= 128 else "#FFFFFF"
            tc = f' style="--tab:#{tab};--tab-ink:{ink}"'
        nav.append(f'<div class="sh {cls}{" hid" if hidden else ""}{" tc" if tab else ""}" data-i="{i}" title="{tip}"{tc}>'
                   + ('<i class="dot"></i>' if items else "")
                   + f'<span class="nm">{esc(ws.title)}</span>'
                   + (f'<span class="c">{len(items)}</span>' if items else "") + "</div>")
        cut = (lambda f, t, ext, ws=ws: cutter.data_uri(ws, f, t, ext)) if cutter.doc else \
            (lambda f, t, ext, ws=ws: _kept_picture(pictures, ws.title, f, t)) if pictures else None
        drawings, gaps, reach = sheet_drawings(zx, parts[ws.title], cut, lambda f, t, ws=ws: _anchor_px(ws, f, t),
                                               lambda ref: _ref_values(new_xlsx, ref)) \
            if ws.title in parts else ("", {}, (0, 0))
        cf = sum(len(r.rules) for r in ws.conditional_formatting)
        if cf:
            gaps["định dạng có điều kiện"] = cf
        notes = sum(1 for c in ws._cells.values() if c.comment is not None)
        if notes:
            gaps["comment / note"] = notes
        panes.append(f'<section class="sheet" data-i="{i}">'
                     + render_sheet(ws, lambda t=ws.title: load_xlsx(new_xlsx, data_only=True)[t], styles, items, marks, added, removed, css_classes,
                                    drawings, reach, links, pics.get(ws.title))
                     + "</section>")
        if items or gaps:           # every sheet's changes in one list, a group per sheet (DESIGN.md §4)
            lists.append(f'<div class="lists" data-i="{i}"><div class="lgh" title="Bấm: thu gọn / mở">'
                         f'<i class="lgv"></i><span class="nm">{esc(ws.title)}</span>'
                         f'<span class="c">{len(items)}</span></div>' + _gaps_html(gaps)
                         + "".join(_item_html(it) for it in items) + "</div>")
        all_items.append([{**{k: it.get(k, "") for k in ("kind", "old", "new")}, "title": _cap(it["title"])}
                          for it in items])
    if sa is None:
        stats = f'<div class="empty">Version đầu tiên — chưa có bản trước để so sánh.</div><div class="stats">{STEPPER}</div>'
    else:
        stats = ('<div class="stats">'
                 f'<button class="stat value" data-k="value" title="Nội dung: bật / tắt"><b>{totals["value"]}</b><span><i></i><em>Nội dung</em></span></button>'
                 f'<button class="stat format" data-k="format" title="Định dạng: bật / tắt"><b>{totals["format"]}</b><span><i></i><em>Định dạng</em></span></button>'
                 f'<button class="stat rows" data-k="rows" title="Dòng xóa: bật / tắt"><b>{totals["rows"]}</b><span><i></i><em>Dòng xóa</em></span></button>'
                 f'{STEPPER}</div>')
        if removed_sheets:
            stats += f'<div class="sub" style="padding:8px 16px">Sheet bị xóa: {esc(", ".join(removed_sheets))}</div>'
    doc = title.split(" — ")[0]
    folder, _, name = doc.rpartition("/")
    author = meta.get("author", "")
    initials = "".join(w[0] for w in author.split()[:2]).upper() or "?"
    when = esc(meta.get("when", ""))
    version = f'<span class="ver vno">{esc(version_label(meta))}</span>' if meta.get("version") else ""
    ver = f' v{esc(str(meta["version"]))}' if meta.get("version") else ""
    original = (f'<a class="btn primary" href="{esc(meta["file"])}" download title="File Excel gốc của đúng version này">'
                f'{ICONS["download"]}File gốc{ver}</a>' if meta.get("file") else "")
    original += (f'<a class="btn" href="{esc(meta["url"])}" target="_blank" rel="noopener" '
                 f'title="Mở trên SharePoint (luôn là bản mới nhất)">SharePoint{ICONS["external"]}</a>' if meta.get("url") else "")
    sheet_css = "".join(f".grid td.{n}{{{c}}}" for c, n in css_classes.items())
    items_json = json.dumps(all_items, ensure_ascii=False).replace("</", "<\\/")
    return f"""<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)} · docsync</title><link rel="icon" type="image/svg+xml" href="{FAVICON}">
<style>{CSS}{sheet_css}</style>{HEAD_SMOOTH}</head><body>
<header><span class="brand">{ICON}<span>docsync</span></span>
<div class="crumb">{f'<span class="dir">{esc(folder)} /</span>' if folder else ''}<span class="doc">{esc(name or doc)}</span>{version}</div>
<div class="who"><span class="av">{esc(initials)}</span><span><b>{esc(author)}</b> <span class="when">· {when}</span></span></div>
{original}{THEME_BTN}</header>
<div class="layout"><div class="main">
<div class="fbar"><span class="nb"></span><span class="fx">fx</span><span class="fv"></span></div>
<div class="pane">{"".join(panes)}</div>
<div class="tabs"><div class="menu" hidden><div class="hd">Tất cả sheet ({len(nav)})</div>{"".join(nav)}</div>
<button class="arw all" title="Tất cả sheet">☰</button><button class="arw" data-d="-1" title="Cuộn tab">‹</button><button class="arw" data-d="1" title="Cuộn tab">›</button>
<div class="strip">{"".join(nav)}</div>
<button class="fitb" title="Giãn mọi cột của sheet theo nội dung (tối đa 480px, dài hơn thì xuống dòng). Kéo mép cột ở hàng A B C để chỉnh tay, nhấp đúp mép cột để vừa riêng cột đó. Chỉ đổi cách xem, không đổi file."><span class="a">↔<span class="t"> Vừa nội dung</span></span><span class="b">↺<span class="t"> Độ rộng gốc</span></span></button>
<div class="zoom"><button class="zb" data-z="-10" title="Thu nhỏ (Ctrl -)">−</button>
<input type="range" min="0" max="100" step="1" value="50" aria-label="Zoom">
<button class="zb" data-z="10" title="Phóng to (Ctrl +)">+</button><button class="zv" title="Về 100% (Ctrl 0)">100%</button></div>
<div class="brand-foot">{LOGO}<span>docsync · by Vuong Pham</span></div></div></div>
<aside>{stats}
<div class="list">{_sync_notes_html(meta.get("warnings"))}{"".join(lists) or '<div class="empty">Không có thay đổi.</div>'}</div>
<div class="hint"><span><kbd>n</kbd> <kbd>p</kbd> sau / trước</span><span><kbd>Esc</kbd> bỏ chọn</span><span>Rê chuột vào ô: cũ → mới</span></div>
</aside></div><div id="tip"></div>
<script type="application/json" id="items">{items_json}</script>
<script>{JS}</script></body></html>"""
