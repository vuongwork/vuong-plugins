import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { main } from '../core/ids.mjs';
import { readRuns } from '../core/runs.mjs';
import { timed } from '../core/runs.mjs';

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

test('an HTML edit keeps the old IDs; an official ID stays', async () => {
  const s = setup([second('XYZ01')]);
  try {
    await run(['--project', s.project]);
    const p = join(s.ids, 'XYZ01.json');
    const L = JSON.parse(readFileSync(p, 'utf8'));
    const ids = Object.fromEntries(L.nodes.map((e) => [e.node, e.id]));
    const scr = second('XYZ01');
    scr.tree.kids[1].kids = [T('n.1.0', 'p', 'intro', 'New'), T('n.1.1', 'p', 'line', 'World Changed'), T('n.1.2', 'p', 'foot', 'End')];
    writeFileSync(join(s.out, 'ir.json'), JSON.stringify({ screens: [scr] }));
    assert.equal((await run(['--project', s.project])).code, 0);
    const L2 = JSON.parse(readFileSync(p, 'utf8'));
    assert.equal(L2.nodes.find((e) => e.node === 'n.1.1').id, ids['n.1.0']);
    assert.equal(L2.nodes.find((e) => e.node === 'n.1.2').id, ids['n.1.1']);
    assert.equal(L2.nodes.find((e) => e.node === 'n.1.0').id.slice(-2), '03');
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
    // the three tabs are separate nodes now, not copies; the old template ID has 3 candidates, so they wait for an answer
    assert.deepEqual(L2.pending.filter((x) => /^n\.3\.\d$/.test(x.node)).map((x) => x.node), ['n.3.0', 'n.3.1', 'n.3.2']);
    assert.ok(L2.nodes.every((e) => e.copies.every((c) => !/^n\.3\./.test(c.node))), 'no tab is a copy');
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
