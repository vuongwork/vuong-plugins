// The layout run of a Figma source (plan 10 Task 5): what pipeline.mjs runFile gives for an HTML file, built from the
// reads source.mjs wrote into <out>/source/. No browser, no model: the screens are already Figma, so there is nothing
// to capture, infer or verify against a proxy (spec 4.4: "not applicable (Figma source)").
//
// runFigmaSource(sourceDir, { normalize }) -> Promise<{ file, screens: [entry], cached: 0, failed: [{ k, id, name, error }] }>
//   sourceDir = <out>/source (read.json, read-<k>.json, shot-<k>.png). Only screens with status 'done' are converted;
//   the failed ones are returned in `failed` (the caller reports them). Throws FigmaSourceError when read.json is
//   missing or unreadable, a read file is missing or its SHA-1 differs from read.json's hash, a shot is missing, or a
//   screen id differs from read.json's (each names the file and says to run source.mjs again).
//   Screen ids: toScreen in read.json order with one `taken` Set, a failed screen adding its read.json id (the rule
//   source.mjs follows), so every id equals read.json's.
//   entry = { screen, inferred: { spec, flags: [] }, modelled: { spec, flags: [] }, report, target? }
//     screen = toScreen's screen + H: [h, h] (the frame height; the ID review page draws the picture at W x H) and
//       png: [shot, shot] (the shot-<k>.png bytes, as read: never rescaled).
//     Image nodes: src 'images/<hash>.png' (toScreen, relative to sourceDir) becomes 'source/images/<hash>.png', relative
//       to the ds folder (<out>, sourceDir's parent) that ds writes and the component preview resolves against.
//     inferred.spec / modelled.spec: toScreen's spec (two copies). report = { id, checked: n, total: n, unchecked: [],
//       uncheckedReasons: {}, roots: [], needsApproval: [], data: [], flags: [], skipped: [FIGMA_SKIP], pixel: null,
//       crop: [], cropLinked: [], modelAccepted: [], figmaSource: true, absFrames, notes, shot: { file, w, h, scale } }
//       n = node count of the tree. shot.scale: 2 (bridge, exportAsync scale 2) or 1 (courier get_screenshot) when the
//       PNG is exactly W x H times that; else null and a note names the file and both sizes (the picture is used as is).
//     target (with normalize): normalize(items) as runFile calls it (all screens at once, items { screen, inferred,
//       modelled }); the target is kept as returned: no settleHug (no proxy measured the HUG sizes; Figma sizes them
//       when it builds).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { toScreen } from './figma-source.mjs';

export const FIGMA_SKIP = 'verify: not applicable (Figma source)';
export class FigmaSourceError extends Error {}

const AGAIN = 'run source.mjs again';
const sha1 = (b) => createHash('sha1').update(b).digest('hex');

// { w, h } of a PNG (IHDR), or null
export function pngSize(buf) {
  if (!buf || buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('ascii', 12, 16) !== 'IHDR') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}

function shotInfo(file, buf, W, H) {
  const s = pngSize(buf);
  if (!s) return { shot: { file, w: null, h: null, scale: null }, note: `${file} is not a PNG: the screen picture may not show` };
  const scale = [2, 1].find((k) => s.w === W * k && s.h === H * k) ?? null;
  return { shot: { file, ...s, scale }, note: scale ? null : `${file} is ${s.w} × ${s.h} px, the screen ${W} × ${H} px (neither 1x nor 2x): the picture is used as it is` };
}

// images/<hash>.png -> source/images/<hash>.png (ds folder relative), in place
export const SOURCE_PREFIX = 'source/';
const rebase = (n) => { if (typeof n.src === 'string' && n.src.startsWith('images/')) n.src = SOURCE_PREFIX + n.src; (n.kids || []).forEach(rebase); };
const countNodes = (n) => 1 + (n.kids || []).reduce((a, k) => a + countNodes(k), 0);

export async function runFigmaSource(sourceDir, { normalize } = {}) {
  const rdPath = join(sourceDir, 'read.json');
  if (!existsSync(rdPath)) throw new FigmaSourceError(`${rdPath} not found: read the Figma screens first (node core/source.mjs --project <vd-project.json>)`);
  let rd;
  try { rd = JSON.parse(readFileSync(rdPath, 'utf8')); } catch (e) { throw new FigmaSourceError(`${rdPath}: not JSON (${e.message}); ${AGAIN}`); }
  if (!rd || !Array.isArray(rd.screens)) throw new FigmaSourceError(`${rdPath}: no "screens" list; ${AGAIN}`);
  const taken = new Set(), items = [], failed = [];
  rd.screens.forEach((e, i) => {
    if (e.status !== 'done') { taken.add(e.id); failed.push({ k: e.k, id: e.id, name: e.name, error: e.error || 'not read' }); return; }
    const f = join(sourceDir, `read-${e.k}.json`), shotFile = `shot-${e.k}.png`;
    if (!existsSync(f)) throw new FigmaSourceError(`${f} not found; ${AGAIN}`);
    const text = readFileSync(f);
    if (sha1(text) !== e.hash) throw new FigmaSourceError(`${f} changed since read.json was written; ${AGAIN}`);
    if (!existsSync(join(sourceDir, shotFile))) throw new FigmaSourceError(`${join(sourceDir, shotFile)} not found; ${AGAIN}`);
    const read = JSON.parse(text.toString('utf8'));
    const { screen, spec, notes, absFrames } = toScreen(read, { index: i + 1, taken });
    rebase(screen.tree); rebase(spec);
    if (screen.id !== e.id) throw new FigmaSourceError(`${f}: screen id "${screen.id}" is not read.json's "${e.id}"; ${AGAIN}`);
    taken.add(screen.id);
    const png = readFileSync(join(sourceDir, shotFile));
    const H = read.h;
    const { shot, note } = shotInfo(shotFile, png, screen.W[0], H);
    Object.assign(screen, { H: [H, H], png: [png, png] });
    const n = countNodes(screen.tree);
    const report = {
      id: screen.id, checked: n, total: n, unchecked: [], uncheckedReasons: {}, roots: [], needsApproval: [], data: [], flags: [],
      skipped: [FIGMA_SKIP], pixel: null, crop: [], cropLinked: [], modelAccepted: [], figmaSource: true, absFrames,
      notes: note ? [...notes, note] : notes, shot,
    };
    items.push({ screen, inferred: { spec, flags: [] }, modelled: { spec: JSON.parse(JSON.stringify(spec)), flags: [] }, report });
  });
  const targets = normalize ? await normalize(items.map(({ screen, inferred, modelled }) => ({ screen, inferred, modelled }))) : [];
  const screens = items.map((it, i) => (targets[i] ? { ...it, target: targets[i] } : it));
  return { file: sourceDir, screens, cached: 0, failed };
}
