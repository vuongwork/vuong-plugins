// GENERATED from shared/contracts/schema-check.mjs by tools/sync-shared.py. Do not edit this copy: edit shared/contracts/schema-check.mjs, then run that script.
// Tiny JSON Schema checker (no dependencies) for the contract schemas of docs/contracts.md.
// Keywords: type (name or list; integer), properties, required, items, enum, const, pattern, minimum, minLength,
// minItems, additionalProperties:false, $ref, oneOf, if/then/else. Any other keyword throws, so a schema cannot use a
// rule this checker would silently skip.
// $ref: internal ('#/$defs/x') or to another schema file of the same folder ('ids.v1.schema.json#/$defs/REQ').
// checkSchema(schema, data) -> string[] ('$.reqs[0].id: message'); [] = valid.
// loadSchema(file): reads the schema next to this script (the copy inside a plugin), else from <repo>/schemas/.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const DIRS = [HERE, join(HERE, '..', '..', 'schemas')];
const cache = new Map();

export function loadSchema(file) {
  if (!/^[a-z][a-z0-9-]*\.v[0-9]+\.schema\.json$/.test(String(file))) throw new Error(`bad schema file name: ${file}`);
  if (cache.has(file)) return cache.get(file);
  for (const d of DIRS) {
    const p = join(d, file);
    if (existsSync(p)) { const s = JSON.parse(readFileSync(p, 'utf8')); cache.set(file, s); return s; }
  }
  throw new Error(`schema ${file} not found (looked in ${DIRS.join(', ')})`);
}

const typeOk = (t, v) => {
  switch (t) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'integer': return Number.isInteger(v);
    case 'boolean': return typeof v === 'boolean';
    case 'null': return v === null;
    case 'array': return Array.isArray(v);
    case 'object': return v !== null && typeof v === 'object' && !Array.isArray(v);
    default: return false;
  }
};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const show = (v) => { const s = JSON.stringify(v); return s === undefined ? 'undefined' : s.length > 40 ? s.slice(0, 37) + '...' : s; };
const has = (o, k) => Object.hasOwn(o, k);

function resolve(root, ref) {
  const [file, frag = ''] = ref.split('#');
  let base = root;
  if (file) base = loadSchema(file);
  let cur = base;
  for (const part of frag.split('/').filter(Boolean)) {
    cur = cur?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    if (cur === undefined) throw new Error(`$ref "${ref}" does not resolve`);
  }
  return [base, cur];
}

const KNOWN = new Set(['$schema', '$id', '$comment', '$defs', 'title', 'description', 'type', 'properties', 'required', 'items',
  'enum', 'const', 'pattern', 'minimum', 'minLength', 'minItems', 'additionalProperties', '$ref', 'oneOf', 'if', 'then', 'else']);

function walk(root, s, v, path, out) {
  if (s === true || s === undefined) return;
  if (s === false) { out.push(`${path}: not allowed`); return; }
  for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(`unsupported schema keyword "${k}" at ${path}`);
  if ('additionalProperties' in s && s.additionalProperties !== false) throw new Error(`unsupported additionalProperties (only false) at ${path}`);
  if (s.$ref) { const [r, sub] = resolve(root, s.$ref); walk(r, sub, v, path, out); }
  if (s.type !== undefined) {
    const ts = Array.isArray(s.type) ? s.type : [s.type];
    if (!ts.some((t) => typeOk(t, v))) { out.push(`${path}: expected ${ts.join('|')}, got ${v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v}`); return; }
  }
  if (s.enum && !s.enum.some((e) => same(e, v))) out.push(`${path}: ${show(v)} is not in enum ${show(s.enum)}`);
  if ('const' in s && !same(s.const, v)) out.push(`${path}: must be const ${show(s.const)}, got ${show(v)}`);
  if (typeof v === 'string') {
    if (s.pattern && !new RegExp(s.pattern).test(v)) out.push(`${path}: ${show(v)} does not match pattern ${s.pattern}`);
    if (s.minLength !== undefined && v.length < s.minLength) out.push(`${path}: shorter than ${s.minLength}`);
  }
  if (typeof v === 'number' && s.minimum !== undefined && v < s.minimum) out.push(`${path}: ${v} is below minimum ${s.minimum}`);
  if (Array.isArray(v)) {
    if (s.minItems !== undefined && v.length < s.minItems) out.push(`${path}: fewer than ${s.minItems} items`);
    if (s.items) v.forEach((x, i) => walk(root, s.items, x, `${path}[${i}]`, out));
  }
  if (typeOk('object', v)) {
    for (const k of s.required || []) if (!has(v, k)) out.push(`${path}: missing required "${k}"`);
    const props = s.properties || {};
    for (const k of Object.keys(props)) if (has(v, k)) walk(root, props[k], v[k], `${path}.${k}`, out);
    if (s.additionalProperties === false) for (const k of Object.keys(v)) if (!has(props, k)) out.push(`${path}.${k}: unknown property`);
  }
  if (s.oneOf) {
    const n = s.oneOf.filter((sub) => { const o = []; walk(root, sub, v, path, o); return o.length === 0; }).length;
    if (n !== 1) out.push(`${path}: must match exactly one of oneOf, matched ${n}`);
  }
  if (s.if) {
    const o = [];
    walk(root, s.if, v, path, o);
    if (o.length === 0) { if (s.then) walk(root, s.then, v, path, out); }
    else if (s.else) walk(root, s.else, v, path, out);
  }
}

export function checkSchema(schema, data) {
  const out = [];
  walk(schema, schema, data, '$', out);
  return out;
}
