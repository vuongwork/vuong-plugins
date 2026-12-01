#!/usr/bin/env python3
"""Run statistics for the final report: time, model cost, effectiveness.

Scripts call `track(dir, step)` once after parsing arguments; the elapsed time is appended to <dir>/run.jsonl when the
script exits (exit code, code version, and what the script put in the returned dict: input id, slides, result).
Model work is invisible to scripts, so the main session records every subagent from the usage line of its result
(total tokens, duration), and its own tokens from the Claude Code transcript (`session`):

  python3 runlog.py agent $W --step text --name chunk_1 --tokens 41234 --ms 183000
  python3 runlog.py session $W                               # main-session tokens, read from the Claude Code transcript
  python3 runlog.py report $W [--usd-per-mtok 6.0]          # table for the user; USD only when a price is given
  python3 runlog.py compare $W [--step fit_render]          # the SAME work (same input files + slides) over time

Effectiveness numbers are read from the work files themselves (src.json, chunk_*.json, *_chunk_0_tm.json,
img*/meta.json + todo.json, check*.json), so the counting rules live here only.
"""
import argparse, atexit, glob, json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: F401  (UTF-8 stdout on Windows)


def _append(d, rec):
    os.makedirs(d, exist_ok=True)
    with open(os.path.join(d, 'run.jsonl'), 'a', encoding='utf-8') as f:
        f.write(json.dumps(rec, ensure_ascii=False) + '\n')


def file_id(*paths):
    """Short content hash of the input files: runs of the SAME work (same deck, same slides) can be compared over time."""
    import hashlib
    h = hashlib.sha1()
    for p in paths:
        with open(p, 'rb') as f:
            for b in iter(lambda: f.read(1 << 20), b''):
                h.update(b)
    return h.hexdigest()[:10]


def code_version():
    """Plugin version + git commit of the scripts ('+dirty' when edited since): which code produced a run."""
    here = os.path.dirname(os.path.abspath(__file__))
    root = os.path.normpath(os.path.join(here, '..', '..', '..'))
    ver = (_j(os.path.join(root, '.claude-plugin', 'plugin.json'), {}) or {}).get('version', '?')
    try:
        import subprocess
        git = lambda *a: subprocess.run(['git', '-C', here, *a], capture_output=True, text=True, timeout=5).stdout.strip()
        commit = git('rev-parse', '--short', 'HEAD')
        dirty = '+dirty' if git('status', '--porcelain', '--', here) else ''
        return f'{ver}@{commit}{dirty}' if commit else ver
    except (OSError, ValueError, Exception):
        return ver


def track(d, step):
    """Time this script run; written to <d>/run.jsonl at exit. Never lets logging break the script.
    Returns a dict the script may fill (input id, result counts): it is saved in the same record."""
    t0, code, info = time.time(), {'v': 0}, {}
    real_exit, real_hook = sys.exit, sys.excepthook

    def _exit(c=0):
        code['v'] = c if isinstance(c, int) else 1
        real_exit(c)

    def _hook(*exc):
        code['v'] = 1
        real_hook(*exc)
    sys.exit, sys.excepthook = _exit, _hook

    def _write():
        try:
            _append(d, {'kind': 'script', 'step': step, 'sec': round(time.time() - t0, 1), 'start': round(t0),
                        'exit': code['v'], 'code': code_version(), **info})
        except OSError:
            pass
    atexit.register(_write)
    return info


def _load(w):
    recs = []
    for p in glob.glob(os.path.join(w, '**', 'run.jsonl'), recursive=True):
        recs += [json.loads(l) for l in open(p, encoding='utf-8') if l.strip()]
    return recs


def _j(p, default=None):
    try:
        return json.load(open(p, encoding='utf-8'))
    except (OSError, ValueError):
        return default


def effectiveness(w):
    out = {}
    src = _j(os.path.join(w, 'src.json'))
    if src is not None:
        chunks = glob.glob(os.path.join(w, 'chunk_*.json')) + glob.glob(os.path.join(w, 'pages_*.json'))  # pdf: pages_k
        todo = list(dict.fromkeys(s for p in chunks for s in common.chunk_strings(_j(p, []))))
        reused = {k: v for p in glob.glob(os.path.join(w, '*_chunk_0_tm.json')) for k, v in _j(p, {}).items()}
        total = sum(map(len, src))
        out['text'] = {'unique': len(src), 'chars': total, 'sent': len(todo), 'sent_chars': sum(map(len, todo)),
                       'tm_reused': len(reused), 'tm_chars': sum(map(len, reused))}
    imgs = {'total': 0, 'dup': 0, 'missing': 0, 'ocr': 0, 'todo': 0}
    for meta in glob.glob(os.path.join(w, '**', 'meta.json'), recursive=True):
        m = _j(meta, [])
        if not isinstance(m, list):
            continue
        d = os.path.dirname(meta)
        imgs['total'] += len(m)
        imgs['dup'] += sum(1 for x in m if x.get('dup_of'))
        imgs['missing'] += sum(1 for x in m if x.get('missing'))
        imgs['ocr'] += len(glob.glob(os.path.join(d, 'ocr_*.json')))
        imgs['todo'] += len(_j(os.path.join(d, 'todo.json'), []))
    if imgs['total']:
        out['images'] = imgs
    checks = {}
    reps = sorted(glob.glob(os.path.join(w, 'check*.json')), key=os.path.getmtime)
    c = _j(reps[-1], {}) if reps else {}             # the latest write-back only (drafts are re-runs, not extra issues)
    if isinstance(c, dict):
        for k in ('left', 'review', 'overflow', 'missing'):
            if isinstance(c.get(k), list):
                checks[k] = len(c[k])
    renders = sorted(glob.glob(os.path.join(w, 'render*.json')), key=os.path.getmtime)
    if renders:
        r = _j(renders[-1], [])
        checks['collision'] = sum(1 for x in r if x.get('kind') == 'COLLISION')
        checks['off'] = sum(1 for x in r if x.get('kind') == 'OFF')
        checks['slides'] = sorted({x['page'] for x in r})
    if checks:
        out['checks'] = checks
    return out


def compare(w, step=None):
    """Same work run more than once (same step, same input files, same slides): one table per input, oldest first —
    the only fair way to say a change made a step faster or better."""
    groups = {}
    for r in sorted(_load(w), key=lambda r: r.get('start', 0)):
        if r.get('input') and (step is None or r['step'] == step):
            groups.setdefault((r['step'], r['input'], r.get('slides', '')), []).append(r)
    lines = []
    for (st, inp, slides), rs in groups.items():
        if len(rs) < 2:
            continue
        lines += ['', f'**{st}** — input {inp}' + (f', slides {slides}' if slides else '') + f' ({len(rs)} runs)', '',
                  '| Lúc | Code | Luồng | Thời gian | Kết quả |', '|---|---|---|---|---|']
        for r in rs:
            res = r.get('result') or ('lỗi' if r.get('exit') else '')
            lines.append(f"| {time.strftime('%d/%m %H:%M', time.localtime(r['start']))} | {r.get('code', '?')} | "
                         f"{r.get('jobs', 1)} | {r['sec']:.1f}s | {res} |")
    return '\n'.join(lines).strip() or 'Chưa có việc nào chạy lại trên cùng đầu vào (cần ≥ 2 lần cùng file, cùng slide).'


def _spawns_agents_on(path, keys):
    """True when a model reply of this transcript starts an agent whose prompt names the work dir: the session that
    drove the run. A translator only runs commands on the work dir; the parent of a driving subagent only reads its
    report."""
    with open(path, encoding='utf-8', errors='replace') as f:
        for line in f:
            if '"tool_use"' not in line or not any(k in line for k in keys):
                continue
            try:
                blocks = json.loads(line).get('message', {}).get('content') or []
            except ValueError:
                continue
            for b in blocks if isinstance(blocks, list) else []:
                if b.get('type') == 'tool_use' and b.get('name') in ('Agent', 'Task') and \
                        any(k in json.dumps(b.get('input'), ensure_ascii=False) for k in keys):
                    return True
    return False


def transcript_for(w, since):
    """Claude Code transcript (under ~/.claude/projects, or $CLAUDE_CONFIG_DIR) of the session that drove this run:
    the newest one changed since `since` that spawned agents on the work dir — a main session
    (projects/<p>/<id>.jsonl) or a subagent that drove it (projects/<p>/<id>/subagents/agent-*.jsonl). Else the newest
    one that mentions the work dir (a run with no agent: everything came from the translation memory)."""
    base = os.environ.get('CLAUDE_CONFIG_DIR') or os.path.join(os.path.expanduser('~'), '.claude')
    pats = [os.path.join(base, 'projects', '*', '*.jsonl'), os.path.join(base, 'projects', '*', '*', 'subagents', '*.jsonl')]
    cands = sorted((p for pat in pats for p in glob.glob(pat) if os.path.getmtime(p) >= since), key=os.path.getmtime,
                   reverse=True)
    full = os.path.abspath(w)
    keys = {full, full.replace(os.path.expanduser('~'), '~', 1),          # written as ~/... in commands
            os.path.join(*full.replace('\\', '/').split('/')[-3:])}       # or $X/<project>/runs/<run>: the
    # last two parts alone are the same for one file run in two projects on one day
    for p in cands:
        if _spawns_agents_on(p, keys):
            return p
    for p in cands:
        with open(p, encoding='utf-8', errors='replace') as f:
            if any(k in f.read() for k in keys):
                return p
    return None


def session_usage(transcript, since, until):
    """Tokens of the session of `transcript` between two times, each model reply counted once. A main-session file may
    hold subagent (sidechain) replies too: skipped, they are counted per agent. A subagent's own file is all sidechain."""
    from datetime import datetime
    own_sidechain = 'subagents' in transcript.replace('\\', '/').split('/')
    msgs = {}
    for l in open(transcript, encoding='utf-8', errors='replace'):
        try:
            d = json.loads(l)
        except ValueError:
            continue
        m = d.get('message') or {}
        if d.get('type') != 'assistant' or (d.get('isSidechain') and not own_sidechain) or not m.get('usage') \
                or not d.get('timestamp'):
            continue
        t = datetime.fromisoformat(d['timestamp'].replace('Z', '+00:00')).timestamp()
        if since <= t <= until:
            msgs[m.get('id') or len(msgs)] = m['usage']           # a reply is logged once per content block: keep one
    tot = {'turns': len(msgs), 'input': 0, 'cache_write': 0, 'cache_read': 0, 'output': 0}
    for u in msgs.values():
        tot['input'] += u.get('input_tokens', 0)
        tot['cache_write'] += u.get('cache_creation_input_tokens', 0)
        tot['cache_read'] += u.get('cache_read_input_tokens', 0)
        tot['output'] += u.get('output_tokens', 0)
    return tot


def record_session(w, transcript=None, since=None):
    recs = _load(w)
    since = since or min((r['start'] for r in recs if 'start' in r), default=time.time() - 3600)
    transcript = transcript or transcript_for(w, since)
    if not transcript:
        return None
    u = session_usage(transcript, since, time.time())
    _append(w, {'kind': 'session', 'step': 'main', 'start': round(since), 'sec': round(time.time() - since, 1),
                'tokens': u['input'] + u['cache_write'] + u['output'], **u})
    return u


def report(w, usd_per_mtok=None):
    recs = _load(w)
    lines = ['| Bước | Loại | Số lần | Thời gian | Token |', '|---|---|---|---|---|']
    steps = {}
    for r in recs:
        k = (r['step'], r['kind'])
        s = steps.setdefault(k, {'n': 0, 'sec': 0.0, 'tok': 0, 'fail': 0})
        s['n'] += 1
        s['sec'] += r.get('sec', 0)
        s['tok'] += r.get('tokens', 0)
        s['fail'] += 1 if r.get('exit') else 0
    for (step, kind), s in steps.items():
        fail = f" ({s['fail']} lỗi)" if s['fail'] else ''
        tok_col = f"{s['tok']:,}" if kind == 'agent' else '–'
        lines.append(f"| {step} | {kind} | {s['n']}{fail} | {s['sec']:.0f}s | {tok_col} |")
    sess = [r for r in recs if r['kind'] == 'session']
    recs = [r for r in recs if r['kind'] != 'session']
    tok = sum(r.get('tokens', 0) for r in recs)
    script_sec = sum(r.get('sec', 0) for r in recs if r['kind'] == 'script')
    agent_sec = sum(r.get('sec', 0) for r in recs if r['kind'] == 'agent')
    ends = [r['start'] + r.get('sec', 0) for r in recs if 'start' in r]
    wall = (max(ends) - min(r['start'] for r in recs if 'start' in r)) if ends else 0
    lines += ['', f'Thời gian: {wall / 60:.1f} phút từ đầu đến cuối (script {script_sec:.0f}s, agent cộng dồn {agent_sec:.0f}s — '
                  'agent chạy song song nên cộng dồn > thời gian thực).',
              f'Chi phí model: {tok:,} token qua {sum(1 for r in recs if r["kind"] == "agent")} subagent'
              + (f' ≈ {tok / 1e6 * usd_per_mtok:.2f} USD (giá {usd_per_mtok} USD / 1M token do người dùng cung cấp)' if usd_per_mtok else
                 '.')]
    if sess:
        u = sess[-1]
        lines.append(f"Phiên chính: {u['turns']} lượt model, {u['tokens']:,} token (input {u['input']:,} + ghi cache "
                     f"{u['cache_write']:,} + output {u['output']:,}), đọc cache thêm {u['cache_read']:,} token.")
    else:
        lines.append('Phiên chính: chưa ghi (chạy `runlog.py session $W` ở cuối).')
    e = effectiveness(w)
    if 'text' in e:
        t = e['text']
        pct = 100 * (1 - t['sent_chars'] / t['chars']) if t['chars'] else 0
        lines.append(f"Chữ: {t['unique']:,} chuỗi duy nhất / {t['chars']:,} ký tự; gửi model {t['sent']:,} chuỗi / "
                     f"{t['sent_chars']:,} ký tự (bớt {pct:.0f} %); lấy từ TM {t['tm_reused']:,} chuỗi / {t['tm_chars']:,} ký tự.")
    if 'images' in e:
        i = e['images']
        lines.append(f"Ảnh: {i['total']} ảnh, trùng {i['dup']}, OCR {i['ocr']}, giao agent {i['todo']}"
                     + (f", không đọc được {i['missing']}" if i['missing'] else '') + '.')
    if 'checks' in e:
        c = e['checks']
        sl = c.pop('slides', None)
        lines.append('Kiểm tra (lần ghi cuối): ' + ', '.join(f'{k.upper()} {v}' for k, v in c.items())
                     + (f' — chữ đè chữ còn trên slide {sl}' if sl else '') + ' (LEFT/REVIEW phải = 0 hoặc đã được duyệt; OVERFLOW là ước tính).')
    return '\n'.join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('cmd', choices=['agent', 'report', 'session', 'compare'])
    ap.add_argument('work')
    ap.add_argument('--step', default='text')
    ap.add_argument('--name', default='')
    ap.add_argument('--tokens', type=int, default=0)
    ap.add_argument('--ms', type=int, default=0)
    ap.add_argument('--usd-per-mtok', type=float)
    ap.add_argument('--transcript', help='session: Claude Code transcript .jsonl (default: found from the work dir)')
    a = ap.parse_args()
    if a.cmd == 'agent':
        _append(a.work, {'kind': 'agent', 'step': a.step, 'name': a.name, 'tokens': a.tokens, 'sec': round(a.ms / 1000, 1),
                         'start': round(time.time() - a.ms / 1000)})
    elif a.cmd == 'session':
        u = record_session(a.work, a.transcript)
        print(f"main session: {u['turns']} model turns, {u['input'] + u['cache_write'] + u['output']:,} tokens "
              f"(+{u['cache_read']:,} cache read)" if u else 'main session: no transcript mentions this work dir')
    elif a.cmd == 'compare':
        print(compare(a.work, a.step if a.step != 'text' else None))
    else:
        print(report(a.work, a.usd_per_mtok))


if __name__ == '__main__':
    main()
