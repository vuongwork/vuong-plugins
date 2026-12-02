# GENERATED from shared/docread/ocr_engines.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/ocr_engines.py, then run that script.
"""OCR engines that run on this machine only — found at run time, never assumed. None sends anything out, none
downloads while reading (EasyOCR's models come from docread_env.py ocr; the others need nothing extra).

  windows    Windows.Media.Ocr, built into Windows 10/11 (PowerShell + WinRT). Needs the OCR language of the
             source text installed (Settings > Time & language > Language: Japanese / Vietnamese / English).
  macos      Apple Vision, built into macOS 13+ (JavaScript for Automation, no install).
  tesseract  Tesseract 4/5 with the jpn / vie / eng language data (apt, brew, or the Windows installer).
  easyocr    EasyOCR in the private venv of docread_env.py ocr (CPU torch, ~1 GB).
Order: $DOCREAD_OCR_ENGINE (comma list; older name $VTRANS_OCR_ENGINE), default windows,macos,tesseract,easyocr.
Sample deck, 40 pictures, 12 with text to translate: tesseract 12.8 s, all 12 found (7 extra noise pictures);
easyocr 113 s, 11 found (2 extra). windows / macos: not measured yet (written on Linux).

Every engine returns, per image, [{'box': [x0, y0, x1, y1], 'text': str, 'conf': 0..1}] in image pixels.
Adding one = an Engine subclass with `name`, `available(langs)`, `read(paths, langs)` and `version()` in ENGINES.
read_image(path, langs) = read() of one image through the shared cache (ocr_cache.py): same picture content, engine,
engine version and languages -> no second OCR, in any plugin.
"""
import csv, glob, io, json, os, re, shutil, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import ocr_cache

WIN, MAC = os.name == 'nt', sys.platform == 'darwin'
CJK = re.compile(r'[　-鿿＀-￯]')
TESS_LANG = {'ja': 'jpn', 'en': 'eng', 'vi': 'vie'}
BCP47 = {'ja': 'ja', 'en': 'en-US', 'vi': 'vi'}


def join_words(words):
    """Words of one line -> text: no space between CJK characters, one space elsewhere."""
    text = ''
    for w in words:
        sep = '' if text and (CJK.search(text[-1]) or CJK.search(w[0])) else (' ' if text else '')
        text += sep + w
    return text


class Engine:
    name = None
    _version = None

    def version(self):
        """Version of the engine, part of the cache key; looked up once per process."""
        if self._version is None:
            try:
                self._version = self._find_version() or 'unknown'
            except Exception:
                self._version = 'unknown'
        return self._version

    def _find_version(self):
        return None

    def read_image(self, path, langs):
        """OCR boxes of one image, through the shared cache."""
        return ocr_cache.cached(path, self.name, self.version(), langs, lambda: self.read([path], langs)[path])


class Tesseract(Engine):
    name = 'tesseract'

    def _find_version(self):
        out = subprocess.run([self.exe(), '--version'], capture_output=True, text=True, timeout=60)
        m = re.search(r'tesseract\s+v?([\w.\-]+)', out.stdout + out.stderr, re.I)
        return m and m.group(1)

    @staticmethod
    def exe():
        p = shutil.which('tesseract')
        if p:
            return p
        for pat in (os.path.expandvars(r'%ProgramFiles%\Tesseract-OCR\tesseract.exe'),
                    os.path.expandvars(r'%LOCALAPPDATA%\Programs\Tesseract-OCR\tesseract.exe'),
                    '/opt/homebrew/bin/tesseract', '/usr/local/bin/tesseract'):
            if os.path.isfile(pat):
                return pat
        return None

    def available(self, langs):
        exe = self.exe()
        if not exe:
            return False
        r = subprocess.run([exe, '--list-langs'], capture_output=True, text=True)
        have = set((r.stdout + r.stderr).split())
        return all(TESS_LANG.get(l, l) in have for l in langs)

    def read(self, paths, langs):
        exe, lang = self.exe(), '+'.join(TESS_LANG.get(l, l) for l in langs)
        out = {}
        for p in paths:
            # --psm 11: sparse text — labels scattered over a picture, not a page of prose
            tsv = subprocess.run([exe, p, 'stdout', '-l', lang, '--psm', '11', 'tsv'], capture_output=True,
                                 check=True).stdout.decode('utf-8', 'replace')
            lines = {}
            for r in csv.DictReader(io.StringIO(tsv), delimiter='\t', quoting=csv.QUOTE_NONE):
                if r.get('level') != '5' or not (r.get('text') or '').strip():
                    continue
                x, y, w, h = (int(r[k]) for k in ('left', 'top', 'width', 'height'))
                l = lines.setdefault((r['block_num'], r['par_num'], r['line_num']),
                                     {'box': [x, y, x + w, y + h], 'words': [], 'conf': []})
                b = l['box']
                l['box'] = [min(b[0], x), min(b[1], y), max(b[2], x + w), max(b[3], y + h)]
                l['words'].append(r['text'])
                l['conf'].append(max(0.0, float(r['conf'])) / 100)
            out[p] = [{'box': l['box'], 'text': join_words(l['words']), 'conf': round(sum(l['conf']) / len(l['conf']), 2)}
                      for l in lines.values()]
        return out


WIN_PS = r'''
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($op, [Type]$t) { $task = $asTask.MakeGenericMethod($t).Invoke($null, @($op)); $task.Wait(-1) | Out-Null; $task.Result }
$langs = $env:VT_LANGS -split ','
if ($env:VT_CHECK) {
    $have = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | ForEach-Object { $_.LanguageTag }
    foreach ($l in $langs) { if (-not ($have | Where-Object { $_ -like "$l*" })) { exit 3 } }
    exit 0
}
$engines = foreach ($l in $langs) { [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($l)) }
$result = @{}
foreach ($p in (Get-Content -LiteralPath $env:VT_LIST -Encoding UTF8)) {
    $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($p)) ([Windows.Storage.StorageFile])
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
    $dec = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $bmp = Await ($dec.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $lines = @()
    foreach ($e in $engines) {
        $r = Await ($e.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
        foreach ($ln in $r.Lines) {
            $rs = $ln.Words | ForEach-Object { $_.BoundingRect }
            $x0 = ($rs | Measure-Object X -Minimum).Minimum; $y0 = ($rs | Measure-Object Y -Minimum).Minimum
            $x1 = ($rs | ForEach-Object { $_.X + $_.Width } | Measure-Object -Maximum).Maximum
            $y1 = ($rs | ForEach-Object { $_.Y + $_.Height } | Measure-Object -Maximum).Maximum
            $lines += @{ box = @([int]$x0, [int]$y0, [int]$x1, [int]$y1); words = @($ln.Words | ForEach-Object { $_.Text }) }
        }
    }
    $stream.Dispose()
    $result[$p] = $lines
}
[IO.File]::WriteAllText($env:VT_OUT, ($result | ConvertTo-Json -Depth 6 -Compress), [Text.UTF8Encoding]::new($false))
'''


class WindowsOcr(Engine):
    """Windows.Media.Ocr gives no confidence: every line gets 0.9 (the gate then counts lines, as for a clean read).
    One recognizer per source language; their lines are merged (overlapping boxes from both are both kept)."""
    name = 'windows'

    def _find_version(self):
        import platform
        return platform.version()

    def _run(self, langs, **env):
        return subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_PS],
                              capture_output=True, timeout=1800,
                              env={**os.environ, 'VT_LANGS': ','.join(BCP47.get(l, l) for l in langs), **env})

    def available(self, langs):
        return WIN and self._run(langs, VT_CHECK='1').returncode == 0

    def read(self, paths, langs):
        d = tempfile.mkdtemp(prefix='vt_ocr_')
        try:
            lst, out = os.path.join(d, 'list.txt'), os.path.join(d, 'out.json')
            with open(lst, 'w', encoding='utf-8') as f:
                f.write('\n'.join(os.path.abspath(p) for p in paths))
            r = self._run(langs, VT_LIST=lst, VT_OUT=out)
            if r.returncode:
                raise RuntimeError('Windows OCR failed: ' + r.stderr.decode('utf-8', 'replace')[-500:])
            with open(out, encoding='utf-8-sig') as f:
                res = json.load(f)
        finally:
            shutil.rmtree(d, ignore_errors=True)
        by_abs = {os.path.abspath(p): p for p in paths}
        return {by_abs[k]: [{'box': l['box'], 'text': join_words(l['words'] if isinstance(l['words'], list) else [l['words']]),
                             'conf': 0.9} for l in (v if isinstance(v, list) else [v])]
                for k, v in res.items()}


MAC_JXA = r'''
ObjC.import('Vision'); ObjC.import('AppKit'); ObjC.import('Foundation');
function run(argv) {
  const langs = argv[0].split(','), out = {};
  for (const p of argv.slice(1)) {
    const url = $.NSURL.fileURLWithPath(p);
    const img = $.NSImage.alloc.initWithContentsOfURL(url);
    const size = img.size;
    const req = $.VNRecognizeTextRequest.alloc.init;
    req.recognitionLevel = $.VNRequestTextRecognitionLevelAccurate;
    req.recognitionLanguages = $(langs);
    req.usesLanguageCorrection = false;
    const h = $.VNImageRequestHandler.alloc.initWithURLOptions(url, $({}));
    h.performRequestsError($([req]), null);
    const res = req.results, lines = [];
    for (let i = 0; i < res.count; i++) {
      const o = res.objectAtIndex(i), c = o.topCandidates(1).objectAtIndex(0), b = o.boundingBox;
      const W = size.width, H = size.height;   // normalized, origin bottom-left
      lines.push({box: [Math.round(b.origin.x * W), Math.round((1 - b.origin.y - b.size.height) * H),
                        Math.round((b.origin.x + b.size.width) * W), Math.round((1 - b.origin.y) * H)],
                  text: c.string.js, conf: c.confidence});
    }
    out[p] = lines;
  }
  return JSON.stringify(out);
}
'''


class MacVision(Engine):
    """Boxes are scaled to the image's point size from NSImage; for PNGs saved at 72 dpi (extract_images.py) that is
    the pixel size."""
    name = 'macos'

    def _find_version(self):
        import platform
        return platform.mac_ver()[0]

    def available(self, langs):
        if not MAC:
            return False
        import platform
        return int((platform.mac_ver()[0] or '0').split('.')[0]) >= 13 and shutil.which('osascript') is not None

    def read(self, paths, langs):
        r = subprocess.run(['osascript', '-l', 'JavaScript', '-e', MAC_JXA, ','.join(BCP47.get(l, l) for l in langs),
                            *[os.path.abspath(p) for p in paths]], capture_output=True, timeout=1800)
        if r.returncode:
            raise RuntimeError('macOS Vision OCR failed: ' + r.stderr.decode('utf-8', 'replace')[-500:])
        res = json.loads(r.stdout.decode('utf-8'))
        by_abs = {os.path.abspath(p): p for p in paths}
        return {by_abs[k]: [dict(l, conf=round(float(l['conf']), 2)) for l in v] for k, v in res.items()}


class EasyOcr(Engine):
    """The fast pass reads at most 1600 px; an image larger than that which the fast pass would leave out is read
    again at full detail (shrinking can lose tiny text). `worth` = the gate, given by the caller. Each pass is cached
    on its own (version '<easyocr>-fast1600' / '<easyocr>-full'), so callers with different gates share both.
    `models` = folder of the models (default docread_env.models_dir())."""
    name = 'easyocr'
    FAST = 1600
    worth = None
    models = None

    def _find_version(self):
        import easyocr
        return getattr(easyocr, '__version__', None)

    def available(self, langs):
        try:
            import easyocr  # noqa: F401
            return True
        except ImportError:
            return False

    def _reader(self, langs):
        if getattr(self, '_r', None) is None:
            import easyocr
            import docread_env
            m = self.models or docread_env.models_dir()    # where docread_env.py ocr downloaded them
            try:                                           # download_enabled=False: no network while reading
                self._r = easyocr.Reader(list(langs), gpu=False, model_storage_directory=m,
                                         user_network_directory=m + '/user', verbose=False, download_enabled=False)
            except FileNotFoundError as e:
                raise SystemExit(f'EasyOCR models missing ({e}). Run setup_env.py ocr (docread_env.py ocr) once; '
                                 'OCR never downloads.')
        return self._r

    def _one(self, path, langs, **kw):
        import numpy as np
        from PIL import Image
        from docread_common import on_white
        img = np.array(on_white(Image.open(path)))        # transparent icons would read as black
        out = []
        for box, text, conf in self._reader(langs).readtext(img, text_threshold=0.5, low_text=0.3, **kw):
            xs, ys = [p[0] for p in box], [p[1] for p in box]
            out.append({'box': [int(min(xs)), int(min(ys)), int(max(xs)), int(max(ys))], 'text': text,
                        'conf': round(float(conf), 2)})
        return out

    def read(self, paths, langs):
        from PIL import Image
        out = {}
        for p in paths:
            lines = ocr_cache.cached(p, self.name, f'{self.version()}-fast{self.FAST}', langs,
                                     lambda: self._one(p, langs, mag_ratio=1, canvas_size=self.FAST))
            if self.worth and not self.worth(lines) and max(Image.open(p).size) > self.FAST:
                lines = ocr_cache.cached(p, self.name, f'{self.version()}-full', langs,
                                         lambda: self._one(p, langs, mag_ratio=2))
            out[p] = lines
        return out

    def read_image(self, path, langs):
        return self.read([path], langs)[path]          # each pass is cached in read()


ENGINES = {'windows': WindowsOcr(), 'macos': MacVision(), 'tesseract': Tesseract(), 'easyocr': EasyOcr()}


def find(langs, order=None):
    """The first engine of `order` / $DOCREAD_OCR_ENGINE this machine has for these source languages, or None."""
    order = (order or os.environ.get('DOCREAD_OCR_ENGINE') or os.environ.get('VTRANS_OCR_ENGINE')
             or 'windows,macos,tesseract,easyocr')
    for name in [x.strip().lower() for x in order.split(',')]:
        e = ENGINES.get(name)
        try:
            if e is not None and e.available(langs):
                return e
        except Exception:
            continue
    return None


if __name__ == '__main__':
    langs = (sys.argv[1] if len(sys.argv) > 1 else 'ja,en').split(',')
    for n, e in ENGINES.items():
        try:
            ok = e.available(langs)
        except Exception as x:
            ok = f'error: {x}'
        print(f'{n}: {ok}')
    e = find(langs)
    print('used:', e.name if e else 'none — install Tesseract (jpn/vie/eng) or run setup_env.py ocr')
