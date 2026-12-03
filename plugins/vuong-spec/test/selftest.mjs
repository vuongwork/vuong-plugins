// Self test of the vuong-spec scripts on test/fixture (a made-up package: 1 slide, 1 Q&A sheet, 1 icon, 1 skipped and
// 1 private picture with one OCR line) and two hand-written drafts. No model.
// Run: node --test plugins/vuong-spec/test/selftest.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const HERE = dirname(fileURLToPath(import.meta.url));
const CORE = join(HERE, '..', 'core');
const FIX = join(HERE, 'fixture');

function project({ drafts = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'vuong-spec-'));
  cpSync(join(FIX, 'intake'), join(dir, 'intake'), { recursive: true });
  writeFileSync(join(dir, 'spec.config.json'), JSON.stringify({ intake: 'intake', language: 'en' }));
  if (drafts) { mkdirSync(join(dir, 'spec-work', 'drafts'), { recursive: true }); cpSync(join(FIX, 'drafts'), join(dir, 'spec-work', 'drafts'), { recursive: true }); }
  return dir;
}
function run(dir, script, ...args) {
  const r = spawnSync(process.execPath, [join(CORE, script), ...args, '--config', join(dir, 'spec.config.json')], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
}
const J = (dir, rel) => JSON.parse(readFileSync(join(dir, rel), 'utf8'));
const W = (dir, rel, d) => writeFileSync(join(dir, rel), JSON.stringify(d, null, 2));
function full(dir) {
  for (const s of ['split.mjs', 'merge.mjs']) { const r = run(dir, s); assert.equal(r.code, 0, `${s}: ${r.out}`); }
  return run(dir, 'gate.mjs');
}
const ids = (R) => [...R.reqs.flatMap((r) => [r.id, ...r.acs.map((a) => a.id)]), ...R.nfrs.map((n) => n.id), ...R.questions.map((q) => q.id)];

test('bước 1: thiếu file hoặc gate intake không PASS thì dừng và in tên file', () => {
  const dir = project();
  assert.equal(run(dir, 'check-input.mjs').code, 0);
  W(dir, 'intake/gate.json', { ...J(dir, 'intake/gate.json'), result: 'FAIL' });
  const r = run(dir, 'check-input.mjs');
  assert.equal(r.code, 1); assert.match(r.out, /gate\.json: result = FAIL/);
  rmSync(join(dir, 'intake', 'images.json'));
  assert.match(run(dir, 'check-input.mjs').out, /thiếu .*images\.json/);
  rmSync(dir, { recursive: true });
});

test('bước 2: 2 phần; ảnh riêng tư và dòng OCR của nó không nằm trong phần nào', () => {
  const dir = project({ drafts: false });
  const r = run(dir, 'split.mjs');
  assert.equal(r.code, 0, r.out);
  const idx = J(dir, 'spec-work/parts/index.json');
  assert.equal(idx.parts.length, 2);
  const all = readdirSync(join(dir, 'spec-work', 'parts')).filter((n) => n.endsWith('.md')).map((n) => readFileSync(join(dir, 'spec-work', 'parts', n), 'utf8')).join('\n');
  for (const x of ['SRC-aaaa1111-L01-5', 'Private badge text', 's001_002.png']) assert.ok(!all.includes(x), x);
  const sr = J(dir, 'spec-work/script-reasons.json');
  assert.equal(sr['SRC-aaaa1111-L01-5'].reason, 'image-pii');
  assert.equal(sr['SRC-aaaa1111-L01-5-T1'].reason, 'image-pii');
  assert.equal(sr['SRC-aaaa1111-L01-4'].reason, 'image-icon');
  rmSync(dir, { recursive: true });
});

test('bước 4 đến 7: gate đạt; đối chiếu đủ 16 dòng có lý do; 3 NFR bảo mật mặc định kèm câu hỏi', () => {
  const dir = project();
  const g = full(dir);
  assert.equal(g.code, 0, g.out);
  const R = J(dir, 'spec/requirements.json');
  assert.deepEqual(R.reqs.map((r) => r.id), ['REQ-001', 'REQ-002']);
  assert.deepEqual(R.reqs[1].sources, ['SRC-bbbb2222-S01-5', 'SRC-bbbb2222-S01-6']);
  assert.equal(R.reqs[1].source, 'SRC-bbbb2222-S01-5', 'source = một ID, phần tử đầu của sources');
  assert.equal(R.nfrs.filter((n) => n.category === 'security').length, 3);
  for (const n of R.nfrs) assert.ok(R.questions.some((q) => q.refs?.includes(n.id) && q.status === 'open'), n.id);
  const cov = J(dir, 'spec-work/coverage.json').rows;
  assert.equal(cov.length, 16);
  assert.ok(cov.every((c) => c.reason));
  assert.equal(run(dir, 'render.mjs').code, 0);
  const md = readFileSync(join(dir, 'spec', 'requirements.md'), 'utf8');
  for (const h of ['## 1. Bối cảnh', '## 3. REQ', '## 4. AC', '## 5. NFR', '## 6. Ghi chú cho thiết kế', '## 7. Đối chiếu mục nguồn', '## 8. Câu hỏi cho khách', '## 9. Đề xuất thêm glossary']) assert.ok(md.includes(h), h);
  rmSync(dir, { recursive: true });
});

test('chạy lại không đổi nguồn: requirements.json giống hệt, mọi ID giữ nguyên', () => {
  const dir = project();
  full(dir);
  const a = readFileSync(join(dir, 'spec', 'requirements.json'), 'utf8');
  full(dir);
  assert.equal(readFileSync(join(dir, 'spec', 'requirements.json'), 'utf8'), a);
  rmSync(dir, { recursive: true });
});

test('xoá một đoạn nguồn rồi chạy lại: REQ của đoạn đó dropped, giữ số; mục mới lấy số tiếp theo', () => {
  const dir = project();
  full(dir);
  const before = J(dir, 'spec/requirements.json');
  const u = J(dir, 'intake/units.json');
  u.units = u.units.filter((x) => x.id !== 'SRC-aaaa1111-L01-2');
  W(dir, 'intake/units.json', u);
  W(dir, 'intake/gate.json', { ...J(dir, 'intake/gate.json'), units: u.units.length });
  const g = full(dir);
  assert.equal(g.code, 0, g.out);
  const after = J(dir, 'spec/requirements.json');
  const r1 = after.reqs.find((r) => r.id === 'REQ-001');
  assert.equal(r1.status, 'dropped');
  assert.ok(r1.acs.every((a) => a.status === 'dropped'));
  assert.deepEqual(ids(after).sort(), ids(before).sort(), 'không mất ID nào');
  assert.equal(after.reqs.find((r) => r.id === 'REQ-002').status, 'active');
  // a new REQ never reuses REQ-001
  const d = J(dir, 'spec-work/drafts/part-01.json');
  d.reqs = [{ ...J(dir, 'spec-work/drafts/part-02.json').reqs[0], tmp: 'R1', priority: 'Should', source: ['SRC-aaaa1111-L01-3'] }];
  d.units = [{ id: 'SRC-aaaa1111-L01-1', class: 'heading' }, { id: 'SRC-aaaa1111-L01-3', class: 'requirement', refs: ['R1'] }];
  W(dir, 'spec-work/drafts/part-01.json', d);
  full(dir);
  const again = J(dir, 'spec/requirements.json');
  assert.ok(again.reqs.some((r) => r.id === 'REQ-003' && r.status === 'active'));
  assert.equal(again.reqs.find((r) => r.id === 'REQ-001').status, 'dropped');
  rmSync(dir, { recursive: true });
});

test('gate bắt lỗi và chỉ đúng chỗ: REQ không AC, REQ không vai, Must còn câu hỏi mở, đoạn nguồn không có dòng đối chiếu', () => {
  const base = project();
  full(base);
  const cases = [
    ['REQ không AC', (d) => { const R = J(d, 'spec/requirements.json'); R.reqs[0].acs = []; W(d, 'spec/requirements.json', R); }, /REQ-001/, 'req-ac'],
    ['REQ không vai', (d) => { const R = J(d, 'spec/requirements.json'); delete R.reqs[0].roles; W(d, 'spec/requirements.json', R); }, /REQ-001/, 'role'],
    ['Must còn câu hỏi mở', (d) => { const R = J(d, 'spec/requirements.json'); R.questions[0].refs.push('REQ-002'); W(d, 'spec/requirements.json', R); }, /REQ-002/, 'must-q'],
    ['đoạn không có dòng đối chiếu', (d) => { const c = J(d, 'spec-work/coverage.json'); c.rows = c.rows.filter((x) => x.id !== 'SRC-aaaa1111-L01-3'); W(d, 'spec-work/coverage.json', c); }, /SRC-aaaa1111-L01-3/, 'coverage'],
  ];
  for (const [name, edit, re, check] of cases) {
    const dir = mkdtempSync(join(tmpdir(), 'vuong-spec-'));
    cpSync(base, dir, { recursive: true });
    edit(dir);
    const r = run(dir, 'gate.mjs', '--reset');
    assert.equal(r.code, 1, name);
    assert.match(r.out, re, name);
    const g = J(dir, 'spec-work/gate.json');
    assert.ok(g.rows.some((x) => x.check === check), `${name}: ${JSON.stringify(g.rows)}`);
    const part = g.rows.find((x) => x.check === check).part;
    assert.ok(part && existsSync(join(dir, 'spec-work', 'gate', `${part}.md`)), `${name}: file lỗi của phần`);
    rmSync(dir, { recursive: true });
  }
  rmSync(base, { recursive: true });
});

test('câu hỏi bỏ đi: status dropped kèm droppedReason, giữ ID; gate coi là không mở; gate bắt source ghép nhiều ID', () => {
  const dir = project();
  full(dir);
  const q1 = J(dir, 'spec/requirements.json').questions.find((q) => q.id === 'Q-001');
  assert.equal(q1.status, 'open');
  // the writer no longer emits the question
  const d = J(dir, 'spec-work/drafts/part-02.json');
  d.questions = []; d.nfrs[0].questions = []; d.nfrs[0].target = '95% of screens open under 2 s with 50 users';
  d.units = d.units.map((u) => (u.class === 'question' ? { id: u.id, class: 'nfr', refs: ['N1'] } : u));
  W(dir, 'spec-work/drafts/part-02.json', d);
  const g = full(dir);
  assert.equal(g.code, 0, g.out);
  const R = J(dir, 'spec/requirements.json');
  const q = R.questions.find((x) => x.id === 'Q-001');
  assert.equal(q.status, 'dropped');
  assert.match(q.droppedReason, /writer không còn sinh/);
  assert.equal(R.questions.filter((x) => x.id === 'Q-001').length, 1);
  assert.equal(run(dir, 'render.mjs').code, 0);
  assert.match(readFileSync(join(dir, 'spec', 'requirements.md'), 'utf8'), /Q-001 \| dropped .*Lý do bỏ: writer không còn sinh/);
  // a dropped question pointing at a Must REQ does not block it
  R.questions.find((x) => x.id === 'Q-001').refs = ['REQ-002'];
  W(dir, 'spec/requirements.json', R);
  assert.equal(run(dir, 'gate.mjs').code, 0);
  // old style "source" with joined IDs is caught
  R.reqs[1].source = R.reqs[1].sources.join(', ');
  W(dir, 'spec/requirements.json', R);
  const bad = run(dir, 'gate.mjs');
  assert.equal(bad.code, 1); assert.match(bad.out, /"source" phải là đúng một ID/);
  rmSync(dir, { recursive: true });
});

test('gate: sau 3 vòng không đạt thì báo chuyển người', () => {
  const dir = project();
  full(dir);
  const R = J(dir, 'spec/requirements.json'); delete R.reqs[0].roles; W(dir, 'spec/requirements.json', R);
  run(dir, 'gate.mjs', '--reset'); run(dir, 'gate.mjs');
  const r = run(dir, 'gate.mjs');
  assert.match(r.out, /chuyển người/);
  rmSync(dir, { recursive: true });
});

test('check-draft: thiếu vai, thiếu AC bất thường, chữ cấm, Must kèm câu hỏi, đoạn chưa phân loại', () => {
  const dir = project();
  run(dir, 'split.mjs');
  const d = J(dir, 'spec-work/drafts/part-02.json');
  d.reqs[0].roles = [];
  d.reqs[0].acs = [{ kind: 'normal', text: 'Given a valid code When search Then results' }];
  d.reqs[0].questions = ['Q1'];
  d.units.pop();
  W(dir, 'spec-work/drafts/part-02.json', d);
  const r = run(dir, 'check-draft.mjs', 'part-02');
  assert.equal(r.code, 1);
  for (const re of [/vai người dùng/, /AC bất thường/, /"valid"/, /Must còn câu hỏi mở/, /1 đoạn chưa phân loại/]) assert.match(r.out, re);
  rmSync(dir, { recursive: true });
});

test('giữ câu trả lời của khách và approvedBy khi nội dung không đổi; xoá approvedBy khi nội dung đổi', () => {
  const dir = project();
  full(dir);
  const R = J(dir, 'spec/requirements.json');
  R.questions[0].status = 'answered'; R.questions[0].answer = '95% under 2 s with 50 users';
  W(dir, 'spec/requirements.json', R);
  full(dir);
  const R2 = J(dir, 'spec/requirements.json');
  assert.equal(R2.questions[0].status, 'answered');
  R2.approvedBy = 'BA, 2026-12-03'; W(dir, 'spec/requirements.json', R2);
  full(dir);
  assert.equal(J(dir, 'spec/requirements.json').approvedBy, 'BA, 2026-12-03');
  const d = J(dir, 'spec-work/drafts/part-01.json'); d.reqs[0].title = 'Cancel an order in status NEW'; W(dir, 'spec-work/drafts/part-01.json', d);
  const m = run(dir, 'merge.mjs');
  assert.match(m.out, /approvedBy .* đã bị xoá/);
  assert.equal(J(dir, 'spec/requirements.json').approvedBy, undefined);
  rmSync(dir, { recursive: true });
});
