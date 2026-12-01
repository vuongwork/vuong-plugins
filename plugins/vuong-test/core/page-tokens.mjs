// Copy of vuong-design core/page-tokens.mjs (plugins install alone). Colour tokens shared by the pages the plugin opens: light, dark by system setting, dark forced by data-theme. The
// brand is monochrome like its logo (near-black #111 on neutral greys; the accent is the text colour, so the main
// button is black with white text, and light with black text in dark mode). Only pass / fail / warn / allow keep a
// colour: they carry the meaning of a finding.
const LIGHT = '--bg:#f5f5f5;--fg:#111111;--fg2:#3a3a3a;--muted:#6b6b6b;--line:#e3e3e3;--line2:#cfcfcf;--card:#fff;--accent:#111111;--accent-soft:#e8e8e8;--code:#efefef;--pass:#15803d;--pass-soft:#ecfdf3;--fail:#b42318;--fail-soft:#fef3f2;--warn:#a15c07;--warn-soft:#fff7e8;--allow:#7a5c00;--allowline:#d9b100;--shadow:0 1px 2px rgba(0,0,0,.04),0 1px 3px rgba(0,0,0,.06);--img:#fff;--on:#fff';
const DARK = '--bg:#0f0f0f;--fg:#ededed;--fg2:#c8c8c8;--muted:#9a9a9a;--line:#262626;--line2:#383838;--card:#181818;--accent:#ededed;--accent-soft:#2a2a2a;--code:#222222;--pass:#4ade80;--pass-soft:#11261a;--fail:#ff8a80;--fail-soft:#2d1614;--warn:#f0b24a;--warn-soft:#2a2112;--allow:#e0c060;--allowline:#c9a400;--shadow:none;--img:#fff;--on:#111111';
export const PAGE_TOKENS = `:root{${LIGHT}}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${DARK}}}
:root[data-theme="dark"]{${DARK}}`;
