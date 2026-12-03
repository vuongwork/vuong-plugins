// plan 14 Task 9: ds of an app that uses the shared design system (hub): merged tokens.json with src, hub values win
// through normalisation entries, near values ask with the hub value first, primitive names from the hub / app ledgers.
// Pure parts always run; the ds run on app1.html needs the browser (VD_PLAYWRIGHT_FROM).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalize } from '../core/normalize.mjs';
import { buildTokens, tokenMap, parseShadow } from '../core/tokens.mjs';
import { applyNorm } from '../core/apply-norm.mjs';
import { sharedDesign } from '../core/ds.mjs';
import { renderDsReport } from '../core/ds-report.mjs';
import { emptyLedger, issueNames } from '../core/names-ledger.mjs';
import { CHOICES_FILE, openItems, valueSig, choiceRecord, writeChoices, readChoices } from '../core/hub-choices.mjs';
import { main as sharedMain } from '../core/shared.mjs';
import { compareHub } from '../core/hub-compare.mjs';

const VD = 'vuong-design';
const tmps = [];
let seq = 0;
const use = (cat, prop, value, role, o = {}) => ({
  screen: o.screen ?? 's1', node: o.node ?? `0.${seq++}`, cat, prop, value, raw: typeof value === 'number' ? `${value}px` : String(value),
  role: `${cat}|${prop}|${role}`, ...o,
});
const inv = (uses) => ({ uses, vars: {} });
const col = (hex) => ({ $type: 'color', $value: { colorSpace: 'srgb', components: [0, 0, 0], hex } });
const roleTok = (alias, ext = {}) => ({ $type: 'color', $value: `{${alias}}`, $extensions: { [VD]: ext } });
const hubOf = (tokens, names = null) => ({ dir: '/x/hub', exists: true, decl: { version: 1 }, tokens, names, components: {}, apps: [], lock: null, figmaState: null });
const EMPTY_HUB = { dir: '/x/hub', exists: false, decl: null, tokens: null, names: null, components: {}, apps: [], lock: null, figmaState: null };
const leaves = (o, p = [], out = []) => {
  for (const [k, v] of Object.entries(o || {})) {
    if (k.startsWith('$')) continue;
    if (v && typeof v === 'object' && '$value' in v) out.push([[...p, k].join('.'), v]); else leaves(v, [...p, k], out);
  }
  return out;
};
const at = (tokens, path) => path.split('.').reduce((g, s) => g && g[s], tokens);
const srcOf = (tokens, path) => at(tokens, path).$extensions[VD].src;

// app: #ff0000 x3 (unnamed role div.x), #1a73e8 x2 (--color-primary), padding 16 x2
function appUses() {
  seq = 0;
  return [
    use('color', 'bg', '#ff0000', 'div.x|div.p'), use('color', 'bg', '#ff0000', 'div.x|div.p'), use('color', 'bg', '#ff0000', 'div.x|div.p'),
    use('color', 'bg', '#1a73e8', 'a.btn|div.p', { token: '--color-primary' }), use('color', 'bg', '#1a73e8', 'a.btn|div.p', { token: '--color-primary' }),
    use('space', 'paddingT', 16, 'div.card|div.p'), use('space', 'paddingT', 16, 'div.card|div.p'),
  ];
}
function design(uses, hub, { choices = {}, ledger = null, themes = {}, figma = false, names = {}, answers = {} } = {}) {
  const I = inv(uses);
  const n = normalize(I, { version: 1, answers }, { hub: { colors: [] } });
  const s = sharedDesign(I, n.entries, { names, ledger, app: 'A2', hub, choices, themes, figma, questions: n.questions });
  const built = buildTokens(I, s.entries, names, s.tokOpts);
  return { I, n, s, built };
}

test('mergedTokens: shared and private tokens with src; private primitive path primitive.A2.color.c01', () => {
  const hub = hubOf({
    primitive: { color: { c01: col('#1a73e8') } },
    role: { 'color-primary': roleTok('primitive.color.c01', { var: '--color-primary', themes: { Dark: '#8ab4f8' }, src: 'shared' }) },
    component: {},
  });
  const { I, s, built } = design(appUses(), hub);
  const T = built.tokens;
  // the hub colour keeps its hub name; the app's own colour is private under primitive.A2 with its app number
  assert.equal(at(T, 'primitive.color.c01').$value.hex, '#1a73e8');
  assert.equal(srcOf(T, 'primitive.color.c01'), 'shared');
  assert.equal(at(T, 'primitive.A2.color.c01').$value.hex, '#ff0000');
  assert.equal(srcOf(T, 'primitive.A2.color.c01'), 'A2');
  assert.equal(srcOf(T, 'primitive.A2.space.16'), 'A2');
  assert.equal(at(T, 'primitive.color.c02'), undefined);
  // a shared role keeps the hub path, aliases the hub primitive and takes the hub theme the app lacks (Review Focus 4)
  const r = at(T, 'role.color-primary');
  assert.equal(r.$value, '{primitive.color.c01}');
  assert.equal(r.$extensions[VD].src, 'shared');
  assert.deepEqual(r.$extensions[VD].themes, { Dark: '#8ab4f8' });
  // every token has src; a private role keeps its path
  for (const [p, t] of leaves(T)) assert.ok(['shared', 'A2'].includes(t.$extensions[VD].src), p);
  const priv = leaves(T.role).filter(([, t]) => t.$extensions[VD].src === 'A2');
  assert.deepEqual(priv.map(([, t]) => t.$value).sort(), ['{primitive.A2.color.c01}', '{primitive.A2.space.16}']);
  // the css layer and the token map follow the merged names; tokenMap rebuilds the same tokens
  assert.match(built.css, /--a2-color-c01: #ff0000;/);
  assert.match(built.css, /--role-color-primary: var\(--color-c01\);/);
  const m = tokenMap(I, T, s.entries, {}, s.tokOpts);
  const privColor = `role.${priv.find(([, t]) => t.$value === '{primitive.A2.color.c01}')[0]}`;
  assert.ok(Object.values(m.s1).some((n) => n.bg === privColor), JSON.stringify(m));
  assert.ok(Object.values(m.s1).some((n) => n.bg === 'role.color-primary'));
  // a choice 'private' for the Same colour keeps it private
  const id = 'primitive:color:#1a73e8';
  const { built: b2 } = design(appUses(), hub, { choices: { [id]: { value: '#1a73e8', hub: '#1a73e8', choice: 'private' } } });
  assert.equal(at(b2.tokens, 'primitive.A2.color.c02').$value.hex, '#1a73e8');
  assert.equal(srcOf(b2.tokens, 'primitive.A2.color.c02'), 'A2');
  // without the shared option buildTokens is the 0.11.1 output (no src)
  const plain = buildTokens(I, s.entries);
  for (const [p, t] of leaves(plain.tokens)) assert.equal(t.$extensions[VD].src, undefined, p);
});

test('hub entries: an app colour #1A73E8 with the hub at #1565C0 (choice shared) gives an answered entry to #1565c0 with source hub', () => {
  const hub = hubOf({
    primitive: { color: { c01: col('#1a73e8'), c02: col('#1565c0') } },
    role: { 'color-primary': roleTok('primitive.color.c02', { var: '--color-primary', src: 'shared' }) },
    component: {},
  });
  // the app chose shared when the hub was still #1a73e8 (another app then changed the shared colour)
  const choices = { 'role:role.color-primary': { value: '#1a73e8', hub: '#1a73e8', choice: 'shared' } };
  const { s, built } = design(appUses(), hub, { choices });
  const hubE = s.entries.filter((e) => e.source === 'hub');
  assert.equal(hubE.length, 1);
  assert.deepEqual([hubE[0].status, hubE[0].from, hubE[0].to, hubE[0].source, hubE[0].cat, hubE[0].prop], ['answered', '#1a73e8', '#1565c0', 'hub', 'color', 'bg']);
  assert.equal(hubE[0].nodes.length, 2);
  assert.deepEqual(s.pending, []);
  // the app now uses the hub value: the role is shared and aliases the hub's c02
  assert.equal(at(built.tokens, 'role.color-primary').$value, '{primitive.color.c02}');
  assert.equal(srcOf(built.tokens, 'primitive.color.c02'), 'shared');
  assert.equal(at(built.tokens, 'primitive.color.c01'), undefined);
  // design-system.html names the source
  const html = renderDsReport({ tokens: built.tokens, entries: s.entries, questions: [], title: 't', generated: 'x' });
  assert.match(html, /shared design system/);
  // a Different item with no record keeps the app value, no entry, no error
  const { s: s2, built: b2 } = design(appUses(), hub);
  assert.equal(s2.entries.filter((e) => e.source === 'hub').length, 0);
  // (the primitive #1a73e8 is still Same with the hub's c01; the role keeps the app value, private)
  assert.equal(srcOf(b2.tokens, 'primitive.color.c01'), 'shared');
  assert.equal(srcOf(b2.tokens, 'role.color-primary'), 'A2');
  assert.equal(at(b2.tokens, 'role.color-primary').$value, '{primitive.color.c01}');
  // a Figma-source app: the hub value is not applied to its nodes; it is listed as not applied yet
  const { s: s3 } = design(appUses(), hub, { choices, figma: true });
  assert.equal(s3.entries.filter((e) => e.source === 'hub').length, 0);
  assert.deepEqual(s3.pending.map((p) => [p.item, p.from, p.to]), [['role:role.color-primary', '#1a73e8', '#1565c0']]);
  const html3 = renderDsReport({ tokens: {}, entries: s3.entries, questions: [], title: 't', generated: 'x', hubPending: s3.pending });
  assert.match(html3, /not applied yet/);
});

test('near value: #1A73E9 asks with #1a73e8 (hub) recommended', () => {
  seq = 0;
  const uses = [use('color', 'bg', '#1a73e9', 'div.x|div.p'), use('color', 'bg', '#1a73e9', 'div.x|div.p')];
  const r = normalize(inv(uses), { version: 1, answers: {} }, { hub: { colors: ['#1a73e8'] } });
  const q = r.questions.find((x) => x.code === 'HUB_NEAR');
  assert.ok(q, JSON.stringify(r.questions));
  assert.equal(q.key, 'hub|color|#1a73e9|#1a73e8');
  assert.equal(q.options[0], '#1a73e8');
  assert.equal(q.default, '#1a73e8');
  assert.equal(q.recommended, '#1a73e8');
  assert.match(q.text, /shared design system/);
  assert.deepEqual(r.entries.map((e) => [e.code, e.status, e.from, e.to]), [['HUB_NEAR', 'ask', '#1a73e9', '#1a73e9']]);
  const a = normalize(inv(uses), { version: 1, answers: { 'hub|color|#1a73e9|#1a73e8': '#1a73e8' } }, { hub: { colors: ['#1a73e8'] } });
  assert.deepEqual(a.entries.map((e) => [e.code, e.status, e.to]), [['HUB_NEAR', 'answered', '#1a73e8']]);
  // a far colour and a project without a hub ask nothing
  assert.equal(normalize(inv(uses), { version: 1, answers: {} }, { hub: { colors: ['#00ff00'] } }).questions.length, 0);
  assert.deepEqual(normalize(inv(uses), { version: 1, answers: {} }), normalize(inv(uses)));
  assert.equal(normalize(inv(uses)).questions.length, 0);
});

test('a shared primitive takes the hub ledger name; a private one keeps its app ledger number under primitive.A2.color', () => {
  // hub: #1a73e8 is the hub's c07 (issued by A1); app ledger: #1a73e8 = 1, #ff0000 = 3
  const hubLedger = issueNames(emptyLedger(), 'color', ['#aaaaaa', '#bbbbbb', '#cccccc', '#dddddd', '#eeeeee', '#111111', '#1a73e8'], { by: 'A1', at: '2026-12-01' }).ledger;
  const hub = hubOf({ primitive: { color: { c07: col('#1a73e8') } }, role: {}, component: {} }, hubLedger);
  let app = issueNames(emptyLedger(), 'color', ['#1a73e8', '#00aa66', '#ff0000']).ledger;
  const { built } = design(appUses(), hub, { ledger: app });
  assert.equal(at(built.tokens, 'primitive.color.c07').$value.hex, '#1a73e8');
  assert.equal(at(built.tokens, 'primitive.A2.color.c03').$value.hex, '#ff0000');
  assert.deepEqual(Object.keys(built.tokens.primitive.A2.color), ['c03']);
  // the app ledger stays the 0.11.1 one (no meta), numbers unchanged
  assert.equal(built.ledger.meta, undefined);
  assert.deepEqual(built.ledger.color, { '#1a73e8': 1, '#00aa66': 2, '#ff0000': 3 });
  app = built.ledger;
  // the first app (no hub folder yet): every primitive private
  const { built: b0 } = design(appUses(), EMPTY_HUB, { ledger: app });
  assert.deepEqual(Object.keys(b0.tokens.primitive), ['A2']);
  assert.equal(at(b0.tokens, 'primitive.A2.color.c01').$value.hex, '#1a73e8');
});

// ---- fix round 1 ----------------------------------------------------------------------------------------------------

const hubBuilt = (uses) => hubOf(buildTokens(inv(uses)).tokens);
// the compare item of the app tokens built from `uses` (no hub entries), and a saved `shared` record made when it was Same
const itemOf = (uses, hub, id, themes = {}) => compareHub({ app: 'A2', tokens: buildTokens(inv(uses)).tokens, components: [], themes }, hub).items.find((i) => i.id === id);

test('I1: hub edit-shared changes only the Dark value of role.color-primary: the app (choice shared) keeps it shared with the hub Dark value', () => {
  const themes = { Dark: { '--color-primary': '#8ab4f8' } };
  const choices = { 'role:role.color-primary': { value: '#1a73e8', hub: '#1a73e8', choice: 'shared' } };
  const hub = hubOf({
    primitive: { color: { c01: col('#1a73e8') } },
    role: { 'color-primary': roleTok('primitive.color.c01', { var: '--color-primary', themes: { Dark: '#99ccff' }, src: 'shared' }) },
    component: {},
  });
  const { s, built } = design(appUses(), hub, { choices, themes });
  const r = at(built.tokens, 'role.color-primary');
  assert.equal(r.$extensions[VD].src, 'shared');
  assert.equal(r.$value, '{primitive.color.c01}');
  assert.deepEqual(r.$extensions[VD].themes, { Dark: '#99ccff' });
  assert.deepEqual(s.pending, []);
  // the base value changed in the hub too: the hub entry fixes the base, the theme still differs: still shared
  const hub2 = hubOf({
    primitive: { color: { c01: col('#1a73e8'), c02: col('#1565c0') } },
    role: { 'color-primary': roleTok('primitive.color.c02', { var: '--color-primary', themes: { Dark: '#99ccff' }, src: 'shared' }) },
    component: {},
  });
  const { s: s2, built: b2 } = design(appUses(), hub2, { choices, themes });
  assert.equal(s2.entries.filter((e) => e.source === 'hub').length, 1);
  const r2 = at(b2.tokens, 'role.color-primary');
  assert.deepEqual([r2.$extensions[VD].src, r2.$value, r2.$extensions[VD].themes], ['shared', '{primitive.color.c02}', { Dark: '#99ccff' }]);
});

test('I2: hub wins only when the app value is unchanged since the choice and the hub changed', () => {
  seq = 0;
  const ink = (v) => [use('color', 'color', v, 'p.t|div.p', { token: '--ink' }), use('color', 'color', v, 'p.t|div.p', { token: '--ink' })];
  const hub = hubOf({ primitive: { color: { c01: col('#222222') } }, role: { ink: roleTok('primitive.color.c01', { var: '--ink', src: 'shared' }) }, component: {} });
  const choices = { 'role:role.ink': { value: '#222222', hub: '#222222', choice: 'shared' } };
  // (b) the app changed its own value #222222 -> #333333: app value kept, the item is open again
  const { s, built } = design(ink('#333333'), hub, { choices });
  assert.equal(s.entries.filter((e) => e.source === 'hub').length, 0);
  assert.equal(srcOf(built.tokens, 'role.ink'), 'A2');
  assert.equal(at(built.tokens, at(built.tokens, 'role.ink').$value.slice(1, -1)).$value.hex, '#333333');
  assert.ok(openItems(s.items, choices).some((i) => i.id === 'role:role.ink'));
  // (a) app unchanged (#222222), hub changed to #111111: the hub value applies
  const hubB = hubOf({ primitive: { color: { c01: col('#111111') } }, role: { ink: roleTok('primitive.color.c01', { var: '--ink', src: 'shared' }) }, component: {} });
  const { s: sa, built: ba } = design(ink('#222222'), hubB, { choices });
  assert.deepEqual(sa.entries.filter((e) => e.source === 'hub').map((e) => [e.from, e.to]), [['#222222', '#111111']]);
  assert.equal(srcOf(ba.tokens, 'role.ink'), 'shared');
});

test('I3: a typography role and a shadow role changed in the hub: the merged token takes the hub value (shared)', () => {
  seq = 0;
  const tp = (size) => ({ family: 'Inter', size, weight: 500, style: 'normal', lineHeight: 24, letterSpacing: 0, transform: 'none' });
  const sh = (v) => v;
  const mk = (size, shadow) => [
    use('type', 'text', tp(size), 'p.title|div.card', { run: 0, node: '0.1' }), use('type', 'text', tp(size), 'p.title|div.card', { run: 0, node: '0.2' }),
    use('shadow', 'shadow', sh(shadow), 'div.card|div.in', { node: '0.3' }), use('shadow', 'shadow', sh(shadow), 'div.card|div.in', { node: '0.4' }),
  ];
  const APP = mk(16, '0px 1px 2px 0px rgba(0, 0, 0, 0.1)'), HUB = mk(18, '0px 2px 4px 0px rgba(0, 0, 0, 0.2)');
  const hub = hubBuilt(HUB);
  const appT = buildTokens(inv(APP)).tokens;
  const roleIds = leaves(appT.role).map(([p]) => `role:role.${p}`);
  assert.equal(roleIds.length, 2);
  const choices = {};
  for (const id of roleIds) { const it = itemOf(APP, hubOf(appT), id); choices[id] = { value: valueSig(it), hub: it.hub, choice: 'shared' }; }
  const { I, s, built } = design(APP, hub, { choices });
  assert.deepEqual(s.pending, []);
  for (const id of roleIds) {
    const p = id.slice(5), t = at(built.tokens, p), h = at(hub.tokens, p);
    assert.equal(t.$extensions[VD].src, 'shared', p);
    assert.equal(t.$value, h.$value, p);
    const target = at(built.tokens, t.$value.slice(1, -1));
    assert.ok(target && target.$extensions[VD].src === 'shared', `${p} -> ${t.$value}`);
  }
  assert.ok(at(built.tokens, 'primitive.font.size.18'));
  // the css and the token map follow; a compare of the merged tokens with the hub finds both roles Same
  for (const id of roleIds) assert.match(built.css, new RegExp(`--role-${id.slice(10)}: var\\(--(typography-t18-500|shadow-s01)\\);`));
  tokenMap(I, built.tokens, s.entries, {}, s.tokOpts);
  const after = compareHub({ app: 'A2', tokens: built.tokens, components: [] }, hub).items;
  for (const id of roleIds) assert.equal(after.find((i) => i.id === id).group, 'same', id);
});

// ---- Task 12 (spec §13, user 2026-12-03): typography and shadow hub values reach spec-norm, verify and design data ----

const tpv = (o = {}) => ({ family: 'Georgia', size: 16, weight: 500, style: 'normal', lineHeight: 24, letterSpacing: 0, transform: 'none', ...o });
const SH_APP = 'rgba(0, 0, 0, 0.1) 0px 1px 2px 0px', SH_HUB = 'rgba(0, 0, 0, 0.2) 0px 2px 4px 0px';
function t12Uses(type, shadow) {
  seq = 0;
  return [
    use('type', 'text', type, 'p.title|div.card', { run: 0, node: '0.1' }), use('type', 'text', type, 'p.title|div.card', { run: 0, node: '0.2' }),
    use('shadow', 'shadow', shadow, 'div.card|div.in', { node: '0.3' }), use('shadow', 'shadow', shadow, 'div.card|div.in', { node: '0.4' }),
  ];
}
// the modelled spec of screen s1 for t12Uses (two HUG texts, two cards with a shadow)
const t12Spec = (type, shadow) => {
  const txt = (id) => ({ id, t: 'T', sz: ['HUG', 'HUG'], w: 40, h: type.lineHeight, runs: [{ t: 'Hi' }],
    font: { ff: type.family, fs: `${type.size}px`, fw: type.weight, fst: type.style, ...(type.transform !== 'none' ? { tt: type.transform } : {}), lh: type.lineHeight, ...(type.letterSpacing ? { ls: `${type.letterSpacing}px` } : { ls: 'normal' }), c: 'rgb(0, 0, 0)' } });
  return { id: '0', t: 'F', sz: ['FIXED', 'FIXED'], w: 300, h: 400, kids: [txt('0.1'), txt('0.2'), { id: '0.3', t: 'F', paint: { shadow } }, { id: '0.4', t: 'F', paint: { shadow } }] };
};
// the saved `shared` record of every role of the app, made when the hub still had the app's values
const t12Choices = (APP) => {
  const appT = buildTokens(inv(APP)).tokens, ch = {};
  for (const [p] of leaves(appT.role)) { const id = `role:role.${p}`; const it = itemOf(APP, hubOf(appT), id); ch[id] = { value: valueSig(it), hub: it.hub, choice: 'shared' }; }
  return ch;
};
// the value of a token path, aliases followed
const deref = (T, p) => { let t = at(T, p); for (let i = 0; i < 8 && t && typeof t.$value === 'string' && /^\{.+\}$/.test(t.$value); i++) t = at(T, t.$value.slice(1, -1)); return t; };
// every binding of the token map agrees with the node value of the target spec (what Figma builds and design data names)
function bindsAgree(I, built, s, spec) {
  const m = tokenMap(I, built.tokens, s.entries, {}, s.tokOpts);
  const nodes = new Map(); const w = (n) => { nodes.set(n.id, n); (n.kids || []).forEach(w); }; w(spec);
  let checked = 0;
  for (const [node, props] of Object.entries(m.s1 || {})) {
    const n = nodes.get(node);
    for (const [prop, path] of Object.entries(props)) {
      const t = deref(built.tokens, path);
      if (prop === 'type') {
        const v = t.$value, part = (a) => deref(built.tokens, a.slice(1, -1)).$value;
        assert.equal(n.font.ff, part(v.fontFamily), `${node} family`);
        assert.equal(parseFloat(n.font.fs), part(v.fontSize).value, `${node} size`);
        assert.equal(Number(n.font.fw), part(v.fontWeight), `${node} weight`);
        assert.equal(Number(n.font.lh), t.$extensions[VD].lineHeightPx, `${node} line height`);
        assert.equal(n.font.ls === 'normal' ? 0 : parseFloat(n.font.ls), part(v.letterSpacing).value, `${node} letter spacing`);
        assert.equal(n.font.fst || 'normal', t.$extensions[VD].fontStyle || 'normal', `${node} font style`);
        assert.equal(n.font.tt || 'none', t.$extensions[VD].textTransform || 'none', `${node} text transform`);
        checked++;
      } else if (prop === 'shadow') {
        assert.deepEqual(parseShadow(n.paint.shadow), t.$value, `${node} shadow`);
        checked++;
      }
    }
  }
  return checked;
}

test('hub typography win: spec-norm node, verify and design-data carry the hub size / weight / family / line height (entries, applyNorm, tokens)', () => {
  const APP = t12Uses(tpv(), SH_APP);
  const hub = hubBuilt(t12Uses(tpv({ family: 'Arial', size: 18, weight: 700, lineHeight: 26, letterSpacing: 0.5 }), SH_APP));
  const choices = t12Choices(APP);
  const { I, s, built } = design(APP, hub, { choices });
  assert.deepEqual(s.pending, []);
  // the hub value goes through normalisation entries, one per changed field, source hub; no alias-only override
  const hubE = s.entries.filter((e) => e.source === 'hub').map((e) => [e.cat, e.prop, e.from, e.to, e.nodes.length, e.status]).sort();
  assert.deepEqual(hubE, [
    ['type', 'fontFamily', 'Georgia', 'Arial', 2, 'answered'], ['type', 'fontSize', 16, 18, 2, 'answered'], ['type', 'fontWeight', 500, 700, 2, 'answered'],
    ['type', 'letterSpacing', 0, 0.5, 2, 'answered'], ['type', 'lineHeight', 24, 26, 2, 'answered'],
  ]);
  assert.equal(s.tokOpts.shared.values, undefined);
  // spec-norm: the text nodes carry the hub values
  const { spec, applied } = applyNorm(t12Spec(tpv(), SH_APP), s.entries, 's1');
  for (const id of ['0.1', '0.2']) {
    const f = spec.kids.find((k) => k.id === id).font;
    assert.deepEqual([f.ff, f.fs, f.fw, f.lh, f.ls, f.remeasure], ['Arial', '18px', 700, 26, '0.5px', true], id);
  }
  assert.equal(applied.filter((a) => a.cat === 'type').length, 10);
  // the merged role is shared and equal to the hub's; every binding agrees with the node values
  const role = leaves(built.tokens.role).find(([, t]) => t.$type === 'typography')[0];
  assert.equal(srcOf(built.tokens, `role.${role}`), 'shared');
  assert.equal(at(built.tokens, `role.${role}`).$value, at(hub.tokens, `role.${role}`).$value);
  assert.equal(compareHub({ app: 'A2', tokens: built.tokens, components: [] }, hub).items.find((i) => i.id === `role:role.${role}`).group, 'same');
  assert.equal(bindsAgree(I, built, s, spec), 4); // two texts, two cards
  // a Figma-source app still gets the win as not applied (spec §15.3)
  const f = design(APP, hub, { choices, figma: true });
  assert.deepEqual(f.s.pending.map((p) => [p.item, p.reason]), [[`role:role.${role}`, 'figma-source']]);
  assert.equal(f.s.entries.filter((e) => e.source === 'hub').length, 0);
});

test('hub shadow win: spec-norm node and design-data carry the hub shadow', () => {
  const APP = t12Uses(tpv(), SH_APP);
  const hub = hubBuilt(t12Uses(tpv(), SH_HUB));
  const { I, s, built } = design(APP, hub, { choices: t12Choices(APP) });
  assert.deepEqual(s.pending, []);
  assert.deepEqual(s.entries.filter((e) => e.source === 'hub').map((e) => [e.cat, e.prop, e.from, e.to, e.nodes.length]), [['shadow', 'shadow', SH_APP, SH_HUB, 2]]);
  assert.equal(s.tokOpts.shared.values, undefined);
  const { spec } = applyNorm(t12Spec(tpv(), SH_APP), s.entries, 's1');
  for (const id of ['0.3', '0.4']) assert.equal(spec.kids.find((k) => k.id === id).paint.shadow, SH_HUB, id);
  const role = leaves(built.tokens.role).find(([, t]) => t.$type === 'shadow')[0];
  assert.equal(srcOf(built.tokens, `role.${role}`), 'shared');
  assert.equal(at(built.tokens, `role.${role}`).$value, '{primitive.shadow.s01}');
  assert.deepEqual(at(built.tokens, 'primitive.shadow.s01').$value, at(hub.tokens, 'primitive.shadow.s01').$value);
  assert.equal(srcOf(built.tokens, 'primitive.shadow.s01'), 'shared');
  assert.equal(at(built.tokens, 'primitive.A2.shadow'), undefined);
  assert.equal(bindsAgree(I, built, s, spec), 4); // two texts, two cards
});

test('fix C1: a hub shadow with alpha 0.1 / 0.15 is written with that alpha (no 8-bit hex step); the role aliases the hub primitive', () => {
  for (const hubCss of ['rgba(0, 0, 0, 0.1) 0px 2px 4px 0px', 'rgba(15, 23, 42, 0.15) 0px 4px 8px 0px']) {
    const APP = t12Uses(tpv(), 'rgba(0, 0, 0, 0.3) 0px 1px 2px 0px');
    const hub = hubBuilt(t12Uses(tpv(), hubCss));
    const { s, built } = design(APP, hub, { choices: t12Choices(APP) });
    assert.deepEqual(s.entries.filter((e) => e.source === 'hub').map((e) => e.to), [hubCss], hubCss);
    const role = leaves(built.tokens.role).find(([, t]) => t.$type === 'shadow')[0];
    assert.equal(at(built.tokens, `role.${role}`).$value, '{primitive.shadow.s01}', hubCss);
    assert.equal(at(built.tokens, 'primitive.A2.shadow'), undefined, hubCss);
    assert.deepEqual(parseShadow(s.entries.find((e) => e.source === 'hub').to), at(hub.tokens, 'primitive.shadow.s01').$value, hubCss);
  }
});

test('hub typography win with italic / uppercase: spec-norm node, verify and design-data carry the hub font style and text transform (entries, applyNorm, tokens)', () => {
  const APP = t12Uses(tpv(), SH_APP);
  const hub = hubBuilt(t12Uses(tpv({ size: 18, style: 'italic', transform: 'uppercase' }), SH_APP));
  const { I, s, built } = design(APP, hub, { choices: t12Choices(APP) });
  const role = leaves(built.tokens.role).find(([, t]) => t.$type === 'typography')[0];
  // review I1 (user 2026-12-03 "áp luôn"): applied like family, size and weight; nothing kept back as not applied
  assert.deepEqual(s.pending, []);
  assert.deepEqual(s.entries.filter((e) => e.source === 'hub').map((e) => [e.prop, e.from, e.to, e.nodes.length]).sort(),
    [['fontSize', 16, 18, 2], ['fontStyle', 'normal', 'italic', 2], ['textTransform', 'none', 'uppercase', 2]]);
  const { spec } = applyNorm(t12Spec(tpv(), SH_APP), s.entries, 's1');
  for (const id of ['0.1', '0.2']) {
    const f = spec.kids.find((k) => k.id === id).font;
    assert.deepEqual([f.fst, f.tt, f.fs, f.remeasure], ['italic', 'uppercase', '18px', true], id);
  }
  assert.equal(srcOf(built.tokens, `role.${role}`), 'shared');
  assert.equal(at(built.tokens, `role.${role}`).$value, at(hub.tokens, `role.${role}`).$value);
  const tp = deref(built.tokens, `role.${role}`).$extensions[VD];
  assert.deepEqual([tp.fontStyle, tp.textTransform], ['italic', 'uppercase']);
  assert.equal(compareHub({ app: 'A2', tokens: built.tokens, components: [] }, hub).items.find((i) => i.id === `role:role.${role}`).group, 'same');
  assert.equal(s.tokOpts.shared.values, undefined);
  assert.equal(bindsAgree(I, built, s, spec), 4);
  // the way back: an app that is italic / uppercase follows a hub that is normal / none
  const APP2 = t12Uses(tpv({ style: 'italic', transform: 'uppercase' }), SH_APP);
  const hub2 = hubBuilt(t12Uses(tpv({ size: 18 }), SH_APP));
  const r2 = design(APP2, hub2, { choices: t12Choices(APP2) });
  assert.deepEqual(r2.s.pending, []);
  assert.deepEqual(r2.s.entries.filter((e) => e.source === 'hub').map((e) => [e.prop, e.from, e.to]).sort(),
    [['fontSize', 16, 18], ['fontStyle', 'italic', 'normal'], ['textTransform', 'uppercase', 'none']]);
});

test('I4: hubEntries retargets entries of COLOR_NEAR and GRID4, takes nodes out of an ask entry, handles a number role', () => {
  // role div.x: #1a73e8 x3 and #1f78ee (ΔE 1.92: COLOR_NEAR in the same role) answered into #1a73e8; padding 16 and 14
  // (no majority: GRID4) answered to 16. The hub changed the role colour to #1565c0 and the padding to 20.
  seq = 0;
  const uses = [
    use('color', 'bg', '#1a73e8', 'div.x|div.p'), use('color', 'bg', '#1a73e8', 'div.x|div.p'), use('color', 'bg', '#1a73e8', 'div.x|div.p'),
    use('color', 'bg', '#1f78ee', 'div.x|div.p'),
    use('space', 'paddingT', 16, 'div.card|div.p'), use('space', 'paddingT', 14, 'div.card|div.p'),
  ];
  const answers = { 'color|#1f78ee|#1a73e8': '#1a73e8', 'project.grid4': 'ask-each', 'grid4|space|14': 16 };
  const base = buildTokens(inv(uses), normalize(inv(uses), { version: 1, answers }).entries).tokens;
  const [cRole, sRole] = ['#1a73e8', 16].map((v) => leaves(base.role).find(([, t]) => {
    const tg = at(base, t.$value.slice(1, -1)).$value; return typeof v === 'number' ? tg.value === v : tg.hex === v;
  })[0]);
  const hub = hubOf({
    primitive: { color: { c01: col('#1565c0') }, space: { 20: { $type: 'dimension', $value: { value: 20, unit: 'px' } } } },
    role: { [cRole]: roleTok('primitive.color.c01', {}), [sRole]: { $type: 'dimension', $value: '{primitive.space.20}', $extensions: { [VD]: {} } } },
    component: {},
  });
  const choices = { [`role:role.${cRole}`]: { value: '#1a73e8', hub: '#1a73e8', choice: 'shared' }, [`role:role.${sRole}`]: { value: '16', hub: '16', choice: 'shared' } };
  const { s, built } = design(uses, hub, { choices, answers });
  const near = s.entries.find((e) => e.code === 'COLOR_NEAR');
  assert.deepEqual([near.status, near.from, near.to, near.source], ['answered', '#1f78ee', '#1565c0', 'hub']);
  const grid = s.entries.find((e) => e.code === 'GRID4');
  assert.deepEqual([grid.from, grid.to, grid.source], [14, 20, 'hub']);
  const hubE = s.entries.filter((e) => e.code === 'HUB').map((e) => [e.cat, e.from, e.to, e.nodes.length]).sort();
  assert.deepEqual(hubE, [['color', '#1a73e8', '#1565c0', 3], ['space', 16, 20, 1]]);
  // the answered questions no longer show a target that disagrees with their entries
  const qn = s.questions.find((q) => q.key === 'color|#1f78ee|#1a73e8'), qg = s.questions.find((q) => q.key === 'grid4|space|14');
  assert.equal(qn.hub, '#1565c0');
  assert.equal(qg.hub, 20);
  const html = renderDsReport({ tokens: built.tokens, entries: s.entries, questions: s.questions, title: 't', generated: 'x' });
  assert.match(html, /color\|#1f78ee\|#1a73e8<\/code>: answered &quot;#1a73e8&quot;, then the shared design system applies #1565c0/);
  assert.equal(srcOf(built.tokens, `role.${cRole}`), 'shared');
  assert.equal(srcOf(built.tokens, `role.${sRole}`), 'shared');

  // an ask entry: #1a73e8 x3 in role div.x (the role value) is near the more frequent #1f78ee (x5, role div.y): asked;
  // the hub wins on role div.x, so its nodes leave the ask entry, the entry is dropped and its question is settled
  seq = 0;
  const u2 = [
    use('color', 'bg', '#1a73e8', 'div.x|div.p'), use('color', 'bg', '#1a73e8', 'div.x|div.p'), use('color', 'bg', '#1a73e8', 'div.x|div.p'),
    ...[0, 1, 2, 3, 4].map(() => use('color', 'bg', '#1f78ee', 'div.y|div.p')),
  ];
  const n2 = normalize(inv(u2), { version: 1, answers: {} });
  const ask = n2.entries.find((e) => e.status === 'ask');
  assert.ok(ask && ask.question === 'color|#1a73e8|#1f78ee', JSON.stringify(n2.entries));
  const t2 = buildTokens(inv(u2), n2.entries).tokens;
  const xRole = leaves(t2.role).find(([, t]) => at(t2, t.$value.slice(1, -1)).$value.hex === '#1a73e8')[0];
  const hub2 = hubOf({ primitive: { color: { c01: col('#1565c0') } }, role: { [xRole]: roleTok('primitive.color.c01', {}) }, component: {} });
  const { s: s2, built: b2 } = design(u2, hub2, { choices: { [`role:role.${xRole}`]: { value: '#1a73e8', hub: '#1a73e8', choice: 'shared' } } });
  assert.equal(s2.entries.filter((e) => e.status === 'ask').length, 0);
  assert.deepEqual(s2.entries.map((e) => [e.code, e.from, e.to, e.nodes.length]), [['HUB', '#1a73e8', '#1565c0', 3]]);
  const q2 = s2.questions.find((q) => q.key === 'color|#1a73e8|#1f78ee');
  assert.equal(q2.resolved, true);
  assert.equal(q2.answered, undefined);
  // token-map binds every node of the role (none is left out as asked)
  const m2 = tokenMap(inv(u2), b2.tokens, s2.entries, {}, s2.tokOpts);
  assert.equal(Object.values(m2.s1).filter((n) => n.bg === `role.${xRole}`).length, 3);
});

// ---- fix round 2: the hub win survives the shared step and a save of its record -------------------------------------

// ds (pure parts) -> files the shared step reads -> shared.mjs -> the page's record of every open item at its default
// (writeChoices, as the page saves) -> ds again
async function cycle(uses, hub, { themes = {}, themePage = null } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'vd-ds-cycle-'));
  tmps.push(root);
  const dir = join(root, 'app'), out = join(dir, 'ds'), hubDir = join(root, 'hub');
  mkdirSync(out, { recursive: true });
  mkdirSync(hubDir, { recursive: true });
  writeFileSync(join(hubDir, 'tokens.json'), JSON.stringify(hub.tokens));
  if (themePage) writeFileSync(join(dir, 'dark.html'), themePage);
  writeFileSync(join(dir, 'vd-project.json'), JSON.stringify({ version: 1, html: 'app.html', out: 'ds', components: false, shared: '../hub', app: 'A2', ...(themePage ? { themes: { Dark: 'dark.html' } } : {}) }));
  const cf = join(dir, CHOICES_FILE);
  const ds = (choices) => {
    const r = design(uses, hub, { choices, themes });
    writeFileSync(join(out, 'tokens.json'), JSON.stringify(r.built.tokens));
    writeFileSync(join(out, 'token-map.json'), JSON.stringify(tokenMap(r.I, r.built.tokens, r.s.entries, {}, r.s.tokOpts)));
    return r;
  };
  const step = async () => {
    const lines = [];
    assert.equal(await sharedMain(['--project', join(dir, 'vd-project.json')], { log: (x) => lines.push(x), err: (x) => lines.push(x) }), 0, lines.join('\n'));
    return JSON.parse(readFileSync(join(out, 'shared.json'), 'utf8'));
  };
  const save = (items) => {
    const c = readChoices(cf).choices;
    for (const it of openItems(items, c)) if (it.default !== undefined) c[it.id] = choiceRecord(it, it.default);
    writeChoices(cf, c);
  };
  return { ds, step, save, cf };
}

test('round 2: ds (hub wins) -> shared step -> page record saved -> ds again: the role stays shared at the hub value, not open', async () => {
  seq = 0;
  const ink = [use('color', 'color', '#222222', 'p.t|div.p', { token: '--ink' }), use('color', 'color', '#222222', 'p.t|div.p', { token: '--ink' })];
  const hub = hubOf({ primitive: { color: { c01: col('#111111') } }, role: { ink: roleTok('primitive.color.c01', { var: '--ink', src: 'shared' }) }, component: {} });
  const c = await cycle(ink, hub);
  writeChoices(c.cf, { 'role:role.ink': { value: '#222222', hub: '#222222', choice: 'shared' } });
  const r1 = c.ds(readChoices(c.cf));
  assert.equal(srcOf(r1.built.tokens, 'role.ink'), 'shared');
  assert.equal(r1.built.tokens.role.ink.$extensions[VD].appValue, '#222222');
  const sh1 = await c.step();
  const it1 = sh1.items.find((i) => i.id === 'role:role.ink');
  assert.deepEqual([it1.group, it1.app, it1.hub], ['same', '#222222', '#111111']);
  c.save(sh1.items);
  assert.deepEqual(readChoices(c.cf).choices['role:role.ink'], { value: '#222222', hub: '#111111', choice: 'shared', themes: {} });
  const r2 = c.ds(readChoices(c.cf));
  assert.equal(srcOf(r2.built.tokens, 'role.ink'), 'shared');
  assert.equal(r2.built.tokens.role.ink.$value, '{primitive.color.c01}');
  const sh2 = await c.step();
  assert.deepEqual([sh2.decide, sh2.confirm], [0, 0]);
  assert.ok(!openItems(sh2.items, readChoices(c.cf)).some((i) => i.id === 'role:role.ink'));
});

test('round 2: the theme-only win survives the same cycle and is not open on the review page', async () => {
  const themes = { Dark: { '--color-primary': '#8ab4f8' } };
  const hub = hubOf({
    primitive: { color: { c01: col('#1a73e8') } },
    role: { 'color-primary': roleTok('primitive.color.c01', { var: '--color-primary', themes: { Dark: '#99ccff' }, src: 'shared' }) },
    component: {},
  });
  const c = await cycle(appUses(), hub, { themes, themePage: '<style>:root { --color-primary: #8ab4f8; }</style>' });
  writeChoices(c.cf, { 'role:role.color-primary': { value: '#1a73e8', hub: '#1a73e8', choice: 'shared' } });
  const r1 = c.ds(readChoices(c.cf));
  const t1 = r1.built.tokens.role['color-primary'].$extensions[VD];
  assert.deepEqual([t1.src, t1.themes, t1.appThemes], ['shared', { Dark: '#99ccff' }, { Dark: '#8ab4f8' }]);
  const sh1 = await c.step();
  const it1 = sh1.items.find((i) => i.id === 'role:role.color-primary');
  assert.equal(it1.group, 'same');
  c.save(sh1.items);
  const r2 = c.ds(readChoices(c.cf));
  const t2 = r2.built.tokens.role['color-primary'].$extensions[VD];
  assert.deepEqual([t2.src, t2.themes], ['shared', { Dark: '#99ccff' }]);
  const sh2 = await c.step();
  assert.ok(!openItems(sh2.items, readChoices(c.cf)).some((i) => i.id === 'role:role.color-primary'));
});

test('Task 12: a typography and a shadow win survive ds -> shared step -> page record saved -> ds again (appValue kept)', async () => {
  const APP = t12Uses(tpv(), SH_APP);
  const hub = hubBuilt(t12Uses(tpv({ family: 'Arial', size: 18, weight: 700, lineHeight: 26 }), SH_HUB));
  const c = await cycle(APP, hub);
  const first = t12Choices(APP);
  writeChoices(c.cf, first);
  const r1 = c.ds(readChoices(c.cf));
  const ids = Object.keys(first).sort();
  assert.equal(ids.length, 2);
  for (const id of ids) {
    const t = at(r1.built.tokens, id.slice(5));
    assert.equal(t.$extensions[VD].src, 'shared', id);
    // the app's own value stays visible to the shared step
    assert.equal(t.$extensions[VD].appValue, first[id].value, id);
  }
  assert.ok(r1.s.entries.some((e) => e.source === 'hub' && e.cat === 'type'));
  assert.ok(r1.s.entries.some((e) => e.source === 'hub' && e.cat === 'shadow'));
  const sh1 = await c.step();
  for (const id of ids) assert.equal(sh1.items.find((i) => i.id === id).group, 'same', id);
  c.save(sh1.items);
  for (const id of ids) assert.equal(readChoices(c.cf).choices[id].value, first[id].value, id);
  const r2 = c.ds(readChoices(c.cf));
  for (const id of ids) {
    assert.equal(srcOf(r2.built.tokens, id.slice(5)), 'shared', id);
    assert.equal(at(r2.built.tokens, id.slice(5)).$value, at(hub.tokens, id.slice(5)).$value, id);
  }
  assert.deepEqual(r2.s.entries.filter((e) => e.source === 'hub').map((e) => e.prop).sort(), r1.s.entries.filter((e) => e.source === 'hub').map((e) => e.prop).sort());
  const sh2 = await c.step();
  assert.deepEqual([sh2.decide, sh2.confirm], [0, 0]);
  for (const id of ids) assert.ok(!openItems(sh2.items, readChoices(c.cf)).some((i) => i.id === id), id);
});

// ---- the ds run (browser) --------------------------------------------------------------------------------------------

const skipPw = process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';
let browser = null;
before(async () => { if (!skipPw) { const { launchBrowser } = await import('../core/browser.mjs'); browser = await launchBrowser(); } });
after(async () => { if (browser) await browser.close(); for (const d of tmps) rmSync(d, { recursive: true, force: true }); });

test('ds run with --shared on app1.html: tokens.json has src on every token; a second run writes the same bytes', { skip: skipPw }, async () => {
  const { main } = await import('../core/ds.mjs');
  const root = mkdtempSync(join(tmpdir(), 'vd-ds-shared-'));
  tmps.push(root);
  const dir = join(root, 'app1');
  mkdirSync(dir, { recursive: true });
  copyFileSync(new URL('./fixtures/ds-mini.html', import.meta.url), join(dir, 'app1.html'));
  writeFileSync(join(dir, 'vd-project.json'), JSON.stringify({ version: 1, html: 'app1.html', root: '.scr', out: 'ds', webFonts: false, shared: '../hub', app: 'A1' }));
  // the hub: the chip blue, and role ink at #111111 that this app chose to share when it was #222222
  const hubDir = join(root, 'hub');
  mkdirSync(hubDir, { recursive: true });
  writeFileSync(join(hubDir, 'vd-shared.json'), JSON.stringify({ version: 1 }));
  writeFileSync(join(hubDir, 'tokens.json'), JSON.stringify({
    primitive: { color: { c01: col('#1a73e8'), c02: col('#111111') } },
    role: { ink: roleTok('primitive.color.c02', { var: '--ink', src: 'shared' }) }, component: {},
  }));
  writeFileSync(join(dir, CHOICES_FILE), JSON.stringify({ v: 1, choices: { 'role:role.ink': { value: '#222222', hub: '#222222', choice: 'shared' } } }));
  const fonts = ['Inter', 'Georgia'];
  const fm = { available: fonts, substitute: (f) => (fonts.includes(String(f).trim().replace(/^["']|["']$/g, '')) ? f : 'Georgia') };
  const files = ['tokens.json', 'tokens.css', 'token-map.json', 'normalisation.json', 'questions.json', 'names.json'];
  const runOnce = async () => {
    const lines = [];
    const code = await main(['--project', join(dir, 'vd-project.json')], { fontMap: fm, browser, log: (m) => lines.push(String(m)), cwd: dir });
    assert.equal(code, 0, lines.join('\n'));
    return Object.fromEntries(files.map((f) => [f, readFileSync(join(dir, 'ds', f), 'utf8')]));
  };
  const a = await runOnce();
  const T = JSON.parse(a['tokens.json']);
  const all = leaves(T);
  assert.ok(all.length > 5);
  for (const [p, t] of all) assert.ok(['shared', 'A1'].includes(t.$extensions[VD].src), `${p}: ${t.$extensions[VD].src}`);
  assert.equal(srcOf(T, 'primitive.color.c01'), 'shared');
  assert.equal(srcOf(T, 'role.ink'), 'shared');
  assert.equal(T.role.ink.$value, '{primitive.color.c02}');
  const norm = JSON.parse(a['normalisation.json']);
  assert.ok(norm.entries.some((e) => e.source === 'hub' && e.from === '#222222' && e.to === '#111111'), a['normalisation.json']);
  assert.match(readFileSync(join(dir, 'ds', 'design-system.html'), 'utf8'), /shared design system/);
  const b = await runOnce();
  for (const f of files) assert.equal(b[f], a[f], f);
});

// ---- final review fixes ----------------------------------------------------------------------------------------------

test('final fix M8: a theme-only hub win is listed in design-system.html changes (mode, the app\'s own value -> the hub value)', () => {
  const themes = { Dark: { '--color-primary': '#8ab4f8' } };
  const choices = { 'role:role.color-primary': { value: '#1a73e8', hub: '#1a73e8', choice: 'shared' } };
  const hub = hubOf({
    primitive: { color: { c01: col('#1a73e8') } },
    role: { 'color-primary': roleTok('primitive.color.c01', { var: '--color-primary', themes: { Dark: '#99ccff' }, src: 'shared' }) },
    component: {},
  });
  const { s, built } = design(appUses(), hub, { choices, themes });
  assert.deepEqual(s.themeWins, [{ path: 'role.color-primary', mode: 'Dark', from: '#8ab4f8', to: '#99ccff' }]);
  const html = renderDsReport({ tokens: built.tokens, entries: s.entries, hubThemes: s.themeWins });
  assert.match(html, /theme value.* of the shared design system applied/);
  assert.match(html, /<code>role\.color-primary<\/code>[\s\S]*?Dark[\s\S]*?#8ab4f8 → #99ccff/);
  assert.match(html, /Source: shared design system/);
  // no hub win: nothing listed, the page as before
  const none = design(appUses(), hub, { choices: {}, themes });
  assert.deepEqual(none.s.themeWins, []);
  assert.doesNotMatch(renderDsReport({ tokens: none.built.tokens, entries: none.s.entries, hubThemes: none.s.themeWins }), /theme value/);
});

test('final fix M3: hubPending typography / shadow values are written readably, never [object Object]', () => {
  const html = renderDsReport({ tokens: {}, entries: [], hubPending: [
    { item: 'role:role.text-body', path: 'role.text-body', from: { fontFamily: 'Inter', fontSize: '14px', fontWeight: 400 }, to: '{"fontFamily":"Roboto","fontSize":"16px","fontWeight":500}', reason: 'figma-source' },
    { item: 'role:role.shadow-card', path: 'role.shadow-card', from: [{ offsetX: '0px', offsetY: '1px', blur: '2px', color: '#0000001a' }], to: '0 2px 4px #00000033', reason: 'figma-source' },
  ] });
  assert.doesNotMatch(html, /\[object Object\]/);
  assert.match(html, /fontFamily: Inter, fontSize: 14px, fontWeight: 400 → fontFamily: Roboto, fontSize: 16px, fontWeight: 500/);
  assert.match(html, /offsetX: 0px, offsetY: 1px, blur: 2px, color: #0000001a → 0 2px 4px #00000033/);
});

// ---- Task 12: the ds run with a typography and a shadow hub win (browser) ----------------------------------------------

// fix C1: an alpha that is not exact in 8 bits, read back by Chrome in verify layer 3
const SH_HUB15 = 'rgba(0, 0, 0, 0.15) 0px 2px 4px 0px';
const T12_HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>t12</title>
<style>
  :root { --ink: #222222; --title-family: Georgia; --title-size: 16px; --title-weight: 400; --title-lh: 24px; --shadow-card: 0px 1px 2px 0px rgba(0, 0, 0, 0.1); }
  body { margin: 0; font-family: Georgia, serif; color: var(--ink); }
  .scr { width: 300px; height: 400px; background: #ffffff; }
  .card { margin: 8px; padding: 12px; background: #eeeeee; box-shadow: var(--shadow-card); }
  .title { margin: 0; font-family: var(--title-family); font-size: var(--title-size); font-weight: var(--title-weight); line-height: var(--title-lh); }
</style></head><body>
<div class="scr"><div class="card"><p class="title">New orders</p></div></div>
<div class="scr"><div class="card"><p class="title">Next week</p></div></div>
</body></html>`;

// the ds run of T12_HTML whose typography and shadow roles the hub won; face = extra $extensions of the hub typography
// (fontStyle / textTransform, review I1)
async function t12DsRun(face = {}) {
  const { main } = await import('../core/ds.mjs');
  const { designData } = await import('../core/export.mjs');
  const { runIds } = await import('../core/ids.mjs');
  const { approve } = await import('../core/ids-ledger.mjs');
  const { varIndex } = await import('../core/token-vars.mjs');
  const root = mkdtempSync(join(tmpdir(), 'vd-ds-t12-'));
  tmps.push(root);
  const dir = join(root, 'app1'), hubDir = join(root, 'hub');
  mkdirSync(dir, { recursive: true });
  mkdirSync(hubDir, { recursive: true });
  writeFileSync(join(dir, 'app1.html'), T12_HTML);
  const base = { version: 1, html: 'app1.html', root: '.scr', webFonts: false };
  writeFileSync(join(dir, 'vd-plain.json'), JSON.stringify({ ...base, out: 'plain' }));
  writeFileSync(join(dir, 'vd-project.json'), JSON.stringify({ ...base, out: 'ds', shared: '../hub', app: 'A1' }));
  const fonts = ['Georgia', 'Arial'];
  const fm = { available: fonts, substitute: (f) => (fonts.includes(String(f).trim().replace(/^["']|["']$/g, '')) ? f : 'Georgia') };
  const run = async (pf) => {
    const lines = [];
    const code = await main(['--project', join(dir, pf)], { fontMap: fm, browser, log: (m) => lines.push(String(m)), cwd: dir });
    return { code, out: lines.join('\n') };
  };
  // the app alone: its tokens are what the hub held when the app chose `shared`
  const p0 = await run('vd-plain.json');
  assert.equal(p0.code, 0, p0.out);
  const plain = JSON.parse(readFileSync(join(dir, 'plain', 'tokens.json'), 'utf8'));
  const typeRole = leaves(plain.role).find(([, t]) => t.$type === 'typography')[0], shRole = leaves(plain.role).find(([, t]) => t.$type === 'shadow')[0];
  // another app changed both in the hub: Arial 18 / 700 / 26 px, letter spacing 0.5 px; a stronger shadow
  const H = JSON.parse(JSON.stringify(plain));
  const dim = (v) => ({ $type: 'dimension', $value: { value: v, unit: 'px' }, $extensions: { [VD]: {} } });
  H.primitive.font.family.arial = { $type: 'fontFamily', $value: 'Arial', $extensions: { [VD]: {} } };
  H.primitive.font.size['18'] = dim(18);
  H.primitive.font.weight['700'] = { $type: 'fontWeight', $value: 700, $extensions: { [VD]: {} } };
  H.primitive.font.lineHeight['26'] = dim(26);
  H.primitive.font.letterSpacing['0_5'] = dim(0.5);
  H.primitive.typography['t18-700'] = { $type: 'typography', $value: { fontFamily: '{primitive.font.family.arial}', fontSize: '{primitive.font.size.18}', fontWeight: '{primitive.font.weight.700}',
    letterSpacing: '{primitive.font.letterSpacing.0_5}', lineHeight: 1.4444 }, $extensions: { [VD]: { lineHeightPx: 26, lineHeightToken: 'primitive.font.lineHeight.26', ...face } } };
  H.primitive.shadow.s09 = { $type: 'shadow', $value: parseShadow(SH_HUB15), $extensions: { [VD]: {} } };
  H.role[typeRole].$value = '{primitive.typography.t18-700}';
  H.role[shRole].$value = '{primitive.shadow.s09}';
  writeFileSync(join(hubDir, 'vd-shared.json'), JSON.stringify({ version: 1 }));
  writeFileSync(join(hubDir, 'tokens.json'), JSON.stringify(H));
  const ch = {};
  for (const it of compareHub({ app: 'A1', tokens: plain, components: [] }, hubOf(plain)).items) {
    if (it.id === `role:role.${typeRole}` || it.id === `role:role.${shRole}`) ch[it.id] = { value: valueSig(it), hub: it.hub, choice: 'shared' };
  }
  assert.equal(Object.keys(ch).length, 2);
  writeFileSync(join(dir, CHOICES_FILE), JSON.stringify({ v: 1, choices: ch }));

  // the ds run: every screen passes verify (norm records explain the changes, the proxy draws the hub values)
  const r = await run('vd-project.json');
  assert.equal(r.code, 0, r.out);
  const out = join(dir, 'ds');
  const norm = JSON.parse(readFileSync(join(out, 'normalisation.json'), 'utf8'));
  assert.equal(norm.hubPending, undefined);
  assert.deepEqual([...new Set(norm.entries.filter((e) => e.source === 'hub').map((e) => `${e.cat}.${e.prop}`))].sort(),
    ['shadow.shadow', 'type.fontFamily', 'type.fontSize', 'type.fontWeight', 'type.letterSpacing', 'type.lineHeight',
      ...(face.fontStyle ? ['type.fontStyle'] : []), ...(face.textTransform ? ['type.textTransform'] : [])].sort());
  const report = JSON.parse(readFileSync(join(out, 'report.json'), 'utf8'));
  assert.equal(report.screens.length, 2);
  assert.equal(report.pass, true);
  for (const { report: sc, summary } of report.screens) {
    assert.ok(sc.norm && sc.norm.applied > 0, `${sc.id}: verified against its target spec`);
    assert.deepEqual(sc.norm.unexplained, [], JSON.stringify(sc.norm));
    assert.equal(summary.pass, true, sc.id);
  }
  const T = JSON.parse(readFileSync(join(out, 'tokens.json'), 'utf8'));
  assert.equal(srcOf(T, `role.${typeRole}`), 'shared');
  assert.equal(srcOf(T, `role.${shRole}`), 'shared');
  // spec-norm and design data: a node's value is the value of every token it binds
  const ir = JSON.parse(readFileSync(join(out, 'ir.json'), 'utf8'));
  const specs = new Map();
  for (const s of ir.screens) {
    const sp = JSON.parse(readFileSync(join(out, `spec-norm-${String(s.id ?? s.name).replace(/[^A-Za-z0-9._-]/g, '_')}.json`), 'utf8'));
    const m = new Map(); const w = (n) => { m.set(n.id, n); (n.kids || []).forEach(w); }; w(sp);
    specs.set(String(s.id ?? s.name), m);
  }
  const ids = runIds({ ir, components: null, dir: join(root, 'no-ledger') });
  const ledger = { screens: Object.fromEntries(Object.entries(ids.ledger.screens).map(([k, L]) => [k, approve(L)])) };
  const dd = designData({ ledger, decoded: {}, scans: {}, ir, project: 'P1', generatedAt: '2026-12-03T00:00:00.000Z' });
  const vi = varIndex(T);
  let typeChecks = 0, shadowChecks = 0;
  for (const [si, scr] of dd.screens.entries()) {
    const raw = String(ir.screens[si].id ?? ir.screens[si].name), L = ledger.screens[scr.code], sm = specs.get(raw);
    for (const x of scr.nodes) {
      const e = L.nodes.find((n) => n.id === x.id), n = e && sm.get(e.node);
      if (!n) continue;
      for (const name of (x.tokens && x.tokens.text) || []) {
        const path = vi.get(name), tok = at(T, path), vars = tok.$extensions[VD].vars || {};
        const key = Object.keys(vars).find((k) => vars[k] === name);
        const ty = deref(T, path), part = (a) => deref(T, a.slice(1, -1)).$value;
        const want = { size: part(ty.$value.fontSize).value, family: part(ty.$value.fontFamily), weight: part(ty.$value.fontWeight),
          lineHeight: ty.$extensions[VD].lineHeightPx, letterSpacing: part(ty.$value.letterSpacing).value }[key];
        const got = { size: parseFloat(n.font.fs), family: n.font.ff, weight: Number(n.font.fw), lineHeight: Number(n.font.lh),
          letterSpacing: n.font.ls == null || n.font.ls === 'normal' ? 0 : parseFloat(n.font.ls) }[key];
        assert.equal(got, want, `${x.id} ${name} (${key})`);
        typeChecks++;
      }
      for (const name of (x.tokens && x.tokens.effect) || []) {
        assert.deepEqual(parseShadow(n.paint.shadow), deref(T, vi.get(name)).$value, `${x.id} ${name}`);
        shadowChecks++;
      }
    }
  }
  assert.equal(typeChecks, 8); // two titles x family, size, weight, line height variables
  assert.equal(shadowChecks, 2);
  // the hub values: Arial 18 px / 700 / 26 px / 0.5 px and the hub shadow on the nodes
  const title = [...specs.values()][0];
  const tn = [...title.values()].find((n) => n.t === 'T');
  assert.deepEqual([tn.font.ff, parseFloat(tn.font.fs), Number(tn.font.fw), Number(tn.font.lh), parseFloat(tn.font.ls)], ['Arial', 18, 700, 26, 0.5]);
  assert.deepEqual([tn.font.fst || 'normal', tn.font.tt || 'none'], [face.fontStyle || 'normal', face.textTransform || 'none']);
  assert.ok([...title.values()].some((n) => n.paint && n.paint.shadow === SH_HUB15));
  return { report, norm, specs };
}

test('design-data of an app with hub wins: every node value equals the value of the token it binds (ds run, verify passes)', { skip: skipPw }, async () => {
  await t12DsRun();
});

test('hub typography win with italic / uppercase: spec-norm node, verify and design-data carry the hub font style and text transform (ds run)', { skip: skipPw }, async () => {
  const { specs } = await t12DsRun({ fontStyle: 'italic', textTransform: 'uppercase' });
  // the text stays as written: the transform is a style, not new text
  const tn = [...[...specs.values()][0].values()].find((n) => n.t === 'T');
  assert.equal(tn.runs.map((r) => r.t ?? '').join(''), 'New orders');
});

// ---- Task 13 (spec §13, user 2026-12-03): a theme value the app changes after a hub win is asked again ----------------

// the hub changed the Dark value of role.color-primary (#8ab4f8 -> #99ccff); the app's record of `shared` was made when
// both had #8ab4f8 (themes = the app's own theme values then)
const T13_HUB = () => hubOf({
  primitive: { color: { c01: col('#1a73e8') } },
  role: { 'color-primary': roleTok('primitive.color.c01', { var: '--color-primary', themes: { Dark: '#99ccff' }, src: 'shared' }) },
  component: {},
});
const T13_REC = { value: '#1a73e8', hub: '#1a73e8', choice: 'shared', themes: { Dark: '#8ab4f8' } };

test('Task 13: compare items of a project with themes carry the app\'s own theme values (appModes)', () => {
  const it = itemOf(appUses(), T13_HUB(), 'role:role.color-primary', { Dark: { '--color-primary': '#8ab4f8' } });
  assert.deepEqual([it.group, it.mode, it.appModes], ['diff', 'Dark', { Dark: '#8ab4f8' }]);
  assert.deepEqual(itemOf(appUses(), T13_HUB(), 'role:role.color-primary').appModes, {});
  // fix M1: only the hub's modes (the hub has Dark only)
  const two = itemOf(appUses(), T13_HUB(), 'role:role.color-primary', { Dark: { '--color-primary': '#8ab4f8' }, Contrast: { '--color-primary': '#000000' } });
  assert.deepEqual(two.appModes, { Dark: '#8ab4f8' });
});

test('Task 13 fix M1: the app edits a mode the hub lacks: the hub win is kept and the item is not open', () => {
  const choices = { 'role:role.color-primary': T13_REC };
  const themes = { Dark: { '--color-primary': '#8ab4f8' }, Contrast: { '--color-primary': '#222222' } };
  const { s, built } = design(appUses(), T13_HUB(), { choices, themes });
  const r = at(built.tokens, 'role.color-primary').$extensions[VD];
  assert.deepEqual([r.src, r.themes], ['shared', { Dark: '#99ccff' }]);
  assert.deepEqual(s.themeWins.map((w) => w.mode), ['Dark']);
  // the compare the review page reads (after the merge, with the won token): Same, record still matches
  const sh = compareHub({ app: 'A2', tokens: built.tokens, components: [], themes }, T13_HUB()).items.find((i) => i.id === 'role:role.color-primary');
  assert.deepEqual([sh.group, sh.appModes], ['same', { Dark: '#8ab4f8' }]);
  assert.deepEqual(openItems([sh], choices), []);
});

test('Task 13: theme win kept while the app\'s own Dark value is unchanged', () => {
  const themes = { Dark: { '--color-primary': '#8ab4f8' } };
  const { s, built } = design(appUses(), T13_HUB(), { choices: { 'role:role.color-primary': T13_REC }, themes });
  const r = at(built.tokens, 'role.color-primary').$extensions[VD];
  assert.deepEqual([r.src, r.themes, r.appThemes], ['shared', { Dark: '#99ccff' }, { Dark: '#8ab4f8' }]);
  assert.deepEqual(s.themeWins, [{ path: 'role.color-primary', mode: 'Dark', from: '#8ab4f8', to: '#99ccff' }]);
});

test('Task 13: the app changes its own Dark value after a theme win: the item is open again (to decide), ds keeps the app value', () => {
  const themes = { Dark: { '--color-primary': '#7799ff' } };
  const choices = { 'role:role.color-primary': T13_REC };
  const { s, built } = design(appUses(), T13_HUB(), { choices, themes });
  const r = at(built.tokens, 'role.color-primary').$extensions[VD];
  assert.equal(r.src, 'A2');
  assert.equal(r.appThemes, undefined);
  assert.deepEqual(s.themeWins, []);
  const open = openItems(s.items, choices).find((i) => i.id === 'role:role.color-primary');
  assert.ok(open);
  assert.equal(open.default, undefined);
  // design-system.html lists no HUB-THEME line for it
  assert.doesNotMatch(renderDsReport({ tokens: built.tokens, entries: s.entries, hubThemes: s.themeWins }), /theme value/);
  // a base win (hub base changed) is not taken either while the app's Dark differs from its record
  const hub2 = hubOf({
    primitive: { color: { c01: col('#1a73e8'), c02: col('#1565c0') } },
    role: { 'color-primary': roleTok('primitive.color.c02', { var: '--color-primary', themes: { Dark: '#8ab4f8' }, src: 'shared' }) },
    component: {},
  });
  const b = design(appUses(), hub2, { choices, themes });
  assert.equal(b.s.entries.filter((e) => e.source === 'hub').length, 0);
  assert.equal(at(b.built.tokens, 'role.color-primary').$extensions[VD].src, 'A2');
  assert.ok(openItems(b.s.items, choices).some((i) => i.id === 'role:role.color-primary'));
});

test('Task 13: an old record without themes behaves as before (hub wins)', () => {
  const themes = { Dark: { '--color-primary': '#7799ff' } };
  const { themes: _drop, ...old } = T13_REC;
  const { s, built } = design(appUses(), T13_HUB(), { choices: { 'role:role.color-primary': old }, themes });
  const r = at(built.tokens, 'role.color-primary').$extensions[VD];
  assert.deepEqual([r.src, r.themes, r.appThemes], ['shared', { Dark: '#99ccff' }, { Dark: '#7799ff' }]);
  assert.deepEqual(s.themeWins, [{ path: 'role.color-primary', mode: 'Dark', from: '#7799ff', to: '#99ccff' }]);
});

test('Task 13: the theme win cycle keeps the record (with themes) and the win; a later app change of Dark opens the item', async () => {
  const hub = T13_HUB();
  const page = (hex) => `<style>:root { --color-primary: ${hex}; }</style>`;
  const c = await cycle(appUses(), hub, { themes: { Dark: { '--color-primary': '#8ab4f8' } }, themePage: page('#8ab4f8') });
  writeChoices(c.cf, { 'role:role.color-primary': T13_REC });
  c.ds(readChoices(c.cf));
  const sh1 = await c.step();
  c.save(sh1.items);
  assert.deepEqual(readChoices(c.cf).choices['role:role.color-primary'].themes, { Dark: '#8ab4f8' });
  const r2 = c.ds(readChoices(c.cf));
  assert.equal(r2.built.tokens.role['color-primary'].$extensions[VD].src, 'shared');
  // the app edits its Dark theme page
  const d = await cycle(appUses(), hub, { themes: { Dark: { '--color-primary': '#7799ff' } }, themePage: page('#7799ff') });
  writeChoices(d.cf, readChoices(c.cf));
  const r3 = d.ds(readChoices(d.cf));
  assert.equal(r3.built.tokens.role['color-primary'].$extensions[VD].src, 'A2');
  const sh3 = await d.step();
  assert.equal(sh3.decide, 1);
  const it3 = openItems(sh3.items, readChoices(d.cf)).find((i) => i.id === 'role:role.color-primary');
  assert.deepEqual([it3.group, it3.mode, it3.default], ['diff', 'Dark', undefined]);
});

// ---- Task 13 final review I1: a record always carries themes; the hub's modes now are compared ----------------------

test('Task 13 final I1 (a): shared chosen with no theme page, the app later adds Dark with its own value: open, app value kept', () => {
  // the hub has Dark #8ab4f8; A2 had no theme page when it chose shared: the record has themes {}
  const hub = hubOf({
    primitive: { color: { c01: col('#1a73e8') } },
    role: { 'color-primary': roleTok('primitive.color.c01', { var: '--color-primary', themes: { Dark: '#8ab4f8' }, src: 'shared' }) },
    component: {},
  });
  const it0 = itemOf(appUses(), hub, 'role:role.color-primary');
  assert.deepEqual([it0.group, it0.appModes], ['same', {}]);
  const choices = { 'role:role.color-primary': choiceRecord(it0, 'shared') };
  assert.deepEqual(choices['role:role.color-primary'].themes, {});
  const themes = { Dark: { '--color-primary': '#112233' } };
  const { s, built } = design(appUses(), hub, { choices, themes });
  const r = at(built.tokens, 'role.color-primary').$extensions[VD];
  assert.equal(r.src, 'A2');
  assert.deepEqual(s.themeWins, []);
  const open = openItems(s.items, choices).find((i) => i.id === 'role:role.color-primary');
  assert.deepEqual([open && open.group, open && open.mode, open && open.default], ['diff', 'Dark', undefined]);
});

test('Task 13 final I1 (b): shared chosen when the hub had no mode; the hub gains Dark while the app has its own Dark: open', () => {
  const themes = { Dark: { '--color-primary': '#112233' } };
  const light = hubOf({ primitive: { color: { c01: col('#1a73e8') } }, role: { 'color-primary': roleTok('primitive.color.c01', { var: '--color-primary', src: 'shared' }) }, component: {} });
  const it0 = itemOf(appUses(), light, 'role:role.color-primary', themes);
  assert.deepEqual([it0.group, it0.appModes], ['same', {}]);
  const choices = { 'role:role.color-primary': choiceRecord(it0, 'shared') };
  // another app's edit-shared adds Dark #99ccff to the hub
  const { s, built } = design(appUses(), T13_HUB(), { choices, themes });
  assert.equal(at(built.tokens, 'role.color-primary').$extensions[VD].src, 'A2');
  assert.deepEqual(s.themeWins, []);
  const open = openItems(s.items, choices).find((i) => i.id === 'role:role.color-primary');
  assert.deepEqual([open && open.group, open && open.mode, open && open.default], ['diff', 'Dark', undefined]);
  // the same app without its own Dark: nothing to protect, the hub's Dark fills it (Same, not open)
  const none = design(appUses(), T13_HUB(), { choices, themes: {} });
  assert.equal(at(none.built.tokens, 'role.color-primary').$extensions[VD].src, 'shared');
  assert.ok(!openItems(none.s.items, choices).some((i) => i.id === 'role:role.color-primary'));
});
