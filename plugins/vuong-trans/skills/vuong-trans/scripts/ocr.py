"""OCR every image listed in IMGDIR/meta.json with an OCR engine of this machine; writes IMGDIR/ocr_<name>.json.

  python3 ocr.py IMGDIR [--langs ja,en] [--target vi|en|ja] [--keep keep.txt] [--project P] [--engine NAME]
Engine (ocr_engines.py, found at run time, all local, none downloads): Windows OCR, macOS Vision, Tesseract, then
EasyOCR — order $VTRANS_OCR_ENGINE or --engine. With no other engine, ocr.py re-runs itself in the EasyOCR venv of
setup_env.py ocr. Boxes are reliable location hints; recognized text is often wrong (vertical/small text) — overlay
agents must read the image themselves. Skips images already done, so it can be re-run after an interruption.
  --langs: languages of the SOURCE images (ja,en for Japanese decks; vi,en for Vietnamese; en for English).
  'src' flag per box = text still needs translation into --target (any source language); 'jp' kept for compatibility.
  IMGDIR/todo.json = images to give overlay agents: >= --min-src (default 2) 'src' boxes, OR one 'src' box that is a real
  label (>= 2 source-language letters — kana/kanji for ja — at conf >= 0.5). Duplicates (meta dup_of) are not OCR'd.
  Missing a picture with text leaves it untranslated, an extra one costs an agent a look: the gate errs on the extra.
  IMGDIR/skipped_k.png = thumbnails of every other image: the main session views them once and adds any image with text to
  todo.json. It catches images whose clearly visible text OCR did not recognise (vertical, stylised).
  --project P: pictures translated before in this project (same bytes, imgstore.py) get their overlay regions back as
  IMGDIR/<target>_<name>.json and need neither OCR nor an agent; pictures OCR'd before (same engine) re-use the boxes.
"""
import argparse, glob, json, os, re, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runlog import track
from langcheck import needs_translation, load_keep, worth_translating, sure_text
from contact import sheets
from common import vt_home, venv_python
import imgstore, ocr_engines

JP = re.compile(r'[぀-ヿ㐀-鿿ｦ-ﾟ]')


def flags(raw, target, keep):
    return [dict(l, jp=bool(JP.search(l['text'])), src=needs_translation(l['text'], target, keep)) for l in raw]


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('imgdir'); ap.add_argument('--langs', default='ja,en')
    ap.add_argument('--target', default='vi'); ap.add_argument('--keep'); ap.add_argument('--min-src', type=int, default=2)
    ap.add_argument('--project', help='re-use OCR boxes and translated overlays of pictures seen before in this project')
    ap.add_argument('--engine', help='OCR engine order, e.g. tesseract or easyocr (default $VTRANS_OCR_ENGINE, else all)')
    a = ap.parse_args()
    langs = a.langs.split(',')
    track(a.imgdir, 'ocr')
    D = a.imgdir
    keep = load_keep(a.keep) if a.keep else []
    src_lang = 'ja' if 'ja' in langs else 'en'
    worth = lambda lines: worth_translating(lines, a.min_src, src_lang)
    maybe = []

    def classify(name, lines):                 # sure text -> agents; OCR noise only -> one large sheet for a look
        if sure_text(lines, src_lang):
            todo.append(name)
        elif worth(lines):
            maybe.append(name)
    order = [x.strip() for x in (a.engine or os.environ.get('VTRANS_OCR_ENGINE') or '').split(',') if x.strip()]
    names = order + [n for n in ocr_engines.ENGINES if n not in order]    # stored boxes of any engine, preferred first
    meta = list(imgstore.meta_of(D).values())
    reused = set(imgstore.reuse_regions(a.project, a.target, D)) if a.project else set()
    todo, done, work, from_store = [], [], [], 0
    for m in meta:
        if m.get('dup_of') or m.get('missing') or m['name'] in reused:
            continue
        done.append(m['name'])
        out = os.path.join(D, f"ocr_{m['name']}.json")
        if not os.path.exists(out) and a.project and m.get('sha1'):
            raw = next((r for r in (imgstore.get_ocr(a.project, m['sha1'], n, a.langs) for n in names) if r is not None),
                       None)
            if raw is not None:
                with open(out, 'w', encoding='utf-8') as f:
                    json.dump(flags(raw, a.target, keep), f, ensure_ascii=False, indent=0)
                from_store += 1
        if os.path.exists(out):
            with open(out, encoding='utf-8') as f:
                classify(m['name'], json.load(f))
            continue
        work.append(m)
    if reused or from_store:
        print(f'project {a.project}: {len(reused)} picture(s) already translated (no OCR, no agent), '
              f'{from_store} OCR result(s) re-used')

    def finish(m, raw):
        lines = flags(raw, a.target, keep)
        out = os.path.join(D, f"ocr_{m['name']}.json")
        with open(out + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(lines, f, ensure_ascii=False, indent=0)
        os.replace(out + '.tmp', out)          # atomic: agents waiting on the file never see a partial one
        if a.project and m.get('sha1'):
            try:
                imgstore.put_ocr(a.project, m['sha1'], engine.name, a.langs, lines)
            except OSError:
                pass                           # read-only data folder: OCR again next time
        classify(m['name'], lines)
        print(m['name'], len(lines), 'boxes,', sum(l['src'] for l in lines), 'to translate', flush=True)

    engine = ocr_engines.find(langs, a.engine) if work else None    # looked for only when something must be read
    if work and engine is None:                # EasyOCR lives in its own venv: run this script there
        py = venv_python(vt_home('ocr'))
        if os.path.exists(py) and os.path.abspath(sys.executable) != os.path.abspath(py):
            sys.exit(subprocess.run([py, os.path.abspath(__file__), *sys.argv[1:]]).returncode)
        raise SystemExit('ocr.py: no OCR engine on this machine for ' + a.langs + ' - install Tesseract with its '
                         'jpn/vie/eng data, or run setup_env.py ocr (EasyOCR).')
    if work:
        engine.worth = lambda raw: worth(flags(raw, a.target, keep))
        print(f'OCR engine: {engine.name}', flush=True)
    for m in work:                             # one at a time: progress shows, an interruption loses one image
        p = os.path.join(D, m['name'] + '.png')
        finish(m, engine.read([p], langs)[p])
    order = [m['name'] for m in meta]
    todo.sort(key=order.index)
    with open(os.path.join(D, 'todo.json'), 'w', encoding='utf-8') as f:
        json.dump(todo, f, indent=0)
    skipped = [(n, os.path.join(D, n + '.png')) for n in done if n not in todo and n not in maybe]
    for old in glob.glob(os.path.join(D, 'skipped_*.png')) + glob.glob(os.path.join(D, 'maybe_*.png')):
        os.remove(old)
    maybe.sort(key=order.index)
    big = sheets([(n, os.path.join(D, n + '.png')) for n in maybe], os.path.join(D, 'maybe'), cell=512, cols=4, rows=3)
    pages = sheets(skipped, os.path.join(D, 'skipped'))
    print(f'OCR done; {len(todo)} image(s) with text to translate -> todo.json (give only these to overlay agents)'
          + (f'; {len(reused)} more already translated in project {a.project}' if reused else ''))
    if big:
        print(f'{len(maybe)} image(s) where OCR read only noise -> VIEW {", ".join(big)} (large tiles: labels in photos '
              f'are readable); add every image showing text to todo.json')
    if pages:
        print(f'{len(skipped)} image(s) left out -> VIEW {", ".join(pages)} once; add every image showing text to todo.json')


if __name__ == '__main__':
    main()
