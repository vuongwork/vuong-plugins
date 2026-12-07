---
description: Open the change overview of the latest sync run (every changed document, by folder), or the visual report of one document
argument-hint: "[--runs N | --since YYYY-MM-DD|TAG] or \"<document>\" [version]"
---

`$DOCS` = `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py"` (Windows: `py -3` instead of `python3`, or `python`). Run from the current folder.

- **No document given** (the usual case: the user does not need to know which files changed): run `$DOCS view $ARGUMENTS` **in the background**. It serves a page on this machine only (127.0.0.1) and opens it in the browser: the documents of the latest sync run as a folder tree, new / changed / saved without change, who, when, and per sheet how many rows were edited, added or removed (sorted tables and renumbering are named). Each document links to its own report and its original file. A menu on the page switches to the last 3 runs, 7 or 30 days, or one earlier run. Tell the user the URL it printed; the page stops by itself after 30 minutes without use.
  - `--runs N`: the last N sync runs. `--since 2026-12-01`: every run from that date. `--since <tag>`: everything after a baseline tag.
- **A document given** (`"DD/(SCR001) Login"`, the document's folder inside the mirror): run `$DOCS view $ARGUMENTS`. It opens that version's visual report: the sheet drawn as in Excel, changed cells marked. Report the path it opened.
