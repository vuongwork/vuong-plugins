// R109: a page that saves through a local server (answer.mjs, approve.mjs) does nothing useful when it is opened as a
// file (file://): its buttons used to look live and failed only on a click. fileLock(cmd, selector) is a <script> for
// such a page: on a file it puts a red box at the top of the page (div#vd-file-lock, role alert: a title, what to do,
// the command in a box with a Copy button; it scrolls with the page, so it never covers the page's own fixed header)
// and disables the controls that save (selector; default every button, input, select and textarea), so nothing looks
// like it can be saved. Colours from the page's tokens (page-tokens.mjs), with fallbacks. Served (http/https) it does
// nothing. The text goes in with textContent: the command cannot inject markup.
export function fileLock(cmd, selector = 'button,input,select,textarea') {
  const js = (s) => JSON.stringify(s).replace(/</g, '\\u003c');
  return `<script>(function(){if(/^https?:$/.test(location.protocol))return;
function el(t,css,txt){var e=document.createElement(t);if(css)e.style.cssText=css;if(txt!=null)e.textContent=txt;return e;}
function lock(){[].forEach.call(document.querySelectorAll(${js(selector)}),function(x){x.disabled=true;});
var b=el('div','margin:12px 0 16px;padding:14px 18px;background:var(--fail-soft,#fef3f2);color:var(--fg,#111);border:1px solid var(--fail,#b42318);border-left:6px solid var(--fail,#b42318);font:14px/1.5 system-ui,sans-serif');
b.id='vd-file-lock';b.setAttribute('role','alert');
b.appendChild(el('div','font-weight:700;font-size:15px;color:var(--fail,#b42318)','Opened as a file: nothing can be saved from this page'));
b.appendChild(el('div','margin:4px 0 8px','The buttons are off. Open the page through the local server: run this command, then use the page it opens.'));
var row=el('div','display:flex;flex-wrap:wrap;gap:8px;align-items:center'),c=el('code','flex:1 1 320px;min-width:0;padding:6px 10px;background:var(--card,#fff);border:1px solid var(--line2,#cfcfcf);font:12px ui-monospace,monospace;overflow-wrap:anywhere;user-select:all',${js(cmd)});
var k=el('button','font:600 13px system-ui,sans-serif;padding:6px 14px;cursor:pointer;border:1px solid var(--fail,#b42318);background:var(--fail,#b42318);color:var(--on,#fff)','Copy');k.type='button';
k.onclick=function(){var done=function(){k.textContent='Copied';};if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(c.textContent).then(done,function(){sel();});else sel();
function sel(){var r=document.createRange();r.selectNodeContents(c);var s=getSelection();s.removeAllRanges();s.addRange(r);k.textContent='Selected: press Ctrl+C';}};
row.appendChild(c);row.appendChild(k);b.appendChild(row);
var top=document.querySelector('body>header,body>#bar');if(top&&top.nextSibling)top.parentNode.insertBefore(b,top.nextSibling);else document.body.insertBefore(b,document.body.firstChild);}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',lock);else lock();})();</script>`;
}
