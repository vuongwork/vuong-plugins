# GENERATED from shared/docread/pptx_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/pptx_read.py, then run that script.
"""Read the text of a .pptx (python-pptx), with where each paragraph sits.

A line break inside a paragraph (<a:br/>) is '\\n' in the text, so a reader sees two lines instead of two words glued
together ("入荷検品出荷検品"). Fields (<a:fld>, e.g. the slide number) are not part of the text.

  slide_paragraphs(prs)    ({slide, shape_id, kind: shape|table|notes, row?, col?, para}, text) per paragraph, per
                           slide: text boxes and shapes (groups opened), table cells, then the notes
  master_layout_frames(prs) text frames printed on slides from masters and the layouts the slides use
  walk(shapes)             every shape, groups opened; pictures(shapes) = the pictures among them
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
