// Project file (R91): one vd-project.json per project holds the arguments every step needs, so a run is
// `ds.mjs --project vd-project.json` instead of a line of flags to remember. Flags given on the command line win.
//
// {
//   "version": 1,
//   "html": "screens.html",          // the source page (spec-to-html writes it); exactly one of "html" / "source"
//   "source": { "kind": "figma", "file": "My design", "link": "https://www.figma.com/design/<key>/<name>",
//               "page": "Screens", "screens": ["Login", "Home"] },
//                                    // Figma as the input instead of "html": kind (only "figma"), file (name), link
//                                    // (a figma.com /design/ or /file/ URL) are required; page (non-empty string) and
//                                    // screens (array of non-empty frame names) are optional
//   "root": ".screen",               // screens selector (omit for a vd-html v1 file: [data-vd-screen])
//   "widen": ".phone",               // element widened for width B (omit: [data-vd-widen] when the file has one)
//   "name": "...", "viewport": 390, "widenBy": 120, "webFonts": true,
//   "out": "build/vd-ds",            // ds.mjs output folder
//   "ids": "ids",                    // the ID ledger folder (ids.mjs); default <project folder>/ids
//   "rules": "vd-rules.json", "names": "vd-names.json", "allowlist": "vd-allowlist.json", "components": "vd-components.json",
//   "figma": { "out": "build/vd-figma", "file": "My design", "page": "Screens", "route": "bridge",
//               "cmpPage": "Components A2", "plan": "professional" },
//                                    // route "courier" (no Figma Desktop): plan makes ~400 KB batches (figma.mjs --batch-kb)
//   "shared": "../ds-shared", "app": "A2",
//                                    // shared design system folder (path) and this project's app code (required with
//                                    // "shared"; a letter then letters or digits, at most 8 characters)
//   "themes": { "Dark": "screens-dark.html" }   // more pages of the same screens in another theme: each one's :root
//                                              // colours become a mode of the Figma Role collection (figma.mjs --theme)
// }
//
// "components": the vd-components.json declarations (cmp.mjs). Leave it in: without it next.mjs stops at the
// components step until components.json is built. false = send the screens to Figma as plain layers, no components.
//
// "rules" / "allowlist" default to vd-rules.json / vd-allowlist.json next to the project file (once they exist).
//
// Paths are relative to the folder of the project file. Every key but version and html / source is optional; an unknown key is
// an error (a typo would otherwise be ignored silently).
//
// readProject(path) -> { path, dir, html | source, root?, ..., figma? } with absolute paths; throws ProjectError.
//   source is { kind: 'figma', file, link, page?, screens?, route? } (no path in it, nothing resolved). source.route
//   ('bridge' | 'courier') is how source.mjs reads the file; it is not figma.route (how the build is sent).
// sourceKind(project) -> 'html' | 'figma'.
// FIGMA_PART2: the sentence next.mjs and figma.mjs print for a Figma source (the Figma build comes with part 2).
// projectDefaults(project, have, wanted) -> { [option]: value } for the options in `wanted` the command line left out
//   (`have`: option name -> value given). A rules / names / allowlist / components file that does not exist yet is
//   left out (a new project has none), except for the commands that create it (answer: rules, approve: allowlist).
//   Plan 14: shared / app (ds.mjs --shared --app) and cmp-page (figma.cmpPage).
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export class ProjectError extends Error {}

export const PROJECT_VERSION = 1;
const SOURCE_KEYS = ['kind', 'file', 'link', 'page', 'screens', 'route'];
const FIGMA_LINK = /^https:\/\/(www\.)?figma\.com\/(design|file)\/[^/?#\s]+/;
const STR = ['html', 'root', 'widen', 'name', 'out', 'ids', 'rules', 'names', 'allowlist', 'components', 'shared', 'app'];
const PATHS = new Set(['html', 'out', 'ids', 'rules', 'names', 'allowlist', 'components', 'shared']);
const APP_CODE = /^[A-Za-z][A-Za-z0-9]{0,7}$/;
const NUM = ['viewport', 'widenBy'];
const DEFAULT_FILES = { rules: 'vd-rules.json', allowlist: 'vd-allowlist.json' };
const FIGMA = { out: 'path', file: 'string', page: 'string', route: ['bridge', 'courier'], cmpPage: 'string', plan: ['starter', 'professional', 'organization', 'enterprise'] };

// one sentence, two users: next.mjs (the last step of part 1) and figma.mjs plan|serve|check (refused with exit 2)
export const FIGMA_PART2 = "figma: building and editing in Figma comes with part 2; this project's screens are already in Figma";
// the courier read of a Figma source keeps its step in <out>/source/figma/state.json (written by source.mjs): one rule
// for source.mjs and next.mjs. courierState -> { step } | null; busy = a round is unfinished (step read | shots)
export function courierState(out) {
  try { const st = JSON.parse(readFileSync(join(out, 'source', 'figma', 'state.json'), 'utf8')); return st && typeof st.step === 'string' ? { step: st.step } : null; } catch { return null; }
}
export function courierBusy(out) { const st = out ? courierState(out) : null; return !!st && st.step !== 'done'; }
export function sourceKind(project) { return project && project.source ? project.source.kind : 'html'; }

function readSource(abs, v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ProjectError(`${abs}: "source" must be an object { "kind": "figma", "file": "...", "link": "..." }`);
  for (const k of Object.keys(v)) if (!SOURCE_KEYS.includes(k)) throw new ProjectError(`${abs}: unknown key "source.${k}" (known: ${SOURCE_KEYS.join(', ')})`);
  if (v.kind !== 'figma') throw new ProjectError(`${abs}: "source.kind" must be "figma"`);
  for (const k of ['file', 'link']) if (typeof v[k] !== 'string' || !v[k].trim()) throw new ProjectError(`${abs}: "source.${k}" must be a non-empty string`);
  if (!FIGMA_LINK.test(v.link)) throw new ProjectError(`${abs}: "source.link" must be a figma.com design URL (https://www.figma.com/design/<key>/...)`);
  if (v.page !== undefined && (typeof v.page !== 'string' || !v.page.trim())) throw new ProjectError(`${abs}: "source.page" must be a non-empty string`);
  if (v.screens !== undefined && (!Array.isArray(v.screens) || v.screens.some((x) => typeof x !== 'string' || !x.trim()))) throw new ProjectError(`${abs}: "source.screens" must be an array of non-empty strings (frame names)`);
  if (v.route !== undefined && v.route !== 'bridge' && v.route !== 'courier') throw new ProjectError(`${abs}: "source.route" must be "bridge" or "courier"`);
  const o = { kind: 'figma', file: v.file, link: v.link };
  if (v.route !== undefined) o.route = v.route;
  if (v.page !== undefined) o.page = v.page;
  if (v.screens !== undefined) o.screens = [...v.screens];
  return o;
}

export function readProject(path) {
  const abs = resolve(path);
  if (!existsSync(abs)) throw new ProjectError(`project file not found: ${abs}`);
  let j;
  try { j = JSON.parse(readFileSync(abs, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new ProjectError(`${abs}: not JSON (${e.message})`); }
  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new ProjectError(`${abs}: expected an object`);
  if (j.version !== PROJECT_VERSION) throw new ProjectError(`${abs}: "version" must be ${PROJECT_VERSION}`);
  const dir = dirname(abs);
  const out = { path: abs, dir };
  for (const [k, v] of Object.entries(j)) {
    if (k === 'version' || k === 'about') continue;
    if (k === 'components' && v === false) { out.components = false; continue; }
    if (STR.includes(k)) {
      if (typeof v !== 'string' || !v.trim()) throw new ProjectError(`${abs}: "${k}" must be a non-empty string${k === 'components' ? ' or false' : ''}`);
      if (k === 'app' && !APP_CODE.test(v)) throw new ProjectError(`${abs}: "app" must be a letter then letters or digits, at most 8 characters`);
      out[k] = PATHS.has(k) ? resolve(dir, v) : v;
    } else if (NUM.includes(k)) {
      if (typeof v !== 'number' || !(v > 0)) throw new ProjectError(`${abs}: "${k}" must be a number > 0`);
      out[k] = v;
    } else if (k === 'webFonts') {
      if (typeof v !== 'boolean') throw new ProjectError(`${abs}: "webFonts" must be true or false`);
      out.webFonts = v;
    } else if (k === 'source') {
      out.source = readSource(abs, v);
    } else if (k === 'figma') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ProjectError(`${abs}: "figma" must be an object`);
      out.figma = {};
      for (const [fk, fv] of Object.entries(v)) {
        if (!FIGMA[fk]) throw new ProjectError(`${abs}: unknown key "figma.${fk}" (known: ${Object.keys(FIGMA).join(', ')})`);
        if (typeof fv !== 'string' || !fv.trim()) throw new ProjectError(`${abs}: "figma.${fk}" must be a non-empty string`);
        if (Array.isArray(FIGMA[fk]) && !FIGMA[fk].includes(fv)) throw new ProjectError(`${abs}: "figma.${fk}" must be ${FIGMA[fk].map((x) => `"${x}"`).join(' or ')}`);
        out.figma[fk] = FIGMA[fk] === 'path' ? resolve(dir, fv) : fv;
      }
    } else if (k === 'themes') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ProjectError(`${abs}: "themes" must be an object { "<mode name>": "<page.html>" }`);
      out.themes = {};
      for (const [tk, tv] of Object.entries(v)) {
        if (!tk.trim() || tk.includes('=')) throw new ProjectError(`${abs}: "themes": bad mode name "${tk}"`);
        if (typeof tv !== 'string' || !tv.trim()) throw new ProjectError(`${abs}: "themes.${tk}" must be a non-empty string (a page path)`);
        out.themes[tk] = resolve(dir, tv);
      }
    } else {
      throw new ProjectError(`${abs}: unknown key "${k}" (known: version, about, ${[...STR, ...NUM, 'webFonts', 'source', 'figma', 'themes'].join(', ')})`);
    }
  }
  if (out.shared && !out.app) throw new ProjectError(`${abs}: "app" is required with "shared" (a short code such as A2)`);
  if (out.figma && out.figma.cmpPage !== undefined && out.figma.cmpPage === out.figma.page) throw new ProjectError(`${abs}: "figma.cmpPage" must differ from "figma.page"`);
  if (out.html && out.source) throw new ProjectError(`${abs}: give "html" or "source", not both`);
  if (!out.html && !out.source) throw new ProjectError(`${abs}: "html" or "source" is required`);
  // the files answer / approve create, when not named: next to the project file (DEFAULT_FILES). Set here only once
  // the file exists, so every reader finds what the creating step wrote; projectDefaults gives the path to the creator.
  for (const [k, f] of Object.entries(DEFAULT_FILES)) if (out[k] === undefined && existsSync(join(dir, f))) out[k] = join(dir, f);
  return out;
}

// option name (as the CLI spells it) -> project key
const OPT = { html: 'html', root: 'root', widen: 'widen', name: 'name', out: 'out', rules: 'rules', names: 'names', allowlist: 'allowlist',
  components: 'components', ids: 'ids', viewport: 'viewport', 'widen-by': 'widenBy', ds: 'out', shared: 'shared', app: 'app', 'cmp-page': 'figma.cmpPage' };
const OPTIONAL_FILES = new Set(['rules', 'names', 'allowlist', 'components']);

export function projectDefaults(project, have, wanted, { create = [] } = {}) {
  const d = {};
  for (const opt of wanted) {
    if (have[opt] !== undefined) continue;
    if (opt === 'no-webfonts') { if (project.webFonts === false) d[opt] = true; continue; }
    const k = OPT[opt];
    if (k && k.startsWith('figma.')) { const fv = project.figma && project.figma[k.slice(6)]; if (fv !== undefined) d[opt] = fv; continue; }
    const v = k && (project[k] !== undefined ? project[k] : k === 'ids' ? join(project.dir, 'ids')
      : DEFAULT_FILES[k] && create.includes(opt) ? join(project.dir, DEFAULT_FILES[k]) : undefined);
    if (v === undefined || v === false) continue;
    if (OPTIONAL_FILES.has(k) && !create.includes(opt) && !existsSync(v)) continue;
    d[opt] = typeof v === 'number' ? String(v) : v;
  }
  return d;
}
