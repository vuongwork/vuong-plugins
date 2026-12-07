"""Read a draw.io / diagrams.net file (.drawio, .drawio.xml): its pages, shapes and connections (standard library only).

A .drawio file is <mxfile> with one <diagram name=...> per page. A page holds an <mxGraphModel> either as XML or
compressed (the default of older draw.io): base64 of raw deflate of the URL-encoded XML. Inside, every object is an
<mxCell> (or a <UserObject>/<object> wrapping one, which carries the label and custom properties):
  vertex="1"  a shape: label (value, HTML or plain), style, geometry (x, y, width, height), parent (group / layer)
  edge="1"    a connection: source / target cell ids, label
Labels are HTML when the style has html=1: tags are dropped, <br> / <div> become line breaks, entities decoded.

  pages(path)        [{name, cells}] per page; cells = [{id, kind: shape|edge|text, label, shape, x, y, w, h,
                     parent, source, target, sp, tp (free end points of an edge), props}] in file order
  page_lines(page)   the page as stable text lines: shapes top-to-bottom then left-to-right, then connections
                     "A → B : label" by the labels of their ends (ids are random, labels are what people read);
                     a label placed on a connection (a cell inside the edge) is that connection's label; a free end
                     (drawn from a point) is the shape at that point

Source: written for vuong-docsync (vuong-plugins), in the style of shared/docread; candidate for shared/docread.
"""
import base64, html, re, urllib.parse, zlib
from xml.etree import ElementTree as ET

_BREAK = re.compile(r'<\s*(br|/div|/p|/li)\b[^>]*>', re.I)
_TAG = re.compile(r'<[^>]+>')


def _model(diagram):
    """The <mxGraphModel> of one <diagram>, inflating a compressed page."""
    m = diagram.find('mxGraphModel')
    if m is not None:
        return m
    text = (diagram.text or '').strip()
    if not text:
        return None
    raw = base64.b64decode(text)
    try:
        xml = zlib.decompress(raw, -15)
    except zlib.error:
        xml = zlib.decompress(raw)
    return ET.fromstring(urllib.parse.unquote(xml.decode('utf-8')))


def label_text(value, style=''):
    """A label as plain text (HTML labels flattened; line breaks kept as \\n)."""
    if not value:
        return ''
    s = value
    if 'html=1' in (style or '') or '<' in s:
        s = _TAG.sub('', _BREAK.sub('\n', s))
    s = html.unescape(s).replace('\xa0', ' ')
    return '\n'.join(' '.join(line.split()) for line in s.split('\n')).strip()


def _shape(style):
    """The kind of shape from its style: 'rhombus', 'ellipse', 'swimlane', 'text', ... ('rect' by default)."""
    parts = [p for p in (style or '').split(';') if p]
    if parts and '=' not in parts[0]:
        return parts[0]
    kv = dict(p.split('=', 1) for p in parts if '=' in p)
    return kv.get('shape', 'rect')


def image_of(style):
    """(assets/<sha1>.<ext>, bytes) of a picture embedded in a shape's style (image=data:image/png[;base64],...),
    ('<url>', None) for a linked one, None for no picture."""
    import hashlib
    kv = dict(p.split('=', 1) for p in (style or '').split(';') if '=' in p)
    src = kv.get('image')
    if not src:
        return None
    m = re.match(r'data:image/([\w+.-]+)(;base64)?,(.*)', src, re.S)
    if not m:
        return (src, None)
    try:
        data = base64.b64decode(urllib.parse.unquote(m.group(3)) + '===')
    except ValueError:
        return None
    ext = {'jpeg': 'jpg', 'svg+xml': 'svg'}.get(m.group(1).lower(), m.group(1).lower())
    return (f'assets/{hashlib.sha1(data).hexdigest()[:12]}.{ext}', data)


def _cells(model):
    """(mxCell, id, label, custom properties) of every cell; a <UserObject>/<object> carries the id and label of
    the <mxCell> inside it."""
    root = model.find('root')
    for el in (root if root is not None else []):
        if el.tag == 'mxCell':
            yield el, el.get('id'), el.get('value') or '', {}
        elif el.tag in ('UserObject', 'object') and el.find('mxCell') is not None:
            props = {k: v for k, v in el.attrib.items() if k not in ('id', 'label', 'placeholders')}
            yield el.find('mxCell'), el.get('id'), el.get('label') or '', props


def pages(path):
    root = ET.parse(path).getroot()
    if root.tag == 'mxGraphModel':                     # a bare model, no <mxfile>
        diagrams = [(root.get('name') or 'Page-1', root)]
    else:
        diagrams = [(d.get('name') or f'Page-{i + 1}', _model(d)) for i, d in enumerate(root.iter('diagram'))]
    out = []
    for name, model in diagrams:
        cells = []
        for c, cid, value, props in (_cells(model) if model is not None else []):
            style = c.get('style') or ''
            geo = c.find('mxGeometry')
            g = {k: float(geo.get(k) or 0) for k in ('x', 'y', 'width', 'height')} if geo is not None else {}
            kind = 'edge' if c.get('edge') == '1' else 'shape' if c.get('vertex') == '1' else None
            if kind is None:
                continue                               # the root and layer cells
            if kind == 'shape' and _shape(style) == 'text':
                kind = 'text'
            pts = {pt.get('as'): (float(pt.get('x') or 0), float(pt.get('y') or 0))
                   for pt in (geo.findall('mxPoint') if geo is not None else [])}
            cells.append({'sp': pts.get('sourcePoint'), 'tp': pts.get('targetPoint'), 'id': cid, 'kind': kind, 'label': label_text(value, style), 'shape': _shape(style),
                          'x': g.get('x', 0), 'y': g.get('y', 0), 'w': g.get('width', 0), 'h': g.get('height', 0),
                          'parent': c.get('parent'), 'source': c.get('source'), 'target': c.get('target'),
                          'props': props, 'image': image_of(style)})
        out.append({'name': name, 'cells': cells})
    return out


def page_lines(page):
    """Stable text of one page: shapes and texts in reading order, then connections by their ends' labels."""
    cells = page['cells']
    by_id = {c['id']: c for c in cells}

    def name(cid):
        c = by_id.get(cid)
        if c is None:
            return '(không nối)' if cid is None else f'#{cid}'
        return c['label'].replace('\n', ' ') or f'[{c["shape"]}]'

    edge_ids = {c['id'] for c in cells if c['kind'] == 'edge'}
    on_edge: dict = {}                      # labels placed on a connection are cells inside it (edgeLabel)
    for c in cells:
        if c['kind'] != 'edge' and c['parent'] in edge_ids and c['label']:
            on_edge.setdefault(c['parent'], []).append(c['label'].replace('\n', ' '))
    def place(c):
        """Absolute position: a child's geometry is relative to its container (lane, group)."""
        x, y, seen = c['x'], c['y'], {c['id']}
        p = by_id.get(c['parent'])
        while p is not None and p['kind'] == 'shape' and p['id'] not in seen:
            seen.add(p['id'])
            x, y = x + p['x'], y + p['y']
            p = by_id.get(p['parent'])
        return x, y

    def inside(c):
        """' (trong: Lane)': the labelled containers (swimlane, group, frame) a shape sits in, innermost first."""
        names, p, seen = [], by_id.get(c['parent']), set()
        while p is not None and p['kind'] == 'shape' and p['id'] not in seen:
            seen.add(p['id'])
            if p['label']:
                names.append(p['label'].replace('\n', ' '))
            p = by_id.get(p['parent'])
        return f' (trong: {" › ".join(names)})' if names else ''

    lines = []
    for c in sorted((c for c in cells if c['kind'] != 'edge' and c['parent'] not in edge_ids),
                    key=lambda c: (round(place(c)[1] / 10), place(c)[0])):
        pic = c.get('image')
        if not c['label'] and not c['props'] and not pic:
            continue
        label = c['label'].replace('\n', ' ⏎ ')
        props = ''.join(f' {{{k}={v}}}' for k, v in sorted(c['props'].items()))
        img = (f' ![ảnh]({pic[0]})' if pic[1] is not None else f' [ảnh liên kết: {pic[0]}]') if pic else ''
        shape = 'image' if pic else c['shape']
        text = f'{label}{props}{img}'.strip()
        lines.append(f'[{shape}] {text}{inside(c)}' if c['kind'] == 'shape' else f'{text}{inside(c)}')
    shapes = [c for c in cells if c['kind'] == 'shape' and c['parent'] not in edge_ids and c['w'] and c['h']]

    def at(pt, tol=12):
        """The smallest shape at a free end point of a connection (drawn from a point, not glued to a shape)."""
        if pt is None:
            return None
        x, y = pt
        hit = [c for c in shapes if c['x'] - tol <= x <= c['x'] + c['w'] + tol and c['y'] - tol <= y <= c['y'] + c['h'] + tol]
        return min(hit, key=lambda c: c['w'] * c['h'])['id'] if hit else None

    def edge(c):
        c = dict(c, source=c['source'] or at(c['sp']), target=c['target'] or at(c['tp']))
        labels = [c['label'].replace('\n', ' ')] if c['label'] else []
        labels += on_edge.get(c['id'], [])
        return f'{name(c["source"])} → {name(c["target"])}' + (f' : {" / ".join(labels)}' if labels else '')
    edges = sorted(edge(c) for c in cells if c['kind'] == 'edge')
    return lines + edges
