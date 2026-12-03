#!/usr/bin/env node
// Step 7 in one command: run every stack of test.config.json for a scope, collect, render the report.
//
//   node run.mjs <scope | W> [--env <name>] [--only ut,api] [--skip e2e] [--manual <filled runbook.xlsx>]...
//                [--failed | --cases ID,ID] [--merge] [--keep] [--no-report] [--dry] [--config test.config.json]
//   node run.mjs <scope | W> --page-map [.,edit?id=1]   → W/page-map.md (core/page-map.mjs with the server up)
//
// For each `stacks[]` entry: delete its stale `results` files, run `run` in `dir` (`<scope>` / `{scope}` replaced),
// then build the collect.mjs arguments from `results` / `coverage` (result files inside W are read with --e2e-dir /
// --api-dir so parallel groups W/e2e-<g>/, W/api-<g>/ are included), add W/run-notes*.md, W/diff.md,
// W/data-created.md, and render W/report/index.html.
// Server: `environments.<env>.server` = { "start": "npm start", "ready": "<url that answers when up>",
//   "cwd": ".", "env": {…}, "fresh": "per-stack" | "once" } → started before the first stack that needs it and
//   stopped at the end; "per-stack" (default) restarts it before each stack (clean in-memory data). A stack with
//   "server": false (unit tests) runs without it. Something already answering on `ready` → stop, since the data
//   could not be known clean (unless "fresh": "none": use the running server).
// In parallel (config `parallel`, default 4 at a time; 1 = one after another): the runs of the stacks / "each"
//   files start together when none needs the server, or when server.portEnv is set with "fresh": "per-stack" —
//   each run then gets its own fresh server (the first the configured port, the others a free port). Otherwise
//   (one shared server: "once" / "none", or no portEnv) they run one after another as before. A run's output is
//   printed when it ends, whole.
// --failed: rerun only the cases that did not pass in the e2e-kit / api-kit results of the selected stacks / files
//   (+ their Pre, from cases.md), results merged; --cases ID,ID: those cases (+ Pre). The kits read VT_CASES.
// A failing test is a result, not an error: exit 0 when the report was written; 1 = a stack could not run or
// collect failed; 2 = usage / config error. --merge: rerun of a subset (E2E_MERGE=1 / API_MERGE=1, results kept).
// --dry prints the plan (commands + collect arguments) and runs nothing. Runs that need the server take a lock
// (<workDir>/_out/run.lock): a second run waits for the first (server.lockWaitSec, default 1800) — unless
// server.portEnv is set: a run finding the port busy then gets its own server on a free port and does not wait.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, ConfigError } from "./config.mjs";
import { parseCases } from "./parsers.mjs";

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const HELP = `run.mjs <scope | W> [--env <name>] [--only ids] [--skip ids] [--files f,…] [--failed | --cases ID,…] [--merge] [--manual <runbook.xlsx>]... [--keep] [--no-report] [--dry] [--config f]
       run.mjs <scope | W> --page-map [.,x?id=1]   (step 6, paths relative to baseUrl, comma-separated: selectors of each page → W/page-map.md, server started / stopped here)
  Runs every stacks[] entry of test.config.json, with a fresh server from environments.<env>.server for
  the stacks that need it, then collect → W/results.json (cases[].status) and W/report/index.html.
  Each stack gets env BASE_URL (environments.<env>.baseUrl), API_BASE (apiBase, else baseUrl), VT_ENV, VT_SCOPE.
  --only/--skip: stack ids · --failed: rerun only the cases that did not pass (e2e-kit / api-kit stacks, + their Pre),
  results merged · --cases ID,…: only those cases (+ Pre) · --merge: rerun a subset, keep other results · --dry: print the plan.
  A stack with "each": "<glob>" runs once per matching file ({file} in run); --files a,b runs only those (a parallel group's dry run).
  Runs start together (config "parallel", default 4) when none needs the server, or with server.portEnv + fresh per-stack (own server each).
  One server run at a time per repo (lock <workDir>/_out/run.lock; others wait), unless server.portEnv: a run finding the port busy gets its own server on a free port. Exit 0 = report written (failing tests are results).`;
const argv = process.argv.slice(2);
const opt = { merge: false, files: null, only: null, skip: [], manual: [], keep: false, report: true, dry: false, env: null, config: "test.config.json", target: null, pageMap: null, failed: false, cases: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const next = () => {
    const v = argv[++i];
    if (v == null) die(`${a}: value missing`, 2);
    return v;
  };
  if (a === "--only") opt.only = next().split(",");
  else if (a === "--skip") opt.skip = next().split(",");
  else if (a === "--manual") opt.manual.push(next());
  else if (a === "--files") opt.files = next().split(",");
  else if (a === "--env") opt.env = next();
  else if (a === "--config") opt.config = next();
  else if (a === "--keep") opt.keep = true;
  else if (a === "--merge") opt.merge = true;
  else if (a === "--failed") opt.failed = true;
  else if (a === "--cases") opt.cases = next().split(/[,\s]+/).filter(Boolean);
  else if (a === "--no-report") opt.report = false;
  else if (a === "--dry") opt.dry = true;
  // paths relative to baseUrl, no leading "/" (Git Bash rewrites /x into a Windows path): "", "edit?id=1"
  else if (a === "--page-map") opt.pageMap = opt.target && argv[i + 1] != null && !argv[i + 1].startsWith("--") ? argv[++i] : ".";
  else if (a === "--help" || a === "-h") {
    console.log(HELP);
    process.exit(0);
  } else if (!a.startsWith("--") && !opt.target) opt.target = a;
  else die(`unknown argument: ${a}`, 2);
}
function die(msg, code = 1) {
  console.error(`[vuong-test run] ${msg}`);
  process.exit(code);
}
if (!opt.target) die("usage: run.mjs <scope | W> [--env <name>] [--only ids] [--skip ids] [--failed | --cases ids] [--manual f] [--keep] [--no-report] [--dry]", 2);
if (opt.failed && opt.cases) die("--failed and --cases: use one", 2);
const subset = opt.failed || !!opt.cases;
if (subset) opt.merge = true;

let cfg;
try {
  cfg = loadConfig(opt.config);
} catch (e) {
  die(e instanceof ConfigError ? e.message : `cannot read ${opt.config}: ${e.message}`, 2);
}
const ROOT = path.dirname(path.resolve(opt.config));
const isDir = (d) => existsSync(d) && statSync(d).isDirectory();
const W = isDir(opt.target) ? path.resolve(opt.target) : path.resolve(ROOT, cfg.workDir || "test-work", opt.target);
if (!isDir(W)) die(`no work folder ${W}`, 2);
const scope = path.basename(W);
const sub = (s) => String(s ?? "").replace(/<scope>|\{scope\}/g, scope);
const inW = (p) => !path.relative(W, p).startsWith("..") && !path.isAbsolute(path.relative(W, p));
const log = (m) => console.log(`[run] ${m}`);

const stacks = (cfg.stacks || []).filter((s) => (!opt.only || opt.only.includes(s.id)) && !opt.skip.includes(s.id));
if (!stacks.length) die(`no stack to run (test.config.json stacks: ${(cfg.stacks || []).map((s) => s.id).join(", ") || "none"})`, 2);

// environment: --env, else the only one, else "local"
const envs = Array.isArray(cfg.environments)
  ? Object.fromEntries(cfg.environments.map((e) => [e.name, e]))
  : cfg.environments || {};
const envName = opt.env || (Object.keys(envs).length === 1 ? Object.keys(envs)[0] : "local");
if (opt.env && !envs[opt.env]) die(`--env ${opt.env}: not in test.config.json environments (${Object.keys(envs).join(", ")})`, 2);
let server = envs[envName]?.server || null;
// what a test file needs to know, so it never reads the config or this script: env vars set for every stack
let E = envs[envName] || {};
const stackEnv = {
  ...process.env,
  VT_ENV: envName,
  VT_SCOPE: scope,
  ...(E.baseUrl ? { BASE_URL: E.baseUrl } : {}),
  ...(E.apiBase || E.baseUrl ? { API_BASE: E.apiBase || E.baseUrl } : {}),
  ...(opt.merge ? { E2E_MERGE: "1", API_MERGE: "1" } : {}),
  ...(cfg.ui?.idAttr ? { VT_UI_ID_ATTR: cfg.ui.idAttr } : {}), // e2e-kit: which attribute names a design ID in an error
};
delete stackEnv.VT_CASES; // set per run below, never inherited
const fresh = server?.fresh || "per-stack";

// ── server ──────────────────────────────────────────────────────────────────
const procs = new Set(); // every server started and not stopped yet (killed on Ctrl-C)
const answers = async (url) => {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
    return r.status < 500;
  } catch {
    return false;
  }
};
const until = async (cond, ms, what) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await cond()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timeout (${ms / 1000}s) waiting for ${what}`);
};
const kill = (p) => {
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else {
    try {
      process.kill(-p.pid, "SIGTERM");
    } catch {
      /* already gone */
    }
  }
};
// start `srv` (a server config, maybe moved to another port); null = the one already running is used
async function startServer(srv, onErr = (d) => process.stderr.write(`[server] ${d}`)) {
  if (fresh === "none" && (await answers(srv.ready))) {
    log(`using the server already on ${srv.ready}`);
    return null;
  }
  if (await answers(srv.ready)) throw new Error(`${srv.ready} already answers — stop that server first (clean data needed), or set "fresh": "none"`);
  const p = spawn(srv.start, {
    cwd: path.resolve(ROOT, srv.cwd || "."),
    env: { ...process.env, ...(srv.env || {}) },
    shell: true,
    stdio: ["ignore", "ignore", "pipe"],
    detached: process.platform !== "win32",
    windowsHide: true,
  });
  procs.add(p);
  p.stderr.on("data", onErr);
  await until(() => answers(srv.ready), (srv.timeoutSec || 30) * 1000, `${srv.ready}`);
  log(`server up: ${srv.start} → ${srv.ready}`);
  return p;
}
async function stopServer(p, srv) {
  if (!p) return;
  procs.delete(p);
  kill(p);
  await until(async () => !(await answers(srv.ready)), 15000, "server stop").catch((e) => log(e.message));
  log(`server stopped${srv !== server ? ` (${srv.ready})` : ""}`);
}
process.on("SIGINT", () => {
  for (const p of procs) kill(p);
  process.exit(130);
});
// the server config, BASE_URL and API_BASE moved to `port` (server.portEnv set to it)
const freePort = async () => {
  const net = await import("node:net");
  return new Promise((ok, ko) => {
    const s = net.createServer().once("error", ko).listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => ok(p));
    });
  });
};
const at = (u, port) => u && String(u).replace(/^(\w+:\/\/[^/:?#]+)(:\d+)?/, `$1:${port}`);
const onPort = (port) => ({
  srv: { ...server, ready: at(server.ready, port), env: { ...(server.env || {}), [server.portEnv]: String(port) } },
  env: { ...(E.baseUrl ? { BASE_URL: at(E.baseUrl, port) } : {}), ...(E.apiBase || E.baseUrl ? { API_BASE: at(E.apiBase || E.baseUrl, port) } : {}) },
});

// ── collect arguments ───────────────────────────────────────────────────────
const KEY = { "jest-json": "--jest-json", junit: "--junit", "e2e-json": "--e2e-json", "api-json": "--api-json" };
function collectArgs() {
  const a = ["--cases", path.join(W, "cases.md"), "--out", path.join(W, "results.json"), "--root", ROOT];
  const dirs = new Set();
  for (const s of stacks) {
    for (const [k, rel] of opt.merge && !subset ? [] : Object.entries(s.results || {})) {
      const p = path.resolve(ROOT, sub(rel));
      if (!KEY[k]) die(`stack ${s.id}: unknown results key "${k}" (jest-json / junit / e2e-json / api-json)`, 2);
      if ((k === "e2e-json" || k === "api-json") && inW(p)) dirs.add(k === "e2e-json" ? "--e2e-dir" : "--api-dir");
      else if (opt.dry || existsSync(p)) a.push(KEY[k], p, ...(k === "junit" ? ["--stack", s.stack || s.id] : []));
      else log(`stack ${s.id}: no ${k} at ${path.relative(ROOT, p)} — its cases will be NOT RUN`);
    }
    if (s.coverage) {
      const p = path.resolve(ROOT, sub(s.coverage));
      if (opt.dry || existsSync(p)) a.push("--coverage", p, "--label", s.id);
    }
  }
  for (const d of dirs) a.push(d, W);
  if (readdirSync(W).some((f) => /^run-notes.*\.md$/.test(f))) a.push("--notes-dir", W);
  if (existsSync(path.join(W, "diff.md"))) a.push("--diff", path.join(W, "diff.md"));
  if (existsSync(path.join(W, "data-created.md"))) a.push("--data", path.join(W, "data-created.md"));
  for (const m of opt.manual) a.push("--manual", path.resolve(m));
  return a;
}
const node = (script, args) => spawnSync(process.execPath, [path.join(PLUGIN, "core", script), ...args], { cwd: ROOT, stdio: "inherit" });

// ── "each": one run per matching file (parallel groups W/e2e-a.mjs, W/e2e-b.mjs …), {file} in `run` ──────────
const globFiles = (pattern) => {
  const abs = path.resolve(ROOT, sub(pattern));
  const dir = path.dirname(abs);
  const re = new RegExp(`^${path.basename(abs).replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
  return isDir(dir) ? readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => path.join(dir, f)) : [];
};
// [null] = a plain stack (one run); --files keeps only those files of an "each" stack
const filesOf = (s) => (!s.each ? [null] : globFiles(s.each).filter((f) => !opt.files || opt.files.some((x) => path.resolve(ROOT, x) === f)));
// the kit's `out` for a file: W/e2e-a.mjs → W/e2e-a/ (file name without extension, next to it)
const outDirOf = (f) => path.join(path.dirname(f), path.basename(f).replace(/\.[^.]+$/, ""));
const cmdOf = (s, f) => {
  const cwd = path.resolve(ROOT, sub(s.dir || "."));
  return { cwd, cmd: f ? sub(s.run).replace(/\{file\}/g, path.relative(cwd, f).replace(/\\/g, "/")) : sub(s.run) };
};

// ── the runs: one per stack, or per file of an "each" stack ────────────────────
const needs = (s) => !!server && s.server !== false;
const skipped = [];
let units = [];
for (const s of stacks) {
  if (!s.run) skipped.push(`stack ${s.id}: no "run" command — skipped`);
  else if (s.each && !filesOf(s).length) skipped.push(`stack ${s.id}: no file matches ${sub(s.each)}${opt.files ? ` among --files` : ""} — skipped`);
  else for (const f of filesOf(s)) units.push({ s, f });
}

// --failed / --cases: which cases each kit run reruns (+ their Pre, transitively), passed to the kits as VT_CASES
const KIT = { "e2e-json": "e2e-results.json", "api-json": "api-results.json" };
const kitKey = (s) => Object.keys(s.results || {}).find((k) => KIT[k]);
const kitFile = (s, f) => (f ? path.join(outDirOf(f), KIT[kitKey(s)]) : path.resolve(ROOT, sub(s.results[kitKey(s)])));
const notPassed = (p) => {
  try {
    return (JSON.parse(readFileSync(p, "utf8")).tests || []).filter((t) => t.status !== "passed").flatMap((t) => t.ids || []);
  } catch {
    return [];
  }
};
if (subset) {
  const casesMd = path.join(W, "cases.md");
  const preOf = new Map(existsSync(casesMd) ? parseCases(casesMd).cases.map((c) => [c.id, c.pre || []]) : []);
  const withPre = (ids) => {
    const out = new Set();
    const add = (id) => {
      if (out.has(id)) return;
      out.add(id);
      for (const p of preOf.get(id) || []) add(p);
    };
    ids.forEach(add);
    return out;
  };
  units = units.filter((u) => {
    if (kitKey(u.s)) return true;
    skipped.push(`stack ${u.s.id}: not an e2e-kit / api-kit stack — ${opt.failed ? "--failed" : "--cases"} skips it (rerun it with --only ${u.s.id})`);
    return false;
  });
  for (const u of units) {
    const own = opt.failed ? notPassed(kitFile(u.s, u.f)) : opt.cases;
    u.cases = withPre(own);
    // an "each" file that names none of the cases is not started (no server / browser for nothing)
    const src = u.f && existsSync(u.f) ? readFileSync(u.f, "utf8") : null;
    if (src && ![...u.cases].some((id) => src.includes(id))) u.cases = new Set();
  }
  units = units.filter((u) => u.cases.size);
}

// parallel when the runs share nothing: no server, or each its own fresh server (portEnv + per-stack)
const parallel = Math.max(1, Number(cfg.parallel ?? 4) || 1);
const serverUnits = units.filter((u) => needs(u.s));
const together = !opt.pageMap && units.length > 1 && parallel > 1 && (!serverUnits.length || (!!server.portEnv && fresh === "per-stack"));

const wantServer = opt.pageMap ? !!server : serverUnits.length > 0;
if (opt.dry) {
  const short = (x) => (path.isAbsolute(x) ? path.relative(ROOT, x) || "." : x);
  log(`scope ${scope} · W ${path.relative(ROOT, W) || "."} · env ${envName}${server ? ` · server "${server.start}" (${fresh})` : ""}`);
  for (const l of skipped) log(l);
  for (const u of units) log(`${u.s.id}: (${sub(u.s.dir || ".")}) ${cmdOf(u.s, u.f).cmd}${needs(u.s) ? " [server]" : ""}${u.cases ? ` · cases ${[...u.cases].join(",")}` : ""}`);
  if (subset && !units.length) log(opt.failed ? "nothing to rerun: every case in the kit results passed" : "none of these cases is in a kit test file");
  log(together ? `runs start together, ${Math.min(parallel, units.length)} at a time${serverUnits.length ? " — each its own server (portEnv)" : ""}` : "runs one after another");
  if (!opt.merge && stacks.some((s) => s.run && Object.keys(s.results || {}).length))
    log(`each stack deletes its old result files before it runs (--merge keeps them) — no cleanup needed`);
  log(`collect ${collectArgs().map(short).map((x) => (/\s/.test(x) ? `"${x}"` : x)).join(" ")}`);
  if (opt.report) log(`render-html ${short(path.join(W, "results.json"))} --out ${short(path.join(W, "report"))}${opt.keep ? " --keep" : ""}`);
  process.exit(0);
}
if (subset && !units.length) {
  for (const l of skipped) log(l);
  log(opt.failed ? "nothing to rerun: every case in the kit results passed" : "none of these cases is in a kit test file");
  process.exit(0);
}

// One server run at a time per repo: parallel writers' dry runs queue here (fresh server each, same port)
// instead of starting their own server. Lock = <workDir>/_out/run.lock with the owner's pid; a dead owner's lock is taken over.
const LOCK = path.join(ROOT, cfg.workDir || "test-work", "_out", "run.lock");
const ownLock = () => existsSync(LOCK) && readFileSync(LOCK, "utf8").split(" ")[0] === String(process.pid);
// once = true: one try, false when another live run holds it (dead owner: taken over)
async function takeLock(once = false) {
  mkdirSync(path.dirname(LOCK), { recursive: true });
  const end = Date.now() + (server.lockWaitSec ?? 1800) * 1000;
  let said = false;
  for (;;) {
    try {
      writeFileSync(LOCK, `${process.pid} ${scope} ${new Date().toISOString()}`, { flag: "wx" });
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    const pid = Number(readFileSync(LOCK, "utf8").split(" ")[0]);
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch (e) {
      alive = e.code === "EPERM";
    }
    if (!alive) {
      rmSync(LOCK, { force: true });
      continue;
    }
    if (once) return false;
    if (!said) log(`another run (pid ${pid}) is using the server — waiting for it to finish`);
    said = true;
    if (Date.now() > end) die(`waited ${(server.lockWaitSec ?? 1800) / 60} min for run pid ${pid} — ${LOCK}`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}
process.on("exit", () => ownLock() && rmSync(LOCK, { force: true }));
// server.portEnv ("PORT"): a run that finds the configured port taken by another run (a parallel writer's dry run)
// starts its own server on a free port instead of waiting — that env var set, the port in baseUrl / apiBase /
// ready rewritten. A run with nobody else keeps the configured port. Only for a server whose data is its own
// (in memory, per-instance test DB); one sharing a DB leaves portEnv out and queues on the lock.
// Runs started together: the lock (one try) gives the configured port to the first of them, the others a free port.
let configuredPortFree = false;
if (wantServer) {
  if (together) configuredPortFree = await takeLock(true);
  else if (!(await takeLock(!!server.portEnv))) {
    const moved = onPort(await freePort());
    server = moved.srv;
    Object.assign(stackEnv, moved.env);
    log(`port in use by another run — own server on port ${new URL(server.ready).port}`);
  }
}

// --page-map: the server up (own port when busy, as above), core/page-map.mjs → W/page-map.md, nothing else run
if (opt.pageMap) {
  if (!stackEnv.BASE_URL) die("--page-map: no baseUrl in environments." + envName, 2);
  let r = { status: 1 };
  let p = null;
  try {
    if (server) p = await startServer(server);
    r = spawnSync(process.execPath, [path.join(PLUGIN, "core", "page-map.mjs"), "--base", stackEnv.BASE_URL, "--paths", opt.pageMap, "--id-attr", cfg.ui?.idAttr || "data-vd-id", "--out", path.join(W, opt.files?.length === 1 ? `page-map-${path.basename(opt.files[0]).replace(/\.[^.]+$/, "")}.md` : "page-map.md")], { cwd: ROOT, stdio: "inherit", env: stackEnv });
  } catch (e) {
    console.error(`[run] ${e.message}`);
  } finally {
    await stopServer(p, server);
  }
  process.exit(r.status ?? 1);
}

// stale results must not be reported as this run's (--merge keeps them: the kit merges into them).
// "each" stack: only the result files of the files run now (W/e2e-a.mjs → W/e2e-a/e2e-results.json), so a
// parallel group's dry run leaves the other groups' results alone. Otherwise: the configured files, and for
// results inside W the parallel-group files collect picks up (W/e2e*/e2e-results.json, W/api*/api-results.json).
for (const s of opt.merge ? [] : stacks) {
  const files = units.filter((u) => u.s === s).map((u) => u.f);
  if (!files.length) continue;
  for (const [k, rel] of Object.entries(s.results || {})) {
    const p = path.resolve(ROOT, sub(rel));
    const file = KIT[k] || null;
    if (s.each) {
      if (file) for (const f of files) rmSync(path.join(outDirOf(f), file), { force: true });
      continue;
    }
    rmSync(p, { force: true });
    if (file && inW(p)) {
      const pre = file.split("-")[0];
      rmSync(path.join(W, file), { force: true });
      for (const d of readdirSync(W)) if (d.startsWith(pre) && isDir(path.join(W, d))) rmSync(path.join(W, d, file), { force: true });
    }
  }
}
mkdirSync(path.join(ROOT, cfg.workDir || "test-work", "_out"), { recursive: true });
for (const l of skipped) log(l);

const envOf = (u, extra = {}) => ({ ...stackEnv, ...extra, ...(u.cases ? { VT_CASES: [...u.cases].join(",") } : {}) });
// one run in the background: its own server when it needs one, output kept and printed whole at the end
async function runTogether(u) {
  const { cwd, cmd } = cmdOf(u.s, u.f);
  let out = "";
  let srv = server;
  let extra = {};
  let p = null;
  const t0 = Date.now();
  try {
    if (needs(u.s)) {
      if (configuredPortFree) configuredPortFree = false;
      else ({ srv, env: extra } = onPort(await freePort()));
      p = await startServer(srv, (d) => (out += `[server] ${d}`));
    }
    log(`${u.s.id}: ${cmd}${srv !== server ? ` (own server ${srv.ready})` : ""} — started`);
    const r = await new Promise((done) => {
      const c = spawn(cmd, { cwd, shell: true, env: envOf(u, extra), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      c.stdout.on("data", (d) => (out += d));
      c.stderr.on("data", (d) => (out += d));
      c.on("error", (error) => done({ status: null, error }));
      c.on("close", (status) => done({ status }));
    });
    return { ...r, t0, t1: Date.now() };
  } catch (e) {
    return { status: null, error: e, t0, t1: Date.now() };
  } finally {
    await stopServer(p, srv);
    console.log(`\n── ${u.s.id}${u.f ? ` ${path.relative(ROOT, u.f).replace(/\\/g, "/")}` : ""} ${"─".repeat(40)}\n${out.trimEnd()}\n`);
  }
}

let broken = 0;
const status = [];
const done = new Map(); // unit → { status, error, t0, t1 }
let proc = null; // one after another: the server of the current stack
try {
  if (together) {
    let i = 0;
    const worker = async () => {
      while (i < units.length) {
        const u = units[i++];
        done.set(u, await runTogether(u));
      }
    };
    log(`${units.length} runs start together, ${Math.min(parallel, units.length)} at a time${serverUnits.length ? " — each its own server" : ""}`);
    await Promise.all(Array.from({ length: Math.min(parallel, units.length) }, worker));
  } else {
    for (const u of units) {
      if (needs(u.s) && (fresh === "per-stack" || !proc)) {
        await stopServer(proc, server);
        proc = await startServer(server);
      } else if (!needs(u.s)) {
        await stopServer(proc, server);
        proc = null;
      }
      const { cwd, cmd } = cmdOf(u.s, u.f);
      log(`${u.s.id}: ${cmd}`);
      const t0 = Date.now();
      const r = spawnSync(cmd, { cwd, shell: true, stdio: "inherit", env: envOf(u), windowsHide: true });
      done.set(u, { status: r.status, error: r.error, t0, t1: Date.now() });
    }
  }
} catch (e) {
  console.error(`[run] ${e.message}`);
  broken++;
} finally {
  await stopServer(proc, server);
}
for (const s of stacks) {
  const us = units.filter((u) => u.s === s && done.has(u));
  if (!us.length) continue;
  const rs = us.map((u) => done.get(u));
  const sec = ((Math.max(...rs.map((r) => r.t1)) - Math.min(...rs.map((r) => r.t0))) / 1000).toFixed(0);
  const exit = [...new Set(rs.map((r) => r.status ?? r.error?.message))].join("/");
  const made = s.each
    ? us.every((u) => Object.values(KIT).some((x) => existsSync(path.join(outDirOf(u.f), x))))
    : Object.values(s.results || {}).some((rel) => existsSync(path.resolve(ROOT, sub(rel))));
  status.push(`${s.id}: exit ${exit} · ${sec}s${made ? "" : " · NO RESULTS FILE"}`);
  // a non-zero exit with a results file = tests failed (a result); without one = the stack did not run
  if (!made && Object.keys(s.results || {}).length) broken++;
}
for (const l of status) log(l);

const c = node("collect.mjs", collectArgs());
if (c.status !== 0) die(`collect.mjs exit ${c.status}`);
if (opt.report) {
  const h = node("render-html.mjs", [path.join(W, "results.json"), "--out", path.join(W, "report"), ...(opt.keep ? ["--keep"] : [])]);
  if (h.status !== 0 && h.status !== 1) die(`render-html.mjs exit ${h.status}`); // 1 = some case failed: a result
}
// what to run next to fix failing tests: only the cases that did not pass (the kits skip the others)
const left = units.filter((u) => kitKey(u.s)).flatMap((u) => notPassed(kitFile(u.s, u.f)));
if (left.length) {
  const keep = argv.filter((a, i) => !["--failed", "--merge", "--keep", "--no-report"].includes(a) && a !== "--cases" && argv[i - 1] !== "--cases" && !(a === "--manual" || argv[i - 1] === "--manual"));
  log(`${new Set(left).size} case(s) did not pass. Rerun only those (+ their Pre), results merged:\n  node ${path.join(PLUGIN, "core", "run.mjs").replace(/\\/g, "/")} ${keep.join(" ")} --failed`);
}
process.exit(broken ? 1 : 0);
