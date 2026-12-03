---
name: spec-to-html
description: Use when a UI spec (screens, states, components) must become one static HTML file for the vuong-design pipeline (layout, ds, Figma). Writes HTML that follows the vd-html v1 profile, checks it with core/lint.mjs (at most 3 rounds, no model in the check), then runs layout.mjs. Not for turning existing outside HTML into the profile (that is a later normalize step). When a plan or design doc says to build the UI with vuong-design, invoke this skill at that step (the plan names the skill, it does not copy its steps) and do not write your own HTML build script outside it.
---

# spec-to-html: spec -> one vd-html v1 file

Input: the spec path, optionally the project's `tokens.css` (for an app of a shared design system, the hub's
`<hub>/tokens.css`, so its CSS variables have the hub's names), and optionally UI samples (step 0). Output: one HTML file that follows `PLUGIN/PROFILE.md`.
`PLUGIN=${CLAUDE_PLUGIN_ROOT}`. Pass paths between steps, never HTML bodies.

## Model

Deciding tokens and the layout of each screen takes design judgement. Writing the HTML of a clear spec can be done by
Sonnet, because lint checks the result mechanically. Do not read `lint.json` into context; read only lint's stdout.

## Playwright

`lint.mjs` and `layout.mjs` open a browser through Playwright and find it themselves (the project, npm's global
folder, npm's npx cache). Never install Playwright into the user's project or plan a step for it. If a script says it is
missing, the fix is `npx playwright install chromium`, once per machine; if that cannot run, ask the user.

## Steps

0. UI samples. Ask the user whether there is a UI sample to follow and which one is the main one: a Figma link, an
   HTML file, a text file with pasted HTML or CSS (a `.txt` is whatever was pasted; the script finds out which), a
   code folder, a zip, a design-system document, an image. Say that `build/vd-sample` will hold the sample's
   documents and screenshots and must not be committed. Called from a plan: use the sample the plan names; none named,
   skip this step.
   - `build/vd-sample/sample/sample.json` exists: run `node PLUGIN/core/sample.mjs --out build/vd-sample` (prints
     unchanged / changed per source; a Figma source cannot be checked) and ask "use the old sample?".
   - Read: `node PLUGIN/core/sample.mjs --out build/vd-sample --main <src> [--extra <src>]... [--figma-file <name>]`
     (browser: run outside a sandbox). One Figma source per run. Exit 1: a read failed, the line names it; exit 2: usage.
   - A Figma source needs Figma Desktop with the bridge plugin open in `--figma-file`. Without Figma Desktop use
     `--route courier`: run the printed `then run again: ... --ingest` line after each round; the agent
     `vd-figma-courier` sends the pairs listed in the `courier.txt` the output names, with the `fileKey` printed (by
     retyping; reading only, nothing is written into the sample file);
     the images come from `get_screenshot`: it returns a URL; download it from Figma only with
     `curl -f -L -o <path> "<url>"` to the path printed.
   - Read only: stdout, `sample.json`, the sources' `stats.json`, their `doc-NN.md`, and the `shot-NN.png` of the main
     source (the extra ones when needed). Never read the sample's HTML or code.
1. Tokens. Read `PLUGIN/DESIGN.md` first (design direction; the project's own design system or brand wins over it).
   Write the direction sentence and the token table as a CSS comment above `:root`.
   - With a UI sample (step 0): the sample is the project's design system and stands above `DESIGN.md` (except its
     principles 3-6, which are about structure). A given `tokens.css` still wins. A design-system document of the
     sample (YAML tokens) beats the measured numbers where they agree. Look at the main source's shots for the idea,
     take values from `stats.json`. Take only the look (colours, type, spacing, radii, shadows, the design idea); never
     the sample's layout, components or screens — structure comes from the spec. The token table gets a column "source" (main / extra / added for spec). Add
     deviations from the sample as comment lines: a font not in Figma (the replacement from `core/font-map.mjs`), a style
     PROFILE forbids and what replaces it, main vs extra conflicts (main wins). A dark palette is only noted (dark pages
     are `themes` in `vd-project.json`).
   - `tokens.css` given: use it as is, in the `:root` block. Do not invent tokens. An app whose project has `shared`
     takes the hub's `tokens.css` (the shared tokens) and adds only what the spec needs beyond it, with the same
     prefixes; a value it wants different is kept under the hub's variable name and decided on the shared review page.
   - None: decide the tokens first, as a short table (color roles, space scale 4/8/12/16/20/24/32, radii, font sizes with
     integer line-heights, shadows), then write them as `--color-*`, `--space-*`, `--radius-*`, `--font-*`, `--size-*`,
     `--shadow-*`.
2. Copy `PLUGIN/templates/starter.html` to the target path. Keep its structure (one `.frame[data-vd-widen]` per screen,
   a `[data-vd-screen]` inside) and reuse its components (`<!-- vd:component name -->`) instead of re-inventing them:
   progress bars, centred text, equal columns, segmented controls, switches, fields, dropdowns, dialogs, key-value rows,
   table rows, a side panel (drawer) and a drawn status dot are there, each already proven to pass layout. They are
   structure only: take their layout, give them the look of the direction from step 1.
   When the screens share a shell (nav, top bar) or there are many of them, write a small generator script and keep it
   in the project (e.g. `src/`, next to the HTML), never only in a temp folder: the next change starts from it.
3. Write the screens, one per state (tab, modal, sheet, step), with `data-vd-screen` ids taken from the spec's screen
   codes. Remove the sample screens. Hard rules, all from PROFILE.md:
   - every color, space, radius and font size is `var(--...)`; no `var()` inside a function or with a fallback
   - flex only; stretching items use `flex: 1` / `align-self: stretch` / `width: 100%`; text blocks next to icons get
     `min-width: 0; flex: 1`; do not rely on flex-shrink; absolute only for overlays (FAB, badge, bottom bar)
   - images as `data:` URIs, icons as inline SVG or `<symbol>` + `<use href="#id">`, only Figma fonts
   - no symbol glyph in text (● ▲ ✓, emoji): draw a shape or an svg icon next to the text in a flex row (W21)
   - one meaning per class name: never define the same `.class` twice for two things (W22)
   - none of: outline, filter, backdrop-filter, blend modes, mask, text-shadow, line-clamp, per-side border colors,
     transform (except rotating an icon), `vw`/`vh`, scripts, iframes
   - a wrapping row must break at the same items at width A and A + 120 px
   - size containers with token padding, not a fixed `height` + centring; where a fixed height is the design (app bar,
     nav, button, input), make `(height - content) / 2` a multiple of 4
   - an overlay that spills out of its parent (dropdown, popover, snackbar) is the last child of the screen with
     explicit offsets, never nested in the field it belongs to (Figma has no z-index)
   - truncation ("…"): write the shortened text with "…" so it fits one line at width A; never text-overflow, nowrap
     or line-clamp; never silently wrap instead
   - no `flex-grow` other than 1 (proportions = fixed px or absolute %), no `max-width` on a filling element (fixed
     width instead), `box-sizing: border-box` with `width: 100%`
   - no icon inside a line of text, no `text-align: justify`, no `<sub>`/`<sup>` (Unicode ₀₁₂₃ instead)
   - wrapped text in a column flex is stretched (`align-self: stretch`) and centred with `text-align`, never hugging
   - no space-evenly/around and no rows of empty `flex: 1` spacers: use `space-between`
   - proportional bars/markers: `left: 0; width: NN%` only; tell the user when the spec needs a % offset (range bar,
     marker), it is a known pipeline gap
   - no `aspect-ratio` or %-padding on a stretching element: give images a fixed px height
   - content must end inside the screen (trim long text/lists); nothing cut by the screen bottom
   - no `%` width/height except 100% on in-flow elements; a progress fill or chart bar is `position:absolute; left:0;
     top:0; bottom:0; width:NN%` inside a `position:relative` track

   Pilot: when the direction is new (no `tokens.css` or design system given), write one representative screen first,
   run the lint loop on it, give the user the HTML path and wait for approval of the direction before writing the rest.
4. Lint loop (at most 3 rounds):
   `node PLUGIN/core/lint.mjs --html <file> --out <dir> --log <runs.jsonl>`
   Fix exactly the findings it prints (stdout is at most 15 lines; the code table is in PROFILE.md) and run it again.
   If errors remain after 3 rounds, stop and tell the user which codes are left. Do not weaken a rule, add
   `--no-lint`, or edit lint to get past it. Warnings are fixed if cheap, otherwise reported.
5. When lint reports 0 errors: `node PLUGIN/core/layout.mjs --html <file> --out <dir>` (no `--root`; the lint gate runs
   again). If a screen fails, run `node PLUGIN/core/diagnose.mjs --out <dir>` and read only its lines (never
   report.json / ir.json). A root at width B means something changes when widened: fix it if a PROFILE.md rule covers
   it, then rerun layout once. Approvals and crops alone are pipeline-side: report them, do not chase pixels.
6. Log the session cost: `node PLUGIN/core/session-log.mjs --log <dir>/runs.jsonl` (reads this session's transcript,
   appends one line with model, output tokens and minutes).

## Done

The file lints with 0 errors (warnings listed), the review of `DESIGN.md` item 7 is done (no screenshots; its lint
re-run does not count toward the 3 rounds), layout ran, and the answer names the HTML path, the lint line, the layout
line (plus diagnose lines for a failing screen) and the hand-over note (naming the UI sample used, if any). Nothing else is pasted into the conversation.

Next: the design system and Figma are the `design-pipeline` skill (a `vd-project.json` whose `html` is this file, then
`core/next.mjs`). Offer it; do not start it unasked.
