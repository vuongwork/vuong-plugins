import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, enrichComponents } from '../core/shared.mjs';
import { applyChoices } from '../core/hub-apply.mjs';
import { compareHub, cmpSignature } from '../core/hub-compare.mjs';
import { checkLedger, emptyLedger, issueNames } from '../core/names-ledger.mjs';

const VD = 'vuong-design';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vd-shared-'));
const col = (hex, alpha = 1) => ({ $type: 'color', $value: { colorSpace: 'srgb', hex, alpha } });
const role = (alias, ext = {}) => ({ $type: 'color', $value: `{${alias}}`, $extensions: { [VD]: ext } });
const node = (tag, kids = [], extra = {}) => ({ tag, kids, ...extra });
const btn = (over = {}) => ({
  name: 'Button', kind: 'button', axes: ['state'], props: [{ name: 'label', type: 'TEXT' }],
  variants: [{ props: { state: 'default' } }, { props: { state: 'hover' } }],
  template: node('button', [node('span'), node('i')], { bind: { bg: 'role.color-primary' } }),
  ...over,
});
const json = (f, x) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(x, null, 1)); };

// one app, in memory: prims = { c01: '#1a73e8' } under primitive.[<private app>.]color
function side(app, { prims = {}, roles = {}, comps = [], themes = {}, ledger, priv = false }) {
  const colors = Object.fromEntries(Object.entries(prims).map(([k, v]) => [k, col(v)]));
  const tokens = { primitive: priv ? { [app]: { color: colors } } : { color: colors }, role: roles, component: {} };
  return { rel: `../${app.toLowerCase()}/vd-project.json`, tokens, components: comps, themes, ledger: ledger || emptyLedger() };
}
const asHub = (files, dir = '/x/ds-shared') => ({
  dir, exists: true, decl: files['vd-shared.json'] ? JSON.parse(files['vd-shared.json']) : { version: 1 }, tokens: JSON.parse(files['tokens.json']),
  names: checkLedger(JSON.parse(files['names.json'])), apps: JSON.parse(files['apps.json']).apps, lock: null, figmaState: null,
  components: Object.fromEntries(Object.entries(files).filter(([k, v]) => k.startsWith('components/') && v !== null).map(([k, v]) => [k.slice(11, -5), JSON.parse(v)])),
});
const EMPTY = { dir: '/x/ds-shared', exists: false, decl: null, tokens: null, names: null, components: {}, apps: [], lock: null, figmaState: null };
const run = (app, hub, P, picks = {}, over = {}) => {
  const cmp = compareHub({ app, tokens: P.tokens, components: P.components, themes: P.themes }, hub);
  return { cmp, ...applyChoices({ hub, app, project: P, items: cmp.items, picks, today: '2026-12-03', ...over }) };
};
const allPromote = (items) => Object.fromEntries(items.map((i) => [i.id, 'promote']));

// ---- the CLI ---------------------------------------------------------------------------------------------------------

function appFolder(root, { app = 'A2', extra = {} } = {}) {
  const dir = path.join(root, 'app2'), out = path.join(dir, 'out');
  json(path.join(dir, 'vd-project.json'), { version: 1, html: 'app2.html', out: 'out', shared: '../ds-shared', app, ...extra });
  fs.writeFileSync(path.join(dir, 'app2.html'), '<html></html>');
  const tokens = { primitive: { color: { c01: col('#1a73e8'), c02: col('#ffffff') } }, role: { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) }, component: {} };
  json(path.join(out, 'tokens.json'), tokens);
  json(path.join(out, 'token-map.json'), { 'S-1': { 'n.0': { bg: 'role.color-primary' }, 'n.0.1': { color: 'primitive.color.c02' } } });
  json(path.join(out, 'spec-norm-S-1.json'), { id: 'n', t: 'F', kids: [{ id: 'n.0', t: 'F', kids: [{ id: 'n.0.0', t: 'T' }, { id: 'n.0.1', t: 'T', syn: 'prox' }] }] });
  json(path.join(out, 'components.json'), { v: 1, components: [{ name: 'Button', kind: 'button', axes: ['state'], props: [], variants: [{ props: { state: 'default' }, template: { screen: 'S-1', node: 'n.0' }, bind: {}, nodes: [] }] }] });
  return { dir, out, project: path.join(dir, 'vd-project.json'), hub: path.join(root, 'ds-shared') };
}
const cli = async (argv) => { const lines = []; const code = await main(argv, { log: (s) => lines.push(s), err: (s) => lines.push(s) }); return { code, lines }; };

test('shared.mjs on a project whose hub folder is missing: every item New, nothing written to the hub', async () => {
  const root = tmp(), a = appFolder(root);
  const r = await cli(['--project', a.project]);
  assert.equal(r.code, 0, r.lines.join('\n'));
  const j = JSON.parse(fs.readFileSync(path.join(a.out, 'shared.json'), 'utf8'));
  assert.equal(j.v, 1); assert.equal(j.app, 'A2'); assert.equal(j.hub, 'empty');
  assert.ok(j.items.length >= 4 && j.items.every((i) => i.group === 'new'), JSON.stringify(j.items));
  assert.equal(j.open, j.items.length);
  assert.equal(fs.existsSync(a.hub), false);
  assert.equal(r.lines.at(-1), `shared: 0 same, ${j.items.length} new, 0 different (${j.items.length} to decide): answer.mjs --project ${a.project} --shared`);
});

test('shared.mjs: a shared name with another app prefix stops with exit 1 and writes no shared.json', async () => {
  const root = tmp(), a = appFolder(root);
  json(path.join(a.out, 'components.json'), { v: 1, components: [{ name: 'A1-Card', kind: 'other', axes: [], props: [], variants: [{ props: {}, template: { screen: 'S-1', node: 'n.0' }, bind: {}, nodes: [] }] }] });
  json(path.join(a.hub, 'apps.json'), { v: 1, apps: [{ app: 'A1', project: '../app1/vd-project.json', uses: { tokens: [], components: [] } }] });
  const r = await cli(['--project', a.project]);
  assert.equal(r.code, 1);
  assert.match(r.lines.join('\n'), /A1-Card.*prefix.*A1/);
  assert.equal(fs.existsSync(path.join(a.out, 'shared.json')), false);
});

test('shared.mjs: without shared / app in the project file it is a usage error (exit 2)', async () => {
  const root = tmp(), a = appFolder(root);
  json(a.project, { version: 1, html: 'app2.html', out: 'out' });
  assert.equal((await cli(['--project', a.project])).code, 2);
});

test('enrichComponents: the template node subtree with the token path of each bound property', () => {
  const specs = { 'S-1': { id: 'n', t: 'F', kids: [{ id: 'n.0', t: 'F', kids: [{ id: 'n.0.0', t: 'T' }, { id: 'n.0.1', t: 'F', syn: 'prox', kids: [] }] }, { id: 'n.1', t: 'F' }] } };
  const map = { 'S-1': { 'n.0': { bg: 'role.color-primary' }, 'n.0.0': { color: 'role.text' }, 'n.1': { bg: 'role.other' } } };
  const comps = { v: 1, components: [{ name: 'Button', kind: 'button', axes: ['state'], props: [], variants: [
    { props: { state: 'hover' }, template: { screen: 'S-1', node: 'n.1' }, bind: {}, nodes: [] },
    { props: { state: 'default' }, template: { screen: 'S-1', node: 'n.0' }, bind: { label: '0' }, nodes: [{ screen: 'S-1', node: 'n.0' }] }] }] };
  const [c] = enrichComponents(comps, { specs, map });
  assert.deepEqual(c.template, { t: 'F', bind: { bg: 'role.color-primary' }, kids: [{ t: 'T', bind: { color: 'role.text' }, kids: [] }, { t: 'F', kind: 'prox', kids: [] }] });
  assert.equal(c.variants.length, 2);
  assert.equal(cmpSignature(c), cmpSignature(c));
  // a template that cannot be found leaves the component without a tree
  assert.equal(enrichComponents(comps, { specs: {}, map })[0].template, undefined);
});

// ---- applyChoices ----------------------------------------------------------------------------------------------------

test('applyChoices: create the hub from the first app', () => {
  const P = side('A1', { prims: { c01: '#1a73e8', c02: '#ffffff', c03: '#00ff00' }, roles: { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) }, comps: [btn()] });
  const { cmp } = run('A1', EMPTY, P);
  const picks = allPromote(cmp.items);
  const r = applyChoices({ hub: EMPTY, app: 'A1', project: P, items: cmp.items, picks, today: '2026-12-03' });
  assert.deepEqual(Object.keys(r.files).sort(), ['apps.json', 'components/Button.json', 'names.json', 'tokens.css', 'tokens.json', 'vd-shared.json']);
  assert.deepEqual(JSON.parse(r.files['vd-shared.json']), { version: 1 });
  const t = JSON.parse(r.files['tokens.json']);
  assert.deepEqual(Object.keys(t.primitive.color), ['c01', 'c02', 'c03']);
  assert.equal(t.primitive.color.c03.$value.hex, '#00ff00');
  assert.equal(t.primitive.color.c01.$extensions[VD].src, 'shared');
  assert.equal(t.role['color-primary'].$value, '{primitive.color.c01}');
  assert.equal(t.role['color-primary'].$extensions[VD].var, '--color-primary');
  assert.match(r.files['tokens.css'], /--color-c01: #1a73e8;/);
  assert.match(r.files['tokens.css'], /--role-color-primary: var\(--color-c01\);/);
  const names = checkLedger(JSON.parse(r.files['names.json']));
  assert.deepEqual(names.color, { '#1a73e8': 1, '#ffffff': 2, '#00ff00': 3 });
  assert.deepEqual(names.meta.color['#00ff00'], { by: 'A1', at: '2026-12-03' });
  const apps = JSON.parse(r.files['apps.json']);
  assert.deepEqual(apps, { v: 1, apps: [{ app: 'A1', project: '../a1/vd-project.json', uses: { tokens: ['primitive.color.c01', 'primitive.color.c02', 'primitive.color.c03', 'role.color-primary'], components: ['Button'] } }] });
  const c = JSON.parse(r.files['components/Button.json']);
  assert.equal(c.id, 'C-Button'); assert.equal(c.by, 'A1'); assert.deepEqual(c.states, ['default', 'hover']);
  assert.equal(c.sig, cmpSignature(c.spec));
  assert.equal(c.sig, cmp.items.find((i) => i.id === 'component:Button').app);
  // the same app compared with the hub it just made: everything is Same
  const again = compareHub({ app: 'A1', tokens: P.tokens, components: P.components, themes: {} }, asHub(r.files));
  assert.ok(again.items.length >= 5 && again.items.every((i) => i.group === 'same'), JSON.stringify(again.items.filter((i) => i.group !== 'same')));
  assert.deepEqual(r.app.primLedger, P.ledger);
});

test('applyChoices: a second app promotes a colour: next hub number; its other private colours keep their names', () => {
  const A1 = side('A1', { prims: { c01: '#1a73e8', c02: '#ffffff', c03: '#000000' } });
  const first = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: first.cmp.items, picks: allPromote(first.cmp.items), today: '2026-12-02' }).files);
  assert.equal(hub.names.next.color, 4);
  const led = issueNames(emptyLedger(), 'color', ['#ff0000', '#00ff00']).ledger;
  const A2 = side('A2', { prims: { c01: '#ff0000', c02: '#00ff00' }, priv: true, ledger: led });
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, hub);
  assert.ok(cmp.items.every((i) => i.group === 'new'));
  const r = applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { 'primitive:color:#00ff00': 'promote' }, today: '2026-12-03' });
  const t = JSON.parse(r.files['tokens.json']);
  assert.equal(t.primitive.color.c04.$value.hex, '#00ff00');
  assert.equal(t.primitive.color.c05, undefined);
  const names = checkLedger(JSON.parse(r.files['names.json']));
  assert.equal(names.color['#00ff00'], 4);
  assert.deepEqual(names.meta.color['#00ff00'], { by: 'A2', at: '2026-12-03' });
  assert.equal(names.color['#ff0000'], undefined);
  assert.deepEqual(r.app.primLedger, led);
  assert.equal(r.app.primLedger.color['#ff0000'], 1); assert.equal(r.app.primLedger.color['#00ff00'], 2);
  assert.equal(r.app.choices['primitive:color:#00ff00'].choice, 'shared');
  assert.equal(r.app.choices['primitive:color:#ff0000'].choice, 'private');
  const apps = JSON.parse(r.files['apps.json']).apps;
  assert.deepEqual(apps.map((a) => a.app), ['A1', 'A2']);
  assert.deepEqual(apps[1].uses.tokens, ['primitive.color.c04']);
});

test('applyChoices: edit-shared replaces the value; names never renumbered', () => {
  const rp = (a) => ({ 'color-primary': role(a, { var: '--color-primary' }) });
  const A1 = side('A1', { prims: { c01: '#1a73e8' }, roles: rp('primitive.color.c01') });
  const f = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files);
  const A2 = side('A2', { prims: { c01: '#1565c0' }, roles: rp('primitive.A2.color.c01'), priv: true });
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, hub);
  const it = cmp.items.find((i) => i.id === 'role:role.color-primary');
  assert.equal(it.group, 'diff');
  const r = applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { [it.id]: 'edit-shared' }, today: '2026-12-03' });
  const t = JSON.parse(r.files['tokens.json']);
  assert.deepEqual(Object.keys(t.role), ['color-primary']);
  assert.equal(t.role['color-primary'].$value, '{primitive.color.c02}');
  assert.equal(t.primitive.color.c02.$value.hex, '#1565c0');
  const names = checkLedger(JSON.parse(r.files['names.json']));
  assert.equal(names.color['#1a73e8'], 1); assert.equal(names.color['#1565c0'], 2);
  assert.match(r.files['tokens.css'], /--role-color-primary: var\(--color-c02\);/);
  const again = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, asHub(r.files));
  assert.equal(again.items.find((i) => i.id === 'role:role.color-primary').group, 'same');
  assert.equal(r.app.choices[it.id].choice, 'shared');
});

test('applyChoices: a promoted role brings its primitive and its theme values', () => {
  const A1 = side('A1', { prims: { c01: '#1a73e8' }, roles: { 'color-primary': role('primitive.color.c01', { var: '--color-primary', aliases: ['--brand'] }) }, themes: { Dark: { '--color-primary': [0.5, 0.5, 1, 1] } } });
  const cmp = compareHub({ app: 'A1', tokens: A1.tokens, components: [], themes: A1.themes }, EMPTY);
  const r = applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: cmp.items, picks: { 'role:role.color-primary': 'promote' }, today: '2026-12-03' });
  const t = JSON.parse(r.files['tokens.json']);
  assert.equal(t.primitive.color.c01.$value.hex, '#1a73e8');
  const ext = t.role['color-primary'].$extensions[VD];
  assert.deepEqual(ext.themes, { Dark: '#8080ff' });
  assert.equal(ext.aliases, undefined);
  assert.equal(ext.src, 'shared');
});

test('applyChoices: merge-states adds the state to components/<name>.json', () => {
  const A1 = side('A1', { prims: {}, roles: {}, comps: [btn()] });
  const f = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files);
  const more = btn({ variants: [{ props: { state: 'default' } }, { props: { state: 'hover' } }, { props: { state: 'focus' } }] });
  const A2 = side('A2', { comps: [more] });
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: [more], themes: {} }, hub);
  const it = cmp.items.find((i) => i.id === 'component:Button');
  assert.equal(it.group, 'diff'); assert.deepEqual(it.states.appOnly, ['focus']);
  const r = applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { [it.id]: 'merge-states' }, today: '2026-12-03' });
  const c = JSON.parse(r.files['components/Button.json']);
  assert.deepEqual(c.states, ['default', 'focus', 'hover']);
  assert.equal(c.sig, hub.components.Button.sig);
  assert.equal(c.by, 'A1');
  assert.ok(c.spec.variants.some((v) => v.props.state === 'focus'));
  const apps = JSON.parse(r.files['apps.json']).apps;
  assert.deepEqual(apps.find((a) => a.app === 'A2').uses.components, ['Button']);
  const again = compareHub({ app: 'A2', tokens: A2.tokens, components: [more], themes: {} }, asHub({ ...r.files, 'vd-shared.json': r.files['vd-shared.json'] ?? '{"version":1}' }));
  assert.equal(again.items.find((i) => i.id === 'component:Button').group, 'same');
});

test('applyChoices run twice with the same picks gives the same files', () => {
  const A1 = side('A1', { prims: { c01: '#1a73e8', c02: '#00ff00' }, roles: { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) }, comps: [btn()] });
  const cmp = compareHub({ app: 'A1', tokens: A1.tokens, components: A1.components, themes: {} }, EMPTY);
  const args = { hub: EMPTY, app: 'A1', project: A1, items: cmp.items, picks: allPromote(cmp.items), today: '2026-12-03' };
  const one = applyChoices(args), two = applyChoices(args);
  assert.deepEqual(one, two);
  // and applied to its own result: no file changes
  const hub = asHub(one.files);
  const cmp2 = compareHub({ app: 'A1', tokens: A1.tokens, components: A1.components, themes: {} }, hub);
  const three = applyChoices({ ...args, hub, items: cmp2.items, picks: {}, today: '2026-12-04' });
  for (const k of ['tokens.json', 'tokens.css', 'names.json', 'apps.json']) assert.equal(three.files[k], one.files[k], k);
  assert.equal(three.files['components/Button.json'], undefined); // a Same component is not rewritten
});

test('applyChoices: a diff item without a choice, or a choice the group does not allow, is refused', () => {
  const A1 = side('A1', { prims: { c01: '#1a73e8' }, roles: { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) } });
  const f = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files);
  const A2 = side('A2', { prims: { c01: '#1565c0' }, roles: { 'color-primary': role('primitive.A2.color.c01', { var: '--color-primary' }) }, priv: true });
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, hub);
  const base = { hub, app: 'A2', project: A2, items: cmp.items, today: '2026-12-03' };
  assert.throws(() => applyChoices({ ...base, picks: {} }), /role:role\.color-primary.*no choice/);
  assert.throws(() => applyChoices({ ...base, picks: { 'role:role.color-primary': 'promote' } }), /promote.*not allowed/);
});

test('applyChoices: decision C: a shared name with an app prefix is refused, nothing returned', () => {
  const A2 = side('A2', { comps: [btn({ name: 'A1-Card' })] });
  const hub = { ...EMPTY, exists: true, apps: [{ app: 'A1', project: '../a1/vd-project.json', uses: {} }] };
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: A2.components, themes: {}, share: [] }, hub);
  assert.throws(() => applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { 'component:A1-Card': 'promote' }, today: '2026-12-03' }), /A1-Card.*prefix/);
});
