"""Tests of docsync. Run from the plugin folder, one module at a time: python -m unittest tests.test_store
The package is scripts/docsync, as the installed plugin runs it: scripts/ goes first on sys.path."""
import sys
from pathlib import Path

SCRIPTS = str(Path(__file__).resolve().parent.parent / "scripts")
if SCRIPTS not in sys.path:
    sys.path.insert(0, SCRIPTS)
