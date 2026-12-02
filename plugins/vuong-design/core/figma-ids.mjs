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
import { sectionCode, formatId } from './ids-format.mjs';
import { issuedIds, nextNodeId } from './ids-ledger.mjs';
import { wrapLong } from './pipeline.mjs';

export const IDS_LIMIT = 50000;
const NS = 'vuongdesign';
// the result lists at most MISS missing fids (the rest: screens[s].more, a count) and ERRS errors of ERRL characters
const MISS = 50, ERRS = 10, ERRL = 100;
// use_figma runs with figma.skipInvisibleInstanceChildren true (a Figma plugin starts with false): a hidden layer of an
// instance (a BOOLEAN-hidden icon) is then left out of children and every child index after it shifts (use_figma
// 2026-12-02: btn show-icon=false read 1 child of 2, 'no layer 1 in the instance'). Every script that walks instance
// children starts with this.
export const SHOW_HIDDEN = 'figma.skipInvisibleInstanceChildren=false;';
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
      if (c.origin === 'figma' && c.status !== 'official') continue; // a list item added by hand, not approved (or skipped)
      const g = c.node == null ? c.figma || null : fidOf(c.node, c.figma); // a list item added by hand: its Figma id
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
        if (k.origin === 'figma') continue;
        if (k.status !== 'official' || k.node == null || !String(k.node).startsWith(`${c.node}.`)) continue;
        const x = v.N[`${v.root}.${k.node.slice(c.node.length + 1)}`];
        if (x) out.push(ent(x.fid, k.id, ''));
      }
    }
  }
  // nodes added by hand in a component variant (Task 7): by their Figma id
  for (const c of (CL && CL.components) || []) for (const k of c.nodes || []) if (k.origin === 'figma' && k.status === 'official' && k.figma) out.push(ent(k.figma, k.id, ''));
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
const D=${wrapLong(JSON.stringify(D))},NS='${NS}',${FNV_JS};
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

// ---------------- scan: nodes added, copied, deleted or moved by hand (plan 6 Task 7, spec 10) ----------------
// The scan rides in the shots call (figma.mjs shots writes shots.js with the scan of the first screens) or goes alone
// (figma.mjs scan -> scan-NN.js); the serve bridge sends it as code jobs. Only screens whose IDs were written (state.json
// ids, the ids batch up to date) are scanned: before that, no node has a vid. Its code is a payload of its own, not in
// the runtime; it reads plugin data vid / vi / id and writes only `vscan` on the screen roots, never `id` nor `sig`, so the
// runtime's sig (plugin data `id` only) is unchanged by a scan.
//
// Structure hash: FNV-1a of 'type:vid:vi:x,y,w,h' per reported node in tree order (box rounded to 1 px, relative to the
// screen root's top left), each followed by '(' and its children and ')' (the nesting is in the hash, so a node moved to
// another parent at the same tree position changes it too); a node without vid counts as 'type:::x,y,w,h'. The box is
// in the hash so a node resized or moved by hand is scanned again (export takes the boxes of a screen edited by hand
// from its last scan); moving the whole screen frame changes nothing. Reported nodes: every node with a vid, and every node without one outside instances
// (a node in an instance cannot be added by hand). The children of a built icon (a node with plugin data `id` whose
// children are all vector-like without `id` / vid: createNodeFromSvg) are not walked.
//
// scanPayload(screens, { n = 1, all = false, max, full = max, k }) -> code   screens: [{ screen (ledger code, or
//   '_components:<component name>': one unit per component, its variants), root (fid, or fids: the variants), vscan
//   (false = scan even when the root's vscan equals the hash) }]. all = every screen as vscan false (scan --all).
//   Sizes are UTF-8 bytes of the JSON. The code returns { scan: n, k, screens: [r], h } (k = the key of the scan file,
//   echoed: ingest refuses a result of another file) with per screen r:
//   { screen, hash, same: true }  the hash is the vscan of every root: nothing changed since the last scan
//   { screen, hash, p, f, t }     scanned; vscan = hash written on every root (only here: a screen whose scan is not in
//                                 the result is scanned again next time)
//   { screen, hash, later: 1 }    not returned: the result would pass `max` bytes (another call scans it)
//   { screen, hash, tooBig: B }   its result alone (B bytes) is over `full` (what one call can carry): not scanned,
//                                 no vscan; never an oversize result
//   { screen, missing: 1 } | { screen, error }
//   t (tree order): [vidRest, f, q, x, y, w, h, typeCode, vi?] for a node with vid (vidRest: vid without the prefix p =
//   the screen code, 'C' for '_components'; '' = p itself), [0, f, q, x, y, w, h, type, name, plugin data id] for a node
//   without. f = fid: a number when '<f prefix><digits>' (difference to the previous number), else the string. q = index
//   of the nearest reported ancestor in t (-1 for a root). Box rounded, relative to its root's top left.
//   h = fnv of the result without h.
// decodeScan(r) -> { screen, hash, nodes: [[vid, vi, fid, parentVid, box, pf, type, o]], bare: [[type, name, fid,
//   parentVid, box, pf, o, path]] } (other results returned as they are). parentVid = vid of the nearest ancestor with a
//   vid (null for a root), pf = fid of the nearest reported ancestor ('' for a root), o = tree position, path = plugin
//   data `id` ('' = none: not built by the plugin).
// planScan(screens, { limit = SCAN_LIMIT, base = 0, first = 1, all }) -> [{ n, screens, code, bytes, est, max, full, all }]:
//   screens [{ screen, root, vscan, nodes (expected count) }] in order. Calls are not planned from node counts (the worst
//   case: a screen unchanged since its last scan answers `same` in a few bytes): ONE call carries every screen, its code
//   caps the result at `max` = what is left of the limit (the first chunk has `base` bytes less: the shots call it rides
//   in), the screens beyond come back `later`, and figma.mjs plans the next call from exactly those when the result is
//   ingested (planFollowUp). The screens are cut into more chunks only when the code itself would leave less than
//   SCAN_MIN_RESULT bytes for the result (hundreds of screens); the first chunk may then be empty. full = what one call
//   can carry without the base (a screen over it: tooBig).
// classifyScan(scan, ledger) -> { added, copies, deleted, moved, unwritten, unclear, figmaFix, lostCopies } (scan
//   decoded; ledger = the screen ledger, or the components ledger for '_components:*'); handCounts(cls) -> { added,
//   copies, deleted (+ lostCopies), moved, unwritten, unclear } (what waits for the user: an official node is never
//   counted as added):
//   - a group of nodes with the same vid + vi (a copy: Ctrl+D or copy-paste copies plugin data): the one whose fid is the
//     ledger's (entry or copy `figma`) is the original; with none known, a single unknown node is the original
//     (figmaFix: [[id, vi, fid]], the ledger gets that Figma id) and several unknown ones are asked (unclear: [{ id, vi,
//     fids }], none is taken as a copy, the page asks figmaPick); components (no Figma ids in the ledger): the first in
//     tree order. A node the ledger knows under another index is neither. The others are copies. copies =
//     the copy roots (parent not a copy) { fid, vid, vi, type, box, o, idx, kids, parentId, parentFid, id, tpl, i, sub:
//     [the copied nodes below it, same fields] }.
//   - added: nodes without vid and without plugin data `id`; nodes without vid built by the plugin (`id` = IR path)
//     whose path has no live ledger ID (the entry at that path is deleted, or there is none: a node rebuilt from the
//     HTML after its ID was deleted in Figma); a node whose path has a live ID, or waits in the ledger's `pending`, waits
//     for its vid (two with the same
//     `id` are a copy). Nodes whose vid is not in the ledger; also a node with vid + vi of a known template whose vi is
//     not a ledger copy (a copy added by hand, its vid written since). Fields as copies.
//     A node without vid whose fid is a ledger entry's: official -> unwritten [[id, vi, fid]] (its vid was cleared or
//     undone: the next ids batch writes it again, figma.mjs reads `unwritten` of the hand file); a proposed hand node
//     -> added (counted until approved); a skipped one (deleted) -> nothing.
//   - inCopy: a node added inside one list item (not a list item itself): new ID under the template's node (parent =
//     the template-side ID, loop null) with inCopy = the item's index; the page shows "added in list item i only".
//   - parentId = ID of the parent (nearest ancestor with a vid), parentFid = fid of the parent when it is itself added
//     or copied (its new ID is given first: tree order); id = ledger ID already given to that fid (an origin 'figma'
//     entry: deleted ones too, so a node the user skipped stays skipped), else null.
//   - tpl, i (screens only): a node added next to the items of a list (same parent as a node whose vid is a loop
//     template, same structure: types and nesting) or a copy of a loop template: no new ID, it is a list item with the
//     template's ID and the next index i (after the ledger copies and the items in Figma; '<prefix>.<n>' in nested
//     loops); the nodes below it take their template node's ID with the same i.
//   - deleted: IDs that should be in Figma (official html entries on the screen whose Figma id is known, i.e. written
//     there once; origin 'figma' entries; official component nodes) with no node of that vid or fid left (components:
//     in none of its variants). An official html ID never written (its node not built: the screen was kept as edited
//     by hand) is not deleted; the ids step reports it as notInFigma.
//   - moved: [{ id, from, to }] an original whose parent vid differs from the ledger parent (only when the ledger parent
//     is itself in Figma with its vid).
// applyHand(L, cls) -> { ledger, gone }   screen ledger: added / copied nodes without an ID become origin 'figma'
//   'proposed' entries (ID: the section of the parent, next number; 'L' series for a frame or group with children; a
//   node right under the screen root starts a new section), list items join their template's `copies` as { i, node:
//   null, figma, origin: 'figma', status: 'proposed' } (written only once the screen is submitted: approve makes them
//   official, copiesSkipped makes them 'deleted'; ids-ledger keeps them across runs); list items whose node is gone
//   are dropped (lostCopies); figmaFix sets the ledger Figma ids; moved entries get the Figma parent. gone = deleted
//   IDs (the ids step adds them to the report's gone).
// applyHandComponents(C, cls) -> components ledger with the added nodes as origin 'figma' proposed C-<name>-NN (the
//   number skips an ID already issued in the components ledger: ids-ledger nextNodeId).
//
// Hand file <figma>/hand-<screen>.json (figma.mjs ingest-shots / ingest-scan; read by ids.mjs --figma):
//   { v: 1, screen, hash, counts: handCounts, unwritten: [[id, vi, fid]], nodes: [decoded nodes], bare: [decoded bare] }
//   one node per line. counts = classifyScan against the ledger when the scan was ingested; the ids step classifies
//   again against the ledger it builds. A screen whose scan is 'same' keeps its file.
export const SCAN_LIMIT = IDS_LIMIT;
const TY = { FRAME: 'F', TEXT: 'T', INSTANCE: 'I', COMPONENT: 'C', COMPONENT_SET: 'S', GROUP: 'G', VECTOR: 'V', BOOLEAN_OPERATION: 'B', RECTANGLE: 'R', ELLIPSE: 'E', LINE: 'L', POLYGON: 'P', STAR: 'A', SECTION: 'X' };
const YT = Object.fromEntries(Object.entries(TY).map(([k, v]) => [v, k]));
const SCAN_JS = `${SHOW_HIDDEN}const SCN=async(D)=>{const NS='${NS}',${FNV_JS},TY=${JSON.stringify(TY)},VX={VECTOR:1,BOOLEAN_OPERATION:1,GROUP:1,STAR:1,LINE:1,ELLIPSE:1,POLYGON:1},
g=(n,k)=>n.getSharedPluginData(NS,k),R=Math.round,SC={scan:D.n,k:D.k,screens:[]};let SZ=0;
const u8=x=>{let b=0;for(let i=0;i<x.length;i++){const c=x.charCodeAt(i);b+=c<128?1:c<2048?2:c>=55296&&c<56320?(i++,4):3}return b};
for(const[s,RS,p,a]of D.s){try{const rs=[];for(const id of RS){const n=await figma.getNodeByIdAsync(id);if(n&&!n.removed)rs.push(n)}
if(!rs.length){SC.screens.push({screen:s,missing:1});continue}
const t=[],pf=(rs[0].id.match(/^\\d+:/)||[''])[0];let H=2166136261,q=0;
const ad=x=>{for(let i=0;i<x.length;i++)H=Math.imul(H^x.charCodeAt(i),16777619)},
icon=n=>g(n,'id')&&n.children&&n.children.length&&n.children.every(c=>VX[c.type]&&!g(c,'id')&&!g(c,'vid')),
bx=n=>{const b=n.absoluteBoundingBox;return b?[b.x,b.y,b.width,b.height]:[n.x||0,n.y||0,n.width||0,n.height||0]},
w=(n,par,o,inI)=>{const v=g(n,'vid'),e=!!v||!inI;let me=par;
if(e){const vi=v?g(n,'vi'):'',ty=TY[n.type]||'O',b=bx(n),f=n.id,k=pf&&f.startsWith(pf)&&/^\\d+$/.test(f.slice(pf.length))?+f.slice(pf.length):null,fv=k==null?f:k-q;
if(k!=null)q=k;const B=[R(b[0]-o[0]),R(b[1]-o[1]),R(b[2]),R(b[3])];
ad((v?ty+':'+v+':'+vi:ty+'::')+':'+B+'(');me=t.length;
t.push(v?[v==p?'':v.startsWith(p+'-')?v.slice(p.length):v,fv,par,...B,ty,...vi?[vi]:[]]:[0,fv,par,...B,n.type,String(n.name).slice(0,60),g(n,'id')])}
if(!icon(n))for(const c of n.children||[])w(c,me,o,inI||n.type=='INSTANCE');if(e)ad(')')};
for(const r of rs){const b=bx(r);w(r,-1,b,false)}
const hash=(H>>>0).toString(36);
if(!a&&rs.every(r=>g(r,'vscan')==hash)){SC.screens.push({screen:s,hash,same:true});continue}
const r={screen:s,hash,p,f:pf,t},z=u8(JSON.stringify(r));
if(SZ+z>D.max){SC.screens.push(z>D.full?{screen:s,hash,tooBig:z}:{screen:s,hash,later:1});continue}
SZ+=z;for(const x of rs)x.setSharedPluginData(NS,'vscan',hash);SC.screens.push(r)
}catch(e){SC.screens.push({screen:s,error:String(e&&e.message||e).replace(/[^ -~]/g,'?').slice(0,100)})}}
SC.h=h(JSON.stringify(SC));return SC};`;

export const scanPrefix = (screen) => (String(screen).startsWith('_components') ? 'C' : screen);
export function scanData(screens, { n = 1, all = false, max = SCAN_LIMIT, full = max, k = '' } = {}) {
  return { n, k, max, full, s: screens.map((x) => [x.screen, [].concat(x.root), scanPrefix(x.screen), all || x.vscan === false ? 1 : 0]) };
}
// the scan part as statements that leave the result in `name` (shots.js embeds it)
export const scanSnippet = (D, name = 'out.scan') => `${SCAN_JS}\n${name}=await SCN(${JSON.stringify(D)});\n`;
export function scanPayload(screens, opts = {}) {
  return `// vuong-design: scan the built screens for nodes added, copied, deleted or moved by hand (figma.mjs scan)
${SCAN_JS}
return await SCN(${JSON.stringify(scanData(screens, opts))});
`;
}

// the largest result of a screen of `nodes` nodes: per node vid rest, fid difference, parent index, box, type, vi
const SCAN_NODE = 40;
export const scanEstimate = (screens) => 40 + screens.reduce((a, x) => a + 90 + 2 * Buffer.byteLength(x.screen) + Math.ceil(((x.nodes || 0) * 1.1 + 8) * SCAN_NODE), 0);
export const SCAN_MIN_RESULT = 10000;
export function planScan(screens, { limit = SCAN_LIMIT, base = 0, first = 1, all = false, k = '' } = {}) {
  const out = [];
  const make = (xs, n, budget) => {
    const kn = k ? `${k}-${n}` : '';
    const bytes = Buffer.byteLength(scanPayload(xs, { n, all, max: 0, full: 0, k: kn }), 'utf8') + 16;
    const max = Math.max(0, budget - bytes - 80), full = Math.max(0, limit - bytes - 80);
    const code = scanPayload(xs, { n, all, max, full, k: kn });
    return { n, k: kn, screens: xs, code, bytes: Buffer.byteLength(code, 'utf8'), est: scanEstimate(xs), max, full, ...(all ? { all: true } : {}) };
  };
  let cur = [], n = first, budget = limit - base;
  for (const x of screens) {
    const t = make([...cur, x], n, budget);
    if (t.bytes + SCAN_MIN_RESULT <= budget) { cur.push(x); continue; }
    if (cur.length || budget < limit) { out.push(make(cur, n, budget)); n++; budget = limit; }
    cur = [x];
  }
  if (cur.length || !out.length) out.push(make(cur, n, budget));
  return out;
}

export function decodeScan(r) {
  if (!r || !Array.isArray(r.t)) return r;
  const nodes = [], bare = [], vidAt = [], fidAt = [];
  let q = 0;
  r.t.forEach((e, o) => {
    let f = e[1];
    if (typeof f === 'number') { q += f; f = r.f + q; }
    fidAt[o] = f;
    let pv = null;
    for (let k = e[2]; k >= 0; k = r.t[k][2]) if (vidAt[k]) { pv = vidAt[k]; break; }
    const box = e.slice(3, 7), pf = e[2] >= 0 ? fidAt[e[2]] : '';
    if (typeof e[0] === 'string') {
      const v = e[0] === '' ? r.p : e[0][0] === '-' ? r.p + e[0] : e[0];
      vidAt[o] = v;
      nodes.push([v, e[8] ?? '', f, pv, box, pf, YT[e[7]] || 'OTHER', o]);
    } else bare.push([e[7], e[8], f, pv, box, pf, o, e[9] || '']);
  });
  return { screen: r.screen, hash: r.hash, nodes, bare };
}

const VEC = new Set(['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'LINE', 'ELLIPSE', 'POLYGON']);
const kindOf = (type, kids) => (type === 'TEXT' ? 'text' : type === 'INSTANCE' ? 'instance' : VEC.has(type) ? 'icon'
  : kids && ['FRAME', 'GROUP', 'COMPONENT', 'SECTION'].includes(type) ? 'layout' : 'frame');
const last = (i) => +String(i).split('.').pop();
const prefixOfI = (i) => (String(i).includes('.') ? String(i).split('.').slice(0, -1).join('.') : '');

export function classifyScan(scan, ledger) {
  const comp = String(scan.screen).startsWith('_components');
  const items = [
    ...scan.nodes.map(([vid, vi, fid, pv, box, pf, type, o]) => ({ vid, vi: vi || '', fid, pv, box, pf, type, o, name: '', path: '' })),
    ...scan.bare.map(([type, name, fid, pv, box, pf, o, path]) => ({ vid: null, vi: '', fid, pv, box, pf, type, o, name: name || '', path: path || '' })),
  ].sort((a, b) => a.o - b.o);
  const byFid = new Map(items.map((x) => [x.fid, x]));
  const kids = new Map();
  for (const x of items) { if (!kids.has(x.pf)) kids.set(x.pf, []); kids.get(x.pf).push(x); }
  const rootOf = (x) => { let r = x; while (r.pf && byFid.has(r.pf)) r = byFid.get(r.pf); return r; };
  // ledger views: ent (ID -> entry, expect = should be in Figma with its vid), figOf (Figma id -> { id, vi, st })
  const ent = new Map(), figOf = new Map(), owner = new Map(), atPath = new Map(); // atPath: IR node path -> status
  if (comp) {
    for (const c of ledger.components || []) {
      ent.set(c.id, { id: c.id, parent: null, status: c.status, origin: 'html', node: c.node, loop: null, copies: [], expect: c.status === 'official' && c.node != null });
      owner.set(c.id, c.id);
      for (const k of c.nodes || []) {
        ent.set(k.id, { ...k, origin: k.origin || 'html', loop: null, copies: [], expect: k.status !== 'deleted' && (k.origin === 'figma' || (k.status === 'official' && k.node != null)) });
        owner.set(k.id, c.id);
        if (k.figma) figOf.set(k.figma, { id: k.id, vi: '', st: k.status });
      }
    }
  } else {
    for (const e of ledger.nodes || []) {
      // an html ID is expected in Figma once it was written there (its Figma id known): an official ID of a node not
      // built yet (the HTML changed on a screen kept as edited by hand) is not "deleted in Figma"
      ent.set(e.id, { ...e, expect: e.status !== 'deleted' && e.id !== ledger.screen && (e.origin === 'figma' || (e.status === 'official' && e.node != null && e.figma != null)) });
      if (e.origin === 'html' && e.node != null) atPath.set(e.node, e.status);
      for (const c of e.copies || []) if (c.node != null) atPath.set(c.node, e.status);
      if (e.figma) figOf.set(e.figma, { id: e.id, vi: '', st: e.status });
      for (const c of e.copies || []) if (c.figma) figOf.set(c.figma, { id: e.id, vi: String(c.i), st: c.origin === 'figma' ? c.status : e.status, hand: c.origin === 'figma' });
    }
    // nodes waiting for an answer on the page (no ID yet): not hand-made
    for (const p of ledger.pending || []) { atPath.set(p.node, 'pending'); for (const c of p.copies || []) if (c.node != null) atPath.set(c.node, 'pending'); }
  }
  // Inherited vids (real Figma): a node of an instance shows the plugin data of its main component's node until its own
  // is written. In a component unit, a vid of another component (a nested instance, e.g. two chips in a card) is
  // inherited; on a screen, a node inside a known instance (fid 'I<instance fid>;...') whose vid is a component ID the
  // screen ledger lacks (a layer of the main the HTML instance has not, e.g. a hidden icon) is inherited too. Neither is
  // a hand edit: they are left out. A node inside an instance added by hand stays with it (its instance is not known).
  const unit = comp ? ((ledger.components || []).find((c) => `_components:${c.key}` === scan.screen) || {}).id : null;
  const instOf = (fid) => { const m = /^I([^;]+);/.exec(String(fid)); return m ? m[1] : null; };
  const inherited = (x) => {
    if (x.vid == null) return false;
    if (comp) return unit != null && owner.has(x.vid) && owner.get(x.vid) !== unit;
    return !ent.has(x.vid) && /^C-/.test(x.vid) && instOf(x.fid) != null && (figOf.has(instOf(x.fid)) || (byFid.get(instOf(x.fid))?.vid != null && ent.has(byFid.get(instOf(x.fid)).vid)));
  };
  for (let k = items.length - 1; k >= 0; k--) if (inherited(items[k])) items.splice(k, 1);
  // same vid + vi (per component for '_components'), or two built nodes with the same plugin data id: one original
  // (its Figma id is the ledger's; else the only node of the group the ledger does not know), the others copies.
  // Several unknown and none known: which one keeps the ID is asked (unclear), none is a copy. A node the ledger knows
  // under another index (a list item added by hand, a copy already proposed) is neither (known).
  const dup = new Set(), known = new Set(), unclear = [], figmaFix = [];
  const groups = new Map();
  const gkey = (x) => `${comp ? rootOf(x).fid : ''}|${x.vid != null ? `v${x.vid}|${x.vi}` : `p${x.path}`}`;
  for (const x of items) if ((x.vid != null && ent.has(x.vid)) || (x.vid == null && x.path)) { const k = gkey(x); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
  for (const g of groups.values()) {
    if (g[0].vid == null) { if (g.length > 1) { const o = g.find((x) => figOf.has(x.fid)) || g[0]; for (const x of g) if (x !== o) dup.add(x); } continue; }
    const kind = (x) => { const f = figOf.get(x.fid); return !f ? 'u' : f.id === x.vid && f.vi === x.vi ? 'o' : 'k'; };
    const o = g.filter((x) => kind(x) === 'o'), u = g.filter((x) => kind(x) === 'u');
    for (const x of g) if (kind(x) === 'k') known.add(x);
    if (o.length || comp) { (o.length ? u : u.slice(1)).forEach((x) => dup.add(x)); continue; }
    if (u.length === 1) { figmaFix.push([u[0].vid, u[0].vi, u[0].fid]); continue; }
    if (u.length > 1) { unclear.push({ id: g[0].vid, vi: g[0].vi, fids: u.map((x) => x.fid) }); u.forEach((x) => known.add(x)); }
  }
  // added: no vid and not built by the plugin; a vid of another screen; a vid + vi the ledger lacks on a list node.
  // A node without vid that the ledger knows: official -> unwritten (its vid is gone: written again); a proposed hand
  // node -> added (known, counted until approved); skipped -> nothing.
  const hand = new Set(dup), unwritten = [];
  const added = [];
  for (const x of items) {
    if (dup.has(x) || known.has(x)) continue;
    if (x.vid == null) {
      const f = figOf.get(x.fid);
      if (f && ent.has(f.id)) {
        if (f.st === 'official') { if (!comp) unwritten.push([f.id, f.vi, x.fid]); continue; }
        if (f.st === 'deleted') continue;
        hand.add(x); added.push(x); continue;
      }
      // built by the plugin: waits for its vid while the ledger has a live ID at that path (proposed, or official not
      // written yet); a path whose ID is deleted, or that the ledger lacks, is a node without an ID: added (never
      // silent). Nodes the plugin adds that are not HTML nodes ('#stroke' overlays, '.g<n>' groups of infer) and the
      // components are left out.
      if (x.path && (comp || /#|\.g\d/.test(x.path) || (atPath.has(x.path) && atPath.get(x.path) !== 'deleted'))) continue;
    } else if (ent.has(x.vid)) {
      const e = ent.get(x.vid);
      if (comp || x.vi === '' || e.loop == null || (e.copies || []).some((c) => String(c.i) === x.vi)) continue;
    }
    hand.add(x);
    added.push(x);
  }
  const copyIndexAbove = (x) => { for (let p = x.pf && byFid.get(x.pf); p; p = p.pf && byFid.get(p.pf)) if (p.vid != null && !hand.has(p) && !known.has(p)) return p.vi || null; return null; };
  const rec = (x) => {
    const p = x.pf && byFid.get(x.pf);
    const f = figOf.get(x.fid);
    const sib = kids.get(x.pf) || [];
    const r = { fid: x.fid, vid: x.vid, vi: x.vi, type: x.type, name: x.name, box: x.box, o: x.o, idx: sib.indexOf(x), kids: (kids.get(x.fid) || []).length,
      parentId: p && !hand.has(p) ? (p.vid != null ? p.vid : x.pv) : (p ? null : x.pv), parentFid: p && hand.has(p) ? p.fid : null,
      id: f && f.vi === '' && ent.get(f.id) && ent.get(f.id).origin === 'figma' ? f.id : null, tpl: null, i: null, inCopy: null };
    if (f && f.vi !== '' && f.hand) { r.tpl = f.id; r.i = f.vi; }
    return r;
  };
  const shape = (x, d = 0, out = []) => { out.push(`${d}:${x.type}`); for (const k of kids.get(x.fid) || []) shape(k, d + 1, out); return out; };
  const flat = (x, out = []) => { out.push(x); for (const k of kids.get(x.fid) || []) flat(k, out); return out; };
  const taken = new Map(); // template id -> Set of i given in this scan
  const nextI = (tpl, x) => {
    const e = ent.get(tpl);
    const sv = (kids.get(x.pf) || []).filter((y) => y.vid === tpl && !hand.has(y)).map((y) => y.vi);
    const pre = (sv.find((v) => v.includes('.')) && prefixOfI(sv.find((v) => v.includes('.')))) || '';
    const tk = taken.get(tpl) || new Set();
    taken.set(tpl, tk);
    const used = [1, ...sv.filter((v) => v && prefixOfI(v) === pre).map(last), ...(e.copies || []).filter((c) => prefixOfI(c.i) === pre).map((c) => last(c.i)), ...[...tk].filter((v) => prefixOfI(v) === pre).map(last)];
    const i = `${pre ? `${pre}.` : ''}${Math.max(...used.filter(Number.isFinite)) + 1}`;
    tk.add(i);
    return i;
  };
  const loopOf = (x) => {
    // a copy of a loop template, or a node added next to list items with their structure (types and nesting)
    if (comp) return null;
    if (x.vid != null) { const e = ent.get(x.vid); return e && e.loop === e.id ? { tpl: x.vid, map: null } : null; }
    for (const y of kids.get(x.pf) || []) {
      if (y.vid == null || hand.has(y) || known.has(y)) continue;
      const e = ent.get(y.vid);
      if (!e || e.loop !== e.id || y.type !== x.type) continue;
      const a = flat(x), b = flat(y);
      if (shape(x).join() !== shape(y).join() || a.some((z) => z.vid != null)) continue;
      return { tpl: y.vid, map: new Map(a.map((z, k) => [z, b[k].vid])) };
    }
    return null;
  };
  const out = { added: [], copies: [], deleted: [], moved: [], unwritten, unclear, figmaFix, lostCopies: [] };
  const inLoop = new Map(); // node -> { tpl, i } for the nodes below a list item
  const below = (x, acc = []) => { for (const k of kids.get(x.fid) || []) if (hand.has(k)) { acc.push(k); below(k, acc); } return acc; };
  // a list item added by hand whose vid was written since: its own vid and vi (a vid of another screen: a new ID)
  const own = (z) => z.vid != null && !dup.has(z) && ent.has(z.vid);
  const tplOf = (z, r) => { const l = inLoop.get(z); if (l) { r.tpl = l.tpl; r.i = l.i; } else if (own(z)) { r.tpl = z.vid; r.i = z.vi; } return r; };
  for (const x of [...hand].sort((a, b) => a.o - b.o)) {
    const p = x.pf && byFid.get(x.pf);
    if (p && hand.has(p)) continue; // below another hand node: listed with it (sub)
    const r = rec(x);
    if (!r.tpl) {
      if (own(x)) tplOf(x, r);
      else {
        const l = loopOf(x);
        if (l) {
          r.tpl = l.tpl; r.i = nextI(l.tpl, x);
          for (const z of flat(x).slice(1)) { const t = l.map ? l.map.get(z) : z.vid; if (t && ent.has(t)) inLoop.set(z, { tpl: t, i: r.i }); }
        } else if (!comp) r.inCopy = copyIndexAbove(x);
      }
    }
    r.sub = below(x).map((z) => { const s = tplOf(z, rec(z)); if (!s.tpl) s.inCopy = r.inCopy; return s; });
    (dup.has(x) ? out.copies : out.added).push(r);
  }
  // deleted: expected IDs with no node of that vid (or fid); components: per component, in none of its variants.
  // List items added by hand (copies with origin 'figma') whose node is gone: lostCopies (no ID of their own)
  const seen = new Set(items.filter((x) => x.vid != null).map((x) => x.vid)), fids = new Set(items.map((x) => x.fid));
  const scanned = new Set(items.filter((x) => !x.pf && x.vid != null).map((x) => x.vid));
  for (const e of ent.values()) {
    if (!comp) for (const c of e.copies || []) if (c.origin === 'figma' && !fids.has(c.figma)) out.lostCopies.push({ id: e.id, i: String(c.i) });
    if (!e.expect || seen.has(e.id) || (e.figma && fids.has(e.figma))) continue;
    if (comp && !scanned.has(owner.get(e.id))) continue;
    out.deleted.push(e.id);
  }
  // moved: originals whose parent vid is not the ledger parent (the ledger parent being in Figma)
  const done = new Set();
  for (const x of items) {
    if (x.vid == null || x.vi !== '' || hand.has(x) || known.has(x) || done.has(x.vid) || x.pv == null) continue;
    const e = ent.get(x.vid);
    if (!e || e.parent == null) continue;
    done.add(x.vid);
    const pe = ent.get(e.parent);
    if (!pe || !(pe.expect || (comp && !owner.has(pe.id)) || pe.id === ledger.screen) || !seen.has(e.parent)) continue;
    if (x.pv !== e.parent) out.moved.push({ id: x.vid, from: e.parent, to: x.pv });
  }
  out.deleted.sort();
  return out;
}
// notInFigma(scan, ledger, skip) -> [ID]   html IDs of the screen ledger whose node the scan does not have: no node with
//   that vid, nor with its Figma id, nor a built node with its IR path (plugin data `id`). That is a node the HTML has
//   and Figma does not yet (the HTML changed on a screen kept as edited by hand: figma.mjs plan --force builds it). The
//   screen root, deleted IDs, IDs in `skip` (deleted in Figma) and nodes inside an instance (not scanned) are left out.
export function notInFigma(scan, ledger, skip = []) {
  const vids = new Set((scan.nodes || []).map((x) => x[0]));
  const fids = new Set([...(scan.nodes || []).map((x) => x[2]), ...(scan.bare || []).map((x) => x[2])]);
  const paths = new Set((scan.bare || []).map((x) => x[7]).filter(Boolean));
  const no = new Set(skip);
  return (ledger.nodes || []).filter((e) => e.origin === 'html' && e.status !== 'deleted' && e.node != null && e.id !== ledger.screen && !no.has(e.id)
    && !(e.cmp && e.cmp.node !== e.cmp.id) && !vids.has(e.id) && !(e.figma && fids.has(e.figma)) && !paths.has(e.node)).map((e) => e.id).sort();
}
// counts for the report / hand file: what waits for the user (an official node is never counted as added)
export const handCounts = (cls) => ({ added: cls.added.length, copies: cls.copies.length, deleted: cls.deleted.length + cls.lostCopies.length, moved: cls.moved.length,
  unwritten: cls.unwritten.length, unclear: cls.unclear.length });

const clone = (x) => JSON.parse(JSON.stringify(x));
const fpOf = (r, parent) => JSON.stringify(['figma', r.type, r.name, parent || '', r.kids, r.idx]);
const handItems = (cls) => [...cls.added, ...cls.copies].flatMap((r) => [r, ...(r.sub || [])]).sort((a, b) => a.o - b.o);
const cmpI = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let k = 0; k < Math.min(x.length, y.length); k++) if (x[k] !== y[k]) return x[k] - y[k]; return x.length - y.length; };

export function applyHand(ledger, cls) {
  const L = clone(ledger), scr = L.screen;
  L.sections ??= {};
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  // the Figma id of a node met once, not in the ledger yet
  for (const [id, vi, fid] of cls.figmaFix || []) {
    const e = byId.get(id);
    if (!e) continue;
    if (!vi) e.figma = fid; else { const c = (e.copies || []).find((x) => String(x.i) === vi && x.node != null); if (c) c.figma = fid; }
  }
  // list items added by hand whose node is gone: dropped (they have no ID of their own)
  for (const { id, i } of cls.lostCopies || []) { const e = byId.get(id); if (e) e.copies = e.copies.filter((c) => !(c.origin === 'figma' && String(c.i) === i)); }
  const idOf = new Map(); // fid -> ID
  const nameOf = (r) => r.name || (r.vid && byId.get(r.vid) ? byId.get(r.vid).name : '') || r.type.toLowerCase();
  for (const r of handItems(cls)) {
    const parent = r.parentFid != null && idOf.has(r.parentFid) ? idOf.get(r.parentFid) : r.parentId;
    if (r.tpl) {
      // a list item: the template's ID with index i, proposed until the screen is submitted (never written before)
      const e = byId.get(r.tpl);
      if (!e) continue;
      e.copies ??= [];
      if (!e.copies.some((c) => String(c.i) === r.i)) { e.copies.push({ i: r.i, node: null, figma: r.fid, origin: 'figma', status: 'proposed' }); e.copies.sort((a, b) => cmpI(a.i, b.i)); }
      idOf.set(r.fid, r.tpl);
      continue;
    }
    if (r.id) { idOf.set(r.fid, r.id); continue; }
    const name = nameOf(r), layout = kindOf(r.type, r.kids) === 'layout';
    let code = parent && parent !== scr && String(parent).startsWith(`${scr}-`) ? String(parent).slice(scr.length + 1).split('-')[0] : null;
    let id;
    if (!code || !L.sections[code]) {
      code = sectionCode(name, new Set(Object.keys(L.sections)));
      L.sections[code] = { name, root: null, next: 1, nextL: 1 };
      id = `${scr}-${code}`;
    } else {
      const sec = L.sections[code];
      do id = formatId({ screen: scr, section: code, n: layout ? sec.nextL++ : sec.next++, layout }); while (byId.has(id));
    }
    const e = { id, kind: kindOf(r.type, r.kids), status: 'proposed', parent: parent || scr, loop: null, optional: false, fp: fpOf(r, parent), origin: 'figma', node: null, figma: r.fid, cmp: null, name, copies: [], ...(r.inCopy ? { inCopy: r.inCopy } : {}) };
    L.nodes.push(e); byId.set(id, e); idOf.set(r.fid, id);
  }
  for (const m of cls.moved) { const e = byId.get(m.id); if (e) e.parent = m.to; }
  return { ledger: L, gone: [...cls.deleted] };
}

export function applyHandComponents(components, cls) {
  const C = clone(components);
  const comps = new Map(C.components.map((c) => [c.id, c]));
  const ownerOf = new Map(C.components.flatMap((c) => [[c.id, c], ...c.nodes.map((k) => [k.id, c])]));
  const idOf = new Map(), taken = issuedIds(C);
  for (const r of handItems(cls)) {
    const parent = r.parentFid != null && idOf.has(r.parentFid) ? idOf.get(r.parentFid) : r.parentId;
    if (r.id) { idOf.set(r.fid, r.id); continue; }
    const c = ownerOf.get(parent) || comps.get(parent);
    if (!c) continue;
    const id = nextNodeId(c, taken);
    const src = r.vid && ownerOf.get(r.vid) ? ownerOf.get(r.vid).nodes.find((k) => k.id === r.vid) : null;
    c.nodes.push({ id, kind: kindOf(r.type, r.kids), status: 'proposed', parent, fp: fpOf(r, parent), node: null, name: r.name || (src && src.name) || r.type.toLowerCase(), origin: 'figma', figma: r.fid });
    ownerOf.set(id, c); idOf.set(r.fid, id);
  }
  for (const m of cls.moved) { const c = ownerOf.get(m.id); const k = c && c.nodes.find((x) => x.id === m.id); if (k) k.parent = m.to; }
  return C;
}

// a scan result of job { n, screens: [screen] } -> [problem]
export function validateScanResult(res, job) {
  if (!isObj(res)) return ['not an object'];
  const bad = [];
  if (res.scan !== job.n) bad.push(`scan is ${JSON.stringify(res.scan)}, expected ${job.n}`);
  else if ((res.k || '') !== (job.k || '')) return [`result of another scan file (key ${JSON.stringify(res.k)}, this plan's is ${JSON.stringify(job.k)}): send this plan's file again`];
  if (!Array.isArray(res.screens)) return [...bad, 'screens is not an array'];
  const seen = new Set();
  for (const [k, r] of res.screens.entries()) {
    if (!isObj(r) || typeof r.screen !== 'string') { bad.push(`screens[${k}]: no screen`); continue; }
    if (!job.screens.includes(r.screen)) { bad.push(`screens[${k}]: ${r.screen} is not in this scan`); continue; }
    if (seen.has(r.screen)) bad.push(`screens[${k}]: ${r.screen} twice`);
    seen.add(r.screen);
    if (r.missing || typeof r.error === 'string') continue;
    if (typeof r.hash !== 'string') bad.push(`${r.screen}: hash is missing`);
    if (r.same === true || r.later === 1 || Number.isInteger(r.tooBig)) continue;
    if (typeof r.p !== 'string' || typeof r.f !== 'string' || !Array.isArray(r.t)) { bad.push(`${r.screen}: not { p, f, t }`); continue; }
    r.t.forEach((e, i) => {
      const ok = Array.isArray(e) && (typeof e[1] === 'number' || typeof e[1] === 'string') && Number.isInteger(e[2]) && e[2] < i && e[2] >= -1
        && e.slice(3, 7).every((v) => typeof v === 'number') && (typeof e[0] === 'string' ? typeof e[7] === 'string' : e[0] === 0 && typeof e[7] === 'string');
      if (!ok) bad.push(`${r.screen}.t[${i}]: not a scanned node`);
    });
  }
  for (const s of job.screens) if (!seen.has(s)) bad.push(`screen ${s} is missing`);
  return bad;
}

// the hand file: keys in a fixed order, one node per line
export function handText(h) {
  const J = (x) => JSON.stringify(x);
  const rows = (xs) => (xs.length ? `[\n${xs.map((x) => `  ${J(x)}`).join(',\n')}\n ]` : '[]');
  return `{"v":1,"screen":${J(h.screen)},"hash":${J(h.hash)},"counts":${J(h.counts || null)},"unwritten":${J(h.unwritten || [])},\n "nodes":${rows(h.nodes)},\n "bare":${rows(h.bare)}\n}\n`;
}
