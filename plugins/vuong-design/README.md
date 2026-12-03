<p align="center"><img src=".claude-plugin/icon.png" alt="vuong-design logo" width="120"></p>

# vuong-design

Static HTML → design system → Figma with variables, components and IDs, verified node by node.

Status: the steps from HTML to a checked Figma file all work (design system, questions, approvals, components, Figma send and check), and so do the IDs (stable node IDs, a review page, IDs written to Figma, a scan of hand edits), with decision pages that ask every open question with radio choices (the ID page and the Figma approve page) and the `design-data.json` export with numbered screen images ([IDs](#ids)). Real run 2026-12-01, `templates/starter.html` (5 screens) on a real Figma file: the ID page (a copy kept with no ID; a copy given an ID, S3-SH-08, and written to Figma; that node deleted in Figma, so `next` stopped at ids with a "Deleted in Figma" card; Submit with it unanswered gave the gate and saved nothing; Retire, then `next` passed ids), the Figma approve page (Keep on S2 and Rebuild S1 in one Submit; `next` printed `plan --force S1`, rebuild.json was used, S1 rebuilt, then check 5/5 screens pass, 17/17 variants) and export (5 screens, 124 IDs, design-data.json 37.6 KB, 1.47 s, images 140-167 ms per screen).

## Quick start

`PLUGIN` below is this folder (`plugins/vuong-design`). Every step reads its arguments from one project file, and `next.mjs` tells you where you are and what to run next, so you never need to remember the order or the flags.

In Claude Code you can also just ask, e.g. "take design/screens.html to Figma" or "what is the next design step?". The `design-pipeline` skill then runs these steps with you: it creates the project file, runs `next.mjs` and the command it prints, and opens the answer and approve pages for you to decide.

1. **Project file.** Create `vd-project.json` in your project (paths are relative to it; see [Project file](#project-file)):
   ```json
   { "version": 1, "html": "design/screens.html", "out": "build/vd-ds",
     "rules": "vd-rules.json", "allowlist": "vd-allowlist.json", "components": "vd-components.json",
     "figma": { "out": "build/vd-figma", "file": "My design" } }
   ```
   `components` names the class declarations of step 6 (the file comes later: `cmp.mjs` writes a draft to start from). `"components": false` sends the screens to Figma as plain layers, without components.
   No HTML yet? Ask Claude to use the `spec-to-html` skill on your spec: it writes a page in the input profile, so `root` and `widen` can be left out.
2. **Where am I?** `node PLUGIN/core/next.mjs --project vd-project.json` lists the steps done and prints the next command. Run it after every step.
3. **Design system.** `node PLUGIN/core/ds.mjs --project vd-project.json` (about 10 s per screen). Its output is `report.html` (does every screen match?) and `design-system.html` (tokens, questions).
4. **Answer the questions** in the browser: `node PLUGIN/core/answer.mjs --project vd-project.json`, Submit, run ds again.
5. **Approve what is fine** in the browser: `node PLUGIN/core/approve.mjs --project vd-project.json`. Tick the findings that are fine, Submit, run ds again. Repeat 4-5 until every screen passes.
6. **Components**, before the first Figma send: `node PLUGIN/core/cmp.mjs --project vd-project.json`. It writes `components.json`, `components.html` (preview) and `vd-components.draft.json`. Then choose the components in the browser: `node PLUGIN/core/answer.mjs --project vd-project.json --components` opens one row per class, the recommended ones ticked (a control, or a painted block used on 2 screens or more; left out: no paint of its own, always inside another component, 1 screen only, more than 3 structures). Check counts what the choice builds; Submit saves `vd-components.json` (the old one kept as `.bak`) and runs cmp. Classes not ticked are dropped by name, so they are built as layers. `next.mjs` stops here until `components.json` is newer than the ds report and the declarations, and `figma.mjs plan` refuses a stale one: the component batches go to Figma before the screens, which use them as instances. Components added after the screens were sent rebuild those screens in place (a frame edited by hand is kept unless `--force`).
6b. **States** the HTML does not have (pressed, disabled, loading...), proposed by cmp: `node PLUGIN/core/answer.mjs --project vd-project.json --states` opens the component preview at its form. Look at the cells tagged "proposed", change a value if needed, then Approve (Figma gets them) or Do not draw them. It is saved into `vd-rules.json`; run cmp again. `next.mjs` stops at this step until you decide; a change in the states section alone does not ask for ds again.
6c. **IDs**: `node PLUGIN/core/ids.mjs --project vd-project.json` gives every node a stable ID (`ABC1002-IN-01`) in the ledger folder (`ids`, default `<project folder>/ids`), then `node PLUGIN/core/answer.mjs --project vd-project.json --ids` opens the review page: Submit makes the IDs of that screen official. Only official IDs go to Figma. See [IDs](#ids).
7. **Figma.**
   - Once per machine: `figma.mjs serve` copies the plugin to `~/.vuong-design/figma-plugin/` (`VD_FIGMA_PLUGIN_DIR` overrides it) and prints the manifest path on a line of its own. In Figma Desktop, Plugins → Development → Import plugin from manifest…, paste that path. A plugin update needs no new import: serve copies the new files there and asks to reopen the plugin window (only a changed manifest asks for a new import).
   - Each time: open the file and run the "vuong-design bridge" plugin, leaving its window open.
   - Then run the commands `next.mjs` prints, in order:
     - `figma.mjs plan … --ids <ledger folder>`
     - `figma.mjs serve … --send pending --shots`
     - on a new file, `figma.mjs plan` again, then `figma.mjs serve … --send pending --scan`: the ids batch needs the Figma node ids of the built screens
     - `figma.mjs serve … --scan` when a screen with IDs has no scan of its current build (the scan otherwise rides in the shots call)
     - `figma.mjs check`
     - `approve.mjs --project … --figma` for what Figma draws differently.
8. **Export**: `node PLUGIN/core/export.mjs --project vd-project.json` writes `design-data.json` and the numbered screen images. `next.mjs` offers it only when nothing blocks it.

Requirements: Node 18+ and Playwright for the steps that open a browser (`ds`, `layout`, `figma check`); see [Setup](#setup).

## Project file

`vd-project.json` (R91, `core/project-file.mjs`) holds the arguments of every step. `layout.mjs`, `ds.mjs`, `answer.mjs`, `approve.mjs`, `cmp.mjs` and `next.mjs` take `--project <file>`. A flag given on the command line overrides the file. Paths are relative to the folder of the project file. An unknown key is an error, so a typo is never ignored silently.

| key | used by | meaning |
|---|---|---|
| `version` | all | `1` (required) |
| `about` | none | free text |
| `html` | layout, ds | the source page (required unless `source`; exactly one of the two) |
| `source` | source, ds, next | `{ "kind": "figma", "file", "link", "page"?, "screens"?, "route"? }` (`route`: `bridge` or `courier`, how `source.mjs` reads; not `figma.route`, which is how the build is sent): Figma screens as the input instead of `html` ([Figma source](#figma-source)) |
| `root`, `widen`, `name` | layout, ds | as `--root`, `--widen`, `--name`; leave them out for a page in the input profile |
| `viewport`, `widenBy` | layout, ds | as `--viewport`, `--widen-by` (px) |
| `webFonts` | layout, ds | `false` = `--no-webfonts` |
| `out` | all | the ds output folder (`--out` of layout / ds / answer / approve, `--ds` of cmp / figma plan) |
| `rules`, `names` | ds, answer, cmp | the rules and names files; used once they exist (answer creates the rules file); `rules` defaults to `vd-rules.json` next to the project file once it exists |
| `allowlist` | layout, ds, approve, figma check | the allowlist; used once it exists (approve creates it); default `vd-allowlist.json` next to the project file once it exists |
| `components` | cmp, next, figma plan (via next) | the components file; `false`: no components (next.mjs skips the step and plans with `--no-components`) |
| `ids` | ids, answer `--ids`, export, figma plan (via next: `--ids`) | the ID ledger folder; default `<project folder>/ids` |
| `figma.out`, `figma.file`, `figma.page`, `figma.route` | next, approve `--figma` | the `figma.mjs` folder, the Figma file name (`serve --file`), page (`plan --page`) and route: `"bridge"` (default) or `"courier"` (no Figma Desktop: next.mjs plans with `--batch-kb 400`) |
| `shared`, `app` | ds, shared, answer `--shared`, cmp, ids, export, next | plan 14: the shared design system folder (hub) and this app's code (a letter then letters or digits, at most 8; required with `shared`); see [Shared design system](#shared-design-system). Without `shared` every step runs as before |
| `themes` | next, figma plan (via next) | `{ "Dark": "screens-dark.html" }`: other pages of the same screens in another theme. Each page's `:root` colour custom properties (`--color-ink` ...) become a mode of the Figma Role collection (`role/color-ink` gets the Dark value); the default mode is renamed Light. Switch a page or frame to the mode in Figma. Only the first mode of a collection gets the token values, so a mode added by hand is never overwritten |

`next.mjs` never runs a step. It reads what the steps wrote and compares file times: a page, rules, names or allowlist file newer than `report.json` means ds must run again, and a ds report newer than the Figma `state.json` means plan must run again. The ids step is not a file time: next.mjs runs the ids step in memory and compares with the ledger on disk (94-172 ms per call on the 20-screen corpus; `next.mjs` itself 0.34-0.35 s). Then it prints the first step not done, with its command; the steps done before the last two are named on one line, so stdout stays within 15 lines. The ids step also waits while hand edits found by the last scan have no answer in the ledger (e.g. a node added by hand and deleted in Figma). A pending `rebuild.json` makes it print `figma.mjs plan … --force <screen> [--force cmp:<name>]` for the screens and components chosen on the approve page, before the Figma check even when that is out of date (a Submit with a Keep and a Rebuild saves the allowlist too): rebuild, send, then check. The file records the report it was chosen on (`report`); a later check keeps it pending while one of its screens still fails there (a `report.json` that cannot be read keeps it pending too, and the line names the error). It is not acted on once none of them fails (a file without `report`: once it is older than the last check), and that, or an unreadable file, gets a line asking to choose again on the page. A failing screen with nothing to approve (an unexplained norm root, a data finding, an unchecked node) stops it with the reason: the HTML or the plugin must change.

## Figma source

Figma screens as the input instead of an HTML page (part 1 of plan 10). Same flow: `source.mjs` reads the screens, then `ds` -> `cmp` -> `ids`. No browser step and no A/B size check (nothing to capture or verify against). Building and editing in Figma from such a project comes with part 2: `next.mjs` and `figma.mjs` print that sentence (`FIGMA_PART2`) after the ids step.

```json
{ "version": 1, "out": "build/vd-ds", "rules": "vd-rules.json", "allowlist": "vd-allowlist.json", "components": "vd-components.json",
  "source": { "kind": "figma", "file": "<Figma file name>", "link": "<figma.com/design URL>", "page": "Screens", "screens": ["Login", "Home"] } }
```

`file`, `link` (a figma.com `/design/` or `/file/` URL) and `kind` are required; `page` and `screens` (frame names, in order) are optional (default: every top-level frame >= 320 px wide of the current page, sections included). `next.mjs` prints `source.mjs --project vd-project.json` as the first step; read again whenever the Figma screens changed (only missing / failed screens or `--only <names>` are sent; a screen whose node hash changed prints `changed: <name>`).

```
node core/source.mjs --project <vd-project.json> [--out <ds out>] [--route bridge|courier] [--only <name,...>] [--ingest]
```

- **bridge** (default): one bridge run on `source.file` (plugin "vuong-design bridge" open in Figma Desktop): a list job, then per screen a read job and a PNG shot (scale 2). A read cut by its time budget is sent again with 8 s, 30 s, 120 s. The file's variables and styles come once, with the list job, not with every read (on the measured test file they were 94.8 KB of each ~113 KB read: the 6 reads below go from 678 KB to about 204 KB); each `read-NN.json` still holds them.
- **courier** (`--route courier`, or `"source": { "route": "courier" }` in the project; the command line wins; no Figma Desktop): rounds, each ending with the line to run next: `--route courier` writes the scripts into `<out>/source/figma/` (`<key>.js`, `<key>.png`, `<key>.run.js`, `carrier.js`, `src-clean.js`) and prints the agent line for one key, `src-batch-1`: one batched call (by carrier like `figma.mjs` scripts) that lists the page with the file block, reads every screen (`source.screens`, or all; screens a partial rerun keeps are skipped) and exports each one's shot (PNG 1x; a Figma source's pictures are only shown); after the first screen it stops starting screens after 90 s or 400 KB of result (the list and file block count). `--ingest` checks the result (a missing one is named (send it again); a bad one (error, hash mismatch) is named with the file to remove and the key to send again), keeps every read with its shot, and sends what the batch left, or what failed in it, again by id (`src-batch-2`, ...; a screen left untried counts no try); a screen whose read is cut twice goes alone (`src-read-<k>`) with the first budget above the batch's 90 s (120 s; cut there, it fails); the screens round 1 skipped (kept from an earlier read) are kept at ingest even when the page changed since; a read without a shot gets one `get_screenshot` line (saved as `figma/shot-<k>.png`). In the usual case a read is 1 upload, 1 `use_figma` (+ `carrier.js` on a file that never had it), 1 download and the clean call, no `get_screenshot` (measured below). When every screen is in, `--ingest` writes `read.json` as the bridge does and asks for `figma/src-clean.js` to be sent with `use_figma` (typed, 416 B measured); `src-clean.js` is sent at the end of every courier read, also when the last `--ingest` exits 1 because screens failed (a controller that stops on exit 1 must still send it). Started with `--out <dir>`, every printed `--ingest` line carries `--out <dir>`. Results go to `<out>/source/figma/results/` as `<key>.json` (short, typed) or `<key>.png` (carrier). State is in `figma/state.json` (`step`: read, shots, done); `next.mjs` prints `--ingest` while a round is in progress. Agent: `vuong-design:vd-figma-courier`.
  - **What it leaves in the Figma file**: nothing visible. The runner (`crun` / `crunv`, root shared plugin data, invisible) stays installed, the same one `figma.mjs` installs, so a later read or build saves the install call. `src-clean.js` removes only this read's result frames (`vd-result src-...`, so a `figma.mjs` run half way on the same file keeps its own) and the page `_vd-carriers` when it is then empty and not the only page. No layer, variable or style is changed. A courier read left half way and then run with `--route bridge` is dropped; its `src-clean.js` is kept as `<out>/source/src-clean.js` and the bridge run prints one line to send it (1 `use_figma` call) so its result frames do not stay. Whether Figma keeps the uploaded script images (the PNGs) in the file after the frames are removed: not known (not measured).
- **Read-only**: the read jobs only read (no `create*`, no `set*`, no plugin data). On the bridge route nothing is written to the Figma file; on the courier route only the carrier's own frames and runner, as above.
- Output `<out>/source/`: `read-NN.json` (never read by the model), `shot-NN.png`, `images/`, `decl.json`, `read.json`. stdout is at most 15 lines.
- **Failed screens**: `read.json` marks them `failed`, stdout names them and the cause, exit 1 and `next.mjs` stays at the source step; run `source.mjs` again (the screens read are kept); on the courier route, once the round is done, that is `--route courier` (`--ingest` exits with "nothing to ingest"). `ds` reports them as `sourceFailed` in `report.json`.

Mapping, in short:
- Figma variables are the official tokens and are reused, never duplicated (R4): the role token path is 1:1 with the variable name (split on `/`; a leading `role/` is dropped, as the HTML path names them; a collision gets `-2`); `$extensions` keeps `{ var, collection, id }`, and a later Figma build binds to the variable, never creates it or sets its value.
- Icons: a node whose visible subtree is only vector leaves under containers with no paint of their own (fill, stroke, effect) is one icon, at any size; a node with paint of its own (button, switch track) is never collapsed. A full ellipse / rectangle whose fill or stroke is bound to a variable keeps its token: its container is not collapsed (the vector beside it is its own icon).
- A one-side or per-side border drawn as an overlay child (stretched, parent size, strokes only) folds into the parent's border (`strokeOverlay`).
- A layer name that is a spec id (`n.0.11.5`, as the whole name or last word) or an auto text name is not a class; Figma default names (`Frame 12`) are not classes either. Variant classes come only from component sets.
- Raster (PNG of the node, not rebuilt; R5): mask, boolean operation, a node or fill blend mode other than normal, a solid fill above a gradient / image fill, and only for a node with no text below it (its subtree is then not read). The screen itself is never one. A node with text below keeps its structure; the paint it cannot carry is noted and listed in `paint.unsupported`.
- 2 or more solid fills (a base colour plus a tint) become one background colour, composited exactly (alpha over, bottom first: `a = as + ad(1 - as)`, `c = (cs·as + cd·ad(1 - as)) / a`).
- One width only: the A/B size rules are skipped for these screens (`counts.oneWidthSkipped`) instead of guessing.

Measured on the same file (2026-12-03, 6 screens, page `T8 Screens` of the test file; Sonnet courier agent). The per-screen courier column is the earlier form (a list round, then one read call per screen, then `get_screenshot`); the batched column is the current one:

| | bridge | courier, per screen (earlier) | courier, batched (now) |
|---|---|---|---|
| wall time, whole read | 11.4 s | 161.3 s from the first command to the last --ingest, including the controller's turns: list round 56.0 s (agent 35.9 s, incl. `carrier.js`), reads round 80.9 s (agent 80.6 s), `get_screenshot` + curl round 24.2 s | 39.0 s from the first command to `read.json`, including the controller's turns (agent 28.8 s; runner already installed); then the clean call (agent 14.5 s, with one extra read-only check call) |
| `use_figma` calls | 0 (13 bridge jobs) | 9: `carrier.js` 1, `src-list` 1, `src-read-NN` 6, `src-clean.js` 1; plus 6 `get_screenshot` | 2: `src-batch-1` 1, `src-clean.js` 1 (+ `carrier.js` on a file without the runner); 1 upload, 1 download; no `get_screenshot` |
| downloaded / written | `read-NN.json` 678 KB | result carriers 208.1 KB (`src-list` 95.2 KB with the file block, reads 9.0-24.8 KB each) | uploaded 15.6 KB (`src-batch-1.png`), result carrier 393.1 KB (list, file block, 6 reads and 6 shots) |
| shots | 2x, 720 x 1600, 272.9 KB | 1x, 360 x 800, 138.7 KB | 1x from `exportAsync` in the batch, 360 x 800, 139.0 KB; pixel for pixel the same as the `get_screenshot` shots |
| `read-NN.json`, `decl.json` | | byte for byte equal to the bridge's (6/6, same hash in `read.json`) | byte for byte equal to the bridge's (6/6); `read.json` differs from the per-screen run in `at` only |
| ds / cmp | 0.29 s | 0.24 s; `ir.json`, `spec-norm-*`, `tokens.json`, `questions.json`, `normalisation.json`, `coverage.json`, `components.json` equal; `report.json` differs in time and shot size only | not run again (same reads, same shot pixels) |
| left in the file | nothing | `src-clean.js`: 7 result frames removed, `_vd-carriers` removed (it held nothing else); the runner stays | `src-clean.js`: 1 result frame removed, `_vd-carriers` removed; the runner stays |

Measured round trip (2026-12-02, Figma Desktop, bridge): `templates/starter.html` (6 screens) built into a test file by the HTML path (12/12 jobs, 26.9 s in Figma, 92.4 KB sent, `figma check` 6/6 pass, 31/31 variants), then a second project with `source` on that page read it back.

| | first pass | after the reader fix |
|---|---|---|
| read, bridge | 6/6, 11.9 s, ~680 KB | 6/6, 13.6 s, 676 KB |
| ds | run | 6/6 pass, 0.22 s |
| cmp / ids | run | 20 components; ledger 6 of 7 files, 35 unclear matches |
| nodes (spec-norm per node, HTML build vs Figma read) | 200, 172 same, 3 only in HTML, 17 only in Figma | 203, 192 same, 0 / 0; 11 differ in paint only (sizes within 1 px: 203) |
| primitive tokens (colour 8, space 21, size 11, radius 4, border 1, shadow 2, font 13, typography 8) | identical, except size 16 vs 11 | identical values in every group |
| roles | 37 `role.role.*` | 68 from Figma vs 52 from HTML, 38 same names |
| components | 30 vs 21 | 20 vs 21 |

The reader fix (b35640c) removed all 3 + 17 unmatched nodes: icons read as frames, a FAB and a switch track swallowed as icons, the border overlay read as an extra child, spec-id layer names turned into classes, `role.role.` paths. The remaining representation differences, none a reader defect:
- 8 borders: a zero-width side is `none` + `currentColor` in the HTML build, `solid` + the stroke colour in the read; visible sides and `strokeOverlay` equal.
- 3 background alphas: 0.45 vs 0.451 (scrims): the builder sends 8-bit `#RRGGBBAA` (0.45 -> 115/255), the read gives what Figma holds.
- Tokens only in the Figma read (19): primitive-collection variables the build bound to nodes become role tokens named after the variable. Type / effect styles take the Figma style name (`type-t14-400`, `shadow-s01` vs `size-body`, `shadow-card`). A variant class is `<axis>-<value>` (`trow-variant-default-border-width` vs `trow-border-width`); variant values are named `variant-default`, `is-on` vs `default`, `on`. Icon strokes of the built svg layers have no class (`div-svg-stroke`).
- Components: same names except `nav-item`, skipped on the read (3 different child signatures: one variant holds the drawn svg frame, the other two hold icon instances).

Known limits:
- Two Figma variables with the same name in two collections bind to one at build.
- Nested Figma roles are not picked as the focus / error colour by `states.mjs`.
- `nav-item` is lost on read-back of a vuong-design build (builder detail: svg layers named by id).
- `link` is required although the bridge targets the file by name.

## Setup

- Node >= 18. No npm dependencies in this plugin.
- Once per machine: `npx playwright install chromium`. It installs the browser, and npx leaves Playwright in npm's cache (`~/.npm/_npx/`, on Windows `%LOCALAPPDATA%\npm-cache\_npx\`), where the plugin finds it. Nothing else to set, and nothing is added to the project.
- Playwright lookup: `$VD_PLAYWRIGHT_FROM` alone when it is set (a directory containing `node_modules/playwright` or `node_modules/playwright-core`); otherwise the current project's `node_modules`, npm's global folder, then npm's npx cache (newest first). Nothing is installed automatically.
- Uses the Chromium already installed by Playwright (`ms-playwright/chromium-*`); it never downloads a browser.

## Tests

```
VD_PLAYWRIGHT_FROM=/path/to/dir node --test plugins/vuong-design/test/
```

## Input profile and lint

Input HTML should follow [PROFILE.md](PROFILE.md) (`vd-html v1`): screens marked `data-vd-screen`, tokens as CSS variables, flex layout, no scripts, `data:` images. Every rule has a code (`E1..E9` break the pipeline, `W1..W22` lower accuracy). [DESIGN.md](DESIGN.md) holds the design principles `spec-to-html` follows; a project's own design system wins over it.

```
node plugins/vuong-design/core/lint.mjs --html <file> [--root <sel>] [--widen <sel>] [--out <dir>] [--strict] [--log <runs.jsonl>] [--json]
```

One page load and one widening (A, A + 120 px), no model, a few seconds. stdout is at most 15 lines (summary, the 10 worst finding groups, a pointer to `lint.json` in `--out`). Exit code 0 no errors, 1 errors (or warnings with `--strict`), 2 usage or setup error. It never modifies the HTML. `--log` appends `{ ts, tool: 'lint', file, ms, screens, error, warn }` to a JSONL file.

Flow for new designs: `skills/spec-to-html` (spec to HTML, lint loop of at most 3 rounds) starting from `templates/starter.html`, then `layout.mjs` / `ds.mjs`, which run the lint gate first and need no `--root` for a profile file.

## Diagnose and session log

```
node plugins/vuong-design/core/diagnose.mjs --out <layout or ds output dir> [--max <n>] [--json]
node plugins/vuong-design/core/session-log.mjs --log <runs.jsonl> [--transcript <session.jsonl>] [--label <text>]
node plugins/vuong-design/core/runs.mjs --project <vd-project.json> [--since <ISO date>] [--json]
```

- `diagnose.mjs`: a few lines per failing screen (screen id from `data-vd-screen`, then roots, approvals, crops, data,
  unchecked, each with width A/B, delta [dx, dy, dw, dh] px and the node as the last three `tag.class` levels). Lets a
  model act on a failed layout without reading `report.json` / `ir.json`. Exit 0 all pass, 1 a failure, 2 usage.
- `session-log.mjs`: appends the current Claude Code session's cost (models, API calls, output / input / cache tokens,
  minutes) to a runs log, from the transcript of the session that runs it (`CLAUDE_CODE_SESSION_ID`; else the newest
  transcript of the working directory's project folder, never another project's), with each subagent transcript
  counted on its own (R107).
- `diagnose.mjs` lists only the findings still open (one the allowlist allows is left out), so its lines match the
  counts of each screen's header (R116).
- `runs.mjs`: what the task cost so far. `ds.mjs`, `cmp.mjs` (also when the answer server runs it, R117) and every `figma.mjs` command append one line (time,
  exit code, 0 model tokens) to `<ds out>/runs.jsonl` or `<figma out>/figma/runs.jsonl`; `figma.mjs serve` adds the KB
  sent and received. `runs.mjs` adds them up per step, with the agent's tokens when `session-log.mjs` wrote them to
  `<ds out>/runs.jsonl`. `next.mjs` prints the total in one line. `VD_RUNS_LOG` sends every line to one file.

## Layout CLI

```
node plugins/vuong-design/core/layout.mjs --html <file> --out <dir> [--root <selector>] [--no-lint] \
  [--widen <selector>] [--name <selector>] [--widen-by <px>] [--viewport <px>] \
  [--tol-frame <px>] [--tol-text <px>] [--tol-model <px>] [--tol-text-round <px>] [--no-webfonts] [--no-cache] \
  [--allowlist <json>] [--mutate [--mutate-sample <n>]]

node plugins/vuong-design/core/layout.mjs --corpus plugins/vuong-design/test/corpus.json --out <dir> [same options]
```

- `--root`: selector of the screens (one screen per match). Optional: without it the file is taken to follow the input profile, screens are `[data-vd-screen]` and, when the file has a `data-vd-widen` element, `--widen` defaults to `[data-vd-widen]`. `--name` does not read `data-vd-name` yet (screens are named from the `--name` selector, else `s<index>`).
- Lint gate: in `--html` mode the file is linted first (`core/lint.mjs`, one page load on the shared browser): its summary goes to the log and `lint.json` to `<out>`; any error stops the run with exit 1 (`lint: N errors, fix them or pass --no-lint`), warnings do not. `--no-lint` skips the gate. `--corpus` mode never lints. A selector that matches nothing is left to the pipeline (usage error, exit 2). `ds.mjs` shares this CLI and gate.
- `--widen`: the element to widen for width B (the screen or an ancestor). `--name`: selector inside a screen whose text names it.
- Tolerances default to 0.5px (frames), 1px (text), 2px (Figma model deltas before they need approval).
- Fonts: before measuring, the source page is re-rendered with the face Figma will use: a Google Fonts face when Figma has the family (reason `version`), otherwise a substitute such as Inter for system-ui or Times New Roman (reasons `not-in-figma`, `system`); `line-height: normal` is written as explicit px (Figma has no "normal"). Google Fonts are fetched even when the page does not reference them; only the family name is sent. `--no-webfonts` stops that extra fetching only: the page's own font links and `@font-face` rules still load during capture and are copied into the proxy. Families that do not render are reported (`font-face` data finding when a used face is missing in the proxy).
- `--mutate`: also plants known errors to check the checker (≈30 s per screen); `--mutate-sample <n>` limits it to n screens per file. A missed mutation makes the run exit 1 (R53); a kind with no candidate node is `skipped`, not missed.
- `--corpus`: runs every file of a corpus JSON (`files: [{ file, root, widen? }]`, names relative to `--corpus-dir` or `$VD_CORPUS_DIR`) and uses its `allowlist` unless `--allowlist` is given.

Speed (R95): screens run in parallel, each worker on its own Chromium process (`VD_JOBS=<n>`, default half the CPU cores, 2 to 6; a run gives the same bytes as `VD_JOBS=1`). Each screen's proxies and verify result are kept in `<out>/.cache` (ds, layout) and `<figma dir>/.cache` (figma check: the local proxies) and reused when the key is unchanged: the captured tree, the content of the local image files it names, the font map, the options, the target spec with its records and the entries they name, the plugin code (every file of `core/`) and the Chromium version. Screenshots are not in the key (GPU raster gives a few different pixels from run to run on the same page); a screen with a canvas, video or iframe is never cached. `--no-cache` renders everything again.

Environment: `VD_PLAYWRIGHT_FROM` (see Setup), `VD_CORPUS_DIR` (corpus mode and the acceptance test), `VD_ACCEPT_MUTATE=1` (mutation part of the acceptance test), `VD_ACCEPT_RULES=<rules file>` (the acceptance test normalises each file with that rules file and also requires no unexplained norm root and no norm-spec finding).

Outputs in `<out>` (corpus mode: `ir.json` and `spec-*.json` in `<out>/<file name without .html>/`):

| File | Content |
|---|---|
| `ir.json` | the captured screens (boxes at widths A and B, paint, fonts, font substitutions, normalisation counts), without PNGs |
| `spec-<id>.json` | the modelled spec of a screen (compact JSON; `specBytes` is its size, `payloadOver50k` when above 50 000) |
| `report.json` | per screen: summary row, the gate after the allowlist, the full verify report, flags, mutations |
| `report.html` | self-contained page (images inline, works offline): a "How to read this report" section, the summary table, then per screen a one-line verdict (what failed, whether you must act), every unexplained root, needs-approval entry and crop fail with the source crop and the proxy crop side by side (crops caused by a layout error are shown linked, with that root), data findings, and the "Normalisation" section (font substitutions with their reason, line heights made explicit, original vs measured screen). Every number carries its unit (px, %, 0-255 colour difference); identical findings repeated across screens are grouped |

Exit code: 0 when every screen passes, 1 when one does not (or a mutation was missed), 2 on a usage or setup error.

What is checked (beyond coverage and position per node): position is checked independently of size, per axis (R49), so a size explanation never excuses a wrong position. A stretched (FILL) item on its row or column's main axis is judged like space-between whatever the packing (R60, replacing R57): the first item by its near edge, the last by its far edge, a sole item by both, a middle item by either. A padding error it absorbs is a position error even when a shrink flag explains its size. Data checks run at every size (R50): border radius (per corner), font size, weight, style, decoration, transform, family and colour per text run, inline svg content hash, image fit, object-position and src. An image whose `object-fit` is not cover, contain or fill, or whose `object-position` is not the centre, is `unsupported` (R59: a Figma image fill cannot reproduce it). Text, icon and image leaves are also cropped and compared at any size. The paint data checks (colour, stroke, visibility, radius, run styles, svg, image, effect) read the proxy DOM at width A only; crops of the leaves run at both widths A and B, so a paint difference that appears only at B is caught on a leaf by its crop and not by a data check (M-a). Page CSS on a sprite target that an inline svg inlines is carried or reported like page CSS inside the svg (M-e). `font-face` findings (R55) report a used face (weight/style) that did not load in the proxy. For an installed (system) family, every bold or italic face used is drawn with `font-synthesis: none` next to the same text without that trait; equal width and pixels mean the face does not exist and Chrome would have synthesised it (R58; pixels settle the fonts whose real italic or bold keeps the regular widths, e.g. Arial italic or a monospace font).

Allowlist entries: `{ file, screen, node, width: "A"|"B", kind: "root"|"approval"|"crop"|"edited", stage?: "figma", delta + why | ratio + peak | sig, fingerprint, reason, approved }` (`file` relative to the corpus dir). R102: `stage: "figma"` marks an entry approved on a `figma.mjs check` report; an entry without it is a ds (or layout) entry. ds compares the source with the Figma model's prediction and figma check with what Figma drew, so one node can measure differently at the two (a text Figma draws 1 px narrower than predicted: dw +0.69 at ds, -0.31 at check): each stage keeps its own entry, ds honours only ds entries, figma check both. Each entry records what was approved (R51): the magnitude (`delta` [dx, dy, dw, dh] for roots and approvals, `ratio` and `peak` for crops) and the node's `fingerprint` (source tag, class, text or icon ref); it is honoured only while the node keeps that fingerprint and the finding stays within the approved magnitude (+0.25 px per delta component, +0.02 ratio, peak no larger). R56: a root or approval entry also records its axes (`why`); the finding must have no axis the entry lacks, and every delta component must keep the approved direction (a component within 0.25 px may have either), so an approved shrink never covers a growth or a new position error. A container's fingerprint also holds its child count, its parent's child count and a hash of its first text, so a neighbour that shifts into the id after a removal does not inherit the entry. An approved entry with an empty reason shows as allowed by "approved". `report.json` has an `allowlistDraft` per screen with these fields filled in (`approved: false`) to copy from. Only `approved: true` entries count, and only for unexplained roots, needs-approval entries and crop fails (a crop linked to a root counts only with that root's entry); unchecked nodes, skipped layers and data findings (including `unsupported` paint and `effect` mismatches) always fail. Entries are approved by the user, from `report.html`.

## Design system CLI

```
node plugins/vuong-design/core/ds.mjs --html <file> --root <selector> --out <dir>   [--rules <vd-rules.json>] [--names <vd-names.json>] [every layout.mjs option]

node plugins/vuong-design/core/ds.mjs --corpus plugins/vuong-design/test/corpus.json --out <dir> [same options]
```

Runs the layout pipeline, then per HTML file (all its screens together, since roles and scales are file-wide): inventory -> normalize (with the rules file) -> apply-norm per screen -> verification of the target spec (a third render, the norm proxy, R66) -> tokens -> coverage -> `design-system.html`.

- Rules file: `--rules`, else `vd-rules.json` in the current directory when it exists, else none (every question stays `ask`, nothing but `auto` entries is applied). Names file: `--names`, else `vd-names.json` in the current directory when it exists. Both are only read; open answers are drafted into `<out>/vd-rules.draft.json`.
- Corpus mode writes one design system per HTML file, in `<out>/<file name without .html>/`; `report.json` and `report.html` cover all files.
- Exit code as `layout.mjs`: 0 when every screen passes the gate (an unexplained root of layer `norm`, i.e. a change of the target spec no entry explains, fails its screen and cannot be allowlisted) and no mutation is missed; 1 otherwise; 2 on a usage or setup error (bad rules / names file, an answer that is not one of its options). Open questions never fail the run; the last line gives their number.
- With a target spec, the Figma-model layer judges the spec that will be built (R75): the norm proxy against the same records on the unmodelled spec. A plan-1 approval with no counterpart there is listed in `norm.approvalsResolved`, but only when the node or its record scope carries a box or type record (R78).
- The norm layout proxy (the records replayed on the unmodelled spec) must be marked `normLayout` and is checked like the norm proxy (R78): every deviation from the layout proxy that the records do not predict is an open norm root.
- A crop failure is explained by the norm only when the records caused it (R77): the same crop against the plain layout proxy passes, and the node's own paint / type / icon record changes something (not in `norm.unused`) and its change shows in the norm layout proxy against the layout proxy. For an icon's own ICON_FRAME / SRC_SQUASH record, the plain layout proxy cannot pass (that is why the record exists): the norm layout proxy must draw the icon at the record's size instead.
- Every applied record must name an `auto` / `answered` entry with the same prop, from and to (m8); otherwise it explains nothing and is a `norm-spec` data finding.
- A colour behind a scoped CSS variable (it resolves to the use's colour lower down, not at `:root`) counts as named and is never merged without an answer (R79); `coverage.json` (`vars`) and the Coverage section give the number of CSS variable uses capture could not attribute. A width or height that stretches with its parent (absolute left + right, top + bottom or scale constraint) is not a size token candidate (R80).
- Typography role tokens in `tokens.json` carry `vars` (every CSS variable of the role) and `aliases`; inventory also records a `color` use for an svg icon whose shapes paint with `currentColor` (Figma reports an svg-icon `color` as unbound, no target, informational).
- **Stable primitive names** (0.11.1, `core/names-ledger.mjs`; spec 2026-12-02 shared DS §13 "Sổ tên màu"). `primitive.color.cNN` and `primitive.shadow.sNN` were numbered by use count on every run, so any change in how uses are counted renumbered them (measured 0.10.2 -> 0.11.0 on a 76-screen project: 21 of 25 colour names moved to another value, 22 role tokens pointed to another primitive), and since Figma variables are found by name and updated when the value differs, a re-run on a built file would recolour its variables. Now a name once issued keeps its number: `<out>/names.json` (corpus: `<out>/<file stem>/names.json`) records `{ v: 1, color: { "<value>": n }, shadow: { "<value>": n }, next, width }` (value key: the colour as `#rrggbb[aa]`, the shadow as its DTCG value, the CSS when it does not parse). A value in it keeps its name, also after it was gone for some runs; a new value gets the next number after the highest ever issued, in the old order (uses descending, then value); numbers are never reused, and the zero padding of a category is fixed at its first issue (a 100th colour after `c99` is `c100`, the others stay `c01` ...). Colour and shadow primitives are listed in number order. A folder with no `names.json` and no `tokens.json` is named exactly as before. A folder with a `tokens.json` but no `names.json` (built by 0.11.0 or earlier) is seeded from that `tokens.json` (renames of `vd-names.json` followed back), so a project built with 0.10.x keeps its names. A project already re-run with 0.11.0 is seeded from the 0.11.0 names: the earlier names cannot be recovered (re-run with the `tokens.json` of the earlier build put back in `<out>`, without `names.json`, to keep those). Deleting `names.json` and `tokens.json` starts the numbering again. A `names.json` that does not read stops ds with exit 2. `names.json` is written with `tokens.json` (only when it changes) and is not an input of any step (`next.mjs`, export and figma read `tokens.json` only).

Outputs in `<out>` (or `<out>/<file stem>/`), in addition to everything `layout.mjs` writes:

| File | Content |
|---|---|
| `tokens.json` | W3C DTCG tokens, three tiers (primitive, role, component: empty until plan 3), values after normalisation; the root `$extensions['vuong-design'].untokenised` = `{ "--var": { value, reason } }` lists every CSS variable seen on a use that got no token (reason `zero`, `zero-width-border`, `space-between`, `noise`, `unparsed`, `mismatch`, `no-use`, `no-token`; value as at `:root`), so export resolves it and vuong-test can compare the app's CSS with it; omitted when empty |
| `token-map.json` | per screen and node, the token path each property uses (`{ screen: { node: { prop: 'role.text-muted' } } }`): the role token when the use has one, else the primitive; uses an unanswered question leaves at the source value are left out; for binding Figma variables |
| `tokens.css` | `:root` custom properties: primitives, then `--role-*` aliases |
| `normalisation.json` | `entries` (node, prop, from, to, reason code, status auto / answered / ask, proposal, question), `counts` of kept decisions per code, `unparsed`, `stale` answers |
| `questions.json` | the normalisation questions (project questions, group questions) and the §8.4 project confirmations, answered or not |
| `vd-rules.draft.json` | a draft rules file with the open questions and their defaults (copy what you accept into `vd-rules.json`) |
| `coverage.json` | checklist items (covered / missing / answered), WCAG contrast failures, touch targets under 44 px |
| `spec-norm-<id>.json` | the target spec of each screen (the modelled spec with the applied entries; equal to `spec-<id>.json` when nothing applies). R93: the HUG sizes of its frames are the norm proxy's at width A, since an applied padding, gap or size changes them and `apply-norm` does not resize HUG parents |
| `names.json` | the primitive name ledger (above): the colour / shadow numbers issued in this folder; keep it with `tokens.json` |
| `design-system.html` | the visual proposal: verdict, How to read, two tabs, "To answer" (questions as a form: an option or a free answer per open question, a Submit bar) and "Reference" (the rest), colours, spacing, radius, type, shadows, changes (source vs norm crops), coverage |

`tokens.json`, `tokens.css`, `token-map.json`, `normalisation.json`, `questions.json`, `vd-rules.draft.json` and `coverage.json` are deterministic (no clock; the order of screens does not matter).

### Answering the questions

R96: values the author wrote as `%` or `calc()` of their box (capture `rel`) are kept (RELATIVE), and the 4 px grid is off by default: an off-grid spacing, size or radius is kept (OFF_GRID) and asked about by no question. `"project.grid4": "ask-each"` in `vd-rules.json` turns on one question per off-grid spacing or size of a frame with children (`grid4|<cat>|<value>`), keeping the value by default; a corner radius or the size of a leaf frame is never asked. `accept-all` for the grid was removed (an error names it).

R97: no size, space or font size changes without an answer, and every question keeps the value by default (the only automatic change left is COLOR_DE1, a colour the eye cannot tell apart).
- **ROLE_MAJORITY** is now the question `major|<cat>|<value>|<majority>`: is the odd value a variant of the component (keep) or a slip (use the majority)?
- **ICON_FRAME** keeps the icon size by default. A larger icon grows the button that hugs it.
- **TYPE_SCALE** is one question per size (`type|<from>|<to>`). It never proposes a size more than 2 px away.
- **`project.iconFrame` and `project.typeScale` are gone.** Their keep answers (`ask-each`, `no`) are still read; `accept-all` / `yes` throw.
- **`project.lineHeightInt` defaults to `no`.**
- **Answers named by failing findings.** After a run, `ds.mjs` lists every applied answer that failing findings name (`normalisation.json` `layoutImpact`, the log, a box at the top of the questions in `design-system.html`), so you change that answer instead of approving the pictures.
- **Line height in the proxy.** The proxy now records each text leaf's computed line height (`dom.lh`). A line height change inside a fixed-height text box moves the glyphs without moving the box, and is no longer taken as "changes nothing".

```
node plugins/vuong-design/core/answer.mjs --out <ds output folder> [--rules <vd-rules.json>] [--port <n>] [--no-open]
```

Serves `design-system.html` of that folder on 127.0.0.1 and opens it. Pick an answer under each question you want to settle (or "Use defaults for the rest"), then Submit: the answers are checked against `questions.json` (an option of the question, or a non-empty free text; one bad answer saves none) and merged into the rules file the run read (or `--rules`). Every other key of the file (`notes`, `states`, earlier answers) is kept, the old file is copied to `<rules>.bak`. Re-run `ds.mjs` to apply them. Opened as a plain file the page is locked and saves nothing. Choices survive a reload until they are saved.

### Approving findings

```
node plugins/vuong-design/core/approve.mjs --out <run output folder> --allowlist <vd-allowlist.json> [--port <n>] [--no-open]
```

Serves `report.html` of a `layout.mjs`, `ds.mjs` or `figma.mjs check` run on 127.0.0.1 and opens it (R109: opened as a file it shows a red bar and its buttons are disabled; R119: Figma is shot at width A only, so an item at width B shows the pictures of the same node at A, said so in the captions, and a large item with no picture says to judge it by its numbers). Every finding the gate can allowlist (needs-approval entries, crop fails, unexplained roots other than norm roots) has an **approve** box and an optional reason; R96: a crop is shown on the proxy it was measured on (the normalised layout proxy when the screen has normalisation records), and a crop whose subtree holds records names them ("Caused by a normalisation answer: node prop from → to (code)"), so a picture the rules spoiled is fixed by changing that answer, not approved; there is no bulk tick for such items. Submit saves each ticked finding's `allowlistDraft` entry from `report.json` with `approved: true` (an empty reason becomes "approved in report.html <date>"), also for its repeats on other screens. An entry with the same file, screen, node, width, kind and stage is replaced (R102: approving on a figma check report keeps the ds entry of the same node); the others are kept; the old file is copied to `<allowlist>.bak`. One finding that is not open in `report.json`, or cannot be allowlisted, saves none. Re-run the check with `--allowlist` to apply them. Until then the page reads the file when it opens and shows the findings already in it as saved; "show only items left to approve" hides everything else (allowlisted, saved, repeats, findings that cannot be approved, and screens with nothing left). Opened as a plain file, the page shows the boxes but cannot save.

**Figma approve page** (`approve.mjs --project … --figma`; the ds page keeps its tick boxes and "Tick at least one item first."). Every finding has three choices: **Keep the Figma version** (saved in the allowlist as above; the reason box is optional), **Rebuild from the HTML** (the whole screen is built again, so every hand edit on it is lost; the page names the screens a repeated finding rebuilds and, from `GET /rebuild-info`, the official IDs of nodes added by hand that the rebuild loses), **I will fix it in Figma** (nothing is saved; take new shots, scan and check again). A Submit with findings that have no choice lists them per screen with "Go to" and sends nothing; when some are answered and no choice conflicts, the box offers "Submit the answered ones anyway": those are saved, the others stay open for the next check. A screen with Rebuild and Keep together is a conflict, also when the Keep was saved on an earlier Submit or the screen is in an unused `rebuild.json`; the page names it, and the server refuses it (400, nothing written). When the only conflict is with Keeps saved earlier, the button "Rebuild anyway: drop the kept entries for <screen>" sends `dropKept`: the server removes the figma-stage entries of that screen from the allowlist (old file `.bak`) and then saves the rebuild. To change one's mind about a Rebuild saved on an earlier Submit (the screen is in the unused `rebuild.json`): Keep on that screen is a conflict whose line has the button "Cancel the rebuild of <screen>", and "I will fix it in Figma" there shows "<screen> is still chosen for a rebuild on <day>: next.mjs will rebuild it" with the same button. It sends `dropRebuild`: the server removes the screen from `rebuild.json` (the file is deleted when nothing is left), then saves the keeps, and the page says "Cancelled the rebuild of <screen>." A Submit with Rebuild writes `<figma out>/figma/rebuild.json` = `{ v: 1, screens, components, at, report }` (`report`: the `generated` time of the report it was chosen on), joined with an unused one; `figma.mjs plan` sets `used` when its `--force` covers the whole file. The reply carries `next` (the next step of the project).

## Shared design system

Plan 14 (0.12.0; spec `docs/superpowers/specs/2026-12-02-vuong-design-shared-ds-design.md`). Several apps (each its own
`vd-project.json`) share one design system kept in a folder, the **hub**. A project opts in with `"shared": "<hub
folder>"` and `"app": "<code>"` (e.g. `A2`); without `shared` nothing changes (golden test `test/no-shared-bytes.test.mjs`:
ds, cmp, ids, export and `figma.mjs plan` outputs are byte-identical to 0.11.1). Figma for the hub (one file or a library)
comes with phase 14b; this release covers the files, the steps and the review page.

**Hub files** (`core/hub.mjs`; written only by the review page, never by hand):

| file | content |
|---|---|
| `vd-shared.json` | `{ "version": 1, "about"?, "figma"?: { "mode": "file" \| "library", ... } }`; the Figma set-up is chosen on the review page |
| `tokens.json`, `tokens.css` | the shared tokens (DTCG, `src: "shared"`); a shared role keeps only its CSS variable `var` (aliases stay in each app) and its theme values in `$extensions['vuong-design'].themes`. `tokens.css` is the input of `spec-to-html` for the next app, so its variables have the hub's names |
| `names.json` | the 0.11.1 name ledger (`core/names-ledger.mjs`) plus `meta` (which app added a colour / shadow name and when); a number is never issued again |
| `components/<name>.json` | `{ v, name, id: "C-<name>", decl, sig, spec, by, states }` |
| `apps.json` | `{ v: 1, apps: [{ app, project, uses: { tokens, components } }] }`, `project` relative to the hub |
| `hub.lock` | `{ v, sig, by, at }`: the signature of every other hub file and the app that wrote it last |

**Steps** (`next.mjs` adds `shared` after `approve`, only with `shared`):

1. ds of the app reads the hub: `tokens.json` is merged (shared tokens with `src: "shared"`, the app's own with `src:
   "<app>"`; a private primitive is `primitive.<app>.color.cNN`, a private component `<app>-<name>`, ID `C-<app>-<name>`).
   A component that had an ID before the hub was turned on gets the new ID too; the old one is retired (kept as
   `formerId` in `ids/_components.json`), and the ids page lists every pair under "IDs renamed by the shared design
   system" (`C-Card → C-A2-Card`). Design data carries no mapping; screen node IDs do not change.
   A value of a shared item the app chose to share wins over the HTML (the hub wins, shown in `design-system.html`
   "changes" with source shared design system); a value near a hub colour is asked with the hub value first.
2. `shared.mjs --project <p>` compares the app with the hub and writes `<out>/shared.json` (items Same / New /
   Different: primitives by value, roles by CSS variable, components by structure signature and states) with two
   numbers, `<d> to decide` (Different items with no answer) and `<c> to confirm` (items with a default never saved).
   Nothing is written to the hub. A missing hub is empty: every item New (the first app); its review page then offers
   "Create the shared design system from this one" (every New item set to "Add it to the shared design system", each one
   can still be changed).
3. `answer.mjs --project <p> --shared` serves the review page (square corners, radios, "Not answered"; Submit lists
   what is not answered). Same: "Use the shared one" (default) or "Keep it private to this app"; New: "Keep it private to
   this app" (default) or "Add it to the shared design system"; Different: no default, "Keep it private to this app (name
   with the app prefix)" or "Change the shared one" (every app that uses it changes too); a component that differs only by
   states: no default, add this app's states to the shared one, keep it private, or do not use the extra states. Before Submit the page lists, for every shared change,
   the screens of every app it touches (`core/hub-impact.mjs`). A component going to the hub takes the New tokens it
   binds with it. Submit writes the hub and `vd-shared-choices.json` next to the project file (the choices are kept per
   item and value: a later run asks only for new or changed items).
4. next.mjs then asks for ds again when the choices change what ds merged, and for `shared.mjs` again (the page does
   not rewrite `shared.json`). The step is done when `shared.json` is newer than `report.json` and the choices, the page
   was submitted once (`vd-shared-choices.json` exists: Submit registers the app in `apps.json`) and nothing is left to
   decide; items to confirm keep their defaults and do not hold the step.

**Rules.** A hub change under an open page is detected through `hub.lock`, not prevented: the Submit of a page opened
before another app's Submit (or before ds of this app ran again) is refused (409) with "the shared design system changed
(last change by A2): run ds of this app again, then node core/next.mjs"; a page opened or reloaded then shows the same
line and no Submit (§8). The hub never overwrites a token of another app: a promoted role whose path is taken gets the
next free name (`-2`, `-3` ...). After a shared change, another app's ds is out
of date only when an item it uses changed (`next.mjs` `sharedChanges`: a used token whose hub value or hub theme values
differ from those recorded at its last compare in `shared.json`, a used component whose hub signature or states
changed): next.mjs prints "the shared design system changed (by A2)"; an app none of whose items changed stays up to
date. A theme value the hub changed in a role the app shares replaces the app's own and is listed in
`design-system.html` (HUB-THEME), but only while the app's own values of the hub's theme modes are those saved with
its choice: an app that edits one of them (its theme page) is asked again and keeps its value meanwhile; with `shared`,
a theme page newer than the last ds run makes next.mjs run ds again. A choice saved before 0.12.0 has no theme values:
the hub keeps winning until the app submits the review page once more. Decision C: a shared name may not
start with `<code>-` or `<code>/` of an app of the hub (refused by the compare). Decision H: `apps.json` refuses an app
code that is a contract ID prefix (`REQ`, `AC`, `NFR`, `ADR`, `SCR`, `API`, `TBL`, `RULE`, `MSG`, `TC`, `Q`, any case) or
that another project already uses. Decision I: colour and shadow names come from ledgers (the hub's for shared
primitives, the app's `<out>/names.json` for its own); a promoted value takes the hub's next number, the app's other
names stay.

**Not done** (spec §2, §13): versions of the hub (an app cannot stay on an older hub; use Figma's library updates for
that); deleting a shared item or making it private again (an item no app uses any more is only reported on the page).

**Measured** (2026-12-03, Intel Core i5-10400, 12 threads, 15 GB, Linux, Node 22.23.1; `test/hub-scenarios.test.mjs`
"cases b and e on the HTML fixtures", three runs; fixtures `test/fixtures/hub/`: A1 `app1.html` 3 screens, A3 `app3.html`
2 screens, A4 `app2-b.html` 2 screens, A2 `app2.html` 2 screens; 21-24 items per app):

| what | measured |
|---|---|
| `shared.mjs` per app (its `main()` in the test process, Node start not included; reads the ds output and the hub, compares, writes `shared.json`) | 3.1-5.6 ms per call, 21 calls (7 per run) |
| `affectedScreens` for one shared colour (`role:role.color-primary`), 4 apps in `apps.json` | 2.6-3.6 ms |
| apps to run ds again after A2 changed the shared primary colour (ds re-runs the whole app) | A1 (the colour is on 3 of its screens: A1-01, A1-02, A1-03, `affectedScreens`); A3 (does not use it) and A4 (kept its own primary colour) not, next.mjs says they are up to date |
| the same on a real project with many screens, and `shared.mjs` as a CLI (with Node start) | Chưa có thông tin |

## Acceptance

```
VD_PLAYWRIGHT_FROM=... VD_CORPUS_DIR=... node --test plugins/vuong-design/test/acceptance.test.mjs
```

Runs the 25 screens of `test/corpus.json` (skipped without `VD_CORPUS_DIR`). It requires full coverage, no unexplained root, no needs-approval entry and no crop fail outside the approved allowlist, no data finding, and (with `VD_ACCEPT_MUTATE=1`) every mutation caught or skipped.

Current numbers (2026-11-22, after round 10, R60 and R72 (s11 crops): R56-R60 and the rr9 minors, empty allowlist; not passing yet: what is left needs the user's approval, see below). CLI on the whole corpus: about 137-215 s. Table and totals from that run.

| File | Screen | Checked | Unexplained roots | Explained roots | Needs approval (max px) | Crop fails A/B (+ linked) | Data | specBytes | Pass |
|---|---|---|---|---|---|---|---|---|---|
| sample-a-ui-screens.html | s0 | 81/81 | 0 | 0 | 0 | 0/0 | 0 | 20618 | pass |
| sample-a-ui-screens.html | s1 | 59/59 | 0 | 0 | 0 | 0/0 | 0 | 14450 | pass |
| sample-a-ui-screens.html | s2 | 64/64 | 0 | 0 | 0 | 0/0 | 0 | 13071 | pass |
| sample-a-ui-screens.html | s3 | 56/56 | 1 | 5 | 0 | 1/0 (+1) | 0 | 13384 | fail |
| sample-a-ui-screens.html | s4 | 62/62 | 0 | 6 | 1 (2.28) | 1/1 | 0 | 15623 | fail |
| sample-a-ui-screens.html | s5 | 56/56 | 0 | 0 | 0 | 0/0 | 0 | 12790 | pass |
| sample-a-ui-screens.html | s6 | 22/22 | 0 | 0 | 0 | 0/0 | 0 | 5540 | pass |
| sample-a-ui-screens.html | s7 | 111/111 | 0 | 1 | 0 | 0/0 | 0 | 29972 | pass |
| sample-a-ui-screens.html | s8 | 91/91 | 0 | 0 | 0 | 0/0 | 0 | 21134 | pass |
| sample-a-ui-screens.html | s9 | 45/45 | 0 | 4 | 0 | 0/0 | 0 | 13048 | pass |
| sample-a-ui-screens.html | s10 | 40/40 | 0 | 0 | 0 | 0/0 | 0 | 11718 | pass |
| sample-a-ui-screens.html | s11 | 73/73 | 0 | 15 | 0 | 0/0 | 0 | 16507 | pass |
| sample-a-ui-screens.html | s12 | 51/51 | 0 | 0 | 0 | 0/0 | 0 | 11708 | pass |
| sample-a-ui-screens.html | s13 | 22/22 | 0 | 0 | 0 | 0/0 | 0 | 4707 | pass |
| sample-a-ui-screens.html | s14 | 27/27 | 0 | 0 | 0 | 0/0 | 0 | 6585 | pass |
| sample-a-ui-screens.html | s15 | 32/32 | 0 | 0 | 0 | 0/0 | 0 | 8619 | pass |
| sample-a-ui-screens.html | s16 | 36/36 | 0 | 0 | 0 | 0/0 | 0 | 8989 | pass |
| sample-a-ui-screens.html | s17 | 49/49 | 0 | 1 | 0 | 0/0 | 0 | 12875 | pass |
| 2026-11-05-ui-redesign-entry-mockup.html | s0 | 75/75 | 0 | 0 | 3 (3.25) | 0/0 | 0 | 22100 | fail |
| 2026-11-05-ui-redesign-entry-mockup.html | s1 | 78/78 | 0 | 0 | 3 (4.25) | 0/0 | 0 | 20084 | fail |
| calendar-layout.html | s0 | 9/9 | 0 | 0 | 0 | 0/0 | 0 | 2551 | pass |
| calendar-layout.html | s1 | 7/7 | 0 | 0 | 0 | 0/0 | 0 | 2010 | pass |
| calendar-layout-v2.html | s0 | 112/112 | 0 | 4 | 0 | 0/0 | 0 | 25375 | pass |
| calendar-layout-v2.html | s1 | 112/112 | 0 | 4 | 1 (2.19) | 0/0 | 0 | 26072 | fail |
| calendar-layout-v3.html | s0 | 165/165 | 0 | 4 | 0 | 0/0 | 0 | 36024 | pass |
| **Total** | 25 | | **1** | 44 | **8** (max 4.25) | **3** (+1 linked) | 0 | max 36024 | **20/25** |

"Crop fails" are standalone crop fails; "+ linked" are crop fails on an unexplained size root (R44), which pass only together with that root's allowlist entry. "Needs approval" lists model roots above tolModel plus at most one cumulative model-drift entry per screen (R43), with the largest accumulated model delta as its magnitude. R85: an approval of at most `--tol-text-round` (default 2.5 px) whose scope (the node's parent and its subtree; the whole screen for the drift entry) holds a text and no other model flag (font substitution, line height, mixed run height, stroke overlay) is Figma rounding text widths: it is listed in `modelAccepted` and does not fail the screen. Set `--tol-text-round 0` to approve each one by hand.

Plan-1 list (layout.mjs, still the state of run (a) below): 1 root, 8 approvals, 3 crops + 1 linked (sample-a s3 `.say` avatar at B; avatar crops of s3 and s4 under R61; text round-up drift on entry s0, s1 and calendar-v2 s1; sample-a s4 chip row width round-up).

Design system run (`ds.mjs`, 2026-11-23, after R73-R80, m5, m6, m8, empty allowlist):

| Run | Pass | Unexplained roots | Needs approval | Crop fails (+ linked) | Data | Norm: unexplained roots / norm-spec findings | Time |
|---|---|---|---|---|---|---|---|
| (a) no rules file | 20/25 | 1 | 8 (max 4.25 px) | 3 (+1) | 0 | 0 / 0 | 165 s |
| (b) `test/fixtures/rules-accept.json` (`project.lineHeightInt: yes`, `project.srcSquash: accept-all`) | 23/25 | 1 | 1 (2.28 px) | 0 (+0) | 0 | 0 / 0 | 207 s |
| (a) after plan 3 Task 2 (2026-11-23, measured Figma facts) | 20/25 | 0 | 8 (max 4.25 px) | 2 (+0) | 0 | 0 / 0 | 172 s |
| (b) after plan 3 Task 2 (2026-11-23, measured Figma facts) | 24/25 | 0 | 1 (2.28 px) | 0 (+0) | 0 | 0 / 0 | 242 s |

After plan 3 Task 2 (2026-11-23): the facts in `core/figma-facts.json` match what the model already assumed for every field except shrinkFill (`maxWidth: ok, growText: ok`), so the only behaviour change is in infer.

How shrinkFill is modelled: in a container without space-between, the most squeezed FILL item flagged `shrink` becomes FILL + maxWidth = its unshrunk size `flex.n` and carries the info flag `shrinkModelled` (verify lets it explain nothing). Its other squeezed siblings become FIXED at their width-A size. Width A is the design width: with one FILL item left, Figma gives it exactly the rest of the row there, whereas several FILL items would share equally where CSS shrinks in proportion. Space-between containers are left as they were. `applyFigmaModel` then raises every `max` to the node's natural width in Figma terms (T8 items C / D: Figma's text box is `figmaTextBox` = ceil(Chrome width − trailing letter-spacing), so a max equal to a text's Chrome width wrapped its last word in Figma): a text at `figmaTextBox(max).w`, an H frame at paddings + gaps + its other children's modelled widths + its one FILL child at the rest rounded the same way, a V frame at paddings + its widest child; never lowered. Sample A: s3 bubble 302.5 -> 303, s6 286.47 -> 287, s7 196.14 -> 197, s8 266.91 -> 267, s11 267.75 -> 268 and 363.63 -> 364, s17 231.97 -> 232. Acceptance (b) after it (2026-11-24): unchanged, 24/25, 0 roots, 1 approval (2.28 px), 0 crops, 0 data, 186 s. Every `shrink` flag stays, and explains the FIXED siblings' size at B. Eight items are modelled: s3 1, s4 1, s6 2, s7 1, s8 1, s11 2. A re-run of the earlier code reproduced the rows above; against it:
- **Unexplained roots 1 -> 0.** The sample-a s3 `n.0.13.0` root at B is gone because of `shrinkModelled` on the `.say` bubble (FILL, max 302.5 px). The avatar stays at 26 px, so width A is exact. At B the row centres a 26 px avatar and the 302.5 px bubble; `shrink` explains the avatar being 8 px narrower than the source's 34 px.
- **Crops (a) 3 (+1) -> 2 (+0).** The s3 and s4 avatar crops at A are gone: the avatars are exact at A now. Their crops at B remain under R61 (26 px vs 34 px, 34.5 px vs 40 px): s3 goes 1/0 (+1) -> 0/1 and s4 goes 1/1 -> 0/1. The linked crop of the removed s3 root is gone with it.
- **Crops (b) stay at 0.** Each avatar's own SRC_SQUASH record (26 -> 34, 34.5 -> 40) still explains its crop. **s3 passes in (b)**, so pass goes 23 -> 24; only s4 is left (the chip row approval). Pass in (a) stays at 20: s3 still fails there, on its avatar crop at B.
- **Explained roots drop** because the width-A shrink roots of s3 and s4 are gone: (a) s3 5 -> 1, s4 8 -> 3; (b) s3 17 -> 11, s4 16 -> 8. s17 is unchanged: its shrink item sits in a space-between row.
- **Unchanged:** approvals (8 in (a), 1 in (b), the s4 chip row at 2.28 px) and data. s6, s7 and s11 change only in specBytes. The lineHeightFrac, scaleBasis, zeroWidthAnchor, scaleInHug and strokeOverlay branches are inert with these facts.
- **Mutations on (b)** (`--mutate --mutate-sample 2`) were run after the first version of this change, which added `shrinkModelled` to verify's non-explaining flags: 100 caught, 0 missed, 53 skipped. The four norm mutations are each caught on 7 screens and skipped on 2, as before (1005 s). verify has not changed since.

(a) equals the plan-1 numbers above: without answers only the 13 `auto` entries of Sample A apply (ROLE_MAJORITY: 9 gaps and paddings, 4 radius corners), all verified on the norm proxy. Entries without a rules file, per file (auto / ask): sample-a 13 / 445 (GRID4 386, LINE_HEIGHT_INT 20, COLOR_NEAR 17, ICON_FRAME 10, TYPE_SCALE 10, SRC_SQUASH 2), entry mockup 0 / 86 (GRID4 64, LINE_HEIGHT_INT 9, ICON_FRAME 6, COLOR_NEAR 4, TYPE_SCALE 3), calendar 0 / 3, calendar-v2 0 / 111, calendar-v3 0 / 89. Open questions: 168 in all (R80 removed 3 Sample A GRID4 questions on stretching widths).
Mutations on (b) (`--mutate --mutate-sample 2`: sample-a s0 and s9, every screen of the other files; the full corpus takes about 40 min with the norm renders): 100 caught, 0 missed, 53 skipped (no candidate); normSilent, normWrongValue (categories rotated by screen index, m6), normCropHide and normLayoutDrift each caught on all 7 screens with applied records (2 screens have none: skipped). 848 s.
(b): the 7 text round-up approvals (entry s0, s1, calendar-v2 s1) are resolved by LINE_HEIGHT_INT (R75); the s3 and s4 avatar crops are explained by their own SRC_SQUASH record (R74), now under R77: the norm layout proxy draws each avatar at the record's 34 px. Open questions: 161.

What is left after (b) (1 root, 1 approval):
- sample-a s3 `n.0.13.0` at B: the `.say` row centres its content at B (`justify-content: center`, both items at their natural width), but the spec keeps the bubble FILL, so in Figma the bubble fills the row and the avatar starts at the left edge, 23.25 px left of the source. Restoring the avatar's 34 px (SRC_SQUASH) fixes its size and its crop, not the centring: that needs the bubble to hug its text at B and shrink at A, which one Figma sizing mode cannot do (no flex-shrink; the nearest is HUG with a max width). Pending the user's approval, or a plan-3 decision.
- sample-a s4 chip row width round-up (2.28 px at B): Figma rounds text box widths; not a line-height case, so LINE_HEIGHT_INT does not touch it (accepted as text rounding since R85).
- Without answers (a), the plan-1 list stands: the s3 root above with its linked crop, the avatar crops of s3 (A) and s4 (A, B) under R61, the 7 text round-up approvals and the s4 chip row.
- To check in real Figma (plan 3): R47 SCALE is relative to the parent frame, CSS % to the containing block's padding box (equal here: no border, parent = containing block; otherwise the fit fails and fixed constraints stand in, visibly); the `left: 52%` badge and `left: 58%` / `55%` markers hang from zero-width SCALE anchor frames (Figma's minimum size is 0.01).

Mutations (`--mutate`, full corpus, after round 10, about 21 min): 221 caught, 0 missed, 104 skipped (no candidate; the corpus has no inline svg or image of any size, so svgLarge and imageLarge skip even with the M-f fallback to the largest one; they are covered by tests).

## Figma facts

`core/figma-probe.mjs` builds a probe (`probePayload()`, plain JS for the Figma MCP `use_figma` tool, 6.7 KB, one call) that runs on the page `_vd-probe`. `readFacts` turns the measured numbers into `core/figma-facts.json`, which `loadFacts()` reads (missing file: the defaults of `figma-model.mjs`). Measured 2026-11-23 on a Figma Pro file, no errors.

They are used (plan 3 Task 2) by `inferScreen(screen, { facts })`, which handles the layout facts shrinkFill, scaleBasis, zeroWidthAnchor and scaleInHug so both proxies render them, and by `applyFigmaModel(spec, fontMap, { facts })`, which handles lineHeightFrac and strokeOverlay. Both default to `loadFacts()`. Each branch flags the nodes it touches (`shrinkModelled` is info only).

| Case | Measured (px unless noted) | Fact |
|---|---|---|
| `lh` (15 px text) | stored line height 17.4 px and 21.75 px (kept, not rounded); box height 18 px (1 line), 66 px (3 lines) = ceil of 17.4 px and of 3 x 21.75 = 65.25 px | `lineHeightFrac: keep` |
| `tb` (13 chars, letter-spacing 0.5 px) | width 96 px at 0 px, 102 px at 0.5 px; figmaTextBox gives ceil(96 + 6.5 - 0.5) = 102 px | `textBox: ceil` |
| `scale` (200 to 320 px, padding 10 px, stroke 2 px) | child x 16 px, width 144 px (frame basis would give 144 px, padded area 150 px) | `scaleBasis: frame` |
| `zero` (0.01 px anchor, 200 to 320 px) | anchor x 160 px; left child x 160 px; right child right edge 160.01 px vs anchor right edge 160.016 px | `zeroWidthAnchor: ok` |
| `hug` (content 100 to 200 px) | parent width 100 px to 200 px; SCALE child x 50 px, width 100 px | `scaleInHug: ok` |
| `overlay` (stroke 1 to 4 px) | cell 300 x 30 px before and after; overlay 300 x 30 px | `strokeOverlay: ok` |
| `shrink` (row 240 to 360 px, avatar 32 px) | FILL block with maxWidth 180 px: 180 px and 180 px; grow block: 208 px and 328 px, its text 208 px and 328 px | `shrinkFill: { maxWidth: ok, growText: ok }` |
| `base` (22 px and 12.5 px text) | derived baselines 1001.62 px and 1002.01 px, offset 0.39 px (<= 0.5 px) | `baseline: ok` |

Every fact matches the current assumptions, so nothing in the model changes; the numbers are recorded so a later Figma change shows up by re-running the probe.

### Component facts (plan 3b)

`cmpProbePayload()` (9.5 KB, one bridge job) probes the component API on `_vd-probe`. Everything it makes is named `cmp-*` and placed at y 3000 px or below, and its temporary variable collection is `vd-probe-tmp`. A `finally` block removes all of it; the result reports `cleaned`. `readCmpFacts` turns the result into the `cmp` key of `core/figma-facts.json`; each case falls back to the safe side (`no` / `false`) when a value is missing. Measured 2026-11-24 through the bridge: 3.4 s, no errors, `cleaned: true`. Measured again 2026-11-25 with the case `ov` added (16.3 KB): 8.5 s from the plugin's connection, no errors, `cleaned: true`, and the other cases unchanged.

| Case | Measured | Fact |
|---|---|---|
| `data` (shared plugin data on an instance's child) | read through the instance before any set: `main.t` (inherited); set on the instance child: `inst.t`, while the main and another instance still read `main.t`; the child id has the form `I<instance id>;<child id>` | `data: own`, `idPattern: true` |
| `props` (component set `state=default` / `state=selected`) | TEXT, BOOLEAN and INSTANCE_SWAP properties set and read back; variant switched; a direct fill override on the instance kept after `setProperties` | all `true` |
| `layout` (row and chip components, 8 nodes, columns 300 px and 360 px) | largest box difference instance vs plain frames: 0 px at 300 px, 0 px at 360 px (row height 32 px) | `layout: ok`, `layoutMax: 0` |
| `bind` (fill and paddingLeft bound to variables on the main) | both bindings inherited (paddingLeft 12 px); fill rebound on the instance | `bind: ok` |
| `time` (20 rows) | instances 412 ms, plain frame trees 815 ms (2026-11-25: 299 ms, 343 ms) | `timeMs` |
| `ov` (2026-11-25, 30 properties on an instance's child) | see "Instances must rebuild their target" | `ov` |

Every case is favourable, so plan 3b keeps its design: ids on instance children through plugin data, component properties for text, booleans and icons, and instances in screens.

## Components

`core/components.mjs` (plan 3b Task 2) decides which subtrees of the target specs (`spec-norm-<s>.json` with the capture IR) become Figma components, with their variants and properties. It is pure: no browser, no model, and the result does not depend on the order of screens. The full rules are in the file's header comment and in spec §10.

- **No fixed count.** A control (tag `button` / `input` / `select` / `textarea`, or a kind declared for its class), a block with a state class, or a block with a class of its own, its own paint (fill, border, shadow or background image) and at least 2 nodes becomes a component, even if it is used once on one screen. A bare block (no class) repeated with the same structure under the same parent class is only a proposal until the user keeps it.
- **Declarations, not guesses.** The corpus and the vd-html profile have no `role`, `aria-*`, `data-state`, `<button>` or `<input>`; Sample A marks controls with short classes (`btn`, `ck`, `tog`, `chip`) and states with `on`, `off`, `done`. So kinds, extra state classes, modifier classes (variant axes) and the choice for classes with several structures come from `vd-components.json`, which the user chooses on the page `answer.mjs --components` (R108). `componentsDraft()` writes `vd-components.draft.json` with suggestions, notes (counts, screens, shapes) and `advice` (keep or not, and why), which the page ticks; agents never copy it into `vd-components.json`. Until the user answers, undeclared classes keep their old behaviour: a modifier class makes a separate component, and a class with several structures is built as layers.
- **Kept bare blocks.** A bare block has no class to declare, so its `keep` entry carries the declaration: `"b:<hex>": "<name>"`, or `{ "name": "<name>", "kind": "tab", "stateMap": { "<class>": "<state id>" } }`. A kind other than `other` makes it a control with that kind's state table (a tab: `on` is `selected`); without one it stays `other` and keeps its HTML states as they are.
- **Shapes.** Inside each variant the occurrences are clustered by structure. One structure per variant: a component. More than one: `shapes` in the declaration picks `variants` (one component set with a `shape` axis), `split` (one component per shape) or `container` (layers, the default, as plan 3 builds them).

Sample A (18 screens, 1155 spec nodes, ds run of 2026-11-24 with `vd-rules.json`; 11-18 ms per run):

| Declaration | Components (by reason) | Variants | Properties | Occurrences | Nodes inside instances | Skipped |
|---|---|---|---|---|---|---|
| none | 20 (class 15, state 5) | 25 | 11 | 125 | 332 / 1155 (28.7 %) | shapes 88 (`card` 32, `li` 32, `set` 15, `nav` 6, `li done` 3), nested 6 |
| the draft as written (a test, not an answer) | 14 (control 5, class 6, state 3) | 28 | 9 | 131 | 339 / 1155 (29.4 %) | shapes 88, nested 6 |
| the draft with `shapes: variants` for `li`, `set`, `nav`, `card` (a test) | 18 (control 5, class 9, state 4) | 64 | 36 | 219 | 800 / 1155 (69.3 %) | nested 6 |

With the draft, `btn` is one button with 4 variants (33 uses on 12 screens), `ck` one checkbox with 6 variants (state x size / form, 18 uses), `chip` one chip with 4 variants (15 uses), `tog` a switch (3 uses), `fab` a button (6 uses). Structures per class: `card` 32 uses in 19 shapes (a generic container: different content each time), `li` 35 in 16, `set` 15 in 2 (13 text rows, 2 switch rows), `nav` 6 in 2. Part of `li`'s count comes from infer wrapping the checkbox in a synthetic frame on some rows and not on others; whether matching may look through synthetic frames is decided in Task 5, where `expandInstance` checks each rebuilt instance. Three bare state groups are components named `cmp-1` to `cmp-3`: two kinds of bottom-nav item (`a` under `.nav`, two structures, so two bare keys) and the segment item (`div` under `.seg`), each with `default` / `on`: a name comes with `keep` in the declaration. The draft also warns that `bottom btn p` carries two declared base classes (`bottom` is used).

### States

`core/states.mjs` (plan 3b Task 3) gives each component the states of its kind and says where each one comes from. Kinds and their states (mobile, so no hover): button: default, pressed, disabled, loading, focus. Input: empty, focus, filled, error, disabled. Checkbox: unchecked, checked, disabled. Radio, chip: unselected, selected, disabled. Switch: off, on, disabled. Tab: unselected, selected. `other` has no table, and its HTML state classes are kept as they are.

- **html:** a variant from the HTML is in that state. The base state is a variant with no state class. State classes map by name: `on`, `checked`, `selected`, `active` and `current` map to the kind's "on" state, `is-disabled` to disabled, and so on. `stateMap` in `vd-components.json` maps a class the names do not cover, for example `done` to `checked`. An unmapped class is kept as an `extra` state, with a warning.
- **proposed:** a rule draws the state on each variant that is in the base state. The rules, with the spec §10 defaults:

  | State | Rule (default) |
  |---|---|
  | pressed | overlay in the content colour at 10 % |
  | disabled | content at 38 % opacity; root fill and stroke at 12 % |
  | focus | 2 px ring in the focus token |
  | error | root stroke in the error token |
  | loading | labels replaced by a spinner of the label's size and colour |

  The values sit in `vd-rules.json` under `states`. `statesDraft()` writes them with `approved` empty. Proposed states go to Figma (`forFigma()`) only after the user sets `"approved": true`. Agents never write that.
- **missing:** no rule exists for the state (checked, selected, on, filled, empty: draw them in the HTML), or the rule needs something the design system lacks: a focus or error token, a label, a content colour. Each entry has its reason and is listed for coverage.

Sample A (the same draft declaration, `vd-rules.json` without `states`; 5 ms):

| Component | Kind | States |
|---|---|---|
| `btn` | button | default from HTML; pressed, disabled, loading proposed (12 proposed variants over 4 variants); focus missing (no focus token) |
| `ck` | checkbox | unchecked and checked from HTML (`on`); disabled proposed |
| `chip` | chip | unselected from HTML; disabled proposed; selected missing (no state class on any chip) |
| `tog` | switch | off from HTML; disabled proposed; on missing |
| `fab` | button | default from HTML; pressed, disabled proposed; loading missing (icon only, no label); focus missing |

`cmp-1` to `cmp-3` have kind `other`, so `on` stays an extra state. Sample A has no focus or error token, so focus is missing on both buttons.

### Instances must rebuild their target

Plan 3b Task 5 (`components.mjs`, `states.mjs`). Each use of a component must rebuild its own target spec from three things: the variant's template, its property values, and its overrides. `expandInstance()` does what the Figma runtime will do. `instanceDiff()` compares the result with the target, as plan 1 compares:

- frames within 0.5 px, texts within 1 px;
- paint, type and icons equal;
- `w` and `h` only on axes that are FIXED, since HUG and FILL sizes are Figma's result and `check` reads them back.

**Overrides.** A difference without a class becomes an override on that use: `ov: { '<path>': { '<key>': value } }`, where `''` is the root.

- The root's size and sizing belong to the instance.
- Below the root, the probe's case `ov` decides what can be overridden (`cmp.ov` in `core/figma-facts.json`, read by `cmp.mjs` through `overridableFrom`). Without that measurement a safe default applies: structure, layout direction and wrap, absolute placement, clip, transforms, image fills and icon refs are not overridable.
- Icon refs always go through INSTANCE_SWAP.

Measured 2026-11-25 (Figma file "weather"):

| | Properties on an instance's child |
|---|---|
| Overridable | fills, image fills, borders, radius, shadow, opacity, clip; padding, gap, wrap, wrap gap, alignment, sizing mode; every font property; text; icon colours |
| Not overridable | layout direction; position (`x`, `y`) and rotation, both refused by Figma ("cannot be overridden in an instance: relative-transform"); width and height through `resize`; min / max width; adding a child |

`resize` and min / max width read back unchanged without an error, so they count as not overridable. Sample A does not need them: no use differs from its template in a FIXED child size.

A use with such a difference is `detached`: it is listed with the reason and built as layers, as plan 3 builds it. Nested uses follow two more rules:

- A use that holds a detached use is detached too, because Figma cannot detach a nested instance alone. A template that holds one takes its whole variant with it.
- A component left with no use is skipped as `detached`.

**Contrast.** Each proposed state gets a WCAG contrast: `contrast` on the proposed entry, and a warning when it is below.

| State | What is measured | Required |
|---|---|---|
| pressed | texts and icons under the overlay | 4.5:1 (large text 3:1), icons 3:1 |
| focus ring, error stroke | against what is behind the component | 3:1 |
| loading spinner | against the root | 3:1 |
| disabled | exempt: WCAG does not apply to inactive controls | none |

Pressed also gives the ratio without the overlay. The preview shows the contrast and the uses built as layers, and `cmp.mjs` prints the counts.

Sample A (the user's `vd-components.json` with the three tabs, approved `vd-rules.json`, 2026-11-25):

- 127 instances, 38 of them with overrides. The most common is a root fill, on 17 uses.
- 4 uses are built as layers, all of them `bar`: its absolutely placed marker sits at a different x on each screen.
- 3 pressed states are below WCAG: `btn` at 3.64:1 and 2.83:1, and the `fab` icon at 2.31:1. Their base states are already low: 4.08, 3.13 and 2.53:1.

### Component CLI and preview

```
node core/cmp.mjs --ds <ds output dir> [--components <vd-components.json>] [--rules <vd-rules.json>]
```

This step runs after `ds.mjs`. It uses no browser, no Figma and no model. Defaults: `vd-components.json` and `vd-rules.json` in the current folder, when they exist. Both files are only read.

It writes these files into the ds folder:

- `components.json`, `states.json`, `vd-components.draft.json`.
- A `states` section added to `vd-rules.draft.json`. The section is removed once the rules file has `"approved": true`.
- `components` in `coverage.json`: the missing states with their reasons, and counts.
- `components.html`: the preview.
- A short "Components" section with a link, added to `design-system.html` between `<!--vd:components-->` markers. A rerun replaces it.

The preview has one section per component:

- one cell per HTML variant;
- the proposed states, each with its rule in words;
- the missing states, each with its reason;
- the bare proposals, each with the `keep` line to copy;
- the groups that are not components, with the reason;
- the two drafts.

Each cell is an `<iframe srcdoc>` that holds the proxy page (`proxy.mjs`) of one subtree. It is drawn on the fill behind the component in its screen. `stateSpec()` draws a proposed state's patch on a copy of the template. Sample A run: 0.26 s, `components.html` 142 KB.

### Figma components

`figma.mjs plan` reads `components.json` from the ds folder when it exists (`--no-components` turns this off; `--cmp-page`, default `Components`). Without it every batch is the plan 3 batch, byte for byte.

**Batches, in send order:** vars, `runtime`, `runtime-cmp`, `cmp-NN`, then the screen batches.

- `runtime-cmp` installs `core/figma-runtime-cmp.js` once, like the runtime (≤ 16 384 B as installed; 8.5 KB now).
- A batch that uses components gets a loader that inserts it into the screen runtime and patches a few calls there (`CMP_PATCHES`; `isAL` also counts a component root as auto layout, so its state overlays and badges go absolute). The screen runtime itself is unchanged.
- `cmp-NN` batches build, in this order: the icon components (`icon/<ref>`, one per value an INSTANCE_SWAP property can take), then the components, each after the components its templates hold. A component's variants stay in one batch while they fit one call (50 000 B). When they do not, they go in parts, in consecutive batches (`D.cs`): the first part forms the set and marks it as this build's, and each later part adds its variants to that set with the same properties. Send the parts in order. A later part sent without its first reports an error, and its variants stay single components until the next build. A single variant over the limit still stops the plan (`OversizeError`).

**A component** is its template built as a screen frame, then turned into a component.

- Its readback goes into `state.json` under `components` (one entry per variant).
- Variants become a component set named after the component. Each variant is named `axis=value, ...`. The set forms once its last variant is built and placed: a variant named anything else breaks the set, and real Figma then refuses `setProperties` on every instance of it.
- Layout of the components page: one row per component (the icon components share one), 64 px apart, below what is already on the page; a set holds its variants in one row, 24 px apart and 24 px in.
- The set (or the single component) gets the properties. TEXT binds `characters`, BOOLEAN binds `visible`, INSTANCE_SWAP binds the main of an icon instance.
- Plugin data `vuongdesign/cmp` holds the name the runtime finds it by: `<name>` or `<name>/<axis=value, ...>`.

**An instance** (an occurrence that Task 5 did not detach) keeps its full plan 3 encoding, plus a few marks (`core/figma-cmp.mjs` header):

- `i`: the component. `p`: the property values. `j`: the layer index when a hidden BOOLEAN layer comes before it. `rc`: an icon whose colours are compared.
- The runtime creates the instance (or swaps a nested one to its variant) and sets the properties. On each layer it then sets only what differs from the encoding. Every such set is an override.
- It never sets layout direction, position or child size on a layer: Figma refuses those (probe case `ov`), and Task 5 detaches any use that would need them.
- A nested main binds its own variables: where the readback shows other variables than the encoding's, each field is bound again to the encoded one.
- The readback is the plan 3 one: every spec node has an entry, by the same id. So `check` reads instances as it reads layers.

**A second build** (the data changed, or `--redo`) builds new components. The instances of each old one move to the new one of the same name (`swapComponent`), and the old one is removed: no duplicates. An unchanged `cmp-NN` is kept, as a vars batch is. A screen's hash covers the component items it uses. A `cmp-NN` batch only replaces the components it builds itself; those of other batches stay. An old component that the batch failed to rebuild also stays. The swap is the build's own change, not a hand edit (R92): a screen or a variant of another batch that holds a swapped instance and was unedited before the swap gets its signature again after it. The instances of each old component are asked for again right before its swaps (R98): a swap inside a main component makes the sublayers of its instances again, so a nested instance found earlier is gone, and a removed one is skipped. A Figma error in a bridge job carries its message as well as the stack. A variable or text style value change is not a hand edit either (R99): it reflows the hug frames and texts that use it, so before its first value change a vars batch checks every root with a signature (screens, variants) with the installed runtime's sig, and after the changes signs the unedited ones again; an edited one keeps its old signature. The check also reaches screens and components inside sections (the layout step puts every screen in a group section inside a region section), at any depth. Only the screen and component pages are loaded (a large page can take Figma past its 10 s limit); a failed check is a warning (`signWarn`), the values still change. The result carries `signed: { roots, edited, again }` only when a value changed. The bridge window ends a run with its total: jobs, seconds in Figma, the slowest job.

**Edited by hand.** A component carries a signature (`vuongdesign/sig`), like a screen frame. The signature is refreshed once its set, properties and swaps are done.

- If you edit any variant of a component, the next build keeps the whole component: every variant and its set.
- Each variant reports `edited` with its old root. `ingest` records it as `skippedEdited`, and the screens' instances keep using it.
- `--force cmp:<name>` rebuilds it. A screen batch never gets the `cmp:` entries, and an unknown name is a usage error.
- A variant that the kept component does not have is not built. It reports an error that names `--force`.

**Instance mains.** The readback also checks which component an instance uses.

- An instance (`i`), or an icon set by an INSTANCE_SWAP value (`mi`), whose main component is not the encoded one reads back `d.mc`, the main's `cmp` name.
- The runtime reads mains with `getMainComponentAsync`. The bridge plugin's `documentAccess: dynamic-page` forbids the sync `mainComponent` getter; the fake throws for it with `dynamicPage: true`.
- `check` reads such an icon by its main (`icon/<ref>`), so its identity is checked as data instead of being unread (`figma-icon`).
- An instance of another component that is not an icon is a `component` data finding.

**Check.** With components, `figma.mjs check` adds a `components` section to `report.json` and a table to `report.html`. The functions are in `core/figma-cmp-check.mjs`.

- A variant has no source page, so it is checked against its encoding. It passes when:
  - every node is read back;
  - no node differs from its encoding, except a text bound to a TEXT property: Figma shows the set's one default in every variant (`propertyTexts`), and the HUG sizes around such a text are not compared;
  - every FIXED size is within 0.5 px, a frame's HUG size within 1 px (Figma rounds the texts it holds; texts 1 px);
  - a layer stretched to its parent (a state overlay) keeps the browser's insets in the parent as read back, within 0.5 px (R122);
  - the root as the batch left it (`fin`) still hugs on its HUG axes and keeps its FIXED sizes within 0.5 px (R123);
  - the build had no errors.
- A HUG text gets its size from Figma's font metrics, so it is checked on the screens, against the source.
- `skippedEdited`: kept and not checked here. It passes, and the log lists the screens that use it.
- A variant without readback (failed, pending) fails. Each of its instances on a screen then reads back as missing (unchecked, with the reason), so that screen fails.
- The run passes only when every screen and every variant passes.

`--mutate` adds two planted errors on batches with components; a batch without them keeps the plan 3 list:

- **`figCmp`:** the main of the screen's first instance is built wrong (its root fill inverted). Every instance of it on the screen shows that fill, and each one must be caught. On the components side, one variant's root fill is changed, and its check must fail.
- **`figSwap`:** the first icon set by a component reads back as another icon component.

Sample A on the fake (18 screens, 14 components, fixture `test/fixtures/figma-cmp-sample-a.json.gz`, 2026-11-25):

| | |
|---|---|
| Component batches | 1 (19.3 KB) |
| Screen batches | 3 (44.0, 46.6 and 19.1 KB) |
| Instance layers on the screens | 147 (127 occurrences, plus their nested and icon instances) |
| Nodes read back as encoded | 1 335 of 1 335 |

**Proposed states.** Once the state rules are approved (`states.approved: true` in `vd-rules.json`, set by you), `figma.mjs plan` also reads `states.json`:

- Each numeric rule value becomes a variable in a collection `State`: `state/pressed/overlay`, `state/disabled/content`, `state/disabled/container` (opacity scope), `state/focus/width`, `state/error/width` (stroke-weight scope). `cmp.mjs` writes the same values to the end of `tokens.css` (`--state-pressed-overlay: 0.1;` …, between `/* vd:states */` markers).
- A component with a proposed state gets the variant axis `state`. Its variants from the HTML become `state=default` unless they already have a state. Each proposed state is one more variant, built from its base variant:

| State | What the variant adds |
|---|---|
| pressed | a top layer at full size, filled with the content colour, its opacity bound to `state/pressed/overlay` |
| disabled | the root's fill and stroke move onto a bottom layer whose opacity is bound to `state/disabled/container`; each child's opacity is bound to `state/disabled/content`. A root without children (an empty checkbox) has no other content: its outline is the content, so the layer is bound to `state/disabled/content` (38 %; at 12 % Sample A's checkbox border would drop from 1.61:1 to 1.05:1 on white) |
| loading | the label at opacity 0 (it keeps its size) and a centred spinner in the label's colour |
| focus | a ring layer outside the root, its stroke weight bound to `state/focus/width`, in the focus colour token |
| error | the root's stroke in the error colour token; its width is bound to `state/error/width` when the root had no stroke |

- Figma cannot bind the opacity of a single fill, so a faded fill or an overlay is a layer of its own. Changing one variable then changes every state component that uses it.
- These variants have no instances on the screens. Rules not approved, or `--no-components`: no `State` variables, no state variants, and every batch is the same, byte for byte, as without `states.json`.

Sample A with its states (fixture `test/fixtures/figma-cmp-sample-a-states.json.gz`, 2026-11-26): 22 state variants (btn: pressed, disabled and loading on each of its 4 variants; chip, ck, fab, tog: disabled; fab: pressed). The component batch is 29.5 KB; all 1 398 nodes are read back as encoded.

**Real-Figma behaviour of components (plan 3b, 2026-11-26).** Found on the first real sends and handled (each with a fake-Figma or unit test):
- An SVG `<g>` comes back as a GROUP without fills or strokes: the icon recolour walks the vectors only.
- A component set formed before its last variant is placed has "existing errors", and `setProperties` on its instances throws: the set forms after placement.
- A COMPONENT root is auto layout too: state overlays and badges go ABSOLUTE in it (`isAL` patch), or they push the variant's size.
- A text bound to a TEXT property shows the set's single default in every variant: `check` lists it in `propertyTexts`, and HUG sizes around it (and a state overlay stretched to such a parent) are not compared.
- Figma rounds text widths: HUG frames take the 1 px text tolerance.
- Figma measures text a little wider than Chrome (a checkbox label 127.97 px in Chrome wrapped in Figma). So the sizing
  never leaves a text with no room: a one-line text that fills a hugging row exactly stays HUG instead of FILL (R114),
  and a box of a set size with its content centred (`width: 36px; justify-content: center`) is FIXED with CENTER
  alignment and the insets the author wrote, not HUG with a padding derived from the centring (R113: a pager of 10 such
  boxes read 5.7 px wider). An icon of a variant whose size variables Figma dropped (the variant whose icon is the
  INSTANCE_SWAP default) is bound again at the end of the component batch (R115).

**Found on a 17-screen project (2026-11-30).** Two build faults that the check passed:
- The width check of a screen (`resize` to W[1], then back to W[0]) made a hugging component root FIXED at the
  browser's width: `resize()` sets both axes FIXED and only the height was given back its HUG. A variant whose text
  grows with its set's TEXT default was left cut (`fc/state=on`: 41.28 px FIXED holding 94 px of text). The width check
  now gives a HUG width back too (R120), and the set forms once its last variant is placed *and* read back (R121), so
  the readback shows the variant as encoded, with its own texts.
- A state overlay sized at its encoded width kept, as a STRETCH inset, the width Figma added to its hugging root
  (`btn/state=pressed`: 128.22 px in a 129 px button, the right 0.78 px of the border not covered). A layer stretched
  to its parent (constraint LR / TB) is now sized to the parent as Figma laid it out, less the browser's insets (R122).
- `check` did not see either: the readback is taken before the set forms. Each variant result now carries `fin`
  (`[sizing H, sizing V, width, height]` of the root as the batch left it), and a variant fails when a HUG axis no
  longer hugs or a FIXED one is off its size (R123). A stretched layer is checked against its parent as read back
  (R122), not against its encoded size.
- The recolour's scratch SVG is removed even when the recolour throws (otherwise it stays on the page at 0,0).

The mutation `baseline` in `report.json` is the raw report before the allowlist; a mutation counts only failures not in it, so the allowlist does not hide one. The numbers of a project's run belong in that project's own docs, not here.

## Figma encoding

`core/figma-encode.mjs` (plan 3 Task 4) turns each target spec (`spec-norm-<s>.json`) into compact data for the Figma builder: one-letter keys, Figma defaults left out, shared tables (`C` colours, `F` fonts, `I` icons, `V` variable names, `S` style names, `M` image sources), variable bindings as indices into `V` from `token-map.json`, and the spec id `o` on every node. The full format is in the file's header comment. `planBatches` packs screens in order into `use_figma` calls of at most 50 000 bytes (UTF-8, builder + data). Each batch carries only the table entries it uses. A screen too big to fit on its own throws `OversizeError` (screen, bytes); it is never cut. With `split` (the component batches), a component's variants that do not fit one call go in parts instead (see `cmp-NN` above).

Sample A (18 screens, ds run with `vd-rules.json`, 2026-11-23; fixture `test/fixtures/figma-encode-sample-a.json.gz`):

| Measure | Value |
|---|---|
| Encoded data per screen, alone with its own tables | 8.96 KB on average (min 4.73 KB s13, max 17.13 KB s7) |
| `spec-norm` JSON per screen, for comparison | 13.47 KB on average |
| Batches with an 8 KB stand-in builder | 4: s0-s3 44.95 KB, s4-s7 47.87 KB, s8-s11 43.46 KB, s12-s17 45.10 KB |
| Token-map entries bound / not bound | 2785 / 1. A variable binds only when its value equals the spec value. The exception is pill corners (R70: radius at least half the smaller side, e.g. 999px or 50%): they bind to `radius.full` (9999 px), which Figma clamps to the same rendered radius. The 1 unbound entry is a `conflict` (two border sides with the same colour but different tokens; Figma has one stroke paint) |
| Nodes with values the format cannot carry (`raw`) | 0 |

The spike's format was about 8 KB per screen. The batch count will change once the real builder (Task 5, at most 15 KB) replaces the stand-in.

## Figma runtime

`core/figma-runtime.js` (plan 3 Task 5) is the builder that runs inside Figma: `planBatches` without `wrap` gives this file with its single `__DATA__` replaced by the batch data (the tests use that form). `figma.mjs` instead installs the runtime once in the file and sends only data plus a small loader (README "Figma CLI", `runtime.js`). Child ids may come compact (`o` absent = `<parent o>.<index>`, `o` starting with `.` = `<parent o><o>`), and so may bindings (`v.r` = the same variable on `r0..r3`, `v.b` on `b0..b3`); the runtime expands them first. It runs as the code of `use_figma` (top-level await, top-level `return`, no fetch, no console, no `figma.notify`). It is tested on `test/fake-figma.mjs`, a fake Plugin API that throws on the misuses real Figma rejects (FILL outside auto layout, HUG on a node that cannot hug, text before its font is loaded, a paint colour with `a` or a channel above 1). The fake does not compute auto layout, so geometry is checked on real Figma (Task 8).

Per batch: variables, text styles and effect styles are looked up once by name (`getLocalVariablesAsync`, `getLocalTextStylesAsync`, `getLocalEffectStylesAsync`). The page `D.page` (default `Screens`) is found or created, and `setCurrentPageAsync` is called once.

Per node, in this order: create (frames, svg frames and overlays start with `fills = []`, `clipsContent = false`), paint (fills with bound paints, gradients, data-URI images (base64 PNG / JPEG / GIF as image fills; SVG as vectors, below), radius, strokes, shadows, effect style) or text (font, characters, props, text style, fill, then ranges), opacity, `appendChild`, auto layout then `strokesIncludedInLayout = false`, `resize`, sizing (FILL only in an auto-layout parent and not on absolute nodes; HUG only on auto-layout frames and text), min / max width, width / height bindings (FIXED axes), children, and last the stroke overlay. After the whole tree, in two passes: first `layoutPositioning = 'ABSOLUTE'` on every absolute node and overlay, then, deepest first (reverse pre-order), position or `relativeTransform` and constraints. An absolute HUG frame with a MAX or CENTER constraint keeps that edge when its height changes, so nothing below it may still leave the flow or change size once it is placed (T8: a 100 px overlay still in a cell's flow moved a bottom-anchored card up by 79 px). A node that throws is removed and listed in `errors`; its children are listed as `parent failed`; the rest of the screen is still built.

- SVG pictures (`core/figma-svgimg.mjs`): `figma.createImage` takes PNG / JPEG / GIF only, so an `<img>` whose source is an SVG data URI (url-encoded or base64) and an inline `<svg>` whose viewBox does not have its box's proportions are encoded as `im { m: <svg markup>, v: [k, ax, ay] }` and built as the vectors of `createNodeFromSvg` inside the image frame: scaled to cover (`k` 'c': object-fit cover, or preserveAspectRatio slice), to fit ('t': contain / scale-down, or meet, the default) or kept at size ('n': object-fit none), placed at the alignment (preserveAspectRatio xMin/xMid/xMax..., or object-position percentages), the frame clipping the overflow. The frame is sized to the node first: the svg shapes come with SCALE constraints, and placed in `createFrame`'s 100 x 100 they grew x5.1 / x7.6 when the frame was sized afterwards (real Figma 2026-12-01). Each distinct SVG is parsed once per call (a hidden master, removed at the end) and cloned for every further use; the shapes are moved out of the clone into the frame, so the frame's children are vectors and groups only (the ID scan skips them as it does an icon's). preserveAspectRatio none (stretch) at other proportions is not placed (`raw.svg`). Measured on vuong-travel (2026-12-01, 24 pictures of 16 distinct SVGs, ~1 KB each): 200-210 ms in Figma, about 8.5 ms per picture.
- Fonts: the style weight comes from `listAvailableFontsAsync` style names (`Semi Bold` and `SemiBold` alike). An exact face is used when listed; otherwise the nearest weight of the family (same italic first), otherwise Inter. Every substitution is in `fontMissing`. Each face is loaded once.
- Stroke overlay (`bd.o`, `paint.strokeOverlay`): the cell has no stroke; a last child frame named `stroke`, vd id `<o>#stroke`, carries the stroke (and its bindings) and the cell's radii, created at 0.01 x 0.01 (never at `createFrame`'s 100 x 100 inside the cell's flow), absolute, `STRETCH` / `STRETCH`, sized to the cell after the tree is built (figma-facts `strokeOverlay: ok`).
- Plugin data (namespace `vuongdesign`; Figma requires at least 3 alphanumeric characters, so `vd` and `vuong_design` are not used): `id` on every built node (the spec id; `<o>#stroke` on overlays; svg vectors inside an icon have none), and `screen`, `file`, `sig` on the screen frame. `screen` / `file` are written when the frame is created, `sig` after the readback, so a frame without `sig` is an interrupted build.
- Signature `vuongdesign/sig`: FNV-1a 32-bit (hex, 8 characters) over the UTF-16 units of one JSON array per node in pre-order, children included (svg vectors too): vd id, type, x, y (0 for the screen frame: moving it is not an edit), width, height (all rounded to 0.01), fills and strokes (solid as `#rrggbb[aa]`, other paints by type), font (`family style`, `M` when mixed), cornerRadius (the four corners when mixed), characters, fontSize, opacity, layoutMode, paddings, itemSpacing.
- Rerun: frames with the same `vuongdesign/screen` and `vuongdesign/file` are looked up on the page and inside its sections (the `layout` job puts them there), in page order; a frame rebuilt in a section takes the old one's place in it. Only the first one is the screen's frame; any further copies are listed in `extra` (ids) and never touched. If the first one has a `sig` that differs from its recomputed signature, it is kept untouched and the screen returns `edited: true` (unless `D.force` lists the screen). Otherwise the new frame is built at its x / y, and the old frame is removed only after the new one is complete (signature stored). A new screen goes at y 0, x = the right edge of the rightmost top-level node on the page + 80 (0 on an empty page).
- Screen-level failure (anything that throws outside a node's own build, e.g. the readback resize): the half-built new frame is removed, the old frame stays, and the screen returns `{ screen, fontMissing, errors: [..., { o: root id, msg }] }`; the next screens of the batch are still built. A failed node lists itself, its descendants (`parent failed`) and every overlay `<o>#stroke` among them in `errors`.
- Readback: boxes from `absoluteBoundingBox`, relative to the screen frame, at width A. A transformed node (`tf`) reports its box before the transform instead, the convention of the proxy (`NO_TRANSFORM`) and of capture: x, y from `absoluteTransform` with `place()`'s formula inverted (x = X − ox − tx + A·ox + C·oy, y likewise), w / h = `width` / `height` (T8: a 45° checkmark read 11.7 x 11.7 against 6.56 x 9.98). Descendants of a transformed node still read their rotated bounding box (none in the corpus); then the frame is resized to width B (its vertical HUG is restored after `resize`), read again, and resized back to A. The result goes back through the AI, so it is compact: values equal to the encoding are not repeated.

The runtime as installed (LF line ends, comment lines removed) must stay at or below 17 KB (17 408 B, tested; 16 384 B until the section-aware screen lookup, 16 896 B until the SVG pictures).

BatchResult:
```
{ batch, page: name, pageId, z: 1, screens: [{               // z: 1 = compact entries, see below
    screen, root: frame id, sig, edited?: true,             // edited: kept frame, nothing else is returned
    extra?: [frame id],                                     // further copies of the screen's frame, left as they are
    nodes: [entry],                                         // one per id of ord(T), see below
    fontMissing: [{ o, family, style, used }], errors: [{ o, msg }],
    unbound?: [{ o, prop: bind code ('rn<i>.c' / 'rn<i>.ts' for runs), name, reason: 'missing-in-file' | 'bind-failed' }],
    unsupported?: { [o]: { ...raw of the encoding, im?: an image source that could not be loaded } } }],
  h?: result hash, added by the figma.mjs loader }
```
- **Order** `ord(T)`: pre-order of the screen's encoded tree `T` (node, then its `k` in order); a node with `bd.o` is followed, after its whole subtree, by `<o>#stroke` (its overlay).
- **entry** = `0` when the node is not in the result (failed, skipped or not read: see `errors`), else `[fid, A, dB?, d?]`:
  - `fid`: a number N = the node id is `P:N` with `P` the prefix of `root` (`root.split(':')[0]`); a string = the full id when the prefix differs.
  - `A = [x, y, w, h]` at width A. `dB` = B − A per value (rounded 0.01); `0` or absent = B equals A (it is written as `0` only when `d` follows).
  - `d`: only the fields whose actual value, read from the node after building, differs from the encoded intent. Absent = all equal. An absent field of `d` = the actual value equals the encoded intent.
  - **Compact entries** (`z: 1`, what the runtime returns): the result is retyped by the courier, so the entries are shortened. The anchor of an entry is its nearest ancestor in `ord(T)` (the parent; the node itself for `<o>#stroke`) whose entry is not `0`. Then `A`'s x, y are relative to the anchor's (absolute) x, y; `dB` = `1` means the anchor's `dB`; `fid` = `0` means the previous numeric `fid` in the list + 1. `expandNodes` (core/figma-check.mjs) gives the plain form above; `decode` calls it, and ingest saves the result expanded (without `z`). On the 6 screens s7–s12 the result went from about 26 KB to about 14 KB.
- **Intent and `d` fields** (actual values are read from the node; the overlay `<o>#stroke` takes its intent from the cell `o`):
  - `text`: characters; intent `tx` (glyph icon: `ic.g`). Text nodes only.
  - `runs`: intent = the encoded runs expanded per character and merged: `[length, fontSize, font, fill, textStyle, variable, decoration, case]` with node values (fs default 12, font `D.F[f]`, fill `D.C[c]` or `#000000`, text style `D.S[ts]`, fill variable `D.V[v.c]`, decoration `td`, case `tt`, '' when none), each `rn` entry overriding fs / f / c / ts / td / tt, and its fill variable = `D.V[rn.v.c]` when the run sets `c` or `v.c`, else the node's. Fonts compare by family + weight + italic (style name parsed as at load). Actual = `getStyledTextSegments(fontSize, fontName, fills, textStyleId, textDecoration, textCase)` (decoration / case as the first letter of the Figma value, NONE / ORIGINAL = ''); on a difference `d.runs` = the actual list with font as `'Family Style'` (covers font, size, fill, text style, fill variables, decoration and case of text).
  - `fills`: non-text. Intent `[D.C[bg]?, 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL' per gr, 'IMAGE' if im]` (overlay `[]`); actual solid paints as `#rrggbb[aa]` (alpha = paint opacity), others by type.
  - `strokes`: non-text. Intent `{ c: [D.C[bd.c]], w: [t, r, b, l], d? }` when `bd` without `o` (overlay: the cell's `bd`), else `null`, `d` = the dash pattern drawn for `bd.d` (dashed `[3m, 3m]`, dotted `[m, m]`, m = the largest weight); actual `{ c, w: per-side weights, d?: dashPattern when not empty }` or `null`.
  - `radius`: non-text. Intent `rd` as four corners (absent = `[0, 0, 0, 0]`; overlay = the cell's); actual the four corner radii, except that a corner bound to a variable counts as its intent: its value is the variable's (`radius/full` reads 9999 for `rd` 99) and `vars` checks the binding.
  - `es`: non-text. Intent `D.S[es]` or '' (overlay ''); actual effect style name or ''.
  - `op`: intent `op` or 1 (overlay 1); actual opacity.
  - `vars`: intent = `e.v` mapped to Figma fields (`bg` fills, `sc` strokes, `pt pr pb pl g cg` paddings / itemSpacing / counterAxisSpacing, `w h` width / height, `r0..r3` corners, `b0..b3` per-side stroke weights, `op` opacity, `fs` fontSize, `vf` / `vs` icon vector fill / stroke) with `D.V` names; text `c` is left to `runs`; with `bd.o` the `sc` / `b*` codes belong to the overlay (the overlay also takes `r*`). Actual = `boundVariables` entries with an id, `fills` / `strokes` = the variable of the first bound solid paint (non-text), `vf` / `vs` = the first bound vector paint inside an svg icon. When the intent binds one variable to all four stroke sides and real Figma lists it on some of them only (seen on s7–s12: only `strokeLeftWeight`), with no other variable on a side, the sides count as bound (the weights are still compared in `strokes`). On a difference `d.vars` = the whole actual map.
  - `icon`: `0` when an svg icon has no child at all.
  - Not compared: line height, letter spacing, decoration, case, alignment, autoresize, sizing, layout (geometry is checked through the boxes). Known limit of the check's layer 3 (paint / text style): a decoration, case or alignment that Figma drops is not reported.
  - `boundVariables` values that are arrays (text fields of a TEXT node, e.g. `fontSize`, are a `VariableAlias[]`) are read from their first alias; `fills` / `strokes` are taken from the paints, not from `boundVariables`.

Numbers are rounded to 0.01.

## Figma variables

`core/figma-vars.mjs` (plan 3 Task 6) turns `tokens.json` into `use_figma` code that creates the variables and styles the encoder (`figma-encode.mjs`) and the runtime look up by name. `varsPayload(tokens, { limit })` returns one code string per batch (each at most 50 000 UTF-8 bytes, self-contained: a role alias finds its Primitive variable by name, also when it was made by an earlier batch, so run the batches in order). The builder is about 7 KB of every batch; the Sample A tokens (about 210 KB of `tokens.json`, about 400 variables, 42 text styles) come to a few batches, and the test splits a token set of that size and checks each batch. `varNames(tokens)` is the encoder's `V` table (the fixture test asserts equality, same order). No Figma call is made by the plugin: the controller runs the batches.

- **Names**: variable = token path without `primitive.`, `.` -> `/` (`color/c01`, `space/12`, `radius/full`, `font/size/10_5`, `role/text-muted`); text style `type/<name>`; effect style `shadow/<name>`. Font family and weight, shadow and typography have no variable; a role token that aliases a typography or shadow has none either.
- **Style variants**: a Figma text style sets the decoration and case of the text it styles. Applying the style resets them, and setting a decoration or case the style does not carry detaches the style (measured on Figma Desktop 2026-11-24; before this, struck-through done items lost their line in Figma). So the encoder binds a styled run that has a decoration, or a case other than its style's, to a variant `<style>/<suffix>` (`strike` | `underline`, then `upper` | `lower` | `title` | `original` when the case differs, joined by `-`; Sample A: `type/t14-600/strike` only). `figma.mjs plan` passes the variants of every screen to `varsPayload(tokens, { variants })`, which makes each one as a copy of its base style with that decoration and case. A run with a decoration or case of its own gets an explicit range style. The fake Figma of the tests mimics both behaviours.
- **Collections**: `Primitive` and `Role`, one mode each (renamed `Value`). Role variables are aliases to the Primitive variable their `$value` reaches (an alias of an alias is followed to the end). Description = `$description`.
- **Scopes** (always explicit, never `ALL_SCOPES`): colour -> `FRAME_FILL SHAPE_FILL TEXT_FILL STROKE_COLOR EFFECT_COLOR`; `space` -> `GAP` (Figma has no padding scope); `size` -> `WIDTH_HEIGHT`; `radius` -> `CORNER_RADIUS`; `border` -> `STROKE_FLOAT`; `opacity` -> `OPACITY` (value = the token x 100: Figma reads a variable bound to opacity as a percentage, so 0.9 is stored as 90; T8 measured a 0.9 variable drawing the node at 0.009. A literal role opacity gets `OPACITY` too. The encoder still matches a binding on the token's 0..1 value against the spec); `font.size` -> `FONT_SIZE`; `font.lineHeight` -> `LINE_HEIGHT`; `font.letterSpacing` -> `LETTER_SPACING`. A role takes the scopes of its primitive.
- **Values**: colours as `{r, g, b, a}` (0..1); dimensions in px. Text styles: nearest face of the family (same rule as the runtime; substitutions in `fontMissing`), line height PIXELS from `$extensions['vuong-design'].lineHeightPx` else PERCENT = ratio x 100, letter spacing PIXELS, case from `textTransform`. Effect styles: one `DROP_SHADOW` / `INNER_SHADOW` per layer.
- **Idempotent**: found by name, created when missing, updated when a value, scope set or description differs, never deleted. Result per batch: `{ batch, collections, variables, textStyles, effectStyles: { created, updated, unchanged }, created: { ...: [{ name, id }] }, fontMissing, errors, skipped? }`; sum the counts over the batches. Tokens the payload cannot express (`skipped`: a shadow that did not parse, a colour space other than srgb) are listed in the first batch's result.

## Figma CLI

`core/figma.mjs` (plan 3 Task 7) turns a `ds.mjs` output folder into `use_figma` calls, takes the results back and checks the real Figma screens with the plan 1-2 verifier. The script never calls Figma itself: the AI sends each batch.

```
node core/figma.mjs plan   --ds <ds output> --out <dir> [--page Screens] [--max-calls 40] [--force <screen>]... [--redo] [--no-components] [--no-arrange] [--cmp-page Components] [--ids <ledger folder>] [--theme <mode>=<page.html>]...
node core/figma.mjs ingest --out <dir> --result <file> [--batch vars-NN | batch-NN | ids-NN | N]
node core/figma.mjs left --out <dir>     # exit 1 while layout (after a screen batch is built) or an ids batch is still to send
node core/figma.mjs shots --out <dir> [--ids <dir>] [--all]   # then ingest-shots --out <dir> --result <file> [--ids <dir>], shots-clean --out <dir>
node core/figma.mjs scan --out <dir> [--ids <dir>] [--all]    # then ingest-scan --out <dir> --result <file> [--ids <dir>] ([IDs](#ids))
node core/figma.mjs serve  --out <dir> [--file <Figma file name> [--renamed]] [--send <keys>|run|pending]... [--shots] [--scan] [--port 8787] [--wait <s>]   # Figma bridge, below
node core/figma.mjs check  --out <dir> [--mutate] [--allowlist <json>] [--html <file> --root <sel> ...capture options] [--tol-* <px>]
```

- **plan** encodes every screen (`spec-norm-<id>.json`, `token-map.json`, `tokens.json`, `ir.json`), writes the variable batches (`varsPayload`), `runtime.js` and the screen batches (`planBatches`, each at most 50 000 bytes), and prints the estimate: `use_figma` calls (vars + runtime + screen batches still to send), `get_screenshot` calls (one per screen), total KB. It lists the batches for this run, in order, while the calls fit `--max-calls` (default 40). It stops at a batch boundary (`state.run.stopBefore`) and warns when the plan needs more. The same input gives the same numbering.
  - **Runtime once**: `runtime.js` stores the runtime in the file's shared plugin data (`figma.root`, namespace `vuongdesign`: `rt` = the code, `rtv` = `RUNTIME_VERSION`, 12 hex of its SHA-1). It is sent again only when the runtime changes; that does not make the screens pending.
  - **Screen batch** = `const D=<data>;` + a loader of about 500 bytes. The data is a JavaScript literal (identifier keys unquoted, strings in single quotes: fewer characters to escape inside the JSON of the tool call) with compact child ids. The loader returns `{ batch, stale, have }` when the file's runtime version is not the batch's, `{ batch, damaged: 1 }` when the data's FNV-1a hash differs from the one planned (the code was changed on the way), and otherwise runs the installed runtime with D and adds `h`, the FNV-1a of the result's JSON, to the result.
  - **Per screen**: each screen has a hash of its own data (tables resolved, page and force included). A screen `done` or `skippedEdited` with the same hash is not sent again (`screens unchanged ... (not sent again)`); the others are packed into new batches, numbered after the batches kept. Changing one screen sends one screen. When a component batch is sent again (its data or the component runtime changed), every screen with instances is sent again too, built from its encoding rather than moved to the new components (R111: real Figma lost the overrides of instances moved twice); plan prints `components sent again: ...`. A screen a component rebuild resized is marked (`swp`) and not read as edited by hand for 30 minutes (R110). `--redo` sends every screen. `--prof` sets `D.prof` in the screen batches: the runtime then returns `prof`, the ms of each phase summed over the batch (`init`, `fontLoad`, `sigOld`, `build` = `create` + `svg` + `text` (with `style`) + `paint` + `layoutProps` (own auto-layout, before the node joins its parent) + `append` + `layout` (size, sizing, min / max after), `late`, `boxA`, `resizeB`, `boxB`, `resizeA`, `read`, `sigNew`, `remove`, `total`); `ingest` prints it and keeps it in `state.batches[key].prof`. It changes nothing else in the result. `--force <screen>` (repeatable or comma-separated) puts the screen in `D.force`: the runtime rebuilds it even when it was edited by hand. A screen named in `--force` is always sent, even when the same `--force` already built the same data; the next plan without `--force` keeps it (its hash without the force, `hash0`). `--ds` must be the folder of one HTML file (in corpus mode, `<out>/<file stem>`).
  - **Layout** (`core/figma-layout.mjs`): after the screen batches, the job `layout.js` moves the screen frames into Figma sections, so the page is not one long row: a section per platform (`Mobile` above `Desktop`) and in it a section per module, its screens in a row in the HTML order. The module is the screen code up to its first `-` (`AUTH-01-M` → `AUTH`); the platform is the code's `-M` / `-D` ending, else the width at A (below 768 px: Mobile). No screen is rebuilt: a frame's position is no part of its signature, so the move is not a hand edit, and the runtime finds a screen in its section and rebuilds it in its place there. The job finds its sections by plugin data (`sec`), so a section renamed or moved by hand is kept; frames of other files and frames made by hand stay where they are; a section of the job left empty goes. It is pending while a screen batch is, or when it was never sent with this list of screens; files built before it get it on their next plan (`serve --send layout` arranges them without sending anything else). Result `{ layout: 1, moved, missing, sections }`: a screen not built yet is `missing`, not an error. `--no-arrange` plans no layout job (the frames stay in a row).
- **ingest** validates a result against the BatchResult shape of its batch (README "Figma runtime"; vars batches: "Figma variables"), copies it to `result-<key>.json` (a compact screen result, `z: 1`, is saved expanded) and merges it into `state.json`.
  - Malformed JSON or a wrong shape → exit 2, state unchanged. Wrong shapes: a wrong batch number, a screen missing or not in the batch, `nodes` not the length of the encoding, an entry that is not `0` or `[fid, A, dB?, d?]`, a screen batch result whose `h` is missing or does not match its content (the result was retyped or cut after Figma returned it: save the tool output verbatim). A `stale` or `damaged` loader answer exits 2 with what to send.
  - `runtime`: the result `{ runtime, bytes }` must carry the planned version.
  - A vars batch with a non-empty `errors` is `failed`, its errors kept (each item must be `{ msg, kind?, name? }` with string values, else exit 2). `plan` warns (and records `state.run.warnings`) while a failed vars batch is unsent and screen batches are scheduled. A screen batch is `failed` when a screen's root failed, else `done`.
  - Per screen: `done`, `skippedEdited` (`edited: true`: the frame was changed by hand and kept), or `failed`. `extra` frames are recorded.
  - The batch is told by the result's `batch` (a vars result counts from 0); `--batch` overrides it.
- **check** captures the source page again. It takes the ds run's `--html`, `--root`, `--widen`, `--no-webfonts` from its `report.json`; flags override them, and `--name`, `--widen-by`, `--viewport` must be given again if the ds run used them. It rebuilds the inferred, modelled and target specs (exit 2 when a target differs from `spec-norm-<id>.json`: the page changed since `ds.mjs` ran) and renders the local proxies as `pipeline.runScreen` does. Then it runs `verifyScreen` with the Figma readback as the proxy of what was built (`figma-check.mjs figmaProxy`, mark `figma-real`):
  - Role: the modelled proxy on a screen without applied norm records (as plan 1); the norm proxy on a screen with them (as plan 2, so the records explain what they change; the R75 Figma-model layer then compares real Figma with the norm layout proxy).
  - Boxes: A from the readback, B = A + dB. DOM per node from the reconstructed actual values (actual = encoded intent unless `d` says otherwise), in the shape of the proxy DOM.
  - Crops at width A on `shot-<screen>.png`. The screenshot's scale is its width / W_A; it is rescaled to the proxy's device scale 2. Request it at 2x: a 1x image loses too much detail for the crops. No screenshot → `crop` skipped, the screen fails. `state.shots.roots` records the frame each shot is of (`serve --shots`, `ingest-shots`); a shot whose screen has another root since (built again) is not used: check prints "screenshot of an earlier build" and the screen fails until new shots are taken. Shots recorded without roots are used as before.
  - Crop rules on the Figma screenshot only (Chromium source vs Figma raster, measured on the 18 Sample A screens: identical text differs by up to ratio 0.77 / peak 220, p90 0.19 / 124; icons by at most 0.076 / 57, while another icon gives at least 0.49 / 122):
    - a text leaf's crop is reference only (`cropReference` in the report, never failing) when every run property is read back: text, size, family, weight, style, fill, decoration and case (a batch with `D.rd`). Its content and style are checked as data instead;
    - a frame with a dashed or dotted border: reference only when the dash pattern is read back (`D.rd`);
    - an icon leaf fails above ratio 0.25 or at peak 100 (`figIconRatio`, `figIconPeak`);
    - every other crop keeps ratio 0.05 / peak 40.
    A batch planned before `D.rd` (older runtime) keeps decoration, case and dash unread, and its text and dashed crops gate as before.
  - What the readback cannot observe is listed as skipped `figma-<name>`, reported and never failing:
    - `figma-crop-B`: the screenshot is at width A;
    - `figma-effect`: shadows, background images;
    - `figma-text-decoration`, `figma-text-transform`, and when present `figma-stroke-style` (dash pattern): only for a batch without `D.rd`. With `D.rd` the runtime reads `textDecoration` / `textCase` per run (`d.runs` entries `[len, fs, font, fill, ts, fv, td, tt]`, codes as encoded: td `U` / `S`, tt `U` / `L` / `T`, `''` = none) and the dash pattern (`d.strokes.d`, absent = solid; `[3m, 3m]` reads as dashed, `[m, m]` as dotted, m = the largest side weight);
    - when present, `figma-icon` (which sprite icon a vector frame shows: only "has vectors" is read back; an icon frame without vectors is still a finding), `figma-svg` (inline svg markup), `figma-image` (fit, position, source).

    The Figma section lists every node whose source has a box-shadow or background-image (`figma.effectsNotRead`: count and nodes) as "effect not read back on Figma: compare the crop / screenshot by eye". Hidden layers (`visible`) are not read back either.

    Outline is `none`: Figma has none, so a source outline is a finding.

    Corner radii in px compare by their effective value min(r, min(w, h) / 2), each on its own box (Figma clamps as CSS does), so a 999px or 99px pill read back as `radius.full` (9999 px) is equal. Only on the Figma readback: plans 1-2 compare radii as before.
  - A node missing from the readback (entry `0`), or a screen not built, failed or `skippedEdited`: no Figma box, the nodes are unchecked and the screen fails.
  - report.json and report.html get a Figma section per screen: build state, proxy vs Figma (the largest |box delta| between the local norm, or modelled, proxy and Figma at A and B, with the worst nodes), unread checks, `fontMissing`, `unbound`, build errors, `unsupported`.
  - `--mutate`: the readback mutations of `mutate.mjs`, each verified again on the same screenshot: `figMove` (box +3 px), `figText` (one character), `figFill` (fill colour), `figDrop` (node removed), and with `D.rd` `figCase` (a text reads back UPPER) and `figDash` (a dashed stroke reads back solid; for a stroke drawn by an overlay, the overlay's entry). `figIconPx` is a pixel fault: the first icon leaf is drawn as another icon of the screen in a proxy of the target spec, and that crop against the screenshot replaces the real one. `figHide` is one too: the plain frame leaf with the largest background contrast against what is behind it (at least 40 on a channel, the crop peak gate) is drawn transparent, as if covered or clipped in Figma while its data reads back right. A missed one fails the run; one without a candidate is skipped.

Exit codes: 0 every screen passes the gate (and no mutation was missed), 1 otherwise, 2 usage, setup or malformed input.

R77 (iii), real Figma only: a norm record explains a crop only when the norm proxy's crop against the Figma screenshot also passes (`cropsRefVsFigma`, measured for the failing crops; icon thresholds on an icon leaf; no measurement explains nothing). Before it, a wrong icon in a norm-resized icon slot was excused by the resize record (t8 s3 `n.0.13.0`, SRC_SQUASH 26 -> 34: source crop 0.47 explained, norm proxy vs shot 0 / 0, a swapped icon 0.83 explained as well).

R81, real Figma only: Figma measures a single-line HUG text -2 .. +1 px from the norm proxy (259 Sample A texts: 234 equal, 13 at +1, 11 at -1, 1 at -2). A norm root whose axes are such a text's width, or agree with what its children / parent measured (a HUG chip following its text, the next sibling pushed), with such a text in its subtree or before it, is `explainedBy: 'figmaText'` (t8 s17 -2 px, s4 chip -1 px). 3 px (figMove) stays a root.

R82, real Figma only: a plain frame leaf (`figPlainFrame`: background, radius, border, position, clip only; all read back as data) fails its crop above ratio 0.25, or on ratio > 0.05 and peak >= 40 together. Measured on t8 (118 such crops): noise max ratio 0.172 (2.5 px progress markers at a fractional x, anti-aliasing only), max peak 51 (ratio 0.041); a hidden frame min 0.305 / 32. A pale frame vanishing (0.035 / 11) is under what a crop sees; its fill is data-checked.

R102: the same R82 gate holds for a plain frame **with** children (its cropped descendants are masked, R45, so the window holds the frame's own paint); measured on vuong-travel (2026-12-01): a 40 px avatar circle with its initial and pill chips with a label at 0.036-0.045 / 44-55 (round edges), a chip covered by another node at 0.835 / 202. Every crop also masks the nodes drawn later in the tree (not its descendants) that overlap it by 1 px or more and have their own crop: a card over a picture, a control over a chip. Such a node is compared in its own crop; the picture under it is compared without it.

Figma text slack (`figma-model.mjs` FIGMA_TEXT_SLACK = 1): a text's natural width in a raised `max` is figmaTextBox + 1 px, since Figma measured texts up to 1 px wider and a text at a max of exactly figmaTextBox wrapped at width B (t8 s3, s8). Acceptance (a) and (b) unchanged with it.

R83, real Figma only (`report.figmaReal`): an unexplained norm root is Figma drawing other than the norm proxy predicts, so an approved allowlist entry may cover it; a record-check root (`recordCheck`, a record whose `to` is wrong) and a norm-layout root (R78, `on: 'normLayout'`: the local norm layout proxy, not Figma) never, and on ds / layout checks R66 stands.

Text width probe (2026-11-24, temporary text nodes created and removed through the bridge): Figma's own width of the 7 Sample A texts with a raised `max` is at most that `max` (485 / 487, 287 / 288, 197 / 198, 268 / 268, 268 / 269, 365 / 365, 232 / 233), so FIGMA_TEXT_SLACK = 1 is enough there. t8 s11 `n.0.9.5.0` is not a `max` case: at width B its column is 364 px, Chrome fits the text in 363.63 px and Figma needs 365, so it wraps; the user approved it (Sample A `docs/design/vd-allowlist.json`).

Real-Figma run (2026-11-24, Sample A 18 screens, bridge, file "Sample A Design"): `serve --send pending --shots` 23/23 jobs, 25.8 s in Figma, 167.5 KB sent, 2384 KB back, 0 model tokens (vars: 43 text styles incl. the variant `type/t14-600/strike`, 396 variables, all unchanged on the resend). `check --mutate` (189 s): 13/18 pass, data findings 0 on every screen (decoration, case and dash included). Open: s8 and s11 a text wrapping at width B (+15 px height; s8 4 crops, s11 2), s3 `n.0.13.1.t` at B (17 px), s4 `n.0.11.11.2` (1 px), s17 `n.0.7.5.0` (2 px). Mutations: 104 caught, 0 missed, 22 skipped (no candidate): figMove, figText, figFill, figDrop, figCase 18 each; figDash 6 (12 screens without a dashed stroke); figIconPx 8 (10 without two icon identities).
Rerun and edit guard on real Figma (2026-11-24, copy of t8, `plan --redo`, screens s15-s17 only): resend of `vars-01` + `runtime` + the s15-s17 batch: collections 2, variables 396, text styles 43, effect styles 1 all unchanged (0 created, 0 updated); the three frames rebuilt in place, `extra` empty (no duplicate frame), 4.2 s. The user then changed one text in s16 by hand; resending the same batch: `built s15, s17; edited by hand, kept (skippedEdited): s16` (s16 kept its frame id and the hand edit, `extra` empty), 3 s. `plan --force s16` then sent a one-screen batch that rebuilt s16 (1.1 s). 0 model tokens in all three sends.

After the text slack, R81 and R82 (same day, t8 resent with `ds.mjs` rerun): 16/18 pass; s4 keeps the plan-2 chip row approval (2.28 px); s11 still wraps one long text (about 364 px) at B: Figma's width there exceeds figmaTextBox + 1. Mutations: 117 caught, 0 missed, 27 skipped (figHide 13 caught). With the user-approved allowlist (s4 chip row approval, s11 width-B wrap: 1 root and 4 approvals): **18/18 pass**, mutations unchanged (231 s). Acceptance (b) with the s4 entry in `test/corpus.json`: 25/25 pass, 0 roots, 0 approvals, 0 crops.

AI workflow (one Figma file the user named; never two writers on the same file). Prefer the Figma bridge (next section): it replaces steps 2 and 3 with one `serve` run and costs no model tokens. The steps below are the fallback without Figma Desktop.
1. Run `ds.mjs`, then `figma.mjs plan --ds <ds out> --out <dir>`. Tell the user the estimate before the first write.
2. For each batch of this run, in order (`vars-*`, then `runtime`, then `batch-*`): send the file's content as the code of `use_figma`, save the returned JSON as a file, run `figma.mjs ingest --out <dir> --result <file>`. For a `failed` batch: read its errors, fix, run `plan` again (done screens are kept), resend. End with `layout` (ingest prints `still to send: ...` while it or an ids batch waits; `figma.mjs left` exits 1 until they are ingested). A screen batch built after the layout job ran puts it back to pending.
   Send them through one `vuong-design:vd-figma-courier` agent for the whole run (`agents/vd-figma-courier.md`: tools Read, Write and `use_figma` only, under either name `mcp__plugin_figma_figma__use_figma` or `mcp__figma__use_figma`, no skill load), given the fileKey, the sessionId and the (script, result path) pairs in order. Its own context is about 10k tokens, against about 64k for a general-purpose agent that also loads `figma-use`; the scripts only need what the controller already checked. The result hash catches a result it did not save verbatim. Read stops at a token cap (about 31 KB of batch data), so every data literal a script carries is broken after a comma into lines of about 8 KB (`wrapLong`, `LINE_MAX` in `core/pipeline.mjs`; the batch planners measure the wrapped code), and the courier reads a script 3 lines at a time. **Carrier (no retyping, `core/figma-carrier.mjs`):** every script plan writes (`writeScript`) also gets `<key>.png`, a 1x1 PNG whose private chunk `vdDa` holds the script byte for byte, and `<key>.run.js` (about 400 B). The courier uploads the PNGs with the Figma MCP tool `upload_assets` (one call, then one `curl` POST per file), and sends only `<key>.run.js` with `use_figma`: it reads the image by its hash (Figma's image hash is the SHA-1 of the bytes, so plan knows it), removes the frame the upload placed and runs the script. A result up to 1 500 characters comes back as it is; a longer one is written into a PNG (chunk `vdRe`) on a frame of page `_vd-carriers`, the courier downloads it with `download_assets` + `curl`, and `ingest` / `ingest-scan` / `ingest-shots` read the PNG as they read JSON (`readResult`). The runner body is installed once per file by `carrier.js` (root shared plugin data `crun` / `crunv`, as the runtime); `carriers-clean.js` removes `_vd-carriers` at the end (a run also drops carriers of its own key or older than 30 minutes). The data goes to Figma only, as with `use_figma`. The loader's data hash and the result hash `h` still check every byte. The vuong-test guard lets the POST to `https://mcp.figma.com/mcp/upload/<id>/submit` through (vuong-test 0.26.1). **Bigger batches (`plan --batch-kb`, `figma.route: "courier"`):** by carrier the code no longer rides in the 50 000 B of a `use_figma` call, so a batch can be bigger, and each call costs about 8 s besides the build. Measured 2026-12-02 on 35 screens (`--prof`): Figma builds about 110 ms per KB of batch (50.2 s for the 35 screens), 10 calls of 50 KB took 133.1 s with downloads and ingest, one call of 400 KB (37 screens) 71.8 s (59.9 s the call, 49.2 s of it Figma), with the same sig on all 35 screens and 0 errors. A call may run at least 120 s (a 120 s wait returned); Claude Code moves an MCP call still running at 120 s to the background, so 400 KB (~45 s of build) keeps a margin. 76 screens: 3 screen batches and 1 component batch instead of 25 and 3. The bridge keeps 50 KB (the plugin builds while Figma's window waits). **Waves (`core/figma-waves.mjs`):** plan prints the batches of the run as waves and keeps them in `state.run.waves`: a vars batch waits for the one before it, the runtime batches for nothing, a cmp batch for the vars, the runtime and the cmp batches whose components it instances (or the earlier part of a component it continues), screen batches for all of those, ids batches for the screens, layout for everything. The courier sends every batch of a wave in one message (parallel use_figma calls, at most 5 per message). Figma still runs the calls on one file one after another (measured 2026-12-02, also from two agents): a wave saves the model turns between calls, not the build time; 10 screen batches (35 screens) took 125.6 s in waves against about 193 s one by one, and a whole 17-batch run (vars, runtime, components, 10 screen batches) about 6 minutes either way. Screen frames built at once may land on each other: the layout batch places them in their sections at the end. use_figma runs with `figma.skipInvisibleInstanceChildren` true, which drops a hidden layer of an instance (a BOOLEAN-hidden icon) from `children` and shifts every index after it ("no layer 1 in the instance"); the loader and the scan script set it to false first (`SHOW_HIDDEN`, `core/figma-ids.mjs`), as a Figma plugin starts. A vars result carries counts only, no list of the created names and ids (nothing read it; 38 KB of retyping on 76 screens).
3. Screenshots at 2x. `get_screenshot` never goes above a node's native size, so a shot of the screen frame itself is 1x. Instead:
   1. `figma.mjs shots --out <dir>` writes `shots.js`. Send it with `use_figma`. On the page `_vd-shots` (created when missing, its old children removed) it clones every built screen frame (`root` in `state.json`), calls `rescale(2)` on the clone and places the clones in a row. It returns `{ page, clones: { screen: id }, sizes: { screen: [w, h] }, missing, errors }`. The Screens page ends as it was (a clone is created next to its frame and moved at once).
   2. Save the result and run `figma.mjs ingest-shots --out <dir> --result <file>`. It records the clones in `state.shots` and prints one `get_screenshot` per screen: the clone's id, `maxDimension` = the clone's larger side (2 × the frame's).
   3. Save each image as `<dir>/figma/shot-<screen>.png` (curl).
   4. `figma.mjs shots-clean --out <dir>` writes `shots-clean.js`. Send it: it removes the clones and the page.

   check derives the scale from the PNG width / W_A (a 608 px shot of a 304 px frame is scale 2, used as it is). This costs 2 more `use_figma` calls per run than the estimate prints.
4. Run `figma.mjs check --out <dir> [--mutate]` and open `<dir>/figma/report.html`.
   A screen with no readback (not sent yet, or failed) fails at once and is not checked (`notBuilt` in `report.json`), so checking one batch costs only its screens.
5. Over `--max-calls`: after ingesting, run `plan` again; it continues with the batches not yet done.

Files in `<out>/figma/`:

| File | Written by | Content |
|---|---|---|
| `vars-NN.js` | plan | variables and styles, `use_figma` code (run in order) |
| `runtime.js` | plan | installs the runtime in the file (shared plugin data); sent once per runtime version |
| `batch-NN.js`, `batch-NN.data.json` | plan | one screen batch: compact data + loader, and the data D alone with full ids (check decodes the readback with it) |
| `state.json` | plan, ingest | progress (shape below) |
| `result-<key>.json` | ingest | the BatchResult as returned (screen batches: entries expanded, without `z`) |
| `shots.js`, `shots-clean.js` | shots, shots-clean | `use_figma` code: the 2x clones on `_vd-shots`, and their removal |
| `result-shots.json` | ingest-shots | the shots result as returned |
| `shot-<screen>.png` | the AI, or serve --shots | `get_screenshot` of the screen's 2x clone, or the frame exported at 2x by the plugin |
| `ids-NN.js`, `ids-NN.data.json` | plan | an ids batch: official IDs onto the built nodes ([IDs](#ids)) |
| `scan-NN.js` | shots, scan, serve | the scan of hand edits that does not fit in `shots.js` (or `scan` alone) |
| `hand-<screen>.json` | ingest-shots, ingest-scan | the last scan of a screen, classified against the ledger (read by `ids.mjs`) |
| `force-lost.json` | plan `--force` | the official IDs of nodes added by hand that the rebuild removes |
| `rebuild.json` | approve `--figma` | the screens and components chosen "Rebuild from the HTML": `{ v, screens, components, at, report, used? }`; `next.mjs` prints the `plan --force` for it (before a check made out of date by the same Submit), `plan` marks it `used` |
| `export/design-data.json`, `export/<screen>.png` | export | the design data and the numbered screen images |
| `inbox/<key>.json` | serve | the result text as the plugin returned it (then ingested) |
| `runs.jsonl` | serve | one line per bridge run: ok, seconds, KB sent and back, per job key / ms / bytes |
| `report.json`, `report.html` | check | as layout.mjs, plus `figma` per screen |

`state.json`:
```
{ version: 2, ds, file, page, source: { html, root, widen, webFonts }, force: [screen], runtime: version, order: [key],
  batches: { [key]: { kind: 'vars' | 'runtime' | 'screens', n?, file, data?, screens, bytes, hash,
                      status: 'pending' | 'done' | 'failed', result?, errors?, fontMissing? } },
  screens: { [id]: { batch, hash, status: 'pending' | 'done' | 'failed' | 'skippedEdited', result?, root?, sig?,
                     edited?, skippedEdited?, extra?, errors?, fontMissing?, unbound?: { [reason]: n } } },
  shots?: { page, clones: { [screen]: clone id }, sizes?: { [screen]: [w, h] }, missing? }   (shots / ingest-shots)
        | { via: 'export', scale: 2, sizes: { [screen]: [w, h] } }                          (serve --shots),
  run: { maxCalls, calls: { useFigma, screenshot, total }, kb, send: [key], sendCalls, stopBefore } }
```

## Figma bridge

Sending a batch through `use_figma` makes a model retype it as the tool's `code`, then retype the result: about 0.8 output tokens per byte (18 Sample A screens: about 140 KB, 110k tokens, 14 minutes). The bridge moves the same files with no model in between: `figma.mjs serve` (`core/figma-bridge.mjs`) serves a queue on `http://localhost:8787` (127.0.0.1 and ::1), and the development plugin in `figma-plugin/` (Figma Desktop) runs each job and posts the result back. What each route needs: the bridge needs Figma Desktop (the web app does not let a plugin reach localhost) but no paid Figma plan, no API key and no token, since it is a development plugin talking to localhost (a localhost-plugin MCP of the same kind runs on a free plan, reported by its users 2026-12-02); the courier (`use_figma`, the official Figma MCP) needs no Figma Desktop but needs a Figma seat that can use that MCP. So the bridge is the main route, and the courier the one for a user who can only open Figma in the browser.

- The plugin runs the script text `use_figma` would run (`vars-NN.js`, `runtime.js`, `batch-NN.js`, top-level `await` and `return`) and sends back the JSON of its return value. Nothing else changes: the loader still checks the runtime version and the data hash and adds the result hash, and each result goes through `ingest` as it arrives (saved first as `inbox/<key>.json`).
- `--send` names the batches: comma-separated keys (`runtime,batch-01`, a bare number is `batch-NN`), `run` (the plan's this-run list) or `pending` (every batch not done). They are sent in plan order. Nothing is sent without `--send` or `--shots`.
- The bridge refuses (403) any request whose `Origin` header is not `null` (the plugin UI iframe): a web page open in the browser cannot read a job or post a result. A `next()` failure (e.g. an unreadable batch file) ends the run; a job the plugin does not ask for within 300 s (the job timeout; e.g. the plugin was closed between two jobs) ends it too.
- **Target file.** A job goes only to a plugin window open in the Figma file named `--file` (the plugin sends `figma.root.name` and a window id with each poll). Before, a batch went to whichever window polled first, so a plugin left open in a second file could receive it.
  - A window in another file gets no job and shows why; the run logs it once.
  - Two windows in files of the target name (for example two new files both named "Untitled") are ambiguous: no job is sent before the first one goes out (the first job waits 3.5 s after the first matching poll, so a second window can show up), and a second window seen during the run stops it. Give the file a unique name.
  - The plugin also refuses a job addressed to another file.
  - `--file` is required the first time a plan is sent. The first run that reaches the plugin records the name in `state.json` (`figmaFile`); `plan` keeps it. Later runs use it and refuse another name, since the plan's state describes that file: use a new `--out` for another file, or `--renamed` when the same file was renamed.
  - A plugin window opened before this change sends no file name and gets no job: close it and run the plugin again.
- `--shots` then exports every built screen frame (`state.json` `done` with a `root`) as PNG at scale 2 with its own bounds (`exportAsync`, `useAbsoluteBounds`) to `shot-<screen>.png`. No clone page, no `get_screenshot`.
- The first failed job (a Figma error, a result `ingest` refuses, a batch `failed`) stops the queue; later jobs are not served. A job served and not answered is served again (the plugin was reloaded).
- Each run appends a line to `runs.jsonl`: ok, seconds, KB sent and back, and per job its key, ms and bytes.
- Exit 0 every job ok, 1 a job failed, 2 usage or no plugin connected within `--wait` seconds (default 300).

Setup, once per machine (R100): `serve` copies `figma-plugin/` to `~/.vuong-design/figma-plugin/` (or `VD_FIGMA_PLUGIN_DIR`), because Figma remembers a development plugin by its manifest path and the installed plugin folder is named after its version. serve prints the path of that manifest alone on a line: Figma Desktop → Plugins → Development → Import plugin from manifest…, paste it (Windows: the "File name" box; macOS: Cmd+Shift+G in the dialog; Linux/GTK: Ctrl+L; the folder starts with a dot, so the dialog hides it otherwise). The code runs the same on Windows, macOS and Linux (`os.homedir()`, `path.join`), but Figma ships Figma Desktop for Windows and macOS only: on Linux the community build figma-linux imports development plugins and runs the bridge (tested 2026-11-30); without a desktop build, use the courier (Figma CLI). On an update serve rewrites the files there (Figma reads them each time the plugin runs) and says so; a changed manifest asks for a new import. The copy's `ui.html` carries its version and the window sends it with every request: the bridge gives no job to a window running other plugin code (it says to close and run the plugin again); a window run from a checkout (`__VDV__`) is accepted. Then, in the target file: Plugins → Development → vuong-design bridge. Leave the plugin window open: it polls the bridge, waits between runs and picks up the next `serve` by itself. The manifest only allows `localhost:8787` (`devAllowedDomains`: Figma refuses an IP there), and the bridge listens on the loopback addresses only.

AI workflow with the bridge:
1. `ds.mjs`, then `figma.mjs plan`. Tell the user which batches and screens will be written and wait for a go-ahead.
2. Ask the user to open the plugin in the target file, then run `figma.mjs serve --out <dir> --file <its name> --send <the agreed batches> [--shots]`. It prints one line per job and a summary.
3. `figma.mjs check --out <dir> [--mutate]`.

## UI sample (`core/sample.mjs`)

Plan 9 (spec `docs/superpowers/specs/2026-12-02-vuong-design-ui-sample-design.md`). `spec-to-html` asks whether the project has a UI sample (a look to copy); `sample.mjs` reads it into numbers, screenshots and documents so the model never has to read the sample's HTML or code. The script measures; the model looks at the screenshots and decides.

```
node PLUGIN/core/sample.mjs --out build/vd-sample --main <source> [--extra <source>]... [--figma-file <name>] [--route bridge|courier] [--shots N]
node PLUGIN/core/sample.mjs --out build/vd-sample --ingest      # courier route: next round
node PLUGIN/core/sample.mjs --out build/vd-sample               # status: each source unchanged | changed
```

- **Sources** (the kind is found from the path or the content; a `.txt` is whatever was pasted, so its content decides: HTML pages, a markup fragment, CSS-looking text, or a plain document):
  - a Figma link (`figma.com/design/<key>/...`), at most one per run;
  - a zip (unpacked into `<out>/sample/<id>/src`, read as a folder);
  - a folder of code: pages (`.html`, up to 6) are measured, theme files (`.css`/`.scss`/`.less`, `tailwind.config.*`, `theme.*`, up to 40) are read as text only (never imported or run; no build, no `npm install`), documents (`.md`) are copied, root images are shots;
  - an `.html` file; a `.txt` with one or several pasted pages; a document (`.md`, a design-system document); an image.
- **Output** in `<out>/sample/`: `sample.json` (sources with role `main` / `extra`, `stats`, `shots`, `docs`, `fonts` with `inFigma`, `notes`, `status`), `<id>/stats.json` (top 16 rows of text colours, fills, strokes, fonts, type scale, radii, gaps, paddings, shadows, tracking, screen widths), `<id>/shot-NN.png`, `<id>/doc-NN.md`. The `<id>` is the first 8 characters of the SHA-1 of the content (the Figma file key for Figma), never the file name, so the same content is not read twice (`reused`; a Figma source cannot be checked). stdout is 15 lines at most; the last is the `sample.json` path. Exit 0 ok, 1 a read failed, 2 usage. A font Figma does not have (by `core/font-map.mjs`) prints as `font not in Figma: <family>`; icon fonts (Material Symbols) are left out of the font table.
- **HTML and zip** run in local Chromium with JS on (a Tailwind CDN page draws nothing without it), at 390 and 1280 px. The network is limited to `cdn.tailwindcss.com`, `fonts.googleapis.com` and `fonts.gstatic.com` (plus `file:` and `data:`); any other request is blocked and listed in the source's notes. A WebSocket is answered inside Playwright and closed, never connected (`routeWebSocket`; a Playwright older than 1.48 lacks it, and the page is then not rendered at all), and its origin is listed the same way; service workers are blocked; WebRTC is removed from the page before its scripts run and Chromium starts with `--force-webrtc-ip-handling-policy=disable_non_proxied_udp`, so no STUN / TURN packet leaves. Chromium for samples also starts with `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE <each allowed host>` (built from the allowlist) and `--dns-prefetch-disable`: no other name or IP is resolved, so `dns-prefetch` / `preconnect` links and DNS names cannot carry data out. Zip safety: the whole zip is refused, nothing written, when an entry has an absolute name, a drive letter, a `..` segment or is a symlink, or when it holds more than 2000 files or 200 MB unpacked; only stored and deflated entries are read.
- **Figma, route bridge** (default, needs `--figma-file <name of the open file>` and Figma Desktop with the plugin of [Figma bridge](#figma-bridge) open in that file): one bridge run. The Figma file is only read, never written. One job (`sampleStatsPayload`) walks every page that has children on one shared 8 s budget and returns the statistics plus at most 12 screen candidates (id, page, size; no names); a page job runs only for a page that job did not reach (a note says how many went to this second round; it returns that page's screen candidates too), then a PNG of up to 3 picked screens from all candidates (the biggest frames, skipping pages named like component / cover / archive; none found: a note). The old files of the source are replaced only when the whole run succeeded. Every result is checked by its hash; a failed job stops the run and is named.
- **Figma, route courier** (`--route courier`, no Figma Desktop needed; read-only like the bridge, so it does not use the carrier of `figma.mjs`): round 1 writes `figma/sample.js`; the printed line names `figma/courier.txt`, the pairs (script -> result file) for the `vd-figma-courier` agent, which sends each with `use_figma` by retyping and saves the result verbatim (no upload, no download, nothing written into the Figma file). Run `--ingest` again: it reads `sample.json`, and only when pages were left it writes `page-NN.js` and reads `page-NN.json`; then it prints one `get_screenshot nodeId <id> -> <path>` line per screen; `get_screenshot` returns a URL, downloaded from Figma only with `curl -f -L -o <path> "<url>"`, and a last `--ingest` finishes the source. A missing, changed (hash) or non-PNG file is named.

Measured 2026-12-02 (local Chromium; Figma: one file of 13,549 nodes). Each line is what it measured; the numbers are not summed:

| What | Measured |
|---|---|
| zip sample (2 pages + 1 design-system document) | 8.0 s |
| `.txt` with the same pages pasted (`code.txt`) | 6.8 s; 533 nodes, the same stats as the zip |
| `use_figma` page jobs (time in Figma) | 0.8 s + 5.8 s |
| single read-only job (time in Figma) | 6.7 s |
| courier, single job: one round | 55.1 s, 61.6k subagent tokens (the agent reads the script whole) |
| courier: 3 `get_screenshot` shots + download | about 14 s (13.7 s and 14.3 s in two runs) |
| courier, the earlier two-round form | 174.4 s whole run |
| bridge: single read-only job + 3 shots | 8.6 s from plugin connect to done (14.6 s whole run, incl. 6.0 s waiting for the plugin to connect); stats identical to the courier run |

The Figma node counts of the bridge and `use_figma` can differ because `use_figma` skips hidden children of instances. Before the icon font was left out, Material Symbols showed up in the HTML font table (154 characters).

## IDs

Plan 6 (spec `docs/superpowers/specs/2026-11-30-vuong-design-ids-design.md`). Every node of every screen gets an ID that stays when the HTML changes, goes into Figma (layer name and plugin data) and into `design-data.json`, so a document, the Figma file and the code can name the same node.

```
layout → ds → cmp → ids → figma plan → send → (plan → send the ids batch) → shots + scan → check → export
                     ▲                                                         │
                     └────────── nodes added, copied, deleted, moved by hand ◄─┘
```

Numbers below: the 20-screen corpus (`ir.json`, 2420 nodes; no components). Figma numbers come from `test/fake-figma.mjs` with the real runtime and a synthetic readback, not from real Figma.

**Format** (`core/ids-format.mjs`). `<screen>-<section>-<NN>`: section codes are 2 capital letters, unique in the screen; numbers have 2 digits (3 above 99). Layout nodes take `<screen>-<section>-L<NN>`, the screen root is `<screen>`, a section root `<screen>-<section>`, a component `C-<name>` and its nodes `C-<name>-<NN>`. A screen code starting with a digit gets `S` in front; two screens with the same code after cleaning stop the step with an error and nothing is written. An ID is issued once in the components ledger: a component never takes another component's node ID (`col-12` becomes `C-col-12-2` when `C-col` has a 12th node; a node number skips an ID a component holds), and export checks it. Sections: every child of the screen root is a section root; a plain frame (not an instance, no background, border or shadow of its own) that wraps a single frame is skipped one level down (corpus: 44 sections, 5 such wrappers). A list (`core/ids-infer.mjs`) gives IDs to its template only; the copies carry the template's ID and an index (`[3]`, nested `[3.2]`). A list of 1 or 0 rows in the mockup is not guessed: the review page marks it. A frame code that starts with a contract prefix (the prefixes in the `$defs` of `schemas/ids.v1.schema.json`, any case) is refused by the ids step.

**Ledger** (`core/ids.mjs`, `core/ids-ledger.mjs`). `ids.mjs --project` writes `<ids>/<screen>.json` per screen and `<ids>/_components.json` (one node per line, sorted by ID), and `<out>/ids-report.json`. Each series only counts up: a deleted ID is never given again, an official ID never changes. A run on unchanged input rewrites no byte. Nodes whose match is unclear wait in `pending`, without an ID, for the review page.
- Corpus: 1781 IDs (20 screen roots, 914 content, 847 layout), 639 nodes only in list copies, 62 lists (55 at level 1, 7 at level 2). Ledger 502 644 B, about 282 B per entry.
- Time: `ids.mjs` 0.15-0.17 s (CLI, node start-up included; in process 107 ms the first run, 116 ms the rerun). The second run: 0 of 21 files written.
- One text node inserted in a section of every screen: 20 new IDs, 0 unclear, every other ID kept. The first text of every screen changed: 0 new IDs.
- A picture rewritten from `<img>` to an inline `<svg>` (same parent, class, kid count and place) keeps its ID: for matching, tag `svg` counts as `img` and the inline svg's `@svg` text as none. When an official ID and a proposed one (never official) fit a node equally, the official one wins and nothing is asked (vuong-travel, 2026-12-01: 92 pictures moved from `<img src="data:image/svg+xml...">` to `<svg>` were 93 questions; after the change they keep their IDs).

**Review page** (`answer.mjs --project --ids`, `core/ids-page.mjs`). Served on 127.0.0.1 only (a page opened as a file cannot save). Per screen, over the picture of the screen (see the second design below): rename section codes, confirm or drop lists, mark a list template, answer unclear matches (an old ID or a new one), confirm IDs gone from the HTML, and apart from them IDs deleted in Figma, keep or skip nodes added by hand, and pick which of two copies keeps an ID. "Not in Figma yet" lists the IDs of nodes the HTML has and the scanned screen lacks (the HTML changed on a screen kept as edited by hand); they are not deleted, `figma.mjs plan --force <screen>` builds them. An ID marked deleted in Figma holds its HTML node while the screen in Figma is the one it was deleted from; once the screen is built again from the HTML (`--force`), the rebuilt node gets a new ID (the deleted one is never given again), and a scan counts a built node without an ID as added until then, so export never goes out without it. Without a project: `answer.mjs --ids --out <ds> --ids-dir <ledger> [--figma <figma out>]` (default: the figma folder of the last ids run), so the ids step it runs again after a list answer reads the hand files. Submit writes the ledger (the old file kept as `.bak`) and makes every ID of that screen official.

**Review page, second design** (spec `docs/superpowers/specs/2026-11-30-vuong-design-ids-review-page-design.md`). Same server and Submit rules as above; what changed is what the reader sees.
- **Needs your decision** comes first: one box with every question of every screen (unclear matches, IDs gone from the HTML or deleted in Figma, nodes added or copied by hand, two copies of one ID) and the components group, each with its answer buttons and a "Show on image" button. A screen with nothing to decide says so. The count in the title is the number of open questions.
- **Screen image** per screen: the Figma shot (with the boxes of the IR, or of the last scan when the screen was edited by hand in Figma), else the ds picture (`screen-<id>.png`, written by ds), else a sketch of the sections. Lists are tinted, a box shows its ID on hover, **Show ID labels** puts the labels on every box, and **Another repeated part? Click it on the image** marks a list template by clicking its box (or pick it in the list under it).
- **List switches** (one per list, on the side of the image) say what a list does: on = all rows share the template's ID and are numbered `[1] [2]`; off = the first row keeps the ID and the others get IDs of their own. A switch can be changed back at any time, also after Submit (the choice is the `loops` state of the screen in the ledger). Turning a split list back on retires the rows' own IDs (they are kept in the ledger and never given again); the page says how many, and how many are already in Figma, in the card and in a confirm before Submit.
- **Preview** (`POST /ids/check`): after a change the page asks the server what Submit would do, the ids step runs in memory and nothing is written, and shows new / retired counts, the IDs on the boxes and the card texts.
- **Details** keeps what is for codes: section codes (rename), "Not in Figma yet", the last scan, node paths and Figma ids. Nothing outside Details shows a node path or a Figma node id.
- **Retire all gone** (in the bar, shown only when there is one): chooses "Retire" on every unanswered "Gone from the HTML" card of the screens and the components (never a node added by hand, never a card already answered); nothing is saved until Submit.
- **Submit** per screen, **Submit components**, or **Submit all**. Answers not yet submitted on the other screens stay in the browser (session storage) and come back, with the message "Unsaved answers on ...", if the page is reloaded.
- Server routes added: `GET /ids/shot/<code>.png` (the picture above), `POST /ids/check` returns a `preview`.
- **Decision pages** (plan 8, spec `docs/superpowers/specs/2026-12-01-vuong-design-decision-pages-design.md`). Every question sits inside its screen's section, just under the screen's title; the box at the top is a table of contents (per screen "N question(s) not answered" or "all answered", with "Go to"; the components group keeps its cards there). A question is a card with radio choices, each with a line saying what it does, and the state "Not answered" or "Answered: <choice>". Where no answer means the ID waits (unclear match, gone from the HTML, deleted in Figma, picking one of two copies, components) the card has "Decide later: the ID waits"; nodes added or copied by hand have no such choice (no answer keeps the node). A hand-added node that was deleted in Figma has its own card, "Deleted in Figma", with the choices "Retire its ID: the node is gone for good; the ID is never given again" and "Keep it waiting: I will put the node back in Figma" (for a node removed by a rebuild from the HTML the card says so, and the second reads "Keep it waiting: the ID stays for a node I add again by hand in Figma"). Each screen's title shows "N to answer" or "Nothing left". Submit never skips a question unasked: if the Submit's scope has cards with no choice, a box lists them per screen and offers "Submit the answered ones anyway" or "Go back" (saves nothing). After Submit the page says, from the `/ids/save` reply (`open` = open questions per screen and for components, over the whole ledger; `next` = the next step of the project), which screens still have open questions, or "All answered. Next: ..." with the command. `next.mjs` does not pass the ids step while hand edits found by the last scan wait for an answer (`export.mjs handWaiting`, the check export uses too), so a hand-added node deleted in Figma stops it there.
- Measured on the 20-screen corpus (1781 IDs, the same one as above; copy of the ledger and ds output in a temp folder, no hand files, answer server started in process, median of 5 runs, `fetch` over 127.0.0.1): `GET /ids` 70.7 ms (60.2-120.9), page 976 252 B; `POST /ids/check` dropping one list (`L01-PB-L25`) 100.3 ms (84.3-143.4), reply 70 440 B. The preview itself (`previewIds`, no HTTP) dropping the same list: 67.7 ms (45.8-105.5, 5 runs, measured with `previewIds` alone).
- Measured again after plan 8 (same corpus, same copy of the ledger and ds output, no hand files and no project file, so `next` was null; answer server started in process, 5 runs after 2 warm-up requests, `fetch` over 127.0.0.1, the old code taken from commit b3341b9 in a temp folder and measured in the same session): `GET /ids` 68.0 ms (61.1-72.3), page 983 344 B (old code 66.1 ms, 60.8-110.5, 976 377 B); `POST /ids/save` with no answers 63.4 ms (53.7-65.6), reply 75 B (old code 24.6 ms, 24.3-43.5, reply 26 B). The extra 38.8 ms of the save is the new work of the reply (the ledger and hand files read again, then `openQuestions`; the ids step did not run again, as the save had no list answer); the cost of `nextSteps` (project with a Figma out folder) is not in these numbers, `next.mjs` alone takes 94-172 ms per call on this corpus (see its header). With `open` and `next` both worked out (a copy of the 5-screen real-run project above, with its Figma out folder; 5 runs after 2 warm-ups, node `fetch` over 127.0.0.1): `POST /ids/save` median 10.4 ms (9.4-16.9), reply 430 B; `GET /ids` 10.9 ms (7.8-11.8), page 100 429 B.

**ids batch** (`core/figma-ids.mjs`). `figma.mjs plan --ids <ledger>` puts the official IDs of the built screens in `ids-NN.js` batches (at most 50 000 B with the estimated result). The batch finds each node by its Figma node id and writes plugin data `vid` (the ID) and `vi` (the list index), and the ID in front of the layer name (`ABC1002-IN-01 field`, `ABC1002-LS-02 [3] row`), so Dev Mode shows it without the plugin. Screen batches, their hashes and the runtime do not change: a screen is never rebuilt for its IDs. The runtime's anti-overwrite signature reads only plugin data `id` (`figma-runtime.js`), so an ids batch never changes `sig`. A new file needs plan, send, plan again: the Figma node ids exist only once the screen batches are ingested. Only screens whose IDs changed go again.
- Corpus: 2420 nodes in 1 call (`ids-01` 37 346 B, result 1 081 B). With 30 % of the nodes inside instances (synthetic fids): 2 calls.

**Scan of hand edits.** The scan rides in the shots call (`shots.js`; the bridge: `serve --shots` or `--scan` sends it as `scan-NN` code jobs). It reads the screens whose IDs are written: nodes added (no `vid`), copied (two nodes with one `vid`), deleted, moved. One call carries every screen: a screen whose structure hash (node types, IDs, nesting and boxes rounded to 1 px, relative to the screen frame) equals its plugin data `vscan` answers `same` in a few bytes, so a node only resized or moved by hand is scanned again and export gets its current box; the others are returned while the result stays within the call's 50 000 B, and the rest come back `later` (no `vscan` written). Calls are never planned from node counts: the ingest plans `scan-02.js`… for exactly the `later` screens (`serve` sends them in the same run), so the number of calls grows only with what changed. `ingest-shots` / `ingest-scan` write `hand-<screen>.json`; the ids step turns it into proposed IDs (a row added to a list joins the list's copies), deleted IDs and new parents, all reviewed on the page, then the next ids batch writes them. A screen over one call is reported (`tooBig`), not scanned.
- Corpus, first scan of 20 screens: `shots.js` 4 641 B, its result 44 022 B (10 screens scanned, 10 `later`), then 1 follow-up `scan-02` (2 847 B, result 45 181 B, 10 screens): 1 extra call. Nothing changed: 1 call, result 1 697 B (scan part 966 B, 20 `same`; the shots clones move no screen node), 0 extra. One screen edited by hand: 1 call, result 6 070 B, 0 extra.
- Synthetic 20 screens × 125 nodes: 90.7 KB on the first scan. One screen of 3 000 nodes: result 97 B (`tooBig`).

**Export** (`export.mjs --project`, `core/export.mjs`). Writes `<figma out>/figma/export/design-data.json` (checked against `schemas/design-data.v1.schema.json` with `core/schema-check.mjs` before it is written) and per screen with a shot `<screen>.png`: the 2x shot with a label `<section>-<NN>` at the top-left of every content node, at the template of a list only, ≥ 12 px high at 900 px wide, never overlapping (a moved label gets a leader line). A screen whose labels do not fit gets one more image per section (`<screen>.<section>[.<k>].png`). No Figma call: Chromium draws the labels. A screen edited by hand takes its boxes, parents and Figma ids from its last scan (`source: scan`). Export refuses, with the step to run, while IDs wait for review, a scan found edits the ledger lacks, a screen is not built, or official IDs are not written to Figma yet. It warns when a screen edited by hand has no scan since the shot. It refuses CSS variables that are not in `tokens.json` (`next.mjs` reports the same as a blocker of kind `vars`), writes `export/tokens.json` (`ds.file = "tokens.json"`), and adds `tol` (and `copies[k].tol` on list copies) to a node from an approved figma-stage allowlist entry at width A whose fingerprint still matches (`--allowlist`, project default `allowlist`).
- Corpus: 20 screens, 1781 IDs, 62 lists, `design-data.json` 497.4 KB; 94-132 ms in process (`--no-images`), 0.25-0.28 s CLI.
- Images (synthetic 2x shots, 2560 × 1600): 210 ms per screen on average, 912 labels, no screen split.

**Schemas** (`schemas/` at the repo root): `design-data.v1.schema.json` (what export writes). It is the only source of screens and fields: they are born in the mockup, so there is no separate schema for screens read from documents. Optional contract fields (`scr`, `req` on a screen, `field` on a node) link screens and fields to REQ and API IDs; export does not write them yet. The contract schemas of the other plugins live in the same folder; see `docs/contracts.md`. Closed for the writer; an optional field may be added within v1 by changing the schema and the exporter together; readers ignore unknown fields; a change of meaning bumps `schemaVersion`.
