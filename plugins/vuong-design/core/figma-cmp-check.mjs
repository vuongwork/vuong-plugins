// Components on Figma for figma.mjs check (plan 3b Task 7). A component variant has no source page of its own: it is
// checked against its encoding (the intent figma-cmp.mjs built it from). Its uses are checked through the screens,
// whose instances read back node by node against the source like any layer.
//
// usesOf(D, screen?) -> Set of K names a screen batch's data uses (one screen's when given): instances (i),
//   INSTANCE_SWAP icons (mi) and values (p)
// cmpVariants(st, F, screenData) -> [CmpReport] one per st.components entry (key = the K name), sorted by key:
//   { key, name (component), status (done | skippedEdited | failed | pending), batch, root, usedBy: [screen ids],
//     readback: { nodes, missing } | null, diffs: [{ o, d }], sizes: [{ o, A: [w, h], e: [w, h], stretch? } | { o, fin,
//     e: [w, h], s }], errors, pass }
//   done: pass when every node is read back, no node differs from its encoding (d, the main check mc included; a text
//   bound to a TEXT property reads back as the property's default, in one style: propertyTexts, results from before R121), every FIXED
//   size is within TOL_FRAME and a frame's HUG size within TOL_TEXT (texts TOL_TEXT) of the encoded one (not around a
//   property text that is not the default), a layer stretched to its parent (LR / TB) keeps the browser's insets in it
//   within TOL_FRAME (R122), the root as the batch left it (fin, R123) still hugs on its HUG axes and keeps its FIXED
//   sizes, and the build had no errors.
//   skippedEdited: kept as the user edited it, not checked here (pass; its screens check its instances); failed /
//   pending: fails, and every instance of it on a screen is unchecked (blockInstances).
//   screenData: { [screen id]: D } (the screen batches' data), for usedBy.
// cmpCheckOne(sres, D, key) -> { readback, diffs, sizes } on one decoded variant result (decode first)
// blockInstances(sres, D, bad) -> { sres, blocked: { [vd id]: reason } }   a copy of a screen result whose instances of a
//   component in bad (Map K name -> reason) and their layers read back as missing (entry 0): unchecked, the screen fails.
// figCmpTargets(sres, D) -> { k, targets: [vd id] }   the component of the first instance root read back on the screen
//   and every read-back instance root of it there (figCmp mutates them all); null when the screen has none.
// otherIcon(D, k) -> another icon component K name of the batch ('icon/<ref>'), or null (figSwap)
import { decode, ordOf } from './figma-check.mjs';

export const TOL_FRAME = 0.5, TOL_TEXT = 1;
const r2 = (v) => Math.round(v * 100) / 100 + 0;
const walkT = (e, fn) => { fn(e); (e.k || []).forEach((k) => walkT(k, fn)); };
const clone = (x) => JSON.parse(JSON.stringify(x));

export function usesOf(D, screen) {
  const out = new Set();
  if (!D || !Array.isArray(D.K)) return out;
  for (const sc of (D.screens || []).filter((x) => screen === undefined || x.screen === screen)) walkT(sc.T, (e) => {
    for (const x of [e.i, e.mi]) if (x !== undefined) out.add(D.K[x]);
    if (e.p) for (const v of Object.values(e.p)) if (typeof v === 'number') out.add(D.K[v]);
  });
  return out;
}

// R102: Figma lays a HUG auto-layout frame (no wrap, no space-between) out from what it holds: on axis i (0 width,
// 1 height) its in-flow children as read back plus its padding and gaps (main axis: their sum, cross axis: the
// largest). The encoded size is the browser's, and the encoder rounds the texts inside to Figma's widths without
// settling the frames around them (real Figma 2026-11-29: 478 encoded, texts 64 + 138 and gap 277.78 = 479.78 built).
// A HUG frame passes at its encoded size or at this one (a wrong padding or gap matches neither); the children's own
// sizes are checked on their own (frames here, texts on the screens). null when a child is not read back.
function hugFromKids(e, N, i) {
  const l = e.l;
  if (!l || l.wr || l.sb || !l.d) return null;
  const kids = (e.k || []).filter((k) => !k.a);
  if (!kids.length || kids.some((k) => !(N[k.o] && N[k.o].A))) return null;
  const P = l.p || [0, 0, 0, 0], pad = i ? P[0] + P[2] : P[3] + P[1];
  const ks = kids.map((k) => N[k.o].A[2 + i]);
  const main = (l.d === 'H') === (i === 0);
  return pad + (main ? ks.reduce((t, v) => t + v, 0) + (l.g || 0) * (ks.length - 1) : Math.max(...ks));
}

export function cmpCheckOne(s, D, key) {
  const sc = D.screens.find((x) => x.screen === `cmp:${key}`);
  const ord = ordOf(sc.T), N = s.N || {};
  const enc = new Map();
  walkT(sc.T, (e) => enc.set(e.o, e));
  // a text bound to a TEXT property shows the property's default in every variant (Figma has one default per set, real
  // Figma 2026-11-26): it reads back as that default, and the HUG sizes around it follow it, not the encoded text
  const P = (sc.cm && sc.cm.p) || {}, Bd = (sc.cm && sc.cm.b) || {}, bound = new Map();
  for (const [k, [ty, def]] of Object.entries(P)) if (ty === 'TEXT' && Bd[k] !== undefined) bound.set(Bd[k] ? `${sc.T.o}.${Bd[k]}` : sc.T.o, def);
  const grown = new Set();
  const up = (e) => { let g = false; for (const k of e.k || []) g = up(k) || g; if (bound.has(e.o) && e.tx !== bound.get(e.o)) g = true; if (g) grown.add(e.o); return g; };
  up(sc.T);
  // a state overlay (~pressed, ~disabled) is absolute and stretched to its parent: it grows with a grown parent
  for (const o of enc.keys()) if (o.split('.').pop().startsWith('~') && grown.has(o.slice(0, o.lastIndexOf('.')))) grown.add(o);
  const diffs = [], sizes = [], propertyTexts = [];
  for (const [o, x] of Object.entries(N)) {
    // the text itself may match (d has runs only): Figma sets a TEXT property's value in one style, so a mixed-style
    // default ("Monitor / **Dashboard**") reads back as one run (Listener 2026-11-30, component top 65/66)
    if (x.d && bound.has(o) && (x.d.text === undefined || x.d.text === bound.get(o)) && Object.keys(x.d).every((k) => k === 'text' || k === 'runs')) propertyTexts.push(o);
    else if (x.d) diffs.push({ o, d: x.d });
    const e = enc.get(o);
    if (!e || o.endsWith('#stroke') || !x.A) continue;
    const s2 = e.s || 'XX';
    // FILL follows the instance's parent: only FIXED (X) and HUG (H) sizes are the component's own. A HUG text's size
    // comes from the font's metrics in Figma: it is checked on the screens, against the source, with the model's
    // tolerances (the components page has no source). A HUG frame takes TOL_TEXT: Figma rounds the texts it holds.
    // an axis stretched to the parent (LR / TB) follows the parent: R122 below checks it against the parent instead
    const own = (i) => !(o.split('.').pop().startsWith('~') && grown.has(o)) && !(Array.isArray(e.a) && e.a[2 + i] === (i ? 'TB' : 'LR')) && (s2[i] === 'X' || (s2[i] === 'H' && e.t !== 'T' && !grown.has(o)));
    const tol = (i) => (e.t === 'T' || s2[i] === 'H' ? TOL_TEXT : TOL_FRAME);
    const far = (i, w) => w == null || Math.abs(x.A[2 + i] - w) > tol(i);
    const off = [0, 1].some((i) => own(i) && e[i ? 'h' : 'w'] != null && far(i, e[i ? 'h' : 'w']) && (s2[i] !== 'H' || e.t === 'T' || far(i, hugFromKids(e, N, i))));
    if (off) sizes.push({ o, A: [r2(x.A[2]), r2(x.A[3])], e: [e.w, e.h] });
  }
  // R122: a layer stretched to its parent (constraint LR / TB: a state overlay) keeps the browser's insets in the parent
  // as read back, whatever size the parent took (real Figma 2026-11-30: an overlay at 128.22 in a 129 wide button)
  const par = new Map();
  walkT(sc.T, (e) => (e.k || []).forEach((k) => par.set(k.o, e)));
  for (const [o, e] of enc) {
    const a = e.a, pe = par.get(o), x = N[o], y = pe && N[pe.o];
    if (!Array.isArray(a) || e.t === 'T' || !x || !x.A || !y || !y.A || sizes.some((z) => z.o === o)) continue;
    const off = [0, 1].some((i) => a[2 + i] === (i ? 'TB' : 'LR') && pe[i ? 'h' : 'w'] != null && e[i ? 'h' : 'w'] != null &&
      Math.abs(x.A[2 + i] - (y.A[2 + i] - pe[i ? 'h' : 'w'] + e[i ? 'h' : 'w'])) > TOL_FRAME);
    if (off) sizes.push({ o, A: [r2(x.A[2]), r2(x.A[3])], e: [e.w, e.h], stretch: true });
  }
  // R123: the variant root as the batch left it (fin: the readback above is taken before the set forms and its TEXT
  // defaults land): a HUG axis must still hug, a FIXED one keep its encoded size (real Figma 2026-11-30: fc/state=on
  // read back 120 wide but was left FIXED at 41.28, its text cut)
  if (Array.isArray(s.fin)) {
    const e = sc.T, s2 = e.s || 'XX', fin = s.fin;
    const off = [0, 1].some((i) => s2[i] === 'H' ? fin[i] !== 'HUG'
      : s2[i] === 'X' && (fin[i] !== 'FIXED' || (e[i ? 'h' : 'w'] != null && Math.abs(fin[2 + i] - e[i ? 'h' : 'w']) > TOL_FRAME)));
    if (off) sizes.push({ o: e.o, fin: [...fin], e: [e.w, e.h], s: s2 });
  }
  return { readback: { nodes: ord.length, missing: ord.filter((o) => !N[o]).length }, diffs, sizes, propertyTexts };
}

export function cmpVariants(st, F, screenData = {}, read) {
  const uses = Object.entries(screenData).map(([id, D]) => [id, usesOf(D, id)]);
  return Object.keys(st.components || {}).sort().map((key) => {
    const c = st.components[key];
    const name = key.split('/')[0] === 'icon' ? key : key.split('/')[0];
    const status = c.status || 'pending';
    const usedBy = uses.filter(([, u]) => u.has(key)).map(([id]) => id);
    const out = { key, name, status, batch: c.batch || null, root: c.root || null, usedBy, readback: null, diffs: [], sizes: [], errors: [] };
    if (status === 'skippedEdited') return { ...out, edited: true, pass: true };
    if (status !== 'done' || !c.result || !st.batches[c.batch]) return { ...out, ...(c.errors ? { errors: c.errors } : {}), pass: false };
    const res = read(c.result), D = read(st.batches[c.batch].data);
    const raw = (res.screens || []).find((x) => x.screen === `cmp:${key}`);
    if (!raw || !raw.nodes) return { ...out, pass: false };
    const s = decode({ screens: [clone(raw)] }, D).screens[0];
    if (raw.fin) s.fin = raw.fin;
    const one = cmpCheckOne(s, D, key);
    const errors = raw.errors || [];
    return { ...out, ...one, errors, pass: one.readback.missing === 0 && !one.diffs.length && !one.sizes.length && !errors.length };
  });
}

export function blockInstances(sres, D, bad) {
  const blocked = {};
  if (!sres || !sres.nodes || !bad.size || !Array.isArray(D.K)) return { sres, blocked };
  const sc = D.screens.find((x) => x.screen === sres.screen);
  const ord = ordOf(sc.T), out = clone(sres);
  delete out.N;
  const hit = (e, why) => walkT(e, (x) => { for (const o of [x.o, `${x.o}#stroke`]) { const i = ord.indexOf(o); if (i >= 0 && out.nodes[i]) { out.nodes[i] = 0; blocked[o] = why; } } });
  const w = (e) => {
    const k = [e.i, e.mi].find((x) => x !== undefined);
    if (k !== undefined && bad.has(D.K[k])) return hit(e, bad.get(D.K[k]));
    (e.k || []).forEach(w);
  };
  w(sc.T);
  return { sres: out, blocked };
}

export function figCmpTargets(sres, D) {
  if (!sres || !sres.nodes || !Array.isArray(D.K)) return null;
  const sc = D.screens.find((x) => x.screen === sres.screen);
  const ord = ordOf(sc.T), roots = [];
  walkT(sc.T, (e) => { if (e.i !== undefined && e.o !== sc.T.o && sres.nodes[ord.indexOf(e.o)]) roots.push(e); });
  if (!roots.length) return null;
  const k = roots[0].i;
  return { k: D.K[k], targets: roots.filter((e) => e.i === k).map((e) => e.o) };
}

export function otherIcon(D, k) {
  return (D.K || []).find((x) => x.startsWith('icon/') && x !== k) || null;
}

// cmpMutation(variants, st, read) -> { kind: 'figCmp', target, caught } | { kind, target: null, caught: null, skipped }
//   the component side of figCmp (check --mutate): the first passing built variant reads back with its root fill
//   changed (magenta added); its check must fail.
export function cmpMutation(variants, st, read) {
  const v = variants.find((x) => x.status === 'done' && x.pass);
  if (!v) return { kind: 'figCmp', target: null, caught: null, skipped: 'no passing component' };
  const c = st.components[v.key], res = read(c.result), D = read(st.batches[c.batch].data);
  const raw = clone(res.screens.find((x) => x.screen === `cmp:${v.key}`));
  const T = D.screens.find((x) => x.screen === `cmp:${v.key}`).T;
  const t = raw.nodes[0];
  raw.nodes[0] = [t[0], t[1], t[2] || 0, { ...(t[3] || {}), fills: ['#ff00ff'] }];
  const s = decode({ screens: [raw] }, D).screens[0];
  const one = cmpCheckOne(s, D, v.key);
  return { kind: 'figCmp', target: v.key, caught: one.diffs.some((x) => x.o === T.o) };
}
