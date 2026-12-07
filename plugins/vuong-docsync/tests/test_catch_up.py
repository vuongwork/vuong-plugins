"""Before a sync or a push, the mirror catches up with the shared one (fast-forward), so a machine whose copy fell
behind does not mirror again versions another machine pushed already. Histories that split stop the run.

07/12/2026: the CI runner's copy was 13 commits behind (the versions had been pushed from another machine); its sync
would have made those versions a second time and its push would have been refused."""
from __future__ import annotations

import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from docsync.mirror import catch_up, git, init


def commit(repo: Path, name: str) -> None:
    (repo / name).write_text(name, encoding="utf-8")
    git(repo, "add", name)
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", name)


class TestCatchUp(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(self.t / "shared.git")], check=True)
        init(self.t / "a")
        git(self.t / "a", "remote", "add", "origin", str(self.t / "shared.git"))
        git(self.t / "a", "push", "-q", "-u", "origin", "main")
        git(self.t, "clone", "-q", str(self.t / "shared.git"), "b")
        self.a, self.b = self.t / "a", self.t / "b"

    def tearDown(self):
        shutil.rmtree(self.t)

    def test_behind_is_fast_forwarded(self):
        commit(self.b, "v2"); git(self.b, "push", "-q")
        msg = catch_up(self.a)
        self.assertIn("1 commit", msg)
        self.assertEqual(git(self.a, "rev-parse", "HEAD"), git(self.b, "rev-parse", "HEAD"))

    def test_up_to_date_or_only_ahead_changes_nothing(self):
        self.assertIsNone(catch_up(self.a))
        commit(self.a, "local")                                   # not pushed yet: the push that follows sends it
        head = git(self.a, "rev-parse", "HEAD")
        self.assertIsNone(catch_up(self.a))
        self.assertEqual(git(self.a, "rev-parse", "HEAD"), head)

    def test_split_histories_stop(self):
        commit(self.b, "there"); git(self.b, "push", "-q")
        commit(self.a, "here")
        with self.assertRaises(SystemExit) as e:
            catch_up(self.a)
        self.assertIn("split", str(e.exception))
        self.assertIn("1 commit(s) here", str(e.exception))

    def test_no_remote_or_no_repo_is_left_alone(self):
        self.assertIsNone(catch_up(self.t / "none"))
        init(self.t / "c")
        self.assertIsNone(catch_up(self.t / "c"))

    def test_remote_unreachable_warns_and_goes_on(self):
        shutil.rmtree(self.t / "shared.git")
        self.assertIn("could not reach", catch_up(self.a))


class TestSyncCatchesUp(unittest.TestCase):
    """The whole sync: a copy behind the shared mirror pulls first and does not mirror the shared version again."""

    def test_copy_behind_does_not_mirror_again(self):
        from contextlib import redirect_stdout
        from io import StringIO
        from unittest import mock

        from docsync import cli
        from tests import test_source as ts
        from tests.sample import save
        from tests.scenarios import base

        t = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, t)
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(t / "shared.git")], check=True)
        ts.FakeGraph.versions = [("1.0", "2026-12-07T01:00:00Z",
                                  save(t / "src", ts.DOC, base(20, seed=1), "alice").read_bytes())]

        def run(repo: Path, *args: str) -> str:
            cfg = {"mirror": repo, "folder": "Docs", "cache": t / "cache"}
            out = StringIO()
            with mock.patch.object(cli, "config", return_value=cfg), mock.patch("docsync.graph.Graph", ts.FakeGraph), \
                    redirect_stdout(out):
                cli._sync_once(args)
                if "--push" in args:
                    cli._push()
            return out.getvalue()

        init(t / "a")
        git(t / "a", "remote", "add", "origin", str(t / "shared.git"))
        git(t / "a", "push", "-q", "-u", "origin", "main")
        git(t, "clone", "-q", str(t / "shared.git"), "b")
        run(t / "a", "--push")                                       # machine A mirrors v1.0 and pushes
        out = run(t / "b", "--push")                                  # machine B's copy is behind
        self.assertIn("pulled 1 commit(s)", out)
        self.assertNotIn("first version", out)                       # nothing mirrored a second time
        self.assertEqual(git(t / "b", "log", "--format=%s", "--", f"{ts.DOC}/source.xlsx").count("v1.0"), 1)
        self.assertEqual(git(t / "b", "rev-parse", "HEAD"), git(t / "shared.git", "rev-parse", "main"))


if __name__ == "__main__":
    unittest.main()
