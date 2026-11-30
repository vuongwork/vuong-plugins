// The picture of a screen for the ID review page, and the boxes that sit on it (spec ID review page §6.4). Reads files
// only; no Figma call, no browser.
//
// screenSize(irScreen) -> { w, h }: the screen size at 1x. W / H of ir.json are a number or [A, B]; the first is used;
//   missing or not a number -> 1280 x 800.
// shotSource({ code, raw, dsDir, figmaOut, ledger, irScreen, hand }) -> { file, w, h, source, boxes }
//   code = screen code of the ledger, raw = the screen id of ir.json; ledger = the screen ledger (ids-ledger);
//   hand = the decoded scan of the screen (hand-<code>.json) or null; figmaOut / dsDir may be null.
//   source, in this order:
//   - 'figma': <figmaOut>/figma/shot-<raw>.png exists and the screen is not edited by hand (state.json screens[raw].edited
//     is not true and the ledger has no node added by hand, as export.mjs decides): boxes from the IR;
//   - 'figma-scan': edited by hand, the shot exists and hand-<code>.json is not older than the shot: boxes of the scan
//     (rows with no ID skipped);
//   - 'html': <dsDir>/screen-<raw>.png (written by ds.mjs): boxes from the IR;
//   - null: no picture (file null): boxes from the IR (for the sketch).
//   Boxes { [ID | 'ID [i]']: [x, y, w, h] } are at 1x, from the screen's top left. Figma shots are scale 2; the page draws
//   the picture at w x h, so boxes need no conversion. file = the PNG path (names built here, never from user text).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { handNodes } from './ids-hand.mjs';

export const safeName = (s) => String(s).replace(/[^A-Za-z0-9._-]/g, '_');

const num = (v, d) => { const n = Number(Array.isArray(v) ? v[0] : v); return Number.isFinite(n) && n > 0 ? n : d; };
export const screenSize = (irScreen) => ({ w: num(irScreen && irScreen.W, 1280), h: num(irScreen && irScreen.H, 800) });

const findIr = (n, id) => { if (!n) return null; if (n.id === id) return n; for (const k of n.kids || []) { const f = findIr(k, id); if (f) return f; } return null; };
const boxOk = (r) => Array.isArray(r) && r.length === 4 && r.every(Number.isFinite);

function irBoxes(ledger, irScreen) {
  const boxes = {};
  if (!ledger || !irScreen) return boxes;
  const at = (path) => { const n = path != null ? findIr(irScreen.tree, path) : null; return n && boxOk(n.rA) ? n.rA : null; };
  for (const e of ledger.nodes || []) {
    const r = at(e.node);
    if (r) boxes[e.id] = r;
    for (const c of e.copies || []) { const rc = at(c.node); if (rc) boxes[`${e.id} [${c.i}]`] = rc; }
  }
  return boxes;
}

function scanBoxes(ledger, hand) {
  const figmaOf = new Map();
  for (const e of (ledger && ledger.nodes) || []) {
    figmaOf.set(e.id, e.figma);
    for (const c of e.copies || []) figmaOf.set(`${e.id} [${c.i}]`, c.figma);
  }
  const boxes = {}, ok = {};
  for (const row of (hand && hand.nodes) || []) {
    const [vid, vi, fid, , box] = row;
    // a node with no ID on it (added by hand): no key; the page draws it by its Figma id (div.hl.fid)
    if (!vid || !boxOk(box)) continue;
    const key = vi !== '' && vi != null ? `${vid} [${vi}]` : vid;
    // two nodes with one key (a copy made by hand): the one whose Figma id the ledger knows
    const known = figmaOf.has(key) && figmaOf.get(key) === fid;
    if (!(key in boxes) || (known && !ok[key])) { boxes[key] = box; ok[key] = known; }
  }
  return boxes;
}

export function shotSource({ code, raw, dsDir = null, figmaOut = null, ledger = null, irScreen = null, hand = null }) {
  const { w, h } = screenSize(irScreen);
  const ir = () => irBoxes(ledger, irScreen);
  if (figmaOut) {
    const F = join(figmaOut, 'figma'), shot = join(F, `shot-${safeName(raw)}.png`);
    if (existsSync(shot)) {
      let st = null;
      try { st = JSON.parse(readFileSync(join(F, 'state.json'), 'utf8')); } catch { st = null; }
      const edited = !!(st && st.screens && st.screens[raw] && st.screens[raw].edited === true) || !!(ledger && handNodes(ledger));
      if (!edited) return { file: shot, w, h, source: 'figma', boxes: ir() };
      const hf = join(F, `hand-${safeName(code)}.json`);
      if (hand && existsSync(hf) && statSync(hf).mtimeMs >= statSync(shot).mtimeMs) return { file: shot, w, h, source: 'figma-scan', boxes: scanBoxes(ledger, hand) };
    }
  }
  if (dsDir) {
    const png = join(dsDir, `screen-${safeName(raw)}.png`);
    if (existsSync(png)) return { file: png, w, h, source: 'html', boxes: ir() };
  }
  return { file: null, w, h, source: null, boxes: ir() };
}
