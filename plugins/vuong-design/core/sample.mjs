// CLI that reads UI samples (a zip, a folder, HTML, pasted code, a Figma file) into <out>/sample/ for spec-to-html (plan 9).
// No npm. The model never reads the sample's HTML / code: it reads stdout (at most 15 lines) and the files written here.
//
//  node core/sample.mjs --out <dir> [--main <src>] [--extra <src>]... [--figma-file <name>] [--route bridge|courier]
//                       [--ingest] [--shots N]
//
//  - runSample(argv, deps = {}) -> Promise<{ code, lines }>; deps: browser (a Playwright browser, else launched and closed),
//    startBridge (as in figma.mjs serve), log (progress, default stderr), pluginDir, bridgeOpts.
//  - Output <out>/sample/sample.json { v: 1, at, sources: [{ id, kind, role: 'main'|'extra', src, hash, stats: '<id>/stats.json'|null,
//    shots, docs, fonts: [{ family, inFigma }], notes, status: 'done'|'figma-pending' }] }, <id>/stats.json, <id>/shot-NN.(png|jpg),
//    <id>/doc-NN.md (copies of documents), <id>/figma/ (courier scripts and results). id = sample-sources.mjs sourceId.
//  - Without --main: sample.json must exist (else exit 2); each source prints unchanged | changed (a Figma source cannot be
//    checked); nothing is written. With --main: a local source with the same id as a `done` source of the old sample.json is
//    kept (reused), the rest are read again. At most one Figma source per run (--figma-file names one file).
//  - Local source: pages measured in Chromium (main: up to --shots screenshots, one per page, 1280 wide; extra: 1), merged;
//    no measurable page -> static theme files; documents and images are copied. Blocked / failed hosts, cut-short renders,
//    expand notes and Figma time-budget notes all go to the source's notes and print as warning lines.
//  - Figma, route bridge (default; needs --figma-file): one bridge run: pages job, a job per non-empty page, shots of the
//    picked screens (scale 1). Every result passes checkResult; a failed job stops the run and is named.
//  - Figma, route courier (by carrier, figma-carrier.mjs: the agent retypes no script and no long result): round 1 writes in
//    <id>/figma/ carrier.js, carriers-clean.js, pages.png + pages.run.js and status figma-pending; --ingest, round 2: the
//    `pages` result (results/pages.json or the result PNG results/pages.png) -> page-NN.png + page-NN.run.js; round 3: page-NN results ->
//    stats, prints the get_screenshot list; last --ingest sees all images -> done. A missing file, an unreadable PNG or a hash
//    that does not match is named. Results go to R = <id>/figma/results (F holds <key>.png, the script,
//    so a result PNG of the same key cannot share the folder); courier.txt holds F, R and the keys.
//  - stdout: one line per source `<role> <kind> <id>: <nodes> nodes, <shots> shots, <docs> docs[, ...]`, other lines (courier
//    instructions), warning lines (cut with `… N more`), last line `sample.json: <path>`; 15 lines at most.
import { carriersCleanCode, carrierInstallCode, readResult, writeScript } from './figma-carrier.mjs';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { detectKind, expandSource, parseFigmaLink, sourceId } from './sample-sources.mjs';
import { measureHtml } from './sample-html.mjs';
import { readStaticTheme } from './sample-static.mjs';
import { mergeStats } from './sample-stats.mjs';
import { checkResult, pageNotes, pagesPayload, pageStatsPayload, pickScreens, statsFromPages } from './sample-figma.mjs';
import { startBridge as realStartBridge } from './figma-bridge.mjs';
import { installLines, installPlugin } from './figma-plugin-install.mjs';
import { defaultFontMap, isAvailable } from './font-map.mjs';
import { wrapLong } from './pipeline.mjs';

const MAX_LINES = 15;
const SELF = fileURLToPath(import.meta.url);
const USAGE = 'usage: node core/sample.mjs --out <dir> [--main <src>] [--extra <src>]... [--figma-file <name>] [--route bridge|courier] [--ingest] [--shots N]';

class UsageError extends Error {}
class FileProblem extends Error {}

const pad = (n) => String(n).padStart(2, '0');
const writeJson = (p, o) => writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`);
const hostList = (hosts) => hosts.join(', ');
const isPng = (b) => Buffer.isBuffer(b) && b.length >= 24 && b.readUInt32BE(0) === 0x89504e47;

function parse(argv) {
  let v;
  try {
    v = parseArgs({
      args: argv, strict: true, allowPositionals: false,
      options: { out: { type: 'string' }, main: { type: 'string' }, extra: { type: 'string', multiple: true }, 'figma-file': { type: 'string' }, route: { type: 'string' }, ingest: { type: 'boolean' }, shots: { type: 'string' } },
    }).values;
  } catch (e) { throw new UsageError(e.message); }
  if (!v.out) throw new UsageError('--out <dir> is required');
  const route = v.route || 'bridge';
  if (route !== 'bridge' && route !== 'courier') throw new UsageError(`--route is bridge or courier (got "${route}")`);
  const shots = v.shots === undefined ? 3 : Number(v.shots);
  if (!Number.isInteger(shots) || shots < 1) throw new UsageError(`--shots needs a whole number >= 1 (got "${v.shots}")`);
  return { out: resolve(v.out), main: v.main, extra: v.extra || [], figmaFile: v['figma-file'], route, ingest: !!v.ingest, shots };
}

// Removes the files a read of this source wrote before (never the scratch <id>/src, expandSource owns that).
function cleanOld(dir) {
  if (!existsSync(dir)) return;
  for (const f of readdirSync(dir)) if (/^(shot-.*\.(png|jpe?g|webp)|doc-.*\.md|stats\.json)$/.test(f)) rmSync(join(dir, f), { force: true });
}

function fontsOf(stats) {
  const map = defaultFontMap();
  return ((stats && stats.font) || []).map(([family]) => ({ family, inFigma: isAvailable(map, family) }));
}

function entryOf(role, kind, id, src, fields = {}) {
  return { id, kind, role, src, hash: id, stats: null, shots: [], docs: [], fonts: [], notes: [], status: 'done', ...fields };
}

// ---------------- local sources ----------------
async function readLocal(src, role, ctx) {
  const exp = expandSource(src, ctx.dir);
  const dir = join(ctx.dir, exp.id);
  mkdirSync(dir, { recursive: true });
  cleanOld(dir);
  const notes = exp.notes.slice();
  const limit = role === 'main' ? ctx.shots : 1;
  const shots = [];
  const parts = [];
  const blocked = new Set();
  const failed = new Set();
  const tmp = join(dir, '.tmp-shots');
  for (const [i, p] of exp.pages.entries()) {
    const pre = exp.pages.length > 1 ? `${p.label}: ` : '';
    try {
      const r = await measureHtml(await ctx.getBrowser(), p.path, shots.length < limit ? { shotDir: tmp, shotName: `t${i}` } : {});
      if (r.stats.nodes > 0) parts.push(r.stats);
      for (const h of r.blocked) blocked.add(h);
      for (const h of r.failed) failed.add(h);
      for (const n of r.notes) notes.push(pre + n);
      if (r.shots.length) {
        const to = join(dir, `shot-${pad(shots.length + 1)}.png`);
        copyFileSync(r.shots[r.shots.length - 1], to); // the widest one
        shots.push(to);
      }
    } catch (e) {
      notes.push(`${pre}could not be measured: ${String(e.message).split('\n')[0]}`);
    }
  }
  rmSync(tmp, { recursive: true, force: true });
  if (blocked.size) notes.push(`styles may be missing: blocked ${hostList([...blocked])}`);
  if (failed.size) notes.push(`could not load ${hostList([...failed])}`);

  let stats = parts.length ? mergeStats(parts) : null;
  if (!stats && exp.themeFiles.length) stats = readStaticTheme(exp.themeFiles, ctx.dir);

  const docs = exp.docs.map((d, i) => {
    const to = join(dir, `doc-${pad(i + 1)}.md`);
    copyFileSync(d, to);
    return to;
  });
  let skipped = 0;
  for (const img of exp.images) {
    if (shots.length >= limit) { skipped++; continue; }
    const to = join(dir, `shot-${pad(shots.length + 1)}${extname(img).toLowerCase()}`);
    copyFileSync(img, to);
    shots.push(to);
  }
  if (skipped) notes.push(`${skipped} image(s) not copied (shots limit ${limit})`);
  if (!stats && !docs.length && !shots.length && !notes.some((n) => /nothing readable/.test(n))) notes.push('nothing readable in this source (no measurable page, theme file, document or image)');

  if (stats) writeJson(join(dir, 'stats.json'), stats);
  const rel = (f) => `${exp.id}/${f.slice(dir.length + 1)}`;
  return entryOf(role, exp.kind, exp.id, resolve(src), {
    stats: stats ? `${exp.id}/stats.json` : null, shots: shots.map(rel), docs: docs.map(rel), fonts: fontsOf(stats), notes,
  });
}

// ---------------- Figma, route bridge ----------------
async function readFigmaBridge(src, role, ctx) {
  const link = parseFigmaLink(src);
  const id = sourceId('figma', src);
  const dir = join(ctx.dir, id);
  mkdirSync(dir, { recursive: true });
  cleanOld(dir);
  const limit = role === 'main' ? ctx.shots : 1;
  const queue = [{ key: 'pages', kind: 'code', code: pagesPayload() }];
  let pagesRes = null;
  const pageRes = [];
  const shots = [];
  let failure = null;
  const fail = (key, msg) => { failure = { key, msg }; return { ok: false, msg }; };

  const next = () => queue.shift() || null;
  const onResult = (job, p) => {
    if (!p || !p.ok) return fail(job.key, `Figma error: ${(p && p.error) || 'no result'}`);
    if (job.kind === 'shot') {
      if (!isPng(p.png)) return fail(job.key, 'not a PNG');
      const to = join(dir, `${job.key}.png`);
      writeFileSync(to, p.png);
      shots.push(`${id}/${job.key}.png`);
      return { ok: true, msg: 'ok' };
    }
    let obj;
    try {
      if (typeof p.text !== 'string') throw new Error('no result text');
      obj = checkResult(JSON.parse(p.text));
    } catch (e) { return fail(job.key, e.message); }
    if (job.key === 'pages') {
      if (obj.k !== 'pages') return fail(job.key, 'not a page list');
      pagesRes = obj;
      obj.pages.filter((pg) => pg.frames.length).forEach((pg, i) => queue.push({ key: `page-${pad(i + 1)}`, kind: 'code', code: pageStatsPayload(pg.id) }));
      pickScreens(obj.pages, limit).forEach((s, i) => queue.push({ key: `shot-${pad(i + 1)}`, kind: 'shot', root: s.id, scale: 1 }));
    } else {
      if (obj.k !== 'page') return fail(job.key, 'not a page result');
      pageRes.push(obj);
    }
    return { ok: true, msg: 'ok' };
  };

  let inst = null;
  try { inst = installPlugin(ctx.deps.pluginDir ? { dir: ctx.deps.pluginDir } : {}); for (const l of installLines(inst)) ctx.log(l); } catch (e) { ctx.log(`could not copy the Figma plugin: ${e.message}`); }
  const br = await (ctx.deps.startBridge || realStartBridge)({ version: inst && inst.version, next, onResult, log: ctx.log, total: null, file: ctx.figmaFile, ...(ctx.deps.bridgeOpts || {}) });
  ctx.log(`waiting for the Figma Desktop plugin on http://localhost:${br.port}, Figma file "${ctx.figmaFile}"`);
  const r = await br.done;
  if (failure) return { failed: `figma job ${failure.key} failed: ${failure.msg}`, code: 1 };
  if (!r.ok) return { failed: `figma read stopped: ${r.reason || 'unknown reason'}`, code: !r.jobs.length && /no plugin connected/.test(r.reason || '') ? 2 : 1 };

  const notes = pageNotes([pagesRes, ...pageRes].filter(Boolean));
  const stats = pageRes.length ? statsFromPages(pageRes) : null;
  if (stats) writeJson(join(dir, 'stats.json'), stats);
  if (!stats || !stats.nodes) notes.push('nothing readable in this Figma file (no page with frames)');
  return { entry: entryOf(role, 'figma', id, src, { stats: stats ? `${id}/stats.json` : null, shots, fonts: fontsOf(stats), notes }) };
}

// ---------------- Figma, route courier ----------------
const figmaDir = (ctx, id) => join(ctx.dir, id, 'figma');

const keyName = (i) => `page-${pad(i + 1)}`;

// results folder R = F/results: <key>.json, or <key>.png when the result came back long (F/<key>.png is the script)
const resultsDir = (F) => join(F, 'results');
function courierRound1(src, role, ctx) {
  const id = sourceId('figma', src);
  const F = figmaDir(ctx, id);
  rmSync(F, { recursive: true, force: true });
  cleanOld(join(ctx.dir, id));
  mkdirSync(resultsDir(F), { recursive: true });
  writeFileSync(join(F, 'carrier.js'), carrierInstallCode());
  writeFileSync(join(F, 'carriers-clean.js'), carriersCleanCode());
  writeCarried(F, 'pages', wrapLong(pagesPayload()));
  const entry = entryOf(role, 'figma', id, src, { status: 'figma-pending' });
  return { entry, lines: courierInstruction(F, ['pages'], parseFigmaLink(src).fileKey, resolve(ctx.dir, '..')) };
}

// X.png + X.run.js through the carrier; X.js itself is not kept (nobody reads it)
function writeCarried(F, key, code) {
  writeScript(join(F, `${key}.js`), code);
  rmSync(join(F, `${key}.js`), { force: true });
}

// the instruction for the vd-figma-courier agent (the same layout figma.mjs writes); the detail goes to courier.txt
function courierInstruction(F, keys, fileKey, out) {
  writeFileSync(join(F, 'courier.txt'), `fileKey ${fileKey}\nF (scripts) ${F}\nR (results) ${resultsDir(F)}\nkeys ${keys.join(' ')}\ninstall once per file: ${join(F, 'carrier.js')}\n`);
  return [
    `courier: agent vd-figma-courier, fileKey ${fileKey}, folder F ${F}, results folder R ${resultsDir(F)}, keys in order: ${keys.join(' ')} (all in one wave; carrier.js once per file first; detail in ${join(F, 'courier.txt')})`,
    `then run again: node ${SELF} --out ${out} --ingest`,
  ];
}

// a result saved as JSON or as the result PNG (readResult); a missing file, unreadable PNG or changed result is named
function readChecked(F, key) {
  F = resultsDir(F);
  let res;
  try { res = readResult(join(F, `${key}.json`), 'result file').res; } catch (e) {
    if (!e.usage || !/not found/.test(e.message) || !existsSync(join(F, `${key}.png`))) throw e.usage ? new FileProblem(e.message) : e;
    try { res = readResult(join(F, `${key}.png`), 'result file').res; } catch (e2) { throw e2.usage ? new FileProblem(e2.message) : e2; }
  }
  const file = join(F, existsSync(join(F, `${key}.json`)) ? `${key}.json` : `${key}.png`);
  try { return checkResult(res); } catch (e) { throw new FileProblem(`${file}: ${e.message}`); }
}

// One --ingest step of one pending courier source; mutates the sample.json entry. Returns { lines, code }.
function ingestStep(s, ctx) {
  const F = figmaDir(ctx, s.id);
  const dir = join(ctx.dir, s.id);
  const limit = s.role === 'main' ? ctx.shots : 1;
  const done = () => { s.status = 'done'; delete s.pick; return { lines: [], code: 0 }; };

  if (s.pick) { // last step: the screenshots
    const missing = s.pick.filter((p) => !existsSync(join(dir, p.file)));
    const bad = s.pick.filter((p) => existsSync(join(dir, p.file)) && !isPng(readFileSync(join(dir, p.file))));
    if (bad.length) return { lines: bad.map((p) => `${join(dir, p.file)}: not a PNG (save the get_screenshot image as is)`), code: 1 };
    if (!missing.length) { s.shots = s.pick.map((p) => `${s.id}/${p.file}`); return done(); }
    return { lines: [...missing.map((p) => `get_screenshot nodeId ${p.id} -> ${join(dir, p.file)}`), 'save each image there, then run again with --ingest'], code: 0 };
  }
  let pagesRes;
  try { pagesRes = readChecked(F, 'pages'); } catch (e) { if (e instanceof FileProblem) return { lines: [e.message], code: 1 }; throw e; }
  const pages = pagesRes.pages.filter((p) => p.frames.length);
  if (!pages.length) {
    s.notes = [...pageNotes([pagesRes]), 'nothing readable in this Figma file (no page with frames)'];
    return done();
  }
  if (!existsSync(join(F, 'page-01.run.js'))) { // round 2: one carried script per page
    pages.forEach((p, i) => writeCarried(F, keyName(i), wrapLong(pageStatsPayload(p.id))));
    return { lines: courierInstruction(F, pages.map((_, i) => keyName(i)), parseFigmaLink(s.src).fileKey, resolve(ctx.dir, '..')), code: 0 };
  }
  const results = [];
  const problems = [];
  pages.forEach((p, i) => {
    try {
      const r = readChecked(F, keyName(i));
      if (r.k !== 'page') throw new FileProblem(`${join(F, keyName(i))}: not a page result`);
      results.push(r);
    } catch (e) { if (e instanceof FileProblem) problems.push(e.message); else throw e; }
  });
  if (problems.length) return { lines: problems, code: 1 };
  const stats = statsFromPages(results);
  writeJson(join(dir, 'stats.json'), stats);
  s.stats = `${s.id}/stats.json`;
  s.fonts = fontsOf(stats);
  s.notes = pageNotes([pagesRes, ...results]);
  if (!stats.nodes) s.notes.push('nothing readable in this Figma file (no page with frames)');
  const pick = pickScreens(pagesRes.pages, limit).map((p, i) => ({ id: p.id, name: p.name, file: `shot-${pad(i + 1)}.png` }));
  if (!pick.length) return done();
  s.pick = pick;
  return { lines: [`send ${join(F, 'carriers-clean.js')} with use_figma (removes the result carriers, page _vd-carriers)`, ...pick.map((p) => `get_screenshot nodeId ${p.id} -> ${join(dir, p.file)}`), 'save each image there, then run again with --ingest'], code: 0 };
}

// ---------------- output ----------------
function summary(e) {
  const flags = [];
  if (e.reused) flags.push('reused');
  if (e.status === 'figma-pending') flags.push('figma-pending');
  const w = warningsOf([e]).length;
  if (w) flags.push(`${w} warning${w === 1 ? '' : 's'}`);
  const nodes = e.nodes ?? 0;
  return `${e.role} ${e.kind} ${e.id}: ${nodes} nodes, ${e.shots.length} shots, ${e.docs.length} docs${flags.length ? `, ${flags.join(', ')}` : ''}`;
}

function warningsOf(entries) {
  const out = [];
  const fonts = new Set();
  for (const e of entries) {
    for (const n of e.notes) out.push(`${e.id}: ${n}`);
    for (const f of e.fonts) if (!f.inFigma && !fonts.has(f.family)) { fonts.add(f.family); out.push(`font not in Figma: ${f.family}`); }
  }
  return out;
}

// head lines are kept, warnings are cut to fit MAX_LINES with the last line
function render(head, warns, last) {
  let h = head;
  if (h.length > MAX_LINES - 1) h = [...h.slice(0, MAX_LINES - 2), `… ${h.length - (MAX_LINES - 2)} more`];
  const room = MAX_LINES - h.length - 1;
  let w = warns;
  if (warns.length > room) w = room >= 1 ? [...warns.slice(0, room - 1), `… ${warns.length - room + 1} more`] : [];
  return [...h, ...w, last];
}

// ---------------- main ----------------
function loadSample(file) {
  if (!existsSync(file)) return null;
  try {
    const d = JSON.parse(readFileSync(file, 'utf8'));
    return d && Array.isArray(d.sources) ? d : null;
  } catch { return null; }
}

export async function runSample(argv, deps = {}) {
  const log = deps.log || ((m) => process.stderr.write(`${m}\n`));
  let o;
  try {
    o = parse(argv);
    return await run(o, deps, log);
  } catch (e) {
    if (e instanceof UsageError) return { code: 2, lines: [`error: ${e.message}`, USAGE] };
    throw e;
  }
}

async function run(o, deps, log) {
  const dir = join(o.out, 'sample');
  const file = join(dir, 'sample.json');
  const last = `sample.json: ${file}`;
  const old = loadSample(file);

  if (o.ingest) {
    if (o.main || o.extra.length) throw new UsageError('--ingest does not take --main / --extra');
    if (!old) throw new UsageError(`no sample.json in ${dir}: run with --main first`);
    const pending = old.sources.filter((s) => s.kind === 'figma' && s.status === 'figma-pending');
    if (!pending.length) throw new UsageError('nothing to ingest: no Figma source is pending');
    const ctx = { dir, shots: o.shots };
    const head = [];
    let code = 0;
    for (const s of pending) {
      const r = ingestStep(s, ctx);
      head.push(...r.lines);
      if (r.code) code = r.code;
    }
    if (!code) {
      old.at = new Date().toISOString();
      writeJson(file, old);
    }
    const sums = pending.map((s) => summary({ ...s, nodes: statNodes(dir, s) }));
    return { code, lines: render([...sums, ...head], warningsOf(pending), last) };
  }

  if (!o.main) {
    if (!old) throw new UsageError(`no sample.json in ${dir}: pass --main <source>`);
    const lines = old.sources.map((s) => {
      const head = `${s.role} ${s.kind} ${s.id}:`;
      if (s.kind === 'figma') return `${head} figma (cannot check: rerun with --main <link> if it changed)`;
      let same = false;
      try { same = sourceId(detectKind(s.src), s.src) === s.id; } catch { /* missing or unreadable source: changed */ }
      return `${head} ${same ? 'unchanged' : 'changed'}`;
    });
    return { code: 0, lines: render(lines, [], last) };
  }

  const list = [{ role: 'main', src: o.main }, ...o.extra.map((src) => ({ role: 'extra', src }))];
  const kinds = list.map((x) => detectKind(x.src));
  if (kinds.filter((k) => k === 'figma').length > 1) throw new UsageError('only one Figma source per run (--figma-file names one file)');
  if (kinds.includes('figma') && o.route === 'bridge' && !o.figmaFile) throw new UsageError('a Figma source with --route bridge needs --figma-file <name of the open Figma file>');

  mkdirSync(dir, { recursive: true });
  let browser = deps.browser || null;
  let ownBrowser = false;
  const ctx = {
    dir, shots: o.shots, figmaFile: o.figmaFile, deps, log,
    async getBrowser() {
      if (!browser) { const { launchBrowser } = await import('./browser.mjs'); browser = await launchBrowser(); ownBrowser = true; }
      return browser;
    },
  };
  const entries = [];
  const head = [];
  let code = 0;
  const seen = new Set();
  try {
    for (const [i, { role, src }] of list.entries()) {
      const kind = kinds[i];
      let id;
      try { id = sourceId(kind, kind === 'figma' ? src : resolve(src)); } catch { id = null; }
      if (id && seen.has(id)) { head.push(`${role} ${kind} ${id}: same source given twice, ignored`); continue; }
      if (id) seen.add(id);
      const prev = id && kind !== 'figma' ? (old?.sources || []).find((s) => s.id === id && s.status === 'done' && (!s.stats || existsSync(join(dir, s.stats)))) : null;
      if (prev) {
        const e = { ...prev, role, src: resolve(src), reused: true };
        entries.push(e);
        continue;
      }
      if (kind === 'figma') {
        if (o.route === 'courier') {
          const r = courierRound1(src, role, ctx);
          entries.push(r.entry);
          head.push(...r.lines);
        } else {
          const r = await readFigmaBridge(src, role, ctx);
          if (r.failed) {
            head.push(r.failed);
            code = r.code;
            const keep = (old?.sources || []).find((s) => s.id === sourceId('figma', src));
            if (keep) entries.push(keep);
          } else entries.push(r.entry);
        }
      } else entries.push(await readLocal(src, role, ctx));
    }
  } finally {
    if (ownBrowser && browser) await browser.close();
  }
  for (const e of entries) e.nodes = statNodes(dir, e);
  const out = entries.map(({ reused, nodes, ...s }) => s);
  writeJson(file, { v: 1, at: new Date().toISOString(), sources: out });
  // `reused` / `nodes` only matter for the summary line of this run
  return { code, lines: render([...entries.map(summary), ...head], warningsOf(entries), last) };
}

function statNodes(dir, e) {
  if (!e.stats) return 0;
  try { return JSON.parse(readFileSync(join(dir, e.stats), 'utf8')).nodes || 0; } catch { return 0; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runSample(process.argv.slice(2)).then(({ code, lines }) => {
    process.stdout.write(`${lines.join('\n')}\n`);
    process.exit(code);
  }, (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
