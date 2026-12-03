#!/usr/bin/env python3
"""Step 4: OCR the pictures a person decided "ocr" (OUT/image_decisions.json), on this machine only, then re-number so
the text read becomes units with IDs. Nothing is sent anywhere, no model.

Usage: python3 ocr.py [--out OUT] [--config intake.config.json] [--ocr-langs ja,en] [--engine tesseract,...]
       (standard library only with Tesseract / Windows / macOS OCR; EasyOCR needs the venv of docread_env.py ocr)

Writes OUT/ocr.json:
  {"langs": [...], "images": {"<image hash>": {"file": "images/...", "engine": "tesseract", "version": "5.3.4",
                                               "lines": [{"box": [x0, y0, x1, y1], "text": "...", "conf": 0.93}]}}}
then runs number.py: each line becomes a unit of type "ocr_text", ID <ID of the picture's first place>-T<n>, with
pos {"image": <that ID>, "box": [...]} (pixels of the picture). IDs of the other units do not change.
Only pictures decided "ocr" are kept in ocr.json: a decision changed away from "ocr" drops its lines on the next run.
Engines (first available wins): $DOCREAD_OCR_ENGINE / --engine, default windows,macos,tesseract,easyocr
(_shared/ocr_engines.py). Results are cached per picture content in ~/.vuong-docread/cache/ocr (_shared/ocr_cache.py).
Exit 1 when a picture must be read and no engine is found (the message says what to install).
"""
import argparse, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, read_json, resolve, write_json
import ocr_cache, ocr_engines  # noqa: E402  (_shared/, put on sys.path by common)


def main():
    ap = argparse.ArgumentParser()
    add_common_args(ap)
    ap.add_argument('--ocr-langs', help='source languages, comma list (default "ocr_langs" in the config: ja,en)')
    ap.add_argument('--engine', help='engine order, comma list (default $DOCREAD_OCR_ENGINE or windows,macos,'
                                     'tesseract,easyocr)')
    a = resolve(ap.parse_args(), 'ocr_langs')
    langs = [x.strip() for x in a.ocr_langs.split(',') if x.strip()]
    J = lambda n: os.path.join(a.out, n)
    images = {im['hash']: im for im in read_json(J('images.json'))['images']}
    dec = read_json(J('image_decisions.json')) if os.path.exists(J('image_decisions.json')) else {}
    want = sorted(h for h, d in dec.items() if isinstance(d, dict) and d.get('action') == 'ocr' and h in images)
    old = read_json(J('ocr.json')) if os.path.exists(J('ocr.json')) else {}
    keep = old.get('images', {}) if old.get('langs') == langs else {}
    todo = [h for h in want if h not in keep]
    engine = None
    if todo:
        engine = ocr_engines.find(langs, a.engine)
        if engine is None:
            raise SystemExit(f'{len(todo)} picture(s) decided "ocr" but no OCR engine for {",".join(langs)} on this '
                             'machine: install Tesseract with the language data (apt install tesseract-ocr '
                             'tesseract-ocr-jpn ...; Windows/macOS: the Tesseract installer or brew), or choose '
                             'read_by_human / read_by_model for these pictures on the review page.')
    out = {}
    for h in want:
        if h in keep:
            out[h] = keep[h]
            continue
        im = images[h]
        rel = im.get('png') or im['file']             # a WMF/EMF picture is read from its PNG
        lines = engine.read_image(J(rel), langs)
        out[h] = {'file': rel, 'engine': engine.name, 'version': engine.version(),
                  'lines': [{'box': [int(v) for v in ln['box']], 'text': ln['text'].strip(),
                             'conf': round(float(ln.get('conf', 0)), 3)} for ln in lines if ln['text'].strip()]}
    write_json(J('ocr.json'), {'langs': langs, 'images': out})
    n_lines = sum(len(v['lines']) for v in out.values())
    empty = [h for h, v in out.items() if not v['lines']]
    print(f'ocr.json: {len(out)} picture(s), {n_lines} line(s) of text'
          + (f' ({len(todo)} read now with {engine.name} {engine.version()})' if todo else ' (nothing new to read)'))
    if ocr_cache.hits:
        print(f'{ocr_cache.hits} result(s) from the shared OCR cache ({ocr_cache.root()})')
    if ocr_cache.write_failed:
        print(f'OCR cache not written ({ocr_cache.write_failed}): these pictures are read again next time')
    for h in empty:
        print(f'no text found in {out[h]["file"]}: choose read_by_human or read_by_model for it on the review page')
    sys.stdout.flush()
    cmd = [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'number.py'), '--out', a.out]
    if a.config:
        cmd += ['--config', a.config]
    sys.exit(subprocess.run(cmd).returncode)


if __name__ == '__main__':
    main()
