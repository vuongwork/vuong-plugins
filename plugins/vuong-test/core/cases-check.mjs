// Checks of cases.md shared by lint-cases.mjs, cases-summary.mjs and the step-5 page (cases-page.mjs):
// lintCases = the lint rules (no printing; the UI column is checked against design-data when `design` is passed), coverage = which flow items have a case, which are gaps.
import { readFileSync, existsSync } from "node:fs";
import { parseCases, isApproved, tablesStartingWith } from "./parsers.mjs";
import { parseCaseId, anchorKind } from "./case-id.mjs";
import { designIndex, isMissingFrame } from "./design-data.mjs";

export const LAYERS = ["ut", "mount", "it", "api", "e2e", "manual"];
// optional columns (cases.md Type / Priority); Vietnamese labels of the manual runbook are accepted too
const TYPES = ["positive", "negative", "edge", "security", "regression"];
const PRIORITIES = ["high", "medium", "low", "cao", "tb", "thấp"];
// expected results that cannot fail
const VAGUE = /^(ok|works?|success(ful)?|correct(ly)?|as expected|đúng|thành công|hoạt động( bình thường)?|bình thường|hiển thị đúng|no error|không lỗi)\.?$/i;
// data that does not say what the case needs; "none: <reason>" is allowed
const VAGUE_DATA = /^(-+|—|–|n\/?a|any|anything|tbd|todo|\?|some data|existing( data)?|test data|bất kỳ|có sẵn|none|no)\.?$/i;

export const isAssumption = (c) => /assumption/i.test(c.source);
/** an assumption case the approver chose to run as BLOCKED (Source `assumption — BLOCKED: <reason>`, cases-fix.mjs) */
export const isBlocked = (c) => isAssumption(c) && /BLOCKED:/.test(c.source);
/** an assumption case that still blocks approval: BA has not answered and it is not marked BLOCKED */
export const isOpenAssumption = (c) => isAssumption(c) && !isBlocked(c);

/**
 * Lint cases.md: { spec, errors, warns }. Errors block approval and running; warnings do not.
 * design: findDesignData() result checks the UI column and frame anchors; null = design-data not found (one warning);
 * undefined = not asked (no design checks, no warning).
 */
export function lintCases(file, { requireApproval = false, design } = {}) {
  const spec = parseCases(file);
  const errors = [];
  const warns = [];
  // line 1 must be the title: text before it means a broken write (fragments of rows glued in front)
  const first = readFileSync(file, "utf8").split(/\r?\n/).find((l) => l.trim()) || "";
  if (!/^# /.test(first)) errors.push(`line 1 must be the "# Cases — <scope>" title, found: ${first.slice(0, 80)} — a write went wrong; check the rows it came from`);
  if (!spec.cases.length) errors.push("no case table found (header row must start with `| ID |`)");
  const seen = new Set();
  const index = design ? designIndex(design.data) : null;
  const oldIds = [];
  for (const c of spec.cases) {
    const at = `case ${c.id || "(no id)"}`;
    const pid = parseCaseId(c.id || "");
    if (c.id && !pid) oldIds.push(c.id);
    if (index && pid) {
      if (isMissingFrame(pid.anchor, index)) errors.push(`${at}: frame ${pid.anchor} is not in design-data.json (if ${pid.anchor} is a scope, not a frame, rename it)`);
      else if (anchorKind(pid.anchor, index.frames) === "frame" && !pid.ui && !c.ui.length)
        errors.push(`${at}: UI empty — name the frame or the nodes the case uses`);
    }
    if (index) for (const u of c.ui) if (!index.ids.has(u)) errors.push(`${at}: UI "${u}" is not in design-data.json`);
    if (!c.id) errors.push(`${at}: empty ID`);
    else if (!/^[A-Za-z][\w.\- ]*$/.test(c.id)) errors.push(`${at}: ID must start with a letter and use letters, digits, . - _`);
    if (seen.has(c.id)) errors.push(`${at}: duplicate ID`);
    seen.add(c.id);
    if (!LAYERS.includes(c.layer.toLowerCase())) errors.push(`${at}: layer "${c.layer}" not one of ${LAYERS.join("/")}`);
    if (!c.flow) errors.push(`${at}: Flow empty — link the flow ref (E1, B3...)`);
    if (!c.expected) errors.push(`${at}: Expected empty`);
    else if (/^⚠ not concrete/.test(c.expected.trim()))
      errors.push(`${at}: Expected from the tester's file is not concrete — replace it with the value + spec source, or write the source "assumption"`);
    else if (VAGUE.test(c.expected.trim())) errors.push(`${at}: Expected "${c.expected}" is not checkable — state the value, message, code or state`);
    if (!c.source) errors.push(`${at}: Source empty — cite a source or write "assumption"`);
    else if (isBlocked(c)) warns.push(`${at}: runs as BLOCKED (${c.source.replace(/^.*BLOCKED:\s*/, "")}) — no test, reported BLOCKED`);
    else if (isAssumption(c)) warns.push(`${at}: assumption — cannot be approved until BA answers (or mark BLOCKED)`);
    // a code from spec-sources.md alone (R12, S2 › Items!C14) makes the reader open another file
    else if (/^`?[SRXQ]\d+`?(\s*(›|>|\/|,|;)\s*\S+)?$/.test(c.source.trim()))
      warns.push(`${at}: Source "${c.source}" is only a code from spec-sources.md — write the file name (and cell), e.g. "SRS.xlsx › Screen!E28 (R12)"`);
    if (!c.data || VAGUE_DATA.test(c.data.trim()))
      warns.push(`${at}: Data "${c.data}" is vague — say concretely which record/state the case needs (or "none: <why>"), see data-plan.md`);
    if (!/^[YN]$/i.test(c.writes)) errors.push(`${at}: Writes must be Y or N`);
    if (c.type && !TYPES.includes(c.type.toLowerCase())) warns.push(`${at}: Type "${c.type}" not one of ${TYPES.join("/")}`);
    if (c.priority && !PRIORITIES.includes(c.priority.toLowerCase())) warns.push(`${at}: Priority "${c.priority}" not one of high/medium/low`);
    if (c.layer.toLowerCase() === "manual" && !/(^|<br>\s*)1[.)]\s/.test(c.steps.trim()))
      warns.push(`${at}: manual case — number the steps (1. … 2. …) so the person running it can follow and report the step that failed`);
  }
  if (oldIds.length)
    warns.push(`IDs not in the TC-<anchor>-<NN> form (${oldIds.slice(0, 3).join(", ")}${oldIds.length > 3 ? ", …" : ""}): kept as they are; new cases use the new form`);
  if (design === null) warns.push("design-data.json not found (contracts.config.json paths.designData, default design/design-data.json) — UI column not checked");
  // Pre: every ID must exist, and run before the case that needs it
  const order = new Map(spec.cases.map((c, i) => [c.id, i]));
  for (const c of spec.cases) {
    for (const p of c.pre) {
      if (!order.has(p)) errors.push(`case ${c.id}: Pre "${p}" is not a case ID in this file`);
      else if (p === c.id) errors.push(`case ${c.id}: Pre names the case itself`);
      else if (order.get(p) > order.get(c.id)) warns.push(`case ${c.id}: Pre ${p} comes later in the table — put ${p} first (cases run in table order)`);
    }
  }
  // manual cases that write data (wipe, restore, install over): the runbook must say what runs last and what to back up
  const manual = spec.cases.filter((c) => c.layer.toLowerCase() === "manual");
  if (manual.length && manual.some((c) => /^y$/i.test(c.writes)) && !spec.runOrder)
    warns.push("manual cases write data: add a `- Run order:` header line (which group runs last, what must be backed up first)");

  const approved = isApproved(spec);
  // a header that looks filled but is not an approval ("pending", no date) would let next.mjs move on to step 6
  if (spec.approvedBy && !/^</.test(spec.approvedBy) && !approved)
    errors.push(`header "Approved by: ${spec.approvedBy} · Date: ${spec.approvedDate || ""}" is not an approval — keep the template line "- Approved by: <name>   ·   Date: <YYYY-MM-DD>" until the person approves (step 5)`);
  if (requireApproval && !approved) errors.push("not approved: fill `Approved by` and `Date` in the header (step 5)");
  if (requireApproval && spec.cases.some(isAssumption))
    warns.push("running with assumption cases: they will be reported BLOCKED if they have no tests");
  return { spec, errors, warns };
}

const strip = (s = "") => s.replace(/`/g, "").replace(/\s+/g, " ").trim();

/**
 * Coverage of the flow items of flows.md by the cases of `spec` (parseCases).
 * groups: one per entry point (E…) with its branches / side effects (rows whose `Under` is that ref, transitively):
 * covered refs, refs out of scope (Not covered), gaps (no case and not in Not covered), the cases.
 * Without flows.md (hasFlows false): groups by the cases' Flow column, no gaps.
 */
export function coverage(spec, flowsFile) {
  const notCovered = new Map(spec.notCovered.map((n) => [strip(n.ref), n.reason]));
  if (!flowsFile || !existsSync(flowsFile)) {
    const by = new Map();
    for (const c of spec.cases) {
      const k = strip(c.flow) || "?";
      (by.get(k) || by.set(k, []).get(k)).push(c);
    }
    return { hasFlows: false, items: new Map(), groups: [...by].map(([root, cases]) => ({ root, text: "", refs: [], covered: [], excluded: [], gaps: [], cases })), gaps: [], unmapped: [], notCovered };
  }
  const md = readFileSync(flowsFile, "utf8");
  const items = new Map(); // ref -> {ref, under, text, kind}
  for (const t of tablesStartingWith(md, "Ref"))
    for (const r of t.rows) {
      const ref = strip(r.ref);
      if (!ref) continue;
      items.set(ref, { ref, under: strip(r.under), kind: strip(r.kind), text: strip(r.name || r.condition || r.effect || ""), result: strip(r["result / error code"] || "") });
    }
  const refRe = new RegExp(`(?<![\\w-])(${[...items.keys()].sort((a, b) => b.length - a.length).map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w-])`, "g");
  const casesOf = new Map();
  const unmapped = [];
  for (const c of spec.cases) {
    const refs = items.size ? [...new Set([...strip(c.flow).matchAll(refRe)].map((m) => m[1]))] : [];
    if (!refs.length) unmapped.push(c);
    for (const r of refs) (casesOf.get(r) || casesOf.set(r, []).get(r)).push(c);
  }
  // group: entry point + everything (transitively) under it
  const rootOf = (ref, seen = new Set()) => {
    const it = items.get(ref);
    if (!it?.under || seen.has(ref)) return ref;
    seen.add(ref);
    const first = it.under.split(/[\s,/;]+/).find((u) => items.has(u));
    return first ? rootOf(first, seen) : ref;
  };
  const byRoot = new Map();
  for (const ref of items.keys()) {
    const root = rootOf(ref);
    (byRoot.get(root) || byRoot.set(root, []).get(root)).push(ref);
  }
  const groups = [];
  const gaps = [];
  for (const [root, refs] of byRoot) {
    const cases = [...new Map(refs.flatMap((r) => casesOf.get(r) || []).map((c) => [c.id, c])).values()];
    const covered = refs.filter((r) => casesOf.has(r));
    const excluded = refs.filter((r) => !casesOf.has(r) && notCovered.has(r));
    const gap = refs.filter((r) => !casesOf.has(r) && !notCovered.has(r));
    gaps.push(...gap);
    groups.push({ root, text: items.get(root).text, refs, covered, excluded, gaps: gap, cases });
  }
  return { hasFlows: true, items, groups, gaps, unmapped, notCovered };
}
