---
name: design-pipeline
description: Use when the user wants to take a static HTML page (or a vuong-design project) through the vuong-design pipeline - design system, normalisation questions, approvals, components, IDs, Figma, design-data export - or asks what to run next, how to continue, or why a step fails. Drives the steps with core/next.mjs and a vd-project.json; never edits rules or allowlist files by hand. For writing the HTML from a spec, use spec-to-html first. When a plan or design doc says to use vuong-design, invoke this skill at that step instead of copying its steps into the plan.
---

# design-pipeline: HTML -> design system -> Figma, one step at a time

`PLUGIN=${CLAUDE_PLUGIN_ROOT}`. Scripts make every decision about state; your job is to run them, tell the user plainly
what each result means, and hand over the choices that are theirs. Do not read `report.json`, `questions.json`,
`lint.json` or batch files into context: read the scripts' stdout, and open a file only for the one item you need.

## 1. Project file

Find `vd-project.json` in the project (it is usually next to `vd-rules.json`). If there is none, create it with the user:
- `html`: the source page. If the user has only a spec, use the `spec-to-html` skill first.
- `out`: the ds output folder, e.g. `build/vd-ds`.
- `rules` and `allowlist` (e.g. `vd-rules.json`, `vd-allowlist.json`), even before those files exist.
- `root` and `widen`: only when the page does not follow the input profile (no `[data-vd-screen]`). Ask the user which
  element is one screen, or find it in the HTML.
- `components`: `"vd-components.json"`, even before the file exists. Without the key next.mjs still stops at the
  components step before Figma; `false` only when the user wants the screens in Figma without components.
- `figma`: `{ "out": "build/vd-figma", "file": "<Figma file name>" }`, once the user wants Figma.
- `shared` and `app`: only when several apps share one design system (a hub folder, e.g. `"shared": "../ds-shared"`,
  and this app's short code, e.g. `"app": "A2"`: a letter then letters or digits, at most 8, not a contract ID prefix
  such as `AC` or `TC`). Without `shared` nothing changes. The first app's review page creates the hub; never write
  files in the hub yourself.
- `themes`: `{ "Dark": "<dark page>.html" }` when the same screens exist in another theme (a page with its own `:root`
  colours). Each becomes a mode of the Figma Role collection; the user switches a page or frame to it in Figma. Never
  ask the user to type theme colours into Figma by hand.

- **Figma as the input** (the user's screens are already in Figma): create `source` instead of `html`:
  `{ "kind": "figma", "file": "<Figma file name>", "link": "<figma.com/design URL>" }` (`page`, `screens`, `route` optional).
  next.mjs then starts with `source.mjs`: run what it prints (bridge: the user runs "vuong-design bridge" in Figma
  Desktop). Without Desktop set `"route": "courier"` in `source`: source.mjs then prints rounds for the `vd-figma-courier`
  agent (carrier; the last one sends `src-clean.js`) and next.mjs prints `--ingest` between them. Give the agent the fileKey (from `source.link`) and a sessionId (`create_session` on that fileKey), as for the build step below. It only reads Figma (the courier route leaves
  only the invisible runner in the file). Run it again when the user changed
  the Figma screens. Then ds, components and ids as below; the Figma build steps wait for part 2 (next.mjs says so).
  Never edit rules or allowlist files by hand here either.

All keys are listed in `PLUGIN/README.md` under "Project file". Paths are relative to the project file.

## 2. The loop

Run `node PLUGIN/core/next.mjs --project <vd-project.json>`. It lists the steps done (`[x]`) and prints the next one
with its command. Run that command, then run next.mjs again. Stop when it prints `all done`, and say where the user stands
after each step in one or two sentences.

What each step needs from you:

- **ds** (`ds.mjs --project`): about 10 s per screen. Run it in the background when there are many screens. Steps that
  open a browser need Playwright. The scripts find it themselves (the project, npm's global folder, npm's npx
  cache); never install it into the user's project. When a script says it is missing, the fix is one command per
  machine, `npx playwright install chromium`; if that cannot run, ask the user. If the lint gate stops the run, fix the HTML (the errors are in its stdout).
- **questions** (`answer.mjs --project`): the user answers in the browser and presses Submit. Start it in the
  background, tell the user the URL it prints, and wait for them to say they are done. Then stop the server and run ds again.
- **approve** (`approve.mjs --project`): the same, for findings the user judges fine. Explain the page in one line:
  - tick what is fine, then Submit;
  - "show only items left to approve" hides the rest;
  - "Tick every mismatch caused by the rules" covers the expected ones.

  Never approve on the user's behalf and never write the allowlist yourself.
- **Nothing to approve** (next.mjs prints no command): a layout error the plugin cannot explain is a plugin bug, so
  report it with the screen and node. A data finding or an unchecked node means the HTML must change. Read
  `report.html` for that one screen only.
- **shared** (only with `shared` in the project; plan 14): `shared.mjs --project` compares this app's design system
  with the hub (same / new / different, nothing written to the hub; milliseconds). Then `answer.mjs --project <p>
  --shared` opens the review page: the user chooses per item (Same: "Use the shared one" by default; New: "Keep it
  private to this app" by default or "Add it to the shared design system"; Different: no default, keep it private (name
  with the app prefix) or "Change the shared one", with the screens of every app it touches listed before Submit). Start it in the background, give the user the URL, wait.
  Submit writes the hub and the choices; it does not rewrite `shared.json`, so next.mjs then asks for ds and / or
  shared.mjs again. The step waits for one Submit (the defaults are enough when nothing is to decide). A page or Submit
  that says "the shared design system changed (last change by <app>): run ds of this app again, then node
  core/next.mjs": stop the server and do exactly that. When another app changed something this app uses,
  next.mjs asks for ds again ("the shared design system changed (by A2)"); an app none of whose items changed goes on.
  Never decide an item for the user.
- **components** (`cmp.mjs --project`): no browser, quick. It must come before the first Figma send (next.mjs and
  `figma.mjs plan` enforce it). Without a declarations file next.mjs then prints `answer.mjs --project --components`:
  start it in the background and give the user the URL it prints (the chooser page). Tell them in one message how many
  classes there are, how many are recommended (ticked) and the buttons (Check counts what the choice builds, Submit
  saves it and builds the components). Never hand the user a file to decide on, never write or copy
  `vd-components.json` yourself. After Submit: stop the server.
- **Pages are opened only through their server** (answer.mjs, approve.mjs). Never open `components.html`,
  `design-system.html` or `report.html` as a file (xdg-open, file://): a page opened as a file cannot save, and shows a
  red bar saying so.
- **states** (`answer.mjs --project --states`): start it in the background; it opens the component preview at its
  states form. Tell the user in one message: how many proposed states and variants, which components, how many are
  below WCAG contrast, the URL, and the two buttons (Approve / Do not draw them). Never write the states section
  yourself. After Submit: stop the server, run cmp again.
- **ids** (`ids.mjs --project`): no browser, under a second. It gives every node a stable ID (`ABC1002-IN-01`) in the
  ledger folder (`ids` key, default `<project folder>/ids`). It runs again whenever the HTML, the components or a Figma
  scan changed something; IDs already given are kept. Then next.mjs prints `answer.mjs --project --ids`: start it in
  the background and give the user the URL. Tell them in one message how many IDs wait (proposed, unclear matches, gone
  from the HTML, nodes added by hand in Figma): the page opens on a "Needs your decision" box with that number, then
  per screen the image with the lists tinted. Tell them what Submit does (every ID of that screen becomes official; only
  official IDs go to Figma; Submit per screen, Submit components or Submit all), that a list switch (rows share one ID,
  or each row has its own) can be changed back later, also after Submit, and that turning a split list back on retires
  the rows' own IDs (the page says how many and asks to confirm). Tell them every question is a card with radio choices
  ("Not answered" until chosen; "Decide later: the ID waits" where an ID can wait), that Submit reports the questions
  not answered (they can submit the answered ones anyway or go back), and that a node added by hand and later deleted
  in Figma shows as "Deleted in Figma"; next.mjs stays at this step until those hand edits are answered. Never write or
  edit a ledger file yourself. After Submit: stop the server.
- Never run a `figma.mjs` step that next.mjs has not printed yet: its gates are the order.
- **figma-plan**: run it, and give the user the estimate it prints (calls, KB).
- **figma-send / figma-shots**: these write to the user's Figma file.
  - Before the first send, confirm the file and which batches: the user names them; never widen a test into a full run.
  - With Figma Desktop, use the bridge:
    - Once per machine: `serve` copies the plugin to `~/.vuong-design/figma-plugin/` and prints its manifest path;
      give the user that path to import (Plugins > Development > Import plugin from manifest). On Linux, the
      community desktop build figma-linux imports development plugins and runs the bridge (tested 2026-11-30). Ask the
      user which Figma app they have before choosing the courier; never assume the bridge cannot run.
    - Then open the file and run "vuong-design bridge", leaving it open.
    - Then run the `serve` command next.mjs prints.
  - Without Desktop, use the `vd-figma-courier` agent (set `"route": "courier"` under `figma` in vd-project.json
    first, so next.mjs plans bigger batches; plan again if it was planned for the bridge): give it the fileKey, sessionId, the figma folder, a results
    folder and the keys in order; it uploads each `<key>.png` and sends only `<key>.run.js` (carrier, no retyping),
    then run `figma.mjs ingest` on each result (`.json` or `.png`). Give it every wave plan printed, up to the last
    (`layout`), also when the user picked only some screen batches. After the last ingest run `figma.mjs left --out <dir>`:
    exit 1 names the jobs still to send (layout, ids); send them before saying the run is done. It costs a few model
    tokens per batch, so say so first. See "Figma bridge" and "Figma CLI" in the README.
- **figma-ids**: the official IDs go to Figma in an ids batch (layer names get the ID in front, plugin data `vid`; no
  screen is rebuilt). A new file needs plan → send → plan again: the batch needs the Figma node ids of the built
  screens. next.mjs prints the second plan, then `serve --send pending --scan`. It writes to the user's file: same
  confirmation as figma-send.
- **figma-scan** (`serve --scan`): reads the screens for nodes added, copied, deleted or moved by hand. It rides in the
  shots call; next.mjs asks for it only when a scan was planned and not ingested, or a screen with IDs has no scan of
  its current build. When the scan found hand edits, next.mjs goes back to **ids** (then the ID page, then figma-ids).
- **figma-check**: needs Playwright, like ds.
- **Process sandbox** (Claude Code's bash sandbox on Linux gives each command its own network): a server started in it
  (answer.mjs, approve.mjs, `figma.mjs serve`) is unreachable from the user's browser and from Figma, and Chromium
  fails with `socket() failed: Operation not permitted`. Run those commands outside the sandbox and tell the user so.
- **figma-approve** (`approve.mjs --project --figma`): the user decides on every finding, then check runs again. Tell
  them the three choices: Keep the Figma version (saved in the allowlist), Rebuild from the HTML (the whole screen is
  built again, its hand edits are lost; the page names the official IDs of hand-added nodes lost) and I will fix it in
  Figma (nothing saved; new shots, scan, check). Submit reports the findings not answered (they can submit the answered ones anyway) and refuses Rebuild and Keep
  on one screen ("Rebuild anyway: drop the kept entries" resolves keeps saved earlier). When next.mjs prints
  `figma.mjs plan … --force …` for a pending `rebuild.json`, run it as printed (then send); never write rebuild.json or
  the allowlist yourself.
- **export** (`export.mjs --project`): offered only when nothing blocks it. It writes
  `<figma out>/figma/export/design-data.json` (schema `schemas/design-data.v1.schema.json`) and one numbered image per
  screen (labels `<section>-<NN>`, Playwright needed; without it only the JSON). Give the user the path it prints and
  any warning line (crowded labels, a screen edited by hand not scanned).

## Rules

- One step at a time. After answering or approving, the next step is to run ds again; next.mjs says so from the file
  times.
- Flags on the command line override the project file. Fix the project file rather than repeating flags.
- When a step fails with exit 2 (usage or setup), show the error line and fix the cause (path, Playwright, selector).
  Do not retry blindly.
