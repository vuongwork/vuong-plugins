---
name: vuong-arch
description: Use when the user wants the technical solution and tech base of a project from its approved requirements — "giải pháp kỹ thuật", "tech solution", "viết ADR", "chọn stack", "code.config.json", "coding convention", "vuong-arch" — or wants to re-run it after requirements.json changed (new feature, new module). Reads requirements.json of vuong-spec and writes arch/tech-solution.md (17 items + the project's own items, each a proposal pointing to REQ/NFR, "not applicable" with a reason, or a question), arch/adr/ADR-*.md, arch/coding-convention.md, arch/code.config.json (profile, modules for vuong-code) and arch/questions.json (Q-ARCH-<n>). Scripts check the input, give IDs, render and run the gate; one vuong-arch:writer agent (Sonnet) writes the draft. Not for API, DB tables or business rules (vuong-spec design part) nor for effort estimates.
---

# vuong-arch — technical solution (S1b)

The flow is fixed. Do not skip or reorder steps. A step is done only when its output exists.
`PLUGIN=${CLAUDE_PLUGIN_ROOT}`. Project config: `arch.config.json` in the project root (`CONFIG` below), copied from
`$PLUGIN/templates/arch.config.json`; keys in `$PLUGIN/references/config.md`. Work folder `W` = its `workDir`.

Create and change files with the Write / Edit tools only, never a shell heredoc or `sed -i`. Scripts call no model.

| Step | Who | Command / action | Output |
|---|---|---|---|
| 1. Check input | script | `node $PLUGIN/core/check-input.mjs --config CONFIG` (add `--draft` only when the user says to run on unapproved requirements) | Exit 0. Exit 1 prints what is missing: stop and tell the user |
| 2. Brief | script | `node $PLUGIN/core/brief.mjs --config CONFIG` | `W/brief.md`, `W/brief.json`. It picks the mode itself (init / supplement); never ask the user |
| 3. Draft | `vuong-arch:writer`, one agent | see below. Skip when step 2 printed "KHÔNG CẦN WRITER" | `W/draft.json` passing `check-draft.mjs` |
| 4. Merge, IDs | script | `node $PLUGIN/core/merge.mjs --config CONFIG` | `arch/` files, ADR numbers and `Q-ARCH-` numbers kept across runs |
| 5. Gate | script | `node $PLUGIN/core/gate.mjs --config CONFIG` | `W/gate.json`; on FAIL `W/gate.md` |
| 6. Approve | person (tech lead) | The person writes `approvedBy` in `code.config.json` and changes ADR status `Proposed` → `Accepted` | — |

## Step 3: delegate to the writer

Start one `vuong-arch:writer` agent. Prompt = only: `PLUGIN=<path>`, `CONFIG=<path>`, `W=<path>`. No file contents,
no rulings. Do not read the brief or the draft yourself. When the agent returns, note its tokens and minutes from the
Agent result: `node $PLUGIN/core/cost.mjs add --tokens <n> --minutes <m> --round <r> --config CONFIG`.
No Agent tool, or the writer agent is not installed: do step 3 yourself following `$PLUGIN/agents/writer.md`.

## Step 5: gate rounds

FAIL: send `W/gate.md` to the writer (SendMessage to the same agent, else a new writer with the error file), then
re-run steps 4 and 5. At most 3 gate rounds: when the gate prints "CHUYỂN NGƯỜI", stop and show the user the rows of
`W/gate.json`. Never edit the `arch/` files or the draft yourself to make the gate pass.

## After step 5

Tell the user: path of `arch/tech-solution.md`; the counts the gate printed (items with a proposal / not applicable /
question, ADR, Q-ARCH questions and how many are open, NFR the writer says need no ADR); warnings; and that approval
is theirs (step 6). Open questions go to the customer; the person writes `status` / `answer` (or `assumption` +
`signedBy`) in `arch/questions.json`, then re-run from step 2: the run is then in supplement mode.

Supplement mode (a later feature): re-run from step 1 after `requirements.json` changed. The profile and every
`Accepted` ADR stay byte for byte; a changed decision is a new ADR that supersedes the old one.
