// Tests of core/sample-sources.mjs: Figma links, kind detection (incl. pasted .txt), txt splitting, dir picking, ids, expansion.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseFigmaLink, detectKind, splitHtmlTxt, pickDirEntries, sourceId, expandSource } from '../core/sample-sources.mjs';
import { makeZip } from './zip-helper.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'vd-src-'));
const put = (root, rel, data = 'x') => {
  const p = join(root, rel);
  mkdirSync(join(p, '..'), { recursive: true });
  writeFileSync(p, data);
  return p;
};

test('parseFigmaLink: design, file, branch, node id, non-figma', () => {
  assert.deepEqual(parseFigmaLink('https://www.figma.com/design/AbCdEf0123456789xyZ/x?node-id=2-2248&t=a'),
    { fileKey: 'AbCdEf0123456789xyZ', nodeId: '2:2248' });
  assert.deepEqual(parseFigmaLink('https://figma.com/file/KEY123/name'), { fileKey: 'KEY123', nodeId: null });
  assert.deepEqual(parseFigmaLink('https://www.figma.com/design/MAIN1/branch/BR2/name?node-id=1-2'),
    { fileKey: 'BR2', nodeId: '1:2' });
  assert.equal(parseFigmaLink('https://example.com'), null);
  assert.equal(parseFigmaLink('/tmp/a.html'), null);
});

test('splitHtmlTxt: stitch layout with comment labels', () => {
  const r = splitHtmlTxt('<!-- A — Mobile -->\n<!DOCTYPE html><html></html>\n\n<!-- B -->\n<!DOCTYPE html><html></html>');
  assert.equal(r.length, 2);
  assert.deepEqual(r.map((p) => p.label), ['A — Mobile', 'B']);
  assert.ok(r[0].html.startsWith('<!DOCTYPE html>') && !r[0].html.includes('B'));
});

test('splitHtmlTxt: html without doctype and label; case-insensitive; chatter dropped', () => {
  const one = splitHtmlTxt('<html><body>x</body></html>');
  assert.deepEqual(one.map((p) => p.label), ['page 1']);
  const two = splitHtmlTxt('here it is:\n<HTML><body>a</body></HTML>\nand the next:\n<html><body>b</body></html>\nthanks');
  assert.equal(two.length, 2);
  assert.ok(two[0].html.includes('a') && !two[0].html.includes('next'));
  assert.ok(!two[1].html.includes('thanks'));
  const mixed = splitHtmlTxt('<!doctype html>\n<html><body>a</body></html>\n<!DOCTYPE html>\n<html><body>b</body></html>');
  assert.equal(mixed.length, 2, 'doctype followed by html is one page');
});

test('splitHtmlTxt: truncated page without </html> keeps its text but not the next label', () => {
  const r = splitHtmlTxt('<html><body>a\n<!-- next -->\n<html><body>b</body></html>');
  assert.equal(r.length, 2);
  assert.equal(r[1].label, 'next');
  assert.ok(!r[0].html.includes('next'));
});

test('splitHtmlTxt: fragment gets wrapped; empty text gives nothing', () => {
  const r = splitHtmlTxt('<div class="card">x</div><style>.card{color:red}</style>');
  assert.equal(r.length, 1);
  assert.equal(r[0].label, 'page 1');
  assert.ok(/^<!doctype html><html><body>/i.test(r[0].html) && r[0].html.endsWith('</body></html>'));
  assert.deepEqual(splitHtmlTxt('  \n '), []);
});

test('detectKind: kinds by link, extension and pasted .txt content', () => {
  const d = tmp();
  assert.equal(detectKind('https://www.figma.com/design/K/x'), 'figma');
  assert.equal(detectKind(put(d, 'a.ZIP')), 'zip');
  assert.equal(detectKind(d), 'dir');
  assert.equal(detectKind(put(d, 'a.html')), 'html');
  assert.equal(detectKind(put(d, 'b.htm')), 'html');
  assert.equal(detectKind(put(d, 'c.txt', ':root{--c:#fff}')), 'txt-css');
  assert.equal(detectKind(put(d, 'd.txt', '.a { color: red; }\n.b { margin: 0 }')), 'txt-css');
  assert.equal(detectKind(put(d, 'e.txt', 'Use blue buttons and a calm look.')), 'doc');
  assert.equal(detectKind(put(d, 'f.txt', 'x\n<!doctype HTML><html></html>')), 'txt-html');
  assert.equal(detectKind(put(d, 'g.txt', '<HTML lang="en"><body></body></HTML>')), 'txt-html');
  assert.equal(detectKind(put(d, 'h', '<!DOCTYPE html><html></html>')), 'txt-html');
  assert.equal(detectKind(put(d, 'i.txt', '<div class="card">x</div><style>.card{color:red}</style>')), 'txt-html');
  assert.equal(detectKind(put(d, 'j.md', '# Design')), 'doc');
  assert.equal(detectKind(put(d, 'k.markdown', '# Design')), 'doc');
  for (const e of ['png', 'jpg', 'jpeg', 'webp']) assert.equal(detectKind(put(d, `p.${e}`)), 'image');
  assert.equal(detectKind(put(d, 'q.psd')), 'unknown');
});

test('pickDirEntries: skips node_modules and hidden dirs, picks pages / theme / docs', () => {
  const d = tmp();
  put(d, 'node_modules/x/index.html');
  put(d, '.git/h.css');
  put(d, 'src/app.css');
  put(d, 'index.html');
  put(d, 'tailwind.config.js');
  put(d, 'design.md');
  const r = pickDirEntries(d);
  assert.deepEqual(r.pages, ['index.html']);
  assert.ok(r.themeFiles.includes('src/app.css') && r.themeFiles.includes('tailwind.config.js'));
  assert.ok(!r.themeFiles.some((f) => f.includes('node_modules') || f.includes('.git')));
  assert.deepEqual(r.docs, ['design.md']);
});

test('pickDirEntries: only node_modules -> everything empty; limits and order', () => {
  const d = tmp();
  put(d, 'node_modules/a/b.html');
  assert.deepEqual(pickDirEntries(d), { pages: [], themeFiles: [], docs: [], images: [], notes: [] });
  const e = tmp();
  for (let i = 0; i < 9; i++) put(e, `p${i}.html`);
  put(e, 'z/index.html');
  for (let i = 0; i < 9; i++) put(e, `i${i}.png`);
  put(e, 'notes.md', 'x'.repeat(60 * 1024));
  put(e, 'Style-guide.md', 'x'.repeat(60 * 1024));
  put(e, 'sub/small.md');
  put(e, 'tiny.md');
  put(e, 'theme.ts');
  put(e, 'src/theme.json');
  const r = pickDirEntries(e);
  assert.equal(r.pages.length, 6);
  assert.equal(r.pages[0], 'z/index.html');
  assert.equal(r.images.length, 6);
  assert.deepEqual(r.docs.sort(), ['Style-guide.md', 'tiny.md']);
  assert.deepEqual(r.themeFiles.sort(), ['src/theme.json', 'theme.ts']);
});

test('pickDirEntries: stops at 5000 entries with a note', () => {
  const d = tmp();
  for (let i = 0; i < 5100; i++) writeFileSync(join(d, `f${i}.txt`), '');
  const r = pickDirEntries(d);
  assert.ok(r.notes.some((n) => /5000/.test(n)));
});

test('sourceId: content decides, not the name', () => {
  const d = tmp();
  const a = put(d, 'one.html', '<p>same</p>');
  const b = put(d, 'two-copy.html', '<p>same</p>');
  const c = put(d, 'three.html', '<p>other</p>');
  assert.match(sourceId('html', a), /^[0-9a-f]{8}$/);
  assert.equal(sourceId('html', a), sourceId('html', b));
  assert.notEqual(sourceId('html', a), sourceId('html', c));
  const d1 = tmp(), d2 = tmp();
  put(d1, 'a/x.css', 'c'); put(d2, 'a/x.css', 'c');
  assert.equal(sourceId('dir', d1), sourceId('dir', d2));
  put(d2, 'a/y.css', 'c');
  assert.notEqual(sourceId('dir', d1), sourceId('dir', d2));
  assert.equal(sourceId('figma', 'https://www.figma.com/design/K1/x?node-id=1-2'),
    sourceId('figma', 'https://www.figma.com/file/K1/other'));
});

test('expandSource: zip is unpacked and re-runs are clean', () => {
  const d = tmp();
  const zip = join(d, 's.zip');
  writeFileSync(zip, makeZip([{ name: 'a/code.html', data: '<html></html>' }, { name: 'a/design.md', data: '# d' }]));
  const work = join(d, 'work');
  const r = expandSource(zip, work);
  assert.equal(r.kind, 'zip');
  assert.equal(r.pages.length, 1);
  assert.ok(existsSync(r.pages[0].path));
  assert.equal(r.docs.length, 1);
  put(work, `${r.id}/src/leftover.html`);
  const r2 = expandSource(zip, work);
  assert.equal(r2.pages.length, 1);
  assert.ok(!existsSync(join(work, r.id, 'src', 'leftover.html')));
});

test('expandSource: txt-html writes page files; txt-css, html, doc, image, dir, figma, unknown', () => {
  const d = tmp();
  const work = join(d, 'work');
  const t = put(d, 'paste.txt', '<!-- A -->\n<!DOCTYPE html><html><body>a</body></html>\n<!-- B -->\n<!DOCTYPE html><html><body>b</body></html>');
  const r = expandSource(t, work);
  assert.equal(r.kind, 'txt-html');
  assert.deepEqual(r.pages.map((p) => p.label), ['A', 'B']);
  assert.ok(r.pages[1].path.endsWith('page-2.html'));
  assert.ok(readFileSync(r.pages[1].path, 'utf8').includes('>b<'));
  assert.equal(expandSource(t, work).pages.length, 2);

  const css = expandSource(put(d, 'c.txt', ':root{--c:#fff}'), work);
  assert.equal(css.kind, 'txt-css');
  assert.equal(css.themeFiles.length, 1);
  const h = expandSource(put(d, 'p.html', '<html></html>'), work);
  assert.equal(h.pages.length, 1);
  assert.equal(expandSource(put(d, 'n.md', '# x'), work).docs.length, 1);
  assert.equal(expandSource(put(d, 'i.png'), work).images.length, 1);
  const dir = tmp();
  put(dir, 'index.html', '<html></html>'); put(dir, 'a.css', 'a{b:c}');
  const rd = expandSource(dir, work);
  assert.equal(rd.kind, 'dir');
  assert.equal(rd.pages.length, 1);
  assert.equal(rd.themeFiles.length, 1);
  const f = expandSource('https://www.figma.com/design/K1/x', work);
  assert.equal(f.kind, 'figma');
  assert.deepEqual(f.pages, []);
  const u = expandSource(put(d, 'x.psd'), work);
  assert.deepEqual(u.notes, ['cannot read this type yet: .psd; export it as HTML or a screenshot']);
});

test('detectKind: large prose .txt is classified fast (linear CSS check)', () => {
  const d = tmp();
  const f = put(d, 'big.txt', 'Calm colours and generous spacing, please. '.repeat(7000));
  const t0 = Date.now();
  assert.equal(detectKind(f), 'doc');
  assert.ok(Date.now() - t0 < 1000, `took ${Date.now() - t0} ms`);
  const g = put(d, 'braces.txt', '{ '.repeat(100000));
  const t1 = Date.now();
  assert.equal(detectKind(g), 'doc');
  assert.ok(Date.now() - t1 < 1000);
});

test('splitHtmlTxt: label is the last comment before the page; a truncated tail keeps inner comments', () => {
  const r = splitHtmlTxt('<!-- first -->\nhere is the next one:\n<!-- B -->\n<!DOCTYPE html><html></html>');
  assert.equal(r[0].label, 'B');
  const r2 = splitHtmlTxt('<html><body>a <!-- c1 --> keep <!-- next -->\n<html><body>b</body></html>');
  assert.equal(r2.length, 2);
  assert.ok(r2[0].html.includes('keep') && r2[0].html.includes('c1'));
  assert.ok(!r2[0].html.includes('next'));
  assert.equal(r2[1].label, 'next');
});

test('expandSource: bad sources become notes, not exceptions', () => {
  const d = tmp();
  const work = join(d, 'work');
  const url = expandSource('https://example.com/x', work);
  assert.equal(url.kind, 'unknown');
  assert.equal(url.notes.length, 1);
  for (const name of ['missing.html', 'missing.zip', 'missing.txt', 'missing.png']) {
    const r = expandSource(join(d, name), work);
    assert.equal(r.notes.length, 1, name);
    assert.match(r.notes[0], /not found/);
    assert.deepEqual(r.pages, []);
  }
  const bad = put(d, 'bad.zip', 'not a zip at all');
  const z = expandSource(bad, work);
  assert.equal(z.kind, 'zip');
  assert.equal(z.notes.length, 1);
  assert.match(z.notes[0], /cannot read .*bad\.zip: zip/);
});
