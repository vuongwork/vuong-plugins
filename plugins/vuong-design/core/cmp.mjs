#!/usr/bin/env node
// Component CLI (plan 3b Task 4): the component step after ds.mjs. No browser, no Figma, no model.
//
//   node core/cmp.mjs --ds <ds output dir> [--components <vd-components.json>] [--rules <vd-rules.json>]
//
// Reads from <ds>: ir.json (screens, svgDefs, fontCss), spec-norm-<id>.json, tokens.json, and for a Figma source
// source/decl.json (the component sets read from Figma, ruling R2) under the user's declarations (withFigmaDecl). Declarations: --components,
// else vd-components.json in the current working directory when it exists, else none. Rules: --rules, else
// vd-rules.json in the current working directory when it exists (the same default as ds.mjs). Both are only read.
// Writes into <ds>:
//   components.json          findComponents() result (with overrides per use and detached uses, Task 5)
//                            With a project that has "shared" and "app" (plan 14 Task 10, spec §9.1, R14-5): each component
//                            carries `src`: a shared one (componentSources: Same, or promoted / edited) keeps its name, src
//                            'shared' and hubId (the id of components/<name>.json in the hub, else componentId(name));
//                            a private one is named <app>-<name> (ID C-<app>-<name>), src <app>. states.json follows. Without
//                            "shared" no field is added: the output is byte-equal to 0.11.1.
//   states.json              componentStates() result (proposed states listed even before approval; forFigma() filters)
//   vd-components.draft.json componentsDraft() suggestions
//   vd-rules.draft.json      ds.mjs's draft with a `states` section added (statesDraft) while the rules file has no
//                            approved states; the section is removed once they are approved. Other keys unchanged.
//   tokens.css               the approved state rules as CSS variables (--state-pressed-overlay ...), between
//                            /* vd:states */ markers at the end (replaced on rerun, removed while not approved)
//   coverage.json            ds.mjs's coverage with `components` = { missing: [...], summary } added (replaced on rerun)
//   components.html          the preview page (components-report.mjs)
//   design-system.html       a "Components" summary section with a link, between <!--vd:components--> markers
//                            before </body> (replaced on rerun; the page is left alone when it does not exist)
// Every file but the two HTML pages is deterministic. Exit codes: 0 done; 2 usage / setup error.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { readProject, projectDefaults } from './project-file.mjs';
import { fileURLToPath } from 'node:url';
import { findComponents, componentsDraft, readComponentsFile, overridableFrom } from './components.mjs';
import { loadFacts } from './figma-probe.mjs';
import { componentStates, statesDraft, stateRules, stateCss, STATE_CSS_MARK, colourTokenPaths } from './states.mjs';
import { readRules } from './rules-file.mjs';
import { renderComponents, componentsSummary } from './components-report.mjs';
import { defaultFontMap } from './font-map.mjs';
import { timed } from './runs.mjs';
import { readHub } from './hub.mjs';
import { readChoices, CHOICES_FILE } from './hub-choices.mjs';
import { enrichComponents, componentSources } from './shared.mjs';
import { componentId } from './ids-format.mjs';

export const CMP_USAGE = 'usage: node core/cmp.mjs --ds <ds output dir> [--components <vd-components.json>] [--rules <vd-rules.json>]\n       node core/cmp.mjs --project <vd-project.json> [options]';
class UsageError extends Error {}
const json = (x) => `${JSON.stringify(x, null, 1)}\n`;
const safe = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');
const MARK = /<!--vd:components-->[\s\S]*?<!--\/vd:components-->\n?/;
const readJson = (p, what) => {
  if (!existsSync(p)) throw new UsageError(`${what} not found: ${p}`);
  try { return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, '')); } catch (e) { throw new UsageError(`${p}: not valid JSON (${e.message})`); }
};

// the screens of a ds run: [{ screen: IR screen, spec: its normalised spec }] and the IR (R108: the chooser reads them too).
// plan 10 (ruling R2): a ds run from a Figma source (ir.source 'figma') also gives figmaDecl = <ds>/source/decl.json
// (source.mjs: the component sets of the read screens, vd-components.json `classes` shape), else null.
export function loadScreens(dsDir) {
  const ir = readJson(join(dsDir, 'ir.json'), 'ir.json (pass the --out folder of ds.mjs)');
  const screens = (ir.screens || []).map((s) => {
    const id = String(s.id ?? s.name);
    return { screen: s, spec: readJson(join(dsDir, `spec-norm-${safe(id)}.json`), `spec-norm of screen ${id}`) };
  });
  if (!screens.length) throw new UsageError(`${dsDir}/ir.json has no screens`);
  const declPath = join(dsDir, 'source', 'decl.json');
  const figmaDecl = ir.source === 'figma' && existsSync(declPath) ? readJson(declPath, 'source/decl.json') : null;
  return { ir, screens, figmaDecl };
}

// plan 10: the Figma declarations under the user's: a class the user declares is theirs whole (no field is merged);
// keep / drop are the user's. decl = readComponentsFile() result or undefined; figma = loadScreens figmaDecl or null.
export function withFigmaDecl(decl, figma) {
  if (!figma || !figma.classes || !Object.keys(figma.classes).length) return decl;
  const base = decl || { version: 1, classes: {}, keep: {}, drop: [] };
  return { ...base, classes: { ...JSON.parse(JSON.stringify(figma.classes)), ...base.classes } };
}

// plan 14: names and src of the components of an app with a shared design system. shared = { app, hub, choices }.
// Returns { cmps, states } with the private components renamed (also in nested references, states.json) and sorted again.
export function withSources(cmps, states, specs, dsDir, shared) {
  const mapPath = join(dsDir, 'token-map.json');
  const map = existsSync(mapPath) ? readJson(mapPath) : {};
  const src = componentSources(enrichComponents(cmps, { specs, map }), shared);
  const { app, hub } = shared;
  const rename = (n) => (src[n] === 'private' ? `${app}-${n}` : n);
  const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const components = cmps.components.map((c) => {
    const priv = src[c.name] === 'private';
    const h = hub && hub.components && hub.components[c.name];
    const out = { ...c, name: rename(c.name), src: priv ? app : 'shared' };
    if (!priv && h) out.hubId = h.id || componentId(c.name, new Set());
    out.variants = c.variants.map((v) => (v.nested ? { ...v, nested: Object.fromEntries(Object.entries(v.nested).map(([k, n]) => [k, rename(n)])) } : v));
    return out;
  }).sort(byName);
  const sc = states.components.map((c) => ({ ...c, name: rename(c.name) })).sort(byName);
  const missing = states.missing.map((m) => ({ ...m, component: rename(m.component) }));
  return { cmps: { ...cmps, components }, states: { ...states, components: sc, missing } };
}

export function runComponents(dsDir, { decl, rules, fontMap = defaultFontMap(), generated = '', facts = loadFacts(), shared = null } = {}) {
  const { ir, screens, figmaDecl } = loadScreens(dsDir);
  decl = withFigmaDecl(decl, figmaDecl);
  const tokens = existsSync(join(dsDir, 'tokens.json')) ? readJson(join(dsDir, 'tokens.json')) : null;
  const specs = Object.fromEntries(screens.map((s) => [String(s.screen.id ?? s.screen.name), s.spec]));
  let cmps = findComponents(screens, { decl, overridable: overridableFrom(facts && facts.cmp) });
  let states = componentStates(cmps, { specs, tokens, rules, decl });
  if (shared) ({ cmps, states } = withSources(cmps, states, specs, dsDir, shared));
  const draft = componentsDraft(screens);
  const rulesDraft = statesDraft(rules);
  const html = renderComponents({
    cmps, states, specs, fontMap, draft, rulesDraft, generated, title: `Components: ${ir.file || dsDir}`, tokenPaths: colourTokenPaths(tokens),
    screens: Object.fromEntries(screens.map((s) => [String(s.screen.id ?? s.screen.name), { svgDefs: s.screen.svgDefs || {}, fontCss: s.screen.fontCss || {} }])),
  });
  return { cmps, states, draft, rulesDraft, html, figmaDecl };
}

export async function main(argv, deps = {}) {
  const log = deps.log || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.err || ((s) => process.stderr.write(`${s}\n`));
  try {
    let o;
    try { o = parseArgs({ args: argv, options: { ds: { type: 'string' }, components: { type: 'string' }, rules: { type: 'string' }, project: { type: 'string' } }, strict: true, allowPositionals: false }).values; } catch (e) { throw new UsageError(e.message); }
    // R91: --project gives ds (the project's out), components and rules (when those files exist)
    let shared = null;
    if (o.project) {
      try {
        const project = readProject(resolve(deps.cwd || process.cwd(), o.project));
        Object.assign(o, projectDefaults(project, o, ['ds', 'components', 'rules']));
        if (project.shared && project.app) shared = { app: project.app, hub: readHub(project.shared), choices: readChoices(join(project.dir, CHOICES_FILE)) };
      } catch (e) { throw new UsageError(e.message); }
    }
    if (!o.ds) throw new UsageError('--ds is required');
    const cwd = deps.cwd || process.cwd();
    const pick = (given, file) => (given ? resolve(cwd, given) : existsSync(join(cwd, file)) ? join(cwd, file) : null);
    const declPath = pick(o.components, 'vd-components.json'), rulesPath = pick(o.rules, 'vd-rules.json');
    if (o.components && !existsSync(declPath)) throw new UsageError(`components file not found: ${declPath}`);
    if (o.rules && !existsSync(rulesPath)) throw new UsageError(`rules file not found: ${rulesPath}`);
    let decl, rules;
    try { decl = readComponentsFile(declPath); rules = readRules(rulesPath); stateRules(rules); } catch (e) { throw new UsageError(e.message); }
    const ds = resolve(cwd, o.ds);
    let r;
    try { r = runComponents(ds, { decl, rules, fontMap: deps.fontMap, generated: deps.generated ?? new Date().toISOString(), shared }); } catch (e) { throw e instanceof UsageError ? e : new UsageError(e.message); }
    const { cmps, states, draft, rulesDraft, html } = r;
    writeFileSync(join(ds, 'components.json'), json(cmps));
    writeFileSync(join(ds, 'states.json'), json(states));
    const cssPath = join(ds, 'tokens.css');
    if (existsSync(cssPath)) {
      const css = readFileSync(cssPath, 'utf8'), next = css.replace(STATE_CSS_MARK, '') + stateCss(states);
      if (next !== css) writeFileSync(cssPath, next);
    }
    writeFileSync(join(ds, 'vd-components.draft.json'), json(draft));
    const rdPath = join(ds, 'vd-rules.draft.json');
    const rd = existsSync(rdPath) ? readJson(rdPath) : { version: 1, answers: {}, notes: {} };
    if (states.approved) delete rd.states; else rd.states = rulesDraft;
    writeFileSync(rdPath, json(rd));
    const covPath = join(ds, 'coverage.json');
    if (existsSync(covPath)) {
      const cov = readJson(covPath);
      const all = states.components.flatMap((c) => c.states);
      cov.components = { missing: states.missing, summary: { components: cmps.components.length, html: all.filter((s) => s.source === 'html').length, proposed: all.filter((s) => s.source === 'proposed').length, missing: states.missing.length, approved: states.approved } };
      writeFileSync(covPath, json(cov));
    }
    writeFileSync(join(ds, 'components.html'), html);
    const dsHtml = join(ds, 'design-system.html');
    if (existsSync(dsHtml)) {
      const page = readFileSync(dsHtml, 'utf8').replace(MARK, '');
      const sec = `<!--vd:components-->${componentsSummary({ cmps, states })}<!--/vd:components-->\n`;
      writeFileSync(dsHtml, page.includes('</body>') ? page.replace('</body>', `${sec}</body>`) : page + sec);
    }
    const all = states.components.flatMap((c) => c.states);
    log(`${cmps.components.length} components, ${cmps.proposed.length} bare proposals, ${cmps.skipped.length} skipped groups`);
    log(`states: ${all.filter((s) => s.source === 'html').length} from the HTML, ${all.filter((s) => s.source === 'proposed').length} proposed (${states.approved ? 'rules approved' : 'rules not approved: nothing proposed goes to Figma'}), ${states.missing.length} missing`);
    const uses = cmps.components.flatMap((c) => c.variants.flatMap((v) => v.nodes));
    const layers = cmps.components.reduce((n, c) => n + ((c.detached && c.detached.length) || 0), 0);
    const low = states.components.flatMap((c) => c.proposed).filter((x) => x.contrast && x.contrast.ok === false).length;
    log(`instances: ${uses.length} (${uses.filter((x) => x.ov).length} with overrides), ${layers} built as layers (they do not rebuild from their component); contrast: ${low} proposed state${low === 1 ? '' : 's'} below WCAG`);
    // R109: the pages are opened through the answer server (a page opened as a file cannot save)
    log(`declarations: ${[declPath, r.figmaDecl && `Figma component sets ${join(ds, 'source', 'decl.json')} (a class you declare is yours)`].filter(Boolean).join(' + ') || 'none'}; rules: ${rulesPath || 'none'}; preview: ${join(ds, 'components.html')} (open it through the server: answer.mjs --components or --states; never as a file)`);
    return 0;
  } catch (e) {
    if (e instanceof UsageError) { err(`error: ${e.message}\n${CMP_USAGE}`); return 2; }
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  timed('cmp', argv, () => main(argv)).then((code) => process.exit(code), (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
