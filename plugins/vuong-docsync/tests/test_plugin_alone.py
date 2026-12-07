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

    def test_package_version_is_the_plugin_version(self):
        """The CI server installs the tool with `pip install --upgrade git+…`: pip keeps what is installed while the
        package version stays the same, whatever the code (07/12/2026: the runner ran 0.2.1 after 0.2.4 was merged,
        pyproject said 0.1.0 all along). So every plugin version is also the package version."""
        import re
        root = SCRIPTS.parent
        plugin = json.loads((root / ".claude-plugin" / "plugin.json").read_text(encoding="utf-8"))["version"]
        package = re.search(r'^version = "([^"]+)"', (root / "pyproject.toml").read_text(encoding="utf-8"), re.M)[1]
        self.assertEqual(package, plugin)


if __name__ == "__main__":
    unittest.main()
