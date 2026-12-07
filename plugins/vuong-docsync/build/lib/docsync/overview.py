"""What changed across the whole document folder, on one screen: a document's report in the middle and, in a
panel on the right, the documents of the chosen range (one sync run, the last runs, the last days) as a folder tree.

Every sync run stamps its commits with "Sync-Run: <start time>". The tree shows each document of the range: new /
changed / saved without content change, who, when, and how much changed per sheet (counted from the version's
CHANGES.md). A click opens that version's report in the same screen; the range picker sits in the header.

`docs view` with no document serves it on 127.0.0.1 (this machine only): "/" opens the first document of the range,
reports and original files are read from the mirror's git history on demand, nothing is written out.
"""
from __future__ import annotations

import functools
import html
import json
import re
import threading
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlsplit

from . import kinds
from .mirror import git, read_blob
from .report import CSS as REPORT_CSS, FAVICON, HEAD_SMOOTH, ICON, ICONS, THEME_BTN

UNTAGGED = ""                 # commits made before runs were stamped
IDLE_STOP = 30 * 60           # the local server stops after this many seconds without a request


# ------------------------------------------------------------------ data
@dataclass
class Version:
    commit: str
    doc: str
    vid: str
    author: str
    when: datetime            # when the file was saved (SharePoint / file properties)
    run: str                  # Sync-Run stamp, UNTAGGED if none
    summary: str
    sheets: dict[str, dict[str, int]] = field(default_factory=dict)
    save: str = ""            # when the version number is shared with other saves: the time of this one

    @property
    def shown(self) -> str:
        """The version as people see it: '3.0', or '3.0 · 05:40' when SharePoint kept the number 3.0 for several
        saves of the file being edited (each save with new content is its own commit)."""
        return f"{self.vid} · {self.save}" if self.save else self.vid

    @property
    def first(self) -> bool:
        return self.summary == "first version"

    @property
    def no_content(self) -> bool:
        return self.summary == "no content changes"


@dataclass
class Doc:
    name: str
    versions: list[Version]   # oldest first

    @property
    def latest(self) -> Version:
        return self.versions[-1]

    @property
    def state(self) -> str:
        if self.versions[0].first:
            return "new"
        return "same" if all(v.no_content for v in self.versions) else "changed"


_HUNK = re.compile(r"^@@ (.+?)(?: · (.+))? @@$")
_ROWS = re.compile(r"(?:rows?|lines?) (\d+)(?:–(\d+))?")      # rows of a sheet, lines of a text document


def sheet_stats(diff_text: str) -> dict[str, dict[str, int]]:
    """Per sheet: rows edited / added / removed, and flags (sorted, renumbered, formatting, drawings,
    rules, sheet added / removed), from the diff block of CHANGES.md."""
    out: dict[str, dict[str, int]] = {}
    cur = None
    for line in diff_text.splitlines():
        m = _HUNK.match(line)
        if m:
            sheet, what = m.group(1), m.group(2) or ""
            cur = out.setdefault(sheet, {})
            if "(reordered)" in what:
                cur["sorted"] = 1
            elif what == "renumbered":
                cur["renumbered"] = 1
            elif what == "formatting only":
                cur["format"] = 1
            elif what in ("drawings", "rules", "sheet"):
                cur[what] = 1
            elif what:
                r = _ROWS.search(what)
                n = (int(r.group(2) or r.group(1)) - int(r.group(1)) + 1) if r else 1
                kind = "added" if "(new content)" in what else "removed" if "(content removed)" in what else "edited"
                cur[kind] = cur.get(kind, 0) + n
            continue
        if cur is not None and line.startswith("+ sheet added"):
            cur["sheet_added"] = 1
        elif cur is not None and line.startswith("- sheet removed"):
            cur["sheet_removed"] = 1
    return out


def _diff_block(md: str) -> str:
    m = re.search(r"```diff\n(.*?)\n```", md, re.S)
    return m.group(1) if m else ""


def collect(repo: Path, runs: int = 1, since: str | None = None) -> tuple[list[Version], list[str]]:
    """Versions of the chosen runs, newest first, and the run stamps they belong to.
    since: a date (YYYY-MM-DD: every run from then) or a git ref such as a baseline tag (every
    version after it)."""
    rng: list[str] = []
    date = None
    if since and re.fullmatch(r"\d{4}-\d{2}-\d{2}", since):
        date = since
    elif since:
        rng = [f"{since}..HEAD"]
    log = git(repo, "-c", "core.quotePath=false", "log",
              "--format=%x1e%H%x1f%an%x1f%aI%x1f%s%x1f%(trailers:key=Sync-Run,valueonly,separator=)",
              "--name-only", *rng)
    found: list[Version] = []
    for rec in log.split("\x1e")[1:]:
        head, *paths = rec.strip("\n").split("\n")
        commit, author, when, subject, run = (head.split("\x1f") + [""] * 5)[:5]
        docs = [d for d in map(kinds.is_source, paths) if d]
        v = _version(docs[0], commit, author, when, subject, run) if docs else None
        if v:
            found.append(v)
    if date:
        chosen = [v for v in found if (v.run or v.when.strftime("%Y-%m-%d")) >= date]
    elif since:
        chosen = found
    else:
        keys = list(dict.fromkeys(v.run for v in found))[:max(runs, 1)]
        chosen = [v for v in found if v.run in keys]
    for v in chosen:
        if not v.first:
            md = read_blob(repo, v.commit, f"{v.doc}/CHANGES.md") or b""
            v.sheets = sheet_stats(_diff_block(md.decode("utf-8", "replace")))
    all_runs = list(dict.fromkeys(v.run for v in found if v.run))
    return chosen, all_runs


def _version(doc: str, commit: str, author: str, when: str, subject: str, run: str) -> Version | None:
    """A version commit of the mirror ("<doc> v<id> by <who>: <summary>"); None for any other commit."""
    if not subject.startswith(doc + " v"):
        return None
    vid, _, tail = subject[len(doc) + 2:].partition(" by ")
    return Version(commit, doc, vid, author, datetime.fromisoformat(when.replace("Z", "+00:00")),
                   run.strip() or UNTAGGED, tail.partition(": ")[2] or tail)


def mark_saves(versions: list[Version]) -> list[Version]:
    """Give the versions that share a number the time of their save (Version.shown): HH:MM, with the day when
    the saves are on different days."""
    by: dict[str, list[Version]] = {}
    for v in versions:
        by.setdefault(v.vid, []).append(v)
    for same in by.values():
        if len(same) > 1:
            days = {_local(v.when)[:10] for v in same}
            for v in same:
                v.save = _local(v.when)[11:] if len(days) == 1 else _local(v.when)[:5] + " " + _local(v.when)[11:]
    return versions


def history(repo: Path, doc: str) -> list[Version]:
    """Every version of one document, newest first (the whole history, not a range). One git call."""
    log = git(repo, "-c", "core.quotePath=false", "log",
              "--format=%x1e%H%x1f%an%x1f%aI%x1f%s%x1f%(trailers:key=Sync-Run,valueonly,separator=)",
              "--", f"{doc}/{kinds.source_name(doc)}", check=False)
    out = []
    for rec in log.split("\x1e")[1:]:
        commit, author, when, subject, run = (rec.strip("\n").split("\x1f") + [""] * 5)[:5]
        if v := _version(doc, commit, author, when, subject, run):
            out.append(v)
    return mark_saves(out)


def group(versions: list[Version]) -> list[Doc]:
    by: dict[str, list[Version]] = {}
    for v in reversed(versions):              # oldest first inside a document
        by.setdefault(v.doc, []).append(v)
    return [Doc(d, mark_saves(vs)) for d, vs in sorted(by.items())]


def _ordered(docs: list[Doc]) -> list[Doc]:
    """The documents in the order of the folder tree: sub-folders before the documents of a folder."""
    def key(d: Doc):
        *folders, leaf = d.name.split("/")
        return [(0, f) for f in folders] + [(1, leaf)]
    return sorted(docs, key=key)


# ------------------------------------------------------------------ page
def _local(dt: datetime) -> str:
    return dt.astimezone().strftime("%d/%m/%Y %H:%M")


def _run_label(run: str) -> str:
    if not run:
        return "trước khi có đợt sync"
    return "đợt " + _local(datetime.fromisoformat(run.replace("Z", "+00:00")))


def _initials(name: str) -> str:
    parts = [p for p in re.split(r"\s+", name.strip()) if p]
    return ((parts[0][0] + parts[-1][0]) if len(parts) > 1 else name[:2]).upper() if parts else "?"


def _chips(sheets: dict[str, dict[str, int]]) -> str:
    out = []
    for sheet, st in sheets.items():
        bits = []
        if st.get("sheet_added"):
            bits.append('<i class="a">sheet mới</i>')
        if st.get("sheet_removed"):
            bits.append('<i class="d">sheet bị xóa</i>')
        for k, label, cls in (("edited", "sửa", "e"), ("added", "thêm", "a"), ("removed", "xóa", "d")):
            if st.get(k):
                bits.append(f'<i class="{cls}">{st[k]} dòng {label}</i>')
        for k, label in (("sorted", "sắp xếp lại"), ("renumbered", "đánh lại STT"), ("format", "định dạng"),
                         ("drawings", "hình / biểu đồ"), ("rules", "định dạng điều kiện"), ("sheet", "trạng thái sheet")):
            if st.get(k):
                bits.append(f'<i class="n">{label}</i>')
        out.append(f'<span class="shc"><b>{html.escape(sheet)}</b>{"".join(bits)}</span>')
    return "".join(out)


def _what(v: Version) -> str:
    if v.first:
        return "bản đầu tiên"
    if v.no_content:
        return "lưu lại, không đổi nội dung"
    return _chips(v.sheets) or "xem report"


def _link(v: Version, name: str) -> str:
    return f"/v/{v.commit}/{quote(v.doc)}/{name}"


CHEV = '<svg class="chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4 2.5 7.5 6 4 9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>'
FOLDER = '<svg class="fold" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 4.2c0-.7.5-1.2 1.2-1.2h3.4l1.4 1.5h5.8c.7 0 1.2.5 1.2 1.2v6.6c0 .7-.5 1.2-1.2 1.2H2.7c-.7 0-1.2-.5-1.2-1.2z" fill="currentColor"/></svg>'


def _merged(d: Doc) -> dict[str, dict[str, int]]:
    """The counts of every version of the range added up, per sheet / part."""
    merged: dict[str, dict[str, int]] = {}
    for x in d.versions:
        for sh, st in x.sheets.items():
            m = merged.setdefault(sh, {})
            for k, n in st.items():
                m[k] = m.get(k, 0) + n if k in ("edited", "added", "removed") else 1
    return merged


def _detail(d: Doc) -> str:
    merged = _merged(d)
    if d.state == "new":
        return '<span class="muted">Bản đầu tiên trong mirror</span>' + (
            '<span class="muted"> · sau đó:</span>' + _chips(merged) if merged else "")
    if d.state == "same":
        return '<span class="muted">Lưu lại, không đổi nội dung</span>'
    return _chips(merged) or '<span class="muted">Xem report</span>'


BADGE = {"new": '<span class="st new">Mới</span>', "changed": '<span class="st chg">Đổi</span>',
         "same": '<span class="st same">Lưu lại</span>'}


def _prow(d: Doc, current: str, q: str) -> str:
    """One document in the tree of the panel: state, name, version, who, when, what changed; older versions."""
    v = d.latest
    leaf = d.name.rsplit("/", 1)[-1]
    authors = list(dict.fromkeys(x.author for x in d.versions))
    vers = f"{d.versions[0].shown} → {v.shown}" if len(d.versions) > 1 else v.shown
    hist = ""
    if len(d.versions) > 1:
        hist = '<span class="ph">' + "".join(
            f'<a href="{_link(x, "CHANGES.html")}{q}" title="{html.escape(x.author, quote=True)} · {_local(x.when)}">'
            f'{html.escape(x.shown)}</a>' for x in reversed(d.versions)) + "</span>"
    search = html.escape(f"{d.name} {' '.join(authors)}".lower(), quote=True)
    return (f'<div class="pdoc{" on" if d.name == current else ""}" data-s="{search}" data-st="{d.state}">'
            f'<a class="pm" href="{_link(v, "CHANGES.html")}{q}" title="{html.escape(d.name, quote=True)}">'
            f'{BADGE[d.state]}<span class="pn1"><b>{html.escape(leaf)}</b><span class="pv">{html.escape(vers)}</span></span>'
            f'<span class="pw">{html.escape(", ".join(authors))} · {_local(v.when)}</span>'
            f'<span class="pd">{_detail(d)}</span></a>{hist}</div>')


def _tree(docs: list[Doc], row) -> str:
    """Folders as nested <details>; a folder with one sub-folder and no document is merged into it."""
    root: dict = {}
    for d in docs:
        node = root
        for part in d.name.split("/")[:-1]:
            node = node.setdefault(part, {})
        node.setdefault("", []).append(d)

    def count(node) -> int:
        return len(node.get("", [])) + sum(count(v) for k, v in node.items() if k)

    def walk(node, label: str) -> str:
        subs = {k: v for k, v in node.items() if k}
        while label and len(subs) == 1 and not node.get(""):
            (k, v), = subs.items()
            label, node = f"{label} / {k}", v
            subs = {k: v for k, v in node.items() if k}
        body = "".join(walk(v, k) for k, v in sorted(subs.items())) + "".join(row(d) for d in node.get("", []))
        if not label:
            return body
        return (f'<details open class="dir"><summary>{CHEV}{FOLDER}<span class="dn">{html.escape(label)}</span>'
                f'<span class="cnt">{count(node)}</span></summary><div class="in">{body}</div></details>')

    return walk(root, "")


def panel_tree(docs: list[Doc], current: str, query: dict[str, str], where: dict[str, str]) -> str:
    """The "Tài liệu" tab: where the documents come from, filter, state toggles, open / fold all, the folder tree."""
    q = _qs(query)
    paths = "".join(f'<div class="ppath"><span>{html.escape(label)}</span><code title="Bấm để chép">{html.escape(value)}</code></div>'
                    for label, value in where.items() if value)
    n = {k: sum(d.state == k for d in docs) for k in ("changed", "new", "same")}
    toggles = "".join(f'<button class="pf on" data-st="{k}" title="Bấm để ẩn / hiện">{BADGE[k]}<i>{n[k]}</i></button>'
                      for k in ("changed", "new", "same") if n[k])
    tree = _tree(docs, lambda d: _prow(d, current, q)) or '<div class="dnone">Không có phiên bản nào trong khoảng này.</div>'
    return (f'<div class="ptool">{paths}<input class="dsearch" type="search" placeholder="Lọc tên, thư mục, người sửa…  (Ctrl K: mở nhanh)" '
            f'aria-label="Lọc tài liệu"><div class="prow2">{toggles}<span class="sp"></span>'
            f'<button class="tb" data-all="1" title="Mở tất cả thư mục">Mở hết</button>'
            f'<button class="tb" data-all="0" title="Thu gọn tất cả thư mục">Thu gọn</button></div>'
            f'</div><div class="dtree">{tree}</div>')


def panel_history(versions: list[Version], current: str, base: str, query: dict[str, str]) -> str:
    """The version picker under the header's version badge (DESIGN.md §4): every version of the document,
    newest first, two columns Từ / Đến to compare any two; a row's name opens that version alone (against
    the one before it); ⤓ downloads its file."""
    if not versions:
        return ""
    q = _qs(query)
    on = next((i for i, v in enumerate(versions) if v.commit.startswith(current)), 0)
    fr = next((i for i, v in enumerate(versions) if base and v.commit.startswith(base)), min(on + 1, len(versions) - 1))
    src = kinds.source_name(versions[0].doc)
    rows = []
    for i, v in enumerate(versions):
        vid = html.escape(v.shown)
        cls = " to" * (i == on) + " fr" * (i == fr and i != on)
        rows.append(
            f'<div class="hsv{cls}" data-c="{v.commit}" data-u="{_link(v, "CHANGES.html")}">'
            f'<input type="radio" name="hf" aria-label="Từ v{vid}"{" checked" if i == fr and i != on else ""}>'
            f'<input type="radio" name="ht" aria-label="Đến v{vid}"{" checked" if i == on else ""}>'
            f'<a class="hsm" href="{_link(v, "CHANGES.html")}{q}" title="Xem v{vid} so với version liền trước">v{vid}</a>'
            f'<span class="hsw">{html.escape(v.author)} · {_local(v.when)}</span>'
            f'<a class="hsd" href="{_link(v, src)}" download title="Tải file v{vid}">{ICONS["download"]}</a>'
            f'<div class="hss">{html.escape(_summary_vi(v))}</div></div>')
    head = (f'<div class="hsh"><span>Đang so</span><b>v{html.escape(versions[fr].shown)}</b><span>→</span>'
            f'<b>v{html.escape(versions[on].shown)}</b><span class="hsk">phím [ ] : version trước / sau</span></div>'
            if fr != on else f'<div class="hsh"><b>v{html.escape(versions[on].shown)}</b><span>bản đầu tiên</span></div>')
    return (f'<div class="hsp" data-q="{html.escape(q.lstrip("?"), quote=True)}">{head}'
            f'<div class="hscol"><span>Từ</span><span>Đến</span></div><div class="hslist">{"".join(rows)}</div></div>')


def _summary_vi(v: Version) -> str:
    if v.first:
        return "Bản đầu tiên"
    if v.no_content:
        return "Lưu lại, không đổi nội dung"
    m = re.fullmatch(r"(\d+) (sheet|part)\(s\) changed: (.+)", v.summary)
    return f"Đổi {m[1]} {'sheet' if m[2] == 'sheet' else 'phần'}: {m[3]}" if m else v.summary


def range_select(runs: list[str], query: dict[str, str]) -> str:
    """The range picker of the header: the latest run, the last runs, the last days, one run."""
    key = next((k for k in ("runs", "since", "at") if query.get(k) is not None), None)
    sel = f"{key}={query[key]}" if key else ""

    def opt(value: str, label: str) -> str:
        return f'<option value="{html.escape(value, quote=True)}"{" selected" if value == sel else ""}>{html.escape(label)}</option>'
    picks = [("", "Đợt sync mới nhất"), ("runs=3", "3 đợt gần nhất"),
             (f"since={(datetime.now() - timedelta(days=7)).strftime('%Y-%m-%d')}", "7 ngày qua"),
             (f"since={(datetime.now() - timedelta(days=30)).strftime('%Y-%m-%d')}", "30 ngày qua")]
    picks += [(f"at={r}", _run_label(r)) for r in runs[:30]]
    if sel and sel not in {v for v, _ in picks}:            # a range typed in the address bar
        k, _, v = sel.partition("=")
        day = re.fullmatch(r"(\d{4})-(\d\d)-(\d\d)", v)
        picks.append((sel, f"{int(v)} đợt gần nhất" if k == "runs" and v.isdigit()
                      else f"Từ {day[3]}/{day[2]}/{day[1]}" if k == "since" and day else f"Từ {v}" if k == "since" else v))
    return (f'<select class="dsrange" aria-label="Khoảng thời gian" title="Khoảng thời gian">'
            f'{"".join(opt(v, label) for v, label in picks)}</select>')


def empty_page(title: str) -> str:
    """The one screen when the range holds no document: the header (range, theme) and the empty panel."""
    return f"""<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>{html.escape(title)} · docsync</title>
<link rel="icon" href="{FAVICON}"><style>{REPORT_CSS}{EMPTY_CSS}</style>{HEAD_SMOOTH}</head><body>
<header><span class="brand">{ICON}<span>docsync</span></span><div class="crumb"><span class="doc">{html.escape(title)}</span></div>
{THEME_BTN}</header>
<div class="layout"><div class="main"><div class="none0">{FOLDER}<div><b>Không có tài liệu nào thay đổi trong khoảng này.</b>
<span>Chọn khoảng thời gian khác ở góc phải trên.</span></div></div></div><aside></aside></div>
<script>{JS}</script></body></html>"""


EMPTY_CSS = r"""
.none0{margin:28px;display:flex;gap:14px;align-items:center;padding:28px;border:1px dashed var(--line2);color:var(--fg2);background:var(--card)}
.none0 .fold{width:28px;height:28px}.none0 b{display:block;color:var(--fg);font-size:14px;margin-bottom:4px}.none0 span{font-size:12px;color:var(--muted)}
"""

JS = r"""
const $=s=>document.querySelector(s);
const isDark=()=>{const th=document.documentElement.dataset.theme;return th?th==='dark':matchMedia('(prefers-color-scheme: dark)').matches;};
function setTheme(t){if(t)document.documentElement.dataset.theme=t;else document.documentElement.removeAttribute('data-theme');$('.theme').classList.toggle('is-dark',isDark());}
let saved=null;try{saved=localStorage.getItem('docsync-theme')}catch(e){}setTheme(saved==='light'||saved==='dark'?saved:null);
$('.theme').addEventListener('click',()=>{const t=isDark()?'light':'dark';setTheme(t);try{localStorage.setItem('docsync-theme',t)}catch(e){}});
"""


def _qs(query: dict[str, str]) -> str:
    q = "&".join(f"{k}={quote(v)}" for k, v in query.items() if k in ("runs", "since", "at"))
    return f"?{q}" if q else ""


def with_panel(page_html: bytes, docs: list[Doc], runs: list[str], query: dict[str, str], current: str,
               where: dict[str, str] | None = None, hist: str = "") -> bytes:
    """A page of the one screen (a report, or the empty page) + the range picker of the header and the panel:
    tree, history of the document (hist: panel_history), ‹ ›, Ctrl+K."""
    add = (_docs_data(docs, query, current) + f'<template id="dstree">{panel_tree(docs, current, query, where or {})}</template>'
           + (f'<template id="dshist">{hist}</template>' if hist else "")
           + f'<template id="dsrange">{range_select(runs, query)}</template>'
           + f"<style>{TREE_CSS}{PANEL_CSS}</style><script>{QUICK_JS}{PANEL_JS}</script>"
           + '<i id="dsready" hidden></i>')                     # the page may be drawn now (HEAD_SMOOTH)
    return page_html.replace(b"</body>", add.encode() + b"</body>", 1)


def select(repo: Path, query: dict[str, str]) -> tuple[list[Version], list[str], str]:
    """-> (versions, runs, title) for a query: {} = latest run, runs=N, since=YYYY-MM-DD or a ref, at=<run stamp>."""
    if query.get("at") is not None:
        versions, runs = collect(repo, runs=10 ** 6)
        versions = [v for v in versions if v.run == query["at"]]
        title = "Thay đổi tài liệu · " + _run_label(query["at"])
    elif query.get("since"):
        versions, runs = collect(repo, since=query["since"])
        title = f"Thay đổi tài liệu từ {query['since']}"
    else:
        n = int(query.get("runs") or 1)
        versions, runs = collect(repo, runs=n)
        latest = versions[0].run if versions else ""
        title = "Thay đổi tài liệu · " + (_run_label(latest) if n == 1 else f"{n} đợt sync gần nhất")
    return versions, runs, title


def build(repo: Path, query: dict[str, str], where: dict[str, str] | None = None) -> tuple[str, str]:
    """The address "/" for a query (see select) -> ("redirect", report url) to a document of the range (the one
    named by doc= when it is there, else the first in the tree), or ("page", html) when the range is empty."""
    versions, runs, title = select(repo, query)
    docs = _ordered(group(versions))
    if docs:
        d = next((x for x in docs if x.name == query.get("doc")), docs[0])
        return "redirect", _link(d.latest, "CHANGES.html") + _qs(query)
    return "page", with_panel(empty_page(title).encode("utf-8"), [], runs, query, "", where).decode("utf-8")


# ------------------------------------------------------------------ local server
@functools.lru_cache(maxsize=1)
def _code_stamp() -> str:
    """Any change to the page code makes new pages. Read once, when the code is loaded: a server still
    running the old code must not store its pages under the new code's key."""
    import hashlib
    from . import report as report_mod
    here = Path(report_mod.__file__).parent
    return hashlib.sha1(b"".join((here / f).read_bytes() for f in ("report.py", "textreport.py", "kinds.py", "overview.py",
                                                         "drawing_html.py", "pdfcrop.py", "chart_svg.py"))).hexdigest()[:10]


def report_for(repo: Path, commit: str, doc: str, base: str | None = None) -> bytes | None:
    """The visual report of one version, drawn now from that version's source.xlsx and the one before it
    (so a better renderer shows old versions better too). Cached per version and renderer.
    base: another version of the document: the report is then every change between the two, the older one
    always the old side (DESIGN.md §4, tab Lịch sử)."""
    import hashlib
    import tempfile
    from . import report as report_mod
    from .settings import STATE_DIR
    source = kinds.source_name(doc)
    new = read_blob(repo, commit, f"{doc}/{source}")
    if new is None:
        return None
    stamp = _code_stamp()
    if base and _older(repo, commit, base):
        commit, base = base, commit                 # base is the newer one: it becomes the new side
        new = read_blob(repo, commit, f"{doc}/{source}")
    shown = {v.commit: v.shown for v in history(repo, doc)}       # '3.0 · 05:40' when a number has several saves
    name = lambda c: next((x for k, x in shown.items() if c and k.startswith(c)), None)    # noqa: E731
    key = hashlib.sha1(f"{commit}\0{doc}\0{stamp}\0{base or ''}\0{name(commit)}\0{name(base)}".encode()).hexdigest()[:20]
    cache = STATE_DIR / "reports" / f"{key}.html"
    if cache.is_file():
        return cache.read_bytes()
    head = git(repo, "log", "-1", "--format=%an%x1f%aI%x1f%s", commit).strip().split("\x1f")
    prev = base or git(repo, "log", "-1", "--format=%H", f"{commit}~1", "--", f"{doc}/{source}", check=False).strip()
    md = (read_blob(repo, commit, f"{doc}/CHANGES.md") or b"").decode("utf-8", "replace")
    url = re.search(r"^- \*\*Open original:\*\* (\S+)", md, re.M)
    vid = head[2][len(doc) + 2:].partition(" by ")[0] if len(head) > 2 else ""
    when = datetime.fromisoformat(head[1].replace("Z", "+00:00")).astimezone(timezone.utc)
    meta = {"author": head[0], "when": _local(when), "version": name(commit) or vid,
            "url": url.group(1) if url else "", "file": source,
            "warnings": re.findall(r"^- \*\*Warning:\*\* (.+)$", md, re.M)}
    if prev:                        # the header always says from which version to which (DESIGN.md §4)
        b = git(repo, "log", "-1", "--format=%s", prev).strip()
        meta["base_version"] = name(prev) or (b[len(doc) + 2:].partition(" by ")[0] if b.startswith(doc + " v") else prev[:7])
    kind = kinds.text_kind(doc)
    if kind:
        from . import textreport
        old_src = read_blob(repo, prev, f"{doc}/{source}") if prev else None
        old, old_pics = kinds.read_bytes(old_src, kind) if old_src is not None else (None, {})
        cur, cur_pics = kinds.read_bytes(new, kind)       # both sides read now, by the same reader
        out = textreport.build(old, cur, doc, meta, pictures_old=old_pics.get,
                               pictures_new=cur_pics.get).encode("utf-8")
        return _cache_put(cache, out)
    with tempfile.TemporaryDirectory() as t:
        new_p = Path(t) / "new.xlsx"
        new_p.write_bytes(new)
        old_p = None
        old = read_blob(repo, prev, f"{doc}/{source}") if prev else None
        if old:
            old_p = Path(t) / "old.xlsx"
            old_p.write_bytes(old)
        pdf = read_blob(repo, commit, f"{doc}/render.pdf")
        pdf_p = None
        if pdf:
            pdf_p = Path(t) / "render.pdf"
            pdf_p.write_bytes(pdf)
        out = report_mod.build_report(old_p, new_p, f"{doc} — v{vid}", meta, render_pdf=pdf_p,
                                      pictures=lambda p: read_blob(repo, commit, f"{doc}/{p}")).encode("utf-8")
    return _cache_put(cache, out)


def _older(repo: Path, a: str, b: str) -> bool:
    """a comes before b in the mirror's history."""
    import subprocess
    return subprocess.run(["git", "-C", str(repo), "merge-base", "--is-ancestor", a, b],
                          capture_output=True).returncode == 0


def _cache_put(cache: Path, out: bytes) -> bytes:
    try:                                   # the cache only saves time: a read-only home must not fail the page
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(out)
    except OSError:
        pass
    return out


def _docs_data(docs: list[Doc], query: dict[str, str], current: str) -> str:
    """The documents of the range, for the report's panel, its ‹ › buttons and Ctrl+K."""
    q = _qs(query)
    docs = _ordered(docs)
    items = []
    for d in docs:
        v = d.latest
        folder, _, leaf = d.name.rpartition("/")
        n = sum(sum(x for k, x in st.items() if k in ("edited", "added", "removed")) for st in v.sheets.values())
        items.append({"n": d.name, "f": folder, "l": leaf, "s": d.state, "v": v.shown, "a": v.author,
                      "w": _local(v.when), "k": n, "u": _link(v, "CHANGES.html") + q})
    data = {"docs": items, "cur": next((i for i, d in enumerate(docs) if d.name == current), -1)}
    return ('<script type="application/json" id="dsdocs">'
            + json.dumps(data, ensure_ascii=False).replace("</", "<\\/") + "</script>")


# The report page, served here, becomes the one screen: the sheet in the middle, on the right one panel with two
# tabs (Thay đổi = the report's own list, Tài liệu = the documents of the range by folder) that folds into a rail;
# ‹ k/N › on the panel's tab bar and Shift+N / Shift+P go to the next document; Ctrl+K opens any document by name.
TREE_CSS = r"""
.chev{flex:none;color:var(--muted);transition:transform .12s}details[open]>summary>.chev{transform:rotate(90deg)}
.cnt{font-size:11px;font-weight:600;color:var(--fg2);background:var(--line);border-radius:0;padding:0 7px;line-height:18px;margin-left:auto}
.fold{flex:none;color:#c9a227}.dn{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
details.dir>summary{list-style:none;display:flex;align-items:center;gap:6px;height:30px;padding:0 6px;border-radius:0;font-weight:600;cursor:pointer;font-size:13px}
details.dir>summary::-webkit-details-marker{display:none}
details.dir>summary:hover{background:var(--accent-soft)}
details.dir>.in{margin-left:12px;padding-left:6px;border-left:1px solid var(--line)}
.st{flex:none;display:inline-block;width:46px;text-align:center;font-size:10.5px;font-weight:700;border-radius:0;line-height:18px}
.st.new{background:var(--accent-soft);color:var(--accent)}.st.chg{background:var(--warn-soft);color:var(--warn)}.st.same{background:var(--line);color:var(--muted)}
.shc{display:inline-flex;align-items:center;gap:4px;margin-right:6px;flex-wrap:wrap}.shc b{font-weight:600}
.shc i{font-style:normal;font-size:11px;border-radius:0;padding:0 5px;line-height:17px}
.shc i.e{background:var(--warn-soft);color:var(--warn)}.shc i.a{background:var(--pass-soft);color:var(--pass)}
.shc i.d{background:var(--fail-soft);color:var(--fail)}.shc i.n{background:var(--line);color:var(--fg2)}
.muted{color:var(--muted)}
"""

PANEL_CSS = r"""
.layout{grid-template-columns:minmax(0,1fr) var(--pw,400px)}
aside{position:relative}
.pgrip{position:absolute;left:-3px;top:0;bottom:0;width:6px;cursor:col-resize;z-index:20}
.pgrip:hover,body.pdrag .pgrip{background:linear-gradient(90deg,transparent 2px,var(--accent) 2px,var(--accent) 4px,transparent 4px)}
body.pdrag{cursor:col-resize;user-select:none}
body.pdrag-y{cursor:row-resize;user-select:none}
/* the rail of a folded panel: only then */
.ptabs{display:none}
.ptab{display:grid;place-items:center;width:34px;height:34px;border:0;background:none;color:var(--fg2);cursor:pointer}
.ptab:hover{background:var(--accent-soft);color:var(--fg)}
.ptab svg,.pcol svg{flex:none}
.pcol{width:30px;height:30px;border:0;border-radius:0;background:none;color:var(--fg2);cursor:pointer;display:grid;place-items:center;flex:none}
.pcol:hover{background:var(--accent-soft);color:var(--fg)}
/* section headers (VS Code style): fold / unfold; the bar between the two sections shares the height */
.psh{display:flex;align-items:center;gap:4px;flex:none;height:36px;padding:0 6px 0 0;border-bottom:1px solid var(--line);background:var(--card);container:psh/inline-size}
.psh+.pn{border-bottom:0}
.pst{flex:1;min-width:0;display:flex;align-items:center;gap:7px;height:100%;padding:0 8px;border:0;background:none;color:var(--fg);font:inherit;
 font-size:11.5px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;cursor:pointer;text-align:left}
.pst:hover{background:var(--bg)}
.pst .pchev{width:0;height:0;border-left:4.5px solid transparent;border-right:4.5px solid transparent;border-top:5.5px solid currentColor;transition:transform .12s}
.psh.pfold .pchev{transform:rotate(-90deg)}
.pst .n{font-size:11px;min-width:18px;padding:0 5px;background:var(--bg);color:var(--fg2);font-weight:600;text-align:center;letter-spacing:0}
@container psh (max-width:300px){.pst .lbl{display:none}}
.psh[data-p="ch"]{border-top:3px solid var(--line2)}   /* the two sections apart at a glance */
.psplit{flex:none;height:5px;margin:-2px 0;position:relative;z-index:5;cursor:row-resize}
.psplit:hover,body.pdrag-y .psplit{background:linear-gradient(transparent 1px,var(--accent) 1px,var(--accent) 3px,transparent 3px)}
.psplit[hidden]{display:none}
.pn{display:none;flex:1;min-height:0;flex-direction:column}.pn.on{display:flex}.pn.on[hidden]{display:none}
.pn[data-p="ch"]>.list{flex:1}
.ptool{flex:none;padding:10px 12px 8px;border-bottom:1px solid var(--line);display:flex;flex-direction:column;gap:8px}
.dsearch{height:32px;padding:0 10px;border:1px solid var(--line);border-radius:0;background:var(--card);color:var(--fg);font:inherit;font-size:13px}
.dsearch:focus{outline:2px solid var(--accent);outline-offset:-1px}
.prow2{display:flex;align-items:center;gap:6px}.prow2 .sp{flex:1}
.pf{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--line);border-radius:0;padding:2px 6px 2px 3px;background:var(--card);cursor:pointer;font:inherit}
.pf i{font-style:normal;font-size:11px;font-weight:600;color:var(--fg2)}.pf:not(.on){opacity:.45}.pf:not(.on) .st{text-decoration:line-through}
.tb{height:26px;padding:0 8px;border:1px solid var(--line);border-radius:0;background:var(--card);color:var(--fg2);font:inherit;font-size:12px;cursor:pointer}
.tb:hover{color:var(--fg);border-color:var(--muted)}
.ppath{display:flex;align-items:center;gap:8px;min-width:0;font-size:11.5px}.ppath span{flex:none;width:76px;color:var(--muted)}
.ppath code{font:11.5px ui-monospace,SFMono-Regular,Consolas,monospace;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;cursor:copy;color:var(--fg2)}
.ppath code:hover{color:var(--fg)}.ppath code.ok{color:var(--accent)}
header .dsrange{height:32px;flex:none;max-width:180px;border-radius:0;border:1px solid rgba(255,255,255,.55);background:transparent;color:#fff;padding:0 8px;font:inherit;font-size:13px;cursor:pointer}
header .dsrange:hover{background:rgba(255,255,255,.14);border-color:#fff}header .dsrange option{color:#111;background:#fff}
.dtree{flex:1;overflow:auto;padding:6px 8px 16px}
.pdoc{border-radius:0;margin:1px 0}
.pdoc .pm{display:grid;grid-template-columns:46px minmax(0,1fr);column-gap:8px;row-gap:1px;padding:6px 6px;border-radius:0;color:var(--fg);text-decoration:none}
.pdoc .pm:hover{background:var(--accent-soft)}.pdoc.on>.pm{background:var(--accent-soft);box-shadow:inset 3px 0 0 var(--accent)}
.pdoc .st{grid-row:1;align-self:start;margin-top:1px}
.pn1{display:flex;gap:8px;align-items:baseline;min-width:0}.pn1 b{font-weight:600;font-size:13px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pv{flex:none;margin-left:auto;font-size:11px;color:var(--fg2);font-variant-numeric:tabular-nums}
.pw,.pd{grid-column:2;font-size:11.5px;color:var(--muted);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pd{white-space:normal;line-height:1.7}
.ph{display:flex;gap:4px;padding:0 6px 4px 60px;flex-wrap:wrap}
.ph a{font-size:11px;color:var(--accent);text-decoration:none;border:1px solid var(--line);border-radius:0;padding:0 5px}.ph a:hover{border-color:var(--accent)}
.hide{display:none!important}
.dnone{padding:16px;color:var(--muted);font-size:13px}
.layout.pc{grid-template-columns:minmax(0,1fr) 44px}
.layout.pc .pn,.layout.pc .psh,.layout.pc .psplit,.layout.pc .pgrip{display:none}
.layout.pc .ptabs{display:flex;flex-direction:column;align-items:center;padding:8px 0;gap:6px}
.layout.pc .pcol{transform:scaleX(-1)}
.dnav{display:inline-flex;align-items:center;gap:2px;color:var(--fg2);flex:none}.dnav+.pcol{margin-left:2px}
.dnav button{width:26px;height:26px;border:1px solid var(--line);border-radius:0;background:var(--card);color:var(--fg2);cursor:pointer;display:grid;place-items:center}
.dnav button:hover:not(:disabled){color:var(--fg);border-color:var(--muted)}.dnav button:disabled{opacity:.35;cursor:default}
.dnav span{font-size:12px;min-width:40px;text-align:center;font-variant-numeric:tabular-nums}
.layout.pc .dnav{display:none}
/* version picker: a popover under the header's version badge (DESIGN.md §4) */
header .ver.vbtn{cursor:pointer;font:inherit;height:32px;padding:0 12px;font-size:13px;font-weight:600;background:transparent;display:inline-flex;gap:8px;align-items:center}
header .ver.vbtn:hover,header .ver.vbtn[aria-expanded="true"]{background:rgba(255,255,255,.14);border-color:#fff}
.hspop{position:fixed;z-index:60;width:min(420px,calc(100vw - 16px));max-height:min(70vh,560px);display:none;flex-direction:column;
 background:var(--card);color:var(--fg);border:1px solid var(--line);box-shadow:0 8px 28px rgba(0,0,0,.22);font-size:12px}
.hspop.open{display:flex}
.hspop .hsp{display:flex;flex-direction:column;min-height:0;flex:1}
.hspop .hsp{display:flex;flex-direction:column;min-height:0;flex:1}
.hsh{display:flex;align-items:baseline;gap:6px;padding:9px 12px;border-bottom:1px solid var(--line)}
.hsh b{font-size:13px}.hsk{margin-left:auto;font-size:11px;color:var(--muted)}
.hscol{display:flex;gap:0;padding:5px 12px 3px;font-size:10.5px;font-weight:600;color:var(--muted);text-transform:uppercase}
.hscol span{width:26px;text-align:center}
.hslist{overflow:auto;min-height:0;flex:1;padding:0 0 6px}
.hsv{display:grid;grid-template-columns:26px 26px auto 1fr 36px;align-items:center;padding:6px 8px 6px 12px;border-top:1px solid var(--line)}
.hsv:hover{background:var(--hover,rgba(127,127,127,.08))}
.hsv.to{background:var(--accent-soft);box-shadow:inset 3px 0 0 var(--accent)}
.hsv input{grid-row:1/3;width:16px;height:16px;margin:0;justify-self:center;accent-color:var(--accent);cursor:pointer}
.hsm{font-weight:600;font-size:13px;color:var(--fg);text-decoration:none;font-variant-numeric:tabular-nums;padding:0 8px 0 4px}
.hsm:hover{color:var(--accent);text-decoration:underline}
.hsw{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
/* ⤓ spans both lines of the row: centred, a 36px square to hit */
.hsd{grid-column:5;grid-row:1/3;align-self:center;width:36px;height:36px;display:grid;place-items:center;color:var(--fg2);text-decoration:none;border:1px solid transparent}.hsd svg{width:16px;height:16px}
.hsd:hover{border-color:var(--line);color:var(--accent)}
.hss{grid-column:3/5;font-size:11.5px;color:var(--fg2);padding-left:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
"""

_I_LIST = ('<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h0M2.5 8h0M2.5 12h0" '
           'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" fill="none"/></svg>')
_I_COL = ('<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 3.5 8.5 8 4 12.5M8.5 3.5 13 8l-4.5 4.5" '
          'stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>')
_I_PREV = ('<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M10 3.5 5.5 8l4.5 4.5" stroke="currentColor" '
           'stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/></svg>')

PANEL_JS = r"""
(()=>{
const D=JSON.parse(document.getElementById('dsdocs').textContent), lay=document.querySelector('.layout'),
  aside=document.querySelector('aside'); if(!lay||!aside) return;
const ST='docsync-panel'; let st={}; try{ st=JSON.parse(localStorage.getItem(ST)||'{}'); }catch(e){}
const save=()=>{ try{ localStorage.setItem(ST, JSON.stringify(st)); }catch(e){} };
// the range picker sits in the header, left of the theme button; a new range keeps this document when it is in it
const th=document.querySelector('header .theme'), rg=document.getElementById('dsrange');
if(th && rg){ th.before(rg.content.cloneNode(true));
  document.querySelector('header .dsrange').addEventListener('change', e=>{ const v=e.target.value, d=D.docs[D.cur];
    const q=[v, d?'doc='+encodeURIComponent(d.n):''].filter(Boolean).join('&'); location.href='/'+(q?'?'+q:''); }); }
const report=aside.children.length>0;          // a report has its own list of changes; the empty page has none
// ---- tabs: Thay đổi (the report's list) | Tài liệu (the folder tree, drawn by the server)
const ch=document.createElement('div'); ch.className='pn'; ch.dataset.p='ch';
while(aside.firstChild) ch.appendChild(aside.firstChild);
const nCh=(typeof ITEMS!=='undefined'?ITEMS:[]).reduce((s,x)=>s+x.length,0);
// ---- two sections, one above the other (DESIGN.md §4): Tài liệu (the folder tree, drawn by the server) above,
// Thay đổi (the report's list) below; a header folds its section, a bar between them shares the height
const tabs=document.createElement('div'); tabs.className='ptabs';        // the rail of a folded panel
tabs.innerHTML=`<button class="pcol" title="Mở panel (phím \\)">__COL__</button>`
 +`<button class="ptab" data-p="docs" title="Tài liệu (${D.docs.length})">__FOLDER__</button>`
 +(report?`<button class="ptab" data-p="ch" title="Thay đổi (${nCh})">__LIST__</button>`:'');
const dc=document.createElement('div'); dc.className='pn on'; dc.dataset.p='docs';
dc.appendChild(document.getElementById('dstree').content.cloneNode(true));
ch.classList.add('on');
const head=(p, icon, label, n, extra='')=>{ const h=document.createElement('div'); h.className='psh'; h.dataset.p=p;
  h.innerHTML=`<button class="pst" title="Bấm: thu gọn / mở · bấm đúp: chỉ xem phần này"><i class="pchev"></i>${icon}`
   +`<span class="lbl">${label}</span><span class="n">${n}</span></button>${extra}`; return h; };
const hD=head('docs', '__FOLDER__', 'Tài liệu', D.docs.length, `<button class="pcol" title="Thu gọn panel (phím \\)">__COL__</button>`);
const hC=head('ch', '__LIST__', 'Thay đổi', nCh);
const split=document.createElement('div'); split.className='psplit'; split.title='Kéo để chia chiều cao';
const grip=document.createElement('div'); grip.className='pgrip'; grip.title='Kéo để đổi độ rộng panel';
aside.append(grip, tabs, hD, dc, ...(report ? [split, hC, ch] : []));
// ---- filter: text and states
const F={q:'', off:new Set(st.off||[])};
function apply(){
  const words=F.q.toLowerCase().split(/\s+/).filter(Boolean);
  dc.querySelectorAll('.pdoc').forEach(d=>{
    const ok=words.every(w=>d.dataset.s.includes(w)) && !F.off.has(d.dataset.st);
    d.classList.toggle('hide',!ok); });
  const any=words.length;
  dc.querySelectorAll('details.dir').forEach(x=>{ const vis=!!x.querySelector('.pdoc:not(.hide)'); x.classList.toggle('hide',!vis); if(any&&vis) x.open=true; });
  dc.querySelectorAll('.pf').forEach(b=>b.classList.toggle('on',!F.off.has(b.dataset.st)));
}
const inp=dc.querySelector('.dsearch');
inp.addEventListener('input', ()=>{ F.q=inp.value; apply(); });
inp.addEventListener('keydown', e=>{ e.stopPropagation(); if(e.key==='Enter'){ const a=dc.querySelector('.pdoc:not(.hide) .pm'); if(a) dsOpen(a.href); } });
dc.addEventListener('click', e=>{
  const a=e.target.closest('.pm,.ph a'); if(a && !e.ctrlKey && !e.metaKey && !e.shiftKey){ e.preventDefault(); return dsOpen(a.href); }
  const f=e.target.closest('.pf'); if(f){ F.off.has(f.dataset.st)?F.off.delete(f.dataset.st):F.off.add(f.dataset.st); st.off=[...F.off]; save(); return apply(); }
  const t=e.target.closest('.tb'); if(t){ const o=t.dataset.all==='1'; dc.querySelectorAll('details.dir').forEach(d=>d.open=o); return; }
  const c=e.target.closest('.ppath code'); if(c && navigator.clipboard) navigator.clipboard.writeText(c.textContent).then(()=>{
    c.classList.add('ok'); setTimeout(()=>c.classList.remove('ok'), 900); }); });
apply();
const on=dc.querySelector('.pdoc.on');
// ---- folding, height, width
st.fold=st.fold||{docs: D.docs.length<=1, ch:false};
if(st.tab==='ch'){ st.fold.ch=false; delete st.tab; }          // a document opened from the tree: its changes shown
if(!report) st.fold.docs=false;
function layout(){
  const fd=!!st.fold.docs, fc=report && !!st.fold.ch, both=report && !fd && !fc;
  hD.classList.toggle('pfold', fd); hC.classList.toggle('pfold', fc);
  dc.hidden=fd; ch.hidden=!report || fc; split.hidden=!both;
  const th=Math.max(60, st.th || Math.round(aside.clientHeight*0.32));
  dc.style.flex=both ? `0 0 ${th}px` : '1 1 0';
  ch.style.flex='1 1 0';
  if(!fd && on) on.scrollIntoView({block:'nearest'});
}
function show(p, collapsed){                          // p: a section to open (from the rail), or null
  st.col=collapsed; if(p) st.fold[p]=false; save();
  lay.classList.toggle('pc', collapsed); layout();
  dispatchEvent(new Event('resize'));                 // the sheet is wider / narrower: place drawings again
}
aside.addEventListener('click', e=>{
  if(e.target.closest('.pcol')) return show(null, !lay.classList.contains('pc'));
  const r=e.target.closest('.ptabs .ptab'); if(r) return show(r.dataset.p, false);
  const t=e.target.closest('.pst'); if(t && report){ const p=t.parentElement.dataset.p; st.fold[p]=!st.fold[p]; save(); layout(); } });
aside.addEventListener('dblclick', e=>{ const t=e.target.closest('.pst'); if(!t || !report) return;
  const p=t.parentElement.dataset.p; st.fold={docs:p!=='docs', ch:p!=='ch'}; save(); layout(); });
split.addEventListener('mousedown', e=>{ e.preventDefault(); document.body.classList.add('pdrag-y');
  const top=dc.getBoundingClientRect().top;
  const mv=ev=>{ st.th=Math.round(Math.min(Math.max(ev.clientY-top, 60), aside.clientHeight-200)); layout(); };
  const up=()=>{ document.body.classList.remove('pdrag-y'); removeEventListener('mousemove',mv); removeEventListener('mouseup',up); save(); };
  addEventListener('mousemove',mv); addEventListener('mouseup',up); });
const cur=()=>null;
if(st.pw) lay.style.setProperty('--pw', st.pw+'px');
show(null, report ? !!st.col : false);
grip.addEventListener('mousedown', e=>{ e.preventDefault(); document.body.classList.add('pdrag');
  const mv=ev=>{ const w=Math.min(Math.max(innerWidth-ev.clientX, 280), innerWidth*0.6); st.pw=Math.round(w); lay.style.setProperty('--pw', st.pw+'px'); };
  const up=()=>{ document.body.classList.remove('pdrag'); removeEventListener('mousemove',mv); removeEventListener('mouseup',up); save(); dispatchEvent(new Event('resize')); };
  addEventListener('mousemove',mv); addEventListener('mouseup',up); });
// ---- ‹ k/N › on the tab bar, next to the list of documents: the next / previous document of the range
if (D.docs.length>1 && D.cur>=0){
  const nav=document.createElement('span'); nav.className='dnav';
  nav.innerHTML=`<button data-d="-1" title="Tài liệu trước (Shift P)">__PREV__</button><span>${D.cur+1} / ${D.docs.length}</span>`
   +`<button data-d="1" title="Tài liệu sau (Shift N)" style="transform:scaleX(-1)">__PREV__</button>`;
  hD.querySelector('.pcol').before(nav);
  const go=d=>{ const t=D.docs[D.cur+d]; if(t) dsOpen(t.u); };
  nav.querySelectorAll('button').forEach(b=>{ b.disabled=!D.docs[D.cur+ +b.dataset.d]; b.onclick=()=>go(+b.dataset.d); });
  document.addEventListener('keydown', e=>{ if(e.target.closest('input,textarea')) return;
    if(e.key==='N') go(1); if(e.key==='P') go(-1); });
}
document.addEventListener('keydown', e=>{ if(e.key==='\\' && !e.target.closest('input,textarea')) show(cur(), !lay.classList.contains('pc')); });
// ---- version picker: the header's version badge opens every version of the document, Từ / Đến (DESIGN.md §4)
const hT=document.getElementById('dshist'), vb=document.querySelector('header .ver.vno');
if(hT && vb){
  const pop=document.createElement('div'); pop.className='hspop'; pop.appendChild(hT.content.cloneNode(true));
  document.body.appendChild(pop);
  const btn=document.createElement('button'); btn.className='ver vbtn'; btn.type='button';
  btn.title='Chọn version để xem hoặc so sánh'; btn.setAttribute('aria-expanded','false');
  btn.innerHTML=vb.innerHTML+' <span aria-hidden="true">▾</span>'; vb.replaceWith(btn);
  const rows=[...pop.querySelectorAll('.hsv')], q=pop.querySelector('.hsp').dataset.q;
  const at=c=>rows.findIndex(r=>r.classList.contains(c)), to=()=>Math.max(at('to'),0);
  const place=()=>{ const r=btn.getBoundingClientRect(); pop.style.top=(r.bottom+6)+'px';
    pop.style.left=Math.max(8, Math.min(r.left, innerWidth-pop.offsetWidth-8))+'px'; };
  const open=o=>{ pop.classList.toggle('open',o); btn.setAttribute('aria-expanded',o); if(o){ place();
    const t=rows[to()]; if(t) t.scrollIntoView({block:'nearest'}); } };
  btn.addEventListener('click', e=>{ e.stopPropagation(); open(!pop.classList.contains('open')); });
  document.addEventListener('click', e=>{ if(!pop.contains(e.target) && e.target!==btn) open(false); });
  document.addEventListener('keydown', e=>{ if(e.key==='Escape') open(false); });
  addEventListener('resize', ()=>{ if(pop.classList.contains('open')) place(); });
  // a version alone: against the one before it; two versions: the older one on the left, whichever column it is in
  const alone=i=>dsOpen(rows[i].dataset.u+(q?'?'+q:''));
  const pair=(f,t)=>{ if(f===t) return alone(t); const n=Math.min(f,t), o=Math.max(f,t);     // newest first
    if(o===n+1) return alone(n);
    dsOpen(rows[n].dataset.u+'?base='+rows[o].dataset.c+(q?'&'+q:'')); };
  pop.addEventListener('change', e=>{ const r=e.target.closest('.hsv'), i=rows.indexOf(r);
    if(e.target.name==='ht') pair(at('fr')>=0 ? at('fr') : i, i);
    else pair(i, to()); });
  pop.addEventListener('click', e=>{ const a=e.target.closest('.hsm');
    if(a && !e.ctrlKey && !e.metaKey && !e.shiftKey){ e.preventDefault(); alone(rows.indexOf(a.closest('.hsv'))); } });
  document.addEventListener('keydown', e=>{ if(e.target.closest('input,textarea,select')) return;
    if(e.key==='[' && to()+1<rows.length) alone(to()+1);
    if(e.key===']' && to()>0) alone(to()-1); });
}
})();
""".replace("__LIST__", _I_LIST).replace("__FOLDER__", FOLDER).replace("__COL__", _I_COL).replace("__PREV__", _I_PREV)

# Ctrl+K: open any document of the range by typing part of its name (every page of the one screen)
QUICK_JS = r"""
(()=>{
const D=JSON.parse(document.getElementById('dsdocs').textContent);
// opening a document (tree, ‹ ›, Ctrl+K) shows its changes: the panel opens on "Thay đổi"
window.dsOpen=url=>{ try{ const k='docsync-panel', st=JSON.parse(localStorage.getItem(k)||'{}');
  st.tab='ch'; st.col=false; localStorage.setItem(k, JSON.stringify(st)); }catch(e){} location.href=url; };
const css=`.qk{position:fixed;inset:0;z-index:100;background:rgba(0,0,0,.28);display:none;align-items:flex-start;justify-content:center;padding-top:12vh}
.qk.on{display:flex}.qk>div{width:min(640px,92vw);background:var(--card);color:var(--fg);border:1px solid var(--line);border-radius:0;box-shadow:0 18px 48px rgba(0,0,0,.25);overflow:hidden}
.qk input{width:100%;box-sizing:border-box;height:46px;border:0;border-bottom:1px solid var(--line);padding:0 16px;font:inherit;font-size:15px;background:var(--card);color:var(--fg);outline:0}
.qk ul{list-style:none;margin:0;padding:6px;max-height:50vh;overflow:auto}.qk li{padding:8px 10px;border-radius:0;cursor:pointer;display:flex;gap:10px;align-items:baseline}
.qk li.on{background:var(--accent-soft)}.qk li b{font-weight:600}.qk li small{color:var(--muted);margin-left:auto;white-space:nowrap}
.qk .f{color:var(--muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.qk .e{padding:14px;color:var(--muted)}`;
const box=document.createElement('div'); box.className='qk';
box.innerHTML='<style>'+css+'</style><div><input placeholder="Mở tài liệu: gõ một phần tên…" aria-label="Mở tài liệu"><ul></ul></div>';
document.body.appendChild(box);
const inp=box.querySelector('input'), ul=box.querySelector('ul'); let hits=[], k=0;
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
function draw(){
  const w=inp.value.toLowerCase().split(/\s+/).filter(Boolean);
  hits=D.docs.filter(d=>w.every(x=>d.n.toLowerCase().includes(x))).slice(0,50); k=Math.min(k,Math.max(hits.length-1,0));
  ul.innerHTML=hits.length ? hits.map((d,i)=>`<li class="${i===k?'on':''}" data-i="${i}"><b>${esc(d.l)}</b><span class="f">${esc(d.f)}</span><small>${esc(d.v)} · ${esc(d.a)}</small></li>`).join('')
    : '<li class="e">Không có tài liệu nào khớp.</li>';
  const on=ul.querySelector('.on'); if(on) on.scrollIntoView({block:'nearest'});
}
const open=o=>{ box.classList.toggle('on',o); if(o){ inp.value=''; k=0; draw(); inp.focus(); } };
document.addEventListener('keydown', e=>{ if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='k'){ e.preventDefault(); open(!box.classList.contains('on')); } });
inp.addEventListener('input', ()=>{ k=0; draw(); });
inp.addEventListener('keydown', e=>{ e.stopPropagation();
  if(e.key==='Escape') open(false);
  if(e.key==='ArrowDown'){ e.preventDefault(); k=Math.min(k+1,hits.length-1); draw(); }
  if(e.key==='ArrowUp'){ e.preventDefault(); k=Math.max(k-1,0); draw(); }
  if(e.key==='Enter' && hits[k]) dsOpen(hits[k].u); });
ul.addEventListener('click', e=>{ const li=e.target.closest('li[data-i]'); if(li) dsOpen(hits[+li.dataset.i].u); });
box.addEventListener('mousedown', e=>{ if(e.target===box) open(false); });
// links to a report keep the range, so its panel lists the same documents
const rq=new URLSearchParams(location.search); rq.delete('base');      // the compared version belongs to one page only
document.querySelectorAll('a[href^="/v/"]').forEach(a=>{ if(a.pathname.endsWith('/CHANGES.html') && !a.search) a.search=rq.toString(); });
})();
"""


TYPES = {".html": "text/html; charset=utf-8", ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
         ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
         ".drawio": "application/octet-stream",
         ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg",
         ".gif": "image/gif", ".svg": "image/svg+xml", ".md": "text/plain; charset=utf-8", ".txt": "text/plain; charset=utf-8"}


class Job:
    """The Sync / Push buttons: one `docs sync` or `docs push` at a time, run as a child process from the folder of
    docsync.json; its output is kept for the page, which asks for it every second (GET /api/job).
    A read-only machine (settings.read_only: the GitLab runner pushes, or a team member) gets `docs pull` instead:
    only one machine may push the mirror."""
    KEEP = 400                                  # output lines kept

    def __init__(self, cwd: Path, repo: Path, read_only: bool | None = None):
        from .settings import read_only as ro
        self.cwd, self.repo = Path(cwd), repo
        if read_only is None:
            f = self.cwd / "docsync.json"
            read_only = ro(json.loads(f.read_text(encoding="utf-8")) if f.exists() else {})
        self.read_only = read_only
        self.kinds = ("pull",) if read_only else ("sync", "push")
        self.lock = threading.Lock()
        self.kind, self.lines, self.code, self.proc, self.started = "", [], None, None, 0.0

    def start(self, kind: str) -> bool:
        import os
        import subprocess
        import sys
        with self.lock:
            if self.proc is not None and self.proc.poll() is None:
                return False
            pkg = str(Path(__file__).resolve().parent.parent)        # this docsync, also as the plugin's copy
            env = {**os.environ, "PYTHONIOENCODING": "utf-8",
                   "PYTHONPATH": os.pathsep.join(x for x in (pkg, os.environ.get("PYTHONPATH", "")) if x)}
            if kind == "pull":
                env["DOCSYNC_MIRROR"] = str(self.repo)                # a team member has no docsync.json to find it
            self.kind, self.lines, self.code, self.started = kind, [], None, time.time()
            self.proc = subprocess.Popen([sys.executable, "-u", "-m", "docsync.cli", kind], cwd=self.cwd, env=env,
                                         stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                         text=True, encoding="utf-8", errors="replace")
            threading.Thread(target=self._read, args=(self.proc,), daemon=True).start()
            return True

    def _read(self, proc) -> None:
        for line in proc.stdout:
            line = line.rstrip("\n")
            if line.strip():
                self.lines.append(line)
                del self.lines[:-self.KEEP]
        self.code = proc.wait()

    def ahead(self) -> int | None:
        """Commits of the mirror not pushed yet (None: no remote branch to compare with)."""
        out = git(self.repo, "rev-list", "--count", "@{u}..HEAD", check=False).strip()
        return int(out) if out.isdigit() else None

    def pending(self) -> list[str]:
        """What a push would send: the subjects of the commits not pushed yet, newest first (at most 30)."""
        out = git(self.repo, "log", "-30", "--format=%s", "@{u}..HEAD", check=False)
        return [x for x in out.splitlines() if x.strip()]

    def state(self) -> dict:
        running = self.proc is not None and self.proc.poll() is None
        if self.proc is not None and not running and self.code is None:
            self.code = self.proc.wait()
        ahead = None if running or self.read_only else self.ahead()     # read-only: never offer a push
        return {"mode": "pull" if self.read_only else "sync", "kind": self.kind, "running": running, "code": None if running else self.code,
                "lines": self.lines[-120:], "ahead": ahead, "pending": self.pending() if ahead else []}


ACTIONS_CSS = r"""
header .dsy-btn{flex:none}header .dsy-btn[disabled]{opacity:.75;cursor:progress}
header .dsy-btn .dsy-spin{display:none;width:13px;height:13px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:dsyspin .8s linear infinite}
header .dsy-btn.busy .dsy-spin{display:inline-block}header .dsy-btn.busy svg{display:none}
@keyframes dsyspin{to{transform:rotate(360deg)}}
@media (max-width:1100px){header .dsy-btn .dsy-lbl{display:none}header .dsy-btn{padding:0 9px}}
.dsy-pop{position:fixed;top:58px;right:16px;z-index:60;width:min(560px,calc(100vw - 32px));max-height:min(70vh,560px);display:none;flex-direction:column;
 background:var(--card);color:var(--fg);border:1px solid var(--line2);box-shadow:0 12px 32px rgba(0,0,0,.22)}
.dsy-pop.on{display:flex}
.dsy-head{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line);font-weight:600;font-size:13.5px}
.dsy-head .dsy-st{flex:1;min-width:0}.dsy-head .dsy-st.ok{color:var(--pass)}.dsy-head .dsy-st.err{color:var(--fail)}
.dsy-x{width:28px;height:28px;border:0;background:none;color:var(--fg2);cursor:pointer;font-size:18px;line-height:1}
.dsy-x:hover{background:var(--accent-soft);color:var(--fg)}
.dsy-login{display:none;margin:10px 12px 0;padding:10px 12px;background:var(--accent-soft);font-size:13px;line-height:1.5}
.dsy-login.on{display:block}.dsy-login b{font-family:ui-monospace,Consolas,monospace;font-size:16px;letter-spacing:.08em}
.dsy-log{flex:1;min-height:80px;overflow:auto;margin:10px 12px;padding:8px 10px;background:var(--bg);border:1px solid var(--line);
 font:12px/1.55 ui-monospace,Consolas,monospace;white-space:pre-wrap;word-break:break-word}
.dsy-log a{color:var(--accent)}
.dsy-foot{display:flex;gap:8px;justify-content:flex-end;padding:0 12px 12px}
.dsy-foot .btn[hidden]{display:none}.dsy-foot .btn{cursor:pointer}
.dsy-foot .btn.primary{background:var(--bar);border-color:var(--bar);color:#fff;font-weight:600}.dsy-foot .btn.primary:hover{filter:brightness(1.1)}
.dsy-login a{color:var(--accent);font-weight:600}
.dsy-log:empty{display:none}
.dsy-note{margin:0 12px 12px;color:var(--muted);font-size:12.5px;line-height:1.5}
.dsy-list{display:none;margin:10px 12px 12px;font-size:13px}.dsy-list.on{display:block}
.dsy-list b{display:block;margin-bottom:4px;color:var(--fg2);font-weight:600}
.dsy-list ul{margin:0;padding:0 0 0 18px;max-height:150px;overflow:auto}.dsy-list li{margin:2px 0;word-break:break-word}
header .dsy-pushh[hidden]{display:none}
"""

ACTIONS_JS = r"""
(()=>{
const th=document.querySelector('header .theme'); if(!th || document.querySelector('.dsy-btn')) return;
const SYNC='__SYNC__', PULL=DSY_PULL, MAIN=PULL?'Lấy bản mới':'Sync';
const btn=document.createElement('button'); btn.className='btn dsy-btn'; btn.type='button';
btn.title=PULL?'Lấy các version runner đã sync từ GitLab về máy này':'Lấy version mới từ SharePoint / OneDrive vào mirror (không push)';
btn.innerHTML=`<i class="dsy-spin"></i>${SYNC}<span class="dsy-lbl">${MAIN}</span>`;
const UP='<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 13.5V5M4.8 7.8 8 4.6l3.2 3.2M3 2.5h10"/></svg>';
const hp=document.createElement('button'); hp.className='btn dsy-btn dsy-pushh'; hp.type='button'; hp.hidden=true;
hp.title='Mirror còn commit chưa push lên GitLab: bấm để xem và push';
(document.querySelector('header .dsrange')||th).before(btn); btn.after(hp);
const pop=document.createElement('div'); pop.className='dsy-pop'; pop.setAttribute('role','dialog'); pop.setAttribute('aria-label',MAIN);
pop.innerHTML=`<div class="dsy-head"><span class="dsy-st"></span><button class="dsy-x" title="Đóng" aria-label="Đóng">×</button></div>
<div class="dsy-login"></div><div class="dsy-log"></div><div class="dsy-list"></div>${PULL?'<p class="dsy-note">Runner GitLab tự sync theo lịch. Nút này chỉ lấy về những gì runner đã sync.</p>':''}
<div class="dsy-foot"><button class="btn dsy-push" hidden></button><button class="btn primary dsy-reload" hidden>Xem thay đổi mới</button></div>`;
document.body.appendChild(pop);
const $=s=>pop.querySelector(s), st=$('.dsy-st'), log=$('.dsy-log'), login=$('.dsy-login'), push=$('.dsy-push'), reload=$('.dsy-reload'), list=$('.dsy-list');
const esc=t=>t.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const link=t=>esc(t).replace(/https?:\/\/[^\s<]+/g,u=>`<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
let timer=null, seen=0;
const api=(path, post)=>fetch(path,{method:post?'POST':'GET',headers:post?{'X-Docsync':DSY_TOKEN}:{}}).then(r=>r.json());
function show(s){
  const busy=s.running; btn.classList.toggle('busy',busy); btn.disabled=busy;
  const what=s.kind==='push'?'Push':s.kind==='pull'?'Lấy bản mới':'Sync';
  st.className='dsy-st'+(busy?'':s.code===0?' ok':s.code==null?'':' err');
  const n=(s.lines.join('\n').match(/(\d+) new version\(s\) (?:mirrored|pulled)/)||[])[1];
  st.textContent=busy?`Đang ${what.toLowerCase()}…`: s.code==null?(s.ahead?'Chưa push lên GitLab':MAIN): s.code!==0?`${what} lỗi (mã ${s.code}) — xem log bên dưới`
    : s.kind==='push'?'Đã push lên GitLab': n?`Xong: ${n} version mới`:'Xong: không có version mới';
  log.innerHTML=s.lines.map(link).join('\n'); if(s.lines.length!==seen){ log.scrollTop=log.scrollHeight; seen=s.lines.length; }
  const m=busy && s.lines.join('\n').match(/(https:\/\/\S*devicelogin\S*)[\s\S]*?code\s+([A-Z0-9-]{6,})/i);
  login.classList.toggle('on',!!m);
  if(m) login.innerHTML=`Cần đăng nhập Microsoft: mở <a href="${esc(m[1])}" target="_blank" rel="noopener">${esc(m[1])}</a> và nhập mã <b>${esc(m[2])}</b>`;
  reload.hidden=busy || s.kind==='push' || s.code!==0 || !n;
  push.hidden=busy || !s.ahead; push.textContent=`Push lên GitLab (${s.ahead||0} commit chưa push)`;
  hp.hidden=busy || !s.ahead; hp.innerHTML=`${UP}<span class="dsy-lbl">Push (${s.ahead||0})</span>`;
  list.classList.toggle('on', !busy && !!s.ahead);
  list.innerHTML=s.ahead?`<b>Sẽ push ${s.ahead} commit:</b><ul>${(s.pending||[]).map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:'';
  if(!busy && timer){ clearInterval(timer); timer=null; }
}
const poll=()=>api('/api/job').then(show).catch(()=>{});
function run(kind){ pop.classList.add('on'); seen=0;
  api('/api/'+kind, true).then(r=>{ if(r.error){ st.className='dsy-st err'; st.textContent=r.error; } poll();
    if(!timer) timer=setInterval(poll,1000); }); }
btn.addEventListener('click',()=>{ if(!btn.disabled) run(PULL?'pull':'sync'); });
push.addEventListener('click',()=>{ if(confirm('Push các commit mới của mirror lên GitLab?')) run('push'); });
reload.addEventListener('click',()=>{ location.href='/'; });
hp.addEventListener('click',()=>{ pop.classList.add('on'); poll(); });
$('.dsy-x').addEventListener('click',()=>pop.classList.remove('on'));
document.addEventListener('keydown',e=>{ if(e.key==='Escape') pop.classList.remove('on'); });
api('/api/job').then(s=>{ show(s); if(s.running){ pop.classList.add('on'); timer=setInterval(poll,1000); } }).catch(()=>{});
})();
"""

SYNC_ICON = ('<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" '
             'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 6.2A5.3 5.3 0 0 0 3.5 4.6'
             'M2.8 9.8a5.3 5.3 0 0 0 9.7 1.6"/><path d="M13.5 2.5v3.7H9.8M2.5 13.5V9.8h3.7"/></svg>')


def actions_html(token: str, read_only: bool = False) -> bytes:
    """The Sync button, its log and the Push button, added to every page the server sends (see Job).
    read_only: the button pulls what the sync machine pushed instead (DESIGN.md §4)."""
    return (f"<style>{ACTIONS_CSS}</style><script>const DSY_TOKEN={json.dumps(token)};const DSY_PULL={json.dumps(read_only)};"
            + ACTIONS_JS.replace("__SYNC__", SYNC_ICON) + "</script>").encode()


def make_server(repo: Path, port: int = 0, where: dict[str, str] | None = None,
                actions: Path | None = None) -> ThreadingHTTPServer:
    """actions: the folder of docsync.json; the pages then get the Sync / Push buttons (Job)."""
    import secrets
    job = Job(actions, repo) if actions else None
    token = secrets.token_urlsafe(18)        # a page of another site cannot send it: no cross-site Sync / Push
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):          # quiet
            pass

        def send(self, code: int, body: bytes, ctype: str = "text/plain; charset=utf-8", name: str = "") -> None:
            if job and ctype.startswith("text/html") and b"</body>" in body:
                body = body.replace(b"</body>", actions_html(token, job.read_only) + b"</body>", 1)
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            if name:
                self.send_header("Content-Disposition", f"attachment; filename*=UTF-8''{quote(name)}")
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            self.server.last = time.time()
            kind = urlsplit(self.path).path.removeprefix("/api/")
            if not job or kind not in job.kinds:
                return self.send(404, b"not found")
            if self.headers.get("X-Docsync") != token:
                return self.send(403, b'{"error": "forbidden"}', "application/json")
            ok = job.start(kind)
            body = {} if ok else {"error": "Đang có một lần chạy khác, chờ xong đã."}
            return self.send(200 if ok else 409, json.dumps(body).encode(), "application/json")

        def do_GET(self):
            self.server.last = time.time()
            url = urlsplit(self.path)
            if url.path == "/api/job":
                if not job:
                    return self.send(404, b"not found")
                return self.send(200, json.dumps(job.state(), ensure_ascii=False).encode("utf-8"), "application/json")
            if url.path == "/":
                q = {k: v[0] for k, v in parse_qs(url.query).items()}
                try:
                    kind, out = build(repo, q, where)
                    if kind == "redirect":
                        self.send_response(302)
                        self.send_header("Location", out)
                        self.send_header("Content-Length", "0")
                        self.send_header("Cache-Control", "no-store")
                        return self.end_headers()
                    return self.send(200, out.encode("utf-8"), TYPES[".html"])
                except Exception as e:      # a bad query must not kill the server
                    return self.send(400, f"{type(e).__name__}: {e}".encode())
            m = re.fullmatch(r"/v/([0-9a-f]{7,40})/(.+)", url.path)
            path = unquote(m.group(2)) if m else ""
            if not m or ".." in path.split("/"):
                return self.send(404, b"not found")
            q = {k: v[0] for k, v in parse_qs(url.query).items()}
            base = q.get("base", "") if re.fullmatch(r"[0-9a-f]{7,40}", q.get("base", "")) else ""
            if path.endswith("/CHANGES.html"):
                data = report_for(repo, m.group(1), path[: -len("/CHANGES.html")], base or None)
            else:
                data = read_blob(repo, m.group(1), path)
            if data is None:
                return self.send(404, f"not in this version: {path}".encode())
            if path.endswith("/CHANGES.html"):
                doc = path[: -len("/CHANGES.html")]
                try:
                    versions, runs, _ = select(repo, q)
                    docs = group(versions)
                except Exception:           # a bad query: the report alone, as before
                    docs, runs = [], []
                hist = panel_history(history(repo, doc), m.group(1), base, q)
                data = with_panel(data, docs, runs, q, doc, where, hist)
            ext = Path(path).suffix.lower()
            leaf = path.rsplit("/", 2)
            doc_of = kinds.is_source(path)                 # download under the document's own name
            name = (leaf[-2] if kinds.text_kind(doc_of) else f"{leaf[-2]}.xlsx") if doc_of and len(leaf) > 1 else ""
            self.send(200, data, TYPES.get(ext, "application/octet-stream"), name)

    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.last = time.time()
    return srv


def serve(repo: Path, query: dict[str, str], open_browser=None, port: int = 0,
          where: dict[str, str] | None = None, path: str = "/", actions: Path | None = None) -> None:
    """where: labelled paths shown on top of the page (the source folder, the mirror). path: the page to open.
    actions: the folder of docsync.json, for the Sync / Push buttons."""
    _code_stamp()                                   # page code and its stamp loaded together, now
    srv = make_server(repo, port, where, actions)
    q = "&".join(f"{k}={quote(v)}" for k, v in query.items())
    url = f"http://127.0.0.1:{srv.server_address[1]}{path}" + (f"?{q}" if q else "")

    def idle():
        while time.time() - srv.last < IDLE_STOP:
            time.sleep(10)
        srv.shutdown()
    threading.Thread(target=idle, daemon=True).start()
    print(f"Change overview: {url}\n(this machine only; stops after {IDLE_STOP // 60} min without use, or Ctrl+C)",
          flush=True)
    if open_browser:
        open_browser(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
