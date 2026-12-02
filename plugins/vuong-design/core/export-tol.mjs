// export-tol (plan 11 Task 4): the box tolerance a design-data node carries, from allowlist entries the user approved.
//
// tolOf({ allowlist, file, screenRaw, tree, ledgerScreen }) -> { [design ID | '<ID>|<i>']: [dx, dy, dw, dh] }
//   Counts an entry only when it is approved (`approved === true`), of the figma stage (a Figma rounding the user
//   accepted), kind 'approval' or 'root', for this file, this raw IR screen id and width A, has a 4-number delta, and
//   its fingerprint still equals the fingerprint of the IR node it names in `tree` (the gate's own test, pipeline.mjs
//   sameFp). The entry's `node` is an IR path; it maps to the official ledger entry with that `node` (key: its ID) or
//   to a copy of one (`copies[].node`; key '<template ID>|<i>', the copy's own, never the template's).
//   Per node and axis: the maximum of |delta| over its entries, rounded to 0.01; an all-zero result gives no tol.
//   vuong-test widens its box threshold per axis by this amount, exactly where the user approved a rounding.
import { fingerprint, sameFp, stageOf } from './pipeline.mjs';

const r2 = (v) => Math.round(v * 100) / 100;

export function tolOf({ allowlist, file, screenRaw, tree, ledgerScreen }) {
  const idOf = new Map();
  for (const n of (ledgerScreen && ledgerScreen.nodes) || []) {
    if (n.status !== 'official') continue;
    if (n.node != null && !idOf.has(n.node)) idOf.set(n.node, n.id);
    // a list copy is a node of its own: its key is '<template ID>|<i>' (never the template's ID: that would widen every row)
    for (const c of n.copies || []) if (c.node != null && !idOf.has(c.node) && !(c.origin === 'figma' && c.status !== 'official')) idOf.set(c.node, `${n.id}|${c.i}`);
  }
  const acc = {};
  for (const e of allowlist || []) {
    if (!e || e.approved !== true || stageOf(e) !== 'figma' || (e.kind !== 'approval' && e.kind !== 'root')) continue;
    if (e.file !== file || e.screen !== screenRaw || e.width !== 'A') continue;
    if (!Array.isArray(e.delta) || e.delta.length !== 4 || !e.delta.every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
    const id = idOf.get(e.node);
    if (!id || !sameFp(e.fingerprint, fingerprint(tree, e.node))) continue;
    const t = acc[id] || (acc[id] = [0, 0, 0, 0]);
    e.delta.forEach((v, i) => { t[i] = Math.max(t[i], Math.abs(v)); });
  }
  const out = {};
  for (const [id, t] of Object.entries(acc)) { const r = t.map(r2); if (r.some((v) => v > 0)) out[id] = r; }
  return out;
}
