#!/usr/bin/env node
// Step 4 in parallel, last part: build W/cases.md, W/data-plan.md and the new BA questions of W/spec-sources.md
// from the writers' files W/_cases/<writer>.md (writers from `split.mjs W/flows.md`, listed in W/_split4/groups.json).
// 0 tokens, the same way every time.
//
//   node merge-cases.mjs W [--dry]
//
// A writer's file has the cases.md table, `## Not covered`, `## Data plan` (data-plan.md columns) and
// `## New BA questions` (the spec-sources.md Questions columns, IDs NQ1, NQ2 …). Merge:
// - cases: every writer's rows, ordered by layer (ut, mount, it, api, e2e, manual; writers' order kept inside a
//   layer), renumbered per ID prefix (L01-E07 → the next free L01-E number); Pre and every mention of an ID in the
//   writer's own rows follow the new IDs;
// - new BA questions → appended to spec-sources.md Questions as the next Q numbers (NQn in the writer's rows follow);
// - data plan: rows with the same concrete data and way to get it are one row (cases joined), numbered N1 …;
// - cases.md keeps its header (step 1) and the text after the table; Not covered rows joined (one per ref).
// Then runs sync-tables.mjs W, lint-cases.mjs and cases-summary.mjs --flows. Exit 1 = a writer file missing or lint
// errors (send them to the writer of the case), 2 = usage. Never on an approved cases.md.
import path from "node:path";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { rawCells, rowLine, tableSpans, normCell, parseCases, isApproved } from "./parsers.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const dry = argv.includes("--dry");
const W = argv.find((a) => !a.startsWith("--"));
// 2 = usage (stderr); 1 = what the writers left is not mergeable yet (stdout, for the main session to act on)
const die = (m, c = 2) => ((c === 2 ? console.error : console.log)(`[vuong-test] merge-cases: ${m}`), process.exit(c));
if (!W || !existsSync(W)) die("usage: merge-cases.mjs W [--dry]");
const f = (n) => path.join(W, n);
if (!existsSync(f("_split4/groups.json"))) die(`no ${f("_split4/groups.json")} — run split.mjs ${f("flows.md")} first (one writer: it writes cases.md itself)`);
if (existsSync(f("cases.md")) && isApproved(parseCases(f("cases.md")))) die("cases.md is approved — merge only before approval (step 5)");
const groups = JSON.parse(readFileSync(f("_split4/groups.json"), "utf8"));
const missing = groups.filter((g) => !existsSync(f(`_cases/${g.name}.md`)));
if (missing.length) die(`missing ${missing.map((g) => `_cases/${g.name}.md`).join(", ")} — that writer has not finished`, 1);

const LAYERS = ["ut", "mount", "it", "api", "e2e", "manual"];
const read = (p) => readFileSync(p, "utf8").split(/\r?\n/);
// the table of `lines` whose header has all of `names`
const tableWith = (lines, ...names) => tableSpans(lines).find((t) => names.every((n) => t.header.map(normCell).includes(n)));
const col = (t, name) => t.header.map(normCell).indexOf(name);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const replacer = (map) => {
  if (!map.size) return (s) => s;
  const re = new RegExp(`(?<![\\w-])(${[...map.keys()].sort((a, b) => b.length - a.length).map(esc).join("|")})(?![\\w-])`, "g");
  return (s) => s.replace(re, (m) => map.get(m) ?? m);
};

// ── read the writers' files ──
const parts = groups.map((g) => {
  const lines = read(f(`_cases/${g.name}.md`));
  const cases = tableWith(lines, "id", "layer", "expected");
  if (!cases) die(`_cases/${g.name}.md: no case table (| ID | Layer | … | Expected | …)`, 1);
  return {
    g,
    lines,
    header: cases.header,
    cases: cases.rows.map((li) => rawCells(lines[li])),
    idCol: col(cases, "id"),
    layerCol: col(cases, "layer"),
    nc: tableWith(lines, "flow ref", "reason"),
    data: tableWith(lines, "need", "cases"),
    q: tableSpans(lines).find((t) => normCell(t.header[0]) === "q"),
  };
});

// ── new IDs ──
const caseLines = existsSync(f("cases.md")) ? read(f("cases.md")) : null;
const taken = new Map(); // prefix → highest number in use (cases outside the merge: none before approval)
const width = new Map();
const all = [];
for (const p of parts)
  p.cases.forEach((c, i) => {
    const layer = (c[p.layerCol] || "").toLowerCase();
    all.push({ p, c, i, rank: LAYERS.includes(layer) ? LAYERS.indexOf(layer) : LAYERS.length });
    const m = String(c[p.idCol]).match(/^(.*?)(\d+)$/);
    if (m) width.set(m[1], Math.max(width.get(m[1]) || 2, m[2].length));
  });
all.sort((a, b) => a.rank - b.rank || parts.indexOf(a.p) - parts.indexOf(b.p) || a.i - b.i);
const maps = new Map(parts.map((p) => [p, new Map()]));
const used = new Set();
for (const x of all) {
  const old = String(x.c[x.p.idCol]).trim();
  const m = old.match(/^(.*?)(\d+)$/);
  let id = old;
  if (m) {
    const n = (taken.get(m[1]) || 0) + 1;
    taken.set(m[1], n);
    id = `${m[1]}${String(n).padStart(width.get(m[1]), "0")}`;
  }
  if (used.has(id)) die(`two writers use the case ID ${old} and it has no number to renumber — give each case a numbered ID`, 1);
  used.add(id);
  maps.get(x.p).set(old, id);
}
// new BA questions → next Q numbers of spec-sources.md
const ss = existsSync(f("spec-sources.md")) ? read(f("spec-sources.md")) : null;
const ssQ = ss && tableSpans(ss).find((t) => normCell(t.header[0]) === "q");
let qMax = ssQ ? Math.max(0, ...ssQ.rows.map((li) => Number((rawCells(ss[li])[0].match(/\d+/) || [0])[0]))) : 0;
const newQ = [];
for (const p of parts)
  for (const li of p.q?.rows || []) {
    const c = rawCells(p.lines[li]);
    const q = `Q${++qMax}`;
    maps.get(p).set(c[0].replace(/`/g, "").trim(), q);
    newQ.push({ p, c, q });
  }
if (newQ.length && !ssQ) die("writers added BA questions but spec-sources.md has no Questions table (| Q | … |)", 1);

// ── cases.md ──
const rep = new Map(parts.map((p) => [p, replacer(maps.get(p))]));
const header = parts[0].header;
const rows = all.map((x) => {
  const r = rep.get(x.p);
  const cells = header.map((h) => {
    const k = x.p.header.map(normCell).indexOf(normCell(h));
    return k < 0 ? "" : r(x.c[k] ?? "");
  });
  return rowLine(cells);
});
const ncSeen = new Set();
const ncRows = [];
for (const p of parts)
  for (const li of p.nc?.rows || []) {
    const c = rawCells(p.lines[li]);
    if (ncSeen.has(normCell(c[0]))) continue;
    ncSeen.add(normCell(c[0]));
    ncRows.push(rowLine(c.map(rep.get(p))));
  }
let before = [`# Cases — ${path.basename(W)}`, ""];
let after = [];
if (caseLines) {
  const t = tableWith(caseLines, "id", "layer");
  const nc = caseLines.findIndex((l) => /^##\s+Not covered/i.test(l));
  const end = t ? t.rows.length ? t.rows[t.rows.length - 1] + 1 : t.start + 2 : nc >= 0 ? nc : caseLines.length;
  before = caseLines.slice(0, t ? t.start : nc >= 0 ? nc : caseLines.length);
  after = caseLines.slice(end, nc >= end ? nc : caseLines.length);
}
while (before.length && !before[before.length - 1].trim()) before.pop();
const casesMd = [...before, "", rowLine(header), `|${header.map(() => "---").join("|")}|`, ...rows, ...after.length ? after : [""],
  "## Not covered", "", "| Flow ref | Reason |", "|---|---|", ...ncRows, ""].join("\n").replace(/\n{3,}/g, "\n\n");

// ── data-plan.md ──
const tpl = read(path.join(HERE, "..", "templates", "data-plan.md"));
const dpOld = existsSync(f("data-plan.md")) ? read(f("data-plan.md")) : null;
const dpBase = dpOld && tableWith(dpOld, "need", "cases") ? dpOld : tpl;
const dpT = tableWith(dpBase, "need", "cases");
const dpHead = dpT.header;
const merged = []; // { key, cells }
for (const p of parts) {
  if (!p.data) continue;
  const h = p.data.header.map(normCell);
  for (const li of p.data.rows) {
    const c = rawCells(p.lines[li]).map(rep.get(p));
    const cells = dpHead.map((name) => c[h.indexOf(normCell(name))] ?? "");
    const at = (name) => dpHead.map(normCell).indexOf(name);
    const key = `${normCell(cells[at("concrete data (key / state / file)")] ?? cells[1])}|${normCell(cells[at("how to get")] ?? cells[2])}`;
    const same = merged.find((m) => m.key === key);
    const ci = at("cases");
    if (same) same.cells[ci] = [...new Set(`${same.cells[ci]}, ${cells[ci]}`.split(/\s*,\s*/).filter(Boolean))].join(", ");
    else merged.push({ key, cells });
  }
}
merged.forEach((m, i) => (m.cells[0] = `N${i + 1}`));
const how = dpHead.map(normCell).indexOf("how to get");
const ask = merged.filter((m) => /user-provides|cannot/i.test(m.cells[how] || ""));
const dpBefore = dpBase.slice(0, dpT.start);
const dpMd = [...dpBefore, rowLine(dpHead), `|${dpHead.map(() => "---").join("|")}|`, ...merged.map((m) => rowLine(m.cells)), "",
  "## To ask the user before the run", "",
  ...(ask.length ? ask.map((m) => `- ${m.cells[0]} ${m.cells[1]} (${m.cells[how]}): cases ${m.cells[dpHead.map(normCell).indexOf("cases")]}`) : ["- nothing: every need is `exists` or `create-in-test`"]), ""].join("\n");

// ── spec-sources.md: new questions ──
let ssMd = null;
if (newQ.length) {
  const h = ssQ.header.map(normCell);
  const add = newQ.map(({ p, c, q }) => {
    const ph = p.q.header.map(normCell);
    return rowLine(h.map((name, i) => (i === 0 ? q : rep.get(p)(c[ph.indexOf(name)] ?? ""))));
  });
  const out = [...ss];
  out.splice(ssQ.rows.length ? ssQ.rows[ssQ.rows.length - 1] + 1 : ssQ.start + 2, 0, ...add);
  ssMd = out.join("\n");
}

const ren = all.filter((x) => maps.get(x.p).get(String(x.c[x.p.idCol]).trim()) !== String(x.c[x.p.idCol]).trim()).length;
console.log(`[vuong-test] merge-cases: ${parts.length} writers → ${rows.length} cases (${ren} renumbered), ${ncRows.length} not covered, ${merged.length} data needs, ${newQ.length} new BA questions${newQ.length ? ` (${newQ[0].q}–${newQ[newQ.length - 1].q})` : ""}`);
if (dry) process.exit(0);
writeFileSync(f("cases.md"), casesMd);
writeFileSync(f("data-plan.md"), dpMd);
if (ssMd) writeFileSync(f("spec-sources.md"), ssMd);
const node = (s, a) => spawnSync(process.execPath, [path.join(HERE, s), ...a], { stdio: "inherit" });
node("sync-tables.mjs", [W]);
const lint = node("lint-cases.mjs", [f("cases.md")]);
if (existsSync(f("flows.md"))) node("cases-summary.mjs", [f("cases.md"), "--flows", f("flows.md")]);
process.exit(lint.status ? 1 : 0);
