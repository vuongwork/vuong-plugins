"""Git mirror of the document library.

One commit per source version (author/date from SharePoint/OneDrive). Layout:

  README.md, CLAUDE.md           how to read the mirror (people / AI)
  CHANGELOG.md                   every change, newest first
  <folder>/<document>/
      source.xlsx                that version, its parts byte for byte, zip without compression (store.py);
                                 CHANGES.md gives the original file's size and sha256
      CHANGES.md                 what this version changed
      _coverage.txt              what was / was not converted
      cells/<sheet>.txt          one cell per line  -> git blame per cell
      view/<sheet>.md            readable rows      -> AI / people
      assets/                    images, unchanged; charts as pictures cut from render.pdf (not committed)
  <folder>/<document>.docx|.pdf|.drawio/     a Word / PDF / draw.io document (kinds.py)
      source.docx|.pdf|.drawio   that version (.docx: without zip compression, as source.xlsx)
      content.md                 its text, per part / page / diagram page -> diff, blame, AI
      CHANGES.md
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import time
from datetime import datetime, timezone
from pathlib import Path

from . import kinds, store
from .convert import convert
from . import sheetcache
from .diff import compare

TEMPLATES = Path(__file__).resolve().parent / "templates"


def git(repo: Path, *args: str, env: dict | None = None, check: bool = True) -> str:
    r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True,
                       encoding="utf-8", env=env)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout


def catch_up(repo: Path) -> str | None:
    """Before a sync or a push: bring the mirror up to the shared one (fast-forward only), so a machine whose copy fell
    behind does not mirror again the versions another machine pushed. -> a line for the log, or None (nothing done:
    no repo, no remote branch, up to date, or only local commits not pushed yet). Histories that split stop the run:
    only one machine should push the mirror, and a person has to choose which commits stay."""
    if not (repo / ".git").exists() or not git(repo, "rev-parse", "--abbrev-ref", "@{u}", check=False).strip():
        return None
    try:
        git(repo, "fetch", "-q")
    except RuntimeError as e:
        return f"  ⚠ could not reach the shared mirror, syncing from this copy: {str(e).splitlines()[-1]}"
    behind = int(git(repo, "rev-list", "--count", "HEAD..@{u}").strip() or 0)
    ahead = int(git(repo, "rev-list", "--count", "@{u}..HEAD").strip() or 0)
    if behind and ahead:
        raise SystemExit(
            f"The mirror {repo} and the shared mirror have split: {ahead} commit(s) here are not shared, and "
            f"{behind} shared commit(s) are not here. Only one machine should push the mirror. See both sides with\n"
            f"  git -C \"{repo}\" log --oneline --left-right HEAD...@{{u}}\n"
            f"then keep one (usually the shared one: git -C \"{repo}\" reset --hard @{{u}}) and run again.")
    if behind:
        git(repo, "merge", "-q", "--ff-only", "@{u}")
        return f"  pulled {behind} commit(s) from the shared mirror"
    return None


def init(repo: Path) -> None:
    repo.mkdir(parents=True, exist_ok=True)
    if (repo / ".git").exists():
        return
    git(repo, "init", "-q", "-b", "main")
    git(repo, "config", "core.quotepath", "false")
    for name in ("README.md", "CLAUDE.md"):
        shutil.copy(TEMPLATES / name, repo / name)
    (repo / "CHANGELOG.md").write_text("# Changelog\n\n<!-- newest first -->\n", encoding="utf-8")
    (repo / ".gitattributes").write_text("*.xlsx binary\n*.pdf binary\n", encoding="utf-8")
    git(repo, "add", "-A")
    _commit(repo, "docsync: initialise mirror", "docsync", "docsync@localhost",
            datetime.now(timezone.utc).isoformat())


def read_blob(repo: Path, rev: str, path: str) -> bytes | None:
    """A file of a commit, or None. Not 'git show rev:path': with some names (a leading '[') it prints
    something else instead of failing."""
    out = subprocess.run(["git", "-C", str(repo), "ls-tree", "-z", rev, "--", path], capture_output=True).stdout
    if not out:
        return None
    meta = out.split(b"\t", 1)[0].split()
    if len(meta) < 3 or meta[1] != b"blob":
        return None
    r = subprocess.run(["git", "-C", str(repo), "cat-file", "blob", meta[2].decode()], capture_output=True)
    return r.stdout if r.returncode == 0 else None


def version_key(doc: str, version_id: str, modified: str) -> str:
    """The current version on SharePoint/OneDrive keeps its id while it is still
    being edited, so the id alone is not enough: include the save time."""
    return f"{doc}@{version_id}@{modified}"


SEEN = ".docsync-seen"      # source versions looked at and not mirrored: same content as one mirrored, or older


def mirrored_versions(repo: Path) -> set[str]:
    if not (repo / ".git").exists():
        return set()
    out = git(repo, "log", "--format=%(trailers:key=Source-Version,valueonly)", check=False)
    seen = (repo / SEEN).read_text(encoding="utf-8") if (repo / SEEN).is_file() else ""
    return {line.strip() for line in (out + "\n" + seen).splitlines() if line.strip()}


def record_seen(repo: Path, keys: list[str], run: str) -> None:
    """Keep the versions a sync skipped, so the next sync and docs status do not take them for new ones.
    One bookkeeping commit; it touches no document, so no document's history shows it."""
    if not keys:
        return
    with open(repo / SEEN, "a", encoding="utf-8") as f:
        f.write("".join(k + "\n" for k in keys))
    git(repo, "add", SEEN)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    _commit(repo, f"docsync: {len(keys)} source version(s) already mirrored or older, not mirrored again\n\n"
                  f"Sync-Run: {run}", "docsync", "docsync@localhost", now)


def blob_id(data: bytes) -> str:
    """The id git gives these bytes (git hash-object), computed here: no process per file."""
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def blob_ids(data: bytes, kind: str) -> list[str]:
    """The blob ids this file has in the mirror: as committed now (store.py: an Office file without zip
    compression) and as committed by older versions of docsync (the file's own bytes)."""
    kept = store.for_mirror(data, kind)
    return list(dict.fromkeys((blob_id(kept), blob_id(data))))


def doc_history(repo: Path, doc: str) -> tuple[set[str], str]:
    """(blob ids of every mirrored version of the document, author date of its newest version, ISO)."""
    path = f"{doc}/{kinds.source_name(doc)}"
    out = git(repo, "log", "--format=%H %aI", "--", path, check=False).split("\n")
    rows = [l.split(" ", 1) for l in out if l.strip()]
    blobs = {git(repo, "rev-parse", f"{c}:{path}", check=False).strip() for c, _ in rows}
    return {b for b in blobs if b}, (rows[0][1] if rows else "")


def _commit(repo: Path, msg: str, name: str, email: str, date: str) -> None:
    env = {**os.environ, "GIT_AUTHOR_NAME": name, "GIT_AUTHOR_EMAIL": email, "GIT_AUTHOR_DATE": date,
           "GIT_COMMITTER_NAME": "docsync", "GIT_COMMITTER_EMAIL": "docsync@localhost",
           "GIT_COMMITTER_DATE": date}
    git(repo, "commit", "-q", "--allow-empty", "-m", msg, env=env)


def _summary(diff_text: str, text: bool = False) -> str:
    sheets = list(dict.fromkeys(l[3:].split(" · ")[0].rstrip(" @") for l in diff_text.splitlines()
                                if l.startswith("@@ ")))
    if diff_text.startswith("(no content changes)"):
        return "no content changes"
    what = "part(s)" if text else "sheet(s)"
    return f"{len(sheets)} {what} changed: " + ", ".join(sheets[:6]) + ("…" if len(sheets) > 6 else "")


class Progress:
    """One line per item, like a package install: [ 12/422]  3%  <what>  (8.2s, ~57m left)."""

    def __init__(self, total: int):
        self.total, self.k, self.t0 = total, 0, time.time()
        # one sync run: its commits carry "Sync-Run: <start time>", so a run can be shown as one batch
        self.run = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        self.skipped: list[str] = []            # could not be read
        self.failed: list[str] = []             # could not be fetched from SharePoint

    def line(self, text: str) -> None:
        self.k += 1
        spent = time.time() - self.t0
        left = spent / self.k * (self.total - self.k)
        eta = f"~{left / 60:.0f}m left" if left >= 90 else f"~{left:.0f}s left" if self.k < self.total else "done"
        w = len(str(self.total))
        print(f"  [{self.k:>{w}}/{self.total}] {self.k * 100 // max(self.total, 1):>3}%  {text}  ({eta})", flush=True)

    def commit(self, *args, **kw) -> bool:
        """commit_version; a file that cannot be read is skipped (the mirror is left as it was), not fatal."""
        try:
            self.line("+ " + commit_version(*args, **kw))
            return True
        except Exception as e:                      # one bad file must not stop the whole folder
            doc = args[1] if len(args) > 1 else "?"
            self.line(f"! skipped {doc}: {type(e).__name__}: {str(e)[:100]}")
            self.skipped.append(doc)
            return False

    def fetch_failed(self, doc: str, what: str, e: Exception, waiting: int = 0) -> None:
        self.total -= waiting
        self.line(f"! {doc}: could not fetch {what}, tried again at the next sync: {str(e)[:200]}")
        self.failed.append(doc)

    def wait(self, doc: str, key: str, waiting: int) -> None:
        """After a version that could not be read: the document stays there until it can, or a person gives it up."""
        self.total -= waiting
        print(f"    {waiting} newer version(s) of {doc} wait for it; tried again at the next sync. To give it up for "
              f"good, add this line to {SEEN} in the mirror and commit:\n    {key}", flush=True)

    def end(self) -> None:
        if self.failed:
            print(f"  ! {len(self.failed)} document(s) not fetched: {', '.join(self.failed[:5])}"
                  f"{' …' if len(self.failed) > 5 else ''}")
        if self.skipped:
            print(f"  ! {len(self.skipped)} file(s) skipped (not readable as .xlsx: password, damaged, "
                  f"or another format): {', '.join(self.skipped[:5])}{' …' if len(self.skipped) > 5 else ''}")


def commit_version(repo: Path, doc: str, xlsx: Path, meta: dict, source_url: str = "",
                   render_pdf: bytes | None = None) -> str:
    """Convert one downloaded version into the mirror and commit it. Returns a one-line summary."""
    try:
        return _commit_version(repo, doc, xlsx, meta, source_url, render_pdf)
    except Exception:
        # leave the mirror exactly as it was at the last commit
        git(repo, "checkout", "--", ".", check=False)
        git(repo, "clean", "-fdq", "--", doc, check=False)
        raise


def _convert_text(repo: Path, doc: str, path: Path, kind: str) -> tuple[str, str, str]:
    """A Word / PDF / draw.io version: source + content.md. -> (diff text, summary, converter line)."""
    doc_dir = repo / doc
    old_md = read_blob(repo, "HEAD", f"{doc}/{kinds.CONTENT}")
    old_src = read_blob(repo, "HEAD", f"{doc}/{kinds.source_name(doc)}")
    secs = kinds.sections(path, kind)
    doc_dir.mkdir(parents=True, exist_ok=True)
    for child in doc_dir.iterdir():
        shutil.rmtree(child) if child.is_dir() else child.unlink()
    (doc_dir / kinds.source_name(doc)).write_bytes(store.for_mirror(path.read_bytes(), kind))
    (doc_dir / kinds.CONTENT).write_text(kinds.to_markdown(secs), encoding="utf-8")
    for name, data in kinds.assets(path, kind).items():      # Word pictures, byte-for-byte (as Excel's)
        (doc_dir / name).parent.mkdir(parents=True, exist_ok=True)
        (doc_dir / name).write_bytes(data)
    old = (kinds.read_bytes(old_src, kind)[0] if old_src is not None else
           kinds.from_markdown(old_md.decode("utf-8")) if old_md is not None else None)
    diff_text = kinds.compare_text(old, secs)
    summary = "first version" if old is None else _summary(diff_text, text=True)
    lines = sum(len(x) for _, x in secs)
    return diff_text, summary, f"{kinds.TEXT[kind]}: {len(secs)} part(s), {lines} line(s) of text in {kinds.CONTENT}"


def _commit_version(repo: Path, doc: str, xlsx: Path, meta: dict, source_url: str,
                    render_pdf: bytes | None) -> str:
    kind = kinds.text_kind(doc)
    if kind:
        diff_text, summary, coverage_head = _convert_text(repo, doc, xlsx, kind)
        meta = {**meta, "original": store.original_line(xlsx.read_bytes())}
        return _record(repo, doc, meta, source_url, diff_text, summary, coverage_head, 0)
    doc_dir = repo / doc
    # previous version comes from git, not from the working folder
    prev_copy = None
    blob = read_blob(repo, "HEAD", f"{doc}/source.xlsx")
    if blob:
        prev_copy = repo / ".git" / "docsync_prev.xlsx"
        prev_copy.write_bytes(blob)

    # render.pdf is used, not committed: a new PDF per version would grow the mirror by its whole size each time.
    # The charts cut from it stay, as pictures in assets/ (docs view shows those).
    pdf_path = None
    if render_pdf:
        pdf_path = repo / ".git" / "docsync_render.pdf"
        pdf_path.write_bytes(render_pdf)
    data = xlsx.read_bytes()
    kept = store.for_mirror(data, ".xlsx")      # by the document, not the downloaded file's name
    try:
        sheets = convert(xlsx, doc_dir, pdf_path)
        if not render_pdf:      # the same sheets the comparison (and the next sync, and docs view) need
            sheetcache.put(data, sheets)
    finally:
        if pdf_path:
            pdf_path.unlink(missing_ok=True)
    (doc_dir / "render.pdf").unlink(missing_ok=True)       # a mirror made before: the PDF leaves from now on
    (doc_dir / "source.xlsx").write_bytes(kept)
    if not render_pdf and kept is not data:   # docs view and the next sync read the committed (uncompressed) bytes
        sheetcache.put(kept, sheets)
    meta = {**meta, "original": store.original_line(data)}
    warn = sum(len(s.warnings) for s in sheets)
    coverage_head = (doc_dir / "_coverage.txt").read_text(encoding="utf-8").splitlines()[3]

    # The visual report is not committed: `docs view` builds it on demand from the two source.xlsx (C2).
    (doc_dir / "CHANGES.html").unlink(missing_ok=True)
    if prev_copy:
        diff_text = compare(prev_copy, xlsx)[0]
        prev_copy.unlink()
    else:
        diff_text = "(first version in the mirror)"
    summary = _summary(diff_text) if prev_copy else "first version"
    return _record(repo, doc, meta, source_url, diff_text, summary, coverage_head, warn)


def _record(repo: Path, doc: str, meta: dict, source_url: str, diff_text: str, summary: str,
            coverage_head: str, warn: int) -> str:
    """CHANGES.md, the CHANGELOG entry and the commit of one version (every kind)."""
    author, when, vid = meta["author"], meta["modified"], meta["version_id"]
    doc_dir = repo / doc
    header = (f"## {doc} — v{vid}\n\n"
              f"- **By:** {author}" + (f" ({meta['author_note']})" if meta.get("author_note") else "") + f"\n- **When:** {when}\n"
              f"- **Converter:** {coverage_head}" + (f" ({warn} warning(s), see `_coverage.txt`)" if warn else "") + "\n"
              + (f"- **Note:** {meta['note']}\n" if meta.get("note") else "")
              + "".join(f"- **Warning:** {w}\n" for w in meta.get("warnings", []))
              + (f"- **Open original:** {source_url}\n" if source_url else "")
              + (f"- **Original file:** {meta['original']}\n" if meta.get("original") else "")
              + f"- **Summary:** {summary}\n"
              + f"- **Visual report:** `docs view \"{doc}\" {vid}` (built on demand)\n"
              + f"\n```diff\n{diff_text}\n```\n")
    (doc_dir / "CHANGES.md").write_text(header, encoding="utf-8")

    log = repo / "CHANGELOG.md"
    text = log.read_text(encoding="utf-8")
    marker = "<!-- newest first -->\n"
    log.write_text(text.replace(marker, marker + "\n" + header + "\n---\n", 1), encoding="utf-8")

    git(repo, "add", "-A", "--", f":(literal){doc}", "CHANGELOG.md")   # only what this version touched
    email = meta.get("email") or f"{meta.get('user_id') or 'unknown'}@users.docsync.invalid"
    key = meta.get("source_key") or version_key(doc, vid, when)
    run = f"Sync-Run: {meta['sync_run']}\n" if meta.get("sync_run") else ""
    _commit(repo, f"{doc} v{vid} by {author}: {summary}\n\nSource-Version: {key}\n{run}",
            author, email, when)
    return f"{doc} v{vid} ({author}, {when}): {summary}"
