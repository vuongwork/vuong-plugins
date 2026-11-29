"""Lay out the text of a .pptx from font metrics, without any renderer: where every word lands on each slide, in pt.

pages(pptx) returns the same structure as reading a rendered PDF (check_render.pdf_pages):
  [(slide_width, slide_height, [(x0, y0, x1, y1, text, line_id, block_id)])]
so check_render.find_problems() judges either one. A block is one text frame or one table cell.

What it models (python-pptx + fontTools only, same on every OS):
  - fonts by the family names the deck asks for (run -> list styles -> master -> theme, +mn-lt / +mj-ea), looked up
    in the OS font folders; a family the machine lacks falls back to the vuong-trans fonts (common.FONT_ROLES) — the
    fonts the check then used are listed by used_fonts() so a report can say "Meiryo UI measured with Noto Sans";
  - wrapping: at spaces for Latin/Vietnamese, between any two CJK characters (no line may start with 、。）」ー…),
    a word wider than the line broken by character, wrap="none" frames never wrap;
  - insets, paragraph indents, alignment, line spacing (% and pt), space before/after, normAutofit font scale and
    line-spacing reduction as stored in the file (what PowerPoint shows when it opens the deck), anchor top / middle /
    bottom, spAutoFit frames grow downwards;
  - tables: column widths, gridSpan, cell margins and anchors, rows growing to fit their text (rows below move down);
  - group shapes (child coordinates scaled into the slide), placeholders inheriting position and styles from the layout
    and master, text boxes of the layout / master shown on the slide.
Not modelled: charts, SmartArt, WordArt, vertical text, rotated frames (other than 180°), kerning and ligatures.
"""
import functools, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common
from pptx import Presentation
from pptx.util import Emu

A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
P = '{http://schemas.openxmlformats.org/presentationml/2006/main}'
PT = 12700                                      # EMU per pt
CJK = re.compile(r'[⺀-鿿가-힯豈-﫿＀-￯　-〿]')
NO_START = set('、。，．,.・：；？！?!ー）〕］｝〉》」』】〙〗’”ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ%）')
NO_END = set('（〔［｛〈《「『【〘〖‘“(')


# ---------- fonts ----------
@functools.lru_cache(maxsize=1)
def _family_index():
    """{(family lower, bold): (path, font_number)} of every font in the OS font folders. Cached on disk (path, size,
    mtime) so a run reads only the name tables of fonts added since the last one."""
    from fontTools.ttLib import TTFont, TTCollection
    cache_p = os.path.join(common.vt_data(), 'cache', 'font_families.json')
    try:
        cache = json.load(open(cache_p, encoding='utf-8'))
    except Exception:
        cache = {}
    seen, idx, dirty = {}, {}, False
    for d in common._font_dirs():
        for root, _, files in os.walk(d):
            for f in files:
                if not f.lower().endswith(('.ttf', '.otf', '.ttc', '.otc')):
                    continue
                p = os.path.join(root, f)
                try:
                    st = os.stat(p)
                except OSError:
                    continue
                key = f'{p}|{st.st_size}|{int(st.st_mtime)}'
                if key not in cache:
                    dirty = True
                    rows = []
                    try:
                        coll = TTCollection(p, lazy=True) if p.lower().endswith(('.ttc', '.otc')) else None
                        fonts = coll.fonts if coll else [TTFont(p, lazy=True)]
                        for n, ft in enumerate(fonts):
                            names = {r.toUnicode() for r in ft['name'].names if r.nameID in (1, 16)}
                            bold = ft['OS/2'].usWeightClass >= 600 if 'OS/2' in ft else False
                            sub = ' '.join(r.toUnicode() for r in ft['name'].names if r.nameID == 2).lower()
                            rows.append([sorted(names), bold or 'bold' in sub, n, 'italic' in sub or 'oblique' in sub])
                        (coll or fonts[0]).close()
                    except Exception:
                        pass
                    cache[key] = rows
                seen[key] = cache[key]
                for names, bold, n, italic in cache[key]:
                    for nm in names:
                        k = (nm.lower(), bool(bold))
                        if k not in idx or (not italic and idx[k][2]):
                            idx[k] = (p, n, italic)
    if dirty:
        try:
            os.makedirs(os.path.dirname(cache_p), exist_ok=True)
            json.dump(seen, open(cache_p, 'w', encoding='utf-8'))
        except OSError:
            pass                                    # read-only data folder: index again next time
    return {k: v[:2] for k, v in idx.items()}


class Face:
    """Metrics of one font file: advance widths per character, ascent / descent / line height in em."""
    def __init__(self, path, number):
        from fontTools.ttLib import TTFont
        ft = TTFont(path, fontNumber=number, lazy=True)
        self.name = ft['name'].getDebugName(4) or os.path.basename(path)
        upm = ft['head'].unitsPerEm
        self.cmap = ft.getBestCmap() or {}
        hmtx = ft['hmtx'].metrics
        self.adv = {c: hmtx[g][0] / upm for c, g in self.cmap.items() if g in hmtx}
        hh, os2 = ft['hhea'], ft['OS/2'] if 'OS/2' in ft else None
        if os2 is not None and os2.usWinAscent:      # what PowerPoint and LibreOffice use for line height
            self.asc, self.desc = os2.usWinAscent / upm, os2.usWinDescent / upm
        else:
            self.asc, self.desc = hh.ascent / upm, -hh.descent / upm
        self.space = self.adv.get(32, 0.25)
        ft.close()

    def has(self, ch):
        return ord(ch) in self.cmap

    def width(self, ch):
        return self.adv.get(ord(ch), 1.0 if CJK.match(ch) else 0.55)


@functools.lru_cache(maxsize=None)
def _face(path, number):
    return Face(path, number)


USED = {}                                          # requested family -> face name actually measured


@functools.lru_cache(maxsize=None)
def face(family, bold, cjk):
    """Face for a family name; when this machine lacks it, a vuong-trans fallback font: the CJK one for a CJK family
    (`cjk` = the family is also the East Asian font of the text, e.g. Meiryo UI) — its Latin letters are what replaces
    the missing font's, as LibreOffice's font substitution does — else the Latin one."""
    idx = _family_index()
    hit = idx.get(((family or '').lower(), bold)) or idx.get(((family or '').lower(), not bold))
    if hit:
        f = _face(*hit)
    else:
        f = _face(common.find_font(('cjk_bold' if bold else 'cjk') if cjk else ('bold' if bold else 'regular')), 0)
    USED.setdefault(family or '(default)', set()).add(f.name)
    return f


def used_fonts():
    """{family asked for by the deck: [fonts measured]} — families that differ were not on this machine."""
    return {k: sorted(v) for k, v in USED.items()}


# ---------- style inheritance ----------
def _theme_fonts(master):
    """{'+mj-lt': name, '+mn-ea': name, ...} from the master's theme (the Jpan script font when ea is empty)."""
    out = {}
    try:
        theme = next(r.target_part for r in master.part.rels.values() if r.reltype.endswith('/theme'))
        from lxml import etree
        root = etree.fromstring(theme.blob)
    except Exception:
        return out
    for tag, k in (('majorFont', 'mj'), ('minorFont', 'mn')):
        f = root.find(f'.//{A}{tag}')
        if f is None:
            continue
        lat, ea = f.find(A + 'latin'), f.find(A + 'ea')
        jp = f.find(f'{A}font[@script="Jpan"]')
        out[f'+{k}-lt'] = lat.get('typeface') if lat is not None else ''
        out[f'+{k}-ea'] = (ea.get('typeface') if ea is not None else '') or (jp.get('typeface') if jp is not None else '')
    return out


def _ph_key(sp):
    ph = sp.find(f'.//{P}nvPr/{P}ph')
    if ph is None:
        return None
    return ph.get('type', 'body'), ph.get('idx', '0')


def _find_ph(shapes_el, key):
    """Placeholder on a layout / master matching (type, idx): same idx first, then same type."""
    if shapes_el is None or key is None:
        return None
    typ, idx = key
    by_type = None
    for sp in shapes_el.iter(P + 'sp'):
        k = _ph_key(sp)
        if k is None:
            continue
        if k[1] == idx and idx != '0' and (k[0] == typ or typ == 'body'):
            return sp
        same = k[0] == typ or (typ in ('ctrTitle', 'title') and k[0] in ('ctrTitle', 'title')) \
            or (typ in ('subTitle', 'obj', 'body') and k[0] in ('subTitle', 'obj', 'body'))
        if same and by_type is None:
            by_type = sp
    return by_type


class Ctx:
    """Everything one slide's text inherits from: list styles of the shape, its layout / master placeholders, the
    master text styles, presentation defaults, theme fonts."""
    def __init__(self, prs, slide):
        self.layout = slide.slide_layout
        self.master = self.layout.slide_master
        self.theme = _theme_fonts(self.master)
        m = self.master._element
        tx = m.find(P + 'txStyles')
        self.styles = {k: tx.find(P + k) if tx is not None else None for k in ('titleStyle', 'bodyStyle', 'otherStyle')}
        self.default = prs.part._element.find(P + 'defaultTextStyle')
        self.lay_tree = self.layout._element.find(f'{P}cSld/{P}spTree')
        self.mas_tree = m.find(f'{P}cSld/{P}spTree')

    def chain(self, sp):
        """[txBody elements] from the shape outwards (for lstStyle / bodyPr lookup) and the master text style."""
        bodies = [sp.find(P + 'txBody')] if sp is not None else []
        key = _ph_key(sp) if sp is not None else None
        if key:
            lay = _find_ph(self.lay_tree, key)
            mas = _find_ph(self.mas_tree, _ph_key(lay) if lay is not None else key)
            bodies += [x.find(P + 'txBody') for x in (lay, mas) if x is not None]
            style = self.styles['titleStyle'] if key[0] in ('title', 'ctrTitle') else \
                self.styles['bodyStyle'] if key[0] in ('body', 'obj', 'subTitle', None) else self.styles['otherStyle']
            tops = [style]
        else:
            tops = [self.default, self.styles['otherStyle']]
        return [b for b in bodies if b is not None], [t for t in tops if t is not None]


def _lvl(el, n):
    if el is None:
        return None
    ls = el.find(A + 'lstStyle') if el.tag != P + 'titleStyle' and not el.tag.endswith('Style') else el
    if ls is None:
        return None
    return ls.find(f'{A}lvl{n}pPr')


class Para:
    """Resolved paragraph properties: [pPr, lvlNpPr ...] searched in order."""
    def __init__(self, p, bodies, tops):
        ppr = p.find(A + 'pPr')
        n = int(ppr.get('lvl', 0)) + 1 if ppr is not None else 1
        self.chain = [x for x in [ppr] + [_lvl(b, n) for b in bodies] + [_lvl(t, n) for t in tops] if x is not None]
        self.ends = p.find(A + 'endParaRPr')

    def attr(self, name, default=None):
        for x in self.chain:
            if x.get(name) is not None:
                return x.get(name)
        return default

    def child(self, tag):
        for x in self.chain:
            c = x.find(A + tag)
            if c is not None:
                return c
        return None

    def rpr(self, rpr, name, default=None):
        """Run property: the run's rPr, else the defRPr of the chain."""
        if rpr is not None and rpr.get(name) is not None:
            return rpr.get(name)
        for x in self.chain:
            d = x.find(A + 'defRPr')
            if d is not None and d.get(name) is not None:
                return d.get(name)
        return default

    def typeface(self, rpr, tag):
        for x in ([rpr] if rpr is not None else []) + [c.find(A + 'defRPr') for c in self.chain]:
            if x is None:
                continue
            f = x.find(A + tag)
            if f is not None and f.get('typeface') not in (None, ''):
                return f.get('typeface')
        return None


def _spacing(el, size):
    """pt of an lnSpc / spcBef / spcAft element; ('pct', k) for a percentage of line spacing."""
    if el is None:
        return None
    pct, pts = el.find(A + 'spcPct'), el.find(A + 'spcPts')
    if pts is not None:
        return ('pt', int(pts.get('val')) / 100)
    if pct is not None:
        return ('pct', int(pct.get('val')) / 100000)
    return None


# ---------- layout ----------
def _runs(p, para, theme, scale):
    """[(char, face, size_pt)] of one paragraph; line breaks as '\\n'."""
    out = []
    for r in p:
        tag = r.tag.split('}')[1]
        if tag not in ('r', 'br', 'fld'):
            continue
        rpr = r.find(A + 'rPr')
        size = int(para.rpr(rpr, 'sz', 1800)) / 100 * scale
        bold = para.rpr(rpr, 'b', '0') in ('1', 'true')
        if tag == 'br':
            out.append(('\n', None, size))
            continue
        t = r.find(A + 't')
        text = t.text if t is not None and t.text else ''
        lat = para.typeface(rpr, 'latin') or '+mn-lt'
        ea = para.typeface(rpr, 'ea') or '+mn-ea'
        lat, ea = theme.get(lat, lat), theme.get(ea, ea)
        caps = para.rpr(rpr, 'cap', 'none') == 'all'
        for ch in (text.upper() if caps else text):
            cj = bool(CJK.match(ch))
            fam = ea if cj else lat
            f = face(fam, bold, cj or fam == ea)
            if not f.has(ch) and not ch.isspace():
                f2 = face(None, bold, cj)
                f = f2 if f2.has(ch) else face(None, bold, True)
            out.append((ch, f, size))
    return out


def _break_ok(prev, ch):
    if ch in NO_START or prev in NO_END:
        return False
    return prev == ' ' or ch == ' ' or bool(CJK.match(prev)) or bool(CJK.match(ch))


def _wrap(chars, width, first_indent, indent, wrap):
    """Split [(char, face, size)] into lines [[(char, face, size, x)]] for a frame `width` pt wide."""
    lines, cur, x = [], [], first_indent
    last_ok = None                                   # index in cur after which a break is allowed
    for i, (ch, f, sz) in enumerate(chars):
        if ch == '\n':
            lines.append(cur); cur, x, last_ok = [], indent, None
            continue
        w = f.width(ch) * sz
        if wrap and cur and ch != ' ' and x + w > width + 0.01:
            if last_ok is not None and last_ok > 0:
                keep, rest = cur[:last_ok], cur[last_ok:]
            else:                                    # one word wider than the line: break by character
                keep, rest = cur, []
            lines.append(keep)
            x = indent
            cur = []
            for c in rest:
                if not cur and c[0] == ' ':
                    continue
                cur.append((c[0], c[1], c[2], x)); x += c[1].width(c[0]) * c[2]
            last_ok = None
            if not cur and ch == ' ':
                continue
        if cur and _break_ok(cur[-1][0], ch):
            last_ok = len(cur)
        cur.append((ch, f, sz, x)); x += w
    lines.append(cur)
    return lines


def _frame(txbody, bodies, tops, theme, box, block, line0, wrap_default=True, cell=False):
    """Words of one text frame laid out in box (x, y, w, h) pt. Returns (words, text height incl. insets, lines used)."""
    bp = [b.find(A + 'bodyPr') for b in [txbody] + bodies]
    bp = [b for b in bp if b is not None]

    def battr(name, default):
        for b in bp:
            if b.get(name) is not None:
                return b.get(name)
        return default

    def bchild(tag):
        for b in bp:
            c = b.find(A + tag)
            if c is not None:
                return c
            if any(b.find(A + t) is not None for t in ('normAutofit', 'spAutoFit', 'noAutofit')):
                return None                          # the nearest bodyPr that sets autofit decides
        return None

    if battr('vert', 'horz') not in ('horz',):
        return [], 0, line0
    x0, y0, w, h = box
    li, ri = int(battr('lIns', 91440)) / PT, int(battr('rIns', 91440)) / PT
    ti, bi = int(battr('tIns', 45720)) / PT, int(battr('bIns', 45720)) / PT
    wrap = battr('wrap', 'square' if wrap_default else 'none') != 'none'
    anchor = battr('anchor', 't')
    na = bchild('normAutofit')
    scale = int(na.get('fontScale', 100000)) / 100000 if na is not None else 1
    red = int(na.get('lnSpcReduction', 0)) / 100000 if na is not None else 0
    inner = max(w - li - ri, 1)
    laid, y = [], 0                                  # (line chars, baseline offset, line ascent, line descent)
    first = True
    for p in txbody.findall(A + 'p'):
        para = Para(p, bodies, tops)
        chars = _runs(p, para, theme, scale)
        end_sz = int(para.rpr(para.ends, 'sz', 1800)) / 100 * scale
        mar = int(para.attr('marL', 0)) / PT
        ind = int(para.attr('indent', 0)) / PT
        algn = para.attr('algn', 'l')
        ln = _spacing(para.child('lnSpc'), end_sz)
        bef = _spacing(para.child('spcBef'), end_sz)
        aft = _spacing(para.child('spcAft'), end_sz)
        size0 = chars[0][2] if chars else end_sz
        if bef and not first:
            y += bef[1] if bef[0] == 'pt' else bef[1] * size0 * 1.2
        first = False
        bullet = para.child('buNone') is None and (para.child('buChar') is not None or para.child('buAutoNum') is not None)
        first_x = mar + ind if not bullet else max(mar, mar + ind)
        lines = _wrap(chars, inner, first_x, mar, wrap) if chars else [[]]
        for line in lines:
            sz = max((c[2] for c in line), default=end_sz)
            f0 = max(line, key=lambda c: c[2])[1] if line else face(theme.get('+mn-lt', ''), False, True)
            asc, desc = f0.asc, f0.desc
            if ln and ln[0] == 'pt':
                adv = ln[1]
            else:                                    # single spacing = 1.2 x size in PowerPoint, whatever the font
                k = (ln[1] if ln else 1.0) - red
                # table cells: LibreOffice uses the font's own line height there; take the taller of the two so a row
                # that fits here fits in both renderers
                adv = (max(1.2, asc + desc) if cell else 1.2) * sz * k
            base = y + adv * asc / (asc + desc)
            # trailing spaces do not count for alignment
            vis = list(line)
            while vis and vis[-1][0] == ' ':
                vis.pop()
            right = (vis[-1][3] + vis[-1][1].width(vis[-1][0]) * vis[-1][2]) if vis else 0
            start = vis[0][3] if vis else 0
            shift = 0
            if algn == 'ctr':
                shift = (inner - (right - start)) / 2 - start
            elif algn == 'r':
                shift = inner - right
            laid.append((vis, base, shift))
            y += adv
        if aft:
            y += aft[1] if aft[0] == 'pt' else aft[1] * size0 * 1.2
    text_h = y
    full_h = text_h + ti + bi                       # spAutoFit frames are not grown: PowerPoint opens the deck with the
                                                    # stored size and overflows around the anchor, as LibreOffice does
    off = ti if anchor == 't' else (h - bi - text_h if anchor == 'b' else ti + (h - ti - bi - text_h) / 2)
    words, line_id = [], line0
    for vis, base, shift in laid:
        cur = None
        for ch, f, sz, x in vis:
            gx = x0 + li + x + shift
            gw = f.width(ch) * sz
            if ch == ' ':
                if cur:
                    words.append(cur); cur = None
                continue
            top, bot = y0 + off + base - f.asc * sz, y0 + off + base + f.desc * sz
            if cur is None:
                cur = [gx, top, gx + gw, bot, ch, line_id, block]
            else:
                cur[2] = gx + gw; cur[1] = min(cur[1], top); cur[3] = max(cur[3], bot); cur[4] += ch
        if cur:
            words.append(cur)
        line_id += 1
    return [tuple(w) for w in words], full_h, line_id


def _xfrm(sp):
    """(x, y, w, h) EMU of a shape element's own xfrm, or None."""
    for path in (f'{P}spPr/{A}xfrm', f'{P}xfrm', f'{P}grpSpPr/{A}xfrm'):
        x = sp.find(path)
        if x is not None:
            off, ext = x.find(A + 'off'), x.find(A + 'ext')
            if off is not None and ext is not None:
                return (int(off.get('x')), int(off.get('y')), int(ext.get('cx')), int(ext.get('cy')),
                        int(x.get('rot', 0)))
    return None


def _shapes(tree, ctx, tf, out, inherit=True):
    """Yield (element, (x, y, w, h) pt) for every sp / graphicFrame under tree; tf maps child -> slide coordinates."""
    for el in tree:
        tag = el.tag.split('}')[1]
        nv = el.find(f'.//{P}cNvPr')
        if nv is not None and nv.get('hidden') in ('1', 'true'):
            continue
        if tag == 'grpSp':
            x = el.find(f'{P}grpSpPr/{A}xfrm')
            if x is None:
                continue
            off, ext = x.find(A + 'off'), x.find(A + 'ext')
            choff, chext = x.find(A + 'chOff'), x.find(A + 'chExt')
            ox, oy = tf(int(off.get('x')), int(off.get('y')))
            sx0 = int(ext.get('cx')) / max(int(chext.get('cx')), 1) if chext is not None else 1
            sy0 = int(ext.get('cy')) / max(int(chext.get('cy')), 1) if chext is not None else 1
            cx0, cy0 = (int(choff.get('x')), int(choff.get('y'))) if choff is not None else (0, 0)
            k = _scale_of(tf)
            sub = _make_tf(ox, oy, cx0, cy0, sx0 * k[0], sy0 * k[1])
            _shapes(el, ctx, sub, out, inherit)
        elif tag in ('sp', 'graphicFrame'):
            xf = _xfrm(el)
            if xf is None and inherit and tag == 'sp':
                key = _ph_key(el)
                for tree2 in (ctx.lay_tree, ctx.mas_tree):
                    base = _find_ph(tree2, key)
                    if base is not None and _xfrm(base):
                        xf = _xfrm(base)
                        break
            if xf is None:
                continue
            x, y = tf(xf[0], xf[1])
            k = _scale_of(tf)
            rot = xf[4] % 21600000
            if rot not in (0, 10800000):
                continue
            out.append((el, (x / PT, y / PT, xf[2] * k[0] / PT, xf[3] * k[1] / PT)))


def _make_tf(ox, oy, cx0, cy0, sx, sy):
    def tf(x, y):
        return ox + (x - cx0) * sx, oy + (y - cy0) * sy
    tf.k = (sx, sy)
    return tf


def _scale_of(tf):
    return getattr(tf, 'k', (1, 1))


IDENT = _make_tf(0, 0, 0, 0, 1, 1)


def _cell(tc, x, w, y, h, tops, theme, block, line0):
    """Lay out one table cell: its margins and anchor take the place of a frame's insets and anchor."""
    body = tc.find(A + 'txBody')
    if body is None:
        return [], 0, line0
    from lxml import etree
    pr = tc.find(A + 'tcPr')
    get = (lambda n, d: pr.get(n, d)) if pr is not None else (lambda n, d: d)
    fake = etree.Element(A + 'txBody')
    bp = etree.SubElement(fake, A + 'bodyPr')
    for n, d in (('lIns', 'marL'), ('rIns', 'marR'), ('tIns', 'marT'), ('bIns', 'marB')):
        bp.set(n, str(get(d, 91440 if d in ('marL', 'marR') else 45720)))
    bp.set('anchor', get('anchor', 't'))
    for p in body.findall(A + 'p'):
        fake.append(p.__copy__())
    return _frame(fake, [], tops, theme, (x, y, w, h), block, line0, cell=True)


def _table(gf, box, ctx, theme, block, line0):
    tbl = gf.find(f'.//{A}tbl')
    if tbl is None:
        return [], block, line0
    cols = [int(c.get('w')) / PT for c in tbl.findall(f'{A}tblGrid/{A}gridCol')]
    k = box[2] / max(sum(cols), 1)
    cols = [c * k for c in cols]
    _, tops = ctx.chain(None)
    words, y = [], box[1]
    for tr in tbl.findall(A + 'tr'):
        rh = int(tr.get('h', 0)) / PT
        cells, xs = [], box[0]
        for ci, tc in enumerate(tr.findall(A + 'tc')):
            span = int(tc.get('gridSpan', 1))
            wdt = sum(cols[ci:ci + span]) if ci < len(cols) else 0
            if tc.get('hMerge') not in ('1', 'true') and tc.get('vMerge') not in ('1', 'true'):
                cells.append((tc, xs, wdt))
            xs += cols[ci] if ci < len(cols) else 0
        # pass 1: height each cell needs; pass 2: lay it out in the final row height (rows grow to fit)
        need = [_cell(tc, xs, wdt, y, rh, tops, theme, 0, 0)[1] for tc, xs, wdt in cells]
        row_h = max([rh] + need)
        for tc, xs, wdt in cells:
            ws, _, line0 = _cell(tc, xs, wdt, y, row_h, tops, theme, block, line0)
            words += ws
            block += 1
        y += row_h
    return words, block, line0


def slide_words(prs, slide):
    """[(x0, y0, x1, y1, text, line_id, block_id)] of one slide (pt), layout / master text boxes included."""
    ctx = Ctx(prs, slide)
    items = []
    show_master = slide._element.get('showMasterSp', '1') not in ('0', 'false')
    if show_master:
        for owner, tree in ((ctx.master, ctx.mas_tree), (ctx.layout, ctx.lay_tree)):
            if owner is ctx.master and ctx.layout._element.get('showMasterSp', '1') in ('0', 'false'):
                continue
            got = []
            _shapes(tree, ctx, IDENT, got, inherit=False)
            items += [(el, box) for el, box in got if _ph_key(el) is None]
    tree = slide._element.find(f'{P}cSld/{P}spTree')
    _shapes(tree, ctx, IDENT, items)
    words, block, line = [], 0, 0
    for el, box in items:
        if el.tag == P + 'graphicFrame':
            ws, block, line = _table(el, box, ctx, ctx.theme, block, line)
            words += ws
            continue
        body = el.find(P + 'txBody')
        if body is None:
            continue
        bodies, tops = ctx.chain(el)
        ws, _, line = _frame(body, bodies[1:], tops, ctx.theme, box, block, line)
        words += ws
        block += 1
    return words


def pages(pptx):
    prs = pptx if hasattr(pptx, 'slides') else Presentation(pptx)
    sw, sh = prs.slide_width / PT, prs.slide_height / PT
    return [(sw, sh, slide_words(prs, s)) for s in prs.slides]


if __name__ == '__main__':
    import argparse
    ap = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    ap.add_argument('pptx'); ap.add_argument('--slide', type=int)
    a = ap.parse_args()
    for no, (w, h, words) in enumerate(pages(a.pptx), 1):
        if a.slide and no != a.slide:
            continue
        print(f'slide {no}: {len(words)} words')
        for x in words[:40]:
            print('  ', [round(v, 1) for v in x[:4]], x[4], x[5], x[6])
    print('fonts:', used_fonts())
