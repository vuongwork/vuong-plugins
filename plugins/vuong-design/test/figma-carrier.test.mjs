// The carrier (figma-carrier.mjs): a script carried in a PNG, run by X.run.js, its result carried back in a PNG.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { carryPng, readCarried, runnerCode, sha1, writeScript, readResult, carrierInstallCode, CARRIER_VERSION, CARRIER_PAGE, INLINE } from '../core/figma-carrier.mjs';

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;

// just what X.run.js touches: images by hash, pages, frames
function fakeFigma(uploads = [], installed = true) {
  const images = new Map();
  const add = (bytes) => { const h = sha1(Buffer.from(bytes)); images.set(h, Uint8Array.from(bytes)); return h; };
  const page = (name) => {
    const p = { name, children: [], loadAsync: async () => {}, appendChild(n) { n.parent?.children.splice(n.parent.children.indexOf(n), 1); n.parent = p; p.children.push(n); } };
    return p;
  };
  const frame = (p) => { const f = { type: 'FRAME', id: `1:${Math.random().toString(36).slice(2, 7)}`, name: 'Frame', fills: [], resize() {}, remove() { const c = f.parent.children; c.splice(c.indexOf(f), 1); } }; p.appendChild(f); return f; };
  const first = page('Page 1');
  const F = {
    root: { children: [first], pd: {}, getSharedPluginData(ns, k) { return this.pd[ns + k] || ''; }, setSharedPluginData(ns, k, v) { this.pd[ns + k] = v; } }, currentPage: first,
    getImageByHash: (h) => (images.has(h) ? { hash: h, getBytesAsync: async () => images.get(h) } : null),
    createImage: (bytes) => ({ hash: add(bytes) }),
    createPage() { const p = page('Page'); F.root.children.push(p); return p; },
    createFrame: () => frame(F.currentPage),
  };
  if (installed) new AsyncFunction('figma', carrierInstallCode())(F);
  for (const u of uploads) { const h = add(u); const f = frame(first); f.fills = [{ type: 'IMAGE', imageHash: h }]; }
  return F;
}
const run = (code, F) => new AsyncFunction('figma', code)(F);

test('carryPng / readCarried: UTF-8 text back byte for byte; a changed byte fails the CRC', () => {
  const text = "const D={t:'Tạo tài khoản ✓ 😀'};return D;";
  const png = carryPng(text, 'vdRe');
  assert.equal(readCarried(png), text);
  assert.equal(readCarried(Buffer.from('{"a":1}')), null);
  const bad = Buffer.from(png); bad[50] ^= 1;
  assert.throws(() => readCarried(bad), /CRC/);
});

test('run.js: runs the carried script, removes the uploaded frame; a short result comes back inline', async () => {
  const png = carryPng("return {ok:'đã chạy', page: figma.currentPage.name};");
  const F = fakeFigma([png]);
  const r = await run(runnerCode(sha1(png), 'batch-01'), F);
  assert.deepEqual(r, { ok: 'đã chạy', page: 'Page 1' });
  assert.equal(F.root.children[0].children.length, 0); // the frame upload_assets placed is gone
});

test('run.js: a long result is carried back in a PNG on the carrier page; readResult reads it', async () => {
  const big = { batch: 3, s: 'Tiếng Việt ✓ 😀 '.repeat(400) };
  const png = carryPng(`return ${JSON.stringify(big)};`);
  const F = fakeFigma([png]);
  const r = await run(runnerCode(sha1(png), 'batch-03'), F);
  assert.equal(r.carrier, 'batch-03');
  assert.ok(r.bytes > INLINE);
  const pg = F.root.children.find((p) => p.name === CARRIER_PAGE);
  const fr = pg.children.find((n) => n.id === r.node);
  assert.match(fr.name, /^vd-result batch-03 \d+$/);
  const bytes = Buffer.from(await F.getImageByHash(fr.fills[0].imageHash).getBytesAsync());
  const dir = mkdtempSync(join(tmpdir(), 'vd-carrier-'));
  writeFileSync(join(dir, 'r.png'), bytes);
  assert.deepEqual(readResult(join(dir, 'r.png')).res, big);
  // a second run of the same key replaces its carrier
  await run(runnerCode(sha1(png), 'batch-03'), (() => { const G = fakeFigma([png]); G.root.children.push(pg); return G; })());
  assert.equal(pg.children.filter((n) => n.name.startsWith('vd-result batch-03 ')).length, 1);
});

test('run.js before carrier.js -> install, with the version it needs', async () => {
  const png = carryPng('return 1;');
  const r = await run(runnerCode(sha1(png), 'batch-01'), fakeFigma([png], false));
  assert.equal(r.install, 'send carrier.js with use_figma first');
  assert.ok(runnerCode(sha1(png), 'batch-01').includes(CARRIER_VERSION));
});

test('run.js: no upload -> missing; a throwing script -> error, nothing carried', async () => {
  assert.match((await run(runnerCode('0'.repeat(40), 'batch-02'), fakeFigma())).missing, /upload batch-02\.png/);
  const png = carryPng("throw new Error('boom')");
  assert.deepEqual(await run(runnerCode(sha1(png), 'batch-02'), fakeFigma([png])), { carrier: 'batch-02', error: 'boom' });
});

test('writeScript: X.js, X.png carrying it, X.run.js naming its hash; the runner stays small', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-carrier-'));
  const code = "const D={a:'ộ'};\nreturn D;\n".repeat(2000);
  writeScript(join(dir, 'batch-07.js'), code);
  assert.equal(readFileSync(join(dir, 'batch-07.js'), 'utf8'), code);
  const png = readFileSync(join(dir, 'batch-07.png'));
  assert.equal(readCarried(png, 'vdDa'), code);
  const runner = readFileSync(join(dir, 'batch-07.run.js'), 'utf8');
  assert.ok(runner.includes(`H='${sha1(png)}'`) && runner.includes('K="batch-07"'));
  assert.ok(Buffer.byteLength(runner) < 450, `runner ${Buffer.byteLength(runner)} B`);
  assert.ok(existsSync(join(dir, 'batch-07.run.js')));
});
