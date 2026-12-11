// Simulates the AI-mockup route (app/api/mockups/nanobanana/route.ts) for every model photo WITHOUT calling Gemini:
// the Gemini answer is replaced by the garment crop itself with a visible change (hue-shift + blur), then the REAL
// post-processing runs (splice into the template, restore alpha, scale, composite the real artwork at the resolved
// placement). Checks: bbox detection succeeds, the logo lands exactly in the placement box, the logo pixels are the
// customer's (colour drift reported), nothing printed outside the placement frame or off the garment.
//   node scripts/run-render-tests.mjs && node assets-work/newphotos/generate-sim.mjs
import sharp from "sharp";
import path from "node:path";
import { createRequire } from "node:module";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const req = createRequire(root + "package.json");
const B = path.join(root, ".render-test-build");
const { loadTemplateBuffer } = req(B + "/templates.js");
const { detectGarmentBBox, trimToVisibleBounds } = req(B + "/garment-bbox.js");
const { squareFrameFor, padCropToSquare, cropOutOfSquare, restoreTemplateAlpha, compositeArtworkOntoBase } = req(B + "/composite.js");
const { resolvePlacement, scaleResolvedPlacement, MOCKUP_OUTPUT_SCALE } = req(B + "/transform.js");
const pc = req(B + "/placement-config.js");
// logo: opaque saturated checker so exactness is measurable (pure red / pure blue halves, white text-like bar)
const W = 600, H = 300;
const logoRaw = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const i = (y * W + x) * 4; const left = x < W / 2; logoRaw[i] = left ? 220 : 20; logoRaw[i + 1] = left ? 20 : 60; logoRaw[i + 2] = left ? 20 : 220; logoRaw[i + 3] = 255; }
const logo = await sharp(logoRaw, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
const V = [["FITTED","WHITE"],["FITTED","BLACK"],["OVERSIZED","WHITE"],["OVERSIZED","BLACK"]];
const PLACEMENTS = [["FULL_FRONT","front"],["CENTER_FRONT","front"],["LEFT_CHEST","front"],["RIGHT_CHEST","front"],["FULL_BACK","back"]];
let bad = 0;
for (const [product, color] of V) for (const side of ["front","back"]) {
  const template = await loadTemplateBuffer(product, color, side);
  const meta = await sharp(template).metadata();
  let bbox;
  try { bbox = await detectGarmentBBox(template, { role: "template", product, color, placement: side === "front" ? "CENTER_FRONT" : "FULL_BACK" }); }
  catch (e) { console.log(`${product} ${color} ${side}: BBOX DETECTION FAILED: ${e.message}`); bad++; continue; }
  const crop = await sharp(template).extract({ left: bbox.left, top: bbox.top, width: bbox.width, height: bbox.height }).flatten({ background: "#ffffff" }).png().toBuffer();
  const frame = squareFrameFor(bbox.width, bbox.height);
  const sq = await padCropToSquare(crop, frame);
  // "Gemini": a 1024 square JPEG with visibly different pixels (modulate + blur)
  const fake = await sharp(sq).resize(1024, 1024).modulate({ brightness: 1.03, saturation: 1.1 }).blur(1.2).jpeg({ quality: 90 }).toBuffer();
  const blank = await cropOutOfSquare(fake, frame);
  let base = await restoreTemplateAlpha(await sharp(template).composite([{ input: blank, left: bbox.left, top: bbox.top }]).png().toBuffer(), template);
  const factor = (pc.getTemplateReferenceWidth(product, side) / meta.width) * MOCKUP_OUTPUT_SCALE;
  base = await sharp(base).resize({ width: Math.round(meta.width * factor), height: Math.round(meta.height * factor), fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  for (const [placement, pSide] of PLACEMENTS) {
    if (pSide !== side) continue;
    const trimmed = await trimToVisibleBounds(logo); const tm = await sharp(trimmed).metadata();
    const resolved = resolvePlacement({ product, color, placement, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, templateWidth: meta.width, templateHeight: meta.height, artworkWidth: tm.width, artworkHeight: tm.height });
    const scaled = scaleResolvedPlacement(resolved, factor);
    const out = await compositeArtworkOntoBase(base, logo, scaled);
    const { data, info } = await sharp(out).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    // measure: pixels clearly red-ish / blue-ish (the two logo halves), tolerant to shading
    const cl = scaled.clip ?? { left: scaled.left, top: scaled.top, width: scaled.width, height: scaled.height };
    const exp = { x0: Math.max(scaled.left, cl.left), y0: Math.max(scaled.top, cl.top), x1: Math.min(scaled.left + scaled.width, cl.left + cl.width), y1: Math.min(scaled.top + scaled.height, cl.top + cl.height) };
    // Look only in a window around the expected box (+40px): the photo has red/blue-ish pixels of its own (skin, hair).
    const M = 40, wx0 = Math.max(0, exp.x0 - M), wx1 = Math.min(info.width, exp.x1 + M), wy0 = Math.max(0, exp.y0 - M), wy1 = Math.min(info.height, exp.y1 + M);
    let rx0 = 1e9, rx1 = -1, bx0 = 1e9, bx1 = -1, y0 = 1e9, y1 = -1, n = 0, dr = 0;
    for (let y = wy0; y < wy1; y++) for (let x = wx0; x < wx1; x++) { const i = (y * info.width + x) * 4; const r = data[i], g = data[i+1], b = data[i+2], a = data[i+3]; if (a < 200) continue;
      const red = r > 90 && r > g * 2.2 && r > b * 2.2, blue = b > 90 && b > r * 2.2 && b > g * 1.4;
      if (red) { rx0 = Math.min(rx0, x); rx1 = Math.max(rx1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); n++; dr += Math.abs(r - 220); }
      if (blue) { bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
    const got = { x0: Math.min(rx0, bx0), x1: Math.max(rx1, bx1), y0, y1 };
    const tol = 4;
    const ok = Math.abs(got.x0 - exp.x0) <= tol && Math.abs(got.x1 - (exp.x1 - 1)) <= tol && Math.abs(got.y0 - exp.y0) <= tol && Math.abs(got.y1 - (exp.y1 - 1)) <= tol;
    if (!ok) bad++;
    console.log(`${product} ${color} ${placement}: ${ok ? "OK " : "BAD"} expected box [${exp.x0},${exp.y0}]-[${exp.x1},${exp.y1}] got [${got.x0},${got.y0}]-[${got.x1},${got.y1}] size ${info.width}x${info.height} meanRedDrift ${(dr / Math.max(1, n)).toFixed(0)}`);
  }
}
console.log(bad ? `${bad} PROBLEM(S)` : "all placements exact");
process.exit(bad ? 1 : 0);
