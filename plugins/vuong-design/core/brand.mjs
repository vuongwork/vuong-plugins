// The vuong-design brand on every page the plugin opens: the plugin icon as the tab icon and at the start of the
// header, the author's logo in a one-line footer. Both are inlined (the pages are single files, served or opened):
//   assets/icon-32.png, icon-64.png  .claude-plugin/icon.png scaled to 32 and 64 px (Lanczos), 1.5 + 3 KB: the header
//                        shows it at 32 px, the exact size of one of them (a scale like 64 -> 28 px blurs the frame's lines)
//   assets/vuong-logo.svg the author's logo (a copy of the repo's assets/vuong-logo.svg: the plugin installs alone)
// The header icon is a CSS background, not an <img> (pages test that their pictures are the only images).
// BRAND_HEAD -> <link rel="icon">; brandTitle(h1Html) -> the icon, the name and the page's <h1> in one row;
// BRAND_FOOT -> the footer; BRAND_CSS -> their styles (colours from page-tokens.mjs, also in dark mode).
import { readFileSync } from 'node:fs';

const png = (f) => `data:image/png;base64,${readFileSync(new URL(`../assets/${f}`, import.meta.url)).toString('base64')}`;
const ICON = png('icon-64.png'), ICON32 = png('icon-32.png');
// the logo drawn in the page's colours (inline SVG in HTML needs no xmlns: the page has no link but Google Fonts): the disc in the text colour, the V in the background colour
const LOGO = readFileSync(new URL('../assets/vuong-logo.svg', import.meta.url), 'utf8').trim()
  .replace(' xmlns="http://www.w3.org/2000/svg"', '').replace(/ width="\d+" height="\d+"/, ' width="16" height="16" aria-hidden="true"')
  .replace('fill="#111111"', 'class="d"').replace(/fill="#ffffff"/g, 'class="v"');

export const BRAND_HEAD = `<link rel="icon" type="image/png" href="${ICON}">`;
export const brandTitle = (h1) => `<div class="brandrow"><span class="brand"><i class="ic" aria-hidden="true"></i><span>vuong-design</span></span><h1>${h1}</h1></div>`;
export const BRAND_FOOT = `<footer class="brand-foot">${LOGO}<span>vuong-design · by Vuong Pham</span></footer>`;
export const BRAND_CSS = `.brandrow{display:flex;align-items:center;gap:12px;flex-wrap:wrap;min-width:0}.brandrow h1{margin:0;min-width:0;overflow-wrap:anywhere}
.brand{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:700;letter-spacing:.02em;color:var(--fg);padding-right:12px;border-right:1px solid var(--line2);white-space:nowrap}.brand .ic{display:block;width:32px;height:32px;background:url(${ICON32}) center/32px 32px no-repeat;background-image:image-set(url(${ICON32}) 1x,url(${ICON}) 2x)}
.brand-foot{display:flex;align-items:center;justify-content:center;gap:8px;margin:28px 0 16px;font-size:12px;color:var(--muted)}.brand-foot .d{fill:var(--fg)}.brand-foot .v{fill:var(--bg)}
@media (max-width:700px){.brand span{display:none}.brand{padding-right:10px}}`;
