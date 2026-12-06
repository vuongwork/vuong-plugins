---
description: Mirror tài liệu (REQ/BD/DD) có đang cũ so với GitLab / SharePoint không, và ai vừa sửa gì
---

Run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py" status` (Windows: `py -3` instead of `python3`, or `python` if
`py` is missing) from the current folder, and show its output to the user exactly as printed, in a code block.
If it says BEHIND, tell the user the command it suggests (`git pull` for a team copy, `docs sync` for the sync operator);
do not run it unless the user asks.
