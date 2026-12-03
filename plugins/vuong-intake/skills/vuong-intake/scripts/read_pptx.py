#!/usr/bin/env python3
"""Read one .pptx into OUT/raw/<code>.json: slide text and images with slide number and position.

Usage: $PY read_pptx.py <file.pptx> --out OUT

Units:
  text   {"slide": n, "shape": name, "emu": [x, y, cx, cy]}  one unit per shape (paragraphs joined by newlines)
  table  {"slide": n, "shape": name, "row": r, "col": c}       one unit per non-empty table cell
  notes  {"slide": n}                                          speaker notes
Images: every <p:pic> (also inside groups), exported to OUT/images/<code>/ with slide and EMU position.
EVERY picture is exported, whatever its size on the slide: a picture drawn small can still be a
high-resolution chart. Size filtering happens later in triage.py on the original pixels.
Standard library only (zip + XML). Writes nothing besides the raw JSON and the image files.
"""
import argparse, os, posixpath, re, sys, zipfile
import xml.etree.ElementTree as ET
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, new_raw, resolve, save_image, save_raw

NS = {
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
}
R_ID = '{%s}id' % NS['r']
R_EMBED = '{%s}embed' % NS['r']
A_T = '{%s}t' % NS['a']
A_P = '{%s}p' % NS['a']


def rels(z, part):
    d, b = posixpath.split(part)
    rp = posixpath.join(d, '_rels', b + '.rels')
    out = {}
    if rp in z.namelist():
        for r in ET.fromstring(z.read(rp)).findall('rel:Relationship', NS):
            if r.get('TargetMode') == 'External':
                continue
            t = r.get('Target')
            out[r.get('Id')] = (t.lstrip('/') if t.startswith('/') else posixpath.normpath(posixpath.join(d, t)),
                                r.get('Type', '').rsplit('/', 1)[-1])
    return out


def paras(el):
    out = []
    for p in el.iter(A_P):
        s = ''.join(t.text or '' for t in p.iter(A_T))
        if s.strip():
            out.append(s)
    return out


def emu(el):
    x = el.find('.//a:xfrm', NS)
    if x is None:
        x = el.find('.//p:xfrm', NS)
    if x is None:
        return None
    off, ext = x.find('a:off', NS), x.find('a:ext', NS)
    if off is None or ext is None:
        return None
    return [int(off.get('x')), int(off.get('y')), int(ext.get('cx')), int(ext.get('cy'))]


def name_of(el):
    c = el.find('.//p:cNvPr', NS)
    return c.get('name') if c is not None else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pptx')
    add_common_args(ap)
    a = resolve(ap.parse_args())
    raw = new_raw('pptx', a.pptx)
    seq = 0
    with zipfile.ZipFile(a.pptx) as z:
        pres = ET.fromstring(z.read('ppt/presentation.xml'))
        prels = rels(z, 'ppt/presentation.xml')
        sz = pres.find('p:sldSz', NS)
        slide_size = [int(sz.get('cx')), int(sz.get('cy'))] if sz is not None else None
        slides = [prels[s.get(R_ID)][0] for s in pres.find('p:sldIdLst', NS)]
        for n, part in enumerate(slides, 1):
            root = ET.fromstring(z.read(part))
            srels = rels(z, part)
            tree = root.find('p:cSld/p:spTree', NS)
            for sp in tree.iter('{%s}sp' % NS['p']):
                tx = sp.find('p:txBody', NS)
                ps = paras(tx) if tx is not None else []
                if ps:
                    raw['units'].append({'part': f'slide {n}', 'type': 'text',
                                         'pos': {'slide': n, 'shape': name_of(sp), 'emu': emu(sp)},
                                         'text': '\n'.join(ps)})
            for gf in tree.iter('{%s}graphicFrame' % NS['p']):
                tbl = gf.find('.//a:tbl', NS)
                if tbl is None:
                    continue
                for r, tr in enumerate(tbl.findall('a:tr', NS), 1):
                    for c, tc in enumerate(tr.findall('a:tc', NS), 1):
                        ps = paras(tc)
                        if ps:
                            raw['units'].append({'part': f'slide {n}', 'type': 'table',
                                                 'pos': {'slide': n, 'shape': name_of(gf), 'emu': emu(gf),
                                                         'row': r, 'col': c},
                                                 'text': '\n'.join(ps)})
            for pic in tree.iter('{%s}pic' % NS['p']):
                blip = pic.find('.//a:blip', NS)
                tgt = srels.get(blip.get(R_EMBED)) if blip is not None else None
                if not tgt or tgt[0] not in z.namelist():
                    raw['notes'].append(f'slide {n}: picture {name_of(pic)} has no embedded media (linked?)')
                    continue
                seq += 1
                ext = posixpath.splitext(tgt[0])[1].lower()
                data = z.read(tgt[0])
                raw['images'].append({'part': f'slide {n}',
                                      'pos': {'slide': n, 'shape': name_of(pic), 'emu': emu(pic)},
                                      'file': save_image(a.out, raw['code'], f's{n:03d}_{seq:03d}{ext}', data),
                                      'ext': ext, 'bytes': len(data), 'media': tgt[0]})
            for tgt, typ in srels.values():
                if typ == 'notesSlide' and tgt in z.namelist():
                    nroot = ET.fromstring(z.read(tgt))
                    ps = []
                    for sp in nroot.iter('{%s}sp' % NS['p']):
                        ph = sp.find('.//p:ph', NS)
                        if ph is not None and ph.get('type') == 'body':
                            ps += paras(sp)
                    if ps:
                        raw['units'].append({'part': f'slide {n}', 'type': 'notes', 'pos': {'slide': n},
                                             'text': '\n'.join(ps)})
    raw['stats'] = {'slides': len(slides), 'slide_size_emu': slide_size, 'images': len(raw['images']),
                    'text_units': sum(u['type'] == 'text' for u in raw['units']),
                    'table_cells': sum(u['type'] == 'table' for u in raw['units']),
                    'notes': sum(u['type'] == 'notes' for u in raw['units'])}
    p = save_raw(a.out, raw)
    s = raw['stats']
    print(f"pptx {raw['code']}: {s['slides']} slides, {s['text_units']} text shapes, {s['table_cells']} table cells, "
          f"{s['notes']} notes, {s['images']} images -> {p}")


if __name__ == '__main__':
    main()
