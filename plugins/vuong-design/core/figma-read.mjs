// Reads one Figma screen as data (plan 10, Figma as input). The payloads run inside Figma (the body of an async function
// taking `figma`: the local bridge or the official MCP use_figma). They only read: no create*, no set*, no plugin data.
// documentAccess is dynamic-page: instances use getMainComponentAsync, variables and nodes use the async getters.
//
//  - listScreensPayload(pageName | null, { file = false }) -> string: returns { v: 1, page, screens: [{ id, name, w, h }] }
//    (+ file, notes: the file block and its notes when file is true: the bridge sends the file block once per run, it is
//    about 95 KB of the 113 KB of a screen read on the measured test file). screens = top-level
//    FRAME / COMPONENT / COMPONENT_SET of the page (null = current page; frames inside SECTIONs at any depth too, a SECTION is
//    never a screen), visible, >= 320 wide (the screen filter of sample-figma.mjs pickScreens). Unknown page name: throws.
//  - readScreenPayload(nodeId, { budgetMs = 8000, file = true }) -> string: returns FRead, or { v: 1, id, cut: true } when the
//    budget ran out. file false: no `file` block and no not-local note, but `used` (the bound variable ids); withFile adds them.
//  - readBatchPayload({ page, names, skip, ids, budgetMs, maxBytes, shotScale }) -> string: the courier's one call (list +
//    every read as readScreenPayload(id, { file: false }) returns it + PNG shots); see the function.
//  - withFile(read, list) -> FRead: a { file: false } read completed with the { file: true } list result (equal to the
//    default read without its sum).
//  - checkRead(obj) -> obj (a { file: false } read needs `used` instead of `file`): throws an Error naming the wrong field (FRead.root.kids[0].w ...), or when `sum` (a hash of the rest,
//    fnv of figma-encode.mjs) does not match: the result changed on the way.
//
//  FRead = { v: 1, id, name, w, h, file, root: RNode, svgs: { [hash]: svg string }, images: { [hash]: base64 }, notes: [string], sum }
//    file  = { vars: [{ id, name, collection, mode (default mode name), type, value }], textStyles: [{ id, name }],
//              effectStyles: [{ id, name }], collections: [{ name, modes: [name] }] }
//            var value: COLOR { r, g, b, a } 0..1 (4 decimals), FLOAT number, STRING, BOOLEAN, alias { alias: varId }.
//    RNode = { id, name, type, x, y, w, h (px, 2 decimals; x / y relative to the parent, a GROUP child too), kids? (z order,
//              first = bottom; hidden nodes left out), layout?, cons?, fills?, strokes?, sw?, sa?, dash?, radius?, effects?,
//              opacity?, blend?, rot?, bound?, textStyle?, effectStyle?, segs?, txt?, inst?, svg?, img?, raster? }
//      layout  = { mode: NONE | HORIZONTAL | VERTICAL, p: [t, r, b, l], gap, cgap (wrap only), wrap, pa, ca (alignment items),
//                  sh, sv (FIXED | HUG | FILL: auto-layout frames, children of one, text), pos ('ABSOLUTE' only), minW, maxW,
//                  minH, maxH (when set), clip }; p / gap / wrap / pa / ca only when mode is not NONE
//      cons    = { h, v } constraints, only when not MIN / MIN and the parent is not auto layout (or the node is ABSOLUTE)
//      paint   = { type, color: { r, g, b } | stops + transform | hash + scale, opacity?, blend?, var? (variable id) }
//      sw      = stroke weights [t, r, b, l]; sa = strokeAlign; dash = dashPattern (when set)
//      effects = [{ type, x, y, blur, spread, color: { r, g, b, a }, var? } | { type, radius }] (visible only)
//      bound   = { [property]: variable id } (single bindings; paint bindings are `var` of the paint)
//      segs    = [{ chars, font: { family, style }, size, weight, lh, ls ({ unit, value } | { unit: 'AUTO' }), deco, case,
//                  fill (first visible paint), style (text style id or '') }]; txt = { ah, av, auto, autoName?
//                (TextNode.autoRename: the layer name follows the characters, a default name) }
//      inst    = { main (component name), set (component set name, when in one), props: { [name]: value }, remote? (true) }
//      svg     = key in svgs: VECTOR, BOOLEAN_OPERATION, STAR, POLYGON, a partial-arc ELLIPSE, and an icon container: a FRAME /
//                GROUP / COMPONENT / INSTANCE (never the screen) with no visible fill, stroke or effect of its own whose
//                visible subtree is only vector leaves (those types and LINE; a full ELLIPSE / RECTANGLE without an image
//                fill too, when the subtree has at least one other vector leaf) under such containers; an auto-layout one with
//                >= 2 children is not one (its layout is kept, each child is read). No size cap: a vector-only subtree of
//                any size is one picture (the HTML path makes any inline <svg> one node). A node with paint of its own
//                (a button, a switch track) is never collapsed: its vector-only child is the icon. Children of an svg node
//                are not walked; BOOLEAN_OPERATION children are never walked (a raster wins over svg)
//      img     = { hash (key in images), scale (scaleMode) } for the first IMAGE fill
//      mask    = true when the node is a mask (isMask)
//      raster  = key in images (PNG, scale 2) for what a browser cannot paint alone (ruling R5, amends R1): isMask,
//                BOOLEAN_OPERATION, a node blend mode other than NORMAL / PASS_THROUGH, a fill blend mode, a SOLID fill
//                above a gradient / image fill. Never the screen root, never a node with a TEXT in its visible subtree
//                (kept as a structure, its paint noted by figma-source). >= 2 SOLID fills are not rastered (figma-source
//                composites them). A raster node is neither exported as svg nor walked: no kids
//  Hashes of svgs / images / raster are FNV-1a 32 bit (hex, 8 chars) of the content string (SHA-1 is not in the Figma sandbox).
//  Variables not in the local list (library variables) are named in notes; the walk stops after budgetMs.
import { fnv } from './figma-encode.mjs';

const HEAD = `figma.skipInvisibleInstanceChildren = true;
const H = ${fnv.toString()};
`;
// the note for bound variables that are not local (library ones); runs in the payload (toString) and in withFile
const notLocal = (ids) => ids.length + ' bound variable(s) are not local (library): ' + ids.slice(0, 5).join(', ');
// the file block: defines file, known (local variable ids), fileNotes; one copy for the read and the list payloads
const FILE_CODE = `const F4 = (x) => Math.round(x * 10000) / 10000;
const file = { vars: [], textStyles: [], effectStyles: [], collections: [] };
const known = new Set(), fileNotes = [];
try {
  const colls = {};
  for (const c of await figma.variables.getLocalVariableCollectionsAsync()) { colls[c.id] = c; file.collections.push({ name: c.name, modes: c.modes.map((m) => m.name) }); }
  for (const v of await figma.variables.getLocalVariablesAsync()) {
    known.add(v.id);
    const c = colls[v.variableCollectionId];
    const mode = c && c.modes.find((m) => m.modeId === c.defaultModeId);
    let val = v.valuesByMode && c ? v.valuesByMode[c.defaultModeId] : undefined;
    if (val && typeof val === 'object') val = val.type === 'VARIABLE_ALIAS' ? { alias: val.id } : { r: F4(val.r), g: F4(val.g), b: F4(val.b), a: F4(val.a == null ? 1 : val.a) };
    file.vars.push({ id: v.id, name: v.name, collection: c ? c.name : '', mode: mode ? mode.name : '', type: v.resolvedType, value: val === undefined ? null : val });
  }
} catch (e) { fileNotes.push('variables: ' + String(e && e.message || e).slice(0, 80)); }
try { file.textStyles = (await figma.getLocalTextStylesAsync()).map((s) => ({ id: s.id, name: s.name })); } catch (e) { fileNotes.push('text styles: not readable'); }
try { file.effectStyles = (await figma.getLocalEffectStylesAsync()).map((s) => ({ id: s.id, name: s.name })); } catch (e) { fileNotes.push('effect styles: not readable'); }
`;

// the page and its screens: defines pg, screens from `name` (page name or null); one copy for the list and batch payloads
const LIST_CODE = `let pg = figma.currentPage;
if (name !== null) {
  pg = figma.root.children.find((p) => p.name === name);
  if (!pg) throw new Error('page not found: ' + name);
}
await pg.loadAsync();
const KIND = ['FRAME', 'COMPONENT', 'COMPONENT_SET'];
const screens = [];
const scan = (list) => {
  for (const f of list) {
    if (f.visible === false) continue;
    if (KIND.includes(f.type)) { if (f.width >= 320) screens.push({ id: f.id, name: f.name, w: Math.round(f.width), h: Math.round(f.height) }); }
    else if (f.type === 'SECTION') scan(f.children);
  }
};
scan(pg.children);
`;
const pageName = (p) => JSON.stringify(p === null || p === undefined ? null : String(p));

export function listScreensPayload(pageName_, { file: WITH_FILE = false } = {}) {
  return `${HEAD}const name = ${pageName(pageName_)};
${LIST_CODE}${WITH_FILE ? `${FILE_CODE}return { v: 1, page: pg.name, screens, file, notes: fileNotes };` : 'return { v: 1, page: pg.name, screens };'}
`;
}

// the read of one screen node (no file block): readNode(root, BUDGET) -> { v, id, name, w, h, root, svgs, images, notes,
// used } or { v, id, cut: true } when the walk ran past BUDGET ms; done() adds the sum. One copy for the read and batch payloads.
const READ_CODE = `const done = (o) => { const s = JSON.stringify(o); const r = JSON.parse(s); r.sum = H(s); return r; };
const readNode = async (root, BUDGET) => {
const t0 = Date.now();
const HX = (s) => { let x = 0x811c9dc5; for (let i = 0; i < s.length; i++) x = Math.imul(x ^ s.charCodeAt(i), 16777619); return (x >>> 0).toString(16).padStart(8, '0'); };
const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;
const G = (f) => { try { return f(); } catch (e) { return undefined; } };
const col = (c) => ({ r: r4(c.r), g: r4(c.g), b: r4(c.b) });
const svgs = {}, images = {}, notes = [], used = new Set(), byImage = new Map();
let cut = false;
const addImg = (b64) => { const k = HX(b64); images[k] = b64; return k; };
const unit = (v) => (v && v.unit === 'AUTO' ? { unit: 'AUTO' } : v ? { unit: v.unit, value: r4(v.value) } : undefined);
const WEIGHT = { thin: 100, extralight: 200, light: 300, regular: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 };

const paint = async (p) => {
  const o = { type: p.type };
  if (p.opacity !== undefined && p.opacity !== 1) o.opacity = r4(p.opacity);
  if (p.blendMode && p.blendMode !== 'NORMAL') o.blend = p.blendMode;
  if (p.type === 'SOLID') {
    o.color = col(p.color);
    const b = p.boundVariables && p.boundVariables.color;
    if (b && b.id) { o.var = b.id; used.add(b.id); }
  } else if (String(p.type).startsWith('GRADIENT_')) {
    o.stops = p.gradientStops.map((s) => ({ pos: r4(s.position), color: { ...col(s.color), a: r4(s.color.a == null ? 1 : s.color.a) } }));
    o.transform = p.gradientTransform.map((row) => row.map(r4));
  } else if (p.type === 'IMAGE') {
    o.scale = p.scaleMode;
    if (p.scaleMode === 'TILE' && p.scalingFactor) o.tile = r4(p.scalingFactor);
    if (p.imageHash) {
      if (!byImage.has(p.imageHash)) {
        let key = null;
        try {
          const im = figma.getImageByHash(p.imageHash);
          if (im) key = addImg(figma.base64Encode(await im.getBytesAsync()));
        } catch (e) {}
        if (!key) notes.push('image ' + p.imageHash + ': bytes not readable');
        byImage.set(p.imageHash, key);
      }
      if (byImage.get(p.imageHash)) o.hash = byImage.get(p.imageHash);
    }
  }
  return o;
};
const paintList = async (ps) => {
  const out = [];
  if (!Array.isArray(ps)) return out;
  for (const p of ps) { if (p.visible !== false) out.push(await paint(p)); }
  return out;
};
const exportSvg = async (n) => {
  try { const s = await n.exportAsync({ format: 'SVG_STRING' }); const k = HX(s); svgs[k] = s; return k; }
  catch (e) { notes.push('svg of ' + n.id + ': ' + String(e && e.message || e).slice(0, 80)); return undefined; }
};
const exportPng = async (n) => {
  try { return addImg(figma.base64Encode(await n.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 2 } }))); }
  catch (e) { notes.push('png of ' + n.id + ': ' + String(e && e.message || e).slice(0, 80)); return undefined; }
};
const SVG_TYPES = ['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON'];
const partialArc = (n) => !!n.arcData && (n.arcData.innerRadius > 0 || Math.abs(n.arcData.endingAngle - n.arcData.startingAngle) < 2 * Math.PI - 0.0001);
// icon rule: a vector leaf, or a container (frame / group / component / instance) with no paint of its own whose visible
// subtree is vector leaves only; an auto-layout container of >= 2 children keeps its layout (each child is an icon)
const LEAF = ['VECTOR', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON', 'LINE'];
const BOX = ['FRAME', 'GROUP', 'COMPONENT', 'INSTANCE'];
const shown = (ps) => Array.isArray(ps) && ps.some((p) => p.visible !== false);
const ownPaint = (n) => shown(n.fills) || shown(n.strokes) || (Array.isArray(n.effects) && n.effects.some((e) => e.visible !== false));
const vecLeaf = (n) => LEAF.includes(n.type) || (n.type === 'ELLIPSE' && partialArc(n));
// a full ELLIPSE / RECTANGLE (no image fill) counts as a vector leaf inside an icon that has a real vector leaf
// (clock, info, radio); a container of such shapes only is a box, not an icon. A shape whose fill or stroke is bound to a
// variable is no icon part (N1): it keeps its token (slider thumb, avatar)
const boundPaint = (n, k) => !!n.boundVariables && Array.isArray(n.boundVariables[k]) && n.boundVariables[k].length > 0;
const shapeLeaf = (n) => (n.type === 'ELLIPSE' || n.type === 'RECTANGLE') && !(Array.isArray(n.fills) && n.fills.some((p) => p.visible !== false && p.type === 'IMAGE')) && !boundPaint(n, 'fills') && !boundPaint(n, 'strokes');
const vecTree = (n) => {
  if (!BOX.includes(n.type) || ownPaint(n) || !Array.isArray(n.children)) return false;
  const kids = n.children.filter((c) => c.visible !== false);
  if (!kids.length || (kids.length >= 2 && typeof n.layoutMode === 'string' && n.layoutMode !== 'NONE')) return false;
  return kids.every((c) => vecLeaf(c) || shapeLeaf(c) || vecTree(c));
};
const anyVec = (n) => Array.isArray(n.children) && n.children.some((c) => c.visible !== false && (vecLeaf(c) || anyVec(c)));
const vecOnly = (n) => vecTree(n) && anyVec(n);
// raster rule (ruling R5, amends R1): what a browser cannot paint alone: isMask, BOOLEAN_OPERATION, a node blend mode
// other than NORMAL / PASS_THROUGH, a fill blend mode, a SOLID fill above a gradient / image fill. Never the screen
// root, never a node with a TEXT below it (its structure is kept; figma-source notes the paint). Stacked solid fills
// are not on the list: figma-source composites them exactly.
const needsPixels = (n, o) => {
  if (n.isMask === true || n.type === 'BOOLEAN_OPERATION' || o.blend) return true;
  const fl = o.fills || [];
  return fl.some((p) => p.blend) || fl.some((p, i) => p.type === 'SOLID' && fl.slice(0, i).some((q) => q.type !== 'SOLID'));
};
const hasText = (n) => n.type === 'TEXT' || (Array.isArray(n.children) && n.children.some((c) => c.visible !== false && hasText(c)));

const walk = async (n, parent, parentAL) => {
  if (n.visible === false) return null;
  if (Date.now() - t0 > BUDGET) { cut = true; return null; }
  const o = { id: n.id, name: n.name, type: n.type };
  if (!parent) { o.x = 0; o.y = 0; }
  else if (parent.type === 'GROUP') { o.x = r2(n.absoluteTransform[0][2] - parent.absoluteTransform[0][2]); o.y = r2(n.absoluteTransform[1][2] - parent.absoluteTransform[1][2]); }
  else { o.x = r2(n.x); o.y = r2(n.y); }
  o.w = r2(n.width); o.h = r2(n.height);

  const lm = n.layoutMode;
  const isAL = typeof lm === 'string' && lm !== 'NONE';
  const lay = {};
  if (typeof lm === 'string') {
    lay.mode = lm;
    if (isAL) {
      lay.p = [n.paddingTop, n.paddingRight, n.paddingBottom, n.paddingLeft].map((v) => r2(v || 0));
      lay.gap = r2(n.itemSpacing || 0);
      lay.wrap = n.layoutWrap === 'WRAP';
      if (lay.wrap) lay.cgap = r2(n.counterAxisSpacing || 0);
      lay.pa = n.primaryAxisAlignItems; lay.ca = n.counterAxisAlignItems;
    }
    if ('clipsContent' in n) lay.clip = !!n.clipsContent;
  }
  if (isAL || parentAL || n.type === 'TEXT') {
    const sh = G(() => n.layoutSizingHorizontal), sv = G(() => n.layoutSizingVertical);
    if (sh) lay.sh = sh;
    if (sv) lay.sv = sv;
  }
  if (n.layoutPositioning === 'ABSOLUTE') lay.pos = 'ABSOLUTE';
  for (const [k, f] of [['minW', 'minWidth'], ['maxW', 'maxWidth'], ['minH', 'minHeight'], ['maxH', 'maxHeight']]) if (typeof n[f] === 'number') lay[k] = r2(n[f]);
  if (Object.keys(lay).length) o.layout = lay;
  const c = n.constraints;
  if (parent && c && (!parentAL || lay.pos) && (c.horizontal !== 'MIN' || c.vertical !== 'MIN')) o.cons = { h: c.horizontal, v: c.vertical };

  if (n.type !== 'TEXT') { const f = await paintList(n.fills); if (f.length) o.fills = f; }
  const st = await paintList(n.strokes);
  if (st.length) {
    o.strokes = st;
    if (typeof n.strokeTopWeight === 'number') o.sw = [n.strokeTopWeight, n.strokeRightWeight, n.strokeBottomWeight, n.strokeLeftWeight].map(r2);
    else if (typeof n.strokeWeight === 'number') o.sw = [n.strokeWeight, n.strokeWeight, n.strokeWeight, n.strokeWeight].map(r2);
    if (n.strokeAlign) o.sa = n.strokeAlign;
    if (Array.isArray(n.dashPattern) && n.dashPattern.length) o.dash = n.dashPattern.map(r2);
  }
  if ('topLeftRadius' in n) {
    const rad = [n.topLeftRadius, n.topRightRadius, n.bottomRightRadius, n.bottomLeftRadius].map((v) => r2(v || 0));
    if (rad.some((v) => v > 0)) o.radius = rad;
  } else if (typeof n.cornerRadius === 'number' && n.cornerRadius > 0) { const v = r2(n.cornerRadius); o.radius = [v, v, v, v]; }
  if (Array.isArray(n.effects)) {
    const fx = [];
    for (const e of n.effects) {
      if (e.visible === false) continue;
      if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') {
        const x = { type: e.type, x: r2(e.offset.x), y: r2(e.offset.y), blur: r2(e.radius), spread: r2(e.spread || 0), color: { ...col(e.color), a: r4(e.color.a == null ? 1 : e.color.a) } };
        const b = e.boundVariables && e.boundVariables.color;
        if (b && b.id) { x.var = b.id; used.add(b.id); }
        fx.push(x);
      } else fx.push({ type: e.type, radius: r2(e.radius || 0) });
    }
    if (fx.length) o.effects = fx;
  }
  if (typeof n.opacity === 'number' && n.opacity !== 1) o.opacity = r4(n.opacity);
  if (n.blendMode && n.blendMode !== 'NORMAL' && n.blendMode !== 'PASS_THROUGH') o.blend = n.blendMode;
  if (typeof n.rotation === 'number' && n.rotation !== 0) o.rot = r2(n.rotation);
  const bound = {};
  for (const [k, v] of Object.entries(n.boundVariables || {})) if (v && !Array.isArray(v) && typeof v.id === 'string') { bound[k] = v.id; used.add(v.id); }
  if (Object.keys(bound).length) o.bound = bound;
  if (typeof n.textStyleId === 'string' && n.textStyleId) o.textStyle = n.textStyleId;
  if (typeof n.effectStyleId === 'string' && n.effectStyleId) o.effectStyle = n.effectStyleId;

  if (n.type === 'TEXT') {
    o.segs = [];
    for (const s of n.getStyledTextSegments(['fontName', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'textDecoration', 'textCase', 'fills', 'textStyleId'])) {
      const fl = await paintList(s.fills);
      o.segs.push({
        chars: s.characters, font: { family: s.fontName.family, style: s.fontName.style }, size: r2(s.fontSize),
        weight: s.fontWeight || WEIGHT[String(s.fontName.style).toLowerCase().replace(/[^a-z]/g, '')] || 400,
        lh: unit(s.lineHeight), ls: unit(s.letterSpacing), deco: s.textDecoration, case: s.textCase,
        fill: fl[0] || null, style: typeof s.textStyleId === 'string' ? s.textStyleId : '',
      });
    }
    o.txt = { ah: n.textAlignHorizontal, av: n.textAlignVertical, auto: n.textAutoResize };
    if (typeof n.autoRename === 'boolean') o.txt.autoName = n.autoRename;
  }
  if (n.type === 'INSTANCE') {
    const m = await n.getMainComponentAsync();
    if (m) {
      const props = {};
      for (const [k, v] of Object.entries(n.componentProperties || {})) props[k.split('#')[0]] = v.value;
      o.inst = { main: m.name, props };
      if (m.parent && m.parent.type === 'COMPONENT_SET') o.inst.set = m.parent.name;
      if (m.remote === true) o.inst.remote = true;
    }
  }

  if (n.isMask === true) o.mask = true;
  if (parent && needsPixels(n, o) && !hasText(n)) { const k = await exportPng(n); if (k) o.raster = k; }
  if (!o.raster && (SVG_TYPES.includes(n.type) || (n.type === 'ELLIPSE' && partialArc(n)) || (parent && vecOnly(n)))) { const k = await exportSvg(n); if (k) o.svg = k; }
  if (o.fills) { const im = o.fills.find((p) => p.type === 'IMAGE' && p.hash); if (im) o.img = { hash: im.hash, scale: im.scale }; }

  if (!o.svg && !o.raster && n.type !== 'BOOLEAN_OPERATION' && Array.isArray(n.children)) {
    const kids = [];
    for (const ch of n.children) { const k = await walk(ch, n, isAL); if (k) kids.push(k); }
    if (kids.length) o.kids = kids;
  }
  return o;
};

const tree = await walk(root, null, false);
if (cut || !tree) return { v: 1, id: root.id, cut: true };
return { v: 1, id: root.id, name: root.name, w: r2(root.width), h: r2(root.height), root: tree, svgs, images, notes, used: [...used] };
};
`;

export function readScreenPayload(nodeId, { budgetMs = 8000, file: WITH_FILE = true } = {}) {
  return `${HEAD}const NL = ${notLocal.toString()};
const ID = ${JSON.stringify(String(nodeId))};
const root = await figma.getNodeByIdAsync(ID);
if (!root) throw new Error('node not found: ' + ID);
${READ_CODE}const R = await readNode(root, ${Number(budgetMs)});
if (R.cut) return done(R);
${WITH_FILE ? `${FILE_CODE}const outside = R.used.filter((id) => !known.has(id));
const notes = [...R.notes, ...fileNotes, ...(outside.length ? [NL(outside)] : [])];
return done({ v: 1, id: R.id, name: R.name, w: R.w, h: R.h, file, root: R.root, svgs: R.svgs, images: R.images, notes });` : 'return done(R);'}
`;
}

// readBatchPayload({ page, names, skip, ids, budgetMs = 90000, maxBytes = 400000, shotScale = 1 }) -> string (courier
// route, plan 10b Task 6): one call for what took a list, a read per screen and a get_screenshot per screen. Without
// ids: the page listed as listScreensPayload(page, { file: true }) does (screens, file, notes), then every listed screen
// whose name is in names (all when names is null) and whose id is not in skip, in list order; with ids: those nodes only,
// no list, no file block. Per screen: the read readScreenPayload(id, { file: false }) returns (same sum) and a PNG at
// shotScale (base64), each screen in its own try/catch. No new screen starts once budgetMs is spent or the result
// (list and file block included) passed maxBytes, but the first screen always starts (each batch makes progress).
// left = the screens not returned in order: the one whose read the budget cut (also named as `cut`, the only one that
// was tried) and the ones after it, never started. -> { v: 1, page?, screens?, file?, notes?, reads: { [id]: read },
// shots: { [id]: base64 }, errors: { [id]: msg }, left: [id], cut?: id }
export function readBatchPayload({ page = null, names = null, skip = [], ids = null, budgetMs = 90000, maxBytes = 400000, shotScale = 1 } = {}) {
  const head = ids ? `const out = { v: 1 };
const todo = ${JSON.stringify(ids.map(String))};
` : `const name = ${pageName(page)};
${LIST_CODE}${FILE_CODE}const out = { v: 1, page: pg.name, screens, file, notes: fileNotes };
const NAMES = ${JSON.stringify(names ? names.map(String) : null)}, SKIP = new Set(${JSON.stringify(skip.map(String))});
const todo = screens.filter((s) => (NAMES === null || NAMES.includes(s.name)) && !SKIP.has(s.id)).map((s) => s.id);
`;
  return `${HEAD}const T0 = Date.now();
${head}${READ_CODE}const reads = {}, shots = {}, errors = {}, left = [];
let bytes = JSON.stringify(out).length, cut;
for (let i = 0; i < todo.length; i++) {
  const id = todo[i];
  const rest = ${Number(budgetMs)} - (Date.now() - T0);
  if (i > 0 && (rest <= 0 || bytes > ${Number(maxBytes)})) { left.push(...todo.slice(i)); break; }
  try {
    const node = await figma.getNodeByIdAsync(id);
    if (!node) throw new Error('node not found: ' + id);
    const R = await readNode(node, rest);
    if (R.cut) { cut = id; left.push(...todo.slice(i)); break; }
    reads[id] = done(R);
    bytes += JSON.stringify(reads[id]).length;
    try { shots[id] = figma.base64Encode(await node.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: ${Number(shotScale)} } })); bytes += shots[id].length; } catch (e) { /* no shot: get_screenshot */ }
  } catch (e) { errors[id] = String(e && e.message || e).slice(0, 200); }
}
return cut === undefined ? { ...out, reads, shots, errors, left } : { ...out, reads, shots, errors, left, cut };
`;
}

const bad = (path, what) => new Error(`FRead${path}: ${what}`);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const num = (o, k, path) => { if (typeof o[k] !== 'number' || !Number.isFinite(o[k])) throw bad(`${path}.${k}`, 'must be a number'); };
const str = (o, k, path) => { if (typeof o[k] !== 'string') throw bad(`${path}.${k}`, 'must be a string'); };
const arr = (o, k, path) => { if (!Array.isArray(o[k])) throw bad(`${path}.${k}`, 'must be an array'); };

function checkNode(n, path, r) {
  if (!isObj(n)) throw bad(path, 'must be an object');
  for (const k of ['id', 'name', 'type']) str(n, k, path);
  for (const k of ['x', 'y', 'w', 'h']) num(n, k, path);
  if (n.svg !== undefined && !(n.svg in r.svgs)) throw bad(`${path}.svg`, `svg "${n.svg}" is not in svgs`);
  if (n.raster !== undefined && !(n.raster in r.images)) throw bad(`${path}.raster`, `raster "${n.raster}" is not in images`);
  if (n.img !== undefined && !(isObj(n.img) && n.img.hash in r.images)) throw bad(`${path}.img`, 'hash is not in images');
  if (n.layout !== undefined && !isObj(n.layout)) throw bad(`${path}.layout`, 'must be an object');
  if (n.segs !== undefined) {
    arr(n, 'segs', path);
    n.segs.forEach((s, i) => { if (!isObj(s) || typeof s.chars !== 'string' || !isObj(s.font)) throw bad(`${path}.segs[${i}]`, 'needs chars and font'); });
  }
  if (n.kids !== undefined) { arr(n, 'kids', path); n.kids.forEach((k, i) => checkNode(k, `${path}.kids[${i}]`, r)); }
}

export function checkRead(obj) {
  if (!isObj(obj)) throw bad('', 'must be an object');
  const { sum, ...rest } = obj;
  if (sum !== undefined && fnv(JSON.stringify(rest)) !== sum) throw new Error('FRead: result changed on the way (hash mismatch): send the file content verbatim');
  if (obj.v !== 1) throw bad('.v', 'must be 1');
  str(obj, 'id', '');
  if (obj.cut === true) return obj;
  for (const k of ['name']) str(obj, k, '');
  for (const k of ['w', 'h']) num(obj, k, '');
  if (obj.file === undefined && Array.isArray(obj.used)) { /* a read sent without the file block ({ file: false }) */ }
  else {
    if (!isObj(obj.file)) throw bad('.file', 'must be an object');
    for (const k of ['vars', 'textStyles', 'effectStyles']) arr(obj.file, k, '.file');
  }
  if (!isObj(obj.svgs)) throw bad('.svgs', 'must be an object');
  if (!isObj(obj.images)) throw bad('.images', 'must be an object');
  arr(obj, 'notes', '');
  checkNode(obj.root, '.root', obj);
  return obj;
}

// a read sent with { file: false } + the list result sent with { file: true } -> the read the default payload gives
// (file block, the list's file notes, the not-local note; no used, no sum). A read with a file block, or cut, is returned as is.
export function withFile(read, list) {
  if (read.cut === true || read.file !== undefined) return read;
  const { sum, used = [], ...rest } = read;
  const known = new Set(list.file.vars.map((v) => v.id));
  const outside = used.filter((id) => !known.has(id));
  const out = { ...rest, file: list.file, notes: [...rest.notes, ...(list.notes || [])] };
  if (outside.length) out.notes.push(notLocal(outside));
  return out;
}
