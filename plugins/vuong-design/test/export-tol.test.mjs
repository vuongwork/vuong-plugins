// plan 11 Task 4: tolOf: per-node tolerance from approved figma-stage allowlist entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tolOf } from '../core/export-tol.mjs';
import { fingerprint } from '../core/pipeline.mjs';

const tree = { id: 'n', tag: 'div', cls: 'sc', kids: [{ id: 'n.1', tag: 'span', cls: 'x', runs: [{ t: 'Hello' }] }] };
const ledgerScreen = { nodes: [{ id: 'S1', node: 'n', status: 'official' }, { id: 'S1-AU-01', node: 'n.1', status: 'official' }] };
const fp = fingerprint(tree, 'n.1');
const e = (o) => ({ file: 'app.html', screen: 'S1', node: 'n.1', width: 'A', kind: 'approval', stage: 'figma', approved: true, why: ['w'], delta: [0, 0, -2.4, 0], fingerprint: fp, ...o });
const run = (allowlist) => tolOf({ allowlist, file: 'app.html', screenRaw: 'S1', tree, ledgerScreen });

test('tol: approved figma-stage entry at width A, fingerprint still matching', () => {
  assert.deepEqual(run([e()]), { 'S1-AU-01': [0, 0, 2.4, 0] });
});
test('tol: per-axis max of |delta| over several entries of one node, rounded to 0.01', () => {
  assert.deepEqual(run([e(), e({ why: ['x'], delta: [-3.13, 0, 1.94, 0] })])['S1-AU-01'], [3.13, 0, 2.4, 0]);
  assert.deepEqual(run([e({ delta: [0.004, 1.2349, 0, 0] })])['S1-AU-01'], [0, 1.23, 0, 0]);
});
test('tol: a root entry counts too', () => {
  assert.deepEqual(run([e({ kind: 'root' })]), { 'S1-AU-01': [0, 0, 2.4, 0] });
});
test('tol: ignored entries', () => {
  for (const bad of [e({ approved: false }), e({ approved: 'true' }), e({ stage: undefined }), e({ stage: 'ds' }), e({ width: 'B' }), e({ kind: 'crop' }),
    e({ fingerprint: { tag: 'p', cls: 'x' } }), e({ screen: 'S2' }), e({ file: 'other.html' }), e({ node: 'n.9' }), e({ delta: undefined }), e({ delta: [1, 2] })])
    assert.deepEqual(run([bad]), {}, JSON.stringify(bad));
});
test('tol: a ledger node that is not official is ignored', () => {
  const l = { nodes: [{ id: 'S1-AU-01', node: 'n.1', status: 'proposed' }] };
  assert.deepEqual(tolOf({ allowlist: [e()], file: 'app.html', screenRaw: 'S1', tree, ledgerScreen: l }), {});
});
test('tol: an entry on a list copy gives the key "<ID>|<i>" and nothing on the template', () => {
  const l = { nodes: [{ id: 'S1-LI-01', node: 'n.0', status: 'official', copies: [{ i: '2', node: 'n.1' }, { i: '3', node: 'n.2' }] }] };
  const t = { id: 'n', tag: 'div', kids: [{ id: 'n.0', tag: 'li', cls: 'r' }, { id: 'n.1', tag: 'span', cls: 'x', runs: [{ t: 'Hello' }] }] };
  assert.deepEqual(tolOf({ allowlist: [e()], file: 'app.html', screenRaw: 'S1', tree: t, ledgerScreen: l }), { 'S1-LI-01|2': [0, 0, 2.4, 0] });
});
test('tol: an all-zero delta gives no tol', () => {
  assert.deepEqual(run([e({ delta: [0, 0, 0, 0] })]), {});
});
