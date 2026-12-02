// Reads a Figma file as a UI sample (plan 9). Three payloads run inside Figma (the body of an async function taking `figma`: the
// local bridge or the official MCP use_figma); Node checks and merges what they return into the shared stats (sample-stats.mjs).
//
//  - pagesPayload() -> string: returns { k: 'pages', pages: [{ id, name, n, frames: [{ id, name, w, h }] }], cut, h }. frames = top-level
//    FRAME / COMPONENT / COMPONENT_SET; a SECTION is never a screen, its child frames (SECTIONs at any depth) are listed instead; n = direct children of the page. Reading
//    children of a page needs the page loaded, so every page is loaded (nothing is walked); after 8 s it stops, cut: true.
//  - pageStatsPayload(pageId) -> string: returns { k: 'page', page, counts, nodes, chars, screens, ms, h }; screens as in the sample job
//    ([{ id, page (name), w, h }], biggest first, at most 12, no names), so a page left to round 2 still gives shot candidates. counts = tables of [[value, n]]
//    (not cut), values RAW: SOLID colours only 'r,g,b,a' (0..255, a 0..1 rounded 0.01; paint opacity folded into a), type 'size|lh|style'
//    (lh = px or 'AUTO', style = Figma style name), radius / gap / pad / tracking px as unit-less strings ('8', '8 16'; tracking
//    in percent keeps '%'), shadow '[inset ]x y blur spread r,g,b,a' (one per layer), colorVar = variable name, font =
//    family. Hidden nodes (and their subtrees) are not counted, icon-font text segments are dropped in Figma, `mixed` radius
//    counts each distinct non-zero corner, gap counts itemSpacing once per auto-layout frame (+ counterAxisSpacing of a wrap
//    frame when it differs). screenW = width of screens (top-level frames, or frames in SECTIONs at any depth; a SECTION is not counted itself) >= 320 wide. The walk stops after 8 s: cut: true (statsFromPages -> pageNotes). Normalisation happens only in Node (statsFromPages), with padKey / shadowKey shared with the HTML reader.
//  - sampleStatsPayload() -> string: ONE job over every page with children (the walk of pageStatsPayload, one copy) on one shared 8 s
//    budget: returns { k: 'sample', counts (cut to 3 x TOP_N raw rows per key), nodes, chars, screens: [{ id, page (name), w, h }] (at most 12, no
//    names, pages named like components kept out when others have screens), done: [pageId], left: [pageId] (not reached when the budget
//    ran out, or cut mid-walk: that page is merged nowhere; read them whole with pageStatsPayload), cut (= left is not empty), ms, h }. Counts are per page first and merged only when the page finished. screensAsPages(...results) turns the screens of
//    the sample job and of the page jobs into pickScreens input. Payloads only read.
//  - All payloads set figma.skipInvisibleInstanceChildren = true and end with `return {...o, h: H(JSON.stringify(o))}`, H = fnv of
//    figma-encode.mjs (its source is embedded, one copy); checkResult(obj) -> obj throws when h does not match.
//  - pickScreens(pages, n) -> [{ id, name, w, h, page }]: skips pages named like component / cover / archive / playground / _x / -x
//    and frames named _x; frames w >= 320; biggest w*h first; n of them; no frame left -> the page filter is dropped.
//  - statsFromPages(results) -> Stats { source: 'measured' } merged from the page results.
import { fnv } from './figma-encode.mjs';
import { ICON_FONT_SOURCE } from './font-map.mjs';
import { newCounts, bump, normColor, typeKey, padKey, shadowKey, toStats, TOP_N } from './sample-stats.mjs';

const MAX_CAND = 12;
// raw rows kept per key in the single job: Node merges raw spellings (type styles, colours, shadows) into fewer rows and cuts to TOP_N again, so the job keeps 3 x TOP_N
const RAW_CUT = 3 * TOP_N;

const HEAD = `figma.skipInvisibleInstanceChildren = true;
const H = ${fnv.toString()};
const done = (o) => ({ ...o, h: H(JSON.stringify(o)) });
`;

export function pagesPayload() {
  return `${HEAD}const t0 = Date.now();
const KIND = ['FRAME', 'COMPONENT', 'COMPONENT_SET'];
const pages = [];
let cut = false;
for (const pg of figma.root.children) {
  if (Date.now() - t0 > 8000) { cut = true; break; }
  await pg.loadAsync();
  const frames = [];
  const add = (f) => frames.push({ id: f.id, name: f.name, w: Math.round(f.width), h: Math.round(f.height) });
  const scan = (list) => { for (const f of list) { if (KIND.includes(f.type)) add(f); else if (f.type === 'SECTION') scan(f.children); } };
  scan(pg.children);
  pages.push({ id: pg.id, name: pg.name, n: pg.children.length, frames });
}
return done({ k: 'pages', pages, cut });
`;
}

// the walk both payloads share (one copy): counters C, walk(), screen(); a payload sets `page` (a loaded page) and calls read()
const STATS_CORE = `const ICON = new RegExp(${JSON.stringify(ICON_FONT_SOURCE)}, 'i');
let C = {};
const bump = (k, v, w = 1) => { if (v == null || v === '') return; const m = C[k] || (C[k] = new Map()); m.set(v, (m.get(v) || 0) + w); };
const r2 = (x) => Math.round(x * 100) / 100;
const col = (c, o) => Math.round(c.r * 255) + ',' + Math.round(c.g * 255) + ',' + Math.round(c.b * 255) + ',' + r2((c.a == null ? 1 : c.a) * (o == null ? 1 : o));
const vname = {};
try { for (const v of await figma.variables.getLocalVariablesAsync()) vname[v.id] = v.name; } catch (e) {}
let page = null;
let nodes = 0, chars = 0, cut = false;
const cand = [];
const paint = (key, ps) => {
  if (!Array.isArray(ps)) return;
  for (const p of ps) {
    if (p.visible === false) continue;
    if (p.type !== 'SOLID') continue;
    bump(key, col(p.color, p.opacity));
    const b = p.boundVariables && p.boundVariables.color;
    if (b) bump('colorVar', vname[b.id] || b.id);
  }
};
const px = (v) => String(r2(v));
const walk = (n) => {
  if (n.visible === false) return;
  if (Date.now() - t0 > 8000) { cut = true; return; }
  if (n.type === 'SECTION') { for (const c of n.children) walk(c); return; }
  nodes++;
  if (n.type !== 'TEXT' && 'fills' in n) paint('fill', n.fills);
  if ('strokes' in n && n.strokes.length) paint('stroke', n.strokes);
  if ('cornerRadius' in n) {
    if (n.cornerRadius === figma.mixed) { for (const v of new Set([n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius])) if (v > 0) bump('radius', px(v)); }
    else if (n.cornerRadius > 0) bump('radius', px(n.cornerRadius));
  }
  if ('layoutMode' in n && n.layoutMode !== 'NONE') {
    if (n.itemSpacing > 0) bump('gap', px(n.itemSpacing));
    if (n.layoutWrap === 'WRAP' && n.counterAxisSpacing > 0 && n.counterAxisSpacing !== n.itemSpacing) bump('gap', px(n.counterAxisSpacing));
    const pd = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((v) => v || 0);
    if (pd.some((v) => v > 0)) bump('pad', pd.map(px).join(' '));
  }
  if ('effects' in n) for (const e of n.effects) {
    if (e.visible === false || (e.type !== 'DROP_SHADOW' && e.type !== 'INNER_SHADOW')) continue;
    bump('shadow', (e.type === 'INNER_SHADOW' ? 'inset ' : '') + [e.offset.x, e.offset.y, e.radius, e.spread || 0].map(px).join(' ') + ' ' + col(e.color));
  }
  if (n.type === 'TEXT') {
    for (const s of n.getStyledTextSegments(['fontName', 'fontSize', 'lineHeight', 'letterSpacing', 'fills'])) {
      if (ICON.test(s.fontName.family)) continue;
      const w = s.characters.length;
      chars += w;
      bump('font', s.fontName.family, w);
      const lh = s.lineHeight.unit === 'AUTO' ? 'AUTO' : s.lineHeight.unit === 'PERCENT' ? px(s.fontSize * s.lineHeight.value / 100) : px(s.lineHeight.value);
      bump('type', s.fontSize + '|' + lh + '|' + s.fontName.style, w);
      if (s.letterSpacing.value) bump('tracking', px(s.letterSpacing.value) + (s.letterSpacing.unit === 'PERCENT' ? '%' : ''), w);
      if (Array.isArray(s.fills)) for (const p of s.fills) {
        if (p.visible === false) continue;
        if (p.type !== 'SOLID') continue;
        bump('textColor', col(p.color, p.opacity), w);
        const b = p.boundVariables && p.boundVariables.color;
        if (b) bump('colorVar', vname[b.id] || b.id, w);
      }
    }
  }
  if ('children' in n) for (const c of n.children) walk(c);
};
const screen = (f) => {
  if (f.type === 'SECTION') { if (f.visible !== false) for (const g of f.children) screen(g); }
  else if (['FRAME', 'COMPONENT', 'COMPONENT_SET'].includes(f.type) && f.visible !== false && f.width >= 320) { bump('screenW', px(f.width)); if (!f.name.startsWith('_')) cand.push({ id: f.id, page: page.name, w: Math.round(f.width), h: Math.round(f.height) }); }
};
const read = () => { for (const f of page.children) { screen(f); walk(f); } };
`;

export function pageStatsPayload(pageId) {
  return `${HEAD}const t0 = Date.now();
${STATS_CORE}page = await figma.getNodeByIdAsync(${JSON.stringify(String(pageId))});
await page.loadAsync();
read();
const counts = {};
for (const k of Object.keys(C)) counts[k] = [...C[k]];
const screens = cand.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, ${MAX_CAND});
return done({ k: 'page', page: ${JSON.stringify(String(pageId))}, counts, nodes, chars, screens, cut, ms: Date.now() - t0 });
`;
}

// ONE job over every page that has children, one shared 8 s budget; counts cut to 3 x TOP_N raw rows per key, screens to 12 candidates
export function sampleStatsPayload() {
  return `${HEAD}const t0 = Date.now();
${STATS_CORE}const SKIP = new RegExp(${JSON.stringify(SKIP_PAGE.source)}, 'i');
const doneIds = [], left = [], T = {}, screensAll = [];
let tn = 0, tc = 0;
for (const pg of figma.root.children) {
  if (left.length || Date.now() - t0 > 8000) { left.push(pg.id); continue; }
  await pg.loadAsync();
  if (!pg.children.length) continue;
  page = pg; C = {}; nodes = 0; chars = 0; cut = false; cand.length = 0;
  read();
  if (cut) { left.push(pg.id); continue; } // a page cut mid-walk is merged nowhere: round 2 reads it whole
  for (const k of Object.keys(C)) { const m = T[k] || (T[k] = new Map()); for (const [v, n] of C[k]) m.set(v, (m.get(v) || 0) + n); }
  tn += nodes; tc += chars; screensAll.push(...cand);
  doneIds.push(pg.id);
}
const counts = {};
for (const k of Object.keys(T)) counts[k] = [...T[k]].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).slice(0, ${RAW_CUT});
let pool = screensAll.filter((c) => !SKIP.test(c.page));
if (!pool.length) pool = screensAll;
const screens = pool.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, ${MAX_CAND});
return done({ k: 'sample', counts, nodes: tn, chars: tc, screens, done: doneIds, left, cut: left.length > 0, ms: Date.now() - t0 });
`;
}

export function checkResult(obj) {
  const { h, ...o } = obj || {};
  if (h === undefined || fnv(JSON.stringify(o)) !== h) throw new Error('result changed on the way (hash mismatch): send the file content verbatim');
  return obj;
}

const SKIP_PAGE = /component|cover|archive|playground|^_|^-/i;
export function pickScreens(pages, n) {
  const take = (skipPages) => {
    const out = [];
    for (const p of pages) {
      if (skipPages && SKIP_PAGE.test(p.name)) continue;
      for (const f of p.frames || []) if (f.w >= 320 && !f.name.startsWith('_')) out.push({ id: f.id, name: f.name, w: f.w, h: f.h, page: p.id });
    }
    return out;
  };
  let list = take(true);
  if (!list.length) list = take(false);
  return list.sort((a, b) => b.w * b.h - a.w * a.h).slice(0, n);
}

// raw 'r,g,b,a' -> '#rrggbb[aa]' | null
const rawColor = (s) => {
  const m = /^(\d+),(\d+),(\d+),([\d.]+)$/.exec(s);
  return m ? normColor({ r: m[1] / 255, g: m[2] / 255, b: m[3] / 255 }, Number(m[4])) : null;
};

// one line per page job that stopped at its time budget (the numbers are of the part read)
export function pageNotes(results) {
  return results.filter((r) => r && r.cut && r.k !== 'sample').map((r) => (r.k === 'pages' ? 'page list: stopped after 8 s, some pages are missing' : `page ${r.page}: stopped after 8 s, the numbers cover only the part read (${r.nodes} nodes)`));
}

// the screens of 'sample' / 'page' results ([{ id, page: page name, w, h }]) as pages for pickScreens (no frame names are kept)
export function screensAsPages(...results) {
  const by = new Map();
  for (const s of results.flatMap((res) => (res && res.screens) || [])) {
    if (!by.has(s.page)) by.set(s.page, { id: s.page, name: s.page, frames: [] });
    by.get(s.page).frames.push({ id: s.id, name: '', w: s.w, h: s.h });
  }
  return [...by.values()];
}

export function statsFromPages(results) {
  const c = newCounts();
  for (const r of results) {
    c.nodes += r.nodes || 0;
    c.chars += r.chars || 0;
    for (const [key, rows] of Object.entries(r.counts || {})) {
      if (!(key in c) || key === 'nodes' || key === 'chars') continue;
      for (const [v, n] of rows) {
        let k = v;
        if (key === 'textColor' || key === 'fill' || key === 'stroke') k = rawColor(v);
        else if (key === 'type') {
          const [size, lh, ...rest] = v.split('|');
          k = typeKey({ size, lineHeight: lh, weight: rest.join('|') });
        } else if (key === 'pad') {
          const [t, r2, b, l] = v.split(' ');
          k = padKey(t, r2, b, l);
        } else if (key === 'shadow') {
          const inset = v.startsWith('inset ');
          const [x, y, blur, spread, color] = (inset ? v.slice(6) : v).split(' ');
          k = shadowKey({ x, y, blur, spread, color: rawColor(color) || null, inset });
        }
        bump(c, key, k, n);
      }
    }
  }
  return toStats(c, { source: 'measured' });
}
