// Measures banding, edge halos and hard (jagged) edges on the ORIGINAL images.
// Read-only: writes only analysis/report.json.
import sharp from "sharp";
import fs from "node:fs";
const dir = decodeURIComponent(new URL("../../public/images/", import.meta.url).pathname);
const names = ["TGFM White", "TGFM White Back", "TGFM Black", "TGFM Black Back", "Oversized White", "Oversized White Back", "Oversized Black", "Oversized Black Back"];
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const out = {};
for (const n of names) {
  const { data, info } = await sharp(`${dir}${n}.png`).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: W, height: H } = info;
  const A = (x, y) => data[(y * W + x) * 4 + 3];
  const L = (x, y) => { const i = (y * W + x) * 4; return lum(data[i], data[i + 1], data[i + 2]); };
  // --- banding: garment torso = opaque pixels that are not hair/skin (use image's own garment luminance band)
  const isWhite = n.includes("White");
  const rows = [];
  for (let y = 0; y < H; y++) {
    let s = 0, c = 0;
    for (let x = Math.floor(W * 0.3); x < Math.floor(W * 0.7); x++) {
      if (A(x, y) > 250) {
        const l = L(x, y);
        if (isWhite ? l > 200 : l < 60) { s += l; c++; }
      }
    }
    rows.push(c > W * 0.15 ? s / c : null);
  }
  const hp = [];
  for (let y = 12; y < H - 12; y++) {
    if (rows[y] == null) continue;
    let s = 0, c = 0;
    for (let k = -12; k <= 12; k++) if (rows[y + k] != null) { s += rows[y + k]; c++; }
    if (c > 12) hp.push(rows[y] - s / c);
  }
  const mean = hp.reduce((a, b) => a + b, 0) / (hp.length || 1);
  const sd = Math.sqrt(hp.reduce((a, b) => a + (b - mean) ** 2, 0) / (hp.length || 1));
  // sign changes per 100 rows = how rapidly it alternates (banding signature)
  let flips = 0; for (let i = 1; i < hp.length; i++) if (hp[i] * hp[i - 1] < 0) flips++;
  // --- edges
  let semi = 0, hard = 0, fringe = 0, fringeChecked = 0;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const a = A(x, y);
    if (a > 0 && a < 255) semi++;
    if (a === 255) {
      const nb = [A(x - 1, y), A(x + 1, y), A(x, y - 1), A(x, y + 1)];
      if (nb.some((v) => v === 0)) hard++;
    }
    if (a > 10 && a < 250) {
      // fringe: semi-transparent pixel noticeably lighter than the opaque pixel it touches
      let best = null;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, 1], [-1, 1], [1, -1]]) {
        if (A(x + dx, y + dy) === 255) { best = L(x + dx, y + dy); break; }
      }
      if (best != null) { fringeChecked++; if (L(x, y) - best > 45 && best < 120) fringe++; }
    }
  }
  out[n] = {
    size: `${W}x${H}`,
    banding: { rowsMeasured: hp.length, highPassStdDev: +sd.toFixed(3), peakToPeak: +(Math.max(...hp) - Math.min(...hp)).toFixed(2), signFlipsPer100Rows: +((flips / hp.length) * 100).toFixed(1) },
    edges: { semiTransparentPx: semi, hardEdgePx: hard, hardToSemiRatio: +(hard / Math.max(1, semi)).toFixed(2), fringePxOnDarkEdges: fringe, fringeChecked },
  };
  console.log(n, JSON.stringify(out[n]));
}
fs.writeFileSync(new URL("analysis/report.json", import.meta.url), JSON.stringify(out, null, 2));
