#!/usr/bin/env node
// Answer server (R88): open design-system.html of a ds.mjs run in the browser and save the answers picked there into
// the rules file, so the user never edits vd-rules.json by hand.
//
//   node core/answer.mjs --out <ds output folder> [--rules <vd-rules.json>] [--port <n>] [--no-open]
//   node core/answer.mjs --project <vd-project.json> [options]   (R91: out and rules from the project file)
//
// Reads <out>/design-system.html and <out>/questions.json. Rules file: --rules, else the one the run read (embedded
// in the page, #vd-answer-ctx), else a usage error. A missing rules file is created ({ version: 1, answers: {} }).
// Serves on 127.0.0.1 only (port 0 = any free port, the default) and opens the page unless --no-open.
//   GET  /         -> design-system.html
//   POST /answers  -> body { answers: { [question key]: value } }, content-type application/json. Each key must be a
//                     question of questions.json (an open one, or an answered one to change it); a question with
//                     options takes one of them (compared as strings, saved as the option itself), a free question a
//                     non-empty string of at most 500 characters. All or nothing: one bad answer saves none (400, the
//                     errors listed). Otherwise the answers are merged into the rules file: every other key of the
//                     file (notes, states, other answers) is kept as it was, the old file is copied to <rules>.bak,
//                     the new one is checked with readRules before it replaces the old one. Reply { saved, total,
//                     path, backup }.
// A request whose Host is not this server's address, or whose Origin is another site, is refused (403).
// Runs until Ctrl+C. Exit codes: 2 usage / setup error.
//
// mergeAnswers({ rules, questions, answers }) -> { rules, saved, errors }: the pure merge (rules = the parsed file).
//
// --states (R101): opens <out>/components.html (cmp.mjs) at its states form instead. POST /states -> body
// { states: { pressed: {...}, ... }, approved: true | false }: the `states` section of the rules file is replaced by
// these rules with "approved" set (false: the proposed states are not drawn; the decision is recorded so next.mjs goes
// on), checked with states.mjs stateRules; every other key is kept, <rules>.bak as for the answers.
// It records "decided" (gates.statesKey: the proposed set) and runs cmp again, so components.json follows at once.
// POST /preview -> body { states }: the components page drawn with those rules (the code cmp runs, nothing written).
// mergeStates({ rules, states, approved }) -> { rules, errors }: that pure merge.
//
// --components (R108): opens the components chooser (components-choose.mjs) at /choose: one row per class of the
// draft, the recommended ones ticked. POST /components/check -> body { classes: { [class]: { kind, shapes } } } (the
// ticked ones): what that choice builds { components, variants, instances, layers, names, dropped }, nothing written.
// POST /components/save -> same body: the declarations (declFromChoice) are saved into the project's "components" file
// (checked with readComponentsFile before it replaces the old one, the old one copied to <file>.bak), then cmp runs, so
// components.json follows at once. Reply { path, backup, counts, cmp: { code, lines } }. Needs "components" in the
// project file (or --components <path>).
//
// --ids (plan 6): opens the ID review page (ids-page.mjs) at /ids; the ledger folder is --ids-dir, else the project's
// "ids", else <out>/ids. Needs <out>/ir.json only (no design-system.html, no rules file). The ids step that runs again
// after a list answer reads the hand files of the Figma scan: the project's figma.out, --figma <figma.mjs out folder>,
// else the folder the last ids run used (ids-report.json `figma`). POST /ids/check -> the answers
// of idsPage: the IDs per status after applying them, nothing written. POST /ids/save -> same body: the ledger files that
// change are copied to <file>.bak and rewritten (every proposed ID official); when the body changed lists the ids step
// runs again (new proposed IDs). Reply { saved: [files], rerun, rerunError?, open: { screens: { [code]: n }, components: n }, next }: open = the
// questions still on the page for the ledger read again (ids-page.mjs openQuestions), next = nextSteps(project).next when the
// server has a project (--project), else null. The log says "saved N ledger file(s)" as soon as they are written, then how many
// are open. A bad answer -> 400 with the message, nothing written. Once the ledger is saved the reply is 200: when the
// open questions cannot be counted (e.g. ids-report.json unreadable) open is null and openError the message; when the
// next step cannot be worked out next is null; both are logged.
// --shared (plan 14 Task 8): opens the review page of the shared design system (hub-page.mjs) at /shared; needs a project with
// "shared" and "app" and <out>/shared.json (shared.mjs). GET /shared -> the page (the hub signature at compare, shared.json.hub,
// is recorded in it). POST /shared/check -> body { picks: { [item id]: choice }, figmaMode? } -> { open, impact, added }, nothing
// written. POST /shared/save -> body { sig, picks, figmaMode? }: refused 409 when sig is not shared.json.hub, or when the hub
// folder changed since the compare, or ds ran again since (report.json or tokens.json newer than shared.json): the one
// message hub.mjs hubChangedMessage (names the app that changed the hub last: hub.lock by), the same the page shows as a
// banner (with Submit disabled) when it is opened or reloaded then; the page offers "Create the shared design system from
// this one" when the hub has no token yet (the first app); 400 { error, unanswered: [item id] } when an item
// with no default (Different) has no pick, or the hub has no figma.mode and figmaMode (file | library) is missing, or the choices
// are not allowed; nothing is written then. Otherwise hub.mjs writeHub(files, { expectSig, by: app }) (a missing figma.mode is
// merged into vd-shared.json, other keys kept), the choices file next to the project (writeChoices), and the app ledger to
// <out>/names.json only when that file exists and its content differs. Reply { saved: true, written: <hub files>, sig }.
import { copyFileSync, existsSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readRules, RULES_VERSION } from './rules-file.mjs';
import { readProject, projectDefaults } from './project-file.mjs';
import { stateRules } from './states.mjs';
import { statesKey } from './gates.mjs';
import { timed } from './runs.mjs';

const FREE_MAX = 500;
const BODY_MAX = 1 << 20;
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export function mergeAnswers({ rules, questions, answers }) {
  const errors = [];
  if (!isObj(answers)) return { rules, saved: 0, errors: ['"answers" must be an object'] };
  const byKey = new Map((questions || []).map((q) => [q.key, q]));
  const valid = {};
  for (const [key, a] of Object.entries(answers)) {
    const q = byKey.get(key);
    if (!q) { errors.push(`"${key}" is not a question of this run`); continue; }
    if (Array.isArray(q.options)) {
      const opt = q.options.find((o) => String(o) === String(a));
      if (opt === undefined) errors.push(`"${key}": ${JSON.stringify(a)} is not one of ${q.options.map((o) => JSON.stringify(o)).join(', ')}`);
      else valid[key] = opt;
    } else if (typeof a !== 'string' || !a.trim() || a.length > FREE_MAX) errors.push(`"${key}": a free answer is a non-empty text of at most ${FREE_MAX} characters`);
    else valid[key] = a.trim();
  }
  if (errors.length) return { rules, saved: 0, errors };
  const out = { ...(rules || {}) };
  if (!('version' in out)) out.version = RULES_VERSION;
  out.answers = { ...(isObj(out.answers) ? out.answers : {}), ...valid };
  // version first, as the files are written by hand
  const ordered = { version: out.version, ...out };
  return { rules: ordered, saved: Object.keys(valid).length, errors };
}

export function mergeStates({ rules, states, approved, decided }) {
  const errors = [];
  if (approved !== true && approved !== false) errors.push('"approved" must be true or false');
  if (!isObj(states)) errors.push('"states" must be an object of rules');
  if (errors.length) return { rules, errors };
  const notes = isObj(rules.states) && typeof rules.states.notes === 'string' ? { notes: rules.states.notes } : {};
  const out = { ...rules, states: { approved, ...(typeof decided === 'string' ? { decided } : {}), ...states, ...notes } };
  try { stateRules(out); } catch (e) { return { rules, errors: [e.message] }; }
  return { rules: { version: out.version, ...out }, errors: [] };
}

function saveRules(rulesPath, rules) {
  const tmp = `${rulesPath}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(rules, null, 2)}\n`);
  readRules(tmp); // throws on a file the run would refuse
  let backup = null;
  if (existsSync(rulesPath)) { backup = `${rulesPath}.bak`; copyFileSync(rulesPath, backup); }
  renameSync(tmp, rulesPath);
  return backup;
}

// R108: the declarations file, written as saveRules writes the rules (checked before it replaces the old one)
function saveDecl(path, decl) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(decl, null, 2)}\n`);
  return import('./components.mjs').then(({ readComponentsFile }) => {
    try { readComponentsFile(tmp); } catch (e) { rmSync(tmp, { force: true }); throw e; }
    let backup = null;
    if (existsSync(path)) { backup = `${path}.bak`; copyFileSync(path, backup); }
    renameSync(tmp, path);
    return backup;
  });
}

function readRaw(rulesPath) {
  if (!existsSync(rulesPath)) return { version: RULES_VERSION, answers: {} };
  readRules(rulesPath); // same checks as the run
  return JSON.parse(readFileSync(rulesPath, 'utf8').replace(/^﻿/, ''));
}

export function pageContext(html) {
  const m = /<script type="application\/json" id="vd-answer-ctx">([\s\S]*?)<\/script>/.exec(html);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

// componentsPath: the declarations cmp reads (the project's "components"), for the states preview and the cmp run after
// a states decision (R101)
// idsDir (--ids): the ID ledger folder, served as the ID review page at /ids; idsArgs: the argv of the ids step that runs
// again after the user changed the lists (ids.mjs); idsProject: the project (components false = no components in the preview, as in ids.mjs); figmaOut: the figma.mjs out folder whose hand-<screen>.json files
// the /ids/check preview reads (once at start, again after each /ids/save), else the --figma value of idsArgs;
// GET /ids/shot/<screen code>.png serves the screen picture of ids-shots.mjs (the Figma shot, else the ds image); GET /ids
// gives the page that picture (shots), the list candidates of each screen (ids-ledger listCandidates), the official hand
// IDs a rebuild removed (lost: <figma out>/figma/state.json lostHand, when readable) and the hand files
export function startAnswerServer({ dir, rulesPath, componentsPath = null, chooseCmd = null, idsDir = null, idsArgs = null, idsCmd = null, figmaOut = null, idsProject = null, sharedProject = null, sharedCmd = null, port = 0, host = '127.0.0.1', log = () => {} }) {
  let handCache = null;
  const fOut = figmaOut || (idsArgs && idsArgs.includes('--figma') ? idsArgs[idsArgs.indexOf('--figma') + 1] : null);
  // the ledger, the IR screens and the picture of each ledger screen (ids-shots.mjs), as the ID page and /ids/shot use them
  const idsScreens = async () => {
    const { readLedger } = await import('./ids-ledger.mjs');
    const { screenCode } = await import('./ids-format.mjs');
    const { shotSource } = await import('./ids-shots.mjs');
    const { readHandFiles } = await import('./ids.mjs');
    const ledger = readLedger(idsDir);
    const ip = join(dir, 'ir.json');
    const screens = existsSync(ip) ? JSON.parse(readFileSync(ip, 'utf8').replace(/^\uFEFF/, '')).screens || [] : [];
    if (!handCache) handCache = { v: fOut ? readHandFiles(fOut) : null };
    const hand = handCache.v;
    const shotOf = (code) => {
      const irScreen = screens.find((x) => { try { return screenCode(x.id ?? x.name) === code; } catch { return false; } }) || null;
      return shotSource({ code, raw: irScreen ? String(irScreen.id ?? irScreen.name) : code, dsDir: dir, figmaOut: fOut, ledger: ledger.screens[code], irScreen, hand: hand ? hand[code] || null : null });
    };
    return { ledger, screens, shotOf, hand };
  };
  const cmpArgs = () => ['--ds', dir, ...(componentsPath && existsSync(componentsPath) ? ['--components', componentsPath] : []), ...(existsSync(rulesPath) ? ['--rules', rulesPath] : [])];
  // R108: the chooser reads the ds run as cmp does; the draft (with its advice) is made fresh from the screens
  const chooser = async () => {
    const { loadScreens } = await import('./cmp.mjs');
    const { componentsDraft, readComponentsFile, overridableFrom } = await import('./components.mjs');
    const { declFromChoice, chooserPage, countsOf } = await import('./components-choose.mjs');
    const { loadFacts } = await import('./figma-probe.mjs');
    const { screens } = loadScreens(dir);
    const draft = componentsDraft(screens);
    const facts = loadFacts();
    const overridable = overridableFrom(facts && facts.cmp);
    return {
      page: () => chooserPage({ draft, current: existsSync(componentsPath) ? readComponentsFile(componentsPath) : null, target: componentsPath, cmd: chooseCmd || `node core/answer.mjs --components --out ${dir}` }),
      choose: (classes) => declFromChoice(screens, draft, classes, { overridable }),
      counts: countsOf,
    };
  };
  const jsonBody = (req, res, done) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > BODY_MAX) { req.destroy(); return; } chunks.push(c); });
    req.on('end', () => {
      let b;
      try { b = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (e) { return reply(res, 400, { error: `body is not JSON (${e.message})` }); }
      return done(b);
    });
  };

  // plan 14 Task 8: the shared design system review page
  const shared = !sharedProject ? null : (() => {
    const readReport = () => {
      const f = join(dir, 'shared.json');
      if (!existsSync(f)) throw Object.assign(new Error(`shared.json not found in ${dir} (run: node core/shared.mjs --project <project>)`), { status: 404 });
      return JSON.parse(readFileSync(f, 'utf8').replace(/^﻿/, ''));
    };
    const ctx = async () => {
      const { loadApp } = await import('./shared.mjs');
      const { readHub } = await import('./hub.mjs');
      const hub = readHub(sharedProject.shared);
      const a = loadApp(sharedProject);
      return { hub, components: Object.fromEntries((a.components || []).map((c) => [c.name, c])), app: a };
    };
    // final review I4 / M7: why a Submit would be refused now (null: it would not): the hub changed since the compare, or
    // ds ran again since (report.json / tokens.json newer than shared.json); one message, hub.mjs hubChangedMessage
    const staleWhy = async (report, hub) => {
      const { hubSig, hubChangedMessage } = await import('./hub.mjs');
      const mt = (f) => { try { return statSync(join(dir, f)).mtimeMs; } catch { return 0; } };
      const by = hub.lock && hub.lock.by;
      if (hubSig(sharedProject.shared) !== report.hub) return hubChangedMessage(by);
      const sj = mt('shared.json');
      if (mt('report.json') > sj || mt('tokens.json') > sj) return hubChangedMessage(by);
      return null;
    };
    const emptyHub = (hub) => !hub.exists || !hub.tokens || !Object.values(hub.tokens).some((g) => g && typeof g === 'object' && Object.keys(g).some((k) => !k.startsWith('$')));
    const cleanPicks = (items, picks) => {
      const ok = {};
      const byId = new Map(items.map((i) => [i.id, i]));
      if (isObj(picks)) for (const [id, c] of Object.entries(picks)) { const it = byId.get(id); if (it && typeof c === 'string') ok[id] = c; }
      return ok;
    };
    return {
      async page() {
        const { hubPage, reviewState } = await import('./hub-page.mjs');
        const { readChoices, openItems, CHOICES_FILE } = await import('./hub-choices.mjs');
        const report = readReport();
        const { hub, components } = await ctx();
        const choices = readChoices(join(sharedProject.dir, CHOICES_FILE)).choices;
        const still = new Set(openItems(report.items, choices).map((i) => i.id));
        const picks = Object.fromEntries(Object.entries(choices).filter(([id]) => !still.has(id)).map(([id, c]) => [id, c.choice]));
        const st = reviewState({ items: report.items, picks, hub, app: report.app, components });
        return hubPage({ report, choices, impact: st.impact, sig: report.hub, decl: hub.decl, cmd: sharedCmd || '', first: emptyHub(hub), stale: await staleWhy(report, hub) });
      },
      async check(body) {
        const { reviewState, FIGMA_MODES } = await import('./hub-page.mjs');
        const report = readReport();
        const { hub, components } = await ctx();
        const figmaOk = !!(hub.decl && hub.decl.figma && FIGMA_MODES.includes(hub.decl.figma.mode)) || FIGMA_MODES.includes(body.figmaMode);
        const st = reviewState({ items: report.items, picks: cleanPicks(report.items, body.picks), hub, app: report.app, components, figmaOk });
        return { open: st.open, impact: st.impact, added: st.added };
      },
      async save(body) {
        const { FIGMA_MODES } = await import('./hub-page.mjs');
        const { writeHub, HubLockError } = await import('./hub.mjs');
        const { applyChoices } = await import('./hub-apply.mjs');
        const { CHOICE_DEFAULT, writeChoices, CHOICES_FILE } = await import('./hub-choices.mjs');
        const { ledgerJson } = await import('./names-ledger.mjs');
        const report = readReport();
        const { hub, app } = await ctx();
        if (typeof body.sig === 'string' && body.sig !== report.hub) return { status: 409, body: { error: 'shared.json changed since this page opened: reload the page' } };
        const why = await staleWhy(report, hub);
        if (why) return { status: 409, body: { error: why } };
        const picks = cleanPicks(report.items, body.picks);
        const unanswered = report.items.filter((i) => picks[i.id] === undefined && CHOICE_DEFAULT(i) === undefined).map((i) => i.id);
        const modeSet = hub.decl && hub.decl.figma && FIGMA_MODES.includes(hub.decl.figma.mode);
        const needMode = !modeSet && !FIGMA_MODES.includes(body.figmaMode);
        if (unanswered.length || needMode) {
          const names = [...unanswered.map((id) => report.items.find((i) => i.id === id).name), ...(needMode ? ['Figma set-up'] : [])];
          return { status: 400, body: { error: `${names.length} question${names.length === 1 ? '' : 's'} not answered (${names.join(', ')})`, unanswered: [...unanswered, ...(needMode ? ['figma-mode'] : [])] } };
        }
        let r;
        try {
          r = applyChoices({ hub, app: report.app, project: app, items: report.items, picks, today: new Date().toISOString().slice(0, 10) });
        } catch (e) { return { status: 400, body: { error: e.message, unanswered: [] } }; }
        const files = { ...r.files };
        if (!modeSet) {
          const base = hub.decl || (files['vd-shared.json'] ? JSON.parse(files['vd-shared.json']) : { version: 1 });
          files['vd-shared.json'] = `${JSON.stringify({ ...base, figma: { ...(base.figma || {}), mode: body.figmaMode } }, null, 2)}\n`;
        }
        let w;
        try { w = writeHub(sharedProject.shared, files, { expectSig: report.hub, by: report.app }); } catch (e) { if (e instanceof HubLockError) return { status: 409, body: { error: e.message } }; throw e; }
        writeChoices(join(sharedProject.dir, CHOICES_FILE), { choices: r.app.choices });
        const np = join(dir, 'names.json');
        if (existsSync(np)) { const txt = ledgerJson(r.app.primLedger); if (readFileSync(np, 'utf8') !== txt) writeFileSync(np, txt); }
        return { status: 200, body: { saved: true, written: Object.keys(files).length, sig: w.sig } };
      },
    };
  })();
  const htmlPath = join(dir, 'design-system.html');
  const qPath = join(dir, 'questions.json');
  const reply = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  };
  const server = http.createServer((req, res) => {
    const addr = server.address();
    const allowed = new Set([`127.0.0.1:${addr.port}`, `localhost:${addr.port}`]);
    if (!allowed.has(String(req.headers.host))) return reply(res, 403, { error: 'wrong host' });
    if (req.headers.origin && !allowed.has(String(req.headers.origin).replace(/^https?:\/\//, ''))) return reply(res, 403, { error: 'wrong origin' });
    const path = new URL(req.url, 'http://x').pathname;
    // the shared design system review page (plan 14 Task 8)
    if (shared && req.method === 'GET' && (path === '/shared' || path === '/shared.html')) {
      shared.page().then((html) => reply(res, 200, html, 'text/html; charset=utf-8'), (e) => reply(res, e.status || 500, { error: e.message }));
      return;
    }
    if (shared && req.method === 'POST' && (path === '/shared/check' || path === '/shared/save')) {
      jsonBody(req, res, (b) => shared[path === '/shared/check' ? 'check' : 'save'](isObj(b) ? b : {}).then(
        (out) => (path === '/shared/check' ? reply(res, 200, out) : reply(res, out.status, out.body)),
        (e) => reply(res, e.status || 500, { error: e.message })));
      return;
    }
    // the ID review page
    if (idsDir && req.method === 'GET' && (path === '/ids' || path === '/ids.html')) {
      (async () => {
        const { idsPage } = await import('./ids-page.mjs');
        const { listCandidates } = await import('./ids-ledger.mjs');
        const rp = join(dir, 'ids-report.json');
        const { ledger, screens, shotOf, hand } = await idsScreens();
        const codes = Object.keys(ledger.screens);
        // the official hand IDs a rebuild from the HTML removed (figma.mjs state.json lostHand): their card says so
        let lost = null;
        const fsp = fOut ? join(fOut, 'figma', 'state.json') : null;
        if (fsp && existsSync(fsp)) { try { lost = JSON.parse(readFileSync(fsp, 'utf8')).lostHand || null; } catch { lost = null; } }
        return idsPage({ ledger, report: existsSync(rp) ? JSON.parse(readFileSync(rp, 'utf8')) : null, irScreens: screens,
          shots: Object.fromEntries(codes.map((c) => [c, shotOf(c)])), candidates: Object.fromEntries(codes.map((c) => [c, listCandidates(ledger.screens[c])])),
          hand, lost, cmd: idsCmd || `node core/answer.mjs --ids --out ${dir}` });
      })().then((html) => reply(res, 200, html, 'text/html; charset=utf-8'), (e) => reply(res, 500, { error: e.message }));
      return undefined;
    }
    // the picture of a screen for the ID review page: only a screen code of the ledger (exact match), never a path built from the URL
    const shotM = idsDir && req.method === 'GET' ? /^\/ids\/shot\/([^/]+)\.png$/.exec(path) : null;
    if (shotM) {
      (async () => {
        const { ledger, shotOf } = await idsScreens();
        const code = Object.keys(ledger.screens).find((k) => k === shotM[1]);
        if (!code) return null;
        const r = shotOf(code);
        return r.file ? readFileSync(r.file) : null;
      })().then((buf) => {
        if (!buf) return reply(res, 404, { error: 'no picture for this screen' });
        res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
        return res.end(buf);
      }, (e) => reply(res, 500, { error: e.message }));
      return undefined;
    }
    if (idsDir && req.method === 'POST' && (path === '/ids/check' || path === '/ids/save')) {
      if (!/^application\/json\b/.test(String(req.headers['content-type']))) return reply(res, 415, { error: 'content-type must be application/json' });
      jsonBody(req, res, async (body) => {
        try {
          const { readLedger } = await import('./ids-ledger.mjs');
          const { applyIdsAnswers, saveIdsLedger } = await import('./ids-page.mjs');
          const r = applyIdsAnswers(readLedger(idsDir), body);
          if (path === '/ids/check') {
            // the preview runs the ids step in memory on the answers: ir.json and components.json are read each time
            // (small; the same rule as the ids step: a project with components false has none), the hand files are cached (readHand)
            const { previewIds, readHandFiles, loadComponents } = await import('./ids.mjs');
            const jp = (f) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8').replace(/^\uFEFF/, '')) : null);
            if (!handCache) handCache = { v: fOut ? readHandFiles(fOut) : null };
            const preview = previewIds({ ir: jp(join(dir, 'ir.json')) || { screens: [] }, components: loadComponents({ out: dir, project: idsProject }), ledger: readLedger(idsDir), hand: handCache.v, body });
            return reply(res, 200, { ...r.counts, preview });
          }
          const saved = saveIdsLedger(idsDir, r.ledger);
          handCache = null;
          log(`saved ${saved.length} ledger file(s) into ${idsDir}`);
          const out = { saved, rerun: false };
          if (r.loopsChanged && idsArgs) {
            // the loop answers change which nodes are copies: the ids step runs again, so the new proposed IDs exist
            const { main: idsMain } = await import('./ids.mjs');
            const lines = [];
            const code = await timed('ids', idsArgs, () => idsMain(idsArgs, { log: (x) => lines.push(x), err: (x) => lines.push(x) }));
            for (const l of lines) log(`  ids: ${l}`);
            out.rerun = code === 0;
            if (code) out.rerunError = lines.join(' ');
          }
          // what is still open on the ledger as it is now (after the ids step ran again), and the next step of the project.
          // The ledger is saved already: a failure here is said (openError), never "Not saved"
          try {
            const { openQuestions } = await import('./ids-page.mjs');
            const { ledger, hand } = await idsScreens();
            const rp = join(dir, 'ids-report.json');
            const op = openQuestions({ ledger, report: existsSync(rp) ? JSON.parse(readFileSync(rp, 'utf8')) : null, hand });
            out.open = { screens: Object.fromEntries(Object.entries(op.screens).map(([c, k]) => [c, k.length])), components: op.components.length };
            const left = Object.values(out.open.screens).reduce((n, k) => n + k, 0) + out.open.components;
            if (left) log(`${left} question(s) still open (${[...Object.entries(out.open.screens), ...(out.open.components ? [['components', out.open.components]] : [])].map(([c, k]) => `${c}: ${k}`).join(', ')})`);
          } catch (e) {
            out.open = null;
            out.openError = e.message;
            log(`saved, but could not count the open questions: ${e.message}`);
          }
          out.next = null;
          if (idsProject) {
            try { const { nextSteps } = await import('./next.mjs'); out.next = nextSteps(idsProject).next; } catch (e) { out.next = null; log(`saved, but could not work out the next step: ${e.message}`); }
          }
          return reply(res, 200, out);
        } catch (e) { return reply(res, 400, { error: e.message }); }
      });
      return undefined;
    }
    if (req.method === 'GET' && (path === '/' || path === '/design-system.html') && !existsSync(htmlPath)) return reply(res, 404, { error: 'not found' });
    if (req.method === 'GET' && (path === '/' || path === '/design-system.html')) {
      return reply(res, 200, readFileSync(htmlPath, 'utf8'), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && path === '/components.html' && existsSync(join(dir, 'components.html'))) {
      return reply(res, 200, readFileSync(join(dir, 'components.html'), 'utf8'), 'text/html; charset=utf-8');
    }
    // R108: the components chooser
    if (componentsPath && req.method === 'GET' && (path === '/choose' || path === '/choose.html')) {
      chooser().then((c) => reply(res, 200, c.page(), 'text/html; charset=utf-8'), (e) => reply(res, 500, { error: e.message }));
      return undefined;
    }
    if (componentsPath && req.method === 'POST' && (path === '/components/check' || path === '/components/save')) {
      if (!/^application\/json\b/.test(String(req.headers['content-type']))) return reply(res, 415, { error: 'content-type must be application/json' });
      jsonBody(req, res, async (body) => {
        try {
          const c = await chooser();
          const { decl, found, dropped } = c.choose(body.classes);
          if (path === '/components/check') return reply(res, 200, { ...c.counts(found), dropped });
          const backup = await saveDecl(componentsPath, decl);
          log(`saved ${Object.keys(decl.classes).length} component class(es), ${decl.drop.length} dropped name(s) into ${componentsPath}${backup ? ` (backup ${backup})` : ''}`);
          const { main: cmpMain } = await import('./cmp.mjs');
          const lines = [];
          // R117: logged in runs.jsonl as a cmp run from the command line is
          const code = await timed('cmp', cmpArgs(), () => cmpMain(cmpArgs(), { log: (x) => lines.push(x), err: (x) => lines.push(x) }));
          for (const l of lines) log(`  cmp: ${l}`);
          const built = code ? found : JSON.parse(readFileSync(join(dir, 'components.json'), 'utf8'));
          return reply(res, 200, { path: componentsPath, backup: backup || 'none (new file)', counts: c.counts(built), cmp: { code, lines } });
        } catch (e) { return reply(res, 400, { error: e.message }); }
      });
      return undefined;
    }
    // R101 preview: the components page drawn with these states rules (the code cmp runs), nothing written
    if (req.method === 'POST' && path === '/preview') {
      if (!/^application\/json\b/.test(String(req.headers['content-type']))) return reply(res, 415, { error: 'content-type must be application/json' });
      jsonBody(req, res, async (body) => {
        try {
          const { rules, errors } = mergeStates({ rules: readRaw(rulesPath), states: body.states, approved: false });
          if (errors.length) return reply(res, 400, { error: errors.join('; '), errors });
          const { runComponents } = await import('./cmp.mjs');
          const { readComponentsFile } = await import('./components.mjs');
          const t0 = Date.now();
          const r = runComponents(dir, { decl: readComponentsFile(componentsPath && existsSync(componentsPath) ? componentsPath : null), rules, generated: 'preview (not saved)' });
          return reply(res, 200, { html: r.html, ms: Date.now() - t0 });
        } catch (e) { return reply(res, 400, { error: e.message }); }
      });
      return undefined;
    }
    if (req.method === 'POST' && path === '/states') {
      if (!/^application\/json\b/.test(String(req.headers['content-type']))) return reply(res, 415, { error: 'content-type must be application/json' });
      jsonBody(req, res, async (body) => {
        try {
          const { rules, errors } = mergeStates({ rules: readRaw(rulesPath), states: body.states, approved: body.approved, decided: statesKey(dir) });
          if (errors.length) return reply(res, 400, { error: errors.join('; '), errors });
          const backup = saveRules(rulesPath, rules);
          log(`saved the states rules (${body.approved ? 'approved' : 'not drawn'}) into ${rulesPath}${backup ? ` (backup ${backup})` : ''}`);
          // cmp again right away, so components.json and the page follow the decision (next.mjs goes on)
          const { main: cmpMain } = await import('./cmp.mjs');
          const lines = [];
          // R117: logged in runs.jsonl as a cmp run from the command line is
          const code = await timed('cmp', cmpArgs(), () => cmpMain(cmpArgs(), { log: (x) => lines.push(x), err: (x) => lines.push(x) }));
          for (const l of lines) log(`  cmp: ${l}`);
          return reply(res, 200, { approved: body.approved, path: rulesPath, backup: backup || 'none (new file)', cmp: { code, lines } });
        } catch (e) { return reply(res, 400, { error: e.message }); }
      });
      return undefined;
    }
    if (req.method === 'POST' && path === '/answers') {
      if (!/^application\/json\b/.test(String(req.headers['content-type']))) return reply(res, 415, { error: 'content-type must be application/json' });
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > BODY_MAX) { req.destroy(); return; } chunks.push(c); });
      req.on('end', () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const questions = JSON.parse(readFileSync(qPath, 'utf8'));
          const { rules, saved, errors } = mergeAnswers({ rules: readRaw(rulesPath), questions, answers: body.answers });
          if (errors.length) return reply(res, 400, { error: errors.join('; '), errors });
          const backup = saveRules(rulesPath, rules);
          log(`saved ${saved} answer(s) into ${rulesPath}${backup ? ` (backup ${backup})` : ''}`);
          return reply(res, 200, { saved, total: Object.keys(rules.answers).length, path: rulesPath, backup: backup || 'none (new file)' });
        } catch (e) {
          return reply(res, 400, { error: e.message });
        }
      });
      return undefined;
    }
    return reply(res, 404, { error: 'not found' });
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      ok({ url, server, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

export function openBrowser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }).unref(); } catch { /* the URL is printed anyway */ }
}

const USAGE = 'usage: node core/answer.mjs --out <ds output folder> [--rules <vd-rules.json>] [--states | --components [--components-file <vd-components.json>] | --ids [--ids-dir <folder>] [--figma <figma out folder>] | --shared (needs --project)] [--port <n>] [--no-open]\n       node core/answer.mjs --project <vd-project.json> [options]';

export async function main(argv, { log = (s) => process.stdout.write(`${s}\n`), cwd = process.cwd(), open = openBrowser } = {}) {
  let o;
  try {
    o = parseArgs({ args: argv, options: { out: { type: 'string' }, rules: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, project: { type: 'string' }, states: { type: 'boolean' }, components: { type: 'boolean' }, 'components-file': { type: 'string' }, ids: { type: 'boolean' }, shared: { type: 'boolean' }, 'ids-dir': { type: 'string' }, figma: { type: 'string' } } }).values;
    o.choose = o.components; o.components = o['components-file'];
    if (o.project) {
      const project = readProject(resolve(cwd, o.project));
      Object.assign(o, projectDefaults(project, o, ['out', 'rules', 'components'], { create: ['rules', 'components'] }));
      if (o.ids && o['ids-dir'] === undefined) Object.assign(o, { 'ids-dir': projectDefaults(project, {}, ['ids']).ids });
    }
  } catch (e) { log(`${e.message}\n${USAGE}`); return { code: 2 }; }
  if (!o.out) { log(USAGE); return { code: 2 }; }
  const dir = resolve(cwd, o.out);
  if (o.ids) {
    // the ID review page needs only the ids step's input and ledger
    if (!existsSync(join(dir, 'ir.json'))) { log(`ir.json not found in ${dir} (run ds.mjs first)`); return { code: 2 }; }
    const port0 = o.port === undefined ? 0 : Number(o.port);
    if (!Number.isInteger(port0) || port0 < 0 || port0 > 65535) { log(`bad --port ${o.port}`); return { code: 2 }; }
    const idsDir = resolve(cwd, o['ids-dir'] || join(dir, 'ids'));
    // the hand files of the Figma scan (ids.mjs --figma): --figma, else (no project) the folder the last ids run used
    let figmaOut = o.figma ? resolve(cwd, o.figma) : null;
    if (!figmaOut && !o.project) { try { figmaOut = JSON.parse(readFileSync(join(dir, 'ids-report.json'), 'utf8')).figma || null; } catch { figmaOut = null; } }
    const idsArgs = [...(o.project ? ['--project', resolve(cwd, o.project)] : ['--out', dir, '--ids', idsDir]), ...(figmaOut ? ['--figma', figmaOut] : [])];
    const idsCmd = `node ${fileURLToPath(import.meta.url)} --ids ${o.project ? `--project ${resolve(cwd, o.project)}` : `--out ${dir} --ids-dir ${idsDir}`}${o.figma ? ` --figma ${figmaOut}` : ''}`;
    // with a project and no --figma the ids step takes figma.out from the project; the preview needs the same folder
    let idsProject = null;
    if (o.project) { try { idsProject = readProject(resolve(cwd, o.project)); } catch { idsProject = null; } }
    if (!figmaOut && idsProject) figmaOut = (idsProject.figma && idsProject.figma.out) || null;
    const srv = await startAnswerServer({ dir, rulesPath: join(dir, 'vd-rules.json'), idsDir, idsArgs, idsCmd, figmaOut, idsProject, port: port0, log });
    const url = `${srv.url}ids`;
    log(`the IDs of the ledger in ${idsDir} are made official on Submit`);
    log(`open ${url} : check the sections and the lists, answer the questions, Preview, then Submit; Ctrl+C to stop`);
    if (!o['no-open']) open(url);
    return { code: 0, ...srv, url };
  }
  if (o.shared) {
    // the shared design system review page: the project, <out>/shared.json (shared.mjs), nothing else
    if (!o.project) { log(`--shared needs --project <vd-project.json>\n${USAGE}`); return { code: 2 }; }
    let sp;
    try { sp = readProject(resolve(cwd, o.project)); } catch (e) { log(e.message); return { code: 2 }; }
    if (!sp.shared || !sp.app) { log('the project needs "shared" (the shared design system folder) and "app" (its code)'); return { code: 2 }; }
    if (!existsSync(join(dir, 'shared.json'))) { log(`shared.json not found in ${dir} (run: node core/shared.mjs --project ${resolve(cwd, o.project)})`); return { code: 2 }; }
    const port0 = o.port === undefined ? 0 : Number(o.port);
    if (!Number.isInteger(port0) || port0 < 0 || port0 > 65535) { log(`bad --port ${o.port}`); return { code: 2 }; }
    const srv = await startAnswerServer({ dir, rulesPath: join(dir, 'vd-rules.json'), sharedProject: sp, sharedCmd: `node ${fileURLToPath(import.meta.url)} --project ${resolve(cwd, o.project)} --shared`, port: port0, log });
    const url = `${srv.url}shared`;
    log(`the answers go into the shared design system ${sp.shared} on Submit`);
    log(`open ${url} : answer the Different items, check what changes, then Submit; Ctrl+C to stop`);
    if (!o['no-open']) open(url);
    return { code: 0, ...srv, url };
  }
  for (const f of ['design-system.html', 'questions.json']) {
    if (!existsSync(join(dir, f))) { log(`${f} not found in ${dir} (run ds.mjs with --out ${o.out} first)`); return { code: 2 }; }
  }
  const ctx = pageContext(readFileSync(join(dir, 'design-system.html'), 'utf8'));
  const rulesPath = o.rules ? resolve(cwd, o.rules) : ctx && ctx.rulesPath;
  if (!rulesPath) { log(`no rules file: the run read none, pass --rules <path of vd-rules.json>\n${USAGE}`); return { code: 2 }; }
  try { readRaw(rulesPath); } catch (e) { log(e.message); return { code: 2 }; }
  const port = o.port === undefined ? 0 : Number(o.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { log(`bad --port ${o.port}`); return { code: 2 }; }
  if (o.states && !existsSync(join(dir, 'components.html'))) { log(`components.html not found in ${dir} (run cmp.mjs first)`); return { code: 2 }; }
  if (o.choose && !o.components) { log(`no components file: add "components": "vd-components.json" to the project file (or pass --components-file <path>)\n${USAGE}`); return { code: 2 }; }
  if (o.choose && !existsSync(join(dir, 'ir.json'))) { log(`ir.json not found in ${dir} (run ds.mjs first)`); return { code: 2 }; }
  const self = `node ${fileURLToPath(import.meta.url)} ${o.project ? `--project ${resolve(cwd, o.project)}` : `--out ${dir}`}`;
  const srv = await startAnswerServer({ dir, rulesPath, componentsPath: o.components ? resolve(cwd, o.components) : null, chooseCmd: `${self} --components`, port, log });
  if (o.choose) {
    const url = `${srv.url}choose`;
    log(`the components you tick go into ${resolve(cwd, o.components)}`);
    log(`open ${url} : tick the classes that become components (the recommended ones are ticked), Check, then Submit; Ctrl+C to stop`);
    if (!o['no-open']) open(url);
    return { code: 0, ...srv, url };
  }
  if (o.states) {
    const url = `${srv.url}components.html#states-rules`;
    log(`the states rules go into ${rulesPath}`);
    log(`open ${url} : look at the cells tagged "proposed", then Approve or Do not draw them; Ctrl+C to stop`);
    if (!o['no-open']) open(url);
    return { code: 0, ...srv, url };
  }
  log(`answers go into ${rulesPath}${existsSync(rulesPath) ? '' : ' (created on the first submit)'}`);
  log(`open ${srv.url} , pick the answers, press Submit; Ctrl+C to stop`);
  if (!o['no-open']) open(srv.url);
  return { code: 0, ...srv };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((r) => { if (r.code) process.exit(r.code); }, (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
