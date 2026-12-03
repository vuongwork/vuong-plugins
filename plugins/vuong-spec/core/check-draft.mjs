#!/usr/bin/env node
// Step 3, run by the writer agent on its own draft. node check-draft.mjs <part> [--config spec.config.json]
// Checks W/drafts/<part>.json against W/parts/index.json and references/draft-format.md: every unit of the part is
// classified once, temp IDs exist, each REQ has a role, a priority, sources from the part, a normal and an abnormal AC
// in Given/When/Then without banned words; a Must REQ has no question; an NFR has a target or a question; a question
// has context, two or more options and the impact. Prints one line per error. Exit 0 = no error, 1 = errors, 2 = usage.
import { existsSync } from 'node:fs';
import { cli, readJson, wpath, arr } from './lib.mjs';

export const CLASSES = {
  requirement: { refs: 'R', label: 'câu yêu cầu, sinh REQ' },
  nfr: { refs: 'N', label: 'sinh NFR' },
  'design-note': { refs: 'D', label: 'mô tả giải pháp, ghi vào ghi chú cho thiết kế' },
  question: { refs: 'Q', label: 'chưa rõ hoặc mâu thuẫn, chờ câu hỏi' },
  current: { label: 'câu hiện trạng' },
  example: { label: 'câu ví dụ' },
  heading: { label: 'tiêu đề, nhãn, tên cột' },
  'out-of-scope': { note: true, label: 'ngoài phạm vi' },
};
export const NFR_CATEGORIES = ['performance', 'security', 'availability', 'operability', 'compatibility', 'other'];
const SLUG = /^[a-z][a-z0-9-]*$/;
const TMP = { R: /^R\d+$/, N: /^N\d+$/, Q: /^Q\d+$/, D: /^D\d+$/ };
const str = (v) => typeof v === 'string' && v.trim() !== '';

export function wordRe(w) { return new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'iu'); }

// Checks one AC text: Given/When/Then keywords and banned words. Returns messages.
export function acProblems(text, cfg) {
  const out = [];
  if (!str(text)) return ['AC trống'];
  for (const k of cfg.acKeywords || ['Given', 'When', 'Then']) if (!wordRe(k).test(text)) out.push(`thiếu "${k}" (viết dạng Given/When/Then)`);
  for (const w of cfg.acBannedWords || []) if (wordRe(w).test(text)) out.push(`có chữ "${w}": thay bằng dữ liệu cụ thể`);
  return out;
}

export function checkDraft(draft, partUnits, cfg) {
  const errs = [];
  const E = (where, msg) => errs.push({ where, msg });
  if (!draft || typeof draft !== 'object') return [{ where: '-', msg: 'file nháp không phải object JSON' }];
  for (const k of ['reqs', 'nfrs', 'questions', 'designNotes', 'units']) if (!Array.isArray(draft[k])) E(k, `thiếu mảng "${k}" (để [] nếu không có)`);
  if (!str(draft.summary)) E('summary', 'thiếu "summary": 1 đến 3 câu tóm tắt phần này cho người duyệt');
  const inPart = new Set(partUnits);
  const tmp = new Map();
  const reg = (kind, item, where) => {
    if (!TMP[kind].test(String(item?.tmp))) { E(where, `"tmp" phải dạng ${kind}1, ${kind}2 …`); return; }
    if (tmp.has(item.tmp)) E(where, `tmp ${item.tmp} trùng`);
    tmp.set(item.tmp, item);
  };
  const preset = new Set(arr(cfg.modules).map((m) => m.id));
  const modules = new Set();
  arr(draft.modules).forEach((m, i) => {
    if (!SLUG.test(String(m?.key))) E(`modules[${i}]`, '"key" phải là chữ thường, số, gạch ngang, ví dụ "order-entry"');
    else modules.add(m.key);
    if (!str(m?.name)) E(`modules[${i}]`, 'thiếu "name"');
  });
  const srcOk = (list, where, need = true) => {
    if (!Array.isArray(list) || (need && list.length === 0)) { E(where, '"source" phải là mảng ID SRC- của phần này, ít nhất 1'); return; }
    for (const s of list) if (!inPart.has(s)) E(where, `source ${s} không thuộc phần này`);
  };
  arr(draft.reqs).forEach((r, i) => {
    const w = `reqs[${i}] ${r?.tmp ?? ''}`.trim();
    reg('R', r, w);
    if (!str(r.title)) E(w, 'thiếu "title"');
    if (!str(r.text)) E(w, 'thiếu "text"');
    if (!arr(r.roles).filter(str).length) E(w, 'thiếu vai người dùng: "roles" có ít nhất 1 vai, và "text" viết "<vai> phải …"');
    if (!['Must', 'Should'].includes(r.priority)) E(w, '"priority" phải là Must hoặc Should');
    if (preset.size ? !preset.has(r.module) : !modules.has(r.module)) E(w, `module "${r.module}" không có trong ${preset.size ? 'danh sách module cố định' : '"modules" của file nháp'}`);
    srcOk(r.source, w);
    const acs = arr(r.acs);
    if (!acs.some((a) => a?.kind === 'normal')) E(w, 'thiếu AC bình thường (kind "normal")');
    if (!acs.some((a) => a?.kind === 'abnormal')) E(w, 'thiếu AC bất thường hoặc biên (kind "abnormal")');
    acs.forEach((a, j) => {
      if (!['normal', 'abnormal'].includes(a?.kind)) E(`${w} acs[${j}]`, '"kind" phải là normal hoặc abnormal');
      for (const m of acProblems(a?.text, cfg)) E(`${w} acs[${j}]`, m);
    });
  });
  arr(draft.nfrs).forEach((n, i) => {
    const w = `nfrs[${i}] ${n?.tmp ?? ''}`.trim();
    reg('N', n, w);
    if (!str(n.title)) E(w, 'thiếu "title"');
    if (!NFR_CATEGORIES.includes(n.category)) E(w, `"category" phải là một trong ${NFR_CATEGORIES.join(', ')}`);
    srcOk(n.source, w);
    if (n.key !== undefined && !SLUG.test(String(n.key))) E(w, '"key" phải là chữ thường, số, gạch ngang');
  });
  arr(draft.questions).forEach((q, i) => {
    const w = `questions[${i}] ${q?.tmp ?? ''}`.trim();
    reg('Q', q, w);
    if (!str(q.context)) E(w, 'thiếu "context": câu hỏi về chuyện gì, tài liệu đang nói gì');
    if (arr(q.options).filter(str).length < 2) E(w, '"options" cần ít nhất 2 phương án cụ thể');
    if (!str(q.impact)) E(w, 'thiếu "impact": hệ quả nếu chọn sai');
    srcOk(q.source, w);
  });
  arr(draft.designNotes).forEach((d, i) => {
    const w = `designNotes[${i}] ${d?.tmp ?? ''}`.trim();
    reg('D', d, w);
    if (!str(d.text)) E(w, 'thiếu "text"');
    srcOk(d.source, w);
  });
  arr(draft.glossary).forEach((g, i) => { if (!str(g?.term)) E(`glossary[${i}]`, 'thiếu "term"'); });
  // links between items
  const kindOf = (t) => (typeof t === 'string' ? t[0] : '');
  arr(draft.reqs).forEach((r, i) => {
    for (const q of arr(r.questions)) if (!tmp.has(q) || kindOf(q) !== 'Q') E(`reqs[${i}] ${r.tmp}`, `questions có ${q} không phải câu hỏi của phần này`);
  });
  arr(draft.nfrs).forEach((n, i) => {
    for (const q of arr(n.questions)) if (!tmp.has(q) || kindOf(q) !== 'Q') E(`nfrs[${i}] ${n.tmp}`, `questions có ${q} không phải câu hỏi của phần này`);
  });
  arr(draft.questions).forEach((q, i) => {
    for (const r of arr(q.refs)) if (!tmp.has(r) || !['R', 'N'].includes(kindOf(r))) E(`questions[${i}] ${q.tmp}`, `refs có ${r} không phải REQ hay NFR của phần này`);
  });
  // questions that hang on a REQ or NFR (either side may record the link)
  const qOf = new Map();
  for (const x of [...arr(draft.reqs), ...arr(draft.nfrs)]) qOf.set(x.tmp, new Set(arr(x.questions)));
  for (const q of arr(draft.questions)) for (const r of arr(q.refs)) qOf.get(r)?.add(q.tmp);
  arr(draft.reqs).forEach((r, i) => { if (r.priority === 'Must' && qOf.get(r.tmp)?.size) E(`reqs[${i}] ${r.tmp}`, `REQ Must còn câu hỏi mở ${[...qOf.get(r.tmp)].join(', ')}: để Should, hoặc bỏ câu hỏi nếu tài liệu đã trả lời`); });
  arr(draft.nfrs).forEach((n, i) => { if (!str(n.target) && !qOf.get(n.tmp)?.size) E(`nfrs[${i}] ${n.tmp}`, 'không có "target" đo được: ghi target có số từ tài liệu, hoặc tạo câu hỏi Q và ghi vào "questions"'); });
  // classification of every unit
  const seen = new Map();
  arr(draft.units).forEach((u, i) => {
    const w = `units[${i}] ${u?.id ?? ''}`.trim();
    if (!inPart.has(u?.id)) { E(w, `${u?.id} không phải đoạn của phần này`); return; }
    if (seen.has(u.id)) E(w, `${u.id} được phân loại hai lần`);
    seen.set(u.id, u);
    const c = CLASSES[u.class];
    if (!c) { E(w, `"class" phải là một trong ${Object.keys(CLASSES).join(', ')}`); return; }
    if (c.refs) {
      const refs = arr(u.refs);
      if (!refs.length) E(w, `class ${u.class} cần "refs" trỏ tới ${c.refs}…`);
      for (const r of refs) if (!tmp.has(r) || kindOf(r) !== c.refs) E(w, `refs có ${r}: class ${u.class} chỉ trỏ tới ${c.refs}… của phần này`);
    }
    if (c.note && !str(u.note)) E(w, `class ${u.class} cần "note" ghi lý do`);
  });
  const missing = partUnits.filter((id) => !seen.has(id));
  if (missing.length) E('units', `${missing.length} đoạn chưa phân loại: ${missing.slice(0, 20).join(', ')}${missing.length > 20 ? ' …' : ''}`);
  return errs;
}

export function partUnits(cfg, part) {
  const idx = readJson(wpath(cfg, 'parts', 'index.json'));
  const p = arr(idx.parts).find((x) => x.part === part);
  if (!p) throw new Error(`không có ${part} trong ${wpath(cfg, 'parts', 'index.json')}`);
  return p.units;
}

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  const part = a._[0];
  if (!part) { console.error('Cách dùng: node check-draft.mjs <part-NN> [--config spec.config.json]'); return 2; }
  const f = wpath(cfg, 'drafts', `${part}.json`);
  if (!existsSync(f)) { console.log(`Chưa có ${f}`); return 1; }
  let draft;
  try { draft = readJson(f); } catch (e) { console.log(`${f}: JSON lỗi: ${e.message}`); return 1; }
  const errs = checkDraft(draft, partUnits(cfg, part), cfg);
  if (!errs.length) { console.log(`${part}: ĐẠT. ${draft.reqs.length} REQ, ${draft.nfrs.length} NFR, ${draft.questions.length} câu hỏi, ${draft.designNotes.length} ghi chú cho thiết kế, ${draft.units.length} đoạn đã phân loại.`); return 0; }
  console.log(`${part}: ${errs.length} lỗi`);
  for (const e of errs) console.log(`- ${e.where}: ${e.msg}`);
  return 1;
});
