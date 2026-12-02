// Tests of core/sample-zip.mjs: safe zip listing and extraction (names, limits, skipped entries, encodings).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { extractZip, listZip, ZIP_LIMITS } from '../core/sample-zip.mjs';
import { makeZip } from './zip-helper.mjs';

function setup(entries) {
  const root = mkdtempSync(join(tmpdir(), 'vd-zip-'));
  const zip = join(root, 'a.zip');
  writeFileSync(zip, makeZip(entries));
  return { zip, dest: join(root, 'out') };
}
const empty = (dest) => !existsSync(dest) || readdirSync(dest).length === 0;

test('limits are the documented values', () => {
  assert.deepEqual(ZIP_LIMITS, { maxFiles: 2000, maxBytes: 200 * 1024 * 1024 });
});

test('extracts a stored and a deflated file with the same content', () => {
  const { zip, dest } = setup([
    { name: 'a/one.html', data: '<p>one</p>', method: 0 },
    { name: 'b.txt', data: 'two '.repeat(100), method: 8 },
  ]);
  const out = extractZip(zip, dest);
  assert.deepEqual(out.sort(), ['a/one.html', 'b.txt']);
  assert.equal(readFileSync(join(dest, 'a/one.html'), 'utf8'), '<p>one</p>');
  assert.equal(readFileSync(join(dest, 'b.txt'), 'utf8'), 'two '.repeat(100));
});

test('listZip reports name, size, method, offset, isDir', () => {
  const l = listZip(makeZip([{ name: 'd/', data: '', method: 0 }, { name: 'd/x', data: 'abc', method: 8 }]));
  assert.equal(l.length, 2);
  assert.equal(l[0].isDir, true);
  assert.deepEqual([l[1].name, l[1].size, l[1].method, l[1].isDir], ['d/x', 3, 8, false]);
  assert.equal(l[0].offset, 0);
});

test('unsupported method names the entry', () => {
  const buf = makeZip([{ name: 'x.bin', data: 'abc', method: 0 }]);
  const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  buf.writeUInt16LE(12, cd + 10);
  assert.throws(() => listZip(buf), /x\.bin/);
});

for (const [label, name, extra] of [
  ['parent path', '../evil.txt', {}],
  ['nested parent', 'a/../../evil.txt', {}],
  ['absolute path', '/etc/evil.txt', {}],
  ['drive letter', 'C:/evil.txt', {}],
  ['backslash parent', '..\\evil.txt', {}],
  ['symlink', 'link', { symlink: true }],
]) {
  test(`unsafe entry (${label}) throws and writes nothing`, () => {
    const { zip, dest } = setup([{ name: 'ok.txt', data: 'fine', method: 8 }, { name, data: 'x', method: 8, ...extra }]);
    assert.throws(() => extractZip(zip, dest), /zip entry not allowed/);
    assert.ok(empty(dest));
  });
}

test('too many files throws and writes nothing', () => {
  const { zip, dest } = setup([{ name: 'a', data: '1' }, { name: 'b', data: '2' }]);
  assert.throws(() => extractZip(zip, dest, { maxFiles: 1, maxBytes: 1000 }), /zip too large/);
  assert.ok(empty(dest));
});

test('too many bytes throws and writes nothing', () => {
  const { zip, dest } = setup([{ name: 'a', data: 'x'.repeat(50) }, { name: 'b', data: 'y'.repeat(60) }]);
  assert.throws(() => extractZip(zip, dest, { maxFiles: 10, maxBytes: 100 }), /zip too large/);
  assert.ok(empty(dest));
});

test('__MACOSX and .DS_Store entries are skipped', () => {
  const { zip, dest } = setup([
    { name: '__MACOSX/a', data: 'junk' },
    { name: 'd/.DS_Store', data: 'junk' },
    { name: 'real.txt', data: 'ok' },
  ]);
  assert.deepEqual(extractZip(zip, dest), ['real.txt']);
  assert.deepEqual(readdirSync(dest), ['real.txt']);
});

test('UTF-8 names (bit 11) are kept', () => {
  const { zip, dest } = setup([{ name: 'tổng_quan/code.html', data: '<b>x</b>', utf8: true }]);
  assert.deepEqual(extractZip(zip, dest), ['tổng_quan/code.html']);
  assert.equal(readFileSync(join(dest, 'tổng_quan/code.html'), 'utf8'), '<b>x</b>');
});

test('CP437 names (no bit 11) are decoded', () => {
  const { zip, dest } = setup([{ name: 'café/ñ.txt', data: 'k', utf8: false }]);
  assert.deepEqual(extractZip(zip, dest), ['café/ñ.txt']);
});

test('directory entries are not returned; corrupt zip throws', () => {
  const { zip, dest } = setup([{ name: 'd/', data: '', method: 0 }, { name: 'd/f', data: 'z' }]);
  assert.deepEqual(extractZip(zip, dest), ['d/f']);
  assert.throws(() => listZip(Buffer.from('not a zip at all')), /zip/i);
});
