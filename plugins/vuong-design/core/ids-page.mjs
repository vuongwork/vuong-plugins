// ID review page (plan 6, Task 5): the user looks at the IDs proposed for every screen, answers what the ids step
// could not decide, and presses Submit: that makes every proposed ID official. answer.mjs --ids serves it at /ids.
//
// Answers body (POST /ids/check, /ids/save):
//   { screens: { [code]: { sections: { [old code]: new code }, matches: { [node path]: old ID | 'new' },
//                          deleted: [ID of a gone node, or of a node added by hand to skip], figmaDeleted: [ID deleted in
//                          Figma while still in the HTML], copiesSkipped: ['<ID> [<i>]' list item added by hand to
//                          leave without ID], copyRows: [ID of a node copied by hand that is a row of its original's
//                          list; the ids step runs again], figmaPick: { 'ID' | 'ID [i]': Figma node id that keeps the ID },
//                          loopsDropped: [template ID], loopsAdded: [node ID] (both add to the ledger's),
//                          loops: { dropped: [template ID], added: [node ID] } (the whole state; wins over the two) } },
//     components: { matches: { [key | template path]: C-ID | 'new' }, deleted: [C-ID] } }
// Every key is optional. Only the screens named in body.screens are submitted (spec 8: every ID of that screen becomes
// official; {} submits a screen with no answer); a screen not named, and the components when "components" is absent, are
// left exactly as they are. applyIdsAnswers(ledger, body) -> { ledger, counts, loopsChanged }: ledger = { screens,
//   components } after approve / approveComponents on the submitted ones, counts = what each
//   screen holds then { proposed, official, deleted, pending } and { components, pending }; loopsChanged = a loop
//   answer was given (the ids step must run again to apply it). The input is not changed. Throws IdError.
// saveIdsLedger(dir, ledger) -> [files written]: the ledger files that change are copied to <file>.bak first.
// idsPage({ ledger, report, irScreens, shots, candidates, hand, lost, cmd, title }) -> HTML (spec ID review page §6):
//   shots = { [code]: shotSource result } (ids-shots.mjs; missing: the sketch from the IR), candidates = { [code]:
//   listCandidates } (missing: computed), hand = the decoded hand files { [code]: { nodes } } (tells a node copied by
//   hand from one added), lost = { [code]: [ID] } the official hand IDs a rebuild from the HTML removed (figma state.json
//   lostHand; their "Deleted in Figma" card says the rebuild removed the node, and its wait choice reads "Keep it
//   waiting: the ID stays for a node I add again by hand in Figma"). Structure the page script relies on:
//   - section#todo "Needs your decision (n)" (n = questions not answered, kept up to date) is a table of contents: per
//     screen with questions p.toc[data-screen] "S5: 1 question not answered" + a.goto "→ Go to" (href #q-<n> of its first
//     card not answered; "S5: all answered" when none is left), then div.qgroup[data-components] with the component
//     cards and button.save-cmp (no question: p.none "Nothing to decide."). The cards of a screen are not here: they sit
//     in div.qs of the screen's section.scr, just under its h2. Each question div.q#q-<n>[data-screen][data-kind][data-key]
//     [data-ref] (components: no data-screen; data-ref = how the gate names it: the ID, or kind and name for a match), class open
//     (Not answered, warn border) or answered (green border), with span.qstate ("Not answered" | "Answered: <label>"), its
//     answers as radio choices label.opt > input[type=radio][name="q<n>" (unique on the page)][value] + span (the label)
//     + span.cons (what the choice does), and button.show[data-screen][data-id | data-fid | data-node] (screens only).
//     The page script reads the choice with chosen(q) (the checked radio or null). Value 'wait' ("Decide later: the ID
//     waits") is on the kinds where no answer means the ID waits (match, gone, figmaGone, handGone, pick, cmatch, cgone)
//     and sends nothing; hand, handCopy and rowAdded have none (no answer keeps the node, its ID becomes official on
//     Submit). Kinds and values: match (old ID | 'new'; key = node path), gone / figmaGone / handGone / cgone ('retire';
//     gone: an html node gone from the HTML; handGone: a node added by hand in Figma, deleted there, "Deleted in Figma"),
//     hand ('keep' | 'skip'),
//     handCopy ('keep' | 'skip' | 'tpl' -> loops.added gets data-of, copyRows gets the key; only when the original
//     data-of is a list candidate, else the copy is asked as hand), rowAdded ('keep' | 'skip'; key 'ID [i]'); the nodes
//     inside a copy made by hand get no card of their own: the copy's card names them and carries their IDs in
//     data-below ('skip' sends them to deleted too; 'tpl' retires them through copyRows),
//     pick (Figma node id; each radio and its own button.show carry data-fid; copies named by place from the scan),
//     cmatch (C-ID | 'new'). None: p.none "Nothing to decide."
//   - section#renamed "IDs renamed by the shared design system" (plan 14 Task 14), only when a component of the ledger has
//     formerId: one li per pair "<code>C-Card</code> → <code>C-A2-Card</code>", before the screens.
//   - section.scr[data-screen][data-nids][data-keep-dropped][data-keep-added] per screen (nids = IDs on a node, as the
//     preview counts them; keep-* = loops entries no card shows, sent back unchanged): h2 (code, span.count: IDs and the
//     last preview, span.left: "N to answer" (todo, warn colour; click: scroll to its first open card) | "Nothing left"
//     (done), button.preview, button.save; the h2 sticks under #bar at top var(--bar-h) so Submit stays in view),
//     div.qs, div.cols with div.shot (img of /ids/shot/<code>.png at 1x, else svg.sketch) with
//     div.hl[data-id][data-loop][data-node] per box (lroot l<k>: a list row, cand: a list candidate, b.lab: label),
//     div.hl.pend[data-node] for nodes that wait, div.hl.fid[data-fid] for the copies of a pick question and for the
//     nodes and list rows added or copied by hand (only on a figma-scan picture, from the scan: the box of their Figma id); div.list[data-tpl][data-rows][data-own] per list (rows: node paths of the rows after the
//     first; own: the rows' separate IDs; input.is-list checked = a list; a dropped list unchecked; p.effect;
//     button.unmark when marked by hand);
//     button.pick-on-image, select.addsel (candidates only), ul.marks, button.labels; details.more: input.sec
//     (read only once the section has an official ID), not in Figma yet, last scan, IDs with node paths and Figma ids.
//   - Submit never skips an open question unasked: missing(scope) lists the cards of the Submit's scope with no choice
//     ('wait' is a choice); doSave then shows div#gate (role alertdialog, in #bar): per screen "1 question not answered on
//     S5: <refs> → Go to" (a hand, handCopy or rowAdded ref adds " (kept with its ID if left)": no answer keeps it) and button#gate-anyway "Submit the answered ones anyway" (saves as before) / button#gate-back
//     "Go back" (closes, scrolls to the first card, saves nothing).
//   - openQuestions({ ledger, report, hand }) -> { screens: { [code]: [key] }, components: [key] }: the keys of every card the page
//     shows for that ledger (made by the card builders, so /ids/save counts by the same rules).
//   - After Submit the script keeps a message in sessionStorage 'vd-ids-after' and shows it in #msg after the reload: per screen
//     "S5 still has 1 open question" (joined by "; "), "S5: all answered. Still open: S2 (1), components (2)" when the submitted scope is done but others are not (the numbers are of the whole ledger), "All answered. Next: <why>" + the command in a code element only when nothing is open anywhere (a failed ids rerun shows "The ids step failed: ..." instead), or, when the
//     server saved nothing, "Nothing saved: N question(s) still open", or with none open in the scope "Nothing to submit on
//     S4: no question and no change" (no reload). The numbers and the next step come from the
//     /ids/save reply (open, next). A reply with no open count (open null: the server could not count, openError) says
//     "Saved S5; could not count the open questions: <openError>", never "All answered".
//   - #bar: button#retire-gone (Retire on every unanswered gone / cgone card; hidden when there is none), button#preview-all, button#save, #msg, div#gate, p#unsaved ("Unsaved answers on S2, S3." after a reload). Node paths and Figma ids are shown only inside details.more (the
//     components group has its own details.more.cmp for nodes added by hand); attributes keep them plain. Opened as
//     a file the controls are locked (page-lock.mjs).
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { approve, approveComponents, writeLedger, screenText, componentsText, listCandidates } from './ids-ledger.mjs';
import { IdError, screenCode } from './ids-format.mjs';
import { fileLock } from './page-lock.mjs';
import { screenSize, shotSource } from './ids-shots.mjs';
import { PAGE_TOKENS } from './page-tokens.mjs';
import { BRAND_HEAD, BRAND_FOOT, BRAND_CSS, brandTitle } from './brand.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const strs = (x, what) => {
  if (x === undefined) return [];
  if (!Array.isArray(x) || x.some((v) => typeof v !== 'string')) throw new IdError(`${what} must be a list of IDs`);
  return x;
};
const strMap = (x, what) => {
  if (x === undefined) return {};
  if (!isObj(x) || Object.values(x).some((v) => typeof v !== 'string')) throw new IdError(`${what} must map a name to a text`);
  return x;
};

export function applyIdsAnswers(ledger, body) {
  if (!isObj(body)) throw new IdError('the answers must be an object');
  const sc = body.screens === undefined ? {} : body.screens;
  if (!isObj(sc)) throw new IdError('"screens" must be an object');
  for (const code of Object.keys(sc)) if (!ledger.screens[code]) throw new IdError(`no screen ${code} in the ledger`);
  const out = { screens: {}, components: null };
  const counts = { screens: {}, components: {} };
  let loopsChanged = false;
  for (const [code, L] of Object.entries(ledger.screens)) {
    if (sc[code] === undefined) {
      out.screens[code] = L;
      const n0 = (st) => L.nodes.filter((e) => e.status === st).length;
      counts.screens[code] = { proposed: n0('proposed'), official: n0('official'), deleted: n0('deleted'), pending: (L.pending || []).length };
      continue;
    }
    const a = sc[code];
    if (!isObj(a)) throw new IdError(`${code}: the answers must be an object`);
    const ans = { sections: strMap(a.sections, `${code} sections`), matches: strMap(a.matches, `${code} matches`), deleted: strs(a.deleted, `${code} deleted`), figmaDeleted: strs(a.figmaDeleted, `${code} figmaDeleted`), copiesSkipped: strs(a.copiesSkipped, `${code} copiesSkipped`), copyRows: strs(a.copyRows, `${code} copyRows`), figmaPick: strMap(a.figmaPick, `${code} figmaPick`),
      loopsDropped: strs(a.loopsDropped, `${code} loopsDropped`), loopsAdded: strs(a.loopsAdded, `${code} loopsAdded`) };
    if (ans.loopsDropped.length || ans.loopsAdded.length || ans.copyRows.length) loopsChanged = true;
    // loops: the whole list state { dropped, added } (approve records what was turned on again); changed = differs from the ledger's
    if (a.loops !== undefined) {
      if (!isObj(a.loops)) throw new IdError(`${code} loops must be { dropped, added }`);
      if (ans.loopsDropped.length || ans.loopsAdded.length) throw new IdError(`${code}: loops and loopsDropped/loopsAdded together`);
      ans.loopsDropped = undefined; ans.loopsAdded = undefined;
      ans.loops = { dropped: strs(a.loops.dropped, `${code} loops.dropped`), added: strs(a.loops.added, `${code} loops.added`) };
      const cur = L.loops || {}, same = (x, y) => x.length === (y || []).length && x.every((v) => (y || []).includes(v));
      if (!same(ans.loops.dropped, cur.dropped) || !same(ans.loops.added, cur.added)) loopsChanged = true;
    }
    const R = approve(L, ans);
    out.screens[code] = R;
    const n = (st) => R.nodes.filter((e) => e.status === st).length;
    counts.screens[code] = { proposed: n('proposed'), official: n('official'), deleted: n('deleted'), pending: R.pending.length };
  }
  const cb = body.components === undefined ? null : body.components;
  if (cb !== null && !isObj(cb)) throw new IdError('"components" must be an object');
  const base = ledger.components || { v: 1, components: [], pending: [] };
  out.components = cb === null ? base : approveComponents(base, { matches: strMap(cb.matches, 'components matches'), deleted: strs(cb.deleted, 'components deleted') });
  counts.components = { components: out.components.components.filter((c) => c.status !== 'deleted').length, pending: out.components.pending.length + out.components.components.reduce((n, c) => n + (c.pending || []).length, 0) };
  return { ledger: out, counts, loopsChanged };
}

export function saveIdsLedger(dir, ledger) {
  const files = Object.values(ledger.screens || {}).map((L) => [join(dir, `${L.screen}.json`), screenText(L)]);
  if (ledger.components) files.push([join(dir, '_components.json'), componentsText(ledger.components)]);
  for (const [f, text] of files) if (existsSync(f) && readFileSync(f, 'utf8') !== text) copyFileSync(f, `${f}.bak`);
  return writeLedger(dir, ledger);
}

const inSection = (L, id, code) => id === `${L.screen}-${code}` || String(id).startsWith(`${L.screen}-${code}-`);
const findIr = (n, id) => { if (!n) return null; if (n.id === id) return n; for (const k of n.kids || []) { const f = findIr(k, id); if (f) return f; } return null; };
const live = (e) => e.status !== 'deleted';
const boxOk = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite);
// the box of each Figma node in the last scan (hand-<screen>.json rows [vid, vi, fid, pv, box, ...]), 1x
const scanBoxOf = (handFile) => { const m = new Map(); for (const row of (handFile && handFile.nodes) || []) if (Array.isArray(row) && boxOk(row[4])) m.set(row[2], row[4]); return m; };
const ordinal = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
// copies told apart by where they are: ranked top to bottom, or left to right when they share a row; no box: by number
function copyNames(fids, boxes) {
  const b = fids.map((f) => boxes.get(f));
  if (b.some((x) => !x)) return fids.map((f, i) => `Copy ${i + 1}`);
  const byY = new Set(b.map((x) => x[1])).size === b.length;
  const order = fids.map((f, i) => i).sort((i, j) => (byY ? b[i][1] - b[j][1] : b[i][0] - b[j][0]));
  const name = (r) => (byY ? (r === 1 ? 'the top one' : `${ordinal(r)} from the top`) : (r === 1 ? 'the leftmost one' : `${ordinal(r)} from the left`));
  return fids.map((f, i) => `Copy ${i + 1}, ${name(order.indexOf(i) + 1)}`);
}
const what = (e) => `${esc(e.kind)}${e.name ? ` “${esc(e.name)}”` : ''}`;
const cmpI = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

function sketch(L, irScreen) {
  const { w: W, h: H } = screenSize(irScreen);
  const rect = (path) => { const n = findIr(irScreen.tree, path); return n && boxOk(n.rA) ? n.rA : null; };
  const parts = [];
  let w = W, h = H;
  // a wireframe of the HTML layout under the lists and sections: a thin outline per block, the words of each text (cut
  // to its box width at about 6 px a letter), so the sketch reads as the screen
  const wire = [];
  (function walk(n, top) {
    if (!n) return;
    const r = boxOk(n.rA) ? n.rA : null;
    if (r && !top) {
      if (n.kind === 'text') {
        const t = (n.runs || []).map((x) => x.t || '').join('').replace(/\s+/g, ' ').trim(), max = Math.max(1, Math.floor(r[2] / 6));
        if (t) wire.push(`<text class="wire-t" x="${r[0] + 2}" y="${r[1] + Math.min(r[3], 14) - 3}">${esc(t.length > max ? `${t.slice(0, Math.max(1, max - 1))}…` : t)}</text>`);
      } else wire.push(`<rect class="wire" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"/>`);
      w = Math.max(w, r[0] + r[2]); h = Math.max(h, r[1] + r[3]);
    }
    for (const k of n.kids || []) walk(k, false);
  })(irScreen.tree, true);
  const loops = L.nodes.filter((e) => e.origin === 'html' && e.loop === e.id && e.node != null && live(e));
  loops.forEach((e, i) => {
    for (const p of [e.node, ...(e.copies || []).map((c) => c.node)]) {
      const r = rect(p);
      if (r) { parts.push(`<rect class="loop-rect l${i % 4}" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"/>`); w = Math.max(w, r[0] + r[2]); h = Math.max(h, r[1] + r[3]); }
    }
  });
  for (const [code, s] of Object.entries(L.sections)) {
    const r = rect(s.root);
    if (!r) continue;
    parts.push(`<rect class="sec-rect" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"/><text class="sec-label" x="${r[0] + 4}" y="${r[1] + 14}">${esc(code)}</text>`);
    w = Math.max(w, r[0] + r[2]); h = Math.max(h, r[1] + r[3]);
  }
  // nothing to draw (no node of ir.json has a box): say so where the picture would be
  const empty = !wire.length && !parts.length ? `<text class="none" x="16" y="28">No picture yet, and ir.json has no layout boxes to sketch this screen.</text>` : '';
  if (empty) h = Math.min(h, 60);
  return { w, h, svg: `<svg class="sketch" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="Sketch of ${esc(L.screen)}: the layout, sections and lists (no screen image yet)"><rect class="frame" x="0" y="0" width="${w}" height="${h}"/>${wire.join('')}${parts.join('')}${empty}</svg>` };
}

// ---- the decisions box ----
// one radio choice; the name is given by card() (one per card, unique on the page); cons says what the choice does
const ans = (v, label, cons = '', attrs = '') => `<label class="opt"><input type="radio" name="@q" value="${esc(v)}"${attrs}> <span>${label}</span>${cons ? `<span class="cons">${cons}</span>` : ''}</label>`;
const WAIT = 'Decide later: the ID waits';
const waitAns = () => ans('wait', WAIT, 'Nothing is saved for it; it stays on the list until you decide.');
let qn = 0;
const showBtn = (code, attrs) => `<button type="button" class="show" data-screen="${esc(code)}" ${attrs}>Show on image</button>`;
// one question card; the closing comment marks its end (tests)
// ref: what the gate and the table of contents call the card (plain text; default the key, which is an ID for most kinds)
const card = ({ screen = null, kind, key, ref = null, extra = '', title, body, note = '', answers, show = '' }) => {
  const name = `q${++qn}`;
  return `<div class="q open" id="q-${qn}"${screen != null ? ` data-screen="${esc(screen)}"` : ''} data-kind="${kind}" data-key="${key}"${extra} data-ref="${ref != null ? esc(ref) : key}"><p class="qt">${title} <span class="qstate">Not answered</span></p><p>${body}</p>${note ? `<p class="small muted">${note}</p>` : ''}<div class="answers"><div class="opts" role="radiogroup" aria-label="${esc(title)}">${answers.join('').replace(/name="@q"/g, `name="${name}"`)}</div>${show}</div></div><!--q-->`;
};

function screenQuestions(L, rep, handFile, cands, lost = []) {
  const code = L.screen, out = [];
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  const desc = (id) => { const e = byId.get(id); return `<code>${esc(id)}</code>${e ? ` ${what(e)}` : ''}`; };
  // an uncertain match: one of the old IDs, or new
  const pend = L.pending || [];
  const below = pend.filter((p) => !p.candidates.length).length;
  pend.filter((p) => p.candidates.length).forEach((p, i) => out.push(card({ screen: code, kind: 'match', key: esc(p.node), ref: `${p.kind}${p.name ? ` “${p.name}”` : ''}`, title: 'Changed in the HTML',
    body: `This ${what(p)} changed in the HTML. Is it still the same as one of these?`,
    note: i === 0 && below ? `${below} node(s) below it wait for this answer.` : '',
    answers: [...p.candidates.map((c) => ans(c, `Yes, ${desc(c)}`, `The node keeps ${esc(c)}.`)), ans('new', 'No, it is new', 'The node gets a new ID.'), waitAns()], show: showBtn(code, `data-node="${esc(p.node)}"`) })));
  // gone from the HTML, and deleted by hand in Figma while still in the HTML (figmaDeleted)
  const fg = new Set((rep && rep.figmaGone) || []);
  for (const id of (rep && rep.gone) || []) {
    const e = byId.get(id);
    if (!e || !live(e)) continue;
    if (e.origin === 'figma') {
      // added by hand in Figma, deleted there: it is not in the HTML, so it is never "gone from the HTML". One lost by a
      // rebuild from the HTML (figma.mjs plan --force: state.json lostHand) says so; the choices are the same
      const byRebuild = lost.includes(id);
      out.push(card({ screen: code, kind: 'handGone', key: esc(id), title: 'Deleted in Figma',
        body: byRebuild ? `<code>${esc(id)}</code> was added by hand in Figma; the rebuild of ${esc(code)} from the HTML (figma.mjs plan --force) removed its node.`
          : `<code>${esc(id)}</code> was added by hand in Figma and is now deleted there.`,
        answers: [ans('retire', 'Retire its ID: the node is gone for good; the ID is never given again', 'The ID is retired on Submit.'),
          ans('wait', byRebuild ? 'Keep it waiting: the ID stays for a node I add again by hand in Figma' : 'Keep it waiting: I will put the node back in Figma', 'The ID stays in the ledger and waits for the node.')], show: showBtn(code, `data-id="${esc(id)}"`) }));
      continue;
    }
    const inFig = fg.has(id) && e.origin === 'html' && e.node != null;
    out.push(card({ screen: code, kind: inFig ? 'figmaGone' : 'gone', key: esc(id), title: inFig ? 'Deleted in Figma' : 'Gone from the HTML',
      body: inFig ? `${desc(id)} was deleted in Figma but is still in the HTML.` : `${desc(id)} is gone from the HTML.`,
      note: inFig ? 'Not answered: the ID waits. If the screen is built again from the HTML later (figma.mjs plan --force), the rebuilt node gets a new ID.' : 'Not answered: the ID waits in the ledger. A retired ID is never given again.',
      answers: [ans('retire', 'Retire its ID', inFig ? 'The ID is retired on Submit; the node stays in the HTML and gets a new ID if the screen is built again.' : 'The ID is retired on Submit and is never given again.'), waitAns()], show: showBtn(code, `data-id="${esc(id)}"`) }));
  }
  // nodes added by hand in Figma; a copy of a node of the HTML (the scan saw the original's ID on it) can be a list row
  const vidOf = new Map();
  for (const row of (handFile && handFile.nodes) || []) if (Array.isArray(row) && row[0] && (row[1] === '' || row[1] == null)) vidOf.set(row[2], row[0]);
  // "It is a row of a list" only when the original can be marked as a list (a list candidate)
  const candSet = new Set(cands.map((c) => c.id));
  const gn = new Set((rep && rep.gone) || []);
  const asked = (e) => !!e && e.origin === 'figma' && e.status === 'proposed' && !fg.has(e.id) && !gn.has(e.id);
  const ofOf = (e) => { const o = vidOf.get(e.figma); return o && o !== e.id && byId.has(o) && live(byId.get(o)) && byId.get(o).origin === 'html' && byId.get(o).node != null ? o : null; };
  // the topmost node added by hand above e (itself when its parent was not added by hand); the nodes inside a copy made
  // by hand are named on the copy's card, whose answer covers them
  const top = (e) => { let x = e; for (let n = 0; n < 1000 && asked(byId.get(x.parent)); n++) x = byId.get(x.parent); return x; };
  const inside = new Map();
  for (const e of L.nodes) {
    if (!asked(e)) continue;
    const t = top(e);
    if (t !== e && ofOf(t)) { if (!inside.has(t.id)) inside.set(t.id, []); inside.get(t.id).push(e); }
  }
  const folded = new Set([...inside.values()].flat().map((e) => e.id));
  for (const e of L.nodes) {
    if (!asked(e) || folded.has(e.id)) continue;
    const of = ofOf(e);
    const from = of ? ` (copied by hand from ${desc(of)})` : '';
    const inCopy = e.inCopy ? ` Added in list item ${esc(e.inCopy)} only.` : '';
    const kids = inside.get(e.id) || [];
    const names = kids.slice(0, 5).map(what).join(', ') + (kids.length > 5 ? ', …' : '');
    const holds = kids.length ? ` It holds ${kids.length === 1 ? '1 node' : `${kids.length} nodes`} copied with it (${names}); the answer covers them too.` : '';
    const below = kids.length ? ` data-below="${esc(kids.map((k) => k.id).join(' '))}"` : '';
    const show = showBtn(code, `data-id="${esc(e.id)}" data-fid="${esc(e.figma)}"`);
    if (of && candSet.has(of)) out.push(card({ screen: code, kind: 'handCopy', key: esc(e.id), extra: ` data-of="${esc(of)}"${below}`, title: 'Copied by hand in Figma',
      body: `${what(e)} appears twice (copied by hand from ${desc(of)}).${inCopy}${holds}`, note: 'Left unanswered it is kept with a new ID.',
      answers: [ans('keep', `Keep, new ID (<code>${esc(e.id)}</code>)`, 'The ID becomes official on Submit.'), ans('skip', 'Keep, no ID', 'No ID; it is not asked again.'), ans('tpl', 'It is a row of a list', `${esc(of)} becomes a list and the copy one of its rows.`)], show }));
    else out.push(card({ screen: code, kind: 'hand', key: esc(e.id), extra: below, title: 'Added by hand in Figma',
      body: `Added by hand in Figma: ${what(e)}${from}.${inCopy}${holds}`, note: 'Left unanswered it is kept: its ID becomes official on Submit and the ids batch writes it onto the node.',
      answers: [ans('keep', `Keep, give it an ID (<code>${esc(e.id)}</code>)`, 'The ID becomes official on Submit.'), ans('skip', 'Keep, no ID', 'No ID; it is not asked again.')], show }));
  }
  // list rows added by hand (the template's ID with a new index), written only after Submit
  for (const e of L.nodes) {
    if (e.loop !== e.id || !live(e)) continue;
    for (const c of e.copies || []) {
      if (c.origin !== 'figma' || c.status !== 'proposed') continue;
      const k = `${e.id} [${c.i}]`;
      out.push(card({ screen: code, kind: 'rowAdded', key: esc(k), title: 'A row added by hand in Figma',
        body: `A row was added to the list ${desc(e.id)}.`, note: 'Left unanswered it is kept as a row.', answers: [ans('keep', `Keep as row [${esc(c.i)}]`, 'The row gets its number on Submit.'), ans('skip', 'Keep, no ID', 'No ID; it is not asked again.')],
        show: showBtn(code, `data-id="${esc(k)}" data-fid="${esc(c.figma)}"`) }));
    }
  }
  // two or more copies in Figma carry one ID and the ledger knows none of them
  const sb = scanBoxOf(handFile);
  for (const x of (rep && rep.hand && rep.hand.questions) || []) {
    const k = x.vi ? `${x.id} [${x.vi}]` : x.id;
    const names = copyNames(x.fids, sb);
    out.push(card({ screen: code, kind: 'pick', key: esc(k), title: 'Copies in Figma',
      body: `${x.fids.length} copies in Figma carry ${desc(x.id)}${x.vi ? ` [${esc(x.vi)}]` : ''}. Which one keeps it?`, note: 'The others get IDs of their own on the next ids run.',
      answers: [...x.fids.map((f, i) => ans(f, esc(names[i]), 'This copy keeps the ID.', ` data-fid="${esc(f)}"`)), waitAns()],
      // one Show on image per copy: each points at its own box (div.hl[data-fid])
      show: x.fids.map((f, i) => `<button type="button" class="show" data-screen="${esc(code)}" data-fid="${esc(f)}">Show copy ${i + 1}</button>`).join('') }));
  }
  return out;
}

function componentQuestions(C) {
  const out = [], info = [];
  const open = new Set([...(C.pending || []).flatMap((p) => p.candidates), ...(C.components || []).flatMap((c) => (c.pending || []).flatMap((p) => p.candidates))]);
  for (const p of C.pending || []) out.push(card({ kind: 'cmatch', key: esc(p.key), title: 'Component changed',
    body: `Component <code>${esc(p.key)}</code> (${esc(p.kind)}, screen ${esc(p.screen)}) changed in the HTML. Is it still the same as one of these?`,
    answers: [...p.candidates.map((c) => ans(c, `Yes, <code>${esc(c)}</code>`, `It keeps ${esc(c)}.`)), ans('new', 'No, it is new', 'It gets a new ID.'), waitAns()] }));
  for (const c of C.components || []) {
    for (const p of c.pending || []) if (p.candidates.length) out.push(card({ kind: 'cmatch', key: esc(p.node), ref: `${p.kind}${p.name ? ` “${p.name}”` : ''}`, title: 'Component node changed',
      body: `This ${what(p)} in <code>${esc(c.id)}</code> changed in the HTML. Is it still the same as one of these?`,
      answers: [...p.candidates.map((x) => ans(x, `Yes, <code>${esc(x)}</code>`, `It keeps ${esc(x)}.`)), ans('new', 'No, it is new', 'It gets a new ID.'), waitAns()] }));
    // gone: no template node any more; not while it is a candidate of an open question or waits for one
    const waits = (c.pending || []).some((p) => p.candidates.length);
    if (live(c) && c.node == null && c.origin !== 'figma' && !open.has(c.id) && !waits) out.push(card({ kind: 'cgone', key: esc(c.id), extra: c.status === 'official' ? ' data-official="1"' : '', title: 'Component gone',
      body: `Component <code>${esc(c.id)}</code> (${esc(c.kind)}) is gone from the HTML.`, note: 'Not answered: the ID waits. A retired ID is never given again.', answers: [ans('retire', 'Retire its ID', 'The ID is retired on Submit and is never given again.'), waitAns()] }));
    if (c.node != null) for (const k of c.nodes || []) {
      if (live(k) && k.node == null && k.origin !== 'figma' && !open.has(k.id)) out.push(card({ kind: 'cgone', key: esc(k.id), extra: k.status === 'official' ? ' data-official="1"' : '', title: 'Component node gone',
        body: `<code>${esc(k.id)}</code> ${what(k)} of <code>${esc(c.id)}</code> is gone from the HTML.`, answers: [ans('retire', 'Retire its ID', 'The ID is retired on Submit and is never given again.'), waitAns()] }));
      if (k.origin === 'figma' && live(k)) info.push(`<tr><td><code>${esc(k.id)}</code> ${what(k)}</td><td>${esc(k.figma)}</td><td>${esc(k.status)}</td></tr>`);
    }
  }
  return { out, info };
}

// ---- one screen ----
// the node paths of a list's rows other than the first: the copies of an active list; for a dropped one the siblings of
// its template with the same tag and class in the IR (how the ids step finds a repeat); [] when unknown
const keyOf = (n) => `${n.tag || n.kind || ''}|${n.cls || ''}`;
function parentIr(n, path) { for (const k of n.kids || []) { if (k.id === path) return n; const f = parentIr(k, path); if (f) return f; } return null; }
function rowPaths(e, yes, irScreen) {
  if (yes) return (e.copies || []).filter((c) => live(c) && c.node != null).map((c) => c.node);
  const par = irScreen && e.node != null ? parentIr(irScreen.tree, e.node) : null;
  const t = par && (par.kids || []).find((k) => k.id === e.node);
  return t ? par.kids.filter((k) => k !== t && keyOf(k) === keyOf(t)).map((k) => k.id) : [];
}
const under = (path, rows) => rows.some((r) => path === r || path.startsWith(`${r}.`));
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

function listCards(L, irScreen) {
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  const tpls = L.nodes.filter((e) => e.origin === 'html' && e.loop === e.id && live(e) && e.node != null);
  const on = new Set(tpls.map((e) => e.id));
  const marked = new Set((L.loops && L.loops.added) || []);
  const dropped = ((L.loops && L.loops.dropped) || []).filter((id) => !on.has(id) && byId.has(id) && live(byId.get(id)));
  const one = (e, i, yes) => {
    const rows = (e.copies || []).filter(live).sort((a, b) => cmpI(a.i, b.i));
    const depth = rows.length ? Math.max(...rows.map((c) => String(c.i).split('.').length)) : 1;
    const nums = [Array(depth).fill('1').join('.'), ...rows.map((c) => String(c.i))].map((x) => `[${esc(x)}]`);
    const shown = nums.length > 6 ? [...nums.slice(0, 3), '…', nums[nums.length - 1]] : nums;
    // the rows' own IDs (separate items: a dropped list); data-rows / data-own let the page script word the preview
    const rp = rowPaths(e, yes, irScreen);
    const own = [...new Set(L.nodes.filter((x) => live(x) && x.node != null && under(x.node, rp)).map((x) => x.id))];
    const effect = !yes ? `${esc(e.id)} stays on the first; the others have ${own.length ? `${plural(own.length, 'ID')} of their own` : 'IDs of their own'}.`
      : nums.length === 1 ? `${esc(e.id)} is a list with one row so far, numbered [1].` : `All ${nums.length} share ${esc(e.id)}, numbered ${shown.join(' ')}.`;
    return `<div class="list l${i % 4}${yes ? '' : ' off'}" data-tpl="${esc(e.id)}" data-rows="${esc(rp.join(' '))}" data-own="${esc(own.join(' '))}"><h4><span class="sw l${i % 4}"></span>${yes ? `${nums.length} × ` : ''}${what(e)}</h4><p>Is this a list generated from data?</p>
<label class="switch"><input type="checkbox" class="is-list" data-tpl="${esc(e.id)}"${yes ? ' checked' : ''}> <span class="yes">Yes, a list</span><span class="no">No, separate items</span></label>
<p class="effect">${effect}</p>${marked.has(e.id) ? `<p class="small">Marked as a list by you. <button type="button" class="unmark" data-tpl="${esc(e.id)}">Unmark</button></p>` : ''}</div>`;
  };
  // loops entries no card shows (a template gone from the ledger, a mark not applied): the page sends them back as they are
  const shown = new Set([...on, ...dropped]);
  const keep = { dropped: ((L.loops && L.loops.dropped) || []).filter((id) => !shown.has(id)), added: [...marked].filter((id) => !shown.has(id)) };
  return { tpls, keep, html: [...tpls.map((e, i) => one(e, i, true)), ...dropped.map((id, j) => one(byId.get(id), tpls.length + j, false))].join('\n') };
}

function screenBlock(L, rep, irScreen, shot, cands, qcards, handFile) {
  const code = L.screen, nq = qcards.length;
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  // the IDs on a node of the screen (as the preview's ids table counts them)
  const nIds = L.nodes.filter(live).reduce((n, e) => n + (e.node != null ? 1 : 0) + (e.copies || []).filter((c) => live(c) && c.node != null).length, 0);
  const lists = listCards(L, irScreen);
  const S = shot || shotSource({ code, raw: irScreen ? String(irScreen.id ?? irScreen.name) : code, ledger: L, irScreen });
  // the picture at 1x (Figma shot or ds image), else the sketch; the boxes sit on it at the same 1x coordinates
  let pic, w = S.w, h = S.h;
  if (S.source) pic = `<img src="./ids/shot/${encodeURIComponent(code)}.png" width="${S.w}" height="${S.h}" alt="Screen ${esc(code)}">`;
  else if (irScreen) { const sk = sketch(L, irScreen); pic = sk.svg; w = sk.w; h = sk.h; } else { pic = '<p class="muted small">No picture: the screen is not in ir.json.</p>'; w = null; }
  const tplIdx = new Map(lists.tpls.map((e, i) => [e.id, i]));
  const candSet = new Set(cands.map((c) => c.id));
  const meta = new Map();
  for (const e of L.nodes) { if (!live(e)) continue; meta.set(e.id, { e, node: e.node }); for (const c of e.copies || []) if (live(c)) meta.set(`${e.id} [${c.i}]`, { e, node: c.node }); }
  const lab = (k) => (k.startsWith(`${code}-`) ? k.slice(code.length + 1) : k);
  const hl = Object.entries(S.boxes || {}).filter(([, r]) => boxOk(r)).sort((a, b) => b[1][2] * b[1][3] - a[1][2] * a[1][3]).map(([k, r]) => {
    const m = meta.get(k), e = m && m.e;
    const root = e && e.loop === e.id && tplIdx.has(e.id);
    const cls = `hl${root ? ` lroot l${tplIdx.get(e.id) % 4}` : ''}${candSet.has(k) ? ' cand' : ''}`;
    return `<div class="${cls}" data-id="${esc(k)}" data-loop="${esc(e && e.loop ? e.loop : '')}"${m && m.node != null ? ` data-node="${esc(m.node)}"` : ''} title="${esc(k)}${e ? ` · ${esc(e.kind)}${e.name ? ` · ${esc(e.name)}` : ''}` : ''}" style="left:${r[0]}px;top:${r[1]}px;width:${r[2]}px;height:${r[3]}px"><b class="lab">${esc(lab(k))}</b></div>`;
  });
  // nodes that wait for an answer have no ID: their box carries the node path (Show on image of a match question)
  if (S.source !== 'figma-scan' && irScreen) for (const p of L.pending || []) {
    const n = findIr(irScreen.tree, p.node);
    if (n && boxOk(n.rA)) hl.push(`<div class="hl pend" data-node="${esc(p.node)}" title="waits for an answer · ${esc(p.kind)}${p.name ? ` · ${esc(p.name)}` : ''}" style="left:${n.rA[0]}px;top:${n.rA[1]}px;width:${n.rA[2]}px;height:${n.rA[3]}px"></div>`);
  }
  // the copies a figmaPick question is about: one box each, from the scan (no ID tells them apart); scan boxes sit only
  // on the picture of that scan (figma-scan), elsewhere Show on image says there is no box
  const sb = scanBoxOf(handFile);
  const fidBox = (f, title) => { const r = sb.get(f); if (r) hl.push(`<div class="hl fid" data-fid="${esc(f)}" title="${title}" style="left:${r[0]}px;top:${r[1]}px;width:${r[2]}px;height:${r[3]}px"></div>`); };
  if (S.source === 'figma-scan') {
    for (const x of (rep && rep.hand && rep.hand.questions) || []) x.fids.forEach((f, i) => fidBox(f, `copy ${i + 1} of ${esc(x.id)}${x.vi ? ` [${esc(x.vi)}]` : ''}`));
    // nodes and list rows added or copied by hand: the scan has no ID on them (or the original's), so their box is
    // found by their Figma id (Show on image of the hand / handCopy / rowAdded cards)
    for (const e of L.nodes) {
      if (!live(e)) continue;
      if (e.origin === 'figma' && e.status === 'proposed' && e.figma) fidBox(e.figma, `${esc(e.id)} · ${esc(e.kind)}${e.name ? ` · ${esc(e.name)}` : ''} · added by hand`);
      for (const c of e.copies || []) if (c.origin === 'figma' && c.status === 'proposed' && c.figma) fidBox(c.figma, `${esc(e.id)} [${esc(c.i)}] · row added by hand`);
    }
  }
  const secRows = Object.entries(L.sections).map(([c, s]) => {
    const locked = L.nodes.some((e) => inSection(L, e.id, c) && e.status !== 'proposed');
    const n = L.nodes.filter((e) => inSection(L, e.id, c)).length;
    return `<tr><td><input class="sec" data-from="${esc(c)}" value="${esc(c)}" maxlength="2" size="3" aria-label="code of section ${esc(c)}"${locked ? ' readonly title="has official IDs: the code cannot change"' : ''}></td><td>${esc(s.name)}</td><td><code>${esc(s.root)}</code></td><td>${n}</td><td>${locked ? 'official' : 'proposed'}</td></tr>`;
  }).join('');
  const nf = ((rep && rep.notInFigma) || []).filter((id) => byId.has(id)).map((id) => `<tr><td><code>${esc(id)}</code> ${what(byId.get(id))}</td><td>${esc(byId.get(id).status)}</td></tr>`).join('');
  const pathRows = L.nodes.filter(live).flatMap((e) => [`<tr><td><code>${esc(e.id)}</code></td><td>${what(e)}</td><td><code>${esc(e.node ?? '')}</code></td><td>${esc(e.figma ?? '')}</td><td>${esc(e.status)}${e.origin === 'figma' ? ', by hand' : ''}</td></tr>`,
    ...(e.copies || []).filter(live).map((c) => `<tr><td><code>${esc(e.id)} [${esc(c.i)}]</code></td><td>${what(e)}</td><td><code>${esc(c.node ?? '')}</code></td><td>${esc(c.figma ?? '')}</td><td>${esc(c.status || e.status)}${c.origin === 'figma' ? ', by hand' : ''}</td></tr>`)]).join('');
  const waitRows = (L.pending || []).map((p) => `<tr><td>(no ID yet)</td><td>${what(p)}</td><td><code>${esc(p.node)}</code></td><td></td><td>waits for an answer</td></tr>`).join('');
  const hc = rep && rep.hand;
  const na = (rep && rep.loopsNotApplied) || 0;
  return `<section class="scr" data-screen="${esc(code)}" data-nids="${nIds}" data-keep-dropped="${esc(lists.keep.dropped.join(' '))}" data-keep-added="${esc(lists.keep.added.join(' '))}">
<h2>${esc(code)} <span class="muted small count">· ${nIds} IDs</span>${nq ? `<span class="left todo" role="button" tabindex="0">${nq} to answer</span>` : '<span class="left done">Nothing left</span>'}<span class="acts"><button type="button" class="preview">Preview</button><button type="button" class="save primary">Submit ${esc(code)}</button></span></h2>
${nq ? `<div class="qs">${qcards.join('\n')}</div>\n` : ''}<div class="cols"><div class="shotwrap"><div class="shot"${w ? ` style="width:${w}px;height:${h}px"` : ''}>${pic}${hl.join('')}</div></div>
<div class="side">${lists.html || '<p class="muted">No repeated part found on this screen.</p>'}
${na ? `<p class="small err">${na} saved list answer(s) could not be applied (the node is gone or cannot be a list).</p>` : ''}
<p><button type="button" class="pick-on-image">Another repeated part? Click it on the image</button></p>
<p class="small"><label>Or pick it here: <select class="addsel" aria-label="node to mark as a list"><option value="">(pick a node)</option>${cands.map((c) => `<option value="${esc(c.id)}">${esc(c.id)} ${esc(c.kind)}${c.name ? ` “${esc(c.name)}”` : ''}</option>`).join('')}</select></label></p><ul class="marks"></ul>
<p><button type="button" class="labels" aria-pressed="false">Show ID labels</button></p>
</div></div>
<details class="more"><summary>Details <span class="muted">· sections, every ID and its node</span></summary>
<h3>Sections</h3><div class="tw"><table><tr><th>code</th><th>name</th><th>root</th><th>IDs</th><th></th></tr>${secRows}</table></div><p class="small muted">A section code can change only while all its IDs are proposed.</p>
${nf ? `<h3>Not in Figma yet</h3><div class="tw"><table><tr><th>ID</th><th>status</th></tr>${nf}</table></div><p class="small muted">The HTML has these nodes, the screen in Figma does not: it was kept as edited by hand. They keep their IDs; figma.mjs plan --force &lt;screen&gt; builds them (nodes added by hand in Figma are then lost).</p>` : ''}
${hc ? `<p class="small">Last Figma scan: ${hc.added} added, ${hc.copies} copies, ${hc.deleted} deleted, ${hc.moved} moved${hc.unwritten ? `, ${hc.unwritten} lost their ID in Figma (written again by the next ids batch)` : ''}.</p>` : ''}
<h3>IDs and nodes</h3><div class="tw"><table><tr><th>ID</th><th>node</th><th>node path</th><th>Figma</th><th>status</th></tr>${pathRows}${waitRows}</table></div>
</details>
</section>`;
}

const CSS = `${PAGE_TOKENS}
:root{--on-accent:var(--on);--err:var(--fail);--warn-bg:var(--warn-soft);--ok:var(--pass);--l0:#1e8e3e;--l1:#e37400;--l2:#a142f4;--l3:#d93025}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--l0:#81c995;--l1:#fdd663;--l2:#d7aefb;--l3:#f28b82}}
${BRAND_CSS}
*{box-sizing:border-box}body{margin:0 auto;max-width:1240px;padding:0 24px 24px;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,"Segoe UI",system-ui,Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}a{color:var(--accent)}
h1{font-size:20px;font-weight:700;letter-spacing:-.01em;margin:0}h2{font-size:17px;font-weight:650;margin:22px 0 8px;border-top:1px solid var(--line);padding-top:12px;display:flex;flex-wrap:wrap;gap:6px 10px;align-items:baseline}h3{font-size:14px;margin:12px 0 4px}h4{font-size:14px;margin:0 0 4px}
.muted{color:var(--muted)}.small{font-size:12px}.err{color:var(--err)}.acts{display:flex;flex-wrap:wrap;gap:6px;margin-left:auto}h2 button{font-size:14px;font-weight:400}
#bar{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -24px;padding:12px 24px 10px;display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;z-index:5}#msg{flex-basis:100%;min-height:1.4em}#msg.err{color:var(--err)}
#gate{flex-basis:100%;border:1px solid var(--warn);background:var(--warn-bg);padding:6px 10px;max-height:40vh;overflow:auto}#gate[hidden]{display:none}#gate p{margin:2px 0}#gate .acts{margin:6px 0 0}
button{font:inherit;font-size:13px;font-weight:600;padding:6px 14px;border:1px solid var(--line2);background:var(--card);color:var(--fg);cursor:pointer}button:hover{border-color:var(--muted)}button.primary{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}button.primary:hover{filter:brightness(1.15)}button:disabled{opacity:.5;cursor:default}
select,input{font:inherit;max-width:100%}select{font-size:13px;padding:3px 6px;border:1px solid var(--line2);background:var(--card);color:var(--fg)}input[type=radio],input[type=checkbox]{accent-color:var(--pass)}code{font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--code);padding:1px 5px;overflow-wrap:anywhere}
#todo{background:var(--card);border:1px solid var(--line);border-top:3px solid var(--warn);box-shadow:var(--shadow);padding:6px 18px 12px;margin:16px 0}#todo h2{display:block;border:0;margin:8px 0;padding:0}#todo .none{color:var(--ok)}
p.toc{margin:4px 0}a.goto{color:var(--accent);white-space:nowrap}.qgroup h3{margin:10px 0 4px}.qs{margin:0 0 8px}.q{scroll-margin-top:140px}
section.scr>h2{position:sticky;top:var(--bar-h,48px);background:var(--code);z-index:4;margin:28px 0 12px;padding:10px 14px;border:1px solid var(--line);border-top:3px solid var(--line2)}section.scr>h2:has(.left.todo){border-top-color:var(--warn);background:var(--warn-soft)}section.scr>h2:has(.left.done){border-top-color:var(--pass);background:var(--pass-soft)}.left{font-size:12px;font-weight:600;padding:1px 8px;border:1px solid}.left.todo{color:var(--warn);cursor:pointer}.left.done{color:var(--ok)}.q{border:1px solid var(--line);border-left:4px solid var(--line2);padding:12px 14px;margin:8px 0;background:var(--card);box-shadow:var(--shadow);max-width:760px}.q p{margin:2px 0}.q .qt{font-weight:600}
.q.open{border-left-color:var(--warn)}.q.answered{border-left-color:var(--ok)}.qstate{font-weight:400;font-size:12px;margin-left:6px;color:var(--warn)}.q.answered .qstate{color:var(--ok)}
.answers{display:flex;flex-wrap:wrap;gap:6px;align-items:flex-start;margin-top:6px}.opts{flex:1 1 300px;display:flex;flex-direction:column;gap:4px}label.opt{display:block;cursor:pointer;padding:6px 10px;border:1px solid var(--line2);background:var(--card)}label.opt:has(input:checked){background:var(--pass-soft);border-color:var(--pass)}label.opt .cons{display:block;margin-left:22px;font-size:12px;color:var(--muted)}button.show{margin-left:auto}
.cols{display:flex;gap:16px;align-items:flex-start}.shotwrap{flex:0 1 auto;max-width:60%;max-height:85vh;overflow:auto;border:1px solid var(--line);background:var(--card)}.side{flex:1 1 280px;min-width:0}
@media (max-width: 720px){body{padding:0 16px 16px}#bar{margin:0 -16px;padding:10px 16px 8px}.cols{flex-direction:column}.shotwrap{max-width:100%}.side{flex-basis:auto;width:100%}}
.shot{position:relative}.shot img,.shot svg{display:block}
.hl{position:absolute;border-radius:2px}.hl:hover{outline:2px solid var(--accent);z-index:2}.hl.focus{outline:3px solid var(--err);z-index:3}.hl .lab{display:none;position:absolute;top:0;left:0;font:700 10px/1 system-ui;padding:2px 3px;background:var(--accent);color:var(--on-accent);white-space:nowrap}.shot.labels .hl .lab{display:block}
.hl.lroot{border:2px solid}.hl.l0{border-color:var(--l0);background:color-mix(in srgb,var(--l0) 14%,transparent)}.hl.l1{border-color:var(--l1);background:color-mix(in srgb,var(--l1) 14%,transparent)}.hl.l2{border-color:var(--l2);background:color-mix(in srgb,var(--l2) 14%,transparent)}.hl.l3{border-color:var(--l3);background:color-mix(in srgb,var(--l3) 14%,transparent)}.hl.pend,.hl.fid{border:2px dashed var(--warn)}
.sw{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:6px;vertical-align:-1px}.sw.l0{background:var(--l0)}.sw.l1{background:var(--l1)}.sw.l2{background:var(--l2)}.sw.l3{background:var(--l3)}
.list{border:1px solid var(--line);background:var(--card);box-shadow:var(--shadow);padding:10px 14px;margin:0 0 10px;max-width:460px}.list p{margin:4px 0}.list.off{border-style:dashed}
.switch input:checked~.no,.switch input:not(:checked)~.yes{display:none}.switch{display:inline-flex;gap:6px;align-items:center;font-weight:600}
.effect{font:12px ui-monospace,monospace;background:color-mix(in srgb,var(--fg) 6%,transparent);padding:4px 6px;overflow-wrap:anywhere}
.marks{list-style:none;margin:4px 0;padding:0}.marks li{display:inline-block;border:1px solid var(--line);padding:1px 4px 1px 8px;margin:2px}
details.more{margin-top:14px;background:var(--card);border:1px solid var(--line);box-shadow:var(--shadow)}details.more>summary{cursor:pointer;padding:10px 14px;background:var(--code);font-weight:600;font-size:14px;color:var(--fg)}details.more>summary .muted{font-weight:400;font-size:13px}details.more[open]>summary{border-bottom:1px solid var(--line)}details.more>:not(summary){margin-left:14px;margin-right:14px}details.more>h3{margin-top:14px}details.more>.tw{margin-bottom:10px}details.more table{width:100%;font-size:13px}details.more th{font-size:12px;font-weight:600;color:var(--muted);background:var(--code)}details.more td code{font-size:12px;color:var(--fg)}.tw{overflow-x:auto}table{border-collapse:collapse}th,td{border-bottom:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}
.shot.picking .hl{cursor:not-allowed}.shot.picking .hl:not(.cand){pointer-events:none}.shot.picking .hl.cand{cursor:pointer;outline:1px dashed var(--accent)}.shot.picking .hl.cand:hover{outline:3px solid var(--accent);background:color-mix(in srgb,var(--accent) 14%,transparent)}.hl.marked{outline:2px dashed var(--accent)}
button[aria-pressed="true"]{border-color:var(--accent);color:var(--accent)}#unsaved{flex-basis:100%;margin:0;color:var(--warn)}.list.unmarked{opacity:.7}
svg .frame{fill:var(--card);stroke:var(--line)}svg .wire{fill:none;stroke:var(--line2);stroke-width:1}svg .wire-t{fill:var(--fg2);font:11px system-ui,sans-serif}svg .none{fill:var(--muted);font:13px system-ui,sans-serif}svg .sec-rect{fill:none;stroke:var(--accent);stroke-width:2;stroke-dasharray:6 3}svg .sec-label{fill:var(--accent);font:700 12px system-ui,sans-serif;paint-order:stroke;stroke:var(--card);stroke-width:3px}svg .loop-rect{fill-opacity:.25}svg .l0{fill:var(--l0)}svg .l1{fill:var(--l1)}svg .l2{fill:var(--l2)}svg .l3{fill:var(--l3)}`;

// The page script (spec ID review page §6.3-6.5). Every change of a screen (an answer, a list switch, a mark, a
// section code) asks /ids/check for that screen about 300 ms later and writes the result on the page: p.effect of each
// list card, the box labels and tooltips (ID · kind · name), the list tint, and the count in the screen header. Submit
// asks /ids/check first and confirms when official IDs would be retired. Submit of one screen (or of the components)
// keeps the unsaved answers of the others in sessionStorage 'vd-ids-unsaved' and puts them back after the reload.
const JS = `(function(){var msg=document.getElementById('msg'),KEY='vd-ids-unsaved',served=/^https?:$/.test(location.protocol);
function say(t,e){msg.textContent=t;msg.className=e?'err':'';}
function all(r,s){return [].slice.call(r.querySelectorAll(s));}
function words(s){return (s||'').split(' ').filter(Boolean);}
function plural(n,w){return n+' '+w+(n===1?'':'s');}
function scrOf(code){return all(document,'section.scr').filter(function(x){return x.dataset.screen===code;})[0]||null;}
// the questions of a screen sit in its section.scr; the component questions (code null) stay in section#todo
function qsOf(code){if(code==null)return all(document,'#todo div.q');var sc=scrOf(code);return sc?all(sc,'div.q'):[];}
function unans(qs){return qs.filter(function(q){return !chosen(q);});}
function base(id){return String(id).replace(/ \\[[^\\]]*\\]$/,'');}
function cmpI(a,b){var x=a.split('.').map(Number),y=b.split('.').map(Number);for(var i=0;i<Math.max(x.length,y.length);i++)if((x[i]||0)!==(y[i]||0))return (x[i]||0)-(y[i]||0);return 0;}
function serverDown(e,saved){say('The server did not reply ('+e.message+').'+(saved?'':' Nothing saved.')+' Start it again: '+document.body.dataset.cmd,1);}
// ---- answers on the page ----
function chosen(q){return q.querySelector('input[type=radio]:checked');}
function setAns(q,r){if(r)r.checked=true;else all(q,'input[type=radio]').forEach(function(x){x.checked=false;});var st=q.querySelector('span.qstate');q.classList.toggle('answered',!!r);q.classList.toggle('open',!r);
if(st)st.textContent=r?'Answered: '+r.parentNode.querySelector('span').textContent:'Not answered';}
function isOn(c){return c.querySelector('input.is-list').checked&&!c.classList.contains('unmarked');}
function screenAnswers(sc){var code=sc.dataset.screen,a={sections:{},matches:{},deleted:[],figmaDeleted:[],copiesSkipped:[],copyRows:[],figmaPick:{},loops:{dropped:words(sc.dataset.keepDropped),added:words(sc.dataset.keepAdded)}};
function add(id){if(a.loops.added.indexOf(id)<0)a.loops.added.push(id);}
all(sc,'input.sec').forEach(function(i){var v=i.value.trim().toUpperCase();if(v!==i.dataset.from)a.sections[i.dataset.from]=v;});
all(sc,'div.list').forEach(function(c){var on=c.querySelector('input.is-list').checked;if(c.querySelector('button.unmark')){if(on&&!c.classList.contains('unmarked'))add(c.dataset.tpl);}else if(!on&&a.loops.dropped.indexOf(c.dataset.tpl)<0)a.loops.dropped.push(c.dataset.tpl);});
all(sc,'ul.marks li').forEach(function(l){add(l.dataset.id);});
qsOf(code).forEach(function(q){var b=chosen(q);if(!b||b.value==='wait')return;var k=q.dataset.key,v=b.value,kind=q.dataset.kind;
if(kind==='match')a.matches[k]=v;else if(kind==='gone'||kind==='handGone')a.deleted.push(k);else if(kind==='figmaGone')a.figmaDeleted.push(k);
else if(kind==='hand'||kind==='handCopy'){if(v==='skip'){a.deleted.push(k);words(q.dataset.below).forEach(function(x){a.deleted.push(x);});}else if(v==='tpl'){add(q.dataset.of);a.copyRows.push(k);}}
else if(kind==='rowAdded'){if(v==='skip')a.copiesSkipped.push(k);}else if(kind==='pick')a.figmaPick[k]=v;});
return a;}
function cmpAnswers(){var c={matches:{},deleted:[]};qsOf(null).forEach(function(q){var b=chosen(q);if(!b||b.value==='wait')return;if(q.dataset.kind==='cmatch')c.matches[q.dataset.key]=b.value;else if(q.dataset.kind==='cgone')c.deleted.push(q.dataset.key);});return c;}
// scope: a section.scr (that screen), 'cmp' (the components), null (everything)
function collect(scope){var body={screens:{}};if(scope==='cmp'){body.components=cmpAnswers();return body;}
(scope?[scope]:all(document,'section.scr')).forEach(function(sc){body.screens[sc.dataset.screen]=screenAnswers(sc);});if(!scope)body.components=cmpAnswers();return body;}
function post(path,body){return fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});});}
// ---- the picture: tint of the lists, labels and tooltips from the preview ----
function nowOf(h){return h.dataset.now!=null?h.dataset.now:h.dataset.id;}
function tint(sc){var on={};all(sc,'div.list').forEach(function(c){var m=/(?:^| )l(\\d)(?: |$)/.exec(c.className);if(m&&isOn(c))on[c.dataset.tpl]=m[1];});
all(sc,'div.hl[data-id]').forEach(function(h){var k=on[base(nowOf(h)||'')];h.classList.remove('lroot','l0','l1','l2','l3');if(k!=null)h.classList.add('lroot','l'+k);});}
function labelOf(sc,id){var c=sc.dataset.screen+'-';return id.indexOf(c)===0?id.slice(c.length):id;}
function applyPreview(sc,p){if(!p)return;var ids=p.ids||{};
all(sc,'div.hl[data-node]:not(.pend):not(.fid)').forEach(function(h){if(h.dataset.tail==null){var t=h.title||'',i=t.indexOf(' · ');h.dataset.tail=i<0?'':t.slice(i);}
var now=ids[h.dataset.node]||'';h.dataset.now=now;h.title=(now||'no ID')+h.dataset.tail;var b=h.querySelector('b.lab');if(b)b.textContent=now?labelOf(sc,now):'no ID';});
var vals=Object.keys(ids).map(function(k){return ids[k];}),inFig=p.retiredInFigma||[];
all(sc,'div.list').forEach(function(c){var T=c.dataset.tpl,own=words(c.dataset.own),t;
if(isOn(c)){var rows=[],has=false;vals.forEach(function(v){if(v===T)has=true;else if(v.indexOf(T+' [')===0)rows.push(v.slice(T.length+2,-1));});rows.sort(cmpI);
var depth=rows.length?Math.max.apply(null,rows.map(function(r){return r.split('.').length;})):1,first=[];for(var i=0;i<depth;i++)first.push('1');
var nums=[first.join('.')].concat(rows).map(function(x){return '['+x+']';}),shown=nums.length>6?nums.slice(0,3).concat(['…',nums[nums.length-1]]):nums;
t=!has&&!rows.length?T+' is not on the screen after Submit.':nums.length===1?T+' is a list with one row so far, numbered [1].':'All '+nums.length+' share '+T+', numbered '+shown.join(' ')+'.';
var live={};vals.forEach(function(v){live[base(v)]=1;});var gone=own.filter(function(id){return !live[id];});
if(gone.length){var m=gone.filter(function(id){return inFig.indexOf(id)>=0;}).length;t+=' '+plural(gone.length,'ID')+' of the rows will be retired'+(m?' ('+m+' already in Figma; the next ids batch renames those layers)':'')+'.';}}
else{var rp=words(c.dataset.rows),set={};Object.keys(ids).forEach(function(k){if(rp.some(function(r){return k===r||k.indexOf(r+'.')===0;}))set[base(ids[k])]=1;});
var got=Object.keys(set),nw=got.filter(function(id){return own.indexOf(id)<0;}).length,n=got.length;
t=!rp.length||!n?T+' stays on the first; the others have IDs of their own.':nw===n?T+' stays on the first; the others get '+plural(n,'new ID')+'.':!nw?T+' stays on the first; the others have '+plural(n,'ID')+' of their own.':T+' stays on the first; the others have '+plural(n,'ID')+' of their own ('+nw+' new).';}
c.querySelector('p.effect').textContent=t;});
sc.dataset.nids=Object.keys(ids).length;sc.dataset.after=' · after Submit: '+p.new+' new, '+p.retired+' retired';tint(sc);count(sc);}
// the screen header: IDs on its nodes, questions not answered yet, and what the last preview said
function count(sc){var s=sc.querySelector('h2 span.count'),l=sc.querySelector('h2 span.left');if(!s)return;
s.textContent='· '+sc.dataset.nids+' IDs'+(sc.dataset.after||'');
var k=unans(qsOf(sc.dataset.screen)).length,has=qsOf(sc.dataset.screen).length>0;
if(l&&has){l.textContent=k?k+' to answer':'Nothing left';l.className='left '+(k?'todo':'done');if(k){l.setAttribute('role','button');l.tabIndex=0;}else{l.removeAttribute('role');l.removeAttribute('tabindex');}}
toc();}
// the table of contents on top: one line per screen that had questions
function toc(){var n=0;all(document,'#todo p.toc').forEach(function(p){var k=unans(qsOf(p.dataset.screen)),a=p.querySelector('a.goto'),t=p.querySelector('span');n+=k.length;
t.textContent=p.dataset.screen+': '+(k.length?plural(k.length,'question')+' not answered':'all answered');if(k.length){a.hidden=false;a.setAttribute('href','#'+k[0].id);}else a.hidden=true;});
n+=unans(qsOf(null)).length;var e=document.getElementById('todo-n');if(e)e.textContent=n;}
// bring a card into view (centred, below the sticky bars) and put the focus on its first choice
function goTo(q){if(!q)return;q.scrollIntoView({block:'center',inline:'nearest'});var r=q.querySelector('input[type=radio]');if(r)r.focus({preventScroll:true});}
// the bar's height: the screens' headings stick just below it
function barH(){var b=document.getElementById('bar');if(b)document.documentElement.style.setProperty('--bar-h',b.offsetHeight+'px');}
// ---- preview ----
// saving: once a Submit is under way no preview is asked or shown (its answers may no longer be open questions)
var timers={},seq={},saving=false;
function preview(sc,quiet){var code=sc.dataset.screen,n=seq[code]=(seq[code]||0)+1,body={screens:{}};if(saving)return;body.screens[code]=screenAnswers(sc);
return post('./ids/check',body).then(function(x){if(seq[code]!==n||saving)return;if(!x.ok){say('Not accepted: '+(x.j.error||'error'),1);return;}applyPreview(sc,x.j.preview&&x.j.preview[code]);if(!quiet)say('After Submit: '+line(x.j,[code])+'. Nothing saved yet.');},function(e){serverDown(e,true);});}
function changed(code){var sc=code&&scrOf(code);if(!sc){toc();return;}count(sc);if(!served||saving)return;clearTimeout(timers[code]);timers[code]=setTimeout(function(){preview(sc,true);},300);}
function line(c,codes){return (codes||Object.keys(c.screens)).map(function(k){var x=c.screens[k];return k+': '+x.official+' official, '+x.pending+' waiting';}).join('; ');}
function checkAll(){say('Counting...');post('./ids/check',collect(null)).then(function(x){if(!x.ok){say('Not accepted: '+(x.j.error||'error'),1);return;}
all(document,'section.scr').forEach(function(sc){applyPreview(sc,x.j.preview&&x.j.preview[sc.dataset.screen]);});say('After Submit: '+line(x.j)+'. Nothing saved yet.');},function(e){serverDown(e,true);});}
// ---- unsaved answers kept across the reload after a Submit ----
function stateOf(sc){var st={q:{},lists:{},unmarked:[],marks:[],sec:{}},code=sc?sc.dataset.screen:null,any=false;
qsOf(code).forEach(function(q){var b=chosen(q);if(b){st.q[q.dataset.kind+'|'+q.dataset.key]=b.value;any=true;}});
if(sc){all(sc,'input.is-list').forEach(function(i){if(i.checked!==i.defaultChecked){st.lists[i.dataset.tpl]=i.checked;any=true;}});
all(sc,'div.list.unmarked').forEach(function(c){st.unmarked.push(c.dataset.tpl);any=true;});
all(sc,'ul.marks li').forEach(function(l){st.marks.push(l.dataset.id);any=true;});
all(sc,'input.sec').forEach(function(i){if(i.value!==i.defaultValue){st.sec[i.dataset.from]=i.value;any=true;}});}
return any?st:null;}
function keepUnsaved(scope){var st={};if(scope!==null){all(document,'section.scr').forEach(function(sc){if(sc===scope)return;var x=stateOf(sc);if(x)st[sc.dataset.screen]=x;});if(scope!=='cmp'){var c=stateOf(null);if(c)st['']=c;}}
try{if(Object.keys(st).length)sessionStorage.setItem(KEY,JSON.stringify(st));else sessionStorage.removeItem(KEY);}catch(e){}}
function restore(){var raw=null,st=null;try{raw=sessionStorage.getItem(KEY);sessionStorage.removeItem(KEY);}catch(e){return;}if(!raw)return;try{st=JSON.parse(raw);}catch(e){return;}if(!st||typeof st!=='object')return;
var names=[];Object.keys(st).forEach(function(code){var x=st[code]||{},sc=code?scrOf(code):null,done=false;if(code&&!sc)return;
qsOf(code||null).forEach(function(q){var v=(x.q||{})[q.dataset.kind+'|'+q.dataset.key];if(v==null)return;var b=all(q,'input[type=radio]').filter(function(y){return y.value===v;})[0];if(b){setAns(q,b);done=true;}});
if(sc){all(sc,'input.is-list').forEach(function(i){var v=(x.lists||{})[i.dataset.tpl];if(typeof v==='boolean'){i.checked=v;i.closest('div.list').classList.toggle('off',!v);done=true;}});
(x.unmarked||[]).forEach(function(t){all(sc,'div.list').forEach(function(c){if(c.dataset.tpl===t&&c.querySelector('button.unmark')){unmarkList(c,true);done=true;}});});
(x.marks||[]).forEach(function(id){if(all(sc,'div.hl.cand,select.addsel option').some(function(o){return (o.dataset.id||o.value)===id;})){mark(sc,id);done=true;}});
all(sc,'input.sec').forEach(function(i){var v=(x.sec||{})[i.dataset.from];if(typeof v==='string'&&!i.readOnly){i.value=v;done=true;}});tint(sc);changed(code);}
if(done)names.push(code||'components');});
var u=document.getElementById('unsaved');if(names.length){u.textContent='Unsaved answers on '+names.join(', ')+'.';u.hidden=false;}}
// ---- save ----
// every Submit button is off while a save (and its check) runs
function lockSave(on){all(document,'#save,button.save,button.save-cmp').forEach(function(x){x.disabled=on;});}
function retireText(n,m,nc){var t=[];if(n>0)t.push((n===1?'1 official ID will be':n+' official IDs will be')+' retired ('+m+' already in Figma).');if(nc>0)t.push((nc===1?'1 component ID will be':nc+' component IDs will be')+' retired.');return t.join(' ')+' Submit?';}
// the cards of the Submit's scope with no choice (wait counts as one): [{screen, key, q}]; scope: a section.scr, 'cmp', null (everything)
function missing(scope){var list=scope==='cmp'?qsOf(null):scope?qsOf(scope.dataset.screen):all(document,'div.q');
return unans(list).map(function(q){return {screen:q.dataset.screen||null,key:q.dataset.ref||q.dataset.key,q:q};});}
function closeGate(){var g=document.getElementById('gate');if(g&&!g.hidden){g.hidden=true;g.textContent='';barH();}}
// an open question stops Submit: one line per screen, then "Submit the answered ones anyway" or "Go back"
var KEPT_IF_LEFT=['hand','handCopy','rowAdded'];
function showGate(ms,scope,b){var g=document.getElementById('gate'),order=[],by={};g.textContent='';
ms.forEach(function(m){var k=m.screen==null?'':m.screen;if(!by[k]){by[k]=[];order.push(k);}by[k].push(m);});
order.forEach(function(k){var l=by[k],p=document.createElement('p'),a=document.createElement('a');
p.appendChild(document.createTextNode(plural(l.length,'question')+' not answered on '+(k===''?'the components':k)+': '+l.map(function(m){return m.key+(KEPT_IF_LEFT.indexOf(m.q.dataset.kind)>=0?' (kept with its ID if left)':'');}).join(', ')+' '));
a.className='goto';a.textContent='→ Go to';a.href='#'+l[0].q.id;p.appendChild(a);g.appendChild(p);});
var bs=document.createElement('span');bs.className='acts';
var any=document.createElement('button'),back=document.createElement('button');any.type=back.type='button';any.id='gate-anyway';any.textContent='Submit the answered ones anyway';back.id='gate-back';back.textContent='Go back';
any.onclick=function(){closeGate();doSave(b,scope,true);};back.onclick=function(){closeGate();goTo(ms[0].q);};
bs.appendChild(any);bs.appendChild(back);g.appendChild(bs);g.hidden=false;barH();say('');}
function afterText(j,scope){var what=scope===null?'everything':scope==='cmp'?'the components':scope.dataset.screen,err0=j.rerunError?'The ids step failed: '+j.rerunError+'. ':'';
// the ledger was saved but the server could not count what is open: say so, never "All answered"
if(!j.open)return {t:(j.saved.length?err0+'Saved '+what:'Nothing saved')+'; could not count the open questions: '+(j.openError||'no count in the reply'),n:0};
var o=j.open,codes=scope===null?Object.keys(o.screens):scope==='cmp'?[]:[scope.dataset.screen],parts=[],others=[],n=0,all0=0;
codes.forEach(function(c){var k=o.screens[c]||0;if(k){n+=k;parts.push(c+' still has '+plural(k,'open question'));}});
Object.keys(o.screens).forEach(function(c){all0+=o.screens[c];if(codes.indexOf(c)<0)others.push(c+' ('+o.screens[c]+')');});
var kc=o.components||0;all0+=kc;
if(scope===null||scope==='cmp'){if(kc){n+=kc;parts.push('The components still have '+plural(kc,'open question'));}}else if(kc)others.push('components ('+kc+')');
var rest=others.length?'Still open: '+others.join(', '):'',err=j.rerunError?'The ids step failed: '+j.rerunError:'';
if(!j.saved.length)return {t:(n?'Nothing saved: '+plural(n,'question')+' still open':'Nothing to submit'+(scope===null?'':' on '+what)+': no question and no change')+(rest?'. '+rest:''),n:n};
if(err||n||rest){var head=n?parts.join('; '):(scope===null?'Everything':scope==='cmp'?'Components':scope.dataset.screen)+': all answered';return {t:[err,n||!err?head:'',rest].filter(Boolean).join('. '),n:all0};}
return {t:j.next?'All answered. Next: '+j.next.why:'All answered.',cmd:j.next?j.next.cmd:null,n:0};}
function showAfter(m){msg.textContent=m.t;msg.className='';if(m.cmd){msg.appendChild(document.createElement('br'));var c=document.createElement('code');c.textContent=m.cmd;msg.appendChild(c);}}
function doSave(b,scope,anyway){if(!anyway){var ms=missing(scope);if(ms.length){showGate(ms,scope,b);return;}}
var body=collect(scope),codes=Object.keys(body.screens);lockSave(true);
// official component IDs answered "Retire its ID" (the preview has no component part)
var nc=body.components?qsOf(null).filter(function(q){var c=chosen(q);return q.dataset.kind==='cgone'&&q.dataset.official==='1'&&c&&c.value==='retire';}).length:0;
function go(){saving=true;Object.keys(timers).forEach(function(k){clearTimeout(timers[k]);});say('Saving...');post('./ids/save',body).then(function(x){if(!x.ok){lockSave(false);saving=false;say('Not saved: '+(x.j.error||'error'),1);return;}keepUnsaved(scope);
var am=afterText(x.j,scope);if(!x.j.saved.length){lockSave(false);saving=false;showAfter(am);return;}
try{sessionStorage.setItem('vd-ids-after',JSON.stringify(am));}catch(e){}
say('Saved '+x.j.saved.length+' file(s)'+(x.j.rerun?'; the ids step ran again for the list answers':'')+(x.j.rerunError?'. The ids step failed: '+x.j.rerunError:'')+'. Reloading...');setTimeout(function(){location.reload();},1200);},function(e){lockSave(false);saving=false;serverDown(e,false);});}
function ask(n,m){if(n>0||nc>0){if(!confirm(retireText(n,m,nc))){lockSave(false);say('Not submitted. Nothing saved.');return;}}go();}
if(!codes.length){ask(0,0);return;}
say('Checking...');post('./ids/check',body).then(function(x){if(!x.ok){lockSave(false);say('Not saved: '+(x.j.error||'error'),1);return;}var n=0,m=0;
codes.forEach(function(c){var p=x.j.preview&&x.j.preview[c];if(p){n+=p.retiredOfficial||0;m+=(p.retiredInFigma||[]).length;}});
ask(n,m);},function(e){lockSave(false);serverDown(e,false);});}
// ---- marks: pick on the image, the picker, Unmark ----
function mark(sc,id){if(all(sc,'ul.marks li').some(function(l){return l.dataset.id===id;}))return;var ul=sc.querySelector('ul.marks'),li=document.createElement('li');li.dataset.id=id;li.textContent=id+' ';
var x=document.createElement('button');x.type='button';x.className='unmark';x.textContent='Unmark';x.onclick=function(){li.remove();marked(sc,id,false);changed(sc.dataset.screen);};li.appendChild(x);ul.appendChild(li);marked(sc,id,true);changed(sc.dataset.screen);}
function marked(sc,id,on){all(sc,'div.hl.cand').forEach(function(h){if(h.dataset.id===id)h.classList.toggle('marked',on);});all(sc,'select.addsel option').forEach(function(o){if(o.value===id)o.disabled=on;});}
function setPick(sc,on){var sh=sc.querySelector('div.shot'),b=sc.querySelector('button.pick-on-image');if(!sh)return;sh.classList.toggle('picking',on);if(b)b.setAttribute('aria-pressed',on?'true':'false');
if(on){(sc.querySelector('div.shotwrap')||sh).scrollIntoView({block:'nearest'});say('Click the repeated part on the picture of '+sc.dataset.screen+'. Esc stops.');}}
function unmarkList(c,silent){var u=c.classList.toggle('unmarked'),b=c.querySelector('button.unmark');b.textContent=u?'Undo':'Unmark';c.classList.toggle('off',u||!c.querySelector('input.is-list').checked);if(!silent){tint(c.closest('section.scr'));changed(c.closest('section.scr').dataset.screen);}}
// ---- wiring ----
all(document,'div.q input[type=radio]').forEach(function(r){r.onchange=function(){var q=r.closest('div.q');setAns(q,r);closeGate();changed(q.dataset.screen);};});
all(document,'section.scr').forEach(function(sc){var code=sc.dataset.screen,sh=sc.querySelector('div.shot');
all(sc,'input.is-list').forEach(function(i){i.onchange=function(){var c=i.closest('div.list');c.classList.toggle('off',!isOn(c));tint(sc);changed(code);};});
all(sc,'div.list button.unmark').forEach(function(b){b.onclick=function(){unmarkList(b.closest('div.list'));};});
all(sc,'input.sec').forEach(function(i){i.oninput=function(){var v=i.value.trim().toUpperCase();if(v===i.dataset.from||/^[A-Z]{2}$/.test(v)){changed(code);return;}clearTimeout(timers[code]);say('A section code is 2 capital letters (A-Z).');};});
var s=sc.querySelector('select.addsel');if(s)s.onchange=function(){if(s.value)mark(sc,s.value);s.value='';};
var pk=sc.querySelector('button.pick-on-image');if(pk)pk.onclick=function(){setPick(sc,!(sh&&sh.classList.contains('picking')));};
if(sh)sh.addEventListener('click',function(e){if(!sh.classList.contains('picking'))return;var h=e.target.closest&&e.target.closest('div.hl');if(!h||!h.classList.contains('cand')||!h.dataset.id)return;mark(sc,h.dataset.id);setPick(sc,false);say('Marked '+h.dataset.id+' as a list.');});
var lb=sc.querySelector('button.labels');if(lb)lb.onclick=function(){var on=sh.classList.toggle('labels');lb.setAttribute('aria-pressed',on?'true':'false');lb.textContent=on?'Hide ID labels':'Show ID labels';};
sc.querySelector('button.preview').onclick=function(){say('Counting...');preview(sc,false);};
sc.querySelector('button.save').onclick=function(){doSave(this,sc);};});
document.addEventListener('keydown',function(e){if(e.key==='Escape')all(document,'div.shot.picking').forEach(function(sh){setPick(sh.closest('section.scr'),false);say('');});});
all(document,'button.show').forEach(function(b){b.onclick=function(){var sc=scrOf(b.dataset.screen);if(!sc)return;all(document,'div.hl.focus').forEach(function(h){h.classList.remove('focus');});
var hs=all(sc,'div.hl'),h=(b.dataset.fid&&hs.filter(function(x){return x.dataset.fid===b.dataset.fid;})[0])||(b.dataset.node?(hs.filter(function(x){return x.classList.contains('pend')&&x.dataset.node===b.dataset.node;})[0]||hs.filter(function(x){return x.dataset.node===b.dataset.node;})[0]):b.dataset.id?hs.filter(function(x){return x.dataset.id===b.dataset.id;})[0]:null);
if(h){h.classList.add('focus');h.scrollIntoView({block:'center',inline:'nearest'});say('');}else{sc.scrollIntoView({block:'start'});say('Not on the picture of '+sc.dataset.screen+': there is no box for it.');}};});
document.addEventListener('click',function(e){var t=e.target.closest&&e.target.closest('a.goto,span.left.todo');if(!t)return;e.preventDefault();
if(t.tagName==='A'){goTo(document.getElementById(t.getAttribute('href').slice(1)));return;}
var sc=t.closest('section.scr');goTo(sc&&unans(qsOf(sc.dataset.screen))[0]);});
document.addEventListener('keydown',function(e){var t=e.target;if((e.key==='Enter'||e.key===' ')&&t.matches&&t.matches('span.left.todo')){e.preventDefault();t.click();}});
window.addEventListener('resize',barH);if(window.ResizeObserver)new ResizeObserver(barH).observe(document.getElementById('bar'));barH();
document.getElementById('preview-all').onclick=checkAll;
var GONE=function(q){return q.dataset.kind==='gone'||q.dataset.kind==='cgone';},rg=document.getElementById('retire-gone');
var QA=function(){return all(document,'div.q');};if(!QA().some(GONE))rg.hidden=true;
rg.onclick=function(){var n=0;QA().forEach(function(q){if(!GONE(q)||chosen(q))return;var r=q.querySelector('input[type=radio][value=retire]');if(!r)return;r.checked=true;r.dispatchEvent(new Event('change',{bubbles:true}));n++;});
msg.textContent=n?n+' gone ID(s) set to Retire: check them, then Submit.':'No unanswered gone ID left.';};
document.getElementById('save').onclick=function(){doSave(this,null);};
all(document,'button.save-cmp').forEach(function(b){b.onclick=function(){doSave(b,'cmp');};});
all(document,'section.scr').forEach(function(sc){sc.dataset.nids=sc.dataset.nids||'0';});
restore();toc();
try{var ar=sessionStorage.getItem('vd-ids-after');sessionStorage.removeItem('vd-ids-after');if(ar){var am=JSON.parse(ar);if(am&&typeof am.t==='string')showAfter(am);}}catch(e){}})();`;

// The questions the page shows for this ledger: { screens: { [code]: [key] }, components: [key] } (a screen with none is left out).
// Built by the card builders themselves, so the server and the page never count by two sets of rules.
export function openQuestions({ ledger, report = null, hand = null }) {
  const rep = (report && report.screens) || {};
  const keys = (cards) => cards.map((c) => /data-key="([^"]*)"/.exec(c)[1]);
  const screens = {};
  for (const L of Object.values((ledger && ledger.screens) || {})) {
    const k = keys(screenQuestions(L, rep[L.screen], hand && hand[L.screen], listCandidates(L)));
    if (k.length) screens[L.screen] = k;
  }
  return { screens, components: keys(componentQuestions((ledger && ledger.components) || {}).out) };
}

// plan 14 Task 14 (spec §13, choice a): the component IDs a shared design system renamed (ledger formerId), one line
// each "C-Card → C-A2-Card"; '' (no byte) when there is none, so a project without shared gets the page as before.
function renamedSection(C) {
  const rows = (C.components || []).filter((c) => c.formerId).map((c) => `<li><code>${esc(c.formerId)}</code> → <code>${esc(c.id)}</code></li>`);
  if (!rows.length) return '';
  return `<section id="renamed"><h2>IDs renamed by the shared design system</h2>
<p class="small">These components are private to this app, so the shared design system names them &lt;app&gt;-&lt;name&gt; and their IDs changed. The old ID is retired and never given again; screen node IDs do not change.</p>
<ul>${rows.join('')}</ul></section>
`;
}

export function idsPage({ ledger, report, irScreens = [], shots = {}, candidates = null, hand = null, lost = null, cmd, title = 'Review the IDs' }) {
  qn = 0;
  const rep = (report && report.screens) || {};
  const ir = new Map();
  for (const s of irScreens || []) { try { ir.set(screenCode(s.id ?? s.name), s); } catch { /* a screen with a bad code has no ledger */ } }
  const screens = Object.values(ledger.screens || {});
  const candOf = (L) => (candidates && candidates[L.screen]) || listCandidates(L);
  const qs = new Map(screens.map((L) => [L.screen, screenQuestions(L, rep[L.screen], hand && hand[L.screen], candOf(L), (lost && lost[L.screen]) || [])]));
  const cq = componentQuestions(ledger.components || {});
  const nq = [...qs.values()].reduce((n, x) => n + x.length, 0) + cq.out.length;
  // the box on top: a table of contents (one line per screen with questions), then the components' own group
  const toc = screens.filter((L) => qs.get(L.screen).length).map((L) => { const k = qs.get(L.screen).length; return `<p class="toc" data-screen="${esc(L.screen)}"><span>${esc(L.screen)}: ${plural(k, 'question')} not answered</span> <a class="goto" href="#${qs.get(L.screen)[0].match(/id="(q-\d+)"/)[1]}">→ Go to</a></p>`; });
  const groups = [...toc];
  if (cq.out.length || cq.info.length) groups.push(`<div class="qgroup" data-components="1"><h3>Components</h3>${cq.out.join('\n')}${cq.info.length ? `<p class="small">${cq.info.length} node(s) added by hand in a component; Submit components makes their IDs official.</p><details class="more cmp"><summary>Details <span class="muted">· the IDs of nodes added by hand</span></summary><div class="tw"><table><tr><th>ID</th><th>Figma</th><th>status</th></tr>${cq.info.join('')}</table></div></details>` : ''}<p><button type="button" class="save-cmp primary">Submit components</button></p></div>`);
  const blocks = screens.map((L) => screenBlock(L, rep[L.screen], ir.get(L.screen), shots && shots[L.screen], candOf(L), qs.get(L.screen), hand && hand[L.screen])).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${BRAND_HEAD}<title>${esc(title)}</title>
<style>${CSS}</style></head><body data-cmd="${esc(cmd)}">
<header id="bar">${brandTitle(esc(title))}<span class="acts"><button type="button" id="retire-gone" title="Choose Retire on every unanswered Gone from the HTML card (screens and components); nothing is saved until Submit">Retire all gone</button><button type="button" id="preview-all">Preview all</button><button type="button" id="save" class="primary">Submit all</button></span><div id="msg" role="status"></div><div id="gate" role="alertdialog" aria-label="Questions not answered" hidden></div><p id="unsaved" class="small" hidden></p></header>
<p class="small">Answer what needs your decision, check the lists of each screen on its picture, then <b>Submit</b>: every proposed ID of a submitted screen becomes official, and only official IDs go to Figma. A screen you do not submit stays as it is. <b>Preview</b> shows the result without saving; a list can be switched back at any time, also after Submit.</p>
<section id="todo"><h2>Needs your decision (<span id="todo-n">${nq}</span>)</h2>
${groups.length ? groups.join('\n') : '<p class="none">Nothing to decide.</p>'}
</section>
${renamedSection(ledger.components || {})}${blocks || '<p class="err">No screen in the ledger: run ids.mjs first.</p>'}
${fileLock(cmd)}
<script>${JS}</script>
${BRAND_FOOT}
</body></html>
`;
}
