#!/usr/bin/env node
// Design-system CLI (plan 2, Task 9): the plan-1 layout run plus inventory -> normalize -> apply-norm -> norm proxy
// verification -> tokens -> coverage -> design-system.html.
//
//   node core/ds.mjs --html <file> --root <selector> --out <dir> [--rules <vd-rules.json>] [--names <vd-names.json>]
//        [every option of layout.mjs]
//   node core/ds.mjs --corpus <corpus.json> [--corpus-dir <dir>] --out <dir> [same options]
//
// Rules file: --rules, else vd-rules.json in the current working directory when it exists, else none (every question
// stays 'ask': the safe mode of spec §15). Names file: --names, else vd-names.json in the current working directory
// when it exists. Both are only read, never written (a draft of the open answers goes to <out>/vd-rules.draft.json).
//
// Per HTML file (normalisation runs over all the screens of the file, since roles and scales are file-wide):
//   capture + infer + figma-model of every screen -> inventory -> normalize(rules) -> applyNorm per screen -> each
//   screen verified by runScreen(..., { norm }) when its target has at least one applied record (else the plan-1 run;
//   with --mutate the mutations get the norm too: normSilent / normWrongValue) -> buildTokens(names) -> coverage.
// Writes into --out (corpus mode: into <out>/<file stem>/, one design system per HTML file; report.json and
// report.html cover all files, as layout.mjs): everything layout.mjs writes (ir.json, spec-<id>.json, report.json,
// report.html), plus tokens.json (DTCG), tokens.css, token-map.json (per screen and node: property -> token path, see
// tokenMap in tokens.mjs), normalisation.json ({ entries, counts, unparsed, stale, rules }),
// questions.json (normalize questions, then the §8.4 project confirmations), vd-rules.draft.json (rulesTemplate of the
// open questions), coverage.json, spec-norm-<id>.json (the target spec of each screen, compact JSON),
// screen-<id>.png (the picture of each screen at width A, for the ID review page; the screen-*.png of screens no longer
// in the run are deleted), design-system.html and names.json (0.11.1, names-ledger.mjs: the primitive colour / shadow
// names issued in this folder, so a later run or version gives a value the same cNN / sNN; read at setup, before any
// output; without it the folder's tokens.json, if any, seeds it; rewritten only when it changes; not a next.mjs input). tokens.json, tokens.css, token-map.json, normalisation.json, questions.json, vd-rules.draft.json and
// coverage.json are deterministic (no clock; the order of screens does not matter).
// --project with a Figma source (plan 10): layout.mjs reads <out>/source (pipeline-figma.mjs) instead of capturing; no
// browser, no lint; screens[i].darkMode comes from the Figma read; design-system.html has no before / after crops.
// screens[i].darkMode (coverage, §8.4) = the page CSS has a prefers-color-scheme media query: the HTML file's text and
// the local stylesheets it links (<link rel="stylesheet" href> relative to the file; remote ones are not read).
// plan 14 (only with --shared <hub dir> --app <code>, from the project's "shared" / "app"; without them every output is
// the 0.11.1 one): the hub (hub.mjs readHub) and the saved choices (vd-shared-choices.json next to the project file, else
// in the current folder) are read at setup, never written. sharedDesign (below) gives: HUB_NEAR questions (a colour near
// a hub colour, the hub value recommended), entries source 'hub' (a role shared before and changed in the hub since: the
// hub value wins; design-system.html lists them under HUB, source shared design system), a merged tokens.json (shared
// tokens under the hub names, src 'shared'; private ones src <app>, primitives under primitive.<app>.*), token-map.json
// and tokens.css with the same names. names.json stays the app ledger (0.11.1). A Figma-source app gets no hub entries:
// normalisation.json hubPending and design-system.html list the hub values not applied yet.
// Exit codes (as layout.mjs): 0 every screen passes the plan-1 gate (an unexplained root of layer 'norm', i.e. a
// change of the target spec no report entry explains, fails its screen and is never allowlistable) and no mutation
// was missed; 1 otherwise; 2 usage / setup error (bad rules or names file, an answer that is not an option). Open
// questions never make the run fail ("run everything, review later"); the last line gives their number.
import { existsSync, readFileSync, writeFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main as layoutMain, UsageError } from './layout.mjs';
import { inventory } from './inventory.mjs';
import { normalize, hubEntries } from './normalize.mjs';
import { applyNorm } from './apply-norm.mjs';
import { readRules, rulesTemplate } from './rules-file.mjs';
import { readNames } from './names-file.mjs';
import { buildTokens, tokenMap, ledgerFromTokens, aliasPath, shadowComputedCss } from './tokens.mjs';
import { readLedger, writeLedger } from './names-ledger.mjs';
import { coverage, loadChecklist, projectQuestions } from './coverage.mjs';
import { renderDsReport, typeSamples } from './ds-report.mjs';
import { answerImpact } from './report-html.mjs';
import { specJson } from './pipeline.mjs';
import { timed } from './runs.mjs';
import { rulesDsKey } from './gates.mjs';
import { readProject } from './project-file.mjs';
import { readHub } from './hub.mjs';
import { compareHub, primitives, roles, stripAppPrefix } from './hub-compare.mjs';
import { readChoices, openItems, CHOICE_DEFAULT, CHOICES_FILE, valueSig, themesKept } from './hub-choices.mjs';
import { parseColor, toHex } from './color.mjs';
import { appThemes } from './shared.mjs';

export const DS_USAGE = `usage: node core/ds.mjs --html <file> --root <selector> --out <dir> [--rules <json>] [--names <json>] [layout options]
       node core/ds.mjs --corpus <corpus.json> [--corpus-dir <dir>] --out <dir> [--rules <json>] [--names <json>] [layout options]
       node core/ds.mjs --project <vd-project.json> [any option, overriding the project file]
options: --rules <json> (default ./vd-rules.json when present) --names <json> (default ./vd-names.json when present)
         --widen <sel> --name <sel> --widen-by <px> --viewport <px> --tol-frame <px> --tol-text <px> --tol-model <px>
         --no-webfonts --allowlist <json> --mutate --mutate-sample <n>
         --shared <hub dir> --app <code> (plan 14; from the project's "shared" / "app")`;

const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');
const json = (x) => `${JSON.stringify(x, null, 1)}\n`;
const isOpen = (q) => q.answered === undefined && !q.resolved;

// dark mode in the page CSS: the HTML text and its local linked stylesheets
export function hasDarkMode(htmlPath) {
  const html = readFileSync(htmlPath, 'utf8');
  const re = /prefers-color-scheme\s*:\s*dark/i;
  if (re.test(html)) return true;
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/rel\s*=\s*["']?stylesheet/i.test(tag)) continue;
    const href = /href\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!href || /^[a-z]+:|^\/\//i.test(href[1])) continue;
    const p = resolve(dirname(htmlPath), href[1].split(/[?#]/)[0]);
    if (existsSync(p) && re.test(readFileSync(p, 'utf8'))) return true;
  }
  return false;
}

// The design system of one HTML file. items = [{ screen, spec (modelled) }] in any order; rules = readRules(),
// names = readNames(). Pure and deterministic. Returns { inv, norm, targets: { [screen id]: { spec, applied } },
// built (buildTokens), cov, questions, draft, stale }.
export function designSystem(items, { rules = { version: 1, answers: {} }, names = {}, checklist = loadChecklist(), ledger = null, shared = null } = {}) {
  const pairs = items.map(({ screen, spec }) => ({ screen, spec }));
  const inv = inventory(pairs);
  let norm = shared ? normalize(inv, rules, { hub: { colors: hubColors(shared.hub, shared.app) } }) : normalize(inv, rules);
  let tokOpts = { ledger }, hubPending = null, hubThemes = null;
  if (shared) {
    const sd = sharedDesign(inv, norm.entries, { names, ledger, ...shared, questions: norm.questions });
    norm = { ...norm, entries: sd.entries, questions: sd.questions };
    tokOpts = sd.tokOpts;
    hubPending = sd.pending;
    hubThemes = sd.themeWins;
  }
  const targets = {};
  for (const { screen, spec } of pairs) targets[String(screen.id ?? screen.name)] = applyNorm(spec, norm.entries, String(screen.id ?? screen.name));
  const built = buildTokens(inv, norm.entries, names, tokOpts);
  const screens = pairs.map((p) => p.screen);
  const cov = coverage(checklist, { inv, tokens: built.tokens, screens, rules });
  const pq = projectQuestions({ inv, screens, tokens: built.tokens, rules });
  const questions = [...norm.questions, ...pq];
  const draft = rulesTemplate(questions);
  // answers to the §8.4 confirmations are no normalize question: not stale
  const stale = norm.stale.filter((k) => !pq.some((q) => q.key === k));
  return { inv, norm, targets, built, cov, questions, draft, stale, ledger, tokOpts, hubPending, hubThemes };
}

// plan 14: the colour values of the shared design system (HUB_NEAR questions)
const hubColors = (hub, app) => [...primitives(hub && hub.exists ? hub.tokens : null, app)].filter(([id]) => id.startsWith('primitive:color:')).map(([, p]) => p.value);

// plan 14 (spec §13, decisions G and I, R14-5): the design system of an app with a shared design system. Pure.
// sharedDesign(inv, entries, { names, ledger, app, hub, choices, themes, figma, questions })
//   -> { entries, pending, tokOpts, items, questions, themeWins }
//   entries / questions = normalize() output; hub = readHub(); choices = readChoices() (vd-shared-choices.json); themes =
//   { mode: { '--var': value } } of the project's theme pages; figma = a Figma-source app.
//   1. The app tokens are built and compared with the hub (compareHub). The hub wins for a role item that is Different
//      and whose saved choice is `shared`, only when the app side is unchanged since that choice (record value =
//      valueSig(item)) and the hub side changed (record hub != item.hub); a role Different only in a theme value
//      (item.mode) wins when the record value is the app's base value. A changed app value is left to the review page
//      (the item is open; ds keeps the app value). Task 13: no win either when the record keeps the app's theme values
//      (`themes`) and the app's own theme values now differ (hub-choices.mjs themesKept; an old record without them wins
//      as before). Base value: hubEntries (normalize.mjs) gives colour / number roles
//      answered entries, source 'hub' (a retargeted answered question gets `hub` = the value now applied; a question
//      whose ask entries the hub took over entirely gets resolved and `hub`); Task 12 (user 2026-12-03): typography /
//      shadow roles too (hubValueOf: the hub value resolved from the hub tokens; entries for family, size, weight, line
//      height, letter spacing, box shadow), so spec-norm, verify and design data carry the hub value as tokens.json
//      does; font style and text transform too (review I1, user 2026-12-03). A win whose hub value does not read is
//      `pending` (reason 'unreadable') and not applied (the role keeps the app value, as its nodes). Only a colour / number role whose uses
//      no entry can take still gets the hub value in the merged token alone (tokOpts.shared.values / inject: the role
//      aliases the hub primitive, copied in with the tokens it aliases). A Figma-source app gets `pending` for every
//      such item instead (§15.3).
//   2. The tokens are built again with the entries and compared again. An item is shared when the hub won it (step 1),
//      or when it is Same and its choice is `shared` (a saved choice that still matches the item, else the group default:
//      Same shared, New private; a Different item with no choice keeps the app value). tokOpts = { ledger, shared: { app,
//      paths, themes, values?, inject? } } for buildTokens / tokenMap: a shared primitive takes the hub's name (its number
//      in the hub ledger), a shared role the hub's path and themes (Same: the hub themes the app lacks; hub won: every hub
//      theme, and `own` = the app's own value and theme values, kept in the token as appValue / appThemes); every other
//      token is private (tokens.mjs). A win needs only the app side unchanged (record value = valueSig): the record hub
//      is the old hub value, or the hub value the review page saved after an earlier win (the shared step compares the
//      app's own values, so the page saves { value: own, hub: hub value, choice: 'shared' }).
//   items = the compare of step 2. A saved choice is looked up by the item id, for a role also by role:<hub path>.
//   themeWins (final review M8) = [{ path, mode, from, to }]: every theme value of the app a theme-only hub win replaced
//   (from = the app's own value, to = the hub's); design-system.html lists them under Changes applied (HUB-THEME).
export function sharedDesign(inv, entries, { names = {}, ledger = null, app, hub, choices = {}, themes = {}, figma = false, questions = null } = {}) {
  const H = hub && hub.exists ? hub : { exists: false, tokens: null, components: {}, apps: [] };
  const saved = (choices && choices.choices) || choices || {};
  const hubRoles = roles(H.tokens, app, true);
  const roleTokens = (tokens) => {
    const out = new Map(); // item id -> { path, key }
    const walk = (g, p) => {
      for (const [k, v] of Object.entries(g || {})) {
        if (k.startsWith('$') || !v || typeof v !== 'object') continue;
        const path = `${p}.${k}`;
        if (!('$value' in v)) { walk(v, path); continue; }
        const e = (v.$extensions && v.$extensions['vuong-design']) || {};
        const id = `role:${stripAppPrefix(path, app)}`;
        if (!out.has(id)) out.set(id, { path, var: e.var, key: e.var ? stripAppPrefix(e.var, app) : stripAppPrefix(path, app) });
      }
    };
    walk(tokens && tokens.role, 'role');
    return out;
  };
  const compare = (tokens) => compareHub({ app, tokens, components: [], themes }, H).items;
  const recOf = (it, rt) => {
    if (saved[it.id]) return saved[it.id];
    const h = it.kind === 'role' && rt.get(it.id) ? hubRoles.get(rt.get(it.id).key) : null;
    return h ? saved[`role:${h.path}`] : undefined;
  };
  const b0 = buildTokens(inv, entries, names, { ledger });
  const items0 = compare(b0.tokens), rt0 = roleTokens(b0.tokens), appRoles0 = roles(b0.tokens, app, false);
  const hexish = (v) => (typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v) ? toHex(parseColor(v)) : v);
  // the hub wins for a role shared before, only when this app's side is unchanged since that choice and the hub's changed
  // (a value the app changed itself is asked again on the review page; ds keeps the app value meanwhile). A role that
  // differs only in a theme value (base values equal: the record holds the base value) follows the hub's themes.
  const wins = items0.filter((it) => {
    if (it.kind !== 'role' || it.group !== 'diff' || it.states) return false;
    const rec = recOf(it, rt0);
    if (!rec || rec.choice !== 'shared') return false;
    // Task 13 (spec §13): a theme value the app changed itself since the choice is asked again (the app value is kept)
    if (!themesKept(rec, it)) return false;
    // (rec.hub may be the old hub value, or the hub value saved after an earlier win: both mean "follow the hub")
    if (!it.mode) return rec.value === valueSig(it);
    const t = rt0.get(it.id), a = t && appRoles0.get(t.key);
    return !!a && rec.value === hexish(a.value);
  });
  // Task 12: a typography / shadow win carries the hub value its entries write (hubValue, resolved from the hub tokens)
  const baseWins = wins.filter((it) => !it.mode).map((it) => {
    const t = rt0.get(it.id), h = t && hubRoles.get(t.key), hv = h ? hubValueOf(H.tokens, h.token) : undefined;
    return hv === undefined ? it : { ...it, hubValue: hv };
  });
  const he = hubEntries({ inv, entries, map: b0.map, tokens: b0.tokens, wins: baseWins, app, figma });
  const pending = [...he.pending];
  if (figma) for (const it of wins.filter((x) => x.mode)) pending.push({ item: it.id, path: rt0.get(it.id).path, from: it.app, to: it.hub, mode: it.mode, reason: 'figma-source' });
  // a win whose hub value does not read (unreadable) is not applied: the role keeps the app value, as its nodes
  const notApplied = new Set(he.pending.map((p) => p.item));
  const winIds = new Set(figma ? [] : wins.filter((it) => !notApplied.has(it.id)).map((it) => it.id)), overrideIds = new Set(he.override.map((it) => it.id));
  const win0 = new Map(wins.map((it) => [it.id, it]));
  const changed = JSON.stringify(he.entries) !== JSON.stringify(entries);
  const b1 = changed ? buildTokens(inv, he.entries, names, { ledger }) : b0;
  const items = changed ? compare(b1.tokens) : items0, rt = changed ? roleTokens(b1.tokens) : rt0;
  const resolved = {};
  for (const it of items) { const r = recOf(it, rt); if (r) resolved[it.id] = r; }
  const open = new Set(openItems(items, resolved).map((i) => i.id));
  const choice = (it) => (open.has(it.id) ? CHOICE_DEFAULT(it) : resolved[it.id].choice);
  const hubPrims = primitives(H.tokens, app), appPrims = primitives(b1.tokens, app);
  const hubAt = (p) => { const t = String(p).split('.').reduce((g, k) => (g && typeof g === 'object' ? g[k] : undefined), H.tokens); return t && typeof t === 'object' && '$value' in t ? t : null; };
  const paths = {}, themeOf = {}, values = {}, inject = {}, own = {}, themeWins = [];
  // a hub token and every token it aliases (typography parts, its line height token)
  const take = (p) => {
    const t = hubAt(p);
    if (!t || inject[p]) return;
    inject[p] = t;
    const refs = (v) => { if (typeof v === 'string') { const a = aliasPath(v); if (a) take(a); } else if (v && typeof v === 'object') Object.values(v).forEach(refs); };
    refs(t.$value);
    const lh = t.$extensions && t.$extensions['vuong-design'] && t.$extensions['vuong-design'].lineHeightToken;
    if (typeof lh === 'string') take(lh);
  };
  for (const it of items) {
    const win = winIds.has(it.id);
    if (!win && (it.group !== 'same' || choice(it) !== 'shared')) continue;
    if (it.kind === 'primitive') paths[appPrims.get(it.id).name] = hubPrims.get(it.id).name;
    else if (it.kind === 'role') {
      const t = rt.get(it.id), h = t && hubRoles.get(t.key);
      if (!h) continue;
      paths[t.path] = h.path;
      // Same: the hub themes the app lacks; the hub won: every hub theme
      const th = win ? { ...h.themes } : Object.fromEntries((it.hubThemes || []).filter((m) => h.themes[m] !== undefined).map((m) => [m, h.themes[m]]));
      if (Object.keys(th).length) themeOf[h.path] = th;
      if (win) {
        // the app's own value and theme values (before the hub won), for the shared step to compare (hub-compare.mjs)
        const w = win0.get(it.id), t0 = rt0.get(it.id), a0 = t0 && appRoles0.get(t0.key);
        const v = t0 && t0.var, appThemes = {};
        for (const m of Object.keys(h.themes).sort()) {
          const x = v !== undefined && themes[m] ? themes[m][v] : undefined;
          if (x !== undefined) appThemes[m] = Array.isArray(x) ? toHex({ r: x[0], g: x[1], b: x[2], a: x[3] ?? 1 }) : hexish(x);
        }
        own[h.path] = { appValue: w.mode ? hexish(a0.value) : w.app, ...(Object.keys(appThemes).length ? { appThemes } : {}) };
        // final review M8: a theme-only win replaces the app's own theme values: listed in design-system.html, never silent
        if (w.mode) for (const m of Object.keys(appThemes)) if (hexish(String(h.themes[m])) !== appThemes[m]) themeWins.push({ path: h.path, mode: m, from: appThemes[m], to: hexish(String(h.themes[m])) });
      }
      if (overrideIds.has(it.id)) {
        const target = aliasPath(h.token.$value);
        if (!target || !hubAt(target)) throw new Error(`shared: hub role ${h.path} does not alias a token of the shared design system (${JSON.stringify(h.token.$value)})`);
        values[h.path] = target;
        take(target);
      }
    }
  }
  let qs = questions;
  if (questions) {
    qs = questions.map((q) => {
      if (he.retargeted[q.key] !== undefined) return { ...q, hub: he.retargeted[q.key] };
      if (he.settled[q.key] !== undefined && q.answered === undefined) return { ...q, resolved: true, hub: he.settled[q.key] };
      return q;
    });
  }
  const shared = { app, paths, themes: themeOf, ...(Object.keys(values).length ? { values, inject } : {}), ...(Object.keys(own).length ? { own } : {}) };
  return { entries: he.entries, pending, tokOpts: { ledger, shared }, items, questions: qs, themeWins };
}

// plan 14 Task 12: the value hub entries write for a hub typography / shadow role token (aliases followed in the hub
// tokens): typography -> { family, size, weight, style, lineHeight (px), letterSpacing, transform }, shadow -> the
// box-shadow CSS in Chrome's computed form (tokens.mjs shadowComputedCss; an unparsed hub shadow: its raw CSS);
// undefined for any other kind or a value that does not read.
export function hubValueOf(tokens, token) {
  const at = (p) => { const t = String(p).split('.').reduce((g, k) => (g && typeof g === 'object' ? g[k] : undefined), tokens); return t && typeof t === 'object' && '$value' in t ? t : null; };
  const deref = (t) => { for (let i = 0; t && i < 8 && aliasPath(t.$value); i++) t = at(aliasPath(t.$value)); return t; };
  const t = deref(token);
  if (!t) return undefined;
  const e = (t.$extensions && t.$extensions['vuong-design']) || {};
  if (t.$type === 'shadow') return t.$value && typeof t.$value === 'object' ? shadowComputedCss(t.$value) : undefined;
  if (t.$type === undefined && typeof e.raw === 'string') return e.raw;
  if (t.$type !== 'typography' || !t.$value || typeof t.$value !== 'object') return undefined;
  const part = (v) => { const x = aliasPath(v) ? deref(at(aliasPath(v))) : null; return x ? x.$value : v; };
  const px = (v) => (v && typeof v === 'object' && typeof v.value === 'number' && (v.unit || 'px') === 'px' ? v.value : typeof v === 'number' ? v : undefined);
  const fam = part(t.$value.fontFamily), size = px(part(t.$value.fontSize)), weight = Number(part(t.$value.fontWeight));
  const ls = t.$value.letterSpacing === undefined ? 0 : px(part(t.$value.letterSpacing));
  const lhTok = typeof e.lineHeightToken === 'string' ? at(e.lineHeightToken) : null;
  const lh = typeof e.lineHeightPx === 'number' ? e.lineHeightPx : lhTok ? px(lhTok.$value) : typeof t.$value.lineHeight === 'number' && size !== undefined ? Math.round(t.$value.lineHeight * size * 100) / 100 : undefined;
  const family = Array.isArray(fam) ? fam[0] : fam;
  if (typeof family !== 'string' || size === undefined || !Number.isFinite(weight) || lh === undefined || ls === undefined) return undefined;
  return { family, size, weight, style: e.fontStyle || 'normal', lineHeight: lh, letterSpacing: ls, transform: e.textTransform || 'none' };
}

// 0.11.1: the name ledger of a ds output folder: <dir>/names.json; without it, seeded from the tokens.json an earlier
// run (or version) wrote there (its primitive names, renames of `names` followed back); null for a new folder.
// A names.json that does not read throws (setup: exit 2).
export function loadNamesLedger(dir, names = {}, app = null) {
  const led = readLedger(join(dir, 'names.json'));
  if (led) return led;
  const tj = join(dir, 'tokens.json');
  if (!existsSync(tj)) return null;
  let tokens;
  try { tokens = JSON.parse(readFileSync(tj, 'utf8')); } catch { return null; }
  // plan 14: a merged tokens.json keeps the app's own numbers under primitive.<app> (shared ones carry hub numbers)
  if (app && tokens && tokens.primitive && tokens.primitive[app]) return ledgerFromTokens({ primitive: tokens.primitive[app] }, {});
  return ledgerFromTokens(tokens, names);
}

// before / after crops for design-system.html: the first node of each applied entry, source page vs norm proxy at A
async function changeCrops(browser, entries, res, limit = 60) {
  // plan 10: a Figma source has no norm proxy to picture (and no browser): no crops
  if (res.screens.some((e) => e.report.figmaSource)) return [];
  const { cutImages } = await import('./report-html.mjs');
  const byScreen = new Map(res.screens.map((e) => [String(e.screen.id ?? e.screen.name), e]));
  const jobs = [], refs = [];
  const PAD = 8;
  for (const en of entries) {
    if (refs.length >= limit) break;
    if (en.status !== 'auto' && en.status !== 'answered') continue;
    const at = en.nodes.find((n) => byScreen.get(String(n.screen))?.norm);
    if (!at) continue;
    const e = byScreen.get(String(at.screen));
    const find = (t) => { if (!t) return null; if (t.id === at.node) return t; for (const k of t.kids || []) { const r = find(k); if (r) return r; } return null; };
    const src = find(e.screen.tree)?.rA, box = e.norm.A.boxes[at.node];
    if (!src || !box || !e.norm.A.png) continue;
    const x0 = Math.min(src[0], box[0]) - PAD, y0 = Math.min(src[1], box[1]) - PAD;
    const win = [x0, y0, Math.max(src[0] + src[2], box[0] + box[2]) + PAD - x0, Math.max(src[1] + src[3], box[1] + box[3]) + PAD - y0];
    refs.push({ entry: en.id, s: jobs.push({ png: e.screen.png[0], win, mark: src, minOut: 64 }) - 1, n: jobs.push({ png: e.norm.A.png, win, mark: box, minOut: 64 }) - 1 });
  }
  const urls = await cutImages(browser, jobs);
  return refs.map((r) => ({ entry: r.entry, src: urls[r.s], norm: urls[r.n] }));
}

export const DS_EXT = {
  usage: DS_USAGE,
  options: { rules: { type: 'string' }, names: { type: 'string' }, shared: { type: 'string' }, app: { type: 'string' } },
  async setup(o, deps = {}, jobs = []) {
    const cwd = deps.cwd || process.cwd();
    const pick = (given, file) => (given ? resolve(cwd, given) : existsSync(join(cwd, file)) ? join(cwd, file) : null);
    const rulesPath = pick(o.rules, 'vd-rules.json'), namesPath = pick(o.names, 'vd-names.json');
    if (o.rules && !existsSync(rulesPath)) throw new UsageError(`rules file not found: ${rulesPath}`);
    if (o.names && !existsSync(namesPath)) throw new UsageError(`names file not found: ${namesPath}`);
    const rules = readRules(rulesPath), names = readNames(namesPath), checklist = loadChecklist();
    // plan 14: an app with a shared design system (project "shared" / "app", or --shared / --app)
    let shared = null;
    if (o.shared !== undefined || o.app !== undefined) {
      if (!o.shared || !o.app) throw new UsageError('--shared <hub dir> and --app <code> go together');
      if (!/^[A-Za-z][A-Za-z0-9]{0,7}$/.test(o.app)) throw new UsageError(`--app ${o.app}: a letter then letters or digits, at most 8 characters`);
      const project = o.project ? readProject(resolve(cwd, o.project)) : null;
      let themes = {};
      try { themes = appThemes(project && project.themes); } catch (e) { throw new UsageError(e.message); }
      shared = { app: o.app, hub: readHub(resolve(cwd, o.shared)), choices: readChoices(join(project ? project.dir : cwd, CHOICES_FILE)), themes };
    }
    // 0.11.1: one name ledger per output folder (corpus: per file), read before any output is written
    const ledgers = new Map((jobs || []).map((j) => [j.path, o.out ? loadNamesLedger(join(o.out, j.dir || ''), names, shared ? shared.app : null) : null]));
    return { rules, names, checklist, ledgers, shared, rulesPath, namesPath, project: o.project ? resolve(o.project) : null, files: new Map(), open: 0, args: { rules: rulesPath, names: namesPath, ...(rulesPath ? { rulesKey: rulesDsKey(rulesPath) } : {}) } };
  },
  normalize(job, items, state) {
    // plan 10: a Figma source carries darkMode on each screen (a variable collection with a second mode); no HTML to read
    if (job.source !== 'figma') {
      const dark = hasDarkMode(job.path);
      for (const it of items) it.screen.darkMode = dark;
    }
    const shared = state.shared ? { ...state.shared, figma: job.source === 'figma' } : null;
    const ds = designSystem(items.map((it) => ({ screen: it.screen, spec: it.modelled.spec })), { ...state, shared, ledger: state.ledgers ? state.ledgers.get(job.path) : null });
    state.files.set(job.path, ds);
    // m8: verify cross-checks every applied record against the entries
    return items.map((it) => ({ ...ds.targets[String(it.screen.id ?? it.screen.name)], entries: ds.norm.entries }));
  },
  async afterFile({ job, res, dir, browser, state, views = [] }) {
    const ds = state.files.get(job.path);
    const { norm, built, cov, questions, draft } = ds;
    // R97: an applied answer that a failing finding names spoils the UI: listed per answer (question key, or the rule of
    // an automatic change), set on its question (breaks) and logged, so the answer is changed instead of the picture approved
    const byId = new Map(norm.entries.map((e) => [e.id, e]));
    const impact = new Map();
    for (const r of answerImpact(views)) {
      const e = byId.get(r.entry); if (!e) continue;
      const key = e.question || `${e.code} (automatic)`;
      const x = impact.get(key) || { answer: key, code: e.code, changes: new Set(), screens: new Set(), findings: 0 };
      x.changes.add(`${e.prop} ${e.from} → ${e.to}`); for (const sc of r.screens) x.screens.add(sc); x.findings += r.findings;
      impact.set(key, x);
    }
    const nat = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
    const layoutImpact = [...impact.values()].map((x) => ({ ...x, changes: [...x.changes].sort(nat), screens: [...x.screens].sort(nat) }))
      .sort((a, b) => b.screens.length - a.screens.length || nat(a.answer, b.answer));
    for (const q of questions) { const x = impact.get(q.key); if (x) q.breaks = { screens: [...x.screens].sort(nat), findings: x.findings }; }
    for (const e of res.screens) writeFileSync(join(dir, `spec-norm-${safe(e.report.id)}.json`), specJson(e.target ? e.target.spec : e.modelled.spec));
    // the picture of each screen at width A (the ID review page draws it); files of screens that are gone are removed
    const shots = new Set();
    for (const e of res.screens) {
      const png = e.screen.png && e.screen.png[0];
      if (!png) continue;
      const f = `screen-${safe(e.report.id)}.png`;
      writeFileSync(join(dir, f), png); shots.add(f);
    }
    for (const f of readdirSync(dir)) if (/^screen-.+\.png$/.test(f) && !shots.has(f)) rmSync(join(dir, f), { force: true });
    writeFileSync(join(dir, 'tokens.json'), json(built.tokens));
    writeFileSync(join(dir, 'tokens.css'), built.css);
    writeFileSync(join(dir, 'token-map.json'), json(tokenMap(ds.inv, built.tokens, norm.entries, state.names, ds.tokOpts)));
    writeLedger(join(dir, 'names.json'), built.ledger);
    writeFileSync(join(dir, 'normalisation.json'), json({ entries: norm.entries, counts: norm.counts, unparsed: norm.unparsed, stale: ds.stale, ...(layoutImpact.length ? { layoutImpact } : {}), ...(built.warnings && built.warnings.length ? { warnings: built.warnings } : {}), ...(ds.hubPending && ds.hubPending.length ? { hubPending: ds.hubPending } : {}) }));
    writeFileSync(join(dir, 'questions.json'), json(questions));
    writeFileSync(join(dir, 'vd-rules.draft.json'), json(draft));
    writeFileSync(join(dir, 'coverage.json'), json(cov));
    const samples = typeSamples({ inv: ds.inv, tokens: built.tokens, map: built.map, screens: res.screens.map((e) => ({ screen: e.screen, spec: e.modelled.spec })) });
    const crops = await changeCrops(browser, norm.entries, res);
    writeFileSync(join(dir, 'design-system.html'), renderDsReport({
      tokens: built.tokens, entries: norm.entries, questions, coverage: cov, counts: norm.counts, samples, crops,
      title: `Design system proposal: ${job.file}`, generated: new Date().toISOString(),
      answer: { rulesPath: state.rulesPath, rules: state.rules },
      ...(ds.hubPending && ds.hubPending.length ? { hubPending: ds.hubPending } : {}),
      ...(ds.hubThemes && ds.hubThemes.length ? { hubThemes: ds.hubThemes } : {}),
    }));
    // R106: one count everywhere: the questions of questions.json the answer page shows (normalize questions and the
    // PROJECT confirmations), as next.mjs counts them; changes are counted apart (an answer may change many elements,
    // or none when it keeps the value)
    const openQs = questions.filter(isOpen);
    const open = openQs.length;
    state.open += open;
    const n = (k) => norm.entries.filter((e) => e.status === k).length;
    const normScreens = res.screens.filter((e) => e.report.norm);
    const unexplained = normScreens.reduce((x, e) => x + e.report.norm.unexplained.length, 0);
    state.summary = [...(state.summary || []), { file: job.file, auto: n('auto'), applied: n('answered'), waiting: n('ask'), open,
      confirm: openQs.filter((q) => q.code === 'PROJECT').length, answered: questions.filter((q) => q.answered !== undefined).length, unexplained, layoutImpact }];
  },
  finish({ state, log, pass }) {
    for (const s of state.summary || []) {
      log(`${s.file}: questions ${s.open} open (${s.confirm} of them confirmations), ${s.answered} answered; changes ${s.auto} automatic, ${s.applied} from answers, ${s.waiting} waiting for an answer; ${s.unexplained} unexplained norm root(s)`);
      for (const x of s.layoutImpact || []) log(`  answer ${x.answer} (${x.changes.slice(0, 3).join(', ')}${x.changes.length > 3 ? ', ...' : ''}) is named by ${x.findings} failing finding(s) on ${x.screens.join(', ')}: change that answer rather than approve the pictures`);
    }
    const tool = (f) => `node ${join(dirname(fileURLToPath(import.meta.url)), f)}`;
    if (pass === false) log(`approve findings in the browser: ${tool('approve.mjs')} ${state.project ? `--project ${state.project}` : '--out <output folder> --allowlist <vd-allowlist.json>'}`);
    if (state.open) log(`answer them in the browser: ${tool('answer.mjs')} ${state.project ? `--project ${state.project}` : `--out <output folder>${state.rulesPath ? '' : ' --rules <vd-rules.json>'}`}`);
    log(`${state.open} open question${state.open === 1 ? '' : 's'}${state.rulesPath ? ` (rules: ${state.rulesPath})` : ' (no rules file)'}; draft answers: vd-rules.draft.json in the output folder`);
  },
};

export const main = (argv, deps = {}) => layoutMain(argv, deps, DS_EXT);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  timed('ds', argv, () => main(argv)).then((code) => process.exit(code), (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
