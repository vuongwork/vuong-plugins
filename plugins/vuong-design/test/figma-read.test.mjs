import test from 'node:test';
import assert from 'node:assert/strict';
import { listScreensPayload, readScreenPayload, checkRead } from '../core/figma-read.mjs';
import { makeFakeFigma } from './fake-figma.mjs';

const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
const run = (code, figma) => new AsyncFn('figma', code)(figma);
const solid = (r, g, b) => ({ type: 'SOLID', color: { r, g, b } });

// Home 375x812 vertical auto layout: title text (2 styles), Button instance (State=Disabled), Frame 12 with an ellipse,
// a hidden frame, a vector
async function build(opts = {}) {
  const fig = makeFakeFigma({ dynamicPage: true, ...opts });
  await fig.loadFontAsync({ family: 'Inter', style: 'Regular' });
  await fig.loadFontAsync({ family: 'Inter', style: 'Bold' });
  const home = fig.createFrame();
  home.name = 'Home'; home.resize(375, 812); home.layoutMode = 'VERTICAL'; home.itemSpacing = 12;
  home.paddingTop = 16; home.paddingRight = 20; home.paddingBottom = 16; home.paddingLeft = 20;
  home.fills = [solid(1, 1, 1)];
  const t = fig.createText();
  home.appendChild(t);
  t.characters = 'Hello world';
  t.setRangeFontName(0, 5, { family: 'Inter', style: 'Bold' });
  t.setRangeFills(0, 5, [solid(1, 0, 0)]);
  t.layoutSizingHorizontal = 'FILL';
  const mk = (n) => { const f = fig.createFrame(); f.name = 'State=' + n; return fig.createComponentFromNode(f); };
  const set = fig.combineAsVariants([mk('Enabled'), mk('Disabled')], fig.currentPage);
  set.name = 'Button';
  const inst = set.children[1].createInstance();
  home.appendChild(inst);
  const f12 = fig.createFrame();
  f12.name = 'Frame 12'; f12.resize(100, 100);
  home.appendChild(f12);
  const el = fig.createEllipse(); el.resize(40, 40); el.fills = [solid(0, 0, 1)];
  f12.appendChild(el);
  const hid = fig.createFrame(); hid.name = 'Hidden'; hid.visible = false;
  home.appendChild(hid);
  const vec = fig.createVector(); vec.name = 'Arrow'; vec.resize(24, 24); vec.fills = [solid(0, 0, 0)];
  home.appendChild(vec);
  return { fig, home, t, inst, f12, vec };
}
const find = (n, f) => (f(n) ? n : (n.kids || []).map((k) => find(k, f)).find(Boolean));

test('readScreenPayload: tree, layout, segments, instance, svg, nothing written', async () => {
  const { fig, home, vec } = await build();
  const before = fig._log.length;
  const code = readScreenPayload(home.id);
  assert.ok(!/figma\.create|setPluginData|setSharedPluginData|appendChild|\.mainComponent\b/.test(code));
  const r = await run(code, fig);
  assert.doesNotThrow(() => checkRead(r));
  assert.equal(fig._log.length, before);
  assert.equal(r.name, 'Home');
  assert.deepEqual([r.w, r.h], [375, 812]);
  assert.equal(r.root.layout.mode, 'VERTICAL');
  assert.deepEqual(r.root.layout.p, [16, 20, 16, 20]);
  assert.equal(r.root.layout.gap, 12);
  const text = find(r.root, (n) => n.type === 'TEXT');
  assert.equal(text.segs.length, 2);
  assert.equal(text.segs[0].chars, 'Hello');
  assert.equal(text.segs[0].font.style, 'Bold');
  assert.deepEqual(text.segs[0].fill.color, { r: 1, g: 0, b: 0 });
  assert.equal(text.layout.sh, 'FILL');
  const inst = find(r.root, (n) => n.type === 'INSTANCE');
  assert.deepEqual(inst.inst, { main: 'State=Disabled', set: 'Button', props: { State: 'Disabled' } });
  assert.ok(!find(r.root, (n) => n.name === 'Hidden'));
  const f12 = find(r.root, (n) => n.name === 'Frame 12');
  assert.equal(f12.layout.mode, 'NONE');
  assert.equal(f12.kids[0].type, 'ELLIPSE');
  const v = find(r.root, (n) => n.type === 'VECTOR');
  assert.ok(v.svg in r.svgs);
  assert.match(r.svgs[v.svg], /^<svg/);
  assert.equal(v.id, vec.id);
});

test('readScreenPayload: image fill bytes, raster PNG for 2 solid fills / blend, file variables and styles', async () => {
  const fig = makeFakeFigma({ dynamicPage: true, textStyles: ['type/body'], effectStyles: ['shadow/sm'] });
  const coll = fig.variables.createVariableCollection('Colors');
  const v = fig.variables.createVariable('color/brand', coll, 'COLOR');
  v.setValueForMode(coll.defaultModeId, { r: 1, g: 0, b: 0, a: 1 });
  const s = fig.createFrame(); s.name = 'Screen'; s.resize(360, 640);
  const img = fig.createImage(Uint8Array.from([1, 2, 3, 4]));
  const a = fig.createFrame(); s.appendChild(a);
  a.fills = [{ type: 'IMAGE', imageHash: img.hash, scaleMode: 'FILL' }];
  const b = fig.createFrame(); s.appendChild(b);
  b.fills = [solid(1, 0, 0), { ...solid(0, 1, 0), opacity: 0.5 }];
  const c = fig.createFrame(); s.appendChild(c);
  c.blendMode = 'MULTIPLY';
  const d = fig.createFrame(); s.appendChild(d);
  d.fills = [{ ...solid(1, 0, 0), boundVariables: { color: { type: 'VARIABLE_ALIAS', id: v.id } } }];
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const [na, nb, nc, nd] = r.root.kids;
  assert.equal(r.images[na.img.hash], Buffer.from([1, 2, 3, 4]).toString('base64'));
  assert.equal(na.img.scale, 'FILL');
  assert.ok(nb.raster in r.images);
  assert.ok(nc.raster in r.images);
  assert.equal(na.raster, undefined);
  assert.equal(nd.fills[0].var, v.id);
  assert.deepEqual(r.file.vars, [{ id: v.id, name: 'color/brand', collection: 'Colors', mode: 'Mode 1', type: 'COLOR', value: { r: 1, g: 0, b: 0, a: 1 } }]);
  assert.deepEqual(r.file.textStyles.map((x) => x.name), ['type/body']);
  assert.deepEqual(r.file.effectStyles.map((x) => x.name), ['shadow/sm']);
});

test('readScreenPayload: out of time returns { v: 1, id, cut: true }', async () => {
  const { fig, home } = await build();
  const r = await run(readScreenPayload(home.id, { budgetMs: -1 }), fig);
  assert.deepEqual(checkRead(r), { v: 1, id: home.id, cut: true, sum: r.sum });
});

test('readScreenPayload: unknown node throws', async () => {
  const { fig } = await build();
  await assert.rejects(run(readScreenPayload('9:999'), fig), /not found/);
});

test('checkRead names the wrong field and the changed hash', async () => {
  const { fig, home } = await build();
  const r = await run(readScreenPayload(home.id), fig);
  assert.throws(() => checkRead({ ...r, sum: 'zz' }), /hash/);
  const { sum, ...o } = r;
  const bad = (f) => { const c = JSON.parse(JSON.stringify(o)); f(c); return c; };
  assert.throws(() => checkRead(bad((c) => { c.v = 2; })), /v/);
  assert.throws(() => checkRead(bad((c) => { c.root.kids[0].w = 'x'; })), /root\.kids\[0\]\.w/);
  assert.throws(() => checkRead(bad((c) => { delete c.file.vars; })), /file\.vars/);
  assert.throws(() => checkRead(bad((c) => { c.svgs = {}; })), /svg/);
  assert.throws(() => checkRead(null), /FRead/);
});

test('listScreensPayload: top-level frames >= 320 wide, in sections too, named page or the current one', async () => {
  const fig = makeFakeFigma();
  const sec = fig.createSection(); sec.name = 'Flow';
  const mkf = (n, w, h, p) => { const f = fig.createFrame(); f.name = n; f.resize(w, h); p.appendChild(f); return f; };
  const a = mkf('Home', 375, 812, fig.currentPage);
  mkf('Chip', 100, 40, fig.currentPage);
  const b = mkf('Detail', 390, 844, sec);
  const hid = mkf('Hidden', 375, 800, fig.currentPage); hid.visible = false;
  const r = await run(listScreensPayload(null), fig);
  assert.deepEqual(r, { v: 1, page: 'Page 1', screens: [{ id: b.id, name: 'Detail', w: 390, h: 844 }, { id: a.id, name: 'Home', w: 375, h: 812 }] });
  const p2 = fig.createPage(); p2.name = 'Other';
  assert.deepEqual((await run(listScreensPayload('Other'), fig)).screens, []);
  await assert.rejects(run(listScreensPayload('Nope'), fig), /page not found/);
});
