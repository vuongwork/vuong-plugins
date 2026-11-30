"""Read / write .txt, .md and .csv — shared by extract.py and apply_doc.py so both use the same key.

A file is cut into pieces; each piece is kept as written or is a string to translate:
  .txt  one string per line (leading / trailing spaces kept).
  .md   per line, without its heading / list / checkbox / quote marks; per cell in a table row (the |---| row kept);
        fenced code blocks and a front-matter block are kept as written.
  .csv  one string per cell (delimiter sniffed), written back with the same delimiter and line ending.
Encoding: UTF-8 (BOM kept), else UTF-16 with BOM, else Shift_JIS (cp932). The output keeps the encoding when the
translation fits in it, else UTF-8 (with BOM for .csv, so Excel shows Vietnamese) — write() says which.
A line break inside a translation of a .txt / .md line becomes a space (it would split the line).
"""
import csv, io, os, re

MD_PREFIX = re.compile(r'^(\s*(?:#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)*)')
MD_FENCE = re.compile(r'^\s*(```|~~~)')
MD_TABLE_SEP = re.compile(r'^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$')


def read(path):
    raw = open(path, 'rb').read()
    if raw.startswith(b'\xef\xbb\xbf'):
        return raw[3:].decode('utf-8'), 'utf-8-sig'
    if raw.startswith((b'\xff\xfe', b'\xfe\xff')):
        return raw.decode('utf-16'), 'utf-16'
    for enc in ('utf-8', 'cp932'):
        try:
            return raw.decode(enc), enc
        except UnicodeDecodeError:
            pass
    raise SystemExit(f'{os.path.basename(path)}: not UTF-8, UTF-16 or Shift_JIS — save it as UTF-8 and run again.')


def _split_ws(s):
    m = re.match(r'^(\s*)(.*?)(\s*)$', s, re.S)
    return [('raw', m.group(1)), ('text', m.group(2)), ('raw', m.group(3))]


def _lines(text):
    return text.splitlines(keepends=True)


def _eol(line):
    body = line.rstrip('\r\n')
    return body, line[len(body):]


def _txt(text):
    for line in _lines(text):
        body, eol = _eol(line)
        yield from _split_ws(body)
        yield ('raw', eol)


def _md(text):
    fence, front = None, False
    for i, line in enumerate(_lines(text)):
        body, eol = _eol(line)
        m = MD_FENCE.match(body)
        if i == 0 and body.strip() == '---':
            front = True
        elif front and body.strip() in ('---', '...'):
            front = False
            yield ('raw', line)
            continue
        if front or fence or m:
            if m:
                fence = None if fence == m.group(1) else (fence or m.group(1))
            yield ('raw', line)
            continue
        if body.lstrip().startswith('|') and not MD_TABLE_SEP.match(body):
            cells = re.split(r'(?<!\\)(\|)', body)
            for c in cells:
                yield ('raw', c) if c == '|' else from_cell(c)
        elif MD_TABLE_SEP.match(body) and '|' in body:
            yield ('raw', body)
        else:
            pre = MD_PREFIX.match(body).group(1)
            yield ('raw', pre)
            yield from _split_ws(body[len(pre):])
        yield ('raw', eol)


def from_cell(c):
    return ('cell', c)                       # expanded by pieces(): spaces around a table cell are kept


def _csv(text):
    sample = text[:20000]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=',;\t')
    except csv.Error:
        dialect = csv.excel
    eol = '\r\n' if '\r\n' in sample else '\n'
    rows = list(csv.reader(io.StringIO(text, newline=''), dialect))
    yield ('csv', (rows, dialect, eol))


def pieces(path, text):
    ext = os.path.splitext(path)[1].lower()
    gen = _md(text) if ext == '.md' else _csv(text) if ext == '.csv' else _txt(text)
    for kind, v in gen:
        if kind == 'cell':
            yield from _split_ws(v)
        else:
            yield (kind, v)


def strings(path):
    text, _ = read(path)
    for kind, v in pieces(path, text):
        if kind == 'text':
            yield v
        elif kind == 'csv':
            for row in v[0]:
                yield from row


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
