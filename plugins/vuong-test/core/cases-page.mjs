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
//   POST /approve  -> body { name, sha }. sha = the cases.md sha256 the page was made from: another one → 409, nothing
//                     written. The gate is checked again on the file (400 + reasons). Then only the line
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
import { parseCases, isApproved, tablesStartingWith } from "./parsers.mjs";
import { lintCases, coverage, isAssumption } from "./cases-check.mjs";
import { STYLE } from "./report-style.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const sha256 = (s) => createHash("sha256").update(s).digest("hex");
const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** a cases.md cell: escaped, but the `<br>` line breaks of the table kept */
const cell = (v) => esc(String(v ?? "").replace(/`/g, "")).replace(/&lt;br\s*\/?&gt;/gi, "<br>");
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
  const { spec, errors, warns } = lintCases(casesFile);
  const cov = coverage(spec, flows);
  const assumptions = spec.cases.filter(isAssumption);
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

/** data-plan.md rows the user must act on: How to get = user-provides / cannot */
function dataToSupply(file) {
  if (!file || !existsSync(file)) return [];
  const rows = tablesStartingWith(readFileSync(file, "utf8"), "Need").flatMap((t) => t.rows);
  return rows.filter((r) => /user-provides|cannot/i.test(r["how to get"] || ""));
}

const EXTRA_CSS = `.gap td{background:#fdecec}.assume td{background:#fff8e1}.filters{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}.filters select{padding:4px}.approve{border:1px solid #e4e7eb;border-radius:8px;padding:12px 14px;margin:24px 0}.approve input{padding:6px;min-width:220px}.approve button{padding:6px 16px;margin-left:8px;font-weight:600}.approve button:disabled{opacity:.5}.lock{color:#8a6d00;margin-top:6px}.ok{color:#0a7a3b;font-weight:600}.bad{color:#b91c1c}`;

function page({ g, flows, data }) {
  const { spec, cov, errors, warns, assumptions } = g;
  const approved = isApproved(spec);
  const areaOf = new Map();
  for (const grp of cov.groups) for (const c of grp.cases) areaOf.set(c.id, [...(areaOf.get(c.id) || []), grp.root]);
  const count = (xs) => Object.entries(xs.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {}));
  const chip = (label, n, cls = "") => `<span class="chip ${cls}${n ? "" : " zero"}">${esc(label)} ${n}</span>`;
  const opts = (vals) => [...new Set(vals.filter(Boolean))].sort().map((v) => `<option>${esc(v)}</option>`).join("");
  const supply = dataToSupply(data);

  const coverageHtml = cov.hasFlows
    ? `<table><thead><tr><th></th><th>Area (entry point + its branches)</th><th>Items with case</th><th>Cases</th><th>Layers</th><th>Gaps</th></tr></thead><tbody>${cov.groups
        .map((grp) => {
          const mark = grp.gaps.length ? (grp.covered.length ? "◐" : "✗") : "✓";
          return `<tr class="${grp.gaps.length ? "gap" : ""}"><td>${mark}</td><td><b>${esc(grp.root)}</b> ${esc(grp.text)}</td><td>${grp.covered.length}/${grp.refs.length}${grp.excluded.length ? ` (${grp.excluded.length} out of scope)` : ""}</td><td>${grp.cases.map((c) => `<a href="#case-${esc(c.id)}">${esc(c.id)}</a>`).join(", ") || "—"}</td><td>${count(grp.cases.map((c) => c.layer || "?")).map(([k, v]) => `${esc(k)} ${v}`).join(", ")}</td><td>${grp.gaps.map((r) => `<a href="#gap-${esc(r)}">${esc(r)}</a>`).join(", ")}</td></tr>`;
        })
        .join("")}</tbody></table>`
    : `<p class="warn">flows.md not found (${esc(flows)}): gaps cannot be checked — the cases are grouped by their Flow column.</p>`;

  const gapsHtml = cov.gaps.length
    ? `<h2 id="gaps">Gaps <span class="muted">— no case and not in Not covered: add a case, or move it to Not covered with a reason (in chat), then reload</span></h2><table><thead><tr><th>Ref</th><th>Under</th><th>What</th><th>Result</th></tr></thead><tbody>${cov.gaps
        .map((r) => {
          const it = cov.items.get(r);
          return `<tr class="gap" id="gap-${esc(r)}"><td>${esc(r)}</td><td>${esc(it.under)}</td><td>${esc(it.text)}</td><td>${esc(it.result)}</td></tr>`;
        })
        .join("")}</tbody></table>`
    : "";

  const attention = [
    ...errors.map((e) => `<li class="bad">${esc(e)}</li>`),
    ...(cov.gaps.length ? [`<li>${cov.gaps.length} gap(s): ${cov.gaps.map((r) => `<a href="#gap-${esc(r)}">${esc(r)}</a>`).join(", ")}</li>`] : []),
    ...(assumptions.length ? [`<li>${assumptions.length} assumption case(s) — BA must answer first, or mark them BLOCKED: ${assumptions.map((c) => `<a href="#case-${esc(c.id)}">${esc(c.id)}</a>`).join(", ")}</li>`] : []),
  ];

  const supplyHtml = supply.length
    ? `<h2 id="data">Data to supply <span class="muted">(data-plan.md — cases whose data is still missing at run time are BLOCKED)</span></h2><table><thead><tr><th>Need</th><th>Concrete data</th><th>How to get</th><th>Cases</th><th>Status</th></tr></thead><tbody>${supply
        .map((r) => `<tr><td>${cell(r.need)}</td><td>${cell(r["concrete data (key / state / file)"] ?? r["concrete data"])}</td><td>${cell(r["how to get"])}</td><td>${cell(r.cases)}</td><td>${cell(r.status)}</td></tr>`)
        .join("")}</tbody></table>`
    : "";

  const caseRows = spec.cases
    .map((c) => `<tr id="case-${esc(c.id)}" class="${isAssumption(c) ? "assume" : ""}" data-area="${esc((areaOf.get(c.id) || []).join("|"))}" data-layer="${esc(c.layer)}" data-priority="${esc(c.priority.toLowerCase())}" data-type="${esc(c.type.toLowerCase())}"><td>${cell(c.id)}</td><td>${cell(c.layer)}</td><td>${cell(c.flow)}</td><td>${cell(c.type)}</td><td>${cell(c.priority)}</td><td>${cell(c.pre.join(", "))}</td><td>${cell(c.steps)}</td><td>${cell(c.expected)}</td><td>${cell(c.source)}</td><td>${cell(c.data)}</td><td>${cell(c.writes)}</td></tr>`)
    .join("");

  const notCovered = spec.notCovered.length
    ? `<table><thead><tr><th>Flow ref</th><th>Reason</th></tr></thead><tbody>${spec.notCovered.map((n) => `<tr><td>${cell(n.ref)}</td><td>${cell(n.reason)}</td></tr>`).join("")}</tbody></table>`
    : `<p class="muted">none</p>`;

  const approveHtml = approved
    ? `<div class="approve"><span class="ok">Approved by ${esc(spec.approvedBy)} on ${esc(spec.approvedDate)}</span></div>`
    : `<div class="approve" data-sha="${g.sha}"><b>Approve these cases</b> <span class="muted">— the person who runs the tests approves; this writes only the “Approved by” line of cases.md</span><br><br>
<label>Your name <input id="name" autocomplete="name"></label><button id="approve"${g.ok ? "" : " disabled"}>Approve</button>
${g.ok ? "" : `<div class="lock">Locked: ${g.reasons.map(esc).join(" · ")}</div>`}<div id="result"></div></div>`;

  const script = `<script>
const q = (s) => document.querySelector(s);
function filter() {
  const f = { area: q("#f-area").value, layer: q("#f-layer").value, priority: q("#f-priority").value, type: q("#f-type").value };
  let n = 0;
  for (const tr of document.querySelectorAll("#cases tbody tr")) {
    const show = (!f.area || tr.dataset.area.split("|").includes(f.area)) && (!f.layer || tr.dataset.layer === f.layer) && (!f.priority || tr.dataset.priority === f.priority) && (!f.type || tr.dataset.type === f.type);
    tr.hidden = !show;
    if (show) n++;
  }
  q("#shown").textContent = n;
}
document.querySelectorAll(".filters select").forEach((s) => s.addEventListener("change", filter));
${approved ? "" : `const box = q(".approve");
const btn = document.getElementById("approve");
btn.addEventListener("click", async () => {
  const out = q("#result");
  const name = q("#name").value.trim();
  if (!name) { out.innerHTML = '<p class="bad">Type your name first.</p>'; return; }
  btn.disabled = true;
  out.textContent = "Saving…";
  try {
    const r = await fetch("approve", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, sha: box.dataset.sha }) });
    const j = await r.json();
    if (r.ok) {
      out.innerHTML = '<p class="ok">Approved — cases.md saved (old copy: cases.md.bak). You can close this tab and go back to the chat.</p>' + (j.next ? '<b>Next</b><pre></pre>' : "");
      if (j.next) out.querySelector("pre").textContent = j.next;
      return;
    }
    out.innerHTML = '<p class="bad"></p>';
    out.querySelector("p").textContent = "Not saved: " + (j.reasons || [j.error || r.status]).join(" · ");
  } catch (e) {
    out.innerHTML = '<p class="bad"></p>';
    out.querySelector("p").textContent = "Not saved: the server is not reachable (" + e.message + "). Is cases-page.mjs still running?";
  }
  btn.disabled = false;
});
`}</script>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cases — ${esc(spec.scope)}</title><style>${STYLE}${EXTRA_CSS}</style></head><body>
<h1>Cases <span class="muted">${esc(spec.scope)}</span></h1>
<table class="meta"><tbody>
<tr><td>Scope</td><td>${cell(spec.scopeLine || "—")}</td></tr>
<tr><td>Environment</td><td>${esc(spec.environment || "—")}</td></tr>
<tr><td>Writes data</td><td>${esc(spec.writesData || "—")}</td></tr>
<tr><td>Flows</td><td>${cell(spec.flows || "—")}</td></tr>
<tr><td>Approval</td><td>${approved ? `<span class="ok">Approved by ${esc(spec.approvedBy)} on ${esc(spec.approvedDate)}</span>` : "not approved yet"}</td></tr>
</tbody></table>
<div class="summary">${chip("Cases", spec.cases.length)}${count(spec.cases.map((c) => c.layer || "?")).map(([k, v]) => chip(k, v)).join("")}${chip("Gaps", cov.gaps.length, cov.gaps.length ? "failed" : "")}${chip("Assumptions", assumptions.length, assumptions.length ? "blocked" : "")}${chip("Lint errors", errors.length, errors.length ? "failed" : "")}${chip("Warnings", warns.length)}</div>
${attention.length ? `<h2 id="attention">Needs attention</h2><ul>${attention.join("")}</ul>` : ""}
${warns.length ? `<details><summary>${warns.length} warning(s) — do not block approval</summary><ul>${warns.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>` : ""}
<h2 id="coverage">Coverage</h2>${coverageHtml}
${gapsHtml}
${supplyHtml}
<h2 id="cases-h">Cases <span class="muted">(<span id="shown">${spec.cases.length}</span> shown)</span></h2>
<div class="filters">
<select id="f-area"><option value="">every area</option>${opts(cov.groups.filter((x) => x.cases.length).map((x) => x.root))}</select>
<select id="f-layer"><option value="">every layer</option>${opts(spec.cases.map((c) => c.layer))}</select>
<select id="f-priority"><option value="">every priority</option>${opts(spec.cases.map((c) => c.priority.toLowerCase()))}</select>
<select id="f-type"><option value="">every type</option>${opts(spec.cases.map((c) => c.type.toLowerCase()))}</select>
</div>
<table id="cases"><thead><tr><th>ID</th><th>Layer</th><th>Flow</th><th>Type</th><th>Priority</th><th>Pre</th><th>Steps</th><th>Expected</th><th>Source</th><th>Data</th><th>Writes</th></tr></thead><tbody>${caseRows}</tbody></table>
<h2 id="not-covered">Not covered</h2>${notCovered}
${approveHtml}
${script}
</body></html>`;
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
  const tmp = `${casesFile}.tmp`;
  writeFileSync(tmp, setApproval(text, name, date));
  try {
    if (!isApproved(parseCases(tmp))) throw new Error("the written header does not read as an approval");
  } catch (e) {
    rmSync(tmp, { force: true });
    return [500, { reasons: [`not saved: ${e.message}`] }];
  }
  try {
    copyFileSync(casesFile, `${casesFile}.bak`);
    renameSync(tmp, casesFile);
  } catch (e) {
    rmSync(tmp, { force: true });
    return [500, { reasons: [`not saved (${e.code || e.message}) — is cases.md open or locked in another program?`] }];
  }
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
      if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) return send(200, page({ g: gate(casesFile, flows), flows, data }), "text/html");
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
