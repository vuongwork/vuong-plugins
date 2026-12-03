// The draft of the writer (references/draft-format.md) and the checks both check-draft.mjs and gate.mjs run on it.
// combine(): base solution (previous run, supplement mode) + draft -> solution. checkSolution(): every rule the
// script can check without a model. No model, no network.
import { existsSync } from 'node:fs';
import { arr, str, readJson, wpath, apath, itemsOf, ANSWERS, QUEUES, CI_PROVIDERS, LAYERS, unsourcedNumbers,
  loadRequirements, loadProfiles, sourceTexts, readAdrFiles, isAccepted, Ledger, LEDGER } from './lib.mjs';

export const EMPTY = () => ({
  items: {}, impactReqs: [], adrs: {}, questions: {}, profile: null,
  config: {}, moduleLayers: {}, techModules: [], convention: [], outOfScope: [], risks: [], nfrNoAdr: {},
});
const CONFIG_KEYS = ['queue', 'ci', 'services', 'auth'];
const byKey = (list, k = 'key') => Object.fromEntries(arr(list).filter((x) => x && typeof x[k] === 'string').map((x) => [x[k], x]));
const dedupe = (list, f) => { const seen = new Set(); return list.filter((x) => { const k = f(x); if (seen.has(k)) return false; seen.add(k); return true; }); };

// Solution = base (supplement mode) with the draft laid over it. In init mode base is EMPTY().
// Profile: never changed in supplement mode once set (plan D1, task section 7 point 1).
export function combine(base, draft, mode) {
  const b = base ? structuredClone(base) : EMPTY();
  const d = draft || {};
  const s = { ...EMPTY(), ...b };
  Object.assign(s.items, byKey(d.items));
  Object.assign(s.adrs, byKey(d.adrs));
  Object.assign(s.questions, byKey(d.questions));
  if (!(mode === 'supplement' && b.profile?.id) && d.profile !== undefined) s.profile = d.profile;
  for (const k of CONFIG_KEYS) if (d.config && d.config[k] !== undefined) s.config[k] = d.config[k];
  Object.assign(s.moduleLayers, d.moduleLayers || {});
  s.techModules = Object.values({ ...byKey(s.techModules, 'id'), ...byKey(d.techModules, 'id') });
  const add = (k, f) => { s[k] = dedupe([...(mode === 'supplement' ? s[k] : []), ...arr(d[k])], f); };
  add('convention', (x) => str(x.text));
  add('outOfScope', (x) => str(x.text));
  add('risks', (x) => str(x.text));
  add('impactReqs', (x) => x.id);
  for (const x of arr(d.nfrNoAdr)) if (x && x.id) s.nfrNoAdr[x.id] = str(x.reason);
  return s;
}

// What the draft touches of an Accepted ADR: keys whose new content differs from the accepted one.
export function acceptedEdits(base, draft, acceptedKeys) {
  const out = [];
  for (const a of arr(draft?.adrs)) {
    if (!acceptedKeys.has(a.key)) continue;
    if (JSON.stringify(a) !== JSON.stringify(base?.adrs?.[a.key])) out.push(a.key);
  }
  return out;
}

// Load the work state: brief.json (mode), base solution, draft. Returns {brief, base, draft, solution} or throws.
export function loadWork(cfg) {
  const bp = wpath(cfg, 'brief.json');
  if (!existsSync(bp)) throw new Error(`chưa có ${bp}: chạy brief.mjs (bước 2)`);
  const brief = readJson(bp);
  const base = existsSync(wpath(cfg, 'base.json')) ? readJson(wpath(cfg, 'base.json')) : null;
  const dp = wpath(cfg, 'draft.json');
  let draft = null;
  if (existsSync(dp)) draft = readJson(dp);
  else if (brief.writerNeeded) throw new Error(`chưa có nháp ${dp}: bước 3 (writer) chưa chạy`);
  return { brief, base, draft, solution: combine(base, draft, brief.mode) };
}

// All checks on a solution. ctx: {cfg, req, profiles, texts, existingAdrIds: Set}. Returns [{check, where, reason}].
export function checkSolution(sol, ctx) {
  const { cfg, req, profiles, texts } = ctx;
  const out = [];
  const P = (check, where, reason) => out.push({ check, where, reason });
  const active = new Map([...req.reqs.map((r) => [r.id, 'REQ']), ...req.nfrs.map((n) => [n.id, 'NFR'])]);
  const notes = new Set(req.notes.map((d) => d.id));
  const cst = new Set(cfg.constraints.map((c) => c?.id).filter(Boolean));
  const business = new Set(req.modules.map((m) => m.id));
  const tech = new Set(arr(sol.techModules).map((m) => m?.id));
  const profileId = sol.profile?.id || null;
  const refProblem = (r) => {
    if (typeof r !== 'string' || !r) return 'tham chiếu rỗng';
    if (active.has(r) || notes.has(r) || cst.has(r)) return null;
    if (r === 'profile') return profileId ? null : 'trỏ tới "profile" nhưng chưa chọn profile';
    if (sol.adrs[r] || ctx.existingAdrIds?.has(r)) return null;
    const x = req.allIds.get(r);
    if (x?.dropped) return `trỏ tới ${r}, ID này đã bỏ (dropped)`;
    return `trỏ tới ${r}, không có trong requirements.json (REQ, NFR), ghi chú DN-, ràng buộc CST- hay ADR`;
  };
  const checkRefs = (where, refs, needReqNfr) => {
    const list = arr(refs);
    for (const r of list) { const p = refProblem(r); if (p) P('ref', where, p); }
    if (needReqNfr && !list.some((r) => active.has(r))) P('ref', where, 'phải trỏ tới ít nhất một REQ hoặc NFR đang dùng');
  };
  const numRefs = (refs) => arr(refs).map((r) => (r === 'profile' && profileId ? `profile:${profileId}` : r));
  const checkNumbers = (where, text, refs) => {
    const bad = unsourcedNumbers(text, numRefs(refs), texts);
    if (bad.length) { P('number', where, `số không có trong văn bản của ID nguồn (${arr(refs).join(', ') || 'không trỏ ID nào'}): ${bad.join(', ')}. Bỏ số, trỏ thêm ID có số đó, hoặc ghi câu hỏi`); out[out.length - 1].numbers = bad; }
  };
  const need = (where, v, name) => { if (!str(v)) P('field', where, `thiếu "${name}"`); };

  // items
  const known = new Set(itemsOf(cfg).map((i) => i.key));
  for (const it of itemsOf(cfg)) {
    const x = sol.items[it.key];
    const w = `items.${it.key}`;
    if (!x) { P('item', w, `hạng mục "${it.title.vi}" để trống: cần đề xuất, "không áp dụng" kèm lý do, hoặc câu hỏi`); continue; }
    if (!ANSWERS.includes(x.answer)) { P('item', w, `"answer" phải là một trong ${ANSWERS.join(', ')}`); continue; }
    need(w, x.text, 'text');
    if (x.answer === 'proposal') {
      checkRefs(w, x.refs, true);
      need(w, x.required, 'required'); need(w, x.provided, 'provided');
      checkNumbers(w, [x.text, x.required, x.provided].join(' '), x.refs);
      for (const k of arr(x.adrs)) if (!sol.adrs[k] && !ctx.existingAdrIds?.has(k)) P('ref', w, `"adrs" có ${k}, không có ADR nào khoá này`);
      if (it.key === 'integration') {
        if (!arr(x.rows).length) P('item', w, 'tích hợp: cần "rows", mỗi hệ thống một dòng');
        arr(x.rows).forEach((r, i) => {
          for (const f of ['system', 'direction', 'method', 'frequency', 'idempotency', 'onError']) need(`${w}.rows[${i}]`, r?.[f], f);
          checkRefs(`${w}.rows[${i}]`, r?.refs, true);
          checkNumbers(`${w}.rows[${i}]`, ['system', 'direction', 'method', 'frequency', 'idempotency', 'onError'].map((f) => r?.[f]).join(' '), r?.refs);
        });
      }
      if (it.key === 'stack' && !profileId) P('item', w, 'đề xuất stack nhưng "profile.id" rỗng: chọn profile ở references/profiles.md hoặc chuyển hạng mục này thành câu hỏi');
    } else if (x.answer === 'question') {
      if (!arr(x.questions).length) P('item', w, 'trả lời bằng câu hỏi nhưng "questions" rỗng');
      for (const k of arr(x.questions)) if (!sol.questions[k]) P('ref', w, `"questions" có ${k}, không có câu hỏi nào khoá này`);
    }
  }
  for (const k of Object.keys(sol.items)) if (!known.has(k)) P('item', `items.${k}`, 'khoá hạng mục không có trong danh sách (17 hạng mục + extraItems của arch.config.json)');

  // questions
  for (const [k, q] of Object.entries(sol.questions)) {
    const w = `questions.${k}`;
    need(w, q.context, 'context'); need(w, q.impact, 'impact');
    if (arr(q.options).filter((o) => str(o)).length < 2) P('field', w, '"options" cần ít nhất 2 phương án');
    checkRefs(w, q.refs, false);
    if (q.item && !known.has(q.item)) P('ref', w, `"item" ${q.item} không phải hạng mục`);
    if (q.config && !CONFIG_KEYS.includes(q.config)) P('ref', w, `"config" phải là một trong ${CONFIG_KEYS.join(', ')}`);
    if (q.module && !business.has(q.module) && !tech.has(q.module)) P('ref', w, `module ${q.module} không có`);
  }

  // ADR
  for (const [k, a] of Object.entries(sol.adrs)) {
    const w = `adrs.${k}`;
    for (const f of ['title', 'context', 'decision', 'consequences']) need(w, a[f], f);
    if ((str(a.decision).match(/[.!?。](\s|$)/g) || []).length > 1) P('field', w, '"decision" phải là một câu');
    const rej = arr(a.rejected);
    if (!rej.length) P('field', w, '"rejected": cần ít nhất một phương án đã loại kèm lý do');
    rej.forEach((r, i) => { need(`${w}.rejected[${i}]`, r?.option, 'option'); need(`${w}.rejected[${i}]`, r?.reason, 'reason'); });
    checkRefs(w, a.refs, true);
    if (a.supersedes && !/^ADR-\d+$/.test(a.supersedes)) P('ref', w, '"supersedes" phải là ID ADR đã có, ví dụ ADR-002');
    checkNumbers(w, [a.title, a.context, a.decision, a.consequences, ...rej.flatMap((r) => [r?.option, r?.reason])].join(' '), a.refs);
  }

  // profile and config
  if (sol.profile?.id && !profiles.some((p) => p.id === sol.profile.id)) P('profile', 'profile', `profile ${sol.profile.id} không có trong references/profiles.md (${profiles.map((p) => p.id).join(', ')})`);
  if (sol.profile?.id) { need('profile', sol.profile.reason, 'reason'); checkRefs('profile', sol.profile.refs, true); }
  else if (!Object.values(sol.questions).some((q) => q.item === 'stack')) P('profile', 'profile', 'chưa chọn profile và không có câu hỏi nào cho hạng mục stack');
  const qFor = (k) => Object.values(sol.questions).some((q) => q.config === k);
  for (const k of CONFIG_KEYS) {
    const v = sol.config[k];
    if (v === undefined) { P('config', `config.${k}`, 'thiếu khoá: ghi giá trị, hoặc null kèm câu hỏi có "config": "' + k + '"'); continue; }
    if (v === null) { if (!qFor(k)) P('config', `config.${k}`, `null nhưng không có câu hỏi nào có "config": "${k}"`); continue; }
    if (k === 'queue' && !QUEUES.includes(v)) P('config', 'config.queue', `phải là ${QUEUES.join(' hoặc ')}`);
    if (k === 'ci' && !CI_PROVIDERS.includes(v?.provider)) P('config', 'config.ci', `"provider" phải là một trong ${CI_PROVIDERS.join(', ')}`);
    if (k === 'services' && !(Array.isArray(v) && v.every((x) => typeof x === 'string' && x))) P('config', 'config.services', 'phải là mảng tên service');
    if (k === 'auth' && !str(v?.provider)) P('config', 'config.auth', 'cần "provider"');
  }

  // modules
  for (const [id, layers] of Object.entries(sol.moduleLayers)) {
    if (!business.has(id) && !tech.has(id)) P('module', `moduleLayers.${id}`, `module ${id} không có trong requirements.json (modules) hay techModules`);
    if (!arr(layers).length || !arr(layers).every((l) => LAYERS.includes(l))) P('module', `moduleLayers.${id}`, `layers phải là mảng con của ${LAYERS.join(', ')}`);
  }
  for (const m of arr(sol.techModules)) {
    const w = `techModules.${m?.id}`;
    if (!/^[a-z][a-z0-9-]*$/.test(m?.id || '')) P('module', w, 'id chữ thường, số, gạch ngang');
    if (business.has(m?.id)) P('module', w, 'trùng ID module nghiệp vụ: module kỹ thuật phải có ID khác');
    need(w, m?.name, 'name'); checkRefs(w, m?.refs, true);
  }

  // other lists
  arr(sol.impactReqs).forEach((x, i) => {
    if (!req.reqs.some((r) => r.id === x?.id)) P('ref', `impactReqs[${i}]`, `${x?.id} không phải REQ đang dùng`);
    need(`impactReqs[${i}]`, x?.why, 'why');
  });
  arr(sol.convention).forEach((x, i) => { need(`convention[${i}]`, x?.text, 'text'); checkRefs(`convention[${i}]`, x?.refs, false); if (!arr(x?.refs).length) P('ref', `convention[${i}]`, 'mỗi điểm convention trỏ về REQ, NFR hoặc ADR'); checkNumbers(`convention[${i}]`, x?.text, x?.refs); });
  arr(sol.risks).forEach((x, i) => { need(`risks[${i}]`, x?.text, 'text'); checkRefs(`risks[${i}]`, x?.refs, true); checkNumbers(`risks[${i}]`, x?.text, x?.refs); });
  arr(sol.outOfScope).forEach((x, i) => { need(`outOfScope[${i}]`, x?.text, 'text'); need(`outOfScope[${i}]`, x?.revisit, 'revisit'); checkRefs(`outOfScope[${i}]`, x?.refs, false); checkNumbers(`outOfScope[${i}]`, [x?.text, x?.revisit].join(' '), x?.refs); });
  for (const [id, reason] of Object.entries(sol.nfrNoAdr)) {
    if (!req.nfrs.some((n) => n.id === id)) P('ref', `nfrNoAdr.${id}`, `${id} không phải NFR đang dùng`);
    if (!str(reason)) P('field', `nfrNoAdr.${id}`, 'thiếu lý do');
  }
  return out;
}

// Everything the checks need, read once: requirements, profiles, number sources, ADR IDs of earlier runs, keys of
// Accepted ADR.
export function buildCtx(cfg) {
  const req = loadRequirements(cfg);
  const profiles = loadProfiles();
  const ledger = new Ledger(apath(cfg, LEDGER));
  const files = readAdrFiles(cfg);
  const acceptedKeys = new Set(ledger.ids('adr').filter((x) => isAccepted(files[x.id]?.status)).map((x) => x.key));
  return { cfg, req, profiles, texts: sourceTexts(cfg, req, profiles), ledger, files, acceptedKeys,
    existingAdrIds: new Set(ledger.ids('adr').map((x) => x.id)) };
}

// Checks of the work state: the combined solution, plus no edit of an Accepted ADR.
export function checkWork(cfg, ctx = buildCtx(cfg)) {
  const w = loadWork(cfg);
  const problems = checkSolution(w.solution, ctx);
  for (const k of acceptedEdits(w.base, w.draft, ctx.acceptedKeys)) {
    problems.push({ check: 'accepted', where: `adrs.${k}`, reason: `ADR ${ctx.ledger.id('adr', k)} đã Accepted, không sửa được: bỏ mục này khỏi nháp; muốn đổi quyết định thì viết ADR mới (key khác) có "supersedes": "${ctx.ledger.id('adr', k)}"` });
  }
  return { ...w, problems, ctx };
}
