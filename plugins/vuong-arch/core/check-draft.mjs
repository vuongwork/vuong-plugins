#!/usr/bin/env node
// Writer's self check (step 3). node check-draft.mjs [--config arch.config.json]
// Lays W/draft.json over the previous solution (supplement mode) and runs every check the script can do without a
// model (core/draft.mjs checkSolution): 17 items + extra items each with one answer, references, numbers with a
// source, questions, ADR fields, profile, config keys, modules. Prints one line per problem: where (path in the
// draft) and why. Exit 0 = ĐẠT, 1 = problems, 2 = usage.
import { cli } from './lib.mjs';
import { checkWork } from './draft.mjs';

cli(import.meta.url, { bool: [], value: ['config'] }, (a, cfg) => {
  let r;
  try { r = checkWork(cfg); } catch (e) { console.error(e.message); return 2; }
  if (!r.problems.length) { console.log(`ĐẠT: ${Object.keys(r.solution.items).length} hạng mục, ${Object.keys(r.solution.adrs).length} ADR, ${Object.keys(r.solution.questions).length} câu hỏi.`); return 0; }
  console.log(`KHÔNG ĐẠT: ${r.problems.length} lỗi`);
  for (const p of r.problems) console.log(`- [${p.check}] ${p.where}: ${p.reason}`);
  return 1;
});
