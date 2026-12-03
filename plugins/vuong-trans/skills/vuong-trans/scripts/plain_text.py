"""Write translations into .txt, .md and .csv. The reading side (how a file is cut into pieces, which are strings) is
_shared/text_read.py, so extract.py and apply_doc.py use the same key.

The output keeps the encoding when the translation fits in it, else UTF-8 (with BOM for .csv, so Excel shows
Vietnamese) — write() says which. A line break inside a translation of a .txt / .md line becomes a space (it would
split the line).
"""
import csv, io, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '_shared'))
from text_read import read, pieces, strings  # noqa: F401  (strings: callers)


def write(path, tr, out):
    """Translate `path` into `out` with tr(text) -> translation or None. Returns the encoding written."""
    text, enc = read(path)
    res = []
    for kind, v in pieces(path, text):
        if kind == 'raw':
            res.append(v)
        elif kind == 'text':
            new = tr(v) if v.strip() else None
            res.append(v if new is None else new.replace('\r', '').replace('\n', ' '))
        else:
            rows, dialect, eol = v
            buf = io.StringIO()
            w = csv.writer(buf, dialect, lineterminator=eol)
            for row in rows:
                w.writerow([c if not c.strip() or tr(c) is None else tr(c) for c in row])
            res.append(buf.getvalue() if text.endswith(('\n', '\r')) else buf.getvalue()[:-len(eol)])
    s = ''.join(res)
    try:
        data = s.encode(enc)
    except UnicodeEncodeError:
        enc = 'utf-8-sig' if path.lower().endswith('.csv') else 'utf-8'
        data = s.encode(enc)
    with open(out, 'wb') as f:
        f.write(data)
    return enc
