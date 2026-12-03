// core/source.mjs: reads Figma screens into <out>/source (plan 10 Task 4). Figma goes through a fake bridge that answers
// with the reads of test/fixtures/figma-read-mini.json (sum recomputed after any change), or through courier files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runSource } from '../core/source.mjs';
import { carryPng } from '../core/figma-carrier.mjs';
import { fnv } from '../core/figma-encode.mjs';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/figma-read-mini.json', import.meta.url), 'utf8'));
const LINK = 'https://www.figma.com/design/AbCdEf0123456789xyZ/Fake';
const PNG = (() => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); return b; })();
const tmp = () => mkdtempSync(join(tmpdir(), 'vd-source-cli-'));
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const sha1 = (p) => createHash('sha1').update(readFileSync(p)).digest('hex');
const withSum = (o) => { const { sum, ...rest } = o; return { ...rest, sum: fnv(JSON.stringify(rest)) }; };
const clone = (o) => JSON.parse(JSON.stringify(o));

function project(source = {}) {
  const d = tmp();
  const p = join(d, 'vd-project.json');
  writeFileSync(p, JSON.stringify({ version: 1, source: { kind: 'figma', file: 'Fake file', link: LINK, page: 'Screens', ...source }, out: 'build/vd-ds' }));
  return { p, src: join(d, 'build', 'vd-ds', 'source') };
}
const run = (argv, extra = {}) => runSource(argv, { log: () => {}, pluginDir: join(tmp(), 'plugin'), ...extra });

// reads: node id -> FRead (sum added); list: the screens the list job returns
const READS = () => Object.fromEntries(FIX.map((r) => [r.id, withSum(r)]));
const LIST = () => FIX.map((r) => ({ id: r.id, name: r.name, w: r.w, h: r.h }));
// opts: fail (node id -> error for its read), cut (node id -> how many cut answers first), reads, list, seen (jobs)
function fakeBridge({ seen = [], fail = {}, cut = {}, reads = READS(), list = LIST(), shotFail = {} } = {}) {
  const cuts = { ...cut };
  return async (o) => {
    seen.file = o.file;
    const jobs = [];
    let ok = true, reason;
    for (let j; (j = o.next());) {
      seen.push(j);
      let p;
      if (j.kind === 'shot') p = shotFail[j.root] ? { ok: false, error: shotFail[j.root] } : { ok: true, png: PNG };
      else if (j.key === 'list') p = { ok: true, text: JSON.stringify({ v: 1, page: 'Screens', screens: list, file: FIX[0].file, notes: [] }) };
      else {
        const id = j.code.match(/const ID = "([^"]+)"/)[1];
        if (fail[id]) p = { ok: false, error: fail[id] };
        else if (cuts[id]) { cuts[id]--; p = { ok: true, text: JSON.stringify(withSum({ v: 1, id, cut: true })) }; }
        else p = { ok: true, text: JSON.stringify(reads[id]) };
      }
      const r = await o.onResult(j, p);
      jobs.push({ key: j.key, ok: r.ok });
      if (!r.ok) { ok = false; reason = r.msg; break; }
    }
    return { port: 1, done: Promise.resolve({ ok, reason, jobs }) };
  };
}
const FORBIDDEN = /\bcreate[A-Z]\w*\(|\.set[A-Z]\w*\(|setPluginData|appendChild|\.remove\(/;

test('usage: no --project, an HTML project, a bad route, an unknown --only name', async () => {
  assert.equal((await run([])).code, 2);
  const d = tmp();
  writeFileSync(join(d, 'p.json'), JSON.stringify({ version: 1, html: 'a.html', out: 'o' }));
  const h = await run(['--project', join(d, 'p.json')]);
  assert.equal(h.code, 2);
  assert.ok(h.lines.some((l) => /figma/.test(l)), h.lines.join('\n'));
  const { p } = project();
  assert.equal((await run(['--project', p, '--route', 'mail'])).code, 2);
  const u = await run(['--project', p, '--only', 'Nope'], { startBridge: fakeBridge() });
  assert.equal(u.code, 2);
  assert.ok(u.lines.some((l) => l.includes('Nope')), u.lines.join('\n'));
});

test('bridge: two screens -> read.json done, files, hashes, decl.json, read-only jobs, stdout <= 15 lines', async () => {
  const { p, src } = project();
  const seen = [];
  const r = await run(['--project', p], { startBridge: fakeBridge({ seen }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.length <= 15);
  assert.equal(r.lines.at(-1), `read.json: ${join(src, 'read.json')}`);
  assert.equal(seen.file, 'Fake file');
  assert.deepEqual(seen.map((j) => j.key), ['list', 'read-01', 'shot-01', 'read-02', 'shot-02']);
  assert.ok(seen[0].code.includes('"Screens"'));
  for (const j of seen.filter((x) => x.kind === 'code')) assert.ok(!FORBIDDEN.test(j.code), `${j.key} writes to Figma`);
  for (const j of seen.filter((x) => x.kind === 'shot')) assert.equal(j.scale, 2);
  const rd = json(join(src, 'read.json'));
  assert.equal(rd.v, 1);
  assert.equal(rd.file, 'Fake file');
  assert.equal(rd.page, 'Screens');
  assert.ok(rd.at);
  assert.deepEqual(rd.screens.map((s) => [s.k, s.id, s.name, s.status]), [['01', 'home', 'Home', 'done'], ['02', 'log-in', 'Log in', 'done']]);
  for (const s of rd.screens) {
    assert.equal(s.hash, sha1(join(src, `read-${s.k}.json`)));
    assert.ok(existsSync(join(src, `shot-${s.k}.png`)));
  }
  assert.deepEqual(readdirSync(join(src, 'images')).sort(), ['5e6f7a8b.png', '9c8d7e6f.png']);
  const decl = json(join(src, 'decl.json'));
  assert.equal(decl.origin, 'figma');
  assert.ok(decl.classes && typeof decl.classes === 'object');
});

test('M6: the list job carries the file block once; read jobs go without it and the written read has it back', async () => {
  const { p, src } = project();
  const seen = [];
  const lean = Object.fromEntries(FIX.map((r) => { const { file, sum, ...rest } = clone(r); return [r.id, withSum({ ...rest, used: ['VariableID:lib/9'] })]; }));
  const r = await run(['--project', p], { startBridge: fakeBridge({ seen, reads: lean }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(seen[0].code.includes('getLocalVariablesAsync'));
  for (const j of seen.filter((x) => x.kind === 'code' && x.key !== 'list')) assert.ok(!j.code.includes('getLocalVariablesAsync'), j.key);
  const r1 = json(join(src, 'read-01.json'));
  assert.deepEqual(r1.file, FIX[0].file);
  assert.equal(r1.used, undefined);
  assert.ok(r1.notes.some((x) => x.includes('VariableID:lib/9')));
  // bytes on the fixture (2 screens): every read with its file block vs the file block once in the list
  const full = FIX.reduce((a, x) => a + JSON.stringify(withSum(x)).length, 0);
  const once = Object.values(lean).reduce((a, x) => a + JSON.stringify(x).length, 0) + JSON.stringify(FIX[0].file).length;
  assert.ok(once < full, `${once} < ${full}`);
});

test('bridge: two frames with the same name get distinct screen ids (R3, taken in screen order)', async () => {
  const { p, src } = project();
  const reads = READS();
  const twin = clone(FIX[0]);
  twin.id = '30:1'; twin.root.id = '30:1';
  reads['30:1'] = withSum(twin);
  const list = [...LIST(), { id: '30:1', name: 'Home', w: 375, h: 812 }];
  const r = await run(['--project', p], { startBridge: fakeBridge({ reads, list }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const ids = json(join(src, 'read.json')).screens.map((s) => s.id);
  assert.deepEqual(ids, ['home', 'log-in', 's3']);
});

test('bridge: screen 2 fails -> screen 1 written, screen 2 failed and named, exit 1; a rerun sends only screen 2', async () => {
  const { p, src } = project();
  const r = await run(['--project', p], { startBridge: fakeBridge({ fail: { '20:1': 'plugin error' } }) });
  assert.equal(r.code, 1);
  assert.ok(r.lines.some((l) => l.includes('Log in') && /fail/.test(l)), r.lines.join('\n'));
  assert.ok(r.lines.length <= 15);
  const rd = json(join(src, 'read.json'));
  assert.equal(rd.screens[0].status, 'done');
  assert.ok(existsSync(join(src, 'read-01.json')) && existsSync(join(src, 'shot-01.png')));
  assert.equal(rd.screens[1].status, 'failed');
  assert.match(rd.screens[1].error, /plugin error/);
  assert.ok(!existsSync(join(src, 'read-02.json')));

  const seen = [];
  const r2 = await run(['--project', p], { startBridge: fakeBridge({ seen }) });
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.deepEqual(seen.map((j) => j.key), ['list', 'read-02', 'shot-02']);
  assert.deepEqual(json(join(src, 'read.json')).screens.map((s) => s.status), ['done', 'done']);
  assert.ok(!r2.lines.some((l) => /^changed:/.test(l)), 'a screen read for the first time is not "changed"');
});

test('bridge: a failed shot fails its screen; --only sends only the named screens', async () => {
  const { p, src } = project();
  const r = await run(['--project', p], { startBridge: fakeBridge({ shotFail: { '10:1': 'export failed' } }) });
  assert.equal(r.code, 1);
  const rd = json(join(src, 'read.json'));
  assert.equal(rd.screens[0].status, 'failed');
  assert.match(rd.screens[0].error, /shot.*export failed/);
  const seen = [];
  const r2 = await run(['--project', p, '--only', 'Home'], { startBridge: fakeBridge({ seen }) });
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.deepEqual(seen.map((j) => j.key), ['list', 'read-01', 'shot-01']);
});

test('bridge: a read again with one screen changed prints changed: <name>', async () => {
  const { p, src } = project();
  await run(['--project', p], { startBridge: fakeBridge() });
  const before = json(join(src, 'read.json')).screens;
  const reads = READS();
  const ch = clone(FIX[1]);
  ch.root.name = 'Log in v2';
  reads['20:1'] = withSum(ch);
  const seen = [];
  const r = await run(['--project', p], { startBridge: fakeBridge({ seen, reads }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(seen.map((j) => j.key), ['list', 'read-01', 'shot-01', 'read-02', 'shot-02'], 'nothing failed: every screen is read again');
  assert.ok(r.lines.includes('changed: Log in'), r.lines.join('\n'));
  assert.ok(!r.lines.some((l) => l.includes('changed:') && l.includes('Home')));
  const after = json(join(src, 'read.json')).screens;
  assert.equal(after[0].hash, before[0].hash);
  assert.notEqual(after[1].hash, before[1].hash);
});

test('bridge: a cut read is sent again with a larger budget; always cut -> failed', async () => {
  const { p, src } = project();
  const seen = [];
  const r = await run(['--project', p], { startBridge: fakeBridge({ seen, cut: { '10:1': 1 } }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  const reads = seen.filter((j) => j.kind === 'code' && j.code.includes('const ID = "10:1"'));
  assert.equal(reads.length, 2);
  const budget = (j) => Number(j.code.match(/const BUDGET = (\d+)/)[1]);
  assert.ok(budget(reads[1]) > budget(reads[0]));
  assert.equal(json(join(src, 'read.json')).screens[0].status, 'done');

  const { p: p2, src: src2 } = project();
  const r2 = await run(['--project', p2], { startBridge: fakeBridge({ cut: { '10:1': 99 } }) });
  assert.equal(r2.code, 1);
  const s = json(join(src2, 'read.json')).screens[0];
  assert.equal(s.status, 'failed');
  assert.match(s.error, /time budget/);
  assert.equal(json(join(src2, 'read.json')).screens[1].status, 'done');
});

test('bridge: source.screens picks and orders the screens; a name not on the page is named', async () => {
  const { p, src } = project({ screens: ['Log in', 'Gone'] });
  const r = await run(['--project', p], { startBridge: fakeBridge() });
  assert.equal(r.code, 1);
  assert.ok(r.lines.some((l) => l.includes('Gone') && /not found/.test(l)), r.lines.join('\n'));
  assert.deepEqual(json(join(src, 'read.json')).screens.map((s) => [s.k, s.name, s.status]), [['01', 'Log in', 'done']]);
});

// courier by carrier: F = <out>/source/figma, R = F/results; a result is a typed .json or a carrier result .png
const LISTF = () => ({ v: 1, page: 'Screens', screens: LIST(), file: FIX[0].file, notes: [] });
const putPng = (R, key, obj) => writeFileSync(join(R, `${key}.png`), carryPng(JSON.stringify(obj), 'vdRe'));
const script = fileURLToPath(new URL('../core/source.mjs', import.meta.url));
const keysOf = (r) => r.lines.find((l) => l.startsWith('courier:')).match(/keys: (.*) \(/)[1].split(' ');
async function toReads(p, src) {
  const F = join(src, 'figma'), R = join(F, 'results');
  await run(['--project', p, '--route', 'courier']);
  putPng(R, 'src-list', LISTF());
  const r2 = await run(['--project', p, '--ingest']);
  return { F, R, r2 };
}

test('courier: list and reads by carrier, shots by get_screenshot, clean last; bytes equal the bridge', async () => {
  const { p, src } = project();
  const F = join(src, 'figma'), R = join(F, 'results');
  const r1 = await run(['--project', p, '--route', 'courier']);
  assert.equal(r1.code, 0, r1.lines.join('\n'));
  for (const f of ['carrier.js', 'src-clean.js', 'src-list.js', 'src-list.png', 'src-list.run.js']) assert.ok(existsSync(join(F, f)), f);
  assert.ok(!FORBIDDEN.test(readFileSync(join(F, 'src-list.js'), 'utf8')));
  assert.ok(readFileSync(join(F, 'src-list.js'), 'utf8').includes('getLocalVariablesAsync'), 'the list carries the file block');
  assert.ok(r1.lines.includes(`then run again: node ${script} --project ${p} --ingest`), r1.lines.join('\n'));
  assert.match(r1.lines[0], /^courier: agent vd-figma-courier, fileKey AbCdEf0123456789xyZ: scripts .*, results .*, carrier\.js first if not installed \(\+1\), keys: src-list \(1 use_figma call\)$/);
  assert.ok(r1.lines.length <= 15);

  const miss = await run(['--project', p, '--ingest']);
  assert.equal(miss.code, 1);
  assert.ok(miss.lines.some((l) => l.includes(join(R, 'src-list'))), miss.lines.join('\n'));

  putPng(R, 'src-list', LISTF());
  const r2 = await run(['--project', p, '--ingest']);
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.deepEqual(keysOf(r2), ['src-read-01', 'src-read-02']);
  assert.ok(r2.lines.some((l) => l.includes('(2 use_figma calls)')));
  for (const k of ['01', '02']) {
    const js = readFileSync(join(F, `src-read-${k}.js`), 'utf8');
    assert.ok(!FORBIDDEN.test(js) && !js.includes('getLocalVariablesAsync'), k);
    assert.ok(existsSync(join(F, `src-read-${k}.png`)) && existsSync(join(F, `src-read-${k}.run.js`)));
  }
  const reads = READS();
  // reads without the file block (the bridge's split)
  const lean = (id) => { const { file, sum, ...rest } = clone(reads[id]); return withSum({ ...rest, used: [] }); };
  putPng(R, 'src-read-01', lean('10:1'));
  putPng(R, 'src-read-02', { ...lean('20:1'), name: 'Changed' });
  const bad = await run(['--project', p, '--ingest']);
  assert.equal(bad.code, 1);
  assert.ok(bad.lines.some((l) => l.includes(join(R, 'src-read-02.png')) && /hash mismatch/.test(l)), bad.lines.join('\n'));
  assert.ok(!existsSync(join(src, 'read.json')));
  putPng(R, 'src-read-02', lean('20:1'));
  const r3 = await run(['--project', p, '--ingest']);
  assert.equal(r3.code, 0, r3.lines.join('\n'));
  const shots = r3.lines.filter((l) => /^get_screenshot nodeId /.test(l));
  assert.equal(shots.length, 2, r3.lines.join('\n'));
  assert.equal(shots[0], `get_screenshot nodeId 10:1 -> ${join(F, 'shot-01.png')}`);
  writeFileSync(join(F, 'shot-01.png'), 'not an image');
  writeFileSync(join(F, 'shot-02.png'), PNG);
  const badPng = await run(['--project', p, '--ingest']);
  assert.equal(badPng.code, 1);
  assert.ok(badPng.lines.some((l) => l.includes(join(F, 'shot-01.png')) && /not a PNG/.test(l)));
  writeFileSync(join(F, 'shot-01.png'), PNG);
  const r4 = await run(['--project', p, '--ingest']);
  assert.equal(r4.code, 0, r4.lines.join('\n'));
  assert.ok(r4.lines.length <= 15);
  assert.equal(r4.lines.at(-2), `send ${join(F, 'src-clean.js')} with use_figma (removes this read's result frames) (1 use_figma call)`);
  assert.equal(r4.lines.at(-1), `read.json: ${join(src, 'read.json')}`);
  const rd = json(join(src, 'read.json'));
  assert.deepEqual(rd.screens.map((s) => [s.k, s.id, s.status]), [['01', 'home', 'done'], ['02', 'log-in', 'done']]);
  assert.ok(existsSync(join(src, 'decl.json')));
  assert.deepEqual(readdirSync(join(src, 'images')).sort(), ['5e6f7a8b.png', '9c8d7e6f.png']);
  // the same bytes as the bridge writes for the same reads
  const { p: pb, src: sb } = project();
  await run(['--project', pb], { startBridge: fakeBridge({ reads: Object.fromEntries(['10:1', '20:1'].map((id) => [id, lean(id)])) }) });
  const rb = json(join(sb, 'read.json'));
  for (const i of [0, 1]) assert.equal(rb.screens[i].hash, rd.screens[i].hash);
  for (const k of ['01', '02']) assert.deepEqual(readFileSync(join(src, `read-${k}.json`)), readFileSync(join(sb, `read-${k}.json`)));
});

test('courier: a typed result saved as .json and a carrier result saved as .png are both read', async () => {
  const { p, src } = project();
  const F = join(src, 'figma'), R = join(F, 'results');
  await run(['--project', p, '--route', 'courier']);
  writeFileSync(join(R, 'src-list.json'), JSON.stringify(LISTF()));
  assert.equal((await run(['--project', p, '--ingest'])).code, 0);
  const lean = (id) => { const { file, sum, ...rest } = clone(READS()[id]); return withSum({ ...rest, used: [] }); };
  writeFileSync(join(R, 'src-read-01.json'), JSON.stringify(lean('10:1')));
  // a result that is neither JSON nor a carrier PNG is named
  writeFileSync(join(R, 'src-read-02.png'), 'junk');
  const r2 = await run(['--project', p, '--ingest']);
  assert.equal(r2.code, 1);
  assert.ok(r2.lines.some((l) => l.includes(join(R, 'src-read-02.png'))), r2.lines.join('\n'));
  putPng(R, 'src-read-02', lean('20:1'));
  const r = await run(['--project', p, '--ingest']);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.equal(r.lines.filter((l) => /^get_screenshot nodeId /.test(l)).length, 2);
});

test('courier: a cut read gets a new script with a larger budget; its old .json and .png results are removed', async () => {
  const { p, src } = project();
  const { F, R } = await toReads(p, src);
  const budget = (k) => Number(readFileSync(join(F, `src-read-${k}.js`), 'utf8').match(/const BUDGET = (\d+)/)[1]);
  const b0 = budget('01');
  const lean = (id) => { const { file, sum, ...rest } = clone(READS()[id]); return withSum({ ...rest, used: [] }); };
  writeFileSync(join(R, 'src-read-01.json'), JSON.stringify(withSum({ v: 1, id: '10:1', cut: true })));
  putPng(R, 'src-read-01', withSum({ v: 1, id: '10:1', cut: true }));
  putPng(R, 'src-read-02', lean('20:1'));
  const r = await run(['--project', p, '--ingest']);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(!existsSync(join(R, 'src-read-01.json')) && !existsSync(join(R, 'src-read-01.png')), 'the cut results are removed');
  assert.ok(existsSync(join(R, 'src-read-02.png')));
  assert.ok(budget('01') > b0);
  assert.deepEqual(keysOf(r), ['src-read-01']);
});

test('courier: round 1 while a read is unfinished warns and starts again (exit 0)', async () => {
  const { p, src } = project();
  const { F, R } = await toReads(p, src);
  assert.ok(existsSync(join(F, 'src-read-01.js')));
  const r = await run(['--project', p, '--route', 'courier']);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => /unfinished/.test(l)), r.lines.join('\n'));
  assert.ok(!existsSync(join(F, 'src-read-01.js')) && existsSync(join(F, 'src-list.js')) && existsSync(R));
});

test('courier: a missing read result is named, exit 1, nothing written', async () => {
  const { p, src } = project();
  const { R } = await toReads(p, src);
  const lean = (id) => { const { file, sum, ...rest } = clone(READS()[id]); return withSum({ ...rest, used: [] }); };
  putPng(R, 'src-read-01', lean('10:1'));
  const r = await run(['--project', p, '--ingest']);
  assert.equal(r.code, 1);
  assert.ok(r.lines.some((l) => l.includes(join(R, 'src-read-02'))), r.lines.join('\n'));
  assert.ok(!existsSync(join(src, 'read.json')) && !existsSync(join(src, 'read-01.json')));
});

test('a read whose images / svgs keys are not content hashes is refused (no file outside <out>/source)', async () => {
  const { p, src } = project();
  const { R } = await toReads(p, src);
  const evil = clone(FIX[0]);
  evil.images['../../../evil'] = evil.images['5e6f7a8b'];
  putPng(R, 'src-read-01', withSum(evil));
  putPng(R, 'src-read-02', READS()['20:1']);
  const r = await run(['--project', p, '--ingest']);
  assert.equal(r.code, 1);
  assert.ok(r.lines.some((l) => l.includes(join(R, 'src-read-01.png')) && /not a content hash/.test(l)), r.lines.join('\n'));
  assert.ok(!existsSync(join(src, '..', '..', 'evil.png')) && !existsSync(join(src, 'images')));
  const svg = clone(FIX[0]);
  svg.svgs['../x'] = 'svg';
  const r2 = await run(['--project', project().p], { startBridge: fakeBridge({ reads: { ...READS(), '10:1': withSum(svg) } }) });
  assert.equal(r2.code, 1);
  assert.ok(r2.lines.some((l) => l.includes('Home') && /not a content hash/.test(l)), r2.lines.join('\n'));
});

test('images/ cleanup removes only its own unused <hash>.png files', async () => {
  const { p, src } = project();
  await run(['--project', p], { startBridge: fakeBridge() });
  writeFileSync(join(src, 'images', 'notes.txt'), 'mine');
  writeFileSync(join(src, 'images', 'logo.png'), PNG);
  writeFileSync(join(src, 'images', '0000abcd.png'), PNG); // looks like ours, no read names it
  await run(['--project', p], { startBridge: fakeBridge() });
  assert.deepEqual(readdirSync(join(src, 'images')).sort(), ['5e6f7a8b.png', '9c8d7e6f.png', 'logo.png', 'notes.txt']);
});

test('R3: screen ids stay stable on a partial rerun (--only the first of two same-name frames)', async () => {
  const { p, src } = project();
  const twin = clone(FIX[0]);
  twin.id = '30:1'; twin.root.id = '30:1';
  const reads = { '10:1': withSum(FIX[0]), '30:1': withSum(twin) };
  const list = [{ id: '10:1', name: 'Home', w: 375, h: 812 }, { id: '30:1', name: 'Home', w: 375, h: 812 }];
  await run(['--project', p], { startBridge: fakeBridge({ reads, list }) });
  assert.deepEqual(json(join(src, 'read.json')).screens.map((s) => [s.id, s.status]), [['home', 'done'], ['s2', 'done']]);
  const seen = [];
  const r = await run(['--project', p, '--only', 'Home'], { startBridge: fakeBridge({ seen, reads, list }) });
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(json(join(src, 'read.json')).screens.map((s) => [s.id, s.status]), [['home', 'done'], ['s2', 'done']]);
});

test('courier: the last round keeps stdout at 15 lines with ~14 changed: warnings; clean line and read.json stay last', async () => {
  const n = 15;
  const mk = (rename) => {
    const reads = {}, list = [];
    for (let i = 0; i < n; i++) {
      const r = clone(FIX[0]); r.id = `${100 + i}:1`; r.root.id = r.id; r.root.name = rename ? `v2 ${i}` : `S${i}`;
      const { file, sum, ...rest } = r;
      reads[r.id] = withSum({ ...rest, used: [] }); list.push({ id: r.id, name: `S${i}`, w: 375, h: 812 });
    }
    return { reads, list };
  };
  const { p, src } = project();
  const a = mk(false);
  await run(['--project', p], { startBridge: fakeBridge({ reads: a.reads, list: a.list }) }); // old read.json
  const b = mk(true);
  const F = join(src, 'figma'), R = join(F, 'results');
  await run(['--project', p, '--route', 'courier']);
  putPng(R, 'src-list', { v: 1, page: 'Screens', screens: b.list, file: FIX[0].file, notes: [] });
  await run(['--project', p, '--ingest']);
  for (const k of Object.keys(b.reads)) putPng(R, `src-read-${String(Object.keys(b.reads).indexOf(k) + 1).padStart(2, '0')}`, b.reads[k]);
  await run(['--project', p, '--ingest']);
  for (let i = 1; i <= n; i++) writeFileSync(join(F, `shot-${String(i).padStart(2, '0')}.png`), PNG);
  const r = await run(['--project', p, '--ingest']);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.filter((l) => /^changed:|more$/.test(l)).length >= 10, r.lines.join('\n'));
  assert.ok(r.lines.length <= 15, `${r.lines.length} lines`);
  assert.equal(r.lines.at(-2), `send ${join(F, 'src-clean.js')} with use_figma (removes this read's result frames) (1 use_figma call)`);
  assert.equal(r.lines.at(-1), `read.json: ${join(src, 'read.json')}`);
});

test('courier: a bad .json beside a good .png: the good one is used; both bad: both named', async () => {
  const { p, src } = project();
  const { R } = await toReads(p, src);
  const lean = (id) => { const { file, sum, ...rest } = clone(READS()[id]); return withSum({ ...rest, used: [] }); };
  writeFileSync(join(R, 'src-read-01.json'), JSON.stringify({ ...lean('10:1'), name: 'Changed' }));
  putPng(R, 'src-read-02', lean('20:1'));
  putPng(R, 'src-read-01', { ...lean('10:1'), name: 'Also changed' });
  const bad = await run(['--project', p, '--ingest']);
  assert.equal(bad.code, 1);
  const l = bad.lines.join('\n');
  assert.ok(l.includes(join(R, 'src-read-01.json')) && l.includes(join(R, 'src-read-01.png')) && /remove the wrong one/.test(l), l);
  putPng(R, 'src-read-01', lean('10:1'));
  const ok = await run(['--project', p, '--ingest']);
  assert.equal(ok.code, 0, ok.lines.join('\n'));
});

test('courier: source.route courier in the project starts the courier round without --route; --route bridge overrides it', async () => {
  const { p, src } = project({ route: 'courier' });
  const r = await run(['--project', p]);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(existsSync(join(src, 'figma', 'carrier.js')));
  const b = project({ route: 'courier' });
  const seen = [];
  await run(['--project', b.p, '--route', 'bridge'], { startBridge: fakeBridge({ seen }) });
  assert.ok(!existsSync(join(b.src, 'figma', 'carrier.js')));
});

test('courier: round 1 with --out: every printed --ingest line keeps --out; the printed command works exactly as printed', async () => {
  const { p, src } = project();
  const other = join(tmp(), 'other-out');
  const F = join(other, 'source', 'figma'), R = join(F, 'results');
  const printed = (r) => r.lines.find((l) => l.startsWith('then run again: ') || /then run again: node /.test(l)).replace(/^.*then run again: /, '').replace(/ \(1x.*$/, '');
  const args = (cmd) => cmd.slice(cmd.indexOf('--project')).split(' ');
  const r1 = await run(['--project', p, '--route', 'courier', '--out', other]);
  assert.equal(r1.code, 0, r1.lines.join('\n'));
  assert.ok(printed(r1).endsWith(`--out ${other} --ingest`), r1.lines.join('\n'));
  assert.ok(!existsSync(join(src, 'figma')), 'the project out is untouched');
  putPng(R, 'src-list', LISTF());
  const r2 = await run(args(printed(r1)));
  assert.equal(r2.code, 0, r2.lines.join('\n'));
  assert.ok(printed(r2).endsWith(`--out ${other} --ingest`));
  const lean = (id) => { const { file, sum, ...rest } = clone(READS()[id]); return withSum({ ...rest, used: [] }); };
  putPng(R, 'src-read-01', lean('10:1'));
  putPng(R, 'src-read-02', lean('20:1'));
  const r3 = await run(args(printed(r2)));
  assert.equal(r3.code, 0, r3.lines.join('\n'));
  const shot = r3.lines.find((l) => l.startsWith('get_screenshot returns'));
  assert.ok(shot.includes(`--out ${other} --ingest`), shot);
  for (const k of ['01', '02']) writeFileSync(join(F, `shot-${k}.png`), PNG);
  const r4 = await run(args(shot.replace(/^.*then run again: /, '').replace(/ \(1x.*$/, '')));
  assert.equal(r4.code, 0, r4.lines.join('\n'));
  assert.ok(existsSync(join(other, 'source', 'read.json')) && !existsSync(join(src, 'read.json')));
});

test('courier: a bad result names what to do and prints the courier line for that key; a bridge read abandons an unfinished courier round', async () => {
  const { p, src } = project();
  const { F, R } = await toReads(p, src);
  writeFileSync(join(R, 'src-read-01.json'), JSON.stringify({ carrier: true, error: 'x' }));
  putPng(R, 'src-read-02', { ...clone(READS()['20:1']), name: 'Changed' });
  const bad = await run(['--project', p, '--ingest']);
  assert.equal(bad.code, 1);
  const l = bad.lines.join('\n');
  assert.match(l, /send src-read-01 again/);
  assert.match(l, /send src-read-02 again/);
  assert.deepEqual(keysOf(bad), ['src-read-01', 'src-read-02']);
  // a bridge read while the courier round is unfinished: the round is abandoned
  await run(['--project', p, '--route', 'bridge'], { startBridge: fakeBridge({ seen: [] }) });
  assert.ok(!existsSync(join(F, 'state.json')), 'the abandoned courier state is gone');
  const again = await run(['--project', p, '--ingest']);
  assert.equal(again.code, 2);
  assert.match(again.lines.join('\n'), /no courier round/);
});
