// Review page of the shared design system (plan 14 Task 8, spec §7.2-7.4, §8, §13): the user answers, per item of the
// compare (shared.mjs shared.json), what happens to it, sees what the change touches, and presses Submit. answer.mjs
// --shared serves it at /shared; the same server answers POST /shared/check and POST /shared/save.
//
// hubPage({ report, choices, impact, sig, decl, cmd, title, first, stale }) -> HTML
//   report = shared.json { v, app, hub, items, open }; choices = the saved choices { [item id]: { value, hub, choice } }
//   (hub-choices.mjs readChoices(...).choices: a saved choice still valid for the item's value / hub is checked, else the
//   group's default, a Different item none); impact = reviewState(...).impact; sig = shared.json.hub, the hub signature at
//   compare (page attribute data-sig, sent back by Submit: a hub changed since is refused, 409); decl = hub vd-shared.json
//   (a hub without decl.figma.mode adds the question "Figma set-up: one file | library", values file | library, no default).
//   first (final review I2) = the hub has no token yet (the first app): section#first with button#all-promote "Create the
//   shared design system from this one" checks "Add it to the shared design system" on every New item (each one can be
//   changed afterwards). stale (final review I4 / M7) = the reason a Submit would be refused now (hub.mjs
//   hubChangedMessage): p#stale.err under the bar says it and button#save is disabled. A Submit saved says the next step
//   (run ds of this app again, then node core/next.mjs); a server that does not answer gives an error in #msg (M2).
//   Structure the page script relies on: div#bar (button#save, #msg), section#todo with span#todo-n (questions not
//   answered), section#impact (the live result of /shared/check: div.imp[data-id] with p.chg "Change shared: <label>",
//   p.aff "Affected: A1 — 2 screens (AUTH-01-M, AUTH-02-M)", button.showlist "Show the list" and ul.full; p.unused; p#added),
//   sections Different, Same, New (in that order) of div.q#q-<n>[data-id][data-kind][data-group], class open (Not answered) or
//   answered, span.qstate "Not answered" | "Answered: <label>", radio choices label.opt > input[type=radio][name="q<n>"][value].
//   The Figma set-up question is div.q[data-kind="figma"][data-id="figma-mode"]. Radios of a Different item start unchecked.
// reviewState({ items, picks, hub, app, components, figmaOk }) -> { open, impact: { items, unused, added }, added }
//   picks = { [item id]: choice }; withDependencies adds the New tokens a component needs (added = their ids). open = items
//   with no pick and no default (+ the Figma question when figmaOk is false). impact.items = per Different item picked
//   edit-shared / promote / merge-states: { id, label: 'role/color-primary #1a73e8 → #1565c0', affected: [{ app, screens }] }
//   (hub-impact.mjs affectedScreens; primitive ids are not looked up); impact.unused = names of shared roles / components
//   this app stops using (picked private) that no other app of the hub uses (reported only; deleting one, or making it
//   private again, is out of scope, §13; primitives are not tracked).
import { CHOICE_OPTIONS, CHOICE_DEFAULT, openItems, withDependencies } from './hub-choices.mjs';
import { affectedScreens } from './hub-impact.mjs';
import { fileLock } from './page-lock.mjs';
import { PAGE_TOKENS } from './page-tokens.mjs';
import { BRAND_HEAD, BRAND_FOOT, BRAND_CSS, brandTitle } from './brand.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

export const FIGMA_MODES = ['file', 'library'];
const LABEL = {
  shared: ['Use the shared one', 'this app uses the shared item as it is'],
  private: ['Keep it private to this app', 'stays in this app only, not in the shared design system'],
  promote: ['Add it to the shared design system', 'every app can use it afterwards'],
  'edit-shared': ['Change the shared one', 'every app that uses it changes too'],
  'merge-states': ['Add this app\'s states to the shared one', 'the shared component keeps its states and takes these'],
  'drop-states': ['Do not use this app\'s extra states', 'the shared component stays as it is'],
};
const FIGMA_LABEL = { file: ['One file', 'the shared design system and every app live in one Figma file'], library: ['Library', 'the shared design system is a library file, each app has its own file (Figma Pro)'] };
const labelOf = (c) => (LABEL[c] || [c, ''])[0];
const nameOf = (it) => (it.kind === 'role' ? it.name.replace(/\./g, '/') : it.kind === 'component' ? `component/${it.name}` : it.name);
const SECTIONS = [['diff', 'Different', 'The shared design system has this item with another value. No default: answer each one.'], ['same', 'Same', 'Already in the shared design system. Default: use it.'], ['new', 'New', 'Only in this app. Default: keep it private.']];

// ---- state: the choices the page starts from, the impact, what a component drags in ---------------------------------

export function reviewState({ items, picks = {}, hub = null, app = '', components = {}, figmaOk = true } = {}) {
  const dep = withDependencies(items, picks, components);
  const eff = dep.picks;
  const open = items.filter((i) => eff[i.id] === undefined && CHOICE_DEFAULT(i) === undefined).length + (figmaOk ? 0 : 1);
  const out = [];
  for (const it of items) {
    const c = eff[it.id];
    if (it.kind === 'primitive' || it.group !== 'diff') continue;
    if (c !== 'edit-shared' && c !== 'promote' && c !== 'merge-states') continue;
    const label = it.states
      ? `${nameOf(it)} (states: +${(it.states.appOnly || []).join(', ') || 'none'})`
      : it.kind === 'component' ? `${nameOf(it)} (structure changes)` : `${nameOf(it)} ${it.hub} → ${it.app}`;
    out.push({ id: it.id, label, affected: hub ? affectedScreens(hub, [it.id]) : [] });
  }
  const unused = [];
  if (hub) {
    const others = (name) => (hub.apps || []).some((e) => e.app !== app && [...((e.uses && e.uses.tokens) || []), ...((e.uses && e.uses.components) || [])].includes(name));
    for (const it of items) {
      if (it.kind === 'primitive' || it.group === 'new' || eff[it.id] !== 'private') continue;
      const mine = (hub.apps || []).find((e) => e.app === app);
      const uses = mine ? [...((mine.uses && mine.uses.tokens) || []), ...((mine.uses && mine.uses.components) || [])] : [];
      if (uses.includes(it.name) && !others(it.name)) unused.push(it.name);
    }
  }
  return { open, impact: { items: out, unused: unused.sort(cmp), added: dep.added }, added: dep.added };
}

// ---- the page ---------------------------------------------------------------------------------------------------------

function valueBlock(it) {
  if (it.states) {
    const a = it.states.appOnly || [], h = it.states.hubOnly || [];
    return `<p class="vals">${a.length ? `States only in this app: <code>${esc(a.join(', '))}</code>. ` : ''}${h.length ? `States only in the shared one: <code>${esc(h.join(', '))}</code>.` : ''}</p>`;
  }
  if (it.group === 'diff' && it.kind !== 'component') return `<p class="vals">This app: <code>${esc(it.app)}</code> · Shared: <code>${esc(it.hub)}</code></p>`;
  if (it.group === 'diff') return '<p class="vals">The structure differs from the shared component (same name).</p>';
  // final review M4: a Same item shows the shared value; a role the hub won (ds kept the app's own value apart) shows that too
  if (it.group === 'same' && it.kind !== 'component') return `<p class="vals">Shared: <code>${esc(it.hub ?? it.app)}</code>${it.hub != null && String(it.hub) !== String(it.app) ? ` · this app's own value: <code>${esc(it.app)}</code>` : ''}</p>`;
  if (it.kind !== 'component') return `<p class="vals"><code>${esc(it.app)}</code></p>`;
  return '';
}

const impactHtml = (impact) => {
  const rows = (impact.items || []).map((x) => {
    const aff = x.affected || [];
    const line = aff.length ? aff.map((a) => `${esc(a.app)} — ${a.screens.length} screen${a.screens.length === 1 ? '' : 's'} (${esc(a.screens.slice(0, 3).join(', '))}${a.screens.length > 3 ? ', …' : ''})`).join(', ') : 'no screen';
    const full = aff.map((a) => `<li>${esc(a.app)}: ${esc(a.screens.join(', '))}</li>`).join('');
    return `<div class="imp" data-id="${esc(x.id)}"><p class="chg">Change shared: ${esc(x.label)}</p><p class="aff">Affected: ${line}</p>${aff.length ? `<button type="button" class="showlist" aria-expanded="false">Show the list</button><ul class="full" hidden>${full}</ul>` : ''}</div>`;
  });
  const unused = (impact.unused || []).map((n) => `<p class="unused"><code>${esc(n)}</code> is not used by any app any more (it stays in the shared design system).</p>`);
  const added = (impact.added || []).length ? `<p id="added" class="small">Also added to the shared design system because a component you add needs them: ${impact.added.map((a) => `<code>${esc(a)}</code>`).join(', ')}.</p>` : '<p id="added" class="small" hidden></p>';
  return `${rows.join('\n') || '<p class="none">No shared item changes.</p>'}${unused.join('')}${added}`;
};

export function hubPage({ report, choices = {}, impact = { items: [], unused: [], added: [] }, sig = '', decl = null, cmd = '', title = 'Shared design system', first = false, stale = null } = {}) {
  const items = report.items || [];
  const open = new Set(openItems(items, choices).map((i) => i.id));
  let n = 0;
  const radios = (name, opts, checked, labels) => opts.map((o) => `<label class="opt"><input type="radio" name="${name}" value="${esc(o)}"${o === checked ? ' checked' : ''}><span>${esc(labels(o)[0])}</span> <span class="cons">${esc(labels(o)[1])}</span></label>`).join('');
  const card = (it) => {
    n += 1;
    const saved = choices[it.id] && !open.has(it.id) ? choices[it.id].choice : undefined;
    const pick = saved !== undefined && CHOICE_OPTIONS(it).includes(saved) ? saved : CHOICE_DEFAULT(it);
    const opts = CHOICE_OPTIONS(it);
    return `<div class="q ${pick ? 'answered' : 'open'}" id="q-${n}" data-id="${esc(it.id)}" data-kind="${esc(it.kind)}" data-group="${esc(it.group)}"><div class="qh"><b>${esc(nameOf(it))}</b> <span class="kind">${esc(it.kind)}</span><span class="qstate">${pick ? `Answered: ${esc(labelOf(pick))}` : 'Not answered'}</span></div>${valueBlock(it)}<div class="opts">${radios(`q${n}`, opts, pick, (o) => [LABEL[o] ? (it.group === 'diff' && o === 'private' ? 'Keep it private to this app (name with the app prefix)' : LABEL[o][0]) : o, (LABEL[o] || ['', ''])[1]])}</div></div>`;
  };
  const sec = SECTIONS.map(([g, h, note]) => {
    const list = items.filter((i) => i.group === g);
    return `<section class="grp" data-group="${g}"><h2>${h} (${list.length})</h2><p class="small muted">${note}</p>${list.map(card).join('\n') || '<p class="none">Nothing here.</p>'}</section>`;
  }).join('\n');
  const needFigma = !(decl && decl.figma && FIGMA_MODES.includes(decl.figma.mode));
  let figma = '';
  if (needFigma) {
    n += 1;
    figma = `<section class="grp" data-group="figma"><h2>Figma set-up</h2><div class="q open" id="q-${n}" data-id="figma-mode" data-kind="figma"><div class="qh"><b>Figma set-up: one file | library</b><span class="qstate">Not answered</span></div><div class="opts">${radios(`q${n}`, FIGMA_MODES, null, (o) => FIGMA_LABEL[o])}</div></div></section>`;
  }
  const left = items.filter((i) => CHOICE_DEFAULT(i) === undefined && !(choices[i.id] && !open.has(i.id))).length + (needFigma ? 1 : 0);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${BRAND_HEAD}<title>${esc(title)}</title>
<style>${CSS}</style></head><body data-cmd="${esc(cmd)}" data-sig="${esc(sig)}" data-app="${esc(report.app)}">
<header id="bar">${brandTitle(esc(`${title} · ${report.app || ''}`))}<span class="acts"><button type="button" id="save" class="primary"${stale ? ' disabled' : ''}>Submit</button></span><span id="msg" role="status"></span></header>
${stale ? `<p id="stale" class="err">${esc(stale)}</p>\n` : ''}<p class="small">Answer what the shared design system should do with each item of <b>${esc(report.app || 'this app')}</b>, check what a change touches, then <b>Submit</b>: the shared design system is written and your answers are kept for the next run. If the shared design system changed since the compare, Submit is refused: run ds of this app again, then node core/next.mjs.</p>
${first ? '<section id="first"><h2>No shared design system yet</h2><p class="small">This app is the first one. Start the shared design system with all of its items, then change any item below before you Submit.</p><button type="button" id="all-promote">Create the shared design system from this one</button></section>\n' : ''}
<section id="todo"><h2>Needs your decision (<span id="todo-n">${left}</span>)</h2><p class="small">Items with no default (the Different ones) must be answered first.</p></section>
<section id="impact"><h2>Before you submit</h2>${impactHtml(impact)}</section>
${figma}
${sec}
${cmd ? fileLock(cmd) : ''}
<script>${JS}</script>
${BRAND_FOOT}
</body></html>
`;
}

const CSS = `${PAGE_TOKENS}
${BRAND_CSS}
*{box-sizing:border-box;border-radius:0}body{margin:0 auto;max-width:960px;padding:0 24px 24px;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,"Segoe UI",system-ui,Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
h1{font-size:20px;font-weight:700;margin:0}h2{font-size:17px;font-weight:650;margin:22px 0 8px;border-top:1px solid var(--line);padding-top:12px}
.muted{color:var(--muted)}.small{font-size:12px}.acts{display:flex;gap:6px;margin-left:auto}
#bar{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);margin:0 -24px;padding:12px 24px 10px;display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;z-index:5}#msg{flex-basis:100%;min-height:1.4em}#msg.err{color:var(--fail)}#msg.ok{color:var(--pass)}
button{font:inherit;font-size:13px;font-weight:600;padding:6px 14px;border:1px solid var(--line2);background:var(--card);color:var(--fg);cursor:pointer;border-radius:0}button.primary{background:var(--accent);color:var(--on);border-color:var(--accent)}
code{font:12px ui-monospace,SFMono-Regular,Menlo,monospace;background:var(--code);padding:1px 4px;overflow-wrap:anywhere}
#stale{border:1px solid var(--fail);border-left:4px solid var(--fail);background:var(--card);color:var(--fail);padding:8px 12px;margin:12px 0;font-weight:600}button:disabled{opacity:.5;cursor:not-allowed}
#first{background:var(--card);border:1px solid var(--line);border-top:3px solid var(--accent);padding:6px 18px 12px;margin:16px 0}#first h2{border:0;margin:8px 0;padding:0}
#todo,#impact{background:var(--card);border:1px solid var(--line);border-top:3px solid var(--warn);padding:6px 18px 12px;margin:16px 0}#todo h2,#impact h2{border:0;margin:8px 0;padding:0}#impact{border-top-color:var(--line2)}
.imp{border-left:3px solid var(--warn);padding:2px 10px;margin:8px 0}.imp p{margin:2px 0}.imp ul{margin:4px 0 4px 18px;padding:0}.chg{font-weight:600}.unused{color:var(--muted)}.none{color:var(--pass)}
.q{background:var(--card);border:1px solid var(--line);border-left:4px solid var(--line2);padding:8px 12px;margin:0 0 8px;scroll-margin-top:90px}.q.open{border-left-color:var(--warn)}.q.answered{border-left-color:var(--pass)}
.qh{display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}.kind{font-size:12px;color:var(--muted)}.qstate{margin-left:auto;font-size:12px;color:var(--warn)}.q.answered .qstate{color:var(--pass)}.vals{margin:4px 0}
.opts{display:flex;flex-direction:column;gap:4px;margin-top:6px}label.opt{display:block;cursor:pointer;padding:5px 10px;border:1px solid var(--line2);background:var(--card)}label.opt:has(input:checked){border-color:var(--accent);background:var(--accent-soft)}.cons{color:var(--muted);font-size:12px}
input[type=radio]{accent-color:var(--pass)}
@media (max-width:720px){body{padding:0 16px 16px}#bar{margin:0 -16px;padding:10px 16px 8px}}`;

const JS = `(function(){
var qs=[].slice.call(document.querySelectorAll('div.q')),body=document.body,timer=null,msg=document.getElementById('msg');
function chosen(q){var r=q.querySelector('input:checked');return r?r.value:null;}
function labelOf(q){var r=q.querySelector('input:checked');return r?r.parentNode.querySelector('span').textContent:'';}
function picks(){var p={};qs.forEach(function(q){if(q.getAttribute('data-kind')==='figma')return;var c=chosen(q);if(c)p[q.getAttribute('data-id')]=c;});return p;}
function figma(){var q=document.querySelector('div.q[data-kind="figma"]');return q?chosen(q):null;}
function body_(){return {sig:body.getAttribute('data-sig'),picks:picks(),figmaMode:figma()};}
function post(path,b){return fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,status:r.status,j:j};});});}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;}
function show(text,kind){msg.textContent=text;msg.className=kind||'';}
function renderImpact(r){var box=document.getElementById('impact');[].slice.call(box.children).forEach(function(c){if(c.tagName!=='H2')box.removeChild(c);});
 var imp=r.impact||{items:[],unused:[],added:[]};
 if(!imp.items.length)box.appendChild(el('p','none','No shared item changes.'));
 imp.items.forEach(function(x){var d=el('div','imp');d.setAttribute('data-id',x.id);d.appendChild(el('p','chg','Change shared: '+x.label));
  var aff=x.affected||[];var line=aff.length?aff.map(function(a){return a.app+' \\u2014 '+a.screens.length+' screen'+(a.screens.length===1?'':'s')+' ('+a.screens.slice(0,3).join(', ')+(a.screens.length>3?', \\u2026':'')+')';}).join(', '):'no screen';
  d.appendChild(el('p','aff','Affected: '+line));
  if(aff.length){var b=el('button','showlist','Show the list');b.type='button';b.setAttribute('aria-expanded','false');var u=el('ul','full');u.hidden=true;aff.forEach(function(a){u.appendChild(el('li','',a.app+': '+a.screens.join(', ')));});d.appendChild(b);d.appendChild(u);}
  box.appendChild(d);});
 (imp.unused||[]).forEach(function(n){box.appendChild(el('p','unused',n+' is not used by any app any more (it stays in the shared design system).'));});
 var a=el('p','small');a.id='added';if((imp.added||[]).length)a.textContent='Also added to the shared design system because a component you add needs them: '+imp.added.join(', ')+'.';else a.hidden=true;box.appendChild(a);
 document.getElementById('todo-n').textContent=r.open;}
function down(e){show('The page server does not answer ('+(e&&e.message||e)+'): start answer.mjs --shared again.','err');}
function check(){return post('/shared/check',body_()).then(function(r){if(r.ok)renderImpact(r.j);else show(r.j.error||'check failed','err');}).catch(down);}
function later(){clearTimeout(timer);timer=setTimeout(check,250);}
function mark(q){q.className='q answered';q.querySelector('.qstate').textContent='Answered: '+labelOf(q);}
qs.forEach(function(q){[].forEach.call(q.querySelectorAll('input[type=radio]'),function(r){r.addEventListener('change',function(){mark(q);later();});});});
var all=document.getElementById('all-promote');
if(all)all.addEventListener('click',function(){qs.forEach(function(q){if(q.getAttribute('data-group')!=='new')return;var r=q.querySelector('input[value="promote"]');if(r){r.checked=true;mark(q);}});later();show('Every New item is set to "Add it to the shared design system". Change any item below, then Submit.','ok');});
document.getElementById('impact').addEventListener('click',function(e){var b=e.target;if(b.className!=='showlist')return;var u=b.parentNode.querySelector('ul.full');u.hidden=!u.hidden;b.setAttribute('aria-expanded',String(!u.hidden));b.textContent=u.hidden?'Show the list':'Hide the list';});
document.getElementById('save').addEventListener('click',function(){clearTimeout(timer);show('Saving\\u2026');post('/shared/save',body_()).then(function(r){
 if(r.ok){show('Saved to the shared design system ('+r.j.written+' files). Next: run ds of this app again, then node core/next.mjs.','ok');document.getElementById('save').disabled=true;return;}
 var t=r.j.error||'not saved';if(r.j.unanswered&&r.j.unanswered.length)t+=': '+r.j.unanswered.join(', ');show(t,'err');
 if(r.j.unanswered&&r.j.unanswered.length){var f=document.querySelector('div.q[data-id="'+r.j.unanswered[0]+'"]');if(f&&f.scrollIntoView)f.scrollIntoView();}
 }).catch(down);});
check();
})();`;
