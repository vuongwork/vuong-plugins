#!/usr/bin/env node
// Step 2. node split.mjs [--config spec.config.json]
// Splits units.json into parts, one writer agent per part: by file, then by section (slide, sheet, page) when a file
// is over maxPartTokens, then by rows when one section is over it. Writes:
//   W/parts/part-NN.md      what the writer reads: the units to classify, one line each (a sheet or table row = one line)
//   W/parts/index.json      [{part, sourceCode, kind, sections, units, tokens}]
//   W/script-reasons.json   units no writer sees, with the reason the script gives (icons, skipped or private
//                           pictures, OCR-read pictures, empty units)
// A picture marked private (pii) and the OCR lines read from it are never written into a part file.
// Prints the number of parts and the estimated tokens. Exit 0, or 2 on usage errors.
import { readdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, loadIntake, scriptReason, sectionOf, estTokens, writeJson, writeText, wpath, PLUGIN, arr } from './lib.mjs';
import { checkInput } from './check-input.mjs';

const pad = (n) => String(n).padStart(2, '0');
const clip = (s, n) => { s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };

// Key that puts the cells of one sheet row, or one table row, on one line.
function rowKey(u) {
  const p = u.pos || {};
  if (u.type === 'cell') return `cell|${u.part}|${p.row}`;
  if (u.type === 'table') return `table|${u.part}|${p.slide ?? ''}|${p.shape ?? ''}|${p.table ?? ''}|${p.row}`;
  return null;
}
function label(u) {
  const p = u.pos || {};
  if (u.type === 'cell') return p.cell || `r${p.row}c${p.col}`;
  if (u.type === 'table') return `r${p.row}c${p.col}`;
  if (u.type === 'ocr_text') return `OCR${typeof u.conf === 'number' ? ` ${u.conf}` : ''}`;
  if (u.type === 'image') return 'ảnh';
  return u.type || 'text';
}
const unitText = (u, cfg) => (u.type === 'image' ? `đọc ảnh: ${join(cfg.intakeDir, u.file)}` : clip(u.text, 4000));

// Lines of one section: [{text, ids}] where a row of cells is one line.
function sectionLines(units, cfg) {
  const lines = [];
  let cur = null;
  for (const u of units) {
    const k = rowKey(u);
    const piece = `\`${u.id}\` [${label(u)}] ${unitText(u, cfg)}`;
    if (k && cur && cur.key === k) { cur.text += ` ‖ ${piece}`; cur.ids.push(u.id); continue; }
    cur = { key: k, text: (k ? `hàng ${u.pos?.row}: ` : '') + piece, ids: [u.id] };
    lines.push(cur);
  }
  return lines;
}

export function split(cfg) {
  const ci = checkInput(cfg);
  if (!ci.ok) throw new Error(`gói intake chưa đạt bước 1: ${ci.problems.join('; ')}`);
  const intake = loadIntake(cfg.intakeDir);
  const scriptReasons = {};
  const files = new Map(); // sourceCode -> Map(section -> units)
  for (const u of intake.units) {
    const r = scriptReason(u, intake);
    if (r) { scriptReasons[u.id] = r; continue; }
    const code = u.source_code || '-';
    if (!files.has(code)) files.set(code, new Map());
    const secs = files.get(code);
    const s = sectionOf(u);
    if (!secs.has(s)) secs.set(s, []);
    secs.get(s).push(u);
  }
  const kindOf = new Map(intake.sources.map((s) => [s.code, s.kind]));
  const max = cfg.maxPartTokens;
  // chunks = [{code, sections: [{name, lines}], tokens}]
  const chunks = [];
  for (const [code, secs] of files) {
    const all = [...secs].map(([name, us]) => ({ name, lines: sectionLines(us, cfg) }));
    const tok = (sections) => sections.reduce((t, s) => t + estTokens(s.name) + s.lines.reduce((x, l) => x + estTokens(l.text) + 2, 0), 0);
    if (tok(all) <= max) { chunks.push({ code, sections: all }); continue; }
    let cur = [];
    for (const s of all) {
      if (tok([s]) > max) { // one section over the budget: cut it by lines
        if (cur.length) { chunks.push({ code, sections: cur }); cur = []; }
        let lines = [], n = 1;
        for (const l of s.lines) {
          if (lines.length && tok([{ name: s.name, lines: [...lines, l] }]) > max) { chunks.push({ code, sections: [{ name: `${s.name} (đoạn ${n++})`, lines }] }); lines = []; }
          lines.push(l);
        }
        if (lines.length) chunks.push({ code, sections: [{ name: n > 1 ? `${s.name} (đoạn ${n})` : s.name, lines }] });
        continue;
      }
      if (cur.length && tok([...cur, s]) > max) { chunks.push({ code, sections: cur }); cur = []; }
      cur.push(s);
    }
    if (cur.length) chunks.push({ code, sections: cur });
  }
  const parts = chunks.map((c, i) => ({
    part: `part-${pad(i + 1)}`, sourceCode: c.code, kind: kindOf.get(c.code) || '-',
    sections: c.sections.map((s) => s.name), units: c.sections.flatMap((s) => s.lines.flatMap((l) => l.ids)), _c: c,
  }));
  // map of the other parts: first words of each section, so a writer knows what the others cover
  const head = (c) => c.sections.map((s) => `${s.name}: "${clip(s.lines[0]?.text.replace(/`[^`]*`\s*\[[^\]]*\]\s*/g, '') || '', 70)}"`).join('; ');
  const glossary = cfg.glossaryPath && existsSync(cfg.glossaryPath) ? cfg.glossaryPath : null;
  const presetModules = arr(cfg.modules);
  const partsDir = wpath(cfg, 'parts');
  if (existsSync(partsDir)) for (const n of readdirSync(partsDir)) if (/^part-\d+\.md$/.test(n)) rmSync(join(partsDir, n));
  for (const p of parts) {
    let md = `# ${p.part} / ${parts.length}\n\n`;
    md += `- Viết REQ, AC, NFR, câu hỏi bằng ngôn ngữ: \`${cfg.language}\`\n`;
    md += `- Glossary của dự án: ${glossary ? `\`${glossary}\`` : 'không có'}\n`;
    md += presetModules.length
      ? `- Module cố định (chỉ dùng các ID này): ${presetModules.map((m) => `\`${m.id}\` ${m.name || ''}`).join(', ')}\n`
      : '- Module: tự đề xuất theo nhóm chức năng nghiệp vụ (mục `modules` của file nháp)\n';
    md += `- File nháp phải ghi: \`${wpath(cfg, 'drafts', p.part + '.json')}\`\n`;
    md += `- Nguồn: file mã \`${p.sourceCode}\` (${p.kind}), mục: ${p.sections.join(', ')}\n`;
    md += `- Số đoạn phải phân loại: ${p.units.length}\n\n`;
    const others = parts.filter((o) => o !== p);
    if (others.length) {
      md += '## Các phần khác (chỉ để biết bối cảnh; không viết REQ cho đoạn của phần khác)\n\n';
      for (const o of others) md += `- ${o.part}: file \`${o.sourceCode}\` (${o.kind}). ${head(o._c)}\n`;
      md += '\n';
    }
    md += '## Đoạn nguồn của phần này\n\n';
    for (const s of p._c.sections) {
      md += `### ${s.name}\n\n`;
      for (const l of s.lines) md += `- ${l.text}\n`;
      md += '\n';
    }
    writeText(join(partsDir, `${p.part}.md`), md);
    p.tokens = estTokens(md);
  }
  const index = parts.map(({ _c, ...rest }) => rest);
  writeJson(join(partsDir, 'index.json'), { schemaVersion: 1, intake: cfg.intakeDir, parts: index });
  writeJson(wpath(cfg, 'script-reasons.json'), scriptReasons);
  // privacy self-check: no private picture or its OCR line inside a part file
  const privateIds = Object.entries(scriptReasons).filter(([, r]) => r.reason === 'image-pii').map(([id]) => id);
  const privateFiles = intake.units.filter((u) => intake.pii.has(u.image_hash) && u.file).map((u) => u.file);
  for (const p of parts) {
    const md = readFileSync(join(partsDir, `${p.part}.md`), 'utf8');
    for (const x of [...privateIds, ...privateFiles]) if (md.includes(x)) throw new Error(`${p.part}.md chứa ${x} của ảnh riêng tư: dừng, không gửi phần này cho model`);
  }
  const overhead = ['agents/writer.md', 'references/writing-rules.md', 'references/draft-format.md']
    .reduce((t, f) => t + (existsSync(join(PLUGIN, f)) ? estTokens(readFileSync(join(PLUGIN, f), 'utf8')) : 0), 0);
  return { parts: index, scriptReasons, overhead, privateCount: privateIds.length };
}

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  let r;
  try { r = split(cfg); } catch (e) { console.log(`Bước 2 KHÔNG ĐẠT: ${e.message}`); return 1; }
  console.log(`Bước 2: ${r.parts.length} phần. Mỗi agent đọc thêm khoảng ${r.overhead} token hướng dẫn.\n`);
  console.log('| Phần | File | Mục | Số đoạn | Token ước lượng của phần |\n|---|---|---|---|---|');
  for (const p of r.parts) console.log(`| ${p.part} | ${p.sourceCode} (${p.kind}) | ${p.sections.join(', ')} | ${p.units.length} | ${p.tokens} |`);
  const total = r.parts.reduce((t, p) => t + p.tokens, 0);
  const by = {};
  for (const x of Object.values(r.scriptReasons)) by[x.reason] = (by[x.reason] || 0) + 1;
  console.log(`\nTổng token đọc vào (phần + hướng dẫn): khoảng ${total + r.overhead * r.parts.length}.`);
  console.log(`Đoạn script tự xếp lý do, không gửi agent: ${Object.values(r.scriptReasons).length} (${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ') || 'không có'}).`);
  if (r.privateCount) console.log(`Ảnh riêng tư (pii) và dòng OCR của chúng không nằm trong phần nào: ${r.privateCount} đoạn.`);
  return 0;
});
