// Derives the Full Back print frame for each variant from the garment's own pixels
// and checks the square lies wholly on the garment (no sleeve/arm/background/jeans).
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const imgs = [["FITTED", "WHITE", "TGFM White Back"], ["FITTED", "BLACK", "TGFM Black Back"], ["OVERSIZED", "WHITE", "Oversized White Back"], ["OVERSIZED", "BLACK", "Oversized Black Back"]];
const TOP = 0.33, FILL = 0.9; // frame top (fraction of H, ~6% of H under the neck line) ; frame side = 90% of the body width
const res = {};
for (const [product, color, name] of imgs) {
  const { data, info } = await sharp(path.join(root, "public/images", name + ".png")).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height, white = color === "WHITE";
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], a = data[i * 4 + 3];
    if (a < 250) continue;
    const l = 0.299 * r + 0.587 * g + 0.114 * b, ch = Math.max(r, g, b) - Math.min(r, g, b), blue = b > r + 10;
    mask[i] = white ? (l > 110 && ch < 26 && !blue ? 1 : 0) : (l < 62 && ch < 24 && !blue ? 1 : 0);
  }
  // body width (below the armpits, above the hem) = minimum garment extent over rows 0.50..0.62
  let minW = W, cxSum = 0, cxN = 0;
  const [r0, r1] = product === "OVERSIZED" && color === "BLACK" ? [0.66, 0.78] : [0.5, 0.62];
  for (let y = Math.round(H * r0); y <= Math.round(H * r1); y++) {
    let mn = W, mx = -1;
    for (let x = Math.round(W * 0.1); x < Math.round(W * 0.9); x++) if (mask[y * W + x]) { if (x < mn) mn = x; if (x > mx) mx = x; }
    if (mx > 0) { minW = Math.min(minW, mx - mn + 1); cxSum += (mn + mx) / 2; cxN++; }
  }
  const cx = cxSum / cxN, side = FILL * minW;
  const box = { xPct: (cx - side / 2) / W, yPct: TOP, widthPct: side / W };
  // inside check: every pixel of the square must be garment (allow 1% specks)
  const x0 = Math.round(box.xPct * W), y0 = Math.round(box.yPct * H), s = Math.round(side);
  let inside = 0, tot = 0;
  for (let y = y0; y < y0 + s; y++) for (let x = x0; x < x0 + s; x++) { tot++; if (mask[y * W + x]) inside++; }
  // clearance: nearest non-garment pixel distance to each side of the square (px)
  const clear = (dx, dy, startx, starty) => { let d = 0, x = startx, y = starty; while (x >= 0 && y >= 0 && x < W && y < H && mask[y * W + x]) { x += dx; y += dy; d++; if (d > 400) break; } return d; };
  const midY = y0 + (s >> 1), midX = x0 + (s >> 1);
  res[`${product}_${color}`] = {
    size: `${W}x${H}`, torsoBodyWidthPct: +(minW / W).toFixed(3), torsoCenterPct: +(cx / W).toFixed(3),
    box: { xPct: +box.xPct.toFixed(4), yPct: box.yPct, widthPct: +box.widthPct.toFixed(4) },
    squareBottomPctOfH: +((y0 + s) / H).toFixed(3), pctInsideGarment: +((inside / tot) * 100).toFixed(2),
    clearancePx: { left: clear(-1, 0, x0, midY), right: clear(1, 0, x0 + s - 1, midY), top: clear(0, -1, midX, y0), bottom: clear(0, 1, midX, y0 + s - 1) },
  };
  console.log(product, color, JSON.stringify(res[`${product}_${color}`]));
}
fs.writeFileSync(path.join(root, "assets-work/fullback/derive.json"), JSON.stringify(res, null, 2));
