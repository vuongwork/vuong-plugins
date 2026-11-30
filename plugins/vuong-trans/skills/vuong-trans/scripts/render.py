"""Renderers that turn a .pptx into a PDF, found on the machine at run time, and a reader for the words of a PDF.

Nothing here is required: layout.py checks and fixes slides without any renderer. A renderer only confirms the result
on a real render. Which ones exist is decided on every run, never assumed:
  - powerpoint   Microsoft PowerPoint — Windows (COM through PowerShell) or macOS (AppleScript). Closest to what the
                 customer opens.
  - libreoffice  LibreOffice — Windows, macOS, Linux; found on PATH or in its default install folders.
Order: $VTRANS_RENDERER (comma list, e.g. "libreoffice,powerpoint"; "none" = never render), default powerpoint first.
Adding one = a class with `name`, `available()`, `blocked()` (why it cannot start here, else None) and
`to_pdf(src, out_dir)` in RENDERERS.

Words of a PDF: poppler's pdftotext when found, else PyMuPDF (imported, or the PDF venv of setup_env.py pdf).
"""
import glob, json, os, pathlib, shutil, subprocess, sys, tempfile, threading
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common

WIN, MAC = os.name == 'nt', sys.platform == 'darwin'


def _which(*names, extra=()):
    """A program on PATH, else the newest match of the install-folder patterns (%VARS% / $VARS expanded)."""
    for n in names:
        p = shutil.which(n)
        if p:
            return p
    for pattern in extra:
        hits = [p for p in sorted(glob.glob(os.path.expandvars(pattern))) if os.path.isfile(p)]
        if hits:
            return hits[-1]
    return None


def poppler_tool(name):
    """pdftotext / pdftoppm: PATH, else the usual Windows / Homebrew install folders."""
    exe = name + ('.exe' if WIN else '')
    return _which(name, extra=[f'%ProgramFiles%/poppler*/Library/bin/{exe}', f'%ProgramFiles%/poppler*/bin/{exe}',
                               f'%LOCALAPPDATA%/Programs/poppler*/Library/bin/{exe}', f'/opt/homebrew/bin/{exe}',
                               f'/usr/local/bin/{exe}'])


class LibreOffice:
    name = 'libreoffice'

    @staticmethod
    def exe():
        return _which('soffice', 'libreoffice', extra=[
            '%ProgramFiles%/LibreOffice*/program/soffice.exe', '%ProgramFiles(x86)%/LibreOffice*/program/soffice.exe',
            '/Applications/LibreOffice.app/Contents/MacOS/soffice', '/opt/libreoffice*/program/soffice',
            '/snap/bin/libreoffice'])

    def available(self):
        return self.exe() is not None

    @staticmethod
    def blocked():
        """Why LibreOffice cannot start here, else None. Outside Windows it opens its pipe in /tmp or /var/tmp (fixed,
        $TMPDIR is not used); a Claude Code sandbox makes both read-only and soffice stops with 'no valid pipe path'."""
        if WIN or any(os.access(d, os.W_OK) for d in ('/tmp', '/var/tmp')):
            return None
        return 'LibreOffice cannot start here: /tmp and /var/tmp are read-only (sandbox), it needs one for its pipe'

    def to_pdf(self, src, out):
        subprocess.run([self.exe(), f'-env:UserInstallation={_lo_profile()}', '--headless', '--norestore',
                        '--convert-to', 'pdf', '--outdir', out, src], check=True, capture_output=True, timeout=600)
        return os.path.join(out, os.path.splitext(os.path.basename(src))[0] + '.pdf')


class PowerPoint:
    name = 'powerpoint'

    @staticmethod
    def blocked():
        return None

    def available(self):
        if WIN:
            try:
                import winreg
                winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, r'PowerPoint.Application'))
                return True
            except OSError:
                return False
        return MAC and os.path.isdir('/Applications/Microsoft PowerPoint.app')

    def to_pdf(self, src, out):
        src = os.path.abspath(src)
        dst = os.path.join(os.path.abspath(out), os.path.splitext(os.path.basename(src))[0] + '.pdf')
        if WIN:
            ps = ("$ErrorActionPreference='Stop'; $a = New-Object -ComObject PowerPoint.Application; "
                  "$p = $a.Presentations.Open($env:VT_SRC, $true, $false, $false); $p.SaveAs($env:VT_DST, 32); $p.Close(); "
                  "if ($a.Presentations.Count -eq 0) { $a.Quit() }")
            subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command', ps], check=True,
                           capture_output=True, timeout=600, env={**os.environ, 'VT_SRC': src, 'VT_DST': dst})
        else:
            script = ('on run argv\n tell application "Microsoft PowerPoint"\n'
                      '  open POSIX file (item 1 of argv)\n'
                      '  save active presentation in POSIX file (item 2 of argv) as save as PDF\n'
                      '  close active presentation saving no\n end tell\nend run')
            subprocess.run(['osascript', '-e', script, src, dst], check=True, capture_output=True, timeout=600)
        return dst


RENDERERS = {'powerpoint': PowerPoint(), 'libreoffice': LibreOffice()}


def find(order=None):
    """The first renderer of `order` / $VTRANS_RENDERER this machine has, or None."""
    order = order or os.environ.get('VTRANS_RENDERER') or 'powerpoint,libreoffice'
    for name in [x.strip().lower() for x in order.split(',')]:
        r = RENDERERS.get(name)
        if r is not None and r.available():
            return r
    return None


# ---------- temp folders ----------
# Every temp folder of vuong-trans starts with one of these. A script that owns worker processes (fit_render.py) sets
# $VTRANS_TMP to a folder of its own and removes it at the end: workers never run atexit, so they must not own folders.
STALE_PREFIXES = ('vt_render_', 'vt_lo_', 'vt_fit_', 'vt_ocr_', 'vtrans_render_')
STALE_AFTER = 86400                  # s; a folder older than this is left over by a killed run (one run takes minutes)
_atexit = []


def sweep_stale(root=None):
    """Remove vuong-trans temp folders older than STALE_AFTER: what killed runs left behind."""
    import time
    root = root or tempfile.gettempdir()
    for d in glob.glob(os.path.join(root, 'vt*_*')):
        try:
            if os.path.basename(d).startswith(STALE_PREFIXES) and time.time() - os.path.getmtime(d) > STALE_AFTER:
                shutil.rmtree(d, ignore_errors=True)
        except OSError:
            pass


def _remove_at_exit(path):
    """`path` (a folder, or a prefix + '*') is removed when this process ends; the first call also sweeps old ones."""
    if not _atexit:
        import atexit
        sweep_stale()
        atexit.register(lambda: [shutil.rmtree(d, ignore_errors=True) for p in _atexit for d in glob.glob(p)])
    _atexit.append(path)


def tmpdir(kind):
    """A new temp folder: inside $VTRANS_TMP when set (its owner removes it), else vt_<kind>_* in the system temp
    folder, removed when this process ends."""
    root = os.environ.get('VTRANS_TMP')
    if root:
        os.makedirs(root, exist_ok=True)
        return tempfile.mkdtemp(prefix=f'{kind}_', dir=root)
    d = tempfile.mkdtemp(prefix=f'vt_{kind}_')
    _remove_at_exit(d)
    return d


_lo_base = []


def _lo_profile():
    """A LibreOffice profile of this thread's own: several renders can run at once, and a render does not fail while
    the user has LibreOffice open on the default profile. Kept for the life of the process (a new profile costs a
    LibreOffice first start), then removed as tmpdir() says."""
    if not _lo_base:
        root = os.environ.get('VTRANS_TMP')
        _lo_base.append(os.path.join(root or tempfile.gettempdir(), f'{"lo" if root else "vt_lo"}_{os.getpid()}_'))
        if not root:
            _remove_at_exit(_lo_base[0] + '*')
    return pathlib.Path(_lo_base[0] + str(threading.get_ident())).as_uri()


def pptx_pages(pptx, renderer, keep=None):
    """Words of every slide of `pptx` on a real render by `renderer`; the PDF is removed once read (copied to the path
    `keep` first when given: the slides can then be looked at without rendering again)."""
    d = tmpdir('render')
    try:
        pdf = renderer.to_pdf(pptx, d)
        if keep:
            shutil.copyfile(pdf, keep)
        return pdf_pages(pdf)
    finally:
        shutil.rmtree(d, ignore_errors=True)


def to_pdf(path, renderer=None):
    """PDF of a .pptx (a .pdf is returned as is). Raises SystemExit with what to install when no renderer exists."""
    if path.lower().endswith('.pdf'):
        return path
    r = renderer or find()
    if r is None:
        raise SystemExit('vuong-trans: no renderer found (PowerPoint or LibreOffice). The slides can still be checked '
                         'with layout.py; install LibreOffice to confirm on a real render.')
    return r.to_pdf(path, tmpdir('render'))


# ---------- words of a PDF ----------
def pdf_pages(pdf):
    """[(width, height, [(x0, y0, x1, y1, text, line_id, block_id)])] — pdftotext when found, else PyMuPDF."""
    exe = poppler_tool('pdftotext')
    if exe:
        return _pdftotext(exe, pdf)
    try:
        import fitz  # noqa: F401
        return _mupdf(pdf)
    except ImportError:
        pass
    py = common.venv_python(common.vt_home('pdf'))
    if py and os.path.exists(py):
        out = subprocess.run([py, '-I', os.path.abspath(__file__), '--mupdf-json', pdf], check=True,
                             capture_output=True).stdout.decode('utf-8')
        return [(w, h, [tuple(x) for x in ws]) for w, h, ws in json.loads(out)]
    raise SystemExit("vuong-trans: cannot read the PDF's words: install poppler (pdftotext) or run setup_env.py pdf.")


def _pdftotext(exe, pdf):
    import html, re
    out = subprocess.run([exe, '-bbox-layout', pdf, '-'], capture_output=True, check=True).stdout.decode('utf-8')
    res = []
    for pg in re.finditer(r'<page width="([\d.]+)" height="([\d.]+)">(.*?)</page>', out, re.S):
        words, li = [], 0
        for bi, block in enumerate(re.finditer(r'<block[^>]*>(.*?)</block>', pg.group(3), re.S)):
            for line in re.finditer(r'<line[^>]*>(.*?)</line>', block.group(1), re.S):
                for w in re.finditer(r'<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">(.*?)</word>',
                                     line.group(1)):
                    words.append((*map(float, w.groups()[:4]), html.unescape(w.group(5)), li, bi))
                li += 1
        res.append((float(pg.group(1)), float(pg.group(2)), words))
    return res


def _mupdf(pdf):
    import fitz
    res = []
    with fitz.open(pdf) as doc:
        for page in doc:
            lines, words = {}, []
            for x0, y0, x1, y1, t, b, ln, _ in page.get_text('words'):
                li = lines.setdefault((b, ln), len(lines))
                words.append((x0, y0, x1, y1, t, li, b))
            res.append((page.rect.width, page.rect.height, words))
    return res


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--mupdf-json':
        print(json.dumps(_mupdf(sys.argv[2]), ensure_ascii=False))
    else:
        for n, r in RENDERERS.items():
            print(f'{n}: {"found" if r.available() else "not found"}')
        r = find()
        print('used:', r.name if r else 'none (layout.py only)')
