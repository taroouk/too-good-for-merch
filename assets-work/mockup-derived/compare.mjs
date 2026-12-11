// Builds, for each of the 8 images: a side-by-side comparison sheet
// (original | cleaned, on a mid-blue and a light background, plus 3x zoom of the
// hair/collar edge and a contrast-stretched torso crop to show banding) and a
// verification report (dimensions, alpha, how much changed, originals untouched).
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const SRC = path.join(root, "public/images");
const CLEAN = path.join(root, "assets-work/mockup-derived/cleaned");
const CMP = path.join(root, "assets-work/mockup-derived/comparisons");
fs.mkdirSync(CMP, { recursive: true });
const names = ["TGFM White", "TGFM White Back", "TGFM Black", "TGFM Black Back", "Oversized White", "Oversized White Back", "Oversized Black", "Oversized Black Back"];
const isBack = (n) => n.endsWith("Back");
const isWhite = (n) => n.includes("White");

const sha = (f) => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");
const expected = Object.fromEntries(fs.readFileSync(path.join(root, "assets-work/mockup-derived/original-checksums/sha256.txt"), "utf8").trim().split("\n").map((l) => { const [h, ...r] = l.split(/\s+/); return [r.join(" ").replace(/\.png$/, ""), h]; }));

const report = {};
for (const n of names) {
  const o = path.join(SRC, `${n}.png`), c = path.join(CLEAN, `${n}.png`);
  const [mo, mc] = [await sharp(o).metadata(), await sharp(c).metadata()];
  const A = await sharp(o).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const B = await sharp(c).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = A.info.width, H = A.info.height;
  let changedPx = 0, alphaChanged = 0, maxRgb = 0, opaqueToTransparent = 0, transparentToVisible = 0, sumDiffInterior = 0, interiorN = 0;
  for (let i = 0; i < W * H; i++) {
    const a0 = A.data[i * 4 + 3], a1 = B.data[i * 4 + 3];
    const d = Math.max(Math.abs(A.data[i * 4] - B.data[i * 4]), Math.abs(A.data[i * 4 + 1] - B.data[i * 4 + 1]), Math.abs(A.data[i * 4 + 2] - B.data[i * 4 + 2]));
    if (a0 !== a1) alphaChanged++;
    if (a0 >= 250 && a1 < 128) opaqueToTransparent++;
    if (a0 === 0 && a1 > 8) transparentToVisible++;
    if (a1 > 0 && d > 0 && d > maxRgb) maxRgb = d;
    if (a0 !== a1 || d > 0) changedPx++;
    if (a0 === 255 && a1 === 255) { sumDiffInterior += d; interiorN++; }
  }
  const fullyTransparentBefore = A.data.reduce((s, _, i) => (i % 4 === 3 && A.data[i] === 0 ? s + 1 : s), 0);
  const fullyTransparentAfter = B.data.reduce((s, _, i) => (i % 4 === 3 && B.data[i] === 0 ? s + 1 : s), 0);
  report[n] = {
    originalUntouched: sha(o) === expected[n],
    dimensionsOriginal: `${mo.width}x${mo.height}`,
    dimensionsCleaned: `${mc.width}x${mc.height}`,
    sameDimensions: mo.width === mc.width && mo.height === mc.height,
    hasAlphaOriginal: !!mo.hasAlpha, hasAlphaCleaned: !!mc.hasAlpha,
    transparentPxOriginal: fullyTransparentBefore, transparentPxCleaned: fullyTransparentAfter,
    pctPixelsChanged: +((changedPx / (W * H)) * 100).toFixed(2),
    pctAlphaChanged: +((alphaChanged / (W * H)) * 100).toFixed(2),
    opaquePxMadeTransparent: opaqueToTransparent,
    transparentPxMadeVisible: transparentToVisible,
    maxRgbChange: maxRgb,
    meanRgbChangeInsideSolidArea: +(sumDiffInterior / Math.max(1, interiorN)).toFixed(3),
  };

  // ---- comparison sheet
  const cw = 380;
  const full = async (f, bg) => sharp(f).flatten({ background: bg }).resize(cw, null).png().toBuffer();
  const tiles = [];
  tiles.push({ label: "original", f: o }, { label: "cleaned", f: c });
  const comps = [];
  const labelH = 22;
  let y = 0;
  // row 1: whole image on blue, original | cleaned
  const rowImgs = [];
  for (const f of [o, c]) rowImgs.push(await full(f, "#2f6fb0"));
  const h1 = (await sharp(rowImgs[0]).metadata()).height;
  comps.push({ input: rowImgs[0], left: 0, top: y + labelH }, { input: rowImgs[1], left: cw + 8, top: y + labelH });
  // row 1 right: edge zoom (hair/collar) 3x on blue + light
  const m = mo;
  const edgeRegion = { left: Math.round(m.width * 0.22), top: Math.round(m.height * (isBack(n) ? 0.04 : 0.02)), width: Math.round(m.width * 0.34), height: Math.round(m.height * 0.1) };
  const ez = [];
  for (const [f, bg] of [[o, "#2f6fb0"], [c, "#2f6fb0"], [o, "#ece6d6"], [c, "#ece6d6"]]) ez.push(await sharp(f).extract(edgeRegion).resize(380, null, { kernel: "lanczos3" }).flatten({ background: bg }).png().toBuffer());
  const eh = (await sharp(ez[0]).metadata()).height;
  const ex = 2 * (cw + 8) + 8;
  comps.push({ input: ez[0], left: ex, top: labelH }, { input: ez[1], left: ex + 388, top: labelH }, { input: ez[2], left: ex, top: labelH + eh + 6 }, { input: ez[3], left: ex + 388, top: labelH + eh + 6 });
  // banding / torso (contrast stretched), backs: original | cleaned
  const lo = isWhite(n) ? 235 : 0, hi = isWhite(n) ? 255 : 40;
  const torso = { left: Math.round(m.width * 0.2), top: Math.round(m.height * 0.2), width: Math.round(m.width * 0.6), height: Math.round(m.height * 0.3) };
  const tz = [];
  for (const f of [o, c]) tz.push(await sharp(f).flatten({ background: isWhite(n) ? "#fff" : "#000" }).extract(torso).greyscale().linear(255 / (hi - lo), (-lo * 255) / (hi - lo)).resize(380, null).png().toBuffer());
  const th = (await sharp(tz[0]).metadata()).height;
  const ty = labelH + Math.max(h1, 2 * eh + 6) + 30;
  comps.push({ input: tz[0], left: ex, top: ty }, { input: tz[1], left: ex + 388, top: ty });
  const totalW = ex + 388 * 2;
  const totalH = Math.max(labelH + h1 + 8, ty + th + 8);
  const svg = (t, x, yy) => `<text x="${x}" y="${yy}" font-family="Arial" font-size="14" fill="#fff">${t}</text>`;
  const labels = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${totalW}" height="${totalH}">
    ${svg(`${n} — ORIGINAL`, 4, 16)}${svg("CLEANED", cw + 12, 16)}
    ${svg("edge 3x on blue: original | cleaned", ex + 4, 16)}${svg(`edge 3x on light: original | cleaned`, ex + 4, labelH + eh + 20)}
    ${svg("contrast-stretched torso (banding): original | cleaned", ex + 4, ty - 8)}
  </svg>`);
  comps.push({ input: labels, left: 0, top: 0 });
  await sharp({ create: { width: totalW, height: totalH, channels: 3, background: "#222" } }).composite(comps).png().toFile(path.join(CMP, `${n.replaceAll(" ", "_")}_comparison.png`));
  console.log(n, JSON.stringify(report[n]));
}
fs.writeFileSync(path.join(root, "assets-work/mockup-derived/analysis/verification-report.json"), JSON.stringify(report, null, 2));
