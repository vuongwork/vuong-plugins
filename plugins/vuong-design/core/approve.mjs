#!/usr/bin/env node
// Approve server (R90): open report.html of a layout / ds / figma check run in the browser and save the findings ticked
// there into the allowlist file, so the user never copies allowlistDraft entries by hand.
//
//   node core/approve.mjs --out <run output folder> --allowlist <vd-allowlist.json> [--port <n>] [--no-open]
//   node core/approve.mjs --project <vd-project.json> [--figma] [options]   (R91: allowlist and out from the project
//     file; out is the ds folder, or with --figma the figma folder, whose report is the check on real Figma)
//
// Reads <out>/report.html and <out>/report.json. A missing allowlist file is created ({ "allowlist": [] }).
// Serves on 127.0.0.1 only (port 0 = any free port, the default) and opens the page unless --no-open.
//   GET  /         -> report.html
//   GET  /allowlist -> { entries: [{ file, screen, node, width, kind }] } the approved entries of the file now, so the
//                     page marks findings submitted since the report was made as saved
//   POST /approve  -> body { approve: [{ file, screen, kind, node, width, reason? }], rebuild?: { screens: [raw screen
//                     id], components: [name] }, fix?: n, dropKept?: [raw screen id] }, content-type application/json.
//                     Each item must be an open finding of report.json (its allowlistDraft entry), and one the gate
//                     can allowlist (pipeline.gate: never an unexplained norm root outside a real-Figma check, nor a
//                     record-check or norm-layout root). The draft entry is saved with approved: true and the reason
//                     (at most 500 characters; empty: "approved in report.html <date>"); an entry of the file for the
//                     same file / screen / node / width / kind is replaced, every other entry and key is kept. All or
//                     nothing: one bad item saves none (400, the errors listed). The old file is copied to
//                     <allowlist>.bak, the new one is checked with readAllowlist before it replaces the old one.
//                     Plan 8 (the Figma approve page: per finding Keep the Figma version / Rebuild from the HTML / I will
//                     fix it in Figma): "approve" may be empty when the report is a real-Figma check (figmaReal) or the
//                     body has "rebuild" or "fix" (then no allowlist write, no .bak). "rebuild" is checked by mergeRebuild
//                     (a screen of the report; never a screen with a kept finding: in "approve", or kept on an earlier
//                     Submit = an approved entry of this report's stage in the allowlist, the entries GET /allowlist
//                     lists, on a screen of the report). A finding kept in "approve" on a screen of the unused
//                     rebuild.json (an earlier Submit chose to rebuild it) is refused too. A non-empty "rebuild" writes
//                     <out>/rebuild.json = { v: 1, screens, components, at: ISO, report }, its lists joined with those
//                     of the unused rebuild.json (written through .tmp after the allowlist; next.mjs turns it into
//                     figma.mjs plan --force, before the check the saved keeps make out of date). report = the report the
//                     choice was made on (gates.mjs reportStamp: its "generated"). Unused = pending in gates.mjs
//                     readRebuild: no "used" key (figma.mjs plan sets it) and not 'older' (a later check where none of
//                     its screens fails any more).
//                     "fix" (findings the user fixes in Figma) is a count, written nowhere. "dropKept" (the page's button
//                     "Rebuild anyway: drop the kept entries for <S>", a real-Figma check only): screens of "rebuild"
//                     whose keeps saved on earlier Submits are no conflict; those figma-stage entries (the ones GET
//                     /allowlist lists, on that screen of the report) are removed from the allowlist (every other entry
//                     and key kept; saved the usual way, old file to .bak), then rebuild.json is written. A keep in the
//                     same body stays a conflict; ds-stage entries and other screens are never touched. "dropRebuild"
//                     (fix round 1 of Task 6b, the page's button "Cancel the rebuild of <S>"): screens (or cmp:<name>)
//                     of the unused rebuild.json the user no longer wants rebuilt (checkDropRebuild: each must be in it
//                     and not in this body's "rebuild"); a keep on them is no conflict. They are removed from
//                     rebuild.json first (other keys kept; written through .tmp; the file deleted when nothing is left;
//                     a "rebuild" in the same body is joined with what is left), then the keeps are saved. Any error in
//                     any part: 400, nothing written. Should the allowlist write then fail, the reply is 500 "cancelled
//                     the rebuild of <S> already; the keeps were not saved: <message>" (rebuild.json stays changed;
//                     with a "rebuild" in the same body the cancel is not written first: 400, nothing written).
//                     "rebuild", "fix" and "dropRebuild" are only for a figma.mjs check (a report screen with "figma",
//                     or figmaReal): on a ds report each is refused (400, nothing written), as "dropKept" is.
//                     Reply { saved, total, path, backup (null when the allowlist was not written), rebuild: <rebuild.json
//                     path> | null, fix, dropped: [{ file, screen, node, width, kind }], cancelled: [id of dropRebuild], next }: next = nextSteps(project).next (next.mjs) when started with a project,
//                     else null (a failure there is logged, never fails the save).
//   GET  /rebuild-info -> { lost: { [raw screen id]: [ID] }, pending: [raw screen id], at: ISO | null }: the official IDs of nodes added
//                     by hand in Figma that a rebuild of each screen of the report loses (figma.mjs forceLost on the
//                     ledger of <out>/state.json idsDir; no state.json or idsDir: {}), and the screens of the unused
//                     rebuild.json (an earlier Submit chose to rebuild them) with the time it was chosen.
// A request whose Host is not this server's address, or whose Origin is another site, is refused (403).
// Runs until Ctrl+C. Exit codes: 2 usage / setup error.
//
// mergeApprovals({ file, report, approve, today, allowEmpty = false }) -> { file, saved, errors }: the pure merge (file =
// the parsed allowlist file, an array or { allowlist: [...] }; report = the parsed report.json; allowEmpty: approve: []
// is valid and saves 0).
// mergeRebuild({ report, approve, rebuild, saved = [], pending = [], dropKept }) -> { rebuild: { screens, components } |
// null, errors }: the checked rebuild list of the body (null when absent or empty). saved = kept entries of earlier
// Submits [{ screen, node }], pending = the screens of the unused rebuild.json, dropKept = screens of rebuild whose
// saved keeps are dropped (no conflict for them; must be strings, screens of rebuild). Errors: "<S>: rebuilding the screen drops the
// kept edit on <node>" (a rebuild screen kept in approve; "(kept on an earlier Submit, in the allowlist)" for saved),
// "<S>: chosen to rebuild on an earlier Submit (rebuild.json); choose Rebuild or I will fix it in Figma for <node>" (a
// finding kept in approve on a pending screen).
// checkDropRebuild({ dropRebuild, pending, rebuild }) -> { drop, errors }: the body's "dropRebuild" against the pending
// rebuild.json ({ screens, components } | null) and the body's "rebuild". Errors: '"dropRebuild" must be a list of
// screens', "<S>: not in the rebuild chosen earlier (rebuild.json)", "<S>: rebuilt in this Submit: its rebuild cannot be
// cancelled too"; drop is empty on any error.
// dropKeptEntries({ file, report, screens }) -> { file, dropped }: the allowlist file without the figma-stage keeps saved
// on those screens (the entries GET /allowlist lists for a real-Figma report, on a screen of the report); dropped = the
// removed entries as { file, screen, node, width, kind }.
// startApproveServer({ dir, allowlistPath, port, host, log, project }) -> { url, server, close }; project = the parsed
// project file (readProject) for the reply's next step, or null.
import { copyFileSync, existsSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { openBrowser } from './answer.mjs';
import { readAllowlist } from './layout.mjs';
import { readProject, projectDefaults } from './project-file.mjs';
import { entryCovers, stageOf } from './pipeline.mjs';
import { readRebuild, reportStamp } from './gates.mjs';

const REASON_MAX = 500;
const BODY_MAX = 1 << 20;
const KINDS = new Set(['root', 'approval', 'crop', 'edited']); // edited (R101): keep a screen edited by hand in Figma
// R102: an entry of the other stage (ds / figma) is not the same entry: an approval on a figma check keeps the ds one
const same = (a, b) => a.file === b.file && a.screen === b.screen && a.node === b.node && a.width === b.width && a.kind === b.kind && stageOf(a) === stageOf(b);

export function mergeApprovals({ file, report, approve, today = new Date().toISOString().slice(0, 10), allowEmpty = false }) {
  const errors = [];
  const list = Array.isArray(file) ? file : file && Array.isArray(file.allowlist) ? file.allowlist : null;
  if (!list) return { file, saved: 0, errors: ['the allowlist file must be an array or { "allowlist": [...] }'] };
  if (!Array.isArray(approve) || (!approve.length && !allowEmpty)) return { file, saved: 0, errors: ['"approve" must be a non-empty array'] };
  const screens = (report && report.screens) || [];
  const add = [];
  for (const a of approve) {
    const what = a && `${a.file} ${a.screen} ${a.kind} ${a.node} at ${a.width}`;
    if (!a || typeof a !== 'object' || !KINDS.has(a.kind) || ![a.file, a.screen, a.node].every((x) => typeof x === 'string') || !['A', 'B'].includes(a.width)) {
      errors.push(`not an item: ${JSON.stringify(a)}`); continue;
    }
    const reason = a.reason == null ? '' : a.reason;
    if (typeof reason !== 'string' || reason.length > REASON_MAX) { errors.push(`${what}: the reason is a text of at most ${REASON_MAX} characters`); continue; }
    const s = screens.find((x) => x.summary && x.summary.file === a.file && x.summary.screen === a.screen);
    const draft = s && (s.allowlistDraft || []).find((d) => d.kind === a.kind && d.node === a.node && d.width === a.width);
    if (!draft) { errors.push(`${what}: not an open finding of this run`); continue; }
    if (a.kind === 'root') {
      const r = (s.report.roots || []).find((x) => x.id === a.node && x.width === a.width && !x.explainedBy);
      if (r && r.layer === 'norm' && !(s.report.figmaReal && !r.recordCheck && !r.on)) { errors.push(`${what}: an unexplained norm root cannot be allowlisted (a plugin bug)`); continue; }
    }
    if (a.kind === 'crop' && (s.gate.open.cropsLinked || []).some((x) => x.id === a.node && x.width === a.width)) {
      errors.push(`${what}: this crop passes only with the entry of its layout error`); continue;
    }
    const e = { ...draft, reason: reason.trim() || `approved in report.html ${today}`, approved: true };
    const i = add.findIndex((x) => same(x, e));
    if (i >= 0) add[i] = e; else add.push(e);
  }
  if (errors.length) return { file, saved: 0, errors };
  const merged = [...list.filter((x) => !add.some((e) => x && same(x, e))), ...add];
  return { file: Array.isArray(file) ? merged : { ...file, allowlist: merged }, saved: add.length, errors };
}

// plan 8: the screens (and components) to rebuild from the HTML, chosen on the Figma approve page
export function mergeRebuild({ report, approve, rebuild, saved = [], pending = [], dropKept }) {
  const keeps = Array.isArray(approve) ? approve.filter((a) => a && typeof a === 'object') : [];
  const early = keeps.filter((a) => pending.includes(a.screen))
    .map((a) => `${a.screen}: chosen to rebuild on an earlier Submit (rebuild.json); choose Rebuild or I will fix it in Figma for ${a.node}`);
  if (rebuild == null) return { rebuild: null, errors: dropKept == null ? early : [...early, '"dropKept" needs "rebuild"'] };
  const strings = (x) => Array.isArray(x) && x.every((k) => typeof k === 'string' && k);
  if (typeof rebuild !== 'object' || Array.isArray(rebuild) || !strings(rebuild.screens) || !(rebuild.components == null || strings(rebuild.components))) {
    return { rebuild: null, errors: ['"rebuild" must be { "screens": [screen], "components": [name] }'] };
  }
  const known = new Set(((report && report.screens) || []).map((s) => s.summary && s.summary.screen));
  const screens = [...new Set(rebuild.screens)], components = [...new Set(rebuild.components || [])];
  const errors = screens.filter((s) => !known.has(s)).map((s) => `${s}: not a screen of this report`);
  const drop = Array.isArray(dropKept) ? dropKept : [];
  if (!(dropKept == null || strings(dropKept))) errors.push('"dropKept" must be a list of screens');
  else for (const s of drop) if (!screens.includes(s)) errors.push(`${s}: "dropKept" is only for a screen rebuilt in this Submit`);
  for (const s of screens) {
    for (const a of keeps) if (a.screen === s) errors.push(`${s}: rebuilding the screen drops the kept edit on ${a.node}`);
    if (drop.includes(s)) continue; // the user chose to drop the keeps saved earlier on this screen
    for (const e of saved) if (e.screen === s) errors.push(`${s}: rebuilding the screen drops the kept edit on ${e.node} (kept on an earlier Submit, in the allowlist)`);
  }
  errors.push(...early);
  if (errors.length) return { rebuild: null, errors };
  return { rebuild: screens.length || components.length ? { screens, components } : null, errors };
}

// the approved entries of the report's stage in the allowlist file (R101 / R102: an entry made from another measurement
// of a finding still open is not saved), as GET /allowlist lists them
function savedEntries(raw, rep) {
  const stage = rep.screens.some((s) => s.report && s.report.figmaReal) ? 'figma' : 'ds';
  const drafts = new Map(rep.screens.flatMap((s) => (s.allowlistDraft || []).map((d) => [[d.file, d.screen, d.kind, d.node, d.width].join('|'), d])));
  return (Array.isArray(raw) ? raw : raw.allowlist).filter((e) => e && e.approved === true && stageOf(e) === stage)
    .filter((e) => { const d = drafts.get([e.file, e.screen, e.kind, e.node, e.width].join('|')); return !d || entryCovers(e, d); })
    .map(({ file, screen, node, width, kind }) => ({ file, screen, node, width, kind }));
}

// plan 8 (Task 5b): "Rebuild anyway": the keeps saved on earlier Submits of a real-Figma report on these screens go
const keyOf = (e) => [e.file, e.screen, e.kind, e.node, e.width].join('|');
export function dropKeptEntries({ file, report, screens }) {
  const list = Array.isArray(file) ? file : file.allowlist;
  const rep = { screens: (report && report.screens) || [] };
  if (!screens.length || !rep.screens.some((s) => s.report && s.report.figmaReal)) return { file, dropped: [] };
  const on = new Set(rep.screens.map((s) => s.summary && `${s.summary.file}|${s.summary.screen}`));
  const dropped = savedEntries(list, rep).filter((e) => screens.includes(e.screen) && on.has(`${e.file}|${e.screen}`));
  if (!dropped.length) return { file, dropped };
  const gone = new Set(dropped.map(keyOf));
  const kept = list.filter((x) => !(x && x.approved === true && stageOf(x) === 'figma' && gone.has(keyOf(x))));
  return { file: Array.isArray(file) ? kept : { ...file, allowlist: kept }, dropped };
}

// plan 8: rebuild.json not used yet (no "used": figma.mjs plan sets it) and not 'older' -> its lists
// (gates.mjs readRebuild: the same reading as next.mjs and plan)
function pendingRebuild(dir) {
  const r = readRebuild(dir);
  return r.state === 'pending' ? { screens: r.screens, components: r.components, at: r.at, json: r.json } : null;
}

// fix round 1 of Task 6b: the body's "dropRebuild" (screens, or cmp:<name>) checked against the pending rebuild.json and
// this Submit's "rebuild" -> { drop: [id], errors }
export function checkDropRebuild({ dropRebuild, pending, rebuild }) {
  if (dropRebuild == null) return { drop: [], errors: [] };
  if (!Array.isArray(dropRebuild) || !dropRebuild.every((x) => typeof x === 'string' && x)) return { drop: [], errors: ['"dropRebuild" must be a list of screens'] };
  const drop = [...new Set(dropRebuild)], errors = [];
  const inPend = (x) => !!pending && (x.startsWith('cmp:') ? pending.components.includes(x.slice(4)) : pending.screens.includes(x));
  const rbNow = rebuild && typeof rebuild === 'object' && !Array.isArray(rebuild) ? [...(Array.isArray(rebuild.screens) ? rebuild.screens : []), ...(Array.isArray(rebuild.components) ? rebuild.components.map((c) => `cmp:${c}`) : [])] : [];
  for (const x of drop) {
    if (rbNow.includes(x)) errors.push(`${x}: rebuilt in this Submit: its rebuild cannot be cancelled too`);
    else if (!inPend(x)) errors.push(`${x}: not in the rebuild chosen earlier (rebuild.json)`);
  }
  return { drop: errors.length ? [] : drop, errors };
}

function saveFile(path, data) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(data, null, 1)}\n`);
  readAllowlist(tmp); // throws on a file the run would refuse
  let backup = null;
  if (existsSync(path)) { backup = `${path}.bak`; copyFileSync(path, backup); }
  renameSync(tmp, path);
  return backup;
}

function readRaw(path) {
  if (!existsSync(path)) return { allowlist: [] };
  readAllowlist(path); // same checks as the run
  return JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
}

export function startApproveServer({ dir, allowlistPath, port = 0, host = '127.0.0.1', log = () => {}, project = null }) {
  const reply = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  };
  const server = http.createServer((req, res) => {
    const addr = server.address();
    const allowed = new Set([`127.0.0.1:${addr.port}`, `localhost:${addr.port}`]);
    if (!allowed.has(String(req.headers.host))) return reply(res, 403, { error: 'wrong host' });
    if (req.headers.origin && !allowed.has(String(req.headers.origin).replace(/^https?:\/\//, ''))) return reply(res, 403, { error: 'wrong origin' });
    const path = new URL(req.url, 'http://x').pathname;
    if (req.method === 'GET' && (path === '/' || path === '/report.html')) return reply(res, 200, readFileSync(join(dir, 'report.html'), 'utf8'), 'text/html; charset=utf-8');
    if (req.method === 'GET' && path === '/allowlist') {
      try {
        const raw = readRaw(allowlistPath);
        // R101: an entry for a finding the report still lists as open, made from another measurement (it no longer
        // covers it), is not "saved": the box stays open so the finding can be approved again with today's numbers
        const rep = existsSync(join(dir, 'report.json')) ? JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) : { screens: [] };
        // R102: only the entries of this report's stage (a figma check report: figmaReal) are its saved ones
        return reply(res, 200, { entries: savedEntries(raw, rep) });
      } catch (e) { return reply(res, 400, { error: e.message }); }
    }
    if (req.method === 'GET' && path === '/rebuild-info') {
      (async () => {
        const lost = {};
        const sp = join(dir, 'state.json');
        const st = existsSync(sp) ? JSON.parse(readFileSync(sp, 'utf8')) : null;
        if (st && st.idsDir) {
          const { forceLost } = await import('./figma.mjs');
          const { screenCode } = await import('./ids-format.mjs');
          const rep = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
          const raws = [...new Set((rep.screens || []).map((s) => s.summary && s.summary.screen).filter((s) => typeof s === 'string'))];
          const ids = forceLost(raws, resolve(dir, st.idsDir)).ids;
          for (const r of raws) {
            let code;
            try { code = screenCode(r); } catch { continue; }
            if (ids[code]) lost[r] = ids[code];
          }
        }
        const pend = pendingRebuild(dir);
        reply(res, 200, { lost, pending: pend ? pend.screens : [], at: pend ? pend.at : null });
      })().catch((e) => reply(res, 400, { error: e.message }));
      return undefined;
    }
    if (req.method === 'POST' && path === '/approve') {
      if (!/^application\/json\b/.test(String(req.headers['content-type']))) return reply(res, 415, { error: 'content-type must be application/json' });
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > BODY_MAX) { req.destroy(); return; } chunks.push(c); });
      req.on('end', async () => {
        try {
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
          // plan 8: a real-Figma check, or a body with a rebuild list or findings to fix in Figma, may keep none
          const figmaReal = (report.screens || []).some((s) => s.report && s.report.figmaReal);
          const allowEmpty = figmaReal || body.rebuild != null || body.fix != null || body.dropRebuild != null;
          const raw = readRaw(allowlistPath);
          const { file, saved, errors } = mergeApprovals({ file: raw, report, approve: body.approve, allowEmpty });
          // keeps of earlier Submits (on a screen of this report) and the rebuild list an earlier Submit left unused
          const on = new Set((report.screens || []).map((s) => s.summary && `${s.summary.file}|${s.summary.screen}`));
          const earlier = savedEntries(raw, { screens: report.screens || [] }).filter((e) => on.has(`${e.file}|${e.screen}`));
          const pend0 = pendingRebuild(dir);
          // fix round 1: the screens / components of the pending rebuild.json the user cancels ("dropRebuild"): no
          // conflict for a keep on them any more; rebuild.json loses them before the keeps are saved
          const dr = checkDropRebuild({ dropRebuild: body.dropRebuild, pending: pend0, rebuild: body.rebuild });
          errors.push(...dr.errors);
          const pend = pend0 && dr.drop.length ? { ...pend0, screens: pend0.screens.filter((x) => !dr.drop.includes(x)), components: pend0.components.filter((c) => !dr.drop.includes(`cmp:${c}`)) } : pend0;
          const rb = mergeRebuild({ report, approve: body.approve, rebuild: body.rebuild, saved: earlier, pending: pend ? pend.screens : [], dropKept: body.dropKept });
          errors.push(...rb.errors);
          if (body.dropKept != null && !figmaReal) errors.push('"dropKept" is only for a check on real Figma');
          // the Figma choices on a ds report: refused (a rebuild.json there is read by nobody). A figma.mjs check report
          // has "figma" on every screen (a screen edited by hand has no figmaReal readback, yet can be rebuilt)
          const figmaCheck = figmaReal || (report.screens || []).some((s) => s && s.figma);
          if (!figmaCheck) for (const k of ['rebuild', 'fix', 'dropRebuild']) if (body[k] != null) errors.push(`"${k}" is only for a check on real Figma`);
          if (body.fix != null && !(Number.isInteger(body.fix) && body.fix >= 0)) errors.push('"fix" must be a count (0 or more)');
          if (errors.length) return reply(res, 400, { error: errors.join('; '), errors });
          const rbPath = join(dir, 'rebuild.json');
          if (rb.rebuild && pend) rb.rebuild = { screens: [...new Set([...pend.screens, ...rb.rebuild.screens])], components: [...new Set([...pend.components, ...rb.rebuild.components])] };
          // Task 5b: the keeps saved earlier on the screens the user rebuilds anyway, removed in the same write
          const dk = dropKeptEntries({ file, report, screens: rb.rebuild && Array.isArray(body.dropKept) ? body.dropKept : [] });
          const out = dk.file, dropped = dk.dropped;
          // fix round 1: the cancel goes first (rebuild.json without the cancelled ids, deleted when empty; a rebuild of
          // this Submit is written below as before, joined with what is left)
          if (dr.drop.length && !rb.rebuild) {
            try {
              if (!pend.screens.length && !pend.components.length) unlinkSync(rbPath);
              else {
                writeFileSync(`${rbPath}.tmp`, `${JSON.stringify({ ...pend.json, screens: pend.screens, components: pend.components }, null, 1)}\n`);
                renameSync(`${rbPath}.tmp`, rbPath);
              }
            } catch (e) {
              try { unlinkSync(`${rbPath}.tmp`); } catch { /* not written */ }
              return reply(res, 500, { error: `rebuild.json not changed: ${e.message} (nothing saved)` });
            }
          }
          let backup = null;
          try {
            backup = saved || dropped.length ? saveFile(allowlistPath, out) : null;
          } catch (e) {
            // rebuild.json lost the cancelled ids already: say so, not "Not saved"
            // only when the cancel was written above (with a rebuild in the same body rebuild.json is written below)
            if (dr.drop.length && !rb.rebuild) return reply(res, 500, { error: `cancelled the rebuild of ${dr.drop.join(', ')} already; the keeps were not saved: ${e.message}` });
            throw e;
          }
          if (rb.rebuild) {
            try {
              writeFileSync(`${rbPath}.tmp`, `${JSON.stringify({ v: 1, ...rb.rebuild, at: new Date().toISOString(), report: reportStamp(dir) }, null, 1)}\n`);
              renameSync(`${rbPath}.tmp`, rbPath);
            } catch (e) {
              try { unlinkSync(`${rbPath}.tmp`); } catch { /* not written */ }
              const kept = backup || saved || dropped.length ? ` (the allowlist was saved: ${saved} entr${saved === 1 ? 'y' : 'ies'} added, ${dropped.length} dropped, in ${allowlistPath})` : '';
              return reply(res, 500, { error: `rebuild.json not written: ${e.message}${kept}` });
            }
          }
          const total = (Array.isArray(out) ? out : out.allowlist).length;
          const fix = body.fix || 0;
          if (saved) log(`saved ${saved} entr${saved === 1 ? 'y' : 'ies'} into ${allowlistPath}${backup ? ` (backup ${backup})` : ''}`);
          if (dropped.length) log(`dropped ${dropped.length} kept entr${dropped.length === 1 ? 'y' : 'ies'} on ${[...new Set(dropped.map((e) => e.screen))].join(', ')} from ${allowlistPath} (backup ${backup || 'none'})`);
          if (rb.rebuild) log(`rebuild from the HTML: ${[...rb.rebuild.screens, ...rb.rebuild.components.map((c) => `cmp:${c}`)].join(', ')} into ${rbPath}`);
          if (fix) log(`${fix} finding${fix === 1 ? '' : 's'} to fix in Figma (nothing written)`);
          if (dr.drop.length) log(`cancelled the rebuild of ${dr.drop.join(', ')} in ${rbPath}`);
          if (!saved && !rb.rebuild && !fix && !dr.drop.length) log('nothing saved: no finding kept, rebuilt or to fix');
          let next = null;
          if (project) {
            try { const { nextSteps } = await import('./next.mjs'); next = nextSteps(project).next; } catch (e) { log(`next step not known: ${e.message}`); next = null; }
          }
          return reply(res, 200, { saved, total, path: allowlistPath, backup: saved || dropped.length ? backup || 'none (new file)' : null, rebuild: rb.rebuild ? rbPath : null, fix, dropped, cancelled: dr.drop, next });
        } catch (e) {
          return reply(res, 400, { error: e.message });
        }
      });
      return undefined;
    }
    return reply(res, 404, { error: 'not found' });
  });
  return new Promise((ok, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => {
      const url = `http://127.0.0.1:${server.address().port}/`;
      ok({ url, server, close: () => new Promise((r) => server.close(() => r())) });
    });
  });
}

const USAGE = 'usage: node core/approve.mjs --out <run output folder> --allowlist <vd-allowlist.json> [--port <n>] [--no-open]\n       node core/approve.mjs --project <vd-project.json> [--figma] [options]';

export async function main(argv, { log = (s) => process.stdout.write(`${s}\n`), cwd = process.cwd(), open = openBrowser } = {}) {
  let o;
  try {
    o = parseArgs({ args: argv, options: { out: { type: 'string' }, allowlist: { type: 'string' }, port: { type: 'string' }, 'no-open': { type: 'boolean' }, project: { type: 'string' }, figma: { type: 'boolean' } } }).values;
    if (o.project) {
      const p = readProject(resolve(cwd, o.project));
      if (o.figma && !o.out) {
        if (!p.figma || !p.figma.out) throw new Error(`${p.path}: --figma needs "figma": { "out": ... }`);
        o.out = join(p.figma.out, 'figma'); // figma.mjs writes its check into <out>/figma/
      }
      Object.assign(o, projectDefaults(p, o, ['out', 'allowlist'], { create: ['allowlist'] }));
    }
  } catch (e) { log(`${e.message}\n${USAGE}`); return { code: 2 }; }
  if (!o.out || !o.allowlist) { log(USAGE); return { code: 2 }; }
  const dir = resolve(cwd, o.out);
  for (const f of ['report.html', 'report.json']) {
    if (!existsSync(join(dir, f))) { log(`${f} not found in ${dir} (run the check with --out ${o.out} first)`); return { code: 2 }; }
  }
  const allowlistPath = resolve(cwd, o.allowlist);
  try { readRaw(allowlistPath); } catch (e) { log(e.message); return { code: 2 }; }
  const port = o.port === undefined ? 0 : Number(o.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) { log(`bad --port ${o.port}`); return { code: 2 }; }
  let project = null;
  if (o.project) { try { project = readProject(resolve(cwd, o.project)); } catch { project = null; } }
  const srv = await startApproveServer({ dir, allowlistPath, port, log, project });
  log(`approved entries go into ${allowlistPath}${existsSync(allowlistPath) ? '' : ' (created on the first submit)'}`);
  log(o.figma ? `open ${srv.url} , choose for each finding: keep the Figma version, rebuild from the HTML or fix it in Figma; press Submit; Ctrl+C to stop`
    : `open ${srv.url} , tick the findings that are fine, press Submit; Ctrl+C to stop`);
  if (!o['no-open']) open(srv.url);
  return { code: 0, ...srv };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((r) => { if (r.code) process.exit(r.code); }, (e) => { process.stderr.write(`error: ${e.stack || e.message}\n`); process.exit(2); });
}
