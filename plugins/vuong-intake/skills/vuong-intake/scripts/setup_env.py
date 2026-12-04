"""Step 0: check the folders this plugin writes, then the private venv (nothing goes into the user's own Python).
Linux, macOS, Windows.

Usage:  python3 setup_env.py          venv with PyMuPDF, openpyxl, python-pptx     hosts: pypi.org, files.pythonhosted.org
The LAST line printed is the venv's python: use it as $PY for read.py.

First it checks that ~/.vuong-docread ($DOCREAD_HOME) can be written (_shared/docread_common.check_writable). In a Claude
Code sandbox that is not set up it prints the one setting to add to ~/.claude/settings.json and goes on: the venv is
then built in <system temp>/vintake/<profile> instead (a restart may clear it; run this again then).
Folder: the shared venv of _shared/docread_env.py (~/.vuong-docread/env/<hash>, profile "read"; vuong-trans
uses the same folder for the same requirements), or $VINTAKE_HOME/<profile> when set. Re-running reuses what is
installed.
"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import fallback_home, intake_home
from docread_common import check_writable
import docread_env


def main():
    profile = 'read'
    base = intake_home()
    if not base and check_writable():                   # printed the sandbox setting; go on in the temp folder
        base = fallback_home()
        print(f'venv goes to {base} meanwhile (a restart may clear it)', file=sys.stderr)
    print(docread_env.setup(profile, base=os.path.join(base, profile) if base else None))


if __name__ == '__main__':
    main()
