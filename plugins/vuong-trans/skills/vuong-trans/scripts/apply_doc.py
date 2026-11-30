"""Write translations into a .docx (zip XML edited in place, docx_text.py) or a .txt / .md / .csv (plain_text.py).

Usage: apply_doc.py SRC --maps "GLOB" --out OUT --target {vi,en,ja} [--keep keep.txt] [--report check.json]
                    [--images IMGDIR]
  --images  docx: swap in the overlaid pictures of IMGDIR (media.py; same name and format as the original part).
Prints LEFT (source-language script still there) and REVIEW (unchanged, non-target words) like apply_pptx.py.
Word lays the text out again when it opens the file, so nothing is fitted; check long table cells in Word.
"""
import argparse, glob, json, os, re, sys, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runlog import track
from langcheck import load_keep, verdict
import common  # noqa: F401  (UTF-8 stdout on Windows)
import docx_text, formats, media, plain_text


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('--maps', required=True); ap.add_argument('--out', required=True)
    ap.add_argument('--target', choices=['vi', 'en', 'ja']); ap.add_argument('--keep'); ap.add_argument('--report')
    ap.add_argument('--images')
    a = ap.parse_args()
    k = formats.kind(a.src, allow={'docx', 'text'})
    track(os.path.dirname(os.path.abspath(a.maps)), 'apply_doc')
    keep = load_keep(a.keep) if a.keep else []
    tmap = {}
    for f in sorted(glob.glob(a.maps)):
        tmap.update(json.load(open(f, encoding='utf-8')))
    left, review = [], []

    def tr(text):
        new = tmap.get(text)
        v = verdict(text, new, a.target, keep)
        if v:
            (left if v == 'left' else review).append(text if new is None else new)
        return new

    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    note = ''
    if k == 'text':
        enc = plain_text.write(a.src, tr, a.out)
        note = f'  encoding: {enc}'
    else:
        zin = zipfile.ZipFile(a.src)
        parts = {i.filename: zin.read(i.filename) for i in zin.infolist() if not i.filename.endswith('/')}
        parts.update(docx_text.translate_parts(zin, tr))
        swapped = media.swap(parts, a.images) if a.images else 0
        with zipfile.ZipFile(a.out, 'w', zipfile.ZIP_DEFLATED) as zout:
            for i in zin.infolist():                         # same order as the source; no directory entries
                if not i.filename.endswith('/'):
                    zout.writestr(i, parts[i.filename])
        skipped = sorted({re.sub(r'\d*\.xml$', '', n) for n in parts if re.match(r'word/(charts|diagrams)/', n)})
        note = f'  pictures swapped: {swapped}' + (f'\n  NOT translated (charts / SmartArt): {skipped}' if skipped else '')
    left[:] = list(dict.fromkeys(left)); review[:] = list(dict.fromkeys(review))
    print(f'{a.out}\n  leftover source-language strings: {len(left)}; unchanged non-target strings to review: '
          f'{len(review)}\n{note}')
    for t in left[:20]:
        print('   LEFT  ', t[:90])
    for t in review[:40]:
        print('   REVIEW', t[:90])
    if a.report:
        json.dump({'left': left, 'review': review}, open(a.report, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
