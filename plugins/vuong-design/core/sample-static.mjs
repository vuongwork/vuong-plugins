// Reads the theme files of a code sample (no runnable HTML) as plain text into the shared stats schema of
// core/sample-stats.mjs (plan 9, spec: static source). Nothing is imported, required or evaluated; every scan is linear.
//
//  - readStaticTheme(files, baseDir) -> Stats (source 'static') | null. files: paths relative to baseDir (or absolute).
//    null when the list is empty or no file gave any value. Unreadable files and other extensions are skipped.
//  - .css / .scss / .sass / .less / .styl (also .txt and extension-less: pasted CSS), read declaration by declaration (weight 1 per occurrence):
//      colour literals (#hex, rgb(), hsl() ...) -> fill; a custom property / $var / @var holding a colour also
//      -> colorVar (its name); font-family -> font (first family; icon fonts and generic families skipped);
//      font-size (+ line-height, font-weight) of one block -> type; border-radius -> radius (each distinct value);
//      gap / row-gap / column-gap -> gap (each value); padding -> pad ('8 16'); letter-spacing -> tracking;
//      box-shadow -> shadow (text as written).
//  - .js / .cjs / .mjs / .ts / .json (tailwind config, theme file): 'name': '<colour>' pairs -> fill + colorVar;
//    fontFamily -> font; fontSize entries -> type; borderRadius -> radius; spacing -> gap.
//  Units follow the other readers: px tables hold unit-less numbers as strings ('9999', '8 16'), % stays ('50%'),
//  rem / em count 16 px, any other unit (vw, calc(), var() ...) is skipped.
import { readFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import { newCounts, bump, normColor, typeKey, toStats } from './sample-stats.mjs';
import { firstFamily, isIconFont } from './font-map.mjs';

const CSS_EXT = new Set(['.css', '.scss', '.sass', '.less', '.styl']);
const JS_EXT = new Set(['.js', '.cjs', '.mjs', '.ts', '.cts', '.mts', '.json']);
const VALUE_MAX = 2000;
const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-[a-z-]+|-apple-system|blinkmacsystemfont|inherit|initial|unset|revert)$/i;

const round = (n) => String(Math.round(n * 100) / 100);

// '8px' -> 8, '0.5rem' -> 8, '0' -> 0, anything else -> null
function px(tok) {
  const m = /^(-?\d*\.?\d+)(px|rem|em)?$/i.exec(tok);
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!m[2]) return n === 0 ? 0 : null;
  return m[2].toLowerCase() === 'px' ? n : n * 16;
}

const tokens = (v) => v.split(/[\s/,]+/).filter(Boolean).slice(0, 16);

function stripComments(text, lineComments) {
  let out = '', i = 0;
  for (;;) {
    const a = text.indexOf('/*', i);
    if (a < 0) { out += text.slice(i); break; }
    out += text.slice(i, a) + ' ';
    const b = text.indexOf('*/', a + 2);
    if (b < 0) break;
    i = b + 2;
  }
  return lineComments ? out.replace(/(?<![:\w"'(])\/\/[^\n]*/g, '') : out;
}

function addColours(c, value) {
  const v = value.replace(/url\([^)]{0,2000}\)/gi, ' ');
  let found = 0;
  for (const m of v.matchAll(/#[0-9a-fA-F]+/g)) {
    const next = v[m.index + m[0].length];
    if (![4, 5, 7, 9].includes(m[0].length) || (next && /[\w-]/.test(next))) continue;
    const hex = normColor(m[0]);
    if (hex) { bump(c, 'fill', hex); found++; }
  }
  for (const m of v.matchAll(/(?:rgba?|hsla?)\([^()]{0,120}\)/gi)) {
    const col = normColor(m[0]);
    if (col) { bump(c, 'fill', col); found++; }
  }
  return found;
}

function addFont(c, list) {
  const f = firstFamily(list);
  if (!f || /[()]/.test(f) || GENERIC.test(f) || isIconFont(f)) return;
  bump(c, 'font', f);
}

function addRadius(c, value) {
  const seen = new Set();
  for (const t of tokens(value)) {
    if (/^\d*\.?\d+%$/.test(t)) { if (parseFloat(t) > 0) seen.add(round(parseFloat(t)) + '%'); continue; }
    const n = px(t);
    if (n > 0) seen.add(round(n));
  }
  for (const r of seen) bump(c, 'radius', r);
}

function lineHeightPx(v, size) {
  if (/^normal$/i.test(v)) return 'normal';
  const n = px(v);
  if (n != null) return n;
  if (/^\d*\.?\d+$/.test(v) && size != null) return parseFloat(v) * size;
  if (/^\d*\.?\d+%$/.test(v) && size != null) return (parseFloat(v) / 100) * size;
  return 'normal';
}

function weightOf(v) {
  if (v == null) return 400;
  const t = String(v).trim().toLowerCase();
  if (/^\d{3,4}$/.test(t)) return Number(t);
  if (t === 'bold') return 700;
  return 400;
}

function readCss(c, raw, ext) {
  const text = stripComments(raw, ext === '.scss' || ext === '.less' || ext === '.sass' || ext === '.styl');
  let blk = {};
  const flush = () => {
    if (blk.size != null) {
      bump(c, 'type', typeKey({ size: blk.size, lineHeight: lineHeightPx(blk.lh ?? 'normal', blk.size), weight: weightOf(blk.weight) }));
    }
    blk = {};
  };
  const re = /[;{}]/g;
  let last = 0, m;
  const handle = (seg) => {
    const colon = seg.slice(0, 80).indexOf(':');
    if (colon < 0) return;
    const prop = seg.slice(0, colon).trim().toLowerCase();
    if (!/^[-\w$@]{1,64}$/.test(prop)) return;
    const value = seg.slice(colon + 1, colon + 1 + VALUE_MAX).replace(/!\s*important/i, '').trim();
    if (!value) return;
    const colours = addColours(c, value);
    if (colours && /^(--|[$@])/.test(prop)) bump(c, 'colorVar', prop);
    if (prop === 'font-family') addFont(c, value);
    else if (prop === 'font-size') { const n = px(value); if (n > 0) blk.size = n; }
    else if (prop === 'line-height') blk.lh = value;
    else if (prop === 'font-weight') blk.weight = value;
    else if (prop === 'border-radius') addRadius(c, value);
    else if (prop === 'gap' || prop === 'row-gap' || prop === 'column-gap') {
      for (const t of tokens(value)) { const n = px(t); if (n > 0) bump(c, 'gap', round(n)); }
    } else if (prop === 'padding') {
      const t = tokens(value).map(px);
      if (t.length && t.every((n) => n != null) && t.some((n) => n > 0)) bump(c, 'pad', t.map(round).join(' '));
    } else if (prop === 'letter-spacing') {
      const n = px(value);
      if (n) bump(c, 'tracking', round(n));
    } else if (prop === 'box-shadow') {
      if (!/^none$/i.test(value)) bump(c, 'shadow', value.replace(/\s+/g, ' '));
    }
  };
  while ((m = re.exec(text))) {
    if (m[0] === ';') handle(text.slice(last, m.index));
    else {
      if (m[0] === '}') handle(text.slice(last, m.index));
      flush();
    }
    last = m.index + 1;
  }
  handle(text.slice(last));
  flush();
}

// Text of the {...} block that follows each `key` (depth counted, at most BLOCK_MAX chars; the search resumes after it).
const BLOCK_MAX = 20000;
function blocks(text, key) {
  const out = [];
  let i = 0;
  for (;;) {
    const at = text.indexOf(key, i);
    if (at < 0) break;
    const from = at + key.length;
    const open = text.slice(from, from + 40).indexOf('{');
    if (open < 0) { i = from; continue; }
    const start = from + open;
    const stop = Math.min(text.length, start + BLOCK_MAX);
    let depth = 0, j = start;
    for (; j < stop; j++) {
      const ch = text[j];
      if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) { j++; break; }
    }
    out.push(text.slice(start, j));
    i = Math.max(j, from);
  }
  return out;
}

function readTheme(c, raw) {
  const text = stripComments(raw, true);
  for (const m of text.matchAll(/(['"]?)([\w-]{1,64})\1\s*:\s*(['"`])(#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?)\([^()'"`]{0,120}\))\3/g)) {
    const hex = normColor(m[4]);
    if (!hex) continue;
    bump(c, 'fill', hex);
    bump(c, 'colorVar', m[2]);
  }
  for (const b of blocks(text, 'fontFamily')) {
    for (const m of b.matchAll(/:\s*\[?\s*(['"`])([^'"`]{1,200})\1/g)) addFont(c, m[2]);
  }
  for (const b of blocks(text, 'fontSize')) {
    for (const m of b.matchAll(/\[\s*(['"`])([^'"`]{1,20})\1\s*(?:,\s*(?:(['"`])([^'"`]{1,20})\3|\{([^{}]{0,200})\}))?\s*\]|:\s*(['"`])(\d[^'"`]{0,10})\6/g)) {
      const size = px((m[2] || m[7]).trim());
      if (!(size > 0)) continue;
      let lh = m[4], weight;
      if (m[5]) {
        lh = (/lineHeight\s*:\s*['"`]?([^'"`,\s}]+)/.exec(m[5]) || [])[1];
        weight = (/fontWeight\s*:\s*['"`]?([^'"`,\s}]+)/.exec(m[5]) || [])[1];
      }
      bump(c, 'type', typeKey({ size, lineHeight: lineHeightPx(lh ? lh.trim() : 'normal', size), weight: weightOf(weight) }));
    }
  }
  for (const b of blocks(text, 'borderRadius')) {
    for (const m of b.matchAll(/:\s*(['"`])([^'"`]{1,20})\1/g)) addRadius(c, m[2]);
  }
  for (const b of blocks(text, 'spacing')) {
    for (const m of b.matchAll(/:\s*(['"`])([^'"`]{1,20})\1/g)) {
      const n = px(m[2].trim());
      if (n > 0) bump(c, 'gap', round(n));
    }
  }
}

export function readStaticTheme(files, baseDir = '.') {
  const c = newCounts();
  for (const f of files || []) {
    const ext = extname(f).toLowerCase();
    // .txt and extension-less files reach here as pasted CSS (sample-sources 'txt-css'): read as CSS text
    const asCss = CSS_EXT.has(ext) || ext === '.txt' || ext === '';
    if (!asCss && !JS_EXT.has(ext)) continue;
    let raw;
    try { raw = readFileSync(resolve(baseDir, f), 'utf8'); } catch { continue; }
    if (asCss) readCss(c, raw, ext); else readTheme(c, raw);
  }
  const s = toStats(c, { source: 'static' });
  return Object.keys(s).some((k) => Array.isArray(s[k])) ? s : null;
}
