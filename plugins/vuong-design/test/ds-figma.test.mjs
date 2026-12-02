// ds / cmp / ids from a Figma source (plan 10 Task 5). <out>/source is built by source.mjs from the reads of
// test/fixtures/figma-read-mini.json through a fake bridge (no Figma, no plugin); ds.mjs then runs without a browser
// (no lint, no capture, no proxy verify: "not applicable (Figma source)").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runSource } from '../core/source.mjs';
import { fnv } from '../core/figma-encode.mjs';
import { main as dsMain } from '../core/ds.mjs';
import { main as cmpMain } from '../core/cmp.mjs';
import { main as idsMain } from '../core/ids.mjs';
import { runFigmaSource } from '../core/pipeline-figma.mjs';
import { shotSource } from '../core/ids-shots.mjs';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/figma-read-mini.json', import.meta.url), 'utf8'));
const LINK = 'https://www.figma.com/design/AbCdEf0123456789xyZ/Fake';
const tmp = () => mkdtempSync(join(tmpdir(), 'vd-ds-figma-'));
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const withSum = (o) => { const { sum, ...rest } = o; return { ...rest, sum: fnv(JSON.stringify(rest)) }; };
const clone = (o) => JSON.parse(JSON.stringify(o));
// a PNG header (signature + IHDR) of w x h: enough for a size check; the bytes are copied, never decoded
const fakePng = (w, h) => { const b = Buffer.alloc(33); b.writeUInt32BE(0x89504e47, 0); b.writeUInt32BE(0x0d0a1a0a, 4); b.writeUInt32BE(13, 8); b.write('IHDR', 12); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
// a browser that must not be used: the Figma path renders nothing
const NO_BROWSER = { newPage() { throw new Error('the browser was used'); }, close: async () => {}, version: () => 'none' };

// list: [{ id, name, w, h }]; reads: node id -> FRead; fail: node id -> error; shot: (node id, w, h) -> PNG (scale 2)
function fakeBridge({ reads, list, fail = {}, shot = (id, w, h) => fakePng(w * 2, h * 2) }) {
  const size = Object.fromEntries(list.map((s) => [s.id, s]));
  return async (o) => {
    const jobs = [];
    for (let j; (j = o.next());) {
      let p;
      if (j.kind === 'shot') p = { ok: true, png: shot(j.root, size[j.root].w, size[j.root].h) };
      else if (j.key === 'list') p = { ok: true, text: JSON.stringify({ v: 1, page: 'Screens', screens: list }) };
      else {
        const id = j.code.match(/const ID = "([^"]+)"/)[1];
        p = fail[id] ? { ok: false, error: fail[id] } : { ok: true, text: JSON.stringify(reads[id]) };
      }
      const r = await o.onResult(j, p);
      jobs.push({ key: j.key, ok: r.ok });
    }
    return { port: 1, done: Promise.resolve({ ok: true, jobs }) };
  };
}

// a Figma project whose <out>/source holds the fixture's screens (plus `more` reads), read through the fake bridge
async function figmaProject({ more = [], fail = {}, shot, extra = {} } = {}) {
  const d = tmp();
  const p = join(d, 'vd-project.json');
  writeFileSync(p, JSON.stringify({ version: 1, source: { kind: 'figma', file: 'Fake file', link: LINK, page: 'Screens' }, out: 'build/vd-ds', ...extra }));
  const all = [...FIX, ...more];
  const reads = Object.fromEntries(all.map((r) => [r.id, withSum(r)]));
  const list = all.map((r) => ({ id: r.id, name: r.name, w: r.w, h: r.h }));
  const r = await runSource(['--project', p], { log: () => {}, pluginDir: join(tmp(), 'plugin'), startBridge: fakeBridge({ reads, list, fail, ...(shot ? { shot } : {}) }) });
  const out = join(d, 'build', 'vd-ds');
  return { d, p, out, src: join(out, 'source'), source: r };
}
const quiet = () => { const lines = []; return { lines, log: (m) => lines.push(String(m)) }; };
const ds = (fp, deps = {}) => { const q = quiet(); return dsMain(['--project', fp.p], { log: q.log, cwd: fp.d, browser: NO_BROWSER, ...deps }).then((code) => ({ code, lines: q.lines })); };

test('runFigmaSource: the runFile shape, one width, the shot as the screen picture, ids as read.json gives them', async () => {
  const fp = await figmaProject();
  const res = await runFigmaSource(fp.src);
  assert.equal(res.cached, 0);
  assert.equal(res.screens.length, 2);
  const rd = json(join(fp.src, 'read.json'));
  assert.deepEqual(res.screens.map((e) => e.screen.id), rd.screens.map((s) => s.id));
  const [home] = res.screens;
  assert.equal(home.screen.oneWidth, true);
  assert.deepEqual(home.screen.W, [375, 375]);
  assert.deepEqual(home.screen.H, [812, 812]);
  const shot = readFileSync(join(fp.src, 'shot-01.png'));
  assert.ok(home.screen.png[0].equals(shot) && home.screen.png[1].equals(shot));
  assert.deepEqual(home.inferred.flags, []);
  assert.deepEqual(home.modelled.flags, []);
  assert.equal(home.modelled.spec.model, 'figma');
  const r = home.report;
  assert.equal(r.id, 'home');
  assert.equal(r.figmaSource, true);
  assert.equal(r.checked, r.total);
  assert.ok(r.total > 1);
  assert.deepEqual([r.unchecked, r.roots, r.needsApproval, r.data, r.flags, r.modelAccepted, r.pixel], [[], [], [], [], [], [], null]);
  assert.deepEqual(r.skipped, ['verify: not applicable (Figma source)']);
  assert.deepEqual(r.absFrames, ['n.1']);
  assert.deepEqual(r.shot, { file: 'shot-01.png', w: 750, h: 1624, scale: 2 });
  // normalize gets every screen at once, as runFile gives it
  let seen = null;
  const res2 = await runFigmaSource(fp.src, { normalize: (items) => { seen = items.map((it) => it.screen.id); return items.map((it) => ({ spec: it.modelled.spec, applied: [] })); } });
  assert.deepEqual(seen, ['home', 'log-in']);
  assert.ok(res2.screens[0].target && res2.screens[0].target.spec);
});

test('ds.mjs --project on a Figma source: no browser, no lint, every ds file; tokens keep the Figma names', async () => {
  const fp = await figmaProject();
  assert.equal(fp.source.code, 0, fp.source.lines.join('\n'));
  const r = await ds(fp);
  assert.equal(r.code, 0, r.lines.join('\n'));
  for (const f of ['ir.json', 'spec-home.json', 'spec-log-in.json', 'spec-norm-home.json', 'spec-norm-log-in.json', 'tokens.json', 'questions.json', 'design-system.html', 'report.json', 'report.html', 'coverage.json']) {
    assert.ok(existsSync(join(fp.out, f)), f);
  }
  assert.ok(!existsSync(join(fp.out, 'lint.json')), 'no lint for a Figma source');
  assert.ok(!r.lines.some((l) => /^lint/.test(l)), r.lines.join('\n'));
  const rep = json(join(fp.out, 'report.json'));
  assert.equal(rep.args.source, 'figma');
  assert.equal(rep.args.html, undefined);
  assert.equal(rep.pass, true);
  const ir = json(join(fp.out, 'ir.json'));
  assert.equal(ir.source, 'figma');
  assert.deepEqual(ir.screens.map((s) => s.id), json(join(fp.src, 'read.json')).screens.map((s) => s.id));
  assert.ok(ir.screens.every((s) => s.darkMode === true), 'darkMode from the Figma collections (two modes), not from HTML');
  assert.ok(ir.screens.every((s) => !s.png), 'no PNG in ir.json');
  // the Figma variable is the token's source name, as a CSS variable is for HTML (role key: '/' -> '-')
  const role = json(join(fp.out, 'tokens.json')).role['color-primary'];
  assert.ok(role, 'role color-primary');
  assert.equal(role.$extensions['vuong-design'].var, 'color/primary');
  const html = readFileSync(join(fp.out, 'report.html'), 'utf8');
  assert.ok(html.includes('not applicable (Figma source)'));
  assert.ok(html.includes('n.1'), 'absFrames listed');
  // the screen picture for the ID review page is the Figma shot, drawn at the screen size
  assert.ok(readFileSync(join(fp.out, 'screen-home.png')).equals(readFileSync(join(fp.src, 'shot-01.png'))));
  const s = shotSource({ code: 'home', raw: 'home', dsDir: fp.out, irScreen: ir.screens[0] });
  assert.deepEqual([s.source, s.w, s.h], ['html', 375, 812]);
  assert.equal(json(join(fp.out, 'coverage.json')).items.find((i) => i.id === 'color-theme').state, 'covered');
  // ids run on it
  const qi = quiet();
  assert.equal(await idsMain(['--project', fp.p], { log: qi.log, err: qi.log, cwd: fp.d }), 0, qi.lines.join('\n'));
  assert.ok(existsSync(join(fp.d, 'ids', 'home.json')) && existsSync(join(fp.d, 'ids', 'log-in.json')), qi.lines.join('\n'));
});

test('ds on a Figma source: a failed screen is reported, not converted; ids follow read.json (taken in k order)', async () => {
  // Home (10:1) fails, Log in, then a second Home: the failed one keeps "home", the second gets s3
  const twin = clone(FIX[0]); twin.id = '30:1'; twin.root.id = '30:1';
  const fp = await figmaProject({ more: [twin], fail: { '10:1': 'boom' } });
  const rd = json(join(fp.src, 'read.json'));
  assert.deepEqual(rd.screens.map((s) => [s.id, s.status]), [['home', 'failed'], ['log-in', 'done'], ['s3', 'done']]);
  const r = await ds(fp);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.includes('Home') && /failed/.test(l) && l.includes('boom')), r.lines.join('\n'));
  assert.deepEqual(json(join(fp.out, 'ir.json')).screens.map((s) => s.id), ['log-in', 's3']);
});

test('ds on a Figma source: shot scale 1 (courier) is kept as is; a shot of another size is noted', async () => {
  const one = await figmaProject({ shot: (id, w, h) => fakePng(w, h) });
  const r1 = await runFigmaSource(one.src);
  assert.deepEqual(r1.screens[0].report.shot, { file: 'shot-01.png', w: 375, h: 812, scale: 1 });
  assert.ok(!r1.screens[0].report.notes.some((n) => /shot/.test(n)));
  const odd = await figmaProject({ shot: () => fakePng(100, 100) });
  const r2 = await runFigmaSource(odd.src);
  assert.equal(r2.screens[0].report.shot.scale, null);
  assert.ok(r2.screens[0].report.notes.some((n) => n.includes('shot-01.png') && n.includes('100 × 100')), r2.screens[0].report.notes.join('\n'));
  assert.ok(r2.screens[0].screen.png[0].equals(fakePng(100, 100)), 'not rescaled');
});

test('ds on a Figma source: no read.json, or a read file changed since, is a usage error naming source.mjs', async () => {
  const d = tmp();
  const p = join(d, 'vd-project.json');
  writeFileSync(p, JSON.stringify({ version: 1, source: { kind: 'figma', file: 'Fake file', link: LINK }, out: 'o' }));
  const r = await ds({ p, d });
  assert.equal(r.code, 2);
  assert.ok(r.lines.some((l) => l.includes('source.mjs')), r.lines.join('\n'));
  const fp = await figmaProject();
  const f = join(fp.src, 'read-02.json');
  writeFileSync(f, readFileSync(f, 'utf8').replace('"Log in"', '"Log on"'));
  const r2 = await ds(fp);
  assert.equal(r2.code, 2);
  assert.ok(r2.lines.some((l) => l.includes('read-02.json') && l.includes('source.mjs')), r2.lines.join('\n'));
});

test('cmp.mjs --project on a Figma source: Button from the Figma declarations; the user declaration of the class wins', async () => {
  const fp = await figmaProject({ extra: { components: 'vd-components.json' } });
  assert.equal((await ds(fp)).code, 0);
  const q = quiet();
  assert.equal(await cmpMain(['--project', fp.p], { log: q.log, err: q.log, cwd: fp.d, generated: 'x' }), 0, q.lines.join('\n'));
  const cmps = json(join(fp.out, 'components.json'));
  const btn = cmps.components.find((c) => c.name === 'Button');
  assert.ok(btn, JSON.stringify(cmps.components.map((c) => c.name)));
  assert.equal(btn.kind, 'button');
  assert.ok(btn.variants.length >= 2, JSON.stringify(btn.variants.map((v) => v.props)));
  assert.ok(q.lines.some((l) => l.includes('decl.json')), q.lines.join('\n'));
  // the user's vd-components.json declares the same class: theirs is used, the Figma one is not merged into it
  writeFileSync(join(fp.d, 'vd-components.json'), JSON.stringify({ version: 1, classes: { button: { name: 'Knob', kind: 'button' } } }));
  assert.equal(await cmpMain(['--project', fp.p], { log: () => {}, err: () => {}, cwd: fp.d, generated: 'x' }), 0);
  const names = json(join(fp.out, 'components.json')).components.map((c) => c.name);
  assert.ok(names.some((n) => n.startsWith('Knob')), JSON.stringify(names));
  assert.ok(!names.includes('Button'), JSON.stringify(names));
});
