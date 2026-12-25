"""`docs diff OLD NEW`: compare two versions of one document lying anywhere on disk. No mirror, no sign-in.

  Excel .xlsx .xlsm            row-aligned, cell by cell (diff.py)
  .xls                         converted to .xlsx by LibreOffice first (both sides), then the same
  Word, PDF, draw.io           line by line (kinds.py)
  PowerPoint .pptx             per slide: text, tables, speaker notes, SmartArt, chart data, pictures
  .md .txt .csv                line by line

Slides and PDF pages are paired by content first, so one inserted slide does not make every slide after it "changed".
"""
from __future__ import annotations

import difflib
import hashlib
import subprocess
import tempfile
import zipfile
from pathlib import Path

from . import kinds

PLAIN = (".md", ".txt", ".csv")
SAME = "(no content changes)"
LIMITS = {
    ".pptx": "text, tables, notes, SmartArt, chart data and pictures are compared; positions, colours and arrows are not",
    ".pdf": "the text layer and pictures are compared; drawings are not",
    ".drawio": "shapes, their text and connections are compared; positions and colours are not",
}


class CannotCompare(Exception):
    pass


def _plain(path: Path) -> list[tuple[str, list[str]]]:
    data = path.read_bytes()
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        if enc == "utf-16" and data[:2] not in (b"\xff\xfe", b"\xfe\xff"):
            continue
        try:
            return [("text", [x.rstrip() for x in data.decode(enc).splitlines() if x.strip()])]
        except UnicodeDecodeError:
            continue
    raise CannotCompare(f"{path.name}: unknown text encoding")


def _pptx(path: Path) -> list[tuple[str, list[str]]]:
    import xml.etree.ElementTree as ET
    from .docread._shared.pptx_read import _paras, _rels, slide_units
    got = slide_units(path)
    slides: dict[int, list[str]] = {n: [] for n in range(1, got["stats"]["slides"] + 1)}
    notes: dict[int, list[str]] = {}
    row = None
    for u in got["units"]:
        n, lines, text = u["pos"]["slide"], u["text"].split("\n"), " / ".join(u["text"].split("\n"))
        if u["type"] == "notes":
            notes.setdefault(n, []).extend(f"[ghi chú] {x}" for x in lines)
        elif u["type"] == "table":                         # one line per table row, as in Word
            here = (n, u["pos"]["shape"], str(u["pos"]["emu"]), u["pos"]["row"])
            if here == row:
                slides[n][-1] += f" {text} |"
            else:
                slides[n].append(f"| {text} |")
            row = here
            continue
        else:
            slides[n] += lines
        row = None
    with zipfile.ZipFile(path) as z:
        for i in got["images"]:
            slides[i["pos"]["slide"]].append(f"![ảnh]({hashlib.sha1(z.read(i['media'])).hexdigest()[:12]})")
        order = _slide_parts(z)
        for n, part in enumerate(order, 1):
            for target, kind in _rels(z, part).values():
                if target not in z.namelist():
                    continue
                if kind == "diagramData":
                    slides[n] += [f"[SmartArt] {x}" for x in _paras(ET.fromstring(z.read(target)))]
                elif kind == "chart":
                    values = [e.text or "" for e in ET.fromstring(z.read(target)).iter() if e.tag.endswith("}v")]
                    slides[n].append("[biểu đồ] " + " ; ".join(values))
    return [(f"Slide {n}", x + notes.get(n, [])) for n, x in slides.items()]


def _slide_parts(z: zipfile.ZipFile) -> list[str]:
    import xml.etree.ElementTree as ET
    from .docread._shared.pptx_read import _NS, _rels
    rels = _rels(z, "ppt/presentation.xml")
    found = ET.fromstring(z.read("ppt/presentation.xml")).findall("p:sldIdLst/p:sldId", _NS)
    return [rels[s.get("{%s}id" % _NS["r"])][0] for s in found]


def _pair(old: list, new: list) -> list[tuple[str, list[str], list[str]]]:
    """Name both sides of a pair alike: equal pages first, then, between those, the most alike ones in order."""
    a, b = [tuple(x) for _, x in old], [tuple(x) for _, x in new]
    pairs: list[tuple[int | None, int | None]] = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, a, b, autojunk=False).get_opcodes():
        if op == "equal":
            pairs += zip(range(i1, i2), range(j1, j2))
            continue
        i = i1
        for j in range(j1, j2):
            score = [(difflib.SequenceMatcher(None, "\n".join(a[k]), "\n".join(b[j]), autojunk=False).ratio(), -k)
                     for k in range(i, i2)]
            if score and max(score)[0] >= 0.5:
                k = -max(score)[1]
                pairs += [(x, None) for x in range(i, k)] + [(k, j)]
                i = k + 1
            else:
                pairs.append((None, j))
        pairs += [(x, None) for x in range(i, i2)]
    return pairs


def _pages(old: list, new: list) -> list[str]:
    out: list[str] = []
    for i, j in _pair(old, new):
        if i is None:
            out += [f"@@ {new[j][0]} · added @@"] + [f"+ {x}" for x in new[j][1]]
        elif j is None:
            out += [f"@@ {old[i][0]} · removed @@"] + [f"- {x}" for x in old[i][1]]
        else:
            name = new[j][0] if old[i][0] == new[j][0] else f"{new[j][0]} (was {old[i][0]})"
            out += kinds.diff_sections([(name, old[i][1])], [(name, new[j][1])])
    return out


def _to_xlsx(old: Path, new: Path, tmp: Path) -> tuple[Path, Path]:
    from shutil import copyfile, which
    office = which("soffice") or which("libreoffice")
    if not office:
        raise CannotCompare(".xls needs LibreOffice to be read: install it, or save the file as .xlsx")
    for side, f in (("old", old), ("new", new)):
        copyfile(f, tmp / f"{side}.xls")
    try:
        r = subprocess.run([office, f"-env:UserInstallation={(tmp / 'profile').as_uri()}", "--headless", "--convert-to",
                            "xlsx", "--outdir", str(tmp), str(tmp / "old.xls"), str(tmp / "new.xls")],
                           capture_output=True, text=True, timeout=120)
        why = r.stderr.strip()[-300:]
    except subprocess.TimeoutExpired:
        why = "it did not finish in 120 s"
    if not all((tmp / f"{s}.xlsx").is_file() for s in ("old", "new")):
        raise CannotCompare(f"LibreOffice could not read the .xls: {why or 'no message'}")
    return tmp / "old.xlsx", tmp / "new.xlsx"


def compare_files(old: Path, new: Path) -> str:
    kind = new.suffix.lower()
    if (old.suffix.lower() in kinds.EXCEL) != (kind in kinds.EXCEL) or \
            (kind not in kinds.EXCEL and old.suffix.lower() != kind):
        raise CannotCompare(f"two kinds of file: {old.name} and {new.name}")
    if old.read_bytes() == new.read_bytes():
        return "(same file)"
    if kind in kinds.EXCEL:
        from .diff import diff_files
        return diff_files(old, new)
    if kind == ".xls":
        from .convert import convert
        from .diff import diff_sheets
        with tempfile.TemporaryDirectory() as t:
            tmp = Path(t)
            a, b = ({s.name: s for s in convert(x, tmp / f"out-{x.stem}")} for x in _to_xlsx(old, new, tmp))
            lines = [x for name in [*a, *(n for n in b if n not in a)] for x in diff_sheets(a.get(name), b.get(name))]
        return "\n".join(lines) or SAME
    if kind == ".pptx":
        lines = _pages(_pptx(old), _pptx(new))
    elif kind == ".pdf":
        lines = _pages(kinds.sections(old, kind), kinds.sections(new, kind))
    elif kind in kinds.TEXT:
        lines = kinds.diff_sections(kinds.sections(old, kind), kinds.sections(new, kind))
    elif kind in PLAIN:
        lines = kinds.diff_sections(_plain(old), _plain(new))
    else:
        raise CannotCompare(f"{kind or 'a file without extension'} cannot be compared: open both versions")
    if lines:
        return "\n".join(lines)
    return SAME + (f": {LIMITS[kind]}" if kind in LIMITS else "")
