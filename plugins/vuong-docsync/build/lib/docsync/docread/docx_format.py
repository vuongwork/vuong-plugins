"""Formatting of a Word paragraph as marks in its line of content.md, so that a change of formatting only (a
customer highlights a sentence, makes a word bold, turns a line into a heading) shows in the diff and an AI sees it.

Only what a person applies by hand is marked (direct formatting, and character styles such as "Strong"): what
comes from the paragraph's style is not, so changing a style for the whole document does not touch every line.

  paragraph   # / ## ... (heading level), "- " (bullet list), "1. " (numbered list), indented by list level;
              {giữa} / {phải} / {đều} (alignment set by hand)
  run         **bold**  *italic*  <u>underline</u>  ~~strike~~  ==highlight== (=={xanh lá}…== another colour)
              {đỏ}coloured text{/} (not black / grey)   {cỡ 14}a size other than most of the text's{/}

A line is a Line: the text with its marks (what content.md keeps), plus .plain (the text alone) and .chars (the
formatting of every character), so the diff can tell "only the formatting changed" and say what changed.
"""
from __future__ import annotations

import re

W = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'

COLORS = {'FF0000': 'đỏ', 'C00000': 'đỏ đậm', '0000FF': 'xanh dương', '0070C0': 'xanh dương', '00B0F0': 'xanh nhạt',
          '00B050': 'xanh lá', '00FF00': 'xanh lá', '92D050': 'xanh lá nhạt', 'FFFF00': 'vàng', 'FFC000': 'cam',
          'ED7D31': 'cam', '7030A0': 'tím', 'FF00FF': 'hồng', '808080': 'xám', 'A6A6A6': 'xám'}
HIGHLIGHTS = {'yellow': 'vàng', 'green': 'xanh lá', 'cyan': 'xanh ngọc', 'magenta': 'hồng', 'blue': 'xanh dương',
              'red': 'đỏ', 'darkBlue': 'xanh đậm', 'darkCyan': 'xanh ngọc đậm', 'darkGreen': 'xanh lá đậm',
              'darkMagenta': 'tím', 'darkRed': 'đỏ đậm', 'darkYellow': 'vàng đậm', 'darkGray': 'xám đậm',
              'lightGray': 'xám', 'black': 'đen', 'white': 'trắng'}
ALIGN = {'center': 'giữa', 'right': 'phải', 'end': 'phải', 'both': 'đều', 'distribute': 'đều'}
NAMES = {'b': 'in đậm', 'i': 'in nghiêng', 'u': 'gạch chân', 's': 'gạch ngang', 'hl': 'highlight', 'color': 'màu chữ',
         'sz': 'cỡ chữ'}
KEYS = ('color', 'sz', 'hl', 's', 'u', 'i', 'b')          # outermost mark first


class Line(str):
    """A line of content.md with what it was made from: .plain (text only), .chars (one dict of run formatting per
    character of .plain), .para (the paragraph marks: heading / list / alignment)."""
    plain: str = ''
    chars: tuple = ()
    para: str = ''

    @staticmethod
    def make(text: str, plain: str, chars, para: str = '') -> 'Line':
        line = Line(text)
        line.plain, line.chars, line.para = plain, tuple(chars), para
        return line


def plain(x: str) -> str:
    """The text of a line without its marks."""
    return x.plain if isinstance(x, Line) else unmark(x)


# ------------------------------------------------------------------ styles and numbering of the document
def _on(el) -> bool:
    return el is not None and el.get(W + 'val') not in ('0', 'false', 'off', 'none')


def _hex(v) -> str | None:
    return v.upper() if v and v.lower() != 'auto' and re.fullmatch(r'[0-9A-Fa-f]{6}', v) else None


def _grey(hex6: str, light: bool = False) -> bool:
    """Black / grey text (or, light=True, a white / very light shading): the colour of ordinary text, not a mark."""
    r, g, b = (int(hex6[i:i + 2], 16) for i in (0, 2, 4))
    return max(r, g, b) - min(r, g, b) < 24 and (not light or min(r, g, b) > 230)


def run_props(rpr, char_styles: dict | None = None) -> dict:
    """The formatting a person applied to a run: its character style, then its own properties."""
    out = {}
    if rpr is None:
        return out
    st = rpr.find(W + 'rStyle')
    if st is not None and char_styles:
        out.update(char_styles.get(st.get(W + 'val'), {}))
    for k, tag in (('b', 'b'), ('i', 'i'), ('s', 'strike')):
        el = rpr.find(W + tag)
        if el is not None:
            out[k] = _on(el)
    if rpr.find(W + 'dstrike') is not None and _on(rpr.find(W + 'dstrike')):
        out['s'] = True
    u = rpr.find(W + 'u')
    if u is not None:
        out['u'] = u.get(W + 'val') not in ('none', None) or u.get(W + 'val') is None
    hl = rpr.find(W + 'highlight')
    if hl is not None and hl.get(W + 'val') not in ('none', 'white', None):
        out['hl'] = HIGHLIGHTS.get(hl.get(W + 'val'), hl.get(W + 'val'))
    shd = rpr.find(W + 'shd')                              # shading of a run: how some tools "highlight"
    if 'hl' not in out and shd is not None and _hex(shd.get(W + 'fill')) and not _grey(shd.get(W + 'fill'), light=True):
        out['hl'] = COLORS.get(shd.get(W + 'fill').upper(), '#' + shd.get(W + 'fill').upper())
    c = rpr.find(W + 'color')
    if c is not None and _hex(c.get(W + 'val')) and not _grey(c.get(W + 'val')):
        out['color'] = COLORS.get(c.get(W + 'val').upper(), '#' + c.get(W + 'val').upper())
    sz = rpr.find(W + 'sz')
    if sz is not None and (sz.get(W + 'val') or '').isdigit():
        out['sz'] = f"{int(sz.get(W + 'val')) / 2:g}"
    return {k: v for k, v in out.items() if v}


def _base_size(z) -> str | None:
    """The size set by hand on most characters of the body ("12"), None when none is set by hand: many files
    (Google Docs, generated ones) set a size on every run, and only a size other than that one is a mark."""
    from collections import Counter
    from lxml import etree
    from ._shared.docx_read import run_text
    if 'word/document.xml' not in z.namelist():
        return None
    count: Counter = Counter()
    for r in etree.fromstring(z.read('word/document.xml')).iter(W + 'r'):
        sz = r.find(f'{W}rPr/{W}sz')
        if sz is not None and (sz.get(W + 'val') or '').isdigit():
            count[f"{int(sz.get(W + 'val')) / 2:g}"] += len(run_text(r))
    return count.most_common(1)[0][0] if count else None


class Doc:
    """What the paragraphs of one .docx need: its styles (headings, character styles, lists) and numbering."""

    def __init__(self, z):
        from lxml import etree
        names = set(z.namelist())
        self.heading: dict[str, int] = {}       # paragraph style id -> heading level
        self.char: dict[str, dict] = {}         # character style id -> run formatting
        self.style_num: dict[str, tuple] = {}   # paragraph style id -> (numId, ilvl) of a list style
        self.bullet: dict[tuple, bool] = {}     # (numId, ilvl) -> bullet (True) / numbered (False)
        self.base_sz = _base_size(z)            # the size of most of the text: not marked
        if 'word/styles.xml' in names:
            for s in etree.fromstring(z.read('word/styles.xml')).iter(W + 'style'):
                sid, kind = s.get(W + 'styleId'), s.get(W + 'type')
                name = (s.findtext(W + 'name') or '') if s.find(W + 'name') is None else s.find(W + 'name').get(W + 'val', '')
                if kind == 'paragraph':
                    m = re.fullmatch(r'heading (\d)', name.lower())
                    lvl = s.find(f'{W}pPr/{W}outlineLvl')
                    if m:
                        self.heading[sid] = int(m.group(1))
                    elif name.lower() == 'title':
                        self.heading[sid] = 1
                    elif lvl is not None and (lvl.get(W + 'val') or '').isdigit() and int(lvl.get(W + 'val')) < 9:
                        self.heading[sid] = int(lvl.get(W + 'val')) + 1
                    num = s.find(f'{W}pPr/{W}numPr')
                    if num is not None and num.find(W + 'numId') is not None:
                        il = num.find(W + 'ilvl')
                        self.style_num[sid] = (num.find(W + 'numId').get(W + 'val'),
                                               il.get(W + 'val') if il is not None else '0')
                elif kind == 'character':
                    self.char[sid] = run_props(s.find(W + 'rPr'))
        if 'word/numbering.xml' in names:
            root = etree.fromstring(z.read('word/numbering.xml'))
            abstract = {a.get(W + 'abstractNumId'): {l.get(W + 'ilvl'): (l.find(W + 'numFmt') is not None and
                                                                        l.find(W + 'numFmt').get(W + 'val') == 'bullet')
                                                    for l in a.iter(W + 'lvl')}
                        for a in root.iter(W + 'abstractNum')}
            for n in root.iter(W + 'num'):
                a = n.find(W + 'abstractNumId')
                for ilvl, b in abstract.get(a.get(W + 'val') if a is not None else '', {}).items():
                    self.bullet[(n.get(W + 'numId'), ilvl)] = b

    def para_marks(self, p) -> str:
        """'## ', '- ', '  1. ', '{giữa} ': heading, list and alignment of paragraph `p`."""
        ppr = p.find(W + 'pPr')
        if ppr is None:
            return ''
        st = ppr.find(W + 'pStyle')
        sid = st.get(W + 'val') if st is not None else None
        out = ''
        if sid in self.heading:
            out += '#' * self.heading[sid] + ' '
        num = ppr.find(W + 'numPr')
        ref = None
        if num is not None and num.find(W + 'numId') is not None:
            il = num.find(W + 'ilvl')
            ref = (num.find(W + 'numId').get(W + 'val'), il.get(W + 'val') if il is not None else '0')
        elif sid in self.style_num:
            ref = self.style_num[sid]
        if ref and ref[0] != '0':
            out += '  ' * int(ref[1] or 0) + ('- ' if self.bullet.get(ref, False) else '1. ')
        jc = ppr.find(W + 'jc')
        if jc is not None and jc.get(W + 'val') in ALIGN:
            out += '{' + ALIGN[jc.get(W + 'val')] + '} '
        return out


# ------------------------------------------------------------------ a paragraph as a Line
def _wrap(text: str, props: dict) -> str:
    lead, core, trail = re.match(r'(\s*)(.*?)(\s*)$', text, re.S).groups()
    if not core:
        return text
    for k in reversed(KEYS):                     # innermost first
        v = props.get(k)
        if not v:
            continue
        core = {'b': f'**{core}**', 'i': f'*{core}*', 'u': f'<u>{core}</u>', 's': f'~~{core}~~',
                'hl': f'=={core}==' if v == 'vàng' else f'=={{{v}}}{core}==',
                'color': f'{{{v}}}{core}{{/}}', 'sz': f'{{cỡ {v}}}{core}{{/}}'}[k]
    return lead + core + trail


def build(segments: list[tuple[str, dict]], para: str = '') -> Line:
    """A Line from (text, run formatting) pieces: neighbours with the same formatting share one pair of marks."""
    merged: list[list] = []
    for text, props in segments:
        if not text:
            continue
        if merged and merged[-1][1] == props:
            merged[-1][0] += text
        else:
            merged.append([text, props])
    plain_text = ''.join(t for t, _ in merged)
    chars = [p for t, p in merged for _ in t]
    return Line.make(para + ''.join(_wrap(t, p) for t, p in merged), plain_text, chars, para)


def paragraph(p, doc: Doc) -> Line:
    """Paragraph `p` as a Line: its text tidied as every line of content.md (spaces collapsed, ⏎ for a line
    break), each character keeping its formatting. An empty paragraph is an empty Line, whatever its marks."""
    from ._shared.docx_read import run_text, runs
    chars: list[tuple[str, dict]] = []
    space = True                                   # no space at the start
    for r in runs(p):
        props = run_props(r.find(W + 'rPr'), doc.char)
        if props.get('sz') == doc.base_sz:
            props = {k: v for k, v in props.items() if k != 'sz'}
        for ch in run_text(r).replace('\n', ' ⏎ '):
            if ch.isspace():
                if space:
                    continue
                ch, space = ' ', True
            else:
                space = False
            chars.append((ch, props))
    while chars and chars[-1][0] == ' ':
        chars.pop()
    return build(chars, doc.para_marks(p)) if chars else Line.make('', '', ())


def join(parts: list[str], sep: str) -> Line:
    """Lines (or plain strings) side by side: the paragraphs of a table cell, the cells of a row."""
    segs: list[tuple[str, dict]] = []
    for k, x in enumerate(parts):
        if k:
            segs.append((sep, {}))
        if isinstance(x, Line):
            segs.append((x.para, {}))              # a heading / list mark inside a cell stays, as text
            segs += list(zip(x.plain, x.chars))
        else:
            segs.append((x, {}))
    return build(segs)


def framed(prefix: str, inner: str, suffix: str = '') -> Line:
    """'[khung chữ] ' + a Line, '| ' + a row + ' |': the frame as plain text around the formatted inside."""
    body = list(zip(inner.plain, inner.chars)) if isinstance(inner, Line) else [(inner, {})]
    return build([(prefix, {})] + body + [(suffix, {})])


# ------------------------------------------------------------------ comparing
def format_only(old: list[str], new: list[str]) -> bool:
    """The same text, line for line, only the formatting differs."""
    return len(old) == len(new) and all(plain(a) == plain(b) and a != b for a, b in zip(old, new))


def unmark(text: str) -> str:
    """The text of a line read back from content.md, without its marks (an old mirror has no Line objects)."""
    t = re.sub(r'^(#{1,6} |\s*(?:- |1\. ))*(\{(?:giữa|phải|đều)\} )?', '', text)
    t = re.sub(r'==\{[^}]*\}', '', t)
    t = re.sub(r'\{(?:cỡ [\d.]+|#[0-9A-F]{6}|[a-zàáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ ]+)\}', '', t)
    return re.sub(r'\*\*|(?<!\*)\*(?!\*)|</?u>|~~|==|\{/\}', '', t)


def describe(old: str, new: str) -> str:
    """What changed in the formatting of one line: 'thêm highlight “…”; bỏ in đậm “…”; Heading 2 → Heading 1'."""
    notes = []
    pa, pb = getattr(old, 'para', None), getattr(new, 'para', None)
    if pa is not None and pb is not None and pa != pb:
        notes.append(f'đoạn: {_para_name(pa)} → {_para_name(pb)}')
    ca, cb = getattr(old, 'chars', ()), getattr(new, 'chars', ())
    text = plain(new)
    if not isinstance(old, Line) and old == text:          # a line of an old content.md, without any mark
        ca, pa = tuple({} for _ in text), ''
        if pb:
            notes.append(f'đoạn: thường → {_para_name(pb)}')
    if len(ca) == len(cb) == len(text):
        for k in reversed(KEYS):
            spans: list[tuple[int, int, object, object]] = []
            for i, (x, y) in enumerate(zip(ca, cb)):
                va, vb = x.get(k), y.get(k)
                if va == vb:
                    continue
                if spans and spans[-1][1] == i and spans[-1][2:] == (va, vb):
                    spans[-1] = (spans[-1][0], i + 1, va, vb)
                else:
                    spans.append((i, i + 1, va, vb))
            for a, b, va, vb in spans[:3]:
                piece = text[a:b].strip()
                if not piece:
                    continue
                piece = piece if len(piece) <= 40 else piece[:37] + '…'
                name = NAMES[k]
                if va and vb:
                    notes.append(f'đổi {name} “{piece}”: {_val(k, va)} → {_val(k, vb)}')
                elif vb:
                    notes.append(f'thêm {name}{_val(k, vb, " ")} “{piece}”')
                else:
                    notes.append(f'bỏ {name} “{piece}”')
    return '; '.join(notes) or 'đổi định dạng'


def _val(k: str, v, lead: str = '') -> str:
    if v is True:
        return ''
    return f'{lead}{v}' if k != 'sz' else f'{lead}{v}pt'


def _para_name(marks: str) -> str:
    if not marks.strip():
        return 'thường'
    out = []
    m = re.match(r'(#+) ', marks)
    if m:
        out.append(f'Heading {len(m.group(1))}')
    if re.search(r'(^|\s)- ', marks):
        out.append('danh sách gạch đầu dòng')
    elif re.search(r'1\. ', marks):
        out.append('danh sách đánh số')
    a = re.search(r'\{(giữa|phải|đều)\}', marks)
    if a:
        out.append(f'căn {a.group(1)}')
    return ', '.join(out) or 'thường'
