// ds / cmp / ids from a Figma source (plan 10 Task 5). <out>/source is built by source.mjs from the reads of
// test/fixtures/figma-read-mini.json through a fake bridge (no Figma, no plugin); ds.mjs then runs without a browser
// (no lint, no capture, no proxy verify: "not applicable (Figma source)").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { runSource } from '../core/source.mjs';
import { fnv } from '../core/figma-encode.mjs';
import { main as dsMain } from '../core/ds.mjs';
import { main as cmpMain } from '../core/cmp.mjs';
import { main as idsMain } from '../core/ids.mjs';
import { runFigmaSource } from '../core/pipeline-figma.mjs';
import { shotSource } from '../core/ids-shots.mjs';
import { varsPlan, varNames, varsPayload } from '../core/figma-vars.mjs';
import { encodeScreen, newTables } from '../core/figma-encode.mjs';
import { makeFakeFigma } from './fake-figma.mjs';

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
      else if (j.key === 'list') p = { ok: true, text: JSON.stringify({ v: 1, page: 'Screens', screens: list, file: Object.values(reads)[0].file, notes: [] }) };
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
  // R4: the Figma variable is the token: path = its name (role.color.primary), its identity in $extensions
  const tok = json(join(fp.out, 'tokens.json'));
  const role = tok.role.color && tok.role.color.primary;
  assert.ok(role, JSON.stringify(Object.keys(tok.role)));
  assert.equal(tok.role['color-primary'], undefined);
  const ext = role.$extensions['vuong-design'];
  assert.deepEqual([ext.var, ext.collection, ext.id], ['color/primary', 'Colors', 'VariableID:1:1']);
  assert.ok(tok.role.space && tok.role.space.md, 'space/md -> role.space.md');
  // figma-vars: the Figma variables are existing ones (bound by their exact name, never created); no primitive is made
  // for a value only they use
  const plan = varsPlan(tok);
  assert.deepEqual(plan.existing.map((x) => [x.name, x.coll, x.id]), [['color/primary', 'Colors', 'VariableID:1:1'], ['space/md', 'Space', 'VariableID:1:2']]);
  assert.ok(!plan.vars.some((v) => v.name === 'color/primary' || v.name.startsWith('role/')), JSON.stringify(plan.vars.map((v) => v.name)));
  const prim = role.$value.slice(1, -1);
  assert.ok(plan.skipped.some((x) => x.path === prim && x.reason === 'figma-variable'), JSON.stringify(plan.skipped));
  assert.ok(!plan.vars.some((v) => v.name === prim.replace(/^primitive\./, '').replace(/\./g, '/')));
  const names = varNames(tok);
  assert.ok(names.includes('color/primary') && names.includes('space/md'));
  const code = varsPayload(tok).join('\n');
  assert.ok(code.includes('getVariableByIdAsync') && code.includes('"VariableID:1:1"'));
  assert.ok(!/\["color\/primary",[01],/.test(code), 'no create / set entry for color/primary');
  // the encoder binds the buttons' fill to the Figma variable itself
  const map = json(join(fp.out, 'token-map.json'));
  const home = ir.screens[0], tables = newTables(names);
  const enc = encodeScreen(json(join(fp.out, 'spec-norm-home.json')), { screen: home.id, file: ir.file, W: home.W, map, svgDefs: home.svgDefs, tables, tokens: tok });
  assert.ok(!enc.unboundList.some((u) => u.path === 'role.color.primary'), JSON.stringify(enc.unboundList));
  assert.ok(enc.tables.V.includes('color/primary'));
  assert.ok(map.home && Object.values(map.home).some((props) => Object.values(props).includes('role.color.primary')), 'the map names the Figma token');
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
  assert.equal(r.code, 1, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.includes('Home') && /failed/.test(l) && l.includes('boom')), r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.includes('run source.mjs again')), r.lines.join('\n'));
  assert.deepEqual(json(join(fp.out, 'ir.json')).screens.map((s) => s.id), ['log-in', 's3']);
  const rep = json(join(fp.out, 'report.json'));
  assert.deepEqual(rep.sourceFailed.map((f) => [f.id, f.name]), [['home', 'Home']]);
  assert.match(rep.sourceFailed[0].error, /boom/);
  const html = readFileSync(join(fp.out, 'report.html'), 'utf8');
  assert.ok(html.includes('Figma screens not read (1)') && html.includes('boom'));
});

test('ds on a Figma source: no screen read -> exit 1 before any output, "run source.mjs again"', async () => {
  const fp = await figmaProject({ fail: { '10:1': 'boom', '20:1': 'boom' } });
  const r = await ds(fp);
  assert.equal(r.code, 1, r.lines.join('\n'));
  assert.ok(r.lines.some((l) => l.includes('run source.mjs again')), r.lines.join('\n'));
  assert.ok(!existsSync(join(fp.out, 'ir.json')));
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
  // the preview resolves against the ds folder: Figma images are source/images/<hash>.png there, and the file exists
  const refs = [...new Set(readFileSync(join(fp.out, 'components.html'), 'utf8').match(/(?:source\/)?images\/[0-9a-f]{8}\.png/g) || [])];
  assert.ok(refs.length, 'the preview draws a Figma image');
  for (const ref of refs) { assert.ok(ref.startsWith('source/'), ref); assert.ok(existsSync(join(fp.out, ref)), ref); }
  // the user's vd-components.json declares the same class: theirs is used, the Figma one is not merged into it
  writeFileSync(join(fp.d, 'vd-components.json'), JSON.stringify({ version: 1, classes: { button: { name: 'Knob', kind: 'button' } } }));
  assert.equal(await cmpMain(['--project', fp.p], { log: () => {}, err: () => {}, cwd: fp.d, generated: 'x' }), 0);
  const names = json(join(fp.out, 'components.json')).components.map((c) => c.name);
  assert.ok(names.some((n) => n.startsWith('Knob')), JSON.stringify(names));
  assert.ok(!names.includes('Button'), JSON.stringify(names));
});

test('figma-vars on a Figma source: the payload finds the Figma variables (id, else collection + name), never creates or sets them', async () => {
  const fp = await figmaProject();
  assert.equal((await ds(fp)).code, 0);
  const tok = json(join(fp.out, 'tokens.json'));
  const run = async (f) => { const out = []; for (const c of varsPayload(tok)) out.push(await new (async () => {}).constructor('figma', c)(f)); return out; };
  // the user's file: color/primary in Colors (another id than the read gave: found by collection + name), space/md in Space
  const f = makeFakeFigma();
  const colors = f.variables.createVariableCollection('Colors'), space = f.variables.createVariableCollection('Space');
  const cp = f.variables.createVariable('color/primary', colors, 'COLOR');
  cp.setValueForMode(colors.modes[0].modeId, { r: 0.1, g: 0.2, b: 0.3, a: 1 });
  const sm = f.variables.createVariable('space/md', space, 'FLOAT');
  sm.setValueForMode(space.modes[0].modeId, 99);
  const rs = await run(f);
  assert.deepEqual(rs.flatMap((r) => r.errors), []);
  assert.equal(rs.reduce((a, r) => a + r.variables.existing, 0), 2);
  const all = await f.variables.getLocalVariablesAsync();
  assert.equal(all.filter((v) => v.name === 'color/primary').length, 1, 'not duplicated');
  assert.ok(!all.some((v) => v.name.startsWith('role/')), JSON.stringify(all.map((v) => v.name)));
  assert.deepEqual(cp.valuesByMode[colors.modes[0].modeId], { r: 0.1, g: 0.2, b: 0.3, a: 1 }, 'value untouched');
  assert.equal(sm.valuesByMode[space.modes[0].modeId], 99, 'value untouched');
  // a Figma variable missing from the file is an error, never created
  const g = makeFakeFigma();
  const rs2 = await run(g);
  assert.deepEqual(rs2.flatMap((r) => r.errors.map((e) => e.name)).sort(), ['color/primary', 'space/md']);
  assert.ok(!(await g.variables.getLocalVariablesAsync()).some((v) => v.name === 'color/primary' || v.name === 'space/md'));
  // the same tokens without the Figma identity (an HTML token set): no lookup code, no x data (the HTML payload is unchanged)
  const html = JSON.parse(JSON.stringify(tok));
  for (const t of [html.role.color.primary, html.role.space.md]) { delete t.$extensions['vuong-design'].id; delete t.$extensions['vuong-design'].collection; }
  const code = varsPayload(html).join('\n');
  assert.ok(!code.includes('getVariableByIdAsync') && !code.includes('"x":'));
  assert.equal(varsPlan(html).existing, undefined);
});

// 0.11.1: primitive colour / shadow names are kept in <out>/names.json (core/names-ledger.mjs)
test('ds names ledger: names.json is written beside tokens.json; a later run follows it; without it a tokens.json seeds it', async () => {
  const fp = await figmaProject();
  let r = await ds(fp);
  assert.equal(r.code, 0, r.lines.join('\n'));
  const led = json(join(fp.out, 'names.json'));
  const tok = json(join(fp.out, 'tokens.json'));
  const colors = Object.keys(tok.primitive.color);
  assert.ok(colors.length >= 2, colors.join());
  assert.deepEqual(Object.values(led.color).sort((a, b) => a - b), colors.map((c) => Number(c.slice(1))));
  assert.equal(led.next.color, colors.length + 1);
  const hexOf = (t, c) => t.primitive.color[c].$value.hex;
  const [c1, c2] = colors;
  // a ledger that gives the first two values each other's numbers: the run follows it, role aliases too
  const swapped = { ...led, color: Object.fromEntries(Object.entries(led.color).map(([k, n]) => [k, n === 1 ? 2 : n === 2 ? 1 : n])) };
  writeFileSync(join(fp.out, 'names.json'), JSON.stringify(swapped));
  r = await ds(fp);
  assert.equal(r.code, 0, r.lines.join('\n'));
  const tok2 = json(join(fp.out, 'tokens.json'));
  assert.deepEqual([hexOf(tok2, c1), hexOf(tok2, c2)], [hexOf(tok, c2), hexOf(tok, c1)]);
  const aliasOf = (t) => JSON.stringify(t.role).match(/\{primitive\.color\.c0[12]\}/g) || [];
  assert.deepEqual(aliasOf(tok2), aliasOf(tok).map((a) => (a.includes('c01') ? a.replace('c01', 'c02') : a.replace('c02', 'c01'))));
  assert.match(readFileSync(join(fp.out, 'tokens.css'), 'utf8'), new RegExp(`--color-c01: ${hexOf(tok, c2)};`));
  assert.deepEqual(json(join(fp.out, 'names.json')).color, Object.fromEntries(Object.entries(swapped.color).sort((a, b) => a[1] - b[1])));
  // no names.json, a tokens.json of an earlier version: its names are kept (seeded), names.json is written
  rmSync(join(fp.out, 'names.json'));
  r = await ds(fp);
  assert.equal(r.code, 0, r.lines.join('\n'));
  assert.deepEqual(json(join(fp.out, 'tokens.json')).primitive.color, tok2.primitive.color);
  assert.equal(json(join(fp.out, 'names.json')).color[Object.keys(swapped.color).find((k) => swapped.color[k] === 1)], 1);
  // a names.json that does not read is a setup error: exit 2, tokens.json untouched
  const before = readFileSync(join(fp.out, 'tokens.json'), 'utf8');
  writeFileSync(join(fp.out, 'names.json'), JSON.stringify({ v: 1, color: { a: 1, b: 1 } }));
  r = await ds(fp);
  assert.equal(r.code, 2);
  assert.match(r.lines.join('\n'), /names ledger .*number 1 is given to both/);
  assert.equal(readFileSync(join(fp.out, 'tokens.json'), 'utf8'), before);
});
