"""Local-folder source: mirror the Excel files of a folder on this machine (no Microsoft login).

For when the Microsoft Graph permission is not granted yet: download or copy the documents into a
folder (same sub-folders as on SharePoint), then

    docs sync --local <folder>          or  "local": "<folder>" in docsync.json

Each run commits every file whose content differs from its last version in the mirror.
Who / when come from the file's own properties (docProps/core.xml: lastModifiedBy, modified),
i.e. what Excel wrote at the last save; without them: "unknown" and the file's time.
Several saves between two runs become one version: only the last saver is known.

File names (the document a file belongs to):
  1. download suffixes are dropped: "X (1).xlsx", "X - Copy.xlsx", "Copy of X.xlsx" -> document X;
     two files for one document: the newer one is used, with a warning;
  2. a new name whose content matches a document of the mirror that is missing from the folder
     (>= RENAME_SIMILARITY) is that document, renamed: it keeps its history, with a note;
  3. any other new name is a new document only with --new (or when the mirror has no documents yet):
     a mistyped name never silently starts a second history.
"""
from __future__ import annotations

import hashlib
import io
import re
import subprocess
import zipfile
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from xml.etree import ElementTree as ET

from .mirror import commit_version, git, version_key

SUFFIXES = (".xlsx", ".xlsm")
NS = {"cp": "http://schemas.openxmlformats.org/package/2006/metadata/core-properties",
      "dcterms": "http://purl.org/dc/terms/"}
AUTHOR_NOTE = "last saver per the file's properties, not SharePoint"
RENAME_SIMILARITY = 0.8
_DOWNLOAD_SUFFIX = re.compile(r"(?: \(\d+\)| - (?:Copy|コピー)(?: \(\d+\))?)+$", re.I)
_COPY_PREFIX = re.compile(r"^(?:Copy of |コピー ~ )", re.I)


@dataclass
class Plan:
    """What a sync of the folder would do. The single place that decides file -> document."""
    todo: list[tuple[str, Path, str]] = field(default_factory=list)   # (document, file, note) changed
    new_skipped: list[tuple[str, Path]] = field(default_factory=list)  # new names, not mirrored without --new
    warnings: list[str] = field(default_factory=list)                   # for the terminal
    doc_warnings: dict[str, list[str]] = field(default_factory=dict)    # per document, for the report (Vietnamese)


def document_name(rel: str) -> str:
    """'DD/X (1).xlsx' -> 'DD/X': the document a file name stands for."""
    p = Path(rel)
    stem = _COPY_PREFIX.sub("", _DOWNLOAD_SUFFIX.sub("", p.stem)).strip() or p.stem
    return (p.parent / stem).as_posix()


def list_files(folder: Path) -> list[tuple[str, Path]]:
    """(path inside folder, file) for every Excel file under folder; Office lock files (~$) skipped."""
    if not folder.is_dir():
        raise SystemExit(f"--local: folder not found: {folder}")
    return [(p.relative_to(folder).as_posix(), p) for p in sorted(folder.rglob("*"))
            if p.is_file() and p.suffix.lower() in SUFFIXES and not p.name.startswith("~$")]


def file_props(path: Path) -> tuple[str, str, bool]:
    """-> (last saver, save time ISO 'Z', True when the saver came from the file's properties)."""
    who = when = None
    try:
        with zipfile.ZipFile(path) as z:
            root = ET.fromstring(z.read("docProps/core.xml"))
        who = (root.findtext("cp:lastModifiedBy", namespaces=NS) or "").strip() or None
        when = (root.findtext("dcterms:modified", namespaces=NS) or "").strip() or None
    except (KeyError, zipfile.BadZipFile, ET.ParseError):
        pass
    if not when:
        when = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return who or "unknown", when, bool(who)


def _mirrored_bytes(repo: Path, doc: str) -> bytes | None:
    r = subprocess.run(["git", "-C", str(repo), "show", f"HEAD:{doc}/source.xlsx"], capture_output=True)
    return r.stdout if r.returncode == 0 else None


def mirrored_documents(repo: Path) -> set[str]:
    out = git(repo, "ls-tree", "-r", "--name-only", "HEAD", check=False)
    return {line[: -len("/source.xlsx")] for line in out.splitlines() if line.endswith("/source.xlsx")}


def _fingerprint(data: bytes) -> set[str]:
    """Sheet names + every cell value: what two versions of one document mostly share."""
    from openpyxl import load_workbook
    try:
        wb = load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except Exception:   # not a readable workbook: never matches
        return set()
    out = set()
    for ws in wb.worksheets:
        out.add(f"sheet:{ws.title}")
        for row in ws.iter_rows(values_only=True):
            out.update(f"{ws.title}:{v}" for v in row if v not in (None, ""))
    wb.close()
    return out


def similarity(a: bytes, b: bytes) -> float:
    fa, fb = _fingerprint(a), _fingerprint(b)
    return len(fa & fb) / len(fa | fb) if fa | fb else 0.0


def plan(repo: Path, folder: Path, allow_new: bool = False) -> Plan:
    pl = Plan()
    groups: dict[str, list[tuple[str, Path]]] = {}
    for rel, p in list_files(folder):
        groups.setdefault(document_name(rel), []).append((rel, p))
    chosen: dict[str, tuple[str, Path]] = {}
    for doc, files in groups.items():
        files.sort(key=lambda x: x[1].stat().st_mtime, reverse=True)
        chosen[doc] = files[0]
        if len(files) > 1:
            pl.warnings.append(f"{doc}: {len(files)} files ({', '.join(r for r, _ in files)}); "
                               f"using the newest, {files[0][0]}")
            pl.doc_warnings.setdefault(doc, []).append(
                f"thư mục nguồn có {len(files)} file cho tài liệu này ({', '.join(Path(r).name for r, _ in files)}); "
                f"đã dùng file mới nhất: {Path(files[0][0]).name}")
    known = mirrored_documents(repo)
    missing = sorted(known - set(chosen))
    for doc, (rel, p) in sorted(chosen.items()):
        note = "" if Path(rel).with_suffix("").as_posix() == doc else f"from the file {rel}"
        target = doc
        if doc not in known:
            data = p.read_bytes()
            scores = sorted(((similarity(data, _mirrored_bytes(repo, m) or b""), m) for m in missing), reverse=True)
            if scores and scores[0][0] >= RENAME_SIMILARITY:
                target = scores[0][1]
                missing.remove(target)
                note = f"from the file {rel}: treated as {target} (renamed? content {scores[0][0]:.0%} the same)"
                pl.warnings.append(f"{rel}: new name, same content as {target} ({scores[0][0]:.0%}): "
                                   f"mirrored as {target}")
                pl.doc_warnings.setdefault(target, []).extend(pl.doc_warnings.pop(doc, []) + [
                    f"file mang tên mới {Path(rel).name}; nội dung giống {scores[0][0]:.0%} tài liệu này "
                    f"nên được ghép vào đây (có thể file đã bị đổi tên)"])
            elif known and not allow_new:
                pl.new_skipped.append((doc, p))
                continue
        if _mirrored_bytes(repo, target) != p.read_bytes():
            pl.todo.append((target, p, note))
    return pl


def _next_version(repo: Path, doc: str) -> str:
    n = len(git(repo, "log", "--format=%H", "--", f"{doc}/source.xlsx", check=False).split())
    return f"L{n + 1}"


def print_plan_notes(pl: Plan) -> None:
    for w in pl.warnings:
        print(f"  ! {w}")
    for doc, p in pl.new_skipped:
        print(f"  ? new document '{doc}' ({p.name}): not mirrored. Wrong name? Rename the file. "
              f"A really new document: run again with --new")


def sync_folder(repo: Path, folder: Path, allow_new: bool = False) -> tuple[int, list[Path]]:
    """Commit one version per changed file. -> (versions added, CHANGES.html of each updated document)."""
    pl = plan(repo, folder, allow_new)
    print_plan_notes(pl)
    updated = []
    for doc, path, note in pl.todo:
        who, when, from_file = file_props(path)
        vid = _next_version(repo, doc)
        sha = hashlib.sha1(path.read_bytes()).hexdigest()[:12]
        meta = {"author": who, "email": "", "user_id": "", "modified": when, "version_id": vid,
                "author_note": AUTHOR_NOTE if from_file else "the file has no last-saver property",
                "note": note, "source_key": version_key(doc, f"local-{sha}", when),
                "warnings": pl.doc_warnings.get(doc, []) + ([] if from_file else [
                    "file không có thông tin người sửa (thường do tải bằng \"Download a copy\" trong Excel web); "
                    "người sửa ghi là unknown. Tải từ danh sách file (chọn file → Download) để giữ tên"])}
        print("  + " + commit_version(repo, doc, path, meta), flush=True)
        updated.append(repo / doc / "CHANGES.html")
    return len(updated), updated
