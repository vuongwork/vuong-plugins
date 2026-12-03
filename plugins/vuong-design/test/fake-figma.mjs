// Fake Figma Plugin API for the builder runtime tests (plan 3 Task 5). It implements only what core/figma-runtime.js
// uses. Boxes are the assigned x / y / width / height relative to the parent (no auto layout computation), so geometry
// is not asserted here: real Figma checks it (Task 8). It throws where real Figma rejects a call and the builder could
// get it wrong:
//  - layoutSizingHorizontal / Vertical 'FILL' when the parent is not auto layout (a new node sits on the page, so
//    also before appendChild); 'HUG' on a node that is neither an auto-layout frame nor text;
//  - layoutPositioning 'ABSOLUTE' when the parent is not auto layout;
//  - fontName / setRangeFontName with a font not loaded, characters while a font of the node is not loaded;
//  - a SOLID paint whose color has a key other than r, g, b (e.g. `a`) or a channel outside 0..1, opacity outside 0..1;
//  - loadFontAsync of a font that listAvailableFontsAsync does not list; setTextStyleIdAsync / setEffectStyleIdAsync
//    with an unknown id; any use of a removed node; figma.notify (throws inside use_figma);
//  - a shared plugin data namespace that is not at least 3 alphanumeric characters (e.g. 'vd').
// Real-Figma behaviours mimicked (text styles measured on Figma Desktop 2026-11-24): setTextStyleIdAsync /
// setRangeTextStyleIdAsync also set the characters' textDecoration and textCase to the style's; textDecoration / textCase
// (node or range) set to a value other than the characters' style's detaches that style (textStyleId '').
// textStyles entries are names or { name, textDecoration, textCase }. Created nodes start on the current page; createFrame starts white and clipping;
// resize() on an auto-layout frame sets its layoutSizing to FIXED; fills / strokes getters return frozen copies.
// makeFakeFigma({ fonts, variables, textStyles, effectStyles, throwIf, ignore, idPrefix, idStart }) -> figma, plus figma._log (ops in call order:
// ['append', parentId, childId, child width, child height], ['constraints', id], ['layoutPositioning', id, value],
// ['pos', id] for x / y / relativeTransform), figma._loads (font key -> n).
// fonts: ['Family|Style', ...]; variables: names; textStyles / effectStyles: names; throwIf(op, node) -> true makes
// that call throw (op: 'resize'), to test error isolation.
// Variables and styles (plan 3 Task 6): figma.variables.createVariableCollection / createVariable / getLocalVariablesAsync /
// getLocalVariableCollectionsAsync, figma.createTextStyle / createEffectStyle. It throws where real Figma rejects:
// createVariable with an unknown type, a non-collection or a duplicate name in the collection; setValueForMode with an
// unknown mode, a colour channel outside 0..1, a non-number FLOAT, an alias to a missing variable or of another type;
// scopes outside VariableScope or of the wrong type; a text style font that is not loaded, a non-positive size, a line
// height / letter spacing without a valid unit; an effect colour with a channel outside 0..1 or without `a`, an unknown type.
// figma._collections lists the created collections.
// dynamicPage: instance.mainComponent throws (documentAccess dynamic-page, the bridge plugin); getMainComponentAsync works.
// ignore: property names silently ignored by the setter on created frames / texts / svg frames (readback diff test).
// Screenshots (T8, figma.mjs shots): figma.getNodeByIdAsync, node.clone() (inserted after the node in its parent),
// node.rescale(s), page.remove() (throws on the current page or the last page).

export const DEFAULT_FONTS = ['Inter|Regular', 'Inter|Medium', 'Inter|Semi Bold', 'Inter|Bold',
  ...['Regular', 'Medium', 'SemiBold', 'Bold', 'ExtraBold', 'Italic'].map((s) => 'Be Vietnam Pro|' + s)];

const NUM_FIELDS = new Set(['width', 'height', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing',
  'counterAxisSpacing', 'topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius', 'strokeWeight',
  'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight', 'opacity', 'fontSize', 'minWidth', 'maxWidth']);
const TEXT_FIELDS = new Set(['fontSize', 'fontFamily', 'fontStyle', 'fontWeight', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'paragraphIndent']);
const SIDES = ['strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight'];
const CORNERS = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'];
const fk = (f) => f.family + '|' + f.style;

function checkPaints(ps) {
  if (!Array.isArray(ps)) throw new Error('paints must be an array');
  for (const p of ps) {
    if (p.type === 'SOLID') {
      const ks = Object.keys(p.color || {});
      if (ks.some((k) => !['r', 'g', 'b'].includes(k)) || ks.length !== 3) throw new Error('Invalid SOLID color: keys ' + ks.join(','));
      for (const k of ks) if (!(p.color[k] >= 0 && p.color[k] <= 1)) throw new Error('Color channel out of range: ' + k + '=' + p.color[k]);
    } else if (/^GRADIENT_/.test(p.type)) {
      if (!Array.isArray(p.gradientTransform) || !Array.isArray(p.gradientStops)) throw new Error('bad gradient');
      for (const s of p.gradientStops) for (const k of ['r', 'g', 'b', 'a']) if (!(s.color[k] >= 0 && s.color[k] <= 1)) throw new Error('bad stop');
    } else if (p.type === 'IMAGE') { if (!p.imageHash) throw new Error('image without hash'); } else throw new Error('paint type ' + p.type);
    if (p.opacity !== undefined && !(p.opacity >= 0 && p.opacity <= 1)) throw new Error('paint opacity out of range');
  }
  return Object.freeze(ps.map((p) => Object.freeze({ ...p })));
}

export function makeFakeFigma({ fonts = DEFAULT_FONTS, variables = [], textStyles = [], effectStyles = [], throwIf = () => false, ignore = [], idPrefix = '1', idStart = 0, dynamicPage = false, dropSizeOnDefaultRef = false } = {}) {
  let seq = idStart;
  const nid = () => idPrefix + ':' + ++seq;
  const MIXED = Symbol('mixed');
  const log = [], loads = {}, loaded = new Set(), IMGS = new Map();
  const avail = new Set(fonts);
  const VARS = variables.map((name, i) => ({ id: 'VariableID:' + i, name }));
  const styles = (names, p) => names.map((x, i) => (typeof x === 'string' ? { id: `S:${p}${i},`, name: x } : { id: `S:${p}${i},`, ...x }));
  const TS = styles(textStyles, 't'), ES = styles(effectStyles, 'e');
  const alias = (v) => ({ type: 'VARIABLE_ALIAS', id: v.id });

  // ---- variables and styles ----
  const COLLS = [];
  const COLOR_SCOPES = ['ALL_SCOPES', 'ALL_FILLS', 'FRAME_FILL', 'SHAPE_FILL', 'TEXT_FILL', 'STROKE_COLOR', 'EFFECT_COLOR'];
  const FLOAT_SCOPES = ['ALL_SCOPES', 'TEXT_CONTENT', 'CORNER_RADIUS', 'WIDTH_HEIGHT', 'GAP', 'STROKE_FLOAT', 'EFFECT_FLOAT', 'OPACITY', 'FONT_WEIGHT',
    'FONT_SIZE', 'LINE_HEIGHT', 'LETTER_SPACING', 'PARAGRAPH_SPACING', 'PARAGRAPH_INDENT'];
  const chan = (c, ks, what) => { for (const k of ks) if (!(typeof c[k] === 'number' && c[k] >= 0 && c[k] <= 1)) throw new Error(what + ' channel ' + k + ' must be a number in 0..1, got ' + c[k]); };
  const unitVal = (v, units, what) => {
    if (!v || !units.includes(v.unit)) throw new Error(what + ': bad unit ' + (v && v.unit));
    if (v.unit !== 'AUTO' && !Number.isFinite(v.value)) throw new Error(what + ': value must be a number');
    return Object.freeze({ ...v });
  };
  class Variable {
    constructor(name, coll, type, id) {
      this.id = id; this.name = name; this.variableCollectionId = coll.id; this.resolvedType = type;
      this.description = ''; this._scopes = ['ALL_SCOPES']; this.valuesByMode = {};
    }
    get scopes() { return [...this._scopes]; }
    set scopes(v) {
      if (!Array.isArray(v)) throw new Error('scopes must be an array');
      const ok = this.resolvedType === 'COLOR' ? COLOR_SCOPES : FLOAT_SCOPES;
      for (const s of v) if (!ok.includes(s)) throw new Error('Scope ' + s + ' is not valid for ' + this.resolvedType);
      this._scopes = [...v];
    }
    setValueForMode(modeId, value) {
      const c = COLLS.find((x) => x.id === this.variableCollectionId);
      if (!c || !c.modes.some((m) => m.modeId === modeId)) throw new Error('setValueForMode: unknown mode ' + modeId);
      if (value && value.type === 'VARIABLE_ALIAS') {
        const t = VARS.find((x) => x.id === value.id);
        if (!t) throw new Error('setValueForMode: alias to a missing variable ' + value.id);
        if (t.resolvedType !== this.resolvedType) throw new Error('setValueForMode: alias of another type');
        if (t === this) throw new Error('setValueForMode: alias to itself');
      } else if (this.resolvedType === 'COLOR') {
        if (!value || typeof value !== 'object') throw new Error('COLOR value must be an object');
        const ks = Object.keys(value);
        if (ks.some((k) => !['r', 'g', 'b', 'a'].includes(k)) || !['r', 'g', 'b'].every((k) => ks.includes(k))) throw new Error('Invalid COLOR value: keys ' + ks.join(','));
        chan(value, ks, 'COLOR');
      } else if (this.resolvedType === 'FLOAT') {
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('FLOAT value must be a finite number');
      }
      this.valuesByMode = { ...this.valuesByMode, [modeId]: value && typeof value === 'object' ? { ...value } : value };
    }
  }
  class TextStyle {
    constructor() {
      this.id = `S:t${TS.length + 1000},`; this.type = 'TEXT'; this.name = 'Style'; this.description = ''; this._fn = { family: 'Inter', style: 'Regular' };
      this._fs = 12; this._lh = { unit: 'AUTO' }; this._ls = { unit: 'PERCENT', value: 0 }; this._tc = 'ORIGINAL'; this._td = 'NONE';
    }
    get fontName() { return this._fn; }
    set fontName(f) { if (!f || !loaded.has(fk(f))) throw new Error('Font "' + (f && fk(f)) + '" is not loaded: call figma.loadFontAsync first'); this._fn = { ...f }; }
    get fontSize() { return this._fs; }
    set fontSize(v) { if (!(typeof v === 'number' && v > 0)) throw new Error('fontSize must be > 0'); this._fs = v; }
    get lineHeight() { return this._lh; }
    set lineHeight(v) { this._lh = unitVal(v, ['PIXELS', 'PERCENT', 'AUTO'], 'lineHeight'); }
    get letterSpacing() { return this._ls; }
    set letterSpacing(v) { this._ls = unitVal(v, ['PIXELS', 'PERCENT'], 'letterSpacing'); }
    get textCase() { return this._tc; }
    set textCase(v) { if (!['ORIGINAL', 'UPPER', 'LOWER', 'TITLE', 'SMALL_CAPS', 'SMALL_CAPS_FORCED'].includes(v)) throw new Error('bad textCase ' + v); this._tc = v; }
    get textDecoration() { return this._td; }
    set textDecoration(v) { if (!['NONE', 'UNDERLINE', 'STRIKETHROUGH'].includes(v)) throw new Error('bad textDecoration ' + v); this._td = v; }
  }
  class EffectStyle {
    constructor() { this.id = `S:e${ES.length + 1000},`; this.type = 'EFFECT'; this.name = 'Style'; this.description = ''; this._fx = []; }
    get effects() { return this._fx; }
    set effects(v) {
      if (!Array.isArray(v)) throw new Error('effects must be an array');
      for (const e of v) {
        if (!['DROP_SHADOW', 'INNER_SHADOW'].includes(e.type)) throw new Error('bad effect type ' + e.type);
        if (!e.color || Object.keys(e.color).sort().join() !== 'a,b,g,r') throw new Error('effect colour needs r, g, b, a');
        chan(e.color, ['r', 'g', 'b', 'a'], 'effect colour');
        if (!e.offset || !Number.isFinite(e.offset.x) || !Number.isFinite(e.offset.y)) throw new Error('effect offset needs x, y');
        if (!(e.radius >= 0)) throw new Error('effect radius must be >= 0');
        if (e.spread !== undefined && !Number.isFinite(e.spread)) throw new Error('effect spread must be a number');
        if (e.blendMode !== undefined && e.blendMode !== 'NORMAL') throw new Error('blendMode ' + e.blendMode);
      }
      this._fx = v.map((e) => ({ ...e, color: { ...e.color }, offset: { ...e.offset } }));
    }
  }

  class Node {
    constructor(type) {
      this.id = nid(); this.type = type; this.name = type; this.parent = null; this._kids = null; this._pd = {};
      this.x = 0; this.y = 0; this.width = 100; this.height = 100; this.opacity = 1; this._removed = false;
      this.boundVariables = {}; this._fills = []; this._strokes = []; this.constraints = { horizontal: 'MIN', vertical: 'MIN' };
      this.layoutPositioning = 'AUTO';
    }
    _ok() { if (this._removed) throw new Error('The node with id ' + this.id + ' does not exist'); }
    get removed() { return this._removed; }
    get children() { this._ok(); return this._kids ? [...this._kids] : undefined; }
    get fills() { return this._fills; }
    set fills(v) { this._ok(); this._fills = checkPaints(v); this._pb('fills', v); }
    get strokes() { return this._strokes; }
    set strokes(v) { this._ok(); this._strokes = checkPaints(v); this._pb('strokes', v); }
    // real Figma mirrors bound paints in boundVariables.fills / strokes as a VariableAlias[]
    _pb(k, ps) { const a = ps.filter((p) => p.boundVariables && p.boundVariables.color).map((p) => p.boundVariables.color); const b = { ...this.boundVariables }; if (a.length) b[k] = a; else delete b[k]; this.boundVariables = b; }
    // x / y (and relativeTransform, which sets them) log ['pos', id] once the node is born: the placing order test
    get x() { return this._x; }
    set x(v) { this._x = v; if (this._born) log.push(['pos', this.id]); }
    get y() { return this._y; }
    set y(v) { this._y = v; if (this._born) log.push(['pos', this.id]); }
    get constraints() { return this._c; }
    set constraints(v) { this._ok(); this._c = { ...v }; if (this._born) log.push(['constraints', this.id]); }
    get layoutPositioning() { return this._lp; }
    set layoutPositioning(v) {
      this._ok();
      if (v === 'ABSOLUTE' && !isAL(this.parent)) throw new Error('layoutPositioning ABSOLUTE needs an auto-layout parent');
      this._lp = v; if (this._born) log.push(['layoutPositioning', this.id, v]);
    }
    get layoutSizingHorizontal() { return this._lsh || 'FIXED'; }
    set layoutSizingHorizontal(v) { this._sizing('_lsh', v); }
    get layoutSizingVertical() { return this._lsv || 'FIXED'; }
    set layoutSizingVertical(v) { this._sizing('_lsv', v); }
    _sizing(k, v) {
      this._ok();
      if (v === 'FILL' && !(isAL(this.parent) && this._lp !== 'ABSOLUTE')) throw new Error('FILL can only be set on children of auto-layout frames');
      if (v === 'HUG' && !(isAL(this) || this.type === 'TEXT')) throw new Error('HUG can only be set on auto-layout frames and text');
      if (!['FILL', 'HUG', 'FIXED'].includes(v)) throw new Error('bad sizing ' + v);
      this[k] = v;
    }
    get minWidth() { return this._minW === undefined ? null : this._minW; }
    set minWidth(v) { this._ok(); this._minW = v; }
    get maxWidth() { return this._maxW === undefined ? null : this._maxW; }
    set maxWidth(v) { this._ok(); this._maxW = v; }
    // the parents' offsets plus the node's own relativeTransform (rotated ancestors are not modelled)
    get absoluteTransform() {
      let x = 0, y = 0;
      for (let n = this.parent; n && n.type !== 'PAGE'; n = n.parent) { x += n.x; y += n.y; }
      const m = this.relativeTransform;
      return [[m[0][0], m[0][1], x + m[0][2]], [m[1][0], m[1][1], y + m[1][2]]];
    }
    // as real Figma: the bounding box of the transformed node (a rotated node's box is larger than width x height)
    get absoluteBoundingBox() {
      const T = this.absoluteTransform;
      const c = [[0, 0], [this.width, 0], [0, this.height], [this.width, this.height]].map(([u, v]) => [T[0][0] * u + T[0][1] * v + T[0][2], T[1][0] * u + T[1][1] * v + T[1][2]]);
      const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]), x = Math.min(...xs), y = Math.min(...ys);
      return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    }
    set relativeTransform(m) { this._ok(); this._rt = m; this.x = m[0][2]; this.y = m[1][2]; }
    get relativeTransform() { const m = this._rt; return m ? [[m[0][0], m[0][1], this.x], [m[1][0], m[1][1], this.y]] : [[1, 0, this.x], [0, 1, this.y]]; }
    resize(w, h) {
      this._ok();
      if (throwIf('resize', this)) throw new Error('fake failure on resize');
      if (!(w >= 0.01 && h >= 0.01)) throw new Error('resize: size must be >= 0.01');
      // a child with SCALE constraints (createNodeFromSvg makes its shapes so) scales with a frame without auto layout;
      // a group's shapes follow their own constraints (real Figma 2026-12-01: an svg picture placed in a 100 x 100 frame
      // grew x5.1 / x7.6 when the frame was then sized 510 x 759)
      const fx = w / this.width, fy = h / this.height;
      const sc = (k) => { if (k.type === 'GROUP') return (k._kids || []).forEach(sc); const c = k._c || {};
        if (c.horizontal === 'SCALE') { k._x *= fx; k.width *= fx; } if (c.vertical === 'SCALE') { k._y *= fy; k.height *= fy; } };
      if (!isAL(this) && this._kids && Number.isFinite(fx) && Number.isFinite(fy)) this._kids.forEach(sc);
      this.width = w; this.height = h;
      if (isAL(this)) { this._lsh = 'FIXED'; this._lsv = 'FIXED'; }
    }
    remove() { this._ok(); if (this.parent) this.parent._kids.splice(this.parent._kids.indexOf(this), 1); this.parent = null; this._removed = true; }
    // real Figma: 'The namespace must be at least 3 alphanumeric characters' (plugin-api d.ts, PluginDataMixin)
    _ns(ns) { if (!/^[A-Za-z0-9]{3,}$/.test(ns)) throw new Error('in setSharedPluginData: The namespace must be at least 3 alphanumeric characters'); }
    setSharedPluginData(ns, k, v) { this._ok(); this._ns(ns); this._pd[ns + '/' + k] = String(v); }
    getSharedPluginData(ns, k) { this._ok(); this._ns(ns); return this._pd[ns + '/' + k] || ''; }
    setBoundVariable(field, v) {
      this._ok();
      if (!NUM_FIELDS.has(field)) throw new Error('setBoundVariable: field ' + field + ' is not bindable');
      if (v === null) { const b = { ...this.boundVariables }; delete b[field]; this.boundVariables = b; return; } // unbind, as real Figma
      if (this._noSizeBind && (field === 'width' || field === 'height')) return; // see setProperties INSTANCE_SWAP
      if (!v || !VARS.includes(v)) throw new Error('setBoundVariable: unknown variable');
      // real Figma: a text field (VariableBindableTextField) of a TEXT node is a VariableAlias[] (one per range)
      this.boundVariables = { ...this.boundVariables, [field]: this.type === 'TEXT' && TEXT_FIELDS.has(field) ? [alias(v)] : alias(v) };
    }
    // read-only export (figma-read.mjs): SVG_STRING -> a string (node._svg or a stub of the node's size), anything else
    // (PNG) -> bytes (node._png or a stub); nothing is logged, nothing changes
    async exportAsync(s) {
      this._ok();
      if (s && s.format === 'SVG_STRING') return this._svg || `<svg width="${this.width}" height="${this.height}" xmlns="http://www.w3.org/2000/svg"><path d="M0 0H${this.width}V${this.height}Z"/></svg>`;
      return this._png || Uint8Array.from([137, 80, 78, 71, this.width & 255, this.height & 255]);
    }
    // clone(): a deep copy (new ids, plugin data copied) inserted right after the node in the same parent, as in
    // real Figma; rescale(s): the node and its whole subtree scaled by s (sizes, and the children's positions)
    clone() {
      this._ok();
      const c = this._copy(), p = this.parent;
      if (p) { p._kids.splice(p._kids.indexOf(this) + 1, 0, c); c.parent = p; log.push(['append', p.id, c.id, c.width, c.height]); }
      return c;
    }
    _copy() {
      const c = Object.create(Object.getPrototypeOf(this));
      for (const k of Object.keys(this)) c[k] = this[k];
      c.id = nid(); c._pd = { ...this._pd }; c.parent = null;
      if (this._kids) c._kids = this._kids.map((k) => { const x = k._copy(); x.parent = c; return x; });
      return c;
    }
    rescale(f) {
      this._ok();
      if (!(f >= 0.01)) throw new Error('rescale: scale must be >= 0.01');
      const w = (n, top) => { n.width *= f; n.height *= f; if (!top) { n._x *= f; n._y *= f; } for (const k of n._kids || []) w(k, false); };
      w(this, true);
    }
    findAll(fn) {
      const out = [];
      const w = (n) => { for (const c of n._kids || []) { if (fn(c)) out.push(c); w(c); } };
      w(this); return out;
    }
  }
  const isAL = (n) => !!n && /^(FRAME|COMPONENT|INSTANCE)$/.test(n.type) && n.layoutMode !== 'NONE';

  class Parent extends Node {
    constructor(type) { super(type); this._kids = []; }
    appendChild(c) {
      this._ok(); c._ok();
      if (c.parent) c.parent._kids.splice(c.parent._kids.indexOf(c), 1);
      this._kids.push(c); c.parent = this; log.push(['append', this.id, c.id, c.width, c.height]);
    }
    insertChild(i, c) {
      this._ok(); c._ok();
      if (c.parent) c.parent._kids.splice(c.parent._kids.indexOf(c), 1);
      this._kids.splice(Math.max(0, Math.min(i, this._kids.length)), 0, c); c.parent = this;
    }
  }

  class Frame extends Parent {
    constructor() {
      super('FRAME');
      this.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }]; this.clipsContent = true; this.layoutMode = 'NONE';
      this.paddingTop = this.paddingRight = this.paddingBottom = this.paddingLeft = 0; this.itemSpacing = 0; this.counterAxisSpacing = 0;
      this.primaryAxisAlignItems = 'MIN'; this.counterAxisAlignItems = 'MIN'; this.layoutWrap = 'NO_WRAP'; this.strokesIncludedInLayout = true;
      this.strokeAlign = 'INSIDE'; this.dashPattern = []; this.effects = [];
      for (const k of CORNERS) this[k] = 0;
      for (const k of SIDES) this[k] = 1;
      this._born = true;
    }
    get cornerRadius() { const v = CORNERS.map((k) => this[k]); return v.every((x) => x === v[0]) ? v[0] : MIXED; }
    set cornerRadius(v) { for (const k of CORNERS) this[k] = v; }
    get strokeWeight() { const v = SIDES.map((k) => this[k]); return v.every((x) => x === v[0]) ? v[0] : MIXED; }
    set strokeWeight(v) { for (const k of SIDES) this[k] = v; }
    set effects(v) {
      for (const e of v) for (const k of ['r', 'g', 'b', 'a']) if (!(e.color[k] >= 0 && e.color[k] <= 1)) throw new Error('bad effect colour');
      this._fx = v;
    }
    get effects() { return this._fx; }
    async setEffectStyleIdAsync(id) { this._ok(); if (!ES.find((s) => s.id === id)) throw new Error('unknown effect style'); this.effectStyleId = id; }
  }

  const TDEF = { textDecoration: 'NONE', textCase: 'ORIGINAL' };
  const okTD = (v) => { if (!['NONE', 'UNDERLINE', 'STRIKETHROUGH'].includes(v)) throw new Error('bad textDecoration ' + v); return v; };
  const okTC = (v) => { if (!['ORIGINAL', 'UPPER', 'LOWER', 'TITLE', 'SMALL_CAPS', 'SMALL_CAPS_FORCED'].includes(v)) throw new Error('bad textCase ' + v); return v; };
  class Text extends Node {
    constructor() {
      super('TEXT');
      this._chars = ''; this._st = []; this._base = { fontName: { family: 'Inter', style: 'Regular' }, fontSize: 12, fills: checkPaints([{ type: 'SOLID', color: { r: 0, g: 0, b: 0 } }]), textStyleId: '', textDecoration: 'NONE', textCase: 'ORIGINAL' };
      this.textAutoResize = 'WIDTH_AND_HEIGHT'; this.textAlignHorizontal = 'LEFT'; this.textAlignVertical = 'TOP';
      this.lineHeight = { unit: 'AUTO' }; this.letterSpacing = { unit: 'PERCENT', value: 0 };
      this._ranges = []; this._born = true;
    }
    _get(k) {
      if (!this._st.length) return this._base[k];
      const v = this._st.map((s) => JSON.stringify(s[k]));
      return v.every((x) => x === v[0]) ? this._st[0][k] : MIXED;
    }
    _set(k, v, s = 0, e = this._st.length) {
      this._ok();
      if (s < 0 || e > this._st.length || s >= e) { if (this._st.length || s !== 0) throw new Error(`range ${s}..${e} outside 0..${this._st.length}`); }
      if (!this._st.length) { this._base = { ...this._base, [k]: v }; return; }
      for (let i = s; i < e; i++) this._st[i] = { ...this._st[i], [k]: v };
    }
    _font(f) { if (!loaded.has(fk(f))) throw new Error('Font "' + fk(f) + '" is not loaded: call figma.loadFontAsync first'); }
    get characters() { return this._chars; }
    set characters(v) {
      this._ok();
      for (const s of this._st.length ? this._st : [this._base]) this._font(s.fontName);
      const tpl = this._st[0] || this._base;
      this._chars = String(v); this._st = [...this._chars].length ? Array.from({ length: this._chars.length }, () => ({ ...tpl })) : [];
      if (!this._st.length) this._base = { ...tpl };
    }
    get fontName() { return this._get('fontName'); }
    set fontName(f) { this._font(f); this._set('fontName', { ...f }); }
    get fontSize() { return this._get('fontSize'); }
    set fontSize(v) { this._set('fontSize', v); }
    get fills() { return this._get('fills'); }
    set fills(v) { this._set('fills', checkPaints(v)); }
    get textStyleId() { return this._get('textStyleId'); }
    async setTextStyleIdAsync(id) { this._sty(id); }
    async setRangeTextStyleIdAsync(s, e, id) { this._sty(id, s, e); }
    // a text style carries decoration and case; setting one the style does not carry detaches the style
    _sty(id, ...r) {
      const S = TS.find((x) => x.id === id);
      if (!S) throw new Error('unknown text style');
      this._set('textStyleId', id, ...r);
      for (const k of ['textDecoration', 'textCase']) this._set(k, S[k] || TDEF[k], ...r);
    }
    _deco(k, v, s = 0, e = this._st.length) {
      for (const st of this._st.length ? this._st.slice(s, e) : [this._base]) {
        const S = st.textStyleId && TS.find((x) => x.id === st.textStyleId);
        if (S && (S[k] || TDEF[k]) !== v) st.textStyleId = '';
      }
      this._set(k, v, s, e);
    }
    setRangeFontName(s, e, f) { this._font(f); this._set('fontName', { ...f }, s, e); }
    getRangeAllFontNames(s, e) { if (s < 0 || e > this._chars.length || s >= e) throw new Error('bad range'); return [...new Map(this._st.slice(s, e).map((x) => [fk(x.fontName), x.fontName])).values()]; }
    setRangeFontSize(s, e, v) { this._set('fontSize', v, s, e); }
    setRangeFills(s, e, v) { this._set('fills', checkPaints(v), s, e); }
    setRangeLineHeight(s, e, v) { this._rng('lineHeight', s, e, v); }
    setRangeLetterSpacing(s, e, v) { this._rng('letterSpacing', s, e, v); }
    // per character, as real Figma (getStyledTextSegments reports them)
    get textDecoration() { return this._get('textDecoration'); }
    set textDecoration(v) { this._ok(); this._deco('textDecoration', okTD(v)); }
    get textCase() { return this._get('textCase'); }
    set textCase(v) { this._ok(); this._deco('textCase', okTC(v)); }
    setRangeTextDecoration(s, e, v) { this._rng('textDecoration', s, e, v); this._deco('textDecoration', okTD(v), s, e); }
    setRangeTextCase(s, e, v) { this._rng('textCase', s, e, v); this._deco('textCase', okTC(v), s, e); }
    _rng(k, s, e, v) { this._ok(); if (s < 0 || e > this._chars.length || s >= e) throw new Error('bad range'); this._ranges.push([k, s, e, v]); }
    getStyledTextSegments(fields) {
      const out = [];
      // a field the per-character style does not hold (lineHeight, letterSpacing) reads the node's own value
      const val = (i, f) => (this._st[i][f] !== undefined ? this._st[i][f] : this[f]);
      for (let i = 0; i < this._st.length; i++) {
        const key = JSON.stringify(fields.map((f) => val(i, f)));
        const last = out[out.length - 1];
        if (last && last._k === key) { last.end = i + 1; last.characters += this._chars[i]; continue; }
        const seg = { _k: key, start: i, end: i + 1, characters: this._chars[i] };
        for (const f of fields) seg[f] = val(i, f);
        out.push(seg);
      }
      return out.map(({ _k, ...s }) => s);
    }
  }

  class Vector extends Node { constructor(type = 'VECTOR') { super(type); this._born = true; } }
  class Ellipse extends Vector { constructor() { super('ELLIPSE'); for (const k of CORNERS) this[k] = 0; } }
  // a GROUP (createNodeFromSvg makes one per <g>) has no fills / strokes, as in real Figma (measured 2026-11-26: the
  // icon recolour read them on every layer and failed with "cannot read property 'map' of undefined")
  class Group extends Parent {
    constructor() { super('GROUP'); this._born = true; }
    get fills() { return undefined; }
    set fills(v) { throw new Error('a group has no fills'); }
    get strokes() { return undefined; }
    set strokes(v) { throw new Error('a group has no strokes'); }
  }

  // a section (figma-layout.mjs): its children's x / y are relative to it; resizeWithoutConstraints leaves them in place;
  // real Figma: a section lives on a page or in another section only
  class Section extends Parent {
    constructor() { super('SECTION'); this.name = 'Section'; this._born = true; }
    resizeWithoutConstraints(w, h) { this._ok(); this.width = w; this.height = h; }
    appendChild(c) { if (c.type === 'PAGE') throw new Error('a page cannot go in a section'); super.appendChild(c); }
  }

  class Page extends Parent {
    constructor(name) { super('PAGE'); this.name = name; }
    // real Figma: the current page cannot be removed, nor the last page of a file
    remove() {
      this._ok();
      if (current === this) throw new Error('cannot remove the current page');
      if (root.children.length < 2) throw new Error('a file needs at least one page');
      root.children.splice(root.children.indexOf(this), 1); this._removed = true;
    }
  }
  // the document node: shared plugin data only (use_figma has no private plugin data)
  const rootPd = {}, nsOk = (ns) => { if (!/^[A-Za-z0-9]{3,}$/.test(ns)) throw new Error('in setSharedPluginData: The namespace must be at least 3 alphanumeric characters'); };
  const root = {
    children: [new Page('Page 1')],
    setSharedPluginData(ns, k, v) { nsOk(ns); rootPd[ns + '/' + k] = String(v); },
    getSharedPluginData(ns, k) { nsOk(ns); return rootPd[ns + '/' + k] || ''; },
  };
  let current = root.children[0];
  // ignore: property names whose setter is silently a no-op (an API that drops a setting), to test the readback diff
  const born = (n) => {
    for (const k of ignore) { const v = n[k]; Object.defineProperty(n, k, { get: () => v, set: () => {}, configurable: true }); }
    current.appendChild(n); return n;
  };

  // ---- components (plan 3b Task 6) ----
  // createComponentFromNode(node): the node becomes a COMPONENT in its place (same id kept by its children; the root
  // gets a new id), plugin data kept. combineAsVariants(components, parent): a COMPONENT_SET holding them; each name
  // must be 'axis=value, ...' (variantProperties). addComponentProperty(name, type, default) on a set or a component
  // outside a set (else it throws, as real Figma) -> '<name>#<n>'. componentPropertyReferences on a node inside a main
  // must name a property of its main. createInstance(): a deep copy, root type INSTANCE (mainComponent), sublayer ids
  // 'I<instance id>;<main node id>'. On a sublayer real Figma refuses (measured 2026-11-25, probe case ov): x / y /
  // relativeTransform / rotation ("cannot be overridden in an instance"), layoutMode, appendChild / remove; resize and
  // min / max width are kept unchanged without an error. Every other property set on a sublayer is recorded in its
  // _ov (the overrides). setProperties({ key: value }): variant axes (no '#') pick the variant of the set; TEXT sets the
  // referenced text's characters, BOOLEAN its visible, INSTANCE_SWAP swaps the referenced nested instance to the
  // component of that id (to the one it already shows: drops its width / height variables, as real Figma). swapComponent(c) rebuilds the instance from c. getInstancesAsync() on a component.
  const DEFS = new WeakMap(); // set or component -> { key: { type, defaultValue } }
  let propSeq = 0;
  const NO_OV = new Set(['x', 'y', 'relativeTransform', 'rotation', 'layoutMode']);
  const NO_OV_SILENT = new Set(['minWidth', 'maxWidth']);
  const ownerOf = (n) => { for (let p = n; p; p = p.parent) if (p.type === 'COMPONENT' || p.type === 'COMPONENT_SET') return p.parent && p.parent.type === 'COMPONENT_SET' ? p.parent : p; return null; };
  const allNodes = () => { const out = []; const w = (n) => { out.push(n); for (const k of n._kids || []) w(k); }; for (const p of root.children) w(p); return out; };
  function guard(n) {
    return new Proxy(n, {
      set(t, k, v, r) {
        if (typeof k === 'string' && !k.startsWith('_') && t._inInst && !t._building) {
          if (NO_OV.has(k)) throw new Error(`${k} cannot be overridden in an instance`);
          if (NO_OV_SILENT.has(k)) return true;
          t._ov.add(k);
        }
        return Reflect.set(t, k, v, r);
      },
      get(t, k, r) {
        if (t._inInst && !t._building) {
          if (k === 'appendChild' || k === 'remove') return () => { throw new Error(`cannot ${k} inside an instance`); };
          if (k === 'resize') return () => {};
        }
        return Reflect.get(t, k, r);
      },
    });
  }
  // deep copy of a main's subtree into an instance (arrays shallow-copied, so a sublayer never shares state with its main)
  function instCopy(src, rootId, parent) {
    const c = Object.create(Object.getPrototypeOf(src));
    for (const k of Object.keys(src)) if (typeof src[k] !== 'function') c[k] = Array.isArray(src[k]) ? [...src[k]] : src[k];
    c._pd = { ...src._pd }; c._ov = new Set(); c._building = true;
    c.id = rootId ? `I${rootId};${String(src.id).replace(/^I/, '')}` : nid();
    if (src.type === 'COMPONENT') { c.type = 'INSTANCE'; c._main = src; }
    c._inInst = !!rootId;
    const g = guard(c);
    c.parent = parent;
    if (src._kids) c._kids = src._kids.map((k) => instCopy(k, rootId || c.id, g));
    c._building = false;
    return g;
  }
  class InstanceApi {
    // documentAccess dynamic-page (the bridge plugin's manifest): the sync getter throws, as in real Figma
    get mainComponent() { if (dynamicPage) throw new Error('Cannot call with documentAccess: dynamic-page. Use node.getMainComponentAsync instead.'); return this._main; }
    async getMainComponentAsync() { return this._main; }
    get componentProperties() {
      const defs = DEFS.get(ownerOf(this._main)) || {}, out = {};
      for (const [k, d] of Object.entries(defs)) out[k] = { type: d.type, value: (this._pv || {})[k] ?? d.defaultValue };
      const set = this._main.parent && this._main.parent.type === 'COMPONENT_SET' ? this._main.parent : null;
      if (set) for (const [a, v] of Object.entries(variantsOf(this._main.name))) out[a] = { type: 'VARIANT', value: v };
      return out;
    }
    swapComponent(c) {
      if (!c || c.type !== 'COMPONENT') throw new Error('swapComponent needs a component');
      this._ok();
      const base = this._inInst ? this.id.slice(1).split(';')[0] : this.id;
      const t = this;
      // real Figma: the old sublayers go (a nested instance among them is removed: using it throws)
      const gone = (n) => { n._removed = true; for (const k of n._kids || []) gone(k); };
      for (const k of t._kids || []) gone(k);
      t._building = true;
      t._kids = (c._kids || []).map((k) => instCopy(k, base, t));
      t._main = c; t._pv = {}; t.name = c.name;
      t._building = false;
      // real Figma (R98): a swap inside a main component reaches its instances: their copy of that sublayer is made
      // again (the nested instance found before is removed)
      let m = null; for (let p = t.parent; p; p = p.parent) if (p.type === 'COMPONENT') { m = p; break; }
      if (m && !t._inInst) for (const i of allNodes().filter((n) => n.type === 'INSTANCE' && n._main === m && !n._inInst)) {
        const path = []; for (let n = t; n !== m; n = n.parent) path.unshift(n.parent._kids.indexOf(n));
        let old = i; for (const x of path) old = old && (old._kids || [])[x];
        if (!old) continue;
        gone(old);
        const fresh = instCopy(t, i.id, old.parent);
        old.parent._kids.splice(old.parent._kids.indexOf(old), 1, fresh);
      }
    }
    setProperties(props) {
      // real Figma (2026-11-26): a set whose variants do not all name the same axes once each (one named after its
      // screen key while the batch runs) refuses every instance of it
      if (this._main.parent && this._main.parent.type === 'COMPONENT_SET' && setBroken(this._main.parent)) throw new Error('in get_componentProperties: Component set for node has existing errors');
      const defs = DEFS.get(ownerOf(this._main)) || {};
      for (const [k, v] of Object.entries(props)) {
        if (!k.includes('#')) {
          const set = this._main.parent;
          if (!set || set.type !== 'COMPONENT_SET') throw new Error(`Could not find a component property with name: '${k}'`);
          const want = { ...variantsOf(this._main.name), [k]: v };
          const m = set._kids.find((c) => JSON.stringify(variantsOf(c.name)) === JSON.stringify(want));
          if (!m) throw new Error(`no variant ${JSON.stringify(want)}`);
          const pv = this._pv; this.swapComponent(m); this._pv = pv;
          continue;
        }
        const d = defs[k];
        if (!d) throw new Error(`Could not find a component property with name: '${k}'`);
        (this._pv ||= {})[k] = v;
        const field = { TEXT: 'characters', BOOLEAN: 'visible', INSTANCE_SWAP: 'mainComponent' }[d.type];
        const w = (n) => {
          const r = n.componentPropertyReferences || {};
          if (r[field] === k) {
            if (d.type === 'INSTANCE_SWAP') {
              const c = allNodes().find((x) => x.id === v);
              // real Figma (probe 2026-11-29): swapping to the component the nested instance already shows drops the
              // width / height variables it inherits from the main, and binding them again then has no effect
              if (n._main === c) { const b = { ...n.boundVariables }; delete b.width; delete b.height; n.boundVariables = b; n._noSizeBind = true; } else n.swapComponent(c);
            } else n[field] = v;
          }
          if (n !== this && n.type === 'INSTANCE') return;
          for (const c of n._kids || []) w(c);
        };
        w(this);
      }
    }
  }
  const setBroken = (s) => {
    const vs = s._kids.map((c) => String(c.name).split(',').map((p) => p.trim()));
    if (vs.some((v) => v.some((p) => !/^[^=:/]+=[^=]+$/.test(p)))) return true;
    const keys = vs.map((v) => v.map((p) => p.split('=')[0].trim()).sort().join('|')), combos = s._kids.map((c) => JSON.stringify(variantsOf(c.name)));
    return new Set(keys).size > 1 || new Set(combos).size !== combos.length;
  };
  const variantsOf = (name) => Object.fromEntries(String(name).split(',').map((p) => p.trim()).filter(Boolean).map((p) => p.split('=').map((x) => x.trim())));
  const mix = (cls) => { for (const k of Object.getOwnPropertyNames(InstanceApi.prototype)) if (k !== 'constructor') Object.defineProperty(cls.prototype, k, Object.getOwnPropertyDescriptor(InstanceApi.prototype, k)); };
  mix(Node);
  Object.defineProperty(Node.prototype, 'componentPropertyReferences', {
    get() { return this._cpr || null; },
    set(v) {
      const o = ownerOf(this);
      if (!o || o === this) throw new Error('componentPropertyReferences: only on a node inside a component');
      const defs = DEFS.get(o) || {};
      for (const [f, k] of Object.entries(v || {})) {
        if (!defs[k]) throw new Error(`componentPropertyReferences: no property ${k}`);
        if (f === 'mainComponent' && this.type !== 'INSTANCE') throw new Error('mainComponent reference needs an instance');
      }
      // dropSizeOnDefaultRef (R115, inferred from a real Figma readback 2026-11-29, as R102): a layer referenced as an
      // INSTANCE_SWAP that already shows the property's default loses its width / height variables
      if (dropSizeOnDefaultRef && v && v.mainComponent && this._main && defs[v.mainComponent] && defs[v.mainComponent].defaultValue === this._main.id) {
        const b = { ...this.boundVariables }; delete b.width; delete b.height; this.boundVariables = b;
      }
      this._cpr = { ...v };
      // real Figma (2026-11-26): a text bound to a TEXT property shows the property's default (one per set) in every variant
      for (const [f, k] of Object.entries(v || {})) if (f === 'characters' && defs[k].type === 'TEXT') this.characters = defs[k].defaultValue;
    },
    configurable: true,
  });
  const componentApi = () => ({
    createComponentFromNode(node) {
      node._ok();
      const c = Object.create(Object.getPrototypeOf(node));
      for (const k of Object.keys(node)) c[k] = node[k];
      c.id = nid(); c.type = 'COMPONENT'; c._pd = { ...node._pd }; c._kids = [...(node._kids || [])];
      for (const k of c._kids) k.parent = c;
      const p = node.parent;
      if (p) { p._kids.splice(p._kids.indexOf(node), 1, c); c.parent = p; }
      node._kids = []; node.parent = null; node._removed = true;
      c.addComponentProperty = function (name, type, def) {
        if (this.parent && this.parent.type === 'COMPONENT_SET') throw new Error('Can only add component properties to component sets or non-variant components');
        return addProp(this, name, type, def);
      };
      c.createInstance = function () { this._ok(); const i = instCopy(this, null, null); i._building = true; i.x = 0; i.y = 0; i._building = false; current.appendChild(i); return i; };
      c.getInstancesAsync = async function () { return allNodes().filter((n) => n.type === 'INSTANCE' && n._main === this); };
      return c;
    },
    combineAsVariants(comps, parent) {
      if (!comps.length || comps.some((c) => c.type !== 'COMPONENT')) throw new Error('combineAsVariants needs components');
      for (const c of comps) if (!/=/.test(c.name)) throw new Error(`variant name "${c.name}" is not axis=value`);
      const s = new Frame(); s.type = 'COMPONENT_SET'; s.fills = []; s._pd = {};
      parent.appendChild(s);
      for (const c of comps) s.appendChild(c);
      // real Figma: a set holds only variant components
      const ap = s.appendChild.bind(s);
      s.appendChild = (c) => { if (c.type !== 'COMPONENT' || !/=/.test(c.name)) throw new Error('a component set holds only components named axis=value'); ap(c); };
      s.addComponentProperty = function (name, type, def) { return addProp(this, name, type, def); };
      Object.defineProperty(s, 'componentPropertyDefinitions', { get: () => ({ ...(DEFS.get(s) || {}) }) });
      return s;
    },
  });
  function addProp(owner, name, type, def) {
    if (!['TEXT', 'BOOLEAN', 'INSTANCE_SWAP'].includes(type)) throw new Error('bad property type ' + type);
    if (type === 'BOOLEAN' && typeof def !== 'boolean') throw new Error('BOOLEAN default must be a boolean');
    if (type === 'TEXT' && typeof def !== 'string') throw new Error('TEXT default must be a string');
    if (type === 'INSTANCE_SWAP' && !allNodes().some((n) => n.id === def && n.type === 'COMPONENT')) throw new Error('INSTANCE_SWAP default must be a component id');
    const defs = DEFS.get(owner) || {};
    if (Object.keys(defs).some((k) => k.split('#')[0] === name)) throw new Error(`property ${name} exists`);
    const key = `${name}#${++propSeq}:0`;
    defs[key] = { type, defaultValue: def };
    DEFS.set(owner, defs);
    return key;
  }
  Page.prototype.loadAsync = async function () {};

  const figma = {
    mixed: MIXED,
    root,
    get currentPage() { return current; },
    async setCurrentPageAsync(p) { if (!root.children.includes(p)) throw new Error('not a page'); current = p; figma._pageSets++; },
    _pageSets: 0,
    createPage() { const p = new Page('Page ' + (root.children.length + 1)); root.children.push(p); return p; },
    createFrame: () => born(new Frame()),
    createSection: () => born(new Section()),
    createText: () => born(new Text()),
    createVector: () => born(new Vector()),
    createEllipse: () => born(new Ellipse()),
    getImageByHash: (h) => (IMGS.has(h) ? { hash: h, getBytesAsync: async () => IMGS.get(h) } : null),
    base64Encode: (b) => Buffer.from(b).toString('base64'),
    createNodeFromSvg(svg) {
      if (!/^<svg[\s>]/.test(svg) || /<invalid/.test(svg)) throw new Error('Failed to parse SVG');
      const f = born(new Frame());
      const num = (k) => { const m = new RegExp(`<svg[^>]*\\s${k}="([\\d.]+)"`).exec(svg); return m ? +m[1] : 24; };
      f.width = num('width'); f.height = num('height');
      const paint = (h) => { const x = parseInt(h.slice(1), 16); return [{ type: 'SOLID', color: { r: (x >> 16 & 255) / 255, g: (x >> 8 & 255) / 255, b: (x & 255) / 255 } }]; };
      // one vector per <path>; a path's own fill / stroke wins over the one inherited from the <g>
      const own = (tag, k) => { const m = new RegExp('\\s' + k + '="(#[0-9a-fA-F]{6})"', 'i').exec(tag); return m ? paint(m[1]) : null; };
      const g = /<g\b[^>]*>/.exec(svg), into = g ? new Group() : f;
      if (g) f.appendChild(into);
      // stroke weight as Figma draws the svg at its size: stroke-width (the path's, else the <g>'s, else 1) x width / viewBox
      // width (real Figma 2026-11-29: a 24-unit icon with stroke-width 2 drawn at 20 px has 1.67, at 32 px 2.67)
      const vbw = +((/viewBox="[\d.-]+ [\d.-]+ ([\d.]+)/.exec(svg) || [])[1] || f.width);
      const sw = (tag) => { const m = /\sstroke-width="([\d.]+)"/.exec(tag || ''); return m ? +m[1] : null; };
      for (const pt of svg.match(/<path\b[^>]*>/g) || ['<path>']) {
        const v = new Vector(); into.appendChild(v); v._c = { horizontal: 'SCALE', vertical: 'SCALE' };
        v.strokeWeight = (sw(pt) ?? sw(g && g[0]) ?? 1) * f.width / vbw;
        v.fills = own(pt, 'fill') || (g && own(g[0], 'fill')) || []; v.strokes = own(pt, 'stroke') || (g && own(g[0], 'stroke')) || [];
      }
      return f;
    },
    async getNodeByIdAsync(id) {
      const w = (n) => { if (n.id === id) return n; for (const k of n._kids || []) { const x = w(k); if (x) return x; } return null; };
      for (const p of root.children) { const x = w(p); if (x) return x; }
      return null;
    },
    createImage: (bytes) => { const hash = 'img' + bytes.length; IMGS.set(hash, bytes); return { hash }; },
    base64Decode: (s) => Uint8Array.from(Buffer.from(s, 'base64')),
    async listAvailableFontsAsync() { return [...avail].map((k) => { const [family, style] = k.split('|'); return { fontName: { family, style } }; }); },
    async loadFontAsync(f) {
      if (!avail.has(fk(f))) throw new Error('font not available: ' + fk(f));
      loaded.add(fk(f)); loads[fk(f)] = (loads[fk(f)] || 0) + 1;
    },
    createTextStyle() { const t = new TextStyle(); TS.push(t); return t; },
    createEffectStyle() { const t = new EffectStyle(); ES.push(t); return t; },
    _collections: COLLS,
    async getLocalTextStylesAsync() { return [...TS]; },
    async getLocalEffectStylesAsync() { return [...ES]; },
    variables: {
      async getLocalVariablesAsync() { return [...VARS]; },
      async getLocalVariableCollectionsAsync() { return [...COLLS]; },
      async getVariableByIdAsync(id) { return VARS.find((v) => v.id === id) || null; },
      createVariableCollection(name) {
        const id = 'VariableCollectionId:' + (COLLS.length + 1);
        const c = { id, name, modes: [{ modeId: id + ':0', name: 'Mode 1' }], defaultModeId: id + ':0', variableIds: [],
          renameMode(modeId, n) { const m = c.modes.find((x) => x.modeId === modeId); if (!m) throw new Error('renameMode: unknown mode'); m.name = n; },
          // a new mode starts with every variable's default-mode value (Figma copies it)
          addMode(n) { const mid = id + ':' + c.modes.length; c.modes.push({ modeId: mid, name: n }); for (const v of VARS) if (v.variableCollectionId === id) v.valuesByMode[mid] = v.valuesByMode[c.defaultModeId]; return mid; } };
        COLLS.push(c); return c;
      },
      createVariable(name, collection, type) {
        if (!collection || typeof collection !== 'object' || !COLLS.includes(collection)) throw new Error('createVariable: collection must be a VariableCollection');
        if (!['COLOR', 'FLOAT', 'STRING', 'BOOLEAN'].includes(type)) throw new Error('createVariable: bad type ' + type);
        if (!name || typeof name !== 'string') throw new Error('createVariable: name required');
        if (VARS.some((v) => v.variableCollectionId === collection.id && v.name === name)) throw new Error('Duplicate variable name ' + name);
        const v = new Variable(name, collection, type, 'VariableID:' + (VARS.length + 1000)); VARS.push(v); collection.variableIds.push(v.id); return v;
      },
      setBoundVariableForPaint(p, field, v) {
        if (field !== 'color' || !VARS.includes(v)) throw new Error('setBoundVariableForPaint: bad args');
        return { ...p, boundVariables: { color: alias(v) } };
      },
    },
    notify() { throw new Error('figma.notify is not available in use_figma'); },
    ...componentApi(),
    _log: log,
    _loads: loads,
  };
  return figma;
}
