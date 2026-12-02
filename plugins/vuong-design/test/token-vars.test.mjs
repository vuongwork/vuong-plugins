// plan 11 Task 3: varIndex / unresolvedVars.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { varIndex, unresolvedVars } from '../core/token-vars.mjs';

const ext = (e) => ({ $type: 'color', $value: 'x', $extensions: { 'vuong-design': e } });

test('varIndex resolves var, vars, aliases and primitive names', () => {
  const idx = varIndex({
    primitive: { color: { c01: { $type: 'color', $value: 'x' } }, fontSize: { s14: { $type: 'dimension', $value: 14 } } },
    role: { 'size-md': ext({ var: '--size-md', vars: { family: '--font-sans', lineHeight: '--size-md-lh' } }), 'color-accent': ext({ var: '--color-accent', aliases: ['--color-star'] }) },
  });
  for (const n of ['--size-md', '--font-sans', '--size-md-lh', '--color-accent', '--color-star', '--color-c01', '--font-size-s14', '--role-color-accent']) assert.ok(idx.has(n), n);
  assert.equal(idx.get('--color-star'), 'role.color-accent');
  assert.equal(idx.get('--color-c01'), 'primitive.color.c01');
});

test('unresolvedVars counts nodes per missing variable', () => {
  const data = { screens: [{ nodes: [{ tokens: { color: ['--x', '--ok'] } }, { tokens: { text: ['--x'] } }, { tokens: { color: ['--y', '--y'] } }] }] };
  assert.deepEqual(unresolvedVars(data, new Map([['--ok', 'role.ok']])), [{ name: '--x', nodes: 2 }, { name: '--y', nodes: 1 }]);
});

test('plan 11 fix: varIndex knows the untokenised variables (pseudo-path untokenised); a real token wins', () => {
  const idx = varIndex({ role: { line: ext({ var: '--line' }) }, $extensions: { 'vuong-design': { untokenised: { '--space-0': { value: '0px', reason: 'zero' }, '--round': { value: '50%', reason: 'unparsed' } } } } });
  assert.equal(idx.get('--space-0'), 'untokenised');
  assert.equal(idx.get('--round'), 'untokenised');
  assert.equal(idx.get('--line'), 'role.line');
  assert.deepEqual(unresolvedVars({ screens: [{ nodes: [{ tokens: { spacing: ['--space-0'], radius: ['--round', '--nowhere'] } }] }] }, idx), [{ name: '--nowhere', nodes: 1 }]);
});
