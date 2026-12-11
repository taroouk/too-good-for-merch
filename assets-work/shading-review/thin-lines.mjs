// Thin-line visibility: lines of known FINAL thickness (px in the stored 2x mockup, and in a 1x copy),
// black / white / light on white and black garments. Measures line-vs-cloth contrast; the artwork is never altered.
//   npm run test:render && node assets-work/shading-review/thin-lines.mjs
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
const pc = req(B + "/placement-config.js");
const OUT = path.join(root, "assets-work/shading-review");
const THICK = [0.25, 0.5, 0.75, 1, 1.5, 2, 3]; // final px in the 2x mockup
const COLORS = { black: "#000000", white: "#ffffff", "light grey": "#d0d0d0", "light yellow": "#fff3b0" };
const S = 1200;
const lum = (r, g, b) => 0.299 * r + 0.587 * g + 0.114 * b;
const renderer = new SharpMockupRenderer();
const results = [];

for (const garment of ["WHITE", "BLACK"]) {
  const template = await loadTemplateBuffer("FITTED", garment, "front");
  const t = await sharp(template).metadata();
  const f = (pc.getTemplateReferenceWidth("FITTED", "front") / t.width) * MOCKUP_OUTPUT_SCALE;
  for (const [cname, ccol] of Object.entries(COLORS)) {
    // one artwork with a line per thickness, evenly spaced. The renderer trims the
    // artwork to its visible bounds, so geometry is resolved from the TRIMMED size.
    const gap = S / (THICK.length + 1);
    let pxPerSrc = 0.45; // refined below
    let art, printOut, topTrim;
    for (let pass = 0; pass < 2; pass++) {
      const lines = THICK.map((tOut, i) => `<line x1="40" y1="${(i + 1) * gap}" x2="${S - 40}" y2="${(i + 1) * gap}" stroke="${ccol}" stroke-width="${tOut / pxPerSrc}"/>`).join("");
      art = await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${S}" height="${S}">${lines}</svg>`)).png().toBuffer();
      const { trimToVisibleBounds } = req(B + "/garment-bbox.js");
      const tm = await sharp(await trimToVisibleBounds(art)).metadata();
      const full = await sharp(art).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      // top of the trimmed region = first row with alpha above the trim threshold
      topTrim = 0;
      for (let y = 0; y < S && !topTrim; y++) for (let x = 0; x < S; x++) if (full.data[(y * S + x) * 4 + 3] > 10) { topTrim = y; break; }
      const probe = resolvePlacement({ product: "FITTED", color: garment, placement: "FULL_FRONT", transform: { x: 0, y: 0, scale: 1 }, templateWidth: t.width, templateHeight: t.height, artworkWidth: tm.width, artworkHeight: tm.height });
      printOut = scaleResolvedPlacement(probe, f);
      pxPerSrc = printOut.width / tm.width;
    }
    const out = await renderer.render({ artwork: art, template, product: "FITTED", color: garment, placement: "FULL_FRONT", transform: { x: 0, y: 0, scale: 1 }, dpi: 150, outputScale: MOCKUP_OUTPUT_SCALE });
    for (const [disp, buf] of [["2x (stored size)", out.data], ["1x (half size)", await sharp(out.data).resize({ width: Math.round(out.width / 2), kernel: "lanczos3" }).png().toBuffer()]]) {
      const k = disp.startsWith("2x") ? 1 : 0.5;
      const raw = await sharp(buf).flatten({ background: "#808080" }).raw().toBuffer({ resolveWithObject: true });
      const W = raw.info.width;
      const x0 = Math.round((printOut.left + printOut.width * 0.2) * k), x1 = Math.round((printOut.left + printOut.width * 0.8) * k);
      const rowMean = (y) => { let s = 0, n = 0; for (let x = x0; x < x1; x++) { const i = (Math.round(y) * W + x) * 3; s += lum(raw.data[i], raw.data[i + 1], raw.data[i + 2]); n++; } return s / n; };
      if (k === 1) {
        for (let i = 0; i < THICK.length; i++) {
          const yc = Math.round(printOut.top + ((i + 1) * gap - topTrim) * pxPerSrc);
          const cx = Math.round(printOut.left + printOut.width / 2);
          fs.writeFileSync(path.join(OUT, `chip_${garment}_${cname.replace(" ", "_")}_${THICK[i]}.png`), await sharp(out.data).flatten({ background: "#808080" }).extract({ left: cx - 15, top: yc - 12, width: 30, height: 24 }).resize({ width: 120, kernel: "nearest" }).png().toBuffer());
        }
      }
      THICK.forEach((tOut, i) => {
        const yc = (printOut.top + ((i + 1) * gap - topTrim) * pxPerSrc) * k;
        // peak = most extreme row within +-2px of the line; background = rows 7..9px away on both sides (outside neighbours' reach)
        const far = 8 * (k === 1 ? 1 : 0.5) + 2;
        const bg = (rowMean(yc - far) + rowMean(yc + far)) / 2;
        let peak = bg, best = 0;
        for (let dy = -2; dy <= 2; dy++) { const v = rowMean(yc + dy); if (Math.abs(v - bg) > best) { best = Math.abs(v - bg); peak = v; } }
        results.push({ garment, line: cname, display: disp, thicknessPx2x: tOut, bgLum: +bg.toFixed(1), peakLum: +peak.toFixed(1), contrast: +best.toFixed(1) });
      });
    }
    // crop for the sheet: the line block at 2x
    const crop = { left: Math.max(0, Math.round(printOut.left + printOut.width * 0.35)), top: Math.max(0, Math.round(printOut.top)), width: 120, height: Math.round(gap * pxPerSrc * (THICK.length + 0.5)) };
    fs.writeFileSync(path.join(OUT, `lines_${garment}_${cname.replace(" ", "_")}.png`), await sharp(out.data).flatten({ background: "#808080" }).extract(crop).resize({ width: 360, kernel: "nearest" }).png().toBuffer());
  }
}
fs.writeFileSync(path.join(OUT, "thin-lines.json"), JSON.stringify(results, null, 2));
// minimum clear thickness per combination (peak line-vs-cloth brightness difference: >= 90 levels = clear, >= 25 = faint but visible)
const CLEAR = 90, FAINT = 25;
const summary = {};
for (const r of results) {
  const key = `${r.garment} garment / ${r.line} line / ${r.display}`;
  const s = (summary[key] ??= { maxContrast: 0, minClear: null, minFaint: null });
  if (r.contrast > s.maxContrast) s.maxContrast = r.contrast;
}
for (const key of Object.keys(summary)) {
  const rows = results.filter((r) => `${r.garment} garment / ${r.line} line / ${r.display}` === key).sort((a, b) => a.thicknessPx2x - b.thicknessPx2x);
  summary[key].minClear = rows.find((r) => r.contrast >= CLEAR)?.thicknessPx2x ?? null;
  summary[key].minFaint = rows.find((r) => r.contrast >= FAINT)?.thicknessPx2x ?? null;
}
fs.writeFileSync(path.join(OUT, "thin-lines-summary.json"), JSON.stringify(summary, null, 2));
for (const [k, v] of Object.entries(summary)) console.log(k.padEnd(52), "max ΔL", String(v.maxContrast).padEnd(6), "min clear", v.minClear ?? "never", " min faint", v.minFaint ?? "never");
