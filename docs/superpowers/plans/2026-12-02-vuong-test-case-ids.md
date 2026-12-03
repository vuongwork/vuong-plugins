# vuong-test: ID test case theo quy chuẩn ID của vuong-design Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every case ID is `TC-<anchor>-<NN>`, a new `UI` column names the design IDs a case touches, and a failed case in the report shows the design node (cropped export image) and the `file:line` in the app code.

**Architecture:** One pure module `core/case-id.mjs` owns the ID rule. `core/design-data.mjs` finds and reads the project's `design-data.json` (contract path). `lintCases` gains the ID / `UI` checks. `collect.mjs` resolves `UI` IDs to code lines (`core/code-ref.mjs`) for failed cases only; `render-html.mjs` draws the "Design & code" block. `core/test-cases-json.mjs` writes the contract file `test-cases.json`.

**Tech Stack:** Node ≥ 18, no npm dependency (vuong-test rule); tests in `test/selftest.mjs` (`section` / `check`).

**Spec:** `docs/superpowers/specs/2026-12-02-vuong-test-ui-check-design.md` (§7.0, §7.6, §10.6, §10.7)

## Global Constraints

- ID form `TC-<anchor>-<NN>`: `NN` = 2 digits, 3 above 99; or the fixed tail `UI` (one `ui` case per frame). Matches `ids.v1` `TC` (`^TC-[0-9A-Za-z]+(-[0-9A-Za-z]+)*$`) and the cases.md rule `^[A-Za-z][\w.\- ]*$`.
- Anchor kinds: a frame code present in design-data → `frame`; starts with `API-` → `api`; anything else → `scope`. (vuong-design plan 11 Task 1 guarantees no frame code starts with a contract prefix.)
- Old IDs stay valid: one lint **warning per file**, never an error, never renumbered.
- design-data path: `contracts.config.json` `paths.designData` from the repo root, default `design/design-data.json` (`contracts/contracts-lib.mjs` `DEFAULT_PATHS`; import it, do not copy).
- Design ID attribute: `test.config.json` `ui.idAttr`, default `data-vd-id`.
- Report stays one self-contained HTML file (images embedded), as today.
- UI copy in English (as `render-html.mjs`). No customer names in fixtures.

## Spec gaps found while planning (decided here, tell the user)

1. Spec §7.6 says the code search uses `core/source-paths.mjs`. That module maps **spec documents** (`spec-sources.md`), not app code. This plan adds `test.config.json` `ui.sourceDirs` (default: `["src"]` when it exists, else the repo root) and a new `core/code-ref.mjs`.
2. vuong-test has **no writer** for `test-cases.json` today (only `contracts/ready.mjs` / `contracts-lib.mjs` read it). Task 6 adds `core/test-cases-json.mjs`, run at step 5 right after approval.

## Review Focus

- A `UI` cell with spaces, backticks or `;` instead of `,` (`` `AUTH-01-M-AU-06`; AUTH-01-M ``): parsed the same as `AUTH-01-M-AU-06, AUTH-01-M` (test in Task 2).
- design-data present but the case's frame code was renamed in vuong-design: error names the case and the missing frame, not a crash (test in Task 2).
- A design ID used by list rows appears on many elements in the code (`data-vd-id` on a row template): code-ref returns every `file:line`, capped at 5 with "+k more" (test in Task 4).
- Source tree with `node_modules`, `dist`, `.git`, `test-work`: never scanned; a 50 MB tree must not be read on every collect — only failed cases' IDs are searched, one pass over the files (test in Task 4 asserts the skip list).
- `export/<frame>.png` missing (export ran with `--no-images`): the block shows ID and `file:line` without image, no error (test in Task 5).

---

### Task 1: Quy tắc ID case (`core/case-id.mjs`)

**Files:**
- Create: `plugins/vuong-test/core/case-id.mjs`
- Test: `plugins/vuong-test/test/selftest.mjs` (new `section("case-id")`)

**Interfaces:**
- Produces:
  - `parseCaseId(id: string) -> { anchor: string, n: number | null, ui: boolean } | null` — `null` when not `TC-<anchor>-<NN|UI>`.
  - `anchorKind(anchor: string, frames: Set<string> | null) -> 'frame' | 'api' | 'scope'` — `frames` null (no design-data) → never `'frame'`.
  - `nextCaseId(anchor: string, ids: string[]) -> string` — next free number for that anchor; numbers of dropped cases count as used (caller passes IDs from the case table and from Not covered `dropped` lines).

- [ ] **Step 1: Write the failing checks**

```js
section("case-id");
{
  const { parseCaseId, anchorKind, nextCaseId } = await import("../core/case-id.mjs");
  check("frame case", JSON.stringify(parseCaseId("TC-AUTH-01-M-03")) === JSON.stringify({ anchor: "AUTH-01-M", n: 3, ui: false }));
  check("api case", parseCaseId("TC-API-ORD-CREATE-02").anchor === "API-ORD-CREATE");
  check("3 digits above 99", parseCaseId("TC-PRICING-105").n === 105);
  check("ui case", JSON.stringify(parseCaseId("TC-AUTH-01-M-UI")) === JSON.stringify({ anchor: "AUTH-01-M", n: null, ui: true }));
  check("old / bad forms", ["X-001", "TC-AUTH", "TC-AUTH-1", "TC-AUTH-0001", "tc-AUTH-01"].every((x) => parseCaseId(x) === null));
  const F = new Set(["AUTH-01-M"]);
  check("anchor kinds", anchorKind("AUTH-01-M", F) === "frame" && anchorKind("API-ORD-CREATE", F) === "api" && anchorKind("PRICING", F) === "scope" && anchorKind("AUTH-01-M", null) === "scope");
  check("next number never reuses", nextCaseId("AUTH-01-M", ["TC-AUTH-01-M-01", "TC-AUTH-01-M-03", "TC-AUTH-01-M-UI"]) === "TC-AUTH-01-M-04");
  check("first number", nextCaseId("PRICING", []) === "TC-PRICING-01");
}
```

- [ ] **Step 2: Run** `node plugins/vuong-test/test/selftest.mjs` → the new checks FAIL (module missing).
- [ ] **Step 3: Implement** `case-id.mjs` (regex `^TC-(.+)-(\d{2,3}|UI)$`; a 3-digit number below 100 is not valid, e.g. `TC-X-005`).
- [ ] **Step 4: Run** selftest → `0 failed`.
- [ ] **Step 5: Commit** `feat(vuong-test): case ID rule TC-<anchor>-<NN>`.

---

### Task 2: Cột `UI` và các kiểm trong `lint-cases`

**Files:**
- Create: `plugins/vuong-test/core/design-data.mjs`
- Modify: `plugins/vuong-test/core/parsers.mjs:83-102` (`ui` column), `plugins/vuong-test/core/cases-check.mjs:20-80` (`lintCases`), `plugins/vuong-test/core/source-paths.mjs:12` (export `repoRoot`), `plugins/vuong-test/core/lint-cases.mjs` (pass design-data)
- Test: `selftest.mjs` `section("lint-cases")`

**Interfaces:**
- Consumes: `parseCaseId`, `anchorKind` (Task 1); `DEFAULT_PATHS` from `contracts/contracts-lib.mjs`.
- Produces:
  - `findDesignData(W: string) -> { file: string, dir: string, data: object } | null` (repo root via `repoRoot(W)`; `contracts.config.json` `paths.designData` else default). `dir` = folder of the file (export images and `tokens.json` sit there).
  - `designIndex(data) -> { frames: Set<string>, ids: Map<string, { frame: string, box, kind }> , scrOf: Map<frame, scr> }`.
  - `parseCases` case gets `ui: string[]` (split on `,` `;` whitespace, backticks removed, `—`/`-` = empty).
  - `lintCases(file, { requireApproval, design })` where `design = findDesignData(...)` or `null`; `lint-cases.mjs` passes it.

- [ ] **Step 1: Write the failing checks** (fixture `w("lc/design/design-data.json", …)` with frames `AUTH-01-M` (nodes `AUTH-01-M`, `AUTH-01-M-AU-06`) and a `contracts.config.json` pointing at it)

```js
check("new IDs + UI column: clean", lint([["TC-AUTH-01-M-01", "e2e", …, ui: "AUTH-01-M-AU-06"], ["TC-API-ORD-CREATE-01", "api", …, ui: ""], ["TC-PRICING-01", "ut", …, ui: ""]]).code === 0);
check("UI ID not in design-data → error", /case TC-AUTH-01-M-02: UI "AUTH-01-M-ZZ-09" is not in design-data\.json/.test(out));
check("frame anchor not in design-data → error", /case TC-AUTH-09-M-01: frame AUTH-09-M is not in design-data\.json/.test(out));
check("frame case with empty UI → error", /case TC-AUTH-01-M-03: UI empty — name the frame or the nodes the case uses/.test(out));
check("old IDs → one warning for the file", (out.match(/IDs not in the TC-<anchor>-<NN> form/g) || []).length === 1 && code === 0);
check("no design-data → one warning, no UI errors", /design-data\.json not found .* UI column not checked/.test(out));
check("UI cell separators", parseCases(f).cases[0].ui.join("|") === "AUTH-01-M-AU-06|AUTH-01-M");  // cell "`AUTH-01-M-AU-06`; AUTH-01-M"
```

- [ ] **Step 2: Run** selftest → new checks FAIL.
- [ ] **Step 3: Implement**
  - Messages exactly as in the checks; the old-ID warning lists up to 3 examples: `` IDs not in the TC-<anchor>-<NN> form (X-001, X-002, …): kept as they are; new cases use the new form ``.
  - Frame anchor + `UI` empty is an error only when `design` is present (without it a frame anchor cannot be told from a scope).
  - `ui` layer cases: ID must be `TC-<frame>-UI` (error otherwise, when `design` is present).
- [ ] **Step 4: Run** selftest → `0 failed` (old `lint-cases` checks unchanged).
- [ ] **Step 5: Commit** `feat(vuong-test): UI column of cases.md checked against design-data`.

---

### Task 3: `page-map` in ID thiết kế, `import-cases` dùng dạng mới

**Files:**
- Modify: `plugins/vuong-test/core/page-map.mjs:65-90,124` (selector order, new column), `plugins/vuong-test/core/run.mjs:368-380` (pass `--id-attr` from config), `plugins/vuong-test/core/import-cases.mjs:80` (default `idFormat`), `plugins/vuong-test/templates/test.config.json` (`idFormat`, new `ui` block)
- Test: `selftest.mjs` sections `import-cases / export-cases` and the page-map check if one exists (else add a static-HTML check run with Playwright only when `VT_PLAYWRIGHT_FROM` is set, as other browser checks do)

**Interfaces:**
- Produces: `page-map.mjs --id-attr <name>` (default `data-vd-id`); table header `| Selector | UI ID | Element | Text / label | State |`; `selectorOf` returns `[<idAttr>="<v>"]` first when that value is unique on the page. Template config: `"ui": { "idAttr": "data-vd-id", "sourceDirs": ["src"] }`.

- [ ] **Step 1: Write the failing checks**
  - import: a tester sheet row `no = 7`, `--scope AUTH-01-M`, no `idFormat` in the template → `cases.md` contains `| TC-AUTH-01-M-07 |` (with the default format an all-digit `{no}` is padded to 2 digits so the ID passes `parseCaseId`; a non-digit `{no}` is kept as written and gets the old-ID warning).
  - import with explicit `idFormat: "{scope}-{no}"` keeps the old form (check: `| AUTH-01-M-7 |`).
  - page-map (browser check): a page with `<button data-vd-id="AUTH-01-M-AU-06" data-testid="go">` → row starts `| [data-vd-id="AUTH-01-M-AU-06"] | AUTH-01-M-AU-06 |`.
- [ ] **Step 2: Run** selftest → FAIL.
- [ ] **Step 3: Implement** as in Interfaces; padding only for the default format.
- [ ] **Step 4: Run** selftest → `0 failed`.
- [ ] **Step 5: Commit** `feat(vuong-test): page-map shows design IDs; imported cases get TC-<scope>-<NN>`.

---

### Task 4: Từ ID thiết kế tới `file:dòng` (`core/code-ref.mjs`, `collect.mjs`)

**Files:**
- Create: `plugins/vuong-test/core/code-ref.mjs`
- Modify: `plugins/vuong-test/core/collect.mjs` (after `casesWithStatus`, line ~175), `plugins/vuong-test/kit/e2e-kit.mjs:205-215` (record the design ID of the failing selector)
- Test: `selftest.mjs` new `section("code-ref")`, existing `section("collect")`, `section("kit/e2e-kit.mjs")`

**Interfaces:**
- Produces:
  - `codeRefs(ids: string[], roots: string[], { attr = "data-vd-id", max = 5 }) -> Map<string, { refs: {file, line}[], more: number }>` — one pass over files with extensions `.js .jsx .ts .tsx .vue .svelte .html .astro .cshtml .jsp .erb`; skips `node_modules .git dist build out coverage test-work .next .nuxt`; matches `attr="ID"`, `attr='ID'`, `attr={"ID"}`, `attr: "ID"`; `file` relative to the repo root.
  - results.json case (failed only): `design: { frame, ids: [{ id, frame, box, image }], code: { [id]: { refs, more } } }` — `image` = path of `export/<frame>.png` relative to results.json, or `null`.
  - e2e-kit test record: `uiIds: string[]` = IDs found in the error text by `/\[data-vd-id=["']([^"']+)["']\]/g` (attr from env `VT_UI_ID_ATTR`, default `data-vd-id`).

- [ ] **Step 1: Write the failing checks**

```js
check("code-ref finds every line, skips node_modules", (() => { /* src/a.vue line 3 has data-vd-id="AUTH-01-M-AU-06", node_modules/x.js has it too */
  const m = codeRefs(["AUTH-01-M-AU-06"], [root], {}); return m.get("AUTH-01-M-AU-06").refs.map((r) => `${r.file}:${r.line}`).join() === "src/a.vue:3"; })());
check("code-ref caps at 5 and counts the rest", codeRefs([id], [rootWith7], {}).get(id).more === 2);
check("collect: failed case gets design + code", R.cases.find((c) => c.id === "TC-AUTH-01-M-01").design.code["AUTH-01-M-AU-06"].refs.length === 1);
check("collect: passed case has no design block", !("design" in R.cases.find((c) => c.status === "passed")));
check("e2e-kit: failing selector → uiIds", rec.uiIds.join() === "AUTH-01-M-AU-06");
```

- [ ] **Step 2: Run** selftest → FAIL.
- [ ] **Step 3: Implement.** `collect.mjs` reads `ui.sourceDirs` / `ui.idAttr` from `test.config.json` (`loadConfig`, non-strict), `findDesignData` from Task 2; IDs searched = union of failed cases' `ui` and their tests' `uiIds`.
- [ ] **Step 4: Run** selftest → `0 failed`.
- [ ] **Step 5: Measure** `codeRefs` time on a real app tree (the app sample of spec §10.4 when it exists, else this repo's `plugins/` as a stand-in): files scanned, ms. Report the number.
- [ ] **Step 6: Commit** `feat(vuong-test): failed cases resolve design IDs to file:line`.

---

### Task 5: Khối "Design & code" trong report

**Files:**
- Modify: `plugins/vuong-test/core/render-html.mjs` (failed test / case detail), `plugins/vuong-test/core/report-style.mjs` (crop box style; corners square, `border-radius: 0`)
- Test: `selftest.mjs` `section("render-html")`

**Interfaces:**
- Consumes: `case.design` (Task 4).
- Produces: for each failed case with `design`, a block after the test detail:
  `Design & code` · per ID: the ID (monospace), frame code, a crop of the frame image (the PNG embedded once per frame as a data URI; crop by CSS `background-position` / `background-size` from `box` and `size.w` of the frame, scale = png width / `size.w`, read from the PNG header, red outline on the node), then the `file:line` list (`+k more`).

- [ ] **Step 1: Write the failing checks**
  - report HTML of a fixture with one failed case contains `Design & code`, `AUTH-01-M-AU-06`, `src/a.vue:3`, and exactly one `data:image/png;base64,` for two IDs of the same frame.
  - fixture with `image: null` → block present, no `<img`/background image, no exception.
- [ ] **Step 2: Run** selftest → FAIL.
- [ ] **Step 3: Implement.** PNG width/height from the IHDR bytes (16–23), no image library.
- [ ] **Step 4: Run** selftest → `0 failed`; open the fixture report once with the browser check helper and confirm the crop shows the node (screenshot saved under the test temp dir, path printed).
- [ ] **Step 5: Commit** `feat(vuong-test): report shows the design crop and code lines of a failed case`.

---

### Task 6: `test-cases.json` (hợp đồng §5.3)

**Files:**
- Create: `plugins/vuong-test/core/test-cases-json.mjs`
- Test: `selftest.mjs` new `section("test-cases-json")`; also run `contracts/ready.mjs` on the fixture

**Interfaces:**
- Consumes: `parseCases`, `parseCaseId`, `anchorKind`, `findDesignData`, `designIndex`; `ID_TOKEN` from `contracts/contracts-lib.mjs`.
- Produces: CLI `node core/test-cases-json.mjs W/cases.md [--out <file>]` (default: contract path `testCases`, `test/test-cases.json` from the repo root). Merges by case ID into the existing file (cases of other scopes kept); `module` = scope of cases.md; `title` = Flow cell; `refs` = frame `scr` (when the anchor is a frame with `scr`) + the anchor when it is an `API-…` ID + every `AC-`/`REQ-` ID in the Source cell. A case with no ref is not written and is listed on stdout (`no ref: TC-PRICING-01 — add AC-/REQ- to Source`).

- [ ] **Step 1: Write the failing checks**: refs of the three anchor kinds; merge keeps another module's case; `contracts/ready.mjs` on the fixture reports no `TC trỏ tới ID không tồn tại` for refs that exist.
- [ ] **Step 2: Run** selftest → FAIL.
- [ ] **Step 3: Implement**; schema check with `contracts/schema-check.mjs` if a `test-cases` schema exists, else the shape above.
- [ ] **Step 4: Run** selftest → `0 failed`.
- [ ] **Step 5: Commit** `feat(vuong-test): write test-cases.json (contract 5.3) from approved cases`.

---

### Task 7: Template, SKILL, tài liệu, phiên bản

**Files:**
- Modify: `plugins/vuong-test/templates/cases.md` (examples use `TC-…`, new `UI` column, the ID / `UI` explanation lines), `plugins/vuong-test/skills/vuong-test/SKILL.md` (step 4: IDs + `UI` from page-map; step 5: run `test-cases-json.mjs` after approval; step 6: selectors prefer `[data-vd-id]`), `plugins/vuong-test/references/config.md` (`ui.idAttr`, `ui.sourceDirs`), `plugins/vuong-test/core/help.mjs` (new command), `plugins/vuong-test/README.md`, `plugins/vuong-test/.claude-plugin/plugin.json` (minor bump)
- Test: whole selftest

- [ ] **Step 1:** Edit the files above. Template row examples: `TC-AUTH-01-M-01` (e2e, UI `AUTH-01-M-AU-06`), `TC-PRICING-01` (ut), `TC-AUTH-01-M-02` (manual). Keep "Re-run: keep IDs".
- [ ] **Step 2:** `node plugins/vuong-test/test/selftest.mjs` → `0 failed`; `python3 tools/sync-shared.py --check` clean; `node plugins/vuong-test/core/lint-cases.mjs plugins/vuong-test/templates/cases.md --no-next` gives no error caused by the new rows.
- [ ] **Step 3: Verify spec §10.6** on a fixture `cases.md` with the 4 anchor kinds + one old ID + one unknown `UI` ID + one failed case: lint output (1 warning, 1 error), report block (ID, crop, `file:line`). Save the report path for the user.
- [ ] **Step 4: Commit** `docs(vuong-test): case IDs follow the design ID convention`.

Report to the user: the two spec gaps above, the `codeRefs` timing, the path of the §10.6 report.
