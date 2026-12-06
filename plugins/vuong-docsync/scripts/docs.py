"""Run docsync from the plugin:   python3 docs.py <command> [args]      (Windows: py -3 docs.py ...)

The first run makes a private venv, so nothing goes into the user's own Python:
  ~/.vuong-docsync/venv  (or $VUONG_DOCSYNC_HOME/venv)  with msal, requests, openpyxl, lxml, pypdfium2
  hosts: pypi.org, files.pythonhosted.org. Later runs reuse it.
The docsync code itself is the copy in docsync/ next to this file (made by tools/build_plugin.py).
"""
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DEPS = ["msal>=1.24", "requests>=2.31", "openpyxl>=3.1", "lxml>=5.0", "pypdfium2>=4.20"]


def _have_deps() -> bool:
    try:
        import lxml, msal, openpyxl, pypdfium2, requests  # noqa: F401,E401
        return True
    except ImportError:
        return False


def _venv_python(venv: Path) -> Path:
    return venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def main() -> None:
    if sys.version_info < (3, 10):
        sys.exit(f"docsync needs Python 3.10 or newer (this is {sys.version.split()[0]}).")
    if not _have_deps():
        if os.environ.get("VUONG_DOCSYNC_IN_VENV"):   # already inside our venv: finish an interrupted install
            subprocess.check_call([sys.executable, "-m", "pip", "install", "--quiet", *DEPS])
        else:
            home = Path(os.environ.get("VUONG_DOCSYNC_HOME") or Path.home() / ".vuong-docsync")
            py = _venv_python(home / "venv")
            if not py.exists():
                print(f"docsync: first run, installing msal, requests, openpyxl, lxml, pypdfium2 into {home / 'venv'} ...",
                      file=sys.stderr, flush=True)
                import venv
                venv.create(home / "venv", with_pip=True)
                subprocess.check_call([str(py), "-m", "pip", "install", "--quiet", "--disable-pip-version-check", *DEPS])
            env = dict(os.environ, VUONG_DOCSYNC_IN_VENV="1")
            sys.exit(subprocess.call([str(py), str(Path(__file__).resolve()), *sys.argv[1:]], env=env))
    sys.path.insert(0, str(HERE))
    from docsync.cli import main as docs
    docs(sys.argv[1:])


if __name__ == "__main__":
    main()
