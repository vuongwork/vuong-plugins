# GENERATED from shared/docread/docx_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/docx_read.py, then run that script.
"""Read the paragraphs of a .docx (zip XML, lxml), with the part each one is in.

Parts: body (incl. tables and text boxes), headers, footers, footnotes, endnotes, comments. One string per paragraph
(<w:p>): its runs joined, <w:tab/> -> '\\t', <w:br/>/<w:cr/> -> '\\n'. A paragraph inside a text box is its own string and
not part of the paragraph that anchors the box. Deleted tracked changes (<w:del>) and field codes are not text.

  strings(path)        every paragraph's text, in part order
  paragraph_items(path) ({part, para}, text) — para = index of the <w:p> in its part
  runs(p), para_text(p) the runs / text of one <w:p> element (the key a writer must use too)
  document_units(path)  one unit per non-empty paragraph outside tables, per non-empty table cell (its paragraphs
                        joined by newlines) and every picture (DrawingML or VML) with the paragraph it sits in
"""
import re, zipfile
from lxml import etree

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
XML_SPACE = '{http://www.w3.org/XML/1998/namespace}space'
PARTS = re.compile(r'word/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$')
STOP = {W + 'p', W + 'txbxContent', W + 'del', W + 'moveFrom'}   # not this paragraph's own text
TEXT = {W + 't', W + 'tab', W + 'br', W + 'cr', W + 'noBreakHyphen'}


def parts(z):
    return [n for n in z.namelist() if PARTS.match(n)]


def runs(p):
    """The <w:r> of paragraph `p`, in order, without those of nested paragraphs (text boxes) or deleted text."""
    stack = list(reversed(list(p)))
    while stack:
        el = stack.pop()
        if el.tag in STOP:
            continue
        if el.tag == W + 'r':
            yield el
            continue
        stack.extend(reversed(list(el)))


def run_text(r):
    out = []
    for ch in r:
        if ch.tag == W + 't':
            out.append(ch.text or '')
        elif ch.tag == W + 'tab':
            out.append('\t')
        elif ch.tag in (W + 'br', W + 'cr') and ch.get(W + 'type') in (None, 'textWrapping'):
            out.append('\n')
        elif ch.tag == W + 'noBreakHyphen':
            out.append('-')
    return ''.join(out)


def para_text(p):
    return ''.join(run_text(r) for r in runs(p))


def paragraphs(root):
    return root.iter(W + 'p')


def paragraph_items(path):
    z = zipfile.ZipFile(path)
    for n in parts(z):
        for i, p in enumerate(paragraphs(etree.fromstring(z.read(n)))):
            yield {'part': n, 'para': i}, para_text(p)


def strings(path):
    for _, text in paragraph_items(path):
        yield text


# ---------- units with their place (vuong-intake) ----------
R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}'
A_BLIP = '{http://schemas.openxmlformats.org/drawingml/2006/main}blip'
V_IMAGEDATA = '{urn:schemas-microsoft-com:vml}imagedata'
PR = '{http://schemas.openxmlformats.org/package/2006/relationships}'


def _rels(z, part):
    import posixpath
    d, b = posixpath.split(part)
    rp = posixpath.join(d, '_rels', b + '.rels')
    out = {}
    if rp in z.namelist():
        for r in etree.fromstring(z.read(rp)).iter(PR + 'Relationship'):
            if r.get('TargetMode') == 'External':
                continue
            t = r.get('Target')
            out[r.get('Id')] = t.lstrip('/') if t.startswith('/') else posixpath.normpath(posixpath.join(d, t))
    return out


def _ancestor(el, tag):
    el = el.getparent()
    while el is not None and el.tag != tag:
        el = el.getparent()
    return el


def _cell_of(p):
    """The table cell paragraph `p` is in, or None (a paragraph of a text box inside a cell is the text box's own)."""
    el = p.getparent()
    while el is not None:
        if el.tag == W + 'tc':
            return el
        if el.tag == W + 'txbxContent':
            return None
        el = el.getparent()
    return None


def document_units(path):
    """{units, images, stats, notes} of a .docx; part = the XML part without folder and extension (document,
    header1, footnotes...), in the order of parts().
    units  text   {part, pos: {part, para}, text}: para = index of the <w:p> in its part (as paragraph_items)
           table  {part, pos: {part, table, row, col, para}, text}: one per non-empty cell, 1-based row / col; table =
                  index of the table in its part (nested tables counted); para = first paragraph of the cell
    images {part, pos: {part, para}, media: zip part}: every picture, also in headers, text boxes and tables
    stats  parts, paragraphs, table_cells, tables, images"""
    import os
    units, images, notes = [], [], []
    z = zipfile.ZipFile(path)
    names = set(z.namelist())
    n_tables = 0
    for part in parts(z):
        label = os.path.splitext(os.path.basename(part))[0]
        root = etree.fromstring(z.read(part))
        rels = _rels(z, part)
        tables = {t: k for k, t in enumerate(root.iter(W + 'tbl'), 1)}
        n_tables += len(tables)
        cells = {}                                   # <w:tc> -> unit (filled paragraph by paragraph)
        for i, p in enumerate(paragraphs(root)):
            text = para_text(p)
            tc = _cell_of(p)
            if tc is not None:
                u = cells.get(tc)
                if u is None:
                    tr = tc.getparent()
                    tbl = _ancestor(tc, W + 'tbl')
                    u = cells[tc] = {'part': label, 'type': 'table',
                                     'pos': {'part': label, 'table': tables.get(tbl),
                                             'row': [x for x in tbl if x.tag == W + 'tr'].index(tr) + 1,
                                             'col': [x for x in tr if x.tag == W + 'tc'].index(tc) + 1, 'para': i},
                                     'lines': []}
                    units.append(u)
                if text.strip():
                    u['lines'].append(text)
            elif text.strip():
                units.append({'part': label, 'type': 'text', 'pos': {'part': label, 'para': i}, 'text': text})
            for el in p.iter(A_BLIP, V_IMAGEDATA):
                if _ancestor(el, W + 'p') is not p:  # a picture of a nested paragraph (text box) is listed there
                    continue
                rid = el.get(R + 'embed') if el.tag == A_BLIP else el.get(R + 'id')
                media = rels.get(rid)
                if not media or media not in names:
                    notes.append(f'{label} paragraph {i}: picture without embedded media (linked?)')
                    continue
                images.append({'part': label, 'pos': {'part': label, 'para': i}, 'media': media})
    out = []
    for u in units:
        if u['type'] == 'table':
            lines = u.pop('lines')
            if not lines:
                continue
            u['text'] = '\n'.join(lines)
        out.append(u)
    stats = {'parts': len(parts(z)), 'paragraphs': sum(u['type'] == 'text' for u in out),
             'table_cells': sum(u['type'] == 'table' for u in out), 'tables': n_tables, 'images': len(images)}
    return {'units': out, 'images': images, 'stats': stats, 'notes': notes}
