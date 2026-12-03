#!/usr/bin/env node
// Step 4. node merge.mjs [--config arch.config.json]
// Lays W/draft.json over the previous solution (supplement mode; W/base.json from brief.mjs) and writes:
//   arch/code.config.json   schemaVersion, profile, modules (business modules of requirements.json, same IDs and
//                           order, then technical modules), queue, ci, services, auth; "draft": true while
//                           requirements.json is not approved; approvedBy kept only when nothing else changed
//   arch/adr/ADR-<n>-<key>.md  one per decision. An Accepted ADR is never written again (kept byte for byte). An ADR
//                           of an earlier round the writer no longer produces becomes status Dropped, ID kept
//   arch/questions.json     Q-ARCH-<n>; status / answer / assumption / signedBy a person wrote are kept; a question
//                           no longer produced becomes "dropped" with droppedReason
//   arch/tech-solution.md, arch/coding-convention.md
//   arch/arch.ids.json      ID ledger (key -> ID): same keys give the same IDs; a number is never given twice
//   arch/arch.state.json    solution + fingerprint of the input, read by the next run (supplement mode)
// Exit 0, 1 when the draft is missing, 2 on usage.
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cli, readJson, writeJson, writeText, apath, wpath, arr, str, isAccepted, STATE, LEDGER, L } from './lib.mjs';
import { loadWork, buildCtx } from './draft.mjs';
import { renderTechSolution, renderAdr, renderDroppedAdr, renderConvention } from './render.mjs';

const slug = (k) => String(k).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'adr';

export function questionText(cfg, q) {
  const l = L(cfg);
  const opts = arr(q.options).map((o, i) => `(${i + 1}) ${str(o)}`).join('; ');
  return `${str(q.context)} ${l.options}: ${opts}. ${l.impact}: ${str(q.impact)}`;
}

export function merge(cfg) {
  const ctx = buildCtx(cfg);
  const { req, ledger, files } = ctx;
  const { brief, solution: sol } = loadWork(cfg);
  const draft = !str(req.approvedBy);
  const notes = [];

  // IDs
  const ids = { adr: {}, q: {} };
  for (const k of Object.keys(sol.adrs)) ids.adr[k] = ledger.id('adr', k);
  for (const k of Object.keys(sol.questions)) ids.q[k] = ledger.id('q', k);

  // questions.json: keep what a person wrote
  const qPath = apath(cfg, 'questions.json');
  const prevQ = existsSync(qPath) ? Object.fromEntries(arr(readJson(qPath).questions).map((q) => [q.id, q])) : {};
  const questions = [];
  for (const [k, q] of Object.entries(sol.questions)) {
    const id = ids.q[k];
    const p = prevQ[id] || {};
    const refs = arr(q.refs).filter((r) => /^(REQ|NFR|AC)-/.test(r));
    const x = { id, text: questionText(cfg, q), context: str(q.context), options: arr(q.options).map(str), impact: str(q.impact), item: q.item || undefined, config: q.config || undefined, refs, module: q.module || undefined, key: k };
    for (const f of ['answer', 'assumption', 'signedBy']) if (p[f] !== undefined) x[f] = p[f];
    x.status = p.status && p.status !== 'dropped' ? p.status : 'open';
    questions.push(x);
  }
  for (const { key, id } of ledger.ids('q')) {
    if (sol.questions[key]) continue;
    const p = prevQ[id];
    if (!p) continue;
    questions.push(p.status === 'dropped' ? p : { ...p, status: 'dropped', droppedReason: 'writer không còn sinh câu hỏi này' });
  }
  questions.sort((a, b) => a.id.localeCompare(b.id));
  writeJson(qPath, { schemaVersion: 1, ...(draft ? { draft: true } : {}), questions });
  const qStatus = Object.fromEntries(questions.map((q) => [q.id, q.status]));

  // ADR files
  const adrDir = apath(cfg, 'adr');
  for (const [k, a] of Object.entries(sol.adrs)) {
    const id = ids.adr[k];
    const f = files[id];
    if (f && isAccepted(f.status)) continue; // never touch an Accepted ADR
    const name = `${id}-${slug(k)}.md`;
    if (f && f.file !== name) rmSync(join(adrDir, f.file), { force: true });
    writeText(join(adrDir, name), renderAdr(cfg, a, id, ids, sol, draft));
  }
  for (const { key, id } of ledger.ids('adr')) {
    if (sol.adrs[key]) continue;
    const f = files[id];
    if (!f || isAccepted(f.status) || /^(dropped|superseded)$/i.test(f.status)) continue;
    writeFileSync(join(adrDir, f.file), renderDroppedAdr(cfg, id, f.text));
    notes.push(`${id} (${key}): writer không còn sinh, chuyển Dropped`);
  }

  // code.config.json
  const cPath = apath(cfg, 'code.config.json');
  const prevC = existsSync(cPath) ? readJson(cPath) : null;
  const layers = (id) => (arr(sol.moduleLayers[id]).length ? sol.moduleLayers[id] : ['be']);
  const modules = [
    ...req.modules.map((m) => ({ id: m.id, name: m.name, layers: layers(m.id) })),
    ...arr(sol.techModules).map((m) => ({ id: m.id, name: m.name, layers: arr(m.layers).length ? m.layers : layers(m.id), technical: true })),
  ];
  const profile = brief.mode === 'supplement' && prevC && typeof prevC.profile === 'string' ? prevC.profile : (sol.profile?.id || '');
  const config = { schemaVersion: 1, ...(draft ? { draft: true } : {}), profile, modules, queue: sol.config.queue ?? null, ci: sol.config.ci ?? null, services: sol.config.services ?? null, auth: sol.config.auth ?? null };
  // NFR that need no architecture decision (docs/contracts.md 5.1): trace.mjs nfr-adr skips them
  const noAdr = req.nfrs.filter((n) => sol.nfrNoAdr[n.id]).map((n) => ({ id: n.id, reason: sol.nfrNoAdr[n.id] }));
  if (noAdr.length) config.nfrWithoutAdr = noAdr;
  if (prevC?.approvedBy) {
    const { approvedBy, ...rest } = prevC;
    if (JSON.stringify(rest) === JSON.stringify(config)) config.approvedBy = approvedBy;
    else notes.push('code.config.json đổi nội dung: xoá approvedBy, người duyệt ký lại');
  }
  writeJson(cPath, config);

  // readable files
  const rctx = { req, draft, modules: modules.map((m) => ({ ...m, tech: !!m.technical })), questionText: (q) => questionText(cfg, q), qStatus };
  writeText(apath(cfg, 'tech-solution.md'), renderTechSolution(cfg, sol, ids, rctx));
  writeText(apath(cfg, 'coding-convention.md'), renderConvention(cfg, sol, ids, draft));

  ledger.save();
  writeJson(apath(cfg, STATE), { schemaVersion: 1, solution: sol, inputs: brief.inputs });
  writeJson(wpath(cfg, 'merge.json'), { ids, notes });
  return { ids, notes, adrs: Object.keys(sol.adrs).length, questions: Object.keys(sol.questions).length, modules: modules.length, draft };
}

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  let r;
  try { r = merge(cfg); } catch (e) { console.error(e.message); return 1; }
  console.log(`Bước 4: ${r.adrs} ADR, ${r.questions} câu hỏi Q-ARCH-, ${r.modules} module trong code.config.json${r.draft ? ' (BẢN NHÁP)' : ''}. Thư mục ${apath(cfg)}`);
  for (const n of r.notes) console.log(`- ${n}`);
  return 0;
});
