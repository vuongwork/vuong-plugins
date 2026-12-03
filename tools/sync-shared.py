#!/usr/bin/env python3
"""Copy the shared code of this repo into the plugins that use it, or check that the copies match.

Each plugin must work when installed alone, so it cannot import code from another plugin or from the repo root at run
time. The shared code has one source (shared/<group>/) and a generated copy in every plugin listed for it in
tools/sync-shared.json:  shared/<group>/*.py  ->  plugins/<p>/skills/<p>/scripts/_shared/*.py

  python3 tools/sync-shared.py           write the copies (adds a "generated" header line, removes copies whose source
                                         is gone, makes the copies read-only)
  python3 tools/sync-shared.py --check   change nothing; exit 1 and list every copy that differs, is missing or is
                                         left over (the pre-commit hook in .githooks/ runs this)

Edit the source in shared/, never a copy. A shared module must not have the name of a script of a plugin it is copied
into (both folders are on sys.path): the sync stops when it does.

Optional keys of a group in tools/sync-shared.json (the 'docread' group uses none of them):
  "skip": [names]        entries of the source folder that are not copied (e.g. a "test" folder)
  "files": [paths]       more files to copy, given from the repo root (e.g. "schemas/ids.v1.schema.json"); a .json
                         file is copied byte for byte (JSON has no comment for a header)
  "pluginDest": "dir"    copy into plugins/<p>/<dir> instead of plugins/<p>/skills/<p>/scripts/_shared; the folder
                         belongs to the group only, so no name clash check is needed
Copied kinds: .py and .mjs (header line '# ...' or '// ...'), .json (no header).
"""
import json, os, stat, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONFIG = os.path.join(ROOT, 'tools', 'sync-shared.json')
HEADER = '{c} GENERATED from {src} by tools/sync-shared.py. Do not edit this copy: edit {src}, then run that script.\n'
COMMENT = {'.py': '#', '.mjs': '//'}
SKIP = {'__pycache__', '.gitignore'}


def expected(src_rel, data):
    """The copy of a source file: the header line after the shebang line, if any. A .json file is copied as is."""
    ext = os.path.splitext(src_rel)[1]
    if ext not in COMMENT:
        return data
    text = data.decode('utf-8')
    head = HEADER.format(c=COMMENT[ext], src=src_rel)
    if text.startswith('#!'):
        first, _, rest = text.partition('\n')
        return (first + '\n' + head + rest).encode('utf-8')
    return (head + text).encode('utf-8')


def plan():
    """[(plugin, dest folder, {file name: expected bytes})] and the problems found while reading the sources."""
    with open(CONFIG, encoding='utf-8') as f:
        cfg = json.load(f)
    out, problems = [], []
    for group, g in cfg.items():
        src = os.path.join(ROOT, g['source'])
        files = {}
        skip = SKIP | set(g.get('skip', []))
        for n in sorted(os.listdir(src)):
            if n in skip:
                continue
            if os.path.splitext(n)[1] not in COMMENT or not os.path.isfile(os.path.join(src, n)):
                problems.append(f'{g["source"]}/{n}: only .py and .mjs files are copied; move it out of {g["source"]} '
                                f'or list it under "skip"')
                continue
            with open(os.path.join(src, n), 'rb') as f:
                files[n] = expected(f'{g["source"]}/{n}', f.read())
        for rel in g.get('files', []):
            n = os.path.basename(rel)
            if os.path.splitext(n)[1] not in (*COMMENT, '.json') or not os.path.isfile(os.path.join(ROOT, rel)):
                problems.append(f'{group}: "files" entry {rel} is missing or not a .py, .mjs or .json file')
                continue
            if n in files:
                problems.append(f'{group}: two files named {n} would be copied to the same folder')
                continue
            with open(os.path.join(ROOT, rel), 'rb') as f:
                files[n] = expected(rel, f.read())
        for p in g['plugins']:
            if 'pluginDest' in g:
                if not os.path.isdir(os.path.join(ROOT, 'plugins', p)):
                    problems.append(f'{group}: plugins/{p} does not exist')
                    continue
                out.append((p, os.path.join(ROOT, 'plugins', p, g['pluginDest']), files))
                continue
            scripts = os.path.join(ROOT, 'plugins', p, 'skills', p, 'scripts')
            if not os.path.isdir(scripts):
                problems.append(f'{group}: plugins/{p}/skills/{p}/scripts does not exist')
                continue
            clash = sorted(n for n in files if os.path.exists(os.path.join(scripts, n)))
            if clash:
                problems.append(f'{group}: plugins/{p}/skills/{p}/scripts already has {", ".join(clash)} — rename one '
                                f'side (both folders are on sys.path)')
            out.append((p, os.path.join(scripts, g.get('dest', '_shared')), files))
    return out, problems


def _rel(path):
    return os.path.relpath(path, ROOT).replace(os.sep, '/')


def diff(dest, files):
    """(changed or missing, left over) file names of one copy folder."""
    bad = []
    for n, data in files.items():
        p = os.path.join(dest, n)
        try:
            with open(p, 'rb') as f:
                if f.read() == data:
                    continue
        except OSError:
            pass
        bad.append(n)
    have = {n for n in os.listdir(dest) if n not in SKIP} if os.path.isdir(dest) else set()
    return bad, sorted(have - set(files))


def write(path, data):
    if os.path.exists(path):
        os.chmod(path, stat.S_IMODE(os.stat(path).st_mode) | stat.S_IWUSR)
    with open(path, 'wb') as f:
        f.write(data)
    try:                                         # read-only: an edit by mistake needs a deliberate chmod first
        os.chmod(path, stat.S_IMODE(os.stat(path).st_mode) & ~(stat.S_IWUSR | stat.S_IWGRP | stat.S_IWOTH))
    except OSError:
        pass


def main():
    check = '--check' in sys.argv[1:]
    targets, problems = plan()
    for msg in problems:
        print('sync-shared:', msg, file=sys.stderr)
    if problems:
        return 1
    dirty = 0
    for plugin, dest, files in targets:
        bad, extra = diff(dest, files)
        if check:
            for n in bad:
                print(f'differs from its source or missing: {_rel(os.path.join(dest, n))}')
            for n in extra:
                print(f'no source in shared/ (left over): {_rel(os.path.join(dest, n))}')
            dirty += len(bad) + len(extra)
            continue
        os.makedirs(dest, exist_ok=True)
        for n in bad:
            write(os.path.join(dest, n), files[n])
        for n in extra:
            p = os.path.join(dest, n)
            os.chmod(p, stat.S_IMODE(os.stat(p).st_mode) | stat.S_IWUSR)
            os.remove(p)
        print(f'{plugin}: {len(bad)} written, {len(extra)} removed, {len(files) - len(bad)} already up to date '
              f'-> {_rel(dest)}')
    if check:
        if dirty:
            print('sync-shared: copies out of date. Run: python3 tools/sync-shared.py, then git add the copies.',
                  file=sys.stderr)
            return 1
        print(f'sync-shared: {sum(len(f) for _, _, f in targets)} copies match their source')
    return 0


if __name__ == '__main__':
    sys.exit(main())
