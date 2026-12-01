// SVG pictures (core/figma-svgimg.mjs): an <img> of an SVG data URI, or an inline svg off its box's proportions, is
// built as vectors in the image frame (figma-runtime.js paint), scaled and placed as the browser draws it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { svgImage, svgOffRatio, decodeSvgUri } from '../core/figma-svgimg.mjs';
import { encodeScreen, planBatches, newTables } from '../core/figma-encode.mjs';
import { makeFakeFigma } from './fake-figma.mjs';

const RUNTIME = readFileSync(new URL('../core/figma-runtime.js', import.meta.url), 'utf8');
const AsyncFunction = (async () => {}).constructor;
const run = (code, figma) => new AsyncFunction('figma', code)(figma);

const MAP = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 700" preserveAspectRatio="xMidYMid slice"><path d="M0 0h1200v700H0z" fill="#eef1e6"/><path d="M0 520h1200" stroke="#cfe3ef"/></svg>';
const URI = 'data:image/svg+xml,' + encodeURIComponent(MAP);

test('svgImage: url-encoded and base64 data URIs; preserveAspectRatio / object-fit decide the scaling', () => {
  assert.equal(decodeSvgUri('data:image/png;base64,AAAA'), null);
  assert.equal(decodeSvgUri('data:image/svg+xml;base64,' + Buffer.from(MAP).toString('base64')), MAP);
  const a = svgImage(URI, { fit: 'fill', w: 390, h: 200 });
  assert.deepEqual(a.v, ['c', 0.5, 0.5], 'slice = cover');
  assert.match(a.svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="0 0 1200 700" width="1200" height="700">/);
  assert.ok(!/preserveAspectRatio/.test(a.svg));
  assert.deepEqual(svgImage(URI.replace('xMidYMid%20slice', 'xMaxYMin%20meet'), { w: 390, h: 200 }).v, ['t', 1, 0]);
  assert.deepEqual(svgImage(URI.replace('%20preserveAspectRatio%3D%22xMidYMid%20slice%22', ''), { w: 390, h: 200 }).v, ['t', 0.5, 0.5], 'default meet');
  assert.deepEqual(svgImage(URI, { fit: 'contain', pos: '0% 100%' }).v, ['t', 0, 1], 'object-fit wins over the svg');
  assert.deepEqual(svgImage(URI, { fit: 'none' }).v, ['n', 0.5, 0.5]);
  assert.match(svgImage(URI.replace('xMidYMid%20slice', 'none'), { w: 390, h: 200 }).err, /preserveAspectRatio none/);
  assert.deepEqual(svgImage(URI.replace('xMidYMid%20slice', 'none'), { w: 600, h: 350 }).v[0], 't', 'none at the same proportions');
  assert.match(svgImage('<?xml version="1.0"?><svg width="40" height="20"><path d="M0 0"/></svg>', { inline: true }).svg, /^<svg [^>]*viewBox="0 0 40 20" width="40" height="20">/);
  assert.match(svgImage('<svg><path/></svg>', { inline: true }).err, /no viewBox/);
  assert.equal(svgImage('https://x/a.png', {}), null);
  assert.equal(svgOffRatio(MAP, 390, 200), true);
  assert.equal(svgOffRatio('<svg viewBox="0 0 24 24"></svg>', 20, 20), false, 'an icon stays an icon');
});

// a screen with two uses of the same picture (an <img> and an inline svg) and an icon
const spec = () => ({
  id: 'n', t: 'F', w: 390, h: 500, sz: ['FIXED', 'FIXED'], paint: { bg: 'rgb(255, 255, 255)' },
  kids: [
    { id: 'n.0', t: 'I', w: 390, h: 200, x: 0, y: 0, sz: ['FIXED', 'FIXED'], src: URI, fit: 'fill', pos: '50% 50%', paint: {} },
    { id: 'n.1', t: 'V', w: 390, h: 200, x: 0, y: 200, sz: ['FIXED', 'FIXED'], icon: { svg: MAP, color: 'rgb(0, 0, 0)' }, paint: {} },
    { id: 'n.2', t: 'V', w: 20, h: 20, x: 0, y: 420, sz: ['FIXED', 'FIXED'], icon: { svg: '<svg viewBox="0 0 24 24"><path d="M0 0h24v24z" fill="#ff0000"/></svg>', color: 'rgb(0, 0, 0)' }, paint: {} },
  ],
});

test('runtime: an svg picture is vectors in its frame, scaled to cover and centred, clipped; one parse per call, no master left', async () => {
  const tables = newTables([]);
  const enc = encodeScreen(spec(), { screen: 'S-01-M', file: 'f.html', W: [390, 510], map: {}, svgDefs: {}, tables });
  const [b] = planBatches([enc], { runtime: RUNTIME });
  assert.equal(b.code.includes(URI), false, 'the decoded markup is sent, not the data URI');
  const fig = makeFakeFigma();
  let parsed = 0;
  const cn = fig.createNodeFromSvg.bind(fig);
  fig.createNodeFromSvg = (s) => { if (/1200/.test(s)) parsed++; return cn(s); };
  const r = await run(b.code, fig);
  const sc = r.screens[0];
  assert.deepEqual([sc.errors, sc.unsupported], [[], undefined]);
  assert.equal(parsed, 1, 'the map is parsed once and cloned for its second use');
  const pg = fig.root.children.find((p) => p.name === 'Screens');
  assert.deepEqual(pg.children.map((c) => c.name), ['S-01-M'], 'no master left on the page');
  const root = pg.children[0];
  const [img, inl, icon] = root.children;
  for (const f of [img, inl]) {
    assert.equal(f.type, 'FRAME');
    assert.equal(f.clipsContent, true);
    assert.ok(!(f.fills || []).some((p) => p.type === 'IMAGE'));
    assert.ok(f.children.length >= 1 && f.children.every((c) => c.type === 'VECTOR'), 'vectors only: the scan skips them as an icon');
    // cover: scale max(390/1200, 200/700) = 0.325 -> 390 x 227.5, centred: y -13.75
    assert.deepEqual(f.children.map((c) => [c.x, c.y]), f.children.map(() => [0, -13.75]));
    assert.deepEqual([f.width, f.height], [390, 200]);
  }
  assert.ok(icon.children.length && icon.width === 20, 'a plain icon is still built the icon way');
});
