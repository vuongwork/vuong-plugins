"""docs: keep a git mirror of the project's Excel documents and show what changed.

Team commands (work on the mirror, no Microsoft account needed):
  docs status                         is the mirror / my copy behind?
  docs pull [--open]                  bring the versions the sync machine pushed into my copy (--open: then the overview)
  docs changes [-n N] [--since REF]   latest changes (REF = tag, commit or date 2026-12-01)
  docs blame <document> <sheet> [text]   who last changed each cell
  docs view [--runs N | --since DATE|TAG]   overview of the latest sync run: every changed document, by folder
  docs view <document> [version]      visual change report in the browser (cells marked on the sheet)
  docs open <document> [version]      open the original Excel file of that version
  docs baseline <name> [message]      tag the current state (e.g. REQ-v1.2-approved)

Sync operator (needs the Microsoft login):
  docs init [--client-id ID --tenant TENANT --folder LINK] [--mirror DIR] [--remote GIT_URL]
                                      set up a project A to Z: writes docsync.json here (never overwrites), signs in,
                                      checks folder / mirror / push, and says what is next. Run again any time.
  docs sync [--watch SECONDS] [--open] [--push]   fetch new versions -> convert -> commit;
                                      --open: open the new change report(s) in the browser
                                      --push: push the mirror to its git remote (GitLab) afterwards
  docs push                           push the mirror's new commits (after a sync without --push)
  Only one machine syncs and pushes a mirror. When it is the GitLab runner, put "push": "ci" in the docsync.json
  of the other machines: there `docs sync` / `docs push` are refused and `docs pull` brings the runner's versions.
  docs whoami | ls [folder] | versions <file> | logout

Offline tools:
  docs convert <file.xlsx> <outdir>   text layers + coverage report
  docs diff <old file> <new file>     what changed between two versions of a file (Excel, Word, PowerPoint, PDF,
                                      draw.io, .md .txt .csv; .xls needs LibreOffice)
  docs report <old.xlsx> <new.xlsx> [out.html]   visual change report for any two files

Settings: docsync.json next to the tool, or the file named by $DOCSYNC_CONFIG
(client_id, authority, folder = path or SharePoint folder link, mirror, cache, scripts).
"scripts": short names for long commands, like package.json, e.g.
  "scripts": {"check": "status", "up": "sync --open --push"}
  -> docs check, docs up (extra words are appended; paths are relative to docsync.json).
Sign-in is kept in $DOCSYNC_HOME (default ~/.docsync).
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def config() -> dict:
    from .settings import config_file, find_mirror, raw_config
    base = config_file().parent          # relative paths are relative to docsync.json
    cfg = raw_config()
    cfg.setdefault("folder", "DD")
    # the mirror: $DOCSYNC_MIRROR, else the mirror clone we are standing in, else docsync.json. A server install
    # ($DOCSYNC_CONFIG naming a mirror) keeps its own clone: a CI job stands in a shallow checkout of the mirror
    # whose remote takes no push (403), and whose one commit hides every version already mirrored.
    pinned = os.environ.get("DOCSYNC_MIRROR") or (os.environ.get("DOCSYNC_CONFIG") and "mirror" in cfg)
    found = None if pinned else find_mirror()
    cfg["mirror"] = Path(os.environ["DOCSYNC_MIRROR"]).resolve() if os.environ.get("DOCSYNC_MIRROR") \
        else found or (base / cfg.get("mirror", "mirror")).resolve()
    cfg["cache"] = (base / cfg.get("cache", ".cache")).resolve()
    return cfg


def _iso(t: str):
    from datetime import datetime
    return datetime.fromisoformat(t.replace("Z", "+00:00"))


def _sharepoint_new(doc: str, v: dict, is_latest: bool, done: set[str], ids: set[str]) -> bool:
    """Not mirrored yet? An older version on SharePoint never changes: its number alone says (its save
    time has come back one second apart). The current version keeps its number while it is edited: number
    and save time."""
    from .mirror import version_key
    if version_key(doc, v["id"], v["lastModifiedDateTime"]) in done:
        return False
    return is_latest or f"{doc}@{v['id']}" not in ids


def _text_kind(doc: str) -> str | None:
    from .kinds import text_kind
    return text_kind(doc)


def _doc_name(rel_path: str) -> str:
    from .kinds import doc_name
    return doc_name(rel_path)


def _author(v: dict) -> tuple[str, str, str]:
    u = (v.get("lastModifiedBy") or {}).get("user") or {}
    return (u.get("displayName") or u.get("email") or "unknown"), u.get("email", ""), u.get("id", "")


# ------------------------------------------------------------------ sync
def _only_the_runner_pushes(what: str) -> None:
    """"push": "ci": the GitLab runner is the one machine that syncs and pushes this mirror."""
    from .settings import config_file, raw_config
    if raw_config().get("push") == "ci":
        sys.exit(f"`docs {what}`: the GitLab runner syncs and pushes this mirror (\"push\": \"ci\" in {config_file()}).\n"
                 "Only one machine may do it. Bring its versions here with: docs pull\n"
                 "(To sync from this machine instead, stop the runner's schedule and remove \"push\": \"ci\".)")


def cmd_sync(*args: str) -> None:
    _only_the_runner_pushes("sync")
    watch = int(args[args.index("--watch") + 1]) if "--watch" in args else 0
    while True:
        updated, failed = _sync_once(args)
        for doc in updated:
            print(f'  report: docs view "{doc}"')
        if "--push" in args:
            _push()
        if not watch:
            if updated and "--open" in args:
                cmd_view()               # the overview of this run; serves until idle
            if failed:                   # after the push: the others are shared, and the job still shows the error
                sys.exit(f"{len(failed)} document(s) could not be fetched from SharePoint, tried again at the next sync: "
                         + ", ".join(failed))
            return
        print(f"… next check in {watch}s (Ctrl+C to stop)", flush=True)
        time.sleep(watch)


def _push() -> None:
    """Push the mirror (commits + tags). Also retries what an earlier failed push left behind."""
    from .mirror import git
    repo = config()["mirror"]
    if not git(repo, "remote", check=False).split():
        sys.exit(f"--push: the mirror {repo} has no git remote. Add one: git -C \"{repo}\" remote add origin <url>")
    from .mirror import catch_up
    if (note := catch_up(repo)):                       # shared commits first; split histories stop here
        print(note, flush=True)
    git(repo, "push", "--quiet", "--follow-tags", "origin", "HEAD")
    print("  pushed", flush=True)


def _sync_once(args: tuple[str, ...] = ()) -> tuple[list[str], list[str]]:
    """Mirror new versions. -> (documents that got a new version, documents that could not be fetched).
    A version that fails (download or conversion) stops its own document only, and the newer versions of that document
    wait for it: once a newer one is in the mirror, an older one can never go in."""
    from .mirror import init
    cfg = config()
    repo = cfg["mirror"]
    from .graph import Graph
    from .mirror import Progress, blob_ids, doc_history, mirrored_versions, record_seen, version_key
    g = Graph()
    init(repo)
    from .mirror import catch_up
    if (note := catch_up(repo)):                       # a copy that fell behind must not mirror shared versions again
        print(note, flush=True)
    done = mirrored_versions(repo)
    ids = {k.rsplit("@", 1)[0] for k in done}          # doc@version number
    seen: list[str] = []                                # looked at, not mirrored: same content or older
    files = g.list_files(cfg["folder"])
    t0, n_new, updated = time.time(), 0, []
    print(f"[{time.strftime('%H:%M:%S')}] {len(files)} file(s) in '{cfg['folder']}'", flush=True)
    prog = Progress(len(files))
    for rel, item in files:
        doc = _doc_name(rel)
        try:
            versions = g.list_versions(item["id"])
        except Exception as e:           # one file must not stop the whole folder (an expired sign-in still does)
            prog.fetch_failed(doc, "its versions", e)
            continue
        todo = [v for v in versions if _sharepoint_new(doc, v, v is versions[-1], done, ids)]
        if not todo:
            prog.line(f"= {doc}: up to date")
            continue
        cache = cfg["cache"] / doc
        cache.mkdir(parents=True, exist_ok=True)
        prog.total += len(todo) - 1          # versions, not files, from here on for this file
        blobs, newest = doc_history(repo, doc)
        n_before = n_new
        for i, v in enumerate(todo):
            is_latest = v is versions[-1]
            stamp = re.sub(r"\D", "", v["lastModifiedDateTime"])
            path = cache / f"{v['id']}_{stamp}{Path(rel).suffix.lower()}"
            if not path.exists():
                try:
                    data = g.download_version(item["id"], v["id"], current=is_latest)
                except Exception as e:
                    prog.fetch_failed(doc, f"v{v['id']}", e, waiting=len(todo) - i - 1)
                    break
                path.write_bytes(data)
            if blobs & set(blob_ids(path.read_bytes(), _text_kind(doc) or ".xlsx")):
                prog.line(f"= {doc} v{v['id']}: same content as a version already mirrored")
                seen.append(version_key(doc, v["id"], v["lastModifiedDateTime"]))
                continue
            if newest and _iso(v["lastModifiedDateTime"]) < _iso(newest):
                prog.line(f"! {doc} v{v['id']}: older than the newest version in the mirror ({newest}): "
                          f"not mirrored (it would undo the newer one)")
                seen.append(version_key(doc, v["id"], v["lastModifiedDateTime"]))
                continue
            pdf = None
            if is_latest and not _text_kind(doc):      # the rendered PDF helps Excel charts only
                try:
                    pdf = g.download_pdf(item["id"])
                except Exception as e:  # rendering is optional
                    print(f"  (render skipped: {str(e)[:80]})")
            name, email, uid = _author(v)
            meta = {"author": name, "email": email, "user_id": uid,
                    "modified": v["lastModifiedDateTime"], "version_id": v["id"], "sync_run": prog.run}
            if prog.commit(repo, doc, path, meta, item.get("webUrl", ""), pdf):
                n_new += 1
                blobs, newest = doc_history(repo, doc)
            else:
                path.unlink(missing_ok=True)           # perhaps a damaged download: fetch it again next time
                prog.wait(doc, version_key(doc, v["id"], v["lastModifiedDateTime"]), len(todo) - i - 1)
                break
        if n_new > n_before:
            updated.append(doc)
    prog.end()
    record_seen(repo, seen, prog.run)
    print(f"  {n_new} new version(s) mirrored in {time.time() - t0:.1f}s" if n_new
          else "  no new version mirrored" if prog.failed or prog.skipped else "  up to date", flush=True)
    return updated, prog.failed


# ------------------------------------------------------------------ team commands
def cmd_status(*args: str) -> None:
    from .mirror import git, mirrored_versions, version_key
    repo = config()["mirror"]
    if not (repo / ".git").exists():
        sys.exit(f"No mirror at {repo}. Clone it, or run `docs sync`.")
    # the last document version, not docsync's own bookkeeping commits (versions looked at, not mirrored)
    fmt = ("--format=%ad · %an · %s", "--date=format:%Y-%m-%d %H:%M")
    last = (git(repo, "log", "-1", "--grep=^Source-Version: ", *fmt).strip()
            or git(repo, "log", "-1", *fmt).strip())
    print(f"Mirror: {repo}\nLast change: {last}")
    from .settings import raw_config
    upstream = git(repo, "rev-parse", "--abbrev-ref", "@{u}", check=False).strip()
    operator = bool(os.environ.get("DOCSYNC_CLIENT_ID") or raw_config().get("client_id"))
    behind_any = False
    if upstream:   # compare with the shared remote (team member, and the operator too)
        reached = True
        try:
            git(repo, "fetch", "-q")
        except RuntimeError as e:
            reached = False
            print(f"⚠ could not reach the shared mirror, so this copy may be behind: {str(e).splitlines()[-1]}")
        behind = git(repo, "rev-list", "--count", "HEAD..@{u}", check=False).strip() or "0"
        if behind != "0":
            behind_any = True
            print(f"⚠ BEHIND the shared mirror by {behind} version(s). Run: docs pull")
            print(git(repo, "log", "--format=  - %an: %s", "HEAD..@{u}"))
        elif reached:
            print("✓ Up to date with the shared mirror.")
        behind_any = behind_any or not reached         # not known: never exit as "up to date"
    if not operator:
        if not upstream:
            print("This copy has no git remote to compare with, and no SharePoint settings (docsync.json) on this machine:\n"
                  "nothing to check it against. A team copy: clone the mirror from GitLab. The sync operator: add docsync.json.")
        if behind_any:
            sys.exit(1)
        return
    # sync operator: also compare with SharePoint/OneDrive directly
    from .graph import Graph
    g = Graph()
    done = mirrored_versions(repo)
    ids = {k.rsplit("@", 1)[0] for k in done}
    pending = []
    for rel, item in g.list_files(config()["folder"]):
        doc = _doc_name(rel)
        versions = g.list_versions(item["id"])
        for v in versions:
            if _sharepoint_new(doc, v, v is versions[-1], done, ids):
                pending.append(f"  - {doc} v{v['id']} by {_author(v)[0]} at {v['lastModifiedDateTime']}")
    if pending:
        print(f"⚠ BEHIND SharePoint by {len(pending)} version(s). Run: docs sync")
        print("\n".join(pending))
        sys.exit(1)
    print("✓ Mirror is up to date with SharePoint.")
    if behind_any:
        sys.exit(1)


def cmd_changes(*args: str) -> None:
    from .mirror import git
    repo = config()["mirror"]
    n = int(args[args.index("-n") + 1]) if "-n" in args else 5
    rng = ["-n", str(n)]
    if "--since" in args:
        ref = args[args.index("--since") + 1]
        rng = [f"--since={ref}"] if re.fullmatch(r"\d{4}-\d{2}-\d{2}.*", ref) else [f"{ref}..HEAD"]
    commits = git(repo, "log", "--format=%H", *rng).split()
    shown = 0
    for c in commits:
        for path in git(repo, "diff-tree", "--no-commit-id", "--name-only", "-r", c).splitlines():
            if path.endswith("/CHANGES.md"):
                from .mirror import read_blob
                print((read_blob(repo, c, path) or b"").decode("utf-8", "replace"))
                shown += 1
    if not shown:
        print("(no document changes in that range)")


def cmd_blame(doc: str, sheet: str, *text: str) -> None:
    from .convert import safe_name
    from .mirror import git
    repo = config()["mirror"]
    cells = f"{doc}/cells/{safe_name(sheet)}.txt"
    view = repo / doc / "view" / f"{safe_name(sheet)}.md"
    if not (repo / cells).exists():
        sys.exit(f"Not found: {cells}")
    # n-th block of the cells file = n-th row line in view -> row numbers
    rows = [int(m.group(1)) for m in re.finditer(r"^- r(\d+):", view.read_text(encoding="utf-8"), re.M)]
    out = git(repo, "blame", "--line-porcelain", "--", cells)
    who = when = ""
    block, section = -1, ""
    needle = " ".join(text).lower()
    prev_blank = True
    for line in out.splitlines():
        if line.startswith("author "):
            who = line[7:]
        elif line.startswith("author-time "):
            when = time.strftime("%Y-%m-%d %H:%M", time.gmtime(int(line[12:])))
        elif line.startswith("\t"):
            content = line[1:]
            if content.startswith("# "):
                section = content[2:]
                prev_blank = False
                continue
            if not content:
                prev_blank = True
                continue
            if prev_blank and not section.startswith(("rules", "drawings")):
                block += 1
            prev_blank = False
            where = (f"row {rows[block]}" if section.startswith("sheet") and 0 <= block < len(rows)
                     else section)
            if needle and needle not in content.lower():
                continue
            print(f"{who[:18]:<18} {when}  {where:<10} {content}")


def _version_commit(doc: str, version: str | None) -> tuple[str, str]:
    """-> (commit, version id) for a document version (latest when version is None)."""
    from .mirror import git
    repo = config()["mirror"]
    from .kinds import source_name
    log = git(repo, "log", "--format=%H %s", "--", f"{doc}/{source_name(doc)}").splitlines()
    for line in log:
        commit, subject = line.split(" ", 1)
        m = re.match(re.escape(doc) + r" v(\S+) by ", subject)
        if m and (version is None or m.group(1) in (version, f"{version}.0")):
            return commit, m.group(1)
    sys.exit(f"No version {version or ''} of '{doc}' in the mirror. Try: docs changes")


def _open_file(path: Path) -> None:
    import os
    import subprocess
    print(f"Opening {path}")
    if sys.platform.startswith("win"):
        os.startfile(path)  # noqa: S606
    elif sys.platform == "darwin":
        subprocess.run(["open", str(path)], check=False)
    else:
        subprocess.run(["xdg-open", str(path)], check=False)


def _extract(doc: str, version: str | None, name: str, suffix: str) -> Path:
    from .settings import STATE_DIR
    from .mirror import git
    import subprocess
    repo = config()["mirror"]
    commit, vid = _version_commit(doc, version)
    from .mirror import read_blob
    data = read_blob(repo, commit, f"{doc}/{name}")
    if not data:
        sys.exit(f"{name} not found for '{doc}' v{vid}")
    out = STATE_DIR / "open" / f"{re.sub(r'[^\w.()-]+', '_', doc)}_v{vid}{suffix}"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    return out


def cmd_open(doc: str, version: str | None = None) -> None:
    """Open the original Excel file of a version (read-only copy)."""
    from .kinds import source_name, text_kind
    _open_file(_extract(doc, version, source_name(doc), text_kind(doc) or ".xlsx"))


def cmd_view(*args: str) -> None:
    """No document: the overview of the latest sync run (--runs N, --since DATE|REF, --port P, --no-open).
    With a document: the visual change report of one version in the browser."""
    if not args or args[0].startswith("--"):
        from .overview import serve
        query = {k[2:]: args[i + 1] for i, k in enumerate(args[:-1]) if k in ("--runs", "--since")}
        port = int(args[args.index("--port") + 1]) if "--port" in args else 0
        from .settings import config_file
        serve(config()["mirror"], query, None if "--no-open" in args else _open_url, port, _where(),
              actions=config_file().parent)          # the Sync / Push buttons run `docs` from there
        return
    pos, flags = [a for a in args if not a.startswith("--")], [a for a in args if a.startswith("--")]
    _view_version(pos[0], pos[1] if len(pos) > 1 else None, *flags)


def _where() -> dict[str, str]:
    """Where the documents come from and where the mirror is, for the top of the overview."""
    from .mirror import git
    from .settings import raw_config
    cfg, raw = config(), raw_config()
    source = cfg["folder"] if raw.get("folder") else ""
    remote = git(cfg["mirror"], "remote", "get-url", "origin", check=False).strip()
    return {"Thư mục gốc": source, "Mirror": remote or str(cfg["mirror"])}


def _open_url(url: str) -> None:
    import webbrowser
    webbrowser.open(url)


def _view_version(doc: str, version: str | None = None, *flags: str) -> None:
    """The report of one version, built on demand by the local overview server (nothing is committed for it)."""
    from urllib.parse import quote
    from .overview import serve
    from .settings import config_file
    commit, _ = _version_commit(doc, version)
    serve(config()["mirror"], {}, None if "--no-open" in flags else _open_url, 0, _where(),
          f"/v/{commit}/{quote(doc)}/CHANGES.html", actions=config_file().parent)


def cmd_report(old: str, new: str, out: str = "changes.html") -> None:
    from .report import build_report
    Path(out).write_text(build_report(Path(old), Path(new), f"{Path(old).name} → {Path(new).name}"),
                         encoding="utf-8")
    print(f"Wrote {Path(out).resolve()}")


def cmd_baseline(name: str, *msg: str) -> None:
    from .mirror import git
    repo = config()["mirror"]
    git(repo, "tag", "-a", name, "-m", " ".join(msg) or name)
    print(f"Tagged current state as '{name}'. Later: docs changes --since {name}")


# ------------------------------------------------------------------ low level
INIT_FLAGS = {"--client-id": "client_id", "--tenant": "authority", "--folder": "folder", "--mirror": "mirror"}


def _step(ok: bool | None, text: str, todo: str = "") -> bool:
    """One line of the init checklist: ✓ done, ✗ to do (with how), · not needed."""
    mark = "✓" if ok else "·" if ok is None else "✗"
    print(f"  {mark} {text}" + (f"\n      → {todo}" if todo and not ok else ""))
    return bool(ok) or ok is None


def cmd_init(*args: str) -> None:
    """Set up docsync for a project, A to Z, and show what is done and what is next. Safe to run again:
    it never overwrites docsync.json. A team member (inside a mirror clone) has nothing to set up."""
    import shutil
    from .settings import find_mirror
    vals: dict[str, str] = {}
    it = iter(args)
    for a in it:
        if a == "--key":
            continue
        if a not in INIT_FLAGS and a != "--remote":
            sys.exit(f"init: unknown option {a}. Options: {', '.join([*INIT_FLAGS, '--remote', '--key'])}")
        v = next(it, None)
        if v is None:
            sys.exit(f"init: {a} needs a value")
        vals[INIT_FLAGS.get(a, "remote")] = v
    remote = vals.pop("remote", None)
    target = Path(os.environ.get("DOCSYNC_CONFIG") or Path.cwd() / "docsync.json").expanduser()
    clone = find_mirror()
    if clone and not target.exists() and not vals:
        print(f"This folder is a docsync mirror ({clone}): you are a reader, nothing to set up.\n"
              "Ask about the documents, or run: docs status   (git pull when it says the copy is behind)")
        return
    print("docsync init — set up the sync of a project's Excel documents (the operator, once per project)\n")
    if not target.exists():
        if sys.stdin.isatty() and not {"client_id", "folder"} <= vals.keys():
            print("From IT (the app registered for docsync in the company tenant). Enter to skip if not yet:")
            for key, q in (("client_id", "  Application (client) ID: "), ("authority", "  Directory (tenant) ID: "),
                           ("folder", "  SharePoint folder link: ")):
                if key not in vals and (ans := input(q).strip()):
                    vals[key] = ans
            if remote is None and (ans := input("  Git URL of the mirror repo (Enter: later): ").strip()):
                remote = ans
        if "client_id" in vals:
            vals.setdefault("authority", "organizations")
        if {"client_id", "folder"} <= vals.keys():
            vals.setdefault("mirror", "mirror")
            target.write_text(json.dumps(vals, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"  wrote {target}\n")
    os.environ["DOCSYNC_CONFIG"] = str(target.resolve())
    steps = _Steps()
    print("Setup, in order (run docs init again after each step):")
    steps.add(bool(shutil.which("git")) and sys.version_info >= (3, 10), "git and Python 3.10+",
              "install git and Python 3.10 or newer")
    steps.add(target.exists(), f"settings: {target}",
              "where the documents are: with the IT app, docs init --client-id <ID> --tenant <tenant ID> "
              "--folder \"<SharePoint folder link>\" (the app: deploy/XIN-QUYEN-IT.md)")
    if not steps.ok:
        return steps.end()
    from .mirror import git, init
    cfg = config()
    repo = cfg["mirror"]
    init(repo)
    if cfg.get("client_id"):
        try:
            from .graph import Graph
            g = Graph()                                   # first time: prints the device-login message
            who = g.me().get("displayName")
            n = len(g.list_files(cfg["folder"]))
            steps.add(n > 0, f"SharePoint: signed in as {who}, {n} Excel file(s) in the folder",
                      "check the folder link in docsync.json and that this account can open it")
        except SystemExit as e:
            steps.add(False, "SharePoint sign-in", str(e))
    else:
        steps.add(False, f"Microsoft app: no client_id in {target}",
                  "ask IT for the app (deploy/XIN-QUYEN-IT.md), then put client_id and authority (tenant ID) "
                  "in docsync.json")
    versions = len(git(repo, "log", "--format=%H", "--", "*/source.*", check=False).split())
    steps.add(versions > 0, f"first sync on this machine: {versions} version(s) in {repo}",
              "docs sync --open   (nothing leaves this machine; check the report it opens)")
    if remote and not git(repo, "remote", check=False).split():
        git(repo, "remote", "add", "origin", remote)
    url = git(repo, "remote", "get-url", "origin", check=False).strip()
    steps.add(bool(url), "mirror repo on GitLab" + (f": {url}" if url else ""),
              "create an EMPTY repo (no README) for the mirror, then: docs init --remote <its git url>")
    key = _deploy_key(repo, url, make="--key" in args) if url else None
    steps.add(bool(key), "deploy key of this machine" + (f": {key}.pub" if key else ""),
              "docs init --key   (creates the key and tells you where to add it on GitLab)")
    if key and steps.ok:
        probe = subprocess.run(["git", "-C", str(repo), "push", "--dry-run", "-q", "origin", "HEAD:main"],
                               capture_output=True, text=True)
        steps.add(probe.returncode == 0, "the deploy key can write to the mirror repo",
                  "GitLab: the mirror repo > Settings > Repository > Deploy keys > Add new key: paste\n"
                  f"        {Path(key + '.pub').read_text().strip() if Path(key + '.pub').exists() else key + '.pub'}\n"
                  "        tick 'Grant write permissions to this key', Add key; then docs init again.\n"
                  f"        ({probe.stderr.strip().splitlines()[-1][:140] if probe.stderr.strip() else 'no answer'})")
    if url and versions and steps.ok:
        there = git(repo, "ls-remote", "origin", "refs/heads/main", check=False).split()
        steps.add(bool(there) and there[0] == git(repo, "rev-parse", "HEAD").strip(), "mirror pushed to GitLab",
                  "docs sync --push")
    if steps.ok:
        print("  · GitLab, once: Settings > Repository > Protected branches > main: Allowed to push = the deploy "
              "key only, Allowed to force push = off. Team members: role Reporter (read only)")
        _step(None, "optional: scheduled sync on a machine that stays on (cron or a CI runner): "
                    "'Scheduled sync' in the plugin README")
    return steps.end()


class _Steps:
    """The setup checklist, in order: ✓ done, then the single next step (→ how), then what follows."""

    def __init__(self):
        self.n, self.ok = 0, True

    def add(self, ok: bool, text: str, todo: str) -> None:
        self.n += 1
        if not self.ok:                      # after the next step: listed only
            print(f"  {self.n}. · {text.split(':')[0]}")
            return
        if ok:
            print(f"  {self.n}. ✓ {text}")
        else:
            self.ok = False
            print(f"  {self.n}. ✗ {text}\n      → NEXT: {todo}")

    def end(self) -> None:
        if not self.ok:
            print("\nDo the NEXT step, then run docs init again.")
            sys.exit(1)
        print("\nAll set. Team members: clone the mirror (role Reporter), open Claude Code in it, ask.")


def _deploy_key(repo: Path, url: str, make: bool) -> str | None:
    """The SSH key this mirror pushes with (core.sshCommand -i <key>). make: create one and set it."""
    from .mirror import git
    cur = git(repo, "config", "core.sshCommand", check=False).strip()
    if m := re.search(r"-i\s+(\S+)", cur):
        return m.group(1)
    if not make:
        return None
    name = re.sub(r"\.git$", "", url.rstrip("/").rsplit("/", 1)[-1].rsplit(":", 1)[-1]) or "mirror"
    key = Path.home() / ".ssh" / f"docsync_{name}"
    key.parent.mkdir(mode=0o700, exist_ok=True)
    if not key.exists():
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", f"docsync {name}", "-f", str(key)],
                       check=True)
        print(f"  created SSH key {key}")
    git(repo, "config", "core.sshCommand", f"ssh -i {key} -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new")
    return str(key)


def cmd_whoami() -> None:
    from .graph import Graph
    me = Graph().me()
    print(f"Signed in as: {me.get('displayName')}")


def cmd_ls(folder: str = "") -> None:
    from .graph import Graph
    for it in Graph().list_children(folder):
        kind = "DIR " if "folder" in it else "FILE"
        print(f"{kind}  {it['lastModifiedDateTime']}  {it['name']}")


def cmd_versions(path: str) -> None:
    from .graph import Graph, author_of
    g = Graph()
    item = g.item_by_path(path)
    for v in g.list_versions(item["id"]):
        print(f"  v{v['id']:<6} {v['lastModifiedDateTime']}  {author_of(v):<20}  {v.get('size', '?')} bytes")


def cmd_logout() -> None:
    from .graph import TOKEN_CACHE
    TOKEN_CACHE.unlink(missing_ok=True)
    print("Logged out")


def cmd_convert(src: str, dest: str) -> None:
    from .convert import convert
    convert(Path(src), Path(dest))
    print((Path(dest) / "_coverage.txt").read_text(encoding="utf-8"))


def cmd_diff(old: str, new: str) -> None:
    from .filediff import CannotCompare, compare_files
    for f in (old, new):
        if not Path(f).is_file():
            sys.exit(f"No such file: {f}")
    try:
        print(compare_files(Path(old), Path(new)))
    except CannotCompare as e:
        sys.exit(f"Cannot compare: {e}")
    except Exception as e:                              # damaged, password protected
        sys.exit(f"Cannot compare: {Path(new).name} could not be read ({type(e).__name__}: {e})")


def cmd_push(*args: str) -> None:
    """Push the mirror's new commits (what `sync --push` does after a sync), e.g. after a sync from the overview."""
    _only_the_runner_pushes("push")
    _push()


def cmd_pull(*args: str) -> None:
    """Bring the versions the sync machine (e.g. the GitLab runner) pushed into this copy of the mirror (fast-forward
    only). --open: then the overview of the latest run."""
    from .mirror import catch_up, git
    repo = config()["mirror"]
    if not (repo / ".git").exists():
        sys.exit(f"No mirror at {repo}. Clone it from GitLab first.")
    if not git(repo, "rev-parse", "--abbrev-ref", "@{u}", check=False).strip():
        sys.exit(f"The mirror {repo} has no shared copy to pull from (no upstream branch). Clone it from GitLab.")
    before = git(repo, "rev-parse", "HEAD").strip()
    note = catch_up(repo)                               # fetch + fast-forward; split histories stop here
    if note and "could not reach" in note:
        sys.exit(note.strip())
    new = git(repo, "log", "--format=%h", "--grep=^Source-Version: ", f"{before}..HEAD").split()
    print(f"  {len(new)} new version(s) pulled" if new else "  up to date: no new version", flush=True)
    if "--open" in args:
        cmd_view()


COMMANDS = {"init": cmd_init, "sync": cmd_sync, "push": cmd_push, "pull": cmd_pull, "status": cmd_status, "changes": cmd_changes, "blame": cmd_blame,
            "open": cmd_open, "view": cmd_view, "report": cmd_report,
            "baseline": cmd_baseline, "whoami": cmd_whoami, "ls": cmd_ls, "versions": cmd_versions,
            "logout": cmd_logout, "convert": cmd_convert, "diff": cmd_diff}


def _scripts() -> dict[str, str]:
    """"scripts" of docsync.json: short names for long commands, like "scripts" in package.json."""
    from .settings import raw_config
    found = raw_config().get("scripts") or {}
    return {k: v for k, v in found.items() if k not in COMMANDS and isinstance(v, str)}


def _help() -> None:
    print(__doc__)
    scripts = _scripts()
    if scripts:
        from .settings import config_file
        print(f"Scripts (from {config_file()}):")
        for k, v in scripts.items():
            print(f"  docs {k:<12} = docs {v}")


def main(argv: list[str] | None = None) -> None:
    sys.stdout.reconfigure(encoding="utf-8")
    argv = sys.argv[1:] if argv is None else argv
    scripts = _scripts() if argv else {}
    if argv and argv[0] in scripts:
        import shlex
        from .settings import config_file
        os.chdir(config_file().parent)   # like npm: relative paths in a script are relative to docsync.json
        argv = shlex.split(scripts[argv[0]]) + argv[1:]
    if not argv or argv[0] in ("-h", "--help", "help") or argv[0] not in COMMANDS:
        _help()
        sys.exit(0 if not argv or argv[0] in ("-h", "--help", "help") else 2)
    try:
        COMMANDS[argv[0]](*argv[1:])
    except TypeError as e:
        if "positional argument" in str(e):
            sys.exit(f"Wrong arguments for '{argv[0]}'.\n{__doc__}")
        raise


if __name__ == "__main__":
    main()
