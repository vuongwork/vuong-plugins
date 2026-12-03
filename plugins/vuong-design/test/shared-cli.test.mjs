import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main, enrichComponents } from '../core/shared.mjs';
import { applyChoices } from '../core/hub-apply.mjs';
import { compareHub, cmpSignature } from '../core/hub-compare.mjs';
import { checkLedger, emptyLedger, issueNames } from '../core/names-ledger.mjs';
import { componentId } from '../core/ids-format.mjs';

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
  assert.equal(j.decide, 0);
  assert.equal(j.confirm, j.items.length);
  assert.equal('open' in j, false);
  assert.equal(fs.existsSync(a.hub), false);
  assert.equal(r.lines.at(-1), `shared: 0 same, ${j.items.length} new, 0 different (0 to decide, ${j.items.length} to confirm): answer.mjs --project ${a.project} --shared`);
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
  const A1 = side('A1', { prims: { c01: '#1a73e8' }, roles: { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) }, comps: [btn()] });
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

// ---- fix round 1 ---------------------------------------------------------------------------------------------------

const fam = (v) => ({ $type: 'fontFamily', $value: v });
const withGroups = (tokens, groups) => { for (const [g, o] of Object.entries(groups)) { const [a, b] = g.split('.'); (tokens.primitive[a] ||= {}); if (b) tokens.primitive[a][b] = o; else tokens.primitive[a] = o; } return tokens; };

test('fix 1: a promoted primitive whose path is taken by another value gets the next free name, never overwrites', () => {
  const A1 = side('A1', {}); withGroups(A1.tokens, { 'font.family': { 'roboto-2': fam('Roboto Mono') } });
  const f = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files);
  const A2 = side('A2', { priv: true }); A2.tokens.primitive.A2.font = { family: { 'roboto-2': fam('Roboto Slab') } };
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, hub);
  const it = cmp.items.find((i) => i.kind === 'primitive');
  assert.equal(it.group, 'new');
  const r = applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { [it.id]: 'promote' }, today: '2026-12-03' });
  const t = JSON.parse(r.files['tokens.json']);
  assert.equal(t.primitive.font.family['roboto-2'].$value, 'Roboto Mono');
  assert.equal(t.primitive.font.family['roboto-3'].$value, 'Roboto Slab');
  assert.deepEqual(JSON.parse(r.files['apps.json']).apps.find((a) => a.app === 'A2').uses.tokens, ['primitive.font.family.roboto-3']);
  assert.equal(r.app.choices[it.id].choice, 'shared');
});

test('fix 1: a typography primitive promoted with its aliases: the aliases point at the promoted primitives', () => {
  const A1 = side('A1', {}); withGroups(A1.tokens, { 'font.family': { 'roboto-2': fam('Roboto Mono') } });
  const f = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files);
  const A2 = side('A2', { priv: true });
  A2.tokens.primitive.A2.font = { family: { 'roboto-2': fam('Roboto Slab') }, size: { 14: { $type: 'dimension', $value: { value: 14, unit: 'px' } } }, weight: { 400: { $type: 'fontWeight', $value: 400 } }, lineHeight: { 20: { $type: 'dimension', $value: { value: 20, unit: 'px' } } } };
  A2.tokens.primitive.A2.typography = { 't14-400': { $type: 'typography', $value: { fontFamily: '{primitive.A2.font.family.roboto-2}', fontSize: '{primitive.A2.font.size.14}', fontWeight: '{primitive.A2.font.weight.400}', letterSpacing: '{primitive.A2.font.size.14}', lineHeight: 1.4 }, $extensions: { [VD]: { lineHeightToken: 'primitive.A2.font.lineHeight.20' } } } };
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, hub);
  const ty = cmp.items.find((i) => i.name === 'primitive.A2.typography.t14-400');
  const r = applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { [ty.id]: 'promote' }, today: '2026-12-03' });
  const t = JSON.parse(r.files['tokens.json']);
  const tt = t.primitive.typography['t14-400'];
  assert.equal(tt.$value.fontFamily, '{primitive.font.family.roboto-3}');
  assert.equal(t.primitive.font.family['roboto-3'].$value, 'Roboto Slab');
  assert.equal(tt.$value.fontSize, '{primitive.font.size.14}');
  assert.equal(tt.$extensions[VD].lineHeightToken, 'primitive.font.lineHeight.20');
  assert.match(r.files['tokens.css'], /--typography-t14-400: var\(--font-weight-400\) var\(--font-size-14\)\/var\(--font-line-height-20\) var\(--font-family-roboto-3\);/);
});

test('fix 2: edit-shared on a component forces the New tokens it binds to the hub; the bind names the right hub token', () => {
  const rp = (a) => ({ 'color-primary': role(a, { var: '--color-primary' }) });
  const A1 = side('A1', { prims: { c01: '#1a73e8' }, roles: rp('primitive.color.c01'), comps: [btn({ template: node('button', [], { bind: { bg: 'primitive.color.c01' } }) })] });
  const f = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files);
  const A2 = side('A2', { prims: { c01: '#ff0000' }, priv: true, comps: [btn({ template: node('button', [node('b')], { bind: { bg: 'primitive.A2.color.c01' } }) })] });
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: A2.components, themes: {} }, hub);
  const it = cmp.items.find((i) => i.id === 'component:Button');
  assert.equal(it.group, 'diff');
  const r = applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { [it.id]: 'edit-shared' }, today: '2026-12-03' });
  const t = JSON.parse(r.files['tokens.json']);
  assert.equal(t.primitive.color.c02.$value.hex, '#ff0000');
  assert.equal(JSON.parse(r.files['components/Button.json']).spec.template.bind.bg, 'primitive.color.c02');
  assert.equal(r.app.choices['primitive:color:#ff0000'].choice, 'shared');
});

test('fix 2: withDependencies treats edit-shared like promote', async () => {
  const { withDependencies } = await import('../core/hub-choices.mjs');
  const items = [{ id: 'component:Button', kind: 'component', group: 'diff', name: 'Button' }, { id: 'role:role.x', kind: 'role', group: 'new', name: 'role.x' }];
  const r = withDependencies(items, { 'component:Button': 'edit-shared' }, { Button: { template: { t: 'F', bind: { bg: 'role.x' }, kids: [] } } });
  assert.deepEqual(r.added, ['role:role.x']);
  assert.equal(r.picks['role:role.x'], 'promote');
});

test('fix 2: a component going to the hub that binds a token the hub will not contain is refused', () => {
  const A1 = side('A1', { comps: [btn({ template: node('button', [], { bind: { bg: 'role.ghost' } }) })] });
  const cmp = compareHub({ app: 'A1', tokens: A1.tokens, components: A1.components, themes: {} }, EMPTY);
  assert.throws(() => applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: cmp.items, picks: { 'component:Button': 'promote' }, today: '2026-12-03' }), /Button binds role\.ghost.*will not contain/);
});

test('fix 3: font.size.14 and font.lineHeight.14 are two items, also for an app-private path', async () => {
  const { primitives } = await import('../core/hub-compare.mjs');
  const dim = (v) => ({ $type: 'dimension', $value: { value: v, unit: 'px' } });
  const tokens = { primitive: { font: { size: { 14: dim(14) }, lineHeight: { 14: dim(14) } } }, role: {} };
  const m = primitives(tokens, 'A2');
  assert.deepEqual([...m.keys()].sort(), ['primitive:font.lineHeight:14', 'primitive:font.size:14']);
  const priv = { primitive: { A2: { font: { size: { 14: dim(14) }, lineHeight: { 14: dim(14) } } } }, role: {} };
  assert.deepEqual([...primitives(priv, 'A2').keys()].sort(), ['primitive:font.lineHeight:14', 'primitive:font.size:14']);
  const cmp = compareHub({ app: 'A2', tokens: priv, components: [], themes: {} }, { exists: false, components: {}, apps: [] });
  assert.equal(cmp.items.filter((i) => i.kind === 'primitive').length, 2);
});

// ---- final review fixes ----------------------------------------------------------------------------------------------

test('final fix C1: a New role whose path the hub holds for another app takes the next free name; A1 keeps its role', () => {
  const A1 = side('A1', { prims: { c01: '#ff0000' }, roles: { 'button-bg': role('primitive.color.c01', { var: '--button-bg' }) } });
  const f = run('A1', EMPTY, A1);
  const hub = asHub(applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files);
  // A2: role.button-bg without a CSS variable, blue, bound by its Button
  const A2 = side('A2', { prims: { c01: '#0000ff' }, priv: true, roles: { 'button-bg': role('primitive.A2.color.c01') },
    comps: [btn({ name: 'Chip', template: node('button', [], { bind: { bg: 'role.button-bg' } }) })] });
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: A2.components, themes: {} }, hub);
  const it = cmp.items.find((i) => i.id === 'role:role.button-bg');
  assert.equal(it.group, 'new');
  const r = applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: { [it.id]: 'promote', 'component:Chip': 'promote' }, today: '2026-12-03' });
  const t = JSON.parse(r.files['tokens.json']);
  assert.equal(t.role['button-bg'].$value, '{primitive.color.c01}', 'A1 keeps its shared role');
  assert.equal(t.role['button-bg'].$extensions[VD].var, '--button-bg');
  assert.equal(t.primitive.color.c01.$value.hex, '#ff0000');
  assert.equal(t.role['button-bg-2'].$value, '{primitive.color.c02}');
  assert.equal(t.primitive.color.c02.$value.hex, '#0000ff');
  // uses, the component bind and the saved choice follow the new name
  assert.ok(JSON.parse(r.files['apps.json']).apps.find((a) => a.app === 'A2').uses.tokens.includes('role.button-bg-2'));
  assert.equal(JSON.parse(r.files['components/Chip.json']).spec.template.bind.bg, 'role.button-bg-2');
  assert.equal(r.app.choices[it.id].choice, 'shared');
  // the next compare of A2 (and of A1) with the new hub: Same, nothing asked again
  const after = asHub(r.files);
  const again = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, after);
  assert.equal(again.items.find((i) => i.id === 'role:role.button-bg').group, 'same');
  assert.equal(compareHub({ app: 'A1', tokens: A1.tokens, components: [], themes: {} }, after).items.find((i) => i.id === 'role:role.button-bg').group, 'same');
  // with a CSS variable of its own, A2's role at the same path also takes -2 and is matched by its variable
  const B2 = side('A2', { prims: { c01: '#0000ff' }, priv: true, roles: { 'button-bg': role('primitive.A2.color.c01', { var: '--btn-bg' }) } });
  const c2 = compareHub({ app: 'A2', tokens: B2.tokens, components: [], themes: {} }, hub);
  const r2 = applyChoices({ hub, app: 'A2', project: B2, items: c2.items, picks: { 'role:role.button-bg': 'promote' }, today: '2026-12-03' });
  const t2 = JSON.parse(r2.files['tokens.json']);
  assert.equal(t2.role['button-bg'].$extensions[VD].var, '--button-bg');
  assert.equal(t2.role['button-bg-2'].$extensions[VD].var, '--btn-bg');
  assert.equal(compareHub({ app: 'A2', tokens: B2.tokens, components: [], themes: {} }, asHub(r2.files)).items.find((i) => i.id === 'role:role.button-bg').group, 'same');
});

test('final fix C1: a ledger primitive whose hub path is already taken (names.json out of step with tokens.json) throws', () => {
  const A1 = side('A1', { prims: { c01: '#ff0000' } });
  const f = run('A1', EMPTY, A1);
  const files = applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' }).files;
  const hub = { ...asHub(files), names: emptyLedger() };
  const A2 = side('A2', { prims: { c01: '#0000ff' }, priv: true });
  const cmp = compareHub({ app: 'A2', tokens: A2.tokens, components: [], themes: {} }, hub);
  assert.throws(() => applyChoices({ hub, app: 'A2', project: A2, items: cmp.items, picks: allPromote(cmp.items), today: '2026-12-03' }), /primitive\.color\.c01.*already.*ledger/);
});

test('final fix M6: the hub ID of a component is componentId(name): valid for any name, the same in every app', () => {
  const A1 = side('A1', { comps: [btn({ name: 'Icon_btn.small', template: node('button', []) })] });
  const f = run('A1', EMPTY, A1);
  const r = applyChoices({ hub: EMPTY, app: 'A1', project: A1, items: f.cmp.items, picks: allPromote(f.cmp.items), today: '2026-12-02' });
  const id = JSON.parse(r.files['components/Icon_btn.small.json']).id;
  assert.match(id, /^C-[A-Za-z0-9-]+$/);
  assert.equal(id, componentId('Icon_btn.small', new Set()));
});
