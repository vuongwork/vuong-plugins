// Shared helpers of the vuong-arch scripts: project config, paths, JSON read/write, the solution items, the reader of
// requirements.json, the profile list, the number check. No model, no network, no dependency.
import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync, readdirSync } from 'node:fs';
import { dirname, join, resolve, isAbsolute, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

export const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const isMain = (url) => { try { return !!process.argv[1] && url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; } };

// Run a CLI body: usage and config errors exit 2.
export function cli(url, flags, body) {
  if (!isMain(url)) return;
  let a, cfg;
  try { a = parseArgs(process.argv.slice(2), flags); cfg = loadConfig(a.config); } catch (e) { console.error(e.message); process.exit(2); }
  const code = body(a, cfg);
  process.exit(code ?? 0);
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

export const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
export function writeJson(p, data) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(data, null, 2) + '\n'); }
export function writeText(p, text) { mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, text); }
export const arr = (v) => (Array.isArray(v) ? v : []);
export const dropped = (x) => x && x.status === 'dropped';
export const hash = (o) => createHash('sha256').update(JSON.stringify(o)).digest('hex').slice(0, 16);
export const str = (v) => (typeof v === 'string' ? v.trim() : '');

export const DEFAULTS = {
  requirements: 'spec/requirements.json', // requirements.json of vuong-spec (docs/contracts.md section 2)
  archDir: 'arch',                         // output folder (docs/contracts.md section 2: arch/...)
  workDir: 'arch-work',                    // brief, draft, gate results
  language: 'vi',                          // language the solution, ADR and questions are written in
  extraItems: [],                          // items of the project's field: [{key, title, text}]
  constraints: [],                         // constraints the customer fixed: [{id: "CST-1", text}]
};

// Config: arch.config.json in the project root (the folder of the file). Paths are relative to that folder.
export function loadConfig(configPath = 'arch.config.json') {
  const p = resolve(configPath);
  if (!existsSync(p)) throw new Error(`không có ${p}: chép mẫu ${join(PLUGIN, 'templates', 'arch.config.json')} vào thư mục gốc dự án rồi điền "requirements"`);
  const raw = readJson(p);
  const root = dirname(p);
  const cfg = { ...DEFAULTS, ...raw, root, configPath: p };
  const abs = (v) => (v == null || v === '' ? null : isAbsolute(v) ? v : join(root, v));
  cfg.requirementsPath = abs(cfg.requirements);
  cfg.A = abs(cfg.archDir);
  cfg.W = abs(cfg.workDir);
  cfg.extraItems = arr(cfg.extraItems);
  cfg.constraints = arr(cfg.constraints);
  return cfg;
}

export const wpath = (cfg, ...p) => join(cfg.W, ...p);
export const apath = (cfg, ...p) => join(cfg.A, ...p);
// Output files (docs/contracts.md section 2), relative to the project root for the gates.
export function outPaths(cfg) {
  const rel = (...p) => relative(cfg.root, join(cfg.A, ...p));
  return {
    requirements: relative(cfg.root, cfg.requirementsPath), codeConfig: rel('code.config.json'), adrDir: rel('adr'),
    techSolution: rel('tech-solution.md'), convention: rel('coding-convention.md'), archQuestions: rel('questions.json'),
  };
}
export const STATE = 'arch.state.json';
export const LEDGER = 'arch.ids.json';

// Init mode when the state file of a finished merge is absent; supplement mode otherwise (decision D1 of the plan).
export const modeOf = (cfg) => (existsSync(apath(cfg, STATE)) ? 'supplement' : 'init');

// ---------- the solution items ----------
export const ITEMS = [
  ['deployment', 'Mô hình triển khai', 'Deployment model', 'on-prem hay cloud, ai vận hành'],
  ['environments', 'Môi trường', 'Environments', 'dev, UAT, production'],
  ['sizing', 'Sizing, cấu hình máy chủ', 'Sizing and servers', 'số máy, CPU, RAM, ổ đĩa theo tải'],
  ['database', 'Cơ sở dữ liệu', 'Database', 'loại, phiên bản, dung lượng'],
  ['ha', 'High availability (HA)', 'High availability', 'theo RTO'],
  ['backup', 'Backup và restore', 'Backup and restore', 'lịch backup, lịch restore test, theo RPO'],
  ['authn', 'Xác thực', 'Authentication', 'cách đăng nhập, provider'],
  ['authz', 'Phân quyền', 'Authorization', 'vai lấy từ roles của REQ'],
  ['integration', 'Tích hợp hệ thống bên ngoài', 'External integrations', 'mỗi hệ thống một dòng: chiều dữ liệu, phương thức, tần suất, chống trùng dữ liệu, xử lý khi lỗi'],
  ['files', 'Lưu file', 'File storage', 'nơi lưu, dung lượng, thời gian giữ'],
  ['jobs', 'Job nền và hàng đợi', 'Background jobs and queue', 'job chạy theo lịch, hàng đợi'],
  ['reports', 'Báo cáo và export', 'Reports and export', 'khối lượng, giờ chạy'],
  ['monitoring', 'Monitoring và log', 'Monitoring and logs', 'theo dõi, cảnh báo, log'],
  ['security', 'Bảo mật', 'Security', 'mạng truy cập, HTTPS, quyền vào cơ sở dữ liệu'],
  ['i18n', 'Ngôn ngữ, múi giờ, i18n', 'Language, time zone, i18n', 'ngôn ngữ giao diện, múi giờ, định dạng'],
  ['stack', 'Stack và profile', 'Stack and profile', 'profile nào cho vuong-code, lý do'],
  ['modules', 'Danh sách module', 'Modules', 'module nghiệp vụ từ requirements.json, module kỹ thuật thêm vào'],
].map(([key, vi, en, hint]) => ({ key, title: { vi, en }, hint }));

export function itemsOf(cfg) {
  return [...ITEMS, ...cfg.extraItems.map((x) => ({ key: x.key, title: { vi: x.title, en: x.title }, hint: x.text || '', extra: true }))];
}
export const ANSWERS = ['proposal', 'na', 'question'];
export const QUEUES = ['pg', 'redis'];
export const CI_PROVIDERS = ['github-actions', 'gitlab-ci', 'none'];
export const LAYERS = ['be', 'fe', 'mobile'];

// ---------- requirements.json ----------
// Index of what vuong-arch may read: active REQ / NFR, design notes (DN-<n> by order), modules, roles, open
// questions. Nothing else exists for vuong-arch (no intake package).
export function loadRequirements(cfg) {
  const R = readJson(cfg.requirementsPath);
  const reqs = arr(R.reqs).filter((r) => !dropped(r));
  const nfrs = arr(R.nfrs).filter((n) => !dropped(n));
  const notes = arr(R.designNotes).map((d, i) => ({ id: `DN-${i + 1}`, text: str(d.text), sources: arr(d.sources) }));
  const modules = arr(R.modules).map((m) => ({ id: m.id, name: m.name, text: m.text || '' }));
  const roles = [...new Set(reqs.flatMap((r) => arr(r.roles)).map(str).filter(Boolean))];
  const allIds = new Map();
  for (const r of arr(R.reqs)) allIds.set(r.id, { kind: 'REQ', dropped: dropped(r) });
  for (const n of arr(R.nfrs)) allIds.set(n.id, { kind: 'NFR', dropped: dropped(n) });
  for (const q of arr(R.questions)) allIds.set(q.id, { kind: 'Q', dropped: dropped(q) });
  return { R, reqs, nfrs, notes, modules, roles, allIds, questions: arr(R.questions).filter((q) => !dropped(q)), approvedBy: R.approvedBy };
}

// Text a number may be quoted from, per reference: REQ title + text, NFR title + target + text, design note,
// customer constraint, a profile of references/profiles.md.
export function sourceTexts(cfg, req, profiles) {
  const m = new Map();
  for (const r of req.reqs) m.set(r.id, [r.title, r.text].map(str).join(' '));
  for (const n of req.nfrs) m.set(n.id, [n.title, n.target, n.text].map(str).join(' '));
  for (const d of req.notes) m.set(d.id, d.text);
  for (const c of cfg.constraints) if (c && c.id) m.set(c.id, str(c.text));
  for (const p of profiles) m.set(`profile:${p.id}`, p.text);
  return m;
}

// ---------- profiles ----------
// references/profiles.md: one "## <profile id>" heading per profile, its description below.
export function loadProfiles() {
  const t = readFileSync(join(PLUGIN, 'references', 'profiles.md'), 'utf8');
  const out = [];
  for (const part of t.split(/^## /m).slice(1)) {
    const [head, ...rest] = part.split('\n');
    const id = head.trim().replace(/`/g, '');
    if (/^[a-z0-9-]+$/.test(id)) out.push({ id, text: rest.join('\n').trim() });
  }
  return out;
}

// ---------- numbers ----------
// Numbers a person reads as a quantity: IDs, DN-/CST- references, and the heading numbers the script writes are
// removed first. 1.000.000 / 1,000,000 / 1000000 are the same number; 02 = 2; 1,5 = 1.5.
const ID_LIKE = /\b(?:REQ|AC|NFR|ADR|SCR|API|TBL|RULE|MSG|TC|Q|DN|CST|SRC)-[0-9A-Za-z]+(?:-[0-9A-Za-z]+)*(?:\.[A-Za-z][A-Za-z0-9_]*)?/g;
const NUM = /\d{1,3}(?:[.,]\d{3})+(?!\d)|\d+(?:[.,]\d+)?/g;
export function numbersIn(text) {
  const s = String(text ?? '').replace(ID_LIKE, ' ');
  const out = [];
  for (const m of s.matchAll(NUM)) {
    const raw = m[0];
    const canon = /^\d{1,3}(?:[.,]\d{3})+$/.test(raw) ? String(Number(raw.replace(/[.,]/g, ''))) : String(Number(raw.replace(',', '.')));
    out.push({ raw, canon });
  }
  return out;
}
// Numbers of `text` found in none of the texts of `refs`. refs = IDs (REQ, NFR, DN, CST) and "profile:<id>".
export function unsourcedNumbers(text, refs, texts) {
  const have = new Set();
  for (const r of refs) for (const n of numbersIn(texts.get(r) || '')) have.add(n.canon);
  const seen = new Set();
  return numbersIn(text).filter((n) => !have.has(n.canon) && !seen.has(n.canon) && seen.add(n.canon)).map((n) => n.raw);
}

// ---------- ADR files ----------
// Status line of an ADR file: "- Trạng thái: Accepted". The person approving changes Proposed -> Accepted.
export const adrStatus = (text) => (String(text).match(/^\s*(?:[-*]\s*)?Trạng thái\s*:\s*(\S+)/m)?.[1] || '').replace(/[*`]/g, '');
// ADR files of the arch folder by ID: {ID: {file, text, status}}.
export function readAdrFiles(cfg) {
  const dir = apath(cfg, 'adr');
  const out = {};
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir).sort()) {
    const m = n.match(/^(ADR-\d+)\b.*\.md$/);
    if (!m) continue;
    const text = readFileSync(join(dir, n), 'utf8');
    out[m[1]] = { file: n, text, status: adrStatus(text) };
  }
  return out;
}
export const isAccepted = (status) => /^accepted$/i.test(status || '');

// ID ledger arch/arch.ids.json: {next: {ADR: n, Q: n}, keys: {"adr:<key>": "ADR-001", "q:<key>": "Q-ARCH-001"}}.
const pad3 = (n) => String(n).padStart(3, '0');
export class Ledger {
  constructor(path) {
    this.path = path;
    this.d = existsSync(path) ? readJson(path) : { schemaVersion: 1, next: {}, keys: {} };
  }
  id(kind, key) {
    const k = `${kind}:${key}`;
    let id = this.d.keys[k];
    if (!id) {
      const n = this.d.next[kind] || 1;
      id = kind === 'adr' ? `ADR-${pad3(n)}` : `Q-ARCH-${pad3(n)}`;
      this.d.next[kind] = n + 1; this.d.keys[k] = id;
    }
    return id;
  }
  has(kind, key) { return !!this.d.keys[`${kind}:${key}`]; }
  ids(kind) { return Object.entries(this.d.keys).filter(([k]) => k.startsWith(kind + ':')).map(([k, v]) => ({ key: k.slice(kind.length + 1), id: v })); }
  save() { writeJson(this.path, this.d); }
}

export const LABELS = {
  vi: {
    draft: 'BẢN NHÁP: requirements.json chưa được duyệt (chạy với --draft). Không dùng để code.',
    status: 'Trạng thái', refs: 'Trỏ tới', supersedes: 'Thay thế', formerRefs: 'Từng trỏ tới',
    context: 'Bối cảnh', decision: 'Quyết định', rejected: 'Phương án đã loại', consequences: 'Hệ quả',
    options: 'Phương án', impact: 'Nếu chọn sai',
  },
  en: {
    draft: 'DRAFT: requirements.json is not approved yet (run with --draft). Do not code from it.',
    status: 'Trạng thái', refs: 'Trỏ tới', supersedes: 'Supersedes', formerRefs: 'Formerly points to',
    context: 'Context', decision: 'Decision', rejected: 'Rejected options', consequences: 'Consequences',
    options: 'Options', impact: 'If the wrong option is chosen',
  },
};
export const L = (cfg) => LABELS[cfg.language] || LABELS.en;
export const titleOf = (cfg, it) => it.title[cfg.language] || it.title.en || it.title.vi;
