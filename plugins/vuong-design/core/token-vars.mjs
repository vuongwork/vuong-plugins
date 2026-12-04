// CSS variables of a design system, checked against design-data (plan 11 Task 3, spec 6.1.3).
//
// varIndex(tokens) -> Map<CSS variable name, token path>   tokens = tokens.json (primitive / role / component groups).
//   Primitive and component tokens: cssVarName(path) (the rule of the css layer in tokens.mjs). Role tokens: their own
//   '--role-<name>' variable and every variable their $extensions['vuong-design'] carries: var, each value of vars,
//   each entry of aliases.
//   Plan 11 fix: every name of the root $extensions['vuong-design'].untokenised (tokens.mjs: a variable the ds saw on
//   a use that got no token) maps to the pseudo-path 'untokenised'.
// unresolvedVars(data, index) -> [{ name, nodes }]   variables in data.screens[].nodes[].tokens (every group) that the
//   index lacks, with the number of nodes using each; sorted by nodes descending, then name.
import { cssVarName } from './tokens.mjs';

const isToken = (o) => o && typeof o === 'object' && ('$value' in o || '$type' in o);

function* leaves(o, path) {
  if (!o || typeof o !== 'object') return;
  if (isToken(o)) { yield [path.join('.'), o]; return; }
  for (const [k, v] of Object.entries(o)) if (!k.startsWith('$')) yield* leaves(v, [...path, k]);
}

export function varIndex(tokens) {
  const idx = new Map();
  const add = (name, path) => { if (typeof name === 'string' && name && !idx.has(name)) idx.set(name, path); };
  for (const [path, t] of leaves(tokens || {}, [])) {
    const ext = (t.$extensions && t.$extensions['vuong-design']) || {};
    if (path.startsWith('role.')) {
      add(`--role-${cssVarName(path).slice(2)}`, path);
      add(ext.var, path);
      for (const v of Object.values(ext.vars || {})) add(v, path);
      for (const v of ext.aliases || []) add(v, path);
    } else add(cssVarName(path), path);
  }
  const vd = tokens && tokens.$extensions && tokens.$extensions['vuong-design'];
  for (const name of Object.keys((vd && vd.untokenised) || {})) add(name, 'untokenised');
  return idx;
}

export function unresolvedVars(data, index) {
  const count = new Map();
  for (const s of data.screens || []) for (const n of s.nodes || []) {
    const seen = new Set();
    for (const names of Object.values(n.tokens || {})) for (const v of names || []) if (!index.has(v)) seen.add(v);
    for (const v of seen) count.set(v, (count.get(v) || 0) + 1);
  }
  return [...count].map(([name, nodes]) => ({ name, nodes })).sort((a, b) => b.nodes - a.nodes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
