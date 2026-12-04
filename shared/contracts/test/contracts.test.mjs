// Tests of ready.mjs and trace.mjs on the sample in test/sample (a simple ordering module, made up for the test):
// 2 REQ, 1 NFR, 1 ADR, 1 screen, 3 API, 2 RULE, 4 TC. Each case copies the sample, breaks one thing, runs the CLI.
// Run: node --test shared/contracts/test/contracts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { checkSchema, loadSchema } from '../schema-check.mjs';
import { parseDesignMd } from '../contracts-lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SAMPLE = join(HERE, 'sample');
const SCRIPTS = join(HERE, '..');

function copy(edit) {
  const dir = mkdtempSync(join(tmpdir(), 'contracts-'));
  cpSync(SAMPLE, dir, { recursive: true });
  if (edit) edit(dir);
  return dir;
}
const editJson = (dir, rel, fn) => { const p = join(dir, rel); const d = JSON.parse(readFileSync(p, 'utf8')); fn(d); writeFileSync(p, JSON.stringify(d, null, 2)); };
const editText = (dir, rel, fn) => { const p = join(dir, rel); writeFileSync(p, fn(readFileSync(p, 'utf8'))); };
function run(script, args) {
  const t = process.hrtime.bigint();
  const r = spawnSync(process.execPath, [join(SCRIPTS, script), ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout + r.stderr, ms: Number(process.hrtime.bigint() - t) / 1e6 };
}
const ready = (dir) => run('ready.mjs', ['order', '--root', dir]);
const trace = (dir) => run('trace.mjs', ['--root', dir]);
const readyJson = (dir) => JSON.parse(run('ready.mjs', ['order', '--root', dir, '--json']).out);
const traceJson = (dir) => JSON.parse(run('trace.mjs', ['--root', dir, '--json']).out);

test('sample files follow their schemas', () => {
  assert.deepEqual(checkSchema(loadSchema('requirements.v1.schema.json'), JSON.parse(readFileSync(join(SAMPLE, 'spec/requirements.json'), 'utf8'))), []);
  assert.deepEqual(checkSchema(loadSchema('design-data.v1.schema.json'), JSON.parse(readFileSync(join(SAMPLE, 'design/design-data.json'), 'utf8'))), []);
  const d = parseDesignMd(readFileSync(join(SAMPLE, 'spec/modules/order/design.md'), 'utf8'));
  assert.deepEqual(d.problems, []);
  assert.deepEqual(checkSchema(loadSchema('design-module.v1.schema.json'), d.data), []);
  const ids = loadSchema('ids.v1.schema.json');
  for (const ok of ['REQ-001', 'API-ORD-CREATE', 'SCR-01.customerCode', 'Q-1']) assert.deepEqual(checkSchema(ids, ok), [], ok);
  for (const bad of ['REQ001', 'XYZ-1', 'SCR-01.', 'api-ORD']) assert.ok(checkSchema(ids, bad).length > 0, bad);
});

const bad0 = (s, base, edit) => { const d = structuredClone(base); edit(d); return checkSchema(s, d).length > 0; };

test('requirements.v1: field tuỳ chọn của vuong-spec (modules, roles, priority, kind, sources, designNotes, approvedBy, câu hỏi dropped) đạt; giá trị sai bị bắt', () => {
  const s = loadSchema('requirements.v1.schema.json');
  const full = JSON.parse(readFileSync(join(SAMPLE, 'spec/requirements.json'), 'utf8'));
  full.modules = [{ id: 'order', name: 'Đặt hàng', text: 'Tạo và huỷ đơn' }];
  full.reqs[0].roles = ['Nhân viên bán hàng'];
  full.reqs[0].priority = 'Must';
  full.reqs[0].acs[0].kind = 'normal';
  full.reqs[0].source = 'SRC-a1b2c3d4-S01-4';
  full.reqs[0].sources = ['SRC-a1b2c3d4-S01-4', 'SRC-a1b2c3d4-S01-5-T1'];
  full.nfrs[0].source = 'SRC-a1b2c3d4-S01-1';
  full.nfrs[0].sources = ['SRC-a1b2c3d4-S01-1'];
  full.questions[0].source = 'SRC-a1b2c3d4-S01-2';
  full.questions[0].sources = ['SRC-a1b2c3d4-S01-2'];
  full.questions.push({ id: 'Q-002', text: 'Câu hỏi đã bỏ', status: 'dropped', droppedReason: 'đoạn nguồn không còn' });
  full.designNotes = [{ text: 'Màn hình nhập đơn có 3 ô', source: 'SRC-a1b2c3d4-S01-3', sources: ['SRC-a1b2c3d4-S01-3'] }];
  full.approvedBy = 'BA, 2026-12-03';
  assert.deepEqual(checkSchema(s, full), []);
  assert.ok(bad0(s, full, (d) => { d.reqs[0].sources = []; }), 'sources rỗng');
  assert.ok(bad0(s, full, (d) => { d.reqs[0].sources = ['SRC-a, SRC-b']; }), 'sources có chuỗi ghép');
  assert.ok(bad0(s, full, (d) => { d.questions[1].status = 'removed'; }), 'status câu hỏi ngoài danh sách');
  const bad = (edit) => { const d = structuredClone(full); edit(d); return checkSchema(s, d).length > 0; };
  assert.ok(bad((d) => { d.reqs[0].priority = 'Could'; }), 'priority ngoài Must/Should');
  assert.ok(bad((d) => { d.reqs[0].acs[0].kind = 'edge'; }), 'kind ngoài normal/abnormal');
  assert.ok(bad((d) => { d.modules[0].id = 'Order Entry'; }), 'module id có chữ hoa và khoảng trắng');
  assert.ok(bad((d) => { delete d.designNotes[0].source; }), 'designNote thiếu source');
  assert.ok(bad((d) => { d.approvedBy = ''; }), 'approvedBy rỗng');
});

test('Bộ mẫu đủ: ready và trace đều đạt', () => {
  const dir = copy();
  const r = ready(dir), t = trace(dir);
  assert.equal(r.code, 0, r.out);
  assert.equal(t.code, 0, t.out);
  rmSync(dir, { recursive: true });
});

test('Xoá 1 AC: ready không đạt, trace báo đúng ID của AC bị xoá', () => {
  const dir = copy((d) => editJson(d, 'spec/requirements.json', (j) => { j.reqs[0].acs = j.reqs[0].acs.filter((a) => a.id !== 'AC-002'); }));
  const r = ready(dir), t = traceJson(dir);
  assert.equal(r.code, 1, r.out);
  assert.match(r.out, /AC-002/);
  assert.equal(t.ok, false);
  assert.ok(t.rows.some((x) => x.rule === 'TC trỏ tới ID không tồn tại' && x.id === 'TC-002' && /AC-002/.test(x.reason)), JSON.stringify(t.rows));
  rmSync(dir, { recursive: true });
});

test('Xoá phần "Transaction và khoá dòng": ready không đạt, chỉ đúng phần đó', () => {
  const dir = copy((d) => editText(d, 'spec/modules/order/design.md', (s) => s.replace(/## Transaction và khoá dòng[\s\S]*?(?=## Tích hợp)/, '')));
  const r = readyJson(dir);
  assert.equal(r.ok, false);
  const bad = r.groups.filter((g) => g.rows.length);
  assert.deepEqual(bad.map((g) => g.name), ['design.md (vuong-spec, phần design)']);
  assert.equal(bad[0].rows.length, 1, JSON.stringify(bad[0].rows));
  assert.match(bad[0].rows[0].reason, /thiếu phần "Transaction và khoá dòng"/);
  rmSync(dir, { recursive: true });
});

test('Phần để "Không áp dụng" không lý do hoặc để trống: ready không đạt', () => {
  const dir = copy((d) => editText(d, 'spec/modules/order/design.md', (s) => s.replace('Không áp dụng: module không có job chạy theo lịch và không phát sự kiện.', '')));
  const r = readyJson(dir);
  assert.equal(r.ok, false);
  assert.ok(r.groups[1].rows.some((x) => /Job và sự kiện" để trống/.test(x.reason)), JSON.stringify(r.groups[1].rows));
  rmSync(dir, { recursive: true });
});

test('Đổi độ dài một field SCR: trace báo lệch, ghi cả hai giá trị', () => {
  const dir = copy((d) => editJson(d, 'design/design-data.json', (j) => { j.screens[0].nodes[2].field.maxLength = 30; }));
  const t = traceJson(dir);
  assert.equal(t.ok, false);
  const row = t.rows.find((x) => x.id === 'SCR-01.customerCode');
  assert.ok(row, JSON.stringify(t.rows));
  assert.match(row.reason, /độ dài lệch: SCR 30, API 20/);
  assert.equal(ready(dir).code, 1);
  rmSync(dir, { recursive: true });
});

test('API thiếu x-req: ready không đạt ở contract', () => {
  const dir = copy((d) => editJson(d, 'spec/modules/order/openapi.json', (j) => { delete j.paths['/orders/{id}'].get['x-req']; }));
  const r = readyJson(dir);
  assert.equal(r.ok, false);
  const c = r.groups.find((g) => g.name.startsWith('Contract'));
  assert.deepEqual(c.rows.map((x) => [x.id, x.reason]), [['API-ORD-GET', 'thiếu x-req']]);
  rmSync(dir, { recursive: true });
});

test('NFR không có ADR: trace báo đúng ID của NFR', () => {
  const dir = copy((d) => editText(d, 'arch/adr/ADR-001-khoa-dong-khi-huy-don.md', (s) => s.replace('- Trỏ tới: NFR-001\n', '')));
  const t = traceJson(dir);
  assert.equal(t.ok, false);
  assert.deepEqual(t.rows.map((x) => [x.rule, x.id]), [['NFR không có ADR', 'NFR-001']]);
  rmSync(dir, { recursive: true });
});

test('Field nhập chưa gắn API, RULE không được dùng, x-rule thiếu, câu hỏi còn mở', () => {
  const dir = copy((d) => {
    editJson(d, 'design/design-data.json', (j) => { delete j.screens[0].nodes[3].field.api; });
    editJson(d, 'spec/modules/order/openapi.json', (j) => { delete j.paths['/orders/{id}/cancel'].post['x-rule']; });
    editJson(d, 'spec/requirements.json', (j) => { j.questions[0].status = 'open'; });
  });
  const t = traceJson(dir);
  assert.ok(t.rows.some((x) => x.id === 'SCR-01.quantity' && /chưa gắn/.test(x.reason)));
  assert.ok(t.rows.some((x) => x.rule === 'RULE không được dùng' && x.id === 'RULE-002'));
  const r = readyJson(dir);
  assert.ok(r.groups.find((g) => g.name.startsWith('Contract')).rows.some((x) => x.id === 'API-ORD-CANCEL' && /x-rule/.test(x.reason)));
  assert.ok(r.groups.find((g) => g.name.startsWith('Câu hỏi')).rows.some((x) => x.id === 'Q-001'));
  rmSync(dir, { recursive: true });
});

test('NFR ghi trong nfrWithoutAdr của code.config.json kèm lý do: nfr-adr không báo; thiếu lý do hoặc ID không phải NFR thì báo', () => {
  const noAdr = (d) => editText(d, 'arch/adr/ADR-001-khoa-dong-khi-huy-don.md', (s) => s.replace('- Trỏ tới: NFR-001\n', ''));
  let dir = copy((d) => { noAdr(d); editJson(d, 'arch/code.config.json', (j) => { j.nfrWithoutAdr = [{ id: 'NFR-001', reason: 'chờ khách nêu số tải' }]; }); });
  assert.equal(traceJson(dir).ok, true, JSON.stringify(traceJson(dir).rows));
  rmSync(dir, { recursive: true });
  dir = copy((d) => { noAdr(d); editJson(d, 'arch/code.config.json', (j) => { j.nfrWithoutAdr = [{ id: 'NFR-001', reason: ' ' }, { id: 'REQ-001', reason: 'x' }]; }); });
  const rows = traceJson(dir).rows;
  assert.deepEqual(rows.map((x) => [x.rule, x.id]), [['NFR không có ADR', 'NFR-001'], ['NFR không có ADR', 'REQ-001']]);
  assert.match(rows[0].reason, /thiếu lý do/);
  assert.equal(rows[0].file, 'arch/code.config.json');
  assert.match(rows[1].reason, /không phải NFR/);
  rmSync(dir, { recursive: true });
});

const archQ = (d, questions) => writeFileSync(join(d, 'arch/questions.json'), JSON.stringify({ schemaVersion: 1, questions }, null, 2));

test('arch/questions.json có câu Q-ARCH- còn mở: ready không đạt, chỉ đúng file và ID', () => {
  const dir = copy((d) => archQ(d, [{ id: 'Q-ARCH-001', text: 'Tải đỉnh bao nhiêu người dùng?', module: 'order', refs: ['NFR-001'], status: 'open' }]));
  const r = readyJson(dir);
  assert.equal(r.ok, false);
  const bad = r.groups.filter((g) => g.rows.length);
  assert.deepEqual(bad.map((g) => g.name), ['Câu hỏi mở (vuong-spec, vuong-arch)']);
  assert.deepEqual(bad[0].rows.map((x) => [x.id, x.file, x.reason]), [['Q-ARCH-001', 'arch/questions.json', 'câu hỏi còn mở']]);
  assert.equal(trace(dir).code, 0, 'trace không có luật câu hỏi');
  rmSync(dir, { recursive: true });
});

test('arch/questions.json: assumed thiếu chữ ký không đạt; answered và câu module khác thì đạt', () => {
  const dir = copy((d) => archQ(d, [
    { id: 'Q-ARCH-001', text: 'a', module: 'order', status: 'assumed', assumption: 'Giả định x' },
    { id: 'Q-ARCH-002', text: 'b', module: 'order', status: 'answered', answer: 'y' },
    { id: 'Q-ARCH-003', text: 'c', module: 'billing', status: 'open' },
  ]));
  const r = readyJson(dir);
  const g = r.groups.find((x) => x.name.startsWith('Câu hỏi'));
  assert.deepEqual(g.rows.map((x) => [x.id, x.file]), [['Q-ARCH-001', 'arch/questions.json']]);
  assert.match(g.rows[0].reason, /signedBy/);
  rmSync(dir, { recursive: true });
});

test('ID câu hỏi trùng giữa requirements.json và arch/questions.json: báo ID trùng', () => {
  const dir = copy((d) => archQ(d, [{ id: 'Q-001', text: 'trùng', status: 'answered' }]));
  const t = traceJson(dir);
  assert.ok(t.rows.some((x) => x.id === 'Q-001' && x.file === 'arch/questions.json' && /ID trùng/.test(x.reason)), JSON.stringify(t.rows));
  assert.equal(ready(dir).code, 1);
  rmSync(dir, { recursive: true });
});

test('arch/questions.json không phải JSON: lỗi đọc file đúng tên file', () => {
  const dir = copy((d) => writeFileSync(join(d, 'arch/questions.json'), '{ hỏng'));
  const t = traceJson(dir);
  assert.ok(t.rows.some((x) => x.rule === 'Đọc file' && x.file === 'arch/questions.json'), JSON.stringify(t.rows));
  rmSync(dir, { recursive: true });
});

test('Kết quả gate của vuong-code: trace đọc lại API lệch', () => {
  const dir = copy((d) => {
    mkdirSync(join(d, 'code'));
    writeFileSync(join(d, 'code/gate-result.json'), JSON.stringify({ schemaVersion: 1, missingInCode: ['API-ORD-GET'], notInContract: ['API-ORD-EXPORT'] }));
  });
  const t = traceJson(dir);
  assert.deepEqual(t.rows.map((x) => [x.rule, x.id]), [['Contract và code lệch', 'API-ORD-GET'], ['Contract và code lệch', 'API-ORD-EXPORT']]);
  rmSync(dir, { recursive: true });
});

test('Thời gian chạy trên bộ mẫu dưới 1 giây', () => {
  const dir = copy();
  for (const r of [ready(dir), trace(dir)]) assert.ok(r.ms < 1000, `${r.ms} ms`);
  rmSync(dir, { recursive: true });
});
