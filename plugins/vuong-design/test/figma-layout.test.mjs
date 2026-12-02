// Screens page layout (core/figma-layout.mjs): screens grouped into Mobile / Desktop sections, one section per module,
// on the fake Figma; the screen runtime finds and rebuilds a screen inside its section.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { screenGroup, layoutPlan, layoutCode, LAYOUT } from '../core/figma-layout.mjs';
import { encodeScreen, planBatches, newTables } from '../core/figma-encode.mjs';
import { makeFakeFigma } from './fake-figma.mjs';

const RUNTIME = readFileSync(new URL('../core/figma-runtime.js', import.meta.url), 'utf8');
const AsyncFunction = (async () => {}).constructor;
const run = (code, figma) => new AsyncFunction('figma', code)(figma);
const NS = 'vuongdesign';
const page = (fig, name = 'Screens') => fig.root.children.find((p) => p.name === name);
const sections = (p) => (p.children || []).filter((c) => c.type === 'SECTION');

// a plain frame as the runtime leaves a built screen: plugin data screen + file, on the page
function frameOf(fig, screen, w, h, file = 'f.html') {
  let pg = page(fig);
  if (!pg) { pg = fig.createPage(); pg.name = 'Screens'; }
  const f = fig.createFrame();
  pg.appendChild(f);
  f.resize(w, h); f.name = screen;
  f.setSharedPluginData(NS, 'screen', screen); f.setSharedPluginData(NS, 'file', file);
  return f;
}
const SCREENS = [
  { screen: 'AUTH-01-M', W: [390, 510], h: 800 }, { screen: 'AUTH-01-D', W: [1440, 1560], h: 900 },
  { screen: 'AUTH-02-M', W: [390, 510], h: 700 }, { screen: 'PLC-01-M', W: [390, 510], h: 1200 },
  { screen: 'PLC-01-D', W: [1440, 1560], h: 1000 },
];
const build = () => {
  const fig = makeFakeFigma();
  const fr = Object.fromEntries(SCREENS.map((s) => [s.screen, frameOf(fig, s.screen, s.W[0], s.h)]));
  return { fig, fr };
};

test('screenGroup / layoutPlan: module = code up to the first "-", -M / -D or the width says the area; HTML order kept', () => {
  assert.deepEqual(screenGroup('AUTH-01E-M'), { area: 'Mobile', group: 'AUTH' });
  assert.deepEqual(screenGroup('plc-02-d'), { area: 'Desktop', group: 'plc' });
  assert.deepEqual(screenGroup('home', [390, 510]), { area: 'Mobile', group: 'home' });
  assert.deepEqual(screenGroup('home', [1440, 1560]), { area: 'Desktop', group: 'home' });
  assert.deepEqual(screenGroup('MAP-01', [767, 887]), { area: 'Mobile', group: 'MAP' });
  assert.deepEqual(layoutPlan(SCREENS), [
    ['Mobile', [['AUTH', ['AUTH-01-M', 'AUTH-02-M']], ['PLC', ['PLC-01-M']]]],
    ['Desktop', [['AUTH', ['AUTH-01-D']], ['PLC', ['PLC-01-D']]]],
  ]);
  assert.deepEqual(layoutPlan(SCREENS.filter((s) => s.screen.endsWith('-D'))).map((a) => a[0]), ['Desktop'], 'an empty area is left out');
});

test('layout: Mobile above Desktop, one section per module, its screens in a row; nothing overlaps', async () => {
  const { fig, fr } = build();
  const r = await run(layoutCode(SCREENS, { file: 'f.html' }), fig);
  assert.deepEqual(r, { layout: 1, moved: 5, missing: [], sections: 6 });
  // only desktop screens built: no Mobile section at all
  const f2 = makeFakeFigma();
  for (const s of SCREENS.filter((x) => x.screen.endsWith('-D'))) frameOf(f2, s.screen, s.W[0], s.h);
  const r2 = await run(layoutCode(SCREENS, { file: 'f.html' }), f2);
  assert.deepEqual([r2.moved, r2.missing, sections(page(f2)).map((s) => s.name)], [2, ['AUTH-01-M', 'AUTH-02-M', 'PLC-01-M'], ['Desktop']]);
  const pg = page(fig);
  assert.deepEqual(sections(pg).map((s) => s.name), ['Mobile', 'Desktop']);
  const [M, Dk] = sections(pg);
  assert.deepEqual(sections(M).map((s) => [s.name, s.children.map((c) => c.name)]), [['AUTH', ['AUTH-01-M', 'AUTH-02-M']], ['PLC', ['PLC-01-M']]]);
  assert.deepEqual(sections(Dk).map((s) => [s.name, s.children.map((c) => c.name)]), [['AUTH', ['AUTH-01-D']], ['PLC', ['PLC-01-D']]]);
  assert.ok(Dk.y >= M.y + M.height, 'Desktop below Mobile');
  const auth = sections(M)[0];
  assert.deepEqual([fr['AUTH-01-M'].x, fr['AUTH-02-M'].x], [LAYOUT.pad, LAYOUT.pad + 390 + LAYOUT.gap]);
  assert.equal(fr['AUTH-01-M'].y, LAYOUT.title);
  assert.ok(auth.height >= LAYOUT.title + 800 + LAYOUT.pad && auth.width >= LAYOUT.pad + 390 * 2 + LAYOUT.gap + LAYOUT.pad);
  const plc = sections(M)[1];
  assert.ok(plc.y >= auth.y + auth.height, 'modules stacked');
  // every box inside its parent
  for (const s of [M, Dk, ...sections(M), ...sections(Dk)]) for (const c of s.children) {
    assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.width <= s.width && c.y + c.height <= s.height, `${c.name} in ${s.name}`);
  }
});

test('layout: run again (or after a section is renamed / moved by hand): the same sections, no duplicates; a frame of another file and a hand-made frame stay; a screen not built is missing', async () => {
  const { fig, fr } = build();
  const other = frameOf(fig, 'AUTH-01-M', 390, 800, 'other.html');
  const hand = fig.createFrame(); page(fig).appendChild(hand); hand.name = 'notes'; hand.x = -500;
  await run(layoutCode(SCREENS, { file: 'f.html' }), fig);
  const pg = page(fig);
  sections(pg)[0].name = 'Mobile screens';
  sections(sections(pg)[0])[0].name = 'Login';
  const r = await run(layoutCode([...SCREENS, { screen: 'SET-01-M', W: [390, 510] }], { file: 'f.html' }), fig);
  // SET-01-M is not built: missing, and its module gets no section
  assert.deepEqual([r.moved, r.missing, r.sections], [5, ['SET-01-M'], 6]);
  assert.deepEqual(sections(pg).map((s) => s.name), ['Mobile screens', 'Desktop']);
  assert.deepEqual(sections(sections(pg)[0]).map((s) => s.name), ['Login', 'PLC']);
  assert.equal(other.parent, pg, 'a frame of another file stays on the page');
  assert.deepEqual([hand.parent, hand.x], [pg, -500], 'a hand-made frame stays');
  assert.equal(fr['AUTH-01-M'].parent.name, 'Login');
});

test('layout: a module gone from the plan leaves no empty section; a frame moved out by hand comes back', async () => {
  const { fig, fr } = build();
  await run(layoutCode(SCREENS, { file: 'f.html' }), fig);
  const pg = page(fig);
  pg.appendChild(fr['PLC-01-M']);
  const r = await run(layoutCode(SCREENS.filter((s) => s.screen !== 'PLC-01-D'), { file: 'f.html' }), fig);
  assert.equal(r.moved, 4);
  assert.equal(fr['PLC-01-M'].parent.name, 'PLC');
  // PLC-01-D still exists (not in the plan any more): its section keeps it
  assert.deepEqual(sections(sections(pg)[1]).map((s) => [s.name, s.children.length]), [['AUTH', 1], ['PLC', 1]]);
  fr['PLC-01-D'].remove();
  await run(layoutCode(SCREENS.filter((s) => s.screen !== 'PLC-01-D'), { file: 'f.html' }), fig);
  assert.deepEqual(sections(sections(pg)[1]).map((s) => s.name), ['AUTH'], 'the empty PLC section goes');
});

test('layout: no such page: nothing moved, every screen missing, an error', async () => {
  const fig = makeFakeFigma();
  const r = await run(layoutCode(SCREENS.slice(0, 2), { page: 'Nope', file: 'f.html' }), fig);
  assert.deepEqual([r.moved, r.missing, r.error], [0, ['AUTH-01-M', 'AUTH-01-D'], 'no page Nope']);
});

// ---- the screen runtime with sections ----
const spec = () => ({
  id: 'n', t: 'F', w: 304, h: 200, sz: ['FIXED', 'FIXED'], lay: { d: 'V', p: [8, 8, 8, 8], g: 4, pa: 'S', ca: 'S' }, paint: { bg: 'rgb(251, 248, 242)' },
  kids: [{ id: 'n.0', t: 'F', w: 288, h: 40, sz: ['FILL', 'FIXED'], paint: { bg: 'rgb(201, 104, 63)' } }],
});
const batchFor = (screens, force) => {
  const tables = newTables([]);
  const encs = screens.map((s) => encodeScreen(spec(), { screen: s, file: 'f.html', W: [304, 424], map: {}, svgDefs: {}, tables }));
  return planBatches(encs, { runtime: RUNTIME, ...(force ? { force } : {}) })[0].code;
};

test('runtime: a screen in a section is found (kept when edited, no duplicate) and rebuilt in its place in the section', async () => {
  const fig = makeFakeFigma();
  const r1 = await run(batchFor(['A-01-M', 'A-02-M']), fig);
  assert.deepEqual(r1.screens.map((s) => s.errors), [[], []]);
  await run(layoutCode([{ screen: 'A-01-M' }, { screen: 'A-02-M' }], { file: 'f.html' }), fig);
  const S = sections(sections(page(fig))[0])[0];
  const before = S.children.map((c) => [c.name, c.id, c.x, c.y]);
  // unchanged data, not edited: rebuilt, the new frame where the old one was, in the section
  const r2 = await run(batchFor(['A-01-M', 'A-02-M'], ['A-01-M', 'A-02-M']), fig);
  assert.deepEqual(r2.screens.map((s) => [s.edited, s.errors]), [[undefined, []], [undefined, []]]);
  const after = S.children.map((c) => [c.name, c.id, c.x, c.y]);
  assert.deepEqual(after.map((a) => [a[0], a[2], a[3]]), before.map((b) => [b[0], b[2], b[3]]), 'same names, order and places');
  assert.ok(after.every((a, i) => a[1] !== before[i][1]), 'new frames');
  assert.equal(page(fig).children.filter((c) => c.type !== 'SECTION').length, 0, 'nothing left on the page');
  // moving a frame is no hand edit: the next build of the same data does not report it edited
  const r3 = await run(batchFor(['A-01-M']), fig);
  assert.notEqual(r3.screens[0].edited, true);
  // a hand edit inside a frame in a section: kept, reported edited, no second frame
  const f = S.children[0];
  f.children[0].resize(100, 40);
  const r4 = await run(batchFor(['A-01-M']), fig);
  assert.deepEqual([r4.screens[0].edited, r4.screens[0].root], [true, f.id]);
  assert.equal(S.children.filter((c) => c.name === 'A-01-M').length, 1);
});
