import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readChoices, writeChoices, openItems, withDependencies, valueSig, CHOICES_FILE } from '../core/hub-choices.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vd-choices-'));
const same = { id: 'role:role.color-primary', kind: 'role', group: 'same', name: 'role.color-primary', app: '#1a73e8ff', hub: '#1a73e8ff' };
const fresh = { id: 'role:role.card-bg', kind: 'role', group: 'new', name: 'role.card-bg', app: '#ffffffff', hub: null };
const diff = { id: 'role:role.text', kind: 'role', group: 'diff', name: 'role.text', app: '#000000ff', hub: '#111111ff' };

test('readChoices: missing file is empty; writeChoices is deterministic and skips equal bytes', () => {
  const f = path.join(tmp(), CHOICES_FILE);
  assert.deepEqual(readChoices(f), { v: 1, choices: {} });
  const c = { b: { value: 'x', hub: null, choice: 'private' }, a: { value: 'y', hub: 'z', choice: 'shared' } };
  assert.equal(writeChoices(f, { v: 1, choices: c }), true);
  const bytes = fs.readFileSync(f, 'utf8');
  assert.ok(bytes.indexOf('"a"') < bytes.indexOf('"b"'));
  const t = fs.statSync(f).mtimeMs;
  assert.equal(writeChoices(f, { v: 1, choices: { a: c.a, b: c.b } }), false);
  assert.equal(fs.statSync(f).mtimeMs, t);
  assert.deepEqual(readChoices(f).choices, c);
});

test('openItems: a choice is kept while value and hub are the same', () => {
  const choices = { v: 1, choices: { [same.id]: { value: valueSig(same), hub: same.hub, choice: 'private' } } };
  assert.deepEqual(openItems([same], choices), []);
});

test('openItems: a changed value or hub asks again, no choice applied', () => {
  const choices = { v: 1, choices: { [same.id]: { value: valueSig(same), hub: same.hub, choice: 'private' } } };
  const r1 = openItems([{ ...same, app: '#ff0000ff' }], choices);
  assert.equal(r1.length, 1);
  assert.equal(r1[0].choice, undefined);
  assert.equal(openItems([{ ...same, hub: '#00ff00ff' }], choices).length, 1);
});

test('openItems: a saved choice not allowed for the group asks again', () => {
  const choices = { v: 1, choices: { [same.id]: { value: valueSig(same), hub: same.hub, choice: 'promote' } } };
  assert.equal(openItems([same], choices).length, 1);
});

test('openItems: Different has no default; Same defaults to shared; New to private', () => {
  const r = openItems([same, fresh, diff], { v: 1, choices: {} });
  assert.deepEqual(r.map((i) => i.default), ['shared', 'private', undefined]);
  const st = { ...diff, id: 'component:Btn', kind: 'component', states: { appOnly: ['x'], hubOnly: [] } };
  assert.equal(openItems([st], { v: 1, choices: {} })[0].default, undefined);
  const kept = { v: 1, choices: { [st.id]: { value: valueSig(st), hub: st.hub, choice: 'merge-states' } } };
  assert.deepEqual(openItems([st], kept), []);
  assert.equal(openItems([{ ...st, states: { appOnly: ['y'], hubOnly: [] } }], kept).length, 1);
});

test('withDependencies: promoting Card promotes its New role tokens', () => {
  const items = [fresh, same, { id: 'component:Card', kind: 'component', group: 'new', name: 'Card', app: 'sig', hub: null }];
  const comps = { Card: { name: 'Card', template: { tag: 'div', kids: [{ tag: 'p', bind: { fill: 'role.card-bg', text: 'role.color-primary' } }] }, variants: [{ props: {}, bind: { stroke: 'role.card-bg' } }] } };
  const r = withDependencies(items, { 'component:Card': 'promote' }, comps);
  assert.deepEqual(r.added, ['role:role.card-bg']);
  assert.equal(r.picks['role:role.card-bg'], 'promote');
  assert.equal(r.picks['component:Card'], 'promote');
  const again = withDependencies(items, r.picks, comps);
  assert.deepEqual(again.added, []);
  assert.deepEqual(withDependencies(items, { 'component:Card': 'private' }, comps).added, []);
});

// Task 13 (spec §13, user 2026-12-03): the record keeps the app's own theme values (item.appModes) next to `value`
test('choiceRecord keeps the app theme values (themes); writeChoices writes them sorted; a record without them stays as it was', async () => {
  const { choiceRecord } = await import('../core/hub-choices.mjs');
  const it = { ...same, appModes: { Dark: '#8ab4f8ff', Contrast: '#000000ff' } };
  assert.deepEqual(choiceRecord(it, 'shared'), { value: valueSig(it), hub: it.hub, choice: 'shared', themes: { Contrast: '#000000ff', Dark: '#8ab4f8ff' } });
  assert.deepEqual(choiceRecord(same, 'shared'), { value: valueSig(same), hub: same.hub, choice: 'shared' });
  const f = path.join(tmp(), CHOICES_FILE);
  writeChoices(f, { [it.id]: choiceRecord(it, 'shared'), [fresh.id]: { value: valueSig(fresh), hub: null, choice: 'private' } });
  const txt = fs.readFileSync(f, 'utf8');
  assert.ok(txt.indexOf('"Contrast"') < txt.indexOf('"Dark"'));
  const back = readChoices(f).choices;
  assert.deepEqual(back[it.id].themes, { Contrast: '#000000ff', Dark: '#8ab4f8ff' });
  assert.equal('themes' in back[fresh.id], false);
});

test('openItems: a record whose app theme values differ from the item\'s is open again; an old record without themes is not', () => {
  const it = { ...same, hubModes: { Dark: '#8ab4f8ff', Contrast: '#000000ff' }, appModes: { Dark: '#8ab4f8ff' } };
  const rec = { value: valueSig(it), hub: it.hub, choice: 'shared' };
  assert.deepEqual(openItems([it], { [it.id]: { ...rec, themes: { Dark: '#8ab4f8ff' } } }), []);
  const r = openItems([{ ...it, appModes: { Dark: '#7799ffff' } }], { [it.id]: { ...rec, themes: { Dark: '#8ab4f8ff' } } });
  assert.deepEqual(r.map((i) => [i.id, i.default]), [[it.id, 'shared']]);
  // a hub mode the app set since the record (appModes holds only the hub's modes) counts as a change too
  assert.equal(openItems([{ ...it, appModes: { Dark: '#8ab4f8ff', Contrast: '#000000ff' } }], { [it.id]: { ...rec, themes: { Dark: '#8ab4f8ff' } } }).length, 1);
  assert.deepEqual(openItems([it], { [it.id]: rec }), []);
  // final review I1: a record with themes {} (no theme page then): the app sets a hub mode -> open; a mode only the app
  // has is not compared
  assert.equal(openItems([it], { [it.id]: { ...rec, themes: {} } }).length, 1);
  assert.deepEqual(openItems([{ ...it, appModes: {}, hubModes: { Dark: '#8ab4f8ff' } }], { [it.id]: { ...rec, themes: { Contrast: '#000000ff' } } }), []);
});
