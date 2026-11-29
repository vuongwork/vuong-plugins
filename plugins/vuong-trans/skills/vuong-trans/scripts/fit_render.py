#!/usr/bin/env python3
"""Make translated slides readable and free of text running into other text, judged on the REAL render.

  python3 fit_render.py OUT.pptx --source SRC.pptx --slides auto|5,18 [--min-pt 8] [--rounds 8] [--out FIXED.pptx] [--work $W]
  auto = render both decks once, fix only slides with issues the source does not have.

The overflow estimate in apply_pptx.py cannot see how LibreOffice/PowerPoint really wrap text (table rows grow,
autofit boxes grow). So, one slide at a time (a one-slide copy renders in ~5 s instead of ~25 s for a deck):
  1. render the slide and list text-on-text collisions and words off the slide (check_render.py); issues already present in the SOURCE
     slide at the same spot are not the translation's fault and are ignored;
  2. for each shape holding a colliding word: widen it into free space once (plain text boxes), otherwise shrink its
     text by 7 % — never under --min-pt (readability);
  3. re-render; stop when clean, or when nothing can change any more (reported as a manual fix).
The same edits are replayed on the full deck, which is written to --out (default: overwrite OUT.pptx in place).
"""
import argparse, os, shutil, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: F401
from runlog import track
from pptx import Presentation
from pptx.util import Pt
from slide_subset import keep_slides
from check_render import problems, pages, to_pdf
from apply_pptx import free_area, run_size, height_needed, EMU

STEP = 0.93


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
    boxes = [s for s in slide.shapes if visible_box(s)]
    for w in words:
        x0, y0, x1, y1 = w[0], w[1] + (w[3] - w[1]) * .05, w[2], w[3] - (w[3] - w[1]) * .05   # full glyph height
        cx = (x0 + x1) / 2
        for s in boxes:
            l, t, r, b = s.left / EMU, s.top / EMU, (s.left + s.width) / EMU, (s.top + s.height) / EMU
            if l <= cx <= r and y1 > t and y0 < b and (y0 < t - 1 or y1 > b + 1 or x0 < l - 1 or x1 > r + 1):
                out.append({'page': 1, 'kind': 'SPILL', 'text': w[4], 'a': [x0, y0, x1, y1], 'b': [x0, y0, x1, y1]})
                break
    return out


def broken_words(slide, words):
    """Latin words cut in the middle by wrapping ("Nagoy" + "a"): rendered tokens that are not words of the slide."""
    import re
    latin = lambda t: [x.lower() for x in re.findall(r'[A-Za-zÀ-ỹ]+', t)]
    vocab = set()
    for s in slide.shapes:
        for tf in frames_of(s):
            vocab.update(latin(tf.text))
    return [{'page': 1, 'kind': 'BROKEN', 'text': w[4], 'a': list(w[:4]), 'b': list(w[:4])} for w in words
            if any(x not in vocab for x in latin(w[4]))]


def issues(pptx):
    """{slide_no: [issue]} for a whole deck from ONE render: collisions, box spills, broken words."""
    pdf = to_pdf(pptx)
    prs = Presentation(pptx)
    out = {}
    for r in problems(pdf):
        if r['kind'] in ('COLLISION', 'OFF'):
            out.setdefault(r['page'], []).append(r)
    for no, (_, _, words) in enumerate(pages(pdf), 1):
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


def collisions(pptx, baseline=()):
    """Issues of a one-slide deck minus what the source slide already had."""
    return new_issues(issues(pptx).get(1, []), baseline)


def fix_slide(full, src, no, min_pt, rounds, tmp):
    """Returns (edits [(shape_id, op, value)], remaining collisions)."""
    base_p = os.path.join(tmp, f'src_{no}.pptx')
    keep_slides(src, base_p, {no})
    baseline = collisions(base_p)
    one = os.path.join(tmp, f'one_{no}.pptx')
    keep_slides(full, one, {no})
    edits, widened = [], set()
    for _ in range(rounds):
        left = collisions(one, baseline)
        if not left:
            return edits, []
        prs = Presentation(one)
        sl, sw, sh = prs.slides[0], prs.slide_width, prs.slide_height
        targets, broken, off = {}, set(), set()
        for c in left:
            if c['kind'] == 'OFF':
                for s in off_owners(sl, c['a']):
                    targets[s.shape_id] = s
                    off.add(s.shape_id)
                continue
            for box in (c['a'], c['b']):
                for s in owners(sl, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2):
                    targets[s.shape_id] = s
                    if c['kind'] == 'BROKEN':
                        broken.add(s.shape_id)
        changed = False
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
        for sid, s in targets.items():
            if sid not in widened and getattr(s, 'has_table', False) and s.has_table:
                widened.add(sid)
                if rebalance_columns(s):
                    edits.append((sid, 'columns', [c.width for c in s.table.columns]))
                    changed = True
                    continue
            if sid not in widened and s.has_text_frame and s.shape_type != 6:
                widened.add(sid)
                right, _ = free_area(sl, s, sw, sh)
                if right - (s.left + s.width) > 6 * EMU:
                    edits.append((sid, 'width', int(right - s.left)))
                    s.width = int(right - s.left)
                    changed = True
                    continue
            if min_size(s) * STEP >= min_pt:
                edits.append((sid, 'shrink', STEP))
                shrink(s, STEP)
                changed = True
        if not changed:
            return edits, left
        prs.save(one)
    return edits, collisions(one, baseline)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('deck'); ap.add_argument('--source', required=True); ap.add_argument('--slides', required=True)
    ap.add_argument('--min-pt', type=float, default=8.0); ap.add_argument('--rounds', type=int, default=8)
    ap.add_argument('--out'); ap.add_argument('--work', help='work dir: run time is logged there (never next to the output)')
    a = ap.parse_args()
    if a.work:
        track(a.work, 'fit_render')
    tmp = tempfile.mkdtemp(prefix='vt_fit_')
    plan, manual = {}, {}
    if a.slides == 'auto':                # one render of each deck finds the slides with NEW issues
        src_i, out_i = issues(a.source), issues(a.deck)
        slides = sorted(no for no, found in out_i.items() if new_issues(found, src_i.get(no, [])))
        print(f'auto: {len(slides)} slide(s) with new issues: {slides}')
    else:
        slides = [int(x) for x in a.slides.split(',')]
    for no in slides:
        edits, left = fix_slide(a.deck, a.source, no, a.min_pt, a.rounds, tmp)
        plan[no] = edits
        print(f'slide {no}: {len(edits)} edit(s); ' + ('clean' if not left else f'{len(left)} collision(s) left: '
              + '; '.join(c['text'] for c in left[:4])))
        if left:
            manual[no] = [c['text'] for c in left]
    prs = Presentation(a.deck)
    for no, edits in plan.items():
        shapes = {s.shape_id: s for s in prs.slides[no - 1].shapes}
        for sid, op, v in edits:
            if op == 'width':
                shapes[sid].width = v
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
    prs.save(a.out or a.deck)
    shutil.rmtree(tmp, ignore_errors=True)
    print(f'{a.out or a.deck}: {sum(map(len, plan.values()))} edit(s); manual fixes needed on slides {sorted(manual)}'
          if manual else f'{a.out or a.deck}: all checked slides clean')


if __name__ == '__main__':
    main()
