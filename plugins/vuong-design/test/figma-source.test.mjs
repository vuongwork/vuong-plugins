import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { toScreen, classOf, figmaDecl } from '../core/figma-source.mjs';
import { readScreenPayload, checkRead } from '../core/figma-read.mjs';
import { inventory } from '../core/inventory.mjs';
import { findComponents } from '../core/components.mjs';
import { makeFakeFigma } from './fake-figma.mjs';

// Hand-made FRead pieces (self-made names and colours only).
const solid = (r, g, b, o = {}) => ({ type: 'SOLID', color: { r, g, b }, ...o });
let seq = 0;
const N = (type, name, o = {}) => ({ id: `1:${++seq}`, name, type, x: 0, y: 0, w: 100, h: 40, ...o });
const AL = (mode, o = {}) => ({ mode, p: [16, 20, 16, 20], gap: 12, wrap: false, pa: 'MIN', ca: 'MIN', ...o });
const read = (root, o = {}) => ({
  v: 1, id: root.id, name: root.name, w: root.w, h: root.h,
  file: { vars: [], textStyles: [], effectStyles: [], collections: [], ...(o.file || {}) },
  root, svgs: o.svgs || {}, images: o.images || {}, notes: [],
});
const screenOf = (kids, o = {}) => N('FRAME', o.name || 'Home', { w: 375, h: 812, layout: AL('VERTICAL', { sh: 'FIXED', sv: 'FIXED' }), kids, ...(o.root || {}) });
const conv = (kids, o = {}) => toScreen(read(screenOf(kids, o), o), { index: 0, ...(o.opts || {}) });
const btn = (props, o = {}) => N('INSTANCE', 'Button', { layout: { sh: 'HUG', sv: 'HUG' }, inst: { main: Object.entries(props).map(([k, v]) => `${k}=${v}`).join(', '), set: 'Button', props }, ...o });

// ---- classOf ----
test('classOf: separators become spaces, lower case', () => assert.equal(classOf('Button / Primary'), 'button primary'));
test('classOf: Vietnamese marks dropped, emoji dropped', () => assert.equal(classOf('Nút / Chính 🔥'), 'nut chinh'));
test('classOf: Figma default name has no class', () => assert.equal(classOf('Frame 12'), ''));
test('classOf: an authored class name stays', () => assert.equal(classOf('btn--primary'), 'btn--primary'));
test('classOf: only [a-z0-9_-], đ -> d, nothing left -> empty', () => {
  assert.equal(classOf('Đường_kẻ  ✨'), 'duong_ke');
  assert.equal(classOf('🔥 / ✨'), '');
  assert.equal(classOf('Rectangle'), '');
});

// ---- tags / kinds ----
test('tag: instance of set Button -> button', () => {
  const { screen } = conv([btn({ State: 'Default' })]);
  assert.equal(screen.tree.kids[0].tag, 'button');
});
test('tag: set named input / field / textfield -> input; select / dropdown -> select; textarea -> textarea', () => {
  const inst = (set) => N('INSTANCE', set, { inst: { main: 'Type=A', set, props: { Type: 'A' } } });
  const { screen } = conv([inst('Text field'), inst('Search input'), inst('Dropdown'), inst('Select'), inst('Textarea')]);
  assert.deepEqual(screen.tree.kids.map((k) => k.tag), ['input', 'input', 'select', 'select', 'textarea']);
});
test('tag: TEXT -> span, kind text', () => {
  const { screen } = conv([N('TEXT', 'Title', { segs: [{ chars: 'Hi', font: { family: 'Inter', style: 'Regular' }, size: 16, weight: 400, lh: { unit: 'AUTO' }, ls: { unit: 'PIXELS', value: 0 }, deco: 'NONE', case: 'ORIGINAL', fill: solid(0, 0, 0), style: '' }] })]);
  assert.deepEqual([screen.tree.kids[0].tag, screen.tree.kids[0].kind], ['span', 'text']);
});
test('tag: a node whose only fill is an image -> img, kind image, src images/<hash>.png', () => {
  const r = conv([N('RECTANGLE', 'Hero', { fills: [{ type: 'IMAGE', scale: 'FILL', hash: 'aabbccdd' }], img: { hash: 'aabbccdd', scale: 'FILL' } })], { images: { aabbccdd: 'AAAA' } });
  const k = r.screen.tree.kids[0];
  assert.deepEqual([k.tag, k.kind, k.src, k.fit], ['img', 'image', 'images/aabbccdd.png', 'cover']);
  assert.equal(r.spec.kids[0].t, 'I');
  assert.equal(r.spec.kids[0].src, 'images/aabbccdd.png');
});
test('tag: VECTOR -> svg, kind icon, icon.ref = hash, svgDefs holds a <symbol>', () => {
  const svg = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M0 0h24v24z" fill="#FF0000"/></svg>';
  const r = conv([N('VECTOR', 'Arrow', { w: 24, h: 24, fills: [solid(1, 0, 0)], svg: '0badf00d' })], { svgs: { '0badf00d': svg } });
  const k = r.screen.tree.kids[0];
  assert.deepEqual([k.tag, k.kind, k.icon.ref], ['svg', 'icon', '0badf00d']);
  assert.match(r.screen.svgDefs['0badf00d'], /^<symbol id="0badf00d" viewBox="0 0 24 24"[^>]*><path d="M0 0h24v24z" fill="#FF0000"\/><\/symbol>$/);
  assert.equal(r.spec.kids[0].t, 'V');
  assert.equal(r.spec.kids[0].icon.ref, '0badf00d');
});
test('tag: anything else -> div', () => {
  const { screen } = conv([N('FRAME', 'Card', { layout: AL('HORIZONTAL') }), N('RECTANGLE', 'Rectangle 3')]);
  assert.deepEqual(screen.tree.kids.map((k) => [k.tag, k.kind, k.cls]), [['div', 'frame', 'card'], ['div', 'frame', '']]);
});

// ---- instances / variants ----
test('instance State=Disabled -> cls has is-disabled', () => {
  const { screen } = conv([btn({ State: 'Disabled' })]);
  assert.ok(screen.tree.kids[0].cls.split(' ').includes('is-disabled'));
});
test('instance State=Pressed -> is-pressed; State=Default -> no state class', () => {
  const { screen } = conv([btn({ State: 'Pressed' }), btn({ State: 'Default' })]);
  assert.equal(screen.tree.kids[0].cls, 'button is-pressed');
  assert.equal(screen.tree.kids[1].cls, 'button');
});
test('instance Size=L -> class size-l', () => {
  const { screen } = conv([btn({ Size: 'L', State: 'Default' })]);
  assert.equal(screen.tree.kids[0].cls, 'button size-l');
});
test('instance: the layer name is not a class, non-variant props are not classes', () => {
  const { screen } = conv([btn({ Size: 'M' }, { name: 'Submit', inst: { main: 'Size=M', set: 'Button', props: { Size: 'M', 'Show icon': true, Label: 'Go' } } })]);
  assert.equal(screen.tree.kids[0].cls, 'button size-m');
});
test('figmaDecl: one entry per component set used, variant axes as modifier classes', () => {
  const a = read(screenOf([btn({ Size: 'L', State: 'Default' }), btn({ Size: 'S', State: 'Disabled' })]));
  const b = read(screenOf([btn({ Size: 'M', State: 'Pressed' })], { name: 'Login' }));
  assert.deepEqual(figmaDecl([a, b]), { classes: { button: { name: 'Button', kind: 'button', variants: { size: ['size-l', 'size-m', 'size-s'] } } }, origin: 'figma' });
});
test('instance whose main component is gone -> plain frame, noted', () => {
  const r = conv([N('INSTANCE', 'Chip', {})]);
  assert.equal(r.screen.tree.kids[0].cls, 'chip');
  assert.ok(r.notes.some((n) => /detached instance: Chip/.test(n)));
});

// ---- variables / styles ----
const varsFile = { vars: [
  { id: 'VariableID:1', name: 'color/primary', collection: 'Colors', mode: 'Light', type: 'COLOR', value: { r: 0.1451, g: 0.3882, b: 0.9216, a: 1 } },
  { id: 'VariableID:2', name: 'space/md', collection: 'Space', mode: 'Mode 1', type: 'FLOAT', value: 16 },
  { id: 'VariableID:3', name: 'color/brand', collection: 'Colors', mode: 'Light', type: 'COLOR', value: { alias: 'VariableID:1' } },
], textStyles: [{ id: 'S:t1', name: 'type/body' }], effectStyles: [{ id: 'S:e1', name: 'shadow/sm' }], collections: [{ name: 'Colors', modes: ['Light'] }] };
test('bound.fills variable -> tok.bg and screen.vars value / uses', () => {
  const r = conv([N('FRAME', 'Card', { fills: [solid(0.1451, 0.3882, 0.9216)], bound: { fills: 'VariableID:1' } })], { file: varsFile });
  assert.equal(r.screen.tree.kids[0].tok.bg, 'color/primary');
  assert.deepEqual(r.screen.vars['color/primary'], { value: 'rgb(37, 99, 235)', uses: 1 });
});
test('paint var, padding var, alias var -> tokens; FLOAT value in px', () => {
  const r = conv([N('FRAME', 'Card', { layout: AL('VERTICAL'), fills: [solid(0.1451, 0.3882, 0.9216, { var: 'VariableID:3' })], bound: { paddingTop: 'VariableID:2' } })], { file: varsFile });
  const k = r.screen.tree.kids[0];
  assert.deepEqual(k.tok, { bg: 'color/brand', paddingT: 'space/md' });
  assert.equal(r.screen.vars['color/brand'].value, 'rgb(37, 99, 235)');
  assert.deepEqual(r.screen.vars['space/md'], { value: '16px', uses: 1 });
  assert.equal(r.screen.vars['color/primary'].uses, 0);
});
test('textStyle -> tok.fontSize = style name; effectStyle -> tok.shadow', () => {
  const r = conv([
    N('TEXT', 'Body', { textStyle: 'S:t1', segs: [{ chars: 'Hi', font: { family: 'Inter', style: 'Regular' }, size: 16, weight: 400, lh: { unit: 'PIXELS', value: 24 }, ls: { unit: 'PIXELS', value: 0 }, deco: 'NONE', case: 'ORIGINAL', fill: solid(0, 0, 0), style: 'S:t1' }] }),
    N('FRAME', 'Card', { effectStyle: 'S:e1', effects: [{ type: 'DROP_SHADOW', x: 0, y: 2, blur: 4, spread: 0, color: { r: 0, g: 0, b: 0, a: 0.2 } }] }),
  ], { file: varsFile });
  assert.equal(r.screen.tree.kids[0].tok.fontSize, 'type/body');
  assert.equal(r.screen.tree.kids[1].tok.shadow, 'shadow/sm');
});

// ---- layout ----
test('auto layout -> lay { d, p, g, pa, ca }, sz from layoutSizing', () => {
  const r = conv([N('FRAME', 'Row', { layout: AL('HORIZONTAL', { p: [4, 8, 4, 8], gap: 6, pa: 'CENTER', ca: 'MAX', sh: 'FILL', sv: 'HUG' }) })]);
  const s = r.spec.kids[0];
  assert.deepEqual(s.lay, { d: 'H', p: [4, 8, 4, 8], g: 6, pa: 'C', ca: 'E' });
  assert.deepEqual(s.sz, ['FILL', 'HUG']);
  assert.deepEqual(r.spec.lay, { d: 'V', p: [16, 20, 16, 20], g: 12, pa: 'S', ca: 'S' });
});
test('auto layout: SPACE_BETWEEN -> sb, wrap -> wrap + cg, BASELINE -> B', () => {
  const r = conv([N('FRAME', 'Row', { layout: AL('HORIZONTAL', { pa: 'SPACE_BETWEEN', ca: 'BASELINE', wrap: true, cgap: 8 }) })]);
  assert.deepEqual(r.spec.kids[0].lay, { d: 'H', p: [16, 20, 16, 20], sb: 1, pa: 'S', ca: 'B', wrap: true, cg: 8 });
});
test('layoutPositioning ABSOLUTE in an auto layout parent -> abs', () => {
  const r = conv([N('FRAME', 'Badge', { x: 300, y: 4, layout: { pos: 'ABSOLUTE' }, cons: { h: 'MAX', v: 'MIN' } })]);
  assert.deepEqual(r.spec.kids[0].abs, { x: 300, y: 4, c: 'R' });
});
test('frame without auto layout and GROUP: no lay, kids at abs by constraints, ids in absFrames', () => {
  const r = conv([
    N('FRAME', 'Stage', { w: 200, h: 200, layout: { mode: 'NONE', clip: true }, kids: [
      N('RECTANGLE', 'Dot', { x: 10, y: 20, w: 8, h: 8 }),
      N('RECTANGLE', 'Bar', { x: 0, y: 190, w: 200, h: 10, cons: { h: 'STRETCH', v: 'MAX' } }),
      N('GROUP', 'Pair', { x: 50, y: 60, w: 30, h: 30, kids: [N('ELLIPSE', 'Ellipse 1', { x: 5, y: 6, w: 10, h: 10 })] }),
    ] }),
  ]);
  const st = r.spec.kids[0];
  assert.equal(st.lay, undefined);
  assert.deepEqual(st.kids.map((k) => k.abs), [{ x: 10, y: 20, c: 'L' }, { x: 0, y: 190, c: 'LR', cy: 'B' }, { x: 50, y: 60, c: 'L' }]);
  assert.equal(st.kids[2].lay, undefined);
  assert.deepEqual(st.kids[2].kids[0].abs, { x: 5, y: 6, c: 'L' });
  assert.deepEqual(r.absFrames, ['n.0', 'n.0.2']);
  assert.equal(st.paint.clip, true);
});
test('ids n / n.0 / n.0.1, rA = rB in screen coordinates, figma ids kept', () => {
  const inner = N('RECTANGLE', 'Dot', { x: 3, y: 4, w: 8, h: 8 });
  const outer = N('FRAME', 'Card', { x: 20, y: 30, w: 100, h: 50, layout: { mode: 'NONE' }, kids: [N('RECTANGLE', 'Line', { x: 0, y: 0 }), inner] });
  const r = conv([outer]);
  const k = r.screen.tree.kids[0].kids[1];
  assert.equal(k.id, 'n.0.1');
  assert.deepEqual(k.rA, [23, 34, 8, 8]);
  assert.deepEqual(k.rB, k.rA);
  assert.equal(r.screen.figma.nodeIds['n.0.1'], inner.id);
  assert.match(r.screen.figma.nodeIds.n, /^1:\d+$/);
  assert.equal(r.screen.figma.nodeIds['n.0'], outer.id);
});
test('screen: W = [w, w], oneWidth, id from the frame name (R3), s<index> otherwise', () => {
  const r = conv([], { name: 'Log in / Main' });
  assert.deepEqual([r.screen.W, r.screen.oneWidth, r.screen.id, r.screen.name], [[375, 375], true, 'log-in-main', 'Log in / Main']);
  assert.equal(r.spec.model, 'figma');
  assert.equal(conv([], { name: 'Frame 3', opts: { index: 4 } }).screen.id, 's4');
  assert.equal(conv([], { name: 'Home', opts: { index: 2, taken: new Set(['home']) } }).screen.id, 's2');
  assert.deepEqual(r.screen.fontSubs, []);
});

// ---- paint ----
test('colours as rgb() / rgba(); radius px; strokes per side; drop shadow as CSS', () => {
  const r = conv([N('FRAME', 'Card', {
    fills: [solid(1, 1, 1, { opacity: 0.5 })], radius: [8, 8, 0, 0],
    strokes: [solid(0.898, 0.9059, 0.9216)], sw: [1, 0, 2, 0], sa: 'INSIDE',
    effects: [{ type: 'DROP_SHADOW', x: 0, y: 4, blur: 8, spread: 0, color: { r: 0, g: 0, b: 0, a: 0.1 } }, { type: 'INNER_SHADOW', x: 1, y: 1, blur: 0, spread: 0, color: { r: 1, g: 0, b: 0, a: 1 } }],
  })]);
  const p = r.spec.kids[0].paint;
  assert.equal(p.bg, 'rgba(255, 255, 255, 0.5)');
  assert.deepEqual(p.radius, ['8px', '8px', '0px', '0px']);
  assert.deepEqual(p.border, [{ w: 1, style: 'solid', color: 'rgb(229, 231, 235)' }, { w: 0, style: 'solid', color: 'rgb(229, 231, 235)' }, { w: 2, style: 'solid', color: 'rgb(229, 231, 235)' }, { w: 0, style: 'solid', color: 'rgb(229, 231, 235)' }]);
  assert.equal(p.shadow, 'rgba(0, 0, 0, 0.1) 0px 4px 8px 0px, rgb(255, 0, 0) 1px 1px 0px 0px inset');
  assert.deepEqual(r.screen.tree.kids[0].paint, p);
});
test('dashed stroke -> dashed; linear gradient -> bgImage linear-gradient', () => {
  const r = conv([N('FRAME', 'Card', {
    strokes: [solid(0, 0, 0)], sw: [1, 1, 1, 1], dash: [4, 4],
    fills: [{ type: 'GRADIENT_LINEAR', stops: [{ pos: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { pos: 1, color: { r: 0, g: 0, b: 1, a: 1 } }], transform: [[1, 0, 0], [0, 1, 0]] }],
  })]);
  const p = r.spec.kids[0].paint;
  assert.equal(p.border[0].style, 'dashed');
  assert.equal(p.bgImage, 'linear-gradient(90deg, rgb(255, 0, 0) 0%, rgb(0, 0, 255) 100%)');
});
for (const [what, o] of [
  ['mask', { isMask: true }],
  ['boolean', { type: 'BOOLEAN_OPERATION' }],
  ['blend', { blend: 'MULTIPLY' }],
  ['two solid fills', { fills: [solid(1, 0, 0), solid(0, 1, 0, { opacity: 0.5 })] }],
]) {
  test(`raster: ${what} -> t:'I' with the node's PNG, noted`, () => {
    const n = N(o.type || 'FRAME', 'Blob', { raster: 'feedbeef', kids: [N('TEXT', 'Inner', { segs: [] })], ...o });
    const r = conv([n], { images: { feedbeef: 'AAAA' } });
    const s = r.spec.kids[0];
    assert.deepEqual([s.t, s.src, s.kids], ['I', 'images/feedbeef.png', undefined]);
    assert.equal(r.screen.tree.kids[0].kind, 'image');
    assert.ok(r.notes.includes('raster: Blob'));
  });
}

// ---- text ----
test('text: runs from segments, font of the first segment', () => {
  const seg = (chars, o = {}) => ({ chars, font: { family: 'Inter', style: 'Regular' }, size: 16, weight: 400, lh: { unit: 'PIXELS', value: 24 }, ls: { unit: 'PIXELS', value: 0.5 }, deco: 'NONE', case: 'ORIGINAL', fill: solid(0.0667, 0.0941, 0.1529), style: '', ...o });
  const r = conv([N('TEXT', 'Title', { layout: { sh: 'FILL', sv: 'HUG' }, txt: { ah: 'CENTER', av: 'TOP', auto: 'HEIGHT' }, segs: [
    seg('Hello '), seg('world\nagain', { font: { family: 'Inter', style: 'Bold' }, weight: 700, deco: 'UNDERLINE', case: 'UPPER', fill: solid(1, 0, 0) }),
  ] })]);
  const s = r.spec.kids[0];
  assert.deepEqual(s.font, { ff: 'Inter', fs: '16px', fw: '400', fst: 'normal', lh: 24, ls: '0.5px', c: 'rgb(17, 24, 39)', td: 'none', tt: 'none', ta: 'center', ws: 'normal' });
  assert.deepEqual(s.runs, [{ t: 'Hello ' }, { t: 'world', s: { fw: '700', c: 'rgb(255, 0, 0)', td: 'underline', tt: 'uppercase' } }, { br: 1 }, { t: 'again', s: { fw: '700', c: 'rgb(255, 0, 0)', td: 'underline', tt: 'uppercase' } }]);
  assert.deepEqual(s.sz, ['FILL', 'HUG']);
  assert.equal(s.t, 'T');
  assert.deepEqual(r.screen.tree.kids[0].runs, s.runs);
});
test('text: percent line height and letter spacing are turned into px; empty text is an empty frame', () => {
  const r = conv([
    N('TEXT', 'A', { segs: [{ chars: 'x', font: { family: 'Inter', style: 'Italic' }, size: 20, weight: 400, lh: { unit: 'PERCENT', value: 150 }, ls: { unit: 'PERCENT', value: 10 }, deco: 'STRIKETHROUGH', case: 'LOWER', fill: solid(0, 0, 0), style: '' }] }),
    N('TEXT', 'B', { segs: [] }),
  ]);
  const f = r.spec.kids[0].font;
  assert.deepEqual([f.lh, f.ls, f.fst, f.td, f.tt], [30, '2px', 'italic', 'line-through', 'lowercase']);
  assert.equal(r.spec.kids[1].t, 'F');
  assert.equal(r.screen.tree.kids[1].kind, 'frame');
});

// ---- determinism / fixture / downstream ----
test('same input -> same bytes; the mini fixture converts without throwing', () => {
  const reads = JSON.parse(readFileSync(new URL('./fixtures/figma-read-mini.json', import.meta.url), 'utf8'));
  assert.equal(reads.length, 2);
  const once = () => JSON.stringify(reads.map((r, index) => toScreen(r, { index })));
  assert.equal(once(), once());
  assert.equal(JSON.stringify(figmaDecl(reads)), JSON.stringify(figmaDecl(reads)));
});
test('inventory and components run on the output unchanged', () => {
  const reads = JSON.parse(readFileSync(new URL('./fixtures/figma-read-mini.json', import.meta.url), 'utf8'));
  const outs = reads.map((r, index) => toScreen(r, { index }));
  const inv = inventory(outs.map(({ screen, spec }) => ({ screen, spec })));
  assert.ok(inv.uses.some((u) => u.cat === 'color' && u.token === 'color/primary'));
  const decl = { version: 1, classes: figmaDecl(reads).classes, keep: {}, drop: [] };
  const cmp = findComponents(outs.map(({ screen, spec }) => ({ screen, spec })), { decl });
  assert.ok(cmp.components.some((c) => c.name === 'Button'));
});
test('a real read of the fake Figma converts', async () => {
  const fig = makeFakeFigma({ dynamicPage: true });
  await fig.loadFontAsync({ family: 'Inter', style: 'Regular' });
  const home = fig.createFrame();
  home.name = 'Home'; home.resize(375, 812); home.layoutMode = 'VERTICAL'; home.itemSpacing = 12;
  home.fills = [solid(1, 1, 1)];
  const t = fig.createText(); home.appendChild(t); t.characters = 'Hello';
  const mk = (n) => { const f = fig.createFrame(); f.name = 'State=' + n; return fig.createComponentFromNode(f); };
  const set = fig.combineAsVariants([mk('Enabled'), mk('Disabled')], fig.currentPage);
  set.name = 'Button';
  home.appendChild(set.children[1].createInstance());
  const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
  const r = checkRead(await new AsyncFn('figma', readScreenPayload(home.id))(fig));
  const out = toScreen(r, { index: 0 });
  assert.equal(out.screen.id, 'home');
  assert.deepEqual(out.screen.tree.kids.map((k) => [k.kind, k.tag]), [['text', 'span'], ['frame', 'button']]);
  assert.ok(out.screen.tree.kids[1].cls.split(' ').includes('is-disabled'));
});

test('figmaDecl / vars: names that are Object.prototype members do not break', () => {
  const set = (name) => N('INSTANCE', name, { inst: { main: 'Size=L', set: name, props: { Size: 'L' } } });
  const d = figmaDecl([read(screenOf([set('Constructor'), set('toString')]))]);
  assert.deepEqual(Object.keys(d.classes).sort(), ['constructor', 'tostring']);
  const r = conv([], { file: { vars: [{ id: 'V:1', name: 'constructor', type: 'FLOAT', value: 4 }] } });
  assert.deepEqual(r.screen.vars.constructor, { value: '4px', uses: 0 });
  assert.ok(!r.notes.some((n) => /used twice/.test(n)));
});
test('text: a non-solid text fill is drawn black and noted', () => {
  const r = conv([N('TEXT', 'Grad', { segs: [{ chars: 'x', font: { family: 'Inter', style: 'Regular' }, size: 16, weight: 400, lh: { unit: 'AUTO' }, ls: { unit: 'AUTO' }, deco: 'NONE', case: 'ORIGINAL', fill: { type: 'GRADIENT_LINEAR', stops: [] }, style: '' }] })]);
  assert.ok(r.notes.some((n) => /text fill GRADIENT_LINEAR/.test(n)));
  assert.deepEqual(r.spec.kids[0].paint.unsupported, [{ prop: 'text fill', value: 'GRADIENT_LINEAR' }]);
});
