// Edits of cases.md made from the step-5 page (cases-page.mjs POST /fix), as pure text → text functions.
// Each keeps the file's line ending and touches one table row:
//   addNotCovered(md, ref, reason) — a row `| ref | reason |` in "## Not covered" (the section is added when missing)
//   setSource(md, id, source)      — the Source cell of case `id`
// A value must be one line without `|` (it would break the table); BLOCKED_PREFIX + reason marks an assumption case
// that runs as BLOCKED (cases-check.mjs isBlocked).
import { rawCells, rowLine, tableSpans, normCell } from "./parsers.mjs";

export const BLOCKED_PREFIX = "assumption — BLOCKED: ";

/** One line, no `|`, 1..300 characters — else the reason why not. */
export function badValue(v, what) {
  if (typeof v !== "string" || !v.trim()) return `${what} is empty`;
  if (/[|\r\n]/.test(v)) return `${what} must be one line without "|"`;
  if (v.trim().length > 300) return `${what} is longer than 300 characters`;
  return "";
}

const split = (md) => ({ eol: /\r\n/.test(md) ? "\r\n" : "\n", lines: md.split(/\r?\n/) });

export function addNotCovered(md, ref, reason) {
  const { eol, lines } = split(md);
  const row = rowLine([ref.trim(), reason.trim()]);
  const t = tableSpans(lines).find((x) => ["flow ref", "inventory ref"].includes(normCell(x.header[0])));
  if (t) {
    const after = t.rows.length ? t.rows[t.rows.length - 1] : t.start + 1;
    lines.splice(after + 1, 0, row);
    return lines.join(eol);
  }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
  lines.push("", "## Not covered", "", "| Flow ref | Reason |", "|---|---|", row, "");
  return lines.join(eol);
}

export function setSource(md, id, source) {
  const { eol, lines } = split(md);
  const t = tableSpans(lines).find((x) => normCell(x.header[0]) === "id");
  if (!t) throw new Error("no case table in cases.md");
  const col = t.header.findIndex((h) => normCell(h) === "source");
  if (col < 0) throw new Error("the case table has no Source column");
  const at = t.rows.find((i) => normCell(rawCells(lines[i])[0]) === normCell(id));
  if (at === undefined) throw new Error(`case ${id} not found`);
  const cells = rawCells(lines[at]);
  while (cells.length < t.header.length) cells.push("");
  cells[col] = source.trim();
  lines[at] = rowLine(cells);
  return lines.join(eol);
}
