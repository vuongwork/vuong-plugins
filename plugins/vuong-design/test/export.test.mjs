// plan 6 Task 9: export: design-data.json (checked against schemas/design-data.v1) and numbered screen images.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fingerprint } from '../core/pipeline.mjs';
import { designData, checkRefs, labelsFor, placeLabels, numberedShot, screenSource, tokensOf, main as exportMain } from '../core/export.mjs';
import { checkSchema, loadSchema } from '../core/schema-check.mjs';
import { runIds, readHandFiles } from '../core/ids.mjs';
import { approve, approveComponents, readLedger, writeLedger } from '../core/ids-ledger.mjs';
import { main as figma } from '../core/figma.mjs';
import { launchBrowser, SetupError } from '../core/browser.mjs';
import { makeFakeFigma } from './fake-figma.mjs';
import { inventory } from '../core/inventory.mjs';
import { buildTokens } from '../core/tokens.mjs';

const SCHEMA = loadSchema('design-data');
const IR = JSON.parse(readFileSync(new URL('./fixtures/ids-screen.json', import.meta.url), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));
const NOW = '2026-11-30T00:00:00.000Z';
const HAVE_PW = !!process.env.VD_PLAYWRIGHT_FROM;
const PW_SKIP = HAVE_PW ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';

// ---- a hand-built case: the fixture screen, IDs approved, a readback N for every IR path ----
const walk = (n, f) => { f(n); for (const k of n.kids || []) walk(k, f); };
function irWithTokens() {
  const ir = clone(IR);
  walk(ir.screens[0].tree, (n) => {
    if (n.id === 'n.1.0') n.tok = { color: '--ink', fontSize: '--size-title', fontFamily: '--font-sans', lineHeight: '--size-title-lh', paddingL: '--space-2', gap: '--space-2', radius: '--radius-md', shadow: '--shadow-pop', borderB: '--color-line', bg: '--color-bg' };
    if (n.id === 'n.1.0') n.runs = [{ t: 'Orders ' }, { t: 'today' }];
  });
  return ir;
}
function synthN(screen) {
  const N = {};
  let i = 0;
  walk(screen.tree, (n) => { N[n.id] = { fid: `1:${100 + i}`, A: n.id === screen.tree.id ? [0, 0, 300, 600] : [i, 2 * i, 40, 10], B: [i, 2 * i, 40, 10] }; i++; });
  return N;
}
const CMP_LEDGER = { v: 1, pending: [], components: [{ id: 'C-card', key: 'card', kind: 'card', screen: 'ABC1002', node: 'n.4', fp: '', next: 2, status: 'official', pending: [],
  nodes: [{ id: 'C-card-01', kind: 'text', status: 'official', parent: 'C-card', fp: '', node: 'n.4.0', name: 'title' }] }] };
function fixture() {
  const ir = irWithTokens();
  const r = runIds({ ir, components: null, dir: join(tmpdir(), 'vd-export-none') });
  const L = approve(r.ledger.screens.ABC1002);
  // an instance of C-card on the panel
  for (const e of L.nodes) if (e.id === 'ABC1002-PA-02') e.cmp = { id: 'C-card', node: 'C-card' };
  const ledger = { screens: { ABC1002: L }, components: clone(CMP_LEDGER) };
  return { ir, ledger, decoded: { ABC1002: synthN(ir.screens[0]) } };
}
const byId = (scr, id) => scr.nodes.find((n) => n.id === id);

test('designData (build): schemaVersion 1, sections, nodes with ID, kind, status, parent, name, Figma id, box, cmp, tokens; the loop tree with copies and i; components; passes the schema', () => {
  const { ir, ledger, decoded } = fixture();
  const d = designData({ ledger, decoded, scans: {}, components: null, ir, project: 'XYZ01', generatedAt: NOW, cmpFigma: { card: '5:1' } });
  assert.equal(d.schemaVersion, 1);
  assert.equal(d.project, 'XYZ01');
  assert.equal(d.generatedAt, NOW);
  assert.equal(d.screens.length, 1);
  const s = d.screens[0];
  assert.deepEqual([s.code, s.name, s.source], ['ABC1002', 'Fake order list', 'build']);
  assert.deepEqual(s.size, { w: 300, h: 600 });
  assert.deepEqual(s.sections.map((x) => [x.code, x.root]), [['HE', 'ABC1002-HE'], ['LI', 'ABC1002-LI'], ['PA', 'ABC1002-PA'], ['TA', 'ABC1002-TA'], ['TO', 'ABC1002-TO']]);
  const root = byId(s, 'ABC1002');
  assert.deepEqual([root.kind, root.parent, root.status], ['screen', null, 'official']);
  const t = byId(s, 'ABC1002-HE-01');
  const N = decoded.ABC1002;
  assert.deepEqual(t, {
    id: 'ABC1002-HE-01', kind: 'text', status: 'official', parent: 'ABC1002-HE', name: t.name, figma: N['n.1.0'].fid,
    box: { x: N['n.1.0'].A[0], y: N['n.1.0'].A[1], w: 40, h: 10 }, cmp: null,
    tokens: { color: ['--ink', '--color-line', '--color-bg'], text: ['--size-title', '--font-sans', '--size-title-lh'], spacing: ['--space-2'], radius: ['--radius-md'], effect: ['--shadow-pop'] },
    origin: 'html', text: 'Orders today',
  });
  assert.deepEqual(byId(s, 'ABC1002-PA-02').cmp, { id: 'C-card', node: 'C-card' });
  // a node in a nested list: its copies with i and Figma ids
  const li2 = byId(s, 'ABC1002-LI-02');
  assert.equal(li2.loop, 'ABC1002-LI-L02');
  assert.deepEqual(li2.copies.map((c) => c.i), ['1.2', '2.1', '3.1', '3.2', '3.3', '3.4', '3.5']);
  assert.equal(li2.copies[0].figma, N['n.2.0.2.0'].fid);
  // the loop tree
  const loops = Object.fromEntries(s.loops.map((l) => [l.tpl, l]));
  assert.deepEqual(Object.keys(loops).sort(), ['ABC1002-LI-L01', 'ABC1002-LI-L02', 'ABC1002-TA-L01']);
  assert.deepEqual([loops['ABC1002-LI-L01'].parentLoop, loops['ABC1002-LI-L01'].level], [null, 1]);
  assert.deepEqual([loops['ABC1002-LI-L02'].parentLoop, loops['ABC1002-LI-L02'].level], ['ABC1002-LI-L01', 2]);
  assert.deepEqual(loops['ABC1002-LI-L01'].copies, [
    { i: '2', figma: N['n.2.1'].fid, box: { x: N['n.2.1'].A[0], y: N['n.2.1'].A[1], w: 40, h: 10 } },
    { i: '3', figma: N['n.2.2'].fid, box: { x: N['n.2.2'].A[0], y: N['n.2.2'].A[1], w: 40, h: 10 } }]);
  assert.equal(loops['ABC1002-LI-L02'].copies.length, 7);
  // components
  assert.deepEqual(d.components, [{ id: 'C-card', key: 'card', nodes: [{ id: 'C-card-01', name: 'title' }], figma: '5:1' }]);
  // every node of a build screen carries tokens and cmp; only official IDs
  assert.ok(s.nodes.every((n) => 'tokens' in n && 'cmp' in n && n.status === 'official'));
  assert.equal(s.nodes.length, ledger.screens.ABC1002.nodes.length);
  assert.deepEqual(checkSchema(SCHEMA, d), []);
  assert.deepEqual(checkRefs(d), []);
});

test('tokensOf groups the token names of a node by property', () => {
  assert.deepEqual(tokensOf({ bg: '--a', color: '--a', paddingT: '--s', paddingB: '--s', fontSize: '--f', radius: '--r' }), { color: ['--a'], text: ['--f'], spacing: ['--s'], radius: ['--r'] });
  assert.deepEqual(tokensOf(undefined), {});
});

// a hand file as figma.mjs ingest-scan writes it: nodes [vid, vi, fid, parent vid, box, parent fid, type, o], bare [type, name, fid, parent vid, box, parent fid, o, path]
function handFile(L, { counts = { added: 0, copies: 0, deleted: 0, moved: 0, unwritten: 0, unclear: 0 }, extraBare = [] } = {}) {
  const nodes = [];
  let o = 0;
  for (const e of L.nodes) {
    if (e.status !== 'official' || e.origin === 'figma') continue;
    nodes.push([e.id, '', `7:${o}`, e.parent, [o, 1000 + o, 20, 8], '', 'FRAME', o]); o++;
    for (const c of e.copies || []) { nodes.push([e.id, c.i, `7:${o}`, e.parent, [o, 1000 + o, 20, 8], '', 'FRAME', o]); o++; }
  }
  return { v: 1, screen: L.screen, hash: 'h', counts, unwritten: [], nodes, bare: extraBare.map((b, k) => [...b, o + k, '']) };
}

test('designData (scan): a screen edited by hand takes boxes, parents and Figma ids from its last scan; a node added by hand has no tokens nor cmp', () => {
  const { ir, ledger, decoded } = fixture();
  const L = ledger.screens.ABC1002;
  const hand = handFile(L, { counts: { added: 1, copies: 0, deleted: 0, moved: 0, unwritten: 0, unclear: 0 }, extraBare: [['FRAME', 'note', '9:1', 'ABC1002-HE', [5, 6, 70, 30], '']] });
  L.nodes.push({ id: 'ABC1002-HE-03', kind: 'frame', status: 'official', parent: 'ABC1002-HE', loop: null, optional: false, fp: '', origin: 'figma', node: null, figma: '9:1', cmp: null, name: 'note', copies: [] });
  assert.equal(screenSource({ L, hand, edited: false }), 'scan');
  assert.equal(screenSource({ L: fixture().ledger.screens.ABC1002, hand: handFile(fixture().ledger.screens.ABC1002), edited: false }), 'build', 'no change in the scan, no hand node');
  assert.equal(screenSource({ L: fixture().ledger.screens.ABC1002, hand: null, edited: true }), 'scan', 'check reported it edited');
  const d = designData({ ledger, decoded, scans: { ABC1002: hand }, ir, project: 'XYZ01', generatedAt: NOW });
  const s = d.screens[0];
  assert.equal(s.source, 'scan');
  const added = byId(s, 'ABC1002-HE-03');
  assert.deepEqual(added, { id: 'ABC1002-HE-03', kind: 'frame', status: 'official', parent: 'ABC1002-HE', name: 'note', figma: '9:1', box: { x: 5, y: 6, w: 70, h: 30 }, origin: 'figma' });
  const t = byId(s, 'ABC1002-HE-01');
  const row = hand.nodes.find((x) => x[0] === 'ABC1002-HE-01');
  assert.deepEqual([t.figma, t.box], [row[2], { x: row[4][0], y: row[4][1], w: 20, h: 8 }], 'from the scan, not the build readback');
  assert.ok(t.tokens.color.includes('--ink'), 'an HTML node keeps its tokens');
  const lc = s.loops.find((l) => l.tpl === 'ABC1002-LI-L01').copies[0];
  assert.equal(lc.figma, hand.nodes.find((x) => x[0] === 'ABC1002-LI-L01' && x[1] === '2')[2]);
  assert.deepEqual(checkSchema(SCHEMA, d), []);
  assert.deepEqual(checkRefs(d), []);
});

test('checkRefs: an ID twice on a screen, a parent, loop template, section root or component that does not resolve', () => {
  const { ir, ledger, decoded } = fixture();
  const d = designData({ ledger, decoded, scans: {}, ir, project: 'XYZ01', generatedAt: NOW, cmpFigma: {} });
  const s = d.screens[0];
  s.nodes.push({ ...byId(s, 'ABC1002-HE-01') });
  byId(s, 'ABC1002-HE-02').parent = 'ABC1002-HE-L99';
  s.loops[0].tpl = 'ABC1002-XX-01';
  s.sections[0].root = 'ABC1002-ZZ';
  byId(s, 'ABC1002-PA-02').cmp = { id: 'C-nope', node: 'C-nope-01' };
  byId(s, 'ABC1002-TA-01').loop = 'ABC1002-TA-L77';
  const errs = checkRefs(d);
  for (const re of [/ABC1002-HE-01.*twice/, /ABC1002-HE-02.*parent ABC1002-HE-L99/, /loop template ABC1002-XX-01/, /section HE.*root ABC1002-ZZ/, /C-nope/, /ABC1002-TA-01.*loop ABC1002-TA-L77/]) {
    assert.ok(errs.some((e) => re.test(e)), `${re}: ${errs.join(' | ')}`);
  }
});

test('checkRefs: a component ID that is another component\'s node ID, or a screen node ID, is refused', () => {
  const { ir, ledger, decoded } = fixture();
  const d = designData({ ledger, decoded, scans: {}, ir, project: 'XYZ01', generatedAt: NOW, cmpFigma: {} });
  d.components = [{ id: 'C-col', key: 'col', nodes: [{ id: 'C-col-12', name: 'x' }], figma: null }, { id: 'C-col-12', key: 'col-12', nodes: [], figma: null }];
  assert.ok(checkRefs(d).some((e) => /C-col-12 in both C-col and C-col-12/.test(e)), checkRefs(d).join(' | '));
  d.components = [{ id: 'ABC1002-HE', key: 'odd', nodes: [], figma: null }];
  assert.ok(checkRefs(d).some((e) => /ABC1002: ID ABC1002-HE is also a component ID/.test(e)), checkRefs(d).join(' | '));
});

test('labelsFor: content nodes only (no layout node, no screen or section root), each ID once at its template box', () => {
  const { ir, ledger, decoded } = fixture();
  const d = designData({ ledger, decoded, scans: {}, ir, project: 'XYZ01', generatedAt: NOW });
  const L = ledger.screens.ABC1002, s = d.screens[0];
  const labels = labelsFor(L, s);
  const want = L.nodes.filter((e) => e.kind !== 'layout' && e.kind !== 'screen' && !/^ABC1002-[A-Z]{2}$/.test(e.id)).map((e) => e.id.slice('ABC1002-'.length));
  assert.deepEqual(labels.map((l) => l.text).sort(), want.sort());
  assert.ok(!labels.some((l) => /-L\d/.test(l.text)));
  const li = labels.find((l) => l.text === 'LI-02');
  byId(s, 'ABC1002-HE-01').box = { x: 0, y: 0, w: 0, h: 0 };
  assert.ok(!labelsFor(L, s).some((l) => l.text === 'HE-01'), 'an empty box gets no label');
  assert.deepEqual([li.box, li.section], [byId(s, 'ABC1002-LI-02').box, 'LI']);
});

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const noOverlap = (items) => { for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) if (overlap(items[i], items[j])) return `${items[i].text} / ${items[j].text}`; return null; };

test('placeLabels: labels >= 12 px high at 900 px document width, never overlapping; a label moved from its node has a leader line; too crowded -> ok false', () => {
  // a 390 px screen shot at 2x: 780 px png; labels 12 px at 900 px -> >= 10.4 png px
  const sparse = [{ text: 'HE-01', box: { x: 10, y: 10, w: 100, h: 20 } }, { text: 'HE-02', box: { x: 12, y: 12, w: 50, h: 20 } }, { text: 'LI-01', box: { x: 200, y: 300, w: 80, h: 20 } }];
  const p = placeLabels(sparse, { width: 390, pngW: 780, pngH: 1600 });
  assert.equal(p.ok, true);
  assert.ok(p.lh * 900 / 780 >= 12, `label height ${p.lh}`);
  assert.equal(noOverlap(p.items), null);
  const he2 = p.items.find((x) => x.text === 'HE-02');
  assert.equal(he2.moved, true, 'HE-02 sits on HE-01: moved, leader line');
  assert.equal(p.items.find((x) => x.text === 'LI-01').moved, false);
  // 1920 x 4263 with a label every 10 px: cannot all fit near their node
  const dense = [];
  for (let y = 0; y < 400; y += 10) for (let x = 0; x < 1900; x += 60) dense.push({ text: `LI-${dense.length + 1}`, box: { x, y, w: 50, h: 8 } });
  const q = placeLabels(dense, { width: 1920, pngW: 3840, pngH: 8526 });
  assert.equal(q.ok, false);
  assert.ok(q.lh * 900 / 3840 >= 12);
});

// ---- browser: the numbered image ----
async function blankPng(browser, w, h) {
  const page = await browser.newPage();
  try {
    const b64 = await page.evaluate(({ w, h }) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d'); x.fillStyle = '#f4f6fa'; x.fillRect(0, 0, w, h); x.fillStyle = '#26335c';
      for (let y = 40; y < h; y += 120) x.fillRect(40, y, w - 80, 40);
      return c.toDataURL('image/png').split(',')[1];
    }, { w, h });
    return Buffer.from(b64, 'base64');
  } finally { await page.close(); }
}
const pngWH = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];
async function pixel(browser, png, x, y) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ({ src, x, y }) => {
      const im = new Image(); im.src = `data:image/png;base64,${src}`; await im.decode();
      const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0);
      return [...g.getImageData(x, y, 1, 1).data];
    }, { src: png.toString('base64'), x, y });
  } finally { await page.close(); }
}

test('numberedShot: labels drawn on the 2x shot; no split when they fit; a 1920 x 4263 screen with many labels -> split, one image per section', { skip: PW_SKIP }, async () => {
  const browser = await launchBrowser();
  try {
    const png = await blankPng(browser, 780, 1200);
    const labels = [{ text: 'HE-01', box: { x: 10, y: 10, w: 100, h: 20 }, section: 'HE' }, { text: 'HE-02', box: { x: 12, y: 12, w: 50, h: 20 }, section: 'HE' }, { text: 'LI-01', box: { x: 200, y: 300, w: 80, h: 20 }, section: 'LI' }];
    const r = await numberedShot(browser, png, labels, { width: 390 });
    assert.equal(r.split, false);
    assert.deepEqual(pngWH(r.png), [780, 1200]);
    assert.equal(r.parts.length, 0);
    const li = r.items.find((x) => x.text === 'LI-01');
    assert.ok(li.h * 900 / 780 >= 12);
    assert.equal(noOverlap(r.items), null);
    const px = await pixel(browser, r.png, Math.round(li.x + 1), Math.round(li.y + li.h / 2));
    assert.deepEqual(px.slice(0, 3), [200, 16, 46], 'label background at the label');
    // a long screen with labels on every row
    const big = await blankPng(browser, 3840, 8526);
    const many = [];
    const secs = [{ code: 'HE', box: { x: 0, y: 0, w: 1920, h: 200 } }, { code: 'LI', box: { x: 0, y: 200, w: 1920, h: 4063 } }];
    for (let y = 0; y < 4200; y += 10) for (let x = 0; x < 1900; x += 120) many.push({ text: `${y < 200 ? 'HE' : 'LI'}-${String(many.length + 1).padStart(2, '0')}`, box: { x, y, w: 100, h: 8 }, section: y < 200 ? 'HE' : 'LI' });
    const t0 = Date.now();
    const b = await numberedShot(browser, big, many, { width: 1920, sections: secs });
    assert.equal(b.split, true);
    assert.deepEqual([...new Set(b.parts.map((x) => x.section))], ['HE', 'LI']);
    for (const part of b.parts) { assert.ok(pngWH(part.png)[0] > 0); assert.equal(part.ok, true, `${part.section} ${part.tile}: labels fit`); }
    assert.ok(b.parts.filter((x) => x.section === 'LI').length > 1, 'the full-width section is cut in tiles');
    assert.ok(b.parts.every((x) => (b.parts.filter((y) => y.section === x.section).length > 1 ? x.tile >= 1 : x.tile === null)));
    // 300 labels on one node: no tile helps; the part says so
    const pile = Array.from({ length: 300 }, (_, k) => ({ text: `HE-${k + 1}`, box: { x: 20, y: 20, w: 40, h: 10 }, section: 'HE' }));
    const c = await numberedShot(browser, png, pile, { width: 390, sections: [{ code: 'HE', box: { x: 0, y: 0, w: 390, h: 600 } }] });
    assert.equal(c.split, true);
    assert.deepEqual(c.parts.map((x) => [x.section, x.ok]), [['HE', false]]);
    assert.deepEqual(pngWH(b.png), [3840, 8526]);
    assert.ok(Date.now() - t0 < 60000);
  } finally { await browser.close(); }
});

// ---- main: on the fake Figma (as test/figma-ids.test.mjs) ----
const BG = 'rgb(255, 255, 255)', INK = 'rgb(38, 51, 92)';
const F = (cls, o = {}, ...kids) => ({ t: 'F', cls, ...o, kids });
const T = (text, cls = 't') => ({ t: 'T', cls, text });
function srcNode(d, id) {
  const sn = { id, t: d.t, w: 80, h: 20, sz: ['HUG', 'HUG'] };
  if (d.t === 'F') sn.lay = { d: d.d || 'H', p: [4, 8, 4, 8], g: 4, pa: 'S', ca: 'C' };
  if (d.bg) sn.paint = { bg: d.bg };
  if (d.text != null) { sn.runs = [{ t: d.text }]; sn.font = { ff: 'Inter', fs: '14px', fw: '400', fst: 'normal', lh: 20, ls: 'normal', c: INK, ta: 'start', td: 'none', tt: 'none' }; }
  const ir = { id, kind: d.t === 'T' ? 'text' : 'frame', tag: d.t === 'T' ? 'span' : 'div', cls: d.cls || '', paint: {}, ...(d.text != null ? { runs: [{ t: d.text }] } : {}), tok: d.t === 'T' ? { fontSize: '--size-body' } : {} };
  const xs = (d.kids || []).map((k, i) => srcNode(k, `${id}.${i}`));
  if (xs.length) { sn.kids = xs.map((x) => x.sn); ir.kids = xs.map((x) => x.ir); }
  return { sn, ir };
}
const scr = (id, ...kids) => {
  const { sn, ir } = srcNode(F('sc', { bg: BG, d: 'V' }, ...kids), 'n');
  sn.w = 320; sn.h = 600; sn.sz = ['FIXED', 'HUG'];
  return { screen: { id, name: id, tree: ir }, spec: sn };
};
const row = (text) => F('row', { bg: BG }, T(text));
const SCREENS = () => [scr('s3', F('head', { bg: BG }, T('Title'), F('btn', { bg: BG }, T('Go'))), F('list', { bg: BG, d: 'V' }, row('A'), row('B'), row('C')))];
const AsyncFunction = (async () => {}).constructor;
const runCode = (code, fig) => new AsyncFunction('figma', code)(fig);
const rj = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'));
const NS = 'vuongdesign';

async function built({ approveAll = true, screens = SCREENS } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'vd-export-')), ds = join(d, 'ds');
  mkdirSync(ds);
  const src = screens();
  writeFileSync(join(ds, 'ir.json'), JSON.stringify({ file: 'f.html', root: '.sc', widen: null, screens: src.map((s) => ({ id: s.screen.id, name: 'Fake screen', W: [320, 420], svgDefs: {}, tree: s.screen.tree })) }));
  for (const s of src) writeFileSync(join(ds, `spec-norm-${s.screen.id}.json`), JSON.stringify(s.spec));
  writeFileSync(join(ds, 'tokens.json'), JSON.stringify({ primitive: { color: { c01: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' } } } }, role: { 'size-body': { $type: 'dimension', $value: { alias: 'primitive.color.c01' }, $extensions: { 'vuong-design': { var: '--size-body' } } } } }));
  writeFileSync(join(ds, 'token-map.json'), '{}');
  const h = { d, ds, out: join(d, 'out'), F: join(d, 'out', 'figma'), ids: join(ds, 'ids'), fig: makeFakeFigma(), src };
  assert.equal(await figma(['plan', '--ds', ds, '--out', h.out, '--no-components'], { log: () => {} }), 0);
  await sendAll(h);
  idsAgain(h, { approveAll, hand: false });
  return h;
}
async function sendAll(h) {
  const st = rj(h.F, 'state.json'), lines = [];
  for (const k of st.run.send) {
    const r = await runCode(readFileSync(join(h.F, st.batches[k].file), 'utf8'), h.fig);
    const p = join(h.d, `${k}-${Math.random()}.json`);
    writeFileSync(p, JSON.stringify(r));
    assert.equal(await figma(['ingest', '--out', h.out, '--result', p], { log: (m) => lines.push(m) }), 0, lines.join('\n'));
  }
}
const plan = async (h) => { const lines = []; assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], { log: (m) => lines.push(m) }), 0, lines.join('\n')); };
async function scanRun(h) {
  assert.equal(await figma(['scan', '--out', h.out, '--ids', h.ids], { log: () => {} }), 0);
  const st = rj(h.F, 'state.json');
  for (const [k, j] of Object.entries(st.scanJobs || {})) {
    if (j.status === 'done') continue;
    const r = await runCode(readFileSync(join(h.F, j.file), 'utf8'), h.fig);
    const p = join(h.d, `${k}-${Math.random()}.json`);
    writeFileSync(p, JSON.stringify(r));
    assert.equal(await figma(['ingest-scan', '--out', h.out, '--result', p, '--ids', h.ids], { log: () => {} }), 0);
  }
}
function idsAgain(h, { approveAll = false, hand = true } = {}) {
  const r = runIds({ ir: { screens: h.src.map((s) => s.screen) }, components: null, dir: h.ids, hand: hand ? readHandFiles(h.out) : null });
  const L = r.ledger;
  if (approveAll) { for (const k of Object.keys(L.screens)) L.screens[k] = approve(L.screens[k]); L.components = approveComponents(L.components); }
  writeLedger(h.ids, L);
}
const all = (n, out = []) => { out.push(n); for (const k of n.children || []) all(k, out); return out; };
const vidNodes = (fig, vid) => fig.root.children.flatMap((p) => all(p)).filter((n) => n.getSharedPluginData(NS, 'vid') === vid && n.getSharedPluginData(NS, 'vi') === '');
const noPw = async () => { throw new SetupError('Playwright not found (test)', 'hint'); };
async function exportRun(h, deps = {}) {
  const lines = [];
  const code = await exportMain(['--out', h.out, '--ids', h.ids], { log: (m) => lines.push(m), now: () => NOW, launchBrowser: noPw, ...deps });
  return { code, lines };
}

test('export refuses while IDs wait for approval, names answer.mjs --ids; one line, exit 1, nothing written', async () => {
  const h = await built({ approveAll: false });
  const { code, lines } = await exportRun(h);
  assert.equal(code, 1);
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /proposed/);
  assert.match(lines[0], /answer\.mjs --ids/);
  assert.ok(!existsSync(join(h.F, 'export', 'design-data.json')));
});

test('export refuses while the official IDs are not written to Figma (ids batch planned, not sent): names the ids batch', async () => {
  const h = await built();
  let r = await exportRun(h);
  assert.equal(r.code, 1);
  assert.equal(r.lines.length, 1);
  assert.match(r.lines[0], /figma\.mjs plan/, r.lines[0]);
  await plan(h);
  r = await exportRun(h);
  assert.equal(r.code, 1);
  assert.equal(r.lines.length, 1);
  assert.match(r.lines[0], /ids-01/, r.lines[0]);
});

test('export: after the ids batch, design-data.json (schema-valid, build source, Figma ids of the readback); images skipped without Playwright', async () => {
  const h = await built();
  await plan(h);
  await sendAll(h);
  const { code, lines } = await exportRun(h);
  assert.equal(code, 0, lines.join('\n'));
  assert.ok(lines.length <= 15);
  assert.ok(lines.some((l) => /images: skipped/.test(l) && /Playwright/.test(l)), lines.join('\n'));
  const d = rj(h.F, 'export', 'design-data.json');
  assert.deepEqual(checkSchema(SCHEMA, d), []);
  assert.deepEqual(checkRefs(d), []);
  assert.equal(d.generatedAt, NOW);
  const s = d.screens[0];
  assert.deepEqual([s.code, s.source, s.name], ['s3', 'build', 'Fake screen']);
  const L = readLedger(h.ids).screens.s3;
  for (const e of L.nodes) {
    const n = byId(s, e.id);
    assert.ok(n, e.id);
    assert.equal(n.figma, e.figma, `${e.id}: the Figma id written by the ids batch`);
    assert.equal(vidNodes(h.fig, e.id)[0].id, n.figma);
  }
  assert.ok(s.nodes.filter((n) => n.kind === 'text').every((n) => n.tokens.text && n.tokens.text[0] === '--size-body'));
  assert.ok(s.loops.length >= 1 && s.loops[0].copies.length === 2);
  assert.equal(s.image, undefined, 'no image without Playwright');
});

test('export after hand edits in Figma: a scan not yet through the ids step is refused (ids.mjs); approved and written, the screen comes from the scan', async () => {
  const h = await built();
  await plan(h);
  await sendAll(h);
  await scanRun(h);
  const head = vidNodes(h.fig, 's3-HE')[0];
  const f = h.fig.createFrame(); f.name = 'note';
  head.appendChild(f);
  await scanRun(h);
  let r = await exportRun(h);
  assert.equal(r.code, 1);
  assert.equal(r.lines.length, 1);
  assert.match(r.lines[0], /ids\.mjs/, r.lines[0]);
  idsAgain(h);
  r = await exportRun(h);
  assert.equal(r.code, 1);
  assert.match(r.lines[0], /answer\.mjs --ids/, r.lines[0]);
  idsAgain(h, { approveAll: true });
  await plan(h);
  await sendAll(h);
  r = await exportRun(h);
  assert.equal(r.code, 0, r.lines.join('\n'));
  const d = rj(h.F, 'export', 'design-data.json');
  assert.deepEqual(checkSchema(SCHEMA, d), []);
  assert.deepEqual(checkRefs(d), []);
  const s = d.screens[0];
  assert.equal(s.source, 'scan');
  const added = s.nodes.find((n) => n.figma === f.id);
  assert.ok(added, 'the node added by hand is exported');
  assert.equal(added.origin, 'figma');
  assert.equal(added.parent, 's3-HE');
  assert.equal('tokens' in added || 'cmp' in added, false);
  // a shot taken, then a scan planned but not ingested: the screen with nodes added by hand is warned about
  writeFileSync(join(h.F, 'shot-s3.png'), Buffer.from('png'));
  r = await exportRun(h, { launchBrowser: async () => ({ close: async () => {} }), numberedShot: async (b, png) => ({ png, split: false, ok: true, items: [], parts: [] }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => /not scanned/.test(l)), r.lines.join('\n'));
  assert.equal(await figma(['scan', '--out', h.out, '--ids', h.ids, '--all'], { log: () => {} }), 0);
  r = await exportRun(h, { launchBrowser: async () => ({ close: async () => {} }), numberedShot: async (b, png) => ({ png, split: false, ok: true, items: [], parts: [] }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /warning: 1 screen edited by hand not scanned since the shot or the build \(s3\)/.test(l)), r.lines.join('\n'));
});

test('export writes the numbered screen image from shot-<screen>.png', { skip: PW_SKIP }, async () => {
  const h = await built();
  await plan(h);
  await sendAll(h);
  const browser = await launchBrowser();
  try { writeFileSync(join(h.F, 'shot-s3.png'), await blankPng(browser, 640, 400)); } finally { await browser.close(); }
  const { code, lines } = await exportRun(h, { launchBrowser });
  assert.equal(code, 0, lines.join('\n'));
  assert.ok(lines.some((l) => /images: 1 written/.test(l)), lines.join('\n'));
  const d = rj(h.F, 'export', 'design-data.json');
  assert.equal(d.screens[0].image, 's3.png');
  assert.ok(existsSync(join(h.F, 'export', 's3.png')));
  assert.deepEqual(pngWH(readFileSync(join(h.F, 'export', 's3.png'))), [640, 400]);
  assert.deepEqual(readdirSync(join(h.F, 'export')).sort(), ['design-data.json', 's3.png', 'tokens.json']);
});

test('export: design-data.json is written before the images (a failing image step keeps it); crowded section images are reported on stdout and in imagesCrowded; a screen never edited by hand is not warned about its scan', async () => {
  const h = await built();
  await plan(h);
  await sendAll(h);
  writeFileSync(join(h.F, 'shot-s3.png'), Buffer.from('not drawn by the fake'));
  const fakeBrowser = async () => ({ close: async () => {} });
  const crowded = async (b, png) => ({ png, split: true, ok: false, items: [], parts: [{ section: 'HE', tile: null, png, ok: true }, { section: 'LI', tile: 1, png, ok: true }, { section: 'LI', tile: 2, png, ok: false }] });
  const { code, lines } = await exportRun(h, { launchBrowser: fakeBrowser, numberedShot: crowded });
  assert.equal(code, 0, lines.join('\n'));
  assert.ok(lines.length <= 15);
  assert.ok(lines.some((l) => /warning: labels still overlap in 1 image \(s3\.LI\.2\.png/.test(l)), lines.join('\n'));
  assert.ok(!lines.some((l) => /not scanned/.test(l)), `s3 has no scan but was never edited by hand: no warning\n${lines.join('\n')}`);
  const d = rj(h.F, 'export', 'design-data.json');
  assert.deepEqual(checkSchema(SCHEMA, d), []);
  assert.deepEqual([d.screens[0].image, d.screens[0].images, d.screens[0].imagesCrowded], ['s3.png', ['s3.HE.png', 's3.LI.1.png', 's3.LI.2.png'], ['s3.LI.2.png']]);
  for (const f of ['s3.png', ...d.screens[0].images]) assert.ok(existsSync(join(h.F, 'export', f)), f);
  // the image step fails (not a setup error): design-data.json of this run is there
  await assert.rejects(exportRun(h, { launchBrowser: fakeBrowser, numberedShot: async () => { throw new Error('canvas lost'); } }), /canvas lost/);
  const d2 = rj(h.F, 'export', 'design-data.json');
  assert.deepEqual(checkSchema(SCHEMA, d2), []);
  assert.equal(d2.screens[0].image, undefined);
});

test('export: screens A and A-2 keep their own images; the previous export\'s images are removed, none named with a screen prefix', { skip: PW_SKIP }, async () => {
  const two = () => [scr('A', F('head', { bg: BG }, T('Title'))), scr('A-2', F('head', { bg: BG }, T('Other')))];
  const h = await built({ screens: two });
  await plan(h);
  await sendAll(h);
  const browser = await launchBrowser();
  try { for (const s of ['A', 'A-2']) writeFileSync(join(h.F, `shot-${s}.png`), await blankPng(browser, 640, 400)); } finally { await browser.close(); }
  mkdirSync(join(h.F, 'export'), { recursive: true });
  writeFileSync(join(h.F, 'export', 'A.HE.png'), 'old');
  for (let k = 0; k < 2; k++) {
    const { code, lines } = await exportRun(h, { launchBrowser });
    assert.equal(code, 0, lines.join('\n'));
    const d = rj(h.F, 'export', 'design-data.json');
    assert.deepEqual(d.screens.map((s) => s.image), ['A.png', 'A-2.png']);
    assert.deepEqual(readdirSync(join(h.F, 'export')).sort(), ['A-2.png', 'A.png', 'design-data.json', 'tokens.json'], 'both images, the old section image gone');
  }
});

// ---- plan 11 Task 3: variables must resolve in tokens.json; tokens.json ships in export/ ----
const readyBuilt = async () => { const h = await built(); await plan(h); await sendAll(h); return h; };
const usedVars = async (h) => { rmSync(join(h.ds, 'tokens.json')); const r = await exportRun(h); assert.equal(r.code, 0, r.lines.join("\n")); const v = [...new Set(rj(h.F, 'export', 'design-data.json').screens.flatMap((s) => s.nodes.flatMap((n) => Object.values(n.tokens || {}).flat())))]; rmSync(join(h.F, 'export'), { recursive: true }); return v; };
const roleTokens = (vars) => ({ role: Object.fromEntries(vars.map((v) => [v.slice(2), { $type: 'color', $value: 'x', $extensions: { 'vuong-design': { var: v } } }])) });

test('export refuses when a node uses a variable tokens.json does not have', async () => {
  const h = await readyBuilt();
  const vars = await usedVars(h);
  assert.ok(vars.length > 0);
  writeFileSync(join(h.ds, 'tokens.json'), JSON.stringify(roleTokens(vars.slice(1))));
  const { code, lines } = await exportRun(h);
  assert.equal(code, 1, lines.join('\n'));
  assert.equal(lines.length, 1);
  assert.match(lines[0], new RegExp(`^export: not ready: 1 CSS variable not in tokens\\.json: ${vars[0]} \\(\\d+ nodes?\\): run node core/ds\\.mjs`), lines[0]);
  assert.ok(!existsSync(join(h.F, 'export', 'design-data.json')));
});

test('export names at most 6 missing variables, then ...', async () => {
  const h = await readyBuilt();
  const vars = await usedVars(h);
  assert.equal(vars.length, 1);
  // 8 variables on the nodes: the fixture IR gets 7 more `tok` entries on its text nodes
  const ir = rj(h.ds, 'ir.json');
  const walk2 = (n, f) => { f(n); for (const k of n.kids || []) walk2(k, f); };
  walk2(ir.screens[0].tree, (n) => { if (n.kind === 'text') n.tok = { ...n.tok, color: '--c1', bg: '--c2', radius: '--c3', shadow: '--c4', gap: '--c5', paddingL: '--c6', borderB: '--c7' }; });
  writeFileSync(join(h.ds, 'ir.json'), JSON.stringify(ir));
  writeFileSync(join(h.ds, 'tokens.json'), JSON.stringify({ primitive: {} }));
  const { code, lines } = await exportRun(h);
  assert.equal(code, 1, lines.join('\n'));
  assert.match(lines[0], /^export: not ready: 8 CSS variables not in tokens\.json: .*, \.\.\.: run node core\/ds\.mjs/, lines[0]);
  assert.equal((lines[0].match(/--[a-z0-9-]+ \(/g) || []).length, 6);
});

test('export copies tokens.json next to design-data.json and points ds.file at it', async () => {
  const h = await readyBuilt();
  const vars = await usedVars(h);
  writeFileSync(join(h.ds, 'tokens.json'), JSON.stringify(roleTokens(vars)));
  const { code, lines } = await exportRun(h);
  assert.equal(code, 0, lines.join('\n'));
  const d = rj(h.F, 'export', 'design-data.json');
  assert.equal(d.ds.file, 'tokens.json');
  assert.deepEqual(readFileSync(join(h.F, 'export', 'tokens.json')), readFileSync(join(h.ds, 'tokens.json')));
  assert.match(d.ds.hash, /^[0-9a-f]{16}$/);
});

test('no tokens.json: export writes design-data without ds and does not refuse', async () => {
  const h = await readyBuilt();
  rmSync(join(h.ds, 'tokens.json'));
  const { code, lines } = await exportRun(h);
  assert.equal(code, 0, lines.join('\n'));
  assert.ok(!('ds' in rj(h.F, 'export', 'design-data.json')));
  assert.ok(!existsSync(join(h.F, 'export', 'tokens.json')));
});

test('export writes copies[k].tol for an entry on a list copy, nothing on the template, and the schema accepts it', async () => {
  const h = await readyBuilt();
  const ir = rj(h.ds, 'ir.json'), tree = ir.screens[0].tree;
  const led = readLedger(h.ids), L = led.screens[Object.keys(led.screens)[0]];
  const tpl = L.nodes.find((n) => n.status === 'official' && (n.copies || []).some((c) => c.node));
  assert.ok(tpl, 'fixture has a list template with copies');
  const cp = tpl.copies.find((c) => c.node);
  const al = join(h.d, 'allow-copy.json');
  writeFileSync(al, JSON.stringify([{ file: ir.file, screen: String(ir.screens[0].id), node: cp.node, width: 'A', kind: 'approval', stage: 'figma', approved: true, why: ['w'], delta: [0, 1.5, -2, 0], fingerprint: fingerprint(tree, cp.node), reason: 'r' }]));
  const lines = [];
  assert.equal(await exportMain(['--out', h.out, '--ids', h.ids, '--allowlist', al], { log: (m) => lines.push(m), now: () => NOW, launchBrowser: noPw }), 0, lines.join('\n'));
  const data = rj(h.F, 'export', 'design-data.json');
  assert.deepEqual(checkSchema(SCHEMA, data), []);
  const x = data.screens[0].nodes.find((n) => n.id === tpl.id);
  assert.deepEqual(x.copies.find((c) => c.i === String(cp.i)).tol, [0, 1.5, 2, 0]);
  assert.equal(x.copies.filter((c) => c.tol).length, 1);
  assert.equal(x.tol, undefined);
  assert.ok(data.screens[0].loops.every((l) => l.copies.every((c) => c.tol === undefined)));
});

test('export writes node.tol from approved figma-stage allowlist entries (--allowlist) and the schema accepts it', async () => {
  const h = await readyBuilt();
  const ir = rj(h.ds, 'ir.json'), tree = ir.screens[0].tree;
  const led = readLedger(h.ids), L = led.screens[Object.keys(led.screens)[0]];
  const pick = L.nodes.find((n) => n.status === 'official' && n.node && n.node !== tree.id);
  const al = join(h.d, 'allow.json');
  const entry = (o) => ({ file: ir.file, screen: String(ir.screens[0].id), node: pick.node, width: 'A', kind: 'approval', stage: 'figma', approved: true, why: ['w'], delta: [-3.13, 0, 1.94, 0], fingerprint: fingerprint(tree, pick.node), reason: 'r', ...o });
  writeFileSync(al, JSON.stringify([entry(), entry({ stage: 'ds', delta: [9, 9, 9, 9] })]));
  const lines = [];
  assert.equal(await exportMain(['--out', h.out, '--ids', h.ids, '--allowlist', al], { log: (m) => lines.push(m), now: () => NOW, launchBrowser: noPw }), 0, lines.join('\n'));
  const data = rj(h.F, 'export', 'design-data.json');
  assert.deepEqual(checkSchema(SCHEMA, data), []);
  const nodes = data.screens[0].nodes;
  assert.deepEqual(nodes.find((n) => n.id === pick.id).tol, [3.13, 0, 1.94, 0]);
  assert.equal(nodes.filter((n) => n.tol).length, 1);
  assert.equal(await exportMain(['--out', h.out, '--ids', h.ids], { log: () => {}, now: () => NOW, launchBrowser: noPw }), 0);
  assert.ok(rj(h.F, 'export', 'design-data.json').screens[0].nodes.every((n) => n.tol === undefined));
});

// ---- plan 11 final fix wave ----
test('variables the ds saw on dropped uses (padding 0, radius 50%, a 0-width border colour) are untokenised: export does not refuse; a variable seen nowhere still refuses', async () => {
  const h = await readyBuilt();
  const TOK = { paddingT: '--space-0', radius: '--round', borderB: '--line-c' };
  const ir = rj(h.ds, 'ir.json');
  const head = ir.screens[0].tree.kids[0];
  head.tok = { ...head.tok, ...TOK };
  writeFileSync(join(h.ds, 'ir.json'), JSON.stringify(ir));
  const used = await usedVars(h);
  for (const v of Object.values(TOK)) assert.ok(used.includes(v), `${v} on an exported node (${used})`);
  // the ds inputs: the same screen, its modelled spec with those dropped uses
  const src = clone(h.src);
  const sc = src[0];
  sc.screen.vars = { '--space-0': { value: '0px', uses: 1 }, '--round': { value: '50%', uses: 1 }, '--line-c': { value: 'rgb(1, 2, 3)', uses: 1 }, '--size-body': { value: '14px', uses: 1 } };
  sc.screen.tree.kids[0].tok = { ...sc.screen.tree.kids[0].tok, ...TOK };
  const hs = sc.spec.kids[0];
  hs.lay = { ...hs.lay, p: [0, 8, 4, 8] };
  hs.paint = { ...hs.paint, radius: ['50%', '50%', '50%', '50%'], border: [null, null, { w: 0, style: 'none', color: 'rgb(1, 2, 3)' }, null] };
  writeFileSync(join(h.ds, 'tokens.json'), JSON.stringify(buildTokens(inventory([sc])).tokens));
  const { code, lines } = await exportRun(h);
  assert.equal(code, 0, lines.join('\n'));
  const un = rj(h.F, 'export', 'tokens.json').$extensions['vuong-design'].untokenised;
  assert.deepEqual(un, { '--line-c': { value: 'rgb(1, 2, 3)', reason: 'zero-width-border' }, '--round': { value: '50%', reason: 'unparsed' }, '--space-0': { value: '0px', reason: 'zero' } });
  // a variable the inventory never saw (ir.json changed after ds): refused as before
  head.tok.bg = '--nowhere';
  writeFileSync(join(h.ds, 'ir.json'), JSON.stringify(ir));
  const r = await exportRun(h);
  assert.equal(r.code, 1, r.lines.join('\n'));
  assert.match(r.lines[0], /^export: not ready: 1 CSS variable not in tokens\.json: --nowhere \(1 node\): run node core\/ds\.mjs/, r.lines[0]);
});

test('--allowlist that does not exist or is not valid JSON: one usage line, exit 2, no stack trace', async () => {
  const h = await readyBuilt();
  const bad = join(h.d, 'broken-allow.json');
  writeFileSync(bad, '{ not json');
  for (const [p, re] of [[join(h.d, 'missing-allow.json'), /missing-allow\.json: .*ENOENT/], [bad, /broken-allow\.json: .*JSON/]]) {
    const lines = [];
    let code;
    try { code = await exportMain(['--out', h.out, '--ids', h.ids, '--allowlist', p], { log: (m) => lines.push(m), now: () => NOW, launchBrowser: noPw }); } catch (e) { assert.fail(`threw: ${e.stack}`); }
    assert.equal(code, 2, lines.join('\n'));
    assert.match(lines.join('\n'), re);
    assert.ok(!/\n\s+at /.test(lines.join('\n')), lines.join('\n'));
  }
});

test('export without tokens.json removes the export/tokens.json of an earlier export', async () => {
  const h = await readyBuilt();
  assert.equal((await exportRun(h)).code, 0);
  assert.ok(existsSync(join(h.F, 'export', 'tokens.json')));
  rmSync(join(h.ds, 'tokens.json'));
  const { code, lines } = await exportRun(h);
  assert.equal(code, 0, lines.join('\n'));
  assert.ok(!('ds' in rj(h.F, 'export', 'design-data.json')));
  assert.ok(!existsSync(join(h.F, 'export', 'tokens.json')), 'the old tokens.json is gone');
});

test('export: component src written with shared; absent without; schema accepts both', () => {
  const { ir, ledger, decoded } = fixture();
  const base = { ledger, decoded, scans: {}, ir, project: 'XYZ01', generatedAt: NOW, cmpFigma: {} };
  const none = designData({ ...base, components: { components: [{ name: 'card' }] } });
  assert.deepEqual(Object.keys(none.components[0]), ['id', 'key', 'nodes', 'figma']);
  const d = designData({ ...base, components: { components: [{ name: 'card', src: 'shared' }] } });
  assert.deepEqual(Object.keys(d.components[0]), ['id', 'key', 'nodes', 'figma', 'src']);
  assert.equal(d.components[0].src, 'shared');
  assert.deepEqual(checkSchema(loadSchema('design-data'), d), []);
  const p = designData({ ...base, components: { components: [{ name: 'card', src: 'A2' }] } });
  assert.deepEqual(checkSchema(loadSchema('design-data'), p), []);
  const bad = clone(d); bad.components[0].src = 'a b';
  assert.ok(checkSchema(loadSchema('design-data'), bad).length > 0);
});
