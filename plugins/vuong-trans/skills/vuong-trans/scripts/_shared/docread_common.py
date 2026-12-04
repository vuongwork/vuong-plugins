# GENERATED from shared/docread/docread_common.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/docread_common.py, then run that script.
"""Helpers every document-reading module needs (Linux, macOS, Windows).

- Importing this module switches stdout/stderr to UTF-8, so printing Japanese/Vietnamese does not crash on a
  Windows console (cp1252). Every file the readers read or write is opened with encoding='utf-8'.
- home(): the folder shared by every plugin that reads documents with this code: $DOCREAD_HOME, else ~/.vuong-docread
  (env/ = private venvs, cache/ = image-reading results). Not the system temp folder: it must survive a restart.
- on_white(im): RGB copy of a picture with transparent parts on white.
- check_writable(*folders): can this run write home() and the plugin's own folders? A Claude Code sandbox lets Bash write
  only the working folder and temp; when a folder cannot be written it prints the one setting that fixes it
  (SANDBOX_FIX) and returns the folders, it never stops the caller.

Source: shared/docread in the vuong-plugins repo. Each plugin carries a copy in scripts/_shared/ (tools/sync-shared.py).
"""
import hashlib, os, sys, tempfile


def utf8_stdio():
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding='utf-8', errors='replace')
        except Exception:
            pass


utf8_stdio()


def home():
    """$DOCREAD_HOME, else ~/.vuong-docread."""
    return os.environ.get('DOCREAD_HOME') or os.path.join(os.path.expanduser('~'), '.vuong-docread')


# The setting a user adds once per machine to ~/.claude/settings.json, printed as is when a folder cannot be written.
# Both folders are listed: every plugin that reads documents with this code writes one of them or both.
FOLDERS = ('~/.vuong-trans', '~/.vuong-docread')
SANDBOX_FIX = '"sandbox": { "filesystem": { "allowWrite": ["~/.vuong-trans", "~/.vuong-docread"] } }'


def _tilde(path):
    h = os.path.expanduser('~')
    p = os.path.abspath(path)
    return '~' + p[len(h):].replace(os.sep, '/') if p == h or p.startswith(h + os.sep) else p


def sandbox_fix(folders=()):
    """SANDBOX_FIX, with any folder of `folders` that is not one of FOLDERS (a $DOCREAD_HOME / $VTRANS_DATA of the
    user's choice) added to the list."""
    extra = [t for t in (_tilde(f) for f in folders) if t not in FOLDERS]
    if not extra:
        return SANDBOX_FIX
    return '"sandbox": { "filesystem": { "allowWrite": [' + ', '.join(f'"{f}"' for f in (*FOLDERS, *extra)) + '] } }'


def writable_hint(bad):
    """The message for [(folder, error)] that cannot be written."""
    return ('Cannot write ' + ', '.join(f'{d} ({e})' for d, e in bad) + '.\n'
            'In a Claude Code sandbox, add this once per machine to ~/.claude/settings.json (/sandbox cannot add '
            'folders), then start Claude Code again:\n'
            + sandbox_fix([d for d, _ in bad]) + '\n'
            'A folder that does not exist yet is made once outside the sandbox: mkdir -p '
            + ' '.join(_tilde(d) for d, _ in bad))


def check_writable(*folders, quiet=False):
    """Make home() and each of `folders` and write a test file in each. Returns the folders that cannot be written
    (empty list = all fine); prints writable_hint() for them unless quiet. Never raises: what still works without
    them is the caller's call (no OCR cache, a venv in another folder...)."""
    bad = []
    for d in dict.fromkeys((home(), *folders)):
        try:
            os.makedirs(d, exist_ok=True)
            with tempfile.NamedTemporaryFile(dir=d):
                pass
        except OSError as e:
            bad.append((d, e.strerror or str(e)))
    if bad and not quiet:
        print(writable_hint(bad), flush=True)
    return [d for d, _ in bad]


def file_sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def on_white(im):
    """RGB copy of a Pillow image with transparent parts on white. Icons are often black on transparent: a plain
    convert('RGB') turns them into a black square (OCR, thumbnails and overlays then see nothing)."""
    from PIL import Image
    if im.mode in ('RGBA', 'LA') or (im.mode == 'P' and 'transparency' in im.info):
        rgba = im.convert('RGBA')
        bg = Image.new('RGB', rgba.size, 'white')
        bg.paste(rgba, mask=rgba.split()[3])
        return bg
    return im.convert('RGB')
