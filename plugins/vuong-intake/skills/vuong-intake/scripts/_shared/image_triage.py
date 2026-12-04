# GENERATED from shared/docread/image_triage.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/image_triage.py, then run that script.
"""Sort pictures taken out of a document, on this machine only (nothing is sent anywhere, no model).

  pixels_and_colors(data)  (width, height, dominant colours) of an image's bytes, or (None, None, None) when PyMuPDF
                           cannot decode it (EMF/WMF/TIFF...)
  classify(w, h, colors, icon_px, few_colors, few_colors_max_px)  ('icon' | 'needs_reading', why)
Only the picture's own pixels count, never its size on the slide / sheet: a chart drawn small can be a high-resolution
image full of numbers.
Needs PyMuPDF.

Source: shared/docread in the vuong-plugins repo. Each plugin carries a copy in scripts/_shared/ (tools/sync-shared.py).
"""
import pymupdf

pymupdf.TOOLS.mupdf_display_errors(False)

def pixels_and_colors(data):
    """(width, height, dominant colours) or (None, None, None) when the format cannot be decoded.
    Dominant colour = a 4-bit-per-channel colour bucket covering >= 1% of the opaque pixels (image scaled to <= 128 px).
    Raw distinct colours are useless here: anti-aliased edges give a 2-colour logo hundreds of colours.
    Pixels with alpha < 128 are not counted: the RGB under a transparent area is arbitrary and used to add one or two
    fake colours to every icon on a transparent background. A fully transparent picture counts as one colour (blank)."""
    try:
        pix = pymupdf.Pixmap(data)
        w, h = pix.width, pix.height
        if not pix.colorspace or pix.colorspace.n != 3:
            pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
        s = max(w, h)
        if s > 128:
            pix = pymupdf.Pixmap(pix, max(1, w * 128 // s), max(1, h * 128 // s), None)
    except Exception:
        return None, None, None
    n, b, cnt, alpha = pix.n, pix.samples, {}, pix.alpha
    for i in range(0, len(b) - n + 1, n):
        if alpha and b[i + n - 1] < 128:
            continue
        k = (b[i] >> 4, b[i + 1] >> 4, b[i + 2] >> 4)
        cnt[k] = cnt.get(k, 0) + 1
    tot = sum(cnt.values())
    if not tot:
        return w, h, 1
    return w, h, sum(v / tot >= 0.01 for v in cnt.values())


def classify(w, h, colors, icon_px=64, few_colors=3, few_colors_max_px=512, ext=''):
    """icon: long edge < icon_px, or exactly one dominant colour (blank), or 2..few_colors dominant colours and long edge <=
    few_colors_max_px (logos; the size cap because a large flat chart can also have 3 dominant colours).
    needs_reading: everything else, also a picture whose pixels are unknown (that is no reason to drop it)."""
    if w is None:
        return 'needs_reading', f'{ext} not decodable by PyMuPDF; pixels unknown'
    if max(w, h) < icon_px:
        return 'icon', f'long edge {max(w, h)} px < {icon_px}'
    if colors == 1:                 # 0 = no colour covers 1 %: a photo or a gradient, not a blank picture
        return 'icon', 'one colour (blank, or a one-colour shape on a transparent background)'
    if 1 < colors <= few_colors and max(w, h) <= few_colors_max_px:
        return 'icon', f'{colors} dominant colours <= {few_colors}, long edge {max(w, h)} px'
    return 'needs_reading', f'{w}x{h} px, {colors} dominant colours'

