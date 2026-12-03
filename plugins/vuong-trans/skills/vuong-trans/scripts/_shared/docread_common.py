# GENERATED from shared/docread/docread_common.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/docread_common.py, then run that script.
"""Helpers every document-reading module needs (Linux, macOS, Windows).

- Importing this module switches stdout/stderr to UTF-8, so printing Japanese/Vietnamese does not crash on a
  Windows console (cp1252). Every file the readers read or write is opened with encoding='utf-8'.
- home(): the folder shared by every plugin that reads documents with this code: $DOCREAD_HOME, else ~/.vuong-docread
  (env/ = private venvs, cache/ = image-reading results). Not the system temp folder: it must survive a restart.
- on_white(im): RGB copy of a picture with transparent parts on white.

Source: shared/docread in the vuong-plugins repo. Each plugin carries a copy in scripts/_shared/ (tools/sync-shared.py).
"""
import hashlib, os, sys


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
