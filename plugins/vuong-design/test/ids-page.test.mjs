import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main as idsMain } from '../core/ids.mjs';
import { readLedger, listCandidates } from '../core/ids-ledger.mjs';
import { startAnswerServer, main as answerMain } from '../core/answer.mjs';
import { idsPage, applyIdsAnswers, openQuestions } from '../core/ids-page.mjs';
import { readProject } from '../core/project-file.mjs';
import { IdError } from '../core/ids-format.mjs';

const IR = JSON.parse(readFileSync(new URL('./fixtures/ids-screen.json', import.meta.url), 'utf8'));

async function setup() {
  const d = mkdtempSync(join(tmpdir(), 'vd-idspage-'));
  const out = join(d, 'out'), ids = join(d, 'ids');
  mkdirSync(out);
  writeFileSync(join(out, 'ir.json'), JSON.stringify(IR));
  assert.equal(await idsMain(['--out', out, '--ids', ids], { log() {}, err() {} }), 0);
  return { d, out, ids, report: JSON.parse(readFileSync(join(out, 'ids-report.json'), 'utf8')) };
}
const post = (url, path, body) => fetch(new URL(path, url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
// the pages are served from 127.0.0.1 and need no proxy: with a proxy in the environment (http_proxy ...) a request now and then
// came back as the proxy's HTML 400 page under load ("The server did not reply ... Unexpected token '<'"), so Chromium ignores it
const LOCAL_ONLY = { args: ['--no-proxy-server'] };
// poll until fn() is true (a debounce of the page plus a round trip has no fixed length under load)
const until = async (fn, what, ms = 15000) => { for (const t0 = Date.now(); Date.now() - t0 < ms;) { if (fn()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`timed out: ${what}`); };
const serve = (s) => startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json'), idsDir: s.ids, idsArgs: ['--out', s.out, '--ids', s.ids] });

// the HTML of every element with class "q" in the decisions box: [{ attrs, html }]
const qs = (html) => {
  const out = [];
  const re = /<div class="q (?:open|answered)"([^>]*)>([\s\S]*?)<\/div><!--q-->/g;
  for (let m; (m = re.exec(html));) out.push({ attrs: m[1], html: m[2] });
  return out;
};
const outsideMore = (html) => html.replace(/<details class="more[^"]*">[\s\S]*?<\/details>/g, '');
// what the reader sees outside Details: the text and the tooltips (title), entities decoded; no script, style, attribute
const visible = (html) => {
  const h = outsideMore(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '');
  const titles = [...h.matchAll(/\stitle="([^"]*)"/g)].map((m) => m[1]);
  const dec = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCharCode(+d)).replace(/&amp;/g, '&');
  return dec([h.replace(/<[^>]*>/g, ' '), ...titles].join('\n'));
};
// node paths (n.1.2) and Figma ids (1:23) are shown only under Details
const noTechIds = (html) => { const v = visible(html); assert.doesNotMatch(v, /\bn\.\d/); assert.doesNotMatch(v, /\b\d+:\d+\b/); };
const KINDS = ['match', 'gone', 'figmaGone', 'handGone', 'hand', 'handCopy', 'rowAdded', 'pick', 'cmatch', 'cgone'];

test('page: nothing to decide; one block per screen with list cards, candidates only in the picker, Details, the file lock', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const html = idsPage({ ledger: L, report: s.report, irScreens: IR.screens, cmd: 'node core/answer.mjs --ids --out X' });
    assert.match(html, /<section id="todo">[\s\S]*Needs your decision[\s\S]*<p class="none">Nothing to decide\.<\/p>/);
    for (const k of KINDS) assert.doesNotMatch(html, new RegExp(`data-kind="${k}"`), k);
    assert.equal((html.match(/<section class="scr"/g) || []).length, 1);
    assert.match(html, /<section class="scr" data-screen="ABC1002"[^>]*>/);
    assert.match(html, /<button type="button" id="preview-all">Preview all<\/button>/);
    assert.match(html, /<button type="button" id="save"[^>]*>Submit all<\/button>/);
    assert.match(html, /<button type="button" class="preview"[^>]*>Preview<\/button>/);
    assert.match(html, /<button type="button" class="save[^"]*"[^>]*>Submit ABC1002<\/button>/);
    assert.match(html, /<button type="button" class="labels"[^>]*>Show ID labels<\/button>/);
    assert.match(html, /<button type="button" class="pick-on-image"[^>]*>Another repeated part\? Click it on the image<\/button>/);
    // list cards: one per template, checked; the effect line says what the IDs become
    const tpls = [...html.matchAll(/<div class="list[^"]*" data-tpl="([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(tpls, ['ABC1002-LI-L01', 'ABC1002-LI-L02', 'ABC1002-TA-L01']);
    for (const t of tpls) assert.match(html, new RegExp(`<input type="checkbox" class="is-list" data-tpl="${t}" checked`));
    assert.match(html, /<p class="effect">All 3 share ABC1002-TA-L01, numbered \[1\] \[2\] \[3\]\.<\/p>/);
    assert.doesNotMatch(html, /button class="unmark"|class="unmark"/);
    // the picker lists exactly the candidates (no section root, text or icon, nothing inside a list)
    const sel = html.match(/<select class="addsel"[\s\S]*?<\/select>/)[0];
    const opts = [...sel.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(opts, listCandidates(L.screens.ABC1002).map((c) => c.id));
    assert.ok(opts.includes('ABC1002-PA-L02'));
    for (const no of ['ABC1002', 'ABC1002-HE', 'ABC1002-HE-01', 'ABC1002-TO-01', 'ABC1002-LI-L02']) assert.ok(!opts.includes(no), no);
    // no picture: the sketch, with one box per ID that has one
    assert.match(html, /<div class="shot"[^>]*>\s*<svg class="sketch"/);
    assert.doesNotMatch(html, /<img /);
    assert.match(html, /<div class="hl[^"]*" data-id="ABC1002-TA-L01 \[2\]" data-loop="ABC1002-TA-L01"/);
    // Details: sections (editable while proposed), node paths; node paths nowhere else
    const more = html.match(/<details class="more">[\s\S]*?<\/details>/g);
    assert.equal(more.length, 1);
    for (const c of ['HE', 'LI', 'PA', 'TA', 'TO']) assert.match(more[0], new RegExp(`<input[^>]*class="sec"[^>]*data-from="${c}"(?![^>]*readonly)`));
    assert.match(more[0], /\bn\.\d/);
    noTechIds(html);
    assert.match(html, /Opened as a file/);
    assert.doesNotMatch(html, /<script src|https?:\/\/(?!127)/);
    assert.match(html, /@media \(max-width: ?720px\)/);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('page: the picture when the shot source is set, the sketch when null; one div.hl per ID with a box', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const boxes = { ABC1002: [0, 0, 1280, 800], 'ABC1002-HE': [0, 40, 1280, 60], 'ABC1002-TA-L01': [10, 120, 90, 30], 'ABC1002-TA-L01 [2]': [100, 120, 90, 30] };
    const shot = (source) => ({ ABC1002: { file: source ? '/x/screen-ABC1002.png' : null, w: 1280, h: 800, source, boxes } });
    const html = idsPage({ ledger: L, report: s.report, irScreens: IR.screens, shots: shot('html'), cmd: 'c' });
    assert.match(html, /<img src="\.\/ids\/shot\/ABC1002\.png" width="1280" height="800"/);
    assert.doesNotMatch(html, /<svg class="sketch"/);
    assert.doesNotMatch(html, /\/x\/screen-ABC1002\.png/, 'no file path on the page');
    const hl = [...html.matchAll(/<div class="hl[^"]*" data-id="([^"]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(hl, Object.keys(boxes).sort());
    assert.match(html, /<div class="hl[^"]*" data-id="ABC1002-TA-L01 \[2\]" data-loop="ABC1002-TA-L01"[^>]*style="left:100px;top:120px;width:90px;height:30px"/);
    const sk = idsPage({ ledger: L, report: s.report, irScreens: IR.screens, shots: shot(null), cmd: 'c' });
    assert.match(sk, /<svg class="sketch"/);
    assert.doesNotMatch(sk, /<img /);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('page: every kind of question appears when the data has it, with its radio choices, state and Show on image', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const A = JSON.parse(JSON.stringify(L.screens.ABC1002));
    A.nodes.find((e) => e.id === 'ABC1002-HE-01').status = 'official';
    const hand = (id, figma, name) => ({ id, kind: 'frame', status: 'proposed', parent: 'ABC1002-TO', loop: null, optional: false, fp: '', origin: 'figma', node: null, figma, cmp: null, name, copies: [] });
    A.nodes.push(hand('ABC1002-TO-09', '1:2', 'hand made <b>'), hand('ABC1002-TO-10', '1:3', 'Tab 1'), hand('ABC1002-TO-11', '1:9', 'Gone tab'));
    A.nodes.find((e) => e.id === 'ABC1002-TA-L01').copies.push({ i: '4', node: null, figma: '1:5', origin: 'figma', status: 'proposed' });
    A.pending = [{ node: 'n.9', kind: 'text', layout: false, section: 'n.1', parent: 'n.1', loop: null, optional: false, fp: '', name: 'Q"1', cmp: null, hint: 'header', copies: [], candidates: ['ABC1002-HE-02', 'ABC1002-TO-01'] }];
    // a list dropped earlier, a node marked as a list by hand
    A.loops = { dropped: ['ABC1002-LI-L01'], added: ['ABC1002-PA-L02'] };
    const li = A.nodes.find((e) => e.id === 'ABC1002-LI-L01'); li.loop = null; li.copies = [];
    const pa = A.nodes.find((e) => e.id === 'ABC1002-PA-L02'); pa.loop = 'ABC1002-PA-L02';
    const comps = { v: 1, components: [
      { id: 'C-btn', key: 'btn', kind: 'button', screen: 'ABC1002', node: null, fp: 'f', next: 2, status: 'proposed', pending: [{ node: 'C-btn-t.1', parent: 'x', kind: 'text', fp: 'f', name: 'lbl', candidates: ['C-btn-01'] }], nodes: [] },
      { id: 'C-old', key: 'old', kind: 'card', screen: 'ABC1002', node: null, fp: 'o', next: 1, status: 'official', pending: [], nodes: [] },
      { id: 'C-gone', key: 'gone', kind: 'card', screen: 'ABC1002', node: null, fp: 'g', next: 1, status: 'official', pending: [], nodes: [] }],
    pending: [{ key: 'card', kind: 'card', screen: 'ABC1002', node: 'n.7', fp: 'g', nodes: [], candidates: ['C-old'] }] };
    const rep = { screens: { ABC1002: { proposed: 1, official: 1, uncertain: [], gone: ['ABC1002-TO-02', 'ABC1002-HE-01', 'ABC1002-TO-11'], figmaGone: ['ABC1002-HE-01'], notInFigma: ['ABC1002-PA-01'],
      hand: { added: 1, copies: 1, deleted: 1, moved: 0, unwritten: 0, unclear: 1, questions: [{ id: 'ABC1002-HE-02', vi: '', fids: ['1:7', '1:8'] }] } } } };
    // the scan: TO-10 is a copy of HE-L01 (same vid; a list candidate), TO-09 was added (no vid); the two copies of
    // HE-02 that the pick question is about, one above the other
    const handFiles = { ABC1002: { screen: 'ABC1002', bare: [], nodes: [['', '', '1:2', null, [0, 0, 1, 1]], ['ABC1002-HE-L01', '', '1:3', null, [0, 0, 1, 1]],
      ['ABC1002-HE-02', '', '1:7', null, [10, 300, 50, 20]], ['ABC1002-HE-02', '', '1:8', null, [10, 100, 50, 20]]] } };
    const scan = { ABC1002: { file: '/x/shot-ABC1002.png', w: 300, h: 920, source: 'figma-scan', boxes: {} } };
    const html = idsPage({ ledger: { screens: { ABC1002: A }, components: comps }, report: rep, irScreens: IR.screens, hand: handFiles, shots: scan, cmd: 'c' });
    // the scan boxes sit only on the picture of that scan: none on the sketch or on a shot with IR boxes
    for (const source of [null, 'figma', 'html']) {
      const other = idsPage({ ledger: { screens: { ABC1002: A }, components: comps }, report: rep, irScreens: IR.screens, hand: handFiles, shots: { ABC1002: { ...scan.ABC1002, source, file: source ? '/x/a.png' : null } }, cmd: 'c' });
      assert.doesNotMatch(other, /class="hl fid"/, String(source));
      assert.match(other, /<button type="button" class="show" data-screen="ABC1002" data-fid="1:7">/, 'the Show button stays (it says there is no box)');
    }
    const all = qs(html);
    const kinds = all.map((q) => q.attrs.match(/data-kind="([^"]+)"/)[1]);
    for (const k of KINDS) assert.ok(kinds.includes(k), `${k} in ${kinds}`);
    const get = (kind, key) => { const q = all.find((x) => x.attrs.includes(`data-kind="${kind}"`) && (key === undefined || x.attrs.includes(`data-key="${key}"`))); assert.ok(q, `${kind} ${key}`); return q; };
    assert.match(html, /<section id="todo">[\s\S]*Needs your decision \(<span id="todo-n">\d+<\/span>\)/);
    assert.doesNotMatch(html, /<p class="none">/);
    for (const q of all) {
      const kind = q.attrs.match(/data-kind="([^"]+)"/)[1];
      const radios = [...q.html.matchAll(/<input type="radio" name="(q\d+)" value="([^"]*)"/g)];
      assert.ok(radios.length >= 2, `${kind}: ${radios.length} radios`);
      assert.equal(new Set(radios.map((r) => r[1])).size, 1, `${kind}: one name per card`);
      assert.doesNotMatch(q.html, /class="ans"/);
      assert.match(q.html, /<span class="qstate">Not answered<\/span>/, kind);
      const wait = new RegExp('<input type="radio" name="q\\d+" value="wait"> <span>Decide later: the ID waits</span>');
      if (kind === 'handGone') assert.match(q.html, /value="wait"> <span>Keep it waiting: I will put the node back in Figma<\/span>/); // its own wording
      else if (['match', 'gone', 'figmaGone', 'pick', 'cmatch', 'cgone'].includes(kind)) assert.match(q.html, wait, kind); else assert.doesNotMatch(q.html, /value="wait"/, kind);
      if (['gone', 'figmaGone', 'cgone'].includes(kind)) { assert.deepEqual(radios.map((r) => r[2]), ['retire', 'wait'], kind); assert.match(q.html, /value="retire"> <span>Retire its ID<\/span><span class="cons">[^<]+<\/span>/); }
      if (!kind.startsWith('c')) assert.match(q.html, /<button type="button" class="show" data-screen="ABC1002" data-(id|fid|node)="/, kind);
      if (!kind.startsWith('c')) assert.match(q.attrs, /data-screen="ABC1002"/);
    }
    // matches: one button per old ID, then "No, it is new"; the node path is not in the source outside Details
    const names = [...html.matchAll(/<input type="radio" name="(q\d+)"/g)].map((r) => r[1]);
    assert.ok(names.length > all.length);
    assert.equal(new Set(names).size, all.length, 'one radio name per card, unique on the page');
    assert.ok(all.every((q) => html.includes(`<div class="q open"${q.attrs}>`)));
    const m = get('match');
    assert.match(m.html, /value="ABC1002-HE-02"/);
    assert.match(m.html, /value="new"> <span>No, it is new<\/span>/);
    assert.match(m.html, /Q&quot;1/);
    assert.match(m.attrs, /data-key="n\.9"/, 'attributes keep the plain node path');
    noTechIds(html);
    // gone from the HTML vs deleted in Figma
    assert.match(get('gone', 'ABC1002-TO-02').html, /is gone from the HTML/);
    assert.match(get('figmaGone', 'ABC1002-HE-01').html, /was deleted in Figma but is still in the HTML/);
    assert.ok(!all.some((q) => q.attrs.includes('data-kind="gone"') && q.attrs.includes('data-key="ABC1002-HE-01"')));
    // by hand: an added node, a copy (with the original), a list row, two copies that carry one ID
    const h = get('hand', 'ABC1002-TO-09');
    assert.match(h.html, /Added by hand in Figma/);
    assert.match(h.html, /hand made &lt;b&gt;/);
    assert.doesNotMatch(html, /hand made <b>/);
    const hc = get('handCopy', 'ABC1002-TO-10');
    assert.match(hc.attrs, /data-of="ABC1002-HE-L01"/);
    assert.match(hc.html, /appears twice/);
    assert.match(hc.html, /value="tpl"> <span>It is a row of a list<\/span>/);
    const ra = get('rowAdded', 'ABC1002-TA-L01 [4]');
    assert.match(ra.html, /value="keep"> <span>Keep as row \[4\]<\/span>/);
    const pk = get('pick', 'ABC1002-HE-02');
    // the copies are told apart by place, each with its own box and Show button; no Figma id for the reader
    assert.match(pk.html, /value="1:7" data-fid="1:7"> <span>Copy 1, 2nd from the top<\/span>/);
    assert.match(pk.html, /value="1:8" data-fid="1:8"> <span>Copy 2, the top one<\/span>/);
    for (const f of ['1:7', '1:8']) {
      assert.match(pk.html, new RegExp(`<button type="button" class="show" data-screen="ABC1002" data-fid="${f}">`));
      assert.match(html, new RegExp(`<div class="hl fid" data-fid="${f}"`));
    }
    assert.match(html, /<div class="hl fid" data-fid="1:8" [^>]*style="left:10px;top:100px;width:50px;height:20px"/);
    // the nodes added or copied by hand have a box of their own on the scan's picture: Show on image of their card finds it
    for (const [k, f] of [['hand', '1:2'], ['handCopy', '1:3']]) {
      assert.match(all.find((q) => q.attrs.includes(`data-kind="${k}"`)).html, new RegExp(`class="show" data-screen="ABC1002" data-id="[^"]+" data-fid="${f}"`));
      assert.match(html, new RegExp(`<div class="hl fid" data-fid="${f}" title="[^"]*added by hand"`), k);
    }
    // components: their own group with Submit components
    assert.ok(get('cmatch', 'card'));
    assert.ok(get('cmatch', 'C-btn-t.1'));
    assert.ok(get('cgone', 'C-gone'));
    assert.ok(!all.some((q) => q.attrs.includes('data-kind="cgone"') && q.attrs.includes('data-key="C-old"')), 'a candidate of an open question is not asked as gone');
    assert.match(html, /<button type="button" class="save-cmp[^"]*">Submit components<\/button>/);
    // list cards: the dropped one unchecked, the marked one with Unmark; neither in the picker
    assert.match(html, /<input type="checkbox" class="is-list" data-tpl="ABC1002-LI-L01"(?! checked)/);
    assert.match(html, /<div class="list[^"]*" data-tpl="ABC1002-PA-L02"[\s\S]*?<button type="button" class="unmark"/);
    assert.match(html, /<input type="checkbox" class="is-list" data-tpl="ABC1002-PA-L02" checked/);
    const sel = html.match(/<select class="addsel"[\s\S]*?<\/select>/)[0];
    assert.doesNotMatch(sel, /value="ABC1002-PA-L02"/);
    assert.doesNotMatch(sel, /value="ABC1002-LI-L01"/, 'a dropped list is turned back on by its switch, not marked');
    // Details: the section with an official ID is read only; not in Figma yet, no control
    const more = html.match(/<details class="more">[\s\S]*?<\/details>/)[0];
    assert.match(more, /<input[^>]*class="sec"[^>]*data-from="HE"[^>]*readonly/);
    assert.match(more, /<input[^>]*class="sec"[^>]*data-from="TO"(?![^>]*readonly)/);
    const nf = more.slice(more.indexOf('<h3>Not in Figma yet</h3>'));
    assert.match(nf, /ABC1002-PA-01/);
    assert.doesNotMatch(nf.slice(0, nf.indexOf('</table>')), /<input|<select|<button/);
    // the screen header counts the questions of the screen
    assert.match(html, /<section class="scr" data-screen="ABC1002"[^>]*>\s*<h2>ABC1002 <span[^>]*>· \d+ IDs<\/span><span class="left todo"[^>]*>8 to answer<\/span>/);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('page: a node added by hand and deleted in Figma is "Deleted in Figma", never "Gone from the HTML"', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const A = JSON.parse(JSON.stringify(L.screens.ABC1002));
    A.nodes.push({ id: 'ABC1002-TO-09', kind: 'frame', status: 'official', parent: 'ABC1002-TO', loop: null, optional: false, fp: '', origin: 'figma', node: null, figma: '1:2', cmp: null, name: 'by hand', copies: [] });
    const rep = { screens: { ABC1002: { proposed: 0, official: 1, uncertain: [], gone: ['ABC1002-TO-09'], figmaGone: ['ABC1002-TO-09'], notInFigma: [] } } };
    const html = idsPage({ ledger: { screens: { ABC1002: A }, components: null }, report: rep, irScreens: IR.screens, cmd: 'c' });
    const cards = qs(html).filter((q) => q.attrs.includes('data-key="ABC1002-TO-09"'));
    assert.equal(cards.length, 1);
    assert.match(cards[0].attrs, /data-kind="handGone"/);
    assert.match(cards[0].html, /was added by hand in Figma and is now deleted there\./);
    assert.match(cards[0].html, /Deleted in Figma/);
    assert.doesNotMatch(cards[0].html, /Gone from the HTML/);
    assert.deepEqual([...cards[0].html.matchAll(/<input type="radio" name="q\d+" value="([^"]+)"/g)].map((m) => m[1]), ['retire', 'wait']);
    assert.match(cards[0].html, /Retire its ID: the node is gone for good; the ID is never given again/);
    assert.match(cards[0].html, /Keep it waiting: I will put the node back in Figma/);
    // only in rep.gone (not figmaGone): the same single card
    const rep2 = { screens: { ABC1002: { ...rep.screens.ABC1002, figmaGone: [] } } };
    const html2 = idsPage({ ledger: { screens: { ABC1002: A }, components: null }, report: rep2, irScreens: IR.screens, cmd: 'c' });
    assert.deepEqual(qs(html2).filter((q) => q.attrs.includes('data-key="ABC1002-TO-09"')).map((q) => q.attrs.match(/data-kind="(\w+)"/)[1]), ['handGone']);
    // lost by a rebuild from the HTML (state.json lostHand): the card says the rebuild removed the node; same choices
    const html3 = idsPage({ ledger: { screens: { ABC1002: A }, components: null }, report: rep, irScreens: IR.screens, lost: { ABC1002: ['ABC1002-TO-09'] }, cmd: 'c' });
    const c3 = qs(html3).filter((q) => q.attrs.includes('data-key="ABC1002-TO-09"'));
    assert.equal(c3.length, 1);
    assert.match(c3[0].attrs, /data-kind="handGone"/);
    assert.match(c3[0].html, /was added by hand in Figma; the rebuild of ABC1002 from the HTML \(figma\.mjs plan --force\) removed its node\./);
    assert.doesNotMatch(c3[0].html, /I will put the node back/);
    assert.match(c3[0].html, /Keep it waiting: the ID stays for a node I add again by hand in Figma/);
    assert.deepEqual([...c3[0].html.matchAll(/<input type="radio" name="q\d+" value="([^"]+)"/g)].map((m) => m[1]), ['retire', 'wait']);
    // the answer retires it
    const r = applyIdsAnswers({ screens: { ABC1002: A }, components: null }, { screens: { ABC1002: { deleted: ['ABC1002-TO-09'] } } });
    assert.equal(r.ledger.screens.ABC1002.nodes.find((e) => e.id === 'ABC1002-TO-09').status, 'deleted');
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('page: when a component is asked as gone (cgone); retiring it answers the question; hand nodes of a component are listed under Details', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const C = (id, over) => ({ id, key: id.toLowerCase(), kind: 'card', screen: 'ABC1002', node: null, fp: id, next: 2, status: 'official', pending: [], nodes: [], ...over });
    const comps = { v: 1, pending: [{ key: 'card', kind: 'card', screen: 'ABC1002', node: 'n.7', fp: 'g', nodes: [], candidates: ['C-cand'] }], components: [
      C('C-gone'), // no template node, not a candidate: asked
      C('C-live', { node: 'n.2.0', nodes: [
        { id: 'C-live-01', kind: 'text', status: 'official', parent: 'C-live', fp: 'a', node: null, name: 'old' }, // gone node of a live component: asked
        { id: 'C-live-02', kind: 'text', status: 'official', parent: 'C-live', fp: 'b', node: 'n.2.0.0', name: 'here' }, // present: not asked
        { id: 'C-live-03', kind: 'frame', status: 'proposed', parent: 'C-live', fp: 'c', node: null, name: 'hand', origin: 'figma', figma: '3:4' }] }), // by hand: not asked
      C('C-cand'), // a candidate of an open question: waits for it, not asked
      C('C-del', { status: 'deleted' }), // retired already
      C('C-wait', { pending: [{ node: 'C-wait-t.1', parent: 'x', kind: 'text', fp: 'f', name: 'lbl', candidates: ['C-wait-01'] }] }), // waits for its node answers
      C('C-deadnodes', { nodes: [{ id: 'C-deadnodes-01', kind: 'text', status: 'official', parent: 'C-deadnodes', fp: 'a', node: null, name: 'x' }] })] }; // its nodes go with it
    const ledger = { screens: L.screens, components: comps };
    const html = idsPage({ ledger, report: s.report, irScreens: IR.screens, cmd: 'c' });
    const asked = qs(html).filter((q) => q.attrs.includes('data-kind="cgone"')).map((q) => q.attrs.match(/data-key="([^"]+)"/)[1]).sort();
    assert.deepEqual(asked, ['C-deadnodes', 'C-gone', 'C-live-01']);
    // the Figma id of the hand node is under Details only
    noTechIds(html);
    assert.match(html, /<details class="more cmp">[\s\S]*C-live-03[\s\S]*3:4[\s\S]*<\/details>/);
    // the answer is what the ledger accepts: retiring them, the questions are gone; a present node cannot be retired
    const r = applyIdsAnswers(ledger, { components: { deleted: asked } });
    const again = idsPage({ ledger: r.ledger, report: s.report, irScreens: IR.screens, cmd: 'c' });
    assert.ok(!qs(again).some((q) => q.attrs.includes('data-kind="cgone"')));
    assert.throws(() => applyIdsAnswers(ledger, { components: { deleted: ['C-live'] } }), IdError);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('applyIdsAnswers: everything proposed becomes official; counts after; bad answers throw IdError', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const r = applyIdsAnswers(L, { screens: { ABC1002: {} } });
    assert.equal(r.counts.screens.ABC1002.proposed, 0);
    assert.equal(r.counts.screens.ABC1002.official, 23);
    assert.equal(L.screens.ABC1002.nodes.every((e) => e.status === 'proposed'), true, 'input not mutated');
    const r2 = applyIdsAnswers(L, { screens: { ABC1002: { sections: { HE: 'HD' }, loopsDropped: ['ABC1002-TA-L01'] } } });
    assert.ok(r2.ledger.screens.ABC1002.sections.HD);
    assert.deepEqual(r2.ledger.screens.ABC1002.loops.dropped, ['ABC1002-TA-L01']);
    assert.equal(r2.loopsChanged, true);
    for (const b of [{ screens: { NOPE: {} } }, { screens: { ABC1002: { sections: { HE: 'x' } } } }, { screens: { ABC1002: { loopsDropped: ['ABC1002-ZZ'] } } }, { screens: { ABC1002: { matches: { 'n.1': 'new' } } } }, { screens: [] }, { screens: { ABC1002: { deleted: 'x' } } }, { screens: { ABC1002: { copyRows: ['ABC1002-HE-01'] } } }]) {
      assert.throws(() => applyIdsAnswers(L, b), IdError, JSON.stringify(b));
    }
    const off = applyIdsAnswers(L, { screens: { ABC1002: {} } }).ledger;
    assert.throws(() => applyIdsAnswers(off, { screens: { ABC1002: { sections: { HE: 'HD' } } } }), /official/);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('server: GET /ids serves the page; check writes nothing; save writes, keeps .bak, 400 writes nothing', async () => {
  const s = await setup();
  const srv = await serve(s);
  try {
    const f = join(s.ids, 'ABC1002.json');
    const old = readFileSync(f, 'utf8');
    const page = await fetch(new URL('ids', srv.url));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /data-screen="ABC1002"/);
    const c = await post(srv.url, 'ids/check', { screens: { ABC1002: { sections: { HE: 'HD' } } } });
    assert.equal(c.status, 200);
    const cj = await c.json();
    assert.equal(cj.screens.ABC1002.official, 23);
    const pv = cj.preview.ABC1002;
    for (const k of ['kept', 'new', 'retired', 'pending']) assert.equal(typeof pv[k], 'number', k);
    assert.deepEqual(pv.retiredInFigma, []);
    assert.ok(Object.values(pv.ids).includes('ABC1002-HD-01') || Object.values(pv.ids).some((x) => /^ABC1002-HD-/.test(x)), 'the section rename shows in the ids table');
    const dr = await (await post(srv.url, 'ids/check', { screens: { ABC1002: { loopsDropped: ['ABC1002-LI-L01'] } } })).json();
    assert.ok(dr.preview.ABC1002.new > 0, 'dropping a list shows new IDs');
    assert.equal(readFileSync(f, 'utf8'), old);
    assert.equal(existsSync(join(s.out, 'ids-report.json')) ? readFileSync(join(s.out, 'ids-report.json'), 'utf8') : '', JSON.stringify(s.report, null, 2) + '\n');
    for (const path of ['ids/check', 'ids/save']) {
      const bad = await post(srv.url, path, { screens: { ABC1002: { sections: { HE: 'x1' } } } });
      assert.equal(bad.status, 400);
      assert.match((await bad.json()).error, /section code/);
    }
    assert.equal(readFileSync(f, 'utf8'), old);
    assert.equal(existsSync(`${f}.bak`), false);
    const ok = await post(srv.url, 'ids/save', { screens: { ABC1002: { sections: { HE: 'HD' } } } });
    assert.equal(ok.status, 200);
    const j = await ok.json();
    assert.equal(j.rerun, false);
    assert.deepEqual(j.saved, [f]);
    assert.equal(readFileSync(`${f}.bak`, 'utf8'), old);
    const L = JSON.parse(readFileSync(f, 'utf8'));
    assert.ok(L.sections.HD && !L.sections.HE);
    assert.ok(L.nodes.every((e) => e.status === 'official'));
    const again = await post(srv.url, 'ids/save', { screens: { ABC1002: { sections: { HD: 'HE' } } } });
    assert.equal(again.status, 400, 'official section cannot be renamed');
    assert.match((await again.json()).error, /official/);
  } finally { await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('server: a loop answer re-runs the ids step, the template keeps its ID and the report follows', async () => {
  const s = await setup();
  const srv = await serve(s);
  try {
    const r = await post(srv.url, 'ids/save', { screens: { ABC1002: { loopsDropped: ['ABC1002-TA-L01'] } } });
    assert.equal(r.status, 200);
    const j = await r.json();
    assert.equal(j.rerun, true);
    const L = JSON.parse(readFileSync(join(s.ids, 'ABC1002.json'), 'utf8'));
    assert.deepEqual(L.loops.dropped, ['ABC1002-TA-L01']);
    const tpl = L.nodes.find((e) => e.id === 'ABC1002-TA-L01');
    assert.equal(tpl.status, 'official');
    assert.equal(tpl.copies.length, 0);
    const copy = L.nodes.filter((e) => e.node && e.node.startsWith('n.3.') && e.id !== 'ABC1002-TA-L01' && e.origin === 'html' && e.status === 'proposed');
    assert.ok(copy.length > 0, 'the former copies have new proposed IDs');
    const rep = JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8'));
    assert.ok(rep.screens.ABC1002.proposed > 0);
  } finally { await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('answer.mjs --ids without a project: the ids step run again after a list answer reads the hand files (--figma, else the last ids run\'s)', async () => {
  const s = await setup();
  try {
    const fo = join(s.d, 'fig');
    mkdirSync(join(fo, 'figma'), { recursive: true });
    assert.equal(await idsMain(['--out', s.out, '--ids', s.ids, '--figma', fo], { log() {}, err() {} }), 0);
    assert.equal(JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')).figma, fo);
    const r = await answerMain(['--ids', '--out', s.out, '--ids-dir', s.ids, '--no-open'], { log() {}, open() {} });
    try {
      const x = await post(r.url.replace(/ids$/, ''), 'ids/save', { screens: { ABC1002: { loopsDropped: ['ABC1002-TA-L01'] } } });
      assert.equal((await x.json()).rerun, true);
    } finally { await r.close(); }
    assert.equal(JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')).figma, fo, 'the rerun had --figma');
    // an explicit --figma wins
    const other = join(s.d, 'fig2');
    const r2 = await answerMain(['--ids', '--out', s.out, '--ids-dir', s.ids, '--figma', other, '--no-open'], { log() {}, open() {} });
    try {
      const x = await post(r2.url.replace(/ids$/, ''), 'ids/save', { screens: { ABC1002: { loopsDropped: ['ABC1002-TA-L02'] } } });
      assert.equal((await x.json()).rerun, true);
    } finally { await r2.close(); }
    assert.equal(JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')).figma, other);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('server: a body that is not JSON object or has a wrong content type is refused; no idsDir means 404', async () => {
  const s = await setup();
  const srv = await serve(s);
  try {
    const t = await fetch(new URL('ids/save', srv.url), { method: 'POST', headers: { 'content-type': 'text/plain', connection: 'close' }, body: '{}' });
    assert.equal(t.status, 415);
    const b = await fetch(new URL('ids/save', srv.url), { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{nope' });
    assert.equal(b.status, 400);
  } finally { await srv.close(); }
  const srv2 = await startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json') });
  try { assert.equal((await fetch(new URL('ids', srv2.url))).status, 404); } finally { await srv2.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('answer.mjs --ids opens /ids; needs ir.json; no design-system.html needed', async () => {
  const s = await setup();
  try {
    const lines = []; let opened = '';
    const r = await answerMain(['--ids', '--out', s.out, '--ids-dir', s.ids, '--no-open'], { log: (x) => lines.push(x), open: (u) => { opened = u; } });
    try {
      assert.equal(r.code, 0, lines.join('\n'));
      assert.match(r.url, /\/ids$/);
      assert.equal((await fetch(r.url)).status, 200);
    } finally { await r.close(); }
    const bad = [];
    assert.equal((await answerMain(['--ids', '--out', join(s.d, 'none'), '--no-open'], { log: (x) => bad.push(x) })).code, 2);
    assert.match(bad.join('\n'), /ir\.json/);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

const T = (id, tag, cls, text) => ({ id, kind: 'text', tag, cls, runs: [{ t: text }], kids: [] });
const F = (id, cls, kids) => ({ id, kind: 'frame', tag: 'div', cls, kids });
const second = () => ({ id: 'XYZ01', name: 'XYZ01', tree: F('n', 'screen', [F('n.0', 'head', [T('n.0.0', 'h1', 'title', 'Hello')]), F('n.1', 'body', [T('n.1.0', 'p', 'line', 'World')])]) });

// two screens; ABC1002 official, then one text node changes class (an open match question); XYZ01 stays proposed
async function setup2() {
  const d = mkdtempSync(join(tmpdir(), 'vd-idspage-'));
  const out = join(d, 'out'), ids = join(d, 'ids');
  mkdirSync(out);
  const ir = JSON.parse(JSON.stringify(IR));
  ir.screens.push(second());
  writeFileSync(join(out, 'ir.json'), JSON.stringify(ir));
  const quiet = { log() {}, err() {} };
  assert.equal(await idsMain(['--out', out, '--ids', ids], quiet), 0);
  const { approve, writeLedger } = await import('../core/ids-ledger.mjs');
  const L = readLedger(ids);
  writeLedger(ids, { screens: { ABC1002: approve(L.screens.ABC1002) } });
  const find = (n, id) => (n.id === id ? n : (n.kids || []).map((k) => find(k, id)).find(Boolean));
  find(ir.screens[0].tree, 'n.1.0').cls = 'zzz';
  writeFileSync(join(out, 'ir.json'), JSON.stringify(ir));
  assert.equal(await idsMain(['--out', out, '--ids', ids], quiet), 0);
  return { d, out, ids };
}

test('only the submitted screens become official; the others stay byte-identical', async () => {
  const s = await setup2();
  const srv = await serve(s);
  try {
    const fx = join(s.ids, 'XYZ01.json'), fa = join(s.ids, 'ABC1002.json');
    const before = readFileSync(fx, 'utf8');
    assert.match(before, /"status":"proposed"/);
    const c = await (await post(srv.url, 'ids/check', { screens: { ABC1002: {} } })).json();
    assert.equal(c.screens.XYZ01.proposed, 5);
    assert.equal(c.screens.XYZ01.official, 0);
    const r = await post(srv.url, 'ids/save', { screens: { ABC1002: {} } });
    assert.equal(r.status, 200);
    assert.equal(readFileSync(fx, 'utf8'), before);
    assert.equal(existsSync(`${fx}.bak`), false);
    const none = await post(srv.url, 'ids/save', {});
    assert.equal(none.status, 200);
    assert.equal(readFileSync(fx, 'utf8'), before);
  } finally { await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

const skipBrowser = process.env.VD_PLAYWRIGHT_FROM ? false : 'set VD_PLAYWRIGHT_FROM to a dir with node_modules/playwright-core';
test('browser: no page errors; Preview all shows counts; drop a list, answer a match, Submit one screen; the ledger follows', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup2();
  const srv = await serve(s);
  try {
    const errors = [];
    const page = await browser.newPage();
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(srv.url + 'ids');
    assert.equal(await page.locator('#vd-file-lock').count(), 0);
    assert.equal(await page.locator('section[data-screen]').count(), 2);
    // Preview all (all screens): counts in the message, nothing written
    const fa = join(s.ids, 'ABC1002.json'), fx = join(s.ids, 'XYZ01.json');
    const a0 = readFileSync(fa, 'utf8'), x0 = readFileSync(fx, 'utf8');
    await page.click('#preview-all');
    await page.waitForFunction(() => /After Submit/.test(document.getElementById('msg').textContent));
    assert.match(await page.textContent('#msg'), /ABC1002: \d+ official, \d+ waiting; XYZ01: \d+ official/);
    assert.equal(readFileSync(fa, 'utf8'), a0);
    // answer on ABC1002: drop a list, answer the match question, mark a single node
    const sec = page.locator('section[data-screen="ABC1002"]');
    await sec.locator('input.is-list[data-tpl="ABC1002-TA-L01"]').uncheck();
    const q = page.locator('div.q[data-screen="ABC1002"][data-kind="match"]');
    assert.equal(await q.count(), 1);
    assert.equal(await q.locator('span.qstate').textContent(), 'Not answered');
    assert.match(await q.getAttribute('class'), /\bopen\b/);
    const checks = [];
    page.on('request', (r) => { if (r.url().endsWith('/ids/check')) checks.push(JSON.parse(r.postData())); });
    await q.locator('input[value="new"]').check();
    assert.match(await q.getAttribute('class'), /\banswered\b/);
    assert.equal(await q.locator('span.qstate').textContent(), 'Answered: No, it is new');
    // Decide later: the card counts as answered, and nothing is sent for it
    const key = await q.getAttribute('data-key');
    await q.locator('input[value="wait"]').check();
    assert.equal(await q.locator('span.qstate').textContent(), 'Answered: Decide later: the ID waits');
    await until(() => checks.length && checks[checks.length - 1].screens.ABC1002.matches[key] === undefined, 'a check after "wait"');
    const last = checks[checks.length - 1];
    assert.equal(last.screens.ABC1002.matches[key], undefined, 'wait sends no answer');
    assert.deepEqual(last.screens.ABC1002.matches, {});
    await q.locator('input[value="new"]').check();
    await until(() => checks[checks.length - 1].screens.ABC1002.matches[key] === 'new', 'a check after "new"');
    await sec.locator('select.addsel').selectOption('ABC1002-PA-L02');
    assert.equal(await sec.locator('ul.marks li').count(), 1);
    const saved = page.waitForResponse((r) => r.url().endsWith('/ids/save'));
    await sec.locator('button.save').click();
    const resp = await saved;
    const j = await resp.json();
    assert.equal(resp.status(), 200, JSON.stringify(j));
    assert.equal(j.rerun, true, JSON.stringify(j));
    await page.waitForFunction(() => /Reloading/.test(document.getElementById('msg').textContent));
    await page.waitForLoadState('load');
    await page.waitForTimeout(1600);
    const A = JSON.parse(readFileSync(fa, 'utf8'));
    assert.deepEqual(A.loops.dropped, ['ABC1002-TA-L01']);
    assert.deepEqual(A.loops.added, ['ABC1002-PA-L02']);
    assert.equal(A.pending.length, 0);
    assert.equal(readFileSync(fx, 'utf8'), x0, 'the other screen is untouched');
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('server: the /ids/check preview takes components like the ids step does (project components false: none)', async () => {
  for (const off of [true, false]) {
    const d = mkdtempSync(join(tmpdir(), 'vd-idscmp-'));
    const out = join(d, 'out'), ids = join(d, 'ids'), proj = join(d, 'p.json');
    mkdirSync(out);
    writeFileSync(join(out, 'ir.json'), JSON.stringify(IR));
    writeFileSync(join(out, 'components.json'), JSON.stringify({ components: [{ name: 'row', kind: 'other', variants: [{ props: {}, template: { screen: 'ABC1002', node: 'n.2.0.1' }, nodes: ['n.2.0.1', 'n.2.0.2', 'n.2.2.1'].map((n) => ({ screen: 'ABC1002', node: n })) }] }] }));
    writeFileSync(proj, JSON.stringify({ version: 1, html: 'a.html', out: 'out', ids: 'ids', ...(off ? { components: false } : {}) }));
    const none = { log() {}, err() {} };
    assert.equal(await idsMain(['--project', proj], none), 0);
    const srv = await startAnswerServer({ dir: out, rulesPath: join(d, 'r.json'), idsDir: ids, idsArgs: ['--project', proj], idsProject: readProject(proj) });
    try {
      const body = { screens: { ABC1002: { loopsDropped: ['ABC1002-LI-L01'] } } };
      const pv = (await (await post(srv.url, 'ids/check', body)).json()).preview.ABC1002;
      assert.equal((await post(srv.url, 'ids/save', body)).status, 200);
      const L = readLedger(ids).screens.ABC1002;
      const real = {};
      for (const e of L.nodes) { if (e.status === 'deleted') continue; if (e.node) real[e.node] = e.id; for (const c of e.copies || []) if (c.node && c.status !== 'deleted') real[c.node] = `${e.id} [${c.i}]`; }
      assert.deepEqual(pv.ids, real, `components ${off ? 'off' : 'on'}: preview ids equal the saved ids run`);
    } finally { await srv.close(); rmSync(d, { recursive: true, force: true }); }
  }
});

test('server: GET /ids/shot/<code>.png serves the picture of a ledger screen only', async () => {
  const s = await setup();
  const fo = join(s.d, 'fig');
  mkdirSync(join(fo, 'figma'), { recursive: true });
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  writeFileSync(join(fo, 'figma', 'state.json'), JSON.stringify({ screens: { ABC1002: { root: '1:0', status: 'built' } } }));
  writeFileSync(join(fo, 'figma', 'shot-ABC1002.png'), png);
  writeFileSync(join(s.d, 'x.png'), 'secret');
  const srv = await startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json'), idsDir: s.ids, idsArgs: ['--out', s.out, '--ids', s.ids], figmaOut: fo });
  try {
    const ok = await fetch(new URL('ids/shot/ABC1002.png', srv.url));
    assert.equal(ok.status, 200);
    assert.equal(ok.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await ok.arrayBuffer()), png);
    // the page shows that picture, with the candidates of the ledger in the picker
    const page = await (await fetch(new URL('ids', srv.url))).text();
    assert.match(page, /<img src="\.\/ids\/shot\/ABC1002\.png" width="1280" height="800"/);
    assert.match(page, /<option value="ABC1002-PA-L02">/);
    for (const p of ['ids/shot/..%2Fx.png', 'ids/shot/NOPE.png', 'ids/shot/ABC1002.PNG', 'ids/shot/%2e%2e%2f%2e%2e%2fx.png']) assert.equal((await fetch(new URL(p, srv.url))).status, 404, p);
    // a ledger screen without any picture: 404
    rmSync(join(fo, 'figma', 'shot-ABC1002.png'));
    assert.equal((await fetch(new URL('ids/shot/ABC1002.png', srv.url))).status, 404);
  } finally { await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('sketch: W / H as arrays use the first entry (no NaN viewBox); nothing to draw says so', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const scr = { ...IR.screens[0], tree: { ...IR.screens[0].tree, kids: [] }, W: [360, 480], H: [800, 800] };
    const html = idsPage({ ledger: L, report: s.report, irScreens: [scr], cmd: 'c' });
    // nothing has a box: the sketch is one line that says so (width from W[0]), not an empty screen-high frame
    assert.match(html, /<svg class="sketch" viewBox="0 0 360 60"[^>]*>.*No picture yet, and ir\.json has no layout boxes/);
    assert.doesNotMatch(html, /NaN/);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('server: a copy made by hand answered "It is a row of a list" becomes row [2] of its original; its own ID is retired', async () => {
  const s = await setup();
  const fo = join(s.d, 'fig');
  mkdirSync(join(fo, 'figma'), { recursive: true });
  try {
    const { writeLedger } = await import('../core/ids-ledger.mjs');
    // the screen is built: the original list item and its text carry Figma ids
    const L0 = readLedger(s.ids);
    const A0 = L0.screens.ABC1002;
    A0.nodes.find((e) => e.id === 'ABC1002-PA-L02').figma = '1:10';
    A0.nodes.find((e) => e.id === 'ABC1002-PA-01').figma = '1:11';
    writeLedger(s.ids, { screens: { ABC1002: A0 } });
    // the scan: the item (with its text) was copied by hand next to it (Ctrl+D copies the vids)
    const b = [0, 0, 10, 10];
    writeFileSync(join(fo, 'figma', 'hand-ABC1002.json'), JSON.stringify({ screen: 'ABC1002', nodes: [
      ['ABC1002-PA-L01', '', '1:5', 'ABC1002-PA', b, '', 'FRAME', 0],
      ['ABC1002-PA-L02', '', '1:10', 'ABC1002-PA-L01', [0, 0, 100, 20], '1:5', 'FRAME', 1], ['ABC1002-PA-01', '', '1:11', 'ABC1002-PA-L02', b, '1:10', 'TEXT', 2],
      ['ABC1002-PA-L02', '', '1:20', 'ABC1002-PA-L01', [0, 20, 100, 20], '1:5', 'FRAME', 3], ['ABC1002-PA-01', '', '1:21', 'ABC1002-PA-L02', b, '1:20', 'TEXT', 4]], bare: [] }));
    assert.equal(await idsMain(['--out', s.out, '--ids', s.ids, '--figma', fo], { log() {}, err() {} }), 0);
    const A1 = readLedger(s.ids).screens.ABC1002;
    const copy = A1.nodes.find((e) => e.origin === 'figma' && e.figma === '1:20'), sub = A1.nodes.find((e) => e.origin === 'figma' && e.figma === '1:21');
    assert.ok(copy && sub, 'the copy and its text got proposed IDs of their own');
    // the page asks; the answer "It is a row of a list" marks the original and sends copyRows
    const { readHandFiles } = await import('../core/ids.mjs');
    const html = idsPage({ ledger: readLedger(s.ids), report: JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')), irScreens: IR.screens, hand: readHandFiles(fo), cmd: 'c' });
    assert.match(html, new RegExp(`data-kind="handCopy" data-key="${copy.id}" data-of="ABC1002-PA-L02"`));
    assert.doesNotMatch(html, new RegExp(`data-key="${sub.id}"`), 'the text inside the copy has no card of its own');
    const cc = qs(html).find((q) => q.attrs.includes(`data-key="${copy.id}"`));
    assert.match(cc.attrs, new RegExp(`data-below="${sub.id}"`), 'the copy\'s answer covers the node inside it');
    assert.match(cc.html, /It holds 1 node copied with it \(text[^)]*\); the answer covers them too\./);
    // on the scan's picture the copy has a box (its Figma id), the rows with no ID none
    const onScan = idsPage({ ledger: readLedger(s.ids), report: JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')), irScreens: IR.screens, hand: readHandFiles(fo), shots: { ABC1002: { file: '/x.png', w: 300, h: 300, source: 'figma-scan', boxes: {} } }, cmd: 'c' });
    assert.match(onScan, /<div class="hl fid" data-fid="1:20" [^>]*style="left:0px;top:20px;width:100px;height:20px"/);
    noTechIds(onScan);
    const srv = await startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json'), idsDir: s.ids, idsArgs: ['--out', s.out, '--ids', s.ids, '--figma', fo], figmaOut: fo });
    try {
      const r = await post(srv.url, 'ids/save', { screens: { ABC1002: { loops: { dropped: [], added: ['ABC1002-PA-L02'] }, copyRows: [copy.id] } } });
      const j = await r.json();
      assert.equal(r.status, 200, JSON.stringify(j));
      assert.equal(j.rerun, true);
      assert.equal(j.rerunError, undefined);
    } finally { await srv.close(); }
    const A2 = readLedger(s.ids).screens.ABC1002;
    const tpl = A2.nodes.find((e) => e.id === 'ABC1002-PA-L02'), txt = A2.nodes.find((e) => e.id === 'ABC1002-PA-01');
    assert.equal(tpl.loop, tpl.id, 'the original is a list');
    assert.deepEqual(tpl.copies, [{ i: '2', node: null, figma: '1:20', origin: 'figma', status: 'proposed' }]);
    assert.deepEqual(txt.copies, [{ i: '2', node: null, figma: '1:21', origin: 'figma', status: 'proposed' }]);
    for (const e of [copy, sub]) assert.equal(A2.nodes.find((x) => x.id === e.id).status, 'deleted', `${e.id} retired`);
    assert.ok(!A2.nodes.some((e) => e.origin === 'figma' && e.status !== 'deleted'), 'no separate ID left for the copy');
    // the next ids run keeps it so; Submit makes the row official and the retired IDs stay retired
    const srv2 = await startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json'), idsDir: s.ids, idsArgs: ['--out', s.out, '--ids', s.ids, '--figma', fo], figmaOut: fo });
    try { assert.equal((await post(srv2.url, 'ids/save', { screens: { ABC1002: {} } })).status, 200); } finally { await srv2.close(); }
    assert.equal(await idsMain(['--out', s.out, '--ids', s.ids, '--figma', fo], { log() {}, err() {} }), 0);
    const A3 = readLedger(s.ids).screens.ABC1002;
    assert.deepEqual(A3.nodes.find((e) => e.id === 'ABC1002-PA-L02').copies, [{ i: '2', node: null, figma: '1:20', origin: 'figma', status: 'official' }]);
    for (const e of [copy, sub]) assert.equal(A3.nodes.filter((x) => x.id === e.id).map((x) => x.status).join(), 'deleted');
    assert.ok(!A3.nodes.some((e) => e.origin === 'figma' && e.status !== 'deleted'));
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

// ---- Task 5 of plan 7: the page script ----
const approveAll = async (s) => {
  const { approve, writeLedger } = await import('../core/ids-ledger.mjs');
  const L = readLedger(s.ids);
  writeLedger(s.ids, { screens: Object.fromEntries(Object.entries(L.screens).map(([k, v]) => [k, approve(v)])) });
};
// a deleted entry the loops state still names (no card shows it): the page must send it back
const deletedEntry = (id) => ({ id, kind: 'frame', status: 'deleted', parent: 'ABC1002-TA', loop: null, optional: false, fp: '', origin: 'html', node: null, figma: null, cmp: null, name: 'tab', copies: [] });

test('page: a dropped list counts its rows\' IDs; loops entries no card shows are kept on the section; boxes carry their node path', async () => {
  const s = await setup();
  try {
    const { runIdsOn } = await import('../core/ids.mjs');
    const A = applyIdsAnswers(readLedger(s.ids), { screens: { ABC1002: { loops: { dropped: ['ABC1002-TA-L01'], added: [] } } } });
    const led = runIdsOn({ ir: IR, components: null, old: A.ledger }).ledger;
    const L = led.screens.ABC1002;
    L.nodes.push(deletedEntry('ABC1002-TA-L09'), deletedEntry('ABC1002-TA-L08'));
    L.loops = { dropped: ['ABC1002-TA-L01', 'ABC1002-TA-L09'], added: ['ABC1002-TA-L08'] };
    const html = idsPage({ ledger: led, report: null, irScreens: IR.screens, cmd: 'c' });
    const card = html.match(/<div class="list[^"]*" data-tpl="ABC1002-TA-L01"[^>]*>[\s\S]*?<p class="effect">[^<]*<\/p>/)[0];
    assert.match(card, /class="list l\d off"/);
    assert.match(card, /data-rows="n\.3\.1 n\.3\.2"/);
    const own = card.match(/data-own="([^"]*)"/)[1].split(' ').sort();
    assert.deepEqual(own, ['ABC1002-TA-02', 'ABC1002-TA-03', 'ABC1002-TA-L02', 'ABC1002-TA-L03']);
    assert.match(card, /<p class="effect">ABC1002-TA-L01 stays on the first; the others have 4 IDs of their own\.<\/p>/);
    // an active list: its rows are its copies, it has no IDs of its own
    assert.match(html, /data-tpl="ABC1002-LI-L01" data-rows="n\.2\.1 n\.2\.2" data-own=""/);
    assert.match(html, /<section class="scr" data-screen="ABC1002" data-nids="\d+" data-keep-dropped="ABC1002-TA-L09" data-keep-added="ABC1002-TA-L08">/);
    assert.match(html, /<div class="hl[^"]*" data-id="ABC1002-TA-L01" data-loop="[^"]*" data-node="n\.3\.0"/);
    assert.match(html, /<div class="hl[^"]*" data-id="ABC1002-LI-L01 \[2\]" data-loop="ABC1002-LI-L01" data-node="n\.2\.1"/);
    noTechIds(html);
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

async function openPage(browser, url, viewport = { width: 1280, height: 800 }) {
  const errors = [], dialogs = [];
  const page = await browser.newPage({ viewport });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(url + 'ids');
  return { page, errors, dialogs };
}
const saveAndReload = async (page, button) => {
  const saved = page.waitForResponse((r) => r.url().endsWith('/ids/save'));
  await button.click();
  const resp = await saved;
  const j = await resp.json();
  assert.equal(resp.status(), 200, JSON.stringify(j));
  await page.waitForFunction(() => /Reloading/.test(document.getElementById('msg').textContent));
  await page.waitForEvent('load');
  return j;
};

test('browser: a list switch previews what its IDs become; Submit with the lists as saved changes no byte; pick on the image; labels; 400 px', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup();
  await approveAll(s);
  const srv = await serve(s);
  try {
    const { page, errors } = await openPage(browser, srv.url);
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    const sec = page.locator('section.scr[data-screen="ABC1002"]');
    const card = sec.locator('div.list[data-tpl="ABC1002-TA-L01"]');
    const effect = () => card.locator('p.effect').textContent();
    assert.equal(await effect(), 'All 3 share ABC1002-TA-L01, numbered [1] [2] [3].');
    const head0 = await sec.locator('h2 span.count').textContent();
    // switch the list off: after ~300 ms the preview says how many new IDs the rows get; boxes follow the preview
    await card.locator('input.is-list').uncheck();
    assert.equal(await sec.locator('div.hl.lroot[data-id="ABC1002-TA-L01 [2]"]').count(), 0, 'the rows are not tinted as a list any more');
    await page.waitForFunction(() => /stays on the first/.test(document.querySelector('div.list[data-tpl="ABC1002-TA-L01"] p.effect').textContent));
    assert.equal(await effect(), 'ABC1002-TA-L01 stays on the first; the others get 4 new IDs.');
    assert.match(await sec.locator('div.hl[data-node="n.3.1"] b.lab').textContent(), /^TA-L0\d$/);
    assert.match(await sec.locator('div.hl[data-node="n.3.1"]').getAttribute('title'), /^ABC1002-TA-L0\d · layout · tab$/);
    assert.match(await sec.locator('h2 span.count').textContent(), /4 new/);
    // labels: shown on every box, then hidden again
    const labels = sec.locator('button.labels');
    await labels.click();
    assert.equal(await labels.getAttribute('aria-pressed'), 'true');
    assert.ok(await sec.locator('div.hl[data-id="ABC1002-HE"] b.lab').isVisible());
    assert.equal(await sec.locator('div.hl[data-id="ABC1002-HE"] b.lab').textContent(), 'HE');
    await labels.click();
    assert.equal(await sec.locator('div.hl[data-id="ABC1002-HE"] b.lab').isVisible(), false);
    // switch it on again: back to "share"
    await card.locator('input.is-list').check();
    await page.waitForFunction(() => /share/.test(document.querySelector('div.list[data-tpl="ABC1002-TA-L01"] p.effect').textContent));
    assert.equal(await effect(), 'All 3 share ABC1002-TA-L01, numbered [1] [2] [3].');
    await page.waitForFunction(() => document.querySelector('div.hl[data-node="n.3.1"] b.lab').textContent === 'TA-L01 [2]');
    assert.equal(await sec.locator('h2 span.count').textContent(), head0.replace(/\s+$/, '') + ' · after Submit: 0 new, 0 retired');
    assert.equal(await sec.locator('div.hl.lroot[data-id="ABC1002-TA-L01 [2]"]').count(), 1);
    // pick on the image: a section root does nothing, a candidate gets a mark with Unmark; Esc ends the mode
    await sec.locator('button.pick-on-image').click();
    assert.equal(await sec.locator('div.shot.picking').count(), 1);
    await sec.locator('div.hl[data-id="ABC1002-HE"]').dispatchEvent('click');
    await sec.locator('div.hl[data-id="ABC1002-TO-01"]').dispatchEvent('click');
    assert.equal(await sec.locator('ul.marks li').count(), 0);
    await sec.locator('div.hl[data-id="ABC1002-PA-L02"]').click();
    assert.equal(await sec.locator('ul.marks li[data-id="ABC1002-PA-L02"] button.unmark').count(), 1);
    assert.equal(await sec.locator('select.addsel option[value="ABC1002-PA-L02"]').evaluate((o) => o.disabled), true);
    await sec.locator('ul.marks button.unmark').click();
    assert.equal(await sec.locator('ul.marks li').count(), 0);
    assert.equal(await sec.locator('select.addsel option[value="ABC1002-PA-L02"]').evaluate((o) => o.disabled), false);
    await sec.locator('button.pick-on-image').click();
    await page.keyboard.press('Escape');
    assert.equal(await sec.locator('div.shot.picking').count(), 0);
    await sec.locator('div.hl[data-id="ABC1002-PA-L02"]').click();
    assert.equal(await sec.locator('ul.marks li').count(), 0, 'out of the mode a click marks nothing');
    // Submit with every list as saved: the ledger does not change by one byte
    const f = join(s.ids, 'ABC1002.json');
    const before = readFileSync(f, 'utf8');
    // (nothing is saved, so the page says so and does not reload)
    const sv = page.waitForResponse((r) => r.url().endsWith('/ids/save'));
    await sec.locator('button.save').click();
    const j = await (await sv).json();
    assert.equal(j.rerun, false);
    assert.deepEqual(j.saved, []);
    await page.waitForFunction(() => /^Nothing to submit on ABC1002: no question and no change$/.test(document.getElementById('msg').textContent));
    assert.equal(readFileSync(f, 'utf8'), before);
    // 400 px: no horizontal scroll
    await page.setViewportSize({ width: 400, height: 800 });
    await page.reload();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 400);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

// two screens, both official; then one text node of each changes class: one match question per screen
async function setup2b() {
  const d = mkdtempSync(join(tmpdir(), 'vd-idspage-'));
  const out = join(d, 'out'), ids = join(d, 'ids');
  mkdirSync(out);
  const ir = JSON.parse(JSON.stringify(IR));
  ir.screens.push(second());
  writeFileSync(join(out, 'ir.json'), JSON.stringify(ir));
  const quiet = { log() {}, err() {} };
  assert.equal(await idsMain(['--out', out, '--ids', ids], quiet), 0);
  const s = { d, out, ids };
  await approveAll(s);
  const find = (n, id) => (n.id === id ? n : (n.kids || []).map((k) => find(k, id)).find(Boolean));
  find(ir.screens[0].tree, 'n.1.0').cls = 'zzz';
  find(ir.screens[1].tree, 'n.0.0').cls = 'zzz';
  writeFileSync(join(out, 'ir.json'), JSON.stringify(ir));
  assert.equal(await idsMain(['--out', out, '--ids', ids], quiet), 0);
  return s;
}

test('browser: Show on image; Submit one screen keeps the unsaved answers of the other across the reload', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup2b();
  const srv = await serve(s);
  try {
    const { page, errors } = await openPage(browser, srv.url, { width: 1280, height: 600 });
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    const qa = page.locator('div.q[data-screen="ABC1002"][data-kind="match"]');
    const qx = page.locator('div.q[data-screen="XYZ01"][data-kind="match"]');
    assert.equal(await qa.count(), 1);
    assert.equal(await qx.count(), 1);
    // Show on image: the screen scrolls into view and the node's box is focused
    await qa.locator('button.show').click();
    const foc = page.locator('section.scr[data-screen="ABC1002"] div.hl.focus');
    assert.equal(await foc.count(), 1);
    assert.equal(await foc.getAttribute('data-node'), await qa.getAttribute('data-key'));
    const bb = await foc.boundingBox();
    assert.ok(bb && bb.y >= 0 && bb.y + bb.height <= 600, JSON.stringify(bb));
    // no box for it on the picture: Show says so and focuses nothing
    await page.evaluate((k) => document.querySelectorAll('div.hl').forEach((h) => { if (h.dataset.node === k) h.remove(); }), await qa.getAttribute('data-key'));
    await qa.locator('button.show').click();
    assert.equal(await page.locator('div.hl.focus').count(), 0);
    assert.match(await page.textContent('#msg'), /^Not on the picture of ABC1002/);
    await page.reload();
    // answer both questions; Submit ABC1002 only
    await qx.locator('input[value="new"]').check();
    await qa.locator('input[value="new"]').check();
    const fa = join(s.ids, 'ABC1002.json'), fx = join(s.ids, 'XYZ01.json');
    const x0 = readFileSync(fx, 'utf8');
    await saveAndReload(page, page.locator('section.scr[data-screen="ABC1002"] button.save'));
    await page.waitForFunction(() => !document.getElementById('unsaved').hidden);
    assert.equal(JSON.parse(readFileSync(fa, 'utf8')).pending.length, 0, 'the match answer is in the ledger');
    assert.equal(readFileSync(fx, 'utf8'), x0, 'the other screen is untouched');
    assert.equal(await page.locator('div.q[data-screen="ABC1002"]').count(), 0, 'the answered question is gone');
    assert.equal(await page.locator('#unsaved').textContent(), 'Unsaved answers on XYZ01.');
    const qx2 = page.locator('div.q[data-screen="XYZ01"][data-kind="match"]');
    assert.equal(await qx2.locator('input[type=radio]:checked').getAttribute('value'), 'new');
    assert.match(await qx2.getAttribute('class'), /answered/);
    // the restored answer is a real one: Submit XYZ01 saves it
    await saveAndReload(page, page.locator('section.scr[data-screen="XYZ01"] button.save'));
    assert.equal(JSON.parse(readFileSync(fx, 'utf8')).pending.length, 0);
    assert.equal(await page.locator('#unsaved').isHidden(), true);
    assert.equal(await page.locator("div.q").count(), 0);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: a list turned on again retires official IDs that are in Figma: the confirmation gives the numbers; Cancel writes nothing', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const { writeLedger } = await import('../core/ids-ledger.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup();
  await approveAll(s);
  const srv = await serve(s);
  try {
    // the list was split and submitted; the batch wrote every ID onto Figma
    assert.equal((await post(srv.url, 'ids/save', { screens: { ABC1002: { loops: { dropped: ['ABC1002-TA-L01'], added: [] } } } })).status, 200);
    assert.equal((await post(srv.url, 'ids/save', { screens: { ABC1002: {} } })).status, 200);
    const led = readLedger(s.ids);
    const L = led.screens.ABC1002;
    let k = 1;
    for (const e of L.nodes) if (e.status === 'official' && e.node) e.figma = `1:${k++}`;
    // a loops entry no card shows (its template entry is deleted): kept by every Submit
    L.nodes.push(deletedEntry('ABC1002-TA-L09'));
    L.loops = { dropped: [...L.loops.dropped, 'ABC1002-TA-L09'], added: [] };
    writeLedger(s.ids, { screens: { ABC1002: L } });
    const { page, errors, dialogs } = await openPage(browser, srv.url);
    const sec = page.locator('section.scr[data-screen="ABC1002"]');
    const card = sec.locator('div.list[data-tpl="ABC1002-TA-L01"]');
    assert.equal(await card.locator('p.effect').textContent(), 'ABC1002-TA-L01 stays on the first; the others have 4 IDs of their own.');
    await card.locator('input.is-list').check();
    await page.waitForFunction(() => /share/.test(document.querySelector('div.list[data-tpl="ABC1002-TA-L01"] p.effect').textContent));
    assert.equal(await card.locator('p.effect').textContent(), 'All 3 share ABC1002-TA-L01, numbered [1] [2] [3]. 4 IDs of the rows will be retired (4 already in Figma; the next ids batch renames those layers).');
    const f = join(s.ids, 'ABC1002.json');
    const before = readFileSync(f, 'utf8'), bak = readFileSync(`${f}.bak`, 'utf8');
    page.once('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await sec.locator('button.save').click();
    await page.waitForFunction(() => /Not submitted/.test(document.getElementById('msg').textContent));
    assert.deepEqual(dialogs, ['4 official IDs will be retired (4 already in Figma). Submit?']);
    assert.equal(readFileSync(f, 'utf8'), before, 'Cancel writes nothing');
    assert.equal(readFileSync(`${f}.bak`, 'utf8'), bak);
    // OK saves: the rows' own IDs are retired, the entry no card shows is still in the state
    page.once('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
    const j = await saveAndReload(page, sec.locator('button.save'));
    assert.equal(j.rerun, true);
    const A = JSON.parse(readFileSync(f, 'utf8'));
    assert.deepEqual(A.loops.dropped, ['ABC1002-TA-L09']);
    for (const id of ['ABC1002-TA-L02', 'ABC1002-TA-L03', 'ABC1002-TA-02', 'ABC1002-TA-03']) assert.equal(A.nodes.find((e) => e.id === id).status, 'deleted', id);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: Submit components confirms the official component IDs it retires; Cancel writes nothing; a half-typed section code asks no preview', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const { writeLedger } = await import('../core/ids-ledger.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup();
  const led = readLedger(s.ids);
  led.components = { v: 1, components: [
    { id: 'C-gone', key: 'gone', kind: 'card', screen: 'ABC1002', node: null, fp: 'g', next: 1, status: 'official', pending: [], nodes: [] },
    { id: 'C-new', key: 'new', kind: 'card', screen: 'ABC1002', node: null, fp: 'h', next: 1, status: 'proposed', pending: [], nodes: [] }], pending: [] };
  writeLedger(s.ids, led);
  const srv = await serve(s);
  try {
    const { page, errors, dialogs } = await openPage(browser, srv.url);
    const checks = [];
    page.on('request', (r) => { if (r.url().endsWith('/ids/check')) checks.push(r.postData()); });
    const qg = page.locator('#todo div.q[data-kind="cgone"][data-key="C-gone"]');
    assert.equal(await qg.getAttribute('data-official'), '1');
    assert.equal(await page.locator('#todo div.q[data-kind="cgone"][data-key="C-new"]').getAttribute('data-official'), null);
    await qg.locator('input[value="retire"]').check();
    await page.locator('#todo div.q[data-kind="cgone"][data-key="C-new"] input[value="retire"]').check();
    const f = join(s.ids, '_components.json');
    const before = readFileSync(f, 'utf8'), bak0 = existsSync(`${f}.bak`) ? readFileSync(`${f}.bak`, 'utf8') : null;
    page.once('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    await page.locator('button.save-cmp').click();
    await page.waitForFunction(() => /Not submitted/.test(document.getElementById('msg').textContent));
    assert.deepEqual(dialogs, ['1 component ID will be retired. Submit?']);
    assert.equal(readFileSync(f, 'utf8'), before, 'Cancel writes nothing');
    assert.equal(existsSync(`${f}.bak`) ? readFileSync(`${f}.bak`, 'utf8') : null, bak0);
    assert.equal(await page.locator('button.save-cmp').isDisabled(), false, 'the Submit buttons are back after Cancel');
    // a half-typed section code: a hint, no preview; a whole one is previewed
    const sec = page.locator('section.scr[data-screen="ABC1002"]');
    await sec.locator('details.more summary').click();
    const inp = sec.locator('input.sec[data-from="TO"]');
    checks.length = 0;
    await inp.fill('T');
    await page.waitForTimeout(500);
    assert.equal(checks.length, 0);
    assert.equal(await page.textContent('#msg'), 'A section code is 2 capital letters (A-Z).');
    assert.equal(await page.locator('#msg.err').count(), 0);
    await inp.fill('TB');
    await page.waitForFunction(() => document.querySelector('section.scr[data-screen="ABC1002"]').dataset.after != null);
    assert.equal(checks.length, 1);
    await inp.fill('TO');
    // OK: the component is retired; Submit all also counts it; every Submit button is off while it saves
    page.once('dialog', (d) => { dialogs.push(d.message()); d.accept(); });
    // the save request is held until the buttons are checked (no race with a fast reply)
    let release;
    const held = new Promise((r) => { release = r; });
    await page.route('**/ids/save', async (route) => { await held; await route.continue(); });
    const saved = page.waitForResponse((r) => r.url().endsWith('/ids/save'));
    await page.locator('button.save-cmp').click();
    await page.waitForFunction(() => /Saving/.test(document.getElementById('msg').textContent));
    assert.equal(await page.locator('#save').isDisabled(), true);
    assert.equal(await sec.locator('button.save').isDisabled(), true);
    release();
    await saved;
    await page.waitForEvent('load');
    assert.equal(dialogs[1], '1 component ID will be retired. Submit?');
    const C = JSON.parse(readFileSync(f, 'utf8'));
    assert.equal(C.components.find((c) => c.id === 'C-gone').status, 'deleted');
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: Submit of one screen brings back the list switches and marks of another after the reload', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup2b();
  const srv = await serve(s);
  try {
    const { page, errors } = await openPage(browser, srv.url);
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    const sa = page.locator('section.scr[data-screen="ABC1002"]');
    await sa.locator('input.is-list[data-tpl="ABC1002-TA-L01"]').uncheck();
    await sa.locator('select.addsel').selectOption('ABC1002-PA-L02');
    const fa = join(s.ids, 'ABC1002.json');
    const a0 = readFileSync(fa, 'utf8');
    await page.locator('div.q[data-screen="XYZ01"] input[value="new"]').check();
    await saveAndReload(page, page.locator('section.scr[data-screen="XYZ01"] button.save'));
    await page.waitForFunction(() => !document.getElementById('unsaved').hidden);
    assert.equal(readFileSync(fa, 'utf8'), a0, 'the other screen is not saved');
    assert.equal(await page.locator('#unsaved').textContent(), 'Unsaved answers on ABC1002.');
    assert.equal(await sa.locator('input.is-list[data-tpl="ABC1002-TA-L01"]').isChecked(), false);
    assert.match(await sa.locator('div.list[data-tpl="ABC1002-TA-L01"]').getAttribute('class'), /\boff\b/);
    assert.equal(await sa.locator('ul.marks li[data-id="ABC1002-PA-L02"] button.unmark').count(), 1);
    await page.waitForFunction(() => /stays on the first/.test(document.querySelector('div.list[data-tpl="ABC1002-TA-L01"] p.effect').textContent));
    // they are real: Submit ABC1002 saves them (its own question answered, so no gate)
    await page.locator('div.q[data-screen="ABC1002"] input[value="new"]').check();
    await saveAndReload(page, sa.locator('button.save'));
    const A = JSON.parse(readFileSync(fa, 'utf8'));
    assert.deepEqual(A.loops.dropped, ['ABC1002-TA-L01']);
    assert.deepEqual(A.loops.added, ['ABC1002-PA-L02']);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: on the scan\'s picture Show on image finds a copy made by hand; "Keep, no ID" on it (proposed) saves without a confirm and covers the node inside; Submit stays off until the reload', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const { writeLedger } = await import('../core/ids-ledger.mjs');
  const { utimesSync } = await import('node:fs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup();
  const fo = join(s.d, 'fig');
  mkdirSync(join(fo, 'figma'), { recursive: true });
  let srv = null;
  try {
    const L0 = readLedger(s.ids);
    const A0 = L0.screens.ABC1002;
    A0.nodes.find((e) => e.id === 'ABC1002-PA-L02').figma = '1:10';
    A0.nodes.find((e) => e.id === 'ABC1002-PA-01').figma = '1:11';
    writeLedger(s.ids, { screens: { ABC1002: A0 } });
    // the Figma shot (a real 1x1 PNG), then the scan, not older than the shot: the page shows the scan's boxes
    writeFileSync(join(fo, 'figma', 'state.json'), JSON.stringify({ screens: { ABC1002: { root: '1:0', status: 'built', edited: true } } }));
    writeFileSync(join(fo, 'figma', 'shot-ABC1002.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64'));
    const b = [0, 0, 10, 10];
    const hf = join(fo, 'figma', 'hand-ABC1002.json');
    writeFileSync(hf, JSON.stringify({ screen: 'ABC1002', nodes: [
      ['ABC1002-PA-L01', '', '1:5', 'ABC1002-PA', b, '', 'FRAME', 0],
      ['ABC1002-PA-L02', '', '1:10', 'ABC1002-PA-L01', [0, 0, 100, 20], '1:5', 'FRAME', 1], ['ABC1002-PA-01', '', '1:11', 'ABC1002-PA-L02', b, '1:10', 'TEXT', 2],
      ['ABC1002-PA-L02', '', '1:20', 'ABC1002-PA-L01', [0, 200, 100, 20], '1:5', 'FRAME', 3], ['ABC1002-PA-01', '', '1:21', 'ABC1002-PA-L02', [0, 200, 10, 10], '1:20', 'TEXT', 4]], bare: [] }));
    const t = new Date(Date.now() + 5000); utimesSync(hf, t, t);
    assert.equal(await idsMain(['--out', s.out, '--ids', s.ids, '--figma', fo], { log() {}, err() {} }), 0);
    const A1 = readLedger(s.ids).screens.ABC1002;
    const copy = A1.nodes.find((e) => e.origin === 'figma' && e.figma === '1:20'), sub = A1.nodes.find((e) => e.origin === 'figma' && e.figma === '1:21');
    srv = await startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json'), idsDir: s.ids, idsArgs: ['--out', s.out, '--ids', s.ids, '--figma', fo], figmaOut: fo });
    const { page, errors, dialogs } = await openPage(browser, srv.url);
    page.on('dialog', (d) => { dialogs.push(d.message()); d.dismiss(); });
    assert.match(await page.locator('section.scr[data-screen="ABC1002"] div.shot img').getAttribute('src'), /ids\/shot\/ABC1002\.png$/);
    const q = page.locator(`div.q[data-key="${copy.id}"]`);
    assert.equal(await q.count(), 1);
    assert.equal(await page.locator(`div.q[data-key="${sub.id}"]`).count(), 0, 'the node inside the copy has no card of its own');
    await q.locator('button.show').click();
    const foc = page.locator('section.scr[data-screen="ABC1002"] div.hl.focus');
    assert.equal(await foc.count(), 1);
    assert.equal(await foc.getAttribute('data-fid'), '1:20');
    assert.doesNotMatch(await page.textContent('#msg'), /Not on the picture/);
    // left unanswered, the copy is kept with its ID: the gate says so
    await page.locator('section.scr[data-screen="ABC1002"] button.save').click();
    assert.match(await page.locator('#gate').textContent(), new RegExp(`not answered on ABC1002: .*${copy.id} \\(kept with its ID if left\\)`));
    await page.locator('#gate-back').click();
    // "Keep, no ID": a proposed ID is retired, no official one: Submit asks nothing
    await q.locator('input[value="skip"]').check();
    const sec = page.locator('section.scr[data-screen="ABC1002"]');
    const saved = page.waitForResponse((r) => r.url().endsWith('/ids/save'));
    await sec.locator('button.save').click();
    assert.equal((await saved).status(), 200);
    await page.waitForFunction(() => /Reloading/.test(document.getElementById('msg').textContent));
    assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('#save,button.save,button.save-cmp')].map((x) => x.disabled)).then((v) => [...new Set(v)]), [true], 'every Submit stays off until the reload');
    await page.waitForEvent('load');
    assert.deepEqual(dialogs, []);
    const A2 = readLedger(s.ids).screens.ABC1002;
    for (const e of [copy, sub]) assert.equal(A2.nodes.find((x) => x.id === e.id).status, 'deleted', e.id);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); if (srv) await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

// two screens, both approved, then ABC1002 gets 1 open question and XYZ01 gets 2 (a changed class on two nodes)
async function setup3() {
  const d = mkdtempSync(join(tmpdir(), 'vd-idspage-'));
  const out = join(d, 'out'), ids = join(d, 'ids');
  mkdirSync(out);
  const ir = JSON.parse(JSON.stringify(IR));
  ir.screens.push(second());
  writeFileSync(join(out, 'ir.json'), JSON.stringify(ir));
  const quiet = { log() {}, err() {} };
  assert.equal(await idsMain(['--out', out, '--ids', ids], quiet), 0);
  const s = { d, out, ids };
  await approveAll(s);
  const find = (n, id) => (n.id === id ? n : (n.kids || []).map((k) => find(k, id)).find(Boolean));
  find(ir.screens[0].tree, 'n.1.0').cls = 'zzz';
  find(ir.screens[1].tree, 'n.0.0').cls = 'zzz';
  find(ir.screens[1].tree, 'n.1.0').cls = 'zzz';
  writeFileSync(join(out, 'ir.json'), JSON.stringify(ir));
  assert.equal(await idsMain(['--out', out, '--ids', ids], quiet), 0);
  return { ...s, ir };
}

test('page: questions sit in their screen; the top box lists what is left per screen with a link', async () => {
  const s = await setup3();
  try {
    const comps = { v: 1, pending: [], components: [{ id: 'C-gone', key: 'gone', kind: 'card', screen: 'XYZ01', node: null, fp: 'g', next: 1, status: 'official', pending: [], nodes: [] }] };
    const html = idsPage({ ledger: { screens: readLedger(s.ids).screens, components: comps }, report: JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8')), irScreens: s.ir.screens, cmd: 'c' });
    const sec = (code) => html.match(new RegExp(`<section class="scr" data-screen="${code}"[\\s\\S]*?</section>`))[0];
    for (const code of ['ABC1002', 'XYZ01']) {
      const inSec = (sec(code).match(/<div class="q /g) || []).length;
      const all = (html.match(new RegExp(`<div class="q [^>]*data-screen="${code}"`, 'g')) || []).length;
      assert.ok(inSec > 0 && inSec === all, `${code}: every card of the screen is inside its section (${inSec} of ${all})`);
      // under the h2, before the columns
      assert.match(sec(code), /<\/h2>\s*<div class="qs"><div class="q /);
      assert.ok(sec(code).indexOf('<div class="cols">') > sec(code).indexOf('<div class="qs">'));
    }
    const todo = html.match(/<section id="todo">[\s\S]*?<\/section>/)[0];
    assert.doesNotMatch(todo, /data-screen="(ABC1002|XYZ01)"[^>]*data-kind/, 'no screen card in the top box');
    assert.match(todo, /<p class="toc" data-screen="XYZ01"><span>XYZ01: 2 questions not answered<\/span> <a class="goto" href="#q-\d+">→ Go to<\/a><\/p>/);
    assert.match(todo, /<p class="toc" data-screen="ABC1002"><span>ABC1002: 1 question not answered<\/span>/);
    // the link goes to the first card of the screen; ids are unique
    const firstId = sec('XYZ01').match(/<div class="q open" id="(q-\d+)"/)[1];
    assert.ok(todo.includes(`data-screen="XYZ01"><span>XYZ01: 2 questions not answered</span> <a class="goto" href="#${firstId}">`));
    const ids = [...html.matchAll(/ id="(q-\d+)"/g)].map((m) => m[1]);
    assert.ok(ids.length >= 4);
    assert.equal(new Set(ids).size, ids.length);
    // the components' card stays in the top box, with its own Submit
    assert.match(todo, /<div class="q open" id="q-\d+" data-kind="cgone" data-key="C-gone"/);
    assert.match(todo, /class="save-cmp/);
    assert.match(todo, /Needs your decision \(<span id="todo-n">4<\/span>\)/);
    assert.match(sec('XYZ01'), /<span class="left todo"[^>]*>2 to answer<\/span>/);
    // no node path in what the reader sees
    noTechIds(html);
    // a screen without a question: "Nothing left", no table-of-contents line
    const s1 = await setup();
    try {
      const h1 = idsPage({ ledger: readLedger(s1.ids), report: s1.report, irScreens: IR.screens, cmd: 'c' });
      assert.match(h1, /<span class="left done">Nothing left<\/span>/);
      assert.doesNotMatch(h1, /class="toc"/);
      assert.doesNotMatch(h1, /<div class="qs">/);
    } finally { rmSync(s1.d, { recursive: true, force: true }); }
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: an unanswered question stops Submit with Go to; anyway saves the answered ones; the Submit of a screen stays in view while answering its last card', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup3();
  const srv = await serve(s);
  try {
    const { page, errors } = await openPage(browser, srv.url, { width: 1280, height: 800 });
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    const xs = page.locator('section.scr[data-screen="XYZ01"]'), as = page.locator('section.scr[data-screen="ABC1002"]');
    const cards = xs.locator('div.q');
    assert.equal(await cards.count(), 2);
    const inView = (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });
    const fx = join(s.ids, 'XYZ01.json'), fa = join(s.ids, 'ABC1002.json');
    const x0 = readFileSync(fx, 'utf8'), a0 = readFileSync(fa, 'utf8');
    // table of contents and the screen's state follow the answers
    assert.equal(await page.locator('p.toc[data-screen="XYZ01"] span').textContent(), 'XYZ01: 2 questions not answered');
    assert.equal(await xs.locator('h2 span.left').textContent(), '2 to answer');
    await cards.nth(0).locator('input[value="new"]').check();
    assert.equal(await page.locator('p.toc[data-screen="XYZ01"] span').textContent(), 'XYZ01: 1 question not answered');
    assert.equal(await xs.locator('h2 span.left').textContent(), '1 to answer');
    assert.equal(await page.locator('#todo-n').textContent(), '2');
    const second = await cards.nth(1).getAttribute('id');
    assert.equal(await page.locator('p.toc[data-screen="XYZ01"] a.goto').getAttribute('href'), `#${second}`);
    // Submit XYZ01 with one card open: the gate, nothing sent, nothing written
    const saves = [];
    page.on('request', (r) => { if (r.url().includes('/ids/save')) saves.push(r.url()); });
    await xs.locator('button.save').click();
    const gate = page.locator('#gate');
    assert.equal(await gate.isVisible(), true);
    assert.equal(await gate.getAttribute('role'), 'alertdialog');
    const t = await gate.textContent();
    assert.match(t, /1 question not answered on XYZ01: /);
    assert.match(t, /→ Go to/);
    assert.doesNotMatch(t, /\bn\.\d/, 'a node path is not shown');
    assert.equal(await gate.locator('p').count(), 1);
    assert.equal(await gate.locator('button#gate-anyway').textContent(), 'Submit the answered ones anyway');
    assert.equal(await gate.locator('button#gate-back').textContent(), 'Go back');
    assert.equal(await gate.locator('a.goto').getAttribute('href'), `#${second}`);
    await page.waitForTimeout(300);
    assert.deepEqual(saves, [], 'nothing was sent');
    assert.equal(readFileSync(fx, 'utf8'), x0);
    // Go back: the box closes, the open card is in view, nothing is sent
    await page.evaluate(() => scrollTo(0, 0));
    await gate.locator('#gate-back').click();
    assert.equal(await gate.isVisible(), false);
    assert.equal(await inView(cards.nth(1)), true);
    assert.deepEqual(saves, []);
    // Submit again: the gate again; "anyway" saves the answered one (the confirm box is not needed: nothing official is retired)
    await xs.locator('button.save').click();
    assert.equal(await gate.isVisible(), true);
    const saved = page.waitForResponse((r) => r.url().endsWith('/ids/save'));
    await gate.locator('#gate-anyway').click();
    const resp = await saved;
    assert.equal(resp.status(), 200);
    await page.waitForEvent('load');
    assert.equal(readFileSync(fa, 'utf8'), a0, 'the other screen is untouched');
    const X = JSON.parse(readFileSync(fx, 'utf8'));
    assert.equal(X.pending.length, 1, 'the answered card is in the ledger, the open one still waits');
    assert.equal(await page.locator('section.scr[data-screen="XYZ01"] div.q').count(), 1);
    assert.equal(await page.locator('p.toc[data-screen="XYZ01"] span').textContent(), 'XYZ01: 1 question not answered');
    // Submit all with an open question on two screens: one line each
    await page.locator('#save').click();
    assert.equal(await page.locator('#gate').isVisible(), true);
    assert.equal(await page.locator('#gate p').count(), 2);
    const lines = await page.locator('#gate p').allTextContents();
    assert.ok(lines.some((l) => /^1 question not answered on ABC1002: .* → Go to$/.test(l)), lines.join('|'));
    assert.ok(lines.some((l) => /^1 question not answered on XYZ01: .* → Go to$/.test(l)), lines.join('|'));
    // a click on a line's link scrolls to its card; "Go back" closes
    await page.evaluate(() => scrollTo(0, 0));
    await page.locator('#gate p a.goto').nth(1).click();
    assert.equal(await inView(page.locator('section.scr[data-screen="XYZ01"] div.q')), true);
    await page.locator('#gate-back').click();
    assert.equal(await page.locator('#gate').isVisible(), false);
    // the "N to answer" mark of a screen jumps to its first open card
    await page.evaluate(() => scrollTo(0, 0));
    await as.locator('h2 span.left.todo').click();
    assert.equal(await inView(as.locator('div.q').first()), true);
    assert.equal(await page.evaluate(() => document.activeElement.type + ':' + document.activeElement.closest('div.q').dataset.screen), 'radio:ABC1002');
    // the screen's Submit stays in view while its last card is answered
    const last = page.locator('section.scr').last();
    await last.locator('div.q').last().evaluate((e) => e.scrollIntoView({ block: 'center' }));
    await last.locator('div.q').last().locator('input[type=radio]').first().check();
    const y0 = await page.evaluate(() => scrollY);
    assert.equal(await inView(page.locator('section.scr:last-of-type button.save')), true);
    assert.equal(await inView(page.locator('#save')), true);
    assert.equal(await page.evaluate(() => scrollY), y0, 'no further scrolling');
    // 400 px: no sideways scroll
    await page.setViewportSize({ width: 400, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth) <= 400);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('server: /ids/save says how many questions are still open and the next step; nothing saved is said', async () => {
  const s = await setup3();
  const lines = [];
  const srv = await startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json'), idsDir: s.ids, idsArgs: ['--out', s.out, '--ids', s.ids], log: (l) => lines.push(l) });
  try {
    // a question answered "wait" sends nothing: the screen is saved, its question is still open; no project: no next step
    // (XYZ01 has two cards; one is answered, the other is not sent)
    const body = { screens: { XYZ01: { matches: { [readLedger(s.ids).screens.XYZ01.pending[0].node]: 'new' } } } };
    const r1 = await (await post(srv.url, 'ids/save', body)).json();
    assert.ok(r1.saved.length >= 1);
    assert.ok(r1.open.screens.XYZ01 >= 1);
    assert.equal(r1.next, null);
    assert.equal(typeof r1.open.components, 'number');
    // the same screen again with nothing new changes nothing: saved is empty and the reply still says what is open
    const r2 = await (await post(srv.url, 'ids/save', { screens: { XYZ01: {} } })).json();
    assert.deepEqual(r2.saved, [], JSON.stringify(r2));
    assert.ok(r2.open.screens.XYZ01 >= 1);
    assert.ok(lines.some((l) => /question\(s\) still open \(.*XYZ01: \d/.test(l)), lines.join('|'));
  } finally { await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
  // with a project the reply carries the next step
  const d = mkdtempSync(join(tmpdir(), 'vd-idsnext-'));
  const out = join(d, 'out'), ids = join(d, 'ids'), proj = join(d, 'p.json');
  mkdirSync(out);
  writeFileSync(join(out, 'ir.json'), JSON.stringify(IR));
  writeFileSync(join(d, 'a.html'), '<!doctype html><title>a</title>');
  writeFileSync(proj, JSON.stringify({ version: 1, html: 'a.html', out: 'out', ids: 'ids' }));
  assert.equal(await idsMain(['--project', proj], { log() {}, err() {} }), 0);
  const srv2 = await startAnswerServer({ dir: out, rulesPath: join(d, 'r.json'), idsDir: ids, idsArgs: ['--project', proj], idsProject: readProject(proj) });
  try {
    const r = await (await post(srv2.url, 'ids/save', { screens: { ABC1002: {} } })).json();
    assert.equal(typeof r.next.id, 'string');
    assert.equal(typeof r.next.cmd, 'string');
  } finally { await srv2.close(); rmSync(d, { recursive: true, force: true }); }
});

test('openQuestions: the keys of the cards idsPage shows, per screen and for the components', async () => {
  const s = await setup3();
  try {
    const comps = { v: 1, pending: [], components: [{ id: 'C-gone', key: 'gone', kind: 'card', screen: 'XYZ01', node: null, fp: 'g', next: 1, status: 'official', pending: [], nodes: [] }] };
    const ledger = { screens: readLedger(s.ids).screens, components: comps };
    const report = JSON.parse(readFileSync(join(s.out, 'ids-report.json'), 'utf8'));
    const html = idsPage({ ledger, report, irScreens: s.ir.screens, cmd: 'c' });
    const o = openQuestions({ ledger, report });
    const cards = qs(html).filter((q) => /data-screen=/.test(q.attrs)), cmp = qs(html).filter((q) => !/data-screen=/.test(q.attrs));
    for (const code of Object.keys(ledger.screens)) assert.equal((o.screens[code] || []).length, cards.filter((q) => q.attrs.includes(`data-screen="${code}"`)).length, code);
    assert.ok(Object.keys(o.screens).length >= 2);
    assert.equal(o.components.length, cmp.length);
    assert.ok(cmp.length >= 1);
    assert.deepEqual(openQuestions({ ledger: { screens: {}, components: null } }), { screens: {}, components: [] });
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: after Submit the page says what is next or what is still open', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup3();
  const srv = await serve(s);
  try {
    const { page, errors } = await openPage(browser, srv.url, { width: 1280, height: 800 });
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    const as = () => page.locator('section.scr[data-screen="ABC1002"]'), xs = () => page.locator('section.scr[data-screen="XYZ01"]');
    // the only question of ABC1002 is "decide later": no gate, nothing changes in the ledger, so nothing is saved and it is said (no reload)
    assert.equal(await as().locator('div.q').count(), 1);
    await as().locator('div.q input[value="wait"]').check();
    await as().locator('button.save').click();
    await page.waitForFunction(() => /^Nothing saved: 1 question still open\. Still open: XYZ01 \(2\)$/.test(document.getElementById('msg').textContent));
    assert.equal(await page.locator('#gate').isVisible(), false);
    // XYZ01: one card answered, the other "decide later": saved, and after the reload the page says one is still open
    const cards = xs().locator('div.q');
    assert.equal(await cards.count(), 2);
    await cards.nth(0).locator('input[value="new"]').check();
    await cards.nth(1).locator('input[value="wait"]').check();
    const loaded = page.waitForEvent('load');
    await xs().locator('button.save').click();
    await loaded;
    assert.equal(await page.locator('#gate').isVisible(), false);
    assert.match(await page.locator('#msg').textContent(), /XYZ01 still has 1 open question/);
    // answer the last one: all answered (no project: no next step)
    await xs().locator('div.q input[type=radio]').first().check();
    const loaded2 = page.waitForEvent('load');
    await xs().locator('button.save').click();
    await loaded2;
    assert.match(await page.locator('#msg').textContent(), /^XYZ01: all answered\. Still open: ABC1002 \(1\)/);
    // answering ABC1002 too: all answered everywhere, then (no project) no next step
    await as().locator('div.q input[type=radio]').first().check();
    const loaded3 = page.waitForEvent('load');
    await as().locator('button.save').click();
    await loaded3;
    assert.match(await page.locator('#msg').textContent(), /^All answered\.$/);
    // nothing left and nothing changed: nothing to submit, said, no reload
    await xs().locator('button.save').click();
    await page.waitForFunction(() => /^Nothing to submit on XYZ01: no question and no change$/.test(document.getElementById('msg').textContent));
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: Submit of one screen names the other screens that are still open, never "All answered."; a failed ids rerun is shown', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup3();
  const srv = await serve(s);
  try {
    const { page, errors } = await openPage(browser, srv.url, { width: 1280, height: 800 });
    page.on('dialog', (d) => { errors.push(`dialog: ${d.message()}`); d.dismiss(); });
    const as = page.locator('section.scr[data-screen="ABC1002"]');
    await as.locator('div.q input[type=radio]').first().check();
    const loaded = page.waitForEvent('load');
    await as.locator('button.save').click();
    await loaded;
    const t = await page.locator('#msg').textContent();
    assert.match(t, /ABC1002: all answered\. Still open: XYZ01 \(2\)/);
    assert.doesNotMatch(t, /All answered\./);
    // a failed ids rerun (the reply is simulated) is shown, not "All answered."
    await page.route('**/ids/save', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ saved: ['x'], rerun: false, rerunError: 'boom', open: { screens: {}, components: 0 }, next: { id: 'a', why: 'w', cmd: 'c' } }) }));
    await page.locator('section.scr[data-screen="XYZ01"] div.q input[value="new"]').first().check();
    await page.locator('section.scr[data-screen="XYZ01"] div.q input[value="wait"]').last().check();
    const loaded2 = page.waitForEvent('load');
    await page.locator('section.scr[data-screen="XYZ01"] button.save').click();
    await loaded2;
    const t2 = await page.locator('#msg').textContent();
    assert.match(t2, /The ids step failed: boom/);
    assert.doesNotMatch(t2, /All answered\./);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('server: /ids/save that saved the ledger but cannot count the open questions replies 200 with openError, never "Not saved"', async () => {
  const s = await setup();
  const lines = [];
  const srv = await startAnswerServer({ dir: s.out, rulesPath: join(s.d, 'r.json'), idsDir: s.ids, idsArgs: ['--out', s.out, '--ids', s.ids], log: (l) => lines.push(l) });
  try {
    // the ids report is broken after the page was opened: the open questions cannot be counted
    writeFileSync(join(s.out, 'ids-report.json'), '{broken');
    const f = join(s.ids, 'ABC1002.json');
    const r = await post(srv.url, 'ids/save', { screens: { ABC1002: { sections: { HE: 'HD' } } } });
    const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j));
    assert.deepEqual(j.saved, [f]);
    assert.ok(JSON.parse(readFileSync(f, 'utf8')).sections.HD, 'the ledger was saved');
    assert.equal(j.open, null);
    assert.match(j.openError, /JSON/);
    assert.ok(lines.some((l) => /^saved 1 ledger file\(s\) into /.test(l)), lines.join('|'));
    assert.ok(lines.some((l) => /could not count the open questions/.test(l)), lines.join('|'));
  } finally { await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: a save whose open questions could not be counted says what was saved, never "All answered"', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup3();
  const srv = await serve(s);
  try {
    const { page, errors } = await openPage(browser, srv.url, { width: 1280, height: 800 });
    await page.route('**/ids/save', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ saved: ['x'], rerun: false, open: null, openError: 'bad report', next: null }) }));
    const as = page.locator('section.scr[data-screen="ABC1002"]');
    await as.locator('div.q input[type=radio]').first().check();
    const loaded = page.waitForEvent('load');
    await as.locator('button.save').click();
    await loaded;
    const t = await page.locator('#msg').textContent();
    assert.match(t, /Saved ABC1002/);
    assert.match(t, /could not count the open questions: bad report/);
    assert.doesNotMatch(t, /All answered/);
    assert.deepEqual(errors, []);
    await page.close();
  } finally { await browser.close(); await srv.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('browser: Retire all gone chooses Retire on the unanswered Gone from the HTML cards only; hidden when there is none', { skip: skipBrowser }, async () => {
  const { launchBrowser } = await import('../core/browser.mjs');
  const browser = await launchBrowser(LOCAL_ONLY);
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const A = JSON.parse(JSON.stringify(L.screens.ABC1002));
    A.nodes.push({ id: 'ABC1002-TO-09', kind: 'frame', status: 'official', parent: 'ABC1002-TO', loop: null, optional: false, fp: '', origin: 'figma', node: null, figma: '1:2', cmp: null, name: 'by hand', copies: [] });
    const rep = { screens: { ABC1002: { proposed: 0, official: 1, uncertain: [], gone: ['ABC1002-TO-02', 'ABC1002-HE-01', 'ABC1002-TO-09'], figmaGone: [], notInFigma: [] } } };
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // served over http (a page opened as a file is locked)
    let body = idsPage({ ledger: { screens: { ABC1002: A }, components: null }, report: rep, irScreens: IR.screens, cmd: 'c' });
    await page.route('http://vd.test/**', (r) => r.fulfill({ contentType: 'text/html', body }));
    await page.goto('http://vd.test/ids');
    assert.equal(await page.isVisible('#retire-gone'), true);
    const radio = (key, v) => page.locator(`div.q[data-key="${key}"] input[value="${v}"]`);
    await radio('ABC1002-HE-01', 'wait').check(); // answered already: left as it is
    await page.click('#retire-gone');
    assert.equal(await radio('ABC1002-TO-02', 'retire').isChecked(), true);
    assert.equal(await radio('ABC1002-HE-01', 'wait').isChecked(), true);
    assert.equal(await radio('ABC1002-TO-09', 'retire').isChecked(), false, 'added by hand (handGone): not touched');
    assert.match(await page.textContent('#msg'), /^1 gone ID\(s\) set to Retire/);
    body = idsPage({ ledger: L, report: s.report, irScreens: IR.screens, cmd: 'c' });
    await page.goto('http://vd.test/ids2');
    assert.equal(await page.isVisible('#retire-gone'), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); rmSync(s.d, { recursive: true, force: true }); }
});

test('plan 14 Task 14: section#renamed lists formerId pairs before the screens, only when a component has one', async () => {
  const s = await setup();
  try {
    const L = readLedger(s.ids);
    const plain = idsPage({ ledger: L, report: s.report, irScreens: IR.screens, cmd: 'c' });
    assert.doesNotMatch(plain, /id="renamed"|IDs renamed/);
    const comps = { v: 1, pending: [], components: [
      { id: 'C-A2-Card', formerId: 'C-Card', key: 'A2-Card', kind: 'other', screen: null, node: null, fp: '', next: 1, status: 'official', pending: [], nodes: [] },
      { id: 'C-Card', key: 'Card', kind: 'other', screen: null, node: null, fp: '', next: 1, status: 'deleted', pending: [], nodes: [] }] };
    const html = idsPage({ ledger: { ...L, components: comps }, report: s.report, irScreens: IR.screens, cmd: 'c' });
    const sec = /<section id="renamed">([\s\S]*?)<\/section>/.exec(html);
    assert.ok(sec, 'section#renamed');
    assert.match(sec[1], /<h2>IDs renamed by the shared design system<\/h2>/);
    assert.match(sec[1], /<li><code>C-Card<\/code> → <code>C-A2-Card<\/code><\/li>/);
    assert.ok(html.indexOf('id="renamed"') < html.indexOf('<section class="scr"'));
  } finally { rmSync(s.d, { recursive: true, force: true }); }
});
