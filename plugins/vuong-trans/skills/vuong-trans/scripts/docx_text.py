"""Write translated paragraphs into a .docx. The reading side (which parts and paragraphs, what their text is) is
_shared/docx_read.py, so extract.py and apply_doc.py use the same key.

Writing back puts the translation in the FIRST run that has text (its formatting), and empties the text of the other
runs; runs holding pictures, fields or footnote marks stay where they are. Charts and SmartArt are not translated
(listed by apply_doc.py).
"""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '_shared'))
from lxml import etree
from docx_read import W, XML_SPACE, TEXT, parts, runs, para_text, paragraphs, strings  # noqa: F401  (strings: callers)


def set_para_text(p, new):
    """Replace the paragraph's text with `new` (formatting of its first text run). False when it has no text run."""
    rs = [r for r in runs(p) if any(ch.tag in TEXT for ch in r)]
    if not rs:
        return False
    for r in rs:
        for ch in [c for c in r if c.tag in TEXT and not (c.tag == W + 'br' and c.get(W + 'type') == 'page')]:
            r.remove(ch)
    first = rs[0]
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
