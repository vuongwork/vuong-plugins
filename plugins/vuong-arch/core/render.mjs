// Readable files written from the solution: tech-solution.md, ADR-*.md, coding-convention.md. Pure functions, no
// file access except the convention template. IDs are given by merge.mjs and passed in `ids`:
// {adr: key -> ADR ID, q: key -> Q-ARCH ID}.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { PLUGIN, arr, str, itemsOf, titleOf, L } from './lib.mjs';

const H = {
  vi: {
    ts: 'Giải pháp kỹ thuật và hạ tầng', impact: 'Bảng yêu cầu ảnh hưởng tới giải pháp', items: 'Giải pháp theo hạng mục',
    out: 'Ngoài phạm vi giải pháp', risks: 'Rủi ro kỹ thuật cho ước lượng', questions: 'Câu hỏi', noAdr: 'NFR không cần quyết định kiến trúc',
    proposal: 'Đề xuất', na: 'Không áp dụng', question: 'Câu hỏi', required: 'Con số yêu cầu', provided: 'Con số đáp ứng',
    usedBy: 'Hạng mục dùng', kind: 'Loại', content: 'Nội dung', revisit: 'Điều kiện xem xét lại', item: 'Hạng mục',
    status: 'Trạng thái', conv: 'Coding convention', convProject: 'Phần riêng của dự án', convCommon: 'Phần chung theo profile',
    modules: 'Module', business: 'nghiệp vụ', technical: 'kỹ thuật', layers: 'Lớp', name: 'Tên', profile: 'Profile',
    integ: ['Hệ thống', 'Chiều dữ liệu', 'Phương thức', 'Tần suất', 'Chống trùng dữ liệu', 'Khi lỗi', 'Trỏ tới'],
    count: (p, n, q, a, k) => `Hạng mục: ${p} có đề xuất, ${n} không áp dụng, ${q} chờ câu hỏi. ADR: ${a}. Câu hỏi: ${k}.`,
    none: 'Không có.',
  },
  en: {
    ts: 'Technical solution and infrastructure', impact: 'Requirements that shape the solution', items: 'Solution per item',
    out: 'Out of scope', risks: 'Technical risks for the estimate', questions: 'Questions', noAdr: 'NFR that need no architecture decision',
    proposal: 'Proposal', na: 'Not applicable', question: 'Question', required: 'Required figure', provided: 'Figure met',
    usedBy: 'Used by item', kind: 'Kind', content: 'Content', revisit: 'Reconsider when', item: 'Item',
    status: 'Status', conv: 'Coding convention', convProject: 'Project part', convCommon: 'Common part of the profile',
    modules: 'Modules', business: 'business', technical: 'technical', layers: 'Layers', name: 'Name', profile: 'Profile',
    integ: ['System', 'Direction', 'Method', 'Frequency', 'Idempotency', 'On error', 'Trỏ tới'],
    count: (p, n, q, a, k) => `Items: ${p} with a proposal, ${n} not applicable, ${q} waiting on a question. ADR: ${a}. Questions: ${k}.`,
    none: 'None.',
  },
};
const h = (cfg) => H[cfg.language] || H.en;
const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
// References as the reader sees them: ADR keys become ADR IDs, "profile" becomes the profile name.
export const refText = (refs, ids, sol) => arr(refs).map((r) => ids.adr[r] || (r === 'profile' ? `profile ${sol.profile?.id || ''}`.trim() : r)).join(', ');
const banner = (cfg, draft) => (draft ? `> **${L(cfg).draft}**\n\n` : '');

export function renderTechSolution(cfg, sol, ids, ctx) {
  const T = h(cfg);
  const { req, modules, draft } = ctx;
  const items = itemsOf(cfg);
  const cnt = { proposal: 0, na: 0, question: 0 };
  for (const it of items) if (sol.items[it.key]) cnt[sol.items[it.key].answer]++;
  const t = [`# ${T.ts}`, '', banner(cfg, draft) + T.count(cnt.proposal, cnt.na, cnt.question, Object.keys(sol.adrs).length, Object.keys(sol.questions).length), ''];
  // 1. impact table
  const usedBy = (id) => items.filter((it) => {
    const x = sol.items[it.key];
    return x && (arr(x.refs).includes(id) || arr(x.rows).some((r) => arr(r.refs).includes(id)));
  }).map((it) => it.key).join(', ') || '—';
  t.push(`## 1. ${T.impact}`, '', `| ID | ${T.kind} | ${T.content} | ${T.usedBy} |`, '|---|---|---|---|');
  for (const n of req.nfrs) t.push(`| ${n.id} | NFR (${n.category}) | ${cell([n.title, n.target].filter(Boolean).join(': '))} | ${usedBy(n.id)} |`);
  for (const d of req.notes) t.push(`| ${d.id} | DN | ${cell(d.text)} | ${usedBy(d.id)} |`);
  for (const x of arr(sol.impactReqs)) t.push(`| ${x.id} | REQ | ${cell(x.why)} | ${usedBy(x.id)} |`);
  // 2. items
  t.push('', `## 2. ${T.items}`, '');
  items.forEach((it, i) => {
    const x = sol.items[it.key];
    t.push(`### 2.${i + 1}. ${titleOf(cfg, it)} (\`${it.key}\`)`, '');
    if (!x) { t.push('—', ''); return; }
    t.push(`**${T[x.answer]}.** ${str(x.text)}`, '');
    if (x.answer === 'proposal') {
      t.push(`- Trỏ tới: ${refText(x.refs, ids, sol)}`);
      t.push(`- ${T.required}: ${str(x.required)}`);
      t.push(`- ${T.provided}: ${str(x.provided)}`);
      if (arr(x.adrs).length) t.push(`- ADR: ${arr(x.adrs).map((k) => ids.adr[k] || k).join(', ')}`);
      if (arr(x.rows).length) {
        t.push('', `| ${T.integ.join(' | ')} |`, `|${T.integ.map(() => '---').join('|')}|`);
        for (const r of x.rows) t.push(`| ${['system', 'direction', 'method', 'frequency', 'idempotency', 'onError'].map((f) => cell(r[f])).join(' | ')} | ${refText(r.refs, ids, sol)} |`);
      }
    }
    if (x.answer === 'question') t.push(`- ${T.question}: ${arr(x.questions).map((k) => ids.q[k] || k).join(', ')}`);
    if (it.key === 'stack') t.push(`- ${T.profile}: \`${sol.profile?.id || '—'}\``);
    if (it.key === 'modules') {
      t.push('', `| ID | ${T.name} | ${T.kind} | ${T.layers} |`, '|---|---|---|---|');
      for (const m of modules) t.push(`| ${m.id} | ${cell(m.name)} | ${m.tech ? T.technical : T.business} | ${arr(m.layers).join(', ')} |`);
    }
    t.push('');
  });
  // 3-6
  t.push(`## 3. ${T.out}`, '');
  if (arr(sol.outOfScope).length) { t.push(`| ${T.content} | ${T.revisit} | Trỏ tới |`, '|---|---|---|'); for (const x of sol.outOfScope) t.push(`| ${cell(x.text)} | ${cell(x.revisit)} | ${refText(x.refs, ids, sol) || '—'} |`); } else t.push(T.none);
  t.push('', `## 4. ${T.risks}`, '');
  if (arr(sol.risks).length) { t.push(`| ${T.content} | Trỏ tới |`, '|---|---|'); for (const x of sol.risks) t.push(`| ${cell(x.text)} | ${refText(x.refs, ids, sol)} |`); } else t.push(T.none);
  t.push('', `## 5. ${T.questions}`, '');
  const qs = Object.entries(sol.questions);
  if (qs.length) { t.push(`| ID | ${T.item} | ${T.content} | Trỏ tới | ${T.status} |`, '|---|---|---|---|---|'); for (const [k, q] of qs) t.push(`| ${ids.q[k]} | ${q.item || q.config || '—'} | ${cell(ctx.questionText(q))} | ${refText(q.refs, ids, sol) || '—'} | ${ctx.qStatus[ids.q[k]] || 'open'} |`); } else t.push(T.none);
  t.push('', `## 6. ${T.noAdr}`, '');
  const no = Object.entries(sol.nfrNoAdr);
  if (no.length) { t.push(`| NFR | ${T.content} |`, '|---|---|'); for (const [id, r] of no) t.push(`| ${id} | ${cell(r)} |`); } else t.push(T.none);
  return t.join('\n') + '\n';
}

export function renderAdr(cfg, a, id, ids, sol, draft) {
  const l = L(cfg);
  const t = [`# ${id}: ${str(a.title)}`, ''];
  if (draft) t.push(`> **${l.draft}**`, '');
  t.push(`- ${l.status}: Proposed`, `- ${l.refs}: ${arr(a.refs).filter((r) => /^(REQ|NFR)-/.test(r)).join(', ')}`);
  const other = arr(a.refs).filter((r) => !/^(REQ|NFR)-/.test(r));
  if (other.length) t.push(`- Nguồn số liệu: ${refText(other, ids, sol)}`);
  if (a.supersedes) t.push(`- ${l.supersedes}: ${a.supersedes}`);
  t.push('', `## ${l.context}`, '', str(a.context), '', `## ${l.decision}`, '', str(a.decision), '', `## ${l.rejected}`, '');
  for (const r of arr(a.rejected)) t.push(`- **${str(r.option)}**: ${str(r.reason)}`);
  t.push('', `## ${l.consequences}`, '', str(a.consequences), '');
  return t.join('\n');
}

// An ADR the writer no longer produces and nobody accepted: kept with its ID (docs/contracts.md section 1), status
// Dropped, and without the "Trỏ tới" line so trace.mjs does not count it.
export function renderDroppedAdr(cfg, id, prevText) {
  const title = String(prevText).match(/^#\s+ADR-\d+:\s*(.*)$/m)?.[1] || '';
  const refs = String(prevText).match(/^\s*-\s*Trỏ tới\s*:\s*(.*)$/m)?.[1] || '';
  return `# ${id}: ${title}\n\n- ${L(cfg).status}: Dropped\n- ${L(cfg).formerRefs}: ${refs}\n\nWriter không còn sinh quyết định này. ID giữ lại, không cấp lại số.\n`;
}

export function conventionTemplate(profileId) {
  const p = join(PLUGIN, 'templates', 'convention', `${profileId}.md`);
  return profileId && existsSync(p) ? readFileSync(p, 'utf8').trim() : null;
}

export function renderConvention(cfg, sol, ids, draft) {
  const T = h(cfg);
  const t = [`# ${T.conv}`, ''];
  if (draft) t.push(`> **${L(cfg).draft}**`, '');
  t.push(`${T.profile}: \`${sol.profile?.id || '—'}\``, '', `## 1. ${T.convProject}`, '');
  if (arr(sol.convention).length) for (const x of sol.convention) t.push(`- ${str(x.text)} (Trỏ tới: ${refText(x.refs, ids, sol)})`);
  else t.push(T.none);
  t.push('', `## 2. ${T.convCommon}`, '');
  const tpl = conventionTemplate(sol.profile?.id);
  t.push(tpl ? tpl.replace(/^# .*\n+/, '').replace(/^## /gm, '### ') : `Chưa có phần chung: chưa chọn profile, hoặc plugin chưa có templates/convention/${sol.profile?.id}.md.`);
  return t.join('\n') + '\n';
}
