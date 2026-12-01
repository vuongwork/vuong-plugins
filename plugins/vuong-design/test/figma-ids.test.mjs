// plan 6 Task 6: the `ids` batches of figma.mjs write the official IDs onto the built Figma nodes (plugin data vid / vi
// and the layer name prefix), on the fake Figma, through plan / ingest; the screens' sig stays as it was.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findComponents } from '../core/components.mjs';
import { main, resultHash } from '../core/figma.mjs';
import { runIds, readHandFiles } from '../core/ids.mjs';
import { approve, approveComponents, readLedger, writeLedger } from '../core/ids-ledger.mjs';
import { idsEntries, idsPayload, validateIdsResult, planIdsBatches, jobHash, IDS_LIMIT, scanPayload, planScan, decodeScan, classifyScan, applyHand as applyHandFn, SCAN_LIMIT, SCAN_MIN_RESULT } from '../core/figma-ids.mjs';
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
async function built({ approveAll = true, screens = SCREENS, cmp = true } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'vd-ids-fig-')), ds = join(d, 'ds');
  mkdirSync(ds);
  const src = screens();
  const components = cmp ? findComponents(src, { decl: DECL }) : null;
  writeFileSync(join(ds, 'ir.json'), JSON.stringify({ file: 'f.html', root: '.sc', widen: null, screens: src.map((s) => ({ id: s.screen.id, W: [320, 420], svgDefs: SVG })) }));
  for (const s of src) writeFileSync(join(ds, `spec-norm-${s.screen.id}.json`), JSON.stringify(s.spec));
  writeFileSync(join(ds, 'tokens.json'), JSON.stringify({ primitive: { color: { c01: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' } } } } }));
  writeFileSync(join(ds, 'token-map.json'), '{}');
  if (cmp) writeFileSync(join(ds, 'components.json'), JSON.stringify(components));
  const h = { d, ds, out: join(d, 'out'), F: join(d, 'out', 'figma'), ids: join(ds, 'ids'), fig: makeFakeFigma(), src, components, pa: cmp ? [] : ['--no-components'] };
  assert.equal(await main(['plan', '--ds', ds, '--out', h.out, ...h.pa], { log: () => {} }), 0);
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
const plan = async (h, extra = []) => { const lines = []; assert.equal(await main(['plan', '--ds', h.ds, '--out', h.out, ...(h.pa || []), ...extra], { log: (m) => lines.push(m) }), 0, lines.join('\n')); return { st: rj(h.F, 'state.json'), lines }; };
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
  const k = jobHash(jobs[0].entries);
  assert.deepEqual(validateIdsResult({ ids: 1, screens: { S1: { k, n: 2, missing: [] } }, errors: [] }, jobs, 1), []);
  assert.ok(validateIdsResult(null, jobs, 1).length);
  assert.ok(validateIdsResult({ ids: 2, screens: { S1: { k, n: 2, missing: [] } }, errors: [] }, jobs, 1).some((x) => /ids is 2/.test(x)));
  assert.ok(validateIdsResult({ ids: 1, screens: {}, errors: [] }, jobs, 1).some((x) => /S1 is missing/.test(x)));
  assert.ok(validateIdsResult({ ids: 1, screens: { S1: { k, n: 1, missing: ['9:9'] } }, errors: [] }, jobs, 1).some((x) => /9:9/.test(x)));
  assert.ok(validateIdsResult({ ids: 1, screens: { S1: { k: 'other', n: 2, missing: [] } }, errors: [] }, jobs, 1).some((x) => /another ids batch/.test(x)));
  assert.ok(validateIdsResult({ ids: 1, screens: { S1: { k, n: 2, missing: [] } }, errors: [], errMore: 0 }, jobs, 1).some((x) => /errMore/.test(x)));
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

// ---- fix round 1 ----
const ingest = async (h, res) => {
  const p = join(h.d, `r-${Date.now()}-${Math.random()}.json`), lines = [];
  writeFileSync(p, JSON.stringify(res));
  const code = await main(['ingest', '--out', h.out, '--result', p], { log: (m) => lines.push(m), err: (m) => lines.push(m) });
  return { code, lines };
};
const ledgerText = (h) => ['s1', 's2', '_components'].map((f) => readFileSync(join(h.ids, `${f}.json`), 'utf8')).join('');

test('a result of an earlier plan\'s ids-01 is refused once the plan changed: nothing recorded, ledger unchanged', async () => {
  const h = await built();
  const L = readLedger(h.ids);
  const e = L.screens.s2.nodes.find((x) => x.id !== 's2' && x.status === 'official');
  e.status = 'proposed';
  writeLedger(h.ids, { screens: { s2: L.screens.s2 } });
  const { st } = await plan(h);
  const old = await run(readFileSync(join(h.F, st.batches['ids-01'].file), 'utf8'), h.fig);
  // more IDs official: the next plan's ids-01 has the same screens, other entries
  const L2 = readLedger(h.ids);
  L2.screens.s2.nodes.find((x) => x.id === e.id).status = 'official';
  writeLedger(h.ids, { screens: { s2: L2.screens.s2 } });
  const { st: st2 } = await plan(h);
  assert.deepEqual(st2.batches['ids-01'].screens, st.batches['ids-01'].screens);
  const before = [readFileSync(join(h.F, 'state.json'), 'utf8'), ledgerText(h)];
  const r = await ingest(h, old);
  assert.equal(r.code, 2, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /result of another ids batch/);
  assert.deepEqual([readFileSync(join(h.F, 'state.json'), 'utf8'), ledgerText(h)], before);
});

test('figma plan does not wait for IDs: an unreadable ledger or an oversize screen is a warning, the screen batches are planned', async () => {
  const h = await built();
  writeFileSync(join(h.ids, 's1.json'), '{ not json');
  const { st, lines } = await plan(h, ['--redo']);
  assert.ok(st.order.some((k) => k.startsWith('batch-')) && !st.order.some((k) => k.startsWith('ids-')), st.order.join(', '));
  assert.ok(lines.some((l) => /^warning: ids: no ids batches: .*s1\.json/.test(l)), lines.join('\n'));
  const skipped = [];
  const big = { screen: 'XYZ01', entries: Array.from({ length: 4000 }, (_, i) => [`I9:${i};8:${i}`, `XYZ01-AB-${i}`, '', '']) };
  const small = { screen: 'XYZ02', entries: [['1:2', 'XYZ02', '', 'XYZ02']] };
  const b = planIdsBatches([big, small], { skipped });
  assert.deepEqual(b.map((x) => x.screens), [['XYZ02']]);
  assert.deepEqual(skipped.map((x) => x.screen), ['XYZ01']);
  assert.throws(() => planIdsBatches([big]), /alone need/);
});

test('ingest: a screen with more missing nodes than listed (more) records neither its hash nor any of its Figma ids; the data file keeps the ledger folder relative', async () => {
  const h = await built();
  const { st } = await plan(h);
  const D = rj(h.F, st.batches['ids-01'].data);
  assert.ok(!D.dir.startsWith('/') && !/^[A-Za-z]:/.test(D.dir), D.dir);
  const res = await run(readFileSync(join(h.F, st.batches['ids-01'].file), 'utf8'), h.fig);
  res.screens.s1.n -= 1; res.screens.s1.more = 1; res.h = resultHash(res);
  const r = await ingest(h, res);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.match(r.lines.join('\n'), /missing in Figma .*s1 1/);
  const st2 = rj(h.F, 'state.json');
  assert.deepEqual(Object.keys(st2.ids).sort(), ['_components', 's2']);
  const L = readLedger(h.ids);
  assert.ok(L.screens.s1.nodes.every((e) => e.figma == null && e.copies.every((c) => c.figma == null)), 's1: no Figma id recorded');
  assert.ok(official(L.screens.s2).every((e) => e.figma), 's2 recorded');
});

test('a node that throws while its ID is written: caught, reported with its screen; the batch fails, that screen stays pending', async () => {
  const h = await built();
  const { st } = await plan(h);
  const fid = rj(h.F, st.batches['ids-01'].data).jobs.find((j) => j.screen === 's2').entries[1][0];
  const get = h.fig.getNodeByIdAsync.bind(h.fig);
  h.fig.getNodeByIdAsync = async (id) => {
    const n = await get(id);
    return id === fid ? new Proxy(n, { get: (t, k) => (k === 'setSharedPluginData' ? () => { throw new Error('locked “layer”'); } : Reflect.get(t, k)) }) : n;
  };
  const res = await run(readFileSync(join(h.F, st.batches['ids-01'].file), 'utf8'), h.fig);
  assert.deepEqual(res.errors.map((x) => [x.s, x.f]), [['s2', fid]]);
  assert.match(res.errors[0].msg, /^locked \?layer\?$/);
  const r = await ingest(h, res);
  assert.equal(r.code, 0);
  assert.match(r.lines.join('\n'), /ids-01: failed; .*1 errors .*s2 /);
  const st2 = rj(h.F, 'state.json');
  assert.equal(st2.batches['ids-01'].status, 'failed');
  assert.deepEqual(Object.keys(st2.ids).sort(), ['_components', 's1']);
});

test('errors beyond the 10 listed are counted (errMore); the result stays within the estimate', async () => {
  const jobs = [{ screen: 'XYZ01', entries: Array.from({ length: 14 }, (_, i) => [`3:${i + 1}`, `XYZ01-AB-0${i}`, '', '']) }];
  const [b] = planIdsBatches(jobs);
  const res = await run(b.code, { getNodeByIdAsync: async () => ({ getSharedPluginData: () => '', setSharedPluginData: () => { throw new Error('x"\\'.repeat(60)); } }) });
  assert.equal(res.errors.length, 10);
  assert.equal(res.errMore, 4);
  assert.deepEqual(validateIdsResult(res, jobs, 1), []);
  assert.ok(Buffer.byteLength(JSON.stringify(res)) <= b.est, `${Buffer.byteLength(JSON.stringify(res))} <= ${b.est}`);
});


// ---- Task 7: scan for nodes added, copied, deleted or moved by hand ----
// a screen without components (hand edits inside an instance are not possible in Figma): a head with a button, a list
const SCREENS2 = () => [scr('s3', F('head', { bg: BG }, T('Title'), F('btn', { bg: BG }, T('Go'))), F('list', { bg: BG, d: 'V' }, row('A'), row('B'), row('C')))];
const pd = (n, k) => n.getSharedPluginData(NS, k);
const vidNodes = (fig, vid, vi = '') => nodesOf(fig).filter((n) => pd(n, 'vid') === vid && pd(n, 'vi') === vi);
// built, IDs approved and their ids batch sent
async function withIds(opts) { const h = await built(opts); await plan(h); await sendAll(h); return h; }
// figma.mjs scan, each scan-NN.js run on the fake, ingest-scan; -> { lines, res: [result] }
async function scanRun(h, extra = []) {
  const lines = [];
  assert.equal(await main(['scan', '--out', h.out, ...extra], { log: (m) => lines.push(m) }), 0, lines.join('\n'));
  return { lines, res: await drainScans(h, lines) };
}
// runs every pending scan job on the fake and ingests it; follow-ups (screens back `later`) are planned at ingest, so
// it runs until no scan job is pending -> [result]
async function drainScans(h, lines = []) {
  const res = [];
  for (let next; (next = Object.entries(rj(h.F, 'state.json').scanJobs || {}).find(([, j]) => j.status === 'pending'));) {
    const [k, j] = next;
    const r = await run(readFileSync(join(h.F, j.file), 'utf8'), h.fig);
    const p = join(h.d, `${k}-${Math.random()}.json`);
    writeFileSync(p, JSON.stringify(r));
    assert.equal(await main(['ingest-scan', '--out', h.out, '--result', p], { log: (m) => lines.push(m) }), 0, lines.join('\n'));
    res.push(r);
  }
  return res;
}
const hand = (h, s) => rj(h.F, `hand-${s}.json`);
// the ids step again with the hand files; approve = make every proposed ID official (as Submit on the page)
function idsAgain(h, { approveAll = false, answers = {} } = {}) {
  const r = runIds({ ir: { screens: h.src.map((s) => s.screen) }, components: h.components, dir: h.ids, hand: readHandFiles(h.out) });
  const L = r.ledger;
  if (approveAll) { for (const k of Object.keys(L.screens)) L.screens[k] = approve(L.screens[k], answers[k] || {}); L.components = approveComponents(L.components); }
  writeLedger(h.ids, L);
  return r;
}
const CN = (o = {}) => ({ added: 0, copies: 0, deleted: 0, moved: 0, unwritten: 0, unclear: 0, ...o });
const ledgerBytes = (h) => ['s3'].map((f) => readFileSync(join(h.ids, `${f}.json`), 'utf8')).join('');

test('scan: the first scan of unchanged screens finds no hand edit; a second scan returns same:true without nodes; sig unchanged and a rebuild sees no edit', async () => {
  const h = await withIds();
  const sig0 = new Map(nodesOf(h.fig).map((n) => [n.id, pd(n, 'sig')]));
  const a = await scanRun(h);
  assert.deepEqual(a.res[0].screens.map((x) => x.screen).sort(), ['_components:card', '_components:head', '_components:row', '_components:tab', 's1', 's2']);
  assert.ok(a.res[0].screens.every((x) => Array.isArray(x.t)), 'first scan: every screen scanned');
  const HS = ['s1', 's2', '_components_card', '_components_head', '_components_row', '_components_tab'];
  for (const s of HS) assert.deepEqual(hand(h, s).counts, CN(), s);
  const before = HS.map((s) => readFileSync(join(h.F, `hand-${s}.json`), 'utf8'));
  const b = await scanRun(h);
  for (const x of b.res[0].screens) { assert.equal(x.same, true, x.screen); assert.equal(x.t, undefined); }
  assert.deepEqual(HS.map((s) => readFileSync(join(h.F, `hand-${s}.json`), 'utf8')), before, 'hand files kept');
  assert.match(b.lines.join('\n'), /0 screens scanned, 6 unchanged/);
  for (const n of nodesOf(h.fig)) assert.equal(pd(n, 'sig'), sig0.get(n.id) || '', `sig of ${n.id}`);
  const { st } = await plan(h, ['--redo']);
  for (const k of st.run.send.filter((x) => st.batches[x].kind === 'screens' || st.batches[x].kind === 'cmp')) {
    const r = await run(readFileSync(join(h.F, st.batches[k].file), 'utf8'), h.fig);
    assert.ok(r.screens.every((s) => s.edited !== true), `${k}: rebuilt without a hand edit`);
  }
});

test('scan --all scans again a screen whose vscan is already the hash; a screen waiting for its ids batch is not scanned', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const a = await scanRun(h, ['--all']);
  assert.ok(Array.isArray(a.res[0].screens[0].t));
  // the IDs changed since the ids batch (its hash is not the one recorded): the screen waits for its ids batch
  const st = rj(h.F, 'state.json');
  st.ids.s3.hash = 'older';
  writeFileSync(join(h.F, 'state.json'), JSON.stringify(st));
  const lines = [];
  assert.equal(await main(['scan', '--out', h.out], { log: (m) => lines.push(m) }), 0);
  assert.match(lines.join('\n'), /s3 not scanned: their ids batch is not sent yet/);
  assert.match(lines.join('\n'), /no screen to scan/);
});

test('a frame added by hand: proposed with the next number of the section of its parent; approved, the ids batch holds only that node', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const head = vidNodes(h.fig, 's3-HE')[0];
  const f = h.fig.createFrame(); f.name = 'note';
  head.appendChild(f);
  await scanRun(h);
  const c = hand(h, 's3');
  assert.deepEqual(c.counts, CN({ added: 1 }));
  assert.ok(c.bare.some((b) => b[2] === f.id && b[1] === 'note' && b[3] === 's3-HE'), JSON.stringify(c.bare));
  const next = readLedger(h.ids).screens.s3.sections.HE.next;
  const r = idsAgain(h);
  assert.deepEqual(r.report.s3.hand, CN({ added: 1 }));
  const e = r.ledger.screens.s3.nodes.find((x) => x.figma === f.id);
  assert.deepEqual([e.id, e.origin, e.status, e.parent, e.kind, e.name], [`s3-HE-${String(next).padStart(2, '0')}`, 'figma', 'proposed', 's3-HE', 'frame', 'note']);
  const again = ledgerBytes(h);
  idsAgain(h);
  assert.equal(ledgerBytes(h), again, 'a second ids run: same ledger, no second ID');
  // nothing official yet: no ids batch; approved: an ids batch with that node only
  assert.ok(!(await plan(h)).st.order.some((k) => k.startsWith('ids-')));
  idsAgain(h, { approveAll: true });
  const { st } = await plan(h);
  const D = rj(h.F, st.batches['ids-01'].data);
  assert.deepEqual(D.jobs.map((j) => [j.screen, j.entries.map((x) => x[0])]), [['s3', [f.id]]]);
  await sendAll(h);
  assert.deepEqual([pd(f, 'vid'), f.name], [e.id, `${e.id} note`]);
  // scanned again: the node now has its vid and stays the same entry
  await scanRun(h);
  idsAgain(h);
  assert.equal(readLedger(h.ids).screens.s3.nodes.filter((x) => x.origin === 'figma').length, 1);
});

test('a row added by hand to a list (same structure as its items): the template ID with the next index, no new ID', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const L0 = readLedger(h.ids).screens.s3;
  const tpl = L0.nodes.find((e) => e.loop === e.id);
  const tplText = L0.nodes.find((e) => e.parent === tpl.id);
  const list = vidNodes(h.fig, tpl.parent)[0];
  const r4 = h.fig.createFrame(); r4.name = 'row';
  const t4 = h.fig.createText(); r4.appendChild(t4);
  list.appendChild(r4);
  await scanRun(h);
  const r = idsAgain(h);
  assert.deepEqual(r.report.s3.hand, CN({ added: 1 }));
  const L = r.ledger.screens.s3;
  assert.equal(L.nodes.length, L0.nodes.length, 'no new ID');
  assert.deepEqual(L.nodes.find((e) => e.id === tpl.id).copies.map((c) => [c.i, c.figma, c.status || 'html']), [...tpl.copies.map((c) => [c.i, c.figma, 'html']), ['4', r4.id, 'proposed']]);
  assert.deepEqual(L.nodes.find((e) => e.id === tplText.id).copies.at(-1), { i: '4', node: null, figma: t4.id, origin: 'figma', status: 'proposed' });
  // not approved: nothing goes to Figma, and the ids step keeps the same proposal
  const b0 = ledgerBytes(h);
  idsAgain(h);
  assert.equal(ledgerBytes(h), b0, 'a second ids run: the same list item 4, no item 5');
  assert.ok(!(await plan(h)).st.order.some((k) => k.startsWith('ids-')), 'no ids batch before approval');
  assert.equal(pd(r4, 'vid'), '');
  // the page asks about it (keep as a row, or no ID); Submit makes it official, then the ids batch writes it
  const { idsPage } = await import('../core/ids-page.mjs');
  const html = idsPage({ ledger: readLedger(h.ids), report: { screens: r.report }, cmd: 'x' });
  assert.ok(html.includes(`data-kind="rowAdded" data-key="${tpl.id} [4]"`), 'asked on the page');
  idsAgain(h, { approveAll: true });
  const { st } = await plan(h);
  assert.deepEqual(rj(h.F, st.batches['ids-01'].data).jobs[0].entries.map((x) => [x[0], x[1], x[2]]).sort(), [[r4.id, tpl.id, '4'], [t4.id, tplText.id, '4']].sort());
  await sendAll(h);
  assert.deepEqual([pd(r4, 'vid'), pd(r4, 'vi'), pd(t4, 'vid'), pd(t4, 'vi')], [tpl.id, '4', tplText.id, '4']);
  // after the vid write: scanned again, the items are still list item 4, nothing new, nothing counted
  const bytes = ledgerBytes(h);
  await scanRun(h);
  const r2 = idsAgain(h);
  assert.equal(ledgerBytes(h), bytes);
  assert.deepEqual(r2.report.s3.hand, CN());
  assert.ok(!(await plan(h)).st.order.some((k) => k.startsWith('ids-')), 'no ids batch again');
});

test('a list item added by hand can be skipped on the page: never written, not proposed again', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const tpl = readLedger(h.ids).screens.s3.nodes.find((e) => e.loop === e.id);
  const r4 = h.fig.createFrame(); r4.appendChild(h.fig.createText());
  vidNodes(h.fig, tpl.parent)[0].appendChild(r4);
  await scanRun(h);
  idsAgain(h);
  idsAgain(h, { approveAll: true, answers: { s3: { copiesSkipped: [`${tpl.id} [4]`] } } });
  assert.equal(readLedger(h.ids).screens.s3.nodes.find((e) => e.id === tpl.id).copies.find((c) => c.i === '4').status, 'deleted');
  const bytes = ledgerBytes(h);
  const r = idsAgain(h);
  assert.equal(ledgerBytes(h), bytes);
  assert.equal(r.report.s3.hand.added, 0);
  const p2 = await plan(h);
  assert.ok(!p2.st.order.some((k) => k.startsWith('ids-')), JSON.stringify(p2.st.order.filter((k) => k.startsWith('ids-')).map((k) => rj(h.F, p2.st.batches[k].data).jobs)));
  assert.equal(pd(r4, 'vid'), '');
});

test('a node copied in Figma (plugin data copied too): exactly one copy, the one whose Figma id is not in the ledger; it gets a new ID', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const L0 = readLedger(h.ids).screens.s3;
  const title = L0.nodes.find((e) => e.kind === 'text' && e.parent === 's3-HE');
  const orig = vidNodes(h.fig, title.id)[0];
  const copy = orig.clone();
  assert.equal(pd(copy, 'vid'), title.id, 'Ctrl+D copies the plugin data');
  await scanRun(h);
  const d = decodeScan(rj(h.F, 'result-scan-01.json').screens[0]);
  const cls = classifyScan(d, readLedger(h.ids).screens.s3);
  assert.deepEqual(cls.copies.map((c) => [c.fid, c.vid]), [[copy.id, title.id]]);
  assert.deepEqual([cls.added, cls.deleted, cls.moved], [[], [], []]);
  const r = idsAgain(h);
  const e = r.ledger.screens.s3.nodes.find((x) => x.figma === copy.id);
  assert.deepEqual([e.origin, e.status, e.parent, e.kind, e.name], ['figma', 'proposed', 's3-HE', 'text', title.name || 'text']);
  assert.equal(r.ledger.screens.s3.nodes.find((x) => x.id === title.id).figma, orig.id, 'the original keeps its ID');
});

test('a node deleted in Figma: deleted, offered as gone; marked deleted (figmaDeleted) its HTML node gets no new ID', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const L0 = readLedger(h.ids).screens.s3;
  const btn = L0.nodes.find((e) => e.parent === 's3-HE' && e.kind !== 'text');
  const kids = L0.nodes.filter((e) => e.parent === btn.id).map((e) => e.id);
  vidNodes(h.fig, btn.id)[0].remove();
  await scanRun(h);
  assert.deepEqual(hand(h, 's3').counts, CN({ deleted: 1 + kids.length }));
  const r = idsAgain(h);
  assert.deepEqual(r.report.s3.figmaGone, [btn.id, ...kids].sort());
  assert.ok([btn.id, ...kids].every((id) => r.report.s3.gone.includes(id)));
  idsAgain(h, { approveAll: true, answers: { s3: { figmaDeleted: [btn.id, ...kids] } } });
  const L1 = readLedger(h.ids).screens.s3;
  assert.ok([btn.id, ...kids].every((id) => L1.nodes.find((e) => e.id === id).status === 'deleted'));
  const bytes = ledgerBytes(h);
  const r2 = idsAgain(h);
  assert.equal(ledgerBytes(h), bytes, 'the HTML node stays with its deleted ID: no new proposed ID');
  assert.equal(r2.report.s3.proposed, 0);
  assert.deepEqual(r2.report.s3.gone, []);
});

test('a node moved to another parent in Figma: moved, ID kept, parent updated', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const L0 = readLedger(h.ids).screens.s3;
  const btn = L0.nodes.find((e) => e.parent === 's3-HE' && e.kind !== 'text');
  vidNodes(h.fig, 's3-LI')[0].appendChild(vidNodes(h.fig, btn.id)[0]);
  await scanRun(h);
  assert.deepEqual(hand(h, 's3').counts, CN({ moved: 1 }));
  const r = idsAgain(h);
  const e = r.ledger.screens.s3.nodes.find((x) => x.id === btn.id);
  assert.deepEqual([e.parent, e.status, e.origin], ['s3-LI', 'official', 'html']);
  assert.equal(r.ledger.screens.s3.nodes.length, L0.nodes.length);
});

test('the scan rides in shots.js: ingest-shots writes the hand files; a damaged scan part is refused and says scan --all', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  const lines = [];
  assert.equal(await main(['shots', '--out', h.out], { log: (m) => lines.push(m) }), 0);
  assert.match(lines.join('\n'), /scans 1 for nodes edited by hand/);
  const st = rj(h.F, 'state.json');
  assert.match(st.scanJobs['scan-01'].k, /^[a-z0-9]+-1$/);
  assert.deepEqual({ ...st.scanJobs['scan-01'], k: 'k' }, { n: 1, k: 'k', file: 'shots.js', screens: ['s3'], status: 'pending' });
  const r = await run(readFileSync(join(h.F, 'shots.js'), 'utf8'), h.fig);
  assert.ok(r.clones.s3 && r.scan && r.scan.screens[0].t);
  const bad = { ...r, scan: { ...r.scan, screens: [{ ...r.scan.screens[0], hash: 'x' }] } };
  const p0 = join(h.d, 'bad-shots.json');
  writeFileSync(p0, JSON.stringify(bad));
  const l2 = [];
  assert.equal(await main(['ingest-shots', '--out', h.out, '--result', p0], { log: (m) => l2.push(m) }), 2);
  assert.match(l2.join('\n'), /scan --out <dir> --all/);
  assert.ok(!existsSync(join(h.F, 'hand-s3.json')));
  const p = join(h.d, 'shots.json');
  writeFileSync(p, JSON.stringify(r));
  assert.equal(await main(['ingest-shots', '--out', h.out, '--result', p], { log: () => {} }), 0);
  assert.deepEqual(hand(h, 's3').counts, CN());
  assert.ok(rj(h.F, 'state.json').shots.clones.s3);
});

test('a scan is one call whatever the node counts: the code caps its result (later); only a code too long for a result is cut', async () => {
  const screens = Array.from({ length: 20 }, (_, i) => ({ screen: `XYZ${String(i).padStart(2, '0')}`, root: `1:${i}`, nodes: 121 }));
  const c = planScan(screens);
  assert.equal(c.length, 1, 'not planned from the node counts');
  assert.deepEqual(c[0].screens.map((y) => y.screen), screens.map((x) => x.screen));
  assert.ok(c[0].bytes + c[0].max <= SCAN_LIMIT && c[0].max > 40000, `${c[0].bytes} + ${c[0].max}`);
  const s = planScan(screens, { base: 30000 });
  assert.equal(s.length, 1);
  assert.ok(s[0].bytes + s[0].max <= SCAN_LIMIT - 30000, `${s[0].bytes} + ${s[0].max}`);
  // a shots call leaving less than SCAN_MIN_RESULT: its scan part is empty, the screens go to scan-02
  assert.deepEqual(planScan(screens, { base: 45000 }).map((x) => x.screens.length), [0, 20]);
  assert.ok(s[0].full > 40000, 'tooBig is measured against a whole call, not the budget left by the shots');
  // thousands of screens: the code itself is cut so every call keeps SCAN_MIN_RESULT for its result
  const many = Array.from({ length: 3000 }, (_, i) => ({ screen: `XYZ${i}`, root: `1:${i}`, nodes: 5 }));
  const m = planScan(many);
  assert.ok(m.length >= 2);
  for (const x of m) assert.ok(x.bytes + SCAN_MIN_RESULT <= SCAN_LIMIT, `${x.bytes}`);
  assert.deepEqual(m.flatMap((x) => x.screens.map((y) => y.screen)), many.map((x) => x.screen));
  // a result that would pass `max`: the screens after the first full one come back as later, their vscan not written
  const fig = makeFakeFigma();
  const roots = [0, 1, 2].map((k) => {
    const r = fig.createFrame();
    r.setSharedPluginData(NS, 'vid', `XYZ0${k}`);
    for (let i = 0; i < 40; i++) { const f = fig.createFrame(); f.setSharedPluginData(NS, 'vid', `XYZ0${k}-AB-${String(i + 1).padStart(2, '0')}`); r.appendChild(f); }
    return r;
  });
  const res = await run(scanPayload(roots.map((r, k) => ({ screen: `XYZ0${k}`, root: r.id })), { max: 2500 }), fig);
  assert.deepEqual(res.screens.map((x) => (x.t ? 'full' : x.later ? 'later' : '?')), ['full', 'later', 'later']);
  assert.ok(JSON.stringify(res).length < 2500 + 300);
  assert.deepEqual(roots.map((r) => !!pd(r, 'vscan')), [true, false, false]);
  const d = decodeScan(res.screens[0]);
  assert.equal(d.nodes.length, 41);
  assert.deepEqual(d.nodes[1].slice(0, 4), ['XYZ00-AB-01', '', roots[0].children[0].id, 'XYZ00']);
});

test('the Components page is scanned as a screen (_components): a node added by hand in a component gets the next C-<name>-NN', async () => {
  const h = await withIds();
  await scanRun(h);
  const C0 = readLedger(h.ids).components.components.find((c) => c.key === 'row');
  const root = vidNodes(h.fig, C0.id).find((n) => n.type === 'COMPONENT');
  const f = h.fig.createFrame(); f.name = 'badge';
  root.appendChild(f);
  await scanRun(h);
  assert.deepEqual(hand(h, '_components_row').counts, CN({ added: 1 }));
  const r = idsAgain(h);
  const k = r.ledger.components.components.find((c) => c.id === C0.id).nodes.find((x) => x.figma === f.id);
  assert.deepEqual([k.id, k.origin, k.status, k.parent, k.name], [`${C0.id}-${String(C0.next).padStart(2, '0')}`, 'figma', 'proposed', C0.id, 'badge']);
  idsAgain(h, { approveAll: true });
  const { st } = await plan(h);
  const D = rj(h.F, st.batches['ids-01'].data);
  assert.deepEqual(D.jobs.find((j) => j.screen === '_components').entries.filter((x) => x[0] === f.id).map((x) => x[1]), [k.id]);
  await sendAll(h);
  assert.equal(pd(f, 'vid'), k.id);
});

test('plan --force on a screen with official IDs added by hand in Figma names the IDs that will be lost', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const f = h.fig.createFrame(); f.name = 'note';
  vidNodes(h.fig, 's3-HE')[0].appendChild(f);
  await scanRun(h);
  idsAgain(h, { approveAll: true });
  const id = readLedger(h.ids).screens.s3.nodes.find((e) => e.origin === 'figma').id;
  const { lines } = await plan(h, ['--force', 's3']);
  assert.ok(lines.some((l) => /^warning: --force s3: 1 official ID of nodes added by hand in Figma will be lost: /.test(l) && l.includes(id)), lines.join('\n'));
  assert.ok(lines.length <= 15, `${lines.length} lines`);
});

test('plan marks rebuild.json used once --force covers it; a partial --force leaves it unchanged with a warning; unknown names are ignored', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  const rbFile = join(h.F, 'rebuild.json');
  const w = (j) => writeFileSync(rbFile, `${JSON.stringify(j, null, 1)}\n`);
  w({ v: 1, screens: ['s3'], components: [], at: '2026-12-01T03:00:00.000Z' });
  const before = readFileSync(rbFile, 'utf8');
  let r = await plan(h);
  assert.equal(readFileSync(rbFile, 'utf8'), before, 'no --force: file unchanged');
  assert.ok(r.lines.some((l) => /^warning: rebuild\.json also asks for s3 \(not in --force\)/.test(l)), r.lines.join('\n'));
  r = await plan(h, ['--force', 's3']);
  const j = JSON.parse(readFileSync(rbFile, 'utf8'));
  assert.match(j.used, /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual({ ...j, used: undefined }, { v: 1, screens: ['s3'], components: [], at: '2026-12-01T03:00:00.000Z', used: undefined });
  assert.ok(!r.lines.some((l) => /rebuild\.json/.test(l)), 'covered: no warning');
  // used already: not touched again
  const used = readFileSync(rbFile, 'utf8');
  await plan(h, ['--force', 's3']);
  assert.equal(readFileSync(rbFile, 'utf8'), used);
  // a screen that no longer exists is ignored by the cover check, with a note
  w({ v: 1, screens: ['s3', 'gone9'], components: ['old'], at: '2026-12-01T03:00:00.000Z' });
  r = await plan(h, ['--force', 's3']);
  assert.ok(JSON.parse(readFileSync(rbFile, 'utf8')).used);
  assert.ok(r.lines.some((l) => /rebuild\.json asked for gone9, cmp:old: no such screen or component any more/.test(l)), r.lines.join('\n'));
  // an older rebuild.json (a check ran after it) asks for nothing: no "also asks for" warning
  w({ v: 1, screens: ['s3'], components: [], at: '2026-12-01T03:00:00.000Z' });
  utimesSync(rbFile, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  writeFileSync(join(h.F, 'report.json'), JSON.stringify({ screens: [] }));
  r = await plan(h);
  assert.ok(!r.lines.some((l) => /rebuild\.json also asks for/.test(l)), r.lines.join('\n'));
});

test('serve --scan sends the scan through the Figma bridge as code jobs and ingests each result', async () => {
  process.env.VD_FIGMA_PLUGIN_DIR ||= mkdtempSync(join(tmpdir(), 'vd-plugin-'));
  const h = await withIds({ screens: SCREENS2, cmp: false });
  const f = h.fig.createFrame(); f.name = 'note';
  vidNodes(h.fig, 's3-HE')[0].appendChild(f);
  const seen = [], lines = [];
  let loop;
  const code = await main(['serve', '--out', h.out, '--port', '0', '--file', 'Test', '--scan'], {
    log: (m) => lines.push(m), bridgeOpts: { lingerMs: 30, settleMs: 0 },
    onListen: (port) => { loop = (async () => {
      const base = `http://127.0.0.1:${port}`;
      for (let i = 0; i < 200; i++) {
        let j;
        try { j = await (await fetch(`${base}/next?file=Test&inst=w1`)).json(); } catch { return; }
        if (j.done) return;
        if (j.wait) { await new Promise((r) => setTimeout(r, 5)); continue; }
        seen.push(j.key);
        const out = await run(j.code, h.fig);
        await fetch(`${base}/result?id=${j.id}&inst=w1`, { method: 'POST', body: JSON.stringify({ ok: true, text: JSON.stringify(out) }) });
      }
    })(); },
  });
  await loop;
  assert.equal(code, 0, lines.join('\n'));
  assert.deepEqual(seen, ['scan-01']);
  assert.deepEqual(hand(h, 's3').counts, CN({ added: 1 }));
  assert.match(lines.join('\n'), /scan-01: 1 screen scanned/);
  assert.doesNotMatch(lines.join('\n'), /send (it|each) with use_figma/, 'serve sends the scan itself');
});

test('classifyScan: a node carrying the vid of another screen (pasted) is added with a new ID, not taken for that ID', () => {
  const L = { screen: 'XYZ01', sections: { AB: { name: 'ab', root: 'n.0', next: 2, nextL: 1 } }, nodes: [
    { id: 'XYZ01', kind: 'screen', status: 'official', parent: null, loop: null, origin: 'html', node: 'n', figma: '1:1', copies: [] },
    { id: 'XYZ01-AB', kind: 'frame', status: 'official', parent: 'XYZ01', loop: null, origin: 'html', node: 'n.0', figma: '1:2', copies: [] },
    { id: 'XYZ01-AB-01', kind: 'text', status: 'official', parent: 'XYZ01-AB', loop: null, origin: 'html', node: 'n.0.0', figma: '1:3', copies: [] }] };
  const scan = { screen: 'XYZ01', nodes: [['XYZ01', '', '1:1', null, [0, 0, 10, 10], '', 'FRAME', 0], ['XYZ01-AB', '', '1:2', 'XYZ01', [0, 0, 10, 10], '1:1', 'FRAME', 1],
    ['XYZ01-AB-01', '', '1:3', 'XYZ01-AB', [0, 0, 10, 10], '1:2', 'TEXT', 2], ['XYZ02-CD-01', '', '1:9', 'XYZ01-AB', [0, 0, 10, 10], '1:2', 'TEXT', 3]], bare: [] };
  const cls = classifyScan(scan, L);
  assert.deepEqual([cls.added.map((a) => a.fid), cls.copies, cls.deleted, cls.moved], [['1:9'], [], [], []]);
  const e = applyHandFn(L, cls).ledger.nodes.find((x) => x.figma === '1:9');
  assert.deepEqual([e.id, e.origin, e.status, e.parent, e.kind], ['XYZ01-AB-02', 'figma', 'proposed', 'XYZ01-AB', 'text']);
});

// ---- Task 7 fix round 1 ----
test('--force on a screen with an official hand ID: listed in force-lost.json, never sent again; after the rebuild a scan offers it as deleted', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const f = h.fig.createFrame(); f.name = 'note';
  vidNodes(h.fig, 's3-HE')[0].appendChild(f);
  await scanRun(h);
  idsAgain(h, { approveAll: true });
  await plan(h);
  await sendAll(h);
  const id = readLedger(h.ids).screens.s3.nodes.find((e) => e.origin === 'figma').id;
  const { lines } = await plan(h, ['--force', 's3']);
  assert.ok(lines.some((l) => l.includes(join(h.F, 'force-lost.json'))), lines.join('\n'));
  assert.deepEqual(rj(h.F, 'force-lost.json'), { screens: { s3: [id] } });
  await sendAll(h); // the rebuild
  // plan / send until nothing is left (the next plan builds the screen without force, then its ids batch)
  const jobs = [];
  for (let k = 0; k < 4; k++) {
    const { st } = await plan(h);
    jobs.push(...st.order.filter((x) => x.startsWith('ids-') && st.batches[x].status !== 'done').flatMap((x) => rj(h.F, st.batches[x].data).jobs));
    if (!st.run.send.length) break;
    await sendAll(h);
  }
  assert.ok(jobs.length && jobs.every((j) => j.entries.every((e) => e[1] !== id)), 'the lost ID is not sent');
  assert.ok(!vidNodes(h.fig, id).length, 'the hand node went with the rebuild');
  const s = await scanRun(h);
  assert.ok(!/not scanned/.test(s.lines.join('\n')), s.lines.join('\n'));
  const r = idsAgain(h);
  assert.ok(r.report.s3.gone.includes(id) && r.report.s3.figmaGone.includes(id), JSON.stringify(r.report.s3));
  idsAgain(h, { approveAll: true, answers: { s3: { deleted: [id] } } });
  assert.equal(readLedger(h.ids).screens.s3.nodes.find((e) => e.id === id).status, 'deleted');
  assert.deepEqual(idsAgain(h).report.s3.gone, []);
});

test('a node that lost its vid in Figma is reported (unwritten), written again by the next ids batch, once', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const t = readLedger(h.ids).screens.s3.nodes.find((e) => e.kind === 'text' && e.parent === 's3-HE');
  const n = vidNodes(h.fig, t.id)[0];
  n.setSharedPluginData(NS, 'vid', ''); n.setSharedPluginData(NS, 'vi', '');
  await scanRun(h);
  assert.deepEqual(hand(h, 's3').counts, CN({ unwritten: 1 }));
  assert.equal(idsAgain(h).report.s3.hand.unwritten, 1);
  const { st } = await plan(h);
  assert.deepEqual(rj(h.F, st.batches['ids-01'].data).jobs[0].entries.map((x) => [x[0], x[1]]), [[n.id, t.id]]);
  await sendAll(h);
  assert.equal(pd(n, 'vid'), t.id);
  assert.ok(!(await plan(h)).st.order.some((k) => k.startsWith('ids-')), 'not sent again');
  await scanRun(h);
  assert.deepEqual(hand(h, 's3').counts, CN());
});

test('scan results are tied to their scan file: an earlier scan-01 is refused; a scan file never ingested is scanned again whatever vscan', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const l1 = [];
  assert.equal(await main(['scan', '--out', h.out, '--all'], { log: (m) => l1.push(m) }), 0);
  const old = await run(readFileSync(join(h.F, 'scan-01.js'), 'utf8'), h.fig); // sent, never ingested
  const l2 = [];
  assert.equal(await main(['scan', '--out', h.out], { log: (m) => l2.push(m) }), 0);
  assert.match(l2.join('\n'), /s3: in a scan file never ingested, scanned again whatever their vscan/);
  const fresh = await run(readFileSync(join(h.F, 'scan-01.js'), 'utf8'), h.fig);
  assert.ok(Array.isArray(fresh.screens[0].t), 'scanned although its vscan is the hash');
  const p = join(h.d, 'old.json'), l3 = [];
  writeFileSync(p, JSON.stringify(old));
  assert.equal(await main(['ingest-scan', '--out', h.out, '--result', p], { log: (m) => l3.push(m) }), 2);
  assert.match(l3.join('\n'), /result of another scan file/);
  writeFileSync(p, JSON.stringify(fresh));
  assert.equal(await main(['ingest-scan', '--out', h.out, '--result', p], { log: () => {} }), 0);
});

test('a screen whose scan alone is over one call returns tooBig (no vscan, counted in UTF-8 bytes), never an oversize result', async () => {
  const fig = makeFakeFigma();
  const r = fig.createFrame(); r.setSharedPluginData(NS, 'vid', 'XYZ01');
  for (let i = 0; i < 30; i++) { const f = fig.createFrame(); f.name = 'Tiếng Việt có dấu ở đây'; r.appendChild(f); }
  const chars = JSON.stringify((await run(scanPayload([{ screen: 'XYZ01', root: r.id, vscan: false }], { max: 1e6 }), fig)).screens[0]).length;
  const res = await run(scanPayload([{ screen: 'XYZ01', root: r.id, vscan: false }], { max: chars + 10, full: chars + 10 }), fig);
  assert.ok(Number.isInteger(res.screens[0].tooBig) && res.screens[0].tooBig > chars + 10, JSON.stringify(res.screens[0]));
  assert.equal(res.screens[0].t, undefined);
  r.setSharedPluginData(NS, 'vscan', '');
  await run(scanPayload([{ screen: 'XYZ01', root: r.id }], { max: 100, full: 1e6 }), fig);
  assert.equal(pd(r, 'vscan'), '', 'later: no vscan');
});

test('two copies of a node and the ledger knows neither: asked on the page (figmaPick); a node met once updates the ledger Figma id', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const L = readLedger(h.ids);
  const t = L.screens.s3.nodes.find((e) => e.kind === 'text' && e.parent === 's3-HE');
  const btn = L.screens.s3.nodes.find((e) => e.parent === 's3-HE' && e.kind !== 'text');
  const a = vidNodes(h.fig, t.id)[0], b = a.clone();
  L.screens.s3.nodes.find((e) => e.id === t.id).figma = '9:999';
  L.screens.s3.nodes.find((e) => e.id === btn.id).figma = '9:998';
  writeLedger(h.ids, { screens: { s3: L.screens.s3 } });
  await scanRun(h);
  const r = idsAgain(h);
  assert.deepEqual(r.report.s3.hand.questions, [{ id: t.id, vi: '', fids: [a.id, b.id] }]);
  assert.equal(r.ledger.screens.s3.nodes.filter((e) => e.origin === 'figma').length, 0, 'no ID moves silently');
  assert.equal(r.ledger.screens.s3.nodes.find((e) => e.id === btn.id).figma, vidNodes(h.fig, btn.id)[0].id, 'figma id fixed from the scan');
  const { idsPage } = await import('../core/ids-page.mjs');
  assert.ok(idsPage({ ledger: readLedger(h.ids), report: { screens: r.report }, cmd: 'x' }).includes(`data-kind="pick" data-key="${t.id}"`));
  idsAgain(h, { approveAll: true, answers: { s3: { figmaPick: { [t.id]: a.id } } } });
  const r2 = idsAgain(h);
  assert.deepEqual(r2.ledger.screens.s3.nodes.filter((e) => e.origin === 'figma').map((e) => e.figma), [b.id]);
  assert.equal(r2.ledger.screens.s3.nodes.find((e) => e.id === t.id).figma, a.id);
});

test('a node added by hand inside one list item: a new ID under the template, inCopy = that item', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const tpl = readLedger(h.ids).screens.s3.nodes.find((e) => e.loop === e.id);
  const row2 = vidNodes(h.fig, tpl.id, '2')[0];
  const f = h.fig.createFrame(); f.name = 'badge';
  row2.appendChild(f);
  await scanRun(h);
  const e = idsAgain(h).ledger.screens.s3.nodes.find((x) => x.figma === f.id);
  assert.deepEqual([e.parent, e.loop, e.inCopy, e.origin, e.status], [tpl.id, null, '2', 'figma', 'proposed']);
  assert.match(readFileSync(join(h.ids, 's3.json'), 'utf8'), /"inCopy":"2"/);
});

// ---- Task 7 fix round 2 ----
test('--force on a screen with an approved list item added by hand: warned as <ID> [i], never sent again, the screen is scanned and the item dropped', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const tpl = readLedger(h.ids).screens.s3.nodes.find((e) => e.loop === e.id);
  const r4 = h.fig.createFrame(); r4.appendChild(h.fig.createText());
  vidNodes(h.fig, tpl.parent)[0].appendChild(r4);
  await scanRun(h);
  idsAgain(h, { approveAll: true });
  await plan(h);
  await sendAll(h);
  assert.equal(pd(r4, 'vi'), '4');
  const { lines } = await plan(h, ['--force', 's3']);
  assert.ok(lines.some((l) => /^warning: --force s3: .*will be lost/.test(l) && l.includes(`${tpl.id} [4]`)), lines.join('\n'));
  assert.ok(rj(h.F, 'force-lost.json').screens.s3.includes(`${tpl.id} [4]`));
  await sendAll(h);
  let left = null;
  for (let k = 0; k < 4; k++) {
    const { st } = await plan(h);
    if (!st.run.send.length) { left = st; break; }
    await sendAll(h);
  }
  assert.ok(left, 'the plans settle: no ids batch sent forever');
  const s = await scanRun(h);
  assert.ok(!/not scanned/.test(s.lines.join('\n')), s.lines.join('\n'));
  const r = idsAgain(h);
  assert.ok(!r.ledger.screens.s3.nodes.find((e) => e.id === tpl.id).copies.some((c) => c.origin === 'figma'), 'the lost list item is dropped');
});

test('a node that loses its vid a second time is written again a second time', async () => {
  const h = await withIds({ screens: SCREENS2, cmp: false });
  await scanRun(h);
  const t = readLedger(h.ids).screens.s3.nodes.find((e) => e.kind === 'text' && e.parent === 's3-HE');
  const n = vidNodes(h.fig, t.id)[0];
  for (let round = 1; round <= 2; round++) {
    n.setSharedPluginData(NS, 'vid', ''); n.setSharedPluginData(NS, 'vi', '');
    await scanRun(h);
    assert.deepEqual(hand(h, 's3').counts, CN({ unwritten: 1 }), `round ${round}`);
    const { st } = await plan(h);
    assert.ok(st.order.some((k) => k.startsWith('ids-')), `round ${round}: an ids batch`);
    await sendAll(h);
    assert.equal(pd(n, 'vid'), t.id, `round ${round}: written again`);
    await scanRun(h);
    assert.deepEqual(hand(h, 's3').counts, CN());
  }
});

test('readHandFiles ignores a whole-page hand-_components.json once per-component files exist', async () => {
  const h = await withIds();
  await scanRun(h);
  writeFileSync(join(h.F, 'hand-_components.json'), JSON.stringify({ v: 1, screen: '_components', hash: 'x', nodes: [], bare: [] }));
  const keys = Object.keys(readHandFiles(h.out));
  assert.ok(!keys.includes('_components') && keys.includes('_components:row'), keys.join(', '));
});

test('20 screens of about 120 nodes: the first scan in the shots call plans follow-ups from the screens back later; a rescan with nothing changed needs no extra call', async () => {
  const big = () => Array.from({ length: 20 }, (_, i) => scr(`XYZ${String(i + 1).padStart(2, '0')}`, F('list', { bg: BG, d: 'V' }, ...Array.from({ length: 60 }, (_, k) => row(`R${k}`)))));
  const h = await withIds({ screens: big, cmp: false });
  const shots = async () => {
    const lines = [];
    assert.equal(await main(['shots', '--out', h.out], { log: (m) => lines.push(m) }), 0, lines.join('\n'));
    const st = rj(h.F, 'state.json');
    assert.deepEqual(Object.keys(st.scanJobs), ['scan-01'], 'only the shots call is planned');
    assert.equal(st.scanJobs['scan-01'].screens.length, 20, 'it carries every screen');
    const r = await run(readFileSync(join(h.F, 'shots.js'), 'utf8'), h.fig);
    const p = join(h.d, `shots-${Math.random()}.json`);
    writeFileSync(p, JSON.stringify(r));
    assert.equal(await main(['ingest-shots', '--out', h.out, '--result', p], { log: (m) => lines.push(m) }), 0, lines.join('\n'));
    return { r, lines, bytes: Buffer.byteLength(readFileSync(join(h.F, 'shots.js'), 'utf8')) + Buffer.byteLength(JSON.stringify(r)) };
  };
  // first scan: what does not fit comes back later, scan-02... planned from exactly those
  const a = await shots();
  assert.ok(a.bytes <= SCAN_LIMIT, `${a.bytes}`);
  const later = a.r.scan.screens.filter((x) => x.later).map((x) => x.screen);
  assert.ok(later.length > 0 && later.length < 20, `${later.length} later`);
  let st = rj(h.F, 'state.json');
  assert.deepEqual(st.scanJobs['scan-02'].screens, later);
  assert.equal(st.scanJobs['scan-02'].status, 'pending');
  assert.match(a.lines.join('\n'), /did not fit in this call \(later\): scan-02\.js planned/);
  const follow = await drainScans(h);
  assert.ok(follow.length >= 1 && follow.every((x) => x.screens.every((y) => y.t || y.later)), 'each follow-up returns screens or hands them on');
  st = rj(h.F, 'state.json');
  assert.ok(Object.values(st.scanJobs).every((j) => j.status !== 'pending'), JSON.stringify(st.scanJobs));
  for (const k of Object.keys(st.scanJobs)) assert.ok(rj(h.F, `result-${k}.json`));
  for (let i = 1; i <= 20; i++) assert.ok(existsSync(join(h.F, `hand-XYZ${String(i).padStart(2, '0')}.json`)));
  // nothing changed: every screen answers same in the shots call, no follow-up
  const b = await shots();
  assert.ok(b.r.scan.screens.every((x) => x.same), JSON.stringify(b.r.scan.screens.slice(0, 2)));
  assert.deepEqual(Object.keys(rj(h.F, 'state.json').scanJobs), ['scan-01']);
  assert.equal(rj(h.F, 'state.json').scanJobs['scan-01'].status, 'done');
});

test('serve --scan sends the follow-up scan calls (screens back later) in the same run', async () => {
  process.env.VD_FIGMA_PLUGIN_DIR ||= mkdtempSync(join(tmpdir(), 'vd-plugin-'));
  const big = () => Array.from({ length: 20 }, (_, i) => scr(`XYZ${String(i + 1).padStart(2, '0')}`, F('list', { bg: BG, d: 'V' }, ...Array.from({ length: 60 }, (_, k) => row(`R${k}`)))));
  const h = await withIds({ screens: big, cmp: false });
  const seen = [], lines = [];
  let loop;
  const code = await main(['serve', '--out', h.out, '--port', '0', '--file', 'Test', '--scan'], {
    log: (m) => lines.push(m), bridgeOpts: { lingerMs: 30, settleMs: 0 },
    onListen: (port) => { loop = (async () => {
      const base = `http://127.0.0.1:${port}`;
      for (let i = 0; i < 400; i++) {
        let j;
        try { j = await (await fetch(`${base}/next?file=Test&inst=w1`)).json(); } catch { return; }
        if (j.done) return;
        if (j.wait) { await new Promise((r) => setTimeout(r, 5)); continue; }
        seen.push(j.key);
        const out = await run(j.code, h.fig);
        await fetch(`${base}/result?id=${j.id}&inst=w1`, { method: 'POST', body: JSON.stringify({ ok: true, text: JSON.stringify(out) }) });
      }
    })(); },
  });
  await loop;
  assert.equal(code, 0, lines.join('\n'));
  assert.ok(seen.length >= 2 && seen[0] === 'scan-01' && seen[1] === 'scan-02', seen.join(', '));
  const st = rj(h.F, 'state.json');
  assert.ok(Object.values(st.scanJobs).every((j) => j.status !== 'pending'));
  for (let i = 1; i <= 20; i++) assert.ok(existsSync(join(h.F, `hand-XYZ${String(i).padStart(2, '0')}.json`)));
});

test('ingest records a screen reported tooBig with the root it was scanned on (state.json scanTooBig); no hand file', async () => {
  const two = () => [scr('XYZ01', F('head', { bg: BG }, T('Title'))), scr('XYZ02', F('head', { bg: BG }, T('Other')))];
  const h = await withIds({ screens: two, cmp: false });
  // 1000 frames with long Vietnamese names added by hand: the scan of XYZ01 alone is over one call
  const head = vidNodes(h.fig, 'XYZ01').find((n) => n.type === 'FRAME');
  for (let i = 0; i < 1000; i++) { const f = h.fig.createFrame(); f.name = `Khung thêm tay số ${i} có tên tiếng Việt rất dài ở đây nhé`; head.appendChild(f); }
  const { lines } = await scanRun(h);
  const st = rj(h.F, 'state.json');
  assert.deepEqual(st.scanTooBig, { XYZ01: st.screens.XYZ01.root }, lines.join('\n'));
  assert.ok(!existsSync(join(h.F, 'hand-XYZ01.json')));
  assert.ok(existsSync(join(h.F, 'hand-XYZ02.json')));
  assert.match(lines.join('\n'), /XYZ01 \(its scan alone is \d+ B, over one call/);
});

// ---- real Figma run (bridge, starter.html): vids inherited from a main component are not hand edits ----
const realScan = () => {
  const fx = JSON.parse(readFileSync(new URL('./fixtures/ids-real-scan.json', import.meta.url), 'utf8'));
  const dir = mkdtempSync(join(tmpdir(), 'vd-real-scan-'));
  for (const [k, v] of Object.entries(fx.ledgers)) writeFileSync(join(dir, `${k}.json`), JSON.stringify(v));
  const L = readLedger(dir);
  const of = (s) => classifyScan(decodeScan(fx.scan.find((x) => x.screen === s)), s.startsWith('_') ? L.components : L.screens[s]);
  return { fx, L, of };
};
const none = (c) => [c.added.length, c.copies.length, c.deleted.length, c.moved.length, c.unclear.length];

test('classifyScan (real scan): an instance layer showing the vid of its main component (hidden icon, override) is not added', () => {
  const { of } = realScan();
  assert.deepEqual(none(of('S3')), [0, 0, 0, 0, 0]);
  assert.deepEqual(none(of('S5')), [0, 0, 0, 0, 0]);
});

test('classifyScan (real scan): two instances of another component inside a variant are not copies', () => {
  const { of } = realScan();
  assert.deepEqual(none(of('_components:card')), [0, 0, 0, 0, 0]);
});

test('classifyScan (real scan): an instance dropped by hand on a screen is still added, with the layers below it', () => {
  const { fx, L } = realScan();
  const s = structuredClone(fx.scan.find((x) => x.screen === 'S3'));
  const d = decodeScan(s);
  const o = d.nodes.length + d.bare.length;
  d.nodes.push(['C-btn', '', '9:1', 'S3-SH', [16, 780, 100, 40], '1:320', 'INSTANCE', o], ['C-btn-02', '', 'I9:1;1:116', 'C-btn', [20, 790, 30, 20], '9:1', 'TEXT', o + 1]);
  const c = classifyScan(d, L.screens.S3);
  assert.deepEqual(c.added.map((a) => [a.fid, a.sub.map((z) => z.fid)]), [['9:1', ['I9:1;1:116']]]);
});
