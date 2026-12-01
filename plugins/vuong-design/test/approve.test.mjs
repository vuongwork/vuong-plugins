// R90: approve findings in report.html; Submit writes their allowlistDraft entries into the allowlist file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergeApprovals, startApproveServer, main } from '../core/approve.mjs';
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
