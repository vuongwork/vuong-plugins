// Where the documents cited in cases.md live, for the "copy path" of the step-5 page: from the Sources table of
// W/spec-sources.md (`| # | Source | Kind | Location (file / sheet / cell) | …`). Keys (lower case): the `#` code (S2),
// the Source name and the file's base name; value: the absolute path when the file is found (as written, relative to
// the repo root — the nearest folder up from W with test.config.json or .git — or to W), else the location as written.
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { tablesStartingWith } from "./parsers.mjs";

const clean = (s = "") => s.replace(/`/g, "").trim();

/** The repo root of a folder: the nearest folder up with test.config.json or .git (else the folder itself). */
export function repoRoot(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    if (existsSync(path.join(d, "test.config.json")) || existsSync(path.join(d, ".git"))) return d;
    if (path.dirname(d) === d) return path.resolve(dir);
  }
}

/** Map key → path for the work folder W (empty when there is no spec-sources.md). */
export function sourcePaths(W) {
  const out = new Map();
  const file = path.join(W, "spec-sources.md");
  if (!existsSync(file)) return out;
  const root = repoRoot(W);
  for (const t of tablesStartingWith(readFileSync(file, "utf8"), "#"))
    for (const r of t.rows) {
      const locKey = Object.keys(r).find((k) => k.startsWith("location"));
      const loc = clean((r[locKey] || "").split("›")[0]);
      if (!loc) continue;
      const found = [path.resolve(root, loc), path.resolve(W, loc)].find((p) => existsSync(p));
      const value = path.isAbsolute(loc) || !found ? loc : found;
      for (const k of [clean(r["#"]), clean(r.source), path.basename(loc)]) if (k) out.set(k.toLowerCase(), value);
    }
  return out;
}

/** The document part of a Source cell ("SRS.xlsx › Order!E28 (R4)" → "SRS.xlsx"), or "" for assumption / a person. */
export const sourceDoc = (source = "") => {
  const head = clean(source.split("›")[0]).replace(/\s*\(.*\)\s*$/, "");
  return /assumption/i.test(head) ? "" : head;
};
