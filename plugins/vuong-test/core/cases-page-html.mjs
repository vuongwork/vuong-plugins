// HTML of the step-5 cases page (cases-page.mjs serves it). One action block at the top (what is left to fix + Approve),
// four numbers, coverage per area, data to supply, then one card per case with chip filters; Not covered and warnings
// folded at the end. vuong-test brand (icon, logo) and the shared colour tokens, light and dark.
import { readFileSync, existsSync } from "node:fs";
import { isApproved, tablesStartingWith } from "./parsers.mjs";
import { isAssumption, isBlocked } from "./cases-check.mjs";
import { PAGE_TOKENS } from "./page-tokens.mjs";
import { BRAND_HEAD, BRAND_FOOT, BRAND_CSS, brandTitle } from "./brand.mjs";
import { sourceDoc } from "./source-paths.mjs";

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
/** a cases.md cell: escaped, but the `<br>` line breaks of the table kept */
const cell = (v) => esc(String(v ?? "").replace(/`/g, "")).replace(/&lt;br\s*\/?&gt;/gi, "<br>");
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const RANK = (p) => { const i = ["high", "cao", "medium", "tb", "low", "thấp"].indexOf(p); return i < 0 ? 9 : i; };
const count = (xs) => Object.entries(xs.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {}));

/** data-plan.md rows the user must act on: How to get = user-provides / cannot */
function dataToSupply(file) {
  if (!file || !existsSync(file)) return [];
  const rows = tablesStartingWith(readFileSync(file, "utf8"), "Need").flatMap((t) => t.rows);
  return rows.filter((r) => /user-provides|cannot/i.test(r["how to get"] || ""));
}

const CSS = `${PAGE_TOKENS}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.55 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}
main{max-width:1100px;margin:0 auto;padding:28px 20px}
h1{font-size:22px;line-height:1.25}h2{font-size:17px;margin:32px 0 12px}
a{color:inherit;text-underline-offset:2px}
.meta{color:var(--muted);font-size:14px;margin:6px 0 20px}
.card{background:var(--card);border:1px solid var(--line);box-shadow:var(--shadow)}
.action{padding:18px 20px;border-left:4px solid var(--warn)}.action.ready{border-left-color:var(--pass)}.action.done{border-left-color:var(--pass)}
.action h2{margin:0 0 10px;font-size:17px}.action.ready h2,.action.done h2{color:var(--pass)}.action:not(.ready):not(.done) h2{color:var(--warn)}
.todo{list-style:none;margin:0 0 14px;padding:0}.todo li{display:flex;flex-wrap:wrap;gap:4px 10px;padding:6px 0;border-top:1px solid var(--line)}.todo li:first-child{border-top:0}
.todo .ic{flex:none;width:18px;font-weight:700}.todo .tx{flex:1;min-width:0}.todo .fail{color:var(--fail)}.todo .warn{color:var(--warn)}.todo .how{color:var(--muted)}
.form{display:flex;flex-wrap:wrap;align-items:center;gap:10px}
.form input{font:inherit;padding:8px 10px;border:1px solid var(--line2);background:var(--card);color:var(--fg);min-width:240px}
.btn{font:inherit;font-weight:600;padding:8px 18px;border:1px solid var(--accent);background:var(--accent);color:var(--on);cursor:pointer}
.btn:disabled{opacity:.35;cursor:not-allowed}
#result{margin-top:10px}#result pre{white-space:pre-wrap;background:var(--code);padding:10px;font-size:13px}
.ok{color:var(--pass);font-weight:600}.bad{color:var(--fail)}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:20px 0 0}
.stat{padding:14px 16px}.stat b{display:block;font-size:26px;line-height:1.1}.stat span{color:var(--muted);font-size:13px}
.stat.fail b{color:var(--fail)}.stat.warn b{color:var(--warn)}
.cov{padding:6px 16px}.area{display:grid;grid-template-columns:minmax(0,260px) 140px minmax(0,1fr) 120px;gap:14px;align-items:center;padding:10px 0;border-top:1px solid var(--line)}.area:first-child{border-top:0}
.area .n{color:var(--muted);font-size:13px}.bar{height:8px;background:var(--accent-soft);overflow:hidden}.bar i{display:block;height:100%;background:var(--pass)}
.area.has-gap .bar i{background:var(--warn)}.ids a{margin-right:8px;font-size:14px}.gaptag{color:var(--fail);font-size:13px;font-weight:600;white-space:nowrap;text-align:right;display:block}
.muted{color:var(--muted)}
.supply{padding:12px 16px;border-left:4px solid var(--warn)}.supply div+div{margin-top:6px}
.chips{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 14px}.chips .sep{width:1px;height:20px;background:var(--line2);margin:0 6px}
.chip{font:inherit;font-size:13px;padding:4px 12px;border:1px solid var(--line2);background:var(--card);color:var(--fg2);cursor:pointer}
.chip[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--on)}
.list{overflow:visible}
.lhead,.case{display:grid;grid-template-columns:150px minmax(0,1.15fr) minmax(0,1fr) 210px;gap:0 16px;padding:8px 14px}
.casebar{position:sticky;top:0;z-index:3;background:var(--bg);padding:4px 0 10px}.casebar h2{margin:8px 0 10px}.casebar .chips{margin:0}
.lhead{position:sticky;top:var(--bar-h,0px);z-index:2;background:var(--accent);color:var(--on);font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;padding:9px 14px}
.case{border-top:1px solid var(--line);font-size:14px;line-height:1.45}.case:first-of-type{border-top:0}
.case.assume{box-shadow:inset 4px 0 0 var(--warn);background:var(--warn-soft)}.case.blocked{box-shadow:inset 4px 0 0 var(--muted)}.case:target{outline:2px solid var(--accent);outline-offset:-2px}.case{scroll-margin-top:calc(var(--bar-h,0px) + 44px)}
.case .id{font-weight:700;display:block}.case .tags{display:flex;flex-wrap:wrap;gap:3px;margin-top:2px}
.case .tag{font-size:11px;line-height:16px;color:var(--fg2);background:var(--accent-soft);padding:0 6px}
.case .tag.high{background:var(--fail-soft);color:var(--fail)}.case .tag.assume{background:var(--warn);color:var(--on)}.case .tag.blocked{background:var(--muted);color:var(--on)}
.case .flow{display:block;color:var(--muted);font-size:12px;margin-bottom:2px}
.case .meta2{font-size:12px;color:var(--muted);overflow-wrap:anywhere}.case .meta2 b{color:var(--fg2);font-weight:600}
.src{font:inherit;font-size:12px;padding:0;border:0;border-bottom:1px dashed var(--fg2);background:none;color:var(--fg);cursor:copy}.src:hover{border-bottom-style:solid}
.toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%);background:var(--accent);color:var(--on);padding:8px 14px;font-size:13px;max-width:90vw;overflow-wrap:anywhere;opacity:0;transition:opacity .2s;pointer-events:none;z-index:9}.toast.on{opacity:1}
.fixes{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}.fixbtn{font:inherit;font-size:13px;padding:3px 10px;border:1px solid var(--line2);background:var(--card);color:var(--fg);cursor:pointer}.fixbtn:hover{border-color:var(--accent)}
.fixform{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px;width:100%}.fixform input{font:inherit;font-size:13px;flex:1;min-width:220px;padding:5px 8px;border:1px solid var(--line2);background:var(--card);color:var(--fg)}
.fixform .btn{padding:4px 12px;font-size:13px}.fixerr{color:var(--fail);font-size:13px;width:100%}
details{margin:12px 0}summary{cursor:pointer;color:var(--fg2);font-weight:600}details ul{margin:8px 0;color:var(--fg2)}
.warnbox{padding:12px 16px;border-left:4px solid var(--warn);color:var(--fg2)}
@media (max-width:760px){.stats{grid-template-columns:repeat(2,1fr)}.area{grid-template-columns:1fr auto}.area .bar,.area .ids{grid-column:1/-1}.lhead{display:none}.case{grid-template-columns:1fr;gap:6px}.case .c2::before{content:"Steps";}.case .c3::before{content:"Expected"}.case .c2::before,.case .c3::before{display:block;font-size:11px;font-weight:700;text-transform:uppercase;color:var(--fg2)}.form input{min-width:0;flex:1}}
${BRAND_CSS}`;

/** The page for the gate result `g` (cases-page.mjs gate()). */
export function casesPageHtml({ g, flows, data, sources = new Map() }) {
  const { spec, cov, errors, warns, assumptions } = g;
  const approved = isApproved(spec);
  const areaOf = new Map();
  for (const grp of cov.groups) for (const c of grp.cases) areaOf.set(c.id, [...(areaOf.get(c.id) || []), grp.root]);
  const supply = dataToSupply(data);
  const meta = [
    spec.scopeLine && spec.scopeLine !== spec.scope && `Scope: ${cell(spec.scopeLine)}`,
    spec.environment && `Environment: ${cell(spec.environment)}`,
    spec.writesData && `Writes data: ${cell(spec.writesData)}`,
    spec.flows && `Flows: ${cell(spec.flows)}`,
  ].filter(Boolean);

  // ── action block: what is left, then Approve ──
  const todo = [
    ...errors.map((e) => `<li><span class="ic fail">✗</span><span>${esc(e)}</span></li>`),
    ...cov.gaps.map((r) => {
      const it = cov.items.get(r);
      return `<li id="gap-${esc(r)}"><span class="ic fail">✗</span><div class="tx"><b>${esc(r)}</b> ${esc(it.text)}${it.result ? ` → ${esc(it.result)}` : ""} (under ${esc(it.under)}): no case. <span class="how">To add a case, ask in chat.</span>
<div class="fixes"><button class="fixbtn" data-kind="not-covered" data-target="${esc(r)}" data-ask="Why is ${esc(r)} not tested?">Not covered…</button></div></div></li>`;
    }),
    ...assumptions.map((c) => `<li><span class="ic warn">!</span><div class="tx"><a href="#case-${esc(c.id)}"><b>${esc(c.id)}</b></a>: expected “${cell(c.expected)}” is an assumption.
<div class="fixes"><button class="fixbtn" data-kind="source" data-target="${esc(c.id)}" data-ask="Source BA gave, e.g. SRS.xlsx › Order!E35 or BA An 2026-12-01">Source from BA…</button><button class="fixbtn" data-kind="blocked" data-target="${esc(c.id)}" data-ask="Why it runs as BLOCKED, e.g. waiting BA Q3">Run as BLOCKED…</button></div></div></li>`),
  ];
  const action = approved
    ? `<section class="card action done"><h2>Approved by ${esc(spec.approvedBy)} on ${esc(spec.approvedDate)}</h2><div class="muted">Nothing to do on this page. The tests can be written and run.</div></section>`
    : `<section class="card action${g.ok ? " ready" : ""}" data-sha="${g.sha}">
<h2>${g.ok ? "Ready to approve" : `${plural(todo.length, "thing")} to fix before you can approve`}</h2>
${todo.length ? `<ul class="todo">${todo.join("")}</ul>` : `<p class="muted">Read the cases below. Approving writes only the “Approved by” line of cases.md (old copy: cases.md.bak).</p>`}
<div class="form"><input id="name" placeholder="Your name" autocomplete="name" aria-label="Your name"><button class="btn" id="approve"${g.ok ? "" : " disabled"}>Approve</button>${g.ok ? "" : `<span class="muted">Locked until the list above is empty.</span>`}</div>
<div id="result"></div></section>`;

  // ── numbers ──
  const items = cov.hasFlows ? cov.groups.reduce((n, x) => n + x.refs.length, 0) : 0;
  const covered = cov.hasFlows ? cov.groups.reduce((n, x) => n + x.covered.length + x.excluded.length, 0) : 0;
  const stats = `<div class="stats">
<div class="card stat"><b>${spec.cases.length}</b><span>cases · ${count(spec.cases.map((c) => c.layer || "?")).map(([k, v]) => `${esc(k)} ${v}`).join(" · ")}</span></div>
<div class="card stat"><b>${cov.hasFlows ? `${covered}/${items}` : "—"}</b><span>${cov.hasFlows ? "flow items covered or out of scope" : "flows.md not found"}</span></div>
<div class="card stat${cov.gaps.length ? " fail" : ""}"><b>${cov.gaps.length}</b><span>${cov.gaps.length === 1 ? "gap" : "gaps"}</span></div>
<div class="card stat${assumptions.length ? " warn" : ""}"><b>${assumptions.length}</b><span>${assumptions.length === 1 ? "assumption" : "assumptions"}</span></div>
</div>`;

  // ── coverage per area ──
  const coverage = cov.hasFlows
    ? `<div class="card cov">${cov.groups
        .map((grp) => {
          const inScope = grp.refs.length - grp.excluded.length;
          const pct = inScope ? Math.round((grp.covered.length / inScope) * 100) : 100;
          const ids = grp.cases.map((c) => `<a href="#case-${esc(c.id)}">${esc(c.id)}</a>`).join("");
          const right = grp.gaps.length ? `<span class="gaptag">gap: ${grp.gaps.map((r) => `<a href="#gap-${esc(r)}">${esc(r)}</a>`).join(", ")}</span>` : "";
          if (!inScope) return `<div class="area"><div><b>${esc(grp.root)}</b> ${esc(grp.text)}</div><div class="n">out of scope</div><div></div><div></div></div>`;
          return `<div class="area${grp.gaps.length ? " has-gap" : ""}"><div><b>${esc(grp.root)}</b> ${esc(grp.text)}</div><div class="n"><div class="bar"><i style="width:${pct}%"></i></div>${grp.covered.length}/${inScope} items</div><div class="ids">${ids || '<span class="muted">no case</span>'}</div><div>${right}</div></div>`;
        })
        .join("")}</div>`
    : `<div class="card warnbox">flows.md not found (${esc(flows)}): gaps cannot be checked. The cases below are grouped by their Flow column.</div>`;

  const supplyHtml = supply.length
    ? `<h2>Before the run</h2><div class="card supply">${supply
        .map((r) => `<div><b>${cell(r.need)}</b> ${cell(r["concrete data (key / state / file)"] ?? r["concrete data"])} — <b>${/cannot/i.test(r["how to get"]) ? "cannot be had here: its cases become BLOCKED" : "you provide it"}</b> → ${cell(r.cases)}</div>`)
        .join("")}</div>`
    : "";

  // ── cases ──
  const chipGroup = (key, vals) => vals.map((v) => `<button class="chip" data-f="${key}" data-v="${esc(v)}" aria-pressed="false">${esc(v)}</button>`).join("");
  const uniq = (xs) => [...new Set(xs.filter(Boolean))].sort();
  const areas = cov.groups.filter((x) => x.cases.length).map((x) => x.root);
  const groups = [
    chipGroup("area", areas),
    chipGroup("layer", uniq(spec.cases.map((c) => c.layer))),
    chipGroup("priority", uniq(spec.cases.map((c) => c.priority.toLowerCase())).sort((a, b) => RANK(a) - RANK(b))),
    chipGroup("type", uniq(spec.cases.map((c) => c.type.toLowerCase()))),
  ].filter(Boolean);
  const chips = `<div class="chips"><button class="chip" data-f="all" aria-pressed="true">All</button>${groups.map((x) => `<span class="sep"></span>${x}`).join("")}</div>`;
  const srcHtml = (source) => {
    const doc = sourceDoc(source);
    if (!doc) return cell(source) || "—";
    const p = sources.get(doc.toLowerCase()) || doc;
    const rest = String(source).replace(/`/g, "").slice(String(source).replace(/`/g, "").indexOf(doc) + doc.length);
    return `<button class="src" data-path="${esc(p)}" title="Copy path: ${esc(p)}">${esc(doc)}</button>${cell(rest)}`;
  };
  const cards = spec.cases
    .map((c) => {
      const a = isAssumption(c);
      const bl = isBlocked(c);
      const tags = [c.layer, c.type, c.priority].filter(Boolean).map((t) => `<span class="tag${/^(high|cao)$/i.test(t) ? " high" : ""}">${cell(t)}</span>`).join("");
      return `<article class="case${bl ? " blocked" : a ? " assume" : ""}" id="case-${esc(c.id)}" data-area="${esc((areaOf.get(c.id) || []).join("|"))}" data-layer="${esc(c.layer)}" data-priority="${esc(c.priority.toLowerCase())}" data-type="${esc(c.type.toLowerCase())}">
<div class="c1"><span class="id">${cell(c.id)}</span><span class="tags">${tags}${bl ? '<span class="tag blocked">BLOCKED</span>' : a ? '<span class="tag assume">assumption</span>' : ""}</span></div>
<div class="c2"><span class="flow">${cell(c.flow)}${c.pre.length ? ` · after ${cell(c.pre.join(", "))}` : ""}</span>${cell(c.steps) || "—"}</div>
<div class="c3">${cell(c.expected) || "—"}</div>
<div class="meta2"><b>Source</b> ${bl ? cell(c.source) : srcHtml(c.source)}<br><b>Data</b> ${cell(c.data) || "—"} · <b>Writes</b> ${cell(c.writes) || "—"}</div>
</article>`;
    })
    .join("");
  const notCovered = spec.notCovered.length
    ? `<details><summary>Not covered (${spec.notCovered.length})</summary><ul>${spec.notCovered.map((n) => `<li><b>${cell(n.ref)}</b> — ${cell(n.reason)}</li>`).join("")}</ul></details>`
    : "";
  const warnings = warns.length ? `<details><summary>${warns.length} warning(s) — do not block approval</summary><ul>${warns.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>` : "";

  const script = `<script>
const q = (s) => document.querySelector(s);
const pick = {};
function filter() {
  let n = 0;
  for (const el of document.querySelectorAll(".case")) {
    const show = (!pick.area || el.dataset.area.split("|").includes(pick.area)) && (!pick.layer || el.dataset.layer === pick.layer) && (!pick.priority || el.dataset.priority === pick.priority) && (!pick.type || el.dataset.type === pick.type);
    el.hidden = !show;
    if (show) n++;
  }
  q("#shown").textContent = n;
  const none = !Object.values(pick).some(Boolean);
  for (const b of document.querySelectorAll(".chip")) b.setAttribute("aria-pressed", String(b.dataset.f === "all" ? none : pick[b.dataset.f] === b.dataset.v));
}
document.querySelectorAll(".chip").forEach((b) => b.addEventListener("click", () => {
  if (b.dataset.f === "all") for (const k in pick) delete pick[k];
  else pick[b.dataset.f] = pick[b.dataset.f] === b.dataset.v ? "" : b.dataset.v;
  filter();
}));
const bar = q(".casebar");
const barH = () => document.documentElement.style.setProperty("--bar-h", bar.offsetHeight + "px");
barH();
addEventListener("resize", barH);
const toast = (t) => { const el = q(".toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("on"), 2200); };
async function copy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch { const ta = document.createElement("textarea"); ta.value = text; document.body.append(ta); ta.select(); document.execCommand("copy"); ta.remove(); }
  toast("Copied: " + text);
}
document.querySelectorAll(".src").forEach((b) => b.addEventListener("click", () => copy(b.dataset.path)));
document.querySelectorAll(".fixbtn").forEach((b) => b.addEventListener("click", () => {
  const li = b.closest(".tx");
  li.querySelector(".fixform")?.remove();
  const f = document.createElement("form");
  f.className = "fixform";
  f.innerHTML = '<input required><button class="btn">Save</button><button type="button" class="fixbtn">Cancel</button><div class="fixerr"></div>';
  const inp = f.querySelector("input");
  inp.placeholder = b.dataset.ask;
  inp.setAttribute("aria-label", b.dataset.ask);
  f.querySelector("button[type=button]").onclick = () => f.remove();
  f.onsubmit = async (e) => {
    e.preventDefault();
    const err = f.querySelector(".fixerr");
    err.textContent = "Saving…";
    try {
      const r = await fetch("fix", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sha: q(".action").dataset.sha, kind: b.dataset.kind, target: b.dataset.target, value: inp.value }) });
      const j = await r.json();
      if (r.ok) { location.reload(); return; }
      err.textContent = "Not saved: " + (j.reasons || [r.status]).join(" · ");
    } catch (x) { err.textContent = "Not saved: the server is not reachable. Is cases-page.mjs still running?"; }
  };
  li.append(f);
  inp.focus();
}));
${approved ? "" : `const box = q(".action");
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
      box.classList.add("done");
      box.querySelector("h2").textContent = "Approved by " + j.name;
      out.innerHTML = '<p class="ok">cases.md saved (old copy: cases.md.bak). You can close this tab and go back to the chat.</p>' + (j.next ? '<pre></pre>' : "");
      if (j.next) out.querySelector("pre").textContent = j.next;
      box.querySelector(".form").remove();
      return;
    }
    out.innerHTML = '<p class="bad"></p>';
    out.querySelector("p").textContent = "Not saved: " + (j.reasons || [j.error || r.status]).join(" · ");
  } catch (e) {
    out.innerHTML = '<p class="bad"></p>';
    out.querySelector("p").textContent = "Not saved: the server is not reachable (" + e.message + "). Is cases-page.mjs still running?";
  }
  btn.disabled = false;
});`}
</script>`;

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Cases — ${esc(spec.scope)}</title>${BRAND_HEAD}<style>${CSS}</style></head><body><main>
<header>${brandTitle(`Cases — ${esc(spec.scope)}`)}<div class="meta">${meta.join(" · ")}</div></header>
${action}
${stats}
<h2>Coverage</h2>${coverage}
${supplyHtml}
<div class="casebar"><h2>Cases <span class="muted">(<span id="shown">${spec.cases.length}</span> shown)</span></h2>
${chips}</div>
<div class="card list"><div class="lhead"><span>Case</span><span>Steps</span><span>Expected</span><span>Source · Data</span></div>${cards}</div>
<div class="toast" role="status"></div>
${notCovered}
${warnings}
</main>${BRAND_FOOT}
${script}
</body></html>`;
}
