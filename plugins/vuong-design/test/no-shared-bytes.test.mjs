// plan 14 Task 1: golden bytes of a project WITHOUT `shared`. Every later task of plan 14 must keep a project without
// `shared` byte-identical to 0.11.1; the sha1 of its outputs are in fixtures/no-shared-golden.json.
//   VD_GOLDEN_WRITE=1 node --test test/no-shared-bytes.test.mjs   writes the golden file (only on code that is 0.11.1)
// The ds/cmp/ids part needs the browser (VD_PLAYWRIGHT_FROM) and skips without it; the other two parts always run.
// Nothing is excluded: ds.mjs / cmp.mjs / ids.mjs write no clock into the files hashed here (the `generated` stamp of
// cmp.mjs goes only into components.html, which is not hashed), and the fixed `generatedAt` of the export is NOW.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { planAll } from '../core/figma.mjs';
import { designData } from '../core/export.mjs';
import { runIds } from '../core/ids.mjs';
import { approve } from '../core/ids-ledger.mjs';

const GOLDEN = new URL('./fixtures/no-shared-golden.json', import.meta.url);
const WRITE = process.env.VD_GOLDEN_WRITE === '1';
const sha1 = (x) => createHash('sha1').update(x).digest('hex');
const gz = (f) => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/${f}`, import.meta.url))).toString('utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));
const golden = () => (existsSync(GOLDEN) ? JSON.parse(readFileSync(GOLDEN, 'utf8')) : {});
// writes a part of the golden file (keys sorted by construction), or compares it
function check(part, got) {
  if (WRITE) {
    const g = golden();
    g[part] = got;
    writeFileSync(GOLDEN, JSON.stringify(g, null, 2) + '\n');
    return;
  }
  const want = golden()[part];
  assert.ok(want, `golden part "${part}" is missing: run once with VD_GOLDEN_WRITE=1 on 0.11.1 code`);
  assert.deepEqual(got, want);
}

test('no shared: plan scripts of the sample screens are byte-equal to 0.11.1', () => {
  const sampleA = gz('figma-encode-sample-a.json.gz'), comps = gz('figma-cmp-sample-a.json.gz');
  const d = { ir: { file: sampleA.file }, tokens: sampleA.tokens, map: sampleA.map, screens: sampleA.screens, components: comps };
  const items = planAll(d, {});
  const got = {};
  for (const it of items) got[it.key] = sha1(it.code + (it.data === undefined ? '' : JSON.stringify(it.data)));
  assert.ok(Object.keys(got).some((k) => k.startsWith('cmp-')) && Object.keys(got).some((k) => k.startsWith('batch-')), Object.keys(got).join());
  check('plan', got);
});

const skipBrowser = process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';
const tmps = [];
after(() => { for (const d of tmps) rmSync(d, { recursive: true, force: true }); });

test('no shared: ds, cmp and ids outputs of ds-mini.html are byte-equal to 0.11.1', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const { main: dsMain } = await import('../core/ds.mjs');
  const { main: cmpMain } = await import('../core/cmp.mjs');
  const { main: idsMain } = await import('../core/ids.mjs');
  const browser = await launchBrowser();
  const base = mkdtempSync(join(tmpdir(), 'vd-golden-'));
  tmps.push(base);
  try {
    const out = join(base, 'ds');
    const fonts = ['Inter', 'Georgia'];
    const fm = { available: fonts, substitute: (f) => (fonts.includes(String(f).trim().replace(/^["']|["']$/g, '')) ? f : 'Georgia') };
    const html = new URL('./fixtures/ds-mini.html', import.meta.url).pathname;
    const lines = [];
    const log = (m) => lines.push(String(m));
    const c1 = await dsMain(['--html', html, '--root', '.scr', '--no-webfonts', '--out', out], { fontMap: fm, browser, log, err: log, cwd: base });
    assert.equal(c1, 0, lines.join('\n'));
    assert.equal(await cmpMain(['--ds', out], { log, err: log, cwd: base, generated: 'x' }), 0, lines.join('\n'));
    assert.equal(await idsMain(['--out', out], { log, err: log, cwd: base }), 0, lines.join('\n'));
    const files = ['tokens.json', 'names.json', 'tokens.css', 'token-map.json', 'normalisation.json', 'questions.json', 'components.json'];
    const got = {};
    for (const f of files) { assert.ok(existsSync(join(out, f)), f); got[f] = sha1(readFileSync(join(out, f))); }
    const ids = readdirSync(join(out, 'ids')).filter((f) => f.endsWith('.json')).sort();
    assert.ok(ids.length > 0);
    for (const f of ids) got[`ids/${f}`] = sha1(readFileSync(join(out, 'ids', f)));
    const g = Object.fromEntries(Object.entries(got).sort(([a], [b]) => (a < b ? -1 : 1)));
    // one golden part per step as the brief names them: ds (the first seven, ledger included), ids
    check('ds', Object.fromEntries(Object.entries(g).filter(([k]) => !k.startsWith('ids/') && k !== 'components.json')));
    check('cmp', { 'components.json': g['components.json'] });
    check('ids', Object.fromEntries(Object.entries(g).filter(([k]) => k.startsWith('ids/'))));
  } finally { await browser.close(); }
});

// the fixture the first designData test of export.test.mjs builds (copied: the test file does not export it)
const IR = JSON.parse(readFileSync(new URL('./fixtures/ids-screen.json', import.meta.url), 'utf8'));
const walk = (n, f) => { f(n); for (const k of n.kids || []) walk(k, f); };
test('no shared: export of the export test fixture is byte-equal to 0.11.1', () => {
  const ir = clone(IR);
  walk(ir.screens[0].tree, (n) => {
    if (n.id === 'n.1.0') n.tok = { color: '--ink', fontSize: '--size-title', fontFamily: '--font-sans', lineHeight: '--size-title-lh', paddingL: '--space-2', gap: '--space-2', radius: '--radius-md', shadow: '--shadow-pop', borderB: '--color-line', bg: '--color-bg' };
    if (n.id === 'n.1.0') n.runs = [{ t: 'Orders ' }, { t: 'today' }];
  });
  const r = runIds({ ir, components: null, dir: join(tmpdir(), 'vd-golden-export-none') });
  const L = approve(r.ledger.screens.ABC1002);
  for (const e of L.nodes) if (e.id === 'ABC1002-PA-02') e.cmp = { id: 'C-card', node: 'C-card' };
  const components = { v: 1, pending: [], components: [{ id: 'C-card', key: 'card', kind: 'card', screen: 'ABC1002', node: 'n.4', fp: '', next: 2, status: 'official', pending: [],
    nodes: [{ id: 'C-card-01', kind: 'text', status: 'official', parent: 'C-card', fp: '', node: 'n.4.0', name: 'title' }] }] };
  const N = {};
  let i = 0;
  walk(ir.screens[0].tree, (n) => { N[n.id] = { fid: `1:${100 + i}`, A: n.id === ir.screens[0].tree.id ? [0, 0, 300, 600] : [i, 2 * i, 40, 10], B: [i, 2 * i, 40, 10] }; i++; });
  const d = designData({ ledger: { screens: { ABC1002: L }, components }, decoded: { ABC1002: N }, scans: {}, components: null, ir, project: 'XYZ01', generatedAt: '2026-11-30T00:00:00.000Z', cmpFigma: { card: '5:1' } });
  check('export', { 'design-data.json': sha1(JSON.stringify(d)) });
});
