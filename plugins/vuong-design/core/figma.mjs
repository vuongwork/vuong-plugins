#!/usr/bin/env node
// Figma CLI (plan 3 Task 7). The script never calls Figma: it prepares `use_figma` calls, takes their results back, and
// verifies the real Figma screens with the plan 1-2 verifier (README "Figma CLI").
//
//   plan|serve|check with --project <vd-project.json> whose "source" is Figma, plan --ds / check --out on a ds folder whose
//   ir.json or report.json says source 'figma' (whatever the other flags): exit 2 and the FIGMA_PART2 sentence (project-file.mjs);
//   building and editing in Figma for such a project comes with part 2.
//   node core/figma.mjs plan   --ds <ds.mjs output folder> --out <dir> [--page Screens] [--max-calls 40] [--force <screen>]... [--redo] [--prof] [--no-components] [--no-arrange] [--cmp-page Components] [--ids <dir>] [--theme <mode>=<page.html>]...
//   --theme Dark=dark.html: the colour custom properties of that page's :root become the mode "Dark" of the Role
//   collection (figma-vars.mjs themeColors); the default mode is then named Light
//   node core/figma.mjs ingest --out <dir> --result <file> [--batch vars-NN | batch-NN | N]
//   node core/figma.mjs left --out <dir>   exit 1 while a closing job (layout, ids) is still to send (closingLeft)
//   node core/figma.mjs shots --out <dir> [--ids <dir>] [--all]; ingest-shots --out <dir> --result <file> [--ids <dir>]; shots-clean --out <dir>
//   node core/figma.mjs scan --out <dir> [--ids <dir>] [--all]; ingest-scan --out <dir> --result <file> [--ids <dir>]
//   node core/figma.mjs serve  --out <dir> [--file <Figma file name> [--renamed]] [--send <keys>|run|pending]... [--shots] [--scan] [--port 8787] [--wait <s>]
//   node core/figma.mjs check  --out <dir> [--mutate] [--allowlist <json>] [--html <file>] [--root <sel>] [--widen <sel>]
//        [--name <sel>] [--widen-by <px>] [--viewport <px>] [--no-webfonts] [--tol-frame <px>] [--tol-text <px>] [--tol-model <px>] [--tol-text-round <px>]
//
// Everything is written to <out>/figma/ (README "Figma CLI" has the file table):
//   vars-NN.js (figma-vars.mjs varsPayload, in order), batch-NN.js (planBatches code: runtime + data) and batch-NN.data.json
//   (its data D, for check), state.json, result-<key>.json (ingested results), shot-<screen>.png (saved by the AI),
//   report.json, report.html.
// plan: encodes every screen of the ds output (spec-norm-<id>.json, token-map.json, tokens.json, ir.json svgDefs / W)
//   and writes the batches; vars batches first. A batch already 'done' with the same code is kept as is (not written
//   again) unless --redo; numbering is stable for the same input (screen batches 1.., vars batches 1.. in file names;
//   a vars result carries its 0-based `batch`). --force <screen> (repeatable or comma-separated) puts the screen in
//   D.force: the runtime rebuilds it even when edited by hand; a screen named in --force is always sent (never kept,
//   also when the same --force built the same data before). --prof sets D.prof in the screen batches: the runtime returns
//   prof, ms per phase summed over the batch (ingest prints it and keeps it in state.batches[key].prof). After the screen
//   batches: the layout job layout.js (figma-layout.mjs: the frames into Mobile / Desktop sections, one per module;
//   --no-arrange: none). Prints the estimate (use_figma calls = vars + screen
//   batches still to send, get_screenshot calls = their screens, KB) and the batches for this run: in order, while
//   use_figma + get_screenshot calls stay within --max-calls (default 40); it stops at a batch boundary
//   (state.run.stopBefore) and warns when the whole plan needs more.
// ingest: validates a BatchResult (screen batch: README "Figma runtime"; vars batch: README "Figma variables"), copies
//   it to result-<key>.json and merges it into state.json. Malformed JSON or shape -> exit 2, state unchanged. Vars
//   batch: 'done', or 'failed' with its errors when `errors` is not empty. Screen batch: 'failed' when a screen's root
//   failed, else 'done'; per screen status 'done' (built), 'skippedEdited' (edited: true, kept by the runtime) or
//   'failed', with root, sig, extra (further frames), errors, fontMissing, unbound counts. A screen built ('done') with
//   IDs deleted in Figma in its ledger (state.json idsDir): those IDs let their node path go (ids-ledger releaseBuilt),
//   so its rebuilt nodes get new IDs on the next ids run.
// check: captures the source page again (the ds run's --html / --root / --widen / --no-webfonts from its report.json;
//   flags override), rebuilds inferred / modelled / target specs (exit 2 when a target differs from spec-norm-<id>.json
//   on disk: the source changed since ds.mjs), renders the local proxies as pipeline.runScreen does, and verifies each
//   screen with the Figma readback as the built proxy (figma-check.mjs figmaProxy, mark 'figma-real'): in the modelled
//   role, or the norm role when the screen has applied norm records. Crops at A on shot-<screen>.png, rescaled to
//   device scale 2 from its own scale (png width / W_A); no screenshot -> crop skipped (screen fails). A screen with no
//   readback (pending, failed, skippedEdited) has no Figma boxes: every node unchecked. Adds per screen the Figma
//   section (proxy vs Figma, unread checks, fontMissing, unbound, errors) to report.json / report.html. --mutate: the
//   four readback mutations of mutate.mjs (FIG_KINDS); a missed one fails the run.
// shots (T8): get_screenshot caps at a node's native size (1x). shots writes shots.js: on page _vd-shots (created when
//   missing, old children removed) a clone of every built screen frame (state.json roots), rescale(2), in a row;
//   returns { page, clones: { screen: id }, sizes: { screen: [w, h] }, missing, errors }. The Screens page is not
//   changed. ingest-shots records it in state.shots and prints the get_screenshot calls (maxDimension = the clone's
//   larger side = 2 x the frame's) -> shot-<screen>.png; shots-clean writes shots-clean.js (removes the clones and the page).
// scan (plan 6 Task 7, spec 10; payload and formats in figma-ids.mjs): the screens whose IDs were written (state.json
//   ids, their ids batch up to date) and the built component variants ('_components') are scanned for nodes added,
//   copied, deleted or moved by hand. No extra call when nothing changed: shots.js carries the scan of every screen to check;
//   in Figma a screen whose structure hash equals the root's plugin data vscan answers `same`, the others are returned
//   while the result stays within the call's 50 000 B, the rest come back `later` (no vscan written). Calls are never
//   planned from node counts: ingest-shots / ingest-scan plan scan-02.js, ... for exactly the `later` screens (printed;
//   serve sends them in the same run).
//   `scan` writes scan-NN.js alone (re-scan without shots). ingest-shots / ingest-scan check the scan part (result hash h)
//   and write <out>/figma/hand-<screen>.json per scanned screen (a screen with `same` keeps its file); the ids step reads
//   them (ids.mjs --figma <out>). state.json scanJobs = { 'scan-NN': { n, file, screens, status } } and scanTooBig = { [screen]:
//   root scanned } (a screen reported tooBig, cleared by its next full or same scan); plan records the
//   ledger folder in state.json idsDir (--ids overrides). The scan writes vscan on a root only when it returns that
//   screen's nodes; if that result is then lost or refused, the next scan would see `same`: run `scan --all` (scans every
//   screen whatever its vscan) and ingest its results. serve --scan (and --shots) sends the scan as code jobs scan-NN.
//   The scan file's key k (state.json scanJobs) is echoed by its result: a result of an older scan file is refused.
//   A scan file planned but not ingested when the next one is planned: its screens are scanned whatever their vscan.
//   A node whose vid was cleared in Figma (hand file `unwritten`) is sent again by the next ids batch, once
//   (state.json ids[screen].unw). A screen whose scan alone is over one call is reported (tooBig), not scanned.
// plan --force <screen> with official IDs of nodes added by hand in Figma (origin 'figma') warns with those IDs (all in
//   <out>/figma/force-lost.json): the rebuild from the HTML removes the nodes. They go to state.json lostHand and are
//   never sent again; the scan after the rebuild offers them as deleted on the ID page.
// plan and <out>/figma/rebuild.json (plan 8, written by approve.mjs --figma, read through gates.mjs readRebuild; next.mjs
//   prints the plan --force for it): when the file has no "used" and this --force names every screen of it that exists in
//   the ds run, and `cmp:<name>` for every component of it that exists, plan writes it again with "used": ISO (other keys
//   kept) so next.mjs does not print it again; a screen or component it names that no longer exists is ignored (warning).
//   A --force that misses one: file unchanged, warning "rebuild.json also asks for <S> (not in --force)" (only while the file
//   is pending; an older one, readRebuild state 'older', is left unchanged with no warning).
//   A screen planned with --force records hash0 (its hash without the force) in state.json: the next plan without --force
//   keeps it once built (not "changed since they were sent"); a state without hash0 compares by hash only. A kept screen
//   gets this plan's hash and hash0, so a later --force of the same screen is planned again (not skipped).
// serve (Figma bridge): sends the named batches (--send: comma-separated keys such as runtime,batch-01; `run` = the
//   plan's this-run list; `pending` = every batch not done) through the local Figma Desktop plugin (figma-plugin/,
//   figma-bridge.mjs) instead of use_figma, in plan order, and ingests each result as it arrives (the same checks as
//   ingest). --shots then exports every built screen frame at 2x (PNG, the frame's own bounds) to shot-<screen>.png, with
//   no clone page. The first failed job stops the run. Appends the run's timings and bytes to runs.jsonl. Nothing is
//   sent without --send or --shots. Exit 0 all jobs ok, 1 a job failed, 2 usage / no plugin connected.
//   Target file: jobs go only to a plugin open in the Figma file named --file (two plugin windows in files of that name
//   stop the run). The first run that reaches the plugin records the name in state.json (figmaFile); later runs use it
//   and refuse another --file (the plan's state is that file's), unless --renamed says the same file has a new name.
// Exit codes: 0 every screen passes the gate (and no mutation missed), 1 otherwise, 2 usage / setup / malformed input.
import { parseArgs } from 'node:util';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync, appendFileSync } from 'node:fs';
import { join, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { UsageError, readAllowlist, runVerdict } from './layout.mjs';
import { wrapLong, PAYLOAD_LIMIT } from './pipeline.mjs';
import { writeScript, readResult, carrierInstallCode, carriersCleanCode } from './figma-carrier.mjs';
import { waves } from './figma-waves.mjs';
import { encodeScreen, planBatches, newTables, OversizeError, batchData, compactIds, jsLiteral, fnv } from './figma-encode.mjs';
import { varsPayload, varNames, varsPlan, themeColors } from './figma-vars.mjs';
import { ordOf, decode, expandNodes, figmaProxy, shotAtDsf, proxyVsFigma, effectNodes, pngSize } from './figma-check.mjs';
import { startBridge, BRIDGE_PORT } from './figma-bridge.mjs';
import { installPlugin, installLines } from './figma-plugin-install.mjs';
import { cmpEncode } from './figma-cmp.mjs';
import { stateTokens } from './states.mjs';
import { timed } from './runs.mjs';
import { readProject, sourceKind, FIGMA_PART2 } from './project-file.mjs';
import { cmpState, openQuestions, failingScreens, readRebuild } from './gates.mjs';
import { SHOW_HIDDEN, idsEntries, componentEntries, jobHash, planIdsBatches, validateIdsResult, ledgerFigma, planScan, scanData, scanSnippet, decodeScan, classifyScan, validateScanResult, handText, handCounts } from './figma-ids.mjs';
import { readLedger, writeLedger, releaseBuilt } from './ids-ledger.mjs';
import { screenCode } from './ids-format.mjs';
import { layoutCode, layoutPlan } from './figma-layout.mjs';

const RUNTIME = readFileSync(new URL('./figma-runtime.js', import.meta.url), 'utf8');
const shaOf = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);
// The runtime is installed once in the file (runtime.js: figma.root shared plugin data NS / rt, version in rtv). A screen
// batch is its data D plus a loader that checks the installed version and D's hash, runs the installed runtime with D
// and adds the result hash h (resultHash). README "Figma CLI".
// installed without the comment lines (fewer characters to send)
const RT_BODY = RUNTIME.replace(/\r\n/g, '\n').replace('const D = __DATA__;\n', '').replace(/^[ \t]*\/\/.*\n/gm, '');
export const RUNTIME_VERSION = shaOf(RT_BODY).slice(0, 12);
const NS = 'vuongdesign';
const FNV_JS = 'h=s=>{let x=2166136261;for(let i=0;i<s.length;i++)x=Math.imul(x^s.charCodeAt(i),16777619);return(x>>>0).toString(36)}';
export const runtimeInstallCode = () => `const B=${JSON.stringify(RT_BODY)};
figma.root.setSharedPluginData('${NS}','rt',B);figma.root.setSharedPluginData('${NS}','rtv','${RUNTIME_VERSION}');
return{runtime:'${RUNTIME_VERSION}',bytes:B.length};
`;
// The component runtime (plan 3b Task 6) is installed the same way (rtc / rtcv). A batch that uses components (D.K: a
// screen batch with instances, D.cm: a component batch) runs the screen runtime with CMP_PATCHES applied: each anchor
// must be in the installed runtime exactly once (1 = insert the component runtime before the anchor). A batch without
// components gets the plan 3 loader, byte for byte.
const RUNTIME_CMP = readFileSync(new URL('./figma-runtime-cmp.js', import.meta.url), 'utf8');
const RTC_BODY = RUNTIME_CMP.replace(/\r\n/g, '\n').replace(/^[ \t]*\/\/.*\n/gm, '');
export const RUNTIME_CMP_VERSION = shaOf(RTC_BODY).slice(0, 12);
export const CMP_PATCHES = [
  ['mk=async(e,par,sc)=>{', 'mk=async(e,par,sc)=>{if(e.i!=U)return XI(e,par,sc);'],
  ['root=S.root=await mk(sc.T,null,sc)', 'root=S.root=await CV(await mk(sc.T,null,sc),sc)'],
  ['for(const sc of D.screens){S=', 1],
  ["if(PR){pt('total',T0)", "await PO();if(PR){pt('total',T0)"],
  // R121: the set forms (and its TEXT defaults land) once the last variant is placed AND read back: formed between the
  // build and the readback, it changed the variant under the width check (real Figma 2026-11-30: fc/state=on read back
  // 120 wide, kept 41.28 FIXED by the check's resize)
  ["if(t)t.remove();pt('remove',tq)}", "if(t)t.remove();pt('remove',tq);if(XLP[0]){const q=XLP[0];XLP[0]=0;await XD(q)}}"],
  // R120: the width check (resize to W[1], back to W[0]) leaves a HUG width HUG, as it leaves a HUG height: resize()
  // makes an axis FIXED, and a hugging component root kept the browser's width (fc/state=on 41.28 for 120 of text)
  ["size=w=>{const v=root.layoutSizingVertical;root.resize(w,root.height);if(v=='HUG')root.layoutSizingVertical=v}",
    "size=w=>{const v=root.layoutSizingVertical,z=root.layoutSizingHorizontal;root.resize(w,root.height);if(v=='HUG')root.layoutSizingVertical=v;if(z=='HUG')root.layoutSizingHorizontal=z}"],
  // R122: a layer stretched to its parent (LR / TB: a state overlay) takes the parent's size as Figma laid it out (XV)
  ['place=([n,e,p])=>{', 'place=([n,e,p])=>{XV(n,e,p);'],
  // a component root is auto layout too: its late children (state overlays, badges) go ABSOLUTE in it
  ["isAL=n=>!!n&&n.type=='FRAME'&&", "isAL=n=>!!n&&(n.type=='FRAME'||n.type=='COMPONENT')&&"],
  ['const d=read(n,e,ov)', 'const d=await XK(n,e,read(n,e,ov))'],
  // R110: a screen frame a component rebuild changed while unedited (rok, figma-runtime-cmp.js) is not edited by hand
  ["gd(t,'sig')!=sig(t,1)&&", "gd(t,'sig')!=sig(t,1)&&!rok(t)&&"],
];
export const runtimeCmpInstallCode = () => `const B=${JSON.stringify(RTC_BODY)};
figma.root.setSharedPluginData('${NS}','rtc',B);figma.root.setSharedPluginData('${NS}','rtcv','${RUNTIME_CMP_VERSION}');
return{runtime:'${RUNTIME_CMP_VERSION}',bytes:B.length,rtc:1};
`;
export function loaderCode(D) {
  const C = compactIds(D);
  const cmp = !!(D.K || D.cm);
  return `const D=${wrapLong(jsLiteral(C))};
${SHOW_HIDDEN}const R=figma.root,G=k=>R.getSharedPluginData('${NS}',k),${FNV_JS};
if(G('rtv')!='${RUNTIME_VERSION}')return{batch:D.batch,stale:'${RUNTIME_VERSION}',have:G('rtv')};
${cmp ? `if(G('rtcv')!='${RUNTIME_CMP_VERSION}')return{batch:D.batch,stale:'${RUNTIME_CMP_VERSION}',have:G('rtcv'),rtc:1};
` : ''}if(h(JSON.stringify(D))!='${fnv(JSON.stringify(C))}')return{batch:D.batch,damaged:1};
${cmp ? `let B=G('rt');for(const[a,b]of${JSON.stringify(CMP_PATCHES)}){const s=B.split(a);if(s.length!=2)return{batch:D.batch,damaged:1,anchor:a};B=s.join(b==1?G('rtc')+a:b)}
` : ''}const out=await new(Object.getPrototypeOf(async function(){}).constructor)('D','figma',${cmp ? 'B' : "G('rt')"})(D,figma);
out.h=h(JSON.stringify(out));return out;
`;
}
// the hash the loader adds to a screen batch result (over the result without h, in its key order)
export const resultHash = (res) => { const { h, ...r } = res; return fnv(JSON.stringify(r)); };
export const USAGE = `usage: node core/figma.mjs plan --ds <ds output dir> --out <dir> [--page Screens] [--max-calls 40] [--force <screen>]... [--redo] [--prof] [--no-components] [--no-arrange] [--cmp-page Components] [--ids <dir>] [--theme <mode>=<page.html>]...
       node core/figma.mjs ingest --out <dir> --result <file> [--batch vars-NN|batch-NN|N] | left --out <dir>
       node core/figma.mjs shots --out <dir> [--ids <dir>] [--all] | ingest-shots --out <dir> --result <file> | shots-clean --out <dir>
       node core/figma.mjs scan --out <dir> [--ids <dir>] [--all] | ingest-scan --out <dir> --result <file>
       node core/figma.mjs serve --out <dir> [--file <Figma file name> [--renamed]] [--send <keys>|run|pending]... [--shots] [--scan] [--port 8787] [--wait <s>]
       node core/figma.mjs check --out <dir> [--mutate] [--allowlist <json>] [--html <file>] [--root <sel>] [--widen <sel>]
            [--name <sel>] [--widen-by <px>] [--viewport <px>] [--no-webfonts] [--tol-frame <px>] [--tol-text <px>] [--tol-model <px>] [--tol-text-round <px>]`;

const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');
const pad = (n) => String(n).padStart(2, '0');
const sha = (s) => createHash('sha1').update(s).digest('hex').slice(0, 16);
const json = (x) => `${JSON.stringify(x, null, 1)}\n`;
const readJson = (p, what) => {
  if (!existsSync(p)) throw new UsageError(`${what || 'file'} not found: ${p}`);
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { throw new UsageError(`${p}: not valid JSON (${e.message})`); }
};
// a result saved as JSON or as the result PNG a carrier run left (figma-carrier.mjs readResult)
const readRes = (p, what) => { try { return readResult(p, what); } catch (e) { throw e.usage ? new UsageError(e.message) : e; } };
const figDir = (out) => join(out, 'figma');
const statePath = (out) => join(figDir(out), 'state.json');
const loadState = (out) => readJson(statePath(out), 'state.json (run figma.mjs plan first)');
const num = (name, v, def) => {
  if (v == null) return def;
  const n = Number(v);
  if (v === '' || !Number.isFinite(n) || n < 0) throw new UsageError(`--${name} needs a number >= 0 (got "${v}")`);
  return n;
};
const args = (argv, options) => {
  try { return parseArgs({ args: argv, options, strict: true, allowPositionals: false }).values; } catch (e) { throw new UsageError(e.message); }
};

// ---------------- plan ----------------
// a ds folder of a Figma source (ir.json or report.json says source 'figma', layout.mjs): no Figma build in part 1
class Part2Error extends Error {}
function refuseFigmaDs(ds) {
  const rp = join(ds, 'report.json');
  const rep = existsSync(rp) ? readJson(rp) : null;
  const ir = existsSync(join(ds, 'ir.json')) ? readJson(join(ds, 'ir.json')) : null;
  if ((ir && ir.source === 'figma') || (rep && rep.args && rep.args.source === 'figma')) throw new Part2Error(FIGMA_PART2);
}

function readDs(dsDir) {
  const ds = resolve(dsDir);
  if (!existsSync(join(ds, 'ir.json'))) throw new UsageError(`${ds}: no ir.json (pass the --out folder of ds.mjs --html; in corpus mode, its <file stem> subfolder)`);
  refuseFigmaDs(ds);
  const ir = readJson(join(ds, 'ir.json'));
  const tokens = readJson(join(ds, 'tokens.json'), 'tokens.json (ds.mjs output)');
  const map = readJson(join(ds, 'token-map.json'), 'token-map.json (ds.mjs output)');
  const screens = (ir.screens || []).map((s) => {
    const id = String(s.id ?? s.name);
    const p = join(ds, `spec-norm-${safe(id)}.json`);
    return { id, W: s.W, svgDefs: s.svgDefs || {}, spec: readJson(p, `spec-norm of screen ${id}`) };
  });
  if (!screens.length) throw new UsageError(`${ds}/ir.json has no screens`);
  const rep = existsSync(join(ds, 'report.json')) ? readJson(join(ds, 'report.json')) : null;
  const a = (rep && rep.args) || {};
  const source = a.html ? { html: resolve(a.html), root: a.root ?? ir.root, widen: a.widen ?? ir.widen ?? undefined, webFonts: a.webFonts !== false } : null;
  return { ds, ir, tokens, map, screens, source };
}

// states.json -> dsData.states, and its approved rules' number tokens added to dsData.tokens (group `state`)
export function withStateTokens(dsData, states) {
  dsData.states = states;
  const add = stateTokens(states);
  if (add.state) {
    if (dsData.tokens.state) throw new UsageError('tokens.json already has a group "state"; the state variables need that name');
    dsData.tokens = { ...dsData.tokens, ...add };
  }
  return dsData;
}

// encodes every screen; hash per screen = its data alone (tables resolved), page and force included; hashes0 = the
// same without force (equal to hashes when force is empty): a screen built with --force is not "changed" on the next
// plan without it (state.json screens[s].hash0)
// components (plan 3b Task 6): dsData.components (components.json) marks the occurrences as instances and adds the
// component batch items (figma-cmp.mjs); a screen's hash then covers the component items it uses.
export function encodeAll(dsData, { page = 'Screens', force = [], cmpPage = 'Components' } = {}) {
  const { ir, tokens, map, screens } = dsData;
  const tables = newTables(varNames(tokens));
  const styleTc = new Map(varsPlan(tokens).textStyles.map((t) => [t.name, t.tc]));
  const encs = screens.map((s) => encodeScreen(s.spec, { screen: s.id, file: ir.file, W: s.W, map, svgDefs: s.svgDefs, tables, tokens, styleTc }));
  let cmp = null;
  if (dsData.components && (dsData.components.components || []).length) {
    cmp = cmpEncode(dsData.components, screens, { file: ir.file, map, tables, tokens, styleTc, states: dsData.states });
    for (const e of encs) cmp.mark(e);
  }
  const itemHash = cmp ? new Map(cmp.items.map((x) => [tables.K[x.cm.k], sha(JSON.stringify(batchData([x], 0, cmpPage, [], false, { cm: 1 })))])) : null;
  const hashOf = (f) => Object.fromEntries(encs.map((e) => {
    const base = JSON.stringify(batchData([e], 0, page, f, false, cmp ? { cp: cmpPage } : undefined));
    const u = cmp ? cmp.used(e) : [];
    return [e.screen, sha(u.length ? base + JSON.stringify(u.map((k) => itemHash.get(k) || k)) : base)];
  }));
  const hashes = hashOf(force);
  return { encs, hashes, hashes0: force.length ? hashOf([]) : hashes, cmp };
}

// the plan's items in send order: vars batches, the runtime, (with components: the component runtime and the
// component batches cmp-NN, atoms first), screen batches of the screens not in `keep` (numbered from `first`)
// force: screen ids and 'cmp:<component name>' (Task 7: a component edited by hand is rebuilt): the screen batches get
// the screen ids, the component batches the cmp: ones (a batch without any: no force, byte for byte as before)
export function planAll(dsData, { page = 'Screens', force = [], keep = new Set(), first = 1, encoded, prof = false, cmpPage = 'Components', modes = [], limit = PAYLOAD_LIMIT } = {}) {
  const sf = force.filter((f) => !f.startsWith('cmp:')), cf = force.filter((f) => f.startsWith('cmp:'));
  const { encs, cmp } = encoded || encodeAll(dsData, { page, force: sf, cmpPage });
  const batches = planBatches(encs.filter((e) => !keep.has(e.screen)), { wrap: loaderCode, page, force: sf, first, prof, limit, ...(cmp ? { extra: { cp: cmpPage } } : {}) });
  const cmpBatches = cmp ? planBatches(cmp.items, { wrap: loaderCode, page: cmpPage, prof, limit, extra: { cm: 1 }, unit: (x) => x.cm.n, split: true, ...(cf.length ? { force: cf } : {}) }) : [];
  const rtc = cmp ? runtimeCmpInstallCode() : null;
  // the text style variants of every screen (kept ones too: the vars batches are sent whole)
  const vars = varsPayload(dsData.tokens, { variants: [...new Map(encs.flatMap((e) => e.variants || []).map((v) => [v[0], v])).values()], pages: [page, ...(cmp ? [cmpPage] : [])], modes });
  const rt = runtimeInstallCode();
  return [
    ...vars.map((code, i) => ({ key: `vars-${pad(i + 1)}`, kind: 'vars', code, bytes: Buffer.byteLength(code, 'utf8'), screens: [] })),
    { key: 'runtime', kind: 'runtime', code: rt, bytes: Buffer.byteLength(rt, 'utf8'), screens: [], hash: RUNTIME_VERSION },
    ...(rtc ? [{ key: 'runtime-cmp', kind: 'runtime', code: rtc, bytes: Buffer.byteLength(rtc, 'utf8'), screens: [], hash: RUNTIME_CMP_VERSION }] : []),
    ...cmpBatches.map((b) => ({ key: `cmp-${pad(b.n)}`, kind: 'cmp', n: b.n, code: b.code, data: b.data, bytes: b.bytes, screens: b.screens })),
    ...batches.map((b) => ({ key: `batch-${pad(b.n)}`, kind: 'screens', n: b.n, code: b.code, data: b.data, bytes: b.bytes, screens: b.screens })),
  ].map((b) => ({ ...b, hash: b.hash || sha(b.code) }));
}

// ids batches (plan 6 Task 6, figma-ids.mjs): one job per built screen (done or kept as edited) with official IDs in
// the ledger folder `dir`, and one '_components' job for the built component variants, each left out when its entries
// hash is the one recorded in st.ids (written before). Figma node ids come from the batch results on disk (the
// readback of the build); a screen without readback (edited by hand) uses the ledger's `figma` ids. A screen or
// component batch still to send has no ids job (its nodes are new after it): `waiting` lists those screens.
export function idsJobs(st, F, dir, led = readLedger(dir)) {
  const read = (f) => { try { return f && existsSync(join(F, f)) ? JSON.parse(readFileSync(join(F, f), 'utf8')) : null; } catch { return null; } };
  const jobs = [], waiting = [];
  const decoded = new Map(); // result file -> decoded result
  const decodedOf = (res, data) => {
    if (!decoded.has(res)) { const r = read(res), D = read(data); decoded.set(res, r && D && Array.isArray(r.screens) ? decode(r, D) : null); }
    return decoded.get(res);
  };
  for (const [s, sc] of Object.entries(st.screens)) {
    const L = led.screens[screenCode(s)];
    if (!L || !L.nodes.some((e) => e.status === 'official')) continue;
    if (sc.status !== 'done' && sc.status !== 'skippedEdited') { waiting.push(screenCode(s)); continue; }
    const b = st.batches[sc.batch], r = b && decodedOf(sc.result, b.data);
    const x = r && r.screens.find((y) => y.screen === s);
    // the official hand IDs of a screen rebuilt with --force (st.lostHand) are gone from Figma: not sent (a scan offers
    // them as deleted)
    // (an ID '<vid>', a list item added by hand '<vid> [<i>]')
    const lost = new Set(((st.lostHand || {})[L.screen]) || []);
    const entries = idsEntries(L, x && x.N ? x.N : null).filter((e) => !lost.has(e[2] ? `${e[1]} [${e[2]}]` : e[1]));
    if (!entries.length) continue;
    // nodes that lost their vid in Figma (hand file `unwritten`, the last scan): sent again once (st.ids[s].unw)
    const hf = join(F, `hand-${safe(L.screen)}.json`);
    let uw = [];
    try { if (existsSync(hf)) uw = JSON.parse(readFileSync(hf, 'utf8')).unwritten || []; } catch { uw = []; }
    const uws = new Set(uw.map(([v, i]) => `${v}|${i}`));
    // Task 7: only the nodes not written yet go (the ledger has their Figma id once written: ledgerFigma); a list item
    // added by hand (copy without node) and an origin 'figma' entry always go. hash = all entries (what changed)
    const wf = new Map();
    for (const e of L.nodes) {
      if (e.origin !== 'html') continue;
      wf.set(`${e.id}|`, e.figma);
      for (const c of e.copies || []) if (c.node != null) wf.set(`${e.id}|${c.i}`, c.figma);
    }
    jobs.push({ screen: L.screen, hash: jobHash(entries), entries: entries.filter(([f, v, i]) => wf.get(`${v}|${i}`) !== f || uws.has(`${v}|${i}`)), all: entries.length,
      ...(uw.length ? { unw: jobHash(uw.map(([v, i, f]) => [f, v, i])) } : {}) });
  }
  const variants = [];
  for (const k of st.order) {
    const b = st.batches[k];
    if (b.kind !== 'cmp' || b.status !== 'done') continue;
    const r = decodedOf(b.result, b.data), D = read(b.data);
    for (const x of (r && r.screens) || []) {
      const sd = x.N && D.screens.find((y) => y.screen === x.screen);
      if (sd && sd.cm && !String(sd.cm.n).startsWith('icon/')) variants.push({ name: sd.cm.n, root: sd.T.o, N: x.N });
    }
  }
  const lostC = new Set(((st.lostHand || {})._components) || []);
  const ce = componentEntries(led.components, variants).filter((e) => !lostC.has(e[1]));
  if (ce.length) jobs.push({ screen: '_components', hash: jobHash(ce), entries: ce });
  return { jobs, waiting };
}
export function planIds(st, F, dir) {
  if (!existsSync(dir)) return { batches: [], waiting: [], warnings: [] };
  const done = (st.ids) || {};
  const { jobs, waiting } = idsJobs(st, F, dir);
  const skipped = [];
  const todo = jobs.filter((j) => !done[j.screen] || done[j.screen].hash !== j.hash || (j.unw && done[j.screen].unw !== j.unw));
  // every node of the screen already written (an ID deleted, nothing new): recorded without a batch
  for (const j of todo) if (!j.entries.length) { st.ids ||= {}; st.ids[j.screen] = { hash: j.hash, ...(j.unw ? { unw: j.unw } : {}) }; }
  const batches = planIdsBatches(todo.filter((j) => j.entries.length), { skipped });
  return { batches, waiting, warnings: skipped.map((x) => `ids: ${x.msg}: its IDs are not sent (tell the plugin maintainers)`) };
}

// spec 10: --force rebuilds a screen from the HTML, so the nodes added by hand in Figma go; their official IDs (origin
// 'figma') are named before anything is sent (the ids step then offers them as deleted, after a scan). Exported for
// approve.mjs GET /rebuild-info: forceLost(force, idsDir) -> lines (also .lines), .ids = { [screen code]: [ID], _components }
export function forceLost(force, idsDir) {
  const out = [], map = {};
  out.lines = out; out.ids = map;
  if (!force.length || !existsSync(idsDir)) return out;
  let led;
  try { led = readLedger(idsDir); } catch { return out; }
  for (const f of force) {
    let ids = [];
    if (f.startsWith('cmp:')) {
      const c = (led.components.components || []).find((x) => x.key === f.slice(4));
      ids = c ? (c.nodes || []).filter((k) => k.origin === 'figma' && k.status === 'official').map((k) => k.id) : [];
      if (ids.length) map._components = [...(map._components || []), ...ids];
    } else {
      let code;
      try { code = screenCode(f); } catch { continue; }
      const L = led.screens[code];
      // official hand IDs, and the official list items added by hand ('<template ID> [<i>]')
      ids = L ? [...L.nodes.filter((e) => e.origin === 'figma' && e.status === 'official').map((e) => e.id),
        ...L.nodes.flatMap((e) => (e.copies || []).filter((c) => c.origin === 'figma' && c.status === 'official').map((c) => `${e.id} [${c.i}]`))] : [];
      if (ids.length) map[code] = ids;
    }
    if (ids.length) out.push(`--force ${f}: ${ids.length} official ID${ids.length === 1 ? '' : 's'} of nodes added by hand in Figma will be lost: ${ids.slice(0, 8).join(', ')}${ids.length > 8 ? ', ...' : ''} (after the rebuild, scan and mark them deleted on the ID page)`);
  }
  return out;
}

// calls of a batch: one use_figma, plus one get_screenshot per screen
const callsOf = (b) => ({ useFigma: 1, screenshot: b.kind === 'screens' ? b.screens.length : 0 });

async function plan(argv, log) {
  const o = args(argv, { ds: { type: 'string' }, out: { type: 'string' }, page: { type: 'string' }, 'max-calls': { type: 'string' }, force: { type: 'string', multiple: true }, redo: { type: 'boolean' }, prof: { type: 'boolean' },
    'no-components': { type: 'boolean' }, 'no-arrange': { type: 'boolean' }, 'cmp-page': { type: 'string' }, ids: { type: 'string' }, theme: { type: 'string', multiple: true }, 'batch-kb': { type: 'string' } });
  if (!o.ds) throw new UsageError('--ds <ds.mjs output folder> is required');
  if (!o.out) throw new UsageError('--out <dir> is required');
  const maxCalls = num('max-calls', o['max-calls'], 40);
  // --batch-kb: the size of a screen / component batch. 50 (the 50 000 B of one use_figma code) unless the batches go
  // by carrier (courier route), where the code rides in a PNG: there fewer, bigger calls save the ~8 s each call costs
  // besides Figma's build (measured 2026-12-02: Figma builds ~110 ms per KB; 400 KB ~ 45 s, under the 120 s a call may take)
  const batchKb = num('batch-kb', o['batch-kb'], PAYLOAD_LIMIT / 1000);
  if (batchKb < 10 || batchKb > 600) throw new UsageError(`--batch-kb ${batchKb}: from 10 to 600`);
  const limit = Math.round(batchKb * 1000);
  const dsData = readDs(o.ds);
  // themes (--theme Dark=dark.html): the colour custom properties of each page become a mode of the Role collection
  const modes = (o.theme || []).map((x) => {
    const m = /^([^=]+)=(.+)$/.exec(x);
    if (!m) throw new UsageError(`--theme ${x}: expected <mode name>=<page.html>`);
    const file = resolve(m[2].trim());
    if (!existsSync(file)) throw new UsageError(`--theme ${x}: ${file} not found`);
    return { name: m[1].trim(), file, colors: themeColors(readFileSync(file, 'utf8')) };
  });
  // the gates next.mjs checks (gates.mjs), so a plan run by hand does not skip them unnoticed: open questions and
  // failing screens warn (a trial send stays possible); a stale components.json stops the plan (the component batches
  // would come from screens that changed); none warns (the screens would go as plain layers)
  const pre = [];
  const nq = openQuestions(dsData.ds), nf = failingScreens(dsData.ds);
  if (nq) pre.push(`${nq} open question${nq === 1 ? '' : 's'} in the design system (answer.mjs, then ds again): the screens sent now change after the answers`);
  if (nf) pre.push(`${nf} screen${nf === 1 ? '' : 's'} do not pass the ds check yet (approve.mjs, then ds again)`);
  // components (plan 3b): components.json of cmp.mjs in the ds folder, unless --no-components
  const cmpFile = join(dsData.ds, 'components.json');
  if (!o['no-components']) {
    const c = cmpState(dsData.ds);
    if (c.state === 'stale') throw new UsageError(`${c.why}: run cmp.mjs --ds ${dsData.ds} again (or --project), or plan with --no-components`);
    if (c.state === 'none') pre.push(`no components.json in ${dsData.ds}: the screens go to Figma as plain layers, without components; run cmp.mjs first (next.mjs shows the step), or pass --no-components to plan without them on purpose`);
  }
  if (!o['no-components'] && existsSync(cmpFile)) {
    dsData.components = readJson(cmpFile, 'components.json');
    // proposed states (Task 6 part 2): states.json of cmp.mjs; approved rules add the State variables
    const stFile = join(dsData.ds, 'states.json');
    if (existsSync(stFile)) withStateTokens(dsData, readJson(stFile, 'states.json'));
  }
  const cmpPage = o['cmp-page'] || 'Components';
  if (cmpPage === (o.page || 'Screens')) throw new UsageError(`--cmp-page ${cmpPage}: the components need a page of their own, not the screens page`);
  const ids = dsData.screens.map((s) => s.id);
  const force = [...new Set((o.force || []).flatMap((f) => f.split(',')).map((f) => f.trim()).filter(Boolean))];
  const cnames = dsData.components ? (dsData.components.components || []).map((c) => c.name) : [];
  for (const f of force) {
    if (f.startsWith('cmp:')) { if (!cnames.includes(f.slice(4))) throw new UsageError(`--force ${f}: no such component (components: ${cnames.join(', ') || 'none'})`); }
    else if (!ids.includes(f)) throw new UsageError(`--force ${f}: no such screen (screens: ${ids.join(', ')})`);
  }
  const page = o.page || 'Screens';
  const F = figDir(o.out);
  mkdirSync(F, { recursive: true });
  const prev = existsSync(statePath(o.out)) ? loadState(o.out) : null;
  const pb = (prev && prev.batches) || {}, ps = (prev && prev.screens) || {};
  const filesOf = (key, kind) => ({ file: `${key}.js`, ...(kind === 'screens' || kind === 'cmp' || kind === 'ids' ? { data: `${key}.data.json` } : {}) });
  const has = (key, kind) => Object.values(filesOf(key, kind)).every((f) => existsSync(join(F, f)));
  let all, encoded, keep, cmpAgain = false, cmpScreens = [];
  try {
    encoded = encodeAll(dsData, { page, force: force.filter((f) => !f.startsWith('cmp:')), cmpPage });
    // a screen built (or kept as edited) from the same data is not sent again; one built with --force last time is
    // compared without the force (hash0; a state without hash0: by hash only). A screen this plan names in --force is
    // never kept: the rebuild is asked for, even when the same --force built the same data before
    keep = new Set(o.redo ? [] : ids.filter((s) => {
      const p = ps[s];
      const same = p && !force.includes(s) && (p.hash === encoded.hashes[s] || (p.hash0 != null && p.hash0 === encoded.hashes0[s]));
      return same && (p.status === 'done' || p.status === 'skippedEdited') && pb[p.batch] && has(p.batch, 'screens');
    }));
    const first = Math.max(0, ...[...keep].map((s) => pb[ps[s].batch].n)) + 1;
    all = planAll(dsData, { page, force, keep, first, encoded, prof: !!o.prof, cmpPage, modes, limit });
    // R111: a component batch to send again (its data, the component runtime or a force changed): every component batch
    // goes again and so does every screen with instances. Real Figma (2026-11-29) lost the overrides of instances moved
    // to a second rebuild; a screen built from its encoding has them (a screen edited by hand is still kept by the runtime)
    cmpAgain = encoded.cmp && all.some((b) => b.kind === 'cmp' && !(pb[b.key] && pb[b.key].status === 'done' && pb[b.key].hash === b.hash && !o.redo && has(b.key, b.kind)))
      && Object.values(pb).some((b) => b.kind === 'cmp' && b.status === 'done');
    if (cmpAgain) {
      const uses = new Set(encoded.encs.filter((e) => encoded.cmp.used(e).length).map((e) => e.screen));
      cmpScreens = [...keep].filter((s) => uses.has(s));
      if (cmpScreens.length) {
        for (const s of cmpScreens) keep.delete(s);
        const f2 = Math.max(0, ...[...keep].map((s) => pb[ps[s].batch].n)) + 1;
        all = planAll(dsData, { page, force, keep, first: f2, encoded, prof: !!o.prof, cmpPage, modes, limit });
      }
    }
  } catch (e) {
    if (e instanceof OversizeError) throw new UsageError(e.message);
    throw new UsageError(`cannot plan the batches: ${e.message}`);
  }
  const st = {
    version: 2, ds: dsData.ds, file: dsData.ir.file, page, source: dsData.source, force, runtime: RUNTIME_VERSION,
    ...(encoded.cmp ? { cmpPage, runtimeCmp: RUNTIME_CMP_VERSION, components: (prev && prev.components) || {} } : {}),
    order: [], batches: {}, screens: {}, run: null,
    // the batch size planned (--batch-kb; next.mjs plans again when the project's route asks for another)
    ...(batchKb !== PAYLOAD_LIMIT / 1000 ? { batchKb } : {}),
    // the theme modes planned (next.mjs plans again when the project's themes differ)
    ...(modes.length ? { themes: Object.fromEntries(modes.map((m) => [m.name, m.file])) } : {}),
    // the shots on disk stay recorded (with the frame each is of), so check can tell a shot of an earlier build
    ...(prev && prev.shots ? { shots: prev.shots } : {}),
    // the Figma file the batches were sent to (serve --file): a new plan of the same --out is still that file's
    ...(prev && prev.figmaFile ? { figmaFile: prev.figmaFile } : {}),
    // the IDs written per screen (ids batches): { [screen code | '_components']: { hash } }
    ...(prev && prev.ids ? { ids: prev.ids } : {}),
    // official hand IDs of screens rebuilt with --force: never sent again (Task 7)
    ...(prev && prev.lostHand ? { lostHand: prev.lostHand } : {}),
  };
  const changed = [];
  // batches whose screens are all or partly kept stay in the state (check reads their data), before the new ones
  const keptBatches = [...new Set([...keep].map((s) => ps[s].batch))].sort((a, b) => pb[a].n - pb[b].n);
  const addKept = () => { for (const k of keptBatches) if (!st.batches[k]) { st.batches[k] = pb[k]; st.order.push(k); } };
  for (const b of all) {
    if (b.kind === 'screens') addKept();
    const p = pb[b.key];
    const files = filesOf(b.key, b.kind);
    const kept = b.kind !== 'screens' && !(b.kind === 'cmp' && cmpAgain) && p && p.status === 'done' && p.hash === b.hash && !o.redo && has(b.key, b.kind);
    if (kept) st.batches[b.key] = p;
    else {
      const lastFailed = !p ? null : p.status === 'failed' ? (p.errors || []) : (p.lastFailed || null); // kept across plans until a good ingest
      writeScript(join(F, files.file), b.code);
      if (b.data) writeFileSync(join(F, files.data), JSON.stringify(b.data));
      if (b.kind !== 'screens' && p && p.status === 'done' && p.hash !== b.hash) changed.push(b.key);
      st.batches[b.key] = { kind: b.kind, ...(b.n ? { n: b.n } : {}), ...files, screens: b.screens, bytes: b.bytes, hash: b.hash, status: 'pending', ...(lastFailed && p.hash === b.hash ? { lastFailed } : {}) };
    }
    st.order.push(b.key);
  }
  addKept();
  // the layout job (figma-layout.mjs): after the screen batches, it moves the screen frames into sections (Mobile /
  // Desktop, one per module). Pending while a screen batch is, or never sent with this layout; --no-arrange: none
  if (!o['no-arrange']) {
    const code = layoutCode(dsData.screens.map((s) => ({ screen: s.id, W: s.W })), { page, file: dsData.ir.file });
    const hash = sha(code), p = pb.layout;
    const screensLeft = st.order.some((k) => st.batches[k].kind === 'screens' && st.batches[k].status !== 'done');
    if (p && p.status === 'done' && p.hash === hash && !screensLeft && !o.redo && has('layout', 'layout')) st.batches.layout = p;
    else {
      writeScript(join(F, 'layout.js'), code);
      st.batches.layout = { kind: 'layout', file: 'layout.js', screens: [], bytes: Buffer.byteLength(code, 'utf8'), hash, status: 'pending' };
    }
    st.order.push('layout');
  }
  for (const s of ids) {
    // a kept screen records this plan's hashes: one kept through hash0 must not keep its forced hash, or a later
    // --force of the same data would match it and be skipped
    if (keep.has(s)) { st.screens[s] = { ...ps[s], hash: encoded.hashes[s], hash0: encoded.hashes0[s] }; continue; }
    if (ps[s] && (ps[s].status === 'done' || ps[s].status === 'skippedEdited') && !o.redo) changed.push(s);
    st.screens[s] = { batch: all.find((b) => b.screens.includes(s)).key, status: 'pending', hash: encoded.hashes[s], hash0: encoded.hashes0[s] };
  }
  // ids batches (plan 6): the official IDs of the built screens and components whose IDs changed since last written
  const idsDir = resolve(o.ids || join(dsData.ds, 'ids'));
  // the ledger folder, relative to the figma folder: shots / scan read it (Task 7)
  st.idsDir = relative(F, idsDir).replace(/\\/g, '/') || '.';
  const lost = forceLost(force, idsDir);
  if (lost.ids && Object.keys(lost.ids).length) {
    st.lostHand = { ...(st.lostHand || {}) };
    for (const [k, v] of Object.entries(lost.ids)) st.lostHand[k] = [...new Set([...(st.lostHand[k] || []), ...v])].sort();
    writeFileSync(join(F, 'force-lost.json'), json({ screens: lost.ids }));
  }
  // plan 8: the rebuild chosen on the Figma approve page (rebuild.json) is used once this --force covers it. Screens /
  // components that no longer exist (renamed, removed) are not asked for: next.mjs ignores them too
  const rb = readRebuild(F);
  if (rb.state === 'pending' || rb.state === 'older') {
    const gone = [...rb.screens.filter((s) => !ids.includes(s)), ...rb.components.filter((c) => !cnames.includes(c)).map((c) => `cmp:${c}`)];
    const miss = [...rb.screens.filter((s) => ids.includes(s) && !force.includes(s)), ...rb.components.filter((c) => cnames.includes(c) && !force.includes(`cmp:${c}`)).map((c) => `cmp:${c}`)];
    // an older file (a check ran after it) asks for nothing: no warning, left as it is
    if (miss.length) { if (rb.state === 'pending') pre.push(`rebuild.json also asks for ${miss.join(', ')} (not in --force)`); }
    else {
      writeFileSync(rb.file, json({ ...rb.json, used: new Date().toISOString() }));
      if (gone.length) pre.push(`rebuild.json asked for ${gone.join(', ')}: no such screen or component any more (ignored)`);
    }
  }
  // figma plan does not wait for IDs: a ledger that cannot be read only leaves the ids batches out, with a warning
  let idsPlan = { batches: [], waiting: [], warnings: [] };
  try { idsPlan = planIds(st, F, idsDir); } catch (e) { idsPlan.warnings.push(`ids: no ids batches: ${e.ledgerFile ? e.message : `cannot plan them (${e.message})`}; fix the ledger (ids.mjs) and plan again`); }
  for (const b of idsPlan.batches) {
    const p = pb[b.key], files = filesOf(b.key, 'ids'), hash = sha(b.code);
    writeScript(join(F, files.file), b.code);
    writeFileSync(join(F, files.data), JSON.stringify({ ...b.data, dir: relative(F, idsDir).replace(/\\/g, '/') || '.' }));
    const lastFailed = !p ? null : p.status === 'failed' ? (p.errors || []) : (p.lastFailed || null);
    st.batches[b.key] = { kind: 'ids', n: b.n, ...files, screens: b.screens, bytes: b.bytes, hash, status: 'pending', ...(lastFailed && p.hash === hash ? { lastFailed } : {}) };
    st.order.push(b.key);
  }
  // batches of an earlier plan that no longer exist
  for (const k of Object.keys(pb)) {
    if (st.batches[k]) continue;
    for (const f of [`${k}.js`, `${k}.png`, `${k}.run.js`, `${k}.data.json`]) if (existsSync(join(F, f))) rmSync(join(F, f));
  }
  // estimate and this run's budget
  const todo = st.order.filter((k) => st.batches[k].status !== 'done' && !keptBatches.includes(k));
  const tot = { useFigma: 0, screenshot: 0, bytes: 0 };
  for (const k of todo) { const c = callsOf(st.batches[k]); tot.useFigma += c.useFigma; tot.screenshot += c.screenshot; tot.bytes += st.batches[k].bytes; }
  const send = [];
  let used = 0, stopBefore = null;
  for (const k of todo) {
    const c = callsOf(st.batches[k]), n = c.useFigma + c.screenshot;
    if (used + n > maxCalls) { stopBefore = k; break; }
    used += n; send.push(k);
  }
  const nv = todo.filter((k) => st.batches[k].kind === 'vars').length;
  // M6: a vars batch that failed (and is unchanged) while screen batches are still to send: their bindings would miss
  const varsFailed = st.order.filter((k) => st.batches[k].kind === 'vars' && st.batches[k].status !== 'done' && st.batches[k].lastFailed);
  const warnings = varsFailed.length && todo.some((k) => st.batches[k].kind === 'screens')
    ? [`${varsFailed.join(', ')} failed when last sent (${varsFailed.map((k) => `${st.batches[k].lastFailed.length} errors`).join(', ')}); screen batches are still scheduled and would bind to missing variables / styles: fix the cause and send ${varsFailed.join(', ')} again first`]
    : [];
  // waves (figma-waves.mjs): the batches of this run that can go at the same time, for several couriers
  const runWaves = waves(send, st.batches, (k) => (st.batches[k].data && existsSync(join(F, st.batches[k].data)) ? readJson(join(F, st.batches[k].data)) : null));
  st.run = { maxCalls, ...(warnings.length ? { warnings } : {}), calls: { useFigma: tot.useFigma, screenshot: tot.screenshot, total: tot.useFigma + tot.screenshot }, kb: Math.round(tot.bytes / 100) / 10, send, sendCalls: used, stopBefore, waves: runWaves };
  writeFileSync(statePath(o.out), json(st));
  const skippedDone = st.order.length - todo.length;
  const nc = st.order.filter((k) => st.batches[k].kind === 'cmp').length;
  const nIds = idsPlan.batches.length;
  const nl = todo.includes('layout') ? 1 : 0;
  log(`plan: ${st.order.length} batches (${st.order.filter((k) => st.batches[k].kind === 'vars').length} vars, ${st.order.filter((k) => st.batches[k].kind === 'runtime').length} runtime, ${nc ? `${nc} component, ` : ''}${st.order.filter((k) => st.batches[k].kind === 'screens').length} screen${nIds ? `, ${nIds} ids` : ''}${st.batches.layout ? ', 1 layout' : ''}), ${ids.length} screens${skippedDone ? `; ${skippedDone} already done (kept)` : ''}`);
  if (encoded.cmp) {
    let inst = 0;
    const w = (e) => { if (e.i !== undefined) inst++; (e.k || []).forEach(w); };
    for (const e of encoded.encs) w(e.T);
    const it = encoded.cmp.items;
    log(`components: ${it.filter((x) => !x.cm.n.startsWith('icon/')).length} variants of ${new Set(it.map((x) => x.cm.n).filter((n) => !n.startsWith('icon/'))).size} components, ${it.filter((x) => x.cm.n.startsWith('icon/')).length} icon components, ${inst} instances on the screens (page ${cmpPage})`);
  }
  if (changed.length) log(`changed since they were sent: ${changed.join(', ')} (pending again)`);
  if (cmpScreens.length) log(`components sent again: ${cmpScreens.join(', ')} sent again too (their instances are built from the HTML, not moved: R111)`);
  const nr = todo.filter((k) => st.batches[k].kind === 'runtime').length, ncb = todo.filter((k) => st.batches[k].kind === 'cmp').length;
  if (modes.length) {
    for (const t of varsPlan(dsData.tokens, [], modes).themes) {
      log(`theme ${t.name}: ${t.set} role colours get a value in the Role mode "${t.name}"${t.noValue.length ? `; ${t.noValue.length} keep the default value (no --${t.noValue[0].replace(/^role\//, '')}${t.noValue.length > 1 ? ', …' : ''} in the page)` : ''}${t.noRole.length ? `; ${t.noRole.length} page colours match no role (${t.noRole.slice(0, 3).join(', ')}${t.noRole.length > 3 ? ', …' : ''})` : ''}`);
    }
  }
  log(`estimate: ${tot.useFigma} use_figma calls (${nv} vars + ${nr} runtime + ${ncb ? `${ncb} component + ` : ''}${tot.useFigma - nv - nr - ncb - nIds - nl} screen batches${nIds ? ` + ${nIds} ids` : ''}${nl ? ' + 1 layout' : ''}), ${tot.screenshot} get_screenshot calls, ${st.run.kb} KB to send`);
  if (nIds) log(`ids: ${idsPlan.batches.flatMap((b) => b.screens).join(', ')} get their official IDs (${idsPlan.batches.reduce((a, b) => a + b.data.jobs.reduce((c, j) => c + j.entries.length, 0), 0)} nodes) in ${nIds} ids batch${nIds > 1 ? 'es' : ''} (${idsPlan.batches.map((b) => b.bytes).join(' / ')} B)`);
  if (nl) { const a = layoutPlan(dsData.screens.map((x) => ({ screen: x.id, W: x.W }))); log(`layout: the screen frames go into sections on page ${page}: ${a.map(([ar, g]) => `${ar} (${g.map(([n, c]) => `${n} ${c.length}`).join(', ')})`).join('; ')} (the layout job moves them, no screen is rebuilt; --no-arrange leaves them in a row)`); }
  if (idsPlan.waiting.length) log(`ids: ${idsPlan.waiting.join(', ')} get their IDs once built: ingest the screen batches, then plan again`);
  for (const w of idsPlan.warnings) log(`warning: ${w}`);
  for (const l of lost.lines) log(`warning: ${l}`);
  if (lost.lines.length) log(`  the full list: ${join(F, 'force-lost.json')}`);
  const ks = ids.filter((s) => keep.has(s));
  if (ks.length) log(`screens unchanged since they were built (not sent again): ${ks.join(', ')}`);
  // the courier route without retyping (figma-carrier.mjs): carrier.js once per file, then per batch X.png + X.run.js
  writeFileSync(join(F, 'carrier.js'), carrierInstallCode());
  writeFileSync(join(F, 'carriers-clean.js'), carriersCleanCode());
  log(`this run (--max-calls ${maxCalls}): send ${send.length ? send.join(', ') : 'nothing'} (${used} calls)${stopBefore ? `; stops before ${stopBefore}` : ''}`);
  if (runWaves.length) log(`waves (courier route: the batches of one wave can go at the same time, one courier each; a wave starts when the one before is ingested): ${runWaves.map((w, i) => `${i + 1}) ${w.join(' ')}`).join(' | ')}`);
  if (tot.screenshot) log('screenshots: after the screen batches run figma.mjs shots --out <dir> (2x clones on page _vd-shots, then ingest-shots and shots-clean: 2 more use_figma calls; README "Figma CLI" step 3)');
  for (const w of [...pre, ...warnings]) log(`warning: ${w}`);
  if (tot.useFigma + tot.screenshot > maxCalls) log(`warning: the plan needs ${tot.useFigma + tot.screenshot} calls, over --max-calls ${maxCalls}: after this run, ingest the results and run plan again to continue`);
  return 0;
}

// ---------------- ingest ----------------
const isBox = (b) => Array.isArray(b) && b.length === 4 && b.every((v) => typeof v === 'number' && Number.isFinite(v));
const isArr = (x) => Array.isArray(x);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function validateScreenBatch(res, entry, D) {
  const bad = [];
  if (!isObj(res)) return ['not an object'];
  if (res.batch !== entry.n) bad.push(`batch is ${JSON.stringify(res.batch)}, expected ${entry.n}`);
  if (typeof res.page !== 'string') bad.push('page is not a string');
  if (!isArr(res.screens)) return [...bad, 'screens is not an array'];
  const seen = new Set();
  for (const [i, s] of res.screens.entries()) {
    const at = `screens[${i}]`;
    if (!isObj(s) || typeof s.screen !== 'string') { bad.push(`${at}: no screen id`); continue; }
    if (!entry.screens.includes(s.screen)) { bad.push(`${at}: screen ${s.screen} is not in ${entry.file}`); continue; }
    if (seen.has(s.screen)) bad.push(`${at}: screen ${s.screen} twice`);
    seen.add(s.screen);
    if (s.extra !== undefined && !(isArr(s.extra) && s.extra.every((x) => typeof x === 'string'))) bad.push(`${at}: extra is not a list of ids`);
    if (s.edited === true) {
      if (typeof s.root !== 'string' || typeof s.sig !== 'string') bad.push(`${at}: an edited screen needs root and sig`);
      continue;
    }
    if (!isArr(s.fontMissing)) bad.push(`${at}: fontMissing is not an array`);
    if (!isArr(s.errors) || !s.errors.every((x) => isObj(x) && typeof x.o === 'string')) bad.push(`${at}: errors is not a list of { o, msg }`);
    if (s.root === undefined) continue; // root failed
    if (typeof s.root !== 'string') { bad.push(`${at}: root is not an id`); continue; }
    if (typeof s.sig !== 'string') bad.push(`${at}: sig is missing`);
    if (s.unbound !== undefined && !isArr(s.unbound)) bad.push(`${at}: unbound is not an array`);
    if (s.unsupported !== undefined && !isObj(s.unsupported)) bad.push(`${at}: unsupported is not an object`);
    // R123: a component variant's root as the batch left it: [sizing H, sizing V, width, height]
    if (s.fin !== undefined && !(isArr(s.fin) && s.fin.length === 4 && s.fin.slice(0, 2).every((x) => typeof x === 'string') && s.fin.slice(2).every((x) => typeof x === 'number' && Number.isFinite(x)))) bad.push(`${at}: fin is not [sizing, sizing, width, height]`);
    const T = D.screens.find((x) => x.screen === s.screen).T, n = ordOf(T).length;
    if (!isArr(s.nodes)) { bad.push(`${at}: nodes is not an array`); continue; }
    if (s.nodes.length !== n) bad.push(`${at}: nodes has ${s.nodes.length} entries, the encoding has ${n}`);
    s.nodes.forEach((t, j) => {
      if (t === 0) return;
      const ok = isArr(t) && t.length >= 2 && t.length <= 4 && (typeof t[0] === 'number' || typeof t[0] === 'string') && isBox(t[1]) &&
        (t.length < 3 || t[2] === 0 || (res.z === 1 && t[2] === 1) || isBox(t[2])) && (t.length < 4 || isObj(t[3]));
      if (!ok) bad.push(`${at}.nodes[${j}]: not 0 or [fid, A, dB?, d?]`);
    });
  }
  for (const s of entry.screens) if (!seen.has(s)) bad.push(`screen ${s} of ${entry.file} is missing`);
  return bad;
}

export function validateVarsBatch(res, entry, index) {
  const bad = [];
  if (!isObj(res)) return ['not an object'];
  if (res.batch !== index) bad.push(`batch is ${JSON.stringify(res.batch)}, expected ${index} (vars batches count from 0)`);
  for (const k of ['collections', 'variables', 'textStyles', 'effectStyles']) if (!isObj(res[k])) bad.push(`${k} is not an object`);
  if (!isArr(res.errors)) bad.push('errors is not an array');
  else res.errors.forEach((x, i) => { if (!isObj(x) || typeof x.msg !== 'string' || (x.kind !== undefined && typeof x.kind !== 'string') || (x.name !== undefined && typeof x.name !== 'string')) bad.push(`errors[${i}]: not { msg, kind?, name? }`); });
  if (!isArr(res.fontMissing)) bad.push('fontMissing is not an array');
  else res.fontMissing.forEach((x, i) => { if (!isObj(x)) bad.push(`fontMissing[${i}]: not an object`); });
  return bad;
}

const keyOf = (st, res, given) => {
  if (given != null) {
    const g = String(given);
    const k = /^\d+$/.test(g) ? `batch-${pad(+g)}` : g;
    if (!st.batches[k]) throw new UsageError(`--batch ${g}: no such batch (${st.order.join(', ')})`);
    return k;
  }
  if (isObj(res) && res.layout === 1 && st.batches.layout) return 'layout';
  if (isObj(res) && typeof res.runtime === 'string' && res.rtc && st.batches['runtime-cmp']) return 'runtime-cmp';
  if (isObj(res) && typeof res.runtime === 'string' && st.batches.runtime) return 'runtime';
  if (isObj(res) && isObj(res.cm) && Number.isInteger(res.batch)) return `cmp-${pad(res.batch)}`;
  if (isObj(res) && isObj(res.screens) && Number.isInteger(res.ids)) return `ids-${pad(res.ids)}`;
  if (isObj(res) && isArr(res.screens) && Number.isInteger(res.batch)) return `batch-${pad(res.batch)}`;
  if (isObj(res) && isObj(res.collections) && Number.isInteger(res.batch)) return `vars-${pad(res.batch + 1)}`;
  throw new UsageError('cannot tell which batch this result belongs to (no batch number); pass --batch');
};

// the closing jobs still to send (courier route: the keys are picked by hand, so a run can stop before them): the
// layout job once a screen batch is built (it places the built frames, a screen not built yet is not an error), and
// every ids batch planned. figma.mjs left exits 1 while one is pending; ingest prints the same line.
export function closingLeft(st) {
  const ks = (st.order || []).filter((k) => st.batches[k] && st.batches[k].status !== 'done');
  const built = (st.order || []).some((k) => st.batches[k] && st.batches[k].kind === 'screens' && st.batches[k].status === 'done');
  return ks.filter((k) => (st.batches[k].kind === 'layout' && built) || st.batches[k].kind === 'ids');
}
const closingLine = (ks) => `still to send: ${ks.join(' ')} (${ks.includes('layout') ? 'layout places the built screen frames in their sections' : ''}${ks.includes('layout') && ks.length > 1 ? '; ' : ''}${ks.some((k) => k !== 'layout') ? 'ids batches put the official IDs on the layers' : ''}); figma.mjs left exits 1 until they are ingested`;

async function left(argv, log) {
  const o = args(argv, { out: { type: 'string' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  const st = loadState(o.out), ks = closingLeft(st);
  const pend = (st.order || []).filter((k) => st.batches[k].status !== 'done' && !ks.includes(k));
  if (pend.length) log(`not sent (not required to close this run): ${pend.join(' ')}`);
  if (ks.length) { log(closingLine(ks)); return 1; }
  log('left: nothing to close (layout and ids done or not needed)');
  return 0;
}

async function ingest(argv, log) {
  const o = args(argv, { out: { type: 'string' }, result: { type: 'string' }, batch: { type: 'string' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  if (!o.result) throw new UsageError('--result <file> is required');
  const st = loadState(o.out), F = figDir(o.out);
  const { res, text: resText } = readRes(resolve(o.result), 'result file');
  // the loader refused to build: nothing changed in Figma
  if (isObj(res) && typeof res.stale === 'string') throw new UsageError(`batch ${res.batch}: the file has runtime ${res.have || '(none)'}, the batch needs ${res.stale}: send ${res.rtc ? 'runtime-cmp' : 'runtime'}.js, ingest its result, then send the batch again`);
  if (isObj(res) && res.damaged) throw new UsageError(`batch ${res.batch}: its data arrived changed (hash mismatch); nothing was built: send the file content verbatim`);
  const key = keyOf(st, res, o.batch);
  const b = st.batches[key];
  if (!b) throw new UsageError(`${key}: not in the plan (${st.order.join(', ')})`);
  const built = b.kind === 'screens' || b.kind === 'cmp'; // a component batch returns screen-like results, one per variant
  const D = built || b.kind === 'ids' ? readJson(join(F, b.data), `data of ${key}`) : null;
  const bad = built ? [...validateScreenBatch(res, b, D), ...(b.kind === 'cmp' && !isObj(res.cm) ? ['cm is missing (not the result of a component batch)'] : [])]
    : b.kind === 'ids' ? validateIdsResult(res, D.jobs, b.n)
    : b.kind === 'runtime' ? (isObj(res) && res.runtime === b.hash ? [] : [`runtime is ${JSON.stringify(isObj(res) ? res.runtime : res)}, expected ${b.hash}`])
    : b.kind === 'layout' ? (isObj(res) && res.layout === 1 && Number.isInteger(res.moved) && isArr(res.missing) && res.missing.every((x) => typeof x === 'string') ? [] : ['not a layout result ({ layout: 1, moved, missing, sections })'])
      : validateVarsBatch(res, b, st.order.filter((k) => st.batches[k].kind === 'vars').indexOf(key));
  // a screen batch result carries the hash the loader computed in Figma: a result retyped or cut on the way fails here
  if ((built || b.kind === 'ids') && !bad.length && res.h !== resultHash(res)) bad.push(res.h === undefined ? 'no result hash h (not the output of this batch\'s loader)' : `result hash h ${res.h} does not match its content (${resultHash(res)}): it was changed after Figma returned it; save the use_figma output verbatim`);
  if (bad.length) throw new UsageError(`${o.result} is not a valid result of ${key}:\n  ${bad.slice(0, 20).join('\n  ')}${bad.length > 20 ? `\n  ... ${bad.length - 20} more` : ''}`);
  const file = `result-${key}.json`;
  // a compact screen result (z: 1) is kept expanded, so later steps read plain nodes
  if (built && res.z === 1) writeFileSync(join(F, file), JSON.stringify(expandNodes(res, D)));
  else writeFileSync(join(F, file), resText);
  if (b.kind === 'layout') {
    // a screen not built yet is not an error: it is placed by the layout job of a later plan
    b.status = res.error ? 'failed' : 'done'; b.result = file;
    if (res.error) b.errors = [{ msg: String(res.error) }]; else delete b.errors;
    log(`layout: ${b.status}; ${res.moved} screen frames in ${res.sections} sections${res.missing.length ? `; not on the page yet: ${res.missing.slice(0, 5).join(', ')}${res.missing.length > 5 ? ', ...' : ''}` : ''}${res.error ? `; ${res.error}` : ''}`);
  } else if (b.kind === 'runtime') {
    b.status = 'done'; b.result = file;
    log(`${key}: done (${res.runtime}, ${res.bytes} chars installed)`);
  } else if (b.kind === 'cmp') {
    // per variant: built (root = the component) or failed; set-level errors (combine, properties) fail the batch
    let failed = res.cm.errors && res.cm.errors.length ? 1 : 0;
    st.components ||= {};
    for (const s of res.screens) {
      const rec = { batch: key, result: file };
      if (s.edited === true) Object.assign(rec, { status: 'skippedEdited', root: s.root, sig: s.sig, edited: true, skippedEdited: true });
      else if (s.root === undefined) { failed++; Object.assign(rec, { status: 'failed', errors: s.errors, fontMissing: s.fontMissing.length }); }
      else Object.assign(rec, { status: 'done', root: s.root, sig: s.sig, errors: s.errors.length, fontMissing: s.fontMissing.length });
      st.components[s.screen.replace(/^cmp:/, '')] = rec;
    }
    b.status = failed ? 'failed' : 'done';
    b.result = file;
    if (res.cm.errors && res.cm.errors.length) b.errors = res.cm.errors; else delete b.errors;
    const kept = res.screens.filter((s) => s.edited === true).map((s) => s.screen.replace(/^cmp:/, ''));
    log(`${key}: ${b.status}; ${res.screens.filter((s) => s.root !== undefined && s.edited !== true).length}/${res.screens.length} variants built,${kept.length ? ` edited by hand, kept (skippedEdited; --force cmp:<name> rebuilds): ${kept.join(', ')},` : ''} ${Object.keys(res.cm.sets || {}).length} components${res.cm.swapped ? `, ${res.cm.swapped} instances moved to the new build` : ''}${res.cm.oldKept ? `, ${res.cm.oldKept} old components kept (instances left)` : ''}${failed ? `; errors: ${[...(res.cm.errors || []).map((x) => `${x.o}: ${x.msg}`), ...res.screens.filter((s) => s.root === undefined).map((s) => s.screen)].slice(0, 3).join('; ')}` : ''}`);
  } else if (b.kind === 'ids') {
    // the screens whose every node got its ID are recorded (st.ids); a node missing in Figma or an error keeps the
    // screen pending (the next plan sends it again); the Figma ids of the written nodes go into the ledger
    // the ledger folder is stored relative to the figma folder (an absolute one from older data resolves as it is)
    const dir = resolve(F, D.dir);
    let led;
    try { led = readLedger(dir); } catch (e) { throw new UsageError(e.message); }
    st.ids ||= {};
    const changed = {}, miss = [], left = [], errs = res.errors;
    let nodes = 0;
    for (const j of D.jobs) {
      const r = res.screens[j.screen], je = errs.filter((x) => x.s === j.screen);
      nodes += r.n;
      const L = led.screens[j.screen];
      // more missing than listed: which ones is not known, so none of that screen's Figma ids is recorded
      if (L && !r.more && ledgerFigma(L, j.entries, new Set([...r.missing, ...je.map((x) => x.f)]))) changed[j.screen] = L;
      const nm = r.missing.length + (r.more || 0);
      if (!nm && !je.length && r.n === j.entries.length) st.ids[j.screen] = { hash: j.hash, ...(j.unw ? { unw: j.unw } : {}) };
      else if (nm) miss.push(`${j.screen} ${nm} (${r.missing.slice(0, 3).join(', ')}${nm > 3 ? ', ...' : ''})`);
      else if (!je.length) left.push(`${j.screen} (${r.n} of ${j.entries.length} written)`);
    }
    if (Object.keys(changed).length) writeLedger(dir, { screens: changed });
    const ne = errs.length + (res.errMore || 0);
    b.status = ne ? 'failed' : 'done';
    b.result = file;
    if (ne) b.errors = errs; else { delete b.errors; delete b.lastFailed; }
    log(`${key}: ${b.status}; IDs on ${nodes} nodes of ${D.jobs.map((j) => j.screen).join(', ')}${miss.length ? `; missing in Figma (not written, the screen stays pending): ${miss.join('; ')}` : ''}${ne ? `; ${ne} errors (the screen stays pending): ${errs.slice(0, 3).map((x) => `${x.s} ${x.f}: ${x.msg}`).join('; ')}` : ''}${left.length ? `; pending (errors not listed): ${left.join(', ')}` : ''}`);
  } else if (b.kind === 'vars') {
    b.status = res.errors.length ? 'failed' : 'done';
    b.result = file;
    if (res.errors.length) b.errors = res.errors; else { delete b.errors; delete b.lastFailed; }
    b.fontMissing = res.fontMissing.length;
    log(`${key}: ${b.status}${res.errors.length ? ` (${res.errors.length} errors: ${res.errors.slice(0, 3).map((x) => [x.kind, x.name].filter((v) => v != null).join(' ') + (x.kind != null || x.name != null ? ': ' : '') + x.msg).join('; ')})` : ''}${res.signed ? `; values changed: ${res.signed.again} of ${res.signed.roots} screens / variants signed again (the reflow is not a hand edit), ${res.signed.edited} edited by hand` : ''}${res.signWarn ? `; warning: the screens were not signed again (${res.signWarn}): they may read as edited` : ''}`);
  } else {
    let failed = 0;
    for (const s of res.screens) {
      const prevRec = st.screens[s.screen];
      const rec = { batch: key, result: file, ...(prevRec && prevRec.hash ? { hash: prevRec.hash } : {}), ...(prevRec && prevRec.hash0 ? { hash0: prevRec.hash0 } : {}) };
      if (s.extra && s.extra.length) rec.extra = s.extra;
      if (s.edited === true) Object.assign(rec, { status: 'skippedEdited', root: s.root, sig: s.sig, edited: true, skippedEdited: true });
      else if (s.root === undefined) { failed++; Object.assign(rec, { status: 'failed', errors: s.errors, fontMissing: s.fontMissing.length }); }
      else {
        const unbound = {};
        for (const u of s.unbound || []) unbound[u.reason] = (unbound[u.reason] || 0) + 1;
        Object.assign(rec, { status: 'done', root: s.root, sig: s.sig, errors: s.errors.length, fontMissing: s.fontMissing.length, unbound });
      }
      st.screens[s.screen] = rec;
    }
    b.status = failed ? 'failed' : 'done';
    b.result = file;
    if (isObj(res.prof)) b.prof = res.prof; else delete b.prof;
    // a screen built again from the HTML: the IDs deleted in Figma let their node path go (ids-ledger releaseBuilt), so
    // the rebuilt nodes get new IDs on the next ids run instead of staying without one
    const rebuilt = res.screens.filter((s) => st.screens[s.screen].status === 'done').map((s) => s.screen);
    const idsDir = st.idsDir ? resolve(F, st.idsDir) : null;
    if (rebuilt.length && idsDir && existsSync(idsDir)) {
      let led = null;
      try { led = readLedger(idsDir); } catch { led = null; } // a broken ledger is reported by the ids step
      const changed = {};
      for (const s of rebuilt) { let c; try { c = screenCode(s); } catch { continue; } const L = led && led.screens[c]; if (L && releaseBuilt(L)) changed[c] = L; }
      if (Object.keys(changed).length) { writeLedger(idsDir, { screens: changed }); log(`${key}: IDs deleted in Figma on ${Object.keys(changed).join(', ')}: their rebuilt nodes get new IDs on the next ids run (ids.mjs, then answer.mjs --ids)`); }
    }
    const by = (k) => res.screens.filter((s) => st.screens[s.screen].status === k).map((s) => s.screen);
    if (b.prof) log(`${key} prof (ms): ${Object.entries(b.prof).sort((x, y) => y[1] - x[1]).map(([k, v]) => `${k} ${v}`).join(', ')}`);
    // a frame built after the layout job ran sits outside the sections: the layout job goes again
    if (by('done').length && st.batches.layout && st.batches.layout.status === 'done') { st.batches.layout.status = 'pending'; log(`${key}: layout pending again (frames built after it ran)`); }
    log(`${key}: ${b.status}; built ${by('done').join(', ') || 'none'}${by('skippedEdited').length ? `; edited by hand, kept (skippedEdited): ${by('skippedEdited').join(', ')}` : ''}${failed ? `; failed: ${by('failed').join(', ')}` : ''}`);
  }
  writeFileSync(statePath(o.out), json(st));
  const cl = closingLeft(st);
  if (cl.length) log(closingLine(cl));
  return 0;
}

// ---------------- shots (2x screenshots, T8) ----------------
// get_screenshot caps at a node's native size, so a screen frame shoots at 1x. shots.js clones every built frame onto
// the page _vd-shots (the clone is created next to its original, then moved: the Screens page ends as it was), rescales
// the clone 2x and lines the clones up in a row; the AI shoots each clone, then shots-clean.js removes them.
export const SHOTS_PAGE = '_vd-shots';
export function shotsPayload(screens, { page = SHOTS_PAGE, scale = 2, gap = 80, scan = null } = {}) {
  const D = { page, scale, gap, screens };
  return `// vuong-design 2x screenshots (figma.mjs shots): rescaled clones of the screen frames on their own page
const D = ${JSON.stringify(D)};
const F = figma;
let pg = F.root.children.find((p) => p.name === D.page);
if (!pg) { pg = F.createPage(); pg.name = D.page; }
if (pg.loadAsync) await pg.loadAsync();
for (const c of [...pg.children]) c.remove();
const out = { page: pg.id, clones: {}, sizes: {}, missing: [], errors: [] };
let x = 0;
for (const s of D.screens) {
  try {
    const n = await F.getNodeByIdAsync(s.root);
    if (!n || n.removed) { out.missing.push(s.screen); continue; }
    const c = n.clone();
    pg.appendChild(c);
    c.rescale(D.scale);
    c.x = x; c.y = 0; x += c.width + D.gap;
    out.clones[s.screen] = c.id;
    out.sizes[s.screen] = [Math.round(c.width * 100) / 100, Math.round(c.height * 100) / 100];
  } catch (e) { out.errors.push({ screen: s.screen, msg: String((e && e.message) || e).slice(0, 200) }); }
}
${scan ? scanSnippet(scan) : ''}return out;
`;
}
export function shotsCleanPayload({ page = SHOTS_PAGE } = {}) {
  return `// vuong-design: remove the screenshot clones (figma.mjs shots-clean)
const D = ${JSON.stringify({ page })};
const F = figma, pg = F.root.children.find((p) => p.name === D.page);
if (!pg) return { page: null, removed: 0, pageRemoved: false };
if (pg.loadAsync) await pg.loadAsync();
const id = pg.id, n = pg.children.length;
for (const c of [...pg.children]) c.remove();
let pageRemoved = false;
if (F.currentPage !== pg && F.root.children.length > 1) { pg.remove(); pageRemoved = true; }
return { page: id, removed: n, pageRemoved };
`;
}

async function shots(argv, log) {
  const o = args(argv, { out: { type: 'string' }, ids: { type: 'string' }, all: { type: 'boolean' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  const st = loadState(o.out), F = figDir(o.out);
  const list = Object.entries(st.screens).filter(([, s]) => s.status === 'done' && s.root).map(([screen, s]) => ({ screen, root: s.root }));
  if (!list.length) throw new UsageError('no built screen in state.json (send and ingest the screen batches first)');
  // Task 7: the scan of the screens whose IDs were written rides in this call; what does not fit goes to scan-02...
  const tg = scanTargets(st, F, o.ids, !!o.all);
  let code = shotsPayload(list), chunks = [];
  if (tg.screens.length) {
    const base = Buffer.byteLength(code, 'utf8') + 120 + list.length * 90;
    chunks = planScan(tg.screens, { base, all: !!o.all, k: scanKey() });
    if (chunks[0].screens.length) code = shotsPayload(list, { scan: scanData(chunks[0].screens, { n: 1, all: !!o.all, max: chunks[0].max, full: chunks[0].full, k: chunks[0].k }) });
  }
  writeScript(join(F, 'shots.js'), code);
  log(`shots: ${join(F, 'shots.js')} clones ${list.length} screen frames (${list.map((s) => s.screen).join(', ')}) at 2x onto page ${SHOTS_PAGE}${chunks.length && chunks[0].screens.length ? ` and scans ${chunks[0].screens.length} for nodes edited by hand (${Buffer.byteLength(code, 'utf8')} B)` : ''}`);
  if (tg.screens.length || st.scanJobs) writeScanJobs(st, F, chunks, 'shots.js', log);
  for (const w of tg.skipped) log(`scan: ${w}`);
  log('next: send it with use_figma, save the result, run figma.mjs ingest-shots --out <dir> --result <file>');
  return 0;
}

// ---------------- scan (plan 6 Task 7, spec 10): nodes added, copied, deleted or moved by hand ----------------
// The screens to scan: built (done or kept as edited) with their IDs written (state.json ids) and the ids batch up to
// date (a screen still waiting for its ids batch has nodes without vid that are not hand-made); '_components' = the
// built component variants (not icons) once their IDs were written. -> { screens: [{ screen, root, nodes }], skipped }
export function scanTargets(st, F, idsOpt, all = false) {
  const out = { screens: [], skipped: [] };
  if (!st.ids || !Object.keys(st.ids).length) return out;
  const dir = idsOpt ? resolve(idsOpt) : st.idsDir ? resolve(F, st.idsDir) : null;
  if (!dir || !existsSync(dir)) { out.skipped.push(`the ID ledger folder is not known (${dir || 'plan again, or pass --ids <dir>'}): nothing scanned`); return out; }
  let led, jobs;
  try { led = readLedger(dir); ({ jobs } = idsJobs(st, F, dir, led)); } catch (e) { out.skipped.push(`cannot read the ID ledger (${e.message}): nothing scanned`); return out; }
  const hashOf = new Map(jobs.map((j) => [j.screen, j.hash]));
  const ok = (code) => st.ids[code] && (!hashOf.has(code) || hashOf.get(code) === st.ids[code].hash);
  const count = (nodes) => nodes.filter((e) => e.status !== 'deleted').reduce((a, e) => a + 1 + (e.copies || []).length, 0);
  const late = [];
  for (const [raw, sc] of Object.entries(st.screens)) {
    if ((sc.status !== 'done' && sc.status !== 'skippedEdited') || !sc.root) continue;
    let code;
    try { code = screenCode(raw); } catch { continue; }
    if (!st.ids[code]) continue;
    if (!ok(code)) { late.push(code); continue; }
    out.screens.push({ screen: code, root: sc.root, nodes: count((led.screens[code] && led.screens[code].nodes) || []), ...(all ? { vscan: false } : {}) });
  }
  // the components: one scan unit per component ('_components:<name>', its variants), so no unit is the whole page
  const byKey = new Map();
  for (const [n, r] of Object.entries(st.components || {})) {
    if (n.startsWith('icon/') || !r.root || (r.status !== 'done' && r.status !== 'skippedEdited')) continue;
    const key = n.split('/')[0];
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(r.root);
  }
  if (st.ids._components && byKey.size) {
    if (ok('_components')) {
      for (const [key, roots] of byKey) {
        const c = (led.components.components || []).find((x) => x.key === key);
        out.screens.push({ screen: `_components:${key}`, root: roots, nodes: roots.length * (1 + ((c && c.nodes) || []).length), ...(all ? { vscan: false } : {}) });
      }
    } else late.push('_components');
  }
  // the screens of a scan file planned but never ingested: their vscan may be written already, so they are scanned
  // whatever their vscan (M1)
  const pend = new Set(Object.values(st.scanJobs || {}).filter((j) => j.status === 'pending').flatMap((j) => j.screens));
  const again = out.screens.filter((x) => pend.has(x.screen) && x.vscan !== false);
  for (const x of again) x.vscan = false;
  if (again.length) out.skipped.push(`${again.map((x) => x.screen).join(', ')}: in a scan file never ingested, scanned again whatever their vscan`);
  if (late.length) out.skipped.push(`${late.join(', ')} not scanned: their ids batch is not sent yet (figma.mjs plan, send it, then scan)`);
  out.dir = dir;
  return out;
}

// a key per planned scan, echoed by its result (an older scan file's result is refused)
const scanKey = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
// st.scanJobs = { 'scan-NN': { n, k, file, screens } } (the first may be shots.js); old scan-NN.js files go
function writeScanJobs(st, F, chunks, firstFile, log, bridge = false) {
  const jobs = {};
  for (const c of chunks) {
    if (!c.screens.length) continue;
    const key = `scan-${pad(c.n)}`;
    const file = c.n === 1 && firstFile ? firstFile : `${key}.js`;
    if (file === `${key}.js`) writeScript(join(F, file), c.code);
    jobs[key] = { n: c.n, ...(c.k ? { k: c.k } : {}), file, screens: c.screens.map((x) => x.screen), status: 'pending', ...(c.all ? { all: true } : {}) };
  }
  for (const k of Object.keys(st.scanJobs || {})) if (!(jobs[k] && jobs[k].file === `${k}.js`)) for (const x of ['.js', '.png', '.run.js']) { const f = join(F, k + x); if (existsSync(f)) rmSync(f); }
  if (Object.keys(jobs).length) st.scanJobs = jobs; else delete st.scanJobs;
  writeFileSync(join(F, 'state.json'), json(st));
  const more = Object.entries(jobs).filter(([, j]) => j.file !== firstFile);
  // through the bridge, serve sends these itself in the same run: no use_figma hint
  if (more.length && !bridge) log(`scan: ${more.map(([k, j]) => `${k}.js (${j.screens.length} screen${j.screens.length === 1 ? '' : 's'})`).join(', ')}: ${firstFile ? 'over the 50 000 B of one call with the shots, ' : ''}send ${more.length === 1 ? 'it' : 'each'} with use_figma and run figma.mjs ingest-scan --out <dir> --result <file>`);
}

// the root (state.json screens) of a screen code; null for '_components:*' or an unknown code
function rootOfCode(st, code) {
  for (const [raw, sc] of Object.entries(st.screens || {})) { try { if (screenCode(raw) === code) return sc.root || null; } catch { /* not a screen code */ } }
  return null;
}

// The screens of an ingested scan that came back `later` (over the call's byte budget): the next call is planned from
// exactly those, after the last scan job (scan-NN.js, status pending), with the job's --all. A screen that is no
// longer a scan target (rebuilt, its ids batch out of date) is left for the next scan. -> [new job key]
function planFollowUp(st, F, idsOpt, job, later) {
  const want = new Set(later);
  const xs = scanTargets(st, F, idsOpt, !!job.all).screens.filter((x) => want.has(x.screen));
  if (!xs.length) return [];
  const n = Math.max(0, ...Object.values(st.scanJobs || {}).map((j) => j.n || 0)) + 1;
  const keys = [];
  for (const c of planScan(xs, { first: n, all: !!job.all, k: scanKey() })) {
    if (!c.screens.length) continue;
    const key = `scan-${pad(c.n)}`;
    writeScript(join(F, `${key}.js`), c.code);
    st.scanJobs[key] = { n: c.n, k: c.k, file: `${key}.js`, screens: c.screens.map((x) => x.screen), status: 'pending', ...(c.all ? { all: true } : {}) };
    keys.push(key);
  }
  return keys;
}

async function scan(argv, log) {
  const o = args(argv, { out: { type: 'string' }, ids: { type: 'string' }, all: { type: 'boolean' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  const st = loadState(o.out), F = figDir(o.out);
  const tg = scanTargets(st, F, o.ids, !!o.all);
  for (const w of tg.skipped) log(`scan: ${w}`);
  if (!tg.screens.length) { if (st.scanJobs) writeScanJobs(st, F, [], null, log); log('scan: no screen to scan (a screen is scanned once its IDs were written: figma.mjs plan, send the ids batch)'); return 0; }
  const chunks = planScan(tg.screens, { all: !!o.all, k: scanKey() });
  writeScanJobs(st, F, chunks, null, log);
  log(`scan: ${chunks.length} call${chunks.length === 1 ? '' : 's'} (${chunks.map((c) => `scan-${pad(c.n)}.js ${c.bytes} B, ${c.screens.length} screens`).join('; ')})${o.all ? ', every screen scanned again (--all)' : ''}`);
  return 0;
}

// the scan part of a shots / scan result: one hand-<screen>.json per scanned screen (classified against the ledger)
function ingestScanPart(st, F, res, key, idsOpt, log) {
  const job = st.scanJobs && st.scanJobs[key];
  if (!job) throw new UsageError(`${key}: not a scan of this plan (figma.mjs shots / scan writes it)`);
  const again = 'the scanned screens already have their vscan in Figma: run figma.mjs scan --out <dir> --all, send the scan-NN.js files and ingest-scan their results';
  const bad = validateScanResult(res, job);
  if (!bad.length && res.h !== resultHash(res)) bad.push(res.h === undefined ? 'no result hash h' : `result hash h ${res.h} does not match its content: save the use_figma output verbatim`);
  if (bad.length) throw new UsageError(`${key}: not a valid scan result:\n  ${bad.slice(0, 20).join('\n  ')}\n${again}`);
  const dir = idsOpt ? resolve(idsOpt) : st.idsDir ? resolve(F, st.idsDir) : null;
  let led = null;
  try { if (dir && existsSync(dir)) led = readLedger(dir); } catch { led = null; }
  const done = [], same = [], later = [], fail = [];
  for (const r of res.screens) {
    if (st.scanTooBig && (r.t || r.same)) { delete st.scanTooBig[r.screen]; if (!Object.keys(st.scanTooBig).length) delete st.scanTooBig; }
    if (r.same) { same.push(r.screen); continue; }
    if (r.later) { later.push(r.screen); continue; }
    if (r.missing || r.error) { fail.push(`${r.screen} (${r.missing ? 'root not found' : r.error})`); continue; }
    // recorded with the root it was scanned on (next.mjs does not ask again for its scan until it is rebuilt)
    if (r.tooBig) { fail.push(`${r.screen} (its scan alone is ${r.tooBig} B, over one call: not scanned; tell the plugin maintainers)`); (st.scanTooBig ||= {})[r.screen] = rootOfCode(st, r.screen); continue; }
    const d = decodeScan(r);
    const L = r.screen.startsWith('_components') ? led && led.components : led && led.screens[r.screen];
    const cls = L ? classifyScan(d, L) : null;
    const counts = cls ? handCounts(cls) : null;
    writeFileSync(join(F, `hand-${safe(r.screen)}.json`), handText({ ...d, counts, unwritten: cls ? cls.unwritten : [] }));
    // no node without its vid any more: the next loss is sent again (st.ids[s].unw is for one loss only)
    if (cls && !cls.unwritten.length && st.ids && st.ids[r.screen] && st.ids[r.screen].unw) delete st.ids[r.screen].unw;
    done.push({ screen: r.screen, counts });
  }
  job.status = later.length || fail.length ? 'partial' : 'done';
  writeFileSync(join(F, `result-${key}.json`), JSON.stringify(res));
  const follow = later.length ? planFollowUp(st, F, idsOpt, job, later) : [];
  const KS = ['added', 'copies', 'deleted', 'moved', 'unwritten', 'unclear'];
  const edits = done.filter((x) => x.counts && KS.some((k) => x.counts[k]));
  log(`${key}: ${done.length} screen${done.length === 1 ? '' : 's'} scanned, ${same.length} unchanged since the last scan${edits.length ? `; edited by hand: ${edits.slice(0, 6).map((x) => `${x.screen} (${KS.filter((k) => x.counts[k]).map((k) => `${x.counts[k]} ${k}`).join(', ')})`).join('; ')}${edits.length > 6 ? '; ...' : ''}` : ''}`);
  const noFile = same.filter((s) => !existsSync(join(F, `hand-${safe(s)}.json`)));
  if (noFile.length) log(`  unchanged but never ingested: ${noFile.join(', ')} (an earlier scan result was lost): ${again}`);
  if (later.length) log(follow.length ? `  ${later.length} screen${later.length === 1 ? '' : 's'} did not fit in this call (later): ${follow.map((k) => `${k}.js`).join(', ')} planned for them: send it with use_figma (or serve --scan) and run figma.mjs ingest-scan --out <dir> --result <file>`
    : `  not in this result (over the size of one call): ${later.join(', ')}: run figma.mjs scan --out <dir>, send scan-NN.js, ingest-scan`);
  if (fail.length) log(`  not scanned: ${fail.join('; ')}`);
  if (edits.length) log(`  next: node core/ids.mjs ... --figma ${F.replace(/[\\/]figma$/, '')} proposes their IDs (hand-<screen>.json in ${F}); then answer.mjs --ids`);
}

async function ingestScan(argv, log) {
  const o = args(argv, { out: { type: 'string' }, result: { type: 'string' }, ids: { type: 'string' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  if (!o.result) throw new UsageError('--result <file> is required');
  const st = loadState(o.out), F = figDir(o.out);
  const { res } = readRes(resolve(o.result), 'scan result');
  if (!isObj(res) || !Number.isInteger(res.scan)) throw new UsageError(`${o.result}: not a scan result (no scan number)`);
  ingestScanPart(st, F, res, `scan-${pad(res.scan)}`, o.ids, log);
  writeFileSync(statePath(o.out), json(st));
  return 0;
}

async function ingestShots(argv, log) {
  const o = args(argv, { out: { type: 'string' }, result: { type: 'string' }, ids: { type: 'string' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  if (!o.result) throw new UsageError('--result <file> is required');
  const st = loadState(o.out), F = figDir(o.out);
  const { res, text: resText } = readRes(resolve(o.result), 'shots result');
  const bad = [];
  if (!isObj(res)) bad.push('not an object');
  else {
    if (typeof res.page !== 'string') bad.push('page is not a string');
    if (!isObj(res.clones)) bad.push('clones is not an object');
    else for (const [s, id] of Object.entries(res.clones)) {
      if (!st.screens[s]) bad.push(`clones.${s}: no such screen`);
      if (typeof id !== 'string') bad.push(`clones.${s}: not a node id`);
    }
    if (res.sizes !== undefined && !(isObj(res.sizes) && Object.values(res.sizes).every((v) => isArr(v) && v.length === 2 && v.every((x) => typeof x === 'number')))) bad.push('sizes is not { screen: [w, h] }');
  }
  if (bad.length) throw new UsageError(`${o.result} is not a valid shots result:\n  ${bad.join('\n  ')}`);
  // the scan part (Task 7) is checked before anything is written
  const sj = st.scanJobs && st.scanJobs['scan-01'] && st.scanJobs['scan-01'].file === 'shots.js' ? 'scan-01' : null;
  if (res.scan !== undefined) {
    if (!sj) throw new UsageError(`${o.result}: it has a scan part but shots.js of this plan has none (a result of an older shots.js?): run figma.mjs shots again`);
    ingestScanPart(st, F, res.scan, sj, o.ids, log);
  } else if (sj) log('warning: the shots result has no scan part although shots.js has one (a result of an older shots.js?): run figma.mjs scan --out <dir> --all to scan again');
  writeFileSync(join(F, 'result-shots.json'), resText);
  // roots: the frame each shot is of (check ignores a shot whose screen was built again since)
  const roots = Object.fromEntries(Object.keys(res.clones).filter((x) => st.screens[x].root).map((x) => [x, st.screens[x].root]));
  st.shots = { page: res.page, clones: res.clones, ...(res.sizes ? { sizes: res.sizes } : {}), ...(res.missing && res.missing.length ? { missing: res.missing } : {}), roots };
  writeFileSync(statePath(o.out), json(st));
  for (const [s, id] of Object.entries(res.clones)) {
    const z = res.sizes && res.sizes[s];
    log(`  ${s}: get_screenshot nodeId ${id}${z ? ` maxDimension ${Math.ceil(Math.max(...z))}` : ' maxDimension = the clone\'s larger side'} -> ${join(F, `shot-${safe(s)}.png`)}`);
  }
  if (res.missing && res.missing.length) log(`missing frames (not cloned): ${res.missing.join(', ')}`);
  log('then: run figma.mjs shots-clean --out <dir> and send shots-clean.js with use_figma');
  return 0;
}

async function shotsClean(argv, log) {
  const o = args(argv, { out: { type: 'string' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  loadState(o.out);
  const p = join(figDir(o.out), 'shots-clean.js');
  writeScript(p, shotsCleanPayload());
  log(`shots-clean: ${p} removes the clones on page ${SHOTS_PAGE} (and the page)`);
  return 0;
}

// ---------------- serve (Figma bridge) ----------------
async function serve(argv, log, deps = {}) {
  const o = args(argv, { out: { type: 'string' }, file: { type: 'string' }, renamed: { type: 'boolean' }, send: { type: 'string', multiple: true }, shots: { type: 'boolean' }, scan: { type: 'boolean' }, port: { type: 'string' }, wait: { type: 'string' } });
  if (!o.out) throw new UsageError('--out <dir> is required');
  const st0 = loadState(o.out), F = figDir(o.out);
  const asked = (o.send || []).flatMap((x) => x.split(',')).map((x) => x.trim()).filter(Boolean);
  if (!asked.length && !o.shots && !o.scan) throw new UsageError('nothing to send: name the batches with --send (keys, run or pending) and/or --shots / --scan');
  const keys = new Set();
  for (const a of asked) {
    if (a === 'run') { for (const k of (st0.run && st0.run.send) || []) keys.add(k); continue; }
    if (a === 'pending') { for (const k of st0.order) if (st0.batches[k].status !== 'done') keys.add(k); continue; }
    const k = /^\d+$/.test(a) ? `batch-${pad(+a)}` : a;
    if (!st0.batches[k]) throw new UsageError(`--send ${a}: no such batch (${st0.order.join(', ')})`);
    keys.add(k);
  }
  const given = o.file != null ? o.file.trim() : null;
  if (given === '') throw new UsageError('--file: the Figma file name is empty');
  if (o.renamed && given == null) throw new UsageError('--renamed needs --file <the new name>');
  if (given == null && !st0.figmaFile) throw new UsageError('--file <Figma file name> is required: this plan was never sent to Figma (jobs go only to a plugin open in that file)');
  if (given != null && st0.figmaFile && given !== st0.figmaFile && !o.renamed) {
    throw new UsageError(`this plan was sent to the Figma file "${st0.figmaFile}", not "${given}": to draw into another file use a new --out; if the file was renamed, add --renamed`);
  }
  const target = given != null ? given : st0.figmaFile;
  if (o.renamed && st0.figmaFile && given !== st0.figmaFile) log(`Figma file renamed: "${st0.figmaFile}" -> "${given}"`);
  const codeJobs = st0.order.filter((k) => keys.has(k));
  const already = codeJobs.filter((k) => st0.batches[k].status === 'done');
  if (already.length) log(`note: already done, sent again: ${already.join(', ')}`);
  const port = o.port == null ? BRIDGE_PORT : num('port', o.port, BRIDGE_PORT);
  if (port !== BRIDGE_PORT && port !== 0) log(`warning: the plugin only reaches port ${BRIDGE_PORT} (manifest devAllowedDomains)`);
  const waitMs = num('wait', o.wait, 300) * 1000;
  mkdirSync(join(F, 'inbox'), { recursive: true });
  // shots are queued after the batches, from the state those batches leave
  let ci = 0, shotList = null, scanQ = null;
  const scanSent = new Set(); // scan jobs queued: an ingest that plans a follow-up (screens back `later`) adds it
  const next = () => {
    if (ci < codeJobs.length) { const k = codeJobs[ci++]; return { key: k, kind: 'code', code: readFileSync(join(F, st0.batches[k].file), 'utf8') }; }
    // Task 7: the scan of the screens whose IDs are written (with --shots too: the bridge shots are exports, the scan
    // goes as code jobs scan-NN, planned from the state the batches leave)
    if (scanQ === null) {
      scanQ = [];
      if (o.scan || o.shots) {
        const st = loadState(o.out), tg = scanTargets(st, F);
        for (const w of tg.skipped) log(`  scan: ${w}`);
        if (tg.screens.length) {
          const chunks = planScan(tg.screens, { k: scanKey() });
          writeScanJobs(st, F, chunks, null, log, true);
          scanQ = chunks.filter((c) => c.screens.length).map((c) => ({ key: `scan-${pad(c.n)}`, kind: 'code', code: c.code }));
          for (const x of scanQ) scanSent.add(x.key);
        }
      }
    }
    if (scanQ.length) return scanQ.shift();
    if (!o.shots) return null;
    if (!shotList) shotList = Object.entries(loadState(o.out).screens).filter(([, s]) => s.status === 'done' && s.root).map(([screen, s]) => ({ screen, root: s.root }));
    const s = shotList.shift();
    return s ? { key: `shot-${s.screen}`, kind: 'shot', screen: s.screen, root: s.root, scale: 2 } : null;
  };
  const shotSizes = {}, shotRoots = {};
  const onResult = async (job, p) => {
    if (!p || !p.ok) return { ok: false, msg: `Figma error: ${(p && p.error) || 'no result'}` };
    if (job.kind === 'shot') {
      const buf = p.png;
      if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return { ok: false, msg: 'not a PNG' };
      writeFileSync(join(F, `shot-${safe(job.screen)}.png`), buf);
      shotSizes[job.screen] = pngSize(buf);
      shotRoots[job.screen] = job.root;
      log(`  ${job.key}: ${shotSizes[job.screen].join(' x ')} px`);
      return { ok: true, msg: shotSizes[job.screen].join('x') };
    }
    if (typeof p.text !== 'string') return { ok: false, msg: 'no result text' };
    const file = join(F, 'inbox', `${job.key}.json`);
    writeFileSync(file, p.text);
    const lines = [];
    if (job.key.startsWith('scan-')) {
      try { await ingestScan(['--out', o.out, '--result', file], (m) => lines.push(m)); } catch (e) {
        if (e instanceof UsageError) return { ok: false, msg: e.message };
        throw e;
      }
      for (const [k, j] of Object.entries(loadState(o.out).scanJobs || {})) {
        if (j.status !== 'pending' || scanSent.has(k)) continue;
        scanSent.add(k);
        (scanQ ||= []).push({ key: k, kind: 'code', code: readFileSync(join(F, j.file), 'utf8') });
      }
      for (const l of lines) log(`  ${l}`);
      return { ok: true, msg: lines[0] || 'ok' };
    }
    let code;
    try { code = await ingest(['--out', o.out, '--result', file, '--batch', job.key], (m) => lines.push(m)); } catch (e) {
      if (e instanceof UsageError) return { ok: false, msg: e.message };
      throw e;
    }
    for (const l of lines) log(`  ${l}`);
    const b = loadState(o.out).batches[job.key];
    if (code !== 0 || b.status !== 'done') return { ok: false, msg: `${job.key} is ${b.status}: ${lines.join('; ')}` };
    return { ok: true, msg: lines[0] || 'ok' };
  };
  const total = codeJobs.length + (o.shots ? Object.values(st0.screens).filter((s) => (s.status === 'done' && s.root) || keys.has(s.batch)).length : 0);
  const t0 = Date.now();
  // R100: the plugin at a fixed place (imported once per machine); its path printed whole, to paste into Figma
  let inst = null;
  try { inst = installPlugin(deps.pluginDir ? { dir: deps.pluginDir } : {}); for (const l of installLines(inst)) log(l); } catch (e) { log(`could not copy the Figma plugin: ${e.message}`); }
  const br = await (deps.startBridge || startBridge)({ version: inst && inst.version, next, onResult, port, log, connectTimeoutMs: waitMs, total: total || null, file: target, ...(deps.bridgeOpts || {}) });
  log(`serve: ${codeJobs.length ? codeJobs.join(', ') : 'no batches'}${o.scan || o.shots ? ' + the scan of screens edited by hand' : ''}${o.shots ? ' + 2x shots of the built screens' : ''} on http://localhost:${br.port}, Figma file "${target}"`);
  if (deps.onListen) deps.onListen(br.port);
  log(`waiting for the Figma Desktop plugin (Plugins > Development > vuong-design bridge)${inst ? '; not imported on this machine yet? Import plugin from manifest... with this path:' : ''}`);
  if (inst) log(`  ${inst.manifest}`);
  const r = await br.done;
  const reached = r.jobs.some((j) => j.ok);
  if ((o.shots && Object.keys(shotSizes).length) || (reached && loadState(o.out).figmaFile !== target)) {
    const st = loadState(o.out);
    if (o.shots && Object.keys(shotSizes).length) st.shots = { via: 'export', scale: 2, sizes: shotSizes, roots: shotRoots };
    if (reached) st.figmaFile = target;
    writeFileSync(statePath(o.out), json(st));
  }
  const kb = (n) => Math.round(n / 100) / 10;
  const sum = (f) => r.jobs.reduce((a, j) => a + j[f], 0);
  appendFileSync(join(F, 'runs.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), via: 'bridge', ok: r.ok, ...(r.reason ? { reason: r.reason } : {}), seconds: Math.round((Date.now() - t0) / 100) / 10, kbOut: kb(sum('bytesOut')), kbIn: kb(sum('bytesIn')), jobs: r.jobs.map(({ key, ok, ms, bytesOut, bytesIn }) => ({ key, ok, ms, bytesOut, bytesIn })) })}\n`);
  const okN = r.jobs.filter((j) => j.ok).length;
  log(`serve: ${okN}/${r.jobs.length} jobs ok, ${Math.round(sum('ms') / 100) / 10} s in Figma, ${kb(sum('bytesOut'))} KB sent, ${kb(sum('bytesIn'))} KB back, 0 model tokens`);
  if (!r.ok) {
    log(`stopped: ${r.reason}`);
    return !r.jobs.length && /no plugin connected/.test(r.reason || '') ? 2 : 1;
  }
  return 0;
}

// ---------------- check ----------------
const CHECK_OPTS = {
  out: { type: 'string' }, mutate: { type: 'boolean' }, allowlist: { type: 'string' }, html: { type: 'string' }, root: { type: 'string' },
  widen: { type: 'string' }, name: { type: 'string' }, 'widen-by': { type: 'string' }, viewport: { type: 'string' }, 'no-webfonts': { type: 'boolean' }, 'no-cache': { type: 'boolean' },
  'tol-frame': { type: 'string' }, 'tol-text': { type: 'string' }, 'tol-model': { type: 'string' }, 'tol-text-round': { type: 'string' },
};
const clone = (x) => JSON.parse(JSON.stringify(x));

// what check needs from the ds folder and the plan, per screen
export function checkInputs(st, F) {
  const ds = st.ds;
  const ir = readJson(join(ds, 'ir.json'));
  const nj = existsSync(join(ds, 'normalisation.json')) ? readJson(join(ds, 'normalisation.json')) : { entries: [] };
  const screens = (ir.screens || []).map((s) => {
    const id = String(s.id ?? s.name), p = join(ds, `spec-norm-${safe(id)}.json`);
    if (!existsSync(p)) throw new UsageError(`spec-norm of screen ${id} not found: ${p}`);
    const ss = st.screens[id] || { status: 'pending' };
    let sres = null, D = null;
    if (ss.result && ss.status !== 'pending' && st.batches[ss.batch]) {
      const res = readJson(join(F, ss.result));
      sres = (res.screens || []).find((x) => x.screen === id) || null;
      D = readJson(join(F, st.batches[ss.batch].data));
    }
    const shot = join(F, `shot-${safe(id)}.png`);
    // a shot of an earlier frame (the screen was built again since: another root) is not used: the crops would compare
    // the new build with the old picture. Shots recorded without roots (before 2026-11-24) are used as before.
    const shotRoot = st.shots && st.shots.roots ? st.shots.roots[id] : undefined;
    const stale = shotRoot !== undefined && shotRoot !== ss.root;
    return { id, specText: readFileSync(p, 'utf8'), state: ss, sres, D, shot: existsSync(shot) && !stale ? shot : null, ...(stale ? { staleShot: true } : {}) };
  });
  return { ir, entries: nj.entries || [], screens };
}

// The local side of one screen, as pipeline.runScreen renders it: inferred, modelled and target specs (applyNorm of the
// ds entries), the layout and modelled proxies, and with applied records the norm proxy (mark 'norm') and the norm
// layout proxy (records replayed on the inferred spec, mark 'normLayout').
export async function localScreen(browser, sc, { id, fontMap, webFonts = true, entries = [] }) {
  const { inferScreen } = await import('./infer.mjs');
  const { applyFigmaModel } = await import('./figma-model.mjs');
  const { applyNorm } = await import('./apply-norm.mjs');
  const { buildProxyHtml, renderProxy } = await import('./proxy.mjs');
  const { replayApplied, settleHug } = await import('./pipeline.mjs');
  const inferred = inferScreen(sc);
  const modelled = applyFigmaModel(inferred.spec, fontMap, { rendered: sc.fontsRendered });
  let target = applyNorm(modelled.spec, entries, id);
  const normOn = Array.isArray(target.applied) && target.applied.length > 0;
  const fc = sc.fontCss || {};
  const po = { fontLinks: fc.links || [], fontFaces: fc.faces || [], ...(webFonts ? {} : { webFonts: false }) };
  const at = (sp, i) => renderProxy(browser, buildProxyHtml(sp, sc.svgDefs || {}, fontMap, po), sc.W[i], { origin: sc.origin[i] });
  const two = async (sp, mark) => { const A = await at(sp, 0), B = await at(sp, 1); return mark ? { A: { ...A, mark }, B: { ...B, mark } } : { A, B }; };
  const layout = await two(inferred.spec), modP = await two(modelled.spec);
  let normP = null, normLayout = null, normLayoutError = null;
  if (normOn) {
    normP = await two(target.spec, 'norm');
    target = { ...target, ...settleHug(target.spec, normP.A.boxes) }; // R93: as ds.mjs wrote spec-norm
    try { normLayout = await two(replayApplied(inferred.spec, target.applied), 'normLayout'); } catch (e) { normLayoutError = e.message; }
  }
  return { inferred, modelled, target, normOn, layout, modP, normP, normLayout, normLayoutError };
}

async function check(argv, log, deps) {
  const o = args(argv, CHECK_OPTS);
  if (!o.out) throw new UsageError('--out <dir> is required');
  const st = loadState(o.out), F = figDir(o.out);
  if (st.ds) refuseFigmaDs(st.ds);
  const verifyOpts = {};
  for (const [k, n] of [['tol-frame', 'tolFrame'], ['tol-text', 'tolText'], ['tol-model', 'tolModel'], ['tol-text-round', 'tolTextRound']]) { const v = num(k, o[k]); if (v != null) verifyOpts[n] = v; }
  const src = { ...(st.source || {}) };
  if (o.html) src.html = resolve(o.html);
  if (o.root) src.root = o.root;
  if (o.widen) src.widen = o.widen;
  if (o['no-webfonts']) src.webFonts = false;
  if (!src.html) throw new UsageError('the source page is unknown (no html in the ds report.json): pass --html <file> --root <sel>');
  if (!existsSync(src.html)) throw new UsageError(`HTML file not found: ${src.html} (pass --html)`);
  if (!src.root) throw new UsageError('--root <selector> is required (not in the ds report.json)');
  const widenBy = num('widen-by', o['widen-by']), viewport = num('viewport', o.viewport);
  const allowlist = o.allowlist ? readAllowlist(o.allowlist) : [];
  const inp = checkInputs(st, F);
  const webFonts = src.webFonts !== false;

  const { captureScreens } = await import('./capture.mjs');
  const { verifyScreen, measureCrops } = await import('./verify.mjs');
  const { pixelDiff } = await import('./imgdiff.mjs');
  const { gate, summarize, specJson, allowlistEntry } = await import('./pipeline.mjs');
  const { defaultFontMap } = await import('./font-map.mjs');
  const { runFigMutations, swapIconSpec, hideFrameSpec } = await import('./mutate.mjs');
  const { cmpVariants, blockInstances, cmpMutation } = await import('./figma-cmp-check.mjs');
  const { buildProxyHtml, renderProxy } = await import('./proxy.mjs');
  const fontMap = deps.fontMap || defaultFontMap();
  const t0 = Date.now();
  let browser = deps.browser, own = false;
  try {
    if (!browser) { const { launchBrowser } = await import('./browser.mjs'); browser = await launchBrowser(); own = true; }
  } catch (e) { throw new UsageError(e.message); }
  try {
    log(`${inp.ir.file}: capturing ${src.root}`);
    let cap;
    try { ({ screens: cap } = await captureScreens(src.html, { root: src.root, widen: src.widen, nameOf: o.name, widenBy, viewport, png: true, fontMap, webFonts })); } catch (e) { throw new UsageError(`capture of ${src.html} failed: ${e.message}`); }
    const capById = new Map(cap.map((s) => [String(s.id ?? s.name), s]));
    const missing = inp.screens.filter((x) => !capById.has(x.id)).map((x) => x.id);
    if (missing.length) throw new UsageError(`screens ${missing.join(', ')} are not in the captured page any more (same --root / --name as the ds run?)`);
    const screensOut = [], views = [];
    // plan 3b Task 7: the component variants against their encoding; an instance of one without readback is unchecked
    const cmpOn = !!(st.components && Object.keys(st.components).length);
    const variants = cmpOn ? cmpVariants(st, F, Object.fromEntries(inp.screens.filter((x) => x.D).map((x) => [x.id, x.D])), (f) => readJson(join(F, f))) : [];
    const noRead = new Map(variants.filter((v) => v.status !== 'done' && v.status !== 'skippedEdited').map((v) => [v.key, `instance of component ${v.key}, which has no readback (${v.status})`]));
    const cmpMut = cmpOn && o.mutate ? cmpMutation(variants, st, (f) => readJson(join(F, f))) : null;
    const { screenView, renderReportHtml } = await import('./report-html.mjs');
    // R95: screens run `jobs` at a time, each worker on its own browser process (as runFile); results, views and the
    // progress lines keep the screen order
    // R95: the local proxies of a screen (localScreen: 8 renders) are kept in <figma dir>/.cache, keyed by the captured
    // screen, the entries that reach it, the font map and webFonts (cache.mjs adds the code and Chromium version)
    const { screenCache, slotOf, screenKey } = await import('./cache.mjs');
    const cache = o['no-cache'] ? null : screenCache(join(F, '.cache'), { browserVersion: browser.version() });
    const fm = Object.fromEntries(Object.entries(fontMap).map(([k, v]) => [k, typeof v === 'function' ? String(v) : v]));
    let cachedN = 0;
    const localCached = async (b, sc, id) => {
      const opts = { id, fontMap, webFonts, entries: inp.entries };
      const assets = cache ? screenKey(sc) : null;
      if (!assets) return localScreen(b, sc, opts);
      const slot = slotOf(`local:${inp.ir.file}`, id);
      const key = cache.key(['localScreen', sc, assets, fm, webFonts, id, inp.entries.filter((e) => (e.nodes || []).some((n) => String(n.screen) === String(id)))]);
      const got = cache.get(slot, key);
      if (got) { cachedN++; return got; }
      const r = await localScreen(b, sc, opts);
      cache.put(slot, key, r);
      return r;
    };
    const oneScreen = async (x, browser) => {
      const sc = capById.get(x.id);
      // a screen with no readback (never sent, failed): fails without the local model, proxy and report view (about 6 s
      // each on Sample A)
      if (!x.sres || !x.sres.nodes) {
        return { out: { summary: { file: inp.ir.file, screen: x.id, pass: false, notBuilt: x.state.status }, notBuilt: true, figma: { status: x.state.status, batch: x.state.batch || null } },
          line: `  ${x.id}: fail (no readback: ${x.state.status}; not checked)` };
      }
      const { inferred, modelled, target, normOn, layout, modP, normP, normLayout, normLayoutError } = await localCached(browser, sc, x.id);
      if (specJson(target.spec) !== x.specText) throw new UsageError(`screen ${x.id}: the target spec rebuilt from the page differs from spec-norm-${safe(x.id)}.json: the source changed since ds.mjs ran; run ds.mjs and figma.mjs plan again`);
      // the Figma readback and screenshot
      const bl = blockInstances(x.sres && x.sres.nodes ? x.sres : null, x.D, noRead);
      const sres = bl.sres;
      let shot = null;
      if (x.shot) shot = await shotAtDsf(browser, readFileSync(x.shot), sc.W[0]);
      const build = (s) => figmaProxy(s ? decode({ screens: [clone(s)] }, x.D).screens[0] : null, x.D, target.spec, { png: shot ? shot.png : null });
      const fig = build(sres);
      let crops;
      if (shot) crops = await measureCrops(browser, sc, fig, { ...verifyOpts, widths: ['A'] });
      const pixel = [shot ? await pixelDiff(browser, sc.png[0], shot.png) : null, null];
      const flags = [...(inferred.flags || []), ...modelled.flags];
      const extra = {};
      if (normOn && normLayout && crops) {
        const ratio = verifyOpts.cropRatio ?? 0.05, peak = verifyOpts.cropPeak ?? 40;
        const ids = [...new Set(crops.filter((c) => c.ratio > ratio || (c.peak ?? 0) >= peak).map((c) => c.id))];
        extra.cropsLayout = ids.length ? await measureCrops(browser, sc, layout, { ...verifyOpts, ids, widths: ['A'] }) : [];
        extra.cropsNormVsLayout = ids.length ? await measureCrops(browser, sc, normLayout, { ...verifyOpts, ids, base: layout, widths: ['A'] }) : [];
        // R77 (iii) on real Figma: a record explains a crop only when the norm proxy matches the shot there
        extra.cropsRefVsFigma = ids.length && normP ? await measureCrops(browser, sc, fig, { ...verifyOpts, ids, base: normP, widths: ['A'] }) : [];
      }
      const input = (figP, cr = crops, rf = null) => (normOn
        ? { screen: sc, spec: modelled.spec, proxy: modP, layout, flags, norm: { spec: target.spec, applied: target.applied, settled: target.settled, proxy: figP, entries: inp.entries }, normLayout, crops: cr, pixel, ...extra, ...(rf ? { cropsRefVsFigma: rf } : {}) }
        : { screen: sc, spec: modelled.spec, proxy: figP, layout, flags, crops: cr, pixel });
      // an instance of another component than the encoded one (not an icon: its identity is the icon check) is a finding
      const verifyFig = (figP, ...a) => { const r = verifyScreen(input(figP, ...a), verifyOpts); for (const w of figP.swapped || []) r.data.push(w); if ((figP.swapped || []).length) r.pass = false; return r; };
      const report = verifyFig(fig);
      for (const [id, why] of Object.entries(bl.blocked)) if (report.unchecked.includes(id)) (report.uncheckedReasons ||= {})[id] = why;
      if (normLayoutError) report.normLayoutError = normLayoutError;
      let mutations = null;
      if (o.mutate) {
        // figIconPx: the icon drawn as another one (proxy of the target spec) replaces the node's crop against the shot,
        // and its norm-proxy-vs-shot crop (R77 iii) too: the shot shows the right icon, the proxy the wrong one
        const fc = sc.fontCss || {}, po = { fontLinks: fc.links || [], fontFaces: fc.faces || [], ...(webFonts ? {} : { webFonts: false }) };
        const pixelCrops = async (o, kind) => {
          const sp = (kind === 'figHide' ? hideFrameSpec : swapIconSpec)(target.spec, o);
          if (!sp || !shot || !crops || !crops.some((c) => c.id === o)) return null;
          const P = { A: await renderProxy(browser, buildProxyHtml(sp, sc.svgDefs || {}, fontMap, po), sc.W[0], { origin: sc.origin[0] }) };
          const m = await measureCrops(browser, sc, fig, { ...verifyOpts, widths: ['A'], base: P, ids: [o] });
          if (!m.length) return null;
          const rf = (extra.cropsRefVsFigma || []).filter((c) => c.id !== o);
          return { cr: crops.map((c) => (c.id === o && c.width === 'A' ? m[0] : c)), rf: extra.cropsRefVsFigma ? [...rf, m[0]] : null };
        };
        mutations = await runFigMutations({
          id: x.id, base: report, screen: sres, D: x.D, tree: sc.tree, spec: target.spec,
          run: async (m, px) => { if (!px) return verifyFig(build(m)); const pc = await pixelCrops(px.o, px.kind); return pc ? verifyFig(build(m), pc.cr, pc.rf) : null; },
        });
      }
      const ids = [];
      const walk = (n) => { ids.push(n.id); (n.kids || []).forEach(walk); };
      walk(sc.tree);
      const ss = x.state;
      const figma = {
        status: ss.status, batch: ss.batch || null, root: ss.root || null, ...(ss.edited ? { edited: true, skippedEdited: true } : {}), ...(ss.extra ? { extra: ss.extra } : {}),
        role: normOn ? 'norm' : 'modelled',
        readback: sres ? { nodes: sres.nodes.length, missing: sres.nodes.filter((t) => t === 0).length } : null,
        fontMissing: (x.sres && x.sres.fontMissing) || [], errors: (x.sres && x.sres.errors) || [], unbound: (x.sres && x.sres.unbound) || [],
        unsupported: Object.keys((x.sres && x.sres.unsupported) || {}),
        shot: shot ? { file: `shot-${safe(x.id)}.png`, scale: Math.round(shot.scale * 1000) / 1000, rescaled: shot.rescaled } : null,
        unread: fig.unread,
        effectsNotRead: (() => { const ns = effectNodes(sc.tree); return { count: ns.length, nodes: ns }; })(),
        proxyVsFigma: { ref: normOn ? 'norm' : 'modelled', ...proxyVsFigma(normOn ? normP : modP, fig, ids) },
      };
      const entry = { screen: sc, inferred, modelled, report, proxy: normOn ? modP : fig, layout, norm: normOn ? fig : null, normLayout, figma: fig, ...(normOn ? { target } : {}), ...(mutations ? { mutations } : {}) };
      const where = { file: inp.ir.file, screen: x.id, tree: sc.tree, stage: 'figma' };
      // R101: edited by hand in Figma (the runtime kept it, no readback): the gate offers to keep the edit
      if (ss.edited && ss.sig) report.edited = { root: sc.tree.id, sig: ss.sig };
      const g = gate(report, allowlist, where);
      const summary = summarize(inp.ir.file, entry, g);
      const allowlistDraft = [...g.open.roots.map((r) => allowlistEntry('root', r, where)), ...g.open.approvals.map((r) => allowlistEntry('approval', r, where)),
        ...g.open.crops.map((r) => allowlistEntry('crop', r, where)), ...(g.open.edited || []).map((r) => allowlistEntry('edited', r, where))];
      const out = { summary, gate: g, report, flags: report.flags, allowlistDraft, figma, ...(mutations ? { mutations } : {}) };
      const v = await screenView(browser, inp.ir.file, entry, g, summary, { crop: 'figma', approval: 'figma', label: 'Figma' });
      const view = { ...v, figma };
      return { out, view, line: `  ${x.id}: ${summary.pass ? 'pass' : 'fail'}${summary.edited === 'kept' ? ' (edited by hand in Figma, kept: not compared)' : summary.edited ? ` (edited by hand in Figma: approve.mjs --figma keeps it, or plan --force ${x.id} rebuilds it from the HTML)` : sres ? '' : ` (no readback: ${ss.status})`}${shot ? '' : x.staleShot ? ' (screenshot of an earlier build: take new shots)' : ' (no screenshot)'}` };
    };
    const { jobsOf, pool } = await import('./pipeline.mjs');
    const jobs = Math.min(jobsOf(), inp.screens.length);
    const { launchBrowser } = await import('./browser.mjs');
    const extra = jobs > 1 ? await Promise.all(Array.from({ length: jobs - 1 }, () => launchBrowser())) : [];
    const done = [];
    let next = 0;
    try {
      await pool(inp.screens.length, jobs, (i, b) => oneScreen(inp.screens[i], b), (i, r) => {
        done[i] = r;
        while (next < inp.screens.length && done[next]) {
          const d = done[next++];
          screensOut.push(d.out);
          if (d.view) views.push(d.view);
          log(`${d.line} (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
        }
      }, [browser, ...extra]);
    } finally { await Promise.all(extra.map((b) => b.close().catch(() => {}))); }
    if (cachedN) log(`  ${cachedN}/${inp.screens.length} screens: local proxies reused from the cache (--no-cache to render them again)`);
    const verdict = runVerdict(screensOut);
    const cmpPass = variants.every((v) => v.pass);
    const missed = [...verdict.missed, ...(cmpMut && cmpMut.caught === false ? [`components:${cmpMut.kind}`] : [])];
    const pass = verdict.pass && cmpPass && missed.length === verdict.missed.length;
    const components = cmpOn ? { pass: cmpPass, variants, ...(cmpMut ? { mutations: [cmpMut] } : {}) } : null;
    const seconds = Math.round((Date.now() - t0) / 100) / 10;
    const a = { out: o.out, html: src.html, root: src.root, webFonts, tol: verifyOpts, mutate: !!o.mutate, allowlistApproved: allowlist.filter((e) => e && e.approved === true).length };
    writeFileSync(join(F, 'report.json'), JSON.stringify({ generated: new Date().toISOString(), seconds, args: a, pass, ...(o.mutate ? { mutationsMissed: missed } : {}), screens: screensOut, ...(components ? { components } : {}) }, null, 1));
    writeFileSync(join(F, 'report.html'), renderReportHtml({ title: 'vuong-design check on real Figma', generated: `${new Date().toISOString()} · ${seconds} s`, args: a, screens: views, ...(components ? { components } : {}) }));
    const failed = screensOut.filter((s) => !s.summary.pass).length;
    if (components) {
      const by = (k) => variants.filter((v) => v.status === k).length, bad = variants.filter((v) => !v.pass);
      log(`components: ${variants.length - bad.length}/${variants.length} variants pass (${by('done')} built, ${by('skippedEdited')} edited by hand and kept${variants.length - by('done') - by('skippedEdited') ? `, ${variants.length - by('done') - by('skippedEdited')} without readback` : ''})${bad.length ? `; failing: ${bad.slice(0, 5).map((v) => v.key).join(', ')}` : ''}`);
      for (const v of variants.filter((x) => x.edited)) log(`  ${v.key}: edited by hand, kept; used by ${v.usedBy.join(', ') || 'no screen'} (their instances are checked on each screen)`);
    }
    log(`${screensOut.length - failed}/${screensOut.length} screens pass on Figma in ${seconds} s; report: ${join(F, 'report.html')}`);
    if (missed.length) log(`the mutation check missed ${missed.length} planted error${missed.length === 1 ? '' : 's'} (${missed.join(', ')}): the verifier cannot be trusted; exit 1`);
    return pass ? 0 : 1;
  } finally {
    if (own && browser) await browser.close();
  }
}

export async function main(argv, deps = {}) {
  const log = deps.log || ((m) => process.stderr.write(`${m}\n`));
  const [cmd, ...rest] = argv;
  try {
    // a Figma source project: plan / serve / check wait for part 2 (the screens are already in Figma)
    if (['plan', 'serve', 'check'].includes(cmd) && rest.includes('--project')) {
      const pf = rest[rest.indexOf('--project') + 1];
      let proj = null;
      try { proj = pf ? readProject(resolve(pf)) : null; } catch { /* the command reports its own usage error */ }
      if (proj && sourceKind(proj) === 'figma') { log(FIGMA_PART2); return 2; }
    }
    if (cmd === 'plan') return await plan(rest, log);
    if (cmd === 'ingest') return await ingest(rest, log);
    if (cmd === 'left') return await left(rest, log);
    if (cmd === 'check') return await check(rest, log, deps);
    if (cmd === 'shots') return await shots(rest, log);
    if (cmd === 'ingest-shots') return await ingestShots(rest, log);
    if (cmd === 'shots-clean') return await shotsClean(rest, log);
    if (cmd === 'scan') return await scan(rest, log);
    if (cmd === 'ingest-scan') return await ingestScan(rest, log);
    if (cmd === 'serve') return await serve(rest, log, deps);
    if (cmd === '--help' || cmd === '-h' || cmd === 'help') { log(USAGE); return 0; }
    throw new UsageError(cmd ? `unknown command ${cmd}` : 'a command is required (plan, ingest, left, serve, shots, ingest-shots, shots-clean, scan, ingest-scan, check)');
  } catch (e) {
    if (e instanceof UsageError) { log(`error: ${e.message}\n${USAGE}`); return 2; }
    if (e instanceof Part2Error) { log(FIGMA_PART2); return 2; }
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  // serve logs its own line (with the bytes of each job)
  (argv[0] === 'serve' ? main(argv) : timed(`figma ${argv[0] || ''}`.trim(), argv, () => main(argv))).then((code) => process.exit(code), (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
