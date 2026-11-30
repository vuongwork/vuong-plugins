// plan 6, end to end on the fake Figma (final review): build, IDs, hand edits in Figma, scan, the ids step, the review
// answers, --force rebuilds and export, through the real CLI functions. Each test is one path a user can take; the
// asserts say what must hold at each step (no ID lost silently, no ID given twice, nothing counted forever).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findComponents } from '../core/components.mjs';
import { main, resultHash } from '../core/figma.mjs';
import { runIds, readHandFiles } from '../core/ids.mjs';
import { approve, approveComponents, readLedger, writeLedger } from '../core/ids-ledger.mjs';
import { classifyScan, handCounts } from '../core/figma-ids.mjs';
import { idsPage } from '../core/ids-page.mjs';
import { makeFakeFigma } from './fake-figma.mjs';
import { main as exportMain } from '../core/export.mjs';
import { SetupError } from '../core/browser.mjs';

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


// ---- scan for nodes added, copied, deleted or moved by hand ----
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


const noPw = async () => { throw new SetupError('no pw', 'hint'); };
const SCR = () => [scr('s3', F('head', { bg: BG }, T('Title'), F('btn', { bg: BG }, T('Go'))), F('list', { bg: BG, d: 'V' }, row('A'), row('B'), row('C')), F('foot', { bg: BG }, T('Foot')))];
const snap = (h) => { const L = readLedger(h.ids).screens.s3; return Object.fromEntries(L.nodes.map((e) => [e.id, { status: e.status, parent: e.parent, figma: e.figma, copies: e.copies.map((c) => `${c.i}:${c.status||''}:${c.figma}`).join(',') }])); };
const dupCheck = (fig) => { const m = new Map(); for (const n of nodesOf(fig)) { const v = pd(n, 'vid'); if (!v) continue; const k = v + '|' + pd(n, 'vi'); m.set(k, (m.get(k) || 0) + 1); } return [...m].filter(([, c]) => c > 1); };
const exportRun = async (h) => { const lines = []; const code = await exportMain(['--out', h.out, '--ids', h.ids], { log: (m) => lines.push(m), launchBrowser: noPw }); return { code, lines }; };
const entry = (h, id) => readLedger(h.ids).screens.s3.nodes.find((e) => e.id === id);
const textNode = (h, text) => nodesOf(h.fig).find((n) => n.type === 'TEXT' && n.characters === text);
// plan + send until nothing is left to send (screen batches, then the ids batch they make possible)
async function settle(h) { for (let i = 0; i < 4; i++) { const p = await plan(h); if (!p.st.run.send.length) return; await sendAll(h); } }

test('hand edits in Figma (add, Ctrl+D of a list row, delete, move): official IDs never change, one ID per node, then a clean export', async () => {
  const h = await withIds({ screens: SCR, cmp: false });
  await scanRun(h);
  const S0 = snap(h);
  const L0 = readLedger(h.ids).screens.s3;
  const note = h.fig.createFrame(); note.name = 'note'; vidNodes(h.fig, 's3-HE')[0].appendChild(note);
  const tpl = L0.nodes.find((e) => e.loop === e.id);
  const dup = vidNodes(h.fig, tpl.id, tpl.copies[0].i)[0].clone();
  vidNodes(h.fig, 's3-HE-01')[0].remove();
  vidNodes(h.fig, 's3-LI')[0].appendChild(vidNodes(h.fig, 's3-HE-L01')[0]);
  await scanRun(h);
  assert.deepEqual(hand(h, 's3').counts, CN({ added: 1, copies: 1, deleted: 1, moved: 1 }));
  let r = idsAgain(h);
  assert.deepEqual([r.report.s3.figmaGone, r.report.s3.hand.moved], [['s3-HE-01'], 1]);
  assert.equal((await plan(h)).st.order.filter((k) => k.startsWith('ids-')).length, 0, 'nothing written before Submit');
  r = idsAgain(h, { approveAll: true, answers: { s3: { figmaDeleted: ['s3-HE-01'] } } });
  const S2 = snap(h);
  for (const [id, v] of Object.entries(S0)) if (id !== 's3-HE-01' && id !== 's3-HE-L01' && id !== tpl.id && !id.startsWith('s3-LI-0')) assert.deepEqual(S2[id], v, id);
  assert.equal(S2['s3-HE-01'].status, 'deleted');
  await settle(h);
  assert.deepEqual(dupCheck(h.fig), [], 'one node per ID after the ids batch');
  assert.equal(pd(note, 'vid'), 's3-HE-03');
  assert.deepEqual([pd(dup, 'vid'), pd(dup, 'vi')], [tpl.id, '4']);
  await scanRun(h);
  assert.deepEqual(hand(h, 's3').counts, CN());
  r = idsAgain(h);
  assert.deepEqual(r.report.s3.hand, CN(), 'an applied move is not counted again');
  assert.deepEqual(r.report.s3.gone, []);
  const e = await exportRun(h);
  assert.equal(e.code, 0, e.lines.join('\n'));
  const d = rj(h.F, 'export', 'design-data.json').screens[0];
  assert.equal(d.source, 'scan');
  assert.ok(!d.nodes.some((n) => n.id === 's3-HE-01'));
  assert.equal(d.nodes.find((n) => n.id === 's3-HE-L01').parent, 's3-LI');
});

test('repro 1: an ID deleted in Figma, marked deleted, then the screen rebuilt with --force: the rebuilt node gets a new ID, never silently none', async () => {
  const h = await withIds({ screens: SCR, cmp: false });
  await scanRun(h);
  vidNodes(h.fig, 's3-HE-01')[0].remove();
  await scanRun(h);
  const r = idsAgain(h);
  assert.deepEqual(r.report.s3.figmaGone, ['s3-HE-01']);
  idsAgain(h, { approveAll: true, answers: { s3: { figmaDeleted: ['s3-HE-01'] } } });
  assert.equal(entry(h, 's3-HE-01').node, 'n.0.0', 'the path is kept while Figma is the screen it was deleted from');
  // still before a rebuild: the ids step gives that HTML node no new ID
  assert.equal(idsAgain(h).report.s3.proposed, 0);
  await plan(h, ['--force', 's3']);
  const lines = await sendAll(h);
  assert.match(lines.join('\n'), /IDs deleted in Figma on s3: their rebuilt nodes get new IDs/);
  assert.deepEqual([entry(h, 's3-HE-01').status, entry(h, 's3-HE-01').node], ['deleted', null], 'the rebuild lets the path go');
  await settle(h);
  // the scan of the rebuilt screen: the Title has no ID; counted as added, so export refuses until the ids step ran
  await scanRun(h);
  assert.equal(hand(h, 's3').counts.added, 1);
  const blocked = await exportRun(h);
  assert.equal(blocked.code, 1);
  assert.match(blocked.lines.join('\n'), /hand edits found by the last scan are not in the ID ledger: s3/);
  const r2 = idsAgain(h);
  const fresh = readLedger(h.ids).screens.s3.nodes.find((e) => e.node === 'n.0.0');
  assert.equal(fresh.status, 'proposed');
  assert.equal(fresh.origin, 'html');
  assert.notEqual(fresh.id, 's3-HE-01', 'a deleted ID is never given again');
  assert.deepEqual([r2.report.s3.proposed, r2.report.s3.hand.added, r2.report.s3.gone], [1, 0, []]);
  idsAgain(h, { approveAll: true });
  await settle(h);
  assert.equal(pd(textNode(h, 'Title'), 'vid'), fresh.id);
  await scanRun(h);
  const r3 = idsAgain(h);
  assert.deepEqual([r3.report.s3.hand, r3.report.s3.gone, r3.report.s3.proposed], [CN(), [], 0]);
  const e = await exportRun(h);
  assert.equal(e.code, 0, e.lines.join('\n'));
  const nodes = rj(h.F, 'export', 'design-data.json').screens[0].nodes;
  assert.ok(nodes.some((n) => n.id === fresh.id && n.figma === textNode(h, 'Title').id));
  assert.ok(!nodes.some((n) => n.id === 's3-HE-01'));
});

const SCR2 = () => [scr('s3', F('head', { bg: BG }, T('Title'), T('Sub', 'sub'), F('btn', { bg: BG }, T('Go'))), F('list', { bg: BG, d: 'V' }, row('A'), row('B'), row('C')), F('foot', { bg: BG }, T('Foot')))];
test('repro 2: a node added to the HTML of a screen kept as edited by hand is "not in Figma yet", never "deleted in Figma"; --force builds it with its ID', async () => {
  const h = await withIds({ screens: SCR, cmp: false });
  await scanRun(h);
  const note = h.fig.createFrame(); note.name = 'note'; vidNodes(h.fig, 's3-HE')[0].appendChild(note);
  await scanRun(h);
  h.src = SCR2();
  writeFileSync(join(h.ds, 'spec-norm-s3.json'), JSON.stringify(h.src[0].spec));
  writeFileSync(join(h.ds, 'ir.json'), JSON.stringify({ file: 'f.html', root: '.sc', widen: null, screens: [{ id: 's3', W: [320, 420], svgDefs: SVG }] }));
  const r = idsAgain(h);
  const sub = readLedger(h.ids).screens.s3.nodes.find((e) => e.node === 'n.0.1');
  assert.equal(sub.status, 'proposed');
  assert.deepEqual(r.report.s3.notInFigma, [sub.id], 'shown on the page before Submit');
  idsAgain(h, { approveAll: true });
  await settle(h);
  assert.equal(rj(h.F, 'state.json').screens.s3.status, 'skippedEdited');
  await scanRun(h);
  assert.equal(hand(h, 's3').counts.deleted, 0, 'an ID never built is not deleted in Figma');
  const r2 = idsAgain(h);
  assert.deepEqual([r2.report.s3.gone, r2.report.s3.figmaGone, r2.report.s3.notInFigma], [[], undefined, [sub.id]]);
  const html = idsPage({ ledger: readLedger(h.ids), report: { screens: r2.report }, irScreens: h.src.map((x) => x.screen), cmd: 'c' });
  assert.match(html.slice(html.indexOf('<h3>Not in Figma yet</h3>')), new RegExp(sub.id));
  assert.doesNotMatch(html, /<h3>Deleted in Figma<\/h3>/);
  const e = await exportRun(h);
  assert.equal(e.code, 0, e.lines.join('\n'));
  assert.equal(rj(h.F, 'export', 'design-data.json').screens[0].nodes.find((n) => n.id === sub.id).figma, null);
  // --force builds the HTML again: Sub gets its ID; the node added by hand is lost (named before the send)
  await plan(h, ['--force', 's3']);
  await sendAll(h);
  await settle(h);
  assert.equal(pd(textNode(h, 'Sub'), 'vid'), sub.id);
  await scanRun(h);
  const r3 = idsAgain(h);
  assert.equal(r3.report.s3.notInFigma, undefined);
  assert.deepEqual(r3.report.s3.figmaGone, [readLedger(h.ids).screens.s3.nodes.find((x) => x.origin === 'figma').id], 'only the node added by hand is gone');
});

test('scan: a node resized or moved by hand without a structure change is scanned again (vscan holds the boxes)', async () => {
  const h = await withIds({ screens: SCR, cmp: false });
  await scanRun(h);
  let s = await scanRun(h);
  assert.match(s.lines.join('\n'), /0 screens scanned, 1 unchanged/);
  const t = vidNodes(h.fig, 's3-HE-01')[0];
  t.resize(t.width + 30, t.height);
  s = await scanRun(h);
  assert.match(s.lines.join('\n'), /1 screen scanned, 0 unchanged/);
  const box = hand(h, 's3').nodes.find((x) => x[0] === 's3-HE-01')[4];
  assert.equal(box[2], Math.round(t.width));
  vidNodes(h.fig, 's3-LI')[0].x += 7;
  s = await scanRun(h);
  assert.match(s.lines.join('\n'), /1 screen scanned, 0 unchanged/);
});

test('classifyScan: a built node without vid is added when its path has a deleted ID or none; it waits when the path has a live or pending ID; plugin-made nodes are left out', () => {
  const E = (id, node, status, figma = null) => ({ id, kind: 'text', status, parent: 'XYZ01-HE', loop: null, optional: false, fp: '', origin: 'html', node, figma, cmp: null, name: '', copies: [] });
  const L = { v: 1, screen: 'XYZ01', sections: { HE: { name: 'head', root: 'n.0', next: 5, nextL: 1 } }, nodes: [
    { ...E('XYZ01', 'n', 'official', '1:1'), kind: 'screen', parent: null }, { ...E('XYZ01-HE', 'n.0', 'official', '1:2'), parent: 'XYZ01' },
    E('XYZ01-HE-01', 'n.0.0', 'deleted', '1:3'), E('XYZ01-HE-02', 'n.0.1', 'proposed'), E('XYZ01-HE-03', 'n.0.2', 'official', '1:5'), E('XYZ01-HE-04', 'n.0.3', 'official')],
  pending: [{ node: 'n.0.4', kind: 'text', layout: false, section: 'n.0', parent: 'n.0', loop: null, optional: false, fp: '', name: '', cmp: null, hint: null, copies: [], candidates: ['XYZ01-HE-09'] }], loops: { dropped: [], added: [] } };
  const box = [0, 0, 10, 10];
  const scan = { screen: 'XYZ01', hash: 'h', nodes: [['XYZ01', '', '1:1', null, box, '', 'FRAME', 0], ['XYZ01-HE', '', '1:2', 'XYZ01', box, '1:1', 'FRAME', 1], ['XYZ01-HE-03', '', '1:5', 'XYZ01-HE', box, '1:2', 'TEXT', 2]],
    bare: [['TEXT', 'Title', '1:10', 'XYZ01-HE', box, '1:2', 3, 'n.0.0'], ['TEXT', 'Sub', '1:11', 'XYZ01-HE', box, '1:2', 4, 'n.0.1'], ['TEXT', 'Q', '1:12', 'XYZ01-HE', box, '1:2', 5, 'n.0.4'],
      ['TEXT', 'Gone', '1:13', 'XYZ01-HE', box, '1:2', 6, 'n.0.7'], ['FRAME', 'stroke', '1:14', 'XYZ01-HE', box, '1:2', 7, 'n.0#stroke'], ['FRAME', 'g', '1:15', 'XYZ01-HE', box, '1:2', 8, 'n.0.g0']] };
  const c = classifyScan(scan, L);
  assert.deepEqual(c.added.map((x) => x.fid).sort(), ['1:10', '1:13'], 'deleted path and unknown path');
  assert.deepEqual(c.deleted, [], 'HE-04 was never written (no Figma id): not deleted');
  assert.deepEqual(handCounts(c), CN({ added: 2 }));
});
