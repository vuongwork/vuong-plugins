# vuong-design plan 11: design-data đủ làm nguồn kiểm UI (việc A, B, D) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `design-data.json` + `tokens.json` in `export/` become a self-contained, complete source for vuong-test's `ui` layer: every CSS variable a node uses resolves (A), approved figma-stage deviations travel as `tol` per node (B), and no frame code can look like a contract ID (D).

**Architecture:** D is a check in the ids step (`core/ids.mjs`, next to the duplicate-code check) with the prefix list read from `ids.v1.schema.json`. A adds `vars` / `aliases` to role tokens in `core/tokens.mjs`, a refuse-check plus a `tokens.json` copy in `core/export.mjs`. B reads the allowlist in `core/export.mjs`, keeps entries the existing gate would still honour, and writes `tol` on the node.

**Tech Stack:** Node ≥ 18, `node:test`, no dependencies (as the rest of vuong-design).

**Spec:** `docs/superpowers/specs/2026-12-02-vuong-test-ui-check-design.md` (§6.1, §6.2, §6.4, §6.5, §9, §10.1, §12)

## Global Constraints

- `design-data.v1` stays v1: only optional fields are added (`tol`, `raw` is plan 13). The schema source is `schemas/design-data.v1.schema.json`; after editing it run `python3 tools/sync-shared.py` (copies to `plugins/vuong-test/contracts/`) and copy it byte for byte to `plugins/vuong-design/schemas/` (the copy test in `test/schema-check.test.mjs` checks both).
- Contract prefixes come from `schemas/ids.v1.schema.json` `$defs` keys whose pattern starts `^<KEY>-` (not hand-copied). `SCRField` and `anyId` are not prefixes.
- No Figma call anywhere in this plan.
- No customer names in fixtures (repo is public).
- Every number reported to the user is measured; the measurement project is a copy of `test-vuong-design` (76 frames, 5403 IDs, spec §3). `$SCRATCH` = the session scratchpad; the copy used for the spec numbers is `$SCRATCH/m/p` (make a new copy if the scratchpad was cleared). Never run on the user's original project.

## Review Focus

- A project with no `tokens.json` (`ds` null today): the new export check must not refuse on that alone; it refuses only when `tokens.json` exists and a variable is missing (test in Task 3).
- A variable that is both a role's `var` and another role's `aliases` entry: resolves once, no duplicate, no refusal (test in Task 2).
- An allowlist entry whose fingerprint no longer matches (HTML changed since approval): gives no `tol` (test in Task 4).
- Several approved entries for one node (e.g. `w` and `x` approvals): `tol` is the per-axis max of `|delta|` (test in Task 4).
- A frame code in lower case such as `api-01` or `Tc-02`: rejected the same as `API-01` (test in Task 1).

---

### Task 1: Việc D — mã khung không bắt đầu bằng tiền tố hợp đồng

**Files:**
- Create: `plugins/vuong-design/schemas/ids.v1.schema.json` (byte copy of `schemas/ids.v1.schema.json`)
- Modify: `plugins/vuong-design/core/ids-format.mjs` (new pure function), `plugins/vuong-design/core/ids.mjs:103-108` (call it in `runIdsOn`)
- Test: `plugins/vuong-design/test/ids-format.test.mjs`, `plugins/vuong-design/test/ids-cli.test.mjs` (`runIdsOn`), `plugins/vuong-design/test/schema-check.test.mjs` (copy check covers the new file)

**Interfaces:**
- Produces: `contractPrefixes(schema) -> string[]` and `contractPrefixOf(code, prefixes) -> string | null` in `ids-format.mjs` (pure). `runIdsOn` throws `IdError` with the message below.

- [ ] **Step 1: Write the failing tests**

```js
test('contractPrefixes reads the prefixes from ids.v1', () => {
  assert.deepEqual(contractPrefixes(loadSchema('ids')).sort(), ['AC','ADR','API','MSG','NFR','Q','REQ','RULE','SCR','TBL','TC']);
});
test('contractPrefixOf: a code starting <PREFIX>- in any case', () => {
  const P = contractPrefixes(loadSchema('ids'));
  assert.equal(contractPrefixOf('API-01', P), 'API');
  assert.equal(contractPrefixOf('api-01', P), 'API');
  assert.equal(contractPrefixOf('Tc-02-M', P), 'TC');
  assert.equal(contractPrefixOf('APIX-01', P), null);   // no '-' right after the prefix
  assert.equal(contractPrefixOf('AUTH-01-M', P), null);
  assert.equal(contractPrefixOf('QUIZ-01', P), null);
});
test('runIdsOn refuses a screen whose code looks like a contract ID', () => {
  // ir with screens [{ id: 'AUTH-01' }, { id: 'SCR-02' }] (use this file's existing ir helper)
  assert.throws(() => runIdsOn({ ir, components: null, old: { screens: {}, components: { components: [] } } }),
    /screen 'SCR-02' gives the code 'SCR-02', which starts with the contract prefix 'SCR-'/);
});
```

In `schema-check.test.mjs`, extend the existing "repo copy equals plugin copy" test to `ids` as well as `design-data`.

- [ ] **Step 2: Run to verify they fail**

Run: `node --test plugins/vuong-design/test/ids-format.test.mjs plugins/vuong-design/test/schema-check.test.mjs`
Expected: FAIL (`contractPrefixes` not exported; `loadSchema('ids')` finds no plugin copy).

- [ ] **Step 3: Implement**

- Copy the schema file. `contractPrefixes(schema)`: keys `k` of `schema.$defs` whose `pattern` starts with `^${k}-`.
- `contractPrefixOf(code, prefixes)`: the prefix `p` with `code.toUpperCase().startsWith(p + '-')`, else `null`.
- In `runIdsOn`, in the loop that already refuses duplicate codes, add (prefixes loaded once per call with `loadSchema('ids')`):
  `throw new IdError(\`screen '${raw}' gives the code '${code}', which starts with the contract prefix '${p}-' (docs/contracts.md §1): rename the screen\`)`.
  The ids step writes nothing when it throws (existing behaviour).
- Update the header comment of `ids-format.mjs` with the two functions.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test plugins/vuong-design/test/ids-format.test.mjs plugins/vuong-design/test/schema-check.test.mjs plugins/vuong-design/test/ids-cli.test.mjs plugins/vuong-design/test/ids-e2e.test.mjs`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add plugins/vuong-design/schemas/ids.v1.schema.json plugins/vuong-design/core/ids-format.mjs plugins/vuong-design/core/ids.mjs plugins/vuong-design/test/ids-format.test.mjs plugins/vuong-design/test/schema-check.test.mjs
git commit -m "feat(vuong-design): a frame code never starts with a contract ID prefix (REQ-, API-, TC- ...)"
```

---

### Task 2: Việc A1–A2 — token vai trò ghi đủ biến (`vars`, `aliases`)

**Files:**
- Modify: `plugins/vuong-design/core/tokens.mjs:316-345` (role candidates) and `:418-428` (role `ext`); header comment lines 26-39
- Test: `plugins/vuong-design/test/tokens.test.mjs`

**Interfaces:**
- Produces: role token `$extensions['vuong-design']` may carry
  - `vars: { size?, family?, lineHeight?, weight?, letterSpacing? }` (CSS variable names) — typography roles only;
  - `aliases: [CSS variable name]` sorted, never containing `var` and never a variable that is the `var` of another role token.
  Task 3 reads exactly these keys.

- [ ] **Step 0: Find why `--color-star` has no token (spec §12) before changing `varOf`**

Run on the measurement copy:
`node -e` over `$SCRATCH/m/p/build/vd-ds/ir.json` and `inventory.json` (same folder): list the uses whose `token === '--color-star'` with `cat`, `role`, `value`; then look up those roles in `tokens.json`.
Write the cause in one line into the commit message of this task. If the cause is not the "one variable per role" rule fixed below, add a step here for it with its own failing test before Step 1, and say so in the report to the user.

- [ ] **Step 1: Write the failing tests** (use the file's `use` / `type` helpers)

```js
test('a typography role keeps every variable that builds it (vars)', () => {
  const inv = { vars: {}, uses: [
    type(16, 500, 24, 'p.t|div', { node: '0.0', tokens: { size: '--size-md', family: '--font-sans', lineHeight: '--size-md-lh', weight: '--w-medium' } }),
    type(16, 500, 24, 'p.t|div', { node: '0.1', tokens: { size: '--size-md', family: '--font-sans', lineHeight: '--size-md-lh', weight: '--w-medium' } }),
  ] };
  const { tokens } = buildTokens(inv);
  const ext = tokens.role['size-md'].$extensions['vuong-design'];
  assert.equal(ext.var, '--size-md');
  assert.deepEqual(ext.vars, { size: '--size-md', family: '--font-sans', lineHeight: '--size-md-lh', weight: '--w-medium' });
});
test('a variable outvoted inside a role becomes an alias of that role token', () => {
  const inv = { vars: {}, uses: [
    use('color', 'color', '#e0a020', 'i.star|span', { node: '0.0', token: '--color-accent' }),
    use('color', 'color', '#e0a020', 'i.star|span', { node: '0.1', token: '--color-accent' }),
    use('color', 'color', '#e0a020', 'i.star|span', { node: '0.2', token: '--color-star' }),
  ] };
  const ext = buildTokens(inv).tokens.role['color-accent'].$extensions['vuong-design'];
  assert.deepEqual(ext.aliases, ['--color-star']);
});
test('a variable with a role token of its own is never an alias elsewhere', () => {
  // --line is the var of role.line (fixture()); add one outvoted --line use in another role
  // assert: no role token lists '--line' in aliases
});
test('vars / aliases do not change the bytes of tokens without variables', () => {
  // fixture() without token fields: JSON.stringify(buildTokens(inv).tokens) has no "vars" and no "aliases"
});
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test plugins/vuong-design/test/tokens.test.mjs`
Expected: FAIL (`ext.vars` undefined, `ext.aliases` undefined).

- [ ] **Step 3: Implement in `buildTokens`**

- Role candidate `c` collects, besides `var`, the set of all variables seen in its uses: `varOf(u)` for every use, and for type uses every value of `u.tokens`.
- `ext.vars` (typography only): per key of `u.tokens` (`size`, `family`, `lineHeight`, `weight`, `letterSpacing`), the variable most uses of `c.uses` carry for that key (ties: `cmpStr`). Omitted when no use has `tokens`.
- `ext.aliases`: variables seen in the role's uses (all of `byRole.get(role)`, not only the majority-value ones) that are not `c.var`, not in `ext.vars` values, and not the `var` of any role candidate. Sorted with `cmpStr`; omitted when empty.
- Keep output deterministic (spec of `buildTokens`: same input → same bytes). Document both keys in the header comment.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test plugins/vuong-design/test/tokens.test.mjs plugins/vuong-design/test/ds.test.mjs plugins/vuong-design/test/figma-vars.test.mjs`
Expected: PASS (figma-vars reads `var` only; it must not change).

- [ ] **Step 5: Commit**

```bash
git add plugins/vuong-design/core/tokens.mjs plugins/vuong-design/test/tokens.test.mjs
git commit -m "feat(vuong-design): role tokens list every CSS variable they stand for (vars, aliases); <cause of --color-star>"
```

---

### Task 3: Việc A3–A4 — export kiểm biến và tự chép `tokens.json`

**Files:**
- Create: `plugins/vuong-design/core/token-vars.mjs`
- Modify: `plugins/vuong-design/core/export.mjs:532-541` (main) and header comment lines 1-55
- Test: `plugins/vuong-design/test/token-vars.test.mjs`, `plugins/vuong-design/test/export.test.mjs`

**Interfaces:**
- Consumes: `vars` / `aliases` / `var` from Task 2.
- Produces:
  - `varIndex(tokens) -> Map<string, string>` (CSS variable name → token path) over role tokens: `var`, every value of `vars`, every entry of `aliases`. Primitive tokens: their CSS variable name `--<path without tier, '.' → '-', camelCase → kebab>` (the rule `css` already uses in `tokens.mjs`; import that helper, do not copy it).
  - `unresolvedVars(data, index) -> [{ name, nodes }]` over `data.screens[].nodes[].tokens` (all groups), sorted by `nodes` desc then name.
  - export output: `export/tokens.json` (byte copy) and `ds = { file: 'tokens.json', hash }` (hash unchanged: sha1 of the bytes, 16 hex).
  vuong-test (plan 12) reads `ds.file` relative to `design-data.json`.

- [ ] **Step 1: Write the failing tests**

```js
// token-vars.test.mjs
test('varIndex resolves var, vars, aliases and primitive names', () => {
  const idx = varIndex(tokensWith({ role: { 'size-md': ext({ var: '--size-md', vars: { family: '--font-sans', lineHeight: '--size-md-lh' } }), 'color-accent': ext({ var: '--color-accent', aliases: ['--color-star'] }) } }));
  for (const n of ['--size-md', '--font-sans', '--size-md-lh', '--color-accent', '--color-star']) assert.ok(idx.has(n), n);
});
test('unresolvedVars counts nodes per missing variable', () => {
  const data = { screens: [{ nodes: [{ tokens: { color: ['--x', '--ok'] } }, { tokens: { text: ['--x'] } }] }] };
  assert.deepEqual(unresolvedVars(data, new Map([['--ok', 'role.ok']])), [{ name: '--x', nodes: 2 }]);
});
// export.test.mjs (existing project fixture)
test('export refuses when a node uses a variable tokens.json does not have', async () => {
  // fixture tokens.json without the variable used by one node
  // exit 1; log line: /export: not ready: 1 CSS variable not in tokens.json: --x \(2 nodes\): run ds\.mjs/
  // design-data.json not written
});
test('export copies tokens.json next to design-data.json and points ds.file at it', async () => {
  // exit 0; readFileSync(export/tokens.json) equals the ds tokens.json bytes; data.ds.file === 'tokens.json'
});
test('no tokens.json: export writes design-data without ds and does not refuse', async () => { /* exit 0, !('ds' in data) */ });
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test plugins/vuong-design/test/token-vars.test.mjs plugins/vuong-design/test/export.test.mjs`
Expected: FAIL (module missing; export writes `ds.file` = `../../../vd-ds/tokens.json`-style path).

- [ ] **Step 3: Implement**

- `core/token-vars.mjs` with the two functions above.
- In `export.mjs` main, after `designData(base)` and before the schema check: when `tokens.json` exists, `const miss = unresolvedVars(data, varIndex(tokens))`; if `miss.length`, log
  `export: not ready: ${n} CSS variable(s) not in tokens.json: ${first 6 as "--x (k nodes)"}${n > 6 ? ', ...' : ''}: run ${cmd('ds.mjs')}` and return 1.
- Write `export/tokens.json` right before `design-data.json` (same `mkdirSync`), `ds = { file: 'tokens.json', hash }`.
- `.png` cleanup must not touch `tokens.json` (it only removes `*.png` today; keep it so).

- [ ] **Step 4: Run to verify they pass**

Run: `node --test plugins/vuong-design/test/token-vars.test.mjs plugins/vuong-design/test/export.test.mjs`
Expected: PASS.

- [ ] **Step 5: Measure (spec §9, việc A)**

On a fresh copy of the measurement project: `node core/ds.mjs --project vd-project.json`, then `node core/export.mjs --project vd-project.json --no-images`.
Record: exit code, number of unresolved variables (target 0; was 60 `--color-star` uses + 3560 type uses), export time (was 0.89 s), size of `design-data.json` (was 1789 KB) and of `tokens.json`.

- [ ] **Step 6: Commit**

```bash
git add plugins/vuong-design/core/token-vars.mjs plugins/vuong-design/core/export.mjs plugins/vuong-design/test/token-vars.test.mjs plugins/vuong-design/test/export.test.mjs
git commit -m "feat(vuong-design): export refuses unresolved CSS variables and ships tokens.json in export/"
```

---

### Task 4: Việc B — `tol` theo node từ allowlist đã duyệt

**Files:**
- Create: `plugins/vuong-design/core/export-tol.mjs`
- Modify: `plugins/vuong-design/core/pipeline.mjs:279` (export `sameFp`), `plugins/vuong-design/core/export.mjs` (`--allowlist` option, project default `allowlist`; pass `tol` into `designData`), `schemas/design-data.v1.schema.json` (node `tol`)
- Test: `plugins/vuong-design/test/export-tol.test.mjs`, `plugins/vuong-design/test/export.test.mjs`

**Interfaces:**
- Consumes: `fingerprint(tree, id)`, `sameFp(a, b)`, `stageOf(e)` from `pipeline.mjs`; `readAllowlist(path)` from `layout.mjs`; the ledger (`L.nodes[].node` = IR path, `.id`).
- Produces: `tolOf({ allowlist, file, screenRaw, tree, ledgerScreen }) -> { [design ID]: [dx, dy, dw, dh] }`.
  `designData({ ..., tol })` where `tol = { [screen code]: { [ID]: [..] } }` writes `node.tol` when present.
  Schema: `tol`: array of 4 numbers, each `minimum: 0`, optional.

- [ ] **Step 1: Write the failing tests**

```js
const e = (o) => ({ file: 'app.html', screen: 'S1', node: 'n.1', width: 'A', kind: 'approval', stage: 'figma', approved: true, why: ['w'], delta: [0, 0, -2.4, 0], fingerprint: fp, ...o });
test('tol: approved figma-stage entry at width A, fingerprint still matching', () => {
  assert.deepEqual(tolOf({ allowlist: [e()], file: 'app.html', screenRaw: 'S1', tree, ledgerScreen }), { 'S1-AU-01': [0, 0, 2.4, 0] });
});
test('tol: per-axis max of |delta| over several entries of one node', () => {
  assert.deepEqual(tolOf({ allowlist: [e(), e({ why: ['x'], delta: [-3.13, 0, 1.94, 0] })], ... })['S1-AU-01'], [3.13, 0, 2.4, 0]);
});
test('tol: ignored entries', () => {
  for (const bad of [e({ approved: false }), e({ stage: undefined }), e({ width: 'B' }), e({ kind: 'crop' }), e({ fingerprint: { tag: 'p', cls: 'x' } }), e({ screen: 'S2' }), e({ node: 'n.9' /* not in ledger */ })])
    assert.deepEqual(tolOf({ allowlist: [bad], ... }), {});
});
test('export writes node.tol and the schema accepts it', async () => { /* project fixture with one approved entry */ });
```

- [ ] **Step 2: Run to verify they fail**

Run: `node --test plugins/vuong-design/test/export-tol.test.mjs plugins/vuong-design/test/export.test.mjs`
Expected: FAIL.

- [ ] **Step 3: Implement**

- `tolOf`: keep `e.approved === true`, `stageOf(e) === 'figma'`, `e.kind` is `'approval'` or `'root'`, `e.file === file`, `e.screen === screenRaw`, `e.width === 'A'`, `Array.isArray(e.delta)`, `sameFp(e.fingerprint, fingerprint(tree, e.node))`; map `e.node` to the ledger entry with `node === e.node` and `status === 'official'`; per axis `max(|delta[i]|)`, rounded to 0.01.
- `export.mjs`: option `--allowlist <json>`; with `--project`, default from `projectDefaults(project, o, ['allowlist'])` (file may not exist → no `tol`). Pass `tol` to `designData`; also update the header comment (data per node: `tol`).
- Add `tol` to `schemas/design-data.v1.schema.json` (node properties), run `python3 tools/sync-shared.py`, copy to `plugins/vuong-design/schemas/`.

- [ ] **Step 4: Run to verify they pass**

Run: `node --test plugins/vuong-design/test/export-tol.test.mjs plugins/vuong-design/test/export.test.mjs plugins/vuong-design/test/schema-check.test.mjs && python3 tools/sync-shared.py --check`
Expected: PASS; sync check clean.

- [ ] **Step 5: Measure (spec §9, việc B)**

Re-run export on the measurement copy, then `measure-ui.mjs` (scratchpad) changed to compare relative to the parent with threshold `3 + tol` per axis. Record: nodes with `tol` (the copy has 8 approved figma-stage approval entries at width A), false fails left (was 11 at ±3 px relative). For every node still failing: ID, axis, delta. Do not widen any threshold; list them for the user (spec §6.2).

- [ ] **Step 6: Commit**

```bash
git add plugins/vuong-design/core/export-tol.mjs plugins/vuong-design/core/pipeline.mjs plugins/vuong-design/core/export.mjs schemas/design-data.v1.schema.json plugins/vuong-design/schemas/design-data.v1.schema.json plugins/vuong-test/contracts/design-data.v1.schema.json plugins/vuong-design/test/export-tol.test.mjs plugins/vuong-design/test/export.test.mjs
git commit -m "feat(vuong-design): design-data node tol from approved figma-stage allowlist entries"
```

---

### Task 5: README, phiên bản, chạy đủ

**Files:**
- Modify: `plugins/vuong-design/README.md` (export section: `export/tokens.json`, refusal on unresolved variables, `tol`, `--allowlist`; IDs section: contract prefix rule), `plugins/vuong-design/.claude-plugin/plugin.json` (minor version bump, as previous plans), `docs/superpowers/specs/2026-12-02-vuong-test-ui-check-design.md` §12 (cause of `--color-star` found in Task 2)

- [ ] **Step 1:** Update the docs above (one line each, no new sections).
- [ ] **Step 2:** Run the whole suite: `VD_PLAYWRIGHT_FROM=<dir> node --test plugins/vuong-design/test/` → `fail 0`; `python3 tools/sync-shared.py --check` → clean.
- [ ] **Step 3: Commit**

```bash
git add plugins/vuong-design/README.md plugins/vuong-design/.claude-plugin/plugin.json docs/superpowers/specs/2026-12-02-vuong-test-ui-check-design.md
git commit -m "docs(vuong-design): export ships tokens.json and tol; contract prefix rule"
```

Report to the user: the numbers of Task 3 Step 5 and Task 4 Step 5, and the cause of `--color-star`.
