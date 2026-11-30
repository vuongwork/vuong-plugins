"""Draft overlay regions for a picture from its OCR, so an overlay agent translates and checks instead of building every
region by hand (box merging and colour picking were most of an agent's turns).

For each picture NAME: IMGDIR/draft_NAME.json = regions in source-image pixels, one per sentence / cell / label:
  {"box": [x1,y1,x2,y2], "ocr": "OCR text of the merged lines (often wrong — read the image)", "text": "",
   "bg": "#rrggbb", "fg": "#rrggbb"}
OCR boxes still needing translation (src) are merged when they are lines of one block (small vertical gap, same left
edge / centre / overlap, similar height) or words of one line (small horizontal gap). bg = most common colour of a
thin ring just outside the box; fg = the colour inside the box farthest from bg.
The agent fills "text", fixes / merges / splits / adds regions, drops "ocr", and saves <lang>_NAME.json.

Usage: draft.py IMGDIR NAME [NAME ...]
"""
import json, os, sys
from collections import Counter
from PIL import Image


def _h(b):
    return b[3] - b[1]


def _w(b):
    return b[2] - b[0]


def same_block(a, b):
    """True when OCR boxes a and b belong to one region (lines of a paragraph / cell, or words of a line)."""
    h = min(_h(a), _h(b))
    if h <= 0 or max(_h(a), _h(b)) > 1.7 * h:
        return False
    v_overlap = min(a[3], b[3]) - max(a[1], b[1])
    h_gap = max(a[0], b[0]) - min(a[2], b[2])
    if v_overlap >= 0.5 * h:                                 # same line: words close together
        return h_gap <= 1.0 * h
    v_gap = max(a[1], b[1]) - min(a[3], b[3])
    if v_gap > 0.6 * h:
        return False
    x_overlap = min(a[2], b[2]) - max(a[0], b[0])
    return (x_overlap >= 0.3 * min(_w(a), _w(b)) or abs(a[0] - b[0]) <= h
            or abs((a[0] + a[2]) - (b[0] + b[2])) <= 2 * h)


def merge(boxes):
    """Groups of OCR lines ({box, text}) that form one region, in reading order."""
    parent = list(range(len(boxes)))

    def root(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for i in range(len(boxes)):
        for j in range(i + 1, len(boxes)):
            if same_block(boxes[i]['box'], boxes[j]['box']):
                parent[root(i)] = root(j)
    groups = {}
    for i, b in enumerate(boxes):
        groups.setdefault(root(i), []).append(b)
    out = [sorted(g, key=lambda b: (b['box'][1] // max(1, _h(b['box'])), b['box'][0])) for g in groups.values()]
    return sorted(out, key=lambda g: (min(b['box'][1] for b in g), min(b['box'][0] for b in g)))


def _hex(c):
    return '#%02x%02x%02x' % tuple(c[:3])


def colours(im, box):
    """(bg, fg) of a region: bg = most common colour of a 3 px ring outside the box, fg = the box colour farthest from it."""
    W, H = im.size
    x1, y1, x2, y2 = (max(0, box[0] - 3), max(0, box[1] - 3), min(W - 1, box[2] + 3), min(H - 1, box[3] + 3))
    px = im.load()
    q = lambda c: tuple(v // 8 * 8 for v in c[:3])
    ring = [px[x, y] for x in range(x1, x2 + 1, 2) for y in (y1, y2)] + \
           [px[x, y] for y in range(y1, y2 + 1, 2) for x in (x1, x2)]
    bg = Counter(map(q, ring)).most_common(1)[0][0]
    inner = Counter(q(px[x, y]) for x in range(box[0], box[2], 2) for y in range(box[1], box[3], 2))
    far = [(sum((a - b) ** 2 for a, b in zip(c, bg)), n, c) for c, n in inner.items()]
    far = [f for f in far if f[0] > 90 ** 2] or far          # clearly different from bg, else the farthest at all
    fg = max(far, key=lambda f: (f[0] > 90 ** 2, f[1], f[0]))[2] if far else (0, 0, 0)
    return _hex(bg), _hex(fg)


def draft(imgdir, name):
    with open(os.path.join(imgdir, f'ocr_{name}.json'), encoding='utf-8') as f:
        lines = [l for l in json.load(f) if l.get('src')]
    im = Image.open(os.path.join(imgdir, f'{name}.png')).convert('RGB')
    regions = []
    for g in merge(lines):
        box = [min(b['box'][0] for b in g), min(b['box'][1] for b in g),
               max(b['box'][2] for b in g), max(b['box'][3] for b in g)]
        bg, fg = colours(im, box)
        regions.append({'box': box, 'ocr': '\n'.join(b['text'] for b in g), 'text': '', 'bg': bg, 'fg': fg})
    path = os.path.join(imgdir, f'draft_{name}.json')
    with open(path, 'w', encoding='utf-8') as f:            # one region per line: cheap for the agent to read
        f.write('[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False) for r in regions) + '\n]\n')
    return len(lines), len(regions)


def main():
    if len(sys.argv) < 3:
        raise SystemExit(__doc__)
    for n in sys.argv[2:]:
        lines, regions = draft(sys.argv[1], n)
        print(f'{n}: {lines} OCR line(s) -> {regions} draft region(s)')


if __name__ == '__main__':
    main()
