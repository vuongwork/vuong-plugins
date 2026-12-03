#!/usr/bin/env node
// Step 1. node check-input.mjs [--config arch.config.json] [--draft]
// Checks requirements.json: it exists, follows requirements.v1 (contracts/schema-check.mjs), has business modules,
// and has approvedBy. --draft lets an unapproved file through (every output then says "bản nháp").
// Also checks arch.config.json: extraItems have key + title, constraints have id CST-<n> + text.
// Prints each problem. Exit 0 = ready, 1 = not ready, 2 = usage.
import { existsSync } from 'node:fs';
import { cli, readJson, arr, str, ITEMS, modeOf } from './lib.mjs';
import { checkSchema, loadSchema } from '../contracts/schema-check.mjs';

export function checkInput(cfg, opts = {}) {
  const problems = [];
  const p = cfg.requirementsPath;
  if (!p) return { ok: false, problems: ['arch.config.json chưa có "requirements" (đường dẫn requirements.json)'] };
  if (!existsSync(p)) return { ok: false, problems: [`không có ${p}: chạy vuong-spec (phần requirement) trước, hoặc sửa "requirements" trong arch.config.json`] };
  let R;
  try { R = readJson(p); } catch (e) { return { ok: false, problems: [`${p} không phải JSON hợp lệ: ${e.message}`] }; }
  for (const e of checkSchema(loadSchema('requirements.v1.schema.json'), R)) problems.push(`sai schema requirements.v1: ${e}`);
  if (!arr(R.modules).length) problems.push('requirements.json không có "modules" (module nghiệp vụ do vuong-spec đề xuất): chạy lại merge của vuong-spec');
  if (!arr(R.reqs).some((r) => r.status !== 'dropped')) problems.push('requirements.json không có REQ nào đang dùng');
  const approved = typeof R.approvedBy === 'string' && R.approvedBy.trim() !== '';
  if (!approved && !opts.draft) problems.push('requirements.json chưa duyệt: thiếu "approvedBy". Người duyệt ghi field này, hoặc chạy với --draft (mọi file ra ghi "bản nháp")');
  const keys = new Set(ITEMS.map((i) => i.key));
  cfg.extraItems.forEach((x, i) => {
    if (!/^[a-z][a-z0-9-]*$/.test(x?.key || '')) problems.push(`arch.config.json extraItems[${i}]: "key" chữ thường, số, gạch ngang`);
    else if (keys.has(x.key)) problems.push(`arch.config.json extraItems[${i}]: key "${x.key}" trùng hạng mục có sẵn`);
    else keys.add(x.key);
    if (!str(x?.title)) problems.push(`arch.config.json extraItems[${i}]: thiếu "title"`);
  });
  const cst = new Set();
  cfg.constraints.forEach((c, i) => {
    if (!/^CST-\d+$/.test(c?.id || '')) problems.push(`arch.config.json constraints[${i}]: "id" dạng CST-<số>`);
    else if (cst.has(c.id)) problems.push(`arch.config.json constraints[${i}]: id ${c.id} trùng`);
    else cst.add(c.id);
    if (!str(c?.text)) problems.push(`arch.config.json constraints[${i}]: thiếu "text"`);
  });
  return { ok: problems.length === 0, problems, approved, reqs: arr(R.reqs).length, nfrs: arr(R.nfrs).length, notes: arr(R.designNotes).length, modules: arr(R.modules).length };
}

cli(import.meta.url, { bool: ['draft'], value: ['config'] }, (a, cfg) => {
  const r = checkInput(cfg, { draft: a.draft });
  if (!r.ok) { console.log('Bước 1 KHÔNG ĐẠT:'); for (const p of r.problems) console.log(`- ${p}`); return 1; }
  console.log(`Bước 1 ĐẠT: ${cfg.requirementsPath}: ${r.reqs} REQ, ${r.nfrs} NFR, ${r.notes} ghi chú cho thiết kế, ${r.modules} module. ${r.approved ? 'Đã duyệt.' : 'CHƯA DUYỆT, chạy bản nháp (--draft).'} Chế độ: ${modeOf(cfg) === 'init' ? 'khởi tạo' : 'bổ sung'}.`);
  return 0;
});
