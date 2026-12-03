#!/usr/bin/env node
// results.json → one self-contained HTML report (screenshots embedded) (layout of a standard UT report).
//
//   node render-html.mjs W/results.json --out W/report/ [--name <label>] [--keep] [--no-next]
// A failed case with `design` (collect.mjs) gets a "Design & code" block under the failed tests (report-design.mjs).
// Then prints what to read now (next.mjs) for the work folder of results.json.
//
// Writes <out>/index.html (or <out>/<label>.html with --name), replaced on every run, so the latest report always
// has the same name. --keep also keeps a timestamped copy in <out>/history/ (a run you want to compare later).
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync } from "node:fs";
import path from "node:path";
import { casesWithStatus, printNext, isApproved } from "./parsers.mjs";
import { STYLE } from "./report-style.mjs";
import { designBlocks } from "./report-design.mjs";
import { BRAND_HEAD, BRAND_FOOT, brandTitle } from "./brand.mjs";
import { notRunReason, runVerdict, expectedActual } from "./report-parts.mjs";

const argv = process.argv.slice(2);
const input = argv.find((a) => !a.startsWith("--") && argv[argv.indexOf(a) - 1] !== "--out" && argv[argv.indexOf(a) - 1] !== "--name");
const outDir = argv.includes("--out") ? argv[argv.indexOf("--out") + 1] : path.dirname(input || ".");
const label = argv.includes("--name") ? argv[argv.indexOf("--name") + 1] : "";
if (!input) {
  console.error("usage: render-html.mjs <results.json> [--out <dir>] [--name <label>] [--keep]");
  process.exit(2);
}
const R = JSON.parse(readFileSync(input, "utf8"));
const baseDir = path.dirname(path.resolve(input));

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const pad = (n) => String(n).padStart(2, "0");
const ms = (n) => `${Number(n || 0).toFixed(0)} ms`;
const pct = (n) => (n == null ? "—" : `${Number(n).toFixed(2)}%`);

// ── case status from tagged tests ──
const cases = casesWithStatus(R);
const caseIds = new Set(R.cases.map((c) => c.id));
const untagged = R.tests.filter((t) => !t.ids.length);
const unknownTag = R.tests.filter((t) => t.ids.length && !t.ids.some((id) => caseIds.has(id)));
const count = (arr, k) => arr.filter((x) => x.status === k).length;
const tSum = { passed: count(R.tests, "passed"), failed: count(R.tests, "failed"), skipped: count(R.tests, "skipped") };
const cSum = Object.fromEntries(["passed", "failed", "blocked", "notrun"].map((k) => [k, count(cases, k)]));

// user's verdict on failed tests (W/triage.md); latest row per case wins
const TRIAGE = { "app-correct": "app correct — expected to fix", "test-wrong": "test wrong — test to fix", bug: "bug confirmed", "spec-unclear": "spec unclear — asked BA" };
const triageOf = Object.fromEntries((R.triage || []).map((t) => [t.case, t]));
const LABEL = { passed: "✓ PASS", failed: "✗ FAIL", skipped: "– SKIP", blocked: "■ BLOCKED", notrun: "○ NOT RUN" };

let shotKey = 0;
const img = (p, k = "") => {
  const f = path.isAbsolute(p) ? p : path.resolve(baseDir, p);
  if (!existsSync(f)) return `<div class="muted">missing screenshot ${esc(p)}</div>`;
  const ext = path.extname(f).slice(1).toLowerCase().replace("jpg", "jpeg");
  return `<a class="shot"><img${k ? ` data-k="${k}"` : ""} alt="${esc(path.basename(f))}" src="data:image/${ext};base64,${readFileSync(f).toString("base64")}"><span>${esc(path.basename(f))}</span></a>`;
};

const dgn = designBlocks(baseDir, esc);
const m = R.meta;
const metaRows = [
  ["Scope", m.scope],
  ["Commit", m.commit],
  ["Environment", m.environment],
  ["Writes data", m.writesData],
  ["Approved by", [m.approvedBy, m.approvedDate].filter(Boolean).join(" · ")],
  ["Flows", m.flows ?? m.inventory],
  ["Generated", new Date(m.generatedAt).toLocaleString()],
  ...(R.inputs?.manual?.length ? [["Manual runs", R.inputs.manual.join(" · ")]] : []),
]
  .map(([k, v]) => `<tr><td>${k}</td><td>${esc(v) || '<span class="muted">—</span>'}</td></tr>`)
  .join("");

const warnings = [
  !isApproved(m) ? "cases.md has no approver — step 5 (approval) was not recorded." : "",
  untagged.length ? `${untagged.length} test(s) have no [ID] tag: their expected results are not traced to a case.` : "",
  unknownTag.length ? `${unknownTag.length} test(s) carry tags that are not in cases.md.` : "",
]
  .filter(Boolean)
  .map((w) => `<div class="warn">${esc(w)}</div>`)
  .join("");

const notCovered = R.notCovered.length
  ? `<table><thead><tr><th>Flow ref</th><th>Reason</th></tr></thead><tbody>${R.notCovered
      .map((n) => `<tr><td>${esc(n.ref)}</td><td>${esc(n.reason)}</td></tr>`)
      .join("")}</tbody></table>`
  : '<p class="muted">None listed.</p>';

// spec vs code differences: a test of a listed case decides whether the difference is reproduced
const statusById = Object.fromEntries(cases.map((c) => [c.id, c.status]));
const DIFF_LABEL = { reproduced: "✗ reproduced", "not-reproduced": "✓ not reproduced", unverified: "○ unverified" };
const DIFF_CLS = { reproduced: "failed", "not-reproduced": "passed", unverified: "notrun" };
const diffs = (R.diff || []).map((d) => {
  const st = d.cases.map((id) => statusById[id]).filter(Boolean);
  const state = st.includes("failed") ? "reproduced" : st.length && st.every((s) => s === "passed") ? "not-reproduced" : "unverified";
  return { ...d, state };
});
const dSum = Object.fromEntries(Object.keys(DIFF_LABEL).map((k) => [k, diffs.filter((d) => d.state === k).length]));
const diffHtml = diffs.length
  ? `<p class="muted">Spec says one thing, code another. "reproduced" = a test of a listed case failed on it. Decide per row whether the code or the spec document changes.</p>` +
    `<table><thead><tr><th>Diff</th><th>Area</th><th>Spec says</th><th>Source</th><th>Code does</th><th>file:line</th><th>Cases</th><th>State</th><th>Decision</th></tr></thead><tbody>${diffs
      .map(
        (d) =>
          `<tr><td><b>${esc(d.id)}</b></td><td>${esc(d.area)}</td><td>${esc(d.spec)}</td><td>${esc(d.source)}</td><td>${esc(d.code)}</td><td>${esc(d.where)}</td><td>${esc(d.cases.join(", "))}</td>` +
          `<td class="status ${DIFF_CLS[d.state]}">${DIFF_LABEL[d.state]}</td><td>${esc(d.decision) || '<span class="muted">open</span>'}</td></tr>`
      )
      .join("")}</tbody></table>`
  : '<p class="muted">No diff.md given.</p>';
const assumptionCases = cases.filter((c) => /assumption/i.test(c.source)).length;

const anchor = (t) => `t-${(R.tests.indexOf(t) + 1)}`;
const errHtml = (e) =>
  esc(e)
    .split("\n")
    .map((l) => l.replace(/^(\s*)(Expected|Actual|Mong đợi|Thực tế|Check|Kiểm tra)\s*:/i, "$1<b>$2:</b>"))
    .join("\n");
const isErr = (x) => x.status >= 400 || x.status === 0;
const apiCell = (t) => {
  const xs = t.exchanges || [];
  if (!xs.length) return '<span class="muted">—</span>';
  const bad = xs.filter(isErr);
  return (
    (bad.length ? `<div class="err">${bad.slice(0, 3).map((x) => `${esc(x.method)} ${esc(String(x.url).replace(/^https?:\/\/[^/]+/, "").replace(/\?.*/, ""))} → ${esc(x.status || x.error)}`).join("\n")}${bad.length > 3 ? `\n… +${bad.length - 3}` : ""}</div>` : "") +
    `<details class="calls"><summary>${xs.length} call(s)${bad.length ? ` · <b class="failed">${bad.length} error</b>` : ""}</summary><table>${xs
      .map((x) => `<tr><td><code>${esc(x.method)}</code></td><td class="u">${esc(x.url)}</td><td class="status ${isErr(x) ? "failed" : "passed"}">${esc(x.status || x.error)}</td><td class="dur">${esc(x.ms)} ms</td></tr>` +
        (x.req || x.res ? `<tr><td></td><td colspan="3">${x.req ? `<pre>→ ${esc(x.req)}</pre>` : ""}${x.res ? `<pre>← ${esc(x.res)}</pre>` : ""}</td></tr>` : ""))
      .join("")}</table></details>`
  );
};
// evidence of one test: every shot, the end / failure shots first; each image gets a key so the case row can show a thumbnail
const shotOrder = (p) => (/(fail|error|end)\.[a-z]+$/i.test(p) ? 0 : 1);
const shotFile = (p) => (path.isAbsolute(p) ? p : path.resolve(baseDir, p));
const hasEvidence = (t) => t.shots.some((p) => existsSync(shotFile(p)));
const shotKeys = new Map(); // test → [{ key, file }] of shots that exist
const shotsBlock = (t) => {
  const sorted = [...t.shots].sort((a, b) => shotOrder(a) - shotOrder(b));
  const keyed = [];
  const html = sorted.map((p) => {
    if (!existsSync(shotFile(p))) return img(p);
    const k = `s${++shotKey}`;
    keyed.push(k);
    return img(p, k);
  });
  shotKeys.set(t, keyed);
  return `<div class="shots">${html.join("")}</div>`;
};
// a long error: the first 6 lines, the rest folded
const errBlock = (e) => {
  const lines = errHtml(e).split("\n");
  if (lines.length <= 6) return `<div class="err">${lines.join("\n")}</div>`;
  return `<div class="err">${lines.slice(0, 6).join("\n")}</div><details class="more"><summary>xem thêm (${lines.length - 6} dòng)</summary><div class="err">${lines.slice(6).join("\n")}</div></details>`;
};
// a failed check: Expected / Actual side by side when the message says which is which, the raw error folded under it
const eaBlock = (e) => {
  const pairs = expectedActual(e);
  if (!pairs.length) return errBlock(e);
  return (
    `<table class="ea"><thead><tr><th></th><th>Expected</th><th>Actual</th></tr></thead><tbody>${pairs
      .map((p) => `<tr><td class="lbl">${esc(p.label)}</td><td class="exp">${esc(p.expected)}</td><td class="act">${esc(p.actual)}${p.note ? `<div class="ea-note">${esc(p.note)}</div>` : ""}</td></tr>`)
      .join("")}</tbody></table>` +
    `<details class="raw"><summary>Lỗi gốc</summary>${errBlock(e)}</details>`
  );
};
const triageHtml = (ids) =>
  ids
    .map((id) => triageOf[id])
    .filter(Boolean)
    .map((t) => `<div class="triage ${t.verdict === "bug" ? "failed" : "skipped"}">reviewed: <b>${esc(TRIAGE[t.verdict] || t.verdict)}</b> · ${esc(t.by)}${t.reason ? ` · ${esc(t.reason)}` : ""}${t.action ? ` → ${esc(t.action)}` : ""}</div>`)
    .join("");
// one test: only the parts it has (no empty columns); its anchor goes to the first place it is shown
const seenTest = new Set();
const testDetail = (t) => {
  const first = !seenTest.has(t);
  seenTest.add(t);
  return (
    `<div class="test"${first ? ` id="${anchor(t)}"` : ""}><div class="test-head"><span class="status ${t.status}">${LABEL[t.status]}</span> <span>${esc(t.name)}</span> <span class="muted">${esc(t.stack)} · ${esc(t.file)}</span> <span class="dur">${ms(t.duration)}</span></div>` +
    (t.note ? (String(t.note).length > 160 ? `<details class="note"><summary>${esc(String(t.note).slice(0, 120))}…</summary><pre>${esc(t.note)}</pre></details>` : `<div class="note">${esc(t.note)}</div>`) : "") +
    ((t.aborted || []).length ? `<div class="guard">write guard aborted ${t.aborted.length}: ${t.aborted.map((a) => `<code>${esc(a.method)} ${esc(a.url)}</code>`).join(" ")}</div>` : "") +
    ((t.writes || []).length
      ? `<div class="wrote">writes ${t.writes.length}: ${t.writes.map((w) => `<code>${esc(w.method)} ${esc(w.url)} → ${esc(w.status)}</code>`).join(" ")}</div>`
      : t.writesDeclared ? `<div class="wrote muted">declared writes:true, no write request sent</div>` : "") +
    `<div class="test-body${t.shots.length === 1 ? " has-shots" : t.shots.length ? " many-shots" : ""}"><div class="test-main">` +
    (t.status === "failed" ? triageHtml(t.ids) : "") +
    (t.error ? (t.status === "failed" ? eaBlock(t.error) : errBlock(t.error)) : "") +
    ((t.exchanges || []).length ? `<div class="api">${apiCell(t)}</div>` : "") +
    `</div>${t.shots.length ? `<div class="test-ev">${shotsBlock(t)}</div>` : ""}</div>` +
    `</div>`
  );
};
// one case: its row (old columns + Evidence) and, under it, a detail row with its tests — open when the case failed
const caseRows = (c) => {
  const tests = [...new Set(c.tests)];
  const detail = tests.map(testDetail).join("") || `<div class="reason">${esc(notRunReason(c, cases))}</div>`;
  const keys = tests.flatMap((t) => shotKeys.get(t) || []);
  const calls = tests.reduce((k, t) => k + (t.exchanges || []).length, 0);
  const noEv = c.layer === "e2e" && c.status !== "notrun" && c.status !== "blocked" && !tests.some(hasEvidence);
  const evCell =
    keys.slice(0, 2).map((k) => `<img class="thumb" data-k="${k}" alt="">`).join("") +
    (keys.length > 2 ? `<span class="more-n">+${keys.length - 2}</span>` : "") +
    (calls ? `<span class="calls-n">${calls} call(s)</span>` : "");
  return (
    `<tr id="c-${esc(c.id)}" class="case-row" data-status="${c.status}" data-layer="${esc(c.layer)}"><td><b>${esc(c.id)}</b></td><td>${esc(c.layer)}</td><td>${esc(c.flow)}</td><td>${esc(c.expected)}</td><td>${esc(c.source)}</td>` +
    `<td class="status ${c.status}">${LABEL[c.status]}${noEv ? '<div class="noev">thiếu evidence</div>' : ""}${c.status === "failed" && triageOf[c.id] ? `<div class="triage skipped">reviewed: ${esc(triageOf[c.id].verdict)}</div>` : ""}</td><td>${tests.length}</td><td class="evc">${evCell}</td></tr>` +
    `<tr class="detail"${c.status === "failed" ? "" : " hidden"} id="d-${esc(c.id)}"><td colspan="8">${detail}</td></tr>`
  );
};
const caseTable = cases.map(caseRows).join("");
const loose = [...untagged, ...unknownTag];
const looseHtml = loose.length ? `<h3>Test không gắn case</h3><div class="loose">${loose.map(testDetail).join("")}</div>` : "";

// "Cần xử lý": failed cases as a short list linking to their (open) row, then blocked / not-run cases with the reason
const failedTests = R.tests.filter((t) => t.status === "failed");
const reviewed = cases.filter((c) => c.status === "failed" && triageOf[c.id]).length;
const firstLine = (e) => esc(String(e || "").split("\n")[0].slice(0, 200));
const attention =
  (failedTests.length
    ? `<div class="group-title failed" id="failed">✗ Failed — ${failedTests.length} test(s), ${cSum.failed} case(s) · reviewed ${reviewed} / not reviewed ${cSum.failed - reviewed}</div>` +
      `<table class="att"><colgroup><col class="w-id"><col class="w-flow"><col><col><col class="w-tri"></colgroup><thead><tr><th>Case</th><th>Flow</th><th>Expected</th><th>Actual</th><th>Triage</th></tr></thead><tbody>${[
        ...cases.filter((c) => c.status === "failed").map((c) => ({ href: `c-${c.id}`, id: c.id, flow: c.flow, err: c.tests.find((t) => t.status === "failed")?.error, tri: triageOf[c.id]?.verdict })),
        ...loose.filter((t) => t.status === "failed").map((t) => ({ href: anchor(t), id: t.name, flow: "", err: t.error, tri: "" })),
      ]
        .map((x) => {
          const pairs = expectedActual(x.err);
          const ea = pairs.length
            ? `<td class="exp"><div class="clip">${esc(pairs[0].expected)}</div></td><td class="act"><div class="clip">${esc(pairs[0].actual)}</div>${pairs.length > 1 ? `<span class="muted"> +${pairs.length - 1} check</span>` : ""}</td>`
            : `<td colspan="2" class="act"><div class="clip">${firstLine(x.err) || "failed"}</div></td>`;
          return `<tr><td><a href="#${esc(x.href)}"><b>${esc(x.id)}</b></a></td><td>${esc(x.flow)}</td>${ea}<td>${x.tri ? esc(x.tri) : '<span class="muted">chưa review</span>'}</td></tr>`;
        })
        .join("")}</tbody></table>` +
      cases.filter((c) => c.status === "failed").map((c) => dgn.html(c)).join("")
    : "") +
  ["blocked", "notrun"]
    .map((k) => {
      const cs = cases.filter((c) => c.status === k);
      if (!cs.length) return "";
      return `<div class="group-title ${k}" id="${k}">${LABEL[k]} — ${cs.length} case(s)</div><table class="att"><colgroup><col class="w-id"><col class="w-flow"><col><col class="w-reason"></colgroup><thead><tr><th>Case</th><th>Flow</th><th>Expected</th><th>Reason / note</th></tr></thead><tbody>${cs
        .map((c) => `<tr><td><a href="#c-${esc(c.id)}"><b>${esc(c.id)}</b></a></td><td>${esc(c.flow)}</td><td>${esc(c.expected)}</td><td>${esc(c.tests.map((t) => t.note || t.error).filter(Boolean).join(" · ")) || esc(notRunReason(c, cases))}</td></tr>`)
        .join("")}</tbody></table>`;
    })
    .join("");

const cov = R.coverage;
const covRow = (name, c, cls = "") =>
  `<tr class="${cls}"><td>${esc(name)}</td><td>${pct(c.statements)}</td><td>${pct(c.branches)}</td><td>${pct(c.functions)}</td><td>${pct(c.lines)}</td></tr>`;
const covHead = `<thead><tr><th>File</th><th>Stmts / Instr</th><th>Branch</th><th>Funcs</th><th>Lines</th></tr></thead>`;
// totals first; the per-file list can be thousands of rows, so it is collapsed
const covHtml = cov
  ? `<table class="cov">${covHead}<tbody>${cov.totals
      .map((t) => covRow(`All files${t.label ? ` — ${t.label}` : ""} (${t.format})`, t, "total"))
      .join("")}</tbody></table>` +
    `<details><summary>${cov.files.length} files</summary><table class="cov">${covHead}<tbody>${cov.files
      .map((f) => covRow(f.path, f))
      .join("")}</tbody></table></details>`
  : '<p class="muted">No coverage data.</p>';

// ── page blocks ──
const VERDICT_TEXT = { fail: "FAIL", incomplete: "INCOMPLETE", pass: "PASS" };
const verdict = runVerdict(cases, R.tests);
const totalSec = (R.tests.reduce((k, t) => k + (t.duration || 0), 0) / 1000).toFixed(0);
const verdictBanner = `<div class="verdict verdict-${verdict}"><b>${VERDICT_TEXT[verdict]}</b><span>${cSum.passed}/${cases.length} case pass · ${R.tests.length} test · ${totalSec} s</span></div>`;
const statsHtml = (() => {
  // href "f:<status>" = jump to the case table with that filter on
  const chip = (n, text, cls, href) => {
    const a = href && n ? (href.startsWith("f:") ? `a href="#cases" data-filter="${href.slice(2)}"` : `a href="#${href}"`) : "span";
    return `<${a} class="chip ${cls}${n ? "" : " zero"}">${n} ${text}</${a === "span" ? "span" : "a"}>`;
  };
  const row = (title, n, sub, chips) => `<div class="stat-row"><div class="stat-label"><b>${title} ${n}</b><small>${sub}</small></div><div class="chips">${chips.join("")}</div></div>`;
  const ab = R.tests.reduce((k, t) => k + (t.aborted || []).length, 0);
  const wr = R.tests.reduce((k, t) => k + (t.writes || []).length, 0);
  return `<div class="stats">` +
    row("Cases", cases.length, "approved cases in cases.md, by result", [chip(cSum.passed, "pass", "passed", "f:passed"), chip(cSum.failed, `fail${cSum.failed ? ` (${cSum.failed - reviewed} not reviewed)` : ""}`, "failed", "f:failed"), chip(cSum.blocked, "blocked", "blocked", "f:blocked"), chip(cSum.notrun, "not run", "notrun", "f:notrun"), chip(R.notCovered.length, "flow items out of scope", "notrun", "not-covered"), chip(assumptionCases, "expected = assumption", "skipped", "cases")]) +
    (diffs.length ? row("Spec ≠ code", diffs.length, "differences in diff.md, checked by tests", [chip(dSum.reproduced, "reproduced", "failed", "diff"), chip(dSum["not-reproduced"], "not reproduced", "passed", "diff"), chip(dSum.unverified, "unverified", "notrun", "diff")]) : "") +
    row("Tests", R.tests.length, "test scripts that ran (one case can have several)", [chip(tSum.passed, "passed", "passed", "cases"), chip(tSum.failed, "failed", "failed", "f:failed"), chip(tSum.skipped, "skipped", "skipped", "cases"), `<span class="chip muted">${totalSec} s</span>`]) +
    (ab || wr ? row("Write guard", ab + wr, "data-writing requests", [chip(ab, "blocked by guard", "skipped", "cases"), chip(wr, "sent (Writes = Y cases)", "", "data")]) : "") +
    `</div>`;
})();
const dataLeft = (R.dataCreated || []).filter((d) => /left/i.test(d.status)).length;
const dataBe = (R.dataCreated || []).filter((d) => /needs-be/i.test(d.status)).length;
const dataHtml = (R.dataCreated || []).length
  ? `<table><thead><tr><th>Case</th><th>When</th><th>Env</th><th>Record</th><th>Action</th><th>How to delete / revert</th><th>Status</th></tr></thead><tbody>${R.dataCreated
      .map((d) => `<tr><td>${esc(d.case)}</td><td>${esc(d.when)}</td><td>${esc(d.environment)}</td><td><b>${esc(d.record)}</b></td><td>${esc(d.action)}</td><td>${esc(d.cleanup)}</td><td class="status ${/left|needs-be/i.test(d.status) ? (/needs-be/i.test(d.status) ? "failed" : "skipped") : "passed"}">${esc(d.status)}</td></tr>`)
      .join("")}</tbody></table>`
  : '<p class="muted">No data-created.md given, or nothing was written.</p>';
const fold = (id, title, body, flag = false) => `<details class="fold" id="${id}"><summary>${title}${flag ? ' <span class="flag">●</span>' : ""}</summary>${body}</details>`;
const appendix = `<section id="appendix"><h2>Phụ lục</h2>` +
  fold("not-covered", `Not covered <span class="muted">(${R.notCovered.length})</span>`, notCovered) +
  fold("diff", `Spec vs code differences <span class="muted">(${diffs.length})</span>`, diffHtml, dSum.reproduced > 0) +
  fold("data", `Data created <span class="muted">(${dataLeft} left in UI, ${dataBe} need BE/DB — see core/cleanup-list.mjs)</span>`, dataHtml, dataLeft + dataBe > 0) +
  fold("coverage", "Coverage", covHtml) +
  (R.notes ? fold("notes", "Run notes", `<pre>${esc(R.notes)}</pre>`) : "") +
  `</section>`;
const attentionSection = `<section id="attention"><h2>Cần xử lý</h2>${attention || '<p class="muted">Không có case fail, blocked hay chưa chạy.</p>'}</section>`;
const layers = [...new Set(cases.map((c) => c.layer))];
const fbtn = (f, text, n) => `<button type="button" data-f="${f}"${f === "all" ? ' class="on"' : ""}>${text} <b>${n}</b></button>`;
const filters = `<div class="filters">${fbtn("all", "Tất cả", cases.length)}${fbtn("failed", "Fail", cSum.failed)}${fbtn("notrun", "Not run", cSum.notrun)}${fbtn("blocked", "Blocked", cSum.blocked)}${fbtn("passed", "Pass", cSum.passed)}` +
  `<select id="f-layer"><option value="">Mọi layer</option>${layers.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join("")}</select>` +
  `<input id="f-text" type="search" placeholder="Tìm ID, Expected, Source…"><span class="muted f-count"></span></div>`;
const casesSection = `<section id="cases"><h2>Cases</h2><div class="case-list">${filters}<p class="muted hint">Bấm một dòng để xem test, lỗi, API calls và ảnh của case. Case fail mở sẵn.</p><table class="cases"><colgroup><col class="w-id"><col class="w-layer"><col class="w-flow"><col class="w-exp"><col class="w-src"><col class="w-status"><col class="w-tests"><col class="w-ev"></colgroup><thead><tr><th>ID</th><th>Layer</th><th>Flow</th><th>Expected</th><th>Source</th><th>Status</th><th>Tests</th><th>Evidence</th></tr></thead><tbody>${caseTable}</tbody></table></div>${looseHtml}</section>`;

const html = `<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Test Report${label ? ` — ${esc(label)}` : ""}</title>${BRAND_HEAD}<style>${STYLE}${dgn.css()}</style></head><body>
<header class="topbar">${brandTitle(`Test Report <span class="muted">${esc(m.scope)}</span>`)}<nav><a href="#overview">Tổng quan</a><a href="#attention">Cần xử lý</a><a href="#cases">Case</a><a href="#appendix">Phụ lục</a></nav></header>
<main>
<section id="overview">${verdictBanner}${warnings}${statsHtml}<details class="meta-box"><summary>Thông tin run</summary><table class="meta">${metaRows}</table></details></section>
${attentionSection}
${casesSection}
${appendix}
</main>
<div class="lightbox" hidden><img alt=""><span></span></div>
<script>
// the case filters and the table header stick under the top bar: their offsets follow the real bar heights
const setBars = () => {
  const root = document.documentElement.style;
  root.setProperty("--tb", (document.querySelector(".topbar")?.offsetHeight || 0) + "px");
  root.setProperty("--fb", (document.querySelector(".filters")?.offsetHeight || 0) + "px");
};
setBars();
addEventListener("resize", setBars);
// the menu underlines the section the reader is in: the last one whose top has reached the line a menu click scrolls it to
// (html scroll-padding-top, plus a little slack); the last one at the page end
const navLinks = [...document.querySelectorAll(".topbar nav a")];
const spy = () => {
  const line = (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0) + 8;
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
  let cur = navLinks[0];
  for (const a of navLinks) {
    const s = document.querySelector(a.getAttribute("href"));
    if (s && s.getBoundingClientRect().top <= line) cur = a;
  }
  if (atEnd) cur = navLinks[navLinks.length - 1];
  navLinks.forEach((a) => a.classList.toggle("on", a === cur));
};
addEventListener("scroll", spy, { passive: true });
addEventListener("resize", spy);
spy();
const box = document.querySelector(".lightbox");
const showShot = (src, name) => { box.querySelector("img").src = src; box.querySelector("span").textContent = name || ""; box.hidden = false; };
document.addEventListener("click", (e) => {
  const i = e.target.closest(".shot img, img.thumb");
  if (!i || !i.src) return;
  e.stopPropagation();
  showShot(i.src, i.alt || document.querySelector('.shot img[data-k="' + i.dataset.k + '"]')?.alt);
}, true);
box.addEventListener("click", () => { box.hidden = true; });
addEventListener("keydown", (e) => { if (e.key === "Escape") box.hidden = true; });
document.querySelectorAll("img.thumb").forEach((t) => { const s = document.querySelector('.shot img[data-k="' + t.dataset.k + '"]'); if (s) t.src = s.src; });
const F = { s: "all", l: "", q: "" };
const applyF = () => {
  let n = 0;
  document.querySelectorAll("tr.case-row").forEach((r) => {
    const ok = (F.s === "all" || r.dataset.status === F.s) && (!F.l || r.dataset.layer === F.l) && (!F.q || r.textContent.toLowerCase().includes(F.q));
    r.style.display = ok ? "" : "none";
    const d = r.nextElementSibling;
    if (d && d.classList.contains("detail")) d.style.display = ok ? "" : "none";
    if (ok) n++;
  });
  document.querySelectorAll(".filters button").forEach((b) => b.classList.toggle("on", b.dataset.f === F.s));
  const c = document.querySelector(".f-count"); if (c) c.textContent = n + " case";
};
const resetF = () => { F.s = "all"; F.l = ""; F.q = ""; document.getElementById("f-layer").value = ""; document.getElementById("f-text").value = ""; applyF(); };
document.querySelectorAll(".filters button").forEach((b) => b.addEventListener("click", () => { F.s = b.dataset.f; applyF(); }));
document.getElementById("f-layer")?.addEventListener("change", (e) => { F.l = e.target.value; applyF(); });
document.getElementById("f-text")?.addEventListener("input", (e) => { F.q = e.target.value.trim().toLowerCase(); applyF(); });
document.querySelectorAll("[data-filter]").forEach((a) => a.addEventListener("click", () => { F.s = a.dataset.filter; F.l = ""; F.q = ""; applyF(); }));
document.addEventListener("click", (e) => {
  const r = e.target.closest("tr.case-row");
  if (!r || (e.target.closest("a,button,input,select") )) return;
  const d = r.nextElementSibling;
  if (d && d.classList.contains("detail")) d.hidden = !d.hidden;
});
const openHash = () => {
  const e = document.getElementById(decodeURIComponent(location.hash.slice(1)));
  if (!e) return;
  if (e.style.display === "none" || e.closest("tr.detail")?.style.display === "none") resetF();
  if (e.tagName === "DETAILS") e.open = true;
  const d = e.closest("details"); if (d) d.open = true;
  const det = e.classList.contains("case-row") ? e.nextElementSibling : e.closest("tr.detail");
  if (det && det.classList.contains("detail")) det.hidden = false;
  e.scrollIntoView();
};
addEventListener("hashchange", openHash);
openHash();
applyF();
</script>
${BRAND_FOOT}
</body></html>`;

const d = new Date();
const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
mkdirSync(outDir, { recursive: true });
const out = path.join(outDir, `${label || "index"}.html`);
writeFileSync(out, html);
if (argv.includes("--keep")) {
  mkdirSync(path.join(outDir, "history"), { recursive: true });
  const kept = path.join(outDir, "history", `${label || "report"}-${stamp}.html`);
  copyFileSync(out, kept);
  console.log(`[vuong-test] copy kept: ${kept}`);
}
console.log(`[vuong-test] cases: ${cSum.passed} pass, ${cSum.failed} fail, ${cSum.blocked} blocked, ${cSum.notrun} not run → ${out}`);
printNext(baseDir, argv);
process.exitCode = cSum.failed ? 1 : 0;
