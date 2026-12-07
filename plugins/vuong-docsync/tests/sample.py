"""Sample documents for the tests, and a sync without SharePoint.

mirror_folder() stands in for `docs sync` in tests that need a mirror with some history: every file of a
folder (laid out as the SharePoint library) whose content differs from its document's last version
becomes one version, by the file's last saver, numbered 1.0, 2.0 ... It is not a way to sync a project:
docsync syncs from SharePoint only (07/12/2026).
"""
from __future__ import annotations

import sys
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

from openpyxl import Workbook

from docsync import kinds
from docsync.mirror import Progress, blob_ids, git
from tests.scenarios import HEADER

DOCS = ["BD/(SCR001) Login", "BD/(SCR002) Search", "DD/Sub/(PGM001) Import", "DD/(PGM002) Export"]
NS = {"cp": "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
      "dcterms": "http://purl.org/dc/terms/"}


def save(folder: Path, doc: str, rows, author: str, name: str | None = None) -> Path:
    path = folder / f"{name or doc}.xlsx"
    path.parent.mkdir(parents=True, exist_ok=True)
    wb = Workbook(); ws = wb.active; ws.title = "Screen"; ws.append(HEADER)
    for r in rows:
        ws.append(r)
    wb.properties.lastModifiedBy = author
    wb.save(path)
    return path


def _saver(path: Path) -> tuple[str, str]:
    """(last saver, save time) from the file's properties; Word / PDF / draw.io files: 'unknown', now."""
    who = when = None
    try:
        with zipfile.ZipFile(path) as z:
            root = ET.fromstring(z.read("docProps/core.xml"))
        who = (root.findtext("cp:lastModifiedBy", namespaces=NS) or "").strip() or None
        when = (root.findtext("dcterms:modified", namespaces=NS) or "").strip() or None
    except (KeyError, zipfile.BadZipFile, ET.ParseError):
        pass
    return who or "unknown", when or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _mirrored(repo: Path) -> dict[str, str]:
    """document -> blob id of its source file at HEAD."""
    out = {}
    for entry in git(repo, "ls-tree", "-r", "-z", "HEAD", check=False).split("\0"):
        info, _, path = entry.partition("\t")
        if (doc := kinds.is_source(path)):
            out[doc] = info.split()[2]
    return out


def mirror_folder(repo: Path, folder: Path) -> tuple[int, list[str]]:
    """One version per changed file of folder. -> (versions added, documents updated)."""
    files = sorted(p for p in folder.rglob("*") if p.is_file() and p.suffix.lower() in kinds.SUFFIXES)
    have = _mirrored(repo)
    todo = []
    for p in files:
        doc = kinds.doc_name(p.relative_to(folder).as_posix())
        if have.get(doc) not in blob_ids(p.read_bytes(), kinds.text_kind(doc) or ".xlsx"):
            todo.append((doc, p))
    prog, updated = Progress(len(todo)), []
    for doc, p in todo:
        who, when = _saver(p)
        n = len(git(repo, "log", "--format=%H", "--", f"{doc}/{kinds.source_name(doc)}", check=False).split())
        vid = f"{n + 1}.0"
        meta = {"author": who, "email": "", "user_id": "", "modified": when, "version_id": vid,
                "sync_run": prog.run}
        if prog.commit(repo, doc, p, meta):
            updated.append(doc)
    prog.end()
    return len(updated), updated


class FolderGraph:
    """Stands in for docsync.graph.Graph: a folder of this machine is the SharePoint library, each file one
    version (1.0) saved at its modification time. For the tests that run `docs` as a whole (test_init)."""
    root: Path = Path(".")

    def me(self) -> dict:
        return {"displayName": "tester"}

    def list_files(self, folder: str) -> list[tuple[str, dict]]:
        base = self.root / folder          # named after the folder, as Graph does: "DD/A.xlsx"
        return [(p.relative_to(self.root).as_posix(), {"id": str(p), "webUrl": ""})
                for p in sorted(base.rglob("*")) if p.is_file() and p.suffix.lower() in kinds.SUFFIXES]

    def list_versions(self, item_id: str) -> list[dict]:
        t = datetime.fromtimestamp(Path(item_id).stat().st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return [{"id": "1.0", "lastModifiedDateTime": t, "lastModifiedBy": {"user": {"displayName": "tester"}}}]

    def download_version(self, item_id: str, version_id: str, current: bool = False) -> bytes:
        return Path(item_id).read_bytes()

    def download_pdf(self, item_id: str) -> bytes:
        raise RuntimeError("no PDF in tests")


def run_docs_with(root: str, *args: str) -> None:
    """`docs <args>` with SharePoint = the folder root (FolderGraph): python -c "...run_docs_with(...)"."""
    from docsync import cli, graph
    FolderGraph.root = Path(root)
    graph.Graph = FolderGraph
    sys.argv = ["docs", *args]
    cli.main()
