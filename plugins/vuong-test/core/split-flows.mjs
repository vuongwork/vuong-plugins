#!/usr/bin/env node
// Split flows.md into parallel step-4 writer groups, the same way every time, 0 tokens (run as `split.mjs W/flows.md`).
//
//   node split.mjs W/flows.md [--per <flow items per writer, default 150>] [--max <writers, default 4>]
//
// A flow item is a row of a `| Ref |` table (E…, B…, F…). Items are grouped as cases-summary.mjs groups them: an
// entry point with everything (transitively) `Under` it — a group never splits. Groups stay in flows.md order and
// are cut into about equal runs of items: one writer per `--per` items. Cost first: each extra writer re-reads
// the inputs and the groups overlap (measured on 125 items, 5 writers vs 1: 2.26 vs 0.98 USD, 130 vs 79 cases, the
// main session fixing data-plan conflicts, for −17% time), so a scope under --per stays with one writer.
// Writes W/_split4/<writer>.md (flows.md with only the writer's rows; headings and notes kept) and
// W/_split4/groups.json (merge-cases.mjs reads it), and prints the table to suggest to the user.
// Each writer writes W/_cases/<writer>.md; `node merge-cases.mjs W` builds cases.md, data-plan.md and the new
// BA questions of spec-sources.md from them.
import path from "node:path";
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { rawCells, tableSpans, normCell } from "./parsers.mjs";

export function splitFlows(file, { per = 150, max = 4 } = {}) {
  const W = path.dirname(file);
  const Wp = W.replace(/\\/g, "/");
  const lines = readFileSync(file, "utf8").split(/\r?\n/);
  // items in document order: ref → { line, under }
  const items = new Map();
  for (const t of tableSpans(lines)) {
    const h = t.header.map(normCell);
    if (h[0] !== "ref") continue;
    const u = h.indexOf("under");
    for (const li of t.rows) {
      const c = rawCells(lines[li]);
      const ref = normCell(c[0]).toUpperCase();
      if (ref && !items.has(ref)) items.set(ref, { line: li, under: u >= 0 ? c[u] : "" });
    }
  }
  const rootOf = (ref, seen = new Set()) => {
    const it = items.get(ref);
    if (!it?.under || seen.has(ref)) return ref;
    seen.add(ref);
    const first = it.under.replace(/`/g, "").split(/[\s,/;–-]+/).map((x) => x.toUpperCase()).find((x) => items.has(x));
    return first ? rootOf(first, seen) : ref;
  };
  const roots = new Map(); // root → refs, in order of the root's first item
  for (const ref of items.keys()) {
    const r = rootOf(ref);
    (roots.get(r) || roots.set(r, []).get(r)).push(ref);
  }
  // roots in the order of their entry point (E1, E2 … as listed), then the rest
  const order = [...roots.keys()].sort((a, b) => items.get(a).line - items.get(b).line);
  const total = items.size;
  const n = Math.max(1, Math.min(max, Math.ceil(total / per), order.length));
  // contiguous runs of roots with about total / n items each
  const groups = [];
  let cur = [];
  let left = total;
  for (let i = 0; i < order.length; i++) {
    cur.push(order[i]);
    const size = cur.reduce((k, r) => k + roots.get(r).length, 0);
    const target = left / (n - groups.length);
    const nextSize = order[i + 1] ? roots.get(order[i + 1]).length : 0;
    if (groups.length < n - 1 && order[i + 1] && (size >= target || size + nextSize / 2 > target)) {
      groups.push(cur);
      left -= size;
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);
  const letters = "abcdefghij";
  const named = groups.map((g, i) => ({ name: groups.length > 1 ? `cases-${letters[i]}` : "cases", roots: g, refs: g.flatMap((r) => roots.get(r)) }));

  const SPLIT = path.join(W, "_split4");
  rmSync(SPLIT, { recursive: true, force: true });
  if (named.length > 1) {
    mkdirSync(SPLIT, { recursive: true });
    const lineOf = new Map([...items].map(([ref, it]) => [it.line, ref]));
    for (const g of named) {
      const own = new Set(g.refs);
      const others = named.filter((x) => x !== g).map((x) => `\`${x.name}\` ${x.roots[0]}…${x.roots[x.roots.length - 1]}`);
      const note = `> Writer \`${g.name}\` of \`flows.md\` (core/split.mjs): only its flow items — each needs a case or a Not covered row in \`${Wp}/_cases/${g.name}.md\`. Other items belong to ${others.join(", ")}; flows.md is the source.`;
      const body = lines.filter((l, i) => !lineOf.has(i) || own.has(lineOf.get(i)));
      const at = body.findIndex((l) => /^#\s/.test(l));
      body.splice(at + 1, 0, "", note);
      writeFileSync(path.join(SPLIT, `${g.name}.md`), body.join("\n"));
    }
    writeFileSync(path.join(SPLIT, "groups.json"), JSON.stringify(named.map((g) => ({ name: g.name, refs: g.refs })), null, 1));
  }

  console.log(`[vuong-test] split: ${total} flow items → ${named.length} step-4 writer${named.length > 1 ? "s" : ""}${named.length > 1 ? ` (≤ ${per} items each, speed first)` : ` (≤ ${per} items: one writer writes cases.md and data-plan.md itself)`}`);
  if (named.length < 2) return named;
  console.log("");
  console.log(`| Agent | Flow items (its rows: \`${Wp}/_split4/<agent>.md\`) | Writes (own) |`);
  console.log("|---|---|---|");
  for (const g of named) console.log(`| \`${g.name}\` | ${g.refs.length}: ${g.roots.join(", ")} (with their branches) | \`${Wp}/_cases/${g.name}.md\` |`);
  console.log(`\nBefore starting: \`node <plugin>/core/sync-tables.mjs ${Wp}\` once (the writers do not run it). After all return: \`node <plugin>/core/merge-cases.mjs ${Wp}\` → cases.md, data-plan.md, new BA questions in spec-sources.md.`);
  return named;
}
