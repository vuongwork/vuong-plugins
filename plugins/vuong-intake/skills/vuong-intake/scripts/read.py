#!/usr/bin/env python3
"""Read source files into OUT/raw/<code>.json, then sort every picture into OUT/images.json. Never sends anything out.

Usage: $PY read.py <file or folder> [...] [--out OUT] [--config intake.config.json] [--short-chars 20] [--icon-px 64]
                   [--few-colors 3] [--few-colors-max-px 512] [--dpi 220]
Folders are read recursively; Office lock files "~$*" are skipped; a file of another type is listed and skipped (gate.py
FAILs on it). $PY = the venv python printed by setup_env.py.

The reading is the shared code in _shared/ (copy of shared/docread, the same code vuong-trans uses):
  .xlsx  xlsx_read.workbook_units  cell (merged range, hidden row / column), comment, shape text with its anchor;
                                   pictures with sheet + anchor; stats: merged, hidden sheets / rows / columns
  .pptx  pptx_read.slide_units     one unit per shape with text, per table cell, per slide's notes; pictures with
                                   slide + EMU box (groups opened)
  .pdf   pdf_read.page_units       one unit per text block; page flags short / needs_ocr (a scan) / empty; images
  .docx  docx_read.document_units  paragraph, table cell; pictures with the paragraph they sit in
Every picture is exported as stored (OUT/images/<code>/), whatever its size on the page. A WMF/EMF picture (a diagram
or table pasted from Visio or Excel) is also turned into OUT/images/<code>/<name>.png ("png" in the raw entry): in a
.pptx cut from a render of its slide (images_read.crop_vectors, at --dpi), in a .xlsx / .docx converted by LibreOffice
(render.vector_to_png: through PDF at --dpi, white margin cut). Without a renderer, or inside a sandbox where LibreOffice cannot start, the picture stays
unconverted and the reason is in the raw file's notes and in vector_unconverted.
A file that cannot be read gets a raw file with 0 units and the error in its notes: gate.py FAILs on it by name.

images.json, per unique image (dedupe by SHA-256 of the stored bytes; every placement kept in "places"):
  status  icon / needs_reading (image_triage.classify on the pixels: of the PNG for a converted WMF/EMF picture)
The size of the picture ON THE SLIDE/SHEET is not used: a chart drawn small can be a high-resolution image.
"""
import argparse, glob, hashlib, os, posixpath, sys, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import SUPPORTED, add_common_args, new_raw, read_json, resolve, save_image, save_raw, write_json

VECTOR = ('.emf', '.wmf')


def inputs(paths):
    for p in paths:
        if os.path.isdir(p):
            for d, _, fs in os.walk(p):
                for f in sorted(fs):
                    if not f.startswith('~$'):
                        yield os.path.join(d, f)
        else:
            yield p


def export_zip_media(path, raw, got, out, name_of):
    """Write the pictures of a zip (xlsx / pptx / docx) listed by the shared reader into OUT/images/<code>/."""
    with zipfile.ZipFile(path) as z:
        for k, im in enumerate(got['images'], 1):
            ext = posixpath.splitext(im['media'])[1].lower()
            data = z.read(im['media'])
            raw['images'].append({'part': im['part'], 'pos': im['pos'],
                                  'file': save_image(out, raw['code'], name_of(k, im) + ext, data),
                                  'ext': ext, 'bytes': len(data), 'media': im['media']})


def convert_vectors(path, raw, out, slide_size, dpi):
    """PNG of every WMF/EMF picture of raw['images'] ("png" key); the reason in raw['notes'] when none could be made."""
    vec = [im for im in raw['images'] if im['ext'] in VECTOR]
    if not vec:
        return
    folder = os.path.join(out, 'images', raw['code'])
    why = None
    if raw['kind'] == 'pptx' and slide_size and all(im['pos'].get('emu') for im in vec):
        from images_read import crop_vectors
        W, H = slide_size
        boxes = []
        for im in vec:
            x, y, cx, cy = im['pos']['emu']
            stem = os.path.splitext(os.path.basename(im['file']))[0]
            boxes.append(({'name': stem, 'slide': im['pos']['slide']}, (x / W, y / H, (x + cx) / W, (y + cy) / H)))
        import render
        r = render.find()
        try:
            if r is not None and r.blocked():           # fail at once with the reason, not after a render attempt
                raise SystemExit(r.blocked() + ' — run read.py outside the sandbox to cut WMF/EMF pictures')
            crop_vectors(path, boxes, folder, dpi)
        except SystemExit as e:
            why = str(e)
        else:
            for im, (m, _) in zip(vec, boxes):
                im['png'] = posixpath.join('images', raw['code'], m['name'] + '.png')
    else:
        import render
        got, why = render.vector_to_png([os.path.join(out, im['file']) for im in vec], folder, dpi)
        for im in vec:
            png = got.get(os.path.join(out, im['file']))
            if png:
                im['png'] = posixpath.join('images', raw['code'], os.path.basename(png))
    left = [im['file'] for im in vec if 'png' not in im]
    raw['stats']['vector'] = len(vec)
    raw['stats']['vector_converted'] = len(vec) - len(left)
    raw['stats']['vector_unconverted'] = len(left)
    if left:
        raw['notes'].append(f'{len(left)} WMF/EMF picture(s) not turned into PNG: {why or "converter wrote nothing"}')


def read_one(path, a):
    ext = os.path.splitext(path)[1].lower()
    kind = ext[1:]
    raw = new_raw(kind, path)
    slide_size = None
    if kind == 'xlsx':
        from xlsx_read import workbook_units
        got = workbook_units(path)
        export_zip_media(path, raw, got, a.out, lambda k, im: f'x{k:03d}')
    elif kind == 'pptx':
        from pptx_read import slide_units
        got = slide_units(path)
        slide_size = got['stats']['slide_size_emu']
        export_zip_media(path, raw, got, a.out, lambda k, im: f's{im["pos"]["slide"]:03d}_{k:03d}')
    elif kind == 'docx':
        from docx_read import document_units
        got = document_units(path)
        export_zip_media(path, raw, got, a.out, lambda k, im: f'd{k:03d}')
    else:
        from pdf_read import page_units
        got = page_units(path, a.short_chars)
        raw['pages'] = got['pages']
        for im in got['images']:
            n = im['pos']['page']
            raw['images'].append({'part': im['part'], 'pos': im['pos'],
                                  'file': save_image(a.out, raw['code'], f'p{n:03d}_x{im["pos"]["xref"]}{im["ext"]}',
                                                     im['data']),
                                  'ext': im['ext'], 'bytes': len(im['data']), 'pixels': im['pixels']})
    raw['units'] = got['units']
    raw['stats'] = got['stats']
    raw['notes'] += got['notes']
    convert_vectors(path, raw, a.out, slide_size, a.dpi)
    return raw


def summary(raw, a):
    s = raw['stats']
    head = f"{raw['kind']} {raw['code']}: {len(raw['units'])} text units, {len(raw['images'])} images"
    if raw['kind'] == 'xlsx':
        head += (f" ({s['sheets']} sheets, {s['cells']} cells, {s['merged']} merged, {s['comments']} comments, "
                 f"{s['shapes']} shapes with text, hidden sheets {len(s['hidden_sheets'])}, hidden rows on "
                 f"{len(s['hidden_rows'])} sheets)")
    elif raw['kind'] == 'pptx':
        head += f" ({s['slides']} slides, {s['table_cells']} table cells, {s['notes']} notes)"
    elif raw['kind'] == 'docx':
        head += f" ({s['paragraphs']} paragraphs, {s['table_cells']} table cells)"
    else:
        head += (f" ({s['pages']} pages, short(<{a.short_chars}) {s['short_pages']}, needs_ocr {s['needs_ocr_pages']}, "
                 f"empty {s['empty_pages']})")
    if s.get('vector'):
        head += f", WMF/EMF {s['vector_converted']}/{s['vector']} turned into PNG"
    return head


def triage(a):
    """OUT/images.json from every raw file in OUT (all files read so far, not only this run's)."""
    from image_triage import classify, pixels_and_colors
    uniq, total = {}, 0
    for rp in sorted(glob.glob(os.path.join(a.out, 'raw', '*.json'))):
        raw = read_json(rp)
        for im in raw['images']:
            total += 1
            path = os.path.join(a.out, im['file'])
            with open(path, 'rb') as f:
                h = hashlib.sha256(f.read()).hexdigest()
            place = {'source_code': raw['code'], 'part': im['part'], 'pos': im['pos'], 'file': im['file']}
            if h in uniq:
                uniq[h]['places'].append(place)
                continue
            look = os.path.join(a.out, im['png']) if im.get('png') else path
            with open(look, 'rb') as f:
                w, ht, colors = pixels_and_colors(f.read())
            status, why = classify(w, ht, colors, a.icon_px, a.few_colors, a.few_colors_max_px, im['ext'])
            uniq[h] = {'hash': h, 'file': im['file'], 'ext': im['ext'], **({'png': im['png']} if im.get('png') else {}),
                       'pixels': [w, ht] if w else None, 'colors': colors, 'status': status, 'reason': why,
                       'places': [place]}
    imgs = list(uniq.values())
    s = {'placements': total, 'unique': len(imgs),
         'icon': sum(i['status'] == 'icon' for i in imgs),
         'needs_reading': sum(i['status'] == 'needs_reading' for i in imgs),
         'vector_png': sum('png' in i for i in imgs)}
    write_json(os.path.join(a.out, 'images.json'), {'summary': s, 'images': imgs})
    print(f"images: {total} placements, {len(imgs)} unique, {s['icon']} icon, {s['needs_reading']} needs_reading, "
          f"{s['vector_png']} WMF/EMF turned into PNG")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('inputs', nargs='+')
    add_common_args(ap)
    ap.add_argument('--short-chars', type=int)
    ap.add_argument('--icon-px', type=int)
    ap.add_argument('--few-colors', type=int)
    ap.add_argument('--few-colors-max-px', type=int)
    ap.add_argument('--dpi', type=int, default=220, help='render resolution for WMF/EMF pictures cut from a slide')
    a = resolve(ap.parse_args(), 'short_chars', 'icon_px', 'few_colors', 'few_colors_max_px')
    for f in inputs(a.inputs):
        if not f.lower().endswith(SUPPORTED):
            print(f'skipped (type not supported, gate.py will FAIL on it): {f}')
            continue
        try:
            raw = read_one(f, a)
        except Exception as e:                           # a broken / empty file: gate.py names it (0 units)
            raw = new_raw(os.path.splitext(f)[1].lower()[1:], f)
            raw['notes'].append(f'could not read the file: {e.__class__.__name__}: {e}')
            print(f'cannot read {f}: {e.__class__.__name__}: {e}')
        p = save_raw(a.out, raw)
        print(summary(raw, a) if raw['stats'] else f"{raw['kind']} {raw['code']}: 0 units", '->', p)
        for n in raw['notes']:
            print('  note:', n)
    triage(a)


if __name__ == '__main__':
    main()
