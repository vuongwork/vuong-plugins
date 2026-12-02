// report.html (Task 8): one self-contained page (images inline as data URIs, no external requests) that the user reads
// to approve deviations (spec §14 layer 5: only flagged nodes are looked at, HTML and Figma crops side by side).
//
// screenView(browser, file, entry, gate, summary) -> view of one screen (async: crops are cut in the browser)
//   entry = runFile's screen entry { screen, inferred, modelled, report, proxy, layout, mutations? }
//   For every open (or allowlisted) unexplained root and crop fail: source crop vs LAYOUT proxy crop at that width (a
//   crop: the NORM LAYOUT proxy when the entry has one, the picture verify measured, R96); for
//   every needsApproval entry: source crop vs MODELLED proxy crop. Both crops use the same window (union of the
//   source box and the proxy box, padded by PAD css px); the node's box is outlined in each. Normalisation (spec §9):
//   capture's font substitutions (from -> to, reason), the model's substitutions (fontSubstitution flags) and the
//   number of 'normal' line heights made explicit (R14), with the original-font screen next to the measured one.
//   over (plan 3 Task 7, figma.mjs check): { [kind]: entry key, label } shows that kind's crops on another proxy of the
//   entry (the Figma readback, entry.figma; no image where that proxy has no PNG, e.g. Figma at width B).
//   A view with `figma` (figma.mjs) gets a Figma section: build state, proxy vs Figma, unread checks, fonts, unbound,
//   errors; skipped 'figma-*' entries are listed there, not as skipped layers.
// renderReportHtml({ title, generated, args, screens: [view] }) -> HTML string (pure, sync).
//   ds report (no view has `figma`): each open finding that can be approved has div.approve[data-anchor] with a checkbox
//   input.ap and a reason; the bar (#approvebar) ticks small ones in bulk and Submits the ticked ones (R90).
//   Figma report (plan 8: some view has `figma`, figma.mjs check on real Figma): the same div.approve (class fig, its
//   data-* kept) holds span.qstate ("Not answered" | "Answered: <label>") and three label.opt > input[type=radio]
//   [name=ap-<anchor>]: keep "Keep the Figma version" (the reason box shows for it), rebuild "Rebuild from the HTML"
//   (p.rebuild-warn, shown when chosen: "Rebuilds the whole screen <S>: every hand edit on it is lost", or with repeats
//   "Rebuilds the whole screens S1, S2 (the finding repeats there): every hand edit on them is lost"; span.lost filled
//   from approve.mjs GET /rebuild-info with ", also the official IDs of nodes added by hand (<IDs>)", per screen "S1:
//   <IDs>; S2: <IDs>" with repeats), fix "I will fix it in Figma". A finding without a choice stops Submit:
//   div#ap-gate lists "N findings not answered on S1: <nodes> → Go to" and, when some are answered and none conflict,
//   button#ap-anyway "Submit the answered ones anyway" (the others stay open for the next check); a screen with both a
//   rebuild and a keep (repeats count on their own screen; keeps saved earlier, from GET /allowlist, count too: "…
//   (kept on an earlier Submit, in the allowlist)") is named "S1: rebuilding the screen drops the kept edit on <node>",
//   and a keep on a screen of the unused rebuild.json (GET /rebuild-info pending, or rebuilt by an earlier Submit of the
//   page) "S1: chosen to rebuild on an earlier Submit (rebuild.json); choose Rebuild or I will fix it in Figma for
//   <node>"; nothing is sent (approve.mjs checks the same and is the authority). Task 5b: when a screen's only conflict
//   is with keeps saved earlier, its first conflict line has button.drop-kept "Rebuild anyway: drop the kept entries for
//   <S>": it Submits again with dropKept: [S] (approve.mjs removes those allowlist entries, backup .bak) and the message
//   starts "Dropped N kept entr(y|ies) on <S> (backup <file>)." Fix round 1 of Task 6b: the conflict of a keep on a
//   screen of the unused rebuild.json has button.cancel-rebuild "Cancel the rebuild of <S>", and "I will fix it in
//   Figma" on such a screen shows div.rebuild-pending "<S> is still chosen for a rebuild on <day>: next.mjs will rebuild
//   it" with the same button (day from GET /rebuild-info at); pressing it Submits with dropRebuild: [S] (approve.mjs
//   removes S from rebuild.json first, then saves the keeps) and the message names "Cancelled the rebuild of <S>."
//   A finding whose screen is in the unused rebuild.json (GET /rebuild-info pending after a reload, or chosen Rebuild in
//   a Submit of the page) is done like a saved one: "Answered: Rebuild from the HTML", span.saved-note "on the list to
//   rebuild from the HTML (rebuild.json)", counted as saved (Submit does not ask for it), with its own
//   button.cancel-rebuild.cancel-done "Cancel the rebuild of <S>": it sends only { approve: [], dropRebuild: [S] }; on
//   success the findings of S open again ("Not answered") and the message is "Cancelled the rebuild of <S>. Its
//   findings need a choice again."
//   Body: { approve: [keep entries, with the repeats], rebuild?: { screens, components: [] }, fix?: n, dropKept?: [S],
//   dropRebuild?: [S] }; the reply's next step is shown.
//   Choices survive a reload in localStorage 'vd-approve:<path>' ({ [anchor]: { v, r } }) until a Submit saves them.
import { fileLock } from './page-lock.mjs';
import { PAGE_TOKENS } from './page-tokens.mjs';
import { BRAND_HEAD, BRAND_FOOT, BRAND_CSS, brandTitle } from './brand.mjs';

// Crop jobs: imgs = PNG buffers (device scale 2, clipped to the screen root); window in CSS px relative to the root.
const DSF = 2;
const PAD = 8;
const MAX_OUT = 640; // device px: wider crops are scaled down
const MIN_OUT = 200; // device px: narrower item crops are enlarged (up to 4x, nearest neighbour)

async function cropInPage({ imgs, jobs }) {
  const ims = await Promise.all(imgs.map(async (b64) => {
    const im = new Image(); im.src = `data:image/png;base64,${b64}`; await im.decode(); return im;
  }));
  return jobs.map((j) => {
    const im = ims[j.img], s = j.dsf, [x, y, w, h] = j.win;
    let out = j.scale;
    if (j.minOut) out = Math.max(out, Math.min(4, j.minOut / Math.max(1, w * s))); // small nodes: enlarge, crisp
    out = Math.min(out, j.maxOut / Math.max(1, w * s));
    const cw = Math.max(1, Math.round(w * s * out)), ch = Math.max(1, Math.round(h * s * out));
    const c = document.createElement('canvas'); c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, cw, ch);
    ctx.imageSmoothingEnabled = out < 1;
    ctx.drawImage(im, x * s, y * s, w * s, h * s, 0, 0, cw, ch);
    if (j.mark) {
      const [mx, my, mw, mh] = j.mark, k = s * out;
      ctx.strokeStyle = 'rgba(230, 0, 160, 0.9)'; ctx.lineWidth = 1;
      ctx.strokeRect(Math.round((mx - x) * k) - 1.5, Math.round((my - y) * k) - 1.5, Math.round(mw * k) + 3, Math.round(mh * k) + 3);
    }
    return c.toDataURL('image/png');
  });
}

// jobs: [{ png (Buffer), win, mark?, scale? (1 = device pixels), minOut?, maxOut? (device px) }] -> data URIs, in order
export async function cutImages(browser, jobs) {
  if (!jobs.length) return [];
  const bufs = [], index = new Map();
  const ref = (b) => { if (!index.has(b)) { index.set(b, bufs.length); bufs.push(b); } return index.get(b); };
  const js = jobs.map((j) => ({ img: ref(j.png), win: j.win, mark: j.mark || null, dsf: DSF, scale: j.scale ?? 1, minOut: j.minOut ?? 0, maxOut: j.maxOut ?? MAX_OUT }));
  const page = await browser.newPage();
  try {
    await page.setContent('<!doctype html><html><body></body></html>');
    return await page.evaluate(cropInPage, { imgs: bufs.map((b) => Buffer.from(b).toString('base64')), jobs: js });
  } finally { await page.close(); }
}

const union = (a, b) => {
  const rs = [a, b].filter(Boolean);
  const x0 = Math.min(...rs.map((r) => r[0])), y0 = Math.min(...rs.map((r) => r[1]));
  const x1 = Math.max(...rs.map((r) => r[0] + r[2])), y1 = Math.max(...rs.map((r) => r[1] + r[3]));
  return [x0 - PAD, y0 - PAD, x1 - x0 + 2 * PAD, y1 - y0 + 2 * PAD];
};

function nodeIndex(tree) {
  const m = new Map();
  const walk = (n) => { m.set(n.id, n); (n.kids || []).forEach(walk); };
  walk(tree);
  return m;
}

export function describeNode(n) {
  if (!n) return '';
  const cls = n.cls ? `.${String(n.cls).trim().split(/\s+/).join('.')}` : '';
  const text = n.runs ? n.runs.map((r) => r.t || '').join('').replace(/\s+/g, ' ').trim() : '';
  return `${n.tag || n.kind || ''}${cls}${text ? ` "${text.length > 40 ? `${text.slice(0, 40)}…` : text}"` : ''}`;
}

export async function screenView(browser, file, entry, g, summary, over = {}) {
  const { screen, report } = entry;
  const idx = nodeIndex(screen.tree);
  const flagsOf = (id) => report.flags.filter((f) => f.id === id).map((f) => `${f.kind}${f.detail ? ` (${f.detail})` : ''}`);
  const items = [];
  // R90: whether the user may approve an open finding here (pipeline.gate: a norm root only on a real-Figma check and
  // not from the record check or the norm layout; a crop linked to a root only with that root)
  const approvable = (kind, x, linked) => (kind === 'root' ? x.layer !== 'norm' || (!!report.figmaReal && !x.recordCheck && !x.on) : !linked);
  // R96: a crop or root the normalisation explains comes from an answer, not from the build: the records on the node and
  // its subtree (entry.target.applied) are named so the user can change that answer instead of approving the picture
  const recs = (entry.target && entry.target.applied) || [];
  const num = (v) => (typeof v === 'number' ? `${Math.round(v * 100) / 100}` : JSON.stringify(v));
  const causeRecs = (kind, x) => {
    // a crop measured on the norm layout proxy names every record in its subtree; a root only when the norm explains it
    if (!(kind === 'crop' ? !!entry.normLayout || x.sizeExplainedBy === 'norm' : kind === 'root' && x.explainedBy === 'norm')) return [];
    const id = String(x.id);
    return recs.filter((a) => String(a.node) === id || String(a.node).startsWith(`${id}.`));
  };
  const normCause = (kind, x) => [...new Set(causeRecs(kind, x).map((a) => `${a.node} ${a.prop} ${num(a.from)} → ${num(a.to)} (${a.code})`))];
  // R97: the entry ids behind it, for the per-answer summary (answerImpact)
  const normEntries = (kind, x) => [...new Set(causeRecs(kind, x).map((a) => a.entry))];
  // a crop on a node that carries a data finding, or whose container or child does (a value the build cannot carry,
  // e.g. text-shadow not drawn): the pixels differ because of that value, which always fails; approving the picture
  // changes nothing, so the item names the value to fix in the HTML instead of offering an approve box
  const near = (a, b) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
  const dataOn = (kind, x) => (kind === 'crop' ? [...new Set(report.data.filter((d) => near(String(d.id), String(x.id)))
    .map((d) => `${d.prop || d.kind} ${d.actual || ''}`.trim()))] : []);
  const add = (kind, x, proxyName, allowedBy, linked = false) => {
    const i = x.width === 'A' ? 0 : 1, n = idx.get(x.id);
    const src = n ? (i ? n.rB : n.rA) : null;
    // plan 3 Task 7: over = { [kind]: entry key } shows that kind on another proxy (figma.mjs: the Figma readback)
    const pn = over[kind] && entry[over[kind]] ? over[kind] : proxyName;
    const P = entry[pn][x.width];
    const box = P && P.boxes[x.id];
    const isFig = !!entry.figma && entry[pn] === entry.figma;
    const dataCause = allowedBy ? [] : dataOn(kind, x);
    items.push({
      kind, id: x.id, width: x.width, node: describeNode(n), proxy: isFig ? (over.label || 'Figma') : pn === 'layout' ? 'layout proxy' : pn === 'normLayout' ? 'normalised layout proxy' : pn === 'norm' ? 'normalised proxy' : 'modelled proxy',
      src, box, x, allowedBy, flags: flagsOf(x.id), approvable: !allowedBy && !dataCause.length && approvable(kind, x, linked), dataCause, normCause: normCause(kind, x), normEntries: normEntries(kind, x),
      job: (src || box) && P && P.png ? { win: union(src, box), i, P } : null, // no image: the Figma screenshot is at A only
    });
  };
  // R66: a root of layer 'norm' is shown on the normalised proxy
  for (const r of g.open.roots) add('root', r, r.layer === 'norm' && entry.norm ? 'norm' : 'layout');
  for (const r of g.allowed.roots) add('root', r, 'layout', r.allowedBy);
  for (const a of g.open.approvals) add('approval', a, 'proxy');
  for (const a of g.allowed.approvals) add('approval', a, 'proxy', a.allowedBy);
  // R101: a screen edited by hand in Figma: one item for the whole frame (no readback, nothing to crop)
  const edItem = (x, allowedBy) => items.push({ kind: 'edited', id: x.id, width: 'A', node: 'the screen frame in Figma', proxy: 'Figma', src: null, box: null, x, allowedBy,
    flags: [], approvable: !allowedBy, normCause: [], normEntries: [], job: null });
  for (const x of (g.open && g.open.edited) || []) edItem(x);
  for (const x of (g.allowed && g.allowed.edited) || []) edItem(x, x.allowedBy);
  // R96: a crop is shown on the proxy verify measured it on: the norm layout proxy when the screen has one (the plain
  // layout proxy can look like the source while the measured picture differs)
  const cp = entry.normLayout ? 'normLayout' : 'layout';
  for (const c of g.open.crops) add('crop', c, cp);
  for (const c of g.allowed.crops) add('crop', c, cp, c.allowedBy);
  // M1: crop fails on an unexplained size root (R44) are listed too; they pass or fail with that root
  for (const c of g.open.cropsLinked || []) add('crop', c, cp, undefined, true);
  for (const c of g.allowed.cropsLinked || []) add('crop', c, cp, `with the layout error on ${c.root}`);

  const jobs = [];
  for (const it of items) {
    if (!it.job) continue;
    it.srcImg = jobs.push({ png: screen.png[it.job.i], win: it.job.win, mark: it.src, minOut: MIN_OUT }) - 1;
    it.simImg = jobs.push({ png: it.job.P.png, win: it.job.win, mark: it.box, minOut: MIN_OUT }) - 1;
  }
  const thumbs = [];
  if (screen.pngOriginal) {
    const win = [0, 0, screen.W[0], screen.H[0]];
    thumbs.push(jobs.push({ png: screen.pngOriginal, win, scale: 0.5, maxOut: 480 }) - 1);
    thumbs.push(jobs.push({ png: screen.png[0], win, scale: 0.5, maxOut: 480 }) - 1);
  }
  const urls = await cutImages(browser, jobs);
  for (const it of items) {
    if (it.srcImg != null) { it.srcImg = urls[it.srcImg]; it.simImg = urls[it.simImg]; }
    delete it.job;
  }
  const modelSubs = report.flags.filter((f) => f.kind === 'fontSubstitution').map((f) => ({ id: f.id, node: describeNode(idx.get(f.id)), detail: f.detail }));
  return {
    file, summary, items,
    data: report.data.map((d) => ({ ...d, node: describeNode(idx.get(d.id)) })),
    unchecked: report.unchecked.map((id) => ({ id, reason: report.uncheckedReasons[id], node: describeNode(idx.get(id)) })),
    skipped: report.skipped,
    norm: {
      fontSubs: screen.fontSubs || [], modelSubs, lineHeight: screen.norm ? screen.norm.lineHeight : null,
      original: thumbs.length ? urls[thumbs[0]] : null, measured: thumbs.length ? urls[thumbs[1]] : null,
    },
    mutations: entry.mutations || null,
    W: screen.W, widen: screen.widen, tol: report.tol || null,
    // plan 10: a screen read from Figma (pipeline-figma.mjs): nothing was verified in a browser
    ...(report.figmaSource ? { figmaSource: { absFrames: report.absFrames || [], notes: report.notes || [], shot: report.shot || null } } : {}),
  };
}

// ---------------- rendering ----------------
// Every number is shown with its unit (px, %, /255, KB). Deltas are proxy minus source: [dx, dy, dw, dh] in CSS px.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const r2 = (v) => Math.round(v * 100) / 100;
const num = (v) => (v == null ? '' : Number.isInteger(v) ? String(v) : String(r2(v)));
const px = (v) => `${num(v)} px`;
const pct = (r) => `${Math.round((r || 0) * 1000) / 10}%`;
const kb = (bytes) => `${Math.round((bytes || 0) / 100) / 10} KB`; // 1 KB = 1000 bytes, as the 50 KB payload limit
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const counts = (o) => Object.entries(o || {}).map(([k, v]) => `${esc(k)} ${v}`).join(', ');
const anchor = (v) => `s-${esc(v.file)}-${esc(v.summary.screen)}`.replace(/[^A-Za-z0-9_-]/g, '_');
const itemAnchor = (v, it) => `${anchor(v)}-${it.kind}-${it.id}-${it.width}`.replace(/[^A-Za-z0-9_-]/g, '_');
const shortNode = (node) => String(node || '').split(' "')[0];
const screenName = (v) => `${v.file} · ${v.summary.screen}`;

const DIRS = [['moved left', 'moved right'], ['moved up', 'moved down'], ['narrower by', 'wider by'], ['shorter by', 'taller by']];
// [dx, dy, dw, dh] -> "moved left 0.61 px, taller by 2 px" (components that round to 0 are left out)
export function describeDelta(d) {
  if (!Array.isArray(d)) return '';
  const parts = d.map((v, i) => (r2(v) === 0 ? null : `${DIRS[i][v < 0 ? 0 : 1]} ${px(Math.abs(v))}`)).filter(Boolean);
  return parts.length ? parts.join(', ') : 'no change';
}

const widthLabel = (v, w) => {
  const W = v.W && v.W[w === 'A' ? 0 : 1];
  return `at width ${esc(w)}${W != null ? ` (${px(W)})` : ''}`;
};
const boxText = (b) => (Array.isArray(b) ? `at (${num(b[0])}, ${num(b[1])}) px, ${num(b[2])} × ${num(b[3])} px` : 'no box');
const AXES = { x: 'horizontal position', y: 'vertical position', w: 'width', h: 'height' };

function itemNumbers(v, it) {
  const x = it.x, at = widthLabel(v, it.width);
  if (it.kind === 'root') {
    return `Layout delta (rebuilt layout proxy vs source page): ${describeDelta(x.delta)}, ${at}.` +
      (x.why && x.why.length ? ` Off on: ${esc(x.why.map((a) => AXES[a] || a).join(', '))}.` : '') +
      (x.adjacency ? ` Positioned after <code>${esc(x.adjacency)}</code>, which moved.` : '') +
      (x.explainedBy ? ` Explained by ${esc(x.explainedBy)}.` : '');
  }
  if (it.kind === 'edited') {
    return `Edited by hand in Figma, so it was kept and not compared with the HTML. Approve to keep the edit: this screen then passes without a comparison until it is edited again. Or rebuild it from the HTML (the edit is lost): <code>figma.mjs plan --force ${esc(v.summary.screen)}</code>, then send.`;
  }
  if (it.kind === 'approval') {
    const tol = v.tol && v.tol.model != null ? ` over the tolerance of ${px(v.tol.model)}` : ' over the model tolerance';
    return `Model delta (Figma model vs layout proxy): ${describeDelta(x.delta)}, ${at}; total ${px(x.magnitude)},${tol}.` +
      (x.drift ? ' This is the largest accumulated difference on the screen (small steps adding up).' : '');
  }
  return `${pct(x.ratio)} of pixels differ; largest colour difference ${num(x.peak)}/255; ${px(x.diff)} differ, ${at}.` +
    (x.root ? ` This mismatch is caused by the layout error on <code>${esc(x.root)}</code> (its size changed): it passes or fails with that error.` : '');
}

const KIND_TITLE = {
  root: 'Unexplained layout errors (plugin bug)',
  approval: 'Figma-model differences (approve if fine)',
  crop: 'Image mismatches (crop fails)',
};

// key of a finding for grouping across screens: same file, node id, node fingerprint (tag, class, text: describeNode),
// kind, width, numbers (rounded to 0.01) and status (R52: an open finding is never a repeat of an allowlisted one)
const findingKey = (v, it) => {
  const x = it.x;
  const n = it.kind === 'crop' ? [x.ratio, x.diff, x.peak] : [...(x.delta || []), x.magnitude ?? ''];
  return [v.file, it.id, it.node || '', it.kind, it.width, it.allowedBy ? 'allowed' : 'open', ...n.map((k) => (typeof k === 'number' ? r2(k) : k))].join('|');
};

function groupRepeats(screens) {
  const first = new Map(), refs = new Map(), also = new Map(), rebuildAlso = new Map();
  for (const v of screens) {
    for (const it of v.items) {
      const k = findingKey(v, it);
      if (!first.has(k)) { first.set(k, { v, it }); continue; }
      const f = first.get(k);
      refs.set(it, f);
      if (!also.has(f.it)) also.set(f.it, []);
      also.get(f.it).push(v);
      // plan 8: a repeat with an approve box follows the original's choice: Rebuild rebuilds its screen too
      if (it.approvable) rebuildAlso.set(f.it, [...(rebuildAlso.get(f.it) || []), v.summary.screen]);
    }
  }
  return { refs, also, rebuildAlso };
}

// R90: the approve box of an open finding (report.html served by approve.mjs: Submit writes it into the allowlist)
// R101: an approval explained by the Figma model (verify: a model root over tolModel) is "small" up to
// APPROVE_SMALL_PX (the bar's bulk tick takes it) and "large" over APPROVE_LARGE_PX (marked, never bulk-ticked: it is
// ticked one by one after a look). Measured on a 20-screen project: 46 of 46 such approvals were 2 to 3.97 px.
export const APPROVE_SMALL_PX = 4, APPROVE_LARGE_PX = 8;
export function approveSize(it) {
  if (it && it.normCause && it.normCause.length) return Number(it.x && it.x.magnitude) > APPROVE_LARGE_PX ? 'large' : ''; // R96: never bulk
  const m = it && it.kind === 'approval' && it.x && it.x.explainedBy === 'figmaModel' ? Number(it.x.magnitude) : NaN;
  if (!(m >= 0)) return it && it.kind === 'approval' && it.x && Number(it.x.magnitude) > APPROVE_LARGE_PX ? 'large' : '';
  return m <= APPROVE_SMALL_PX ? 'small' : m > APPROVE_LARGE_PX ? 'large' : '';
}
const approveData = (v, it) => `data-file="${esc(v.file)}" data-screen="${esc(v.summary.screen)}" data-akind="${esc(it.kind)}" data-node="${esc(it.id)}" data-width="${esc(it.width)}"`;
function approveBox(v, it, pic = true, fig = false) {
  if (it.approvable && fig) return figApproveBox(v, it, pic, fig);
  if (it.approvable) {
    const size = approveSize(it);
    // R119: "look at the pictures" only where there are pictures
    const look = pic ? 'Look at the pictures before you tick it' : 'There is no picture of it: judge it by the numbers above';
    return `<div class="approve${size === 'large' ? ' large' : ''}" ${approveData(v, it)} data-anchor="${itemAnchor(v, it)}"${size ? ` data-size="${size}"` : ''}>` +
      (size === 'large' ? `<div class="large-note">Large: ${esc(String(it.x.magnitude))} px, over ${APPROVE_LARGE_PX} px. ${look}; the bulk tick leaves it out.</div>` : '') +
      '<label><input type="checkbox" class="ap"> approve</label> <input type="text" class="reason" maxlength="500" placeholder="reason (optional): why this difference is fine"></div>';
  }
  if (it.dataCause && it.dataCause.length) {
    return `<div class="approve none blocked">Cannot be approved: the difference comes from ${it.dataCause.slice(0, 3).map((c) => `<code>${esc(c)}</code>`).join(', ')}` +
      `${it.dataCause.length > 3 ? ` and ${it.dataCause.length - 3} more` : ''} (see the data findings). Change that in the HTML, then run the check again.</div>`;
  }
  if (!it.allowedBy && it.kind === 'root') return '<div class="approve none">Cannot be approved: a layout error the plugin must explain (plugin bug).</div>';
  if (!it.allowedBy && it.x.root) return `<div class="approve none">Approved together with the layout error on <code>${esc(it.x.root)}</code>.</div>`;
  return '';
}

// plan 8: the Figma report's decision on a finding (see the header): keep / rebuild / fix as radio choices
const FIG_CHOICES = [
  ['keep', 'Keep the Figma version', 'the finding passes as it is in Figma (saved in the allowlist)'],
  ['rebuild', 'Rebuild from the HTML', 'the screen is built again from the HTML (figma.mjs plan --force, then send)'],
  ['fix', 'I will fix it in Figma', 'nothing is saved: after your fix, take new shots, scan and run the check again'],
];
// the warning of Rebuild: every screen it rebuilds (the finding's own and those it repeats on); the page's script writes
// the same sentence and fills span.lost from GET /rebuild-info
const rebuildWarn = (screens) => (screens.length === 1 ? `Rebuilds the whole screen ${screens[0]}: every hand edit on it is lost`
  : `Rebuilds the whole screens ${screens.join(', ')} (the finding repeats there): every hand edit on them is lost`);
function figApproveBox(v, it, pic, g) {
  const size = approveSize(it), a = itemAnchor(v, it);
  const screens = [...new Set([v.summary.screen, ...((g && g.rebuildAlso && g.rebuildAlso.get(it)) || [])])];
  const look = pic ? 'Look at the pictures before you choose' : 'There is no picture of it: judge it by the numbers above';
  const opt = ([val, label, cons]) => `<label class="opt"><input type="radio" name="ap-${a}" value="${val}"> <span>${label}</span><span class="cons">${cons}</span></label>` +
    (val === 'keep' ? '<input type="text" class="reason" maxlength="500" placeholder="reason (optional): why the Figma version is fine" hidden>' : '') +
    (val === 'rebuild' ? `<p class="rebuild-warn" hidden>${esc(rebuildWarn(screens))}<span class="lost"></span></p>` : '');
  return `<div class="approve fig open${size === 'large' ? ' large' : ''}" ${approveData(v, it)} data-anchor="${a}"${size ? ` data-size="${size}"` : ''}>` +
    (size === 'large' ? `<div class="large-note">Large: ${esc(String(it.x.magnitude))} px, over ${APPROVE_LARGE_PX} px. ${look}; the bulk choice leaves it out.</div>` : '') +
    `<p class="aq">Your decision <span class="qstate">Not answered</span></p><div class="opts" role="radiogroup" aria-label="What to do with ${esc(it.id)}">${FIG_CHOICES.map(opt).join('')}</div></div>`;
}

// R97: which normalisation entries are named by findings that still fail (open, not allowlisted) -> one row per
// entry id: { entry, screens (sorted), findings }. views = screenView results of one file.
export function answerImpact(views) {
  const by = new Map();
  for (const v of views) for (const it of v.items) {
    if (it.allowedBy || !it.normEntries) continue;
    for (const id of it.normEntries) {
      const r = by.get(id) || { entry: id, screens: new Set(), findings: 0 };
      r.screens.add(v.summary.screen); r.findings++;
      by.set(id, r);
    }
  }
  const nat = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
  return [...by.values()].map((r) => ({ ...r, screens: [...r.screens].sort(nat) })).sort((a, b) => b.findings - a.findings || nat(a.entry, b.entry));
}

// R96: the answers behind a difference the normalisation made (screenView normCause)
function normCauseBox(it) {
  if (!it.normCause || !it.normCause.length) return '';
  const list = it.normCause.slice(0, 8).map((c) => `<code>${esc(c)}</code>`).join(', ') + (it.normCause.length > 8 ? `, and ${it.normCause.length - 8} more` : '');
  return `<div class="normcause">Caused by a normalisation answer, not by the build: ${list}. If the right-hand picture looks wrong, change that answer (answer.mjs or vd-rules.json) and run ds again; approve only a change you want.</div>`;
}

function renderItem(v, it, g, pair = null) {
  const ref = g.refs.get(it);
  if (ref) {
    return `<div class="item repeat" data-of="${itemAnchor(ref.v, ref.it)}"${it.approvable ? ` ${approveData(v, it)}` : ''}><code>${esc(it.id)}</code> ${esc(shortNode(it.node))} ${widthLabel(v, it.width)}: ` +
      `same finding as on <a href="#${itemAnchor(ref.v, ref.it)}">${esc(screenName(ref.v))}</a> (repeated across screens).</div>`;
  }
  // `pair`: the same finding on the same node at the other width, shown in this one item (one tick approves both)
  const all = pair ? [it, pair] : [it];
  const others = [...new Set(all.flatMap((x) => g.also.get(x) || []))];
  // R119: Figma is shot at width A only: an item at width B shows the pictures of the same node at the other width
  // (said so in the captions), else says there is none and why
  const withPic = all.filter((x) => x.srcImg);
  const alt = withPic.length ? null : (v.items || []).find((x) => x !== it && x.id === it.id && x.srcImg);
  const pics = withPic.length ? withPic : alt ? [alt] : [];
  const at = alt ? ` - picture at width ${esc(alt.width)}: this width has no picture` : '';
  const cap = (P, b) => `${widthLabel(v, P.width)}, node ${esc(boxText(b))}${at}`;
  const imgs = pics.length
    ? `<div class="pics"><div class="pics-head"><span>HTML page</span><span>Rebuilt: ${esc(pics[0].proxy)}</span><div class="view"><button type="button" class="v-both" aria-pressed="true">Side by side</button><button type="button" class="v-cmp" aria-pressed="false" title="One picture at a time in the same place: click again to switch between the HTML page and the rebuilt picture">Compare</button></div></div>` +
      pics.map((P) => `<div class="pair"><figure><img src="${P.srcImg}" alt="source page ${esc(P.id)} at ${esc(P.width)}"><figcaption>${cap(P, P.src)}</figcaption></figure>` +
        `<figure><img src="${P.simImg}" alt="${esc(P.proxy)} ${esc(P.id)} at ${esc(P.width)}"><figcaption>${cap(P, P.box)}</figcaption></figure></div>`).join('') + '</div>'
    : `<p class="muted">no picture of this node${it.width === 'B' && v.figma ? ' at width B (Figma is shot at width A only)' : ' (no box to crop)'}</p>`;
  const widths = pair ? `at widths A and B (${[it, pair].map((x) => px(v.W[x.width === 'A' ? 0 : 1])).join(', ')})` : widthLabel(v, it.width);
  // the other width's entry rides on this item's tick (APPROVE_JS picked(): [data-twin-of])
  const twinEntry = pair && it.approvable && pair.approvable ? `<span class="twin" hidden data-twin-of="${itemAnchor(v, it)}" ${approveData(v, pair)}></span>` : '';
  const state = it.allowedBy ? ' allowed' : it.dataCause && it.dataCause.length ? ' blocked' : it.approvable ? ' can' : '';
  return `<div class="item${state}" data-kind="${esc(it.kind)}" id="${itemAnchor(v, it)}">` +
    `<div class="head"><span class="node">${esc(it.node)}</span> <span class="at">${widths}</span> <code class="id">${esc(it.id)}</code></div>` +
    all.map((x) => `<div class="nums">${itemNumbers(v, x)}</div>`).join('') +
    (others.length ? `<div class="repeat-note">Repeated across screens: the same finding is also on ${others.map((o) => `<a href="#${anchor(o)}">${esc(screenName(o))}</a>`).join(', ')}.</div>` : '') +
    (it.flags.length ? `<div class="flags">flags: ${esc(it.flags.join('; '))}</div>` : '') +
    (it.allowedBy ? `<div class="ok">allowlisted: ${esc(it.allowedBy)}</div>` : '') + normCauseBox(it) + approveBox(v, it, pics.length > 0, g.figma && g) + twinEntry + imgs + '</div>';
}

// approve boxes a screen shows (the two widths of a node share one; a repeat of another screen has none)
const NO_GROUPS = { refs: new Map(), also: new Map() };
// the groups of one view when the report's groups are not at hand: the Figma report does not pair widths
const noGroups = (v) => (v && v.figma ? { ...NO_GROUPS, figma: true } : NO_GROUPS);
function approveBoxes(v, g, kinds = () => true) {
  return ['root', 'approval', 'crop', 'edited'].filter(kinds)
    .reduce((a, k) => a + pairWidths(v.items.filter((i) => i.kind === k), g).filter(([i]) => i.approvable && !g.refs.get(i)).length, 0);
}

// counts shown to the user are items on the page (one node, widths A and B together); the gate's counts per width
// stay in the "All numbers" table and report.json. Open findings only; without items (a summary alone) the gate count.
function shown(v, kind, fallback, pick = (i) => !i.allowedBy) {
  const its = (v.items || []).filter((i) => i.kind === kind && pick(i));
  return its.length ? pairWidths(its, noGroups(v)).length : fallback || 0;
}

// the same finding on one node at both widths -> [item, its pair at the other width]; a repeat of another screen
// stays a one-line reference, and only items with the same status pair up (both open and approvable alike, or both
// allowlisted by the same entry). The Figma report (plan 8) asks keep / rebuild / fix per entry: no pairs there.
function pairWidths(its, g) {
  if (g.figma) return its.map((it) => [it, null]);
  const out = [], used = new Set();
  for (const it of its) {
    if (used.has(it)) continue;
    const pair = g.refs.get(it) ? null : its.find((x) => x !== it && !used.has(x) && !g.refs.get(x) && x.id === it.id && x.width !== it.width &&
      (x.allowedBy || '') === (it.allowedBy || '') && !!x.approvable === !!it.approvable && approveSize(x) === approveSize(it));
    used.add(it);
    if (pair) used.add(pair);
    out.push([it, pair || null]);
  }
  return out;
}

// one plain sentence on what a screen needs (counts from the summary: the gate's open findings)
export function verdictLine(v) {
  const s = v.summary;
  // R53: a planted error the verifier missed makes any verdict on this screen untrustworthy
  const miss = s.mutation && s.mutation.missed && s.mutation.missed.length ? s.mutation.missed : [];
  const missNote = miss.length ? ` But the mutation check missed ${plural(miss.length, 'planted error', 'planted errors')} (${miss.join(', ')}): the verifier cannot be trusted on this screen.` : '';
  if (s.pass) return (s.allowed ? `Matches (${plural(s.allowed, 'item', 'items')} allowlisted).` : 'Matches.') + missNote;
  return verdictFail(v, s) + missNote;
}

function verdictFail(v, s) {
  const parts = [];
  const nRoot = shown(v, 'root', s.unexplainedRoots), nAppr = shown(v, 'approval', s.needsApproval);
  const nLinked = shown(v, 'crop', s.cropLinked, (i) => !i.allowedBy && i.x && i.x.root), nCrop = shown(v, 'crop', s.crop, (i) => !i.allowedBy && !(i.x && i.x.root));
  if (s.unexplainedRoots) {
    const names = [...new Set(v.items.filter((i) => i.kind === 'root' && !i.allowedBy).map((i) => shortNode(i.node)).filter(Boolean))];
    const list = names.length ? ` (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''})` : '';
    parts.push(`${plural(nRoot, 'layout error', 'layout errors')} the plugin cannot explain${list}`);
  }
  if (s.cropLinked) parts.push(`${plural(nLinked, 'image mismatch', 'image mismatches')} caused by those layout errors`);
  if (s.crop) parts.push(plural(nCrop, 'image mismatch', 'image mismatches'));
  const nData = Object.values(s.data || {}).reduce((a, b) => a + b, 0);
  if (nData) parts.push(plural(nData, 'data finding', 'data findings'));
  if (s.edited === 'open') parts.push('edited by hand in Figma, not compared (approve to keep the edit, or rebuild it with plan --force)');
  else if (s.unchecked) parts.push(`${plural(s.unchecked, 'node', 'nodes')} could not be checked`);
  const sk = (s.skipped || []).filter((k) => !String(k).startsWith('figma-')); // figma-*: readback limits, never failing
  if (sk.length) parts.push(`${plural(sk.length, 'layer', 'layers')} skipped`);
  // other open findings the user may approve here (image mismatches not caused by a data finding)
  const more = approveBoxes(v, noGroups(v), (k) => k !== 'approval');
  const approve = s.needsApproval
    ? `${nAppr === 1 ? '1 Figma-model difference needs' : `${nAppr} Figma-model differences need`} your approval.`
    : more ? `${more === 1 ? '1 item' : `${more} items`} below can be approved if the pictures look fine.` : 'Nothing for you to approve.';
  return (parts.length ? `${parts.join(', ')}. ${approve}` : approve) + (nData ? ' Fix the data findings in the HTML.' : '');
}

function fontReason(f) {
  const r = f.reason;
  if (r === 'version') return "the installed copy differs from the one Figma uses; measured with Figma's version";
  if (r === 'version-failed') return "the installed copy may differ from Figma's, but Figma's version did not load; measured with the installed copy";
  if (r === 'not-in-figma') return `${f.from} is not available in Figma; replaced with ${f.to}`;
  if (r === 'system') return `${f.from} depends on the machine; fixed to ${f.to}`;
  if (r === 'not-loaded') return `the browser could not load ${f.from}; measured with ${f.to}`;
  if (r === 'override-failed') return `${f.to} did not render, so ${f.from} was kept${f.cause ? ` (original reason: ${fontReason({ ...f, reason: f.cause })})` : ''}`;
  return r || '';
}

// plan 10: a screen read from Figma: one width, no browser verify, the frames whose kids Figma places by position
function renderFigmaSource(v) {
  const f = v.figmaSource, s = v.summary, sh = f.shot;
  const out = [`<p class="muted">Source: Figma. Width: ${px(v.W[0])} (one width: there is no second width to test resizing). ${plural(s.total, 'node', 'nodes')}. ` +
    `Figma spec size ${kb(s.specBytes)}${s.payloadOver50k ? ' (over the 50 KB limit)' : ''}. Verify in a browser: not applicable (Figma source).` +
    `${sh ? ` Screen picture: ${esc(sh.file)}${sh.w ? `, ${sh.w} × ${sh.h} px` : ''}${sh.scale ? ` (scale ${sh.scale})` : ''}.` : ''}</p>`];
  out.push(f.absFrames.length
    ? `<h3>Frames without auto layout (${f.absFrames.length})</h3><p>Their children are placed by position, as in Figma: ${f.absFrames.map((id) => `<code>${esc(id)}</code>`).join(', ')}</p>`
    : '<p class="muted">Every frame with children uses auto layout.</p>');
  if (f.notes.length) out.push(`<h3>Notes from the Figma read</h3><ul>${f.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>`);
  return out.join('');
}

function renderScreen(v, g) {
  const s = v.summary;
  const kinds = [...new Set(v.items.map((i) => i.kind))].join(' ');
  const parts = [`<section class="screen ${s.pass ? 'is-pass' : 'is-fail'}" id="${anchor(v)}" data-kinds="${esc(kinds)}"><div class="shead"><h2>${esc(screenName(v))} <span class="badge ${s.pass ? 'pass' : 'fail'}">${s.pass ? 'pass' : 'fail'}</span></h2>`];
  parts.push(`<p class="verdict ${s.pass ? 'pass' : 'fail'}">${esc(verdictLine(v))}</p></div>`);
  const bodyAt = parts.length;
  const stretch = v.W ? r2(v.W[1] - v.W[0]) : null;
  if (v.figmaSource) parts.push(renderFigmaSource(v));
  else parts.push(`<p class="muted">Widths: A = ${px(v.W[0])}, B = ${px(v.W[1])} (stretched by ${px(stretch)} to test resizing${v.widen && v.widen.unsafe ? '; the stretch crosses a breakpoint, so B may use different CSS' : ''}). ` +
    `Checked ${s.checked} of ${plural(s.total, 'node', 'nodes')}. Figma spec size ${kb(s.specBytes)}${s.payloadOver50k ? ' (over the 50 KB limit)' : ''}. ` +
    `Reference: pixel difference ${(s.pixel || []).map((p, i) => `${pct(p)} at ${i ? 'B' : 'A'}`).join(' / ')} (for reference only, not used for pass/fail).</p>`);
  if (v.unchecked.length) parts.push(`<h3>Unchecked</h3><ul>${v.unchecked.map((u) => `<li><code>${esc(u.id)}</code> ${esc(u.node)}: ${esc(u.reason)}</li>`).join('')}</ul>`);
  const skippedReal = v.skipped.filter((k) => !String(k).startsWith('figma-'));
  if (skippedReal.length) parts.push(`<h3>Skipped layers</h3><p>${esc(skippedReal.join(', '))}</p>`);
  if (v.figma) parts.push(renderFigma(v));
  for (const kind of ['root', 'approval', 'crop']) {
    const its = v.items.filter((i) => i.kind === kind);
    if (!its.length) continue;
    const rows = pairWidths(its, g);
    const n = rows.length < its.length ? `${its.length} at ${plural(rows.length, 'node', 'nodes')}` : `${its.length}`;
    parts.push(`<details open data-group="${kind}"><summary><h3>${KIND_TITLE[kind]} (${n})</h3></summary>${rows.map(([it, p]) => renderItem(v, it, g, p)).join('')}</details>`);
  }
  if (v.data.length) {
    parts.push(`<details open class="grp"><summary><h3>Data findings (${v.data.length})</h3></summary><p class="muted">Always fail: change these in the HTML (they cannot be approved).</p><table><tr><th>node</th><th>kind</th><th>expected</th><th>actual</th></tr>` +
      v.data.map((d) => `<tr><td>${esc(d.node)} <code class="id">${esc(d.id)}</code></td><td>${esc(d.kind)}${d.prop ? ` <code>${esc(d.prop)}</code>` : ''}${d.side ? ` ${esc(d.side)}` : ''}</td><td>${esc(d.expected)}</td><td>${esc(d.actual)}</td></tr>`).join('') + '</table></details>');
  }
  const n = v.norm;
  const normAt = parts.length;
  parts.push(n.fontSubs.length
    ? `<table><tr><th>font in the page</th><th>measured with</th><th>why</th></tr>${n.fontSubs.map((f) => `<tr><td>${esc(f.from)}</td><td>${esc(f.to)}</td><td>${esc(fontReason(f))}</td></tr>`).join('')}</table>`
    : '<p>No font substitutions in capture.</p>');
  if (n.modelSubs.length) parts.push(`<p>Substituted by the Figma model: ${n.modelSubs.map((m) => `<code>${esc(m.id)}</code> ${esc(m.detail)}`).join('; ')}</p>`);
  parts.push(`<p>${n.lineHeight == null ? 'Line-height normalisation was not run.'
    : esc(`${plural(n.lineHeight, 'text element', 'text elements')} had line-height: normal; written as exact px because Figma has no 'normal'.`)}</p>`);
  if (n.original) {
    parts.push('<details class="norm-pics"><summary>Before and after normalisation (whole screen, width A)</summary>' +
      `<div class="pair"><figure><img src="${n.original}" alt="before normalisation"><figcaption>Before: original fonts and line heights (width A)</figcaption></figure>` +
      `<figure><img src="${n.measured}" alt="after normalisation"><figcaption>After: as measured (width A)</figcaption></figure></div>` +
      '<p class="muted">Identical = normalisation changed nothing.</p></details>');
  }
  parts.splice(normAt, parts.length - normAt, `<details class="grp"><summary><h3>Normalisation</h3> <span class="muted small">fonts and line heights made measurable</span></summary>${parts.slice(normAt).join('\n')}</details>`);
  if (v.mutations) {
    const m = v.mutations;
    parts.push(`<details open class="grp"><summary><h3>Mutations: planted errors, each must be caught (all caught: ${m.allCaught === null || m.allCaught === undefined ? 'n/a' : m.allCaught ? 'yes' : 'no'})</h3></summary><table><tr><th>planted error</th><th>target</th><th>caught</th><th>caught by</th></tr>` +
      m.results.map((r) => `<tr><td>${esc(r.kind)}</td><td><code>${esc(r.target ?? '')}</code></td><td>${r.caught === null ? `skipped (not applicable: ${esc(r.skipped)})` : r.caught ? 'yes' : 'no'}</td><td>${esc((r.by || []).join(', '))}</td></tr>`).join('') + '</table></details>');
  }
  // a screen that passes with nothing listed: its numbers and normalisation folded away
  const miss = s.mutation && s.mutation.missed && s.mutation.missed.length;
  if (s.pass && !v.items.length && !v.data.length && !v.unchecked.length && !miss) {
    parts.splice(bodyAt, parts.length - bodyAt, `<details class="pass-more"><summary>Details: widths, normalisation</summary>${parts.slice(bodyAt).join('\n')}</details>`);
  }
  parts.push('</section>');
  return parts.join('\n');
}

// plan 3 Task 7 (figma.mjs check): the Figma section of a screen
const FIG_UNREAD = {
  'crop-B': 'image crops at width B (the screenshot is at width A)', effect: 'shadows and background images (effects are not read back)',
  'text-decoration': 'text decoration of runs', 'text-transform': 'text case of runs', svg: 'inline svg markup (only "has vectors" is read back)',
  image: 'image fit, position and source (only the image paint is read back)', 'stroke-style': 'dashed / dotted stroke style (dash pattern not read back)',
};
export function renderFigma(v) {
  const f = v.figma, out = ['<h3>Figma</h3>'];
  const st = f.status === 'skippedEdited' ? 'edited by hand in Figma, kept (skippedEdited): not checked; rerun with --force to overwrite'
    : f.status === 'done' ? `built (frame ${esc(f.root)}, ${esc(f.batch)}), checked as the ${f.role === 'norm' ? 'normalised' : 'modelled'} proxy`
      : f.status === 'failed' ? 'the build failed: not checked' : 'not built yet: not checked';
  out.push(`<p>${st}.${f.readback && f.readback.missing ? ` ${plural(f.readback.missing, 'node was', 'nodes were')} not read back (unchecked).` : ''}` +
    `${f.shot ? ` Screenshot ${esc(f.shot.file)} at scale ${num(f.shot.scale)}${f.shot.rescaled ? ' (rescaled to 2 for the crops)' : ''}.` : ' No screenshot: crops not checked.'}` +
    `${f.extra && f.extra.length ? ` Further copies of this frame in Figma, left alone: ${esc(f.extra.join(', '))}.` : ''}</p>`);
  const pv = f.proxyVsFigma;
  if (pv) {
    out.push(`<p>Proxy vs Figma (Figma box minus ${esc(pv.ref)} proxy box, per node): largest ${['A', 'B'].map((M) => `${pv[M].max == null ? 'n/a' : px(pv[M].max)} at ${M}`).join(', ')}.</p>`);
    const rows = ['A', 'B'].flatMap((M) => pv[M].worst.map((w) => `<tr><td><code>${esc(w.id)}</code></td><td>${M}</td><td>${esc(describeDelta(w.delta))}</td></tr>`));
    if (rows.length) out.push(`<table><tr><th>node</th><th>width</th><th>Figma vs proxy</th></tr>${rows.join('')}</table>`);
  }
  if (f.unread && f.unread.length) out.push(`<p class="muted">Not observable in the Figma readback (listed as skipped figma-*, never failing): ${esc(f.unread.map((k) => FIG_UNREAD[k] || k).join('; '))}.</p>`);
  const en = f.effectsNotRead;
  if (en && en.count) {
    out.push(`<p>${plural(en.count, 'node has an effect', 'nodes have effects')} not read back on Figma — compare the crop / screenshot by eye:</p>` +
      `<ul>${en.nodes.map((x) => `<li><code>${esc(x.id)}</code> ${esc(x.what.join('; '))}</li>`).join('')}</ul>`);
  }
  if (f.fontMissing.length) out.push(`<p>Fonts missing in Figma: ${esc(f.fontMissing.map((m) => `${m.o}: ${m.family} ${m.style} -> ${m.used}`).join('; '))}</p>`);
  if (f.unbound.length) out.push(`<p>Not bound to a variable or style: ${esc(f.unbound.map((u) => `${u.o} ${u.prop} ${u.name} (${u.reason})`).slice(0, 20).join('; '))}${f.unbound.length > 20 ? ' …' : ''}</p>`);
  if (f.errors.length) out.push(`<p>Build errors: ${esc(f.errors.map((x) => `${x.o}: ${x.msg}`).slice(0, 20).join('; '))}</p>`);
  if (f.unsupported.length) out.push(`<p>Values the builder could not carry (unsupported): ${esc(f.unsupported.join(', '))}</p>`);
  return out.join('\n');
}

const HOWTO = `<details class="howto"><summary><strong>How to read this report</strong></summary>
<dl>
<dt>Width A / width B</dt><dd>the screen at its own width (A) and stretched wider (B), to test resizing</dd>
<dt>Layout error</dt><dd>the rebuilt layout differs and the plugin cannot say why: a plugin bug, cannot be approved</dd>
<dt>Figma-model difference</dt><dd>layout right, but Figma cannot model it exactly (e.g. text-height rounding): approve if fine</dd>
<dt>Image mismatch</dt><dd>the pixels of a node differ between the page and the rebuild: approve if fine</dd>
<dt>Data finding</dt><dd>a value the build cannot carry (e.g. text-shadow): always fails, change the HTML</dd>
<dt>Pictures</dt><dd>HTML page left, rebuilt right; the <b>magenta</b> box marks the node; Compare shows them one at a time</dd>
<dt>Left edge of an item</dt><dd><span class="key can"></span> can be approved · <span class="key blocked"></span> cannot (fix the HTML) · <span class="key picked"></span> ticked · <span class="key allowed"></span> <b>yellow</b>: approved before (allowlisted)</dd>
<dt>Normalisation</dt><dd>fonts and 'normal' line heights fixed before measuring, so fonts cause no difference</dd>
<dt>Mutations</dt><dd>planted errors; each must be caught = yes</dd>
<dt>Approve</dt><dd>tick, Submit: entries go into the allowlist (<code>approved: true</code>, old file kept as <code>.bak</code>); run the check again with <code>--allowlist</code>. Page served by <code>node core/approve.mjs --out &lt;this folder&gt; --allowlist &lt;vd-allowlist.json&gt;</code>; an entry stops counting when the difference grows or the node changes</dd>
</dl></details>`;

const CSS = `
${PAGE_TOKENS}
${BRAND_CSS}
*{box-sizing:border-box}
body{margin:0 auto;max-width:1240px;padding:20px 24px 0;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,"Segoe UI",system-ui,Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
h1{font-size:20px;font-weight:700;letter-spacing:-.01em;margin:0}h2{font-size:17px;font-weight:650;letter-spacing:-.01em;margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
h3{font-size:14px;font-weight:600;margin:20px 0 8px}
a{color:var(--accent)}.muted{color:var(--muted)}.small{font-size:12px}
code{font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--code);padding:1px 5px;overflow-wrap:anywhere}
.top{position:sticky;top:0;z-index:6;background:var(--bg);margin:0 -24px;padding:12px 24px 10px;border-bottom:1px solid var(--line)}.top .muted{margin:2px 0 8px}
section.screen,.item{scroll-margin-top:130px}.stats{display:flex;flex-wrap:wrap;gap:8px}
.stat{font-size:13px;color:var(--fg2);background:var(--card);border:1px solid var(--line);padding:4px 12px}.stat b{font-size:14px;color:var(--fg);margin-right:2px}
.stat.ok{background:var(--pass-soft);border-color:transparent}.stat.ok b{color:var(--pass)}.stat.bad{background:var(--fail-soft);border-color:transparent}.stat.bad b{color:var(--fail)}.stat.warn{background:var(--warn-soft);border-color:transparent}.stat.warn b{color:var(--warn)}
button.stat{font:inherit;font-size:13px;cursor:pointer}.stat.filter:hover{border-color:currentColor}.stat.filter[aria-pressed="true"]{outline:2px solid currentColor;outline-offset:1px}
body[data-filter="root"] section.screen:not([data-kinds~="root"]),body[data-filter="root"] .screen>details:not([data-group="root"]):not(.pass-more),body[data-filter="approval"] section.screen:not([data-kinds~="approval"]),body[data-filter="approval"] .screen>details:not([data-group="approval"]):not(.pass-more),body[data-filter="crop"] section.screen:not([data-kinds~="crop"]),body[data-filter="crop"] .screen>details:not([data-group="crop"]):not(.pass-more),body[data-filter="fail"] section.screen.is-pass{display:none}.stats-label{font-size:12px;font-weight:600;color:var(--muted);align-self:center;margin-right:2px}.stats{align-items:center}
.review{margin-left:auto;font:inherit;font-size:13px;font-weight:600;padding:6px 16px;border:1px solid var(--accent);background:var(--accent);color:var(--on);cursor:pointer}.review b{font-size:14px}
.review:hover{filter:brightness(1.08)}.review[aria-pressed="true"]{background:var(--card);color:var(--accent)}.stat .off{font-weight:600}.review.none{background:none;border-color:var(--line2);color:var(--muted);cursor:default;font-weight:500}
table{border-collapse:collapse;margin:8px 0;max-width:100%;font-size:13px}th,td{border-bottom:1px solid var(--line);padding:7px 12px;text-align:left;vertical-align:top}
th{font-size:12px;font-weight:600;color:var(--muted);background:var(--code);border-bottom-color:var(--line2)}
.wrap{overflow-x:auto}
table.brief{width:100%;background:var(--card);border:1px solid var(--line);border-collapse:separate;border-spacing:0;overflow:hidden;box-shadow:var(--shadow);font-size:14px;margin:12px 0}
table.brief th{padding:9px 16px}table.brief td{padding:10px 16px}table.brief tr:last-child td{border-bottom:0}table.brief td.num{font-weight:600}
table.brief td:first-child a{font-weight:600;text-decoration:none}table.brief td:first-child a:hover{text-decoration:underline}
.screen{background:var(--card);border:1px solid var(--line);padding:0 20px 18px;margin:20px 0;box-shadow:var(--shadow);overflow:hidden}
.shead{margin:0 -20px 12px;padding:14px 20px 12px;border-bottom:1px solid var(--line)}.is-fail>.shead{background:var(--fail-soft);border-top:3px solid var(--fail)}.is-pass>.shead{background:var(--pass-soft);border-top:3px solid var(--pass)}
.is-pass>.shead{margin-bottom:8px}.shead h2{font-size:18px}.shead .badge.fail{background:var(--fail);color:var(--on)}.shead .badge.pass{background:var(--pass);color:var(--on)}.shead .verdict{margin:4px 0 0}
.screen>table,.screen>p{max-width:100%}
.badge{font-size:12px;font-weight:600;padding:2px 10px;line-height:18px;display:inline-block}.badge.pass{background:var(--pass-soft);color:var(--pass)}.badge.fail{background:var(--fail-soft);color:var(--fail)}
.verdict{margin:6px 0 4px;font-weight:500}.verdict.pass{color:var(--pass)}.verdict.fail{color:var(--fail)}
.screen>p.muted{font-size:12.5px;margin:4px 0 0}
details>summary{cursor:pointer;list-style:none}details>summary::-webkit-details-marker{display:none}
details>summary::before{content:"";display:inline-block;width:6px;height:6px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(-45deg);margin:0 10px 2px 2px;transition:transform .15s}
details[open]>summary::before{transform:rotate(45deg)}
.screen>details:not(.pass-more){margin-top:18px;border:1px solid var(--line);background:var(--bg);padding:0 14px 4px}
.screen>details:not(.pass-more)>summary{margin:0 -14px;padding:10px 14px;background:var(--code);border-bottom:1px solid var(--line)}.screen>details:not(.pass-more):not([open])>summary{border-bottom:0}
.screen>details>summary h3{display:inline;margin:0;font-size:14px}
.screen>details.grp>table{margin:10px 0;background:var(--card)}.screen>details.grp>p{margin:10px 0}.screen>details.grp .pair{margin-bottom:10px}
details.pass-more{margin-top:8px}details.pass-more>summary,details.more>summary,details.norm-pics>summary{color:var(--muted);font-size:13px;border:0;padding:0}
details.more{margin:4px 0 8px}details.norm-pics{margin:8px 0}
.item{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--line2);padding:14px 16px;margin:12px 0;display:grid;grid-template-columns:minmax(0,1fr);column-gap:28px;align-content:start}
.item>*{grid-column:1}.item.blocked{border-left-color:var(--fail)}.item.can{border-left-color:var(--accent)}
@media (min-width:1100px){.item:has(>.pics){grid-template-columns:minmax(0,1fr) auto}.item>.pics{grid-column:2;grid-row:1/span 20;margin-top:0}}
.item.allowed{border-color:var(--allowline);border-left-color:var(--allowline);background:var(--warn-soft)}.item .ok{color:var(--allow);font-size:13px;margin:4px 0}
.item.picked{border-left-color:var(--pass);background:linear-gradient(90deg,var(--pass-soft),var(--card) 50%)}
.item.saved{border-color:var(--allowline);border-left-color:var(--allowline);background:var(--warn-soft)}
.item.repeat{font-size:13px;color:var(--muted);padding:10px 16px;display:block}.repeat-note{font-size:13px;color:var(--muted);margin:4px 0}
.head{font-size:14px;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px}.head .node{font-weight:600}.head .at{color:var(--muted);font-size:13px}
code.id{background:none;padding:0;color:var(--muted);font-size:11px}
.nums{font-size:13px;color:var(--fg2);margin-top:4px;font-variant-numeric:tabular-nums}.nums+.nums{margin-top:0}.flags{font-size:12px;color:var(--muted);margin-top:4px}
.normcause{font-size:13px;margin:8px 0;padding:8px 12px;border-left:3px solid var(--warn);background:var(--warn-soft)}
.pair{display:flex;flex-wrap:wrap;gap:12px;margin-top:6px}
figure{margin:0;max-width:100%}figure img{display:block;max-width:100%;height:auto;background:var(--img);border:1px solid var(--line);image-rendering:pixelated}
figcaption{font-size:12px;color:var(--muted);margin-top:4px}
.approve{margin:10px 0;font-size:13px;display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.approve label{display:inline-flex;align-items:center;gap:6px;font-weight:600;cursor:pointer;padding:5px 12px;border:1px solid var(--line2);background:var(--card)}
.approve label:has(input:checked){background:var(--pass-soft);border-color:var(--pass);color:var(--pass)}.approve label input{margin:0;accent-color:var(--pass)}
.approve input.reason{flex:1 1 260px;max-width:460px;font:inherit;padding:6px 10px;border:1px solid var(--line2);background:var(--card);color:var(--fg)}
.approve input.reason:focus{outline:2px solid var(--accent-soft);border-color:var(--accent)}
.approve.large{border-left:3px solid var(--fail);padding-left:10px}.approve .large-note{flex-basis:100%;color:var(--fail);font-weight:600}
.approve.none{display:block;color:var(--muted)}.approve.blocked{color:var(--fg2);background:var(--fail-soft);border-left:3px solid var(--fail);padding:8px 12px}
.approve .saved-note{color:var(--allow)}
.pics{margin-top:12px}.pics-head,.pics .pair{display:grid;grid-template-columns:repeat(2,minmax(0,320px));gap:4px 20px;align-items:end}
.pics-head span{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.pics-head .view{grid-column:1/-1;order:-1;margin-bottom:8px;display:flex}
.pics .pair{margin:6px 0 12px;align-items:start}.pics figure img{width:auto;max-width:100%}
.pics.one .pics-head,.pics.one .pair{grid-template-columns:minmax(0,320px)}.pics.one .pics-head span:nth-of-type(2),.pics.one .pair figure:nth-child(2){display:none}
.pics.one.alt .pics-head span:nth-of-type(1),.pics.one.alt .pair figure:nth-child(1){display:none}.pics.one.alt .pics-head span:nth-of-type(2),.pics.one.alt .pair figure:nth-child(2){display:block}.pics.one figure img{cursor:pointer}
.view button{font:inherit;font-size:12px;font-weight:600;padding:4px 12px;cursor:pointer;background:var(--card);color:var(--fg2);border:1px solid var(--line2)}
.view button:first-child{}.view button:last-child{margin-left:-1px}
.view button[aria-pressed="true"]{background:var(--fg);color:var(--bg);border-color:var(--fg);position:relative}
#approvebar{position:sticky;bottom:0;z-index:5;background:var(--card);border-top:1px solid var(--line);box-shadow:0 -4px 12px rgba(16,24,40,.06);padding:10px 24px;margin:16px -24px 0;display:flex;flex-wrap:wrap;gap:10px;align-items:center}
#approvebar strong{font-size:14px}#ap-count{color:var(--fg2);font-size:13px;margin-right:auto}#approvebar label.only{cursor:pointer;font-size:13px;color:var(--fg2);display:inline-flex;gap:6px;align-items:center}
#approvebar button{font:inherit;font-size:13px;font-weight:600;padding:6px 14px;cursor:pointer;border:1px solid var(--line2);background:var(--card);color:var(--fg)}
#approvebar button:hover{border-color:var(--muted)}#ap-submit{background:var(--accent)!important;border-color:var(--accent)!important;color:var(--on)!important}
#approvebar button:disabled{opacity:.5;cursor:not-allowed}
#ap-msg{flex-basis:100%;font-size:13px}#ap-msg:empty{display:none}#ap-msg.err{color:var(--fail)}
body.only-open .screen>details.grp,body.only-open .item:not(.todo),body.only-open details.nothing-left,body.only-open section.screen.nothing-left,body.only-open .screen>p.muted,body.only-open .screen>h3,body.only-open .screen>table,body.only-open .screen>.pair,body.only-open .screen>ul{display:none}
.approve.fig{display:block;border-left:4px solid var(--warn);padding:4px 0 4px 12px}.approve.fig.large{border-left-color:var(--fail)}.approve.fig.answered{border-left-color:var(--pass)}.approve.fig.done{border-left-color:var(--allowline)}
.approve .aq{margin:2px 0 6px;font-weight:600}.approve .qstate{font-weight:400;font-size:12px;margin-left:6px;color:var(--warn)}.approve.answered .qstate{color:var(--pass)}
.approve .opts{display:flex;flex-direction:column;gap:4px}.approve label.opt{display:block;font-weight:600;padding:6px 12px;border:1px solid var(--line2);background:var(--card)}.approve label.opt:has(input:checked){background:var(--pass-soft);border-color:var(--pass)}.approve label.opt input{margin:0 6px 0 0;accent-color:var(--pass)}
.approve label.opt .cons{display:block;margin-left:22px;font-weight:400;font-size:12px;color:var(--muted)}
.approve .rebuild-warn{margin:0 0 4px 22px;color:var(--fail);font-weight:600}.approve .opts input.reason{flex:none;margin:0 0 2px 22px;width:calc(100% - 22px);max-width:none}
#ap-gate:not([hidden]){flex-basis:100%;border:1px solid var(--warn);background:var(--warn-soft);padding:6px 10px;max-height:40vh;overflow:auto}#ap-gate p{margin:2px 0}#ap-gate button.drop-kept,#ap-gate button.cancel-rebuild{margin-left:6px}
.approve .rebuild-pending p{margin:0 0 4px 22px;color:var(--warn)}.approve .rebuild-pending button{margin-left:6px}
#ap-msg code{display:block;margin-top:2px;user-select:all}
.howto{background:var(--card);border:1px solid var(--line);padding:10px 16px;margin:16px 0 0;box-shadow:var(--shadow)}.howto>summary{font-size:14px}.howto dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:10px 0 6px;font-size:13px}.howto dt{font-weight:600}.howto dd{margin:0;color:var(--fg2)}
.key{display:inline-block;width:4px;height:14px;vertical-align:-2px;margin-right:4px}.key.can{background:var(--accent)}.key.blocked{background:var(--fail)}.key.picked{background:var(--pass)}.key.allowed{background:var(--allowline)}
@media (max-width:700px){.howto dl{grid-template-columns:1fr;gap:2px}.howto dd{margin-bottom:6px}}
@media (max-width:700px){body{padding:12px 16px 0}.top{margin:0 -16px;padding:10px 16px 8px}section.screen,.item{scroll-margin-top:190px}#approvebar{gap:8px}#approvebar label.only{order:5;flex-basis:100%;font-size:12px}.screen{padding:14px}#approvebar{margin:16px -16px 0;padding:10px 16px}.pics-head,.pics .pair{grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 10px}}
`;

// pictures: "Side by side" (default) or "Compare": one picture at a time in the same place; each click on Compare (or
// on the picture) switches between the HTML page and the rebuilt picture
const PICS_JS = "(function(){\nfunction set(p,st){p.classList.toggle('one',st>0);p.classList.toggle('alt',st===2);p.dataset.st=st;\np.querySelector('.v-both').setAttribute('aria-pressed',st?'false':'true');var c=p.querySelector('.v-cmp');c.setAttribute('aria-pressed',st?'true':'false');\nc.textContent=st===1?'Compare: HTML page \\u21c4':st===2?'Compare: rebuilt \\u21c4':'Compare';}\ndocument.addEventListener('click',function(e){var t=e.target.closest('.pics .v-both,.pics .v-cmp,.pics.one img');if(!t)return;var p=t.closest('.pics'),st=+(p.dataset.st||0);\nset(p,t.classList.contains('v-both')?0:st===1?2:1);});})();";

// header filters: body[data-filter] = fail | root | approval | crop (CSS hides the rest); one at a time
const VIEW_JS = "(function(){var pills=[].slice.call(document.querySelectorAll('.stat.filter'));pills.forEach(function(x){x.dataset.title=x.title;});\npills.forEach(function(b){b.addEventListener('click',function(){var f=document.body.dataset.filter===b.dataset.filter?'':b.dataset.filter;\nif(f)document.body.dataset.filter=f;else delete document.body.dataset.filter;pills.forEach(function(x){var on=x.dataset.filter===f;x.setAttribute('aria-pressed',on?'true':'false');var e=x.querySelector('.off');if(on&&!e){e=document.createElement('span');e.className='off';e.textContent=' \u00b7 Show all \u2715';x.appendChild(e);}if(!on&&e)e.remove();x.title=on?'Show the whole report again':x.dataset.title;});\nif(f){var first=[].filter.call(document.querySelectorAll('section.screen'),function(x){return x.offsetParent!==null;})[0];if(first)first.scrollIntoView({block:'start',behavior:'smooth'});}});});})();";

// R90: the approve bar (shown when some open finding can be approved). Served by approve.mjs, Submit POSTs
// { approve: [{ file, screen, kind, node, width, reason }] } to ./approve; ticks and reasons survive a reload until saved.
const APPROVE_JS = "(function(){\nvar bar=document.getElementById('approvebar');if(!bar)return;\nvar served=/^https?:$/.test(location.protocol),KEY='vd-approve:'+location.pathname,VKEY='vd-approve-view:'+location.pathname,msg=document.getElementById('ap-msg');\nvar boxes=[].slice.call(document.querySelectorAll('.approve[data-anchor]'));\nvar only=document.getElementById('ap-only'),jump=document.getElementById('ap-jump');\n// the Review button says what a click does: show only what is left, or show everything again\nfunction label(){if(!jump)return;var open=boxes.filter(function(b){return !b.querySelector('.ap').disabled;}).length,on=only.checked,w=open===1?'item':'items';\njump.setAttribute('aria-pressed',on?'true':'false');jump.classList.toggle('none',!open&&!on);\njump.innerHTML=on?'Showing <b>'+open+'</b> '+w+' to review \u00b7 Show all':open?'Review <b>'+open+'</b> '+w+' \u2192':'Nothing left to review';\njump.title=on?'Show the whole report again':'Show only the items left to approve (same as the box in the Approve bar)';}\nfunction say(t,err){msg.textContent=t;msg.className=err?'err':'';}\nfunction load(){try{return JSON.parse(localStorage.getItem(KEY)||'{}');}catch(e){return {};}}\nfunction save(){var o={};boxes.forEach(function(b){var c=b.querySelector('.ap'),r=b.querySelector('.reason');if(!c.disabled&&(c.checked||r.value))o[b.dataset.anchor]={c:c.checked,r:r.value};});try{localStorage.setItem(KEY,JSON.stringify(o));}catch(e){}}\nfunction entry(el,reason){return {file:el.dataset.file,screen:el.dataset.screen,kind:el.dataset.akind,node:el.dataset.node,width:el.dataset.width,reason:reason};}\nfunction keyOf(e){return [e.file,e.screen,e.kind,e.node,e.width].join('|');}\nfunction picked(){var out=[];boxes.forEach(function(b){var c=b.querySelector('.ap');if(!c.checked||c.disabled)return;var r=b.querySelector('.reason').value.trim();out.push(entry(b,r));\n[].forEach.call(document.querySelectorAll('.twin[data-twin-of='+JSON.stringify(b.dataset.anchor)+'],.item.repeat[data-akind][data-of=\"'+b.dataset.anchor+'\"]'),function(x){out.push(entry(x,r));});});return out;}\nfunction markSaved(b,note){var c=b.querySelector('.ap');c.checked=false;c.disabled=true;b.querySelector('.reason').disabled=true;b.parentNode.classList.add('saved');\nif(note&&!b.querySelector('.saved-note')){var s=document.createElement('span');s.className='saved-note';s.textContent=' saved in the allowlist (applies on the next run with --allowlist)';b.appendChild(s);}}\n// items with nothing left to do: allowlisted, saved, repeats, or no approve box (cannot be approved here)\nfunction filter(){var on=only.checked;document.body.classList.toggle('only-open',on);\n[].forEach.call(document.querySelectorAll('section.screen'),function(sec){var left=0;\n[].forEach.call(sec.querySelectorAll('details'),function(d){var its=d.querySelectorAll('.item');if(!its.length)return;var n=0;\n[].forEach.call(its,function(it){var box=it.querySelector('.approve[data-anchor]');var todo=!!box&&!box.querySelector('.ap').disabled;it.classList.toggle('todo',todo);if(todo)n++;});\nd.classList.toggle('nothing-left',!n);left+=n;});\nsec.classList.toggle('nothing-left',!left);});\nlabel();\ntry{localStorage.setItem(VKEY,on?'1':'0');}catch(e){}}\nfunction update(){var n=0;boxes.forEach(function(b){var c=b.querySelector('.ap'),on=c.checked&&!c.disabled;if(on)n++;b.parentNode.classList.toggle('picked',on);});\nvar open=boxes.filter(function(b){return !b.querySelector('.ap').disabled;}).length,all=picked().length;\nlabel();document.getElementById('ap-count').textContent=n+' of '+open+' ticked'+(all>n?' ('+all+' allowlist entries, counting the other width and repeats on other screens)':'')+(open<boxes.length?'; '+(boxes.length-open)+' saved':'');save();filter();}\nvar st=load();boxes.forEach(function(b){var s=st[b.dataset.anchor];if(s){b.querySelector('.ap').checked=!!s.c;b.querySelector('.reason').value=s.r||'';}\nb.querySelector('.ap').addEventListener('change',update);b.querySelector('.reason').addEventListener('input',save);});\ntry{only.checked=localStorage.getItem(VKEY)==='1';}catch(e){}\nonly.addEventListener('change',filter);\nif(jump)jump.addEventListener('click',function(){only.checked=!only.checked;filter();if(only.checked){var f=document.querySelector('.item.todo');if(f)f.scrollIntoView({block:'start',behavior:'smooth'});}});\nvar small=document.getElementById('ap-small'),nSmall=boxes.filter(function(b){return b.dataset.size==='small';}).length;if(!nSmall)small.hidden=true;else small.textContent+=': '+nSmall;\nsmall.addEventListener('click',function(){var n=0,big=0;boxes.forEach(function(b){var c=b.querySelector('.ap');if(c.disabled)return;if(b.dataset.size==='small'&&!c.checked){c.checked=true;n++;}if(b.dataset.size==='large'&&!c.checked)big++;});update();say('Ticked '+n+' small Figma-model differences.'+(big?' '+big+' large ones (red) are left for you to look at.':''));});\ndocument.getElementById('ap-clear').addEventListener('click',function(){boxes.forEach(function(b){b.querySelector('.ap').checked=false;});update();});\ndocument.getElementById('ap-submit').addEventListener('click',function(){var list=picked();if(!list.length){say('Tick at least one item first.',1);return;}\nif(!served){say('This page was opened as a file, so it cannot save. Open it with: node core/approve.mjs --out <this folder> --allowlist <vd-allowlist.json>',1);return;}\nsay('Saving '+list.length+' entries...');\nfetch('./approve',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({approve:list})}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});}).then(function(x){\nif(!x.ok){say('Not saved: '+(x.j.error||'error'),1);return;}\nboxes.forEach(function(b){var c=b.querySelector('.ap');if(c.checked&&!c.disabled)markSaved(b,true);});\ntry{localStorage.removeItem(KEY);}catch(e){}update();\nsay('Saved '+x.j.saved+' entries into '+x.j.path+' ('+x.j.total+' in the file; backup '+x.j.backup+'). Run the check again with --allowlist '+x.j.path+' to update the report.');},function(e){say('Not saved: '+e.message,1);});});\nupdate();\n// served: entries already in the allowlist file (submitted before the report was made again) show as saved\nif(served)fetch('./allowlist').then(function(r){return r.ok?r.json():null;}).then(function(j){if(!j||!j.entries)return;var have={};j.entries.forEach(function(e){have[keyOf(e)]=1;});\nboxes.forEach(function(b){if(have[keyOf(entry(b))])markSaved(b,true);});update();},function(){});\n})();";
const APPROVE_BAR = `<div id="approvebar"><strong>Approve</strong> <span id="ap-count"></span>
<label class="only"><input type="checkbox" id="ap-only"> show only items left to approve</label> <button type="button" id="ap-small">Tick small Figma-model differences (up to ${APPROVE_SMALL_PX} px)</button> <button type="button" id="ap-clear">Clear ticks</button> <button type="button" id="ap-submit"><b>Submit</b></button><span id="ap-msg"></span></div>
<script>${APPROVE_JS.replace(/<\//g, '<\\/')}</script>
${fileLock('node core/approve.mjs --project <vd-project.json>', '#approvebar button,#approvebar input,.approve input,.approve textarea')}
`;

// plan 8: the bar of the Figma report (a decision per finding; see the header). A function, put in the page as source.
function figmaApprovePage() {
  var bar = document.getElementById('approvebar'); if (!bar) return;
  var served = /^https?:$/.test(location.protocol), KEY = 'vd-approve:' + location.pathname, VKEY = 'vd-approve-view:' + location.pathname;
  var msg = document.getElementById('ap-msg'), gate = document.getElementById('ap-gate'), only = document.getElementById('ap-only');
  var boxes = [].slice.call(document.querySelectorAll('.approve[data-anchor]')), lost = {};
  // kept on an earlier Submit (the allowlist) and chosen to rebuild on an earlier Submit (the unused rebuild.json)
  var keptBefore = [], pending = [];
  // Task 5b: screens whose earlier keeps the user chose to drop ("Rebuild anyway"), sent as dropKept
  var dropKept = [];
  // fix round 1 of Task 6b: screens of the pending rebuild.json the user cancels ("Cancel the rebuild of S"), sent as
  // dropRebuild; pendingAt = the day that rebuild was chosen (GET /rebuild-info at)
  var cancelRb = [], pendingAt = null;
  function all(el, sel) { return [].slice.call(el.querySelectorAll(sel)); }
  function say(t, err, cmd) { msg.textContent = t; msg.className = err ? 'err' : ''; if (cmd) { var c = document.createElement('code'); c.textContent = cmd; msg.appendChild(c); } }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  function picked(b) { var r = b.querySelector('input[type=radio]:checked'); return r ? r.value : ''; }
  function done(b) { return b.classList.contains('done'); }
  function repeats(b) { return all(document, '.item.repeat[data-akind][data-of="' + b.dataset.anchor + '"]'); }
  function entry(el, reason) { return { file: el.dataset.file, screen: el.dataset.screen, kind: el.dataset.akind, node: el.dataset.node, width: el.dataset.width, reason: reason }; }
  function keyOf(e) { return [e.file, e.screen, e.kind, e.node, e.width].join('|'); }
  function nodeName(b) { return b.dataset.node + (b.dataset.width === 'B' ? ' at width B' : ''); }
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
  function save() {
    var o = {};
    boxes.forEach(function (b) { var v = picked(b), r = b.querySelector('.reason').value; if (!done(b) && (v || r)) o[b.dataset.anchor] = { v: v, r: r }; });
    try { localStorage.setItem(KEY, JSON.stringify(o)); } catch (e) { /* storage off: choices last until the reload */ }
  }
  function show(b) {
    var r = b.querySelector('input[type=radio]:checked'), v = r ? r.value : '', st = b.querySelector('span.qstate');
    b.classList.toggle('answered', !!v); b.classList.toggle('open', !v);
    st.textContent = v ? 'Answered: ' + r.parentNode.querySelector('span').textContent : 'Not answered';
    b.querySelector('p.rebuild-warn').hidden = v !== 'rebuild';
    b.querySelector('.reason').hidden = v !== 'keep';
  }
  function rebuildScreens(b) {
    var out = [b.dataset.screen];
    repeats(b).forEach(function (x) { if (out.indexOf(x.dataset.screen) < 0) out.push(x.dataset.screen); });
    return out;
  }
  function warnText(b) {
    var sc = rebuildScreens(b), p = b.querySelector('p.rebuild-warn'), one = sc.length === 1;
    var hit = sc.filter(function (s) { return lost[s] && lost[s].length; });
    p.firstChild.nodeValue = one ? 'Rebuilds the whole screen ' + sc[0] + ': every hand edit on it is lost'
      : 'Rebuilds the whole screens ' + sc.join(', ') + ' (the finding repeats there): every hand edit on them is lost';
    p.querySelector('.lost').textContent = !hit.length ? '' : ', also the official IDs of nodes added by hand (' +
      (one ? lost[sc[0]].join(', ') : hit.map(function (s) { return s + ': ' + lost[s].join(', '); }).join('; ')) + ')';
  }
  function cancelBtn(s) {
    var k = document.createElement('button');
    k.type = 'button'; k.className = 'cancel-rebuild'; k.dataset.screen = s; k.textContent = 'Cancel the rebuild of ' + s;
    k.addEventListener('click', function () { if (cancelRb.indexOf(s) < 0) cancelRb.push(s); update(); submit(); });
    return k;
  }
  // "I will fix it in Figma" on a screen still chosen for a rebuild: next.mjs would rebuild it anyway, so say so
  function pendNote(b) {
    var d = b.querySelector('.rebuild-pending');
    if (!d) { d = document.createElement('div'); d.className = 'rebuild-pending'; d.hidden = true; b.appendChild(d); }
    var sc = picked(b) === 'fix' && !done(b) ? rebuildScreens(b).filter(function (s) { return pending.indexOf(s) >= 0 && cancelRb.indexOf(s) < 0; }) : [];
    d.textContent = '';
    sc.forEach(function (s) {
      var p = document.createElement('p');
      p.appendChild(document.createTextNode(s + ' is still chosen for a rebuild on ' + (pendingAt || new Date().toISOString()).slice(0, 10) + ': next.mjs will rebuild it'));
      p.appendChild(cancelBtn(s)); d.appendChild(p);
    });
    d.hidden = !sc.length;
  }
  // what Submit would send, what is missing and the screens both rebuilt and kept
  function collect() {
    var c = { approve: [], screens: [], fix: 0, missing: [], conflicts: [] }, kept = {}, rb = {};
    boxes.forEach(function (b) {
      if (done(b)) return;
      var v = picked(b), els = [b].concat(repeats(b));
      if (!v) { c.missing.push(b); return; }
      if (v === 'keep') {
        var r = b.querySelector('.reason').value.trim();
        els.forEach(function (x) { var e = entry(x, r); c.approve.push(e); (kept[e.screen] = kept[e.screen] || []).push({ node: e.node, b: b }); });
      } else if (v === 'rebuild') {
        els.forEach(function (x) { if (c.screens.indexOf(x.dataset.screen) < 0) c.screens.push(x.dataset.screen); if (!rb[x.dataset.screen]) rb[x.dataset.screen] = b; });
      } else c.fix++;
    });
    c.screens.forEach(function (s) {
      (kept[s] || []).forEach(function (k) { c.conflicts.push({ t: s + ': rebuilding the screen drops the kept edit on ' + k.node, b: k.b }); });
      if (dropKept.indexOf(s) >= 0) return;
      // only keeps saved earlier on this screen (none chosen in this Submit): the conflict offers "Rebuild anyway"
      var drop = (kept[s] || []).length ? null : s;
      keptBefore.forEach(function (e) { if (e.screen === s) c.conflicts.push({ t: s + ': rebuilding the screen drops the kept edit on ' + e.node + ' (kept on an earlier Submit, in the allowlist)', b: rb[s], drop: drop }); });
    });
    Object.keys(kept).forEach(function (s) {
      if (pending.indexOf(s) >= 0 && cancelRb.indexOf(s) < 0) kept[s].forEach(function (k) { c.conflicts.push({ t: s + ': chosen to rebuild on an earlier Submit (rebuild.json); choose Rebuild or I will fix it in Figma for ' + k.node, b: k.b, cancel: s }); });
    });
    return c;
  }
  function line(t, b, drop, cancel) {
    var p = document.createElement('p'), a = document.createElement('a');
    p.appendChild(document.createTextNode(t + ' ')); a.className = 'goto'; a.textContent = '→ Go to'; a.href = '#' + b.dataset.anchor;
    p.appendChild(a);
    if (drop) {
      var k = document.createElement('button');
      k.type = 'button'; k.className = 'drop-kept'; k.dataset.screen = drop; k.textContent = 'Rebuild anyway: drop the kept entries for ' + drop;
      k.addEventListener('click', function () { if (dropKept.indexOf(drop) < 0) dropKept.push(drop); submit(); });
      p.appendChild(document.createTextNode(' ')); p.appendChild(k);
    }
    if (cancel) p.appendChild(cancelBtn(cancel));
    gate.appendChild(p);
  }
  function showGate(c) {
    var by = {}, order = [];
    gate.textContent = '';
    c.missing.forEach(function (b) { var s = b.dataset.screen; if (!by[s]) { by[s] = []; order.push(s); } by[s].push(b); });
    order.forEach(function (s) { line(plural(by[s].length, 'finding') + ' not answered on ' + s + ': ' + by[s].map(nodeName).join(', '), by[s][0]); });
    var offered = {}, offeredC = {};
    c.conflicts.forEach(function (x) {
      line(x.t, x.b, x.drop && !offered[x.drop] ? x.drop : null, x.cancel && !offeredC[x.cancel] ? x.cancel : null);
      if (x.drop) offered[x.drop] = 1; if (x.cancel) offeredC[x.cancel] = 1;
    });
    // some answered, none in conflict: the answered ones can go; the others stay open for the next check
    if (c.missing.length && !c.conflicts.length && c.missing.length < boxes.filter(function (b) { return !done(b); }).length) {
      var p = document.createElement('p'), k = document.createElement('button');
      k.type = 'button'; k.id = 'ap-anyway'; k.textContent = 'Submit the answered ones anyway';
      k.addEventListener('click', function () { submit(true); });
      p.appendChild(k); gate.appendChild(p);
    }
    gate.hidden = !gate.firstChild;
  }
  function markDone(b, note) {
    all(b, 'input').forEach(function (x) { x.disabled = true; });
    b.classList.add('done'); b.parentNode.classList.add('saved');
    if (!b.querySelector('.saved-note')) { var s = document.createElement('span'); s.className = 'saved-note'; s.textContent = note; b.appendChild(s); }
  }
  // M5 (final fixes): a finding of a screen in the unused rebuild.json (after a reload, or rebuilt by a Submit of the
  // page) is on the rebuild list: done, counted as saved, with its own "Cancel the rebuild of <S>" (cancelOnly)
  function pendDone(b) {
    var s = b.dataset.screen, r = b.querySelector('input[value="rebuild"]');
    b.dataset.pendRb = s;
    if (r) r.checked = true;
    show(b); markDone(b, ' on the list to rebuild from the HTML (rebuild.json)');
    if (b.querySelector('button.cancel-done')) return;
    var k = document.createElement('button');
    k.type = 'button'; k.className = 'cancel-rebuild cancel-done'; k.dataset.screen = s; k.textContent = 'Cancel the rebuild of ' + s;
    k.addEventListener('click', function () { cancelOnly(s); });
    b.appendChild(document.createTextNode(' ')); b.appendChild(k);
  }
  function reopen(b) {
    delete b.dataset.pendRb;
    b.classList.remove('done'); b.parentNode.classList.remove('saved');
    all(b, 'input').forEach(function (x) { x.disabled = false; if (x.type === 'radio') x.checked = false; });
    var n = b.querySelector('.saved-note'), k = b.querySelector('button.cancel-done');
    if (n) n.remove(); if (k) { if (k.previousSibling && k.previousSibling.nodeType === 3) k.previousSibling.remove(); k.remove(); }
    show(b);
  }
  // only the cancel is sent (the other choices on the page stay as they are, not sent)
  function cancelOnly(s) {
    if (!served) return;
    say('Saving...');
    fetch('./approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ approve: [], dropRebuild: [s] }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) { say('Not saved: ' + (x.j.error || 'error'), 1); return; }
        var off = x.j.cancelled || [];
        pending = pending.filter(function (p) { return off.indexOf(p) < 0; });
        cancelRb = cancelRb.filter(function (p) { return off.indexOf(p) < 0; });
        boxes.forEach(function (b) { if (b.dataset.pendRb && off.indexOf(b.dataset.pendRb) >= 0) reopen(b); });
        update();
        say('Cancelled the rebuild of ' + off.join(', ') + '. Its findings need a choice again.' + (x.j.next ? ' Next: ' + x.j.next.why : ''), 0, x.j.next && x.j.next.cmd);
      }, function (e) { say('Not saved: ' + e.message, 1); });
  }
  function filter() {
    var on = only.checked;
    document.body.classList.toggle('only-open', on);
    all(document, 'section.screen').forEach(function (sec) {
      var left = 0;
      all(sec, 'details').forEach(function (d) {
        var its = all(d, '.item'), n = 0;
        if (!its.length) return;
        its.forEach(function (it) { var box = it.querySelector('.approve[data-anchor]'), todo = !!box && !done(box); it.classList.toggle('todo', todo); if (todo) n++; });
        d.classList.toggle('nothing-left', !n); left += n;
      });
      sec.classList.toggle('nothing-left', !left);
    });
    try { localStorage.setItem(VKEY, on ? '1' : '0'); } catch (e) { /* view choice not kept */ }
  }
  function update() {
    var open = boxes.filter(function (b) { return !done(b); }), n = open.filter(function (b) { return picked(b); }).length;
    document.getElementById('ap-count').textContent = n + ' of ' + open.length + ' answered' + (open.length < boxes.length ? '; ' + (boxes.length - open.length) + ' saved' : '');
    if (!gate.hidden) showGate(collect());
    boxes.forEach(pendNote);
    save(); filter();
  }
  var st = load();
  boxes.forEach(function (b) {
    var s = st[b.dataset.anchor];
    if (s) { var r = b.querySelector('input[type=radio][value="' + s.v + '"]'); if (r) r.checked = true; b.querySelector('.reason').value = s.r || ''; }
    show(b); warnText(b);
    all(b, 'input[type=radio]').forEach(function (r) { r.addEventListener('change', function () { show(b); update(); }); });
    b.querySelector('.reason').addEventListener('input', save);
  });
  try { only.checked = localStorage.getItem(VKEY) === '1'; } catch (e) { /* default view */ }
  only.addEventListener('change', filter);
  document.getElementById('ap-small').addEventListener('click', function () {
    var n = 0, big = 0;
    boxes.forEach(function (b) {
      if (done(b) || picked(b)) return;
      if (b.dataset.size === 'small') { b.querySelector('input[value="keep"]').checked = true; show(b); n++; }
      if (b.dataset.size === 'large') big++;
    });
    update();
    say('Chose Keep for ' + n + ' small Figma-model mismatch' + (n === 1 ? '' : 'es') + '.' + (big ? ' ' + big + ' large ones (red) are left for you to look at.' : ''));
  });
  document.getElementById('ap-clear').addEventListener('click', function () {
    boxes.forEach(function (b) { if (done(b)) return; all(b, 'input[type=radio]').forEach(function (r) { r.checked = false; }); show(b); });
    update();
  });
  document.getElementById('ap-submit').addEventListener('click', function () { submit(); });
  function submit(anyway) {
    var c = collect();
    if ((c.missing.length && !anyway) || c.conflicts.length) {
      showGate(c);
      say(c.missing.length && !c.conflicts.length ? 'Not sent: ' + plural(c.missing.length, 'finding') + ' without a choice (see the list above); Submit the answered ones anyway, or choose for them.'
        : c.missing.length ? 'Not sent: change the choices in conflict named above; findings without a choice can wait.'
        : 'Not sent: change one of the choices named above' + (gate.querySelector('button.drop-kept') ? ', or rebuild anyway and drop the kept entries.' : gate.querySelector('button.cancel-rebuild') ? ', or cancel the rebuild chosen earlier.' : '.'), 1);
      return;
    }
    gate.hidden = true;
    var cancels = cancelRb.filter(function (s) { return pending.indexOf(s) >= 0 && c.screens.indexOf(s) < 0; });
    if (!c.approve.length && !c.screens.length && !c.fix && !cancels.length) { say('Nothing to submit: every finding is saved.'); return; }
    if (!served) { say('This page was opened as a file, so it cannot save. Open it with: node core/approve.mjs --project <vd-project.json> --figma', 1); return; }
    var body = { approve: c.approve };
    if (c.screens.length) body.rebuild = { screens: c.screens, components: [] };
    if (c.fix) body.fix = c.fix;
    var drops = dropKept.filter(function (s) { return c.screens.indexOf(s) >= 0; });
    if (drops.length) body.dropKept = drops;
    if (cancels.length) body.dropRebuild = cancels;
    say('Saving...');
    fetch('./approve', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        if (!x.ok) { say('Not saved: ' + (x.j.error || 'error'), 1); return; }
        var j = x.j, t = [];
        boxes.forEach(function (b) {
          var v = picked(b);
          if (done(b) || !v) return;
          if (v === 'rebuild') pendDone(b);
          else markDone(b, v === 'keep' ? ' saved in the allowlist (applies on the next check)' : ' you will fix it in Figma');
        });
        var gone = (j.dropped || []).map(function (e) { return e.screen; });
        keptBefore = keptBefore.filter(function (e) { return gone.indexOf(e.screen) < 0; }).concat(c.approve);
        boxes.forEach(function (b) {
          var n = b.querySelector('.saved-note');
          if (done(b) && gone.indexOf(b.dataset.screen) >= 0 && n && /allowlist/.test(n.textContent)) n.textContent = ' kept entry dropped: the screen is rebuilt from the HTML';
        });
        dropKept = [];
        var off = j.cancelled || [];
        pending = pending.filter(function (s) { return off.indexOf(s) < 0; });
        cancelRb = [];
        if (c.screens.length && !pending.length) pendingAt = new Date().toISOString();
        c.screens.forEach(function (s) { if (pending.indexOf(s) < 0) pending.push(s); });
        try { localStorage.removeItem(KEY); } catch (e) { /* nothing kept */ }
        update();
        if (off.length) t.push('Cancelled the rebuild of ' + off.join(', ') + '.');
        if (j.dropped && j.dropped.length) {
          var on = gone.filter(function (s, i) { return gone.indexOf(s) === i; });
          t.push('Dropped ' + j.dropped.length + ' kept entr' + (j.dropped.length === 1 ? 'y' : 'ies') + ' on ' + on.join(', ') + ' (backup ' + j.backup + ').');
        }
        if (j.saved) t.push('Saved ' + j.saved + ' entries into ' + j.path + ' (' + j.total + ' in the file; backup ' + j.backup + ').');
        if (j.rebuild) t.push('Saved the screens to rebuild from the HTML (' + c.screens.join(', ') + ') into ' + j.rebuild + '.');
        if (j.fix) t.push((t.length ? 'You' : 'Nothing saved: you') + ' will fix ' + j.fix + ' in Figma.');
        var why = j.next ? j.next.why : j.rebuild ? 'run figma.mjs plan with --force ' + c.screens.join(' --force ') + ', then send and check again'
          : j.fix ? 'fix it in Figma, then take new shots, scan and run the check again' : 'run the check again with --allowlist ' + j.path;
        say(t.join(' ') + ' Next: ' + why, 0, j.next && j.next.cmd);
      }, function (e) { say('Not saved: ' + e.message, 1); });
  }
  update();
  if (served) {
    // entries already in the allowlist file show as saved; the official hand IDs a rebuild loses fill the warnings
    fetch('./allowlist').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.entries) return;
      var have = {};
      keptBefore = keptBefore.concat(j.entries);
      j.entries.forEach(function (e) { have[keyOf(e)] = 1; });
      boxes.forEach(function (b) { if (!done(b) && have[keyOf(entry(b))]) { b.querySelector('input[value="keep"]').checked = true; show(b); markDone(b, ' saved in the allowlist (applies on the next check)'); } });
      update();
    }, function () {});
    fetch('./rebuild-info').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
      if (!j || !j.lost) return;
      lost = j.lost; pending = pending.concat(j.pending || []); if (j.at) pendingAt = j.at; boxes.forEach(warnText);
      boxes.forEach(function (b) { if (!done(b) && pending.indexOf(b.dataset.screen) >= 0) pendDone(b); });
      update();
    }, function () {});
  }
}
const APPROVE_BAR_FIGMA = `<div id="approvebar"><strong>Decide</strong> <span id="ap-count"></span>
<label class="only"><input type="checkbox" id="ap-only"> show only findings left to decide</label> <button type="button" id="ap-small">Choose Keep for small Figma-model mismatches (up to ${APPROVE_SMALL_PX} px)</button> <button type="button" id="ap-clear">Clear choices</button> <button type="button" id="ap-submit"><b>Submit</b></button><div id="ap-gate" role="alertdialog" aria-label="Findings not answered" hidden></div><span id="ap-msg" role="status"></span></div>
<script>(${String(figmaApprovePage).replace(/<\//g, '<\\/')})();</script>
${fileLock('node core/approve.mjs --project <vd-project.json> --figma', '#approvebar button,#approvebar input,.approve input,.approve textarea')}
`;
const HOWTO_FIGMA_DT = '<dt>Decide</dt><dd>open the page with <code>node core/approve.mjs --project &lt;vd-project.json&gt; --figma</code> and choose for every finding: <b>Keep the Figma version</b> (saved in the allowlist, a reason is optional), <b>Rebuild from the HTML</b> (the whole screen is built again: every hand edit on it is lost) or <b>I will fix it in Figma</b> (nothing is saved). Then press <b>Submit</b>; it names the next step. A finding repeated on other screens gets the same choice there.</dd>';
// the header button of the Figma report: shows only the findings left to decide (the bar's checkbox), again: all
const FIG_JUMP_JS = "(function(){var j=document.getElementById('ap-jump'),o=document.getElementById('ap-only');if(!j||!o)return;var t=j.innerHTML;\nfunction label(){j.setAttribute('aria-pressed',o.checked?'true':'false');j.innerHTML=o.checked?'Showing findings left to decide \\u00b7 Show all':t;}\nj.addEventListener('click',function(){o.checked=!o.checked;o.dispatchEvent(new Event('change'));label();if(o.checked){var f=document.querySelector('.item.todo');if(f)f.scrollIntoView({block:'start',behavior:'smooth'});}});o.addEventListener('change',label);})();";

// components (figma.mjs check with components, plan 3b Task 7): a table of the component variants after the screens'
function renderComponents(c) {
  const rows = c.variants.map((v) => `<tr class="${v.pass ? 'pass' : 'fail'}"><td>${esc(v.key)}</td><td>${esc(v.status)}</td>` +
    `<td>${v.readback ? `${v.readback.nodes - v.readback.missing} of ${v.readback.nodes}` : '-'}</td><td>${v.diffs.length}</td><td>${v.sizes.length}</td>` +
    `<td>${v.errors.length}</td><td>${esc(v.usedBy.join(', ') || '-')}</td><td>${v.edited ? 'edited by hand, kept' : v.pass ? 'pass' : 'fail'}</td></tr>`).join('\n');
  const m = (c.mutations || []).map((x) => `${x.kind} on ${x.target || '-'}: ${x.caught === null ? x.skipped : x.caught ? 'caught' : 'MISSED'}`).join(' · ');
  return `<h2>Components</h2>
<p class="muted">${c.variants.filter((v) => v.pass).length}/${c.variants.length} variants pass · checked against their encoding (no source page of their own); their uses are checked on each screen${m ? ` · planted errors: ${esc(m)}` : ''}</p>
<div class="wrap"><table><tr><th>variant</th><th>status</th><th>nodes read back</th><th>differences from the encoding</th><th>sizes off (over 0.5 px, texts 1 px)</th><th>build errors</th><th>used by screens</th><th>result</th></tr>
${rows}</table></div>`;
}

export function renderReportHtml({ title = 'vuong-design layout report', generated = '', args = {}, screens = [], components = null, sourceFailed = null }) {
  const total = screens.length, passed = screens.filter((v) => v.summary.pass).length;
  const groups = groupRepeats(screens);
  groups.figma = screens.some((v) => v.figma); // plan 8: the Figma report asks keep / rebuild / fix per finding
  const rows = screens.map((v) => {
    const s = v.summary;
    return `<tr class="${s.pass ? 'pass' : 'fail'}"><td><a href="#${anchor(v)}">${esc(screenName(v))}</a></td><td>${s.checked} of ${s.total}</td>` +
      `<td>${s.unexplainedRoots}</td><td>${s.needsApproval}${s.needsApproval ? ` (largest ${px(s.approvalMax)})` : ''}</td><td>${s.crop}</td>` +
      `<td>${counts(s.data) || 0}</td><td>${counts(s.flags)}</td><td>${kb(s.specBytes)}</td><td>${s.payloadOver50k ? 'yes' : 'no'}</td>` +
      `<td>${s.allowed}</td><td>${s.pass ? 'pass' : 'fail'}</td></tr>`;
  }).join('\n');
  // the short table: what each screen needs; every number stays in the full table under "All numbers"
  const brief = screens.map((v) => {
    const s = v.summary, nData = Object.values(s.data || {}).reduce((a, b) => a + b, 0);
    const what = [[shown(v, 'root', s.unexplainedRoots), 'layout error', 'layout errors'], [shown(v, 'approval', s.needsApproval), 'Figma-model difference', 'Figma-model differences'],
      [shown(v, 'crop', s.crop + (s.cropLinked || 0)), 'image mismatch', 'image mismatches'], [nData, 'data finding', 'data findings'], [s.unchecked, 'unchecked node', 'unchecked nodes']]
      .filter(([n]) => n).map(([n, a, b]) => plural(n, a, b)).join(', ');
    const can = approveBoxes(v, groups);
    return `<tr class="${s.pass ? 'pass' : 'fail'}"><td><a href="#${anchor(v)}">${esc(screenName(v))}</a></td><td><span class="badge ${s.pass ? 'pass' : 'fail'}">${s.pass ? 'pass' : 'fail'}</span></td>` +
      `<td>${esc(what) || '<span class="muted">none</span>'}</td><td class="num">${can || '<span class="muted">-</span>'}</td></tr>`;
  }).join('\n');
  const sum = (k) => screens.reduce((a, v) => a + v.summary[k], 0);
  const items = (kind, k) => screens.reduce((a, v) => a + shown(v, kind, v.summary[k]), 0);
  const nRoot = items('root', 'unexplainedRoots'), nAppr = items('approval', 'needsApproval'), nCrop = items('crop', 'crop');
  const toApprove = screens.reduce((a, v) => a + approveBoxes(v, groups), 0);
  // a header number that is not 0 is a button: it shows only that part of the report (VIEW_JS), a second click shows all
  const pill = (f, on, tone, text, title = 'Show only the screens and groups with these findings') => (on
    ? `<button type="button" class="stat filter ${tone}" data-filter="${f}" aria-pressed="false" title="${esc(title)}">${text}</button>`
    : `<span class="stat${f === 'fail' ? ' ok' : ''}">${text}</span>`);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
${BRAND_HEAD}<title>Layout report</title><style>${CSS}</style></head><body>
<header class="top">${brandTitle(esc(title))}<p class="muted small">${esc(generated)}</p>
<div class="stats"><span class="stats-label">Findings:</span>${pill('fail', passed < total, passed === total ? 'ok' : 'bad', `<b>${passed}/${total}</b> screens pass`, 'Show only the screens that fail')}${pill('root', nRoot, 'bad', `<b>${nRoot}</b> layout ${nRoot === 1 ? 'error' : 'errors'}`, 'Unexplained layout errors (a plugin bug): show only these')}${pill('approval', nAppr, 'warn', `<b>${nAppr}</b> Figma-model ${nAppr === 1 ? 'difference' : 'differences'}`)}${pill('crop', nCrop, 'warn', `<b>${nCrop}</b> image ${nCrop === 1 ? 'mismatch' : 'mismatches'}`)}${toApprove
  ? `<button type="button" class="review" id="ap-jump" aria-pressed="false" title="${groups.figma ? 'Show only the findings left to decide (same as the box in the Decide bar)' : 'Show only the items left to approve (same as the box in the Approve bar)'}">${groups.figma ? `Decide <b>${toApprove}</b> ${toApprove === 1 ? 'finding' : 'findings'}` : `Review <b>${toApprove}</b> ${toApprove === 1 ? 'item' : 'items'}`} →</button>`
  : '<span class="review none">Nothing left to review</span>'}</div></header>
${groups.figma ? HOWTO.replace(/<dt>Approve<\/dt><dd>.*?<\/dd>/, HOWTO_FIGMA_DT) : HOWTO}
${sourceFailed && sourceFailed.length ? `<section class="screen is-fail"><h2>Figma screens not read (${sourceFailed.length}) <span class="badge fail">fail</span></h2><p class="verdict fail">These screens failed in source.mjs and are not in this report: run source.mjs again.</p><ul>${sourceFailed.map((f) => `<li>${esc(f.name)} (<code>${esc(f.id)}</code>): ${esc(f.error)}</li>`).join('')}</ul></section>\n` : ''}<div class="wrap"><table class="brief"><tr><th>screen</th><th>result</th><th>findings</th><th>you can approve</th></tr>
${brief}</table></div>
<details class="more"><summary>All numbers and run settings</summary>
<p class="muted">${esc(Object.entries(args).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' '))}</p>
<div class="wrap"><table><tr><th>screen</th><th>nodes checked</th><th>layout errors per width (plugin bug)</th><th>Figma-model differences per width (largest model delta, px)</th><th>image mismatches per width</th><th>data findings (by kind)</th><th>flags (by kind)</th><th>Figma spec size (KB)</th><th>spec over 50 KB</th><th>allowlisted items</th><th>result</th></tr>
${rows}</table></div></details>
${components ? `${renderComponents(components)}\n` : ''}${screens.map((v) => renderScreen(v, groups)).join('\n')}
<script>${PICS_JS}${VIEW_JS}</script>
${BRAND_FOOT}
${screens.some((v) => v.items.some((i) => i.approvable)) ? (groups.figma ? APPROVE_BAR_FIGMA + `<script>${FIG_JUMP_JS}</script>` : APPROVE_BAR) : ''}</body></html>
`;
}
