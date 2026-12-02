#!/usr/bin/env node
// GENERATED from shared/contracts/ready.mjs by tools/sync-shared.py. Do not edit this copy: edit shared/contracts/ready.mjs, then run that script.
// ready.mjs <module> [--root <dir>] [--fe] [--json]
// Checks that module <module> has every input vuong-code needs (docs/contracts.md, section 'Input của vuong-code'):
// the inputs the code agents read (tech base, design.md, approved OpenAPI contract, design-data for FE) and the inputs
// only the gate checks (REQ/AC, test cases, open questions). Each missing item is reported with its file and ID.
// Exit 0 = ready, 1 = not ready, 2 = wrong usage. No model, no network.
import { existsSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkSchema, loadSchema } from './schema-check.mjs';
import {
  loadProject, SECTIONS, operations, isId, parseArgs, table, loadErrorsAsRows,
  checkReqHasAc, checkRefsToReq, checkReqCovered, checkFields, checkXLinks, checkAcHasTc, checkTcRefs, tcModules,
} from './contracts-lib.mjs';

const USAGE = 'Cách dùng: node ready.mjs <module> [--root <thư mục dự án>] [--fe] [--json]';

export function ready(root, module, opts = {}) {
  const ctx = loadProject(root, opts);
  const groups = [];
  const G = (name, rows, na) => groups.push({ name, rows, na });
  const row = (id, file, reason) => ({ id, file, reason });

  // 1. Tech base (vuong-arch)
  {
    const rows = [];
    const f = ctx.P('codeConfig');
    if (ctx.codeConfig.missing) rows.push(row('-', f, 'thiếu file code.config.json'));
    else if (ctx.codeConfig.data) {
      const c = ctx.codeConfig.data;
      if (typeof c.profile !== 'string' || !c.profile.trim()) rows.push(row('-', f, 'thiếu profile'));
      if (!Array.isArray(c.modules) || c.modules.length === 0) rows.push(row('-', f, 'thiếu danh sách module (modules)'));
      else if (!ctx.modules.some((m) => m.id === module)) rows.push(row(module, f, `module ${module} không có trong danh sách modules`));
    }
    const adr = join(ctx.root, ctx.P('adrDir'));
    if (!existsSync(adr) || !statSync(adr).isDirectory() || !readdirSync(adr).some((n) => /^ADR-.*\.md$/i.test(n))) rows.push(row('ADR-', ctx.P('adrDir'), 'chưa có file ADR nào (ADR-*.md)'));
    for (const k of ['techSolution', 'convention']) if (!existsSync(join(ctx.root, ctx.P(k)))) rows.push(row('-', ctx.P(k), 'thiếu file'));
    G('Nền kỹ thuật (vuong-arch)', rows);
  }

  // 2. design.md
  {
    const rows = [];
    const d = ctx.designs.get(module);
    const f = ctx.P('designMd', module);
    if (!d) rows.push(row('-', f, 'thiếu file design.md của module'));
    else {
      for (const p of d.problems) rows.push(row(p.section ? `phần ${SECTIONS.find((s) => s[0] === p.section)[1]}` : '-', f, p.reason));
      if (d.data.module !== undefined && d.data.module !== module) rows.push(row('-', f, `khối design-module ghi module "${d.data.module}", không phải "${module}"`));
      const missing = new Set(d.problems.filter((p) => p.section).map((p) => p.section));
      const errs = checkSchema(loadSchema('design-module.v1.schema.json'), d.data)
        .filter((e) => !SECTIONS.some(([k]) => missing.has(k) && (e.startsWith(`$.sections.${k}`) || e === `$.sections: missing required "${k}"`)));
      for (const e of errs) rows.push(row('-', f, `sai schema design-module.v1: ${e}`));
    }
    G('design.md (vuong-spec, phần design)', rows);
  }

  // 3. OpenAPI contract
  {
    const rows = [];
    const c = ctx.contracts.get(module);
    const f = ctx.P('openapi', module);
    if (!c) { if (!ctx.loadErrors.some((e) => e.file === f)) rows.push(row('-', f, 'thiếu contract OpenAPI (openapi.json) của module')); }
    else {
      if (!c.doc?.info?.['x-approved']?.by) rows.push(row('-', f, 'contract chưa duyệt: thiếu info.x-approved.by'));
      const ops = operations(c.doc);
      if (ops.length === 0) rows.push(row('-', f, 'contract không có operation nào'));
      for (const o of ops) {
        if (o.op['x-status'] === 'dropped') continue;
        const name = o.op.operationId || `${o.method} ${o.path}`;
        if (!isId('API', o.op.operationId)) rows.push(row(name, f, `operationId phải là ID API-… (đang là ${JSON.stringify(o.op.operationId ?? null)})`));
        const xr = o.op['x-req'];
        if (!Array.isArray(xr) || xr.length === 0) rows.push(row(name, f, 'thiếu x-req'));
      }
      for (const e of checkXLinks(ctx, module)) rows.push(row(e.id, e.file, e.reason));
    }
    G('Contract OpenAPI (vuong-spec, phần design)', rows);
  }

  // 4. design-data (FE only)
  {
    const m = ctx.modules.find((x) => x.id === module);
    const fe = opts.fe || (Array.isArray(m?.layers) && m.layers.includes('fe'));
    if (!fe) G('design-data (vuong-design)', [], 'module không có lớp fe trong code.config.json (layers)');
    else {
      const rows = [];
      const f = ctx.designDataFile;
      if (ctx.designData.missing) rows.push(row('-', f, 'thiếu design-data.json'));
      else if (ctx.designData.data) {
        if (!ctx.screens.some((s) => s.modules.has(module))) rows.push(row('SCR-', f, `không có màn hình nào của module ${module} (screen cần scr và req)`));
        for (const e of checkFields(ctx, module)) rows.push(row(e.id, e.file, e.reason));
      }
      G('design-data (vuong-design)', rows);
    }
  }

  // 5. REQ, AC, NFR
  {
    const rows = [];
    const f = ctx.requirementsFile;
    if (ctx.requirements.missing) rows.push(row('-', f, 'thiếu requirements.json'));
    else if (ctx.requirements.data) {
      for (const e of ctx.requirementsSchemaErrors || []) rows.push(row('-', f, `sai schema requirements.v1: ${e}`));
      if (!ctx.reqs.some((r) => r.module === module && r.status !== 'dropped')) rows.push(row('REQ-', f, `không có REQ nào của module ${module}`));
      for (const e of [...checkReqHasAc(ctx, module), ...checkRefsToReq(ctx, module), ...checkReqCovered(ctx, module)]) rows.push(row(e.id, e.file, e.reason));
    }
    G('REQ, AC (vuong-spec, phần requirement)', rows);
  }

  // 6. Test cases. "Test chạy đạt" is checked by the vuong-code gate after the code exists, not here (docs/contracts.md).
  {
    const rows = [];
    const f = ctx.testCasesFile;
    if (ctx.testCases.missing) rows.push(row('-', f, 'thiếu test-cases.json'));
    else if (ctx.testCases.data) {
      if (!ctx.tcs.some((t) => tcModules(ctx, t).has(module))) rows.push(row('TC-', f, `không có test case nào của module ${module}`));
      for (const e of [...checkAcHasTc(ctx, module), ...checkTcRefs(ctx, module)]) rows.push(row(e.id, e.file, e.reason));
    }
    G('Test case (vuong-test)', rows);
  }

  // 7. Open questions
  {
    const rows = [];
    const f = ctx.requirementsFile;
    for (const q of ctx.questions) {
      const ms = new Set(q.module ? [q.module] : []);
      for (const r of q.refs || []) { const x = ctx.ids.get(r); if (x?.module) ms.add(x.module); }
      if (!ms.has(module)) continue;
      if (q.status === 'open') rows.push(row(q.id, f, 'câu hỏi còn mở'));
      else if (q.status === 'assumed' && (!q.assumption || !q.signedBy)) rows.push(row(q.id, f, q.assumption ? 'đã ghi giả định nhưng người duyệt chưa ký (signedBy)' : 'trạng thái assumed nhưng chưa ghi giả định (assumption)'));
    }
    G('Câu hỏi mở (vuong-intake, vuong-spec)', rows);
  }

  const loadRows = loadErrorsAsRows(ctx).map((e) => ({ id: e.id, file: e.file, reason: e.reason }));
  if (loadRows.length) groups.unshift({ name: 'Đọc file', rows: loadRows });
  const failed = groups.reduce((n, g) => n + g.rows.length, 0);
  return { module, ok: failed === 0, errors: failed, groups };
}

export function render(res) {
  let s = `# ready: module ${res.module}\n\n`;
  for (const g of res.groups) {
    s += `## ${g.name}: ${g.na ? 'không áp dụng' : g.rows.length ? `KHÔNG ĐẠT (${g.rows.length})` : 'đạt'}\n\n`;
    if (g.na) s += `${g.na}\n\n`;
    else if (g.rows.length) s += table(g.rows, [['id', 'ID'], ['file', 'File'], ['reason', 'Lý do']]) + '\n';
  }
  s += res.ok ? `KẾT QUẢ: ĐẠT. Module ${res.module} đủ input để code.\n` : `KẾT QUẢ: KHÔNG ĐẠT. ${res.errors} mục thiếu; sửa ở plugin ghi file đó rồi chạy lại.\n`;
  return s;
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) {
  let a;
  try { a = parseArgs(process.argv.slice(2), { bool: ['fe', 'json', 'help'], value: ['root'] }); } catch (e) { console.error(`${e.message}\n${USAGE}`); process.exit(2); }
  if (a.help) { console.log(USAGE); process.exit(0); }
  if (a._.length !== 1) { console.error(USAGE); process.exit(2); }
  const res = ready(a.root || '.', a._[0], { fe: a.fe });
  process.stdout.write(a.json ? JSON.stringify(res, null, 2) + '\n' : render(res));
  process.exit(res.ok ? 0 : 1);
}
