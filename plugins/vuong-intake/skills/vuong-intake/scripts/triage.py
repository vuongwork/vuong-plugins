#!/usr/bin/env python3
"""Sort every image exported by the readers. Writes OUT/images.json. Never sends an image anywhere.

Usage: $PY triage.py --out OUT [--icon-px 64] [--few-colors 3] [--few-colors-max-px 512]

Per unique image (dedupe by SHA-256 of the file bytes; every placement is kept in "places"):
  status  icon          original pixel long edge < --icon-px, OR one colour only (blank), OR
                        <= --few-colors dominant colours AND long edge <= --few-colors-max-px (logos).
                        The size cap exists because a large flat chart can also have 3 dominant colours.
          needs_reading everything else, including formats PyMuPDF cannot decode (EMF/WMF/TIFF...):
                        pixels unknown is NOT a reason to drop
  face    pii_person    a frontal face was found (OpenCV Haar cascade, offline; needs setup_env.py --face)
          none          OpenCV ran and found no face
          unknown       OpenCV is not installed in the venv: faces were NOT checked
The size of the picture ON THE SLIDE/SHEET is deliberately not used: a chart drawn small can be a
high-resolution image full of numbers. Only the original pixels count.
"""
import argparse, glob, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, read_json, resolve, sha256, write_json
import pymupdf

pymupdf.TOOLS.mupdf_display_errors(False)

try:
    import cv2
    import numpy as np
    _CASCADE = cv2.CascadeClassifier(os.path.join(cv2.data.haarcascades, 'haarcascade_frontalface_default.xml'))
except Exception:
    cv2 = None


def pixels_and_colors(data):
    """(width, height, dominant colours) or (None, None, None) when the format cannot be decoded.
    Dominant colour = a 4-bit-per-channel colour bucket covering >= 1% of the pixels (image scaled to <= 128 px).
    Raw distinct colours are useless here: anti-aliased edges give a 2-colour logo hundreds of colours."""
    try:
        pix = pymupdf.Pixmap(data)
        w, h = pix.width, pix.height
        if pix.alpha:
            pix = pymupdf.Pixmap(pix, 0)
        if not pix.colorspace or pix.colorspace.n != 3:
            pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
        s = max(w, h)
        if s > 128:
            pix = pymupdf.Pixmap(pix, max(1, w * 128 // s), max(1, h * 128 // s), None)
    except Exception:
        return None, None, None
    n, b, cnt = pix.n, pix.samples, {}
    for i in range(0, len(b) - n + 1, n):
        k = (b[i] >> 4, b[i + 1] >> 4, b[i + 2] >> 4)
        cnt[k] = cnt.get(k, 0) + 1
    tot = sum(cnt.values()) or 1
    return w, h, sum(v / tot >= 0.01 for v in cnt.values())


def face_status(path):
    if cv2 is None:
        return 'unknown'
    img = cv2.imread(path, cv2.IMREAD_GRAYSCALE)
    if img is None:
        return 'unknown'
    faces = _CASCADE.detectMultiScale(img, scaleFactor=1.1, minNeighbors=6, minSize=(40, 40))
    return 'pii_person' if len(faces) else 'none'


def main():
    ap = argparse.ArgumentParser()
    add_common_args(ap)
    ap.add_argument('--icon-px', type=int)
    ap.add_argument('--few-colors', type=int)
    ap.add_argument('--few-colors-max-px', type=int)
    a = resolve(ap.parse_args(), 'icon_px', 'few_colors', 'few_colors_max_px')
    uniq = {}
    total = 0
    for rp in sorted(glob.glob(os.path.join(a.out, 'raw', '*.json'))):
        raw = read_json(rp)
        for im in raw['images']:
            total += 1
            path = os.path.join(a.out, im['file'])
            with open(path, 'rb') as f:
                data = f.read()
            h = sha256(data)
            place = {'source_code': raw['code'], 'part': im['part'], 'pos': im['pos'], 'file': im['file']}
            if h in uniq:
                uniq[h]['places'].append(place)
                continue
            w, ht, colors = pixels_and_colors(data)
            if w is None:
                status, why = 'needs_reading', f'{im["ext"]} not decodable by PyMuPDF; pixels unknown'
            elif max(w, ht) < a.icon_px:
                status, why = 'icon', f'long edge {max(w, ht)} px < {a.icon_px}'
            elif colors <= 1:
                status, why = 'icon', 'one colour (blank)'
            elif colors <= a.few_colors and max(w, ht) <= a.few_colors_max_px:
                status, why = 'icon', f'{colors} dominant colours <= {a.few_colors}, long edge {max(w, ht)} px'
            else:
                status, why = 'needs_reading', f'{w}x{ht} px, {colors} dominant colours'
            uniq[h] = {'hash': h, 'file': im['file'], 'ext': im['ext'], 'pixels': [w, ht] if w else None,
                       'colors': colors, 'status': status, 'reason': why, 'face': face_status(path),
                       'places': [place]}
    imgs = list(uniq.values())
    summary = {'placements': total, 'unique': len(imgs),
               'icon': sum(i['status'] == 'icon' for i in imgs),
               'needs_reading': sum(i['status'] == 'needs_reading' for i in imgs),
               'pii_person': sum(i['face'] == 'pii_person' for i in imgs),
               'face_check': 'opencv-haar' if cv2 is not None else 'unknown (opencv not installed: run setup_env.py --face)'}
    write_json(os.path.join(a.out, 'images.json'), {'summary': summary, 'images': imgs})
    print(f"images: {total} placements, {len(imgs)} unique, {summary['icon']} icon, "
          f"{summary['needs_reading']} needs_reading, {summary['pii_person']} pii_person; face check: {summary['face_check']}")


if __name__ == '__main__':
    main()
