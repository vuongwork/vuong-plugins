// GENERATED from shared/contracts/contracts-lib.mjs by tools/sync-shared.py. Do not edit this copy: edit shared/contracts/contracts-lib.mjs, then run that script.
// Shared code of ready.mjs and trace.mjs (docs/contracts.md). Reads the files the plugins pass to each other, builds one
// index of every ID, and holds the checks both gates use. No model, no network, no dependency.
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { checkSchema, loadSchema } from './schema-check.mjs';

export const DEFAULT_PATHS = {
  codeConfig: 'arch/code.config.json',
  adrDir: 'arch/adr',
  techSolution: 'arch/tech-solution.md',
  convention: 'arch/coding-convention.md',
  archQuestions: 'arch/questions.json',
  requirements: 'spec/requirements.json',
  moduleDir: 'spec/modules/{module}',
  designMd: 'spec/modules/{module}/design.md',
  openapi: 'spec/modules/{module}/openapi.json',
  designData: 'design/design-data.json',
  testCases: 'test/test-cases.json',
  codeGate: 'code/gate-result.json',
};

// The 8 parts of design.md: key in the JSON, heading in the Markdown.
export const SECTIONS = [
  ['tables', 'Bảng DB'],
  ['rules', 'RULE'],
  ['states', 'Máy trạng thái'],
  ['permissions', 'Phân quyền'],
  ['messages', 'Mã lỗi và MSG'],
  ['transactions', 'Transaction và khoá dòng'],
  ['integrations', 'Tích hợp hệ thống ngoài'],
  ['jobs', 'Job và sự kiện'],
];
export const SECTION_TITLE = Object.fromEntries(SECTIONS);

const BODY = '[0-9A-Za-z]+(?:-[0-9A-Za-z]+)*';
export const ID_TOKEN = new RegExp(`\\b(?:REQ|AC|NFR|ADR|SCR|API|TBL|RULE|MSG|TC|Q)-${BODY}(?:\\.[A-Za-z][A-Za-z0-9_]*)?`, 'g');
export const isId = (p, v) => typeof v === 'string' && new RegExp(`^${p}-${BODY}$`).test(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const dropped = (x) => x && (x.status === 'dropped' || x['x-status'] === 'dropped');

const norm = (s) => String(s).normalize('NFC').toLowerCase()
  .replace(/khóa/g, 'khoá').replace(/^\s*\d+[.)]\s*/, '').replace(/\s+/g, ' ').trim();
const TITLE_TO_KEY = new Map(SECTIONS.map(([k, t]) => [norm(t), k]));

// ---------- design.md ----------
// Returns { data, problems: [{section?, reason}] }. data follows design-module.v1 for the parts that were found.
export function parseDesignMd(text) {
  const problems = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const chunks = [{ title: null, lines: [] }];
  let inFence = false;
  for (const l of lines) {
    if (/^\s*```/.test(l)) inFence = !inFence;
    if (!inFence && /^## /.test(l)) { chunks.push({ title: l.slice(3).trim(), lines: [] }); continue; }
    chunks[chunks.length - 1].lines.push(l);
  }
  const block = (body, key) => {
    const re = new RegExp('^\\s*```json[ \\t]+' + key + '[ \\t]*\\n([\\s\\S]*?)\\n\\s*```', 'm');
    const m = body.match(re);
    return m ? m[1] : null;
  };
  const data = { sections: {} };
  const head = block(chunks[0].lines.join('\n'), 'design-module');
  if (head === null) problems.push({ reason: 'thiếu khối ```json design-module``` (schemaVersion, module) ở đầu file' });
  else {
    try { Object.assign(data, JSON.parse(head)); } catch (e) { problems.push({ reason: `khối json design-module không đọc được: ${e.message}` }); }
  }
  for (const c of chunks.slice(1)) {
    const key = TITLE_TO_KEY.get(norm(c.title));
    if (!key) continue; // other headings are free text for people
    const body = c.lines.join('\n');
    if (data.sections[key]) { problems.push({ section: key, reason: `phần "${SECTION_TITLE[key]}" xuất hiện hai lần` }); continue; }
    const b = block(body, key);
    const na = body.match(/^\s*không áp dụng\s*[:\-–—]?\s*(.*)$/im);
    if (b !== null && na) { problems.push({ section: key, reason: `phần "${SECTION_TITLE[key]}" vừa có khối json vừa ghi "Không áp dụng"` }); continue; }
    if (b !== null) {
      try {
        const items = JSON.parse(b);
        data.sections[key] = { items };
        if (!Array.isArray(items) || items.length === 0) problems.push({ section: key, reason: `phần "${SECTION_TITLE[key]}": khối json ${key} phải là mảng có ít nhất 1 mục, hoặc ghi "Không áp dụng: <lý do>"` });
      } catch (e) { problems.push({ section: key, reason: `phần "${SECTION_TITLE[key]}": khối json ${key} không đọc được: ${e.message}` }); }
    } else if (na) {
      const reason = na[1].trim();
      data.sections[key] = { notApplicable: reason };
      if (!reason) problems.push({ section: key, reason: `phần "${SECTION_TITLE[key]}": ghi "Không áp dụng" nhưng thiếu lý do` });
    } else {
      problems.push({ section: key, reason: `phần "${SECTION_TITLE[key]}" để trống: cần khối \`\`\`json ${key}\`\`\` hoặc dòng "Không áp dụng: <lý do>"` });
    }
  }
  for (const [k, t] of SECTIONS) if (!(k in data.sections) && !problems.some((p) => p.section === k)) problems.push({ section: k, reason: `thiếu phần "${t}" (tiêu đề "## ${t}")` });
  return { data, problems };
}

// ---------- OpenAPI ----------
const METHODS = ['get', 'put', 'post', 'delete', 'patch', 'head', 'options', 'trace'];
function deref(doc, s, depth = 0) {
  while (s && s.$ref && depth++ < 20) {
    if (!s.$ref.startsWith('#/')) return null;
    s = s.$ref.slice(2).split('/').reduce((o, k) => o?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], doc);
  }
  return s || null;
}
export function operations(doc) {
  const out = [];
  for (const [path, item] of Object.entries(doc?.paths || {})) {
    for (const m of METHODS) if (item?.[m]) out.push({ method: m.toUpperCase(), path, op: item[m], itemParams: arr(item.parameters) });
  }
  return out;
}
function findProp(doc, schema, dotted) {
  let s = deref(doc, schema);
  const parts = dotted.split('.');
  for (let i = 0; i < parts.length; i++) {
    if (s?.type === 'array' && s.items) s = deref(doc, s.items);
    const props = s?.properties;
    if (!props || !Object.hasOwn(props, parts[i])) return null;
    const parent = s;
    s = deref(doc, props[parts[i]]);
    if (i === parts.length - 1) return { schema: s || {}, required: arr(parent.required).includes(parts[i]) };
  }
  return null;
}
// Field of an operation, by the order of api-contract.v1.md section 4.
export function apiField(doc, o, name) {
  for (const p of [...o.itemParams, ...arr(o.op.parameters)].map((x) => deref(doc, x))) {
    if (p?.name === name) { const s = deref(doc, p.schema) || {}; return { where: `tham số ${p.in || ''}`.trim(), type: s.type, format: s.format, maxLength: s.maxLength, required: p.required === true }; }
  }
  const body = deref(doc, o.op.requestBody)?.content?.['application/json']?.schema;
  if (body) { const f = findProp(doc, body, name); if (f) return { where: 'request body', type: f.schema.type, format: f.schema.format, maxLength: f.schema.maxLength, required: f.required }; }
  for (const [code, r] of Object.entries(o.op.responses || {})) {
    if (!/^2/.test(code)) continue;
    const s = deref(doc, r)?.content?.['application/json']?.schema;
    const f = s && findProp(doc, s, name);
    if (f) return { where: `response ${code}`, type: f.schema.type, format: f.schema.format, maxLength: f.schema.maxLength, required: f.required };
  }
  return null;
}
const SCR_TO_API = { string: ['string', null], integer: ['integer', null], number: ['number', null], boolean: ['boolean', null], date: ['string', 'date'], datetime: ['string', 'date-time'], time: ['string', 'time'] };
const apiTypeText = (f) => (f.type ? f.type + (f.format ? `(${f.format})` : '') : 'không có kiểu');
// Mismatches between a screen field and its API field: [{what, scr, api}].
export function compareField(field, f) {
  const out = [];
  const io = field.io || 'in';
  const [t, fmt] = SCR_TO_API[field.type] || [];
  const fmtOk = fmt ? f.format === fmt : !['date', 'date-time', 'time'].includes(f.format);
  if (t !== f.type || !fmtOk) out.push({ what: 'kiểu', scr: field.type, api: apiTypeText(f) });
  if (io === 'in' || field.maxLength !== undefined) {
    if ((field.maxLength ?? null) !== (f.maxLength ?? null)) out.push({ what: 'độ dài', scr: field.maxLength ?? 'không có', api: f.maxLength ?? 'không có' });
  }
  if (io === 'in' && (field.required === true) !== (f.required === true)) out.push({ what: 'bắt buộc', scr: field.required === true ? 'có' : 'không', api: f.required === true ? 'có' : 'không' });
  return out;
}

// ---------- ADR ----------
export function parseAdr(text) {
  const id = text.match(/^#\s+(ADR-[0-9A-Za-z]+(?:-[0-9A-Za-z]+)*)/m)?.[1] || null;
  const line = text.match(/^\s*(?:[-*]\s*)?(?:\*\*)?Trỏ tới(?:\*\*)?\s*:\s*(.+)$/im)?.[1] || '';
  return { id, refs: line.match(ID_TOKEN) || [] };
}

// ---------- load everything ----------
function readJson(ctx, rel, label) {
  const p = join(ctx.root, rel);
  if (!existsSync(p)) return { missing: true };
  try { return { data: JSON.parse(readFileSync(p, 'utf8')) }; } catch (e) { ctx.loadErrors.push({ id: '-', file: rel, reason: `${label} không phải JSON hợp lệ: ${e.message}` }); return { bad: true }; }
}

export function loadProject(root, opts = {}) {
  root = resolve(root || '.');
  const ctx = { root, loadErrors: [], paths: { ...DEFAULT_PATHS } };
  const cfgPath = join(root, 'contracts.config.json');
  if (existsSync(cfgPath)) {
    try { Object.assign(ctx.paths, JSON.parse(readFileSync(cfgPath, 'utf8')).paths || {}); } catch (e) { ctx.loadErrors.push({ id: '-', file: 'contracts.config.json', reason: `không đọc được: ${e.message}` }); }
  }
  for (const [k, v] of Object.entries(opts.paths || {})) if (v) ctx.paths[k] = isAbsolute(v) ? relative(root, v) : v;
  const P = (k, module) => ctx.paths[k].replace('{module}', module ?? '');
  ctx.P = P;
  const ids = new Map(); // id -> {kind, file, item, module, dropped}
  ctx.ids = ids;
  const add = (id, kind, file, item, module) => {
    if (typeof id !== 'string' || !id) return;
    if (ids.has(id)) { const o = ids.get(id); ctx.loadErrors.push({ id, file, reason: `ID trùng, đã có ở ${o.file}` }); return; }
    ids.set(id, { kind, file, item, module, dropped: dropped(item) });
  };

  // code.config.json
  ctx.codeConfig = readJson(ctx, P('codeConfig'), 'code.config.json');
  const modules = arr(ctx.codeConfig.data?.modules).map((m) => (typeof m === 'string' ? { id: m } : m)).filter((m) => m?.id);
  ctx.modules = modules;

  // requirements
  ctx.requirementsFile = P('requirements');
  ctx.requirements = readJson(ctx, P('requirements'), 'requirements.json');
  const R = ctx.requirements.data;
  ctx.reqs = []; ctx.nfrs = []; ctx.questions = [];
  if (R) {
    ctx.requirementsSchemaErrors = checkSchema(loadSchema('requirements.v1.schema.json'), R);
    for (const r of arr(R.reqs)) {
      add(r.id, 'REQ', P('requirements'), r, r.module); ctx.reqs.push(r);
      for (const a of arr(r.acs)) { add(a.id, 'AC', P('requirements'), a, r.module); a._req = r.id; }
    }
    for (const n of arr(R.nfrs)) { add(n.id, 'NFR', P('requirements'), n); ctx.nfrs.push(n); }
    for (const q of arr(R.questions)) { add(q.id, 'Q', P('requirements'), q, q.module); ctx.questions.push({ ...q, _file: P('requirements') }); }
  }
  // questions of vuong-arch (Q-ARCH-<n>), optional file: same shape as the questions of requirements.v1
  const AQ = readJson(ctx, P('archQuestions'), 'arch/questions.json');
  for (const q of arr(AQ.data?.questions)) { add(q?.id, 'Q', P('archQuestions'), q, q?.module); ctx.questions.push({ ...q, _file: P('archQuestions') }); }

  // ADR
  ctx.adrs = [];
  const adrDir = join(root, P('adrDir'));
  if (existsSync(adrDir) && statSync(adrDir).isDirectory()) {
    for (const n of readdirSync(adrDir).sort()) {
      if (!/^ADR-.*\.md$/i.test(n)) continue;
      const rel = join(P('adrDir'), n);
      const a = parseAdr(readFileSync(join(root, rel), 'utf8'));
      if (!a.id) { ctx.loadErrors.push({ id: '-', file: rel, reason: 'không có tiêu đề "# ADR-…" ở dòng tiêu đề đầu' }); continue; }
      add(a.id, 'ADR', rel, a); ctx.adrs.push({ ...a, file: rel });
    }
  }

  // modules: design.md + openapi.json (modules from code.config.json, plus folders that exist)
  const names = new Set(modules.map((m) => m.id));
  const md = P('moduleDir', '\u0000');
  const parent = md.split('\u0000')[0];
  if (parent && existsSync(join(root, parent))) for (const n of readdirSync(join(root, parent))) if (statSync(join(root, parent, n)).isDirectory()) names.add(n);
  ctx.designs = new Map(); ctx.contracts = new Map();
  ctx.rules = []; ctx.jobs = []; ctx.apis = [];
  for (const m of [...names].sort()) {
    const dmRel = P('designMd', m);
    if (existsSync(join(root, dmRel))) {
      const parsed = parseDesignMd(readFileSync(join(root, dmRel), 'utf8'));
      const d = { file: dmRel, ...parsed };
      ctx.designs.set(m, d);
      const S = parsed.data.sections;
      for (const t of arr(S.tables?.items)) add(t?.id, 'TBL', dmRel, t, m);
      for (const r of arr(S.rules?.items)) { add(r?.id, 'RULE', dmRel, r, m); ctx.rules.push({ ...r, _file: dmRel, _module: m }); }
      for (const x of arr(S.messages?.items)) add(x?.id, 'MSG', dmRel, x, m);
      for (const j of arr(S.jobs?.items)) ctx.jobs.push({ ...j, _file: dmRel, _module: m });
    }
    const oaRel = P('openapi', m);
    const oa = readJson(ctx, oaRel, 'openapi.json');
    if (oa.data) {
      ctx.contracts.set(m, { file: oaRel, doc: oa.data });
      for (const o of operations(oa.data)) {
        const id = o.op.operationId;
        const rec = { ...o, id, module: m, file: oaRel, doc: oa.data };
        ctx.apis.push(rec);
        if (isId('API', id)) add(id, 'API', oaRel, o.op, m);
      }
    }
  }

  // design-data
  ctx.designDataFile = P('designData');
  ctx.designData = readJson(ctx, P('designData'), 'design-data.json');
  ctx.screens = [];
  for (const s of arr(ctx.designData.data?.screens)) {
    if (!s?.scr) continue;
    const fields = [];
    for (const n of arr(s.nodes)) if (n?.field) fields.push({ ...n.field, node: n.id });
    const scr = { id: s.scr, code: s.code, req: arr(s.req), fields, file: P('designData') };
    add(s.scr, 'SCR', P('designData'), scr);
    for (const f of fields) add(f.id, 'SCRField', P('designData'), f);
    ctx.screens.push(scr);
  }

  // test cases
  ctx.testCasesFile = P('testCases');
  ctx.testCases = readJson(ctx, P('testCases'), 'test-cases.json');
  ctx.tcs = [];
  for (const t of arr(ctx.testCases.data?.cases)) { add(t?.id, 'TC', P('testCases'), t, t?.module); ctx.tcs.push(t); }

  // code gate
  ctx.codeGate = readJson(ctx, P('codeGate'), 'gate-result.json');

  // module of each SCR: modules of its REQ, and of the APIs its fields are bound to
  for (const s of ctx.screens) {
    s.modules = new Set();
    for (const r of s.req) { const x = ids.get(r); if (x?.module) s.modules.add(x.module); }
    for (const f of s.fields) { const x = ids.get(f.api?.op); if (x?.module) s.modules.add(x.module); }
  }
  return ctx;
}

// ---------- shared checks: each returns [{rule, id, file, reason}] ----------
const err = (rule, id, file, reason) => ({ rule, id, file, reason });
const pointsTo = (ctx, want, ref) => {
  const x = ctx.ids.get(ref);
  if (!x || (want && x.kind !== want)) return `trỏ tới ${ref}, ID này không tồn tại`;
  if (x.dropped) return `trỏ tới ${ref}, ID này đã bỏ`;
  return null;
};
const inModule = (module, m) => !module || m === module;

// REQ/AC: every active REQ has an active AC (gate rule for ready; trace reports it too).
export function checkReqHasAc(ctx, module) {
  const out = [];
  for (const r of ctx.reqs) {
    if (dropped(r) || !inModule(module, r.module)) continue;
    if (!arr(r.acs).some((a) => !dropped(a))) out.push(err('REQ không có AC', r.id, ctx.requirementsFile, 'REQ chưa có AC nào'));
  }
  return out;
}

// API, SCR, RULE point to a REQ that exists; x-scr, x-rule, field bindings point to IDs that exist.
export function checkRefsToReq(ctx, module) {
  const out = [];
  const R = 'Trỏ tới REQ không tồn tại';
  for (const a of ctx.apis) {
    if (!inModule(module, a.module) || dropped(a.op)) continue;
    for (const r of arr(a.op['x-req'])) { const p = pointsTo(ctx, 'REQ', r); if (p) out.push(err(R, a.id || `${a.method} ${a.path}`, a.file, `x-req ${p}`)); }
    for (const [k, kind] of [['x-scr', 'SCR'], ['x-rule', 'RULE'], ['x-msg', 'MSG']]) {
      for (const r of arr(a.op[k])) { const p = pointsTo(ctx, kind, r); if (p) out.push(err('Trỏ tới ID không tồn tại', a.id || `${a.method} ${a.path}`, a.file, `${k} ${p}`)); }
    }
  }
  for (const s of ctx.screens) {
    if (module && !s.modules.has(module)) continue;
    if (s.req.length === 0) out.push(err(R, s.id, s.file, 'màn hình không ghi REQ nào (field req của screen)'));
    for (const r of s.req) { const p = pointsTo(ctx, 'REQ', r); if (p) out.push(err(R, s.id, s.file, p)); }
  }
  for (const r of ctx.rules) {
    if (!inModule(module, r._module) || dropped(r)) continue;
    for (const q of arr(r.req)) { const p = pointsTo(ctx, 'REQ', q); if (p) out.push(err(R, r.id, r._file, p)); }
    for (const q of arr(r.usedBy)) { const p = pointsTo(ctx, 'API', q); if (p) out.push(err('Trỏ tới ID không tồn tại', r.id, r._file, `usedBy ${p}`)); }
  }
  for (const j of ctx.jobs) {
    if (!inModule(module, j._module)) continue;
    for (const q of arr(j.rules)) { const p = pointsTo(ctx, 'RULE', q); if (p) out.push(err('Trỏ tới ID không tồn tại', `job ${j.name}`, j._file, p)); }
  }
  return out;
}

// Every active REQ is covered by an API, SCR or RULE.
export function checkReqCovered(ctx, module) {
  const used = new Set();
  for (const a of ctx.apis) if (!dropped(a.op)) arr(a.op['x-req']).forEach((r) => used.add(r));
  for (const s of ctx.screens) s.req.forEach((r) => used.add(r));
  for (const r of ctx.rules) if (!dropped(r)) arr(r.req).forEach((q) => used.add(q));
  const out = [];
  for (const r of ctx.reqs) {
    if (dropped(r) || !inModule(module, r.module)) continue;
    if (!used.has(r.id)) out.push(err('REQ chưa có thiết kế', r.id, ctx.requirementsFile, 'không có API, SCR hay RULE nào trỏ tới'));
  }
  return out;
}

// Screen fields: input fields bound to an API field, type / length / required match.
export function checkFields(ctx, module) {
  const out = [];
  const R = 'Field SCR và field API';
  for (const s of ctx.screens) {
    if (module && !s.modules.has(module)) continue;
    for (const f of s.fields) {
      const io = f.io || 'in';
      if (!f.api) { if (io === 'in') out.push(err(R, f.id, s.file, 'field nhập chưa gắn với field API nào (field.api)')); continue; }
      const a = ctx.apis.find((x) => x.id === f.api.op);
      if (!a) { out.push(err(R, f.id, s.file, `gắn với ${f.api.op}, operation này không có trong contract`)); continue; }
      const af = apiField(a.doc, a, f.api.field);
      if (!af) { out.push(err(R, f.id, s.file, `gắn với ${f.api.op}.${f.api.field}, field này không có trong operation (${a.file})`)); continue; }
      for (const d of compareField(f, af)) out.push(err(R, f.id, s.file, `${d.what} lệch: SCR ${d.scr}, API ${d.api} (${f.api.op}.${f.api.field}, ${af.where})`));
    }
  }
  return out;
}

// x-scr and x-rule are filled where the other side says so.
export function checkXLinks(ctx, module) {
  const out = [];
  for (const s of ctx.screens) {
    for (const f of s.fields) {
      const a = f.api && ctx.apis.find((x) => x.id === f.api.op);
      if (!a || !inModule(module, a.module)) continue;
      if (!arr(a.op['x-scr']).includes(s.id)) out.push(err('Contract thiếu x-scr', a.id, a.file, `field ${f.id} gắn vào operation này nhưng x-scr không có ${s.id}`));
    }
  }
  for (const r of ctx.rules) {
    if (dropped(r)) continue;
    for (const op of arr(r.usedBy)) {
      const a = ctx.apis.find((x) => x.id === op);
      if (!a || !inModule(module, a.module)) continue;
      if (!arr(a.op['x-rule']).includes(r.id)) out.push(err('Contract thiếu x-rule', a.id, a.file, `${r.id} ghi usedBy ${op} nhưng x-rule không có ${r.id}`));
    }
  }
  // duplicates in out (one per field) are folded to one row per API+SCR
  const seen = new Set();
  return out.filter((e) => { const k = e.id + e.reason.replace(/field \S+ /, ''); if (seen.has(k)) return false; seen.add(k); return true; });
}

// AC of a module have a TC; TC point to IDs that exist.
export function checkAcHasTc(ctx, module) {
  const covered = new Set();
  for (const t of ctx.tcs) if (!dropped(t)) arr(t.refs).forEach((r) => covered.add(r));
  const out = [];
  for (const r of ctx.reqs) {
    if (dropped(r) || !inModule(module, r.module)) continue;
    for (const a of arr(r.acs)) if (!dropped(a) && !covered.has(a.id)) out.push(err('AC không có TC', a.id, ctx.requirementsFile, `AC của ${r.id} chưa có test case nào`));
  }
  return out;
}
export function tcModules(ctx, t) {
  const ms = new Set();
  if (t.module) ms.add(t.module);
  for (const r of arr(t.refs)) { const x = ctx.ids.get(r); if (x?.module) ms.add(x.module); if (x?.kind === 'SCR' || x?.kind === 'SCRField') { const s = ctx.screens.find((y) => y.id === r.split('.')[0]); s?.modules.forEach((m) => ms.add(m)); } }
  return ms;
}
export function checkTcRefs(ctx, module) {
  const out = [];
  for (const t of ctx.tcs) {
    if (dropped(t)) continue;
    const refs = arr(t.refs);
    if (module) {
      const ms = tcModules(ctx, t); // a TC whose module cannot be told (no module, no ref that exists) is shown to every module
      if (ms.size > 0 && !ms.has(module)) continue;
    }
    if (refs.length === 0) out.push(err('TC trỏ tới ID không tồn tại', t.id, ctx.testCasesFile, 'test case không trỏ tới ID nào (refs)'));
    for (const r of refs) { const p = pointsTo(ctx, null, r); if (p) out.push(err('TC trỏ tới ID không tồn tại', t.id, ctx.testCasesFile, p)); }
  }
  return out;
}

export const loadErrorsAsRows = (ctx) => ctx.loadErrors.map((e) => err('Đọc file', e.id, e.file, e.reason));

// ---------- output ----------
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
export function table(rows, cols) {
  const head = `| ${cols.map((c) => c[1]).join(' | ')} |\n|${cols.map(() => '---').join('|')}|\n`;
  return head + rows.map((r) => `| ${cols.map((c) => cell(r[c[0]])).join(' | ')} |`).join('\n') + '\n';
}

export function parseArgs(argv, flags) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    const k = a.slice(2);
    if (flags.bool.includes(k)) out[k] = true;
    else if (flags.value.includes(k)) { if (i + 1 >= argv.length) throw new Error(`thiếu giá trị cho --${k}`); out[k] = argv[++i]; }
    else throw new Error(`không biết tuỳ chọn --${k}`);
  }
  return out;
}
