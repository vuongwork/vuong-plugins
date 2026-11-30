#!/usr/bin/env node
// Static checks on test files (any language): fixed waits, swallowed waits, hard-coded secrets, kit result dirs.
//
//   node lint-tests.mjs <file|dir>... [--max-wait 200]
//
// A fixed wait above --max-wait ms (default 200) is an error unless the same line carries `lint-ok:`
// with a reason. So is a wait with a timeout whose failure is swallowed (`.waitFor…({ timeout: 8000 }).catch(() => {})`):
// when the condition never comes it costs the whole timeout and checks nothing (measured: 3 × 8 s in one E2E file).
// A kit E2E file (createRun) must write its results to the folder named after it (W/e2e-a.mjs → out "…/e2e-a"),
// where core/run.mjs looks for them. Exit 1 on errors.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const maxWait = argv.includes("--max-wait") ? Number(argv[argv.indexOf("--max-wait") + 1]) : 200;
const inputs = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--max-wait");
if (!inputs.length) {
  console.error("usage: lint-tests.mjs <file|dir>... [--max-wait 200]");
  process.exit(2);
}
const EXT = /\.(m?[jt]sx?|java|py|cs|go|php|kt)$/;
const files = inputs.flatMap((p) =>
  statSync(p).isFile()
    ? [p]
    : readdirSync(p, { recursive: true })
        .map((f) => path.join(p, String(f)))
        .filter((f) => EXT.test(f) && !f.includes("node_modules") && statSync(f).isFile())
);

// [regex, unit multiplier to ms]
const WAITS = [
  [/waitForTimeout\(\s*(\d+)/g, 1],
  [/\bsleep\(\s*(\d+)/g, 1],
  [/Thread\.sleep\(\s*(\d+)/g, 1],
  [/time\.sleep\(\s*([\d.]+)/g, 1000],
  [/setTimeout\([^,]+,\s*(\d+)\s*\)/g, 1],
];
const SECRET = /\b(password|passwd|pwd|secret|token)\b\s*[:=]\s*["'][^"'${}]{4,}["']/i;

const SWALLOWED = /\.waitFor\w*\(.*\btimeout:\s*(\d+).*\)\s*\.catch\(\s*\(\s*\w*\s*\)\s*=>\s*(\{\s*\}|null|undefined|false|0)\s*\)/;

const errors = [];
let waits = 0;
for (const f of files) {
  const src = readFileSync(f, "utf8");
  const out = /createRun\(\s*\{[^}]*\bout:\s*["'`]([^"'`$]+)["'`]/.exec(src);
  const stem = path.basename(f).replace(/\.[^.]+$/, "");
  if (out && /^e2e/.test(stem) && stem !== "e2e-kit" && /from\s+["'][^"']*e2e-kit/.test(src) && path.basename(out[1].replace(/[\\/]+$/, "")) !== stem)
    errors.push(`${f}  createRun out "${out[1]}" — use a folder named ${stem} (core/run.mjs reads W/${stem}/e2e-results.json)`);
  src
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (/lint-ok:/.test(line)) return;
      for (const [re, mul] of WAITS)
        for (const m of line.matchAll(re)) {
          const ms = Number(m[1]) * mul;
          if (ms > maxWait) {
            waits++;
            errors.push(`${f}:${i + 1}  fixed wait ${ms} ms — wait for a condition instead`);
          }
        }
      const sw = SWALLOWED.exec(line);
      if (sw && Number(sw[1]) > maxWait)
        errors.push(`${f}:${i + 1}  wait of ${sw[1]} ms with its failure swallowed — costs ${sw[1]} ms each time the condition never comes; assert it, or wait for what does happen`);
      if (SECRET.test(line)) errors.push(`${f}:${i + 1}  hard-coded secret — use an env var`);
    });
}
for (const e of errors) console.log(`error ${e}`);
console.log(`[vuong-test] ${files.length} files, ${waits} fixed waits > ${maxWait} ms, ${errors.length} errors`);
process.exit(errors.length ? 1 : 0);
