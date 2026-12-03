#!/usr/bin/env node
// Lint cases.md before approval (step 4) and before running (step 7: --require-approval).
//
//   node lint-cases.mjs W/cases.md [--require-approval] [--no-next]
// No errors → also prints what to read now (next.mjs) for that work folder.
// The UI column and frame anchors are checked against design-data.json (contracts.config.json paths.designData).
// Exit 1 on errors. Warnings do not fail.
import path from "node:path";
import { printNext } from "./parsers.mjs";
import { lintCases } from "./cases-check.mjs";
import { findDesignData } from "./design-data.mjs";

const file = process.argv[2];
const requireApproval = process.argv.includes("--require-approval");
if (!file) {
  console.error("usage: lint-cases.mjs <cases.md> [--require-approval]");
  process.exit(2);
}
const { spec, errors, warns } = lintCases(file, { requireApproval, design: findDesignData(path.dirname(path.resolve(file))) });

for (const w of warns) console.log(`warn  ${w}`);
for (const e of errors) console.log(`ERROR ${e}`);
console.log(`[vuong-test] ${spec.cases.length} cases, ${spec.notCovered.length} not covered, ${errors.length} errors, ${warns.length} warnings`);
if (!errors.length) printNext(path.dirname(path.resolve(file)), process.argv);
process.exit(errors.length ? 1 : 0);
