#!/usr/bin/env python3
"""Check an intake package before it is handed over. Exit 0 = PASS, 1 = FAIL. Writes OUT/gate.json and
OUT/pii_person.json. Standard library only.

Usage: python3 gate.py [--out OUT] [--id-prefix SRC] [--config intake.config.json] <input file or folder> [...]

Checks (each FAIL is printed with what to fix):
  1. every input file was processed: each .xlsx/.pptx/.pdf (folders scanned recursively, Office lock files
     "~$*" ignored) has OUT/raw/<file code>.json; any other file type FAILs as "not processed"
  2. OUT/images.json and OUT/units.json exist and cover every raw file
  3. every unit has a unique ID of the form <prefix>-<code>-<part>-<n> and a non-empty position
  4. every image with status needs_reading has an entry in OUT/image_decisions.json:
       {"<image hash>": {"action": "read_by_human" | "read_by_model" | "ocr" | "skip",
                         "pii": true | false,     # required when the face check is "unknown"
                         "note": "what was found / why skipped"}}
  5. person photos: every image with face == pii_person, or decision pii == true, is listed in
     OUT/pii_person.json; such an image must not have action read_by_model
PDF pages flagged needs_ocr are listed as warnings (OCR is out of scope in this version).
"""
import argparse, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, file_code, read_json, resolve, write_json

SUPPORTED = ('.xlsx', '.pptx', '.pdf')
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
    ID_RE = re.compile(r'^' + re.escape(a.id_prefix) + r'-[0-9a-f]{8}-[SLP]\d{2,}-\d+$')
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
        if not os.path.exists(J(os.path.join('raw', c + '.json'))):
            fails.append(f'not processed: {f} (expected raw/{c}.json; run the reader)')

    # 2. package files
    for n in ('images.json', 'units.json'):
        if not os.path.exists(J(n)):
            fails.append(f'{n} missing (run {"triage.py" if n == "images.json" else "number.py"})')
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
            fails.append(f'{uid}: image not triaged (re-run triage.py, then number.py)')

    # 4. needs_reading decisions
    dec = read_json(J('image_decisions.json')) if os.path.exists(J('image_decisions.json')) else {}
    pending = []
    pii = []
    for im in tri['images']:
        d = dec.get(im['hash'])
        if im['status'] == 'needs_reading':
            if not d or d.get('action') not in ACTIONS:
                pending.append(im)
            elif im['face'] == 'unknown' and not isinstance(d.get('pii'), bool):
                fails.append(f'{im["file"]}: face check unknown, decision must say "pii": true/false')
        is_pii = im['face'] == 'pii_person' or bool(d and d.get('pii') is True)
        if is_pii:
            pii.append({'hash': im['hash'], 'file': im['file'],
                        'places': [f"{p['source_code']} {p['part']}" for p in im['places']],
                        'source_of_flag': 'face detection' if im['face'] == 'pii_person' else 'human decision'})
            if d and d.get('action') == 'read_by_model':
                fails.append(f'{im["file"]}: person photo must never be sent to a model (action read_by_model)')
    if pending:
        fails.append(f'{len(pending)} needs_reading image(s) without a decision in image_decisions.json, '
                     f'first: ' + ', '.join(i['file'] for i in pending[:5]))

    # 5. pii list
    write_json(J('pii_person.json'), pii)
    face_unknown = sum(i['face'] == 'unknown' for i in tri['images'])
    if face_unknown:
        warns.append(f'{face_unknown} image(s) not checked for faces (OpenCV not installed); '
                     f'pii for needs_reading images comes from the human decision only')
    for s in uj['sources']:
        for p in s.get('pages', []):
            if 'needs_ocr' in p['flags']:
                warns.append(f"{s['code']} page {p['page']}: no text layer, needs OCR (not run)")

    result = {'result': 'FAIL' if fails else 'PASS', 'inputs': n_in, 'sources': len(uj['sources']),
              'units': len(uj['units']), 'images_unique': len(tri['images']),
              'needs_reading': sum(i['status'] == 'needs_reading' for i in tri['images']),
              'needs_reading_without_decision': len(pending), 'pii_person': len(pii),
              'fails': fails, 'warnings': warns}
    write_json(J('gate.json'), result)
    for w in warns:
        print('WARN', w)
    for f in fails:
        print('FAIL', f)
    print(f"{result['result']}: {n_in} input file(s), {result['units']} units, {result['images_unique']} unique images, "
          f"{result['needs_reading']} needs_reading ({len(pending)} without decision), {len(pii)} pii_person")
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
