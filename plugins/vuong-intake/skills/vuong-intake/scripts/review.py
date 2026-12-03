#!/usr/bin/env python3
"""Review page for the needs_reading images of an intake package: a local web page where a person sees each image with
the text around it and picks what to do with it. Writes OUT/image_decisions.json (the file gate.py reads).
Standard library only. Nothing leaves this machine: the server listens on 127.0.0.1 only.

Usage: python3 review.py [--out OUT] [--config intake.config.json] [--port 8770] [--host 127.0.0.1]
Then open the printed URL. Every change is saved at once; stop the server with Ctrl+C.

Page: one card per needs_reading image (images.json), with
  - the picture (click: full size);
  - where it sits: source file name, slide / sheet / page / paragraph, shape name, size in pixels, dominant colours,
    how many times it is placed;
  - the text around it from the raw file (same slide / sheet / page; for a Word file the paragraphs next to it);
  - the decision: action (read_by_human / read_by_model / ocr / skip), "private" (pii: never sent to a model) and a note.
Filter (all / not decided / decided), select several cards and set one action for all of them.

image_decisions.json keeps only entries that have an action: {"<hash>": {"action": ..., "note": ..., "pii": true}}.
Fields starting with "_" in an existing file (a hand-made skeleton) are dropped on the first save.
"""
import argparse, json, mimetypes, os, subprocess, sys, tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import add_common_args, read_json, resolve

ACTIONS = ('read_by_human', 'read_by_model', 'ocr', 'skip')
HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN = os.path.normpath(os.path.join(HERE, '..', '..', '..'))
CONTEXT_UNITS = 6          # text units shown next to an image
CONTEXT_CHARS = 220        # each one cut to this length


def load_package(out):
    tri = read_json(os.path.join(out, 'images.json'))
    raws = {}
    for f in sorted(os.listdir(os.path.join(out, 'raw'))):
        if f.endswith('.json'):
            r = read_json(os.path.join(out, 'raw', f))
            raws[r['code']] = r
    return tri, raws


def context(raw, im_pos, part):
    """Text units next to an image: same part; for a paragraph position the paragraphs within 3 of it."""
    units = [u for u in raw['units'] if u.get('part') == part and str(u.get('text', '')).strip()]
    para = (im_pos or {}).get('para')
    if para is not None:
        units = sorted((u for u in units if 'para' in u.get('pos', {})), key=lambda u: abs(u['pos']['para'] - para))
        units = sorted(units[:CONTEXT_UNITS], key=lambda u: u['pos']['para'])
    out = []
    for u in units[:CONTEXT_UNITS]:
        t = ' '.join(str(u['text']).split())
        out.append(t if len(t) <= CONTEXT_CHARS else t[:CONTEXT_CHARS] + '…')
    return out


def cards(out):
    tri, raws = load_package(out)
    by_raw = {}
    for code, r in raws.items():
        for im in r['images']:
            by_raw[im['file']] = (code, im)
    res = []
    for im in tri['images']:
        if im['status'] != 'needs_reading':
            continue
        code, rim = by_raw.get(im['file'], (None, None))
        raw = raws.get(code) if code else None
        places = []
        for p in im['places']:
            r = raws.get(p['source_code'])
            places.append({'source': os.path.basename(r['source']) if r else p['source_code'],
                           'kind': r['kind'] if r else '', 'part': p['part'],
                           'shape': (p.get('pos') or {}).get('shape') or ''})
        res.append({'hash': im['hash'], 'file': im.get('png') or im['file'], 'ext': im['ext'], 'pixels': im['pixels'],
                    'colors': im['colors'], 'reason': im['reason'], 'places': places,
                    'context': context(raw, (rim or {}).get('pos'), rim['part']) if raw and rim else []})
    return res


def load_decisions(path):
    if not os.path.exists(path):
        return {}
    try:
        d = read_json(path)
    except (ValueError, OSError):
        return {}
    clean = {}
    for h, v in d.items():
        if isinstance(v, dict) and v.get('action') in ACTIONS:
            clean[h] = {'action': v['action'], 'note': str(v.get('note', ''))}
            if v.get('pii') is True:
                clean[h]['pii'] = True
    return clean


def save_decisions(path, data, known):
    clean = {}
    for h, v in data.items():
        if h not in known or not isinstance(v, dict) or v.get('action') not in ACTIONS:
            continue
        if v.get('pii') is True and v['action'] == 'read_by_model':   # a private picture never goes to a model
            continue
        clean[h] = {'action': v['action'], 'note': str(v.get('note', ''))[:2000]}
        if v.get('pii') is True:
            clean[h]['pii'] = True
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path), suffix='.tmp')
    with os.fdopen(fd, 'w', encoding='utf-8') as f:
        json.dump(clean, f, ensure_ascii=False, indent=1)
        f.write('\n')
    os.replace(tmp, path)
    return clean


def run_gate(out):
    """The "Duyệt xong" button: gate.py on the source files the package was read from (raw/*.json "source")."""
    _, raws = load_package(out)
    sources = [r['source'] for r in raws.values()]
    missing = [s for s in sources if not os.path.exists(s)]
    if missing:
        return {'result': 'FAIL', 'lines': [f'source file moved or deleted: {os.path.basename(s)}' for s in missing]}
    run = lambda script, *args: subprocess.run([sys.executable, os.path.join(HERE, script), '--out', out, *args],
                                               capture_output=True, text=True, encoding='utf-8', errors='replace')
    lines = []
    if any(d['action'] == 'ocr' for d in load_decisions(os.path.join(out, 'image_decisions.json')).values()):
        o = run('ocr.py')                           # pictures decided "ocr" become text units before the gate
        lines += [ln for ln in (o.stdout + o.stderr).splitlines() if ln.strip()]
        if o.returncode:
            return {'result': 'FAIL', 'lines': lines}
    p = run('gate.py', *sources)
    lines += [ln for ln in (p.stdout + p.stderr).splitlines() if ln.strip()]
    for s in sources:                               # customer file names stay off the page's result lines
        lines = [ln.replace(s, os.path.basename(s)) for ln in lines]
    return {'result': 'PASS' if p.returncode == 0 else 'FAIL', 'lines': lines}


def brand():
    def svg(p, size, cls=None):
        s = open(p, encoding='utf-8').read().strip().replace(' xmlns="http://www.w3.org/2000/svg"', '')
        s = s.replace(' role="img" aria-label="vuong-intake"', ' aria-hidden="true"')
        import re
        s = re.sub(r' width="\d+" height="\d+"', f' width="{size}" height="{size}"', s, count=1)
        if cls:
            s = s.replace('fill="#111111"', 'class="d"').replace('fill="#ffffff"', 'class="v"')
        return s
    icon = svg(os.path.join(PLUGIN, '.claude-plugin', 'icon.svg'), 32)
    logo = svg(os.path.join(PLUGIN, 'assets', 'vuong-logo.svg'), 32, cls=True)
    raw_icon = open(os.path.join(PLUGIN, '.claude-plugin', 'icon.svg'), 'rb').read()
    import base64
    return icon, logo, 'data:image/svg+xml;base64,' + base64.b64encode(raw_icon).decode()


PAGE = r"""<!doctype html><html lang="vi"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Duyệt ảnh intake</title><link rel="icon" type="image/svg+xml" href="__FAV__">
<style>
:root{--bg:#f5f5f5;--fg:#111111;--fg2:#3a3a3a;--muted:#6b6b6b;--line:#e3e3e3;--line2:#cfcfcf;--card:#fff;--code:#efefef;--warn:#a15c07;--warn-soft:#fff7e8;--pass:#15803d;--pass-soft:#ecfdf3;--on:#fff}
@media (prefers-color-scheme: dark){:root{--bg:#0f0f0f;--fg:#ededed;--fg2:#c8c8c8;--muted:#9a9a9a;--line:#262626;--line2:#383838;--card:#181818;--code:#222;--warn:#f0b24a;--warn-soft:#2a2112;--pass:#4ade80;--pass-soft:#11261a;--on:#111111}}
*{box-sizing:border-box;border-radius:0}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}
.topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:20px;flex-wrap:wrap;padding:10px 24px;background:var(--card);border-bottom:1px solid var(--line2)}
.brandrow{display:flex;align-items:center;gap:12px;flex:1;min-width:0}
.brand{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:700;padding-right:12px;border-right:1px solid var(--line2);white-space:nowrap}
.brand svg{display:block;width:32px;height:32px;flex:none}
h1{font-size:17px;margin:0;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.progress{font-weight:700;font-size:13px;white-space:nowrap}.progress.done{color:var(--pass)}
.saved{font-size:12px;color:var(--muted)}
.progress+button{margin-left:-8px}
main{max-width:1320px;margin:0 auto;padding:20px 24px 8px}
.guide{background:var(--card);border:1px solid var(--line);padding:14px 18px;margin-bottom:16px}
.guide h2{font-size:14px;margin:0 0 8px}.guide p{margin:0 0 8px;color:var(--fg2)}
.guide table{border-collapse:collapse;width:100%;font-size:13px}
.guide td{padding:5px 8px;border-top:1px solid var(--line);vertical-align:top}.guide td:first-child{white-space:nowrap;font-weight:700;width:150px}
.tools{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:0 0 14px}
.tools .sep{width:1px;height:24px;background:var(--line2);margin:0 6px}
button,.seg label{font:inherit;font-size:13px;font-weight:600;padding:6px 12px;border:1px solid var(--line2);background:var(--card);color:var(--fg);cursor:pointer}
button:hover{border-color:var(--fg)}
button.on,button.primary{background:var(--fg);color:var(--on);border-color:var(--fg)}
button:disabled{opacity:.35;cursor:not-allowed}
.gatebox{display:none;max-width:1320px;margin:14px auto 0;padding:12px 18px;border:1px solid var(--line);border-left:6px solid currentColor;background:var(--card);font-size:13px}
.gatebox.pass{display:block;color:var(--pass)}.gatebox.fail{display:block;color:var(--warn)}
.gatebox b{font-size:15px}.gatebox pre{color:var(--fg);font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;white-space:pre-wrap;margin:6px 0 0}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:14px}
.card{background:var(--card);border:1px solid var(--line);display:flex;flex-direction:column}
.card.decided{border-left:4px solid var(--fg)}
.card.sel{outline:2px solid var(--fg);outline-offset:-2px}
.pic{background-color:#9a9a9a;background-image:conic-gradient(#b8b8b8 25%,#9a9a9a 0 50%,#b8b8b8 0 75%,#9a9a9a 0);background-size:16px 16px;display:flex;align-items:center;justify-content:center;height:220px;border-bottom:1px solid var(--line);cursor:zoom-in;position:relative}
.pic img{max-width:100%;max-height:200px;object-fit:contain}
.pic .chk{position:absolute;top:8px;left:8px;width:18px;height:18px;cursor:pointer}
.body{padding:12px 14px;display:flex;flex-direction:column;gap:8px;flex:1}
.meta{font-size:12px;color:var(--muted)}.meta b{color:var(--fg2)}
.ctx{font-size:12px;background:var(--code);padding:6px 8px;max-height:110px;overflow:auto}
.ctx div+div{border-top:1px solid var(--line);margin-top:3px;padding-top:3px}
.ctx .none{color:var(--muted)}
.seg{display:flex;flex-wrap:wrap}.seg label{margin:0 -1px -1px 0;padding:5px 10px;font-weight:600}
.seg input{display:none}.seg input:checked+span{color:var(--on)}.seg label:has(input:checked){background:var(--fg);color:var(--on);border-color:var(--fg)}
.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px}
.row input[type=text]{flex:1;min-width:160px;font:inherit;font-size:13px;padding:5px 8px;border:1px solid var(--line2);background:var(--card);color:var(--fg)}
.warnmsg{font-size:12px;color:var(--warn);background:var(--warn-soft);padding:4px 8px;display:none}
.lb{position:fixed;inset:0;background:rgba(0,0,0,.85);display:none;align-items:center;justify-content:center;z-index:50;cursor:zoom-out}
.lb img{max-width:95vw;max-height:95vh;background-color:#9a9a9a;background-image:conic-gradient(#b8b8b8 25%,#9a9a9a 0 50%,#b8b8b8 0 75%,#9a9a9a 0);background-size:16px 16px}
.pichint{font-size:12px;color:var(--muted);margin:-6px 0 12px}
.brand-foot{display:flex;align-items:center;justify-content:center;gap:10px;margin:28px 0 20px;font-size:13px;color:var(--muted)}
.brand-foot .d{fill:var(--fg)}.brand-foot .v{fill:var(--bg)}
.empty{padding:30px;text-align:center;color:var(--muted)}
</style></head><body>
<div class="topbar"><div class="brandrow"><span class="brand">__ICON__<span>vuong-intake</span></span><h1>Duyệt ảnh cần đọc</h1></div>
<span class="saved" id="saved"></span><span class="progress" id="progress"></span><button id="approve" class="primary" disabled>Duyệt xong</button></div>
<div class="gatebox" id="gatebox"></div>
<main>
<section class="guide"><h2>Việc cần làm</h2>
<p>Script không đọc được nội dung ảnh. Với mỗi ảnh dưới đây, chọn một cách xử lý. Mọi thay đổi được lưu ngay vào <code>image_decisions.json</code>. Gate chỉ đạt khi ảnh nào cũng đã có cách xử lý.</p>
<table>
<tr><td>Bỏ qua</td><td>Icon, logo, ảnh trang trí: không chứa yêu cầu.</td></tr>
<tr><td>Người đọc</td><td>Ảnh có nội dung yêu cầu (sơ đồ, màn hình, bảng). Người sẽ đọc và ghi lại; ghi tóm tắt vào ô ghi chú nếu đã đọc.</td></tr>
<tr><td>OCR</td><td>Ảnh chụp chữ hoặc bảng in: chạy OCR trên máy, không gửi đi đâu.</td></tr>
<tr><td>Model đọc</td><td>Gửi ảnh cho model đọc ở bước sau. Không chọn được cho ảnh riêng tư.</td></tr>
<tr><td>Riêng tư</td><td>Ảnh chụp người, giấy tờ cá nhân, thông tin nhạy cảm: không bao giờ gửi cho model.</td></tr>
</table></section>
<div class="tools">
<button data-f="all" class="on">Tất cả</button><button data-f="todo">Chưa quyết</button><button data-f="done">Đã quyết</button>
<span class="sep"></span>
<button id="selall">Chọn các ảnh đang hiện</button><button id="selnone">Bỏ chọn</button>
<span id="selcount" class="meta"></span>
<span class="sep"></span>
<span class="meta">Áp cho ảnh đã chọn:</span>
<button data-bulk="skip">Bỏ qua</button><button data-bulk="read_by_human">Người đọc</button><button data-bulk="ocr">OCR</button><button data-bulk="read_by_model">Model đọc</button>
</div>
<p class="pichint">Nền ô caro xám là phần trong suốt của ảnh: icon màu trắng trên nền trong suốt vẫn nhìn thấy được.</p>
<div class="grid" id="grid"></div>
</main>
<footer class="brand-foot">__LOGO__<span>vuong-intake · by Vuong Pham</span></footer>
<div class="lb" id="lb"><img alt=""></div>
<script>
const LABEL={skip:'Bỏ qua',read_by_human:'Người đọc',ocr:'OCR',read_by_model:'Model đọc'};
let CARDS=[],DEC={},FILTER='all',SEL=new Set(),timer=null;
const $=s=>document.querySelector(s);
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function load(){const r=await fetch('api/data');const j=await r.json();CARDS=j.cards;DEC=j.decisions;render();}
function decided(h){return DEC[h]&&DEC[h].action;}
function progress(){const n=CARDS.filter(c=>decided(c.hash)).length;const p=$('#progress');p.textContent=`${n}/${CARDS.length} ảnh đã quyết`;p.classList.toggle('done',n===CARDS.length);const ap=$('#approve');ap.disabled=n!==CARDS.length;ap.title=ap.disabled?`Còn ${CARDS.length-n} ảnh chưa quyết`:'Chạy gate trên gói intake';$('#selcount').textContent=SEL.size?`${SEL.size} ảnh đang chọn`:'';}
function visible(c){return FILTER==='all'||(FILTER==='todo'?!decided(c.hash):!!decided(c.hash));}
function render(){
 const g=$('#grid');const list=CARDS.filter(visible);
 if(!list.length){g.innerHTML='<div class="empty">Không có ảnh nào trong bộ lọc này.</div>';progress();return;}
 g.innerHTML=list.map(c=>{const d=DEC[c.hash]||{};const pl=c.places[0]||{};
  const where=c.places.map(p=>`${esc(p.source)} · ${esc(p.part)}${p.shape?` · <i>${esc(p.shape)}</i>`:''}`).join('<br>');
  const ctx=c.context.length?c.context.map(t=>`<div>${esc(t)}</div>`).join(''):'<div class="none">Không có chữ nào cạnh ảnh này.</div>';
  const seg=Object.keys(LABEL).map(a=>`<label><input type="radio" name="a-${c.hash}" value="${a}" ${d.action===a?'checked':''} ${a==='read_by_model'&&d.pii?'disabled':''}><span>${LABEL[a]}</span></label>`).join('');
  return `<div class="card ${decided(c.hash)?'decided':''} ${SEL.has(c.hash)?'sel':''}" data-h="${c.hash}">
  <div class="pic" data-src="img?f=${encodeURIComponent(c.file)}"><input class="chk" type="checkbox" ${SEL.has(c.hash)?'checked':''} title="Chọn ảnh này"><img loading="lazy" src="img?f=${encodeURIComponent(c.file)}" alt=""></div>
  <div class="body"><div class="meta">${where}<br><b>${c.pixels?c.pixels.join('×')+' px':'chưa rõ kích thước'}</b> · ${c.colors??'?'} màu chủ đạo · đặt ${c.places.length} chỗ</div>
  <div class="ctx" title="Chữ nằm cùng slide / sheet / trang với ảnh">${ctx}</div>
  <div class="seg">${seg}</div>
  <div class="row"><label><input type="checkbox" class="pii" ${d.pii?'checked':''}> Riêng tư</label><input type="text" class="note" placeholder="Ghi chú: ảnh chứa gì, vì sao bỏ qua" value="${esc(d.note||'')}"></div>
  <div class="warnmsg">Ảnh riêng tư không gửi được cho model: đã bỏ lựa chọn "Model đọc".</div>
  </div></div>`;}).join('');
 progress();}
function setDec(h,patch){const d=Object.assign({action:'',note:''},DEC[h]||{},patch);if(d.pii&&d.action==='read_by_model'){d.action='';}if(!d.pii)delete d.pii;DEC[h]=d;save();}
function save(){$('#saved').textContent='Đang lưu…';clearTimeout(timer);timer=setTimeout(async()=>{const r=await fetch('api/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(DEC)});
 $('#saved').textContent=r.ok?'Đã lưu':'Lưu lỗi';progress();},250);}
document.addEventListener('change',e=>{const card=e.target.closest('.card');if(!card)return;const h=card.dataset.h;
 if(e.target.type==='radio'){setDec(h,{action:e.target.value});card.classList.add('decided');if(FILTER!=='all')render();}
 else if(e.target.classList.contains('pii')){const was=(DEC[h]||{}).action;setDec(h,{pii:e.target.checked});
   const m=card.querySelector('.warnmsg');m.style.display=e.target.checked&&was==='read_by_model'?'block':'none';
   card.querySelectorAll('input[value=read_by_model]').forEach(x=>{x.disabled=e.target.checked;if(e.target.checked)x.checked=false;});
   if(!decided(h))card.classList.remove('decided');}
 else if(e.target.classList.contains('chk')){e.target.checked?SEL.add(h):SEL.delete(h);card.classList.toggle('sel',e.target.checked);progress();}});
document.addEventListener('input',e=>{if(e.target.classList.contains('note')){const h=e.target.closest('.card').dataset.h;setDec(h,{note:e.target.value});}});
document.addEventListener('click',e=>{const pic=e.target.closest('.pic');if(pic&&!e.target.classList.contains('chk')){const lb=$('#lb');lb.querySelector('img').src=pic.dataset.src;lb.style.display='flex';}
 if(e.target.closest('#lb'))$('#lb').style.display='none';
 const f=e.target.dataset.f;if(f){FILTER=f;document.querySelectorAll('[data-f]').forEach(b=>b.classList.toggle('on',b===e.target));render();}
 const b=e.target.dataset.bulk;if(b){if(!SEL.size){$('#saved').textContent='Chưa chọn ảnh nào';return;}
   SEL.forEach(h=>{const d=DEC[h]||{};if(b==='read_by_model'&&d.pii)return;setDec(h,{action:b});});SEL.clear();render();}});
$('#approve').onclick=async()=>{const b=$('#gatebox');b.className='gatebox fail';b.innerHTML='Đang lưu và chạy gate…';
 clearTimeout(timer);await fetch('api/save',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(DEC)});
 const r=await (await fetch('api/approve',{method:'POST'})).json();
 b.className='gatebox '+(r.result==='PASS'?'pass':'fail');
 b.innerHTML=(r.result==='PASS'?'<b>Đã duyệt: gate PASS.</b> Gói intake sẵn sàng cho bước sau. Server đã tự tắt; có thể đóng trang.':'<b>Gate chưa đạt.</b> Sửa theo các dòng dưới rồi bấm lại.')+`<pre>${esc(r.lines.join('\n'))}</pre>`;
 window.scrollTo({top:0,behavior:'smooth'});};
$('#selall').onclick=()=>{CARDS.filter(visible).forEach(c=>SEL.add(c.hash));render();};
$('#selnone').onclick=()=>{SEL.clear();render();};
document.addEventListener('keydown',e=>{if(e.key==='Escape')$('#lb').style.display='none';});
load();
</script></body></html>"""


class Handler(BaseHTTPRequestHandler):
    out = None
    page = b''

    def log_message(self, *a):
        pass

    def send(self, code, body, ctype):
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path in ('/', '/index.html'):
            return self.send(200, self.page, 'text/html; charset=utf-8')
        if u.path == '/api/data':
            c = cards(self.out)
            body = {'cards': c, 'decisions': load_decisions(os.path.join(self.out, 'image_decisions.json'))}
            return self.send(200, json.dumps(body, ensure_ascii=False).encode(), 'application/json')
        if u.path == '/img':
            rel = (parse_qs(u.query).get('f') or [''])[0]
            root = os.path.realpath(os.path.join(self.out, 'images'))
            p = os.path.realpath(os.path.join(self.out, rel))
            if not p.startswith(root + os.sep) or not os.path.isfile(p):
                return self.send(404, b'not found', 'text/plain')
            with open(p, 'rb') as f:
                return self.send(200, f.read(), mimetypes.guess_type(p)[0] or 'application/octet-stream')
        self.send(404, b'not found', 'text/plain')

    def do_POST(self):
        if urlparse(self.path).path == '/api/approve':
            r = run_gate(self.out)
            self.send(200, json.dumps(r, ensure_ascii=False).encode(), 'application/json')
            print(f"approve: gate {r['result']}", flush=True)
            for ln in r['lines']:
                print('  ' + ln, flush=True)
            if r['result'] == 'PASS':          # done: the server stops, so whoever started it (an agent) learns at once
                import threading
                threading.Thread(target=self.server.shutdown, daemon=True).start()
            return
        if urlparse(self.path).path != '/api/save':
            return self.send(404, b'not found', 'text/plain')
        n = int(self.headers.get('Content-Length') or 0)
        if n > 5_000_000:
            return self.send(413, b'too large', 'text/plain')
        try:
            data = json.loads(self.rfile.read(n) or b'{}')
        except ValueError:
            return self.send(400, b'bad json', 'text/plain')
        known = {c['hash'] for c in cards(self.out)}
        clean = save_decisions(os.path.join(self.out, 'image_decisions.json'), data, known)
        self.send(200, json.dumps({'saved': len(clean)}).encode(), 'application/json')


def main():
    ap = argparse.ArgumentParser()
    add_common_args(ap)
    ap.add_argument('--port', type=int, default=8770)
    ap.add_argument('--host', default='127.0.0.1')
    a = resolve(ap.parse_args())
    out = os.path.abspath(a.out)
    if not os.path.exists(os.path.join(out, 'images.json')):
        raise SystemExit(f'{out}/images.json missing: run read.py first')
    icon, logo, fav = brand()
    Handler.out = out
    Handler.page = PAGE.replace('__ICON__', icon).replace('__LOGO__', logo).replace('__FAV__', fav).encode()
    n = len(cards(out))
    srv = None
    for port in range(a.port, a.port + 20):
        try:
            srv = ThreadingHTTPServer((a.host, port), Handler)
            break
        except OSError:
            continue
    if not srv:
        raise SystemExit(f'no free port from {a.port} to {a.port + 19}')
    print(f'{n} needs_reading image(s). Open: http://{a.host}:{srv.server_port}/  (Ctrl+C to stop)', flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print('stopped by Ctrl+C, not approved', flush=True)
        sys.exit(1)
    print('approved: gate PASS, server stopped', flush=True)


if __name__ == '__main__':
    main()
