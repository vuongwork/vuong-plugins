#!/usr/bin/env node
// Split the approved cases of a scope into parallel writer groups (step 6), the same way every time, 0 tokens.
//
//   node split.mjs W/cases.md [--per <max weight per agent, default 75>] [--max <agents, default 5>]
//   node split.mjs W/flows.md [--per <flow items per agent, default 150>] [--max <agents, default 4>]   (step 4: split-flows.mjs)
//
// Also writes W/_split/<group>.md (cases.md header + the group's rows) so each writer reads only its part.
// Weight per case: e2e 3 · api / mount 2 · ut 1 (manual: no test code, not split); where a boundary falls also counts
// Writes = Y and long Steps (+1 each, see extra()). Groups weigh
// up to --per each (1 E2E case ≈ 2 API ≈ 3 UT; 75 ≈ 25 E2E cases): the fewest agents that fit, at most --max. Cost
// first, then speed: each extra agent re-reads the inputs (measured ≈ +0.3 USD), and 45 / 8 instead of 75 / 5 cost
// +6–17% for −5% time (t4, 2026-11-27). E2E cases get their own groups, split first;
// the other layers share the rest. Groups are contiguous runs of the table (a case stays with the case it needs
// first, column Pre). Prints the fixed template of SKILL.md › 6 (Agent | Cases | Test file | Out dir | Notes | Data)
// for the main session to show; file names follow core/run.mjs "each" (W/e2e-a.mjs → results in W/e2e-a/).
import path from "node:path";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { parseCases } from "./parsers.mjs";

const argv = process.argv.slice(2);
const opt = { per: null, max: null, file: null };
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--per") opt.per = Number(argv[++i]);
  else if (argv[i] === "--max") opt.max = Number(argv[++i]);
  else if (!argv[i].startsWith("--") && !opt.file) opt.file = argv[i];
  else {
    console.error(`[vuong-test] split: unknown argument ${argv[i]}`);
    process.exit(2);
  }
}
if (!opt.file || !existsSync(opt.file) || (opt.per != null && !(opt.per > 0)) || (opt.max != null && !(opt.max >= 1))) {
  console.error("usage: split.mjs W/cases.md [--per 75] [--max 5]  |  split.mjs W/flows.md [--per 150] [--max 4]");
  process.exit(2);
}
if (/flows.md$/i.test(opt.file)) {
  const { splitFlows } = await import("./split-flows.mjs");
  splitFlows(opt.file, { per: opt.per ?? 150, max: opt.max ?? 4 });
  process.exit(0);
}
opt.per ??= 75;
opt.max ??= 5;
const W = path.dirname(opt.file).replace(/\\/g, "/");
const { cases } = parseCases(opt.file);
const WEIGHT = { e2e: 3, api: 2, mount: 2, ut: 1 };
const layer = (c) => c.layer.trim().toLowerCase();
const auto = cases.filter((c) => layer(c) !== "manual");
const manual = cases.filter((c) => layer(c) === "manual");
const w = (c) => WEIGHT[layer(c)] ?? 2;
const sum = (xs) => xs.reduce((n, c) => n + w(c), 0);
// where the group boundaries fall (not how many agents): e2e / api cases that write data or have long steps take
// longer to write and debug (measured: the group holding the submit / cancel flows finished last, at 2× the
// others), so +1 for Writes = Y and +1 per 100 characters of Steps (max +2)
const extra = (c) => (["e2e", "api"].includes(layer(c)) ? (/^y/i.test(String(c.writes).trim()) ? 1 : 0) + Math.min(2, Math.floor(String(c.steps || "").length / 100)) : 0);
const cw = (xs) => xs.reduce((n, c) => n + w(c) + extra(c), 0);
const e2e = auto.filter((c) => layer(c) === "e2e");
const core = auto.filter((c) => layer(c) !== "e2e");
const total = sum(auto);
// fewest agents whose heaviest group stays within --per; for each count, the E2E / other split with the lightest
// heaviest group (every extra agent re-reads the inputs: more cost, so not more agents than needed)
let nE = e2e.length ? 1 : 0;
let nC = core.length ? 1 : 0;
const single = total <= opt.per; // small scope: one agent writes every layer
if (!single) {
  for (let n = nE + nC; n <= Math.max(opt.max, nE + nC); n++) {
    let best = null;
    for (let e = e2e.length ? 1 : 0; e <= Math.min(e2e.length, n); e++) {
      const c = n - e;
      if ((core.length && !c) || c > core.length) continue;
      const m = Math.max(c ? sum(core) / c : 0, e ? sum(e2e) / e : 0);
      if (!best || m < best.m) best = { e, c, m };
    }
    if (!best) continue;
    (nE = best.e), (nC = best.c);
    if (best.m <= opt.per) break;
  }
}

// contiguous chunks of about equal weight; a boundary moves forward while the next case needs (Pre) one inside
function chunks(list, k) {
  if (k <= 1) return list.length ? [list] : [];
  const out = [];
  let cur = [];
  let left = cw(list);
  let groupsLeft = k;
  for (let i = 0; i < list.length; i++) {
    cur.push(list[i]);
    const target = left / groupsLeft;
    const next = list[i + 1];
    const tied = next && next.pre.some((p) => cur.some((c) => c.id === p));
    if (groupsLeft > 1 && cw(cur) >= target - cw([list[i]]) / 2 && next && !tied) {
      out.push(cur);
      left -= cw(cur);
      groupsLeft--;
      cur = [];
    }
  }
  if (cur.length) out.push(cur);
  return out;
}
const letters = "abcdefghij";
const groups = single ? [{ name: "all", cases: auto }] : [];
const coreChunks = single ? [] : chunks(core, nC);
coreChunks.forEach((g, i) => groups.push({ name: coreChunks.length > 1 ? `core-${letters[i]}` : "core", cases: g }));
const e2eChunks = single ? [] : chunks(e2e, nE);
e2eChunks.forEach((g, i) => groups.push({ name: e2eChunks.length > 1 ? `e2e-${letters[i]}` : "e2e", cases: g }));

// L01-E01..L01-E05 for consecutive numbers
function ids(list) {
  const parts = [];
  let run = [];
  const flush = () => {
    if (run.length > 2) parts.push(`${run[0].id}..${run[run.length - 1].id}`);
    else parts.push(...run.map((r) => r.id));
    run = [];
  };
  for (const c of list) {
    const m = c.id.match(/^(.*?)(\d+)$/);
    const prev = run[run.length - 1];
    const pm = prev?.id.match(/^(.*?)(\d+)$/);
    if (prev && m && pm && m[1] === pm[1] && Number(m[2]) === Number(pm[2]) + 1) run.push(c);
    else {
      if (run.length) flush();
      run = [c];
    }
  }
  if (run.length) flush();
  return parts.join(", ");
}
const files = (g) => {
  const ls = new Set(g.cases.map(layer));
  const f = [];
  const o = [];
  const sfx = g.name.includes("-") ? `-${g.name.split("-")[1]}` : "";
  if (ls.has("ut")) f.push(`\`${W}/ut/\` (\`*${sfx || ""}.test.*\`)`);
  if (ls.has("mount")) f.push(`\`${W}/mount/\``);
  if (ls.has("api")) (f.push(`\`${W}/api${sfx}.mjs\``), o.push(`\`${W}/api${sfx}/\``));
  if (ls.has("e2e")) (f.push(`\`${W}/e2e${sfx}.mjs\``), o.push(`\`${W}/e2e${sfx}/\``));
  return [f.join(" · "), o.join(" · ") || "—"];
};
const byLayer = (g) =>
  Object.entries(g.cases.reduce((m, c) => ((m[layer(c)] = (m[layer(c)] || 0) + 1), m), {}))
    .map(([l, k]) => `${l} ${k}`)
    .join(", ");
const writes = groups.filter((g) => g.cases.some((c) => /^y/i.test(c.writes.trim())));

// W/_split/<group>.md = cases.md with only the group's rows (header and conventions kept), so a writer reads its
// part, not the whole table. Rewritten on every split; cases.md stays the source.
const SPLIT = path.join(path.dirname(opt.file), "_split");
rmSync(SPLIT, { recursive: true, force: true });
if (!single) {
  mkdirSync(SPLIT, { recursive: true });
  const lines = readFileSync(opt.file, "utf8").split(/\r?\n/);
  const rowId = (l) => (l.startsWith("|") ? l.split("|")[1].trim() : null);
  const start = lines.findIndex((l, i) => l.startsWith("|") && /^\|[\s:|-]+\|$/.test(lines[i + 1] || ""));
  let end = start;
  while (end < lines.length && lines[end].startsWith("|")) end++;
  for (const g of groups) {
    const own = new Set(g.cases.map((c) => c.id));
    const outside = [...new Set(g.cases.flatMap((c) => c.pre).filter((p) => !own.has(p)))];
    const note = `> Group \`${g.name}\` of \`cases.md\` (core/split.mjs): only this group's rows; cases.md is the source.` +
      (outside.length ? ` Pre in another group (collect applies it, write no gate): ${outside.join(", ")}.` : "");
    const rows = lines.slice(start + 2, end).filter((l) => own.has(rowId(l)));
    writeFileSync(path.join(SPLIT, `${g.name}.md`), [...lines.slice(0, start), note, "", lines[start], lines[start + 1], ...rows, ""].join("\n"));
  }
}

console.log(`[vuong-test] split: ${auto.length} automated cases (weight ${total}) → ${groups.length} writer agent${groups.length > 1 ? "s" : ""}${manual.length ? ` · ${manual.length} manual (runbook, no agent)` : ""}`);
console.log("");
console.log(`| Agent | Cases (its rows: \`${W}/_split/<agent>.md\`) | Test file (own) | Out dir (own) | Notes (own) | Data |`);
console.log("|---|---|---|---|---|---|");
for (const g of groups) {
  const [tf, od] = files(g);
  const wy = g.cases.filter((c) => /^y/i.test(c.writes.trim())).length;
  console.log(`| \`${g.name}\` | ${g.cases.length} (${byLayer(g)}): ${ids(g.cases)} | ${tf} | ${od} | \`${W}/run-notes-${g.name}.md\` | ${wy ? `Writes = Y: ${wy}` : "read-only"} |`);
}
if (writes.length > 1)
  console.log(`\nWrites = Y in ${writes.length} groups (${writes.map((g) => g.name).join(", ")}): fine on a local server (core/run.mjs gives each dry run a fresh one); on a shared environment move those cases into one group.`);
// what test.config.json (cwd) already has, so the main session need not look it up
let cfg = null;
try {
  cfg = (await import("./config.mjs")).loadConfig("test.config.json");
} catch {
  /* no config here */
}
const e2eStack = (cfg?.stacks || []).find((x) => /playwright|e2e/i.test(`${x.id} ${x.stack}`));
const envs = Array.isArray(cfg?.environments) ? cfg.environments : Object.values(cfg?.environments || {});
const srv = envs.find((e) => e.server)?.server;
if (groups.some((g) => g.name.startsWith("e2e")))
  console.log(e2eStack?.each
    ? `E2E stack: "each" set (${e2eStack.each}) ✓ — a group dry-runs its own file with core/run.mjs <scope> --only e2e --files <its file>.`
    : `E2E stack: set "each": "${W}/e2e*.mjs", "run": "node {file}" in test.config.json before starting — a group dry-runs its own file with core/run.mjs <scope> --only e2e --files <its file>.`);
if (groups.length > 1 && srv)
  console.log(srv.portEnv
    ? `Server: portEnv ${srv.portEnv} set ✓ — a dry run finding the port busy gets its own server, none waits.`
    : `Server: no portEnv — dry runs queue for the one server. If "${srv.start}" reads its port from an env var and keeps its data per instance, add "portEnv": "<that var>".`);
