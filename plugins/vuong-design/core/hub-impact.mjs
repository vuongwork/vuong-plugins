// Screens a shared change touches (plan 14 Task 6, spec §7.3). Reads files only through the apps' projects.
//
// affectedScreens(hub, change: [item id]) -> [{ app, screens: [code] }], apps sorted by app code, screens sorted, apps with
//   no screen left out. hub = readHub(dir) (hub.apps entries { app, project, uses }, project relative to the hub; projectOf).
//   For each app: readProject(project).out -> token-map.json ({ screen: { node: { prop: token path } } }: a screen is
//   affected when a node maps to the token path of a `role:<path>` id, unless its tokens.json gives that role a src other than
//   shared: the app kept it for itself, Task 11) and components.json (components[].variants[].nodes[]
//   .screen: the screens that hold an instance of a `component:<name>` id, matched by the exact shared name). Primitive ids
//   are not looked up (a primitive id is its value, so a changed value is another item). An app whose project or files are
//   missing or unreadable is left out.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readProject } from './project-file.mjs';
import { projectOf } from './hub.mjs';
import { stripAppPrefix } from './hub-compare.mjs';

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const readJson = (p) => { try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')) : null; } catch { return null; } };

export function affectedScreens(hub, change) {
  const roles = new Set(), comps = new Set();
  for (const id of change || []) {
    if (id.startsWith('role:')) roles.add(id.slice(5));
    else if (id.startsWith('component:')) comps.add(id.slice(10));
  }
  if (!roles.size && !comps.size) return [];
  const out = [];
  for (const e of [...(hub.apps || [])].sort((a, b) => cmp(a.app, b.app))) {
    let proj;
    try { proj = readProject(projectOf(hub.dir, e)); } catch { continue; }
    if (!proj.out) continue;
    const screens = new Set();
    const map = roles.size ? readJson(join(proj.out, 'token-map.json')) : null;
    // plan 14 Task 11: a role this app kept for itself (its tokens.json src is the app code) keeps its path: not affected
    const toks = roles.size ? readJson(join(proj.out, 'tokens.json')) : null;
    const own = (p) => { const t = String(p).split('.').reduce((g, s) => (g && typeof g === 'object' ? g[s] : undefined), toks); const src = t && t.$extensions && t.$extensions['vuong-design'] && t.$extensions['vuong-design'].src; return src !== undefined && src !== 'shared'; };
    for (const [screen, nodes] of Object.entries(map || {})) {
      if (Object.values(nodes || {}).some((props) => Object.values(props || {}).some((p) => typeof p === 'string' && !own(p) && (roles.has(p) || roles.has(stripAppPrefix(p, e.app)))))) screens.add(screen);
    }
    const cj = comps.size ? readJson(join(proj.out, 'components.json')) : null;
    for (const c of (cj && cj.components) || []) {
      if (!comps.has(c.name)) continue;
      for (const v of c.variants || []) for (const n of v.nodes || []) if (n.screen !== undefined) screens.add(String(n.screen));
    }
    if (screens.size) out.push({ app: e.app, screens: [...screens].sort(cmp) });
  }
  return out;
}
