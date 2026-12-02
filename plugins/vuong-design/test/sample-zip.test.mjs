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

// Crafted zips: patch fields of a well-formed archive.
function craft(entries, patch) {
  const buf = makeZip(entries);
  const cd = buf.indexOf(Buffer.from([0x50, 0x4b, 1, 2]));
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  patch(buf, { cd, eocd });
  const root = mkdtempSync(join(tmpdir(), 'vd-zip-'));
  const zip = join(root, 'c.zip');
  writeFileSync(zip, buf);
  return { zip, dest: join(root, 'out') };
}

for (const [label, entries] of [
  ['duplicate name', [{ name: 'a.txt', data: '1' }, { name: 'a.txt', data: '2' }]],
  ['duplicate after normalising', [{ name: 'a.txt', data: '1' }, { name: './a.txt', data: '2' }]],
  ['file then directory of the same name', [{ name: 'ok.txt', data: '0' }, { name: 'a', data: '1' }, { name: 'a/b', data: '2' }]],
  ['directory file entry before the file', [{ name: 'a/b', data: '2' }, { name: 'a', data: '1' }]],
  ['name that is the base directory', [{ name: 'ok.txt', data: '0' }, { name: '.', data: 'x' }]],
]) {
  test(`conflict (${label}) throws and writes nothing`, () => {
    const { zip, dest } = setup(entries);
    assert.throws(() => extractZip(zip, dest), /zip entry not allowed/);
    assert.ok(empty(dest));
  });
}

test('real size larger than declared is refused (inflate cap) and writes nothing', () => {
  const { zip, dest } = craft(
    [{ name: 'ok.txt', data: 'fine' }, { name: 'bomb.txt', data: 'a'.repeat(100000) }],
    (b, { cd }) => {
      const second = b.indexOf(Buffer.from([0x50, 0x4b, 1, 2]), cd + 4);
      b.writeUInt32LE(10, second + 24);
    });
  assert.throws(() => extractZip(zip, dest), /bomb\.txt/);
  assert.ok(empty(dest));
});

test('real size smaller than declared (size mismatch) is refused', () => {
  const { zip, dest } = craft([{ name: 'm.txt', data: 'hello' }], (b, { cd }) => b.writeUInt32LE(50, cd + 24));
  assert.throws(() => extractZip(zip, dest), /size mismatch: m\.txt/);
  assert.ok(empty(dest));
});

test('stored entry whose compressed size differs from size is a mismatch', () => {
  const { zip, dest } = craft([{ name: 's.txt', data: 'hello', method: 0 }], (b, { cd }) => b.writeUInt32LE(3, cd + 24));
  assert.throws(() => extractZip(zip, dest), /size mismatch: s\.txt/);
});

test('encrypted entry is refused naming it', () => {
  const { zip, dest } = craft([{ name: 'e.txt', data: 'x' }], (b, { cd }) => b.writeUInt16LE(b.readUInt16LE(cd + 8) | 1, cd + 8));
  assert.throws(() => extractZip(zip, dest), /encrypted: e\.txt/);
  assert.ok(empty(dest));
});

test('zip64 archive is refused', () => {
  const { zip, dest } = craft([{ name: 'z.txt', data: 'x' }], (b, { eocd }) => b.writeUInt16LE(0xffff, eocd + 10));
  assert.throws(() => extractZip(zip, dest), /zip64/);
});

test('truncated compressed data is refused naming the entry', () => {
  const { zip, dest } = craft([{ name: 't.txt', data: 'abc '.repeat(500) }], (b, { cd }) => b.writeUInt32LE(2, cd + 20));
  assert.throws(() => extractZip(zip, dest), /t\.txt/);
  assert.ok(empty(dest));
});

test('bad local header is refused naming the entry', () => {
  const { zip, dest } = craft([{ name: 'l.txt', data: 'x' }], (b) => b.writeUInt32LE(0, 0));
  assert.throws(() => extractZip(zip, dest), /bad local header: l\.txt/);
  assert.ok(empty(dest));
});

test('local header offset outside the file is refused', () => {
  const { zip, dest } = craft([{ name: 'o.txt', data: 'x' }], (b, { cd }) => b.writeUInt32LE(0x7fffffff, cd + 42));
  assert.throws(() => extractZip(zip, dest), /o\.txt/);
});
