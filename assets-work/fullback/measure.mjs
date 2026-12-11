// Measures the garment's real back area in each of the 4 back photos and the
// largest square that fits inside it (read-only; writes only under assets-work/fullback).
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const imgs = [["FITTED", "WHITE", "TGFM White Back"], ["FITTED", "BLACK", "TGFM Black Back"], ["OVERSIZED", "WHITE", "Oversized White Back"], ["OVERSIZED", "BLACK", "Oversized Black Back"]];
const out = {};
for (const [product, color, name] of imgs) {
  const { data, info } = await sharp(path.join(root, "public/images", name + ".png")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const white = color === "WHITE";
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], a = data[i * 4 + 3];
    if (a < 250) continue;
    const l = 0.299 * r + 0.587 * g + 0.114 * b, ch = Math.max(r, g, b) - Math.min(r, g, b);
    const blueish = b > r + 10;
    mask[i] = white ? (l > 110 && ch < 26 && !blueish ? 1 : 0) : (l < 62 && ch < 24 && !blueish ? 1 : 0);
  }
  // morphological clean-up: erode 3px so thin skin/hair bridges drop out
  const er = new Uint8Array(W * H);
  const R = 3;
  for (let y = R; y < H - R; y++) for (let x = R; x < W - R; x++) {
    let ok = 1;
    for (let k = -R; k <= R && ok; k++) if (!mask[y * W + x + k] || !mask[(y + k) * W + x]) ok = 0;
    er[y * W + x] = ok;
  }
  // torso rows: skip hair/neck (top) and jeans (bottom): search 0.22H..0.78H
  const y0 = Math.round(H * 0.22), y1 = Math.round(H * 0.78);
  // largest square (DP) inside er within the search rows
  const dp = new Int32Array(W * H);
  let best = { s: 0, x: 0, y: 0 };
  for (let y = y0; y < y1; y++) for (let x = 1; x < W; x++) {
    const i = y * W + x;
    if (!er[i]) { dp[i] = 0; continue; }
    dp[i] = y === y0 ? 1 : 1 + Math.min(dp[i - 1], dp[i - W], dp[i - W - 1]);
    if (dp[i] > best.s) best = { s: dp[i], x: x - dp[i] + 1, y: y - dp[i] + 1 };
  }
  // garment extent per row (outer silhouette of garment pixels, incl. sleeves) for the report
  const rows = {};
  for (const f of [0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7]) {
    const y = Math.round(H * f); let mn = W, mx = -1;
    for (let x = 0; x < W; x++) if (mask[y * W + x]) { if (x < mn) mn = x; if (x > mx) mx = x; }
    rows[f] = mx < 0 ? null : [+(mn / W).toFixed(3), +(mx / W).toFixed(3)];
  }
  out[`${product}_${color}`] = { size: `${W}x${H}`, largestSquare: { sidePct_of_W: +(best.s / W).toFixed(3), xPct: +(best.x / W).toFixed(3), yPct: +(best.y / H).toFixed(3) }, rowExtents: rows };
  // overlay for review
  const ov = Buffer.from(data);
  for (let i = 0; i < W * H; i++) if (mask[i]) { ov[i * 4] = ov[i * 4] * 0.5; ov[i * 4 + 1] = Math.min(255, ov[i * 4 + 1] * 0.5 + 120); }
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect x="${best.x}" y="${best.y}" width="${best.s}" height="${best.s}" fill="none" stroke="#ff0" stroke-width="3"/></svg>`);
  const flat = await sharp(ov, { raw: { width: W, height: H, channels: 4 } }).composite([{ input: svg }]).flatten({ background: "#2f6fb0" }).png().toBuffer();
  await sharp(flat).resize(420).png().toFile(path.join(root, `assets-work/fullback/mask_${product}_${color}.png`));
  console.log(product, color, JSON.stringify(out[`${product}_${color}`].largestSquare), JSON.stringify(rows));
}
fs.writeFileSync(path.join(root, "assets-work/fullback/measure.json"), JSON.stringify(out, null, 2));
