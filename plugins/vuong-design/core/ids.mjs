// ids step (plan 6, Task 4): gives every node of every screen a stable ID and keeps it when the HTML changes.
//
//   node core/ids.mjs --project vd-project.json
//   node core/ids.mjs --out build/vd-ds [--ids build/ids] [--components build/vd-ds/components.json] [--figma build/vd-figma]
//
// Reads <out>/ir.json (ds.mjs) and <out>/components.json (cmp.mjs, optional; project "components": false = none),
// proposes the IDs per screen (ids-infer), matches them with the ledger already in the ids folder (ids-ledger) and
// writes the ledger back: <ids>/<screen code>.json per screen, <ids>/_components.json, and <out>/ids-report.json
//   { screens: { [code]: { proposed, official, uncertain: [{ node, candidates }], gone: [id] } }, figma? }
// (figma: the --figma folder of this run, so answer.mjs --ids without a project runs the ids step again with it)
// (counts for proposed / official). The ids folder is the project key "ids" (default <project folder>/ids), else --ids,
// else <out>/ids. Nodes with an unclear match wait in the ledger's `pending` without an ID.
// The user's loop answers stored in a ledger's `loops` (template IDs to drop, node IDs to mark as a template) are
// turned into node paths and fed to proposeScreen; a dropped loop keeps the IDs of its template and everything below it
// (assign ctx.pin), its former copies get new IDs. Running it twice on the same input rewrites no ledger byte.
// Hand edits in Figma (Task 7, spec 10): with --figma <figma.mjs --out folder> (project: figma.out), every
// <figma out>/figma/hand-<screen>.json (figma.mjs ingest-shots / ingest-scan) is classified again against the ledger
// just built (figma-ids classifyScan) and applied (applyHand): nodes added or copied by hand become origin 'figma'
// 'proposed' entries (list items join their template's copies, no new ID), moved nodes get their Figma parent, and the
// IDs deleted in Figma are added to `gone` (and to `figmaGone`: the review page marks them with figmaDeleted, so their
// HTML node is not given a new ID). Report per screen: hand: { added, copies, deleted, moved } (moved: only moves the
// ledger on disk does not have yet), and notInFigma: [ID] (figma-ids notInFigma: html IDs whose node the scanned screen
// lacks, a screen kept as edited by hand while the HTML changed; shown on the page as "not in Figma yet", never as
// deleted in Figma).
//
// previewIds({ ir, components, ledger, hand, body }) -> per screen { kept, new, retired, retiredOfficial, pending, retiredInFigma, ids }:
// what the review page's answers would do, in memory (answer.mjs POST /ids/check); runIdsOn is the ids step on a ledger object.
//
// Exit: 0 done; 1 the ledger cannot be written (a screen code that is invalid or twice the same after cleaning:
// nothing is written); 2 usage (no ir.json: run ds.mjs first; an unreadable ledger file, named; bad arguments). stdout <= 15 lines; the report has the rest.
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { readProject, projectDefaults } from './project-file.mjs';
import { proposeScreen } from './ids-infer.mjs';
import { assign, assignComponents, approve, readLedger, writeLedger } from './ids-ledger.mjs';
import { screenCode, IdError, contractPrefixes, contractPrefixOf } from './ids-format.mjs';
import { loadSchema } from './schema-check.mjs';
import { classifyScan, applyHand, applyHandComponents, handCounts, notInFigma } from './figma-ids.mjs';
import { timed } from './runs.mjs';
import { applyIdsAnswers } from './ids-page.mjs';

class UsageError extends Error {}
const USAGE = 'usage: ids.mjs --project <vd-project.json> | --out <ds folder> [--ids <folder>] [--components <components.json>] [--figma <figma.mjs out folder>]';

// <figma out>/figma/hand-<screen>.json -> { [screen | '_components']: { screen, nodes, bare } } (a broken file: UsageError)
export function readHandFiles(figmaOut) {
  const F = join(figmaOut, 'figma'), out = {};
  if (!existsSync(F)) return out;
  for (const f of readdirSync(F).filter((x) => /^hand-.+\.json$/.test(x)).sort()) {
    let j;
    try { j = JSON.parse(readFileSync(join(F, f), 'utf8')); } catch (e) { throw new UsageError(`${join(F, f)}: not valid JSON (${e.message}); run figma.mjs scan --all again`); }
    if (j && typeof j.screen === 'string' && Array.isArray(j.nodes) && Array.isArray(j.bare)) out[j.screen] = j;
  }
  // a hand file of the whole Components page (before the per-component scan) is ignored once per-component ones exist
  if (out._components && Object.keys(out).some((k) => k.startsWith('_components:'))) delete out._components;
  return out;
}

function readJson(p, what) {
  if (!existsSync(p)) throw new UsageError(`${what} not found: ${p}`);
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new UsageError(`${p}: not valid JSON (${e.message})`); }
}

// The components the ids step reads: --components file, else <out>/components.json (optional); a project with
// "components": false has none unless a file was given. Shared by main and the review page's preview (answer.mjs).
export function loadComponents({ out, project = null, components = null }) {
  const cp = components || join(out, 'components.json');
  if (project && project.components === false && !components) return null;
  if (components && !existsSync(cp)) throw new UsageError(`components file not found: ${cp}`);
  return existsSync(cp) ? readJson(cp, 'components.json') : null;
}

// The screen's loop answers (IDs) as node paths of this run, from the first-pass ledger (else the old one).
// A dropped template pins its node and every node below it to their old IDs (the user said what they are), so the
// former copies are the only new IDs. -> { opts: { dropped, added }, pin, unmapped }
function loopPaths(answers, first, old) {
  const path = new Map();
  for (const L of [old, first]) for (const e of (L && L.nodes) || []) if (e.node) path.set(e.id, e.node);
  const dropped = [], added = [], pin = {};
  let unmapped = 0;
  const kidsOf = new Map();
  for (const e of first.nodes) { if (!kidsOf.has(e.parent)) kidsOf.set(e.parent, []); kidsOf.get(e.parent).push(e); }
  for (const id of answers.dropped || []) {
    const p = path.get(id);
    if (!p) { unmapped++; continue; }
    dropped.push(p);
    const walk = (x) => { if (x.node) pin[x.node] = x.id; for (const k of kidsOf.get(x.id) || []) if (k.origin === 'html' && k.status !== 'deleted') walk(k); };
    const root = first.nodes.find((e) => e.id === id);
    if (root && root.node) walk(root); else pin[p] = id;
  }
  for (const id of answers.added || []) { const p = path.get(id); if (p) added.push(p); else unmapped++; }
  return { opts: { dropped, added }, pin, unmapped };
}

export function runIds({ ir, components, dir, hand = null }) {
  return runIdsOn({ ir, components, old: readLedger(dir), hand });
}

// The core of the ids step on a ledger object (old = { screens, components } as readLedger returns it); writes nothing.
export function runIdsOn({ ir, components, old, hand = null }) {
  const screens = ir.screens || [];
  const seen = new Map();
  const prefixes = contractPrefixes(loadSchema('ids'));
  for (const s of screens) {
    const raw = String(s.id ?? s.name);
    const code = screenCode(raw);
    const p = contractPrefixOf(code, prefixes);
    if (p) throw new IdError(`screen '${raw}' gives the code '${code}', which starts with the contract prefix '${p}-' (docs/contracts.md §1): rename the screen`);
    if (seen.has(code)) throw new IdError(`screens '${seen.get(code)}' and '${raw}' both give the screen code '${code}'; rename one of them`);
    seen.set(code, raw);
  }
  let cl = assignComponents(components || { components: [] }, old.components, screens);
  let cHand = null;
  // a move counts while the ledger on disk does not have it yet (assign puts the HTML parent back, applyHand moves it
  // again on every run)
  const oldCPar = new Map((old.components.components || []).flatMap((c) => (c.nodes || []).map((k) => [k.id, k.parent])));
  // the components are scanned per component ('_components:<name>'); counts summed
  for (const k of Object.keys(hand || {}).filter((x) => x.startsWith('_components')).sort()) {
    const cls = classifyScan(hand[k], cl);
    cl = applyHandComponents(cl, cls);
    const c = handCounts(cls);
    c.moved = cls.moved.filter((m) => oldCPar.get(m.id) !== m.to).length;
    cHand = cHand ? Object.fromEntries(Object.entries(cHand).map(([x, v]) => [x, v + c[x]])) : c;
  }
  const out = { screens: {}, components: cl };
  const report = {};
  for (const s of screens) {
    const code = screenCode(s.id ?? s.name);
    const oldL = old.screens[code] || null;
    const p0 = proposeScreen(s, components);
    let r = assign(p0, oldL, { components: cl });
    // lists turned on again by the last answers (loops.undropped, written by approve): the template keeps its old ID and
    // so does everything below it (pin, as for a dropped template); the IDs of the former rows are retired below.
    // Only this explicit signal retires IDs: a repeat that appears otherwise leaves the old IDs in `gone`.
    const undropped = ((oldL && oldL.loops && oldL.loops.undropped) || []).filter((id) => oldL.nodes.some((e) => e.id === id && e.node));
    let undropPin = {};
    if (undropped.length) {
      const kids = new Map();
      for (const e of oldL.nodes) { if (!kids.has(e.parent)) kids.set(e.parent, []); kids.get(e.parent).push(e); }
      const walk = (e) => { if (e.node) undropPin[e.node] = e.id; for (const k of kids.get(e.id) || []) if (k.origin === 'html' && k.status !== 'deleted' && k.id !== e.id) walk(k); };
      for (const id of undropped) walk(oldL.nodes.find((e) => e.id === id));
      r = assign(p0, oldL, { components: cl, pin: undropPin });
    }
    const lp = oldL && oldL.loops;
    let notApplied = 0;
    if (lp && ((lp.dropped || []).length || (lp.added || []).length)) {
      const w = loopPaths({ dropped: lp.dropped || [], added: lp.added || [] }, r.ledger, oldL);
      notApplied = w.unmapped;
      if (w.opts.dropped.length || w.opts.added.length) {
        const prop = proposeScreen(s, components, w.opts);
        notApplied += w.opts.added.filter((p) => !prop.loops.some((l) => l.tpl === p)).length;
        r = assign(prop, oldL, { components: cl, pin: { ...undropPin, ...w.pin } });
      }
    }
    let led = r.ledger, gone = r.gone, hc = null, figmaGone = [], nf = [];
    // the rows of a list turned on again: the IDs they had as separate items point at nodes that are now [i] copies of
    // the template (or of a node below it). They are retired here (deleted, never given again), not asked as 'gone'.
    if (undropped.length) {
      const oldPath = new Map(oldL.nodes.filter((e) => e.node).map((e) => [e.id, e.node]));
      const below = new Set(undropped);
      for (let grow = true; grow;) { grow = false; for (const e of led.nodes) if (!below.has(e.id) && below.has(e.parent)) { below.add(e.id); grow = true; } }
      const copyPaths = new Set(led.nodes.filter((e) => below.has(e.id)).flatMap((e) => (e.copies || []).filter((c) => c.origin !== 'figma').map((c) => c.node)));
      const retired = new Set(gone.filter((id) => copyPaths.has(oldPath.get(id))));
      led = { ...led, nodes: led.nodes.map((e) => (retired.has(e.id) ? { ...e, status: 'deleted', node: null, copies: [] } : e)) };
      gone = gone.filter((id) => !retired.has(id));
    }
    if (led.loops && led.loops.undropped) { const { undropped: _u, ...lps } = led.loops; led = { ...led, loops: lps }; }
    if (hand && hand[code]) {
      const cls = classifyScan(hand[code], led);
      const a = applyHand(led, cls);
      led = a.ledger;
      figmaGone = a.gone.filter((id) => !gone.includes(id));
      gone = [...gone, ...figmaGone];
      hc = handCounts(cls);
      const oldPar = new Map(((oldL && oldL.nodes) || []).map((e) => [e.id, e.parent]));
      hc.moved = cls.moved.filter((m) => oldPar.get(m.id) !== m.to).length;
      // copies of one node where the ledger knows none of them: which one keeps the ID is asked on the page
      if (cls.unclear.length) hc.questions = cls.unclear;
      nf = notInFigma(hand[code], led, a.gone);
    }
    out.screens[code] = led;
    const count = (st) => led.nodes.filter((e) => e.status === st).length;
    report[code] = { proposed: count('proposed'), official: count('official'), uncertain: r.uncertain, gone };
    if (hc) { report[code].hand = hc; if (figmaGone.length) report[code].figmaGone = figmaGone; if (nf.length) report[code].notInFigma = nf; }
    if (notApplied) report[code].loopsNotApplied = notApplied;
  }
  return { ledger: out, report, components: cl, ...(cHand ? { componentsHand: cHand } : {}) };
}

// Preview of what the review page's answers would do (spec 6.5), all in memory: applyIdsAnswers, then the ids step on that
// ledger when a list answer changed, then approve({}) of the submitted screens (counts only: that cannot retire an ID). Compared with `ledger` (as on disk):
// (the new IDs are approved in the result like Submit would, but Submit's own ids re-run leaves them proposed until the next Submit)
//   { [screen code]: { kept: official IDs still official, new: IDs the ledger did not have, retired: IDs that become
//     deleted, retiredOfficial: those of them that were official (the page confirms only these), pending: open match
//     questions, retiredInFigma: [retired official IDs that have a Figma node],
//     ids: { [node path]: 'ID' | 'ID [i]' } } }
// Throws IdError for a bad answer. No file is read or written (ledger, ir, components and hand come from the caller).
export function previewIds({ ir, components, ledger, hand = null, body }) {
  const r = applyIdsAnswers(ledger, body);
  let next = r.ledger;
  if (r.loopsChanged) {
    const run = runIdsOn({ ir, components, old: next, hand });
    next = { ...run.ledger, screens: { ...run.ledger.screens } };
    for (const code of Object.keys(((body || {}).screens) || {})) if (next.screens[code]) next.screens[code] = approve(next.screens[code], {});
  }
  const out = {};
  for (const [code, L] of Object.entries(next.screens)) {
    const was = new Map((ledger.screens[code] ? ledger.screens[code].nodes : []).map((e) => [e.id, e]));
    const x = { kept: 0, new: 0, retired: 0, retiredOfficial: 0, pending: (L.pending || []).length, retiredInFigma: [], ids: {} };
    for (const e of L.nodes) {
      const o = was.get(e.id);
      if (!o) { if (e.status !== 'deleted') x.new++; } else if (o.status === 'official' && e.status === 'official') x.kept++;
      else if (o.status !== 'deleted' && e.status === 'deleted') { x.retired++; if (o.status === 'official') { x.retiredOfficial++; if (o.figma) x.retiredInFigma.push(e.id); } }
      if (e.status === 'deleted') continue;
      if (e.node) x.ids[e.node] = e.id;
      for (const c of e.copies || []) if (c.node && c.status !== 'deleted') x.ids[c.node] = `${e.id} [${c.i}]`;
    }
    out[code] = x;
  }
  return out;
}

export async function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  const cwd = deps.cwd || process.cwd();
  try {
    let o, project = null;
    try { o = parseArgs({ args: argv, options: { project: { type: 'string' }, out: { type: 'string' }, ids: { type: 'string' }, components: { type: 'string' }, figma: { type: 'string' } }, strict: true, allowPositionals: false }).values; } catch (e) { throw new UsageError(e.message); }
    if (o.project) {
      try { project = readProject(resolve(cwd, o.project)); Object.assign(o, projectDefaults(project, o, ['out', 'ids'])); } catch (e) { throw new UsageError(e.message); }
      if (!o.figma && project.figma && project.figma.out) o.figma = project.figma.out;
    }
    if (!o.out) throw new UsageError('--out is required (or --project with an "out" key)');
    const out = resolve(cwd, o.out);
    const dir = o.ids ? resolve(cwd, o.ids) : join(out, 'ids');
    const irPath = join(out, 'ir.json');
    if (!existsSync(irPath)) throw new UsageError(`${irPath} not found: run ds.mjs first (it writes ir.json)`);
    const ir = readJson(irPath, 'ir.json');
    const components = loadComponents({ out, project, components: o.components ? resolve(cwd, o.components) : null });
    const hand = o.figma ? readHandFiles(resolve(cwd, o.figma)) : null;
    let r;
    try { r = runIds({ ir, components, dir, hand }); } catch (e) { if (e && e.ledgerFile) throw new UsageError(e.message); if (e instanceof IdError) { err(`error: ${e.message}`); return 1; } throw e; }
    const written = writeLedger(dir, r.ledger);
    const reportPath = join(out, 'ids-report.json');
    const text = `${JSON.stringify({ screens: r.report, ...(r.componentsHand ? { components: { hand: r.componentsHand } } : {}), ...(o.figma ? { figma: resolve(cwd, o.figma) } : {}) }, null, 2)}\n`;
    if (!existsSync(reportPath) || readFileSync(reportPath, 'utf8') !== text) { mkdirSync(dirname(reportPath), { recursive: true }); writeFileSync(reportPath, text); }
    const rows = Object.entries(r.report);
    const sum = (f) => rows.reduce((n, [, x]) => n + f(x), 0);
    const ask = rows.filter(([, x]) => x.uncertain.length);
    const goneN = sum((x) => x.gone.length);
    const cmpN = r.components.components.filter((c) => c.status !== 'deleted').length;
    log(`ids: ${rows.length} screens, ${sum((x) => x.proposed + x.official)} nodes (${sum((x) => x.proposed)} proposed, ${sum((x) => x.official)} official), ${cmpN} components`);
    log(`ledger: ${dir} (${written.length} of ${rows.length + 1} files written${written.length ? '' : ', all unchanged'})`);
    if (ask.length) log(`unclear matches: ${sum((x) => x.uncertain.length)} node(s) in ${ask.length} screen(s) (${ask.slice(0, 5).map(([c]) => c).join(', ')}${ask.length > 5 ? ', ...' : ''}); they wait without an ID until answered`);
    const naN = sum((x) => x.loopsNotApplied || 0);
    if (naN) log(`${naN} loop answer(s) not applied (the node is no longer in the HTML or cannot be a loop); see loopsNotApplied in the report`);
    if (goneN) log(`gone from the HTML or deleted in Figma: ${goneN} ID(s), kept in the ledger until deleted on purpose`);
    const nfN = sum((x) => (x.notInFigma || []).length);
    if (nfN) log(`not in Figma yet: ${nfN} ID(s) of nodes the HTML has and the built screen lacks (a screen kept as edited by hand; figma.mjs plan --force <screen> builds them); see notInFigma in the report`);
    const hs = rows.filter(([, x]) => x.hand);
    if (hs.length || r.componentsHand) {
      const hsum = (k) => sum((x) => (x.hand ? x.hand[k] : 0)) + (r.componentsHand ? r.componentsHand[k] : 0);
      // nothing found by the scan: no line (the scanned screens are in the report)
      if (['added', 'copies', 'deleted', 'moved', 'unwritten', 'unclear'].some((k) => hsum(k))) log(`edited by hand in Figma (${hs.length + (r.componentsHand ? 1 : 0)} scanned): ${hsum('added')} added, ${hsum('copies')} copies, ${hsum('deleted')} deleted, ${hsum('moved')} moved${hsum('unwritten') ? `, ${hsum('unwritten')} lost their ID (figma.mjs plan writes it again)` : ''}${hsum('unclear') ? `, ${hsum('unclear')} copies to decide` : ''}; the new IDs and list items wait as proposed (answer.mjs --ids)`);
    }
    if (r.components.pending.length) log(`components waiting for an answer: ${r.components.pending.length}`);
    log(`report: ${reportPath}`);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`error: ${e.message}\n${USAGE}`); return 2; }
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  timed('ids', argv, () => main(argv)).then((code) => process.exit(code), (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
