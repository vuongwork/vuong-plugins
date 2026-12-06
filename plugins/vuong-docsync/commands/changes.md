---
description: Latest changes of the documents, cell by cell (e.g. /vuong-docsync:changes -n 3, --since DD-v1.0-approved)
argument-hint: "[-n N] [--since <tag or date>]"
---

Run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py" changes $ARGUMENTS` (Windows: `py -3` instead of `python3`, or
`python`) from the current folder. Then summarise for the user, in their language:
- per document and version: who changed it and when;
- every content change: sheet, cell, old → new (the `@@ … · formatting only @@` blocks in one line per sheet);
- anything marked ⚠ in the output.
Keep cell references exact. Do not guess what a change means; if you add an interpretation, say it is one.
