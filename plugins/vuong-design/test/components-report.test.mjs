import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findComponents } from '../core/components.mjs';
import { componentStates, statesDraft } from '../core/states.mjs';
import { renderComponents, stateSpec, componentsSummary } from '../core/components-report.mjs';
import { main } from '../core/cmp.mjs';
import { defaultFontMap } from '../core/font-map.mjs';

// Same hand-built IR + spec builder as components.test.mjs (no browser).
const BG = 'rgb(255, 255, 255)';
const F = (cls, o = {}, ...kids) => ({ t: 'F', cls, ...o, kids });
const T = (text, cls = 't') => ({ t: 'T', cls, text });
function specOf(d, id) {
  const sn = { id, t: d.t, w: 40, h: 20, sz: ['HUG', 'HUG'] };
  if (d.t === 'F') sn.lay = { d: d.d || 'H', p: [0, 0, 0, 0], g: 0, pa: 'S', ca: 'S' };
  const paint = {};
  if (d.bg) paint.bg = d.bg;
  if (d.border) paint.border = [0, 1, 2, 3].map(() => ({ w: d.border, style: 'solid', color: 'rgb(0, 0, 0)' }));
  if (Object.keys(paint).length) sn.paint = paint;
  if (d.text != null) { sn.runs = [{ t: d.text }]; sn.font = { ff: 'Inter', fs: '14px', fw: '400', lh: 20, c: 'rgb(0, 0, 0)' }; }
  return sn;
}
function srcNode(d, id) {
  const sn = specOf(d, id);
  const ir = { id, kind: d.t === 'T' ? 'text' : 'frame', tag: d.t === 'T' ? 'span' : 'div', cls: d.cls || '', paint: {} };
  let k = 0;
  const irKids = [];
  const kids = (d.kids || []).map((x) => { const r = srcNode(x, `${id}.${k++}`); irKids.push(r.ir); return r.sn; });
  if (kids.length) sn.kids = kids;
  if (irKids.length) ir.kids = irKids;
  return { sn, ir };
}
const scr = (id, ...kids) => {
  const { sn, ir } = srcNode(F('sc', { bg: 'rgb(240, 240, 200)', d: 'V' }, ...kids), 'n');
  return { screen: { id, name: id, tree: ir, svgDefs: {}, fontCss: {} }, spec: sn };
};
const btn = (text, ...cls) => F(['btn', ...cls].join(' '), { bg: 'rgb(255, 0, 0)' }, T(text, 'lbl'));
const DECL = { version: 1, classes: { btn: { kind: 'button' } }, keep: {}, drop: [] };
const fixture = () => [scr('s1', btn('OK'), btn('No', 'is-disabled'), F('x', {}, F('', { bg: BG }, T('a'), T('b'))), F('x', {}, F('', { bg: BG }, T('c'), T('d'))))];
function page(screens = fixture(), generated = 'G') {
  const specs = Object.fromEntries(screens.map((s) => [s.screen.id, s.spec]));
  const cmps = findComponents(screens, { decl: DECL });
  const states = componentStates(cmps, { specs, decl: DECL });
  const html = renderComponents({ cmps, states, specs, fontMap: defaultFontMap(), generated, rulesDraft: statesDraft(undefined),
    screens: Object.fromEntries(screens.map((s) => [s.screen.id, s.screen])) });
  return { cmps, states, html };
}
const count = (s, re) => (s.match(re) || []).length;

test('the preview has a cell for every variant and state: html, proposed with its rule, missing with its reason', () => {
  const { cmps, states, html } = page();
  const c = cmps.components.find((x) => x.name === 'btn');
  const st = states.components.find((x) => x.name === 'btn');
  const sec = html.slice(html.indexOf('id="c-btn"'), html.indexOf('</section>', html.indexOf('id="c-btn"')));
  assert.equal(count(sec, /<figcaption><span class="tag html">/g), c.variants.length);
  assert.equal(count(sec, /<figcaption><span class="tag proposed">/g), st.proposed.length);
  assert.equal(count(sec, /<figcaption><span class="tag missing">missing<\/span> state=/g), st.states.filter((s) => s.source === 'missing').length);
  assert.match(sec, /rule pressed: overlay #000000 at 10 %/);
  assert.match(sec, /state=focus<br><span class="muted">no focus colour token/);
  assert.equal(count(sec, /<iframe /g), c.variants.length + st.proposed.length);
  assert.match(html, /rules not approved: nothing proposed goes to Figma/);
});

test('cells are proxy pages on the fill behind the component; bare proposals are drawn with the keep line', () => {
  const { cmps, html } = page();
  assert.match(html, /srcdoc="&lt;!doctype html&gt;/);
  assert.match(html, /body\{padding:8px;background:#f0f0c8\}/);
  assert.equal(cmps.proposed.length, 1);
  assert.match(html, new RegExp(`&quot;keep&quot;: \\{ &quot;${cmps.proposed[0].key.replace(/[:]/g, '\\$&')}&quot;: &quot;&lt;name&gt;&quot; \\}`));
  assert.match(html, /<span class="tag proposal">proposal<\/span>/);
});

test('the preview is deterministic and does not depend on the order of screens', () => {
  const a = scr('s1', btn('OK'), btn('No', 'is-disabled'));
  const b = scr('s2', btn('Go'));
  assert.equal(page([a, b]).html, page([b, a]).html);
  assert.equal(page().html, page().html);
});

test('stateSpec draws each patch on a copy of the template', () => {
  const root = { id: 'r', t: 'F', w: 40, h: 20, paint: { bg: 'rgb(255, 0, 0)', border: [{ w: 1, style: 'solid', color: 'rgb(0, 0, 0)' }] }, kids: [{ id: 'r.0', t: 'T', w: 30, h: 16, font: { fs: '14px', c: 'rgb(0, 0, 0)' }, runs: [{ t: 'OK' }] }] };
  const before = JSON.stringify(root);
  assert.equal(stateSpec(root, { overlay: { color: '#000000', opacity: 0.1 } }).paint.bgImage, 'linear-gradient(rgba(0, 0, 0, 0.1), rgba(0, 0, 0, 0.1))');
  const d = stateSpec(root, { contentOpacity: 0.38, fillOpacity: 0.12, strokeOpacity: 0.12 });
  assert.equal(d.paint.bg, 'rgba(255, 0, 0, 0.12)');
  assert.equal(d.paint.border[0].color, 'rgba(0, 0, 0, 0.12)');
  assert.equal(d.kids[0].paint.opacity, 0.38);
  assert.equal(stateSpec(root, { ring: { width: 2, color: '#0000ff', token: 'role.focus' } }).paint.shadow, '0 0 0 2px #0000ff');
  assert.deepEqual(stateSpec(root, { stroke: { width: 1, color: '#ff0000', token: 'role.error' } }).paint.border[2], { w: 1, style: 'solid', color: '#ff0000' });
  const l = stateSpec(root, { spinner: { replace: ['0'], size: 14, color: '#000000' } });
  assert.equal(l.kids[0].t, 'F');
  assert.deepEqual([l.kids[0].w, l.kids[0].h], [30, 16]);
  assert.equal(l.kids[0].runs, undefined);
  assert.deepEqual(l.kids[0].kids[0].abs, { x: 8, y: 1, c: 'L' });
  assert.equal(l.kids[0].kids[0].t, 'V');
  assert.match(l.kids[0].kids[0].icon.svg, /^<svg[^>]*viewBox="0 0 24 24".*stroke="#000000"/);
  assert.equal(JSON.stringify(root), before);
});

function dsDir() {
  const dir = mkdtempSync(join(tmpdir(), 'vd-cmp-'));
  const screens = fixture();
  writeFileSync(join(dir, 'ir.json'), JSON.stringify({ file: 'x.html', screens: screens.map((s) => s.screen) }));
  for (const s of screens) writeFileSync(join(dir, `spec-norm-${s.screen.id}.json`), JSON.stringify(s.spec));
  writeFileSync(join(dir, 'vd-rules.draft.json'), JSON.stringify({ version: 1, answers: { 'q.a': 'x' }, notes: { 'q.a': 'text' } }));
  writeFileSync(join(dir, 'coverage.json'), JSON.stringify({ items: [], summary: { total: 0 } }));
  writeFileSync(join(dir, 'design-system.html'), '<html><body><h1>DS</h1></body></html>');
  writeFileSync(join(dir, 'vd-components.json'), JSON.stringify(DECL));
  return dir;
}
const cli = (argv, cwd) => { const out = []; return main(argv, { cwd, log: (s) => out.push(s), err: (s) => out.push(s), generated: 'G' }).then((code) => ({ code, out: out.join('\n') })); };

test('cmp.mjs writes the component files, adds states to the rules draft and coverage, and links the preview once', async () => {
  const dir = dsDir();
  let r = await cli(['--ds', dir], dir);
  assert.equal(r.code, 0, r.out);
  for (const f of ['components.json', 'states.json', 'vd-components.draft.json', 'components.html']) assert.ok(existsSync(join(dir, f)), f);
  const rd = JSON.parse(readFileSync(join(dir, 'vd-rules.draft.json'), 'utf8'));
  assert.deepEqual(rd.answers, { 'q.a': 'x' });
  assert.equal(rd.states.approved, '');
  const cov = JSON.parse(readFileSync(join(dir, 'coverage.json'), 'utf8'));
  assert.deepEqual(cov.components.missing.map((m) => m.state), ['focus']);
  assert.equal(cov.components.summary.approved, false);
  const first = readFileSync(join(dir, 'components.json'), 'utf8');
  r = await cli(['--ds', dir], dir);
  assert.equal(readFileSync(join(dir, 'components.json'), 'utf8'), first);
  const ds = readFileSync(join(dir, 'design-system.html'), 'utf8');
  assert.equal(count(ds, /<!--vd:components-->/g), 1);
  assert.match(ds, /<h1>DS<\/h1><!--vd:components--><section id="components">.*components\.html.*<!--\/vd:components-->\n<\/body>/s);
  assert.match(r.out, /rules not approved: nothing proposed goes to Figma/);
});

test('cmp.mjs: approved rules remove the states draft; a bad declaration or a missing ds folder is a usage error', async () => {
  const dir = dsDir();
  writeFileSync(join(dir, 'vd-rules.json'), JSON.stringify({ version: 1, answers: {}, states: { approved: true } }));
  const CSS0 = ':root {\n  --color-c01: #fff;\n}\n';
  writeFileSync(join(dir, 'tokens.css'), CSS0);
  assert.equal((await cli(['--ds', dir], dir)).code, 0);
  // approved rules: the state variables at the end of tokens.css, once (a rerun replaces the block)
  assert.equal((await cli(['--ds', dir], dir)).code, 0);
  const css = readFileSync(join(dir, 'tokens.css'), 'utf8');
  assert.equal(count(css, /\/\* vd:states \*\//g), 1);
  assert.ok(css.startsWith(CSS0 + '/* vd:states */\n:root {\n  --state-pressed-overlay: 0.1;\n'), css);
  assert.ok(css.endsWith('  --state-error-width: 1px;\n}\n/* /vd:states */\n'), css);
  assert.equal(JSON.parse(readFileSync(join(dir, 'vd-rules.draft.json'), 'utf8')).states, undefined);
  assert.equal(JSON.parse(readFileSync(join(dir, 'states.json'), 'utf8')).approved, true);
  // not approved again: the block is removed
  writeFileSync(join(dir, 'vd-rules.json'), JSON.stringify({ version: 1, answers: {}, states: { approved: '' } }));
  assert.equal((await cli(['--ds', dir], dir)).code, 0);
  assert.equal(readFileSync(join(dir, 'tokens.css'), 'utf8'), CSS0);
  writeFileSync(join(dir, 'vd-components.json'), JSON.stringify({ version: 1, classes: { btn: { kind: 'rocket' } } }));
  const bad = await cli(['--ds', dir], dir);
  assert.equal(bad.code, 2);
  assert.match(bad.out, /classes\.btn\.kind "rocket"/);
  const none = await cli(['--ds', join(dir, 'nope'), '--components', join(dir, 'vd-rules.json')], dir);
  assert.equal(none.code, 2);
  assert.equal((await cli([], dir)).code, 2);
});

test('componentsSummary links the preview with the verdict', () => {
  const { cmps, states } = page();
  assert.match(componentsSummary({ cmps, states }), /<a href="components\.html">/);
});

test('the preview names the uses built as layers and the contrast of each proposed state', () => {
  // three OK buttons; the label of the last one moved (absolute): it does not rebuild from the component
  const screens = [scr('s1', btn('OK'), btn('OK'), btn('OK'))];
  for (const [id, x] of [['n.0.0', 0], ['n.1.0', 0], ['n.2.0', 6]]) {
    const f = (n) => (n.id === id ? n : (n.kids || []).map(f).find(Boolean));
    f(screens[0].spec).abs = { x, y: 0, c: 'L' };
  }
  const { cmps, html } = page(screens);
  assert.deepEqual(cmps.components[0].detached.map((d) => d.node), ['n.2']);
  assert.match(html, /Built as layers \(1 use that the component cannot rebuild\): s1 n\.2: 0 abs\.x: 0 in the component, 6 here \(not overridable\)\./);
  assert.match(html, /rule pressed: [^<]*; contrast text 0 [\d.]+:1 \(WCAG 4\.5:1, (ok|below); [\d.]+:1 without the overlay\)/);
  assert.match(html, /rule disabled: [^<]*; contrast: exempt \(disabled\)/);
});

test('R101 statesForm: one row per rule with what it draws here, the WCAG count, token suggestions and the two buttons', async () => {
  const { statesForm } = await import('../core/components-report.mjs');
  const states = { approved: false, components: [{ name: 'btn', states: [{ source: 'html' }], proposed: [{ state: 'pressed', contrast: { ok: false } }, { state: 'pressed', contrast: { ok: true } }] }],
    missing: [{ component: 'btn', state: 'focus', reason: 'no focus colour token' }] };
  const html = statesForm({ states, rulesDraft: { approved: '', pressed: { overlay: 0.1 }, disabled: { content: 0.38, container: 0.12 }, focus: { width: 2, token: null }, error: { width: 1, token: null }, loading: { spinner: true } }, tokenPaths: ['role.color-primary'] });
  assert.match(html, /2 proposed cells .*1 below WCAG contrast/);
  assert.match(html, /data-rule="pressed" data-key="draw" data-t="bool" checked/);
  assert.match(html, /tr data-row="pressed"/);
  assert.match(html, /<code>pressed<\/code><\/td><td class="st-what">2 variants of btn · <b class="low">1 below WCAG contrast<\/b>/);
  assert.match(html, /<code>focus<\/code><\/td><td class="st-what"><span class="low">not drawn: no focus colour token/);
  assert.match(html, /data-rule="pressed" data-key="overlay" data-t="num" value="0\.1"/);
  assert.match(html, /<option value="role\.color-primary">/);
  assert.match(html, /id="st-approve"[\s\S]*id="st-skip"/);
  assert.equal(statesForm({ states, rulesDraft: null }), '');
});

test('R101 reviewBox: one row per proposed state (cells, components, below WCAG) with a filter button; proposed cells carry data-state / data-low', async () => {
  const { reviewBox } = await import('../core/components-report.mjs');
  const states = { components: [{ name: 'btn', proposed: [{ state: 'pressed', contrast: { ok: false } }, { state: 'pressed' }, { state: 'loading' }] }, { name: 'box', proposed: [{ state: 'disabled' }] }] };
  const html = reviewBox({ states });
  assert.match(html, /To review: 4 proposed cells \(3 states\)/);
  assert.match(html, /<td><code>pressed<\/code><\/td><td>2<\/td><td><a href="#c-btn">btn<\/a><\/td><td><b class="low">1<\/b><\/td><td><button type="button" class="rv" data-show="pressed">/);
  assert.match(html, /data-show="low">Only below WCAG/);
  assert.equal(reviewBox({ states: { components: [] } }), '');
});
