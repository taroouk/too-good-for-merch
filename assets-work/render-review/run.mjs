// Render review harness (read-only on app assets; writes only under assets-work/render-review).
//   npm run test:render   (compiles src -> .render-test-build)
//   node assets-work/render-review/run.mjs
// Renders a matrix with the CURRENT renderer (shading on, 2x output) and a
// "flat" reference (same geometry, shading off), and measures placement,
// colour, clipping and alpha. Nothing is stored in the app or the database.
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const req = createRequire(root + "package.json");
const B = path.join(root, ".render-test-build");
const { SharpMockupRenderer } = req(B + "/engines/sharp-renderer.js");
const { loadTemplateBuffer } = req(B + "/templates.js");
const { resolvePlacement, MOCKUP_OUTPUT_SCALE, scaleResolvedPlacement } = req(B + "/transform.js");
const { getPlacementBox, getPlacementFrameAspect, getPlacementSide, getTemplateReferenceWidth } = req(B + "/placement-config.js");
const { compositeArtworkOntoBase } = req(B + "/composite.js");
const { trimToVisibleBounds } = req(B + "/garment-bbox.js");

const OUT = path.join(root, "assets-work/render-review");
const R = (p) => path.join(OUT, p);

// ---------------------------------------------------------------- artworks
const svgs = {
  "transparent-logo": `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><circle cx="600" cy="600" r="520" fill="#e63946"/><circle cx="600" cy="600" r="380" fill="#f1faee"/><path d="M600 260 L760 700 L440 700 Z" fill="#1d3557"/><text x="600" y="900" font-family="Arial" font-weight="700" font-size="150" text-anchor="middle" fill="#457b9d">TGFM</text></svg>`,
  "white-background": `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="#ffffff"/><circle cx="600" cy="520" r="360" fill="#111"/><text x="600" y="1000" font-family="Arial" font-weight="700" font-size="170" text-anchor="middle" fill="#111">TOO GOOD</text></svg>`,
  "thin-lines": `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="none"/>${Array.from({ length: 40 }, (_, i) => `<line x1="60" y1="${60 + i * 28}" x2="1140" y2="${60 + i * 28}" stroke="#222" stroke-width="2"/>`).join("")}<circle cx="600" cy="600" r="480" fill="none" stroke="#c1121f" stroke-width="3"/><circle cx="600" cy="600" r="300" fill="none" stroke="#c1121f" stroke-width="2"/><text x="600" y="620" font-family="Arial" font-size="60" text-anchor="middle" fill="#000">fine detail 1px</text></svg>`,
  "dark-art": `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect x="100" y="100" width="1000" height="1000" rx="120" fill="#0b132b"/><circle cx="600" cy="600" r="300" fill="#000"/><text x="600" y="1010" font-family="Arial" font-weight="700" font-size="140" text-anchor="middle" fill="#1c2541">NIGHT</text></svg>`,
  "light-art": `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><circle cx="600" cy="600" r="480" fill="none" stroke="#ffffff" stroke-width="40"/><text x="600" y="640" font-family="Arial" font-weight="700" font-size="220" text-anchor="middle" fill="#fff3b0">LIGHT</text></svg>`,
};
const artworks = {};
for (const [k, v] of Object.entries(svgs)) {
  artworks[k] = await sharp(Buffer.from(v)).png().toBuffer();
  fs.writeFileSync(R(`artworks/${k}.png`), artworks[k]);
}

// ---------------------------------------------------------------- matrix
const GARMENTS = [
  { product: "FITTED", color: "WHITE" }, { product: "FITTED", color: "BLACK" },
  { product: "OVERSIZED", color: "WHITE" }, { product: "OVERSIZED", color: "BLACK" },
];
const PLACEMENTS = ["FULL_FRONT", "CENTER_FRONT", "LEFT_CHEST", "RIGHT_CHEST", "FULL_BACK"];
const ART = Object.keys(artworks);
const renderer = new SharpMockupRenderer();

// Same default the Studio applies to a newly placed artwork: fitted in the frame, centred.
async function fitTransform(product, color, placement, artwork) {
  const trimmed = await trimToVisibleBounds(artwork);
  const m = await sharp(trimmed).metadata();
  const fa = getPlacementFrameAspect(placement), aa = m.height / m.width;
  const box = getPlacementBox(product, color, placement);
  return { x: 0, y: (box.widthPct * (fa - aa)) / 2, scale: Math.min(1, fa / aa), rotation: 0 };
}

async function bbox(diffBuf, w, h, thr) {
  let minX = w, minY = h, maxX = -1, maxY = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (diffBuf[y * w + x] > thr) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; }
  return maxX < 0 ? null : { left: minX, top: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

const results = [];
let n = 0;
const only = process.env.ONLY ? new Set(process.env.ONLY.split(",")) : null;
for (const g of GARMENTS) for (const placement of PLACEMENTS) for (const artKey of ART) {
  // all 4 garments only for the transparent logo; the other artworks on the FITTED pair
  if (g.product === "OVERSIZED" && artKey !== "transparent-logo") continue;
  const id = `${g.product}_${g.color}_${placement}_${artKey}`;
  if (only && !only.has(id)) continue;
  const side = getPlacementSide(placement);
  const template = await loadTemplateBuffer(g.product, g.color, side);
  const tMeta = await sharp(template).metadata();
  const transform = await fitTransform(g.product, g.color, placement, artworks[artKey]);
  const base = { artwork: artworks[artKey], template, product: g.product, color: g.color, placement, transform, dpi: 150, outputScale: MOCKUP_OUTPUT_SCALE };
  const after = await renderer.render(base);

  // flat reference at the same output size: upscaled template + same geometry, shading OFF
  const ref = getTemplateReferenceWidth(g.product, side);
  const f = (ref / tMeta.width) * MOCKUP_OUTPUT_SCALE;
  const W = Math.round(tMeta.width * f), H = Math.round(tMeta.height * f);
  const tUp = await sharp(template).resize({ width: W, height: H, fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  const trimmedMeta = await sharp(await trimToVisibleBounds(artworks[artKey])).metadata();
  const resolved = resolvePlacement({ product: g.product, color: g.color, placement, transform, templateWidth: tMeta.width, templateHeight: tMeta.height, artworkWidth: trimmedMeta.width, artworkHeight: trimmedMeta.height });
  const scaled = scaleResolvedPlacement(resolved, f);
  const flat = await compositeArtworkOntoBase(tUp, artworks[artKey], scaled, null);

  // --- metrics
  const aRaw = await sharp(after.data).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const tRaw = await sharp(tUp).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const fRaw = await sharp(flat).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const w = aRaw.info.width, h = aRaw.info.height;
  const diff = Buffer.alloc(w * h); let alphaDiff = 0, outsideClip = 0;
  const clip = scaled.clip;
  let sumArt = [0, 0, 0], sumRen = [0, 0, 0], sumFlat = [0, 0, 0], cnt = 0;
  // the renderer trims the artwork to its visible bounds before placing it; measure against the same
  const artSmall = await sharp(await trimToVisibleBounds(artworks[artKey])).resize(Math.round(scaled.width), Math.round(scaled.height), { fit: "fill" }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let printOutsideGarment = 0;
  for (let i = 0; i < w * h; i++) {
    const d = Math.max(Math.abs(aRaw.data[i * 4] - tRaw.data[i * 4]), Math.abs(aRaw.data[i * 4 + 1] - tRaw.data[i * 4 + 1]), Math.abs(aRaw.data[i * 4 + 2] - tRaw.data[i * 4 + 2]));
    diff[i] = d;
    if (aRaw.data[i * 4 + 3] !== tRaw.data[i * 4 + 3]) alphaDiff++;
    if (tRaw.data[i * 4 + 3] < 128 && aRaw.data[i * 4 + 3] >= 128) printOutsideGarment++;
    const x = i % w, y = (i / w) | 0;
    if (d > 6 && (x < clip.left - 2 || x >= clip.left + clip.width + 2 || y < clip.top - 2 || y >= clip.top + clip.height + 2)) outsideClip++;
  }
  // colour: mean over strongly opaque artwork pixels that lie inside the visible (clipped) area
  for (let y = 0; y < artSmall.info.height; y++) for (let x = 0; x < artSmall.info.width; x++) {
    const ai = (y * artSmall.info.width + x) * 4;
    if (artSmall.data[ai + 3] < 250) continue;
    const X = scaled.left + x, Y = scaled.top + y;
    if (X < clip.left + 3 || X >= clip.left + clip.width - 3 || Y < clip.top + 3 || Y >= clip.top + clip.height - 3 || X >= w || Y >= h) continue;
    const oi = (Y * w + X) * 4;
    for (let c = 0; c < 3; c++) { sumArt[c] += artSmall.data[ai + c]; sumRen[c] += aRaw.data[oi + c]; sumFlat[c] += fRaw.data[oi + c]; }
    cnt++;
  }
  const lum = (s) => (0.299 * s[0] + 0.587 * s[1] + 0.114 * s[2]) / Math.max(1, cnt);
  const expected = {
    left: Math.max(scaled.left, clip.left), top: Math.max(scaled.top, clip.top),
    right: Math.min(scaled.left + scaled.width, clip.left + clip.width), bottom: Math.min(scaled.top + scaled.height, clip.top + clip.height),
  };
  const det = await bbox(diff, w, h, 6);
  // the detected box is of pixels that DIFFER from the bare garment (artwork incl. transparent areas excluded)
  const plc = det && {
    dLeft: det.left - expected.left, dTop: det.top - expected.top,
    dRight: det.left + det.width - expected.right, dBottom: det.top + det.height - expected.bottom,
  };
  const metaOut = await sharp(after.data).metadata();
  const r = {
    id, size: `${w}x${h}`, format: metaOut.format, hasAlpha: !!metaOut.hasAlpha,
    placementOffsetPx: plc, // detected content box vs expected (resolved ∩ frame); content may be smaller when art has transparent margins
    alphaPixelsChanged: alphaDiff, printPixelsOutsideGarment: printOutsideGarment, pixelsOutsideFrame: outsideClip, sampledPixels: cnt,
    luminance: { artwork: +lum(sumArt).toFixed(1), flat: +lum(sumFlat).toFixed(1), rendered: +lum(sumRen).toFixed(1) },
    luminanceRatioRenderedToArtwork: +(lum(sumRen) / Math.max(1, lum(sumArt))).toFixed(3),
    luminanceRatioRenderedToFlat: +(lum(sumRen) / Math.max(1, lum(sumFlat))).toFixed(3),
    meanRgb: { artwork: sumArt.map((v) => Math.round(v / Math.max(1, cnt))), rendered: sumRen.map((v) => Math.round(v / Math.max(1, cnt))) },
  };
  results.push(r);
  // crops for the sheets
  const cropR = { left: Math.max(0, clip.left - 40), top: Math.max(0, clip.top - 40) };
  cropR.width = Math.min(w - cropR.left, clip.width + 80); cropR.height = Math.min(h - cropR.top, clip.height + 80);
  const view = async (buf) => sharp(buf).flatten({ background: "#888" }).extract(cropR).resize(300, 300, { fit: "inside" }).png().toBuffer();
  fs.writeFileSync(R(`out/${id}__flat.png`), await view(flat));
  fs.writeFileSync(R(`out/${id}__after.png`), await view(after.data));
  fs.writeFileSync(R(`out/${id}__base.png`), await view(tUp));
  if (!only && ++n % 10 === 0) console.log("rendered", n);
}
fs.writeFileSync(R("results.json"), JSON.stringify(results, null, 2));
console.log("cases:", results.length);
