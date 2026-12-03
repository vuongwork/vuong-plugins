"""Helpers shared by every vuong-intake script (Linux, macOS, Windows). Standard library only.

- Importing this module puts _shared/ on sys.path: the document-reading code, a copy of shared/docread of the
  vuong-plugins repo made by tools/sync-shared.py (the same code vuong-trans reads files with). Importing
  docread_common switches stdout/stderr to UTF-8 so Japanese text prints on a Windows console.
- intake_home(): $VINTAKE_HOME, a venv folder the user chose; else None and the shared venvs are used
  (_shared/docread_env.py: ~/.vuong-docread/env/<hash>).
- file_code(path): stable 8-hex code from the file CONTENT. IDs use it instead of the file name,
  because customer file names often contain customer names.

Package layout under OUT (the --out folder every script takes):
    OUT/raw/<code>.json        one per source file (read.py)
    OUT/images/<code>/...      exported image files; a WMF/EMF picture also as <name>.png when it could be converted
    OUT/images.json            read.py: every unique image, sorted (icon / needs_reading)
    OUT/units.json             number.py
    OUT/image_decisions.json   written by the agent/human: what was done with each needs_reading image
    OUT/ocr.json               ocr.py: text read from the pictures decided "ocr"
    OUT/gate.json              gate.py
"""
import hashlib, json, os, sys, tempfile

_SHARED = os.path.join(os.path.dirname(os.path.abspath(__file__)), '_shared')
if _SHARED not in sys.path:
    sys.path.insert(0, _SHARED)
import docread_common  # noqa: E402,F401  (UTF-8 stdout on import)

SUPPORTED = ('.xlsx', '.pptx', '.pdf', '.docx')


def intake_home():
    """$VINTAKE_HOME (venvs in a folder of the user's choice), else None."""
    return os.environ.get('VINTAKE_HOME') or None


def fallback_home():
    """Where setup_env.py builds the venv when ~/.vuong-docread cannot be written (sandbox): the system temp folder,
    which a restart may clear (setup_env.py then builds it again)."""
    return os.path.join(tempfile.gettempdir(), 'vintake')


DEFAULTS = {'out': None, 'id_prefix': 'SRC', 'short_chars': 20, 'icon_px': 64, 'few_colors': 3,
            'few_colors_max_px': 512, 'ocr_langs': 'ja,en'}


def load_config(path=None):
    """Project settings: --config file, else ./intake.config.json in the current folder, else DEFAULTS.
    Every key can also be given as a CLI argument, which wins over the file. Nothing project-specific is
    hard-coded in the plugin."""
    cfg = dict(DEFAULTS)
    p = path or os.path.join(os.getcwd(), 'intake.config.json')
    if os.path.exists(p):
        with open(p, encoding='utf-8') as f:
            cfg.update(json.load(f))
    elif path:
        raise SystemExit(f'config not found: {path}')
    return cfg


def add_common_args(ap):
    ap.add_argument('--config', help='project config (default ./intake.config.json)')
    ap.add_argument('--out', help='package folder (default: "out" in the config)')


def resolve(a, *keys):
    """Fill a.out and the given keys from config where the CLI left them None."""
    cfg = load_config(a.config)
    for k in ('out',) + keys:
        if getattr(a, k, None) is None:
            setattr(a, k, cfg[k])
    if not a.out:
        raise SystemExit('no output folder: pass --out or set "out" in intake.config.json')
    return a


def file_code(path):
    h = hashlib.sha1()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()[:8]


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, obj):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)


def read_json(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def new_raw(kind, path):
    """Skeleton every reader fills.
    units : text pieces, each {"part": sheet name | "slide n" | "page n" | docx part, "type": ..., "pos": {...}, "text": ...}
    images: exported images, each {"part", "pos", "file" (relative to OUT), "ext", "bytes", "png"? (relative to OUT,
            for a WMF/EMF picture converted to pixels)}"""
    return {'kind': kind, 'source': os.path.abspath(path), 'code': file_code(path),
            'units': [], 'images': [], 'stats': {}, 'notes': []}


def save_image(out, code, name, data):
    rel = os.path.join('images', code, name)
    full = os.path.join(out, rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    with open(full, 'wb') as f:
        f.write(data)
    return rel.replace(os.sep, '/')


def save_raw(out, raw):
    p = os.path.join(out, 'raw', raw['code'] + '.json')
    write_json(p, raw)
    return p
