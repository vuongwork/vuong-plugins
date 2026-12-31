"""What a failure may and may not do (31/12/2026): a file that cannot be downloaded must not stop the others or the
push; a version that failed must not be lost because a newer one went in; `docs status` must not say "up to date"
when the shared mirror could not be reached."""
from __future__ import annotations

import json
import os
import shutil
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest import mock

from docsync import cli
from docsync.mirror import SEEN, git, init
from tests.sample import save
from tests.scenarios import base
from tests.test_read_only import Shared

A, B = "DD/(A01) First", "DD/(B01) Second"


class ManyFiles:
    """SharePoint with several files; files: {document: [(number, save time, bytes)]}, oldest first."""
    files: dict = {}
    broken: set = set()          # (document, version) that cannot be downloaded; (document, None): no version list

    def list_files(self, folder):
        return [(f"{d}.xlsx", {"id": d, "webUrl": ""}) for d in sorted(self.files)]

    def list_versions(self, item_id):
        if (item_id, None) in self.broken:
            raise RuntimeError("GET versions -> 500")
        return [{"id": n, "lastModifiedDateTime": t, "lastModifiedBy": {"user": {"displayName": "alice"}}}
                for n, t, _ in self.files[item_id]]

    def download_version(self, item_id, vid, current=False):
        if (item_id, vid) in self.broken:
            raise RuntimeError("GET content -> 500")
        return next(d for n, _, d in self.files[item_id] if n == vid)

    def download_pdf(self, item_id):
        raise RuntimeError("no pdf in tests")


class TestSyncFailures(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.t)
        self.repo = self.t / "mirror"
        init(self.repo)
        rows, v = base(20, seed=1), []
        for i in range(3):
            rows[3 + i][3] = f"edit {i}"
            v.append(save(self.t / "src", A, rows, "alice").read_bytes())
        ManyFiles.files = {A: [(f"{i + 1}.0", f"2026-12-0{i + 1}T10:00:00Z", v[i]) for i in range(3)],
                           B: [("1.0", "2026-12-04T10:00:00Z", v[0])]}
        ManyFiles.broken = set()
        cfg = {"mirror": self.repo, "folder": "Docs", "cache": self.t / "cache"}
        for p in (mock.patch.object(cli, "config", return_value=cfg), mock.patch("docsync.graph.Graph", ManyFiles),
                  mock.patch.object(cli, "_only_the_runner_pushes")):
            p.start()
            self.addCleanup(p.stop)

    def sync(self, *args) -> tuple[str, object]:
        """-> (output, exit code / message, None = success)"""
        out, code = StringIO(), None
        with redirect_stdout(out):
            try:
                cli.cmd_sync(*args)
            except SystemExit as e:
                code = e.code
        return out.getvalue(), code

    def versions(self, doc):
        out = git(self.repo, "log", "--reverse", "--format=%s", "--", f":(literal){doc}/source.xlsx").splitlines()
        return [s.split(" by ")[0].rsplit(" v", 1)[1] for s in out]

    def test_failed_download_does_not_stop_the_other_files_or_the_push(self):
        for broken in ((A, "1.0"), (A, None)):
            with self.subTest(broken=broken), mock.patch.object(cli, "_push") as push:
                ManyFiles.broken = {broken}
                out, code = self.sync("--push")
                self.assertEqual(self.versions(B), ["1.0"])
                push.assert_called_once()
                self.assertIn(A, str(code))              # the job ends in error: somebody has to see it
                self.assertNotIn(f'docs view "{A}"', out)
        ManyFiles.broken = set()
        self.assertIsNone(self.sync()[1])
        self.assertEqual(self.versions(A), ["1.0", "2.0", "3.0"])

    def test_failed_download_in_the_middle_is_not_lost(self):
        ManyFiles.broken = {(A, "2.0")}
        self.sync()
        self.assertEqual(self.versions(A), ["1.0"])      # 3.0 waits for 2.0
        ManyFiles.broken = set()
        self.sync()
        self.assertEqual(self.versions(A), ["1.0", "2.0", "3.0"])

    def test_version_that_cannot_be_read_is_not_lost(self):
        good = ManyFiles.files[A][1]
        ManyFiles.files[A][1] = (*good[:2], b"not a zip at all")
        out, code = self.sync()
        self.assertEqual((self.versions(A), self.versions(B)), (["1.0"], ["1.0"]))
        self.assertIn(f"{A}@2.0@2026-12-02T10:00:00Z", out)      # the line that gives the version up
        self.assertFalse((self.repo / SEEN).exists())
        self.assertIsNone(code)                          # as before: an unreadable file is not a failed job
        ManyFiles.files[A][1] = good                     # a truncated download, say: fetched again, not from the cache
        self.sync()
        self.assertEqual(self.versions(A), ["1.0", "2.0", "3.0"])

    def test_a_version_given_up_by_hand_lets_the_newer_ones_in(self):
        ManyFiles.files[A][1] = (*ManyFiles.files[A][1][:2], b"not a zip at all")
        self.sync()
        (self.repo / SEEN).write_text(f"{A}@2.0@2026-12-02T10:00:00Z\n", encoding="utf-8")
        self.sync()
        self.assertEqual(self.versions(A), ["1.0", "3.0"])


class TestStatusOffline(Shared):
    def test_unreachable_shared_mirror_is_not_up_to_date(self):
        (self.cfg / "docsync.json").write_text(json.dumps({"mirror": str(self.here)}))      # a team member
        with mock.patch.dict(os.environ, {"DOCSYNC_CLIENT_ID": ""}):
            self.assertIn("✓ Up to date", self.docs("status"))
            shutil.rmtree(self.t / "shared.git")
            out = StringIO()
            with redirect_stdout(out), self.assertRaises(SystemExit) as e, \
                    mock.patch.dict(os.environ, {"DOCSYNC_MIRROR": str(self.here)}):
                cli.cmd_status()
        self.assertEqual(e.exception.code, 1)
        self.assertNotIn("✓", out.getvalue())
        self.assertIn("could not reach the shared mirror", out.getvalue())


if __name__ == "__main__":
    unittest.main()
