"""The plugin runs on its own: with only scripts/ on sys.path (python -I, no editable install, no repo root), every
docsync module imports, from scripts/, the Word reader from its generated copy of shared/docread included."""
from __future__ import annotations

import json
import subprocess
import sys
import unittest
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent / "scripts"

PROBE = r"""
import importlib, json, pkgutil, sys
sys.path.insert(0, sys.argv[1])
import docsync
names = ["docsync"] + [m.name for m in pkgutil.walk_packages(docsync.__path__, "docsync.")]
names += ["docsync.docread._shared.docx_read"]       # a namespace folder (generated, no __init__): walk_packages skips it
where = {}
for n in names:
    m = importlib.import_module(n)
    where[n] = getattr(m, "__file__", None) or list(m.__path__)[0]
print(json.dumps(where))
"""


class TestPluginAlone(unittest.TestCase):
    def test_every_module_comes_from_scripts(self):
        r = subprocess.run([sys.executable, "-I", "-c", PROBE, str(SCRIPTS)], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        where = json.loads(r.stdout)
        for mod in ("docsync.kinds", "docsync.docread.docx_format", "docsync.docread.drawio_read"):
            self.assertIn(mod, where)                        # the Word / draw.io readers are in the plugin
        self.assertEqual({n: f for n, f in where.items() if not f.startswith(str(SCRIPTS))}, {})


if __name__ == "__main__":
    unittest.main()
