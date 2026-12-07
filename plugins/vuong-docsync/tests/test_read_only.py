"""Only one machine syncs and pushes a mirror. When it is the GitLab runner ("push": "ci" in docsync.json), and on a
team member's machine (no client_id), `docs sync` / `docs push` are not offered: the overview's button pulls what the
runner pushed (`docs pull`) and there is no Push button (DESIGN.md §4, 07/12/2026)."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
import urllib.request
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from unittest import mock
from urllib.error import HTTPError

from docsync import cli
from docsync.mirror import git, init
from docsync.overview import Job, make_server
from docsync.settings import read_only


def commit(repo: Path, name: str, version: bool) -> None:
    (repo / name).write_text(name, encoding="utf-8")
    git(repo, "add", name)
    msg = f"DD/{name} v1.0 by t\n\nSource-Version: 1.0" if version else f"docsync: seen {name}"
    git(repo, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", msg)


class TestReadOnly(unittest.TestCase):
    def test_who_only_reads(self):
        with mock.patch.dict(os.environ, {"DOCSYNC_CLIENT_ID": ""}):
            self.assertFalse(read_only({"client_id": "x"}))                 # the sync machine of a project without runner
            self.assertTrue(read_only({"client_id": "x", "push": "ci"}))    # the runner pushes
            self.assertTrue(read_only({}))                                  # a team member


class Shared(unittest.TestCase):
    """A shared mirror (bare), the runner's copy that pushes, and this machine's copy."""

    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.t)
        subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(self.t / "shared.git")], check=True)
        self.runner, self.here = self.t / "runner", self.t / "here"
        init(self.runner)
        git(self.runner, "remote", "add", "origin", str(self.t / "shared.git"))
        git(self.runner, "push", "-q", "-u", "origin", "main")
        git(self.t, "clone", "-q", str(self.t / "shared.git"), "here")
        self.cfg = self.t / "cfg"
        self.cfg.mkdir()
        (self.cfg / "docsync.json").write_text(json.dumps({"client_id": "x", "push": "ci", "mirror": str(self.here)}))

    def runner_pushes(self) -> None:
        commit(self.runner, "A.xlsx", True)
        commit(self.runner, "seen", False)                                 # bookkeeping: not a version
        git(self.runner, "push", "-q")

    def docs(self, *argv: str) -> str:
        out, cwd = StringIO(), os.getcwd()
        os.chdir(self.cfg)
        try:
            with redirect_stdout(out), mock.patch.dict(os.environ, {"DOCSYNC_MIRROR": str(self.here)}):
                cli.COMMANDS[argv[0]](*argv[1:])
        finally:
            os.chdir(cwd)
        return out.getvalue()


class TestCommands(Shared):
    def test_sync_and_push_are_refused_when_the_runner_pushes(self):
        for cmd in ("sync", "push"):
            with self.assertRaises(SystemExit) as e:
                self.docs(cmd)
            self.assertIn("docs pull", str(e.exception))

    def test_pull_counts_versions_not_commits(self):
        self.assertIn("up to date: no new version", self.docs("pull"))
        self.runner_pushes()
        self.assertIn("1 new version(s) pulled", self.docs("pull"))
        self.assertEqual(git(self.here, "rev-parse", "HEAD"), git(self.runner, "rev-parse", "HEAD"))

    def test_pull_needs_a_shared_copy(self):
        init(self.t / "alone")
        with self.assertRaises(SystemExit) as e, mock.patch.dict(os.environ, {"DOCSYNC_MIRROR": str(self.t / "alone")}):
            cli.cmd_pull()
        self.assertIn("no shared copy", str(e.exception))


class TestButton(Shared):
    def test_read_only_page_pulls_and_never_pushes(self):
        self.runner_pushes()
        srv = make_server(self.here, actions=self.cfg)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base_url = f"http://127.0.0.1:{srv.server_address[1]}"
        post = lambda kind, token: urllib.request.urlopen(urllib.request.Request(          # noqa: E731
            f"{base_url}/api/{kind}", data=b"", method="POST", headers={"X-Docsync": token}))
        try:
            page = urllib.request.urlopen(base_url + "/").read().decode()
            token = json.loads(page.split("const DSY_TOKEN=", 1)[1].split(";", 1)[0])
            self.assertIn("DSY_PULL=true", page)
            for kind in ("sync", "push"):
                with self.assertRaises(HTTPError) as e:
                    post(kind, token)
                self.assertEqual(e.exception.code, 404)
            self.assertEqual(post("pull", token).status, 200)
            for _ in range(100):
                st = json.loads(urllib.request.urlopen(base_url + "/api/job").read())
                if not st["running"]:
                    break
                time.sleep(0.1)
            self.assertEqual((st["mode"], st["kind"], st["code"], st["ahead"]), ("pull", "pull", 0, None))
            self.assertIn("1 new version(s) pulled", "\n".join(st["lines"]))
        finally:
            srv.shutdown()
            srv.server_close()

    def test_sync_machine_keeps_sync_and_push(self):
        (self.cfg / "docsync.json").write_text(json.dumps({"client_id": "x", "mirror": str(self.here)}))
        with mock.patch.dict(os.environ, {"DOCSYNC_CLIENT_ID": ""}):
            job = Job(self.cfg, self.here)
        self.assertEqual((job.read_only, job.kinds, job.state()["mode"]), (False, ("sync", "push"), "sync"))


if __name__ == "__main__":
    unittest.main()
