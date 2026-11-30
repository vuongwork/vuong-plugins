// ID review page (plan 6, Task 5): the user looks at the IDs proposed for every screen, answers what the ids step
// could not decide, and presses Submit: that makes every proposed ID official. answer.mjs --ids serves it at /ids.
//
// Answers body (POST /ids/check, /ids/save):
//   { screens: { [code]: { sections: { [old code]: new code }, matches: { [node path]: old ID | 'new' },
//                          deleted: [ID of a gone node, or of a node added by hand to skip], figmaDeleted: [ID deleted in
//                          Figma while still in the HTML], copiesSkipped: ['<ID> [<i>]' list item added by hand to
//                          leave without ID], figmaPick: { 'ID' | 'ID [i]': Figma node id that keeps the ID },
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
// idsPage({ ledger, report, irScreens, cmd }) -> HTML: one block per screen (sketch of the sections and loop groups
//   from the IR boxes, sections table, loop groups, open match questions, IDs gone from the HTML, IDs deleted in Figma
//   (report figmaGone), IDs not in Figma yet (report notInFigma: no control), hand-made nodes), then the component
//   questions. Opened as a file the controls are locked (page-lock.mjs).
import { copyFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { approve, approveComponents, writeLedger, screenText, componentsText } from './ids-ledger.mjs';
import { IdError, screenCode } from './ids-format.mjs';
import { fileLock } from './page-lock.mjs';
import { screenSize } from './ids-shots.mjs';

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
    const ans = { sections: strMap(a.sections, `${code} sections`), matches: strMap(a.matches, `${code} matches`), deleted: strs(a.deleted, `${code} deleted`), figmaDeleted: strs(a.figmaDeleted, `${code} figmaDeleted`), copiesSkipped: strs(a.copiesSkipped, `${code} copiesSkipped`), figmaPick: strMap(a.figmaPick, `${code} figmaPick`),
      loopsDropped: strs(a.loopsDropped, `${code} loopsDropped`), loopsAdded: strs(a.loopsAdded, `${code} loopsAdded`) };
    if (ans.loopsDropped.length || ans.loopsAdded.length) loopsChanged = true;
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

function sketch(L, irScreen) {
  const { w: W, h: H } = screenSize(irScreen);
  const rect = (path) => { const n = findIr(irScreen.tree, path); return n && Array.isArray(n.rA) && n.rA.length === 4 && n.rA.every(Number.isFinite) ? n.rA : null; };
  const parts = [];
  let w = W, h = H;
  const loops = L.nodes.filter((e) => e.origin === 'html' && e.loop === e.id && e.node != null && e.status !== 'deleted');
  loops.forEach((e, i) => {
    for (const p of [e.node, ...(e.copies || []).map((c) => c.node)]) {
      const r = rect(p);
      if (r) { parts.push(`<rect class="loop-rect l${i % 4}" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"><title>${esc(e.id)}</title></rect>`); w = Math.max(w, r[0] + r[2]); h = Math.max(h, r[1] + r[3]); }
    }
  });
  for (const [code, s] of Object.entries(L.sections)) {
    const r = rect(s.root);
    if (!r) continue;
    parts.push(`<rect class="sec-rect" x="${r[0]}" y="${r[1]}" width="${r[2]}" height="${r[3]}"><title>${esc(code)} ${esc(s.name)}</title></rect><text class="sec-label" x="${r[0] + 4}" y="${r[1] + 14}">${esc(code)}</text>`);
    w = Math.max(w, r[0] + r[2]); h = Math.max(h, r[1] + r[3]);
  }
  return `<svg class="sketch" viewBox="0 0 ${w} ${h}" role="img" aria-label="Sections and list groups of ${esc(L.screen)}"><rect class="frame" x="0" y="0" width="${W}" height="${H}"/>${parts.join('')}</svg>`;
}

function screenBlock(L, rep, irScreen) {
  const c = (st) => L.nodes.filter((e) => e.status === st).length;
  const byId = new Map(L.nodes.map((e) => [e.id, e]));
  const label = (id) => { const e = byId.get(id); return e ? `${id}  ${e.kind}${e.name ? ` "${e.name}"` : ''}` : id; };
  const secRows = Object.entries(L.sections).map(([code, s]) => {
    const locked = L.nodes.some((e) => inSection(L, e.id, code) && e.status !== 'proposed');
    const n = L.nodes.filter((e) => inSection(L, e.id, code)).length;
    return `<tr><td><input class="sec" data-from="${esc(code)}" value="${esc(code)}" maxlength="2" size="3" aria-label="code of section ${esc(code)}"${locked ? ' readonly title="has official IDs: the code cannot change"' : ''}></td><td>${esc(s.name)}</td><td><code>${esc(s.root)}</code></td><td>${n}</td><td>${locked ? 'official' : 'proposed'}</td></tr>`;
  }).join('');
  const loops = L.nodes.filter((e) => e.origin === 'html' && e.loop === e.id && e.status !== 'deleted' && e.node != null);
  const dropped = (L.loops && L.loops.dropped) || [], added = (L.loops && L.loops.added) || [];
  const loopRows = loops.map((e, i) => `<tr><td><span class="sw l${i % 4}"></span><code>${esc(e.id)}</code></td><td>${esc(e.name)}</td><td>${(e.copies || []).length + 1}</td><td><label><input type="checkbox" class="drop" data-id="${esc(e.id)}"> not a list</label></td></tr>`).join('');
  const tplSet = new Set(loops.map((e) => e.id));
  const cand = L.nodes.filter((e) => e.origin === 'html' && e.node != null && e.status !== 'deleted' && e.id !== L.screen && !tplSet.has(e.id) && e.kind !== 'text' && e.kind !== 'icon' && !added.includes(e.id));
  const na = (rep && rep.loopsNotApplied) || 0;
  const matchRows = (L.pending || []).filter((p) => p.candidates.length).map((p) => `<tr><td><code>${esc(p.node)}</code> ${esc(p.kind)}${p.name ? ` "${esc(p.name)}"` : ''}</td><td><select class="match" data-node="${esc(p.node)}" aria-label="match of ${esc(p.node)}"><option value="">(decide later)</option>${p.candidates.map((x) => `<option value="${esc(x)}">${esc(label(x))}</option>`).join('')}<option value="new">new node, new ID</option></select></td></tr>`).join('');
  const below = (L.pending || []).filter((p) => !p.candidates.length).length;
  const goneIds = ((rep && rep.gone) || []).filter((id) => byId.has(id) && byId.get(id).status !== 'deleted');
  // Task 7: an ID deleted by hand in Figma whose node is still in the HTML is marked with figmaDeleted
  const fg = new Set((rep && rep.figmaGone) || []);
  const goneRow = (id) => `<tr><td><code>${esc(id)}</code> ${esc(byId.get(id).kind)}${byId.get(id).name ? ` "${esc(byId.get(id).name)}"` : ''}</td><td><label><input type="checkbox" class="${fg.has(id) && byId.get(id).origin === 'html' && byId.get(id).node != null ? 'fgone' : 'gone'}" data-id="${esc(id)}"> mark deleted</label></td></tr>`;
  // gone from the HTML, and deleted by hand in Figma (two lists: a node deleted in Figma may still be in the HTML)
  const goneRows = goneIds.filter((id) => !fg.has(id)).map(goneRow).join('');
  const fgRows = goneIds.filter((id) => fg.has(id)).map(goneRow).join('');
  // the HTML has these nodes, the built screen does not (kept as edited by hand): no question, nothing to mark
  const nfRows = ((rep && rep.notInFigma) || []).filter((id) => byId.has(id)).map((id) => `<tr><td><code>${esc(id)}</code> ${esc(byId.get(id).kind)}${byId.get(id).name ? ` "${esc(byId.get(id).name)}"` : ''}</td><td>${esc(byId.get(id).status)}</td></tr>`).join('');
  const hand = L.nodes.filter((e) => e.origin === 'figma' && e.status !== 'deleted' && !fg.has(e.id));
  const handRows = [...hand.map((e) => `<tr><td><code>${esc(e.id)}</code>${e.inCopy ? ` <span class="muted small">added in list item ${esc(e.inCopy)} only</span>` : ''}</td><td>${esc(e.kind)}</td><td>${esc(e.name)}</td><td>${esc(e.figma)}</td><td>${esc(e.status)}</td><td>${e.status === 'proposed' ? `<label><input type="checkbox" class="gone" data-id="${esc(e.id)}"> skip: no ID</label>` : ''}</td></tr>`),
    // list items added by hand (the template's ID with a new index): written only after Submit
    ...L.nodes.filter((e) => e.loop === e.id).flatMap((e) => (e.copies || []).filter((c) => c.origin === 'figma' && c.status !== 'deleted').map((c) => `<tr><td><code>${esc(e.id)} [${esc(c.i)}]</code> <span class="muted small">list item</span></td><td>${esc(e.kind)}</td><td>${esc(e.name)}</td><td>${esc(c.figma)}</td><td>${esc(c.status)}</td><td>${c.status === 'proposed' ? `<label><input type="checkbox" class="cskip" data-id="${esc(e.id)} [${esc(c.i)}]"> skip: not a list item</label>` : ''}</td></tr>`))].join('');
  const hc = rep && rep.hand;
  const pickRows = ((hc && hc.questions) || []).map((q) => { const k = q.vi ? `${q.id} [${q.vi}]` : q.id; return `<tr><td><code>${esc(k)}</code> is on ${q.fids.length} copies in Figma: which one keeps it?</td><td><select class="fpick" data-key="${esc(k)}" aria-label="Figma node of ${esc(k)}"><option value="">(decide later)</option>${q.fids.map((f) => `<option value="${esc(f)}">${esc(f)}</option>`).join('')}</select></td></tr>`; }).join('');
  const section = (title, body) => `<h3>${title}</h3>${body}`;
  return `<section class="scr" data-screen="${esc(L.screen)}"><h2>${esc(L.screen)} <span class="muted small">${c('proposed')} proposed, ${c('official')} official${c('deleted') ? `, ${c('deleted')} deleted` : ''}</span> <button type="button" class="check">Check</button> <button type="button" class="save primary">Submit this screen</button></h2>
<div class="cols"><div class="skwrap">${irScreen ? sketch(L, irScreen) : '<p class="muted small">No sketch: the screen is not in ir.json.</p>'}</div><div class="side">
${section('Sections', `<table><tr><th>code</th><th>name</th><th>root</th><th>IDs</th><th></th></tr>${secRows}</table><p class="small muted">A section code can change only while all its IDs are proposed.</p>`)}
${section('Lists (loop groups)', `${loopRows ? `<table><tr><th>template ID</th><th>name</th><th>items</th><th></th></tr>${loopRows}</table>` : '<p class="muted small">No list group found.</p>'}
<p class="small muted">Dropping a group keeps the ID of the template and everything below it; the other items get new IDs.</p>
${dropped.length ? `<p class="small">Already dropped: ${dropped.map((x) => `<code>${esc(x)}</code>`).join(', ')}</p>` : ''}${added.length ? `<p class="small">Already marked as list template: ${added.map((x) => `<code>${esc(x)}</code>`).join(', ')}</p>` : ''}${na ? `<p class="small err">${na} saved list answer(s) could not be applied (the node is gone or cannot be a list).</p>` : ''}
<p class="small">A list with 1 item or none is never guessed. Mark a single node as a list template: <select class="addsel" aria-label="node to mark as list template"><option value="">(pick a node)</option>${cand.map((e) => `<option value="${esc(e.id)}">${esc(label(e.id))}</option>`).join('')}</select> <button type="button" class="addbtn">Mark as list template</button></p><ul class="chips added"></ul>`)}
${matchRows ? section('Questions: which old ID is it?', `<table>${matchRows}</table><p class="small muted">${below} node(s) below wait with these.</p>`) : ''}
${goneRows ? section('Gone from the HTML', `<table>${goneRows}</table><p class="small muted">Kept in the ledger until you mark them deleted; a deleted ID is never given again.</p>`) : ''}
${fgRows ? section('Deleted in Figma', `<table>${fgRows}</table><p class="small muted">The last scan did not find these nodes in Figma. Mark deleted: the ID is never given again; if the screen is later built again from the HTML (figma.mjs plan --force), the rebuilt node gets a new ID.</p>`) : ''}
${nfRows ? section('Not in Figma yet', `<table><tr><th>ID</th><th>status</th></tr>${nfRows}</table><p class="small muted">The HTML has these nodes, the screen in Figma does not: it was kept as edited by hand. They keep their IDs; figma.mjs plan --force &lt;screen&gt; builds them (nodes added by hand in Figma are then lost).</p>`) : ''}
${pickRows ? section('Questions: copies made in Figma', `<table>${pickRows}</table><p class="small muted">The other copies get IDs of their own on the next ids run.</p>`) : ''}
${handRows || hc ? section('Nodes added by hand in Figma', `${hc ? `<p class="small">Last scan: ${hc.added} added, ${hc.copies} copies, ${hc.deleted} deleted, ${hc.moved} moved${hc.unwritten ? `, ${hc.unwritten} lost their ID in Figma (written again by the next ids batch)` : ''}.</p>` : ''}${handRows ? `<table><tr><th>ID</th><th>kind</th><th>name</th><th>Figma</th><th></th><th></th></tr>${handRows}</table><p class="small muted">On Submit a proposed ID becomes official and the ids batch writes it onto that Figma node; a skipped node keeps no ID and is not proposed again.</p>` : ''}`) : ''}
</div></div></section>`;
}

function componentBlock(C) {
  const rows = [];
  // Task 7: nodes added by hand in a component variant
  for (const c of C.components || []) for (const k of c.nodes || []) if (k.origin === 'figma' && k.status !== 'deleted') rows.push(`<tr><td>node <code>${esc(k.id)}</code> ${esc(k.kind)}${k.name ? ` "${esc(k.name)}"` : ''} added by hand in Figma (${esc(k.figma)})</td><td>${esc(k.status)}</td></tr>`);
  for (const p of C.pending || []) rows.push(`<tr><td>component <code>${esc(p.key)}</code> (${esc(p.kind)}, screen ${esc(p.screen)})</td><td><select class="cmatch" data-key="${esc(p.key)}" aria-label="match of component ${esc(p.key)}"><option value="">(decide later)</option>${p.candidates.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}<option value="new">new component, new ID</option></select></td></tr>`);
  for (const c of C.components || []) for (const p of c.pending || []) if (p.candidates.length) rows.push(`<tr><td>node <code>${esc(p.node)}</code> ${esc(p.kind)}${p.name ? ` "${esc(p.name)}"` : ''} in <code>${esc(c.id)}</code></td><td><select class="cmatch" data-key="${esc(p.node)}" aria-label="match of ${esc(p.node)}"><option value="">(decide later)</option>${p.candidates.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join('')}<option value="new">new node, new ID</option></select></td></tr>`);
  const nq = rows.filter((r) => r.includes('<select')).length;
  return rows.length ? `<section class="scr" data-components="1"><h2>Components <span class="muted small">${nq} question(s)</span> <button type="button" class="check">Check</button> <button type="button" class="save primary">Submit components</button></h2><table>${rows.join('')}</table></section>` : '';
}

const CSS = `:root{--bg:#fff;--fg:#1b1b1f;--muted:#5f6368;--line:#dadce0;--accent:#0b57d0;--err:#b3261e;--l0:#34a85366;--l1:#fbbc0466;--l2:#ea433566;--l3:#a142f466}
@media (prefers-color-scheme:dark){:root{--bg:#1b1b1f;--fg:#e3e3e3;--muted:#9aa0a6;--line:#3c4043;--accent:#a8c7fa;--err:#f2b8b5}}
*{box-sizing:border-box}body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 6px}h2{font-size:17px;margin:18px 0 6px;border-top:1px solid var(--line);padding-top:10px}h3{font-size:14px;margin:12px 0 4px}.muted{color:var(--muted)}.small{font-size:12px}.err{color:var(--err)}
.cols{display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start}.skwrap{flex:0 1 300px;max-height:520px;overflow:auto;border:1px solid var(--line)}.side{flex:1 1 420px;min-width:0;overflow-x:auto}
svg.sketch{width:100%;height:auto;display:block}svg .frame{fill:none;stroke:var(--line)}svg .sec-rect{fill:none;stroke:var(--accent);stroke-width:2}svg .sec-label{fill:var(--accent);font:600 14px sans-serif}
svg .l0,.sw.l0{fill:var(--l0);background:var(--l0)}svg .l1,.sw.l1{fill:var(--l1);background:var(--l1)}svg .l2,.sw.l2{fill:var(--l2);background:var(--l2)}svg .l3,.sw.l3{fill:var(--l3);background:var(--l3)}.sw{display:inline-block;width:12px;height:12px;margin-right:4px;vertical-align:middle}
table{border-collapse:collapse}th,td{border-bottom:1px solid var(--line);padding:4px 6px;text-align:left;vertical-align:top}code{font:12px ui-monospace,monospace;overflow-wrap:anywhere}
#bar{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 0;margin-bottom:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;z-index:5}
button{font:inherit;padding:5px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg);cursor:pointer}button.primary{background:var(--accent);color:var(--bg);border-color:var(--accent)}
button:disabled{opacity:.5;cursor:default}#msg{flex-basis:100%;min-height:1.4em}#msg.err{color:var(--err)}select,input{font:inherit;max-width:100%}.chips{list-style:none;margin:4px 0;padding:0}.chips li{display:inline-block;border:1px solid var(--line);border-radius:12px;padding:1px 4px 1px 8px;margin:2px}`;

const JS = `(function(){var msg=document.getElementById('msg');
function say(t,e){msg.textContent=t;msg.className=e?'err':'';}
function all(r,s){return [].slice.call(r.querySelectorAll(s));}
function collect(scope){var body={screens:{}};
(scope?(scope.dataset.screen?[scope]:[]):all(document,'section[data-screen]')).forEach(function(sc){var a={sections:{},matches:{},deleted:[],figmaDeleted:[],copiesSkipped:[],figmaPick:{},loopsDropped:[],loopsAdded:[]};
all(sc,'input.sec').forEach(function(i){var v=i.value.trim().toUpperCase();if(v!==i.dataset.from)a.sections[i.dataset.from]=v;});
all(sc,'select.match').forEach(function(s){if(s.value)a.matches[s.dataset.node]=s.value;});
all(sc,'input.gone').forEach(function(c){if(c.checked)a.deleted.push(c.dataset.id);});
all(sc,'input.fgone').forEach(function(c){if(c.checked)a.figmaDeleted.push(c.dataset.id);});
all(sc,'input.cskip').forEach(function(c){if(c.checked)a.copiesSkipped.push(c.dataset.id);});
all(sc,'select.fpick').forEach(function(s){if(s.value)a.figmaPick[s.dataset.key]=s.value;});
all(sc,'input.drop').forEach(function(c){if(c.checked)a.loopsDropped.push(c.dataset.id);});
all(sc,'ul.added li').forEach(function(l){a.loopsAdded.push(l.dataset.id);});
body.screens[sc.dataset.screen]=a;});
if(!scope||scope.dataset.components){var c={matches:{},deleted:[]};all(document,'select.cmatch').forEach(function(s){if(s.value)c.matches[s.dataset.key]=s.value;});body.components=c;}return body;}
function post(path,body){return fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});});}
function line(c){var o=[];Object.keys(c.screens).forEach(function(k){var x=c.screens[k];o.push(k+': '+x.official+' official, '+x.pending+' waiting');});return o.join('; ');}
all(document,'button.addbtn').forEach(function(b){b.onclick=function(){var sc=b.closest('section'),s=sc.querySelector('select.addsel'),ul=sc.querySelector('ul.added');if(!s.value)return;
var li=document.createElement('li');li.dataset.id=s.value;li.textContent=s.value+' ';var x=document.createElement('button');x.type='button';x.textContent='x';x.setAttribute('aria-label','remove');x.onclick=function(){li.remove();};li.appendChild(x);ul.appendChild(li);s.value='';};});
function doCheck(scope){say('Counting...');post('./ids/check',collect(scope)).then(function(x){if(!x.ok){say('Not accepted: '+(x.j.error||'error'),1);return;}say('After Submit: '+line(x.j)+'. Nothing saved yet.');},function(e){say('The server did not reply ('+e.message+'). Start it again: '+document.body.dataset.cmd,1);});}
function doSave(b,scope){b.disabled=true;say('Saving...');post('./ids/save',collect(scope)).then(function(x){b.disabled=false;if(!x.ok){say('Not saved: '+(x.j.error||'error'),1);return;}
say('Saved '+x.j.saved.length+' file(s)'+(x.j.rerun?'; the ids step ran again for the list answers':'')+(x.j.rerunError?'. The ids step failed: '+x.j.rerunError:'')+'. Reloading...');setTimeout(function(){location.reload();},1200);},function(e){b.disabled=false;say('The server did not reply ('+e.message+'). Nothing saved. Start it again: '+document.body.dataset.cmd,1);});}
document.getElementById('check').onclick=function(){doCheck(null);};
document.getElementById('save').onclick=function(){doSave(this,null);};
all(document,'section.scr').forEach(function(sc){sc.querySelector('button.check').onclick=function(){doCheck(sc);};sc.querySelector('button.save').onclick=function(){doSave(this,sc);};});})();`;

export function idsPage({ ledger, report, irScreens = [], cmd, title = 'Review the IDs' }) {
  const rep = (report && report.screens) || {};
  const ir = new Map();
  for (const s of irScreens || []) { try { ir.set(screenCode(s.id ?? s.name), s); } catch { /* a screen with a bad code has no ledger */ } }
  const blocks = Object.values(ledger.screens || {}).map((L) => screenBlock(L, rep[L.screen], ir.get(L.screen))).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="icon" href="data:,"><title>${esc(title)}</title>
<style>${CSS}</style></head><body data-cmd="${esc(cmd)}">
<h1>${esc(title)}</h1>
<p>These are the IDs proposed for every node of every screen. Rename a section code, mark what is not a list, answer the questions, then <b>Submit</b>: every proposed ID of the submitted screen becomes official, and only official IDs go to Figma. A screen you do not submit stays as it is. The top buttons act on all screens and the components. <b>Check</b> shows the result without saving.</p>
<div id="bar"><button type="button" id="check">Check: count the IDs</button><button type="button" id="save" class="primary">Submit all screens</button><div id="msg" role="status"></div></div>
${blocks || '<p class="err">No screen in the ledger: run ids.mjs first.</p>'}
${componentBlock(ledger.components || {})}
${fileLock(cmd)}
<script>${JS}</script>
</body></html>
`;
}
