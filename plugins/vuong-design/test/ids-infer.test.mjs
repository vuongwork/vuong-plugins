import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { proposeScreen, fingerprint } from '../core/ids-infer.mjs';

const IR = JSON.parse(readFileSync(new URL('./fixtures/ids-screen.json', import.meta.url), 'utf8'));
const SCREEN = IR.screens[0];
const CMPS = {
  components: [
    { name: 'Button/primary', kind: 'button', variants: [{ props: {}, template: { screen: 'ABC1002', node: 'n.1.1' }, nodes: [{ screen: 'ABC1002', node: 'n.1.1' }] }] },
    { name: 'Tab', kind: 'other', variants: [{ props: {}, template: { screen: 'ABC1002', node: 'n.3.0' }, nodes: ['n.3.0', 'n.3.1', 'n.3.2'].map((node) => ({ screen: 'ABC1002', node })) }] },
    { name: 'Elsewhere', kind: 'chip', variants: [{ props: {}, template: { screen: 'XYZ01', node: 'n.1.0' }, nodes: [{ screen: 'XYZ01', node: 'n.1.0' }] }] },
  ],
};
const P = proposeScreen(SCREEN, CMPS);
const node = (id) => P.nodes.find((n) => n.node === id);
const loop = (tpl) => P.loops.find((l) => l.tpl === tpl);
const find = (n, id) => (n.id === id ? n : (n.kids || []).map((k) => find(k, id)).find(Boolean));

test('screen code and sections: root kids, a single-kid wrapper goes one level down', () => {
  assert.equal(P.screen, 'ABC1002');
  assert.deepEqual(P.sections, [
    { root: 'n.0.0', hint: 'toolbar' },
    { root: 'n.1', hint: 'header' },
    { root: 'n.2', hint: 'list' },
    { root: 'n.3', hint: 'tabs' },
    { root: 'n.4', hint: 'panel' },
  ]);
  assert.equal(node('n'), undefined, 'the screen root is not a node of the proposal');
  assert.equal(node('n.0.0.0').section, 'n.0.0');
  assert.equal(node('n.2.0.1.0').section, 'n.2');
  assert.equal(node('n.0').section, 'n.0.0', 'the wrapper joins the section of its only kid');
  assert.equal(node('n.0.0').parent, 'n.0');
  assert.equal(node('n.1').parent, 'n');
});

test('section hint falls back to the first text when the root has no class', () => {
  const tree = { id: 'n', kind: 'frame', tag: 'div', cls: 'screen', kids: [
    { id: 'n.0', kind: 'frame', tag: 'div', cls: '', kids: [{ id: 'n.0.0', kind: 'text', tag: 'p', cls: '', runs: [{ t: '  A very long heading text that goes on and on past forty chars ' }], kids: [] }, { id: 'n.0.1', kind: 'icon', tag: 'svg', cls: 'icon', icon: { ref: 'ic-x' }, kids: [] }] },
  ] };
  const p = proposeScreen({ id: '01', tree }, null);
  assert.equal(p.screen, 'S01');
  assert.deepEqual(p.sections, [{ root: 'n.0', hint: 'A very long heading text that goes on an' }]);
});

test('node kinds and layout flags', () => {
  assert.deepEqual([node('n.1.0').kind, node('n.1.0').layout], ['text', false]);
  assert.deepEqual([node('n.0.0.0').kind, node('n.0.0.0').layout], ['icon', false]);
  assert.deepEqual([node('n.0.0.1').kind, node('n.0.0.1').layout], ['frame', false], 'a frame without kids is not layout');
  assert.deepEqual([node('n.1').kind, node('n.1').layout], ['frame', true]);
  assert.deepEqual([node('n.1.1').kind, node('n.1.1').layout, node('n.1.1').cmp], ['button', false, 'Button/primary']);
  assert.deepEqual([node('n.3.0').kind, node('n.3.0').cmp], ['instance', 'Tab'], "component kind 'other' -> 'instance'");
  assert.deepEqual([node('n.1.1.0').kind, node('n.1.1.0').parent], ['text', 'n.1.1'], 'instance internals are normal nodes');
  assert.equal(node('n.1.0').name, 'Order list');
  assert.equal(node('n.0.0.0').name, 'ic-search');
  assert.equal(node('n.1').name, 'header');
  // without components.json the instance root is a plain layout frame
  const q = proposeScreen(SCREEN, null);
  assert.deepEqual([q.nodes.find((n) => n.node === 'n.1.1').kind, q.nodes.find((n) => n.node === 'n.1.1').layout], ['frame', true]);
  for (const n of P.nodes) assert.deepEqual(Object.keys(n).slice(0, 9), ['node', 'kind', 'layout', 'section', 'parent', 'loop', 'optional', 'fp', 'name']);
});

test('nested loops: tables level 1, rows level 2 with joined indices', () => {
  const t = loop('n.2.0');
  assert.equal(t.parentLoop, null);
  assert.deepEqual(t.copies.map((c) => [c.node, c.i]), [['n.2.1', '2'], ['n.2.2', '3']]);
  const r = loop('n.2.0.1');
  assert.equal(r.parentLoop, 'n.2.0');
  assert.deepEqual(r.copies.map((c) => [c.node, c.i]), [
    ['n.2.0.2', '1.2'], ['n.2.1.1', '2.1'], ['n.2.2.1', '3.1'], ['n.2.2.2', '3.2'], ['n.2.2.3', '3.3'], ['n.2.2.4', '3.4'], ['n.2.2.5', '3.5'],
  ]);
  // template nodes carry the nearest loop; copies are not nodes
  assert.equal(node('n.2.0').loop, 'n.2.0');
  assert.equal(node('n.2.0.0').loop, 'n.2.0');
  assert.equal(node('n.2.0.1').loop, 'n.2.0.1');
  assert.equal(node('n.2.0.1.0').loop, 'n.2.0.1');
  assert.equal(node('n.2.0.1').parent, 'n.2.0');
  assert.equal(node('n.2').loop, null);
  for (const id of ['n.2.1', 'n.2.2', 'n.2.1.0', 'n.2.0.2', 'n.2.2.3.0']) assert.equal(node(id), undefined, id);
});

test('copy maps send every node of a copy to its template node', () => {
  const t2 = loop('n.2.0').copies.find((c) => c.node === 'n.2.2');
  assert.deepEqual(t2.map, {
    'n.2.2': 'n.2.0', 'n.2.2.0': 'n.2.0.0',
    'n.2.2.1': 'n.2.0.1', 'n.2.2.1.0': 'n.2.0.1.0',
    'n.2.2.2': 'n.2.0.1', 'n.2.2.2.0': 'n.2.0.1.0', 'n.2.2.2.1': 'n.2.0.2.1',
    'n.2.2.3': 'n.2.0.1', 'n.2.2.3.0': 'n.2.0.1.0',
    'n.2.2.4': 'n.2.0.1', 'n.2.2.4.0': 'n.2.0.1.0',
    'n.2.2.5': 'n.2.0.1', 'n.2.2.5.0': 'n.2.0.1.0',
  });
  const r = loop('n.2.0.1').copies.find((c) => c.node === 'n.2.0.2');
  assert.deepEqual(r.map, { 'n.2.0.2': 'n.2.0.1', 'n.2.0.2.0': 'n.2.0.1.0' }, 'the badge taken from this copy is a node, not a self-mapping');
  // every concrete node of the screen is either a proposal node or mapped in some copy
  const listed = new Set(P.nodes.map((n) => n.node));
  for (const l of P.loops) for (const c of l.copies) for (const k of Object.keys(c.map)) listed.add(k);
  const all = [];
  const walk = (n) => { all.push(n.id); (n.kids || []).forEach(walk); };
  SCREEN.tree.kids.forEach(walk);
  assert.deepEqual(all.filter((id) => !listed.has(id)), []);
});

test('a badge present in some rows is optional in the row template', () => {
  const b = node('n.2.0.2.1');
  assert.deepEqual([b.kind, b.optional, b.loop, b.parent], ['icon', true, 'n.2.0.1', 'n.2.0.1']);
  assert.equal(node('n.2.0.1.0').optional, false);
  assert.equal(node('n.2.0.0').optional, false, 'every table has a title');
});

test('a one-item list or an empty list is not a loop; same-class tabs are a proposed loop', () => {
  assert.equal(loop('n.4.0.0'), undefined);
  assert.equal(node('n.4.0.0').loop, null);
  assert.deepEqual([node('n.4.1').kind, node('n.4.1').layout], ['frame', false]);
  const tabs = loop('n.3.0');
  assert.deepEqual(tabs.copies.map((c) => [c.node, c.i]), [['n.3.1', '2'], ['n.3.2', '3']]);
  assert.equal(P.loops.length, 3);
});

test('fingerprint: tag, class, text or icon ref, kid count, index among same-class siblings; stable', () => {
  const h1 = find(SCREEN.tree, 'n.1.0');
  assert.equal(fingerprint(h1, 'div.header'), fingerprint(h1, 'div.header'));
  assert.notEqual(fingerprint(h1, 'div.header'), fingerprint(h1, 'div.other'));
  assert.notEqual(fingerprint(h1, 'div.header', 0), fingerprint(h1, 'div.header', 1));
  const fp = fingerprint(h1, 'div.header');
  for (const part of ['h1', 'Order list']) assert.ok(fp.includes(part), part);
  assert.ok(fingerprint(find(SCREEN.tree, 'n.0.0.0'), 'x').includes('ic-search'));
  const long = { tag: 'p', cls: 'a', kind: 'text', runs: [{ t: 'x'.repeat(60) }], kids: [] };
  assert.ok(fingerprint(long, '').includes('x'.repeat(40)) && !fingerprint(long, '').includes('x'.repeat(41)));
  const k1 = fingerprint({ tag: 'div', cls: 'a', kids: [{}] }, ''), k2 = fingerprint({ tag: 'div', cls: 'a', kids: [{}, {}] }, '');
  assert.notEqual(k1, k2);
  assert.equal(node('n.1.0').fp, fingerprint(h1, 'div.header', 0));
});

test('deterministic: two calls give the same proposal, the input is not changed', () => {
  const before = JSON.stringify(SCREEN);
  assert.deepEqual(proposeScreen(SCREEN, CMPS), proposeScreen(SCREEN, CMPS));
  assert.equal(JSON.stringify(SCREEN), before);
});

test('default loop rules: fields of different structure, icons with different refs, empty classes are not loops', () => {
  const T = (id, tag, cls, t) => ({ id, kind: 'text', tag, cls, runs: [{ t }], kids: [] });
  const I = (id, cls, ref) => ({ id, kind: 'icon', tag: 'svg', cls, icon: { ref }, kids: [] });
  const F = (id, cls, kids, tag = 'div') => ({ id, kind: 'frame', tag, cls, kids });
  const tree = F('n', 'screen', [F('n.0', 'form', [
    F('n.0.0', 'field', [T('n.0.0.0', 'label', 'lbl', 'Name'), F('n.0.0.1', 'input', [])]),
    F('n.0.1', 'field', [T('n.0.1.0', 'label', 'lbl', 'Kind'), F('n.0.1.1', 'select', [])]),
    F('n.0.2', 'icons', [I('n.0.2.0', 'icon', 'ic-a'), I('n.0.2.1', 'icon', 'ic-b'), I('n.0.2.2', 'icon', 'ic-c')]),
    F('n.0.3', 'stars', [I('n.0.3.0', 'star', 'ic-star'), I('n.0.3.1', 'star', 'ic-star')]),
    F('n.0.4', 'pair', [T('n.0.4.0', 'span', '', 'Label'), T('n.0.4.1', 'span', '', 'Value')]),
    F('n.0.5', 'rows', [F('n.0.5.0', 'row', [T('n.0.5.0.0', 'span', 'cell', 'A')]), F('n.0.5.1', 'row', [T('n.0.5.1.0', 'span', 'cell', 'B'), I('n.0.5.1.1', 'badge', 'ic-flag')])]),
  ])]);
  const p = proposeScreen({ id: 'XYZ01', tree }, null);
  assert.deepEqual(p.loops.map((l) => l.tpl), ['n.0.3.0', 'n.0.5.0']);
  const nd = (id) => p.nodes.find((n) => n.node === id);
  for (const id of ['n.0.0', 'n.0.1', 'n.0.1.0', 'n.0.1.1', 'n.0.2.1', 'n.0.2.2', 'n.0.4.0', 'n.0.4.1']) {
    assert.ok(nd(id), id);
    assert.deepEqual([nd(id).loop, nd(id).optional], [null, false], id);
  }
  assert.deepEqual([nd('n.0.5.1.1').optional, nd('n.0.5.1.1').loop], [true, 'n.0.5.0']);
  assert.equal(nd('n.0.3.1'), undefined);
});

const T = (id, tag, cls, t) => ({ id, kind: 'text', tag, cls, runs: [{ t }], kids: [] });
const I = (id, cls, ref) => ({ id, kind: 'icon', tag: 'svg', cls, icon: { ref }, kids: [] });
const F = (id, cls, kids, tag = 'div') => ({ id, kind: 'frame', tag, cls, kids });

test('an optional subtree with kids counts once: rows with or without a badge menu stay a loop', () => {
  const row = (id, menu) => F(id, 'row', [T(id + '.0', 'span', 'c1', 'A'), T(id + '.1', 'span', 'c2', 'B'),
    ...(menu ? [F(id + '.2', 'badge', [I(id + '.2.0', 'icon', 'ic-flag'), T(id + '.2.1', 'span', 'bt', 'New')])] : [])]);
  const tree = F('n', 'screen', [F('n.0', 'list', [row('n.0.0', false), row('n.0.1', true), row('n.0.2', false)])]);
  const p = proposeScreen({ id: 'XYZ01', tree }, null);
  assert.deepEqual(p.loops.map((l) => l.tpl), ['n.0.0']);
  const b = p.nodes.find((n) => n.node === 'n.0.1.2');
  assert.deepEqual([b.optional, b.loop, b.parent], [true, 'n.0.0', 'n.0.0']);
  assert.equal(p.nodes.find((n) => n.node === 'n.0.1.2.1').optional, false, 'relative to its optional parent');
});

test('a list of tables where one table is empty keeps the outer loop', () => {
  const grp = (id, rows, title = true) => F(id, 'grp', [...(title ? [T(id + '.0', 'span', 'ttl', 'G')] : []),
    ...Array.from({ length: rows }, (_, k) => F(id + '.' + (k + 1), 'row', [T(id + '.' + (k + 1) + '.0', 'span', 'cell', 'r' + k)]))]);
  for (const [label, empty] of [['title only', grp('n.0.0', 0)], ['no kids', F('n.0.0', 'grp', [])]]) {
    const tree = F('n', 'screen', [F('n.0', 'list', [empty, grp('n.0.1', 1), grp('n.0.2', 2)])]);
    const p = proposeScreen({ id: 'XYZ01', tree }, null);
    const outer = p.loops.find((l) => l.tpl === 'n.0.0');
    assert.ok(outer, label);
    assert.deepEqual(outer.copies.map((c) => c.i), ['2', '3'], label);
    const inner = p.loops.find((l) => l.parentLoop === 'n.0.0');
    assert.ok(inner, label);
    assert.deepEqual([inner.tpl, inner.copies.map((c) => c.i)], ['n.0.1.1', ['3.1', '3.2']], label);
  }
});

test('nodes follow tree order when a rejected group is re-merged by occurrence', () => {
  const tree = F('n', 'screen', [F('n.0', 'box', [T('n.0.0', 'span', '', 'x'), T('n.0.1', 'p', 'b', 'y'), T('n.0.2', 'span', '', 'z')])]);
  const p = proposeScreen({ id: 'XYZ01', tree }, null);
  assert.deepEqual(p.loops, []);
  assert.deepEqual(p.nodes.map((n) => n.node), ['n.0', 'n.0.0', 'n.0.1', 'n.0.2']);
  // the fixture: every list of kids under a template is in tree order
  const ids = P.nodes.map((n) => n.node);
  assert.ok(ids.indexOf('n.2.0.0') < ids.indexOf('n.2.0.1') && ids.indexOf('n.2.0.1') < ids.indexOf('n.2.0.2.1'));
});

test('loop answers: dropped = candidate templates treated as plain nodes; added = a single node is a loop template with no copies', () => {
  const base = proposeScreen(SCREEN, CMPS);
  assert.ok(base.loops.some((l) => l.tpl === 'n.3.0'));
  const d = proposeScreen(SCREEN, CMPS, { dropped: ['n.3.0'], added: [] });
  assert.ok(!d.loops.some((l) => l.tpl === 'n.3.0'), 'the tabs are no loop any more');
  assert.equal(d.loops.length, base.loops.length - 1);
  assert.equal(d.nodes.find((n) => n.node === 'n.3.0').loop, null);
  assert.ok(d.nodes.length > base.nodes.length - 1, 'the tabs are aligned by occurrence: their merged nodes stay');
  const a = proposeScreen(SCREEN, CMPS, { dropped: [], added: ['n.4.0.0'] });
  const l = a.loops.find((x) => x.tpl === 'n.4.0.0');
  assert.deepEqual(l && [l.parentLoop, l.copies], [null, []]);
  assert.equal(a.nodes.find((n) => n.node === 'n.4.0.0').loop, 'n.4.0.0');
  assert.equal(a.nodes.find((n) => n.node === 'n.4.1').loop, null);
  assert.deepEqual(proposeScreen(SCREEN, CMPS, { dropped: [], added: [] }), base, 'empty answers change nothing');
  assert.deepEqual(proposeScreen(SCREEN, CMPS, undefined), base);
});

test('wrapper rule: one level down only for a plain frame (no instance, no paint of its own) whose only kid is a frame', () => {
  const scr = (kids) => ({ id: 'XYZ01', tree: F('n', 'screen', kids) });
  const sec = (kids, cm = null) => proposeScreen(scr(kids), cm).sections.map((s) => s.root);
  // an only kid that is a text: the frame is the section root (the text is not lifted above its parent)
  assert.deepEqual(sec([F('n.0', 'row', [T('n.0.0', 'span', 't', 'Beta')])]), ['n.0']);
  // an instance with one kid: the instance is the section root
  const cm = { components: [{ name: 'row', kind: 'other', variants: [{ props: {}, template: { screen: 'XYZ01', node: 'n.0' }, nodes: [{ screen: 'XYZ01', node: 'n.0' }] }] }] };
  const P1 = proposeScreen(scr([F('n.0', 'row', [F('n.0.0', 'in', [T('n.0.0.0', 'span', 't', 'Beta')])])]), cm);
  assert.deepEqual(P1.sections.map((s) => s.root), ['n.0']);
  assert.deepEqual([P1.nodes.find((n) => n.node === 'n.0.0').parent, P1.nodes.find((n) => n.node === 'n.0').parent], ['n.0', 'n']);
  // a frame with a background, a border or a shadow of its own is drawn: it stays the section root
  const painted = (paint) => sec([{ ...F('n.0', 'card', [F('n.0.0', 'in', [T('n.0.0.0', 'span', 't', 'A')])]), paint }]);
  assert.deepEqual(painted({ bg: 'rgb(255, 255, 255)' }), ['n.0']);
  assert.deepEqual(painted({ border: [{ w: 0, style: 'none' }, { w: 0, style: 'none' }, { w: 1, style: 'solid', color: 'rgb(0, 0, 0)' }, { w: 0, style: 'none' }] }), ['n.0']);
  assert.deepEqual(painted({ shadow: '0 1px 2px rgb(0, 0, 0)' }), ['n.0']);
  // a transparent background and borders of width 0 are no paint: the plain wrapper goes one level down
  assert.deepEqual(painted({ bg: 'rgba(0, 0, 0, 0)', border: [{ w: 0, style: 'solid' }] }), ['n.0.0']);
  assert.deepEqual(sec([F('n.0', 'wrap', [F('n.0.0', 'in', [T('n.0.0.0', 'span', 't', 'A')])])]), ['n.0.0']);
});
