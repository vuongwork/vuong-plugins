import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { proposeScreen } from '../core/ids-infer.mjs';
import { assign, approve, listCandidates, readLedger, writeLedger, assignComponents, approveComponents } from '../core/ids-ledger.mjs';
import { IdError } from '../core/ids-format.mjs';

const IR = JSON.parse(readFileSync(new URL('./fixtures/ids-screen.json', import.meta.url), 'utf8'));
const SCREEN = IR.screens[0];
const clone = (x) => JSON.parse(JSON.stringify(x));
// node ids are tree paths ('n.1.2'): after an edit the IR renumbers them, as ds.mjs does
const renumber = (n, id = 'n') => { n.id = id; (n.kids || []).forEach((k, i) => renumber(k, `${id}.${i}`)); return n; };
const at = (tree, path) => path.split('.').slice(1).reduce((n, i) => n.kids[+i], tree);
const edit = (fn) => { const s = clone(SCREEN); fn(s.tree); renumber(s.tree); return s; };
const T = (tag, cls, t) => ({ id: '', kind: 'text', tag, cls, runs: [{ t }], kids: [] });
const F = (cls, kids) => ({ id: '', kind: 'frame', tag: 'div', cls, kids });

const P0 = proposeScreen(SCREEN, null);
const L0 = assign(P0, null).ledger;
const byNode = (L, node) => L.nodes.find((e) => e.node === node);
const byId = (L, id) => L.nodes.find((e) => e.id === id);
const ids = (L) => L.nodes.filter((e) => e.node).map((e) => `${e.node}=${e.id}`);

test('first run: every node proposed, numbered in display order, layout nodes L, copies on the template entry', () => {
  assert.equal(L0.v, 1);
  assert.equal(L0.screen, 'ABC1002');
  assert.deepEqual(Object.keys(L0.sections), ['HE', 'LI', 'PA', 'TA', 'TO']);
  assert.deepEqual(L0.sections.LI, { name: 'list', root: 'n.2', next: 4, nextL: 3 });
  for (const e of L0.nodes) assert.equal(e.status, 'proposed', e.id);
  assert.deepEqual(Object.keys(L0.nodes[0]), ['id', 'kind', 'status', 'parent', 'loop', 'optional', 'fp', 'origin', 'node', 'figma', 'cmp', 'name', 'copies']);
  const root = byId(L0, 'ABC1002');
  assert.deepEqual([root.node, root.kind, root.parent], ['n', 'screen', null]);
  assert.deepEqual(['n.0', 'n.0.0', 'n.0.0.0', 'n.0.0.1'].map((n) => byNode(L0, n).id), ['ABC1002-TO-L01', 'ABC1002-TO', 'ABC1002-TO-01', 'ABC1002-TO-02']);
  assert.equal(byNode(L0, 'n.0.0').parent, 'ABC1002-TO-L01', 'the section root sits in its wrapper');
  assert.deepEqual(['n.1', 'n.1.0', 'n.1.1', 'n.1.1.0'].map((n) => byNode(L0, n).id), ['ABC1002-HE', 'ABC1002-HE-01', 'ABC1002-HE-L01', 'ABC1002-HE-02']);
  assert.deepEqual(['n.2.0', 'n.2.0.0', 'n.2.0.1', 'n.2.0.1.0', 'n.2.0.2.1'].map((n) => byNode(L0, n).id),
    ['ABC1002-LI-L01', 'ABC1002-LI-01', 'ABC1002-LI-L02', 'ABC1002-LI-02', 'ABC1002-LI-03']);
  assert.equal(byNode(L0, 'n.1.1').kind, 'layout');
  assert.equal(byNode(L0, 'n.1.0').kind, 'text');
  // loops: copies are not entries; they hang on the template entry with their deepest index
  for (const n of ['n.2.1', 'n.2.2', 'n.2.2.3', 'n.3.1', 'n.2.0.2']) assert.equal(byNode(L0, n), undefined, n);
  assert.deepEqual(byId(L0, 'ABC1002-LI-L01').copies, [{ i: '2', node: 'n.2.1', figma: null }, { i: '3', node: 'n.2.2', figma: null }]);
  assert.deepEqual(byId(L0, 'ABC1002-LI-01').copies.map((c) => [c.i, c.node]), [['2', 'n.2.1.0'], ['3', 'n.2.2.0']]);
  assert.deepEqual(byId(L0, 'ABC1002-LI-L02').copies.map((c) => c.i), ['1.2', '2.1', '3.1', '3.2', '3.3', '3.4', '3.5']);
  assert.deepEqual(byId(L0, 'ABC1002-LI-03').copies, [{ i: '3.2', node: 'n.2.2.2.1', figma: null }]);
  assert.deepEqual([byId(L0, 'ABC1002-LI-03').optional, byId(L0, 'ABC1002-LI-03').loop], [true, 'ABC1002-LI-L02']);
  assert.equal(byId(L0, 'ABC1002-LI-L01').loop, 'ABC1002-LI-L01', 'a template root carries its own loop');
  assert.equal(byId(L0, 'ABC1002-LI-01').loop, 'ABC1002-LI-L01');
  assert.equal(byNode(L0, 'n.2').loop, null);
  assert.deepEqual(byNode(L0, 'n.3.0').copies.map((c) => c.i), ['2', '3']);
  // sorted by id
  const sorted = [...L0.nodes].map((e) => e.id);
  assert.deepEqual(L0.nodes.map((e) => e.id), sorted.sort((a, b) => (a < b ? -1 : 1)));
});

test('re-run on the same tree: same ledger, nothing uncertain or gone', () => {
  const r = assign(P0, L0);
  assert.deepEqual(r.ledger, L0);
  assert.deepEqual([r.uncertain, r.gone], [[], []]);
  assert.deepEqual(assign(P0, clone(L0)).ledger, L0, 'old ledger read back from JSON');
});

test('writeLedger/readLedger round trip, byte-identical rewrite, one node per line sorted by id', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-ids-'));
  try {
    const CL = assignComponents({ components: [] }, null, []);
    const files = writeLedger(dir, { screens: { ABC1002: L0 }, components: CL });
    assert.deepEqual(files.map((f) => f.slice(dir.length + 1)).sort(), ['ABC1002.json', '_components.json']);
    const text = readFileSync(join(dir, 'ABC1002.json'), 'utf8');
    assert.ok(text.endsWith('}\n'));
    const lines = text.split('\n').filter((l) => l.startsWith('    {"id":'));
    assert.equal(lines.length, L0.nodes.length);
    assert.deepEqual(lines.map((l) => JSON.parse(l.replace(/,$/, '')).id), L0.nodes.map((e) => e.id));
    const back = readLedger(dir);
    assert.deepEqual(back.screens.ABC1002, L0);
    assert.deepEqual(back.components, CL);
    assert.deepEqual(writeLedger(dir, back), [], 'nothing to rewrite');
    assert.equal(readFileSync(join(dir, 'ABC1002.json'), 'utf8'), text);
    assert.deepEqual(readLedger(join(dir, 'missing')), { screens: {}, components: { v: 1, components: [], pending: [] } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('inserting a node in the middle of a section keeps every old ID; the new node takes next', () => {
  const s = edit((t) => at(t, 'n.1').kids.splice(1, 0, T('p', 'sub', 'Subtitle')));
  const r = assign(proposeScreen(s, null), L0);
  assert.deepEqual([r.uncertain, r.gone], [[], []]);
  assert.equal(byNode(r.ledger, 'n.1.1').id, 'ABC1002-HE-03');
  assert.equal(byNode(r.ledger, 'n.1.1').status, 'proposed');
  assert.equal(byNode(r.ledger, 'n.1.2').id, 'ABC1002-HE-L01', 'the button moved from n.1.1 to n.1.2 and kept its ID');
  assert.equal(r.ledger.sections.HE.next, 4);
  const before = new Map(L0.nodes.map((e) => [e.id, e]));
  for (const e of r.ledger.nodes) if (before.has(e.id)) assert.equal(e.kind, before.get(e.id).kind, e.id);
  assert.equal(r.ledger.nodes.length, L0.nodes.length + 1);
});

test('changing the text of a title keeps its ID (parent + position + tag/class)', () => {
  const s = edit((t) => { at(t, 'n.1.0').runs = [{ t: 'Orders' }]; at(t, 'n.2.0.0').runs = [{ t: 'First group' }]; });
  const r = assign(proposeScreen(s, null), L0);
  assert.deepEqual([r.uncertain, r.gone], [[], []]);
  assert.deepEqual([byNode(r.ledger, 'n.1.0').id, byNode(r.ledger, 'n.1.0').name], ['ABC1002-HE-01', 'Orders']);
  assert.equal(byNode(r.ledger, 'n.2.0.0').id, 'ABC1002-LI-01');
  assert.deepEqual(ids(r.ledger), ids(L0));
});

// two class-less boxes are not a loop (ids-infer rule a); renaming the class of the first leaves 2 old candidates
const CARDS = (cls0) => ({ id: 'XYZ01', tree: renumber(F('screen', [F('box', [T('h2', 'ttl', 'Cards'), F(cls0, [T('span', 'v', 'A')]), F('', [T('span', 'v', 'B')])])])) });

test('a class change with 2 candidates is uncertain: no new ID until approve answers matches', () => {
  const L1 = assign(proposeScreen(CARDS(''), null), null).ledger;
  assert.deepEqual(ids(L1), ['n=XYZ01', 'n.0=XYZ01-BO', 'n.0.0=XYZ01-BO-01', 'n.0.1.0=XYZ01-BO-02', 'n.0.2.0=XYZ01-BO-03', 'n.0.1=XYZ01-BO-L01', 'n.0.2=XYZ01-BO-L02']);
  const r = assign(proposeScreen(CARDS('panel'), null), L1);
  const u = r.uncertain.find((x) => x.node === 'n.0.1');
  assert.deepEqual(u.candidates, ['XYZ01-BO-L01', 'XYZ01-BO-L02']);
  assert.equal(r.ledger.nodes.length, L1.nodes.length, 'no ID was made');
  assert.deepEqual([r.ledger.sections.BO.next, r.ledger.sections.BO.nextL], [4, 3]);
  assert.equal(byNode(r.ledger, 'n.0.1'), undefined);
  assert.equal(byNode(r.ledger, 'n.0.1.0'), undefined, 'kids of an uncertain node wait too');
  assert.deepEqual(r.gone, [], 'candidates are not gone');
  assert.ok(r.ledger.pending.some((p) => p.node === 'n.0.1.0'));
  // answering resolves the node and its kids; the other card matches the other ID
  const matches = Object.fromEntries(r.uncertain.map((x) => [x.node, x.node === 'n.0.1' ? 'XYZ01-BO-L01' : 'XYZ01-BO-L02']));
  const a = approve(r.ledger, { matches });
  assert.deepEqual(ids(a), ids(L1));
  assert.deepEqual(a.pending, []);
  assert.equal(byNode(a, 'n.0.1').fp, r.ledger.pending.find((p) => p.node === 'n.0.1').fp);
  // 'new' takes the next number; an answer that is not a candidate throws
  const b = approve(r.ledger, { matches: { ...matches, 'n.0.1': 'new' } });
  assert.equal(byNode(b, 'n.0.1').id, 'XYZ01-BO-L03');
  assert.equal(byNode(b, 'n.0.1.0').id, 'XYZ01-BO-02', 'its kid is the only free match on the screen: moved under the new box');
  assert.throws(() => approve(r.ledger, { matches: { 'n.0.1': 'XYZ01-BO-01' } }), IdError);
});

test('a deleted node is gone, stays until approve({ deleted }); its number is never given again', () => {
  const s1 = edit((t) => at(t, 'n.1').kids.splice(1, 0, T('p', 'sub', 'Subtitle')));
  const L1 = assign(proposeScreen(s1, null), L0).ledger;
  assert.equal(byNode(L1, 'n.1.1').id, 'ABC1002-HE-03');
  const r2 = assign(P0, L1); // the subtitle is removed again
  assert.deepEqual([r2.gone, r2.uncertain], [['ABC1002-HE-03'], []]);
  const g = byId(r2.ledger, 'ABC1002-HE-03');
  assert.deepEqual([g.status, g.node, g.copies], ['proposed', null, []]);
  assert.deepEqual(assign(P0, r2.ledger).gone, ['ABC1002-HE-03'], 'still gone on the next run');
  const L2 = approve(r2.ledger, { deleted: ['ABC1002-HE-03'] });
  assert.equal(byId(L2, 'ABC1002-HE-03').status, 'deleted');
  assert.deepEqual(assign(P0, L2).gone, []);
  const s3 = edit((t) => at(t, 'n.1').kids.push(T('span', 'note', 'Note')));
  const r3 = assign(proposeScreen(s3, null), L2);
  assert.deepEqual(r3.uncertain, []);
  assert.equal(byNode(r3.ledger, 'n.1.2').id, 'ABC1002-HE-04');
  assert.equal(byId(r3.ledger, 'ABC1002-HE-03').status, 'deleted');
  assert.throws(() => approve(r2.ledger, { deleted: ['ABC1002-HE-01'] }), IdError, 'a node still on the screen cannot be deleted');
});

test('approve renames a section with only proposed IDs; a section with official IDs throws', () => {
  const a = approve(L0, { sections: { LI: 'OR' } });
  assert.deepEqual(Object.keys(a.sections), ['HE', 'OR', 'PA', 'TA', 'TO']);
  assert.equal(byNode(a, 'n.2').id, 'ABC1002-OR');
  assert.equal(byNode(a, 'n.2.0.1').id, 'ABC1002-OR-L02');
  assert.deepEqual([byNode(a, 'n.2.0.1.0').parent, byNode(a, 'n.2.0.1.0').loop], ['ABC1002-OR-L02', 'ABC1002-OR-L02']);
  assert.ok(a.nodes.every((e) => !e.id.startsWith('ABC1002-LI')));
  assert.equal(byNode(a, 'n.1.0').id, 'ABC1002-HE-01');
  assert.throws(() => approve(a, { sections: { OR: 'XX' } }), IdError, 'already official');
  assert.throws(() => approve(L0, { sections: { LI: 'HE' } }), IdError, 'code taken');
  assert.throws(() => approve(L0, { sections: { LI: 'x1' } }), IdError, 'bad code');
  const swap = approve(L0, { sections: { LI: 'HE', HE: 'LI' } });
  assert.equal(byNode(swap, 'n.2').id, 'ABC1002-HE');
  assert.equal(byNode(swap, 'n.1.0').id, 'ABC1002-LI-01');
});

test('approve with no open answers makes every proposed ID official; re-run keeps official', () => {
  const a = approve(L0, {});
  assert.ok(a.nodes.every((e) => e.status === 'official'));
  assert.deepEqual(L0.nodes.map((e) => e.status)[0], 'proposed', 'input not changed');
  const r = assign(P0, a);
  assert.deepEqual(r.ledger, a);
  const s = edit((t) => at(t, 'n.1').kids.push(T('span', 'note', 'Note')));
  const r2 = assign(proposeScreen(s, null), a);
  assert.deepEqual([byNode(r2.ledger, 'n.1.2').status, byNode(r2.ledger, 'n.1.0').status], ['proposed', 'official']);
  const loops = approve(L0, { loopsDropped: ['ABC1002-TA-L01'], loopsAdded: ['ABC1002-PA-L02'] }).loops;
  assert.deepEqual(loops, { dropped: ['ABC1002-TA-L01'], added: ['ABC1002-PA-L02'] });
  assert.throws(() => approve(L0, { loopsDropped: ['ABC1002-ZZ-01'] }), IdError);
});

test("origin:'figma' entries are carried over unchanged and never matched with the HTML tree", () => {
  const hand = { id: 'ABC1002-HE-09', kind: 'text', status: 'official', parent: 'ABC1002-HE', loop: null, optional: false,
    fp: '["text","Hand",0]', origin: 'figma', node: null, figma: '12:34', cmp: null, name: 'Hand', copies: [] };
  const old = { ...clone(L0), nodes: [...clone(L0).nodes, hand], sections: { ...clone(L0).sections, HE: { ...L0.sections.HE, next: 10 } } };
  const s = edit((t) => at(t, 'n.1').kids.push(T('span', 'note', 'Hand')));
  const r = assign(proposeScreen(s, null), old);
  assert.deepEqual(byId(r.ledger, 'ABC1002-HE-09'), hand);
  assert.equal(byNode(r.ledger, 'n.1.2').id, 'ABC1002-HE-10');
  assert.deepEqual([r.uncertain, r.gone], [[], []]);
});

const CMPS = (btnName = 'Button/primary') => ({ components: [
  { name: btnName, kind: 'button', variants: [{ props: {}, template: { screen: 'ABC1002', node: 'n.1.1' }, nodes: [{ screen: 'ABC1002', node: 'n.1.1' }] },
    { props: { size: 's' }, template: { screen: 'ABC1002', node: 'n.1.1' }, nodes: [] }] },
  { name: 'Tab', kind: 'other', variants: [{ props: {}, template: { screen: 'ABC1002', node: 'n.3.0' }, nodes: ['n.3.0', 'n.3.1', 'n.3.2'].map((node) => ({ screen: 'ABC1002', node })) }] },
] });

test('assignComponents: C-<name>, children C-<name>-NN from the template tree; a renamed component keeps its ID', () => {
  const C = assignComponents(CMPS(), null, IR.screens);
  assert.deepEqual(C.components.map((c) => [c.id, c.key, c.node]), [['C-Button', 'Button/primary', 'n.1.1'], ['C-Tab', 'Tab', 'n.3.0']]);
  assert.deepEqual(C.components[0].nodes.map((n) => [n.id, n.node, n.status]), [['C-Button-01', 'n.1.1.0', 'proposed']]);
  assert.deepEqual(C.components[1].nodes.map((n) => n.id), ['C-Tab-01']);
  assert.deepEqual(assignComponents(CMPS(), C, IR.screens), C, 'stable on re-run');
  const R = assignComponents(CMPS('Btn/primary'), C, IR.screens);
  assert.deepEqual(R.components.map((c) => [c.id, c.key]), [['C-Button', 'Btn/primary'], ['C-Tab', 'Tab']]);
  assert.deepEqual(R.components[0].nodes, C.components[0].nodes);
  // a new component never reuses an old ID
  const N = assignComponents({ components: [{ name: 'Button', kind: 'button', variants: [{ template: { screen: 'ABC1002', node: 'n.4.0' }, nodes: [] }] }] }, C, IR.screens);
  assert.ok(N.components.some((c) => c.id === 'C-Button-2' && c.key === 'Button'));
});

test('instances on a screen: an instance without a layer of the template maps its nodes by kind, not by position', () => {
  // real Figma run: the template button has an icon then a text; a button without its icon has its text at the icon's path
  const C = assignComponents(CMPS(), null, IR.screens);
  const b = C.components[0];
  b.nodes = [{ id: 'C-Button-02', kind: 'icon', status: 'official', parent: 'C-Button', fp: '["div.btn","svg","icon","@ic-check",0,0]', node: 'n.1.1.0', name: 'ic-check' },
    { ...b.nodes[0], id: 'C-Button-03', node: 'n.1.1.1' }];
  const L = assign(proposeScreen(SCREEN, CMPS()), null, { components: C }).ledger;
  assert.equal(byNode(L, 'n.1.1.0').kind, 'text');
  assert.deepEqual(byNode(L, 'n.1.1.0').cmp, { id: 'C-Button', node: 'C-Button-03' });
  // two template nodes of that kind and head: none rather than a guess
  b.nodes.push({ ...b.nodes[1], id: 'C-Button-04', node: 'n.1.1.2' });
  assert.deepEqual(assign(proposeScreen(SCREEN, CMPS()), null, { components: C }).ledger.nodes.find((e) => e.node === 'n.1.1.0').cmp, { id: 'C-Button', node: null });
});

test('instances on a screen: root and children carry cmp from the components ledger', () => {
  const C = assignComponents(CMPS(), null, IR.screens);
  const L = assign(proposeScreen(SCREEN, CMPS()), null, { components: C }).ledger;
  assert.deepEqual(byNode(L, 'n.1.1').cmp, { id: 'C-Button', node: 'C-Button' });
  assert.equal(byNode(L, 'n.1.1').kind, 'button');
  assert.deepEqual(byNode(L, 'n.1.1.0').cmp, { id: 'C-Button', node: 'C-Button-01' });
  assert.deepEqual(byNode(L, 'n.3.0.0').cmp, { id: 'C-Tab', node: 'C-Tab-01' });
  assert.equal(byNode(L, 'n.1.0').cmp, null);
  assert.deepEqual(assign(proposeScreen(SCREEN, CMPS()), L, { components: C }).ledger, L);
});

test('a node moved to another section keeps its ID; parent updated, its kids matched under it', () => {
  const s = edit((t) => { const btn = at(t, 'n.1').kids.splice(1, 1)[0]; at(t, 'n.4').kids.push(btn); at(t, 'n.1').kids.push(T('p', 'sub', 'Sub')); });
  const r = assign(proposeScreen(s, null), L0);
  assert.deepEqual([r.uncertain, r.gone], [[], []]);
  const b = byId(r.ledger, 'ABC1002-HE-L01');
  assert.deepEqual([b.node, b.parent], ['n.4.2', 'ABC1002-PA']);
  assert.deepEqual([byId(r.ledger, 'ABC1002-HE-02').node, byId(r.ledger, 'ABC1002-HE-02').parent], ['n.4.2.0', 'ABC1002-HE-L01']);
  assert.equal(byNode(r.ledger, 'n.1.1').id, 'ABC1002-HE-03', 'the node added in its old place is new');
  assert.equal(r.ledger.nodes.length, L0.nodes.length + 1);
  assert.deepEqual(assign(proposeScreen(s, null), r.ledger).ledger, r.ledger, 'stable after the move');
});

test('a move with two equal candidates is uncertain; the answer keeps the chosen ID', () => {
  // class-less twins are not a loop (ids-infer rule a)
  const scr = (box, side) => ({ id: 'XYZ01', tree: renumber(F('screen', [F('box', [T('h2', 'ttl', 'Box'), T('span', 'k', 'K'), ...box]), F('side', [T('h2', 'st', 'Side'), T('span', 'k2', 'K2'), ...side])])) });
  const L1 = assign(proposeScreen(scr([T('p', '', 'Hi'), T('p', '', 'Hi')], []), null), null).ledger;
  const r = assign(proposeScreen(scr([], [T('p', '', 'Hi')]), null), L1);
  assert.deepEqual(r.uncertain, [{ node: 'n.1.2', candidates: ['XYZ01-BO-03', 'XYZ01-BO-04'] }]);
  assert.equal(r.ledger.nodes.length, L1.nodes.length, 'no new ID');
  assert.deepEqual(r.gone, []);
  const a = approve(r.ledger, { matches: { 'n.1.2': 'XYZ01-BO-04' } });
  assert.deepEqual([byId(a, 'XYZ01-BO-04').node, byId(a, 'XYZ01-BO-04').parent], ['n.1.2', 'XYZ01-SI']);
  assert.deepEqual(assign(proposeScreen(scr([], [T('p', '', 'Hi')]), null), a).gone, ['XYZ01-BO-03']);
  // the answer 'new' is final: next number, nothing left to ask
  const n = approve(r.ledger, { matches: { 'n.1.2': 'new' } });
  assert.equal(byNode(n, 'n.1.2').id, 'XYZ01-SI-03');
  assert.deepEqual(n.pending, []);
  assert.deepEqual([byId(n, 'XYZ01-BO-03').node, byId(n, 'XYZ01-BO-04').node], [null, null]);
  // an answer naming an ID that is deleted or already taken says why
  const d = { ...r.ledger, nodes: r.ledger.nodes.map((e) => (e.id === 'XYZ01-BO-03' ? { ...e, status: 'deleted' } : e)) };
  assert.throws(() => approve(d, { matches: { 'n.1.2': 'XYZ01-BO-03' } }), /n\.1\.2 -> XYZ01-BO-03: XYZ01-BO-03 is deleted/);
});

test('components: an unclear rename (two candidates) waits with no ID; approveComponents resolves it', () => {
  const tabs = (names) => ({ components: names.map(([name, node]) => ({ name, kind: 'other', variants: [{ template: { screen: 'ABC1002', node }, nodes: [] }] })) });
  const C = assignComponents(tabs([['Tab', 'n.3.0'], ['Tab2', 'n.3.1']]), null, IR.screens);
  assert.deepEqual(C.components.map((c) => c.id), ['C-Tab', 'C-Tab2']);
  const R = assignComponents(tabs([['TabX', 'n.3.0']]), C, IR.screens);
  assert.deepEqual(R.pending.map((p) => [p.key, p.candidates]), [['TabX', ['C-Tab', 'C-Tab2']]]);
  assert.deepEqual(R.components.map((c) => c.id), ['C-Tab', 'C-Tab2'], 'no new component ID');
  const A = approveComponents(R, { matches: { TabX: 'C-Tab2' } });
  const t2 = A.components.find((c) => c.id === 'C-Tab2');
  assert.deepEqual([t2.key, t2.node, t2.status, t2.nodes.map((k) => [k.id, k.node, k.status])], ['TabX', 'n.3.0', 'official', [['C-Tab2-01', 'n.3.0.0', 'official']]]);
  assert.deepEqual(A.pending, []);
  assert.equal(A.components.find((c) => c.id === 'C-Tab').status, 'proposed', 'a gone component is not made official');
  const N = approveComponents(R, { matches: { TabX: 'new' } });
  assert.ok(N.components.some((c) => c.id === 'C-TabX' && c.nodes.length === 1));
  assert.throws(() => approveComponents(R, { matches: { TabX: 'C-Button' } }), IdError);
  // a deleted component ID is never given again, even when the same name comes back
  const gone = assignComponents(tabs([['Tab2', 'n.3.1']]), approveComponents(C, {}), IR.screens);
  const del = approveComponents(gone, { deleted: ['C-Tab'] });
  const back = assignComponents(tabs([['Tab', 'n.3.0'], ['Tab2', 'n.3.1']]), del, IR.screens);
  assert.deepEqual(back.components.map((c) => [c.id, c.key, c.status, c.node]),
    [['C-Tab', 'Tab', 'deleted', null], ['C-Tab2', 'Tab2', 'official', 'n.3.1'], ['C-Tab-2', 'Tab', 'proposed', 'n.3.0']]);
  assert.deepEqual(assignComponents(tabs([['TabX', 'n.3.0']]), A, IR.screens), A, 'stable after the answer');
});

test('components: an unclear template node waits; the answer keeps the chosen ID', () => {
  const scr = (cls0) => ({ id: 'XYZ01', tree: renumber(F('screen', [F('cmp', [F(cls0, [T('span', 'v', 'A')]), F('', [T('span', 'v', 'B')])])])) });
  const cm = { components: [{ name: 'Card', kind: 'card', variants: [{ template: { screen: 'XYZ01', node: 'n.0' }, nodes: [] }] }] };
  const C = assignComponents(cm, null, [scr('')]);
  assert.deepEqual(C.components[0].nodes.map((k) => [k.id, k.node]), [['C-Card-01', 'n.0.0'], ['C-Card-02', 'n.0.1'], ['C-Card-03', 'n.0.0.0'], ['C-Card-04', 'n.0.1.0']]);
  const R = assignComponents(cm, C, [scr('panel')]);
  const c = R.components[0];
  assert.deepEqual(c.pending.filter((p) => p.candidates.length).map((p) => [p.node, p.candidates]), [['n.0.0', ['C-Card-01', 'C-Card-02']], ['n.0.1', ['C-Card-01', 'C-Card-02']]]);
  assert.equal(c.next, 5, 'no new ID');
  const A = approveComponents(R, { matches: { 'n.0.0': 'C-Card-01' } });
  assert.deepEqual(A.components[0].nodes.map((k) => [k.id, k.node]), C.components[0].nodes.map((k) => [k.id, k.node]));
  assert.deepEqual(A.components[0].pending, []);
});

test('ctx.pin forces nodes onto old IDs before matching; a deleted, unknown or taken ID throws', () => {
  // the tabs stop being a loop: n.3.0 keeps the template's ID, the other tabs are new
  const tpl = byNode(L0, 'n.3.0');
  const kid = byNode(L0, 'n.3.0.0');
  const P = proposeScreen(SCREEN, null, { dropped: ['n.3.0'], added: [] });
  const r = assign(P, L0, { pin: { 'n.3.0': tpl.id, 'n.3.0.0': kid.id } });
  assert.equal(byNode(r.ledger, 'n.3.0').id, tpl.id);
  assert.equal(byNode(r.ledger, 'n.3.0.0').id, kid.id);
  assert.equal(byNode(r.ledger, 'n.3.0').loop, null, 'no longer its own loop');
  assert.deepEqual(r.ledger.pending, []);
  assert.deepEqual(r.uncertain, []);
  for (const n of ['n.3.1', 'n.3.2']) assert.ok(!L0.nodes.some((e) => e.id === byNode(r.ledger, n).id), n);
  // an official pinned ID keeps its status
  const off = approve(L0);
  assert.equal(byNode(assign(P, off, { pin: { 'n.3.0': tpl.id } }).ledger, 'n.3.0').status, 'official');
  // conflicts
  const del = { ...L0, nodes: L0.nodes.map((e) => (e.id === tpl.id ? { ...e, status: 'deleted', node: null } : e)) };
  assert.throws(() => assign(P, del, { pin: { 'n.3.0': tpl.id } }), IdError);
  assert.throws(() => assign(P, L0, { pin: { 'n.3.0': 'ABC1002-ZZ-99' } }), IdError);
  assert.throws(() => assign(P, L0, { pin: { 'n.3.0': tpl.id, 'n.3.1': tpl.id } }), IdError);
});

test('components: a component ID never equals another component\'s node ID (col / col-12), in either order', () => {
  const kids = Array.from({ length: 13 }, (_, i) => T('span', 'v', `K${i}`));
  const scr = { id: 'XYZ01', tree: renumber(F('screen', [F('col', kids), F('box', [T('span', 'w', 'W')])])) };
  const cm = (names) => ({ components: names.map(([name, node]) => ({ name, kind: 'other', variants: [{ template: { screen: 'XYZ01', node }, nodes: [] }] })) });
  const every = (C) => C.components.flatMap((c) => [c.id, ...c.nodes.map((k) => k.id)]);
  // col first: its 12th node is C-col-12, so the component col-12 cannot take that ID
  const A = assignComponents(cm([['col', 'n.0'], ['col-12', 'n.1']]), null, [scr]);
  assert.ok(A.components[0].nodes.some((k) => k.id === 'C-col-12'));
  assert.equal(A.components.find((c) => c.key === 'col-12').id, 'C-col-12-2');
  assert.equal(new Set(every(A)).size, every(A).length, 'every ID once');
  // col-12 first: the 12th node of col skips the number the component holds
  const B = assignComponents(cm([['col-12', 'n.1'], ['col', 'n.0']]), null, [scr]);
  assert.equal(B.components.find((c) => c.key === 'col-12').id, 'C-col-12');
  assert.deepEqual(B.components.find((c) => c.key === 'col').nodes.map((k) => k.id).slice(10), ['C-col-11', 'C-col-13', 'C-col-14']);
  assert.equal(new Set(every(B)).size, every(B).length, 'every ID once');
  assert.deepEqual(assignComponents(cm([['col-12', 'n.1'], ['col', 'n.0']]), B, [scr]), B, 'stable on re-run');
  // a deleted node ID is taken too: a new component never gets it
  const D = approveComponents(assignComponents(cm([['col', 'n.0']]), null, [scr]), {});
  const gone = assignComponents(cm([['col', 'n.0']]), D, [{ id: 'XYZ01', tree: renumber(F('screen', [F('col', kids.slice(0, 11)), F('box', [T('span', 'w', 'W')])])) }]);
  const del = approveComponents(gone, { deleted: ['C-col-12', 'C-col-13'] });
  const back = assignComponents(cm([['col', 'n.0'], ['col-12', 'n.1']]), del, [{ id: 'XYZ01', tree: renumber(F('screen', [F('col', kids.slice(0, 11)), F('box', [T('span', 'w', 'W')])])) }]);
  assert.equal(back.components.find((c) => c.key === 'col-12').id, 'C-col-12-2');
});

test('approve: loops is the state (drop, undrop, unmark); loopsDropped/loopsAdded still add; both together throw', () => {
  const a = approve(L0, { loops: { dropped: ['ABC1002-LI-L01'], added: [] } });
  assert.deepEqual(a.loops, { dropped: ['ABC1002-LI-L01'], added: [] });
  assert.deepEqual(approve(a, { loops: { dropped: [], added: [] } }).loops, { dropped: [], added: [], undropped: ['ABC1002-LI-L01'] });
  const b = approve(approve(L0, { loopsDropped: ['ABC1002-LI-L01'] }), { loopsDropped: ['ABC1002-LI-L02'] });
  assert.deepEqual(b.loops.dropped, ['ABC1002-LI-L01', 'ABC1002-LI-L02']);
  assert.throws(() => approve(L0, { loops: { dropped: [], added: [] }, loopsDropped: ['ABC1002-LI-L01'] }), IdError);
  assert.throws(() => approve(L0, { loops: { dropped: ['ABC1002-ZZ-99'], added: [] } }), /no ID/);
  assert.throws(() => approve(L0, { loops: { dropped: [], added: ['ABC1002-ZZ-99'] } }), /no ID/);
  // one ID dropped and marked at once: refused (the next Submit would turn the list back on unasked)
  assert.throws(() => approve(L0, { loops: { dropped: ['ABC1002-LI-L01'], added: ['ABC1002-LI-L01'] } }), (e) => e instanceof IdError && /both dropped and marked/.test(e.message));
});

test('listCandidates: the template of a dropped list is not offered (its switch turns it back on)', () => {
  const D = JSON.parse(JSON.stringify(L0));
  const t = D.nodes.find((e) => e.id === 'ABC1002-LI-L01');
  // as the ids step leaves a dropped list: the template is a single node, its rows separate items
  t.loop = null; t.copies = [];
  for (const e of D.nodes) if (e.loop === 'ABC1002-LI-L01') e.loop = null;
  assert.ok(listCandidates(D).some((x) => x.id === 'ABC1002-LI-L01'), 'a plain node like this one is a candidate');
  D.loops = { dropped: ['ABC1002-LI-L01'], added: [] };
  assert.ok(!listCandidates(D).some((x) => x.id === 'ABC1002-LI-L01'));
});

test('listCandidates: html nodes that can be marked as a list template', () => {
  const c = listCandidates(L0);
  const idsOf = c.map((x) => x.id);
  assert.ok(c.every((x) => x.id && x.kind && 'name' in x));
  for (const bad of ['ABC1002', 'ABC1002-HE', 'ABC1002-LI', 'ABC1002-LI-L01', 'ABC1002-LI-01', 'ABC1002-LI-L02', 'ABC1002-LI-03']) assert.ok(!idsOf.includes(bad), bad);
  for (const e of L0.nodes) if (e.kind === 'text' || e.kind === 'icon') assert.ok(!idsOf.includes(e.id), e.id);
  assert.ok(idsOf.includes('ABC1002-PA-L02'));
  assert.deepEqual(idsOf, [...idsOf].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })));
  assert.ok(!listCandidates(approve(L0, { loops: { dropped: [], added: ['ABC1002-PA-L02'] } })).some((x) => x.id === 'ABC1002-PA-L02'));
});

test('approve: loops.undropped records templates that left the dropped list; loops must be arrays', () => {
  const a = approve(L0, { loops: { dropped: ['ABC1002-LI-L01', 'ABC1002-LI-L02'], added: [] } });
  assert.equal(a.loops.undropped, undefined);
  const b = approve(a, { loops: { dropped: ['ABC1002-LI-L02'], added: [] } });
  assert.deepEqual(b.loops, { dropped: ['ABC1002-LI-L02'], added: [], undropped: ['ABC1002-LI-L01'] });
  assert.deepEqual(approve(b, { loops: { dropped: ['ABC1002-LI-L01', 'ABC1002-LI-L02'], added: [] } }).loops.undropped, undefined, 'dropped again');
  assert.throws(() => approve(L0, { loops: { dropped: 'ABC1002-LI-L01', added: [] } }), IdError);
});

test('an <img> rewritten as an inline <svg> (same parent, class and place) keeps its ID; an svg of another class does not', () => {
  const IMG = { id: '', kind: 'image', tag: 'img', cls: 'map-img', kids: [] };
  const SVG = (cls) => ({ id: '', kind: 'icon', tag: 'svg', cls, icon: { svg: '<svg viewBox="0 0 10 10"></svg>' }, kids: [] });
  const scr = (pic) => ({ id: 'MAP01', tree: renumber(F('screen', [F('map', [T('h2', 'ttl', 'Map'), pic])])) });
  const L1 = assign(proposeScreen(scr(IMG), null), null).ledger;
  const old = byNode(L1, 'n.0.1').id;
  const r = assign(proposeScreen(scr(SVG('map-img')), null), L1);
  assert.deepEqual([r.uncertain, r.gone], [[], []]);
  assert.equal(byNode(r.ledger, 'n.0.1').id, old);
  const r2 = assign(proposeScreen(scr(SVG('logo')), null), L1);
  assert.notEqual(byNode(r2.ledger, 'n.0.1').id, old);
});

test('an official ID and a proposed one both fit a node: the official one wins, no question', () => {
  const IMG = { id: '', kind: 'image', tag: 'img', cls: 'map-img', kids: [] };
  const SVG = { id: '', kind: 'icon', tag: 'svg', cls: 'map-img', icon: { svg: '<svg viewBox="0 0 10 10"></svg>' }, kids: [] };
  const scr = (pic) => ({ id: 'MAP01', tree: renumber(F('screen', [F('map', [T('h2', 'ttl', 'Map'), pic])])) });
  const L1 = assign(proposeScreen(scr(IMG), null), null).ledger;
  for (const e of L1.nodes) e.status = 'official';
  const old = byNode(L1, 'n.0.1').id;
  // as an earlier run left it: the old ID free, a proposed ID of the same element (svg) with no node
  const L2 = clone(L1);
  byNode(L2, 'n.0.1').node = null;
  L2.nodes.push({ ...clone(byId(L1, old)), id: 'MAP01-MA-09', status: 'proposed', kind: 'icon', node: null, figma: null, fp: JSON.stringify(['div.map', 'svg', 'map-img', '@svg', 0, 0]) });
  const r = assign(proposeScreen(scr(SVG), null), L2);
  assert.deepEqual(r.uncertain, []);
  assert.equal(byNode(r.ledger, 'n.0.1').id, old);
});

test('assignComponents: an official node ID and a proposed one both fit a template node: the official one wins, no question', () => {
  const C = clone(assignComponents(CMPS(), null, IR.screens));
  const b = C.components[0];
  const k = b.nodes[0];
  Object.assign(k, { status: 'official', node: null });
  b.nodes.push({ ...clone(k), id: 'C-Button-02', status: 'proposed' });
  const R = assignComponents(CMPS(), C, IR.screens);
  const r = R.components[0];
  assert.deepEqual(r.pending, []);
  assert.equal(r.nodes.find((x) => x.node === 'n.1.1.0').id, 'C-Button-01');
});

test('a match answered between two IDs with the same fingerprint stays answered on the next run; the other one is gone', () => {
  const IMG = { id: '', kind: 'image', tag: 'img', cls: 'map-img', kids: [] };
  const scr = () => ({ id: 'MAP01', tree: renumber(F('screen', [F('map', [T('h2', 'ttl', 'Map'), IMG])])) });
  const L1 = clone(assign(proposeScreen(scr(), null), null).ledger);
  for (const e of L1.nodes) e.status = 'official';
  const a = byNode(L1, 'n.0.1');
  a.node = null;
  L1.nodes.push({ ...clone(a), id: 'MAP01-MA-09' });
  const r1 = assign(proposeScreen(scr(), null), L1);
  assert.deepEqual(r1.uncertain.map((u) => u.candidates), [[a.id, 'MAP01-MA-09']]);
  const L2 = approve(r1.ledger, { matches: { 'n.0.1': a.id } });
  const r2 = assign(proposeScreen(scr(), null), L2);
  assert.deepEqual(r2.uncertain, []);
  assert.equal(byNode(r2.ledger, 'n.0.1').id, a.id);
  assert.deepEqual(r2.gone, ['MAP01-MA-09']);
});
