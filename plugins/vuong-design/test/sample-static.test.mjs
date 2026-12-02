// Tests for core/sample-static.mjs: theme files of a code sample read as plain text into stats (source 'static').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readStaticTheme } from '../core/sample-static.mjs';

const dir = mkdtempSync(join(tmpdir(), 'vd-static-'));
const put = (name, text) => { writeFileSync(join(dir, name), text); return name; };
const has = (rows, key, n) => (rows || []).some(([k, c]) => k === key && (n === undefined || c === n));

test('css: variables, colours, font, radius', () => {
  const f = put('a.css', ':root{--color-primary:#00288E}\n.btn{border-radius:9999px;font-family:"Be Vietnam Pro",sans-serif;color:rgb(255, 0, 0)}');
  const s = readStaticTheme([f], dir);
  assert.equal(s.source, 'static');
  assert.ok(has(s.fill, '#00288e', 1));
  assert.ok(has(s.fill, '#ff0000', 1));
  assert.deepEqual(s.colorVar, [['--color-primary', 1]]);
  assert.ok(has(s.radius, '9999', 1));
  assert.deepEqual(s.font, [['Be Vietnam Pro', 1]]);
});

test('css: icon and generic fonts skipped, units, gap / pad / shadow / type / tracking', () => {
  const f = put('b.scss', `// comment #123456
.i{font-family:'Material Symbols Outlined'} .g{font-family:sans-serif}
.a{gap:8px;padding:8px 16px;border-radius:50%;box-shadow:0 1px 2px rgba(0,0,0,.1);letter-spacing:0.05em}
.b{gap:4px 12px;border-radius:0.5rem;font-size:14px;line-height:20px;font-weight:600}
.c{border-radius:2vw;gap:var(--x);padding:calc(1px + 2px)}`);
  const s = readStaticTheme([f], dir);
  assert.equal(s.font, undefined);
  assert.ok(has(s.gap, '8', 1) && has(s.gap, '4', 1) && has(s.gap, '12', 1));
  assert.equal(s.gap.length, 3);
  assert.deepEqual(s.pad, [['8 16', 1]]);
  assert.ok(has(s.radius, '50%', 1) && has(s.radius, '8', 1));
  assert.equal(s.radius.length, 2);
  assert.ok(has(s.shadow, '0 1px 2px rgba(0,0,0,.1)', 1));
  assert.deepEqual(s.type, [['14/20 600', 1]]);
  assert.deepEqual(s.tracking, [['0.8', 1]]);
  assert.ok(!has(s.fill, '#123456'));
});

test('tailwind config: type, colours, fontFamily, radius, spacing; never executed', () => {
  const f = put('tailwind.config.js', `process.exit(1);
module.exports = { theme: { extend: {
  colors: { 'primary': '#00288E', surface: "rgb(1,2,3)" },
  fontFamily: { sans: ['Be Vietnam Pro', 'sans-serif'], mono: ['Material Icons', 'x'] },
  fontSize: { 'label-md': ['12px', { lineHeight: '16px', fontWeight: '600' }], body: ['1rem', '1.5rem'] },
  borderRadius: { lg: '0.5rem', full: '9999px' },
  spacing: { gutter: '24px', xs: '4px' }
} } }`);
  const s = readStaticTheme([f], dir);
  assert.ok(has(s.type, '12/16 600', 1));
  assert.ok(has(s.type, '16/24 400', 1));
  assert.ok(has(s.fill, '#00288e', 1) && has(s.fill, '#010203', 1));
  assert.ok(has(s.colorVar, 'primary', 1) && has(s.colorVar, 'surface', 1));
  assert.deepEqual(s.font, [['Be Vietnam Pro', 1]]);
  assert.ok(has(s.radius, '8', 1) && has(s.radius, '9999', 1));
  assert.ok(has(s.gap, '24', 1) && has(s.gap, '4', 1));
});

test('empty list, unreadable and value-less files -> null', () => {
  assert.equal(readStaticTheme([], dir), null);
  assert.equal(readStaticTheme(['missing.css'], dir), null);
  assert.equal(readStaticTheme([put('empty.css', '.a{display:block}')], dir), null);
});

test('pasted css in a .txt or extension-less file is read as css', () => {
  for (const name of ['x.txt', 'pasted']) {
    const s = readStaticTheme([put(name, ':root{--a:#fff}')], dir);
    assert.ok(has(s.fill, '#ffffff', 1));
    assert.deepEqual(s.colorVar, [['--a', 1]]);
  }
});

test('merges several files', () => {
  const s = readStaticTheme([put('c1.css', '.a{border-radius:4px}'), put('c2.css', '.a{border-radius:4px}')], dir);
  assert.ok(has(s.radius, '4', 2));
});

test('large pathological files finish fast', () => {
  const cases = {
    'p1.css': 'a:'.repeat(150000),
    'p2.css': 'rgb('.repeat(60000) + '#' + 'a'.repeat(100000),
    'p3.js': 'fontFamily{'.repeat(25000),
    'p4.js': "'" + 'a'.repeat(150000) + ": '#fff",
    'p5.css': '.x{gap:' + '8px '.repeat(70000) + '}',
    'p6.js': 'borderRadius: {'.repeat(20000) + 'fontSize: ['.repeat(10000),
  };
  for (const [name, text] of Object.entries(cases)) {
    const t = Date.now();
    readStaticTheme([put(name, text)], dir);
    assert.ok(Date.now() - t < 1000, `${name} took ${Date.now() - t} ms`);
  }
});
