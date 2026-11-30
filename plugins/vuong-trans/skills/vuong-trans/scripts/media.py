"""Pictures of a .docx / .xlsx (the media folder of the zip): extract them for OCR + overlay, and swap the translated
ones back. The image track of pptx (extract_images.py) is the same from OCR on: meta.json, ocr.py, overlay agents,
overlay.py, the per-project image store.

meta.json entries: {name, part, sha1, px, dup_of?, missing?}; name = m_<file stem> (unique inside one media folder).
Swapping keeps the part's name and format (a .jpeg part gets JPEG bytes), so no relationship or content type changes;
the picture's size on the page comes from the document, not from the pixels (overlays are drawn at 2x).
"""
import hashlib, io, json, os, zipfile
from PIL import Image

import formats

VECTOR = ('.emf', '.wmf', '.svg')


def name_of(part):
    return 'm_' + os.path.splitext(os.path.basename(part))[0]


def extract(src, out, min_px=64):
    """Write out/<name>.png and out/meta.json for every picture of `src`. Returns (meta, skipped icons, unreadable)."""
    folder = formats.MEDIA[formats.kind(src, allow=set(formats.MEDIA))]
    os.makedirs(out, exist_ok=True)
    z = zipfile.ZipFile(src)
    meta, first, skipped, unread = [], {}, 0, []
    for part in sorted(n for n in z.namelist() if n.startswith(folder) and not n.endswith('/')):
        blob = z.read(part)
        h = hashlib.sha1(blob).hexdigest()
        m = {'name': name_of(part), 'part': part, 'sha1': h}
        if h in first:
            m['dup_of'] = first[h]
            meta.append(m)
            continue
        if part.lower().endswith(VECTOR):    # no raster to paint on: listed for the user to check by eye
            unread.append(part)
            continue
        try:
            im = Image.open(io.BytesIO(blob))
            im.load()
        except Exception:
            unread.append(part)
            continue
        if max(im.size) < min_px:
            skipped += 1
            continue
        keep_alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)
        im.convert('RGBA' if keep_alpha else 'RGB').save(os.path.join(out, m['name'] + '.png'))
        m['px'] = list(im.size)
        first[h] = m['name']
        meta.append(m)
    with open(os.path.join(out, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, indent=0)
    return meta, skipped, unread


def _encode(png_path, part, original):
    """The overlay PNG in the format of the part it replaces."""
    fmt = (Image.open(io.BytesIO(original)).format or 'PNG').upper()
    im = Image.open(png_path)
    buf = io.BytesIO()
    if fmt in ('JPEG', 'MPO'):
        im.convert('RGB').save(buf, 'JPEG', quality=92)
    elif fmt == 'PNG':
        im.save(buf, 'PNG', optimize=True)
    else:                                    # gif / bmp / tiff: same format, Pillow picks the mode it needs
        (im.convert('RGB') if fmt == 'BMP' else im).save(buf, fmt)
    return buf.getvalue()


def swap(parts, imgdir):
    """Replace, in `parts` ({zip name: bytes}), every picture whose overlay exists (imgdir/out/<name>.png; duplicates
    use their original's). Returns how many were swapped."""
    with open(os.path.join(imgdir, 'meta.json'), encoding='utf-8') as f:
        meta = json.load(f)
    n = 0
    for m in meta:
        png = os.path.join(imgdir, 'out', m.get('dup_of', m['name']) + '.png')
        if m.get('part') in parts and os.path.exists(png):
            parts[m['part']] = _encode(png, m['part'], parts[m['part']])
            n += 1
    return n
