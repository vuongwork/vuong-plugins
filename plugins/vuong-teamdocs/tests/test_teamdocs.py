"""python3 -m unittest discover -s tests   (needs git and sh; no network)"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

S = Path(__file__).resolve().parent.parent / "scripts"
SH = os.environ.get("TEAMDOCS_SH") or shutil.which("sh")


class Base(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp(prefix="team docs "))
        self.addCleanup(shutil.rmtree, self.t, ignore_errors=True)
        self.home = self.t / "home"
        self.home.mkdir()
        self.vars = {**os.environ, "HOME": str(self.home), "GIT_CONFIG_NOSYSTEM": "1", "TEAMDOCS_NO_OPEN": "1",
                     "GIT_AUTHOR_NAME": "a", "GIT_AUTHOR_EMAIL": "a@x", "GIT_COMMITTER_NAME": "a", "GIT_COMMITTER_EMAIL": "a@x"}
        self.vars.pop("CLAUDE_PROJECT_DIR", None)
        self.up, self.root = self.t / "up", self.t / "root"
        self.git(self.t, "init", "-q", "-b", "main", str(self.up))
        self.commit("first")
        self.git(self.t, "clone", "-q", str(self.up), str(self.root / "docs"))
        self.docs = self.root / "docs"
        (self.root / ".teamdocs").write_text("docs=docs\n")

    def git(self, cwd, *a):
        return subprocess.run(["git", *a], cwd=cwd, env={**self.vars}, check=True, capture_output=True, text=True,
                              encoding="utf-8").stdout.strip()

    def commit(self, msg, name="f.md"):
        (self.up / name).write_text(msg, encoding="utf-8")
        self.git(self.up, "add", "-A")
        self.git(self.up, "commit", "-q", "-m", msg)

    def run_sh(self, script, *a, **extra):
        return subprocess.run([SH, (S / script).as_posix(), *a], cwd=self.t, env={**self.vars, **extra},
                              capture_output=True, text=True, encoding="utf-8", timeout=60)

    def sync(self, mode="start", at=None):
        r = self.run_sh("sync.sh", mode, CLAUDE_PROJECT_DIR=str(at or self.root))
        self.assertEqual(r.returncode, 0, r.stderr)
        return json.loads(r.stdout) if r.stdout.strip() else None

    def head(self, d):
        return self.git(d, "rev-parse", "HEAD")


class Sync(Base):
    def test_silent_outside(self):
        self.commit("new")
        self.assertIsNone(self.sync(at=self.home))
        self.assertNotEqual(self.head(self.docs), self.head(self.up))

    def test_pulls_and_reports(self):
        self.assertIsNone(self.sync())
        self.commit('ND-30 "giữ hàng" từ lúc đặt \\ hết')
        sub = self.root / "m" / "be"
        sub.mkdir(parents=True)
        o = self.sync(at=sub)
        self.assertEqual(self.head(self.docs), self.head(self.up))
        self.assertIn('ND-30 "giữ hàng" từ lúc đặt \\ hết', o["systemMessage"])
        self.assertEqual(o["hookSpecificOutput"]["hookEventName"], "SessionStart")
        self.assertIn("ND-30", o["hookSpecificOutput"]["additionalContext"])
        self.assertIsNone(self.sync())

    def test_session_inside_docs(self):
        self.commit("new")
        self.assertIsNotNone(self.sync(at=self.docs))

    def refused(self, word):
        old = self.head(self.docs)
        self.commit("new")
        o = self.sync()
        self.assertEqual(self.head(self.docs), old)
        self.assertIn(word, o["systemMessage"])

    def test_dirty(self):
        (self.docs / "f.md").write_text("mine")
        self.refused("đang sửa dở")
        self.assertEqual((self.docs / "f.md").read_text(), "mine")

    def test_other_branch(self):
        self.git(self.docs, "switch", "-q", "-c", "docs/x")
        self.refused("docs/x")

    def test_untracked_in_the_way(self):
        (self.docs / "g.md").write_text("mine")
        old = self.head(self.docs)
        self.commit("adds g", "g.md")
        self.assertIn("không tự cập nhật được", self.sync()["systemMessage"])
        self.assertEqual(self.head(self.docs), old)
        self.assertEqual((self.docs / "g.md").read_text(), "mine")

    def test_offline(self):
        self.up.rename(self.t / "gone")
        self.assertIn("Chưa kiểm tra được", self.sync()["systemMessage"])

    def test_prompt_throttled(self):
        self.sync()
        self.commit("new")
        self.assertIsNone(self.sync("prompt"))
        (self.docs / ".git" / "teamdocs-last").write_text("1000\n")
        o = self.sync("prompt")
        self.assertEqual(o["hookSpecificOutput"]["hookEventName"], "UserPromptSubmit")
        self.assertIsNone(self.sync("prompt"))

    def test_locked_by_other_session(self):
        self.commit("new")
        lock = self.docs / ".git" / "teamdocs-lock"
        lock.mkdir()
        self.assertIsNone(self.sync())
        os.utime(lock, (1000, 1000))
        self.assertIsNotNone(self.sync())
        self.assertFalse(lock.exists())


class Setup(Base):
    def test_urls(self):
        for u in ("https://git.example.com/a/b/docs", "https://git.example.com/a/b/docs/-/tree/main", "https://git.example.com/a/b/docs.git/",
                  "git@git.example.com:a/b/docs.git"):
            r = self.run_sh("setup.sh", "url", u)
            self.assertEqual(r.stdout.split(), ["git@git.example.com:a/b/docs.git", "git.example.com", "docs"], u)
        for u in ("--upload-pack=x", "https://-oProxyCommand=x/a/b", "git@h;id:a/b", "ext::sh -c id", "https://h/a/../b", ""):
            self.assertNotEqual(self.run_sh("setup.sh", "url", u).returncode, 0, u)

    def test_key(self):
        ssh = self.home / ".ssh"
        ssh.mkdir()
        (ssh / "config").write_bytes(b"Host other\n  User x")
        r = self.run_sh("setup.sh", "key", "git@git.example.com:a/docs.git")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("ssh-ed25519 ", r.stdout)
        key, conf = (ssh / "teamdocs_git.example.com").read_bytes(), (ssh / "config").read_bytes()
        self.assertTrue(conf.startswith(b"Host other\n  User x\n"))
        self.run_sh("setup.sh", "key", "git@git.example.com:a/docs.git")
        self.assertEqual(key, (ssh / "teamdocs_git.example.com").read_bytes())
        self.assertEqual(conf, (ssh / "config").read_bytes())

    def test_key_leaves_an_existing_entry(self):
        ssh = self.home / ".ssh"
        ssh.mkdir()
        mine = b"Host git.example.com\n  IdentityFile ~/.ssh/mine\n"
        (ssh / "config").write_bytes(mine)
        self.assertNotEqual(self.run_sh("setup.sh", "key", "git@git.example.com:a/docs.git").returncode, 0)
        self.assertEqual((ssh / "config").read_bytes(), mine)
        self.assertFalse((ssh / "teamdocs_git.example.com").exists())

    def test_clone(self):
        dst = self.t / "new root"
        for _ in range(2):
            r = self.run_sh("setup.sh", "clone", self.up.as_posix(), dst.as_posix())
            self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertEqual((dst / ".teamdocs").read_text(), "docs=up\n")
        self.assertFalse((dst / ".claude").exists())
        self.commit("new")
        self.assertIsNotNone(self.sync(at=dst))

    def test_clone_next_to_a_repo(self):
        repo = self.t / "work" / "app" / "fe"
        self.git(self.t, "init", "-q", str(repo))
        r = self.run_sh("setup.sh", "clone", self.up.as_posix(), (self.t / "work").as_posix())
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.commit("new")
        self.assertIsNotNone(self.sync(at=repo))
        self.assertEqual(self.git(repo, "status", "--porcelain"), "")

    def test_clone_keeps_what_is_there(self):
        dst = self.t / "other"
        dst.mkdir()
        self.git(self.t, "init", "-q", str(dst / "up"))
        self.assertNotEqual(self.run_sh("setup.sh", "clone", self.up.as_posix(), dst.as_posix()).returncode, 0)
        (dst / "up").rename(dst / "aside")
        r = self.run_sh("setup.sh", "clone", self.up.as_posix(), dst.as_posix())
        self.assertEqual(r.returncode, 0, r.stderr + r.stdout)
        self.assertTrue((dst / "aside" / ".git").exists())


if __name__ == "__main__":
    unittest.main()
