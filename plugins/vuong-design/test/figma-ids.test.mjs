// plan 6 Task 6: the `ids` batches of figma.mjs write the official IDs onto the built Figma nodes (plugin data vid / vi
// and the layer name prefix), on the fake Figma, through plan / ingest; the screens' sig stays as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findComponents } from '../core/components.mjs';
import { main } from '../core/figma.mjs';
import { runIds } from '../core/ids.mjs';
import { approve, approveComponents, readLedger, writeLedger } from '../core/ids-ledger.mjs';
import { idsEntries, idsPayload, validateIdsResult, planIdsBatches, IDS_LIMIT } from '../core/figma-ids.mjs';
import { makeFakeFigma } from './fake-figma.mjs';

const AsyncFunction = (async () => {}).constructor;
const run = (code, figma) => new AsyncFunction('figma', code)(figma);
const NS = 'vuongdesign';

// ---- hand-built screens with components (as test/figma-cmp.test.mjs) ----
const BG = 'rgb(255, 255, 255)', INK = 'rgb(38, 51, 92)';
const F = (cls, o = {}, ...kids) => ({ t: 'F', cls, ...o, kids });
const T = (text, cls = 't', o = {}) => ({ t: 'T', cls, text, ...o });
const V = (ref, cls = 'ic') => ({ t: 'V', cls, icon: ref, tag: 'svg' });
const SVG = Object.fromEntries(['i-a', 'i-b', 'i-c'].map((r) => [r, `<symbol id="${r}" viewBox="0 0 24 24"><path d="M1 1h${r.length}" stroke="currentColor"></path></symbol>`]));
function srcNode(d, id) {
  const sn = { id, t: d.t, w: d.t === 'V' ? 24 : 80, h: d.t === 'V' ? 24 : 20, sz: d.t === 'V' ? ['FIXED', 'FIXED'] : ['HUG', 'HUG'] };
  if (d.t === 'F') sn.lay = { d: d.d || 'H', p: [4, 8, 4, 8], g: 4, pa: 'S', ca: 'C' };
  if (d.bg) sn.paint = { bg: d.bg };
  if (d.text != null) { sn.runs = [{ t: d.text }]; sn.font = { ff: 'Inter', fs: '14px', fw: '400', fst: 'normal', lh: 20, ls: 'normal', c: d.c || INK, ta: 'start', td: 'none', tt: 'none' }; }
  if (d.icon) sn.icon = { ref: d.icon, color: d.c || INK };
  const ir = { id, kind: d.t === 'T' ? 'text' : d.t === 'V' ? 'icon' : 'frame', tag: d.tag || (d.t === 'T' ? 'span' : 'div'), cls: d.cls || '', paint: {}, ...(d.text != null ? { text: d.text } : {}) };
  const xs = (d.kids || []).map((k, i) => srcNode(k, `${id}.${i}`));
  if (xs.length) { sn.kids = xs.map((x) => x.sn); ir.kids = xs.map((x) => x.ir); }
  return { sn, ir };
}
const scr = (id, ...kids) => {
  const { sn, ir } = srcNode(F('sc', { bg: BG, d: 'V' }, ...kids), 'n');
  sn.w = 320; sn.h = 600; sn.sz = ['FIXED', 'HUG'];
  return { screen: { id, name: id, tree: ir }, spec: sn };
};
const DECL = { version: 1, classes: { tab: { kind: 'tab' } }, keep: {}, drop: [] };
const row = (text) => F('row', { bg: BG }, T(text));
const SCREENS = () => [
  scr('s1', F('row', { bg: BG }, V('i-a'), T('Alpha')), row('Beta'),
    F('tab', { bg: BG }, V('i-a'), T('One')), F('tab', { bg: BG }, V('i-b'), T('Two')), F('tab on', { bg: INK }, V('i-c', 'ic'), T('Three', 't', { c: BG }))),
  scr('s2', F('card', { bg: 'rgb(240, 240, 240)', d: 'V' }, row('C1'), row('C2'), row('C3')), F('head', { bg: BG }, T('Title'))),
];

const rj = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'));
// a ds folder with components.json, its screens planned, sent and ingested on one fake Figma; the ID ledger (every ID
// approved unless `keep(ledger)` says otherwise) in <ds>/ids
async function built({ approveAll = true } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'vd-ids-fig-')), ds = join(d, 'ds');
  mkdirSync(ds);
  const src = SCREENS();
  const components = findComponents(src, { decl: DECL });
  writeFileSync(join(ds, 'ir.json'), JSON.stringify({ file: 'f.html', root: '.sc', widen: null, screens: src.map((s) => ({ id: s.screen.id, W: [320, 420], svgDefs: SVG })) }));
  for (const s of src) writeFileSync(join(ds, `spec-norm-${s.screen.id}.json`), JSON.stringify(s.spec));
  writeFileSync(join(ds, 'tokens.json'), JSON.stringify({ primitive: { color: { c01: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' } } } } }));
  writeFileSync(join(ds, 'token-map.json'), '{}');
  writeFileSync(join(ds, 'components.json'), JSON.stringify(components));
  const h = { d, ds, out: join(d, 'out'), F: join(d, 'out', 'figma'), ids: join(ds, 'ids'), fig: makeFakeFigma() };
  assert.equal(await main(['plan', '--ds', ds, '--out', h.out], { log: () => {} }), 0);
  await sendAll(h);
  const r = runIds({ ir: { screens: src.map((s) => s.screen) }, components, dir: h.ids });
  const L = r.ledger;
  if (approveAll) { for (const k of Object.keys(L.screens)) L.screens[k] = approve(L.screens[k]); L.components = approveComponents(L.components); }
  writeLedger(h.ids, L);
  return h;
}
// sends the batches (default: this run's list) and ingests each result; returns the ingest lines
async function sendAll(h, keys) {
  const st = rj(h.F, 'state.json'), lines = [];
  for (const k of keys || st.run.send) {
    const r = await run(readFileSync(join(h.F, st.batches[k].file), 'utf8'), h.fig);
    const p = join(h.d, `${k}-${Date.now()}-${Math.random()}.json`);
    writeFileSync(p, JSON.stringify(r));
    assert.equal(await main(['ingest', '--out', h.out, '--result', p], { log: (m) => lines.push(m) }), 0, `${k}: ${lines.join('\n')}`);
  }
  return lines;
}
const plan = async (h, extra = []) => { const lines = []; assert.equal(await main(['plan', '--ds', h.ds, '--out', h.out, ...extra], { log: (m) => lines.push(m) }), 0, lines.join('\n')); return { st: rj(h.F, 'state.json'), lines }; };
const all = (n, out = []) => { out.push(n); for (const k of n.children || []) all(k, out); return out; };
const pageOf = (fig, name) => fig.root.children.find((p) => p.name === name);
const nodesOf = (fig) => fig.root.children.flatMap((p) => all(p).slice(1));
const byFid = (fig) => new Map(nodesOf(fig).map((n) => [n.id, n]));
const official = (L) => L.nodes.filter((e) => e.status === 'official');

test('first ids plan on a file built before IDs: one ids batch for every screen and the components, no screen sent again', async () => {
  const h = await built();
  const { st, lines } = await plan(h);
  const ids = st.order.filter((k) => st.batches[k].kind === 'ids');
  assert.deepEqual(ids, ['ids-01']);
  assert.deepEqual(st.run.send, ['ids-01'], 'only the ids batch goes out');
  assert.equal(st.order[st.order.length - 1], 'ids-01', 'after the screen batches');
  assert.deepEqual(st.batches['ids-01'].screens, ['s1', 's2', '_components']);
  assert.ok(st.batches['ids-01'].bytes <= IDS_LIMIT);
  assert.ok(lines.some((l) => /ids: .*3 jobs|ids batch/.test(l)), lines.join('\n'));
});

test('ids batch: every official node gets vid / vi and its ID before the layer name, copies with [i]; sig unchanged (a rebuild sees no hand edit); ledger gets the Figma ids', async () => {
  const h = await built();
  await plan(h);
  const before = new Map(nodesOf(h.fig).map((n) => [n.id, [n.name, n.getSharedPluginData(NS, 'sig')]]));
  const lines = await sendAll(h);
  assert.ok(lines.some((l) => /^ids-01: done/.test(l)), lines.join('\n'));
  const st = rj(h.F, 'state.json');
  assert.deepEqual(Object.keys(st.ids).sort(), ['_components', 's1', 's2']);
  const L = readLedger(h.ids), N = byFid(h.fig);
  let copies = 0;
  for (const code of ['s1', 's2']) {
    for (const e of official(L.screens[code])) {
      assert.ok(e.figma, `${e.id}: figma id recorded`);
      const n = N.get(e.figma);
      assert.equal(n.getSharedPluginData(NS, 'vid'), e.id);
      assert.equal(n.getSharedPluginData(NS, 'vi'), '');
      const old = before.get(n.id)[0];
      assert.equal(n.name, old === e.id ? e.id : `${e.id} ${old}`, `${e.id} name`);
      for (const c of e.copies) {
        copies++;
        assert.ok(c.figma, `${e.id} [${c.i}] figma id`);
        const m = N.get(c.figma);
        assert.deepEqual([m.getSharedPluginData(NS, 'vid'), m.getSharedPluginData(NS, 'vi')], [e.id, c.i]);
        assert.equal(m.name, `${e.id} [${c.i}] ${before.get(m.id)[0]}`);
      }
    }
  }
  assert.ok(copies >= 2, `loop copies on the screens (${copies})`);
  // sig plugin data untouched; components: every variant of a component has its ID, variant names (axis=value) kept
  for (const n of nodesOf(h.fig)) assert.equal(n.getSharedPluginData(NS, 'sig'), before.get(n.id) ? before.get(n.id)[1] : '', n.id);
  const comps = all(pageOf(h.fig, 'Components')).filter((n) => n.type === 'COMPONENT' && !/^icon\//.test(n.getSharedPluginData(NS, 'cmp')));
  const tab = L.components.components.find((c) => c.key === 'tab');
  const tabs = comps.filter((n) => n.getSharedPluginData(NS, 'vid') === tab.id);
  assert.equal(tabs.length, 2, 'both tab variants carry C-tab');
  for (const t of tabs) assert.equal(t.name, before.get(t.id)[0], 'a variant in a set keeps its name');
  for (const k of tab.nodes.filter((x) => x.status === 'official')) {
    const got = tabs.map((t) => all(t).filter((x) => x.getSharedPluginData(NS, 'vid') === k.id).length);
    assert.deepEqual(got, [1, 1], `${k.id} in each variant`);
  }
  // a rebuild of every screen and component from the same data: none reads as edited by hand (the sig ignores vid / names)
  const { st: st2 } = await plan(h, ['--redo']);
  for (const k of st2.run.send.filter((x) => st2.batches[x].kind === 'screens' || st2.batches[x].kind === 'cmp')) {
    const r = await run(readFileSync(join(h.F, st2.batches[k].file), 'utf8'), h.fig);
    assert.ok(r.screens.every((s) => s.edited !== true), `${k}: ${r.screens.filter((s) => s.edited).map((s) => s.screen)}`);
  }
});

test('a second plan with nothing changed has no ids batch; sending the same batch twice does not stack the prefix', async () => {
  const h = await built();
  const { st } = await plan(h);
  const code = readFileSync(join(h.F, st.batches['ids-01'].file), 'utf8');
  await sendAll(h);
  const names = new Map(nodesOf(h.fig).map((n) => [n.id, n.name]));
  await run(code, h.fig);
  for (const n of nodesOf(h.fig)) assert.equal(n.name, names.get(n.id));
  const { st: st2, lines } = await plan(h);
  assert.ok(!st2.order.some((k) => k.startsWith('ids-')), st2.order.join(', '));
  assert.ok(lines.some((l) => /send nothing/.test(l)), lines.join('\n'));
});

test('only official IDs go to Figma; a screen whose IDs become official later is the only one in the next batch', async () => {
  const h = await built();
  const L = readLedger(h.ids);
  const e = L.screens.s2.nodes.find((x) => x.id !== 's2' && x.status === 'official');
  e.status = 'proposed';
  writeLedger(h.ids, { screens: { s2: L.screens.s2 } });
  const { st } = await plan(h);
  const data = readFileSync(join(h.F, st.batches['ids-01'].data), 'utf8') + readFileSync(join(h.F, st.batches['ids-01'].file), 'utf8');
  assert.ok(!data.includes(`"${e.id}"`) && !data.includes(`"${e.id.slice(2)}"`), `${e.id} (proposed) is not in the batch`);
  await sendAll(h);
  assert.ok(!nodesOf(h.fig).some((n) => n.getSharedPluginData(NS, 'vid') === e.id));
  const L2 = readLedger(h.ids);
  L2.screens.s2.nodes.find((x) => x.id === e.id).status = 'official';
  writeLedger(h.ids, { screens: { s2: L2.screens.s2 } });
  const { st: st2 } = await plan(h);
  assert.deepEqual(st2.order.filter((k) => k.startsWith('ids-')), ['ids-01']);
  assert.deepEqual(st2.batches['ids-01'].screens, ['s2']);
  await sendAll(h);
  assert.equal(nodesOf(h.fig).filter((n) => n.getSharedPluginData(NS, 'vid') === e.id).length, 1 + readLedger(h.ids).screens.s2.nodes.find((x) => x.id === e.id).copies.length);
});

test('a node gone from Figma: the result lists it missing, ingest reports it and the screen stays pending', async () => {
  const h = await built();
  const L = readLedger(h.ids);
  const { st } = await plan(h);
  const D = rj(h.F, st.batches['ids-01'].data);
  const fid = D.jobs.find((j) => j.screen === 's1').entries.find((x) => x[1] !== 's1' && !x[0].startsWith('I'))[0];
  byFid(h.fig).get(fid).remove();
  const lines = await sendAll(h);
  assert.ok(lines.some((l) => /missing.*s1/.test(l) && l.includes(fid)), lines.join('\n'));
  const st2 = rj(h.F, 'state.json');
  assert.deepEqual(Object.keys(st2.ids).sort(), ['_components', 's2']);
  assert.ok(L.screens.s1);
  const { st: st3 } = await plan(h);
  assert.deepEqual(st3.batches['ids-01'].screens, ['s1'], 'S1 goes again');
});

test('validateIdsResult: shape, batch number, screens, missing only of the batch', () => {
  const jobs = [{ screen: 'S1', entries: [['1:2', 'S1', '', 'S1'], ['1:3', 'S1-IN-01', '', 'S1-IN-01']] }];
  assert.deepEqual(validateIdsResult({ ids: 1, screens: { S1: { n: 2, missing: [] } }, errors: [] }, jobs, 1), []);
  assert.ok(validateIdsResult(null, jobs, 1).length);
  assert.ok(validateIdsResult({ ids: 2, screens: { S1: { n: 2, missing: [] } }, errors: [] }, jobs, 1).some((x) => /ids is 2/.test(x)));
  assert.ok(validateIdsResult({ ids: 1, screens: {}, errors: [] }, jobs, 1).some((x) => /S1 is missing/.test(x)));
  assert.ok(validateIdsResult({ ids: 1, screens: { S1: { n: 1, missing: ['9:9'] } }, errors: [] }, jobs, 1).some((x) => /9:9/.test(x)));
});

test('idsEntries: official only, templates and copies, origin figma by its ledger figma id; idsPayload is small', () => {
  const L = { screen: 'ABC1002', nodes: [
    { id: 'ABC1002', status: 'official', origin: 'html', node: 'n', figma: null, copies: [] },
    { id: 'ABC1002-LS-01', status: 'official', origin: 'html', node: 'n.0.0', figma: null, copies: [{ i: '2', node: 'n.0.1', figma: null }, { i: '3', node: 'n.0.2', figma: null }] },
    { id: 'ABC1002-LS-02', status: 'proposed', origin: 'html', node: 'n.1', figma: null, copies: [] },
    { id: 'ABC1002-LS-03', status: 'official', origin: 'figma', node: null, figma: '7:70', copies: [] },
    { id: 'ABC1002-LS-04', status: 'deleted', origin: 'html', node: null, figma: '7:71', copies: [] },
  ] };
  const N = { n: { fid: '5:1' }, 'n.0.0': { fid: '5:2' }, 'n.0.1': { fid: '5:3' }, 'n.0.2': { fid: 'I5:9;3:4' }, 'n.1': { fid: '5:5' } };
  assert.deepEqual(idsEntries(L, N), [['5:1', 'ABC1002', '', 'ABC1002'], ['5:2', 'ABC1002-LS-01', '', 'ABC1002-LS-01'],
    ['5:3', 'ABC1002-LS-01', '2', 'ABC1002-LS-01 [2]'], ['I5:9;3:4', 'ABC1002-LS-01', '3', 'ABC1002-LS-01 [3]'], ['7:70', 'ABC1002-LS-03', '', 'ABC1002-LS-03']]);
  const code = idsPayload([{ screen: 'ABC1002', entries: idsEntries(L, N) }], 1);
  assert.ok(!code.includes('LS-02'));
  assert.ok(Buffer.byteLength(code) < 1500, `${Buffer.byteLength(code)} bytes`);
});

test('planIdsBatches: over 50 000 bytes (code + estimated result) splits into ids-01, ids-02 at screen boundaries', () => {
  const jobs = Array.from({ length: 12 }, (_, s) => ({ screen: `XYZ${s}`, hash: `h${s}`,
    entries: Array.from({ length: 300 }, (_, i) => [`${100 + s}:${1000 + i}`, `XYZ${s}-AB-${String(i).padStart(3, '0')}`, i % 3 ? '' : `${i}`, '']) }));
  const b = planIdsBatches(jobs);
  assert.ok(b.length >= 2, `${b.length} batches`);
  assert.deepEqual(b.map((x) => x.key), b.map((_, i) => `ids-${String(i + 1).padStart(2, '0')}`));
  for (const x of b) assert.ok(x.bytes + x.est <= IDS_LIMIT, `${x.key}: ${x.bytes} + ${x.est}`);
  assert.deepEqual(b.flatMap((x) => x.screens), jobs.map((j) => j.screen));
});

test('a batch whose nodes are all gone: 50 missing fids listed, the rest counted (more); the result stays within the estimate', async () => {
  const jobs = [{ screen: 'XYZ01', hash: 'h', entries: Array.from({ length: 80 }, (_, i) => [`12:${3000 + i * 3}`, `XYZ01-AB-${String(i + 1).padStart(2, '0')}`, '', '']) },
    { screen: 'XYZ02', hash: 'h2', entries: Array.from({ length: 5 }, (_, i) => [`I12:${i};4:5`, `XYZ02-CD-0${i + 1}`, '2', '']) }];
  const [b] = planIdsBatches(jobs);
  const res = await run(b.code, { getNodeByIdAsync: async () => null });
  assert.equal(res.screens.XYZ01.missing.length, 50);
  assert.equal(res.screens.XYZ01.missing[1], '12:3003', 'fids sent as differences come back whole');
  assert.equal(res.screens.XYZ01.more, 30);
  assert.deepEqual([res.screens.XYZ02.missing, res.screens.XYZ02.more], [[], 5]);
  assert.deepEqual(validateIdsResult(res, jobs, 1), []);
  assert.ok(Buffer.byteLength(JSON.stringify(res)) <= b.est, `${Buffer.byteLength(JSON.stringify(res))} <= ${b.est}`);
});
