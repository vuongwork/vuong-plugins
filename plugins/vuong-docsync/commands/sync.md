---
description: (Sync operator) fetch new versions from SharePoint → convert → one commit per version in the mirror
argument-hint: "[--open] [--push]"
---

This is for the person or server that runs the sync; team members use `git pull` instead.
Run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py" sync $ARGUMENTS` (Windows: `py -3` instead of `python3`, or
`python`) from the folder holding `docsync.json`, or with `DOCSYNC_CONFIG` set.
- The first sign-in prints a Microsoft device-login message (a URL and a code): show it to the user exactly, and wait.
- Lines `= … same content as a version already mirrored` / `! … older than the newest version in the mirror` are
  SharePoint versions looked at and not mirrored (recorded, not looked at again): nothing is wrong.
- Only pass `--push` if the user asked for it in this conversation: it publishes the mirror to its git remote.
- Each file prints one progress line `[k/N] pct … (~time left)`. A few seconds per file the first time (3–5 s on average), so with
  more than 20 files to do, run it in the background and give the user a short progress update now and then.
  A line `! skipped <document>` is a file that could not be read (password, damaged, other format): the other documents go on; the
  newer versions of that document wait for it, and the output gives the line that gives the version up. Never add that
  line unless the user decides so.
- `! <document>: could not fetch …` = SharePoint did not give the file: the others go on (and are pushed), the command
  ends with an error, and the next sync tries again.
Show the `+` / `! skipped` lines (or a count when there are many), `report:` and the final summary.
