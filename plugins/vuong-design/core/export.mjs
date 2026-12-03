#!/usr/bin/env node
// export step (plan 6 Task 9, spec 11): design-data.json and the numbered screen images, after figma check.
//
//   node core/export.mjs --project vd-project.json
//   node core/export.mjs --out <figma.mjs --out folder> [--ids <ID ledger folder>] [--allowlist <json>] [--no-images]
//
// Writes <figma out>/figma/export/design-data.json (schemas/design-data.v1, checked before writing), tokens.json (a byte
// copy of the ds folder's; ds.file = 'tokens.json', so the export folder is self-contained) and, per screen with
// a shot (shot-<screen>.png of figma.mjs shots / serve --shots), <screen>.png: the shot with a label '<section>-<NN>' at
// the top-left of every content node (no layout node, no screen or section root), only at the template of a list (copies
// carry the template's ID). Labels are >= 12 px high when the image is shown 900 px wide and never overlap: a label that
// has to move from its node gets a leader line. A screen where they do not all fit near their node gets one more image
// per section (<screen>.<section>.png, the section cut out and labelled again; '.' is in no screen or section code, so
// no file name meets another screen's). A section still crowded is cut in halves side by side (narrower: bigger labels
// relative to the screen) down to 240 screen px: <screen>.<section>.<k>.png. Images whose labels still overlap are
// listed on stdout and in the screen's imagesCrowded (the whole-screen image of a split screen is an overview: its
// labels may overlap). Every *.png of the previous export is removed first; design-data.json is written before the
// images and again with their paths. A warning names the screens edited by hand (check / ingest, or nodes added by
// hand in the ledger) with a shot but no scan since (pending scan job, or no scan of the current build); a screen never
// edited is not named (next.mjs leads to its scan). No Figma call: the images are drawn by
// the local Chromium (browser.mjs, VD_PLAYWRIGHT_FROM); without Playwright design-data.json is written and the images
// are skipped (one stdout line).
//
// Refuses (exit 1, one line naming the step to run) while: a screen has no ledger (ids.mjs); IDs are proposed or
// questions are open (pending matches, IDs gone from the HTML, components; answer.mjs --ids); the last scan found hand
// edits the ledger does not have yet (ids.mjs, then answer.mjs --ids); a screen is not built; an ids batch is planned
// but not ingested, or official IDs are not written to Figma yet (figma.mjs plan, send the ids batch); a screen edited
// by hand has no usable scan (figma.mjs scan); a node uses a CSS variable tokens.json cannot resolve (token-vars.mjs
// varIndex / unresolvedVars, in blocker: kind 'vars', run ds.mjs). No tokens.json: no ds, no check.
//
// Data per screen (designData): source 'scan' when the screen was edited by hand (check / ingest reported it edited, its
// ledger has nodes or list items added in Figma, its last scan found changes, or a node was moved in Figma), else
// 'build'. build: Figma ids and boxes (width A, relative to the screen frame) from the build readback (figma-check
// decode), the ledger's Figma id and the HTML box when the readback lacks a node. scan: from the last scan
// (hand-<screen>.json): boxes, parents, Figma ids. Tokens (from ir.json `tok`, grouped by tokensOf) and cmp for the HTML
// nodes; a node added by hand has neither. Only official IDs are exported (the refusals above make every live ID
// official). Before writing, checkRefs checks what the schema cannot: an ID once per screen, a component or component
// node ID once across all components and never a screen node's ID, and that every parent, loop,
// loop template / parent loop, section root, component and component node named resolves.
//
// Per node `tol` [dx, dy, dw, dh] (export-tol.mjs tolOf): the Figma rounding the user approved in the allowlist
// (--allowlist <json>; with --project the project's allowlist, a file that does not exist gives no tol). A file given
// that cannot be read (missing, not JSON, not a list) is a usage error (exit 2, one line naming the file).
// No tokens.json in the ds folder: the export/tokens.json of an earlier export is removed (design-data has no ds).
//
// designData({ ledger, decoded, scans, components, ir, edited, project, generatedAt, cmpFigma, ds, tol }) -> design data
//   tol = { [screen code]: { [ID or '<ID>|<i>' of a list copy]: [dx, dy, dw, dh] } } (tolOf per screen); copies[k].tol
//   ledger = readLedger(); decoded = { [screen code]: N } (N[IR path] = { fid, A, B }); scans = { [screen code]: hand
//   file }; edited = Set of screen codes; cmpFigma = { [component key]: Figma id }; components (components.json: only each entry's `src`, written as component.src when the project has a shared design system)
//   (the ledger has the component keys).
// screenSource({ L, hand, edited }) -> 'build' | 'scan'
// tokensOf(tok) -> { color?, text?, spacing?, radius?, effect? }   unique token names per group, in property order
// checkRefs(data) -> [message]
// labelsFor(L, screen) -> [{ text: 'IN-01', box, section }]   screen = a designData screen (its node boxes)
// placeLabels(labels, { width, pngW, pngH, docWidth = 900, reach = 4 }) -> { items: [{ text, section, x, y, w, h, ax,
//   ay, moved }], ok, lh, fs }   in png pixels (png = the screen at pngW / width); ok = every label placed without overlap
//   within `reach` label heights of its node.
// numberedShot(browser, png, labels, { docWidth = 900, width, sections: [{ code, box }] }) -> { png, split, parts:
//   [{ section, tile (1.. or null), png, ok, crop }], items, ok }
// exportContext(out, idsDir?, dsDir?) -> { F, st, dsDir, ir, dir, ledger, hands, rawOf, edited, handOk }   what export
//   reads (next.mjs too); blocker(ctx + { cmd }) -> { kind: 'ids' | 'approve' | 'hand' | 'build' | 'send' | 'plan' |
//   'scan' | 'vars', why } | null   why export would refuse; idsWaiting(ledger,
//   codes) -> [screen label]; scanState(ctx) -> { pending, unscanned }   (next.mjs steps ids, figma-ids, figma-scan, export)
// main(argv, { log, now, launchBrowser }) -> exit code (0 written, 1 refused / data check failed, 2 usage).
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readProject, projectDefaults } from './project-file.mjs';
import { readAllowlist } from './layout.mjs';
import { tolOf } from './export-tol.mjs';
import { readLedger } from './ids-ledger.mjs';
import { screenCode } from './ids-format.mjs';
import { handNodes } from './ids-hand.mjs';
import { decode, pngSize } from './figma-check.mjs';
import { classifyScan, handCounts } from './figma-ids.mjs';
import { idsJobs } from './figma.mjs';
import { readHandFiles } from './ids.mjs';
import { checkSchema, loadSchema } from './schema-check.mjs';
import { varIndex, unresolvedVars } from './token-vars.mjs';
import { launchBrowser as defaultLaunch, SetupError } from './browser.mjs';
import { timed } from './runs.mjs';

class UsageError extends Error {}
const USAGE = 'usage: node core/export.mjs --project <vd-project.json> | --out <figma.mjs out folder> [--ids <ID ledger folder>] [--allowlist <json>] [--no-images]';
const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');
const r2 = (v) => Math.round(v * 100) / 100 + 0;
const boxOf = (a) => ({ x: r2(a[0]), y: r2(a[1]), w: r2(a[2]), h: r2(a[3]) });

// ---- tokens ----
const GROUPS = [['color', /^(bg|color|border|fill|stroke|outline)/], ['text', /^(font|line|letter|text|word)/], ['spacing', /^(padding|margin|gap|rowGap|columnGap|colGap|inset)/],
  ['radius', /^radius/], ['effect', /^(shadow|blur|opacity|effect)/]];
export function tokensOf(tok) {
  const out = {};
  for (const [k, v] of Object.entries(tok || {})) {
    if (typeof v !== 'string' || !v) continue;
    const g = GROUPS.find(([, re]) => re.test(k));
    if (!g) continue;
    const list = (out[g[0]] ||= []);
    if (!list.includes(v)) list.push(v);
  }
  return out;
}

// ---- source of a screen ----
const CHANGES = ['added', 'copies', 'deleted', 'moved', 'unwritten'];
const live = (e) => e.status !== 'deleted';
export { handNodes };
// a node whose ledger parent is not the ID of its HTML parent: moved in Figma (applyHand set the Figma parent)
function movedInFigma(L) {
  const idOf = new Map();
  for (const e of L.nodes) { if (e.node != null) idOf.set(e.node, e.id); for (const c of e.copies || []) if (c.node != null) idOf.set(c.node, e.id); }
  return L.nodes.some((e) => {
    if (!live(e) || e.origin !== 'html' || e.node == null || !String(e.node).includes('.')) return false;
    const p = idOf.get(String(e.node).split('.').slice(0, -1).join('.'));
    return p !== undefined && p !== e.parent;
  });
}
export function screenSource({ L, hand, edited }) {
  if (edited || handNodes(L)) return 'scan';
  if (hand && ((hand.counts && CHANGES.some((k) => hand.counts[k] > 0)) || movedInFigma(L))) return 'scan';
  return 'build';
}

// ---- design data ----
function irIndex(tree) {
  const m = new Map();
  const w = (n) => { m.set(n.id, n); for (const k of n.kids || []) w(k); };
  if (tree) w(tree);
  return m;
}
const textOf = (n) => (n && Array.isArray(n.runs) ? n.runs.map((r) => r.t ?? '').join('') : undefined);

// the scan of a screen: `${vid}|${vi}` -> [{ fid, pv, box }], fid -> { pv, box }
function scanIndex(hand) {
  const byKey = new Map(), byFid = new Map();
  for (const [v, vi, fid, pv, box] of hand.nodes || []) {
    const k = `${v}|${vi || ''}`;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push({ fid, pv, box });
    byFid.set(fid, { fid, pv, box });
  }
  for (const [, , fid, pv, box] of hand.bare || []) byFid.set(fid, { fid, pv, box });
  return { byKey, byFid };
}

export function designData({ ledger, decoded = {}, scans = {}, components: comps = null, ir, edited = new Set(), project, generatedAt, cmpFigma = {}, ds = null, images = {}, tol = {} }) {
  const screens = [];
  for (const s of ir.screens || []) {
    const raw = String(s.id ?? s.name), code = screenCode(raw);
    const L = ledger.screens[code];
    if (!L) throw new Error(`screen ${code} has no ID ledger`);
    const hand = scans[code] || null;
    const source = screenSource({ L, hand, edited: edited.has(code) });
    const N = decoded[code] || null, S = source === 'scan' && hand ? scanIndex(hand) : null;
    const irN = irIndex(s.tree);
    const rootIr = s.tree && s.tree.rA;
    const irBox = (path) => { const n = path != null && irN.get(path); return n && n.rA ? boxOf([n.rA[0] - (rootIr ? rootIr[0] : 0), n.rA[1] - (rootIr ? rootIr[1] : 0), n.rA[2], n.rA[3]]) : null; };
    // where a node (or list copy) is: { figma, box, parent? }
    const place = (id, vi, path, figma) => {
      if (S) {
        const xs = S.byKey.get(`${id}|${vi}`) || [];
        const hit = xs.find((x) => figma && x.fid === figma) || (figma && S.byFid.get(figma)) || xs[0];
        if (hit) return { figma: hit.fid, box: boxOf(hit.box), parent: hit.pv };
      }
      const n = N && path != null ? N[path] : null;
      if (n) return { figma: n.fid, box: boxOf(n.A) };
      return { figma: figma || null, box: irBox(path) || { x: 0, y: 0, w: 0, h: 0 }, fallback: true };
    };
    const nodes = [], copiesOf = new Map();
    const byId = new Map(L.nodes.map((e) => [e.id, e]));
    let rootBox = null;
    for (const e of L.nodes) {
      if (e.status !== 'official') continue;
      const p = place(e.id, '', e.node, e.figma);
      const x = { id: e.id, kind: e.kind, status: 'official', parent: e.id === code ? null : (p.parent !== undefined && p.parent !== null ? p.parent : e.parent ?? null), name: e.name ?? '', figma: p.figma, box: p.box };
      if (e.id === code) { x.parent = null; rootBox = p.box; }
      if (e.origin !== 'figma') {
        x.cmp = e.cmp ? { id: e.cmp.id, node: e.cmp.node ?? null } : null;
        x.tokens = tokensOf(e.node != null && irN.get(e.node) ? irN.get(e.node).tok : null);
      } else if (source === 'build') { x.cmp = null; x.tokens = {}; }
      if (e.optional === true) x.optional = true;
      if (tol[code] && tol[code][e.id]) x.tol = tol[code][e.id];
      x.origin = e.origin === 'figma' ? 'figma' : 'html';
      if (e.loop) x.loop = e.loop;
      if (e.inCopy) x.inCopy = String(e.inCopy);
      const t = e.node != null ? textOf(irN.get(e.node)) : undefined;
      if (t !== undefined && e.origin !== 'figma') x.text = t;
      const cs = [], ctol = new Map();
      for (const c of e.copies || []) {
        if (c.origin === 'figma' && c.status !== 'official') continue;
        const q = place(e.id, String(c.i), c.node, c.figma);
        cs.push({ i: String(c.i), figma: q.figma, box: q.box });
        const ct = tol[code] && tol[code][`${e.id}|${c.i}`];
        if (ct) ctol.set(String(c.i), ct);
      }
      if (cs.length) x.copies = cs.map(({ i, figma }) => ({ i, figma, ...(ctol.has(i) ? { tol: ctol.get(i) } : {}) }));
      copiesOf.set(e.id, cs);
      nodes.push(x);
    }
    // the loop tree: a template root has loop = itself; its parent loop = the loop of its parent entry
    const level = (id, seen = new Set()) => {
      const e = byId.get(id);
      const pe = e && byId.get(e.parent);
      const pl = pe && pe.loop && pe.loop !== id ? pe.loop : null;
      return pl && !seen.has(pl) ? 1 + level(pl, new Set([...seen, id])) : 1;
    };
    const loops = [];
    for (const e of L.nodes) {
      if (e.status !== 'official' || e.loop !== e.id) continue;
      const pe = byId.get(e.parent);
      loops.push({ tpl: e.id, parentLoop: pe && pe.loop && pe.loop !== e.id ? pe.loop : null, level: level(e.id), copies: copiesOf.get(e.id) || [] });
    }
    const sections = Object.entries(L.sections || {})
      .filter(([c]) => { const r = byId.get(`${code}-${c}`); return r && r.status === 'official'; })
      .map(([c, v]) => ({ code: c, name: v.name ?? '', root: `${code}-${c}` }));
    const scr = { code, name: String(s.name ?? raw), source };
    if (images[code]) { if (images[code].image) scr.image = images[code].image; if (images[code].images && images[code].images.length) scr.images = images[code].images; if (images[code].crowded && images[code].crowded.length) scr.imagesCrowded = images[code].crowded; }
    if (rootBox) scr.size = { w: rootBox.w, h: rootBox.h };
    Object.assign(scr, { sections, nodes, loops });
    screens.push(scr);
  }
  const components = [];
  // plan 14: components.json entries carry `src` (shared | the app code) only with a shared design system
  const srcOf = new Map(((comps && comps.components) || []).filter((c) => c.src).map((c) => [c.name, c.src]));
  for (const c of (ledger.components && ledger.components.components) || []) {
    if (c.status !== 'official') continue;
    const src = srcOf.get(c.key);
    components.push({ id: c.id, key: c.key, nodes: (c.nodes || []).filter((k) => k.status === 'official').map((k) => ({ id: k.id, name: k.name ?? '' })), figma: cmpFigma[c.key] ?? null, ...(src ? { src } : {}) });
  }
  return { schemaVersion: 1, project: project || 'project', generatedAt: generatedAt || new Date().toISOString(), ...(ds ? { ds } : {}), screens, components };
}

// what the schema cannot check: unique IDs per screen and references that resolve
export function checkRefs(d) {
  const out = [];
  const cmpIds = new Map();
  // a component or component node ID once across all components (C-col-12: a node of C-col, or the component col-12)
  const owner = new Map();
  for (const c of d.components || []) {
    if (cmpIds.has(c.id)) out.push(`component ${c.id} twice`);
    const ks = new Set([c.id]);
    for (const k of c.nodes || []) { if (ks.has(k.id)) out.push(`component node ${k.id} twice`); ks.add(k.id); }
    for (const id of ks) { if (owner.has(id) && owner.get(id) !== c.id) out.push(`ID ${id} in both ${owner.get(id)} and ${c.id}`); else owner.set(id, c.id); }
    cmpIds.set(c.id, ks);
  }
  for (const s of d.screens || []) {
    const ids = new Set(), dup = new Set();
    for (const n of s.nodes) { if (ids.has(n.id)) dup.add(n.id); ids.add(n.id); }
    for (const id of dup) out.push(`${s.code}: ID ${id} twice`);
    for (const id of ids) if (owner.has(id)) out.push(`${s.code}: ID ${id} is also a component ID (${owner.get(id)})`);
    const tpls = new Set(s.loops.map((l) => l.tpl));
    for (const n of s.nodes) {
      if (n.parent === null ? n.id !== s.code : !ids.has(n.parent)) out.push(`${s.code}: ${n.id}: parent ${n.parent} not on the screen`);
      if (n.loop && !tpls.has(n.loop)) out.push(`${s.code}: ${n.id}: loop ${n.loop} is not a loop template of the screen`);
      if (n.cmp) {
        const ks = cmpIds.get(n.cmp.id);
        if (!ks) out.push(`${s.code}: ${n.id}: component ${n.cmp.id} not in the components`);
        else if (n.cmp.node != null && !ks.has(n.cmp.node)) out.push(`${s.code}: ${n.id}: component node ${n.cmp.node} not in ${n.cmp.id}`);
      }
    }
    if (!ids.has(s.code)) out.push(`${s.code}: no root node ${s.code}`);
    for (const l of s.loops) {
      if (!ids.has(l.tpl)) out.push(`${s.code}: loop template ${l.tpl} not on the screen`);
      if (l.parentLoop != null && !tpls.has(l.parentLoop)) out.push(`${s.code}: loop ${l.tpl}: parent loop ${l.parentLoop} is not a loop template`);
    }
    for (const x of s.sections) if (!ids.has(x.root)) out.push(`${s.code}: section ${x.code}: root ${x.root} not on the screen`);
  }
  return out;
}

// ---- labels ----
export function labelsFor(L, screen) {
  const roots = new Set([L.screen, ...Object.keys(L.sections || {}).map((c) => `${L.screen}-${c}`)]);
  const box = new Map(screen.nodes.map((n) => [n.id, n.box]));
  const out = [];
  for (const e of L.nodes) {
    if (e.status !== 'official' || e.kind === 'layout' || e.kind === 'screen' || roots.has(e.id) || !box.has(e.id)) continue;
    const b = box.get(e.id);
    if (!b || (!b.x && !b.y && !b.w && !b.h)) continue; // no box (a node the readback and the HTML lack)
    const text = String(e.id).startsWith(`${L.screen}-`) ? e.id.slice(L.screen.length + 1) : e.id;
    out.push({ text, box: box.get(e.id), section: text.split('-')[0] });
  }
  return out;
}

const MIN_TILE = 240; // screen px: a section image is not cut narrower than this
const CW = 0.62; // monospace advance per font px (the label text is squeezed to the box if the font is wider)
export function placeLabels(labels, { width, pngW, pngH, docWidth = 900, reach = 4 }) {
  const s = pngW / (width || pngW / 2);
  const lh = Math.ceil((12 * pngW) / docWidth);
  const fs = Math.max(6, Math.round(lh * 0.78)), pad = Math.max(2, Math.round(lh * 0.14));
  const cell = lh * 4, grid = new Map();
  const key = (i, j) => `${i},${j}`;
  const cells = (r) => { const a = []; for (let i = Math.floor(r.x / cell); i <= Math.floor((r.x + r.w) / cell); i++) for (let j = Math.floor(r.y / cell); j <= Math.floor((r.y + r.h) / cell); j++) a.push(key(i, j)); return a; };
  const free = (r) => { for (const k of cells(r)) for (const o of grid.get(k) || []) if (r.x < o.x + o.w && o.x < r.x + r.w && r.y < o.y + o.h && o.y < r.y + r.h) return false; return true; };
  const add = (r) => { for (const k of cells(r)) { if (!grid.has(k)) grid.set(k, []); grid.get(k).push(r); } };
  const offs = [];
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) offs.push([dx, dy]);
  // nearest first; at equal distance below / right before above / left
  offs.sort((a, b) => (a[0] ** 2 + a[1] ** 2) - (b[0] ** 2 + b[1] ** 2) || (b[1] - a[1]) || (b[0] - a[0]));
  const clampX = (x, w) => Math.max(0, Math.min(pngW - w, x)), clampY = (y) => Math.max(0, Math.min(pngH - lh, y));
  const order = labels.map((l, i) => ({ l, i, ax: l.box.x * s, ay: l.box.y * s })).sort((a, b) => a.ay - b.ay || a.ax - b.ax || a.i - b.i);
  const items = new Array(labels.length);
  let ok = true;
  for (const { l, i, ax, ay } of order) {
    const w = Math.ceil(String(l.text).length * CW * fs + 2 * pad);
    let r = null;
    for (const [dx, dy] of offs) {
      const c = { x: clampX(ax + dx * lh, w), y: clampY(ay + dy * lh), w, h: lh };
      if (free(c)) { r = c; break; }
    }
    if (!r) { ok = false; r = { x: clampX(ax, w), y: clampY(ay), w, h: lh }; }
    add(r);
    items[i] = { text: l.text, section: l.section, x: r2(r.x), y: r2(r.y), w, h: lh, ax: r2(ax), ay: r2(ay), moved: Math.abs(r.x - ax) > 0.5 || Math.abs(r.y - ay) > 0.5 };
  }
  return { items, ok, lh, fs, pad };
}

// draws on the page's loaded image (window.__vdIm): crop = [x, y, w, h] in png px or null
const DRAW = async ({ crop, items, fs, pad, lh }) => {
  const im = window.__vdIm;
  const [cx, cy, cw, ch] = crop || [0, 0, im.naturalWidth, im.naturalHeight];
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const g = c.getContext('2d');
  g.drawImage(im, cx, cy, cw, ch, 0, 0, cw, ch);
  const RED = 'rgb(200, 16, 46)';
  g.strokeStyle = RED; g.fillStyle = RED; g.lineWidth = Math.max(1, lh / 10);
  for (const it of items) {
    if (!it.moved) continue;
    const ax = it.ax - cx, ay = it.ay - cy;
    const tx = Math.max(it.x - cx, Math.min(ax, it.x - cx + it.w)), ty = Math.max(it.y - cy, Math.min(ay, it.y - cy + it.h));
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(tx, ty); g.stroke();
    g.beginPath(); g.arc(ax, ay, Math.max(2, lh / 6), 0, Math.PI * 2); g.fill();
  }
  g.font = `bold ${fs}px monospace`; g.textBaseline = 'middle';
  for (const it of items) {
    g.fillStyle = RED; g.fillRect(it.x - cx, it.y - cy, it.w, it.h);
    g.fillStyle = '#ffffff'; g.fillText(it.text, it.x - cx + pad, it.y - cy + it.h / 2 + 0.5, it.w - 2 * pad);
  }
  return c.toDataURL('image/png').split(',')[1];
};

export async function numberedShot(browser, png, labels, { docWidth = 900, width, sections = [] } = {}) {
  const [pngW, pngH] = pngSize(png);
  const W = width || pngW / 2, s = pngW / W;
  const page = await browser.newPage();
  try {
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.evaluate(async (src) => { const im = new Image(); im.src = `data:image/png;base64,${src}`; await im.decode(); window.__vdIm = im; }, Buffer.from(png).toString('base64'));
    const draw = async (crop, p) => Buffer.from(await page.evaluate(DRAW, { crop, items: p.items, fs: p.fs, pad: p.pad, lh: p.lh }), 'base64');
    const p = placeLabels(labels, { width: W, pngW, pngH, docWidth });
    const full = await draw(null, p);
    const parts = [];
    // a crop [x0, y0, x1, y1] (png px) with its labels; still crowded -> cut in two halves side by side (narrower: the
    // labels are drawn smaller relative to the screen at the document width), down to MIN_TILE screen px wide
    const tile = async (code, xs, x0, y0, x1, y1, out) => {
      const shifted = xs.map((l) => ({ ...l, box: { ...l.box, x: l.box.x - x0 / s, y: l.box.y - y0 / s } }));
      const q = placeLabels(shifted, { width: (x1 - x0) / s, pngW: x1 - x0, pngH: y1 - y0, docWidth });
      if (!q.ok && (x1 - x0) / s >= 2 * MIN_TILE) {
        const mid = Math.round((x0 + x1) / 2);
        const left = xs.filter((l) => l.box.x * s < mid), right = xs.filter((l) => l.box.x * s >= mid);
        if (left.length && right.length) { await tile(code, left, x0, y0, mid, y1, out); await tile(code, right, mid, y0, x1, y1, out); return; }
      }
      q.items = q.items.map((it) => ({ ...it, x: it.x + x0, y: it.y + y0, ax: it.ax + x0, ay: it.ay + y0 }));
      out.push({ section: code, png: await draw([x0, y0, x1 - x0, y1 - y0], q), ok: q.ok, crop: [x0, y0, x1 - x0, y1 - y0] });
    };
    if (!p.ok) {
      for (const sec of sections) {
        const mine = labels.filter((l) => l.section === sec.code);
        if (!mine.length || !sec.box) continue;
        const m = Math.ceil(p.lh / 2);
        const x0 = Math.max(0, Math.floor(sec.box.x * s) - m), y0 = Math.max(0, Math.floor(sec.box.y * s) - m);
        const x1 = Math.min(pngW, Math.ceil((sec.box.x + sec.box.w) * s) + m), y1 = Math.min(pngH, Math.ceil((sec.box.y + sec.box.h) * s) + m);
        if (x1 - x0 < 1 || y1 - y0 < 1) continue;
        const out = [];
        await tile(sec.code, mine, x0, y0, x1, y1, out);
        out.forEach((x, k) => { x.tile = out.length > 1 ? k + 1 : null; parts.push(x); });
      }
    }
    return { png: full, split: !p.ok, parts, items: p.items, ok: p.ok };
  } finally { await page.close(); }
}

// ---- readiness ----
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const list = (xs) => `${xs.slice(0, 3).join(', ')}${xs.length > 3 ? ` and ${xs.length - 3} more` : ''}`;
// IDs waiting for the user: proposed IDs and list items added by hand, unclear matches, IDs gone from the HTML, components
// to answer -> ['<screen> (2 proposed, 1 gone)', ...] (next.mjs uses it too)
export function idsWaiting(ledger, codes) {
  const wait = [];
  for (const c of codes) {
    const L = ledger.screens[c];
    if (!L) continue;
    const prop = L.nodes.filter((e) => e.status === 'proposed').length + L.nodes.reduce((n, e) => n + (e.copies || []).filter((x) => x.origin === 'figma' && x.status === 'proposed').length, 0);
    const gone = L.nodes.filter((e) => e.status !== 'deleted' && e.origin !== 'figma' && e.node == null && e.id !== c).length;
    const pend = (L.pending || []).length;
    if (prop || gone || pend) wait.push(`${c} (${[prop && `${prop} proposed`, pend && `${pend} unclear`, gone && `${gone} gone`].filter(Boolean).join(', ')})`);
  }
  const C = ledger.components || { components: [], pending: [] };
  const cw = (C.pending || []).length + (C.components || []).filter((x) => x.status === 'proposed' || (x.pending || []).length || (x.nodes || []).some((k) => k.status === 'proposed')).length;
  if (cw) wait.push(`${plural(cw, 'component')} to answer`);
  return wait;
}

// The scan of hand edits (next.mjs step figma-scan, the export warning): pending = screens of a scan file planned but
// not ingested; unscanned = screens with IDs written in Figma (state.json ids) and no usable scan of their current build
// (in a pending scan file, or no hand file of the frame built now). -> { pending: [code], unscanned: [code] }
export function scanState(ctx) {
  const { st, hands, handOk, rawOf } = ctx;
  const pend = new Set(Object.values(st.scanJobs || {}).filter((j) => j.status === 'pending').flatMap((j) => j.screens || []));
  const unscanned = [...rawOf.keys()].filter((c) => st.ids && st.ids[c] && (pend.has(c) || !(hands[c] && handOk(c))));
  return { pending: [...pend].filter((c) => !c.startsWith('_components')), unscanned };
}

// The hand edits of the last scan that have no answer in the ledger yet -> ["S5 (2)"] (per hand file: added + copies +
// deleted + moved + unclear). A hand file of an earlier build (handOk false) is not counted. Shared by blocker (export
// refuses) and next.mjs (the ids step waits), so both say the same.
export function handWaiting({ ledger, hands, handOk }) {
  const C = ledger.components || { components: [], pending: [] };
  const out = [];
  for (const [k, h] of Object.entries(hands)) {
    if (!handOk(k)) continue;
    const L = k.startsWith('_components') ? C : ledger.screens[k];
    if (!L) continue;
    const n = handCounts(classifyScan(h, L));
    const t = n.added + n.copies + n.deleted + n.moved + n.unclear;
    if (t) out.push(`${k} (${t})`);
  }
  return out;
}

// Why export would refuse -> { kind, why } | null. kind: 'ids' (a screen has no ledger), 'approve' (IDs wait for the
// user), 'hand' (the last scan found hand edits the ledger lacks), 'build' (a screen is not built), 'send' (an ids batch
// planned, not ingested), 'plan' (official IDs not written to Figma yet), 'scan' (a screen edited by hand has no usable
// scan), 'vars' (a node uses a CSS variable tokens.json cannot resolve: run ds.mjs). cmd(tool, extra) names a command of
// this package.
export function blocker({ ir, st, F, dir, dsDir, ledger, hands, handOk, edited, cmd }) {
  const codes = (ir.screens || []).map((s) => [String(s.id ?? s.name), screenCode(s.id ?? s.name)]);
  const noLedger = codes.filter(([, c]) => !ledger.screens[c]).map(([, c]) => c);
  if (noLedger.length) return { kind: 'ids', why: `${plural(noLedger.length, 'screen')} without IDs (${list(noLedger)}): run ${cmd('ids.mjs')}` };
  const wait = idsWaiting(ledger, codes.map(([, c]) => c));
  if (wait.length) return { kind: 'approve', why: `IDs wait for approval: ${list(wait)}: open ${cmd('answer.mjs', '--ids')} and Submit` };
  // the last scan found hand edits the ledger does not have yet
  const handWait = handWaiting({ ledger, hands, handOk });
  if (handWait.length) return { kind: 'hand', why: `hand edits found by the last scan are not in the ID ledger: ${list(handWait)}: run ${cmd('ids.mjs')}, then ${cmd('answer.mjs', '--ids')}` };
  // built?
  const unbuilt = codes.filter(([raw]) => !st.screens[raw] || !['done', 'skippedEdited'].includes(st.screens[raw].status)).map(([raw]) => raw);
  if (unbuilt.length) return { kind: 'build', why: `${plural(unbuilt.length, 'screen')} not built in Figma (${list(unbuilt)}): run figma.mjs plan and send the screen batches` };
  // the ids batches
  const open = (st.order || []).filter((k) => st.batches[k] && st.batches[k].kind === 'ids' && st.batches[k].status !== 'done');
  if (open.length) return { kind: 'send', why: `ids batch ${list(open)} planned but not ingested: send it (figma.mjs serve --send ${open[0]} or use_figma) and run figma.mjs ingest` };
  const done = st.ids || {};
  const { jobs, waiting } = idsJobs(st, F, dir, ledger);
  const todo = jobs.filter((j) => !done[j.screen] || done[j.screen].hash !== j.hash || (j.unw && done[j.screen].unw !== j.unw)).map((j) => j.screen);
  if (todo.length || waiting.length) return { kind: 'plan', why: `official IDs not written to Figma yet (${list([...todo, ...waiting])}): run figma.mjs plan --ids ${dir}, then send the ids batch` };
  // a screen edited by hand needs its scan
  const noScan = codes.filter(([, c]) => {
    const L = ledger.screens[c];
    return (edited.has(c) || handNodes(L)) && !(hands[c] && handOk(c));
  }).map(([, c]) => c);
  if (noScan.length) return { kind: 'scan', why: `${plural(noScan.length, 'screen')} edited by hand without a scan of the current build (${list(noScan)}): run figma.mjs scan --all and ingest-scan` };
  // a node uses a CSS variable tokens.json cannot resolve (the node tokens come from ir.json and the official ledger
  // nodes only: designData without a readback names the same variables as the export)
  const tokFile = dsDir && join(dsDir, 'tokens.json');
  if (tokFile && existsSync(tokFile)) {
    const miss = unresolvedVars(designData({ ledger, ir, edited, project: 'check', generatedAt: '' }), varIndex(readJson(tokFile, 'tokens.json')));
    if (miss.length) return { kind: 'vars', why: `${plural(miss.length, 'CSS variable')} not in tokens.json: ${miss.slice(0, 6).map((m) => `${m.name} (${plural(m.nodes, 'node')})`).join(', ')}${miss.length > 6 ? ', ...' : ''}: run ${cmd('ds.mjs')}` };
  }
  return null;
}

// What export (and next.mjs) read from a figma.mjs out folder: the state, ir.json, the ledger (null when its folder does
// not exist), the hand files. idsDir: the ledger folder (else state.json idsDir, else <ds>/ids); dsDir: the ds folder
// (else state.json ds). Throws UsageError.
// -> { F, st, dsDir, ir, dir, ledger, hands, rawOf: Map(code -> raw screen id), edited: Set(code), handOk(code) }
export function exportContext(out, idsDir = null, dsOpt = null) {
  const F = join(out, 'figma');
  const st = readJson(join(F, 'state.json'), 'state.json (run figma.mjs plan first)');
  st.screens ||= {}; st.batches ||= {}; st.order ||= [];
  const dsDir = dsOpt || resolve(F, st.ds || '');
  const ir = readJson(join(dsDir, 'ir.json'), 'ir.json');
  const dir = idsDir || (st.idsDir ? resolve(F, st.idsDir) : join(dsDir, 'ids'));
  let ledger = null;
  if (existsSync(dir)) { try { ledger = readLedger(dir); } catch (e) { throw new UsageError(e.message); } }
  let hands;
  try { hands = readHandFiles(out); } catch (e) { throw new UsageError(e.message); }
  const rawOf = new Map((ir.screens || []).map((s) => [screenCode(s.id ?? s.name), String(s.id ?? s.name)]));
  const edited = new Set([...rawOf].filter(([, raw]) => st.screens[raw] && st.screens[raw].edited === true).map(([c]) => c));
  // a hand file of an earlier build of the screen (its root is another frame) is not used
  const handOk = (k) => {
    if (k.startsWith('_components')) return true;
    const h = hands[k], sc = st.screens[rawOf.get(k)];
    const root = h && (h.nodes || []).find((x) => x[0] === k && !x[1]);
    return !!h && (!root || !sc || !sc.root || root[2] === sc.root);
  };
  return { F, st, dsDir, ir, dir, ledger, hands, rawOf, edited, handOk };
}

// ---- files ----
const J = (x) => JSON.stringify(x);
export function dataText(d) {
  const rows = (xs, ind) => (xs.length ? `[\n${xs.map((x) => `${ind}  ${J(x)}`).join(',\n')}\n${ind}]` : '[]');
  const scr = (s) => {
    const { nodes, loops, ...head } = s;
    return `  ${J(head).slice(0, -1)},\n   "nodes": ${rows(nodes, '   ')},\n   "loops": ${rows(loops, '   ')}}`;
  };
  const { screens, components, ...head } = d;
  return `${J(head).slice(0, -1)},\n "screens": ${screens.length ? `[\n${screens.map(scr).join(',\n')}\n ]` : '[]'},\n "components": ${rows(components, ' ')}\n}\n`;
}

function readJson(p, what) {
  if (!existsSync(p)) throw new UsageError(`${what} not found: ${p}`);
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new UsageError(`${p}: not valid JSON (${e.message})`); }
}
const tryJson = (p) => { try { return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : null; } catch { return null; } };

export async function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const cwd = deps.cwd || process.cwd();
  const launch = deps.launchBrowser || defaultLaunch;
  try {
    let o, project = null;
    try { o = parseArgs({ args: argv, options: { project: { type: 'string' }, out: { type: 'string' }, ids: { type: 'string' }, allowlist: { type: 'string' }, 'no-images': { type: 'boolean' } }, strict: true, allowPositionals: false }).values; } catch (e) { throw new UsageError(e.message); }
    if (o.project) {
      try { project = readProject(resolve(cwd, o.project)); } catch (e) { throw new UsageError(e.message); }
      if (!o.out && project.figma && project.figma.out) o.out = project.figma.out;
      Object.assign(o, projectDefaults(project, o, ['ids', 'allowlist']));
    }
    if (!o.out) throw new UsageError('--out <figma.mjs out folder> is required (or --project with "figma": { "out" })');
    const out = resolve(cwd, o.out);
    const ctx = exportContext(out, o.ids ? resolve(cwd, o.ids) : null);
    const { F, st, dsDir, ir, dir, ledger, hands, rawOf, edited, handOk } = ctx;
    const cmd = (tool, extra = '') => (project ? `node core/${tool}${extra ? ` ${extra}` : ''} --project ${o.project}` : `node core/${tool}${extra ? ` ${extra}` : ''}${tool === 'ids.mjs' ? ` --out ${dsDir} --ids ${dir} --figma ${out}` : ` --out ${dsDir}${extra === '--ids' ? ` --ids-dir ${dir}` : ''}`}`);
    if (!ledger) { log(`export: not ready: no ID ledger at ${dir}: run ${cmd('ids.mjs')}`); return 1; }
    const block = blocker({ ir, st, F, dir, dsDir, ledger, hands, handOk, edited, cmd });
    if (block) { log(`export: not ready: ${block.why}`); return 1; }

    // the build readback of every built screen
    const decoded = {}, cache = new Map();
    for (const [code, raw] of rawOf) {
      const sc = st.screens[raw];
      const b = sc && sc.result && st.batches[sc.batch];
      if (!b || sc.status !== 'done') continue;
      if (!cache.has(sc.result)) { const r = tryJson(join(F, sc.result)), D = tryJson(join(F, b.data)); cache.set(sc.result, r && D && Array.isArray(r.screens) ? decode(r, D) : null); }
      const r = cache.get(sc.result), x = r && r.screens.find((y) => y.screen === raw);
      if (x && x.N) decoded[code] = x.N;
    }
    const cmpFigma = {};
    for (const k of st.order || []) {
      const b = st.batches[k];
      if (!b || b.kind !== 'cmp' || b.status !== 'done') continue;
      const r = tryJson(join(F, b.result));
      for (const [n, id] of Object.entries((r && r.cm && r.cm.sets) || {})) if (typeof id === 'string') cmpFigma[n] = id;
    }
    for (const [n, rec] of Object.entries(st.components || {})) { const key = n.split('/')[0]; if (!cmpFigma[key] && rec.root) cmpFigma[key] = rec.root; }
    const scans = Object.fromEntries(Object.entries(hands).filter(([k]) => !k.startsWith('_components') && handOk(k)));
    const exp = join(F, 'export');
    const tokFile = join(dsDir, 'tokens.json');
    const tokBytes = existsSync(tokFile) ? readFileSync(tokFile) : null;
    const ds = tokBytes ? { file: 'tokens.json', hash: createHash('sha1').update(tokBytes).digest('hex').slice(0, 16) } : null;
    const name = project ? basename(project.dir) : basename(String(ir.file || 'project'), extname(String(ir.file || '')));
    // a wrong path or a broken file (also the project's default allowlist) is a usage error, not a crash
    let allowlist = [];
    if (o.allowlist) { const ap = resolve(cwd, o.allowlist); try { allowlist = readAllowlist(ap); } catch (e) { throw new UsageError(e.message.startsWith(ap) ? e.message : `${ap}: ${e.message}`); } }
    const tol = {};
    for (const [code, raw] of rawOf) {
      const s = (ir.screens || []).find((x) => String(x.id ?? x.name) === raw);
      const t = s && ledger.screens[code] ? tolOf({ allowlist, file: ir.file, screenRaw: raw, tree: s.tree, ledgerScreen: ledger.screens[code] }) : {};
      if (Object.keys(t).length) tol[code] = t;
    }
    const base = { ledger, decoded, scans, components: project && project.shared ? tryJson(join(dsDir, 'components.json')) : null, ir, edited, project: name || 'project', generatedAt: deps.now ? deps.now() : new Date().toISOString(), cmpFigma, ds, tol };
    let data = designData(base);
    const fallback = data.screens.reduce((n, s) => n + s.nodes.filter((x) => x.figma === null).length, 0);
    const bad = [...checkSchema(loadSchema('design-data'), data), ...checkRefs(data)];
    if (bad.length) { log(`export: design-data.json not written: ${bad.length} problem${bad.length === 1 ? '' : 's'}: ${bad.slice(0, 4).join('; ')}${bad.length > 4 ? '; ...' : ''}`); return 1; }

    // design-data.json first (an image step that fails later never loses it), again with the image paths
    mkdirSync(exp, { recursive: true });
    const file = join(exp, 'design-data.json');
    let text = dataText(data);
    writeFileSync(file, text);
    if (tokBytes) writeFileSync(join(exp, 'tokens.json'), tokBytes);
    else if (existsSync(join(exp, 'tokens.json'))) rmSync(join(exp, 'tokens.json')); // no ds now: no tokens.json of an earlier export
    // the images of the previous export go (a screen code may contain '-': no prefix matching)
    for (const f of readdirSync(exp)) if (f.endsWith('.png')) rmSync(join(exp, f));
    const lines = [];
    // a shot taken after the last scan of a screen (or no scan of its build): the image may show hand edits the data
    // lacks. Only screens edited by hand (check / ingest) or with nodes added by hand in the ledger are named
    const unscanned = scanState(ctx).unscanned.filter((c) => existsSync(join(F, `shot-${safe(rawOf.get(c))}.png`)) && (edited.has(c) || handNodes(ledger.screens[c])));
    if (unscanned.length) lines.push(`warning: ${plural(unscanned.length, 'screen')} edited by hand not scanned since the shot or the build (${list(unscanned)}): hand edits may be missing from the data; run figma.mjs scan and ingest-scan`);
    const shotFn = deps.numberedShot || numberedShot;
    if (o['no-images']) lines.push('images: not drawn (--no-images)');
    else {
      let browser = null;
      try { browser = await launch(); } catch (e) {
        if (!(e instanceof SetupError)) throw e;
        lines.push(`images: skipped (${e.message}; set VD_PLAYWRIGHT_FROM to draw them); design-data.json written without image paths`);
      }
      if (browser) {
        const images = {}, noShot = [], split = [], crowded = [];
        let n = 0, ms = 0;
        try {
          for (const s of data.screens) {
            const raw = rawOf.get(s.code), shot = join(F, `shot-${safe(raw)}.png`);
            const roots = st.shots && st.shots.roots;
            if (!existsSync(shot) || (roots && roots[raw] !== undefined && roots[raw] !== st.screens[raw].root)) { noShot.push(s.code); continue; }
            const t0 = Date.now();
            const L = ledger.screens[s.code];
            const secs = s.sections.map((x) => ({ code: x.code, box: (s.nodes.find((k) => k.id === x.root) || {}).box }));
            const r = await shotFn(browser, readFileSync(shot), labelsFor(L, s), { width: s.size ? s.size.w : undefined, sections: secs });
            // '.' never occurs in a screen or section code: <screen>.<section>[.<k>].png cannot meet another screen's file
            const img = `${s.code}.png`;
            writeFileSync(join(exp, img), r.png);
            images[s.code] = { image: img, images: [], crowded: [] };
            for (const p of r.parts) {
              const f = `${s.code}.${p.section}${p.tile ? `.${p.tile}` : ''}.png`;
              writeFileSync(join(exp, f), p.png);
              images[s.code].images.push(f);
              if (!p.ok) { images[s.code].crowded.push(f); crowded.push(f); }
            }
            if (r.split && !r.parts.length) { images[s.code].crowded.push(img); crowded.push(img); }
            if (r.split) split.push(s.code);
            n++; ms += Date.now() - t0;
          }
        } finally { await browser.close(); }
        data = designData({ ...base, images });
        lines.push(`images: ${n} written${n ? ` (${Math.round(ms / n)} ms per screen)` : ''}${split.length ? `; labels too crowded, more images per section: ${list(split)}` : ''}${noShot.length ? `; no current screenshot for ${list(noShot)} (figma.mjs shots or serve --shots)` : ''}`);
        if (crowded.length) lines.push(`warning: labels still overlap in ${plural(crowded.length, 'image')} (${list(crowded)}; imagesCrowded in design-data.json)`);
        text = dataText(data);
        writeFileSync(file, text);
      }
    }
    const nodes = data.screens.reduce((a, s) => a + s.nodes.length, 0), loops = data.screens.reduce((a, s) => a + s.loops.length, 0);
    const scanN = data.screens.filter((s) => s.source === 'scan').map((s) => s.code);
    log(`export: ${plural(data.screens.length, 'screen')} (${scanN.length ? `${scanN.length} from the scan of hand edits: ${list(scanN)}` : 'all from the build'}), ${nodes} IDs, ${plural(loops, 'list')}, ${plural(data.components.length, 'component')}`);
    log(`design-data.json: ${file} (${Math.round(Buffer.byteLength(text) / 102.4) / 10} KB, schema design-data v1 ok)`);
    if (fallback) log(`warning: ${fallback} node(s) without a Figma node id (not in the readback nor the ledger): their box is the HTML box`);
    for (const l of lines) log(l);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { log(`error: ${e.message}\n${USAGE}`); return 2; }
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  timed('figma export', argv, () => main(argv)).then((code) => process.exit(code), (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
