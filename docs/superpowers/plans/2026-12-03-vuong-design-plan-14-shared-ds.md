# vuong-design plan 14: shared design system across apps Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** several apps of one project share one design system (a hub folder `ds-shared/`): each ds run of an app is compared with the hub (Same / New / Different), the user decides per item on a served page, shared names never move, private parts never overwrite another app, and both Figma set-ups (one file, library) build without one app touching another.

**Architecture:** the hub is a plain folder (`vd-shared.json`, `tokens.json`, `tokens.css`, `names.json`, `components/<name>.json`, `apps.json`, `hub.lock`, `figma-state.json`) read and written only by new pure modules (`core/hub*.mjs`, `core/name-ledger.mjs`) and by the `answer.mjs --shared` server. A project opts in with `shared` + `app`; every new code path is behind that key, so a project without it gives the same bytes as 0.11.0 (golden test, Task 1). Figma: names and plugin data carry the source (`shared` or the app code); the runtimes look up by (app, screen, file) / (name, source), first by the node id stored in `state.json`, and only with `shared`.

**Tech Stack:** Node ≥ 18, ESM `.mjs`, `node:test`, no npm dependency; Figma only through the bridge and the official Figma MCP (`use_figma`, `upload_assets`, `download_assets`).

**Spec:** `docs/superpowers/specs/2026-12-02-vuong-design-shared-ds-design.md` (approved; every point decided 2026-12-03, §16 rows 49-57: A-I; row 58: plan aligned with 0.11.1). Read it whole before a task; this plan cites it as §n. Code paths below are from `plugins/vuong-design/` at `4f89b0a` (plugin 0.11.1, the name ledger; checked 2026-12-03 against `origin`: no newer vuong-design code on any branch).

## Global Constraints

- No npm dependency; Node ≥ 18, ESM `.mjs`, `node:test`, like the rest of the plugin (§3).
- Figma batch limits unchanged: 50 KB with the bridge (`core/pipeline.mjs:64`), 400 KB with the courier (`core/next.mjs:261, 272` passes `--batch-kb 400`; `--batch-kb` default 50, range 10-600, `core/figma.mjs:405-410`).
- Runtime size as installed (LF, comment lines dropped, measured as the tests do): screen runtime `core/figma-runtime.js` ≤ **17 408 B** (`test/figma-runtime.test.mjs:82`; 16 962 B on 2026-12-03, **446 B** left); component runtime `core/figma-runtime-cmp.js` ≤ **16 384 B** (`test/figma-cmp.test.mjs:86`; 10 758 B, 5 626 B left). Never raise a limit: when a task does not fit, measure, name the bytes, and cut elsewhere in the same runtime (§3).
- **No byte change without `shared`** (§2, §13): ds, cmp, ids, export outputs and every script `figma.mjs plan` writes are byte-equal to 0.11.1 for a project without `shared`; Task 1's golden test pins this and stays green after every task. The runtimes may change version, but a version change must not send a built screen or component again (§13).
- Every decision goes through a page served by `answer.mjs` / `approve.mjs`; no file is opened for the user, no ledger is written by hand (§3).
- Pages: square corners (`border-radius: 0` only), same template as the existing pages (`core/ids-page.mjs`: radios, "Not answered", Submit lists what is not answered).
- No customer or real project names anywhere in the repo (fixtures use app codes `A1`, `A2`, `A3` and files `app1.html` ...); grep the changed files before each commit.
- Plugin works on every Figma plan and both set-ups; a plan limit is a condition to detect and handle, never a reason to drop a set-up (§3, §15.1).
- Every number written to the README or reported is measured; what is not measured is written "Chưa có thông tin" (spec §10 list).
- Tests: `cd plugins/vuong-design && node --test test/<f>.test.mjs`; tests that need a browser run only with `VD_PLAYWRIGHT_FROM=<dir with node_modules/playwright-core>` (skip otherwise, as `test/ids-page.test.mjs:476`). The whole suite (`node --test test/*.test.mjs`, with the browser) passes at the end of every task.
- Git in this repo: commits end with the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never a bare `git stash`.

## Rulings in this plan (what §14 left to the implementer)

- **R14-1 files.** Hub (default folder `ds-shared/`, the project's `shared` path):
  - `vd-shared.json` `{ "version": 1, "about"?, "figma"?: { "mode": "one-file" | "library", "file"?: <file name>, "library"?: <library file name> } }`; `figma.mode` is chosen on the review page (Task 8), never by hand.
  - `names.json`: the 0.11.1 ledger format of `core/names-ledger.mjs` (`{ "v": 1, "color": { <value key>: n }, "shadow": {...}, "next", "width" }`, value keys from `tokens.mjs` `primKey`), plus `"meta": { "color"?: { <value key>: { "by": <app>, "at": <ISO date> } }, "shadow"?: {...} }` (Task 3; spec §5: who added a name and when). A number is never issued again, also after its value is gone (no `status` field: a key not in the hub's `tokens.json` is gone).
  - `apps.json` `{ "v": 1, "apps": [{ "app", "project": <path relative to the hub, '/' separators>, "uses": { "tokens": [path], "components": [name] } }] }` (sorted by app).
  - `components/<name>.json` `{ "v": 1, "name", "id": "C-<name>", "decl", "sig", "spec", "by", "states": [state id] }`.
  - `hub.lock` `{ "v": 1, "sig": <sha1 of every other hub file, sorted by path>, "by": <app>, "at": <ISO time> }`.
  - `figma-state.json` `{ "v": 1, "probe"?: <Task 21 result>, "layout"?: "pages" | "sections", "colour"?: "modes" | "override", "sent": { [item id]: <hub sig of the item when sent> }, "run"?: { "app", "at" }, "keys"?: { [item id]: <library key> } }`.
- **R14-2 app files** (next to the project file, written only by ds / the page): the app's primitive name ledger is the 0.11.1 one, `<out>/names.json` (`ds.mjs` `loadNamesLedger`: seeded from `<out>/tokens.json` when missing), no new file; `vd-shared-choices.json` `{ "v": 1, "choices": { [item id]: { "value": <app value sig>, "hub": <hub value sig | null>, "choice" } } }`. Compare result: `<out>/shared.json` `{ "v": 1, "app", "hub": <hub.lock sig at compare>, "items": [Item], "open": <n> }`.
- **R14-3 item ids:** `primitive:<cat>:<value>` (value = the token's canonical value: lower-case hex with alpha for colours, the parsed CSS for shadows, the px number for dimensions), `role:<token path>`, `component:<name>`.
- **R14-4 choices** (page labels in English like every page of the plugin; spec §7.2 names in brackets): Same `shared` (default, "Use shared" / Dùng phần chung) · `private` ("Keep for this app"); New `private` (default, "This app only" / Riêng của app) · `promote` ("Add to shared" / Đưa vào kho); Different `private` ("Keep for this app (prefixed A2)") · `edit-shared` ("Change shared: every app follows"), no default; Different only by states (§15.6) `merge-states` · `private` · `drop-states`, no default.
- **R14-5 private names in tokens.json** (spec fixes only the Figma names): a private role keeps its path (`role.color-primary`) with `$extensions['vuong-design'].src = 'A2'`; a private primitive gets the app segment after the tier (`primitive.A2.color.c01`), so it never collides with the hub's `primitive.color.c01`. Figma names follow §9.1: `varNameOf('primitive.A2.color.c01')` is already `A2/color/c01`; a private role is `A2/` + `varNameOf(path)` = `A2/role/color-primary`. Shared tokens carry `src: 'shared'`. Private components are named `A2-<name>` in `components.json` (ID `C-A2-<name>` through `componentId`, unchanged).
- **R14-6 (2026-12-03, replaces the earlier ruling):** the colour ledger (decision I) shipped in 0.11.1 for every project (`core/names-ledger.mjs`, `<out>/names.json`, seeded from the existing `tokens.json`; measured on a real 76-screen project: 25/25 names kept). Plan 14 adds no second ledger module and no app ledger file; Task 3 only adds `meta` for the hub.
- **R14-7 Figma plan key (§14, MCP quota):** `figma.plan` in `vd-project.json`: `"starter" | "professional" | "organization" | "enterprise"`; only `starter` warns.

## Review Focus

1. A project whose `shared` folder does not exist yet (the first app, case f) → compare treats the hub as empty (every item New), the page offers "Create the shared design system from this one", and nothing is written before Submit (test in Task 7).
2. An app whose `tokens.json` was built by 0.10.x (colour numbers counted without the icon `currentColor` uses) → the ledger seeded from that `tokens.json` keeps every `cNN` name even when the counts reorder (shipped in 0.11.1, pinned by `ledger (b)` / `ledger (d)` in `test/tokens.test.mjs`; Task 3 keeps them green).
3. A saved choice for an item whose value changed since (the app edited its colour, or another app changed the hub) → the item is asked again; the old choice is not applied (test in Task 6).
4. A role the hub has in Light and Dark, the app only in Light with the same value → Same, and the app's merged `tokens.json` takes the hub's Dark value (test in Task 5).
5. A screen frame renamed by hand in Figma (the `A2 · ` prefix removed) or moved to another page → still found through the stored node id / plugin data key; no second copy is built (test in Task 13).

---

## Phase 14a: hub, project keys, name ledgers, compare, review page (no Figma) — 0.12.0

### Task 1: golden bytes of a project without `shared`

**Files:**
- Create: `plugins/vuong-design/test/no-shared-bytes.test.mjs`, `plugins/vuong-design/test/fixtures/no-shared-golden.json`

**Interfaces:**
- Produces: the golden file `{ plan: { [batch key]: sha1 of code + data }, ds: { [file]: sha1 }, cmp: {...}, ids: {...}, export: {...} }` every later task keeps green.

- [ ] **Step 1: Write the test** (it writes the golden file when `VD_GOLDEN_WRITE=1`, compares otherwise):
  - `no shared: plan scripts of the sample screens are byte-equal to 0.11.1` — `planAll` on `fixtures/figma-encode-sample-a.json.gz` + `figma-cmp-sample-a.json.gz` (load as `test/figma-cmp.test.mjs:749-752` does), default page / cmpPage, sha1 of each item's `code` and `data`.
  - `no shared: ds, cmp and ids outputs of ds-mini.html are byte-equal to 0.11.1` (browser) — `ds.mjs` on `fixtures/ds-mini.html` into a temp folder, then `cmp.mjs`, then `ids.mjs`; sha1 of `tokens.json`, `names.json`, `tokens.css`, `token-map.json`, `normalisation.json`, `questions.json`, `components.json`, every `ids/*.json`.
  - `no shared: export of the export test fixture is byte-equal to 0.11.1` — the fixture the first `designData` test of `test/export.test.mjs` builds, `generatedAt` fixed.
- [ ] **Step 2: Generate on unchanged 0.11.1 code (`4f89b0a`):** `cd plugins/vuong-design && VD_GOLDEN_WRITE=1 VD_PLAYWRIGHT_FROM=<dir> node --test test/no-shared-bytes.test.mjs`, then run again without `VD_GOLDEN_WRITE`: PASS.
- [ ] **Step 3: Commit** `test(vuong-design): golden bytes of a project without shared (plan, ds, cmp, ids, export)`.

### Task 2: project keys `shared`, `app`, `figma.cmpPage`, `figma.plan`

**Files:**
- Modify: `plugins/vuong-design/core/project-file.mjs:4-35` (header), `:48` (`STR`), `:49` (`PATHS`), `:52` (`FIGMA`), `:80-130` (`readProject`)
- Modify: `plugins/vuong-design/core/next.mjs:261` (`planArgs`)
- Test: `plugins/vuong-design/test/project.test.mjs`

**Interfaces:**
- Produces: `readProject(p).shared` (absolute path), `.app` (string), `.figma.cmpPage`, `.figma.plan`.

- [ ] **Step 1: Write the failing tests:**
  - `readProject: shared and app` — `{ shared: "../ds-shared", app: "A2" }` → `shared` resolved against the project folder, `app === 'A2'`.
  - `readProject: shared without app is refused` → throws `"app" is required with "shared" (a short code such as A2)`.
  - `readProject: bad app code` — `"a 2"`, `"2A"`, `"ABCDEFGHI"` → throws `"app" must be a letter then letters or digits, at most 8 characters`.
  - `readProject: figma.cmpPage and figma.plan` — `cmpPage: "Components A2"` kept; `plan: "pro"` → throws `"figma.plan" must be "starter" or "professional" or "organization" or "enterprise"`; `cmpPage` equal to `page` → throws `"figma.cmpPage" must differ from "figma.page"`.
  - `next: plan command carries --cmp-page from the project` — project with `figma: { out, cmpPage: "Components A2" }` → the `figma-plan` command contains ` --cmp-page "Components A2"`; without it, the command is byte-equal to today's.
- [ ] **Step 2: Run** `node --test test/project.test.mjs` — expected FAIL on the new tests.
- [ ] **Step 3: Implement.** `shared` is a path key; `app` matches `/^[A-Za-z][A-Za-z0-9]{0,7}$/`; `FIGMA` gains `cmpPage: 'string'`, `plan: ['starter', 'professional', 'organization', 'enterprise']`. The contract-prefix rule for app codes lives in `apps.json` (Task 4, decision H), not here.
- [ ] **Step 4: Run** the file, then the suite (Task 1 golden included) — PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): project keys shared, app, figma.cmpPage, figma.plan; next passes --cmp-page`.

### Task 3: hub name ledger: who added a name and when (decision I)

The ledger itself shipped in 0.11.1 (`core/names-ledger.mjs`; `buildTokens(inv, entries, names, { ledger })` at `core/tokens.mjs:325`, primitive names at `:377-390`; `ds.mjs` `loadNamesLedger` reads `<out>/names.json` or seeds it from `<out>/tokens.json`). Review Focus 2 is pinned by the existing tests `ledger (b)` and `ledger (d)` of `test/tokens.test.mjs`. This task only adds what the hub needs on top (spec §5: the app that added a name, and the date).

**Files:**
- Modify: `plugins/vuong-design/core/names-ledger.mjs` (`issueNames`, `checkLedger`, `ledgerJson`, header comment)
- Test: `plugins/vuong-design/test/names-ledger.test.mjs`

**Interfaces:**
- Consumes: the 0.11.1 module as it is (`emptyLedger`, `issueNames`, `formatName`, `seedLedger`, `checkLedger`, `ledgerJson`, `readLedger`, `writeLedger`).
- Produces:
  - `issueNames(ledger, cat, keys, { by, at } = {})`: with `by`, each key that gets a new number also gets `meta[cat][key] = { by, at }`; a key already in the ledger keeps its meta. Without `by` the ledger has no `meta` key at all (an app ledger stays byte-equal to 0.11.1).
  - `checkLedger`: an optional `meta` (`{ color?, shadow? }` of `{ [key]: { by: string, at: string } }`) is accepted; a meta key that has no number is an error naming `where` and the key.
  - `ledgerJson`: writes `meta` last, keys of each category in number order, only when present.
  - The hub ledger is `<hub>/names.json` through the same `readLedger` / `writeLedger`; the app ledger stays `<out>/names.json` (no new file, no `vd-prim-ledger.json`). Private primitives keep their app ledger numbers; their path gets the app segment in Task 9 (R14-5).

- [ ] **Step 1: Write the failing tests:**
  - `issueNames with by/at: meta only for the keys that got a new number` — ledger with `#1a73e8` = 1; issue `[#1a73e8, #000000]` with `{ by: 'A2', at: '2026-12-03' }` → `meta.color` has `#000000` only.
  - `issueNames without by: no meta key; ledgerJson byte-equal to the 0.11.1 text` (compare with the text the existing `checkLedger / readLedger / writeLedger` test writes).
  - `checkLedger: meta for a key without a number is an error naming the key`.
  - `ledgerJson with meta: deterministic, meta keys in number order`.
- [ ] **Step 2: Run** `cd plugins/vuong-design && node --test test/names-ledger.test.mjs test/tokens.test.mjs` — FAIL (new tests only).
- [ ] **Step 3: Implement**; the header comment describes `meta`.
- [ ] **Step 4: Run** — PASS; suite + golden (Task 1) PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): name ledger keeps who added a name and when (meta, for the shared hub)`.

### Task 4: hub folder, hub.lock, apps.json rules (decision H)

**Files:**
- Create: `plugins/vuong-design/core/hub.mjs`, `plugins/vuong-design/core/hub-apps.mjs`
- Test: `plugins/vuong-design/test/hub.test.mjs`

**Interfaces:**
- Produces:
  - `readHub(dir) -> Hub` `{ dir, exists, decl, tokens, names, components: { [name]: entry }, apps, lock, figmaState }`; a missing folder gives `exists: false` and empty parts (Review Focus 1).
  - `hubSig(dir) -> string` (sha1 over every hub file but `hub.lock`, sorted by relative path; missing folder: `'empty'`).
  - `writeHub(dir, files: { [relative path]: string | null }, { expectSig, by }) -> { sig }`: throws `HubLockError` when `hubSig(dir) !== expectSig`, message `the shared design system changed since this page opened (last change by <lock.by>): run ds of this app again`; writes each file to `<f>.tmp` then renames; `null` deletes; then `hub.lock`. Creates the folder.
  - `checkAppCode(code, apps, projectRel, prefixes) -> string | null` (an error message or null) and `registerApp(apps, { app, project, uses }) -> apps` in `hub-apps.mjs`; `prefixes` from `contractPrefixes(loadSchema('ids'))` (`core/ids-format.mjs:51-58`).
  - `projectOf(hubDir, entry) -> absolute path` (relative paths, §15.5).

- [ ] **Step 1: Write the failing tests:**
  - `readHub: a folder that does not exist is an empty hub` → `exists === false`, `hubSig === 'empty'`, nothing created.
  - `writeHub: refuses when the hub changed since the page opened` — sig taken, another `writeHub` by `A1`, then `writeHub(..., { expectSig: old, by: 'A2' })` throws `/last change by A1/`; files unchanged.
  - `checkAppCode: a contract prefix is refused with the reason` — for each of `REQ AC NFR ADR SCR API TBL RULE MSG TC Q` and `ac`: message `app code 'AC' is a contract ID prefix: a screen code with the app prefix (AC-S1) would read as a contract ID`.
  - `checkAppCode: a code another project uses is refused naming both projects` — apps `[{ app: 'A2', project: 'web/vd-project.json' }]`, check `A2` for `mobile/vd-project.json` → message contains both paths.
  - `apps.json keeps paths relative to the hub` — register `<hub>/../app1/vd-project.json` → stored `../app1/vd-project.json`; copy hub + projects to another temp root → `projectOf` resolves there.
- [ ] **Step 2: Run** `node --test test/hub.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): shared design system folder, hub.lock, apps.json rules (contract prefixes refused)`.

### Task 5: compare with the hub (Same / New / Different, decision C)

**Files:**
- Create: `plugins/vuong-design/core/hub-compare.mjs`
- Test: `plugins/vuong-design/test/hub-compare.test.mjs`

**Interfaces:**
- Consumes: `varIndex(tokens)` (`core/token-vars.mjs:21`), `readHub` (Task 4), `themeColors(html)` (`core/figma-vars.mjs:120`).
- Produces:
  - `cmpSignature(component) -> string`: sha1 of kind, axes, sorted variant prop sets, props (name, type), the template structure (tag / kind / kids, recursively) and each `bind` by role token path (a primitive binding by its category only); text and icon refs left out (§13).
  - `stripAppPrefix(name, app) -> name` (`A2/role/color-primary` → `role/color-primary`; §9.1, Figma-source R4 paths `role.A2.role.color-primary` → `role.color-primary`).
  - `compareHub({ app, tokens, components, themes }, hub) -> { items: [Item], errors: [string] }`. `Item = { id, kind: 'primitive' | 'role' | 'component', group: 'same' | 'new' | 'diff', name, app, hub, states?: { appOnly, hubOnly }, hubThemes?: [mode] }`. Roles are matched by CSS variable: the app variable resolves through the app's `varIndex`, then that token's `var` is compared with the hub token's `var` (decision F: the hub keeps only `var`). `themes` = `{ [mode]: { [css var]: value } }`.
  - `errors`: decision C, `shared name '<n>' starts with the prefix '<app>-' (or '<app>/') of app <app>`; two apps with one code (from `apps.json`): `app code A2 is used by <path 1> and <path 2>`.

- [ ] **Step 1: Write the failing tests** (hub and app built in memory):
  - `primitive: same value is Same, an unknown value is New` — hub `c01 #1a73e8`; app `#1a73e8`, `#00ff00` → `same`, `new`.
  - `role: same name same value Same; other value Different; unknown name New` — hub `role.color-primary` `var: '--color-primary'` `#1A73E8`; app `#1A73E8` → same; `#1565C0` → diff with `app: '#1565c0', hub: '#1a73e8'`; `--color-accent` → new.
  - `role: matched through the app's aliases` — app token with `var: '--brand'`, `aliases: ['--color-primary']`... matched by the token's `var` only: `--brand` ≠ `--color-primary` → new (decision F: aliases stay in the app).
  - `role: themes` (Review Focus 4) — hub Light `#1a73e8`, Dark `#8ab4f8`; app Light `#1a73e8`, no Dark → same, `hubThemes: ['Dark']`; app Dark `#000000` → diff.
  - `component: same structure, other text and icon, other brand colour role value → Same (case b)`.
  - `component: one more state only in the app → Different by states` — `states: { appOnly: ['pressed'], hubOnly: [] }`.
  - `component: other structure → Different; unknown name → New`.
  - `decision C: a shared name with an app prefix is an error` — hub apps `A2`; app proposes to share `A2-Card` → errors `["shared name 'A2-Card' starts with the prefix 'A2-' of app A2"]`.
  - `Figma source: A2/role/color-primary compares as role.color-primary`.
- [ ] **Step 2: Run** `node --test test/hub-compare.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): compare an app's design system with the shared one (same, new, different)`.

### Task 6: choices kept across runs; affected screens

**Files:**
- Create: `plugins/vuong-design/core/hub-choices.mjs`, `plugins/vuong-design/core/hub-impact.mjs`
- Test: `plugins/vuong-design/test/hub-choices.test.mjs`, `plugins/vuong-design/test/hub-impact.test.mjs`

**Interfaces:**
- Produces:
  - `readChoices(path)`, `writeChoices(path, c)` (skip when same bytes).
  - `openItems(items, choices) -> [Item & { choice?: string, default?: string }]`: a saved choice applies only when its `value` and `hub` sigs equal the item's now (Review Focus 3); defaults from R14-4; Different has none.
  - `withDependencies(items, picks) -> { picks, added: [item id] }`: a component picked `promote` adds `promote` for every token it binds that is New (§7.2).
  - `affectedScreens(hub, change: [item id]) -> [{ app, screens: [code] }]`: from `apps.json` → each project's `out` (`readProject`) → `token-map.json` (screens whose nodes map to the token path) and `components.json` (screens of the component's instances); apps with none are left out.

- [ ] **Step 1: Write the failing tests:**
  - `openItems: a choice is kept while value and hub are the same` → not open.
  - `openItems: a changed value asks again` — app value sig changed → open, no choice applied.
  - `openItems: Different has no default; Same defaults to shared; New to private`.
  - `withDependencies: promoting Card promotes its New role tokens` → `added: ['role:role.card-bg']`.
  - `affectedScreens: three apps` — temp folders for `A1` (token-map uses `role.color-primary` on `AUTH-01-M`, `AUTH-02-M`), `A2` (none), `A3` (`HOME-01`) → `[{ app: 'A1', screens: ['AUTH-01-M', 'AUTH-02-M'] }, { app: 'A3', screens: ['HOME-01'] }]`.
- [ ] **Step 2: Run** both files — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): shared choices kept across runs; screens affected by a shared change`.

### Task 7: `shared.mjs` step and applying the choices to the hub

**Files:**
- Create: `plugins/vuong-design/core/shared.mjs` (CLI), `plugins/vuong-design/core/hub-apply.mjs`
- Test: `plugins/vuong-design/test/shared-cli.test.mjs`

**Interfaces:**
- Consumes: Tasks 3-6.
- Produces:
  - `node core/shared.mjs --project <p>` → writes `<out>/shared.json` (R14-2); exit 0; exit 1 with the messages when `compareHub` has errors; last line `shared: <s> same, <n> new, <d> different (<o> to decide): answer.mjs --project <p> --shared`.
  - `applyChoices({ hub, app, project, items, picks, today }) -> { files: { [hub path]: string | null }, app: { choices, primLedger } }` (pure; `primLedger` = the app's `<out>/names.json` ledger): `names.json` appended (`promote` primitives take the hub's next number through `issueNames(..., { by: app, at: today })`; the app's other private names stay, §13), `tokens.json` / `tokens.css` of the hub (shared tokens only, `var` only), `components/<name>.json`, `apps.json` `uses`; `edit-shared` replaces the hub value of that item; `merge-states` adds the states.
  - Creating the hub (case f): `applyChoices` on an empty hub with every item `promote` writes `vd-shared.json` `{ "version": 1 }` and the rest.

- [ ] **Step 1: Write the failing tests:**
  - `shared.mjs on a project whose hub folder is missing: every item New, nothing written to the hub` (Review Focus 1).
  - `applyChoices: create the hub from the first app` → files `vd-shared.json`, `names.json`, `tokens.json`, `tokens.css`, `apps.json`, `components/Button.json`; names `primitive.color.c01` ...
  - `applyChoices: a second app promotes a colour: next hub number; its other private colours keep their names` — hub next color 4; A2 private `primitive.A2.color.c01`, `c02`; promote `#00ff00` → hub `c04`; A2 ledger still has `A2 c01`, `c02` unchanged.
  - `applyChoices: edit-shared replaces the value; names never renumbered` — `role.color-primary` `#1a73e8 → #1565c0`, `names.json` paths unchanged.
  - `applyChoices: merge-states adds the state to components/<name>.json`.
  - `applyChoices run twice with the same picks gives the same files`.
- [ ] **Step 2: Run** `node --test test/shared-cli.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): shared step (compare report) and applying the chosen items to the shared design system`.

### Task 8: review page and `answer.mjs --shared`

**Files:**
- Create: `plugins/vuong-design/core/hub-page.mjs`
- Modify: `plugins/vuong-design/core/answer.mjs:396-460` (`--shared` mode, same shape as `--ids`), `:147` (`startAnswerServer` routes `/shared`, `/shared/check`, `/shared/save`), header comment
- Test: `plugins/vuong-design/test/hub-page.test.mjs`

**Interfaces:**
- Consumes: `shared.json`, `openItems`, `withDependencies`, `affectedScreens`, `applyChoices`, `writeHub`.
- Produces:
  - `hubPage({ report, choices, impact, sig, decl }) -> HTML`: sections Different (first), Same, New; each item `div.q[data-id]` with radios `name="q<n>"`, `span.qstate` "Not answered" / "Answered: <label>", Different items show both values; states-only items say which states are on which side; a hub without `figma.mode` adds one question "Figma set-up: one file | library" (no default). Before Submit, `#impact` lists, per `edit-shared` / `promote` that changes an existing item: `Change shared: role/color-primary #1A73E8 → #1565C0` then `Affected: A1 — 2 screens (AUTH-01-M, AUTH-02-M)` and a "Show the list" toggle. A shared item no app uses any more is only reported (`not used by any app`; deleting or making it private again is out of scope, §13). Page records `sig` (hub.lock sig at open).
  - `POST /shared/check` → `{ open, impact, added }` (nothing written); `POST /shared/save` → `writeHub(..., { expectSig: sig, by: app })`, `writeChoices`, app ledger; 409 with the `HubLockError` message when the hub changed; 400 when a Different item has no answer, listing them.
  - `node core/answer.mjs --project <p> --shared` opens `<url>shared`.

- [ ] **Step 1: Write the failing tests:**
  - `hubPage: a Different item has no checked radio and shows Not answered` (HTML string).
  - `hubPage: the impact block lists Change shared and the affected apps`.
  - `hubPage: square corners` — every `border-radius` in the page CSS is `0`.
  - `server: save with an unanswered Different item → 400 naming it; nothing written`.
  - `server: two pages open for two apps: the second Submit gets 409 naming the first app` (§8).
  - `server: save writes the hub, the choices file and hub.lock`.
  - `browser: pick, check, submit` (skip without `VD_PLAYWRIGHT_FROM`) — open the page, answer the Different item, Submit, reply 200.
- [ ] **Step 2: Run** `node --test test/hub-page.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS (with the browser).
- [ ] **Step 5: Commit** `feat(vuong-design): review page of the shared design system (answer.mjs --shared), refused when the hub changed`.

### Task 9: ds of an app that uses the hub

**Files:**
- Modify: `plugins/vuong-design/core/ds.mjs` (options `--shared <dir> --app <code>` from the project; ledger read / write; hub entries), `plugins/vuong-design/core/normalize.mjs` (hub value offered on near values), `plugins/vuong-design/core/tokens.mjs` (`src`, merged tokens), `plugins/vuong-design/core/project-file.mjs:133` (`OPT` gains `shared`, `app`)
- Test: `plugins/vuong-design/test/ds-shared.test.mjs` (pure parts always; the ds run with the browser)

**Interfaces:**
- Consumes: hub (`readHub`), choices, app ledger.
- Produces, only when `--shared` is given:
  - `tokens.json` merged (decision G): every hub token the app uses (choice `shared`) with `$extensions['vuong-design'].src = 'shared'`, every private one with `src: '<app>'` and R14-5 paths; untouched for a token without hub. A hub theme the app lacks fills the app's mode values (Review Focus 4).
  - Hub wins (§13): for each item whose choice is `shared` (or after `edit-shared` by another app) and whose app value differs, an entry `{ status: 'answered', from, to: <hub value>, source: 'hub' }` joins the normalisation entries before `applyNorm`; `design-system.html` "changes" shows source `shared design system`.
  - Near values: a value within the existing normalisation threshold of a hub value gets a question with the hub value as the first option (`recommended`).
  - A Figma-source app: the hub value is not applied to its nodes (that needs the edit work of part 3, §15.3); its "changes" list names the hub value as not applied yet.
  - Ledgers (decision I): the app ledger is the 0.11.1 `<out>/names.json` (`loadNamesLedger`, unchanged); shared primitives take their names from the hub ledger `<hub>/names.json` (`issueNames(..., { by: app, at })` when a value is promoted, Task 7).
  - next / ds staleness: `vd-shared-choices.json` and `hub.lock` newer than `report.json` make ds out of date (Task 11).

- [ ] **Step 1: Write the failing tests:**
  - `mergedTokens: shared and private tokens with src; private primitive path primitive.A2.color.c01`.
  - `hub entries: an app colour #1A73E8 with the hub at #1565C0 (choice shared) gives an answered entry to #1565c0 with source hub`.
  - `near value: #1A73E9 asks with #1a73e8 (hub) recommended`.
  - `a shared primitive takes the hub ledger name; a private one keeps its app ledger number under primitive.A2.color` (decision I).
  - `ds run with --shared on app1.html` (browser): `tokens.json` has `src` on every token; a second run writes the same bytes.
  - golden test (Task 1) still passes.
- [ ] **Step 2: Run** `node --test test/ds-shared.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; suite + golden PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): ds of an app with a shared design system: merged tokens.json, hub values win, colour ledger`.

### Task 10: cmp, ids and export with sources

**Files:**
- Modify: `plugins/vuong-design/core/cmp.mjs:69` (`runComponents`: hub components used as is, private ones named `<app>-<name>`), `plugins/vuong-design/core/ids.mjs` (shared components take `C-<name>` from `components/<name>.json`), `plugins/vuong-design/core/export.mjs:224-227` (`component.src`)
- Modify: `schemas/design-data.v1.schema.json:477-515` (optional `src`, string `shared` or `^[A-Za-z][A-Za-z0-9]{0,7}$`; `$comment` rule `:526`), then `python3 tools/sync-shared.py` and a byte copy to `plugins/vuong-design/schemas/design-data.v1.schema.json`
- Test: `plugins/vuong-design/test/cmp-shared.test.mjs`, `plugins/vuong-design/test/export.test.mjs`, `plugins/vuong-design/test/schema-check.test.mjs`

**Interfaces:**
- Produces: `components.json` components carry `src` only with `shared`; private name `A2-Card`; ledger `C-A2-Card`; design-data `component.src`.

- [ ] **Step 1: Write the failing tests:**
  - `cmp with a hub: Button from the hub keeps its name and src shared; Card private is A2-Card`.
  - `ids: A2-Card gets C-A2-Card (componentId unchanged); shared Button gets the hub's C-Button`.
  - `export: component src written with shared; absent without; schema accepts both`.
  - `schema copies are byte-equal` (existing test, `test/schema-check.test.mjs:116-124`).
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS; golden PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): components, IDs and design-data carry the source (shared or app); private components prefixed`.

### Task 11: `next.mjs` shared step, scenarios a-f, measurements, docs, 0.12.0

**Files:**
- Modify: `plugins/vuong-design/core/next.mjs` (step `shared` after `approve`, before `states`; ds staleness; header list), `plugins/vuong-design/README.md` (new "Shared design system" section), `plugins/vuong-design/skills/design-pipeline/SKILL.md` (the step), `plugins/vuong-design/skills/spec-to-html/SKILL.md:8, 51` (an app of a hub takes the hub's `tokens.css` as its token input, §7.1), `plugins/vuong-design/.claude-plugin/plugin.json` (0.11.0 → 0.12.0)
- Create: `plugins/vuong-design/test/fixtures/hub/` (`app1.html`, `app2.html`, `app3.html` and per-case variants: vd-html v1, fake codes only), `plugins/vuong-design/test/hub-scenarios.test.mjs`
- Test: `plugins/vuong-design/test/project.test.mjs` (next), `hub-scenarios.test.mjs`

**Interfaces:**
- Produces: step `shared`: not done when `shared.json` is missing or older than `report.json` (`shared.mjs --project`), or has open items (`answer.mjs --project <p> --shared`), or the hub sig differs from `shared.json.hub` and one of the app's used items changed (`ds.mjs --project`, note "the shared design system changed (by <app>)"); an app none of whose items changed is up to date (§13).

- [ ] **Step 1: Write the failing tests:**
  - next: `no shared: the steps are as in 0.11.1` (list of step ids unchanged).
  - next: `shared: compare not run → shared.mjs; open Different → answer.mjs --shared; done → components`.
  - next: `the hub changed an item this app uses → ds again; an item it does not use → nothing to do`.
  - scenarios (pure: inventories and components built in the test; browser: the HTML fixtures through ds / shared / apply):
    - `case a: A2 reuses the hub and adds one component` → hub components unchanged except `Promote` when chosen; A2 has 1 private component.
    - `case b: same base, other brand colour` → Button Same, `role.color-primary` Different, `private` → A2 merged tokens `role.color-primary` src `A2`.
    - `case c: most alike, two components differ` → 2 Different.
    - `case d: everything differs` → every item New, all `private`, hub unchanged.
    - `case e: A2 edits a shared colour` → hub value changed, `affectedScreens` lists A1's screens, next of A1 says ds again, A3 (does not use it) up to date.
    - `case f: A1 and A2 in parallel, no first app` → A1 creates the hub; A2's page opened before A1's Submit gets 409; after ds again, A2 compares with the new hub.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement**; README section (hub files, keys, steps, page, rules C / H / I, what is not done: versions of the hub, deleting a shared item).
- [ ] **Step 4: Measure** on the three fixture apps (spec §10 "còn phải đo"): time of `shared.mjs` per app, time of `affectedScreens`, and the number of screens to run ds again after one shared colour edit. Write the numbers into the README.
- [ ] **Step 5: Run** the whole suite with the browser — 0 fail; grep the changed files for customer names (none).
- [ ] **Step 6: Commit** `feat(vuong-design): shared design system step in next.mjs; scenarios a-f; 0.12.0`.

---

### Task 12: typography and shadow hub values reach spec-norm, verify and export (user 2026-12-03, spec §13)

Before: a typography / shadow hub win changes only the merged `tokens.json` (and Figma through the role alias); `spec-norm`, verify and `export/design-data.json` keep the HTML value, so one design-data file has tokens from the hub and node values from the HTML.

**Files:** `plugins/vuong-design/core/normalize.mjs` / apply-norm (fields for font family, size, weight, line height, letter spacing and box shadow), `core/ds.mjs` (hub entries for these kinds instead of the alias-only path), verify, `core/export.mjs` if it reads node values; tests `test/ds-shared.test.mjs`, `test/no-shared-bytes.test.mjs`.

- [ ] **Step 1: failing tests:** `hub typography win: spec-norm node, verify and design-data carry the hub size / weight / family / line height`; `hub shadow win: spec-norm node and design-data carry the hub shadow`; `design-data of an app with hub wins: every node value equals the value of the token it binds`; golden unchanged.
- [ ] **Step 2-4:** implement (apply-norm gains the missing fields; only with `shared`), run the suite with the browser, 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): typography and shadow hub values reach spec-norm, verify and design data`.
- [ ] **Step 6 (review I1, user 2026-12-03 "áp luôn"):** a hub typography whose font style (italic) or text transform differs from the app's also wins: apply-norm gains `fst` / `tt`, verify checks both, the item no longer goes to `hubPending` `no-field`. Failing tests first: `hub typography win with italic / uppercase: spec-norm node, verify and design-data carry the hub font style and text transform`; golden unchanged. Commit `fix(vuong-design): hub font style and text transform reach spec-norm and verify`.

### Task 13: re-ask when the app changes a theme value after a hub win (user 2026-12-03, spec §13)

**Files:** `core/hub-choices.mjs` (record `themes` of the app side next to `value`), `core/hub-page.mjs` / `answer.mjs` (save it), `core/ds.mjs` (theme win only when the recorded app themes equal the app's current themes), `core/hub-compare.mjs` / `shared.mjs` if the item needs the app's own themes; tests `test/ds-shared.test.mjs`, `test/hub-choices.test.mjs`, `test/hub-scenarios.test.mjs`.

- [ ] **Step 1: failing tests:** `theme win kept while the app's own Dark value is unchanged`; `the app changes its own Dark value after a theme win: the item is open again (to decide), ds keeps the app value`; `an old record without themes behaves as before (hub wins)`; golden unchanged.
- [ ] **Step 2-4:** implement, suite with the browser, 0 fail; `design-system.html` HUB-THEME lines only for wins that apply.
- [ ] **Step 5: Commit** `feat(vuong-design): a theme value the app changes after a hub win is asked again`.

---

### Task 14: list component IDs renamed by turning on the hub (user 2026-12-03, spec §13, choice a)

**Files:** `core/ids-ledger.mjs` / `core/ids.mjs` (keep the old ID of a component that became `<app>-<name>` as `formerId` in the ledger, only with `shared`), `core/ids-page.mjs` (section "IDs renamed by the shared design system": `C-Card → C-A2-Card`), README line; tests `test/cmp-shared.test.mjs`, ids page test.

- [ ] **Step 1: failing tests:** `an app with an official C-Card turns on shared, Card is private: the ledger has C-A2-Card with formerId C-Card and the ids page lists C-Card → C-A2-Card`; `a component that never had an ID: no line`; design-data and schema unchanged; golden unchanged.
- [ ] **Step 2-4:** implement, suite with the browser, 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): ids page lists component IDs renamed by the shared design system`.

---

## Phase 14b: Figma, one file — 0.13.0

### Task 12: Figma names, sources and component lookup by (name, source)

**Files:**
- Modify: `plugins/vuong-design/core/figma-vars.mjs:98-102` (`figmaVarOf`, `varNameOf` callers), `:146` (`varsPlan`: names with `src`), variable plugin data `src`
- Modify: `plugins/vuong-design/core/figma-encode.mjs:120` (`figmaVarName` stays; style names `A2/type/...`, `A2/shadow/...` for private styles), `plugins/vuong-design/core/figma-cmp.mjs:51` (`cmpKey` unchanged; items carry `src`)
- Modify: `plugins/vuong-design/core/figma-runtime-cmp.js:17` (`XN`), `:85-98` (`CV` writes `src`; `cs:<src>:<name>` when `D.src`), private components into section `app:<app>` on the components page
- Modify: `plugins/vuong-design/test/fake-figma.mjs` (variables get `setSharedPluginData` / `getSharedPluginData` if absent)
- Test: `plugins/vuong-design/test/figma-vars.test.mjs`, `plugins/vuong-design/test/figma-cmp.test.mjs`

**Interfaces:**
- Produces: `figmaNameOf(path, src) -> string` in `figma-vars.mjs` (`shared` or no src: `varNameOf(path)`; private role `A2/role/color-primary`; private primitive path `primitive.A2.color.c01` → `A2/color/c01`). Runtime cmp: with `D.src`, `XM` keyed `<src>|<cmp>`; a component without `src` plugin data belongs to the app named by its `file` plugin data (`core/figma-runtime-cmp.js:91`), else the running app (§13).

- [ ] **Step 1: Write the failing tests:**
  - `figmaNameOf: shared and private names` — `('role.color-primary','A2') → 'A2/role/color-primary'`, `('primitive.A2.color.c01','A2') → 'A2/color/c01'`, `('primitive.color.c01','shared') → 'color/c01'`.
  - `two apps, one file: A2's Button does not change A1's Button` — fake Figma, A1 builds `Button` (src `A1` private), A2 builds `Button` private: two components, each keeps its own fills.
  - `a shared Button is built once and used by both apps`.
  - `a component set split over batches: the cs key carries the source` → root plugin data `cs:A2:Card`.
  - `component runtime still at most 16 384 B` (existing test).
  - golden PASS (no `src` → no change in plan bytes).
- [ ] **Step 2: Run** `node --test test/figma-vars.test.mjs test/figma-cmp.test.mjs` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): Figma names and plugin data carry the source; components looked up by (name, source)`.

### Task 13: screen runtime: key (app, screen, file), frame prefix, node-id lookup (decision B)

**Files:**
- Modify: `plugins/vuong-design/core/figma-runtime.js:172-185` (`PG`, `SW`, `screen`, `root.name`)
- Modify: `plugins/vuong-design/core/figma-encode.mjs:690` (`batchData`: `app` and per-screen `id` only when given), `plugins/vuong-design/core/figma-source.mjs:10, 543` (strip `<app> · ` before `classOf`, R3)
- Test: `plugins/vuong-design/test/figma-runtime.test.mjs`, `plugins/vuong-design/test/figma-source.test.mjs`

**Interfaces:**
- Produces: batch data `D.app` and `D.screens[i].id` (stored `state.json` `screens[].root`) only with `shared`. Runtime with `D.app`: `getNodeByIdAsync(id)` first, accepted when plugin data `screen`, `file` match and `app` equals `D.app` or is empty; on a miss, one scan of every page (`loadAsync` only then) building a key → node index once per batch; two nodes with one key → the screen result `{ error: 'duplicate', at: [<page>/<section> of each] }` and nothing built; frame name `${D.app} · ${screen}`; plugin data `app`. Without `D.app`: today's lookup.

- [ ] **Step 1: Write the failing tests:**
  - `runtime with app: frame named "A2 · S1", plugin data app A2`.
  - `runtime with app: found by node id on another page; not built twice` (Review Focus 5: frame renamed `S1`, moved to page `Old`).
  - `runtime with app: two frames with the same key → duplicate error naming both places`.
  - `runtime with app: an old frame without app plugin data is this app's`.
  - `runtime with app: A1's S1 and A2's S1 (same file name screens.html) on one page both stay`.
  - `runtime source at most 17 408 B` (existing test). Record the installed size in the commit message.
  - `figma-source: "A2 · S1 Login" gives the screen id of "S1 Login"`.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.** Budget 446 B. If over: write the measured bytes into the task report and shorten other code of `figma-runtime.js` (no limit change); the user is told the number.
- [ ] **Step 4: Run** — PASS; golden PASS (no `app` in batch data without `shared`).
- [ ] **Step 5: Commit** `feat(vuong-design): screens keyed by (app, screen, file), looked up by node id first; frame names with the app (<n> B runtime)`.

### Task 14: plan with `shared`: carrier keys, hash on shared variables (decision A), R99 on every app's pages, shared batches once

**Files:**
- Modify: `plugins/vuong-design/core/figma.mjs:257-275` (`encodeAll`: hash view), `:281-296` (`planAll`: key prefix, `pages`), `:399-470` (`plan`: `--shared`, `--app` from the project; hub `figma-state.json`), `:634-635` (`carriers-clean.js` with prefix), ingest (hub `sent` updated under `hub.lock`)
- Modify: `plugins/vuong-design/core/figma-encode.mjs` (new `hashView(enc, shared: Set<variable index>)`), `plugins/vuong-design/core/source.mjs:362-364` (`src-<app>-` keys and clean prefix), `plugins/vuong-design/core/next.mjs:261` (`--shared`, `--app`)
- Test: `plugins/vuong-design/test/figma-cli.test.mjs`, `plugins/vuong-design/test/figma-encode.test.mjs`, `plugins/vuong-design/test/source-cli.test.mjs`

**Interfaces:**
- Produces:
  - keys `A2-vars-01`, `A2-runtime`, `A2-cmp-01`, `A2-batch-03` with `shared`; `carriers-clean.js` = `carriersCleanCode('A2-')`; source keys `src-A2-batch-1`, clean prefix `src-A2-`.
  - `hashView(enc, shared)`: a copy of the encoded screen where every literal value bound to a shared variable is replaced by that variable's name; the screen hash uses it only with `shared`.
  - vars batch `pages` = this app's pages plus, from `apps.json`, every app's `figma.page` and `figma.cmpPage`, plus the hub's shared `Screens` page (layout `sections`), deduplicated (§15.4 condition 1).
  - shared vars / runtime / cmp batches are planned only for hub items whose `figma-state.json` `sent[id]` differs from the hub sig now; refused when `<out>/shared.json.hub` differs from `hub.lock` (never send an older hub, §13): `the shared design system changed since this app's ds: run ds again`.
  - one file: `figma-state.json` `run = { app, at }` while batches are pending; another app's plan in the same file prints `app <A1>'s Figma run is not finished: run one app at a time on one file` and next.mjs stops there (§9.2).

- [ ] **Step 1: Write the failing tests:**
  - `plan with shared: keys carry the app; carriers-clean removes only vd-result A2- frames` (fake page with `vd-result A1-batch-01 1` kept).
  - `hashView: a value change through a shared variable does not change the hash; a private one does`.
  - `edit a shared colour, plan both apps: 0 screen batches, 0 edited` (§15.4 test; fake Figma, both apps built, shared var value edited, R99 on both apps' pages).
  - `R99 pages: vars batch pages list every app's page and components page`.
  - `shared batches go once: A1 sends them, A2's plan has no shared vars / cmp batch`.
  - `plan refused when the hub is newer than the app's compare`.
  - `runtime version bump: plan keeps every built screen and component` (§13).
  - `source read keys src-A2-...` (source-cli).
  - golden PASS.
- [ ] **Step 2: Run** — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): plan with a shared design system: app carrier keys, hash on shared variables, R99 on every app's pages, shared batches sent once`.

### Task 15: layout with app sections; search on every page

**Files:**
- Modify: `plugins/vuong-design/core/figma-layout.mjs:44-62` (`layoutCode(screens, { page, file, app })`)
- Modify: `plugins/vuong-design/core/figma.mjs` (plan line `already on <page>/<section>` for a screen found elsewhere)
- Test: `plugins/vuong-design/test/figma-layout.test.mjs`

**Interfaces:**
- Produces: with `app`: frames taken by (app, screen, file) across every page; area / group sections keyed `<app>:a:<area>`, `<app>:g:<area>/<group>` inside an app section `app:<app>` (name = app code) on the target page; only this app's empty sections removed; screens found on another page are not moved, listed `already on <page>/<section>`. Without `app`: unchanged bytes.

- [ ] **Step 1: Write the failing tests:**
  - `layout with app: two apps with the same module keep their own group sections`.
  - `layout with app: a frame on another page is not moved; the plan says where it is`.
  - `layout with app: only this app's empty sections are removed`.
  - `layout without app: byte-equal code` (golden).
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS).**
- [ ] **Step 5: Commit** `feat(vuong-design): Figma layout per app section; frames found on any page are not moved`.

### Task 16: read job filter on a shared page; name-clash count; temp pages

**Files:**
- Modify: `plugins/vuong-design/core/figma-read.mjs:84-102` (`LIST_CODE`, `listScreensPayload`), `:336` (`readBatchPayload({ ..., app, sec })`), `plugins/vuong-design/core/source.mjs` (stop when the page is shared and neither filter nor `source.screens` is given)
- Modify: `plugins/vuong-design/core/figma.mjs:869-884` (`shotsPayload({ ..., clash })`; shots-clean removes `_vd-shots` when not the only page), `plugins/vuong-design/core/figma-probe.mjs:44-47, 200-201, 410-411` (`_vd-probe` removed at the end unless the only page), `plugins/vuong-design/core/figma-check.mjs` (fails when `clash > 0`)
- Test: `plugins/vuong-design/test/figma-read.test.mjs`, `plugins/vuong-design/test/figma-cli.test.mjs`, `plugins/vuong-design/test/figma-probe.test.mjs`, `plugins/vuong-design/test/source-cli.test.mjs`

**Interfaces:**
- Produces:
  - read job: screens chosen by plugin data key (`app`, `screen`, `file`) when present, else by frame name + app section; `source.page` is the first place looked; filter `sec` (`<app>:...` or a section name).
  - `shotsPayload(..., { clash: { apps: [code] } })` adds read-only `out.clash = { count, names: [first 20] }`: names of variables, styles, components and screen frames present for two different sources; `check` reads it from the shots ingest and fails the run with `name clash between apps: <n>` when `count > 0` (§15.2).
  - temp pages: every job that creates `_vd-shots` / `_vd-probe` removes its page when done unless it is the only page.

- [ ] **Step 1: Write the failing tests:**
  - `read job: on a shared page only A2's screens are listed (sec filter)`.
  - `source: a shared page without filter or screens stops with the reason`.
  - `shots with clash: two apps with private A1-Card and A2-Card count 0; a shared name duplicated by hand counts 1 and check fails`.
  - `shots-clean removes _vd-shots; the probe removes _vd-probe; neither when it is the only page`.
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS).** Golden PASS (shots / probe scripts are not plan output; listed in the README change log).
- [ ] **Step 5: Commit** `feat(vuong-design): read filter per app on a shared page, name-clash count with the shots, temp pages removed after each job`.

### Task 17: fake-Figma scenario, docs, 0.13.0

**Files:**
- Create: `plugins/vuong-design/test/figma-shared.test.mjs`
- Modify: `README.md` ("Shared design system": Figma one file), `agents/vd-figma-courier.md` (keys with app code; one app at a time on one file), `skills/design-pipeline/SKILL.md`, `.claude-plugin/plugin.json` (0.12.0 → 0.13.0)

- [ ] **Step 1: Write the failing tests** (`figma-shared.test.mjs`, fake Figma, two apps A1 / A2 from the Task 11 pure scenarios):
  - `two apps in one file do not overwrite each other's variables, components or screens`.
  - `editing a shared item changes only the related instances` (node ids of unrelated nodes and their fills unchanged).
  - `A1's abandoned courier run does not lose A2's results`.
- [ ] **Step 2-4: Run (FAIL), fix what fails, run the suite (PASS).**
- [ ] **Step 5: Commit** `feat(vuong-design): two apps in one Figma file (fake Figma scenario); 0.13.0`.

### Task 18: real Figma, one file (needs the user)

- [ ] **Step 1:** Ask the user to open a Pro test file (no customer data) with the bridge, or confirm the courier route; build A1 then A2 from the Task 11 fixtures.
- [ ] **Step 2:** Record: wall time and `use_figma` calls per app; time of the node-id lookup vs the full-file scan on a 3-app file (§15.7); clash count (must be 0); edit one shared colour, plan both apps (must be 0 screen batches) and send the vars batch: time.
- [ ] **Step 3:** README measured table; commit `docs(vuong-design): shared design system on one Figma file, measured`.

---

## Phase 14c: probe, page layout rule, colour per app, MCP quota — 0.14.0

### Task 19: fake Figma page and mode limits

**Files:**
- Modify: `plugins/vuong-design/test/fake-figma.mjs:62` (options `pageLimit`, `modeLimit`), `:644` (`createPage`), `:699` (`addMode`)
- Test: `plugins/vuong-design/test/fake-figma.test.mjs` (create if absent)

- [ ] **Step 1: Tests:** `addMode over modeLimit 10 throws "in addMode: Limited to 10 modes only"` (Pro, §10); `createPage over pageLimit 3 throws` (message: Chưa có thông tin for Starter, §10: the fake uses `fake: page limit <n>` and the tests match `/page limit/` only).
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS).**
- [ ] **Step 5: Commit** `test(vuong-design): fake Figma page and mode limits`.

### Task 20: probe job (decision D)

**Files:**
- Create: `plugins/vuong-design/core/figma-hub-probe.mjs`
- Modify: `plugins/vuong-design/core/figma.mjs` (`probe --shared <dir> --out <F>` writes `hub-probe.js`; `ingest-probe <result>` stores into the hub `figma-state.json` under `hub.lock`), `plugins/vuong-design/core/next.mjs` (step `figma-probe` before `figma-plan`, only with `shared`)
- Test: `plugins/vuong-design/test/figma-hub-probe.test.mjs`, `test/project.test.mjs`

**Interfaces:**
- Produces: `hubProbePayload({ library }) -> string` (use_figma code): pages now, pages made by the plugin (`_vd-*`, app sections' pages from `apps.json` names), create then remove one page (limit reached → `pageLimit = pages`), add modes to a temp collection until refused (removed after), `teamLibrary.getAvailableLibraryVariableCollectionsAsync()` only when `library` (§15.1 D). `readHubProbe(result) -> { pages, pluginPages, pageLimit: n | null, modeMax, library: { ok, collections } | null, ms }`.

- [ ] **Step 1: Tests:**
  - `probe on fake Pro: modeMax 10, pageLimit null, no library listing in one-file mode`.
  - `probe on fake Starter (pageLimit 3): pageLimit 3; the temp page is gone afterwards`.
  - `probe in library mode lists the collections; library chosen on a plan without library → error "library set-up needs a plan that publishes libraries" and next stops` (no switch to one file).
  - `next: figma-probe before figma-plan with shared; not without`.
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS).**
- [ ] **Step 5: Commit** `feat(vuong-design): Figma probe of the target file for a shared design system (pages, modes, libraries)`.

### Task 21: page layout rule

**Files:**
- Create: `plugins/vuong-design/core/hub-layout.mjs`
- Modify: `plugins/vuong-design/core/figma.mjs` (`plan` reads the stored probe; one line `layout: <...>`), `core/next.mjs`
- Test: `plugins/vuong-design/test/hub-layout.test.mjs`

**Interfaces:**
- Produces: `chooseLayout({ pageLimit, otherPages, apps }) -> { layout: 'pages' | 'sections' | 'stop', free, line }`: no limit → `pages`; `free = pageLimit - otherPages`; 1 slot kept for the temp page; `free < 3` → `stop` (`line`: `the file has <pages> pages of <limit>: make a new file`); `apps ≤ 2 && free ≥ apps + 2` → `pages`; else `sections` (page `Screens`, one section per app).

- [ ] **Step 1: Tests** (spec §15.1 values): `no limit → pages`; `limit 3, 0 other, 1 app → pages (free 3 ≥ 3)`; `limit 3, 1 other → stop`; `limit 3, 0 other, 2 apps → sections`; `3 apps, no limit → pages` and `3 apps, limit 10 → sections`; plan prints the one line; a change of layout prints one line.
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS).**
- [ ] **Step 5: Commit** `feat(vuong-design): page layout chosen from the probe (pages, sections, or stop under 3 free pages)`.

### Task 22: colour per app: modes or instance overrides

**Files:**
- Modify: `plugins/vuong-design/core/figma-vars.mjs:146, 437` (mode `A2` / `A2 Light`, `A2 Dark` on `Role` when `colour: 'modes'`), `plugins/vuong-design/core/figma-encode.mjs` (override: bind `A2/role/...` on instance nodes when `colour: 'override'`), `plugins/vuong-design/core/figma-runtime.js` (page sets the app mode: `setExplicitVariableModeForCollection` on the app's page or section)
- Test: `plugins/vuong-design/test/figma-vars.test.mjs`, `test/figma-shared.test.mjs`

**Interfaces:**
- Produces: `colourStrategy({ modeMax, appsWithColour, themes, mode: 'one-file' | 'library' }) -> 'modes' | 'override'`: library → `override` (§13); needed `(1 + appsWithColour) × max(1, themes)` ≤ `modeMax` → `modes`, else `override` with one line to the user.

- [ ] **Step 1: Tests:** `needed = (1 + 2) × 2 = 6 ≤ 10 → modes`; `(1 + 4) × 3 = 15 > 10 → override`; `library → override`; fake: A2's Button shows A2's brand colour in both strategies; batch size with override vs without on the fixtures (bytes per screen) recorded in the README (spec §10).
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS).** Screen runtime still ≤ 17 408 B.
- [ ] **Step 5: Commit** `feat(vuong-design): an app's own colours on shared components: modes when the file allows, instance overrides otherwise`.

### Task 23: MCP quota line; docs; 0.14.0

**Files:**
- Modify: `plugins/vuong-design/core/next.mjs` (before a courier command: `this run: <n> MCP calls (carrier.js 1, upload_assets <u>, use_figma <k>, download_assets <w>)`; with `figma.plan: "starter"` a warning that names the bridge route as the one that uses no MCP quota; no guess of what is left)
- Modify: README, SKILL, plugin.json 0.13.0 → 0.14.0
- Test: `test/project.test.mjs`

- [ ] **Step 1: Tests:** `courier route prints the call count from st.run.calls`; `starter warns and names the bridge`; `bridge prints no warning`.
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS).**
- [ ] **Step 5: Commit** `feat(vuong-design): MCP call count before a courier run, warning on a starter plan; 0.14.0`.

### Task 24: real probe (needs the user)

- [ ] **Step 1:** Pro file: run the probe by bridge and by courier; record time (expect about 0.1 s in Figma in one-file mode, §15.1; courier adds about 8 s) and modes (10).
- [ ] **Step 2:** If the user has a Starter file (Drafts excluded): pages that can be added and Figma's error text, modes per collection, whether removed temp pages count. Otherwise keep "Chưa có thông tin".
- [ ] **Step 3:** README; replace the fake's page-limit message with the real text if measured; commit `docs(vuong-design): probe measured on Figma`.

---

## Phase 14d: library set-up — 0.15.0

### Task 25: GATE: measure import by key on vd-lib-bench (needs the user)

> Measured 2026-12-03 through `use_figma` on `vd-lib-travel` (spec §10): import by key works, parallel calls are required (sequential ~210 ms per variable). Bridge measured the same day (new empty file, one job 19.7 s): works, parallel 147 components 4.8 s, 682 variables 8.3 s first time; remote key reads 50 instances 565 ms, 200 variables 16 ms. Still to do: remote-key reads through the courier, and Step 3.

- [ ] **Step 1:** Ask the user to publish the library `vd-lib-bench` (file exists, §10) and open an app file that can use it.
- [ ] **Step 2:** Measure through `use_figma` (courier, carrier) and through the bridge: `importComponentByKeyAsync`, `importVariableByKeyAsync` time per call (10 calls each); `getMainComponentAsync().key` and `getVariableByIdAsync(id).key` on remote items in a read job.
- [ ] **Step 3:** Write the API behaviour (works through carrier yes / no) into `core/figma-facts.json` (a `lib` block, §10: only API behaviour there) and the times into the README; commit `docs(vuong-design): library import measured on Figma`.
- **Gate:** Tasks 27-29 start only after this task. If an import does not work through the carrier or the bridge, stop and report to the user; do not build around it.

### Task 26: fake Figma: remote items and import by key

**Files:**
- Modify: `plugins/vuong-design/test/fake-figma.mjs` (`library: { components: { [key]: spec }, variables: { [key]: { name, type, value } } }` option; `importComponentByKeyAsync`, `importVariableByKeyAsync`; `remote`, `key` on variables and components; `getMainComponentAsync`)
- Test: `test/fake-figma.test.mjs`

- [ ] **Step 1: Tests:** `import by key returns a remote component / variable with that key`; `an unknown key throws` (text from Task 25, else `fake: no published item <key>`).
- [ ] **Step 2-4, Step 5 commit** `test(vuong-design): fake Figma remote items and import by key`.

### Task 27: hub plan into the library file; keys

**Files:**
- Modify: `plugins/vuong-design/core/figma.mjs` (`plan --shared <hub> --out <F>`: vars, runtime, cmp batches of the shared items only, into `vd-shared.json` `figma.library`; ingest records each item's `key` in hub `figma-state.json.keys`), `core/next.mjs` (user step after a hub plan is sent: `publish the library <name> in Figma, then accept the update in each app file; then run next again with --confirm-publish` recorded in the hub state)
- Test: `test/figma-cli.test.mjs`, `test/project.test.mjs`

- [ ] **Step 1: Tests:** `hub plan holds no screen batch and no private item`; `ingest stores keys`; `next waits for the publish confirmation`.
- [ ] **Step 2-4, Step 5 commit** `feat(vuong-design): plan of the shared design system into a library file; publish step`.

### Task 28: app plan in library mode

**Files:**
- Modify: `plugins/vuong-design/core/figma-runtime-cmp.js` (`XG`: a shared component imported by key from `D.lk`), `core/figma-runtime.js` / `figma-vars.mjs` (shared variables imported by key), `core/figma.mjs` (library mode: no shared batches in the app plan; private parts on the app file's Components page; colours by override, Task 22)
- Test: `test/figma-shared.test.mjs`

- [ ] **Step 1: Tests:** `library mode: the app file has no shared component of its own; instances point to the imported keys`; `private colours by override`; `the read-only job after publish sees the new version on the instances` (the job rides with shots, §15.4).
- [ ] **Step 2-4: Run (FAIL), implement, run (PASS)**; both runtimes within their limits.
- [ ] **Step 5: Commit** `feat(vuong-design): app files use the shared library by key`.

### Task 29: Figma-source read of remote keys

**Files:**
- Modify: `plugins/vuong-design/core/figma-read.mjs:37, 54, 60-61, 290` (remote instance: `inst.key` from `getMainComponentAsync().key`; remote variables `{ id, key, name }` only for remote items), `core/figma-source.mjs:18-19`, `core/hub-compare.mjs` (a remote key equal to a hub key → Same, no question)
- Test: `test/figma-read.test.mjs`, `test/hub-compare.test.mjs`

- [ ] **Step 1: Tests:** `remote instance carries its key; local ones do not call getMainComponentAsync`; `remote variable key and name read`; `compare: key in the hub → same; unknown remote key → as today`; FORBIDDEN regex still holds for the read scripts.
- [ ] **Step 2-4, Step 5 commit** `feat(vuong-design): Figma source reads library keys; items of the shared library are Same`.

### Task 30: docs, 0.15.0; real library run (needs the user)

- [ ] **Step 1:** README library section, SKILL, plugin.json 0.14.0 → 0.15.0; suite 0 fail; commit `feat(vuong-design): library set-up of the shared design system; 0.15.0`.
- [ ] **Step 2 (user):** Pro: hub plan into the library, publish, two app files, one shared edit, publish, accept; record times and calls; README; commit `docs(vuong-design): library set-up measured on Figma`.

---

## Phase 14e: joining with an app already in Figma; layout switch — 0.16.0

### Task 31: rename in place (migration)

**Files:**
- Create: `plugins/vuong-design/core/figma-migrate.mjs`
- Modify: `core/figma.mjs` (`migrate --project <p>` writes `migrate.js`, ingests the result), `core/next.mjs` (a project with `shared` whose Figma `state.json` has no `app` gets step `figma-migrate` before `figma-plan`)
- Test: `test/figma-migrate.test.mjs`

**Interfaces:**
- Produces: `migratePayload({ app, rename: { variables: [[old, new]], styles: [[old, new]], components: [[old, new]] }, screens: [{ id, screen, file }] }) -> string`: renames private variables, styles, components with the app prefix (§9.1), sets `src` / `app` plugin data, sets frame names `<app> · <screen>`; components without `src` belong to the app named by their `file` plugin data, else this project (§13); never removes or rebuilds a node.

- [ ] **Step 1: Tests:** `node ids, instances and hand edits are kept`; `a component built by another app (file plugin data) is not renamed for this app`; `plan after migrate: 0 screen batches`.
- [ ] **Step 2-4, Step 5 commit** `feat(vuong-design): an app already in Figma joins the shared design system by renaming in place`.

### Task 32: layout switch step (pages ↔ sections)

**Files:**
- Modify: `core/figma-layout.mjs` (`switchCode({ app, to, page, section })`: `appendChild` to the new parent, offsets between the app's screens kept), `core/figma.mjs` (`relayout --to pages|sections`, confirmation through the plan line; writes the hub `figma-state.json.layout`), `core/figma-check.mjs` (counts before / after, no duplicate key)
- Test: `test/figma-layout.test.mjs`, `test/source-cli.test.mjs`

- [ ] **Step 1: Tests** (§15.7 Kiểm chứng):
  - `pages → sections: plan gives 0 screen batches; check passes; no duplicate key`.
  - `pages → sections: each screen's read is byte-equal, compared by node id and content hash (not read-<k>.json)`.
  - `sections → pages: the same three checks`.
  - `two copies with one key on two pages: plan and the read job both stop naming both places`.
- [ ] **Step 2-4, Step 5 commit** `feat(vuong-design): move an app between its own page and a section of a shared page without rebuilding`.

### Task 33: docs, 0.16.0; real migration and switch (needs the user)

- [ ] **Step 1:** README, SKILL, plugin.json 0.15.0 → 0.16.0; suite 0 fail; commit `feat(vuong-design): migration and layout switch; 0.16.0`.
- [ ] **Step 2 (user):** a copy of an app already built in Figma (no customer data): migrate, then switch pages → sections → pages; record times; README; commit `docs(vuong-design): migration and layout switch measured on Figma`.

---

## Test plan summary

| Phase | What is tested | How | Pass criteria |
|---|---|---|---|
| all | no `shared` → same bytes | unit, golden (`no-shared-bytes.test.mjs`; ds / cmp / ids part with the browser) | every sha in `no-shared-golden.json` equal after every task |
| 14a | project keys, name ledger, hub.lock, apps.json, compare, choices, impact, apply, page, ds / cmp / ids / export with sources, next step | unit; page server (HTTP) + browser click test; scenarios a-f (pure always, HTML fixtures with the browser) | spec values: `A2-Card` → `C-A2-Card`; contract prefixes refused with reason; gone numbers never reused; second Submit 409 naming the app; case e lists affected screens and only those apps run ds again; scenario a-f outcomes as in Task 11 |
| 14a | cost of the compare and of affected screens | measurement on the 3 fixture apps | numbers in the README |
| 14b | names / sources, (name, source) lookup, (app, screen, file) key, node-id lookup, carrier keys, hash on shared variables, R99 on every app's pages, layout per app, read filter, clash count, temp pages | unit + fake Figma (`figma-shared.test.mjs`) | two apps in one file never overwrite; shared edit → 0 screen batches, 0 edited; clash 0; runtimes ≤ 17 408 B / 16 384 B |
| 14b | one file on Figma | real Figma, Pro (user) | clash 0; 0 screen batches after a shared edit; id lookup vs scan time in the README |
| 14c | page / mode limits, probe, layout rule, colour strategy, MCP call line | fake Figma with limits; unit | `in addMode: Limited to 10 modes only`; layout rule values of Task 21; modes / override formula of Task 22 |
| 14c | probe on Figma | real Figma, Pro; Starter when available (user) | numbers in the README; Starter values stay "Chưa có thông tin" if not measured |
| 14d | import by key, remote keys, hub plan, publish step | gate measurement first (user); fake Figma remote / import | gate passed; app files hold no shared component of their own; remote keys in the hub → Same |
| 14d | library on Figma | real Figma, Pro (user) | publish + accept updates every app; times in the README |
| 14e | rename in place, layout switch both ways, duplicates | fake Figma | node ids kept; 0 screen batches; reads byte-equal by node id + hash; duplicates stop plan and read |
| 14e | migration and switch on Figma | real Figma (user) | same criteria; times in the README |
