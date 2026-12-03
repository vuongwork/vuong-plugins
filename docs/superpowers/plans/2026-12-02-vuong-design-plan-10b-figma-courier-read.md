# vuong-design plan 10b: Figma source by courier (carrier read) + N1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `source.mjs --route courier` reads a Figma source without Figma Desktop: the read scripts and their long results travel by carrier (PNG upload / download, no retyping), and the icon rule stops swallowing shapes whose paint is bound to a variable (N1).

**Architecture:** reuse `core/figma-carrier.mjs` (`writeScript`, `readResult`, `carrierInstallCode`, `CARRIER_PAGE`, the result frames `vd-result <key> <time>`); `source.mjs` keeps its courier state machine (`figma/state.json`) but writes the list and read scripts with `writeScript` under keys `src-list` / `src-read-<k>`, reads results from a separate results folder, keeps the shots on `get_screenshot` (1x, as now) and ends with one short clean script that removes only its own result frames.

**Tech Stack:** Node ≥ 18, ESM, `node:test`, no new dependency; Figma only through the bridge and the official Figma MCP (`use_figma`, `upload_assets`, `download_assets`, `get_screenshot`).

**Spec:** `docs/superpowers/specs/2026-12-02-vuong-design-figma-input-design.md` §4.6 (two routes, like `figma.mjs`; measurements of both in the README) and §6, plus the user's decisions of 2026-12-02: part 1b (the carrier writes a temporary page into the user's file and removes it afterwards), shots stay 1x on the courier route, C3 chosen by "tối ưu tối đa" (below). Plan 10 is done and merged (6a774ee).

## Global Constraints

- Node ≥ 18, ESM, `node:test`, no new dependency; Figma only through the bridge and the official Figma MCP.
- What a courier source read leaves in the user's file: the carrier runner (root shared plugin data `crun` / `crunv`, about 3 KB, invisible; the same one `figma.mjs` installs) and nothing else. Its result frames `vd-result src-…` on page `_vd-carriers` are removed by the clean script; the page goes too when it is then empty and not the only page.
- Read scripts (`src-list`, `src-read-<k>`) contain no `create*(`, `.set*(`, `setPluginData`, `appendChild`, `.remove(` (the `FORBIDDEN` regex of `test/source-cli.test.mjs`).
- The courier route writes `<out>/source/read-<k>.json`, `images/`, `decl.json`, `read.json` byte for byte as the bridge does for the same file (hash per screen equal); shots are `get_screenshot` 1x (`shot.scale` 1, already handled by `pipeline-figma.mjs`).
- No customer names in the repo; test runs clean; every comparison in the README carries real measurements; README updated with the change; stdout of `source.mjs` at most 15 lines.
- Cost rule ("tối ưu tối đa"): each round prints how many `use_figma` calls it asks for; nothing is sent twice unless its result was cut or missing.

## Rulings in this plan

- **C1 (writer) reads of every screen in one round**, by carrier; shots keep the existing `get_screenshot` round after the reads (1x is enough for a Figma source: its pictures are only shown, `crop: []`; user, 2026-12-02).
- **C3 (user, 2026-12-02, "tối ưu tối đa")** the runner stays installed, as `figma.mjs` leaves it: each later read saves one call (about 8 s) and about 3 KB of typing. The clean script removes only the frames `vd-result src-…` (so a `figma.mjs` run half way on the same file keeps its results) and the page `_vd-carriers` when it is then empty and not the only page. One short typed call (< 0.5 KB) at the end.
- **C4 (writer) results folder.** Scripts in `<out>/source/figma/` (`<key>.js`, `<key>.png`, `<key>.run.js`, `carrier.js`, `src-clean.js`); results in `<out>/source/figma/results/` as `<key>.json` (short, typed) or `<key>.png` (carrier), because the carried script `src-read-01.png` and its result PNG would clash in one folder. Shots stay `figma/shot-<k>.png`.
- **C5 (writer) N1.** A full ELLIPSE / RECTANGLE whose `fills` or `strokes` are bound to a variable (`boundVariables.fills` / `.strokes` non-empty) is not a shape leaf of an icon. Its container is walked: the shape keeps its token (R4), the vector beside it is its own svg. Cost: an icon whose circle is coloured by a variable reads as frame + ellipse + svg instead of one svg (same look, more nodes). Not chosen: "LINE is not a real vector in `anyVec`", which breaks ⊖-style icons.
- **C6 (writer) route from the project.** `source.route` (`"bridge"` | `"courier"`, default bridge) in `vd-project.json`; `--route` overrides it. `next.mjs` prints `--ingest` while a courier read is in progress.

## Review Focus

1. The courier saves a carrier result under `.json` or a typed result under `.png` → `resultOf(R, key)` reads either through `readResult` (by content), never by extension alone.
2. A run abandoned mid-way leaves `vd-result src-…` frames → a new `--route courier` round 1 warns (`previous courier read not finished: its result frames are removed by src-clean.js at the end of this run`) and goes on (exit 0); the runner itself drops result frames older than 30 minutes, and the new run's clean removes every `vd-result src-…` frame.
3. A stale result of an older script (a cut read sent again) sits in `results/` → both `results/<key>.json` and `.png` are removed before the new script is written; `checkedRead` still checks node id and hash.
4. The clean script on a file where `figma.mjs` left its own result frames on `_vd-carriers` → those frames and the page stay.
5. A project with `source.route: "courier"` and a finished read: `next.mjs` goes on to ds and never asks for `--ingest` again.

---

### Task 1: N1: a shape with a variable-bound paint is not part of an icon

**Files:**
- Modify: `plugins/vuong-design/core/figma-read.mjs:172-181` (`shapeLeaf` and its comment)
- Test: `plugins/vuong-design/test/figma-read.test.mjs`
- Modify: `plugins/vuong-design/README.md` (the "Icons:" line of "Figma source")

**Interfaces:**
- Consumes: `test/fake-figma.mjs` nodes with `boundVariables` (as in the R4 tests).
- Produces: nothing for other tasks.

- [ ] **Step 1: Write the failing tests:**
  - `N1: paintless frame > [ellipse fill bound to a variable, vector] is walked: the ellipse keeps its bound fill, the vector is its own svg` — frame has no `svg`, 2 kids, kid 0 is the ELLIPSE with its fill's variable id, kid 1 has `svg`.
  - `N1: paintless frame > [line, ellipse stroke bound] (slider) is walked` — frame has no `svg`; the ellipse keeps the bound stroke.
  - `N1: paintless frame > [ellipse unbound stroke, vector] is still one svg (M3 unchanged)`.
- [ ] **Step 2: Run** `cd plugins/vuong-design && node --test --test-name-pattern N1 test/figma-read.test.mjs` — expected: the first two FAIL, the third passes.
- [ ] **Step 3: Implement** in `shapeLeaf(n)`: false when `n.boundVariables` has a non-empty `fills` or `strokes` array (C5).
- [ ] **Step 4: Run** `node --test test/figma-read.test.mjs` — expected all pass (M3 included).
- [ ] **Step 5: README** "Icons:" line: "a full ellipse / rectangle whose fill or stroke is bound to a variable keeps its token: its container is not collapsed (the vector beside it is its own icon)".
- [ ] **Step 6: Commit** `fix(vuong-design): Figma source icons: a shape with a variable-bound paint keeps its token (N1)`.

### Task 2: clean script for a source read

**Files:**
- Modify: `plugins/vuong-design/core/figma-carrier.mjs` (new export, beside `carriersCleanCode`)
- Test: the existing carrier test file (`grep -l carriersCleanCode test/*.test.mjs`), else create `test/figma-carrier.test.mjs`

**Interfaces:**
- Produces: `carriersCleanCode(prefix?: string) -> string`. Without `prefix` exactly as today (whole page). With `prefix` (e.g. `'src-'`): removes the children of `CARRIER_PAGE` named `vd-result <prefix>…`, then the page if it has no children left and is not the only page; returns `{ carriers: <removed>, left: <children left>, page: 'removed' | 'kept' | 'none' }`. One function, one place for the page rule (coding rule: no copied logic).

- [ ] **Step 1: Write the failing tests:**
  - `carriersCleanCode('src-'): only vd-result src-… frames go; figma.mjs result frames and the page stay` — fake file: pages `Screens`, `_vd-carriers` with `vd-result src-list 1`, `vd-result src-read-01 2`, `vd-result batch-01 3`: result `{ carriers: 2, left: 1, page: 'kept' }`, `batch-01` frame still there (Review Focus 4).
  - `carriersCleanCode('src-'): the page goes when emptied, unless it is the only page` — two cases.
  - `carriersCleanCode(): unchanged` — the existing tests still pass untouched.
- [ ] **Step 2: Run** the test file — expected FAIL on the new tests.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** — expected PASS.
- [ ] **Step 5: Commit** `feat(vuong-design): carriersCleanCode(prefix): remove only one run's result frames`.

### Task 3: `source.mjs --route courier` by carrier

**Files:**
- Modify: `plugins/vuong-design/core/source.mjs` (header comment; `COURIER_REFUSED` and `deps.courierRead` removed; `courierPairs`, `courierRound1`, `courierIngest`, `finishCourier`, `runSource`)
- Test: `plugins/vuong-design/test/source-cli.test.mjs` (the I2 test replaced; the two courier tests rewritten; `runC` drops `courierRead`)

**Interfaces:**
- Consumes: `writeScript`, `readResult(path, what) -> { res, text }`, `carryPng(text, 'vdRe')` (tests), `carrierInstallCode()`, `carriersCleanCode('src-')` (Task 2) from `figma-carrier.mjs`; `listScreensPayload(page, { file: true })`, `readScreenPayload(node, { budgetMs, file: false })`, `withFile(read, list)` from `figma-read.mjs` (the bridge's split, so the bytes match the bridge).
- Produces: the CLI rounds below.

Rounds (F = `<out>/source/figma`, R = `F/results`):
1. `--route courier`: warn when `F/state.json` exists with `step !== 'done'` (Review Focus 2). Clear F, write `carrier.js`, `src-clean.js` (`carriersCleanCode('src-')`), `src-list` by `writeScript` (`file: true`); state `{ v: 2, step: 'list', only }`.
2. `--ingest` at `list`: `resultOf(R, 'src-list')`, keep its file block in state, write `src-read-<k>` (budget `BUDGETS[0]`, `file: false`) for every screen to send, all keys in one wave.
3. `--ingest` at `read`: check every read (missing / hash mismatch: named, exit 1, nothing written); a cut one gets a new script with the next budget, its old `.json` / `.png` results removed; when all are in, the `get_screenshot` lines as now (`F/shot-<k>.png`).
4. `--ingest` at `shots`: PNG check as now; write `<out>/source/` as the bridge (`withFile` with the stored file block); last lines `send F/src-clean.js with use_figma (removes this read's result frames)` and `read.json: <path>`; state `done`.

Courier line of rounds 1-3: `courier: agent vd-figma-courier, fileKey <key>: scripts <F>, results <R>, carrier.js first, keys: <k1> <k2> ... (<n> use_figma calls)`, then `then run again: node <source.mjs> --project <p> --ingest`.

- [ ] **Step 1: Write the failing tests:**
  - `courier: list and reads by carrier, shots by get_screenshot, clean last; bytes equal the bridge` — round 1 writes `F/carrier.js`, `F/src-clean.js`, `F/src-list.png`, `F/src-list.run.js`, no FORBIDDEN in `src-list.js`; `R/src-list.png = carryPng(list with file block, 'vdRe')`; round 2 keys `src-read-01 src-read-02`, `2 use_figma calls`; reads saved as carrier PNGs; round 3 prints 2 `get_screenshot` lines; last round ends with the clean line then `read.json: …`; `read.json` hashes equal `runC(['--project', pb], { startBridge: fakeBridge() })` for every screen.
  - `courier: a typed result saved as .json and a carrier result saved as .png are both read` (Review Focus 1).
  - `courier: a cut read gets a new script with a larger budget; its old .json and .png results are removed` (Review Focus 3).
  - `courier: round 1 while a read is unfinished warns and starts again (exit 0)` (Review Focus 2).
  - `courier: a missing read result is named, exit 1, nothing written`.
- [ ] **Step 2: Run** `node --test test/source-cli.test.mjs` — expected: the new tests FAIL.
- [ ] **Step 3: Implement** the rounds; helper `resultOf(R, key) -> { res, text } | null` tries `R/<key>.json` then `R/<key>.png` through `readResult`.
- [ ] **Step 4: Run** the whole suite with browsers: `VD_PLAYWRIGHT_FROM=<dir> node --test test/*.test.mjs` — expected 0 fail.
- [ ] **Step 5: Commit** `feat(vuong-design): Figma source by courier: list and reads by carrier, clean of its own result frames`.

### Task 4: project route, next step, courier agent, docs

**Files:**
- Modify: `plugins/vuong-design/core/project-file.mjs:45` (`SOURCE_KEYS` + `route` check) and its header comment
- Modify: `plugins/vuong-design/core/source.mjs` (`parse`: `route = v.route || project.source.route || 'bridge'`)
- Modify: `plugins/vuong-design/core/next.mjs:9-11, 157-166` (source step)
- Modify: `plugins/vuong-design/agents/vd-figma-courier.md` (last paragraph: a source read goes by carrier with keys `src-…`, results folder, `get_screenshot` round, `src-clean.js` last, typed)
- Modify: `plugins/vuong-design/README.md` ("Figma source": the courier bullet, what it leaves in the file: C3), `plugins/vuong-design/skills/design-pipeline/SKILL.md` (source step), `plugins/vuong-design/.claude-plugin/plugin.json` (0.9.0 → 0.10.0)
- Test: `plugins/vuong-design/test/project.test.mjs`, the file holding the Figma-source `next` tests

**Interfaces:**
- Consumes: `figma/state.json` `{ step }` from Task 3.
- Produces: `readProject(...).source.route` (`'bridge' | 'courier'` or absent).

- [ ] **Step 1: Write the failing tests:**
  - project: `source.route` "courier" accepted; "x" → `"source.route" must be "bridge" or "courier"`.
  - next: `source.route: "courier"`, no read → `source.mjs --project <p> --route courier`; state `step: 'read'` → `… --ingest`, detail `courier read in progress`; `read.json` done and state `done` → ds is next (Review Focus 5).
  - source-cli: `source.route: "courier"` without `--route` writes `F/carrier.js`.
- [ ] **Step 2: Run** those files — expected FAIL.
- [ ] **Step 3: Implement**, with the docs.
- [ ] **Step 4: Run** the whole suite — expected 0 fail; grep the changed files for customer names (none).
- [ ] **Step 5: Commit** `feat(vuong-design): source.route in the project, next step for a courier read, courier agent reads a Figma source; 0.10.0`.

### Task 5: live round trip on the user's test file (vd-carrier-bench)

**Files:**
- Modify: `plugins/vuong-design/README.md` ("Figma source" measured table: courier row)
- Scratch only: `$TMPDIR/vd-10b/{bridge,courier}`

- [ ] **Step 1:** Ask the user to open `vd-carrier-bench` with the bridge plugin; read it with the bridge into `bridge/`; note time, KB, and the time of the shot jobs alone (bridge 2x; input for a later 1x decision on the bridge).
- [ ] **Step 2:** Read the same file by courier into `courier/` (one `vd-figma-courier` agent per round); note per round: wall time, `use_figma` calls, uploaded / downloaded KB.
- [ ] **Step 3:** Compare: every screen's `read.json` hash equal across routes; `ds` on both outs: same `tokens.json` and components (diff empty; shots differ in scale only). Any other difference written down with its cause.
- [ ] **Step 4:** One read-only `use_figma` check: no `vd-result src-…` frame left; `_vd-carriers` gone unless it holds other frames.
- [ ] **Step 5:** README measured table: courier row beside the bridge row; commit `docs(vuong-design): Figma source courier read measured on the test file`.

### Task 6: batched courier read: list, reads and 1x shots in one call (user, 2026-12-03)

Measured on Task 5: courier 161.3 s vs bridge 11.4 s for 6 screens; Figma itself worked ~11 s, the rest was per-call overhead (9 `use_figma`, 6 `get_screenshot`, 7 downloads, 4 rounds). Same remedy as the build (one 400 KB call: 71.8 s for 37 screens vs 133.1 s in 10 calls): fewer, bigger calls.

**Files:**
- Modify: `plugins/vuong-design/core/figma-read.mjs` (new export; the per-screen read body shared, not copied)
- Modify: `plugins/vuong-design/core/source.mjs` (courier rounds), `README.md`, `agents/vd-figma-courier.md`, `skills/design-pipeline/SKILL.md` if it names the rounds
- Test: `test/figma-read.test.mjs`, `test/source-cli.test.mjs`

**Interfaces:**
- Produces `readBatchPayload({ page, names, skip, ids, budgetMs = 90000, maxBytes = 400000, shotScale = 1 }) -> string` (use_figma code, read-only). Without `ids`: lists the page as `listScreensPayload(page, { file: true })` does (same `screens`, `file`, `notes`), then reads every listed screen whose name is in `names` (all when `names` is null) and whose id is not in `skip`, in list order. With `ids`: reads those nodes only, no list, no file block. Per screen: the read exactly as `readScreenPayload(node, { file: false })` returns it (same `sum`, so `checkedRead` and the bridge bytes still hold), and a PNG `exportAsync` at `shotScale` as base64; each screen in its own try/catch. Stops starting new screens when `budgetMs` is spent or the result passes `maxBytes`; a screen cut by the budget is not returned. Returns `{ v: 1, page?, screens?, file?, notes?, reads: { [id]: read }, shots: { [id]: base64 }, errors: { [id]: msg }, left: [id] }`.
- One rule, one module: which screens to read stays in `source.mjs` (`pick`, `plan`); the script only gets the name filter, the skip ids and the ids. The per-screen read code is one function used by `readScreenPayload` and `readBatchPayload`.

Rounds (courier):
1. `--route courier`: `src-batch-1` = `readBatchPayload({ page, names: source.screens || null, skip })`, `skip` = node ids of old `read.json` screens that `plan` would keep (only with `--only` or failed screens; else empty).
2. `--ingest`: `pick` / `plan` on the returned list; store the file block; every planned screen with a read and a shot is checked (`checkedRead`) and kept in state; planned screens in `left`, in `errors`, or missing are sent in `src-batch-2` (`ids`), and so on (`src-batch-<n>`); a screen that comes back in `left` twice is sent alone with the next `BUDGETS` step through the existing per-screen path (`src-read-<k>`), so a huge screen still gets 30 s / 120 s. A read returned without a shot gets the existing `get_screenshot` line for that screen only.
3. When every planned screen is in: write `<out>/source/` as now (`withFile`), clean line, `read.json:` last.

Expected cost on the 6-screen test file: 1 upload, 1 `use_figma` (+ `carrier.js` on a new file), 1 download, 1 clean call, no `get_screenshot`. Not measured until step 6.

- [ ] **Step 1: tests (figma-read):** `readBatchPayload: list + reads + 1x shots in one result; each read equals readScreenPayload(node, { file: false }) byte for byte; names / skip filter; read-only (FORBIDDEN)`; `readBatchPayload: budget spent -> the rest in left; maxBytes -> the rest in left; a throwing screen -> errors, the others read`; `readBatchPayload({ ids }): no list, no file block`.
- [ ] **Step 2: tests (source-cli):** `courier batched: one round reads all 6 and writes the same bytes as the bridge (read-NN.json, decl.json; shots from the batch)`; `courier batched: left screens go in src-batch-2 by ids`; `courier batched: a screen left twice falls back to src-read-<k> with the next budget`; `courier batched: a read without a shot gets one get_screenshot line`; existing courier tests updated to the new rounds; `--only` with an old read.json sends `skip`.
- [ ] **Step 3: run** — expected FAIL.
- [ ] **Step 4: implement.**
- [ ] **Step 5: run** focused, then the full suite (0 fail). Docs: README courier bullet (rounds, call counts), agent doc (keys `src-batch-<n>`), and remove what no longer applies. Commit `perf(vuong-design): courier source read in one batched call (list, reads, 1x shots)`.
- [ ] **Step 6 (controller, live):** re-run Task 5's comparison on vd-carrier-bench; README measured table: the batched courier row (wall time, calls, KB); reads byte-equal to the bridge; clean leaves nothing. Commit `docs(vuong-design): batched courier read measured`.
