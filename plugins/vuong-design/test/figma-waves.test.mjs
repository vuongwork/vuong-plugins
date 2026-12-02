// figma-waves.mjs: the batches of a run that can go at the same time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waves } from '../core/figma-waves.mjs';

const B = (kinds) => Object.fromEntries(Object.entries(kinds).map(([k, kind]) => [k, { kind }]));

test('waves: vars in order beside the runtime, cmp after what it instances, screens together, layout last', () => {
  const batches = B({ 'vars-01': 'vars', 'vars-02': 'vars', runtime: 'runtime', 'runtime-cmp': 'runtime', 'cmp-01': 'cmp', 'cmp-02': 'cmp', 'cmp-03': 'cmp', 'batch-01': 'screens', 'batch-02': 'screens', layout: 'layout' });
  const data = {
    'cmp-01': { K: ['icon/a', 'btn'], screens: [{ cm: { k: 0 } }, { cm: { k: 1 } }] },
    'cmp-02': { K: ['card', 'icon/a'], screens: [{ cm: { k: 0 } }] }, // instances icon/a (cmp-01)
    'cmp-03': { K: ['list'], screens: [{ cm: { k: 0 } }] }, // needs nothing from the other cmp batches
  };
  const w = waves(Object.keys(batches), batches, (k) => data[k]);
  assert.equal(w.length, 6);
  assert.deepEqual(w[0], ['vars-01', 'runtime', 'runtime-cmp']);
  assert.deepEqual(w[1], ['vars-02']);
  assert.deepEqual(w[2], ['cmp-01', 'cmp-03']);
  assert.deepEqual(w[3], ['cmp-02']);
  assert.deepEqual(w[4], ['batch-01', 'batch-02']);
  assert.deepEqual(w[5], ['layout']);
});

test('waves: a component split over two batches keeps its parts in order', () => {
  const batches = B({ 'cmp-01': 'cmp', 'cmp-02': 'cmp' });
  const data = {
    'cmp-01': { K: ['tab/a', 'tab/b'], screens: [{ cm: { k: 0 } }, { cm: { k: 1 } }], cs: { tab: { p: 0, k: ['tab/a', 'tab/b', 'tab/c'] } } },
    'cmp-02': { K: ['tab/c'], screens: [{ cm: { k: 0 } }], cs: { tab: { p: 1, k: ['tab/a', 'tab/b', 'tab/c'] } } },
  };
  assert.deepEqual(waves(['cmp-01', 'cmp-02'], batches, (k) => data[k]), [['cmp-01'], ['cmp-02']]);
});

test('waves: screens only (components and vars already done) -> one wave', () => {
  const batches = B({ 'batch-03': 'screens', 'batch-04': 'screens', 'batch-05': 'screens' });
  assert.deepEqual(waves(Object.keys(batches), batches, () => null), [['batch-03', 'batch-04', 'batch-05']]);
});
