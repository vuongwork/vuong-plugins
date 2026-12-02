// Tells UI sample sources apart and expands each into pages / theme files / docs / images (plan 9). No npm.
//
//  - parseFigmaLink(s) -> { fileKey, nodeId|null } | null: figma.com/design/:key, /file/:key, /design/:key/branch/:branchKey
//    (the branch key wins); node-id=2-2248 becomes '2:2248'.
//  - detectKind(src) -> 'figma'|'zip'|'dir'|'html'|'txt-html'|'txt-css'|'doc'|'image'|'unknown'. A .txt (or a file with no
//    extension) is whatever the user pasted, so its content decides: an HTML document (<!DOCTYPE html / <html) or a
//    markup fragment (<div>, <style>, ...) is 'txt-html'; else CSS-looking text ('selector { prop: value }', :root,
//    --x:) is 'txt-css'; else 'doc'. .md/.markdown is 'doc'.
//  - splitHtmlTxt(text) -> [{ label, html }]: one page or many pasted back to back. A page starts at <!DOCTYPE or at an
//    <html> with no DOCTYPE right before it (case-insensitive) and ends at its </html>; text outside pages is dropped.
//    label = the <!-- ... --> comment right before the page, else 'page N'. A fragment with no <html> is one page,
//    wrapped in <!doctype html><html><body>.
//  - pickDirEntries(dir) -> { pages, themeFiles, docs, images, notes }: relative '/' paths from a recursive walk that
//    skips node_modules, .git, .next, coverage and hidden dirs and stops at 5000 entries (a note says so).
//    pages: .html, index.html first, max 6; themeFiles: .css/.scss/.less, tailwind.config.*, theme.(js|ts|json), max 40;
//    docs: .md with 'design' or 'style' in the name, or <= 50 KB at the root; images: root images, max 6.
//  - sourceId(kind, src) -> 8 hex chars of SHA-1: file bytes; directory = sorted relative paths + bytes; Figma = file key.
//    Never the file name.
//  - expandSource(src, workDir) -> { id, kind, pages: [{ label, path }], themeFiles, docs, images, notes }; paths are
//    absolute. Own scratch is <workDir>/<id>/src, removed first so re-runs start clean: zip is unpacked there and read as a
//    directory, txt-html pages are written as page-N.html. Nothing outside that folder is written or deleted.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { extractZip } from './sample-zip.mjs';

const MAX_ENTRIES = 5000;
const SKIP_DIRS = new Set(['node_modules', '.git', '.next', 'coverage']);
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const sha8 = (...parts) => {
  const h = createHash('sha1');
  for (const p of parts) h.update(p);
  return h.digest('hex').slice(0, 8);
};

export function parseFigmaLink(s) {
  let u;
  try { u = new URL(String(s).trim()); } catch { return null; }
  if (!/(^|\.)figma\.com$/i.test(u.hostname)) return null;
  const seg = u.pathname.split('/').filter(Boolean);
  if (seg[0] !== 'design' && seg[0] !== 'file') return null;
  if (!seg[1]) return null;
  const fileKey = seg[2] === 'branch' && seg[3] ? seg[3] : seg[1];
  const n = u.searchParams.get('node-id');
  return { fileKey, nodeId: n ? n.replace(/-/g, ':') : null };
}

const HTML_DOC = /<!doctype\s+html|<html[\s>]/i;
const HTML_FRAGMENT = /<(div|section|main|body|header|footer|nav|form|ul|table|style)[\s>]/i;
const CSS_THEME = /:root|(^|[\s{;])--[\w-]+\s*:/;

// Linear scan for a 'selector { prop: value }' block (a regex with [^{}]+ is quadratic on prose without braces).
function hasCssRule(text) {
  let open = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 123) open = i; // {
    else if (c === 125 && open >= 0) { // }
      if (text.slice(open + 1, i).includes(':') && /\S/.test(text.slice(Math.max(0, open - 200), open))) return true;
      open = -1;
    }
  }
  return false;
}

function classifyText(text) {
  if (HTML_DOC.test(text) || HTML_FRAGMENT.test(text)) return 'txt-html';
  if (CSS_THEME.test(text) || hasCssRule(text)) return 'txt-css';
  return 'doc';
}

export function detectKind(src) {
  if (parseFigmaLink(src)) return 'figma';
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(src)) return 'unknown';
  const ext = extname(src).toLowerCase();
  if (ext === '.zip') return 'zip';
  let st = null;
  try { st = statSync(src); } catch { /* missing */ }
  if (st && st.isDirectory()) return 'dir';
  if (ext === '.html' || ext === '.htm') return 'html';
  if (ext === '.md' || ext === '.markdown') return 'doc';
  if (IMAGE_EXT.has(ext)) return 'image';
  if (ext === '.txt' || ext === '') {
    if (!st) return 'unknown';
    return classifyText(readFileSync(src, 'utf8'));
  }
  return 'unknown';
}

export function splitHtmlTxt(text) {
  const starts = [];
  for (const m of text.matchAll(/<!doctype\b|<html[\s>]/gi)) {
    const isDoctype = m[0][1] === '!';
    const last = starts[starts.length - 1];
    if (!isDoctype && last && last.doctype && !last.hasHtml && !/<\/html\s*>/i.test(text.slice(last.pos, m.index))) {
      last.hasHtml = true;
      continue;
    }
    starts.push({ pos: m.index, doctype: isDoctype, hasHtml: !isDoctype });
  }
  if (!starts.length) {
    const t = text.trim();
    return t ? [{ label: 'page 1', html: `<!doctype html><html><body>${t}</body></html>` }] : [];
  }
  const pages = [];
  let prevEnd = 0;
  starts.forEach((s, i) => {
    const limit = i + 1 < starts.length ? starts[i + 1].pos : text.length;
    const before = text.slice(prevEnd, s.pos);
    const ci = before.lastIndexOf('<!--');
    const lbl = ci >= 0 && before.slice(ci).trimEnd().endsWith('-->') ? before.slice(ci + 4, before.trimEnd().length - 3).trim() : '';
    const label = lbl || `page ${i + 1}`;
    let seg = text.slice(s.pos, limit);
    const close = [...seg.matchAll(/<\/html\s*>/gi)].pop();
    if (close) {
      seg = seg.slice(0, close.index + close[0].length);
    } else {
      const ti = i + 1 < starts.length ? seg.lastIndexOf('<!--') : -1;
      if (ti >= 0 && seg.slice(ti).trimEnd().endsWith('-->')) seg = seg.slice(0, ti);
    }
    pages.push({ label, html: seg.trim() });
    prevEnd = s.pos + seg.length;
  });
  return pages;
}

// Recursive walk shared by pickDirEntries and sourceId; symlinks are not followed.
function walk(dir) {
  const files = [];
  const notes = [];
  let count = 0;
  const visit = (abs, rel) => {
    for (const e of readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (count >= MAX_ENTRIES) return true;
      count++;
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name) || e.name.startsWith('.')) continue;
        if (visit(join(abs, e.name), r)) return true;
      } else if (e.isFile()) {
        files.push(r);
      }
    }
    return false;
  };
  if (visit(dir, '')) notes.push(`stopped after ${MAX_ENTRIES} entries; the rest of the folder was not read`);
  return { files, notes };
}

export function pickDirEntries(dir) {
  const { files, notes } = walk(dir);
  const base = (f) => f.slice(f.lastIndexOf('/') + 1);
  const ext = (f) => extname(f).toLowerCase();
  const root = (f) => !f.includes('/');
  const rank = (f) => (f === 'index.html' ? 0 : base(f) === 'index.html' ? 1 : 2);
  const pages = files.filter((f) => ['.html', '.htm'].includes(ext(f)))
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1)).slice(0, 6);
  const themeFiles = files.filter((f) => {
    const n = base(f).toLowerCase();
    return ['.css', '.scss', '.less'].includes(ext(f)) || /^tailwind\.config\./.test(n) || /^theme\.(js|ts|json)$/.test(n);
  }).slice(0, 40);
  const docs = files.filter((f) => {
    if (!['.md', '.markdown'].includes(ext(f))) return false;
    if (/design|style/i.test(base(f))) return true;
    return root(f) && statSync(join(dir, f)).size <= 50 * 1024;
  });
  const images = files.filter((f) => root(f) && IMAGE_EXT.has(ext(f))).slice(0, 6);
  return { pages, themeFiles, docs, images, notes };
}

export function sourceId(kind, src) {
  if (kind === 'figma') return sha8(parseFigmaLink(src)?.fileKey ?? String(src));
  if (kind === 'dir') {
    const h = createHash('sha1');
    for (const f of walk(src).files) { h.update(f); h.update('\0'); h.update(readFileSync(join(src, f))); h.update('\0'); }
    return h.digest('hex').slice(0, 8);
  }
  return sha8(readFileSync(src));
}

export function expandSource(src, workDir) {
  const kind = detectKind(src);
  const isLink = /^[a-z][a-z0-9+.-]*:\/\//i.test(src);
  let id;
  try { id = sourceId(kind, src); } catch { id = sha8('unreadable:', String(src)); }
  const out = { id, kind, pages: [], themeFiles: [], docs: [], images: [], notes: [] };
  const scratch = join(resolve(workDir), id, 'src');
  const fromDir = (dir) => {
    const p = pickDirEntries(dir);
    out.pages = p.pages.map((f) => ({ label: f, path: join(dir, f) }));
    out.themeFiles = p.themeFiles.map((f) => join(dir, f));
    out.docs = p.docs.map((f) => join(dir, f));
    out.images = p.images.map((f) => join(dir, f));
    out.notes.push(...p.notes);
    if (!out.pages.length && !out.themeFiles.length && !out.docs.length && !out.images.length) {
      out.notes.push('nothing readable found in this source (no pages, theme files, docs or images)');
    }
  };
  if (kind === 'figma') return out;
  if (isLink) {
    out.notes.push(`cannot read ${src}: only Figma links are supported as links`);
    return out;
  }
  if (!existsSync(src)) {
    out.notes.push(`cannot read ${src}: not found`);
    return out;
  }
  const abs = resolve(src);
  if (kind === 'zip') {
    rmSync(scratch, { recursive: true, force: true });
    try {
      extractZip(abs, scratch);
    } catch (e) {
      out.notes.push(`cannot read ${src}: ${e.message}`);
      return out;
    }
    fromDir(scratch);
  } else if (kind === 'dir') {
    fromDir(abs);
  } else if (kind === 'html') {
    out.pages = [{ label: basename(abs), path: abs }];
  } else if (kind === 'txt-html') {
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(scratch, { recursive: true });
    splitHtmlTxt(readFileSync(abs, 'utf8')).forEach((p, i) => {
      const path = join(scratch, `page-${i + 1}.html`);
      writeFileSync(path, p.html);
      out.pages.push({ label: p.label, path });
    });
  } else if (kind === 'txt-css') {
    out.themeFiles = [abs];
  } else if (kind === 'doc') {
    out.docs = [abs];
  } else if (kind === 'image') {
    out.images = [abs];
  } else {
    out.notes.push(`cannot read this type yet: ${extname(src).toLowerCase() || '(no extension)'}; export it as HTML or a screenshot`);
  }
  return out;
}
