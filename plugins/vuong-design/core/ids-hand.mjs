// Small shared helper on the ID ledger, kept apart so the ID page (ids-shots.mjs) does not load export.mjs.
//
// handNodes(L) -> true when the screen ledger L has a live node added by hand in Figma (origin 'figma'), or a live list
//   item added by hand. export.mjs and ids-shots.mjs use it to tell a screen edited by hand.
const live = (e) => e.status !== 'deleted';
export const handNodes = (L) => L.nodes.some((e) => live(e) && (e.origin === 'figma' || (e.copies || []).some((c) => c.origin === 'figma' && c.status !== 'deleted')));
