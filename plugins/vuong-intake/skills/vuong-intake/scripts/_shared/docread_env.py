# GENERATED from shared/docread/docread_env.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/docread_env.py, then run that script.
"""Private venvs for the reading dependencies, shared by every plugin that carries this code (nothing is installed into
the user's own Python). Works on Linux, macOS, Windows.

Usage:  python3 docread_env.py pdf    venv with PyMuPDF                      hosts: pypi.org, files.pythonhosted.org
        python3 docread_env.py read   venv with PyMuPDF, openpyxl, python-pptx (+ lxml, Pillow): every reader here
                                      hosts: pypi.org, files.pythonhosted.org
        python3 docread_env.py ocr    venv with CPU torch + easyocr, and the OCR models for ja+en and vi+en
                                      hosts: pypi.org, files.pythonhosted.org, download.pytorch.org,
                                      download-r2.pytorch.org, github.com, objects/release-assets.githubusercontent.com
The LAST line printed is the venv's python.
Folder: <home>/env/<hash of the profile's requirements>/ (home = $DOCREAD_HOME, else ~/.vuong-docread), holding venv/
and, for ocr, models/. Two plugins asking for the same requirements get the same folder; changing a profile's
requirements gives a new folder, the old one is left as it is. requirements.txt in the folder says what it holds.
Re-running is cheap: an existing venv / installed packages / downloaded models are reused.

A plugin that had its own venvs before can pass them as `legacy` folders: a complete one is used as it is (no second
download of ~1 GB), and find_python() falls back to it while the shared one does not exist.
"""
import hashlib, json, os, subprocess, sys, venv
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from docread_common import home, writable_hint

# Each profile: pip install steps, in order (one list = one `pip install` call), and the module that proves it is there.
PROFILES = {
    'pdf': {'steps': [['pymupdf']], 'check': 'pymupdf'},
    'read': {'steps': [['pymupdf', 'openpyxl', 'python-pptx']], 'check': 'pymupdf, openpyxl, pptx'},
    'ocr': {'steps': [['--index-url', 'https://download.pytorch.org/whl/cpu', 'torch', 'torchvision'], ['easyocr']],
            'check': 'easyocr', 'models': True},
}
# the first Reader() per language set downloads the detection + recognition models (~100 MB); done at setup so OCR
# never downloads while it runs (ja and vi cannot share one Reader)
OCR_MODEL_LANGS = (['ja', 'en'], ['vi', 'en'])


def requirements(profile):
    """The profile's requirements as text, one pip call per line (what the folder hash is taken from)."""
    return ''.join(' '.join(step) + '\n' for step in PROFILES[profile]['steps'])


def env_dir(profile):
    """<home>/env/<first 12 hex of sha256(requirements)>."""
    return os.path.join(home(), 'env', hashlib.sha256(requirements(profile).encode('utf-8')).hexdigest()[:12])


def venv_python(base):
    """Python of the venv under `base`: venv/Scripts/python.exe on Windows, venv/bin/python elsewhere."""
    if os.name == 'nt':
        return os.path.join(base, 'venv', 'Scripts', 'python.exe')
    return os.path.join(base, 'venv', 'bin', 'python')


def has(py, module):
    return subprocess.run([py, '-c', f'import {module}'], capture_output=True).returncode == 0


def _complete(profile, base):
    py = venv_python(base)
    if not os.path.exists(py) or not has(py, PROFILES[profile]['check']):
        return False
    models = os.path.join(base, 'models')
    return not PROFILES[profile].get('models') or (os.path.isdir(models) and len(os.listdir(models)) > 1)


def find_python(profile, base=None, legacy=()):
    """Python of the venv for `profile`, or None when none is set up: `base` when given (a folder the user chose),
    else the shared one, else the first existing `legacy` one."""
    for b in ([base] if base else [env_dir(profile), *legacy]):
        py = venv_python(b)
        if os.path.exists(py):
            return py
    return None


def base_of(py):
    """The env folder of a venv python (…/<base>/venv/bin/python -> <base>)."""
    return os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(py))))


def models_dir():
    """Where the EasyOCR models are: next to the venv this Python runs in (OCR runs inside the ocr venv), else in the
    shared ocr folder."""
    here = os.path.join(os.path.dirname(sys.prefix), 'models')
    return here if os.path.isdir(here) else os.path.join(env_dir('ocr'), 'models')


def pip(py, *args):
    subprocess.run([py, '-m', 'pip', 'install', '-q', *args], check=True)


def setup(profile, base=None, legacy=()):
    """Create / complete the venv of `profile` and return its python. `base`: build there instead of the shared folder.
    Without `base`, a complete `legacy` venv is returned as it is while the shared one does not exist."""
    if profile not in PROFILES:
        raise SystemExit(f'usage: docread_env.py {"|".join(PROFILES)}')
    if not base:
        base = env_dir(profile)
        if not os.path.exists(venv_python(base)):
            for old in legacy:
                if _complete(profile, old):
                    print(f'using the existing venv {old} (the shared one would be {base})', file=sys.stderr)
                    return venv_python(old)
    py = venv_python(base)
    try:
        os.makedirs(base, exist_ok=True)
        with open(os.path.join(base, 'requirements.txt'), 'w', encoding='utf-8') as f:
            f.write(requirements(profile))
    except OSError as e:
        raise SystemExit(writable_hint([(base, e.strerror)]) + '\nOr set DOCREAD_HOME to a folder that survives restarts.')
    if not os.path.exists(py):
        venv.EnvBuilder(with_pip=True).create(os.path.join(base, 'venv'))
    spec = PROFILES[profile]
    if not has(py, spec['check']):
        for step in spec['steps']:
            pip(py, *step)
    if spec.get('models'):
        models = os.path.join(base, 'models')
        os.makedirs(os.path.join(models, 'user'), exist_ok=True)
        code = ('import json, sys, easyocr\n'
                'for langs in json.loads(sys.argv[2]):\n'
                '    easyocr.Reader(langs, gpu=False, model_storage_directory=sys.argv[1],\n'
                '                   user_network_directory=sys.argv[1] + "/user", verbose=False)\n'
                'print("easyocr ready:", sys.argv[1])\n')
        subprocess.run([py, '-c', code, models, json.dumps(OCR_MODEL_LANGS)], check=True)
    return py


def main(argv=None, base=None, legacy=()):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 1 or argv[0] not in PROFILES:
        raise SystemExit(f'usage: docread_env.py {"|".join(PROFILES)}')
    print(setup(argv[0], base=base, legacy=legacy))


if __name__ == '__main__':
    main()
