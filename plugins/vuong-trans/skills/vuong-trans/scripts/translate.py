"""One command per side of the translators: every mechanical step of a run, so the main session needs few turns.
SRC = .pptx / .xlsx / .docx / .txt / .md / .csv, or an old .ppt / .doc / .xls (converted first by convert.py).

  python3 translate.py prepare SRC --target vi [--project P] [--langs ja,en] [--work W]
      extract (TM + chunks) -> proper-noun candidates -> pictures + OCR (pptx/xlsx/docx) -> one prompt file per agent.
      Prints what the main session still has to do: write W/context.txt + glossary proper nouns, view the skipped
      sheets, then spawn every agent of W/agents/ in ONE turn ("Read and follow W/agents/<file>").
  python3 translate.py finish SRC --target vi [--work W] [--out OUT] [--annotate-vi] [--text-first]
      checks the maps -> overlay.py (stale pictures only) -> apply_pptx/xlsx/doc -> fit_render on font metrics (pptx)
      -> runlog report. --text-first (pptx): as soon as the text agents are done, while overlay agents still work —
      the text is applied and checked without the pictures, `images` puts them in later. Same deck in the end: a
      picture swap keeps the shape's place and size, and no check looks at raster pictures.
  python3 translate.py images SRC --target vi --work W      (after --text-first, once every overlay agent reported)
      overlay.py (stale pictures only) -> swaps them into the delivered deck; while `confirm` still runs, it is
      confirm that swaps them when it ends.
  python3 translate.py confirm SRC --target vi --work W      (pptx, in the background while the main session reports)
      renders the delivered deck once with PowerPoint / LibreOffice, fixes what font metrics missed, in place;
      keeps the render in W/render/.
  python3 translate.py view SRC --target vi --work W --slides 2,5,28   one PNG sheet of those slides from W/render/.
      OUT defaults to <src dir>/<VN|EN|JP>/<name>_<SUF>.<ext>; an existing file is never overwritten (_2, _3 … instead).
W defaults to <vt_data>/projects/<P>/runs/<YYYY-MM-DD>_<source name>; P defaults to tm.py's project of SRC.
"""
import argparse, datetime, glob, json, os, re, shutil, subprocess, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import chunk_files, ensure_writable, project_dir, vt_data
from docread_common import check_writable
from shared_terms import shared_terms
import tm

HERE = os.path.dirname(os.path.abspath(__file__))
SK = os.path.dirname(HERE)
SUF = {'vi': 'VN', 'en': 'EN', 'ja': 'JP'}
LANG = {'vi': 'Vietnamese', 'en': 'English', 'ja': 'Japanese'}
# Plugin agent with only Read/Write/Bash (agents/translator.md): a general-purpose agent starts at ~40.6k tokens, most
# of it tool and skill descriptions a translator never uses (Artifact ~13.8k, skill list ~11k).
AGENT = 'vuong-trans:translator'


def run(script, *args, check=True, quiet=False):
    t = time.time()
    r = subprocess.run([sys.executable, os.path.join(HERE, script), *map(str, args)], capture_output=True, text=True,
                       encoding='utf-8', errors='replace')
    out = (r.stdout + r.stderr).strip()
    print(f'--- {script} ({time.time() - t:.1f}s)\n{out}' if out and not quiet else f'--- {script} ({time.time() - t:.1f}s)', flush=True)
    if r.returncode and check:
        raise SystemExit(f'translate.py: {script} failed (exit {r.returncode})')
    return out


PICTURES = {'pptx', 'xlsx', 'docx'}                          # kinds with an image track (OCR + overlay agents)


def source(a, W):
    """Kind of a.src (formats.py). An old .ppt/.doc/.xls is converted once into W/source/ (convert.py: Office, then
    LibreOffice) and a.src becomes the copy; a.orig keeps the user's file (the output goes next to it)."""
    import formats
    a.orig = a.src
    if formats.ext(a.src) in formats.LEGACY:
        import convert
        a.src, by = convert.convert(a.src, os.path.join(W, 'source'))
        print(f'--- {os.path.basename(a.orig)} converted to {os.path.basename(a.src)} by {by}'
              + (' (LibreOffice: check the layout against the original)' if by == 'libreoffice' else ''))
    return formats.kind(a.src, allow={'pptx', 'xlsx', 'docx', 'text'})


def work_dir(a):
    if a.work:
        return os.path.abspath(a.work)
    stem = os.path.splitext(os.path.basename(a.src))[0]
    return os.path.join(project_dir(a.project), 'runs', f'{datetime.date.today()}_{stem}')


def groups(names, size, weight=None):
    """ceil(len/size) groups; the heaviest picture first into the lightest group, so the slowest agent (which sets the
    wall time) gets no more than its share. Order inside a group = OCR order."""
    k = max(1, -(-len(names) // size))
    w = weight or {}
    out, load = [[] for _ in range(k)], [0] * k
    for n in sorted(names, key=lambda n: -w.get(n, 1)):
        i = min(range(k), key=lambda i: (load[i], len(out[i])))
        out[i].append(n); load[i] += w.get(n, 1)
    return [sorted(g, key=names.index) for g in out if g]


def src_boxes(img, name):
    try:
        return max(1, sum(b['src'] for b in json.load(open(os.path.join(img, f'ocr_{name}.json'), encoding='utf-8'))))
    except (OSError, ValueError):
        return 1


def write_agents(W, target, img_size):
    adir = os.path.join(W, 'agents')
    os.makedirs(adir, exist_ok=True)
    for old in glob.glob(os.path.join(adir, '*.md')):
        os.remove(old)
    common = (f'Values for the <…> placeholders: WORKDIR = {W} ; SKILL_DIR = {SK} ; target language = {LANG[target]} '
              f'(<lang> = {target}). Document context: read {W}/context.txt. Use only the parts of the brief marked '
              f'({target}) or unmarked.\n')
    files = []
    for c in chunk_files(W):
        k = c.rsplit('_', 1)[1][:-5]
        hint = f'Earlier translations: {W}/tm_hints.json.\n' if os.path.exists(f'{W}/tm_hints.json') else ''
        p = os.path.join(adir, f'text_{k}.md')
        open(p, 'w', encoding='utf-8').write(f'Read {SK}/references/brief-text.md and follow it exactly.\n{common}'
                                             f'<k> = {k}.\n{hint}')
        files.append(p)
    todo_p = os.path.join(W, 'img', 'todo.json')
    todo = json.load(open(todo_p, encoding='utf-8')) if os.path.exists(todo_p) else []
    weight = {n: src_boxes(os.path.join(W, 'img'), n) for n in todo}
    import draft                                             # regions + colours from the OCR: agents fill the text
    for n in todo:
        if os.path.exists(os.path.join(W, 'img', f'ocr_{n}.json')):
            draft.draft(os.path.join(W, 'img'), n)
    for g, names in enumerate(groups(todo, img_size, weight) if todo else [], 1):
        p = os.path.join(adir, f'image_{g}.md')
        open(p, 'w', encoding='utf-8').write(
            f'Read {SK}/references/brief-image.md and follow it exactly.\n{common}IMGDIR = {W}/img ; your images: '
            f'{" ".join(names)} ; your scratch folder: {W}/img/scratch_{g}\n')
        files.append(p)
    return files


def prepare(a):
    # ~/.vuong-trans (projects, translation memory) and ~/.vuong-docread (shared venvs, OCR cache): prints the one
    # sandbox setting that fixes both when one cannot be written; the run goes on (no OCR cache, ...)
    check_writable(vt_data())
    W = ensure_writable(work_dir(a))                         # stops with the sandbox fix before any work is done
    got = tm.restore_glossary(a.project, a.target, W)        # before extract: the saved keep.txt decides what is kept
    keep = os.path.join(W, 'keep.txt')
    k = source(a, W)
    run('extract.py', a.src, '--out', W, '--target', a.target, '--project', a.project, *(['--chunk', a.chunk] if a.chunk else []),
        *(['--keep', keep] if os.path.exists(keep) else []))
    ents = run(os.path.join('_shared', 'find_entities.py'), os.path.join(W, 'src.json'), quiet=True)
    open(os.path.join(W, 'entities.txt'), 'w', encoding='utf-8').write(ents + '\n')
    print(f'    {sum(not l.startswith("##") for l in ents.splitlines())} proper-noun candidates -> {W}/entities.txt')
    img = os.path.join(W, 'img')
    if k in PICTURES:
        run('extract_images.py', a.src, '--out', img)
        run('ocr.py', img, '--langs', a.langs, '--target', a.target, '--project', a.project,
            *(['--keep', keep] if os.path.exists(keep) else []))
    files = write_agents(W, a.target, a.img_group)
    sheets = sorted(glob.glob(os.path.join(img, 'maybe_*.png'))) + sorted(glob.glob(os.path.join(img, 'skipped_*.png')))
    gl = os.path.join(W, 'glossary.md')
    print(f'\n=== READY  work dir: {W}  project: {a.project}' + (f'  (restored {", ".join(got)})' if got else ''))
    print('Main session, before spawning:')
    print(f'  1. {W}/context.txt: 2-3 lines (what the document is, from whom to whom, end user).')
    print(f'  2. {gl}: ' + ('review it (restored from the project); add new names from entities.txt'
                            if os.path.exists(gl) else f'write it (key terms + "## Proper nouns" from {W}/entities.txt)')
          + f'; names also in {keep}.')
    terms = shared_terms(W) if len(chunk_files(W)) > 1 else []
    if terms:
        print(f'     Terms that several text agents will meet — give every one that could be said two ways (roles, titles, '
              f'process names) ONE translation in the glossary:\n     ' + ' '.join(f'{t}({n})' for t, n in terms))
    if sheets:
        print(f'  3. VIEW {", ".join(sheets)} once; add every picture showing text to {img}/todo.json, then re-run '
              f'`translate.py agents {a.src} --target {a.target} --work {W}`.')
    print(f'Then spawn ALL agents in one turn, subagent_type = "{AGENT}" (if not listed: general-purpose), '
          f'prompt = "Read and follow <file>":' if files else
          'No agent needed (everything came from the translation memory / image store).')
    for f in files:
        print('   ', f)
    print(f'Then: python3 {HERE}/translate.py finish "{a.src}" --target {a.target} --work {W}')


def out_path(a):
    if a.out:
        p = a.out
    else:                                                    # next to the file the user gave (an old .ppt too)
        d = os.path.dirname(os.path.abspath(getattr(a, 'orig', a.src)))
        stem, ext = os.path.splitext(os.path.basename(a.src))
        p = os.path.join(d, SUF[a.target], f'{stem}_{SUF[a.target]}{ext}')
    stem, ext = os.path.splitext(p)
    i = 2
    while os.path.exists(p):                                 # never overwrite: a file there is the user's
        p, i = f'{stem}_{i}{ext}', i + 1
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def stale_overlay(img, name, lang):
    out = os.path.join(img, 'out', name + '.png')
    if not os.path.exists(out):
        return True
    t = os.path.getmtime(out)
    return t < os.path.getmtime(os.path.join(img, f'{lang}_{name}.json')) or t < os.path.getmtime(os.path.join(HERE, 'overlay.py'))


def render_overlays(W, target):
    """overlay.py for the pictures whose overlay is missing or older than its regions file / the script; returns
    (img dir, number of pictures with regions)."""
    img = os.path.join(W, 'img')
    regions = glob.glob(os.path.join(img, f'{target}_*.json'))
    stale = [n for n in (os.path.basename(r)[len(target) + 1:-5] for r in regions) if stale_overlay(img, n, target)]
    if stale:                                                # agents already rendered the rest with the same script
        run('overlay.py', img, '--lang', target, *stale)
    if regions:
        print(f'    overlays: {len(regions) - len(stale)} up to date, {len(stale)} rendered')
    return img, len(regions)


def vector_todo(img):
    """Pictures to overlay that are vector (wmf/emf): a renderer draws their text as text, so the checks would see
    them — the text cannot be checked before their overlay is in."""
    try:
        with open(os.path.join(img, 'todo.json'), encoding='utf-8') as f:
            todo = set(json.load(f))
        with open(os.path.join(img, 'meta.json'), encoding='utf-8') as f:
            meta = json.load(f)
    except OSError:
        return []
    return [m['name'] for m in meta if m.get('vector') and m['name'] in todo]


def output_state(W, **change):
    p = os.path.join(W, 'output.json')
    with open(p, encoding='utf-8') as f:
        o = json.load(f)
    if change:
        o.update(change)
        with open(p, 'w', encoding='utf-8') as f:
            json.dump(o, f, ensure_ascii=False)
    return o


def swap_into(deck, W, target):
    """Overlays into DECK in place (python-pptx); returns how many pictures were swapped."""
    from apply_pptx import swap_images
    from pptx import Presentation
    prs = Presentation(deck)
    n = swap_images(prs, os.path.join(W, 'img'))
    prs.save(deck)
    return n


def finish(a):
    W = work_dir(a)
    k = source(a, W)
    if a.text_first and k != 'pptx':
        raise SystemExit('translate.py: --text-first is for pptx only — wait for every agent, then run finish without it.')
    keep = os.path.join(W, 'keep.txt')
    kp = ['--keep', keep] if os.path.exists(keep) else []
    missing = [c for c in glob.glob(os.path.join(W, 'chunk_*.json'))
               if not os.path.exists(os.path.join(W, f'{a.target}_' + os.path.basename(c)))]
    if missing:
        raise SystemExit(f'translate.py: no translation yet for {", ".join(map(os.path.basename, sorted(missing)))}')
    for c in sorted(glob.glob(os.path.join(W, 'chunk_*.json'))):
        run('check_map.py', c, os.path.join(W, f'{a.target}_' + os.path.basename(c)), '--target', a.target,
                *kp, '--sample', 0, check=False)          # problems are printed; LEFT in apply's report too
    maps = os.path.join(W, f'{a.target}_chunk_*.json')
    if a.text_first:
        vec = vector_todo(os.path.join(W, 'img'))
        if vec:
            raise SystemExit(f'translate.py: vector pictures to overlay ({", ".join(vec)}): their text is drawn as text, '
                             'so the text check needs them in — wait for the overlay agents, then run finish without '
                             '--text-first.')
        pics = []                                            # every picture goes in with `images`, none now
    else:
        img, has_img = render_overlays(W, a.target)
        pics = ['--images', img] if has_img else []
    out = out_path(a)
    if k == 'xlsx':
        run('apply_xlsx.py', a.src, '--maps', maps, '--out', out, '--target', a.target, *kp,
            '--report', os.path.join(W, 'check_xlsx.json'), *pics)
    elif k in ('docx', 'text'):
        run('apply_doc.py', a.src, '--maps', maps, '--out', out, '--target', a.target, *kp,
            '--report', os.path.join(W, 'check_doc.json'), *pics)
    else:
        applied = os.path.join(W, 'applied.pptx')
        run('apply_pptx.py', a.src, '--maps', maps, '--out', applied, '--target', a.target, *kp,
            '--report', os.path.join(W, 'check.json'), *pics,
            *(['--annotate-vi'] if a.annotate_vi else []))
        run('fit_render.py', applied, '--source', a.src, '--slides', 'auto', '--out', out, '--work', W,
            '--engine', 'layout')                            # font metrics: seconds; the render check runs in `confirm`
        with open(os.path.join(W, 'output.json'), 'w', encoding='utf-8') as f:
            json.dump({'out': out, 'src': os.path.abspath(a.src), 'images': 'pending' if a.text_first else 'in'},
                      f, ensure_ascii=False)
        import render
        r = render.find()
        if r:
            why = r.blocked()
            print(f'NEXT (run_in_background' + (f', OUTSIDE the sandbox: {why}' if why else '') +
                  f', then view slides / report meanwhile): python3 {HERE}/translate.py confirm '
                  f'"{a.src}" --target {a.target} --work {W}')
        if a.text_first:
            print(f'NEXT once every overlay agent has reported (also while confirm runs): python3 {HERE}/translate.py '
                  f'images "{a.src}" --target {a.target} --work {W}')
    run('runlog.py', 'report', W)
    print(f'=== OUTPUT {out}' + (' (pictures not in yet: run `images`)' if a.text_first else ''))


def images(a):
    """After finish --text-first: overlays into the delivered deck, or marked ready for the running confirm."""
    W = work_dir(a)
    o = output_state(W)
    if o.get('images') == 'in':
        print(f'=== pictures already in: {o["out"]}')
        return
    render_overlays(W, a.target)
    if o.get('confirming'):                                  # confirm replaces the deck when it ends: it swaps them
        output_state(W, images='ready')
        print('=== pictures ready; the running `confirm` puts them in when it ends — wait for it.')
        return
    n = swap_into(o['out'], W, a.target)
    output_state(W, images='in')
    print(f'=== {n} picture(s) swapped in: {o["out"]}')


def confirm(a):
    """Real render (PowerPoint / LibreOffice) of the delivered deck; fixes what font metrics missed, in place."""
    W = work_dir(a)
    o = output_state(W)
    import render
    r = render.find()
    if r and r.blocked():                                    # fail in 0 s, not after the first render
        raise SystemExit(f'vuong-trans confirm: {r.blocked()}. Run this same command outside the sandbox.')
    tmp = os.path.join(W, 'confirmed.pptx')
    output_state(W, confirming=True)                         # `images` meanwhile leaves the deck to us
    try:
        log = run('fit_render.py', o['out'], '--source', o['src'], '--slides', 'auto', '--out', tmp, '--work', W,
                  '--engine', 'render', '--keep-render', os.path.join(W, 'render'))
    finally:
        o = output_state(W, confirming=False)
    print(f'VIEW slides from this render (no new render, no sandbox needed): python3 {HERE}/translate.py view '
          f'"{a.src}" --target {a.target} --work {W} --slides <n,n,…>' +
          (' (pictures shown before their overlay: overlay agents checked those)' if o.get('images') != 'in' else ''))
    m = re.search(r'(\d+) slide\(s\) with new issues', log)
    if m and m.group(1) == '0':
        os.remove(tmp)
        tmp = None
    if o.get('images') == 'ready':                           # `images` ran while we rendered
        n = swap_into(tmp or o['out'], W, a.target)
        output_state(W, images='in')
        print(f'    {n} picture(s) swapped in')
    elif o.get('images') == 'pending':
        print(f'NEXT once every overlay agent has reported: python3 {HERE}/translate.py images "{a.src}" '
              f'--target {a.target} --work {W}')
    if tmp is None:
        print(f'=== CONFIRMED on a real render, no change: {o["out"]}')
        return
    try:
        os.replace(tmp, o['out'])                            # our own output of this run
        print(f'=== CONFIRMED and fixed in place: {o["out"]}')
    except OSError:                                          # open in PowerPoint (Windows locks it)
        alt = os.path.splitext(o['out'])[0] + '_checked.pptx'
        shutil.move(tmp, alt)
        print(f'=== CONFIRMED; {o["out"]} is locked, fixed copy: {alt}')


def view(a):
    """One PNG sheet of the chosen slides, cut from the PDFs `confirm` kept in W/render: a changed slide from its
    own last render (as delivered), any other from the deck render."""
    from PIL import Image, ImageDraw
    from render import render_page_png
    d = os.path.join(work_dir(a), 'render')
    if not os.path.exists(os.path.join(d, 'deck.pdf')):
        raise SystemExit(f'vuong-trans view: no render kept in {d} — run `translate.py confirm` first '
                         '(or render with check_render.py).')
    if not a.slides:
        raise SystemExit('vuong-trans view: give --slides, e.g. --slides 2,5,28')
    ims = []
    for no in [int(x) for x in a.slides.split(',')]:
        one = os.path.join(d, f'slide_{no}.pdf')
        png = os.path.join(d, f'slide_{no}.png')
        if os.path.exists(one):
            render_page_png(one, 1, 60, png)
        else:
            render_page_png(os.path.join(d, 'deck.pdf'), no, 60, png)
        im = Image.open(png).convert('RGB')
        ImageDraw.Draw(im).text((6, 4), f'slide {no}', fill=(220, 0, 0))
        ims.append(im)
    w, h = max(i.width for i in ims), max(i.height for i in ims)
    cols = min(2, len(ims))
    sheet = Image.new('RGB', (w * cols, h * (-(-len(ims) // cols))), 'white')
    for k, im in enumerate(ims):
        sheet.paste(im, ((k % cols) * w, (k // cols) * h))
    out = os.path.join(d, 'sheet.png')
    sheet.save(out)
    print(out)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('cmd', choices=['prepare', 'agents', 'finish', 'confirm', 'images', 'view'])
    ap.add_argument('src'); ap.add_argument('--target', required=True, choices=['vi', 'en', 'ja'])
    ap.add_argument('--project'); ap.add_argument('--work'); ap.add_argument('--langs', default='ja,en',
                                                                              help='languages of the SOURCE pictures')
    ap.add_argument('--chunk', type=int, help='strings per text agent (default: extract.py)'); ap.add_argument('--img-group', type=int, default=5,
                                                                       help='pictures per overlay agent (10 pictures: 5/agent '
                                                                            'cost 46 %% less than 2/agent, slowest agent 151 s vs 81 s)')
    ap.add_argument('--out'); ap.add_argument('--annotate-vi', action='store_true')
    ap.add_argument('--text-first', action='store_true', help='finish (pptx): text now, pictures later with `images`')
    ap.add_argument('--slides', help='view: slide numbers, e.g. 2,5,28')
    a = ap.parse_args()
    a.project = a.project or tm.default_project(a.src)
    if a.cmd == 'prepare':
        prepare(a)
    elif a.cmd == 'agents':                                  # after todo.json / the glossary was written
        W = work_dir(a)
        for f in write_agents(W, a.target, a.img_group):
            print(f)
        left = shared_terms(W) if len(chunk_files(W)) > 1 else []
        if left:
            print(f'{len(left)} shared term(s) not in the glossary (fine when they have only one translation): '
                  + ' '.join(f'{t}({n})' for t, n in left))
    elif a.cmd == 'confirm':
        confirm(a)
    elif a.cmd == 'images':
        images(a)
    elif a.cmd == 'view':
        view(a)
    else:
        finish(a)


if __name__ == '__main__':
    main()
