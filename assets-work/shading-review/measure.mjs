// Shading experiment: fold depth of the print vs the cloth, colour drift and blotchiness, per setting.
//   npm run test:render && node assets-work/shading-review/measure.mjs
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const req = createRequire(root + "package.json");
const B = path.join(root, ".render-test-build");
const { applyFabricShading, DEFAULT_FABRIC_SHADING } = req(B + "/fabric-shading.js");
const legacy = req(path.join(root, "assets-work/shading-review/legacy/dist/fabric-shading.js"));
const { loadTemplateBuffer } = req(B + "/templates.js");
const pc = req(B + "/placement-config.js");
const { resolvePlacement } = req(B + "/transform.js");

// ORIGINAL = the shading as shipped before this review (8-bit blur, z-score model); CURRENT = the app's default now.
const SETTINGS = {
  "ORIGINAL (8-bit, z-score)": { legacy: true, opts: legacy.DEFAULT_FABRIC_SHADING },
  "CURRENT (float, relative)": { opts: { ...DEFAULT_FABRIC_SHADING } },
};
const ARTS = {
  "flat white (white bg)": { svg: `<rect width="400" height="400" fill="#ffffff"/>`, flatRgb: [255, 255, 255] },
  "flat red (transparent png fill)": { svg: `<rect width="400" height="400" fill="#e63946"/>`, flatRgb: [230, 57, 70] },
  "flat black": { svg: `<rect width="400" height="400" fill="#111111"/>`, flatRgb: [17, 17, 17] },
  "flat light grey": { svg: `<rect width="400" height="400" fill="#d9d9d9"/>`, flatRgb: [217, 217, 217] },
};
const lumOf = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const rows = [];
for (const color of ["WHITE", "BLACK"]) for (const placement of ["FULL_FRONT", "FULL_BACK"]) {
  const side = pc.getPlacementSide(placement);
  const template = await loadTemplateBuffer("FITTED", color, side);
  const t = await sharp(template).metadata();
  const resolved = resolvePlacement({ product: "FITTED", color, placement, transform: { x: 0, y: 0, scale: 1 }, templateWidth: t.width, templateHeight: t.height, artworkWidth: 100, artworkHeight: 100 });
  const region = { left: resolved.left, top: resolved.top, width: resolved.width, height: Math.min(resolved.height, t.height - resolved.top) };
  const garment = await sharp(template).extract(region).png().toBuffer();
  const gRaw = await sharp(garment).ensureAlpha().raw().toBuffer();
  const n = region.width * region.height;
  // cloth pixels only (opaque, low-chroma, white-ish / black-ish): the print sits on these
  const M = new Float32Array(n), G = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = gRaw[i * 4], g = gRaw[i * 4 + 1], b = gRaw[i * 4 + 2], al = gRaw[i * 4 + 3];
    const l = lumOf(r, g, b), ch = Math.max(r, g, b) - Math.min(r, g, b), blue = b > r + 10;
    G[i] = l;
    M[i] = al >= 250 && ((color === "WHITE" && l > 110 && ch < 26 && !blue) || (color === "BLACK" && l < 62 && ch < 24 && !blue)) ? 1 : 0;
  }
  const sigma = Math.max(1.5, Math.min(region.width, region.height) / 28);
  const blurF = async (arr) => new Float32Array(await sharp(Buffer.from(Float32Array.from(arr).buffer), { raw: { width: region.width, height: region.height, channels: 1 } }).raw().toBuffer({ resolveWithObject: false }).then(() => 0).catch(() => 0));
  void blurF;
  // normalized blur via 8-bit planes scaled x1 (luminance 0..255, mask 0/255)
  const plane = (arr, mul) => Buffer.from(arr.map((v) => Math.max(0, Math.min(255, Math.round(v * mul)))));
  const blur8 = async (arr, mul) => sharp(plane(arr, mul), { raw: { width: region.width, height: region.height, channels: 1 } }).blur(sigma).raw().toBuffer();
  const Gm = G.map((v, i) => v * M[i]);
  const gNum = await blur8(Gm, 1), gDen = await blur8(M, 255);
  const Glow = new Float32Array(n); let gSum = 0, gN = 0;
  for (let i = 0; i < n; i++) if (M[i] && gDen[i] > 20) { Glow[i] = (gNum[i] / gDen[i]) * 255; gSum += Glow[i]; gN++; }
  const gm = gSum / Math.max(1, gN);
  let gv = 0; for (let i = 0; i < n; i++) if (M[i] && gDen[i] > 20) gv += (Glow[i] - gm) ** 2;
  const gStd = Math.sqrt(gv / Math.max(1, gN));
  // the cloth's own fine grain (what a print should show through, not exceed)
  const Gmid = await sharp(plane(G, 1), { raw: { width: region.width, height: region.height, channels: 1 } }).blur(1.2).raw().toBuffer();
  let ghf = 0, ghn = 0;
  for (let i = 0; i < n; i++) if (M[i]) { ghf += (G[i] - Gmid[i]) ** 2; ghn++; }
  const clothHf = +Math.sqrt(ghf / Math.max(1, ghn)).toFixed(2);
  for (const [an, a] of Object.entries(ARTS)) {
    const art = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400">${a.svg}</svg>`)).resize(region.width, region.height, { fit: "fill" }).png().toBuffer();
    for (const [sn, opts] of Object.entries(SETTINGS)) {
      const out = await (opts.legacy ? legacy.applyFabricShading(art, garment, opts.opts) : applyFabricShading(art, garment, opts.opts));
      const raw = await sharp(out).ensureAlpha().raw().toBuffer();
      const Lp = new Float32Array(n);
      let mr = 0, mg = 0, mb = 0, cnt = 0;
      for (let i = 0; i < n; i++) {
        Lp[i] = lumOf(raw[i * 4], raw[i * 4 + 1], raw[i * 4 + 2]);
        if (M[i]) { mr += raw[i * 4]; mg += raw[i * 4 + 1]; mb += raw[i * 4 + 2]; cnt++; }
      }
      const Lpm = Lp.map((v, i) => v * M[i]);
      const pNum = await blur8(Lpm, 1);
      const Plow = new Float32Array(n); let pSum = 0, pN = 0;
      for (let i = 0; i < n; i++) if (M[i] && gDen[i] > 20) { Plow[i] = (pNum[i] / gDen[i]) * 255; pSum += Plow[i]; pN++; }
      const pm = pSum / Math.max(1, pN);
      let pv = 0, sxy = 0, sxx = 0, syy = 0;
      for (let i = 0; i < n; i++) if (M[i] && gDen[i] > 20) { pv += (Plow[i] - pm) ** 2; const x = Glow[i] - gm, y = Plow[i] - pm; sxy += x * y; sxx += x * x; syy += y * y; }
      const pStd = Math.sqrt(pv / Math.max(1, pN));
      // fine (non-fold) blotchiness: print luminance minus its own fold-scale blur, over cloth pixels
      const Lmid = await sharp(plane(Lp, 1), { raw: { width: region.width, height: region.height, channels: 1 } }).blur(1.2).raw().toBuffer();
      let hf = 0, hn = 0;
      for (let i = 0; i < n; i++) if (M[i]) { hf += (Lp[i] - Lmid[i]) ** 2; hn++; }
      const tgt = a.flatRgb;
      const corr = sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
      rows.push({
        garment: `${color} ${placement}`, art: an, setting: sn, clothPixels: cnt,
        clothFoldDepthPct: +((gStd / gm) * 100).toFixed(2),
        printFoldDepthPct: +((pStd / Math.max(1, pm)) * 100).toFixed(2),
        foldDepthRatio: gStd > 0.2 ? +((pStd / Math.max(1, pm)) / (gStd / gm)).toFixed(2) : null,
        followsClothCorr: corr == null ? null : +corr.toFixed(2),
        clothFineGrainStd: clothHf,
        fineBlotchStd: +Math.sqrt(hf / Math.max(1, hn)).toFixed(2),
        grainPctOfPrint: +((Math.sqrt(hf / Math.max(1, hn)) / Math.max(1, pm)) * 100).toFixed(2),
        meanRgbShift: [Math.round(mr / cnt - tgt[0]), Math.round(mg / cnt - tgt[1]), Math.round(mb / cnt - tgt[2])],
        meanLumShiftPct: +(((pm - lumOf(...tgt)) / Math.max(1, lumOf(...tgt))) * 100).toFixed(1),
      });
    }
  }
}
fs.writeFileSync(path.join(root, "assets-work/shading-review/measure.json"), JSON.stringify(rows, null, 2));
for (const r of rows) if (/white|grey|colour|red/.test(r.art) && !/black/.test(r.art)) console.log(r.garment.padEnd(17), r.art.slice(0,12).padEnd(13), r.setting.padEnd(27), "fold% cloth/print", String(r.clothFoldDepthPct).padEnd(5), String(r.printFoldDepthPct).padEnd(5), "| grain cloth/print", String(r.clothFineGrainStd).padEnd(5), String(r.fineBlotchStd).padEnd(6), "(" + r.grainPctOfPrint + "% of print)", "| rgb shift", r.meanRgbShift.join(","));
