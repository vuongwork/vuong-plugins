import test from 'node:test';
import assert from 'node:assert/strict';
import { pagesPayload, pageStatsPayload, sampleStatsPayload, screensAsPages, checkResult, pickScreens, statsFromPages, pageNotes } from '../core/sample-figma.mjs';

const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
const run = (code, figma) => new AsyncFn('figma', code)(figma);

const text = (chars, over = {}) => ({
  type: 'TEXT', visible: true,
  fills: [], strokes: [],
  getStyledTextSegments: () => [{
    characters: chars, fontName: { family: 'Be Vietnam Pro', style: 'SemiBold' }, fontSize: 14,
    lineHeight: { unit: 'PIXELS', value: 20 }, letterSpacing: { unit: 'PERCENT', value: 0 },
    fills: [{ type: 'SOLID', color: { r: 1, g: 0.4, b: 0.3 } }],
  }],
  ...over,
});
const frame = (children, over = {}) => ({
  type: 'FRAME', id: '1:2', name: 'Home', visible: true, width: 390, height: 844, children,
  fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 0.5 }], strokes: [], effects: [],
  cornerRadius: 12, layoutMode: 'VERTICAL', itemSpacing: 8, paddingTop: 8, paddingRight: 16, paddingBottom: 8, paddingLeft: 16,
  ...over,
});
const fakeFigma = (kids) => {
  const page = { id: '1:1', name: 'Screens', children: kids, loadAsync: async () => {} };
  return {
    mixed: Symbol('mixed'), skipInvisibleInstanceChildren: false,
    root: { children: [page] },
    variables: { getLocalVariablesAsync: async () => [] },
    getNodeByIdAsync: async (id) => (id === '1:1' ? page : null),
  };
};

test('page payload: compiles, counts raw values, hash checks', async () => {
  const fig = fakeFigma([frame([text('Hello there!!', {})])]);
  const out = await run(pageStatsPayload('1:1'), fig);
  assert.equal(fig.skipInvisibleInstanceChildren, true);
  assert.doesNotThrow(() => checkResult(out));
  assert.equal(out.k, 'page');
  assert.deepEqual(out.counts.type, [['14|20|SemiBold', 13]]);
  assert.deepEqual(out.counts.textColor, [['255,102,77,1', 13]]);
  assert.deepEqual(out.counts.fill, [['0,0,255,0.5', 1]]);
  assert.deepEqual(out.counts.gap, [['8', 1]]);
  assert.deepEqual(out.counts.pad, [['8 16 8 16', 1]]);
  assert.deepEqual(out.counts.radius, [['12', 1]]);
  assert.deepEqual(out.counts.screenW, [['390', 1]]);
  const st = statsFromPages([out]);
  assert.equal(st.source, 'measured');
  assert.deepEqual(st.type, [['14/20 600', 13]]);
  assert.deepEqual(st.textColor, [['#ff664d', 13]]);
  assert.deepEqual(st.fill, [['#0000ff80', 1]]);
  assert.equal(st.chars, 13);
  assert.deepEqual(st.pad, [['8 16', 1]]);
});

test('page payload: icon fonts and hidden nodes are left out, mixed radius counts each corner', async () => {
  const icon = text('home', {});
  icon.getStyledTextSegments = () => [{ characters: 'home', fontName: { family: 'Material Symbols Outlined', style: 'Regular' }, fontSize: 24, lineHeight: { unit: 'AUTO' }, letterSpacing: { unit: 'PIXELS', value: 0 }, fills: [] }];
  const fig = fakeFigma([frame([icon, text('hidden', { visible: false })], { cornerRadius: null })]);
  const root = fig.root.children[0].children[0];
  root.cornerRadius = fig.mixed;
  Object.assign(root, { topLeftRadius: 16, topRightRadius: 16, bottomRightRadius: 0, bottomLeftRadius: 4 });
  const out = await run(pageStatsPayload('1:1'), fig);
  assert.equal(out.chars, 0);
  assert.equal(out.counts.font, undefined);
  assert.deepEqual(out.counts.radius.sort(), [['16', 1], ['4', 1]]);
});

test('hash: a changed number in the result is refused', async () => {
  const out = await run(pagesPayload(), { ...fakeFigma([frame([])]) });
  assert.equal(out.k, 'pages');
  assert.deepEqual(out.pages[0].frames, [{ id: '1:2', name: 'Home', w: 390, h: 844 }]);
  assert.doesNotThrow(() => checkResult(JSON.parse(JSON.stringify(out))));
  const bad = JSON.parse(JSON.stringify(out));
  bad.pages[0].frames[0].w = 391;
  assert.throws(() => checkResult(bad), /hash mismatch/);
  assert.throws(() => checkResult({ k: 'pages' }), /hash mismatch/);
});

test('both payloads set skipInvisibleInstanceChildren = true', () => {
  assert.match(pagesPayload(), /figma\.skipInvisibleInstanceChildren = true/);
  assert.match(pageStatsPayload('1:1'), /figma\.skipInvisibleInstanceChildren = true/);
});

test('pickScreens: Components page skipped, biggest first, icons and _frames out', () => {
  const pages = [
    { id: 'p1', name: 'Components', frames: [{ id: 'c', name: 'Button', w: 834, h: 875 }] },
    { id: 'p2', name: 'Screens', frames: [
      { id: 'a', name: 'Mobile', w: 390, h: 844 }, { id: 'b', name: 'Desktop', w: 1280, h: 900 },
      { id: 'i', name: 'icon', w: 24, h: 24 }, { id: 'd', name: '_draft', w: 1440, h: 2000 }] },
  ];
  assert.deepEqual(pickScreens(pages, 2).map((s) => [s.id, s.w, s.h]), [['b', 1280, 900], ['a', 390, 844]]);
  assert.equal(pickScreens(pages, 2)[0].page, 'p2');
  // nothing left once pages are filtered: the page filter is dropped
  assert.deepEqual(pickScreens([pages[0]], 3).map((s) => s.id), ['c']);
});

test('statsFromPages merges pages: raw keys normalise to one value, shadow colour normalised', () => {
  const a = { nodes: 2, chars: 5, counts: { type: [['14|20|SemiBold', 5]], fill: [['255,255,255,1', 1]], shadow: [['0 4 8 0 0,0,0,0.1', 1]] } };
  const b = { nodes: 3, chars: 4, counts: { type: [['14|20|600', 4]], fill: [['255,255,255,1', 2]], gap: [['8', 1]] } };
  const st = statsFromPages([a, b]);
  assert.equal(st.nodes, 5);
  assert.deepEqual(st.type, [['14/20 600', 9]]);
  assert.deepEqual(st.fill, [['#ffffff', 3]]);
  assert.deepEqual(st.shadow, [['0 4 8 0 #0000001a', 1]]);
  assert.deepEqual(st.gap, [['8', 1]]);
});

test('page payload: shadows, strokes, variables, line height %, tracking, wrap gap, non-solid paints', async () => {
  const seg = (chars, over) => ({ characters: chars, fontName: { family: 'Inter', style: 'Book' }, fontSize: 16, lineHeight: { unit: 'PERCENT', value: 150 }, letterSpacing: { unit: 'PERCENT', value: 5 }, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, boundVariables: { color: { id: 'V:1' } } }], ...over });
  const t = text('', { getStyledTextSegments: () => [seg('abcd'), seg('ef', { letterSpacing: { unit: 'PIXELS', value: 0.5 }, fills: [{ type: 'GRADIENT_LINEAR' }] })] });
  const card = frame([t], {
    layoutWrap: 'WRAP', itemSpacing: 8, counterAxisSpacing: 12, paddingTop: 8, paddingRight: 8, paddingBottom: 8, paddingLeft: 8,
    fills: [{ type: 'GRADIENT_LINEAR' }],
    strokes: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, boundVariables: { color: { id: 'V:2' } } }],
    effects: [
      { type: 'DROP_SHADOW', visible: true, offset: { x: 0, y: 4 }, radius: 8, spread: 0, color: { r: 0, g: 0, b: 0, a: 0.1 } },
      { type: 'INNER_SHADOW', visible: true, offset: { x: 0, y: 0 }, radius: 4, spread: 1, color: { r: 1, g: 0, b: 0, a: 1 } },
      { type: 'LAYER_BLUR', visible: true, radius: 4 },
    ],
  });
  const fig = fakeFigma([card]);
  fig.variables.getLocalVariablesAsync = async () => [{ id: 'V:1', name: 'text/main' }, { id: 'V:2', name: 'line/red' }];
  const out = await run(pageStatsPayload('1:1'), fig);
  const st = statsFromPages([out]);
  assert.deepEqual(st.shadow.sort(), [['0 4 8 0 #0000001a', 1], ['inset 0 0 4 1 #ff0000', 1]]);
  assert.deepEqual(st.stroke, [['#ff0000', 1]]);
  assert.equal(st.fill, undefined, 'gradient is not a colour');
  assert.deepEqual(st.colorVar.sort(), [['line/red', 1], ['text/main', 4]]);
  assert.deepEqual(st.type, [['16/24 Book', 6]]);
  assert.deepEqual(st.tracking.sort(), [['0.5', 2], ['5%', 4]]);
  assert.deepEqual(st.textColor, [['#000000', 4]]);
  assert.deepEqual(st.gap.sort(), [['12', 1], ['8', 1]]);
  assert.deepEqual(st.pad, [['8', 1]]);
  assert.equal(out.cut, false);
});

test('SECTION is not a screen: its frames are; pad / shadow keys equal the HTML ones', async () => {
  const mk = (id, w, h) => frame([], { id, name: 'S' + id, width: w, height: h });
  const section = { type: 'SECTION', id: '9:9', name: 'Flow', visible: true, width: 5000, height: 3000, children: [mk('2:1', 390, 844), mk('2:2', 1280, 900)], fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }] };
  const list = await run(pagesPayload(), fakeFigma([section]));
  assert.deepEqual(list.pages[0].frames.map((f) => f.id), ['2:1', '2:2']);
  const out = await run(pageStatsPayload('1:1'), fakeFigma([section]));
  assert.deepEqual(out.counts.screenW.sort(), [['1280', 1], ['390', 1]]);
  assert.equal(out.counts.fill.length, 1, 'only the two screens (same fill), not the section');
  assert.deepEqual(pickScreens(list.pages, 5).map((s) => s.id), ['2:2', '2:1']);
});

test('time budget: a long walk returns cut: true (inside the hash) and a note', async () => {
  const real = Date.now;
  let t = 0;
  Date.now = () => (t += 5000);
  let out;
  try { out = await run(pageStatsPayload('1:1'), fakeFigma([frame([text('x')])])); } finally { Date.now = real; }
  assert.equal(out.cut, true);
  assert.doesNotThrow(() => checkResult(out));
  assert.match(pageNotes([out])[0], /stopped after 8 s/);
});

test('nested SECTIONs (SECTION > SECTION > FRAME) are walked at any depth; n counts direct children', async () => {
  const mk = (id, w) => frame([], { id, name: 'S' + id, width: w, height: 800 });
  const inner = (kids) => ({ type: 'SECTION', id: '9:1', name: 'AUTH', visible: true, children: kids });
  const outer = { type: 'SECTION', id: '9:2', name: 'Mobile', visible: true, children: [inner([mk('2:1', 390)])] };
  const outer2 = { type: 'SECTION', id: '9:3', name: 'Desktop', visible: true, children: [inner([inner([mk('2:2', 1352)])])] };
  const list = await run(pagesPayload(), fakeFigma([outer, outer2]));
  assert.deepEqual(list.pages[0].frames.map((f) => [f.id, f.w]), [['2:1', 390], ['2:2', 1352]]);
  assert.equal(list.pages[0].n, 2);
  assert.doesNotThrow(() => checkResult(JSON.parse(JSON.stringify(list))));
  const out = await run(pageStatsPayload('1:1'), fakeFigma([outer, outer2]));
  assert.deepEqual(out.counts.screenW.sort(), [['1352', 1], ['390', 1]]);
  assert.equal(out.counts.fill.length, 1);
  // a page of non-frames: no frames, but n > 0; an empty page: n 0
  const grp = await run(pagesPayload(), fakeFigma([{ type: 'GROUP', id: '4:1', name: 'g', visible: true, children: [] }]));
  assert.deepEqual([grp.pages[0].frames.length, grp.pages[0].n], [0, 1]);
  assert.equal((await run(pagesPayload(), fakeFigma([]))).pages[0].n, 0);
});

// ---- sampleStatsPayload: ONE job over all pages ----
const fakePages = (pages) => {
  const list = pages.map((p, i) => ({ id: `1:${i + 1}`, name: p.name, children: p.kids, loadAsync: p.loadAsync || (async () => {}) }));
  return {
    mixed: Symbol('mixed'), skipInvisibleInstanceChildren: false,
    root: { children: list },
    variables: { getLocalVariablesAsync: async () => [] },
    getNodeByIdAsync: async (id) => list.find((l) => l.id === id) || null,
  };
};
const mkf = (id, w, h, over = {}) => frame([], { id, name: 'F' + id, width: w, height: h, ...over });
const nested = () => {
  const inner = { type: 'SECTION', id: '9:1', name: 'AUTH', visible: true, children: [frame([text('Sign in now')], { id: '2:1', width: 390, height: 844 })] };
  return [{ type: 'SECTION', id: '9:2', name: 'Mobile', visible: true, children: [inner] }];
};
const flat = () => [frame([text('Hello there!!')], { id: '3:1', width: 1280, height: 900, cornerRadius: 4, itemSpacing: 12 })];

test('sample job: one job over two pages (one with nested SECTIONs) = the merge of two page jobs', async () => {
  const one = await run(sampleStatsPayload(), fakePages([{ name: 'Mobile', kids: nested() }, { name: 'Desktop', kids: flat() }]));
  assert.doesNotThrow(() => checkResult(JSON.parse(JSON.stringify(one))));
  assert.equal(one.k, 'sample');
  assert.deepEqual([one.done, one.left, one.cut], [['1:1', '1:2'], [], false]);
  const a = await run(pageStatsPayload('1:1'), fakePages([{ name: 'Mobile', kids: nested() }, { name: 'Desktop', kids: flat() }]));
  const b = await run(pageStatsPayload('1:2'), fakePages([{ name: 'Mobile', kids: nested() }, { name: 'Desktop', kids: flat() }]));
  assert.deepEqual(statsFromPages([one]), statsFromPages([a, b]));
  assert.equal(one.nodes, a.nodes + b.nodes);
  assert.equal(one.chars, a.chars + b.chars);
  assert.deepEqual(one.screens.map((s) => s.id).sort(), ['2:1', '3:1']);
});

test('sample job: pages without children are skipped; screens are capped at 12, no names, Components page kept out', async () => {
  const many = [];
  for (let i = 0; i < 15; i++) many.push(mkf(`4:${i}`, 400 + i, 800));
  const comps = [mkf('5:1', 2000, 3000, { name: 'Huge' })];
  const fig = fakePages([{ name: 'Components', kids: comps }, { name: 'Empty', kids: [] }, { name: 'Screens', kids: many }]);
  const out = await run(sampleStatsPayload(), fig);
  assert.equal(out.screens.length, 12);
  for (const s of out.screens) { assert.deepEqual(Object.keys(s).sort(), ['h', 'id', 'page', 'w']); assert.equal(s.page, 'Screens'); }
  assert.equal(out.screens[0].w, 414);
  assert.deepEqual(out.done, ['1:1', '1:3']);
  // only a Components page has screens: they are kept
  const only = await run(sampleStatsPayload(), fakePages([{ name: 'Components', kids: comps }]));
  assert.deepEqual(only.screens.map((s) => s.id), ['5:1']);
  const pages = screensAsPages(out);
  assert.deepEqual(pickScreens(pages, 2).map((s) => s.id), ['4:14', '4:13']);
});

test('sample job: budget hit after page 1 -> left holds page 2 (page 1 complete)', async () => {
  const real = Date.now;
  let clock = 0;
  Date.now = () => clock;
  const slow = text('x', {});
  const seg = slow.getStyledTextSegments;
  slow.getStyledTextSegments = () => { clock += 9000; return seg(); };
  let out;
  try { out = await run(sampleStatsPayload(), fakePages([{ name: 'A', kids: [frame([slow], { id: '2:1' })] }, { name: 'B', kids: flat() }])); } finally { Date.now = real; }
  assert.deepEqual([out.done, out.left, out.cut], [['1:1'], ['1:2'], true]);
  assert.equal(out.nodes, 2);
  assert.doesNotThrow(() => checkResult(out));
});

test('sample job: a result well under 9,000 chars on a big fake file (counts cut to 48 rows per key)', async () => {
  const kids = [];
  for (let i = 0; i < 60; i++) {
    kids.push(frame([text('Label ' + i, { getStyledTextSegments: () => [{ characters: 'Label ' + i, fontName: { family: 'Font' + (i % 30), style: 'Style' + (i % 7) }, fontSize: 10 + i, lineHeight: { unit: 'PIXELS', value: 12 + i }, letterSpacing: { unit: 'PIXELS', value: i / 10 }, fills: [{ type: 'SOLID', color: { r: i / 100, g: 0.2, b: 0.3 } }] }] })], {
      id: `6:${i}`, name: 'Frame ' + i, width: 320 + i * 10, height: 700 + i, cornerRadius: i + 1, itemSpacing: i + 1,
      paddingTop: i, paddingRight: i + 1, paddingBottom: i, paddingLeft: i + 1,
      fills: [{ type: 'SOLID', color: { r: i / 100, g: 0.5, b: 0.5 } }], strokes: [{ type: 'SOLID', color: { r: 0.1, g: i / 100, b: 0.5 } }],
      effects: [{ type: 'DROP_SHADOW', visible: true, offset: { x: 0, y: i }, radius: i + 2, spread: 0, color: { r: 0, g: 0, b: 0, a: 0.1 } }],
    }));
  }
  const out = await run(sampleStatsPayload(), fakePages([{ name: 'Screens', kids }]));
  for (const rows of Object.values(out.counts)) assert.ok(rows.length <= 48);
  const size = JSON.stringify(out).length;
  console.log(`# measured: single job result of a 60-frame fake file = ${size} chars`);
  assert.ok(size < 9000, `${size}`);
});

test('read-only: no payload creates, appends or uploads', () => {
  for (const code of [pagesPayload(), pageStatsPayload('1:1'), sampleStatsPayload()]) {
    for (const w of ['create', 'appendChild', 'upload', 'insertChild', 'setPluginData', 'remove()', 'figma.ui']) assert.ok(!code.includes(w), w);
  }
});

const seg1 = (chars, size, style) => ({ characters: chars, fontName: { family: 'Inter', style }, fontSize: size, lineHeight: { unit: 'PIXELS', value: 20 }, letterSpacing: { unit: 'PIXELS', value: 0 }, fills: [] });

test('sample job: two raw spellings of one weight, each below the raw cut, merge into the top rows', async () => {
  const kids = [];
  for (let s = 20; s < 40; s++) kids.push(frame([text('', { getStyledTextSegments: () => [seg1('x'.repeat(10 + (s % 3)), s, 'Regular')] })], { id: `7:${s}` }));
  // 'SemiBold' and '600' are the same weight: 20 raw rows rank above each of them (past the old 16 cut), together they are the top row
  kids.push(frame([text('', { getStyledTextSegments: () => [seg1('y'.repeat(9), 14, 'SemiBold'), seg1('y'.repeat(9), 14, '600')] })], { id: '7:1' }));
  const out = await run(sampleStatsPayload(), fakePages([{ name: 'Screens', kids }]));
  assert.ok(out.counts.type.length <= 48);
  assert.equal(out.counts.type.filter((r) => r[0].startsWith('14|')).length, 2, 'both spellings survive the raw cut');
  const full = await run(pageStatsPayload('1:1'), fakePages([{ name: 'Screens', kids }]));
  assert.deepEqual(statsFromPages([out]).type.slice(0, 1), statsFromPages([full]).type.slice(0, 1));
});

test('sample job under the cut: top rows of every key equal the merge of the page jobs', async () => {
  const pageKids = [[], []];
  for (let v = 1; v <= 70; v++) {
    for (let k = 0; k < v; k++) {
      pageKids[k % 2].push(frame([text('', { getStyledTextSegments: () => [seg1('z'.repeat(v), 10 + v, 'Regular')] })], {
        id: `8:${v}-${k}`, name: 'N', width: 100, height: 100, cornerRadius: v, itemSpacing: v, paddingTop: v, paddingRight: v, paddingBottom: v, paddingLeft: v,
        fills: [{ type: 'SOLID', color: { r: v / 100, g: 0.5, b: 0.5 } }], strokes: [{ type: 'SOLID', color: { r: 0.5, g: v / 100, b: 0.5 } }],
        effects: [{ type: 'DROP_SHADOW', visible: true, offset: { x: 0, y: v }, radius: v, spread: 0, color: { r: 0, g: 0, b: 0, a: 0.1 } }],
      }));
    }
  }
  const mk = () => fakePages([{ name: 'P1', kids: pageKids[0] }, { name: 'P2', kids: pageKids[1] }]);
  const one = await run(sampleStatsPayload(), mk());
  assert.ok(Object.values(one.counts).some((rows) => rows.length === 48), 'the cut is hit');
  const a = await run(pageStatsPayload('1:1'), mk());
  const b = await run(pageStatsPayload('1:2'), mk());
  const s1 = statsFromPages([one]);
  const s2 = statsFromPages([a, b]);
  for (const k of ['type', 'fill', 'stroke', 'radius', 'gap', 'pad', 'shadow']) {
    assert.ok(s2[k] && s2[k].length === 16, k);
    assert.deepEqual(s1[k], s2[k], k);
  }
  assert.deepEqual([s1.nodes, s1.chars], [s2.nodes, s2.chars]);
});

test('sample job: the budget runs out inside page 2 -> page 2 is left whole, totals are page 1 only, final stats = the two page jobs', async () => {
  const mk = (slow) => {
    const tx = text('hello there', {});
    const seg = tx.getStyledTextSegments;
    if (slow) tx.getStyledTextSegments = () => { clock += 9000; return seg(); };
    return fakePages([{ name: 'A', kids: flat() }, { name: 'B', kids: [frame([tx], { id: '2:1' }), frame([text('later')], { id: '2:2' })] }]);
  };
  const real = Date.now;
  let clock = 0;
  Date.now = () => clock;
  let one;
  try { one = await run(sampleStatsPayload(), mk(true)); } finally { Date.now = real; }
  clock = 0;
  const a = await run(pageStatsPayload('1:1'), mk(false));
  const b = await run(pageStatsPayload('1:2'), mk(false));
  assert.deepEqual([one.done, one.left, one.cut], [['1:1'], ['1:2'], true]);
  assert.deepEqual([one.nodes, one.chars], [a.nodes, a.chars]);
  assert.deepEqual(statsFromPages([one]), statsFromPages([a]));
  assert.deepEqual(one.screens.map((s) => s.id), ['3:1'], 'screens of the unfinished page are not kept');
  assert.deepEqual(statsFromPages([one, b]), statsFromPages([a, b]));
  assert.doesNotThrow(() => checkResult(one));
  assert.deepEqual(pageNotes([one]), [], 'the single job is not a "cut" page: its note is the round-2 count in sample.mjs');
});

test('page job: returns its screens (max 12, { id, page, w, h }, no names, same rule as the sample job)', async () => {
  const many = [];
  for (let i = 0; i < 15; i++) many.push(mkf(`4:${i}`, 400 + i, 800));
  many.push(mkf('4:99', 200, 800), mkf('4:98', 500, 900, { name: '_hidden' }));
  const out = await run(pageStatsPayload('1:1'), fakePages([{ name: 'Screens', kids: many }]));
  assert.doesNotThrow(() => checkResult(JSON.parse(JSON.stringify(out))));
  assert.equal(out.screens.length, 12);
  for (const s of out.screens) { assert.deepEqual(Object.keys(s).sort(), ['h', 'id', 'page', 'w']); assert.equal(s.page, 'Screens'); }
  assert.equal(out.screens[0].id, '4:14');
  assert.ok(!out.screens.some((s) => s.id === '4:99' || s.id === '4:98'));
});
