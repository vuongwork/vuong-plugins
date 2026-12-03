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
