// R91: the project file and next.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readProject, projectDefaults, ProjectError } from '../core/project-file.mjs';
import { parseCli } from '../core/layout.mjs';
import { main as approveMain } from '../core/approve.mjs';
import { main as answerMain } from '../core/answer.mjs';
import { nextSteps, main as nextMain } from '../core/next.mjs';
import { rulesDsKey } from '../core/gates.mjs';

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
  for (const bad of [{ version: 2, html: 'a' }, { version: 1 }, { version: 1, html: 'a', rools: 'x' }, { version: 1, html: 'a', viewport: '390' }, { version: 1, html: 'a', figma: { outt: 'x' } }, { version: 1, html: '' }]) {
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
  for (const [f, b] of [['report.json', { screens }], ['design-system.html', '<p>ds</p>'], ['questions.json', questions]]) age(put(out, f, b), t);
}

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
  const state = (batch, t) => age(put(F, 'state.json', { batches: { 'batch-01': { status: batch } }, screens: { s0: { status: batch === 'done' ? 'done' : 'pending' } } }), t);
  state('pending', 3000);
  let n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-send');
  assert.match(n.cmd, /serve --out .* --file Design --send pending --shots/);
  state('done', 3000);
  assert.equal(nextSteps(s.project()).next.id, 'figma-shots');
  age(put(F, 'shot-s0.png', 'png'), 3100);
  assert.equal(nextSteps(s.project()).next.id, 'figma-check');
  age(put(F, 'report.json', { screens: [screen(false, { allowlistDraft: [{ kind: 'crop', node: 'n.1', width: 'A' }] })] }), 3200);
  n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-approve');
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  age(put(F, 'report.json', { screens: [screen(true)] }), 3200);
  assert.equal(nextSteps(s.project()).next, null);
  const logs = [];
  assert.equal(nextMain(['--project', s.path], { log: (x) => logs.push(x) }), 0);
  assert.match(logs.join('\n'), /all done/);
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
  age(put(F, 'state.json', { batches: { 'batch-01': { status: 'done' } }, screens: { s0: { status: 'skippedEdited' } } }), 3000);
  const ed = screen(false, { allowlistDraft: [{ kind: 'edited', node: 'n', width: 'A' }] });
  ed.summary.edited = 'open';
  age(put(F, 'report.json', { screens: [ed] }), 3200);
  const n = nextSteps(s.project()).next;
  assert.equal(n.id, 'figma-approve');
  assert.match(n.cmd, /approve\.mjs.* --figma/);
  assert.match(n.why, /s0 edited by hand in Figma: approve keeps the edit, or rebuild from the HTML with .*plan .* --force s0/);
});

test('next: a Figma check entry with no readback (edited by hand and kept, or not built) has no gate and names its way out', () => {
  const s = stage();
  ds(s.out, [screen(true)]);
  age(put(s.out, 'components.json', { components: [] }), 2500);
  const F = join(s.d, 'fig', 'figma');
  mkdirSync(F, { recursive: true });
  age(put(F, 'state.json', { batches: { 'batch-01': { status: 'done' } }, screens: { s0: { status: 'done' }, s1: { status: 'skippedEdited' }, s2: { status: 'failed' } } }), 3000);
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
  age(put(F, 'state.json', { batches: { 'batch-01': { status: 'pending' } }, screens: { s0: { status: 'pending' } } }), 3000);
  n = nextSteps(p).next;
  assert.equal(n.id, 'figma-plan');
  assert.match(n.why, /variables batch goes again/);
  // planned with it: on to send; the theme page edited after the plan: plan again
  age(put(F, 'state.json', { themes: { Dark: dark }, batches: { 'batch-01': { status: 'pending' } }, screens: { s0: { status: 'pending' } } }), 3000);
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
