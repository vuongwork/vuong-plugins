#!/usr/bin/env node
// Fill cells of a markdown table from a small table, so nobody edits many rows by hand or through `sed -i`.
//
//   node fill-rows.mjs <target.md> <fill.md>
//
// fill.md holds one or more tables. The first column names the key column of a target table (e.g. `#`, `ID`,
// `Ref`); the others name the columns to set. Each fill row sets those cells of the target row whose key cell is the
// same (backticks and spaces ignored). Other cells and rows stay as they are. Example, for W/existing-tests.md:
//
//   | # | Case | Matches Expected? |
//   |---|---|---|
//   | T2 | L01-U04 | yes: 0.5 = 0.5 |
//   | T3 | L01-U05 | no: 0.5 ≠ 0 |
//
// Exit 1 (target unchanged) when a key or a column is not found in the target; 2 = usage.
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { rawCells, rowLine, tableSpans, normCell } from "./parsers.mjs";

const [target, fill] = process.argv.slice(2);
if (!target || !fill || !existsSync(target) || !existsSync(fill)) {
  console.error("usage: fill-rows.mjs <target.md> <fill.md>");
  process.exit(2);
}
const text = readFileSync(target, "utf8");
const eol = text.includes("\r\n") ? "\r\n" : "\n";
const lines = text.split(/\r?\n/);
const fillLines = readFileSync(fill, "utf8").split(/\r?\n/);
const targets = tableSpans(lines);
const problems = [];
let set = 0;
for (const f of tableSpans(fillLines)) {
  const [key, ...cols] = f.header.map(normCell);
  const t = targets.find((x) => {
    const h = x.header.map(normCell);
    return h.includes(key) && cols.every((c) => h.includes(c));
  });
  if (!t) {
    problems.push(`no table in ${target} with columns ${f.header.join(", ")}`);
    continue;
  }
  const h = t.header.map(normCell);
  const k = h.indexOf(key);
  for (const li of f.rows) {
    const fc = rawCells(fillLines[li]);
    const row = t.rows.find((r) => normCell(rawCells(lines[r])[k]) === normCell(fc[0]));
    if (row == null) {
      problems.push(`${f.header[0]} ${fc[0]}: no such row`);
      continue;
    }
    const cells = rawCells(lines[row]);
    while (cells.length < h.length) cells.push("");
    cols.forEach((c, i) => (cells[h.indexOf(c)] = fc[i + 1] ?? ""));
    lines[row] = rowLine(cells);
    set++;
  }
}
for (const p of problems) console.log(`ERROR ${p}`);
if (problems.length) {
  console.log(`[vuong-test] fill-rows: ${problems.length} problem(s), ${target} not changed`);
  process.exit(1);
}
writeFileSync(target, lines.join(eol));
console.log(`[vuong-test] fill-rows: ${set} row(s) filled in ${target}`);
