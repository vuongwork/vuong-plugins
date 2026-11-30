---
description: Soát test có sẵn (dev viết, TDD/superpowers sinh ra) trước khi tin — assert yếu, chỉ check mock, tautology, mock chính thứ đang test; đối chiếu với cases.md
argument-hint: "<thư mục/file test> [màn/feature]"
---

Review the existing tests at `$ARGUMENTS` (a scope name in the arguments selects its `cases.md`). The plugin is at
`${CLAUDE_PLUGIN_ROOT}` — use these paths, never another copy of the plugin:
- method: `${CLAUDE_PLUGIN_ROOT}/references/review-tests.md` › Existing tests;
- scan: `node "${CLAUDE_PLUGIN_ROOT}/core/review-tests.mjs" <tests> [--cases W/cases.md] --out W/existing-tests.md`;
- spec (xlsx / docx): `node "${CLAUDE_PLUGIN_ROOT}/core/read-spec.mjs" <files>` → `test-work/_spec/*.md`, cite its `Sheet!Cell` labels;
- filling Case / Matches Expected? / Verdict (`ok` · `weak` · `wrong`): one Write (the Write tool, never a heredoc or
  `sed -i`) of a `| # | Case | Matches Expected? | Verdict |` table, then
  `node "${CLAUDE_PLUGIN_ROOT}/core/fill-rows.mjs" W/existing-tests.md <that file>`.
Do not edit, rename or delete any test before the user records a Decision in `existing-tests.md`.
