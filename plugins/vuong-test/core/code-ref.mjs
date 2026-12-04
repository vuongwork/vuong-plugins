// Finds where design IDs (vuong-design `data-vd-id` values) sit in the source tree: file:line, for failed cases.
//
//   codeRefs(ids, roots, { attr = "data-vd-id", max = 5, base = roots[0] })
//        -> Map<id, { refs: { file, line }[], more: number }>
//   One pass: every file under the roots (extensions below; skipping node_modules .git dist build out coverage test-work
//   .next .nuxt at any depth) is read once and tested for every ID. A line counts when it has `attr="ID"`, `attr='ID'`,
//   `attr={"ID"}` or `attr: "ID"` (attr may itself be quoted, as an object key). `file` is relative to `base` (the repo root), forward slashes. refs are capped at `max`
//   per ID, `more` counts the rest. Unreadable files and missing roots are skipped silently.
//
//   sourceDirs(root, ui)  -> string[]   dirs to search, relative to the repo root: test.config.json `ui.sourceDirs`, else ["src"] when
//                                       <root>/src exists, else [""] (the repo root). The one place of that default.
//
//   addDesign(cases, tests, W, resultsDir) -> cases   failed cases get `design` (see the function); used by collect.mjs.
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { parseCaseId, anchorKind } from "./case-id.mjs";
import { findDesignData, designIndex } from "./design-data.mjs";
import { loadConfig } from "./config.mjs";
import { repoRoot } from "./source-paths.mjs";

const EXT = new Set([".js", ".jsx", ".ts", ".tsx", ".vue", ".svelte", ".html", ".astro", ".cshtml", ".jsp", ".erb"]);
const SKIP = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", "test-work", ".next", ".nuxt"]);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Dirs (relative to the repo root) searched for design IDs: ui.sourceDirs, else `src` when it exists, else the repo root. */
export function sourceDirs(root, ui = {}) {
  if (Array.isArray(ui.sourceDirs) && ui.sourceDirs.length) return ui.sourceDirs;
  return existsSync(path.join(root, "src")) ? ["src"] : [""];
}

export function codeRefs(ids, roots, { attr = "data-vd-id", max = 5, base = roots[0] } = {}) {
  const out = new Map(ids.map((id) => [id, { refs: [], more: 0 }]));
  if (!ids.length) return out;
  // one regex for the attribute + any ID; the captured ID picks the entry
  const re = new RegExp(`${esc(attr)}["']?\\s*(?:=\\s*\\{?\\s*|:\\s*)(["'])(${ids.map(esc).join("|")})\\1`, "g");
  const walk = (dir) => {
    let ents;
    try {
      ents = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of ents.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) walk(p);
        continue;
      }
      if (!e.isFile() || !EXT.has(path.extname(e.name))) continue;
      let text;
      try {
        text = readFileSync(p, "utf8");
      } catch {
        continue;
      }
      if (!text.includes(attr)) continue;
      const rel = path.relative(base, p).split(path.sep).join("/");
      text.split("\n").forEach((line, i) => {
        if (!line.includes(attr)) return;
        re.lastIndex = 0;
        const seen = new Set();
        for (let m; (m = re.exec(line)); ) {
          if (seen.has(m[2])) continue;
          seen.add(m[2]);
          const o = out.get(m[2]);
          if (o.refs.length < max) o.refs.push({ file: rel, line: i + 1 });
          else o.more++;
        }
      });
    }
  };
  for (const r of roots) walk(r);
  return out;
}

/**
 * Adds `design` to the FAILED cases of results.json that have at least one design ID to search (the case's UI column +
 * `uiIds` of its tests): { frame, ids: [{ id, frame, size, box, image }], code: { [id]: { refs, more } } }.
 *   frame = the case anchor when it is a frame of design-data, else the frame of the first ID found in design-data, else null.
 *   ids   = searched IDs present in design-data (a frame code gives the screen size as box); size = {w,h} of its
 *           screen (the report scales the crop by it); image = the screen image
 *           (`image` field, else <frame>.png, next to design-data.json) relative to `resultsDir`, null when missing.
 *   code  = codeRefs for every searched ID (also IDs not in design-data). Source dirs and attribute come from the
 *           test.config.json `ui` block (defaults: sourceDirs() above, "data-vd-id").
 * One tree pass for all failed cases together. `cases` is returned as new objects.
 */
export function addDesign(cases, tests, W, resultsDir) {
  const root = repoRoot(W);
  let ui = {};
  const cfgFile = path.join(root, "test.config.json");
  if (existsSync(cfgFile)) {
    try {
      ui = loadConfig(cfgFile, { strict: false }).ui || {};
    } catch {
      /* unreadable config: defaults */
    }
  }
  const attr = ui.idAttr || "data-vd-id";
  const idsOf = (c) => [...new Set([...c.ui, ...tests.filter((t) => t.ids.includes(c.id)).flatMap((t) => t.uiIds || [])])];
  const failed = cases.filter((c) => c.status === "failed" && idsOf(c).length);
  if (!failed.length) return cases;
  const dd = findDesignData(W);
  const index = dd ? designIndex(dd.data) : null;
  const screen = (frame) => dd?.data.screens?.find((s) => s.code === frame);
  const all = [...new Set(failed.flatMap(idsOf))];
  const code = codeRefs(all, sourceDirs(root, ui).map((d) => path.resolve(root, d)), { attr, base: root });
  const entry = (id) => {
    if (!index) return null;
    if (index.ids.has(id)) {
      const n = index.ids.get(id);
      return { id, frame: n.frame, size: screen(n.frame)?.size ?? null, box: n.box };
    }
    const s = index.frames.has(id) && screen(id);
    return s ? { id, frame: id, size: s.size ?? null, box: { x: 0, y: 0, w: s.size?.w ?? null, h: s.size?.h ?? null } } : null;
  };
  const image = (frame) => {
    const f = path.join(dd.dir, screen(frame)?.image || `${frame}.png`);
    return existsSync(f) ? path.relative(resultsDir, f).split(path.sep).join("/") : null;
  };
  return cases.map((c) => {
    if (!failed.includes(c)) return c;
    const ids = idsOf(c).map(entry).filter(Boolean).map((e) => ({ ...e, image: image(e.frame) }));
    const anchor = parseCaseId(c.id)?.anchor;
    const frame = anchor && index && anchorKind(anchor, index.frames) === "frame" ? anchor : ids[0]?.frame ?? null;
    return { ...c, design: { frame, ids, code: Object.fromEntries(idsOf(c).map((id) => [id, code.get(id)])) } };
  });
}
