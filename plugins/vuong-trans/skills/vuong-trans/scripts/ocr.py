"""OCR every image listed in IMGDIR/meta.json with easyocr (ja+en); writes IMGDIR/ocr_<name>.json.

Boxes are reliable location hints; recognized text is often wrong (vertical/small text) — overlay agents
must read the image themselves. Skips images already done, so it can be re-run after an interruption.
Run with the venv python printed by `setup_env.py ocr` ($OCRPY):
  $OCRPY ocr.py IMGDIR [--langs ja,en] [--target vi|en|ja] [--keep keep.txt] [--project P]
  --langs: easyocr languages of the SOURCE images (ja,en for Japanese decks; vi,en for Vietnamese; en for English).
  'src' flag per box = text still needs translation into --target (any source language); 'jp' kept for compatibility.
  IMGDIR/todo.json = images to give overlay agents: >= --min-src (default 2) 'src' boxes, OR one 'src' box that is a real
  label (>= 2 source-language letters — kana/kanji for ja — at conf >= 0.5). Duplicates (meta dup_of) are not OCR'd.
  IMGDIR/skipped_k.png = thumbnails of every other image: the main session views them once and adds any image with text to
  todo.json. It catches images whose clearly visible text OCR did not recognise (vertical, stylised); thumbnails are too
  small for tiny text — that is covered by the full-detail pass below.
  Speed: fast pass at the image's own size capped at 1600 px (mag_ratio 1); an image larger than that which the fast pass
  would leave out is read again at full detail (mag_ratio 2, the old setting), because shrinking can lose tiny text.
  Images given to agents need no second pass: the agent reads the image itself.
  --project P: pictures translated before in this project (same bytes, imgstore.py) get their overlay regions back as
  IMGDIR/<target>_<name>.json and need neither OCR nor an agent; pictures OCR'd before re-use the stored boxes.
"""
import argparse, glob, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runlog import track
from langcheck import needs_translation, load_keep, worth_translating
from contact import sheets
from common import on_white, vt_home
import imgstore

JP = re.compile(r'[぀-ヿ㐀-鿿ｦ-ﾟ]')
FAST = 1600
W = {}                                   # reader, target, keep, min_src, source language


def init(langs, target, keep, min_src):
    """The easyocr reader. torch keeps its default thread count (= physical cores): every logical core made it 2x
    slower, and 2-3 reader processes side by side gained 11 % at best (sample deck: 113 s / 101 s / 154 s)."""
    import easyocr
    m = os.path.join(vt_home('ocr'), 'models')      # same folder setup_env.py ocr downloaded the models into
    # download_enabled=False: no network while translating — models come only from setup_env.py ocr
    try:
        reader = easyocr.Reader(langs.split(','), gpu=False, model_storage_directory=m,
                                user_network_directory=m + '/user', verbose=False, download_enabled=False)
    except FileNotFoundError as e:
        raise SystemExit(f'ocr.py: OCR models missing ({e}). Run setup_env.py ocr once; ocr.py never downloads.')
    W.update(reader=reader,
             target=target, keep=keep, min_src=min_src, src_lang='ja' if 'ja' in langs.split(',') else 'en')


def flags(raw):
    return [dict(l, jp=bool(JP.search(l['text'])), src=needs_translation(l['text'], W['target'], W['keep'])) for l in raw]


def read(path, **kw):
    import numpy as np
    from PIL import Image
    img = np.array(on_white(Image.open(path)))            # transparent icons would read as black
    raw = []
    for box, text, conf in W['reader'].readtext(img, text_threshold=0.5, low_text=0.3, **kw):
        xs, ys = [p[0] for p in box], [p[1] for p in box]
        raw.append({'box': [int(min(xs)), int(min(ys)), int(max(xs)), int(max(ys))], 'text': text,
                    'conf': round(float(conf), 2)})
    return flags(raw)


def ocr_one(path):
    """(lines, re-read at full detail?) for one image."""
    from PIL import Image
    lines = read(path, mag_ratio=1, canvas_size=FAST)
    if not worth_translating(lines, W['min_src'], W['src_lang']) and max(Image.open(path).size) > FAST:
        # the fast pass shrank this image: tiny text may have vanished -> read it again at full detail before leaving it out
        return read(path, mag_ratio=2), True
    return lines, False


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('imgdir'); ap.add_argument('--langs', default='ja,en')
    ap.add_argument('--target', default='vi'); ap.add_argument('--keep'); ap.add_argument('--min-src', type=int, default=2)
    ap.add_argument('--project', help='re-use OCR boxes and translated overlays of pictures seen before in this project')
    a = ap.parse_args()
    track(a.imgdir, 'ocr')
    D = a.imgdir
    keep = load_keep(a.keep) if a.keep else []
    W.update(target=a.target, keep=keep, min_src=a.min_src, src_lang='ja' if 'ja' in a.langs.split(',') else 'en')
    meta = list(imgstore.meta_of(D).values())
    reused = set(imgstore.reuse_regions(a.project, a.target, D)) if a.project else set()
    todo, done, work, from_store = [], [], [], 0
    for m in meta:
        if m.get('dup_of') or m.get('missing') or m['name'] in reused:
            continue
        done.append(m['name'])
        out = os.path.join(D, f"ocr_{m['name']}.json")
        if not os.path.exists(out) and a.project and m.get('sha1'):
            raw = imgstore.get_ocr(a.project, m['sha1'], a.langs)
            if raw is not None:
                json.dump(flags(raw), open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
                from_store += 1
        if os.path.exists(out):
            if worth_translating(json.load(open(out, encoding='utf-8')), a.min_src, W['src_lang']):
                todo.append(m['name'])
            continue
        work.append(m)
    if reused or from_store:
        print(f'project {a.project}: {len(reused)} picture(s) already translated (no OCR, no agent), '
              f'{from_store} OCR result(s) re-used')

    def finish(m, lines, fine):
        out = os.path.join(D, f"ocr_{m['name']}.json")
        json.dump(lines, open(out + '.tmp', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
        os.replace(out + '.tmp', out)          # atomic: agents waiting on the file never see a partial one
        if a.project and m.get('sha1'):
            try:
                imgstore.put_ocr(a.project, m['sha1'], a.langs, lines)
            except OSError:
                pass                           # read-only data folder: OCR again next time
        if worth_translating(lines, a.min_src, W['src_lang']):
            todo.append(m['name'])
        print(m['name'], len(lines), 'boxes,', sum(l['src'] for l in lines), 'to translate'
              + (' (re-read at full detail)' if fine else ''), flush=True)

    if work:
        init(a.langs, a.target, keep, a.min_src)
        for m in work:
            finish(m, *ocr_one(os.path.join(D, m['name'] + '.png')))
    order = [m['name'] for m in meta]
    todo.sort(key=order.index)
    json.dump(todo, open(os.path.join(D, 'todo.json'), 'w', encoding='utf-8'), indent=0)
    skipped = [(n, os.path.join(D, n + '.png')) for n in done if n not in todo]
    for old in glob.glob(os.path.join(D, 'skipped_*.png')):
        os.remove(old)
    pages = sheets(skipped, os.path.join(D, 'skipped'))
    print(f'OCR done; {len(todo)} image(s) with text to translate -> todo.json (give only these to overlay agents)'
          + (f'; {len(reused)} more already translated in project {a.project}' if reused else ''))
    if pages:
        print(f'{len(skipped)} image(s) left out -> VIEW {", ".join(pages)} once; add every image showing text to todo.json')


if __name__ == '__main__':
    main()
