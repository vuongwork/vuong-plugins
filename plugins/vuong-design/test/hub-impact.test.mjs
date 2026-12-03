import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { affectedScreens } from '../core/hub-impact.mjs';

function app(root, code, { map = {}, comps = [] } = {}) {
  const d = path.join(root, code);
  fs.mkdirSync(path.join(d, 'out'), { recursive: true });
  fs.writeFileSync(path.join(d, `vd-project.json`), JSON.stringify({ version: 1, html: 'app.html', app: code, out: 'out' }));
  fs.writeFileSync(path.join(d, 'app.html'), '<html></html>');
  fs.writeFileSync(path.join(d, 'out', 'token-map.json'), JSON.stringify(map));
  fs.writeFileSync(path.join(d, 'out', 'components.json'), JSON.stringify({ v: 1, components: comps }));
  return { app: code, project: `../${code}/vd-project.json`, uses: { tokens: [], components: [] } };
}

test('affectedScreens: three apps', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-impact-'));
  const hubDir = path.join(root, 'ds-shared');
  const hub = { dir: hubDir, exists: true, apps: [
    app(root, 'A3', { map: { 'HOME-01': { 'n.0': { fill: 'role.color-primary' } } } }),
    app(root, 'A1', { map: { 'AUTH-02-M': { 'n.1': { fill: 'role.color-primary' } }, 'AUTH-01-M': { 'n.0': { fill: 'role.color-primary' }, 'n.2': { text: 'role.other' } } } }),
    app(root, 'A2', { map: { 'X-01': { 'n.0': { fill: 'role.other' } } } }),
  ] };
  fs.mkdirSync(hubDir);
  assert.deepEqual(affectedScreens(hub, ['role:role.color-primary']), [
    { app: 'A1', screens: ['AUTH-01-M', 'AUTH-02-M'] }, { app: 'A3', screens: ['HOME-01'] }]);
  assert.deepEqual(affectedScreens(hub, []), []);
});

test('affectedScreens: a component by its instances; missing project or files are left out', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-impact-'));
  const hub = { dir: path.join(root, 'ds-shared'), exists: true, apps: [
    app(root, 'A1', { comps: [{ name: 'Btn', variants: [{ nodes: [{ screen: 'S-2', node: 'n.1' }, { screen: 'S-1', node: 'n.0' }] }, { nodes: [{ screen: 'S-1', node: 'n.3' }] }] }, { name: 'Card', variants: [{ nodes: [{ screen: 'S-9', node: 'n.0' }] }] }] }),
    { app: 'A4', project: '../nope/vd-project.json', uses: {} },
  ] };
  assert.deepEqual(affectedScreens(hub, ['component:Btn']), [{ app: 'A1', screens: ['S-1', 'S-2'] }]);
  assert.deepEqual(affectedScreens(hub, ['component:Btn', 'component:Card', 'role:role.x']), [{ app: 'A1', screens: ['S-1', 'S-2', 'S-9'] }]);
});

test('plan 14 Task 11: an app that kept the role for itself (tokens.json src = its code) is not affected', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vd-impact-'));
  const m = { 'S-01': { 'n.0': { fill: 'role.color-primary' } } };
  const hub = { dir: path.join(root, 'ds-shared'), exists: true, apps: [app(root, 'A1', { map: m }), app(root, 'A4', { map: m })] };
  const tok = (src) => ({ role: { 'color-primary': { $type: 'color', $value: '#000000', $extensions: { 'vuong-design': { src } } } } });
  fs.writeFileSync(path.join(root, 'A1', 'out', 'tokens.json'), JSON.stringify(tok('shared')));
  fs.writeFileSync(path.join(root, 'A4', 'out', 'tokens.json'), JSON.stringify(tok('A4')));
  assert.deepEqual(affectedScreens(hub, ['role:role.color-primary']), [{ app: 'A1', screens: ['S-01'] }]);
});
