// apps.json rules of the shared design system hub (plan 14 R14-1, decision H).
//
// checkAppCode(code, apps, projectRel, prefixes) -> an error message, or null when the code is free to use.
//   apps: the entries of apps.json ([{ app, project, uses }]; the file object { v, apps } is accepted too);
//   projectRel: the path of the project file relative to the hub ('/' separators) of the app that asks;
//   prefixes: contractPrefixes(loadSchema('ids')). A contract ID prefix (any case) is refused (a screen code
//   with the app prefix would read as a contract ID); a code another project uses is refused naming both projects.
// registerApp(apps, { app, project, uses, hub }) -> the entries with this app added or replaced, sorted by app.
//   project: a path relative to the hub, or absolute together with `hub` (the hub folder): then it is stored relative
//   to the hub with '/' separators (the folder pair moves as a whole, spec §15.5). uses: { tokens: [path], components: [name] }.
//   Same shape in as out (array, or { v, apps }).
import path from 'node:path';

const list = (apps) => (Array.isArray(apps) ? apps : Array.isArray(apps?.apps) ? apps.apps : []);
const slash = (p) => String(p).split(path.sep).join('/').replace(/\\/g, '/');

export function checkAppCode(code, apps, projectRel, prefixes) {
  const up = String(code ?? '').toUpperCase();
  if (prefixes.includes(up)) {
    return `app code '${code}' is a contract ID prefix: a screen code with the app prefix (${code}-S1) would read as a contract ID`;
  }
  const other = list(apps).find((a) => a.app === code && a.project !== projectRel);
  if (other) return `app code '${code}' is already used by ${other.project} in this shared design system; this project is ${projectRel}`;
  return null;
}

export function registerApp(apps, { app, project, uses, hub } = {}) {
  let rel = slash(project);
  if (hub && path.isAbsolute(project)) rel = slash(path.relative(hub, project));
  const entry = { app, project: rel, uses: { tokens: [...(uses?.tokens ?? [])], components: [...(uses?.components ?? [])] } };
  const out = list(apps).filter((a) => a.app !== app).concat(entry).sort((a, b) => (a.app < b.app ? -1 : a.app > b.app ? 1 : 0));
  return Array.isArray(apps) || !apps ? out : { ...apps, apps: out };
}
