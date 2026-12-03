// CLI that reads the Figma screens of a project (source.kind "figma") into <out>/source/ (plan 10 Task 4). No npm.
// The jobs only read Figma (figma-read.mjs payloads, PNG export): nothing is created, set or stored in the file.
// The model never reads read-*.json: it reads stdout (at most 15 lines) and read.json.
//
//  node core/source.mjs --project <vd-project.json> [--out <ds out>] [--route bridge|courier] [--only <name,…>] [--ingest]
//
//  - runSource(argv, deps = {}) -> Promise<{ code, lines }>; deps: startBridge (figma-bridge.mjs), log (progress, default
//    stderr), pluginDir, bridgeOpts. <out> = --out, else the project's "out".
//  - Screens: listScreensPayload(source.page) lists the page; source.screens (names) picks and orders them (a name not
//    on the page is printed, exit 1; every frame of that name is taken), else every listed screen in page order.
//    k = the screen's position in that list, 2 digits from 01.
//  - Which screens are sent: --only <names> (comma separated, names of the picked screens; an unknown name is a usage
//    error); else, when the last read.json has failed screens, only those; else all. A screen is sent anyway when its
//    old files cannot be kept (no done entry with the same node id and k, or read-<k>.json missing / not that hash).
//  - Route bridge (default): one bridge run (file = source.file): a list job (with the file block: variables, styles,
//    sent once per run), then per screen a read job without it (budget 8 s; figma-read withFile puts it back before
//    the read is written) and a shot job (PNG, scale 2). A read that comes back cut ({ cut: true }) is sent again at once with a larger
//    budget (8 s, 30 s, 120 s); cut at 120 s -> the screen fails ("ran out of its time budget"). A failed read / shot
//    fails its screen only: the other screens go on and are written.
//  - Route courier (a model agent sends the scripts with the Figma MCP use_figma, by carrier: figma-carrier.mjs; F =
//    <out>/source/figma, R = F/results; a result is saved as a typed .json or as the carrier result .png):
//    round 1 (--route courier) warns when F/state.json is unfinished, clears F, writes carrier.js, src-clean.js and
//    src-batch-1 (figma-read readBatchPayload: the list with the file block, then the read of every screen named by
//    source.screens (all when none) with its 1x PNG shot, in one call; skip = the node ids of the old read.json screens
//    plan keeps). --ingest: every result is checked first (missing / hash mismatch / not a batch: named, exit 1, nothing
//    kept); pick / plan on the list; a planned screen with a read is kept in F (read-<k>.json, shot-<k>.png); one left
//    untried (no count), cut, in errors or missing is sent again by id in src-batch-<n+1>; cut twice: alone as
//    src-read-<k> with the next budget (30 s, then 120 s; cut at 120 s fails it); errors or missing twice: failed. A read without a (PNG) shot gets
//    a get_screenshot line into F/shot-<k>.png (curl of the URL; 1x). When every planned screen is in, <out>/source is
//    written as the bridge does (withFile puts the stored file block back); last lines: send F/src-clean.js (removes
//    this read's result frames), read.json.
//  - Writes <out>/source/: read-<k>.json (the FRead, JSON.stringify of the checked result), images/<hash>.png (images of
//    the reads; <8 hex>.png files no done read names are removed, other files are left alone; a read whose images /
//    svgs keys are not 8 hex characters is refused), shot-<k>.png, decl.json (figmaDecl of every done read, ruling R2),
//    read.json { v: 1, at, file, page, screens: [{ k, id, node, name, hash, status: 'done' | 'failed', error? }] }
//    (id = screen id of figma-source toScreen, ruling R3: toScreen is run on every done read in k order with one `taken`
//    Set, a failed screen takes its id by the same rule; a read toScreen throws on fails with "convert: ..."; hash =
//    SHA-1 of read-<k>.json). A failed screen's read / shot files are removed; files of a k no longer listed too.
//  - stdout: a summary line, `failed: <name> (<error>)`, `changed: <name>` (done, the old read.json had a different
//    hash for that node), `not found on page ...`, courier lines; last line `read.json: <path>`; 15 lines at most.
//  - Exit 0 all done, 1 a screen failed / not found / a courier file refused, 2 usage (or no plugin connected).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { checkRead, listScreensPayload, readScreenPayload, readBatchPayload, withFile } from './figma-read.mjs';
import { figmaDecl, screenIdOf, toScreen } from './figma-source.mjs';
import { sha1, writeScript, readResult, carrierInstallCode, carriersCleanCode } from './figma-carrier.mjs';
import { readProject, courierBusy, ProjectError } from './project-file.mjs';
import { startBridge as realStartBridge } from './figma-bridge.mjs';
import { installLines, installPlugin } from './figma-plugin-install.mjs';
import { parseFigmaLink } from './sample-sources.mjs';
import { isPng, render } from './sample.mjs';

const SELF = fileURLToPath(import.meta.url);
const USAGE = 'usage: node core/source.mjs --project <vd-project.json> [--out <dir>] [--route bridge|courier] [--only <name,…>] [--ingest]';
export const BUDGETS = [8000, 30000, 120000];
const BATCH_BUDGET = 90000; // readBatchPayload's default budgetMs: a screen cut in a batch goes alone above it
const LONE_START = BUDGETS.some((b) => b > BATCH_BUDGET) ? BUDGETS.findIndex((b) => b > BATCH_BUDGET) : BUDGETS.length - 1;

class UsageError extends Error {}
class FileProblem extends Error { constructor(m, key) { super(m); this.key = key; } }

const pad = (n) => String(n).padStart(2, '0');
const writeJson = (p, o) => writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`);
const first = (e) => String((e && e.message) || e).split('\n')[0];
const cutMsg = () => `the read ran out of its time budget (${BUDGETS.at(-1) / 1000} s) ${BUDGETS.length} times: split the screen in Figma or read it alone with --only`;

function parse(argv) {
  let v;
  try {
    v = parseArgs({
      args: argv, strict: true, allowPositionals: false,
      options: { project: { type: 'string' }, out: { type: 'string' }, route: { type: 'string' }, ingest: { type: 'boolean' }, only: { type: 'string' } },
    }).values;
  } catch (e) { throw new UsageError(e.message); }
  if (!v.project) throw new UsageError('--project <vd-project.json> is required');
  if (v.route !== undefined && v.route !== 'bridge' && v.route !== 'courier') throw new UsageError(`--route is bridge or courier (got "${v.route}")`);
  const only = v.only === undefined ? null : v.only.split(',').map((s) => s.trim()).filter(Boolean);
  if (only && !only.length) throw new UsageError('--only needs screen names');
  if (v.ingest && only) throw new UsageError('--only goes with the first courier round, not --ingest');
  let project;
  try { project = readProject(v.project); } catch (e) { if (e instanceof ProjectError) throw new UsageError(e.message); throw e; }
  if (!project.source || project.source.kind !== 'figma') throw new UsageError(`${project.path}: source.mjs reads a Figma source ("source": { "kind": "figma", ... }); this project has "html" (run ds.mjs)`);
  const route = v.route || project.source.route || 'bridge'; // the command line wins over the project file
  const out = v.out ? resolve(v.out) : project.out;
  if (!out) throw new UsageError(`"out" is missing in ${project.path} (or pass --out <dir>)`);
  return { project, source: project.source, out, outArg: v.out ? out : null, dir: join(out, 'source'), route, ingest: !!v.ingest, only };
}

// ---------------- shared: pick, plan, write, finish ----------------
function checkList(obj) {
  if (!obj || obj.v !== 1 || !Array.isArray(obj.screens) || obj.screens.some((s) => !s || typeof s.id !== 'string' || typeof s.name !== 'string')) throw new Error('not a screen list ({ v: 1, page, screens: [{ id, name, w, h }] })');
  return obj;
}

// -> { picked: [{ k, node, name }], notFound: [name] }
function pick(list, source) {
  let chosen = list.screens;
  const notFound = [];
  if (source.screens) {
    chosen = [];
    for (const n of source.screens) {
      const hit = list.screens.filter((s) => s.name === n);
      if (!hit.length) notFound.push(n);
      for (const s of hit) if (!chosen.includes(s)) chosen.push(s);
    }
  }
  return { picked: chosen.map((s, i) => ({ k: pad(i + 1), node: s.id, name: s.name })), notFound };
}

function loadOld(dir) {
  try { const d = JSON.parse(readFileSync(join(dir, 'read.json'), 'utf8')); return d && Array.isArray(d.screens) ? d : null; } catch { return null; }
}

// the old entry of a picked screen whose files can stay
function keepable(dir, old, s) {
  const e = old && old.screens.find((x) => x.node === s.node && x.k === s.k && x.status === 'done');
  if (!e) return null;
  const f = join(dir, `read-${s.k}.json`);
  return existsSync(f) && existsSync(join(dir, `shot-${s.k}.png`)) && sha1(readFileSync(f)) === e.hash ? e : null;
}

// -> the k of the screens to send (check: an --only name that is not a picked screen is a usage error)
function plan(dir, old, picked, only, check = true) {
  if (only && check) {
    const unknown = only.filter((n) => !picked.some((s) => s.name === n));
    if (unknown.length) throw new UsageError(`--only: not a screen of this source: ${unknown.join(', ')} (screens: ${picked.map((s) => s.name).join(', ')})`);
  }
  const failed = new Set((old ? old.screens : []).filter((e) => e.status === 'failed').map((e) => e.node));
  const anyFailed = picked.some((s) => failed.has(s.node));
  return picked.filter((s) => {
    if (!keepable(dir, old, s)) return true;
    if (only) return only.includes(s.name);
    return anyFailed ? failed.has(s.node) : true;
  }).map((s) => s.k);
}

// keys of images / svgs are content hashes (figma-read.mjs HX: FNV-1a, 8 hex chars); they name files, so nothing else
export const HASH_KEY = /^[0-9a-f]{8}$/;
function checkedRead(text, s) {
  const obj = checkRead(typeof text === 'string' ? JSON.parse(text) : text);
  if (obj.id !== s.node) throw new Error(`a read of node ${obj.id}, not of ${s.node}`);
  for (const f of ['images', 'svgs']) {
    const bad = Object.keys(obj[f] || {}).filter((k) => !HASH_KEY.test(k));
    if (bad.length) throw new Error(`FRead.${f}: key ${JSON.stringify(bad[0])} is not a content hash (8 hex characters)`);
  }
  return obj;
}

// read-<k>.json + images; -> the hash
function writeRead(dir, s, obj) {
  const text = JSON.stringify(obj);
  writeFileSync(join(dir, `read-${s.k}.json`), text);
  const im = join(dir, 'images');
  for (const [h, b64] of Object.entries(obj.images || {})) {
    mkdirSync(im, { recursive: true });
    writeFileSync(join(im, `${h}.png`), Buffer.from(b64, 'base64'));
  }
  return sha1(Buffer.from(text));
}

// results: k -> { status: 'done', hash } | { status: 'failed', error } for the screens sent. Writes decl.json and
// read.json, removes stale files. -> { code, lines }
function finish(dir, source, page, picked, notFound, results, old, head = [], tail = null) {
  const at = new Date().toISOString();
  const entries = picked.map((s) => {
    const r = results[s.k];
    if (r) return { k: s.k, node: s.node, name: s.name, ...(r.status === 'done' ? { hash: r.hash, status: 'done' } : { status: 'failed', error: r.error }) };
    const e = keepable(dir, old, s);
    return e ? { k: s.k, node: s.node, name: s.name, hash: e.hash, status: 'done' } : { k: s.k, node: s.node, name: s.name, status: 'failed', error: 'not read' };
  });
  // screen ids (R3): one `taken` Set over every screen in k order
  const taken = new Set();
  const reads = [];
  entries.forEach((e, i) => {
    let id = null;
    if (e.status === 'done') {
      try {
        const read = JSON.parse(readFileSync(join(dir, `read-${e.k}.json`), 'utf8'));
        id = toScreen(read, { index: i + 1, taken }).screen.id;
        reads.push(read);
      } catch (err) { e.status = 'failed'; e.error = `convert: ${first(err)}`; delete e.hash; }
    }
    if (!id) id = screenIdOf(e.name, i + 1, taken);
    taken.add(id);
    e.id = id;
  });
  // stale files: a k no longer listed, a failed screen, images no done read names
  const ks = new Set(entries.filter((e) => e.status === 'done').map((e) => e.k));
  for (const f of readdirSync(dir)) {
    const m = f.match(/^(read|shot)-(\d+)\.(json|png)$/);
    if (m && !ks.has(m[2])) rmSync(join(dir, f), { force: true });
  }
  const used = new Set(reads.flatMap((r) => Object.keys(r.images || {})));
  if (existsSync(join(dir, 'images'))) for (const f of readdirSync(join(dir, 'images'))) { const h = f.slice(0, -4); if (f.endsWith('.png') && HASH_KEY.test(h) && !used.has(h)) rmSync(join(dir, 'images', f), { force: true }); }
  writeJson(join(dir, 'decl.json'), figmaDecl(reads));
  const screens = entries.map(({ k, id, node, name, hash, status, error }) => ({ k, id, node, name, ...(hash ? { hash } : {}), status, ...(error ? { error } : {}) }));
  writeJson(join(dir, 'read.json'), { v: 1, at, file: source.file, page, screens });

  const done = screens.filter((e) => e.status === 'done');
  const failed = screens.filter((e) => e.status === 'failed');
  const sent = Object.keys(results).length;
  const lines = [`read "${source.file}" page "${page}": ${screens.length} screen${screens.length === 1 ? '' : 's'}, ${done.length} done, ${failed.length} failed (${sent} read now, ${screens.length - sent} kept)`, ...head];
  if (notFound.length) lines.push(`not found on page "${page}": ${notFound.join(', ')}`);
  const warns = [...failed.map((e) => `failed: ${e.name} (${e.error})`)];
  for (const e of done) {
    const o = old && old.screens.find((x) => x.node === e.node && x.hash);
    if (results[e.k] && o && o.hash !== e.hash) warns.push(`changed: ${e.name}`);
  }
  const lastLine = `read.json: ${join(dir, 'read.json')}`;
  // `tail` (the courier clean line) sits just before the last line and counts in the 15 lines: render it as the last
  // line behind a placeholder head line, then put the real last line after it
  const out = tail ? [...render([...lines, '\0'], warns, tail).filter((l) => l !== '\0'), lastLine] : render(lines, warns, lastLine);
  return { code: failed.length || notFound.length ? 1 : 0, lines: out };
}

// ---------------- route bridge ----------------
async function runBridge(o, deps, log) {
  const { dir, source } = o;
  mkdirSync(dir, { recursive: true });
  const old = loadOld(dir);
  // the file block (variables, styles) comes once with the list; the reads go without it (withFile puts it back)
  const queue = [{ key: 'list', kind: 'code', code: listScreensPayload(source.page ?? null, { file: true }) }];
  let listed = null; // { page, picked, notFound, send }
  let listError = null;
  const results = {};
  const pending = new Map(); // k -> checked read waiting for its shot
  let fileBlock = null;
  const readJob = (s, attempt) => ({ key: `read-${s.k}`, kind: 'code', code: readScreenPayload(s.node, { budgetMs: BUDGETS[attempt], file: false }), s, attempt });
  const failS = (s, error) => { results[s.k] = { status: 'failed', error }; pending.delete(s.k); };

  const next = () => queue.shift() || null;
  const onResult = (job, p) => {
    if (job.key === 'list') {
      try {
        if (!p || !p.ok) throw new Error(`Figma error: ${(p && p.error) || 'no result'}`);
        const list = checkList(JSON.parse(p.text));
        if (!list.file || !Array.isArray(list.file.vars)) throw new Error('the screen list has no file block');
        fileBlock = { file: list.file, notes: list.notes };
        const { picked, notFound } = pick(list, source);
        const send = plan(dir, old, picked, o.only);
        listed = { page: list.page, picked, notFound, send };
        for (const k of send) queue.push(readJob(picked.find((s) => s.k === k), 0));
        return { ok: true, msg: 'ok' };
      } catch (e) {
        listError = e;
        return { ok: false, msg: first(e) };
      }
    }
    const { s } = job;
    if (job.kind === 'shot') {
      if (!p || !p.ok) { failS(s, `shot: Figma error: ${(p && p.error) || 'no result'}`); return { ok: true, msg: 'failed' }; }
      if (!isPng(p.png)) { failS(s, 'shot: not a PNG'); return { ok: true, msg: 'failed' }; }
      const hash = writeRead(dir, s, pending.get(s.k));
      writeFileSync(join(dir, `shot-${s.k}.png`), p.png);
      pending.delete(s.k);
      results[s.k] = { status: 'done', hash };
      return { ok: true, msg: 'ok' };
    }
    if (!p || !p.ok) { failS(s, `Figma error: ${(p && p.error) || 'no result'}`); return { ok: true, msg: 'failed' }; }
    let obj;
    try { obj = checkedRead(p.text, s); } catch (e) { failS(s, first(e)); return { ok: true, msg: 'failed' }; }
    if (obj.cut) {
      if (job.attempt + 1 < BUDGETS.length) queue.unshift(readJob(s, job.attempt + 1));
      else failS(s, cutMsg());
      return { ok: true, msg: 'cut' };
    }
    pending.set(s.k, withFile(obj, fileBlock));
    queue.unshift({ key: `shot-${s.k}`, kind: 'shot', root: s.node, scale: 2, s });
    return { ok: true, msg: 'ok' };
  };

  let inst = null;
  try { inst = installPlugin(deps.pluginDir ? { dir: deps.pluginDir } : {}); for (const l of installLines(inst)) log(l); } catch (e) { log(`could not copy the Figma plugin: ${e.message}`); }
  const br = await (deps.startBridge || realStartBridge)({ version: inst && inst.version, next, onResult, log, total: null, file: source.file, ...(deps.bridgeOpts || {}) });
  log(`waiting for the Figma Desktop plugin on http://localhost:${br.port}, Figma file "${source.file}"`);
  const r = await br.done;
  if (listError instanceof UsageError) throw listError;
  const last = `read.json: ${join(dir, 'read.json')}`;
  if (listError) return { code: 1, lines: [`figma job list failed: ${first(listError)}`, last] };
  if (!listed) return { code: !r.jobs.length && /no plugin connected/.test(r.reason || '') ? 2 : 1, lines: [`figma read stopped: ${r.reason || 'unknown reason'}`, last] };
  for (const k of listed.send) if (!results[k]) results[k] = { status: 'failed', error: `not read: ${r.reason || 'the run stopped'}` };
  // a courier round left unfinished is abandoned: a later --ingest would overwrite this read with the old courier data;
  // its src-clean.js is kept (the round's vd-result frames stay in the Figma file until it is sent)
  let clean = null;
  if (courierBusy(o.out)) {
    const F = join(dir, 'figma');
    if (existsSync(join(F, 'src-clean.js'))) { clean = join(dir, 'src-clean.js'); writeFileSync(clean, readFileSync(join(F, 'src-clean.js'))); }
    rmSync(F, { recursive: true, force: true });
  }
  return finish(dir, source, listed.page, listed.picked, listed.notFound, results, old, [], clean && `an unfinished courier read was abandoned: send ${clean} with use_figma to remove its leftover result frames (1 use_figma call)`);
}

// ---------------- route courier ----------------
// scripts and long results travel by carrier (figma-carrier.mjs): X.png carries the script, the result comes back as
// a typed .json or a carrier result .png in F/results. One batched call (src-batch-1) lists the page and reads every
// screen with its 1x shot; what it left goes again by ids (src-batch-<n>); a screen left twice goes alone (src-read-<k>)
const statePath = (F) => join(F, 'state.json');
const resDir = (F) => join(F, 'results');

// the saved result of a key (R/<key>.json and/or R/<key>.png) that passes `fn` -> { v, file }; with both files saved
// the one that passes wins; when none does, the problem names every file (remove the wrong one)
function need(R, key, fn = (x) => x) {
  const files = ['json', 'png'].map((e) => join(R, `${key}.${e}`)).filter((f) => existsSync(f));
  if (!files.length) throw new FileProblem(`missing result ${join(R, key)}.json (or .png): save what use_figma returned for ${key} (send ${key} again)`, key);
  const bad = [];
  for (const f of files) {
    try { return { v: fn(readResult(f, `result ${key}`).res), file: f }; } catch (e) {
      if (e.usage) bad.push(e.message); else bad.push(`${f}: ${first(e)}`);
    }
  }
  throw new FileProblem(files.length > 1 ? `${bad.join('; ')} (both ${key}.json and ${key}.png are saved and neither is right: remove the wrong one, or both, and send ${key} again)` : `${bad[0]} (remove ${files[0]} and send ${key} again)`, key);
}

// a batch result { v: 1, reads, shots, errors, left } (src-batch-1: with the list and its file block); every read is
// checked as a single read is (checkedRead: node id, hash, content-hash keys)
function checkBatch(x, withList) {
  const obj = (y) => y && typeof y === 'object' && !Array.isArray(y);
  if (!obj(x) || x.v !== 1 || !obj(x.reads) || !obj(x.shots) || !obj(x.errors) || !Array.isArray(x.left) || (x.cut !== undefined && typeof x.cut !== 'string')) throw new Error('not a batch result ({ v: 1, reads, shots, errors, left, cut? })');
  if (withList) { checkList(x); if (!x.file || !Array.isArray(x.file.vars)) throw new Error('the screen list has no file block'); }
  for (const [id, r] of Object.entries(x.reads)) { try { checkedRead(r, { node: id }); } catch (e) { throw new Error(`read of ${id}: ${first(e)}`); } }
  return x;
}

function courierLines(F, keys, o) {
  const link = parseFigmaLink(o.source.link);
  return [
    `courier: agent vd-figma-courier, fileKey ${link ? link.fileKey : '?'}: scripts ${F}, results ${resDir(F)}, carrier.js first if not installed (+1), keys: ${keys.join(' ')} (${keys.length} use_figma call${keys.length === 1 ? '' : 's'})`,
    `then run again: ${again(o)}`,
  ];
}

// the next command of a courier round: --out is kept when the round was started with it (else --ingest would look in the project's out)
const again = (o) => `node ${SELF} --project ${o.project.path}${o.outArg ? ` --out ${o.outArg}` : ''} --ingest`;
const shotGet = (o) => `get_screenshot returns a URL: download it from Figma only, curl -f -L -o <path> "<url>", then run again: ${again(o)} (1x: get_screenshot caps at the frame's size)`;
const shotLines = (F, st, ks, o) => [...ks.map((k) => `get_screenshot nodeId ${st.picked.find((s) => s.k === k).node} -> ${join(F, `shot-${k}.png`)}`), shotGet(o)];
// a script whose key is sent (again): its old results go first, so a stale one is never read
function script(F, key, code) {
  for (const ext of ['json', 'png']) rmSync(join(resDir(F), `${key}.${ext}`), { force: true });
  writeScript(join(F, `${key}.js`), code);
}
const readScript = (F, s, attempt) => script(F, `src-read-${s.k}`, readScreenPayload(s.node, { budgetMs: BUDGETS[attempt], file: false }));

// the node ids of the old read.json screens plan would keep (sent as skip in src-batch-1): only with --only or failed screens
function keptNodes(dir, old, only) {
  const was = old ? old.screens.map(({ k, node, name }) => ({ k, node, name })) : [];
  const send = plan(dir, old, was, only, false);
  return was.filter((s) => !send.includes(s.k)).map((s) => s.node);
}

function courierRound1(o) {
  const F = join(o.dir, 'figma');
  const warns = [];
  try {
    const was = JSON.parse(readFileSync(statePath(F), 'utf8'));
    if (was && was.step !== 'done') warns.push(`a courier read was unfinished (step ${was.step}): started again; the old result frames in Figma are removed by src-clean.js at the end of this run`);
  } catch { /* none */ }
  rmSync(F, { recursive: true, force: true });
  mkdirSync(resDir(F), { recursive: true });
  writeFileSync(join(F, 'carrier.js'), carrierInstallCode());
  writeFileSync(join(F, 'src-clean.js'), carriersCleanCode('src-'));
  const skip = keptNodes(o.dir, loadOld(o.dir), o.only);
  script(F, 'src-batch-1', readBatchPayload({ page: o.source.page ?? null, names: o.source.screens || null, skip }));
  // n: the batch out (null: none); inBatch: its k (src-batch-1: the planned screens); single: k -> BUDGETS step of a
  // screen read alone; skip: the node ids sent as skip in src-batch-1 (ingest keeps those, whatever plan says now); tries: k -> { cut, error, missing } counts (a screen left untried counts nothing); noShot: k without a shot
  writeJson(statePath(F), { v: 3, step: 'read', only: o.only, skip, n: 1, inBatch: null, single: {}, tries: {}, noShot: [], failed: {} });
  return { code: 0, lines: render(courierLines(F, ['src-batch-1'], o), warns, `read.json: ${join(o.dir, 'read.json')}`) };
}

function courierIngest(o) {
  const { dir } = o;
  const F = join(dir, 'figma');
  const last = `read.json: ${join(dir, 'read.json')}`;
  let st;
  try { st = JSON.parse(readFileSync(statePath(F), 'utf8')); } catch { throw new UsageError(`no courier round in ${F}: run with --route courier first`); }
  if (st.step === 'done') throw new UsageError('nothing to ingest: the courier read is done (run with --route courier to read again)');
  const old = loadOld(dir);
  try {
    if (st.step === 'read') return courierRead(o, st, old);
    // step shots: get_screenshot for the reads that came without a shot
    const want = st.noShot.filter((k) => !st.failed[k]);
    const bad = want.filter((k) => existsSync(join(F, `shot-${k}.png`)) && !isPng(readFileSync(join(F, `shot-${k}.png`))));
    if (bad.length) return { code: 1, lines: render(bad.map((k) => `${join(F, `shot-${k}.png`)}: not a PNG (download the URL get_screenshot returns: curl -f -L -o <path> "<url>")`), [], last) };
    const miss = want.filter((k) => !existsSync(join(F, `shot-${k}.png`)));
    if (miss.length) return { code: 0, lines: render(shotLines(F, st, miss, o), [], last) };
    return finishCourier(o, st, old);
  } catch (e) {
    if (e instanceof FileProblem) return { code: 1, lines: render([e.message, ...(e.key ? courierLines(F, [e.key], o) : [])], [], last) };
    throw e;
  }
}

// step read: the batch out and the screens read alone; every result is checked before anything is kept
function courierRead(o, st, old) {
  const F = join(o.dir, 'figma');
  const R = resDir(F);
  const last = `read.json: ${join(o.dir, 'read.json')}`;
  const bySk = (k) => st.picked.find((s) => s.k === k);
  const problems = [], pkeys = [];
  const take = (key, fn) => { try { return need(R, key, fn).v; } catch (e) { if (!(e instanceof FileProblem)) throw e; problems.push(e.message); pkeys.push(e.key); return null; } };
  const B = st.n ? take(`src-batch-${st.n}`, (x) => checkBatch(x, !st.picked)) : null;
  const alone = Object.keys(st.single);
  const got = Object.fromEntries(alone.map((k) => [k, take(`src-read-${k}`, (x) => checkedRead(x, bySk(k)))]));
  if (problems.length) return { code: 1, lines: render([...problems, ...courierLines(F, pkeys, o)], [], last) };

  if (B && !st.picked) {
    const { picked, notFound } = pick(B, o.source);
    // the skip src-batch-1 was written with decides which screens the batch did not read (plan over today's page can differ)
    const planned = plan(o.dir, old, picked, st.only);
    const send = Array.isArray(st.skip) ? picked.filter((s) => !st.skip.includes(s.node) || !keepable(o.dir, old, s)).map((s) => s.k) : planned;
    Object.assign(st, { page: B.page, picked, notFound, send, fileBlock: { file: B.file, notes: B.notes }, inBatch: send });
  }
  const keep = (k, r, b64) => {
    writeFileSync(join(F, `read-${k}.json`), JSON.stringify(r));
    const png = typeof b64 === 'string' ? Buffer.from(b64, 'base64') : null;
    if (png && isPng(png)) writeFileSync(join(F, `shot-${k}.png`), png); else st.noShot.push(k);
  };
  const rerun = [];
  if (B) {
    for (const k of st.inBatch) {
      const s = bySk(k), r = B.reads[s.node];
      if (r && !r.cut) { keep(k, r, B.shots[s.node]); continue; }
      // left untried (the batch ran out of time or bytes on other screens): on in the next batch, no try counted
      if (B.cut !== s.node && !r && B.errors[s.node] === undefined && B.left.includes(s.node)) { rerun.push(k); continue; }
      const why = B.errors[s.node] !== undefined ? 'error' : B.cut === s.node || r ? 'cut' : 'missing';
      const t = st.tries[k] = st.tries[k] || { cut: 0, error: 0, missing: 0 };
      if (++t[why] < 2) rerun.push(k);
      else if (why === 'cut') { st.single[k] = LONE_START; readScript(F, s, LONE_START); } // alone, with the first budget above the batch's
      else st.failed[k] = why === 'error' ? `Figma error: ${B.errors[s.node]}` : 'not returned by the batch read (twice)';
    }
  }
  const cut = [];
  for (const k of alone) {
    const r = got[k];
    if (!r.cut) { delete st.single[k]; keep(k, r, null); continue; }
    if (st.single[k] + 1 < BUDGETS.length) { st.single[k]++; readScript(F, bySk(k), st.single[k]); cut.push(k); }
    else { delete st.single[k]; st.failed[k] = cutMsg(); for (const ext of ['json', 'png']) rmSync(join(R, `src-read-${k}.${ext}`), { force: true }); }
  }
  if (rerun.length) { st.n = (st.n || 0) + 1; st.inBatch = rerun; script(F, `src-batch-${st.n}`, readBatchPayload({ ids: rerun.map((k) => bySk(k).node) })); }
  else { st.n = null; st.inBatch = []; }
  const keys = [...(st.n ? [`src-batch-${st.n}`] : []), ...Object.keys(st.single).map((k) => `src-read-${k}`)];
  const names = (ks) => ks.map((k) => bySk(k).name).join(', ');
  if (keys.length) {
    writeJson(statePath(F), st);
    const head = [...(rerun.length ? [`not read yet: ${names(rerun)}: sent again by id`] : []), ...(cut.length ? [`cut short: ${names(cut)}: sent again with a larger time budget`] : [])];
    return { code: 0, lines: render([...head, ...courierLines(F, keys, o)], [], last) };
  }
  st.step = 'shots';
  writeJson(statePath(F), st);
  const want = st.noShot.filter((k) => !st.failed[k]);
  if (want.length) return { code: 0, lines: render(shotLines(F, st, want, o), [], last) };
  return finishCourier(o, st, old);
}

function finishCourier(o, st, old) {
  const { dir } = o;
  const F = join(dir, 'figma');
  const results = {};
  for (const k of st.send) {
    if (st.failed[k]) { results[k] = { status: 'failed', error: st.failed[k] }; continue; }
    const s = st.picked.find((x) => x.k === k);
    const obj = withFile(JSON.parse(readFileSync(join(F, `read-${k}.json`), 'utf8')), st.fileBlock);
    const hash = writeRead(dir, s, obj);
    writeFileSync(join(dir, `shot-${k}.png`), readFileSync(join(F, `shot-${k}.png`)));
    results[k] = { status: 'done', hash };
  }
  st.step = 'done';
  writeJson(statePath(F), st);
  return finish(dir, o.source, st.page, st.picked, st.notFound, results, old, [], `send ${join(F, 'src-clean.js')} with use_figma (removes this read's result frames) (1 use_figma call)`);
}

// ---------------- main ----------------
export async function runSource(argv, deps = {}) {
  const log = deps.log || ((m) => process.stderr.write(`${m}\n`));
  try {
    const o = parse(argv);
    if (o.ingest) return courierIngest(o);
    if (o.route === 'courier') return courierRound1(o);
    return await runBridge(o, deps, log);
  } catch (e) {
    if (e instanceof UsageError) return { code: 2, lines: [`error: ${e.message}`, USAGE] };
    throw e;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  runSource(process.argv.slice(2)).then(({ code, lines }) => {
    process.stdout.write(`${lines.join('\n')}\n`);
    process.exit(code);
  }, (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
