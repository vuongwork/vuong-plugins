// An SVG picture as vectors in Figma (figma-encode.mjs, figma-runtime.js paint). figma.createImage takes PNG / JPEG /
// GIF only, so an <img> whose source is an SVG data URI (url-encoded or base64), and an inline <svg> whose viewBox does
// not have its box's proportions (a map drawn 1200 x 700 in a 390 px column, preserveAspectRatio slice), are built as
// the vectors of createNodeFromSvg inside the image frame, scaled and placed as the browser draws them, the frame
// clipping what overflows. The runtime builds each distinct SVG once per call and clones it for every other use.
//
// svgImage(src, { inline, fit, pos, w, h }) -> null (not an SVG) | { err } (an SVG this cannot place) | { svg, v }
//   src     a data: URI (inline false) or the markup of an inline <svg> (inline true)
//   fit/pos the <img>'s CSS object-fit / object-position (inline: the svg element's box is its viewport)
//   svg     the markup with a plain root: viewBox kept, width / height = the viewBox size, no preserveAspectRatio
//   v       [k, ax, ay]: k 'c' cover (scale to fill the box), 't' contain (scale to fit), 'n' natural size; ax / ay the
//           share of the free room left of / above the picture (0 start, 0.5 centre, 1 end)
// Which rule scales: object-fit cover / contain / scale-down / none, at object-position (percentages; anything else is
// the centre, capture reports it as unsupported); object-fit fill and an inline svg: the svg's own preserveAspectRatio
// (default xMidYMid meet; slice = cover). preserveAspectRatio none (stretch) is placed only when the proportions match.

const SVG_URI = /^data:image\/svg\+xml(;[^,]*)?,([\s\S]*)$/i;
const r4 = (v) => Math.round(v * 10000) / 10000 + 0;
const ALIGN = { Min: 0, Mid: 0.5, Max: 1 };
const num = (s) => (s != null && /^\s*-?[\d.]+(px)?\s*$/.test(s) ? parseFloat(s) : null);

export function decodeSvgUri(src) {
  const m = SVG_URI.exec(String(src));
  if (!m) return null;
  if (/;base64/i.test(m[1] || '')) return Buffer.from(m[2], 'base64').toString('utf8');
  try { return decodeURIComponent(m[2]); } catch { return { err: 'svg data URI does not decode' }; }
}

export function svgImage(src, { inline = false, fit = 'fill', pos = '50% 50%', w, h } = {}) {
  const text = inline ? String(src) : decodeSvgUri(src);
  if (text == null || typeof text === 'object') return text;
  const root = /<svg\b([^>]*)>/i.exec(text);
  if (!root) return { err: 'svg: no <svg> root' };
  const attrs = [...root[1].matchAll(/([\w:-]+)\s*=\s*("([^"]*)"|'([^']*)')/g)].map((a) => [a[1], a[3] ?? a[4]]);
  const at = (k) => (attrs.find((a) => a[0] === k) || [])[1];
  let vb = (at('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  if (vb.length !== 4 || !vb.every(Number.isFinite) || vb[2] <= 0 || vb[3] <= 0) {
    const sw = num(at('width')), sh = num(at('height'));
    if (!(sw > 0 && sh > 0)) return { err: 'svg: no viewBox and no width / height' };
    vb = [0, 0, sw, sh];
  }
  let k, ax = 0.5, ay = 0.5;
  if (!inline && /^(cover|contain|scale-down|none)$/.test(fit)) {
    k = fit === 'cover' ? 'c' : fit === 'none' ? 'n' : 't';
    const p = /^(-?[\d.]+)% (-?[\d.]+)%$/.exec(String(pos || '').trim());
    if (p) { ax = +p[1] / 100; ay = +p[2] / 100; }
  } else {
    const par = String(at('preserveAspectRatio') || 'xMidYMid meet').trim().split(/\s+/);
    if (par[0] === 'none') {
      if (w > 0 && h > 0 && Math.abs(vb[2] / vb[3] - w / h) > 0.01 * (w / h)) return { err: 'svg: preserveAspectRatio none (stretched)' };
      k = 't';
    } else {
      const a = /^x(Min|Mid|Max)Y(Min|Mid|Max)$/.exec(par[0]);
      if (a) { ax = ALIGN[a[1]]; ay = ALIGN[a[2]]; }
      k = par[1] === 'slice' ? 'c' : 't';
    }
  }
  const keep = attrs.filter(([n]) => !['viewBox', 'width', 'height', 'preserveAspectRatio', 'xmlns'].includes(n))
    .map(([n, v]) => ` ${n}="${String(v).replace(/"/g, '&quot;')}"`).join('');
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" width="${vb[2]}" height="${vb[3]}"${keep}>`;
  return { svg: head + text.slice(root.index + root[0].length), v: [k, r4(ax), r4(ay)] }; // the prologue (<?xml, doctype) dropped
}

// an inline svg goes the picture way only when its viewBox does not have its box's proportions (an icon keeps the
// icon way: createNodeFromSvg at its size)
export const svgOffRatio = (svg, w, h) => {
  const m = /<svg\b[^>]*\bviewBox\s*=\s*["']([^"']*)["']/i.exec(String(svg));
  const vb = m ? m[1].trim().split(/[\s,]+/).map(Number) : null;
  if (!vb || vb.length !== 4 || !(vb[2] > 0 && vb[3] > 0) || !(w > 0 && h > 0)) return false;
  return Math.abs(vb[2] / vb[3] - w / h) > 0.01 * (w / h);
};
