// "Design & code" block of a failed case in the HTML report (render-html.mjs), from results.json `case.design` (code-ref.mjs addDesign).
//
//   const dd = designBlocks(baseDir, esc)
//   dd.html(case)  -> HTML string ("" when the case has no design); dd.css() -> CSS of the frame images used so far
//   Per ID: the ID (monospace), frame code, a crop of the frame image with a red outline on the node, then its file:line list (`+k more`).
//   The frame image is embedded ONCE per frame (a CSS rule with the data URI, class fr-N); the crop is background-position /
//   background-size from `box` and `size.w`; scale = PNG width (IHDR bytes 16-19) / size.w. `image` is relative to the folder of
//   results.json (baseDir). No crop (block still lists the IDs and code lines) when the image is null, missing, not a PNG, `size` / `box` is
//   missing or the box lies outside the frame.
import { readFileSync } from "node:fs";
import path from "node:path";

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAXW = 360; // display width limit of a crop, CSS px
const MAXH = 240;
const PAD = 12; // design px of context around the node

export function designBlocks(baseDir, esc) {
  const frames = new Map(); // resolved png path -> { cls, w, uri } | null
  const frameImage = (image) => {
    if (!image) return null;
    const f = path.isAbsolute(image) ? image : path.resolve(baseDir, image);
    if (!frames.has(f)) {
      let info = null;
      try {
        const buf = readFileSync(f);
        if (buf.length >= 24 && buf.subarray(0, 8).equals(SIG)) info = { cls: `fr-${frames.size}`, w: buf.readUInt32BE(16), uri: `data:image/png;base64,${buf.toString("base64")}` };
      } catch {
        /* unreadable: no crop */
      }
      frames.set(f, info);
    }
    return frames.get(f);
  };
  const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

  const crop = (e) => {
    const sw = num(e.size?.w);
    const sh = num(e.size?.h);
    const { x, y, w, h } = e.box || {};
    if (!sw || sw <= 0 || !sh || ![x, y, w, h].every((v) => num(v) !== null) || w <= 0 || h <= 0) return "";
    const img = frameImage(e.image);
    if (!img) return "";
    const scale = img.w / sw;
    const x0 = Math.max(0, x - PAD);
    const y0 = Math.max(0, y - PAD);
    const x1 = Math.min(sw, x + w + PAD);
    const y1 = Math.min(sh, y + h + PAD);
    if (!(x1 > x0 && y1 > y0)) return ""; // box outside the frame: no crop
    const k = Math.min(1, MAXW / (x1 - x0), MAXH / (y1 - y0));
    const px = (v) => `${+(v * k).toFixed(2)}px`;
    return (
      `<div class="dcrop ${img.cls}" style="width:${px(x1 - x0)};height:${px(y1 - y0)};background-size:${px(img.w / scale)} auto;background-position:-${px(x0)} -${px(y0)}">` +
      `<i style="left:${px(x - x0)};top:${px(y - y0)};width:${px(w)};height:${px(h)}"></i></div>`
    );
  };

  return {
    css: () => [...frames.values()].filter(Boolean).map((i) => `.${i.cls}{background-image:url(${i.uri})}`).join(""),
    html(c) {
      const d = c.design;
      if (!d) return "";
      const entries = d.ids || [];
      const seen = new Set(entries.map((e) => e.id));
      const codeOf = (id) => {
        const r = d.code?.[id];
        if (!r?.refs?.length) return '<span class="muted">not found in source</span>';
        return r.refs.map((x) => `<code>${esc(x.file)}:${esc(x.line)}</code>`).join(" ") + (r.more ? ` <span class="muted">+${esc(r.more)} more</span>` : "");
      };
      const item = (id, e) =>
        `<div class="ditem"><div><code class="did">${esc(id)}</code>${e ? ` <span class="muted">${esc(e.frame)}</span>` : ""}</div>${e ? crop(e) : ""}<div class="dcode">${codeOf(id)}</div></div>`;
      const items = entries.map((e) => item(e.id, e)).join("") + Object.keys(d.code || {}).filter((id) => !seen.has(id)).map((id) => item(id, null)).join("");
      if (!items) return "";
      return `<div class="design"><b>Design &amp; code</b> <span class="muted">${esc(c.id)}${d.frame ? ` · frame ${esc(d.frame)}` : ""}</span><div class="ditems">${items}</div></div>`;
    },
  };
}
