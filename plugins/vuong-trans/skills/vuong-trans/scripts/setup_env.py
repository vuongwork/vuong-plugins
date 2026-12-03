"""One-time setup of a private venv (nothing is installed into the user's own Python). Works on Linux, macOS, Windows.

Usage:  python3 setup_env.py pdf    venv with PyMuPDF                      hosts: pypi.org, files.pythonhosted.org
        python3 setup_env.py ocr    venv with CPU torch + easyocr, and the OCR models for ja+en and vi+en
                                    hosts: pypi.org, files.pythonhosted.org, download.pytorch.org,
                                    download-r2.pytorch.org, github.com, objects/release-assets.githubusercontent.com
The LAST line printed is the venv's python: use it as $PY (pdf) / $OCRPY (ocr).
Folder: ~/.vuong-docread/env/<hash of the requirements> ($DOCREAD_HOME instead of ~/.vuong-docread), shared with the
other plugins that read documents (_shared/docread_env.py does the work). A complete venv made by an older vuong-trans
in ~/.vuong-trans/env/<kind> is used as it is (no second download). $VTRANS_HOME/<kind> (or $VTRANS_OCR for ocr)
still puts the venv in a folder of your choice.
Re-running is cheap: an existing venv / installed packages / downloaded models are reused.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import env_folder, vt_home
import docread_env


def main():
    if len(sys.argv) != 2 or sys.argv[1] not in ('pdf', 'ocr'):
        raise SystemExit('usage: setup_env.py pdf|ocr')
    kind = sys.argv[1]
    docread_env.main([kind], base=env_folder(kind), legacy=[vt_home(kind)])


if __name__ == '__main__':
    main()
