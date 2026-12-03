# GENERATED from shared/docread/xlsx_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/xlsx_read.py, then run that script.
"""Read the text of a .xlsx (zip XML, no Excel library), with where each string sits.

  xlsx_strings(path)          every string: shared strings (incl. phonetic <rPh> text), drawing paragraphs, inline
                              strings, cell comments, sheet names
  xlsx_locations(path)        {text: [{file, sheet, cell | anchor, kind}]} + "__images__": [{media, file, sheet, anchor}]
  xlsx_formula_literals(path) string literals inside formulas and list validations
  xlsx_media(path)            the picture parts (xl/media/)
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
