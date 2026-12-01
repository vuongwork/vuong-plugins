import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ID_RE, IdError, screenCode, sectionCode, formatId, componentId } from '../core/ids-format.mjs';

test('screenCode: sanitises and prefixes digits', () => {
  assert.equal(screenCode('A1'), 'A1');
  assert.equal(screenCode('01'), 'S01');
  assert.equal(screenCode('S01'), 'S01');
  assert.equal(screenCode('a b'), 'a-b');
  assert.equal(screenCode('  a   b__c  '), 'a-b-c');
  assert.equal(screenCode('-x-'), 'x');
  for (const r of ['A1', '01', 'a b', 'ABC1002']) assert.match(screenCode(r), ID_RE);
});

test('screenCode: empty or no valid char throws IdError', () => {
  assert.throws(() => screenCode(''), IdError);
  assert.throws(() => screenCode('  '), IdError);
  assert.throws(() => screenCode('___'), IdError);
});

test('formatId: number width and layout nodes', () => {
  assert.equal(formatId({ screen: 'ABC1002', section: 'IN', n: 1 }), 'ABC1002-IN-01');
  assert.equal(formatId({ screen: 'ABC1002', section: 'IN', n: 100 }), 'ABC1002-IN-100');
  assert.equal(formatId({ screen: 'ABC1002', section: 'IN', n: 3, layout: true }), 'ABC1002-IN-L03');
  assert.match(formatId({ screen: 'ABC1002', section: 'IN', n: 3, layout: true }), ID_RE);
});

test('sectionCode: two letters, unique, then P<n>', () => {
  assert.equal(sectionCode('pub-header', new Set()), 'PU');
  const taken = new Set(['PU']);
  const second = sectionCode('pub-header', taken);
  assert.match(second, /^[A-Z]{2}$/);
  assert.notEqual(second, 'PU');
  assert.equal(taken.size, 1);
  assert.equal(sectionCode('', new Set()), 'P1');
  assert.equal(sectionCode('', new Set(['P1'])), 'P2');
  assert.equal(sectionCode('', new Set(['P1', 'P3'])), 'P2');
  assert.equal(sectionCode('12 !', new Set()), 'P1');
  assert.equal(sectionCode('ab', new Set(['AB'])), 'P1');
});

test('componentId: name part before "/", sanitised, unique', () => {
  assert.equal(componentId('tab/state=on', new Set()), 'C-tab');
  assert.equal(componentId('my btn', new Set()), 'C-my-btn');
  assert.equal(componentId('Btn', new Set(['C-Btn'])), 'C-Btn-2');
  assert.equal(componentId('Btn', new Set(['C-Btn', 'C-Btn-2'])), 'C-Btn-3');
  assert.match(componentId('9 lives', new Set()), ID_RE);
});
