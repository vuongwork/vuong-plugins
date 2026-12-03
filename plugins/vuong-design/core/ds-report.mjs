// design-system.html (plan 2, Task 8): the visual design-system proposal. One self-contained page (images inline as
// data URIs; the only external requests are Google Fonts for the font families of the type specimens, as in plan 1).
// Pure and deterministic: the same inputs give the same bytes except the `generated` string.
//
// renderDsReport({ tokens, entries, questions, coverage, counts?, samples?, crops?, title, generated }) -> HTML string
//  - tokens: buildTokens().tokens (DTCG, $extensions['vuong-design'] = { uses, nodes, screens, merged?, var?, ... }).
//  - hubPending (plan 14): hub values not applied yet (sharedDesign pending), listed under Changes applied; a typography /
//    shadow value written 'key: value, ...' (final review M3).
//  - hubThemes (final review M8): theme values of the app a theme-only hub win replaced (sharedDesign themeWins), listed
//    under Changes applied (HUB-THEME: token, mode, this app → shared).
//  - entries / counts: normalize() entries and counts (counts = kept decisions per code, optional).
//  - questions: normalize() questions, plus coverage projectQuestions() (code PROJECT, the §8.4 confirmations).
//  - coverage: coverage() result { items, contrast, touch, summary, vars } (R79: vars gives one line on CSS variable
//    uses capture could not attribute, and that a colour behind a scoped variable is treated as named).
//  - samples: { [typography token path]: sample text } (typeSamples() builds it from the real text runs); missing ->
//    'Aa Bb 123 Tiếng Việt'.
//  - crops: [{ entry: entry id, src, norm }]: before / after images of a change, data URLs or file paths (a path is
//    read and inlined). The caller cuts them (report-html.mjs cutImages: source page vs the `norm` proxy).
// Order: verdict line; How to read (fixed); Questions (project questions of normalize first, then group questions by
// nodes affected, descending, then the §8.4 confirmations; each open question with its rules-file JSON; settled
// questions collapsed); Colours; Spacing (bars, and fixed sizes / border widths / opacity); Radius (boxes,
// radius.full drawn as a pill); Type (specimens); Shadows; Changes applied (auto / answered entries); Coverage.
// Every value is shown with its unit (px, %, ΔE, :1, nodes, uses); colours as hex and oklch(L C H). Value cells
// carry class "v" (tested: no bare number in them except inside hex / oklch / font weight / token names).
// Size (Sample A: ~500 tokens, ~90 questions): role tokens sit in the right column of their section (open, full
// height), with fixed sizes / borders / opacity and font primitives; the group
// questions are collapsed when there are more than 20 (the project questions above settle them); a change group with
// more than 30 rows is collapsed. A primitive whose value still waits for an answer (an `ask` entry's from) is tagged
// "question open".
//
// typeSamples({ inv, tokens, map, screens: [{ screen, spec }] }) -> { [primitive typography path]: text }: for each
// type use, the text of its run (spec runs[run].t, whole-node text when the run is missing), whitespace collapsed,
// 1-60 characters; its token path from map (role tokens followed to their primitive). A text of 2+ characters beats a
// single character (a badge digit); then the most frequent wins (tie: longer, then lexical).
//
// dsVerdict({ tokens, entries, questions, coverage }) -> the one-line verdict.
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';
import { parseColor, oklchOf } from './color.mjs';
import { rulesTemplate } from './rules-file.mjs';
import { useKey } from './tokens.mjs';
import { fileLock } from './page-lock.mjs';
import { PAGE_TOKENS } from './page-tokens.mjs';
import { BRAND_HEAD, BRAND_FOOT, BRAND_CSS, brandTitle } from './brand.mjs';

const VD = 'vuong-design';
const FALLBACK_SAMPLE = 'Aa Bb 123 Tiếng Việt';
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = (v) => Math.round(v * 100) / 100;
const num = (v) => String(r2(v));
const px = (v) => `${num(v)} px`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const isOpen = (q) => q.answered === undefined && !q.resolved;

// ---------------- tokens ----------------

export function flattenTokens(tokens) {
  const out = [];
  const walk = (g, path) => {
    for (const k of Object.keys(g || {})) {
      if (k.startsWith('$')) continue;
      const v = g[k], p = [...path, k];
      if (v && typeof v === 'object' && '$value' in v) out.push({ path: p.join('.'), tier: p[0], $type: v.$type, $value: v.$value, $description: v.$description, ext: (v.$extensions && v.$extensions[VD]) || {} });
      else if (v && typeof v === 'object') walk(v, p);
    }
  };
  walk(tokens, []);
  return out;
}

const aliasOf = (v) => (typeof v === 'string' && /^\{[^{}]+\}$/.test(v) ? v.slice(1, -1) : null);
function indexTokens(tokens) {
  const list = flattenTokens(tokens);
  const byPath = new Map(list.map((t) => [t.path, t]));
  const resolve = (t) => {
    let x = t;
    for (let i = 0; i < 10 && x && aliasOf(x.$value); i++) x = byPath.get(aliasOf(x.$value));
    return x || null;
  };
  // category of a primitive: second segment, 'font.<x>' for font primitives
  const catOf = (t) => {
    const p = resolve(t);
    if (!p) return 'other';
    const s = p.path.split('.');
    return s[1] === 'font' ? `font.${s[2]}` : s[1];
  };
  return { list, byPath, resolve, catOf };
}

// ---------------- value formatting ----------------

function colorParts(css) {
  const c = typeof css === 'string' ? parseColor(css) : css;
  if (!c || c.unparsed !== undefined) return null;
  const o = oklchOf(c);
  const h = (x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0');
  const hex = `#${h(c.r)}${h(c.g)}${h(c.b)}`;
  const a = c.a ?? 1;
  return { hex, alpha: a, css: a < 1 ? `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${r2(a)})` : hex,
    oklch: `oklch(${o.l.toFixed(2)} ${o.c.toFixed(3)} ${Math.round(o.h)})` };
}
const colorOfValue = (v) => (v && typeof v === 'object' && v.hex ? colorParts(v.alpha !== undefined ? `${v.hex}${Math.round(v.alpha * 255).toString(16).padStart(2, '0')}` : v.hex) : colorParts(String(v)));
const alphaText = (c) => (c.alpha < 1 ? ` at ${Math.round(c.alpha * 1000) / 10}% alpha` : '');
const chip = (c, cls = 'chip') => `<span class="${cls}${c.alpha < 1 ? ' alpha' : ''}"><i style="background:${esc(c.css)}"></i></span>`;
const colorText = (c) => `${c.hex}${alphaText(c)} · ${c.oklch}`;

const dimPx = (v) => (v && typeof v === 'object' && typeof v.value === 'number' ? v.value : typeof v === 'number' ? v : null);

// a token's resolved value as text with units (no HTML)
function valueText(t, ix) {
  const p = ix.resolve(t) || t;
  const cat = ix.catOf(t), v = p.$value;
  if (p.$type === 'color') { const c = colorOfValue(v); return c ? colorText(c) : String(v); }
  if (p.$type === 'dimension') return px(dimPx(v));
  if (cat === 'opacity') return `${r2(v * 100)}%`;
  if (p.$type === 'fontWeight') return `weight ${v}`;
  if (p.$type === 'fontFamily') return String(v);
  if (p.$type === 'shadow') return shadowText(v);
  if (p.$type === 'typography') return typeText(p, ix);
  return typeof v === 'string' ? v : JSON.stringify(v);
}

function shadowText(v) {
  const one = (s) => {
    const c = colorOfValue(s.color);
    return `${s.inset ? 'inset, ' : ''}x ${px(dimPx(s.offsetX))}, y ${px(dimPx(s.offsetY))}, blur ${px(dimPx(s.blur))}, spread ${px(dimPx(s.spread))}, ${c ? `${c.hex}${alphaText(c)}` : ''}`;
  };
  if (typeof v === 'string') return v;
  const layers = Array.isArray(v) ? v : [v];
  return layers.length === 1 ? one(layers[0]) : layers.map((l, i) => `layer ${i + 1}: ${one(l)}`).join('\n');
}
function shadowCss(v, ext) {
  if (typeof v === 'string') return ext.raw || v;
  return (Array.isArray(v) ? v : [v]).map((s) => {
    const c = colorOfValue(s.color);
    return `${s.inset ? 'inset ' : ''}${dimPx(s.offsetX)}px ${dimPx(s.offsetY)}px ${dimPx(s.blur)}px ${dimPx(s.spread)}px ${c ? c.css : '#000'}`;
  }).join(', ');
}

// typography primitive -> { family, size, weight, lineHeight (px), letterSpacing (px), style, transform }
function typeParts(p, ix) {
  const v = p.$value || {};
  const get = (x) => { const t = aliasOf(x) ? ix.byPath.get(aliasOf(x)) : null; return t ? t.$value : x; };
  const size = dimPx(get(v.fontSize));
  return {
    family: get(v.fontFamily), size, weight: get(v.fontWeight), letterSpacing: dimPx(get(v.letterSpacing)) ?? 0,
    lineHeight: p.ext.lineHeightPx ?? (typeof v.lineHeight === 'number' && size ? r2(v.lineHeight * size) : null),
    style: p.ext.fontStyle || 'normal', transform: p.ext.textTransform || 'none',
  };
}
function typeText(p, ix) {
  const t = typeParts(p, ix);
  return `${t.family} · ${px(t.size)} / ${px(t.lineHeight)} · weight ${t.weight} · letter spacing ${px(t.letterSpacing)}` +
    (t.style !== 'normal' ? ` · ${t.style}` : '') + (t.transform !== 'none' ? ` · ${t.transform}` : '');
}

const usesText = (ext) => {
  const sc = Array.isArray(ext.screens) ? ext.screens.length : 0;
  return `${plural(ext.uses || 0, 'use')} · ${plural(ext.nodes || 0, 'node')} · ${plural(sc, 'screen')}`;
};
const shortName = (path) => path.split('.').slice(1).join('.');

// entry value (from / to / proposal) as HTML with units
function entryValue(e, v) {
  if (e.cat === 'color') { const c = colorParts(String(v)); return c ? `${chip(c)}${esc(c.hex)}${esc(alphaText(c))}` : esc(v); }
  if (typeof v === 'number') return esc(px(v));
  return esc(v);
}

// a role key `cat|prop|sig|parent` in words
function roleWords(role) {
  const [, prop, sig, parent] = String(role).split('|');
  return `${prop} on ${sig || 'root'}${parent ? ` in ${parent}` : ''}`;
}

// ---------------- verdict ----------------

export function dsVerdict({ tokens, entries = [], questions = [], coverage }) {
  const ix = indexTokens(tokens || {});
  const prims = ix.list.filter((t) => t.tier === 'primitive');
  const roles = ix.list.filter((t) => t.tier === 'role');
  const merged = prims.reduce((a, t) => a + (Array.isArray(t.ext.merged) ? t.ext.merged.length : 0), 0);
  const applied = entries.filter((e) => e.status === 'auto' || e.status === 'answered').length;
  const open = questions.filter((q) => q.code !== 'PROJECT' && isOpen(q)).length;
  const confirm = questions.filter((q) => q.code === 'PROJECT' && isOpen(q)).length;
  const s = (coverage && coverage.summary) || { total: 0, covered: 0, answered: 0 };
  return `${prims.length + merged} distinct values → ${plural(prims.length, 'primitive token')} (+ ${plural(roles.length, 'role token')}); ` +
    `${plural(applied, 'change')} applied, ${plural(open, 'question')} open${confirm ? ` (+ ${plural(confirm, 'project confirmation')})` : ''}, ` +
    `coverage ${s.covered + s.answered}/${s.total} items.`;
}

// ---------------- how to read ----------------

// closed by default: the lead line above the questions says what to do; this is the glossary
const HOWTO = `<details class="howto"><summary><strong>How to read this page</strong> <span class="muted small">(terms, statuses, answering by hand)</span></summary>
<p class="note"><b>Nothing changes until you answer.</b> An open question keeps the original value; a question you never answer is never applied.</p>
<div class="hgrid">
<div class="hcard"><h4>Tokens</h4><dl>
<dt>primitive</dt><dd>a value the screens use, named by value: <code>space.12</code>, <code>color.c01</code></dd>
<dt>role</dt><dd>what a value is for: <code>role.text-muted</code> → <code>primitive.color.c03</code></dd>
<dt>component</dt><dd>filled when Figma components are made</dd></dl></div>
<div class="hcard"><h4>Status of a value</h4><dl>
<dt>auto</dt><dd>changed without asking; only colours the eye cannot tell apart (ΔE2000 below 1)</dd>
<dt>ask</dt><dd>a proposal waiting for your answer</dd>
<dt>answered</dt><dd>applied from your answer</dd>
<dt>kept</dt><dd>already fine, left as it is</dd></dl></div>
<div class="hcard"><h4>Answering by hand</h4><ol>
<li>Copy the JSON under a question.</li>
<li>Paste it into <code>vd-rules.json</code> at the project root, inside its one <code>"answers"</code> object.</li>
<li>Re-run.</li></ol>
<dl><dt>accept-all</dt><dd>on a project question: settles every question of its kind</dd>
<dt>ask-each</dt><dd>decides them one by one</dd></dl></div>
<div class="hcard"><h4>Units</h4><dl>
<dt>px</dt><dd>CSS pixels</dd>
<dt>ΔE</dt><dd>colour difference: below 1 invisible, below 3 hard to see</dd>
<dt>N:1</dt><dd>WCAG contrast: AA needs 4.5:1, large text 3:1</dd>
<dt>nodes</dt><dd>elements</dd>
<dt>uses</dt><dd>single property uses</dd>
<dt>left / right</dt><dd>in change images: source / normalised rebuild</dd></dl></div>
</div></details>`;

// ---------------- sections ----------------

const CODE_SENTENCE = {
  ROLE_MAJORITY: 'Most elements in the same role use the new value; your answer made this one follow them (a slip, not a variant).',
  GRID4: 'The value was off the 4 px grid; your answer moved it to the grid value.',
  COLOR_DE1: 'The colour cannot be told apart (ΔE2000 below 1) from a more frequent colour in the same role, so they were merged.',
  COLOR_NEAR: 'The colour is close (ΔE2000 below 3) to a more frequent colour; your answer merged them.',
  TYPE_SCALE: 'The font size was outside the type scale; your answer moved it to the nearest scale size.',
  LINE_HEIGHT_INT: 'The line height was a fraction of a pixel; your answer rounded it to whole px.',
  ICON_FRAME: 'The icon was not on a 16, 20 or 24 px frame; your answer moved it to the nearest frame.',
  SRC_SQUASH: 'The icon or image was squashed by the layout at one width; your answer keeps its declared size at both widths.',
  HUB: 'Source: shared design system. This app chose to share the value and the shared design system changed it since; the shared value wins (the HTML keeps the old one).',
  HUB_NEAR: 'The colour is close (ΔE2000 below 3) to a colour of the shared design system; your answer uses the shared colour.',
};
const KEPT_SENTENCE = {
  IN_SCALE: 'already on the scale', TOKEN: 'named by a CSS variable', FLEX: 'flexible (fill, hug, space-between)',
  NOISE: 'sub-pixel measuring noise (under 0.5 px), ignored', PILL: 'pill radii (half the smaller side or more)',
  ILLUSTRATION: 'illustrations (svg over 32 px), not icons', GRID4: 'off-grid values you chose to keep', COLOR_NEAR: 'near colours you chose to keep',
  TYPE_SCALE: 'font sizes you chose to keep', LINE_HEIGHT_INT: 'line heights you chose to keep', ICON_FRAME: 'icon sizes you chose to keep',
  SRC_SQUASH: 'squashed sizes you chose to keep', HUB_NEAR: 'colours near the shared design system you chose to keep',
  DERIVED: 'paddings and gaps the layout produced, not written in the CSS (centring, auto margins, absolute children)',
  BORDER_INSET: 'paddings that hold a border (CSS padding on the 4 px grid + border width)',
  HAIRLINE: 'hairline sizes (a width or height of 2 px or less: rules, dividers)',
};

function fmtOption(q, o) {
  if (q.code === 'COLOR_NEAR' || q.code === 'HUB_NEAR') { const c = colorParts(String(o)); if (c) return `${chip(c)}${esc(c.hex)}`; }
  if (typeof o === 'number') return esc(px(o));
  return esc(o);
}

function questionCard(q, kind) {
  const nodesLabel = kind === 'project' ? `settles ${plural(q.affects, 'node')}` : kind === 'group' ? `affects ${plural(q.affects, 'node')}` : `applies to ${plural(q.affects, 'screen')}`;
  const opts = Array.isArray(q.options)
    ? `<div class="opts">${q.options.map((o) => `<label class="v opt${String(o) === String(q.default) ? ' def' : ''}"><input type="radio" name="${esc(q.key)}" value="${esc(JSON.stringify(o))}">${fmtOption(q, o)}${String(o) === String(q.default) ? ' (default)' : ''}</label>`).join(' ')}</div>`
    : `<div class="opts free-row"><span class="muted small">Proposed:</span> <button type="button" class="v opt def usedef" title="put the proposed value in the box">${esc(q.default)}</button> <input type="text" class="free" name="${esc(q.key)}" placeholder="${esc(q.default)}" aria-label="your answer"></div>`;
  const roles = Array.isArray(q.roles) && q.roles.length
    ? (q.roles.length <= 3 ? `<span class="where">where ${q.roles.map((r) => `<code>${esc(roleWords(r))}</code>`).join(', ')}</span>`
      : `<details class="where"><summary>where: ${plural(q.roles.length, 'role')}</summary><ul>${q.roles.map((r) => `<li><code>${esc(roleWords(r))}</code></li>`).join('')}</ul></details>`)
    : '';
  // one line: a whole rules file holding this one answer
  const json = `{"version": 1, "answers": {${JSON.stringify(q.key)}: ${JSON.stringify(q.default)}}}`;
  return `<div class="q" data-kind="${kind}" data-key="${esc(q.key)}" data-affects="${Number(q.affects) || 0}" data-default="${esc(JSON.stringify(q.default))}">` +
    `<div class="qmain"><p class="qtext">${esc(q.text)}</p>` +
    `<div class="qmeta"><span class="v count">${esc(nodesLabel)}</span><span class="code">${esc(q.code)}</span><code class="key">${esc(q.key)}</code>${roles}<details class="qjson"><summary>JSON for the rules file</summary><pre class="json">${esc(json)}</pre></details></div></div>${opts}</div>`;
}

function renderQuestions(questions) {
  const kindOf = (q) => (q.code === 'PROJECT' ? 'confirm' : String(q.key).startsWith('project.') ? 'project' : 'group');
  const byAffects = (a, b) => (b.affects || 0) - (a.affects || 0) || cmpStr(a.key, b.key);
  const open = questions.filter(isOpen);
  const proj = open.filter((q) => kindOf(q) === 'project').sort(byAffects);
  const group = open.filter((q) => kindOf(q) === 'group').sort(byAffects);
  const confirm = open.filter((q) => kindOf(q) === 'confirm').sort((a, b) => cmpStr(a.key, b.key));
  const settled = questions.filter((q) => !isOpen(q)).sort((a, b) => cmpStr(a.key, b.key));
  const parts = [`<section id="questions"><h2>Questions <span class="muted">(${plural(proj.length + group.length, 'open question')}${confirm.length ? `, ${plural(confirm.length, 'project confirmation')}` : ''})</span></h2>`];
  if (!open.length) parts.push('<p>No open questions.</p>');
  else parts.push('<p class="lead">Pick an answer under each question, then press <b>Submit</b> in the bar at the bottom. A question left blank stays open and keeps its value.</p>');
  if (proj.length) parts.push(`<h3 class="qh">Project questions <span class="muted small">one answer settles every question of its kind; answer these first</span></h3>${proj.map((q) => questionCard(q, 'project')).join('')}`);
  if (group.length) parts.push(`<details class="qgroup"${group.length <= 20 ? ' open' : ''}><summary><h3 class="qh">One value at a time (${group.length}) <span class="muted small">sorted by nodes affected; a project answer above (<code>accept-all</code>) settles these too${group.length > 20 ? '; click to expand' : ''}</span></h3></summary>${group.map((q) => questionCard(q, 'group')).join('')}</details>`);
  if (confirm.length) parts.push(`<details class="qgroup" open><summary><h3 class="qh">Project confirmations (${confirm.length}) <span class="muted small">proposed from the screens; they change nothing in the spec, confirm or correct them</span></h3></summary>${confirm.map((q) => questionCard(q, 'confirm')).join('')}</details>`);
  // R97: an answer that failing findings name (ds afterFile sets q.breaks): first, so it is changed, not approved
  const breaks = (q) => (q.breaks ? ` <b class="breaks">named by ${plural(q.breaks.findings, 'failing finding')} on ${esc(q.breaks.screens.join(', '))}: change this answer</b>` : '');
  const broken = questions.filter((q) => q.breaks);
  if (broken.length) parts.splice(1, 0, `<div class="breaks-box"><b>${plural(broken.length, 'answer')} spoil the layout.</b> The layout report names them as the cause of failing findings. Answer the question again with the value kept (the default), then run ds again:<ul>${broken.map((q) => `<li><code>${esc(q.key)}</code> = ${esc(JSON.stringify(q.answered))}${breaks(q)}</li>`).join('')}</ul></div>`);
  if (settled.length) {
    parts.push(`<details class="qextra"${broken.length ? ' open' : ''}><summary><h3 class="qh">Already settled (${settled.length}) <span class="muted small">answered before, or settled by a project answer</span></h3></summary><ul>${settled.map((q) => `<li><code>${esc(q.key)}</code>: ${q.answered !== undefined ? `answered ${esc(JSON.stringify(q.answered))}${q.hub !== undefined ? `, then the shared design system applies ${esc(String(q.hub))}` : ''}` : q.hub !== undefined ? `settled: the shared design system applies ${esc(String(q.hub))}` : 'settled by a project or per-role answer'}${breaks(q)}</li>`).join('')}</ul></details>`);
  }
  if (open.length) {
    parts.push(`<details class="qextra"><summary><h3 class="qh">All open questions in one <code>vd-rules.json</code> draft <span class="muted small">to answer by hand instead of the buttons</span></h3></summary><p class="muted">Every question answered with its default (the value kept; project questions stay <code>ask-each</code>). Edit, then save as <code>vd-rules.json</code> at the project root.</p><pre class="json-all">${esc(JSON.stringify(rulesTemplate(open), null, 2))}</pre></details>`);
  }
  parts.push('</section>');
  return parts.join('\n');
}

function roleTable(roles, ix, sample) {
  if (!roles.length) return '';
  const rows = roles.map((t) => {
    const p = ix.resolve(t);
    return `<tr><td><code>${esc(shortName(t.path))}</code>${t.ext.var ? ` <span class="muted small">(${esc(t.ext.var)})</span>` : ''}</td><td>${sample(t, p)}</td>` +
      `<td class="v">${esc(valueText(t, ix))}</td><td><code>${esc(p ? shortName(p.path) : '?')}</code></td><td class="v">${esc(usesText(t.ext))}</td></tr>`;
  }).join('');
  return `<div class="roles"><h3>Role tokens <span class="muted">(${roles.length})</span></h3><div class="wrap"><table><tr><th>role token</th><th>sample</th><th>value</th><th>primitive</th><th>used by</th></tr>${rows}</table></div></div>`;
}
// a section body in two columns: the primitives on the left, their role tokens on the right (one column when a side
// is empty, and under 900 px wide)
const split = (left, right) => (right ? `<div class="split"><div class="col">${left}</div><div class="col side">${right}</div></div>` : left);
const rolesOf = (ix, cats) => ix.list.filter((t) => t.tier === 'role' && cats.includes(ix.catOf(t)))
  .sort((a, b) => (b.ext.uses || 0) - (a.ext.uses || 0) || cmpStr(a.path, b.path));
// primitives of a category in display order: numbers ascending (radius.full last; JS objects list integer-like keys
// first, so the token order cannot be used), typography by size, weight, line height; colours and the rest as built
const numOf = (t) => (t.path.endsWith('.full') ? Infinity : typeof t.$value === 'number' ? t.$value : dimPx(t.$value) ?? 0);
function primsOf(ix, cat) {
  const list = ix.list.filter((t) => t.tier === 'primitive' && ix.catOf(t) === cat);
  if (cat === 'typography') {
    const k = (t) => { const p = typeParts(t, ix); return [p.size ?? 0, Number(p.weight) || 0, p.lineHeight ?? 0]; };
    return list.sort((a, b) => { const x = k(a), y = k(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || cmpStr(a.path, b.path); });
  }
  if (['space', 'size', 'radius', 'border', 'opacity', 'font.size', 'font.weight', 'font.lineHeight', 'font.letterSpacing'].includes(cat)) {
    return list.sort((a, b) => numOf(a) - numOf(b) || cmpStr(a.path, b.path));
  }
  return list;
}
// "question open" tag: a primitive value that is the `from` of an entry still waiting for an answer
const OPEN_TAG = '<span class="tag">question open</span>';
function openSet(entries) {
  const s = new Set();
  for (const e of entries || []) {
    if (e.status !== 'ask') continue;
    if (e.cat === 'color') s.add(`color|${String(e.from).toLowerCase()}`);
    else if (typeof e.from === 'number') s.add(`${e.cat === 'icon' ? 'size' : e.cat}|${r2(e.from)}`);
  }
  return s;
}
const colorKey = (c) => `color|${c.hex}${c.alpha < 1 ? Math.round(c.alpha * 255).toString(16).padStart(2, '0') : ''}`;
const isOpenValue = (ix, cat, t) => (cat === 'color' ? (() => { const c = colorOfValue(t.$value); return !!c && ix.open.has(colorKey(c)); })() : ix.open.has(`${cat}|${r2(numOf(t))}`));

function renderColours(ix) {
  const prims = primsOf(ix, 'color');
  const cards = prims.map((t) => {
    const c = colorOfValue(t.$value);
    const merged = Array.isArray(t.ext.merged) && t.ext.merged.length
      ? `<div class="v small">merged in: ${t.ext.merged.map((m) => { const mc = colorParts(String(m.from)); return `${mc ? chip(mc, 'chip sm') : ''}${esc(mc ? mc.hex : m.from)} (${esc(m.code)}, ${plural(m.uses, 'use')})`; }).join(', ')}</div>` : '';
    return `<div class="swatch"><div class="sw${c && c.alpha < 1 ? ' alpha' : ''}"><i style="background:${esc(c ? c.css : 'transparent')}"></i></div>` +
      `<div class="name"><code>${esc(shortName(t.path))}</code>${isOpenValue(ix, 'color', t) ? ` ${OPEN_TAG}` : ''}</div><div class="v">${esc(c ? c.hex : t.$value)}${esc(c ? alphaText(c) : '')}</div>` +
      `<div class="v small">${esc(c ? c.oklch : '')}</div><div class="v small muted">${esc(usesText(t.ext))}</div>${merged}</div>`;
  }).join('');
  const sample = (t, p) => { const c = p && colorOfValue(p.$value); return c ? chip(c) : ''; };
  return `<section id="colours"><h2>Colours <span class="muted">(${plural(prims.length, 'primitive')})</span></h2>${split(`<div class="swatches">${cards}</div>`, roleTable(rolesOf(ix, ['color']), ix, sample))}</section>`;
}

function barRows(prims, kind, ix) {
  return prims.map((t) => {
    const v = kind === 'opacity' ? t.$value : dimPx(t.$value);
    const vis = kind === 'opacity'
      ? `<span class="op"><i style="opacity:${esc(v)}"></i></span>`
      : kind === 'border' ? `<span class="line" style="height:${esc(Math.max(1, v))}px"></span>`
        : `<span class="bar" style="width:${esc(Math.max(1, v))}px"></span>`;
    const val = kind === 'opacity' ? `${r2(v * 100)}%` : px(v);
    // one line per token (R: the page is read in two columns): name, value, bar, uses
    return `<tr><td class="nw"><code>${esc(shortName(t.path))}</code>${isOpenValue(ix, kind, t) ? ` ${OPEN_TAG}` : ''}</td><td class="v nw">${esc(val)}</td><td class="vis">${vis}</td><td class="v small muted nw">${esc(usesText(t.ext))}</td></tr>`;
  }).join('');
}
function renderSpacing(ix) {
  const sect = (cat, title, note) => {
    const prims = primsOf(ix, cat);
    if (!prims.length) return '';
    return `<div class="block"><h3>${title} <span class="muted">(${plural(prims.length, 'token')})</span></h3>${note ? `<p class="muted small">${note}</p>` : ''}` +
      `<div class="wrap"><table class="bars"><tr><th>token</th><th>value</th><th>drawn at 1:1</th><th>used by</th></tr>${barRows(prims, cat, ix)}</table></div></div>`;
  };
  const sample = () => '';
  // the right column, shown open (nothing folded): the spacing role tokens, then fixed sizes / borders / opacity
  const more = `${sect('size', 'Fixed sizes (frames, images, icons)')}${sect('border', 'Border widths')}${sect('opacity', 'Opacity')}` +
    `${roleTable(rolesOf(ix, ['size', 'border', 'opacity']), ix, sample)}`;
  return `<section id="spacing"><h2>Spacing and sizes</h2>${split(sect('space', 'Spacing (padding, gap)', 'Bars are drawn at the real size in CSS px.'), `${roleTable(rolesOf(ix, ['space']), ix, sample)}${more}`)}</section>`;
}

function renderRadius(ix) {
  const prims = primsOf(ix, 'radius');
  const boxes = prims.map((t) => {
    const full = t.path.endsWith('.full');
    const v = dimPx(t.$value);
    const side = Math.min(120, Math.max(56, Math.ceil(v * 3))); // the box stays larger than twice the radius, so the corner reads true
    return `<div class="rcell"><div class="radius-box${full ? ' pill' : ''}" style="border-radius:${full ? '9999px' : `${esc(v)}px;width:${side}px;height:${side}px`}"></div>` +
      `<div class="name"><code>${esc(shortName(t.path))}</code>${!full && isOpenValue(ix, 'radius', t) ? ` ${OPEN_TAG}` : ''}</div><div class="v">${full ? 'full (pill: half the smaller side or more)' : esc(px(v))}</div><div class="v small muted">${esc(usesText(t.ext))}</div></div>`;
  }).join('');
  return `<section id="radius"><h2>Radius <span class="muted">(${plural(prims.length, 'token')})</span></h2>${split(`<div class="radii">${boxes || '<p>No radius in the source.</p>'}</div>`, roleTable(rolesOf(ix, ['radius']), ix, () => ''))}</section>`;
}

function renderType(ix, samples) {
  const prims = primsOf(ix, 'typography');
  const cards = prims.map((t) => {
    const p = typeParts(t, ix);
    const style = `font-family:'${esc(String(p.family).replace(/'/g, ''))}',system-ui,sans-serif;font-size:${esc(p.size)}px;font-weight:${esc(p.weight)};line-height:${esc(p.lineHeight)}px;` +
      `letter-spacing:${esc(p.letterSpacing)}px;font-style:${esc(p.style)};text-transform:${esc(p.transform)}`;
    return `<div class="spec"><div class="sample" style="${style}">${esc(samples[t.path] || FALLBACK_SAMPLE)}</div>` +
      `<div class="meta"><code>${esc(shortName(t.path))}</code> <span class="v">${esc(typeText(t, ix))}</span> <span class="v muted">${esc(usesText(t.ext))}</span></div></div>`;
  }).join('');
  const fonts = ['family', 'size', 'weight', 'lineHeight', 'letterSpacing'].map((k) => {
    const list = primsOf(ix, `font.${k}`);
    if (!list.length) return '';
    return `<tr><td>${esc(k === 'lineHeight' ? 'line height' : k === 'letterSpacing' ? 'letter spacing' : k)}</td><td class="v">${list.map((t) => esc(valueText(t, ix))).join(', ')}</td></tr>`;
  }).join('');
  return `<section id="type"><h2>Type <span class="muted">(${plural(prims.length, 'style')})</span></h2><p class="muted small">Sample text is taken from the screens; the font is the one used in Figma.</p>` +
    `${split(`<div class="specs">${cards}</div>`, `${roleTable(rolesOf(ix, ['typography']), ix, () => '')}${fonts ? `<div class="more"><h3>Font primitives</h3><table>${fonts}</table></div>` : ''}`)}</section>`;
}

function renderShadows(ix) {
  const prims = primsOf(ix, 'shadow');
  const cards = prims.map((t) => `<div class="shcell"><div class="shbox" style="box-shadow:${esc(shadowCss(t.$value, t.ext))}"></div>` +
    `<div class="name"><code>${esc(shortName(t.path))}</code></div><div class="v small">${esc(shadowText(t.$value))}</div><div class="v small muted">${esc(usesText(t.ext))}</div></div>`).join('');
  return `<section id="shadows"><h2>Shadows <span class="muted">(${plural(prims.length, 'token')})</span></h2>${split(prims.length ? `<div class="shadows">${cards}</div>` : '<p>No shadows in the source.</p>', roleTable(rolesOf(ix, ['shadow']), ix, () => ''))}</section>`;
}

const imgSrc = (s) => {
  if (!s) return null;
  if (String(s).startsWith('data:')) return s;
  const ext = extname(String(s)).toLowerCase();
  const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : 'image/png';
  return `data:${mime};base64,${readFileSync(s).toString('base64')}`;
};

// final review M3: a typography / shadow value (an object, a list, or its JSON text) as 'key: value, ...'
function hubValue(v) {
  if (typeof v === 'string' && /^[[{]/.test(v.trim())) { try { return hubValue(JSON.parse(v)); } catch { return v; } }
  if (Array.isArray(v)) return v.map(hubValue).join('; ');
  if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}: ${hubValue(x)}`).join(', ');
  return String(v ?? '');
}

function renderChanges(entries, counts, crops, hubPending = [], hubThemes = []) {
  const applied = entries.filter((e) => e.status === 'auto' || e.status === 'answered');
  const cropOf = new Map();
  for (const c of crops || []) if (c && c.entry) cropOf.set(c.entry, c);
  const codes = [...new Set(applied.map((e) => e.code))].sort(cmpStr);
  const parts = [`<section id="changes"><h2>Changes applied <span class="muted">(${plural(applied.length, 'change')})</span></h2>`];
  if (!applied.length) parts.push('<p>No value was changed: every value is kept or waits for an answer.</p>');
  for (const code of codes) {
    const list = applied.filter((e) => e.code === code).sort((a, b) => b.nodes.length - a.nodes.length || cmpStr(a.id, b.id));
    const rows = list.map((e) => {
      const c = cropOf.get(e.id);
      const pair = c ? `<tr class="crop"><td colspan="3"><div class="pair"><figure><img src="${esc(imgSrc(c.src))}" alt="source ${esc(e.id)}"><figcaption>source page</figcaption></figure>` +
        `<figure><img src="${esc(imgSrc(c.norm))}" alt="normalised ${esc(e.id)}"><figcaption>normalised rebuild</figcaption></figure></div></td></tr>` : '';
      return `<tr id="e-${esc(e.id)}"><td>${esc(e.cat)} <code>${esc(e.prop)}</code><div class="muted small">${esc(roleWords(e.role))} · entry <code>${esc(e.id)}</code></div></td>` +
        `<td class="v"><span class="nw">${entryValue(e, e.from)} →</span> <span class="nw">${entryValue(e, e.to)}</span></td><td><span class="v nw">${esc(plural(e.nodes.length, 'node'))}</span><div class="muted small">${esc(e.status)}${e.source === 'hub' ? ' · source shared design system' : ''}</div></td></tr>${pair}`;
    }).join('');
    parts.push(`<details class="code-group"${list.length <= 30 ? ' open' : ''}><summary><h3><span class="code">${esc(code)}</span> ${plural(list.length, 'change')}</h3></summary>` +
      `<p>${esc(CODE_SENTENCE[code] || code)}</p><div class="wrap"><table><tr><th>property (where, entry)</th><th>old → new</th><th>nodes, status</th></tr>${rows}</table></div></details>`);
  }
  if (hubPending && hubPending.length) {
    parts.push(`<details class="code-group" open><summary><h3><span class="code">HUB</span> ${plural(hubPending.length, 'value')} of the shared design system not applied yet</h3></summary>` +
      `<p>Source: shared design system. ${hubPending.some((x) => x.reason === 'figma-source') ? 'The screens of this app are in Figma: the shared value is applied by editing their nodes (a later part of the plugin), not by this run.' : 'This kind of value is not applied by this run.'}</p>` +
      `<div class="wrap"><table><tr><th>token</th><th>this app → shared</th></tr>${hubPending.map((x) => `<tr><td><code>${esc(x.path || x.item)}</code></td><td class="v">${esc(hubValue(x.from))} → ${esc(hubValue(x.to))}</td></tr>`).join('')}</table></div></details>`);
  }
  if (hubThemes && hubThemes.length) {
    parts.push(`<details class="code-group" open><summary><h3><span class="code">HUB-THEME</span> ${plural(hubThemes.length, 'theme value')} of the shared design system applied</h3></summary>` +
      '<p>Source: shared design system. This app chose to share these roles; the shared design system changed only their theme values, so they replace this app\'s own.</p>' +
      `<div class="wrap"><table><tr><th>token</th><th>mode</th><th>this app → shared</th></tr>${hubThemes.map((x) => `<tr><td><code>${esc(x.path)}</code></td><td>${esc(x.mode)}</td><td class="v">${esc(x.from)} → ${esc(x.to)}</td></tr>`).join('')}</table></div></details>`);
  }
  const kept = Object.entries(counts || {}).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1] || cmpStr(a[0], b[0]));
  if (kept.length) {
    parts.push(`<p class="muted">Kept as they are: ${kept.map(([k, n]) => `<span class="v">${esc(plural(n, 'decision'))}</span> ${esc(KEPT_SENTENCE[k] || k)} (<code>${esc(k)}</code>)`).join('; ')}.</p>`);
  }
  parts.push('</section>');
  return parts.join('\n');
}

// R79: what capture could not attribute to a CSS variable, and what that means for the colours
function varsLine(v) {
  if (!v) return '';
  const named = 'A colour whose variable has another value in its scope (a scoped override such as .dark { --fg: ... }) is treated as named: it is never merged without an answer.';
  if (!v.complex && !v.unreadable) return `<p class="muted">Every CSS variable use was attributed. ${esc(named)}</p>`;
  const parts = [];
  if (v.complex) parts.push(`${plural(v.complex, 'CSS variable use')} could not be attributed (var() inside a function or with a fallback): those values count as unnamed, so check their merges under Changes.`);
  if (v.unreadable) parts.push(`${plural(v.unreadable, 'stylesheet')} could not be read: its variables are not known.`);
  return `<p class="v">${esc([...parts, named].join(' '))}</p>`;
}

function renderCoverage(cov) {
  if (!cov) return '<section id="coverage"><h2>Coverage</h2><p>Not measured.</p></section>';
  const s = cov.summary;
  const groups = [...new Set(cov.items.map((i) => i.group))];
  // a missing item reads as one of two badges: "to decide" (it waits for your answer, tag ask) or "not in source"
  // (derived: the check found nothing; default: not derived, the platform default applies). coverage.json keeps 'missing'.
  const shown = (i) => (i.state !== 'missing' ? i.state : i.tag === 'ask' ? 'decide' : 'absent');
  const LABEL = { covered: 'covered', answered: 'answered', decide: 'to decide', absent: 'not in source' };
  const badge = (st) => `<span class="badge ${esc(st)}">${esc(LABEL[st] || st)}</span>`;
  const legend = '<dl class="legend">' +
    `<div><dt>${badge('covered')}</dt><dd>found in the source by an automatic check</dd></div>` +
    `<div><dt>${badge('answered')}</dt><dd>settled by your answer in the rules file</dd></div>` +
    `<div><dt>${badge('decide')}</dt><dd>waits for your answer (a project question on the <b>To answer</b> tab, tag <code>ask</code>)</dd></div>` +
    `<div><dt>${badge('absent')}</dt><dd>nothing to do now: the source does not have it (<code>derived</code>), or it is not derived and the platform default applies (<code>default</code>)</dd></div></dl>`;
  const groupHtml = groups.map((g) => {
    const RANK = { covered: 0, answered: 1, missing: 2 };
    const items = cov.items.filter((i) => i.group === g).map((i, k) => [i, k]).sort((a, b) => RANK[a[0].state] - RANK[b[0].state] || a[1] - b[1]).map(([i]) => i);
    const miss = items.filter((i) => i.state === 'missing').length;
    // to decide: a missing item that waits for your answer (tag ask); the rest of the missing ones are only "not in the
    // source yet", so a group opens by itself only when it holds something to decide
    const decide = items.filter((i) => i.state === 'missing' && i.tag === 'ask').length;
    return `<details class="cov"${decide ? ' open' : ''}><summary><b>${esc(g.charAt(0).toUpperCase() + g.slice(1))}</b> <span class="v muted">${esc(`covered or answered: ${plural(items.length - miss, 'item')}; not in source: ${plural(miss - decide, 'item')}`)}</span>` +
      `${decide ? ` <span class="tag">${esc(plural(decide, 'item'))} to decide</span>` : ''}</summary>` +
      `<ul>${items.map((i) => `<li>${badge(shown(i))} ${esc(i.label)} <span class="muted small">(${esc(i.tag)}) ${esc(i.evidence)}</span></li>`).join('')}</ul></details>`;
  }).join('');
  const decideAll = cov.items.filter((i) => i.state === 'missing' && i.tag === 'ask').length;
  const contrast = cov.contrast || [], touch = cov.touch || [];
  const cRows = contrast.map((c) => {
    const fg = colorParts(c.color), bg = colorParts(c.bg);
    return `<tr><td>${esc(c.screen)}</td><td><code>${esc(c.node)}</code> ${esc(c.text)}</td><td class="v">${fg ? chip(fg) : ''}${esc(c.color)} on ${bg ? chip(bg) : ''}${esc(c.bg)}</td>` +
      `<td class="v">${esc(c.ratioText)}</td><td class="v">${esc(c.required)}</td><td class="v">${esc(c.fontSize ? c.fontSize.replace(/px$/, ' px') : '')}</td></tr>`;
  }).join('');
  const tRows = touch.map((t) => `<tr><td>${esc(t.screen)}</td><td><code>${esc(t.node)}</code></td><td>${esc(t.tag)}</td><td class="v">${esc(t.size)}</td></tr>`).join('');
  return `<section id="coverage"><h2>Coverage <span class="muted">(${s.covered + s.answered}/${s.total} items covered or answered)</span></h2>` +
    `<p class="muted">What a complete design system needs, checked against the source. Missing items are not errors: they are what to add or decide next. ` +
    `${decideAll ? `Groups holding an item to decide are open; the others are closed.` : 'Nothing here waits for a decision: every group is closed.'}</p>${legend}${varsLine(cov.vars)}<div class="covcols">${groupHtml}</div>` +
    `<h3>Contrast below WCAG AA (${contrast.length})</h3>` +
    (contrast.length ? `<details${contrast.length <= 20 ? ' open' : ''}><summary>${plural(contrast.length, 'text colour')} below 4.5:1 (large text 3:1); nothing is changed automatically</summary><div class="wrap"><table><tr><th>screen</th><th>node</th><th>text on background</th><th>ratio</th><th>needed</th><th>font size</th></tr>${cRows}</table></div></details>` : '<p>Every text colour meets WCAG AA.</p>') +
    `<h3>Touch targets under 44×44 px (${touch.length})</h3>` +
    (touch.length ? `<details${touch.length <= 20 ? ' open' : ''}><summary>${plural(touch.length, 'interactive element')} smaller than 44×44 px</summary><div class="wrap"><table><tr><th>screen</th><th>node</th><th>tag</th><th>size</th></tr>${tRows}</table></div></details>` : '<p>No interactive element is smaller than 44×44 px.</p>') +
    '</section>';
}

// Google Fonts for the specimen families (icon fonts excluded)
function fontLinks(ix) {
  const fams = new Map();
  for (const t of primsOf(ix, 'typography')) {
    const p = typeParts(t, ix);
    if (!p.family || /icon|symbol/i.test(p.family)) continue;
    const set = fams.get(p.family) || new Set();
    set.add(`${p.style === 'italic' ? 1 : 0},${p.weight}`);
    fams.set(p.family, set);
  }
  return [...fams].sort((a, b) => cmpStr(a[0], b[0])).map(([fam, set]) => {
    const tuples = [...set].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(';');
    return `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=${encodeURIComponent(fam).replace(/%20/g, '+')}:ital,wght@${tuples}&amp;display=swap">`;
  }).join('\n');
}

const CSS = `
${PAGE_TOKENS}
:root{--ok:var(--pass);--ok-soft:var(--pass-soft);--miss:var(--fail);--ans:var(--warn);--ans-soft:var(--warn-soft);--navbg:color-mix(in srgb,var(--bg) 92%,transparent)}
${BRAND_CSS}
*{box-sizing:border-box}
body{margin:0 auto;max-width:1240px;padding:20px 24px;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,"Segoe UI",system-ui,Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
h1{font-size:20px;font-weight:700;letter-spacing:-.01em;margin:0}h2{font-size:17px;font-weight:650;letter-spacing:-.01em;margin:0 0 12px}h2 .muted{font-weight:400}
h3{font-size:14px;font-weight:600;margin:16px 0 8px;display:inline-block}h3 .muted{font-weight:400}
section{background:var(--card);border:1px solid var(--line);border-radius:0;padding:18px 20px;margin:16px 0;box-shadow:var(--shadow)}
a{color:var(--accent)}
.muted{color:var(--muted)}.small{font-size:12px}code{font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-wrap:anywhere}td code{overflow-wrap:normal}
.verdict{font-weight:500;font-size:14px;color:var(--fg2);margin:6px 0 0}
nav.toc{font-size:13px;display:flex;flex-wrap:wrap;gap:2px;margin:6px 0}
nav.toc a{color:var(--muted);text-decoration:none;padding:4px 10px;border-radius:0;font-weight:500}nav.toc a:hover{background:var(--code);color:var(--fg)}
table{border-collapse:collapse;margin:4px 0;width:100%}th,td{border-bottom:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}
th{font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);border-bottom-color:var(--line2);white-space:nowrap}
tr:last-child>td{border-bottom:0}tbody tr:hover>td,table tr:hover>td{background:color-mix(in srgb,var(--code) 55%,transparent)}
.wrap{overflow-x:auto}
details>summary{cursor:pointer;margin:8px 0 4px;color:var(--fg2)}details>summary:hover{color:var(--fg)}
.howto{background:var(--card);border:1px solid var(--line);border-radius:0;padding:6px 18px;margin:14px 0;box-shadow:var(--shadow)}.howto .note{margin:8px 0 12px;padding:8px 12px;border-left:3px solid var(--accent);background:var(--accent-soft);border-radius:0;color:var(--fg)}.hgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;margin:0 0 14px}.hcard{border:1px solid var(--line);border-radius:0;padding:10px 14px}.hcard h4{margin:0 0 8px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}.hcard dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 14px;margin:0;font-size:13px}.hcard dt{font-weight:600;white-space:nowrap}.hcard dd{margin:0;color:var(--fg2)}.hcard ol{margin:0 0 10px;padding-left:20px;font-size:13px;color:var(--fg2)}.hcard ol li{margin:2px 0}@media (max-width:700px){.hgrid{grid-template-columns:1fr}}
.chip{display:inline-block;width:14px;height:14px;border-radius:0;border:1px solid var(--line2);vertical-align:-2px;margin-right:5px;overflow:hidden;position:relative}
.chip i,.sw i{position:absolute;inset:0}.chip.sm{width:11px;height:11px}
.alpha{background-image:linear-gradient(45deg,#ccc 25%,transparent 25%,transparent 75%,#ccc 75%),linear-gradient(45deg,#ccc 25%,#fff 25%,#fff 75%,#ccc 75%);background-size:8px 8px;background-position:0 0,4px 4px}
.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px}
.swatch{border:1px solid var(--line);border-radius:0;padding:8px;font-size:13px;min-width:0;background:var(--card)}
.sw{height:64px;border-radius:0;border:1px solid var(--line);position:relative;overflow:hidden;margin-bottom:8px}
.swatch .name,.rcell .name,.shcell .name{margin:2px 0;font-weight:600}
table.bars td.vis{width:45%;overflow:hidden;max-width:0}table.bars td{padding-top:4px;padding-bottom:4px;vertical-align:middle}.nw{white-space:nowrap}.bar{display:inline-block;height:10px;background:var(--accent);border-radius:0;max-width:100%;vertical-align:middle}
.line{display:inline-block;width:120px;background:var(--fg);vertical-align:middle}
.op{display:inline-block;width:40px;height:20px;border:1px solid var(--line);border-radius:0;position:relative;overflow:hidden}.op i{position:absolute;inset:0;background:var(--accent)}
.radii{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:14px}
.rcell{font-size:13px;min-width:0}.radius-box{width:64px;height:64px;background:var(--accent-soft);border:2px solid var(--accent);margin-bottom:6px}.radius-box.pill{width:110px;height:40px}
.specs{display:flex;flex-direction:column}
.spec{border-bottom:1px solid var(--line);padding:10px 0;min-width:0}.spec:first-child{padding-top:0}.spec .sample{overflow-wrap:anywhere}.spec .meta{font-size:12px;margin-top:4px;display:flex;flex-wrap:wrap;gap:4px 10px;color:var(--fg2)}
.shadows{display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:18px}
.shcell{font-size:13px;min-width:0}.shcell .v{white-space:pre-line}.shbox{height:64px;border-radius:0;background:#fff;border:1px solid var(--line);margin:8px 8px 14px}
.q{display:grid;grid-template-columns:24px minmax(0,1fr) auto;gap:6px 14px;align-items:center;padding:16px 12px;margin:0;min-width:0;border-bottom:1px solid var(--line)}.q:hover{background:color-mix(in srgb,var(--bg) 60%,transparent)}
.q::before{content:"";align-self:start;margin-top:-1px;width:22px;height:22px;border-radius:50%;border:2px solid var(--line2);box-sizing:border-box;font:700 13px/18px system-ui,sans-serif;text-align:center;color:var(--on)}.q.done::before{content:"✓";background:var(--ok);border-color:var(--ok)}
.qmain{min-width:0}.qtext{margin:0;font-weight:500;line-height:1.4}
.qmeta{display:flex;flex-wrap:wrap;align-items:center;gap:2px 14px;margin-top:6px;font-size:12px;color:var(--muted)}.qmeta .code{font-size:10px;padding:1px 6px}.qmeta code{font-size:11px}.qmeta .count{font-weight:600;color:var(--fg2)}
.qmeta code.key{background:none;padding:0;color:var(--muted)}.qmeta details[open]{flex-basis:100%}.qmeta summary{cursor:pointer;display:inline}
.q>.opts{justify-content:flex-end;max-width:460px;margin-left:16px}.q>.opts:not(.free-row){gap:0}
.q>.opts label.opt{position:relative;border-radius:0;margin-left:-1px;padding:6px 14px;font-weight:500}.q>.opts label.opt:first-child{border-radius:0;margin-left:0}.q>.opts label.opt:last-child{border-radius:0}.q>.opts label.opt:only-child{border-radius:0}.q>.opts label.opt.def{font-weight:600}.q>.opts label.opt:has(input:checked){z-index:1}
.q>.opts label.opt input{position:absolute;opacity:0;pointer-events:none;margin:0}.q>.opts label.opt:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:1px;z-index:2}
.q>.opts .usedef{border-radius:0;padding:5px 12px}.q>.opts input.free{border-radius:0;padding:6px 10px}
h3.qh{display:block;margin:28px 0 0;padding-bottom:8px;border-bottom:1px solid var(--line);font-size:14px}h3.qh .muted{font-weight:400;margin-left:6px}details.qgroup>summary,details.qextra>summary{margin-top:28px;padding-bottom:8px;border-bottom:1px solid var(--line)}details.qextra>summary:hover h3{color:var(--accent)}details.qextra>p{margin:10px 0 6px}details.qgroup>summary h3.qh,details.qextra>summary h3.qh{display:inline;margin:0;padding:0;border:0}
@media (max-width:700px){.q{grid-template-columns:24px minmax(0,1fr);padding:14px 4px}.q>.opts{grid-column:2;justify-content:flex-start;max-width:none;margin-left:0}.q>.opts:not(.free-row){gap:6px}.q>.opts label.opt,.q>.opts label.opt:first-child,.q>.opts label.opt:last-child{border-radius:0;margin-left:0}}
.tag{display:inline-block;font-size:11px;font-weight:600;padding:0 8px;border-radius:0;background:var(--ans-soft);color:var(--ans);white-space:nowrap;line-height:18px}
.code{display:inline-block;font:600 10.5px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:2px 7px;border-radius:0;background:var(--code);color:var(--fg2);letter-spacing:.02em}
.opts{font-size:13px;display:flex;flex-wrap:wrap;align-items:center;gap:6px}.opt{display:inline-flex;align-items:center;border:1px solid var(--line2);border-radius:0;padding:3px 12px;background:var(--card)}.opt:hover{border-color:var(--accent)}.opt.def{font-weight:600}
pre.json,pre.json-all{background:var(--code);border-radius:0;padding:8px 10px;font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;overflow-x:auto;margin:6px 0 0;white-space:pre}pre.json{white-space:pre-wrap;overflow-wrap:anywhere}
.breaks{color:var(--miss)}.breaks-box{border:1px solid var(--miss);border-radius:0;padding:10px 14px;margin:8px 0}
.badge{display:inline-block;font-size:11px;font-weight:600;padding:0 8px;border-radius:0;color:var(--on);border:1px solid transparent;white-space:nowrap;line-height:18px}.badge.covered{background:var(--ok)}.badge.answered{background:var(--ans)}
.badge.decide{background:var(--ans-soft);color:var(--ans);border-color:color-mix(in srgb,var(--ans) 45%,transparent)}.badge.absent{background:none;color:var(--muted);border-color:var(--line2);font-weight:500}
dl.legend{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 20px;margin:8px 0 14px;padding:10px 14px;background:var(--bg);border-radius:0;font-size:12px;color:var(--fg2)}
dl.legend div{display:flex;gap:10px;align-items:baseline}dl.legend dt{flex:none;min-width:92px}dl.legend dd{margin:0}
.covcols{columns:2 420px;column-gap:32px}.covcols>details{break-inside:avoid;margin-bottom:6px}
.split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px;align-items:start}
.split .side{border-left:1px solid var(--line);padding-left:24px}.split .side h3{display:block;margin-top:0}.split .side>*+*{border-top:1px solid var(--line);margin-top:16px;padding-top:14px}
.split .side table{font-size:12px}.split>.col>.block:first-child h3,.split>.col>h3:first-child{margin-top:0}
@media (max-width:900px){.split{grid-template-columns:minmax(0,1fr)}.split .side{border-left:0;padding-left:0;border-top:1px solid var(--line);padding-top:14px}}
.cov ul{list-style:none;padding-left:2px;margin:4px 0 8px}.cov li{margin:4px 0}
.pair{display:flex;flex-wrap:wrap;gap:12px;margin-top:4px}figure{margin:0;max-width:100%}figure img{display:block;max-width:100%;height:auto;background:#fff;border:1px solid var(--line);border-radius:0;image-rendering:pixelated}figcaption{font-size:12px;color:var(--muted)}
label.opt{cursor:pointer}button.usedef{font:inherit;font-weight:600;color:inherit;cursor:pointer}button.usedef:hover{background:var(--accent);border-color:var(--accent);color:var(--on)}label.opt input{margin:0 6px 0 0;accent-color:var(--accent)}label.opt:has(input:checked){background:var(--accent);border-color:var(--accent);color:var(--on)}
input.free{font:13px system-ui,sans-serif;padding:4px 10px;border:1px solid var(--line2);border-radius:0;background:var(--card);color:var(--fg);min-width:0;max-width:100%;width:260px}input.free:focus{outline:2px solid var(--accent-soft);border-color:var(--accent)}


#answerbar{position:sticky;bottom:12px;z-index:5;background:var(--card);border:1px solid var(--line);border-radius:0;padding:10px 12px 10px 18px;margin:16px 0;display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;box-shadow:0 8px 24px rgba(16,24,40,.12),0 2px 6px rgba(16,24,40,.06)}
#answerbar .count{font-weight:600;margin-right:auto}#answerbar .msg{flex-basis:100%;font-size:13px}#answerbar .msg:empty{display:none}#answerbar .msg.err{color:var(--miss)}#answerbar .msg.ok{color:var(--ok)}
#answerbar button{font:500 13px system-ui,sans-serif;padding:7px 14px;border-radius:0;border:1px solid var(--line2);background:var(--card);color:var(--fg);cursor:pointer}#answerbar button:hover:not(:disabled){background:var(--code)}
#answerbar button.primary{background:var(--accent);border-color:var(--accent);color:var(--on);font:600 14px system-ui,sans-serif;padding:9px 22px;margin-left:4px}#answerbar button.primary:hover:not(:disabled){filter:brightness(1.08);background:var(--accent)}#answerbar button:disabled{opacity:.45;cursor:default}
header.top{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 12px}
#navbar{position:sticky;top:0;z-index:6;background:var(--navbg);backdrop-filter:saturate(1.4) blur(8px);-webkit-backdrop-filter:saturate(1.4) blur(8px);display:flex;flex-wrap:wrap;align-items:center;gap:0 20px;margin:10px -24px 0;padding:0 24px;border-bottom:1px solid var(--line)}
#navbar nav.toc{margin:0;padding:0}#navbar nav.toc a{padding:11px 10px;border-radius:0;border-bottom:2px solid transparent;margin-bottom:-1px}#navbar nav.toc a:hover{background:none;color:var(--fg)}#navbar nav.toc a.active{color:var(--fg);border-bottom-color:var(--accent)}section,.howto{scroll-margin-top:56px}
@media (max-width:700px){body{padding:14px 12px}#navbar{margin:8px -12px 0;padding:0 12px}#navbar nav.toc{flex-wrap:nowrap;overflow-x:auto;white-space:nowrap;max-width:100%;padding:0;scrollbar-width:none}#navbar nav.toc a{padding:8px 10px}nav.tabs .muted{display:none}nav.tabs button{padding:8px 10px}body>section,body>.howto{scroll-margin-top:88px}}
nav.tabs{display:flex;gap:4px}nav.tabs[hidden]{display:none}
nav.tabs button{font:600 14px -apple-system,"Segoe UI",system-ui,sans-serif;padding:10px 12px;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;background:none;color:var(--muted);cursor:pointer}nav.tabs button:hover{color:var(--fg)}
nav.tabs button .muted{font-weight:400}
nav.tabs button[aria-selected="true"]{color:var(--fg);border-bottom-color:var(--accent)}nav.tabs .n{display:inline-block;min-width:20px;padding:0 7px;margin-left:2px;border-radius:0;background:var(--accent);color:var(--on);font-size:11.5px;line-height:18px;text-align:center}
body[data-tab="answer"]>section:not(#questions),body[data-tab="answer"] nav.toc{display:none}body[data-tab="ref"]>section#questions{display:none}
.lead{font-size:14px;margin:0 0 14px;padding:10px 14px;background:var(--accent-soft);border-radius:0;color:var(--fg2)}
@media (max-width:600px){dl.legend{grid-template-columns:minmax(0,1fr)}section{padding:14px}th,td{padding:4px 6px}.swatches{grid-template-columns:repeat(auto-fill,minmax(130px,1fr))}table.bars td.vis{width:40%}}
`;

// Scroll-spy: the menu link of the section in view is marked active (underlined like the tabs). The section in view
// is the last visible one whose top has passed under the sticky bar; at the bottom of the page, the last one. On a
// narrow screen the menu scrolls sideways to keep the active link in sight.
const NAV_JS = `(function(){var nav=document.getElementById('navbar');if(!nav)return;var toc=nav.querySelector('nav.toc');if(!toc)return;
var links=[].slice.call(toc.querySelectorAll('a[href^="#"]'));
function target(a){return document.getElementById(a.getAttribute('href').slice(1));}
function shown(a){var s=target(a);return !!s&&s.getClientRects().length>0;}
function spy(){var vis=links.filter(shown);if(!vis.length)return;var off=nav.getBoundingClientRect().height+16,cur=vis[0];
vis.forEach(function(a){if(target(a).getBoundingClientRect().top-off<=0)cur=a;});
if(window.innerHeight+window.scrollY>=document.documentElement.scrollHeight-2)cur=vis[vis.length-1];
links.forEach(function(a){var on=a===cur;a.classList.toggle('active',on);if(on)a.setAttribute('aria-current','location');else a.removeAttribute('aria-current');});
if(toc.scrollWidth>toc.clientWidth&&(cur.offsetLeft<toc.scrollLeft||cur.offsetLeft+cur.offsetWidth>toc.scrollLeft+toc.clientWidth))toc.scrollLeft=cur.offsetLeft-16;}
var raf=0;window.addEventListener('scroll',function(){if(!raf)raf=requestAnimationFrame(function(){raf=0;spy();});},{passive:true});
window.addEventListener('resize',spy);document.addEventListener('click',function(){setTimeout(spy,0);});spy();})();`;

// The answer form (R88): every open question card carries radio buttons (options) or a text box (free answer). The
// sticky bar counts the answers and submits them to the answer server (core/answer.mjs): POST { answers } to
// ./answers, which merges them into the rules file. Opened as a file the page is locked (page-lock.mjs): nothing on it
// saves. Choices survive a reload (localStorage).
// Tabs: "To answer" shows the questions only, "Reference" the other sections (the components section cmp.mjs adds
// too). Without script the tab bar stays hidden and every section shows.
const ANSWER_JS = `(function(){
var ctx={};try{ctx=JSON.parse(document.getElementById('vd-answer-ctx').textContent)||{};}catch(e){}
var bar=document.getElementById('answerbar');if(!bar)return;
var tabs=document.getElementById('tabs');
function tab(t){document.body.dataset.tab=t;if(tabs)[].forEach.call(tabs.querySelectorAll('button'),function(b){b.setAttribute('aria-selected',String(b.dataset.tab===t));});}
function tabOf(el){var s=el&&el.closest&&el.closest('body>section');return !s?null:s.id==='questions'?'answer':'ref';}
if(tabs){tabs.hidden=false;tabs.addEventListener('click',function(e){var b=e.target.closest('button[data-tab]');if(b){tab(b.dataset.tab);window.scrollTo(0,0);}});
var goto=function(id){var el=id&&document.getElementById(id);var t=tabOf(el);if(t){tab(t);el.scrollIntoView();}};
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href^="#"]');if(!a)return;var id=a.getAttribute('href').slice(1);if(tabOf(document.getElementById(id))){e.preventDefault();goto(id);history.replaceState(null,'','#'+id);}});
tab('answer');if(location.hash)goto(decodeURIComponent(location.hash.slice(1)));}
var cards=[].slice.call(document.querySelectorAll('#questions .q[data-key]'));
var $=function(s){return bar.querySelector(s);};
var count=$('.count'),msg=$('.msg'),submit=$('.submit');
var LS='vd-answers:'+(ctx.rulesPath||location.pathname);
function read(c){var r=c.querySelector('input[type=radio]:checked');if(r)return JSON.parse(r.value);var t=c.querySelector('input.free');if(t&&t.value.trim())return t.value.trim();return undefined;}
function put(c,v){var rs=c.querySelectorAll('input[type=radio]');for(var i=0;i<rs.length;i++)rs[i].checked=v!==undefined&&rs[i].value===JSON.stringify(v);var t=c.querySelector('input.free');if(t)t.value=v===undefined?'':String(v);}
function collect(){var a={};cards.forEach(function(c){var v=read(c);if(v!==undefined)a[c.dataset.key]=v;});return a;}
function say(t,k){msg.textContent=t;msg.className='msg'+(k?' '+k:'');}
function update(){var a=collect(),n=Object.keys(a).length;count.textContent=n+' of '+cards.length+' open questions answered';cards.forEach(function(c){c.classList.toggle('done',read(c)!==undefined);});if(/^https?:$/.test(location.protocol))submit.disabled=!n;submit.textContent=n?'Submit '+n+' answer'+(n===1?'':'s'):'Submit answers';try{localStorage.setItem(LS,JSON.stringify(a));}catch(e){}}
try{var saved=JSON.parse(localStorage.getItem(LS)||'{}');cards.forEach(function(c){if(saved[c.dataset.key]!==undefined)put(c,saved[c.dataset.key]);});}catch(e){}
document.getElementById('questions').addEventListener('input',update);
document.getElementById('questions').addEventListener('change',update);
document.getElementById('questions').addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('.usedef');if(!b)return;var c=b.closest('.q[data-key]'),t=c&&c.querySelector('input.free');if(!t)return;t.value=String(JSON.parse(c.dataset.default));update();t.focus();});
$('.useall').onclick=function(){var n=0;cards.forEach(function(c){if(read(c)===undefined){put(c,JSON.parse(c.dataset.default));n++;}});update();say(n?n+' unanswered question'+(n===1?'':'s')+' now hold'+(n===1?'s':'')+' the default (the value kept). Change any you disagree with, then submit.':'Every question already has an answer.');};
$('.clear').onclick=function(){cards.forEach(function(c){put(c,undefined);});update();say('');};
submit.onclick=function(){var a=collect();submit.disabled=true;say('Saving…');
fetch('answers',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({answers:a})}).then(function(r){return r.json().then(function(j){return{ok:r.ok,j:j};});}).then(function(x){
if(x.ok){say('Saved '+x.j.saved+' answer(s) into '+x.j.path+' ('+x.j.total+' answers in the file; backup: '+x.j.backup+'). Re-run ds.mjs to apply them.','ok');try{localStorage.removeItem(LS);}catch(e){}}
else say('Not saved: '+x.j.error,'err');}).catch(function(e){say('The answer server did not reply ('+e.message+'). Nothing was saved: start it again (node core/answer.mjs --project <vd-project.json>) and submit again; your choices are kept.','err');}).then(function(){submit.disabled=false;});};
update();
})();`;

function answerBar(questions, answer) {
  if (!questions.some(isOpen)) return '';
  const ctx = { rulesPath: (answer && answer.rulesPath) || null, rules: (answer && answer.rules) || { version: 1, answers: {} } };
  return `<div id="answerbar"><span class="count"></span>` +
    `<button type="button" class="useall" title="Each unanswered question gets its default answer: the value stays as it is in the source">Use defaults for the rest</button>` +
    `<button type="button" class="clear" title="Remove every answer picked on this page">Clear all</button>` +
    `<button type="button" class="submit primary">Submit answers</button><div class="msg"></div></div>\n` +
    `<script type="application/json" id="vd-answer-ctx">${JSON.stringify(ctx).replace(/</g, '\\u003c')}</script>\n<script>${ANSWER_JS}
${NAV_JS}</script>` +
    fileLock('node core/answer.mjs --project <vd-project.json>', '#answerbar button,#questions input');
}

export function renderDsReport({ tokens = {}, entries = [], questions = [], coverage = null, counts = null, samples = {}, crops = [], title = 'Design system proposal', generated = '', answer = null, hubPending = [], hubThemes = [] } = {}) {
  const ix = { ...indexTokens(tokens), open: openSet(entries) };
  const toc = [['questions', 'Questions'], ['colours', 'Colours'], ['spacing', 'Spacing'], ['radius', 'Radius'], ['type', 'Type'], ['shadows', 'Shadows'], ['changes', 'Changes'], ['coverage', 'Coverage']]
    .map(([id, l]) => `<a href="#${id}">${l}</a>`).join('');
  // the tabs only matter while something is to answer (they come with the answer bar and its script)
  const nOpen = questions.filter(isOpen).length;
  const tabs = nOpen ? `<nav id="tabs" class="tabs" role="tablist" hidden><button type="button" role="tab" data-tab="answer">To answer <span class="n">${nOpen}</span></button>` +
    '<button type="button" role="tab" data-tab="ref">Reference <span class="muted small">tokens, changes, coverage</span></button></nav>' : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${BRAND_HEAD}<title>Design system</title>
${fontLinks(ix)}
<style>${CSS}</style></head><body>
<header class="top">${brandTitle(esc(title))}<span class="muted small">${esc(generated)}</span></header>
<p class="verdict">${esc(dsVerdict({ tokens, entries, questions, coverage }))}</p>
<div id="navbar">${tabs}<nav class="toc">${toc}</nav></div>
${HOWTO}
${renderQuestions(questions)}
${renderColours(ix)}
${renderSpacing(ix)}
${renderRadius(ix)}
${renderType(ix, samples || {})}
${renderShadows(ix)}
${renderChanges(entries, counts, crops, hubPending, hubThemes)}
${renderCoverage(coverage)}
${BRAND_FOOT}
${answerBar(questions, answer) || `<script>${NAV_JS}</script>`}
</body></html>
`;
}

// ---------------- samples ----------------

export function typeSamples({ inv, tokens, map, screens = [] }) {
  const ix = indexTokens(tokens || {});
  const nodes = new Map();
  for (const { screen, spec } of screens) {
    const sid = String(screen.id ?? screen.name);
    const walk = (n) => { if (!n) return; nodes.set(`${sid}|${n.id}`, n); (n.kids || []).forEach(walk); };
    walk(spec);
  }
  const counts = new Map(); // path -> Map(text -> n)
  for (const u of (inv && inv.uses) || []) {
    if (u.cat !== 'type') continue;
    const path = map && map[useKey(u)];
    const t = path && ix.byPath.get(path);
    const p = t && ix.resolve(t);
    if (!p) continue;
    const n = nodes.get(`${u.screen}|${u.node}`);
    if (!n || !Array.isArray(n.runs)) continue;
    const run = u.run !== undefined && n.runs[u.run] ? n.runs[u.run].t : n.runs.map((r) => r.t || '').join('');
    const text = String(run || '').replace(/\s+/g, ' ').trim();
    if (!text || text.length > 60) continue;
    const m = counts.get(p.path) || new Map();
    m.set(text, (m.get(text) || 0) + 1);
    counts.set(p.path, m);
  }
  const out = {};
  for (const path of [...counts.keys()].sort(cmpStr)) {
    out[path] = [...counts.get(path)].sort((a, b) => (b[0].length >= 2) - (a[0].length >= 2) || b[1] - a[1] || b[0].length - a[0].length || cmpStr(a[0], b[0]))[0][0];
  }
  return out;
}
