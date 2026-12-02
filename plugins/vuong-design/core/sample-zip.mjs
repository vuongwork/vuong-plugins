// Safe zip reader for UI samples (plan 9): lists and unpacks a .zip without trusting its contents. No npm, node:zlib only.
//
//  - ZIP_LIMITS = { maxFiles: 2000, maxBytes: 200 * 1024 * 1024 }: caps on file count and total unpacked bytes.
//  - listZip(buf) -> [{ name, size, method, offset, isDir }]: reads the end-of-central-directory record and the central
//    directory. Methods 0 (store) and 8 (deflate) only; any other method, encryption or zip64 throws an Error naming the
//    entry. Names are UTF-8 when general-purpose bit 11 is set, CP437 otherwise; '\' is read as '/'. offset is the
//    local header offset.
//  - extractZip(zipPath, destDir, limits = ZIP_LIMITS) -> string[]: relative paths written (directories not listed).
//    Every entry is checked and every file inflated in memory BEFORE anything is written, so a refused zip leaves
//    destDir untouched. An absolute name, a drive letter, a '..' segment, or a symlink (unix mode 0o120000) throws
//    Error('zip entry not allowed: <name>'); more files or bytes than the limits (declared or really inflated) throws
//    Error('zip too large: ...'). __MACOSX/ entries and .DS_Store files are skipped (after the name check).
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep, posix } from 'node:path';
import { inflateRawSync } from 'node:zlib';

export const ZIP_LIMITS = { maxFiles: 2000, maxBytes: 200 * 1024 * 1024 };

const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

function decodeName(bytes, utf8) {
  if (utf8) return bytes.toString('utf8');
  let s = '';
  for (const b of bytes) s += b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80];
  return s;
}

function readEntries(buf) {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('zip: end of central directory not found');
  const count = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  let p = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdSize === 0xffffffff || p === 0xffffffff) throw new Error('zip: zip64 is not supported');
  const out = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('zip: bad central directory');
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const attr = buf.readUInt32LE(p + 38);
    const offset = buf.readUInt32LE(p + 42);
    if (p + 46 + nameLen > buf.length) throw new Error('zip: bad central directory');
    const name = decodeName(buf.subarray(p + 46, p + 46 + nameLen), (flags & 0x800) !== 0).replace(/\\/g, '/');
    if (flags & 1) throw new Error(`zip entry encrypted: ${name}`);
    if (method !== 0 && method !== 8) throw new Error(`zip entry uses unsupported method ${method}: ${name}`);
    out.push({ name, size, method, offset, isDir: name.endsWith('/'), csize, mode: attr >>> 16 });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

export function listZip(buf) {
  return readEntries(buf).map(({ name, size, method, offset, isDir }) => ({ name, size, method, offset, isDir }));
}

function checkName(name) {
  const bad = () => new Error(`zip entry not allowed: ${name}`);
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.includes('\0')) throw bad();
  if (name.split('/').includes('..')) throw bad();
  if (posix.normalize(name).split('/').includes('..')) throw bad();
}

export function extractZip(zipPath, destDir, limits = ZIP_LIMITS) {
  const buf = readFileSync(zipPath);
  const entries = readEntries(buf);
  for (const e of entries) {
    checkName(e.name);
    if ((e.mode & 0o170000) === 0o120000) throw new Error(`zip entry not allowed: ${e.name}`);
  }
  const files = entries.filter((e) => !e.isDir && !e.name.startsWith('__MACOSX/') && !/(^|\/)\.DS_Store$/.test(e.name));
  if (files.length > limits.maxFiles) throw new Error(`zip too large: ${files.length} files (max ${limits.maxFiles})`);
  const declared = files.reduce((s, e) => s + e.size, 0);
  if (declared > limits.maxBytes) throw new Error(`zip too large: ${declared} bytes (max ${limits.maxBytes})`);

  const base = resolve(destDir);
  const staged = [];
  const seen = new Set();
  for (const e of files) {
    const o = e.offset;
    if (o + 30 > buf.length || buf.readUInt32LE(o) !== 0x04034b50) throw new Error(`zip: bad local header: ${e.name}`);
    const start = o + 30 + buf.readUInt16LE(o + 26) + buf.readUInt16LE(o + 28);
    const body = buf.subarray(start, start + e.csize);
    let data = body;
    if (e.method === 8) {
      try {
        data = inflateRawSync(body, { maxOutputLength: Math.max(1, e.size) });
      } catch (err) {
        throw new Error(`zip too large or corrupt entry: ${e.name} (${err.code || err.message})`);
      }
    }
    if (data.length !== e.size) throw new Error(`zip: size mismatch: ${e.name}`);
    const rel = posix.normalize(e.name);
    const abs = resolve(base, ...rel.split('/'));
    if (abs !== base && !abs.startsWith(base + sep)) throw new Error(`zip entry not allowed: ${e.name}`);
    if (rel === '.' || seen.has(rel)) throw new Error(`zip entry not allowed: ${e.name}`);
    seen.add(rel);
    staged.push({ rel, abs, data, name: e.name });
  }
  // A file that is also a directory of another entry would fail halfway through writing.
  for (const s of staged) {
    for (let i = s.rel.indexOf('/'); i >= 0; i = s.rel.indexOf('/', i + 1)) {
      if (seen.has(s.rel.slice(0, i))) throw new Error(`zip entry not allowed: ${s.name}`);
    }
  }
  for (const s of staged) {
    mkdirSync(dirname(s.abs), { recursive: true });
    writeFileSync(s.abs, s.data);
  }
  return staged.map((s) => s.rel);
}
