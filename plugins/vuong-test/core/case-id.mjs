// Case ID rule: TC-<anchor>-<NN> (NN = 2 digits, 3 digits from 100 up) or TC-<anchor>-UI (one `ui` case per frame).
// anchor = segments of letters/digits joined by "-" (the ids.v1 `TC` form: no "_", ".", space); other IDs are old IDs (lint warns once).
// Pure module, no imports. Owns the rule only; lint, import, report and test-cases.json import it.
//
//   parseCaseId(id)            -> { anchor, n, ui } | null   null when id is not TC-<anchor>-<NN|UI> (a 3-digit number below 100 is null)
//   anchorKind(anchor, frames) -> 'frame' | 'api' | 'scope'  frames = Set of frame codes from design-data, or null (then never 'frame')
//   nextCaseId(anchor, ids)    -> string                     next free number for that anchor; ignores UI tails and other anchors;
//                                                            never reuses a number (pass dropped-case IDs too)
const CASE_RE = /^TC-([0-9A-Za-z]+(?:-[0-9A-Za-z]+)*)-(\d{2,3}|UI)$/;

export function parseCaseId(id) {
  const m = CASE_RE.exec(String(id));
  if (!m) return null;
  const anchor = m[1];
  if (m[2] === "UI") return { anchor, n: null, ui: true };
  if (m[2].length === 3 && Number(m[2]) < 100) return null;
  return { anchor, n: Number(m[2]), ui: false };
}

export function anchorKind(anchor, frames) {
  if (frames && frames.has(anchor)) return "frame";
  if (anchor.startsWith("API-")) return "api";
  return "scope";
}

export function nextCaseId(anchor, ids) {
  let max = 0;
  for (const id of ids) {
    const p = parseCaseId(id);
    if (p && !p.ui && p.anchor === anchor && p.n > max) max = p.n;
  }
  const n = max + 1;
  return `TC-${anchor}-${n < 100 ? String(n).padStart(2, "0") : n}`;
}
