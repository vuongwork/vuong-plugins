#!/usr/bin/env python3
"""Machine check of a translated deck as it really renders: text drawn over other text, text off the slide.

Needs LibreOffice and poppler's pdftotext (no venv):
  python3 check_render.py OUT.pptx|OUT.pdf [--json report.json] [--work $W]
  To check one slide while fixing it: slide_subset.py OUT.pptx ONE.pptx --slides 5, then check ONE.pptx (~3 s, not ~25 s).
A .pptx is converted with LibreOffice first (same renderer as the visual check). For every page, every pair of words
from different text lines whose boxes overlap by more than 25 % of the smaller box — or by more than 1 pt at all when
they belong to two different text frames — is a COLLISION; a word outside the page is OFF. These are what a reader sees as "text running into other text" — the overflow estimate in apply_pptx.py
only predicts them. Text over pictures / shape borders is not detected (look at the render for those).
"""
import argparse, html, json, os, re, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runlog import track, file_id


def lo_profile():
    """A LibreOffice profile of this thread's own: several renders can run at once (fit_render --jobs), and a render
    does not fail while the user has LibreOffice open on the default profile."""
    import atexit, glob, pathlib, shutil, threading
    base = os.path.join(tempfile.gettempdir(), f'vt_lo_{os.getpid()}_')
    if not _profiles:                    # removed when the script ends
        _profiles.append(base)
        atexit.register(lambda: [shutil.rmtree(d, ignore_errors=True) for d in glob.glob(base + '*')])
    return pathlib.Path(base + str(threading.get_ident())).as_uri()


_profiles = []


def to_pdf(path):
    if path.lower().endswith('.pdf'):
        return path
    out = tempfile.mkdtemp(prefix='vt_render_')
    exe = 'soffice' if os.name != 'nt' else 'soffice.exe'
    subprocess.run([exe, f'-env:UserInstallation={lo_profile()}', '--headless', '--norestore', '--convert-to', 'pdf',
                    '--outdir', out, path], check=True, capture_output=True, timeout=600)
    return os.path.join(out, os.path.splitext(os.path.basename(path))[0] + '.pdf')


def pages(pdf):
    """[(width, height, [(x0, y0, x1, y1, text, line_id, block_id)])] from `pdftotext -bbox-layout`. A block is one
    text frame as poppler groups it: a title and its subtitle are two blocks."""
    out = subprocess.run(['pdftotext', '-bbox-layout', pdf, '-'], capture_output=True, check=True).stdout.decode('utf-8')
    res = []
    for pg in re.finditer(r'<page width="([\d.]+)" height="([\d.]+)">(.*?)</page>', out, re.S):
        words, li = [], 0
        for bi, block in enumerate(re.finditer(r'<block[^>]*>(.*?)</block>', pg.group(3), re.S)):
            for line in re.finditer(r'<line[^>]*>(.*?)</line>', block.group(1), re.S):
                for w in re.finditer(r'<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">(.*?)</word>',
                                     line.group(1)):
                    words.append((*map(float, w.groups()[:4]), html.unescape(w.group(5)), li, bi))
                li += 1
        res.append((float(pg.group(1)), float(pg.group(2)), words))
    return res


def problems(pdf):
    res = []
    for pno, (pw, ph, words) in enumerate(pages(pdf), 1):
        for w in words:
            if w[0] < -1 or w[2] > pw + 1 or w[1] < -1 or w[3] > ph + 1:
                box = [round(v, 1) for v in w[:4]]
                res.append({'page': pno, 'kind': 'OFF', 'text': w[4], 'a': box, 'b': box})
        # glyph boxes include line padding: keep the middle 80 % of the height (60 % missed a 2-line title sitting on
        # its subtitle); symbol-only words (◼, ●, →) are markers
        words = sorted(((w[0], w[1] + (w[3] - w[1]) * .1, w[2], w[3] - (w[3] - w[1]) * .1, w[4], w[5], w[6]) for w in words
                        if re.search(r'[\w぀-ヿ㐀-鿿]', w[4])), key=lambda w: w[1])
        seen = set()
        for i, a in enumerate(words):
            for b in words[i + 1:]:
                if b[1] >= a[3]:
                    break                        # sorted by top: no later word can overlap a vertically
                if a[5] == b[5]:
                    continue                     # same line
                ix = min(a[2], b[2]) - max(a[0], b[0])
                iy = min(a[3], b[3]) - max(a[1], b[1])
                if ix <= 0 or iy <= 0:
                    continue
                small = min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1])) or 1
                # lines of one text frame may sit close (tight line spacing); text of two frames must not touch at
                # all: a descender of a title's 2nd line on the accents of the subtitle is ~13 % of the box, > 1 pt
                if ix * iy / small > 0.25 or (a[6] != b[6] and iy > 1 and ix > 2):
                    key = (pno, a[5], b[5])
                    if key not in seen:
                        seen.add(key)
                        res.append({'page': pno, 'kind': 'COLLISION', 'text': f'{a[4]} / {b[4]}',
                                    'a': [round(v, 1) for v in a[:4]], 'b': [round(v, 1) for v in b[:4]]})
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('file')
    ap.add_argument('--json')
    ap.add_argument('--work', help='work dir: run time is logged there (never next to the output)')
    a = ap.parse_args()
    info = track(a.work, 'check_render') if a.work else {}
    res = problems(to_pdf(a.file))
    if a.work:
        info.update(input=file_id(a.file), result=f"{len(res)} issue(s) on {len({r['page'] for r in res})} slide(s)")
    pages = sorted({r['page'] for r in res})
    print(f"render check: {sum(r['kind'] == 'COLLISION' for r in res)} text collision(s), "
          f"{sum(r['kind'] == 'OFF' for r in res)} word(s) off the slide, on {len(pages)} slide(s): {pages}")
    for r in res[:60]:
        print(f"   {r['kind']:9} slide {r['page']}: {r['text'][:80]}")
    if a.json:
        json.dump(res, open(a.json, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
