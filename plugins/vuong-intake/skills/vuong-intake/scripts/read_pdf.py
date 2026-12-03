#!/usr/bin/env python3
"""Read one .pdf into OUT/raw/<code>.json with PyMuPDF: text per page, page flags, embedded images.

Usage: $PY read_pdf.py <file.pdf> --out OUT [--short 20]

Units: one per text block {"page": n, "bbox": [x0, y0, x1, y1]} in reading order.
Pages (raw["pages"]): {"page", "chars", "image_area_ratio", "flags": [...]}
  short       fewer than --short non-space characters (default 20), URLs and e-mail addresses not counted. Usually a cover, divider or thank-you page;
              image_area_ratio = share of the page covered by images (union of image boxes, 0..1).
  needs_ocr   no text layer at all (0 characters) while images cover >= 50% of the page: a scan.
              OCR is NOT run here.
  empty       0 characters and images cover < 50%: a blank or drawing-only page.
Images: every embedded image (deduped by xref inside the file), exported with the page(s) and boxes it is drawn on.
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, new_raw, resolve, save_image, save_raw
import re
import pymupdf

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


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('pdf')
    add_common_args(ap)
    ap.add_argument('--short-chars', type=int)
    a = resolve(ap.parse_args(), 'short_chars')
    a.short = a.short_chars
    raw = new_raw('pdf', a.pdf)
    raw['pages'] = []
    doc = pymupdf.open(a.pdf)
    seen = {}
    for pg in doc:
        n = pg.number + 1
        text = pg.get_text()
        chars = sum(1 for ch in URL.sub('', text) if not ch.isspace())
        for b in pg.get_text('blocks'):
            if b[6] == 0 and b[4].strip():
                raw['units'].append({'part': f'page {n}', 'type': 'text',
                                     'pos': {'page': n, 'bbox': [round(v, 1) for v in b[:4]]},
                                     'text': b[4].strip()})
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
                    raw['notes'].append(f'page {n}: image xref {xref} could not be extracted')
                    seen[xref] = None
                    continue
                ext = '.' + info['ext']
                img = {'part': f'page {n}', 'pos': {'page': n, 'xref': xref, 'bbox': [], 'pages': []},
                       'file': save_image(a.out, raw['code'], f'p{n:03d}_x{xref}{ext}', info['image']),
                       'ext': ext, 'bytes': len(info['image']),
                       'pixels': [info.get('width'), info.get('height')]}
                raw['images'].append(img)
                seen[xref] = img
            if seen[xref] is not None:
                seen[xref]['pos']['pages'].append(n)
                seen[xref]['pos']['bbox'] += [[round(v, 1) for v in r] for r in boxes]
        ratio = round(union_area(rects, pg.rect) / (pg.rect.width * pg.rect.height), 3) if rects else 0.0
        flags = []
        if chars < a.short:
            flags.append('short')
        if chars == 0:
            flags.append('needs_ocr' if ratio >= 0.5 else 'empty')
        raw['pages'].append({'page': n, 'chars': chars, 'image_area_ratio': ratio, 'flags': flags})
    pages = raw['pages']
    raw['stats'] = {'pages': len(pages), 'chars': sum(p['chars'] for p in pages),
                    'short_pages': [p['page'] for p in pages if 'short' in p['flags']],
                    'needs_ocr_pages': [p['page'] for p in pages if 'needs_ocr' in p['flags']],
                    'empty_pages': [p['page'] for p in pages if 'empty' in p['flags']],
                    'images': len(raw['images']),
                    'image_placements': sum(len(i['pos']['pages']) for i in raw['images'])}
    p = save_raw(a.out, raw)
    s = raw['stats']
    print(f"pdf {raw['code']}: {s['pages']} pages, {s['chars']} chars, short(<{a.short}) {len(s['short_pages'])} "
          f"{s['short_pages']}, needs_ocr {len(s['needs_ocr_pages'])}, empty {len(s['empty_pages'])}, "
          f"{s['images']} unique images -> {p}")
    for pinfo in pages:
        if 'short' in pinfo['flags']:
            print(f"  page {pinfo['page']}: {pinfo['chars']} chars, image area {pinfo['image_area_ratio']:.0%} "
                  f"{pinfo['flags']}")


if __name__ == '__main__':
    main()
