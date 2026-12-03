// R91: the project file and next.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readFileSync, rmSync, readdirSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { readProject, projectDefaults, ProjectError, sourceKind, courierState, courierBusy } from '../core/project-file.mjs';
import { parseCli } from '../core/layout.mjs';
import { main as approveMain, startApproveServer } from '../core/approve.mjs';
import { main as answerMain } from '../core/answer.mjs';
import { nextSteps, idsTodo, main as nextMain } from '../core/next.mjs';
import { rulesDsKey, readRebuild } from '../core/gates.mjs';
import { main as idsMain } from '../core/ids.mjs';
import { approve, approveComponents, readLedger, writeLedger } from '../core/ids-ledger.mjs';
import { applyIdsAnswers, saveIdsLedger } from '../core/ids-page.mjs';
import { main as figma } from '../core/figma.mjs';
import { main as exportMain, handWaiting } from '../core/export.mjs';
import { SetupError } from '../core/browser.mjs';
import { makeFakeFigma } from './fake-figma.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'vd-project-'));
const put = (dir, name, body) => { const p = join(dir, name); writeFileSync(p, typeof body === 'string' ? body : JSON.stringify(body)); return p; };
const age = (p, s) => utimesSync(p, s, s); // seconds since the epoch: a smaller number is older

test('readProject resolves paths against its folder and refuses unknown keys, bad types and a wrong version', () => {
  const d = tmp();
  const path = put(d, 'vd-project.json', { version: 1, about: 'x', html: 'ui/screens.html', root: '.screen', widen: '.phone', out: 'build/ds', rules: 'vd-rules.json', viewport: 390, webFonts: false, figma: { out: 'build/fig', file: 'My file' } });
  const p = readProject(path);
  assert.equal(p.html, join(d, 'ui', 'screens.html'));
  assert.equal(p.out, join(d, 'build', 'ds'));
  assert.equal(p.root, '.screen');
  assert.equal(p.figma.out, join(d, 'build', 'fig'));
  assert.equal(p.figma.file, 'My file');
  assert.equal(readProject(put(d, 'r.json', { version: 1, html: 'a', figma: { out: 'f', route: 'courier' } })).figma.route, 'courier');
  for (const bad of [{ version: 1, html: 'a', figma: { route: 'mcp' } }, { version: 2, html: 'a' }, { version: 1 }, { version: 1, html: 'a', rools: 'x' }, { version: 1, html: 'a', viewport: '390' }, { version: 1, html: 'a', figma: { outt: 'x' } }, { version: 1, html: '' }]) {
    assert.throws(() => readProject(put(d, 'bad.json', bad)), ProjectError, JSON.stringify(bad));
  }
  assert.throws(() => readProject(join(d, 'none.json')), /not found/);
});

test('projectDefaults: the command line wins; a rules / allowlist file that does not exist is left out unless the command creates it', () => {
  const d = tmp();
  put(d, 'vd-rules.json', { version: 1, answers: {} });
  const p = readProject(put(d, 'p.json', { version: 1, html: 'a.html', out: 'o', root: '.s', rules: 'vd-rules.json', allowlist: 'vd-allowlist.json', viewport: 390, webFonts: false }));
  assert.deepEqual(projectDefaults(p, { root: '.mine' }, ['html', 'root', 'out', 'rules', 'allowlist', 'viewport', 'no-webfonts']),
    { html: join(d, 'a.html'), out: join(d, 'o'), rules: join(d, 'vd-rules.json'), viewport: '390', 'no-webfonts': true });
  assert.deepEqual(projectDefaults(p, {}, ['out', 'allowlist'], { create: ['allowlist'] }), { out: join(d, 'o'), allowlist: join(d, 'vd-allowlist.json') });
});

test('layout / ds CLI: --project fills the options, flags override it, --corpus with it is refused', () => {
  const d = tmp();
  const path = put(d, 'p.json', { version: 1, html: 'a.html', out: 'o', root: '.s', widen: '.w' });
  const o = parseCli(['--project', path, '--widen', '.other']);
  assert.equal(o.html, join(d, 'a.html'));
  assert.equal(o.out, join(d, 'o'));
  assert.equal(o.root, '.s');
  assert.equal(o.widen, '.other');
  const ds = parseCli(['--project', path], process.env, { options: { rules: { type: 'string' }, names: { type: 'string' } } });
  assert.equal(ds.rules, undefined, 'no rules file yet');
  assert.throws(() => parseCli(['--project', path, '--corpus', 'c.json']), /either --project or --corpus/);
  assert.throws(() => parseCli(['--project', join(d, 'none.json')]), /not found/);
});

test('answer / approve: --project gives the output folder and the rules / allowlist file (created on the first submit)', async () => {
  const d = tmp();
  const out = join(d, 'o');
  mkdirSync(out);
  put(out, 'report.html', '<p>r</p>');
  put(out, 'report.json', { screens: [] });
  put(out, 'design-system.html', '<p>ds</p>');
  put(out, 'questions.json', []);
  const path = put(d, 'p.json', { version: 1, html: 'a.html', out: 'o', rules: 'vd-rules.json', allowlist: 'vd-allowlist.json' });
  const logs = [];
  const a = await approveMain(['--project', path, '--no-open'], { log: (s) => logs.push(s) });
  try { assert.equal(a.code, 0, logs.join('\n')); assert.match(logs.join('\n'), /vd-allowlist\.json \(created on the first submit\)/); } finally { await a.close(); }
  const r = await answerMain(['--project', path, '--no-open'], { log: (s) => logs.push(s) });
  try { assert.equal(r.code, 0, logs.join('\n')); assert.match(logs.join('\n'), /answers go into .*vd-rules\.json/); } finally { await r.close(); }
  assert.equal((await approveMain(['--project', path, '--figma', '--no-open'], { log: (s) => logs.push(s) })).code, 2, 'no figma out in the project');
  // --figma serves the check figma.mjs wrote into <figma.out>/figma/
  const fd = join(d, 'fig', 'figma');
  mkdirSync(fd, { recursive: true });
  put(fd, 'report.html', '<p>figma check</p>');
  put(fd, 'report.json', { screens: [] });
  const fpath = put(d, 'pf.json', { version: 1, html: 'a.html', out: 'o', allowlist: 'vd-allowlist.json', figma: { out: 'fig' } });
  const f = await approveMain(['--project', fpath, '--figma', '--no-open'], { log: (s) => logs.push(s) });
  try { assert.equal(f.code, 0, logs.join('\n')); } finally { await f.close(); } // exit 0: report.html was found in fig/figma
});

// a project folder at a given stage
function stage() {
  const d = tmp();
  const out = join(d, 'ds');
  const p = { version: 1, html: 'ui.html', out: 'ds', rules: 'vd-rules.json', allowlist: 'vd-allowlist.json', figma: { out: 'fig', file: 'Design' } };
  const path = put(d, 'p.json', p);
  const html = put(d, 'ui.html', '<p>ui</p>');
  age(html, 1000);
  return { d, out, path, html, project: () => readProject(path) };
}
const screen = (pass, extra = {}) => ({ summary: { file: 'ui.html', screen: 's0', pass }, gate: { pass, open: { roots: [], approvals: [], crops: [], cropsLinked: [] } }, report: { data: [], unchecked: [] }, allowlistDraft: [], ...extra });
function ds(out, screens, questions = [], t = 2000) {
  mkdirSync(out, { recursive: true });
  for (const [f, b] of [['report.json', { screens }], ['design-system.html', '<p>ds</p>'], ['questions.json', questions], ['ir.json', { screens: [] }]]) age(put(out, f, b), t);
  // plan 6: the ID ledger of a tree without screens (only _components.json), so the ids step is done
  writeLedger(join(out, '..', 'ids'), { screens: {}, components: { v: 1, components: [], pending: [] } });
}
const IDS_DIR = '../../ids'; // state.json idsDir: <project>/ids seen from <project>/fig/figma

test('next: html, ds, a changed input, open questions, findings to approve and a plugin bug, in that order', () => {
  const s = stage();
  assert.equal(nextSteps(readProject(put(s.d, 'q.json', { version: 1, html: 'missing.html' }))).next.id, 'html');
  let n = nextSteps(s.project()).next;
  assert.equal(n.id, 'ds');
  assert.match(n.cmd, /ds\.mjs" --project|ds\.mjs --project/);
  ds(s.out, [screen(true)], [{ key: 'k', options: [1, 2] }]);
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'questions');
  assert.match(n.cmd, /answer\.mjs/);
  age(put(s.d, 'vd-rules.json', { version: 1, answers: { k: 1 } }), 3000);
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'ds');
  assert.match(n.why, /the rules changed/);
  const crop = { file: 'ui.html', screen: 's0', node: 'n.1', width: 'A', kind: 'crop', ratio: 0.2, peak: 40 };
  ds(s.out, [screen(false, { allowlistDraft: [crop] })], [{ key: 'k', options: [1, 2], answered: 1 }], 4000);
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'approve');
  assert.match(n.cmd, /approve\.mjs/);
  const norm = { id: 'n.2', width: 'A', layer: 'norm' };
  const bug = screen(false, { allowlistDraft: [{ ...crop, kind: 'root', node: 'n.2' }] });
  bug.gate.open.roots = [norm];
  ds(s.out, [bug], [], 4000);
  n = nextSteps(s.project()).next;
  assert.equal(n.cmd, null);
  assert.match(n.why, /1 layout error the plugin cannot explain/);
});

test('next: the Figma steps follow once every screen passes: plan, send, shots, check, approve, done', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  const F = join(s.d, 'fig', 'figma'); // figma.mjs writes into <figma.out>/figma/
  assert.equal(nextSteps(s.project()).next.id, 'components', 'no components step skipped on the way to Figma');
  age(put(s.out, 'components.json', { components: [] }), 2500);
  assert.equal(nextSteps(s.project()).next.id, 'figma-plan');
  mkdirSync(F, { recursive: true });
  const state = (batch, t) => age(put(F, 'state.json', { idsDir: IDS_DIR, batches: { 'batch-01': { status: batch } }, screens: { s0: { status: batch === 'done' ? 'done' : 'pending' } } }), t);
  state('pending', 3000);
  let n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-send');
  assert.match(n.cmd, /serve --out .* --file Design --send pending --shots/);
  // the courier route plans bigger batches: a plan of 50 KB batches is made again with --batch-kb 400, and kept after
  const cp = readProject(put(s.d, 'pc.json', { version: 1, html: 'ui.html', out: 'ds', rules: 'vd-rules.json', allowlist: 'vd-allowlist.json', figma: { out: 'fig', file: 'Design', route: 'courier' } }));
  n = nextSteps(cp).next;
  assert.equal(n.id, 'figma-plan');
  assert.match(JSON.stringify(nextSteps(cp).steps), /50 KB batches, the courier route takes 400 KB/);
  assert.match(n.cmd, / --batch-kb 400/);
  age(put(F, 'state.json', { idsDir: IDS_DIR, batchKb: 400, batches: { 'batch-01': { status: 'pending' } }, screens: { s0: { status: 'pending' } } }), 3000);
  assert.equal(nextSteps(cp).next.id, 'figma-send');
  assert.equal(nextSteps(s.project()).next.id, 'figma-plan', 'and back to the bridge: 50 KB again');
  state('pending', 3000);
  state('done', 3000);
  assert.equal(nextSteps(s.project()).next.id, 'figma-shots');
  age(put(F, 'shot-s0.png', 'png'), 3100);
  assert.equal(nextSteps(s.project()).next.id, 'figma-check');
  age(put(F, 'report.json', { screens: [screen(false, { allowlistDraft: [{ kind: 'crop', node: 'n.1', width: 'A' }] })] }), 3200);
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-approve');
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  age(put(F, 'report.json', { screens: [screen(true)] }), 3200);
  // plan 6: then the export (nothing blocks it on a tree without screens)
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'export');
  assert.match(n.cmd, /export\.mjs"? --project/);
  mkdirSync(join(F, 'export'));
  put(F, 'export/design-data.json', '{}');
  assert.equal(nextSteps(s.project()).next, null);
  const logs = [];
  assert.equal(nextMain(['--project', s.path], { log: (x) => logs.push(x) }), 0);
  assert.match(logs.join('\n'), /all done/);
  assert.ok(logs.length <= 15, logs.join('\n'));
  assert.match(logs[0], /^\[x\] html, ds, questions, approve, components, states, ids, figma-plan, figma-send, figma-ids, figma-shots, figma-scan, figma-check$/);
  // the design system runs again: the components first, then plan again
  ds(s.out, [screen(true)], [], 5000);
  assert.equal(nextSteps(s.project()).next.id, 'components');
  age(put(s.out, 'components.json', { components: [] }), 5100);
  assert.equal(nextSteps(s.project()).next.id, 'figma-plan');
});

test('next: the components step is always there; a project without the key stops at it, false skips it', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  // no "components" key, nothing built: stop before Figma, cmp.mjs is the command
  let n = nextSteps(s.project()).next;
  assert.equal(n.id, 'components');
  assert.match(n.cmd, /cmp\.mjs/);
  assert.match(n.why, /plain layers/);
  // built without a declarations file: Figma goes on, the note says how to declare
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const st = nextSteps(s.project());
  assert.equal(st.next.id, 'figma-plan');
  assert.match(st.steps.find((x) => x.id === 'components').note, /no "components" in the project.*answer\.mjs .*--components/);
  // declared but the file is missing: stop, the components are chosen on the page (R108)
  const decl = { version: 1, html: 'ui.html', out: 'ds', figma: { out: 'fig' }, components: 'vd-components.json' };
  n = nextSteps(readProject(put(s.d, 'p2.json', decl))).next;
  assert.equal(n.id, 'components');
  assert.match(n.cmd, /answer\.mjs .*--components$/);
  assert.match(n.why, /choose on the page/);
  // declared and the file is newer than components.json: out of date
  age(put(s.d, 'vd-components.json', { version: 1, classes: {} }), 2600);
  n = nextSteps(readProject(join(s.d, 'p2.json'))).next;
  assert.equal(n.id, 'components');
  assert.match(n.why, /older than the components file/);
  age(put(s.out, 'components.json', { components: [] }), 2700);
  assert.equal(nextSteps(readProject(join(s.d, 'p2.json'))).next.id, 'figma-plan');
  // "components": false: no stop, the plan is made with --no-components
  const off = readProject(put(s.d, 'p3.json', { ...decl, components: false }));
  assert.equal(off.components, false);
  age(join(s.out, 'components.json'), 1); // even a stale one is not asked for
  n = nextSteps(off).next;
  assert.equal(n.id, 'figma-plan');
  assert.match(n.cmd, / --no-components/);
  assert.throws(() => readProject(put(s.d, 'bad.json', { version: 1, html: 'a', components: true })), /non-empty string or false/);
});

test('next (R101): a screen edited by hand in Figma names both ways out: approve keeps it, plan --force rebuilds it', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const F = join(s.d, 'fig', 'figma');
  mkdirSync(F, { recursive: true });
  age(put(F, 'state.json', { idsDir: IDS_DIR, batches: { 'batch-01': { status: 'done' } }, screens: { s0: { status: 'skippedEdited' } } }), 3000);
  const ed = screen(false, { allowlistDraft: [{ kind: 'edited', node: 'n', width: 'A' }] });
  ed.summary.edited = 'open';
  age(put(F, 'report.json', { screens: [ed] }), 3200);
  const n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-approve');
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  assert.match(n.why, /s0 edited by hand in Figma: approve keeps the edit, or rebuild from the HTML with .*plan .* --force s0/);
});

// a Figma report that fails on s0 (screens s0 and s1 in state.json), rebuild.json written at `t` (report.json is at 3200)
function rebuildStage(rb, t = 3300, extra = {}) {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: extra.components || [] }), 2500);
  const F = join(s.d, 'fig', 'figma');
  mkdirSync(F, { recursive: true });
  age(put(F, 'state.json', { idsDir: IDS_DIR, batches: { 'batch-01': { status: 'done' } }, screens: { s0: { status: 'skippedEdited' }, s1: { status: 'skippedEdited' } } }), 3000);
  age(put(F, 'report.json', { screens: [screen(false, { allowlistDraft: [{ kind: 'edited', node: 'n', width: 'A' }] })] }), 3200);
  if (rb !== undefined) {
    const f = join(F, 'rebuild.json');
    if (typeof rb === 'string') writeFileSync(f, rb); else put(F, 'rebuild.json', rb);
    age(f, t);
  }
  return { s, F, next: () => nextSteps(s.project()).next };
}
const RB = { v: 1, screens: ['s0'], components: [], at: '2026-12-01T03:00:00.000Z' };

test('next (figma): a rebuild chosen on the approve page prints plan --force for those screens; a later check or a used file does not', async () => {
  // chosen after the check: plan --force, no approve
  let h = rebuildStage(RB);
  let n = h.next();
  assert.equal(n.id, 'figma-approve');
  assert.match(n.cmd, /figma\.mjs" plan |figma\.mjs plan /);
  assert.match(n.cmd, / --force s0$/);
  assert.doesNotMatch(n.cmd, /approve\.mjs/);
  assert.match(n.why, /rebuild s0 from the HTML as chosen .*ID page asks about the official IDs of nodes added by hand/);
  // a component too; an unused file naming two screens prints both
  h = rebuildStage({ ...RB, screens: ['s0', 's1'], components: ['row'] }, 3300, { components: [{ name: 'row' }] });
  await idsMain(['--project', h.s.path], { log() {}, err() {} });
  const L = readLedger(join(h.s.d, 'ids')); // a component with no node in the (empty) ir, official: nothing waits on it
  for (const c of L.components.components) c.status = 'official';
  writeLedger(join(h.s.d, 'ids'), L);
  const nn = h.next(); assert.match(nn.cmd, / --force s0 --force s1 --force cmp:row$/, `${nn.id} ${nn.why}`);
  // used: approve as before
  h = rebuildStage({ ...RB, used: '2026-12-01T04:00:00.000Z' });
  n = h.next();
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  assert.doesNotMatch(n.why, /rebuild/);
  // no file: approve as before
  assert.match(rebuildStage().next().cmd, /approve\.mjs/);
});

test('next (figma): a rebuild older than the last check is never dropped silently: the line says choose again', () => {
  const n = rebuildStage(RB, 3100).next();
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  assert.match(n.why, /the rebuild chosen on 2026-12-01 for s0 is older than the last check: choose again on the approve page/);
});

test('next (figma): screens of rebuild.json that no longer exist are named and never go to --force', () => {
  let n = rebuildStage({ ...RB, screens: ['s0', 'gone9'], components: ['old'] }).next();
  assert.match(n.cmd, / --force s0$/);
  assert.doesNotMatch(n.cmd, /gone9|cmp:old/);
  assert.match(n.why, /rebuild\.json also names gone9, cmp:old: no such screen or component any more \(ignored\)/);
  // nothing left: approve as before, with the note
  n = rebuildStage({ ...RB, screens: ['gone9'] }).next();
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  assert.match(n.why, /also names gone9: no such screen/);
});

test('next (figma): a rebuild.json that cannot be read is reported, not a crash', () => {
  const h = rebuildStage('{ not json');
  const n = h.next();
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  assert.ok(n.why.includes(`${join(h.F, 'rebuild.json')} cannot be read`), n.why);
  assert.match(n.why, /choose again on the approve page/);
  assert.match(rebuildStage('[1]').next().why, /cannot be read \(not a JSON object\)/);
});

// Task 6b (real run): Keep on one screen and Rebuild on another in one Submit saves the allowlist (the check is out of
// date) and writes rebuild.json; the rebuild comes first, and a check run anyway does not turn it into "choose again"
test('next (figma): a rebuild chosen with a keep is planned before the check runs again, and a later check keeps it pending', async () => {
  const h = rebuildStage();
  const fpr = { tag: 'div', cls: 'card', kids: 2, sibs: 3 };
  const ed = screen(false, { allowlistDraft: [{ file: 'ui.html', screen: 's0', node: 'n', width: 'A', kind: 'edited', fingerprint: fpr, reason: '', approved: false }] });
  ed.summary.edited = 'open';
  const crop = { file: 'ui.html', screen: 's1', node: 'n.1', width: 'A', kind: 'crop', ratio: 0.2, peak: 48, fingerprint: fpr, reason: '', approved: false };
  const s1 = { ...screen(false, { allowlistDraft: [crop] }), summary: { file: 'ui.html', screen: 's1', pass: false } };
  // a figma.mjs check report: every screen has "figma" (approve.mjs refuses a rebuild on a ds report)
  ed.figma = { status: 'done' }; s1.figma = { status: 'done' };
  age(put(h.F, 'report.json', { generated: '2026-12-01T02:00:00.000Z', screens: [ed, s1] }), 3200);
  const p = h.s.project();
  const srv = await startApproveServer({ dir: h.F, allowlistPath: p.allowlist, project: p });
  let reply;
  try {
    const r = await fetch(new URL('approve', srv.url), { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: [{ file: 'ui.html', screen: 's1', kind: 'crop', node: 'n.1', width: 'A' }], rebuild: { screens: ['s0'], components: [] } }) });
    reply = await r.json();
    assert.equal(r.status, 200, JSON.stringify(reply));
  } finally { await srv.close(); }
  assert.equal(reply.saved, 1);
  // the allowlist is newer than report.json (the check is out of date), yet the rebuild comes first
  let n = h.next();
  assert.equal(n.id, 'figma-approve', `${n.id} ${n.why}`);
  assert.match(n.cmd, /figma\.mjs"? plan .* --force s0$/);
  assert.deepEqual(reply.next, n, 'the reply of the Submit names the same step');
  const st = nextSteps(p).steps.find((x) => x.id === 'figma-check');
  assert.equal(st.done, false);
  assert.match(st.note, /out of date/);
  // the check run anyway: report.json newer than rebuild.json, s1 now passes (kept), s0 still fails (not rebuilt)
  age(put(h.F, 'report.json', { generated: '2026-12-01T05:00:00.000Z', screens: [ed, { ...s1, summary: { ...s1.summary, pass: true }, gate: { ...s1.gate, pass: true } }] }), Date.now() / 1000 + 100);
  n = h.next();
  assert.equal(n.id, 'figma-approve', `${n.id} ${n.why}`);
  assert.match(n.cmd, / --force s0$/);
  assert.doesNotMatch(n.why, /choose again/);
  // fix round 1: the user changes their mind: Keep on s0 with "Cancel the rebuild of s0" (dropRebuild)
  const srv2 = await startApproveServer({ dir: h.F, allowlistPath: p.allowlist, project: p });
  try {
    const r = await fetch(new URL('approve', srv2.url), { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ approve: [{ file: 'ui.html', screen: 's0', kind: 'edited', node: 'n', width: 'A' }], dropRebuild: ['s0'] }) });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.deepEqual(j.cancelled, ['s0']);
  } finally { await srv2.close(); }
  n = h.next();
  assert.doesNotMatch(n.cmd || '', /--force/, `${n.id} ${n.cmd}`);
  assert.doesNotMatch(n.why, /rebuild chosen|choose again/, n.why);
  assert.ok(!existsSync(join(h.F, 'rebuild.json')), 'nothing left to rebuild: the file is gone');
});

test('next (figma): a rebuild chosen on an earlier check whose screens no longer fail is older: choose again', () => {
  // chosen on report R1 (the key "report"); the last check R2 is another report where s0 passes and only s1 fails
  const h = rebuildStage({ ...RB, report: '2026-12-01T02:00:00.000Z' }, 3100);
  const s1 = { ...screen(false, { allowlistDraft: [{ kind: 'crop', node: 'n.1', width: 'A' }] }), summary: { file: 'ui.html', screen: 's1', pass: false } };
  age(put(h.F, 'report.json', { generated: '2026-12-01T05:00:00.000Z', screens: [screen(true), s1] }), 3200);
  const n = h.next();
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  assert.match(n.why, /the rebuild chosen on 2026-12-01 for s0 .*choose again on the approve page/);
  // the same report it was chosen on (key equal to "generated"), even though older by mtime: pending
  age(put(h.F, 'report.json', { generated: '2026-12-01T02:00:00.000Z', screens: [screen(false), s1] }), 3200);
  assert.match(h.next().cmd, / --force s0$/);
});

test('next (figma): a report.json that cannot be read keeps a rebuild pending and names the error', () => {
  const h = rebuildStage({ ...RB, report: '2026-12-01T02:00:00.000Z' });
  age(put(h.F, 'report.json', '{ broken'), 3200);
  const n = h.next();
  assert.equal(n.id, 'figma-approve', `${n.id} ${n.why}`);
  assert.match(n.cmd, / --force s0$/);
  assert.match(n.why, /report\.json unreadable: /);
  assert.doesNotMatch(n.why, /choose again/);
});

test('next (figma): a fresh check and a pending list of gone names only: approve with the note; an older components-only choice is named', async () => {
  let h = rebuildStage({ ...RB, screens: ['gone9'] });
  let r = nextSteps(h.s.project());
  assert.equal(r.steps.find((x) => x.id === 'figma-check').done, true, 'the check is fresh');
  assert.match(r.next.cmd, /approve\.mjs.* --figma/);
  assert.match(r.next.why, /rebuild\.json also names gone9: no such screen or component any more \(ignored\)/);
  // components only, chosen on another report; a screen still fails: pending (cmp:row)
  h = rebuildStage({ ...RB, screens: [], components: ['row'], report: '2026-12-01T02:00:00.000Z' }, 3300, { components: [{ name: 'row' }] });
  age(put(h.F, 'report.json', { generated: '2026-12-01T05:00:00.000Z', screens: [screen(false, { allowlistDraft: [{ kind: 'crop', node: 'n.1', width: 'A' }] })] }), 3200);
  assert.equal(readRebuild(h.F).state, 'pending');
  // no screen fails in that later report: older, and the passing approve step names it
  age(put(h.F, 'report.json', { generated: '2026-12-01T05:00:00.000Z', screens: [screen(true)] }), 3200);
  assert.equal(readRebuild(h.F).state, 'older');
  await idsMain(['--project', h.s.path], { log() {}, err() {} });
  const L = readLedger(join(h.s.d, 'ids')); // the component official: nothing waits on it
  for (const c of L.components.components) c.status = 'official';
  writeLedger(join(h.s.d, 'ids'), L);
  r = nextSteps(h.s.project());
  const ap = r.steps.find((x) => x.id === 'figma-approve');
  assert.equal(ap.done, true);
  assert.match(ap.note, /the rebuild chosen on 2026-12-01 for cmp:row was made on an earlier check \(none of its screens fails in the last one\): not acted on/);
});

test('next: a Figma check entry with no readback (edited by hand and kept, or not built) has no gate and names its way out', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const F = join(s.d, 'fig', 'figma');
  mkdirSync(F, { recursive: true });
  age(put(F, 'state.json', { idsDir: IDS_DIR, batches: { 'batch-01': { status: 'done' } }, screens: { s0: { status: 'done' }, s1: { status: 'skippedEdited' }, s2: { status: 'failed' } } }), 3000);
  age(put(F, 'shot-s0.png', 'png'), 3100);
  // figma.mjs check writes these two without gate, report or allowlistDraft
  const nb = (id, status) => ({ summary: { file: 'ui.html', screen: id, pass: false, notBuilt: status }, notBuilt: true, figma: { status } });
  age(put(F, 'report.json', { screens: [screen(true), nb('s1', 'skippedEdited'), nb('s2', 'failed')] }), 3200);
  const n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-approve');
  assert.equal(n.cmd, null);
  assert.match(n.why, /s1 edited by hand in Figma and kept unchecked: leave it as it is, or rebuild from the HTML with .*plan .* --force s1/);
  assert.match(n.why, /s2 not built in Figma \(no readback\): send again with .*serve .*--send pending/);
});

test('next: "themes" in the project adds --theme to plan; a new or changed theme page asks for plan again', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const dark = put(s.d, 'dark.html', '<style>:root{--color-ink:#eee}</style>');
  age(dark, 2000);
  const p = readProject(put(s.d, 'pt.json', { version: 1, html: 'ui.html', out: 'ds', figma: { out: 'fig', file: 'Design' }, themes: { Dark: 'dark.html' } }));
  assert.equal(p.themes.Dark, dark);
  let n = nextSteps(p).next;
  assert.equal(n.id, 'figma-plan');
  assert.match(n.cmd, / --theme Dark=.*dark\.html/);
  const F = join(s.d, 'fig', 'figma');
  mkdirSync(F, { recursive: true });
  // planned before the project had the theme: plan again
  age(put(F, 'state.json', { idsDir: IDS_DIR, batches: { 'batch-01': { status: 'pending' } }, screens: { s0: { status: 'pending' } } }), 3000);
  n = nextSteps(p).next;
  assert.equal(n.id, 'figma-plan');
  assert.match(n.why, /variables batch goes again/);
  // planned with it: on to send; the theme page edited after the plan: plan again
  age(put(F, 'state.json', { idsDir: IDS_DIR, themes: { Dark: dark }, batches: { 'batch-01': { status: 'pending' } }, screens: { s0: { status: 'pending' } } }), 3000);
  assert.equal(nextSteps(p).next.id, 'figma-send');
  age(dark, 3500);
  assert.equal(nextSteps(p).next.id, 'figma-plan');
  assert.throws(() => readProject(put(s.d, 'bad-t.json', { version: 1, html: 'a', themes: ['dark.html'] })), /"themes" must be an object/);
});

test('next (R101): proposed states with no decision stop before Figma; approve or decline lets it go on, after cmp again', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  age(put(s.out, 'states.json', { approved: false, components: [{ name: 'btn', proposed: [{ state: 'pressed', contrast: { ok: false } }, { state: 'disabled' }] }] }), 2500);
  let n = nextSteps(s.project()).next;
  assert.equal(n.id, 'states');
  assert.match(n.cmd, /answer\.mjs.* --states/);
  assert.match(n.why, /2 proposed states \(2 variants\) on btn; 1 variant below WCAG contrast/);
  // approved in the rules file (newer than components.json): cmp again first, then Figma; ds is not asked again
  // when only the states section changed (report args.rulesKey = the rest of the file)
  const rp = put(s.d, 'vd-rules.json', { version: 1, answers: {} });
  const rep = JSON.parse(readFileSync(join(s.out, 'report.json'), 'utf8'));
  rep.args = { rulesKey: rulesDsKey(rp) };
  age(put(s.out, 'report.json', rep), 2000);
  age(put(s.d, 'vd-rules.json', { version: 1, answers: {}, states: { approved: true } }), 2600);
  assert.equal(nextSteps(s.project()).next.id, 'components');
  age(put(s.out, 'components.json', { components: [] }), 2700);
  const st = nextSteps(s.project());
  assert.equal(st.next.id, 'figma-plan');
  assert.match(st.steps.find((x) => x.id === 'states').note, /approved/);
  // declined counts as decided
  age(put(s.d, 'vd-rules.json', { version: 1, answers: {}, states: { approved: false } }), 2600);
  assert.match(nextSteps(s.project()).steps.find((x) => x.id === 'states').note, /not drawn/);
  // an answer changed too: ds again
  age(put(s.d, 'vd-rules.json', { version: 1, answers: { k: 1 }, states: { approved: false } }), 2600);
  assert.equal(nextSteps(s.project()).next.id, 'ds');
});

test('next (R101): approvals of the Figma check added to the allowlist do not ask for ds again when ds passed and its entries remain', () => {
  const s = stage();
  const used = { kind: 'approval', id: 'n.1', width: 'A', delta: [2.8, 0, 0.69, 0], why: [] };
  const sc = screen(true);
  sc.gate.allowed = { roots: [], approvals: [used], crops: [], cropsLinked: [] };
  ds(s.out, [sc]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const entry = { file: 'ui.html', screen: 's0', kind: 'approval', node: 'n.1', width: 'A', delta: [2.8, 0, 0.69, 0], why: [], approved: true };
  age(put(s.d, 'vd-allowlist.json', { allowlist: [entry, { ...entry, node: 'n.9' }] }), 3000);
  assert.equal(nextSteps(s.project()).next.id, 'figma-plan', 'an added entry: no ds');
  age(put(s.d, 'vd-allowlist.json', { allowlist: [{ ...entry, node: 'n.9' }] }), 3000);
  assert.equal(nextSteps(s.project()).next.id, 'ds', 'an entry ds used is gone: ds again');
  // R102: a figma check entry of the same node (stage figma, its own measurement) next to the ds one: no ds
  const fig = { ...entry, stage: 'figma', delta: [2.8, 0, -0.31, 0] };
  age(put(s.d, 'vd-allowlist.json', { allowlist: [entry, fig] }), 3000);
  assert.equal(nextSteps(s.project()).next.id, 'figma-plan', 'a figma entry kept beside the ds one: no ds');
  // the ds entry replaced by the figma measurement (what the shared key did before R102): ds would fail, so ds again
  age(put(s.d, 'vd-allowlist.json', { allowlist: [{ ...entry, delta: [2.8, 0, -0.31, 0] }] }), 3000);
  assert.equal(nextSteps(s.project()).next.id, 'ds', 'the ds entry no longer covers what ds measured: ds again');
  age(put(s.d, 'vd-allowlist.json', { allowlist: [fig] }), 3000);
  assert.equal(nextSteps(s.project()).next.id, 'ds', 'only a figma entry: ds does not honour it, ds again');
});

test('"ids" key: a path against the project folder; projectDefaults falls back to <project folder>/ids', () => {
  const d = tmp();
  const p = readProject(put(d, 'p.json', { version: 1, html: 'a.html', ids: 'led/ids' }));
  assert.equal(p.ids, join(d, 'led', 'ids'));
  assert.deepEqual(projectDefaults(p, {}, ['ids']), { ids: join(d, 'led', 'ids') });
  const q = readProject(put(d, 'q.json', { version: 1, html: 'a.html' }));
  assert.equal(q.ids, undefined);
  assert.deepEqual(projectDefaults(q, {}, ['ids']), { ids: join(d, 'ids') });
  assert.deepEqual(projectDefaults(q, { ids: 'x' }, ['ids']), {});
  assert.throws(() => readProject(put(d, 'r.json', { version: 1, html: 'a.html', ids: '' })), ProjectError);
});

// ---- plan 6: the ID steps (ids, figma-ids, figma-scan, export) ----
const quiet = { log: () => {}, err: () => {} };
const approveAll = (dir) => {
  const L = readLedger(dir);
  for (const k of Object.keys(L.screens)) L.screens[k] = approve(L.screens[k]);
  L.components = approveComponents(L.components);
  writeLedger(dir, L);
};

test('next (ids): after components: no ledger -> ids; proposed IDs -> answer.mjs --ids; approved -> figma plan with --ids; the HTML changed -> ids again', async () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  rmSync(join(s.out, 'ir.json'));
  rmSync(join(s.d, 'ids'), { recursive: true });
  // no ir.json (a ds output of an older plugin): ds again
  let n = nextSteps(s.project()).next;
  assert.equal(n.id, 'ids');
  assert.match(n.cmd, /ds\.mjs/);
  const ir = JSON.parse(readFileSync(new URL('./fixtures/ids-screen.json', import.meta.url), 'utf8'));
  age(put(s.out, 'ir.json', ir), 2000);
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'ids');
  assert.match(n.cmd, /ids\.mjs"? --project/);
  assert.match(nextSteps(s.project()).steps.find((x) => x.id === 'ids').note, /not run yet/);
  assert.equal(await idsMain(['--project', s.path], quiet), 0);
  const ids = join(s.d, 'ids');
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'ids');
  assert.match(n.cmd, /answer\.mjs"? --project .* --ids$/);
  assert.match(n.why, /ABC1002 \(\d+ proposed\)/);
  approveAll(ids);
  const st = nextSteps(s.project());
  assert.equal(st.next.id, 'figma-plan');
  assert.match(st.next.cmd, new RegExp(` --ids "?${ids.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.match(st.steps.find((x) => x.id === 'ids').note, /\d+ official IDs, 1 screen/);
  // running ids again changes nothing: still done (no mtime test: ids rewrites no unchanged byte)
  assert.equal(await idsMain(['--project', s.path], quiet), 0);
  assert.equal(nextSteps(s.project()).next.id, 'figma-plan');
  // a node inserted in the HTML: the ledger is out of date
  ir.screens[0].tree.kids.push({ id: `n.${ir.screens[0].tree.kids.length}`, kind: 'text', tag: 'p', cls: 'note', rA: [0, 20, 300, 20], paint: {}, tok: {}, runs: [{ t: 'A new note' }], kids: [] });
  age(put(s.out, 'ir.json', ir), 2000);
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'ids');
  assert.match(n.cmd, /ids\.mjs"? --project/);
  assert.match(n.why, /changed since/);
});

// a one-screen project built on the fake Figma (as test/export.test.mjs)
const BG = 'rgb(255, 255, 255)', INK = 'rgb(38, 51, 92)';
const Fr = (cls, o = {}, ...kids) => ({ t: 'F', cls, ...o, kids });
const Tx = (text, cls = 't') => ({ t: 'T', cls, text });
function srcNode(dd, id) {
  const sn = { id, t: dd.t, w: 80, h: 20, sz: ['HUG', 'HUG'] };
  if (dd.t === 'F') sn.lay = { d: dd.d || 'H', p: [4, 8, 4, 8], g: 4, pa: 'S', ca: 'C' };
  if (dd.bg) sn.paint = { bg: dd.bg };
  if (dd.text != null) { sn.runs = [{ t: dd.text }]; sn.font = { ff: 'Inter', fs: '14px', fw: '400', fst: 'normal', lh: 20, ls: 'normal', c: INK, ta: 'start', td: 'none', tt: 'none' }; }
  const ir = { id, kind: dd.t === 'T' ? 'text' : 'frame', tag: dd.t === 'T' ? 'span' : 'div', cls: dd.cls || '', paint: {}, ...(dd.text != null ? { runs: [{ t: dd.text }] } : {}), tok: dd.t === 'T' ? { fontSize: '--size-body' } : {} };
  const xs = (dd.kids || []).map((k, i) => srcNode(k, `${id}.${i}`));
  if (xs.length) { sn.kids = xs.map((x) => x.sn); ir.kids = xs.map((x) => x.ir); }
  return { sn, ir };
}
const AsyncFunction = (async () => {}).constructor;
const runCode = (code, fig) => new AsyncFunction('figma', code)(fig);
const rj = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'));
const NS = 'vuongdesign';
const allNodes = (nd, out = []) => { out.push(nd); for (const k of nd.children || []) allNodes(k, out); return out; };

function figmaProject() {
  const d = tmp(), dsDir = join(d, 'ds');
  mkdirSync(dsDir);
  const path = put(d, 'p.json', { version: 1, html: 'ui.html', out: 'ds', components: false, figma: { out: 'fig', file: 'Design' } });
  age(put(d, 'ui.html', '<p>ui</p>'), 1000);
  const row = (text) => Fr('row', { bg: BG }, Tx(text));
  const { sn, ir } = srcNode(Fr('sc', { bg: BG, d: 'V' }, Fr('head', { bg: BG }, Tx('Title'), Fr('btn', { bg: BG }, Tx('Go'))), Fr('list', { bg: BG, d: 'V' }, row('A'), row('B'), row('C'))), 'n');
  sn.w = 320; sn.h = 600; sn.sz = ['FIXED', 'HUG'];
  const files = [['ir.json', { file: 'ui.html', root: '.sc', widen: null, screens: [{ id: 's3', name: 'Fake screen', W: [320, 420], svgDefs: {}, tree: ir }] }],
    ['spec-norm-s3.json', sn], ['token-map.json', {}], ['report.json', { screens: [screen(true)] }], ['design-system.html', '<p>ds</p>'], ['questions.json', []],
    ['tokens.json', { primitive: { color: { c01: { $type: 'color', $value: { colorSpace: 'srgb', components: [1, 1, 1], hex: '#ffffff' } } } }, role: { 'size-body': { $type: 'dimension', $value: { alias: 'primitive.color.c01' }, $extensions: { 'vuong-design': { var: '--size-body' } } } } }]];
  for (const [f, b] of files) age(put(dsDir, f, b), 2000);
  return { d, ds: dsDir, path, out: join(d, 'fig'), F: join(d, 'fig', 'figma'), ids: join(d, 'ids'), fig: makeFakeFigma(), project: () => readProject(path) };
}
async function sendPending(h) {
  const st = rj(h.F, 'state.json');
  for (const k of st.order.filter((x) => st.batches[x].status !== 'done')) {
    const r = await runCode(readFileSync(join(h.F, st.batches[k].file), 'utf8'), h.fig);
    const p = join(h.d, `${k}-${Math.random()}.json`);
    writeFileSync(p, JSON.stringify(r));
    const lines = [];
    assert.equal(await figma(['ingest', '--out', h.out, '--result', p, '--batch', k], { log: (m) => lines.push(m) }), 0, lines.join('\n'));
  }
}
async function scanAll(h) {
  assert.equal(await figma(['scan', '--out', h.out, '--ids', h.ids], quiet), 0);
  const st = rj(h.F, 'state.json');
  for (const [k, j] of Object.entries(st.scanJobs || {})) {
    if (j.status === 'done') continue;
    const r = await runCode(readFileSync(join(h.F, j.file), 'utf8'), h.fig);
    const p = join(h.d, `${k}-${Math.random()}.json`);
    writeFileSync(p, JSON.stringify(r));
    assert.equal(await figma(['ingest-scan', '--out', h.out, '--result', p, '--ids', h.ids], quiet), 0);
  }
}
const later = (p) => { const t = Date.now() / 1000 + 5; utimesSync(p, t, t); };
const noPw = async () => { throw new SetupError('Playwright not found (test)', 'hint'); };

test('next (ids): a new Figma file: plan, send, plan again for the ids batch, send it with the scan, shots, scan, check, export; a hand edit goes back through ids', async () => {
  const h = figmaProject();
  const nx = () => nextSteps(h.project());
  assert.equal(nx().next.id, 'ids');
  assert.equal(await idsMain(['--project', h.path], quiet), 0);
  approveAll(h.ids);
  let n = nx().next;
  assert.equal(n.id, 'figma-plan');
  assert.match(n.cmd, /plan --ds .* --ids .* --no-components/);
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  n = nx().next;
  assert.equal(n.id, 'figma-send');
  await sendPending(h);
  // the screens are built: their Figma node ids exist only now, so the ids batch needs a second plan
  n = nx().next;
  assert.equal(n.id, 'figma-ids');
  assert.match(n.cmd, /figma\.mjs"? plan --ds .* --ids /);
  assert.match(n.why, /plan again/);
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  n = nx().next;
  assert.equal(n.id, 'figma-ids');
  assert.match(n.cmd, /serve --out .* --send pending --scan$/);
  assert.match(nx().steps.find((x) => x.id === 'figma-send').note, /every batch built/, 'the ids batch is not a screen batch');
  await sendPending(h);
  n = nx().next;
  assert.equal(n.id, 'figma-shots');
  writeFileSync(join(h.F, 'shot-s3.png'), 'png');
  n = nx().next;
  assert.equal(n.id, 'figma-scan');
  assert.match(n.cmd, /serve --out .* --scan$/);
  // a scan planned but not ingested is not a scan
  assert.equal(await figma(['scan', '--out', h.out, '--ids', h.ids], quiet), 0);
  assert.equal(nx().next.id, 'figma-scan');
  assert.match(nx().next.why, /not ingested/);
  await scanAll(h);
  n = nx().next;
  assert.equal(n.id, 'figma-check');
  // the scan found nothing: ids prints no "edited by hand" line
  const il = [];
  assert.equal(await idsMain(['--project', h.path], { log: (m) => il.push(m), err: () => {} }), 0);
  assert.ok(!il.some((l) => /edited by hand/.test(l)), il.join('\n'));
  later(put(h.F, 'report.json', { screens: [screen(true)] }));
  n = nx().next;
  assert.equal(n.id, 'export');
  assert.match(n.cmd, /export\.mjs"? --project/);
  assert.equal(await exportMain(['--project', h.path], { log: () => {}, launchBrowser: noPw }), 0);
  assert.equal(nx().next, null);
  assert.match(nx().steps.find((x) => x.id === 'export').note, /design-data\.json/);
  // a tokens.json without a variable a node uses: next.mjs shows what export would refuse, no export command
  const tokText = readFileSync(join(h.ds, 'tokens.json'), 'utf8');
  writeFileSync(join(h.ds, 'tokens.json'), JSON.stringify({ primitive: {} }));
  n = nx().next;
  assert.equal(n.id, 'export');
  assert.equal(n.cmd, null);
  assert.match(n.why, /export would refuse: 1 CSS variable not in tokens\.json: --size-body \(\d+ nodes\): run node .*ds\.mjs/, n.why);
  writeFileSync(join(h.ds, 'tokens.json'), tokText);
  // plan 11 fix: export reads tokens.json and the allowlist: either newer than design-data.json -> export again
  const ddPath = join(h.F, 'export', 'design-data.json'), ddTime = statSync(ddPath).mtimeMs / 1000;
  age(join(h.ds, 'tokens.json'), ddTime + 5);
  assert.equal(nx().next.id, 'export', 'tokens.json changed after the export');
  assert.match(nx().steps.find((x) => x.id === 'export').note, /out of date/);
  age(join(h.ds, 'tokens.json'), ddTime - 5);
  assert.equal(nx().next, null);
  const repTime = statSync(join(h.F, 'report.json')).mtimeMs / 1000;
  const alPath = put(h.d, 'vd-allowlist.json', []);
  age(alPath, ddTime + 5);
  age(join(h.F, 'report.json'), ddTime + 10); // checked again after the approval
  assert.equal(nx().next.id, 'export', 'the allowlist changed after the export');
  age(alPath, ddTime - 5);
  age(join(h.F, 'report.json'), repTime);
  assert.equal(nx().next, null);
  rmSync(alPath);
  // ds runs again and the plan keeps every screen (no batch file written): the check is out of date all the same
  const now = Date.now() / 1000;
  age(join(h.F, 'shot-s3.png'), now - 300);
  for (const f of readdirSync(h.F).filter((x) => /(\.data\.json|^result-.+\.json)$/.test(x))) age(join(h.F, f), now - 300);
  age(join(h.F, 'report.json'), now - 100);
  age(join(h.ds, 'report.json'), now - 50); // ds ran after the check (same screens)
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  assert.equal(nx().next.id, 'figma-check', 'checked before the last ds run');
  age(join(h.ds, 'report.json'), now - 200);
  assert.equal(nx().next.id, 'export');
  // the shot and the check were before what follows
  age(join(h.F, 'shot-s3.png'), Date.now() / 1000 - 300);
  for (const f of readdirSync(h.F).filter((x) => /(\.data\.json|^result-.+\.json)$/.test(x))) age(join(h.F, f), Date.now() / 1000 - 300);
  age(join(h.F, 'report.json'), Date.now() / 1000 - 100);

  // a node added by hand in Figma, found by the scan: ids, then the review page, then the ids batch again
  const head = allNodes(h.fig.root).find((x) => x.getSharedPluginData(NS, 'vid') === 's3-HE');
  const f = h.fig.createFrame(); f.name = 'note';
  head.appendChild(f);
  assert.equal(await figma(['scan', '--out', h.out, '--ids', h.ids, '--all'], quiet), 0);
  await scanAll(h);
  n = nx().next;
  assert.equal(n.id, 'ids');
  assert.match(n.cmd, /ids\.mjs"? --project/);
  assert.match(n.why, /hand/);
  il.length = 0;
  assert.equal(await idsMain(['--project', h.path], { log: (m) => il.push(m), err: () => {} }), 0);
  assert.ok(il.some((l) => /edited by hand in Figma \(1 scanned\): 1 added/.test(l)), il.join('\n'));
  n = nx().next;
  assert.equal(n.id, 'ids');
  assert.match(n.cmd, /answer\.mjs"? --project .* --ids$/);
  approveAll(h.ids);
  n = nx().next;
  assert.equal(n.id, 'figma-ids');
  assert.match(n.cmd, /plan --ds/);
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  assert.match(nx().next.cmd, /--send pending --scan$/);
  await sendPending(h);
  n = nx().next;
  assert.equal(n.id, 'export', 'an ids batch and a scan change nothing check reads: no check again');
  // a screen batch result newer than the check: check again
  later(join(h.F, 'result-batch-01.json'));
  assert.equal(nx().next.id, 'figma-check');
  age(join(h.F, 'result-batch-01.json'), Date.now() / 1000 - 200);
  assert.equal(nx().next.id, 'export');

  // a screen whose scan alone is over one call (tooBig: no hand file, the job partial) does not keep next.mjs at the
  // scan; with a node added by hand it has no usable scan, so export would refuse: no export command
  rmSync(join(h.F, 'hand-s3.json'));
  const st = rj(h.F, 'state.json');
  st.scanJobs = { 'scan-01': { n: 1, file: 'scan-01.js', screens: ['s3'], status: 'partial' } };
  writeFileSync(join(h.F, 'state.json'), JSON.stringify(st));
  st.scanTooBig = { s3: st.screens.s3.root };
  writeFileSync(join(h.F, 'state.json'), JSON.stringify(st));
  later(put(h.F, 'report.json', { screens: [screen(true)] }));
  const all = nx();
  assert.match(all.steps.find((x) => x.id === 'figma-scan').note, /s3 too big to scan/);
  n = all.next;
  assert.equal(n.id, 'export');
  assert.equal(n.cmd, null);
  assert.match(n.why, /export would refuse: .*without a scan/);
  // the screen rebuilt since (another root): scanned again
  st.scanTooBig = { s3: '9:999' };
  writeFileSync(join(h.F, 'state.json'), JSON.stringify(st));
  assert.equal(nx().next.id, 'figma-scan');
});

test('next (ids): a node added by hand and deleted in Figma keeps the ids step open until it is answered', async () => {
  const h = figmaProject();
  const nx = () => nextSteps(h.project());
  assert.equal(await idsMain(['--project', h.path], quiet), 0);
  approveAll(h.ids);
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  await sendPending(h);
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  await sendPending(h);
  writeFileSync(join(h.F, 'shot-s3.png'), 'png');
  await scanAll(h);
  // a node added by hand: found by the scan, given an ID, approved
  const head = allNodes(h.fig.root).find((x) => x.getSharedPluginData(NS, 'vid') === 's3-HE');
  const f = h.fig.createFrame(); f.name = 'note';
  head.appendChild(f);
  assert.equal(await figma(['scan', '--out', h.out, '--ids', h.ids, '--all'], quiet), 0);
  await scanAll(h);
  assert.equal(await idsMain(['--project', h.path], quiet), 0);
  approveAll(h.ids);
  const E = readLedger(h.ids).screens.s3.nodes.find((e) => e.origin === 'figma');
  assert.ok(E && E.status === 'official', 'the added node is an official entry');
  assert.equal(nx().steps.find((x) => x.id === 'ids').done, true, 'answered');
  // its ID is written to Figma by the ids batch (a scan needs that)
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  await sendPending(h);
  // deleted in Figma again: the scan sees it, ids.mjs changes no ledger file
  f.remove();
  assert.equal(await figma(['scan', '--out', h.out, '--ids', h.ids, '--all'], quiet), 0);
  await scanAll(h);
  assert.equal(await idsMain(['--project', h.path], quiet), 0);
  const ids = nx().steps.find((x) => x.id === 'ids');
  assert.equal(ids.done, false);
  assert.match(ids.note, /wait for an answer/);
  const n = nx().next;
  assert.equal(n.id, 'ids');
  assert.match(n.cmd, /answer\.mjs"? --project .* --ids$/);
  // the answer: it is gone
  const r = applyIdsAnswers(readLedger(h.ids), { screens: { s3: { deleted: [E.id] } } });
  saveIdsLedger(h.ids, r.ledger);
  assert.equal(await idsMain(['--project', h.path], quiet), 0);
  assert.equal(nx().steps.find((x) => x.id === 'ids').done, true);
  // the retired ID changed only the record: plan records it and sends nothing; next.mjs says so (M12)
  const fi = nx().steps.find((x) => x.id === 'figma-ids');
  assert.equal(fi.done, false);
  assert.match(fi.note, /^official IDs of 1 screen changed \(s3\): only deletions, plan records it; nothing to send/);
  assert.match(nx().next.why, /plan again: it records the change; nothing is sent to Figma/);
  assert.deepEqual(idsTodo(rj(h.F, 'state.json'), h.F, h.ids, readLedger(h.ids)).recordOnly, ['s3']);
  assert.equal(await figma(['plan', '--ds', h.ds, '--out', h.out, '--no-components', '--ids', h.ids], quiet), 0);
  assert.ok(!rj(h.F, 'state.json').order.some((k) => rj(h.F, 'state.json').batches[k].kind === 'ids' && rj(h.F, 'state.json').batches[k].status !== 'done'), 'no ids batch to send');
  assert.equal(nx().steps.find((x) => x.id === 'figma-ids').done, true);
});

test('handWaiting: counts the hand edits with no answer per hand file; a hand file of an earlier build (handOk false) is left out', () => {
  const L = (code) => ({ screen: code, nodes: [{ id: `${code}-AB`, kind: 'frame', status: 'official', origin: 'figma', parent: code, node: null, figma: '1:432', copies: [] }] });
  const ledger = { screens: { S5: L('S5'), S6: L('S6') }, components: { components: [], pending: [] } };
  const gone = (code) => ({ screen: code, nodes: [], bare: [] });
  const hands = { S5: gone('S5'), S6: gone('S6') };
  assert.deepEqual(handWaiting({ ledger, hands, handOk: () => true }), ['S5 (1)', 'S6 (1)']);
  assert.deepEqual(handWaiting({ ledger, hands, handOk: (k) => k !== 'S5' }), ['S6 (1)']);
  assert.deepEqual(handWaiting({ ledger, hands: {}, handOk: () => true }), []);
});

test('idsTodo: a screen whose IDs alone are over one call is not asked again (big); a broken ledger throws', () => {
  const entries = (code, n) => Array.from({ length: n }, (_, i) => ({ id: `${code}-AB-${i}`, kind: 'frame', status: 'official', origin: 'figma', parent: code, figma: `I9:${i};8:${i}`, copies: [] }));
  const st = { screens: { XYZ01: { status: 'skippedEdited', root: '1:1' }, XYZ02: { status: 'skippedEdited', root: '1:2' } }, batches: {}, order: [] };
  const ledger = { screens: { XYZ01: { screen: 'XYZ01', nodes: entries('XYZ01', 4000) }, XYZ02: { screen: 'XYZ02', nodes: entries('XYZ02', 3) } }, components: { components: [], pending: [] } };
  const d = tmp();
  assert.deepEqual(idsTodo(st, d, d, ledger), { todo: ['XYZ02'], big: ['XYZ01'], recordOnly: [] });
  assert.throws(() => idsTodo(st, d, d, { ...ledger, screens: { XYZ01: { screen: 'XYZ01' } } }));
});

test('next (ids): a plan made without the project ID folder is made again; figma commands carry --ids', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  age(put(s.out, 'ir.json', { screens: [] }), 2000);
  const F = join(s.d, 'fig', 'figma');
  mkdirSync(F, { recursive: true });
  age(put(F, 'state.json', { ds: '../../ds', idsDir: '../../ds/ids', order: ['batch-01'], batches: { 'batch-01': { status: 'done' } }, screens: {} }), 3000);
  const n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-plan');
  assert.match(n.why, /ID ledger folder/);
  assert.match(n.cmd, / --ids /);
});

test('a project without "rules" / "allowlist": answer / approve create them next to the project file, every reader finds them once they exist', async () => {
  const d = tmp();
  const out = join(d, 'o');
  mkdirSync(out);
  put(out, 'report.html', '<p>r</p>');
  put(out, 'report.json', { screens: [] });
  put(out, 'design-system.html', '<p>ds</p>');
  put(out, 'questions.json', []);
  const path = put(d, 'p.json', { version: 1, html: 'a.html', out: 'o' });
  const p = readProject(path);
  assert.deepEqual([p.rules, p.allowlist], [undefined, undefined], 'not there yet: no reader gets a missing file');
  assert.deepEqual(projectDefaults(p, {}, ['rules', 'allowlist']), {});
  assert.deepEqual(projectDefaults(p, {}, ['allowlist'], { create: ['allowlist'] }), { allowlist: join(d, 'vd-allowlist.json') });
  const logs = [];
  const r = await answerMain(['--project', path, '--no-open'], { log: (s) => logs.push(s) });
  try { assert.equal(r.code, 0, logs.join('\n')); assert.match(logs.join('\n'), /answers go into .*vd-rules\.json/); } finally { await r.close(); }
  put(d, 'vd-rules.json', { version: 1, answers: {} });
  assert.equal(readProject(path).rules, join(d, 'vd-rules.json'));
  assert.deepEqual(projectDefaults(readProject(path), {}, ['rules']), { rules: join(d, 'vd-rules.json') });
});

test('readProject: "source" (Figma) replaces "html"; exactly one of them; shape is checked', () => {
  const d = tmp();
  const src = { kind: 'figma', file: 'Demo file', link: 'https://www.figma.com/design/AbC/x' };
  const p = readProject(put(d, 'f.json', { version: 1, source: { ...src, page: 'Screens', screens: ['Login', 'Home'] }, out: 'b' }));
  assert.equal(sourceKind(p), 'figma');
  assert.equal(p.html, undefined);
  assert.deepEqual(p.source, { ...src, page: 'Screens', screens: ['Login', 'Home'] });
  const min = readProject(put(d, 'm.json', { version: 1, source: src, out: 'b' }));
  assert.equal(sourceKind(min), 'figma');
  assert.equal(min.source.page, undefined);
  assert.equal(readProject(put(d, 'old.json', { version: 1, source: { ...src, link: 'https://www.figma.com/file/AbC/x' } })).source.kind, 'figma');
  const h = readProject(put(d, 'h.json', { version: 1, html: 'a.html' }));
  assert.equal(sourceKind(h), 'html');
  assert.equal(h.source, undefined);
  assert.throws(() => readProject(put(d, 'both.json', { version: 1, html: 'a.html', source: src })), /"html" or "source"/);
  assert.throws(() => readProject(put(d, 'none.json', { version: 1, out: 'b' })), /"html" or "source"/);
  const bad = [
    { ...src, kind: 'sketch' }, { file: 'x', link: src.link }, { kind: 'figma', file: 'x' }, { ...src, link: 'https://example.com/design/AbC/x' },
    { ...src, link: 'https://www.figma.com/board/AbC/x' }, { ...src, link: 42 }, { ...src, file: '' }, { ...src, page: '' }, { ...src, page: 3 },
    { ...src, screens: 'Login' }, { ...src, screens: ['Login', ''] }, { ...src, screens: [1] }, { ...src, extra: 1 }, 'figma', [], null,
  ];
  for (const s of bad) assert.throws(() => readProject(put(d, 'bad.json', { version: 1, source: s })), ProjectError, JSON.stringify(s));
  assert.throws(() => readProject(put(d, 'bad.json', { version: 1, rools: 1, html: 'a' })), /source/, 'unknown-key message lists "source"');
});

// ---------------- a Figma source project (plan 10 part 1) ----------------
const FIGMA_SENTENCE = "figma: building and editing in Figma comes with part 2; this project's screens are already in Figma";
function figmaStage({ screens = [{ k: 0, id: 'home', node: '1:1', name: 'Home', status: 'done' }] } = {}) {
  const d = tmp();
  const path = put(d, 'p.json', { version: 1, source: { kind: 'figma', file: 'Fake file', link: 'https://www.figma.com/design/AbCdEf0123456789xyZ/Fake' }, out: 'ds', rules: 'vd-rules.json', allowlist: 'vd-allowlist.json', figma: { out: 'fig' } });
  const out = join(d, 'ds');
  return { d, out, path, project: () => readProject(path), read: (t, scr = screens) => { mkdirSync(join(out, 'source'), { recursive: true }); const f = put(join(out, 'source'), 'read.json', { v: 1, screens: scr }); age(f, t); return f; } };
}
const RE_AGAIN = /if you changed the Figma screens, read them again: node .*source\.mjs" --project|if you changed the Figma screens, read them again: node \S*source\.mjs \S*--project/;

test('next (Figma source): a source step replaces html: no read.json, or a failed screen, runs source.mjs --project', () => {
  const s = figmaStage();
  let n = nextSteps(s.project());
  assert.equal(n.next.id, 'source');
  assert.match(n.next.cmd, /source\.mjs.* --project /);
  assert.ok(!n.steps.some((x) => x.id === 'html'));
  s.read(1000, [{ k: 0, id: 'home', node: '1:1', name: 'Home', status: 'failed', error: 'x' }]);
  n = nextSteps(s.project());
  assert.equal(n.next.id, 'source');
  assert.match(n.steps[0].note, /1 screen failed to read/);
  s.read(1000);
  assert.equal(nextSteps(s.project()).next.id, 'ds');
  assert.match(nextSteps(s.project()).steps.find((x) => x.id === 'ds').note, RE_AGAIN, 'the ds note carries the reminder before ds ran');
});

// the arguments after source.mjs, so no assertion depends on the checkout path
const srcArgs = (cmd) => cmd.slice(cmd.indexOf('source.mjs') + 'source.mjs'.length).trim();
const fig = (route, srcRoute) => ({ version: 1, source: { kind: 'figma', file: 'Fake file', link: 'https://www.figma.com/design/AbCdEf0123456789xyZ/Fake', ...(srcRoute ? { route: srcRoute } : {}) }, out: 'ds', figma: { out: 'fig', ...(route ? { route } : {}) } });

test('next (Figma source): figma.route (the build side) does not change the source step; only source.route does', () => {
  const d = tmp();
  const n = nextSteps(readProject(put(d, 'p.json', fig('courier'))));
  assert.equal(n.next.id, 'source');
  assert.match(srcArgs(n.next.cmd), /^--project \S+$/, 'bridge command: --project only');
});

test('source.route: courier or bridge accepted, anything else refused', () => {
  const d = tmp();
  const p = (r) => readProject(put(d, 'r.json', fig(null, r)));
  assert.equal(p('courier').source.route, 'courier');
  assert.equal(p('bridge').source.route, 'bridge');
  assert.equal(p(undefined).source.route, undefined);
  assert.throws(() => p('x'), /"source.route" must be "bridge" or "courier"/);
});

test('next (Figma source): source.route courier: first round, then --ingest while the read is in progress, then ds', () => {
  const d = tmp();
  const path = put(d, 'p.json', fig(null, 'courier'));
  let n = nextSteps(readProject(path));
  assert.equal(n.next.id, 'source');
  assert.match(srcArgs(n.next.cmd), /^--project \S+ --route courier$/);
  const F = join(d, 'ds', 'source', 'figma');
  mkdirSync(F, { recursive: true });
  for (const step of ['list', 'read', 'shots']) {
    put(F, 'state.json', { v: 2, step });
    n = nextSteps(readProject(path));
    assert.equal(n.next.id, 'source');
    assert.match(srcArgs(n.next.cmd), /^--project \S+ --ingest$/);
    assert.match(n.steps[0].note, /courier read in progress/);
    assert.match(n.steps[0].note, /start again: .*source\.mjs\S* --project \S+ --route courier$/);
  }
  put(F, 'state.json', { v: 2, step: 'done' });
  const rd = put(join(d, 'ds', 'source'), 'read.json', { v: 1, screens: [{ k: 0, id: 'home', node: '1:1', name: 'Home', status: 'done' }] });
  age(rd, 1000);
  assert.equal(nextSteps(readProject(path)).next.id, 'ds');
});

test('next (Figma source): a courier round in progress wins over source.route (a --route courier run on a bridge project; a bridge route with a half-done courier round)', () => {
  const d = tmp();
  const F = join(d, 'ds', 'source', 'figma');
  mkdirSync(F, { recursive: true });
  put(F, 'state.json', { v: 2, step: 'read' });
  for (const route of [null, 'bridge']) {
    const n = nextSteps(readProject(put(d, 'p.json', fig(null, route))));
    assert.equal(n.next.id, 'source');
    assert.match(srcArgs(n.next.cmd), /^--project \S+ --ingest$/);
  }
  put(F, 'state.json', { v: 2, step: 'done' });
  assert.match(srcArgs(nextSteps(readProject(put(d, 'p.json', fig(null, null)))).next.cmd), /^--project \S+$/);
  assert.equal(courierBusy(join(d, 'ds')), false);
  put(F, 'state.json', { v: 2, step: 'shots' });
  assert.deepEqual(courierState(join(d, 'ds')), { step: 'shots' });
  assert.equal(courierBusy(join(d, 'ds')), true);
  assert.equal(courierState(join(d, 'none')), null);
});

test('next (Figma source): ds is out of date when read.json is newer than report.json; the reminder stays on a done ds', () => {
  const s = figmaStage();
  s.read(3000);
  ds(s.out, [screen(true)], [], 2000);
  let n = nextSteps(s.project());
  assert.equal(n.next.id, 'ds');
  assert.match(n.next.why, /the Figma read changed since the last run/);
  assert.match(n.steps.find((x) => x.id === 'ds').note, RE_AGAIN);
  s.read(1000);
  n = nextSteps(s.project());
  assert.notEqual(n.next.id, 'ds');
  const d = n.steps.find((x) => x.id === 'ds');
  assert.equal(d.done, true);
  assert.match(d.note, RE_AGAIN);
});

test('next (Figma source): after ids the part-2 sentence, no figma.mjs command; HTML projects are unchanged', () => {
  const s = figmaStage();
  s.read(1000);
  ds(s.out, [screen(true)], [], 2000);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const n = nextSteps(s.project());
  assert.equal(n.next.id, 'figma');
  assert.equal(n.next.why, FIGMA_SENTENCE);
  assert.equal(n.next.cmd, null);
  const logs = [];
  assert.equal(nextMain(['--project', s.path], { log: (m) => logs.push(m) }), 0);
  assert.ok(logs.join('\n').includes(FIGMA_SENTENCE));
  assert.ok(!/figma\.mjs/.test(logs.join('\n')));
  const h = stage();
  ds(h.out, [screen(true)]);
  age(put(h.out, 'components.json', { components: [] }), 2500);
  assert.equal(nextSteps(h.project()).next.id, 'figma-plan');
});

test('figma.mjs plan --ds / check --out on a Figma-source ds folder: exit 2 and the part-2 sentence, whatever the flags (final review I3)', async () => {
  const d = tmp();
  const dsDir = join(d, 'ds'), figOut = join(d, 'fig');
  for (const x of [join(figOut, 'figma'), dsDir, join(d, 'rep')]) mkdirSync(x, { recursive: true });
  put(dsDir, 'ir.json', { file: 'x', source: 'figma', screens: [{ id: 'home', W: [375, 375] }] });
  put(join(figOut, 'figma'), 'state.json', { version: 2, ds: dsDir, screens: {}, batches: [] });
  const only = put(join(d, 'rep'), 'report.json', { args: { source: 'figma', file: 'x' }, screens: [] });
  put(join(d, 'rep'), 'ir.json', { file: 'x', screens: [{ id: 'home', W: [375, 375] }] });
  for (const argv of [['plan', '--ds', dsDir, '--out', join(d, 'p1')], ['plan', `--ds=${dirname(only)}`, '--out', join(d, 'p2'), '--no-components'], ['check', '--out', figOut, '--html', join(d, 'a.html'), '--root', 'body']]) {
    const lines = [];
    assert.equal(await figma(argv, { log: (m) => lines.push(m) }), 2, argv.join(' '));
    assert.equal(lines.join('\n'), FIGMA_SENTENCE, argv.join(' '));
  }
});

test('figma.mjs plan | serve | check --project with a Figma source: exit 2 and the part-2 sentence', async () => {
  const s = figmaStage();
  for (const cmd of ['plan', 'serve', 'check']) {
    const lines = [];
    assert.equal(await figma([cmd, '--project', s.path], { log: (m) => lines.push(m) }), 2, cmd);
    assert.equal(lines.join('\n'), FIGMA_SENTENCE);
  }
});

test('readProject: shared and app', () => {
  const d = tmp();
  const p = readProject(put(d, 'p.json', { version: 1, html: 'a', shared: '../ds-shared', app: 'A2' }));
  assert.equal(p.shared, join(dirname(d), 'ds-shared'));
  assert.equal(p.app, 'A2');
});

test('readProject: shared without app is refused', () => {
  const d = tmp();
  assert.throws(() => readProject(put(d, 'p.json', { version: 1, html: 'a', shared: 'ds' })), /"app" is required with "shared" \(a short code such as A2\)/);
});

test('readProject: bad app code', () => {
  const d = tmp();
  for (const app of ['a 2', '2A', 'ABCDEFGHI']) {
    assert.throws(() => readProject(put(d, 'p.json', { version: 1, html: 'a', app })), /"app" must be a letter then letters or digits, at most 8 characters/, app);
  }
});

test('readProject: figma.cmpPage and figma.plan', () => {
  const d = tmp();
  const p = readProject(put(d, 'p.json', { version: 1, html: 'a', figma: { out: 'f', page: 'Screens', cmpPage: 'Components A2', plan: 'professional' } }));
  assert.equal(p.figma.cmpPage, 'Components A2');
  assert.equal(p.figma.plan, 'professional');
  assert.throws(() => readProject(put(d, 'p.json', { version: 1, html: 'a', figma: { plan: 'pro' } })), /"figma.plan" must be "starter" or "professional" or "organization" or "enterprise"/);
  assert.throws(() => readProject(put(d, 'p.json', { version: 1, html: 'a', figma: { page: 'X', cmpPage: 'X' } })), /"figma.cmpPage" must differ from "figma.page"/);
});

test('next: plan command carries --cmp-page from the project', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const plain = nextSteps(s.project()).next.cmd;
  assert.doesNotMatch(plain, /--cmp-page/);
  const cp = readProject(put(s.d, 'pcmp.json', { version: 1, html: 'ui.html', out: 'ds', rules: 'vd-rules.json', allowlist: 'vd-allowlist.json', figma: { out: 'fig', file: 'Design', cmpPage: 'Components A2' } }));
  const n = nextSteps(cp).next;
  assert.equal(n.id, 'figma-plan');
  assert.ok(n.cmd.includes(' --cmp-page "Components A2"') || n.cmd.includes(" --cmp-page 'Components A2'"), n.cmd);
});

// ---- plan 14 Task 11: the shared design system step -----------------------------------------------------------------

const VDX = 'vuong-design';
const hcol = (hex) => ({ $type: 'color', $value: { colorSpace: 'srgb', hex, alpha: 1 }, $extensions: { [VDX]: { src: 'shared' } } });
const hrole = (alias, ext = {}) => ({ $type: 'color', $value: `{${alias}}`, $extensions: { [VDX]: ext } });
// the hub of A1 (role.color-primary -> c01, role.color-surface -> c02) and an app A2 whose ds made both roles shared
const hubTokens = (primary = '#1a73e8') => ({
  primitive: { color: { c01: hcol(primary), c02: hcol('#ffffff') } },
  role: { 'color-primary': hrole('primitive.color.c01', { var: '--color-primary', src: 'shared' }), 'color-surface': hrole('primitive.color.c02', { var: '--color-surface', src: 'shared' }) },
  component: {},
});
async function sharedStage({ uses = ['primitive.color.c01', 'primitive.color.c02', 'role.color-primary', 'role.color-surface'] } = {}) {
  const { writeHub } = await import('../core/hub.mjs');
  const s = stage();
  const hubDir = join(s.d, 'hub');
  writeHub(hubDir, {
    'vd-shared.json': JSON.stringify({ version: 1, figma: { mode: 'file' } }),
    'tokens.json': JSON.stringify(hubTokens()),
    'apps.json': JSON.stringify({ v: 1, apps: [{ app: 'A2', project: '../ps.json', uses: { tokens: uses, components: [] } }] }),
  }, { expectSig: 'empty', by: 'A1' });
  age(join(hubDir, 'hub.lock'), 1500);
  const path = put(s.d, 'ps.json', { version: 1, html: 'ui.html', out: 'ds', rules: 'vd-rules.json', allowlist: 'vd-allowlist.json', shared: 'hub', app: 'A2', figma: { out: 'fig', file: 'Design' } });
  ds(s.out, [screen(true)]);
  age(put(s.out, 'tokens.json', hubTokens()), 2000);
  return { ...s, hubDir, path, writeHub, project: () => readProject(path) };
}
const ids = (r) => r.steps.map((x) => x.id);

test('next: no shared: the steps are as in 0.11.1', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const r = nextSteps(s.project());
  assert.deepEqual(ids(r), ['html', 'ds', 'questions', 'approve', 'components', 'states', 'ids', 'figma-plan']);
  assert.equal(r.next.id, 'figma-plan');
});

test('next: shared: compare not run -> shared.mjs; open Different -> answer.mjs --shared; done -> components', async () => {
  const { choiceRecord, writeChoices, CHOICES_FILE } = await import('../core/hub-choices.mjs');
  const s = await sharedStage();
  let r = nextSteps(s.project());
  assert.deepEqual(ids(r), ['html', 'ds', 'questions', 'approve', 'shared']);
  assert.equal(r.next.id, 'shared');
  assert.match(r.next.cmd, /shared\.mjs"? --project/);
  assert.match(r.steps.at(-1).note, /not compared yet/);
  // compared: one Different item without a choice
  const sig = (await import('../core/hub.mjs')).hubSig(s.hubDir);
  const diff = { id: 'role:role.color-primary', kind: 'role', group: 'diff', name: 'role.color-primary', app: '#1565c0', hub: '#1a73e8' };
  const same = { id: 'role:role.color-surface', kind: 'role', group: 'same', name: 'role.color-surface', app: '#ffffff', hub: '#ffffff' };
  age(put(s.out, 'shared.json', { v: 1, app: 'A2', hub: sig, items: [diff, same], open: 2 }), 2500);
  r = nextSteps(s.project());
  assert.equal(r.next.id, 'shared');
  assert.match(r.next.cmd, /answer\.mjs"? --project .* --shared$/);
  // final fix I6: as the page counts: the Different item is to decide, the Same one (a default, never saved) to confirm
  assert.match(r.next.why, /1 item to decide, 1 to confirm/);
  assert.match(r.steps.at(-1).note, /1 item to decide, 1 to confirm/);
  // an older compare than the ds run: compare again
  age(join(s.out, 'shared.json'), 1900);
  assert.match(nextSteps(s.project()).next.cmd, /shared\.mjs"? --project/);
  age(join(s.out, 'shared.json'), 2500);
  // the page saved the choices: role.color-primary is kept for this app while ds made it shared: ds again
  writeChoices(join(s.d, CHOICES_FILE), { choices: { [diff.id]: choiceRecord(diff, 'private'), [same.id]: choiceRecord(same, 'shared') } });
  age(join(s.d, CHOICES_FILE), 2600);
  r = nextSteps(s.project());
  assert.equal(r.next.id, 'ds');
  assert.match(r.next.why, /the shared choices changed: role:role\.color-primary/);
  // ds ran with the choice (the role is the app's own): the compare is older than ds, and older than the choices
  const own = hubTokens('#1565c0');
  own.role['color-primary'].$extensions[VDX].src = 'A2';
  age(put(s.out, 'tokens.json', own), 2000);
  r = nextSteps(s.project());
  assert.equal(r.next.id, 'shared', r.next.why);
  assert.match(r.next.cmd, /shared\.mjs"? --project/);
  assert.match(r.next.why, /choices saved on the review page/);
  // compared again: nothing open, the step is done and the components come next
  age(put(s.out, 'shared.json', { v: 1, app: 'A2', hub: sig, items: [diff, same], open: 0 }), 2700);
  r = nextSteps(s.project());
  assert.deepEqual(ids(r), ['html', 'ds', 'questions', 'approve', 'shared', 'components']);
  assert.equal(r.steps.find((x) => x.id === 'shared').done, true);
  assert.equal(r.next.id, 'components');
});

test('next: the hub changed an item this app uses -> ds again; an item it does not use -> nothing to do', async () => {
  const { hubSig } = await import('../core/hub.mjs');
  const { choiceRecord, writeChoices, CHOICES_FILE } = await import('../core/hub-choices.mjs');
  const same = (n, v) => ({ id: `role:role.${n}`, kind: 'role', group: 'same', name: `role.${n}`, app: v, hub: v });
  const prim = (n, v) => ({ id: `primitive:color:${v}`, kind: 'primitive', group: 'same', name: `primitive.color.${n}`, app: v, hub: v });
  const items = [prim('c01', '#1a73e8'), prim('c02', '#ffffff'), same('color-primary', '#1a73e8'), same('color-surface', '#ffffff')];
  const done = async (s) => {
    writeChoices(join(s.d, CHOICES_FILE), { choices: Object.fromEntries(items.map((i) => [i.id, choiceRecord(i, 'shared')])) });
    age(join(s.d, CHOICES_FILE), 2400);
    age(put(s.out, 'shared.json', { v: 1, app: 'A2', hub: hubSig(s.hubDir), items, open: 0 }), 2500);
    assert.equal(nextSteps(s.project()).next.id, 'components');
  };
  // A1 edits role.color-primary (used by A2): ds of A2 is out of date, the note names who changed it
  const s = await sharedStage();
  await done(s);
  s.writeHub(s.hubDir, { 'tokens.json': JSON.stringify(hubTokens('#1565c0')) }, { expectSig: hubSig(s.hubDir), by: 'A1' });
  let r = nextSteps(s.project());
  assert.equal(r.next.id, 'ds', r.next.why);
  assert.match(r.next.cmd, /ds\.mjs"? --project/);
  assert.match(r.next.why, /the shared design system changed \(by A1\)/);
  assert.match(r.next.why, /role\.color-primary/);
  // the same edit seen by an app that uses only role.color-surface: up to date, nothing to do
  const t = await sharedStage({ uses: ['primitive.color.c02', 'role.color-surface'] });
  const own = hubTokens();
  delete own.role['color-primary']; delete own.primitive.color.c01;
  age(put(t.out, 'tokens.json', own), 2000);
  await done(t);
  t.writeHub(t.hubDir, { 'tokens.json': JSON.stringify(hubTokens('#1565c0')) }, { expectSig: hubSig(t.hubDir), by: 'A1' });
  r = nextSteps(t.project());
  assert.equal(r.steps.find((x) => x.id === 'ds').done, true, JSON.stringify(r));
  assert.equal(r.steps.find((x) => x.id === 'shared').done, true);
  assert.match(r.steps.find((x) => x.id === 'shared').note, /nothing this app uses/);
  assert.equal(r.next.id, 'components');
});

test('fix round 1: the hub changed an item this app uses (themes): judged against the hub values of the last compare', async () => {
  const { hubSig } = await import('../core/hub.mjs');
  const { main: sharedMain } = await import('../core/shared.mjs');
  const { choiceRecord, writeChoices, CHOICES_FILE } = await import('../core/hub-choices.mjs');
  // hub: role.color-primary with Dark #8ab4f8, role.color-surface; app A2 uses both, has its own Dark page with the
  // same Dark value (ds writes no themes ext for a mode the app has itself)
  const themed = (dark = '#8ab4f8', surface = '#ffffff') => {
    const t = hubTokens();
    t.primitive.color.c02 = hcol(surface);
    t.role['color-primary'].$extensions[VDX].themes = { Dark: dark };
    return t;
  };
  // the merged tokens.json ds writes: the used tokens shared, the others the app's own
  const appToks = (uses) => {
    const t = hubTokens();
    for (const p of ['primitive.color.c01', 'primitive.color.c02', 'role.color-primary', 'role.color-surface']) if (!uses.includes(p)) p.split('.').reduce((g, k) => g[k], t).$extensions[VDX].src = 'A2';
    return t;
  };
  const step = (r, id) => r.steps.find((x) => x.id === id);
  const setup = async (uses) => {
    const s = await sharedStage({ uses });
    s.writeHub(s.hubDir, { 'tokens.json': JSON.stringify(themed()) }, { expectSig: hubSig(s.hubDir), by: 'A1' });
    age(join(s.hubDir, 'hub.lock'), 1500);
    put(s.d, 'dark.html', '<style>:root { --color-primary: #8ab4f8; }</style>');
    age(join(s.d, 'dark.html'), 1000);
    const pj = JSON.parse(readFileSync(s.path, 'utf8'));
    put(s.d, 'ps.json', { ...pj, themes: { Dark: 'dark.html' } });
    age(put(s.out, 'tokens.json', appToks(uses)), 2000);
    put(s.out, 'token-map.json', {});
    age(put(s.out, 'components.json', { components: [] }), 2100);
    // the real compare (shared.mjs), every item recorded "shared"
    const lines = [];
    assert.equal(await sharedMain(['--project', s.path], { log: (x) => lines.push(x), err: (x) => lines.push(x) }), 0, lines.join('\n'));
    const sj = JSON.parse(readFileSync(join(s.out, 'shared.json'), 'utf8'));
    writeChoices(join(s.d, CHOICES_FILE), { choices: Object.fromEntries(sj.items.map((i) => [i.id, choiceRecord(i, uses.includes(i.name) ? 'shared' : 'private')])) });
    age(join(s.d, CHOICES_FILE), 2400);
    age(join(s.out, 'shared.json'), 2500);
    const r0 = nextSteps(s.project());
    assert.ok(step(r0, 'ds').done && step(r0, 'shared').done, JSON.stringify(r0.next));
    return s;
  };
  const all = ['primitive.color.c01', 'primitive.color.c02', 'role.color-primary', 'role.color-surface'];
  // (a) a hub write that changes nothing this app uses: up to date
  let s = await setup(all);
  s.writeHub(s.hubDir, { 'vd-shared.json': JSON.stringify({ version: 1, about: 'x', figma: { mode: 'file' } }) }, { expectSig: hubSig(s.hubDir), by: 'A3' });
  let r = nextSteps(s.project());
  assert.equal(step(r, 'ds').done, true, JSON.stringify(r.next));
  assert.equal(step(r, 'shared').done, true, JSON.stringify(r.next));
  // (b) another app edits only the Dark value of role.color-primary: ds again, naming that role
  s = await setup(all);
  s.writeHub(s.hubDir, { 'tokens.json': JSON.stringify(themed('#99ccff')) }, { expectSig: hubSig(s.hubDir), by: 'A3' });
  r = nextSteps(s.project());
  assert.equal(r.next.id, 'ds');
  assert.match(r.next.why, /changed \(by A3\): role\.color-primary$/);
  // (c) the hub changes a role this app does not use: up to date
  s = await setup(['primitive.color.c01', 'role.color-primary']);
  const t = themed();
  t.role['color-surface'].$value = '{primitive.color.c03}';
  t.primitive.color.c03 = hcol('#fafafa');
  s.writeHub(s.hubDir, { 'tokens.json': JSON.stringify(t) }, { expectSig: hubSig(s.hubDir), by: 'A3' });
  r = nextSteps(s.project());
  assert.equal(step(r, 'ds').done, true, JSON.stringify(r.next));
  assert.equal(step(r, 'shared').done, true, JSON.stringify(r.next));
});

test('final fix I6: the shared step waits for one Submit (the choices file) even with nothing to decide; then defaults are enough', async () => {
  const { hubSig } = await import('../core/hub.mjs');
  const { choiceRecord, writeChoices, CHOICES_FILE } = await import('../core/hub-choices.mjs');
  const s = await sharedStage();
  const same = { id: 'role:role.color-surface', kind: 'role', group: 'same', name: 'role.color-surface', app: '#ffffff', hub: '#ffffff' };
  const neu = { id: 'role:role.ink', kind: 'role', group: 'new', name: 'role.ink', app: '#222222', hub: null };
  age(put(s.out, 'shared.json', { v: 1, app: 'A2', hub: hubSig(s.hubDir), items: [same, neu], decide: 0, confirm: 2 }), 2500);
  let r = nextSteps(s.project());
  assert.equal(r.next.id, 'shared');
  assert.match(r.next.cmd, /answer\.mjs"? --project .* --shared$/);
  assert.match(r.next.why, /0 items to decide, 2 to confirm/);
  assert.match(r.next.why, /Submit once/);
  // saved once (only the Same item recorded): the New item keeps its default, the step is done
  writeChoices(join(s.d, CHOICES_FILE), { choices: { [same.id]: choiceRecord(same, 'shared') } });
  age(join(s.d, CHOICES_FILE), 2400);
  r = nextSteps(s.project());
  assert.equal(r.steps.find((x) => x.id === 'shared').done, true, JSON.stringify(r.next));
  assert.match(r.steps.find((x) => x.id === 'shared').note, /1 to confirm/);
});
