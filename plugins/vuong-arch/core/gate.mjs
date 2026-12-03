#!/usr/bin/env node
// Step 5. node gate.mjs [--config arch.config.json] [--reset]
// Checks what merge.mjs wrote and the solution it came from:
//   draft     every check of core/draft.mjs: 17 items + extra items each with one answer and no blank, every
//             proposal points to a REQ or NFR and gives the required and the met figure, numbers have a source,
//             questions, ADR fields, profile, config keys, modules; no edit of an Accepted ADR
//   nfr-adr   contracts/trace.mjs --only nfr-adr. An NFR the writer listed in "nfrNoAdr" with a reason goes to
//             code.config.json "nfrWithoutAdr", which trace skips (docs/contracts.md 5.1); printed as a warning
//   tech      contracts/ready.mjs, group "Nền kỹ thuật (vuong-arch)", for every module of code.config.json
//   modules   business modules of code.config.json = modules of requirements.json (none renamed, none missing)
//   profile   code.config.json profile is one of references/profiles.md
// Open Q-ARCH- questions do not fail this gate (they are output to send); ready.mjs blocks a module on them.
// Writes W/gate.json and W/gate.md (the list to send back to the writer). Counts rounds in W/gate-state.json: after
// 3 failed rounds it says to hand over to a person; a pass sets the count back to 0. --reset starts it again.
// Exit 0 = PASS, 1 = FAIL, 2 = usage.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { cli, readJson, writeJson, writeText, wpath, apath, arr, outPaths } from './lib.mjs';
import { checkWork } from './draft.mjs';
import { trace } from '../contracts/trace.mjs';
import { ready } from '../contracts/ready.mjs';

export const MAX_ROUNDS = 3;
export const CHECKS = {
  item: 'Hạng mục trống hoặc sai dạng', ref: 'Tham chiếu', number: 'Số không có ID nguồn', field: 'Thiếu nội dung',
  config: 'Khoá code.config.json', profile: 'Profile', module: 'Module', accepted: 'Sửa ADR đã Accepted',
  'nfr-adr': 'NFR không có ADR (trace.mjs)', tech: 'Nền kỹ thuật (ready.mjs)', read: 'Đọc file',
};

export function gate(cfg, opts = {}) {
  const rows = []; // {check, where, reason}
  const warnings = [];
  const add = (check, where, reason, numbers) => rows.push({ check, where, reason, ...(numbers ? { numbers } : {}) });
  let w;
  try { w = checkWork(cfg); } catch (e) { add('read', '-', e.message); return finish(cfg, rows, warnings, {}, opts); }
  for (const p of w.problems) add(p.check, p.where, p.reason, p.numbers);
  const sol = w.solution;
  const paths = outPaths(cfg);
  if (!existsSync(apath(cfg, 'code.config.json'))) { add('read', paths.codeConfig, 'chưa có: chạy merge.mjs'); return finish(cfg, rows, warnings, {}, opts); }

  // trace nfr-adr
  const t = trace(cfg.root, { only: 'nfr-adr', paths });
  for (const r of t.rows) {
    add(r.rule === 'Đọc file' ? 'read' : 'nfr-adr', r.id, `${r.reason}${r.file ? ` (${r.file.startsWith('..') ? resolve(cfg.root, r.file) : r.file})` : ''}`);
  }
  for (const [id, reason] of Object.entries(sol.nfrNoAdr)) warnings.push({ check: 'nfr-adr', where: id, reason: `không cần quyết định kiến trúc (nfrWithoutAdr trong code.config.json, tech lead duyệt): ${reason}` });
  // ready.mjs: tech base group, per module
  const cc = readJson(apath(cfg, 'code.config.json'));
  const seen = new Set();
  for (const m of arr(cc.modules).map((x) => x.id).concat(arr(cc.modules).length ? [] : ['-'])) {
    const r = ready(cfg.root, m, { paths });
    for (const g of r.groups.filter((x) => x.name.startsWith('Nền kỹ thuật') || x.name === 'Đọc file')) {
      for (const x of g.rows) {
        const k = `${x.id}|${x.file}|${x.reason}`;
        if (seen.has(k) || (g.name === 'Đọc file' && t.rows.some((y) => y.rule === 'Đọc file' && y.reason === x.reason))) continue;
        seen.add(k); add(g.name === 'Đọc file' ? 'read' : 'tech', `${x.id} (${x.file})`, x.reason);
      }
    }
  }
  // modules
  const business = w.ctx.req.modules.map((m) => m.id);
  const inCfg = arr(cc.modules).filter((m) => !m.technical).map((m) => m.id);
  for (const id of business) if (!inCfg.includes(id)) add('module', `code.config.json modules`, `thiếu module nghiệp vụ ${id} của requirements.json (không đổi tên, không gộp; muốn gộp thì sửa moduleMap của vuong-spec)`);
  for (const id of inCfg) if (!business.includes(id)) add('module', `code.config.json modules`, `module ${id} không có trong requirements.json: module nghiệp vụ bị đổi tên? Module kỹ thuật phải có "technical": true`);
  const dup = arr(cc.modules).map((m) => m.id).filter((id, i, a) => a.indexOf(id) !== i);
  for (const id of new Set(dup)) add('module', 'code.config.json modules', `module ${id} xuất hiện hai lần`);
  // profile
  if (cc.profile && !w.ctx.profiles.some((p) => p.id === cc.profile)) add('profile', 'code.config.json profile', `profile ${cc.profile} không có trong references/profiles.md`);
  // an empty profile is reported by ready.mjs ("thiếu profile"); point at the question that waits for it
  const stackQ = Object.keys(sol.questions).filter((k) => sol.questions[k].item === 'stack' && !sol.questions[k].config).map((k) => w.ctx.ledger.ids('q').find((y) => y.key === k)?.id).filter(Boolean);
  if (!cc.profile && stackQ.length) for (const r of rows) if (r.check === 'tech' && /thiếu profile/.test(r.reason)) r.reason += ` (chờ trả lời ${stackQ.join(', ')})`;

  const items = Object.values(sol.items);
  const stats = {
    proposal: items.filter((x) => x.answer === 'proposal').length, na: items.filter((x) => x.answer === 'na').length,
    question: items.filter((x) => x.answer === 'question').length, adrs: Object.keys(sol.adrs).length,
    questions: Object.keys(sol.questions).length, nfrNoAdr: Object.keys(sol.nfrNoAdr).length,
    unsourcedNumbers: rows.reduce((n, r) => n + arr(r.numbers).length, 0),
    openArchQuestions: existsSync(apath(cfg, 'questions.json')) ? arr(readJson(apath(cfg, 'questions.json')).questions).filter((q) => q.status === 'open').length : 0,
  };
  return finish(cfg, rows, warnings, stats, opts);
}

function finish(cfg, rows, warnings, stats, opts) {
  const sp = wpath(cfg, 'gate-state.json');
  const st = !opts.reset && existsSync(sp) ? readJson(sp) : { round: 0 };
  const ok = rows.length === 0;
  st.round = ok ? 0 : st.round + 1;
  writeJson(sp, st);
  const handOver = !ok && st.round >= MAX_ROUNDS;
  const res = { result: ok ? 'PASS' : 'FAIL', round: st.round, handOver, errors: rows.length, stats, rows, warnings };
  writeJson(wpath(cfg, 'gate.json'), res);
  const md = ['# Lỗi gate vuong-arch, sửa trong nháp', '', `Vòng ${st.round}/${MAX_ROUNDS}. Sửa từng dòng trong \`${wpath(cfg, 'draft.json')}\` (cột "Chỗ" là đường dẫn trong nháp), rồi chạy check-draft.mjs.`, '',
    '| Kiểm | Chỗ | Lý do |', '|---|---|---|', ...rows.map((r) => `| ${CHECKS[r.check] || r.check} | ${r.where} | ${String(r.reason).replace(/\|/g, '\\|')} |`)];
  writeText(wpath(cfg, 'gate.md'), md.join('\n') + '\n');
  return res;
}

cli(import.meta.url, { bool: ['reset'], value: ['config'] }, (a, cfg) => {
  const r = gate(cfg, { reset: a.reset });
  const s = r.stats;
  if (s && s.adrs !== undefined) console.log(`Hạng mục: ${s.proposal} đề xuất, ${s.na} không áp dụng, ${s.question} câu hỏi. ADR: ${s.adrs}. Câu hỏi Q-ARCH-: ${s.questions} (${s.openArchQuestions} còn mở). NFR không cần ADR: ${s.nfrNoAdr}. Số không có ID nguồn: ${s.unsourcedNumbers}.`);
  for (const x of r.warnings) console.log(`CẢNH BÁO [${x.check}] ${x.where}: ${x.reason}`);
  if (r.result === 'PASS') { console.log('GATE ĐẠT.'); return 0; }
  console.log(`GATE KHÔNG ĐẠT: ${r.errors} lỗi (vòng ${r.round}/${MAX_ROUNDS}).`);
  for (const x of r.rows) console.log(`- [${x.check}] ${x.where}: ${x.reason}`);
  console.log(r.handOver ? 'Quá 3 vòng: CHUYỂN NGƯỜI. Đưa người xem W/gate.json.' : `Gửi ${wpath(cfg, 'gate.md')} cho writer, rồi chạy lại merge.mjs và gate.mjs.`);
  return 1;
});
