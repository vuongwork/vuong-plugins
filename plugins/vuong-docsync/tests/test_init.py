"""docs init: the operator's setup, one numbered step at a time, from nothing to "All set".

A folder stands for SharePoint (tests.sample.FolderGraph) and a bare repo for the GitLab mirror repo; HOME is a temp folder,
so the deploy key made by --key never touches the real ~/.ssh.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from tests.test_docsync import make_xlsx

ROOT = Path(__file__).resolve().parent.parent


class TestInitFlow(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        (self.t / "op").mkdir(); (self.t / "home").mkdir()
        make_xlsx(self.t / "src" / "DD" / "A.xlsx"); make_xlsx(self.t / "src" / "DD" / "B.xlsx")
        subprocess.run(["git", "init", "-q", "--bare", str(self.t / "remote.git")], check=True)

    def tearDown(self):
        shutil.rmtree(self.t)

    def docs(self, *args) -> tuple[int, str]:
        env = {k: v for k, v in os.environ.items() if not k.startswith("DOCSYNC_")}
        env.update(HOME=str(self.t / "home"), DOCSYNC_HOME=str(self.t / "home"), PYTHONPATH=os.pathsep.join((str(ROOT), str(ROOT / "scripts"))))
        code = f"from tests.sample import run_docs_with; run_docs_with({str(self.t / 'src')!r}, *{list(args)!r})"
        p = subprocess.run([sys.executable, "-c", code],
                           cwd=self.t / "op", env=env, capture_output=True, text=True, stdin=subprocess.DEVNULL)
        return p.returncode, p.stdout + p.stderr

    def next_step(self, out: str) -> str:
        return next(line for line in out.splitlines() if "✗" in line)

    def test_from_nothing_to_all_set(self):
        rc, out = self.docs("init", "--client-id", "app-id", "--tenant", "tenant-id", "--folder", "DD")
        self.assertEqual(rc, 1)
        self.assertIn("3. ✓ SharePoint: signed in as tester, 2 Excel file(s)", out)
        self.assertIn("4. ✗ first sync", out)                    # the next step only, the rest listed
        self.assertIn("5. · mirror repo on GitLab", out)
        self.assertEqual(out.count("NEXT:"), 1)

        self.docs("sync")
        rc, out = self.docs("init")
        self.assertIn("5. ✗ mirror repo on GitLab", self.next_step(out))

        rc, out = self.docs("init", "--remote", str(self.t / "remote.git"))
        self.assertIn("6. ✗ deploy key", self.next_step(out))

        rc, out = self.docs("init", "--key")
        self.assertTrue((self.t / "home" / ".ssh" / "docsync_remote.pub").is_file())
        self.assertIn("7. ✓ the deploy key can write", out)
        self.assertIn("8. ✗ mirror pushed", self.next_step(out))

        self.docs("sync", "--push")
        rc, out = self.docs("init")
        self.assertEqual(rc, 0, out)
        self.assertIn("All set", out)
        self.assertIn("Protected branches", out)

    def test_reader_inside_a_clone(self):
        self.docs("init", "--client-id", "app-id", "--folder", "DD"); self.docs("sync")
        rc, out = subprocess.run([sys.executable, "-c", "from docsync.cli import main; main()", "init"],
                                 cwd=self.t / "op" / "mirror", capture_output=True, text=True,
                                 env={**{k: v for k, v in os.environ.items() if not k.startswith("DOCSYNC_")},
                                      "PYTHONPATH": os.pathsep.join((str(ROOT), str(ROOT / "scripts")))}, stdin=subprocess.DEVNULL).returncode, ""
        self.assertEqual(rc, 0)


if __name__ == "__main__":
    unittest.main()
