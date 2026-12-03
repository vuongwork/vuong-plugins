// Compare one app's design system with the shared one (plan 14 Task 5, spec §7.1, §9.1, §13, §15.6). Pure: no file
// reads, no clock; the hub comes from hub.mjs readHub (or built in memory).
//
// cmpSignature(component, app?) -> sha1 hex. A component is a components.json entry plus its template structure:
//   { kind, axes, props: [{ name, type }], variants: [{ props, bind? }], template?: node, bind? }
//   node = { tag | t, kind?, kids?: [node], bind?: { <slot>: <token path> }, text?, icon? }.
//   Hashed: kind, axes and variant prop sets without the `state` axis (states are compared apart, §15.6), props
//   (name, type), the template structure (tag / kind / kids, recursively) and every bind by role token path (a
//   primitive binding by its category only, primCat: primitive.color.c01 and the app's private primitive.<app>.color.c01
//   -> primitive:color, primitive.font.size.14 -> primitive:font.size). A bind value that is not a
//   token path (a node path of a property bind) is left out. Text and icon refs are left out (§13). Keys sorted.
// stripAppPrefix(name, app) -> name without the app segment: 'A2/role/color-primary' -> 'role/color-primary',
//   'role.A2.role.color-primary' (Figma-source R4 path) -> 'role.color-primary'.
// compareHub({ app, tokens, components, themes, share? }, hub) -> { items: [Item], errors: [string] }
//   tokens = tokens.json; components = components.json's list (or the file object); themes = { mode: { '--var': value } };
//   share = names the app proposes to share (default: its component names that do not start with its own prefix).
//   Item = { id, kind: 'primitive' | 'role' | 'component', group: 'same' | 'new' | 'diff', name, app, hub,
//            states?: { appOnly, hubOnly }, hubThemes?: [mode], mode?, hubModes?, appModes? }
//   hubModes (a role the hub has with themes): { mode: hex } the hub's theme values at this compare (Task 11).
//   appModes (Task 13; every role of both sides): { mode: hex } the app's own value of each of the hub's theme modes its
//   theme page sets ({} when none: no theme page, no hub mode, no CSS variable); the saved choice keeps it as `themes`.
//   A mode the hub does not have is left out, so editing it never re-asks the item.
//   Ids (R14-3): primitive:<cat>:<value>, role:<token path>, component:<name>. Primitives: same value = same (a composite value is read without the app segment of its aliases, {primitive.A2.x} = {primitive.x}, Task 11).
//   Roles are matched by the token's `var` (decision F: the hub keeps only var; aliases stay in the app): the app
//   token's var is compared with the hub token's var; a role with no var by its path (a hub role with no var renamed
//   <path>-2 by hub-apply.mjs also by its $extensions appPath, final review C1). Hub role token: $extensions['vuong-design'].themes = { mode: value }
//   (hex). Same = the base value and every theme both sides have are equal; a hub theme the app lacks is listed in
//   hubThemes (the app takes the hub's value). Plan 14 Task 9: an app role token whose hub value won in ds carries
//   $extensions appValue (its own value: the item's `app` when Same) and, for themes, appThemes (then its `themes`, the
//   hub's, stand for the app's theme values), so the shared step and ds compare the same app side. Components are matched by name: same signature and states = same;
//   same signature, other state set = diff with `states`; other signature = diff.
//   errors: decision C (a shared name starts with '<code>-' or '<code>/' of an app of the hub) and one app code
//   used by two projects.
import { createHash } from 'node:crypto';
import { parseColor, toHex } from './color.mjs';
import { primKey } from './tokens.mjs';

const VD = 'vuong-design';
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha1 = (s) => createHash('sha1').update(s).digest('hex');
const isToken = (o) => o && typeof o === 'object' && ('$value' in o || '$type' in o);
const extOf = (t) => (t && t.$extensions && t.$extensions[VD]) || {};

function* leaves(o, path) {
  if (!o || typeof o !== 'object') return;
  if (isToken(o)) { yield [path.join('.'), o]; return; }
  for (const [k, v] of Object.entries(o)) if (!k.startsWith('$')) yield* leaves(v, [...path, k]);
}

export function stripAppPrefix(name, app) {
  const s = String(name);
  if (s.startsWith(`${app}/`)) return s.slice(app.length + 1);
  const parts = s.split('.');
  if (parts.length > 2 && parts[1] === app) { const rest = parts.slice(2); return [parts[0], ...(rest[0] === parts[0] && rest.length > 1 ? rest.slice(1) : rest)].join('.'); }
  const slash = s.split('/');
  if (slash.length > 2 && slash[1] === app) return [slash[0], ...slash.slice(2)].join('/');
  return s;
}

// ---- component signature -------------------------------------------------------------------------------------------

// final review I3: a primitive by its category without the app segment (primCat): primitive.A2.color.c01 = primitive.color.c05
const bindKey = (p, app) => {
  const s = String(p);
  if (/^primitive\.[^.]+\./.test(s)) return `primitive:${primCat(s, app)}`;
  return /^(role|component)\./.test(s) ? s : null;
};
const bindsOf = (b, app) => Object.entries(b || {}).map(([k, v]) => [k, bindKey(v, app)]).filter(([, v]) => v !== null).sort((a, c) => cmp(a[0], c[0]));
const shape = (n, app) => {
  if (!n || typeof n !== 'object') return null;
  return { t: n.tag ?? n.t ?? null, k: n.kind ?? null, b: bindsOf(n.bind, app), c: (n.kids || []).map((k) => shape(k, app)) };
};
const propSets = (c) => (c.variants || [])
  .map((v) => JSON.stringify(Object.entries(v.props || {}).filter(([k]) => k !== 'state').sort((a, b) => cmp(a[0], b[0]))))
  .sort().filter((x, i, a) => a.indexOf(x) === i);

export function cmpSignature(c, app) {
  const tpl = c.template && (c.template.tag !== undefined || c.template.t !== undefined || c.template.kids) ? c.template : null;
  const o = {
    kind: c.kind ?? null,
    axes: [...(c.axes || [])].filter((a) => a !== 'state').sort(),
    sets: propSets(c),
    props: (c.props || []).map((p) => [p.name, p.type]).sort((a, b) => cmp(a[0], b[0])),
    tpl: shape(tpl, app),
    bind: [...bindsOf(c.bind, app), ...(c.variants || []).flatMap((v) => bindsOf(v.bind, app))].sort((a, b) => cmp(JSON.stringify(a), JSON.stringify(b))),
  };
  return sha1(JSON.stringify(o));
}

const statesOf = (c) => {
  if (Array.isArray(c.states)) return c.states.map((s) => (typeof s === 'string' ? s : s.state)).sort();
  const set = new Set();
  for (const v of c.variants || []) if (v.props && v.props.state) for (const s of String(v.props.state).split('+')) set.add(s);
  return [...set].sort();
};

// ---- token values --------------------------------------------------------------------------------------------------

const colorHex = (hex, alpha) => toHex({ ...parseColor(hex), a: alpha ?? 1 });
export function valueOf(tok) {
  const v = tok.$value;
  if (v && typeof v === 'object' && typeof v.hex === 'string') return colorHex(v.hex, v.alpha);
  if (typeof v === 'string' && tok.$type === 'color') { const c = parseColor(v); return c.unparsed !== undefined ? v : toHex(c); }
  const raw = extOf(tok).raw;
  if (tok.$type === 'shadow' || /^primitive\.shadow\./.test(tok.__path || '')) return typeof raw === 'string' ? primKey('shadow', raw) : JSON.stringify(v);
  if (v && typeof v === 'object' && 'value' in v) return String(v.value);
  return typeof v === 'string' ? v : JSON.stringify(v);
}
const themeHex = (av) => (Array.isArray(av) ? toHex({ r: av[0], g: av[1], b: av[2], a: av[3] ?? 1 }) : norm(av));
const norm = (s) => (typeof s === 'string' && /^#[0-9a-f]{3,8}$/i.test(s) ? toHex(parseColor(s)) : s);

function flat(tokens) {
  const all = new Map(leaves(tokens || {}, []));
  const resolve = (t, depth = 0) => {
    const v = t.$value;
    if (typeof v === 'string' && /^\{[^}]+\}$/.test(v) && depth < 8) {
      const to = all.get(v.slice(1, -1));
      return to ? resolve(to, depth + 1) : v;
    }
    return valueOf(t);
  };
  return { all, resolve };
}

// the category of a primitive path as tokens.mjs lists it ('color', 'space', 'font.size', ...); the app segment of a private
// primitive (primitive.A2.font.size.14) is skipped
export function primCat(path, app) {
  const seg = String(path).split('.');
  const s = seg[1] === app && seg.length > 3 ? [seg[0], ...seg.slice(2)] : seg;
  return s[1] === 'font' && s.length > 3 ? `font.${s[2]}` : s[1];
}

// plan 14 Task 11: a composite value (typography) names its parts by alias; a private part is under primitive.<app>., the
// same part once shared under primitive.: the value is compared without the app segment, so the id does not change when
// the item becomes shared (else its saved choice would never match again)
const appFree = (v, app) => (app && typeof v === 'string' ? v.split(`{primitive.${app}.`).join('{primitive.') : v);

export function primitives(tokens, app) {
  const out = new Map();
  for (const [p, t] of leaves((tokens || {}).primitive, ['primitive'])) {
    const cat = primCat(p, app);
    if (!cat) continue;
    const val = appFree(valueOf({ ...t, __path: p }), app);
    out.set(`primitive:${cat}:${val}`, { name: p, value: val });
  }
  return out;
}

export function roles(tokens, app, hubSide) {
  const { all, resolve } = flat(tokens);
  const out = new Map();
  for (const [p, t] of all) {
    if (!p.startsWith('role.')) continue;
    const e = extOf(t);
    const path = stripAppPrefix(p, app);
    const key = e.var ? stripAppPrefix(e.var, app) : path;
    if (out.has(key)) continue;
    out.set(key, { path, token: t, value: appFree(resolve(t), app), themes: hubSide ? e.themes || {} : {} });
  }
  // final review C1: a hub role with no CSS variable that took the next free name (<path>-2: its path held another app's
  // role) is found also by the path the app gave it ($extensions appPath)
  if (hubSide) {
    for (const r of [...out.values()]) {
      const e = extOf(r.token);
      if (e.var === undefined && typeof e.appPath === 'string' && !out.has(e.appPath)) out.set(e.appPath, r);
    }
  }
  return out;
}

// ---- compare -------------------------------------------------------------------------------------------------------

export function compareHub({ app, tokens, components, themes = {}, share } = {}, hub = {}) {
  const items = [], errors = [];
  const H = hub && hub.exists ? hub : { tokens: null, components: {}, apps: [] };

  // primitives
  const hp = primitives(H.tokens, app);
  for (const [id, a] of primitives(tokens, app)) {
    const h = hp.get(id);
    items.push({ id, kind: 'primitive', group: h ? 'same' : 'new', name: a.name, app: a.value, hub: h ? h.value : null });
  }

  // roles
  const hr = roles(H.tokens, app, true);
  const ar = roles(tokens, app, false);
  for (const [key, a] of ar) {
    const id = `role:${a.path}`;
    const h = hr.get(key);
    if (!h) { items.push({ id, kind: 'role', group: 'new', name: a.path, app: norm(a.value), hub: null }); continue; }
    let group = 'same', appV = norm(a.value), hubV = norm(h.value), mode;
    const ae = extOf(a.token), varName = ae.var;
    const missing = [];
    if (appV !== hubV) group = 'diff';
    else for (const [m, hv] of Object.entries(h.themes).sort((x, y) => cmp(x[0], y[0]))) {
      // plan 14 Task 9: a role the hub won carries the hub themes it follows (appThemes = its own, before the win)
      const av = ae.appThemes && ae.themes && ae.themes[m] !== undefined ? ae.themes[m] : themes[m] && varName !== undefined ? themes[m][varName] : undefined;
      if (av === undefined) { missing.push(m); continue; }
      const an = themeHex(av);
      if (an !== norm(hv)) { group = 'diff'; appV = an; hubV = norm(hv); mode = m; break; }
    }
    // plan 14 Task 9: the app side of a role the hub won is the app's own value (ds wrote it as appValue)
    if (group === 'same' && ae.appValue !== undefined) appV = norm(String(ae.appValue));
    const it = { id, kind: 'role', group, name: a.path, app: appV, hub: hubV };
    if (mode) it.mode = mode;
    if (missing.length && group === 'same') it.hubThemes = missing;
    // Task 11 fix 1: the hub's theme values at this compare (next.mjs tells a later hub change from them)
    const hm = Object.entries(h.themes || {}).sort((x, y) => cmp(x[0], y[0]));
    if (hm.length) it.hubModes = Object.fromEntries(hm.map(([m, v]) => [m, norm(v)]));
    // Task 13: the app's own values of the hub's theme modes of the role (its theme pages), kept by the saved choice
    // (hub-choices.mjs); a mode the hub does not have is never part of it (fix M1); always set, {} with no theme page or
    // no hub mode (final review I1: a mode added later is told from the record)
    it.appModes = {};
    if (varName !== undefined) for (const [m] of hm) { const av = themes && themes[m] && themes[m][varName]; if (av !== undefined) it.appModes[m] = themeHex(av); }
    items.push(it);
  }

  // components
  const list = Array.isArray(components) ? components : (components && components.components) || [];
  for (const c of list) {
    const id = `component:${c.name}`;
    const sig = cmpSignature(c, app);
    const h = (H.components || {})[c.name];
    if (!h) { items.push({ id, kind: 'component', group: 'new', name: c.name, app: sig, hub: null }); continue; }
    const as = statesOf(c), hs = statesOf(h);
    const appOnly = as.filter((s) => !hs.includes(s)), hubOnly = hs.filter((s) => !as.includes(s));
    const it = { id, kind: 'component', group: 'same', name: c.name, app: sig, hub: h.sig ?? null };
    if (h.sig !== sig) it.group = 'diff';
    else if (appOnly.length || hubOnly.length) { it.group = 'diff'; it.states = { appOnly, hubOnly }; }
    items.push(it);
  }

  // decision C: shared names never start with an app prefix
  const codes = [...new Set([...(H.apps || []).map((a) => a.app), ...(share ? [app] : [])])].sort();
  const names = share ?? list.map((c) => c.name).filter((n) => !n.startsWith(`${app}-`) && !n.startsWith(`${app}/`));
  for (const n of names) {
    for (const code of codes) {
      if (code === app && !share) continue;
      const pre = n.startsWith(`${code}-`) ? `${code}-` : n.startsWith(`${code}/`) ? `${code}/` : null;
      if (pre) { errors.push(`shared name '${n}' starts with the prefix '${pre}' of app ${code}`); break; }
    }
  }

  // one app code used by two projects
  const by = new Map();
  for (const e of H.apps || []) (by.get(e.app) || by.set(e.app, []).get(e.app)).push(e);
  for (const [code, es] of [...by].sort((a, b) => cmp(a[0], b[0]))) {
    for (let i = 1; i < es.length; i++) errors.push(`app code ${code} is used by ${es[0].project} and ${es[i].project}`);
  }
  return { items, errors };
}
