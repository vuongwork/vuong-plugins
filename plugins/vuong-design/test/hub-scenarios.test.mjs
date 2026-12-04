// plan 14 Task 11: the cases a-f of the shared design system (spec §1, §12), end to end through the shared step
// (shared.mjs), the review page server (answer.mjs --shared: POST /shared/save writes the hub) and next.mjs.
// Pure part: the ds outputs of each app (tokens.json, token-map.json, spec-norm, components.json, report.json) are built
// in the test; `fakeDs` stands in for ds / cmp after a save (shared tokens and components take the hub's, the rest stays
// the app's, src as ds / cmp write it). Browser part: the HTML fixtures test/fixtures/hub/app*.html through the real ds.
// App codes and file names are fake (A1, A2, A3, app1.html ...).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main as sharedMain, componentSources, loadApp } from '../core/shared.mjs';
import { startAnswerServer } from '../core/answer.mjs';
import { readProject } from '../core/project-file.mjs';
import { readHub, hubSig } from '../core/hub.mjs';
import { readChoices, openItems, CHOICES_FILE } from '../core/hub-choices.mjs';
import { affectedScreens } from '../core/hub-impact.mjs';
import { nextSteps } from '../core/next.mjs';
import { normalize } from '../core/normalize.mjs';
import { buildTokens } from '../core/tokens.mjs';
import { sharedDesign } from '../core/ds.mjs';

const VD = 'vuong-design';
const tmps = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-hub-scn-')); tmps.push(d); return d; };
const json = (f, x) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(x, null, 1)); };
const rj = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
// a clock in the past, one second per step, so every "newer than" next.mjs reads is decided by the test, not by the disk
let clock = Math.floor(Date.now() / 1000) - 100000;
const tick = (f) => { clock += 1; fs.utimesSync(f, clock, clock); };
const col = (hex, src) => ({ $type: 'color', $value: { colorSpace: 'srgb', hex, alpha: 1 }, $extensions: { [VD]: { src } } });
const DEFAULT_COMPS = [{ name: 'Button', role: 'primary', kids: 1 }, { name: 'Card', role: 'surface', kids: 2 }];

// one app folder <root>/<code lower case>: two screens <code>-01 / <code>-02, each with one instance of every component;
// colors = { key: hex } -> role.color-<key> (CSS variable --color-<key>); comps = [{ name, role (colour key), kids }]
// dark = the Dark theme page's --color-primary (Task 13): vd-project `themes: { Dark: 'dark.html' }`
function makeApp(root, code, { colors = { primary: '#1a73e8', surface: '#ffffff' }, comps = DEFAULT_COMPS, dark } = {}) {
  const dir = path.join(root, code.toLowerCase()), out = path.join(dir, 'out');
  const screens = [`${code}-01`, `${code}-02`];
  json(path.join(dir, 'vd-project.json'), { version: 1, html: 'app.html', out: 'out', shared: '../ds-shared', app: code, ...(dark ? { themes: { Dark: 'dark.html' } } : {}) });
  if (dark) setDark(dir, dark);
  fs.writeFileSync(path.join(dir, 'app.html'), '<html></html>');
  tick(path.join(dir, 'app.html'));
  const map = {};
  for (const s of screens) {
    json(path.join(out, `spec-norm-${s}.json`), { id: 'n', t: 'F', kids: comps.map((c, i) => ({ id: `n.${i}`, t: 'F', kids: Array.from({ length: c.kids }, (_, k) => ({ id: `n.${i}.${k}`, t: 'T', kids: [] })) })) });
    map[s] = Object.fromEntries(comps.map((c, i) => [`n.${i}`, { bg: `role.color-${c.role}` }]));
  }
  json(path.join(out, 'token-map.json'), map);
  const app = { code, dir, out, colors, comps, screens, project: path.join(dir, 'vd-project.json'), hub: path.join(root, 'ds-shared') };
  fakeDs(app);
  return app;
}

const setDark = (dir, hex) => { fs.writeFileSync(path.join(dir, 'dark.html'), `<style>:root { --color-primary: ${hex}; }</style>`); tick(path.join(dir, 'dark.html')); };

// what ds (and cmp) write for the app with the hub as it is now: the hub tokens and components this app uses (apps.json
// `uses`) are the hub's (src shared; a role whose own value differs carries appValue), the others are the app's own
// (R14-5: primitive.<app>.color.<key>, components <app>-<name>, src <app>). report.json passes.
function fakeDs(app) {
  const hub = readHub(app.hub);
  const entry = hub.apps.find((a) => a.app === app.code);
  const uses = (entry && entry.uses) || { tokens: [], components: [] };
  const T = { primitive: { color: {} }, role: {}, component: {} };
  const at = (o, p) => p.split('.').reduce((g, s) => g && g[s], o);
  const set = (o, p, v) => { const s = p.split('.'); let g = o; for (const k of s.slice(0, -1)) g = g[k] ??= {}; g[s.at(-1)] = v; };
  for (const p of uses.tokens) if (p.startsWith('primitive.')) set(T, p, structuredClone(at(hub.tokens, p)));
  for (const [k, hex] of Object.entries(app.colors)) {
    const rp = `role.color-${k}`;
    if (uses.tokens.includes(rp)) {
      const h = structuredClone(at(hub.tokens, rp));
      const target = at(hub.tokens, h.$value.slice(1, -1));
      set(T, h.$value.slice(1, -1), structuredClone(target));
      if (target.$value.hex !== hex) h.$extensions[VD].appValue = hex;
      set(T, rp, h);
    } else {
      set(T, `primitive.${app.code}.color.${k}`, col(hex, app.code));
      set(T, rp, { $type: 'color', $value: `{primitive.${app.code}.color.${k}}`, $extensions: { [VD]: { var: `--color-${k}`, src: app.code } } });
    }
  }
  json(path.join(app.out, 'tokens.json'), T);
  const comps = app.comps.map((c, i) => {
    const shared = uses.components.includes(c.name);
    return { name: shared ? c.name : `${app.code}-${c.name}`, src: shared ? 'shared' : app.code, kind: 'other', axes: ['state'], props: [],
      variants: [{ props: { state: 'default' }, template: { screen: app.screens[0], node: `n.${i}` }, bind: {}, nodes: app.screens.map((s) => ({ screen: s, node: `n.${i}` })) }] };
  });
  json(path.join(app.out, 'components.json'), { v: 1, components: comps });
  for (const [f, b] of [['report.json', { screens: [{ summary: { file: 'app.html', screen: app.screens[0], pass: true }, gate: { pass: true, open: { roots: [], approvals: [], crops: [], cropsLinked: [] } }, report: { data: [], unchecked: [] }, allowlistDraft: [] }] }],
    ['design-system.html', '<p>ds</p>'], ['questions.json', []], ['ir.json', { screens: [] }]]) {
    json(path.join(app.out, f), b);
    tick(path.join(app.out, f));
  }
  for (const f of ['tokens.json', 'components.json', 'token-map.json']) tick(path.join(app.out, f));
}

async function compare(app) {
  const lines = [];
  const code = await sharedMain(['--project', app.project], { log: (s) => lines.push(s), err: (s) => lines.push(s) });
  assert.equal(code, 0, lines.join('\n'));
  tick(path.join(app.out, 'shared.json'));
  return rj(path.join(app.out, 'shared.json'));
}
const serve = (app) => startAnswerServer({ dir: app.out, rulesPath: path.join(app.out, 'vd-rules.json'), sharedProject: readProject(app.project) });
async function submit(srv, app, picks, sig) {
  const r = await fetch(`${srv.url}shared/save`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sig, picks, figmaMode: 'file' }) });
  const body = await r.json();
  if (r.status === 200) { tick(path.join(app.hub, 'hub.lock')); tick(path.join(app.dir, CHOICES_FILE)); }
  return { status: r.status, body };
}
// compare, open the page, Submit the picks (the defaults for every item not named), close the page
async function review(app, picks = () => ({})) {
  const report = await compare(app);
  const srv = await serve(app);
  try {
    const r = await submit(srv, app, picks(report.items), report.hub);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return report;
  } finally { await srv.close(); }
}
const promoteAll = (items) => Object.fromEntries(items.map((i) => [i.id, 'promote']));
// the first app creates the hub with everything, then runs ds and the compare again: decided, nothing open
async function firstApp(root, code = 'A1', opts) {
  const a = makeApp(root, code, opts);
  await review(a, promoteAll);
  fakeDs(a);
  const again = await compare(a);
  assert.deepEqual([again.decide, again.confirm], [0, 0]);
  return a;
}
const hubFiles = (hub) => {
  const out = {};
  const walk = (rel) => {
    for (const e of fs.readdirSync(path.join(hub, rel), { withFileTypes: true })) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(r); else out[r] = fs.readFileSync(path.join(hub, r), 'utf8');
    }
  };
  walk('');
  return out;
};
const groups = (items, kind) => Object.fromEntries(items.filter((i) => !kind || i.kind === kind).map((i) => [i.name, i.group]));
const step = (r, id) => r.steps.find((x) => x.id === id);
// ds and the shared step are done: next goes on to the steps after them (components, ids ...)
const settled = (app) => { const r = nextSteps(readProject(app.project)); assert.ok(step(r, 'ds').done && step(r, 'shared') && step(r, 'shared').done, `${app.code}: ${JSON.stringify(r.next)}`); return r; };

after(() => { for (const d of tmps) fs.rmSync(d, { recursive: true, force: true }); });

test('case a: A2 reuses the hub and adds one component', async () => {
  for (const promote of [false, true]) {
    const root = tmp();
    const a1 = await firstApp(root);
    const before = hubFiles(a1.hub);
    const a2 = makeApp(root, 'A2', { comps: [...DEFAULT_COMPS, { name: 'Badge', role: 'primary', kids: 3 }] });
    const rep = await review(a2, () => (promote ? { 'component:Badge': 'promote' } : {}));
    assert.deepEqual(groups(rep.items, 'component'), { Button: 'same', Card: 'same', Badge: 'new' });
    const now = hubFiles(a1.hub);
    assert.equal(now['components/Button.json'], before['components/Button.json']);
    assert.equal(now['components/Card.json'], before['components/Card.json']);
    assert.equal('components/Badge.json' in now, promote);
    fakeDs(a2);
    const comps = rj(path.join(a2.out, 'components.json')).components;
    const own = comps.filter((c) => c.src === 'A2').map((c) => c.name);
    assert.deepEqual(own, promote ? [] : ['A2-Badge']);
    const srcs = componentSources(loadApp(readProject(a2.project)).components, { app: 'A2', hub: readHub(a2.hub), choices: readChoices(path.join(a2.dir, CHOICES_FILE)) });
    assert.deepEqual(srcs, { Button: 'shared', Card: 'shared', Badge: promote ? 'shared' : 'private' });
  }
});

test('case b: same base, other brand colour', async () => {
  const root = tmp();
  await firstApp(root);
  const a2 = makeApp(root, 'A2', { colors: { primary: '#e8710a', surface: '#ffffff' } });
  const rep = await review(a2, () => ({ 'role:role.color-primary': 'private' }));
  assert.deepEqual(groups(rep.items, 'component'), { Button: 'same', Card: 'same' });
  assert.equal(groups(rep.items, 'role')['role.color-primary'], 'diff');
  assert.equal(groups(rep.items, 'role')['role.color-surface'], 'same');
  // ds of A2 with the saved choices (the pure ds steps: normalize, sharedDesign, buildTokens) merges the hub tokens
  let seq = 0;
  const use = (value, token) => ({ screen: 'A2-01', node: `0.${seq++}`, cat: 'color', prop: 'bg', value, raw: value, role: `color|bg|div.${token}|div.p`, token: `--color-${token}` });
  const inv = { uses: [use('#e8710a', 'primary'), use('#e8710a', 'primary'), use('#ffffff', 'surface'), use('#ffffff', 'surface')], vars: {} };
  const n = normalize(inv, { version: 1, answers: {} });
  const s = sharedDesign(inv, n.entries, { app: 'A2', hub: readHub(a2.hub), choices: readChoices(path.join(a2.dir, CHOICES_FILE)), questions: n.questions });
  const T = buildTokens(inv, s.entries, {}, s.tokOpts).tokens;
  assert.equal(T.role['color-primary'].$extensions[VD].src, 'A2');
  assert.equal(T.role['color-surface'].$extensions[VD].src, 'shared');
  assert.equal(componentSources(loadApp(readProject(a2.project)).components, { app: 'A2', hub: readHub(a2.hub), choices: readChoices(path.join(a2.dir, CHOICES_FILE)) }).Button, 'shared');
});

test('case c: most alike, two components differ', async () => {
  const root = tmp();
  const three = [...DEFAULT_COMPS, { name: 'Badge', role: 'primary', kids: 3 }];
  await firstApp(root, 'A1', { comps: three });
  const a2 = makeApp(root, 'A2', { comps: [{ name: 'Button', role: 'primary', kids: 2 }, { name: 'Card', role: 'surface', kids: 3 }, three[2]] });
  const rep = await compare(a2);
  assert.deepEqual(groups(rep.items, 'component'), { Button: 'diff', Card: 'diff', Badge: 'same' });
  assert.equal(rep.items.filter((i) => i.group === 'diff').length, 2);
  // next stops at the review page until both are answered
  const r = nextSteps(readProject(a2.project));
  assert.equal(r.next.id, 'shared');
  assert.match(r.next.cmd, /--shared$/);
});

test('case d: everything differs', async () => {
  const root = tmp();
  const a1 = await firstApp(root);
  const before = hubFiles(a1.hub);
  const a2 = makeApp(root, 'A2', { colors: { accent: '#e91e63', paper: '#fafafa' }, comps: [{ name: 'Tile', role: 'accent', kids: 2 }, { name: 'Banner', role: 'paper', kids: 1 }] });
  const rep = await review(a2);
  assert.ok(rep.items.length >= 6);
  assert.deepEqual([...new Set(rep.items.map((i) => i.group))], ['new']);
  assert.deepEqual([...new Set(Object.values(readChoices(path.join(a2.dir, CHOICES_FILE)).choices).map((c) => c.choice))], ['private']);
  const now = hubFiles(a1.hub);
  for (const f of Object.keys(before).filter((k) => !['apps.json', 'hub.lock'].includes(k))) assert.equal(now[f], before[f], f);
  assert.deepEqual(Object.keys(now).sort(), Object.keys(before).sort());
  assert.deepEqual(rj(path.join(a1.hub, 'apps.json')).apps.find((x) => x.app === 'A2').uses, { tokens: [], components: [] });
});

test('case e: A2 edits a shared colour', async () => {
  const root = tmp();
  const a1 = await firstApp(root);
  // A3 uses only the surface colour and the Card
  const a3 = makeApp(root, 'A3', { colors: { surface: '#ffffff', ink: '#222222' }, comps: [{ name: 'Card', role: 'surface', kids: 2 }] });
  await review(a3);
  fakeDs(a3);
  { const c3 = await compare(a3); assert.deepEqual([c3.decide, c3.confirm], [0, 0]); }
  for (const a of [a1, a3]) settled(a);
  // A2 changes the shared primary colour: every app follows
  const a2 = makeApp(root, 'A2', { colors: { primary: '#1565c0', surface: '#ffffff' } });
  const rep = await review(a2, () => ({ 'role:role.color-primary': 'edit-shared' }));
  assert.equal(groups(rep.items, 'role')['role.color-primary'], 'diff');
  const hub = readHub(a2.hub);
  const alias = hub.tokens.role['color-primary'].$value.slice(1, -1).split('.');
  assert.equal(alias.reduce((g, s) => g[s], hub.tokens).$value.hex, '#1565c0');
  assert.equal(hub.lock.by, 'A2');
  const aff = affectedScreens(hub, ['role:role.color-primary']);
  assert.deepEqual(aff.find((x) => x.app === 'A1'), { app: 'A1', screens: ['A1-01', 'A1-02'] });
  assert.equal(aff.find((x) => x.app === 'A3'), undefined);
  // next of A1: ds again (by A2); A3 does not use it: up to date
  const n1 = nextSteps(readProject(a1.project));
  assert.equal(n1.next.id, 'ds');
  assert.match(n1.next.why, /the shared design system changed \(by A2\): .*role\.color-primary/);
  const n3 = settled(a3);
  assert.match(step(n3, 'shared').note, /nothing this app uses/);
  // A1 runs ds again: it takes the hub value (spec §13: the hub wins); the changed role and the new hub primitive are
  // asked again on the page, both with the default "Use shared"; after the Submit nothing is open
  fakeDs(a1);
  assert.equal(nextSteps(readProject(a1.project)).next.id, 'shared');
  const again = await compare(a1);
  const asked = again.items.filter((i) => ['role:role.color-primary', 'primitive:color:#1565c0'].includes(i.id));
  assert.deepEqual(asked.map((i) => i.group), ['same', 'same']);
  // final fix I6: both have a default (Same: use it) and A1 submitted once: to confirm, nothing to decide, next goes on
  assert.deepEqual([again.decide, again.confirm], [0, 2]);
  assert.match(step(nextSteps(readProject(a1.project)), 'shared').note, /0 items to decide, 2 to confirm/);
  await review(a1);
  fakeDs(a1);
  { const c1 = await compare(a1); assert.deepEqual([c1.decide, c1.confirm], [0, 0]); }
  settled(a1);
});

test('Task 13: a theme value A2 changes itself after a hub theme win is asked again; the page saves A2\'s theme values', async () => {
  const root = tmp();
  const a1 = await firstApp(root, 'A1', { dark: '#8ab4f8' });
  assert.deepEqual(readHub(a1.hub).tokens.role['color-primary'].$extensions[VD].themes, { Dark: '#8ab4f8' });
  // A2 joins with the same Dark value: Same, saved by the page with A2's own theme values
  const a2 = makeApp(root, 'A2', { dark: '#8ab4f8' });
  const rep = await review(a2);
  assert.equal(groups(rep.items, 'role')['role.color-primary'], 'same');
  const rec = () => readChoices(path.join(a2.dir, CHOICES_FILE)).choices['role:role.color-primary'];
  assert.deepEqual([rec().choice, rec().themes], ['shared', { Dark: '#8ab4f8' }]);
  // A1 changes the shared Dark value for every app
  setDark(a1.dir, '#99ccff');
  fakeDs(a1);
  await review(a1, () => ({ 'role:role.color-primary': 'edit-shared' }));
  assert.deepEqual(readHub(a1.hub).tokens.role['color-primary'].$extensions[VD].themes, { Dark: '#99ccff' });
  // ds of A2 (pure steps), its Dark page as given
  const dsA2 = () => {
    let seq = 0;
    const use = (value, token) => ({ screen: 'A2-01', node: `0.${seq++}`, cat: 'color', prop: 'bg', value, raw: value, role: `color|bg|div.${token}|div.p`, token: `--color-${token}` });
    const inv = { uses: [use('#1a73e8', 'primary'), use('#1a73e8', 'primary'), use('#ffffff', 'surface'), use('#ffffff', 'surface')], vars: {} };
    const n = normalize(inv, { version: 1, answers: {} });
    const choices = readChoices(path.join(a2.dir, CHOICES_FILE));
    const s = sharedDesign(inv, n.entries, { app: 'A2', hub: readHub(a2.hub), choices, themes: loadApp(readProject(a2.project)).themes, questions: n.questions });
    return { s, choices, tok: buildTokens(inv, s.entries, {}, s.tokOpts).tokens.role['color-primary'].$extensions[VD] };
  };
  // A2's Dark unchanged: the hub wins (HUB-THEME listed)
  const w = dsA2();
  assert.deepEqual([w.tok.src, w.tok.themes], ['shared', { Dark: '#99ccff' }]);
  assert.deepEqual(w.s.themeWins.map((x) => [x.mode, x.from, x.to]), [['Dark', '#8ab4f8', '#99ccff']]);
  // A2 edits its own Dark page: no win, A2's value kept, the item is open to decide
  setDark(a2.dir, '#7799ff');
  const c = dsA2();
  assert.deepEqual([c.tok.src, c.s.themeWins], ['A2', []]);
  const open = openItems(c.s.items, c.choices).find((i) => i.id === 'role:role.color-primary');
  assert.deepEqual([open.group, open.mode, open.default], ['diff', 'Dark', undefined]);
});

test('Task 13 fix I1: after a hub theme win, an edit of the app\'s theme page makes next run ds again', async () => {
  const root = tmp();
  const a1 = await firstApp(root, 'A1', { dark: '#8ab4f8' });
  const a2 = makeApp(root, 'A2', { dark: '#8ab4f8' });
  await review(a2);
  setDark(a1.dir, '#99ccff');
  fakeDs(a1);
  await review(a1, () => ({ 'role:role.color-primary': 'edit-shared' }));
  // A2's ds with the hub's Dark won (what ds writes: the hub themes, the app's own in appThemes), then compare: settled
  const win = () => {
    fakeDs(a2);
    const f = path.join(a2.out, 'tokens.json'), T = rj(f);
    T.role['color-primary'].$extensions[VD].appThemes = { Dark: '#8ab4f8' };
    json(f, T);
    for (const x of ['tokens.json', 'report.json']) tick(path.join(a2.out, x));
  };
  win();
  const c2 = await compare(a2);
  assert.deepEqual([c2.decide, c2.confirm], [0, 0]);
  settled(a2);
  // A2 edits its own Dark page: ds is out of date, it runs again before anything else
  setDark(a2.dir, '#7799ff');
  const n = nextSteps(readProject(a2.project));
  assert.equal(n.next.id, 'ds');
  assert.match(n.next.why, /the theme page Dark changed since the last run/);
});

test('case f: A1 and A2 in parallel, no first app', async () => {
  const root = tmp();
  const a1 = makeApp(root, 'A1');
  const a2 = makeApp(root, 'A2', { colors: { primary: '#1a73e8', surface: '#f5f5f5' } });
  const r1 = await compare(a1), r2 = await compare(a2);
  assert.equal(r1.hub, 'empty');
  assert.equal(r2.hub, 'empty');
  assert.deepEqual([...new Set(r2.items.map((i) => i.group))], ['new']);
  // A2's page is open before A1's Submit
  const s2 = await serve(a2);
  try {
    const s1 = await serve(a1);
    try { assert.equal((await submit(s1, a1, promoteAll(r1.items), r1.hub)).status, 200); } finally { await s1.close(); }
    assert.deepEqual(readHub(a1.hub).apps.map((x) => x.app), ['A1']);
    const late = await submit(s2, a2, {}, r2.hub);
    assert.equal(late.status, 409);
    assert.match(late.body.error, /^the shared design system changed \(last change by A1\): run ds of this app again, then node core\/next\.mjs$/);
  } finally { await s2.close(); }
  assert.deepEqual(readHub(a1.hub).apps.map((x) => x.app), ['A1']);
  // next of A2: ds again (its review was not finished when the hub changed); then it compares with the new hub
  const n = nextSteps(readProject(a2.project));
  assert.equal(n.next.id, 'ds');
  assert.match(n.next.why, /changed \(by A1\) while this app's review was not finished/);
  fakeDs(a2);
  assert.match(nextSteps(readProject(a2.project)).next.cmd, /shared\.mjs"? --project/);
  const r3 = await compare(a2);
  assert.equal(r3.hub, hubSig(a2.hub));
  assert.equal(groups(r3.items, 'role')['role.color-primary'], 'same');
  assert.equal(groups(r3.items, 'role')['role.color-surface'], 'diff');
  assert.deepEqual(groups(r3.items, 'component'), { Button: 'same', Card: 'same' });
});

// ---- the HTML fixtures through the real ds (browser) ------------------------------------------------------------------
// test/fixtures/hub: app1.html (A1, 3 screens, primary #1a73e8), app2.html (A2, 2 screens, primary #1565c0: case e),
// app2-b.html (app A4, 2 screens A4-01 / A4-02, primary #e8710a: case b), app3.html (A3, 2 screens, no primary colour, no button).
// The timings of shared.mjs and affectedScreens are printed as test diagnostics (README "Shared design system").

const skipPw = process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';
let browser = null;
before(async () => { if (!skipPw) { const { launchBrowser } = await import('../core/browser.mjs'); browser = await launchBrowser(); } });
after(async () => { if (browser) await browser.close(); });

test('cases b and e on the HTML fixtures: real ds, shared step, review page, next', { skip: skipPw }, async (t) => {
  const { main: dsMain } = await import('../core/ds.mjs');
  const { performance } = await import('node:perf_hooks');
  const root = tmp();
  const fonts = ['Inter', 'Georgia'];
  const fontMap = { available: fonts, substitute: (f) => (fonts.includes(String(f).trim().replace(/^["']|["']$/g, '')) ? f : 'Georgia') };
  const htmlApp = (code, file) => {
    const dir = path.join(root, code.toLowerCase()), out = path.join(dir, 'ds');
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(new URL(`./fixtures/hub/${file}`, import.meta.url), path.join(dir, file));
    json(path.join(dir, 'vd-project.json'), { version: 1, html: file, out: 'ds', webFonts: false, components: false, shared: '../ds-shared', app: code });
    return { code, dir, out, project: path.join(dir, 'vd-project.json'), hub: path.join(root, 'ds-shared') };
  };
  // ds; the project confirmations of the first run are answered with ds's own draft (vd-rules.json), as a user who
  // accepts every proposal would, and ds runs again with them
  const ds = async (a) => {
    const lines = [];
    const run = () => dsMain(['--project', a.project], { fontMap, browser, log: (m) => lines.push(String(m)), cwd: a.dir });
    let code = await run();
    const rules = path.join(a.dir, 'vd-rules.json');
    if (!fs.existsSync(rules)) { fs.copyFileSync(path.join(a.out, 'vd-rules.draft.json'), rules); code = await run(); }
    assert.equal(code, 0, lines.join('\n'));
  };
  const timed = async (a) => {
    const t0 = performance.now();
    const lines = [];
    assert.equal(await sharedMain(['--project', a.project], { log: (s) => lines.push(s), err: (s) => lines.push(s) }), 0, lines.join('\n'));
    const ms = performance.now() - t0;
    t.diagnostic(`shared.mjs ${a.code}: ${ms.toFixed(1)} ms (${lines.at(-1)})`);
    return rj(path.join(a.out, 'shared.json'));
  };
  const pageSave = async (a, picks) => {
    const rep = rj(path.join(a.out, 'shared.json'));
    const srv = await serve(a);
    try {
      const r = await fetch(`${srv.url}shared/save`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sig: rep.hub, picks: picks(rep.items), figmaMode: 'file' }) });
      assert.equal(r.status, 200, JSON.stringify(await r.json()));
    } finally { await srv.close(); }
    return rep;
  };
  const tokenSrc = (a, p) => p.split('.').reduce((g, s) => g[s], rj(path.join(a.out, 'tokens.json'))).$extensions[VD].src;
  // one round: ds, compare, Submit, ds, compare: nothing left to decide
  const join = async (a, picks = () => ({})) => {
    await ds(a);
    const first = await timed(a);
    await pageSave(a, picks);
    await ds(a);
    const again = await timed(a);
    { const { openItems } = await import("../core/hub-choices.mjs"); const ch = readChoices(path.join(a.dir, CHOICES_FILE)).choices; assert.equal(again.decide + again.confirm, 0, JSON.stringify(openItems(again.items, ch).map((i) => [i, ch[i.id]]))); }
    return first;
  };

  // A1 creates the hub with everything
  const a1 = htmlApp('A1', 'app1.html');
  const f1 = await join(a1, promoteAll);
  assert.deepEqual([...new Set(f1.items.map((i) => i.group))], ['new']);
  assert.equal(tokenSrc(a1, 'role.color-primary'), 'shared');
  settled(a1);
  // case b: other brand colour, kept for the app: its merged tokens.json has role.color-primary of the app
  const a4 = htmlApp('A4', 'app2-b.html');
  const fb = await join(a4, () => ({ 'role:role.color-primary': 'private' }));
  assert.equal(groups(fb.items, 'role')['role.color-primary'], 'diff');
  assert.equal(groups(fb.items, 'role')['role.color-surface'], 'same');
  assert.equal(tokenSrc(a4, 'role.color-primary'), 'A4');
  assert.equal(tokenSrc(a4, 'role.color-surface'), 'shared');
  // A3 shares what it has in common, keeps no primary colour
  const a3 = htmlApp('A3', 'app3.html');
  await join(a3);
  settled(a3);
  // case e: A2 changes the shared primary colour
  const a2 = htmlApp('A2', 'app2.html');
  await ds(a2);
  const f2 = await timed(a2);
  assert.equal(groups(f2.items, 'role')['role.color-primary'], 'diff');
  await pageSave(a2, () => ({ 'role:role.color-primary': 'edit-shared' }));
  const hub = readHub(a2.hub);
  const t0 = performance.now();
  const aff = affectedScreens(hub, ['role:role.color-primary']);
  t.diagnostic(`affectedScreens (4 apps): ${(performance.now() - t0).toFixed(1)} ms -> ${JSON.stringify(aff)}`);
  assert.deepEqual(aff.find((x) => x.app === 'A1'), { app: 'A1', screens: ['A1-01', 'A1-02', 'A1-03'] });
  assert.equal(aff.find((x) => x.app === 'A3'), undefined);
  assert.equal(aff.find((x) => x.app === 'A4'), undefined, 'A4 kept its own primary colour');
  const n1 = nextSteps(readProject(a1.project));
  assert.equal(n1.next.id, 'ds');
  assert.match(n1.next.why, /the shared design system changed \(by A2\)/);
  assert.match(step(settled(a3), 'shared').note, /nothing this app uses/);
  assert.match(step(settled(a4), 'shared').note, /nothing this app uses/);
  // A1 runs ds again: the hub value wins without an HTML change (spec §13)
  await ds(a1);
  const p = rj(path.join(a1.out, 'tokens.json'));
  const alias = p.role['color-primary'].$value.slice(1, -1).split('.');
  assert.equal(alias.reduce((g, s) => g[s], p).$value.hex, '#1565c0');
});
