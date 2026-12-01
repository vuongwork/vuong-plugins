"""Convert an old binary Office file (.ppt / .doc / .xls) to its new format (.pptx / .docx / .xlsx) before translating.

The converter is found on the machine at run time, never assumed:
  office       Microsoft PowerPoint / Word / Excel — Windows (COM through PowerShell) or macOS (AppleScript). Keeps the
               file closest to what the customer made.
  libreoffice  fallback when Office is missing; may shift layout slightly — say so to the user.
Order: $VTRANS_CONVERTER (comma list, e.g. "libreoffice,office"; "none" = never convert), default "office,libreoffice".
No converter -> stops and says what to install, or to save the file in the new format by hand.
The Windows and macOS paths are not tested yet (written on Linux).

Usage: convert.py SRC.ppt|doc|xls --out DIR      -> prints the path of the converted file
"""
import argparse, os, subprocess, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: F401  (UTF-8 stdout on Windows)
import formats, render

APP = {'.ppt': 'PowerPoint', '.doc': 'Word', '.xls': 'Excel'}
MAC_APP = {'.ppt': 'Microsoft PowerPoint', '.doc': 'Microsoft Word', '.xls': 'Microsoft Excel'}
# PowerShell: open read-only, save in the OpenXML format (ppSaveAsOpenXMLPresentation 24, wdFormatXMLDocument 16,
# xlOpenXMLWorkbook 51), close, quit only when nothing else is open.
WIN_PS = {
    '.ppt': "$a = New-Object -ComObject PowerPoint.Application; $d = $a.Presentations.Open($env:VT_SRC, $true, $false, $false); "
            "$d.SaveAs($env:VT_DST, 24); $d.Close(); if ($a.Presentations.Count -eq 0) { $a.Quit() }",
    '.doc': "$a = New-Object -ComObject Word.Application; $a.Visible = $false; $d = $a.Documents.Open($env:VT_SRC, $false, $true); "
            "$d.SaveAs2($env:VT_DST, 16); $d.Close($false); if ($a.Documents.Count -eq 0) { $a.Quit() }",
    '.xls': "$a = New-Object -ComObject Excel.Application; $a.DisplayAlerts = $false; $d = $a.Workbooks.Open($env:VT_SRC, 0, $true); "
            "$d.SaveAs($env:VT_DST, 51); $d.Close($false); if ($a.Workbooks.Count -eq 0) { $a.Quit() }",
}
MAC_AS = {
    '.ppt': ('tell application "Microsoft PowerPoint"\n open POSIX file (item 1 of argv)\n'
             ' save active presentation in POSIX file (item 2 of argv) as save as Open XML presentation\n'
             ' close active presentation saving no\nend tell'),
    '.doc': ('tell application "Microsoft Word"\n open POSIX file (item 1 of argv)\n'
             ' save as active document file name (item 2 of argv) file format format document\n'
             ' close active document saving no\nend tell'),
    '.xls': ('tell application "Microsoft Excel"\n open POSIX file (item 1 of argv)\n'
             ' save workbook as active workbook filename (item 2 of argv) file format Excel XML file format\n'
             ' close active workbook saving no\nend tell'),
}


class Office:
    name = 'office'

    def available(self, ext):
        if render.WIN:
            try:
                import winreg
                winreg.CloseKey(winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, f'{APP[ext]}.Application'))
                return True
            except OSError:
                return False
        return render.MAC and os.path.isdir(f'/Applications/{MAC_APP[ext]}.app')

    def convert(self, src, dst, ext):
        env = {**os.environ, 'VT_SRC': src, 'VT_DST': dst}
        if render.WIN:
            subprocess.run(['powershell', '-NoProfile', '-NonInteractive', '-Command',
                            "$ErrorActionPreference='Stop'; " + WIN_PS[ext]], check=True, capture_output=True,
                           timeout=600, env=env)
        else:
            subprocess.run(['osascript', '-e', f'on run argv\n{MAC_AS[ext]}\nend run', src, dst], check=True,
                           capture_output=True, timeout=600)


class LibreOffice:
    name = 'libreoffice'

    def available(self, ext):
        return render.LibreOffice.exe() is not None

    def convert(self, src, dst, ext):
        out = os.path.dirname(dst)
        subprocess.run([render.LibreOffice.exe(), f'-env:UserInstallation={render._lo_profile()}', '--headless',
                        '--norestore', '--convert-to', formats.LEGACY[ext][1:], '--outdir', out, src], check=True,
                       capture_output=True, timeout=600)
        made = os.path.join(out, os.path.splitext(os.path.basename(src))[0] + formats.LEGACY[ext])
        if made != dst:
            os.replace(made, dst)


CONVERTERS = {'office': Office(), 'libreoffice': LibreOffice()}


def find(ext, order=None):
    order = order or os.environ.get('VTRANS_CONVERTER') or 'office,libreoffice'
    for name in [x.strip().lower() for x in order.split(',')]:
        c = CONVERTERS.get(name)
        if c is not None and c.available(ext):
            return c
    return None


def convert(src, out_dir, order=None):
    """Path of the converted copy of `src` in out_dir (made once; an existing copy is re-used). Returns (path, converter)."""
    ext = formats.ext(src)
    if ext not in formats.LEGACY:
        raise SystemExit(f'convert.py: {os.path.basename(src)} is not an old Office file ({", ".join(formats.LEGACY)})')
    dst = os.path.join(os.path.abspath(out_dir), os.path.splitext(os.path.basename(src))[0] + formats.LEGACY[ext])
    if os.path.exists(dst) and os.path.getmtime(dst) >= os.path.getmtime(src):
        return dst, 'earlier conversion'
    c = find(ext, order)
    if c is None:
        raise SystemExit(f'vuong-trans: no converter for {ext} on this machine (Microsoft {APP[ext]} or LibreOffice). '
                         f'Open the file in {APP[ext]} and save it as {formats.LEGACY[ext]}, or install LibreOffice.')
    os.makedirs(out_dir, exist_ok=True)
    try:
        c.convert(os.path.abspath(src), dst, ext)
    except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as e:
        raise SystemExit(f'vuong-trans: {c.name} could not convert {os.path.basename(src)} ({e.__class__.__name__}). '
                         'Inside a sandbox ask the user to approve running it outside; else save it as '
                         f'{formats.LEGACY[ext]} by hand.')
    if not os.path.exists(dst):
        raise SystemExit(f'vuong-trans: {c.name} wrote no {formats.LEGACY[ext]} for {os.path.basename(src)}')
    return dst, c.name


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('src'); ap.add_argument('--out', required=True); ap.add_argument('--converter')
    a = ap.parse_args()
    path, by = convert(a.src, a.out, a.converter)
    print(f'{path}  (converted by {by})')


if __name__ == '__main__':
    main()
