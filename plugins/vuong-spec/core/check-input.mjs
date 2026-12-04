#!/usr/bin/env node
// Step 1. node check-input.mjs [--config spec.config.json]
// Checks the intake package named in spec.config.json: every file exists, gate.json says PASS, units.json has as many
// units as gate.json counted. Prints each missing or failing file by name. Exit 0 = ready, 1 = not ready, 2 = usage.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { cli, readJson, INTAKE_FILES, arr } from './lib.mjs';

export function checkInput(cfg) {
  const problems = [];
  if (!cfg.intakeDir) return { ok: false, problems: ['spec.config.json chưa có "intake" (thư mục gói intake)'] };
  if (!existsSync(cfg.intakeDir)) return { ok: false, problems: [`không có thư mục gói intake ${cfg.intakeDir}`] };
  for (const f of INTAKE_FILES) if (!existsSync(join(cfg.intakeDir, f))) problems.push(`thiếu ${join(cfg.intakeDir, f)}`);
  if (problems.length) return { ok: false, problems };
  let gate, units;
  try { gate = readJson(join(cfg.intakeDir, 'gate.json')); } catch (e) { return { ok: false, problems: [`gate.json không đọc được: ${e.message}`] }; }
  try { units = arr(readJson(join(cfg.intakeDir, 'units.json')).units); } catch (e) { return { ok: false, problems: [`units.json không đọc được: ${e.message}`] }; }
  if (gate.result !== 'PASS') problems.push(`gate.json: result = ${gate.result}, cần PASS (chạy lại gate của vuong-intake)`);
  if (typeof gate.units === 'number' && gate.units !== units.length) problems.push(`units.json có ${units.length} đoạn, gate.json ghi ${gate.units}: gói intake đã đổi sau gate, chạy lại gate của vuong-intake`);
  if (gate.needs_reading_without_decision) problems.push(`gate.json: ${gate.needs_reading_without_decision} ảnh chưa có quyết định duyệt ảnh`);
  const seen = new Set();
  for (const u of units) {
    if (!u.id) { problems.push('units.json: có đoạn không có ID'); break; }
    if (seen.has(u.id)) problems.push(`units.json: ID trùng ${u.id}`);
    seen.add(u.id);
  }
  return { ok: problems.length === 0, problems, units: units.length, gate };
}

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  const r = checkInput(cfg);
  if (!r.ok) { console.log('Bước 1 KHÔNG ĐẠT:'); for (const p of r.problems) console.log(`- ${p}`); return 1; }
  console.log(`Bước 1 ĐẠT: gói intake ${cfg.intakeDir}, ${r.units} đoạn, gate PASS.`);
  return 0;
});
