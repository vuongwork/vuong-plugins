"""Row-matching scenarios: an old sheet, a new sheet and the true old row -> new row map.

Each scenario edits a list of rows the way people edit design tables; the truth follows the edit.
Used by tests/test_matching.py (accuracy floor per scenario) and  python -m tests.scenarios  (scoreboard).
Generic on purpose: no project-specific ids or columns.
"""
from __future__ import annotations

import random
import tempfile
from pathlib import Path

from openpyxl import Workbook

HEADER = ("No", "ID", "Item", "Description", "Type", "Required")


def base(n=40, keyed=True, seed=1):
    rnd = random.Random(seed)
    words = "user order item stock price date status code name amount note type".split()
    rows = []
    for i in range(1, n + 1):
        desc = " ".join(rnd.choice(words) for _ in range(5))
        rows.append([i, f"ID-{i:03}" if keyed else "", f"{rnd.choice(words).title()} {rnd.choice(words)} {i}",
                     f"{desc} ({i})", rnd.choice(["TextBox", "Label", "Button", "Combo"]), rnd.choice(["Yes", "No"])])
    return rows


def renumber(rows):
    for k, r in enumerate(rows, 1):
        if isinstance(r[0], int):
            r[0] = k
    return rows


# Each builder -> (old rows, new rows, truth: index in old -> index in new or None). Rows are lists, copied.
def _same(rows):
    return [list(r) for r in rows]


def sc_insert_one():
    o = base(); n = _same(o); n.insert(10, [0, "ID-900", "New field", "added between", "Label", "No"])
    return o, renumber(n), {i: (i if i < 10 else i + 1) for i in range(len(o))}


def sc_insert_block():
    o = base(); n = _same(o)
    for k in range(5):
        n.insert(20, [0, f"ID-9{k:02}", f"Block {k}", f"inserted block row {k}", "Combo", "Yes"])
    return o, renumber(n), {i: (i if i < 20 else i + 5) for i in range(len(o))}


def sc_delete_one():
    o = base(); n = _same(o); del n[15]
    return o, renumber(n), {i: (None if i == 15 else i if i < 15 else i - 1) for i in range(len(o))}


def sc_delete_block():
    o = base(); n = _same(o); del n[5:12]
    return o, renumber(n), {i: (None if 5 <= i < 12 else i if i < 5 else i - 7) for i in range(len(o))}


def sc_edit_many_cells():
    """Three cells of one row rewritten (still the same item)."""
    o = base(); n = _same(o)
    n[8][3], n[8][4], n[8][5] = "completely rewritten description", "Button", "Yes" if n[8][5] == "No" else "No"
    return o, n, {i: i for i in range(len(o))}


def sc_edit_and_insert_next_to_it():
    o = base(); n = _same(o)
    n[12][3] = "changed text here"
    n.insert(13, [0, "ID-901", "Extra", "new row right after an edited one", "Label", "No"])
    return o, renumber(n), {i: (i if i <= 12 else i + 1) for i in range(len(o))}


def sc_move_row_down():
    """Cut row 5, paste after row 25."""
    o = base(); n = _same(o); r = n.pop(5); n.insert(25, r)
    t = {}
    for i in range(len(o)):
        t[i] = 25 if i == 5 else (i - 1 if 5 < i <= 25 else i)
    return o, renumber(n), t


def sc_swap_two():
    o = base(); n = _same(o); n[10], n[11] = n[11], n[10]
    t = {i: i for i in range(len(o))}; t[10], t[11] = 11, 10
    return o, renumber(n), t


def sc_sorted_by_item():
    o = base(); n = sorted(_same(o), key=lambda r: r[2])
    t = {i: next(k for k, r in enumerate(n) if r[1] == o[i][1]) for i in range(len(o))}
    return o, renumber(n), t


def _truth_by(o, n, col):
    """Truth for a reordered table: each old row is the new row with the same value in col (None: gone)."""
    return {i: next((k for k, r in enumerate(n) if r[col] == o[i][col]), None) for i in range(len(o))}


def sc_sorted_no_key():
    """Sorted by Item, no ID column: rows told apart by their text only."""
    o = base(keyed=False); n = sorted(_same(o), key=lambda r: r[2])
    return o, renumber(n), _truth_by(o, n, 3)


def sc_sorted_desc_and_edited():
    """Sorted by ID, descending, and two cells edited in the same save."""
    o = base(); n = sorted(_same(o), key=lambda r: r[1], reverse=True)
    n[3][3] = "edited while sorting"; n[17][4] = "Combo" if n[17][4] != "Combo" else "Label"
    return o, renumber(n), _truth_by(o, n, 1)


def sc_sorted_then_insert():
    """Sorted by Type (many ties), then a new row inserted and one row deleted."""
    o = base(); n = sorted(_same(o), key=lambda r: r[4])
    n.insert(10, [0, "ID-990", "Inserted", "after the sort", "Label", "No"]); gone = n.pop(30)
    t = _truth_by(o, n, 1)
    return o, renumber(n), t


def sc_sorted_no_key_edited():
    """No ID column, sorted by Item, and three rows edited in the same save."""
    o = base(keyed=False); n = sorted(_same(o), key=lambda r: r[2])
    t = _truth_by(o, n, 3)
    for k in (2, 15, 30):
        n[k][4] = "Combo" if n[k][4] != "Combo" else "Label"
    return o, renumber(n), t


def sc_shuffled_some():
    """Eight rows moved around by hand (cut / paste), the table not sorted."""
    o = base(); n = _same(o); rnd = random.Random(7)
    for _ in range(8):
        r = n.pop(rnd.randrange(len(n))); n.insert(rnd.randrange(len(n) + 1), r)
    return o, renumber(n), _truth_by(o, n, 1)


def sc_duplicate_like_rows():
    """Many rows look alike (same type / required / near-same text); one in the middle deleted."""
    o = [[i, f"ID-{i:03}", "Field", f"Input value {i}", "TextBox", "No"] for i in range(1, 31)]
    n = _same(o); del n[14]
    return o, renumber(n), {i: (None if i == 14 else i if i < 14 else i - 1) for i in range(len(o))}


def sc_no_key_insert_delete():
    o = base(keyed=False); n = _same(o); del n[7]; n.insert(20, [0, "", "Brand new", "no key column", "Label", "No"])
    t = {}
    for i in range(len(o)):
        t[i] = None if i == 7 else i if i < 7 else (i - 1 if i < 21 else i)
    return o, renumber(n), t


def sc_replace_row():
    """A row deleted and an unrelated one written in its place: not the same item."""
    o = base(); n = _same(o); n[18] = [19, "ID-950", "Other thing", "nothing in common at all", "Button", "Yes"]
    t = {i: i for i in range(len(o))}; t[18] = None
    return o, n, t


def sc_id_kept_text_rewritten():
    """Key kept, every other text cell rewritten: the same item to a reader."""
    o = base(); n = _same(o); n[22][2:] = ["Renamed", "rewritten entirely", "Combo", "Yes"]
    return o, n, {i: i for i in range(len(o))}


def sc_fill_prenumbered_rows():
    """A history table with numbered empty rows; two of them filled in (cf. a revision-history sheet)."""
    o = base(10) + [[k, "", "", "", "", ""] for k in range(11, 16)]
    n = _same(o); n[10][1:] = ["ID-011", "Filled", "written in a numbered row", "Label", "No"]
    n[11][2] = "only one cell"
    return o, n, {i: i for i in range(len(o))}


SCENARIOS = {k[3:]: v for k, v in globals().items() if k.startswith("sc_")}


def write(rows, path: Path) -> Path:
    wb = Workbook(); ws = wb.active; ws.title = "Sheet1"; ws.append(HEADER)
    for r in rows:
        ws.append(r)
    wb.save(path); return path


def score(name: str) -> tuple[int, int, list[str]]:
    """-> (correct, total, mistakes) for one scenario."""
    from docsync.convert import convert
    from docsync.diff import alignment
    old, new, truth = SCENARIOS[name]()
    with tempfile.TemporaryDirectory() as t:
        t = Path(t)
        sa = convert(write(old, t / "a.xlsx"), t / "ca")[0]
        sb = convert(write(new, t / "b.xlsx"), t / "cb")[0]
        _, rowmap = alignment(sa, sb)
    got = {}                                # row 1 is the header: old index i is row i + 2
    for i in range(len(old)):
        nr = rowmap(i + 2)
        got[i] = None if nr is None else nr - 2
    bad = [f"old row {i + 2} -> {'gone' if got.get(i) is None else got.get(i) + 2}, "
           f"truth {'gone' if truth[i] is None else truth[i] + 2}"
           for i in range(len(old)) if got.get(i, "missing") != truth[i]]
    return len(old) - len(bad), len(old), bad


if __name__ == "__main__":
    total_ok = total = 0
    for name in SCENARIOS:
        ok, n, bad = score(name)
        total_ok += ok; total += n
        print(f"{ok / n:6.1%}  {name}" + (f"   e.g. {bad[0]}" if bad else ""))
    print(f"{total_ok / total:6.1%}  ALL ({total_ok}/{total} rows)")
