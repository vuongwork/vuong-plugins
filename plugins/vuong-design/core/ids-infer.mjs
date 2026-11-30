// ID proposal for one screen (plan 6, Task 2): sections, node kinds and nested loops. Pure and deterministic: no file
// access, no clock; the input is not changed. Task 3 turns a Proposal into the screen's ID ledger.
//
// proposeScreen(irScreen, components | null) -> Proposal {
//   screen: screenCode(irScreen.id),
//   sections: [{ root, hint }],
//   nodes: [{ node, kind, layout, section, parent, loop, optional, fp, name, cmp? }],
//   loops: [{ tpl, parentLoop, copies: [{ node, i, map }] }] }
//
// Sections (spec 5.1): every kid of the screen root is a section root; a kid that only wraps is skipped one level down
// (its kid is the section root): a frame that is not an instance root, has no paint of its own (background that is not
// transparent, visible border, shadow) and whose only kid is a frame. So a row with one text, an instance with one kid
// or a card with one inner frame stays the section root (the tree is never turned upside down). hint = the section root's class, else its first text (40 chars); Task 3
// makes codes with sectionCode. The screen root is not in `nodes` (its ID is the screen code). Section roots are in
// `nodes` with section = themselves; a skipped wrapper is in `nodes` with the section of its only kid (parent = root).
//
// Kinds: text / icon nodes keep their kind; a frame is 'frame', layout: true when it has kids. An instance root (its
// { screen, node } is in some variant's `nodes` of components.json, screen = String(irScreen.id ?? name)) gets the
// component's kind ('other' -> 'instance'), layout: false and cmp = the component name. Nodes inside an instance are
// normal nodes.
//
// Loops (spec 5.2): siblings under the same parent with the same tag + class, 2 or more, are a candidate loop group
// (siblings of the screen root are sections, never loops). The default proposal keeps a candidate only when
// (the review page lets the user add or drop groups):
//  (a) the class is not empty;
//  (b) leaf groups (no member has kids): the tag is li / option / tr / td, or every member has the same kind and the
//      same icon ref (they differ only by text). Icons with different refs are not a loop;
//  (c) members of different structure: structure keys = the set of tag|cls paths from the member root (the root
//      included). A path under a key that not every member has is dropped, so an optional subtree counts once, by
//      its root key. Members without kids (an empty list, an empty state) are left out of the comparison. The keys
//      shared by the compared members cover >= 2/3 (LOOP_OVERLAP) of the counted union. So a row with or without a
//      badge ({row, cell} vs {row, cell, badge>[icon, text]}: 2/3) is a loop, a text field vs a select field (2/4)
//      is not, and a list of tables where one table is empty stays a loop;
//  (d) identical structure (overlap 1) is always a loop, apart from (a) and (b).
// A rejected candidate aligns by occurrence: the j-th such kid of each copy is one merged node.
// Order: the merged kids of a node follow its template's tree order; a kid the template lacks goes by its index in
// the first copy that has it (ties: the template's kid first). nodes are listed depth first in that order, which is
// the order Task 3 numbers IDs in.
// Every level is found on the union of all copies of the enclosing loop:
// the kids of all copies are merged by key `tag|cls` (a key without a loop aligns one-to-one, a key that has 2+ kids
// under any copy is a loop whose copies are all those kids). So rows of tables with 2, 1 and 5 rows are copies of one
// row loop. The template of a loop (and of any merged node) is its first copy in display order.
//  - nodes: only template nodes and nodes outside loops. A node that some copies lack has optional: true; when the
//    template copy lacks it, it is taken from the first copy that has it, so its `node` is a node of that copy, and
//    its `parent` is the template of its parent. loop = tpl of the nearest enclosing loop; a loop template root has
//    loop = itself.
//  - loops: outer loops before inner ones. parentLoop = tpl of the enclosing loop. copies exclude the template; i is
//    one 1-based display index per loop level joined by '.' (table 3 -> '3', its row 2 -> '3.2'; the template row of
//    table 1 is '1.1'). Added (not in the shared type): map = { copy node id: template node id } for every node of
//    the copy, the copy root included; inner loop copies inside it map to the inner templates, so Task 3+ can write
//    IDs on copies. A node taken from that copy because the template lacks it is in `nodes` and not in `map` (no
//    self-mapping).
// Optional is relative to the copies of the parent: a node present in every copy where its parent exists is not
// optional (the optional parent already says so).
//
// Loop answers (third argument opts = { dropped: [path], added: [path] }, default none; ids.mjs passes the user's
// answers from the ledger's `loops`, turned into node paths): `dropped` = template paths of candidate loop groups that
// are not loops (aligned by occurrence); `added` = a single node (a one-item or empty list) that is a loop template with
// zero copies.
//
// fingerprint(irNode, parentKey, idx = 0) -> string: JSON of [parentKey, tag, class, text (whitespace collapsed, 40
// chars) or '@' + icon ref, kid count, idx = index among the siblings with the same tag and class]. idx is a third
// argument (the brief names two) because a node does not know its siblings. In the Proposal, parentKey is the
// parent's `tag.cls` (stable when ids shift); Task 3 may recompute it with the parent's matched ID (spec 7).
import { screenCode } from './ids-format.mjs';

const textOf = (n) => (n.runs || []).map((r) => (r.br ? ' ' : r.t || '')).join('').replace(/\s+/g, ' ').trim();
const firstText = (n) => { const t = textOf(n); if (t) return t; for (const k of n.kids || []) { const s = firstText(k); if (s) return s; } return ''; };
const iconRef = (n) => (n.icon ? n.icon.ref || (n.icon.glyph != null ? `glyph:${n.icon.glyph}` : n.icon.svg ? 'svg' : '') : '');
const keyOf = (n) => `${n.tag || n.kind || ''}|${n.cls || ''}`;
export const LOOP_OVERLAP = 2 / 3;
const LEAF_TAGS = new Set(['li', 'option', 'tr', 'td']);
const structKeys = (n) => {
  const out = new Set();
  const walk = (x, path) => { out.add(path); for (const k of x.kids || []) walk(k, path + '/' + keyOf(k)); };
  walk(n, '');
  return out;
};
// is a candidate group (same parent key, 2+ under some copy) a loop by default? (rules a-d in the header)
function isLoopGroup(members) {
  const m0 = members[0];
  if (!(m0.cls || '').trim()) return false;
  if (members.every((m) => !(m.kids || []).length)) {
    if (LEAF_TAGS.has(m0.tag)) return true;
    return members.every((m) => m.kind === m0.kind && iconRef(m) === iconRef(m0));
  }
  const sets = members.filter((m) => (m.kids || []).length).map(structKeys);
  const all = new Set(sets.flatMap((x) => [...x]));
  const isShared = (k) => sets.every((x) => x.has(k));
  // count a path only when its parent path is shared: an optional subtree counts once, by its root key
  const counted = [...all].filter((k) => k === '' || isShared(k.slice(0, k.lastIndexOf('/'))));
  const shared = counted.filter(isShared).length;
  return shared >= LOOP_OVERLAP * counted.length - 1e-9;
}
const pkey = (n) => `${n.tag || n.kind || ''}.${n.cls || ''}`;
// paint of its own (IR paint): a background that is not transparent, a visible border side, a shadow
const clear = (c) => typeof c === 'string' && (/^transparent$/i.test(c.trim()) || /^rgba\(.*,\s*0(\.0*)?\s*\)$/.test(c.trim()));
const ownPaint = (n) => {
  const p = n.paint || {};
  const sides = Array.isArray(p.border) ? p.border : p.border ? [p.border] : [];
  return !!(p.bg && !clear(p.bg)) || sides.some((b) => b && Number(b.w) > 0 && b.style !== 'none' && b.style !== 'hidden' && !clear(b.color)) || !!p.shadow;
};
// a root kid that only wraps: a plain frame (not an instance, no paint of its own) whose only kid is a frame
const isWrapper = (k, inst) => k.kind === 'frame' && (k.kids || []).length === 1 && k.kids[0].kind === 'frame' && !inst.has(k.id) && !ownPaint(k);

export function fingerprint(irNode, parentKey, idx = 0) {
  const text = textOf(irNode).slice(0, 40);
  const ref = iconRef(irNode);
  return JSON.stringify([String(parentKey ?? ''), irNode.tag || irNode.kind || '', irNode.cls || '', text || (ref ? '@' + ref : ''), (irNode.kids || []).length, idx]);
}

const sameIdx = (n, parent) => {
  let i = 0;
  for (const k of parent.kids || []) { if (k === n) return i; if (keyOf(k) === keyOf(n)) i++; }
  return 0;
};

function instanceIndex(components, sid) {
  const m = new Map();
  for (const c of (components && components.components) || []) {
    for (const v of c.variants || []) for (const x of v.nodes || []) if (String(x.screen) === sid && !m.has(x.node)) m.set(x.node, c);
  }
  return m;
}

export function proposeScreen(irScreen, components, opts = { dropped: [], added: [] }) {
  const dropped = new Set((opts && opts.dropped) || []);
  const added = new Set((opts && opts.added) || []);
  const sid = String(irScreen.id ?? irScreen.name);
  const inst = instanceIndex(components, sid);
  const root = irScreen.tree;
  const sections = [];
  const nodes = [];
  const loops = [];
  const repOf = new Map(); // concrete node id -> template node id

  const entry = (n, { kids, section, parent, parentIr, loop, optional }) => {
    const c = inst.get(n.id);
    const e = { node: n.id, kind: n.kind, layout: n.kind === 'frame' && kids > 0, section, parent, loop, optional,
      fp: fingerprint(n, pkey(parentIr), sameIdx(n, parentIr)),
      name: n.kind === 'text' ? textOf(n).slice(0, 40) : n.kind === 'icon' ? iconRef(n) : (n.cls || '').trim().split(/\s+/)[0] || n.tag || '' };
    if (c) { e.kind = c.kind && c.kind !== 'other' ? c.kind : 'instance'; e.layout = false; e.name = c.name; e.cmp = c.name; }
    nodes.push(e);
    return e;
  };

  // u: a merged node = its copies [{ n, path, parent }] (cons[0] is the template); loopTpl: tpl of the nearest loop
  const build = (u, { section, parent, loopTpl, optional }) => {
    const rep = u.cons[0];
    for (const c of u.cons) repOf.set(c.n.id, rep.n.id);
    // group the kids of every copy by key, keys in order of first appearance
    const keys = [];
    const byKey = new Map();
    for (const c of u.cons) {
      const per = new Map();
      for (const k of c.n.kids || []) {
        const key = keyOf(k);
        if (!byKey.has(key)) { byKey.set(key, []); keys.push(key); }
        if (!per.has(key)) per.set(key, []);
        per.get(key).push(k);
      }
      for (const [key, list] of per) byKey.get(key).push({ c, list });
    }
    const groups = [];
    for (const key of keys) {
      const parts = byKey.get(key);
      const isLoop = parts.some((p) => p.list.length >= 2) && !dropped.has(parts[0].list[0].id) && isLoopGroup(parts.flatMap((p) => p.list));
      if (isLoop) {
        const cons = [];
        for (const { c, list } of parts) list.forEach((k, j) => cons.push({ n: k, path: [...c.path, j + 1], parent: c.n }));
        groups.push({ cons, isLoop, optional: parts.length < u.cons.length });
        continue;
      }
      // not a loop: the j-th kid with this key in each copy is one merged node
      const most = Math.max(...parts.map((p) => p.list.length));
      for (let j = 0; j < most; j++) {
        const has = parts.filter((p) => p.list.length > j);
        const cons = has.map(({ c, list }) => ({ n: list[j], path: c.path, parent: c.n }));
        groups.push({ cons, isLoop: added.has(cons[0].n.id), optional: has.length < u.cons.length });
      }
    }
    // display order: index among the kids of the first copy that has it, then that copy's rank (the template first)
    const rank = new Map(u.cons.map((c, i) => [c.n, i]));
    const at = (g) => [(g.cons[0].parent.kids || []).indexOf(g.cons[0].n), rank.get(g.cons[0].parent)];
    groups.sort((x, y) => { const a = at(x), b = at(y); return a[0] - b[0] || a[1] - b[1]; });
    const e = entry(rep.n, { kids: groups.length, section: section ?? rep.n.id, parent, parentIr: rep.parent, loop: loopTpl, optional });
    const sec = section ?? rep.n.id;
    for (const g of groups) {
      const tpl = g.cons[0].n.id;
      let li = null;
      if (g.isLoop) { li = { tpl, parentLoop: loopTpl, copies: g.cons.slice(1) }; loops.push(li); }
      build(g, { section: sec, parent: e.node, loopTpl: g.isLoop ? tpl : loopTpl, optional: g.optional });
    }
  };

  for (const k of root.kids || []) {
    let secRoot = k;
    let parent = root.id;
    let wrapper = null;
    if (isWrapper(k, inst)) { wrapper = k; secRoot = k.kids[0]; parent = k.id; }
    sections.push({ root: secRoot.id, hint: (secRoot.cls || '').trim() || firstText(secRoot).slice(0, 40) });
    if (wrapper) {
      entry(wrapper, { kids: 1, section: secRoot.id, parent: root.id, parentIr: root, loop: null, optional: false });
      repOf.set(wrapper.id, wrapper.id);
    }
    build({ cons: [{ n: secRoot, path: [], parent: wrapper || root }] }, { section: null, parent, loopTpl: null, optional: false });
  }

  // copies: index string and the map of every node in the copy to its template node
  for (const l of loops) {
    l.copies = l.copies.map((c) => {
      const map = {};
      const walk = (n) => { if (repOf.get(n.id) !== n.id) map[n.id] = repOf.get(n.id); (n.kids || []).forEach(walk); };
      walk(c.n);
      return { node: c.n.id, i: c.path.join('.'), map };
    });
  }
  return { screen: screenCode(irScreen.id ?? irScreen.name), sections, nodes, loops };
}
