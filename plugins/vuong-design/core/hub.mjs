// Shared design system hub folder (plan 14 R14-1; spec 2026-12-02 shared-ds §5, §15.5).
//
// readHub(dir) -> { dir, exists, decl, tokens, names, components: { [name]: entry }, apps: [entry], lock, figmaState }
//   decl = vd-shared.json, tokens = tokens.json, names = names.json read by readLedger (null when missing), apps = the
//   entries of apps.json, lock = hub.lock, figmaState = figma-state.json; a missing part is null (apps [], components {}).
//   A folder that does not exist gives exists: false and empty parts; nothing is created.
// hubSig(dir) -> sha1 hex over every file under the hub but hub.lock and leftover *.tmp (relative path with '/', sorted,
//   name and bytes); a missing folder: 'empty'.
// writeHub(dir, files, { expectSig, by }) -> { sig }. files: { [path relative to the hub]: text | null (delete) }.
//   Throws HubLockError (message hubChangedMessage(hub.lock by)) when hubSig(dir) !== expectSig (the hub changed since
//   the page opened). Each file is written to
//   <f>.tmp and renamed; then hub.lock { v, sig, by, at }. Creates the folder.
// hubChangedMessage(by) -> 'the shared design system changed (last change by <by>): run ds of this app again, then node
//   core/next.mjs' (final review I4: the one wording of spec §8 everywhere).
// projectOf(hubDir, entry) -> absolute path of the app's project file (entry.project is relative to the hub).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { readLedger } from './names-ledger.mjs';

// final review I4: the one message for a hub that changed under an open review page (spec §8): the 409 of the page server,
// the banner of the page, next.mjs and the skill all say this
export const hubChangedMessage = (by) => `the shared design system changed (last change by ${by ?? 'unknown'}): run ds of this app again, then node core/next.mjs`;

export class HubLockError extends Error {
  constructor(by) { super(hubChangedMessage(by)); this.name = 'HubLockError'; this.by = by ?? 'unknown'; }
}

const LOCK = 'hub.lock';
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${f}: ${e.message}`); } };
const isDir = (d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };

function listFiles(dir, rel = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...listFiles(dir, r));
    else if (e.isFile() && r !== LOCK && !r.endsWith('.tmp')) out.push(r);
  }
  return out;
}

export function hubSig(dir) {
  if (!isDir(dir)) return 'empty';
  const h = crypto.createHash('sha1');
  for (const r of listFiles(dir).sort()) {
    h.update(r); h.update('\0'); h.update(fs.readFileSync(path.join(dir, r))); h.update('\0');
  }
  return h.digest('hex');
}

export function readHub(dir) {
  const hub = { dir, exists: isDir(dir), decl: null, tokens: null, names: null, components: {}, apps: [], lock: null, figmaState: null };
  if (!hub.exists) return hub;
  hub.decl = readJson(path.join(dir, 'vd-shared.json'));
  hub.tokens = readJson(path.join(dir, 'tokens.json'));
  hub.names = readLedger(path.join(dir, 'names.json'));
  hub.apps = readJson(path.join(dir, 'apps.json'))?.apps ?? [];
  hub.lock = readJson(path.join(dir, LOCK));
  hub.figmaState = readJson(path.join(dir, 'figma-state.json'));
  const cdir = path.join(dir, 'components');
  if (isDir(cdir)) {
    for (const f of fs.readdirSync(cdir).sort()) {
      if (!f.endsWith('.json')) continue;
      hub.components[f.slice(0, -5)] = readJson(path.join(cdir, f));
    }
  }
  return hub;
}

export function writeHub(dir, files, { expectSig, by } = {}) {
  if (hubSig(dir) !== expectSig) {
    const lock = isDir(dir) ? readJson(path.join(dir, LOCK)) : null;
    throw new HubLockError(lock?.by);
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const [rel, text] of Object.entries(files)) {
    const f = path.join(dir, rel);
    if (text === null) { fs.rmSync(f, { force: true }); continue; }
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f + '.tmp', text);
    fs.renameSync(f + '.tmp', f);
  }
  const sig = hubSig(dir);
  const lf = path.join(dir, LOCK);
  fs.writeFileSync(lf + '.tmp', JSON.stringify({ v: 1, sig, by, at: new Date().toISOString() }, null, 2) + '\n');
  fs.renameSync(lf + '.tmp', lf);
  return { sig };
}

export function projectOf(hubDir, entry) {
  return path.resolve(hubDir, entry.project);
}
