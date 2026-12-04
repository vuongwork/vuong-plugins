#!/usr/bin/env python3
"""Give every extracted unit and every image placement a stable ID. Writes OUT/units.json.

Usage: python3 number.py [--out OUT] [--id-prefix SRC] [--config intake.config.json]
       (standard library only; run after read.py)

ID = <prefix>-<file code>-<part code>-<n>     prefix: "id_prefix" in the config or --id-prefix (default SRC)
  file code  first 8 hex of SHA-1 of the file CONTENT (not the file name: names often hold customer names)
  part code  S<nn> = sheet by workbook order, L<nn> = slide number, P<nn> = page number,
             D<nn> = part of a .docx (body, header, footnotes...) in the order the reader met them
  n          1-based order inside the part: text units in reader order, then images in reader order
Same file bytes + same scripts -> same IDs. A changed file gets a new file code: later nodes must
re-trace against the new package, not reuse old IDs.
Image units carry "image_hash" and the sorting "status" of images.json so requirements can cite a picture
too; a WMF/EMF picture turned into pixels also carries "png".
OCR text (OUT/ocr.json, written by ocr.py): right after the first place of a picture read by OCR, one unit per line,
type "ocr_text", ID <that image unit's ID>-T<n>, pos {"image": <image unit ID>, "box": [x0, y0, x1, y1]}, "conf".
The same picture at other places gets no copy of the text (its image units share "image_hash"). Adding or dropping
OCR text never changes another unit's ID.
"""
import argparse, glob, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, read_json, resolve, write_json


def part_code(kind, part, order):
    if kind == 'xlsx':
        return f'S{order[part]:02d}'
    if kind == 'docx':
        return f'D{order[part]:02d}'
    return ('L' if kind == 'pptx' else 'P') + f'{int(part.split()[-1]):02d}'


def main():
    ap = argparse.ArgumentParser()
    add_common_args(ap)
    ap.add_argument('--id-prefix')
    a = resolve(ap.parse_args(), 'id_prefix')
    tri_path = os.path.join(a.out, 'images.json')
    by_file = {}
    if os.path.exists(tri_path):
        for im in read_json(tri_path)['images']:
            for pl in im['places']:
                by_file[pl['file']] = im
    ocr_path = os.path.join(a.out, 'ocr.json')
    ocr = read_json(ocr_path)['images'] if os.path.exists(ocr_path) else {}
    ocr_done = set()
    sources, units = [], []
    for rp in sorted(glob.glob(os.path.join(a.out, 'raw', '*.json'))):
        raw = read_json(rp)
        order = {}
        if raw['kind'] in ('xlsx', 'docx'):
            for nm in raw['stats'].get('per_sheet', {}):
                order[nm] = len(order) + 1
            for x in raw['units'] + raw['images']:
                order.setdefault(x['part'], len(order) + 1)
        seq = {}
        parts = {}

        def nid(part):
            pc = part_code(raw['kind'], part, order)
            parts[pc] = part
            seq[pc] = seq.get(pc, 0) + 1
            return f"{a.id_prefix}-{raw['code']}-{pc}-{seq[pc]}"

        rows = []
        for u in raw['units']:
            rows.append(dict(id=nid(u['part']), source_code=raw['code'], part=u['part'], type=u['type'],
                             pos=u['pos'], text=u['text'], **({'runs': u['runs']} if 'runs' in u else {})))
        for im in raw['images']:
            t = by_file.get(im['file'])
            rows.append({'id': nid(im['part']), 'source_code': raw['code'], 'part': im['part'], 'type': 'image',
                         'pos': im['pos'], 'file': im['file'], **({'png': im['png']} if im.get('png') else {}),
                         'image_hash': t['hash'] if t else None,
                         'status': t['status'] if t else 'not_triaged'})
            h = rows[-1]['image_hash']
            if h in ocr and h not in ocr_done:
                ocr_done.add(h)
                iid = rows[-1]['id']
                for k, ln in enumerate(ocr[h]['lines'], 1):
                    rows.append({'id': f'{iid}-T{k}', 'source_code': raw['code'], 'part': im['part'],
                                 'type': 'ocr_text', 'pos': {'image': iid, 'box': ln['box']}, 'text': ln['text'],
                                 'conf': ln['conf'], 'image_hash': h})
        units += rows
        sources.append({'code': raw['code'], 'kind': raw['kind'], 'source': raw['source'],
                        'parts': dict(sorted(parts.items())), 'units': len(rows), 'stats': raw['stats'],
                        **({'pages': raw['pages']} if 'pages' in raw else {}), 'notes': raw['notes']})
    write_json(os.path.join(a.out, 'units.json'), {'sources': sources, 'units': units})
    print(f'units.json: {len(sources)} source files, {len(units)} units '
          f"({sum(u['type'] == 'image' for u in units)} image placements, "
          f"{sum(u['type'] == 'ocr_text' for u in units)} OCR lines)")


if __name__ == '__main__':
    main()
