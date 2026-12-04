// Tests of the vuong-arch scripts on test/fixture (a made-up project: 2 modules, 3 active REQ + 1 dropped, 4 NFR,
// 1 design note, 1 extra item, 1 customer constraint) and the hand-written draft test/fixture/draft.json.
// Each case copies the fixture to a temp folder, runs the CLI steps, breaks one thing, checks the gate points at it.
// Run: node --test plugins/vuong-arch/test/selftest.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { numbersIn, unsourcedNumbers } from '../core/lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FIX = join(HERE, 'fixture');
const CORE = join(HERE, '..', 'core');
const CONTRACTS = join(HERE, '..', 'contracts');

function project() {
  const dir = mkdtempSync(join(tmpdir(), 'vuong-arch-'));
  cpSync(join(FIX, 'spec'), join(dir, 'spec'), { recursive: true });
  cpSync(join(FIX, 'arch.config.json'), join(dir, 'arch.config.json'));
  return dir;
}
const run = (dir, script, ...args) => {
  const r = spawnSync(process.execPath, [join(CORE, script), '--config', join(dir, 'arch.config.json'), ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr };
};
const draftFix = () => JSON.parse(readFileSync(join(FIX, 'draft.json'), 'utf8'));
const putDraft = (dir, edit) => { const d = draftFix(); if (edit) edit(d); writeFileSync(join(dir, 'arch-work/draft.json'), JSON.stringify(d, null, 2)); };
const editJson = (p, fn) => { const d = JSON.parse(readFileSync(p, 'utf8')); fn(d); writeFileSync(p, JSON.stringify(d, null, 2)); };
const gateJson = (dir) => JSON.parse(readFileSync(join(dir, 'arch-work/gate.json'), 'utf8'));
// Full run (steps 2-5) with the fixture draft, optionally edited.
function fullRun(dir, edit) {
  assert.equal(run(dir, 'brief.mjs').code, 0);
  putDraft(dir, edit);
  assert.equal(run(dir, 'merge.mjs').code, 0);
  return run(dir, 'gate.mjs');
}
const snapshot = (dir) => {
  const out = {};
  const walk = (rel) => { for (const n of readdirSync(join(dir, rel), { withFileTypes: true })) { const r = join(rel, n.name); if (n.isDirectory()) walk(r); else out[r] = readFileSync(join(dir, r), 'utf8'); } };
  walk('arch');
  return out;
};

test('numbersIn: bỏ ID, gộp cách viết của cùng một số', () => {
  assert.deepEqual(numbersIn('REQ-012 và NFR-003, Q-ARCH-001, DN-2, CST-1').map((n) => n.canon), []);
  assert.deepEqual(numbersIn('1.000.000 và 1,000,000 và 1000000').map((n) => n.canon), ['1000000', '1000000', '1000000']);
  assert.deepEqual(numbersIn('02 máy, 1,5 giờ, 99.9%').map((n) => n.canon), ['2', '1.5', '99.9']);
  const texts = new Map([['NFR-001', '95% request dưới 500 ms với 50 người dùng']]);
  assert.deepEqual(unsourcedNumbers('đáp ứng 50 người dùng, 500 ms', ['NFR-001'], texts), []);
  assert.deepEqual(unsourcedNumbers('8 vCPU, 16 GB', ['NFR-001'], texts), ['8', '16']);
});

test('Bước 1: chưa duyệt thì dừng, --draft thì chạy; thiếu file, sai schema, thiếu modules bị báo', () => {
  const dir = project();
  assert.equal(run(dir, 'check-input.mjs').code, 1);
  assert.match(run(dir, 'check-input.mjs').out, /approvedBy/);
  assert.equal(run(dir, 'check-input.mjs', '--draft').code, 0);
  editJson(join(dir, 'spec/requirements.json'), (j) => { j.approvedBy = 'Tech lead, 2026-12-03'; });
  assert.equal(run(dir, 'check-input.mjs').code, 0);
  editJson(join(dir, 'spec/requirements.json'), (j) => { delete j.modules; j.reqs[0].priority = 'Could'; });
  const r = run(dir, 'check-input.mjs');
  assert.equal(r.code, 1); assert.match(r.out, /modules/); assert.match(r.out, /sai schema/);
  rmSync(join(dir, 'spec/requirements.json'));
  assert.match(run(dir, 'check-input.mjs').out, /không có .*requirements\.json/);
  rmSync(dir, { recursive: true });
});

test('Chạy trọn luồng: gate đạt; đủ 4 loại file và questions.json; module nghiệp vụ trùng requirements; bản nháp ghi rõ', () => {
  const dir = project();
  const g = fullRun(dir);
  assert.equal(g.code, 0, g.out);
  for (const f of ['code.config.json', 'tech-solution.md', 'coding-convention.md', 'questions.json']) assert.ok(existsSync(join(dir, 'arch', f)), f);
  assert.deepEqual(readdirSync(join(dir, 'arch/adr')).sort(), ['ADR-001-stack-profile.md', 'ADR-002-ha-backup.md', 'ADR-003-auth.md']);
  const cc = JSON.parse(readFileSync(join(dir, 'arch/code.config.json'), 'utf8'));
  assert.deepEqual(cc.modules.filter((m) => !m.technical).map((m) => m.id), ['order', 'report']);
  assert.equal(cc.profile, 'nestjs-drizzle-postgres');
  assert.equal(cc.draft, true);
  assert.match(readFileSync(join(dir, 'arch/tech-solution.md'), 'utf8'), /BẢN NHÁP/);
  const s = gateJson(dir).stats;
  assert.deepEqual([s.proposal, s.na, s.question, s.adrs, s.questions, s.nfrNoAdr, s.unsourcedNumbers], [13, 3, 2, 3, 3, 1, 0]);
  assert.match(g.out, /CẢNH BÁO \[nfr-adr\] NFR-004/);
  const q = JSON.parse(readFileSync(join(dir, 'arch/questions.json'), 'utf8')).questions;
  assert.deepEqual(q.map((x) => x.id), ['Q-ARCH-001', 'Q-ARCH-002', 'Q-ARCH-003']);
  rmSync(dir, { recursive: true });
});

test('Chạy lại không đổi input: chế độ bổ sung, không cần writer, mọi file arch giữ nguyên từng byte', () => {
  const dir = project();
  assert.equal(fullRun(dir).code, 0);
  const before = snapshot(dir);
  const b = run(dir, 'brief.mjs');
  assert.match(b.out, /chế độ bổ sung/); assert.match(b.out, /KHÔNG CẦN WRITER/);
  assert.equal(run(dir, 'merge.mjs').code, 0);
  assert.equal(run(dir, 'gate.mjs').code, 0);
  assert.deepEqual(snapshot(dir), before);
  rmSync(dir, { recursive: true });
});

test('Ghép hai lần cùng nháp (chế độ khởi tạo): số ADR và Q-ARCH giữ nguyên', () => {
  const dir = project();
  assert.equal(fullRun(dir).code, 0);
  const before = snapshot(dir);
  assert.equal(run(dir, 'merge.mjs').code, 0);
  assert.deepEqual(snapshot(dir), before);
  rmSync(dir, { recursive: true });
});

test('Gate bắt lỗi: NFR không ADR (không ghi nfrNoAdr)', () => {
  const dir = project();
  const g = fullRun(dir, (d) => { d.nfrNoAdr = []; });
  assert.equal(g.code, 1);
  const rows = gateJson(dir).rows;
  assert.deepEqual(rows.map((r) => [r.check, r.where.split(' ')[0]]), [['nfr-adr', 'NFR-004']]);
  rmSync(dir, { recursive: true });
});

test('Gate bắt lỗi: hạng mục trống, kể cả hạng mục thêm của dự án', () => {
  const dir = project();
  fullRun(dir, (d) => { d.items = d.items.filter((x) => !['backup', 'printing'].includes(x.key)); });
  const rows = gateJson(dir).rows;
  assert.deepEqual(rows.map((r) => r.where), ['items.backup', 'items.printing']);
  rmSync(dir, { recursive: true });
});

test('Gate bắt lỗi: profile rỗng trong code.config.json', () => {
  const dir = project();
  assert.equal(fullRun(dir).code, 0);
  editJson(join(dir, 'arch/code.config.json'), (j) => { j.profile = ''; });
  assert.equal(run(dir, 'gate.mjs').code, 1);
  const rows = gateJson(dir).rows;
  assert.equal(rows.length, 1, JSON.stringify(rows));
  assert.equal(rows[0].check, 'tech'); assert.match(rows[0].reason, /thiếu profile/);
  rmSync(dir, { recursive: true });
});

test('Gate bắt lỗi: module nghiệp vụ bị đổi tên trong code.config.json', () => {
  const dir = project();
  assert.equal(fullRun(dir).code, 0);
  editJson(join(dir, 'arch/code.config.json'), (j) => { j.modules[1].id = 'reporting'; });
  assert.equal(run(dir, 'gate.mjs').code, 1);
  const rows = gateJson(dir).rows.filter((r) => r.check === 'module');
  assert.deepEqual(rows.map((r) => r.reason.match(/(thiếu module nghiệp vụ report|module reporting không có)/)?.[1]), ['thiếu module nghiệp vụ report', 'module reporting không có']);
  rmSync(dir, { recursive: true });
});

test('Gate bắt lỗi: số không có ID nguồn, ID trỏ tới REQ đã bỏ, module kỹ thuật trùng ID nghiệp vụ', () => {
  const dir = project();
  const g = fullRun(dir, (d) => {
    d.items.find((x) => x.key === 'sizing').answer = 'proposal';
    Object.assign(d.items.find((x) => x.key === 'sizing'), { text: 'Hai máy 8 vCPU, 16 GB RAM', refs: ['NFR-001'], required: '50 người dùng', provided: '8 vCPU' });
    d.items.find((x) => x.key === 'reports').refs = ['REQ-004'];
    d.techModules.push({ id: 'order', name: 'x', refs: ['NFR-003'] });
  });
  assert.equal(g.code, 1);
  const rows = gateJson(dir).rows;
  assert.ok(rows.some((r) => r.check === 'number' && r.where === 'items.sizing' && /8, 16$/.test(r.reason.split('. ')[0])), JSON.stringify(rows));
  assert.ok(rows.some((r) => r.where === 'items.reports' && /REQ-004, ID này đã bỏ/.test(r.reason)));
  assert.ok(rows.some((r) => r.where === 'techModules.order' && /trùng ID module nghiệp vụ/.test(r.reason)));
  assert.equal(gateJson(dir).stats.unsourcedNumbers, 2);
  rmSync(dir, { recursive: true });
});

test('Câu Q-ARCH- còn mở: gate vuong-arch vẫn đạt, ready.mjs chặn module và chỉ đúng file', () => {
  const dir = project();
  assert.equal(fullRun(dir).code, 0);
  const r = spawnSync(process.execPath, [join(CONTRACTS, 'ready.mjs'), 'order', '--root', dir, '--json'], { encoding: 'utf8' });
  const g = JSON.parse(r.stdout).groups.find((x) => x.name === 'Câu hỏi mở (vuong-spec, vuong-arch)');
  assert.ok(g.rows.some((x) => x.id === 'Q-ARCH-001' && x.file === 'arch/questions.json'), JSON.stringify(g.rows));
  // the person answers: status and answer are kept by the next merge
  editJson(join(dir, 'arch/questions.json'), (j) => { j.questions[0].status = 'answered'; j.questions[0].answer = 'Dữ liệu nhỏ'; });
  assert.equal(run(dir, 'merge.mjs').code, 0);
  const q = JSON.parse(readFileSync(join(dir, 'arch/questions.json'), 'utf8')).questions[0];
  assert.deepEqual([q.id, q.status, q.answer], ['Q-ARCH-001', 'answered', 'Dữ liệu nhỏ']);
  rmSync(dir, { recursive: true });
});

test('Chế độ bổ sung: thêm module; profile và ADR Accepted giữ từng byte; module mới vào code.config.json', () => {
  const dir = project();
  assert.equal(fullRun(dir).code, 0);
  const adr1 = join(dir, 'arch/adr/ADR-001-stack-profile.md');
  writeFileSync(adr1, readFileSync(adr1, 'utf8').replace('Trạng thái: Proposed', 'Trạng thái: Accepted'));
  const adrBefore = readFileSync(adr1);
  const profileBefore = JSON.parse(readFileSync(join(dir, 'arch/code.config.json'), 'utf8')).profile;
  editJson(join(dir, 'spec/requirements.json'), (j) => {
    j.modules.push({ id: 'invoice', name: 'Hoá đơn', text: 'Xuất hoá đơn' });
    j.reqs.push({ id: 'REQ-005', title: 'Xuất hoá đơn', module: 'invoice', text: 'Kế toán phải xuất được hoá đơn cho đơn đã giao.', roles: ['Kế toán'], acs: [{ id: 'AC-007', kind: 'normal', text: 'Given x When y Then z' }] });
  });
  const b = run(dir, 'brief.mjs');
  assert.match(b.out, /chế độ bổ sung/); assert.match(b.out, /2 mục mới hoặc đổi/);
  assert.match(readFileSync(join(dir, 'arch-work/brief.md'), 'utf8'), /Module nghiệp vụ mới hoặc đổi: invoice/);
  // supplement draft: only the new module; it also tries to change the profile (ignored)
  writeFileSync(join(dir, 'arch-work/draft.json'), JSON.stringify({ schemaVersion: 1, moduleLayers: { invoice: ['be'] }, profile: { id: 'other', reason: 'x', refs: ['NFR-001'] } }));
  assert.equal(run(dir, 'check-draft.mjs').code, 0, run(dir, 'check-draft.mjs').out);
  assert.equal(run(dir, 'merge.mjs').code, 0);
  assert.equal(run(dir, 'gate.mjs').code, 0, run(dir, 'gate.mjs').out);
  assert.deepEqual(readFileSync(adr1), adrBefore);
  const cc = JSON.parse(readFileSync(join(dir, 'arch/code.config.json'), 'utf8'));
  assert.equal(cc.profile, profileBefore);
  assert.ok(cc.modules.some((m) => m.id === 'invoice' && !m.technical));
  rmSync(dir, { recursive: true });
});

test('Chế độ bổ sung: nháp sửa ADR Accepted thì gate báo, file ADR không đổi; ADR mới thay thế thì đạt', () => {
  const dir = project();
  assert.equal(fullRun(dir).code, 0);
  const adr3 = join(dir, 'arch/adr/ADR-003-auth.md');
  writeFileSync(adr3, readFileSync(adr3, 'utf8').replace('Trạng thái: Proposed', 'Trạng thái: Accepted'));
  const before = readFileSync(adr3);
  editJson(join(dir, 'spec/requirements.json'), (j) => { j.nfrs[2].text = 'Người dùng đăng nhập bằng tài khoản công ty, có xác thực hai lớp.'; });
  run(dir, 'brief.mjs');
  const changed = draftFix().adrs.find((a) => a.key === 'auth');
  changed.decision = 'Ứng dụng kiểm JWT và bắt buộc xác thực hai lớp.';
  writeFileSync(join(dir, 'arch-work/draft.json'), JSON.stringify({ adrs: [changed] }));
  run(dir, 'merge.mjs');
  assert.equal(run(dir, 'gate.mjs').code, 1);
  assert.ok(gateJson(dir).rows.some((r) => r.check === 'accepted' && r.where === 'adrs.auth'));
  assert.deepEqual(readFileSync(adr3), before);
  writeFileSync(join(dir, 'arch-work/draft.json'), JSON.stringify({ adrs: [{ ...changed, key: 'auth-2fa', supersedes: 'ADR-003' }] }));
  run(dir, 'merge.mjs');
  assert.equal(run(dir, 'gate.mjs').code, 0, run(dir, 'gate.mjs').out);
  assert.match(readFileSync(join(dir, 'arch/adr/ADR-004-auth-2fa.md'), 'utf8'), /Thay thế: ADR-003/);
  assert.deepEqual(readFileSync(adr3), before);
  rmSync(dir, { recursive: true });
});

test('Gate: tối đa 3 vòng rồi chuyển người; đạt thì bộ đếm về 0', () => {
  const dir = project();
  fullRun(dir, (d) => { d.nfrNoAdr = []; });
  run(dir, 'gate.mjs');
  const g = run(dir, 'gate.mjs');
  assert.match(g.out, /CHUYỂN NGƯỜI/);
  putDraft(dir); run(dir, 'merge.mjs');
  assert.equal(run(dir, 'gate.mjs').code, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, 'arch-work/gate-state.json'), 'utf8')).round, 0);
  rmSync(dir, { recursive: true });
});

test('Plugin không chứa dữ liệu dự án: không có thư mục hay file nào ngoài danh sách', () => {
  const root = join(HERE, '..');
  assert.deepEqual(readdirSync(root).filter((n) => !n.startsWith('.')).sort(), ['LICENSE', 'PRIVACY.md', 'README.md', 'agents', 'contracts', 'core', 'references', 'skills', 'templates', 'test']);
});
