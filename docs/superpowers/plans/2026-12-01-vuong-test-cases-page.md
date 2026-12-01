# vuong-test cases page Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local server page for step 5 of vuong-test: read the cases visually and approve them with one button.

**Architecture:** Lint and coverage logic move out of the two CLI scripts into `core/cases-check.mjs` (pure functions), so the
CLI text and the page show the same numbers. `core/cases-page.mjs` serves an HTML page built from those functions on
127.0.0.1 and writes only the `Approved by` header line on POST /approve.

**Tech Stack:** Node ≥ 18, `node:http`, no dependencies (as the rest of vuong-test).

**Spec:** `docs/superpowers/specs/2026-12-01-vuong-test-cases-page-design.md`

## Global Constraints

- UI copy in English (as `render-html.mjs`); CSS from `render-html.mjs` `STYLE` (export it, do not copy).
- Listen on 127.0.0.1 only; refuse a request whose Host is not the server's address or whose Origin is another site (403).
- The page never writes anything but the line `- Approved by: <name>   ·   Date: <YYYY-MM-DD>`; old file → `cases.md.bak`.
- Never open a `file://` page; the server opens `http://127.0.0.1:<port>/` unless `--no-open`.
- No customer names in fixtures (repo is public).

## Review Focus

- cases.md edited in chat while the page is open → POST with the old sha gets 409, nothing written (test in Task 2).
- Name that `isApproved` refuses ("pending", "<name>", empty) → 400, nothing written (Task 2).
- Header line missing from cases.md (hand-made file) → the line is inserted after the title block, not lost (Task 2).
- HTML in case cells (`<br>`, `<script>`) → escaped except `<br>`, which renders as a line break (Task 2).
- flows.md missing → page shows "flows.md not found: gaps cannot be checked" and Approve stays enabled only if the rest passes — same as the CLI, which cannot see gaps either (Task 2).

---

### Task 1: Extract lint + coverage into `core/cases-check.mjs`

**Files:**
- Create: `plugins/vuong-test/core/cases-check.mjs`
- Modify: `plugins/vuong-test/core/lint-cases.mjs`, `plugins/vuong-test/core/cases-summary.mjs`
- Test: `plugins/vuong-test/test/selftest.mjs` (existing lint-cases / cases-summary sections must stay green)

**Interfaces — Produces:**
- `lintCases(file: string, { requireApproval = false } = {}) -> { spec, errors: string[], warns: string[] }` — the exact
  checks of today's `lint-cases.mjs`, no printing, no exit.
- `coverage(spec, flowsFile: string) -> { hasFlows: boolean, items: Map<ref,{ref,under,kind,text,result}>, groups:
  [{ root, text, refs, covered: string[], excluded: string[], gaps: string[], cases: Case[] }], gaps: string[],
  unmapped: Case[], notCovered: Map<ref,reason> }` — the grouping of today's `cases-summary.mjs`.

- [ ] Step 1: Move the bodies into the two functions; `lint-cases.mjs` prints from `lintCases`, `cases-summary.mjs` renders its markdown from `coverage`. Output text unchanged.
- [ ] Step 2: Run `node test/selftest.mjs` → all `ok`, same count as before the change.
- [ ] Step 3: Commit `refactor(vuong-test): lint and coverage as functions for the cases page`.

### Task 2: `core/cases-page.mjs` — server, page, approve

**Files:**
- Create: `plugins/vuong-test/core/cases-page.mjs`
- Modify: `plugins/vuong-test/core/render-html.mjs` (export `STYLE`)
- Test: `plugins/vuong-test/test/selftest.mjs` (new section `cases-page`)

**Interfaces — Consumes:** `lintCases`, `coverage` (Task 1), `parseCases`, `isApproved`, `tablesStartingWith` (parsers.mjs).
**Produces:**
- CLI `node core/cases-page.mjs W/cases.md [--flows W/flows.md] [--data W/data-plan.md] [--port n] [--no-open]`
  (flows / data default to siblings of cases.md). Prints `open http://127.0.0.1:<port>/ … Ctrl+C to stop`.
- `export async function start(casesFile, { flows, data, port = 0, open = openBrowser, today = () => ISO date }) -> { url, close() }`
- `export function gate(casesFile, flows) -> { ok: boolean, reasons: string[], sha: string }` — reasons: each lint
  error, `N gap(s): B4, B9`, `N assumption case(s): X-002`.
- `export function setApproval(md: string, name: string, date: string) -> string` — replaces the `- Approved by:` line,
  or inserts it after the last `- ` header line before the case table.
- GET `/` → HTML (re-reads files each time). POST `/approve` JSON `{ name, sha }` → 200 `{ ok, path, backup, next }`
  (`next` = stdout of `next.mjs W`), 400 `{ reasons }`, 409 `{ reasons: ["cases.md changed since the page was loaded — reload"] }`.

- [ ] Step 1: Write failing selftest section `cases-page` (async, start with `open: () => {}`, `port: 0`):
  - GET `/` 200, contains `Cases`, the scope, each case ID, `Gaps`, and `disabled` on the Approve button when there is a gap.
  - Host header `evil.test` → 403; Origin `http://evil.test` on POST → 403.
  - POST with a gap → 400, reasons match `/gap/`, file unchanged, no `.bak`.
  - POST with an `assumption` case → 400 `/assumption/`.
  - Clean fixture, POST `{ name: "Tester", sha }` → 200; `parseCases` → `isApproved` true, date = injected today; `cases.md.bak` equals the old text; only the header line differs.
  - Stale sha → 409, file unchanged. Name `pending` → 400.
  - Fixture without the header line → line inserted, case table intact.
  - Cell with `<script>x</script>` renders escaped; `a<br>b` renders a `<br>`.
  - Already approved → page shows `Approved by Tester on 2026-…`, no Approve button.
- [ ] Step 2: Run `node test/selftest.mjs` → new checks FAIL (module missing).
- [ ] Step 3: Implement. Page sections, top to bottom: header (Scope, Environment, Writes data), stat chips (cases, gaps,
  assumptions, lint errors, by layer), Needs attention (reasons from `gate`, each linking to `#case-<ID>` / `#gap-<ref>`),
  Coverage table (✓ ◐ ✗ per group, as cases-summary), Gaps table, Data to supply (data-plan rows with `user-provides` /
  `cannot`, if the file exists), Cases table with client-side filters (area, layer, priority, type — `<select>`s,
  plain JS), Not covered, Approve form (name input + button + reason line when locked; result / next step shown after POST).
  Browser opener: copy `openBrowser` from `vuong-design/core/answer.mjs:389`.
- [ ] Step 4: Run `node test/selftest.mjs` → all `ok`.
- [ ] Step 5: Commit `feat(vuong-test): cases page for step 5 — read the cases, approve with one button`.

### Task 3: Wire into the flow

**Files:** `plugins/vuong-test/skills/vuong-test/SKILL.md` (§5), `plugins/vuong-test/README.md` (script table).

- [ ] Step 1: SKILL.md §5: first run `cases-page.mjs` (outside the sandbox so the browser can reach it; give the link as the first line of its own message); the text `cases-summary.mjs` only when no browser. Keep the gate rules (gaps, assumption, data-plan) as they are.
- [ ] Step 2: README row for `core/cases-page.mjs`.
- [ ] Step 3: Generate a sample page from a selftest-like fixture with `--no-open`, curl GET `/` once in the same command → 200. Then `node test/selftest.mjs` → all ok.
- [ ] Step 4: Commit `docs(vuong-test): step 5 uses the cases page`.
