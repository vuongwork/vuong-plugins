import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, statSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { main, previewIds } from '../core/ids.mjs';
import { readRuns } from '../core/runs.mjs';
import { timed } from '../core/runs.mjs';
import { approve, readLedger, writeLedger } from '../core/ids-ledger.mjs';

const IR = JSON.parse(readFileSync(new URL('./fixtures/ids-screen.json', import.meta.url), 'utf8'));
const T = (id, tag, cls, text) => ({ id, kind: 'text', tag, cls, runs: [{ t: text }], kids: [] });
const F = (id, cls, kids) => ({ id, kind: 'frame', tag: 'div', cls, kids });
const second = (id) => ({ id, name: id, tree: F('n', 'screen', [F('n.0', 'head', [T('n.0.0', 'h1', 'title', 'Hello')]), F('n.1', 'body', [T('n.1.0', 'p', 'line', 'World'), T('n.1.1', 'p', 'foot', 'End')])]) });
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

function setup(screens, extra = {}) {
  const d = mkdtempSync(join(tmpdir(), 'vd-idscli-'));
  const out = join(d, 'out');
  mkdirSync(out);
  if (screens) writeFileSync(join(out, 'ir.json'), JSON.stringify({ screens }));
  const project = join(d, 'p.json');
  writeFileSync(project, JSON.stringify({ version: 1, html: 'a.html', out: 'out', ...extra }));
  return { d, out, project, ids: join(d, 'ids') };
}
const run = async (argv) => { const lines = [], errs = []; const code = await main(argv, { log: (s) => lines.push(s), err: (s) => errs.push(s) }); return { code, lines, errs }; };
const hashes = (dir) => Object.fromEntries(readdirSync(dir).sort().map((f) => [f, sha(join(dir, f))]));

test('two screens: two ledgers, _components, ids-report; stdout <= 15 lines; a second run changes no byte', async () => {
  const s = setup([IR.screens[0], second('XYZ01')]);
  try {
    const r = await run(['--project', s.project]);
    assert.equal(r.code, 0, r.errs.join('\n'));
    assert.ok(r.lines.length >= 1 && r.lines.length <= 15);
    assert.deepEqual(readdirSync(s.ids).sort(), ['ABC1002.json', 'XYZ01.json', '_components.json']);
    const rep = JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8'));
    assert.deepEqual(Object.keys(rep.screens).sort(), ['ABC1002', 'XYZ01']);
    assert.deepEqual(Object.keys(rep.screens.XYZ01), ['proposed', 'official', 'uncertain', 'gone']);
    assert.equal(rep.screens.XYZ01.proposed, 6);
    const before = hashes(s.ids), repHash = sha(join(s.out, 'ids-report.json'));
    const r2 = await run(['--project', s.project]);
    assert.equal(r2.code, 0);
    assert.deepEqual(hashes(s.ids), before);
    assert.equal(sha(join(s.out, 'ids-report.json')), repHash);
    assert.match(r2.lines.join('\n'), /all unchanged/);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('an HTML edit keeps the old IDs of an approved ledger (they stay official); the new node is proposed', async () => {
  const s = setup([second('XYZ01')]);
  try {
    await run(['--project', s.project]);
    const p = join(s.ids, 'XYZ01.json');
    writeLedger(s.ids, { screens: { XYZ01: approve(readLedger(s.ids).screens.XYZ01) } });
    const L = JSON.parse(readFileSync(p, 'utf8'));
    assert.ok(L.nodes.every((e) => e.status === 'official'));
    const ids = Object.fromEntries(L.nodes.map((e) => [e.node, e.id]));
    const scr = second('XYZ01');
    scr.tree.kids[1].kids = [T('n.1.0', 'p', 'intro', 'New'), T('n.1.1', 'p', 'line', 'World Changed'), T('n.1.2', 'p', 'foot', 'End')];
    writeFileSync(join(s.out, 'ir.json'), JSON.stringify({ screens: [scr] }));
    assert.equal((await run(['--project', s.project])).code, 0);
    const L2 = JSON.parse(readFileSync(p, 'utf8'));
    assert.equal(L2.nodes.find((e) => e.node === 'n.1.1').id, ids['n.1.0']);
    assert.equal(L2.nodes.find((e) => e.node === 'n.1.2').id, ids['n.1.1']);
    assert.equal(L2.nodes.find((e) => e.node === 'n.1.0').id.slice(-2), '03');
    assert.equal(L2.nodes.find((e) => e.node === 'n.1.0').status, 'proposed');
    for (const n of ['n.1.1', 'n.1.2']) assert.equal(L2.nodes.find((e) => e.node === n).status, 'official');
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('two screens with the same code after cleaning: exit 1, both raw ids named, nothing written', async () => {
  const s = setup([second('01'), second('S01')]);
  try {
    const r = await run(['--project', s.project]);
    assert.equal(r.code, 1);
    assert.match(r.errs.join('\n'), /'01'.*'S01'|'S01'.*'01'/);
    assert.equal(existsSync(s.ids), false);
    assert.equal(existsSync(join(s.out, 'ids-report.json')), false);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('no ir.json: exit 2, the message points at ds.mjs; no --out: exit 2', async () => {
  const s = setup(null);
  try {
    const r = await run(['--project', s.project]);
    assert.equal(r.code, 2);
    assert.match(r.errs.join('\n'), /ds\.mjs/);
    assert.equal((await run([])).code, 2);
    assert.equal((await run(['--bogus'])).code, 2);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('project key "ids" sets the ledger folder; the default is <project folder>/ids', async () => {
  const s = setup([second('XYZ01')], { ids: 'ledger/x' });
  try {
    assert.equal((await run(['--project', s.project])).code, 0);
    assert.ok(existsSync(join(s.d, 'ledger', 'x', 'XYZ01.json')));
    assert.equal(existsSync(s.ids), false);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
  const t = setup([second('XYZ01')]);
  try {
    await run(['--project', t.project]);
    assert.ok(existsSync(join(t.d, 'ids', 'XYZ01.json')));
  } finally { rmSync(t.d, { recursive: true, force: true }); }
});

test('stored loop answers reach the proposal: a dropped template is no loop on the next run', async () => {
  const s = setup([IR.screens[0]]);
  try {
    await run(['--project', s.project]);
    const p = join(s.ids, 'ABC1002.json');
    const L = JSON.parse(readFileSync(p, 'utf8'));
    const tabs = L.nodes.find((e) => e.node === 'n.3.0');
    assert.ok(tabs.copies.length, 'tabs start as a loop');
    L.loops.dropped = [tabs.id];
    writeFileSync(p, JSON.stringify(L));
    await run(['--project', s.project]);
    const L2 = JSON.parse(readFileSync(p, 'utf8'));
    assert.deepEqual(L2.loops.dropped, [tabs.id]);
    // the dropped template keeps its ID and everything below it; the two former copies get new proposed IDs; nothing waits
    const t0 = L2.nodes.find((e) => e.node === 'n.3.0');
    assert.deepEqual([t0.id, t0.loop, t0.copies.length], [tabs.id, null, 0]);
    assert.equal(L2.nodes.find((e) => e.node === 'n.3.0.0').id, L.nodes.find((e) => e.node === 'n.3.0.0').id);
    assert.deepEqual(L2.pending, []);
    for (const n of ['n.3.1', 'n.3.2']) { const e = L2.nodes.find((x) => x.node === n); assert.ok(e && e.status === 'proposed' && !L.nodes.some((o) => o.id === e.id), n); }
    assert.ok(L2.nodes.every((e) => e.copies.every((c) => !/^n\.3\./.test(c.node))), 'no tab is a copy');
    const rep = JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8'));
    assert.deepEqual(rep.screens.ABC1002.uncertain, []);
    assert.equal(rep.screens.ABC1002.loopsNotApplied, undefined);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('timed("ids") logs one runs.jsonl line', async () => {
  const s = setup([second('XYZ01')]);
  try {
    const argv = ['--project', s.project];
    await timed('ids', argv, () => main(argv, { log() {}, err() {} }));
    const rows = readRuns(join(s.out, 'runs.jsonl'));
    assert.deepEqual(rows.map((x) => x.tool), ['ids']);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('a loop answer for a node that is gone is reported as not applied; a broken ledger file exits 2 naming the file', async () => {
  const s = setup([second('XYZ01')]);
  try {
    await run(['--project', s.project]);
    const p = join(s.ids, 'XYZ01.json');
    const L = JSON.parse(readFileSync(p, 'utf8'));
    L.loops = { dropped: ['XYZ01-ZZ-99'] };
    writeFileSync(p, JSON.stringify(L));
    const r = await run(['--project', s.project]);
    assert.equal(r.code, 0);
    assert.match(r.lines.join('\n'), /1 loop answer\(s\) not applied/);
    assert.equal(JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')).screens.XYZ01.loopsNotApplied, 1);
    writeFileSync(p, '<<<<<<< HEAD\n{}');
    const b = await run(['--project', s.project]);
    assert.equal(b.code, 2);
    assert.ok(b.errs.join('\n').includes('XYZ01.json'));
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('ids: undropping a list retires the IDs the rows got as separate items; they are never given again', async () => {
  const s = setup([IR.screens[0]]);
  try {
    const save = (fn) => { const all = readLedger(s.ids); all.screens.ABC1002 = fn(all.screens.ABC1002); writeLedger(s.ids, all); };
    const get = () => readLedger(s.ids).screens.ABC1002;
    await run(['--project', s.project]);
    const tabs = get().nodes.find((e) => e.node === 'n.3.0');
    assert.ok(tabs.copies.length);
    save((L) => approve(L, {}));
    save((L) => approve(L, { loops: { dropped: [tabs.id], added: [] } }));
    await run(['--project', s.project]);
    save((L) => approve(L, {}));
    const split = get();
    const rows = ['n.3.1', 'n.3.2'].map((n) => split.nodes.find((e) => e.node === n));
    for (const r of rows) assert.ok(r && r.status === 'official', 'rows are separate official items');
    save((L) => approve(L, { loops: { dropped: [], added: [] } }));
    await run(['--project', s.project]);
    const L3 = get();
    for (const r of rows) assert.equal(L3.nodes.find((e) => e.id === r.id).status, 'deleted', r.id);
    const rep = JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')).screens.ABC1002;
    for (const r of rows) assert.ok(!rep.gone.includes(r.id), r.id);
    assert.deepEqual(rep.gone, []);
    const t = L3.nodes.find((e) => e.node === 'n.3.0');
    assert.deepEqual(t.copies.map((c) => c.node), ['n.3.1', 'n.3.2'], 'the rows are copies of the template again');
    for (const [c, v] of Object.entries(L3.sections)) assert.ok(v.next >= split.sections[c].next && v.nextL >= split.sections[c].nextL, c);
    assert.equal(L3.loops.undropped, undefined, 'the signal is cleared once the ids step has used it');
    assert.deepEqual(L3.loops.dropped, []);
    const before = hashes(s.ids);
    await run(['--project', s.project]);
    assert.deepEqual(hashes(s.ids), before, 'a second run changes no byte');
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('ids: rows are retired only on the explicit undrop signal; a hand change of loops leaves their IDs to be asked', async () => {
  const s = setup([IR.screens[0]]);
  try {
    const save = (fn) => { const all = readLedger(s.ids); all.screens.ABC1002 = fn(all.screens.ABC1002); writeLedger(s.ids, all); };
    const get = () => readLedger(s.ids).screens.ABC1002;
    await run(['--project', s.project]);
    const tabs = get().nodes.find((e) => e.node === 'n.3.0');
    save((L) => approve(L, { loopsDropped: [tabs.id] }));
    await run(['--project', s.project]);
    save((L) => approve(L, {}));
    const rows = ['n.3.1', 'n.3.2'].map((n) => get().nodes.find((e) => e.node === n).id);
    // the old page / a hand edit empties the list without the undrop signal
    save((L) => ({ ...L, loops: { dropped: [], added: [] } }));
    await run(['--project', s.project]);
    const rep = JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')).screens.ABC1002;
    for (const id of rows) assert.notEqual(get().nodes.find((e) => e.id === id).status, 'deleted', id);
    assert.ok(rows.every((id) => rep.gone.includes(id) || rep.uncertain.some((u) => u.candidates.includes(id))), 'asked on the page');
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('ids: an HTML edit that turns separate items into a repeat retires nothing', async () => {
  const split = JSON.parse(JSON.stringify(IR.screens[0]));
  const tabs = split.tree.kids.find((k) => k.id === 'n.3');
  tabs.kids.forEach((k, i) => { k.cls = `tab t${i}`; });
  const s = setup([split]);
  try {
    await run(['--project', s.project]);
    const all = readLedger(s.ids);
    all.screens.ABC1002 = approve(all.screens.ABC1002, {});
    writeLedger(s.ids, all);
    const before = readLedger(s.ids).screens.ABC1002.nodes.filter((e) => /^n\.3\./.test(e.node || '')).map((e) => e.id);
    assert.ok(before.length >= 3);
    writeFileSync(join(s.out, 'ir.json'), JSON.stringify({ screens: [IR.screens[0]] }));
    await run(['--project', s.project]);
    const L = readLedger(s.ids).screens.ABC1002;
    const rep = JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')).screens.ABC1002;
    assert.ok(L.pending.length || rep.gone.length, 'the old IDs are asked about on the page: ' + JSON.stringify([L.pending.length, rep.gone]));
    for (const id of before) assert.notEqual(L.nodes.find((e) => e.id === id).status, 'deleted', id);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('preview: dropping a list shows its new IDs, undropping shows the retired ones, toggling twice is zero; nothing is written', async () => {
  const s = setup(IR.screens);
  try {
    await run(['--project', s.project]);
    const save = (fn) => { const all = readLedger(s.ids); all.screens.ABC1002 = fn(all.screens.ABC1002); writeLedger(s.ids, all); };
    save((L) => approve(L, {}));
    const snap = () => Object.fromEntries(readdirSync(s.ids).map((f) => [f, [statSync(join(s.ids, f)).mtimeMs, readFileSync(join(s.ids, f), 'utf8')]]));
    const before = snap();
    const ir = JSON.parse(readFileSync(join(s.out, 'ir.json'), 'utf8'));
    const tpl = 'ABC1002-LI-L01';
    const prev = (ledger, body) => previewIds({ ir, components: null, ledger, hand: null, body });
    const L0 = readLedger(s.ids);
    // nothing changed: no new, no retired
    const same = prev(L0, { screens: { ABC1002: {} } }).ABC1002;
    assert.equal(same.new, 0); assert.equal(same.retired, 0);
    assert.equal(same.kept, L0.screens.ABC1002.nodes.filter((e) => e.status === 'official').length);
    // drop the list: the other rows get new IDs; the same result as really running the ids step
    const drop = prev(L0, { screens: { ABC1002: { loopsDropped: [tpl] } } }).ABC1002;
    const tplE = L0.screens.ABC1002.nodes.find((e) => e.id === tpl);
    assert.ok(drop.new >= tplE.copies.length, `new ${drop.new}`);
    assert.equal(drop.retired, 0);
    assert.equal(drop.pending, 0);
    assert.equal(typeof drop.ids[tplE.node], 'string');
    for (const c of tplE.copies) assert.ok(!drop.ids[c.node].includes('['), 'a dropped row is its own item');

    const same2 = prev(L0, { screens: { ABC1002: {} } }).ABC1002;
    assert.equal(same2.ids[tplE.copies[0].node], `${tpl} [${tplE.copies[0].i}]`);
    // really apply it in a copy of the folder: same number of new IDs, then undrop = retired
    const d2 = join(s.d, 'ids2'); cpSync(s.ids, d2, { recursive: true });
    const all = readLedger(d2); all.screens.ABC1002 = approve(all.screens.ABC1002, { loops: { dropped: [tpl], added: [] } }); writeLedger(d2, all);
    assert.equal((await run(['--out', s.out, '--ids', d2])).code, 0);
    const all2 = readLedger(d2); all2.screens.ABC1002 = approve(all2.screens.ABC1002, {}); writeLedger(d2, all2);
    const L1 = readLedger(d2);
    const realNew = L1.screens.ABC1002.nodes.filter((e) => !L0.screens.ABC1002.nodes.some((o) => o.id === e.id)).length;
    assert.equal(drop.new, realNew);
    // undrop on the approved ledger with the list dropped
    const figmaId = L1.screens.ABC1002.nodes.find((e) => e.node === tplE.copies[0].node);
    const L1f = { ...L1, screens: { ...L1.screens, ABC1002: { ...L1.screens.ABC1002, nodes: L1.screens.ABC1002.nodes.map((e) => (e.id === figmaId.id ? { ...e, figma: '1:2' } : e)) } } };
    const un = prev(L1f, { screens: { ABC1002: { loops: { dropped: [], added: [] } } } }).ABC1002;
    assert.equal(un.retired, realNew);
    assert.equal(un.retiredOfficial, realNew, 'the rows\' own IDs are official: the page confirms them');
    assert.deepEqual(un.retiredInFigma, [figmaId.id]);
    const L1p = { ...L1f, screens: { ...L1f.screens, ABC1002: { ...L1f.screens.ABC1002, nodes: L1f.screens.ABC1002.nodes.map((e) => (e.id === figmaId.id ? { ...e, status: 'proposed' } : e)) } } };
    const unP = prev(L1p, { screens: { ABC1002: { loops: { dropped: [], added: [] } } } }).ABC1002;
    assert.deepEqual(unP.retiredInFigma, [], 'only official IDs count as in Figma');
    assert.equal(unP.retired, realNew);
    assert.equal(unP.retiredOfficial, realNew - 1, 'a proposed ID retired is not counted as official');
    // a node added by hand (proposed) answered "Keep, no ID": retired, but no official ID
    const hand = { id: 'ABC1002-LI-90', kind: 'frame', status: 'proposed', parent: 'ABC1002-LI', loop: null, optional: false, fp: '', origin: 'figma', node: null, figma: '1:99', cmp: null, name: 'x', copies: [] };
    const L1h = { ...L1, screens: { ...L1.screens, ABC1002: { ...L1.screens.ABC1002, nodes: [...L1.screens.ABC1002.nodes, hand] } } };
    const sk = prev(L1h, { screens: { ABC1002: { deleted: [hand.id] } } }).ABC1002;
    assert.equal(sk.retired, 1);
    assert.equal(sk.retiredOfficial, 0);
    assert.equal(un.new, 0);
    // toggling twice (drop, then undrop on the state the preview made) is zero
    // drop (state { dropped: [tpl] }) then undrop, each through the ids step: the rows come back as copies, IDs retired
    // for the rows that were separate items; nothing new at the end of the round trip
    const dropped = prev(L0, { screens: { ABC1002: { loops: { dropped: [tpl], added: [] } } } });
    assert.equal(dropped.ABC1002.new, realNew, 'the loops state drops like the old key');
    const L0d = readLedger(d2); // the folder with the really dropped and approved state
    const back = prev(L0d, { screens: { ABC1002: { loops: { dropped: [], added: [] } } } }).ABC1002;
    assert.equal(back.new, 0); assert.equal(back.retired, realNew);
    for (const c of tplE.copies) assert.equal(back.ids[c.node], `${tpl} [${c.i}]`, 'the rows are copies of the template again');
    assert.deepEqual(snap(), before, 'no file written or touched');
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('runIdsOn refuses a screen whose code looks like a contract ID', async () => {
  const { runIdsOn } = await import('../core/ids.mjs');
  const ir = { screens: [second('AUTH-01'), second('SCR-02')] };
  assert.throws(() => runIdsOn({ ir, components: null, old: { screens: {}, components: { components: [] } } }),
    /screen 'SCR-02' gives the code 'SCR-02', which starts with the contract prefix 'SCR-'/);
});
