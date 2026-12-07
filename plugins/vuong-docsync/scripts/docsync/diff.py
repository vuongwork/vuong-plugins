"""Row-aligned diff between two workbook versions.

Rows are aligned by content (like a text diff), so deleting one row does not
report every row below it as changed. Changed rows are compared cell by cell,
and consecutive rows with the same change are grouped ("rows 13–21").
"""
from __future__ import annotations

import bisect
import difflib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from openpyxl.utils import column_index_from_string, get_column_letter

from .convert import Row, Sheet, column_labels, labelled

NONE = "(none)"


@dataclass
class Event:
    kind: str                 # "~" modified, "+" inserted, "-" deleted
    old: int | None
    new: int | None
    changes: tuple            # ((col, before, after), ...)


def _col_key(col: str):
    from openpyxl.utils import column_index_from_string
    letters = "".join(ch for ch in col.split("-")[0] if ch.isalpha())
    return column_index_from_string(letters), col


_STYLE = re.compile(r"(?:^∅ | {2})\{((?:fill|color|bold|italic|strike|underline)[^{}]*)\}")


def _split_style(text: str) -> tuple[str, frozenset]:
    """'abc  {fill:#FF0 bold}  [note: x]' -> ('abc  [note: x]', {'fill:#FF0', 'bold'})"""
    m = None
    for m in _STYLE.finditer(text):
        pass
    if m is None:
        return text, frozenset()
    rest = (text[:m.start()] + ("∅" if text.startswith("∅ {") else "") + text[m.end():]).strip()
    return rest, frozenset(m.group(1).split())


def _base(col: str) -> str:
    return col.split("↓")[0]


def _changes(a: Row | None, b: Row | None) -> tuple:
    """Typed changes of one row:
       ("cell", col, before, after)   value changed / added / removed
       ("style", cols, delta)         only formatting changed (grouped)
       ("merge", old_col, new_col)    only the merged range changed"""
    ca = {_base(c.col): c for c in a.cells} if a else {}
    cb = {_base(c.col): c for c in b.cells} if b else {}
    cells, styles, merges = [], {}, []
    for key in sorted(set(ca) | set(cb), key=_col_key):
        x, y = ca.get(key), cb.get(key)
        if x and y and x.col == y.col and x.text == y.text:
            continue
        if x and y:
            vx, sx = _split_style(x.text)
            vy, sy = _split_style(y.text)
            if vx == vy:
                if x.col != y.col:
                    merges.append(("merge", x.col, y.col))
                if sx != sy:
                    delta = " ".join([f"+{t}" for t in sorted(sy - sx)] + [f"-{t}" for t in sorted(sx - sy)])
                    styles.setdefault(delta, []).append(y.col)
                continue
        cells.append(("cell", (y or x).col if not (x and y) or x.col == y.col else f"{x.col}→{y.col}",
                      x.text if x else NONE, y.text if y else NONE))
    out = cells + merges + [("style", ", ".join(cols), delta) for delta, cols in styles.items()]
    return tuple(out)


MATCH = 0.5          # least likeness for two rows to be one row, edited
MOVE = 0.8           # least likeness for a removed row and an added row elsewhere to be one row, moved
_DP_LIMIT = 250_000  # larger change blocks (old rows x new rows) are paired greedily


def _cells(r: Row, ignore: frozenset = frozenset()) -> dict[str, str]:
    return {c.col: c.text for c in r.cells if _base(c.col) not in ignore}


def _key_line(r: Row, ignore: frozenset = frozenset()) -> str:
    """The row as text, without counter columns ('No.' renumbered after an insert is not an edit)."""
    kept = [c for c in r.cells if _base(c.col) not in ignore]
    if not ignore or not kept:      # nothing but its number: the number is all that tells it apart
        return r.line()
    return " | ".join(f"{c.col}: {c.text}" for c in kept)


def counter_columns(*sheets: Sheet) -> frozenset:
    """Columns that number the rows (1, 2, 3 ... going down): renumbered on every insert or delete,
    so they say nothing about which row is which. Found from the values, not from a column name."""
    out = set()
    for sh in sheets:
        seq: dict[str, list[int]] = {}
        for r in sh.rows:
            for c in r.cells:
                v = _split_style(c.text)[0].strip().rstrip(".")
                if v.isdigit():
                    seq.setdefault(_base(c.col), []).append(int(v))
        for col, vals in seq.items():
            steps = sum(1 for x, y in zip(vals, vals[1:]) if y == x + 1)
            if len(vals) >= 5 and steps >= 0.8 * (len(vals) - 1):
                out.add(col)
    return frozenset(out)


def key_column(old: Sheet, new: Sheet, ignore: frozenset = frozenset()) -> str | None:
    """The leftmost column that names the rows (an ID / code column): in both versions its values are
    short, all different, and on most rows. Found from the values, not from a column name."""
    def unique_cols(sh: Sheet) -> set[str]:
        vals: dict[str, list[str]] = {}
        for r in sh.rows:
            for c in r.cells:
                v = _split_style(c.text)[0].strip()
                if v and v != "∅" and _base(c.col) not in ignore:
                    vals.setdefault(_base(c.col), []).append(v)
        n = len(sh.rows)
        return {col for col, vs in vals.items()
                if len(vs) >= 5 and len(vs) >= 0.8 * n and len(set(vs)) == len(vs) and max(map(len, vs)) <= 30}
    both = unique_cols(old) & unique_cols(new)
    return min(both, key=_col_key) if both else None


def _key_of(r: Row, key: str | None) -> str | None:
    if key is None:
        return None
    return next((_split_style(c.text)[0].strip() for c in r.cells if _base(c.col) == key), None) or None


class Anchors(dict):
    """old row -> new row, with .new = the anchored new rows."""
    @property
    def new(self) -> set[int]:
        if getattr(self, "_new", None) is None or len(self._new) != len(self):
            self._new = set(self.values())
        return self._new


def anchors(old: Sheet, new: Sheet, ignore: frozenset = frozenset(), key: str | None = None) -> Anchors:
    """Rows that can only be one another, wherever they are (old row -> new row): the same key value, or
    the same text (counters aside) found once in each version. A sorted table keeps them all; a row
    anchored elsewhere is never paired with another row by likeness."""
    def unique(sh: Sheet, f) -> dict[str, int]:
        seen: dict[str, list[int]] = {}
        for r in sh.rows:
            k = f(r)
            if k:
                seen.setdefault(k, []).append(r.number)
        return {k: v[0] for k, v in seen.items() if len(v) == 1}
    out = Anchors()
    for f in ((lambda r: _key_of(r, key)), (lambda r: _key_line(r, ignore))):
        a, b = unique(old, f), unique(new, f)
        for k, o in a.items():
            if k in b and o not in out:
                out[o] = b[k]
    taken: dict[int, int] = {}
    for o, n in list(out.items()):          # two old rows anchored to one new row: keep neither
        if n in taken:
            out.pop(o); out.pop(taken[n], None)
        taken[n] = o
    return out


def _match(a: Row, b: Row, ignore: frozenset = frozenset(), key: str | None = None,
           fixed: Anchors | None = None) -> float:
    """How likely b is the same row as a, edited. The same value in the key column: the same row.
    A row anchored to another row (anchors) is not this one."""
    if fixed:
        if a.number in fixed:
            return 1.0 if fixed[a.number] == b.number else 0.0
        if b.number in fixed.new:
            return 0.0
    ka = _key_of(a, key)
    if ka is not None and ka == _key_of(b, key):
        return 1.0
    ca, cb = _cells(a, ignore), _cells(b, ignore)
    if not ca or not cb:     # a row with only its number (a pre-numbered empty row): compare it all
        ca, cb = _cells(a), _cells(b)
    kept = sum(1 for k, v in ca.items() if cb.get(k) == v)
    share = kept / len(ca) if ca else 0.0
    if share >= MATCH:
        return share
    # compare the values only: column names repeated on every row make unrelated rows look alike
    sm = difflib.SequenceMatcher(None, "\x1f".join(ca.values()), "\x1f".join(cb.values()), autojunk=False)
    if sm.real_quick_ratio() < MATCH or sm.quick_ratio() < MATCH:
        return share
    return max(share, sm.ratio())


def _pair_block(olds: list[Row], news: list[Row], ignore: frozenset = frozenset(),
                key: str | None = None, fixed: Anchors | None = None) -> list[Event]:
    """Pair the rows of one changed block, keeping their order, so that the pairs are as alike as
    possible in total (a deleted row does not shift every pair below it by one)."""
    n, m = len(olds), len(news)
    if n == 0 or m == 0 or n * m > _DP_LIMIT:
        return _pair_greedy(olds, news, ignore, key, fixed)
    sim = [[_match(a, b, ignore, key, fixed) for b in news] for a in olds]
    best = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            v = max(best[i + 1][j], best[i][j + 1])
            if sim[i][j] >= MATCH:
                v = max(v, sim[i][j] + best[i + 1][j + 1])
            best[i][j] = v
    out: list[Event] = []
    i = j = 0
    while i < n and j < m:
        if sim[i][j] >= MATCH and best[i][j] == sim[i][j] + best[i + 1][j + 1]:
            out.append(Event("~", olds[i].number, news[j].number, _changes(olds[i], news[j])))
            i, j = i + 1, j + 1
        elif best[i][j] == best[i + 1][j]:
            out.append(Event("-", olds[i].number, None, _changes(olds[i], None)))
            i += 1
        else:
            out.append(Event("+", None, news[j].number, _changes(None, news[j])))
            j += 1
    out += [Event("-", r.number, None, _changes(r, None)) for r in olds[i:]]
    out += [Event("+", None, r.number, _changes(None, r)) for r in news[j:]]
    return out


def _pair_greedy(olds: list[Row], news: list[Row], ignore: frozenset = frozenset(),
                 key: str | None = None, fixed: Anchors | None = None) -> list[Event]:
    out: list[Event] = []
    j = 0
    for ra in olds:
        best, best_k = 0.0, None
        for k in range(j, len(news)):
            s = _match(ra, news[k], ignore, key, fixed)
            if s > best:
                best, best_k = s, k
        if best_k is not None and best >= MATCH:
            for rb in news[j:best_k]:
                out.append(Event("+", None, rb.number, _changes(None, rb)))
            rb = news[best_k]
            out.append(Event("~", ra.number, rb.number, _changes(ra, rb)))
            j = best_k + 1
        else:
            out.append(Event("-", ra.number, None, _changes(ra, None)))
    for rb in news[j:]:
        out.append(Event("+", None, rb.number, _changes(None, rb)))
    return out


def _rows_label(evs: list[Event]) -> str:
    def span(nums):
        nums = [n for n in nums if n is not None]
        if not nums:
            return None
        return str(nums[0]) if nums[0] == nums[-1] else f"{nums[0]}–{nums[-1]}"
    o, n = span([e.old for e in evs]), span([e.new for e in evs])
    plural = "rows" if len(evs) > 1 else "row"
    if all(e.old is not None and e.new is not None for e in evs) and o != n:
        return f"{plural} {o}→{n}"
    return f"{plural} {n or o}"


def _is_format(ch) -> bool:
    """A change of formatting only: a style delta, or an empty filled cell (∅) appearing / disappearing."""
    if ch[0] == "style":
        return True
    if ch[0] != "cell":
        return False
    return all(t == NONE or _split_style(t)[0] == "∅" for t in ch[2:])


def _format_delta(ch) -> tuple[str, list[str]]:
    if ch[0] == "style":
        return ch[2], ch[1].split(", ")
    sa = _split_style(ch[2])[1] if ch[2] != NONE else frozenset()
    sb = _split_style(ch[3])[1] if ch[3] != NONE else frozenset()
    delta = " ".join([f"+{t}" for t in sorted(sb - sa)] + [f"-{t}" for t in sorted(sa - sb)])
    return delta, [ch[1]]


def _box(col: str, row: int) -> tuple[int, int, int, int]:
    base, _, n = col.partition("↓")
    a, _, b = base.partition("-")
    return column_index_from_string(a), column_index_from_string(b or a), row, row + (int(n) if n else 1) - 1


def _ranges(boxes: list[tuple]) -> str:
    """Merge cell boxes into as few A1 ranges as possible: first down the columns, then across."""
    def merge(items, same, nxt):
        out = []
        for b in items:
            if out and same(out[-1], b) and nxt(out[-1], b):
                p = out[-1]
                out[-1] = (min(p[0], b[0]), max(p[1], b[1]), min(p[2], b[2]), max(p[3], b[3]))
            else:
                out.append(b)
        return out
    v = merge(sorted(set(boxes), key=lambda b: (b[0], b[1], b[2])),
              lambda p, b: p[:2] == b[:2], lambda p, b: b[2] <= p[3] + 1)
    h = merge(sorted(v, key=lambda b: (b[2], b[3], b[0])),
              lambda p, b: p[2:] == b[2:], lambda p, b: b[0] <= p[1] + 1)
    def a1(b):
        tl, br = f"{get_column_letter(b[0])}{b[2]}", f"{get_column_letter(b[1])}{b[3]}"
        return tl if tl == br else f"{tl}:{br}"
    return ", ".join(a1(b) for b in sorted(h, key=lambda b: (b[2], b[0])))


def _render(events: list[Event], sheet: str, labels_old: dict | None = None,
            labels_new: dict | None = None) -> list[str]:
    """Unified-diff style, so Git web UIs colour it: @@ hunk @@, -old, +new.
    Formatting-only changes of rows that still exist are pulled out of the hunks and listed once
    per sheet as A1 ranges, so content changes are not buried under fill changes."""
    labels_old, labels_new = labels_old or {}, labels_new or {}
    fmt: dict[str, list[tuple]] = {}
    ren: dict[str, list[tuple]] = {}
    kept: list[Event] = []
    for e in events:
        if e.new is None:
            kept.append(e)
            continue
        for ch in e.changes:
            if ch[0] == "renumber":
                ren.setdefault(ch[1], []).append(_box(ch[1], e.new))
        content = tuple(ch for ch in e.changes if not _is_format(ch) and ch[0] != "renumber")
        for ch in e.changes:
            if _is_format(ch):
                delta, cols = _format_delta(ch)
                fmt.setdefault(delta, []).extend(_box(c, e.new) for c in cols)
        if content:
            kept.append(Event(e.kind, e.old, e.new, content))
    events = kept
    out: list[str] = []
    srt = [e for e in events if any(ch[0] == "sorted" for ch in e.changes)]
    if srt:
        _, col, order = next(ch for ch in srt[0].changes if ch[0] == "sorted")
        nums = sorted(e.new for e in srt)
        out.append(f"@@ {sheet} · rows {nums[0]}–{nums[-1]} (reordered) @@")
        out.append(f"! table sorted by {labelled(col, labels_new.get(nums[0]))}"
                   f"{', descending' if order == 'desc' else ''} ({len(srt)} rows moved)")
        events = [Event(e.kind, e.old, e.new, tuple(ch for ch in e.changes if ch[0] != "sorted"))
                  for e in events]
        events = [e for e in events if e.changes]
    i = 0
    while i < len(events):
        grp = [events[i]]
        while i + len(grp) < len(events):
            nxt = events[i + len(grp)]
            prev = grp[-1]
            consecutive = (nxt.new or nxt.old) == (prev.new or prev.old) + 1
            if nxt.changes == grp[0].changes and consecutive:
                grp.append(nxt)
            else:
                break
        kinds = {e.kind for e in grp}
        sym = grp[0].kind if len(kinds) == 1 else "~"
        label = {"+": " (new content)", "-": " (content removed)", "~": ""}[sym]
        out.append(f"@@ {sheet} · {_rows_label(grp)}{label} @@")
        lo = labels_old.get(grp[0].old) if grp[0].old is not None else None
        ln = labels_new.get(grp[0].new) if grp[0].new is not None else None
        for ch in grp[0].changes:
            if ch[0] == "cell":
                _, col, a, b = ch
                if a != NONE:
                    out.append(f"- {labelled(col, lo or ln)}: {a}")
                if b != NONE:
                    out.append(f"+ {labelled(col, ln or lo)}: {b}")
            elif ch[0] == "merge":
                out.append(f"! merge {ch[1]} → {ch[2]}")
            elif ch[0] == "move":
                out.append(f"! moved from row {ch[1]}")
            elif ch[0] == "sorted":
                pass
            elif ch[0] == "unsure":
                out.append(f"? paired with old row {grp[0].old} on likeness only ({ch[1]}%): check")
            else:
                out.append(f"! format {ch[2]}  on {ch[1]}")
        i += len(grp)
    if ren:
        out.append(f"@@ {sheet} · renumbered @@")
        out += [f"! {col} renumbered on {_ranges(boxes)}" for col, boxes in ren.items()]
    if fmt:
        out.append(f"@@ {sheet} · formatting only @@")
        out += [f"! format {delta}  on {_ranges(boxes)}" for delta, boxes in fmt.items()]
    return out


def sheet_events(old: Sheet, new: Sheet) -> list[tuple[Event, int | None]]:
    """Row events + anchor: for a removed row, the new row it sat before (None = end)."""
    return alignment(old, new)[0]


RowMap = Callable[[int], "int | None"]


def _row_mapper(pairs: dict[int, int], deleted: set[int], moved: dict[int, int] | None = None) -> RowMap:
    """Old row number -> new row number. Rows without content follow the nearest aligned row above
    (never a moved row: it left its neighbours)."""
    olds = sorted(pairs)
    moved = moved or {}

    def f(r: int) -> int | None:
        if r in moved:
            return moved[r]
        if r in pairs:
            return pairs[r]
        if r in deleted:
            return None
        i = bisect.bisect_right(olds, r) - 1
        return r + (pairs[olds[i]] - olds[i] if i >= 0 else 0)
    return f


def _removed_anchor(evs: list[Event], k: int, before: tuple[int, int], after: int | None) -> int | None:
    """The new row a removed row sat before. Blank rows have no events, so the next row with content can be
    far below (old row 16 deleted from a block of blank rows: not before row 34): count from the nearest
    kept row above, as many rows down as it was in the old version, never past the next row with content."""
    nxt = next((x.new for x in evs[k + 1:] if x.new is not None), after)
    p_old, p_new = before
    shift = 0                                   # rows removed / added between that kept row and this one
    for x in reversed(evs[:k]):
        if x.old is not None and x.new is not None:
            p_old, p_new = x.old, x.new
            break
        shift += -1 if x.new is None else 1
    at = p_new + (evs[k].old - p_old) + shift
    return at if nxt is None or at < nxt else nxt


def alignment(old: Sheet, new: Sheet) -> tuple[list[tuple[Event, int | None]], RowMap]:
    """(row events + anchors, old row -> new row). The single place that aligns the rows of two versions.
    1. rows equal apart from counter columns (No.) are kept as they are (a text diff of the rows);
    2. each changed block is paired optimally, in order (_pair_block); rows with the same value in the
       key column (key_column) are the same row;
    3. a removed row and an added row elsewhere that are nearly the same are one row, moved."""
    ignore = counter_columns(old, new)
    key = key_column(old, new, ignore)
    fixed = anchors(old, new, ignore, key)
    a = [_key_line(r, ignore) for r in old.rows]
    b = [_key_line(r, ignore) for r in new.rows]
    out: list[tuple[Event, int | None]] = []
    pairs: dict[int, int] = {}
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            for k in range(i2 - i1):
                ra, rb = old.rows[i1 + k], new.rows[j1 + k]
                pairs[ra.number] = rb.number
                ch = _changes(ra, rb)
                if ch:                                  # a counter cell renumbered: still reported
                    out.append((Event("~", ra.number, rb.number, ch), rb.number))
            continue
        evs = _pair_block(old.rows[i1:i2], new.rows[j1:j2], ignore, key, fixed)
        after = new.rows[j2].number if j2 < len(new.rows) else None
        before = (old.rows[i1 - 1].number, new.rows[j1 - 1].number) if i1 and j1 else (0, 0)
        for k, e in enumerate(evs):
            anchor = e.new
            if e.kind == "-":
                anchor = _removed_anchor(evs, k, before, after)
            out.append((e, anchor))
    old_rows, new_rows = {r.number: r for r in old.rows}, {r.number: r for r in new.rows}
    out, moved = _find_moves(out, old_rows, new_rows, ignore, key, fixed)
    out = _mark_renumbered(out, ignore)
    out = _mark_sorted(out, moved, old_rows, new_rows, ignore)
    out = _mark_unsure(out, old_rows, new_rows, ignore, key, fixed)
    for e, _ in out:
        if e.kind == "~" and e.old not in moved:
            pairs[e.old] = e.new
    deleted = {e.old for e, _ in out if e.kind == "-"}
    return out, _row_mapper(pairs, deleted, moved)


def _find_moves(events, old_rows, new_rows, ignore, key=None, fixed=None):
    """Pair removed rows with added rows elsewhere (>= MOVE alike, best first): moved, maybe edited."""
    gone = [e for e, _ in events if e.kind == "-"]
    came = [e for e, _ in events if e.kind == "+"]
    moved: dict[int, int] = {}
    used: set[int] = set()
    came_set = {c.new for c in came}
    for g in gone:                       # anchored rows first: no likeness needed, any table size
        n = (fixed or {}).get(g.old)
        if n in came_set and n not in used:
            moved[g.old] = n
            used.add(n)
    gone = [g for g in gone if g.old not in moved]
    came = [c for c in came if c.new not in used]
    cand = []
    if gone and came and len(gone) * len(came) <= _DP_LIMIT:
        cand = sorted(((s, g.old, c.new) for g in gone for c in came
                       if (s := _match(old_rows[g.old], new_rows[c.new], ignore, key, fixed)) >= MOVE), reverse=True)
    for _, o, n in cand:
        if o not in moved and n not in used:
            moved[o] = n
            used.add(n)
    if not moved:
        return events, {}
    back = {n: o for o, n in moved.items()}
    out = []
    for e, anchor in events:
        if e.kind == "-" and e.old in moved:
            continue
        if e.kind == "+" and e.new in back:
            o = back[e.new]
            e = Event("~", o, e.new, _changes(old_rows[o], new_rows[e.new]) + (("move", o, e.new),))
        out.append((e, anchor))
    return out, moved


UNSURE = 0.7   # rows paired by likeness below this (no key, no anchor): flagged "check"


def _num(t: str) -> bool:
    return t != NONE and _split_style(t)[0].strip().rstrip(".").isdigit()


def _mark_renumbered(events, ignore):
    """A counter cell (No.) that only got a new number: ("renumber", col, old, new), listed once per
    column instead of as an edit on every row below an insert."""
    if not ignore:
        return events
    out = []
    for e, anchor in events:
        if e.kind == "~":
            e = Event(e.kind, e.old, e.new, tuple(
                ("renumber",) + ch[1:] if ch[0] == "cell" and _base(ch[1]) in ignore and _num(ch[2]) and _num(ch[3])
                else ch for ch in e.changes))
        out.append((e, anchor))
    return out


def _likeness(a: Row, b: Row, ignore: frozenset) -> float:
    """Text likeness of two rows, formatting aside, counters aside: what a reader would call 'the same'."""
    def vals(r):
        return "\x1f".join(_split_style(c.text)[0] for c in r.cells if _base(c.col) not in ignore)
    return difflib.SequenceMatcher(None, vals(a), vals(b), autojunk=False).ratio()


def _mark_unsure(events, old_rows, new_rows, ignore, key, fixed):
    """A pair made on likeness alone, and not much of it: ("unsure", percent), for a person to check."""
    out = []
    for e, anchor in events:
        if e.kind == "~" and e.old not in fixed and any(ch[0] == "cell" for ch in e.changes):
            a, b = old_rows[e.old], new_rows[e.new]
            ka = _key_of(a, key)
            blank = not _cells(a, ignore) or not _cells(b, ignore)   # a numbered empty row filled in: in place
            if not blank and not (ka is not None and ka == _key_of(b, key)):
                s = _likeness(a, b, ignore)
                if s < UNSURE:
                    e = Event(e.kind, e.old, e.new, e.changes + (("unsure", round(s * 100)),))
        out.append((e, anchor))
    return out


SORT_MIN = 5   # fewer moved rows: listed one by one, not as a sort


def _sort_order(vals: list[str]) -> str | None:
    """'asc' / 'desc' if the values are in order (as numbers, or as text, case ignored or not)."""
    if len(set(vals)) < 2:
        return None
    keys = [vals, [v.casefold() for v in vals]]
    try:
        keys.insert(0, [float(v.replace(",", "")) for v in vals])
    except ValueError:
        pass
    for k in keys:
        if all(x <= y for x, y in zip(k, k[1:])):
            return "asc"
        if all(x >= y for x, y in zip(k, k[1:])):
            return "desc"
    return None


def sort_column(rows: list[Row], ignore: frozenset = frozenset()) -> tuple[str, str] | None:
    """(column, 'asc' / 'desc'): the leftmost column the rows are now in order of, if any."""
    vals: dict[str, list[str]] = {}
    for r in rows:
        for c in r.cells:
            v = _split_style(c.text)[0].strip()
            if v and v != "∅" and _base(c.col) not in ignore:
                vals.setdefault(_base(c.col), []).append(v)
    for col in sorted(vals, key=_col_key):
        if len(vals[col]) >= 0.8 * len(rows) and (order := _sort_order(vals[col])):
            return col, order
    return None


def _mark_sorted(events, moved, old_rows, new_rows, ignore):
    """Many rows moved and the table now in order of one column: a sort (Data > Sort). Each moved row
    gets ("sorted", column, order) in place of its own ("move", ...) and its renumbered counter cells,
    so the change reads as one sort, plus the real edits."""
    if len(moved) < SORT_MIN:
        return events
    lo, hi = min(moved.values()), max(moved.values())
    span = [new_rows[n] for n in sorted(new_rows) if lo <= n <= hi]
    found = sort_column(span, ignore)
    if not found or sort_column([old_rows[o] for o in sorted(moved)], ignore) == found:
        return events
    col, order = found
    out = []
    for e, anchor in events:
        moved_row = any(ch[0] == "move" for ch in e.changes)
        rest = tuple(ch for ch in e.changes if ch[0] not in ("move", "renumber"))  # a sort renumbers all
        if moved_row:
            rest += (("sorted", col, order),)
        elif not rest and e.kind == "~":
            continue
        out.append((Event(e.kind, e.old, e.new, rest), anchor))
    return out


# ------------------------------------------------- rules / drawings: compare after rows moved
_REFS = re.compile(r"@((?:\$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)(?: \$?[A-Z]{1,3}\$?\d+(?::\$?[A-Z]{1,3}\$?\d+)?)*)")
_REF = re.compile(r"\$?([A-Z]{1,3})\$?(\d+)")
_BIG = 20000   # longer ranges (whole columns): move the two ends only


def _same(r: int) -> int:
    return r


def _remap_refs(refs: str, f: RowMap) -> str:
    """'AE49:AE50 AE53:AE62' with rows mapped by f, as one canonical list of ranges."""
    rows: dict[tuple[int, int], set[int]] = {}
    span: dict[tuple[int, int], list[int]] = {}       # old rows from the first to the last of the ranges
    ends: list[tuple[int, int, int, int]] = []
    for part in refs.split():
        m = [_REF.fullmatch(x) for x in part.split(":")]
        if not all(m):
            return refs
        (c1, r1), (c2, r2) = [(column_index_from_string(x.group(1)), int(x.group(2))) for x in (m[0], m[-1])]
        if r2 - r1 > _BIG:
            ends.append((c1, c2, f(r1) or r1, f(r2) or r2))
            continue
        rows.setdefault((c1, c2), set()).update(n for n in map(f, range(r1, r2 + 1)) if n)
        sp = span.setdefault((c1, c2), [r1, r2])
        sp[0], sp[1] = min(sp[0], r1), max(sp[1], r2)
    boxes = list(ends)
    for (c1, c2), rs in rows.items():
        rs = sorted(rs)
        # new rows no old row of the span maps to were inserted: inside a range, Excel widens the range over them
        images = {n for n in map(f, range(span[(c1, c2)][0], span[(c1, c2)][1] + 1)) if n}
        start = prev = None
        for r in rs + [None]:
            if r is not None and prev is not None and r > prev + 1 and not any(n in images for n in range(prev + 1, r)):
                prev = r                                  # the gap is inserted rows only: one range
                continue
            if start is not None and (r is None or r != prev + 1):
                boxes.append((c1, c2, start, prev))
                start = None
            if r is not None and start is None:
                start = r
            prev = r

    def a1(c, r):
        return f"{get_column_letter(c)}{r}"
    return " ".join(a1(c1, r1) if (c1, r1) == (c2, r2) else f"{a1(c1, r1)}:{a1(c2, r2)}"
                    for c1, c2, r1, r2 in sorted(boxes, key=lambda b: (b[0], b[2], b[1], b[3])))


def _canonical(line: str, f: RowMap) -> str:
    return _REFS.sub(lambda m: "@" + _remap_refs(m.group(1), f), line, count=1)


def moved_aware_changes(old_lines: list[str], new_lines: list[str], f: RowMap) -> tuple[list[str], list[str]]:
    """(removed, added) lines of a rules / drawings list. A line whose cell references only moved
    because rows were inserted or deleted above it (the same line once old rows are mapped to new
    rows) is not a change."""
    old_c = [_canonical(x, f) for x in old_lines]
    new_c = [_canonical(x, _same) for x in new_lines]
    removed = [x for x, c in zip(old_lines, old_c) if c not in new_c]
    added = [x for x, c in zip(new_lines, new_c) if c not in old_c]
    return removed, added


def diff_sheets(old: Sheet | None, new: Sheet | None) -> list[str]:
    if old is None:
        return [f"@@ {new.name} @@", f"+ sheet added ({len(new.rows)} rows)"]
    if new is None:
        return [f"@@ {old.name} @@", f"- sheet removed ({len(old.rows)} rows)"]
    out: list[str] = []
    if old.state != new.state:
        out += [f"@@ {new.name} · sheet @@", f"- state: {old.state}", f"+ state: {new.state}"]
    evs, rowmap = alignment(old, new)
    events = [e for e, _ in evs]
    out += _render(events, new.name, column_labels(old.rows), column_labels(new.rows))
    for title, la, lb in (
            ("drawings", [f"{d.kind} {d.name} @{d.anchor} {d.text} {d.extra}".rstrip() for d in old.drawings],
             [f"{d.kind} {d.name} @{d.anchor} {d.text} {d.extra}".rstrip() for d in new.drawings]),
            ("rules", old.rules, new.rules)):
        removed, added = moved_aware_changes(la, lb, rowmap)
        if removed or added:
            out.append(f"@@ {new.name} · {title} @@")
            out += [f"- {l}" for l in removed] + [f"+ {l}" for l in added]
    return out


def compare(old: Path, new: Path) -> tuple[str, dict, dict]:
    """Convert both versions once (sheetcache: a version converted before is read back). -> (diff text, old, new)."""
    from .sheetcache import sheets_of
    sa = {s.name: s for s in sheets_of(old)}
    sb = {s.name: s for s in sheets_of(new)}
    out = []
    for name in list(sa) + [n for n in sb if n not in sa]:
        out += diff_sheets(sa.get(name), sb.get(name))
    return ("\n".join(out) if out else "(no content changes)"), sa, sb


def diff_files(old: Path, new: Path) -> str:
    return compare(old, new)[0]
