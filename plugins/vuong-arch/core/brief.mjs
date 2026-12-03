#!/usr/bin/env node
// Step 2. node brief.mjs [--config arch.config.json]
// Picks the mode (init when arch/arch.state.json is absent, supplement otherwise), builds the table of requirements
// that shape the solution (every NFR and design note; the writer adds functional REQ), and writes for the writer:
//   W/brief.md    everything the writer reads besides the references: mode, items, NFR, design notes, REQ (short),
//                 modules, roles, customer constraints, profiles; in supplement mode what exists and what changed
//   W/brief.json  {mode, writerNeeded, changed, impact}
//   W/base.json   the solution of the previous run (supplement mode only)
// Supplement mode with no new or changed REQ, NFR, design note or module: writerNeeded = false, step 3 is skipped.
// Removes a stale W/draft.json and the gate round count. Exit 0, 2 on usage errors.
import { existsSync, rmSync } from 'node:fs';
import { cli, readJson, writeJson, writeText, wpath, apath, arr, str, hash, itemsOf, titleOf, loadRequirements,
  loadProfiles, modeOf, readAdrFiles, Ledger, STATE, LEDGER, PLUGIN } from './lib.mjs';

// Fingerprint of what the writer reads, to tell what changed since the previous run.
export function inputsOf(req) {
  return {
    reqs: Object.fromEntries(req.reqs.map((r) => [r.id, hash([r.title, r.text, r.module, r.roles])])),
    nfrs: Object.fromEntries(req.nfrs.map((n) => [n.id, hash([n.title, n.category, n.target, n.text])])),
    notes: Object.fromEntries(req.notes.map((d) => [hash(d.text), d.id])),
    modules: Object.fromEntries(req.modules.map((m) => [m.id, hash([m.name, m.text])])),
  };
}
export function changesOf(prev, now) {
  const out = { reqs: [], nfrs: [], notes: [], modules: [], removed: [] };
  if (!prev) return out;
  for (const k of ['reqs', 'nfrs', 'modules']) {
    for (const [id, h] of Object.entries(now[k])) if (prev[k]?.[id] !== h) out[k].push(id);
    for (const id of Object.keys(prev[k] || {})) if (!(id in now[k])) out.removed.push(id);
  }
  for (const [h, id] of Object.entries(now.notes)) if (!prev.notes?.[h]) out.notes.push(id);
  return out;
}
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();

export function brief(cfg) {
  const req = loadRequirements(cfg);
  const mode = modeOf(cfg);
  const state = mode === 'supplement' ? readJson(apath(cfg, STATE)) : null;
  const now = inputsOf(req);
  const changed = changesOf(state?.inputs, now);
  const nChanged = Object.values(changed).reduce((n, l) => n + l.length, 0);
  const writerNeeded = mode === 'init' || nChanged > 0;
  for (const f of ['draft.json', 'gate-state.json', 'gate.json', 'gate.md']) rmSync(wpath(cfg, f), { force: true });
  if (state) writeJson(wpath(cfg, 'base.json'), state.solution); else rmSync(wpath(cfg, 'base.json'), { force: true });
  const impact = [
    ...req.nfrs.map((n) => ({ id: n.id, kind: 'NFR', text: [n.title, n.target ? `target: ${n.target}` : 'không có target', n.text].filter(Boolean).join('. ') })),
    ...req.notes.map((d) => ({ id: d.id, kind: 'DN', text: d.text })),
  ];
  writeJson(wpath(cfg, 'brief.json'), { mode, writerNeeded, changed, impact, inputs: now });

  const profiles = loadProfiles();
  const draftOnly = !str(req.approvedBy);
  const t = [];
  t.push(`# Brief cho vuong-arch:writer`, '');
  t.push(`- Chế độ: **${mode === 'init' ? 'khởi tạo' : 'bổ sung'}**`);
  t.push(`- Ngôn ngữ viết: ${cfg.language}`);
  t.push(`- File nháp của bạn: \`${wpath(cfg, 'draft.json')}\``);
  t.push(`- Kiểm nháp: \`node ${PLUGIN}/core/check-draft.mjs --config ${cfg.configPath}\``);
  if (draftOnly) t.push('- requirements.json CHƯA DUYỆT: kết quả là bản nháp.');
  t.push('');
  if (mode === 'supplement') {
    const ledger = new Ledger(apath(cfg, LEDGER));
    const files = readAdrFiles(cfg);
    t.push('## Đã có (lần chạy trước)', '');
    t.push(`Profile: \`${state.solution.profile?.id || 'chưa chọn'}\` (không đổi được ở chế độ bổ sung).`, '');
    t.push('ADR (dùng lại `key` khi sửa ADR Proposed; ADR Accepted không sửa được, muốn đổi thì viết ADR mới có `supersedes`):', '');
    t.push('| key | ID | Trạng thái | Tiêu đề | Trỏ tới |', '|---|---|---|---|---|');
    for (const { key, id } of ledger.ids('adr')) { const a = state.solution.adrs[key]; if (a) t.push(`| ${key} | ${id} | ${files[id]?.status || '?'} | ${cell(a.title)} | ${arr(a.refs).join(', ')} |`); }
    t.push('', 'Câu hỏi đã có (`key`): ' + (Object.keys(state.solution.questions).join(', ') || 'không có'), '');
    t.push('Hạng mục và câu trả lời hiện tại:', '', '| key | answer | text |', '|---|---|---|');
    for (const it of itemsOf(cfg)) { const x = state.solution.items[it.key]; t.push(`| ${it.key} | ${x?.answer || 'TRỐNG'} | ${cell(x?.text)} |`); }
    t.push('', 'Module kỹ thuật đã có: ' + (arr(state.solution.techModules).map((m) => m.id).join(', ') || 'không có'), '');
    t.push('## Thay đổi từ lần trước (chỉ xử lý phần này)', '');
    t.push(`- REQ mới hoặc đổi: ${changed.reqs.join(', ') || 'không'}`);
    t.push(`- NFR mới hoặc đổi: ${changed.nfrs.join(', ') || 'không'}`);
    t.push(`- Ghi chú thiết kế mới: ${changed.notes.join(', ') || 'không'}`);
    t.push(`- Module nghiệp vụ mới hoặc đổi: ${changed.modules.join(', ') || 'không'}`);
    t.push(`- Đã bỏ khỏi requirements.json (sửa mục nào còn trỏ tới): ${changed.removed.join(', ') || 'không'}`, '');
  }
  t.push('## Hạng mục', '', '| key | Hạng mục | Xét |', '|---|---|---|');
  for (const it of itemsOf(cfg)) t.push(`| ${it.key} | ${titleOf(cfg, it)}${it.extra ? ' (hạng mục của dự án)' : ''} | ${cell(it.hint)} |`);
  t.push('', '## NFR (mọi NFR vào bảng yêu cầu ảnh hưởng tới giải pháp)', '', '| ID | Loại | Tiêu đề | Target | Mô tả |', '|---|---|---|---|---|');
  for (const n of req.nfrs) t.push(`| ${n.id} | ${n.category} | ${cell(n.title)} | ${cell(n.target) || '—'} | ${cell(n.text)} |`);
  t.push('', '## Ghi chú cho thiết kế (DN-, chỉ dùng trong vuong-arch, để dẫn số; đề xuất vẫn phải trỏ REQ hoặc NFR)', '', '| ID | Nội dung |', '|---|---|');
  for (const d of req.notes) t.push(`| ${d.id} | ${cell(d.text)} |`);
  if (!req.notes.length) t.push('| — | không có |');
  t.push('', '## Ràng buộc khách đã chốt (CST-, từ arch.config.json)', '');
  if (cfg.constraints.length) { t.push('| ID | Nội dung |', '|---|---|'); for (const c of cfg.constraints) t.push(`| ${c.id} | ${cell(c.text)} |`); } else t.push('Không có.');
  t.push('', '## Module nghiệp vụ (giữ đúng ID, không đổi tên, không gộp)', '', '| ID | Tên | Mô tả |', '|---|---|---|');
  for (const m of req.modules) t.push(`| ${m.id} | ${cell(m.name)} | ${cell(m.text)} |`);
  t.push('', `## Vai (roles của REQ)`, '', req.roles.join('; ') || 'không có', '');
  t.push('## REQ (rút gọn: tiêu đề và mô tả; AC không cần cho giải pháp)', '', '| ID | Module | Ưu tiên | Vai | Tiêu đề | Mô tả |', '|---|---|---|---|---|---|');
  for (const r of req.reqs) t.push(`| ${r.id} | ${r.module} | ${r.priority || ''} | ${arr(r.roles).join(', ')} | ${cell(r.title)} | ${cell(r.text)} |`);
  const openQ = req.questions.filter((q) => q.status === 'open');
  t.push('', `## Câu hỏi mở của vuong-spec (${openQ.length}; không hỏi lại, trỏ tới nếu hạng mục chờ câu đó)`, '', '| ID | Trỏ tới | Câu hỏi |', '|---|---|---|');
  for (const q of openQ) t.push(`| ${q.id} | ${arr(q.refs).join(', ')} | ${cell(q.text).slice(0, 400)} |`);
  t.push('', '## Profile có sẵn (references/profiles.md)', '');
  for (const p of profiles) t.push(`- \`${p.id}\``);
  t.push('', `Đọc \`${PLUGIN}/references/profiles.md\` để biết profile gồm gì.`, '');
  writeText(wpath(cfg, 'brief.md'), t.join('\n') + '\n');
  return { mode, writerNeeded, changed, nChanged, impact: impact.length };
}

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  if (!existsSync(cfg.requirementsPath)) { console.error(`không có ${cfg.requirementsPath}: chạy check-input.mjs trước`); return 2; }
  const r = brief(cfg);
  console.log(`Bước 2: chế độ ${r.mode === 'init' ? 'khởi tạo' : 'bổ sung'}. Bảng yêu cầu ảnh hưởng tới giải pháp: ${r.impact} dòng (NFR và ghi chú thiết kế).`);
  console.log(`Brief: ${wpath(cfg, 'brief.md')}`);
  if (!r.writerNeeded) console.log('Không có REQ, NFR, ghi chú hay module nào mới hoặc đổi: KHÔNG CẦN WRITER. Bỏ qua bước 3, chạy merge.mjs.');
  else if (r.mode === 'supplement') console.log(`Có ${r.nChanged} mục mới hoặc đổi: chạy writer ở chế độ bổ sung.`);
  return 0;
});
