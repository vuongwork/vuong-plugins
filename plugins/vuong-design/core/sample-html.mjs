// Measures a UI sample page (plan 9): renders it in local Chromium with JS on and counts its computed styles into the
// shared stats schema (core/sample-stats.mjs).
//
//  - ALLOW_HOSTS: the only https hosts a sample may load from (Tailwind CDN, Google Fonts); file: and data: pass too.
//    Every other request is aborted and its origin listed in `blocked`. route() does not see WebSockets, so every WebSocket is
//    answered inside Playwright (routeWebSocket, closed; never connected to its server) and its origin listed in `blocked`; a
//    Playwright without routeWebSocket (< 1.48) refuses to render. Service workers are blocked; RTCPeerConnection /
//    RTCDataChannel / WebTransport are removed before any page script runs (STUN / TURN never leave), and SAMPLE_CHROMIUM_ARGS
//    (for launchBrowser) resolves no host but ALLOW_HOSTS (no DNS lookup, preconnect or dns-prefetch elsewhere, IP literals too)
//    and turns off non-proxied WebRTC UDP.
//  - SAMPLE_WIDTHS = [390, 1280]: one browser context per width; SHOT_MAX_H = 4000: screenshots are cut at this height.
//  - measureHtml(browser, file, { widths, shotDir, shotName }) -> { stats, shots, blocked, failed, notes }
//      stats   Stats (source 'measured'), widths merged with mergeStats. Counted per visible element (size > 0, not
//              visibility:hidden): fill, stroke (top border colour), radius (border-top-left-radius; unit-less px '9999', '%' kept: '50%'),
//              gap (once per box when row = column gap) / pad of flex / grid boxes (px, no unit), tracking (letter-spacing px, by chars), shadow (one key per layer, shadowKey), and text (direct text nodes only, weight =
//              characters; icon-font text is not counted at all: textColor, font = first family, type), screenW.
//      shots   <shotDir>/<shotName>-<w>.png per width (only when shotDir is given).
//      notes   one line per cut-short render (load / network idle / fonts / measuring / screenshot timeouts); never throws for those
//      blocked origins that were aborted (no duplicates); failed origins whose request failed for another reason.
//  The page function returns raw computed values only; colours, type keys and counting happen here in Node.
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { newCounts, bump, normColor, typeKey, padKey, shadowKey, toStats, mergeStats } from './sample-stats.mjs';
import { ICON_FONT_SOURCE, firstFamily, isIconFont } from './font-map.mjs';

export const ALLOW_HOSTS = ['cdn.tailwindcss.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];
export const SAMPLE_WIDTHS = [390, 1280];
export const SHOT_MAX_H = 4000;
// switches for the browser that renders samples (launchBrowser({ args })): the host resolver answers NOTFOUND for every name and
// IP but ALLOW_HOSTS (a DNS name can carry data, and preconnect / dns-prefetch never pass route()); no DNS prefetch; no non-proxied WebRTC UDP
export const SAMPLE_CHROMIUM_ARGS = [
  `--host-resolver-rules=MAP * ~NOTFOUND, ${ALLOW_HOSTS.map((h) => `EXCLUDE ${h}`).join(', ')}`,
  '--dns-prefetch-disable',
  '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--webrtc-ip-handling-policy=disable_non_proxied_udp',
];

// runs in every frame before the page's scripts: no WebRTC and no WebTransport (Playwright cannot route either)
const NO_RTC = `for (const k of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceCandidate', 'RTCSessionDescription', 'WebTransport']) {
  try { Object.defineProperty(globalThis, k, { value: undefined, configurable: false, writable: false }); } catch (e) {}
}`;

const originOf = (url) => { try { return new URL(url).origin; } catch { return url; } };

function allowed(url) {
  if (url.startsWith('file:') || url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('about:')) return true;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && ALLOW_HOSTS.includes(u.hostname);
  } catch { return false; }
}

// Runs inside the page (no imports): raw computed values only.
function collect({ iconFont }) {
  const iconRe = new RegExp(iconFont, 'i');
  const out = { els: [], texts: [] };
  const cleanFam = (f) => f.trim().replace(/^["']|["']$/g, '').trim();
  for (const el of document.querySelectorAll('body, body *')) {
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none') continue;
    const flex = /flex|grid/.test(cs.display);
    out.els.push({
      bg: cs.backgroundColor,
      bc: cs.borderTopColor, bw: cs.borderTopWidth, bs: cs.borderTopStyle,
      rad: cs.borderTopLeftRadius,
      rg: flex ? cs.rowGap : '', cg: flex ? cs.columnGap : '', pad: flex ? cs.padding : '',
      sh: cs.boxShadow,
    });
    let chars = 0;
    for (const n of el.childNodes) if (n.nodeType === 3) chars += n.textContent.replace(/\s+/g, ' ').trim().length;
    if (chars) {
      const fams = cs.fontFamily.split(',').map(cleanFam);
      out.texts.push({
        chars, color: cs.color, family: fams[0], icon: fams.some((f) => iconRe.test(f)),
        size: cs.fontSize, lh: cs.lineHeight, ls: cs.letterSpacing, weight: cs.fontWeight, italic: cs.fontStyle === 'italic',
      });
    }
  }
  out.height = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
  return out;
}

const px = (v) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? String(Math.round(n * 100) / 100) : '';
};
// computed padding 'T R B L' -> shorthand key
const padOf = (v) => { const [t, r, b, l] = String(v).split(/\s+/); return padKey(t, r, b ?? t, l ?? r); };
// computed box-shadow (layers split on commas outside brackets) -> one key per layer
function shadowLayers(v) {
  const out = [];
  let depth = 0, cur = '';
  for (const ch of `${v},`) {
    if (ch === '(') depth++; else if (ch === ')') depth--;
    if (ch === ',' && !depth) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  return out.filter(Boolean).map((l) => {
    const color = (/(rgba?\([^)]*\)|hsla?\([^)]*\)|#[0-9a-f]{3,8}\b)/i.exec(l) || [])[1];
    const nums = l.replace(color || '', ' ').replace(/\binset\b/, ' ').trim().split(/\s+/).filter(Boolean);
    const [x, y, blur, spread] = nums;
    return shadowKey({ x, y, blur, spread, color: color || 'rgb(0, 0, 0)', inset: /\binset\b/.test(l) });
  });
}

function count(raw, width) {
  const c = newCounts();
  c.nodes = raw.els.length;
  for (const e of raw.els) {
    bump(c, 'fill', normColor(e.bg));
    if (e.bs !== 'none' && parseFloat(e.bw) > 0) bump(c, 'stroke', normColor(e.bc));
    if (parseFloat(e.rad) > 0) bump(c, 'radius', /%$/.test(e.rad) ? e.rad : px(e.rad));
    // one count per box when both gaps are equal, both when they differ
    const gaps = e.rg === e.cg ? [e.rg] : [e.rg, e.cg];
    for (const g of gaps) if (g && g !== 'normal' && parseFloat(g) > 0) bump(c, 'gap', px(g));
    if (/[1-9]/.test(e.pad || '')) bump(c, 'pad', padOf(e.pad));
    if (e.sh && e.sh !== 'none') for (const k of shadowLayers(e.sh)) bump(c, 'shadow', k);
  }
  for (const t of raw.texts) {
    const fam = firstFamily(t.family);
    if (t.icon || isIconFont(fam)) continue; // icon glyphs are not text: not in chars, type, colour or font
    c.chars += t.chars;
    bump(c, 'textColor', normColor(t.color), t.chars);
    bump(c, 'font', fam, t.chars);
    if (t.ls && t.ls !== 'normal' && parseFloat(t.ls) !== 0) bump(c, 'tracking', px(t.ls), t.chars);
    bump(c, 'type', typeKey({ size: t.size, lineHeight: t.lh, weight: t.weight }) + (t.italic ? ' italic' : ''), t.chars);
  }
  bump(c, 'screenW', String(width));
  return c;
}

// Rejects-free race: resolves to the promise's value, or to TIMEOUT after ms (the page may be stuck in a script).
const TIMEOUT = Symbol('timeout');
const within = (p, ms) => {
  let t;
  return Promise.race([p.catch(() => TIMEOUT), new Promise((r) => { t = setTimeout(() => r(TIMEOUT), ms); })]).finally(() => clearTimeout(t));
};

export async function measureHtml(browser, file, { widths = SAMPLE_WIDTHS, shotDir = null, shotName = 'page', gotoMs = 20000, idleMs = 15000, evalMs = 5000 } = {}) {
  const url = pathToFileURL(resolve(file)).href;
  const blocked = new Set();
  const failed = new Set();
  const shots = [];
  const parts = [];
  const notes = [];
  if (shotDir) mkdirSync(shotDir, { recursive: true });
  for (const w of widths) {
    const ctx = await browser.newContext({ javaScriptEnabled: true, viewport: { width: w, height: 900 }, serviceWorkers: 'block' });
    try {
      if (typeof ctx.routeWebSocket !== 'function') throw new Error('this Playwright has no routeWebSocket (needs 1.48 or newer): the sample is not rendered, a WebSocket could leave the machine');
      await ctx.routeWebSocket(/.*/, (ws) => { blocked.add(originOf(ws.url())); ws.close(); });
      await ctx.addInitScript(NO_RTC);
      await ctx.route('**/*', (route) => {
        const u = route.request().url();
        if (allowed(u)) return route.continue();
        blocked.add(originOf(u));
        return route.abort();
      });
      const page = await ctx.newPage();
      page.on('requestfailed', (req) => {
        const o = originOf(req.url());
        if (!blocked.has(o) && /^https?:/.test(req.url())) failed.add(o);
      });
      const nav = await within(page.goto(url, { waitUntil: 'load', timeout: gotoMs }), gotoMs + 1000);
      if (nav === TIMEOUT) { notes.push(`${w}px: page did not finish loading in ${gotoMs / 1000} s (script stuck or very slow), not measured`); continue; }
      if (await within(page.waitForLoadState('networkidle', { timeout: idleMs }), idleMs + 1000) === TIMEOUT) notes.push(`${w}px: network not idle after ${idleMs / 1000} s, measured as rendered`);
      if (await within(page.evaluate(() => document.fonts.ready), evalMs) === TIMEOUT) notes.push(`${w}px: fonts not ready after ${evalMs / 1000} s, measured as rendered`);
      const raw = await within(page.evaluate(collect, { iconFont: ICON_FONT_SOURCE }), evalMs);
      if (raw === TIMEOUT) { notes.push(`${w}px: measuring the page took longer than ${evalMs / 1000} s, not measured`); continue; }
      parts.push(toStats(count(raw, w), { source: 'measured' }));
      if (shotDir) {
        const p = join(shotDir, `${shotName}-${w}.png`);
        const shot = await within(page.screenshot({ path: p, fullPage: true, clip: { x: 0, y: 0, width: w, height: Math.min(Math.max(raw.height, 1), SHOT_MAX_H) } }), evalMs);
        if (shot === TIMEOUT) notes.push(`${w}px: screenshot took longer than ${evalMs / 1000} s, skipped`); else shots.push(p);
      }
    } finally { await within(ctx.close(), 5000); }
  }
  // a host that was blocked in one context is not "failed" in another
  for (const o of blocked) failed.delete(o);
  return { stats: mergeStats(parts), shots, blocked: [...blocked], failed: [...failed], notes };
}
