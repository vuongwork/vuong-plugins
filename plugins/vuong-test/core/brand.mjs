// The vuong-test brand on every page the plugin opens (a copy of vuong-design core/brand.mjs: plugins install alone): the plugin icon as the tab icon and at the start of the
// header, the author's logo in a one-line footer. Both are inlined (the pages are single files, served or opened):
//   .claude-plugin/icon.svg the plugin icon, vector (sharp at any size, 0.7 KB): inline in the header, base64 in the
//                        tab icon (a data URL with the SVG namespace would put an http string in the page)
//   assets/vuong-logo.svg the author's logo (a copy of the repo's assets/vuong-logo.svg: the plugin installs alone)
// The header icon is an inline <svg>, not an <img> (pages test that their pictures are the only images).
// BRAND_HEAD -> <link rel="icon">; brandTitle(h1Html) -> the icon, the name and the page's <h1> in one row;
// BRAND_FOOT -> the footer; BRAND_CSS -> their styles (colours from page-tokens.mjs, also in dark mode).
import { readFileSync } from 'node:fs';

const SVG = readFileSync(new URL('../.claude-plugin/icon.svg', import.meta.url), 'utf8').trim();
const ICON = `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`;
const MARK = SVG.replace(' xmlns="http://www.w3.org/2000/svg"', '').replace(/ width="\d+" height="\d+"/, ' width="32" height="32"')
  .replace(/ role="img" aria-label="[^"]*"/, ' aria-hidden="true"');
// the logo drawn in the page's colours (inline SVG in HTML needs no xmlns: the page has no link but Google Fonts): the disc in the text colour, the V in the background colour
const LOGO = readFileSync(new URL('../assets/vuong-logo.svg', import.meta.url), 'utf8').trim()
  .replace(' xmlns="http://www.w3.org/2000/svg"', '').replace(/ width="\d+" height="\d+"/, ' width="32" height="32" aria-hidden="true"')
  .replace('fill="#111111"', 'class="d"').replace(/fill="#ffffff"/g, 'class="v"');

export const BRAND_HEAD = `<link rel="icon" type="image/svg+xml" href="${ICON}">`;
export const brandTitle = (h1) => `<div class="brandrow"><span class="brand">${MARK}<span>vuong-test</span></span><h1>${h1}</h1></div>`;
export const BRAND_FOOT = `<footer class="brand-foot">${LOGO}<span>vuong-test · by Vuong Pham</span></footer>`;
export const BRAND_CSS = `.brandrow{display:flex;align-items:center;gap:12px;flex-wrap:wrap;min-width:0}.brandrow h1{margin:0;min-width:0;overflow-wrap:anywhere}
.brand{display:inline-flex;align-items:center;gap:8px;font-size:12px;font-weight:700;letter-spacing:.02em;color:var(--fg);padding-right:12px;border-right:1px solid var(--line2);white-space:nowrap}.brand svg{display:block;width:32px;height:32px;flex:none}
.brand-foot{display:flex;align-items:center;justify-content:center;gap:10px;margin:32px 0 20px;font-size:13px;color:var(--muted)}.brand-foot .d{fill:var(--fg)}.brand-foot .v{fill:var(--bg)}
@media (max-width:700px){.brand span{display:none}.brand{padding-right:10px}}`;
