// vuong-design waves: which batches of a run can go to Figma at the same time (courier route, several couriers).
// A batch waits for the batches it needs; a wave is every batch whose needs are in earlier waves (longest path).
//   vars-NN    the vars batch before it (a role alias finds its Primitive by name, made by an earlier batch)
//   runtime    nothing (installs code in root plugin data)
//   cmp-NN     every vars and runtime batch, and the cmp batches that build a component it instances (D.K) or an
//              earlier part of a component it continues (a unit split over batches)
//   screens    every vars, runtime and cmp batch (instances of the components, bound variables)
//   ids        every screens batch;   layout   every other batch (it moves the screen frames)
// Batches in one wave do not touch the same nodes. Screen frames built at once may be placed over each other
// (x = right edge of the page + 80 when built); the layout batch places them in their sections at the end.
// Measured 2026-12-02: a carrier batch takes 17-21 s, and couriers run side by side at full speed.
export function batchNeeds(keys, batches, readData) {
  const kind = (k) => batches[k].kind;
  const of = (...ks) => keys.filter((k) => ks.includes(kind(k)));
  const built = new Map(), uses = new Map();
  for (const k of of('cmp')) {
    const D = readData(k) || {};
    built.set(k, new Set((D.screens || []).map((s) => (D.K || [])[s.cm && s.cm.k]).filter(Boolean)));
    uses.set(k, new Set([...(D.K || []), ...Object.values(D.cs || {}).flatMap((u) => u.k || [])]));
  }
  const needs = new Map();
  for (const [i, k] of keys.entries()) {
    const n = new Set();
    switch (kind(k)) {
      case 'vars': { const prev = keys.slice(0, i).filter((x) => kind(x) === 'vars').pop(); if (prev) n.add(prev); break; }
      case 'runtime': break;
      case 'cmp':
        of('vars', 'runtime').forEach((x) => n.add(x));
        for (const j of keys.slice(0, i)) if (kind(j) === 'cmp' && [...uses.get(k)].some((x) => built.get(j).has(x))) n.add(j);
        break;
      case 'screens': of('vars', 'runtime', 'cmp').forEach((x) => n.add(x)); break;
      case 'ids': of('vars', 'runtime', 'cmp', 'screens').forEach((x) => n.add(x)); break;
      default: keys.slice(0, i).forEach((x) => n.add(x)); // layout and anything unknown: after all before it
    }
    needs.set(k, n);
  }
  return needs;
}
export function waves(keys, batches, readData) {
  const needs = batchNeeds(keys, batches, readData), level = new Map();
  for (const k of keys) level.set(k, Math.max(-1, ...[...needs.get(k)].map((x) => level.get(x))) + 1);
  const out = [];
  for (const k of keys) (out[level.get(k)] ||= []).push(k);
  return out;
}
