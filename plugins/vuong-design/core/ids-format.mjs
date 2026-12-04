// ID format helpers (plan 6, Task 1): how a design node ID is spelled. Pure functions, no file access.
//
//  - ID_RE: every ID matches ^[A-Za-z][A-Za-z0-9-]*$.
//  - screenCode(raw) -> screen code: chars outside [A-Za-z0-9-] become '-', repeats collapse, edge '-' trimmed, a leading
//    digit gets prefix 'S' ('01' -> 'S01'). Empty result throws IdError.
//  - sectionCode(hint, taken) -> 2 upper-case letters from the hint (first two letters; if taken, first letter + a later
//    letter), else 'P<n>' with the smallest free n. Does not change `taken`; the caller adds the result.
//  - formatId({ screen, section, n, layout }) -> '<screen>-<section>-<nn>' (3 digits above 99), '-L<nn>' for layout nodes.
//  - componentId(name, taken) -> 'C-<name>' (part before the first '/', sanitised like screenCode, case kept);
//    if taken, 'C-<name>-2', '-3', ... The caller passes every ID already issued (component nodes included: 'col-12'
//    must not become C-col-12, the 12th node of C-col).
//  - contractPrefixes(schema) -> the contract ID prefixes of ids.v1 (keys of $defs whose pattern starts '^<KEY>-'; SCRField
//    and anyId are not prefixes). The caller loads the schema (file access stays outside this module).
//  - contractPrefixOf(code, prefixes) -> the prefix the code starts with ('<PREFIX>-', any case), else null.
export const ID_RE = /^[A-Za-z][A-Za-z0-9-]*$/;

export class IdError extends Error {}

const clean = (s) => String(s ?? '').replace(/[^A-Za-z0-9-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');

export function screenCode(raw) {
  const c = clean(raw);
  if (!c) throw new IdError(`screen code '${raw}' has no letter or digit`);
  return /^[0-9]/.test(c) ? 'S' + c : c;
}

export function sectionCode(hint, taken) {
  const L = String(hint ?? '').replace(/[^A-Za-z]/g, '').toUpperCase();
  if (L.length >= 2) {
    if (!taken.has(L.slice(0, 2))) return L.slice(0, 2);
    for (let i = 2; i < L.length; i++) if (!taken.has(L[0] + L[i])) return L[0] + L[i];
  }
  let n = 1;
  while (taken.has('P' + n)) n++;
  return 'P' + n;
}

export function formatId({ screen, section, n, layout = false }) {
  return `${screen}-${section}-${layout ? 'L' : ''}${String(n).padStart(2, '0')}`;
}

export function componentId(name, taken) {
  const c = clean(String(name ?? '').split('/')[0]);
  if (!c) throw new IdError(`component name '${name}' has no letter or digit`);
  const base = 'C-' + c;
  let id = base;
  for (let k = 2; taken.has(id); k++) id = `${base}-${k}`;
  return id;
}

export function contractPrefixes(schema) {
  return Object.entries(schema?.$defs || {}).filter(([k, v]) => typeof v?.pattern === 'string' && v.pattern.startsWith(`^${k}-`)).map(([k]) => k);
}

export function contractPrefixOf(code, prefixes) {
  const up = String(code).toUpperCase();
  return prefixes.find((p) => up.startsWith(p + '-')) ?? null;
}
