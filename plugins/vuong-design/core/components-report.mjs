// components.html (plan 3b Task 4): a local preview of every component with all its variants and states, so the user
// reviews the state rules and the declarations before anything goes to Figma. No Figma call, no browser at build time:
// each cell is an <iframe srcdoc> holding the norm proxy page of one subtree (proxy.mjs buildProxyHtml, the renderer
// every other check uses; no second renderer). Pure and deterministic: the same inputs give the same bytes except the
// `generated` string. English, every number with its unit (report convention).
//
// stateSpec(root, patch) -> a copy of a component template (SNode) with a proposed state's patch (states.mjs) applied,
//   as the preview draws it:
//   overlay        paint.bgImage = a flat gradient of the colour at that opacity, above any image the root has
//   contentOpacity each kid's paint.opacity multiplied by it
//   fillOpacity    the root fill's alpha multiplied by it;  strokeOpacity: each border colour's alpha multiplied by it
//   ring           an outer box-shadow 0 0 0 <width> px in the colour (before any shadow the root has)
//   stroke         a solid border of <width> px in the colour on all four sides
//   spinner        each replaced text becomes a frame of the text's box (so the size does not change) with a vector
//                  spinner (spinnerSvg: faint ring + quarter arc) of <size> px centred in it
//
// renderComponents({ cmps, states, specs, screens, fontMap, draft?, rulesDraft?, title?, generated? }) -> HTML
//  - cmps: findComponents() result; states: componentStates() result; specs: { [screen]: spec-norm root };
//    screens: { [screen]: { svgDefs, fontCss } } (ir.json); fontMap: font-map.mjs map (proxy fonts);
//    draft: componentsDraft() (vd-components.draft.json); rulesDraft: statesDraft() (the `states` section).
//  - Order: a sticky header (counts as pills, a pill with cells filters them; the button to the states form; the
//    verdict; links to the components grouped by kind); the review box and the states form (the decision, so near the
//    top); how to read; the component cards grouped by kind, kinds with a state table first and "other" last, side by
//    side (name, kind, one meta line, the states line when the kind has a state table; cells: the HTML variants, then
//    the proposed states, then the missing states with their reasons; a card is as wide as its cells); bare proposals
//    (first occurrence drawn, the `keep` line to copy), skipped groups, warnings and the drafts as panels at the end.
//  - Each cell's page background is the nearest fill above the template in its screen (white when none), so a white
//    chip on a coloured card is visible.
//
// componentsSummary({ cmps, states, href }) -> a small <section id="components"> for design-system.html: counts and
// a link to components.html.
import { buildProxyHtml } from './proxy.mjs';
import { parseColor, toHex } from './color.mjs';
import { fileLock } from './page-lock.mjs';
import { PAGE_TOKENS } from './page-tokens.mjs';
import { BRAND_HEAD, BRAND_FOOT, BRAND_CSS, brandTitle } from './brand.mjs';

const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = (v) => Math.round(v * 100) / 100;
const r3 = (v) => Math.round(v * 1000) / 1000;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clone = (x) => JSON.parse(JSON.stringify(x));
const PAD = 8;

// ---- state patches -------------------------------------------------------------------------------------------------

const rgba = (css, k) => {
  const c = parseColor(css);
  if (c.unparsed !== undefined) return css;
  return `rgba(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)}, ${r3((c.a ?? 1) * k)})`;
};
const hexA = (hex, a) => rgba(hex, a);
const findNode = (n, id) => { if (n.id === id) return n; for (const k of n.kids || []) { const x = findNode(k, id); if (x) return x; } return null; };

// spinner: a faint full ring and a quarter arc, stroke 2.5 on a 24 grid, round caps
export const spinnerSvg = (color) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="9.5" stroke="${color}" stroke-opacity="0.25" stroke-width="2.5"/><path d="M12 2.5a9.5 9.5 0 0 1 9.5 9.5" stroke="${color}" stroke-width="2.5" stroke-linecap="round"/></svg>`;

export function stateSpec(root, patch) {
  const n = clone(root);
  const p = (n.paint = { ...(n.paint || {}) });
  const P = patch || {};
  if (P.overlay) {
    const g = `linear-gradient(${hexA(P.overlay.color, P.overlay.opacity)}, ${hexA(P.overlay.color, P.overlay.opacity)})`;
    p.bgImage = p.bgImage && p.bgImage !== 'none' ? `${g}, ${p.bgImage}` : g;
  }
  if (P.contentOpacity != null) for (const k of n.kids || []) k.paint = { ...(k.paint || {}), opacity: r3(((k.paint && k.paint.opacity) ?? 1) * P.contentOpacity) };
  if (P.fillOpacity != null && p.bg) p.bg = rgba(p.bg, P.fillOpacity);
  if (P.strokeOpacity != null && Array.isArray(p.border)) p.border = p.border.map((b) => (b ? { ...b, color: rgba(b.color, P.strokeOpacity) } : b));
  if (P.ring) p.shadow = [`0 0 0 ${P.ring.width}px ${P.ring.color}`, ...(p.shadow && p.shadow !== 'none' ? [p.shadow] : [])].join(', ');
  if (P.stroke) p.border = [0, 1, 2, 3].map(() => ({ w: P.stroke.width, style: 'solid', color: P.stroke.color }));
  if (P.spinner) {
    for (const path of P.spinner.replace) {
      const id = path === '' ? n.id : `${n.id}.${path}`;
      const t = findNode(n, id);
      if (!t) continue;
      const s = P.spinner.size;
      // a vector icon (not a bordered frame: the proxy draws borders as inset shadows, uneven on a 13 px circle)
      const spin = { id: `${id}.spin`, t: 'V', w: s, h: s, sz: ['FIXED', 'FIXED'], abs: { x: r2((t.w - s) / 2), y: r2((t.h - s) / 2), c: 'L' },
        icon: { svg: spinnerSvg(P.spinner.color) } };
      for (const k of Object.keys(t)) if (!['id', 'w', 'h', 'sz'].includes(k)) delete t[k];
      Object.assign(t, { t: 'F', sz: ['FIXED', 'FIXED'], kids: [spin] });
    }
  }
  if (!Object.keys(p).length) delete n.paint;
  return n;
}

// ---- cells ---------------------------------------------------------------------------------------------------------

function pathTo(n, id, chain = []) {
  if (n.id === id) return [...chain, n];
  for (const k of n.kids || []) { const r = pathTo(k, id, [...chain, n]); if (r) return r; }
  return null;
}
function backdrop(spec, id) {
  const chain = pathTo(spec, id) || [];
  for (const x of chain.slice(0, -1).reverse()) {
    const bg = x.paint && x.paint.bg;
    if (bg && bg !== 'transparent') { const c = parseColor(bg); if (c.unparsed === undefined && (c.a ?? 1) >= 1) return toHex(c); }
  }
  return '#ffffff';
}
function refsOf(n, out = new Set()) { if (n.icon && n.icon.ref) out.add(n.icon.ref); for (const k of n.kids || []) refsOf(k, out); return out; }

function cellPage(sub, ctx, screenId, bg) {
  const sc = (ctx.screens && ctx.screens[screenId]) || {};
  const defs = {};
  for (const r of [...refsOf(sub)].sort(cmpStr)) if (sc.svgDefs && sc.svgDefs[r]) defs[r] = sc.svgDefs[r];
  const fc = sc.fontCss || {};
  const html = buildProxyHtml(sub, defs, ctx.fontMap, { fontLinks: fc.links || [], fontFaces: fc.faces || [] });
  return html.replace('</style></head>', `\nbody{padding:${PAD}px;background:${bg}}html{overflow:hidden}</style></head>`);
}
function cell(ctx, { spec, screen, root, label, tag, note, state, low }) {
  const sub = clone(root);
  delete sub.abs;
  if (spec.model) sub.model = spec.model;
  const bg = backdrop(spec, root.id);
  const page = cellPage(sub, ctx, screen, bg);
  const w = Math.ceil(root.w) + 2 * PAD, h = Math.ceil(root.h) + 2 * PAD;
  return `<figure class="cell${low ? ' low' : ''}" data-tag="${tag}"${state ? ` data-state="${esc(state)}"` : ''}${low ? ' data-low="1"' : ''}><div class="frame"><iframe title="${esc(label)}" width="${w}" height="${h}" loading="lazy" srcdoc="${esc(page)}"></iframe></div>` +
    `<figcaption><span class="tag ${tag}">${tag}</span> ${esc(label)}${note ? `<br><span class="muted">${esc(note)}</span>` : ''}</figcaption></figure>`;
}
const propsLabel = (props) => Object.keys(props || {}).length ? Object.entries(props).map(([k, v]) => `${k}=${v}`).join(', ') : 'default';
const RULE_TEXT = {
  pressed: (p) => `overlay ${p.overlay.color} at ${r2(p.overlay.opacity * 100)} %`,
  disabled: (p) => [p.contentOpacity != null && `content at ${r2(p.contentOpacity * 100)} %`, p.fillOpacity != null && `fill at ${r2(p.fillOpacity * 100)} %`, p.strokeOpacity != null && `stroke at ${r2(p.strokeOpacity * 100)} %`].filter(Boolean).join(', '),
  focus: (p) => `ring ${p.ring.width} px ${p.ring.color} (${p.ring.token})`,
  error: (p) => `stroke ${p.stroke.width} px ${p.stroke.color} (${p.stroke.token})`,
  loading: (p) => `spinner ${p.spinner.size} px ${p.spinner.color} replaces ${plural(p.spinner.replace.length, 'label')}`,
};

function componentSection(c, st, ctx) {
  const at = (ref) => { const spec = ctx.specs[ref.screen]; const root = spec && findNode(spec, ref.node); return root ? { spec, root, screen: ref.screen } : null; };
  const cells = [];
  const stateOf = new Map();
  for (const s of (st && st.states) || []) for (const i of s.variants || []) stateOf.set(i, [...(stateOf.get(i) || []), s.state]);
  const extraOf = new Map();
  for (const e of (st && st.extra) || []) for (const i of e.variants) extraOf.set(i, [...(extraOf.get(i) || []), e.state]);
  c.variants.forEach((v, i) => {
    const t = at(v.template);
    const note = [`${plural(v.nodes.length, 'use')}`, stateOf.has(i) ? `state: ${stateOf.get(i).join(', ')}` : '', extraOf.has(i) ? `extra state: ${extraOf.get(i).join(', ')}` : ''].filter(Boolean).join(' · ');
    if (!t) { cells.push(`<figure class="cell"><figcaption><span class="tag missing">not found</span> ${esc(propsLabel(v.props))}: template ${esc(v.template.screen)} ${esc(v.template.node)}</figcaption></figure>`); return; }
    cells.push(cell(ctx, { ...t, label: propsLabel(v.props), tag: 'html', note }));
  });
  for (const p of (st && st.proposed) || []) {
    const t = at(c.variants[p.base].template);
    if (!t) continue;
    cells.push(cell(ctx, { spec: t.spec, screen: t.screen, root: stateSpec(t.root, p.patch), label: propsLabel(p.props), tag: 'proposed', state: p.state, low: !!(p.contrast && p.contrast.ok === false), note: `rule ${p.state}: ${RULE_TEXT[p.state] ? RULE_TEXT[p.state](p.patch) : ''}${contrastText(p.contrast)}` }));
  }
  for (const s of ((st && st.states) || []).filter((x) => x.source === 'missing')) {
    cells.push(`<figure class="cell empty" data-tag="missing"><div class="frame none">no drawing</div><figcaption><span class="tag missing">missing</span> state=${esc(s.state)}<br><span class="muted">${esc(s.reason)}</span></figcaption></figure>`);
  }
  const states = (st && st.states) || [];
  const stateLine = states.length ? `<p class="meta">States: ${states.map((s) => `${esc(s.state)} <span class="tag ${s.source}">${s.source}</span>`).join(' ')}</p>` : '';
  const props = c.props.map((p) => `<code>${esc(p.name)}</code> ${esc(p.type)}${p.type === 'TEXT' ? ` (default "${esc(p.default)}")` : p.type === 'BOOLEAN' ? ` (default ${p.default})` : ''}`).join(', ');
  const meta = [`${plural(c.count, 'use')} on ${esc(c.screens.join(', '))}`, plural(c.variants.length, 'variant'), c.axes.length && `axes: ${esc(c.axes.join(', '))}`, props && `properties: ${props}`, c.icons && `icons to swap: ${esc(c.icons.join(', '))}`].filter(Boolean).join(' · ');
  return `<section class="cmp" id="c-${esc(c.name)}"><h2>${esc(c.name)} <span class="kind" title="found by ${esc(c.reason)}">${esc(c.kind)}</span></h2>
<p class="meta">${meta}</p>
${stateLine}${detachedLine(c)}<div class="cells">${cells.join('\n')}</div></section>`;
}

function proposalsSection(cmps, ctx) {
  const list = cmps.proposed || [];
  if (!list.length) return '';
  const rows = list.map((p) => {
    const ref = p.nodes[0];
    const spec = ctx.specs[ref.screen];
    const root = spec && findNode(spec, ref.node);
    const keep = `"keep": { ${JSON.stringify(p.key)}: "<name>" }`;
    return `<div class="prop">${root ? cell(ctx, { spec, screen: ref.screen, root, label: p.key, tag: 'proposal' }) : ''}<p class="small">${plural(p.count, 'use')} on ${esc(p.screens.join(', '))}. To make it a component, add to vd-components.json:</p><pre>${esc(keep)}</pre></div>`;
  });
  return `<details id="proposals" class="grp" open><summary>Bare proposals <span class="muted">· ${plural(list.length, 'group')}, built as layers until kept</span></summary><div class="body cells">${rows.join('\n')}</div></details>`;
}
// Task 5: contrast of a proposed state; occurrences that do not rebuild from the component (built as layers)
const contrastText = (x) => (!x ? '' : x.exempt ? '; contrast: exempt (disabled)' : `; contrast ${x.what} ${x.ratio}:1 (WCAG ${x.required}${x.ok ? ', ok' : ', below'}${x.base != null ? `; ${x.base}:1 without the overlay` : ''})`);
const detachedLine = (c) => (!c.detached || !c.detached.length ? '' : `<p class="meta">Built as layers (${plural(c.detached.length, 'use')} that the component cannot rebuild): ${c.detached.map((d) => `${esc(d.screen)} ${esc(d.node)}: ${esc(d.reason)}`).join('; ')}.</p>
`);

function skippedSection(cmps) {
  const list = cmps.skipped || [];
  if (!list.length) return '';
  const why = { shapes: 'several structures, no shapes choice (layers)', nested: 'always inside another component with the same count', user: 'dropped in vd-components.json', structure: 'does not fit its variant template (layers)', detached: 'no use rebuilds from the component (layers)' };
  const rows = list.map((s) => `<tr><td><code>${esc(s.key)}</code></td><td class="v">${plural(s.count, 'use')}</td><td>${esc(why[s.reason] || s.reason)}${s.sizes ? ` (shapes of ${s.sizes.map((x) => plural(x, 'use')).join(', ')})` : ''}</td></tr>`);
  return `<details id="skipped" class="grp"><summary>Not components <span class="muted">· ${plural(list.length, 'group')} built as layers</span></summary><div class="body wrap"><table><thead><tr><th>Group</th><th>Uses</th><th>Why</th></tr></thead><tbody>${rows.join('')}</tbody></table></div></details>`;
}

export function componentsVerdict({ cmps, states }) {
  const cs = (cmps && cmps.components) || [];
  const by = {};
  for (const c of cs) by[c.kind] = (by[c.kind] || 0) + 1;
  const ss = ((states && states.components) || []).flatMap((c) => c.states);
  const n = (src) => ss.filter((s) => s.source === src).length;
  return `${plural(cs.length, 'component')} (${Object.keys(by).sort(cmpStr).map((k) => `${k} ${by[k]}`).join(', ') || 'none'}), ` +
    `${plural(cs.reduce((x, c) => x + c.variants.length, 0), 'variant')} from the HTML; states: ${n('html')} from the HTML, ${n('proposed')} proposed by rules ` +
    `(${states && states.approved ? 'rules approved: they go to Figma' : 'rules not approved: nothing proposed goes to Figma'}), ${n('missing')} missing; ` +
    `${plural(((cmps && cmps.proposed) || []).length, 'bare proposal')}.`;
}

const CSS = `${PAGE_TOKENS}
${BRAND_CSS}
*{box-sizing:border-box}
body{margin:0 auto;max-width:1240px;padding:0 24px 24px;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,"Segoe UI",system-ui,Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
h1{font-size:20px;font-weight:700;letter-spacing:-.01em;margin:0}h2{font-size:16px;font-weight:650;letter-spacing:-.01em;margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
a{color:var(--accent)}.muted{color:var(--muted)}.small{font-size:12px}.low{color:var(--fail)}
code,pre{font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--code)}code{padding:1px 5px;overflow-wrap:anywhere}pre{padding:8px 10px;overflow-x:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0}
.top{position:sticky;top:0;z-index:6;background:var(--bg);margin:0 -24px;padding:12px 24px 10px;border-bottom:1px solid var(--line)}.top .muted{margin:2px 0 8px}
section.cmp,.panel,details.grp,.kgroup{scroll-margin-top:calc(var(--head,220px) + 12px)}
.stats{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.stats-label{font-size:12px;font-weight:600;color:var(--muted);margin-right:2px}
.stat{font-size:13px;color:var(--fg2);background:var(--card);border:1px solid var(--line);padding:4px 12px}.stat b{font-size:14px;color:var(--fg);margin-right:2px}
.stat.ok{background:var(--pass-soft);border-color:transparent}.stat.ok b{color:var(--pass)}.stat.bad{background:var(--fail-soft);border-color:transparent}.stat.bad b{color:var(--fail)}.stat.warn{background:var(--warn-soft);border-color:transparent}.stat.warn b{color:var(--warn)}
button.stat{font:inherit;font-size:13px;cursor:pointer}button.stat:hover{border-color:currentColor}button.stat[aria-pressed="true"]{outline:2px solid currentColor;outline-offset:1px}button.stat[aria-pressed="true"]::after{content:" · Show all ✕";font-weight:600}
.review{margin-left:auto;font-size:13px;font-weight:600;padding:6px 16px;border:1px solid var(--accent);background:var(--accent);color:var(--on);text-decoration:none}.review:hover{filter:brightness(1.08)}
.review.done{background:var(--card);color:var(--accent)}.review.none{background:none;border-color:var(--line2);color:var(--muted);font-weight:500}
.verdict{font-size:12.5px;color:var(--muted);margin:8px 0 0}.toc{display:flex;flex-wrap:wrap;gap:6px 14px;margin:8px 0 0}.toc-k{display:inline-flex;flex-wrap:wrap;gap:4px;align-items:center}.toc a.k{font-weight:600;color:var(--fg);background:var(--code);border-color:transparent}.toc a{font-size:12px;padding:2px 10px;border:1px solid var(--line);background:var(--card);color:var(--fg2);text-decoration:none}.toc a:hover{border-color:var(--accent);color:var(--accent)}
.panel{background:var(--card);border:1px solid var(--line);padding:14px 18px;margin:16px 0;box-shadow:var(--shadow)}.panel>p{margin:8px 0}
.decide{border-top:3px solid var(--warn)}.decide.quiet{border-top-color:var(--line2)}
table{border-collapse:collapse;width:100%;font-size:13px}th,td{text-align:left;border-bottom:1px solid var(--line);padding:7px 10px;vertical-align:top}th{font-size:12px;font-weight:600;color:var(--muted);background:var(--code);border-bottom-color:var(--line2)}
.wrap{overflow-x:auto}td code{white-space:nowrap}.states-form td.st-what{min-width:180px;max-width:360px}
button.rv{font:inherit;font-size:12px;font-weight:600;padding:3px 10px;cursor:pointer;border:1px solid var(--line2);background:var(--card);color:var(--fg2)}button.rv:hover{border-color:var(--accent);color:var(--accent)}
#rv-msg:empty{display:none}
.states-form label{display:inline-flex;align-items:center;gap:6px;margin:2px 14px 2px 0;font-size:13px}.states-form label input[type=checkbox]{margin:0;accent-color:var(--accent)}
.states-form input[type=text]{font:inherit;font-size:13px;padding:4px 8px;border:1px solid var(--line2);background:var(--card);color:var(--fg)}.states-form input.num{width:64px}.states-form input.tok{width:200px}
.states-form input[type=text]:focus{outline:2px solid var(--accent-soft);border-color:var(--accent)}
.actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:14px 0 2px}#st-msg{font-size:13px}
.btn{font:inherit;font-size:13px;font-weight:600;padding:7px 16px;cursor:pointer;border:1px solid var(--line2);background:var(--card);color:var(--fg)}.btn:hover{border-color:var(--muted)}.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--on)}
details>summary{cursor:pointer;list-style:none}details>summary::-webkit-details-marker{display:none}
details>summary::before{content:"";display:inline-block;width:6px;height:6px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(-45deg);margin:0 10px 2px 2px;transition:transform .15s}details[open]>summary::before{transform:rotate(45deg)}
details.rules{margin-top:10px}details.rules>summary{font-size:13px;color:var(--fg2)}
.kgroup{margin:22px 0}.khead{font-size:15px;padding-bottom:6px;border-bottom:2px solid var(--fg)}.khead .muted{font-weight:400;font-size:13px}.cmps{display:flex;flex-wrap:wrap;gap:14px;align-items:flex-start;margin:12px 0}
section.cmp{flex:0 1 auto;max-width:100%;min-width:240px;background:var(--card);border:1px solid var(--line);padding:12px 14px;box-shadow:var(--shadow)}section.cmp .meta{max-width:560px}
section.cmp h2 .kind{font-size:11px;font-weight:600;padding:1px 8px;background:var(--code);color:var(--fg2)}
.meta{font-size:12px;color:var(--muted);margin:4px 0 0}.meta+.cells,.meta+.meta{margin-top:4px}.cells{margin-top:10px}
.cells{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}.cell{margin:0;max-width:100%;min-width:0}
.frame{border:1px solid var(--line);overflow:auto;max-width:100%;width:fit-content}.frame iframe{display:block;border:0}
.frame.none{width:120px;height:60px;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:12px;background:repeating-linear-gradient(45deg,var(--code) 0 6px,var(--card) 6px 12px)}
figcaption{font-size:12px;color:var(--fg2);margin-top:4px;max-width:260px;overflow-wrap:anywhere}figcaption .muted{font-size:11.5px}
.tag{display:inline-block;font-size:11px;font-weight:600;padding:0 6px;color:var(--on);background:var(--muted)}.tag.html{background:var(--pass)}.tag.proposed,.tag.proposal{background:var(--warn)}.tag.missing{background:var(--fail)}
figure.cell.low .frame{outline:3px solid var(--fail);outline-offset:2px}figure.cell.low figcaption{color:var(--fail)}
details.grp{background:var(--card);border:1px solid var(--line);margin:12px 0;box-shadow:var(--shadow)}details.grp>summary{padding:10px 14px;background:var(--code);font-weight:600;font-size:14px}details.grp>summary .muted{font-weight:400;font-size:13px}
details.grp[open]>summary{border-bottom:1px solid var(--line)}details.grp>.body{padding:10px 14px}details.grp>.body>details{margin:6px 0}details.grp ul{margin:0;padding-left:18px}
.prop{min-width:0;max-width:100%}.prop p{font-size:12px;margin:6px 0 0}
.howto{background:var(--card);border:1px solid var(--line);padding:10px 16px;margin:16px 0 0;box-shadow:var(--shadow)}.howto>summary{font-size:14px;font-weight:600}
.howto dl{display:grid;grid-template-columns:max-content 1fr;gap:8px 14px;align-items:baseline;margin:12px 0 8px;font-size:13px}.howto dt{margin:0}.howto dt .tag{min-width:76px;text-align:center}.howto dd{margin:0;color:var(--fg2)}
.tag.lowkey{background:var(--card);color:var(--fail);box-shadow:inset 0 0 0 2px var(--fail)}
.howto .notes{margin:0 0 6px;padding:10px 0 0 18px;border-top:1px solid var(--line);font-size:12.5px;color:var(--muted)}.howto .notes li{margin:2px 0}
@media (max-width:700px){.top .verdict{display:none}.toc{flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px}.toc-k{flex-wrap:nowrap}.toc a{white-space:nowrap}body{padding:0 16px 16px}.top{margin:0 -16px;padding:10px 16px 8px}.review{margin-left:0}.howto dl{gap:6px 10px}section.cmp{flex-basis:100%;min-width:0}}`;

const HOWTO = `<details class="howto"><summary>How to read this page</summary><dl>
<dt><span class="tag html">html</span></dt><dd>Drawn from the HTML, one cell per variant.</dd>
<dt><span class="tag proposed">proposed</span></dt><dd>Drawn by a state rule from the variant in its base state. Goes to Figma only after you approve it in <a href="#states-rules">the states form</a>.</dd>
<dt><span class="tag missing">missing</span></dt><dd>Not drawn; the reason is under the cell.</dd>
<dt><span class="tag lowkey">red frame</span></dt><dd>A proposed cell below WCAG contrast.</dd>
</dl><ul class="notes"><li>Each cell is drawn by the same renderer as the checks, on the fill behind the component in its screen.</li>
<li>Kinds, names and classes are answered in vd-components.json (start from the draft at the end of the page). This page saves only the states decision, into vd-rules.json.</li></ul></details>`;

// R101: the states rules form. The proposed states are drawn below (tag "proposed"); this form sets the rules that
// draw them and saves them into vd-rules.json through answer.mjs --states (POST ./states): approve (Figma gets them) or
// skip (approved: false, only the states the HTML has). Opened as a plain file it says how to open it served.
const DRAW = ['draw', 'draw it', 'bool'];
const RULE_FIELDS = {
  pressed: [DRAW, ['overlay', 'overlay opacity (0-1)', 'num']],
  disabled: [DRAW, ['content', 'content opacity (0-1)', 'num'], ['container', 'container opacity (0-1)', 'num']],
  focus: [DRAW, ['width', 'ring width (px)', 'px'], ['token', 'colour token (e.g. color.primary)', 'tok']],
  error: [DRAW, ['width', 'stroke width (px)', 'px'], ['token', 'colour token (e.g. color.danger)', 'tok']],
  loading: [DRAW],
};
// the proposed cells per state: count, components, cells below WCAG
function proposedBy(states) {
  const by = {};
  for (const c of (states && states.components) || []) for (const p of c.proposed || []) {
    const b = (by[p.state] ||= { comps: new Set(), n: 0, low: 0 });
    b.comps.add(c.name); b.n++; if (p.contrast && p.contrast.ok === false) b.low++;
  }
  return by;
}
// R101: what to review: one row per proposed state with its count, components and the cells below WCAG; each row's
// button shows only those cells (every other cell and component hidden), "Show all" brings them back.
export function reviewBox({ states }) {
  const by = proposedBy(states);
  const keys = Object.keys(by);
  if (!keys.length) return '';
  const low = keys.reduce((a, k) => a + by[k].low, 0), n = keys.reduce((a, k) => a + by[k].n, 0);
  const rows = keys.map((k) => `<tr><td><code>${esc(k)}</code></td><td>${by[k].n}</td><td>${[...by[k].comps].map((c) => `<a href="#c-${esc(c)}">${esc(c)}</a>`).join(', ')}</td><td>${by[k].low ? `<b class="low">${by[k].low}</b>` : '0'}</td><td><button type="button" class="rv" data-show="${esc(k)}">Show only these</button></td></tr>`).join('');
  return `<section id="review" class="panel review-box"><h2>To review: ${plural(n, 'proposed cell')} (${plural(keys.length, 'state')})</h2>
<p class="small muted">The plugin drew these cells; the HTML does not have them (tag <span class="tag proposed">proposed</span>). Look at them, then decide in the form below.</p>
<div class="wrap"><table><tr><th>state</th><th>cells</th><th>components</th><th>below WCAG</th><th></th></tr>${rows}
<tr><td colspan="3">all proposed cells</td><td>${low ? `<b class="low">${low}</b>` : '0'}</td><td><button type="button" class="rv" data-show="*">Show only these</button>${low ? ' <button type="button" class="rv" data-show="low">Only below WCAG</button>' : ''} <button type="button" class="rv" data-show="">Show all</button></td></tr></table></div>
<p id="rv-msg" class="small"></p></section>`;
}
// a cell's frame grows to its drawing (a fractional size can be 1 px over the size given at build time): no scrollbar,
// nothing cut; cells swapped in by the states preview are fitted when they load
const FIT_JS = `(function(){var top=document.querySelector('.top');function head(){if(top)document.documentElement.style.setProperty('--head',top.offsetHeight+'px');}head();addEventListener('resize',head);
function fit(f){try{var d=f.contentDocument.documentElement;if(d.scrollWidth>f.width)f.width=d.scrollWidth;if(d.scrollHeight>f.height)f.height=d.scrollHeight;}catch(e){}}
document.addEventListener('load',function(e){if(e.target.tagName==='IFRAME')fit(e.target);},true);
[].forEach.call(document.querySelectorAll('.cell iframe'),function(f){if(f.contentDocument&&f.contentDocument.readyState==='complete')fit(f);});})();`;
// the filter of the cells: by the review box's buttons and the header pills (data-show); a pressed pill shows all again
const REVIEW_JS = `(function(){var msg=document.getElementById('rv-msg'),cur='';
function apply(scroll){var k=cur,n=0;[].forEach.call(document.querySelectorAll('section.cmp'),function(sec){var any=0;[].forEach.call(sec.querySelectorAll('figure.cell'),function(f){
var on=!k||(k==='*'?f.dataset.tag==='proposed':k==='low'?f.dataset.low==='1':k==='missing'?f.dataset.tag==='missing':f.dataset.state===k);f.style.display=on?'':'none';if(on){any++;if(k)n++;}});sec.style.display=any?'':'none';});
[].forEach.call(document.querySelectorAll('.kgroup'),function(g){g.style.display=g.querySelector('section.cmp:not([style*=none])')?'':'none';});
[].forEach.call(document.querySelectorAll('#proposals,#skipped,#drafts,#warnings'),function(x){x.style.display=k?'none':'';});
[].forEach.call(document.querySelectorAll('button.stat.rv'),function(b){b.setAttribute('aria-pressed',k&&b.dataset.show===k?'true':'false');});
if(msg)msg.textContent=k?('Showing '+n+' cells. Press Show all to see everything again.'):'';var first=document.querySelector('section.cmp:not([style*=none])');if(scroll&&k&&first)first.scrollIntoView({behavior:'smooth'});}
window.vdReview=function(){apply(false);};
document.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('button.rv');if(!b)return;cur=b.classList.contains('stat')&&b.getAttribute('aria-pressed')==='true'?'':b.dataset.show;apply(true);});})();`;

export function statesForm({ states, rulesDraft, tokenPaths = [] }) {
  if (!rulesDraft) return '';
  const comps = (states && states.components) || [];
  const by = proposedBy(states);
  const miss = new Map(((states && states.missing) || []).map((m) => [m.state, m]));
  const total = Object.values(by).reduce((a, b) => a + b.n, 0), low = Object.values(by).reduce((a, b) => a + b.low, 0);
  const val = (k, f) => rulesDraft[k] && rulesDraft[k][f];
  const field = (k, [f, label, t]) => {
    const v = val(k, f) ?? (f === 'draw' ? true : undefined);
    if (t === 'bool') return `<label><input type="checkbox" data-rule="${k}" data-key="${f}" data-t="bool"${v ? ' checked' : ''}> ${esc(label)}</label>`;
    if (t === 'tok') return `<label>${esc(label)} <input type="text" class="tok" list="vd-tokens" data-rule="${k}" data-key="${f}" data-t="tok" value="${esc(v || '')}" placeholder="none: the state is not drawn"></label>`;
    // text, not number: a number field shows the browser's decimal comma ("0,1"); the value is read with a point
    return `<label>${esc(label)} <input type="text" class="num" inputmode="decimal" data-rule="${k}" data-key="${f}" data-t="${t}" value="${esc(String(v ?? ''))}"></label>`;
  };
  const rows = Object.keys(RULE_FIELDS).map((k) => {
    const b = by[k], m = miss.get(k);
    const what = b ? `${plural(b.n, 'variant')} of ${[...b.comps].join(', ')}${b.low ? ` · <b class="low">${b.low} below WCAG contrast</b>` : ''}` : m ? `<span class="low">not drawn: ${esc(m.reason)}</span>` : '<span class="muted">no component needs it</span>';
    return `<tr data-row="${k}"><td><code>${k}</code></td><td class="st-what">${what}</td><td>${RULE_FIELDS[k].map((f) => field(k, f)).join(' ')}</td></tr>`;
  }).join('');
  const html = comps.reduce((a, c) => a + (c.states || []).filter((x) => x.source === 'html').length, 0);
  const status = states && states.approved ? 'Approved: the proposed states go to Figma.' : 'Not approved yet: nothing proposed goes to Figma.';
  const body = `<p class="small muted">Change a value (it applies when you leave the field or press Enter) or switch a state off: the cells below are drawn again (a preview, nothing saved). <b>Approve</b>: Figma gets these states with these values. <b>Do not draw them</b>: Figma gets only the ${html} states the HTML has. Either is saved into vd-rules.json and the components are built again; you can change it later.</p>
<datalist id="vd-tokens">${tokenPaths.map((t) => `<option value="${esc(t)}">`).join('')}</datalist>
<div class="wrap"><table><tr><th>rule</th><th>what it draws here</th><th>values</th></tr>${rows}</table></div>
<div class="actions"><button type="button" id="st-approve" class="btn primary">Approve: draw these states in Figma</button><button type="button" id="st-skip" class="btn">Do not draw them</button><span id="st-msg"></span></div>`;
  const sum = total ? `${plural(total, 'proposed cell')} (tag <b>proposed</b> below)${low ? `, <b class="low">${low} below WCAG contrast</b>` : ''}. ${esc(status)}` : 'Nothing to approve: no component on this page needs a state that the HTML does not have.';
  return `<section id="states-rules" class="panel decide states-form${total ? '' : ' quiet'}"><h2>${total ? 'Approve the proposed states' : 'Proposed states'}</h2>
<p id="st-sum">${sum}</p>
${total ? body : `<details class="rules" open><summary>State rules (used when a component needs a state)</summary>${body}</details>`}
<script>${STATES_JS}</script>${fileLock('node core/answer.mjs --project <vd-project.json> --states', '#states-rules button,#states-rules input')}</section>`;
}
const STATES_JS = `(function(){var msg=document.getElementById('st-msg');function say(t,e){msg.textContent=t;msg.style.color=e?'var(--fail)':'';}
var served=/^https?:$/.test(location.protocol),timer=null,seq=0;
function collect(){var o={};[].forEach.call(document.querySelectorAll('[data-rule]'),function(i){var r=o[i.dataset.rule]||(o[i.dataset.rule]={}),t=i.dataset.t;
r[i.dataset.key]=t==='bool'?i.checked:t==='tok'?(i.value.trim()||null):Number(i.value.trim().replace(',','.'));});return o;}
function post(path,body){return fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});});}
// the preview: the server draws the page with these rules; the component sections, the header counts, the review box
// and the form's summary are swapped in, the inputs stay, the filter of the cells is applied again
function swap(html){var d=new DOMParser().parseFromString(html,'text/html');
[].forEach.call(d.querySelectorAll('section.cmp'),function(n){var o=document.getElementById(n.id);if(o)o.replaceWith(document.importNode(n,true));});
var hs=d.querySelector('.top .stats'),ho=document.querySelector('.top .stats');if(hs&&ho)ho.innerHTML=hs.innerHTML;
var rv=d.getElementById('review'),ro=document.getElementById('review');if(rv&&ro){var t=rv.querySelector('table'),h=rv.querySelector('h2');ro.querySelector('table').replaceWith(document.importNode(t,true));ro.querySelector('h2').replaceWith(document.importNode(h,true));}
[].forEach.call(d.querySelectorAll('#states-rules tr[data-row]'),function(r){var o=document.querySelector('#states-rules tr[data-row="'+r.dataset.row+'"] .st-what');if(o)o.innerHTML=r.querySelector('.st-what').innerHTML;});
var s1=d.getElementById('st-sum');if(s1)document.getElementById('st-sum').innerHTML=s1.innerHTML;if(window.vdReview)window.vdReview();}
function preview(){if(!served){say('Opened as a file: no preview. Open it with node core/answer.mjs --project <vd-project.json> --states.',1);return;}
var n=++seq;say('Drawing the preview...');post('./preview',{states:collect()}).then(function(x){if(n!==seq)return;if(!x.ok){say('Not drawn: '+(x.j.error||'error'),1);return;}
swap(x.j.html);say('Preview drawn in '+x.j.ms+' ms with these values (not saved yet).');},function(e){say('Not drawn: '+e.message,1);});}
// drawn again when a value is committed: a box ticked, or a field left (blur) or confirmed with Enter, not per keystroke
[].forEach.call(document.querySelectorAll('[data-rule]'),function(i){i.addEventListener('change',function(){clearTimeout(timer);timer=setTimeout(preview,50);});});
function send(approved){if(!served){say('Opened as a file: open it with node core/answer.mjs --project <vd-project.json> --states to save.',1);return;}
say('Saving and building the components...');post('./states',{states:collect(),approved:approved}).then(function(x){if(!x.ok){say('Not saved: '+(x.j.error||'error'),1);return;}
say((approved?'Approved':'Saved as not drawn')+' in '+x.j.path+' (backup '+x.j.backup+'); components built again'+(x.j.cmp&&x.j.cmp.code?' with an error: '+x.j.cmp.lines.join(' '):'')+'. You can close this page; next.mjs shows the next step.');},function(e){say('Not saved: '+e.message,1);});}
document.getElementById('st-approve').onclick=function(){send(true);};document.getElementById('st-skip').onclick=function(){send(false);};})();`;

// the sticky header: counts as pills (a pill with cells to show filters them), the button to the states form
// the components grouped by kind: kinds with a state table first (where proposed cells are), then "other"; by name
// inside a group (the order of components.json)
function byKind(cs) {
  const m = new Map();
  for (const c of cs) m.set(c.kind, [...(m.get(c.kind) || []), c]);
  return [...m.keys()].sort((a, b) => (a === 'other') - (b === 'other') || cmpStr(a, b)).map((k) => [k, m.get(k)]);
}
function header({ cmps, states, rulesDraft, title, generated }) {
  const cs = (cmps && cmps.components) || [];
  const all = ((states && states.components) || []).flatMap((c) => c.states || []);
  const by = proposedBy(states);
  const nProp = Object.values(by).reduce((a, b) => a + b.n, 0), nLow = Object.values(by).reduce((a, b) => a + b.low, 0);
  const nHtml = all.filter((s) => s.source === 'html').length, nMiss = all.filter((s) => s.source === 'missing').length;
  const pill = (show, n, tone, text, tip) => (n
    ? `<button type="button" class="stat rv ${tone}" data-show="${show}" aria-pressed="false" title="${esc(tip)}">${text}</button>`
    : `<span class="stat">${text}</span>`);
  const cta = !rulesDraft ? '' : nProp
    ? (states && states.approved ? `<a class="review done" href="#states-rules">Proposed states approved · change</a>` : `<a class="review" href="#states-rules">Review ${plural(nProp, 'proposed cell')} →</a>`)
    : '<span class="review none">No states to approve</span>';
  return `<header class="top">${brandTitle(esc(title))}<p class="muted small">${esc(generated)}</p>
<div class="stats"><span class="stats-label">Found:</span><span class="stat"><b>${cs.length}</b> ${cs.length === 1 ? 'component' : 'components'}</span><span class="stat"><b>${cs.reduce((x, c) => x + c.variants.length, 0)}</b> variants</span><span class="stat"><b>${nHtml}</b> states from the HTML</span>${pill('*', nProp, 'warn', `<b>${nProp}</b> proposed ${nProp === 1 ? 'cell' : 'cells'}`, 'Show only the cells drawn by a state rule')}${nLow ? pill('low', nLow, 'bad', `<b>${nLow}</b> below WCAG`, 'Show only the proposed cells below WCAG contrast') : ''}${pill('missing', nMiss, 'bad', `<b>${nMiss}</b> missing ${nMiss === 1 ? 'state' : 'states'}`, 'Show only the states that are not drawn, with the reason')}${cta}</div>
<p class="verdict">${esc(componentsVerdict({ cmps, states }))}</p>
<nav class="toc">${byKind(cs).map(([k, list]) => `<span class="toc-k"><a class="k" href="#k-${esc(k)}">${esc(k)} ${list.length}</a>${list.map((c) => `<a href="#c-${esc(c.name)}">${esc(c.name)}</a>`).join('')}</span>`).join('')}</nav></header>`;
}

export function renderComponents({ cmps, states, specs = {}, screens = {}, fontMap, draft = null, rulesDraft = null, title = 'Components', generated = '', tokenPaths = [] } = {}) {
  const ctx = { specs, screens, fontMap };
  const stOf = new Map(((states && states.components) || []).map((c) => [c.name, c]));
  const cs = (cmps && cmps.components) || [];
  const warn = [...((cmps && cmps.warnings) || []), ...((states && states.warnings) || [])];
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${BRAND_HEAD}<title>Components</title>
<style>${CSS}</style></head><body>
${header({ cmps, states, rulesDraft, title, generated })}
${reviewBox({ states })}
${statesForm({ states, rulesDraft, tokenPaths })}
${HOWTO}
${byKind(cs).map(([k, list]) => `<section class="kgroup" id="k-${esc(k)}"><h2 class="khead">${esc(k)} <span class="muted">· ${plural(list.length, 'component')}${k === 'other' ? ' · no state table' : ''}</span></h2>
<div class="cmps">
${list.map((c) => componentSection(c, stOf.get(c.name), ctx)).join('\n')}
</div></section>`).join('\n')}
${proposalsSection(cmps || {}, ctx)}
${skippedSection(cmps || {})}
${warn.length ? `<details id="warnings" class="grp" open><summary>Warnings <span class="muted">· ${warn.length}</span></summary><div class="body"><ul class="small">${warn.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div></details>` : ''}
<details id="drafts" class="grp"><summary>Drafts <span class="muted">· suggestions to copy into your files</span></summary><div class="body">
<details><summary>vd-components.draft.json (copy what you agree with into vd-components.json)</summary><pre>${esc(JSON.stringify(draft || {}, null, 2))}</pre></details>
<details><summary>states rules (the <code>states</code> section of vd-rules.draft.json)</summary><pre>${esc(JSON.stringify(rulesDraft || {}, null, 2))}</pre></details>
</div></details>
<script>${REVIEW_JS}${FIT_JS}</script>
${BRAND_FOOT}
</body></html>
`;
}

export function componentsSummary({ cmps, states, href = 'components.html' }) {
  return `<section id="components"><h2>Components</h2><p>${esc(componentsVerdict({ cmps, states }))}</p><p><a href="${esc(href)}">Open the component preview (${esc(href)})</a></p></section>`;
}
