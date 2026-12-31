---
description: Is my copy of the document mirror (REQ/BD/DD) behind the shared mirror or SharePoint, and who changed what last
---

Run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py" status` (Windows: `py -3` instead of `python3`, or `python` if
`py` is missing) from the current folder, and show its output to the user exactly as printed, in a code block.
If it says BEHIND, tell the user the command it suggests (`docs pull` for a team copy or when the GitLab runner syncs, `docs sync` for a sync operator without runner);
do not run it unless the user asks.
If it says `could not reach the shared mirror`, the copy may be old: say so, do not call it up to date.
