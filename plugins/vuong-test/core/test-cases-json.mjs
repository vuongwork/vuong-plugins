#!/usr/bin/env node
// Writes test-cases.json (docs/contracts.md 5.3: { schemaVersion: 1, cases: [{ id, module, title, refs }] }) from an approved cases.md.
//
//   node test-cases-json.mjs W/cases.md [--out <file>]
// - Needs the cases.md approval (isApproved). Not approved → one line, exit 1, nothing written.
// - Default file = contract path `testCases` (contracts.config.json paths, else DEFAULT_PATHS.testCases) from the repo root of W;
//   resolved by loadProject() of contracts-lib, not copied here.
// - Main case table only (not the "Not covered" part). module = scope of cases.md (the "# Cases — <scope>" title); title = Flow cell.
// - refs, deduped, in this order: the frame's `scr` (anchor is a frame of design-data with `scr`), the anchor when it is an API-… ID,
//   then every AC-/REQ- ID of the Source cell (ID_TOKEN; other prefixes are ignored there).
// - A case with no ref is not written; it is listed on stdout (`no ref: <id> — add AC-/REQ- to Source`). Exit stays 0.
// - Merge: every existing entry of this module (= scope) is dropped first, so a case removed or renamed in cases.md leaves the file;
//   entries of other modules are kept. A new ID that already belongs to another module is a clash: one line per ID
//   (`id clash: <id> belongs to module <m>`), exit 1, nothing written. Output sorted by id, 2-space JSON + newline.
//   A malformed existing file → one-line error, exit 1, file untouched.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { parseCases, isApproved } from "./parsers.mjs";
import { parseCaseId, anchorKind } from "./case-id.mjs";
import { findDesignData, designIndex } from "./design-data.mjs";
import { repoRoot } from "./source-paths.mjs";
import { ID_TOKEN, loadProject } from "../contracts/contracts-lib.mjs";

const args = process.argv.slice(2);
const oi = args.indexOf("--out");
const out = oi >= 0 ? args[oi + 1] : null;
const file = args.find((a, i) => !a.startsWith("--") && (oi < 0 || i !== oi + 1));
if (!file || (oi >= 0 && !out)) {
  console.error("usage: test-cases-json.mjs <cases.md> [--out <file>]");
  process.exit(2);
}

const spec = parseCases(file);
if (!isApproved(spec)) {
  console.error("cases.md is not approved: approve it before writing test-cases.json");
  process.exit(1);
}

const W = path.dirname(path.resolve(file));
const dd = findDesignData(W);
const index = dd ? designIndex(dd.data) : { frames: new Set(), scrOf: new Map() };
const root = repoRoot(W);
const target = out ? path.resolve(out) : path.resolve(root, loadProject(root).P("testCases"));

let doc = { schemaVersion: 1, cases: [] };
if (existsSync(target)) {
  try {
    const d = JSON.parse(readFileSync(target, "utf8"));
    if (!d || typeof d !== "object" || !Array.isArray(d.cases)) throw new Error('no "cases" array');
    doc = { ...d, schemaVersion: 1 };
  } catch (e) {
    console.error(`${target} is not a valid test-cases.json (${e.message}): fix or remove it, nothing written`);
    process.exit(1);
  }
}

const written = [];
const noRef = [];
for (const c of spec.cases) {
  const refs = [];
  const add = (r) => r && !refs.includes(r) && refs.push(r);
  const p = parseCaseId(c.id);
  if (p) {
    const kind = anchorKind(p.anchor, index.frames);
    if (kind === "frame") add(index.scrOf.get(p.anchor));
    else if (kind === "api") add(p.anchor);
  }
  for (const m of c.source.matchAll(ID_TOKEN)) if (/^(AC|REQ)-/.test(m[0])) add(m[0]);
  if (!refs.length) { noRef.push(c.id); continue; }
  written.push({ id: c.id, module: spec.scope, title: c.flow, refs });
}

const byId = new Map(doc.cases.filter((c) => c.module !== spec.scope).map((c) => [c.id, c]));
const clashes = written.filter((c) => byId.has(c.id));
if (clashes.length) {
  for (const c of clashes) console.log(`id clash: ${c.id} belongs to module ${byId.get(c.id).module}`);
  console.error("test-cases.json not written: rename the cases above (an ID belongs to one module)");
  process.exit(1);
}
for (const c of written) byId.set(c.id, c);
doc.cases = [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
mkdirSync(path.dirname(target), { recursive: true });
writeFileSync(target, `${JSON.stringify(doc, null, 2)}\n`);

for (const id of noRef) console.log(`no ref: ${id} — add AC-/REQ- to Source`);
console.log(`[vuong-test] test-cases.json: ${written.length} written, ${noRef.length} without ref → ${target}`);
