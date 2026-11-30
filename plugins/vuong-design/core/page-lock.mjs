// R109: a page that saves through a local server (answer.mjs, approve.mjs) does nothing useful when it is opened as a
// file (file://): its buttons used to look live and failed only on a click. fileLock(cmd, selector) is a <script> for
// such a page: on a file it puts a red bar at the top saying how to open the page served, and disables the controls
// that save (selector; default every button, input, select and textarea), so nothing looks like it can be saved.
// Served (http/https) it does nothing.
export function fileLock(cmd, selector = 'button,input,select,textarea') {
  const text = `Opened as a file: nothing can be saved from this page. Open it through the server instead: ${cmd}`;
  return `<script>(function(){if(/^https?:$/.test(location.protocol))return;
function lock(){var b=document.createElement('div');b.id='vd-file-lock';b.setAttribute('role','alert');
b.style.cssText='position:sticky;top:0;z-index:99;background:#b3261e;color:#fff;padding:10px 14px;font:600 14px system-ui,sans-serif;overflow-wrap:anywhere';
b.textContent=${JSON.stringify(text).replace(/</g, '\\u003c')};document.body.insertBefore(b,document.body.firstChild);
[].forEach.call(document.querySelectorAll(${JSON.stringify(selector)}),function(x){x.disabled=true;});}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',lock);else lock();})();</script>`;
}
