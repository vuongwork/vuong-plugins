import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shotSource, screenSize } from '../core/ids-shots.mjs';

const PNG = Buffer.from([0x89]);
const ir = { id: 'ABC1002', W: [360, 480], H: [800, 800], tree: { id: 'n', rA: [0, 0, 360, 800], kids: [
  { id: 'n.1', rA: [10, 20, 100, 30], kids: [] },
  { id: 'n.2', rA: [10, 60, 100, 30], kids: [] },
  { id: 'n.3', rA: [10, 100, 100, 30], kids: [] }] } };
const nodes = (extra = {}) => [
  { id: 'ABC1002-LI-L01', status: 'proposed', origin: 'html', node: 'n.1', figma: '1:1', copies: [{ i: 2, node: 'n.2', figma: '1:2' }, { i: 3, node: 'n.3', figma: '1:3' }], ...extra },
];
const ledger = (extra) => ({ screen: 'ABC1002', nodes: nodes(extra) });
const handScan = { screen: 'ABC1002', nodes: [['ABC1002-LI-L01', '', '1:1', null, [11, 21, 100, 30], '', 'FRAME', 0], ['ABC1002-LI-L01', '2', '1:2', null, [11, 61, 100, 30], '', 'FRAME', 1]], bare: [] };

function setup({ edited = false, shot = true, hand = null, handAge = 0, ds = true } = {}) {
  const d = mkdtempSync(join(tmpdir(), 'vd-shots-'));
  const F = join(d, 'out', 'figma'), dsDir = join(d, 'ds');
  mkdirSync(F, { recursive: true }); mkdirSync(dsDir);
  writeFileSync(join(F, 'state.json'), JSON.stringify({ screens: { ABC1002: { root: '1:0', status: 'built', ...(edited ? { edited: true } : {}) } } }));
  if (shot) { writeFileSync(join(F, 'shot-ABC1002.png'), PNG); utimesSync(join(F, 'shot-ABC1002.png'), 1000, 1000); }
  if (hand) { writeFileSync(join(F, 'hand-ABC1002.json'), JSON.stringify(hand)); utimesSync(join(F, 'hand-ABC1002.json'), 1000 + handAge, 1000 + handAge); }
  if (ds) writeFileSync(join(dsDir, 'screen-ABC1002.png'), PNG);
  return { d, dsDir, figmaOut: join(d, 'out') };
}
const run = (s, o = {}) => shotSource({ code: 'ABC1002', raw: 'ABC1002', dsDir: s.dsDir, figmaOut: s.figmaOut, ledger: ledger(), irScreen: ir, hand: null, ...o });

test('screenSize: array W / H use the first entry; bad values fall back', () => {
  assert.deepEqual(screenSize({ W: [360, 480], H: [800, 800] }), { w: 360, h: 800 });
  assert.deepEqual(screenSize({ W: 390, H: '844' }), { w: 390, h: 844 });
  assert.deepEqual(screenSize({}), { w: 1280, h: 800 });
});

test('figma: shot present and screen not edited -> Figma shot with IR boxes; copy boxes come from the copy node', () => {
  const s = setup();
  try {
    const r = run(s);
    assert.equal(r.source, 'figma'); assert.match(r.file, /shot-ABC1002\.png$/);
    assert.deepEqual([r.w, r.h], [360, 800]);
    assert.deepEqual(r.boxes['ABC1002-LI-L01'], [10, 20, 100, 30]);
    assert.deepEqual(r.boxes['ABC1002-LI-L01 [2]'], [10, 60, 100, 30]);
    assert.deepEqual(r.boxes['ABC1002-LI-L01 [3]'], [10, 100, 100, 30]);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('figma-scan: edited by hand with a scan not older than the shot -> scan boxes by vid / vi', () => {
  const s = setup({ edited: true, hand: handScan, handAge: 5 });
  try {
    const r = run(s, { hand: handScan });
    assert.equal(r.source, 'figma-scan');
    assert.deepEqual(r.boxes['ABC1002-LI-L01'], [11, 21, 100, 30]);
    assert.deepEqual(r.boxes['ABC1002-LI-L01 [2]'], [11, 61, 100, 30]);
    assert.equal(r.boxes['ABC1002-LI-L01 [3]'], undefined);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('figma-scan: a node with no ID in the scan (added by hand) gives no box keyed by an empty ID', () => {
  const hand = { ...handScan, nodes: [...handScan.nodes, ['', '', '1:9', null, [5, 5, 20, 20], '', 'FRAME', 2]] };
  const s = setup({ edited: true, hand, handAge: 5 });
  try {
    const r = run(s, { hand });
    assert.equal(r.source, 'figma-scan');
    assert.ok(!('' in r.boxes), JSON.stringify(Object.keys(r.boxes)));
    assert.deepEqual(Object.keys(r.boxes).sort(), ['ABC1002-LI-L01', 'ABC1002-LI-L01 [2]']);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('a node added by hand in the ledger counts as edited (as export.mjs)', () => {
  const s = setup({ hand: handScan, handAge: 5 });
  try {
    const l = ledger(); l.nodes.push({ id: 'ABC1002-LI-09', status: 'proposed', origin: 'figma', node: null, figma: '9:9', copies: [] });
    assert.equal(run(s, { ledger: l, hand: handScan }).source, 'figma-scan');
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('edited, but the scan is older than the shot (or missing) -> the ds image with IR boxes', () => {
  const s = setup({ edited: true, hand: handScan, handAge: -5 });
  try {
    const r = run(s, { hand: handScan });
    assert.equal(r.source, 'html'); assert.match(r.file, /screen-ABC1002\.png$/);
    assert.deepEqual(r.boxes['ABC1002-LI-L01'], [10, 20, 100, 30]);
    assert.equal(run(s, { hand: null }).source, 'html');
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('no Figma shot -> html; no image at all -> null with IR boxes', () => {
  const s = setup({ shot: false });
  try {
    assert.equal(run(s).source, 'html');
    assert.equal(run(s, { figmaOut: null }).source, 'html');
    const none = run(s, { dsDir: null, figmaOut: null });
    assert.deepEqual([none.source, none.file], [null, null]);
    assert.deepEqual(none.boxes['ABC1002-LI-L01'], [10, 20, 100, 30]);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});
