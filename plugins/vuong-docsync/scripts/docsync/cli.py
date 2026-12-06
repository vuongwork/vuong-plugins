"""docs: keep a git mirror of the project's Excel documents and show what changed.

Team commands (work on the mirror, no Microsoft account needed):
  docs status                         is the mirror / my copy behind?
  docs changes [-n N] [--since REF]   latest changes (REF = tag, commit or date 2026-12-01)
  docs blame <document> <sheet> [text]   who last changed each cell
  docs view <document> [version]      visual change report in the browser (cells marked on the sheet)
  docs open <document> [version]      open the original Excel file of that version
  docs baseline <name> [message]      tag the current state (e.g. REQ-v1.2-approved)

Sync operator (needs the Microsoft login):
  docs init [--client-id ID --tenant TENANT --folder LINK | --local FOLDER] [--mirror DIR] [--remote GIT_URL]
                                      set up a project A to Z: writes docsync.json here (never overwrites), signs in,
                                      checks folder / mirror / push, and says what is next. Run again any time.
  docs sync [--watch SECONDS] [--open] [--push]   fetch new versions -> convert -> commit;
                                      --open: open the new change report(s) in the browser
                                      --push: push the mirror to its git remote (GitLab) afterwards
  docs whoami | ls [folder] | versions <file> | logout

Without the Microsoft login (files downloaded / copied into a folder on this machine):
  docs sync --local <folder> [--new] [--watch SECONDS] [--open] [--push]
  docs status --local <folder>        or set "local": "<folder>" in docsync.json
                                      one version per changed file; who / when = the file's own
                                      "last saved by" property; saves between two runs merge into one.
                                      "X (1).xlsx" / "Copy of X.xlsx" count as X; a renamed file with the
                                      same content keeps its document; other new names need --new

Offline tools:
  docs convert <file.xlsx> <outdir>   text layers + coverage report
  docs diff <old.xlsx> <new.xlsx>     row-aligned, cell-level diff
  docs report <old.xlsx> <new.xlsx> [out.html]   visual change report for any two files

Settings: docsync.json next to the tool, or the file named by $DOCSYNC_CONFIG
(client_id, authority, folder = path or SharePoint folder link, local, mirror, cache, scripts).
"scripts": short names for long commands, like package.json, e.g.
  "scripts": {"check": "status --local local-src", "up": "sync --local local-src --open --push"}
  -> docs check, docs up (extra words are appended; paths are relative to docsync.json).
Sign-in is kept in $DOCSYNC_HOME (default ~/.docsync).
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def config() -> dict:
    from .settings import config_file, find_mirror, raw_config
    base = config_file().parent          # relative paths are relative to docsync.json
    cfg = raw_config()
    cfg.setdefault("folder", "DD")
    # the mirror: $DOCSYNC_MIRROR, else the mirror clone we are standing in, else docsync.json
    found = None if os.environ.get("DOCSYNC_MIRROR") else find_mirror()
    cfg["mirror"] = Path(os.environ["DOCSYNC_MIRROR"]).resolve() if os.environ.get("DOCSYNC_MIRROR") \
        else found or (base / cfg.get("mirror", "mirror")).resolve()
    cfg["cache"] = (base / cfg.get("cache", ".cache")).resolve()
    if cfg.get("local"):
        cfg["local"] = (base / Path(cfg["local"]).expanduser()).resolve()
    return cfg


def _local_folder(cfg: dict, args: tuple[str, ...]) -> Path | None:
    """--local <folder> on the command line, else "local" in docsync.json, else None (SharePoint)."""
    if "--local" in args:
        i = args.index("--local")
        if i + 1 >= len(args):
            sys.exit("--local needs a folder: docs sync --local <folder>")
        return Path(args[i + 1]).expanduser().resolve()
    return cfg.get("local")


def _doc_name(rel_path: str) -> str:
    return re.sub(r"\.(xlsx|xlsm)$", "", rel_path, flags=re.I)


def _author(v: dict) -> tuple[str, str, str]:
    u = (v.get("lastModifiedBy") or {}).get("user") or {}
    return (u.get("displayName") or u.get("email") or "unknown"), u.get("email", ""), u.get("id", "")


# ------------------------------------------------------------------ sync
def cmd_sync(*args: str) -> None:
    watch = int(args[args.index("--watch") + 1]) if "--watch" in args else 0
    while True:
        for report in _sync_once(args):
            print(f"  report: {report}")
            if "--open" in args:
                _open_file(report)
        if "--push" in args:
            _push()
        if not watch:
            return
        print(f"… next check in {watch}s (Ctrl+C to stop)", flush=True)
        time.sleep(watch)


def _push() -> None:
    """Push the mirror (commits + tags). Also retries what an earlier failed push left behind."""
    from .mirror import git
    repo = config()["mirror"]
    if not git(repo, "remote", check=False).split():
        sys.exit(f"--push: the mirror {repo} has no git remote. Add one: git -C \"{repo}\" remote add origin <url>")
    git(repo, "push", "--quiet", "--follow-tags", "origin", "HEAD")
    print("  pushed", flush=True)


def _sync_once(args: tuple[str, ...] = ()) -> list[Path]:
    """Mirror new versions. Returns the CHANGES.html of every document that got a new version."""
    from .mirror import init
    cfg = config()
    repo = cfg["mirror"]
    local = _local_folder(cfg, args)
    if local:
        from .local import sync_folder
        init(repo)
        t0 = time.time()
        print(f"[{time.strftime('%H:%M:%S')}] local folder '{local}'", flush=True)
        n_new, updated = sync_folder(repo, local, allow_new="--new" in args)
        print(f"  {n_new} new version(s) mirrored in {time.time() - t0:.1f}s" if n_new else "  up to date",
              flush=True)
        return updated
    from .graph import Graph
    from .mirror import commit_version, mirrored_versions, version_key
    g = Graph()
    init(repo)
    done = mirrored_versions(repo)
    files = g.list_files(cfg["folder"])
    t0, n_new, updated = time.time(), 0, []
    print(f"[{time.strftime('%H:%M:%S')}] {len(files)} file(s) in '{cfg['folder']}'", flush=True)
    for rel, item in files:
        doc = _doc_name(rel)
        versions = g.list_versions(item["id"])
        todo = [v for v in versions if version_key(doc, v["id"], v["lastModifiedDateTime"]) not in done]
        if not todo:
            continue
        cache = cfg["cache"] / doc
        cache.mkdir(parents=True, exist_ok=True)
        for v in todo:
            is_latest = v is versions[-1]
            stamp = re.sub(r"\D", "", v["lastModifiedDateTime"])
            path = cache / f"{v['id']}_{stamp}.xlsx"
            if not path.exists():
                path.write_bytes(g.download_version(item["id"], v["id"], current=is_latest))
            pdf = None
            if is_latest:
                try:
                    pdf = g.download_pdf(item["id"])
                except Exception as e:  # rendering is optional
                    print(f"  (render skipped: {str(e)[:80]})")
            name, email, uid = _author(v)
            meta = {"author": name, "email": email, "user_id": uid,
                    "modified": v["lastModifiedDateTime"], "version_id": v["id"]}
            print("  + " + commit_version(repo, doc, path, meta, item.get("webUrl", ""), pdf), flush=True)
            n_new += 1
        updated.append(repo / doc / "CHANGES.html")
    print(f"  {n_new} new version(s) mirrored in {time.time() - t0:.1f}s" if n_new else "  up to date", flush=True)
    return updated


# ------------------------------------------------------------------ team commands
def cmd_status(*args: str) -> None:
    from .mirror import git, mirrored_versions, version_key
    repo = config()["mirror"]
    if not (repo / ".git").exists():
        sys.exit(f"No mirror at {repo}. Clone it, or run `docs sync`.")
    last = git(repo, "log", "-1", "--format=%ad · %an · %s", "--date=format:%Y-%m-%d %H:%M").strip()
    print(f"Mirror: {repo}\nLast change: {last}")
    local = _local_folder(config(), args)
    if local:   # sync operator, local folder (even when the mirror has a remote): compare the files
        from .local import file_props, plan, print_plan_notes
        pl = plan(repo, local, allow_new="--new" in args)
        print_plan_notes(pl)
        pending = [f"  - {doc} (last saved by {file_props(p)[0]} at {file_props(p)[1]})" + (f"; {n}" if n else "")
                   for doc, p, n in pl.todo]
        if pending:
            print(f"⚠ BEHIND the local folder by {len(pending)} file(s). Run: docs sync --local \"{local}\"")
            print("\n".join(pending))
            sys.exit(1)
        print("✓ Mirror is up to date with the local folder." + (" (new documents above not included)" if pl.new_skipped else ""))
        return
    from .settings import raw_config
    upstream = git(repo, "rev-parse", "--abbrev-ref", "@{u}", check=False).strip()
    operator = bool(os.environ.get("DOCSYNC_CLIENT_ID") or raw_config().get("client_id"))
    behind_any = False
    if upstream:   # compare with the shared remote (team member, and the operator too)
        git(repo, "fetch", "-q", check=False)
        behind = git(repo, "rev-list", "--count", "HEAD..@{u}", check=False).strip() or "0"
        if behind != "0":
            behind_any = True
            print(f"⚠ BEHIND the shared mirror by {behind} version(s). Run: git -C \"{repo}\" pull")
            print(git(repo, "log", "--format=  - %an: %s", "HEAD..@{u}"))
        else:
            print("✓ Up to date with the shared mirror.")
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
    pending = []
    for rel, item in g.list_files(config()["folder"]):
        doc = _doc_name(rel)
        for v in g.list_versions(item["id"]):
            if version_key(doc, v["id"], v["lastModifiedDateTime"]) not in done:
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
                print(git(repo, "show", f"{c}:{path}"))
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
    log = git(repo, "log", "--format=%H %s", "--", f"{doc}/source.xlsx").splitlines()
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
    data = subprocess.run(["git", "-C", str(repo), "show", f"{commit}:{doc}/{name}"],
                          capture_output=True).stdout
    if not data:
        sys.exit(f"{name} not found for '{doc}' v{vid}")
    out = STATE_DIR / "open" / f"{re.sub(r'[^\w.()-]+', '_', doc)}_v{vid}{suffix}"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_bytes(data)
    return out


def cmd_open(doc: str, version: str | None = None) -> None:
    """Open the original Excel file of a version (read-only copy)."""
    _open_file(_extract(doc, version, "source.xlsx", ".xlsx"))


def cmd_view(doc: str, version: str | None = None) -> None:
    """Open the visual change report of a version in the browser."""
    report = _extract(doc, version, "CHANGES.html", ".html")
    # the report's "Mở file gốc" button links to source.xlsx next to it: put that version's file there
    folder = report.with_suffix("")
    folder.mkdir(exist_ok=True)
    (folder / "CHANGES.html").write_bytes(report.read_bytes())
    report.unlink()
    xlsx = _extract(doc, version, "source.xlsx", ".xlsx")
    (folder / "source.xlsx").write_bytes(xlsx.read_bytes())
    _open_file(folder / "CHANGES.html")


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
INIT_FLAGS = {"--client-id": "client_id", "--tenant": "authority", "--folder": "folder", "--local": "local",
              "--mirror": "mirror"}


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
        if a not in INIT_FLAGS and a != "--remote":
            sys.exit(f"init: unknown option {a}. Options: {', '.join([*INIT_FLAGS, '--remote'])}")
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
        if sys.stdin.isatty() and not ({"client_id", "folder"} <= vals.keys() or "local" in vals):
            print("From IT (the app registered for docsync in the company tenant). Enter to skip if not yet:")
            for key, q in (("client_id", "  Application (client) ID: "), ("authority", "  Directory (tenant) ID: "),
                           ("folder", "  SharePoint folder link: ")):
                if key not in vals and (ans := input(q).strip()):
                    vals[key] = ans
            if "folder" not in vals and "local" not in vals and \
                    (ans := input("  No IT app yet: folder with the Excel files on this machine: ").strip()):
                vals["local"] = ans
            if remote is None and (ans := input("  Git URL of the mirror repo (Enter: later): ").strip()):
                remote = ans
        if "client_id" in vals:
            vals.setdefault("authority", "organizations")
        if {"client_id", "folder"} <= vals.keys() or "local" in vals:
            vals.setdefault("mirror", "mirror")
            target.write_text(json.dumps(vals, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(f"  wrote {target}\n")
    os.environ["DOCSYNC_CONFIG"] = str(target.resolve())
    from .settings import raw_config
    raw = raw_config()
    done = True
    print("Checklist:")
    done &= _step(bool(shutil.which("git")), "git installed", "install git")
    done &= _step(sys.version_info >= (3, 10), "Python 3.10+", "install Python 3.10 or newer")
    done &= _step(target.exists(), f"settings: {target}",
                  "ask IT for an app (see 'What to ask IT' in the plugin README), then: "
                  "docs init --client-id <ID> --tenant <tenant ID> --folder \"<SharePoint folder link>\"\n"
                  "        or, until then: docs init --local <folder with the Excel files>")
    if not target.exists():
        print("\nNext: the ✗ line above.")
        sys.exit(1)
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
            done &= _step(n > 0, f"SharePoint: signed in as {who}, {n} Excel file(s) in the folder",
                          "check the folder link in docsync.json and that this account can open it")
        except SystemExit as e:
            done &= _step(False, "SharePoint sign-in", str(e))
    else:
        _step(None, "SharePoint: no IT app yet (local folder mode)")
    if cfg.get("local"):
        from .local import list_files
        n = len(list_files(Path(cfg["local"]))) if Path(cfg["local"]).is_dir() else 0
        done &= _step(n > 0, f"local folder: {n} Excel file(s) in {cfg['local']}",
                      "download the Excel files there (from the file list: select → Download), same sub-folders")
    if remote and not git(repo, "remote", check=False).split():
        git(repo, "remote", "add", "origin", remote)
    url = git(repo, "remote", "get-url", "origin", check=False).strip()
    done &= _step(bool(url), f"mirror: {repo}" + (f" → {url}" if url else ""),
                  "create an empty repo for the mirror (team: read access only), then "
                  "docs init --remote <git url>")
    if url:
        reach = subprocess.run(["git", "-C", str(repo), "ls-remote", "-q", "origin"], capture_output=True, text=True)
        done &= _step(reach.returncode == 0, "mirror repo reachable",
                      "add this machine's SSH key to the mirror repo as a deploy key WITH write access "
                      "(or set core.sshCommand of the mirror to use that key): " + reach.stderr.strip()[:120])
    versions = len(git(repo, "log", "--format=%H", "--", "*/source.xlsx", check=False).split())
    done &= _step(versions > 0, f"first sync: {versions} version(s) in the mirror", "docs sync --open")
    if url and versions:
        ahead = git(repo, "rev-list", "--count", "@{u}..HEAD", check=False).strip()
        done &= _step(ahead == "0", "mirror pushed", "docs sync --push   (protect main: only the deploy key pushes)")
    _step(None, "scheduled sync (optional): a CI runner, see 'Scheduled sync' in the plugin README")
    if not done:
        print("\nNext: the first ✗ line above, then run docs init again.")
        sys.exit(1)
    print("\nAll set. Team members: clone the mirror, open Claude Code in it, ask.")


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
    from .diff import diff_files
    print(diff_files(Path(old), Path(new)))


COMMANDS = {"init": cmd_init, "sync": cmd_sync, "status": cmd_status, "changes": cmd_changes, "blame": cmd_blame,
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
