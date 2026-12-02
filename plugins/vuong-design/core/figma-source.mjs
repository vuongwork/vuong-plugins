// Figma read -> pipeline input (plan 10 Task 2, Figma as input). Turns one FRead (figma-read.mjs) into the same pair
// HTML capture + infer + figma-model produce: an IR screen (capture.mjs shapes) and a modelled SNode spec (infer.mjs
// shapes, root `model: 'figma'`), so inventory / normalize / tokens / coverage / components / states / ids run on it
// unchanged. Pure and deterministic: no clock, no model, kids in Figma order (z order, first = bottom).
//
// toScreen(read: FRead, { index, taken? }) -> { screen, spec, notes, absFrames }
//   screen = { id, name, W: [w, w], oneWidth: true, tree: INode, vars, svgDefs, fontsRendered, fontSubs: [], darkMode,
//              figma: { nodeIds: { [irId]: figma node id }, vars: { [variable name]: { id, collection } } } }
//     figma.vars (ruling R4): the Figma identity of each entry of vars, so the tokens built from them stay these variables.
//     id (ruling R3, screenIdOf(name, index, taken)) = classOf(name) with spaces -> '-', unless empty or in `taken` (a Set of the ids the other screens
//       use: uniqueness across screens is the caller's job), then `s<index>`.
//     INode = { id, kind: frame | text | icon | image, tag, cls, rA, rB (= rA, one width), paint, font?, runs?, icon?,
//               src? fit? pos? alt? (images), tok? }; ids 'n', 'n.0', 'n.0.1' (kids numbered after dropped nodes).
//       rA = [x, y, w, h] in screen coordinates (read x / y are relative to the parent, GROUP children included).
//     vars = { [Figma variable name]: { value, uses } } for every local variable of the file (sorted by name), value in
//       the default mode (aliases followed): COLOR 'rgb(r, g, b)' / 'rgba(r, g, b, a)', FLOAT '<n>px' (inventory reads
//       length tokens as px; opacity / weight tokens are passed through unchecked), STRING / BOOLEAN as a string;
//       uses = tok entries naming it in this screen. A variable not in the file (library) gives no token (the read's
//       notes name it).
//     svgDefs = { [svg hash]: '<symbol id="<hash>" viewBox="..." ...>inner</symbol>' } of the icons of the screen.
//     fontsRendered = { family: family } (Figma does not substitute fonts); darkMode = some collection has >= 2 modes.
//   spec = SNode tree (same ids), root also `model: 'figma'`. paint / font / runs are the INode's (same values).
//   notes = the read's notes, then this converter's: 'raster: <name>', 'detached instance: <name>', things not carried.
//   absFrames = INode ids of containers without auto layout (frames with layoutMode NONE, GROUP, GRID) that have kids:
//     their kids are placed with `abs` (Figma said so; nothing is inferred).
//
// classOf(name) -> class string: '' for a Figma default name (`Frame 12`, `Rectangle`, ... the plan's regex) once a
//   vuong-design spec id is taken off (`n(.N | .gN | .a | .b | .t)*` as the whole name or its last word:
//   `btn n.0.11.5` -> 'btn'); else
//   lower case, Vietnamese marks dropped (đ -> d), every character outside [a-z0-9_-] a separator, words joined by
//   one space ('Button / Primary' -> 'button primary', 'Nút / Chính 🔥' -> 'nut chinh', 'btn--primary' kept).
//
// figmaDecl(reads) -> { classes: { [setClass]: { name, kind, variants: { [axis]: [class] } } }, origin: 'figma' }
//   one entry per component set that has an instance in the reads (sorted keys); vd-components.json `classes` shape.
//
// screenIdOf(name, index, taken) -> the R3 screen id (toScreen's; source.mjs gives a failed screen its id with it).
// foldOverlay(RNode) -> RNode: the border overlay fold of the mapping below (exported for its tests).
//
// Mapping (Figma -> IR / spec):
//  - kind / tag / t: TEXT -> text span 'T' (no characters: an empty frame); a node with `raster` (ruling R5: mask,
//    boolean, blend, a fill blend, a solid above a gradient / image; never the root, never over text) -> image img 'I'
//    of that PNG (the read has no kids for it: baked in; paint {});
//    `svg` -> icon svg 'V'; a leaf whose only fill is an image -> image img 'I'; an instance -> tag by its set (main)
//    name: textarea; select | dropdown -> select; input | field | textfield -> input; button | btn -> button; else div;
//    everything else frame div 'F'. A LINE becomes a frame as tall as its stroke, filled with the stroke colour; a LINE
//    turned 90 / 270 deg a bar as wide as its stroke, from its start point (90 up, 270 down; no rotation note).
//    A node of 0 x 0 is dropped.
//  - cls: classOf(layer name); a TEXT named by its characters (read txt.autoName, else name = characters) has none.
//    An instance: its set class (slug of the set name, spaces -> '-': one class; main
//    component name when there is no set; the layer name is not used), then one class per variant property (parsed
//    from the main component name `A=x, B=y`; booleans / text / swap props are not variants; an instance of a component
//    outside a set has none: Figma has variant properties only in sets): `<axis>-<value>` slugs
//    (Size=L -> size-l), except state axes (State / States / Status): `is-<value>` (Disabled -> is-disabled, inventory
//    STATE; Default / Enabled / Normal / Rest / Idle / None / Base -> no class, the base state), and a boolean axis
//    named like a state word (Checked=True) -> is-checked (False -> none). An instance without main component: a
//    frame classed by its layer name, noted.
//  - figmaDecl kind: tag button -> button; input / select / textarea -> input; else a word of the set name: checkbox,
//    radio, switch (toggle), chip, tab; else other. variants = the non-state axes and their classes, sorted.
//  - sz: layoutSizing (FILL / HUG / FIXED) when read, else a text's textAutoResize (WIDTH_AND_HEIGHT -> HUG HUG, HEIGHT
//    -> FIXED HUG), else FIXED FIXED. min / max = minWidth / maxWidth.
//  - lay (auto layout only): d H | V, p [t, r, b, l], g = itemSpacing or sb: 1 (SPACE_BETWEEN, pa then 'S'), pa
//    MIN / CENTER / MAX -> S / C / E, ca MIN / CENTER / MAX / BASELINE -> S / C / E / B, wrap: true + cg. GRID is not
//    carried (no lay, kids abs, noted).
//  - abs: every kid of a container without lay, and a kid with layoutPositioning ABSOLUTE: { x, y, c, cy? } from
//    constraints (MIN L / T (cy left out), MAX R / B, STRETCH LR / TB, CENTER C, SCALE).
//  - paint: one visible SOLID fill -> bg; >= 2 SOLID fills -> one bg, composited exactly (over(): alpha over, bottom
//    first; tok bg = the top fill's variable only when that fill alone gives the colour); gradients (linear exact as a CSS angle + stop %, radial as an axis-aligned
//    ellipse) and image fills of a frame (url(images/<hash>.png), noted) -> bgImage (CSS order, top layer first);
//    radius -> ['8px' x4]; a border overlay child (foldOverlay: the topmost child, at 0, 0, the parent's size,
//    stretched, solid strokes only, parent unstroked) is not a node: its strokes are the parent's border and the spec
//    paint gets strokeOverlay: true (as figma-model gives a bordered FILL node); strokes -> border [{ w, style solid | dashed, color }] x4 from per-side weights (first
//    solid stroke); drop / inner shadows -> CSS shadow string in Figma effect order; layer blur -> filter; opacity;
//    clipsContent -> clip (frames and icons). Not carried, listed in paint.unsupported and notes: stroke align other than INSIDE,
//    a node blend mode / a mask on a node kept as a structure (text below it, R5), non-solid strokes, angular / diamond gradients, paint blend modes, background blur, rotation, CROP / TILE images.
//  - text: runs from the segments (a '\n' is { br: 1 }), font = the first segment: ff family, fs 'Npx', fw, fst
//    italic | normal, lh px number ('normal' for AUTO, % of the size), ls 'Npx' ('normal' for 0), c, td, tt, ta, ws
//    normal; a run's `s` holds what differs from it.
//  - icon: { ref: svg hash, color 'rgb(0, 0, 0)', fill, stroke (the node's first solid fill / stroke, else the first
//    colour in the svg markup, else 'none'), sw? }.
//  - images: src = 'images/<hash>.png' (relative to the source folder; Task 4 writes it), fit FILL -> cover,
//    FIT -> contain, pos '50% 50%', alt = layer name.
//  - tok: variables bound to the node (bound.* and paint var) -> bg (frame fill), color (text fill), fill / stroke
//    (icon), borderT..L (stroke, sides with a width), radius (four corners, one variable), paddingT..L, gap
//    (itemSpacing, else counterAxisSpacing), width, height, opacity, fontSize / fontFamily / fontWeight / lineHeight
//    / letterSpacing; a text style -> fontSize = the style name; an effect style -> shadow = the style name.

const DEFAULT_NAME = /^(Frame|Group|Rectangle|Ellipse|Vector|Line|Polygon|Star|Text|Image|Component|Instance|Section|Union|Subtract|Intersect|Exclude)( \d+)?$/;
const STATE_AXIS = /^(state|states|status)$/;
const BASE_STATE = new Set(['default', 'enabled', 'normal', 'rest', 'idle', 'none', 'base']);
const STATE_WORDS = new Set(['disabled', 'checked', 'selected', 'active', 'pressed', 'focus', 'focused', 'error', 'invalid',
  'loading', 'filled', 'empty', 'on', 'hover', 'current', 'open', 'expanded']);
const TRUE = new Set(['true', 'yes', 'on']), FALSE = new Set(['false', 'no', 'off']);
const PA = { MIN: 'S', CENTER: 'C', MAX: 'E' };
const CA = { MIN: 'S', CENTER: 'C', MAX: 'E', BASELINE: 'B' };
const CH = { MIN: 'L', MAX: 'R', STRETCH: 'LR', CENTER: 'C', SCALE: 'SCALE' };
const CV = { MIN: undefined, MAX: 'B', STRETCH: 'TB', CENTER: 'C', SCALE: 'SCALE' };
const TD = { UNDERLINE: 'underline', STRIKETHROUGH: 'line-through' };
const TT = { UPPER: 'uppercase', LOWER: 'lowercase', TITLE: 'capitalize' };
const TA = { LEFT: 'left', CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify' };
const FIT = { FILL: 'cover', FIT: 'contain', CROP: 'cover', TILE: 'cover' };
const SIDES = ['T', 'R', 'B', 'L'];
const BOUND = {
  paddingTop: 'paddingT', paddingRight: 'paddingR', paddingBottom: 'paddingB', paddingLeft: 'paddingL', itemSpacing: 'gap',
  width: 'width', height: 'height', opacity: 'opacity', fontSize: 'fontSize', fontFamily: 'fontFamily', fontWeight: 'fontWeight',
  lineHeight: 'lineHeight', letterSpacing: 'letterSpacing',
};
const TOK_ORDER = ['bg', 'color', 'fill', 'stroke', 'borderT', 'borderR', 'borderB', 'borderL', 'radius', 'shadow', 'fontSize',
  'fontFamily', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingT', 'paddingR', 'paddingB', 'paddingL', 'gap', 'width', 'height', 'opacity'];

const r2 = (v) => Math.round(v * 100) / 100 + 0;
const r4 = (v) => Math.round(v * 10000) / 10000 + 0;
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

// ---------------- names ----------------
const slug = (name) => {
  const words = String(name ?? '').toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/\p{M}/gu, '')
    .split(/[^a-z0-9_-]+/).filter((w) => w && !/^-+$/.test(w));
  return [...new Set(words)].join(' ');
};
// a vuong-design spec id (n, n.0.11.5, n.3.0.t, n.11.g0: segments digits, g<k> synthetic group, a / b / t pseudo and
// text children) as the whole layer name or its last word: the builder's layer name
// `<class> <id>`; like a Figma default name it is not a class
const SPEC_ID = /(^|\s)n(\.(\d+|g\d+|[abt]))*$/;
export function classOf(name) {
  const s = String(name ?? '').trim().replace(SPEC_ID, '').trim();
  return DEFAULT_NAME.test(s) ? '' : slug(s);
}
const one = (name) => slug(name).replace(/ /g, '-');

function tagOf(name) {
  const s = slug(name);
  if (/textarea/.test(s)) return 'textarea';
  if (/select|dropdown/.test(s)) return 'select';
  if (/input|field/.test(s)) return 'input';
  if (/button|\bbtn\b/.test(s)) return 'button';
  return 'div';
}
function kindOf(name) {
  const t = tagOf(name);
  if (t === 'button') return 'button';
  if (t !== 'div') return 'input';
  const s = slug(name);
  if (/checkbox|check box|\bck\b/.test(s)) return 'checkbox';
  if (/radio/.test(s)) return 'radio';
  if (/switch|toggle/.test(s)) return 'switch';
  if (/chip/.test(s)) return 'chip';
  if (/\btabs?\b/.test(s)) return 'tab';
  return 'other';
}

// variant axes of an instance: [{ axis, value, state }] in the main component name's order
function variantsOf(inst) {
  if (!inst.set) return []; // variant properties exist only in a component set: a lone component's are text / swap / boolean
  const props = inst.props || {};
  const pairs = String(inst.main || '').split(',').map((p) => p.split('=')).filter((p) => p.length === 2).map(([k, v]) => [k.trim(), v.trim()]);
  const keys = inst.set && pairs.length ? pairs.map(([k]) => k) : Object.keys(props).filter((k) => typeof props[k] === 'string');
  const out = [];
  for (const k of keys) {
    const v = k in props ? String(props[k]) : (pairs.find((p) => p[0] === k) || [])[1];
    if (v === undefined) continue;
    const axis = one(k), val = one(v);
    if (!axis) continue;
    if (STATE_AXIS.test(axis)) out.push({ axis, cls: BASE_STATE.has(val) || !val ? null : `is-${val}`, state: true });
    else if (STATE_WORDS.has(axis) && (TRUE.has(val) || FALSE.has(val))) out.push({ axis, cls: TRUE.has(val) ? `is-${axis}` : null, state: true });
    else out.push({ axis, cls: val ? `${axis}-${val}` : null, state: false });
  }
  return out;
}
const setClassOf = (inst) => one(inst.set || inst.main) || 'cmp';

// ---------------- colours / paint ----------------
const c255 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
function rgb(c, alpha = 1) {
  const a = r4((c.a == null ? 1 : c.a) * alpha);
  const s = `${c255(c.r)}, ${c255(c.g)}, ${c255(c.b)}`;
  return a >= 1 ? `rgb(${s})` : `rgba(${s}, ${a})`;
}
const hexRgb = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(h) || /^#?([0-9a-f]{3})$/i.exec(h);
  if (!m) return null;
  const x = m[1].length === 3 ? m[1].replace(/./g, '$&$&') : m[1];
  return `rgb(${parseInt(x.slice(0, 2), 16)}, ${parseInt(x.slice(2, 4), 16)}, ${parseInt(x.slice(4, 6), 16)})`;
};
const pct = (v) => `${r2(v * 100)}%`;
// solid paints composited bottom first, exactly (Porter-Duff source-over; a solid paint's alpha is its opacity):
//   a = as + ad * (1 - as),  c = (cs * as + cd * ad * (1 - as)) / a  per channel r, g, b (0..1)
function over(solids) {
  let d = { r: 0, g: 0, b: 0, a: 0 };
  for (const p of solids) {
    const as = p.opacity ?? 1, a = as + d.a * (1 - as);
    const ch = (k) => (a > 0 ? (p.color[k] * as + d[k] * d.a * (1 - as)) / a : 0);
    d = { r: ch('r'), g: ch('g'), b: ch('b'), a };
  }
  return d;
}

// node-space point of a gradient-space point (inverse of Figma's gradientTransform)
function invPt(T, u, v) {
  const [[a, b, c], [d, e, f]] = T;
  const det = a * e - b * d;
  if (!det) return null;
  return [(e * (u - c) - b * (v - f)) / det, (-d * (u - c) + a * (v - f)) / det];
}
function gradientCss(p, w, h, unsup) {
  const T = p.transform, stops = p.stops || [];
  const alpha = p.opacity ?? 1;
  if (!Array.isArray(T) || !stops.length || !(w > 0) || !(h > 0)) return null;
  if (p.type === 'GRADIENT_LINEAR') {
    const S = invPt(T, 0, 0.5), E = invPt(T, 1, 0.5);
    if (!S || !E) return null;
    const s = [S[0] * w, S[1] * h], e = [E[0] * w, E[1] * h], dx = e[0] - s[0], dy = e[1] - s[1];
    let ang = (Math.atan2(dx, -dy) * 180) / Math.PI;
    if (ang < 0) ang += 360;
    const th = (ang * Math.PI) / 180, ux = Math.sin(th), uy = -Math.cos(th);
    const L = Math.abs(w * ux) + Math.abs(h * uy);
    const x0 = w / 2 - (ux * L) / 2, y0 = h / 2 - (uy * L) / 2;
    const at = (t) => ((s[0] + t * dx - x0) * ux + (s[1] + t * dy - y0) * uy) / L;
    if (stops.some((st) => at(st.pos) < -0.0001 || at(st.pos) > 1.0001)) unsup.push({ prop: 'gradient', value: 'stops outside the CSS gradient line' });
    return `linear-gradient(${r2(ang)}deg, ${stops.map((st) => `${rgb(st.color, alpha)} ${pct(at(st.pos))}`).join(', ')})`;
  }
  if (p.type === 'GRADIENT_RADIAL') {
    const C = invPt(T, 0.5, 0.5), X = invPt(T, 1, 0.5), Y = invPt(T, 0.5, 1);
    if (!C || !X || !Y) return null;
    let vx = [(X[0] - C[0]) * w, (X[1] - C[1]) * h], vy = [(Y[0] - C[0]) * w, (Y[1] - C[1]) * h];
    if (Math.abs(vx[0]) < Math.abs(vx[1])) [vx, vy] = [vy, vx]; // a quarter turn: same ellipse, axes swapped
    if (Math.abs(vx[1]) > 0.5 || Math.abs(vy[0]) > 0.5) unsup.push({ prop: 'gradient', value: 'rotated radial gradient (drawn axis-aligned)' });
    const rx = Math.hypot(...vx), ry = Math.hypot(...vy);
    return `radial-gradient(ellipse ${r2(rx)}px ${r2(ry)}px at ${pct(C[0])} ${pct(C[1])}, ${stops.map((st) => `${rgb(st.color, alpha)} ${pct(st.pos)}`).join(', ')})`;
  }
  return null;
}

// ---------------- svg ----------------
function symbolOf(hash, svg, w, h) {
  const m = /^\s*<svg\b([^>]*)>([\s\S]*)<\/svg>\s*$/.exec(String(svg || ''));
  if (!m) return null;
  const attrs = [...m[1].matchAll(/([\w:-]+)\s*=\s*"([^"]*)"/g)];
  const vb = (attrs.find((a) => a[1] === 'viewBox') || [])[2] || `0 0 ${r2(w)} ${r2(h)}`;
  const rest = attrs.filter((a) => !['width', 'height', 'viewBox', 'xmlns', 'xmlns:xlink', 'id'].includes(a[1])).map((a) => ` ${a[1]}="${a[2]}"`).join('');
  return `<symbol id="${hash}" viewBox="${vb}"${rest}>${m[2]}</symbol>`;
}
const firstSvgColour = (svg, attr) => {
  for (const m of String(svg || '').matchAll(new RegExp(`\\s${attr}="(#[0-9a-fA-F]{3,6})"`, 'g'))) { const c = hexRgb(m[1]); if (c) return c; }
  return null;
};

// ---------------- layers that are not layers ----------------
// a text layer named by its characters (Figma autoRename; an instance keeps its main component's text as the name)
function textNamed(n) {
  if (n.type !== 'TEXT') return false;
  const auto = n.txt && n.txt.autoName;
  return auto === true || (auto === undefined && n.name === (n.segs || []).map((s) => s.chars).join(''));
}
// a border overlay: the topmost child, a FRAME / RECTANGLE at 0, 0 of the parent's size, stretched both ways (absolute
// in an auto-layout parent), solid strokes only (no fill, effect, kids, opacity, blend, rotation; the parent's radius),
// over a parent without strokes. The builder draws a per-side border so (strokeOverlay); a designer's own is the same.
// -> the parent with the overlay's strokes (sw, sa, dash, stroke-weight bindings) and without that child (the caller marks
// the spec strokeOverlay)
const near = (a, b) => Math.abs((a || 0) - (b || 0)) < 0.5;
export function foldOverlay(n) {
  const kids = n.kids || [];
  const c = kids[kids.length - 1];
  if (!c || n.type === 'TEXT' || (n.strokes || []).length) return n;
  const al = n.layout && (n.layout.mode === 'HORIZONTAL' || n.layout.mode === 'VERTICAL');
  const ok = (c.type === 'FRAME' || c.type === 'RECTANGLE') && !(c.kids && c.kids.length) && !(c.fills || []).length
    && !(c.effects || []).length && (c.strokes || []).length && c.strokes.every((p) => p.type === 'SOLID')
    && c.opacity === undefined && !c.blend && !c.rot && !c.svg && !c.raster && !c.img
    && near(c.x, 0) && near(c.y, 0) && near(c.w, n.w) && near(c.h, n.h)
    && c.cons && c.cons.h === 'STRETCH' && c.cons.v === 'STRETCH' && (!al || (c.layout && c.layout.pos === 'ABSOLUTE'))
    && JSON.stringify(c.radius || null) === JSON.stringify(n.radius || null);
  if (!ok) return n;
  const out = { ...n, strokes: c.strokes, kids: kids.slice(0, -1) };
  for (const k of ['sw', 'sa', 'dash']) if (c[k] !== undefined) out[k] = c[k]; else delete out[k];
  // stroke paint variables ride in strokes[].var; the stroke-weight bindings move with them
  const wb = Object.entries(c.bound || {}).filter(([k]) => /^stroke(Top|Right|Bottom|Left)?Weight$/.test(k));
  if (wb.length) out.bound = { ...(n.bound || {}), ...Object.fromEntries(wb) };
  return out;
}

// ---------------- conversion ----------------
export function toScreen(read, { index = 0, taken } = {}) {
  if (!isObj(read) || read.cut === true || !isObj(read.root)) throw new Error(`figma-source: read ${read && read.id} has no tree (cut: read it again)`);
  const file = read.file || {};
  const varById = new Map((file.vars || []).map((v) => [v.id, v]));
  const styleName = (list, id) => ((list || []).find((s) => s.id === id) || {}).name;
  const notes = [...(read.notes || [])];
  const note = (s) => { if (!notes.includes(s)) notes.push(s); };
  const svgDefs = {}, nodeIds = {}, absFrames = [], fonts = new Set();

  const varName = (id) => (id && varById.has(id) ? varById.get(id).name : undefined);

  const conv = (n0, id, ox, oy, parentLay) => {
    const n = foldOverlay(n0);
    const lay0 = n.layout || {};
    const name = n.name;
    // a LINE turned a quarter (90 / 270 deg: exact) is a vertical bar from its start point; Figma's rotation is
    // counter-clockwise, so 90 runs up from (x, y) and -90 / 270 down
    const quarter = n.type === 'LINE' && n.h < 0.01 && typeof n.rot === 'number' && Math.abs((((n.rot % 180) + 180) % 180) - 90) < 0.01;
    const nx = n.x, ny = quarter && Math.sin((n.rot * Math.PI) / 180) > 0 ? n.y - n.w : n.y;
    const x = ox + nx, y = oy + ny;
    let w = quarter ? 0 : n.w, h = quarter ? n.w : n.h;
    const fills = n.fills || [], strokes = n.strokes || [];
    const solidFill = fills.find((p) => p.type === 'SOLID');
    const solids = fills.filter((p) => p.type === 'SOLID');
    const solidStroke = strokes.find((p) => p.type === 'SOLID');
    const sw = n.sw || [1, 1, 1, 1];
    const paint = {}, unsup = [];
    const tok = {};
    const bind = (prop, vid) => { const nm = varName(vid); if (nm && tok[prop] === undefined) tok[prop] = nm; };
    const ir = { id, kind: 'frame', tag: 'div', cls: textNamed(n) ? '' : classOf(name) };
    const sn = { id, t: 'F' };
    let walkKids = true;

    // kind / tag / class
    if (n.type === 'INSTANCE') {
      if (isObj(n.inst)) {
        ir.tag = tagOf(n.inst.set || n.inst.main);
        ir.cls = [setClassOf(n.inst), ...variantsOf(n.inst).map((v) => v.cls).filter(Boolean)].join(' ');
      } else note(`detached instance: ${name}`);
    }
    const onlyImage = fills.length === 1 && fills[0].type === 'IMAGE' && n.img && !(n.kids && n.kids.length);
    const isText = n.type === 'TEXT' && (n.segs || []).some((s) => s.chars);
    if (n.raster) {
      Object.assign(ir, { kind: 'image', tag: 'img', src: `images/${n.raster}.png`, fit: 'fill', pos: '50% 50%', alt: name });
      sn.t = 'I';
      walkKids = false;
      note(`raster: ${name}`);
    } else if (n.svg) {
      ir.kind = 'icon'; ir.tag = 'svg'; sn.t = 'V'; walkKids = false;
    } else if (onlyImage) {
      const fit = FIT[n.img.scale] || 'cover';
      if (n.img.scale === 'CROP' || n.img.scale === 'TILE') { unsup.push({ prop: 'image fit/position', value: `figma scaleMode ${n.img.scale}` }); note(`image ${n.img.scale}: ${name}`); }
      Object.assign(ir, { kind: 'image', tag: 'img', src: `images/${n.img.hash}.png`, fit, pos: '50% 50%', alt: name });
      sn.t = 'I';
    } else if (isText) {
      ir.kind = 'text'; ir.tag = 'span'; sn.t = 'T';
    }
    if (n.type === 'LINE' && h < 0.01 && solidStroke) h = sw[0] || 1;
    if (quarter && solidStroke) w = sw[0] || 1;

    // geometry
    ir.rA = [r2(x), r2(y), r2(w), r2(h)];
    ir.rB = [...ir.rA];
    sn.w = w; sn.h = h;
    const auto = n.txt && n.txt.auto;
    const sz0 = n.type === 'TEXT' && auto === 'WIDTH_AND_HEIGHT' ? ['HUG', 'HUG'] : n.type === 'TEXT' && auto === 'HEIGHT' ? ['FIXED', 'HUG'] : ['FIXED', 'FIXED'];
    sn.sz = [lay0.sh || sz0[0], lay0.sv || sz0[1]];
    const isAL = sn.t === 'F' && (lay0.mode === 'HORIZONTAL' || lay0.mode === 'VERTICAL');
    if (isAL) {
      const l = { d: lay0.mode === 'HORIZONTAL' ? 'H' : 'V', p: (lay0.p || [0, 0, 0, 0]).map(r2) };
      if (lay0.pa === 'SPACE_BETWEEN') { l.sb = 1; l.pa = 'S'; } else { l.g = r2(lay0.gap || 0); l.pa = PA[lay0.pa] || 'S'; }
      l.ca = CA[lay0.ca] || 'S';
      if (lay0.wrap) { l.wrap = true; l.cg = r2(lay0.cgap || 0); }
      sn.lay = l;
    } else if (lay0.mode === 'GRID') note(`grid layout not carried (kids placed absolutely): ${name}`);
    if (typeof lay0.minW === 'number') sn.min = lay0.minW;
    if (typeof lay0.maxW === 'number') sn.max = lay0.maxW;
    if (parentLay !== undefined && (!parentLay || lay0.pos === 'ABSOLUTE')) {
      const cons = n.cons || {};
      const abs = { x: r2(nx), y: r2(ny), c: CH[cons.h] || 'L' };
      const cy = CV[cons.v];
      if (cy) abs.cy = cy;
      sn.abs = abs;
    }

    // paint
    const raster = sn.t === 'I' && !!n.raster;
    if (!raster && sn.t !== 'T') {
      if (n.type === 'LINE' && solidStroke && n.h < 0.01) paint.bg = rgb(solidStroke.color, solidStroke.opacity ?? 1);
      else if (sn.t === 'F') {
        const layers = [];
        fills.forEach((p, i) => {
          if (p.blend) { unsup.push({ prop: 'fill blend', value: p.blend }); note(`fill blend mode not carried: ${name}`); }
          if (p.type === 'SOLID') {
            paint.bg = solids.length >= 2 ? rgb(over(solids)) : rgb(p.color, p.opacity ?? 1);
            if (fills.slice(0, i).some((q) => q.type !== 'SOLID')) note(`solid fill above other fills drawn at the bottom: ${name}`);
          } else if (p.type === 'IMAGE') {
            if (p.hash) { layers.unshift(`url(images/${p.hash}.png)`); note(`image fill on a frame not carried: ${name}`); }
          } else {
            const g = gradientCss(p, w, h, unsup);
            if (g) layers.unshift(g); else { unsup.push({ prop: 'gradient', value: p.type }); note(`${p.type} not carried: ${name}`); }
          }
        });
        if (layers.length) paint.bgImage = layers.join(', ');
      }
      if (n.type !== 'LINE' && sn.t !== 'V' && strokes.length) {
        if (solidStroke) {
          const style = Array.isArray(n.dash) && n.dash.length ? 'dashed' : 'solid', color = rgb(solidStroke.color, solidStroke.opacity ?? 1);
          paint.border = sw.map((v) => ({ w: v, style, color }));
          if (n.sa && n.sa !== 'INSIDE') { unsup.push({ prop: 'stroke align', value: n.sa }); note(`stroke align ${n.sa} drawn inside: ${name}`); }
        } else { unsup.push({ prop: 'stroke', value: strokes[0].type }); note(`${strokes[0].type} stroke not carried: ${name}`); }
      }
      if (Array.isArray(n.radius) && n.radius.some((v) => v > 0)) paint.radius = n.radius.map((v) => `${v}px`);
    }
    if (!raster) {
      const sh = [];
      for (const e of n.effects || []) {
        if (e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') sh.push(`${rgb(e.color)} ${e.x}px ${e.y}px ${e.blur}px ${e.spread}px${e.type === 'INNER_SHADOW' ? ' inset' : ''}`);
        else if (e.type === 'LAYER_BLUR') paint.filter = `blur(${e.radius}px)`;
        else { unsup.push({ prop: 'effect', value: e.type }); note(`${e.type} not carried: ${name}`); }
      }
      if (sh.length && sn.t !== 'T') paint.shadow = sh.join(', ');
      else if (sh.length) { unsup.push({ prop: 'text-shadow', value: sh.join(', ') }); note(`text shadow not carried: ${name}`); }
    }
    if (typeof n.opacity === 'number' && n.opacity !== 1 && !raster) paint.opacity = n.opacity;
    if (lay0.clip && (sn.t === 'F' || sn.t === 'V')) paint.clip = true;
    if (!raster && n.blend) { unsup.push({ prop: 'blend', value: n.blend }); note(`blend mode ${n.blend} not carried: ${name}`); }
    if (!raster && n.mask) { unsup.push({ prop: 'mask', value: 'isMask' }); note(`mask not carried: ${name}`); }
    if (n.rot && !quarter) { unsup.push({ prop: 'rotation', value: `${n.rot}deg` }); note(`rotation not carried: ${name}`); }
    if (unsup.length) paint.unsupported = unsup;

    // icon
    if (sn.t === 'V') {
      const svg = (read.svgs || {})[n.svg];
      const def = symbolOf(n.svg, svg, w, h);
      if (def) svgDefs[n.svg] = def; else note(`svg not readable: ${name}`);
      const fill = solidFill ? rgb(solidFill.color, solidFill.opacity ?? 1) : firstSvgColour(svg, 'fill') || 'none';
      const stroke = solidStroke ? rgb(solidStroke.color, solidStroke.opacity ?? 1) : firstSvgColour(svg, 'stroke') || 'none';
      ir.icon = { ref: n.svg, color: 'rgb(0, 0, 0)', fill, stroke };
      if (stroke !== 'none') {
        const m = /\sstroke-width="([\d.]+)"/.exec(String(svg || ''));
        ir.icon.sw = `${solidStroke ? sw[0] : m ? +m[1] : 1}px`;
      }
    }

    // text
    if (sn.t === 'T') {
      const segs = n.segs;
      const fontOf = (s) => {
        const size = s.size;
        const lh = !s.lh || s.lh.unit === 'AUTO' ? 'normal' : s.lh.unit === 'PERCENT' ? r2((s.lh.value / 100) * size) : r2(s.lh.value);
        const lsv = !s.ls || s.ls.unit === 'AUTO' ? 0 : s.ls.unit === 'PERCENT' ? r2((s.ls.value / 100) * size) : r2(s.ls.value);
        const c = s.fill && s.fill.type === 'SOLID' ? rgb(s.fill.color, s.fill.opacity ?? 1) : 'rgb(0, 0, 0)';
        if (s.fill && s.fill.type !== 'SOLID' && !unsup.some((u) => u.prop === 'text fill' && u.value === s.fill.type)) { unsup.push({ prop: 'text fill', value: s.fill.type }); note(`text fill ${s.fill.type} drawn black: ${name}`); }
        if (s.case === 'SMALL_CAPS' || s.case === 'SMALL_CAPS_FORCED') { unsup.push({ prop: 'font-variant-caps', value: s.case }); note(`small caps not carried: ${name}`); }
        fonts.add(s.font.family);
        return {
          ff: s.font.family, fs: `${r2(size)}px`, fw: String(s.weight || 400), fst: /italic|oblique/i.test(s.font.style) ? 'italic' : 'normal',
          lh, ls: lsv ? `${lsv}px` : 'normal', c, td: TD[s.deco] || 'none', tt: TT[s.case] || 'none',
        };
      };
      const base = fontOf(segs[0]);
      const font = { ...base, ta: TA[n.txt && n.txt.ah] || 'left', ws: 'normal' };
      const runs = [];
      for (const s of segs) {
        const f = fontOf(s), d = {};
        for (const k of ['ff', 'fs', 'fw', 'fst', 'lh', 'ls', 'c', 'td', 'tt']) if (f[k] !== base[k]) d[k] = f[k];
        String(s.chars).split('\n').forEach((t, i) => {
          if (i > 0) runs.push({ br: 1 });
          if (t) runs.push(Object.keys(d).length ? { t, s: { ...d } } : { t });
        });
      }
      ir.font = font; ir.runs = runs;
      if (unsup.length) paint.unsupported = unsup;
    }

    // tokens
    const b = n.bound || {};
    // composited solids: the top fill's variable only when that fill alone gives the colour
    const top = solids[solids.length - 1];
    const bgSolid = solids.length >= 2 ? (top && paint.bg === rgb(top.color, top.opacity ?? 1) ? top : null) : solidFill;
    const fillVar = (bgSolid && bgSolid.var) || (solids.length >= 2 ? undefined : b.fills);
    const strokeVar = (solidStroke && solidStroke.var) || b.strokes;
    if (sn.t === 'F') bind('bg', fillVar);
    if (sn.t === 'V') { bind('fill', fillVar); bind('stroke', strokeVar); }
    if (sn.t === 'T') {
      const f0 = n.segs[0].fill;
      bind('color', (f0 && f0.var) || b.fills);
    }
    if ((sn.t === 'F' || sn.t === 'I') && paint.border) SIDES.forEach((s, i) => { if (sw[i] > 0) bind(`border${s}`, strokeVar); });
    const rv = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'].map((k) => b[k]);
    if (paint.radius) { if (rv[0] && rv.every((v) => v === rv[0])) bind('radius', rv[0]); else if (b.cornerRadius) bind('radius', b.cornerRadius); }
    for (const [k, prop] of Object.entries(BOUND)) if (b[k]) bind(prop, b[k]);
    if (b.counterAxisSpacing) bind('gap', b.counterAxisSpacing);
    if (sn.t === 'T') {
      const styles = [...new Set(n.segs.map((s) => s.style || ''))];
      const ts = n.textStyle || (styles.length === 1 ? styles[0] : '');
      const nm = ts && styleName(file.textStyles, ts);
      if (nm && tok.fontSize === undefined) tok.fontSize = nm;
    }
    if (n.effectStyle && paint.shadow) { const nm = styleName(file.effectStyles, n.effectStyle); if (nm) tok.shadow = nm; }
    const tk = {};
    for (const k of TOK_ORDER) if (tok[k] !== undefined) tk[k] = tok[k];
    if (Object.keys(tk).length) ir.tok = tk;

    // the spec gets its own copies: later steps edit the spec, never the IR
    const copy = (o) => JSON.parse(JSON.stringify(o));
    if (Object.keys(paint).length) sn.paint = copy(paint);
    if (n !== n0 && paint.border) sn.paint.strokeOverlay = true;
    for (const k of ['font', 'runs', 'icon']) if (ir[k]) sn[k] = copy(ir[k]);
    if (sn.t === 'I') { sn.src = ir.src; sn.fit = ir.fit; sn.pos = ir.pos; }
    nodeIds[id] = n.id;

    // kids
    const kids = walkKids ? (n.kids || []).filter((k) => !(k.w < 0.01 && k.h < 0.01)) : [];
    if (kids.length) {
      if (!sn.lay) absFrames.push(id);
      const pl = sn.lay ? true : false;
      ir.kids = []; sn.kids = [];
      kids.forEach((k, i) => { const [a, s] = conv(k, `${id}.${i}`, x, y, pl); ir.kids.push(a); sn.kids.push(s); });
    }
    // INode key order as capture's mergeNode: id kind tag cls rA rB paint, then the rest
    const { id: _id, kind, tag, cls, rA, rB, ...rest } = ir;
    return [{ id, kind, tag, cls, rA, rB, paint, ...rest }, sn];
  };

  const [tree, spec] = conv(read.root, 'n', -read.root.x, -read.root.y, undefined);
  spec.model = 'figma';

  // variables: all local ones, value in the default mode, uses in this screen
  const uses = Object.create(null);
  const count = (n) => { for (const v of Object.values(n.tok || {})) uses[v] = (uses[v] || 0) + 1; (n.kids || []).forEach(count); };
  count(tree);
  const valueOf = (v) => {
    let val = v.value;
    for (let i = 0; i < 10 && isObj(val) && val.alias; i++) { const t = varById.get(val.alias); val = t ? t.value : null; }
    if (isObj(val) && 'r' in val) return rgb(val);
    if (val === null || val === undefined || isObj(val)) return '';
    if (v.type === 'FLOAT') return `${r4(val)}px`;
    return String(val);
  };
  const vars = {}, varMeta = {};
  for (const v of [...(file.vars || [])].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) || (a.id < b.id ? -1 : 1))) {
    if (Object.hasOwn(vars, v.name)) { note(`variable name used twice, first kept: ${v.name}`); continue; }
    vars[v.name] = { value: valueOf(v), uses: uses[v.name] || 0 };
    varMeta[v.name] = { id: v.id, collection: v.collection || '' };
  }
  // style names on tok (text / effect styles) are not variables: they have no entry in vars

  const id = screenIdOf(read.name, index, taken);
  const fontsRendered = {};
  for (const f of [...fonts].sort()) fontsRendered[f] = f;
  const screen = {
    id, name: read.name, W: [read.w, read.w], oneWidth: true, tree, vars, svgDefs, fontsRendered, fontSubs: [],
    darkMode: (file.collections || []).some((c) => Array.isArray(c.modes) && c.modes.length >= 2),
    figma: { nodeIds, vars: varMeta },
  };
  return { screen, spec, notes, absFrames };
}

// ruling R3: the screen id of a frame name; source.mjs (a failed screen) and pipeline-figma use this rule only
export function screenIdOf(name, index, taken) {
  const base = one(classOf(name));
  return base && !(taken && taken.has(base)) ? base : `s${index}`;
}

export function figmaDecl(reads) {
  const acc = Object.create(null);
  const walk = (n) => {
    if (n.type === 'INSTANCE' && isObj(n.inst) && n.inst.set) {
      const c = setClassOf(n.inst);
      const e = acc[c] ||= { name: n.inst.set, kind: kindOf(n.inst.set), variants: {} };
      for (const v of variantsOf(n.inst)) if (!v.state && v.cls) (e.variants[v.axis] ||= new Set()).add(v.cls);
    }
    (n.kids || []).forEach(walk);
  };
  for (const r of reads || []) if (r && isObj(r.root)) walk(r.root);
  const classes = {};
  for (const c of Object.keys(acc).sort()) {
    const e = acc[c], variants = {};
    for (const a of Object.keys(e.variants).sort()) variants[a] = [...e.variants[a]].sort();
    classes[c] = { name: e.name, kind: e.kind, variants };
  }
  return { classes, origin: 'figma' };
}
