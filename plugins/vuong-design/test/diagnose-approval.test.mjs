import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagnose, formatDiagnosis } from '../core/diagnose.mjs';

// R112: real Figma 2026-11-29: buttons 21 px wider than the HTML (a component bug, R104) were listed as "Figma-model
// rounding": an approval of 5 px or more is named as a real difference to look at before approving
test('R112: an approval of 5 px or more is not called rounding; a small one still is', () => {
  const ir = { screens: [{ id: 's0', tree: { id: 'n', tag: 'div', cls: 'screen', kids: [{ id: 'n.1', tag: 'button', cls: 'btn sm', kids: [] }, { id: 'n.2', tag: 'div', cls: 'row', kids: [] }] } }] };
  const report = { screens: [{ summary: { screen: 's0', pass: false, needsApproval: 2, data: {} }, report: { needsApproval: [
    { id: 'n.1', width: 'A', delta: [-21.7, 0, 21, 0], explainedBy: 'figmaModel' },
    { id: 'n.2', width: 'A', delta: [0, 0, 1.2, 0], explainedBy: 'figmaModel' }] } }] };
  const lines = formatDiagnosis(diagnose({ report, ir }));
  const big = lines.find((l) => /button\.btn/.test(l)), small = lines.find((l) => /div\.row/.test(l));
  assert.match(big, /21\.7 px off: not rounding, check the component or the HTML before approving/);
  assert.match(small, /Figma-model rounding \(pipeline\)/);
});
