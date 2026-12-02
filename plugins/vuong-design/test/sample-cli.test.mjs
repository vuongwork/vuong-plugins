// core/sample.mjs: the UI sample CLI. Browser cases run when VD_PLAYWRIGHT_FROM is set; Figma goes through a fake bridge.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, mkdirSync, readdirSync, writeFileSync, readFileSync, existsSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runSample } from '../core/sample.mjs';
import { fnv } from '../core/figma-encode.mjs';
import { makeZip } from './zip-helper.mjs';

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
const COUNTS = { font: [['Comic Neue X', 20]], fill: [['255,255,255,1', 3]] };
const SCREENS = [{ id: '2:1', page: 'Home', w: 390, h: 800 }, { id: '2:2', page: 'Components', w: 600, h: 900 }];
const sampleResult = (over = {}) => done({ k: 'sample', counts: COUNTS, nodes: 5, chars: 20, screens: SCREENS, done: ['1:1'], left: [], cut: false, ms: 5, ...over });
const pageResult = (page, nodes = 5, screens = []) => done({ k: 'page', page, counts: COUNTS, nodes, chars: 20, cut: false, ms: 5, screens });
// the screens page ('1:2', 'Screens') ran out of the first job's budget: only its page job knows its screens
const PAGE_SCREENS = { '1:2': [{ id: '3:1', page: 'Screens', w: 390, h: 844 }] };
function fakeBridge(seen, tamper = false, sample = sampleResult(), failKey = null) {
  return async ({ next, onResult }) => {
    const jobs = [];
    let ok = true, reason;
    for (let j; (j = next());) {
      seen.push(j);
      let p;
      if (j.key === failKey) p = { ok: false, error: 'plugin closed' };
      else if (j.kind === 'shot') p = { ok: true, png: PNG };
      else if (j.key === 'sample') p = { ok: true, text: JSON.stringify(tamper ? { ...sample, nodes: 6 } : sample) };
      else { const id = j.code.match(/"(\d+:\d+)"/)[1]; p = { ok: true, text: JSON.stringify(pageResult(id, 5, PAGE_SCREENS[id] || [])) }; }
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

test('Figma bridge: one job reads the file, shot from a page that is not Components, source done', async () => {
  const out = join(tmp(), 'out');
  const seen = [];
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge(seen) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const s = json(sampleFile(out)).sources[0];
  assert.equal(s.kind, 'figma');
  assert.equal(s.status, 'done');
  assert.equal(s.shots.length, 1);
  assert.deepEqual(seen.map((j) => j.key), ['sample', 'shot-01']);
  assert.equal(seen[1].root, '2:1');
  assert.equal(json(join(out, 'sample', s.stats)).nodes, 5);
  assert.ok(r.lines.includes('font not in Figma: Comic Neue X'));
  assert.ok(r.lines.at(-1).startsWith('sample.json:'));
  for (const j of seen.filter((x) => x.kind === 'code')) for (const w of ['create', 'appendChild', 'upload']) assert.ok(!j.code.includes(w), w);
});

test('Figma bridge: pages left by the budget get one page job each, merged, with a note', async () => {
  const out = join(tmp(), 'out');
  const seen = [];
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge(seen, false, sampleResult({ left: ['1:2', '1:3'], cut: true })) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  // shots wait for the page jobs; page 1:2 adds its screen 3:1 to the sample job's 2:1
  assert.deepEqual(seen.map((j) => j.key), ['sample', 'page-01', 'page-02', 'shot-01', 'shot-02']);
  assert.deepEqual(seen.slice(3).map((j) => j.root), ['3:1', '2:1']);
  assert.ok(seen[1].code.includes('"1:2"') && seen[2].code.includes('"1:3"'));
  const s = json(sampleFile(out)).sources[0];
  assert.equal(json(join(out, 'sample', s.stats)).nodes, 15);
  assert.ok(s.notes.some((n) => /2 pages? went to a second round/.test(n)), s.notes.join('|'));
  assert.ok(!s.notes.some((n) => /only the part read/.test(n)), s.notes.join('|'));
});

test('Figma bridge: a changed result stops the run and names the job', async () => {
  const out = join(tmp(), 'out');
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge([], true) });
  assert.notEqual(r.code, 0);
  assert.ok(r.lines.some((l) => /hash mismatch/.test(l) && /sample/.test(l)), r.lines.join('\n'));
});

test('Figma bridge: a file with nothing readable gets a note and no shots', async () => {
  const out = join(tmp(), 'out');
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge([], false, sampleResult({ nodes: 0, chars: 0, counts: {}, screens: [], done: [] })) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const s = json(sampleFile(out)).sources[0];
  assert.equal(s.stats, null);
  assert.ok(s.notes.includes('nothing readable in this Figma file (no page with content)'), s.notes.join('|'));
  assert.ok(s.notes.some((n) => /no screenshot/.test(n)), s.notes.join('|'));
});

test('Figma bridge: the budget runs out on the screens page -> the shot still comes from that page', async () => {
  const out = join(tmp(), 'out');
  const seen = [];
  const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge(seen, false, sampleResult({ screens: [], left: ['1:2'], cut: true })) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(seen.map((j) => j.key), ['sample', 'page-01', 'shot-01']);
  assert.equal(seen[2].root, '3:1');
  assert.equal(json(sampleFile(out)).sources[0].shots.length, 1);
});

test('Figma bridge: a failed re-read after a good one: sample.json never names files that do not exist', async () => {
  const out = join(tmp(), 'out');
  const ok = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge([]) });
  assert.equal(ok.code, 0, ok.lines.join('\n'));
  for (const failKey of ['shot-01', 'sample']) {
    const r = await run(['--out', out, '--main', LINK, '--figma-file', 'Fake'], { startBridge: fakeBridge([], false, sampleResult(), failKey) });
    assert.equal(r.code, 1, r.lines.join('\n'));
    const s = json(sampleFile(out)).sources[0];
    for (const f of [s.stats, ...s.shots].filter(Boolean)) assert.ok(existsSync(join(out, 'sample', f)), `${failKey}: ${f} is named but missing`);
  }
});

test('Figma courier: round 1 writes sample.js only (retype pair), stats + screenshots, then done', async () => {
  const out = join(tmp(), 'out');
  const r1 = await run(['--out', out, '--main', LINK, '--route', 'courier']);
  assert.equal(r1.code, 0, r1.lines.join('\n'));
  const s = json(sampleFile(out)).sources[0];
  assert.equal(s.status, 'figma-pending');
  const F = join(out, 'sample', s.id, 'figma');
  assert.deepEqual(readdirSync(F).sort(), ['courier.txt', 'sample.js'], 'no PNG, no carrier.js, no pages.js');
  assert.equal(readFileSync(join(F, 'courier.txt'), 'utf8'), `${join(F, 'sample.js')} -> ${join(F, 'sample.json')}\n`);
  for (const w of ['create', 'appendChild', 'upload']) assert.ok(!readFileSync(join(F, 'sample.js'), 'utf8').includes(w), w);
  const instr = r1.lines.find((l) => /^then run again: /.test(l));
  const script = fileURLToPath(new URL('../core/sample.mjs', import.meta.url));
  assert.equal(instr, `then run again: node ${script} --out ${out} --ingest`);
  assert.ok(isAbsolute(script) && !instr.includes('<out>'));

  const miss = await run(['--out', out, '--ingest']);
  assert.notEqual(miss.code, 0);
  assert.ok(miss.lines.some((l) => l.includes(join(F, 'sample.json'))));

  writeFileSync(join(F, 'sample.json'), JSON.stringify({ ...sampleResult(), nodes: 6 })); // changed after hashing
  const bad = await run(['--out', out, '--ingest']);
  assert.notEqual(bad.code, 0);
  assert.ok(bad.lines.some((l) => l.includes(join(F, 'sample.json')) && /hash mismatch/.test(l)));

  writeFileSync(join(F, 'sample.json'), JSON.stringify(sampleResult()));
  const r3 = await run(['--out', out, '--ingest']); // nothing left: straight to the screenshots
  assert.equal(r3.code, 0, r3.lines.join('\n'));
  assert.ok(!existsSync(join(F, 'page-01.js')));
  const shotLine = r3.lines.find((l) => /get_screenshot nodeId 2:1 -> /.test(l));
  assert.ok(shotLine, r3.lines.join('\n'));
  assert.equal(json(sampleFile(out)).sources[0].status, 'figma-pending');

  const png = shotLine.split(' -> ')[1];
  writeFileSync(png, 'not an image');
  const badPng = await run(['--out', out, '--ingest']);
  assert.notEqual(badPng.code, 0);
  assert.ok(badPng.lines.some((l) => l.includes(png) && /not a PNG/.test(l)), badPng.lines.join('\n'));
  writeFileSync(png, PNG);
  const r4 = await run(['--out', out, '--ingest']);
  assert.equal(r4.code, 0, r4.lines.join('\n'));
  const fin = json(sampleFile(out)).sources[0];
  assert.equal(fin.status, 'done');
  assert.equal(fin.shots.length, 1);
  assert.equal(json(join(out, 'sample', fin.stats)).nodes, 5);
  assert.ok(r4.lines.length <= 15);
});

test('Figma courier: pages left by the budget get page-NN.js, their results are merged', async () => {
  const out = join(tmp(), 'out');
  await run(['--out', out, '--main', LINK, '--route', 'courier']);
  const s = json(sampleFile(out)).sources[0];
  const F = join(out, 'sample', s.id, 'figma');
  writeFileSync(join(F, 'sample.json'), JSON.stringify(sampleResult({ left: ['1:2', '1:3'] })));
  const r2 = await run(['--out', out, '--ingest']);
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.ok(existsSync(join(F, 'page-01.js')) && existsSync(join(F, 'page-02.js')) && !existsSync(join(F, 'page-03.js')));
  assert.ok(readFileSync(join(F, 'page-01.js'), 'utf8').includes('"1:2"') && readFileSync(join(F, 'page-02.js'), 'utf8').includes('"1:3"'));
  assert.equal(readFileSync(join(F, 'courier.txt'), 'utf8').trim().split('\n').length, 2);
  const miss = await run(['--out', out, '--ingest']);
  assert.ok(miss.lines.some((l) => l.includes(join(F, 'page-01.json'))));
  writeFileSync(join(F, 'page-01.json'), JSON.stringify(pageResult('1:2')));
  writeFileSync(join(F, 'page-02.json'), JSON.stringify({ ...pageResult('1:3'), nodes: 9 })); // changed
  const bad = await run(['--out', out, '--ingest']);
  assert.equal(bad.code, 1);
  assert.ok(bad.lines.some((l) => l.includes(join(F, 'page-02.json')) && /hash mismatch/.test(l)));
  writeFileSync(join(F, 'page-02.json'), JSON.stringify(pageResult('1:3')));
  const r3 = await run(['--out', out, '--ingest']);
  assert.equal(r3.code, 0, r3.lines.join('\n'));
  assert.ok(r3.lines.some((l) => /get_screenshot nodeId 2:1/.test(l)));
  const png = r3.lines.find((l) => /get_screenshot/.test(l)).split(' -> ')[1];
  writeFileSync(png, PNG);
  await run(['--out', out, '--ingest']);
  const fin = json(sampleFile(out)).sources[0];
  assert.equal(json(join(out, 'sample', fin.stats)).nodes, 15);
  assert.ok(fin.notes.some((n) => /2 pages? went to a second round/.test(n)), fin.notes.join('|'));
});

test('Figma courier: the budget runs out on the screens page -> the get_screenshot line comes from that page', async () => {
  const out = join(tmp(), 'out');
  await run(['--out', out, '--main', LINK, '--route', 'courier']);
  const s = json(sampleFile(out)).sources[0];
  const F = join(out, 'sample', s.id, 'figma');
  writeFileSync(join(F, 'sample.json'), JSON.stringify(sampleResult({ screens: [], left: ['1:2'], cut: true })));
  await run(['--out', out, '--ingest']);
  writeFileSync(join(F, 'page-01.json'), JSON.stringify(pageResult('1:2', 5, PAGE_SCREENS['1:2'])));
  const r = await run(['--out', out, '--ingest']);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /^get_screenshot nodeId 3:1 -> /.test(l)), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.includes('curl -f -L -o') && /URL/.test(l)), r.lines.join('\n'));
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

test('courier agent names the sample.mjs files (sample.js, page-NN.js) and forbids the carrier', () => {
  const t = readFileSync(new URL('../agents/vd-figma-courier.md', import.meta.url), 'utf8');
  assert.match(t, /sample\.js/);
  assert.match(t, /page-NN\.js/);
  assert.match(t, /No upload_assets/);
});

