"""One-time setup of the private venv (nothing goes into the user's own Python). Linux, macOS, Windows.

Usage:  python3 setup_env.py          venv with openpyxl + PyMuPDF              hosts: pypi.org, files.pythonhosted.org
        python3 setup_env.py --face   also opencv-python-headless 4.x: offline face detection in triage.py (optional)
The LAST line printed is the venv's python: use it as $PY for every other script.
Folder: $VINTAKE_HOME, else <system temp>/vintake. Re-running reuses what is installed.
"""
import os, subprocess, sys, venv
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import intake_home, venv_python


def has(py, module):
    return subprocess.run([py, '-c', f'import {module}'], capture_output=True).returncode == 0


def pip(py, *args):
    subprocess.run([py, '-m', 'pip', 'install', '-q', *args], check=True)


def main():
    base = intake_home()
    py = venv_python(base)
    if not os.path.exists(py):
        venv.EnvBuilder(with_pip=True).create(os.path.join(base, 'venv'))
    for mod, pkg in (('openpyxl', 'openpyxl'), ('pymupdf', 'pymupdf')):
        if not has(py, mod):
            pip(py, pkg)
    # OpenCV 5 moved the Haar cascade classifier out of the main package, so pin 4.x
    if '--face' in sys.argv[1:] and not has(py, 'cv2; cv2.CascadeClassifier'):
        pip(py, 'opencv-python-headless<5')
    print(py)


if __name__ == '__main__':
    main()
