// Derived-copy cleanup of the 8 base mockup photos.
//
//   node assets-work/mockup-derived/clean.mjs
//
// READ-ONLY on public/images (the originals). Writes only to
// assets-work/mockup-derived/cleaned/. No AI, no invented pixels: every
// change is a deterministic, local operation on the photo's own pixels.
//
//  1. Edge cleanup (fronts): leftover WHITE background clinging to the hair
//     outline (bright, unsaturated pixels connected to the transparent
//     background, within a few px of it, above the shoulder line) is made
//     transparent; remaining edge pixels that are lighter than the hair next
//     to them take the hair's own colour (decontamination); the alpha edge is
//     smoothed a little and choked ~0.5px so the outline is not stair-stepped.
//  2. Banding (backs): a per-row brightness offset shared by the whole garment
//     width (the horizontal stripes) is estimated from the garment's own
//     pixels and subtracted; the weave, folds and everything that varies
//     across the row are untouched.
//  3. Alpha tidy (backs): alpha 240-254 inside the figure is snapped to 255
//     (a ~254 haze over ~20% of the image).
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";

const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const SRC = path.join(root, "public/images");
const OUT = path.join(root, "assets-work/mockup-derived/cleaned");
fs.mkdirSync(OUT, { recursive: true });

const FRONTS = ["TGFM White", "TGFM Black", "Oversized White", "Oversized Black"];
const BACKS = [
  { name: "TGFM White Back", dark: false, y0: 0.21, y1: 0.66 },
  { name: "Oversized White Back", dark: false, y0: 0.21, y1: 0.66 },
  { name: "TGFM Black Back", dark: true, y0: 0.3, y1: 0.66 },
  { name: "Oversized Black Back", dark: true, y0: 0.3, y1: 0.66 },
];

const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;

async function load(name) {
  const { data, info } = await sharp(path.join(SRC, `${name}.png`)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { px: Buffer.from(data), W: info.width, H: info.height };
}

// Multi-source BFS distance (4-neighbour) from every pixel where `isSource` is true.
function distanceFrom(isSource, W, H, maxD = 64) {
  const d = new Int16Array(W * H).fill(maxD);
  const q = new Int32Array(W * H);
  let head = 0, tail = 0;
  for (let i = 0; i < W * H; i++) if (isSource[i]) { d[i] = 0; q[tail++] = i; }
  while (head < tail) {
    const i = q[head++];
    const x = i % W, y = (i / W) | 0;
    const nd = d[i] + 1;
    if (nd >= maxD) continue;
    if (x > 0 && d[i - 1] > nd) { d[i - 1] = nd; q[tail++] = i - 1; }
    if (x < W - 1 && d[i + 1] > nd) { d[i + 1] = nd; q[tail++] = i + 1; }
    if (y > 0 && d[i - W] > nd) { d[i - W] = nd; q[tail++] = i - W; }
    if (y < H - 1 && d[i + W] > nd) { d[i + W] = nd; q[tail++] = i + W; }
  }
  return d;
}

// Separable box blur on a Float32 plane, repeated for a near-gaussian result.
function blurPlane(src, W, H, r, passes = 3) {
  let a = Float32Array.from(src), b = new Float32Array(W * H);
  for (let p = 0; p < passes; p++) {
    for (let y = 0; y < H; y++) {
      let s = 0;
      for (let x = -r; x <= r; x++) s += a[y * W + Math.min(W - 1, Math.max(0, x))];
      for (let x = 0; x < W; x++) {
        b[y * W + x] = s / (2 * r + 1);
        s += a[y * W + Math.min(W - 1, x + r + 1)] - a[y * W + Math.max(0, x - r)];
      }
    }
    for (let x = 0; x < W; x++) {
      let s = 0;
      for (let y = -r; y <= r; y++) s += b[Math.min(H - 1, Math.max(0, y)) * W + x];
      for (let y = 0; y < H; y++) {
        a[y * W + x] = s / (2 * r + 1);
        s += b[Math.min(H - 1, y + r + 1) * W + x] - b[Math.max(0, y - r) * W + x];
      }
    }
  }
  return a;
}

// ---------------------------------------------------------------- fronts
function cleanFront({ px, W, H }, isDarkGarment) {
  const A = (i) => px[i * 4 + 3];
  const L = (i) => lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  const sat = (i) => Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) - Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  const bright = (i) => A(i) >= 128 && L(i) > 185 && sat(i) < 28;

  // White garments: the shoulder line (first row where the garment is a wide
  // run) bounds the clean-up so the garment itself is never touched. A dark
  // garment has no bright pixels to remove, so it needs no bound.
  let yLimit = H;
  if (!isDarkGarment) {
    yLimit = Math.round(H * 0.3);
    for (let y = 0; y < H; y++) {
      let run = 0, best = 0;
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        run = A(i) >= 250 && bright(i) ? run + 1 : 0;
        if (run > best) best = run;
      }
      if (best > W * 0.1) { yLimit = y; break; }
    }
    yLimit = Math.max(0, yLimit - Math.round(H * 0.006));
  }

  // 1. remove white background clinging to the outline (depth-limited flood
  //    from the transparent background through bright, unsaturated pixels)
  const MAXDEPTH = 16;
  const depth = new Int16Array(W * H).fill(-1);
  const q = [];
  for (let i = 0; i < W * H; i++) if (A(i) < 128) { depth[i] = 0; q.push(i); }
  let head = 0, removed = 0;
  while (head < q.length) {
    const i = q[head++];
    const x = i % W, y = (i / W) | 0;
    if (depth[i] >= MAXDEPTH) continue;
    for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) {
      if (j < 0 || depth[j] >= 0) continue;
      if (((j / W) | 0) < yLimit && bright(j)) {
        depth[j] = depth[i] + 1;
        px[j * 4 + 3] = 0;
        removed++;
        q.push(j);
      }
    }
  }

  // 1b. White garments: small bright protrusions on the outline (a stray
  //     rectangular nub on a shoulder, white specks next to the hair) are
  //     removed by a morphological opening of the BRIGHT mask. Dark hair
  //     strands are not bright, and the garment itself is far wider than the
  //     opening, so neither is touched.
  if (!isDarkGarment) {
    const R = 6;
    const notBright = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) notBright[i] = A(i) >= 128 && bright(i) ? 0 : 1;
    const dNB = distanceFrom(notBright, W, H, R + 2);
    const eroded = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) eroded[i] = dNB[i] > R ? 1 : 0; // survives erosion
    const dE = distanceFrom(eroded, W, H, R + 2);
    const bgNow = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) bgNow[i] = A(i) < 128 ? 1 : 0;
    const dBg = distanceFrom(bgNow, W, H, 20);
    for (let i = 0; i < W * H; i++) {
      if (A(i) >= 128 && bright(i) && dE[i] > R && dBg[i] <= 16) { px[i * 4 + 3] = 0; removed++; }
    }

    // A stray step on the very top edge of the shoulders (a few px tall, ~25px
    // wide) is larger than that opening, so a wider opening is applied ONLY in
    // the band just under the shoulder line; the shoulder itself is far thicker.
    const R2 = 12;
    const nb2 = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) nb2[i] = A(i) >= 128 && bright(i) ? 0 : 1;
    const dNB2 = distanceFrom(nb2, W, H, R2 + 2);
    const er2 = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) er2[i] = dNB2[i] > R2 ? 1 : 0;
    const dE2 = distanceFrom(er2, W, H, R2 + 2);
    const bg2 = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) bg2[i] = A(i) < 128 ? 1 : 0;
    const dBg2 = distanceFrom(bg2, W, H, 20);
    const yA = yLimit - Math.round(H * 0.004), yB = yLimit + Math.round(H * 0.03);
    for (let y = Math.max(0, yA); y < Math.min(H, yB); y++) {
      for (let x = 0; x < W; x++) {
        const i = y * W + x;
        if (A(i) >= 128 && bright(i) && dE2[i] > R2 && dBg2[i] <= 14) { px[i * 4 + 3] = 0; removed++; }
      }
    }
  }

  // 2. decontaminate the edge: every partly transparent pixel (and the outer
  //    ring of opaque ones) takes the colour of the solid hair/skin/fabric
  //    just inside it, so no white from the old cut-out background survives.
  const nonOpaque = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) nonOpaque[i] = A(i) < 250 ? 1 : 0;
  const dNO = distanceFrom(nonOpaque, W, H, 12);
  const core = new Float32Array(W * H);
  const cr = new Float32Array(W * H), cg = new Float32Array(W * H), cb = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    if (dNO[i] >= 3) { core[i] = 1; cr[i] = px[i * 4]; cg[i] = px[i * 4 + 1]; cb[i] = px[i * 4 + 2]; }
  }
  const bm = blurPlane(core, W, H, 3), br = blurPlane(cr, W, H, 3), bgc = blurPlane(cg, W, H, 3), bb = blurPlane(cb, W, H, 3);
  let recolored = 0;
  for (let i = 0; i < W * H; i++) {
    const a = A(i);
    // Invisible (alpha 0) pixels next to the figure carry the figure's colour
    // too, so softening the alpha edge below can never reveal old white.
    if (a === 0 && bm[i] > 0.03) {
      px[i * 4] = br[i] / bm[i]; px[i * 4 + 1] = bgc[i] / bm[i]; px[i * 4 + 2] = bb[i] / bm[i];
      continue;
    }
    if (a > 0 && dNO[i] <= 2 && bm[i] > 0.03) {
      const er = br[i] / bm[i], eg = bgc[i] / bm[i], eb = bb[i] / bm[i];
      const lighter = lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) > lum(er, eg, eb) + 6;
      if (a < 250 || lighter) {
        px[i * 4] = er; px[i * 4 + 1] = eg; px[i * 4 + 2] = eb;
        recolored++;
      }
    }
  }

  // 3. soften the alpha edge a little (no contrast boost: the original soft
  //    edge is kept, only its stair-steps are rounded off), and drop the
  //    near-invisible alpha dust (<=3) left around the figure.
  const alpha = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) alpha[i] = A(i);
  const smooth = blurPlane(alpha, W, H, 1, 3);
  const zero = new Uint8Array(W * H), full = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) { zero[i] = A(i) === 0 ? 1 : 0; full[i] = A(i) >= 250 ? 1 : 0; }
  const dZero = distanceFrom(zero, W, H, 6), dFull = distanceFrom(full, W, H, 6);
  let smoothed = 0;
  for (let i = 0; i < W * H; i++) {
    if (dZero[i] <= 4 && dFull[i] <= 4) {
      let v = Math.round(smooth[i]);
      if (v <= 3) v = 0;
      if (v !== px[i * 4 + 3]) smoothed++;
      px[i * 4 + 3] = v;
    }
  }
  return { yLimit, removed, recolored, smoothed };
}

// ---------------------------------------------------------------- backs
function cleanBack({ px, W, H }, cfg) {
  const L = (i) => lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  const sat = (i) => Math.max(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) - Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
  // 3. alpha haze
  let snapped = 0;
  for (let i = 0; i < W * H; i++) {
    const a = px[i * 4 + 3];
    if (a >= 240 && a < 255) { px[i * 4 + 3] = 255; snapped++; }
  }
  // 2. banding
  const y0 = Math.round(H * cfg.y0), y1 = Math.round(H * cfg.y1);
  const garment = new Float32Array(W * H);
  for (let y = y0; y < y1; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (px[i * 4 + 3] < 250) continue;
      const l = L(i), s = sat(i);
      garment[i] = cfg.dark ? (l < 75 && s < 30 ? 1 : 0) : (l > 205 && s < 26 ? 1 : 0);
    }
  }
  const row = new Float32Array(H).fill(NaN);
  for (let y = y0; y < y1; y++) {
    const vals = [];
    for (let x = Math.round(W * 0.25); x < Math.round(W * 0.75); x++) {
      const i = y * W + x;
      if (garment[i]) vals.push(L(i));
    }
    if (vals.length > W * 0.2) {
      vals.sort((a, b) => a - b);
      row[y] = vals[vals.length >> 1];
    }
  }
  // stripe(y) = row profile minus its slow trend (median of +-10 rows, then box smooth)
  const stripe = new Float32Array(H);
  const trend = new Float32Array(H).fill(NaN);
  for (let y = y0; y < y1; y++) {
    const w = [];
    for (let k = -10; k <= 10; k++) { const v = row[y + k]; if (Number.isFinite(v)) w.push(v); }
    if (w.length > 8) { w.sort((a, b) => a - b); trend[y] = w[w.length >> 1]; }
  }
  let rowsFixed = 0, maxStripe = 0;
  for (let y = y0; y < y1; y++) {
    if (Number.isFinite(row[y]) && Number.isFinite(trend[y])) {
      let s = row[y] - trend[y];
      s = Math.max(-8, Math.min(8, s));
      stripe[y] = s;
      if (Math.abs(s) > 0.4) rowsFixed++;
      if (Math.abs(s) > maxStripe) maxStripe = Math.abs(s);
    }
  }
  // feather the garment mask so the correction fades out at its borders
  const weight = blurPlane(garment, W, H, 3, 2);
  for (let y = y0; y < y1; y++) {
    const s = stripe[y];
    if (!s) continue;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const w = weight[i];
      if (w <= 0.02) continue;
      const d = s * Math.min(1, w * 1.2);
      px[i * 4] = Math.max(0, Math.min(255, Math.round(px[i * 4] - d)));
      px[i * 4 + 1] = Math.max(0, Math.min(255, Math.round(px[i * 4 + 1] - d)));
      px[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(px[i * 4 + 2] - d)));
    }
  }
  return { snapped, rowsFixed, maxStripe: +maxStripe.toFixed(2) };
}

const report = {};
for (const name of FRONTS) {
  const img = await load(name);
  report[name] = { kind: "front", ...cleanFront(img, name.includes("Black")) };
  await sharp(img.px, { raw: { width: img.W, height: img.H, channels: 4 } }).png({ compressionLevel: 9 }).toFile(path.join(OUT, `${name}.png`));
  console.log(name, JSON.stringify(report[name]));
}
for (const cfg of BACKS) {
  const img = await load(cfg.name);
  report[cfg.name] = { kind: "back", ...cleanBack(img, cfg) };
  await sharp(img.px, { raw: { width: img.W, height: img.H, channels: 4 } }).png({ compressionLevel: 9 }).toFile(path.join(OUT, `${cfg.name}.png`));
  console.log(cfg.name, JSON.stringify(report[cfg.name]));
}
fs.writeFileSync(path.join(root, "assets-work/mockup-derived/analysis/clean-report.json"), JSON.stringify(report, null, 2));
