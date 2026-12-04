#!/usr/bin/env python3
"""Check an intake package before it is handed over. Exit 0 = PASS, 1 = FAIL. Writes OUT/gate.json and
OUT/pii_person.json. Standard library only.

Usage: python3 gate.py [--out OUT] [--id-prefix SRC] [--config intake.config.json] <input file or folder> [...]

Checks (each FAIL is printed with what to fix):
  1. every input file was processed: each .xlsx/.pptx/.pdf/.docx (folders scanned recursively, Office lock files
     "~$*" ignored) has OUT/raw/<file code>.json; any other file type FAILs as "not processed"
  2. every input file gave at least one unit (text or picture): a file with 0 units FAILs by name (empty, unreadable,
     or read wrongly: open it and look)
  3. OUT/images.json and OUT/units.json exist and cover every raw file
  4. every unit has a unique ID of the form <prefix>-<code>-<part>-<n> and a non-empty position
  5. every image with status needs_reading has an entry in OUT/image_decisions.json:
       {"<image hash>": {"action": "read_by_human" | "read_by_model" | "ocr" | "skip",
                         "pii": true,             # optional: a person marks a private picture (e.g. a photo of a person)
                         "note": "what was found / why skipped"}}
  6. private pictures: every image whose decision has pii == true is listed in OUT/pii_person.json; such an image
     must not have action read_by_model. There is no automatic face detection: only the person reviewing marks pii
  7. every image decided "ocr" was read: it is in OUT/ocr.json (run ocr.py) and its lines are units of type
     ocr_text in units.json (ocr.py re-runs number.py). OCR that found no text is a warning: choose
     read_by_human or read_by_model for that picture
Warnings: PDF pages flagged needs_ocr (whole-page OCR is not run in this version); WMF/EMF pictures not turned into PNG (no
LibreOffice, or a sandbox: run read.py outside it).
"""
import argparse, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import SUPPORTED, add_common_args, file_code, read_json, resolve, write_json

ACTIONS = {'read_by_human', 'read_by_model', 'ocr', 'skip'}


def inputs(paths):
    for p in paths:
        if os.path.isdir(p):
            for d, _, fs in os.walk(p):
                for f in sorted(fs):
                    if not f.startswith('~$'):
                        yield os.path.join(d, f)
        else:
            yield p


def main():
    ap = argparse.ArgumentParser()
    add_common_args(ap)
    ap.add_argument('--id-prefix')
    ap.add_argument('inputs', nargs='+')
    a = resolve(ap.parse_args(), 'id_prefix')
    ID_RE = re.compile(r'^' + re.escape(a.id_prefix) + r'-[0-9a-f]{8}-[SLPD]\d{2,}-\d+(-T\d+)?$')
    fails, warns = [], []
    J = lambda n: os.path.join(a.out, n)

    # 1. inputs processed
    codes = set()
    n_in = 0
    for f in inputs(a.inputs):
        n_in += 1
        if not f.lower().endswith(SUPPORTED):
            fails.append(f'not processed (type not supported): {f}')
            continue
        c = file_code(f)
        codes.add(c)
        rp = J(os.path.join('raw', c + '.json'))
        if not os.path.exists(rp):
            fails.append(f'not processed: {f} (expected raw/{c}.json; run read.py)')
            continue
        raw = read_json(rp)
        if not raw['units'] and not raw['images']:
            why = '; '.join(raw.get('notes', [])) or 'no text and no picture found'
            fails.append(f'0 units: {f} ({why})')
        if raw.get('stats', {}).get('vector_unconverted'):
            warns.append(f"{f}: {raw['stats']['vector_unconverted']} WMF/EMF picture(s) not turned into PNG "
                         f"(see raw/{c}.json notes; re-run read.py where LibreOffice can start)")

    # 2. package files
    for n in ('images.json', 'units.json'):
        if not os.path.exists(J(n)):
            fails.append(f'{n} missing (run {"read.py" if n == "images.json" else "number.py"})')
    tri = read_json(J('images.json')) if os.path.exists(J('images.json')) else {'images': []}
    uj = read_json(J('units.json')) if os.path.exists(J('units.json')) else {'sources': [], 'units': []}
    raw_codes = {f[:-5] for f in os.listdir(J('raw'))} if os.path.isdir(J('raw')) else set()
    numbered = {s['code'] for s in uj['sources']}
    for c in sorted(raw_codes - numbered):
        fails.append(f'raw/{c}.json is not in units.json (re-run number.py)')

    # 3. IDs and positions
    seen = set()
    for u in uj['units']:
        uid = u.get('id')
        if not uid or not ID_RE.match(uid):
            fails.append(f'bad or missing ID: {uid!r} ({u.get("part")})')
        elif uid in seen:
            fails.append(f'duplicate ID: {uid}')
        seen.add(uid)
        if not u.get('pos'):
            fails.append(f'{uid}: no position')
        if u.get('type') == 'image' and u.get('status') == 'not_triaged':
            fails.append(f'{uid}: image not sorted (re-run read.py, then number.py)')

    # 4. needs_reading decisions
    dec = read_json(J('image_decisions.json')) if os.path.exists(J('image_decisions.json')) else {}
    pending = []
    pii = []
    for im in tri['images']:
        d = dec.get(im['hash'])
        if im['status'] == 'needs_reading':
            if not d or d.get('action') not in ACTIONS:
                pending.append(im)
        if d and d.get('pii') is True:
            pii.append({'hash': im['hash'], 'file': im['file'],
                        'places': [f"{p['source_code']} {p['part']}" for p in im['places']]})
            if d and d.get('action') == 'read_by_model':
                fails.append(f'{im["file"]}: marked pii, must never be sent to a model (action read_by_model)')
    if pending:
        fails.append(f'{len(pending)} needs_reading image(s) without a decision in image_decisions.json, '
                     f'first: ' + ', '.join(i['file'] for i in pending[:5]))

    # 7. OCR done for every "ocr" decision
    ocr = read_json(J('ocr.json')).get('images', {}) if os.path.exists(J('ocr.json')) else {}
    by_hash = {i['hash']: i for i in tri['images']}
    want = [h for h, d in dec.items() if isinstance(d, dict) and d.get('action') == 'ocr' and h in by_hash]
    not_read = [h for h in want if h not in ocr]
    if not_read:
        fails.append(f'{len(not_read)} image(s) decided ocr but not read yet (run ocr.py), first: '
                     + ', '.join(by_hash[h]['file'] for h in not_read[:5]))
    in_units = {u.get('image_hash') for u in uj['units'] if u.get('type') == 'ocr_text'}
    for h in want:
        if h in ocr and ocr[h]['lines'] and h not in in_units:
            fails.append(f'{by_hash[h]["file"]}: OCR text not in units.json (re-run number.py)')
        elif h in ocr and not ocr[h]['lines']:
            warns.append(f'{by_hash[h]["file"]}: OCR found no text; choose read_by_human or read_by_model')
    n_ocr = sum(u.get('type') == 'ocr_text' for u in uj['units'])

    # 5. pii list
    write_json(J('pii_person.json'), pii)
    for s in uj['sources']:
        for p in s.get('pages', []):
            if 'needs_ocr' in p['flags']:
                warns.append(f"{s['code']} page {p['page']}: no text layer, needs OCR (not run)")

    result = {'result': 'FAIL' if fails else 'PASS', 'inputs': n_in, 'sources': len(uj['sources']),
              'units': len(uj['units']), 'images_unique': len(tri['images']),
              'needs_reading': sum(i['status'] == 'needs_reading' for i in tri['images']),
              'needs_reading_without_decision': len(pending), 'pii_person': len(pii),
              'ocr_images': len(want), 'ocr_lines': n_ocr,
              'fails': fails, 'warnings': warns}
    write_json(J('gate.json'), result)
    for w in warns:
        print('WARN', w)
    for f in fails:
        print('FAIL', f)
    print(f"{result['result']}: {n_in} input file(s), {result['units']} units, {result['images_unique']} unique images, "
          f"{result['needs_reading']} needs_reading ({len(pending)} without decision), {len(pii)} pii_person, "
          f"{len(want)} OCR picture(s) / {n_ocr} OCR line(s)")
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
