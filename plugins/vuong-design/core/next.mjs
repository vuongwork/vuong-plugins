#!/usr/bin/env node
// What to run next (R91): reads the project file and what the earlier steps wrote, prints where each step stands and
// the one command to run now. No browser, no Figma, no model; it never runs a step itself.
//
//   node core/next.mjs --project <vd-project.json>
//
// Steps, in order (the first one not done is the next):
//   html        the source page exists (else: write it, e.g. with the spec-to-html skill)
//   source      (instead of html, a project with "source": { kind: 'figma' }) <out>/source/read.json exists and no screen in
//               it failed (else: source.mjs --project, the bridge read, which reads only the missing / failed screens;
//               with "source.route": "courier" in the project: --route courier, then --ingest while figma/state.json
//               says a round is in progress; figma.route is the build side and does not change this). The ds step then
//               takes read.json as its page: ds is out of date when read.json is newer than report.json, and its note
//               always says to read the Figma screens again when they changed. Part 1 ends after the ids step: a Figma
//               source prints FIGMA_PART2 (project-file.mjs) as the last step and no figma.mjs command
//   ds          <out>/report.json and design-system.html exist and are newer than the page, the rules, names and
//               allowlist files (else: ds.mjs --project). Plan 14, a project with "shared": also out of date when
//               <hub>/hub.lock is newer than report.json and an item this app uses changed in the hub (sharedChanges: a
//               used token whose hub value / theme values differ from those of the last compare (shared.json), a used component whose hub
//               signature or states changed since the last compare; note "the shared design system changed (by <app>)",
//               <app> = hub.lock by), or the hub changed while this app's review was not finished (never submitted,
//               or an item left to decide: the page refuses its Submit then, spec §8); or when vd-shared-choices.json is newer than report.json and a saved choice
//               disagrees with the src ds / cmp wrote (shared vs this app). An app none of whose items changed is up to
//               date (spec §13).
//   questions   no open question in <out>/questions.json (else: answer.mjs --project, then ds again)
//   approve     every screen passes (report.json pass). Open findings with a draft entry the gate can allowlist:
//               approve.mjs --project, then ds again. Others (an unexplained norm root, a data finding, an unchecked
//               node) cannot be approved: the HTML or the plugin must change; next.mjs stops there.
//   shared      (plan 14, only with "shared" in the project) <out>/shared.json newer than report.json and than
//               vd-shared-choices.json (else: shared.mjs --project; the review page saves the choices and the hub but not
//               shared.json), the review page submitted once (vd-shared-choices.json exists: Submit registers the app
//               in apps.json) and no item left to decide (final review I6; else: answer.mjs --project --shared; the note
//               and shared.mjs say "<d> to decide, <c> to confirm": d = Different items with no answer, c = items with
//               a default never saved, which do not hold the step; a hub changed since the compare: ds.mjs first with
//               hub.mjs hubChangedMessage, the page would refuse the Submit), and no item this app uses changed in the
//               hub since (else: ds.mjs --project). A project without "shared" has no such step (same steps as 0.11.1)
//   states      (R101) proposed states (states.json) with no decision in the rules file: answer.mjs --states opens
//               the preview's form (approve or do not draw); then cmp again (components.json older than the rules)
//   components  <out>/components.json newer than the ds report, the components and the rules file (else: cmp.mjs). Always a
//               step, so the screens never reach Figma without components unnoticed: a project without "components"
//               stops here until cmp ran; with "components" in the project and no such file yet, the classes are
//               chosen on the page answer.mjs --components (R108), which saves the file and runs cmp;
//               "components": false skips the step and plans with --no-components.
//   ids         (plan 6) the ID ledger (project "ids", default <project folder>/ids) is what ids.mjs would write now:
//               ids.mjs runs in memory (runIds; next.mjs takes 94-172 ms per call on 20 screens, about 40 ms more with a Figma out folder: handWaiting reads the state again) on ir.json, components.json and the hand files
//               of the Figma scan; a ledger file it would change -> ids.mjs (also after a scan found hand edits). Then
//               IDs waiting for the user (proposed, unclear, gone from the HTML, components; export.mjs idsWaiting)
//               and hand edits of the last scan with no answer in the ledger (export.mjs handWaiting, the check export
//               refuses on, e.g. a node added by hand and deleted in Figma: ids.mjs changes no file)
//               -> answer.mjs --ids ("answer what waits on the ID page (...), then Submit": also right when only
//               deletions wait). No ir.json -> ds again.
//   figma       only with "figma": { "out" } in the project: plan (state.json newer than the ds report and the
//               "themes" pages, each theme a --theme <mode>=<page> of plan, and planned with the project's ID folder:
//               plan --ids), send (every screen / vars / component batch done; serve
//               --send pending --shots through the Figma bridge), ids (no ids batch planned and not sent, no official
//               ID left to write: a new file needs plan again once the screens are built, since their Figma node ids
//               come with the build; then serve --send pending --scan; a change that is only deletions, e.g. an ID
//               retired, is "only deletions, plan records it; nothing to send": plan again, no batch), shots (shot-<id>.png of every done screen),
//               scan (no scan file planned and not ingested, every screen with IDs in Figma has a scan of its current
//               build: serve --scan; the scan rides in the shots call otherwise), check (<figma out>/report.json newer
//               than the batch data and results (not those of ids batches or scans), the ds run (report.json, ir.json,
//               spec-norm-*.json, normalisation.json) and the shots), approve (the check passes: approve.mjs --project --figma, then check
//               again). plan 8: <figma out>/figma/rebuild.json (the rebuild chosen on that page; gates.mjs readRebuild, the
//               reading approve.mjs and plan share): pending -> plan --force <screens> [--force cmp:<name>] then send
//               (plan marks it used once its --force covers it; screens / components that no longer exist are named
//               and left out; a partial --force keeps it unused, the whole list is printed again). Task 6b: a pending
//               rebuild comes before the check even when the check is out of date (the Submit that chose it may also
//               have saved keeps into the allowlist) or report.json cannot be read (named: "report.json unreadable:
//               <why>"): rebuild, send, then check. 'older' (a file without "report": older
//               than the last check; with it: none of its screens fails in a later check) -> not acted on, the line
//               says "choose again on the approve page" (when every screen passes, the done approve step names it: "not
//               acted on"); an unreadable file is named. Fix-in-Figma only: shots / scan /
//               check as before),
//               export (only offered when export.mjs would not refuse; done when design-data.json is newer
//               than the state, the ledger, the hand files, the shots, the ds tokens.json and the allowlist).
//
// sharedChanges(project, sharedJson) -> { changed: [token path | component name], by, hub } (plan 14; see the ds step).
// nextSteps(project) -> { steps: [{ id, done, note }], next: { id, why, cmd } | null } (pure but for file reads).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readProject, projectDefaults, sourceKind, courierState, courierBusy, FIGMA_PART2 } from './project-file.mjs';
import { costLine, costSummary, projectRuns } from './runs.mjs';
import { cmpState, isOpenQuestion, statesDecision, rulesDsKey, allowlistSameForDs, readRebuild } from './gates.mjs';
import { runIds, readHandFiles } from './ids.mjs';
import { readLedger, screenText, componentsText } from './ids-ledger.mjs';
import { screenCode } from './ids-format.mjs';
import { idsJobs } from './figma.mjs';
import { exportContext, idsWaiting, handWaiting, scanState, blocker } from './export.mjs';
import { planIdsBatches } from './figma-ids.mjs';
import { findPlaywright } from './browser.mjs';
import { readHub, hubSig, hubChangedMessage } from './hub.mjs';
import { CHOICES_FILE, readChoices, openCounts } from './hub-choices.mjs';
import { primitives, roles } from './hub-compare.mjs';
import { stateIds } from './hub-apply.mjs';
import { SHARED_CHOICES, unprefixed } from './shared.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const mtime = (p) => (p && existsSync(p) ? statSync(p).mtimeMs : 0);
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };
const q = (s) => (/[\s"]/.test(s) ? `"${String(s).replace(/"/g, '\\"')}"` : s);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const filesIn = (dir, re) => (existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).map((f) => join(dir, f)) : []);

// The ids step: what ids.mjs would write now against the ledger on disk. -> { state: 'noIr' | 'error' | 'new' |
// 'stale' | 'wait' | 'done', note, changed?, hand?, wait? }
// The official IDs not written to Figma yet (figma-ids step): the screens whose ids job differs from what state.json
// recorded, as plan would batch them (figma.mjs planIds). A screen whose IDs alone are over one call is skipped by plan
// (a warning) and never recorded, so it is returned in `big`, not in `todo` (asking to plan again would never end).
// recordOnly = the screens of todo with nothing to send (every node written already: an ID retired; plan records them
// without a batch, figma.mjs planIds).
// Throws when the ledger or the batch results cannot be read. -> { todo: [screen], big: [screen], recordOnly: [screen] }
export function idsTodo(st, FD, dir, ledger) {
  const { jobs } = idsJobs(st, FD, dir, ledger);
  const wrote = st.ids || {};
  const open = jobs.filter((j) => !wrote[j.screen] || wrote[j.screen].hash !== j.hash || (j.unw && wrote[j.screen].unw !== j.unw));
  const skipped = [];
  planIdsBatches(open.filter((j) => j.entries.length), { skipped });
  const big = skipped.map((x) => x.screen);
  return { todo: open.map((j) => j.screen).filter((x) => !big.includes(x)), big, recordOnly: open.filter((j) => !j.entries.length).map((j) => j.screen) };
}

function idsState(p, idsDir) {
  const ir = readJson(join(p.out, 'ir.json'));
  if (!ir) return { state: 'noIr', note: `${join(p.out, 'ir.json')} missing (a ds output of an older plugin)` };
  const cp = join(p.out, 'components.json');
  const components = p.components === false ? null : readJson(cp);
  let hand = null, r, ledger;
  try {
    hand = p.figma && p.figma.out ? readHandFiles(p.figma.out) : null;
    ledger = readLedger(idsDir);
    r = runIds({ ir, components, dir: idsDir, hand });
  } catch (e) { return { state: 'error', note: e.message }; }
  if (!existsSync(idsDir) || !filesIn(idsDir, /\.json$/).length) return { state: 'new', note: 'not run yet' };
  const same = (f, text) => { try { return readFileSync(f, 'utf8') === text; } catch { return false; } };
  const changed = Object.values(r.ledger.screens).filter((L) => !same(join(idsDir, `${L.screen}.json`), screenText(L))).map((L) => L.screen);
  if (!same(join(idsDir, '_components.json'), componentsText(r.components))) changed.push('_components');
  const handN = Object.values(r.report).reduce((n, x) => n + (x.hand ? x.hand.added + x.hand.copies + x.hand.deleted + x.hand.moved : 0), 0);
  if (changed.length) return { state: 'stale', changed, hand: handN, note: `${plural(changed.length, 'ledger file', 'ledger files')} out of date (${changed.slice(0, 3).join(', ')}${changed.length > 3 ? ', ...' : ''})` };
  const codes = (ir.screens || []).map((x) => screenCode(x.id ?? x.name));
  const wait = idsWaiting(ledger, codes);
  if (wait.length) return { state: 'wait', wait, note: `IDs wait for approval: ${wait.slice(0, 3).join(', ')}${wait.length > 3 ? ', ...' : ''}` };
  // hand edits found by the last scan with no answer yet (the same check export refuses on)
  if (hand) {
    let handOk = () => true;
    if (existsSync(join(p.figma.out, 'figma', 'state.json'))) { try { handOk = exportContext(p.figma.out, idsDir, p.out).handOk; } catch { /* unreadable state: count every hand file */ } }
    const hw = handWaiting({ ledger, hands: hand, handOk });
    if (hw.length) return { state: 'wait', wait: hw, note: `hand edits found by the last scan wait for an answer: ${hw.slice(0, 3).join(', ')}${hw.length > 3 ? ', ...' : ''}` };
  }
  const official = codes.reduce((n, c) => n + ((ledger.screens[c] && ledger.screens[c].nodes) || []).filter((e) => e.status === 'official').length, 0);
  return { state: 'done', note: `${official} official IDs, ${plural(codes.length, 'screen', 'screens')} (${idsDir})` };
}

// an open finding the gate cannot allowlist (pipeline.gate: an unexplained norm root outside a real-Figma check, or
// any norm root from the record check or the norm layout)
// a Figma check entry with no readback (notBuilt: never sent, failed, or kept as edited by hand) has no gate
const fixedOnly = (s) => ((s.gate && s.gate.open && s.gate.open.roots) || []).filter((r) => r.layer === 'norm' && !(s.report && s.report.figmaReal && !r.recordCheck && !r.on));

function gateState(rep) {
  const failing = rep.screens.filter((s) => !s.summary.pass);
  const approvable = failing.reduce((n, s) => n + (s.allowlistDraft || []).filter((d) => !(d.kind === 'root' && fixedOnly(s).some((r) => r.id === d.node && r.width === d.width))).length, 0);
  const plugin = failing.reduce((n, s) => n + fixedOnly(s).length, 0);
  const data = failing.reduce((n, s) => n + ((s.report && s.report.data) || []).length + ((s.report && s.report.unchecked) || []).length, 0);
  return { failing: failing.length, total: rep.screens.length, approvable, plugin, data };
}

// ---- plan 14 Task 11: the shared design system (only for a project with "shared") ------------------------------------

const VD = 'vuong-design';
const extOf = (t) => (t && t.$extensions && t.$extensions[VD]) || {};
const atPath = (o, p) => String(p).split('.').reduce((g, s) => (g && typeof g === 'object' ? g[s] : undefined), o);
const lc = (v) => (v === undefined || v === null ? null : String(v).toLowerCase());

// token path -> { id, value, themes, src } of a tokens.json (roles resolved through their aliases)
function tokenView(tokens, app) {
  const out = new Map();
  for (const [id, x] of primitives(tokens, app)) out.set(x.name, { id, value: x.value, themes: {}, src: extOf(atPath(tokens, x.name)).src });
  for (const r of roles(tokens, app, true).values()) if (!out.has(r.path)) out.set(r.path, { id: `role:${r.path}`, value: r.value, themes: r.themes || {}, src: extOf(r.token).src });
  return out;
}

// sharedChanges(p, sj) -> { changed: [name], by, hub } : the shared items this app uses (apps.json `uses`, and every token
//   / component its ds or cmp marked src 'shared') that the hub now holds otherwise than at this app's last compare
//   (sj = shared.json): a token whose hub value or hub theme values differ from the item's `hub` / `hubModes` (or that
//   the hub did not have then), a component whose hub signature differs from the item's `hub` or whose states changed
//   since. by = hub.lock by.
export function sharedChanges(p, sj) {
  const hub = readHub(p.shared);
  const tokens = readJson(join(p.out, 'tokens.json')) || {};
  const entry = (hub.apps || []).find((a) => a.app === p.app);
  const uses = (entry && entry.uses) || {};
  const H = tokenView(hub.tokens || {}, p.app), A = tokenView(tokens, p.app);
  const changed = [];
  const tpaths = new Set([...(uses.tokens || []), ...[...A].filter(([, a]) => a.src === 'shared').map(([k]) => k)]);
  // fix round 1: judged against the hub values recorded at the last compare (shared.json items: `hub`, `hubModes`), which
  // hold every theme of the hub, also the modes the app has itself (ds writes only the modes it takes from the hub)
  const items = new Map(((sj && sj.items) || []).map((i) => [i.id, i]));
  const modes = (o) => JSON.stringify(Object.entries(o || {}).map(([m, v]) => [m, lc(v)]).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)));
  for (const path of [...tpaths].sort()) {
    const h = H.get(path);
    const it = h && items.get(h.id);
    // a role: same id, compare the values; a primitive: its id is its value, so the hub had it at the compare or not
    if (!h || !it || it.hub === null || it.hub === undefined || lc(it.hub) !== lc(h.value) || (path.startsWith('role.') && modes(it.hubModes) !== modes(h.themes))) changed.push(path);
  }
  const cj = p.components === false ? null : readJson(join(p.out, 'components.json'));
  const mine = new Map(((cj && cj.components) || []).map((c) => [unprefixed(c.name, p.app), c]));
  const cnames = new Set([...(uses.components || []), ...[...mine].filter(([, c]) => c.src === 'shared').map(([n]) => n)]);
  for (const name of [...cnames].sort()) {
    const h = (hub.components || {})[name];
    const it = sj && (sj.items || []).find((i) => i.id === `component:${name}`);
    if (!h || (it && it.hub !== h.sig)) { changed.push(name); continue; }
    const c = mine.get(name);
    if (!it || !c) continue;
    // the hub states at the last compare: the app's, less those only it had, plus those only the hub had
    const appS = stateIds(c), st = it.states || { appOnly: [], hubOnly: [] };
    const then = [...new Set([...appS.filter((x) => !(st.appOnly || []).includes(x)), ...(st.hubOnly || [])])].sort();
    if (JSON.stringify([...(h.states || [])].sort()) !== JSON.stringify(then)) changed.push(name);
  }
  return { changed, by: (hub.lock && hub.lock.by) || 'unknown', hub };
}

// choiceChanges(p) -> [item id] whose saved choice (vd-shared-choices.json) says shared and the ds / cmp output says
//   private, or the other way round
function choiceChanges(p) {
  const saved = readChoices(join(p.dir, CHOICES_FILE)).choices;
  const src = new Map();
  for (const a of tokenView(readJson(join(p.out, 'tokens.json')) || {}, p.app).values()) if (a.src !== undefined && !src.has(a.id)) src.set(a.id, a.src);
  const cj = p.components === false ? null : readJson(join(p.out, 'components.json'));
  for (const c of (cj && cj.components) || []) if (c.src !== undefined) src.set(`component:${unprefixed(c.name, p.app)}`, c.src);
  return Object.entries(saved).filter(([id, r]) => src.has(id) && SHARED_CHOICES.has(r && r.choice) !== (src.get(id) === 'shared')).map(([id]) => id).sort();
}

const listed = (xs) => `${xs.slice(0, 3).join(', ')}${xs.length > 3 ? ', ...' : ''}`;

// why ds is out of date because of the hub or the saved choices (null: it is not). Only when hub.lock or the choices
// file is newer than report.json, and only when an item this app uses changed (spec §13: an app none of whose items
// changed is up to date), or the hub changed while this app's review was not finished (spec §8: the page refuses then)
function sharedDsWhy(p, repPath) {
  const lockT = mtime(join(p.shared, 'hub.lock')), choT = mtime(join(p.dir, CHOICES_FILE)), repT = mtime(repPath);
  if (lockT <= repT && choT <= repT) return null;
  const why = [];
  try {
    if (lockT > repT) {
      const sj = readJson(join(p.out, 'shared.json'));
      const { changed, by } = sharedChanges(p, sj);
      if (changed.length) why.push(`the shared design system changed (by ${by}): ${listed(changed)}`);
      else if (!sj || (sj.hub !== hubSig(p.shared) && (!existsSync(join(p.dir, CHOICES_FILE)) || openCounts(sj.items || [], readChoices(join(p.dir, CHOICES_FILE)).choices).decide))) {
        why.push(`the shared design system changed (by ${by}) while this app's review was not finished`);
      }
    }
    if (choT > repT) { const ch = choiceChanges(p); if (ch.length) why.push(`the shared choices changed: ${listed(ch)}`); }
  } catch (e) { why.push(`the shared design system cannot be read (${e.message})`); }
  return why.length ? why.join('; ') : null;
}

export function nextSteps(p) {
  const tool = (f, args) => `node ${q(join(HERE, f))} ${args}`;
  const proj = `--project ${q(p.path)}`;
  const steps = [];
  let next = null;
  const step = (id, done, note, cmd, why) => {
    steps.push({ id, done, note });
    if (!done && !next) next = { id, why: why || note, cmd };
    return done;
  };

  const isFigma = sourceKind(p) === 'figma';
  const srcCmd = tool('source.mjs', proj);
  const readPath = p.out ? join(p.out, 'source', 'read.json') : null;
  if (isFigma) {
    if (!p.out) { step('source', false, '"out" is missing in the project file', null, `add "out": "<ds output folder>" to ${p.path}`); return { steps, next }; }
    const rd = readJson(readPath);
    const failed = rd && Array.isArray(rd.screens) ? rd.screens.filter((x) => x.status === 'failed').length : 0;
    // a courier round in progress (figma/state.json, whatever source.route says: the command line may have started it)
    // continues with --ingest
    const st = courierState(p.out);
    const busy = courierBusy(p.out);
    const cmd = busy ? `${srcCmd} --ingest` : p.source.route !== 'courier' ? srcCmd : `${srcCmd} --route courier`;
    if (!step('source', !busy && !!rd && !failed, busy ? `courier read in progress (step ${st.step}); if it was abandoned, start again: ${srcCmd} --route courier` : !rd ? 'Figma screens not read yet' : failed ? `${plural(failed, 'screen', 'screens')} failed to read` : `${plural(rd.screens.length, 'screen', 'screens')} read (${readPath})`, cmd,
      busy ? 'go on with the courier read: send what the last source.mjs run printed, then run this' : !rd ? 'read the Figma screens (only a read: nothing is written to the Figma file)' : 'read the failed screens again (the others are kept)')) return { steps, next };
  } else if (!step('html', existsSync(p.html), existsSync(p.html) ? p.html : `${p.html} does not exist`, null,
    `write the source page ${p.html} (in Claude: "use the spec-to-html skill on <spec>"), or point "html" in ${p.path} at it`)) return { steps, next };

  if (!p.out) { step('ds', false, '"out" is missing in the project file', null, `add "out": "<ds output folder>" to ${p.path}`); return { steps, next }; }
  const reread = isFigma ? ` | if you changed the Figma screens, read them again: ${srcCmd}` : '';
  const repPath = join(p.out, 'report.json');
  const rep = readJson(repPath);
  const dsHtml = join(p.out, 'design-system.html');
  // plan 14 Task 13 (fix I1): with `shared`, the theme pages are ds inputs too (a hub theme win holds only while the app's
  // own theme values are those saved with its choice)
  const themeIn = p.shared && p.themes ? Object.entries(p.themes).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([m, f]) => [`the theme page ${m}`, f]) : [];
  const inputs = [isFigma ? ['the Figma read', readPath] : ['the page', p.html], ['the rules', p.rules], ['the names', p.names], ['the allowlist', p.allowlist], ...themeIn].filter(([, f]) => f && existsSync(f));
  // R101: a rules file changed only in its states section (answer.mjs --states) is not a ds input change
  const sameForDs = (n, f) => (n === 'the rules' && rep.args && rep.args.rulesKey && rep.args.rulesKey === rulesDsKey(f)) ||
    (n === 'the allowlist' && allowlistSameForDs(rep, f));
  const newer = rep ? inputs.filter(([n, f]) => mtime(f) > mtime(repPath) && !sameForDs(n, f)).map(([n]) => n) : [];
  const dsCmd = tool('ds.mjs', proj);
  if (!rep || !existsSync(dsHtml)) { step('ds', false, `not run yet${reread}`, dsCmd, 'build the design system (about 10 s per screen)'); return { steps, next }; }
  if (newer.length) { step('ds', false, `${newer.join(', ')} changed since the last run${reread}`, dsCmd, `run ds again: ${newer.join(', ')} changed since the last run`); return { steps, next }; }
  // plan 14 Task 11: the hub or the saved choices changed something this app uses
  const shDs = p.shared ? sharedDsWhy(p, repPath) : null;
  if (shDs) { step('ds', false, `${shDs}${reread}`, dsCmd, `run ds again: ${shDs}`); return { steps, next }; }
  const g = gateState(rep);
  step('ds', true, `${g.total - g.failing}/${plural(g.total, 'screen', 'screens')} pass (${new Date(mtime(repPath)).toLocaleString()})${reread}`);

  const questions = readJson(join(p.out, 'questions.json')) || [];
  const open = questions.filter(isOpenQuestion).length;
  if (!step('questions', !open, open ? `${plural(open, 'open question', 'open questions')}` : 'all answered', tool('answer.mjs', proj),
    `answer ${plural(open, 'question', 'questions')} in the browser, Submit, then run ds again`)) return { steps, next };

  if (g.failing) {
    if (g.approvable) {
      step('approve', false, `${plural(g.failing, 'screen fails', 'screens fail')}, ${plural(g.approvable, 'finding', 'findings')} to review`, tool('approve.mjs', proj),
        `review ${plural(g.approvable, 'finding', 'findings')} in report.html (tick the ones that are fine, Submit), then run ds again`);
    } else {
      const why = [g.plugin ? `${plural(g.plugin, 'layout error', 'layout errors')} the plugin cannot explain (report it as a plugin bug)` : '',
        g.data ? `${plural(g.data, 'data finding or unchecked node', 'data findings or unchecked nodes')} (fix the HTML)` : ''].filter(Boolean).join('; ');
      step('approve', false, why || 'screens fail with nothing to approve', null, `nothing to approve: ${why || 'see report.html'}; see ${join(p.out, 'report.html')}`);
    }
    return { steps, next };
  }
  step('approve', true, 'every screen passes');

  // plan 14 Task 11: compare with the shared design system (shared.mjs), then decide on the review page (answer.mjs --shared)
  if (p.shared) {
    const sp = join(p.out, 'shared.json');
    const sj = readJson(sp);
    const shCmd = tool('shared.mjs', proj);
    const chPath = join(p.dir, CHOICES_FILE);
    if (!sj || mtime(sp) < mtime(repPath)) {
      step('shared', false, sj ? 'out of date (ds ran since the last compare)' : 'not compared yet', shCmd,
        `compare this app's design system with the shared one ${p.shared} (same / new / different; nothing is written to it)`);
      return { steps, next };
    }
    if (mtime(chPath) > mtime(sp)) { step('shared', false, 'choices saved on the review page since the last compare', shCmd, 'compare again: the choices saved on the review page are applied by the compare'); return { steps, next }; }
    // final review I6: the page must be submitted once (the app is registered in apps.json then) and nothing left to
    // decide (a Different item with no answer); items with a default (to confirm) do not hold the step
    let cnt, saved, sig, ch = { changed: [], by: 'unknown' };
    try {
      saved = existsSync(chPath);
      cnt = openCounts(sj.items || [], readChoices(chPath).choices);
      sig = hubSig(p.shared);
      if (sig !== sj.hub) ch = sharedChanges(p, sj);
    } catch (e) { step('shared', false, `cannot read the shared design system: ${e.message}`, shCmd, `the shared design system or shared.json cannot be read (${e.message}): compare again`); return { steps, next }; }
    const pend = !saved || cnt.decide > 0;
    if (ch.changed.length) { step('shared', false, `the shared design system changed (by ${ch.by}): ${listed(ch.changed)}`, dsCmd, `run ds again: the shared design system changed (by ${ch.by}): ${listed(ch.changed)}`); return { steps, next }; }
    if (sig !== sj.hub && pend) { step('shared', false, `the shared design system changed since the last compare (by ${ch.by})`, dsCmd, `${hubChangedMessage(ch.by)} (the review page would refuse the Submit)`); return { steps, next }; }
    const n = (g) => (sj.items || []).filter((i) => i.group === g).length;
    const counts = `${n('same')} same, ${n('new')} new, ${n('diff')} different`;
    const left = `${plural(cnt.decide, 'item', 'items')} to decide, ${cnt.confirm} to confirm`;
    if (!step('shared', !pend, pend ? `${left} (${counts})${saved ? '' : ', not submitted yet'}` : `${counts}: ${cnt.decide || cnt.confirm ? left : 'all decided'}${sig !== sj.hub ? `; the shared design system changed since (by ${ch.by}): nothing this app uses` : ''}`,
      tool('answer.mjs', `${proj} --shared`), `${left} (${counts}): choose on the review page and Submit${saved ? '' : ' once (Submit registers this app in the shared design system; the defaults are enough)'}, then run what next.mjs prints`)) return { steps, next };
  }

  if (p.components === false) step('components', true, 'off ("components": false in the project): the screens go to Figma as plain layers');
  else {
    const declared = !!p.components && existsSync(p.components);
    const c = cmpState(p.out, declared ? p.components : null, p.rules);
    const cmd = tool('cmp.mjs', proj);
    // R108: the classes are chosen on a page (answer.mjs --components), never by writing the file by hand
    const declare = p.components ? `choose them on the page: ${tool('answer.mjs', `${proj} --components`)}` : `add "components": "vd-components.json" to ${p.path}, then choose them on the page: ${tool('answer.mjs', `${proj} --components`)}`;
    if (p.components && !declared) {
      if (cmpState(p.out, null, p.rules).state !== 'fresh') { step('components', false, `${p.components} does not exist`, cmd, 'build the components draft (cmp), then choose the components on the page'); return { steps, next }; }
      step('components', false, `${p.components} does not exist: not chosen yet`, tool('answer.mjs', `${proj} --components`),
        `choose on the page which classes become components (the recommended ones are ticked), Check, then Submit: it saves ${p.components} and builds the components`);
      return { steps, next };
    }
    if (c.state !== 'fresh') {
      step('components', false, c.state === 'stale' ? 'out of date' : 'not built yet', cmd,
        c.state === 'stale' ? `build the components again: ${c.why}` : 'build the components before Figma, else the screens go there as plain layers');
      return { steps, next };
    }
    // built without a declarations file: the detected classes go to Figma; the note says how to choose them
    step('components', true, declared ? 'built' : `built from the detected classes (no "components" in the project: ${declare}; "components": false for none)`);
    // R101: states the HTML does not have, proposed by cmp: the user approves their rules or declines them, on the page
    const sd = statesDecision(p.out, p.rules);
    const sNote = `${plural(sd.kinds, 'proposed state', 'proposed states')} (${plural(sd.total, 'variant', 'variants')}) on ${sd.comps.join(', ')}${sd.low ? `; ${plural(sd.low, 'variant', 'variants')} below WCAG contrast` : ''}`;
    if (!step('states', !sd.open, sd.open ? `${sNote}: not decided` : sd.total ? `${sNote}: ${sd.approved ? 'approved' : 'not drawn'}` : 'none proposed',
      tool('answer.mjs', `${proj} --states`), `${sNote}. The command opens the component preview at its states form: look at the cells tagged "proposed", then Approve or Do not draw them; then run cmp again`)) return { steps, next };
  }

  // plan 6: the ID ledger
  const idsDir = projectDefaults(p, {}, ['ids']).ids;
  const ist = idsState(p, idsDir);
  const idsCmd = tool('ids.mjs', proj);
  if (ist.state === 'noIr') { step('ids', false, ist.note, dsCmd, `run ds again: it writes ir.json, the tree the IDs are given on`); return { steps, next }; }
  if (ist.state === 'error') { step('ids', false, ist.note, idsCmd, `the ids step cannot run: ${ist.note}`); return { steps, next }; }
  if (ist.state === 'new') { step('ids', false, ist.note, idsCmd, 'give every node a stable ID (0.15-0.17 s for 20 screens); the IDs are then reviewed on a page'); return { steps, next }; }
  if (ist.state === 'stale') {
    step('ids', false, ist.note, idsCmd, ist.hand ? `run ids again: the last Figma scan found ${plural(ist.hand, 'node', 'nodes')} added, copied, deleted or moved by hand; the review page follows`
      : `run ids again: the HTML, the components or the ledger changed since (${ist.changed.slice(0, 3).join(', ')}${ist.changed.length > 3 ? ', ...' : ''}); the IDs already given are kept`);
    return { steps, next };
  }
  if (!step('ids', ist.state === 'done', ist.note, tool('answer.mjs', `${proj} --ids`),
    `answer what waits on the ID page (${ist.state === 'wait' ? ist.wait.slice(0, 3).join(', ') : ''}${ist.state === 'wait' && ist.wait.length > 3 ? ', ...' : ''}), then Submit (proposed IDs become official, retired ones are never given again; only official IDs go to Figma)`)) return { steps, next };

  // part 1 of the Figma source ends here: building and editing in Figma is part 2
  if (isFigma) { step('figma', false, FIGMA_PART2, null, FIGMA_PART2); return { steps, next }; }
  if (!p.figma || !p.figma.out) return { steps, next };
  const F = p.figma.out;
  const FD = join(F, 'figma'); // figma.mjs writes everything into <out>/figma/
  const fig = (args) => tool('figma.mjs', args);
  const st = readJson(join(FD, 'state.json'));
  const idsArg = ` --ids ${q(idsDir)}`;
  const themes = Object.entries(p.themes || {});
  // every plan command next.mjs prints (plain, a rebuild, --force) carries the same page, ID folder, components and themes
  const planArgs = `plan --ds ${q(p.out)} --out ${q(F)}${p.figma.page ? ` --page ${q(p.figma.page)}` : ''}${p.figma.cmpPage ? ` --cmp-page ${q(p.figma.cmpPage)}` : ''}${idsArg}${p.components === false ? ' --no-components' : ''}${p.figma.route === 'courier' ? ' --batch-kb 400' : ''}${themes.map(([n, f]) => ` --theme ${q(`${n}=${f}`)}`).join('')}`;
  const planCmd = fig(planArgs);
  if (!st) { step('figma-plan', false, 'not planned yet', planCmd, 'split the design system into Figma batches'); return { steps, next }; }
  // state.json is rewritten by plan and by every ingest: older than the ds report = planned before the last ds run
  if (mtime(repPath) > mtime(join(FD, 'state.json'))) { step('figma-plan', false, 'the design system changed since the plan', planCmd, 'plan again (only changed screens are sent again)'); return { steps, next }; }
  const planned = st.themes || {};
  const themeNew = [...new Set([...themes.filter(([n, f]) => planned[n] !== f || mtime(f) > mtime(join(FD, 'state.json'))).map(([n]) => n),
    ...Object.keys(planned).filter((n) => !(p.themes || {})[n])])];
  if (themeNew.length) { step('figma-plan', false, `theme ${themeNew.join(', ')} changed since the plan`, planCmd, 'plan again (the variables batch goes again with the theme colours)'); return { steps, next }; }
  // the ids batches are planned from the ledger folder the plan recorded (plan --ids): another folder = plan again
  if (!st.idsDir || resolve(FD, st.idsDir) !== resolve(idsDir)) { step('figma-plan', false, `planned without the project's ID ledger folder ${idsDir}`, planCmd, 'plan again with the ID ledger folder (nothing built is sent again)'); return { steps, next }; }
  const wantKb = p.figma.route === 'courier' ? 400 : 50;
  if ((st.batchKb || 50) !== wantKb) { step('figma-plan', false, `planned with ${st.batchKb || 50} KB batches, the ${p.figma.route || 'bridge'} route takes ${wantKb} KB`, planCmd, 'plan again (nothing built is sent again)'); return { steps, next }; }
  step('figma-plan', true, 'planned');
  const batches = Object.values(st.batches || {});
  const pending = batches.filter((b) => b.status !== 'done' && b.kind !== 'ids').length;
  const fileArg = st.figmaFile ? '' : p.figma.file ? ` --file ${q(p.figma.file)}` : ' --file <Figma file name>';
  const sendCmd = fig(`serve --out ${q(F)}${fileArg} --send pending --shots`);
  const bridge = 'open the Figma file in Figma Desktop and run Plugins > Development > vuong-design bridge (once per machine: Import plugin from manifest... with the path serve prints)';
  if (!step('figma-send', !pending, pending ? `${plural(pending, 'batch', 'batches')} not sent` : 'every batch built', sendCmd, `${bridge}; then send the batches`)) return { steps, next };
  // plan 6: the official IDs written to Figma by an ids batch (export.mjs blocker: the same reading as export)
  let ctx;
  try { ctx = exportContext(F, idsDir, p.out); } catch (e) { step('figma-ids', false, e.message, planCmd, `cannot read the Figma state or the ID ledger: ${e.message}`); return { steps, next }; }
  const st2 = ctx.st;
  const openIds = st2.order.filter((k) => st2.batches[k] && st2.batches[k].kind === 'ids' && st2.batches[k].status !== 'done');
  const idsSend = fig(`serve --out ${q(F)}${fileArg} --send pending --scan`);
  if (openIds.length) { step('figma-ids', false, `ids batch ${openIds.join(', ')} not sent`, idsSend, `${bridge}; then send the ids batch (the scan of hand edits follows in the same run)`); return { steps, next }; }
  let todo = [], bigIds = [], recordOnly = [];
  if (ctx.ledger) {
    try { ({ todo, big: bigIds, recordOnly } = idsTodo(st2, FD, ctx.dir, ctx.ledger)); } catch (e) {
      step('figma-ids', false, `cannot list the IDs to write: ${e.message}`, tool('ids.mjs', proj), `the ID ledger or a batch result cannot be read (${e.message}): run ids again, or plan again if a result file is broken`);
      return { steps, next };
    }
  }
  const written = Object.keys(st2.ids || {}).filter((k) => k !== '_components').length;
  const bigNote = bigIds.length ? `; ${bigIds.slice(0, 3).join(', ')}${bigIds.length > 3 ? ', ...' : ''} not written: their IDs alone are over one call (plan warns; tell the plugin maintainers)` : '';
  // only deletions (an ID retired, every other node written): plan records it, no batch is sent
  const onlyRec = todo.length && todo.every((x) => recordOnly.includes(x));
  const todoList = `${todo.slice(0, 3).join(', ')}${todo.length > 3 ? ', ...' : ''}`;
  if (!step('figma-ids', !todo.length, (!todo.length ? `IDs written (${plural(written, 'screen', 'screens')})` : onlyRec ? `official IDs of ${plural(todo.length, 'screen', 'screens')} changed (${todoList}): only deletions, plan records it; nothing to send`
    : `official IDs of ${plural(todo.length, 'screen', 'screens')} not written to Figma (${todoList})`) + bigNote,
    planCmd, onlyRec ? 'plan again: it records the change; nothing is sent to Figma' : 'plan again: the screens are built, so their official IDs can go in an ids batch now (the Figma node ids come with the build); then send it')) return { steps, next };
  const done = Object.entries(st.screens || {}).filter(([, s]) => s.status === 'done').map(([id]) => id);
  const missing = done.filter((id) => !existsSync(join(FD, `shot-${id}.png`)));
  if (!step('figma-shots', !missing.length, missing.length ? `${plural(missing.length, 'screenshot', 'screenshots')} missing` : 'taken',
    fig(`serve --out ${q(F)} --shots`), `${bridge}; then take the screenshots`)) return { steps, next };
  // the scan of hand edits rides in the shots call; on its own: serve --scan
  const sc = scanState(ctx);
  // a screen whose scan alone is over one call is reported tooBig by every scan (no hand file; figma.mjs records it in
  // state.json scanTooBig with the root scanned): asking for its scan again would never end. Only for the frame built
  // now: a screen rebuilt since is scanned again. Export refuses it only when it was edited by hand
  const tooBig = new Set();
  for (const [c, root] of Object.entries(st2.scanTooBig || {})) { const raw = ctx.rawOf.get(c); if (raw && st2.screens[raw] && st2.screens[raw].root === root) tooBig.add(c); }
  sc.unscanned = sc.unscanned.filter((c) => !tooBig.has(c));
  const big = tooBig.size ? `; ${[...tooBig].slice(0, 3).join(', ')}${tooBig.size > 3 ? ', ...' : ''} too big to scan in one call (not scanned)` : '';
  const scanNote = sc.pending.length ? `a scan of ${plural(sc.pending.length, 'screen', 'screens')} planned but not ingested (${sc.pending.slice(0, 3).join(', ')}${sc.pending.length > 3 ? ', ...' : ''})`
    : sc.unscanned.length ? `${plural(sc.unscanned.length, 'screen', 'screens')} with IDs in Figma not scanned since the build (${sc.unscanned.slice(0, 3).join(', ')}${sc.unscanned.length > 3 ? ', ...' : ''})` : '';
  if (!step('figma-scan', !scanNote, (scanNote || (written ? 'scanned' : 'nothing to scan yet (no IDs in Figma)')) + big, fig(`serve --out ${q(F)} --scan`),
    `${scanNote}: ${bridge}; then scan the screens for nodes added, copied, deleted or moved by hand (no screen is rebuilt)`)) return { steps, next };
  const shots = done.map((id) => mtime(join(FD, `shot-${id}.png`)));
  const chk = join(FD, 'report.json');
  const checkCmd = fig(`check --out ${q(F)}${p.allowlist ? ` --allowlist ${q(p.allowlist)}` : ''}`);
  // what check reads: the screen / component / vars batches (their data and ingested results) and the shots. Not
  // state.json: an ids batch or a scan ingest rewrites it without changing anything check reads (plan 6)
  // and the ds run it checks against (report.json, ir.json, spec-norm-*.json, normalisation.json: checkInputs): a ds run
  // and a plan that keeps every screen write no batch file
  const checkIn = [...filesIn(FD, /^(.+\.data\.json|result-.+\.json)$/).filter((f) => !/[\\/](ids-|result-ids-|result-scan-)[^\\/]*$/.test(f)),
    repPath, join(p.out, 'ir.json'), join(p.out, 'normalisation.json'), ...filesIn(p.out, /^spec-norm-.+\.json$/)];
  const fresh = existsSync(chk) && mtime(chk) >= Math.max(0, ...checkIn.map(mtime), ...shots, p.allowlist ? mtime(p.allowlist) : 0);
  // plan 8: the rebuild chosen on the approve page (rebuild.json, read as approve.mjs and plan read it): a choice is never
  // dropped silently. Only screens / components the plan still knows (plan throws on an unknown --force); the rest is
  // named and ignored
  const rb = readRebuild(FD);
  let rbList = [], goneNote = '';
  if (rb.state === 'pending') {
    const cj = readJson(join(p.out, 'components.json'));
    const cnames = p.components === false || !cj ? [] : (cj.components || []).map((c) => c.name);
    const sc = rb.screens.filter((s) => st.screens && st.screens[s]), cc = rb.components.filter((c) => cnames.includes(c));
    const gone = [...rb.screens.filter((s) => !sc.includes(s)), ...rb.components.filter((c) => !cc.includes(c)).map((c) => `cmp:${c}`)];
    goneNote = gone.length ? `; rebuild.json also names ${gone.join(', ')}: no such screen or component any more (ignored)` : '';
    rbList = [...sc, ...cc.map((c) => `cmp:${c}`)];
  }
  const rbStep = () => step('figma-approve', false, `rebuild chosen on the approve page: ${rbList.join(', ')}`, fig(`${planArgs} --force ${rbList.join(' --force ')}`),
    `rebuild ${rbList.join(', ')} from the HTML as chosen (their hand edits are lost, and the ID page asks about the official IDs of nodes added by hand on them after the next scan); then send${goneNote}${rb.reportError ? `; ${rb.reportError}` : ''}`);
  const olderText = () => `the rebuild chosen on ${rb.at ? new Date(rb.at).toISOString().slice(0, 10) : 'an earlier day'} for ${[...rb.screens, ...rb.components.map((c) => `cmp:${c}`)].join(', ') || 'nothing'} ${rb.json.report === undefined ? 'is older than the last check' : 'was made on an earlier check (none of its screens fails in the last one)'}`;
  // Task 6b: a Submit that keeps a finding and rebuilds another saves the allowlist, so the check is out of date; the
  // rebuild comes first (a check now would only measure screens about to be rebuilt), then send and check
  // fix round 1: so does a report.json that cannot be read (the check step cannot read its verdict)
  if ((!fresh || rb.reportError) && rbList.length) {
    steps.push({ id: 'figma-check', done: false, note: `${existsSync(chk) ? 'out of date' : 'not checked yet'} (check after the rebuild chosen on the approve page)` });
    rbStep();
    return { steps, next };
  }
  if (!step('figma-check', fresh, fresh ? 'checked' : existsSync(chk) ? 'out of date' : 'not checked yet', checkCmd, 'check the real Figma screens node by node')) return { steps, next };
  const fr = readJson(chk);
  const fg = gateState(fr);
  if (fg.failing) {
    // R101: screens edited by hand in Figma: keep the edit (approve) or rebuild them (the edit is lost)
    const ed = fr.screens.filter((x) => x.summary && x.summary.edited === 'open').map((x) => x.summary.screen);
    // no readback (summary.notBuilt): kept by the runtime as edited by hand (not checked, so nothing to approve), or
    // never built (pending, failed): send again
    const nbBy = (f) => fr.screens.filter((x) => x.summary && x.summary.notBuilt && f(x.summary.notBuilt)).map((x) => x.summary.screen);
    const kept = nbBy((v) => v === 'skippedEdited'), nb = nbBy((v) => v !== 'skippedEdited');
    const force = (ids) => fig(`${planArgs} --force ${ids.join(' --force ')}`);
    const nbNote = (kept.length ? `; ${kept.join(', ')} edited by hand in Figma and kept unchecked: leave it as it is, or rebuild from the HTML with ${force(kept)} then send (the edit is lost)` : '') +
      (nb.length ? `; ${nb.join(', ')} not built in Figma (no readback): send again with ${sendCmd}` : '');
    const edNote = ed.length ? `; ${ed.join(', ')} edited by hand in Figma: approve keeps the edit, or rebuild from the HTML with ${force(ed)} then send (the edit is lost)` : '';
    let rbNote = goneNote;
    if (rb.state === 'bad') rbNote = `; ${rb.file} cannot be read (${rb.error}): choose again on the approve page`;
    else if (rb.state === 'older') rbNote = `; ${olderText()}: choose again on the approve page`;
    else if (rbList.length) { rbStep(); return { steps, next }; }
    step('figma-approve', false, `${plural(fg.failing, 'screen fails', 'screens fail')} on Figma${ed.length + kept.length ? ` (${ed.length + kept.length} edited by hand)` : ''}`, fg.approvable ? tool('approve.mjs', `${proj} --figma`) : null,
      (fg.approvable ? `review ${plural(fg.approvable, 'finding', 'findings')} of the Figma check, Submit, then check again` : `nothing to approve; see ${join(FD, 'report.html')}`) + edNote + nbNote + rbNote);
    return { steps, next };
  }
  // fix round 1: an older choice is named even when every screen passes (not acted on: nothing fails any more)
  step('figma-approve', true, `${fg.total}/${plural(fg.total, 'screen', 'screens')} pass on Figma${rb.state === 'older' ? `; ${olderText()}: not acted on` : ''}`);

  // plan 6: export, only offered when export.mjs would not refuse
  let block = null;
  if (!ctx.ledger) block = { why: `no ID ledger at ${idsDir}` };
  else {
    try { block = blocker({ ...ctx, cmd: (t, extra = '') => tool(t, `${proj}${extra ? ` ${extra}` : ''}`) }); } catch (e) { block = { why: e.message }; }
  }
  if (block) { step('export', false, `not ready: ${block.why}`, null, `export would refuse: ${block.why}`); return { steps, next }; }
  const dd = join(FD, 'export', 'design-data.json');
  // plan 11: export also reads tokens.json (export/tokens.json, ds.hash) and the allowlist (node tol)
  const inputs2 = [join(FD, 'state.json'), ...filesIn(idsDir, /\.json$/), ...filesIn(FD, /^(hand-.+\.json|shot-.+\.png)$/),
    ...(ctx.dsDir ? [join(ctx.dsDir, 'tokens.json')] : []), ...(p.allowlist && existsSync(p.allowlist) ? [p.allowlist] : [])];
  const fresh2 = existsSync(dd) && mtime(dd) >= Math.max(...inputs2.map(mtime));
  step('export', fresh2, fresh2 ? `${dd} (${new Date(mtime(dd)).toLocaleString()})` : existsSync(dd) ? 'out of date' : 'not exported yet',
    tool('export.mjs', proj), 'write design-data.json and the numbered screen images (the images need Playwright)');
  return { steps, next };
}

const USAGE = 'usage: node core/next.mjs --project <vd-project.json>';

export function main(argv, { log = (s) => process.stdout.write(`${s}\n`), cwd = process.cwd() } = {}) {
  let o;
  try { o = parseArgs({ args: argv, options: { project: { type: 'string' } }, strict: true }).values; } catch (e) { log(`${e.message}\n${USAGE}`); return 2; }
  if (!o.project) { log(USAGE); return 2; }
  let p;
  try { p = readProject(resolve(cwd, o.project)); } catch (e) { log(e.message); return 2; }
  const { steps, next } = nextSteps(p);
  // stdout <= 15 lines: the steps done before the last two are named on one line
  const done = steps.filter((s) => s.done);
  const head = done.length > 3 ? done.slice(0, -2) : [];
  if (head.length) log(`[x] ${head.map((s) => s.id).join(', ')}`);
  for (const s of steps) if (!head.includes(s)) log(`${s.done ? '[x]' : '[ ]'} ${s.id}: ${s.note}`);
  // what the steps cost so far, from the runs logs (runs.mjs); nothing when nothing was logged
  const cost = costLine(costSummary(projectRuns(p)));
  if (cost) log(`${cost}\n  per step: node ${q(join(HERE, 'runs.mjs'))} --project ${q(p.path)}`);
  if (!next) { log('\nall done'); return 0; }
  log(`\nnext (${next.id}): ${next.why}`);
  if (next.cmd) log(`  ${next.cmd}`);
  if (next.cmd && /ds\.mjs|figma\.mjs"? check|export\.mjs/.test(next.cmd)) {
    try { findPlaywright(); } catch { log('  (Playwright not found: run once on this machine `npx playwright install chromium`; do not add Playwright to the project)'); }
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exit(main(process.argv.slice(2)));
