// The `ids` batches (plan 6 Task 6, spec 9 / 9.1): write the official IDs of the ID ledger onto the built Figma nodes.
// Pure (no file access): figma.mjs plan reads the ledger and the batch results, ingest writes the ledger back.
//
// Each node of an official entry is found by its Figma node id (fid) with figma.getNodeByIdAsync and gets the shared
// plugin data (namespace vuongdesign) `vid` = the ID and `vi` = the loop copy index ('' on a template / a node outside
// loops), and its layer name becomes '<ID> <name>' ('<ID> [i] <name>' on a copy). The previous prefix (from the node's
// old vid / vi, or the new prefix itself) is taken off first, so a batch sent again never stacks prefixes. A variant
// component inside a component set keeps its name: Figma reads the variant properties from it ('state=on').
// The batch never writes plugin data `id` nor `sig`: the runtime's sig reads only `id` of the layers (and no layer
// name), so writing IDs never makes a screen look edited by hand. No screen is built again for its IDs.
//
// idsEntries(ledger, N) -> [[fid, vid, vi, name]]   one screen: N = { [IR node path]: { fid } } (figma-check decode of
//   the screen's batch result) or null when the screen has no readback (edited by hand: the ledger's `figma` ids are
//   used). Only `official` entries; a template then its copies (vi = copy i). origin 'figma' entries by their ledger
//   `figma`. Entries without a Figma node are left out. name = the layer name prefix '<vid>' or '<vid> [<vi>]'.
// componentEntries(componentsLedger, variants) -> entries   variants: [{ name (components.json name), root (the
//   variant's template root path, D.screens[].T.o of the cmp batch), N }]. Every variant of a component gets the
//   component ID on its root and C-x-NN on the node at the same path below the root as the ledger's template node.
// idsPayload(jobs, n) -> code   jobs: [{ screen (screen code or '_components'), entries }]. The code returns
//   { ids: n, screens: { [screen]: { k, n (nodes written), missing: [fid], more? } }, errors: [{ s, f, msg }],
//   errMore?, h }: k echoes the job's hash (jobHash of its entries, sent in the code), so a result of another plan's
//   batch with the same number is refused at ingest; at most 50 missing fids listed in the whole result (beyond:
//   `more` = how many more of that screen), 10 errors (beyond: errMore, a count), each message printable ASCII cut
//   to 100 characters; h = fnv of the result without h (as a screen batch's loader).
// planIdsBatches(jobs, { limit }) -> [{ key: 'ids-NN', n, code, data: { n, jobs }, bytes, est, screens }]   jobs in
//   order, cut at screen boundaries so that code bytes + estimated result bytes (50 missing fids, 10 errors) stay
//   within limit (IDS_LIMIT 50 000). A single screen above the limit is left out and pushed to `skipped` when that
//   array is given (figma.mjs plan warns), else it throws.
// validateIdsResult(res, jobs, n) -> [problem]
// jobHash(entries) -> hash recorded in state.json ids[screen] once the screen's batch has no missing node and no error.
// ledgerFigma(L, entries, skip) -> changed?   writes the fids of entries (not in `skip`) into the screen ledger:
//   entry `figma` (template) / copies[].figma.
import { createHash } from 'node:crypto';

export const IDS_LIMIT = 50000;
const NS = 'vuongdesign';
// the result lists at most MISS missing fids (the rest: screens[s].more, a count) and ERRS errors of ERRL characters
const MISS = 50, ERRS = 10, ERRL = 100;
const FNV_JS = 'h=s=>{let x=2166136261;for(let i=0;i<s.length;i++)x=Math.imul(x^s.charCodeAt(i),16777619);return(x>>>0).toString(36)}';
const prefixOf = (vid, vi) => (vi ? `${vid} [${vi}]` : vid);
const ent = (fid, vid, vi) => [fid, vid, vi, prefixOf(vid, vi)];

export function idsEntries(L, N) {
  const out = [];
  const fidOf = (node, figma) => (N ? (node != null && N[node] ? N[node].fid : null) : figma || null);
  for (const e of L.nodes || []) {
    if (e.status !== 'official') continue;
    const f = e.origin === 'figma' ? e.figma : fidOf(e.node, e.figma);
    if (f) out.push(ent(f, e.id, ''));
    if (e.origin === 'figma') continue;
    for (const c of e.copies || []) {
      const g = fidOf(c.node, c.figma);
      if (g) out.push(ent(g, e.id, String(c.i)));
    }
  }
  return out;
}

export function componentEntries(CL, variants) {
  const out = [];
  for (const c of (CL && CL.components) || []) {
    if (c.status !== 'official' || c.node == null) continue;
    for (const v of variants.filter((x) => x.name === c.key)) {
      const r = v.N[v.root];
      if (r) out.push(ent(r.fid, c.id, ''));
      for (const k of c.nodes || []) {
        if (k.status !== 'official' || k.node == null || !String(k.node).startsWith(`${c.node}.`)) continue;
        const x = v.N[`${v.root}.${k.node.slice(c.node.length + 1)}`];
        if (x) out.push(ent(x.fid, k.id, ''));
      }
    }
  }
  return out;
}

export const jobHash = (entries) => createHash('sha1').update(JSON.stringify(entries.map((e) => e.slice(0, 3)))).digest('hex').slice(0, 16);

// [screen, vid prefix, fid prefix, [[fid | number, vid rest, vi?]]]: a vid starting with the prefix is sent without
// it; the fids '<pf><digits>' (the most common pf) go first, ascending, each as the difference to the one before
// (the first: its number), the other fids after them as strings
function compact(job) {
  const p = job.screen === '_components' ? 'C' : job.screen;
  const cnt = new Map();
  for (const [f] of job.entries) { const m = /^(\d+:)\d+$/.exec(f); if (m) cnt.set(m[1], (cnt.get(m[1]) || 0) + 1); }
  const pf = [...cnt].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const num = (f) => (pf && f.startsWith(pf) && /^\d+$/.test(f.slice(pf.length)) ? +f.slice(pf.length) : null);
  const xs = job.entries.map(([f, v, i]) => ({ f, k: num(f), v: v === p ? '' : v.startsWith(`${p}-`) ? v.slice(p.length) : v, i }));
  const nums = xs.filter((x) => x.k != null).sort((a, b) => a.k - b.k), strs = xs.filter((x) => x.k == null);
  let q = 0;
  const E = [...nums.map((x) => { const d = x.k - q; q = x.k; return [d, x.v, x.i]; }), ...strs.map((x) => [x.f, x.v, x.i])].map((t) => (t[2] ? t : t.slice(0, 2)));
  return [job.screen, job.hash || jobHash(job.entries), p, pf, E];
}

export function idsPayload(jobs, n) {
  const D = { n, j: jobs.map(compact) };
  return `// vuong-design: official IDs onto the built nodes (figma.mjs ids batch)
const D=${JSON.stringify(D)},NS='${NS}',${FNV_JS};
const out={ids:D.n,screens:{},errors:[]};let M=0;
for(const[s,k,p,pf,E]of D.j){const r={k,n:0,missing:[]};out.screens[s]=r;let q=0;
for(const[f0,v0,i='']of E){const f=typeof f0=='number'?pf+(q+=f0):f0,v=v0==''||v0[0]=='-'?p+v0:v0,pre=i?v+' ['+i+']':v;
try{const n=await figma.getNodeByIdAsync(f);if(!n||n.removed){if(M<${MISS}){r.missing.push(f);M++}else r.more=(r.more||0)+1;continue}
const ov=n.getSharedPluginData(NS,'vid'),oi=n.getSharedPluginData(NS,'vi'),old=ov?(oi?ov+' ['+oi+']':ov):'';
n.setSharedPluginData(NS,'vid',v);n.setSharedPluginData(NS,'vi',i);
if(!(n.type=='COMPONENT'&&n.parent&&n.parent.type=='COMPONENT_SET')){let m=n.name;
for(const x of[old,pre])if(x&&(m==x||m.startsWith(x+' '))){m=m.slice(x.length+1);break}
n.name=m?pre+' '+m:pre}
r.n++}catch(e){if(out.errors.length<${ERRS})out.errors.push({s,f,msg:String(e&&e.message||e).replace(/[^ -~]/g,'?').slice(0,${ERRL})});else out.errMore=(out.errMore||0)+1}}}
out.h=h(JSON.stringify(out));return out;
`;
}

// the largest result: per screen its key, hash and counts (digits of the node count), MISS missing fids listed (the
// longest of the batch), ERRS errors whose message (printable ASCII, ERRL characters) may double when escaped, errMore
const estimate = (jobs) => {
  const fl = Math.max(0, ...jobs.flatMap((j) => j.entries.map(([f]) => Buffer.byteLength(f))));
  const sl = Math.max(0, ...jobs.map((j) => Buffer.byteLength(j.screen)));
  return 80 + jobs.reduce((a, j) => a + Buffer.byteLength(j.screen) + 70 + 2 * String(j.entries.length).length, 0) + MISS * (fl + 3)
    + ERRS * (sl + fl + 2 * ERRL + 30) + 30;
};

const pad = (n) => String(n).padStart(2, '0');
export function planIdsBatches(jobs, { limit = IDS_LIMIT, skipped = null } = {}) {
  const out = [];
  const make = (js, n) => {
    const code = idsPayload(js, n);
    return { key: `ids-${pad(n)}`, n, code, data: { n, jobs: js }, bytes: Buffer.byteLength(code, 'utf8'), est: estimate(js), screens: js.map((j) => j.screen) };
  };
  let cur = [];
  for (const j of jobs) {
    const one = make([j], out.length + 1);
    if (one.bytes + one.est > limit) {
      const msg = `the IDs of ${j.screen} alone need ${one.bytes + one.est} bytes, over ${limit}`;
      if (!skipped) throw new Error(msg);
      skipped.push({ screen: j.screen, msg });
      continue;
    }
    const t = make([...cur, j], out.length + 1);
    if (cur.length && t.bytes + t.est > limit) { out.push(make(cur, out.length + 1)); cur = [j]; } else cur.push(j);
  }
  if (cur.length) out.push(make(cur, out.length + 1));
  return out;
}

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
export function validateIdsResult(res, jobs, n) {
  if (!isObj(res)) return ['not an object'];
  const bad = [];
  if (res.ids !== n) bad.push(`ids is ${JSON.stringify(res.ids)}, expected ${n}`);
  if (!isObj(res.screens)) return [...bad, 'screens is not an object'];
  if (!Array.isArray(res.errors) || !res.errors.every((x) => isObj(x) && typeof x.msg === 'string')) bad.push('errors is not a list of { s, f, msg }');
  if (res.errMore !== undefined && !(Number.isInteger(res.errMore) && res.errMore > 0)) bad.push('errMore is not a count');
  for (const s of Object.keys(res.screens)) if (!jobs.some((j) => j.screen === s)) bad.push(`screens.${s}: not in this batch`);
  for (const j of jobs) {
    const r = res.screens[j.screen];
    if (!isObj(r)) { bad.push(`screen ${j.screen} is missing`); continue; }
    const k = j.hash || jobHash(j.entries);
    if (r.k !== k) { bad.push(`screens.${j.screen}: result of another ids batch (job hash ${JSON.stringify(r.k)}, this plan's is ${k}): send this plan's ids batch file again`); continue; }
    if (!Number.isInteger(r.n) || r.n < 0) bad.push(`screens.${j.screen}.n is not a count`);
    if (!Array.isArray(r.missing)) { bad.push(`screens.${j.screen}.missing is not an array`); continue; }
    if (r.more !== undefined && !(Number.isInteger(r.more) && r.more > 0)) bad.push(`screens.${j.screen}.more is not a count`);
    const fids = new Set(j.entries.map((e) => e[0]));
    for (const f of r.missing) if (!fids.has(f)) bad.push(`screens.${j.screen}.missing: ${JSON.stringify(f)} is not a node of this batch`);
    const nm = r.missing.length + (r.more || 0);
    if (Number.isInteger(r.n) && r.n + nm > j.entries.length) bad.push(`screens.${j.screen}: ${r.n} written + ${nm} missing, the batch has ${j.entries.length} nodes`);
  }
  return bad;
}

export function ledgerFigma(L, entries, skip = new Set()) {
  const byId = new Map((L.nodes || []).map((e) => [e.id, e]));
  let changed = false;
  for (const [f, vid, vi] of entries) {
    if (skip.has(f)) continue;
    const e = byId.get(vid);
    if (!e || e.origin === 'figma') continue;
    const t = vi ? (e.copies || []).find((c) => String(c.i) === vi) : e;
    if (t && t.figma !== f) { t.figma = f; changed = true; }
  }
  return changed;
}
