#!/usr/bin/env node
// Step 7. node render.mjs [--config spec.config.json]
// Writes requirements.md next to requirements.json, for the person who approves: context, modules, REQ, AC, NFR,
// design notes, source check (every unit of the intake package), questions for the customer, glossary proposals,
// how to approve. Reads requirements.json, W/coverage.json, W/extra.json, W/gate.json. No model.
import { existsSync } from 'node:fs';
import { cli, readJson, writeText, wpath, loadIntake, whereOf, arr, dropped } from './lib.mjs';

const ids = (x) => (arr(x.sources).length ? arr(x.sources) : (x.source ? [x.source] : []));
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

export function render(cfg) {
  const R = readJson(cfg.outPath);
  const cov = existsSync(wpath(cfg, 'coverage.json')) ? arr(readJson(wpath(cfg, 'coverage.json')).rows) : [];
  const extra = existsSync(wpath(cfg, 'extra.json')) ? readJson(wpath(cfg, 'extra.json')) : {};
  const gate = existsSync(wpath(cfg, 'gate.json')) ? readJson(wpath(cfg, 'gate.json')) : null;
  const intake = loadIntake(cfg.intakeDir);
  const used = new Set();
  // a source cell: each ID with its file and place, so a person can open the spot without looking anything up
  const srcs = (x, none = '') => {
    const l = ids(x);
    if (!l.length) return none;
    return l.map((id) => { used.add(id); const w = whereOf(id, intake); return w ? `${id} (${w.file}, ${w.place})` : id; }).join('\n');
  };
  const reqs = arr(R.reqs).filter((r) => !dropped(r));
  const nfrs = arr(R.nfrs).filter((n) => !dropped(n));
  const qs = arr(R.questions);
  const openQ = qs.filter((q) => q.status === 'open');
  let md = '# Requirement\n\n';
  md += `Gate: ${gate ? `${gate.result} (vòng ${gate.round}${gate.result === 'FAIL' ? `, ${gate.errors} lỗi` : ''})` : 'chưa chạy'}. `;
  md += `Duyệt: ${R.approvedBy ? `đã duyệt bởi ${R.approvedBy}` : 'chưa duyệt'}.\n\n`;
  md += `| REQ Must | REQ Should | AC | NFR | Câu hỏi mở | Câu hỏi đã bỏ (dropped) | Ghi chú cho thiết kế | REQ đã bỏ (dropped) |\n|---|---|---|---|---|---|---|---|\n`;
  md += `| ${reqs.filter((r) => r.priority === 'Must').length} | ${reqs.filter((r) => r.priority !== 'Must').length} | ${reqs.reduce((t, r) => t + arr(r.acs).filter((a) => !dropped(a)).length, 0)} | ${nfrs.length} | ${openQ.length} | ${qs.filter((q) => q.status === 'dropped').length} | ${arr(R.designNotes).length} | ${arr(R.reqs).length - reqs.length} |\n\n`;

  md += '## 1. Bối cảnh\n\nĐọc để biết REQ dưới đây sinh từ tài liệu nào. Không cần sửa.\n\n';
  md += '| Mã file | Loại | Đường dẫn | Số đoạn | Mục |\n|---|---|---|---|---|\n';
  for (const s of intake.sources) md += `| ${s.code} | ${s.kind} | ${cell(s.source)} | ${s.units ?? '-'} | ${Object.values(s.parts || {}).join(', ')} |\n`;
  md += '\n';
  for (const s of arr(extra.summaries)) if (s.summary) md += `- ${s.part}: ${cell(s.summary)}\n`;
  md += '\n';

  md += '## 2. Module đề xuất\n\nKiểm tên và phạm vi từng module. Muốn gộp hay đổi tên thì ghi `moduleMap` trong `spec.config.json` rồi chạy lại bước 4; `vuong-arch` lấy đúng các ID này.\n\n';
  md += '| ID | Tên | Phạm vi | Số REQ |\n|---|---|---|---|\n';
  for (const m of arr(R.modules)) md += `| ${m.id} | ${cell(m.name)} | ${cell(m.text)} | ${reqs.filter((r) => r.module === m.id).length} |\n`;
  for (const n of arr(extra.moduleNames)) md += `\nModule \`${n.id}\`: ${n.part} đặt tên khác là "${cell(n.name)}".\n`;
  md += '\n';

  md += '## 3. REQ\n\nKiểm từng REQ: đúng nhu cầu trong đoạn nguồn, đúng vai, đúng ưu tiên. `Must` chỉ khi tài liệu hoặc khách nói bắt buộc.\n\n';
  md += '| ID | Module | Tiêu đề | Vai | Ưu tiên | Nội dung | Nguồn |\n|---|---|---|---|---|---|---|\n';
  for (const r of reqs) md += `| ${r.id} | ${r.module} | ${cell(r.title)} | ${cell(arr(r.roles).join(', '))} | ${r.priority || 'Should'} | ${cell(r.text)} | ${cell(srcs(r))} |\n`;
  md += '\n';

  md += '## 4. AC\n\nKiểm mỗi AC có dữ liệu cụ thể và đo được kết quả. Mỗi REQ có ít nhất một case bình thường (normal case) và một case bất thường hoặc biên (abnormal case).\n\n';
  md += '| REQ | AC | Loại | Given / When / Then |\n|---|---|---|---|\n';
  for (const r of reqs) for (const a of arr(r.acs).filter((x) => !dropped(x))) md += `| ${r.id} | ${a.id} | ${a.kind === 'abnormal' ? 'bất thường' : 'bình thường'} | ${cell(a.text)} |\n`;
  md += '\n';

  md += '## 5. NFR\n\nKiểm target có số đo được. NFR chưa có target đang chờ câu hỏi ở mục 8.\n\n';
  md += '| ID | Nhóm | Tiêu đề | Target | Nguồn | Câu hỏi |\n|---|---|---|---|---|---|\n';
  for (const n of nfrs) md += `| ${n.id} | ${n.category} | ${cell(n.title)} | ${cell(n.target || '(chưa có)')} | ${cell(srcs(n, 'mẫu bảo mật của plugin'))} | ${qs.filter((q) => q.status !== 'dropped' && arr(q.refs).includes(n.id)).map((q) => q.id).join(', ')} |\n`;
  md += '\n';

  md += '## 6. Ghi chú cho thiết kế\n\nTài liệu khách mô tả sẵn giải pháp (màn hình, bảng, API) ở các đoạn này. Không thành REQ; phần design đọc mục này. Kiểm không có nhu cầu nào chỉ nằm ở đây mà thiếu REQ.\n\n';
  md += '| # | Ghi chú | Nguồn |\n|---|---|---|\n';
  arr(R.designNotes).forEach((d, i) => { md += `| ${i + 1} | ${cell(d.text)} | ${cell(srcs(d))} |\n`; });
  md += '\n';

  md += '## 7. Đối chiếu mục nguồn\n\nMỗi đoạn của gói intake một dòng: REQ sinh ra, hoặc lý do không sinh. Kiểm các dòng "ngoài phạm vi", "câu hiện trạng" và "câu ví dụ" có đúng không.\n\n';
  const by = new Map();
  for (const c of cov) by.set(c.reason || '(trống)', (by.get(c.reason || '(trống)') || 0) + 1);
  md += '| Kết quả | Số đoạn |\n|---|---|\n';
  for (const [k, v] of [...by].sort((a, b) => b[1] - a[1])) md += `| ${k} | ${v} |\n`;
  md += `| Tổng | ${cov.length} |\n\n`;
  md += '| Đoạn | Mục | Loại | Chữ | Kết quả | ID sinh ra | Ghi chú |\n|---|---|---|---|---|---|---|\n';
  for (const c of cov) md += `| ${c.id} | ${cell(c.section)} | ${c.type} | ${cell(c.type === 'image' ? '' : c.text)} | ${cell(c.reason || '(trống)')} | ${c.ids.join(', ')} | ${cell(c.note)} |\n`;
  md += '\n';

  md += '## 8. Câu hỏi cho khách\n\nGửi khách các câu `open`. Khách trả lời thì ghi `status: answered` và `answer` vào câu đó trong `requirements.json`, sửa REQ liên quan, rồi chạy lại từ bước 4. Câu `dropped` không còn hỏi; lý do ghi ở cột câu hỏi, ID không cấp lại.\n\n';
  md += '| ID | Trạng thái | Module | Trỏ tới | Câu hỏi | Nguồn |\n|---|---|---|---|---|---|\n';
  for (const q of qs) md += `| ${q.id} | ${q.status} | ${q.module || ''} | ${arr(q.refs).join(', ')} | ${cell(q.text)}${q.answer ? `<br>Trả lời: ${cell(q.answer)}` : ''}${q.status === 'dropped' ? `<br>Lý do bỏ: ${cell(q.droppedReason || '')}` : ''} | ${cell(srcs(q, 'mẫu bảo mật của plugin'))} |\n`;
  md += '\n';

  md += '## 9. Đề xuất thêm glossary\n\nTừ nghiệp vụ chưa có trong glossary của dự án. Chốt cách viết rồi thêm vào glossary; writer không tự dịch các từ này.\n\n';
  md += '| Từ | Nghĩa | Đoạn nguồn | Phần |\n|---|---|---|---|\n';
  for (const g of arr(extra.glossary)) md += `| ${cell(g.term)} | ${cell(g.meaning)} | ${cell(g.source)} | ${g.parts.join(', ')} |\n`;
  md += '\n';

  if (arr(extra.notes).length) { md += '## Ghi chú của lần ghép này\n\n'; for (const n of extra.notes) md += `- ${cell(n)}\n`; md += '\n'; }

  md += '## 10. Duyệt\n\nĐọc hết mục 2 đến 9. Đồng ý thì tự ghi `"approvedBy": "<tên hoặc vai>, <ngày>"` vào `requirements.json`. Agent không điền field này. Ghép lại sau khi duyệt mà nội dung đổi thì `approvedBy` bị xoá và phải duyệt lại.\n';
  md += '\n## Phụ lục: tra nguồn\n\nMọi đoạn nguồn REQ, NFR, câu hỏi và ghi chú trên trỏ tới: đường dẫn file, vị trí trong file, chữ gốc. ID có dạng `<tiền tố>-<mã file>-<S sheet | L slide | P trang | D phần docx><số>-<thứ tự>`; dòng OCR thêm `-T<n>`.\n\n';
  md += '| Đoạn | File | Vị trí | Chữ gốc |\n|---|---|---|---|\n';
  for (const id of [...used].sort((a, b) => (intake.byId.get(a)?._i ?? 0) - (intake.byId.get(b)?._i ?? 0))) {
    const w = whereOf(id, intake); const u = intake.byId.get(id);
    md += `| ${id} | ${cell(w ? w.path : '(không có trong units.json)')} | ${cell(w ? w.place + (w.shape ? `; tên shape "${w.shape}" (xem trong Selection Pane)` : '') : '')} | ${cell(u && u.text)} |\n`;
  }
  const out = cfg.outPath.replace(/\.json$/, '') + '.md';
  writeText(out, md);
  return out;
}

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  console.log(`Bước 7: ${render(cfg)}`);
  return 0;
});
