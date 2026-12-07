"""SharePoint versions: which are new, which were mirrored already (by number or by content), which are older.

A real document once had v4.0 mirrored twice: SharePoint gave the old version's save time one second apart, and the
second v4.0 landed after two versions from a local folder (vL5, vL6), undoing them. docsync syncs from
SharePoint only since 07/12/2026; mirrors made before may still hold versions from a local folder."""
from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest import mock

from docsync import cli
from docsync.mirror import blob_id, commit_version, git, init, mirrored_versions, version_key
from tests.sample import save
from tests.scenarios import base

DOC = "DD/(PAB001) Approval"


class FakeGraph:
    """SharePoint with one file; versions: [(number, save time, bytes)], oldest first."""
    versions: list = []

    def list_files(self, folder):
        return [(f"{DOC}.xlsx", {"id": "f1", "webUrl": ""})]

    def list_versions(self, item_id):
        return [{"id": n, "lastModifiedDateTime": t, "lastModifiedBy": {"user": {"displayName": "alice"}}}
                for n, t, _ in self.versions]

    def download_version(self, item_id, vid, current=False):
        return next(d for n, _, d in self.versions if n == vid)

    def download_pdf(self, item_id):
        raise RuntimeError("no pdf in tests")


class TestOneSource(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.repo, self.src = self.t / "mirror", self.t / "src"
        init(self.repo)
        self.rows = base(20, seed=1)
        self.v1 = save(self.src, DOC, self.rows, "alice").read_bytes()
        cfg = {"mirror": self.repo, "folder": "Docs", "cache": self.t / "cache"}
        self.patches = [mock.patch.object(cli, "config", return_value=cfg),
                        mock.patch("docsync.graph.Graph", FakeGraph)]
        for p in self.patches:
            p.start()

    def tearDown(self):
        for p in self.patches:
            p.stop()
        shutil.rmtree(self.t)

    def sync(self, *args):
        out = StringIO()
        with redirect_stdout(out):
            cli._sync_once(args)
        return out.getvalue()

    def versions(self):
        return git(self.repo, "log", "--format=%s", "--", f"{DOC}/source.xlsx").splitlines()

    def edit(self, row, text):
        self.rows[row][3] = text
        return save(self.src, DOC, self.rows, "alice").read_bytes()

    def test_versions_from_a_local_folder_are_known_by_content(self):
        """A mirror made before 07/12/2026 from a local folder: SharePoint's version with the same content is
        not mirrored again, the newer one is."""
        path = self.src / f"{DOC}.xlsx"
        when = "2026-12-05T10:00:00Z"
        commit_version(self.repo, DOC, path, {"author": "alice", "modified": when, "version_id": "L1",
                                              "source_key": version_key(DOC, "local-0123456789ab", when)})
        v2 = self.edit(3, "edited on SharePoint")
        FakeGraph.versions = [("1.0", "2026-12-05T10:00:01Z", self.v1), ("2.0", "2099-12-06T10:00:00Z", v2)]
        out = self.sync()
        self.assertIn("same content as a version already mirrored", out)
        self.assertEqual([s.split(" by ")[0] for s in self.versions()], [f"{DOC} v2.0", f"{DOC} vL1"])
        self.assertIn("up to date", self.sync())                       # 1.0 is not looked at again

    def test_unreadable_file_is_skipped_not_fatal(self):
        """One version that cannot be read: the others still go in, nothing half-written is left behind."""
        from tests.sample import mirror_folder
        (self.src / "[01] Broken.xlsx").write_bytes(b"not a zip at all")
        out = StringIO()
        with redirect_stdout(out):
            n, _ = mirror_folder(self.repo, self.src)
        self.assertEqual(n, 1)
        self.assertIn("! skipped [01] Broken", out.getvalue())
        self.assertEqual(git(self.repo, "status", "--porcelain"), "")

    def test_blob_id_is_git_hash_object(self):
        path = self.src / f"{DOC}.xlsx"
        want = subprocess.run(["git", "hash-object", str(path)], capture_output=True, text=True).stdout.strip()
        self.assertEqual(blob_id(path.read_bytes()), want)

    def test_old_version_with_a_shifted_save_time_is_not_new(self):
        v2 = self.edit(3, "two")
        FakeGraph.versions = [("1.0", "2026-12-05T15:33:03Z", self.v1), ("2.0", "2026-12-06T08:07:02Z", v2)]
        self.sync()
        FakeGraph.versions[0] = ("1.0", "2026-12-05T15:33:02Z", self.v1)   # one second apart, as Graph did
        v3 = self.edit(5, "three")
        FakeGraph.versions.append(("3.0", "2026-12-07T08:00:00Z", v3))
        self.sync()
        self.assertEqual([s.split(" by ")[0] for s in self.versions()],
                         [f"{DOC} v3.0", f"{DOC} v2.0", f"{DOC} v1.0"])

    def test_version_older_than_the_mirror_is_not_mirrored(self):
        v2 = self.edit(3, "two")
        FakeGraph.versions = [("2.0", "2026-12-06T10:00:00Z", v2)]
        self.sync()
        FakeGraph.versions = [("1.0", "2026-12-05T10:00:00Z", self.v1)] + FakeGraph.versions
        out = self.sync()
        self.assertIn("older than the newest version in the mirror", out)
        self.assertEqual(len(self.versions()), 1)
        self.assertIn(f"{DOC}@1.0@2026-12-05T10:00:00Z", mirrored_versions(self.repo))   # kept as looked at
        out = StringIO()
        with redirect_stdout(out):
            cli.cmd_status()
        last = next(x for x in out.getvalue().splitlines() if x.startswith("Last change:"))
        self.assertIn(f"{DOC} v2.0", last)              # the last version, not the bookkeeping commit


if __name__ == "__main__":
    unittest.main()
