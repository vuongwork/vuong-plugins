#!/usr/bin/env node
// Step 6. node gate.mjs [--config spec.config.json] [--reset]
// Checks requirements.json and W/coverage.json (written by merge.mjs):
//   schema       requirements.v1 (contracts/schema-check.mjs, the copy made by tools/sync-shared.py)
//   req-ac       contracts/trace.mjs --only req-ac
//   coverage     every unit of units.json has a coverage row with a reason
//   must-q       a Must REQ has no open question
//   role         every REQ names a role
//   ac-kind      every REQ has a normal and an abnormal AC
//   ac-text      AC in Given/When/Then, no banned words
//   nfr-target   an NFR has a target or an open question
//   source       every ID of "sources" is in units.json; "source" = the first of them (one ID)
//   (a question with status "dropped" counts as not open)
//   draft        the drafts pass check-draft.mjs
//   pii          no part file holds a private picture or its OCR lines
// Writes W/gate.json and, per part with errors, W/gate/<part>.md: the list to send back to the writer of that part.
// Counts rounds in W/gate-state.json; after 3 failed rounds it says to hand over to a person. --reset starts the count
// again. Exit 0 = PASS, 1 = FAIL, 2 = usage.
import { existsSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { cli, readJson, writeJson, writeText, wpath, loadIntake, arr, dropped } from './lib.mjs';
import { acProblems } from './check-draft.mjs';
import { checkSchema, loadSchema } from '../contracts/schema-check.mjs';
import { trace } from '../contracts/trace.mjs';

export const MAX_ROUNDS = 3;
export const CHECKS = {
  schema: 'Schema requirements.v1',
  'req-ac': 'REQ không có AC (trace.mjs)',
  coverage: 'Đoạn nguồn không có dòng đối chiếu',
  'must-q': 'REQ Must còn câu hỏi mở',
  role: 'REQ không có vai',
  'ac-kind': 'REQ thiếu AC bình thường hoặc bất thường',
  'ac-text': 'AC không kiểm được',
  'nfr-target': 'NFR không có target và không có câu hỏi',
  source: 'Nguồn không phải đoạn của units.json',
  draft: 'File nháp chưa đạt check-draft',
  pii: 'Ảnh riêng tư nằm trong phần gửi model',
};

export function gate(cfg) {
  const rows = []; // {check, id, part, tmp, reason}
  const origin = existsSync(wpath(cfg, 'origin.json')) ? readJson(wpath(cfg, 'origin.json')) : {};
  const add = (check, id, reason, part) => {
    const o = origin[id] || {};
    rows.push({ check, id, part: part ?? o.part ?? null, tmp: o.tmp || '', reason });
  };
  if (!existsSync(cfg.outPath)) { add('schema', '-', `chưa có ${cfg.outPath}: chạy merge.mjs`); return finish(cfg, rows); }
  let R;
  try { R = readJson(cfg.outPath); } catch (e) { add('schema', '-', `requirements.json JSON lỗi: ${e.message}`); return finish(cfg, rows); }
  const intake = loadIntake(cfg.intakeDir);

  // schema
  for (const m of checkSchema(loadSchema('requirements.v1.schema.json'), R)) {
    const p = m.match(/^\$\.(reqs|nfrs|questions)\[(\d+)\](?:\.acs\[(\d+)\])?/);
    let id = '-';
    if (p) { const x = R[p[1]]?.[+p[2]]; id = p[3] !== undefined ? x?.acs?.[+p[3]]?.id : x?.id; }
    add('schema', id || '-', m);
  }
  // trace req-ac on the file just written
  const t = trace(cfg.root, { only: 'req-ac', paths: { requirements: cfg.outPath } });
  for (const r of t.rows) add('req-ac', r.id, `${r.rule}: ${r.reason}`);

  const reqs = arr(R.reqs).filter((r) => !dropped(r));
  const openQ = new Map();
  for (const q of arr(R.questions)) if (q.status === 'open') for (const ref of arr(q.refs)) { if (!openQ.has(ref)) openQ.set(ref, []); openQ.get(ref).push(q.id); }
  for (const r of reqs) {
    if (r.priority === 'Must' && openQ.has(r.id)) add('must-q', r.id, `Must nhưng còn câu hỏi mở ${openQ.get(r.id).join(', ')}: để Should đến khi khách trả lời`);
    if (!arr(r.roles).some((x) => typeof x === 'string' && x.trim())) add('role', r.id, 'REQ không có "roles": ghi vai người dùng và viết "<vai> phải …"');
    const acs = arr(r.acs).filter((a) => !dropped(a));
    if (acs.length && !acs.some((a) => a.kind === 'normal')) add('ac-kind', r.id, 'thiếu AC bình thường (normal case)');
    if (acs.length && !acs.some((a) => a.kind === 'abnormal')) add('ac-kind', r.id, 'thiếu AC bất thường hoặc biên (abnormal case)');
    for (const a of acs) for (const m of acProblems(a.text, cfg)) add('ac-text', a.id, m);
  }
  for (const n of arr(R.nfrs).filter((x) => !dropped(x))) {
    if (!(typeof n.target === 'string' && n.target.trim()) && !openQ.has(n.id) && !arr(R.questions).some((q) => ['answered', 'assumed'].includes(q.status) && arr(q.refs).includes(n.id)))
      add('nfr-target', n.id, 'không có target đo được và không có câu hỏi Q nào trỏ tới');
  }
  // sources: every ID of "sources" exists in units.json; "source" is the first of them, one ID only
  const srcCheck = (id, x, need) => {
    const list = arr(x.sources);
    if (!list.length) { if (need || x.source) add('source', id, 'không có "sources" (mảng ID đoạn nguồn)'); return; }
    for (const s of list) if (!intake.byId.has(s)) add('source', id, `sources có ${s}: không có trong units.json`);
    if (x.source !== list[0]) add('source', id, `"source" phải là đúng một ID, bằng phần tử đầu của "sources" (${list[0]}); đang là "${x.source ?? ''}"`);
  };
  for (const r of reqs) srcCheck(r.id, r, true);
  for (const n of arr(R.nfrs).filter((x) => !dropped(x))) srcCheck(n.id, n, false);
  for (const q of arr(R.questions).filter((x) => x.status !== 'dropped')) srcCheck(q.id, q, false);
  arr(R.designNotes).forEach((d, i) => srcCheck(`ghi chú cho thiết kế ${i + 1}`, d, true));
  // coverage
  const covFile = wpath(cfg, 'coverage.json');
  const cov = existsSync(covFile) ? new Map(arr(readJson(covFile).rows).map((r) => [r.id, r])) : new Map();
  const idx = existsSync(wpath(cfg, 'parts', 'index.json')) ? readJson(wpath(cfg, 'parts', 'index.json')) : { parts: [] };
  const partOf = new Map(arr(idx.parts).flatMap((p) => p.units.map((u) => [u, p.part])));
  for (const u of intake.units) {
    const c = cov.get(u.id);
    if (!c) add('coverage', u.id, 'không có dòng trong bảng đối chiếu mục nguồn', partOf.get(u.id) ?? null);
    else if (!String(c.reason || '').trim()) add('coverage', u.id, 'dòng đối chiếu không có lý do: phân loại đoạn này trong "units" của file nháp', c.part ?? partOf.get(u.id) ?? null);
  }
  // drafts (from merge)
  const extra = existsSync(wpath(cfg, 'extra.json')) ? readJson(wpath(cfg, 'extra.json')) : { problems: [] };
  for (const p of arr(extra.problems)) add('draft', p.where, p.msg, p.part);
  // privacy
  const privateIds = intake.units.filter((u) => intake.pii.has(u.image_hash)).flatMap((u) => [u.id, u.file].filter(Boolean));
  if (privateIds.length && existsSync(wpath(cfg, 'parts'))) for (const n of readdirSync(wpath(cfg, 'parts')).filter((f) => f.endsWith('.md'))) {
    const md = readFileSync(wpath(cfg, 'parts', n), 'utf8');
    for (const x of privateIds) if (md.includes(x)) add('pii', x, `${n} chứa đoạn của ảnh riêng tư`, n.replace(/\.md$/, ''));
  }
  return finish(cfg, rows);
}

function finish(cfg, rows) {
  const stateFile = wpath(cfg, 'gate-state.json');
  const st = existsSync(stateFile) ? readJson(stateFile) : { round: 0, history: [] };
  st.round += 1;
  const ok = rows.length === 0;
  st.history.push({ round: st.round, ok, errors: rows.length, at: new Date().toISOString() });
  writeJson(stateFile, st);
  const res = { result: ok ? 'PASS' : 'FAIL', round: st.round, errors: rows.length, handToPerson: !ok && st.round >= MAX_ROUNDS, rows };
  writeJson(wpath(cfg, 'gate.json'), res);
  const dir = wpath(cfg, 'gate');
  if (existsSync(dir)) for (const n of readdirSync(dir)) if (n.endsWith('.md')) rmSync(join(dir, n));
  const byPart = new Map();
  for (const r of rows) { const k = r.part || '_chung'; if (!byPart.has(k)) byPart.set(k, []); byPart.get(k).push(r); }
  for (const [part, list] of byPart) {
    let md = `# Lỗi gate vòng ${st.round}: ${part === '_chung' ? 'không thuộc phần nào (người chạy luồng sửa)' : part}\n\n`;
    md += 'Sửa file nháp của phần này theo từng dòng, chạy lại check-draft.mjs đến khi đạt. Không sửa requirements.json.\n\n';
    md += '| Kiểm | ID | ID tạm trong nháp | Lý do |\n|---|---|---|---|\n';
    for (const r of list) md += `| ${CHECKS[r.check]} | ${r.id} | ${r.tmp} | ${String(r.reason).replace(/\|/g, '\\|')} |\n`;
    writeText(join(dir, `${part}.md`), md);
  }
  return res;
}

cli(import.meta.url, { bool: ['reset'], value: ['config'] }, (a, cfg) => {
  if (a.reset && existsSync(wpath(cfg, 'gate-state.json'))) rmSync(wpath(cfg, 'gate-state.json'));
  const r = gate(cfg);
  if (r.result === 'PASS') { console.log(`Gate vòng ${r.round}: ĐẠT.`); return 0; }
  console.log(`Gate vòng ${r.round}: KHÔNG ĐẠT, ${r.errors} lỗi.\n`);
  console.log('| Kiểm | ID | Phần | Lý do |\n|---|---|---|---|');
  for (const x of r.rows.slice(0, 60)) console.log(`| ${CHECKS[x.check]} | ${x.id} | ${x.part || '-'} | ${x.reason} |`);
  if (r.rows.length > 60) console.log(`… còn ${r.rows.length - 60} dòng, xem ${wpath(cfg, 'gate.json')}`);
  const parts = [...new Set(r.rows.map((x) => x.part).filter(Boolean))];
  console.log(`\nGửi lại cho writer của: ${parts.join(', ') || 'không phần nào'} (danh sách lỗi ở ${wpath(cfg, 'gate')}/<phần>.md).`);
  if (r.handToPerson) console.log(`Đã ${r.round} vòng không đạt (tối đa ${MAX_ROUNDS}): dừng gửi agent, chuyển người.`);
  return 1;
});
