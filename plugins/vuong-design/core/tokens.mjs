// Design tokens (plan 2, Task 7): W3C DTCG (2025.10) tokens, a CSS custom-property layer and a use -> token map,
// from an inventory and the normalisation entries. Pure and deterministic: same inventory + entries + names -> the
// same bytes (no clock; every list is sorted; the order of uses and screens does not matter).
//
// cssVarName(path) -> the CSS variable name of a token path (the rule of the css layer; token-vars.mjs uses it too)
// buildTokens(inv, entries = [], names = {}, { ledger = null } = {}) -> { tokens, css, map, warnings, ledger }
//  - ledger (names-ledger.mjs, 0.11.1): the primitive colour / shadow names issued earlier in the project. A value in it
//    keeps its number; new values get the next numbers, in the order below; the returned ledger adds them. null = none
//    (every value new: the names 0.11.0 gave). Ledger keys: primKey(cat, value). ledgerFromTokens(tokens, names) seeds a
//    ledger from an earlier tokens.json (renames of `names` followed back to their cNN / sNN name).
//  - Values are the values AFTER normalisation: a use covered by an entry with status 'auto' or 'answered' takes the
//    entry's `to` (type entries: fontSize -> size, lineHeight -> lineHeight; plan 14 hub entries also fontFamily -> family,
//    fontWeight -> weight, letterSpacing -> letterSpacing, fontStyle -> style, textTransform -> transform); 'ask'
//    entries keep `from`. Uses with no
//    value (inventory `unparsed`, space-between gaps) and geometry noise (inventory `noise`, R67: space / size / radius
//    under 0.5 px) get no token and no map entry.
//  - tokens = { primitive, role, component: {} } (groups are plain objects; a token has $type, $value, $description
//    and $extensions['vuong-design'] = { uses, nodes, screens, ... }).
//    primitive: color.cNN (new numbers by uses, descending, then hex; an issued name keeps its number: ledger above;
//      color and shadow primitives are listed in number order), space.N, size.N (FIXED frame / image sizes and icon
//      width / height), radius.N, border.N (stroke widths), shadow.sNN, opacity.N (percent), font.family.<name>,
//      font.size.N (text and glyph-icon sizes), font.weight.N, font.lineHeight.N (px), font.letterSpacing.N (px),
//      typography.t<size>-<weight> (composite). R70: every pill radius (inventory `pill`) goes to one primitive
//      radius.full ($value 9999 px, $extensions note 'pill: ≥ half the smaller side'), whatever its authored value. N = the px number, '.' written '_' and '-' written 'm' (11.5 -> 11_5).
//      Name collisions (two families or typography styles with the same name) get -2, -3 ... in sorted order (uses
//      descending, then value).
//      $type: color ($value { colorSpace: 'srgb', components, alpha?, hex }), dimension ({ value, unit: 'px' }),
//      fontFamily, fontWeight, number (opacity), shadow (parsed CSS box-shadow: { color, offsetX, offsetY, blur,
//      spread, inset? }, an array for several layers), typography ({ fontFamily, fontSize, fontWeight,
//      letterSpacing: aliases, lineHeight: number = line height / font size; px line height, font style and text
//      transform in $extensions}). A box-shadow that does not parse (a unit other than px, no colour, a colour that
//      does not parse) has no $type, keeps the CSS in $value and in $extensions raw, and is listed in warnings
//      (SHADOW_UNPARSED); DTCG tools will skip it.
//    role: one token per role key (inventory role) with at least 2 uses or a CSS variable among its uses, aliasing
//      the primitive of the role's majority value ("{primitive.color.c01}"; uses carrying the variable decide the
//      majority when there is one). Name: the CSS variable without '--' (sanitised to [A-Za-z0-9_-]); otherwise
//      `<element>-<prop>` from the role's element signature (classes joined by '-', at most 2; an element with no
//      class is named <parent element>-<tag>; sides and corners collapse: padding, border-width, border-color,
//      radius). Role keys with the same name and the same primitive share one token; other collisions get -2, -3 ...
//      in sorted order (named first, then uses descending, then primitive path, then role key).
//      Plan 11 (A1-A2): $extensions var = the variable that named the token (one); besides it a role token lists
//      every CSS variable it stands for: vars (typography roles only) = { size?, family?, lineHeight?, weight?,
//      letterSpacing? }, per key of the type uses' `tokens` the variable most of the token's uses carry (ties: name
//      order), omitted when no use has `tokens`; aliases = the other variables seen in ALL uses of the token's role
//      keys (also uses of another value), minus var, the vars values and every variable that is the var of a role
//      token, sorted; omitted when empty. Task 3 (export) resolves a node's variable through var, vars and aliases.
//      R4 (plan 10, Figma source): a role whose variable is a Figma variable (inv.vars[name].figma = { id, collection })
//      is one token per variable (never merged with another), path = the variable name split on '/', each segment
//      sanitised (color/primary -> role.color.primary; a leading `role` segment dropped: role/color-bg ->
//      role.color-bg); $extensions var = the exact Figma name, collection, id. A path
//      that collides (same path, a token / group overlap, or the same CSS variable name) gets -2 ... on its last
//      segment and a FIGMA_VAR_RENAMED warning; it stays that variable (figma-vars.mjs reads var / collection / id).
//    component: empty (plan 3 fills it).
//    untokenised (plan 11 fix): tokens.$extensions['vuong-design'].untokenised = { '--var': { value, reason } }, sorted
//      by name, omitted when empty: every CSS variable seen on a use that got no token (token / tokenMismatch / type
//      tokens of the uses, and inventory `dropped`) that no token stands for (token-vars.mjs varIndex of these tokens;
//      a variable with a token anywhere is never listed). value = the variable at :root (inventory vars, a string),
//      else the CSS of the use / drop; reason (the first of): 'zero' (padding / gap / radius / size 0),
//      'zero-width-border', 'space-between', 'noise', 'unparsed' (50%, color-mix() ...), 'mismatch' (the variable's
//      value is not the use's: rem, calc ...), 'no-use' (a node variable no use carries), 'no-token'. varIndex knows
//      them (path 'untokenised'), so export does not refuse a variable the design system saw; vuong-test compares the
//      app's CSS with value.
//  - map: { [useKey]: token path } for every use with a token: the role token when the use's role has one and the
//    use's value is the role's value, else the primitive (a use never resolves to a token of another value).
//    useKey = `${screen}|${node}|${cat}|${prop}` plus `|${run}` when the use has a run.
//  - tokenMap(inv, tokens, entries = [], names = {}) -> { [screen]: { [node]: { [prop]: token path } } } (plan 3, Task 3):
//    the map above grouped per screen and node, for binding Figma variables. Paths are dot paths of tokens.json
//    (`role.text-muted`, `primitive.color.c03`, renames applied). Keys of `prop` are the inventory Use.prop names:
//      color: bg, borderT, borderR, borderB, borderL, color, fill, stroke; space: paddingT, paddingR, paddingB, paddingL,
//      gap, counterGap; size: width, height; radius: radiusTL, radiusTR, radiusBR, radiusBL; border: borderT, borderR,
//      borderB, borderL (stroke width; the same key as the colour of that side's border: a width and a colour of one
//      side collide, so border widths are keyed `border-width-T` ... `border-width-L`); type: `type` (Use.prop 'text');
//      shadow: shadow; opacity: opacity; icon: width, height, fontSize (icon width / height are keyed `icon-width`,
//      `icon-height`, `icon-fontSize` so they do not collide with frame size).
//    A use with a run (text colour, type) whose node has several runs for that prop is keyed `<prop>|<run>`
//    (`type|0`, `color|2`), counted over ALL the node's uses (also dropped ones); with a single run it is keyed plain (`type`, `color`).
//    Left out: uses without a token (unparsed, noise, space-between gap) and uses an 'ask' entry covers (the value
//    stays the source value, the design system does not apply it). tokenMap(inv, tokens, entries, names, { ledger })
//    rebuilds the tokens with buildTokens (same inv, entries, names, ledger) and throws when `tokens` differ from that, so the paths always exist in `tokens`.
//  - names (vd-names.json, names-file.mjs): { old path: new path } applied after naming; aliases follow. Errors
//    throw (one Error listing them all); warnings (RENAME_NAMED, NAME_UNKNOWN) are returned.
//  - css: ':root {' primitives first, then roles ('--role-<name>: var(--<primitive>)'), in token order. Variable
//    name = the token path without its tier, '.' -> '-', camelCase -> kebab-case. Typography is a `font` shorthand
//    of the primitive variables (letter spacing and transform are not part of it).
//  - warnings: [{ code, path?, message }] sorted by code then path.
//  - shared (plan 14, decision G, R14-5; only for an app with a shared design system; null = the 0.11.1 output):
//    { app, paths: { [path after the names file]: hub path }, themes?: { [hub path]: { mode: hex } } }. A token in
//    `paths` takes the hub path and $extensions src 'shared' (plus `themes` when given: the hub themes the app lacks);
//    every other token is private, src = app: a primitive gets the app segment after the tier (primitive.color.c01 ->
//    primitive.A2.color.c01, its app ledger number kept), a role keeps its path. Aliases, css and map follow. Two tokens
//    on one path, or a token and a group on one path, throw. tokenMap takes the same option.
//    values?: { [hub role path]: hub primitive path }: that role aliases the hub primitive instead of the app's (the hub
//    value wins where no normalisation entry can apply it: typography, shadow); inject?: { [path]: hub token }: hub tokens
//    added (src 'shared', css line with primitiveCss) unless a token of that path is already there. own?: { [hub role
//    path]: { appValue?, appThemes? } }: a role the hub won keeps the app's own value (and own theme values) in its
//    $extensions, so the shared step compares the same app side as ds (hub-compare.mjs).
//    Task 12: values / inject are now only the fallback of a colour / number role whose uses no entry can take; a
//    typography / shadow win reaches the nodes through hub entries (normalize.mjs hubEntries). shadowComputedCss(dtcg)
//    -> the box-shadow CSS in Chrome's computed form (the value those entries write; alpha taken from the DTCG
//    `alpha` as is, so parseShadow gives the same DTCG value back).
import { parseColor, toHex } from './color.mjs';
import { validateNames } from './names-file.mjs';
import { emptyLedger, issueNames, formatName, seedLedger } from './names-ledger.mjs';
import { varIndex } from './token-vars.mjs'; // a cycle (token-vars imports cssVarName): both only call each other in functions

const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const r2 = (v) => Math.round(v * 100) / 100;
const r4 = (v) => Math.round(v * 10000) / 10000;
const VD = 'vuong-design';
// CSS variable name of a token path: the path without its tier, '.' -> '-', camelCase -> kebab-case
// ('primitive.color.c01' -> '--color-c01'; a role's own variable is '--role-' + the same rule on the part after 'role.').
export const cssVarName = (p) => '--' + p.split('.').slice(1).join('-').replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9_-]/g, '-');
export const PILL_PX = 9999; // R70: radius.full
const TYPE_VAR_KEYS = ['size', 'family', 'lineHeight', 'weight', 'letterSpacing']; // inventory type use `tokens` keys
const TYPE_HUB_PROPS = [['fontFamily', 'family'], ['fontWeight', 'weight'], ['letterSpacing', 'letterSpacing'], ['fontStyle', 'style'], ['textTransform', 'transform']]; // entry prop -> type value key

const fmtNum = (v, d) => (d <= 2 ? String(r2(v)) : String(Number(v.toFixed(d))));
export const numName = (v, d = 2) => fmtNum(v, d).replace('-', 'm').replace('.', '_');
// m5: names for a set of numbers, one per value: 2 decimals; only values whose names collide get more decimals (3, 4,
// ... up to 20) until every name stands for one value. Deterministic (depends on the set only, not its order).
export function numNames(values) {
  const uniq = [...new Set(values)];
  const dec = new Map(uniq.map((v) => [v, 2]));
  for (;;) {
    const by = new Map();
    for (const v of uniq) { const n = numName(v, dec.get(v)); (by.get(n) || by.set(n, []).get(n)).push(v); }
    const clash = [...by.values()].filter((vs) => vs.length > 1);
    if (!clash.length) return new Map(uniq.map((v) => [v, numName(v, dec.get(v))]));
    let grew = false;
    for (const vs of clash) for (const v of vs) if (dec.get(v) < 20) { dec.set(v, dec.get(v) + 1); grew = true; }
    if (!grew) throw new Error(`numNames: values ${clash[0].join(', ')} cannot be told apart`);
  }
}
export const useKey = (u) => `${u.screen}|${u.node}|${u.cat}|${u.prop}${u.run !== undefined ? `|${u.run}` : ''}`;

// ---------------- normalised values ----------------

function entryIndex(entries, statuses = ['auto', 'answered']) {
  const idx = new Map();
  for (const e of entries || []) {
    if (!statuses.includes(e.status)) continue;
    for (const n of e.nodes || []) {
      idx.set(JSON.stringify([n.screen, n.node, n.run ?? null, e.cat, e.prop, e.role, e.from]), e);
    }
  }
  return idx;
}

// the use's value after normalisation, and the entries that changed it
function normValue(u, idx) {
  const look = (prop, run, from) => idx.get(JSON.stringify([u.screen, u.node, run ?? null, u.cat, prop, u.role, from]));
  if (u.cat === 'type') {
    const v = { ...u.value }, by = [];
    const fs = look('fontSize', u.run, v.size);
    if (fs) { v.size = fs.to; by.push(fs); }
    const lh = look('lineHeight', undefined, v.lineHeight);
    if (lh) { v.lineHeight = lh.to; by.push(lh); }
    // plan 14 Task 12: a hub typography win also sets family, weight and letter spacing (only hub entries carry them)
    for (const [prop, key] of TYPE_HUB_PROPS) {
      const e = look(prop, u.run, v[key]);
      if (e) { v[key] = e.to; by.push(e); }
    }
    return { value: v, by };
  }
  const e = look(u.prop, u.cat === 'color' ? u.run : undefined, u.value);
  return e ? { value: e.to, by: [e] } : { value: u.value, by: [] };
}

// ---------------- DTCG values ----------------

export function colorValue(css) {
  const c = typeof css === "string" ? parseColor(css) : css;
  const o = { colorSpace: 'srgb', components: [r4(c.r), r4(c.g), r4(c.b)] };
  if (c.a < 1) o.alpha = r4(c.a);
  o.hex = toHex({ ...c, a: 1 });
  return o;
}
const dim = (v) => ({ value: r2(v), unit: 'px' });

function splitTop(s, sep) {
  const out = []; let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (depth === 0 && (sep === ' ' ? /\s/.test(ch) : ch === sep)) { if (cur.trim()) out.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// CSS box-shadow (computed form) -> DTCG shadow value, or null when it does not parse
export function parseShadow(css) {
  if (typeof css !== 'string' || !css.trim() || css.trim() === 'none') return null;
  const layers = [];
  for (const layer of splitTop(css, ',')) {
    let color = null, inset = false; const lens = [];
    for (const t of splitTop(layer, ' ')) {
      if (t === 'inset') { inset = true; continue; }
      const m = /^(-?\d*\.?\d+)(px)?$/.exec(t);
      if (m) { if (!m[2] && +m[1] !== 0) return null; lens.push(+m[1]); continue; }
      if (color) return null;
      const c = parseColor(t);
      if (c.unparsed !== undefined) return null;
      color = c;
    }
    if (!color || lens.length < 2 || lens.length > 4) return null;
    const o = { color: colorValue(color), offsetX: dim(lens[0]), offsetY: dim(lens[1]), blur: dim(lens[2] ?? 0), spread: dim(lens[3] ?? 0) };
    if (inset) o.inset = true;
    layers.push(o);
  }
  if (!layers.length) return null;
  return layers.length === 1 ? layers[0] : layers;
}

// ---------------- role names ----------------
// R4: a Figma variable's role path = its name split on '/', each segment sanitised; a leading `role` segment (the Role
// collection the HTML path builds: role/color-bg) is dropped, the path is already under role.
function figmaRolePath(name) {
  const seg = String(name).split('/').map(sanitize);
  return (seg.length > 1 && seg[0].toLowerCase() === 'role' ? seg.slice(1) : seg).join('.');
}

const sanitize = (s) => String(s).replace(/[^A-Za-z0-9_-]/g, '-').replace(/^-+|-+$/g, '') || 'x';
function elemName(sig, parentSig) {
  const one = (s) => {
    if (!s) return 'root';
    if (s.startsWith('syn:')) return 'syn-' + s.slice(4);
    if (s.startsWith('::')) return s.slice(2);
    const [tag, ...cls] = s.split('.');
    return cls.length ? cls.slice(0, 2).join('-') : tag;
  };
  const own = one(sig);
  const bare = sig && !sig.startsWith('syn:') && !sig.includes('.');
  return sanitize(bare || (sig || '').startsWith('::') ? `${one(parentSig)}-${own}` : own);
}
function propName(cat, prop) {
  if (cat === 'type') return 'text';
  if (cat === 'shadow' || cat === 'opacity') return cat;
  if (/^padding[TRBL]$/.test(prop)) return 'padding';
  if (/^radius/.test(prop)) return 'radius';
  if (/^border[TRBL]$/.test(prop)) return cat === 'color' ? 'border-color' : 'border-width';
  if (cat === 'icon') return prop === 'fontSize' ? 'icon-size' : `icon-${prop}`;
  if (prop === 'counterGap') return 'row-gap';
  return prop;
}
export function roleBase(role) {
  const [cat, prop, sig, parentSig] = String(role).split('|');
  return `${elemName(sig, parentSig)}-${propName(cat, prop)}`;
}

// ---------------- build ----------------

const CAT_ORDER = ['color', 'space', 'size', 'radius', 'border', 'shadow', 'opacity', 'font.family', 'font.size', 'font.weight',
  'font.lineHeight', 'font.letterSpacing', 'typography'];

// per-node token map (see the header); `tokens` must be the tokens built from the same inv, entries and names
export function tokenMap(inv, tokens, entries = [], names = {}, { ledger = null, shared = null } = {}) {
  const built = buildTokens(inv, entries, names, { ledger, shared });
  if (JSON.stringify(built.tokens) !== JSON.stringify(tokens)) throw new Error('tokenMap: tokens do not come from this inventory, entries, names and name ledger');
  const ask = entryIndex(entries, ['ask']);
  const asked = (u) => {
    const look = (prop, run, from) => ask.has(JSON.stringify([u.screen, u.node, run ?? null, u.cat, prop, u.role, from]));
    if (u.cat === 'type') return !!u.value && (look('fontSize', u.run, u.value.size) || look('lineHeight', undefined, u.value.lineHeight));
    return look(u.prop, u.cat === 'color' ? u.run : undefined, u.value);
  };
  const usable = (inv.uses || []).filter((u) => built.map[useKey(u)] !== undefined && !asked(u));
  const runs = new Map(); // node + key -> distinct runs
  const baseKey = (u) => (u.cat === 'type' ? 'type' : u.cat === 'border' ? `border-width-${u.prop.slice(6)}`
    : u.cat === 'icon' ? `icon-${u.prop}` : u.prop);
  for (const u of inv.uses || []) if (u.run !== undefined) { // all uses, not only the usable ones: the key shape must not depend on filtering
    const k = JSON.stringify([u.screen, u.node, baseKey(u)]);
    (runs.get(k) || runs.set(k, new Set()).get(k)).add(u.run);
  }
  const out = {};
  for (const u of usable) {
    let key = baseKey(u);
    if (u.run !== undefined && runs.get(JSON.stringify([u.screen, u.node, key])).size > 1) key += `|${u.run}`;
    const s = (out[u.screen] ||= {}), n = (s[u.node] ||= {});
    n[key] = built.map[useKey(u)];
  }
  // sorted at every level
  const sort = (o) => Object.fromEntries(Object.keys(o).sort(cmpStr).map((k) => [k, typeof o[k] === 'object' ? sort(o[k]) : o[k]]));
  return sort(out);
}

// the CSS variables of uses (token / tokenMismatch / tokens) and of inventory drops that `known` (varIndex of the built
// tokens) lacks -> { [name]: { value, reason } }, sorted by name. value = the variable at :root (inv.vars), else the CSS
// of the use or drop; reason = the first of UNTOK_REASONS among the variable's uses and drops.
const UNTOK_REASONS = ['zero', 'zero-width-border', 'space-between', 'noise', 'unparsed', 'mismatch', 'no-use', 'no-token'];
function untokenised(inv, uses, known) {
  const seen = new Map(); // name -> { reasons: Set, raws: [] }
  const note = (name, reason, raw) => {
    if (!name || known.has(name)) return;
    const e = seen.get(name) || { reasons: new Set(), raws: [] };
    e.reasons.add(reason);
    if (raw !== undefined && raw !== null && raw !== '') e.raws.push(String(raw));
    seen.set(name, e);
  };
  for (const u of uses) {
    const reason = u.unparsed ? 'unparsed' : u.flex ? 'space-between' : u.noise ? 'noise' : null;
    if (u.tokenMismatch) note(u.tokenMismatch, reason || 'mismatch', u.raw);
    for (const name of [u.token, ...Object.values(u.tokens || {})]) note(name, reason || 'no-token', u.raw);
  }
  for (const d of (inv && inv.dropped) || []) note(d.var, d.reason, d.raw);
  const vars = (inv && inv.vars) || {};
  const out = {};
  for (const name of [...seen.keys()].sort(cmpStr)) {
    const e = seen.get(name), v = vars[name] && vars[name].value;
    const reason = UNTOK_REASONS.find((r) => e.reasons.has(r)) || [...e.reasons].sort(cmpStr)[0];
    out[name] = { value: typeof v === 'string' && v.trim() !== '' ? v : [...e.raws].sort(cmpStr)[0] ?? '', reason };
  }
  return out;
}

// 0.11.1: the ledger key of a colour / shadow primitive value: the value as tokens compare it, written one way
// (colour: toHex; shadow: the DTCG value of parseShadow, the CSS when it does not parse), so a seed from tokens.json
// (which keeps the DTCG value, not the CSS) gives the same key
export function primKey(cat, value) {
  if (cat === 'color') { const c = parseColor(value); return c.unparsed !== undefined ? String(value) : toHex(c); }
  const sh = parseShadow(value);
  return sh ? JSON.stringify(sh) : String(value);
}

// 0.11.1: a name ledger seeded from an earlier tokens.json (names = the vd-names.json it was built with: a renamed
// primitive is seeded under its old cNN / sNN name)
export function ledgerFromTokens(tokens, names = {}) {
  const back = new Map(Object.entries(names || {}).map(([from, to]) => [to, from]));
  const out = [];
  const walk = (g, path) => {
    for (const [k, t] of Object.entries(g || {})) {
      if (k.startsWith('$') || !t || typeof t !== 'object') continue;
      const p = `${path}.${k}`;
      if (!('$value' in t)) { walk(t, p); continue; }
      const m = /^primitive\.(color|shadow)\.([a-z]\d+)$/.exec(back.get(p) ?? p);
      if (!m) continue;
      const v = t.$value, raw = t.$extensions && t.$extensions[VD] && t.$extensions[VD].raw;
      let key = null;
      if (m[1] === 'color' && v && typeof v.hex === 'string') key = primKey('color', toHex({ ...parseColor(v.hex), a: v.alpha ?? 1 }));
      else if (m[1] === 'shadow') key = typeof raw === 'string' ? primKey('shadow', raw) : v && typeof v === 'object' ? JSON.stringify(v) : null;
      if (key !== null) out.push({ cat: m[1], key, name: m[2] });
    }
  };
  walk(tokens && tokens.primitive, 'primitive');
  return seedLedger(out);
}

// plan 14: the CSS value of a DTCG token as written in a tokens.json (hub-apply.mjs hubCss and the hub tokens of a merged
// tokens.json); null when it has none. aliasPath('{a.b}') -> 'a.b' | null.
const cssColorOf = (c) => (c && typeof c === 'object' && typeof c.hex === 'string' ? toHex({ ...parseColor(c.hex), a: c.alpha ?? 1 }) : String(c));
const cssDimOf = (d) => (d && typeof d === 'object' ? `${d.value}${d.unit || 'px'}` : String(d));
const cssShadowOf = (v) => (Array.isArray(v) ? v : [v]).map((l) => `${l.inset ? 'inset ' : ''}${cssDimOf(l.offsetX)} ${cssDimOf(l.offsetY)} ${cssDimOf(l.blur)} ${cssDimOf(l.spread)} ${cssColorOf(l.color)}`).join(', ');
// plan 14 Task 12: a DTCG shadow written as Chrome computes box-shadow ('rgba(0, 0, 0, 0.2) 0px 2px 4px 0px', 'inset' last),
// the form capture records. The channels come from the colour's hex, the alpha straight from its DTCG `alpha` (never
// through an 8-bit hex, which turns 0.1 into 0.102): parseShadow of the result gives the same DTCG value back. A hub
// shadow captured by Chrome carries Chrome's alpha already, so the proxy DOM reads the written CSS back unchanged; an
// alpha written by hand with more digits than Chrome keeps (0.1234) would read back shortened.
export function shadowComputedCss(v) {
  const col = (c) => {
    const x = parseColor(c && typeof c === 'object' && typeof c.hex === 'string' ? c.hex : String(c));
    const a = c && typeof c === 'object' && typeof c.alpha === 'number' ? c.alpha : x.a;
    const ch = [x.r, x.g, x.b].map((k) => Math.round(k * 255)).join(', ');
    return a >= 1 ? `rgb(${ch})` : `rgba(${ch}, ${Number(a.toFixed(4))})`;
  };
  return (Array.isArray(v) ? v : [v]).map((l) => `${col(l.color)} ${cssDimOf(l.offsetX)} ${cssDimOf(l.offsetY)} ${cssDimOf(l.blur)} ${cssDimOf(l.spread)}${l.inset ? ' inset' : ''}`).join(', ');
}
export const aliasPath = (v) => { const m = typeof v === 'string' ? /^\{([^}]+)\}$/.exec(v) : null; return m ? m[1] : null; };

export function primitiveCss(path, t) {
  const v = t.$value, e = (t.$extensions && t.$extensions[VD]) || {}, var_ = (p) => `var(${cssVarName(p)})`;
  switch (t.$type) {
    case 'color': return cssColorOf(v);
    case 'dimension': return cssDimOf(v);
    case 'number': case 'fontWeight': return String(v);
    case 'fontFamily': return `"${String(v).replace(/"/g, '\\"')}"`;
    case 'shadow': return typeof e.raw === 'string' ? e.raw : cssShadowOf(v);
    case 'typography': {
      const w = aliasPath(v.fontWeight), s = aliasPath(v.fontSize), f = aliasPath(v.fontFamily), lh = e.lineHeightToken;
      if (!w || !s || !f || !lh) return null;
      return `${e.fontStyle && e.fontStyle !== 'normal' ? `${e.fontStyle} ` : ''}${var_(w)} ${var_(s)}/${var_(lh)} ${var_(f)}`;
    }
    default: return typeof v === 'string' ? v : null;
  }
}

export function buildTokens(inv, entries = [], names = {}, { ledger = null, shared = null } = {}) {
  let led = ledger || emptyLedger();
  const idx = entryIndex(entries);
  const warnings = [];
  const uses = [...((inv && inv.uses) || [])];
  // primitive registry: key `${cat}|${JSON value}` -> { cat, value, uses: [], by: Map(from -> {from, code, uses}) }
  const prim = new Map();
  const usePrim = new Map(); // use -> primitive key (typography for type uses)
  const addPrim = (cat, value, u, extra) => {
    const k = `${cat}|${JSON.stringify(value)}`;
    let p = prim.get(k);
    if (!p) { p = { cat, value, uses: [], merged: new Map(), ...extra }; prim.set(k, p); }
    if (u) p.uses.push(u);
    return k;
  };
  // values moved into a primitive by normalisation (not for typography: its parts move separately)
  const noteMerged = (k, by) => {
    for (const e of by) {
      if (e.cat === 'type') continue;
      const m = prim.get(k).merged;
      const key = JSON.stringify([e.from, e.code]);
      const x = m.get(key) || { from: e.from, code: e.code, uses: 0 };
      x.uses++; m.set(key, x);
    }
  };
  for (const u of uses) {
    if (u.unparsed || u.flex || u.noise || u.value === null || u.value === undefined) continue;
    const { value, by } = normValue(u, idx);
    let k = null;
    if (u.cat === 'color' && typeof value === 'string') k = addPrim('color', value, u);
    else if (u.cat === 'radius' && u.pill) k = addPrim('radius', PILL_PX, u, { pill: true }); // R70
    else if ((u.cat === 'space' || u.cat === 'size' || u.cat === 'radius' || u.cat === 'border') && typeof value === 'number') k = addPrim(u.cat, value, u);
    else if (u.cat === 'icon' && typeof value === 'number') k = addPrim(u.prop === 'fontSize' ? 'font.size' : 'size', value, u);
    else if (u.cat === 'opacity' && typeof value === 'number') k = addPrim('opacity', value, u);
    else if (u.cat === 'shadow' && typeof value === 'string') k = addPrim('shadow', value, u);
    else if (u.cat === 'type' && value && typeof value === 'object') {
      const t = value;
      if (typeof t.size !== 'number' || typeof t.weight !== 'number' || typeof t.lineHeight !== 'number' || !t.family) {
        warnings.push({ code: 'TYPE_UNREADABLE', path: useKey(u), message: `type use ${useKey(u)} has no readable size, weight, line height or family; no token` });
        continue;
      }
      const ls = typeof t.letterSpacing === 'number' ? t.letterSpacing : 0;
      addPrim('font.family', t.family, u, { raw: u.raw });
      addPrim('font.size', t.size, u);
      addPrim('font.weight', t.weight, u);
      addPrim('font.lineHeight', t.lineHeight, u);
      addPrim('font.letterSpacing', ls, u);
      k = addPrim('typography', { family: t.family, size: t.size, weight: t.weight, lineHeight: t.lineHeight, letterSpacing: ls, style: t.style || 'normal', transform: t.transform || 'none' }, u);
    }
    if (k) { usePrim.set(u, k); noteMerged(k, by); }
  }

  // ---- primitive names ----
  const cntCmp = (a, b) => b.uses.length - a.uses.length;
  const byCat = new Map(CAT_ORDER.map((c) => [c, []]));
  for (const p of prim.values()) byCat.get(p.cat).push(p);
  const order = [];
  for (const [cat, list] of byCat) {
    if (cat === 'color' || cat === 'shadow') {
      // 0.11.1: numbers come from the name ledger: an issued name keeps its value; new values get the next numbers
      // in the 0.11.0 order (uses descending, then value), so a project with no ledger is named as before
      list.sort((a, b) => cntCmp(a, b) || cmpStr(a.value, b.value));
      const r = issueNames(led, cat, list.map((p) => primKey(cat, p.value)));
      led = r.ledger;
      list.forEach((p, i) => { p.num = r.numbers[i]; p.path = `primitive.${cat}.${formatName(cat[0], p.num, r.width)}`; });
      list.sort((a, b) => a.num - b.num);
    } else if (cat === 'font.family' || cat === 'typography') {
      const nm = (p) => (cat === 'font.family' ? sanitize(p.value.toLowerCase()) : `t${numName(p.value.size)}-${p.value.weight}`);
      list.sort((a, b) => cmpStr(nm(a), nm(b)) || cntCmp(a, b) || cmpStr(JSON.stringify(a.value), JSON.stringify(b.value)));
      const seen = new Map();
      for (const p of list) {
        const n = nm(p), c = (seen.get(n) || 0) + 1;
        seen.set(n, c);
        p.path = `primitive.${cat}.${c === 1 ? n : `${n}-${c}`}`;
      }
    } else {
      list.sort((a, b) => a.value - b.value);
      const nv = (p) => (cat === 'opacity' ? p.value * 100 : p.value);
      const names = numNames(list.filter((p) => !p.pill).map(nv));
      list.forEach((p) => { p.path = `primitive.${cat}.${p.pill ? 'full' : names.get(nv(p))}`; });
    }
    order.push(...list);
  }

  // ---- roles ----
  const byRole = new Map();
  for (const u of uses) if (usePrim.has(u)) (byRole.get(u.role) || byRole.set(u.role, []).get(u.role)).push(u);
  const varOf = (u) => (u.cat === 'type' ? (u.tokens && (u.tokens.size || u.tokens.family || Object.values(u.tokens).sort(cmpStr)[0])) : u.token);
  const majority = (list) => {
    const m = new Map();
    for (const u of list) { const p = prim.get(usePrim.get(u)).path; m.set(p, (m.get(p) || 0) + 1); }
    return [...m].sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]))[0][0];
  };
  const cands = new Map(); // `${base}|${primPath}` -> candidate
  for (const role of [...byRole.keys()].sort(cmpStr)) {
    const list = byRole.get(role);
    const vc = new Map();
    for (const u of list) { const v = varOf(u); if (v) vc.set(v, (vc.get(v) || 0) + 1); }
    const v = [...vc].sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]))[0]?.[0];
    if (!v && list.length < 2) continue;
    const primPath = majority(v ? list.filter((u) => varOf(u) === v) : list);
    // R4: a Figma variable is an official token: its own role, path = its name ('/' -> '.', segments sanitised)
    const fv = v && inv.vars && inv.vars[v] && inv.vars[v].figma ? inv.vars[v].figma : null;
    const base = fv ? figmaRolePath(v) : v ? sanitize(v.replace(/^--/, '')) : roleBase(role);
    const ck = fv ? `figma:${v}|${primPath}` : `${base}|${primPath}`;
    const c = cands.get(ck) || { base, var: v, primPath, roles: [], uses: [], ...(fv ? { figma: fv } : {}) };
    if (v && !c.var) c.var = v;
    c.roles.push(role);
    for (const u of list) if (prim.get(usePrim.get(u)).path === primPath) c.uses.push(u);
    cands.set(ck, c);
  }
  const roleList = [...cands.values()].sort((a, b) => cmpStr(a.base, b.base) || (b.var ? 1 : 0) - (a.var ? 1 : 0) ||
    b.uses.length - a.uses.length || cmpStr(a.primPath, b.primPath) || cmpStr(a.roles[0], b.roles[0]));
  // a name is taken when it is used, when a token and a group would share a path (Figma names nest: color / color.x),
  // or when the CSS variable would be the same (color.primary and color-primary are both --role-color-primary)
  const taken = new Set(), flatTaken = new Set();
  const flat = (n) => n.replace(/\./g, '-');
  const clash = (n) => taken.has(n) || flatTaken.has(flat(n)) || (n.includes('.') || [...taken].some((t) => t.includes('.'))) && [...taken].some((t) => t.startsWith(`${n}.`) || n.startsWith(`${t}.`));
  for (const c of roleList) {
    let n = c.base, i = 1;
    while (clash(n)) n = `${c.base}-${++i}`;
    taken.add(n); flatTaken.add(flat(n));
    c.path = `role.${n}`;
    if (c.figma && n !== c.base) warnings.push({ code: 'FIGMA_VAR_RENAMED', path: c.path, message: `Figma variable "${c.var}" (${c.figma.collection}) collides with another token name: its token is ${c.path}; it stays that Figma variable` });
  }
  const roleOfUse = new Map();
  for (const c of roleList) for (const u of c.uses) roleOfUse.set(u, c);

  // ---- registry of tokens (internal, aliases as { alias: path }) ----
  const pByKey = new Map([...prim].map(([k, p]) => [k, p]));
  const pathOfPrim = (cat, value) => pByKey.get(`${cat}|${JSON.stringify(value)}`).path;
  const nodesScreens = (list) => {
    const nodes = new Set(list.map((u) => `${u.screen}|${u.node}`)), screens = [...new Set(list.map((u) => String(u.screen)))].sort(cmpStr);
    return { nodes: nodes.size, screens };
  };
  const describe = (list, extra = '') => {
    const { nodes, screens } = nodesScreens(list);
    const bases = [...new Set(list.map((u) => roleBase(u.role)))].sort(cmpStr);
    const shown = bases.slice(0, 3).join(', ') + (bases.length > 3 ? ` (+${bases.length - 3} more)` : '');
    return `used by ${nodes} node${nodes === 1 ? '' : 's'} on ${screens.length} screen${screens.length === 1 ? '' : 's'}: ${shown}${extra}`;
  };
  const reg = [];
  for (const p of order) {
    const ns = nodesScreens(p.uses);
    const ext = { uses: p.uses.length, nodes: ns.nodes, screens: ns.screens };
    const merged = [...p.merged.values()].sort((a, b) => cmpStr(JSON.stringify(a.from), JSON.stringify(b.from)) || cmpStr(a.code, b.code));
    if (merged.length) ext.merged = merged;
    if (p.pill) ext.note = 'pill: ≥ half the smaller side';
    const t = { path: p.path, named: false, ext, $description: describe(p.uses) };
    const v = p.value;
    switch (p.cat) {
      case 'color': Object.assign(t, { $type: 'color', $value: colorValue(v), css: v }); break;
      case 'space': case 'size': case 'radius': case 'border': case 'font.size': case 'font.lineHeight': case 'font.letterSpacing':
        Object.assign(t, { $type: 'dimension', $value: dim(v), css: `${r2(v)}px` }); break;
      case 'opacity': Object.assign(t, { $type: 'number', $value: v, css: String(v) }); break;
      case 'font.weight': Object.assign(t, { $type: 'fontWeight', $value: v, css: String(v) }); break;
      case 'font.family': {
        Object.assign(t, { $type: 'fontFamily', $value: v, css: `"${v.replace(/"/g, '\\"')}"` });
        const raws = [...new Set(p.uses.map((u) => (typeof u.raw === 'string' ? u.raw : null)).filter(Boolean))].sort(cmpStr);
        if (raws.length) ext.source = raws;
        break;
      }
      case 'shadow': {
        const s = parseShadow(v);
        if (s) Object.assign(t, { $type: 'shadow', $value: s, css: v });
        else {
          Object.assign(t, { $value: v, css: v });
          ext.raw = v;
          warnings.push({ code: 'SHADOW_UNPARSED', path: p.path, message: `box-shadow "${v}" does not parse into a DTCG shadow; kept raw, no $type` });
        }
        break;
      }
      case 'typography': {
        const al = (cat, x) => ({ alias: pathOfPrim(cat, x) });
        t.$type = 'typography';
        t.$value = {
          fontFamily: al('font.family', v.family), fontSize: al('font.size', v.size), fontWeight: al('font.weight', v.weight),
          letterSpacing: al('font.letterSpacing', v.letterSpacing), lineHeight: r4(v.lineHeight / v.size),
        };
        t.cssParts = { family: al('font.family', v.family), size: al('font.size', v.size), weight: al('font.weight', v.weight), lineHeight: al('font.lineHeight', v.lineHeight), style: v.style };
        Object.assign(ext, { lineHeightPx: v.lineHeight, lineHeightToken: pathOfPrim('font.lineHeight', v.lineHeight) });
        if (v.style !== 'normal') ext.fontStyle = v.style;
        if (v.transform !== 'none') ext.textTransform = v.transform;
        break;
      }
      default: break;
    }
    reg.push(t);
  }
  const primByPath = new Map(reg.map((t) => [t.path, t]));
  // plan 11 A1-A2: every CSS variable a role token stands for. vars (typography): per key the variable most of the
  // token's uses carry; aliases: the other variables seen in the role's uses that are no role token's own `var`
  const roleVars = new Set(roleList.map((c) => c.var).filter(Boolean));
  const topVar = (list) => {
    const m = new Map();
    for (const v of list) m.set(v, (m.get(v) || 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]))[0]?.[0];
  };
  const varsOf = (c) => {
    const out = {};
    for (const k of TYPE_VAR_KEYS) {
      const v = topVar(c.uses.map((u) => u.tokens && u.tokens[k]).filter(Boolean));
      if (v) out[k] = v;
    }
    return Object.keys(out).length ? out : null;
  };
  const aliasesOf = (c, vars) => {
    const seen = new Set();
    for (const role of c.roles) for (const u of byRole.get(role)) {
      if (u.cat === 'type') { for (const v of Object.values(u.tokens || {})) if (v) seen.add(v); } else if (u.token) seen.add(u.token);
    }
    const own = new Set(Object.values(vars || {}));
    return [...seen].filter((v) => v !== c.var && !own.has(v) && !roleVars.has(v)).sort(cmpStr);
  };
  for (const c of roleList) {
    const target = primByPath.get(c.primPath);
    const ns = nodesScreens(c.uses);
    const ext = { uses: c.uses.length, nodes: ns.nodes, screens: ns.screens, roles: [...c.roles].sort(cmpStr) };
    if (c.var) ext.var = c.var;
    const vars = c.uses[0].cat === 'type' ? varsOf(c) : null;
    if (vars) ext.vars = vars;
    const aliases = aliasesOf(c, vars);
    if (aliases.length) ext.aliases = aliases;
    if (c.figma) Object.assign(ext, { collection: c.figma.collection, id: c.figma.id });
    const t = { path: c.path, named: !!c.var, ext, $description: describe(c.uses, c.figma ? ` (Figma variable ${c.var})` : c.var ? ` (CSS variable ${c.var})` : '') };
    if (target.$type) t.$type = target.$type;
    t.$value = { alias: c.primPath };
    reg.push(t);
  }

  // ---- renames ----
  const { rename, errors, warnings: nw } = validateNames(names || {}, reg.map((t) => ({ path: t.path, named: t.named })));
  if (errors.length) throw new Error(`names: ${errors.join('; ')}`);
  warnings.push(...nw);
  const finNames = (p) => rename.get(p) ?? p;
  // plan 14 (decision G, R14-5): merged names of an app with a shared design system, on top of the names file
  const priv = (p) => (p.startsWith('primitive.') ? `primitive.${shared.app}.${p.slice('primitive.'.length)}` : p);
  const sharedTo = shared ? new Map(Object.entries(shared.paths || {})) : null;
  const fin = shared ? (p) => { const q = finNames(p); return sharedTo.get(q) ?? priv(q); } : finNames;
  if (shared) {
    const owner = new Map();
    for (const t of reg) {
      const q = fin(t.path);
      if (owner.has(q)) throw new Error(`shared: "${owner.get(q)}" and "${t.path}" would both be named "${q}"`);
      owner.set(q, t.path);
    }
    const all = [...owner.keys()].sort(cmpStr);
    for (let i = 0; i + 1 < all.length; i++) if (all[i + 1].startsWith(`${all[i]}.`)) throw new Error(`shared: "${all[i]}" would be both a token and the group of "${all[i + 1]}"`);
  }
  const sharedSet = shared ? new Set(sharedTo.values()) : null;
  const resolveAliases = (v) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      if (typeof v.alias === 'string' && Object.keys(v).length === 1) return `{${fin(v.alias)}}`;
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, resolveAliases(x)]));
    }
    return Array.isArray(v) ? v.map(resolveAliases) : v;
  };

  // ---- tokens object ----
  const tokens = { primitive: {}, role: {}, component: {} };
  for (const t of reg) {
    const segs = fin(t.path).split('.');
    let g = tokens;
    for (const s of segs.slice(0, -1)) g = (g[s] ||= {});
    const o = {};
    if (t.$type) o.$type = t.$type;
    o.$value = resolveAliases(t.$value);
    o.$description = t.$description;
    if (shared) {
      const q = fin(t.path), th = shared.themes && shared.themes[q], own = (shared.own && shared.own[q]) || {};
      if (shared.values && shared.values[q]) o.$value = `{${shared.values[q]}}`;
      o.$extensions = { [VD]: { ...t.ext, ...(th && Object.keys(th).length ? { themes: { ...th } } : {}),
        ...(own.appValue !== undefined ? { appValue: own.appValue } : {}), ...(own.appThemes ? { appThemes: { ...own.appThemes } } : {}),
        src: sharedSet.has(q) ? 'shared' : shared.app } };
    } else o.$extensions = { [VD]: t.ext };
    g[segs[segs.length - 1]] = o;
  }
  // plan 14: hub tokens a shared role now aliases (the hub value written into the merged token), when not there yet
  const injected = [];
  for (const [p, tok] of Object.entries((shared && shared.inject) || {}).sort((a, b) => cmpStr(a[0], b[0]))) {
    const segs = p.split('.');
    let g = tokens, clash = false;
    for (const s of segs.slice(0, -1)) { g = (g[s] ||= {}); if ('$value' in g) clash = true; }
    if (clash || (g[segs[segs.length - 1]] && '$value' in g[segs[segs.length - 1]])) { if (clash) throw new Error(`shared: hub token "${p}" lies under a token of this app`); continue; }
    if (g[segs[segs.length - 1]]) throw new Error(`shared: hub token "${p}" would be a group of this app`);
    const e = (tok.$extensions && tok.$extensions[VD]) || {};
    g[segs[segs.length - 1]] = { ...JSON.parse(JSON.stringify(tok)), $extensions: { [VD]: { ...e, src: 'shared' } } };
    injected.push(p);
  }

  // ---- map ----
  const map = {};
  const sortedUses = [...usePrim.keys()].map((u) => [useKey(u), u]).sort((a, b) => cmpStr(a[0], b[0]));
  for (const [k, u] of sortedUses) {
    const c = roleOfUse.get(u);
    map[k] = fin(c ? c.path : prim.get(usePrim.get(u)).path);
  }

  // ---- css ----
  const cssName = (p) => cssVarName(fin(p));
  const lines = [];
  for (const t of reg) {
    if (t.path.startsWith('role.')) continue;
    if (t.$type === 'typography') {
      const v = (a) => `var(${cssName(a.alias)})`, cp = t.cssParts;
      lines.push(`  ${cssName(t.path)}: ${cp.style !== 'normal' ? cp.style + ' ' : ''}${v(cp.weight)} ${v(cp.size)}/${v(cp.lineHeight)} ${v(cp.family)};`);
    } else lines.push(`  ${cssName(t.path)}: ${t.css};`);
  }
  for (const p of injected) {
    const c = primitiveCss(p, p.split('.').reduce((g, k) => g[k], tokens));
    if (c !== null) lines.push(`  ${cssVarName(p)}: ${c};`);
  }
  for (const t of reg) {
    if (!t.path.startsWith('role.')) continue;
    const ov = shared && shared.values && shared.values[fin(t.path)];
    lines.push(`  --role-${cssName(t.path).slice(2)}: var(${ov ? cssVarName(ov) : cssName(t.$value.alias)});`);
  }
  const css = `:root {\n${lines.join('\n')}\n}\n`;

  // ---- untokenised (plan 11 fix): variables seen on uses that got no token ----
  const untok = untokenised(inv, uses, varIndex(tokens));
  if (Object.keys(untok).length) tokens.$extensions = { [VD]: { untokenised: untok } };

  warnings.sort((a, b) => cmpStr(a.code, b.code) || cmpStr(a.path || '', b.path || ''));
  return { tokens, css, map, warnings, ledger: led };
}
