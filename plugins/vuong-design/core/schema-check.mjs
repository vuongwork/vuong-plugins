// Tiny JSON Schema checker (no dependencies): only the part the vuong-design schemas use.
// Keywords: type (name or list; integer), properties, required, items, enum, const, pattern, minimum, minLength,
// minItems, additionalProperties:false, $ref (internal '#/...'), oneOf, if/then/else. Anything else is ignored.
// checkSchema(schema, data) -> string[] ('$.screens[0].code: message'); [] = valid.
// loadSchema(name, version = 1): reads schemas/<name>.v<version>.schema.json from the repo root (marketplace), else from
// the copy shipped inside the plugin (an installed plugin has no repo root). A test keeps the two copies identical.
import { readFileSync, existsSync } from 'node:fs';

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

function resolve(root, ref) {
  if (!ref.startsWith('#')) throw new Error(`$ref "${ref}": only internal refs are supported`);
  let cur = root;
  for (const part of ref.slice(1).split('/').filter(Boolean)) {
    cur = cur?.[part.replace(/~1/g, '/').replace(/~0/g, '~')];
    if (cur === undefined) throw new Error(`$ref "${ref}" does not resolve`);
  }
  return cur;
}

const KNOWN = new Set(['$schema', '$id', '$comment', '$defs', 'title', 'description', 'type', 'properties', 'required', 'items', 'enum', 'const',
  'pattern', 'minimum', 'minLength', 'minItems', 'additionalProperties', '$ref', 'oneOf', 'if', 'then', 'else']);
const has = (o, k) => Object.hasOwn(o, k);

function walk(root, s, v, path, out) {
  if (s === true || s === undefined) return;
  if (s === false) { out.push(`${path}: not allowed`); return; }
  for (const k of Object.keys(s)) if (!KNOWN.has(k)) throw new Error(`unsupported schema keyword "${k}" at ${path}`);
  if ('additionalProperties' in s && s.additionalProperties !== false) throw new Error(`unsupported additionalProperties (only false) at ${path}`);
  if (s.$ref) walk(root, resolve(root, s.$ref), v, path, out);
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

export function loadSchema(name, version = 1) {
  if (!/^[a-z][a-z-]*$/.test(String(name)) || !Number.isInteger(version) || version < 1) throw new Error(`bad schema name or version: ${name} ${version}`);
  const file = `${name}.v${version}.schema.json`;
  for (const dir of ['../../../schemas/', '../schemas/']) {
    const u = new URL(dir + file, import.meta.url);
    if (existsSync(u)) return JSON.parse(readFileSync(u, 'utf8'));
  }
  throw new Error(`schema ${file} not found`);
}
