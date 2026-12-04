// Normalisation (plan 2, Task 4): ordered rules of spec §9 over an inventory, with one reason code per decision and
// the project's saved answers. Pure and deterministic: no clock, no browser; the output depends neither on the order
// of the uses nor of the screens (uses are re-sorted, aggregates are counts and sets, ties break on values).
//
// normalize(inv, rules = { version: 1, answers: {} }, opts = {}) -> { entries, questions, counts, unparsed, stale }
//  - Entry = { id, cat, role, prop, nodes: [{ screen, node, run? }], from, to, code, status, proposal?, question? }
//    status 'auto' (applied by rule), 'answered' (applied from rules.answers), 'ask' (not applied: to = from,
//    proposal = what the answer 'yes' / the default would give). One entry per (cat, role, prop, from, code, target).
//    An answer that picks the keep option (the value itself, 'no', 'keep') makes no entry (counted under its code).
//    A SRC_SQUASH answered 'declared' is an entry even when to = from (the spec already holds the larger size; the
//    entry is what explains the source's squashed width).
//    prop is the Use prop, except type entries: 'fontSize' or 'lineHeight' (nodes carry `run` for fontSize and for
//    colours of text runs; line-height is per node). id = 8-hex FNV-1a of `cat|role|prop|from` (with code and
//    target appended in the rare case two entries would collide).
//  - `kept` outcomes are not entries: counts[code] = number of use decisions kept under that code (TOKEN, FLEX,
//    IN_SCALE, and a question code when the answer chose to keep the value). A type use makes two decisions (font
//    size and line height). counts.NOISE = uses skipped as geometry noise (R67).
//    counts.oneWidthSkipped = every numeric use with oneWidth (inventory: a screen measured at one width, a Figma
//    source; no `sizes`), counted before the noise / flex / token exits: the A/B rules (R65 SRC_SQUASH, R74) judge
//    none of them (never squashed, treated as stable, no guess); they still go through the rules that need one width.
//  - Question = { key, cat, code, text (English, one sentence), options, default, affects (distinct nodes), roles?,
//    answered?, resolved? }. Every question is listed, answered or not (`answered` = the saved answer for this key);
//    resolved = true when the question has no answer of its own but every decision in it was settled by a per-role
//    or project answer. The CLI asks only the open ones (neither answered nor resolved). rules.answers[key] must be
//    one of `options` (compared as strings; a number may be written "12"), else normalize throws an Error naming the
//    key. default = the proposal (what the template drafts), never applied without an answer. stale = answer keys
//    that match no question and no per-role key (sorted).
//  - unparsed = uses with no readable value (inventory `unparsed`), never normalised.
//
// R68: questions are grouped across roles, so a person answers one question per value, not per element:
//  - group question, one per (code, cat, prop family, from, proposal), roles = the role keys it covers (sorted),
//    affects = their distinct nodes. Prop families: space = padding T/R/B/L + gap + counterGap, radius = the four
//    corners, size = width + height, icon = width + height; a colour is one family over every colour prop. Keys:
//    GRID4 `grid4|<cat>|<from>` (R96; e.g. grid4|space|13), ICON_FRAME `icon|<from>` (the proposal follows
//    from the size), ROLE_MAJORITY `major|<cat>|<from>|<majority>` (R97), TYPE_SCALE `type|<from>|<to>` (R97), COLOR_NEAR `color|<from>|<to>`, SRC_SQUASH `squash|<cat>|<from>|<proposal>`. Entries stay per
//    role; their `question` is the group key.
//  - per-role keys (the earlier format) are still read, never listed: GRID4 `grid4|<role>|<from>`, ROLE_MAJORITY
//    `major|<role>|<from>`, SRC_SQUASH
//    `squash|<node role>` (role without cat and prop). Same options as the group.
//  - project questions (options accept-all / ask-each, default ask-each, so nothing changes without the user):
//    project.colorNear, project.srcSquash; accept-all applies each decision's proposal. R97: project.iconFrame and
//    project.typeScale are gone (sizes are never moved in bulk); their keep answers ('ask-each', 'no') are still read,
//    any other answer throws. R96:
//    project.grid4 is a setting, not a question: 'keep' (default) or 'ask-each' (any other value throws). Listed when the code has at least one decision. (project.typeScale / project.lineHeightInt stay
//    yes / no, as below.)
//  - answer order for a decision: per-role key > group key > project key (accept-all) > none (ask). The template
//    (rules-file.mjs rulesTemplate) therefore lists group and project keys only.
//
// Codes, in the order tried for each use (the first that applies decides):
//  TOKEN           the use carries a CSS variable whose value is its value (inventory R64) -> kept.
//  DERIVED         R84: a padding that is none of the source's authored insets (padding + border, plus an in-flow
//                  child's margin): infer derived it from geometry (centring in a fixed height, overlap) -> kept.
//                  R86: a gap that is none of the source's authored gaps (0, CSS gap, gap + adjacent children's
//                  margins; an auto margin adds none) is DERIVED too (a button pushed down by `margin-top: auto`,
//                  absolute children laid out by infer).
//  FLEX            space-between gap (Figma auto spacing), or an icon axis that is not FIXED -> kept, no number.
//  IN_SCALE        already in scale -> kept. space, frame size, radius: a multiple of 4 px (±0.01; 0 never reaches
//                  here). Radius and border width ≤ 2 px (hairlines) are never touched; border widths have no scale
//                  in plan 2 (every width counts as in scale, never GRID4). Images keep their size (their own
//                  scale) when it is the same at widths A and B. Icon width / height: 16, 20 or 24 px and the same at
//                  A and B. Font size: a size of the type scale (below). Line height: an integer px (±0.01).
//                  Colour: no more frequent colour within ΔE2000 3 of the same alpha.
//  HAIRLINE        R87: a frame width / height of 2 px or less (a rule, a divider, a stepper line) is kept, like a
//                  radius of 2 px or less: moving it to 4 px would thicken the line. Spacing of 1-2 px still asks GRID4
//                  (a tight gap may be a typo).
//  BORDER_INSET    R86: a padding on a side with a border whose CSS padding part (value - border width) is on the
//                  4 px grid (12 px padding + 1 px border = 13) -> kept: Figma strokes sit inside, so the frame's padding
//                  must hold the border; moving it to 12 would shift the content.
//  ROLE_MAJORITY   off-scale space / frame size / radius / icon value whose role (all screens) has one value used by
//                  strictly more than half its uses, that value in scale -> question `major|<cat>|<from>|<majority>`
//                  (R97, before: an automatic change), options keep (default) / the majority: the odd value may be a
//                  variant of the component as well as a slip. R73: only when the
//                  majority is at most 4 px (one grid step) from the value (both after R69 snapping); a larger jump
//                  (an icon height 10 in a role of 24s) is not a typo of the majority: it falls through to GRID4
//                  (space / size / radius) or ICON_FRAME (icons), a question with the nearest grid / frame proposal.
//  RELATIVE        R96: a space / size use the author wrote as % or calc() of its box (inventory rel) -> kept: the px
//                  follows from the box (a check mark of 27% x 47% of its box keeps its proportions).
//  OFF_GRID        R96: an off-grid space / frame size / radius with no majority -> kept, unless project.grid4 is
//                  'ask-each'; even then a radius or the size of a leaf frame (no children) is always kept.
//  GRID4           with project.grid4 'ask-each': off-grid space or size of a frame with children -> question
//                  `grid4|<cat>|<from>` (R96), options the value itself (the default and proposal) and the two
//                  neighbouring multiples of 4 (R68 asked with the nearest as proposal; it moved badges and check
//                  boxes out of shape).
//                  Never for font sizes, border widths, icons, images, flexible values.
//  COLOR_DE1       colour (unnamed: no use of that hex has a token or, R79, a tokenMismatch) within ΔE2000 < 1 of a more frequent unnamed
//                  colour (more uses; tie -> lower hex) with the same alpha: its uses in a role the other colour also
//                  has -> merged, auto. Its uses in other roles fall to COLOR_NEAR.
//  COLOR_NEAR      ΔE2000 < 3 to a more frequent colour of the same alpha otherwise (different roles, or either one
//                  is named) -> question `color|<from>|<to>`, proposal the more frequent colour. Named colours are
//                  never merged without an answer; different alpha never merges and asks nothing. A colour that
//                  itself moved (auto or answered) is not a merge target (no chains).
//  TYPE_SCALE      type scale = font sizes used in at least two roles; an odd size -> question `type|<from>|<to>` (R97,
//                  before: one project yes / no), options keep (default) / to = the nearest scale size used in its own
//                  role, else the nearest scale size, always within 2 px (tie -> larger); none -> stays (IN_SCALE).
//                  One entry per role and size.
//  LINE_HEIGHT_INT one project question `project.lineHeightInt` (yes / no, default no since R97): a line height not within 0.01 px of an
//                  integer -> Math.round. One entry per role and value.
//  ICON_FRAME      icon width / height not 16 / 20 / 24 px -> question `icon|<from>` per distinct size, proposal the
//                  nearest of those (tie -> larger); R97: default keep (a larger icon grows the button that hugs it).
//  SRC_SQUASH      R65: an icon or image whose spec axis is FIXED but whose measured size differs between widths A
//                  and B by more than 0.75 px (flex-shrink squashed it at one width). Capture records no declared CSS
//                  size, so the declared size is taken to be the larger of the two measurements (flex-shrink only
//                  shrinks; usually B, the wider) -> question `squash|<cat>|<from>|<proposal>` (options declared /
//                  keep), proposal the larger size at both widths. An icon off 16/20/24 px reaches ICON_FRAME first.
//                  R74: an icon axis the spec made flexible (infer saw its size change between A and B and made it
//                  FILL; the Sample A `.say` avatar: an svg of width 34 squashed to 26 px at A) is the same case when
//                  inventory gives it a `natural` size (a flex item that cannot grow, may shrink: capture's flex.n),
//                  its sizes at A and B differ by more than 0.75 px and the smaller one is more than 0.75 px under
//                  the natural size: the same question, proposal = the natural size, tried before FLEX (a token
//                  still wins). Answered, apply-norm restores the axis to FIXED at that size (record szFrom) and
//                  verify predicts it (the node at `to`, its FILL siblings absorbing the difference). Without a
//                  natural size, or squashed at both widths, it stays FLEX.
// R69: a number within 0.05 px of an integer counts as that integer for IN_SCALE, role majorities, GRID4 / ICON_FRAME
// proposals, options and question keys (11.01 -> grid4|space|11|12; 12.02 is in scale). Entries keep the exact
// `from` (apply-norm matches it ±0.01); `to` is the grid / frame value; the keep option is the integer. Values
// further from an integer (131.14) are untouched by this rule. Per-role keys keep the exact value.
// R70: a radius use marked `pill` by inventory (radius ≥ half the node's smaller side at A) is in scale, counted
// PILL, never GRID4 or ROLE_MAJORITY; no entry (tokens give it radius.full).
// R71: ICON_FRAME and icon ROLE_MAJORITY apply only to icons whose larger side (inventory box, else the value) is at
// most 32 px. A larger svg is an illustration: kept, counted ILLUSTRATION, no question; SRC_SQUASH still applies
// when its size differs between widths A and B.
//  HUB_NEAR        plan 14, only with opts.hub.colors (the colours of the shared design system): an unnamed-use colour
//                  within ΔE2000 < 3 of a hub colour with the same alpha that it is not -> question
//                  `hub|color|<from>|<hub>`, options [hub, from], default and `recommended` the hub colour. Tried after
//                  COLOR_DE1, before COLOR_NEAR; answered to the hub colour, the colour is no merge target.
// hubEntries({ inv, entries, map, tokens, wins, app, figma }) -> { entries, pending } (plan 14, spec §13 "the hub wins"):
//   wins = compareHub role items whose hub value must apply (Different, saved choice `shared`); tokens / map = the
//   buildTokens output of `entries`. Every use the map gives to the item's role token gets the hub value (it.hub): a use
//   an applied entry moved has that entry retargeted (to = hub, source 'hub'); a use an 'ask' entry covers leaves it;
//   the others make entries { id, cat, role, prop, nodes, from, to, code: 'HUB', status: 'answered', source: 'hub' },
//   appended after `entries`. Colour and number (space, size, radius, border, opacity) roles take it.hub; Task 12 (user
//   2026-12-03): typography and shadow roles take it.hubValue (ds.mjs: the hub value resolved from the hub tokens; type
//   { family, size, weight, style, lineHeight, letterSpacing, transform }, shadow: box-shadow CSS in Chrome's computed
//   form): a type use gets one entry per field that differs (props fontFamily, fontSize, fontWeight, letterSpacing,
//   fontStyle, textTransform per run, lineHeight per node; an applied entry on that field is retargeted even when the
//   hub value is the source one; review I1, user 2026-12-03 "áp luôn": font style and text transform are applied like
//   the rest, no exception keeps the app value), a shadow use one entry (prop shadow). A typography / shadow win whose
//   hub value does not read (no hubValue) goes to pending with reason 'unreadable' (listed, never silent); any other role
//   whose uses cannot take the value is returned in `override` (ds.mjs writes the hub value into the merged token
//   instead). Every item when figma (a Figma-source app: the hub value is not applied to its nodes, §15.3) goes to
//   pending [{ item, path?, from, to, reason: 'figma-source' }].
//   retargeted = { [question key]: hub value } of the answered entries retargeted; settled = { [question key]: hub value } of the
//   questions whose ask entries lost every node to the hub.
// Before every code: R67, a use marked `noise` by inventory (space / size / radius under 0.5 px, a rounding residue
// of the measured geometry) is skipped and counted as NOISE; it never takes part in a role majority.
// Not normalised in plan 2: shadow, opacity, icon glyph font size, type family / weight / style / letter spacing /
// transform. A use with tokenMismatch (inventory R64) is treated as having no token, except R79: a colour (hex) is
// named when any of its uses has a token OR a tokenMismatch (a variable scoped lower down, `.dark { --fg: ... }`,
// resolves to the use's colour while its :root value differs), so it never merges automatically (no COLOR_DE1): a
// COLOR_NEAR question at most.
import { parseColor, deltaE2000 } from './color.mjs';
import { cmpNodeId } from './inventory.mjs';
import { useKey } from './tokens.mjs';
import { stripAppPrefix } from './hub-compare.mjs';

const EPS = 0.01;
const SQUASH_PX = 0.75;
const FRAMES = [16, 20, 24];
const SNAP = 0.05; // R69
const ICON_MAX = 32; // R71
const MAJORITY_PX = 4; // R73
const snap = (v) => (Math.abs(v - Math.round(v)) <= SNAP + 1e-9 ? Math.round(v) : v);
const GRID_CATS = new Set(['space', 'size', 'radius']);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const r2 = (v) => Math.round(v * 100) / 100;
const onGrid = (v) => Math.abs(v - 4 * Math.round(v / 4)) < EPS;
const isInt = (v) => Math.abs(v - Math.round(v)) < EPS;
const inFrames = (v) => FRAMES.some((f) => Math.abs(f - v) < EPS);

// nearest candidate, tie -> larger
function nearest(v, cands) {
  let best = null;
  for (const c of [...cands].sort((a, b) => a - b)) {
    if (best === null || Math.abs(c - v) <= Math.abs(best - v) + 1e-9) best = c;
  }
  return best;
}
const grid4Of = (v) => { const lo = Math.floor(v / 4) * 4; return lo <= 0 ? [4] : [lo, lo + 4]; };

function fnv(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

const nodeSig = (role) => String(role).split('|').slice(2).join('|');
const cmpUse = (a, b) => cmpStr(String(a.screen), String(b.screen)) || cmpNodeId(a.node, b.node) || cmpStr(a.cat, b.cat) ||
  cmpStr(a.prop, b.prop) || (a.run ?? -1) - (b.run ?? -1) || cmpStr(JSON.stringify(a.value ?? null), JSON.stringify(b.value ?? null));

export function normalize(inv, rules = { version: 1, answers: {} }, opts = {}) {
  const answers = (rules && rules.answers) || {};
  // plan 14: colours of the shared design system (only with --shared); none: the 0.11.1 run
  const hubColors = [...new Set(((opts && opts.hub && opts.hub.colors) || []).filter((h) => typeof h === 'string'))].sort(cmpStr);
  const uses = [...((inv && inv.uses) || [])].sort(cmpUse);
  const counts = {};
  let unparsed = 0;
  const keep = (code) => { counts[code] = (counts[code] || 0) + 1; };
  const questions = new Map(); // key -> question
  const pending = []; // decisions: { u, cat, role, prop, from, code, target, qkey?, rkey?, bulk?, auto?, keepOpt?, map?, node }
  const roleKeys = new Map(); // per-role key -> options (read, never listed)
  const bulks = new Map(); // project key -> { code, nodes }

  // text: a string or a function of the question (its roles / nodes are only known at the end)
  const ask = (key, cat, code, text, options, def, grouped = true) => {
    if (!questions.has(key)) questions.set(key, { key, cat, code, text, options, default: def, nodes: new Set(), roles: grouped ? new Set() : null });
    return key;
  };
  const decide = (d) => {
    if (d.rkey) roleKeys.set(d.rkey, questions.get(d.qkey).options);
    if (d.bulk) {
      const b = bulks.get(d.bulk) || { code: d.code, nodes: new Set() };
      b.nodes.add(`${d.u.screen}|${d.u.node}`);
      bulks.set(d.bulk, b);
    }
    pending.push(d);
  };
  // R96: project.grid4 is a setting, not a question: 'keep' (default: no grid question at all) or 'ask-each'
  const GRID_Q = 'project.grid4';
  if (answers[GRID_Q] !== undefined && !['keep', 'ask-each'].includes(answers[GRID_Q])) {
    throw new Error(`rules: answer ${JSON.stringify(answers[GRID_Q])} for "${GRID_Q}" is not "keep" or "ask-each"${answers[GRID_Q] === 'accept-all' ? ' (accept-all was removed in R96: the grid is never applied in bulk)' : ''}`);
  }
  const gridOn = answers[GRID_Q] === 'ask-each';
  // R97: answers that moved sizes in bulk are gone (ICON_FRAME, TYPE_SCALE): each size is its own question. The keep
  // answers ('ask-each', 'no') are still read; the old bulk answers throw so the change is never silent.
  const REMOVED = { 'project.iconFrame': ['ask-each', 'accept-all'], 'project.typeScale': ['no', 'yes'] };
  for (const [k, [ok, gone]] of Object.entries(REMOVED)) {
    if (answers[k] !== undefined && answers[k] !== ok) throw new Error(`rules: answer ${JSON.stringify(answers[k])} for "${k}" was removed in R97${answers[k] === gone ? ` (${k === 'project.iconFrame' ? 'icon sizes' : 'font sizes'} are never moved in bulk: answer each question, or delete the key)` : ''}`);
  }
  const BULK = { COLOR_NEAR: 'project.colorNear', SRC_SQUASH: 'project.srcSquash' };
  const BULK_CAT = { COLOR_NEAR: 'color', SRC_SQUASH: 'size' };
  const BULK_TEXT = {
    COLOR_NEAR: (n) => `Merge every near colour (ΔE2000 < 3) into its proposed more frequent colour (${n} colour question(s)) without asking each one?`,
    SRC_SQUASH: (n) => `Keep the declared (larger) size at both widths for every squashed icon or image (${n} question(s)) without asking each one?`,
  };
  const roleSummary = (q) => {
    const sigs = [...q.roles].map((r) => { const [, prop, ...rest] = String(r).split('|'); return `${prop} on ${rest.join('|')}`; }).sort(cmpStr);
    return sigs.length === 1 ? sigs[0] : `${sigs.length} roles, e.g. ${sigs[0]}`;
  };
  const nodeOf = (u, withRun) => (withRun && u.run !== undefined ? { screen: u.screen, node: u.node, run: u.run } : { screen: u.screen, node: u.node });

  // ---------- numbers: space, size, radius, border, icon width/height ----------
  const numeric = uses.filter((u) => ['space', 'size', 'radius', 'border'].includes(u.cat) || (u.cat === 'icon' && u.prop !== 'fontSize'));
  const axisOf = (u) => (u.prop === 'width' ? 0 : 1);
  // R74: the natural size of an icon axis the spec made flexible, when flex-shrink squashed it at one width only
  const squashedNatural = (u) => {
    if (typeof u.natural !== 'number' || !Array.isArray(u.sizes)) return null;
    const a = u.sizes[axisOf(u)], b = u.sizes[axisOf(u) + 2];
    return Math.abs(a - b) > SQUASH_PX && Math.min(a, b) < u.natural - SQUASH_PX ? u.natural : null;
  };
  const stable = (u) => !Array.isArray(u.sizes) || Math.abs(u.sizes[axisOf(u)] - u.sizes[axisOf(u) + 2]) <= SQUASH_PX;
  const scaleValue = (u, v) => (u.cat === 'icon' ? inFrames(v) : u.cat === 'radius' ? v <= 2 || onGrid(v) : onGrid(v));
  const inScale = (u) => {
    const v = snap(u.value);
    if (u.cat === 'border') return true;
    if (u.cat === 'radius' && v <= 2) return true;
    if (u.cat === 'size' && u.img) return stable(u);
    if (u.cat === 'icon') return inFrames(v) && stable(u);
    return onGrid(v);
  };
  const byRole = new Map();
  for (const u of numeric) if (typeof u.value === 'number' && !u.noise) {
    const m = byRole.get(u.role) || new Map();
    const sv = snap(u.value);
    m.set(sv, (m.get(sv) || 0) + 1);
    byRole.set(u.role, m);
  }
  const majorityOf = (role) => {
    const m = byRole.get(role); if (!m) return null;
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    for (const [v, n] of m) if (n * 2 > total) return v;
    return null;
  };

  for (const u of numeric) {
    if (u.oneWidth) counts.oneWidthSkipped = (counts.oneWidthSkipped || 0) + 1;
    if (u.noise) { keep('NOISE'); continue; }
    if (u.flex) { keep('FLEX'); continue; }
    if (typeof u.value !== 'number') { unparsed++; continue; }
    if (u.token) { keep('TOKEN'); continue; }
    if (u.derived) { keep('DERIVED'); continue; } // R84
    if (u.rel !== undefined) { keep('RELATIVE'); continue; } // R96: written as % / calc() of its box
    if (u.cat === 'icon' && u.fixed === false) {
      const nat = squashedNatural(u); // R74
      if (nat === null) { keep('FLEX'); continue; }
      squash(u, nat);
      continue;
    }
    if (u.cat === 'radius' && u.pill) { keep('PILL'); continue; } // R70
    const illustration = u.cat === 'icon' && snap(u.box ? Math.max(...u.box) : u.value) > ICON_MAX; // R71
    if (illustration && stable(u)) { keep('ILLUSTRATION'); continue; }
    if (u.cat === 'size' && !u.img && snap(u.value) <= 2) { keep('HAIRLINE'); continue; } // R87
    if (!illustration && inScale(u)) { keep('IN_SCALE'); continue; }
    if (u.cat === 'space' && u.border > 0 && u.value - u.border > -EPS && onGrid(snap(u.value - u.border))) { keep('BORDER_INSET'); continue; } // R86
    const v = u.value, sv = snap(v);
    const base = { u, cat: u.cat, role: u.role, prop: u.prop, from: v, node: nodeOf(u, false) };
    const majorityCat = GRID_CATS.has(u.cat) ? !(u.cat === 'size' && u.img) : u.cat === 'icon' && !illustration;
    if (majorityCat) {
      const maj = majorityOf(u.role);
      if (maj !== null && Math.abs(maj - sv) > EPS && Math.abs(maj - sv) <= MAJORITY_PX + EPS && scaleValue(u, maj)) {
        // R97: a question, not an automatic change: the odd value may be a variant of the component (a card with a
        // larger radius on one screen) as well as a slip. Default keep; the answer applies to every role it covers.
        const key = ask(`major|${u.cat}|${sv}|${maj}`, u.cat, 'ROLE_MAJORITY',
          (q) => `${u.cat} ${sv} px (${roleSummary(q)}) differs from the ${maj} px most uses of the same element have: a variant (keep, default) or a slip (use ${maj} px)?`,
          [sv, maj], sv);
        decide({ ...base, code: 'ROLE_MAJORITY', target: maj, qkey: key, rkey: `major|${u.role}|${v}`, keepOpt: sv, map: (a) => Number(a) });
        continue;
      }
    }
    if (GRID_CATS.has(u.cat) && !(u.cat === 'size' && u.img)) {
      // R96: the 4 px grid is opt-in (project.grid4 'ask-each') and only for layout: spacing and the size of a frame
      // with children. A corner radius or the size of a leaf shape (a dot, a check box, a badge) is a detail of its
      // component, never moved to the grid. Every question keeps the value by default: a move needs an answer.
      if (!gridOn || u.cat === 'radius' || (u.cat === 'size' && u.leaf)) { keep('OFF_GRID'); continue; }
      const nb = grid4Of(sv);
      const key = ask(`grid4|${u.cat}|${sv}`, u.cat, 'GRID4',
        (q) => `${u.cat} ${sv} px (${roleSummary(q)}) is off the 4 px grid: keep it (default) or move it to ${nb.join(' or ')} px?`,
        [sv, ...nb], sv);
      decide({ ...base, code: 'GRID4', target: sv, qkey: key, rkey: `grid4|${u.role}|${v}`, keepOpt: sv, map: (a) => Number(a) });
      continue;
    }
    if (u.cat === 'icon' && !illustration && !inFrames(sv)) {
      const p = nearest(sv, FRAMES);
      // R97: default keep and no bulk answer: a larger icon grows a button that hugs it (a 22 px icon at 24 px makes a
      // 50 px round button 52 px)
      const key = ask(`icon|${sv}`, 'icon', 'ICON_FRAME', `Icons drawn at ${sv} px are not on a 16, 20 or 24 px frame: keep ${sv} px (default) or use ${p} px? A larger icon grows a button that hugs it.`, [sv, ...FRAMES.filter((f) => f !== sv)], sv);
      decide({ ...base, code: 'ICON_FRAME', target: p, qkey: key, keepOpt: sv, map: (a) => Number(a) });
      continue;
    }
    // unstable icon (in frames) or image: SRC_SQUASH (R65)
    const ax = axisOf(u);
    squash(u, Math.max(u.sizes[ax], u.sizes[ax + 2]));
  }
  function squash(u, declared) {
    const v = u.value, p = r2(declared), sig = nodeSig(u.role);
    const fixed = u.fixed === false ? 'a size the spec made flexible' : 'a FIXED size';
    const key = ask(`squash|${u.cat}|${v}|${p}`, u.cat, 'SRC_SQUASH',
      (q) => `${u.cat === 'icon' ? 'An icon' : 'An image'} ${v} px (${roleSummary(q)}) has ${fixed} but measures differently at widths A and B (flex-shrink): keep its declared ${p} px at both widths?`,
      ['declared', 'keep'], 'declared');
    decide({ u, cat: u.cat, role: u.role, prop: u.prop, from: v, node: nodeOf(u, false), code: 'SRC_SQUASH', target: p, qkey: key, rkey: `squash|${sig}`, bulk: BULK.SRC_SQUASH, keepOpt: 'keep', map: () => p });
  }

  // ---------- type: font size (TYPE_SCALE), line height (LINE_HEIGHT_INT) ----------
  const types = uses.filter((u) => u.cat === 'type');
  const rolesBySize = new Map(), sizesByRole = new Map();
  for (const u of types) {
    const s = u.value && u.value.size; if (typeof s !== 'number') continue;
    (rolesBySize.get(s) || rolesBySize.set(s, new Set()).get(s)).add(u.role);
    (sizesByRole.get(u.role) || sizesByRole.set(u.role, new Set()).get(u.role)).add(s);
  }
  const scale = [...rolesBySize].filter(([, r]) => r.size >= 2).map(([s]) => s).sort((a, b) => a - b);
  const scaleSet = new Set(scale);
  const LH_Q = 'project.lineHeightInt';
  const typeDecisions = [], lhDecisions = [];
  const lhSeen = new Set();
  for (const u of types) {
    const tk = u.tokens || {};
    const s = u.value && u.value.size;
    if (typeof s !== 'number') unparsed++;
    else if (tk.size) keep('TOKEN');
    else if (!scale.length || scaleSet.has(s)) keep('IN_SCALE');
    else {
      // R97: never more than 2 px away, even inside its own role (a 68 px figure was proposed 14 px)
      const near = (xs) => { const n = xs.length ? nearest(s, xs) : null; return n !== null && Math.abs(n - s) <= 2 + 1e-9 ? n : null; };
      const t = near([...(sizesByRole.get(u.role) || [])].filter((x) => scaleSet.has(x))) ?? near(scale);
      if (t === null) keep('IN_SCALE');
      else {
        const key = ask(`type|${s}|${t}`, 'type', 'TYPE_SCALE',
          (q) => `Font size ${s} px (${roleSummary(q)}) is not on the type scale ${scale.join(', ')} px: keep it (default) or use ${t} px? Text in a fixed box (a badge) may no longer fit.`,
          [s, t], s);
        typeDecisions.push({ u, cat: 'type', role: u.role, prop: 'fontSize', from: s, code: 'TYPE_SCALE', target: t, qkey: key, node: nodeOf(u, true), keepOpt: s, map: (a) => Number(a) });
      }
    }
    // line height is per node: one decision per node and value
    const lh = u.value && u.value.lineHeight;
    const k = `${u.screen}|${u.node}|${lh}`;
    if (lhSeen.has(k)) continue;
    lhSeen.add(k);
    if (typeof lh !== 'number') unparsed++;
    else if (tk.lineHeight) keep('TOKEN');
    else if (isInt(lh)) keep('IN_SCALE');
    else {
      const t = Math.round(lh);
      lhDecisions.push({ u, cat: 'type', role: u.role, prop: 'lineHeight', from: lh, code: 'LINE_HEIGHT_INT', target: t, qkey: LH_Q, node: nodeOf(u, false), keepOpt: 'no', map: () => t });
    }
  }
  if (lhDecisions.length) {
    ask(LH_Q, 'type', 'LINE_HEIGHT_INT', `Round ${new Set(lhDecisions.map((d) => d.from)).size} fractional line height(s) to whole px?`, ['yes', 'no'], 'no', false);
  }
  typeDecisions.forEach(decide); lhDecisions.forEach(decide);

  // ---------- colours, per distinct hex ----------
  const colors = uses.filter((u) => u.cat === 'color');
  const hexes = new Map(); // hex -> { hex, n, roles, named, alpha, lab }
  for (const u of colors) {
    if (typeof u.value !== 'string') continue;
    const h = hexes.get(u.value) || { hex: u.value, n: 0, roles: new Set(), named: false, alpha: u.value.length === 9 ? u.value.slice(7) : 'ff' };
    h.n++; h.roles.add(u.role); if (u.token || u.tokenMismatch) h.named = true; // R79
    hexes.set(u.value, h);
  }
  const order = [...hexes.values()].sort((a, b) => b.n - a.n || cmpStr(a.hex, b.hex));
  const parsed = new Map(order.map((h) => [h.hex, parseColor(h.hex)]));
  const moved = new Set(); // hexes with a use that moves (auto, or answered to another colour): not merge targets
  const colorFate = new Map(); // hex -> { de1: {to, roles}, near: {to, de} }
  order.forEach((X, i) => {
    const cands = order.slice(0, i).filter((Y) => Y.alpha === X.alpha && !moved.has(Y.hex))
      .map((Y, j) => ({ Y, j, de: deltaE2000(parsed.get(X.hex), parsed.get(Y.hex)) }));
    const best = (list) => list.sort((a, b) => a.de - b.de || a.j - b.j)[0] || null;
    const fate = {};
    if (!X.named) {
      const d1 = best(cands.filter((c) => c.de < 1 && !c.Y.named && [...X.roles].some((r) => c.Y.roles.has(r))));
      if (d1) fate.de1 = { to: d1.Y.hex, roles: d1.Y.roles };
    }
    const near = best(cands.filter((c) => c.de < 3));
    if (near) fate.near = { to: near.Y.hex, de: near.de, named: X.named || near.Y.named };
    // plan 14 HUB_NEAR: a colour near (ΔE2000 < 3, same alpha) a colour of the shared design system it is not
    if (hubColors.length && !hubColors.includes(X.hex)) {
      const hb = hubColors.map((h, j) => ({ h, j, c: parseColor(h) })).filter((x) => x.c.unparsed === undefined && (x.h.length === 9 ? x.h.slice(7) : 'ff') === X.alpha)
        .map((x) => ({ ...x, de: deltaE2000(parsed.get(X.hex), x.c) })).filter((x) => x.de < 3).sort((a, b) => a.de - b.de || a.j - b.j)[0];
      if (hb) fate.hub = { to: hb.h, de: hb.de };
    }
    colorFate.set(X.hex, fate);
    const untok = colors.filter((u) => u.value === X.hex && !u.token);
    const autoMoves = fate.de1 && untok.some((u) => fate.de1.roles.has(u.role));
    const nearRest = fate.near && untok.some((u) => !(fate.de1 && fate.de1.roles.has(u.role)));
    const nearKey = nearRest ? `color|${X.hex}|${fate.near.to}` : null;
    const nearAnswer = nearKey ? answers[nearKey] : undefined;
    const nearMoves = nearKey && (nearAnswer !== undefined ? String(nearAnswer) === fate.near.to : answers[BULK.COLOR_NEAR] === 'accept-all');
    const hubKey = fate.hub && untok.some((u) => !(fate.de1 && fate.de1.roles.has(u.role))) ? `hub|color|${X.hex}|${fate.hub.to}` : null;
    const hubMoves = hubKey && answers[hubKey] !== undefined && String(answers[hubKey]) === fate.hub.to;
    if (autoMoves || nearMoves || hubMoves) moved.add(X.hex);
  });
  for (const u of colors) {
    if (typeof u.value !== 'string') { unparsed++; continue; }
    if (u.token) { keep('TOKEN'); continue; }
    const fate = colorFate.get(u.value) || {};
    const base = { u, cat: 'color', role: u.role, prop: u.prop, from: u.value, node: nodeOf(u, true) };
    if (fate.de1 && fate.de1.roles.has(u.role)) { decide({ ...base, code: 'COLOR_DE1', target: fate.de1.to, auto: true }); continue; }
    if (fate.hub) {
      const { to, de } = fate.hub;
      const key = ask(`hub|color|${u.value}|${to}`, 'color', 'HUB_NEAR',
        `${u.value} is ${de.toFixed(2)} ΔE from ${to} of the shared design system: use the shared colour (recommended) or keep ${u.value}?`, [to, u.value], to);
      questions.get(key).recommended = to;
      decide({ ...base, code: 'HUB_NEAR', target: to, qkey: key, keepOpt: u.value, map: (a) => String(a) });
      continue;
    }
    if (fate.near) {
      const { to, de, named } = fate.near;
      const why = named ? ' (a named colour is involved)' : ' in another role';
      const key = ask(`color|${u.value}|${to}`, 'color', 'COLOR_NEAR',
        `${u.value} is ${de.toFixed(2)} ΔE from the more frequent ${to}${why}: merge it into ${to}?`, [to, u.value], to);
      decide({ ...base, code: 'COLOR_NEAR', target: to, qkey: key, bulk: BULK.COLOR_NEAR, keepOpt: u.value, map: (a) => String(a) });
      continue;
    }
    keep('IN_SCALE');
  }

  // ---------- project questions (R68) ----------
  for (const [key, b] of [...bulks].sort((x, y) => cmpStr(x[0], y[0]))) {
    const n = new Set(pending.filter((d) => d.bulk === key).map((d) => d.qkey)).size;
    ask(key, BULK_CAT[b.code], b.code, BULK_TEXT[b.code](n), ['accept-all', 'ask-each'], 'ask-each', false);
    const q = questions.get(key);
    q.project = true;
    for (const x of b.nodes) q.nodes.add(x);
  }

  // ---------- answers ----------
  const pick = (key, options) => {
    const a = answers[key];
    const opt = options.find((o) => String(o) === String(a));
    if (opt === undefined) throw new Error(`rules: answer ${JSON.stringify(a)} for "${key}" is not one of ${options.map((o) => JSON.stringify(o)).join(', ')}`);
    return opt;
  };
  for (const [key, q] of questions) if (key in answers) q.answered = pick(key, q.options);
  const roleAnswer = new Map();
  for (const [key, options] of roleKeys) if (key in answers) roleAnswer.set(key, pick(key, options));
  const stale = Object.keys(answers).filter((k) => !questions.has(k) && !roleKeys.has(k) && k !== GRID_Q && !(k in REMOVED)).sort(cmpStr);
  // per-role key > group key > project key (accept-all) > none
  const resolve = (d) => {
    if (d.rkey && roleAnswer.has(d.rkey)) return { a: roleAnswer.get(d.rkey) };
    const q = questions.get(d.qkey);
    if (q.answered !== undefined) return { a: q.answered };
    if (d.bulk && questions.get(d.bulk).answered === 'accept-all') return { proposal: true };
    return null;
  };

  // ---------- group decisions into entries ----------
  const groups = new Map();
  for (const d of pending) {
    let status, to;
    if (d.auto) { status = 'auto'; to = d.target; } else {
      const q = questions.get(d.qkey);
      q.nodes.add(`${d.u.screen}|${d.u.node}`);
      if (q.roles) q.roles.add(d.role);
      const r = resolve(d);
      if (r === null) { status = 'ask'; to = d.from; q.open = true; } else if (r.proposal) {
        to = d.target;
        status = 'answered';
      } else {
        if (String(r.a) === String(d.keepOpt)) { keep(d.code); continue; }
        to = d.map(r.a);
        status = 'answered';
      }
    }
    const gk = JSON.stringify([d.cat, d.role, d.prop, d.from, d.code, d.target, status]);
    let g = groups.get(gk);
    if (!g) {
      g = { cat: d.cat, role: d.role, prop: d.prop, nodes: [], from: d.from, to, code: d.code, status };
      if (!d.auto) { g.proposal = d.target; g.question = d.qkey; }
      groups.set(gk, g);
    }
    if (!g.nodes.some((n) => n.screen === d.node.screen && n.node === d.node.node && n.run === d.node.run)) g.nodes.push(d.node);
  }
  const cmpNode = (a, b) => cmpStr(String(a.screen), String(b.screen)) || cmpNodeId(a.node, b.node) || (a.run ?? -1) - (b.run ?? -1);
  const entries = [...groups.values()].map((g) => ({ ...g, nodes: g.nodes.sort(cmpNode) }))
    .sort((a, b) => cmpStr(a.cat, b.cat) || cmpStr(a.prop, b.prop) || cmpStr(a.role, b.role) ||
      cmpStr(JSON.stringify(a.from), JSON.stringify(b.from)) || cmpStr(a.code, b.code) || cmpStr(JSON.stringify(a.to), JSON.stringify(b.to)));
  const ids = new Set();
  const out = entries.map((e) => {
    let id = fnv(`${e.cat}|${e.role}|${e.prop}|${e.from}`);
    if (ids.has(id)) id = fnv(`${e.cat}|${e.role}|${e.prop}|${e.from}|${e.code}|${e.proposal ?? e.to}|${e.status}`);
    ids.add(id);
    const o = { id, cat: e.cat, role: e.role, prop: e.prop, nodes: e.nodes, from: e.from, to: e.to, code: e.code, status: e.status };
    if (e.proposal !== undefined) { o.proposal = e.proposal; o.question = e.question; }
    return o;
  });

  const qs = [...questions.values()].sort((a, b) => cmpStr(a.key, b.key)).map((q) => {
    const text = typeof q.text === 'function' ? q.text(q) : q.text;
    const o = { key: q.key, cat: q.cat, code: q.code, text, options: q.options, default: q.default, affects: q.nodes.size };
    if (q.roles) o.roles = [...q.roles].sort(cmpStr);
    if (q.recommended !== undefined) o.recommended = q.recommended;
    if (q.answered !== undefined) o.answered = q.answered;
    else if (!q.open && !q.project) o.resolved = true;
    return o;
  });
  const sortedCounts = Object.fromEntries(Object.keys(counts).sort(cmpStr).map((k) => [k, counts[k]]));
  return { entries: out, questions: qs, counts: sortedCounts, unparsed, stale };
}

// plan 14 (spec §13 "the hub wins"): normalisation entries that give the uses of an app role token the value of the
// shared design system. See hubEntries in the header.
const HUB_NUM = new Set(['space', 'size', 'radius', 'border', 'opacity']);
// type entry prop, type value key, per run (else per node, as the line height entries of TYPE)
const TYPE_FIELDS = [['fontFamily', 'family', true], ['fontSize', 'size', true], ['fontWeight', 'weight', true], ['letterSpacing', 'letterSpacing', true], ['fontStyle', 'style', true],
  ['textTransform', 'transform', true], ['lineHeight', 'lineHeight', false]];
const TYPE_UNSET = { letterSpacing: 0, style: 'normal', transform: 'none' }; // inventory's value of an unset field
export function hubEntries({ inv, entries = [], map = {}, tokens = {}, wins = [], app, figma = false } = {}) {
  const pathOf = new Map();
  const walk = (g, p) => {
    for (const [k, v] of Object.entries(g || {})) {
      if (k.startsWith('$') || !v || typeof v !== 'object') continue;
      if ('$value' in v) { const path = `${p}.${k}`; const id = `role:${stripAppPrefix(path, app)}`; if (!pathOf.has(id)) pathOf.set(id, path); } else walk(v, `${p}.${k}`);
    }
  };
  walk(tokens.role, 'role');
  const out = entries.map((e) => ({ ...e, nodes: [...e.nodes] }));
  const idx = new Map();
  for (const e of out) for (const n of e.nodes) idx.set(JSON.stringify([n.screen, n.node, n.run ?? null, e.cat, e.prop, e.role, e.from]), e);
  const groups = new Map(), pending = [], override = [], retargeted = {}, emptied = new Map();
  // one field of one use to the hub value (always: colour / number; type fields only when they differ or an applied
  // entry moved them)
  const take = (u, prop, run, from, to, always) => {
    const e = idx.get(JSON.stringify([u.screen, u.node, run ?? null, u.cat, prop, u.role, from]));
    if (e && (e.status === 'auto' || e.status === 'answered')) { e.to = to; e.source = 'hub'; if (e.question) retargeted[e.question] = to; return; }
    if (e) { e.nodes = e.nodes.filter((n) => !(n.screen === u.screen && n.node === u.node && (n.run ?? null) === (run ?? null))); if (e.question) emptied.set(e.question, to); }
    if (!always && from === to) return;
    const gk = JSON.stringify([u.cat, u.role, prop, from]);
    const g = groups.get(gk) || groups.set(gk, { cat: u.cat, role: u.role, prop, nodes: [], from, to }).get(gk);
    const n = run !== undefined ? { screen: u.screen, node: u.node, run } : { screen: u.screen, node: u.node };
    if (!g.nodes.some((x) => x.screen === n.screen && x.node === n.node && x.run === n.run)) g.nodes.push(n);
  };
  for (const it of [...wins].sort((a, b) => cmpStr(a.id, b.id))) {
    const path = pathOf.get(it.id);
    const uses = path ? ((inv && inv.uses) || []).filter((u) => map[useKey(u)] === path).sort(cmpUse) : [];
    if (figma) { pending.push({ item: it.id, ...(path ? { path } : {}), from: it.app, to: it.hub, reason: 'figma-source' }); continue; }
    const hv = it.hubValue;
    const isType = uses.length && uses.every((u) => u.cat === 'type'), isShadow = uses.length && uses.every((u) => u.cat === 'shadow');
    if (isType || isShadow) {
      const ok = isShadow ? typeof hv === 'string' && uses.every((u) => typeof u.value === 'string')
        : !!hv && typeof hv === 'object' && uses.every((u) => u.value && typeof u.value === 'object');
      if (!ok) { pending.push({ item: it.id, path, from: it.app, to: it.hub, reason: 'unreadable' }); continue; }
      for (const u of uses) {
        if (isShadow) { take(u, 'shadow', undefined, u.value, hv, false); continue; }
        for (const [prop, key, perRun] of TYPE_FIELDS) take(u, prop, perRun ? u.run : undefined, u.value[key] ?? TYPE_UNSET[key], hv[key], false);
      }
      continue;
    }
    const kindOk = uses.length && uses.every((u) => (u.cat === 'color' && typeof u.value === 'string' && /^#[0-9a-f]{6,8}$/.test(String(it.hub)))
      || (HUB_NUM.has(u.cat) && typeof u.value === 'number' && Number.isFinite(Number(it.hub))));
    if (!kindOk) { override.push(it); continue; }
    for (const u of uses) take(u, u.prop, u.cat === 'color' ? u.run : undefined, u.value, u.cat === 'color' ? String(it.hub) : Number(it.hub), true);
  }
  const cmpNode = (a, b) => cmpStr(String(a.screen), String(b.screen)) || cmpNodeId(a.node, b.node) || (a.run ?? -1) - (b.run ?? -1);
  const added = [...groups.values()].map((g) => ({ id: fnv(`hub|${g.cat}|${g.role}|${g.prop}|${g.from}`), cat: g.cat, role: g.role, prop: g.prop,
    nodes: g.nodes.sort(cmpNode), from: g.from, to: g.to, code: 'HUB', status: 'answered', source: 'hub' }))
    .sort((a, b) => cmpStr(a.cat, b.cat) || cmpStr(a.prop, b.prop) || cmpStr(a.role, b.role) || cmpStr(JSON.stringify(a.from), JSON.stringify(b.from)));
  const kept = out.filter((e) => e.nodes.length);
  // a question whose ask entries the hub took over entirely is settled (no node waits for its answer any more)
  const settled = Object.fromEntries([...emptied].filter(([k]) => !kept.some((e) => e.status === 'ask' && e.question === k)).sort((a, b) => cmpStr(a[0], b[0])));
  return { entries: [...kept, ...added], pending, override, retargeted, settled };
}
