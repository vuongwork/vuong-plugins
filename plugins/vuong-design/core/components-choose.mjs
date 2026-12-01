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
import { PAGE_TOKENS } from './page-tokens.mjs';
import { BRAND_HEAD, BRAND_FOOT, BRAND_CSS, brandTitle } from './brand.mjs';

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

const CSS = `${PAGE_TOKENS}
:root{--keep:var(--pass-soft);--err:var(--fail)}
${BRAND_CSS}
*{box-sizing:border-box}
body{margin:0 auto;max-width:1240px;padding:0 24px 24px;background:var(--bg);color:var(--fg);font:14px/1.5 -apple-system,"Segoe UI",system-ui,Roboto,"Helvetica Neue",sans-serif;-webkit-font-smoothing:antialiased}
h1{font-size:20px;font-weight:700;letter-spacing:-.01em;margin:0}h2{font-size:15px;font-weight:650;margin:0}
a{color:var(--accent)}.muted{color:var(--muted)}.small{font-size:12px}
code{font:12px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;background:var(--code);padding:1px 5px}
.top{position:sticky;top:0;z-index:6;background:var(--bg);margin:0 -24px;padding:12px 24px 10px;border-bottom:1px solid var(--line)}.top .sub{margin:2px 0 8px}
.stats{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.stats-label{font-size:12px;font-weight:600;color:var(--muted);margin-right:2px}
.stat{font-size:13px;color:var(--fg2);background:var(--card);border:1px solid var(--line);padding:4px 12px}.stat b{font-size:14px;color:var(--fg);margin-right:2px}.stat.ok{background:var(--pass-soft);border-color:transparent}.stat.ok b{color:var(--pass)}
.acts{margin-left:auto;display:flex;flex-wrap:wrap;gap:8px}
.btn{font:inherit;font-size:13px;font-weight:600;padding:6px 14px;cursor:pointer;border:1px solid var(--line2);background:var(--card);color:var(--fg)}.btn:hover{border-color:var(--muted)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--on)}.btn.primary:hover{filter:brightness(1.15)}.btn.sm{font-size:12px;padding:3px 10px}.btn:disabled{opacity:.5;cursor:default}
#msg{font-size:13px;margin-top:8px;padding:6px 12px;border-left:3px solid var(--pass);background:var(--pass-soft)}#msg:empty{display:none}#msg.err{border-left-color:var(--fail);background:var(--fail-soft);color:var(--fail)}
.intro{margin:16px 0 0;color:var(--fg2)}
.howto{background:var(--card);border:1px solid var(--line);padding:10px 16px;margin:12px 0 0;box-shadow:var(--shadow)}.howto>summary{font-size:14px;font-weight:600}
details>summary{cursor:pointer;list-style:none}details>summary::-webkit-details-marker{display:none}
details>summary::before{content:"";display:inline-block;width:6px;height:6px;border-right:2px solid var(--muted);border-bottom:2px solid var(--muted);transform:rotate(-45deg);margin:0 10px 2px 2px;transition:transform .15s}details[open]>summary::before{transform:rotate(45deg)}
.howto dl{display:grid;grid-template-columns:max-content 1fr;gap:6px 16px;margin:10px 0 6px;font-size:13px}.howto dt{font-weight:600}.howto dd{margin:0;color:var(--fg2)}
.tools{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:16px 0 0;font-size:12px;color:var(--muted)}
.grp{background:var(--card);border:1px solid var(--line);margin:14px 0;box-shadow:var(--shadow)}
.ghead{display:flex;align-items:baseline;gap:8px;padding:10px 14px;background:var(--code);border-bottom:1px solid var(--line)}.ghead .muted{font-size:13px;font-weight:400}.grp.rec{border-top:3px solid var(--pass)}.grp.out{border-top:3px solid var(--line2)}
.wrap{overflow-x:auto}table{border-collapse:collapse;width:100%;min-width:760px;font-size:13px}
th,td{border-bottom:1px solid var(--line);padding:8px 10px;text-align:left;vertical-align:top}tr:last-child td{border-bottom:0}th{font-size:12px;font-weight:600;color:var(--muted)}
td.t{width:36px;box-shadow:inset 4px 0 0 transparent}td.t input{margin:2px 0 0;width:16px;height:16px;accent-color:var(--pass);cursor:pointer}
tr.on{background:var(--keep)}tr.on td.t{box-shadow:inset 4px 0 0 var(--pass)}
td.c b{font-size:14px}td.c .small{margin-top:2px}td.why{color:var(--fg2);max-width:300px}td.uses{max-width:320px;overflow-wrap:anywhere;color:var(--muted);font-size:12px}
select{font:inherit;font-size:13px;padding:3px 6px;border:1px solid var(--line2);background:var(--card);color:var(--fg)}select:disabled{opacity:.45}
@media (max-width:700px){body{padding:0 16px 16px}.top{margin:0 -16px;padding:10px 16px 8px}.acts{margin-left:0}.howto dl{grid-template-columns:1fr;gap:2px}.howto dd{margin-bottom:6px}}`;

const JS = `(function(){var rows=[].slice.call(document.querySelectorAll('tr[data-cls]')),msg=document.getElementById('msg'),cnt=document.getElementById('count');
function say(t,e){msg.textContent=t;msg.className=e?'err':'';}
function pick(){var o={};rows.forEach(function(r){if(!r.querySelector('.tick').checked)return;var p={kind:r.querySelector('.kind').value},s=r.querySelector('.shapes');if(s)p.shapes=s.value;o[r.dataset.cls]=p;});return o;}
// a row's kind and shapes count only when it is ticked: the pickers of the other rows are off
function update(){var n=0;rows.forEach(function(r){var on=r.querySelector('.tick').checked;r.classList.toggle('on',on);[].forEach.call(r.querySelectorAll('select'),function(s){s.disabled=!on;});if(on)n++;});cnt.innerHTML='<b>'+n+'</b> of '+rows.length+' ticked';}
function post(path,body){return fetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){return {ok:r.ok,j:j};});});}
function line(c){return c.components+' components ('+c.variants+' variants), '+c.instances+' instances on the screens, '+c.layers+' uses built as layers';}
document.addEventListener('change',function(e){if(e.target.closest&&e.target.closest('tr[data-cls]'))update();});
document.getElementById('rec').onclick=function(){rows.forEach(function(r){r.querySelector('.tick').checked=r.dataset.advice==='1';});update();say('The recommended classes are ticked.');};
document.getElementById('none').onclick=function(){rows.forEach(function(r){r.querySelector('.tick').checked=false;});update();say('');};
document.getElementById('check').onclick=function(){say('Counting...');post('./components/check',{classes:pick()}).then(function(x){if(!x.ok){say('Not counted: '+(x.j.error||'error'),1);return;}
say('This choice builds '+line(x.j)+'. Nothing saved yet.');},function(e){say('The server did not reply ('+e.message+'). Start it again: '+document.body.dataset.cmd,1);});};
document.getElementById('save').onclick=function(){var b=this;b.disabled=true;say('Saving and building the components...');post('./components/save',{classes:pick()}).then(function(x){b.disabled=false;if(!x.ok){say('Not saved: '+(x.j.error||'error'),1);return;}
say('Saved into '+x.j.path+' (backup '+x.j.backup+'). Built: '+line(x.j.counts)+(x.j.cmp&&x.j.cmp.code?'. cmp failed: '+x.j.cmp.lines.join(' '):'. You can close this page; next.mjs shows the next step.'),x.j.cmp&&x.j.cmp.code);},function(e){b.disabled=false;say('The server did not reply ('+e.message+'). Nothing saved. Start it again: '+document.body.dataset.cmd,1);});};
update();})();`;

const HOWTO = `<details class="howto"><summary>How to choose</summary><dl>
<dt>Recommended</dt><dd>a control, or a painted block used on 2 screens or more: ticked to start with</dd>
<dt>Left out</dt><dd>no paint of its own, always inside another component, used on 1 screen only, or more than 3 different structures</dd>
<dt>Ticked</dt><dd>becomes a Figma component; a class not ticked is built as plain layers</dd>
<dt>kind</dt><dd>what the component is (button, chip, input, switch…): it sets which states it gets</dd>
<dt>shapes</dt><dd>for a class with several structures: variants = one component set with a shape axis, split = one component each, container = layers</dd>
<dt>Check</dt><dd>counts what your choice builds; nothing is saved</dd>
<dt>Submit</dt><dd>saves the choice and builds the components; you can come back and change it</dd>
</dl></details>`;

export function chooserPage({ draft, current = null, target, cmd, title = 'Choose the components' }) {
  const adv = draft.advice || {};
  const cur = current && isObj(current.classes) && Object.keys(current.classes).length ? current.classes : null;
  const cls = Object.keys(draft.classes || {}).sort((a, b) => (adv[b] && adv[b].keep ? 1 : 0) - (adv[a] && adv[a].keep ? 1 : 0) || (a < b ? -1 : a > b ? 1 : 0));
  const rec = cls.filter((c) => adv[c] && adv[c].keep).length;
  const row = (c) => {
    const d = draft.classes[c], a = adv[c] || { keep: false, why: '' };
    const on = cur ? Object.hasOwn(cur, c) : a.keep;
    const off = on ? '' : ' disabled';
    const kind = (cur && cur[c] && cur[c].kind) || d.kind;
    const shapes = d.shapes === undefined ? '' : `<select class="shapes" aria-label="shapes of ${esc(c)}"${off}>${SHAPES.map((s) => `<option${s === ((cur && cur[c] && cur[c].shapes) || d.shapes) ? ' selected' : ''}>${s}</option>`).join('')}</select>`;
    const extra = [d.variants ? `variants: ${Object.values(d.variants).flat().join(', ')}` : '', d.states ? `states: ${d.states.join(', ')}` : ''].filter(Boolean).join('; ');
    return `<tr data-cls="${esc(c)}" data-advice="${a.keep ? 1 : 0}"${on ? ' class="on"' : ''}><td class="t"><input type="checkbox" class="tick" aria-label="${esc(c)} is a component"${on ? ' checked' : ''}></td>` +
      `<td class="c"><b>${esc(c)}</b>${extra ? `<div class="small muted">${esc(extra)}</div>` : ''}</td>` +
      `<td><select class="kind" aria-label="kind of ${esc(c)}"${off}>${KINDS.map((k) => `<option${k === kind ? ' selected' : ''}>${k}</option>`).join('')}</select></td><td>${shapes}</td>` +
      `<td class="why">${esc(a.why)}</td><td class="uses">${esc((draft.notes && draft.notes[`cls:${c}`]) || '')}</td></tr>`;
  };
  const group = (key, name, list) => (list.length ? `<section class="grp ${key}"><div class="ghead"><h2>${name}</h2><span class="muted">· ${list.length} ${list.length === 1 ? 'class' : 'classes'}</span></div>
<div class="wrap"><table><tr><th></th><th>class</th><th>kind</th><th>shapes</th><th>why</th><th>uses</th></tr>
${list.map(row).join('\n')}
</table></div></section>` : '');
  const name = String(target).split(/[\\/]/).pop();
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">${BRAND_HEAD}<title>Choose the components</title>
<style>${CSS}</style></head><body data-cmd="${esc(cmd)}">
<header class="top">${brandTitle(esc(title))}
<p class="muted small sub">Submit saves into <code title="${esc(target)}">${esc(name)}</code> · <a href="components.html">Component preview</a></p>
<div class="stats"><span class="stats-label">Choice:</span><span class="stat ok" id="count"></span><span class="stat"><b>${rec}</b> recommended</span>
<span class="acts"><button type="button" id="check" class="btn">Check: count the components</button><button type="button" id="save" class="btn primary">Submit: save and build</button></span></div>
<div id="msg" role="status"></div></header>
<p class="intro">Tick the classes that become Figma components; the others are built as plain layers. ${rec} of ${cls.length} classes are recommended and ticked${cur ? ' (this page shows your saved choice)' : ''}.</p>
${HOWTO}
<div class="tools">Quick: <button type="button" id="rec" class="btn sm">Tick the recommended</button><button type="button" id="none" class="btn sm">Untick all</button></div>
${group('rec', 'Recommended', cls.filter((c) => adv[c] && adv[c].keep))}
${group('out', 'Left out', cls.filter((c) => !(adv[c] && adv[c].keep)))}
${fileLock(cmd)}
<script>${JS}</script>
${BRAND_FOOT}
</body></html>
`;
}
