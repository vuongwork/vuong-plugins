"""Swap the translated pictures back into a .docx / .xlsx. Extracting them (the media folder of the zip, meta.json
entries {name, part, sha1, px, dup_of?}) is _shared/images_read.py media_pictures(); from OCR on, the image track is
the one of pptx: meta.json, ocr.py, overlay agents, overlay.py, the per-project image store.

Swapping keeps the part's name and format (a .jpeg part gets JPEG bytes), so no relationship or content type changes;
the picture's size on the page comes from the document, not from the pixels (overlays are drawn at 2x).
"""
import io, json, os
from PIL import Image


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
