import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, rmSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { findPlaywright, launchBrowser, SetupError, isSandboxError } from '../core/browser.mjs';

const ENV = 'VD_PLAYWRIGHT_FROM';
const readyDir = process.env[ENV];

function withEnv(value, fn) {
  const prev = process.env[ENV];
  if (value === undefined) delete process.env[ENV]; else process.env[ENV] = value;
  try { return fn(); } finally {
    if (prev === undefined) delete process.env[ENV]; else process.env[ENV] = prev;
  }
}

test('findPlaywright throws SetupError with hint when the dir is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vd-empty-'));
  try {
    withEnv(dir, () => {
      assert.throws(() => findPlaywright(), (e) => {
        assert.ok(e instanceof SetupError);
        assert.ok(e.hint.includes('VD_PLAYWRIGHT_FROM'));
        return true;
      });
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('without VD_PLAYWRIGHT_FROM, Playwright left by npx in npm\'s cache is found', () => {
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'vd-npx-')));
  const pkg = join(tmp, 'cache', '_npx', 'abc123', 'node_modules', 'playwright');
  const empty = join(tmp, 'project');
  mkdirSync(pkg, { recursive: true });
  mkdirSync(empty);
  writeFileSync(join(pkg, 'package.json'), '{"name":"playwright","main":"index.js"}');
  writeFileSync(join(pkg, 'index.js'), '');
  const prevCache = process.env.npm_config_cache;
  const prevCwd = process.cwd();
  process.env.npm_config_cache = join(tmp, 'cache');
  process.chdir(empty);
  try {
    withEnv(undefined, () => {
      const p = findPlaywright();
      // a machine with a global Playwright finds that one first; otherwise it must be the npx one
      if (!p.includes('lib/node_modules') && !p.includes('lib\\node_modules')) assert.ok(p.startsWith(tmp), p);
    });
  } finally {
    process.chdir(prevCwd);
    if (prevCache === undefined) delete process.env.npm_config_cache; else process.env.npm_config_cache = prevCache;
    rmSync(tmp, { recursive: true, force: true });
  }
});

test('findPlaywright resolves a dir that has playwright-core',
  { skip: readyDir ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core' },
  () => {
    const p = findPlaywright();
    assert.ok(existsSync(p), p);
  });

test('launchBrowser opens a data: page and closes',
  { skip: readyDir ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core' },
  async () => {
    const browser = await launchBrowser();
    try {
      const page = await browser.newPage();
      await page.goto('data:text/html,<p>x</p>');
      assert.equal(await page.textContent('p'), 'x');
    } finally { await browser.close(); }
  });

test('a Chromium launch refused by a process sandbox is told apart from other launch errors', () => {
  // seen in Claude Code's bash sandbox on Linux (2026-11-30)
  assert.equal(isSandboxError('browserType.launch: Target page, context or browser has been closed\n[pid=1][err] socket() failed: Operation not permitted (1)'), true);
  assert.equal(isSandboxError('No usable sandbox! Update your kernel'), true);
  assert.equal(isSandboxError('Executable doesn\'t exist at /x/chrome'), false);
});
