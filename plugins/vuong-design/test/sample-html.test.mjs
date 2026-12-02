import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';

const skip = process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';

let browser, measureHtml;
before(async () => {
  if (skip) return;
  ({ measureHtml } = await import('../core/sample-html.mjs'));
  const { launchBrowser } = await import('../core/browser.mjs');
  browser = await launchBrowser();
});
after(async () => { if (browser) await browser.close(); });

const dir = mkdtempSync(join(tmpdir(), 'vd-sample-html-'));
const page = (name, html) => { const f = join(dir, name); writeFileSync(f, html); return f; };
const has = (rows, key) => (rows || []).find(([k]) => k === key);

test('fonts without icon fonts, fills and radius from computed styles', { skip }, async () => {
  const f = page('a.html', `<!doctype html><style>
    body{margin:0;font-family:"Be Vietnam Pro",sans-serif}
    .btn{display:flex;gap:8px;padding:8px 16px;background:#00288e;color:#fff;border-radius:9999px;border:1px solid #112233;box-shadow:0 1px 2px rgba(0,0,0,.2), inset 0 0 4px 1px rgb(255,0,0)}
    .ic{font-family:"Material Symbols Outlined"}
  </style><div class="btn"><span class="ic">home</span><span>Save changes</span></div>`);
  const { stats } = await measureHtml(browser, f);
  assert.ok(has(stats.font, 'Be Vietnam Pro'), JSON.stringify(stats.font));
  assert.equal(stats.font.some(([k]) => /Material Symbols/i.test(k)), false);
  assert.ok(has(stats.fill, '#00288e'));
  assert.ok(has(stats.stroke, '#112233'));
  const r = has(stats.radius, '9999');
  assert.ok(r && r[1] > 0);
  assert.ok(has(stats.gap, '8'));
  assert.ok(has(stats.pad, '8 16'));
  assert.deepEqual(stats.shadow.map(([k]) => k).sort(), ['0 1 2 0 #00000033', 'inset 0 0 4 1 #ff0000']);
  assert.equal(stats.chars, 24, 'icon text "home" is not counted (12 chars x 2 widths)');
  assert.equal(stats.type.length, 1, JSON.stringify(stats.type));
  assert.deepEqual(stats.screenW.map(([k]) => k).sort(), ['1280', '390']);
  assert.equal(stats.source, 'measured');
});

test('page JavaScript runs', { skip }, async () => {
  const f = page('b.html', `<!doctype html><body><p>x</p><script>document.body.style.background='rgb(1,2,3)'</script>`);
  const { stats } = await measureHtml(browser, f);
  assert.ok(has(stats.fill, '#010203'), JSON.stringify(stats.fill));
});

test('hosts outside the allowlist are aborted and reported', { skip }, async () => {
  const f = page('c.html', `<!doctype html><link rel="stylesheet" href="https://evil.example/x.css"><p>hi</p>`);
  const { blocked } = await measureHtml(browser, f, { widths: [390] });
  assert.deepEqual(blocked, ['https://evil.example']);
});

test('screenshots per width', { skip }, async () => {
  const f = page('d.html', `<!doctype html><p>hi</p>`);
  const shotDir = join(dir, 'shots');
  const { shots } = await measureHtml(browser, f, { shotDir });
  assert.equal(shots.length, 2);
  assert.ok(existsSync(join(shotDir, 'page-390.png')));
  assert.ok(existsSync(join(shotDir, 'page-1280.png')));
});

test('gap is counted once per box; tracking by characters; % radius keeps its unit', { skip }, async () => {
  const f = page('e.html', `<!doctype html><style>body{margin:0}
    .a{display:flex;gap:8px;border-radius:50%;width:20px;height:20px}
    .b{display:flex;gap:4px 12px;width:20px;height:20px}
    .t{letter-spacing:0.2px}</style>
    <div class="a"><i>.</i><i>.</i></div><div class="b"><i>.</i><i>.</i></div><p class="t">abcde</p><p>plain</p>`);
  const { stats } = await measureHtml(browser, f, { widths: [390] });
  assert.deepEqual(stats.gap.slice().sort(), [['12', 1], ['4', 1], ['8', 1]]);
  assert.deepEqual(stats.tracking, [['0.2', 5]]);
  assert.ok(has(stats.radius, '50%'));
});

test('a stuck page returns within the budget with a note', { skip }, async () => {
  const f = page('f.html', `<!doctype html><p>x</p><script>while(true){}</script>`);
  const t0 = Date.now();
  const r = await measureHtml(browser, f, { widths: [390], gotoMs: 1500, evalMs: 1500, idleMs: 1500 });
  assert.ok(Date.now() - t0 < 15000, `took ${Date.now() - t0} ms`);
  assert.ok(r.notes.length >= 1, JSON.stringify(r.notes));
});

test('notes is empty for a normal page', { skip }, async () => {
  const f = page('g.html', `<!doctype html><p>x</p>`);
  assert.deepEqual((await measureHtml(browser, f, { widths: [390] })).notes, []);
});

// ---- network: WebSocket, WebRTC (STUN) and service workers never leave the machine (Playwright's route() does not see them) ----
async function withServers(fn) {
  const http = await import('node:http');
  const dgram = await import('node:dgram');
  const hits = [];
  const srv = http.createServer((req, res) => { hits.push(`http ${req.url}`); res.end('x'); });
  srv.on('upgrade', (req, sock) => { hits.push(`ws ${req.url}`); sock.destroy(); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const udp = dgram.createSocket('udp4');
  udp.on('message', () => hits.push('udp'));
  await new Promise((r) => udp.bind(0, '127.0.0.1', r));
  try { return await fn({ port: srv.address().port, udpPort: udp.address().port, hits }); } finally { srv.close(); udp.close(); }
}

test('a WebSocket never reaches its server and its origin is listed in blocked', { skip }, async () => {
  await withServers(async ({ port, hits }) => {
    const f = page('ws.html', `<!doctype html><div>hi</div><script>try { new WebSocket('ws://127.0.0.1:${port}/ws?secret=1'); } catch (e) {}</script>`);
    const r = await measureHtml(browser, f, { widths: [390], idleMs: 1500 });
    await new Promise((res) => setTimeout(res, 300));
    assert.deepEqual(hits, [], JSON.stringify(hits));
    assert.ok(r.blocked.includes(`ws://127.0.0.1:${port}`), JSON.stringify(r.blocked));
  });
});

test('WebRTC: a STUN request never leaves (no UDP packet arrives)', { skip }, async () => {
  await withServers(async ({ udpPort, hits }) => {
    const f = page('rtc.html', `<!doctype html><div>hi</div><script>(async () => { try {
      const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udpPort}' }] });
      pc.createDataChannel('x'); await pc.setLocalDescription(await pc.createOffer());
    } catch (e) {} })();</script>`);
    await measureHtml(browser, f, { widths: [390], idleMs: 1500 });
    await new Promise((res) => setTimeout(res, 1500));
    assert.deepEqual(hits, [], JSON.stringify(hits));
  });
});

test('a Playwright without routeWebSocket: the sample is not rendered (no unprotected run)', async () => {
  let pages = 0;
  const ctx = { route: async () => {}, newPage: async () => { pages++; throw new Error('must not open a page'); }, close: async () => {}, addInitScript: async () => {} };
  const fake = { newContext: async () => ctx };
  const { measureHtml: m } = await import('../core/sample-html.mjs');
  await assert.rejects(m(fake, page('h.html', '<p>x</p>'), { widths: [390] }), /routeWebSocket/);
  assert.equal(pages, 0);
});

test('newContext blocks service workers', async () => {
  let opts;
  const ctx = { route: async () => {}, routeWebSocket: async () => {}, addInitScript: async () => {}, newPage: async () => { throw new Error('stop'); }, close: async () => {} };
  const { measureHtml: m } = await import('../core/sample-html.mjs');
  await m({ newContext: async (o) => { opts = o; return ctx; } }, page('i.html', '<p>x</p>'), { widths: [390] }).catch(() => {});
  assert.equal(opts.serviceWorkers, 'block');
});

test('sample Chromium args turn off non-proxied WebRTC UDP', async () => {
  const { SAMPLE_CHROMIUM_ARGS } = await import('../core/sample-html.mjs');
  assert.ok(SAMPLE_CHROMIUM_ARGS.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'));
});

// ---- DNS: the sample browser resolves nothing but ALLOW_HOSTS (a DNS name can carry data; preconnect / dns-prefetch are not routed) ----
test('sample Chromium args: host resolver maps everything to NOTFOUND except ALLOW_HOSTS', async () => {
  const { SAMPLE_CHROMIUM_ARGS, ALLOW_HOSTS } = await import('../core/sample-html.mjs');
  const rules = SAMPLE_CHROMIUM_ARGS.find((a) => a.startsWith('--host-resolver-rules='));
  assert.equal(rules, `--host-resolver-rules=MAP * ~NOTFOUND, ${ALLOW_HOSTS.map((h) => `EXCLUDE ${h}`).join(', ')}`);
});

async function sampleBrowser() {
  const { SAMPLE_CHROMIUM_ARGS } = await import('../core/sample-html.mjs');
  const { launchBrowser } = await import('../core/browser.mjs');
  return launchBrowser({ args: SAMPLE_CHROMIUM_ARGS });
}

test('sample browser: a host name or IP outside ALLOW_HOSTS is never resolved (nothing reaches the listener, even unrouted)', { skip }, async () => {
  const http = await import('node:http');
  const hits = [];
  const srv = http.createServer((req, res) => { hits.push(req.url); res.end('x'); });
  srv.on('connection', () => hits.push('conn'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const b = await sampleBrowser();
  try {
    const p = await (await b.newContext()).newPage(); // no route(): only the resolver rules stand between the page and the listener
    const errs = [];
    p.on('requestfailed', (q) => errs.push(q.failure().errorText));
    await p.goto(pathToFileURL(page('dns.html', `<!doctype html><link rel="preconnect" href="http://localhost:${port}"><link rel="dns-prefetch" href="//localhost:${port}"><p>x</p>
      <img src="http://localhost:${port}/img"><img src="http://127.0.0.1:${port}/ip">`)).href);
    await new Promise((r) => setTimeout(r, 1500));
    assert.deepEqual(hits, [], JSON.stringify(hits));
    assert.ok(errs.length >= 2 && errs.every((e) => /ERR_NAME_NOT_RESOLVED/.test(e)), JSON.stringify(errs));
  } finally { await b.close(); srv.close(); }
});

test('sample browser + measureHtml: dns-prefetch / preconnect / img to a blocked host: nothing reaches the listener', { skip }, async () => {
  const http = await import('node:http');
  const hits = [];
  const srv = http.createServer((req, res) => { hits.push(req.url); res.end('x'); });
  srv.on('connection', () => hits.push('conn'));
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const b = await sampleBrowser();
  try {
    const f = page('dns2.html', `<!doctype html><p>x</p><img src="http://localhost:${port}/img"><script>
      for (const [rel, h] of [['dns-prefetch', '//secret.localhost:${port}'], ['preconnect', 'http://localhost:${port}']]) { const l = document.createElement('link'); l.rel = rel; l.href = h; document.head.appendChild(l); }
    </script>`);
    const r = await measureHtml(b, f, { widths: [390], idleMs: 1500 });
    await new Promise((res) => setTimeout(res, 500));
    assert.deepEqual(hits, [], JSON.stringify(hits));
    assert.ok(r.blocked.includes(`http://localhost:${port}`), JSON.stringify(r.blocked));
  } finally { await b.close(); srv.close(); }
});

test('sample browser: the allowed hosts still load (skipped offline)', { skip }, async (t) => {
  const dns = await import('node:dns/promises');
  try { await dns.lookup('fonts.googleapis.com'); } catch { t.skip('offline: fonts.googleapis.com does not resolve'); return; }
  const b = await sampleBrowser();
  try {
    const f = page('ok.html', `<!doctype html><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><p style="font-family:Inter">x</p>`);
    const r = await measureHtml(b, f, { widths: [390] });
    assert.deepEqual([r.blocked, r.failed], [[], []], JSON.stringify(r));
  } finally { await b.close(); }
});
