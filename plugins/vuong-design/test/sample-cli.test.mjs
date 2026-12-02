// core/sample.mjs: the UI sample CLI. Browser cases run when VD_PLAYWRIGHT_FROM is set; Figma goes through a fake bridge.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, statSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runSample } from '../core/sample.mjs';
import { fnv } from '../core/figma-encode.mjs';
import { makeZip } from './zip-helper.mjs';
import { carryPng } from '../core/figma-carrier.mjs';

const skip = process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';
const KEY = 'AbCdEf0123456789xyZ';
const LINK = `https://www.figma.com/design/${KEY}/Fake?node-id=0-1`;

let browser;
before(async () => {
  if (skip) return;
  const { launchBrowser } = await import('../core/browser.mjs');
  browser = await launchBrowser();
});
after(async () => { if (browser) await browser.close(); });

const tmp = () => mkdtempSync(join(tmpdir(), 'vd-sample-cli-'));
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const HTML = (font, color = '#00288e') => `<!doctype html><style>body{margin:0;font-family:"${font}",sans-serif}.b{display:flex;gap:8px;padding:8px 16px;background:${color};color:#fff;border-radius:8px}</style><div class="b">Hello sample</div>`;
const run = (argv, extra = {}) => runSample(argv, { log: () => {}, pluginDir: join(tmp(), 'plugin'), ...extra });
const sampleFile = (out) => join(out, 'sample', 'sample.json');

function zipFixture(dir, name = 'a.zip', color) {
  const f = join(dir, name);
  writeFileSync(f, makeZip([{ name: 'index.html', data: HTML('Be Vietnam Pro', color) }, { name: 'design.md', data: '# Design\nCalm blue.' }]));
  return f;
}

// ---- Figma fake bridge: answers each job with a built result ----
const done = (o) => ({ ...o, h: fnv(JSON.stringify(o)) });
const PNG = (() => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); return b; })();
const PAGES = done({ k: 'pages', cut: false, pages: [
  { id: '1:1', name: 'Home', n: 1, frames: [{ id: '2:1', name: 'Login', w: 390, h: 800 }] },
  { id: '1:2', name: 'Components', n: 1, frames: [{ id: '2:2', name: 'Btn', w: 600, h: 900 }] },
  { id: '1:3', name: 'Empty', n: 0, frames: [] },
] });
const pageResult = (page, nodes = 5) => done({ k: 'page', page, counts: { font: [['Comic Neue X', 20]], fill: [['255,255,255,1', 3]] }, nodes, chars: 20, cut: false, ms: 5 });
function fakeBridge(seen, tamper = false, pages = PAGES) {
  return async ({ next, onResult }) => {
    const jobs = [];
    let ok = true, reason;
    for (let j; (j = next());) {
      seen.push(j);
      let p;
      if (j.kind === 'shot') p = { ok: true, png: PNG };
      else if (j.key === 'pages') p = { ok: true, text: JSON.stringify(pages) };
      else {
        const o = pageResult(j.code.includes('"1:1"') ? '1:1' : '1:2');
        p = { ok: true, text: JSON.stringify(tamper ? { ...o, nodes: 6 } : o) };
      }
      const r = await onResult(j, p);
      jobs.push({ key: j.key, ok: r.ok });
      if (!r.ok) { ok = false; reason = r.msg; break; }
    }
    return { port: 1, done: Promise.resolve({ ok, reason, jobs }) };
  };
}

test('usage: no --out, no --main without sample.json, bridge needs --figma-file', async () => {
  assert.equal((await run([])).code, 2);
  const out = tmp();
  assert.equal((await run(['--out', out])).code, 2);
  assert.equal((await run(['--out', out, '--main', LINK])).code, 2);
  assert.equal((await run(['--out', out, '--main', LINK, '--figma-file', 'x', '--extra', `https://www.figma.com/design/Other123456789/B`])).code, 2);
});

test('a folder with only node_modules: note and warning line', async () => {
  const d = tmp();
  mkdirSync(join(d, 'src', 'node_modules', 'x'), { recursive: true });
  writeFileSync(join(d, 'src', 'node_modules', 'x', 'a.css'), 'a{color:red}');
  const out = join(d, 'out');
  const r = await run(['--out', out, '--main', join(d, 'src')]);
  const s = json(sampleFile(out)).sources[0];
  assert.ok(s.notes.some((n) => /nothing readable/.test(n)));
  assert.ok(r.lines.some((l) => /nothing readable/.test(l)));
  assert.equal(s.stats, null);
});

test('a doc-only source: no browser needed, document copied; font line for a static theme', async () => {
  const d = tmp();
  const css = join(d, 't.txt');
  writeFileSync(css, 'body{font-family:"Comic Neue X";color:#112233}');
  const md = join(d, 'notes.md');
  writeFileSync(md, '# notes');
  const out = join(d, 'out');
  const r = await run(['--out', out, '--main', css, '--extra', md]);
  const j = json(sampleFile(out));
  assert.deepEqual(j.sources.map((s) => s.role), ['main', 'extra']);
  assert.equal(j.sources[1].docs.length, 1);
  assert.ok(existsSync(join(out, 'sample', j.sources[1].docs[0])));
  assert.equal(j.sources[0].fonts[0].inFigma, false);
  assert.ok(r.lines.includes('font not in Figma: Comic Neue X'));
});

test('--main zip: one done source, stats with font, one doc, <= 15 lines', { skip }, async () => {
  const d = tmp();
  const out = join(d, 'out');
  const r = await run(['--out', out, '--main', zipFixture(d)], { browser });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const j = json(sampleFile(out));
  assert.equal(j.v, 1);
  assert.equal(j.sources.length, 1);
  const s = j.sources[0];
  assert.equal(s.status, 'done');
  assert.equal(s.kind, 'zip');
  assert.ok(json(join(out, 'sample', s.stats)).font.length);
  assert.equal(s.docs.length, 1);
  assert.ok(s.shots.length >= 1 && existsSync(join(out, 'sample', s.shots[0])));
  assert.ok(r.lines.length <= 15);
  assert.ok(r.lines.at(-1).startsWith('sample.json:'));
});

test('zip + html: roles; rerun without --main: unchanged, mtime kept, changed after edit; reused on --main', { skip }, async () => {
  const d = tmp();
  const out = join(d, 'out');
  const z = zipFixture(d);
  const h = join(d, 'b.html');
  writeFileSync(h, HTML('Inter'));
  const r1 = await run(['--out', out, '--main', z, '--extra', h], { browser });
  const j = json(sampleFile(out));
  assert.deepEqual(j.sources.map((s) => s.role), ['main', 'extra']);
  assert.equal(r1.lines.length <= 15, true);
  past(sampleFile(out));
  const m0 = statSync(sampleFile(out)).mtimeMs;
  const r2 = await run(['--out', out]);
  assert.equal(r2.code, 0);
  assert.equal(r2.lines.filter((l) => /: unchanged$/.test(l)).length, 2);
  assert.equal(statSync(sampleFile(out)).mtimeMs, m0);
  writeFileSync(h, HTML('Inter', '#ff0000'));
  const r3 = await run(['--out', out]);
  assert.ok(r3.lines.some((l) => /extra html \w+: changed$/.test(l)));
  assert.ok(r3.lines.some((l) => /main zip \w+: unchanged$/.test(l)));
  const r4 = await run(['--out', out, '--main', z, '--extra', h], { browser });
  assert.ok(r4.lines.some((l) => /^main zip .*reused/.test(l)), r4.lines.join('\n'));
  assert.ok(!r4.lines.some((l) => /^extra html .*reused/.test(l)));
});

function past(f) { const t = new Date(Date.now() - 60000); utimesSync(f, t, t); }

test('blocked hosts become a warning line', { skip }, async () => {
  const d = tmp();
  const f = join(d, 'p.html');
  writeFileSync(f, '<!doctype html><link rel="stylesheet" href="https://evil.example.com/x.css"><div>hi</div>');
  const r = await run(['--out', join(d, 'out'), '--main', f], { browser });
  assert.ok(r.lines.some((l) => /styles may be missing: blocked https:\/\/evil\.example\.com/.test(l)), r.lines.join('\n'));
});

test('Figma bridge: shot from a page that is not Components, source done, stats merged', async () => {
  const out = join(tmp(), 'out');
  const seen = [];
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge(seen) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const s = json(sampleFile(out)).sources[0];
  assert.equal(s.kind, 'figma');
  assert.equal(s.status, 'done');
  assert.equal(s.shots.length, 1);
  assert.equal(seen.filter((j) => j.kind === 'shot')[0].root, '2:1');
  assert.equal(seen.filter((j) => j.key.startsWith('page-')).length, 2); // the empty page is skipped
  assert.equal(json(join(out, 'sample', s.stats)).nodes, 10);
  assert.ok(r.lines.includes('font not in Figma: Comic Neue X'));
  assert.ok(r.lines.at(-1).startsWith('sample.json:'));
});

test('Figma bridge: pages with children but no frames are measured, empty pages are not; nested-section frames give the shots', async () => {
  const pages = done({ k: 'pages', cut: false, pages: [
    { id: '1:1', name: 'Screens', n: 2, frames: [{ id: '3:1', name: 'AUTH-01-M', w: 390, h: 844 }, { id: '3:2', name: 'D-01', w: 1352, h: 900 }] },
    { id: '1:3', name: 'Loose', n: 4, frames: [] },
    { id: '1:4', name: 'Empty', n: 0, frames: [] },
  ] });
  const out = join(tmp(), 'out');
  const seen = [];
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge(seen, false, pages) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(seen.filter((j) => j.key.startsWith('page-')).map((j) => j.key), ['page-01', 'page-02']);
  assert.ok(seen[1].code.includes('"1:1"') && seen[2].code.includes('"1:3"'));
  assert.equal(seen.filter((j) => j.kind === 'shot')[0].root, '3:2');
});

test('Figma bridge: a changed result stops the run and names the job', async () => {
  const out = join(tmp(), 'out');
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge([], true) });
  assert.notEqual(r.code, 0);
  assert.ok(r.lines.some((l) => /hash mismatch/.test(l) && /page-01/.test(l)), r.lines.join('\n'));
});

test('Figma courier: round 1 script, round 2 page scripts, round 3 stats + screenshots, then done', async () => {
  const out = join(tmp(), 'out');
  const r1 = await run(['--out', out, '--main', LINK, '--route', 'courier']);
  assert.equal(r1.code, 0, r1.lines.join('\n'));
  const j1 = json(sampleFile(out));
  const s = j1.sources[0];
  assert.equal(s.status, 'figma-pending');
  const F = join(out, 'sample', s.id, 'figma');
  const R = join(F, 'results');
  for (const f of ['carrier.js', 'carriers-clean.js', 'pages.png', 'pages.run.js']) assert.ok(existsSync(join(F, f)), f);
  assert.ok(!existsSync(join(F, 'pages.js')));
  assert.ok(readFileSync(join(F, 'pages.run.js')).length <= 500);
  assert.ok(r1.lines.some((l) => l.includes(`folder F ${F}`) && l.includes(`results folder R ${R}`) && /keys in order: pages\b/.test(l)), r1.lines.join('\n'));
  assert.ok(r1.lines.length <= 15);
  const instr = r1.lines.find((l) => /^then run again: /.test(l));
  const script = fileURLToPath(new URL('../core/sample.mjs', import.meta.url));
  assert.equal(instr, `then run again: node ${script} --out ${out} --ingest`);
  assert.ok(isAbsolute(script) && !instr.includes('<out>'));

  const miss = await run(['--out', out, '--ingest']);
  assert.notEqual(miss.code, 0);
  assert.ok(miss.lines.some((l) => l.includes(join(R, 'pages.json'))));

  writeFileSync(join(R, 'pages.json'), JSON.stringify(PAGES));
  const r2 = await run(['--out', out, '--ingest']);
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  for (const k of ['page-01', 'page-02']) assert.ok(existsSync(join(F, `${k}.png`)) && existsSync(join(F, `${k}.run.js`)) && !existsSync(join(F, `${k}.js`)), k);
  assert.ok(!existsSync(join(F, 'page-03.run.js')));
  assert.ok(!r2.lines.some((l) => /page-03/.test(l)));
  assert.ok(r2.lines.some((l) => /keys in order: page-01 page-02\b/.test(l)), r2.lines.join('\n'));

  const r3a = await run(['--out', out, '--ingest']);
  assert.notEqual(r3a.code, 0);
  assert.ok(r3a.lines.some((l) => l.includes(join(R, 'page-01.json'))));

  writeFileSync(join(R, 'page-01.json'), JSON.stringify({ ...pageResult('1:1'), nodes: 9 })); // changed after hashing
  writeFileSync(join(R, 'page-02.json'), JSON.stringify(pageResult('1:2')));
  const bad = await run(['--out', out, '--ingest']);
  assert.notEqual(bad.code, 0);
  assert.ok(bad.lines.some((l) => l.includes(join(R, 'page-01.json')) && /hash mismatch/.test(l)));

  rmSync(join(R, 'page-01.json'));
  writeFileSync(join(R, 'page-01.png'), carryPng(JSON.stringify({ ...pageResult('1:1'), nodes: 9 }), 'vdRe')); // PNG, tampered
  const badPngRes = await run(['--out', out, '--ingest']);
  assert.notEqual(badPngRes.code, 0);
  assert.ok(badPngRes.lines.some((l) => l.includes(join(R, 'page-01.png')) && /hash mismatch/.test(l)), badPngRes.lines.join('\n'));
  writeFileSync(join(R, 'page-01.png'), Buffer.from('not a png at all'));
  const junk = await run(['--out', out, '--ingest']);
  assert.notEqual(junk.code, 0);
  assert.ok(junk.lines.some((l) => l.includes(join(R, 'page-01.png'))), junk.lines.join('\n'));
  writeFileSync(join(R, 'page-01.png'), carryPng(JSON.stringify(pageResult('1:1')), 'vdRe')); // long result, as a PNG
  const r3 = await run(['--out', out, '--ingest']);
  assert.equal(r3.code, 0, r3.lines.join('\n'));
  const shotLine = r3.lines.find((l) => /get_screenshot nodeId 2:1 -> /.test(l));
  assert.ok(shotLine, r3.lines.join('\n'));
  assert.equal(json(sampleFile(out)).sources[0].status, 'figma-pending');

  const png = shotLine.split(' -> ')[1];
  writeFileSync(png, 'not an image');
  const badPng = await run(['--out', out, '--ingest']);
  assert.notEqual(badPng.code, 0);
  assert.ok(badPng.lines.some((l) => l.includes(png) && /not a PNG/.test(l)), badPng.lines.join('\n'));
  assert.equal(json(sampleFile(out)).sources[0].status, 'figma-pending');
  writeFileSync(png, PNG);
  const r4 = await run(['--out', out, '--ingest']);
  assert.equal(r4.code, 0, r4.lines.join('\n'));
  const fin = json(sampleFile(out)).sources[0];
  assert.equal(fin.status, 'done');
  assert.equal(fin.shots.length, 1);
  assert.equal(json(join(out, 'sample', fin.stats)).nodes, 10);
  assert.ok(r4.lines.length <= 15);
});

test('warning lines are cut with "… N more"', async () => {
  const d = tmp();
  const dirs = [];
  for (let i = 0; i < 10; i++) { const p = join(d, `e${i}`); mkdirSync(join(p, 'node_modules'), { recursive: true }); writeFileSync(join(p, 'x.bin'), String(i)); dirs.push(p); }
  const argv = ['--out', join(d, 'out'), '--main', dirs[0]];
  for (const p of dirs.slice(1)) argv.push('--extra', p);
  const r = await run(argv);
  assert.equal(r.lines.length, 15);
  assert.ok(r.lines.includes('… 7 more'), r.lines.join('\n'));
  assert.ok(r.lines.at(-1).startsWith('sample.json:'));
});

test('courier agent names sample.mjs and its keys (pages, page-NN)', () => {
  const t = readFileSync(new URL('../agents/vd-figma-courier.md', import.meta.url), 'utf8');
  assert.match(t, /sample\.mjs/);
  assert.match(t, /page-NN/);
});

test('Figma courier: a page with children but no frames still gets a stats script; an empty page does not', async () => {
  const out = join(tmp(), 'out');
  await run(['--out', out, '--main', LINK, '--route', 'courier']);
  const s = json(sampleFile(out)).sources[0];
  const F = join(out, 'sample', s.id, 'figma');
  writeFileSync(join(F, 'results', 'pages.json'), JSON.stringify(done({ k: 'pages', cut: false, pages: [
    { id: '1:3', name: 'Loose', n: 3, frames: [] }, { id: '1:4', name: 'Empty', n: 0, frames: [] }] })));
  const r = await run(['--out', out, '--ingest']);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(existsSync(join(F, 'page-01.run.js')) && !existsSync(join(F, 'page-02.run.js')));
});
