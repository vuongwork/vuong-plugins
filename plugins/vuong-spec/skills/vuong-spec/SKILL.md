---
name: vuong-spec
description: Use when the user wants requirements written from an intake package of vuong-intake — "viết requirement", "sinh REQ từ gói intake", "lập requirements.json", "vuong-spec requirement", "REQ AC NFR từ tài liệu khách" — or wants to re-run them after the intake package or the answers to the open questions changed. Produces requirements.json (schema requirements.v1: REQ, AC, NFR, open questions, design notes) where every REQ points back to source units SRC-…, plus requirements.md for the person who approves. Scripts give IDs, merge, check every source unit and run the gate; vuong-spec:writer agents (Sonnet) write one part each. Not for the design part (OpenAPI contract, design.md): that part is not built yet.
---

# vuong-spec — requirement part

The flow is fixed. Do not skip or reorder steps. Each step names its output; a step is done only when the output
exists. `PLUGIN=${CLAUDE_PLUGIN_ROOT}`. Project config: `spec.config.json` in the project root (`CONFIG` below), copied
from `$PLUGIN/templates/spec.config.json`; keys in `$PLUGIN/references/config.md`. Work folder `W` = its `workDir`.

Create and change files with the Write / Edit tools only, never a shell heredoc or `sed -i`. Scripts call no model.

| Step | Who | Command / action | Output |
|---|---|---|---|
| 1. Check input | script | `node $PLUGIN/core/check-input.mjs --config CONFIG` | Exit 0. Exit 1 prints each missing or failing file: stop and tell the user which file |
| 2. Split | script | `node $PLUGIN/core/split.mjs --config CONFIG` | `W/parts/part-NN.md`, `W/parts/index.json`. Show the user the printed table (parts, tokens) |
| 3. Draft | `vuong-spec:writer`, one per part, all started together | see below | `W/drafts/part-NN.json`, each passing `check-draft.mjs` |
| 4–5. Merge, IDs, source check | script | `node $PLUGIN/core/merge.mjs --config CONFIG` | `requirements.json`, `<out>.ids.json` (ID ledger), `W/coverage.json` |
| 6. Gate | script | `node $PLUGIN/core/gate.mjs --config CONFIG` (first run of a new draft round set: add `--reset`) | `W/gate.json`; on FAIL `W/gate/<part>.md` |
| 7. Review file | script | `node $PLUGIN/core/render.mjs --config CONFIG` | `requirements.md` next to `requirements.json` |
| 8. Approve | person | The person writes `approvedBy` in `requirements.json` | — |

## Step 3: delegate to the writers

For every part of `W/parts/index.json`, start one `vuong-spec:writer` agent, all in one message so they run in
parallel. Prompt = only: `PLUGIN=<path>`, `CONFIG=<path>`, `W=<path>`, `PART=part-NN`. No file contents, no rulings.
Do not read the part files or drafts yourself. When an agent returns, note its tokens and minutes from the Agent
result with `node $PLUGIN/core/cost.mjs add <part> --tokens <n> --minutes <m> --round <r> --config CONFIG`.
No Agent tool, or the writer agent is not installed: do step 3 yourself, one part at a time, following
`$PLUGIN/agents/writer.md`.

## Step 6: gate rounds

FAIL: re-run steps 4 and 6 only after sending each `W/gate/<part>.md` to the writer of that part (SendMessage to the
same agent, else a new writer with `PART` and the error file), all parts at once. At most 3 gate rounds: when the gate
prints "chuyển người", stop and show the user `W/gate.json` rows; a person fixes the drafts. Errors in
`W/gate/_chung.md` belong to no part (ledger, config): fix them yourself or ask the user.
Never edit `requirements.json` to make the gate pass; fix the drafts and merge again.

## After step 7

Tell the user: path of `requirements.md`, the counts it starts with, the number of open questions to send the
customer (section 8), and that approval = writing `approvedBy` themselves. Re-run from step 4 when they answer
questions (they write `status`/`answer` in `requirements.json`; merge keeps answers) or change `moduleMap`; from
step 2 when the intake package changed (then step 3 only for parts whose units changed: compare
`W/parts/index.json` before and after). IDs stay; removed items become `status: "dropped"`.

Privacy: pictures the intake reviewer marked private (`pii_person.json`, or `pii: true` in `image_decisions.json`)
and their OCR lines are never written into a part file; split.mjs and the gate check it. Never send such a picture
to a model yourself.
