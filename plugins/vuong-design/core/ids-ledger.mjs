// ID ledger (plan 6, Task 3): gives every node of a screen a stable ID and keeps it when the HTML changes.
// Pure apart from readLedger / writeLedger. An official ID never changes; a deleted ID is never given again.
//
// ScreenLedger (ids/<screen>.json): { v: 1, screen, sections: { [code]: { name, root, next, nextL } },
//   nodes: [{ id, kind, status, parent, loop, optional, fp, origin, node, figma, cmp, name, copies: [{ i, node, figma }] }],
//   pending: [{ node, kind, layout, section, parent, loop, optional, fp, name, cmp, hint, copies, candidates }],
//   loops: { dropped: [id], added: [id] } }
//  - IDs: screen root = screen code (kind 'screen'); section root = '<screen>-<code>'; other nodes formatId() with the
//    section's `next` (content) or `nextL` (layout: proposal layout true, ledger kind 'layout'). Numbers follow the
//    Proposal's node order (depth first, display order). Counters only grow.
//  - Loop copies are not entries: each copy node sits in `copies` of its template entry with the `i` of the deepest
//    loop copy that holds it ('3.2'), sorted by i. `loop` = ID of the nearest loop template (a template root: itself).
//  - `node` = IR node path while the node is on the screen; null when it is gone (html entries) or deleted.
//    Gone entries keep their status until approve({ deleted }); then status 'deleted' (kept forever).
//  - origin 'figma' entries (Task 7) are carried over unchanged and never matched with the HTML tree. An entry may also
//    carry inCopy: '<i>' (added in Figma inside list item i only; written only when set). A copy added by hand in Figma
//    is { i, node: null, figma, origin: 'figma', status: 'proposed' | 'official' | 'deleted' }: kept across runs unless
//    the HTML gets an item with that index. approve: they become official with the screen; answers.copiesSkipped
//    ['<ID> [<i>]'] marks them (and the copies with that index of the nodes below that template) 'deleted';
//    answers.copyRows [ID] retires a node copied by hand (and the hand nodes below it) and clears its Figma id, so the
//    ids step, with its original marked as a list, takes that Figma node as a list row;
//    answers.figmaPick { '<ID>' | '<ID> [<i>]': fid } sets the Figma node that keeps an ID; answers.figmaDeleted [ID]
//    deletes an ID removed in Figma while still in the HTML (its node path kept, so the HTML node gets no new ID while
//    the screen in Figma is the one it was deleted from). releaseBuilt(L) forgets those paths once the screen is built
//    again from the HTML (figma.mjs ingest of a screen batch, status done): the rebuilt node is then a new node and gets
//    a new proposed ID on the next ids run (the deleted ID is never given again).
//  - pending = nodes waiting for an answer: an uncertain match (candidates = old IDs) and every node below it
//    (candidates []). They have no ID. Stored as Proposal nodes (paths) plus cmp ref, section hint and copies, so
//    approve can place them without the Proposal. Kept in Proposal order.
//  - loops = the user's loop answers (template IDs to drop, single node IDs to mark as a template). Stored for the
//    `ids` step to feed back into the proposal; approve does not change IDs for them.
//  - cmp: { id: 'C-x', node: 'C-x' | 'C-x-NN' | null } on an instance root and its descendants, from the
//    ComponentsLedger: the node of the component template at the same path relative to the root when of the same kind,
//    else the only template node of that kind with the same fingerprint head (parent class, tag, class), else null.
// File: JSON, keys in the order above, one section / node / pending entry per line, nodes sorted by id (numbers
// compared as numbers), trailing newline. writeLedger skips a file whose bytes would not change.
//
// approve: a section can change code only while every ID in it is 'proposed' (any official or deleted ID blocks it).
// approve: a `loops` state with one ID both in dropped and in added is refused (IdError).
//
// Matching (spec 7). Top down: the kids of a matched parent are matched only with the unclaimed old kids of the old
// entry (same parent ID, origin html, not deleted). Fingerprint parts (ids-infer): tag, class, text|@icon, kid count,
// index among same tag+class siblings; parentKey is not used (the parent is already matched). Rounds, each on what is
// left, a section root only with an old section root:
//   1. same tag + class + text + kid count;  2. same tag + class + text (kids added or removed);
//   3. same tag + class (text changed).
//   In a round, a group of equal key pairs only when it has as many new as old nodes; they pair in order (new by
//   display order, old by ID), so identical siblings and several retexted titles keep their order. A group with
//   unequal counts is not certain and pairs nothing.
//   4. what is left: old kids left of the same kind (layout counts as a kind) or same tag + class are candidates ->
//      uncertain (pending, no ID). No candidate -> new ID. So a class change is always asked, even with 1 candidate.
//   5. moves: a node still new is tried against every free old ID of the screen (not asked elsewhere): exactly one
//      old and one new with the same tag + class + text + kid count -> moved (ID kept, parent updated, its kids
//      matched under it); several, or only tag + class alike -> uncertain.
// Nodes below an uncertain node wait with it. Old entries left unclaimed are `gone` (except candidates of a pending
// node and their descendants, which wait for the answer).
//
// ComponentsLedger (ids/_components.json): { v: 1, components: [{ id: 'C-x', key: <components.json name>, kind,
//   screen, node: <template root path> | null, fp: <structure hash>, next, status,
//   pending: [{ node, parent, kind, fp, name, candidates }],
//   nodes: [{ id: 'C-x-NN', kind, status, parent, fp, node: <template path> | null, name }] }],
//   pending: [{ key, kind, screen, node, fp, nodes: [{ node, parent, kind, fp, name }], candidates, want? }] }
//   A component may carry formerId (after id; plan 14 Task 14): the ID its unprefixed name had before the app turned
//   on a shared design system (components.json src <app>, name <app>-<name>); that old entry is then 'deleted'.
// assignComponents matches components by key, then by structure hash (one old and one new with the same hash: a
// rename keeps the ID, key updated; several -> top `pending`, no ID); template nodes (variants[0].template) match
// in-parent as above, one number series, unclear ones in the component's `pending`. Every ID is issued once across the
// components ledger: a new component ID skips every component and node ID ever issued (deleted ones too), a node number
// skips an ID another component holds (issuedIds / nextNodeId). approveComponents resolves both
// with { matches: { [key | template path]: id | 'new' } } and makes present IDs official. A component with `hubId`
// (components.json of an app with a shared design system) is issued that ID when it is free, else componentId().
import { readFileSync, writeFileSync, readdirSync, mkdirSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { formatId, sectionCode, componentId, IdError } from './ids-format.mjs';
import { fingerprint } from './ids-infer.mjs';

const ENTRY = ['id', 'kind', 'status', 'parent', 'loop', 'optional', 'fp', 'origin', 'node', 'figma', 'cmp', 'name', 'copies'];
const PEND = ['node', 'kind', 'layout', 'section', 'parent', 'loop', 'optional', 'fp', 'name', 'cmp', 'hint', 'copies', 'candidates'];
const SECT = ['name', 'root', 'next', 'nextL'];
const COMP = ['id', 'key', 'kind', 'screen', 'node', 'fp', 'next', 'status', 'pending', 'nodes'];
const CNODE = ['id', 'kind', 'status', 'parent', 'fp', 'node', 'name'];
const SEC_RE = /^([A-Z]{2}|P[0-9]+)$/;
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k] === undefined ? null : o[k]]));
const clone = (x) => JSON.parse(JSON.stringify(x));
// a copy: { i, node, figma }; a list item added by hand in Figma (Task 7) also { origin: 'figma', status }
const copyOut = (c) => ({ ...pick(c, ['i', 'node', 'figma']), ...(c.origin === 'figma' ? { origin: 'figma', status: c.status || 'proposed' } : {}) });

const chunks = (s) => String(s).match(/\d+|\D+/g) || [];
export function natCmp(a, b) {
  const x = chunks(a), y = chunks(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    if (x[i] === y[i]) continue;
    if (/^\d/.test(x[i]) && /^\d/.test(y[i]) && +x[i] !== +y[i]) return +x[i] - +y[i];
    return x[i] < y[i] ? -1 : 1;
  }
  return x.length - y.length;
}

// why an answer cannot take this old entry
const notFree = (e, id) => (!e ? `no ID ${id}` : e.status === 'deleted' ? `${id} is deleted` : e.node != null ? `${id} is already used by ${e.node}` : `${id} is not an HTML ID`);
// a picture is one element whether the HTML draws it as <img> or as an inline <svg> (an <img src="data:image/svg+xml...">
// rewritten to <svg class="map-img">): for matching, tag svg counts as img and the inline svg's text '@svg' as none,
// so the old ID stays with it (parent, class, kid count and index still have to agree)
const pic = (a) => (a[1] === 'svg' || a[1] === 'img' ? [a[0], 'img', a[2], a[3] === '@svg' ? '' : a[3], ...a.slice(4)] : a);
const fpParts = (fp) => { try { const a = JSON.parse(fp); return Array.isArray(a) && a.length >= 6 ? pic(a) : null; } catch { return null; } };
const ROUNDS = [(a) => [a[1], a[2], a[3], a[4]], (a) => [a[1], a[2], a[3]], (a) => [a[1], a[2]]];

// news: [{ key, fp, kindL, sec }] in display order; olds: [{ id, fp, kind, sec }] sorted by id.
// -> Map key -> old id | 'new' | { candidates }
function pairKids(news, olds, forced = {}) {
  const out = new Map();
  let N = [], O = olds.slice();
  for (const n of news) {
    const f = forced[n.key];
    if (f === 'new') out.set(n.key, 'new');
    else if (f) {
      const i = O.findIndex((o) => o.id === f);
      if (i < 0) { out.set(n.key, { global: f }); continue; } // an answer naming an ID from another parent (a move)
      out.set(n.key, f);
      O.splice(i, 1);
    } else N.push(n);
  }
  for (const round of ROUNDS) {
    const groups = new Map();
    const add = (x, side) => {
      const p = fpParts(x.fp);
      if (!p) return;
      const k = JSON.stringify([x.sec, ...round(p)]);
      if (!groups.has(k)) groups.set(k, [[], []]);
      groups.get(k)[side].push(x);
    };
    N.forEach((x) => add(x, 0));
    O.forEach((x) => add(x, 1));
    const used = new Set();
    for (const [a, b0] of groups.values()) {
      // more olds than news: the official ones win when exactly they are as many (a proposed ID that never became
      // official, e.g. given to the node on a run when it was not recognised, yields to the official ID it lost)
      const b = a.length === b0.length ? b0 : b0.filter((o) => o.st !== 'proposed');
      if (a.length !== b.length) continue;
      a.forEach((x, i) => { out.set(x.key, b[i].id); used.add(x); used.add(b[i]); });
    }
    N = N.filter((x) => !used.has(x));
    O = O.filter((x) => !used.has(x));
  }
  for (const n of N) {
    const p = fpParts(n.fp);
    const cand = O.filter((o) => {
      if (o.sec !== n.sec) return false;
      const q = fpParts(o.fp);
      return o.kind === n.kindL || (p && q && p[1] === q[1] && p[2] === q[2]);
    });
    out.set(n.key, cand.length ? { candidates: cand.map((o) => o.id) } : 'new');
  }
  return out;
}

// Place items (Proposal nodes + { cmp, hint, copies }) into the working ledger L. Parents come before kids.
// A parent is an item of this batch or a present entry of L (by node path).
function place(L, items, forced = {}, held = {}) {
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  const byNode = new Map(L.nodes.filter((e) => e.node != null && e.origin === 'html').map((e) => [e.node, e]));
  const itemOf = new Map(items.map((it) => [it.node, it]));
  const SR = new Set(Object.keys(L.sections).map((c) => `${L.screen}-${c}`));
  const kidsOf = new Map();
  for (const it of items) { if (!kidsOf.has(it.parent)) kidsOf.set(it.parent, []); kidsOf.get(it.parent).push(it); }
  const decided = new Map(); // path -> entry | 'new' | 'wait'
  const cand = new Map();
  const stateOf = (path) => (itemOf.has(path) ? decided.get(path) : byNode.get(path) || 'new');
  const claim = (it, e) => { e.node = it.node; byNode.set(it.node, e); decided.set(it.node, e); };
  for (const it of items) if (held[it.node]) claim(it, held[it.node]);

  const free = (e) => e.origin === 'html' && e.status !== 'deleted' && e.node == null && e.id !== L.screen;
  // pass 1: kids of a matched parent against the free old kids of that entry
  const down = (list) => {
    for (const it of list) {
      if (decided.has(it.node)) continue;
      const group = kidsOf.get(it.parent).filter((g) => !held[g.node]);
      const par = stateOf(it.parent);
      if (typeof par === 'string') { for (const g of group) decided.set(g.node, par); continue; }
      const olds = L.nodes.filter((e) => e.parent === par.id && free(e))
        .sort((a, b) => natCmp(a.id, b.id)).map((e) => ({ id: e.id, fp: e.fp, kind: e.kind, sec: SR.has(e.id), st: e.status }));
      const res = pairKids(group.map((g) => ({ key: g.node, fp: g.fp, kindL: g.layout ? 'layout' : g.kind, sec: g.section === g.node })), olds, forced);
      for (const g of group) {
        const r = res.get(g.node);
        if (r === 'new') decided.set(g.node, 'new');
        else if (typeof r === 'string') claim(g, byId.get(r));
        else if (r.global) {
          const e = byId.get(r.global);
          if (!e || !free(e)) throw new IdError(`answer ${g.node} -> ${r.global}: ${notFree(e, r.global)}`);
          claim(g, e);
        } else { decided.set(g.node, 'wait'); cand.set(g.node, r.candidates); }
      }
    }
  };
  const subtree = (it) => { const out = []; const walk = (x) => { for (const k of kidsOf.get(x.node) || []) { out.push(k); walk(k); } }; walk(it); return out; };
  down(items);
  // pass 2: moves. A node still new is tried against every free old ID of the screen: exactly one old and one new
  // with the same tag + class + text + kid count -> moved (ID kept, parent updated, its kids matched under it);
  // several, or only tag + class alike -> uncertain.
  const k4 = (fp, sec) => { const p = fpParts(fp); return p && JSON.stringify([sec, p[1], p[2], p[3], p[4]]); };
  const k2 = (fp, sec) => { const p = fpParts(fp); return p && JSON.stringify([sec, p[1], p[2]]); };
  for (const it of items) {
    if (decided.get(it.node) !== 'new' || forced[it.node] === 'new') continue; // an answer 'new' is final
    const asked = new Set([...cand.values()].flat());
    const olds = L.nodes.filter((e) => free(e) && !asked.has(e.id));
    if (!olds.length) break;
    const sec = it.section === it.node;
    const key = k4(it.fp, sec);
    const exact0 = olds.filter((e) => k4(e.fp, SR.has(e.id)) === key), off = exact0.filter((e) => e.status !== 'proposed');
    const exact = exact0.length > 1 && off.length === 1 ? off : exact0; // the official one wins, as in pairKids
    const twins = items.filter((x) => decided.get(x.node) === 'new' && k4(x.fp, x.section === x.node) === key);
    if (exact.length === 1 && twins.length === 1) {
      claim(it, exact[0]);
      const below = subtree(it);
      for (const k of below) { decided.delete(k.node); cand.delete(k.node); }
      down(below);
      continue;
    }
    const c = exact.length ? exact : olds.filter((e) => k2(e.fp, SR.has(e.id)) === k2(it.fp, sec));
    if (!c.length) continue;
    decided.set(it.node, 'wait');
    cand.set(it.node, c.map((e) => e.id).sort(natCmp));
    for (const k of subtree(it)) { decided.set(k.node, 'wait'); cand.delete(k.node); }
  }

  const idOf = (path) => { const d = stateOf(path); return typeof d === 'object' ? d.id : null; };
  const add = (it, id) => {
    const e = { id, kind: null, status: 'proposed', parent: null, loop: null, optional: false, fp: '', origin: 'html', node: null, figma: null, cmp: null, name: '', copies: [] };
    L.nodes.push(e);
    byId.set(id, e);
    claim(it, e);
    return e;
  };
  // section roots first: a wrapper comes before the section root it holds
  for (const it of items) {
    if (it.section !== it.node) continue;
    const d = decided.get(it.node);
    if (d === 'wait') continue;
    let code;
    if (d === 'new') {
      code = sectionCode(it.hint, new Set(Object.keys(L.sections)));
      L.sections[code] = { name: it.hint, root: null, next: 1, nextL: 1 };
      add(it, `${L.screen}-${code}`);
    } else code = d.id.slice(L.screen.length + 1);
    L.sections[code] ??= { name: it.hint, root: null, next: 1, nextL: 1 };
    Object.assign(L.sections[code], { name: it.hint, root: it.node });
  }
  for (const it of items) {
    let d = decided.get(it.node);
    if (d === 'wait') continue;
    if (d === 'new') {
      const code = idOf(it.section)?.slice(L.screen.length + 1);
      if (!code || idOf(it.parent) == null) { decided.set(it.node, 'wait'); continue; }
      const sec = L.sections[code];
      let id;
      do id = formatId({ screen: L.screen, section: code, n: it.layout ? sec.nextL++ : sec.next++, layout: it.layout }); while (byId.has(id));
      d = add(it, id);
    }
    const figma = new Map((d.copies || []).map((c) => [c.i, c.figma]));
    const htmlI = new Set((it.copies || []).map((c) => String(c.i)));
    // list items added by hand in Figma stay (Task 7) unless the HTML now has an item with that index
    const handCopies = (d.copies || []).filter((c) => c.origin === 'figma' && !htmlI.has(String(c.i)));
    Object.assign(d, { kind: it.layout ? 'layout' : it.kind, parent: idOf(it.parent), loop: it.loop ? idOf(it.loop) : null,
      optional: !!it.optional, fp: it.fp, name: it.name, cmp: it.cmp ?? null,
      copies: [...(it.copies || []).map((c) => ({ i: c.i, node: c.node, figma: c.origin === 'figma' ? null : figma.get(c.i) ?? null })), ...handCopies]
        .sort((a, b) => natCmp(String(a.i), String(b.i))) });
  }
  L.pending.push(...items.filter((it) => decided.get(it.node) === 'wait').map((it) => pick({ ...it, candidates: cand.get(it.node) || [] }, PEND)));
}

function normalize(L) {
  return {
    v: 1, screen: L.screen,
    sections: Object.fromEntries(Object.keys(L.sections).sort().map((k) => [k, pick(L.sections[k], SECT)])),
    nodes: L.nodes.map((e) => ({ ...pick({ ...e, cmp: e.cmp ? pick(e.cmp, ['id', 'node']) : null, copies: (e.copies || []).map(copyOut) }, ENTRY), ...(e.inCopy ? { inCopy: String(e.inCopy) } : {}) }))
      .sort((a, b) => natCmp(a.id, b.id)),
    pending: (L.pending || []).map((p) => pick(p, PEND)),
    loops: {
      dropped: [...(L.loops?.dropped || [])].sort(natCmp), added: [...(L.loops?.added || [])].sort(natCmp),
      // templates turned on again by the last answers; the ids step retires the IDs of their former rows and clears it
      ...((L.loops?.undropped || []).length ? { undropped: [...L.loops.undropped].sort(natCmp) } : {}),
    },
  };
}

// Proposal nodes -> place items: copies on templates, cmp refs, section hints
function itemsOf(proposal, components) {
  const deepest = new Map(); // copy node -> { i, tpl }
  const depth = (i) => i.split('.').length;
  for (const l of proposal.loops) for (const c of l.copies) for (const [k, t] of Object.entries(c.map)) {
    const prev = deepest.get(k);
    if (!prev || depth(c.i) > depth(prev.i)) deepest.set(k, { i: c.i, tpl: t });
  }
  const copies = new Map();
  for (const [node, { i, tpl }] of deepest) { if (!copies.has(tpl)) copies.set(tpl, []); copies.get(tpl).push({ i, node }); }
  for (const list of copies.values()) list.sort((a, b) => natCmp(a.i, b.i));
  const hints = new Map(proposal.sections.map((s) => [s.root, s.hint]));
  const byPath = new Map(proposal.nodes.map((n) => [n.node, n]));
  const comps = new Map(((components && components.components) || []).map((c) => [c.key, c]));
  const cmpRef = (n) => {
    for (let x = n; x; x = byPath.get(x.parent)) {
      if (!x.cmp) continue;
      const c = comps.get(x.cmp);
      if (!c) return null;
      if (x === n) return { id: c.id, node: c.id };
      // the template node at the same relative path, when it is of the same kind; else (the instance lacks a layer
      // of the template, e.g. a button without its icon) the only template node of that kind with the same parent
      // class, tag and class in its fingerprint; else none
      const target = c.node && n.node.startsWith(x.node + '.') ? c.node + n.node.slice(x.node.length) : null;
      const at = target && c.nodes.find((k) => k.node === target);
      if (at && at.kind === n.kind) return { id: c.id, node: at.id };
      const head = (fp) => { try { return JSON.stringify(JSON.parse(fp).slice(0, 3)); } catch { return null; } };
      const h = head(n.fp);
      const same = h ? c.nodes.filter((k) => k.kind === n.kind && head(k.fp) === h) : [];
      return { id: c.id, node: same.length === 1 ? same[0].id : null };
    }
    return null;
  };
  return proposal.nodes.map((n) => ({ ...n, cmp: cmpRef(n), hint: hints.get(n.node) ?? null, copies: copies.get(n.node) || [] }));
}

// ctx = { components, pin }: pin = { [node path]: id } forces those nodes onto those old IDs before the matching rounds
// (the old ID must be a free html entry of the screen, else IdError: an official ID never changes, a deleted ID is never
// reused). Used for the user's loop answers, which already say what the nodes are.
export function assign(proposal, old, ctx = {}) {
  const L = old ? clone(old) : { v: 1, screen: proposal.screen, sections: {}, nodes: [], pending: [], loops: { dropped: [], added: [] } };
  L.screen = proposal.screen;
  L.sections ??= {};
  L.pending = [];
  for (const s of Object.values(L.sections)) s.root = null;
  for (const e of L.nodes) if (e.origin === 'html' && e.status !== 'deleted') e.node = null;
  // an entry deleted by hand in Figma keeps its node path (approve figmaDeleted): the HTML node there, with the same
  // fingerprint, stays with it (no new ID); otherwise the path is forgotten
  const fpAt = new Map(proposal.nodes.map((n) => [n.node, n.fp]));
  const held = {};
  for (const e of L.nodes) {
    if (e.origin !== 'html' || e.status !== 'deleted' || e.node == null) continue;
    if (fpAt.get(e.node) === e.fp) held[e.node] = e; else e.node = null;
  }
  const inNodes = new Set(proposal.nodes.map((n) => n.node));
  const rootPath = proposal.nodes.find((n) => !inNodes.has(n.parent))?.parent ?? null;
  let root = L.nodes.find((e) => e.id === L.screen);
  if (!root) {
    root = { id: L.screen, kind: 'screen', status: 'proposed', parent: null, loop: null, optional: false, fp: '', origin: 'html', node: null, figma: null, cmp: null, name: L.screen, copies: [] };
    L.nodes.push(root);
  }
  root.node = rootPath;
  place(L, itemsOf(proposal, ctx.components), ctx.pin || {}, held);
  for (const e of L.nodes) if (e.origin === 'html' && (e.node == null || e.status === 'deleted')) e.copies = [];
  const ledger = normalize(L);
  // gone: unclaimed html entries, except candidates of a pending node and what is below them
  const byId = new Map(ledger.nodes.map((e) => [e.id, e]));
  const asked = new Set(ledger.pending.flatMap((p) => p.candidates));
  const underAsked = (e) => { for (let x = e; x; x = byId.get(x.parent)) if (asked.has(x.id)) return true; return false; };
  const gone = ledger.nodes.filter((e) => e.origin === 'html' && e.status !== 'deleted' && e.node == null && e.id !== ledger.screen && !underAsked(e)).map((e) => e.id);
  const uncertain = ledger.pending.filter((p) => p.candidates.length).map((p) => ({ node: p.node, candidates: p.candidates }));
  return { ledger, uncertain, gone };
}

// the screen was built again from the HTML: an ID deleted in Figma (figmaDeleted, node path kept) lets its path go, so
// the rebuilt node gets a new ID on the next ids run. -> changed?
export function releaseBuilt(L) {
  let changed = false;
  for (const e of L.nodes || []) if (e.origin === 'html' && e.status === 'deleted' && e.node != null) { e.node = null; changed = true; }
  return changed;
}

const inSection = (L, id, code) => id === `${L.screen}-${code}` || String(id).startsWith(`${L.screen}-${code}-`);

export function approve(ledger, answers = {}) {
  const L = clone(ledger);
  L.pending ??= [];
  L.loops ??= { dropped: [], added: [] };
  const ren = answers.sections || {};
  if (Object.keys(ren).length) {
    for (const [from, to] of Object.entries(ren)) {
      if (!L.sections[from]) throw new IdError(`no section ${from} on ${L.screen}`);
      if (!SEC_RE.test(to)) throw new IdError(`section code '${to}' must be 2 capital letters`);
      if (from !== to && L.nodes.some((e) => inSection(L, e.id, from) && e.status !== 'proposed')) throw new IdError(`section ${from} has official IDs and cannot change code (only all-proposed sections can)`);
    }
    const codes = Object.keys(L.sections).map((c) => ren[c] ?? c);
    if (new Set(codes).size !== codes.length) throw new IdError(`section code taken: ${codes.join(', ')}`);
    const re = (id) => {
      if (id == null || !String(id).startsWith(L.screen + '-')) return id;
      const rest = id.slice(L.screen.length + 1);
      const code = rest.split('-')[0];
      return ren[code] ? `${L.screen}-${ren[code]}${rest.slice(code.length)}` : id;
    };
    for (const e of L.nodes) Object.assign(e, { id: re(e.id), parent: re(e.parent), loop: re(e.loop) });
    for (const p of L.pending) p.candidates = p.candidates.map(re);
    L.loops = { dropped: L.loops.dropped.map(re), added: L.loops.added.map(re), undropped: (L.loops.undropped || []).map(re) };
    L.sections = Object.fromEntries(Object.entries(L.sections).map(([c, s]) => [ren[c] ?? c, s]));
  }
  const matches = answers.matches || {};
  if (Object.keys(matches).length) {
    for (const [node, v] of Object.entries(matches)) {
      const p = L.pending.find((x) => x.node === node);
      if (!p || !p.candidates.length) throw new IdError(`${node} is not an open match question`);
      if (v !== 'new' && !p.candidates.includes(v)) throw new IdError(`${node}: ${v} is not one of ${p.candidates.join(', ')}`);
    }
    const items = L.pending;
    L.pending = [];
    place(L, items, matches);
    // the other candidates of an answered match that have the node's very fingerprint would make the next ids run ask
    // the same question again (every run matches by fingerprint): they forget it, so they are gone on the next run
    const same = (a, b) => { const p = fpParts(a), q = fpParts(b); return !!p && !!q && JSON.stringify(p.slice(1)) === JSON.stringify(q.slice(1)); };
    for (const it of items) {
      if (!(it.node in matches)) continue;
      for (const id of it.candidates) {
        const e = L.nodes.find((x) => x.id === id);
        if (e && e.node == null && e.status !== 'deleted' && same(e.fp, it.fp)) e.fp = '';
      }
    }
  }
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  for (const id of answers.deleted || []) {
    const e = byId.get(id);
    if (!e) throw new IdError(`no ID ${id}`);
    if (e.origin === 'html' && e.node != null) throw new IdError(`${id} is still on the screen (${e.node})`);
    Object.assign(e, { status: 'deleted', node: null, copies: [] });
  }
  // a node copied by hand in Figma that is a row of a list (copyRows [ID], with its original marked in loops.added): its
  // own ID and the IDs of the hand nodes below it are retired and forget their Figma node, so the next ids run takes
  // that node as a row [i] of the original (figma-ids classifyScan) instead of a node the user skipped
  for (const id of answers.copyRows || []) {
    const e = byId.get(id);
    if (!e || e.origin !== 'figma' || e.status !== 'proposed') throw new IdError(`${id} is not a proposed node added by hand`);
    const under = (x) => { for (let y = x, n = 0; y && n < 1000; y = byId.get(y.parent), n++) if (y === e) return true; return false; };
    for (const x of L.nodes) if (x.origin === 'figma' && x.status === 'proposed' && under(x)) Object.assign(x, { status: 'deleted', figma: null, copies: [] });
  }
  // deleted by hand in Figma while still in the HTML (Task 7): the entry keeps its node path, so the ids step does not
  // give that HTML node a new ID (assign claims it for the deleted entry while its fingerprint is the same)
  for (const id of answers.figmaDeleted || []) {
    const e = byId.get(id);
    if (!e) throw new IdError(`no ID ${id}`);
    if (id === L.screen) throw new IdError(`${id} is the screen root`);
    Object.assign(e, { status: 'deleted', copies: [] });
  }
  // loops: the state the review page sends ({ dropped: [template ID], added: [node ID] }) replaces the stored one; the old
  // keys loopsDropped / loopsAdded still add to it
  if (answers.loops) {
    if (answers.loopsDropped || answers.loopsAdded) throw new IdError('loops and loopsDropped/loopsAdded together');
    const next = { dropped: [], added: [] };
    for (const k of ['dropped', 'added']) {
      if (answers.loops[k] != null && !Array.isArray(answers.loops[k])) throw new IdError(`loops.${k} must be a list of IDs`);
      for (const id of answers.loops[k] || []) if (!byId.has(id)) throw new IdError(`no ID ${id}`);
      next[k] = [...new Set(answers.loops[k] || [])];
    }
    // a template cannot be dropped and marked at once (the next state would turn the list back on unasked)
    const both = next.dropped.filter((id) => next.added.includes(id));
    if (both.length) throw new IdError(`loops: ${both.join(', ')} both dropped and marked as a list`);
    // templates that were dropped and no longer are: the ids step retires the IDs their rows got as separate items
    const un = new Set([...(L.loops.undropped || []), ...L.loops.dropped.filter((id) => !next.dropped.includes(id))]);
    next.undropped = [...un].filter((id) => !next.dropped.includes(id));
    L.loops = next;
  } else {
    for (const k of ['dropped', 'added']) {
      const list = answers[k === 'dropped' ? 'loopsDropped' : 'loopsAdded'] || [];
      for (const id of list) if (!byId.has(id)) throw new IdError(`no ID ${id}`);
      L.loops[k] = [...new Set([...L.loops[k], ...list])];
    }
  }
  // Task 7: the Figma node that keeps an ID when copies left none known (figmaPick { 'ID' | 'ID [i]': fid }); list items
  // added by hand (copies with origin 'figma'): skipped ones (copiesSkipped ['ID [i]']) stay as 'deleted', never
  // written nor proposed again; the others become official with the screen
  for (const [k, fid] of Object.entries(answers.figmaPick || {})) {
    const m = /^(.+?)(?: \[([0-9.]+)\])?$/.exec(k), e = m && byId.get(m[1]);
    if (!e) throw new IdError(`no ID ${k}`);
    if (!m[2]) e.figma = fid;
    else { const c = (e.copies || []).find((x) => String(x.i) === m[2]); if (!c) throw new IdError(`no list item ${k}`); c.figma = fid; }
  }
  const skip = new Set(answers.copiesSkipped || []);
  for (const k of skip) { const m = /^(.+?) \[([0-9.]+)\]$/.exec(k); const e = m && byId.get(m[1]); if (!e || !(e.copies || []).some((c) => c.origin === 'figma' && String(c.i) === m[2])) throw new IdError(`no list item added by hand ${k}`); }
  // skipping a list item skips the nodes inside it too: the copies with that index (or a nested '<i>.<n>') of the
  // template and of every entry below it
  const skips = [...skip].map((k) => /^(.+?) \[([0-9.]+)\]$/.exec(k)).map((m) => [m[1], m[2]]);
  const under = (e, t) => { for (let x = e; x; x = byId.get(x.parent)) if (x.id === t) return true; return false; };
  const skipped = (e, i) => skips.some(([t, k]) => (String(i) === k || String(i).startsWith(`${k}.`)) && under(e, t));
  for (const e of L.nodes) for (const c of e.copies || []) if (c.origin === 'figma' && c.status === 'proposed') c.status = skipped(e, c.i) ? 'deleted' : 'official';
  for (const e of L.nodes) if (e.status === 'proposed' && (e.origin === 'figma' || e.node != null)) e.status = 'official';
  return normalize(L);
}

// nodes that can be marked as a list template (the review page): html nodes of the screen that are not the screen or a
// section root, not text or icon, not inside a list already (a template or below one), not marked yet, not the template
// of a list dropped by the user (its switch turns it back on). -> [{ id, kind, name }]
export function listCandidates(L) {
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  const roots = new Set([L.screen, ...Object.keys(L.sections || {}).map((c) => `${L.screen}-${c}`)]);
  const marked = new Set([...((L.loops && L.loops.added) || []), ...((L.loops && L.loops.dropped) || [])]);
  const inList = (e) => { for (let x = e, n = 0; x && n < 1000; x = byId.get(x.parent), n++) if (x.loop === x.id) return true; return false; };
  return L.nodes
    .filter((e) => e.origin === 'html' && e.node != null && e.status !== 'deleted' && !roots.has(e.id) && e.kind !== 'text' && e.kind !== 'icon' && !marked.has(e.id) && !inList(e))
    .sort((a, b) => natCmp(a.id, b.id))
    .map((e) => ({ id: e.id, kind: e.kind, name: e.name ?? null }));
}

// ---- components ----
const textOf = (n) => (n.runs || []).map((r) => (r.br ? ' ' : r.t || '')).join('').replace(/\s+/g, ' ').trim();
const pkey = (n) => `${n.tag || n.kind || ''}.${n.cls || ''}`;
const keyOf = (n) => `${n.tag || n.kind || ''}|${n.cls || ''}`;
const sameIdx = (n, parent) => { let i = 0; for (const k of parent.kids || []) { if (k === n) return i; if (keyOf(k) === keyOf(n)) i++; } return 0; };
const findIr = (n, id) => { if (n.id === id) return n; for (const k of n.kids || []) { const f = findIr(k, id); if (f) return f; } return null; };
const fnv = (s) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0; return h.toString(16).padStart(8, '0'); };
const structFp = (root) => { const out = []; const walk = (n, d) => { out.push([d, n.tag || '', n.cls || '', n.kind || '']); (n.kids || []).forEach((k) => walk(k, d + 1)); }; walk(root, 0); return fnv(JSON.stringify(out)); };
const kindL = (n) => (n.kind === 'frame' && (n.kids || []).length ? 'layout' : n.kind);
const nameOf = (n) => (n.kind === 'text' ? textOf(n).slice(0, 40) : n.kind === 'icon' ? (n.icon?.ref || '') : (n.cls || '').trim().split(/\s+/)[0] || n.tag || '');
const CREC = ['node', 'parent', 'kind', 'fp', 'name'];
// template descendants in tree order -> records { node, parent, kind, fp, name }
const recordsOf = (root) => {
  const out = [];
  const walk = (n) => { for (const k of n.kids || []) { out.push({ node: k.id, parent: n.id, kind: kindL(k), fp: fingerprint(k, pkey(n), sameIdx(k, n)), name: nameOf(k) }); walk(k); } };
  walk(root);
  return out;
};

// every ID the components ledger has issued (components and their nodes, deleted ones too): a new component or node
// ID is never one of them ('col-12' -> C-col-12 would be the 12th node of C-col)
export const issuedIds = (C) => new Set((C.components || []).flatMap((c) => [c.id, ...(c.nodes || []).map((k) => k.id)]));
// the next free node number of component c: skips an ID another component (or node) already holds
export function nextNodeId(c, taken) {
  let id;
  do id = `${c.id}-${String(c.next++).padStart(2, '0')}`; while (taken.has(id));
  taken.add(id);
  return id;
}

// place template records into component c (same matcher as screens, in-parent only); unclear -> c.pending.
// taken = issuedIds of the whole components ledger (new node IDs skip them)
function placeComponentNodes(c, recs, forced = {}, taken = new Set()) {
  const byNode = new Map(c.nodes.filter((k) => k.node != null).map((k) => [k.node, k.id]));
  if (c.node != null) byNode.set(c.node, c.id);
  const kidsOf = new Map();
  for (const r of recs) { if (!kidsOf.has(r.parent)) kidsOf.set(r.parent, []); kidsOf.get(r.parent).push(r); }
  const state = new Map(); // path -> id | 'wait'
  const cand = new Map();
  for (const r of recs) {
    if (state.has(r.node)) continue;
    const group = kidsOf.get(r.parent);
    const pid = state.has(r.parent) ? state.get(r.parent) : byNode.get(r.parent) ?? 'wait';
    if (pid === 'wait') { for (const g of group) state.set(g.node, 'wait'); continue; }
    const olds = c.nodes.filter((k) => k.parent === pid && k.node == null && k.status !== 'deleted' && k.origin !== 'figma')
      .sort((a, b) => natCmp(a.id, b.id)).map((k) => ({ id: k.id, fp: k.fp, kind: k.kind, sec: false, st: k.status }));
    const res = pairKids(group.map((g) => ({ key: g.node, fp: g.fp, kindL: g.kind, sec: false })), olds, forced);
    for (const g of group) {
      const x = res.get(g.node);
      if (x && typeof x === 'object' && !x.global) { state.set(g.node, 'wait'); cand.set(g.node, x.candidates); continue; }
      const want = x === 'new' ? null : x.global || x;
      let e = want && c.nodes.find((k) => k.id === want);
      if (want && (!e || e.node != null || e.status === 'deleted')) throw new IdError(`answer ${g.node} -> ${want}: ${notFree(e, want)}`);
      if (!e) { e = { id: nextNodeId(c, taken), kind: null, status: 'proposed', parent: pid, fp: '', node: null, name: '' }; c.nodes.push(e); }
      Object.assign(e, { kind: g.kind, parent: pid, fp: g.fp, node: g.node, name: g.name });
      state.set(g.node, e.id);
    }
  }
  c.pending.push(...recs.filter((r) => state.get(r.node) === 'wait').map((r) => ({ ...pick(r, CREC), candidates: cand.get(r.node) || [] })));
}

const setComponent = (e, p) => Object.assign(e, { key: p.key, kind: p.kind, screen: p.screen, node: p.node, fp: p.fp });
// plan 14: a shared component takes the ID the hub file names (p.want = components.json hubId) when it is free
const newComponent = (C, p) => {
  const taken = issuedIds(C);
  const id = p.want && /^C-[A-Za-z0-9-]+$/.test(p.want) && !taken.has(p.want) ? p.want : componentId(p.key, taken);
  const e = { id, key: p.key, kind: null, screen: null, node: null, fp: '', next: 1, status: 'proposed', pending: [], nodes: [] };
  C.components.push(e);
  return e;
};
const resetComponent = (e) => { e.pending = []; for (const k of e.nodes) if (k.status !== 'deleted') k.node = null; };

// Components match by key, then by structure hash: one old and one new with the same hash -> rename (ID kept, key
// updated); several old with the hash -> C.pending (no ID) until approveComponents answers { matches: { key: id|'new' } }.
export function assignComponents(components, old, irScreens = []) {
  const C = old ? clone(old) : { v: 1, components: [], pending: [] };
  C.pending = [];
  const screens = new Map((irScreens || []).map((s) => [String(s.id ?? s.name), s]));
  const free = new Set(C.components.filter((c) => c.status !== 'deleted')); // a deleted ID never comes back
  const plan = ((components && components.components) || []).map((c) => {
    const t = c.variants?.[0]?.template;
    const s = t && screens.get(String(t.screen));
    const root = s ? findIr(s.tree, t.node) : null;
    return { key: c.name, kind: c.kind && c.kind !== 'other' ? c.kind : 'instance', screen: t ? String(t.screen) : null,
      node: root ? root.id : null, fp: root ? structFp(root) : '', nodes: root ? recordsOf(root) : [], e: null, ...(c.hubId ? { want: c.hubId } : {}),
      ...(c.src && c.src !== 'shared' && c.name.startsWith(`${c.src}-`) ? { formerKey: c.name.slice(c.src.length + 1) } : {}) };
  });
  for (const c of C.components) { c.node = null; resetComponent(c); }
  for (const p of plan) { const o = [...free].find((x) => x.key === p.key); if (o) { p.e = o; free.delete(o); } }
  // plan 14 Task 14 (spec §13, choice a): a private component renamed <app>-<name> by the shared design system gets
  // C-<app>-<name> even when <name> had an ID; that old entry is retired (never given again, not exported) and the new
  // one keeps it as formerId (listed on the ids page). Only components.json entries with src (a project with shared).
  for (const p of plan) {
    if (p.e || !p.formerKey) continue;
    const o = [...free].find((x) => x.key === p.formerKey);
    if (!o) continue;
    free.delete(o);
    o.status = 'deleted';
    o.node = null;
    p.e = newComponent(C, p);
    p.e.formerId = o.id;
  }
  for (const p of plan) {
    if (p.e || !p.fp) continue;
    const os = [...free].filter((o) => o.fp === p.fp && o.status !== 'deleted');
    if (os.length === 1 && plan.filter((q) => !q.e && q.fp === p.fp).length === 1) { p.e = os[0]; free.delete(os[0]); }
    else if (os.length) p.ask = os.map((o) => o.id).sort(natCmp);
  }
  for (const p of plan) {
    // final review M5: a shared component keeps the hub's ID (want) through the open question
    if (p.ask) { C.pending.push({ ...pick(p, ['key', 'kind', 'screen', 'node', 'fp', 'nodes']), candidates: p.ask, ...(p.want ? { want: p.want } : {}) }); continue; }
    p.e ??= newComponent(C, p);
    setComponent(p.e, p);
    if (p.node != null) placeComponentNodes(p.e, p.nodes, {}, issuedIds(C));
  }
  return normalizeComponents(C);
}

// answers: { matches: { [component key | template node path]: id | 'new' }, deleted: [id] }; then every present
// proposed component and node becomes official.
export function approveComponents(ledger, answers = {}) {
  const C = clone(ledger);
  C.pending ??= [];
  for (const [k, v] of Object.entries(answers.matches || {})) {
    const p = C.pending.find((x) => x.key === k);
    if (p) {
      if (v !== 'new' && !p.candidates.includes(v)) throw new IdError(`${k}: ${v} is not one of ${p.candidates.join(', ')}`);
      C.pending = C.pending.filter((x) => x !== p);
      const e = v === 'new' ? newComponent(C, p) : C.components.find((c) => c.id === v);
      if (v !== 'new' && e.node != null) throw new IdError(`${v} is already used by ${e.key}`);
      resetComponent(e);
      setComponent(e, p);
      placeComponentNodes(e, p.nodes, {}, issuedIds(C));
      continue;
    }
    const owners = C.components.filter((c) => c.pending.some((x) => x.node === k && x.candidates.length));
    if (owners.length !== 1) throw new IdError(`${k} is not an open match question`);
    const c = owners[0];
    const q = c.pending.find((x) => x.node === k);
    if (v !== 'new' && !q.candidates.includes(v)) throw new IdError(`${k}: ${v} is not one of ${q.candidates.join(', ')}`);
    const recs = c.pending;
    c.pending = [];
    placeComponentNodes(c, recs, { [k]: v }, issuedIds(C));
  }
  const all = new Map(C.components.flatMap((c) => [[c.id, c], ...c.nodes.map((k) => [k.id, k])]));
  for (const id of answers.deleted || []) {
    const e = all.get(id);
    if (!e) throw new IdError(`no ID ${id}`);
    if (e.node != null) throw new IdError(`${id} is still in use (${e.node})`);
    e.status = 'deleted';
  }
  for (const c of C.components) {
    if (c.status === 'proposed' && c.node != null) c.status = 'official';
    for (const k of c.nodes) if (k.status === 'proposed' && (k.node != null || k.origin === 'figma')) k.status = 'official';
  }
  return normalizeComponents(C);
}

// formerId (plan 14 Task 14) right after id, written only when set: a ledger without it is byte-equal to 0.11.1
const withFormer = (e, formerId) => (formerId ? { id: e.id, formerId, ...e } : e);
function normalizeComponents(C) {
  return { v: 1, components: C.components.map((c) => withFormer(pick({ ...c, pending: (c.pending || []).map((p) => pick(p, [...CREC, 'candidates'])),
    nodes: c.nodes.map((k) => ({ ...pick(k, CNODE), ...(k.origin === 'figma' ? { origin: 'figma', figma: k.figma ?? null } : {}) })).sort((a, b) => natCmp(a.id, b.id)) }, COMP), c.formerId)).sort((a, b) => natCmp(a.id, b.id)),
  pending: (C.pending || []).map((p) => ({ ...pick(p, ['key', 'kind', 'screen', 'node', 'fp', 'nodes', 'candidates']), ...(p.want ? { want: p.want } : {}) })) };
}

// ---- files ----
const J = (x) => JSON.stringify(x);
const lines = (xs, ind) => (xs.length ? `[\n${xs.map((x) => ind + '  ' + J(x)).join(',\n')}\n${ind}]` : '[]');

export function screenText(ledger) {
  const n = normalize(ledger);
  const secs = Object.entries(n.sections);
  return `{\n  "v": 1,\n  "screen": ${J(n.screen)},\n  "sections": ${secs.length ? `{\n${secs.map(([k, v]) => `    ${J(k)}: ${J(v)}`).join(',\n')}\n  }` : '{}'},\n`
    + `  "nodes": ${lines(n.nodes, '  ')},\n  "pending": ${lines(n.pending, '  ')},\n  "loops": ${J(n.loops)}\n}\n`;
}

export function componentsText(components) {
  const n = normalizeComponents(components);
  const rows = n.components.map((c) => { const { nodes, ...head } = c; return `    ${J(head).slice(0, -1)},"nodes":${lines(nodes, '    ')}}`; });
  return `{\n  "v": 1,\n  "components": ${rows.length ? `[\n${rows.join(',\n')}\n  ]` : '[]'},\n  "pending": ${lines(n.pending, '  ')}\n}\n`;
}

export function readLedger(dir) {
  const out = { screens: {}, components: { v: 1, components: [], pending: [] } };
  if (!existsSync(dir)) return out;
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
    let j;
    try { j = JSON.parse(readFileSync(join(dir, f), 'utf8')); } catch (e) { throw Object.assign(new Error(`${join(dir, f)}: not valid JSON (${e.message})`), { ledgerFile: join(dir, f) }); }
    if (f === '_components.json') out.components = j;
    else out.screens[j.screen] = j;
  }
  return out;
}

export function writeLedger(dir, ledger) {
  mkdirSync(dir, { recursive: true });
  const files = Object.values(ledger.screens || {}).map((L) => [join(dir, `${L.screen}.json`), screenText(L)]);
  if (ledger.components) files.push([join(dir, '_components.json'), componentsText(ledger.components)]);
  const written = [];
  for (const [f, text] of files) {
    if (existsSync(f) && readFileSync(f, 'utf8') === text) continue;
    writeFileSync(`${f}.tmp`, text);
    renameSync(`${f}.tmp`, f);
    written.push(f);
  }
  return written;
}
