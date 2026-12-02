import test from 'node:test';
import assert from 'node:assert/strict';
import { TOP_N, newCounts, bump, normColor, typeKey, toStats, mergeStats } from '../core/sample-stats.mjs';
import { isIconFont } from '../core/font-map.mjs';

test('normColor: css strings, hex, figma rgb, opacity, transparent', () => {
  assert.equal(normColor('rgb(0, 40, 142)'), '#00288e');
  assert.equal(normColor('rgba(255,255,255,0.85)'), '#ffffffd9');
  assert.equal(normColor({ r: 1, g: 1, b: 1 }, 0.5), '#ffffff80');
  assert.equal(normColor('rgba(0,0,0,0)'), null);
  assert.equal(normColor('#ABC'), '#aabbcc');
  assert.equal(normColor('not a colour'), null);
  assert.equal(normColor(null), null);
});

test('typeKey: size/lineHeight/weight forms', () => {
  assert.equal(typeKey({ size: 14, lineHeight: 20, weight: 'SemiBold' }), '14/20 600');
  assert.equal(typeKey({ size: '13.3333px', lineHeight: 'normal', weight: '400' }), '13.33/auto 400');
  assert.equal(typeKey({ size: 12, lineHeight: 16, weight: 'Bold Italic' }), '12/16 700 italic');
  assert.equal(typeKey({ size: 12, lineHeight: 'AUTO', weight: 500 }), '12/auto 500');
});

test('isIconFont', () => {
  assert.equal(isIconFont('"Material Symbols Outlined"'), true);
  assert.equal(isIconFont('Material Icons Round'), true);
  assert.equal(isIconFont('Font Awesome 6 Free'), true);
  assert.equal(isIconFont('bootstrap-icons'), true);
  assert.equal(isIconFont('remixicon'), true);
  assert.equal(isIconFont('Phosphor-Bold'), true);
  assert.equal(isIconFont('Lucide Icons'), true);
  assert.equal(isIconFont('Be Vietnam Pro'), false);
});

test('bump skips empty values and adds weight', () => {
  const c = newCounts();
  bump(c, 'fill', '', 1); bump(c, 'fill', null); bump(c, 'fill', '#fff'); bump(c, 'fill', '#fff', 4);
  assert.deepEqual([...c.fill], [['#fff', 5]]);
  assert.equal(c.nodes, 0); assert.equal(c.chars, 0);
});

test('toStats: top N, order, empty tables dropped', () => {
  const c = newCounts();
  for (let i = 0; i < 20; i++) bump(c, 'fill', `#0000${String(i).padStart(2, '0')}`, i + 1);
  c.nodes = 7;
  const s = toStats(c, { source: 'measured' });
  assert.equal(s.v, 1); assert.equal(s.source, 'measured'); assert.equal(s.nodes, 7);
  assert.equal(s.fill.length, TOP_N);
  assert.deepEqual(s.fill[0], ['#000019', 20]);
  assert.equal('stroke' in s, false);
});

test('toStats: ties order by value', () => {
  const c = newCounts(); bump(c, 'gap', '8'); bump(c, 'gap', '4');
  assert.deepEqual(toStats(c, { source: 'static' }).gap, [['4', 1], ['8', 1]]);
});

test('mergeStats sums by value and nodes', () => {
  const a = { v: 1, source: 'measured', nodes: 2, chars: 5, fill: [['#ffffff', 3]] };
  const b = { v: 1, source: 'measured', nodes: 4, chars: 1, fill: [['#ffffff', 2], ['#000000', 1]] };
  const m = mergeStats([a, b]);
  assert.deepEqual(m.fill, [['#ffffff', 5], ['#000000', 1]]);
  assert.equal(m.nodes, 6); assert.equal(m.chars, 6); assert.equal(m.source, 'measured');
});

test('typeKey: unmappable style name stays in the key, missing weight is 400', () => {
  assert.equal(typeKey({ size: 14, lineHeight: 20, weight: 'Book' }), '14/20 Book');
  assert.equal(typeKey({ size: 14, lineHeight: 20, weight: 'Heavy' }), '14/20 Heavy');
  assert.equal(typeKey({ size: 14, lineHeight: 20 }), '14/20 400');
  assert.equal(typeKey({ size: 14, lineHeight: 20, weight: '' }), '14/20 400');
  assert.equal(typeKey({ size: 14, lineHeight: 20, weight: null }), '14/20 400');
});

test('padKey collapses like CSS shorthand; shadowKey one layer', async () => {
  const { padKey, shadowKey } = await import('../core/sample-stats.mjs');
  assert.equal(padKey(8, 8, 8, 8), '8');
  assert.equal(padKey('8px', 16, 8, 16), '8 16');
  assert.equal(padKey(8, 16, 4, 16), '8 16 4');
  assert.equal(padKey(8, 16, 4, 2), '8 16 4 2');
  assert.equal(padKey(0, 0, 0, 0), '');
  assert.equal(shadowKey({ x: 0, y: 4, blur: 8, color: 'rgba(0,0,0,0.1)' }), '0 4 8 0 #0000001a');
  assert.equal(shadowKey({ x: 0, y: 0, blur: 4, spread: 1, color: '#f00', inset: true }), 'inset 0 0 4 1 #ff0000');
  assert.equal(shadowKey({ x: 0, y: 0, blur: 4, color: 'rgba(0,0,0,0)' }), null);
});
