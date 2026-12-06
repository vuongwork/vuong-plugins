---
description: (Sync operator) fetch new versions from SharePoint or a local folder → convert → one commit per version in the mirror
argument-hint: "[--local <folder> [--new]] [--open] [--push]"
---

This is for the person or server that runs the sync; team members use `git pull` instead.
Run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py" sync $ARGUMENTS` (Windows: `py -3` instead of `python3`, or
`python`) from the folder holding `docsync.json`, or with `DOCSYNC_CONFIG` set.
- The first sign-in prints a Microsoft device-login message (a URL and a code): show it to the user exactly, and wait.
- `--local <folder>` (or `"local"` in `docsync.json`) reads Excel files from a folder on this machine instead of
  SharePoint: no Microsoft sign-in. Who / when then come from the file's "last saved by" property; tell the user so.
  "X (1).xlsx" / "Copy of X.xlsx" count as X; a renamed file with the same content keeps its document. Lines with
  `?` are new file names that were NOT mirrored: show them, and pass `--new` only if the user confirms they are
  really new documents.
- Only pass `--push` if the user asked for it in this conversation: it publishes the mirror to its git remote.
Show the output lines starting with `+`, `report:` and the final summary.
