"""Per-project store of image work, keyed by the picture's content (sha1 of its bytes in the deck, = meta.json 'sha1').

  <project>/images/<sha1[:2]>/<sha1>/<target>.json      overlay regions the agent wrote (overlay.py input)
  <project>/images/<sha1[:2]>/<sha1>/ocr_<engine>_<langs>.json   OCR boxes {box, text, conf} stored by vuong-trans before
                                                        the shared cache; new OCR results go there (_shared/ocr_cache.py)
                                                        and these are only read (get_ocr), so older projects keep them

The next version of a deck usually repeats most pictures: ocr.py --project re-uses the regions, so a repeated picture
costs no OCR and no agent; overlay.py re-draws it from the stored regions. Regions are saved with the translation memory
(tm.py save --work), i.e. only after the user accepted the result.
"""
import json, os, shutil, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import project_dir


def _dir(project, sha1):
    return os.path.join(project_dir(project), 'images', sha1[:2], sha1)


def _read(p):
    try:
        with open(p, encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def _write(p, data):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p + '.tmp', 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=0)
    os.replace(p + '.tmp', p)


def _langs(langs):
    return '+'.join(sorted(langs.split(',') if isinstance(langs, str) else langs))


def get_ocr(project, sha1, engine, langs):
    return _read(os.path.join(_dir(project, sha1), f'ocr_{engine}_{_langs(langs)}.json'))


def put_ocr(project, sha1, engine, langs, lines):
    """The layout older vuong-trans versions wrote OCR boxes in (without the per-run flags; one file per engine). ocr.py
    no longer writes it; kept so a test can build an older project folder."""
    _write(os.path.join(_dir(project, sha1), f'ocr_{engine}_{_langs(langs)}.json'),
           [{k: l[k] for k in ('box', 'text', 'conf')} for l in lines])


def meta_of(imgdir):
    with open(os.path.join(imgdir, 'meta.json'), encoding='utf-8') as f:
        return {m['name']: m for m in json.load(f)}


def reuse_regions(project, target, imgdir):
    """Copy stored overlay regions into imgdir as <target>_<name>.json for every picture translated before (never
    overwrites one already there). Returns the names now covered without an agent."""
    out = []
    for name, m in meta_of(imgdir).items():
        if m.get('dup_of') or not m.get('sha1'):
            continue
        dst = os.path.join(imgdir, f'{target}_{name}.json')
        src = os.path.join(_dir(project, m['sha1']), f'{target}.json')
        if os.path.exists(dst):
            out.append(name)
        elif os.path.exists(src):
            shutil.copyfile(src, dst)
            out.append(name)
    return out


def save_regions(project, target, imgdir):
    """Store every <target>_<name>.json of imgdir under its picture's sha1. Returns how many were stored."""
    n = 0
    for name, m in meta_of(imgdir).items():
        src = os.path.join(imgdir, f'{target}_{name}.json')
        if m.get('sha1') and os.path.exists(src):
            dst = os.path.join(_dir(project, m['sha1']), f'{target}.json')
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.copyfile(src, dst)
            n += 1
    return n
