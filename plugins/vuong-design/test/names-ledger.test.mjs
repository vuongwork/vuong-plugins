import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyLedger, issueNames, formatName, seedLedger, checkLedger, ledgerJson, readLedger, writeLedger } from '../core/names-ledger.mjs';

test('issueNames: fresh numbers in key order, width from the count; the input ledger is not changed', () => {
  const l0 = emptyLedger();
  const r = issueNames(l0, 'color', ['#aa0000', '#00aa00']);
  assert.deepEqual(r.numbers, [1, 2]);
  assert.equal(r.width, 2);
  assert.deepEqual(l0, emptyLedger());
  assert.deepEqual(r.ledger.color, { '#aa0000': 1, '#00aa00': 2 });
  assert.equal(issueNames(l0, 'shadow', Array.from({ length: 120 }, (_, i) => `k${i}`)).width, 3);
});

test('issueNames: known keys keep their number in any order; new keys continue after the highest ever issued; a repeated key gets a new unrecorded number', () => {
  const a = issueNames(emptyLedger(), 'color', ['x', 'y', 'z']).ledger;
  const b = issueNames(a, 'color', ['z', 'w', 'x']);
  assert.deepEqual(b.numbers, [3, 4, 1]);
  const c = issueNames(b.ledger, 'color', ['v', 'y']);
  assert.deepEqual(c.numbers, [5, 2]);
  const d = issueNames(c.ledger, 'color', ['x', 'x']);
  assert.deepEqual(d.numbers, [1, 6]);
  assert.equal(d.ledger.color.x, 1);
  assert.equal(formatName('c', 7, 2), 'c07');
  assert.equal(formatName('c', 100, 2), 'c100');
});

test('seedLedger: numbers and width from earlier names; odd names and duplicates are skipped', () => {
  const l = seedLedger([{ cat: 'color', key: 'a', name: 'c03' }, { cat: 'color', key: 'b', name: 'c01' }, { cat: 'color', key: 'c', name: 'brand' },
    { cat: 'color', key: 'd', name: 'c01' }, { cat: 'shadow', key: 'e', name: 's002' }]);
  assert.deepEqual(l.color, { a: 3, b: 1 });
  assert.deepEqual(l.next, { color: 4, shadow: 3 });
  assert.deepEqual(l.width, { color: 2, shadow: 3 });
  assert.deepEqual(issueNames(l, 'color', ['c']).numbers, [4]);
});

test('checkLedger / readLedger / writeLedger: faults named; deterministic text; unchanged bytes are not rewritten', () => {
  assert.throws(() => checkLedger({ v: 2 }, 'f'), /f: unknown version/);
  assert.throws(() => checkLedger({ v: 1, color: { a: 1, b: 1 } }, 'f'), /number 1 is given to both/);
  assert.throws(() => checkLedger({ v: 1, color: { a: 0 } }, 'f'), /whole number/);
  assert.throws(() => checkLedger({ v: 1, color: { a: 3 }, next: { color: 2 } }, 'f'), /next.color/);
  const dir = mkdtempSync(join(tmpdir(), 'vd-names-ledger-'));
  const p = join(dir, 'names.json');
  assert.equal(readLedger(p), null);
  const l = issueNames(issueNames(emptyLedger(), 'color', ['#bb0000', '#0000bb']).ledger, 'shadow', ['s']).ledger;
  assert.equal(writeLedger(p, l), true);
  assert.equal(readFileSync(p, 'utf8'), ledgerJson(l));
  assert.deepEqual(JSON.parse(readFileSync(p, 'utf8')), { v: 1, color: { '#bb0000': 1, '#0000bb': 2 }, shadow: { s: 1 }, next: { color: 3, shadow: 2 }, width: { color: 2, shadow: 2 } });
  assert.deepEqual(readLedger(p), checkLedger(l));
  const t = statSync(p).mtimeMs;
  assert.equal(writeLedger(p, readLedger(p)), false);
  assert.equal(statSync(p).mtimeMs, t);
  writeFileSync(p, '{');
  assert.throws(() => readLedger(p), /names ledger .*not valid JSON/);
  rmSync(dir, { recursive: true, force: true });
});

test('issueNames with by/at: meta only for the keys that got a new number', () => {
  const l0 = issueNames(emptyLedger(), 'color', ['#1a73e8']).ledger;
  const r = issueNames(l0, 'color', ['#1a73e8', '#000000'], { by: 'A2', at: '2026-12-03' });
  assert.deepEqual(r.numbers, [1, 2]);
  assert.deepEqual(r.ledger.meta, { color: { '#000000': { by: 'A2', at: '2026-12-03' } } });
  assert.equal(l0.meta, undefined);
  const r2 = issueNames(r.ledger, 'color', ['#000000', '#ffffff'], { by: 'A3', at: '2026-12-04' });
  assert.deepEqual(r2.ledger.meta.color, { '#000000': { by: 'A2', at: '2026-12-03' }, '#ffffff': { by: 'A3', at: '2026-12-04' } });
  assert.deepEqual(r.ledger.meta.color, { '#000000': { by: 'A2', at: '2026-12-03' } });
});

test('issueNames without by: no meta key; ledgerJson byte-equal to the 0.11.1 text', () => {
  const l = issueNames(issueNames(emptyLedger(), 'color', ['#bb0000', '#0000bb']).ledger, 'shadow', ['s'], {}).ledger;
  assert.equal('meta' in l, false);
  assert.equal(ledgerJson(l), '{\n "v": 1,\n "color": {\n  "#bb0000": 1,\n  "#0000bb": 2\n },\n "shadow": {\n  "s": 1\n },\n "next": {\n  "color": 3,\n  "shadow": 2\n },\n "width": {\n  "color": 2,\n  "shadow": 2\n }\n}\n');
});

test('checkLedger: meta for a key without a number is an error naming the key', () => {
  assert.throws(() => checkLedger({ v: 1, color: { a: 1 }, meta: { color: { zz: { by: 'A1', at: 'd' } } } }, 'f'), /f: .*meta.*color.*"zz"/);
  assert.throws(() => checkLedger({ v: 1, color: { a: 1 }, meta: { color: { a: { by: 1, at: 'd' } } } }, 'f'), /meta/);
  assert.doesNotThrow(() => checkLedger({ v: 1, color: { a: 1 }, meta: { color: { a: { by: 'A1', at: 'd' } } } }, 'f'));
});

test('ledgerJson with meta: deterministic, meta last, keys in number order', () => {
  let l = issueNames(emptyLedger(), 'color', ['#b', '#a'], { by: 'A1', at: 'd1' }).ledger;
  l = issueNames(l, 'color', ['#c'], { by: 'A2', at: 'd2' }).ledger;
  const j = JSON.parse(ledgerJson(l));
  assert.deepEqual(Object.keys(j), ['v', 'color', 'shadow', 'next', 'width', 'meta']);
  assert.deepEqual(Object.keys(j.meta.color), ['#b', '#a', '#c']);
  assert.equal(ledgerJson(checkLedger(j, 'f')), ledgerJson(l));
});
