"""Git mirror of the document library.

One commit per source version (author/date from SharePoint/OneDrive). Layout:

  README.md, CLAUDE.md           how to read the mirror (people / AI)
  CHANGELOG.md                   every change, newest first
  <folder>/<document>/
      source.xlsx                byte-for-byte copy of that version (the authority)
      CHANGES.md                 what this version changed
      _coverage.txt              what was / was not converted
      cells/<sheet>.txt          one cell per line  -> git blame per cell
      view/<sheet>.md            readable rows      -> AI / people
      assets/                    images, unchanged
"""
from __future__ import annotations

import os
import shutil
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from .convert import convert
from .diff import compare
from .report import build_report

TEMPLATES = Path(__file__).resolve().parent / "templates"


def git(repo: Path, *args: str, env: dict | None = None, check: bool = True) -> str:
    r = subprocess.run(["git", "-C", str(repo), *args], capture_output=True, text=True,
                       encoding="utf-8", env=env)
    if check and r.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {r.stderr.strip()}")
    return r.stdout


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


def version_key(doc: str, version_id: str, modified: str) -> str:
    """The current version on SharePoint/OneDrive keeps its id while it is still
    being edited, so the id alone is not enough: include the save time."""
    return f"{doc}@{version_id}@{modified}"


def mirrored_versions(repo: Path) -> set[str]:
    if not (repo / ".git").exists():
        return set()
    out = git(repo, "log", "--format=%(trailers:key=Source-Version,valueonly)", check=False)
    return {line.strip() for line in out.splitlines() if line.strip()}


def _commit(repo: Path, msg: str, name: str, email: str, date: str) -> None:
    env = {**os.environ, "GIT_AUTHOR_NAME": name, "GIT_AUTHOR_EMAIL": email, "GIT_AUTHOR_DATE": date,
           "GIT_COMMITTER_NAME": "docsync", "GIT_COMMITTER_EMAIL": "docsync@localhost",
           "GIT_COMMITTER_DATE": date}
    git(repo, "commit", "-q", "--allow-empty", "-m", msg, env=env)


def _summary(diff_text: str) -> str:
    sheets = list(dict.fromkeys(l[3:].split(" · ")[0].rstrip(" @") for l in diff_text.splitlines()
                                if l.startswith("@@ ")))
    if diff_text.startswith("(no content changes)"):
        return "no content changes"
    return f"{len(sheets)} sheet(s) changed: " + ", ".join(sheets[:6]) + ("…" if len(sheets) > 6 else "")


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


def _commit_version(repo: Path, doc: str, xlsx: Path, meta: dict, source_url: str,
                    render_pdf: bytes | None) -> str:
    doc_dir = repo / doc
    # previous version comes from git, not from the working folder
    prev_copy = None
    blob = subprocess.run(["git", "-C", str(repo), "show", f"HEAD:{doc}/source.xlsx"], capture_output=True)
    if blob.returncode == 0:
        prev_copy = repo / ".git" / "docsync_prev.xlsx"
        prev_copy.write_bytes(blob.stdout)

    if render_pdf:
        doc_dir.mkdir(parents=True, exist_ok=True)
        (doc_dir / "render.pdf").write_bytes(render_pdf)
    sheets = convert(xlsx, doc_dir, doc_dir / "render.pdf" if render_pdf else None)
    shutil.copy(xlsx, doc_dir / "source.xlsx")
    warn = sum(len(s.warnings) for s in sheets)
    coverage_head = (doc_dir / "_coverage.txt").read_text(encoding="utf-8").splitlines()[3]

    author, when, vid = meta["author"], meta["modified"], meta["version_id"]
    if prev_copy:
        diff_text, sa, sb = compare(prev_copy, xlsx)
    else:
        diff_text, sa, sb = "(first version in the mirror)", None, None
    summary = _summary(diff_text) if prev_copy else "first version"
    report = build_report(prev_copy, xlsx, f"{doc} — v{vid}",
                          {"author": author, "when": when.replace("T", " ").rstrip("Z") + " UTC",
                           "version": vid, "url": source_url, "file": "source.xlsx",
                           "warnings": meta.get("warnings", [])},
                          precomputed=(sa, sb) if prev_copy else None,
                          render_pdf=doc_dir / "render.pdf" if render_pdf else None)
    (doc_dir / "CHANGES.html").write_text(report, encoding="utf-8")
    if prev_copy:
        prev_copy.unlink()
    header = (f"## {doc} — v{vid}\n\n"
              f"- **By:** {author}" + (f" ({meta['author_note']})" if meta.get("author_note") else "") + f"\n- **When:** {when}\n"
              f"- **Converter:** {coverage_head}" + (f" ({warn} warning(s), see `_coverage.txt`)" if warn else "") + "\n"
              + (f"- **Note:** {meta['note']}\n" if meta.get("note") else "")
              + "".join(f"- **Warning:** {w}\n" for w in meta.get("warnings", []))
              + (f"- **Open original:** {source_url}\n" if source_url else "")
              + f"- **Summary:** {summary}\n"
              + f"- **Visual report:** `CHANGES.html` in this folder (or `docs view \"{doc}\" {vid}`)\n"
              + f"\n```diff\n{diff_text}\n```\n")
    (doc_dir / "CHANGES.md").write_text(header, encoding="utf-8")

    log = repo / "CHANGELOG.md"
    text = log.read_text(encoding="utf-8")
    marker = "<!-- newest first -->\n"
    log.write_text(text.replace(marker, marker + "\n" + header + "\n---\n", 1), encoding="utf-8")

    git(repo, "add", "-A")
    email = meta.get("email") or f"{meta.get('user_id') or 'unknown'}@users.docsync.invalid"
    key = meta.get("source_key") or version_key(doc, vid, when)
    _commit(repo, f"{doc} v{vid} by {author}: {summary}\n\nSource-Version: {key}\n",
            author, email, when)
    return f"{doc} v{vid} ({author}, {when}): {summary}"
