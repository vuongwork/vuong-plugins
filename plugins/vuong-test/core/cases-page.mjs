#!/usr/bin/env node
// Step 5 page: read the cases of a scope in the browser and approve them with one button.
//
//   node cases-page.mjs W/cases.md [--flows W/flows.md] [--data W/data-plan.md] [--port <n>] [--no-open] [--keep]
//
// Serves on 127.0.0.1 only (port 0 = any free port, the default) and opens the page unless --no-open; runs until Ctrl+C.
// After a successful Approve the server stops (exit 0) unless --keep, so a background run reports the approval.
// flows.md / data-plan.md default to the files next to cases.md. Every GET re-reads the files, so after a change made
// in chat a reload shows it.
//   GET  /         -> the page: coverage by area (as cases-summary.mjs), gaps, assumption cases, lint errors, data the
//                     user must supply (data-plan.md rows `user-provides` / `cannot`), every case (filters), Not covered,
//                     and the Approve form. Approve is locked while there is a lint error, a gap or an assumption case.
//   POST /fix      -> body { sha, kind, target, value }: clear one item of the action block (cases-fix.mjs) — a gap to
//                     Not covered with a reason, the Source of an assumption case, or that case run as BLOCKED. Same sha
//                     check and .bak / .tmp write as Approve; refused once the file is approved.
//   POST /approve  -> body { name, sha }. sha = the cases.md sha256 the page was made from: another one → 409, nothing
//                     written. The gate is checked again on the file (400 + reasons; the gate lints the UI column and
//                     frame anchors against design-data.json as lint-cases.mjs does). Then only the line
//                     `- Approved by: <name>   ·   Date: <today>` is written (inserted after the header lines when
//                     missing); the old file → cases.md.bak; written through a .tmp that must parse as approved.
//                     Reply { ok, path, backup, next } (next = what next.mjs prints for the work folder).
// A request whose Host is not this server's address, or whose Origin is another site, is refused (403).
// Exit codes: 2 usage.
import http from "node:http";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, copyFileSync, renameSync, rmSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseCases, isApproved } from "./parsers.mjs";
import { lintCases, coverage, isOpenAssumption } from "./cases-check.mjs";
import { casesPageHtml } from "./cases-page-html.mjs";
import { addNotCovered, setSource, badValue, BLOCKED_PREFIX } from "./cases-fix.mjs";
import { sourcePaths } from "./source-paths.mjs";
import { findDesignData } from "./design-data.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const localDate = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** Same as vuong-design core/answer.mjs openBrowser (plugins are installed apart, so it is copied). */
export function openBrowser(url) {
  const [cmd, args] = process.platform === "win32" ? ["cmd", ["/c", "start", '""', url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true, windowsVerbatimArguments: process.platform === "win32" }).unref();
  } catch {
    /* the URL is printed anyway */
  }
}

/** What blocks approval now: lint errors, gaps, assumption cases. */
export function gate(casesFile, flows) {
  const text = readFileSync(casesFile, "utf8");
  const { spec, errors, warns } = lintCases(casesFile, { design: findDesignData(path.dirname(path.resolve(casesFile))) }); // as lint-cases.mjs: UI column + frame anchors
  const cov = coverage(spec, flows);
  const assumptions = spec.cases.filter(isOpenAssumption);
  const reasons = [...errors];
  if (cov.gaps.length) reasons.push(`${cov.gaps.length} gap(s) — flow items with no case and not in Not covered: ${cov.gaps.join(", ")}`);
  if (assumptions.length) reasons.push(`${assumptions.length} assumption case(s) — BA must answer first, or mark them BLOCKED: ${assumptions.map((c) => c.id).join(", ")}`);
  return { ok: !reasons.length, reasons, sha: sha256(text), spec, errors, warns, cov, assumptions };
}

/** cases.md text with the approval line set: replaces `- Approved by:`, or inserts it after the header lines. */
export function setApproval(md, name, date) {
  const eol = /\r\n/.test(md) ? "\r\n" : "\n";
  const line = `- Approved by: ${name}   ·   Date: ${date}`;
  const lines = md.split(/\r?\n/);
  const at = lines.findIndex((l) => /^- Approved by:/.test(l));
  if (at >= 0) {
    lines[at] = line;
    return lines.join(eol);
  }
  const table = lines.findIndex((l) => /^\s*\|/.test(l));
  const end = table < 0 ? lines.length : table;
  let last = lines.findIndex((l) => /^# /.test(l));
  for (let i = 0; i < end; i++) if (/^- /.test(lines[i])) last = i;
  lines.splice(last + 1, 0, line);
  return lines.join(eol);
}

function readBody(req, limit = 10_000) {
  return new Promise((ok, fail) => {
    let s = "";
    req.on("data", (d) => {
      s += d;
      if (s.length > limit) fail(new Error("body too large"));
    });
    req.on("end", () => ok(s));
    req.on("error", fail);
  });
}

/**
 * Replace cases.md with `text`: written to .tmp, `check(parseCases(tmp))` must return "" and the case count must not
 * change, then the old file → cases.md.bak and .tmp → cases.md. Returns "" or why nothing was saved.
 */
function writeCases(casesFile, text, check) {
  const tmp = `${casesFile}.tmp`;
  try {
    writeFileSync(tmp, text);
    const before = parseCases(casesFile).cases.length;
    const spec = parseCases(tmp);
    const why = spec.cases.length !== before ? `the write would change the number of cases (${before} → ${spec.cases.length})` : check(spec);
    if (why) throw new Error(why);
    copyFileSync(casesFile, `${casesFile}.bak`);
    renameSync(tmp, casesFile);
    return "";
  } catch (e) {
    rmSync(tmp, { force: true });
    return `not saved: ${e.code ? `${e.code} — is cases.md open or locked in another program?` : e.message}`;
  }
}

/**
 * POST /fix — clear one item of the action block from the page:
 *   { kind: "not-covered", target: <gap ref>, value: <reason> } → a Not covered row
 *   { kind: "source", target: <case ID>, value: <source> }      → the Source of an open assumption case
 *   { kind: "blocked", target: <case ID>, value: <reason> }     → Source `assumption — BLOCKED: <reason>`
 */
function fix(casesFile, flows, body) {
  const text = readFileSync(casesFile, "utf8");
  if (body?.sha !== sha256(text)) return [409, { reasons: ["cases.md changed since the page was loaded — reload the page"] }];
  const g = gate(casesFile, flows);
  if (isApproved(g.spec)) return [409, { reasons: [`already approved by ${g.spec.approvedBy} on ${g.spec.approvedDate} — change cases.md in chat`] }];
  const { kind, target, value } = body || {};
  let out;
  if (kind === "not-covered") {
    if (!g.cov.gaps.includes(target)) return [400, { reasons: [`${target} is not a gap now — reload the page`] }];
    const bad = badValue(value, "reason");
    if (bad) return [400, { reasons: [bad] }];
    out = addNotCovered(text, target, value);
  } else if (kind === "source" || kind === "blocked") {
    if (!g.assumptions.some((c) => c.id === target)) return [400, { reasons: [`${target} is not an open assumption case now — reload the page`] }];
    const bad = badValue(value, kind === "source" ? "source" : "reason");
    if (bad) return [400, { reasons: [bad] }];
    if (kind === "source" && /assumption/i.test(value)) return [400, { reasons: ["a source cannot be an assumption: name the document and cell, or the person and date"] }];
    out = setSource(text, target, kind === "source" ? value : `${BLOCKED_PREFIX}${value.trim()}`);
  } else return [400, { reasons: [`unknown fix "${kind}"`] }];
  const why = writeCases(casesFile, out, () => "");
  return why ? [500, { reasons: [why] }] : [200, { ok: true }];
}

function approve(casesFile, flows, body, date) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const text = readFileSync(casesFile, "utf8");
  if (body?.sha !== sha256(text)) return [409, { reasons: ["cases.md changed since the page was loaded — reload the page"] }];
  const g = gate(casesFile, flows);
  if (isApproved(g.spec)) return [409, { reasons: [`already approved by ${g.spec.approvedBy} on ${g.spec.approvedDate}`] }];
  const reasons = [...g.reasons];
  if (!name || name.length > 100 || /[|·:\r\n]/.test(name) || !isApproved({ approvedBy: name, approvedDate: date }))
    reasons.push(`name "${name}" is not a name (empty, not text, too long, has | · : or a line break, or reads like "pending")`);
  if (reasons.length) return [400, { reasons }];
  const bad = writeCases(casesFile, setApproval(text, name, date), (spec) => (isApproved(spec) ? "" : "the written header does not read as an approval"));
  if (bad) return [500, { reasons: [bad] }];
  const r = spawnSync(process.execPath, [path.join(HERE, "next.mjs"), path.dirname(path.resolve(casesFile))], { encoding: "utf8" });
  return [200, { ok: true, name, path: casesFile, backup: `${casesFile}.bak`, next: (r.stdout || "").trim() }];
}

/** Start the page server. Resolves { url, close() }. */
export function start(casesFile, { flows, data, port = 0, open = openBrowser, today = localDate, onApproved = () => {} } = {}) {
  casesFile = path.resolve(casesFile);
  const dir = path.dirname(casesFile);
  flows = path.resolve(flows || path.join(dir, "flows.md"));
  data = path.resolve(data || path.join(dir, "data-plan.md"));
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type = "application/json") => {
      res.writeHead(code, { "content-type": `${type}; charset=utf-8`, "cache-control": "no-store" });
      res.end(type === "application/json" ? JSON.stringify(body) : body);
    };
    const { port: p } = server.address();
    const hosts = [`127.0.0.1:${p}`, `localhost:${p}`];
    if (!hosts.includes(req.headers.host) || (req.headers.origin && !hosts.map((h) => `http://${h}`).includes(req.headers.origin)))
      return send(403, { error: "forbidden" });
    try {
      if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) return send(200, casesPageHtml({ g: gate(casesFile, flows), flows, data, sources: sourcePaths(dir) }), "text/html");
      if (req.method === "POST" && req.url === "/fix") {
        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch {
          return send(400, { reasons: ["body is not JSON"] });
        }
        const [code, out] = fix(casesFile, flows, body);
        if (code === 200) console.log(`[vuong-test] page: ${body.kind} ${body.target} → cases.md (old copy: cases.md.bak)`);
        return send(code, out);
      }
      if (req.method === "POST" && req.url === "/approve") {
        let body;
        try {
          body = JSON.parse(await readBody(req));
        } catch {
          return send(400, { reasons: ["body is not JSON"] });
        }
        const [code, out] = approve(casesFile, flows, body, today());
        send(code, out);
        if (code === 200) {
          console.log(`[vuong-test] approved by ${out.name} → ${casesFile} (old copy: cases.md.bak)`);
          onApproved(out);
        }
        return;
      }
      return send(404, { error: "not found" });
    } catch (e) {
      return send(500, { reasons: [e.message] });
    }
  });
  return new Promise((ok, fail) => {
    server.on("error", fail);
    server.listen(port, "127.0.0.1", () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      open(url);
      ok({ url, close: () => new Promise((done) => server.close(done)) });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const argv = process.argv.slice(2);
  const opt = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--flows") opt.flows = argv[++i];
    else if (argv[i] === "--data") opt.data = argv[++i];
    else if (argv[i] === "--port") opt.port = Number(argv[++i]);
    else if (argv[i] === "--no-open") opt.open = () => {};
    else if (argv[i] === "--keep") opt.keep = true;
    else pos.push(argv[i]);
  }
  if (!pos[0] || !existsSync(pos[0])) {
    console.error(`${pos[0] ? `not found: ${pos[0]}\n` : ""}usage: cases-page.mjs W/cases.md [--flows W/flows.md] [--data W/data-plan.md] [--port <n>] [--no-open] [--keep]`);
    process.exit(2);
  }
  // after a save the server stops (unless --keep), so whoever started it in the background learns it at once
  if (!opt.keep) opt.onApproved = () => setTimeout(() => process.exit(0), 300);
  start(pos[0], opt).then(
    (s) => console.log(`[vuong-test] open ${s.url} — read the cases, then type your name and press Approve; Ctrl+C to stop`),
    (e) => {
      console.error(`[vuong-test] cannot start the page server: ${e.message}`);
      process.exit(2);
    },
  );
}
