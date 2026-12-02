// What a use_figma courier needs from the scripts figma.mjs writes: lines Read can return whole, and the hidden layers
// of instances in children (use_figma runs with figma.skipInvisibleInstanceChildren true).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrapLong, LINE_MAX } from '../core/pipeline.mjs';
import { loaderCode } from '../core/figma.mjs';
import { jsLiteral } from '../core/figma-encode.mjs';
import { SHOW_HIDDEN, idsPayload, scanPayload } from '../core/figma-ids.mjs';

const bytes = (s) => Buffer.byteLength(s, 'utf8');
const big = () => ({ batch: 1, s: Array.from({ length: 3000 }, (_, i) => ({ o: `n.${i}`, tx: i % 3 ? `a, "b", c's ${i}` : 'Tạo tài khoản, 😀', w: i })) });

test('wrapLong: breaks only after commas outside strings, the value is unchanged', () => {
  const x = big();
  for (const lit of [JSON.stringify(x), jsLiteral(x)]) {
    const w = wrapLong(lit, 500);
    assert.ok(w.split('\n').length > 10);
    assert.equal(w.replace(/\n/g, ''), lit);
    assert.deepEqual(eval(`(${w})`), x); // eslint-disable-line no-eval
    for (const l of w.split('\n')) assert.ok(bytes(l) < 500 + 200, `line of ${bytes(l)} bytes`);
  }
  assert.equal(wrapLong('{"a":"x,y"}', 1), '{"a":"x,y"}');
  assert.equal(wrapLong("['\\',',1]", 1), "['\\',',\n1]");
});

test('loader: data in lines of about LINE_MAX bytes, hidden instance layers shown', () => {
  const code = loaderCode(big());
  assert.ok(code.includes(SHOW_HIDDEN));
  const lines = code.split('\n');
  assert.ok(lines.length > 5);
  for (const l of lines) assert.ok(bytes(l) < LINE_MAX + 500, `line of ${bytes(l)} bytes`);
});

test('ids and scan scripts: data wrapped, scan shows hidden instance layers', () => {
  const jobs = [{ screen: 'S-01', k: 'x', entries: Array.from({ length: 2000 }, (_, i) => [`1:${i}`, `ID-${i}`]) }];
  const ids = idsPayload(jobs.map((j) => ({ ...j, p: 'P', pf: '1:' })), 1);
  for (const l of ids.split('\n')) assert.ok(bytes(l) < LINE_MAX + 500, `ids line of ${bytes(l)} bytes`);
  assert.ok(scanPayload([], {}).includes(SHOW_HIDDEN));
});
