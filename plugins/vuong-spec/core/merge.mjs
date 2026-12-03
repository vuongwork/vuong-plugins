#!/usr/bin/env node
// Steps 4 and 5. node merge.mjs [--config spec.config.json]
// Merges the drafts W/drafts/part-NN.json into one requirements.json (schema requirements.v1) and gives the IDs.
// - IDs come from the ledger <out>.ids.json (key -> ID). The key of a REQ is its first source unit in document order
//   plus its rank among the REQs of that unit, so the same drafts give the same IDs, and a new draft of the same
//   source keeps them. AC key = REQ key + kind + rank; NFR key = its "key" or first source + rank; question key =
//   first source + rank.
// - Every source unit ID goes into "sources" (array, document order); "source" holds only the first one, for readers
//   that know only that field.
// - An item of the previous requirements.json that is not produced again keeps its ID with status "dropped"; a
//   question gets status "dropped" and "droppedReason" (source units gone, or no writer produces it any more). A
//   number is never given twice.
// - A draft item whose source units are all gone from units.json is left out (so its ID becomes dropped).
// - A previous file written before "sources" existed ("source" = IDs joined by ", ") is read as such.
// - The security NFR of templates/security-nfrs.json are added, each with an open question, when no writer wrote
//   one with the same key.
// - Answers already given to a question (status answered / assumed) and approvedBy are kept; approvedBy is removed
//   when the content changed since the approval.
// Step 5 writes W/coverage.json: one row per unit of units.json with the REQ, NFR, question or design note it went
// to, or the reason no REQ came from it.
// Also writes W/origin.json (ID -> part and temp ID, for the gate) and W/extra.json (part summaries, glossary
// proposals, module names, notes of this merge). Exit 0, 1 when a draft is missing or has errors (still merged).
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { cli, readJson, writeJson, wpath, loadIntake, unitOrder, arr, PLUGIN } from './lib.mjs';
import { checkDraft, CLASSES } from './check-draft.mjs';

const pad3 = (n) => String(n).padStart(3, '0');
const LABELS = {
  vi: { options: 'Phương án', impact: 'Nếu chọn sai' },
  en: { options: 'Options', impact: 'If the wrong option is chosen' },
  ja: { options: '選択肢', impact: '誤った場合の影響' },
};
export const SCRIPT_REASONS = {
  'image-icon': 'ảnh icon',
  'image-skip': 'ảnh người duyệt chọn bỏ qua',
  'image-ocr': 'ảnh đã OCR, chữ nằm ở các dòng OCR',
  'image-pii': 'ảnh riêng tư (pii), không gửi model',
  'image-human': 'chờ người đọc ảnh',
  'image-undecided': 'ảnh chưa có quyết định duyệt ảnh',
  empty: 'đoạn không có chữ',
};

function questionText(q, lang) {
  const L = LABELS[lang] || LABELS.en;
  const opts = arr(q.options).map((o, i) => `(${i + 1}) ${o}`).join('; ');
  return `${q.context.trim()} ${L.options}: ${opts}. ${L.impact}: ${q.impact.trim()}`;
}
// An item of a requirements.json written before 'sources' existed: 'source' held all IDs joined by ', '.
function legacy(x) {
  if (Array.isArray(x.sources) || typeof x.source !== 'string' || !x.source) return x;
  const sources = x.source.split(',').map((v) => v.trim()).filter(Boolean);
  return { ...x, source: sources[0], sources };
}
const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
const idNum = (id) => Number(String(id).match(/-(\d+)$/)?.[1] || 0);

class Ledger {
  constructor(path, previous) {
    this.path = path;
    this.d = existsSync(path) ? readJson(path) : { schemaVersion: 1, next: {}, keys: {} };
    // never give a number an earlier requirements.json already used, even when the ledger was lost
    for (const id of previous) { const k = id.split('-')[0]; this.d.next[k] = Math.max(this.d.next[k] || 1, idNum(id) + 1); }
    this.used = new Set();
  }
  id(kind, key) {
    let id = this.d.keys[key];
    if (!id) { const n = this.d.next[kind] || 1; id = `${kind}-${pad3(n)}`; this.d.next[kind] = n + 1; this.d.keys[key] = id; }
    this.used.add(id);
    return id;
  }
  save() { writeJson(this.path, this.d); }
}

function allIds(R) {
  const out = [];
  for (const r of arr(R?.reqs)) { out.push(r.id); for (const a of arr(r.acs)) out.push(a.id); }
  for (const n of arr(R?.nfrs)) out.push(n.id);
  for (const q of arr(R?.questions)) out.push(q.id);
  return out.filter(Boolean);
}

export function merge(cfg) {
  const intake = loadIntake(cfg.intakeDir);
  const idx = readJson(wpath(cfg, 'parts', 'index.json'));
  const scriptReasons = readJson(wpath(cfg, 'script-reasons.json'));
  const prev = existsSync(cfg.outPath) ? readJson(cfg.outPath) : null;
  const ledger = new Ledger(cfg.ledgerPath, allIds(prev));
  const problems = []; // {part, where, msg}
  const notes = [];
  const exists = (id) => intake.byId.has(id);
  const first = (list) => [...list].sort((a, b) => unitOrder(intake, a) - unitOrder(intake, b))[0];
  const sortSrc = (list) => [...new Set(list)].sort((a, b) => unitOrder(intake, a) - unitOrder(intake, b));

  // 1. read drafts, drop references to units that are gone, check
  const drafts = [];
  for (const p of arr(idx.parts)) {
    const f = wpath(cfg, 'drafts', `${p.part}.json`);
    if (!existsSync(f)) { problems.push({ part: p.part, where: '-', msg: `chưa có file nháp ${f}` }); continue; }
    let d;
    try { d = readJson(f); } catch (e) { problems.push({ part: p.part, where: '-', msg: `file nháp JSON lỗi: ${e.message}` }); continue; }
    // sources of a REQ = its own list + the units classified to it
    const byTmp = new Map(arr(d.reqs).map((r) => [r.tmp, r]));
    for (const u of arr(d.units)) if (u.class === 'requirement') for (const t of arr(u.refs)) { const r = byTmp.get(t); if (r && Array.isArray(r.source) && !r.source.includes(u.id)) r.source.push(u.id); }
    const gone = new Set();
    const keep =(list) => arr(list).filter((s) => (exists(s) ? true : (gone.add(s), false)));
    d.units = arr(d.units).filter((u) => (exists(u.id) ? true : (gone.add(u.id), false)));
    for (const k of ['reqs', 'nfrs', 'questions', 'designNotes']) {
      d[k] = arr(d[k]).filter((x) => {
        const had = arr(x.source).length;
        x.source = keep(x.source);
        if (had && !x.source.length) { notes.push(`${p.part}: bỏ ${x.tmp} (${String(x.title || x.context || x.text || '').slice(0, 60)}) vì đoạn nguồn không còn trong units.json`); return false; }
        return true;
      });
    }
    const left = new Set([...arr(d.reqs), ...arr(d.nfrs), ...arr(d.questions), ...arr(d.designNotes)].map((x) => x.tmp));
    const live = (t) => left.has(t);
    for (const u of d.units) if (u.refs) u.refs = u.refs.filter(live);
    for (const x of [...arr(d.reqs), ...arr(d.nfrs)]) if (x.questions) x.questions = x.questions.filter(live);
    for (const q of arr(d.questions)) if (q.refs) q.refs = q.refs.filter(live);
    if (gone.size) notes.push(`${p.part}: ${gone.size} đoạn nguồn trong nháp không còn trong units.json: ${[...gone].slice(0, 10).join(', ')}`);
    const partUnits = p.units.filter(exists);
    for (const e of checkDraft(d, partUnits, cfg)) problems.push({ part: p.part, ...e });
    drafts.push({ part: p.part, d });
  }

  // 2. modules
  const preset = arr(cfg.modules);
  const modId = (key) => {
    if (preset.length) return key;
    const m = cfg.moduleMap?.[key] ?? key;
    return m.startsWith(cfg.modulePrefix || '') ? m : `${cfg.modulePrefix}${m}`;
  };
  const modules = new Map(preset.map((m) => [m.id, { id: m.id, name: m.name || m.id, text: m.text || '' }]));
  const moduleNames = [];
  for (const { part, d } of drafts) for (const m of arr(d.modules)) {
    const id = modId(m.key);
    if (!modules.has(id)) modules.set(id, { id, name: m.name, text: m.text || '' });
    else if (!preset.length && modules.get(id).name !== m.name) moduleNames.push({ id, part, name: m.name });
  }

  // 3. REQ, NFR, questions with IDs
  const origin = {};
  const rank = new Map();
  const nextRank = (k) => { const n = (rank.get(k) || 0) + 1; rank.set(k, n); return n; };
  const reqs = [], nfrs = [], questions = [], designNotes = [];
  const tmpToId = new Map(); // `${part}|${tmp}` -> final ID
  for (const { part, d } of drafts) {
    for (const r of arr(d.reqs)) {
      const src = sortSrc(r.source);
      if (!src.length) continue;
      const key = `REQ|${first(src)}|${nextRank(`REQ|${first(src)}`)}`;
      const id = ledger.id('REQ', key);
      tmpToId.set(`${part}|${r.tmp}`, id);
      origin[id] = { part, tmp: r.tmp };
      const acRank = {};
      const acs = arr(r.acs).map((a) => {
        acRank[a.kind] = (acRank[a.kind] || 0) + 1;
        const aid = ledger.id('AC', `${key}|${a.kind}|${acRank[a.kind]}`);
        origin[aid] = { part, tmp: `${r.tmp} AC ${a.kind} ${acRank[a.kind]}` };
        return { id: aid, kind: a.kind, text: a.text };
      });
      reqs.push({ id, title: r.title, module: modId(r.module), status: 'active', text: r.text, source: src[0], sources: src, roles: arr(r.roles), priority: r.priority === 'Must' ? 'Must' : 'Should', acs, _part: part, _tmp: r.tmp });
    }
    for (const n of arr(d.nfrs)) {
      const src = sortSrc(n.source);
      const base = n.key ? `NFR|key|${n.key}` : `NFR|${first(src)}`;
      const r = nextRank(base);
      const id = ledger.id('NFR', r === 1 && n.key ? base : `${base}|${r}`);
      tmpToId.set(`${part}|${n.tmp}`, id);
      origin[id] = { part, tmp: n.tmp };
      nfrs.push({ id, title: n.title, category: n.category, target: n.target || '', text: n.text || '', ...(src.length ? { source: src[0], sources: src } : {}), status: 'active', _key: n.key });
    }
  }
  for (const { part, d } of drafts) {
    for (const q of arr(d.questions)) {
      const src = sortSrc(q.source);
      const base = `Q|${first(src) || part}`;
      const id = ledger.id('Q', `${base}|${nextRank(base)}`);
      tmpToId.set(`${part}|${q.tmp}`, id);
      origin[id] = { part, tmp: q.tmp };
      questions.push({ id, text: questionText(q, cfg.language), refs: [], status: 'open', ...(src.length ? { source: src[0], sources: src } : {}), _part: part, _tmp: q.tmp, _q: q });
    }
    arr(d.designNotes).forEach((n) => {
      const ds = sortSrc(n.source);
      designNotes.push({ text: n.text, source: ds[0], sources: ds, _part: part, _tmp: n.tmp });
      tmpToId.set(`${part}|${n.tmp}`, `DN${designNotes.length}`);
    });
  }
  // question links: from the question's refs and from the REQ / NFR "questions"
  const qById = new Map(questions.map((q) => [q.id, q]));
  const link = (qid, target) => { const q = qById.get(qid); if (q && target && !q.refs.includes(target)) q.refs.push(target); };
  for (const { part, d } of drafts) {
    for (const q of arr(d.questions)) for (const t of arr(q.refs)) link(tmpToId.get(`${part}|${q.tmp}`), tmpToId.get(`${part}|${t}`));
    for (const x of [...arr(d.reqs), ...arr(d.nfrs)]) for (const t of arr(x.questions)) link(tmpToId.get(`${part}|${t}`), tmpToId.get(`${part}|${x.tmp}`));
  }
  // default security NFR
  const sec = readJson(join(PLUGIN, 'templates', 'security-nfrs.json'));
  for (const t of sec[cfg.language] || sec.en) {
    if (nfrs.some((n) => n._key === t.key)) continue;
    const id = ledger.id('NFR', `NFR|key|${t.key}`);
    const qid = ledger.id('Q', `Q|default|${t.key}`);
    origin[id] = { part: null, tmp: `mẫu ${t.key}` }; origin[qid] = { part: null, tmp: `mẫu ${t.key}` };
    nfrs.push({ id, title: t.title, category: 'security', target: '', text: '', status: 'active', _key: t.key });
    questions.push({ id: qid, text: questionText(t.question, cfg.language), refs: [id], status: 'open' });
  }
  // module of a question = the one module of the REQ it points to
  const reqMod = new Map(reqs.map((r) => [r.id, r.module]));
  for (const q of questions) {
    const ms = [...new Set(q.refs.map((r) => reqMod.get(r)).filter(Boolean))];
    if (ms.length === 1) q.module = ms[0];
  }
  // keep answers already given
  const prevQ = new Map(arr(prev?.questions).map((q) => [q.id, q]));
  for (const q of questions) {
    const o = prevQ.get(q.id);
    if (o && ['answered', 'assumed'].includes(o.status)) for (const k of ['status', 'answer', 'assumption', 'signedBy']) if (o[k] !== undefined) q[k] = o[k];
  }

  // 4. items of the previous file not produced again -> dropped
  const now = new Set([...reqs.flatMap((r) => [r.id, ...r.acs.map((a) => a.id)]), ...nfrs.map((n) => n.id), ...questions.map((q) => q.id)]);
  for (const r of arr(prev?.reqs)) {
    const cur = reqs.find((x) => x.id === r.id);
    if (!cur) { reqs.push({ ...legacy(r), status: 'dropped', acs: arr(r.acs).map((a) => ({ ...a, status: 'dropped' })) }); continue; }
    for (const a of arr(r.acs)) if (!now.has(a.id)) cur.acs.push({ ...a, status: 'dropped' });
  }
  for (const n of arr(prev?.nfrs)) if (!now.has(n.id)) nfrs.push({ ...legacy(n), status: 'dropped' });
  for (const q of arr(prev?.questions)) {
    if (now.has(q.id)) continue;
    if (q.status === 'dropped') { questions.push(legacy(q)); continue; }
    const src = legacy(q).sources || [];
    const reason = src.length && src.every((s) => !exists(s)) ? 'đoạn nguồn của câu hỏi không còn trong units.json' : 'writer không còn sinh câu hỏi này';
    questions.push({ ...legacy(q), status: 'dropped', droppedReason: reason, refs: [] });
  }

  const byNum = (a, b) => idNum(a.id) - idNum(b.id);
  const clean = (o) => Object.fromEntries(Object.entries(o).filter(([k, v]) => !k.startsWith('_') && v !== '' && !(Array.isArray(v) && !v.length && k !== 'acs')));
  const out = {
    schemaVersion: 1,
    modules: [...modules.values()].map(clean),
    reqs: reqs.sort(byNum).map((r) => ({ ...clean(r), acs: r.acs.sort(byNum).map(clean) })),
    nfrs: nfrs.sort(byNum).map(clean),
    questions: questions.sort(byNum).map(clean),
    designNotes: designNotes.map(clean),
  };
  const body = hash(out);
  if (prev?.approvedBy) {
    const { approvedBy, ...rest } = prev;
    if (hash(rest) === body) out.approvedBy = approvedBy;
    else notes.push(`approvedBy "${approvedBy}" đã bị xoá: nội dung đổi so với bản đã duyệt, cần duyệt lại`);
  }

  // 5. coverage
  const draftOf = new Map(); // unit -> {part, class, refs, note}
  for (const { part, d } of drafts) for (const u of d.units) draftOf.set(u.id, { part, ...u });
  const partOf = new Map(arr(idx.parts).flatMap((p) => p.units.map((u) => [u, p.part])));
  const coverage = intake.units.map((u) => {
    const row = { id: u.id, sourceCode: u.source_code, section: u.part, type: u.type, text: (u.text || u.file || '').replace(/\s+/g, ' ').slice(0, 160), part: partOf.get(u.id) || null };
    const s = scriptReasons[u.id];
    if (s) return { ...row, class: s.reason, reason: SCRIPT_REASONS[s.reason] || s.reason, note: s.note, ids: [], by: 'script' };
    const c = draftOf.get(u.id);
    if (!c) return { ...row, class: null, reason: '', note: '', ids: [], by: null };
    const ids = arr(c.refs).map((t) => tmpToId.get(`${c.part}|${t}`)).filter(Boolean);
    return { ...row, class: c.class, reason: CLASSES[c.class]?.label || '', note: c.note || '', ids, by: 'writer' };
  });
  // a unit named as source of a REQ also lists that REQ
  for (const r of out.reqs.filter((x) => x.status !== 'dropped')) for (const s of arr(r.sources)) {
    const row = coverage.find((x) => x.id === s);
    if (row && !row.ids.includes(r.id)) row.ids.push(r.id);
  }

  writeJson(cfg.outPath, out);
  ledger.save();
  writeJson(wpath(cfg, 'coverage.json'), { schemaVersion: 1, rows: coverage });
  writeJson(wpath(cfg, 'origin.json'), origin);
  const glossary = new Map();
  for (const { part, d } of drafts) for (const g of arr(d.glossary)) {
    const k = String(g.term).toLowerCase();
    if (!glossary.has(k)) glossary.set(k, { term: g.term, meaning: g.meaning || '', source: g.source || '', parts: [part] });
    else if (!glossary.get(k).parts.includes(part)) glossary.get(k).parts.push(part);
  }
  writeJson(wpath(cfg, 'extra.json'), {
    summaries: drafts.map(({ part, d }) => ({ part, summary: d.summary || '' })),
    glossary: [...glossary.values()], moduleNames, notes, problems,
  });
  return { out, problems, notes, coverage };
}

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  const r = merge(cfg);
  const act = (x) => x.status !== 'dropped';
  const reqs = r.out.reqs.filter(act);
  console.log(`Bước 4: ${cfg.outPath}`);
  console.log(`- REQ: ${reqs.length} (Must ${reqs.filter((x) => x.priority === 'Must').length}, Should ${reqs.filter((x) => x.priority !== 'Must').length}), dropped ${r.out.reqs.length - reqs.length}`);
  console.log(`- AC: ${reqs.reduce((t, x) => t + x.acs.filter(act).length, 0)}; NFR: ${r.out.nfrs.filter(act).length}; câu hỏi open: ${r.out.questions.filter((q) => q.status === 'open').length}; ghi chú cho thiết kế: ${r.out.designNotes.length}; module: ${r.out.modules.length}`);
  const by = {};
  for (const c of r.coverage) by[c.reason || '(trống)'] = (by[c.reason || '(trống)'] || 0) + 1;
  console.log(`Bước 5: ${r.coverage.length} dòng đối chiếu: ${Object.entries(by).map(([k, v]) => `${k} ${v}`).join('; ')}`);
  for (const n of r.notes) console.log(`- ${n}`);
  if (r.problems.length) { console.log(`Nháp còn ${r.problems.length} lỗi (gate sẽ trả về đúng phần):`); for (const p of r.problems.slice(0, 30)) console.log(`- ${p.part} ${p.where}: ${p.msg}`); return 1; }
  return 0;
});
