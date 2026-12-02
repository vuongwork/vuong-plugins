// Shared statistics schema of a UI sample (plan 9): what every reader (HTML, Figma, static CSS) counts and how it is stored.
//
//  - TOP_N = 16: rows kept per table.
//  - newCounts() -> Counts { textColor, fill, stroke, colorVar, font, type, tracking, radius, gap, pad, shadow, screenW
//    (each a Map<string, number>), nodes: 0, chars: 0 }.
//  - bump(counts, key, value, weight = 1): adds weight to counts[key][value]; empty / null values are skipped.
//  - normColor(c, opacity = 1) -> '#rrggbb[aa]' (lower case) | null. c: CSS colour string or Figma { r, g, b } in 0..1;
//    opacity multiplies the alpha; fully transparent or unreadable -> null.
//  - typeKey({ size, lineHeight, weight }) -> '14/20 600' ('normal' / 'AUTO' line height -> 'auto'; Figma style names such
//    as 'SemiBold' -> 600 via styleWeight; italic adds ' italic').
//  - padKey(t, r, b, l) / shadowKey({ x, y, blur, spread, color, inset }): the one key form of padding and of a shadow layer, used by every reader.
//  - toStats(counts, { source: 'measured' | 'static' }) -> { v: 1, source, nodes, chars, <key>: [[value, n], ...] },
//    sorted by n descending then value, TOP_N rows, empty tables left out.
//  - mergeStats(list) -> one Stats with the counts summed by value (several pages / screens), cut to TOP_N again.
import { parseColor, toHex } from './color.mjs';
import { styleWeight } from './figma-check.mjs';

export const TOP_N = 16;

const KEYS = ['textColor', 'fill', 'stroke', 'colorVar', 'font', 'type', 'tracking', 'radius', 'gap', 'pad', 'shadow', 'screenW'];

export function newCounts() {
  const c = { nodes: 0, chars: 0 };
  for (const k of KEYS) c[k] = new Map();
  return c;
}

export function bump(counts, key, value, weight = 1) {
  if (value === '' || value == null) return;
  const m = counts[key];
  m.set(value, (m.get(value) || 0) + weight);
}

export function normColor(c, opacity = 1) {
  let col;
  if (c && typeof c === 'object' && typeof c.r === 'number') col = { r: c.r, g: c.g, b: c.b, a: c.a ?? 1 };
  else {
    col = parseColor(c);
    if (!col || col.unparsed !== undefined) return null;
  }
  col.a = (col.a ?? 1) * opacity;
  if (!(col.a > 0)) return null;
  return toHex(col).toLowerCase();
}

// 14 -> '14', '13.3333px' -> '13.33', 'normal' -> 'auto'
const num = (v) => {
  if (v == null) return null;
  if (typeof v === 'string' && /^(normal|auto)$/i.test(v.trim())) return 'auto';
  const n = parseFloat(v);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : 'auto';
};

export function typeKey({ size, lineHeight, weight }) {
  let w = weight, italic = false;
  if (w == null || (typeof w === 'string' && !w.trim())) w = 400;
  else if (typeof w === 'string' && !/^\d+$/.test(w.trim())) {
    const [n, it] = styleWeight(w);
    if (n == null) w = w.trim(); // 'Book', 'Heavy': the style name stays in the key (it already says italic if it is)
    else { w = n; italic = it; }
  } else w = Number(w) || 400;
  return `${num(size)}/${num(lineHeight)} ${w}${italic ? ' italic' : ''}`;
}

// padKey(t, r, b, l) -> CSS shorthand of unit-less px values: '8' / '8 16' / '8 16 4' / '8 16 4 2'; all zero -> ''.
export function padKey(t, r, b, l) {
  const v = [t, r, b, l].map((x) => String(Math.round((parseFloat(x) || 0) * 100) / 100));
  if (v.every((x) => x === '0')) return '';
  if (v[1] === v[3]) { v.pop(); if (v[0] === v[2]) { v.pop(); if (v[0] === v[1]) v.pop(); } }
  return v.join(' ');
}

// shadowKey({ x, y, blur, spread, color, inset }) -> '0 4 8 0 #0000001a' ('inset ' first); one key per shadow layer.
// color: anything normColor reads; unreadable / transparent -> null (the layer is not counted).
export function shadowKey({ x, y, blur, spread, color, inset }) {
  const c = normColor(color);
  if (!c) return null;
  const n = (v) => String(Math.round((parseFloat(v) || 0) * 100) / 100);
  return `${inset ? 'inset ' : ''}${n(x)} ${n(y)} ${n(blur)} ${n(spread)} ${c}`;
}

const cut = (map) => [...map].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, TOP_N);

export function toStats(counts, { source }) {
  const s = { v: 1, source, nodes: counts.nodes, chars: counts.chars };
  for (const k of KEYS) {
    const rows = cut(counts[k]);
    if (rows.length) s[k] = rows;
  }
  return s;
}

export function mergeStats(list) {
  const c = newCounts();
  for (const s of list) {
    c.nodes += s.nodes || 0;
    c.chars += s.chars || 0;
    for (const k of KEYS) for (const [v, n] of s[k] || []) bump(c, k, v, n);
  }
  const sources = new Set(list.map((s) => s.source));
  return toStats(c, { source: sources.size === 1 ? [...sources][0] : 'measured' });
}
