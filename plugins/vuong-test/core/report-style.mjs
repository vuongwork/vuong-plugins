// CSS of the test report (render-html.mjs). Follows the vuong-test brand (page-tokens.mjs): monochrome like the logo —
// near-black on neutral greys, square corners, the main / pressed control black with white text; only pass / fail /
// warn carry a colour (they are the meaning of a result). Light and dark from the shared tokens.
import { PAGE_TOKENS } from "./page-tokens.mjs";
import { BRAND_CSS } from "./brand.mjs";

const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

export const STYLE = `${PAGE_TOKENS}
*{box-sizing:border-box;border-radius:0}
:root{--tb:57px;--fb:52px}
html{scroll-padding-top:calc(var(--tb) + var(--fb) + 40px)}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.55 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}
a{color:var(--fg)}
h1{font-size:17px;margin:0;font-weight:700}
h2{font-size:15px;margin:0;font-weight:700;letter-spacing:.01em}
h3{font-size:14px;margin:22px 0 10px}
.muted{color:var(--muted);font-weight:normal}
.passed{color:var(--pass)}.failed{color:var(--fail)}.skipped,.blocked{color:var(--warn)}.notrun{color:var(--muted)}
code{font:11px ${MONO};background:var(--code);padding:1px 5px}
pre{font:12px/1.5 ${MONO};white-space:pre-wrap;overflow-wrap:anywhere;background:var(--code);padding:10px 12px;margin:6px 0}

/* top bar: logo + title + menu in one sticky row */
.topbar{position:sticky;top:0;z-index:20;display:flex;align-items:center;gap:24px;padding:10px 28px;background:var(--card);border-bottom:1px solid var(--line2)}
.topbar .brandrow{flex:1;min-width:0;flex-wrap:nowrap}.topbar h1{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.topbar nav{display:flex;gap:2px;flex:none}
.topbar nav a{padding:7px 14px;font-size:13px;font-weight:600;color:var(--fg2);text-decoration:none;border-bottom:2px solid transparent}
.topbar nav a:hover{color:var(--fg);border-bottom-color:var(--line2)}
.topbar nav a.on{color:var(--fg);border-bottom-color:var(--fg)}

/* page: sections are white cards on the grey page */
main{max-width:1320px;margin:0 auto;padding:24px 28px 8px}
section{background:var(--card);border:1px solid var(--line);margin:0 0 20px;padding:18px 22px}
section>h2{padding:0 0 12px;margin:0 0 14px;border-bottom:1px solid var(--line)}
#overview{padding:0;border:0;background:none}

/* verdict + stats */
.verdict{display:flex;align-items:baseline;gap:18px;padding:14px 20px;background:var(--card);border:1px solid var(--line);border-left:6px solid currentColor}
.verdict b{font-size:24px;letter-spacing:.04em}.verdict span{color:var(--fg2);font-size:14px}
.verdict-pass{color:var(--pass)}.verdict-fail{color:var(--fail)}.verdict-incomplete{color:var(--warn)}
.stats{background:var(--card);border:1px solid var(--line);border-top:0}
.stat-row{display:flex;align-items:center;gap:16px;padding:12px 20px}.stat-row+.stat-row{border-top:1px solid var(--line)}
.stat-label{width:230px;flex:none}.stat-label b{font-size:14px}.stat-label small{display:block;color:var(--muted);font-size:11px;font-weight:normal}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip{display:inline-block;padding:3px 10px;font-size:13px;font-weight:600;text-decoration:none;border:1px solid var(--line2);background:var(--card);color:var(--fg2)}
.chip.passed{color:var(--pass);background:var(--pass-soft);border-color:transparent}.chip.failed{color:var(--fail);background:var(--fail-soft);border-color:transparent}
.chip.blocked,.chip.skipped{color:var(--warn);background:var(--warn-soft);border-color:transparent}
a.chip:hover{border-color:currentColor}.chip.zero{opacity:.4;background:var(--card);border-color:var(--line)}
details.meta-box{margin:10px 0 0;background:var(--card);border:1px solid var(--line);padding:0 20px}
details.meta-box>summary{padding:10px 0;font-size:13px;font-weight:600}
.meta td:first-child{width:160px;color:var(--muted)}
.warn{background:var(--warn-soft);border-left:4px solid var(--warn);padding:8px 14px;margin:10px 0;color:var(--fg)}

/* tables */
table{border-collapse:collapse;width:100%;font-size:13px;line-height:1.45}
th{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;color:var(--muted);text-align:left;padding:8px 10px;border-bottom:2px solid var(--fg)}
td{padding:7px 10px;border-bottom:1px solid var(--line);vertical-align:top;text-align:left}
td.status{white-space:nowrap;font-weight:700}td.dur{white-space:nowrap;color:var(--muted)}
table.cov tr.total td{font-weight:700}

/* Cần xử lý */
.group-title{margin:18px 0 8px;font-weight:700;font-size:14px}.group-title:first-child{margin-top:0}
table.att{table-layout:fixed;margin-bottom:8px}table.att .w-id{width:150px}table.att .w-flow{width:110px}table.att .w-tri{width:200px}
table.att .w-reason{width:42%}table.att td{overflow-wrap:anywhere}table.att td:first-child{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}table.att .clip{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font:12px/1.5 ${MONO}}

/* case table + filters */
.filters{position:sticky;top:var(--tb);z-index:10;display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 -22px 0;padding:10px 22px;background:var(--card);border-bottom:1px solid var(--line)}
.filters button{font:inherit;font-size:13px;padding:5px 12px;border:1px solid var(--line2);background:var(--card);color:var(--fg2);cursor:pointer}
.filters button:hover{border-color:var(--fg)}
.filters button.on{background:var(--accent);border-color:var(--accent);color:var(--on)}
.filters select,.filters input{font:inherit;font-size:13px;padding:5px 10px;border:1px solid var(--line2);background:var(--card);color:var(--fg)}
.filters select{margin-left:10px}.filters input{min-width:260px}.f-count{margin-left:6px;font-size:13px}
.hint{font-size:12px;margin:8px 0 10px}
table.cases thead th{position:sticky;top:calc(var(--tb) + var(--fb));z-index:9;background:var(--card);border-bottom:0;box-shadow:inset 0 -2px 0 var(--fg)}
table.cases{table-layout:fixed}
table.cases .w-id{width:120px}table.cases .w-layer{width:64px}table.cases .w-flow{width:130px}table.cases .w-src{width:22%}table.cases .w-status{width:118px}table.cases .w-tests{width:56px}table.cases .w-ev{width:170px}
table.cases td{overflow-wrap:anywhere}table.cases tr.case-row td:first-child{white-space:nowrap}
tr.case-row{cursor:pointer}tr.case-row:hover>td{background:var(--bg)}
tr.case-row:has(+tr.detail) td:first-child b::before{content:"▸ ";color:var(--muted)}
tr.case-row:has(+tr.detail:not([hidden])) td:first-child b::before{content:"▾ "}
tr.case-row:has(+tr.detail:not([hidden]))>td{border-bottom-color:transparent;background:var(--bg)}
tr.detail>td{background:var(--bg);padding:4px 16px 18px 32px;border-bottom:1px solid var(--line2)}
.noev{display:inline-block;margin-top:4px;padding:1px 7px;background:var(--warn-soft);color:var(--warn);font-size:11px;font-weight:700}
.reason{padding:8px 12px;background:var(--card);border:1px solid var(--line);color:var(--fg2)}
img.thumb{height:40px;width:auto;max-width:72px;object-fit:cover;object-position:top;border:1px solid var(--line2);margin-right:4px;vertical-align:middle;cursor:zoom-in}
.more-n{font-size:12px;color:var(--fg2);white-space:nowrap}.calls-n{display:block;margin-top:3px;font-size:12px;color:var(--muted);white-space:nowrap}

/* one test (detail row, loose tests) */
.test{background:var(--card);border:1px solid var(--line);padding:12px 14px;margin-top:10px}
.test-head{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:baseline;padding-bottom:8px;margin-bottom:10px;border-bottom:1px solid var(--line)}
.test-head .status{font-weight:700;white-space:nowrap}.test-head .muted{font-size:12px}
.test-body.has-shots{display:grid;grid-template-columns:minmax(0,1fr) 460px;gap:18px;align-items:start}.test-main{min-width:0}
.test-body.many-shots .test-ev{margin-top:12px}.test-body.many-shots .shots{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
.note{color:var(--fg2);margin:0 0 8px}.guard{color:var(--warn);font-size:12px;margin:0 0 6px}.wrote{color:var(--fg2);font-size:12px;margin:0 0 6px;overflow-wrap:anywhere}
.triage{font-size:12px;margin:0 0 8px;padding:6px 10px;background:var(--warn-soft)}.triage.failed{background:var(--fail-soft)}
.err{color:var(--fail);font:12px/1.5 ${MONO};white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;background:var(--fail-soft);padding:8px 10px}
.err b{color:var(--fg);font-weight:700}
details.more>summary,details.raw>summary{font-size:12px;color:var(--fg2);margin:6px 0;cursor:pointer}

/* Expected / Actual */
table.ea{table-layout:fixed;margin:0 0 6px;border:1px solid var(--line2);background:var(--card)}
table.ea th{border-bottom:1px solid var(--line2);padding:6px 10px;background:var(--bg)}
table.ea th:first-child{width:28%}
table.ea td{font:12px/1.5 ${MONO};overflow-wrap:anywhere;border-bottom:1px solid var(--line)}
table.ea td.lbl{font-family:inherit;color:var(--fg2)}
table.ea td.exp{color:var(--pass);background:var(--pass-soft);border-left:3px solid var(--pass)}
table.ea td.act{color:var(--fail);background:var(--fail-soft);border-left:3px solid var(--fail)}
.ea-note{margin-top:4px;color:var(--muted)}
table.att td.exp{color:var(--pass)}table.att td.act{color:var(--fail)}

/* API calls */
.api{margin-top:8px}
details.calls>summary{font-size:13px;color:var(--fg2);cursor:pointer;padding:2px 0}
.calls table{table-layout:auto;font-size:12px;margin-top:6px;background:var(--card)}
.calls td{padding:4px 8px}.calls td:first-child{width:1%;white-space:nowrap}.calls td.u{word-break:break-all}
.calls td.status,.calls td.dur{width:1%;white-space:nowrap}
.calls pre{margin:2px 0;padding:6px;max-height:160px;overflow:auto}

/* screenshots: open in a full-window viewer (lightbox), always fully visible */
.shots{display:flex;flex-direction:column;gap:10px}
.shot{display:flex;flex-direction:column;gap:3px;font-size:11px;color:var(--muted)}
.shot img{width:100%;border:1px solid var(--line2);cursor:zoom-in;background:var(--img)}
.lightbox{position:fixed;inset:0;z-index:50;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;background:rgba(0,0,0,.82);cursor:zoom-out}
.lightbox[hidden]{display:none}
.lightbox img{max-width:100%;max-height:calc(100vh - 80px);object-fit:contain;background:var(--img);box-shadow:0 4px 24px rgba(0,0,0,.4)}
.lightbox span{color:#fff;font-size:12px}

/* appendix */
details.fold{border:1px solid var(--line);margin:0 0 8px;padding:0 14px;background:var(--card)}
details.fold>summary{padding:11px 0;font-weight:700;cursor:pointer}
details.fold[open]>summary{border-bottom:1px solid var(--line);margin-bottom:12px}
details.fold[open]{padding-bottom:12px}
.flag{color:var(--fail)}
.loose .test{margin-top:0;margin-bottom:10px}
tr:target>td{background:var(--warn-soft)}

@media(max-width:1000px){.test-body.has-shots{grid-template-columns:1fr}.topbar{flex-wrap:wrap;gap:8px}}
@media(max-width:700px){.stat-row{flex-direction:column;align-items:flex-start}.stat-label{width:auto}main{padding:16px}}

/* Design & code block of a failed case */
.design{margin:8px 0 16px;padding:8px 12px;border:1px solid var(--line,#ccc);border-radius:0}.ditems{display:flex;flex-wrap:wrap;gap:16px;margin-top:8px}.ditem{max-width:380px}.did{font-family:ui-monospace,Consolas,monospace;font-weight:600}.dcrop{position:relative;background-repeat:no-repeat;margin:6px 0;border-radius:0;border:1px solid var(--line,#ccc)}.dcrop i{position:absolute;outline:2px solid #e5484d;border-radius:0}.dcode code{margin-right:6px}
${BRAND_CSS}`;
