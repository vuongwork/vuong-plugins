// plan 14 Task 10: cmp, ids and export with the source of each component (shared hub or the app). No browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main } from '../core/cmp.mjs';
import { readProject } from '../core/project-file.mjs';
import { enrichComponents, componentSources, loadApp } from '../core/shared.mjs';
import { cmpSignature } from '../core/hub-compare.mjs';
import { assignComponents, approveComponents } from '../core/ids-ledger.mjs';

// hand-built IR + modelled spec (as components-report.test.mjs): two classes, btn (Button) and card
const BG = 'rgb(255, 255, 255)';
const F = (cls, o = {}, ...kids) => ({ t: 'F', cls, ...o, kids });
const T = (text, cls = 't') => ({ t: 'T', cls, text });
function specOf(d, id) {
  const sn = { id, t: d.t, w: 40, h: 20, sz: ['HUG', 'HUG'] };
  if (d.t === 'F') sn.lay = { d: d.d || 'H', p: [0, 0, 0, 0], g: 0, pa: 'S', ca: 'S' };
  if (d.bg) sn.paint = { bg: d.bg };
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
const btn = (text) => F('btn', { bg: 'rgb(255, 0, 0)' }, T(text, 'lbl'));
const card = (a, b) => F('card', { bg: BG }, T(a, 'h'), T(b, 'p'));
const DECL = { version: 1, classes: { btn: { kind: 'button', name: 'Button' }, card: { kind: 'other', name: 'Card' } }, keep: {}, drop: [] };

const tmps = [];
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'vd-cmp-shared-')); tmps.push(d); return d; };
process.on('exit', () => { for (const d of tmps) rmSync(d, { recursive: true, force: true }); });
const wj = (p, x) => { mkdirSync(join(p, '..'), { recursive: true }); writeFileSync(p, JSON.stringify(x)); };

// an app folder: project file with shared + app, ds out folder with ir / spec-norm
function app({ shared = true } = {}) {
  const root = tmp(), dir = join(root, 'app2'), out = join(dir, 'out');
  const screens = [scr('s1', btn('OK'), btn('No'), card('a', 'b'), card('c', 'd'))];
  wj(join(dir, 'vd-project.json'), { version: 1, html: 'app2.html', out: 'out', components: 'vd-components.json', ...(shared ? { shared: '../ds-shared', app: 'A2' } : {}) });
  writeFileSync(join(dir, 'app2.html'), '<html></html>');
  wj(join(dir, 'vd-components.json'), DECL);
  wj(join(out, 'ir.json'), { file: 'app2.html', screens: screens.map((s) => s.screen) });
  for (const s of screens) wj(join(out, `spec-norm-${s.screen.id}.json`), s.spec);
  return { root, dir, out, project: join(dir, 'vd-project.json'), hub: join(root, 'ds-shared') };
}
const cli = async (argv) => { const lines = []; const code = await main(argv, { log: (s) => lines.push(s), err: (s) => lines.push(s), generated: 'G' }); return { code, lines: lines.join('\n') }; };
const readC = (out) => JSON.parse(readFileSync(join(out, 'components.json'), 'utf8'));

// the hub gets Button as the app builds it (so Button is Same), nothing else
function hubWithButton(a) {
  const c = readC(a.out).components.find((x) => x.name === 'Button');
  const spec = enrichComponents([c], { specs: { s1: JSON.parse(readFileSync(join(a.out, 'spec-norm-s1.json'), 'utf8')) }, map: {} })[0];
  wj(join(a.hub, 'components', 'Button.json'), { v: 1, name: 'Button', id: 'C-Button-hub', decl: {}, sig: cmpSignature(spec), spec, by: 'A1', states: [] });
  wj(join(a.hub, 'vd-shared.json'), { version: 1 });
}

test('cmp with a hub: Button from the hub keeps its name and src shared; Card private is A2-Card', async () => {
  const a = app();
  let r = await cli(['--project', a.project]);                    // no hub folder yet: every component New, private
  assert.equal(r.code, 0, r.lines);
  assert.deepEqual(readC(a.out).components.map((c) => [c.name, c.src]), [['A2-Button', 'A2'], ['A2-Card', 'A2']]);
  const b = app();
  r = await cli(['--ds', b.out, '--components', join(b.dir, 'vd-components.json')]);       // plain run: the 0.11.1 shape
  assert.equal(r.code, 0, r.lines);
  assert.deepEqual(readC(b.out).components.map((c) => [c.name, c.src]), [['Button', undefined], ['Card', undefined]]);
  hubWithButton(b);
  r = await cli(['--project', b.project]);
  assert.equal(r.code, 0, r.lines);
  const cs = readC(b.out).components;
  assert.deepEqual(cs.map((c) => [c.name, c.src]), [['A2-Card', 'A2'], ['Button', 'shared']]);
  assert.equal(cs.find((c) => c.name === 'Button').hubId, 'C-Button-hub');
  assert.equal(cs.find((c) => c.name === 'A2-Card').hubId, undefined);
  const st = JSON.parse(readFileSync(join(b.out, 'states.json'), 'utf8'));
  assert.deepEqual(st.components.map((c) => c.name), ['A2-Card', 'Button']);
});

test('componentSources: Same shared, New private, a saved choice decides; Different without a choice is private', () => {
  const c = (name, over = {}) => ({ name, kind: 'button', axes: [], props: [], variants: [{ props: { state: 'default' } }], template: { t: 'F', kids: [] }, ...over });
  const list = [c('Button'), c('Card'), c('Tab'), c('Chip')];
  const sig = (x) => cmpSignature(x);
  const hub = { exists: true, tokens: null, components: { Button: { sig: sig(list[0]), states: ['default'] }, Tab: { sig: 'other', states: ['default'] }, Chip: { sig: 'other', states: ['default'] } }, apps: [] };
  const it = (n) => ({ app: sig(list.find((x) => x.name === n)), hub: hub.components[n] ? hub.components[n].sig : null });
  const choices = { choices: {
    'component:Card': { value: it('Card').app, hub: null, choice: 'promote' },
    'component:Chip': { value: it('Chip').app, hub: 'other', choice: 'edit-shared' },
  } };
  const r = componentSources(list, { app: 'A2', hub, choices });
  assert.deepEqual(r, { Button: 'shared', Card: 'shared', Tab: 'private', Chip: 'shared' });
  assert.deepEqual(componentSources(list, { app: 'A2', hub, choices: {} }), { Button: 'shared', Card: 'private', Tab: 'private', Chip: 'private' });
});

test('ids: A2-Card gets C-A2-Card (componentId unchanged); shared Button gets the hub\'s C-Button', () => {
  const t = (name) => ({ screen: 's1', node: 'n' });
  const ir = [{ id: 's1', tree: { id: 'n', kind: 'frame', kids: [] } }];
  const comp = (name, extra = {}) => ({ name, kind: 'button', variants: [{ props: {}, template: t(name) }], ...extra });
  const r = assignComponents({ components: [comp('A2-Card', { src: 'A2' }), comp('Button', { src: 'shared', hubId: 'C-Button' })] }, null, ir);
  assert.deepEqual(r.components.map((c) => [c.key, c.id]), [['A2-Card', 'C-A2-Card'], ['Button', 'C-Button']]);
  // an id the hub names that is taken already falls back to componentId
  const r2 = assignComponents({ components: [comp('Link'), comp('Button', { src: 'shared', hubId: 'C-Link' })] }, null, ir);
  assert.equal(new Set(r2.components.map((c) => c.id)).size, 2);
  // without hubId / src: as 0.11.1
  const r3 = assignComponents({ components: [comp('Button')] }, null, ir);
  assert.equal(r3.components[0].id, 'C-Button');
});

test('the shared step reads a private component by its own name (A2-Card -> Card), a shared one as is', async () => {
  const a = app();
  wj(join(a.out, 'tokens.json'), { primitive: {}, role: {}, component: {} });
  wj(join(a.out, 'token-map.json'), {});
  await cli(['--ds', a.out, '--components', join(a.dir, 'vd-components.json')]);
  hubWithButton(a);
  assert.equal((await cli(['--project', a.project])).code, 0);
  assert.deepEqual(readC(a.out).components.map((c) => c.name), ['A2-Card', 'Button']);
  assert.deepEqual(loadApp(readProject(a.project)).components.map((c) => c.name), ['Card', 'Button']);
});

test('final fix M5: a shared component answered "new" on an unclear match still takes the hub\'s ID', () => {
  const ir = [{ id: 's1', tree: { id: 'n', kind: 'frame', kids: [] } }];
  const comp = (name, extra = {}) => ({ name, kind: 'button', variants: [{ props: {}, template: { screen: 's1', node: 'n' } }], ...extra });
  // two old components with the structure of the new one: the match is asked
  const old = assignComponents({ components: [comp('X'), comp('Y')] }, null, ir);
  const r = assignComponents({ components: [comp('Button', { src: 'shared', hubId: 'C-Button-hub' })] }, old, ir);
  assert.equal(r.pending.length, 1);
  assert.equal(r.pending[0].want, 'C-Button-hub');
  const a = approveComponents(r, { matches: { Button: 'new' } });
  assert.equal(a.components.find((c) => c.key === 'Button').id, 'C-Button-hub');
  // without hubId the pending record is as in 0.11.1 (no want key)
  const r0 = assignComponents({ components: [comp('Button')] }, old, ir);
  assert.equal('want' in r0.pending[0], false);
});

// plan 14 Task 14 (spec §13, choice a): a private component renamed <app>-<name> when the hub is turned on gets
// C-<app>-<name>; the ledger keeps the old ID as formerId, the ids page lists the pair, design data has no mapping.
const ir14 = [{ id: 's1', tree: { id: 'n', kind: 'frame', kids: [] } }];
const comp14 = (name, extra = {}) => ({ name, kind: 'other', variants: [{ props: {}, template: { screen: 's1', node: 'n' } }], ...extra });
const visibleText = (html) => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').replace(/&rarr;/g, '→').replace(/\s+/g, ' ');
const RENAMED = 'IDs renamed by the shared design system';

test('an app with an official C-Card turns on shared, Card is private: the ledger has C-A2-Card with formerId C-Card and the ids page lists C-Card → C-A2-Card', async () => {
  const { idsPage } = await import('../core/ids-page.mjs');
  const { componentsText } = await import('../core/ids-ledger.mjs');
  const before = approveComponents(assignComponents({ components: [comp14('Card')] }, null, ir14));
  assert.equal(before.components[0].id, 'C-Card');
  assert.equal(before.components[0].status, 'official');
  const r = assignComponents({ components: [comp14('A2-Card', { src: 'A2' })] }, before, ir14);
  const now = r.components.find((c) => c.key === 'A2-Card');
  assert.equal(now.id, 'C-A2-Card');
  assert.equal(now.formerId, 'C-Card');
  assert.equal(now.node, 'n');
  // the old ID is retired: never given again, not exported, no "Component gone" question
  assert.equal(r.components.find((c) => c.id === 'C-Card').status, 'deleted');
  assert.match(componentsText(r), /"id":"C-A2-Card","formerId":"C-Card"/);
  // a rerun and the approval keep it, byte for byte on the rerun
  assert.equal(componentsText(assignComponents({ components: [comp14('A2-Card', { src: 'A2' })] }, r, ir14)), componentsText(r));
  const ok = approveComponents(r);
  assert.equal(ok.components.find((c) => c.id === 'C-A2-Card').formerId, 'C-Card');
  assert.equal(ok.components.find((c) => c.id === 'C-A2-Card').status, 'official');
  const html = idsPage({ ledger: { screens: {}, components: ok }, report: null, irScreens: [], cmd: 'c' });
  const text = visibleText(html);
  assert.ok(text.includes(RENAMED), text);
  assert.ok(text.includes('C-Card → C-A2-Card'), text);
  assert.doesNotMatch(html, /data-kind="cgone"/);
});

test('a component that never had an ID: no formerId, no renamed line; without shared the 0.11.1 match is kept', async () => {
  const { idsPage } = await import('../core/ids-page.mjs');
  const r = approveComponents(assignComponents({ components: [comp14('A2-Chip', { src: 'A2' })] }, null, ir14));
  assert.equal(r.components[0].id, 'C-A2-Chip');
  assert.equal('formerId' in r.components[0], false);
  assert.ok(!visibleText(idsPage({ ledger: { screens: {}, components: r }, report: null, irScreens: [], cmd: 'c' })).includes(RENAMED));
  // a component of the hub's own name (src shared) is not renamed: it keeps C-Card
  const old = approveComponents(assignComponents({ components: [comp14('Card')] }, null, ir14));
  const sh = assignComponents({ components: [comp14('Card', { src: 'shared', hubId: 'C-Card-hub' })] }, old, ir14);
  assert.deepEqual(sh.components.map((c) => [c.id, c.status, 'formerId' in c]), [['C-Card', 'official', false]]);
  // no src (no shared): a class named A2-Card with the structure of the old Card keeps C-Card as in 0.11.1
  const plain = assignComponents({ components: [comp14('A2-Card')] }, old, ir14);
  assert.deepEqual(plain.components.map((c) => [c.id, c.key, 'formerId' in c]), [['C-Card', 'A2-Card', false]]);
});

test('design data with a renamed component: only C-A2-Card, no formerId, the schema passes and has no mapping', async () => {
  const { designData } = await import('../core/export.mjs');
  const { checkSchema, loadSchema } = await import('../core/schema-check.mjs');
  const before = approveComponents(assignComponents({ components: [comp14('Card')] }, null, ir14));
  const led = approveComponents(assignComponents({ components: [comp14('A2-Card', { src: 'A2' })] }, before, ir14));
  const dd = designData({ ledger: { screens: {}, components: led }, components: { components: [comp14('A2-Card', { src: 'A2' })] }, ir: { screens: [] }, project: 'P1', generatedAt: '2026-12-03T00:00:00.000Z' });
  assert.deepEqual(dd.components, [{ id: 'C-A2-Card', key: 'A2-Card', nodes: [], figma: null, src: 'A2' }]);
  const schema = loadSchema('design-data');
  assert.deepEqual(checkSchema(schema, dd), []);
  assert.doesNotMatch(JSON.stringify(schema), /formerId/);
  assert.doesNotMatch(JSON.stringify(dd), /formerId|C-Card"/);
});
