#!/usr/bin/env python3
"""Read one .xlsx into OUT/raw/<code>.json, keeping the position of everything.

Usage: $PY read_xlsx.py <file.xlsx> --out OUT

Units (text with position):
  cell     {"sheet", "cell": "B3"} text = cell value (cached result for formulas); "merged": "B3:D3" when the cell
           is the top-left of a merged range
  comment  {"sheet", "cell"}       cell comment / note
  shape    {"sheet", "anchor": {"from": "C10", "to": "F14"}, "name"} text of a shape or textbox, one unit per
           shape that has text; "runs" = number of non-empty <a:t> text runs inside it.
           Shapes without text and connectors are only counted (stats shapes_total, connectors).
Images: every picture in xl/drawings/*.xml, exported to OUT/images/<code>/, with sheet and anchor row/col.
Stats: merged ranges, hidden sheets/rows/columns, counts per sheet.
openpyxl reads cells/merges/comments/hidden state; drawings are parsed from the zip XML directly so shapes,
textboxes and grouped pictures keep their anchors.
"""
import argparse, os, posixpath, sys, zipfile
import xml.etree.ElementTree as ET
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, new_raw, resolve, save_image, save_raw
import openpyxl
from openpyxl.utils import get_column_letter

NS = {
    'm': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
    'xdr': 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
}
R_ID = '{%s}id' % NS['r']
R_EMBED = '{%s}embed' % NS['r']


def rels(z, part):
    """{rId: absolute target part} for a part's .rels file."""
    d, b = posixpath.split(part)
    rp = posixpath.join(d, '_rels', b + '.rels')
    if rp not in z.namelist():
        return {}
    out = {}
    for r in ET.fromstring(z.read(rp)).findall('rel:Relationship', NS):
        if r.get('TargetMode') == 'External':
            continue
        t = r.get('Target')
        out[r.get('Id')] = t.lstrip('/') if t.startswith('/') else posixpath.normpath(posixpath.join(d, t))
    return out


def sheet_parts(z):
    """[(sheet name, worksheet part)] in workbook order."""
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rr = rels(z, 'xl/workbook.xml')
    return [(s.get('name'), rr.get(s.get(R_ID))) for s in wb.find('m:sheets', NS)]


def cellref(marker):
    if marker is None:
        return None
    c = int(marker.find('xdr:col', NS).text)
    r = int(marker.find('xdr:row', NS).text)
    return {'cell': f'{get_column_letter(c + 1)}{r + 1}', 'row': r + 1, 'col': c + 1}


def anchor_pos(anc):
    fr, to = cellref(anc.find('xdr:from', NS)), cellref(anc.find('xdr:to', NS))
    pos = {'anchor_type': anc.tag.split('}')[1]}
    if fr:
        pos.update(row=fr['row'], col=fr['col'], **{'from': fr['cell']})
    if to:
        pos['to'] = to['cell']
    if not fr:  # absoluteAnchor: EMU offsets only
        off = anc.find('xdr:pos', NS)
        if off is not None:
            pos['emu'] = [int(off.get('x')), int(off.get('y'))]
    return pos


def read_drawings(z, raw, out, sheet, ws_part, img_seq):
    rr = rels(z, ws_part)
    ws = ET.fromstring(z.read(ws_part))
    shapes = runs = total = conn = 0
    for dr in ws.findall('m:drawing', NS):
        dpart = rr.get(dr.get(R_ID))
        if not dpart or dpart not in z.namelist():
            continue
        drels = rels(z, dpart)
        root = ET.fromstring(z.read(dpart))
        for anc in list(root):
            pos = dict(anchor_pos(anc), drawing=posixpath.basename(dpart))
            conn += len(list(anc.iter('{%s}cxnSp' % NS['xdr'])))
            for sp in anc.iter('{%s}sp' % NS['xdr']):
                total += 1
                ts = [t.text or '' for t in sp.iter('{%s}t' % NS['a'])]
                paras = []
                for p in sp.iter('{%s}p' % NS['a']):
                    s = ''.join(t.text or '' for t in p.iter('{%s}t' % NS['a']))
                    if s.strip():
                        paras.append(s)
                if not any(x.strip() for x in ts):
                    continue
                nv = sp.find('xdr:nvSpPr/xdr:cNvPr', NS)
                shapes += 1
                runs += len([x for x in ts if x.strip()])
                raw['units'].append({'part': sheet, 'type': 'shape', 'pos': pos,
                                     'name': nv.get('name') if nv is not None else None,
                                     'runs': len([x for x in ts if x.strip()]), 'text': '\n'.join(paras)})
            for pic in anc.iter('{%s}pic' % NS['xdr']):
                blip = pic.find('.//a:blip', NS)
                target = drels.get(blip.get(R_EMBED)) if blip is not None else None
                if not target or target not in z.namelist():
                    raw['notes'].append(f'{sheet}: picture without embedded media at {pos.get("from")}')
                    continue
                img_seq[0] += 1
                ext = posixpath.splitext(target)[1].lower()
                name = f'x{img_seq[0]:03d}{ext}'
                data = z.read(target)
                raw['images'].append({'part': sheet, 'pos': pos, 'file': save_image(out, raw['code'], name, data),
                                      'ext': ext, 'bytes': len(data), 'media': target})
    return shapes, runs, total, conn


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('xlsx')
    add_common_args(ap)
    a = resolve(ap.parse_args())
    raw = new_raw('xlsx', a.xlsx)
    wb = openpyxl.load_workbook(a.xlsx, data_only=True)
    st = {'sheets': len(wb.sheetnames), 'merged': 0, 'hidden_sheets': [], 'hidden_rows': {}, 'hidden_cols': {},
          'shapes': 0, 'shape_runs': 0, 'shapes_total': 0, 'connectors': 0, 'images': 0, 'comments': 0, 'cells': 0, 'per_sheet': {}}
    img_seq = [0]
    with zipfile.ZipFile(a.xlsx) as z:
        parts = dict(sheet_parts(z))
        for ws in wb.worksheets:
            name = ws.title
            if ws.sheet_state != 'visible':
                st['hidden_sheets'].append({'sheet': name, 'state': ws.sheet_state})
            hr = [r for r, d in ws.row_dimensions.items() if d.hidden]
            hc = [c for c, d in ws.column_dimensions.items() if d.hidden]
            if hr:
                st['hidden_rows'][name] = sorted(hr)
            if hc:
                st['hidden_cols'][name] = sorted(hc)
            merged = {str(m).split(':')[0]: str(m) for m in ws.merged_cells.ranges}
            st['merged'] += len(merged)
            n_cells = n_com = 0
            for row in ws.iter_rows():
                for c in row:
                    if c.comment is not None and (c.comment.text or '').strip():
                        n_com += 1
                        raw['units'].append({'part': name, 'type': 'comment', 'pos': {'cell': c.coordinate},
                                             'text': c.comment.text.strip()})
                    v = c.value
                    if v is None or (isinstance(v, str) and not v.strip()):
                        continue
                    n_cells += 1
                    u = {'part': name, 'type': 'cell', 'pos': {'cell': c.coordinate, 'row': c.row, 'col': c.column},
                         'text': str(v)}
                    if c.coordinate in merged:
                        u['pos']['merged'] = merged[c.coordinate]
                    if c.row in hr or c.column_letter in hc:
                        u['pos']['hidden'] = True
                    raw['units'].append(u)
            n_img0 = len(raw['images'])
            s, r, t, cx = read_drawings(z, raw, a.out, name, parts[name], img_seq) if parts.get(name) else (0, 0, 0, 0)
            st['shapes_total'] += t
            st['connectors'] += cx
            st['shapes'] += s
            st['shape_runs'] += r
            st['cells'] += n_cells
            st['comments'] += n_com
            st['per_sheet'][name] = {'cells': n_cells, 'merged': len(merged), 'comments': n_com, 'shapes': s,
                                     'images': len(raw['images']) - n_img0}
        # chartsheets / sheets openpyxl skips still get their drawings read
        for name, part in parts.items():
            if name not in wb.sheetnames and part:
                s, r, t, cx = read_drawings(z, raw, a.out, name, part, img_seq)
                st['shapes_total'] += t
                st['connectors'] += cx
                st['shapes'] += s
                st['shape_runs'] += r
                raw['notes'].append(f'{name}: not a worksheet (chartsheet?), only drawings read')
    st['images'] = len(raw['images'])
    st['sheets_with_images'] = len({i['part'] for i in raw['images']})
    raw['stats'] = st
    p = save_raw(a.out, raw)
    print(f"xlsx {raw['code']}: {st['sheets']} sheets, {st['cells']} cells, {st['merged']} merged, "
          f"{st['comments']} comments, {st['shapes_total']} shapes ({st['shapes']} with text, {st['shape_runs']} runs), "
          f"{st['connectors']} connectors, "
          f"{st['images']} images on {st['sheets_with_images']} sheets, hidden sheets {len(st['hidden_sheets'])} "
          f"-> {p}")


if __name__ == '__main__':
    main()
