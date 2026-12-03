# GENERATED from shared/docread/xlsx_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/xlsx_read.py, then run that script.
"""Read the text of a .xlsx (zip XML, no Excel library), with where each string sits.

  xlsx_strings(path)          every string: shared strings (incl. phonetic <rPh> text), drawing paragraphs, inline
                              strings, cell comments, sheet names
  xlsx_locations(path)        {text: [{file, sheet, cell | anchor, kind}]} + "__images__": [{media, file, sheet, anchor}]
  xlsx_formula_literals(path) string literals inside formulas and list validations
  xlsx_media(path)            the picture parts (xl/media/)
  workbook_units(path)        every non-empty cell value (cached result for formulas), comment and shape text with its
                              place, the pictures with sheet + anchor, merged ranges, hidden sheets / rows / columns.
                              Needs openpyxl (cells, merges, comments, hidden state); drawings come from the zip XML so
                              shapes, text boxes and grouped pictures keep their anchors.
"""
import html, os, re, zipfile
from xml.etree import ElementTree as ET

A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
S = '{http://schemas.openxmlformats.org/spreadsheetml/2006/main}'


def xlsx_strings(path):
    z = zipfile.ZipFile(path)
    for n in z.namelist():
        if n.endswith('sharedStrings.xml'):
            for si in ET.fromstring(z.read(n)).findall(S + 'si'):
                yield ''.join(t.text or '' for t in si.iter(S + 't'))
        elif n.startswith('xl/drawings/') and n.endswith('.xml'):
            for p in ET.fromstring(z.read(n)).iter(A + 'p'):
                yield ''.join(t.text or '' for t in p.iter(A + 't'))
        elif n.startswith('xl/worksheets/') and n.endswith('.xml'):       # inline strings (openpyxl-written files)
            for c in ET.fromstring(z.read(n)).iter(S + 'c'):
                if c.get('t') == 'inlineStr':
                    yield ''.join(t.text or '' for t in c.iter(S + 't'))
        elif n.startswith('xl/comments') and n.endswith('.xml'):          # cell comments (notes)
            for c in ET.fromstring(z.read(n)).iter(S + 'comment'):
                yield ''.join(t.text or '' for t in c.iter(S + 't'))
        elif n == 'xl/workbook.xml':
            yield from re.findall(r'<sheet [^>]*name="([^"]+)"', z.read(n).decode('utf-8'))


def xlsx_formula_literals(path):
    """String literals used inside formulas ("YES", "Frontend"…) and list validations: translating the cell text
    that a formula compares against breaks the formula, so these are kept as written."""
    z, lits = zipfile.ZipFile(path), set()
    for n in z.namelist():
        if n.startswith('xl/worksheets/') and n.endswith('.xml'):
            s = z.read(n).decode('utf-8')
            for f in re.findall(r'<f(?:\s[^>]*[^/])?>(.*?)</f>', s, re.S):
                # XML entities (&#12304; &quot; &amp;) must be decoded first, or the literal never matches the cell text
                lits.update(x.replace('""', '"') for x in re.findall(r'"((?:[^"]|"")*)"', html.unescape(f)) if x)
            for f in re.findall(r'<(?:x14:)?formula1>(?:<xm:f>)?(.*?)<', s):
                f = html.unescape(f)
                if f.startswith('"') and f.endswith('"'):
                    lits.update(x.strip() for x in f[1:-1].split(',') if x.strip())
    return sorted(x for x in lits if re.search(r'[^\W\d_]', x))   # text only — numbers/symbols never need protecting


def xlsx_locations(path):
    """Where each string sits: {text: [{"file", "sheet", "cell"|"anchor", "kind"}]} plus "__images__": [{media, sheet, anchor}].
    kind = cell | shape | comment | sheetname. Anchors are the top-left cell of the drawing object."""
    z = zipfile.ZipFile(path)
    names = set(z.namelist())
    R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
    XDR = '{http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing}'
    PR = '{http://schemas.openxmlformats.org/package/2006/relationships}'
    base = os.path.basename(path)

    def rels(part):
        rp = os.path.dirname(part) + '/_rels/' + os.path.basename(part) + '.rels'
        if rp not in names:
            return {}
        out = {}
        for r in ET.fromstring(z.read(rp)).iter(PR + 'Relationship'):
            t = r.get('Target')
            out[r.get('Id')] = t.lstrip('/') if t.startswith('/') else os.path.normpath(os.path.join(os.path.dirname(part), t)).replace(os.sep, '/')
        return out

    def col(n):
        s = ''
        n += 1
        while n:
            n, r = divmod(n - 1, 26)
            s = chr(65 + r) + s
        return s

    sst = []
    if 'xl/sharedStrings.xml' in names:
        sst = [''.join(t.text or '' for t in si.iter(S + 't')) for si in ET.fromstring(z.read('xl/sharedStrings.xml')).findall(S + 'si')]
    loc = {}
    add = lambda text, **kw: text.strip() and loc.setdefault(text, []).append(dict(file=base, **kw))
    wb_rels = rels('xl/workbook.xml')
    images = []
    for sh in ET.fromstring(z.read('xl/workbook.xml')).iter(S + 'sheet'):
        sheet, part = sh.get('name'), wb_rels.get(sh.get(R + 'id'))
        add(sheet, sheet=sheet, kind='sheetname')
        if part not in names:
            continue
        for c in ET.fromstring(z.read(part)).iter(S + 'c'):
            v = c.find(S + 'v')
            if c.get('t') == 's' and v is not None:
                add(sst[int(v.text)], sheet=sheet, cell=c.get('r'), kind='cell')
            elif c.get('t') == 'inlineStr':
                add(''.join(t.text or '' for t in c.iter(S + 't')), sheet=sheet, cell=c.get('r'), kind='cell')
        for target in rels(part).values():
            if target.startswith('xl/comments') and target in names:
                for cm in ET.fromstring(z.read(target)).iter(S + 'comment'):
                    add(''.join(t.text or '' for t in cm.iter(S + 't')), sheet=sheet, cell=cm.get('ref'), kind='comment')
            elif target.startswith('xl/drawings/') and target.endswith('.xml') and target in names:
                drels = rels(target)
                for anc in ET.fromstring(z.read(target)):
                    fr = anc.find(XDR + 'from')
                    where = col(int(fr.findtext(XDR + 'col'))) + str(int(fr.findtext(XDR + 'row')) + 1) if fr is not None else '?'
                    for p in anc.iter(A + 'p'):
                        add(''.join(t.text or '' for t in p.iter(A + 't')), sheet=sheet, anchor=where, kind='shape')
                    for b in anc.iter(A + 'blip'):
                        m = drels.get(b.get(R + 'embed'))
                        if m:
                            images.append({'media': m, 'file': base, 'sheet': sheet, 'anchor': where})
    loc['__images__'] = images
    return loc


def xlsx_media(path):
    return [n for n in zipfile.ZipFile(path).namelist() if n.startswith('xl/media/')]


# ---------- units with their place (vuong-intake) ----------
_NS = {
    'm': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
    'xdr': 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
}
_R_ID = '{%s}id' % _NS['r']
_R_EMBED = '{%s}embed' % _NS['r']


def _rels(z, part):
    """{rId: absolute target part} of a part's .rels file (external targets left out)."""
    import posixpath
    d, b = posixpath.split(part)
    rp = posixpath.join(d, '_rels', b + '.rels')
    if rp not in z.namelist():
        return {}
    out = {}
    for r in ET.fromstring(z.read(rp)).findall('rel:Relationship', _NS):
        if r.get('TargetMode') == 'External':
            continue
        t = r.get('Target')
        out[r.get('Id')] = t.lstrip('/') if t.startswith('/') else posixpath.normpath(posixpath.join(d, t))
    return out


def _sheet_parts(z):
    """[(sheet name, worksheet part)] in workbook order."""
    wb = ET.fromstring(z.read('xl/workbook.xml'))
    rr = _rels(z, 'xl/workbook.xml')
    return [(s.get('name'), rr.get(s.get(_R_ID))) for s in wb.find('m:sheets', _NS)]


def _col_letter(n):
    s = ''
    while n:
        n, r = divmod(n - 1, 26)
        s = chr(65 + r) + s
    return s


def _cellref(marker):
    if marker is None:
        return None
    c = int(marker.find('xdr:col', _NS).text)
    r = int(marker.find('xdr:row', _NS).text)
    return {'cell': f'{_col_letter(c + 1)}{r + 1}', 'row': r + 1, 'col': c + 1}


def _anchor_pos(anc):
    fr, to = _cellref(anc.find('xdr:from', _NS)), _cellref(anc.find('xdr:to', _NS))
    pos = {'anchor_type': anc.tag.split('}')[1]}
    if fr:
        pos.update(row=fr['row'], col=fr['col'], **{'from': fr['cell']})
    if to:
        pos['to'] = to['cell']
    if not fr:  # absoluteAnchor: EMU offsets only
        off = anc.find('xdr:pos', _NS)
        if off is not None:
            pos['emu'] = [int(off.get('x')), int(off.get('y'))]
    return pos


def _drawings(z, sheet, ws_part, units, images, notes):
    """Shapes with text (units) and pictures (images: {part, pos, media}) of one sheet. Returns (shapes with text, text
    runs in them, shapes, connectors)."""
    import posixpath
    rr = _rels(z, ws_part)
    ws = ET.fromstring(z.read(ws_part))
    shapes = runs = total = conn = 0
    for dr in ws.findall('m:drawing', _NS):
        dpart = rr.get(dr.get(_R_ID))
        if not dpart or dpart not in z.namelist():
            continue
        drels = _rels(z, dpart)
        root = ET.fromstring(z.read(dpart))
        for anc in list(root):
            pos = dict(_anchor_pos(anc), drawing=posixpath.basename(dpart))
            conn += len(list(anc.iter('{%s}cxnSp' % _NS['xdr'])))
            for sp in anc.iter('{%s}sp' % _NS['xdr']):
                total += 1
                ts = [t.text or '' for t in sp.iter('{%s}t' % _NS['a'])]
                paras = []
                for p in sp.iter('{%s}p' % _NS['a']):
                    s = ''.join(t.text or '' for t in p.iter('{%s}t' % _NS['a']))
                    if s.strip():
                        paras.append(s)
                if not any(x.strip() for x in ts):
                    continue
                nv = sp.find('xdr:nvSpPr/xdr:cNvPr', _NS)
                shapes += 1
                runs += len([x for x in ts if x.strip()])
                units.append({'part': sheet, 'type': 'shape', 'pos': pos,
                              'name': nv.get('name') if nv is not None else None,
                              'runs': len([x for x in ts if x.strip()]), 'text': '\n'.join(paras)})
            for pic in anc.iter('{%s}pic' % _NS['xdr']):
                blip = pic.find('.//a:blip', _NS)
                target = drels.get(blip.get(_R_EMBED)) if blip is not None else None
                if not target or target not in z.namelist():
                    notes.append(f'{sheet}: picture without embedded media at {pos.get("from")}')
                    continue
                images.append({'part': sheet, 'pos': pos, 'media': target})
    return shapes, runs, total, conn


def workbook_units(path):
    """{units, images, stats, notes} of a .xlsx.
    units  cell     {part: sheet, pos: {cell, row, col, merged?: "B3:D3" on the top-left cell of a merged range,
                     hidden?: true in a hidden row / column}, text}
           comment  {part, pos: {cell}, text}
           shape    {part, pos: {anchor_type, from, to, row, col, drawing}, name, runs, text}: one per shape with text
    images {part, pos (as a shape), media: the zip part of the picture}
    stats  sheets, cells, merged, comments, shapes (with text), shape_runs, shapes_total, connectors, images,
           hidden_sheets [{sheet, state}], hidden_rows {sheet: [rows]}, hidden_cols {sheet: [letters]}, per_sheet,
           sheets_with_images"""
    import openpyxl, warnings
    units, images, notes = [], [], []
    with warnings.catch_warnings():             # "wmf image format is not supported": pictures come from the XML here
        warnings.simplefilter('ignore', UserWarning)
        wb = openpyxl.load_workbook(path, data_only=True)
    st = {'sheets': len(wb.sheetnames), 'merged': 0, 'hidden_sheets': [], 'hidden_rows': {}, 'hidden_cols': {},
          'shapes': 0, 'shape_runs': 0, 'shapes_total': 0, 'connectors': 0, 'images': 0, 'comments': 0, 'cells': 0,
          'per_sheet': {}}
    with zipfile.ZipFile(path) as z:
        parts = dict(_sheet_parts(z))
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
                        units.append({'part': name, 'type': 'comment', 'pos': {'cell': c.coordinate},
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
                    units.append(u)
            n_img0 = len(images)
            s, r, t, cx = _drawings(z, name, parts[name], units, images, notes) if parts.get(name) else (0, 0, 0, 0)
            st['shapes_total'] += t
            st['connectors'] += cx
            st['shapes'] += s
            st['shape_runs'] += r
            st['cells'] += n_cells
            st['comments'] += n_com
            st['per_sheet'][name] = {'cells': n_cells, 'merged': len(merged), 'comments': n_com, 'shapes': s,
                                     'images': len(images) - n_img0}
        # chartsheets / sheets openpyxl skips still get their drawings read
        for name, part in parts.items():
            if name not in wb.sheetnames and part:
                s, r, t, cx = _drawings(z, name, part, units, images, notes)
                st['shapes_total'] += t
                st['connectors'] += cx
                st['shapes'] += s
                st['shape_runs'] += r
                notes.append(f'{name}: not a worksheet (chartsheet?), only drawings read')
    st['images'] = len(images)
    st['sheets_with_images'] = len({i['part'] for i in images})
    return {'units': units, 'images': images, 'stats': st, 'notes': notes}
