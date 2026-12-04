// Shared helpers of the vuong-spec scripts: project config, paths of the work folder, JSON read/write, token estimate,
// argument parsing, the intake package reader. No model, no network, no dependency.
import { readFileSync, writeFileSync, existsSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, join, resolve, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PLUGIN = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// True when the module with this import.meta.url is the script node was started with.
export const isMain = (url) => { try { return !!process.argv[1] && url === pathToFileURL(realpathSync(process.argv[1])).href; } catch { return false; } };

// Run a CLI body: usage errors (thrown before the work) exit 2.
export function cli(url, flags, body) {
  if (!isMain(url)) return;
  let a, cfg;
  try { a = parseArgs(process.argv.slice(2), flags); cfg = loadConfig(a.config); } catch (e) { console.error(e.message); process.exit(2); }
  const code = body(a, cfg);
  process.exit(code ?? 0);
}

export const DEFAULTS = {
  intake: null,                 // folder of the intake package (vuong-intake), required
  out: 'spec/requirements.json',// requirements.json (docs/contracts.md section 2, key "requirements")
  workDir: 'spec-work',         // parts, drafts, coverage, gate results
  language: 'vi',               // language the REQ, AC, NFR and questions are written in
  glossary: null,               // project glossary file (csv or md), optional
  modulePrefix: '',             // put before every module ID the writers propose
  modules: [],                  // fixed module list [{id, name, text}]; empty = writers propose modules
  moduleMap: {},                // merge or rename proposed modules: {"proposed-id": "final-id"}
  maxPartTokens: 6000,          // estimated tokens of one part file
  acBannedWords: null,          // null = the list for `language` in templates/ac-banned-words.json
  acKeywords: ['Given', 'When', 'Then'], // words every AC text must contain
};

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

// Config: spec.config.json in the project root (the folder of the file). Paths in it are relative to that folder.
export function loadConfig(configPath = 'spec.config.json') {
  const p = resolve(configPath);
  if (!existsSync(p)) throw new Error(`không có ${p}: chép mẫu ${join(PLUGIN, 'templates', 'spec.config.json')} vào thư mục gốc dự án rồi điền "intake"`);
  const raw = readJson(p);
  const root = dirname(p);
  const cfg = { ...DEFAULTS, ...raw, root, configPath: p };
  const abs = (v) => (v == null || v === '' ? null : isAbsolute(v) ? v : join(root, v));
  cfg.intakeDir = abs(cfg.intake);
  cfg.outPath = abs(cfg.out);
  cfg.W = abs(cfg.workDir);
  cfg.glossaryPath = abs(cfg.glossary);
  cfg.ledgerPath = cfg.outPath.replace(/\.json$/, '') + '.ids.json';
  if (!cfg.acBannedWords) {
    const t = readJson(join(PLUGIN, 'templates', 'ac-banned-words.json'));
    cfg.acBannedWords = t[cfg.language] || t.en;
  }
  return cfg;
}

export const wpath = (cfg, ...p) => join(cfg.W, ...p);

// Rough token estimate without a tokenizer: about 4 characters per token for Latin text, 1 per CJK character.
export function estTokens(s) {
  let latin = 0, wide = 0;
  for (const ch of String(s)) (ch.codePointAt(0) >= 0x2e80 ? wide++ : latin++);
  return Math.ceil(latin / 4 + wide);
}

// ---------- intake package ----------
export const INTAKE_FILES = ['units.json', 'images.json', 'image_decisions.json', 'gate.json', 'pii_person.json'];

export function loadIntake(dir) {
  const J = (n) => readJson(join(dir, n));
  const u = J('units.json');
  const units = arr(u.units);
  const decisions = existsSync(join(dir, 'image_decisions.json')) ? J('image_decisions.json') : {};
  const pii = new Set(arr(existsSync(join(dir, 'pii_person.json')) ? J('pii_person.json') : []).map((x) => x.hash));
  for (const [h, d] of Object.entries(decisions)) if (d && d.pii === true) pii.add(h);
  return { sources: arr(u.sources), units, decisions, pii, byId: new Map(units.map((x, i) => [x.id, { ...x, _i: i }])),
    byCode: new Map(arr(u.sources).map((s) => [s.code, s])) };
}

// Where on a slide a box sits, in words a person finds by eye: a 3 x 3 grid on the box centre.
// emu = [x, y, w, h] of the box, size = [w, h] of the slide. null when either is missing.
export function slideArea(emu, size) {
  if (!Array.isArray(emu) || emu.length < 4 || !Array.isArray(size) || !size[0] || !size[1]) return null;
  const band = (v) => (v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2);
  const r = band((emu[1] + emu[3] / 2) / size[1]);
  const c = band((emu[0] + emu[2] / 2) / size[0]);
  if (r === 1 && c === 1) return 'chính giữa';
  return `${['phía trên', 'giữa', 'phía dưới'][r]} ${['bên trái', 'ở giữa', 'bên phải'][c]}`;
}

// Where a unit sits in its source file, for a person to open it: { path, file, place, shape }.
// path = the source file as the intake read it; place = slide and area on it, sheet / cell, page, docx paragraph / table cell.
// A pptx shape name ("Text 44") is not shown on the slide, so it is not in place; it is returned as shape for the
// appendix only (PowerPoint shows it in the Selection Pane).
// An OCR line points at the picture it was read from. Unknown pieces are left out, never guessed.
export function whereOf(id, intake) {
  const u = intake.byId.get(id);
  if (!u) return null;
  const s = intake.byCode.get(u.source_code) || {};
  const path = s.source || '';
  const file = path.split(/[\\/]/).pop();
  const p = u.pos || {};
  const bits = [];
  if (u.type === 'ocr_text' && p.image) {
    const img = whereOf(p.image, intake);
    return { path, file, place: `${img ? img.place + ', ' : ''}chữ OCR trong ảnh ${p.image}` };
  }
  if (p.slide != null) bits.push(`slide ${p.slide}`);
  else if (p.page != null) bits.push(`trang ${p.page}`);
  else if (s.kind === 'xlsx') bits.push(`sheet "${u.part}"`);
  else if (s.kind === 'docx') bits.push(p.part || u.part);
  else if (u.part) bits.push(u.part);
  if (p.slide != null) {
    const area = slideArea(p.emu, s.stats && s.stats.slide_size_emu);
    if (area) bits.push(area);
  }
  if (p.cell) bits.push(`ô ${p.cell}`);
  else if (p.from) bits.push(`ô ${p.from}`);
  if (p.table != null) bits.push(`bảng ${p.table}`);
  if (p.row != null && p.col != null && !p.cell) bits.push(`hàng ${p.row} cột ${p.col}`);
  if (p.para != null) bits.push(`đoạn ${p.para + 1}`);
  if (u.type === 'image') bits.push('ảnh');
  return { path, file, place: bits.join(', '), shape: p.slide != null && p.shape ? p.shape : null };
}

const hasText = (u) => typeof u.text === 'string' && u.text.trim() !== '';

// What the script decides about a unit without a model. null = a writer must classify it.
// Returns {reason, note} for units no writer sees: pictures (icon, skipped, OCR-read, private, to be read by a
// person), empty units and the OCR lines of a private picture.
export function scriptReason(u, intake) {
  if (u.type === 'image') {
    const d = intake.decisions[u.image_hash];
    if (intake.pii.has(u.image_hash)) return { reason: 'image-pii', note: 'ảnh người duyệt đánh dấu riêng tư (pii), không gửi model' };
    if (u.status === 'icon') return { reason: 'image-icon', note: 'ảnh icon, không có nội dung để đọc' };
    if (!d) return { reason: 'image-undecided', note: 'ảnh chưa có quyết định duyệt ảnh' };
    if (d.action === 'skip') return { reason: 'image-skip', note: `người duyệt ảnh chọn bỏ qua${d.note ? ': ' + d.note : ''}` };
    if (d.action === 'ocr') return { reason: 'image-ocr', note: 'chữ trong ảnh đã thành các dòng OCR (ID kết thúc -T<n>)' };
    if (d.action === 'read_by_human') return { reason: 'image-human', note: `chờ người đọc ảnh${d.note ? ': ' + d.note : ''}` };
    if (d.action === 'read_by_model') return null; // the writer reads the picture file
    return { reason: 'image-undecided', note: `quyết định ảnh không rõ: ${d.action}` };
  }
  if (u.type === 'ocr_text' && intake.pii.has(u.image_hash)) return { reason: 'image-pii', note: 'chữ OCR của ảnh riêng tư (pii), không gửi model' };
  if (!hasText(u)) return { reason: 'empty', note: 'đoạn không có chữ' };
  return null;
}

// Section of a unit inside its file: slide, sheet, page or document part.
export const sectionOf = (u) => u.part || '-';

// Order of units in the package = document order.
export const unitOrder = (intake, id) => intake.byId.get(id)?._i ?? Number.MAX_SAFE_INTEGER;
