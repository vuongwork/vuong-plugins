// R108: the components chooser (advice in the draft, declFromChoice, answer.mjs --components) and R109: the file lock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { componentsDraft, findComponents, readComponentsFile } from '../core/components.mjs';
import { declFromChoice, chooserPage, countsOf } from '../core/components-choose.mjs';
import { main } from '../core/answer.mjs';
import { fileLock } from '../core/page-lock.mjs';

const BG = 'rgb(255, 255, 255)';
const F = (cls, o = {}, ...kids) => ({ t: 'F', cls, ...o, kids });
const T = (text, cls = 't') => ({ t: 'T', cls, text });
function node(d, id) {
  const sn = { id, t: d.t, w: 10, h: 10, sz: ['HUG', 'HUG'] };
  if (d.t === 'F') sn.lay = { d: 'H', p: [0, 0, 0, 0], g: 0, pa: 'S', ca: 'S' };
  if (d.bg) sn.paint = { bg: d.bg };
  if (d.text != null) { sn.runs = [{ t: d.text }]; sn.font = { ff: 'Inter', fs: '14px', fw: '400', lh: 20, c: 'rgb(0, 0, 0)' }; }
  const ir = { id, kind: d.t === 'T' ? 'text' : 'frame', tag: d.t === 'T' ? 'span' : 'div', cls: d.cls || '', paint: {} };
  const kids = (d.kids || []).map((k, i) => node(k, `${id}.${i}`));
  if (kids.length) { sn.kids = kids.map((k) => k.sn); ir.kids = kids.map((k) => k.ir); }
  return { sn, ir };
}
const scr = (id, ...kids) => { const { sn, ir } = node(F('sc', { bg: BG }, ...kids), 'n'); return { screen: { id, name: id, tree: ir }, spec: sn }; };
const card = (t) => F('card', { bg: BG }, T(t), F('pill', { bg: BG }, T('p')));
const btn = (t) => F('btn', { bg: BG }, T(t));
// btn: a control (kind from the class name); card: painted, on 2 screens, holds pill each time; solo: 1 screen only
const SCREENS = [scr('s1', btn('Go'), card('a'), F('solo', { bg: BG }, T('only'))), scr('s2', btn('Stop'), card('b'))];

test('R108 the draft advises which classes to keep, with the reason', () => {
  const d = componentsDraft(SCREENS);
  assert.deepEqual(Object.fromEntries(Object.entries(d.advice).map(([c, a]) => [c, [a.keep, a.why]])), {
    btn: [true, 'a control (button)'],
    card: [true, 'used on 2 screens'],
    pill: [false, 'always inside another component'],
    solo: [false, 'used on 1 screen only'],
  });
  // the draft still reads as a declarations file
  const f = join(mkdtempSync(join(tmpdir(), 'vd-adv-')), 'd.json');
  writeFileSync(f, JSON.stringify(d));
  assert.deepEqual(Object.keys(readComponentsFile(f).classes).sort(), ['btn', 'card', 'pill', 'solo']);
});

test('R108 declFromChoice: ticked classes are declared, every other class component is dropped (nested ones too)', () => {
  const draft = componentsDraft(SCREENS);
  assert.deepEqual(findComponents(SCREENS).components.map((c) => c.name), ['btn', 'card', 'solo']);
  const only = declFromChoice(SCREENS, draft, { btn: { kind: 'button' } });
  assert.deepEqual(only.decl.classes, { btn: { kind: 'button' } });
  // card dropped frees pill (it was nested in card): dropped in the next round
  assert.deepEqual(only.dropped, ['card', 'pill', 'solo']);
  assert.deepEqual(only.found.components.map((c) => c.name), ['btn']);
  assert.deepEqual(countsOf(only.found), { components: 1, variants: 1, instances: 2, layers: 0, names: ['btn'] });
  const two = declFromChoice(SCREENS, draft, { btn: {}, card: { kind: 'other' } });
  assert.deepEqual(two.found.components.map((c) => c.name), ['btn', 'card']);
  assert.deepEqual(two.dropped, ['solo']);
  assert.throws(() => declFromChoice(SCREENS, draft, { nope: {} }), /not a class of the draft/);
  assert.throws(() => declFromChoice(SCREENS, draft, { btn: { kind: 'lever' } }), /kind "lever"/);
});

test('R108 chooserPage: recommended rows ticked, a saved choice wins, locked when opened as a file', () => {
  const draft = componentsDraft(SCREENS);
  const html = chooserPage({ draft, target: '/p/vd-components.json', cmd: 'node answer.mjs --components' });
  const ticked = (h) => [...h.matchAll(/<tr data-cls="([^"]+)"[^>]*><td[^>]*><input type="checkbox" class="tick"[^>]*?( checked)?>/g)].filter((m) => m[2]).map((m) => m[1]).sort();
  assert.deepEqual(ticked(html), ['btn', 'card']);
  assert.match(html, /2 of 4 classes are recommended/);
  assert.deepEqual(ticked(chooserPage({ draft, current: { classes: { solo: { kind: 'other' } } }, target: 'x', cmd: 'c' })), ['solo']);
  assert.ok(html.includes(fileLock('node answer.mjs --components')));
  assert.match(fileLock('cmd <x>'), /cmd \\u003cx>/, 'the command cannot close the script');
});

test('R108 answer.mjs --components: /choose, /components/check counts, /components/save writes the file and runs cmp', async () => {
  const d = mkdtempSync(join(tmpdir(), 'vd-choose-'));
  writeFileSync(join(d, 'ir.json'), JSON.stringify({ file: 'x.html', screens: SCREENS.map((s) => s.screen) }));
  for (const s of SCREENS) writeFileSync(join(d, `spec-norm-${s.screen.id}.json`), JSON.stringify(s.spec));
  for (const [f, b] of [['design-system.html', '<p>ds</p></body>'], ['questions.json', '[]']]) writeFileSync(join(d, f), b);
  const rules = join(d, 'vd-rules.json'), cf = join(d, 'vd-components.json');
  writeFileSync(rules, JSON.stringify({ version: 1, answers: {} }));
  const logs = [];
  let opened = null;
  assert.equal((await main(['--out', d, '--rules', rules, '--components'], { log: (x) => logs.push(x), open: () => {} })).code, 2, 'no components file named');
  const r = await main(['--out', d, '--rules', rules, '--components', '--components-file', cf], { log: (x) => logs.push(x), open: (u) => { opened = u; } });
  try {
    assert.equal(r.code, 0);
    assert.match(opened, /\/choose$/);
    const page = await (await fetch(r.url)).text();
    assert.match(page, /<tr data-cls="btn"/);
    assert.match(page, /--components/, 'the lock names the command that serves the page');
    const post = (p, body) => fetch(r.url.replace(/choose$/, p), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const chk = await (await post('components/check', { classes: { btn: { kind: 'button' } } })).json();
    assert.deepEqual([chk.components, chk.names, chk.dropped], [1, ['btn'], ['card', 'pill', 'solo']]);
    assert.equal(existsSync(cf), false, 'check writes nothing');
    const res = await post('components/save', { classes: { btn: { kind: 'button' }, card: { kind: 'other' } } });
    const j = await res.json();
    assert.equal(res.status, 200, JSON.stringify(j));
    assert.deepEqual([j.cmp.code, j.counts.names, j.backup], [0, ['btn', 'card'], 'none (new file)']);
    const saved = readComponentsFile(cf);
    assert.deepEqual([Object.keys(saved.classes), saved.drop], [['btn', 'card'], ['solo']]);
    assert.deepEqual(JSON.parse(readFileSync(join(d, 'components.json'), 'utf8')).components.map((c) => c.name), ['btn', 'card']);
    // R117: the cmp the server ran is in the runs log of the ds folder
    const runs = readFileSync(join(d, 'runs.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual(runs.map((x) => [x.tool, x.code]), [['cmp', 0]]);
    // saved again: the old file is the backup; the page shows the saved choice
    const again = await (await post('components/save', { classes: { btn: {} } })).json();
    assert.equal(again.backup, `${cf}.bak`);
    assert.deepEqual(Object.keys(readComponentsFile(`${cf}.bak`).classes), ['btn', 'card']);
    const bad = await post('components/save', { classes: { nope: {} } });
    assert.equal(bad.status, 400);
    assert.deepEqual(Object.keys(readComponentsFile(cf).classes), ['btn'], 'a bad choice changes nothing');
  } finally { await r.close(); }
});

test('R118 the draft reads the kind from short class names too (rd, cb)', () => {
  const r = (t) => F('rd', { bg: BG }, T(t)), c = (t) => F('cb', { bg: BG }, T(t));
  const d = componentsDraft([scr('s1', r('a'), c('b')), scr('s2', r('c'), c('d'))]);
  assert.deepEqual([d.classes.rd.kind, d.classes.cb.kind], ['radio', 'checkbox']);
  assert.deepEqual([d.advice.rd.why, d.advice.cb.why], ['a control (radio)', 'a control (checkbox)']);
});
