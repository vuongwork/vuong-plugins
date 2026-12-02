import test from 'node:test';
import assert from 'node:assert/strict';
import { pagesPayload, pageStatsPayload, checkResult, pickScreens, statsFromPages } from '../core/sample-figma.mjs';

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
