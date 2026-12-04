// Choices kept across runs (plan 14 Task 6, spec §7.2, rulings R14-2 / R14-4). Pure but for the two file functions.
//
// <app out>/vd-shared-choices.json (CHOICES_FILE) = { v: 1, choices: { [item id]: { value, hub, choice, themes? } } }, written by
// the review page (Task 8) only. `value` = valueSig(item) (the app side of the compare Item: the token value, or a component's
// signature plus its state difference), `hub` = item.hub (hub value / signature, null for New), `themes` (Task 13, spec §13)
// = item.appModes, the app's own values of the hub's theme modes of a role at the choice (modes sorted; {} with none;
// every role item of both sides has it, other items have none).
// readChoices(path) -> { v: 1, choices } ({} when the file is missing or not usable).
// writeChoices(path, c) -> true when written, false when the bytes would not change. c = { v, choices } (or a bare map of
//   choices); ids sorted, JSON with 2 spaces and a final newline.
// valueSig(item) / choiceRecord(item, choice) -> what a saved choice stores.
// CHOICE_OPTIONS(item) -> the choice ids allowed for the item's group; CHOICE_DEFAULT(item) -> the default or undefined.
// themesKept(rec, item) -> false when the record has `themes` and, for a mode the hub has now (item.hubModes), the item's
//   appModes value differs from the record's (set, changed or gone: the app changed a theme value itself since the
//   choice: asked again, the hub does not win, ds.mjs).
// openItems(items, choices) -> the items still to decide: every item whose saved choice is missing, not allowed for its
//   group, made for another value / hub, or for other app theme values (themesKept) (it asks again, no choice applied);
//   each carries `default` (Same shared, New private, Different none).
// openCounts(items, choices) -> { decide, confirm } (final review I6): open items with no default / with a default.
// withDependencies(items, picks, components) -> { picks, added }: picks = { [item id]: choice }; components = { [name]:
//   enriched component } (template node tree { tag|t, kids, bind: { slot: token path } }, variants[].bind, bind). A component
//   picked `promote` or `edit-shared` forces `promote` on every New role / primitive token it binds (added = their ids, sorted); a token
//   already `promote` is not added again. Tokens bound by those tokens (role -> primitive) are not followed here.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const CHOICES_FILE = 'vd-shared-choices.json';
const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const OPTIONS = { same: ['shared', 'private'], new: ['private', 'promote'], diff: ['private', 'edit-shared'], states: ['merge-states', 'private', 'drop-states'] };
const DEFAULTS = { same: 'shared', new: 'private' };
const groupOf = (it) => (it.group === 'diff' && it.states ? 'states' : it.group);
export const CHOICE_OPTIONS = (it) => OPTIONS[groupOf(it)] || [];
export const CHOICE_DEFAULT = (it) => DEFAULTS[groupOf(it)];

export function valueSig(it) {
  return it.states ? `${it.app}|states:${JSON.stringify([it.states.appOnly || [], it.states.hubOnly || []])}` : String(it.app);
}
const sortedModes = (m) => Object.fromEntries(Object.keys(m).sort(cmp).map((k) => [k, m[k]]));
export const choiceRecord = (it, choice) => ({ value: valueSig(it), hub: it.hub ?? null, choice, ...(it.appModes ? { themes: sortedModes(it.appModes) } : {}) });
// Task 13: the app's own values of the hub's modes of the role NOW (item.hubModes) are those of the choice: a mode set in
// the app but not in the record, or in the record but changed / gone in the app, is a change. A mode only the app has is
// not compared. A record without `themes` (saved before Task 13) always matches (final review I1).
export const themesKept = (rec, it) => {
  if (!rec || rec.themes === undefined) return true;
  const r = rec.themes || {}, a = it.appModes || {};
  return Object.keys(it.hubModes || {}).every((m) => (r[m] ?? null) === (a[m] ?? null));
};

export function readChoices(path) {
  const empty = { v: 1, choices: {} };
  if (!existsSync(path)) return empty;
  try {
    const j = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
    return j && typeof j === 'object' && j.choices && typeof j.choices === 'object' && !Array.isArray(j.choices) ? { v: 1, choices: j.choices } : empty;
  } catch { return empty; }
}

export function writeChoices(path, c) {
  const map = c && c.choices && typeof c.choices === 'object' ? c.choices : c || {};
  const sorted = Object.fromEntries(Object.keys(map).sort(cmp).map((k) => [k, { value: map[k].value, hub: map[k].hub ?? null, choice: map[k].choice, ...(map[k].themes && typeof map[k].themes === 'object' ? { themes: sortedModes(map[k].themes) } : {}) }]));
  const text = `${JSON.stringify({ v: 1, choices: sorted }, null, 2)}\n`;
  if (existsSync(path) && readFileSync(path, 'utf8') === text) return false;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return true;
}

export function openItems(items, choices) {
  const saved = (choices && choices.choices) || choices || {};
  const out = [];
  for (const it of items) {
    const s = saved[it.id];
    if (s && s.value === valueSig(it) && (s.hub ?? null) === (it.hub ?? null) && CHOICE_OPTIONS(it).includes(s.choice) && themesKept(s, it)) continue;
    const d = CHOICE_DEFAULT(it);
    out.push(d === undefined ? { ...it } : { ...it, default: d });
  }
  return out;
}

// final review I6: the two numbers shared.json, shared.mjs and next.mjs report, as the review page counts them.
// openCounts(items, choices) -> { decide, confirm }: decide = open items with no default (Different, no valid saved
// answer: the page's "Needs your decision"); confirm = open items with a default (Same / New never saved for this value).
export function openCounts(items, choices) {
  const open = openItems(items, choices);
  const decide = open.filter((i) => i.default === undefined).length;
  return { decide, confirm: open.length - decide };
}

function bindsOf(c) {
  const out = new Set();
  const add = (b) => { for (const v of Object.values(b || {})) if (typeof v === 'string') out.add(v); };
  const walk = (n) => { if (!n || typeof n !== 'object') return; add(n.bind); for (const k of n.kids || []) walk(k); };
  add(c.bind);
  for (const v of c.variants || []) add(v.bind);
  walk(c.template);
  return out;
}

export function withDependencies(items, picks, components = {}) {
  const next = { ...picks };
  const added = [];
  const byId = new Map(items.map((i) => [i.id, i]));
  for (const [id, choice] of Object.entries(picks).sort((a, b) => cmp(a[0], b[0]))) {
    if ((choice !== 'promote' && choice !== 'edit-shared') || !id.startsWith('component:')) continue;
    const c = components[id.slice('component:'.length)];
    if (!c) continue;
    for (const p of bindsOf(c)) {
      const tok = byId.get(`role:${p}`) || items.find((i) => i.kind === 'primitive' && i.name === p);
      if (!tok || tok.group !== 'new' || next[tok.id] === 'promote') continue;
      next[tok.id] = 'promote';
      added.push(tok.id);
    }
  }
  return { picks: next, added: [...new Set(added)].sort(cmp) };
}
