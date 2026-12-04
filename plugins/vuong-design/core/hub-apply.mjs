// Apply the user's choices to the shared design system (plan 14 Task 7, spec §5, §7.2, §13; rulings R14-1, R14-5). PURE: no
// file is read or written, no clock; the page server (Task 8) writes what this returns with hub.mjs writeHub.
//
// applyChoices({ hub, app, project, items, picks, today }) -> { files, app: { choices, primLedger } }
//   hub      readHub(dir) (an empty hub: { exists: false, ... }); never changed.
//   app      the app code (A2).
//   project  the app side: { rel, tokens, components, themes, ledger }
//              rel = the project file path relative to the hub, '/' separators (apps.json `project`);
//              tokens = the app's tokens.json; components = enriched components (shared.mjs enrichComponents);
//              themes = { mode: { '--var': hex | [r, g, b, a] } } (shared.mjs loadApp: themeColors of vd-project `themes`);
//              ledger = the app's primitive name ledger (<out>/names.json).
//   items    compareHub items;  picks  { [item id]: choice } (hub-choices.mjs choice ids). A missing pick takes the default of
//            the group (Same shared, New private); a Different item without a pick, or a choice the group does not allow,
//            throws. withDependencies is applied first: a component picked `promote` forces `promote` on the New tokens it
//            binds. A promoted / edited role also takes the primitive it reaches into the hub (the role aliases a hub primitive).
//            Final review C1: the apply never writes into a path that holds a token of another value or var: a promoted
//            role takes the next free name (<path>-2, -3 ...; with no var it keeps the app's path in $extensions appPath,
//            hub-compare.mjs roles matches by it), and `uses`, component binds and the choices follow that name; a ledger
//            primitive (cNN / sNN) whose path is taken throws (names.json out of step with tokens.json).
//   today    the date text written into names.json meta (the caller's date; never read from a clock here).
//   Decision C: compareHub is called with share = the component names picked promote / edit-shared; any error it reports
//   (a shared name with an app prefix, an app code of two projects) throws, nothing is returned.
// files = { [path relative to the hub]: text }: vd-shared.json ({ version: 1 }, only when the hub has none), names.json (hub
//   ledger: a promoted colour / shadow takes the hub's next number through issueNames(..., { by: app, at: today }); numbers
//   already issued never change), tokens.json and tokens.css (shared tokens only, src 'shared'; a hub role keeps only its CSS
//   variable `var`, never the app's `vars` / `aliases`; its themes are in $extensions['vuong-design'].themes = { mode: hex }),
//   components/<name>.json (promote / edit-shared: the app's enriched component as `spec`, `sig` = cmpSignature(spec), `states`,
//   id = componentId(name) of ids-format.mjs, so every app derives the same valid ID;
//   merge-states: the hub entry plus the app's states and their variants), apps.json (this app's entry with `uses`).
//   edit-shared replaces the hub value of the item (base value and every theme the app has); `private` / `drop-states` write
//   nothing to the hub.
// app.choices = { [item id]: { value, hub, choice } } as the page saves them (hub-choices.mjs choiceRecord), made against the
//   compare of the app with the hub AFTER this apply (an item now Same is recorded `shared`, so the next run does not ask again).
// app.primLedger = the app's primitive ledger, unchanged: its names (a promoted value too) stay, so a later run keeps the
//   names of the app's own primitives (§13).
import { compareHub, cmpSignature, primitives, primCat, roles, valueOf, stripAppPrefix } from './hub-compare.mjs';
import { CHOICE_DEFAULT, CHOICE_OPTIONS, withDependencies, choiceRecord } from './hub-choices.mjs';
import { emptyLedger, issueNames, formatName, ledgerJson } from './names-ledger.mjs';
import { registerApp } from './hub-apps.mjs';
import { cssVarName, primitiveCss, aliasPath } from './tokens.mjs';
import { parseColor, toHex } from './color.mjs';
import { componentId } from './ids-format.mjs';

const VD = 'vuong-design';
const cmp = (a, b) => a.localeCompare(b, 'en', { numeric: true });
const clone = (x) => (x === undefined ? x : JSON.parse(JSON.stringify(x)));
const text = (x) => `${JSON.stringify(x, null, 2)}\n`;
const isTok = (o) => o && typeof o === 'object' && '$value' in o;
const ext = (t) => (t && t.$extensions && t.$extensions[VD]) || {};
const ALIAS = /^\{(primitive\.[^}]+)\}$/;
const LEDGER = { color: 'c', shadow: 's' };
const TOKEN_DROP = ['uses', 'nodes', 'screens', 'merged', 'aliases', 'vars'];

function getAt(tokens, path) {
  let g = tokens;
  for (const s of String(path).split('.')) { g = g && typeof g === 'object' ? g[s] : undefined; }
  return isTok(g) ? g : undefined;
}
function setAt(tokens, path, tok) {
  const segs = path.split('.');
  let g = tokens;
  for (const s of segs.slice(0, -1)) g = (g[s] ||= {});
  g[segs[segs.length - 1]] = tok;
}
const sortDeep = (o) => (isTok(o) || !o || typeof o !== 'object' ? o
  : Object.fromEntries(Object.keys(o).sort(cmp).map((k) => [k, k.startsWith('$') ? o[k] : sortDeep(o[k])])));
const stripApp = (p, app) => { const s = p.split('.'); return (s[1] === app && s.length > 2 ? [s[0], ...s.slice(2)] : s).join('.'); };
const catOf = primCat;

export function stateIds(c) {
  if (Array.isArray(c.states)) return c.states.map((s) => (typeof s === 'string' ? s : s.state)).sort();
  const set = new Set();
  for (const v of c.variants || []) if (v.props && v.props.state) for (const s of String(v.props.state).split('+')) set.add(s);
  return [...set].sort();
}

// ---- tokens.css of the hub (same layout as ds tokens.css) -----------------------------------------------------------

export function hubCss(tokens) {
  const lines = [];
  const walk = (g, p, out) => { for (const [k, v] of Object.entries(g || {})) { if (k.startsWith('$')) continue; if (isTok(v)) out.push([`${p}.${k}`, v]); else walk(v, `${p}.${k}`, out); } };
  const prims = [], rs = [];
  walk(tokens.primitive, 'primitive', prims);
  walk(tokens.role, 'role', rs);
  for (const [p, t] of prims) { const c = primitiveCss(p, t); if (c !== null) lines.push(`  ${cssVarName(p)}: ${c};`); }
  for (const [p, t] of rs) {
    const a = aliasPath(t.$value);
    lines.push(`  --role-${cssVarName(p).slice(2)}: ${a ? `var(${cssVarName(a)})` : primitiveCss(p, t)};`);
  }
  return `:root {\n${lines.join('\n')}\n}\n`;
}

// ---- the apply -----------------------------------------------------------------------------------------------------

const themeHex = (v) => (Array.isArray(v) ? toHex({ r: v[0], g: v[1], b: v[2], a: v[3] ?? 1 }) : toHex(parseColor(v)));

export function applyChoices({ hub, app, project, items, picks = {}, today } = {}) {
  const H = hub && hub.exists ? hub : { exists: false, decl: null, tokens: null, names: null, components: {}, apps: [] };
  const comps = Array.isArray(project.components) ? project.components : (project.components && project.components.components) || [];
  const compByName = Object.fromEntries(comps.map((c) => [c.name, c]));
  const itemById = new Map(items.map((i) => [i.id, i]));

  // choices: dependencies first, then defaults; every choice must be one the group allows
  const withDeps = withDependencies(items, picks, compByName).picks;
  const chosen = {};
  for (const it of items) {
    const p = withDeps[it.id] ?? CHOICE_DEFAULT(it);
    if (p === undefined) throw new Error(`${it.id}: no choice made (a Different item has no default)`);
    if (!CHOICE_OPTIONS(it).includes(p)) throw new Error(`${it.id}: choice '${p}' is not allowed for a ${it.group} item (${CHOICE_OPTIONS(it).join(', ')})`);
    chosen[it.id] = p;
  }
  // decision C
  const share = items.filter((i) => i.kind === 'component' && (chosen[i.id] === 'promote' || chosen[i.id] === 'edit-shared')).map((i) => i.name);
  const chk = compareHub({ app, tokens: project.tokens, components: comps, themes: project.themes || {}, share }, H);
  if (chk.errors.length) throw new Error(chk.errors.join('; '));

  const T = clone(H.tokens) || {};
  for (const g of ['primitive', 'role', 'component']) T[g] ||= {};
  let ledger = clone(H.names) || emptyLedger();
  const appTokens = project.tokens;
  const idOfName = new Map([...primitives(appTokens, app)].map(([id, p]) => [p.name, id]));

  // ---- which app primitives must be in the hub, in the order the hub ledger numbers them
  const roleEntry = (tokens, it, hubSide) => {
    for (const e of roles(tokens, app, hubSide).values()) if (e.path === it.name) return e;
    return undefined;
  };
  const roleKey = (e) => { const v = ext(e.token).var; return v ? stripAppPrefix(v, app) : e.path; };
  const finalPrim = (path) => {
    let p = path;
    for (let i = 0; i < 12; i++) {
      const t = getAt(appTokens, p), a = t && aliasPath(t.$value);
      if (!a) break;
      p = a;
    }
    return p.startsWith('primitive.') ? p : null;
  };
  const wanted = new Set();
  for (const it of items) {
    const c = chosen[it.id];
    if (it.kind === 'primitive' && c === 'promote') wanted.add(it.name);
    if (it.kind === 'role' && (c === 'promote' || c === 'edit-shared')) {
      const e = roleEntry(appTokens, it, false);
      const f = e && finalPrim(e.path);
      if (f) wanted.add(f);
    }
  }
  const valueId = (path, tokens, a) => { const t = getAt(tokens, path); const cat = catOf(path, a); return `primitive:${cat}:${valueOf({ ...t, __path: path })}`; };
  const hubIdx = () => primitives(T, app);
  const numbered = new Map(); // `${cat}|${key}` -> hub name
  const ledgerPaths = [...wanted].filter((p) => LEDGER[catOf(p, app)] && getAt(appTokens, p) && !hubIdx().has(valueId(p, appTokens, app)));
  for (const cat of Object.keys(LEDGER)) {
    const keyOf = (p) => valueOf({ ...getAt(appTokens, p), __path: p });
    const rank = (p) => (project.ledger && project.ledger[cat] && project.ledger[cat][keyOf(p)]) || Infinity;
    const keys = [...new Set(ledgerPaths.filter((p) => catOf(p, app) === cat).sort((a, b) => (rank(a) === rank(b) ? cmp(a, b) : rank(a) - rank(b))).map(keyOf))];
    if (!keys.length) continue;
    const r = issueNames(ledger, cat, keys, { by: app, at: today });
    ledger = r.ledger;
    keys.forEach((k, i) => numbered.set(`${cat}|${k}`, formatName(LEDGER[cat], r.numbers[i], r.width)));
  }

  // the hub path of an app primitive, copied into the hub when it is not there
  const ensure = (appPath) => {
    const t = getAt(appTokens, appPath);
    if (!t) return stripApp(appPath, app);
    const cat = catOf(appPath, app);
    if (LEDGER[cat]) {
      const key = valueOf({ ...t, __path: appPath });
      const have = hubIdx().get(`primitive:${cat}:${key}`);
      if (have) return have.name;
      const name = numbered.get(`${cat}|${key}`);
      if (!name) throw new Error(`primitive ${appPath} is not in the shared design system and has no hub name`);
      const path = `primitive.${cat}.${name}`;
      // final review C1: never written over a token the hub has (its ledger would be out of step with its tokens.json)
      if (getAt(T, path)) throw new Error(`primitive ${path} is already in the shared design system with another value: its names.json ledger is out of step with its tokens.json`);
      setAt(T, path, sharedTok(t));
      return path;
    }
    // not a ledger category: the same value already in the hub wins (any path); else the stripped path, or the next free
    // name of that path when another value holds it (tokens.mjs: <name>-2, -3 ...). Never overwrites, never drops.
    const cand = sharedTok(t);
    const base = stripApp(appPath, app);
    const have = hubIdx().get(`primitive:${cat}:${valueOf({ ...cand, __path: base })}`);
    if (have) return have.name;
    let path = base;
    if (getAt(T, path)) {
      const seg = base.split('.'), last = seg.pop(), m = /^(.*)-(\d+)$/.exec(last), stem = m ? m[1] : last;
      for (let i = 2; getAt(T, path); i++) path = [...seg, `${stem}-${i}`].join('.');
    }
    setAt(T, path, cand);
    return path;
  };
  const sharedTok = (t) => {
    const o = { ...clone(t) };
    delete o.$description;
    const e = { ...ext(t) };
    for (const k of TOKEN_DROP) delete e[k];
    o.$extensions = { [VD]: { ...e, src: 'shared' } };
    const fix = (v) => {
      if (typeof v === 'string') { const a = ALIAS.exec(v); return a ? `{${ensure(a[1])}}` : v; }
      if (Array.isArray(v)) return v.map(fix);
      if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)]));
      return v;
    };
    o.$value = fix(o.$value);
    if (typeof o.$extensions[VD].lineHeightToken === 'string') o.$extensions[VD].lineHeightToken = ensure(o.$extensions[VD].lineHeightToken);
    return o;
  };

  // primitives picked promote
  for (const it of items) if (it.kind === 'primitive' && chosen[it.id] === 'promote') ensure(it.name);

  // roles picked promote / edit-shared
  const themesOf = (varName) => {
    const out = {};
    if (varName === undefined) return out;
    for (const [m, vars] of Object.entries(project.themes || {}).sort((a, b) => cmp(a[0], b[0]))) if (vars && vars[varName] !== undefined) out[m] = themeHex(vars[varName]);
    return out;
  };
  const hubRolePath = new Map();
  for (const it of items) {
    if (it.kind !== 'role') continue;
    const c = chosen[it.id];
    const e = roleEntry(appTokens, it, false);
    if (!e) continue;
    const key = roleKey(e);
    const hubE = [...roles(T, app, true).entries()].find(([k]) => k === key);
    if (c === 'promote' || c === 'edit-shared') {
      const f = finalPrim(e.path);
      const val = f ? `{${ensure(f)}}` : clone(e.token.$value);
      const v = ext(e.token).var, themes = themesOf(v);
      let path = c === 'edit-shared' && hubE ? hubE[1].path : it.name;
      const prev = c === 'edit-shared' && hubE ? ext(hubE[1].token) : {};
      const merged = { ...prev.themes, ...themes };
      const mk = (p) => {
        // a role with no CSS variable stored under another path keeps the app's path to be matched by (hub-compare roles)
        const ap = v === undefined ? prev.appPath ?? (p !== it.name ? it.name : undefined) : undefined;
        const o = { $type: e.token.$type, $value: val, $extensions: { [VD]: { ...(v !== undefined ? { var: v } : {}), ...(Object.keys(merged).length ? { themes: merged } : {}), ...(ap !== undefined ? { appPath: ap } : {}), src: 'shared' } } };
        if (e.token.$type === undefined) delete o.$type;
        return o;
      };
      // final review C1: a promoted role never replaces another role of the hub at its path (another app's: roles are
      // matched by var): it takes the next free name, <path>-2, -3 ... (as a non-ledger primitive)
      if (c === 'promote' && getAt(T, path) && JSON.stringify(getAt(T, path)) !== JSON.stringify(mk(path))) {
        const seg = it.name.split('.'), last = seg.pop(), m = /^(.*)-(\d+)$/.exec(last), stem = m ? m[1] : last;
        for (let i = 2; getAt(T, path); i++) path = [...seg, `${stem}-${i}`].join('.');
      }
      setAt(T, path, mk(path));
      hubRolePath.set(it.id, path);
    } else if (hubE) hubRolePath.set(it.id, hubE[1].path);
  }

  // components
  const hubNameOf = (p) => {
    if (p.startsWith('primitive.')) {
      const t = getAt(appTokens, p);
      const have = t ? hubIdx().get(valueId(p, appTokens, app)) : null;
      return have ? have.name : stripApp(p, app);
    }
    if (p.startsWith('role.')) {
      const path = stripAppPrefix(p, app);
      if (hubRolePath.has(`role:${path}`)) return hubRolePath.get(`role:${path}`);
      const e = [...roles(appTokens, app, false).values()].find((x) => x.path === path);
      const h = e && roles(T, app, true).get(roleKey(e));
      return h ? h.path : path;
    }
    return /^component\./.test(p) ? stripAppPrefix(p, app) : p;
  };
  const bound = new Set();
  const collect = (n) => { for (const v of Object.values((n && n.bind) || {})) if (typeof v === 'string' && /^(role|primitive)\./.test(v)) bound.add(v); for (const k of (n && n.kids) || []) collect(k); };  const remapBind = (b) => (b ? Object.fromEntries(Object.entries(b).map(([k, v]) => [k, typeof v === 'string' ? hubNameOf(v) : v])) : b);
  const remapNode = (n) => {
    if (!n || typeof n !== 'object') return n;
    const o = { ...n };
    if (o.bind) o.bind = remapBind(o.bind);
    if (o.kids) o.kids = o.kids.map(remapNode);
    return o;
  };
  const specOf = (c) => ({
    kind: c.kind ?? null, axes: [...(c.axes || [])], props: clone(c.props || []),
    variants: (c.variants || []).map((v) => ({ props: clone(v.props || {}), ...(v.bind && Object.keys(v.bind).length ? { bind: clone(v.bind) } : {}) })),
    ...(c.template ? { template: remapNode(clone(c.template)) } : {}),
  });
  const files = {};
  const compFile = (name, e) => { files[`components/${name}.json`] = text(e); };
  const hubComps = { ...H.components };
  for (const it of items) {
    if (it.kind !== 'component') continue;
    const c = chosen[it.id], mine = compByName[it.name];
    if ((c === 'promote' || c === 'edit-shared') && mine) {
      const spec = specOf(mine);
      bound.clear(); collect(spec.template);
      for (const b of [...bound].sort(cmp)) if (!getAt(T, b)) throw new Error(`component ${it.name} binds ${b}, which the shared design system will not contain after this apply`);
      const e = { v: 1, name: it.name, id: componentId(it.name, new Set()), decl: { kind: mine.kind ?? null, axes: [...(mine.axes || [])] }, sig: cmpSignature(spec), spec, by: app, states: stateIds(mine) };
      hubComps[it.name] = e; compFile(it.name, e);
    } else if (c === 'merge-states' && mine && hubComps[it.name]) {
      const prev = hubComps[it.name], states = [...new Set([...(prev.states || []), ...stateIds(mine)])].sort();
      const spec = clone(prev.spec) || specOf(mine);
      const have = new Set((spec.variants || []).map((v) => JSON.stringify(v.props)));
      const add = specOf(mine).variants.filter((v) => !have.has(JSON.stringify(v.props)) && String(v.props.state || '').split('+').some((s) => (it.states?.appOnly || []).includes(s)));
      spec.variants = [...(spec.variants || []), ...add];
      const e = { ...prev, states, spec };
      hubComps[it.name] = e; compFile(it.name, e);
    }
  }

  // uses of this app
  const usesT = new Set(), usesC = new Set();
  const hubIx = hubIdx();
  for (const it of items) {
    const c = chosen[it.id];
    if (!['shared', 'promote', 'edit-shared', 'merge-states', 'drop-states'].includes(c)) continue;
    if (it.kind === 'component') usesC.add(it.name);
    else if (it.kind === 'role') { const p = hubRolePath.get(it.id); if (p) usesT.add(p); }
    else { const p = hubNameOf(it.name); const h = hubIx.get(it.id); usesT.add(h ? h.name : p); }
  }

  const sorted = sortDeep(T);
  files['tokens.json'] = text(sorted);
  files['tokens.css'] = hubCss(sorted);
  files['names.json'] = ledgerJson(ledger);
  files['apps.json'] = text({ v: 1, apps: registerApp(H.apps || [], { app, project: project.rel, uses: { tokens: [...usesT].sort(cmp), components: [...usesC].sort(cmp) } }) });
  if (!H.decl) files['vd-shared.json'] = text({ version: 1 });

  // choices as the next compare will see them
  const after = {
    exists: true, decl: H.decl || { version: 1 }, tokens: sorted, names: ledger, components: hubComps,
    apps: JSON.parse(files['apps.json']).apps, lock: null, figmaState: null,
  };
  const next = compareHub({ app, tokens: project.tokens, components: comps, themes: project.themes || {} }, after);
  const choices = {};
  for (const it of next.items) {
    const was = itemById.get(it.id);
    let c = was ? chosen[it.id] : undefined;
    if (['promote', 'edit-shared', 'merge-states'].includes(c)) c = 'shared';
    if (c === undefined || !CHOICE_OPTIONS(it).includes(c)) continue;
    choices[it.id] = choiceRecord(it, c);
  }
  return { files, app: { choices, primLedger: clone(project.ledger) } };
}
