#!/usr/bin/env node
// GENERATED from shared/contracts/trace.mjs by tools/sync-shared.py. Do not edit this copy: edit shared/contracts/trace.mjs, then run that script.
// trace.mjs [--root <dir>] [--module <m>] [--only <rules>] [--json]
// Checks that the chain requirement -> design -> contract -> test -> code has no break (docs/contracts.md, section
// 'trace.mjs'). Prints one table of errors: rule, ID, file, reason. Exit 0 = no break, 1 = breaks, 2 = wrong usage.
// --only takes rule keys separated by commas (see RULES) so a plugin early in the chain checks only its part,
// e.g. vuong-arch: --only nfr-adr. No model, no network.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import {
  loadProject, parseArgs, table, loadErrorsAsRows,
  checkReqHasAc, checkRefsToReq, checkReqCovered, checkFields, checkAcHasTc, checkTcRefs,
} from './contracts-lib.mjs';

const USAGE = 'Cách dùng: node trace.mjs [--root <thư mục dự án>] [--module <module>] [--only <luật,luật>] [--json]';

const arr = (v) => (Array.isArray(v) ? v : []);
const dropped = (x) => x && (x.status === 'dropped' || x['x-status'] === 'dropped');

// An NFR that needs no architecture decision is listed in code.config.json "nfrWithoutAdr" with a reason
// (docs/contracts.md section 5.1); the tech lead approves that list with the rest of code.config.json.
function nfrAdr(ctx) {
  const used = new Set(ctx.adrs.flatMap((a) => a.refs));
  const cfgFile = ctx.P('codeConfig');
  const out = [];
  const exempt = new Set();
  const listed = new Set();
  for (const x of arr(ctx.codeConfig.data?.nfrWithoutAdr)) {
    const reason = typeof x?.reason === 'string' ? x.reason.trim() : '';
    if (ctx.requirements.data && !ctx.nfrs.some((n) => n.id === x?.id)) out.push({ rule: 'NFR không có ADR', id: x?.id ?? '-', file: cfgFile, reason: 'nfrWithoutAdr ghi ID không phải NFR có trong requirements.json' });
    else if (!reason) { out.push({ rule: 'NFR không có ADR', id: x.id, file: cfgFile, reason: 'nfrWithoutAdr thiếu lý do (reason)' }); listed.add(x.id); }
    else { exempt.add(x.id); listed.add(x.id); }
  }
  const missing = ctx.nfrs.filter((n) => !dropped(n) && !used.has(n.id) && !listed.has(n.id))
    .map((n) => ({ rule: 'NFR không có ADR', id: n.id, file: ctx.requirementsFile, reason: 'không ADR nào trỏ tới (dòng "Trỏ tới:" trong ADR), và không có trong nfrWithoutAdr của code.config.json' }));
  return [...out, ...missing];
}

function ruleUsed(ctx, module) {
  const used = new Set();
  for (const a of ctx.apis) if (!dropped(a.op)) arr(a.op['x-rule']).forEach((r) => used.add(r));
  for (const j of ctx.jobs) arr(j.rules).forEach((r) => used.add(r));
  return ctx.rules.filter((r) => !dropped(r) && (!module || r._module === module) && !used.has(r.id))
    .map((r) => ({ rule: 'RULE không được dùng', id: r.id, file: r._file, reason: 'không API nào ghi trong x-rule, không job nào ghi trong rules' }));
}

function codeGate(ctx, module) {
  const g = ctx.codeGate.data;
  if (!g) return [];
  const f = ctx.P('codeGate');
  const mod = (id) => ctx.ids.get(id)?.module;
  const keep = (id) => !module || mod(id) === module || mod(id) === undefined;
  return [
    ...arr(g.missingInCode).filter(keep).map((id) => ({ rule: 'Contract và code lệch', id, file: f, reason: 'API có trong contract, code chưa có' })),
    ...arr(g.notInContract).filter(keep).map((id) => ({ rule: 'Contract và code lệch', id, file: f, reason: 'code có API này, contract không có' })),
  ];
}

export const RULES = {
  'req-ac': ['REQ không có AC', checkReqHasAc],
  'req-design': ['REQ không có API, SCR hay RULE trỏ tới', checkReqCovered],
  'nfr-adr': ['NFR không có ADR', nfrAdr],
  'ref-req': ['API, SCR, RULE trỏ tới ID không tồn tại', checkRefsToReq],
  'scr-field': ['Field SCR chưa gắn field API, hoặc lệch kiểu, độ dài', checkFields],
  'rule-used': ['RULE không được API hay job nào dùng', ruleUsed],
  'ac-tc': ['AC không có TC', checkAcHasTc],
  'tc-ref': ['TC trỏ tới ID không tồn tại', checkTcRefs],
  'code-gate': ['API lệch giữa contract và code (đọc từ gate của vuong-code)', codeGate],
};

export function trace(root, opts = {}) {
  const keys = opts.only ? opts.only.split(',').map((s) => s.trim()).filter(Boolean) : Object.keys(RULES);
  for (const k of keys) if (!RULES[k]) throw new Error(`không có luật "${k}"; các luật: ${Object.keys(RULES).join(', ')}`);
  const ctx = loadProject(root, opts);
  const rows = [...loadErrorsAsRows(ctx)];
  for (const k of keys) rows.push(...RULES[k][1](ctx, opts.module));
  return { ok: rows.length === 0, errors: rows.length, rules: keys, rows };
}

export function render(res, module) {
  let s = `# trace${module ? `: module ${module}` : ''}\n\nLuật đã chạy: ${res.rules.join(', ')}\n\n`;
  if (res.rows.length) s += table(res.rows, [['rule', 'Luật'], ['id', 'ID'], ['file', 'File'], ['reason', 'Lý do']]) + '\n';
  s += res.ok ? 'KẾT QUẢ: ĐẠT. Chuỗi không đứt.\n' : `KẾT QUẢ: KHÔNG ĐẠT. ${res.errors} chỗ đứt.\n`;
  return s;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) {
  let a, res;
  try {
    a = parseArgs(process.argv.slice(2), { bool: ['json', 'help'], value: ['root', 'module', 'only'] });
    if (a.help) { console.log(USAGE); process.exit(0); }
    if (a._.length) throw new Error(`thừa tham số: ${a._.join(' ')}`);
    res = trace(a.root || '.', { module: a.module, only: a.only });
  } catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }
  process.stdout.write(a.json ? JSON.stringify(res, null, 2) + '\n' : render(res, a.module));
  process.exit(res.ok ? 0 : 1);
}
