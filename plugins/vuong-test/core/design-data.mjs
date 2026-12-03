// Reads the vuong-design export (design-data.json) for vuong-test: where it is, and an index of its frames and node IDs.
//
//   findDesignData(W)  -> { file, dir, data } | null   W = a work folder; repo root = repoRoot(W); path = contracts.config.json
//                                                     `paths.designData`, else DEFAULT_PATHS.designData. `dir` = folder of the file
//                                                     (export images and tokens.json sit there). null when the file is missing or not JSON.
//   designIndex(data)  -> { frames: Set<code>, ids: Map<id, { frame, box, kind }>, scrOf: Map<frame, scr> }
//                                                     ids = every node of every screen (the screen root node has the frame code);
//                                                     a node with status "dropped" is left out (the exporter writes official nodes only).
//   isMissingFrame(anchor, index) -> boolean          true when a case anchor looks like a frame code of this design but is not in it:
//                                                     not API-*, not a frame, >= 2 "-" segments, and its first segment equals the
//                                                     first segment of some frame (AUTH-09-M when AUTH-01-M exists). TC-PRICING-01 stays a scope.
//   A non-array `screens` / `nodes` counts as empty (a broken export must not lose the whole report).
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { DEFAULT_PATHS } from "../contracts/contracts-lib.mjs";
import { repoRoot } from "./source-paths.mjs";

export function findDesignData(W) {
  const root = repoRoot(W);
  let rel = DEFAULT_PATHS.designData;
  const cfg = path.join(root, "contracts.config.json");
  if (existsSync(cfg)) {
    try { rel = JSON.parse(readFileSync(cfg, "utf8")).paths?.designData || rel; } catch { /* unreadable config: default path */ }
  }
  const file = path.resolve(root, rel);
  if (!existsSync(file)) return null;
  try {
    return { file, dir: path.dirname(file), data: JSON.parse(readFileSync(file, "utf8")) };
  } catch {
    return null;
  }
}

export function designIndex(data) {
  const frames = new Set();
  const ids = new Map();
  const scrOf = new Map();
  const list = (v) => (Array.isArray(v) ? v : []);
  for (const s of list(data?.screens)) {
    frames.add(s.code);
    if (s.scr) scrOf.set(s.code, s.scr);
    for (const n of list(s.nodes)) {
      if (n.status === "dropped") continue;
      ids.set(n.id, { frame: s.code, box: n.box, kind: n.kind });
    }
  }
  return { frames, ids, scrOf };
}

export function isMissingFrame(anchor, index) {
  if (anchor.startsWith("API-") || index.frames.has(anchor)) return false;
  const parts = anchor.split("-");
  return parts.length >= 2 && [...index.frames].some((f) => f.split("-")[0] === parts[0]);
}
