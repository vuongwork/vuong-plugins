// Pure helpers of the HTML report (render-html.mjs): why a case did not run, and the verdict of the whole run.

const LAYER_FLAG = {
  e2e: "--e2e-json / --e2e-dir",
  ut: "--jest-json / --jest-dir / --junit",
  api: "--api-json / --api-dir",
};

/** Why a NOT RUN case has no result, derived only from the cases of results.json (cases from casesWithStatus). */
export function notRunReason(c, cases) {
  const ran = (x) => x.tests.some((t) => t.status !== "skipped");
  if (c.tests.length) return `Layer ${c.layer}: test của case ${c.id} bị skip`;
  if (cases.some((x) => x.layer === c.layer && ran(x))) return `Layer ${c.layer} đã chạy nhưng không có test mang tag ${c.id}`;
  return `Layer ${c.layer} chưa có kết quả nào được nạp (thêm ${LAYER_FLAG[c.layer] || "kết quả của layer này"})`;
}

/** "fail" when a case or a test failed; "incomplete" when nothing failed but cases are blocked / not run (or there are none); else "pass". */
export function runVerdict(cases, tests) {
  if (cases.some((c) => c.status === "failed") || tests.some((t) => t.status === "failed")) return "fail";
  if (!cases.length || cases.some((c) => c.status === "blocked" || c.status === "notrun")) return "incomplete";
  return "pass";
}

// "expected <actual> to be <expected>" (chai / vitest: the value after "expected" is what the code returned)
const CHAI = /^(.*?)\bexpected (.+?) to (?:be|equal|deeply equal|strictly equal|eql|include|contain|match|have length(?: of)?) (.+?)(?:\s*\/\/.*)?$/s;
// "expected X got Y" / "exp X got Y" (scripts' own messages), with an optional ", <context>" after Y
const GOT = /^(.*?)\b(?:expected|exp) (.+?),? (?:but )?got (.+)$/s;
const tidyLabel = (s) => s.replace(/[\s:—–-]+$/, "").trim();

/** Expected / actual pairs read from a test error: [{ label, expected, actual, note? }]; [] when the message has no known pattern. */
export function expectedActual(error) {
  const text = String(error || "").trim();
  if (!text) return [];
  // Jest: "Expected: x" / "Received: y" lines
  const ex = text.match(/^\s*Expected:\s*(.+)$/m);
  const rc = text.match(/^\s*(?:Received|Actual):\s*(.+)$/m);
  if (ex && rc) return [{ label: "", expected: ex[1].trim(), actual: rc[1].trim() }];
  const first = text.split(/\n\s*\n/)[0].trim();
  const pairs = [];
  for (const piece of first.split(" | ")) {
    // "; " separates checks only when the next part holds its own expected value; otherwise it belongs to the label
    let carry = "";
    for (const part of piece.split("; ")) {
      const s = carry + part;
      let m = s.match(CHAI);
      if (m) {
        pairs.push({ label: tidyLabel(m[1]), expected: m[3].trim(), actual: m[2].trim() });
        carry = "";
        continue;
      }
      m = s.match(GOT);
      if (m) {
        const [actual, ...rest] = m[3].split(/, (?=[A-Za-z_][\w.]* )/);
        pairs.push({ label: tidyLabel(m[1]), expected: m[2].trim(), actual: actual.trim(), ...(rest.length ? { note: rest.join(", ").trim() } : {}) });
        carry = "";
        continue;
      }
      carry = `${s}; `;
    }
  }
  return pairs;
}
