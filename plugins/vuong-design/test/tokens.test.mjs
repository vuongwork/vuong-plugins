import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildTokens, tokenMap, parseShadow, roleBase, ledgerFromTokens } from '../core/tokens.mjs';
import { readNames, checkPath } from '../core/names-file.mjs';

// Hand-built inventory uses (the shape inventory.mjs produces).
let seq = 0;
const use = (cat, prop, value, role, o = {}) => ({
  screen: o.screen ?? 's1', node: o.node ?? `0.${seq++}`, cat, prop, value, raw: typeof value === 'number' ? `${value}px` : String(value),
  role: `${cat}|${prop}|${role}`, ...o,
});
const type = (size, weight, lineHeight, role, o = {}) => use('type', 'text',
  { family: 'Inter', size, weight, style: 'normal', lineHeight, letterSpacing: 0, transform: 'none' }, role, { run: 0, raw: '"Foo", sans-serif', ...o });

function fixture() {
  seq = 0;
  return {
    uses: [
      // card border: four sides named --line
      ...['T', 'R', 'B', 'L'].map((s) => use('color', 'border' + s, '#dce6e0', 'div.card|div.in', { node: '0.0', token: '--line' })),
      use('color', 'bg', '#dce6e0', 'div.rule|div.in', { node: '0.1', token: '--line' }),
      // chip backgrounds: unnamed role, 3 uses, majority #2563eb
      use('color', 'bg', '#2563eb', 'span.chip|div.row', { node: '0.2.0' }),
      use('color', 'bg', '#2563eb', 'span.chip|div.row', { node: '0.2.1' }),
      use('color', 'bg', '#ff0000', 'span.chip|div.row', { node: '0.2.2' }),
      // a single unnamed use: primitive only
      use('color', 'color', '#111827', 'p.title|div.card', { node: '0.0.0', run: 0 }),
      // paddings: one off-grid value normalised to 12 (auto), one asked (kept)
      use('space', 'paddingT', 12, 'div.card|div.in', { node: '0.0' }),
      use('space', 'paddingT', 13, 'div.card|div.in', { node: '0.3' }),
      use('space', 'paddingT', 14, 'div.box|div.in', { node: '0.4' }),
      use('space', 'gap', undefined, 'div.row|div.in', { node: '0.2', flex: 'sb' }),
      use('radius', 'radiusTL', 8, 'div.card|div.in', { node: '0.0' }),
      use('shadow', 'shadow', 'rgba(0, 0, 0, 0.1) 0px 1px 2px 0px, rgb(191, 208, 198) 0px 16px 0px -6px', 'div.card|div.in', { node: '0.0' }),
      use('shadow', 'shadow', '0 0 4em red', 'div.pop|div.in', { node: '0.5' }),
      use('opacity', 'opacity', 0.5, 'div.dim|div.in', { node: '0.6' }),
      type(16, 500, 24, 'p.title|div.card', { node: '0.0.0' }),
      type(14, 400, 20.5, 'p.body|div.card', { node: '0.0.1' }),
    ],
    vars: {},
  };
}
const entries = [
  { id: 'a', cat: 'space', role: 'space|paddingT|div.card|div.in', prop: 'paddingT', nodes: [{ screen: 's1', node: '0.3' }], from: 13, to: 12, code: 'ROLE_MAJORITY', status: 'auto' },
  { id: 'b', cat: 'space', role: 'space|paddingT|div.box|div.in', prop: 'paddingT', nodes: [{ screen: 's1', node: '0.4' }], from: 14, to: 14, code: 'GRID4', status: 'ask', proposal: 16, question: 'q' },
  { id: 'c', cat: 'type', role: 'type|text|p.body|div.card', prop: 'lineHeight', nodes: [{ screen: 's1', node: '0.0.1' }], from: 20.5, to: 21, code: 'LINE_HEIGHT_INT', status: 'answered', proposal: 21, question: 'project.lineHeightInt' },
];

// DTCG self-check: every leaf has $value, groups hold only tokens/groups, aliases resolve, no cycles
const TYPES = new Set(['color', 'dimension', 'fontFamily', 'fontWeight', 'number', 'shadow', 'typography', 'duration', 'cubicBezier', 'strokeStyle', 'border', 'transition', 'gradient']);
function checkDtcg(tokens) {
  const leaves = new Map();
  const walk = (g, path) => {
    assert.ok(g && typeof g === 'object' && !Array.isArray(g), `group ${path} is an object`);
    for (const [k, v] of Object.entries(g)) {
      if (k.startsWith('$')) continue;
      assert.equal(checkPath(k), null, `segment ${k}`);
      const p = path ? `${path}.${k}` : k;
      if (v && typeof v === 'object' && '$value' in v) {
        if (v.$type !== undefined) assert.ok(TYPES.has(v.$type), `${p} $type ${v.$type}`);
        for (const kk of Object.keys(v)) assert.ok(kk.startsWith('$'), `${p} token has only $ keys (${kk})`);
        leaves.set(p, v);
      } else walk(v, p);
    }
  };
  walk(tokens, '');
  const aliasesIn = (v) => (typeof v === 'string' ? [...v.matchAll(/^\{([^}]+)\}$/g)].map((m) => m[1])
    : v && typeof v === 'object' ? Object.values(v).flatMap(aliasesIn) : []);
  const resolve = (p, seen = new Set()) => {
    assert.ok(leaves.has(p), `alias target ${p} exists`);
    assert.ok(!seen.has(p), `no alias cycle at ${p}`);
    seen.add(p);
    for (const a of aliasesIn(leaves.get(p).$value)) resolve(a, new Set(seen));
  };
  for (const p of leaves.keys()) resolve(p);
  return leaves;
}

test('tokens are valid DTCG: leaves with $value, aliases resolve, three tiers', () => {
  const { tokens, warnings } = buildTokens(fixture(), entries);
  const leaves = checkDtcg(tokens);
  assert.deepEqual(Object.keys(tokens), ['primitive', 'role', 'component']);
  assert.deepEqual(tokens.component, {});
  for (const [p, t] of leaves) {
    assert.match(t.$description, /^used by \d+ nodes? on \d+ screens?: /, p);
    assert.equal(typeof t.$extensions['vuong-design'].uses, 'number', p);
  }
  assert.deepEqual(warnings.map((w) => w.code), ['SHADOW_UNPARSED']);
});

test('--line becomes role.line aliasing its primitive; four border sides and a bg share it', () => {
  const { tokens, map } = buildTokens(fixture(), entries);
  const c = tokens.primitive.color;
  const lineHex = Object.entries(c).find(([, t]) => t.$value.hex === '#dce6e0')[0];
  assert.equal(lineHex, 'c01'); // 5 uses: most used
  assert.deepEqual(c.c01.$value, { colorSpace: 'srgb', components: [0.8627, 0.902, 0.8784], hex: '#dce6e0' });
  assert.equal(c.c01.$type, 'color');
  const r = tokens.role.line;
  assert.equal(r.$value, '{primitive.color.c01}');
  assert.equal(r.$type, 'color');
  assert.equal(r.$extensions['vuong-design'].var, '--line');
  assert.equal(r.$extensions['vuong-design'].uses, 5);
  assert.deepEqual(r.$extensions['vuong-design'].roles, ['color|bg|div.rule|div.in', 'color|borderB|div.card|div.in', 'color|borderL|div.card|div.in',
    'color|borderR|div.card|div.in', 'color|borderT|div.card|div.in']);
  assert.equal(map['s1|0.0|color|borderT'], 'role.line');
  assert.equal(map['s1|0.1|color|bg'], 'role.line');
});

test('an unnamed role with >= 2 uses gets a generated role token; an off-majority use maps to its primitive', () => {
  const { tokens, map } = buildTokens(fixture(), entries);
  assert.equal(roleBase('color|bg|span.chip|div.row'), 'chip-bg');
  assert.equal(roleBase('color|color|span|div.sb'), 'sb-span-color');
  assert.equal(roleBase('space|paddingL|syn:align|div.in'), 'syn-align-padding');
  const blue = Object.entries(tokens.primitive.color).find(([, t]) => t.$value.hex === '#2563eb')[0];
  assert.equal(tokens.role['chip-bg'].$value, `{primitive.color.${blue}}`);
  assert.equal(map['s1|0.2.0|color|bg'], 'role.chip-bg');
  const red = Object.entries(tokens.primitive.color).find(([, t]) => t.$value.hex === '#ff0000')[0];
  assert.equal(map['s1|0.2.2|color|bg'], `primitive.color.${red}`);
  // single use, no variable: no role token
  assert.equal(map['s1|0.0.0|color|color|0'], Object.keys(tokens.primitive.color).map((k) => `primitive.color.${k}`)
    .find((p) => tokens.primitive.color[p.split('.')[2]].$value.hex === '#111827'));
  assert.equal(Object.keys(tokens.role).some((k) => k.startsWith('title')), false);
});

test('values after normalisation: auto/answered entries apply, ask keeps the source value', () => {
  const { tokens, map } = buildTokens(fixture(), entries);
  assert.deepEqual(Object.keys(tokens.primitive.space), ['12', '14']); // 13 -> 12 (auto), 14 stays (ask)
  assert.deepEqual(tokens.primitive.space['12'].$value, { value: 12, unit: 'px' });
  assert.equal(tokens.primitive.space['12'].$extensions['vuong-design'].uses, 2);
  assert.deepEqual(tokens.primitive.space['12'].$extensions['vuong-design'].merged, [{ from: 13, code: 'ROLE_MAJORITY', uses: 1 }]);
  assert.equal(map['s1|0.3|space|paddingT'], 'role.card-padding');
  assert.equal(map['s1|0.2|space|gap'], undefined); // space-between: no token
  // line height 20.5 answered -> 21
  assert.deepEqual(Object.keys(tokens.primitive.font.lineHeight), ['21', '24']);
  const t = tokens.primitive.typography['t14-400'];
  assert.equal(t.$type, 'typography');
  assert.deepEqual(t.$value, { fontFamily: '{primitive.font.family.inter}', fontSize: '{primitive.font.size.14}', fontWeight: '{primitive.font.weight.400}',
    letterSpacing: '{primitive.font.letterSpacing.0}', lineHeight: 1.5 });
  assert.equal(t.$extensions['vuong-design'].lineHeightPx, 21);
  assert.deepEqual(tokens.primitive.font.family.inter.$extensions['vuong-design'].source, ['"Foo", sans-serif']);
  assert.equal(map['s1|0.0.1|type|text|0'], 'primitive.typography.t14-400');
});

test('box-shadow parses into DTCG shadow objects; an unparseable one stays raw with a warning', () => {
  assert.deepEqual(parseShadow('rgba(0, 0, 0, 0.1) 0px 1px 2px 0px'), {
    color: { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0.1, hex: '#000000' },
    offsetX: { value: 0, unit: 'px' }, offsetY: { value: 1, unit: 'px' }, blur: { value: 2, unit: 'px' }, spread: { value: 0, unit: 'px' },
  });
  assert.equal(parseShadow('inset 0 2px #fff').inset, true);
  assert.equal(parseShadow('0 0 4em red'), null);
  assert.equal(parseShadow('0px 1px 2px'), null); // no colour
  const { tokens, warnings } = buildTokens(fixture(), entries);
  const sh = Object.values(tokens.primitive.shadow);
  const ok = sh.find((t) => t.$type === 'shadow');
  assert.ok(Array.isArray(ok.$value) && ok.$value.length === 2);
  const bad = sh.find((t) => t.$type === undefined);
  assert.equal(bad.$extensions['vuong-design'].raw, '0 0 4em red');
  assert.equal(warnings[0].path, Object.entries(tokens.primitive.shadow).map(([k, t]) => t === bad && `primitive.shadow.${k}`).find(Boolean));
  assert.deepEqual(tokens.primitive.opacity['50'], { $type: 'number', $value: 0.5, $description: tokens.primitive.opacity['50'].$description,
    $extensions: { 'vuong-design': { uses: 1, nodes: 1, screens: ['s1'] } } });
});

test('css: primitives first, then role variables referencing primitive variables', () => {
  const { css } = buildTokens(fixture(), entries);
  assert.match(css, /^:root \{\n/);
  assert.match(css, /\n {2}--color-c01: #dce6e0;\n/);
  assert.match(css, /\n {2}--space-12: 12px;\n/);
  assert.match(css, /\n {2}--font-family-inter: "Inter";\n/);
  assert.match(css, /\n {2}--typography-t16-500: var\(--font-weight-500\) var\(--font-size-16\)\/var\(--font-line-height-24\) var\(--font-family-inter\);\n/);
  assert.match(css, /\n {2}--role-line: var\(--color-c01\);\n/);
  assert.ok(css.indexOf('--color-c01:') < css.indexOf('--role-line:'));
  assert.ok(css.lastIndexOf('--role-') > css.lastIndexOf('--typography-'));
});

test('deterministic: shuffled uses give the same bytes', () => {
  const a = buildTokens(fixture(), entries);
  const f = fixture();
  f.uses.reverse();
  const b = buildTokens(f, [...entries].reverse());
  assert.equal(JSON.stringify(b.tokens), JSON.stringify(a.tokens));
  assert.equal(b.css, a.css);
  assert.equal(JSON.stringify(b.map), JSON.stringify(a.map));
});

test('vd-names.json renames: aliases and map follow; renaming a CSS-variable token warns RENAME_NAMED', () => {
  const { tokens, map, css, warnings } = buildTokens(fixture(), entries, {
    'primitive.color.c01': 'primitive.color.mint-line', 'role.line': 'role.border.subtle', 'role.chip-bg': 'role.surface.chip', 'primitive.nope': 'primitive.x',
  });
  checkDtcg(tokens);
  assert.equal(tokens.role.border.subtle.$value, '{primitive.color.mint-line}');
  assert.equal(tokens.role.line, undefined);
  assert.equal(map['s1|0.0|color|borderT'], 'role.border.subtle');
  assert.match(css, /--role-border-subtle: var\(--color-mint-line\);/);
  assert.deepEqual(warnings.map((w) => [w.code, w.path]), [['NAME_UNKNOWN', 'primitive.nope'], ['RENAME_NAMED', 'role.line'], ['SHADOW_UNPARSED', warnings[2].path]]);
});

test('names that break DTCG rules, clash or change tier are errors', () => {
  const f = fixture();
  assert.throws(() => buildTokens(f, entries, { 'role.line': 'role.a{b}' }), /names: .*'\{' or '\}'/);
  assert.throws(() => buildTokens(f, entries, { 'role.line': 'role.$x' }), /starts with '\$'/);
  assert.throws(() => buildTokens(f, entries, { 'role.line': 'role..x' }), /empty segment/);
  assert.throws(() => buildTokens(f, entries, { 'role.line': 'primitive.color.zz' }), /another tier/);
  assert.throws(() => buildTokens(f, entries, { 'role.line': 'role.chip-bg' }), /would both be named "role.chip-bg"/);
  assert.throws(() => buildTokens(f, entries, { 'role.line': 'role.chip-bg.x' }), /both a token and the group/);
});

test('readNames: missing file is {}, bad JSON and non-string values are errors', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-names-'));
  assert.deepEqual(readNames(join(dir, 'none.json')), {});
  assert.deepEqual(readNames(undefined), {});
  writeFileSync(join(dir, 'ok.json'), '{ "role.line": "role.border.subtle" }');
  assert.deepEqual(readNames(join(dir, 'ok.json')), { 'role.line': 'role.border.subtle' });
  writeFileSync(join(dir, 'bad.json'), '{ nope');
  assert.throws(() => readNames(join(dir, 'bad.json')), /not valid JSON/);
  writeFileSync(join(dir, 'num.json'), '{ "role.line": 3 }');
  assert.throws(() => readNames(join(dir, 'num.json')), /"role.line" must be a string/);
  writeFileSync(join(dir, 'arr.json'), '[]');
  assert.throws(() => readNames(join(dir, 'arr.json')), /top level must be an object/);
});

test('R67: geometry noise (inventory noise: true) gets no primitive and no map entry', () => {
  const inv = { vars: {}, uses: [use('space', 'paddingR', 0.02, 'div.btn|div.in', { node: 'n1', noise: true }), use('space', 'paddingT', 12, 'div.btn|div.in', { node: 'n1' }),
    use('radius', 'radiusTL', 0.3, 'div.btn|div.in', { node: 'n1', noise: true })] };
  const { tokens, map } = buildTokens(inv, []);
  assert.deepEqual(Object.keys(tokens.primitive.space), ['12']);
  assert.equal(tokens.primitive.radius, undefined);
  assert.equal(map['s1|n1|space|paddingR'], undefined);
});

test('R70: pill radii share one primitive radius.full (9999 px) with a note', () => {
  const inv = { vars: {}, uses: [use('radius', 'radiusTL', 99, 'span.chip|div.p', { node: 'p1', pill: true }), use('radius', 'radiusTL', 14, 'div.c|div.p', { node: 'p2', pill: true }),
    use('radius', 'radiusTL', 8, 'div.d|div.p', { node: 'p3' })] };
  const { tokens, map, css } = buildTokens(inv, []);
  assert.deepEqual(Object.keys(tokens.primitive.radius), ['8', 'full']);
  const f = tokens.primitive.radius.full;
  assert.deepEqual(f.$value, { value: 9999, unit: 'px' });
  assert.equal(f.$extensions['vuong-design'].uses, 2);
  assert.equal(f.$extensions['vuong-design'].note, 'pill: ≥ half the smaller side');
  assert.equal(map['s1|p1|radius|radiusTL'], 'primitive.radius.full');
  assert.match(css, /--radius-full: 9999px;/);
});

test('m5: distinct values always get distinct primitive names (12 vs 12.004, float residue); deterministic', () => {
  seq = 0;
  const u = (node, v) => use('space', 'paddingL', v, `div.c${node}|div`, { node });
  const b = buildTokens({ uses: [u('0.1', 12), u('0.2', 12.004), u('0.3', 12.02), u('0.4', 22.03 - 10.01), u('0.5', 16)], vars: {} }, []);
  const names = Object.keys(b.tokens.primitive.space).sort();
  assert.equal(names.length, 5, JSON.stringify(names));
  // values that are unique at 2 decimals keep their short name
  assert.ok(names.includes('16'), JSON.stringify(names));
  assert.ok(names.includes('12'), JSON.stringify(names));
  assert.ok(names.includes('12_004'), JSON.stringify(names));
  const again = buildTokens({ uses: [u('0.5', 16), u('0.4', 22.03 - 10.01), u('0.3', 12.02), u('0.2', 12.004), u('0.1', 12)], vars: {} }, []);
  assert.deepEqual(Object.keys(again.tokens.primitive.space).sort(), names);
});

test('tokenMap: per screen and node, role path when the role has a token, else primitive; type keyed `type`; ask uses left out', () => {
  const inv = fixture();
  const { tokens, map } = buildTokens(inv, entries);
  const tm = tokenMap(inv, tokens, entries);
  assert.equal(tm.s1['0.0'].borderT, 'role.line');
  assert.equal(tm.s1['0.1'].bg, 'role.line');
  assert.equal(tm.s1['0.2.0'].bg, 'role.chip-bg');
  assert.match(tm.s1['0.2.2'].bg, /^primitive\.color\.c\d+$/); // role has a token, but the use is off-majority
  assert.match(tm.s1['0.0.0'].color, /^primitive\.color\.c\d+$/); // single run: no run suffix on colour
  assert.equal(tm.s1['0.0.0'].type, 'primitive.typography.t16-500');
  assert.equal(tm.s1['0.0.1'].type, 'primitive.typography.t14-400');
  assert.equal(tm.s1['0.3'].paddingT, 'role.card-padding'); // 13 -> 12 auto: applied
  assert.equal(tm.s1['0.4'], undefined); // 14 asked, not applied: left out
  assert.equal(tm.s1['0.2'], undefined); // space-between gap: no token
  assert.equal(tm.s1['0.6'].opacity, 'primitive.opacity.50');
  // every entry resolves to a token that exists
  const has = (p) => p.split('.').reduce((g, k) => g && g[k], tokens);
  for (const n of Object.values(tm.s1)) for (const p of Object.values(n)) assert.ok(has(p) && has(p).$value !== undefined, p);
  // agrees with buildTokens' own map for every use it keeps
  for (const [k, v] of Object.entries(map)) if (!k.startsWith('s1|0.4|')) assert.ok(Object.values(tm.s1).some((n) => Object.values(n).includes(v)), k);
});

test('tokenMap: several runs of a node get a run index; renames are followed; byte-identical for reversed uses; tokens unchanged', () => {
  seq = 0;
  const inv = { uses: [
    type(16, 500, 24, 'p.a|d', { node: '1', run: 0 }), type(14, 400, 20, 'p.a|d', { node: '1', run: 2 }),
    use('color', 'color', '#111111', 'p.a|d', { node: '1', run: 0 }), use('color', 'color', '#222222', 'p.a|d', { node: '1', run: 2 }),
    use('color', 'bg', '#333333', 'p.a|d', { node: '2' }),
  ], vars: {} };
  const names = { 'primitive.color.c03': 'primitive.color.ink' };
  const before = JSON.stringify(buildTokens(inv, [], names).tokens);
  const tm = tokenMap(inv, buildTokens(inv, [], names).tokens, [], names);
  assert.deepEqual(Object.keys(tm['s1']['1']).sort(), ['color|0', 'color|2', 'type|0', 'type|2']);
  assert.equal(tm.s1['1']['type|2'], 'role.a-text'); // role majority (tie: first path)
  assert.equal(tm.s1['1']['type|0'], 'primitive.typography.t16-500');
  assert.ok(Object.values(tm.s1).flatMap((n) => Object.values(n)).includes('primitive.color.ink'));
  const rev = { uses: [...inv.uses].reverse(), vars: {} };
  assert.equal(JSON.stringify(tokenMap(rev, buildTokens(rev, [], names).tokens, [], names)), JSON.stringify(tm));
  assert.equal(JSON.stringify(buildTokens(inv, [], names).tokens), before);
});

test('tokenMap: the run key shape does not depend on filtering (a run covered by an ask entry leaves `type|<other run>`, never plain `type`)', () => {
  seq = 0;
  const inv = { uses: [type(16, 500, 24, 'p.a|d', { node: '1', run: 0 }), type(14, 400, 20, 'p.b|d', { node: '1', run: 2 })], vars: {} };
  const ask = [{ id: 'q', cat: 'type', role: 'type|text|p.b|d', prop: 'lineHeight', nodes: [{ screen: 's1', node: '1' }], from: 20, to: 21, code: 'LINE_HEIGHT_INT', status: 'ask', proposal: 21, question: 'q' }];
  const tm = tokenMap(inv, buildTokens(inv, ask).tokens, ask);
  assert.deepEqual(Object.keys(tm.s1['1']), ['type|0']);
});

test('F4 (plan 10 Task 8 fix): a Figma variable role/<name> is role.<name>; a collision keeps the -2 rule', () => {
  seq = 0;
  const fv = (id) => ({ figma: { id, collection: 'Role' } });
  const inv = {
    vars: { 'role/color-bg': fv('V:1'), 'role/space/md': fv('V:2'), 'color-bg': fv('V:3') },
    uses: [
      use('color', 'bg', '#ffffff', 'div.card|div.in', { node: '0.0', token: 'role/color-bg' }),
      use('space', 'paddingT', 12, 'div.card|div.in', { node: '0.0', token: 'role/space/md' }),
      use('color', 'bg', '#eeeeee', 'div.box|div.in', { node: '0.1', token: 'color-bg' }),
    ],
  };
  const { tokens, warnings } = buildTokens(inv, []);
  const ext = (t) => t.$extensions['vuong-design'];
  assert.ok(tokens.role.space && tokens.role.space.md, JSON.stringify(Object.keys(tokens.role)));
  assert.equal(tokens.role.role, undefined);
  assert.equal(ext(tokens.role.space.md).var, 'role/space/md');
  const bg = [tokens.role['color-bg'], tokens.role['color-bg-2']];
  assert.deepEqual(bg.map((t) => t && ext(t).var).sort(), ['color-bg', 'role/color-bg']);
  assert.equal(warnings.filter((w) => w.code === 'FIGMA_VAR_RENAMED').length, 1);
});

// plan 11 A1-A2: a role token lists every CSS variable it stands for (vars: typography; aliases: outvoted variables)
const vdExt = (t) => t.$extensions['vuong-design'];
const allRoles = (g, out = []) => {
  for (const v of Object.values(g)) if (v && v.$extensions) out.push(v); else if (v && typeof v === 'object') allRoles(v, out);
  return out;
};

test('a typography role keeps every variable that builds it (vars)', () => {
  seq = 0;
  const tk = { size: '--size-md', family: '--font-sans', lineHeight: '--size-md-lh', weight: '--w-medium' };
  const inv = { vars: {}, uses: [type(16, 500, 24, 'p.t|div', { node: '0.0', tokens: tk }), type(16, 500, 24, 'p.t|div', { node: '0.1', tokens: tk })] };
  const ext = vdExt(buildTokens(inv).tokens.role['size-md']);
  assert.equal(ext.var, '--size-md');
  assert.deepEqual(ext.vars, { size: '--size-md', family: '--font-sans', lineHeight: '--size-md-lh', weight: '--w-medium' });
  assert.equal(ext.aliases, undefined);
});

test('vars: per key the variable most uses carry (ties: name order); an outvoted one becomes an alias', () => {
  seq = 0;
  const t = (n, tokens) => type(16, 500, 24, 'p.t|div', { node: `0.${n}`, tokens });
  const inv = { vars: {}, uses: [
    t(0, { size: '--size-md', family: '--font-b', letterSpacing: '--ls-0' }),
    t(1, { size: '--size-md', family: '--font-a' }),
    t(2, { size: '--size-md', family: '--font-c' }),
    t(3, { size: '--size-md', family: '--font-c' }),
    t(4, { size: '--size-md', family: '--font-a' }),
  ] };
  const ext = vdExt(buildTokens(inv).tokens.role['size-md']);
  // --font-a and --font-c both 2 uses: --font-a by name; --font-b (1) and --font-c are aliases
  assert.deepEqual(ext.vars, { size: '--size-md', family: '--font-a', letterSpacing: '--ls-0' });
  assert.deepEqual(ext.aliases, ['--font-b', '--font-c']);
});

test('a variable outvoted inside a role becomes an alias of that role token', () => {
  seq = 0;
  const inv = { vars: {}, uses: [
    use('color', 'color', '#e0a020', 'i.star|span', { node: '0.0', token: '--color-accent' }),
    use('color', 'color', '#e0a020', 'i.star|span', { node: '0.1', token: '--color-accent' }),
    use('color', 'color', '#e0a020', 'i.star|span', { node: '0.2', token: '--color-star' }),
  ] };
  const ext = vdExt(buildTokens(inv).tokens.role['color-accent']);
  assert.equal(ext.var, '--color-accent');
  assert.deepEqual(ext.aliases, ['--color-star']);
  assert.equal(ext.vars, undefined); // not a typography role
});

test('aliases come from every use of the role, also uses of another value than the token', () => {
  seq = 0;
  const inv = { vars: {}, uses: [
    use('color', 'bg', '#111111', 'div.a|div', { node: '0.0', token: '--x' }),
    use('color', 'bg', '#111111', 'div.a|div', { node: '0.1', token: '--x' }),
    use('color', 'bg', '#222222', 'div.a|div', { node: '0.2', token: '--y' }),
  ] };
  assert.deepEqual(vdExt(buildTokens(inv).tokens.role.x).aliases, ['--y']);
});

test('a variable with a role token of its own is never an alias elsewhere', () => {
  const inv = fixture();
  // role div.x: --other twice, --line once (same value as --line's own role), --stray once
  inv.uses.push(
    use('color', 'bg', '#dce6e0', 'div.x|div.in', { node: '0.7', token: '--other' }),
    use('color', 'bg', '#dce6e0', 'div.x|div.in', { node: '0.8', token: '--other' }),
    use('color', 'bg', '#dce6e0', 'div.x|div.in', { node: '0.9', token: '--line' }),
    use('color', 'bg', '#dce6e0', 'div.x|div.in', { node: '0.10', token: '--stray' }),
  );
  const { tokens } = buildTokens(inv, entries);
  assert.equal(vdExt(tokens.role.line).var, '--line');
  assert.equal(vdExt(tokens.role.other).var, '--other');
  assert.deepEqual(vdExt(tokens.role.other).aliases, ['--stray']);
  for (const t of allRoles(tokens.role)) {
    const e = vdExt(t);
    assert.ok(!(e.aliases || []).includes('--line'), `${t.$description} lists --line`);
    if (e.aliases) {
      assert.ok(!e.aliases.includes(e.var));
      assert.deepEqual(e.aliases, [...e.aliases].sort());
    }
  }
  // deterministic: same input in another order -> same bytes
  const again = { ...inv, uses: [...inv.uses].reverse() };
  assert.equal(JSON.stringify(buildTokens(again, entries).tokens), JSON.stringify(tokens));
});

test('vars / aliases do not change the bytes of tokens without variables', () => {
  const inv = fixture();
  inv.uses = inv.uses.map(({ token, tokens, ...u }) => u);
  const s = JSON.stringify(buildTokens(inv, entries).tokens);
  assert.ok(!s.includes('"vars"') && !s.includes('"aliases"'), s);
  // the fixture with its variables (one per role, none outvoted) has no aliases and no vars either
  const s2 = JSON.stringify(buildTokens(fixture(), entries).tokens);
  assert.ok(!s2.includes('"vars"') && !s2.includes('"aliases"'));
});

test('plan 11 fix: untokenised lists every variable seen on a use with no token (value + reason), never one with a token', () => {
  seq = 0;
  const inv = {
    uses: [
      use('color', 'bg', '#dce6e0', 'div.rule|div.in', { node: '0.1', token: '--line' }),
      use('radius', 'radiusTL', null, 'div.av|div.in', { node: '0.2', raw: '50%', unparsed: true, tokenMismatch: '--round' }),
      use('space', 'gap', undefined, 'div.row|div.in', { node: '0.3', flex: 'sb', tokenMismatch: '--gap-auto' }),
      use('space', 'paddingT', 0.3, 'div.x|div.in', { node: '0.4', noise: true, tokenMismatch: '--hair' }),
      use('space', 'paddingL', 12, 'div.x|div.in', { node: '0.4', tokenMismatch: '--pad-rem' }),
    ],
    vars: { '--line': { value: 'rgb(220, 230, 224)' }, '--round': { value: '50%' }, '--gap-auto': { value: '8px' }, '--hair': { value: '' }, '--pad-rem': { value: '0.75rem' }, '--space-0': { value: '0px' } },
    dropped: [
      { screen: 's1', node: '0.5', prop: 'paddingT', var: '--space-0', raw: '0px', reason: 'zero' },
      { screen: 's1', node: '0.5', prop: 'borderB', var: '--edge', raw: 'rgb(1, 2, 3)', reason: 'zero-width-border' },
      { screen: 's1', node: '0.5', prop: 'borderT', var: '--line', raw: '#dce6e0', reason: 'zero-width-border' }, // has a token elsewhere
    ],
  };
  const { tokens } = buildTokens(inv);
  assert.deepEqual(tokens.$extensions, { 'vuong-design': { untokenised: {
    '--edge': { value: 'rgb(1, 2, 3)', reason: 'zero-width-border' },
    '--gap-auto': { value: '8px', reason: 'space-between' },
    '--hair': { value: '0.3px', reason: 'noise' },
    '--pad-rem': { value: '0.75rem', reason: 'mismatch' },
    '--round': { value: '50%', reason: 'unparsed' },
    '--space-0': { value: '0px', reason: 'zero' },
  } } });
  assert.deepEqual(Object.keys(tokens.$extensions['vuong-design'].untokenised), Object.keys(tokens.$extensions['vuong-design'].untokenised).sort());
  // deterministic: another order of uses and drops gives the same bytes
  const again = buildTokens({ ...inv, uses: [...inv.uses].reverse(), dropped: [...inv.dropped].reverse() }).tokens;
  assert.equal(JSON.stringify(again), JSON.stringify(tokens));
  // nothing untokenised: no $extensions at the root
  assert.equal('$extensions' in buildTokens({ uses: inv.uses.slice(0, 1), vars: inv.vars }).tokens, false);
});

// ---------------- 0.11.1: primitive colour / shadow names are stable (names-ledger.mjs) ----------------
// colours with use counts: n uses of each value, one role per value (2 uses => a role token)
const SH1 = 'rgba(0, 0, 0, 0.1) 0px 1px 2px 0px', SH2 = 'rgba(0, 0, 0, 0.2) 0px 4px 8px 0px';
function counted(counts, shadows = {}) {
  seq = 0;
  const uses = [];
  for (const [hex, n] of Object.entries(counts)) for (let i = 0; i < n; i++) uses.push(use('color', 'bg', hex, `div.k${hex.slice(1)}|div.in`));
  for (const [sh, n] of Object.entries(shadows)) for (let i = 0; i < n; i++) uses.push(use('shadow', 'shadow', sh, `div.s${n}|div.in`));
  return { uses, vars: {} };
}
const prims = (tokens, cat) => Object.fromEntries(Object.entries(tokens.primitive[cat] || {}).map(([k, t]) => [k, cat === 'color' ? t.$value.hex + (t.$value.alpha !== undefined ? `@${t.$value.alpha}` : '') : JSON.stringify(t.$value)]));

test('ledger (a): no ledger gives the same tokens as before and returns a ledger of the names issued', () => {
  const plain = buildTokens(fixture(), entries);
  const withEmpty = buildTokens(fixture(), entries, {}, { ledger: null });
  assert.equal(JSON.stringify(withEmpty.tokens), JSON.stringify(plain.tokens));
  assert.equal(withEmpty.css, plain.css);
  assert.deepEqual(plain.ledger.next, { color: 5, shadow: 3 });
  assert.equal(plain.ledger.color['#dce6e0'], 1);
  assert.deepEqual(plain.ledger.width, { color: 2, shadow: 2 });
});

test('ledger (b): a run after the use counts flip keeps every colour and shadow name', () => {
  const a = buildTokens(counted({ '#101010': 5, '#fafafa': 3, '#3366cc': 2 }, { [SH1]: 3, [SH2]: 1 }));
  assert.deepEqual(prims(a.tokens, 'color'), { c01: '#101010', c02: '#fafafa', c03: '#3366cc' });
  const b = buildTokens(counted({ '#101010': 1, '#fafafa': 9, '#3366cc': 4 }, { [SH1]: 1, [SH2]: 5 }), [], {}, { ledger: a.ledger });
  assert.deepEqual(prims(b.tokens, 'color'), prims(a.tokens, 'color'));
  assert.deepEqual(prims(b.tokens, 'shadow'), prims(a.tokens, 'shadow'));
  // without the ledger the order would flip (the 0.11.0 behaviour)
  assert.deepEqual(prims(buildTokens(counted({ '#101010': 1, '#fafafa': 9, '#3366cc': 4 })).tokens, 'color'), { c01: '#fafafa', c02: '#3366cc', c03: '#101010' });
  assert.deepEqual(b.ledger, a.ledger);
});

test('ledger (c): a new value gets the next number; a value gone and back gets its old number; numbers are never reused', () => {
  const a = buildTokens(counted({ '#101010': 5, '#fafafa': 3, '#3366cc': 2 }));
  const b = buildTokens(counted({ '#101010': 5, '#3366cc': 2, '#e0a030': 9, '#00aa66': 1 }), [], {}, { ledger: a.ledger });
  assert.deepEqual(prims(b.tokens, 'color'), { c01: '#101010', c03: '#3366cc', c04: '#e0a030', c05: '#00aa66' });
  assert.deepEqual(Object.keys(b.tokens.primitive.color), ['c01', 'c03', 'c04', 'c05']); // in number order
  const c = buildTokens(counted({ '#101010': 5, '#fafafa': 3, '#7a7a7a': 1 }), [], {}, { ledger: b.ledger });
  assert.deepEqual(prims(c.tokens, 'color'), { c01: '#101010', c02: '#fafafa', c06: '#7a7a7a' });
  assert.equal(c.ledger.next.color, 7);
  assert.match(c.css, /--color-c06: #7a7a7a;/);
});

test('ledger: the zero padding of issued names never changes (c100 after c99, no c001)', () => {
  const many = Object.fromEntries(Array.from({ length: 99 }, (_, i) => [`#0000${(i + 1).toString(16).padStart(2, '0')}`, 200 - i]));
  const a = buildTokens(counted(many));
  assert.ok(a.tokens.primitive.color.c01 && a.tokens.primitive.color.c99);
  const b = buildTokens(counted({ ...many, '#ff00ff': 1000 }), [], {}, { ledger: a.ledger });
  assert.equal(b.tokens.primitive.color.c100.$value.hex, '#ff00ff');
  assert.equal(b.tokens.primitive.color.c01.$value.hex, a.tokens.primitive.color.c01.$value.hex);
  // a fresh project of 100 values is padded to 3 digits, as before
  assert.ok(buildTokens(counted({ ...many, '#ff00ff': 1000 })).tokens.primitive.color.c001);
});

test('ledger (d): seeding from an earlier tokens.json keeps its names (renames of vd-names.json followed back)', () => {
  const old = buildTokens(counted({ '#101010': 5, '#fafafa': 3, '#3366cc80': 2 }, { [SH1]: 3, [SH2]: 1 }));
  const seeded = ledgerFromTokens(old.tokens);
  const b = buildTokens(counted({ '#101010': 1, '#fafafa': 9, '#3366cc80': 4, '#e0a030': 2 }, { [SH1]: 1, [SH2]: 5 }), [], {}, { ledger: seeded });
  assert.deepEqual(prims(b.tokens, 'color'), { ...prims(old.tokens, 'color'), c04: '#e0a030' });
  assert.deepEqual(prims(b.tokens, 'shadow'), prims(old.tokens, 'shadow'));
  // a primitive renamed by vd-names.json is seeded under its old name
  const names = { 'primitive.color.c02': 'primitive.color.paper' };
  const renamed = buildTokens(counted({ '#101010': 5, '#fafafa': 3, '#3366cc80': 2 }), [], names);
  const l = ledgerFromTokens(renamed.tokens, names);
  const c = buildTokens(counted({ '#101010': 1, '#fafafa': 9, '#3366cc80': 4 }), [], names, { ledger: l });
  assert.equal(c.tokens.primitive.color.paper.$value.hex, '#fafafa');
  assert.equal(c.tokens.primitive.color.c03.$value.hex, '#3366cc');
});

test('ledger (e): role tokens alias the stable names; tokenMap takes the same ledger', () => {
  const inv1 = counted({ '#101010': 5, '#fafafa': 3 });
  const a = buildTokens(inv1);
  const inv2 = counted({ '#101010': 2, '#fafafa': 8 });
  const b = buildTokens(inv2, [], {}, { ledger: a.ledger });
  assert.equal(b.tokens.role['k101010-bg'].$value, '{primitive.color.c01}');
  assert.equal(b.tokens.role['kfafafa-bg'].$value, '{primitive.color.c02}');
  const tm = tokenMap(inv2, b.tokens, [], {}, { ledger: a.ledger });
  assert.ok(Object.values(tm.s1).some((m) => m.bg === 'role.kfafafa-bg'));
  assert.throws(() => tokenMap(inv2, b.tokens, []), /tokens do not come from/);
});
