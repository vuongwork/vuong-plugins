# GENERATED from shared/docread/pptx_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/pptx_read.py, then run that script.
"""Read the text of a .pptx (python-pptx), with where each paragraph sits.

A line break inside a paragraph (<a:br/>) is '\\n' in the text, so a reader sees two lines instead of two words glued
together ("入荷検品出荷検品"). Fields (<a:fld>, e.g. the slide number) are not part of the text.

  slide_paragraphs(prs)    ({slide, shape_id, kind: shape|table|notes, row?, col?, para}, text) per paragraph, per
                           slide: text boxes and shapes (groups opened), table cells, then the notes
  master_layout_frames(prs) text frames printed on slides from masters and the layouts the slides use
  walk(shapes)             every shape, groups opened; pictures(shapes) = the pictures among them
  slide_units(path)        one unit per shape with text (paragraphs joined by newlines), per non-empty table cell and
                           per slide's notes, and every picture (groups opened) with slide and EMU box; zip XML only,
                           no python-pptx
"""
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'


def walk(shapes):
    for s in shapes:
        if s.shape_type == 6:                            # group
            yield from walk(s.shapes)
        else:
            yield s


def pictures(shapes):
    return (s for s in walk(shapes) if s.shape_type == 13)


def para_text(p):
    """Text of a python-pptx paragraph (or a raw <a:p> element): runs joined, <a:br/> -> '\\n'."""
    el = getattr(p, '_p', p)
    out = []
    for ch in el:
        if ch.tag == A + 'r':
            out.append(ch.findtext(A + 't') or '')
        elif ch.tag == A + 'br':
            out.append('\n')
    return ''.join(out)


def slide_paragraphs(prs):
    for i, sl in enumerate(prs.slides, 1):
        frames = []
        for s in walk(sl.shapes):
            if s.has_text_frame:
                frames.append(({'slide': i, 'shape_id': s.shape_id, 'kind': 'shape'}, s.text_frame))
            if getattr(s, 'has_table', False) and s.has_table:
                frames += [({'slide': i, 'shape_id': s.shape_id, 'kind': 'table', 'row': r, 'col': c}, cell.text_frame)
                           for r, row in enumerate(s.table.rows) for c, cell in enumerate(row.cells)]
        if sl.has_notes_slide:
            frames.append(({'slide': i, 'kind': 'notes'}, sl.notes_slide.notes_text_frame))
        for where, tf in frames:
            for k, p in enumerate(tf.paragraphs):
                yield dict(where, para=k), para_text(p)


def master_layout_frames(prs):
    """Text frames printed on slides from masters and the layouts slides use (logo captions, document numbers,
    footers drawn as plain text boxes). Placeholders are skipped: their master text is only an editing prompt
    ("マスター タイトルの書式設定") that never shows in the deck."""
    used = {sl.slide_layout.part.partname for sl in prs.slides}   # proxies are re-created: compare parts
    for m in prs.slide_masters:
        for lay in [m, *[l for l in m.slide_layouts if l.part.partname in used]]:
            stack = list(lay.shapes)
            while stack:
                s = stack.pop(0)
                if s.shape_type == 6:                    # group
                    stack[:0] = list(s.shapes)
                elif s.has_text_frame and not s.is_placeholder:
                    yield s.text_frame


# ---------- units with their place (vuong-intake), zip XML only ----------
_NS = {
    'p': 'http://schemas.openxmlformats.org/presentationml/2006/main',
    'a': 'http://schemas.openxmlformats.org/drawingml/2006/main',
    'r': 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
    'rel': 'http://schemas.openxmlformats.org/package/2006/relationships',
}


def _rels(z, part):
    """{rId: (absolute target part, relationship type)} of a part (external targets left out)."""
    import posixpath
    import xml.etree.ElementTree as ET
    d, b = posixpath.split(part)
    rp = posixpath.join(d, '_rels', b + '.rels')
    out = {}
    if rp in z.namelist():
        for r in ET.fromstring(z.read(rp)).findall('rel:Relationship', _NS):
            if r.get('TargetMode') == 'External':
                continue
            t = r.get('Target')
            out[r.get('Id')] = (t.lstrip('/') if t.startswith('/') else posixpath.normpath(posixpath.join(d, t)),
                                r.get('Type', '').rsplit('/', 1)[-1])
    return out


def _paras(el):
    out = []
    for p in el.iter('{%s}p' % _NS['a']):
        s = ''.join(t.text or '' for t in p.iter('{%s}t' % _NS['a']))
        if s.strip():
            out.append(s)
    return out


def _emu(el):
    x = el.find('.//a:xfrm', _NS)
    if x is None:
        x = el.find('.//p:xfrm', _NS)
    if x is None:
        return None
    off, ext = x.find('a:off', _NS), x.find('a:ext', _NS)
    if off is None or ext is None:
        return None
    return [int(off.get('x')), int(off.get('y')), int(ext.get('cx')), int(ext.get('cy'))]


def _name(el):
    c = el.find('.//p:cNvPr', _NS)
    return c.get('name') if c is not None else None


def slide_units(path):
    """{units, images, stats, notes} of a .pptx.
    units  text   {part: "slide n", pos: {slide, shape, emu: [x, y, cx, cy]}, text}: one per shape with text
           table  {part, pos: {slide, shape, emu, row, col}, text}: one per non-empty cell (1-based row / col)
           notes  {part, pos: {slide}, text}: speaker notes
    images {part, pos: {slide, shape, emu}, media: zip part} for every <p:pic>, whatever its size on the slide
    stats  slides, slide_size_emu, images, text_units, table_cells, notes"""
    import posixpath, zipfile
    import xml.etree.ElementTree as ET
    units, images, notes = [], [], []
    with zipfile.ZipFile(path) as z:
        names = set(z.namelist())
        pres = ET.fromstring(z.read('ppt/presentation.xml'))
        prels = _rels(z, 'ppt/presentation.xml')
        sz = pres.find('p:sldSz', _NS)
        slide_size = [int(sz.get('cx')), int(sz.get('cy'))] if sz is not None else None
        lst = pres.find('p:sldIdLst', _NS)
        slides = [prels[s.get('{%s}id' % _NS['r'])][0] for s in (lst if lst is not None else [])]
        for n, part in enumerate(slides, 1):
            root = ET.fromstring(z.read(part))
            srels = _rels(z, part)
            tree = root.find('p:cSld/p:spTree', _NS)
            for sp in tree.iter('{%s}sp' % _NS['p']):
                tx = sp.find('p:txBody', _NS)
                ps = _paras(tx) if tx is not None else []
                if ps:
                    units.append({'part': f'slide {n}', 'type': 'text',
                                  'pos': {'slide': n, 'shape': _name(sp), 'emu': _emu(sp)}, 'text': '\n'.join(ps)})
            for gf in tree.iter('{%s}graphicFrame' % _NS['p']):
                tbl = gf.find('.//a:tbl', _NS)
                if tbl is None:
                    continue
                for r, tr in enumerate(tbl.findall('a:tr', _NS), 1):
                    for c, tc in enumerate(tr.findall('a:tc', _NS), 1):
                        ps = _paras(tc)
                        if ps:
                            units.append({'part': f'slide {n}', 'type': 'table',
                                          'pos': {'slide': n, 'shape': _name(gf), 'emu': _emu(gf), 'row': r, 'col': c},
                                          'text': '\n'.join(ps)})
            for pic in tree.iter('{%s}pic' % _NS['p']):
                blip = pic.find('.//a:blip', _NS)
                tgt = srels.get(blip.get('{%s}embed' % _NS['r'])) if blip is not None else None
                if not tgt or tgt[0] not in names:
                    notes.append(f'slide {n}: picture {_name(pic)} has no embedded media (linked?)')
                    continue
                images.append({'part': f'slide {n}', 'pos': {'slide': n, 'shape': _name(pic), 'emu': _emu(pic)},
                               'media': tgt[0]})
            for tgt, typ in srels.values():
                if typ == 'notesSlide' and tgt in names:
                    ps = []
                    for sp in ET.fromstring(z.read(tgt)).iter('{%s}sp' % _NS['p']):
                        ph = sp.find('.//p:ph', _NS)
                        if ph is not None and ph.get('type') == 'body':
                            ps += _paras(sp)
                    if ps:
                        units.append({'part': f'slide {n}', 'type': 'notes', 'pos': {'slide': n},
                                      'text': '\n'.join(ps)})
    stats = {'slides': len(slides), 'slide_size_emu': slide_size, 'images': len(images),
             'text_units': sum(u['type'] == 'text' for u in units),
             'table_cells': sum(u['type'] == 'table' for u in units),
             'notes': sum(u['type'] == 'notes' for u in units)}
    return {'units': units, 'images': images, 'stats': stats, 'notes': notes}
