# GENERATED from shared/docread/images_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/images_read.py, then run that script.
"""Extract the pictures of a .pptx, .xlsx, .docx or PDF to PNG files (for OCR, or for a person or a model to look at).

Every function writes OUT/<name>.png and fills `meta` entries (OUT/meta.json via save_meta):
  pptx_pictures(src, out)   pictures of the slides (groups opened): {name s<slide>_<k>, slide, shape_id, sha1, px,
                            dup_of?, vector?}. Identical pictures (sha1 of the bytes) are written once, the others get
                            dup_of. WMF/EMF (vector) pictures are listed with their box on the slide, not written:
                            crop_vectors() cuts them from a render of the slide.
  crop_vectors(src, vector, out, dpi)  the WMF/EMF pictures pptx_pictures() listed, cropped from a render of their slide
                            (render.py: PowerPoint or LibreOffice) so they stay sharp
  media_pictures(src, out)  .xlsx / .docx: the media folder of the zip: {name m_<file stem>, part, sha1, px, dup_of?}
  pdf_pictures(...)         raster pictures >= 90x50 pt of a PDF page, or a whole page: {name, src, page, rect, whole, dpi}
PNG keeps transparency (icons on transparent stay that way); pictures whose longer side is below min_px are skipped
(icons); a format Pillow cannot read is listed as unreadable.
"""
import hashlib, io, json, os, shutil, sys, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

MEDIA = {'.xlsx': 'xl/media/', '.docx': 'word/media/'}     # zip folders holding the pictures of these kinds
VECTOR = ('.emf', '.wmf', '.svg')


def save_meta(out, meta):
    json.dump(meta, open(f'{out}/meta.json', 'w', encoding='utf-8'), indent=0)


def _save_png(im, path):
    keep_alpha = im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info)
    im.convert('RGBA' if keep_alpha else 'RGB').save(path)


def pptx_pictures(src, out, min_width=0.0, min_px=64):
    """Returns (meta, vector, skipped icons, unread names); vector = [(meta entry, (x0, y0, x1, y1) as shares of the
    slide width / height)]."""
    from pptx import Presentation
    from PIL import Image
    from pptx_read import pictures
    prs = Presentation(src)
    W, H = prs.slide_width, prs.slide_height
    meta, vector, first, skipped, unread = [], [], {}, 0, []
    for i, sl in enumerate(prs.slides, 1):
        for k, s in enumerate([p for p in pictures(sl.shapes) if p.width > W * min_width], 1):
            name = f's{i:03d}_{k}'
            try:
                blob, ext = s.image.blob, s.image.ext.lower()
            except Exception:                   # linked (not embedded) picture
                unread.append(name)
                continue
            h = hashlib.sha1(blob).hexdigest()
            m = {'name': name, 'slide': i, 'shape_id': s.shape_id, 'sha1': h}
            if h in first:                      # same picture already listed: read it once, reuse the output
                m['dup_of'] = first[h]
                meta.append(m)
                continue
            if ext in ('wmf', 'emf'):
                m['vector'] = True
                vector.append((m, (s.left / W, s.top / H, (s.left + s.width) / W, (s.top + s.height) / H)))
            else:
                try:
                    im = Image.open(io.BytesIO(blob))
                    im.load()
                except Exception:               # format Pillow cannot read (e.g. SVG): list it for the user
                    unread.append(name)
                    continue
                if max(im.size) < min_px:
                    skipped += 1
                    continue
                _save_png(im, f'{out}/{name}.png')
                m['px'] = list(im.size)
            first[h] = name
            meta.append(m)
    return meta, vector, skipped, unread


def crop_vectors(src, vector, out, dpi=220):
    """Write out/<name>.png for each (meta entry, box) of `vector` (pptx_pictures), cropped from a render of the deck at
    `dpi`, and set the entry's px. One render of the deck, one PNG per slide. SystemExit (render.render_pdf) when no
    renderer works here: the caller decides what to do with the pictures then."""
    import render
    from PIL import Image
    tmp = render.tmpdir('render')              # removed at exit, also when the render fails
    pdf = render.render_pdf(os.path.abspath(src), tmp)
    pages = {}
    for m, (x0, y0, x1, y1) in vector:
        i = m['slide']
        if i not in pages:                      # one render per slide, not per picture
            pages[i] = os.path.join(tmp, f'page{i}.png')
            render.render_page_png(pdf, i, dpi, pages[i])
        with Image.open(pages[i]) as im:
            iw, ih = im.size
            box = (int(x0 * iw), int(y0 * ih), int(x1 * iw), int(y1 * ih))
            crop = im.crop(box)
            crop.save(f"{out}/{m['name']}.png")
            m['px'] = list(crop.size)
    shutil.rmtree(tmp, ignore_errors=True)


def name_of(part):
    return 'm_' + os.path.splitext(os.path.basename(part))[0]


def media_pictures(src, out, min_px=64):
    """Write out/<name>.png and out/meta.json for every picture of `src` (.xlsx / .docx). Returns (meta, skipped icons,
    unreadable parts); vector parts (EMF/WMF/SVG) have no raster and are listed as unreadable."""
    from PIL import Image
    ext = os.path.splitext(src)[1].lower()
    if ext not in MEDIA:
        raise SystemExit(f'{os.path.basename(src)}: pictures are read here from {" ".join(sorted(MEDIA))} only')
    folder = MEDIA[ext]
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
        _save_png(im, os.path.join(out, m['name'] + '.png'))
        m['px'] = list(im.size)
        first[h] = m['name']
        meta.append(m)
    with open(os.path.join(out, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, indent=0)
    return meta, skipped, unread


def pdf_pictures(pdf, tag, src, whole_pages, out, dpi, meta):
    """Crop the pictures of `pdf` into out/<tag>p<NN>_<i>.png and append them to `meta`: every raster image block
    >= 90x50 pt (page-sized backgrounds skipped), or the whole page for the page indexes in `whole_pages` (pages
    without a text layer). `src` is recorded as the source file of each entry. Names must stay unique across files:
    give each file its own `tag`."""
    import pymupdf
    Z = dpi / 72
    d = pymupdf.open(pdf)
    for pi, p in enumerate(d):
        if pi in whole_pages:
            rects = [p.rect]
        else:
            rects = []
            for b in p.get_text('dict')['blocks']:
                if b['type'] != 1:
                    continue
                r = pymupdf.Rect(b['bbox']) & p.rect
                if r.width < 90 or r.height < 50:
                    continue
                if r.width > p.rect.width * .95 and r.height > p.rect.height * .95:
                    continue
                rects.append(r)
        for i, r in enumerate(rects):
            n = f'{tag}p{pi + 1:02d}_{i}'
            assert not any(m['name'] == n for m in meta), f'duplicate image name {n}'
            p.get_pixmap(matrix=pymupdf.Matrix(Z, Z), clip=r).save(f'{out}/{n}.png')
            meta.append(dict(name=n, src=src, page=pi, rect=list(r), whole=pi in whole_pages, dpi=dpi))
    return meta
