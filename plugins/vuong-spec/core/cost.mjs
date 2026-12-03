#!/usr/bin/env node
// Cost of step 3. node cost.mjs add <part> --tokens <n> --minutes <m> [--round <r>] [--config spec.config.json]
//                 node cost.mjs show [--config spec.config.json]
// Keeps W/cost.json: tokens and minutes of each writer agent run, as the Agent tool reported them. Prints a table per
// part and the totals. Exit 0, 2 on usage errors.
import { existsSync } from 'node:fs';
import { cli, readJson, writeJson, wpath } from './lib.mjs';

cli(import.meta.url, { bool: [], value: ['config', 'tokens', 'minutes', 'round'] }, (a, cfg) => {
  const f = wpath(cfg, 'cost.json');
  const d = existsSync(f) ? readJson(f) : { runs: [] };
  const [cmd, part] = a._;
  if (cmd === 'add') {
    if (!part || a.tokens === undefined || a.minutes === undefined) { console.error('Cách dùng: node cost.mjs add <part> --tokens <n> --minutes <m> [--round <r>]'); return 2; }
    d.runs.push({ part, round: Number(a.round || 1), tokens: Number(a.tokens), minutes: Number(a.minutes) });
    writeJson(f, d);
  } else if (cmd !== 'show') { console.error('Cách dùng: node cost.mjs add|show …'); return 2; }
  console.log('| Phần | Vòng | Token | Phút |\n|---|---|---|---|');
  for (const r of d.runs) console.log(`| ${r.part} | ${r.round} | ${r.tokens} | ${r.minutes} |`);
  const t = d.runs.reduce((s, r) => s + r.tokens, 0), m = d.runs.reduce((s, r) => s + r.minutes, 0);
  console.log(`| Tổng | | ${t} | ${Math.round(m * 10) / 10} (cộng dồn; các phần chạy song song) |`);
  return 0;
});
