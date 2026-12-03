// Primitive name ledger (0.11.1; spec 2026-12-02 shared-ds §13 "Sổ tên màu", decision I): a colour or shadow primitive
// name (primitive.color.cNN, primitive.shadow.sNN) once issued in a project keeps its number on every later run and
// version. Figma variables are found by name and updated when the value differs, so a name that moves to another value
// would recolour the built file.
// Pure apart from readLedger / writeLedger. Value-agnostic: callers pass value keys (tokens.mjs primKey); the shared-DS
// hub ledger (spec §5 names.json) can reuse it with its own keys.
//
// Ledger: { v: 1, color: { <value key>: n }, shadow: { <value key>: n }, next: { color, shadow }, width: { color?, shadow? } }
//  - n: the number of the name (c07 -> 7). A number is never given to another key, also after its value is gone.
//  - next: the next number to issue (always above every number issued).
//  - width: the zero padding of the names of that category, fixed at the first issue (max(2, digits of the count of
//    values issued then), as 0.11.0 named them) and never changed: names already issued keep their spelling; c100 after
//    c99 is written c100.
//
// emptyLedger() -> a ledger with nothing issued.
// issueNames(ledger, cat, keys, { by, at } = {}) -> { ledger (a new object; the input is not changed), numbers: [n per key], width }
//   keys in the order new numbers are given (0.11.0: uses descending, then value). A key in the ledger keeps its
//   number; a new key gets `next`. A key twice in `keys` gets a new number the second time (not recorded).
//   With `by` (the app code that issues) each key that gets a new number also gets meta[cat][key] = { by, at } (the
//   shared-DS hub ledger: who added a name and when; `at` is the caller's date text); a key already in the ledger keeps
//   its meta. Without `by` the ledger has no `meta` key (an app ledger stays byte-equal to 0.11.1).
// formatName(prefix, n, width) -> 'c07'
// seedLedger(entries) -> ledger from earlier names: entries = [{ cat, key, name }] (name 'c07'). Width = the shortest
//   digit count among the names of a category; next = the highest number + 1. Names that do not read as <prefix><digits>
//   and a key or number met twice (the first in entry order wins) are skipped.
// Optional meta: { color?: { <value key>: { by, at } }, shadow?: ... } (strings). A meta key without a number is an error.
// checkLedger(x, where) -> the ledger, or throws an Error naming `where` and the fault.
// ledgerJson(ledger) -> deterministic text (keys of each category by number, `meta` last and only
//   when present, trailing newline).
// readLedger(path) -> ledger | null (no file); throws on a bad file. writeLedger(path, ledger) -> true when written
//   (a file whose bytes would not change is left alone).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export const LEDGER_CATS = ['color', 'shadow'];
const PREFIX = { color: 'c', shadow: 's' };
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isNum = (n) => Number.isInteger(n) && n >= 1;

export function emptyLedger() {
  return { v: 1, color: {}, shadow: {}, next: { color: 1, shadow: 1 }, width: {} };
}

const cloneMeta = (m) => Object.fromEntries(LEDGER_CATS.filter((c) => m[c]).map((c) =>
  [c, Object.fromEntries(Object.entries(m[c]).map(([k, v]) => [k, { ...v }]))]));
const clone = (l) => ({ v: 1, ...Object.fromEntries(LEDGER_CATS.map((c) => [c, { ...(l[c] || {}) }])),
  next: { ...(l.next || {}) }, width: { ...(l.width || {}) }, ...(l.meta ? { meta: cloneMeta(l.meta) } : {}) });

export const formatName = (prefix, n, width) => `${prefix}${String(n).padStart(width, '0')}`;

export function issueNames(ledger, cat, keys, { by, at } = {}) {
  const l = clone(ledger || emptyLedger());
  const book = l[cat] || (l[cat] = {});
  if (l.width[cat] === undefined && keys.length) l.width[cat] = Math.max(2, String(keys.length).length);
  let next = Math.max(l.next[cat] || 1, 1 + Math.max(0, ...Object.values(book)));
  const used = new Set(), numbers = [];
  for (const k of keys) {
    let n = book[k];
    if (n === undefined || used.has(n)) {
      n = next++;
      if (book[k] === undefined) {
        book[k] = n;
        if (by !== undefined) {
          const m = l.meta || (l.meta = {});
          (m[cat] || (m[cat] = {}))[k] = { by, at };
        }
      }
    }
    used.add(n); numbers.push(n);
  }
  l.next[cat] = next;
  return { ledger: l, numbers, width: l.width[cat] ?? 2 };
}

export function seedLedger(entries) {
  const l = emptyLedger();
  for (const cat of LEDGER_CATS) {
    const re = new RegExp(`^${PREFIX[cat]}(\\d+)$`);
    const nums = new Set();
    let width = Infinity;
    for (const e of entries || []) {
      if (e.cat !== cat || typeof e.key !== 'string') continue;
      const m = re.exec(String(e.name));
      if (!m) continue;
      const n = Number(m[1]);
      if (!isNum(n) || nums.has(n) || l[cat][e.key] !== undefined) continue;
      l[cat][e.key] = n; nums.add(n);
      width = Math.min(width, m[1].length);
    }
    if (nums.size) { l.next[cat] = Math.max(...nums) + 1; l.width[cat] = width; }
  }
  return l;
}

export function checkLedger(x, where = 'names ledger') {
  const bad = (m) => { throw new Error(`${where}: ${m}`); };
  if (!isObj(x)) bad('the top level must be an object');
  if (x.v !== 1) bad(`unknown version ${JSON.stringify(x.v)} (expected 1)`);
  for (const k of ['next', 'width']) if (x[k] !== undefined && !isObj(x[k])) bad(`"${k}" must be an object`);
  for (const cat of LEDGER_CATS) {
    const book = x[cat] ?? {};
    if (!isObj(book)) bad(`"${cat}" must be an object of { value key: number }`);
    const seen = new Map();
    for (const [k, n] of Object.entries(book)) {
      if (!isNum(n)) bad(`${cat} "${k}": the number must be a whole number >= 1`);
      if (seen.has(n)) bad(`${cat}: number ${n} is given to both "${seen.get(n)}" and "${k}"`);
      seen.set(n, k);
    }
    const next = x.next && x.next[cat], width = x.width && x.width[cat];
    if (next !== undefined && (!isNum(next) || next <= Math.max(0, ...seen.keys()))) bad(`next.${cat} must be above every ${cat} number`);
    if (width !== undefined && (!isNum(width) || width > 9)) bad(`width.${cat} must be a whole number from 1 to 9`);
  }
  if (x.meta !== undefined) {
    if (!isObj(x.meta)) bad('"meta" must be an object');
    for (const cat of LEDGER_CATS) {
      const m = x.meta[cat] ?? {};
      if (!isObj(m)) bad(`meta.${cat} must be an object of { value key: { by, at } }`);
      for (const [k, v] of Object.entries(m)) {
        if (!isObj(x[cat] ?? {}) || (x[cat] ?? {})[k] === undefined) bad(`meta.${cat} "${k}" has no number in ${cat}`);
        if (!isObj(v) || typeof v.by !== 'string' || typeof v.at !== 'string') bad(`meta.${cat} "${k}" must be { by: string, at: string }`);
      }
    }
  }
  return clone(x);
}

export function ledgerJson(ledger) {
  const l = clone(ledger);
  const out = { v: 1 };
  for (const cat of LEDGER_CATS) out[cat] = Object.fromEntries(Object.entries(l[cat]).sort((a, b) => a[1] - b[1]));
  out.next = Object.fromEntries(LEDGER_CATS.filter((c) => l.next[c] !== undefined).map((c) => [c, l.next[c]]));
  out.width = Object.fromEntries(LEDGER_CATS.filter((c) => l.width[c] !== undefined).map((c) => [c, l.width[c]]));
  if (l.meta) {
    const meta = {};
    for (const cat of LEDGER_CATS) {
      const keys = Object.keys(l.meta[cat] || {}).sort((a, b) => (l[cat][a] ?? 0) - (l[cat][b] ?? 0));
      if (keys.length) meta[cat] = Object.fromEntries(keys.map((k) => [k, l.meta[cat][k]]));
    }
    if (Object.keys(meta).length) out.meta = meta;
  }
  return `${JSON.stringify(out, null, 1)}\n`;
}

export function readLedger(path) {
  if (!path || !existsSync(path)) return null;
  let j;
  try { j = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new Error(`names ledger ${path}: not valid JSON (${e.message})`); }
  return checkLedger(j, `names ledger ${path}`);
}

export function writeLedger(path, ledger) {
  const text = ledgerJson(ledger);
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return false;
  writeFileSync(path, text);
  return true;
}
