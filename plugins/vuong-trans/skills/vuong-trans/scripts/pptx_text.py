"""Write the text of one DrawingML paragraph (<a:p>). Reading it (para_text, the key extract.py and apply_pptx.py
share) is _shared/pptx_read.py.

A '\\n' in the translation becomes a line break (<a:br/>) where the translation has it. Fields (<a:fld>, e.g. the slide
number) are not part of the key and are left untouched.
"""
import copy

A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'


def set_para_text(p, new):
    """Replace the paragraph text with `new`, keeping the FIRST run's formatting; '\\n' becomes <a:br/>.
    Returns False when the paragraph has no run to carry the formatting."""
    el = getattr(p, '_p', p)
    runs = [ch for ch in el if ch.tag == A + 'r']
    if not runs:
        return False
    first = runs[0]
    for ch in list(el):
        if ch is not first and ch.tag in (A + 'r', A + 'br'):
            el.remove(ch)
    lines = new.split('\n')
    first.find(A + 't').text = lines[0]
    prev = first
    rpr = first.find(A + 'rPr')
    for line in lines[1:]:
        br = copy.deepcopy(rpr) if rpr is not None else None
        br_el = first.makeelement(A + 'br', {})
        if br is not None:
            br_el.append(br)
        r = copy.deepcopy(first)
        r.find(A + 't').text = line
        prev.addnext(br_el)
        br_el.addnext(r)
        prev = r
    return True
