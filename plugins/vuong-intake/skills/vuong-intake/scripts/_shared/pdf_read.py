# GENERATED from shared/docread/pdf_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/pdf_read.py, then run that script.
"""Read the text LINES (not blocks) of a PDF with their position and style (PyMuPDF).

  page_lines(path)  (page_index, lines) per page; lines = [{page, bbox, text, size, color, bold, dir}] in PyMuPDF's
                    order, or None for a page without any text layer (a scan, a drawing with outlined text: read it
                    as an image instead). size / color / bold are those of the line's longest span.
Why lines: a PowerPoint/CAD table is often ONE text block spanning many cells; lines keep exact positions.
  page_units(path, short_chars) one unit per text BLOCK in reading order, the embedded images (once per image, with
                    every page and box it is drawn on) and per page: characters, share of the page under images, flags
                    short / needs_ocr (no text layer, images cover >= 50 %: a scan to OCR) / empty
Needs PyMuPDF (docread_env.py pdf).
"""
import re
import pymupdf


def page_lines(path):
    for pi, p in enumerate(pymupdf.open(path)):
        if not p.get_text().strip():
            yield pi, None
            continue
        out = []
        for b in p.get_text('dict')['blocks']:
            if b['type']:
                continue
            for l in b['lines']:
                sp = [s for s in l['spans'] if s['text'].strip()]
                if not sp:
                    continue
                t = ''.join(s['text'] for s in l['spans']).strip()
                s0 = max(sp, key=lambda s: len(s['text']))
                out.append(dict(page=pi, bbox=l['bbox'], text=t, size=s0['size'], color=s0['color'],
                                bold=bool(s0['flags'] & 16) or 'Bold' in s0['font'], dir=l['dir']))
        yield pi, out


# ---------- units with their place and page flags (vuong-intake) ----------
URL = re.compile(r'(https?://|www\.)\S+|\S+@\S+\.\w+')


def union_area(rects, page_rect):
    """Area of the union of rectangles (clipped to the page), by coordinate compression."""
    rs = [r & page_rect for r in rects]
    rs = [r for r in rs if not r.is_empty]
    if not rs:
        return 0.0
    xs = sorted({v for r in rs for v in (r.x0, r.x1)})
    area = 0.0
    for x0, x1 in zip(xs, xs[1:]):
        ys = sorted((r.y0, r.y1) for r in rs if r.x0 <= x0 and r.x1 >= x1)
        cur = None
        tot = 0.0
        for y0, y1 in ys:
            if cur is None or y0 > cur[1]:
                if cur:
                    tot += cur[1] - cur[0]
                cur = [y0, y1]
            else:
                cur[1] = max(cur[1], y1)
        if cur:
            tot += cur[1] - cur[0]
        area += tot * (x1 - x0)
    return area


def page_flags(chars, ratio, short_chars=20):
    """short: fewer than short_chars characters (a cover, a divider); with 0 characters, needs_ocr when images cover
    >= 50 % of the page (a scan: OCR it), else empty (blank or drawing only)."""
    flags = []
    if chars < short_chars:
        flags.append('short')
    if chars == 0:
        flags.append('needs_ocr' if ratio >= 0.5 else 'empty')
    return flags


def page_units(path, short_chars=20):
    """{units, images, pages, stats, notes} of a PDF.
    units  {part: "page n", type: text, pos: {page, bbox}, text}: one per text block, reading order
    images {part: first page, pos: {page, xref, bbox: [boxes], pages: [pages]}, ext, data (bytes), pixels: [w, h]}
    pages  {page, chars (URLs and e-mail addresses not counted), image_area_ratio, flags (page_flags)}
    stats  pages, chars, short_pages, needs_ocr_pages, empty_pages, images, image_placements"""
    units, images, pages, notes = [], [], [], []
    doc = pymupdf.open(path)
    seen = {}
    for pg in doc:
        n = pg.number + 1
        text = pg.get_text()
        chars = sum(1 for ch in URL.sub('', text) if not ch.isspace())
        for b in pg.get_text('blocks'):
            if b[6] == 0 and b[4].strip():
                units.append({'part': f'page {n}', 'type': 'text',
                              'pos': {'page': n, 'bbox': [round(v, 1) for v in b[:4]]}, 'text': b[4].strip()})
        rects = []
        for xref, *_ in pg.get_images(full=True):
            try:
                boxes = pg.get_image_rects(xref)
            except Exception:
                boxes = []
            rects += boxes
            if xref not in seen:
                try:
                    info = doc.extract_image(xref)
                except Exception:
                    info = None
                if not info or not info.get('image'):
                    notes.append(f'page {n}: image xref {xref} could not be extracted')
                    seen[xref] = None
                    continue
                img = {'part': f'page {n}', 'pos': {'page': n, 'xref': xref, 'bbox': [], 'pages': []},
                       'ext': '.' + info['ext'], 'data': info['image'],
                       'pixels': [info.get('width'), info.get('height')]}
                images.append(img)
                seen[xref] = img
            if seen[xref] is not None:
                seen[xref]['pos']['pages'].append(n)
                seen[xref]['pos']['bbox'] += [[round(v, 1) for v in r] for r in boxes]
        ratio = round(union_area(rects, pg.rect) / (pg.rect.width * pg.rect.height), 3) if rects else 0.0
        pages.append({'page': n, 'chars': chars, 'image_area_ratio': ratio,
                      'flags': page_flags(chars, ratio, short_chars)})
    stats = {'pages': len(pages), 'chars': sum(p['chars'] for p in pages),
             'short_pages': [p['page'] for p in pages if 'short' in p['flags']],
             'needs_ocr_pages': [p['page'] for p in pages if 'needs_ocr' in p['flags']],
             'empty_pages': [p['page'] for p in pages if 'empty' in p['flags']],
             'images': len(images), 'image_placements': sum(len(i['pos']['pages']) for i in images)}
    return {'units': units, 'images': images, 'pages': pages, 'stats': stats, 'notes': notes}
