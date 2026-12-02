// figma.mjs left / closingLeft: a run picked by hand (courier route) cannot stop before the layout and ids jobs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { closingLeft, main } from '../core/figma.mjs';

const state = (b) => ({ order: Object.keys(b), batches: Object.fromEntries(Object.entries(b).map(([k, [kind, status]]) => [k, { kind, status }])) });

test('closingLeft: layout once a screen batch is built, every pending ids batch', () => {
  assert.deepEqual(closingLeft(state({ 'batch-01': ['screens', 'pending'], layout: ['layout', 'pending'] })), []);
  assert.deepEqual(closingLeft(state({ 'batch-01': ['screens', 'done'], 'batch-02': ['screens', 'pending'], layout: ['layout', 'pending'] })), ['layout']);
  assert.deepEqual(closingLeft(state({ 'batch-01': ['screens', 'done'], layout: ['layout', 'done'], 'ids-01': ['ids', 'pending'] })), ['ids-01']);
  assert.deepEqual(closingLeft(state({ 'batch-01': ['screens', 'done'], layout: ['layout', 'done'] })), []);
});

test('figma.mjs left: exit 1 and names the jobs while one is pending, 0 when closed', async () => {
  const out = mkdtempSync(join(tmpdir(), 'vd-left-'));
  mkdirSync(join(out, 'figma'));
  const run = async (b) => {
    writeFileSync(join(out, 'figma', 'state.json'), JSON.stringify(state(b)));
    const lines = [];
    return { code: await main(['left', '--out', out], { log: (m) => lines.push(m) }), text: lines.join('\n') };
  };
  const a = await run({ 'batch-01': ['screens', 'done'], 'batch-02': ['screens', 'pending'], layout: ['layout', 'pending'] });
  assert.equal(a.code, 1);
  assert.match(a.text, /still to send: layout/);
  assert.match(a.text, /not sent \(not required to close this run\): batch-02/);
  const b = await run({ 'batch-01': ['screens', 'done'], layout: ['layout', 'done'] });
  assert.equal(b.code, 0);
});
