#!/usr/bin/env node
// Shared design system step (plan 14 Task 7, spec §7.1): compare this app's design system with the shared one.
//
//   node core/shared.mjs --project <vd-project.json>
//
// The project needs "shared" (the hub folder) and "app" (its code). Reads <out>/tokens.json, components.json,
// token-map.json, spec-norm-<screen>.json, names.json and the hub (a missing hub folder is an empty hub: every item New, the
// case of the first app). Writes ONLY <out>/shared.json (R14-2):
//   { "v": 1, "app", "hub": <hubSig of the hub folder at compare ('empty' when missing)>, "items": [Item], "decide": <d>,
//     "confirm": <c> }
//   Item = compareHub item (hub-compare.mjs); with the saved vd-shared-choices.json next to the project file
//   (hub-choices.mjs openCounts, final review I6): decide = items with no default and no answer (Different), confirm =
//   items with a default never saved for this value (Same / New). The hub is never written here (the review page, Task 8).
// Exit codes: 0 done; 1 compareHub reported errors (listed, no shared.json written); 2 usage / setup error.
// Last line: shared: <s> same, <n> new, <x> different (<d> to decide, <c> to confirm): answer.mjs --project <p> --shared
//
// enrichComponents(components, { specs, map }) -> [component with `template`]: compareHub and the hub work on components with a
//   structure tree, components.json has only the template position. template = { t, kind?, bind?, kids } of the subtree of
//   spec-norm at the component's template node (the `default` state variant, else the first): t = the node's t, kind = its
//   `syn`, bind = { property: token path } from token-map.json (key = absolute node id), kids in order. specs =
//   { [screen]: spec-norm root }, map = token-map.json. A template that cannot be found leaves `template` out.
// appThemes(pages) -> { mode: { '--var': value } } of the project's `themes` pages (themeColors of each :root); throws
//   UsageError for a page that is missing. loadApp and ds.mjs (plan 14 Task 9) use it.
// loadApp(project) -> { app, tokens, components, themes, ledger, rel } the app side applyChoices and compareHub take
//   (rel = project file path relative to the hub, '/' separators); throws UsageError.
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readProject } from './project-file.mjs';
import { readHub, hubSig } from './hub.mjs';
import { compareHub } from './hub-compare.mjs';
import { readChoices, openItems, openCounts, CHOICES_FILE, CHOICE_DEFAULT } from './hub-choices.mjs';
import { readLedger } from './names-ledger.mjs';
import { ledgerFromTokens } from './tokens.mjs';
import { themeColors } from './figma-vars.mjs';

export class UsageError extends Error {}
export const SHARED_USAGE = 'usage: node core/shared.mjs --project <vd-project.json>';
const json = (x) => `${JSON.stringify(x, null, 1)}\n`;
const readJson = (p, what, optional = false) => {
  if (!existsSync(p)) { if (optional) return null; throw new UsageError(`${what} not found: ${p}`); }
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new UsageError(`${p}: not valid JSON (${e.message})`); }
};

const findNode = (n, id) => {
  if (!n || typeof n !== 'object') return null;
  if (n.id === id) return n;
  for (const k of n.kids || []) { const f = findNode(k, id); if (f) return f; }
  return null;
};
const tree = (n, screenMap) => {
  const o = { t: n.t ?? null };
  if (n.syn) o.kind = n.syn;
  const b = screenMap && screenMap[n.id];
  if (b && Object.keys(b).length) o.bind = { ...b };
  o.kids = (n.kids || []).map((k) => tree(k, screenMap));
  return o;
};

export function enrichComponents(components, { specs = {}, map = {} } = {}) {
  const list = Array.isArray(components) ? components : (components && components.components) || [];
  return list.map((c) => {
    const vs = c.variants || [];
    const v = vs.find((x) => !x.props || !x.props.state || x.props.state === 'default') || vs[0];
    const at = v && v.template;
    const root = at && specs[at.screen];
    const n = root && findNode(root, at.node);
    return n ? { ...c, template: tree(n, map[at.screen]) } : { ...c };
  });
}

// plan 14 Task 10 (spec §9.1, R14-5): which components of the app are the shared design system's and which are its own.
// componentSources(components, { app, hub, choices }) -> { [name]: 'shared' | 'private' }. components = enriched list
//   (enrichComponents); hub = readHub(); choices = readChoices() (vd-shared-choices.json). The compare items `component:<name>`
//   (compareHub) and the saved choices decide as ds.mjs sharedDesign does for tokens: a saved choice that still matches the
//   item (hub-choices.mjs openItems), else the group default (Same shared, New private, Different none = private).
//   Shared: shared / promote / edit-shared / merge-states / drop-states; private: private (or no answer).
// SHARED_CHOICES = the choices that make an item shared (next.mjs compares them with the src ds / cmp wrote).
// unprefixed(name, app) = name without the app prefix `<app>-` (the name a private component has in components.json).
export const SHARED_CHOICES = new Set(['shared', 'promote', 'edit-shared', 'merge-states', 'drop-states']);
export function componentSources(components, { app, hub, choices = {} } = {}) {
  const list = Array.isArray(components) ? components : (components && components.components) || [];
  const items = compareHub({ app, tokens: null, components: list, themes: {} }, hub || {}).items.filter((i) => i.kind === 'component');
  const saved = (choices && choices.choices) || choices || {};
  const open = new Set(openItems(items, saved).map((i) => i.id));
  const out = {};
  for (const it of items) {
    const c = open.has(it.id) ? CHOICE_DEFAULT(it) : saved[it.id].choice;
    out[it.name] = SHARED_CHOICES.has(c) ? 'shared' : 'private';
  }
  return out;
}
export const unprefixed = (name, app) => (String(name).startsWith(`${app}-`) ? String(name).slice(app.length + 1) : name);

const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');

export function appThemes(pages) {
  const themes = {};
  for (const [mode, file] of Object.entries(pages || {})) {
    if (!existsSync(file)) throw new UsageError(`theme page not found: ${file}`);
    themes[mode] = Object.fromEntries(Object.entries(themeColors(readFileSync(file, 'utf8'))).map(([k, v]) => [`--${k}`, v]));
  }
  return themes;
}

export function loadApp(project) {
  if (!project.shared || !project.app) throw new UsageError('the project needs "shared" (the shared design system folder) and "app" (its code)');
  if (!project.out) throw new UsageError('the project needs "out" (the ds output folder)');
  const out = project.out;
  const tokens = readJson(join(out, 'tokens.json'), 'tokens.json (run ds.mjs first)');
  const map = readJson(join(out, 'token-map.json'), 'token-map.json (run ds.mjs first)');
  const cmps = readJson(join(out, 'components.json'), 'components.json (run cmp.mjs first)', project.components === false);
  const specs = {};
  for (const f of readdirSync(out)) {
    const m = /^spec-norm-(.+)\.json$/.exec(f);
    if (m) specs[m[1]] = readJson(join(out, f), f);
  }
  // spec-norm files are named by safe(screen id); components.json and token-map.json use the screen id itself
  const bySafe = Object.fromEntries(Object.keys(map).map((id) => [safe(id), id]));
  const specsById = {};
  for (const [k, v] of Object.entries(specs)) specsById[bySafe[k] ?? k] = v;
  for (const c of (cmps && cmps.components) || []) for (const v of c.variants || []) {
    const sc = v.template && v.template.screen;
    if (sc !== undefined && specsById[sc] === undefined && specs[safe(sc)]) specsById[sc] = specs[safe(sc)];
  }
  const themes = appThemes(project.themes);
  const rel = relative(project.shared, project.path).split(sep).join('/');
  // a private component is named <app>-<name> in components.json (cmp.mjs with a shared design system): compare by its own name
  const own = (cmps && cmps.components || []).map((c) => (c.src === project.app ? { ...c, name: unprefixed(c.name, project.app) } : c));
  return { app: project.app, tokens, components: enrichComponents(own, { specs: specsById, map }), themes, ledger: readLedger(join(out, 'names.json')) || ledgerFromTokens(tokens), rel };
}

export async function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  try {
    let o;
    try { o = parseArgs({ args: argv, options: { project: { type: 'string' } }, strict: true, allowPositionals: false }).values; } catch (e) { throw new UsageError(e.message); }
    if (!o.project) throw new UsageError('--project is required');
    let project;
    try { project = readProject(resolve(deps.cwd || process.cwd(), o.project)); } catch (e) { throw new UsageError(e.message); }
    const a = loadApp(project);
    const hub = readHub(project.shared);
    const r = compareHub({ app: a.app, tokens: a.tokens, components: a.components, themes: a.themes }, hub);
    if (r.errors.length) {
      for (const e of r.errors) err(`error: ${e}`);
      return 1;
    }
    const { decide, confirm } = openCounts(r.items, readChoices(join(project.dir, CHOICES_FILE)));
    writeFileSync(join(project.out, 'shared.json'), json({ v: 1, app: a.app, hub: hubSig(project.shared), items: r.items, decide, confirm }));
    const n = (g) => r.items.filter((i) => i.group === g).length;
    log(`shared: ${n('same')} same, ${n('new')} new, ${n('diff')} different (${decide} to decide, ${confirm} to confirm): answer.mjs --project ${o.project} --shared`);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`error: ${e.message}\n${SHARED_USAGE}`); return 2; }
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
