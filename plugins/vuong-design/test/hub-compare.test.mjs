import test from 'node:test';
import assert from 'node:assert/strict';
import { cmpSignature, stripAppPrefix, compareHub } from '../core/hub-compare.mjs';

const VD = 'vuong-design';
const col = (hex, alpha = 1) => ({ $type: 'color', $value: { colorSpace: 'srgb', hex, alpha } });
const role = (alias, ext = {}) => ({ $type: 'color', $value: `{${alias}}`, $extensions: { [VD]: ext } });
const tk = (prims, roles = {}) => ({ primitive: { color: prims }, role: roles });
const emptyHub = { exists: false, tokens: null, components: {}, apps: [] };
const hubOf = (tokens, components = {}, apps = [{ app: 'A1', project: '../a1/vd-project.json' }]) => ({ exists: true, tokens, components, apps });
const one = (r, id) => r.items.find((i) => i.id === id);

const node = (tag, kids = [], extra = {}) => ({ tag, kids, ...extra });
const btn = (over = {}) => ({
  name: 'Button', kind: 'button', axes: ['state'], props: [{ name: 'label', type: 'TEXT' }],
  variants: [{ props: { state: 'default' } }, { props: { state: 'hover' } }],
  template: node('button', [node('span', [], { text: 'Go' }), node('i', [], { icon: 'arrow' })], { bind: { bg: 'role.color-primary' } }),
  ...over,
});

test('primitive: same value is Same, an unknown value is New', () => {
  const hub = hubOf(tk({ c01: col('#1a73e8') }));
  const r = compareHub({ app: 'A2', tokens: tk({ c01: col('#1A73E8'), c02: col('#00ff00') }), components: [], themes: {} }, hub);
  assert.equal(one(r, 'primitive:color:#1a73e8').group, 'same');
  assert.equal(one(r, 'primitive:color:#00ff00').group, 'new');
  assert.equal(one(r, 'primitive:color:#00ff00').kind, 'primitive');
});

test('role: same name same value Same; other value Different; unknown name New', () => {
  const hub = hubOf(tk({ c01: col('#1a73e8') }, { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) }));
  const run = (hex, v, name = 'color-primary') => compareHub({ app: 'A2', tokens: tk({ c01: col(hex) }, { [name]: role('primitive.color.c01', { var: v }) }), components: [], themes: {} }, hub);
  assert.equal(one(run('#1A73E8', '--color-primary'), 'role:role.color-primary').group, 'same');
  const d = one(run('#1565C0', '--color-primary'), 'role:role.color-primary');
  assert.equal(d.group, 'diff'); assert.equal(d.app, '#1565c0'); assert.equal(d.hub, '#1a73e8');
  assert.equal(one(run('#1A73E8', '--color-accent', 'color-accent'), 'role:role.color-accent').group, 'new');
});

test("role: matched by the token's var only, aliases stay in the app", () => {
  const hub = hubOf(tk({ c01: col('#1a73e8') }, { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) }));
  const tokens = tk({ c01: col('#1a73e8') }, { brand: role('primitive.color.c01', { var: '--brand', aliases: ['--color-primary'] }) });
  assert.equal(one(compareHub({ app: 'A2', tokens, components: [], themes: {} }, hub), 'role:role.brand').group, 'new');
});

test('role: themes', () => {
  const hub = hubOf(tk({ c01: col('#1a73e8') }, { 'color-primary': role('primitive.color.c01', { var: '--color-primary', themes: { Light: '#1a73e8', Dark: '#8ab4f8' } }) }));
  const tokens = tk({ c01: col('#1a73e8') }, { 'color-primary': role('primitive.color.c01', { var: '--color-primary' }) });
  const a = one(compareHub({ app: 'A2', tokens, components: [], themes: { Light: { '--color-primary': '#1a73e8' } } }, hub), 'role:role.color-primary');
  assert.equal(a.group, 'same'); assert.deepEqual(a.hubThemes, ['Dark']);
  const b = one(compareHub({ app: 'A2', tokens, components: [], themes: { Light: { '--color-primary': '#1a73e8' }, Dark: { '--color-primary': '#000000' } } }, hub), 'role:role.color-primary');
  assert.equal(b.group, 'diff');
});

test('component: same structure, other text, icon and brand role value -> Same (case b)', () => {
  const hub = hubOf(tk({}), { Button: { name: 'Button', sig: cmpSignature(btn()), states: ['default', 'hover'] } });
  const other = btn({ template: node('button', [node('span', [], { text: 'Send' }), node('i', [], { icon: 'check' })], { bind: { bg: 'role.color-primary' } }) });
  const r = compareHub({ app: 'A2', tokens: tk({}), components: [other], themes: {} }, hub);
  assert.equal(one(r, 'component:Button').group, 'same');
});

test('component: one more state only in the app -> Different by states', () => {
  const hub = hubOf(tk({}), { Button: { name: 'Button', sig: cmpSignature(btn()), states: ['default', 'hover'] } });
  const more = btn({ variants: [{ props: { state: 'default' } }, { props: { state: 'hover' } }, { props: { state: 'pressed' } }] });
  const it = one(compareHub({ app: 'A2', tokens: tk({}), components: [more], themes: {} }, hub), 'component:Button');
  assert.equal(it.group, 'diff'); assert.deepEqual(it.states, { appOnly: ['pressed'], hubOnly: [] });
});

test('component: other structure -> Different; unknown name -> New', () => {
  const hub = hubOf(tk({}), { Button: { name: 'Button', sig: cmpSignature(btn()), states: ['default', 'hover'] } });
  const diff = btn({ template: node('button', [node('span')]) });
  const r = compareHub({ app: 'A2', tokens: tk({}), components: [diff, btn({ name: 'Chip' })], themes: {} }, hub);
  assert.equal(one(r, 'component:Button').group, 'diff');
  assert.equal(one(r, 'component:Button').states, undefined);
  assert.equal(one(r, 'component:Chip').group, 'new');
  assert.notEqual(cmpSignature(btn({ bindSlots: 1, template: node('button', [], { bind: { bg: 'role.other' } }) })), cmpSignature(btn({ template: node('button', [], { bind: { bg: 'role.color-primary' } }) })));
});

test('cmpSignature: a primitive binding counts by its category only', () => {
  const t = (p) => btn({ template: node('button', [], { bind: { bg: p } }) });
  assert.equal(cmpSignature(t('primitive.color.c01')), cmpSignature(t('primitive.color.c02')));
  assert.notEqual(cmpSignature(t('primitive.color.c01')), cmpSignature(t('primitive.shadow.s01')));
});

test('decision C: a shared name with an app prefix is an error', () => {
  const hub = hubOf(tk({}), {}, [{ app: 'A2', project: '../a2/vd-project.json' }]);
  const r = compareHub({ app: 'A3', tokens: tk({}), components: [btn({ name: 'A2-Card' })], themes: {} }, hub);
  assert.deepEqual(r.errors, ["shared name 'A2-Card' starts with the prefix 'A2-' of app A2"]);
  const r2 = compareHub({ app: 'A2', tokens: tk({}), components: [btn({ name: 'A2-Card' })], themes: {}, share: ['A2-Card'] }, hub);
  assert.equal(r2.errors.length, 1);
  assert.deepEqual(compareHub({ app: 'A2', tokens: tk({}), components: [btn({ name: 'A2-Card' })], themes: {} }, hub).errors, []);
});

test('two apps with one code is an error', () => {
  const hub = hubOf(tk({}), {}, [{ app: 'A2', project: '../x/vd-project.json' }, { app: 'A2', project: '../y/vd-project.json' }]);
  assert.deepEqual(compareHub({ app: 'A1', tokens: tk({}), components: [], themes: {} }, hub).errors, ['app code A2 is used by ../x/vd-project.json and ../y/vd-project.json']);
});

test('empty hub: every item is New', () => {
  const r = compareHub({ app: 'A1', tokens: tk({ c01: col('#fff') }, { x: role('primitive.color.c01', { var: '--x' }) }), components: [btn()], themes: {} }, emptyHub);
  assert.deepEqual(r.items.map((i) => i.group), ['new', 'new', 'new']);
});

test('Figma source: A2/role/color-primary compares as role.color-primary', () => {
  assert.equal(stripAppPrefix('A2/role/color-primary', 'A2'), 'role/color-primary');
  assert.equal(stripAppPrefix('role.A2.role.color-primary', 'A2'), 'role.color-primary');
  assert.equal(stripAppPrefix('role.color-primary', 'A2'), 'role.color-primary');
  const hub = hubOf(tk({ c01: col('#1a73e8') }, { 'color-primary': role('primitive.color.c01', { var: 'role/color-primary' }) }));
  const tokens = tk({ c01: col('#1a73e8') }, { A2: { role: { 'color-primary': role('primitive.color.c01', { var: 'A2/role/color-primary' }) } } });
  const r = compareHub({ app: 'A2', tokens, components: [], themes: {} }, hub);
  assert.equal(one(r, 'role:role.color-primary').group, 'same');
});

test('plan 14 Task 11: a private typography primitive (aliases under primitive.<app>.) has the id it gets once shared', () => {
  const typo = (fam) => ({ $type: 'typography', $value: { fontFamily: `{${fam}.font.family.georgia}`, fontSize: `{${fam}.font.size.14}` } });
  const fam = { $type: 'fontFamily', $value: 'Georgia' }, size = { $type: 'dimension', $value: { value: 14, unit: 'px' } };
  const own = { primitive: { A1: { font: { family: { georgia: fam }, size: { 14: size } }, typography: { 't14-400': typo('primitive.A1') } } },
    role: { 'font-size-body': { $type: 'typography', $value: '{primitive.A1.typography.t14-400}', $extensions: { [VD]: { var: '--font-size-body' } } } } };
  const hubT = { primitive: { font: { family: { georgia: fam }, size: { 14: size } }, typography: { 't14-400': typo('primitive') } },
    role: { 'font-size-body': { $type: 'typography', $value: '{primitive.typography.t14-400}', $extensions: { [VD]: { var: '--font-size-body' } } } } };
  const before = compareHub({ app: 'A1', tokens: own, components: [] }, emptyHub).items;
  const afterShare = compareHub({ app: 'A1', tokens: hubT, components: [] }, hubOf(hubT)).items;
  const ids = (xs) => xs.map((i) => `${i.id} ${i.app}`).sort();
  assert.deepEqual(ids(before), ids(afterShare));
  assert.ok(afterShare.every((i) => i.group === 'same'));
});

test('final fix I3: a private primitive bind (primitive.A2.color.c01) signs like a shared one; the app code does not count', () => {
  const t = (p) => btn({ template: node('button', [], { bind: { bg: p } }) });
  assert.equal(cmpSignature(t('primitive.A2.color.c01'), 'A2'), cmpSignature(t('primitive.color.c05')));
  assert.equal(cmpSignature(t('primitive.A2.color.c01'), 'A2'), cmpSignature(t('primitive.A3.color.c01'), 'A3'));
  assert.equal(cmpSignature(t('primitive.A2.font.size.14'), 'A2'), cmpSignature(t('primitive.font.size.16')));
  // compareHub: the same structure bound to a private primitive is Same, not "the structure differs"
  const hub = hubOf(tk({}), { Button: { name: 'Button', sig: cmpSignature(t('primitive.color.c05')), states: ['default', 'hover'] } });
  const r = compareHub({ app: 'A2', tokens: tk({}), components: [t('primitive.A2.color.c01')] }, hub);
  assert.equal(one(r, 'component:Button').group, 'same');
});
