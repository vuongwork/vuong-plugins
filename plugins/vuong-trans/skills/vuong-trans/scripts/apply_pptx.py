"""Write translations back into a .pptx, report or fix overflowing text, and swap in overlaid images.

Usage: apply_pptx.py SRC.pptx --maps "GLOB" --out OUT.pptx --target {vi,en,ja} [--keep keep.txt]
                     [--fit report|shrink|widen] [--report check.json] [--images IMGDIR] [--annotate-vi]
  --maps    glob of JSON files {source: translation} (merged)
  --images  dir produced by extract_images.py; uses out/<name>.png where present (meta.json maps them to shapes)
  Run --help for the other options.
"""
import argparse, glob, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from runlog import track
import common  # noqa: F401  (UTF-8 stdout on Windows)
from pptx import Presentation
from pptx.util import Pt
from pptx_text import para_text, set_para_text, master_layout_frames

JP = re.compile(r'[぀-ヿ㐀-鿿ｦ-ﾟ]')
A = '{http://schemas.openxmlformats.org/drawingml/2006/main}'
R_EMBED = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}embed'


def walk(shapes):
    for s in shapes:
        if s.shape_type == 6:
            yield from walk(s.shapes)
        else:
            yield s


def em(s):
    """Approximate rendered width in ems: CJK/full-width ≈ 1, Latin ≈ 0.55."""
    return sum(1.0 if ord(c) > 0x2e80 else 0.6 for c in s)      # 0.6: Vietnamese diacritics / bold run wider than plain Latin


def run_size(para, r):
    if r.font.size is not None:
        return r.font.size.pt
    d = para._p.find('.//' + A + 'defRPr')
    return int(d.get('sz')) / 100 if d is not None and d.get('sz') else 18.0


def height_needed(texts_sizes, width, k):
    """Estimated text height (pt) after wrapping at `width` with sizes scaled by k (incl. paragraph spacing)."""
    h = 0
    for text, size in texts_sizes:
        sz = size * k
        lines = max(1, -(-em(text) * sz // max(width, 1)))
        h += lines * sz * 1.25 + sz * 0.3
    return h


def frames(prs):
    """(slide_no, text_frame, usable width pt, usable height pt, shape|None); table cells / notes -> shape None."""
    for no, sl in enumerate(prs.slides, 1):
        for s in walk(sl.shapes):
            if s.has_text_frame:
                yield no, s.text_frame, s.width.pt - 14, s.height.pt - 7, s
            if getattr(s, 'has_table', False) and s.has_table:
                t = s.table
                for row in t.rows:
                    for ci, c in enumerate(row.cells):
                        yield no, c.text_frame, t.columns[ci].width.pt - 10, row.height.pt - 4, None
        if sl.has_notes_slide:
            yield no, sl.notes_slide.notes_text_frame, 1e9, 1e9, None


def group_key(shape, size):
    """Frames of the same kind (same base shape name + same original size) must keep one font size."""
    name = re.sub(r'[\d_;:\-\s]+$', '', re.sub(r'\d+', '#', shape.name)) if shape is not None else 'cell'
    return (name, round(size, 1))


EMU = 12700


def free_area(slide, s, sw, sh, width=None):
    """Right / bottom limit (EMU) the frame `s` can grow to without touching another shape or leaving the shape
    that contains it (a text box on a coloured card stays inside the card)."""
    w = width or s.width
    others = [x for x in slide.shapes if x.shape_id != s.shape_id]
    inside = lambda x: (x.left <= s.left and x.top <= s.top and x.left + x.width >= s.left + w
                        and x.top + x.height >= s.top + s.height)
    gap = 2 * EMU
    right = min([sw - 4 * EMU] + [x.left + x.width - gap for x in others if inside(x)])
    bottom = min([sh - 4 * EMU] + [x.top + x.height - gap for x in others if inside(x)])
    for x in others:
        if inside(x):
            continue
        if x.left < s.left + w and x.left + x.width > s.left and x.top >= s.top + 4 * EMU:
            bottom = min(bottom, x.top - gap)                       # shape starting below s's top (stacked boxes may touch)
        if x.top < s.top + s.height and x.top + x.height > s.top and x.left >= s.left + s.width - gap:
            right = min(right, x.left - gap)                        # shape to the right
    return right, bottom


def container_of(slide, s):
    """The smallest shape that fully contains `s` (the card a text box sits in), or None."""
    boxes = [x for x in slide.shapes if x.shape_id != s.shape_id and x.left <= s.left and x.top <= s.top
             and x.left + x.width >= s.left + s.width and x.top + x.height >= s.top + s.height]
    return min(boxes, key=lambda x: x.width * x.height) if boxes else None


def push_down(slide, s, extra):
    """Make room under `s` by moving the shapes stacked below it (same card / container) down into the container's
    free space at the bottom. Returns the EMU gained (0 when there is no container or no slack)."""
    others = [x for x in slide.shapes if x.shape_id != s.shape_id]
    box = container_of(slide, s)                                         # the card s sits in
    if box is None:
        return 0
    inside = lambda x: (x is not box and x.left >= box.left - EMU and x.top >= box.top - EMU
                        and x.left + x.width <= box.left + box.width + EMU and x.top + x.height <= box.top + box.height + EMU)
    below = [x for x in others if inside(x) and x.top >= s.top + 4 * EMU
             and x.left < s.left + s.width and x.left + x.width > s.left]
    if not below:
        return 0
    stack = [x for x in others if inside(x) and x.top >= min(b.top for b in below)]   # everything lower in the card
    slack = box.top + box.height - 4 * EMU - max(x.top + x.height for x in stack)
    d = int(min(extra, slack))
    if d <= 0:
        return 0
    for x in stack:
        x.top = x.top + d
    return d


def scale_runs(tf, k):
    for para in tf.paragraphs:
        for r in para.runs:
            r.font.size = Pt(round(run_size(para, r) * k, 1))


def fit_auto(prs, over, min_pt):
    """Readable and not over other content, per frame: 1) grow the frame into free space below, 2) then to the right,
    3) only then shrink the font, never under `min_pt`. The overflow estimate is pessimistic (sample deck: 210 frames
    estimated, 17 slides really collided), so a frame that "still does not fit" gets all free space + the floor size;
    check_render.py on the result is the judge, and what it still reports is fixed by hand."""
    sw, sh = prs.slide_width, prs.slide_height
    log = []
    for o in over:
        s, tf, tr = o['_shape'], o['_tf'], o['_tr']
        where = f"slide {o['slide']} {s.name if s is not None else 'table cell'}"
        floor = min(1.0, min_pt / min(sz for _, sz in tr))
        movable = s is not None and not s._element.getparent().tag.endswith('grpSp')
        if o['_nowrap']:
            need = max(max(em(l) for l in t.split('\n')) * sz for t, sz in tr) + 14
            if movable:
                right, _ = free_area(prs.slides[o['slide'] - 1], s, sw, sh)
                if s.left + need * EMU <= right:
                    s.width = int(need * EMU)
                    log.append(f'{where}: widened to {need:.0f}pt')
                    continue
                room = (right - s.left) / EMU
            else:
                room = o['_w'] + 14
            k = room / need
            if k >= floor:
                scale_runs(tf, k)
                log.append(f'{where}: font x{k:.2f}')
            else:
                scale_runs(tf, floor)
                log.append(f'{where}: font x{floor:.2f} (floor {min_pt}pt; needs {need:.0f}pt width, {room:.0f}pt free)')
            continue
        if not movable:                   # table cell / grouped shape: cannot move, only a readable shrink
            k = 1.0
            while k > floor and height_needed(tr, o['_w'], k) > o['_h']:
                k -= 0.05
            if height_needed(tr, o['_w'], k) <= o['_h']:
                scale_runs(tf, k)
                log.append(f'{where}: font x{k:.2f}')
            else:                         # the estimate is pessimistic: go to the readable floor, check_render decides
                scale_runs(tf, floor)
                log.append(f'{where}: font x{floor:.2f} (floor {min_pt}pt; estimate says still tight)')
            continue
        slide = prs.slides[o['slide'] - 1]
        right, bottom = free_area(slide, s, sw, sh)
        h_need = lambda w_pt, k: height_needed(tr, w_pt - 14, k) + 7
        short = s.top + h_need(s.width.pt, 1.0) * EMU - bottom
        if short > 0:                     # stacked text in a card: push the lower shapes down into the card's slack
            got = push_down(slide, s, short)
            if got:
                bottom += got
                log.append(f'{where}: pushed shapes below down {got / EMU:.0f}pt')
        if s.top + h_need(s.width.pt, 1.0) * EMU <= bottom:
            s.height = int(h_need(s.width.pt, 1.0) * EMU)
            log.append(f'{where}: taller ({s.height.pt:.0f}pt)')
            continue
        w2 = right - s.left
        _, bottom2 = free_area(slide, s, sw, sh, width=w2)
        if w2 > s.width and s.top + h_need(w2 / EMU, 1.0) * EMU <= bottom2:
            s.width, s.height = int(w2), int(h_need(w2 / EMU, 1.0) * EMU)
            log.append(f'{where}: wider + taller ({s.width.pt:.0f}x{s.height.pt:.0f}pt)')
            continue
        best_w, best_b = (w2, bottom2) if w2 > s.width else (s.width, bottom)
        avail = (best_b - s.top) / EMU
        k = 1.0
        while k > floor and h_need(best_w / EMU, k) > avail:
            k -= 0.05
        if h_need(best_w / EMU, k) <= avail and k >= floor - 1e-9:
            s.width, s.height = int(best_w), int(min(avail, h_need(best_w / EMU, k)) * EMU)
            scale_runs(tf, k)
            log.append(f'{where}: grown + font x{k:.2f}')
        else:                             # best effort: all free space + readable floor; check_render decides
            s.width, s.height = int(best_w), int(max(EMU, best_b - s.top))
            scale_runs(tf, floor)
            log.append(f'{where}: grown + font x{floor:.2f} (floor {min_pt}pt; estimate says still tight)')
    return log


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src')
    ap.add_argument('--maps', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--images')
    ap.add_argument('--target', choices=['vi', 'en', 'ja'], help='target language; enables the leftover check for every source language')
    ap.add_argument('--keep', help='keep.txt (terms allowed to stay as written)')
    ap.add_argument('--fit', choices=['report', 'shrink', 'widen', 'auto'], default='report',
                    help='overflowing frames: report = change nothing, list them (default; ask the user); '
                         'shrink = smaller font, the same scale for every frame of the same kind; '
                         'widen = keep the original size, widen the frame and push right-hand neighbours')
    ap.add_argument('--report', help='write overflow + leftover lists as JSON here (work dir, not the user folder)')
    ap.add_argument('--min-scale', type=float, default=0.6)
    ap.add_argument('--min-pt', type=float, default=8.0, help='auto: never shrink text below this size (readability)')
    ap.add_argument('--only-slides', help='auto: fix only these slides (comma list, e.g. the slides check_render.py reported)')
    ap.add_argument('--annotate-vi', action='store_true',
                    help='append Vietnamese meaning in brackets to English WMS terms, first occurrence per slide (annotate_vi.py)')
    a = ap.parse_args()
    track(os.path.dirname(os.path.abspath(a.maps)), 'apply_pptx')
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from langcheck import foreign_words, load_keep, JP as JPc, VI as VIc
    keep = load_keep(a.keep) if a.keep else []

    tmap = {}
    for f in sorted(glob.glob(a.maps)):
        tmap.update(json.load(open(f, encoding='utf-8')))
    prs = Presentation(a.src)
    SW = prs.slide_width

    if a.annotate_vi:
        from annotate_vi import annotate
    seen = {}
    left, review, over = [], [], []
    for slide_no, tf, width, height, shape in frames(prs):
        ja, tr = [], []
        for para in tf.paragraphs:
            runs = para.runs
            if not runs:
                continue
            text = para_text(para)
            size = run_size(para, runs[0])
            ja.append((text, size))
            new = tmap.get(text)
            out = text if new is None else new
            # leftover check against the TARGET language (any source language)
            if a.target:
                src_script = (JPc.search(out) and a.target != 'ja') or (VIc.search(out) and a.target != 'vi')
                fw = foreign_words(out, a.target, keep)
                if src_script and fw:
                    left.append({'slide': slide_no, 'text': out, 'words': fw})
                elif fw and out == text:
                    review.append({'slide': slide_no, 'text': out, 'words': fw})
            elif new is None and JP.search(text):
                left.append({'slide': slide_no, 'text': text, 'words': []})
            if new is None:
                tr.append((text, size))
                continue
            if a.annotate_vi:
                new = annotate(new, seen.setdefault(slide_no, set()))
            tr.append((new, size))
            set_para_text(para, new)
        if not tr:
            continue
        budget = max(height, height_needed(ja, width, 1.0))
        nowrap = tf.word_wrap is False
        line_w = lambda items, k: max(max(em(l) for l in t.split('\n')) * sz * k for t, sz in items)
        if nowrap:     # single-line frames: compare line width, not height
            src_w = max(width, line_w(ja, 1.0))
            if line_w(tr, 1.0) <= src_w * 1.02:
                continue
            k = max(a.min_scale, src_w / line_w(tr, 1.0))
            over.append({'slide': slide_no, 'shape': shape.name if shape is not None else '(table cell/notes)',
                         'text': tr[0][0][:60], 'size': tr[0][1], 'scale_to_fit': round(k, 2),
                         'extra_width_pt': round(line_w(tr, 1.0) - width), '_tf': tf, '_shape': shape,
                         '_key': group_key(shape, tr[0][1]), '_k': k, '_need_w': line_w(tr, 1.0) + 14,
                         '_tr': tr, '_nowrap': True, '_w': width, '_h': height})
            continue
        if height_needed(tr, width, 1.0) <= budget * 1.05:
            continue
        k = 1.0
        while k > a.min_scale and height_needed(tr, width, k) > budget * 1.05:
            k -= 0.05
        need_w = width
        while need_w < width * 4 and height_needed(tr, need_w, 1.0) > budget * 1.05:
            need_w += 6
        over.append({'slide': slide_no, 'shape': shape.name if shape is not None else '(table cell/notes)',
                     'text': tr[0][0][:60], 'size': tr[0][1], 'scale_to_fit': round(k, 2),
                     'extra_width_pt': round(need_w - width), '_tf': tf, '_shape': shape,
                     '_key': group_key(shape, tr[0][1]), '_k': k, '_need_w': need_w + 14,
                     '_tr': tr, '_nowrap': False, '_w': width, '_h': budget * 1.05})

    changed = []
    if a.fit == 'shrink':
        gk = {}
        for o in over:
            gk[o['_key']] = min(gk.get(o['_key'], 1.0), o['_k'])
        for slide_no, tf, width, height, shape in frames(prs):
            runs0 = [p for p in tf.paragraphs if p.runs]
            if not runs0:
                continue
            key = group_key(shape, run_size(runs0[0], runs0[0].runs[0]))
            if key in gk:
                for para in tf.paragraphs:
                    for r in para.runs:
                        r.font.size = Pt(max(6, round(run_size(para, r) * gk[key], 1)))
                changed.append(f'slide {slide_no} {shape.name if shape is not None else "cell"}: x{gk[key]:.2f}')
    elif a.fit == 'widen':
        for o in over:
            s = o['_shape']
            if s is None:
                o['note'] = 'table cell / notes: cannot widen, fix by hand'
                continue
            sl = prs.slides[o['slide'] - 1]
            old_right = s.left + s.width
            new_w = min(int(o['_need_w'] * 12700), SW - s.left - 91440)
            delta = new_w - s.width
            if delta <= 0:
                continue
            s.width = new_w
            for x in walk(sl.shapes):        # push neighbours on the same row that start right of the frame
                if x.shape_id != s.shape_id and abs(x.top - s.top) < s.height and x.left >= old_right - 12700:
                    x.left = min(x.left + delta, SW - x.width)
            hits = [x.name for x in walk(sl.shapes) if x.shape_id != s.shape_id and x.left < s.left + s.width and x.left + x.width > s.left
                    and x.top < s.top + s.height and x.top + x.height > s.top and x.left < old_right]
            changed.append(f'slide {o["slide"]} {s.name}: +{delta / 12700:.0f}pt' + (f'  (touches: {", ".join(hits[:3])})' if hits else ''))
            if new_w < o['_need_w'] * 12700:
                changed[-1] += '  (slide edge reached: still overflows)'
    elif a.fit == 'auto':
        only = {int(x) for x in a.only_slides.split(',')} if a.only_slides else None
        changed += fit_auto(prs, [o for o in over if only is None or o['slide'] in only], a.min_pt)
    # master / layout text boxes (document numbers, footers drawn as plain text) — same paragraph keys as extract.py
    for tf in master_layout_frames(prs):
        for para in tf.paragraphs:
            new = tmap.get(para_text(para))
            if new is not None and para.runs:
                set_para_text(para, new)

    swapped = 0
    if a.images:
        meta = json.load(open(os.path.join(a.images, 'meta.json'), encoding='utf-8'))
        for m in meta:
            out = os.path.join(a.images, 'out', m.get('dup_of', m['name']) + '.png')   # duplicates reuse the original's overlay
            if not os.path.exists(out):
                continue
            sl = prs.slides[m['slide'] - 1]
            shp = [x for x in walk(sl.shapes) if x.shape_id == m['shape_id']][0]
            _, rid = sl.part.get_or_add_image_part(out)
            shp._element.xpath('.//a:blip')[0].set(R_EMBED, rid)
            swapped += 1

    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    prs.save(a.out)
    print(f'{a.out}\n  leftover source-language paragraphs: {len(left)}; unchanged non-target paragraphs to review: {len(review)};'
          f' overflowing frames: {len(over)} (fit={a.fit}); images swapped: {swapped}')
    for t in left[:20]:
        print('   LEFT  ', t['slide'], t['text'][:90])
    for t in review[:40]:
        print('   REVIEW', t['slide'], t['text'][:70], '->', t['words'][:4])
    if a.fit == 'report':
        for o in over[:60]:
            print(f"   OVER   slide {o['slide']} {o['shape'][:30]} {o['size']}pt '{o['text'][:30]}' shrink x{o['scale_to_fit']} or +{o['extra_width_pt']}pt width")
        if over:
            print('  -> ask the user: --fit shrink (uniform per kind) or --fit widen (keep size, widen frame)')
    for c in changed:
        print('   FIT   ', c)
    if a.report:
        json.dump({'left': left, 'review': review, 'overflow': [{k: v for k, v in o.items() if not k.startswith('_')} for o in over],
                   'fit_changes': changed}, open(a.report, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
