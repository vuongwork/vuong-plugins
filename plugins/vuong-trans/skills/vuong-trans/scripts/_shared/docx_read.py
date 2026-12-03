# GENERATED from shared/docread/docx_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/docx_read.py, then run that script.
"""Read the paragraphs of a .docx (zip XML, lxml), with the part each one is in.

Parts: body (incl. tables and text boxes), headers, footers, footnotes, endnotes, comments. One string per paragraph
(<w:p>): its runs joined, <w:tab/> -> '\\t', <w:br/>/<w:cr/> -> '\\n'. A paragraph inside a text box is its own string and
not part of the paragraph that anchors the box. Deleted tracked changes (<w:del>) and field codes are not text.

  strings(path)        every paragraph's text, in part order
  paragraph_items(path) ({part, para}, text) — para = index of the <w:p> in its part
  runs(p), para_text(p) the runs / text of one <w:p> element (the key a writer must use too)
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


def runs(p):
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


def run_text(r):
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
    return ''.join(run_text(r) for r in runs(p))


def paragraphs(root):
    return root.iter(W + 'p')


def paragraph_items(path):
    z = zipfile.ZipFile(path)
    for n in parts(z):
        for i, p in enumerate(paragraphs(etree.fromstring(z.read(n)))):
            yield {'part': n, 'para': i}, para_text(p)


def strings(path):
    for _, text in paragraph_items(path):
        yield text
