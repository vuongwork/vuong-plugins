"""The change report of a Word / PDF / draw.io version: its text by part, changes marked, listed on the right.

Same frame as the Excel report (header, panel on the right, theme), so the overview server adds the same panel
(documents of the run, ‹ ›, Ctrl+K). Text comes from kinds.sections() of each version; changes from difflib,
part by part, as in CHANGES.md: a changed line shows the old line struck through above the new one.
"""
from __future__ import annotations

import base64
import html
import json

from . import kinds
from .docread.docx_format import COLORS, Line
from .report import CSS, HEAD_SMOOTH, ICONS, ICON, THEME_BTN, version_label

esc = html.escape

TEXT_CSS = r"""
.doc-text{flex:1;overflow:auto;padding:24px 32px 64px}
.page{max-width:920px;margin:0 auto 18px;background:var(--card);border:1px solid var(--line);border-radius:0;padding:18px 28px 22px}
.page>summary{list-style:none;cursor:pointer}.page>summary::-webkit-details-marker{display:none}
.page:not([open])>summary h2{margin:0}.page .tag.d0{background:var(--bg);color:var(--muted)}
.page h2{margin:0 0 10px;font-size:14px;color:var(--fg2);font-weight:600;display:flex;gap:8px;align-items:center}
.page h2 .tag{font-size:11px;font-weight:600;border-radius:0;padding:0 7px;background:var(--accent-soft);color:var(--accent)}
.page h2 .tag.d{background:var(--fail-soft);color:var(--fail)}
.ln{padding:2px 8px;margin:0 -8px;border-radius:0;white-space:pre-wrap;word-break:break-word;font-size:13.5px;line-height:1.6}
.ln.add{background:var(--pass-soft);box-shadow:inset 3px 0 0 var(--pass)}
.ln.del{background:var(--fail-soft);color:var(--fail);text-decoration:line-through;box-shadow:inset 3px 0 0 var(--fail)}
.ln.sel{outline:2px solid var(--pass);outline-offset:1px}
.ln.tbl{font-family:ui-monospace,Consolas,monospace;font-size:12.5px}
.tchg{display:block;width:100%;text-align:left;padding:10px 14px;border-bottom:1px solid var(--line)}
.tchg:hover,.tchg.on{background:var(--accent-soft)}
.tchg>b{display:block;font-size:12px;color:var(--fg2);font-weight:600;margin-bottom:2px}
.tchg .o{color:var(--fail);text-decoration:line-through}.tchg .n{color:var(--pass)}
.tchg>span{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12.5px}
.empty{padding:24px 16px;color:var(--muted);text-align:center}
.ln.fmt{background:var(--warn-soft);box-shadow:inset 3px 0 0 var(--warn)}
mark{color:#1a1a1a}
.ln .fnote{display:block;font-size:12px;color:var(--fg2);margin-top:2px}.ln .pm{color:var(--muted);font-size:12px}
.ln mark{color:#111;padding:0 1px}.tchg .f{color:var(--warn);font-weight:600;white-space:normal}
.ln img{display:block;max-width:100%;max-height:480px;margin:4px 0;border:1px solid var(--line);background:#fff}
.ln.del img{opacity:.55}.tchg span img{display:inline-block;height:44px;max-width:100%;vertical-align:middle;margin:2px 0;border:2px solid currentColor;background:#fff}.ln .pic{color:var(--muted);font-style:italic}
"""

TEXT_JS = r"""
const $=(s,r=document)=>r.querySelector(s), $$=(s,r=document)=>[...r.querySelectorAll(s)];
function pick(i){ $$('.ln.sel').forEach(e=>e.classList.remove('sel')); $$('.tchg.on').forEach(e=>e.classList.remove('on'));
  const els=$$(`.ln[data-c="${i}"]`); els.forEach(e=>e.classList.add('sel')); const c=$(`.tchg[data-c="${i}"]`);
  if(c){ c.classList.add('on'); c.scrollIntoView({block:'nearest'}); } if(els[0]) els[0].scrollIntoView({block:'center',behavior:'smooth'}); cur=i; }
let cur=-1; const N=$$('.tchg').length;
document.addEventListener('click', e=>{ const c=e.target.closest('.tchg'); if(c) pick(+c.dataset.c); });
document.addEventListener('keydown', e=>{ if(e.target.closest('input,textarea')||!N) return;
  if(e.key==='n'||e.key==='j') pick((cur+1)%N); if(e.key==='p'||e.key==='k') pick((cur-1+N)%N); });
const dark=()=>(document.documentElement.dataset.theme||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'))==='dark';
function setTheme(t){ if(t) document.documentElement.dataset.theme=t; else document.documentElement.removeAttribute('data-theme');
  $('.theme').classList.toggle('is-dark', dark()); }
let saved=null; try{saved=localStorage.getItem('docsync-theme')}catch(e){} setTheme(saved==='light'||saved==='dark'?saved:null);
$('.theme').addEventListener('click',()=>{ const t=dark()?'light':'dark'; setTheme(t); try{localStorage.setItem('docsync-theme',t)}catch(e){} });
"""


MIME = {".png": "png", ".jpg": "jpeg", ".jpeg": "jpeg", ".gif": "gif", ".bmp": "bmp", ".webp": "webp",
        ".svg": "svg+xml", ".tif": "tiff", ".tiff": "tiff"}


def _text(text: str, pictures) -> str:
    """A line as HTML: its pictures (![ảnh](assets/x)) shown from the version's files, the rest escaped."""
    out, at = [], 0
    for m in kinds.IMG_LINE.finditer(text):
        out.append(esc(text[at:m.start()]))
        name = m.group(1)
        mime = MIME.get(name[name.rfind("."):].lower())
        data = pictures(name) if pictures and mime else None
        out.append(f'<img alt="ảnh" src="data:image/{mime};base64,{base64.b64encode(data).decode()}">' if data else
                   f'<span class="pic">[ảnh {esc(name[7:])}{"" if mime else " — định dạng trình duyệt không hiển thị"}]</span>')
        at = m.end()
    return "".join(out) + esc(text[at:])


CSS_COLOR = {v: "#" + k for k, v in reversed(list(COLORS.items()))}
CSS_HL = {"vàng": "#FFF26B", "xanh lá": "#9BF09B", "xanh ngọc": "#8FF3F3", "hồng": "#FFA3F2", "xanh dương": "#9DB8FF",
          "đỏ": "#FF9C9C", "tím": "#D7A6F2", "xám": "#D6D6D6"}


def _rich(text: str, pictures, sizes: bool = True) -> str:
    """A line as HTML with its formatting shown (bold, highlight, colour...) when it was read from a source (Line);
    a line read back from content.md is shown as its text."""
    if not isinstance(text, Line) or not text.chars:
        return _text(text, pictures)
    out = [f'<span class="pm">{esc(text.para)}</span>'] if text.para.strip() else []
    k = 0
    while k < len(text.plain):
        props, e = text.chars[k], k
        while e < len(text.plain) and text.chars[e] == props:
            e += 1
        h = _text(text.plain[k:e], pictures)
        if props.get("b"):
            h = f"<b>{h}</b>"
        if props.get("i"):
            h = f"<i>{h}</i>"
        if props.get("u"):
            h = f"<u>{h}</u>"
        if props.get("s"):
            h = f"<s>{h}</s>"
        style = []
        if props.get("color"):
            style.append(f"color:{CSS_COLOR.get(props['color'], props['color'])}")
        if props.get("sz") and sizes:
            style.append(f"font-size:{min(max(float(props['sz']) * 1.1, 9), 30):.0f}px")
        if style:
            h = f'<span style="{";".join(style)}">{h}</span>'
        if props.get("hl"):
            h = f'<mark style="background:{CSS_HL.get(props["hl"], "#FFF26B")}">{h}</mark>'
        out.append(h)
        k = e
    return "".join(out)


def _lines(old: list[str], new: list[str], first: int, pics=(None, None)) -> tuple[list[str], list[dict]]:
    """HTML lines of one part and its changes (numbered from `first`). pics: (old, new) picture readers.
    A line that keeps its text and changes only its formatting is one change of its own ("fmt")."""
    out, changes, at = [], [], 0
    for op, i1, i2, j1, j2 in kinds.hunks(old, new):
        out += [_ln(x, "", pictures=pics[1]) for x in new[at:j1]]
        at = j2
        if op == "format":
            for k in range(i2 - i1):
                c = first + len(changes)
                note = kinds.describe(old[i1 + k], new[j1 + k])
                out.append(_ln(new[j1 + k], "fmt", c, pics[1],
                               f'<span class="fnote">Định dạng: {esc(note)} · trước: {_rich(old[i1 + k], pics[0], sizes=False)}</span>'))
                changes.append({"old": [], "new": [new[j1 + k]], "fmt": note})
            continue
        c = first + len(changes)
        out += [_ln(x, "del", c, pics[0]) for x in old[i1:i2]] + [_ln(x, "add", c, pics[1]) for x in new[j1:j2]]
        changes.append({"old": old[i1:i2], "new": new[j1:j2]})
    out += [_ln(x, "", pictures=pics[1]) for x in new[at:]]
    return out, changes


def _ln(text: str, cls: str, c: int | None = None, pictures=None, extra: str = "") -> str:
    kind = " tbl" if plain_of(text).startswith("| ") else ""
    data = f' data-c="{c}"' if c is not None else ""
    return f'<div class="ln {cls}{kind}"{data}>{_rich(text, pictures)}{extra}</div>'


def plain_of(text: str) -> str:
    return getattr(text, "plain", text)


def build(old: list | None, new: list, doc: str, meta: dict, pictures_old=None, pictures_new=None) -> str:
    """old / new: kinds.sections() of the two versions (old None: the first version).
    pictures_old / pictures_new(path) -> bytes | None: a file of that version's folder (Word pictures)."""
    pics = (pictures_old, pictures_new)
    kind = kinds.text_kind(doc) or ""
    a = dict(old or [])
    pages, items = [], []
    for name, lines in new + [(n, x) for n, x in (old or []) if n not in dict(new)]:
        if old is None:
            body, ch = [_ln(x, "", pictures=pictures_new) for x in lines], []
            tag = ""
        elif name not in a:
            body, ch = _lines([], lines, len(items), pics)
            tag = '<span class="tag">phần mới</span>'
        elif name not in dict(new):
            body, ch = _lines(lines, [], len(items), pics)
            tag = '<span class="tag d">phần bị xóa</span>'
        else:
            body, ch = _lines(a[name], lines, len(items), pics)
            tag = f'<span class="tag">{len(ch)} thay đổi</span>' if ch else ""
        for c in ch:
            c["part"] = name
        items += ch
        shut = old is not None and not ch and not tag        # unchanged part: folded, one click away
        pages.append(f'<details class="page"{"" if shut else " open"}><summary><h2>{esc(name)}{tag or (
            '<span class="tag d0">không đổi</span>' if shut else "")}</h2></summary>{"".join(body)}</details>')
    lst = "".join(
        f'<button class="tchg" data-c="{i}"><b>{esc(c["part"])}</b>'
        + (f'<span class="f">Định dạng: {esc(c["fmt"])}</span>' if c.get("fmt") else "")
        + "".join(f'<span class="o">{_rich(x, pictures_old, sizes=False)}</span>' for x in c["old"][:2])
        + "".join(f'<span class="n">{_rich(x, pictures_new, sizes=False)}</span>' for x in c["new"][:2]) + "</button>"
        for i, c in enumerate(items))
    if old is None:
        lst = '<div class="empty">Version đầu tiên — chưa có bản trước để so sánh.</div>'
    elif not items:
        lst = '<div class="empty">Không có thay đổi nội dung.</div>'
    folder, _, leaf = doc.rpartition("/")
    author = meta.get("author", "")
    initials = "".join(w[0] for w in author.split()[:1] + author.split()[-1:]).upper() or "?"
    ver = f'<span class="ver vno">{esc(version_label(meta))}</span>' if meta.get("version") else ""
    orig = (f'<a class="btn primary" href="{esc(meta["file"])}" download>{ICONS["download"]}File gốc{ver and " v" + esc(meta["version"])}</a>'
            if meta.get("file") else "")
    items_js = json.dumps([[{"kind": "value"}] * len(items)])
    return f"""<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(leaf)} · docsync</title><style>{CSS}{TEXT_CSS}</style>{HEAD_SMOOTH}</head><body>
<header><span class="brand">{ICON}<span>docsync</span></span>
<div class="crumb">{f'<span class="dir">{esc(folder)} /</span>' if folder else ''}<span class="doc">{esc(leaf)}</span>{ver}
<span class="ver kind">{esc(kinds.TEXT.get(kind, ""))}</span></div>
<div class="who"><span class="av">{esc(initials)}</span><span><b>{esc(author)}</b> <span class="when">· {esc(meta.get("when", ""))}</span></span></div>
{orig}{THEME_BTN}</header>
<div class="layout"><div class="main"><div class="doc-text">{"".join(pages)}</div></div>
<aside><div class="list">{lst}</div>
<div class="hint"><span><kbd>n</kbd> <kbd>p</kbd> sau / trước</span><span>Chữ gạch đỏ: bản cũ · nền xanh: bản mới · viền vàng: chỉ đổi định dạng</span></div></aside></div>
<script>const ITEMS={items_js};{TEXT_JS}</script></body></html>"""
