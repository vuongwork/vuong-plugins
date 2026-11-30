// R108: the components chooser. The user picks on a page which classes become Figma components, instead of writing
// vd-components.json by hand: answer.mjs --components serves it and saves the choice.
//
// declFromChoice(screens, draft, picked, { overridable }) -> { decl, found, dropped }
//   picked = { [class]: { kind?, shapes? } }: the ticked classes of the draft (componentsDraft). Each becomes a
//   declaration (the draft's states and variants, the kind and shapes picked: kind one of KINDS, shapes one of SHAPES
//   and only for a class the draft gave several structures). Every component the plugin would still build from
//   classes that are not ticked (a group keyed c:... with no ticked class in its identity) is dropped by name, again
//   until none is left (a dropped block frees the groups nested in it). Bare groups (no class) stay as the plugin
//   finds them. found = findComponents with that decl, dropped = the names dropped. Throws on a class that is not in
//   the draft or a bad kind / shapes.
// chooserPage({ draft, current, target, cmd }) -> HTML: one row per draft class, ticked as current (the saved
//   declarations) says, else as the draft's advice says; kind and shapes pickers; "Check" (POST ./components/check)
//   counts what the choice builds, "Submit" (POST ./components/save) saves it and builds the components.
import { findComponents, KINDS, SHAPES } from './components.mjs';
import { fileLock } from './page-lock.mjs';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const DROP_ROUNDS = 20;

export function declFromChoice(screens, draft, picked, { overridable } = {}) {
  if (!isObj(picked)) throw new Error('"classes" must map a ticked class to { kind, shapes }');
  const classes = {};
  for (const [c, p] of Object.entries(picked)) {
    const d = draft.classes && draft.classes[c];
    if (!d) throw new Error(`"${c}" is not a class of the draft`);
    if (!isObj(p)) throw new Error(`"${c}": must be { kind, shapes }`);
    const kind = p.kind ?? d.kind;
    if (!KINDS.includes(kind)) throw new Error(`"${c}": kind "${kind}" is not one of ${KINDS.join(', ')}`);
    const o = { kind };
    if (d.states) o.states = [...d.states];
    if (d.variants) o.variants = JSON.parse(JSON.stringify(d.variants));
    if (d.stateMap) o.stateMap = { ...d.stateMap };
    if (d.name) o.name = d.name;
    if (d.shapes !== undefined) {
      const sh = p.shapes ?? d.shapes;
      if (!SHAPES.includes(sh)) throw new Error(`"${c}": shapes "${sh}" is not one of ${SHAPES.join(', ')}`);
      o.shapes = sh;
    }
    classes[c] = o;
  }
  const ticked = (key) => key.startsWith('c:') && key.slice(2).split('#')[0].split('.').slice(1).some((x) => Object.hasOwn(classes, x));
  const decl = { version: 1, classes, keep: {}, drop: [] };
  let found;
  for (let i = 0; i < DROP_ROUNDS; i++) {
    found = findComponents(screens, { decl, overridable });
    const more = found.components.filter((x) => x.key.startsWith('c:') && !ticked(x.key)).map((x) => x.name).filter((n) => !decl.drop.includes(n));
    if (!more.length) break;
    decl.drop.push(...more);
  }
  decl.drop.sort();
  return { decl, found, dropped: [...decl.drop] };
}

export function countsOf(found) {
  const uses = found.components.flatMap((c) => c.variants.flatMap((v) => v.nodes));
  return {
    components: found.components.length,
    variants: found.components.reduce((n, c) => n + c.variants.length, 0),
    instances: uses.length,
    layers: found.components.reduce((n, c) => n + ((c.detached && c.detached.length) || 0), 0),
    names: found.components.map((c) => c.name),
  };
}

const CSS = `:root{--bg:#fff;--fg:#1b1b1f;--muted:#5f6368;--line:#dadce0;--keep:#e6f4ea;--accent:#0b57d0;--err:#b3261e}
@media (prefers-color-scheme:dark){:root{--bg:#1b1b1f;--fg:#e3e3e3;--muted:#9aa0a6;--line:#3c4043;--keep:#1e3a2a;--accent:#a8c7fa;--err:#f2b8b5}}
*{box-sizing:border-box}body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif}
h1{font-size:20px;margin:0 0 6px}.muted{color:var(--muted)}.small{font-size:12px}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:720px}th,td{border-bottom:1px solid var(--line);padding:5px 6px;text-align:left;vertical-align:top}
tr.on{background:var(--keep)}td.why{max-width:280px}td.uses{max-width:320px;overflow-wrap:anywhere}code{font:12px ui-monospace,monospace}
#bar{position:sticky;top:0;background:var(--bg);border-bottom:1px solid var(--line);padding:8px 0;margin-bottom:8px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;z-index:5}
button{font:inherit;padding:5px 10px;border:1px solid var(--line);border-radius:6px;background:var(--bg);color:var(--fg);cursor:pointer}button.primary{background:var(--accent);color:var(--bg);border-color:var(--accent)}
button:disabled{opacity:.5;cursor:default}#msg{flex-basis:100%;min-height:1.4em}#msg.err{color:var(--err)}
select{font:inherit}`;

const JS = `(function(){var rows=[].slice.call(document.querySelectorAll('tr[data-cls]')),msg=document.getElementById('msg'),cnt=document.getElementById('count');
function say(t,e){msg.textContent=t;msg.className=e?'err':'';}
function pick(){var o={};rows.forEach(function(r){if(!r.querySelector('.tick').checked)return;var p={kind:r.querySelector('.kind').value},s=r.querySelector('.shapes');if(s)p.shapes=s.value;o[r.dataset.cls]=p;});return o;}
function update(){var n=0;rows.forEach(function(r){var on=r.querySelector('.tick').checked;r.classList.toggle('on',on);if(on)n++;});cnt.textContent=n+' of '+rows.length+' classes ticked';}
function post(path,body){return fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});});}
function line(c){return c.components+' components ('+c.variants+' variants), '+c.instances+' instances on the screens, '+c.layers+' uses built as layers';}
document.getElementById('tbl').addEventListener('change',update);
document.getElementById('rec').onclick=function(){rows.forEach(function(r){r.querySelector('.tick').checked=r.dataset.advice==='1';});update();say('The recommended classes are ticked.');};
document.getElementById('none').onclick=function(){rows.forEach(function(r){r.querySelector('.tick').checked=false;});update();say('');};
document.getElementById('check').onclick=function(){say('Counting...');post('./components/check',{classes:pick()}).then(function(x){if(!x.ok){say('Not counted: '+(x.j.error||'error'),1);return;}
say('This choice builds '+line(x.j)+'. Nothing saved yet.');},function(e){say('The server did not reply ('+e.message+'). Start it again: '+document.body.dataset.cmd,1);});};
document.getElementById('save').onclick=function(){var b=this;b.disabled=true;say('Saving and building the components...');post('./components/save',{classes:pick()}).then(function(x){b.disabled=false;if(!x.ok){say('Not saved: '+(x.j.error||'error'),1);return;}
say('Saved into '+x.j.path+' (backup '+x.j.backup+'). Built: '+line(x.j.counts)+(x.j.cmp&&x.j.cmp.code?'. cmp failed: '+x.j.cmp.lines.join(' '):'. You can close this page; next.mjs shows the next step.'),x.j.cmp&&x.j.cmp.code);},function(e){b.disabled=false;say('The server did not reply ('+e.message+'). Nothing saved. Start it again: '+document.body.dataset.cmd,1);});};
update();})();`;

export function chooserPage({ draft, current = null, target, cmd, title = 'Choose the components' }) {
  const adv = draft.advice || {};
  const cur = current && isObj(current.classes) && Object.keys(current.classes).length ? current.classes : null;
  const cls = Object.keys(draft.classes || {}).sort((a, b) => (adv[b] && adv[b].keep ? 1 : 0) - (adv[a] && adv[a].keep ? 1 : 0) || (a < b ? -1 : a > b ? 1 : 0));
  const rec = cls.filter((c) => adv[c] && adv[c].keep).length;
  const rows = cls.map((c) => {
    const d = draft.classes[c], a = adv[c] || { keep: false, why: '' };
    const on = cur ? Object.hasOwn(cur, c) : a.keep;
    const kind = (cur && cur[c] && cur[c].kind) || d.kind;
    const shapes = d.shapes === undefined ? '' : `<select class="shapes" aria-label="shapes of ${esc(c)}">${SHAPES.map((s) => `<option${s === ((cur && cur[c] && cur[c].shapes) || d.shapes) ? ' selected' : ''}>${s}</option>`).join('')}</select>`;
    const extra = [d.variants ? `variants: ${Object.values(d.variants).flat().join(', ')}` : '', d.states ? `states: ${d.states.join(', ')}` : ''].filter(Boolean).join('; ');
    return `<tr data-cls="${esc(c)}" data-advice="${a.keep ? 1 : 0}"${on ? ' class="on"' : ''}><td><input type="checkbox" class="tick" aria-label="${esc(c)} is a component"${on ? ' checked' : ''}></td>` +
      `<td><code>${esc(c)}</code>${extra ? `<div class="small muted">${esc(extra)}</div>` : ''}</td>` +
      `<td><select class="kind" aria-label="kind of ${esc(c)}">${KINDS.map((k) => `<option${k === kind ? ' selected' : ''}>${k}</option>`).join('')}</select></td><td>${shapes}</td>` +
      `<td class="why">${a.keep ? '<b>keep</b>' : 'leave out'}: ${esc(a.why)}</td><td class="uses small">${esc((draft.notes && draft.notes[`cls:${c}`]) || '')}</td></tr>`;
  }).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Choose the components</title>
<style>${CSS}</style></head><body data-cmd="${esc(cmd)}">
<h1>${esc(title)}</h1>
<p>Tick the classes that become Figma components; the others are built as plain layers. ${rec} of ${cls.length} classes are recommended and ticked${cur ? ' (this page shows your saved choice)' : ''}. <b>Check</b> counts what your choice builds; <b>Submit</b> saves it into <code>${esc(target)}</code> and builds the components. <a href="components.html">Component preview</a></p>
<p class="small muted">Recommended: a control, or a painted block used on 2 screens or more. Left out: no paint of its own, always inside another component, used on 1 screen only, or more than 3 different structures. "shapes" (a class with several structures): variants = one component set with a shape axis, split = one component each, container = layers.</p>
<div id="bar"><span id="count"></span><button type="button" id="rec">Tick the recommended</button><button type="button" id="none">Untick all</button><button type="button" id="check">Check: count the components</button><button type="button" id="save" class="primary">Submit: save and build</button><div id="msg" role="status"></div></div>
<div class="wrap"><table id="tbl"><tr><th></th><th>class</th><th>kind</th><th>shapes</th><th>advice</th><th>uses</th></tr>
${rows}
</table></div>
${fileLock(cmd)}
<script>${JS}</script>
</body></html>
`;
}
