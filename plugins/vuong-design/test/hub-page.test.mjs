import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { hubPage } from '../core/hub-page.mjs';
import { startAnswerServer, main as answerMain } from '../core/answer.mjs';
import { main as sharedMain } from '../core/shared.mjs';
import { readProject } from '../core/project-file.mjs';
import { readHub, hubSig } from '../core/hub.mjs';
import { readChoices, CHOICES_FILE } from '../core/hub-choices.mjs';

const VD = 'vuong-design';
const col = (hex) => ({ $type: 'color', $value: { colorSpace: 'srgb', hex, alpha: 1 } });
const json = (f, x) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(x, null, 1)); };
const LOCAL_ONLY = { args: ['--no-proxy-server'] };
const skipBrowser = process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';

// one app folder <root>/<code>: primary colour `hex` bound by role.color-primary on screen S-1 of that app
function appFolder(root, code, hex) {
  const dir = path.join(root, code.toLowerCase()), out = path.join(dir, 'out');
  json(path.join(dir, 'vd-project.json'), { version: 1, html: 'a.html', out: 'out', shared: '../ds-shared', app: code });
  fs.writeFileSync(path.join(dir, 'a.html'), '<html></html>');
  json(path.join(out, 'tokens.json'), { primitive: { color: { c01: col(hex), c02: col('#ffffff') } }, role: { 'color-primary': { $type: 'color', $value: '{primitive.color.c01}', $extensions: { [VD]: { var: '--color-primary' } } } }, component: {} });
  json(path.join(out, 'token-map.json'), { [`${code}-01`]: { 'n.0': { bg: 'role.color-primary' } } });
  json(path.join(out, 'spec-norm-' + code + '-01.json'), { id: 'n', t: 'F', kids: [{ id: 'n.0', t: 'F', kids: [] }] });
  json(path.join(out, 'components.json'), { v: 1, components: [] });
  return { dir, out, project: path.join(dir, 'vd-project.json'), hub: path.join(root, 'ds-shared') };
}
const compare = async (a) => { const l = []; const code = await sharedMain(['--project', a.project], { log: (s) => l.push(s), err: (s) => l.push(s) }); assert.equal(code, 0, l.join('\n')); };
const serve = async (a) => startAnswerServer({ dir: a.out, rulesPath: path.join(a.out, 'vd-rules.json'), sharedProject: readProject(a.project) });
const post = async (srv, p, body) => { const r = await fetch(srv.url + p.replace(/^\//, ''), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, j: await r.json() }; };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vd-hubpage-'));
const ROLE = 'role:role.color-primary';

// A1 promotes everything into an empty hub (first app); returns the hub dir
async function seedHub(root) {
  const a1 = appFolder(root, 'A1', '#1a73e8');
  await compare(a1);
  const srv = await serve(a1);
  const report = JSON.parse(fs.readFileSync(path.join(a1.out, 'shared.json'), 'utf8'));
  const picks = Object.fromEntries(report.items.map((i) => [i.id, 'promote']));
  const r = await post(srv, '/shared/save', { sig: report.hub, picks, figmaMode: 'file' });
  await srv.close();
  assert.equal(r.status, 200, JSON.stringify(r.j));
  return a1;
}

const item = (over) => ({ id: 'role:role.color-primary', kind: 'role', group: 'diff', name: 'role.color-primary', app: '#1565c0', hub: '#1a73e8', ...over });
const report = (items) => ({ v: 1, app: 'A2', hub: 'sig1', items, open: items.length });

test('hubPage: a Different item has no checked radio and shows Not answered', () => {
  const html = hubPage({ report: report([item()]), choices: {}, impact: { items: [], unused: [], added: [] }, sig: 'sig1', decl: { version: 1, figma: { mode: 'file' } } });
  const q = /<div class="q[^"]*" id="q-\d+" data-id="role:role.color-primary"[\s\S]*?<\/div>\s*<\/div>/.exec(html);
  assert.ok(q, 'the card is on the page');
  assert.doesNotMatch(q[0], /checked/);
  assert.match(q[0], /Not answered/);
  assert.match(q[0], /#1565c0/); assert.match(q[0], /#1a73e8/);
  assert.ok(html.indexOf('Different') < html.indexOf('data-id="role:role.color-primary"'));
  assert.match(html, /data-sig="sig1"/);
  assert.doesNotMatch(html, /Figma set-up/, 'the hub has figma.mode: no question');
});

test('hubPage: sections order, defaults checked, states-only wording, Figma set-up question when the hub has no mode', () => {
  const items = [
    { id: 'role:role.same', kind: 'role', group: 'same', name: 'role.same', app: '#111111', hub: '#111111' },
    { id: 'role:role.new', kind: 'role', group: 'new', name: 'role.new', app: '#222222', hub: null },
    item(),
    { id: 'component:Button', kind: 'component', group: 'diff', name: 'Button', app: 's1', hub: 's1', states: { appOnly: ['pressed'], hubOnly: ['focus'] } },
  ];
  const html = hubPage({ report: report(items), choices: {}, impact: { items: [], unused: [], added: [] }, sig: 's', decl: { version: 1 } });
  assert.ok(html.indexOf('data-id="role:role.color-primary"') < html.indexOf('data-id="role:role.same"'));
  assert.ok(html.indexOf('data-id="role:role.same"') < html.indexOf('data-id="role:role.new"'));
  assert.match(html, /<input type="radio" name="q\d+" value="shared" checked>/);
  assert.match(html, /<input type="radio" name="q\d+" value="private" checked>/);
  assert.match(html, /pressed/); assert.match(html, /only in this app/); assert.match(html, /only in the shared/);
  assert.match(html, /Figma set-up/);
  assert.match(html, /value="library"/);
  assert.doesNotMatch(html.slice(html.indexOf('data-kind="figma"')).split('</div>')[0], /checked/);
});

test('hubPage: the impact block lists Change shared and the affected apps', () => {
  const impact = { items: [{ id: ROLE, label: 'role/color-primary #1a73e8 → #1565c0', affected: [{ app: 'A1', screens: ['AUTH-01-M', 'AUTH-02-M'] }] }], unused: ['role.old'], added: [] };
  const html = hubPage({ report: report([item()]), choices: { [ROLE]: { value: '#1565c0', hub: '#1a73e8', choice: 'edit-shared' } }, impact, sig: 's', decl: { version: 1, figma: { mode: 'file' } } });
  assert.match(html, /Change shared: role\/color-primary #1a73e8 → #1565c0/);
  assert.match(html, /Affected: A1 — 2 screens \(AUTH-01-M, AUTH-02-M\)/);
  assert.match(html, /Show the list/);
  assert.match(html, /role\.old<\/code> is not used by any app/);
  assert.match(html, /<input type="radio" name="q\d+" value="edit-shared" checked>/);
});

test('hubPage: square corners', () => {
  const html = hubPage({ report: report([item()]), choices: {}, impact: { items: [], unused: [], added: [] }, sig: 's', decl: null });
  const css = /<style>([\s\S]*?)<\/style>/.exec(html)[1];
  const all = [...css.matchAll(/border-radius\s*:\s*([^;}]+)/g)].map((m) => m[1].trim());
  for (const v of all) assert.equal(v, '0', `border-radius ${v}`);
  assert.match(css, /border-radius:0/);
});

test('server: save with an unanswered Different item -> 400 naming it; nothing written', async () => {
  const root = tmp();
  await seedHub(root);
  const a2 = appFolder(root, 'A2', '#1565c0');
  await compare(a2);
  const srv = await serve(a2);
  try {
    const report = JSON.parse(fs.readFileSync(path.join(a2.out, 'shared.json'), 'utf8'));
    assert.ok(report.items.some((i) => i.id === ROLE && i.group === 'diff'));
    const before = hubSig(a2.hub);
    const r = await post(srv, '/shared/save', { sig: report.hub, picks: {} });
    assert.equal(r.status, 400, JSON.stringify(r.j));
    assert.match(r.j.error, /role\.color-primary/);
    assert.ok(r.j.unanswered.includes(ROLE));
    assert.equal(hubSig(a2.hub), before);
    assert.equal(fs.existsSync(path.join(a2.dir, CHOICES_FILE)), false);
    const c = await post(srv, '/shared/check', { picks: {} });
    assert.equal(c.status, 200);
    assert.ok(c.j.open >= 1);
  } finally { await srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('server: /shared/check lists the changed shared role and the screens of the other apps', async () => {
  const root = tmp();
  await seedHub(root);
  const a2 = appFolder(root, 'A2', '#1565c0');
  await compare(a2);
  const srv = await serve(a2);
  try {
    const c = await post(srv, '/shared/check', { picks: { [ROLE]: 'edit-shared' } });
    assert.equal(c.status, 200, JSON.stringify(c.j));
    const it = c.j.impact.items.find((x) => x.id === ROLE);
    assert.ok(it, JSON.stringify(c.j.impact));
    assert.match(it.label, /role\/color-primary #1a73e8 → #1565c0/);
    assert.deepEqual(it.affected, [{ app: 'A1', screens: ['A1-01'] }]);
    const g = await fetch(srv.url + 'shared');
    assert.equal(g.status, 200);
    assert.match(await g.text(), /Not answered/);
  } finally { await srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('server: two pages open for two apps: the second Submit gets 409 naming the first app', async () => {
  const root = tmp();
  await seedHub(root);
  const a2 = appFolder(root, 'A2', '#1565c0'), a3 = appFolder(root, 'A3', '#0d47a1');
  await compare(a2); await compare(a3);
  const s2 = await serve(a2), s3 = await serve(a3);
  try {
    const r2 = JSON.parse(fs.readFileSync(path.join(a2.out, 'shared.json'), 'utf8')), r3 = JSON.parse(fs.readFileSync(path.join(a3.out, 'shared.json'), 'utf8'));
    assert.equal(r2.hub, r3.hub);
    const ans = (r) => Object.fromEntries(r.items.map((i) => [i.id, i.group === 'diff' ? 'private' : i.group === 'new' ? 'promote' : 'shared']));
    const ok = await post(s2, '/shared/save', { sig: r2.hub, picks: ans(r2) });
    assert.equal(ok.status, 200, JSON.stringify(ok.j));
    const bad = await post(s3, '/shared/save', { sig: r3.hub, picks: ans(r3) });
    assert.equal(bad.status, 409, JSON.stringify(bad.j));
    assert.match(bad.j.error, /changed since this page opened/);
    assert.match(bad.j.error, /A2/);
    assert.equal(fs.existsSync(path.join(a3.dir, CHOICES_FILE)), false);
  } finally { await s2.close(); await s3.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('server: save writes the hub, the choices file and hub.lock; names.json of the app is not rewritten when unchanged', async () => {
  const root = tmp();
  const a1 = await seedHub(root);
  const hub = readHub(a1.hub);
  assert.deepEqual(hub.decl.figma, { mode: 'file' });
  assert.equal(hub.lock.by, 'A1');
  assert.equal(hub.lock.sig, hubSig(a1.hub));
  assert.ok(hub.tokens.role['color-primary']);
  assert.deepEqual(hub.apps.map((e) => e.app), ['A1']);
  const ch = readChoices(path.join(a1.dir, CHOICES_FILE));
  assert.equal(ch.choices[ROLE].choice, 'shared');
  const a2 = appFolder(root, 'A2', '#1565c0');
  await compare(a2);
  const names = path.join(a2.out, 'names.json');
  const srv = await serve(a2);
  try {
    const rep = JSON.parse(fs.readFileSync(path.join(a2.out, 'shared.json'), 'utf8'));
    const picks = Object.fromEntries(rep.items.map((i) => [i.id, i.id === ROLE ? 'edit-shared' : i.group === 'new' ? 'private' : 'shared']));
    const r = await post(srv, '/shared/save', { sig: rep.hub, picks });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    const h2 = readHub(a2.hub);
    assert.equal(h2.lock.by, 'A2');
    assert.equal(h2.lock.sig, hubSig(a2.hub));
    assert.equal(h2.tokens.role['color-primary'].$value, '{primitive.color.c03}');
    assert.equal(h2.tokens.primitive.color.c03.$value.hex, '#1565c0');
    assert.deepEqual(h2.apps.map((e) => e.app), ['A1', 'A2']);
    assert.equal(readChoices(path.join(a2.dir, CHOICES_FILE)).choices[ROLE].choice, 'shared');
    assert.equal(fs.existsSync(names), false, 'the app ledger was derived, not a file: not created');
  } finally { await srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('browser: pick, check, submit', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const root = tmp();
  await seedHub(root);
  const a2 = appFolder(root, 'A2', '#1565c0');
  await compare(a2);
  const srv = await serve(a2);
  const browser = await launchBrowser(LOCAL_ONLY);
  try {
    const errors = [];
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url + 'shared');
    const q = page.locator(`div.q[data-id="${ROLE}"]`);
    assert.equal(await q.locator('span.qstate').textContent(), 'Not answered');
    const chk = page.waitForResponse((r) => r.url().endsWith('/shared/check'));
    await q.locator('input[value="edit-shared"]').check();
    const cj = await (await chk).json();
    assert.ok(cj.impact.items.length >= 1);
    assert.match(await q.locator('span.qstate').textContent(), /^Answered: /);
    await page.waitForFunction(() => /Change shared: role\/color-primary/.test(document.getElementById('impact').textContent));
    assert.match(await page.textContent('#impact'), /Affected: A1 — 1 screen/);
    const saved = page.waitForResponse((r) => r.url().endsWith('/shared/save'));
    await page.click('#save');
    const resp = await saved;
    assert.equal(resp.status(), 200, JSON.stringify(await resp.json()));
    assert.equal(readHub(a2.hub).lock.by, 'A2');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); await srv.close(); fs.rmSync(root, { recursive: true, force: true }); }
});

test('answer.mjs --shared opens <url>shared', async () => {
  const root = tmp();
  const a2 = appFolder(root, 'A2', '#1565c0');
  await compare(a2);
  let opened = null;
  const lines = [];
  const r = await answerMain(['--project', a2.project, '--shared'], { log: (s) => lines.push(s), open: (u) => { opened = u; } });
  try {
    assert.equal(r.code, 0, lines.join('\n'));
    assert.equal(opened, `${r.url}`);
    assert.match(r.url, /\/shared$/);
  } finally { await r.close(); fs.rmSync(root, { recursive: true, force: true }); }
});
