#!/usr/bin/env python3
"""Make translated slides readable and free of text running into other text.

  python3 fit_render.py OUT.pptx --source SRC.pptx --slides auto|5,18 [--engine auto|layout|render] [--min-pt 8]
                        [--rounds 8] [--jobs 4] [--out FIXED.pptx] [--work $W]
  auto = check both decks, fix only slides with issues the source does not have.

Two judges of where text lands:
  - layout.py: font metrics, no program needed, ~0.1 s a slide — finds and fixes the issues (pass 1);
  - a real render (render.py: PowerPoint or LibreOffice, whichever this machine has, found at run time) confirms the
    whole deck once and fixes what pass 1 missed (pass 2, --jobs slides at once, ~5 s a render).
--engine layout skips the render (and says the result was not confirmed); --engine render uses only the renderer.
Per slide, on a one-slide copy, until clean or nothing can change (left = manual fix):
  1. list text-on-text collisions, words off the slide, text crossing its card's edge, words cut in two; issues the
     SOURCE slide already has at the same spot are not the translation's fault and are ignored;
  2. grow a card with its row, wrap a title, no-wrap a cut word, rebalance table columns, widen into free space, and
     only then shrink the text 7 % — never under --min-pt (readability);
  3. check again.
The edits are replayed on the full deck, written to --out (default: overwrite OUT.pptx in place).
"""
import argparse, os, shutil, sys, time
from concurrent.futures import ProcessPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: F401
from runlog import track, file_id
from pptx import Presentation
from pptx.util import Pt
from slide_subset import keep_slides
from check_render import find_problems
import layout, render
from apply_pptx import free_area, container_of, run_size, height_needed, EMU

STEP = 0.93
STALE_ROUNDS = 2                      # real-render rounds in a row with no fewer issues before a slide is left


def frames_of(shape):
    """All text frames inside a shape (text box, table cells, group children)."""
    if shape.shape_type == 6:
        for s in shape.shapes:
            yield from frames_of(s)
        return
    if shape.has_text_frame:
        yield shape.text_frame
    if getattr(shape, 'has_table', False) and shape.has_table:
        for row in shape.table.rows:
            for c in row.cells:
                yield c.text_frame


def min_size(shape):
    sizes = [run_size(p, r) for tf in frames_of(shape) for p in tf.paragraphs for r in p.runs]
    return min(sizes) if sizes else 0


def shrink(shape, k):
    for tf in frames_of(shape):
        for p in tf.paragraphs:
            for r in p.runs:
                r.font.size = Pt(round(run_size(p, r) * k, 1))


def table_height(t, widths):
    """Estimated table height (pt) for the given column widths (pt): each row is as tall as its tallest cell."""
    total = 0
    for row in t.rows:
        need = 0
        for ci, c in enumerate(row.cells):
            items = [(''.join(r.text for r in p.runs), run_size(p, p.runs[0])) for p in c.text_frame.paragraphs if p.runs]
            if items:
                need = max(need, height_needed(items, widths[ci] - 10, 1.0) + 4)
        total += max(need, row.height / EMU)
    return total


def rebalance_columns(shape):
    """Same table width, column widths moved to where the text needs them (a narrow label column wrapping
    "Tên công ty" onto two lines next to a half-empty value column). Returns True when the estimate improves."""
    t = shape.table
    cols = [c.width / EMU for c in t.columns]
    best, best_h = cols[:], table_height(t, cols)
    start_h = best_h
    total = sum(cols)
    if len(cols) == 2:                                    # exhaustive: line counts change in jumps, small steps stall
        for w0 in range(int(total * .15), int(total * .85), 2):
            w = [w0, total - w0]
            h = table_height(t, w)
            if h < best_h - 0.5 or (abs(h - best_h) <= 0.5 and abs(w0 - cols[0]) < abs(best[0] - cols[0])):
                best, best_h = w, h
    else:
        for _ in range(30):                               # move 4..60 pt between the pair that helps most
            cand = None
            for i in range(len(cols)):
                for j in range(len(cols)):
                    for d in range(4, 64, 4):
                        if i == j or best[j] - d < 24:
                            continue
                        w = best[:]
                        w[i] += d; w[j] -= d
                        h = table_height(t, w)
                        if h < best_h - 0.5 and (cand is None or h < cand[1]):
                            cand = (w, h)
            if cand is None:
                break
            best, best_h = cand
    if best_h >= start_h - 0.5:
        return False
    for c, w in zip(t.columns, best):
        c.width = int(w * EMU)
    return True


def owners(slide, x, y):
    """Every top-level shape with text whose box contains the point (pt): where a table spills over a heading, both
    the table and the heading are candidates (the smallest alone is usually the victim, not the cause)."""
    texty = [s for s in slide.shapes if any(True for _ in frames_of(s)) and s.left / EMU <= x <= (s.left + s.width) / EMU]
    inside = [s for s in texty if s.top / EMU <= y <= (s.top + s.height) / EMU]
    # rendered text can run below its shape (table rows and autofit boxes grow): the nearest text shape just above
    # the point is the likely cause
    above = [s for s in texty if (s.top + s.height) / EMU < y <= (s.top + s.height) / EMU + 60]
    if above:
        inside.append(max(above, key=lambda s: s.top + s.height))
    return inside


def collision_owners(slide, c):
    """(shapes to fix first, shapes to try when those cannot change) for a collision / broken word.
    Text on text where the shape holding the upper word ends above the lower word: that shape's text grew past its own
    box onto the next one (a title wrapping onto its subtitle) — fix it alone first, the shape below only as a fallback."""
    mid = lambda b: ((b[0] + b[2]) / 2, (b[1] + b[3]) / 2)
    up, lo = sorted((c['a'], c['b']), key=lambda b: b[1])
    (ux, uy), (lx, ly) = mid(up), mid(lo)
    if c['kind'] == 'COLLISION':
        grew = [s for s in owners(slide, ux, uy) if s.top / EMU <= uy <= (s.top + s.height) / EMU < ly]
        if grew:
            return grew, [s for s in owners(slide, lx, ly) if s.shape_id not in {g.shape_id for g in grew}]
    return owners(slide, ux, uy) + owners(slide, lx, ly), []


def nudge_down(s, need):
    """Room for the text above, taken from the empty bottom of the text shape below: its top moves down by `need` EMU,
    its bottom stays. Returns [(shape_id, 'top' | 'height', EMU)], or [] when its own text needs that room."""
    if not s.has_text_frame or s.shape_type == 6:
        return []
    items = [(''.join(r.text for r in p.runs), run_size(p, p.runs[0])) for p in s.text_frame.paragraphs if p.runs]
    text_h = (height_needed(items, s.width / EMU - 10, 1.0) + 6) * EMU if items else 0
    if s.height - text_h < need:
        return []
    return [(s.shape_id, 'top', s.top + need), (s.shape_id, 'height', s.height - need)]


def off_owners(slide, box):
    """Shape a word drawn OFF the slide belongs to: a one-line (no-wrap) text whose rendered line spills past its own
    box, so the word lies outside every shape — match on the vertical band only."""
    y = (box[1] + box[3]) / 2
    band = [s for s in slide.shapes if s.has_text_frame and s.shape_type != 6 and s.text_frame.text.strip()
            and s.top / EMU - 4 <= y <= (s.top + s.height) / EMU + 40]
    return [s for s in band if s.text_frame.word_wrap is False] or band


def wrap_centered(slide, s, sw):
    """Let a one-line text that runs off the slide wrap, over the slide's text column: same centre, as wide as the
    margin of the other text on the slide allows. Returns (left, width) in EMU."""
    lefts = [x.left for x in slide.shapes if x.shape_id != s.shape_id and any(True for _ in frames_of(x))]
    margin = max(4 * EMU, min(lefts + [s.left]))
    centre = s.left + s.width / 2
    half = max(min(centre, sw - centre) - margin, s.width / 2)
    return int(centre - half), int(2 * half)


def visible_box(s):
    """Shape whose edge a reader sees (filled or outlined): text crossing that edge looks broken."""
    try:
        return s.has_text_frame and s.shape_type != 6 and (s.fill.type == 1 or (s.line.fill.type == 1))
    except Exception:
        return False


def box_spills(slide, words):
    """Words that cross the edge of the filled / outlined shape they are written in."""
    out = []
    boxes = [(s.left / EMU, s.top / EMU, (s.left + s.width) / EMU, (s.top + s.height) / EMU, s.shape_id)
             for s in slide.shapes if visible_box(s)]
    for w in words:
        x0, y0, x1, y1 = w[0], w[1] + (w[3] - w[1]) * .05, w[2], w[3] - (w[3] - w[1]) * .05   # full glyph height
        cx = (x0 + x1) / 2
        for l, t, r, b, sid in boxes:
            if l <= cx <= r and y1 > t and y0 < b and (y0 < t - 1 or y1 > b + 1 or x0 < l - 1 or x1 > r + 1):
                out.append({'page': 1, 'kind': 'SPILL', 'text': w[4], 'a': [x0, y0, x1, y1], 'b': [x0, y0, x1, y1],
                            'box': sid})
                break
    return out


def room_below(slide, box, sh):
    """Free EMU under a card before the next shape below it (shapes drawn inside the card do not count)."""
    bottom = box.top + box.height
    inner = lambda x: (x.left >= box.left - EMU and x.left + x.width <= box.left + box.width + EMU
                       and box.top - EMU <= x.top < bottom)
    lim = sh - 4 * EMU
    for x in slide.shapes:
        if x.shape_id != box.shape_id and not inner(x) and x.top >= bottom - EMU \
                and x.left < box.left + box.width and x.left + x.width > box.left:
            lim = min(lim, x.top - 3 * EMU)
    return lim - bottom


def grow_box(slide, box, y1, sh):
    """Text running past the bottom of its card: make the card taller — with the cards beside it of the same top and
    height, so the row stays even. Into the free space below the row; when the next shapes sit right under it, the
    whole part of the slide below the row moves down together into the empty bottom of the slide.
    Returns [(shape_id, 'height' | 'top', EMU)], or [] when there is no room either way."""
    need = int((y1 + 3) * EMU) - (box.top + box.height)
    row = [x for x in slide.shapes if visible_box(x) and abs(x.top - box.top) <= EMU and abs(x.height - box.height) <= EMU]
    if need <= 0 or box.height < 24 * EMU:
        return []                     # a one-line label (12 pt high) is widened / shrunk instead
    taller = [(x.shape_id, 'height', x.height + need) for x in row]
    if min(room_below(slide, x, sh) for x in row) >= need:
        return taller
    bottom = max(x.top + x.height for x in row)
    left, right = min(x.left for x in row), max(x.left + x.width for x in row)
    below = [x for x in slide.shapes if x.top >= bottom - EMU]
    rest = [x for x in slide.shapes if x.top < bottom - EMU and x.top + x.height > bottom + EMU
            and x.left < right and x.left + x.width > left and not any(x.top >= r.top - EMU for r in row)]
    if not below or rest or max(x.top + x.height for x in below) + need > sh - 4 * EMU:
        return []                     # a shape spans the row's bottom edge, or the slide has no empty bottom
    return taller + [(x.shape_id, 'top', x.top + need) for x in below]


def broken_words(slide, words):
    """Latin words cut in the middle by wrapping ("Munic" + "h"): rendered tokens that are not words of the slide."""
    import re
    latin = lambda t: [x.lower() for x in re.findall(r'[A-Za-zÀ-ỹ]+', t)]
    vocab = set()
    for s in slide.shapes:
        for tf in frames_of(s):
            vocab.update(latin(tf.text))
    return [{'page': 1, 'kind': 'BROKEN', 'text': w[4], 'a': list(w[:4]), 'b': list(w[:4])} for w in words
            if any(x not in vocab for x in latin(w[4]))]


def word_pages(pptx, engine, keep=None):
    """Word boxes of every slide: 'layout' = font metrics (layout.py, no program needed), else the name of a renderer
    in render.py (a real render read back from its PDF)."""
    if engine == 'layout':
        return layout.pages(pptx)
    return render.pptx_pages(pptx, render.RENDERERS[engine], keep)


def issues(pptx, pgs=None, engine='layout', keep=None):
    """{slide_no: [issue]} for a whole deck from ONE layout / render (or the word boxes `pgs`): collisions,
    box spills, broken words. `keep`: path to keep the rendered PDF at."""
    prs = pptx if hasattr(pptx, 'slides') else Presentation(pptx)
    if pgs is None:
        pgs = word_pages(prs if engine == 'layout' else pptx, engine, keep)
    out = {}
    for r in find_problems(pgs):
        if r['kind'] in ('COLLISION', 'OFF'):
            out.setdefault(r['page'], []).append(r)
    for no, (_, _, words) in enumerate(pgs, 1):
        sl = prs.slides[no - 1]
        extra = box_spills(sl, words) + broken_words(sl, words)
        for r in extra:
            r['page'] = no
        if extra:
            out.setdefault(no, []).extend(extra)
    return out


def new_issues(found, baseline):
    near = lambda r, b: abs(r['a'][0] - b['a'][0]) + abs(r['a'][1] - b['a'][1]) < 30
    return [r for r in found if not any(near(r, b) for b in baseline)]


def collisions(pptx, baseline=(), engine='layout', keep=None):
    """Issues of a one-slide deck minus what the source slide already had."""
    return new_issues(issues(pptx, engine=engine, keep=keep).get(1, []), baseline)


def fix_slide(full, src, no, min_pt, rounds, tmp, baseline=None, engine='layout', keep=None):
    """Returns (edits [(shape_id, op, value)], remaining collisions) for slide `no` of deck `full`, judged by `engine`.
    `baseline` = issues of the source slide when already known (auto mode checked the whole source deck).
    `keep` (folder, renderer only): every render of the slide is copied to keep/slide_<no>.pdf — the last one shows
    the slide as delivered."""
    keep = os.path.join(keep, f'slide_{no}.pdf') if keep and engine != 'layout' else None
    if baseline is None:
        base_p = os.path.join(tmp, f'src_{no}_{engine}.pptx')
        keep_slides(src, base_p, {no})
        baseline = collisions(base_p, engine=engine)
    one = os.path.join(tmp, f'one_{no}_{engine}.pptx')
    keep_slides(full, one, {no})
    edits, widened, grown = [], set(), set()
    prs = Presentation(one)               # the layout engine reads this object; a renderer reads the saved file
    best, stale = None, 0
    for _ in range(rounds):
        left = collisions(prs if engine == 'layout' else one, baseline, engine, keep)
        if not left:
            return edits, []
        if engine != 'layout':            # a round = one real render (5-8 s a slide): give up after STALE_ROUNDS without
            stale = 0 if best is None or len(left) < best else stale + 1     # fewer issues (it ends as a manual fix)
            best = len(left) if best is None else min(best, len(left))
            if stale >= STALE_ROUNDS:
                return edits, left
        sl, sw, sh = prs.slides[0], prs.slide_width, prs.slide_height
        targets, fallback, nudges, broken, off = {}, {}, [], set(), set()
        changed = False
        low = {}                          # card -> lowest word spilling out of it
        for c in left:
            if c['kind'] == 'SPILL' and c.get('box'):
                low[c['box']] = max(low.get(c['box'], 0), c['a'][3])
        cards = {s.shape_id: s for s in sl.shapes}
        for bid, y1 in low.items():       # 1st choice for a card: grow it into the free space below (no smaller text)
            if bid in grown or bid not in cards:
                continue
            grown.add(bid)
            for sid, op, v in grow_box(sl, cards[bid], y1, sh):
                setattr(cards[sid], op, v)
                edits.append((sid, op, v))
                changed = True
        for c in left:
            if c['kind'] == 'SPILL' and c.get('box') in grown and changed:
                continue                  # re-render first: growing may already have fixed it
            if c['kind'] == 'OFF':
                for s in off_owners(sl, c['a']):
                    targets[s.shape_id] = s
                    off.add(s.shape_id)
                continue
            first, then = collision_owners(sl, c)
            for s in first:
                targets[s.shape_id] = s
                if c['kind'] == 'BROKEN':
                    broken.add(s.shape_id)
            for s in then:
                fallback[s.shape_id] = s
                up, lo = sorted((c['a'], c['b']), key=lambda b: b[1])
                nudges.append((s, int((up[3] - lo[1] + 2) * EMU)))
        for sid in list(off):             # a one-line title longer than the slide: wrap it over the text column
            s = targets[sid]
            if s.text_frame.word_wrap is False and (sid, 'nowrap', None) not in edits:   # no wrap/no-wrap ping-pong
                left, width = wrap_centered(sl, s, sw)
                s.text_frame.word_wrap = True
                s.left, s.width = left, width
                edits.append((sid, 'wrap', (left, width)))
                widened.add(sid)
                targets.pop(sid)
                changed = True
        for sid in list(broken):          # a word cut in two: let that label run on one line (render re-checks it)
            s = targets[sid]
            if s.has_text_frame and s.shape_type != 6 and s.text_frame.word_wrap is not False \
                    and not any(e[0] == sid and e[1] == 'wrap' for e in edits):
                s.text_frame.word_wrap = False
                edits.append((sid, 'nowrap', None))
                targets.pop(sid)
                changed = True
        def change(sid, s):
            """Rebalance a table / widen into free space once, then shrink 7 %. True when something changed."""
            if sid not in widened and getattr(s, 'has_table', False) and s.has_table:
                widened.add(sid)
                if rebalance_columns(s):
                    edits.append((sid, 'columns', [c.width for c in s.table.columns]))
                    return True
            if sid not in widened and s.has_text_frame and s.shape_type != 6:
                widened.add(sid)
                right, _ = free_area(sl, s, sw, sh)
                box = container_of(sl, s)
                if right - (s.left + s.width) <= 6 * EMU and box is not None and box.shape_id not in widened:
                    widened.add(box.shape_id)     # held by its card: widen the card into free space first
                    b_right, _ = free_area(sl, box, sw, sh)
                    if b_right - (box.left + box.width) > 6 * EMU:
                        edits.append((box.shape_id, 'width', int(b_right - box.left)))
                        box.width = int(b_right - box.left)
                        right, _ = free_area(sl, s, sw, sh)
                if right - (s.left + s.width) > 6 * EMU:
                    edits.append((sid, 'width', int(right - s.left)))
                    s.width = int(right - s.left)
                    return True
            if min_size(s) * STEP >= min_pt:
                edits.append((sid, 'shrink', STEP))
                shrink(s, STEP)
                return True
            return False

        for sid, s in targets.items():
            changed = change(sid, s) or changed
        if not changed:                   # the shape whose text grew cannot change: make room in the shape below
            for s, need in nudges:
                for sid, op, v in nudge_down(s, need):
                    setattr(s, op, v)
                    edits.append((sid, op, v))
                    changed = True
        if not changed:
            for sid, s in fallback.items():
                changed = change(sid, s) or changed
        if not changed:
            return edits, left
        if engine != 'layout':
            prs.save(one)
    return edits, collisions(prs if engine == 'layout' else one, baseline, engine, keep)


def replay(deck, plan, out):
    """Apply {slide_no: edits} found on one-slide copies to the full deck."""
    prs = Presentation(deck)
    for no, edits in plan.items():
        shapes = {s.shape_id: s for s in prs.slides[no - 1].shapes}
        for sid, op, v in edits:
            if op == 'width':
                shapes[sid].width = v
            elif op in ('height', 'top'):
                setattr(shapes[sid], op, v)
            elif op == 'wrap':
                shapes[sid].text_frame.word_wrap = True
                shapes[sid].left, shapes[sid].width = v
            elif op == 'nowrap':
                shapes[sid].text_frame.word_wrap = False
            elif op == 'columns':
                for c, w in zip(shapes[sid].table.columns, v):
                    c.width = w
            else:
                shrink(shapes[sid], v)
    prs.save(out)


def fix_pass(deck, source, slides, bases, engine, a, tmp, pool):
    """Fix `slides` of `deck` judged by `engine`: {slide: edits}, {slide: [issue text left]}. The layout engine runs
    in this process (fonts loaded once, ~0.1 s a check); a renderer runs --jobs slides at once."""
    n = len(slides)
    args = ([deck] * n, [source] * n, slides, [a.min_pt] * n, [a.rounds] * n, [tmp] * n, bases, [engine] * n,
            [a.keep_render] * n)
    results = list(map(fix_slide, *args)) if engine == 'layout' else list(pool.map(fix_slide, *args))
    plan, left = {}, {}
    for no, (edits, rest) in zip(slides, results):
        plan[no] = edits
        print(f'  slide {no}: {len(edits)} edit(s); ' + ('clean' if not rest else f'{len(rest)} issue(s) left: '
              + '; '.join(c['text'] for c in rest[:4])))
        if rest:
            left[no] = [c['text'] for c in rest]
    return plan, left


def new_slides(src_i, out_i, only=None):
    """Slides whose issues the source slide does not have (limited to `only`), and their source issues."""
    slides = sorted(no for no, found in out_i.items() if new_issues(found, src_i.get(no, []))
                    and (only is None or no in only))
    return slides, [src_i.get(no, []) for no in slides]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('deck'); ap.add_argument('--source', required=True); ap.add_argument('--slides', required=True)
    ap.add_argument('--min-pt', type=float, default=8.0); ap.add_argument('--rounds', type=int, default=8)
    ap.add_argument('--out'); ap.add_argument('--work', help='work dir: run time is logged there (never next to the output)')
    ap.add_argument('--engine', choices=['auto', 'layout', 'render'], default='auto',
                    help='auto: fix on font metrics, then confirm on a real render when this machine has a renderer '
                         'and fix what it still finds; layout: font metrics only; render: renderer only (old way)')
    ap.add_argument('--jobs', type=int, default=min(4, os.cpu_count() or 1),
                    help='slides rendered at the same time (one process + renderer each)')
    ap.add_argument('--keep-render', help='folder to keep the real render in: deck.pdf (the deck before the render '
                                          'pass) + slide_<n>.pdf for every slide that pass changed (as delivered)')
    a = ap.parse_args()
    info = track(a.work, 'fit_render') if a.work else {}
    tmp = render.tmpdir('fit')               # removed at exit, even on an error
    os.environ['VTRANS_TMP'] = tmp           # pool workers put their renders and LibreOffice profiles in it
    only = None if a.slides == 'auto' else {int(x) for x in a.slides.split(',')}
    r = None if a.engine == 'layout' else render.find()
    if a.engine == 'render' and r is None:
        raise SystemExit('fit_render: --engine render needs PowerPoint or LibreOffice; use --engine layout.')
    out = a.out or a.deck
    steps, t0 = [], time.time()
    with ProcessPoolExecutor(max(1, a.jobs)) as pool:
        if a.engine == 'render':
            deck1, left = a.deck, None
        else:                             # pass 1: font metrics, no renderer
            slides, bases = new_slides(issues(a.source), issues(a.deck), only)
            print(f'layout: {len(slides)} slide(s) with new issues: {slides}')
            plan, left = fix_pass(a.deck, a.source, slides, bases, 'layout', a, tmp, pool)
            deck1 = os.path.join(tmp, 'pass1.pptx')
            replay(a.deck, plan, deck1)
            steps.append(f'layout {len(slides)} fixed, {len(left)} left, {time.time() - t0:.1f}s')
            subs = {k: v for k, v in layout.used_fonts().items() if not any(k.lower() in x.lower() for x in v)}
            if subs:
                print('  fonts not on this machine, measured with: ' +
                      '; '.join(f'{k} -> {", ".join(v)}' for k, v in subs.items()))
        if r is not None:                 # confirm on a real render, fix what it still finds
            t1 = time.time()
            if a.keep_render:
                shutil.rmtree(a.keep_render, ignore_errors=True)
                os.makedirs(a.keep_render)
            deck_pdf = os.path.join(a.keep_render, 'deck.pdf') if a.keep_render else None
            src_i, out_i = pool.map(issues, (a.source, deck1), (None, None), (r.name, r.name), (None, deck_pdf))
            slides, bases = new_slides(src_i, out_i, only)
            print(f'{r.name}: {len(slides)} slide(s) with new issues' + (' after the layout pass' if deck1 != a.deck
                                                                         else '') + f': {slides}')
            plan, left = fix_pass(deck1, a.source, slides, bases, r.name, a, tmp, pool)
            replay(deck1, plan, out)
            steps.append(f'{r.name} found {len(slides)}, {len(left)} left, {time.time() - t1:.1f}s')
        else:
            shutil.copyfile(deck1, out)
            print('not confirmed on a real render (no PowerPoint / LibreOffice found, or --engine layout)')
    if a.work:
        info.update(input=file_id(a.deck, a.source), slides=a.slides, jobs=a.jobs, engine=a.engine,
                    renderer=r.name if r else 'none',
                    result='; '.join(steps) + (f'; left {sorted(left)}' if left else ''))
    shutil.rmtree(tmp, ignore_errors=True)
    print(f'{out}: manual fixes needed on slides {sorted(left)}' if left else
          f'{out}: all checked slides clean' + ('' if r else ' (font metrics only)'))


if __name__ == '__main__':
    main()
