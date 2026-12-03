import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHub, hubSig, writeHub, projectOf, HubLockError, hubChangedMessage } from '../core/hub.mjs';
import { checkAppCode, registerApp } from '../core/hub-apps.mjs';
import { contractPrefixes } from '../core/ids-format.mjs';
import { loadSchema } from '../core/schema-check.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'vd-hub-'));

test('readHub: a folder that does not exist is an empty hub', () => {
  const d = path.join(tmp(), 'ds-shared');
  const h = readHub(d);
  assert.equal(h.exists, false);
  assert.deepEqual(h.components, {});
  assert.deepEqual(h.apps, []);
  assert.equal(h.names, null);
  assert.equal(hubSig(d), 'empty');
  assert.equal(fs.existsSync(d), false);
});

test('writeHub: writes files and hub.lock, reads them back, null deletes, no tmp left', () => {
  const d = path.join(tmp(), 'ds-shared');
  const { sig } = writeHub(d, { 'vd-shared.json': '{"version":1}\n', 'components/Btn.json': '{"v":1,"name":"Btn"}\n', 'names.json': '{"v":1,"color":{},"shadow":{},"next":{"color":1,"shadow":1},"width":{}}\n' }, { expectSig: 'empty', by: 'A1' });
  const h = readHub(d);
  assert.equal(h.exists, true);
  assert.equal(h.decl.version, 1);
  assert.equal(h.components.Btn.name, 'Btn');
  assert.equal(h.names.v, 1);
  assert.equal(h.lock.by, 'A1');
  assert.equal(h.lock.sig, sig);
  assert.equal(hubSig(d), sig);
  fs.writeFileSync(path.join(d, 'x.json.tmp'), 'junk');
  assert.equal(hubSig(d), sig);
  writeHub(d, { 'components/Btn.json': null }, { expectSig: sig, by: 'A1' });
  assert.deepEqual(readHub(d).components, {});
});

test('writeHub: refuses when the hub changed since the page opened', () => {
  const d = path.join(tmp(), 'ds-shared');
  const old = writeHub(d, { 'tokens.json': '{"a":1}\n' }, { expectSig: 'empty', by: 'A1' }).sig;
  writeHub(d, { 'tokens.json': '{"a":2}\n' }, { expectSig: old, by: 'A1' });
  assert.throws(() => writeHub(d, { 'tokens.json': '{"a":3}\n' }, { expectSig: old, by: 'A2' }), (e) => e instanceof HubLockError && /last change by A1/.test(e.message) && e.message === hubChangedMessage('A1'));
  assert.equal(hubChangedMessage('A1'), 'the shared design system changed (last change by A1): run ds of this app again, then node core/next.mjs');
  assert.equal(fs.readFileSync(path.join(d, 'tokens.json'), 'utf8'), '{"a":2}\n');
});

test('checkAppCode: a contract prefix is refused with the reason', () => {
  const prefixes = contractPrefixes(loadSchema('ids'));
  for (const c of ['REQ', 'AC', 'NFR', 'ADR', 'SCR', 'API', 'TBL', 'RULE', 'MSG', 'TC', 'Q', 'ac']) {
    assert.equal(checkAppCode(c, [], 'a/vd-project.json', prefixes), `app code '${c}' is a contract ID prefix: a screen code with the app prefix (${c}-S1) would read as a contract ID`);
  }
  assert.equal(checkAppCode('A1', [], 'a/vd-project.json', prefixes), null);
});

test('checkAppCode: a code another project uses is refused naming both projects', () => {
  const m = checkAppCode('A2', [{ app: 'A2', project: 'web/vd-project.json' }], 'mobile/vd-project.json', []);
  assert.match(m, /web\/vd-project\.json/);
  assert.match(m, /mobile\/vd-project\.json/);
  assert.equal(checkAppCode('A2', [{ app: 'A2', project: 'web/vd-project.json' }], 'web/vd-project.json', []), null);
});

test('apps.json keeps paths relative to the hub', () => {
  const root = tmp();
  const hub = path.join(root, 'hub');
  fs.mkdirSync(path.join(root, 'app1'), { recursive: true });
  fs.writeFileSync(path.join(root, 'app1', 'vd-project.json'), '{}');
  let apps = registerApp([], { app: 'A2', project: 'x/vd-project.json' });
  apps = registerApp(apps, { app: 'A1', project: path.join(hub, '..', 'app1', 'vd-project.json'), hub, uses: { tokens: ['t'], components: ['Btn'] } });
  assert.deepEqual(apps.map((a) => a.app), ['A1', 'A2']);
  assert.equal(apps[0].project, '../app1/vd-project.json');
  writeHub(hub, { 'apps.json': JSON.stringify({ v: 1, apps }) + '\n' }, { expectSig: 'empty', by: 'A1' });
  const root2 = tmp();
  fs.cpSync(root, root2, { recursive: true });
  const h = readHub(path.join(root2, 'hub'));
  const p = projectOf(h.dir, h.apps[0]);
  assert.equal(p, path.join(root2, 'app1', 'vd-project.json'));
  assert.ok(fs.existsSync(p));
});
