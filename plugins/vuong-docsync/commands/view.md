---
description: Mở báo cáo trực quan (sheet vẽ như Excel, ô đổi được đánh dấu) của một tài liệu trong trình duyệt
argument-hint: "\"<tài liệu>\" [version]"
---

Run `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py" view $ARGUMENTS` (Windows: `py -3` instead of `python3`, or
`python`) from the current folder. `<tài liệu>` is the document's folder inside the mirror, e.g.
"DD/(SCR001) Login". If no document was given, list the document folders of the mirror (folders holding a
`CHANGES.html`) and ask which one. Report the path it opened.
