import test from 'node:test';
import assert from 'node:assert/strict';
import { listScreensPayload, readScreenPayload, readBatchPayload, checkRead, withFile } from '../core/figma-read.mjs';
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
  // final review M8: no setter call, remove / resize, and no assignment to a node (the walk's node names) or to figma
  // except the runtime flag skipInvisibleInstanceChildren
  const WRITE = /\.set[A-Z]\w*\(|\.remove\(|\.resize\(|\.insertChild\(|\b(n|root|pg|f|m|ch|c|parent|im)\.\w+\s*(=(?!=)|\+=|-=)|\bfigma\.(?!skipInvisibleInstanceChildren\b)\w+\s*=(?!=)/;
  for (const c of [code, listScreensPayload(null)]) assert.doesNotMatch(c, WRITE);
  assert.match('n.name = "x"', WRITE);
  assert.match('figma.currentPage = p', WRITE);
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

test('readScreenPayload: image fill bytes, raster PNG for a blend (2 solid fills: none, R5), file variables and styles', async () => {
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
  assert.equal(nb.raster, undefined); // R5: stacked solids are composited by figma-source, not rastered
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

// ---- fix round 1: the branches the first tests did not reach ----
const screen = (fig, over = {}) => { const s = fig.createFrame(); s.name = 'Scr'; s.resize(360, 640); Object.assign(s, over); return s; };
const kid = (s, f) => { s.appendChild(f); return f; };

test('R1 raster: isMask and BOOLEAN_OPERATION (png only: a raster is not also an svg, R5; children never walked)', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const m = kid(s, fig.createFrame()); m.isMask = true; m.name = 'Mask';
  const bo = kid(s, fig.createFrame()); bo.type = 'BOOLEAN_OPERATION'; bo.name = 'Union';
  const op = kid(bo, fig.createVector()); op.name = 'Operand';
  const plain = kid(s, fig.createFrame()); plain.name = 'Plain';
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const [nm, nb, np] = r.root.kids;
  assert.ok(nm.raster in r.images);
  assert.equal(nm.svg, undefined);
  assert.ok(nb.raster in r.images);
  assert.equal(nb.svg, undefined);
  assert.equal(nb.kids, undefined);
  assert.equal(np.raster, undefined);
});

test('GROUP child x / y are relative to the group, not the frame', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const icon = kid(s, fig.createNodeFromSvg('<svg width="200" height="200"><g fill="#000000"><path d="M0 0"/></g></svg>'));
  icon.name = 'Holder'; icon.resize(300, 300); icon.x = 7; icon.y = 9;
  const g = icon.children[0]; g.x = 50; g.y = 60;
  const v = g.children[0]; v.x = 10; v.y = 5;
  kid(g, fig.createFrame()); // a non-vector child: the group is a layer, not one icon (F1)
  // the fake nests coordinates (a group child is relative to its group): the group-relative value is the child's own x / y
  const r = await run(readScreenPayload(s.id), fig);
  const grp = r.root.kids[0].kids[0];
  assert.equal(grp.type, 'GROUP');
  assert.deepEqual([grp.x, grp.y], [50, 60]);
  assert.deepEqual([grp.kids[0].x, grp.kids[0].y], [10, 5]);
});

test('GROUP child: frame-space x / y (real Figma) become group-relative', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const g = kid(s, fig.createNodeFromSvg('<svg width="50" height="50"><g><path d="M0 0"/></g></svg>').children[0]);
  const v = g.children[0];
  kid(g, fig.createFrame()); // a non-vector child: the group is a layer, not one icon (F1)
  // real Figma: absoluteTransform of the group child is its frame-space position; the group is at 50 / 60 in the frame
  Object.defineProperty(g, 'absoluteTransform', { value: [[1, 0, 50], [0, 1, 60]] });
  Object.defineProperty(v, 'absoluteTransform', { value: [[1, 0, 62], [0, 1, 71]] });
  const r = await run(readScreenPayload(s.id), fig);
  assert.deepEqual([r.root.kids[0].kids[0].x, r.root.kids[0].kids[0].y], [12, 11]);
});

test('icon instance: a paintless instance of vectors is one svg (children skipped, no size cap); with text it is walked', async () => {
  const { fig } = await build();
  const s = screen(fig);
  const mkMain = (name, w, h, withText) => {
    const f = fig.createFrame(); f.name = name; f.resize(w, h); f.fills = [];
    const v = fig.createVector(); v.resize(w / 2, h / 2); f.appendChild(v);
    if (withText) { const t = fig.createText(); t.characters = 'x'; f.appendChild(t); }
    return fig.createComponentFromNode(f);
  };
  const place = (c) => kid(s, c.createInstance());
  const icon = place(mkMain('Icon', 24, 24, false));
  const labelled = place(mkMain('Chip', 24, 24, true));
  const big = place(mkMain('Banner', 100, 80, false));
  const r = await run(readScreenPayload(s.id), fig);
  const [ni, nl, nbg] = r.root.kids;
  assert.ok(ni.svg in r.svgs);
  assert.equal(ni.kids, undefined);
  assert.equal(nl.svg, undefined);
  assert.equal(nl.kids.length, 2);
  // fix round (F1): no size cap, a vector-only picture of any size is one svg (the HTML path makes any <svg> one node)
  assert.ok(nbg.svg in r.svgs);
  assert.equal(nbg.kids, undefined);
  assert.deepEqual([icon.id, labelled.id, big.id], r.root.kids.map((k) => k.id));
});

// ---- Task 8 fix round: F1 icons are vector-only subtrees ----
test('F1: a painted instance (FAB: fill, padding, shadow) is walked; its vector child is the icon', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const f = fig.createFrame(); f.name = 'Fab'; f.resize(56, 56); f.fills = [solid(0.2, 0.4, 0.35)];
  f.layoutMode = 'VERTICAL'; f.paddingTop = f.paddingRight = f.paddingBottom = f.paddingLeft = 16;
  f.effects = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.2 }, offset: { x: 0, y: 4 }, radius: 12, spread: 0, visible: true }];
  const plus = fig.createVector(); plus.name = 'Plus'; plus.resize(24, 24); plus.fills = [solid(1, 1, 1)]; f.appendChild(plus);
  const fab = kid(s, fig.createComponentFromNode(f).createInstance());
  // a switch track: painted, its knob is a full ellipse
  const t = fig.createFrame(); t.name = 'Track'; t.resize(44, 24); t.fills = [solid(0.8, 0.8, 0.8)];
  const knob = fig.createEllipse(); knob.resize(20, 20); knob.fills = [solid(1, 1, 1)]; t.appendChild(knob);
  kid(s, fig.createComponentFromNode(t).createInstance());
  const r = await run(readScreenPayload(s.id), fig);
  const [nf, nt] = r.root.kids;
  assert.equal(nf.id, fab.id);
  assert.equal(nf.svg, undefined);
  assert.deepEqual(nf.fills.map((p) => p.type), ['SOLID']);
  assert.equal(nf.layout.mode, 'VERTICAL');
  assert.equal(nf.kids.length, 1);
  assert.ok(nf.kids[0].svg in r.svgs);
  assert.equal(nt.svg, undefined);
  assert.equal(nt.kids[0].type, 'ELLIPSE');
  assert.equal(nt.kids[0].svg, undefined);
});

test('F1: a paintless frame > frame > vectors (an icon built of frames) is one svg at the outer frame; a group too', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const outer = kid(s, fig.createFrame()); outer.name = 'ic-calendar'; outer.resize(24, 24); outer.fills = [];
  const inner = kid(outer, fig.createFrame()); inner.resize(16, 17); inner.fills = [];
  for (let i = 0; i < 2; i++) { const v = kid(inner, fig.createVector()); v.strokes = [solid(0, 0, 0)]; }
  const g = kid(s, fig.createNodeFromSvg('<svg width="20" height="20"><g><path d="M0 0"/><path d="M1 1"/></g></svg>').children[0]);
  // an auto-layout row of two icons keeps its layout; an effect of its own is paint
  const row = kid(s, fig.createFrame()); row.fills = []; row.layoutMode = 'HORIZONTAL'; row.itemSpacing = 4;
  kid(row, fig.createVector()); kid(row, fig.createVector());
  const glow = kid(s, fig.createFrame()); glow.fills = [];
  glow.effects = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.2 }, offset: { x: 0, y: 1 }, radius: 2, spread: 0, visible: true }];
  kid(glow, fig.createVector());
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const [no, ng, nr, nglow] = r.root.kids;
  assert.equal(no.id, outer.id);
  assert.ok(no.svg in r.svgs);
  assert.equal(no.kids, undefined);
  assert.equal(ng.id, g.id);
  assert.ok(ng.svg in r.svgs);
  assert.equal(nr.svg, undefined);
  assert.deepEqual(nr.kids.map((k) => !!k.svg), [true, true]);
  assert.equal(nglow.svg, undefined);
  assert.ok(nglow.kids[0].svg in r.svgs);
  // the screen itself is never one picture
  const lone = screen(fig, { fills: [] });
  kid(lone, fig.createVector());
  const r2 = await run(readScreenPayload(lone.id), fig);
  assert.equal(r2.root.svg, undefined);
  assert.equal(r2.root.kids.length, 1);
});

test('F3: a text layer named by its characters (autoRename) says so: txt.autoName', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  await fig.loadFontAsync({ family: 'Inter', style: 'Regular' });
  const s = screen(fig);
  const a = kid(s, fig.createText()); a.characters = 'Walk'; a.autoRename = true;
  const b = kid(s, fig.createText()); b.characters = 'Run'; b.name = 'title'; b.autoRename = false;
  const r = await run(readScreenPayload(s.id), fig);
  assert.deepEqual(r.root.kids.map((k) => k.txt.autoName), [true, false]);
});

test('STAR / POLYGON / partial-arc ELLIPSE are svg, a full ELLIPSE is not', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const mk = (type, extra) => { const v = kid(s, fig.createVector()); v.type = type; Object.assign(v, extra); return v; };
  mk('STAR'); mk('POLYGON');
  mk('ELLIPSE', { arcData: { startingAngle: 0, endingAngle: 3, innerRadius: 0 } });
  mk('ELLIPSE', { arcData: { startingAngle: 0, endingAngle: 2 * Math.PI, innerRadius: 0 } });
  mk('ELLIPSE', { arcData: { startingAngle: 0, endingAngle: 2 * Math.PI, innerRadius: 0.5 } });
  const r = await run(readScreenPayload(s.id), fig);
  assert.deepEqual(r.root.kids.map((k) => !!k.svg), [true, true, true, false, true]);
});

test('layout wrap / cgap, cons, strokes, dash, effects, gradient, remote instance, library variable note', async () => {
  const { fig, home } = await build();
  const s = screen(fig);
  const w = kid(s, fig.createFrame()); w.name = 'Wrap'; w.layoutMode = 'HORIZONTAL'; w.layoutWrap = 'WRAP'; w.itemSpacing = 8; w.counterAxisSpacing = 4;
  w.strokes = [solid(0, 0, 0)]; w.strokeWeight = 2; w.dashPattern = [4, 2];
  w._fx = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 1, visible: true },
    { type: 'LAYER_BLUR', radius: 3, visible: true }, { type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 1 }, offset: { x: 1, y: 1 }, radius: 1, visible: false }];
  const c = kid(s, fig.createFrame()); c.name = 'Pinned'; c.constraints = { horizontal: 'MAX', vertical: 'MIN' };
  c.fills = [{ type: 'GRADIENT_LINEAR', gradientTransform: [[1, 0, 0], [0, 1, 0]], gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }] }];
  const lib = kid(s, fig.createFrame()); lib.name = 'Lib';
  lib.fills = [{ ...solid(1, 0, 0), boundVariables: { color: { type: 'VARIABLE_ALIAS', id: 'VariableID:lib/9' } } }];
  const main = home.children.find((k) => k.type === 'INSTANCE');
  const set = (await main.getMainComponentAsync()).parent; set.children[1].remote = true;
  const ri = kid(s, set.children[1].createInstance());
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const [nw, nc, nl, nr] = r.root.kids;
  assert.deepEqual([nw.layout.wrap, nw.layout.gap, nw.layout.cgap], [true, 8, 4]);
  assert.deepEqual(nw.sw, [2, 2, 2, 2]);
  assert.equal(nw.sa, 'INSIDE');
  assert.deepEqual(nw.dash, [4, 2]);
  assert.deepEqual(nw.effects, [{ type: 'DROP_SHADOW', x: 0, y: 4, blur: 8, spread: 1, color: { r: 0, g: 0, b: 0, a: 0.25 } }, { type: 'LAYER_BLUR', radius: 3 }]);
  assert.deepEqual(nc.cons, { h: 'MAX', v: 'MIN' });
  assert.equal(nc.fills[0].type, 'GRADIENT_LINEAR');
  assert.deepEqual(nc.fills[0].stops[1], { pos: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } });
  assert.equal(nl.fills[0].var, 'VariableID:lib/9');
  assert.ok(r.notes.some((x) => /not local/.test(x) && x.includes('VariableID:lib/9')));
  assert.equal(nr.id, ri.id);
  assert.equal(nr.inst.remote, true);
});

test('budget cut in the middle of the walk returns the cut result', async () => {
  const { fig, home } = await build();
  const real = Date.now; let t = 0;
  Date.now = () => (t += 100);
  try {
    const r = await run(readScreenPayload(home.id, { budgetMs: 350 }), fig);
    assert.equal(r.cut, true);
    assert.equal(r.root, undefined);
    assert.equal(checkRead(r).id, home.id);
  } finally { Date.now = real; }
});

// ---- final review I1 (ruling R5): the root is never a raster; solid stacks are not rasters; a raster only for a node
// with no text below it, whose subtree is then neither walked nor exported ----
const countExports = (fig) => { const seen = []; const orig = fig.createFrame().constructor.prototype.exportAsync;
  return { seen, wrap: (n) => { n.exportAsync = async function (s) { seen.push([this.id, s && s.format]); return orig.call(this, s); }; } }; };

test('R5: a screen root and a card with 2 solid fills are walked, not rastered', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  await fig.loadFontAsync({ family: 'Inter', style: 'Regular' });
  const s = screen(fig, { name: 'Home' });
  s.fills = [solid(1, 1, 1), { ...solid(0, 0, 0), opacity: 0.04 }];
  const card = kid(s, fig.createFrame()); card.name = 'Card';
  card.fills = [solid(1, 1, 1), { ...solid(0, 0, 1), opacity: 0.08 }];
  const t = kid(card, fig.createText()); t.characters = 'Hi';
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  assert.equal(r.root.raster, undefined);
  assert.equal(r.root.kids[0].raster, undefined);
  assert.deepEqual(r.root.kids[0].fills.map((p) => p.type), ['SOLID', 'SOLID']);
  assert.equal(r.root.kids[0].kids[0].type, 'TEXT');
  assert.deepEqual(r.images, {});
});

test('R5: a blend / mask / paint-blend / solid-over-gradient node with text below keeps its kids; without text it is one PNG, its kids neither walked nor exported', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  await fig.loadFontAsync({ family: 'Inter', style: 'Regular' });
  const s = screen(fig);
  const blendText = kid(s, fig.createFrame()); blendText.blendMode = 'MULTIPLY';
  const tt = kid(blendText, fig.createText()); tt.characters = 'Label';
  const maskText = kid(s, fig.createFrame()); maskText.isMask = true;
  const mt = kid(maskText, fig.createText()); mt.characters = 'M';
  const blendDeco = kid(s, fig.createFrame()); blendDeco.blendMode = 'SCREEN';
  const deco = kid(blendDeco, fig.createFrame()); const decoVec = kid(deco, fig.createVector());
  const pb = kid(s, fig.createFrame()); pb.fills = [{ ...solid(1, 0, 0), blendMode: 'MULTIPLY' }];
  const grad = { type: 'GRADIENT_LINEAR', gradientTransform: [[1, 0, 0], [0, 1, 0]], gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 1, a: 1 } }] };
  const over = kid(s, fig.createFrame()); over.fills = [grad, { ...solid(0, 0, 0), opacity: 0.2 }];
  const under = kid(s, fig.createFrame()); under.fills = [solid(1, 1, 1), grad];
  const ex = countExports(fig);
  for (const n of [blendDeco, deco, decoVec]) ex.wrap(n);
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const [nbt, nmt, nbd, npb, nov, nun] = r.root.kids;
  assert.equal(nbt.raster, undefined);
  assert.equal(nbt.blend, 'MULTIPLY');
  assert.equal(nbt.kids[0].type, 'TEXT');
  assert.equal(nmt.raster, undefined);
  assert.equal(nmt.mask, true);
  assert.equal(nmt.kids[0].type, 'TEXT');
  assert.ok(nbd.raster in r.images);
  assert.equal(nbd.kids, undefined);
  assert.deepEqual(ex.seen, [[blendDeco.id, 'PNG']]);
  assert.ok(npb.raster in r.images);
  assert.ok(nov.raster in r.images);
  assert.equal(nun.raster, undefined);
});

// ---- final review M3: a full ellipse / rectangle inside a vector-only icon stays part of it ----
test('M3: paintless frame > [ellipse (stroke), vector] is one svg; a paintless frame > painted rectangle alone is not', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const clock = kid(s, fig.createFrame()); clock.name = 'ic-clock'; clock.resize(24, 24); clock.fills = [];
  const ring = kid(clock, fig.createEllipse()); ring.resize(20, 20); ring.fills = []; ring.strokes = [solid(0, 0, 0)];
  kid(clock, fig.createVector());
  const box = kid(s, fig.createFrame()); box.name = 'Holder'; box.fills = [];
  const rect = kid(box, fig.createEllipse()); rect.type = 'RECTANGLE'; rect.fills = [solid(1, 0, 0)]; // the fake has no createRectangle
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const [nc, nb] = r.root.kids;
  assert.ok(nc.svg in r.svgs);
  assert.equal(nc.kids, undefined);
  assert.equal(nb.svg, undefined);
  assert.equal(nb.kids[0].type, 'RECTANGLE');
});

// ---- N1: a shape with a variable-bound paint keeps its token (not part of an icon) ----
const alias = (id) => ({ type: 'VARIABLE_ALIAS', id });
test('N1: paintless frame > [ellipse fill bound to a variable, vector] is walked: the ellipse keeps its bound fill, the vector is its own svg', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const f = kid(s, fig.createFrame()); f.fills = [];
  const e = kid(f, fig.createEllipse()); e.resize(8, 8);
  e.fills = [{ ...solid(1, 0, 0), boundVariables: { color: alias('VariableID:lib/1') } }];
  e.boundVariables = { fills: [alias('VariableID:lib/1')] };
  kid(f, fig.createVector());
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const nf = r.root.kids[0];
  assert.equal(nf.svg, undefined);
  assert.equal(nf.kids.length, 2);
  assert.equal(nf.kids[0].fills[0].var, 'VariableID:lib/1');
  assert.ok(nf.kids[1].svg in r.svgs);
});

test('N1: paintless frame > [line, ellipse stroke bound] (slider) is walked', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const f = kid(s, fig.createFrame()); f.fills = [];
  const l = kid(f, fig.createVector()); l.type = 'LINE'; // the fake has no createLine
  const e = kid(f, fig.createEllipse()); e.resize(8, 8); e.fills = [];
  e.strokes = [{ ...solid(0, 0, 1), boundVariables: { color: alias('VariableID:lib/2') } }];
  e.boundVariables = { strokes: [alias('VariableID:lib/2')] };
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  const nf = r.root.kids[0];
  assert.equal(nf.svg, undefined);
  assert.equal(nf.kids.find((k) => k.type === 'ELLIPSE').strokes[0].var, 'VariableID:lib/2');
});

test('N1: paintless frame > [ellipse unbound stroke, vector] is still one svg (M3 unchanged)', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  const s = screen(fig);
  const f = kid(s, fig.createFrame()); f.fills = [];
  const e = kid(f, fig.createEllipse()); e.resize(8, 8); e.fills = []; e.strokes = [solid(0, 0, 0)]; e.boundVariables = { strokes: [] };
  kid(f, fig.createVector());
  const r = await run(readScreenPayload(s.id), fig);
  checkRead(r);
  assert.ok(r.root.kids[0].svg in r.svgs);
});

// ---- final review M6: the file block once per run (list job), not once per screen ----
test('M6: read { file: false } has no file block but the bound ids; withFile(read, list { file: true }) equals the full read', async () => {
  const fig = makeFakeFigma({ dynamicPage: true, textStyles: ['type/body'] });
  const coll = fig.variables.createVariableCollection('Colors');
  const v = fig.variables.createVariable('color/brand', coll, 'COLOR');
  v.setValueForMode(coll.defaultModeId, { r: 1, g: 0, b: 0, a: 1 });
  const s = screen(fig);
  const a = kid(s, fig.createFrame()); a.fills = [{ ...solid(1, 0, 0), boundVariables: { color: { type: 'VARIABLE_ALIAS', id: v.id } } }];
  const b = kid(s, fig.createFrame()); b.fills = [{ ...solid(1, 0, 0), boundVariables: { color: { type: 'VARIABLE_ALIAS', id: 'VariableID:lib/9' } } }];
  const full = await run(readScreenPayload(s.id), fig);
  const lean = await run(readScreenPayload(s.id, { file: false }), fig);
  const list = await run(listScreensPayload(null, { file: true }), fig);
  assert.equal(checkRead(lean).file, undefined);
  assert.deepEqual(lean.used.sort(), [v.id, 'VariableID:lib/9'].sort());
  assert.ok(!readScreenPayload(s.id, { file: false }).includes('getLocalVariablesAsync'));
  assert.deepEqual(list.file, full.file);
  assert.equal((await run(listScreensPayload(null), fig)).file, undefined);
  const { sum, ...want } = full;
  assert.deepEqual(withFile(lean, list), want);
  assert.ok(JSON.stringify(lean).length < JSON.stringify(full).length);
});

// ---- plan 10b Task 6: one batched courier read (list, reads, 1x shots) ----
const FORBID = /\bcreate[A-Z]\w*\(|\.set[A-Z]\w*\(|setPluginData|appendChild|\.remove\(/;
async function three() {
  const fig = makeFakeFigma({ dynamicPage: true, textStyles: ['type/body'] });
  const mk = (n) => { const s = screen(fig, { name: n }); fig.currentPage.appendChild(s); const v = kid(s, fig.createVector()); v.resize(24, 24); return s; };
  return { fig, a: mk('A'), b: mk('B'), c: mk('C') };
}

test('readBatchPayload: list + reads + 1x shots in one result; each read equals readScreenPayload(node, { file: false }) byte for byte; names / skip filter; read-only', async () => {
  const { fig, a, b, c } = await three();
  const code = readBatchPayload({ page: null, names: null, skip: [] });
  assert.doesNotMatch(code, FORBID);
  const before = fig._log.length;
  const r = await run(code, fig);
  assert.equal(fig._log.length, before);
  const list = await run(listScreensPayload(null, { file: true }), fig);
  assert.deepEqual([r.page, r.screens, r.file, r.notes], [list.page, list.screens, list.file, list.notes]);
  assert.deepEqual(Object.keys(r.reads), [a.id, b.id, c.id]);
  for (const n of [a, b, c]) {
    assert.equal(JSON.stringify(r.reads[n.id]), JSON.stringify(await run(readScreenPayload(n.id, { file: false }), fig)));
    assert.equal(r.shots[n.id], Buffer.from(await n.exportAsync({ format: 'PNG' })).toString('base64'));
  }
  assert.deepEqual([r.errors, r.left], [{}, []]);
  assert.match(code, /value: 1\b/);
  // names and skip: only the named screens, skip ids left out (listed all the same)
  const f = await run(readBatchPayload({ page: null, names: ['A', 'C'], skip: [c.id] }), fig);
  assert.equal(f.screens.length, 3);
  assert.deepEqual(Object.keys(f.reads), [a.id]);
  assert.deepEqual(Object.keys(f.shots), [a.id]);
  assert.deepEqual(f.left, []);
});

test('readBatchPayload: budget spent -> the rest in left; maxBytes -> the rest in left; a throwing screen -> errors, the others read', async () => {
  const { fig, a, b, c } = await three();
  const real = Date.now; let t = 0;
  Date.now = () => (t += 100);
  try {
    const r = await run(readBatchPayload({ page: null, names: null, skip: [], budgetMs: 600 }), fig);
    assert.ok(Object.keys(r.reads).length >= 1 && Object.keys(r.reads).length < 3, JSON.stringify(Object.keys(r.reads)));
    const all = [a.id, b.id, c.id];
    assert.deepEqual([...Object.keys(r.reads), ...r.left], all, 'a screen cut by the budget is in left, not returned');
    assert.equal(r.cut, r.left[0], 'the screen whose read was cut is named apart (cut); the ones after it were not tried');
    for (const id of r.left) assert.equal(r.shots[id], undefined);
  } finally { Date.now = real; }
  const m = await run(readBatchPayload({ page: null, names: null, skip: [], maxBytes: 10 }), fig);
  assert.deepEqual(Object.keys(m.reads), [a.id]);
  assert.deepEqual(m.left, [b.id, c.id]);
  assert.equal(m.cut, undefined, 'not started for maxBytes: no cut');
  // a failed PNG export: the read stays, no shot (get_screenshot later)
  b.exportAsync = async () => { throw new Error('no png'); };
  const s = await run(readBatchPayload({ page: null, names: null, skip: [] }), fig);
  assert.deepEqual([Object.keys(s.reads), Object.keys(s.shots), s.errors], [[a.id, b.id, c.id], [a.id, c.id], {}]);
  Object.defineProperty(b, 'layoutMode', { get() { throw new Error('boom'); } });
  const e = await run(readBatchPayload({ page: null, names: null, skip: [] }), fig);
  assert.deepEqual(Object.keys(e.reads), [a.id, c.id]);
  assert.match(e.errors[b.id], /boom/);
  assert.deepEqual(e.left, []);
});

test('readBatchPayload({ ids }): no list, no file block; an unknown node is an error', async () => {
  const { fig, a, c } = await three();
  const code = readBatchPayload({ ids: [c.id, a.id, '9:999'], shotScale: 1 });
  assert.ok(!code.includes('getLocalVariablesAsync'));
  assert.doesNotMatch(code, FORBID);
  const r = await run(code, fig);
  assert.deepEqual(Object.keys(r).sort(), ['errors', 'left', 'reads', 'shots', 'v']);
  assert.deepEqual(Object.keys(r.reads), [c.id, a.id]);
  assert.equal(r.reads[a.id].file, undefined);
  assert.match(r.errors['9:999'], /not found/);
});

test('readBatchPayload: maxBytes counts the list and file block; the first screen always starts, its cut is named', async () => {
  const { fig, a, b, c } = await three();
  const head = await run(readBatchPayload({ page: null, names: null, skip: [a.id, b.id, c.id] }), fig);
  const size = JSON.stringify({ v: 1, page: head.page, screens: head.screens, file: head.file, notes: head.notes }).length;
  // the file block alone is close to maxBytes: one screen read, then the rest left
  const r = await run(readBatchPayload({ page: null, names: null, skip: [], maxBytes: size + 10 }), fig);
  assert.deepEqual(Object.keys(r.reads), [a.id]);
  assert.deepEqual(r.left, [b.id, c.id]);
  // over maxBytes before any screen: the first one still starts (progress)
  const o = await run(readBatchPayload({ page: null, names: null, skip: [], maxBytes: 1 }), fig);
  assert.deepEqual(Object.keys(o.reads), [a.id]);
  // the first screen cut: in left and named as cut
  const x = await run(readBatchPayload({ ids: [a.id, b.id], budgetMs: -1 }), fig);
  assert.deepEqual([Object.keys(x.reads), x.left, x.cut], [[], [a.id, b.id], a.id]);
});
