"""Read / write the paragraphs of a .docx — shared by extract.py and apply_doc.py so both use the same key.

Parts: body (incl. tables and text boxes), headers, footers, footnotes, endnotes, comments. One string per paragraph
(<w:p>): its runs joined, <w:tab/> -> '\\t', <w:br/>/<w:cr/> -> '\\n'. A paragraph inside a text box is its own string and
not part of the paragraph that anchors the box. Deleted tracked changes (<w:del>) and field codes are not text.
Writing back puts the translation in the FIRST run that has text (its formatting), and empties the text of the other
runs; runs holding pictures, fields or footnote marks stay where they are. Charts and SmartArt are not translated
(listed by apply_doc.py).
"""
import re, zipfile
from lxml import etree

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
XML_SPACE = '{http://www.w3.org/XML/1998/namespace}space'
PARTS = re.compile(r'word/(document|header\d*|footer\d*|footnotes|endnotes|comments)\.xml$')
STOP = {W + 'p', W + 'txbxContent', W + 'del', W + 'moveFrom'}   # not this paragraph's own text
TEXT = {W + 't', W + 'tab', W + 'br', W + 'cr', W + 'noBreakHyphen'}


def parts(z):
    return [n for n in z.namelist() if PARTS.match(n)]


def _runs(p):
    """The <w:r> of paragraph `p`, in order, without those of nested paragraphs (text boxes) or deleted text."""
    stack = list(reversed(list(p)))
    while stack:
        el = stack.pop()
        if el.tag in STOP:
            continue
        if el.tag == W + 'r':
            yield el
            continue
        stack.extend(reversed(list(el)))


def _run_text(r):
    out = []
    for ch in r:
        if ch.tag == W + 't':
            out.append(ch.text or '')
        elif ch.tag == W + 'tab':
            out.append('\t')
        elif ch.tag in (W + 'br', W + 'cr') and ch.get(W + 'type') in (None, 'textWrapping'):
            out.append('\n')
        elif ch.tag == W + 'noBreakHyphen':
            out.append('-')
    return ''.join(out)


def para_text(p):
    return ''.join(_run_text(r) for r in _runs(p))


def paragraphs(root):
    return root.iter(W + 'p')


def set_para_text(p, new):
    """Replace the paragraph's text with `new` (formatting of its first text run). False when it has no text run."""
    runs = [r for r in _runs(p) if any(ch.tag in TEXT for ch in r)]
    if not runs:
        return False
    for r in runs:
        for ch in [c for c in r if c.tag in TEXT and not (c.tag == W + 'br' and c.get(W + 'type') == 'page')]:
            r.remove(ch)
    first = runs[0]
    rpr = first.find(W + 'rPr')
    at = 1 if rpr is not None else 0
    for i, line in enumerate(new.split('\n')):
        if i:
            first.insert(at, first.makeelement(W + 'br', {})); at += 1
        for j, piece in enumerate(line.split('\t')):
            if j:
                first.insert(at, first.makeelement(W + 'tab', {})); at += 1
            if piece:
                t = first.makeelement(W + 't', {})
                t.text = piece
                t.set(XML_SPACE, 'preserve')
                first.insert(at, t); at += 1
    return True


def strings(path):
    z = zipfile.ZipFile(path)
    for n in parts(z):
        for p in paragraphs(etree.fromstring(z.read(n))):
            yield para_text(p)


def translate_parts(z, tr):
    """{part: new bytes} for every part with a translated paragraph; tr(text) -> translation or None."""
    out = {}
    for n in parts(z):
        root = etree.fromstring(z.read(n))
        changed = False
        for p in paragraphs(root):
            text = para_text(p)
            if text.strip():
                new = tr(text)
                if new is not None and new != text and set_para_text(p, new):
                    changed = True
        if changed:
            out[n] = etree.tostring(root, xml_declaration=True, encoding='UTF-8', standalone=True)
    return out
