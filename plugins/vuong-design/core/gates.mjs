// The gates between the steps that more than one command checks (next.mjs and figma.mjs plan), in one place so the
// two never disagree. Pure but for file reads; no browser, no model.
//
// openQuestions(dsDir) -> number of questions in <ds>/questions.json not answered yet (answer.mjs, then ds again)
// failingScreens(dsDir) -> number of screens in <ds>/report.json that do not pass (approve.mjs, then ds again)
// cmpState(dsDir, declPath?, rulesPath?) -> { state: 'none' | 'stale' | 'fresh', why }: is <ds>/components.json
//   (cmp.mjs) there and newer than the ds report, the declarations file and the rules file (states rules)? A ds run
//   after cmp makes it stale: the component batches would be built from screens that no longer exist in that form.
// readRebuild(figmaDir) -> { state, file, screens, components, at, json?, error?, reportError? } (plan 8: <figma out>/figma/rebuild.json, the
//   rebuild chosen on the Figma approve page). state: 'none' (no file) | 'bad' (unreadable, error) | 'used' (figma.mjs plan
//   set "used") | 'older' (no "used", and the choice no longer answers the last check: not acted on) | 'pending' (act
//   on it). approve.mjs, next.mjs and plan all read the file through this one function. 'older' (Task 6b): approve.mjs
//   records in "report" the report the choice was made on (reportStamp). While report.json is still that report the
//   choice is pending; once a check wrote another one, it stays pending while a screen it names still fails there (a
//   check run before the rebuild, e.g. after the keeps of the same Submit, measures the same unrebuilt screens) and is
//   'older' when none does (rebuilt, sent and checked, or fixed by hand since); a choice of components only, when no
//   screen fails. A file without "report" (before Task 6b) keeps the old rule: older when its mtime is before report.json's.
//   A report.json that cannot be read never makes it older: pending, with reportError "report.json unreadable: <why>".
// reportStamp(dir) -> the "generated" time of <dir>/report.json (its mtime when it has none), null when there is none.
// statesDecision(dsDir, rulesPath) -> see below.
// rulesDsKey(rulesPath) -> hash of the rules file without its `states` section (ds.mjs records it in report.json
//   args.rulesKey): approving the states rules changes the file but not what ds read, so ds need not run again.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { entryAllows, stageOf } from './pipeline.mjs';

const mtime = (p) => (p && existsSync(p) ? statSync(p).mtimeMs : 0);
const readJson = (p) => { try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return null; } };

export const isOpenQuestion = (x) => x.answered === undefined && !x.resolved;

export function openQuestions(dsDir) {
  const q = readJson(join(dsDir, 'questions.json'));
  return Array.isArray(q) ? q.filter(isOpenQuestion).length : 0;
}

export function failingScreens(dsDir) {
  const r = readJson(join(dsDir, 'report.json'));
  return r && Array.isArray(r.screens) ? r.screens.filter((s) => !(s.summary && s.summary.pass)).length : 0;
}

// statesDecision(dsDir, rulesPath) -> { open, total, low, comps }: proposed states (cmp.mjs states.json) whose rules
// the user has not decided yet (rules file states.approved neither true nor false). R101: next.mjs stops there.
// statesKey(dsDir): the set of states the HTML does not have (proposed or missing: a rule switched off only moves a
// state between the two), hashed: a decision recorded with another key was made on another set and is asked again
export function statesKey(dsDir) {
  const st = readJson(join(dsDir, 'states.json'));
  const keys = st && Array.isArray(st.components) ? st.components.flatMap((c) => (c.states || []).filter((x) => x.source !== 'html').map((x) => `${c.name}:${x.state}`)).sort() : [];
  return createHash('sha1').update(keys.join('\n')).digest('hex').slice(0, 16);
}

export function statesDecision(dsDir, rulesPath) {
  const st = readJson(join(dsDir, 'states.json'));
  const ps = st && Array.isArray(st.components) ? st.components.flatMap((c) => (c.proposed || []).map((p) => ({ c: c.name, p }))) : [];
  const r = rulesPath ? readJson(rulesPath) : null;
  const decided = !!(r && r.states && (r.states.approved === true || r.states.approved === false)) &&
    !(typeof r.states.decided === 'string' && r.states.decided !== statesKey(dsDir));
  return { open: ps.length > 0 && !decided, total: ps.length, low: ps.filter((x) => x.p.contrast && x.p.contrast.ok === false).length,
    comps: [...new Set(ps.map((x) => x.c))], kinds: new Set(ps.map((x) => `${x.c}\0${x.p.state}`)).size, approved: !!(r && r.states && r.states.approved === true) };
}

export function cmpState(dsDir, declPath, rulesPath) {
  const cj = join(dsDir, 'components.json');
  if (!existsSync(cj)) return { state: 'none', why: 'components.json not built yet' };
  const t = mtime(cj);
  if (t < mtime(join(dsDir, 'report.json'))) return { state: 'stale', why: 'components.json is older than the ds report (ds ran again after cmp)' };
  if (declPath && t < mtime(declPath)) return { state: 'stale', why: 'components.json is older than the components file' };
  if (rulesPath && t < mtime(rulesPath)) return { state: 'stale', why: 'components.json is older than the rules file (answers or states rules changed)' };
  return { state: 'fresh', why: 'components.json is up to date' };
}

export function rulesDsKey(rulesPath) {
  const r = rulesPath ? readJson(rulesPath) : null;
  if (!r || typeof r !== 'object') return null;
  const { states, ...rest } = r;
  return createHash('sha1').update(JSON.stringify(rest)).digest('hex').slice(0, 16);
}

// allowlistSameForDs(rep, allowlistPath) (R101): an allowlist changed after the ds run (approvals of the Figma check)
// cannot change that run's verdict when every screen passed and every finding the run allowed is still covered by an
// approved ds entry (R102: of the ds stage, and its magnitude still covers the finding: a figma check approval of the
// same node made from another measurement does not): an added entry can only allow an open finding, and there is none.
// Then ds need not run again.
export function allowlistSameForDs(rep, allowlistPath) {
  if (!rep || !Array.isArray(rep.screens) || rep.screens.some((s) => !(s.summary && s.summary.pass))) return false;
  const al = readJson(allowlistPath);
  const list = Array.isArray(al) ? al : al && Array.isArray(al.allowlist) ? al.allowlist : null;
  if (!list) return false;
  const ds = list.filter((e) => e && e.approved === true && stageOf(e) === 'ds');
  return rep.screens.every((s) => {
    const a = (s.gate && s.gate.allowed) || {};
    return [['root', a.roots], ['approval', a.approvals], ['crop', a.crops], ['edited', a.edited]].every(([k, xs]) => (xs || []).every((x) =>
      ds.some((e) => e.file === s.summary.file && e.screen === s.summary.screen && e.kind === k && e.node === x.id && e.width === x.width && entryAllows(e, x))));
  });
}

export function readRebuild(dir) {
  const file = join(dir, 'rebuild.json'), rep = join(dir, 'report.json');
  if (!existsSync(file)) return { state: 'none', file, screens: [], components: [] };
  let j;
  try { j = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { return { state: 'bad', file, screens: [], components: [], error: e.message }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { state: 'bad', file, screens: [], components: [], error: 'not a JSON object' };
  const list = (a) => (Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []);
  const r = { file, screens: list(j.screens), components: list(j.components), at: typeof j.at === 'string' ? j.at : null, json: j };
  if (j.used) return { ...r, state: 'used' };
  if (!existsSync(rep)) return { ...r, state: 'pending' };
  if (j.report === undefined) return { ...r, state: statSync(file).mtimeMs < statSync(rep).mtimeMs ? 'older' : 'pending' };
  if (j.report === reportStamp(dir)) return { ...r, state: 'pending' };
  let now;
  try { now = JSON.parse(readFileSync(rep, 'utf8')); } catch (e) { return { ...r, state: 'pending', reportError: `report.json unreadable: ${e.message}` }; }
  const failing = (now && Array.isArray(now.screens) ? now.screens : []).filter((s) => s && s.summary && !s.summary.pass).map((s) => s.summary.screen);
  const still = r.screens.length ? r.screens.some((s) => failing.includes(s)) : failing.length > 0;
  return { ...r, state: still ? 'pending' : 'older' };
}

export function reportStamp(dir) {
  const rep = join(dir, 'report.json');
  if (!existsSync(rep)) return null;
  const j = readJson(rep);
  return j && typeof j.generated === 'string' ? j.generated : statSync(rep).mtimeMs;
}
