// Locates Playwright and an already-installed Chromium. Never installs or downloads anything.
import { createRequire } from 'node:module';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export class SetupError extends Error {
  constructor(message, hint) {
    super(message);
    this.name = 'SetupError';
    this.hint = hint;
  }
}

const INSTALL_HINT =
  'Run once on this machine: npx playwright install chromium. It installs the browser and leaves Playwright in ' +
  "npm's npx cache, where this plugin finds it. Do not add Playwright to the user's project; if that command " +
  'cannot run, ask the user. VD_PLAYWRIGHT_FROM can name another folder with node_modules/playwright.';

function resolveFrom(dir) {
  const req = createRequire(join(dir, 'noop.js'));
  for (const name of ['playwright', 'playwright-core']) {
    try { return req.resolve(name); } catch { /* try next */ }
  }
  return null;
}

// npm's global node_modules, next to the running node (nvm, system installs, Windows).
function globalDir() {
  const bin = dirname(process.execPath);
  return process.platform === 'win32' ? bin : join(bin, '..', 'lib');
}

// Folders under npm's npx cache, newest first: `npx playwright install chromium` leaves Playwright there.
function npxDirs() {
  const cache = process.env.npm_config_cache
    || (process.platform === 'win32'
      ? join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'npm-cache')
      : join(homedir(), '.npm'));
  const root = join(cache, '_npx');
  try {
    return readdirSync(root)
      .map((n) => join(root, n))
      .filter((d) => existsSync(join(d, 'node_modules', 'playwright')) || existsSync(join(d, 'node_modules', 'playwright-core')))
      .map((d) => ({ d, t: statSync(d).mtimeMs }))
      .sort((a, b) => b.t - a.t)
      .map((x) => x.d);
  } catch { return []; }
}

// Order: $VD_PLAYWRIGHT_FROM alone when set; else the current project, npm's global folder, npm's npx cache.
export function findPlaywright() {
  const explicit = process.env.VD_PLAYWRIGHT_FROM;
  // An explicit env var that fails must not silently fall back to other places.
  const candidates = explicit ? [explicit] : [process.cwd(), globalDir(), ...npxDirs()];
  for (const dir of candidates) {
    const found = resolveFrom(dir);
    if (found) return found;
  }
  throw new SetupError(
    explicit
      ? `Playwright not found in VD_PLAYWRIGHT_FROM (${explicit})`
      : "Playwright not found (looked in the project, npm's global folder and npm's npx cache)",
    INSTALL_HINT,
  );
}

function browsersRoot() {
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0') {
    return process.env.PLAYWRIGHT_BROWSERS_PATH;
  }
  if (process.platform === 'win32') {
    return join(process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local'), 'ms-playwright');
  }
  if (process.platform === 'darwin') return join(homedir(), 'Library', 'Caches', 'ms-playwright');
  return join(homedir(), '.cache', 'ms-playwright');
}

const EXE_SUBPATHS = {
  win32: [['chrome-win64', 'chrome.exe'], ['chrome-win', 'chrome.exe']],
  linux: [['chrome-linux', 'chrome'], ['chrome-linux64', 'chrome']],
  darwin: [
    ['chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac-x64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing'],
    ['chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium'],
  ],
};

// Newest installed chromium-<rev>/... executable.
export function findChromium() {
  const root = browsersRoot();
  let revs = [];
  try {
    revs = readdirSync(root)
      .map((n) => /^chromium-(\d+)$/.exec(n))
      .filter(Boolean)
      .map((m) => ({ rev: Number(m[1]), dir: join(root, m[0]) }))
      .sort((a, b) => b.rev - a.rev);
  } catch { /* root missing */ }
  for (const { dir } of revs) {
    for (const sub of EXE_SUBPATHS[process.platform] || []) {
      const exe = join(dir, ...sub);
      if (existsSync(exe)) return exe;
    }
  }
  throw new SetupError(
    `No installed Playwright Chromium found under ${root}`,
    'Install it once with: npx playwright install chromium (this plugin never downloads browsers).',
  );
}

// args: extra Chromium switches (the UI sample passes SAMPLE_CHROMIUM_ARGS of sample-html.mjs)
export async function launchBrowser({ args = [] } = {}) {
  const modPath = findPlaywright();
  const executablePath = findChromium();
  const mod = createRequire(modPath)(modPath);
  const chromium = mod.chromium || (mod.default && mod.default.chromium);
  try {
    return await chromium.launch({ headless: true, executablePath, ...(args.length ? { args } : {}) });
  } catch (e) {
    // a process sandbox (Claude Code's bash sandbox, a container without user namespaces) refuses Chromium's sockets
    if (SANDBOX_RE.test(String(e && e.message))) throw new SetupError(`Chromium could not start: ${String(e.message).split('\n')[0]}`, SANDBOX_HINT);
    throw e;
  }
}

const SANDBOX_RE = /socket\(\) failed|Operation not permitted|No usable sandbox|setuid sandbox/i;
export const SANDBOX_HINT =
  'The command runs inside a process sandbox that blocks Chromium (in Claude Code: the bash sandbox). ' +
  'Run this command outside the sandbox (Claude Code: dangerouslyDisableSandbox, or /sandbox to change the rules).';
export const isSandboxError = (msg) => SANDBOX_RE.test(String(msg));
