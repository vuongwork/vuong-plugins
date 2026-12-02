// R90: approve findings in report.html; Submit writes their allowlistDraft entries into the allowlist file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, utimesSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeApprovals, startApproveServer, main, dropKeptEntries } from '../core/approve.mjs';
import { renderReportHtml } from '../core/report-html.mjs';

const fp = { tag: 'div', cls: 'card', kids: 2, sibs: 3 };
const draft = (kind, node, width, extra) => ({ file: 'f.html', screen: 's0', node, width, kind, ...extra, fingerprint: fp, reason: '', approved: false });
const REPORT = {
  screens: [{
    summary: { file: 'f.html', screen: 's0', pass: false },
    gate: { pass: false, open: { roots: [], approvals: [], crops: [], cropsLinked: [{ id: 'n.4', width: 'A', root: 'n.5' }] } },
    report: { roots: [{ id: 'n.5', width: 'A', layer: 'norm', delta: [0, 1, 0, 0], why: ['y'] }, { id: 'n.6', width: 'B', layer: 'layout', delta: [1, 0, 0, 0], why: ['x'] }] },
    allowlistDraft: [
      draft('crop', 'n.3', 'A', { ratio: 0.2, peak: 48 }), draft('approval', 'n.2', 'B', { delta: [0, 3, 0, 0], why: ['y'] }),
      draft('root', 'n.5', 'A', { delta: [0, 1, 0, 0], why: ['y'] }), draft('root', 'n.6', 'B', { delta: [1, 0, 0, 0], why: ['x'] }),
      draft('crop', 'n.4', 'A', { ratio: 0.1, peak: 20 }),
    ],
  }],
};
const OLD = { file: 'f.html', screen: 's0', node: 'n.3', width: 'A', kind: 'crop', ratio: 0.1, peak: 10, fingerprint: fp, reason: 'old', approved: true };
const OTHER = { file: 'g.html', screen: 's1', node: 'n.9', width: 'B', kind: 'crop', ratio: 0.1, peak: 10, fingerprint: fp, reason: 'kept', approved: true };
const FILE = { about: 'kept', allowlist: [OLD, OTHER] };
const item = (kind, node, width, reason) => ({ file: 'f.html', screen: 's0', kind, node, width, ...(reason === undefined ? {} : { reason }) });

test('mergeApprovals saves the draft entries approved, replaces the same finding and keeps every other entry and key', () => {
  const r = mergeApprovals({ file: FILE, report: REPORT, approve: [item('crop', 'n.3', 'A', ' icon is 24 px now '), item('approval', 'n.2', 'B'), item('root', 'n.6', 'B', '')], today: '2026-11-27' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.saved, 3);
  assert.equal(r.file.about, 'kept');
  const list = r.file.allowlist;
  assert.equal(list.length, 4);
  assert.deepEqual(list[0], OTHER);
  assert.deepEqual(list[1], { ...REPORT.screens[0].allowlistDraft[0], reason: 'icon is 24 px now', approved: true });
  assert.equal(list[2].reason, 'approved in report.html 2026-11-27');
  assert.deepEqual(list[2].delta, [0, 3, 0, 0]);
  assert.equal(list[3].node, 'n.6');
  assert.deepEqual(FILE.allowlist, [OLD, OTHER], 'input not mutated');
  // a bare array file stays an array
  assert.ok(Array.isArray(mergeApprovals({ file: [], report: REPORT, approve: [item('crop', 'n.3', 'A')] }).file));
});

test('mergeApprovals is all or nothing: not open, an unexplained norm root, a linked crop or a bad item saves none', () => {
  const bad = [item('crop', 'n.7', 'A'), item('root', 'n.5', 'A'), item('crop', 'n.4', 'A'), { ...item('crop', 'n.3', 'C') }, item('crop', 'n.3', 'A', 'x'.repeat(501)), 'n.3'];
  for (const b of bad) {
    const r = mergeApprovals({ file: FILE, report: REPORT, approve: [item('approval', 'n.2', 'B'), b] });
    assert.equal(r.saved, 0);
    assert.equal(r.errors.length, 1, JSON.stringify(b));
    assert.equal(r.file, FILE);
  }
  assert.equal(mergeApprovals({ file: FILE, report: REPORT, approve: [] }).errors.length, 1);
  // a norm root on a real-Figma check (R83) can be approved
  const fig = structuredClone(REPORT); fig.screens[0].report.figmaReal = true;
  assert.deepEqual(mergeApprovals({ file: FILE, report: fig, approve: [item('root', 'n.5', 'A')] }).errors, []);
});

const summary = { file: 'f.html', screen: 's0', checked: 4, total: 4, unchecked: 0, unexplainedRoots: 1, needsApproval: 0, approvalMax: 0, crop: 1, cropLinked: 1, data: {}, flags: {}, skipped: [], allowed: 0, specBytes: 100, payloadOver50k: false, pixel: [0, 0], pass: false };
const it = (kind, id, x, o = {}) => ({ kind, id, width: 'A', node: 'div', proxy: 'layout proxy', src: null, box: null, x: { id, width: 'A', ...x }, flags: [], ...o });
const view = (items, screen = 's0') => ({ file: 'f.html', summary: { ...summary, screen }, items, data: [], unchecked: [], skipped: [], norm: { fontSubs: [], modelSubs: [], lineHeight: 0 }, mutations: null, W: [300, 420] });

test('report.html: an approve box on every finding that can be approved, a note on the others, the bar only when needed', () => {
  const items = [
    it('crop', 'n.3', { ratio: 0.2, diff: 10, peak: 48, sizeExplainedBy: 'norm' }, { approvable: true, normCause: ['n.3 paddingT 1 → 4 (GRID4)'] }),
    it('root', 'n.5', { delta: [0, 1, 0, 0], layer: 'norm' }, { approvable: false }),
    it('crop', 'n.4', { ratio: 0.1, diff: 5, peak: 20, root: 'n.5' }, { approvable: false }),
  ];
  const html = renderReportHtml({ screens: [view(items), view([it('crop', 'n.3', { ratio: 0.2, diff: 10, peak: 48, sizeExplainedBy: 'norm' }, { approvable: true })], 's1')] });
  assert.equal((html.match(/<input type="checkbox" class="ap">/g) || []).length, 1, 'the repeat on s1 has no box of its own');
  assert.match(html, /class="approve" data-file="f\.html" data-screen="s0" data-akind="crop" data-node="n\.3" data-width="A" data-anchor="[^"]+">/);
  // R96: a difference from a normalisation answer names that answer; no button ticks such items in bulk
  assert.match(html, /class="normcause">Caused by a normalisation answer, not by the build: <code>n\.3 paddingT 1 → 4 \(GRID4\)<\/code>/);
  assert.doesNotMatch(html, /ap-explained|data-explained/);
  assert.match(html, /class="item repeat" data-of="[^"]+" data-file="f\.html" data-screen="s1" data-akind="crop"/);
  assert.match(html, /Cannot be approved: a layout error the plugin must explain/);
  assert.match(html, /Approved together with the layout error on <code>n\.5<\/code>/);
  assert.match(html, /<div id="approvebar">[\s\S]*id="ap-submit"/);
  assert.match(html, /<input type="checkbox" id="ap-only"> show only items left to approve/);
  assert.equal((html.match(/<\/script>/g) || []).length, 3); // R109: the bar's script and the file lock, plus the pictures' Side by side / Compare
  assert.doesNotMatch(renderReportHtml({ screens: [view([items[1]])] }), /id="approvebar"/);
});

test('R101: small Figma-model approvals carry data-size=small for the bulk tick; large ones are marked and left out; norm-caused ones never', () => {
  const ap = (id, magnitude, o = {}) => it('approval', id, { delta: [magnitude, 0, 0, 0], why: ['w'], magnitude, explainedBy: 'figmaModel' }, { approvable: true, ...o });
  const html = renderReportHtml({ screens: [view([ap('n.1', 2.56), ap('n.2', 4), ap('n.3', 6), ap('n.4', 12), ap('n.5', 3, { normCause: ['n.5 w 1 → 4 (GRID4)'] })])] });
  const size = (id) => (html.match(new RegExp(`data-node="${id.replace('.', '\\.')}"[^>]*?data-anchor="[^"]+"(?: data-size="(\\w+)")?`)) || [])[1];
  assert.deepEqual(['n.1', 'n.2', 'n.3', 'n.4', 'n.5'].map(size), ['small', 'small', undefined, 'large', undefined]);
  assert.match(html, /class="approve large"[^>]*data-node="n\.4"/);
  assert.match(html, /Large: 12 px, over 8 px/);
  assert.match(html, /<button type="button" id="ap-small">Tick small Figma-model differences \(up to 4 px\)<\/button>/);
  assert.match(html, /dataset\.size==='small'/);
});

test('R101: a screen edited by hand in Figma: one open edited finding; an approved entry with the same sig keeps it (pass), another sig does not', async () => {
  const { gate, allowlistEntry } = await import('../core/pipeline.mjs');
  const tree = { id: 'n', tag: 'div', kids: [] };
  const where = { file: 'f.html', screen: 's0', tree };
  const report = { roots: [], needsApproval: [], crop: [], cropLinked: [], unchecked: ['n', 'n.0'], skipped: [], data: [], edited: { root: 'n', sig: 'abc' } };
  const g = gate(report, [], where);
  assert.equal(g.pass, false);
  assert.deepEqual(g.open.edited.map((x) => [x.id, x.sig]), [['n', 'abc']]);
  const draft = allowlistEntry('edited', g.open.edited[0], where);
  assert.deepEqual([draft.kind, draft.node, draft.width, draft.sig], ['edited', 'n', 'A', 'abc']);
  const merged = mergeApprovals({ file: { allowlist: [] }, report: { screens: [{ summary: { file: 'f.html', screen: 's0' }, gate: g, allowlistDraft: [draft] }] }, approve: [{ file: 'f.html', screen: 's0', kind: 'edited', node: 'n', width: 'A', reason: 'designer moved the CTA' }], today: '2026-11-29' });
  assert.deepEqual(merged.errors, []);
  const kept = gate(report, merged.file.allowlist, where);
  assert.equal(kept.pass, true, 'kept: unchecked nodes do not fail it');
  assert.equal(kept.allowed.edited[0].allowedBy, 'designer moved the CTA');
  // edited again: another frame signature, the old approval does not cover it
  assert.equal(gate({ ...report, edited: { root: 'n', sig: 'def' } }, merged.file.allowlist, where).pass, false);
  // a screen not edited is unaffected by an edited entry
  assert.equal(gate({ ...report, edited: undefined }, merged.file.allowlist, where).pass, false);
});

async function post(url, body, headers = {}) {
  const r = await fetch(new URL('approve', url), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: r.status, j: await r.json() };
}

test('server: GET serves report.html, POST merges into the allowlist with a backup, a bad item or another origin changes nothing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-approve-'));
  writeFileSync(join(dir, 'report.html'), '<!doctype html><p>report</p>');
  writeFileSync(join(dir, 'report.json'), JSON.stringify(REPORT));
  const path = join(dir, 'vd-allowlist.json');
  writeFileSync(path, JSON.stringify(FILE));
  const logs = [];
  const srv = await startApproveServer({ dir, allowlistPath: path, log: (s) => logs.push(s) });
  try {
    assert.match(await (await fetch(srv.url)).text(), /report/);
    const bad = await post(srv.url, { approve: [item('root', 'n.5', 'A')] });
    assert.equal(bad.status, 400);
    assert.match(bad.j.error, /norm root/);
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), FILE);
    assert.equal((await post(srv.url, { approve: [item('crop', 'n.3', 'A')] }, { origin: 'http://evil.example' })).status, 403);
    const ok = await post(srv.url, { approve: [item('crop', 'n.3', 'A', 'fine')] });
    assert.equal(ok.status, 200, JSON.stringify(ok.j));
    assert.equal(ok.j.saved, 1);
    assert.equal(ok.j.total, 2);
    assert.deepEqual(JSON.parse(readFileSync(`${path}.bak`, 'utf8')), FILE);
    const saved = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(saved.allowlist.find((e) => e.node === 'n.3').reason, 'fine');
    assert.match(logs.join('\n'), /saved 1 entry/);
    // the page asks which findings are in the file now (submitted since the report was made)
    const al = await (await fetch(new URL('allowlist', srv.url))).json();
    assert.deepEqual(al.entries.find((e) => e.file === 'f.html'), { file: 'f.html', screen: 's0', node: 'n.3', width: 'A', kind: 'crop' });
    assert.equal(al.entries.length, 2);
  } finally { await srv.close(); }
});

test('main: usage errors and a missing allowlist file is created on the first submit', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-approve-main-'));
  const logs = [];
  assert.equal((await main(['--out', dir], { log: (s) => logs.push(s), open: () => {} })).code, 2);
  assert.equal((await main(['--out', dir, '--allowlist', join(dir, 'a.json')], { log: (s) => logs.push(s), open: () => {} })).code, 2, 'no report yet');
  writeFileSync(join(dir, 'report.html'), '<p>r</p>');
  writeFileSync(join(dir, 'report.json'), JSON.stringify(REPORT));
  let opened = null;
  const r = await main(['--out', dir, '--allowlist', join(dir, 'a.json')], { log: (s) => logs.push(s), open: (u) => { opened = u; } });
  try {
    assert.equal(r.code, 0);
    assert.equal(opened, r.url);
    assert.match(logs.join('\n'), /created on the first submit/);
    assert.equal((await post(r.url, { approve: [item('crop', 'n.3', 'A')] })).status, 200);
    assert.equal(JSON.parse(readFileSync(join(dir, 'a.json'), 'utf8')).allowlist.length, 1);
    assert.ok(!existsSync(join(dir, 'a.json.bak')));
  } finally { await r.close(); }
});

test('R97 answerImpact: entries named by failing findings, per entry, allowlisted findings left out', async () => {
  const { answerImpact } = await import('../core/report-html.mjs');
  const v = (screen, items) => ({ summary: { screen }, items });
  const rows = answerImpact([
    v('s1', [{ normEntries: ['e1', 'e2'] }, { normEntries: ['e1'], allowedBy: 'ok' }]),
    v('s10', [{ normEntries: ['e1'] }]), v('s2', [{ normEntries: [] }, {}]),
  ]);
  assert.deepEqual(rows, [{ entry: 'e1', screens: ['s1', 's10'], findings: 2 }, { entry: 'e2', screens: ['s1'], findings: 1 }]);
});

test('R102: approving a figma check finding keeps the ds entry of the same node; GET /allowlist lists only the entries of the report\'s stage', async () => {
  const d = mkdtempSync(join(tmpdir(), 'vd-ap-stage-'));
  const fp = { tag: 'span', cls: '', text: 'x' };
  const draft = { file: 'f.html', screen: 's0', node: 'n.1', width: 'A', kind: 'approval', stage: 'figma', delta: [2.8, 0, -0.31, 0], why: [], fingerprint: fp, reason: '', approved: false };
  const dsEntry = { ...draft, delta: [2.8, 0, 0.69, 0], approved: true }; delete dsEntry.stage;
  const report = { screens: [{ summary: { file: 'f.html', screen: 's0' }, gate: { open: { roots: [], approvals: [], crops: [], cropsLinked: [] } }, report: { figmaReal: true }, allowlistDraft: [draft] }] };
  const r = mergeApprovals({ file: { allowlist: [dsEntry] }, report, approve: [{ file: 'f.html', screen: 's0', node: 'n.1', width: 'A', kind: 'approval' }], today: '2026-11-29' });
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.file.allowlist.map((e) => [e.stage || 'ds', e.delta[2]]), [['ds', 0.69], ['figma', -0.31]], 'both kept');
  writeFileSync(join(d, 'report.html'), '<p>r</p>');
  writeFileSync(join(d, 'report.json'), JSON.stringify(report));
  const al = join(d, 'vd-allowlist.json');
  writeFileSync(al, JSON.stringify({ allowlist: [dsEntry] }));
  const srv = await startApproveServer({ dir: d, allowlistPath: al });
  try {
    assert.deepEqual((await (await fetch(`${srv.url}allowlist`)).json()).entries, [], 'the ds entry is not a saved figma approval');
    writeFileSync(al, JSON.stringify(r.file));
    assert.deepEqual((await (await fetch(`${srv.url}allowlist`)).json()).entries.map((e) => e.node), ['n.1']);
  } finally { await srv.close(); }
});

test('R101 GET /allowlist: an entry made from another measurement of a finding still open is not reported as saved', async () => {
  const d = mkdtempSync(join(tmpdir(), 'vd-ap-stale-'));
  const fp = { tag: 'span', cls: '', text: 'x' };
  const draft = { file: 'f.html', screen: 's0', node: 'n.1', width: 'A', kind: 'approval', delta: [2.8, 0, -0.31, 0], why: [], fingerprint: fp, reason: '', approved: false };
  writeFileSync(join(d, 'report.html'), '<p>r</p>');
  writeFileSync(join(d, 'report.json'), JSON.stringify({ screens: [{ summary: { file: 'f.html', screen: 's0' }, gate: { open: { roots: [], approvals: [], crops: [], cropsLinked: [] } }, allowlistDraft: [draft] }] }));
  const al = join(d, 'vd-allowlist.json');
  const stale = { ...draft, delta: [2.8, 0, 0.69, 0], approved: true }, other = { ...draft, node: 'n.2', approved: true };
  writeFileSync(al, JSON.stringify({ allowlist: [stale, other] }));
  const srv = await startApproveServer({ dir: d, allowlistPath: al });
  try {
    const j = await (await fetch(`${srv.url}allowlist`)).json();
    assert.deepEqual(j.entries.map((e) => e.node), ['n.2'], 'the stale n.1 entry stays open');
    writeFileSync(al, JSON.stringify({ allowlist: [{ ...draft, approved: true }] }));
    assert.deepEqual((await (await fetch(`${srv.url}allowlist`)).json()).entries.map((e) => e.node), ['n.1'], 'the same numbers: saved');
  } finally { await srv.close(); }
});

test('R119 an item at width B with no picture shows the pictures of the same node at A; a large one without any says so', () => {
  const big = { explainedBy: 'figmaModel', magnitude: 20, delta: [0, 20, 0, 0] };
  const a = it('approval', 'n.7', big, { approvable: true, srcImg: 'data:image/png;base64,QQ==', simImg: 'data:image/png;base64,Qg==', src: [0, 0, 10, 10], box: [0, 0, 10, 30] });
  const b = it('approval', 'n.7', big, { approvable: true, width: 'B' });
  const lone = it('approval', 'n.9', big, { approvable: true, width: 'B' });
  const html = renderReportHtml({ screens: [{ ...view([a, b, lone]), figma: null }] });
  const blocks = html.split('<div class="item').slice(1);
  // A and B of n.7 are one item; the pictures are the ones at A
  const bBlock = blocks.find((x) => x.includes('n.7'));
  assert.equal(blocks.filter((x) => x.includes('data-node="n.7"') || x.includes('>n.7<')).length, 1);
  assert.match(bBlock, /at widths A and B \(300 px, 420 px\)/);
  assert.match(bBlock, /<span>HTML page<\/span>[\s\S]*<figcaption>at width A \(300 px\), node at/);
  assert.match(bBlock, /Look at the pictures before you tick it/);
  // B alone (its A twin allowlisted, so not paired): the pictures of A, said so
  const alone = renderReportHtml({ screens: [{ ...view([{ ...a, approvable: false, allowedBy: 'approved' }, b]), figma: null }] });
  assert.match(alone, /picture at width A: this width has no picture/);
  const lBlock = blocks.find((x) => x.includes('n.9'));
  assert.match(lBlock, /There is no picture of it: judge it by the numbers above/);
  assert.doesNotMatch(lBlock, /Look at the pictures/);
});

test('a finding at widths A and B is one item with one tick; the tick saves both entries', () => {
  const c = (w) => it('crop', 'n.3', { ratio: 0.2, diff: 10, peak: 48, width: w }, { approvable: true, width: w });
  const html = renderReportHtml({ screens: [view([c('A'), c('B')])] });
  assert.equal((html.match(/<input type="checkbox" class="ap">/g) || []).length, 1);
  assert.match(html, /Image mismatches \(crop fails\) \(2 at 1 node\)/);
  assert.match(html, /<span class="twin" hidden data-twin-of="[^"]+" data-file="f\.html" data-screen="s0" data-akind="crop" data-node="n\.3" data-width="B"><\/span>/);
  assert.match(html, /\.twin\[data-twin-of=/);
  assert.match(html, /20% of pixels differ[^<]*at width A[\s\S]*20% of pixels differ[^<]*at width B/);
});

test('a crop caused by a data finding on the node (or around it) cannot be approved; the verdict says what to do', async () => {
  const { screenView } = await import('../core/report-html.mjs');
  const report = { id: 's0', flags: [], data: [{ id: 'n.1', kind: 'unsupported', prop: 'text-shadow', expected: 'x', actual: 'not drawn' }], unchecked: [], uncheckedReasons: {}, skipped: [], tol: null };
  const entry = { screen: { id: 's0', W: [300, 420], tree: { id: 'n', kids: [] } }, report, layout: { A: { boxes: {} }, B: { boxes: {} } } };
  const crop = (id) => ({ id, width: 'A', ratio: 0.3, diff: 40, peak: 50 });
  const g = { open: { roots: [], approvals: [], crops: [crop('n.1'), crop('n.1.0'), crop('n.2')], cropsLinked: [] }, allowed: { roots: [], approvals: [], crops: [], cropsLinked: [] } };
  const v = await screenView(null, 'f.html', entry, g, { ...summary, crop: 3, cropLinked: 0, unexplainedRoots: 0, data: { unsupported: 1 } });
  assert.deepEqual(v.items.map((i) => [i.id, i.approvable]), [['n.1', false], ['n.1.0', false], ['n.2', true]]);
  const html = renderReportHtml({ screens: [v] });
  assert.match(html, /Cannot be approved: the difference comes from <code>text-shadow not drawn<\/code>/);
  assert.equal((html.match(/<input type="checkbox" class="ap">/g) || []).length, 1);
  assert.match(html, /3 image mismatches, 1 data finding\. 1 item below can be approved if the pictures look fine\. Fix the data findings in the HTML\./);
});

test('the header has a Review button that toggles show-only; nothing left is plain text', () => {
  const c = (w) => it('crop', 'n.3', { ratio: 0.2, diff: 10, peak: 48, width: w }, { approvable: true, width: w });
  const html = renderReportHtml({ screens: [view([c('A'), c('B'), it('crop', 'n.4', { ratio: 0.1, diff: 5, peak: 20 }, { approvable: true })])] });
  assert.match(html, /<button type="button" class="review" id="ap-jump" aria-pressed="false"[^>]*>Review <b>2<\/b> items →<\/button>/);
  assert.match(html, /jump\.addEventListener\('click'/);
  assert.match(renderReportHtml({ screens: [view([])] }), /<span class="review none">Nothing left to review<\/span>/);
});

test('header numbers over 0 are filter buttons; 0 stays text; screens and groups carry their kinds', () => {
  const c = it('crop', 'n.3', { ratio: 0.2, diff: 10, peak: 48 }, { approvable: true });
  const html = renderReportHtml({ screens: [view([c])] });
  assert.match(html, /<button type="button" class="stat filter bad" data-filter="fail"[^>]*><b>0\/1<\/b> screens pass/);
  assert.match(html, /<button type="button" class="stat filter warn" data-filter="crop"[^>]*><b>1<\/b> image mismatch<\/button>/);
  assert.match(html, /<span class="stat"><b>0<\/b> Figma-model differences/); // summary: needsApproval 0
  assert.match(html, /<section class="screen is-fail" id="[^"]+" data-kinds="crop">/);
  assert.match(html, /<details open data-group="crop">/);
  assert.match(html, /body\[data-filter="crop"\] section\.screen:not\(\[data-kinds~="crop"\]\)/);
});

// ---- plan 8 Task 5: the Figma approve page: Keep the Figma version / Rebuild from the HTML / I will fix it in Figma ----
const FIG = { status: 'done', root: '1:2', batch: 'b1', role: 'modelled', readback: null, shot: null, extra: [], proxyVsFigma: null, unread: [], effectsNotRead: null, fontMissing: [], unbound: [], errors: [], unsupported: [] };
const figView = (items, screen = 'S1') => ({ ...view(items, screen), figma: FIG });
const figAp = (id, magnitude = 3) => it('approval', id, { delta: [magnitude, 0, 0, 0], why: ['x'], magnitude, explainedBy: 'figmaModel' }, { approvable: true });

test('report.html of a Figma check: three choices per finding with the rebuild warning; the ds report keeps the checkboxes', () => {
  const html = renderReportHtml({ screens: [figView([figAp('n.1'), figAp('n.2', 12)])] });
  const boxes = html.split('<div class="approve').slice(1).filter((b) => /^[^>]*data-anchor=/.test(b));
  assert.equal(boxes.length, 2);
  for (const b of boxes) {
    const name = b.match(/data-anchor="([^"]+)"/)[1];
    for (const v of ['keep', 'rebuild', 'fix']) assert.match(b, new RegExp(`<label class="opt"><input type="radio" name="ap-${name}" value="${v}">`), v);
    assert.match(b, /Keep the Figma version/);
    assert.match(b, /Rebuild from the HTML/);
    assert.match(b, /I will fix it in Figma/);
    assert.match(b, /<p class="rebuild-warn" hidden>Rebuilds the whole screen S1: every hand edit on it is lost<span class="lost"><\/span><\/p>/);
    assert.match(b, /<span class="qstate">Not answered<\/span>/);
    assert.match(b, /class="reason"/);
  }
  assert.doesNotMatch(html, /class="ap"/);
  assert.doesNotMatch(html, /Tick at least one item first\./);
  assert.match(html, /<div id="ap-gate" role="alertdialog" aria-label="Findings not answered" hidden><\/div>/);
  assert.match(html, /<button type="button" id="ap-small">Choose Keep for small Figma-model mismatches \(up to 4 px\)<\/button>/);
  // the ds report: as before (R90)
  const ds = renderReportHtml({ screens: [view([figAp('n.1')])] });
  assert.match(ds, /<input type="checkbox" class="ap">/);
  assert.match(ds, /Tick at least one item first\./);
  assert.doesNotMatch(ds.split('</style>')[1], /type="radio"|rebuild-warn|ap-gate/, 'no radio, warning or gate outside the CSS');
  // a finding repeated on S2: Rebuild rebuilds both screens, and the warning names both
  const rep = renderReportHtml({ screens: [figView([figAp('n.1')]), figView([figAp('n.1')], 'S2')] });
  assert.match(rep, /<p class="rebuild-warn" hidden>Rebuilds the whole screens S1, S2 \(the finding repeats there\): every hand edit on them is lost<span class="lost"><\/span><\/p>/);
});

const FREP = (screens = ['S1', 'S2']) => ({
  screens: screens.map((s) => ({
    summary: { file: 'f.html', screen: s, pass: false },
    gate: { pass: false, open: { roots: [], approvals: [], crops: [], cropsLinked: [] } },
    report: { figmaReal: true, roots: [] },
    allowlistDraft: [{ file: 'f.html', screen: s, node: 'n.1', width: 'A', kind: 'approval', stage: 'figma', delta: [3, 0, 0, 0], why: ['x'], fingerprint: fp, reason: '', approved: false },
      { file: 'f.html', screen: s, node: 'n.2', width: 'A', kind: 'approval', stage: 'figma', delta: [3, 0, 0, 0], why: ['x'], fingerprint: fp, reason: '', approved: false }],
  })),
});
const fitem = (screen, node) => ({ file: 'f.html', screen, kind: 'approval', node, width: 'A' });

test('mergeRebuild: a screen of the report only; rebuild and keep on one screen is refused with the node named', async () => {
  const { mergeRebuild } = await import('../core/approve.mjs');
  const report = FREP();
  assert.deepEqual(mergeRebuild({ report, approve: [], rebuild: undefined }), { rebuild: null, errors: [] });
  assert.deepEqual(mergeRebuild({ report, approve: [fitem('S2', 'n.1')], rebuild: { screens: ['S1', 'S1'], components: [] } }), { rebuild: { screens: ['S1'], components: [] }, errors: [] });
  assert.deepEqual(mergeRebuild({ report, approve: [], rebuild: { screens: [] } }), { rebuild: null, errors: [] });
  assert.match(mergeRebuild({ report, approve: [], rebuild: { screens: ['S9'] } }).errors.join(), /S9: not a screen of this report/);
  for (const bad of [{ screens: 'S1' }, { screens: [1] }, { screens: ['S1'], components: ['ok', 2] }, 'S1', []]) {
    const r = mergeRebuild({ report, approve: [], rebuild: bad });
    assert.equal(r.rebuild, null, JSON.stringify(bad));
    assert.equal(r.errors.length, 1, JSON.stringify(bad));
  }
  const c = mergeRebuild({ report, approve: [fitem('S1', 'n.2'), fitem('S2', 'n.1')], rebuild: { screens: ['S1'] } });
  assert.deepEqual(c.errors, ['S1: rebuilding the screen drops the kept edit on n.2']);
  assert.equal(c.rebuild, null);
  // an empty approve list is allowed only when asked for
  assert.equal(mergeApprovals({ file: FILE, report, approve: [], allowEmpty: true }).errors.length, 0);
  assert.equal(mergeApprovals({ file: FILE, report, approve: [], allowEmpty: true }).saved, 0);
  assert.equal(mergeApprovals({ file: FILE, report, approve: [] }).errors.length, 1);
});

async function figServer(o = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vd-approve-fig-'));
  writeFileSync(join(dir, 'report.html'), o.html || '<!doctype html><p>report</p>');
  writeFileSync(join(dir, 'report.json'), JSON.stringify(FREP()));
  const path = join(dir, 'vd-allowlist.json');
  writeFileSync(path, JSON.stringify(FILE));
  const logs = [];
  const srv = await startApproveServer({ dir, allowlistPath: path, log: (s) => logs.push(s), ...o.opts });
  return { dir, path, logs, srv };
}

test('server (figma report): rebuild-only and fix-only submits are accepted; rebuild.json written; a conflict writes nothing; /rebuild-info names the hand IDs', async () => {
  const { dir, path, srv } = await figServer();
  const rb = join(dir, 'rebuild.json');
  const al0 = readFileSync(path, 'utf8');
  try {
    const a = await post(srv.url, { approve: [], rebuild: { screens: ['S1'], components: [] } });
    assert.equal(a.status, 200, JSON.stringify(a.j));
    assert.equal(a.j.saved, 0);
    assert.equal(a.j.rebuild, rb);
    assert.equal(a.j.next, null, 'no --project: no next step');
    const j = JSON.parse(readFileSync(rb, 'utf8'));
    assert.deepEqual([j.v, j.screens, j.components], [1, ['S1'], []]);
    assert.ok(!Number.isNaN(Date.parse(j.at)));
    // Task 6b: the report the choice was made on (its "generated"; this one has none: its mtime)
    assert.equal(j.report, statSync(join(dir, 'report.json')).mtimeMs);
    assert.equal(readFileSync(path, 'utf8'), al0, 'allowlist unchanged');
    assert.ok(!existsSync(`${path}.bak`));
    assert.ok(!existsSync(`${rb}.tmp`));
    const rb0 = readFileSync(rb, 'utf8');
    const f = await post(srv.url, { approve: [], fix: 2 });
    assert.equal(f.status, 200, JSON.stringify(f.j));
    assert.deepEqual([f.j.saved, f.j.fix, f.j.rebuild], [0, 2, null]);
    assert.equal(readFileSync(rb, 'utf8'), rb0);
    assert.ok(!existsSync(`${path}.bak`));
    const bad = await post(srv.url, { approve: [fitem('S1', 'n.1')], rebuild: { screens: ['S1'] } });
    assert.equal(bad.status, 400);
    assert.match(bad.j.error, /S1: rebuilding the screen drops the kept edit on n\.1/);
    assert.equal(readFileSync(path, 'utf8'), al0);
    assert.equal(readFileSync(rb, 'utf8'), rb0);
    assert.equal((await post(srv.url, { approve: [], fix: -1 })).status, 400);
    // keep and rebuild on different screens: both saved
    const both = await post(srv.url, { approve: [fitem('S2', 'n.1')], rebuild: { screens: ['S1'] }, fix: 1 });
    assert.equal(both.status, 200, JSON.stringify(both.j));
    assert.deepEqual([both.j.saved, both.j.fix], [1, 1]);
    assert.ok(existsSync(`${path}.bak`));
    // /rebuild-info: no state.json -> nothing; with a ledger holding an official hand ID on S1 -> named
    const ri = await (await fetch(`${srv.url}rebuild-info`)).json();
    assert.deepEqual([ri.lost, ri.pending], [{}, ['S1']], 'the rebuild list of the earlier Submits is pending');
    assert.equal(ri.at, JSON.parse(readFileSync(rb, 'utf8')).at, 'with the day it was chosen (the page names it)');
    const ids = join(dir, 'ids');
    mkdirSync(ids);
    writeFileSync(join(ids, 'S1.json'), JSON.stringify({ v: 1, screen: 'S1', nodes: [{ id: 'S1-DI-05', origin: 'figma', status: 'official' }, { id: 'S1-TX-01', origin: 'html', status: 'official' }] }));
    writeFileSync(join(dir, 'state.json'), JSON.stringify({ idsDir: 'ids' }));
    const ri2 = await (await fetch(`${srv.url}rebuild-info`)).json();
    assert.deepEqual([ri2.lost, ri2.pending], [{ S1: ['S1-DI-05'] }, ['S1']]);
  } finally { await srv.close(); }
  // started with a project: the reply names the next step (next.mjs); a project next.mjs cannot read only logs a line
  const withP = await figServer({ opts: { project: { path: join(dir, 'vd-project.json'), html: join(dir, 'missing.html') } } });
  try {
    const r = await post(withP.srv.url, { approve: [], fix: 1 });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(r.j.next.id, 'html');
  } finally { await withP.srv.close(); }
  const broken = await figServer({ opts: { project: { path: join(dir, 'vd-project.json'), get html() { throw new Error('unreadable'); } } } });
  try {
    const r = await post(broken.srv.url, { approve: [], fix: 1 });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.equal(r.j.next, null);
    assert.match(broken.logs.join('\n'), /next step not known/);
  } finally { await broken.srv.close(); }
});

test('browser: Figma approve page: Submit needs a choice per finding; rebuild warns; a conflict is named', { skip: process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core' }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const v = figView([figAp('n.1'), figAp('n.2')]);
  v.file = 'f.html';
  const html = renderReportHtml({ screens: [v] });
  const browser = await launchBrowser();
  const { dir, srv } = await figServer({ html });
  const ids = join(dir, 'ids');
  mkdirSync(ids);
  writeFileSync(join(ids, 'S1.json'), JSON.stringify({ v: 1, screen: 'S1', nodes: [{ id: 'S1-DI-05', origin: 'figma', status: 'official' }] }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ idsDir: 'ids' }));
  try {
    const errors = [];
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
    await page.goto(srv.url);
    const box = (n) => page.locator(`.approve[data-node="${n}"]`);
    assert.equal(await box('n.1').locator('span.qstate').textContent(), 'Not answered');
    await page.click('#ap-submit');
    assert.equal(await page.locator('#ap-gate').isVisible(), true);
    assert.match(await page.textContent('#ap-gate'), /2 findings not answered on S1: n\.1, n\.2 → Go to/);
    assert.ok(!existsSync(join(dir, 'rebuild.json')));
    await box('n.1').locator('input[value="rebuild"]').check();
    assert.equal(await box('n.1').locator('p.rebuild-warn').isVisible(), true);
    await page.waitForFunction(() => /S1-DI-05/.test(document.querySelector('.approve[data-node="n.1"] p.rebuild-warn').textContent));
    assert.equal(await box('n.1').locator('p.rebuild-warn').textContent(), 'Rebuilds the whole screen S1: every hand edit on it is lost, also the official IDs of nodes added by hand (S1-DI-05)');
    assert.equal(await box('n.1').locator('span.qstate').textContent(), 'Answered: Rebuild from the HTML');
    assert.match(await page.textContent('#ap-gate'), /1 finding not answered on S1: n\.2 → Go to/, 'the gate follows the answers');
    await box('n.2').locator('input[value="keep"]').check();
    assert.doesNotMatch(await page.textContent('#ap-gate'), /not answered/);
    await page.click('#ap-submit');
    assert.match(await page.textContent('#ap-gate'), /S1: rebuilding the screen drops the kept edit on n\.2/);
    assert.ok(!existsSync(join(dir, 'rebuild.json')));
    await box('n.2').locator('input[value="fix"]').check();
    await page.click('#ap-submit');
    await page.waitForFunction(() => /Next|Nothing saved|Saved/.test(document.getElementById('ap-msg').textContent));
    const msg = await page.textContent('#ap-msg');
    assert.match(msg, /rebuild/i, msg);
    assert.match(msg, /you will fix 1 in Figma/i, msg);
    assert.match(msg, /Next: run figma\.mjs plan with --force S1, then send and check again/, msg);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'rebuild.json'), 'utf8')).screens, ['S1']);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await srv.close(); }
});

test('browser: Figma approve page: the answered findings can be submitted while others wait; not while a choice conflicts', { skip: process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core' }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const v = figView([figAp('n.1'), figAp('n.2'), figAp('n.3')]);
  v.file = 'f.html';
  const browser = await launchBrowser();
  const { path, srv } = await figServer({ html: renderReportHtml({ screens: [v] }) });
  try {
    const errors = [];
    const page = await browser.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    const box = (n) => page.locator(`.approve[data-node="${n}"]`);
    await page.click('#ap-submit');
    assert.equal(await page.locator('#ap-anyway').count(), 0, 'nothing answered: nothing to send anyway');
    await box('n.1').locator('input[value="keep"]').check();
    await box('n.2').locator('input[value="rebuild"]').check();
    await page.click('#ap-submit');
    assert.match(await page.textContent('#ap-gate'), /1 finding not answered on S1: n\.3/);
    assert.equal(await page.locator('#ap-anyway').count(), 0, 'a keep and a rebuild on S1 conflict: no partial submit');
    assert.match(await page.textContent('#ap-msg'), /conflict/);
    await box('n.2').locator('input[value="fix"]').check();
    await page.click('#ap-submit');
    assert.match(await page.textContent('#ap-msg'), /1 finding without a choice/);
    await page.click('#ap-anyway');
    await page.waitForFunction(() => /Next|Saved|saved/.test(document.getElementById('ap-msg').textContent));
    const kept = JSON.parse(readFileSync(path, 'utf8')).allowlist.filter((e) => e.screen === 'S1');
    assert.deepEqual(kept.map((e) => e.node), ['n.1']);
    assert.equal(await box('n.3').locator('span.qstate').textContent(), 'Not answered');
    assert.equal(await box('n.3').locator('input[value="keep"]').isDisabled(), false, 'the unanswered one stays open');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await srv.close(); }
});

test('mergeRebuild and the server: keeps and rebuilds of earlier Submits count; a later rebuild joins the unused list; a used or older rebuild.json does not block', async () => {
  const { mergeRebuild } = await import('../core/approve.mjs');
  const report = FREP();
  assert.deepEqual(mergeRebuild({ report, approve: [], rebuild: { screens: ['S1'] }, saved: [{ screen: 'S1', node: 'n.1' }] }).errors,
    ['S1: rebuilding the screen drops the kept edit on n.1 (kept on an earlier Submit, in the allowlist)']);
  assert.deepEqual(mergeRebuild({ report, approve: [fitem('S2', 'n.2')], rebuild: undefined, pending: ['S2'] }).errors,
    ['S2: chosen to rebuild on an earlier Submit (rebuild.json); choose Rebuild or I will fix it in Figma for n.2']);
  assert.deepEqual(mergeRebuild({ report, approve: [fitem('S1', 'n.2')], rebuild: { screens: ['S2'] }, saved: [{ screen: 'S1', node: 'n.1' }], pending: ['S2'] }).errors, []);

  const { dir, path, srv } = await figServer();
  const rb = join(dir, 'rebuild.json');
  try {
    // Submit 1 keeps n.1 on S1; Submit 2 rebuilds S1: refused, nothing written
    assert.equal((await post(srv.url, { approve: [fitem('S1', 'n.1')] })).status, 200);
    const al1 = readFileSync(path, 'utf8');
    const r2 = await post(srv.url, { approve: [], rebuild: { screens: ['S1'] } });
    assert.equal(r2.status, 400);
    assert.match(r2.j.error, /S1: rebuilding the screen drops the kept edit on n\.1 \(kept on an earlier Submit, in the allowlist\)/);
    assert.ok(!existsSync(rb));
    assert.equal(readFileSync(path, 'utf8'), al1);
    // Submit 3 rebuilds S2; Submit 4 keeps n.2 on S2: refused, nothing written
    assert.equal((await post(srv.url, { approve: [], rebuild: { screens: ['S2'] } })).status, 200);
    const rb0 = readFileSync(rb, 'utf8');
    const r4 = await post(srv.url, { approve: [fitem('S2', 'n.2')] });
    assert.equal(r4.status, 400);
    assert.match(r4.j.error, /S2: chosen to rebuild on an earlier Submit \(rebuild\.json\); choose Rebuild or I will fix it in Figma for n\.2/);
    assert.equal(readFileSync(path, 'utf8'), al1);
    assert.equal(readFileSync(rb, 'utf8'), rb0);
    assert.deepEqual((await (await fetch(`${srv.url}rebuild-info`)).json()).pending, ['S2']);
    // a used rebuild.json (figma.mjs plan --force ran) blocks nothing
    writeFileSync(rb, JSON.stringify({ ...JSON.parse(rb0), used: '2026-12-01T00:00:00Z' }));
    assert.deepEqual((await (await fetch(`${srv.url}rebuild-info`)).json()).pending, []);
    assert.equal((await post(srv.url, { approve: [fitem('S2', 'n.2')] })).status, 200);
  } finally { await srv.close(); }
  // a later rebuild joins the unused list. Task 6b: a check run again (another report.json) where a screen of the list
  // still fails keeps it pending; once none of them fails any more (rebuilt, sent, checked) it is not pending
  const two = await figServer();
  const rb2 = join(two.dir, 'rebuild.json');
  try {
    assert.equal((await post(two.srv.url, { approve: [], rebuild: { screens: ['S1'] } })).status, 200);
    assert.equal((await post(two.srv.url, { approve: [], rebuild: { screens: ['S2'] } })).status, 200);
    assert.deepEqual(JSON.parse(readFileSync(rb2, 'utf8')).screens, ['S1', 'S2']);
    const old = new Date(Date.now() - 60000);
    utimesSync(rb2, old, old);
    const rep = FREP();
    writeFileSync(join(two.dir, 'report.json'), JSON.stringify({ ...rep, generated: '2026-12-01T09:00:00.000Z', screens: [rep.screens[0], { ...rep.screens[1], summary: { ...rep.screens[1].summary, pass: true } }] }));
    const still = await post(two.srv.url, { approve: [fitem('S1', 'n.1')] });
    assert.equal(still.status, 400, 'S1 still fails in the later check: the choice is still pending');
    assert.match(still.j.error, /S1: chosen to rebuild on an earlier Submit/);
    writeFileSync(join(two.dir, 'report.json'), JSON.stringify({ ...rep, generated: '2026-12-01T10:00:00.000Z', screens: rep.screens.map((x) => ({ ...x, summary: { ...x.summary, pass: true } })) }));
    assert.equal((await post(two.srv.url, { approve: [fitem('S1', 'n.1')] })).status, 200, 'the check ran after the rebuild and none of its screens fails');
  } finally { await two.srv.close(); }
});

// Fix round 1 of Task 6b: a pending rebuild can be cancelled (dropRebuild) in the Submit that keeps a finding of it
test('server (figma report): dropRebuild cancels screens of the pending rebuild.json before the keeps; all or nothing', async () => {
  const { dir, path, srv } = await figServer();
  const rb = join(dir, 'rebuild.json');
  try {
    assert.equal((await post(srv.url, { approve: [], rebuild: { screens: ['S1'] } })).status, 200);
    const al0 = readFileSync(path, 'utf8'), rb0 = readFileSync(rb, 'utf8');
    // refused, nothing written: not in rebuild.json, rebuilt in this Submit, not a list
    for (const [body, re] of [
      [{ approve: [fitem('S1', 'n.1')], dropRebuild: ['S2'] }, /S2: not in the rebuild chosen earlier \(rebuild\.json\)/],
      [{ approve: [], rebuild: { screens: ['S1'] }, dropRebuild: ['S1'] }, /S1: rebuilt in this Submit: its rebuild cannot be cancelled too/],
      [{ approve: [fitem('S1', 'n.1')], dropRebuild: 'S1' }, /"dropRebuild" must be a list of screens/],
      [{ approve: [fitem('S1', 'n.1'), { bad: 1 }], dropRebuild: ['S1'] }, /not an item/],
    ]) {
      const r = await post(srv.url, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.j.error, re);
      assert.equal(readFileSync(path, 'utf8'), al0);
      assert.equal(readFileSync(rb, 'utf8'), rb0);
    }
    // Keep on S1 with the cancel: saved, S1 gone from rebuild.json, the file deleted when empty
    const ok = await post(srv.url, { approve: [fitem('S1', 'n.1')], dropRebuild: ['S1'] });
    assert.equal(ok.status, 200, JSON.stringify(ok.j));
    assert.deepEqual([ok.j.saved, ok.j.cancelled], [1, ['S1']]);
    assert.ok(!existsSync(rb), 'nothing left: rebuild.json deleted');
    assert.ok(!existsSync(`${rb}.tmp`));
    assert.ok(JSON.parse(readFileSync(path, 'utf8')).allowlist.some((e) => e.screen === 'S1' && e.node === 'n.1' && e.approved === true));
    assert.deepEqual((await (await fetch(`${srv.url}rebuild-info`)).json()).pending, []);
    assert.equal((await post(srv.url, { approve: [fitem('S1', 'n.2')], dropRebuild: ['S1'] })).status, 400, 'no pending file any more');
  } finally { await srv.close(); }
  // two screens and a component: one cancelled, the rest kept with its "at" and "report"
  const two = await figServer();
  const rb2 = join(two.dir, 'rebuild.json');
  try {
    assert.equal((await post(two.srv.url, { approve: [], rebuild: { screens: ['S1', 'S2'], components: ['row'] } })).status, 200);
    const j0 = JSON.parse(readFileSync(rb2, 'utf8'));
    const r = await post(two.srv.url, { approve: [], fix: 1, dropRebuild: ['S2', 'cmp:row'] });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.deepEqual(r.j.cancelled, ['S2', 'cmp:row']);
    const j1 = JSON.parse(readFileSync(rb2, 'utf8'));
    assert.deepEqual([j1.screens, j1.components, j1.at, j1.report], [['S1'], [], j0.at, j0.report]);
  } finally { await two.srv.close(); }
});

test('browser: Figma approve page: Keep on a finding that repeats on a screen of a pending rebuild offers "Cancel the rebuild of S2"; Fix shows a notice with it', { skip: process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core' }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  // n.1 of S1 repeats on S2; S2 is chosen for a rebuild (its own findings show as on the rebuild list, see the next test)
  const html = renderReportHtml({ screens: [figView([figAp('n.1'), figAp('n.2')]), figView([figAp('n.1')], 'S2')] });
  const browser = await launchBrowser();
  const { dir, path, srv } = await figServer({ html });
  writeFileSync(join(dir, 'rebuild.json'), JSON.stringify({ v: 1, screens: ['S2'], components: [], at: '2026-12-01T03:00:00.000Z', report: statSync(join(dir, 'report.json')).mtimeMs }));
  try {
    const errors = [];
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    await page.waitForLoadState('networkidle');
    const box = (n) => page.locator(`.approve[data-node="${n}"]`);
    // Fix on n.1: the notice next to the choice names the pending rebuild of its repeat's screen and the date, with the button
    await box('n.1').locator('input[value="fix"]').check();
    const note = box('n.1').locator('.rebuild-pending');
    assert.equal(await note.isVisible(), true);
    assert.match(await note.textContent(), /S2 is still chosen for a rebuild on 2026-12-01: next\.mjs will rebuild it/);
    assert.equal(await note.locator('button.cancel-rebuild').textContent(), 'Cancel the rebuild of S2');
    // Keep on n.1 (kept on S2 too): Submit names the conflict with the button; nothing written
    await box('n.1').locator('input[value="keep"]').check();
    await box('n.2').locator('input[value="fix"]').check();
    await page.click('#ap-submit');
    assert.match(await page.textContent('#ap-gate'), /S2: chosen to rebuild on an earlier Submit \(rebuild\.json\)/);
    const btn = page.locator('#ap-gate button.cancel-rebuild');
    assert.equal(await btn.count(), 1);
    assert.equal(await btn.textContent(), 'Cancel the rebuild of S2');
    assert.ok(existsSync(join(dir, 'rebuild.json')));
    await btn.click();
    await page.waitForFunction(() => /Cancelled/.test(document.getElementById('ap-msg').textContent));
    assert.match(await page.textContent('#ap-msg'), /Cancelled the rebuild of S2\./);
    assert.match(await page.textContent('#ap-msg'), /Saved 2 entries/);
    assert.ok(!existsSync(join(dir, 'rebuild.json')));
    assert.ok(JSON.parse(readFileSync(path, 'utf8')).allowlist.some((e) => e.screen === 'S2' && e.node === 'n.1'));
    assert.equal(await note.isVisible(), false, 'no pending rebuild any more');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await srv.close(); }
});

test('browser: Figma approve page: Rebuild of a repeated finding warns for every screen; after a reload the findings of a screen to rebuild show as on the rebuild list, with Cancel', { skip: process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core' }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const html = renderReportHtml({ screens: [figView([figAp('n.1'), figAp('n.2')]), figView([figAp('n.1')], 'S2')] });
  const browser = await launchBrowser();
  const { dir, srv } = await figServer({ html });
  const ids = join(dir, 'ids');
  mkdirSync(ids);
  writeFileSync(join(ids, 'S1.json'), JSON.stringify({ v: 1, screen: 'S1', nodes: [{ id: 'S1-DI-05', origin: 'figma', status: 'official' }] }));
  writeFileSync(join(ids, 'S2.json'), JSON.stringify({ v: 1, screen: 'S2', nodes: [{ id: 'S2-DI-01', origin: 'figma', status: 'official' }] }));
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ idsDir: 'ids' }));
  try {
    const errors = [];
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    const box = (n) => page.locator(`.approve[data-screen="S1"][data-node="${n}"]`);
    await box('n.1').locator('input[value="rebuild"]').check();
    await page.waitForFunction(() => /S2-DI-01/.test(document.querySelector('.approve[data-node="n.1"] p.rebuild-warn').textContent));
    assert.equal(await box('n.1').locator('p.rebuild-warn').textContent(),
      'Rebuilds the whole screens S1, S2 (the finding repeats there): every hand edit on them is lost, also the official IDs of nodes added by hand (S1: S1-DI-05; S2: S2-DI-01)');
    await box('n.2').locator('input[value="fix"]').check();
    await page.click('#ap-submit');
    await page.waitForFunction(() => /Next/.test(document.getElementById('ap-msg').textContent));
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'rebuild.json'), 'utf8')).screens, ['S1', 'S2']);
    // reload: the findings of S1 (in the unused rebuild.json) show as on the rebuild list, counted as saved, each with
    // its Cancel; Submit has nothing to send
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('.approve.done').length === 2);
    for (const n of ['n.1', 'n.2']) {
      assert.match(await box(n).locator('.saved-note').textContent(), /on the list to rebuild from the HTML \(rebuild\.json\)/);
      assert.equal(await box(n).locator('span.qstate').textContent(), 'Answered: Rebuild from the HTML');
      assert.equal(await box(n).locator('button.cancel-rebuild').textContent(), 'Cancel the rebuild of S1');
    }
    assert.equal(await page.textContent('#ap-count'), '0 of 0 answered; 2 saved');
    await page.click('#ap-submit');
    assert.equal(await page.locator('#ap-gate').isVisible(), false);
    assert.equal(await page.textContent('#ap-msg'), 'Nothing to submit: every finding is saved.');
    assert.ok(!existsSync(`${join(dir, 'vd-allowlist.json')}.bak`), 'nothing sent');
    // Cancel: S1 leaves rebuild.json (S2 stays); its findings need a choice again
    await box('n.2').locator('button.cancel-rebuild').click();
    await page.waitForFunction(() => /Cancelled/.test(document.getElementById('ap-msg').textContent));
    assert.match(await page.textContent('#ap-msg'), /^Cancelled the rebuild of S1\. Its findings need a choice again\./);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'rebuild.json'), 'utf8')).screens, ['S2']);
    for (const n of ['n.1', 'n.2']) {
      assert.equal(await box(n).locator('span.qstate').textContent(), 'Not answered');
      assert.equal(await box(n).locator('button.cancel-rebuild').count(), 0);
      assert.equal(await box(n).locator('input[value="keep"]').isDisabled(), false);
    }
    assert.equal(await page.textContent('#ap-count'), '0 of 2 answered');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await srv.close(); }
});

// ---- plan 8 Task 5b: "Rebuild anyway: drop the kept entries for <S>" ----
test('server dropKept: a rebuild over keeps saved earlier is refused without it; with it the figma keeps of that screen go (backup) and rebuild.json is written', async () => {
  const { dir, path, srv } = await figServer();
  const rb = join(dir, 'rebuild.json');
  try {
    assert.equal((await post(srv.url, { approve: [fitem('S1', 'n.1'), fitem('S2', 'n.1')] })).status, 200);
    const al1 = readFileSync(path, 'utf8'), bak1 = readFileSync(`${path}.bak`, 'utf8');
    const no = await post(srv.url, { approve: [], rebuild: { screens: ['S1'] } });
    assert.equal(no.status, 400);
    assert.equal(readFileSync(path, 'utf8'), al1);
    assert.equal(readFileSync(`${path}.bak`, 'utf8'), bak1);
    assert.ok(!existsSync(rb));
    const ok = await post(srv.url, { approve: [], rebuild: { screens: ['S1'] }, dropKept: ['S1'] });
    assert.equal(ok.status, 200, JSON.stringify(ok.j));
    assert.deepEqual(ok.j.dropped, [{ file: 'f.html', screen: 'S1', node: 'n.1', width: 'A', kind: 'approval' }]);
    assert.equal(ok.j.backup, `${path}.bak`);
    const list = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(list.about, 'kept');
    assert.ok(!list.allowlist.some((e) => e.screen === 'S1' && e.stage === 'figma'), 'no figma keep on S1');
    assert.ok(list.allowlist.some((e) => e.screen === 'S2' && e.node === 'n.1'), 'the S2 keep stays');
    assert.deepEqual([OLD, OTHER].map((e) => list.allowlist.some((x) => x.node === e.node && x.file === e.file)), [true, true], 'other entries kept');
    assert.equal(readFileSync(`${path}.bak`, 'utf8'), al1, '.bak holds the old file');
    assert.deepEqual(JSON.parse(readFileSync(rb, 'utf8')).screens, ['S1']);
    // dropKept for a screen not rebuilt, or without rebuild: refused
    assert.equal((await post(srv.url, { approve: [], rebuild: { screens: ['S1'] }, dropKept: ['S2'] })).status, 400);
    assert.equal((await post(srv.url, { approve: [], fix: 1, dropKept: ['S2'] })).status, 400);
  } finally { await srv.close(); }
});

test('server dropKept: a keep in the same body stays a conflict; a ds-stage entry is never dropped', async () => {
  const { dir, path, srv } = await figServer();
  try {
    assert.equal((await post(srv.url, { approve: [fitem('S1', 'n.1')] })).status, 200);
    const al1 = readFileSync(path, 'utf8'), bak1 = readFileSync(`${path}.bak`, 'utf8');
    const r = await post(srv.url, { approve: [fitem('S1', 'n.2')], rebuild: { screens: ['S1'] }, dropKept: ['S1'] });
    assert.equal(r.status, 400);
    assert.match(r.j.error, /S1: rebuilding the screen drops the kept edit on n\.2/);
    assert.equal(readFileSync(path, 'utf8'), al1);
    assert.equal(readFileSync(`${path}.bak`, 'utf8'), bak1);
    assert.ok(!existsSync(join(dir, 'rebuild.json')));
  } finally { await srv.close(); }
  // a ds-stage entry on S2 (no figma keep): dropKept S2 drops nothing, the allowlist is not written
  const two = await figServer();
  const ds = { file: 'f.html', screen: 'S2', node: 'n.1', width: 'A', kind: 'approval', delta: [3, 0, 0, 0], why: ['x'], fingerprint: fp, reason: 'ds', approved: true };
  writeFileSync(two.path, JSON.stringify({ allowlist: [ds] }));
  const al0 = readFileSync(two.path, 'utf8');
  try {
    const r = await post(two.srv.url, { approve: [], rebuild: { screens: ['S2'] }, dropKept: ['S2'] });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    assert.deepEqual(r.j.dropped, []);
    assert.equal(readFileSync(two.path, 'utf8'), al0, 'the ds entry stays');
    assert.ok(!existsSync(`${two.path}.bak`));
  } finally { await two.srv.close(); }
});

test('browser: Figma approve page: Rebuild over a keep saved earlier offers "Rebuild anyway"; pressing it drops the keep and saves the rebuild', { skip: process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core' }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const html = renderReportHtml({ screens: [figView([figAp('n.1'), figAp('n.2')])] });
  const browser = await launchBrowser();
  const { dir, path, srv } = await figServer({ html });
  try {
    const errors = [];
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url);
    const box = (n) => page.locator(`.approve[data-node="${n}"]`);
    // Submit 1: keep n.1, fix n.2
    await box('n.1').locator('input[value="keep"]').check();
    await box('n.2').locator('input[value="fix"]').check();
    await page.click('#ap-submit');
    await page.waitForFunction(() => /Saved 1 entries/.test(document.getElementById('ap-msg').textContent));
    // reload: n.1 shows as saved; rebuild for n.2 meets the saved keep
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.approve[data-node="n.1"]').classList.contains('done'));
    await box('n.2').locator('input[value="rebuild"]').check();
    await page.click('#ap-submit');
    assert.match(await page.textContent('#ap-gate'), /S1: rebuilding the screen drops the kept edit on n\.1 \(kept on an earlier Submit, in the allowlist\)/);
    const btn = page.locator('#ap-gate button.drop-kept');
    assert.equal(await btn.count(), 1);
    assert.equal(await btn.textContent(), 'Rebuild anyway: drop the kept entries for S1');
    assert.ok(!existsSync(join(dir, 'rebuild.json')));
    await btn.click();
    await page.waitForFunction(() => /Dropped/.test(document.getElementById('ap-msg').textContent));
    assert.match(await page.textContent('#ap-msg'), new RegExp(`Dropped 1 kept entry on S1 \\(backup ${path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.bak\\)\\.`));
    assert.equal(await page.locator('#ap-gate').isVisible(), false);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, 'rebuild.json'), 'utf8')).screens, ['S1']);
    assert.ok(!JSON.parse(readFileSync(path, 'utf8')).allowlist.some((e) => e.screen === 'S1' && e.stage === 'figma'));
    // reload: the kept finding is no longer shown as kept; S1 is in rebuild.json, so it shows as on the rebuild list
    await page.reload();
    await page.waitForFunction(() => /Rebuilds/.test(document.querySelector('.approve[data-node="n.1"] p.rebuild-warn').textContent));
    await page.waitForLoadState('networkidle');
    assert.match(await box('n.1').locator('.saved-note').textContent(), /^ on the list to rebuild from the HTML \(rebuild\.json\)$/);
    assert.equal(await box('n.1').locator('span.qstate').textContent(), 'Answered: Rebuild from the HTML');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await srv.close(); }
});

test('dropKeptEntries: the figma keep of a dropped screen goes, the ds entry of the same node and the other screens stay', () => {
  const rep = FREP();
  const d = rep.screens[0].allowlistDraft[0];
  const fig = { ...d, reason: 'kept in Figma', approved: true };
  const ds = { ...d, stage: undefined, reason: 'ds', approved: true };
  delete ds.stage;
  const figS2 = { ...rep.screens[1].allowlistDraft[0], reason: 'S2', approved: true };
  const file = { about: 'kept', allowlist: [ds, fig, figS2, OTHER] };
  const r = dropKeptEntries({ file, report: rep, screens: ['S1'] });
  assert.deepEqual(r.dropped, [{ file: 'f.html', screen: 'S1', node: 'n.1', width: 'A', kind: 'approval' }]);
  assert.equal(r.file.about, 'kept');
  assert.deepEqual(r.file.allowlist, [ds, figS2, OTHER]);
  // nothing to drop: the same object back; a ds report drops nothing
  assert.equal(dropKeptEntries({ file, report: rep, screens: [] }).file, file);
  assert.deepEqual(dropKeptEntries({ file, report: REPORT, screens: ['S1'] }).dropped, []);
  // an array file stays an array
  assert.deepEqual(dropKeptEntries({ file: [ds, fig], report: rep, screens: ['S1'] }).file, [ds]);
});

test('server (figma report): a dropKept that is not a list is refused with its message, nothing written', async () => {
  const { dir, path, srv } = await figServer();
  const al0 = readFileSync(path, 'utf8');
  try {
    for (const dropKept of [{}, 5, 'S1']) {
      const r = await post(srv.url, { approve: [], rebuild: { screens: ['S1'] }, dropKept });
      assert.equal(r.status, 400, JSON.stringify(dropKept));
      assert.match(r.j.error, /"dropKept" must be a list of screens/);
      assert.doesNotMatch(r.j.error, /is not a function/);
    }
    assert.equal(readFileSync(path, 'utf8'), al0);
    assert.ok(!existsSync(join(dir, 'rebuild.json')));
  } finally { await srv.close(); }
});

test('server (ds report): rebuild, fix and dropRebuild are refused, nothing written (no rebuild.json nobody reads)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-approve-'));
  writeFileSync(join(dir, 'report.html'), '<!doctype html><p>report</p>');
  writeFileSync(join(dir, 'report.json'), JSON.stringify(REPORT));
  const path = join(dir, 'vd-allowlist.json');
  writeFileSync(path, JSON.stringify(FILE));
  const al0 = readFileSync(path, 'utf8');
  const srv = await startApproveServer({ dir, allowlistPath: path });
  try {
    for (const [body, re] of [
      [{ approve: [item('crop', 'n.3', 'A')], rebuild: { screens: ['s0'] } }, /"rebuild" is only for a check on real Figma/],
      [{ approve: [], rebuild: { screens: ['s0'] } }, /"rebuild" is only for a check on real Figma/],
      [{ approve: [item('crop', 'n.3', 'A')], fix: 1 }, /"fix" is only for a check on real Figma/],
      [{ approve: [], dropRebuild: ['s0'] }, /"dropRebuild" is only for a check on real Figma/],
    ]) {
      const r = await post(srv.url, body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.j.error, re);
      assert.equal(readFileSync(path, 'utf8'), al0);
      assert.ok(!existsSync(join(dir, 'rebuild.json')));
      assert.ok(!existsSync(`${path}.bak`));
    }
    // the ds approve still works
    assert.equal((await post(srv.url, { approve: [item('crop', 'n.3', 'A')] })).status, 200);
  } finally { await srv.close(); }
});

test('server (figma report): the keeps not saved after the rebuild was cancelled: 500 that says the cancel happened', async () => {
  const { dir, path, srv } = await figServer();
  const rb = join(dir, 'rebuild.json');
  try {
    assert.equal((await post(srv.url, { approve: [], rebuild: { screens: ['S1'] } })).status, 200);
    const al0 = readFileSync(path, 'utf8');
    mkdirSync(`${path}.tmp`); // the allowlist cannot be written
    const r = await post(srv.url, { approve: [fitem('S1', 'n.1')], dropRebuild: ['S1'] });
    assert.equal(r.status, 500, JSON.stringify(r.j));
    assert.match(r.j.error, /^cancelled the rebuild of S1 already; the keeps were not saved: /);
    assert.ok(!existsSync(rb), 'the cancel was written');
    assert.equal(readFileSync(path, 'utf8'), al0);
  } finally { await srv.close(); }
  // with a rebuild in the same body the cancel is not written before the keeps: a failed keep save says nothing about it
  const two = await figServer();
  const rb2 = join(two.dir, 'rebuild.json');
  try {
    assert.equal((await post(two.srv.url, { approve: [], rebuild: { screens: ['S1'] } })).status, 200);
    const rb0 = readFileSync(rb2, 'utf8');
    mkdirSync(`${two.path}.tmp`);
    const r = await post(two.srv.url, { approve: [fitem('S1', 'n.1')], rebuild: { screens: ['S2'] }, dropRebuild: ['S1'] });
    assert.equal(r.status, 400, JSON.stringify(r.j));
    assert.doesNotMatch(r.j.error, /cancelled the rebuild/);
    assert.equal(readFileSync(rb2, 'utf8'), rb0, 'rebuild.json not changed');
  } finally { await two.srv.close(); }
});
