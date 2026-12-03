# GENERATED from shared/docread/ocr_cache.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/ocr_cache.py, then run that script.
"""Cache of image-reading results (OCR boxes; later a model's reading), shared by every plugin that carries this code.

  <home>/cache/ocr/<sha256[:2]>/<sha256>/<engine>-<version>_<langs>.json     [{box, text, conf}] as the engine gave it
home = $DOCREAD_HOME, else ~/.vuong-docread. sha256 = of the image file the engine reads, so the same picture in another
document, another plugin or another project is read once. The engine version is part of the name: an upgraded engine
reads again. $DOCREAD_CACHE=off turns the cache off (nothing read, nothing written).

The cache holds the text read from the user's pictures: it stays on this machine; delete <home>/cache to clear it.
A folder that cannot be written (Claude Code sandbox) only means nothing is cached: `write_failed` says so.
"""
import json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from docread_common import home, file_sha256

write_failed = None          # the error of the first write that failed, if any
hits = 0                     # results served from the cache in this process


def enabled():
    return os.environ.get('DOCREAD_CACHE', '').lower() not in ('off', '0', 'no', 'false')


def root():
    return os.path.join(home(), 'cache', 'ocr')


def _safe(s):
    return re.sub(r'[^A-Za-z0-9.+-]', '_', str(s)) or 'unknown'


def _langs(langs):
    return '+'.join(sorted(langs.split(',') if isinstance(langs, str) else langs))


def path_of(digest, engine, version, langs):
    return os.path.join(root(), digest[:2], digest, f'{_safe(engine)}-{_safe(version)}_{_langs(langs)}.json')


def get(image, engine, version, langs):
    """Stored result for this image file, or None."""
    if not enabled():
        return None
    try:
        with open(path_of(file_sha256(image), engine, version, langs), encoding='utf-8') as f:
            return json.load(f)
    except (OSError, ValueError):
        return None


def put(image, engine, version, langs, lines):
    global write_failed
    if not enabled():
        return
    p = path_of(file_sha256(image), engine, version, langs)
    try:
        os.makedirs(os.path.dirname(p), exist_ok=True)
        with open(p + '.tmp', 'w', encoding='utf-8') as f:
            json.dump(lines, f, ensure_ascii=False, indent=0)
        os.replace(p + '.tmp', p)
    except OSError as e:
        write_failed = write_failed or f'{root()}: {e.strerror}'


def cached(image, engine, version, langs, compute):
    """compute() once per (image content, engine, version, languages); later calls get the stored result."""
    global hits
    got = get(image, engine, version, langs)
    if got is not None:
        hits += 1
        return got
    lines = compute()
    put(image, engine, version, langs, lines)
    return lines
