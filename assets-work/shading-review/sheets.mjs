// Evidence sheets: every cell is the same size; labels sit in their own band above the image (never on it).
//   npm run test:render && node assets-work/shading-review/sheets.mjs
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const req = createRequire(root + "package.json");
const B = path.join(root, ".render-test-build");
const pc = req(B + "/placement-config.js");
const { loadTemplateBuffer } = req(B + "/templates.js");
const { resolvePlacement, MOCKUP_OUTPUT_SCALE, scaleResolvedPlacement } = req(B + "/transform.js");
const { compositeArtworkOntoBase } = req(B + "/composite.js");
const { DEFAULT_FABRIC_SHADING } = req(B + "/fabric-shading.js");
const legacyShade = req(path.join(root, "assets-work/shading-review/legacy/dist/fabric-shading.js"));
const ZSCORE_FABRIC_SHADING = { legacy: true, opts: legacyShade.DEFAULT_FABRIC_SHADING };
const { trimToVisibleBounds } = req(B + "/garment-bbox.js");
const { SharpMockupRenderer } = req(B + "/engines/sharp-renderer.js");
const OUT = path.join(root, "assets-work/shading-review/sheets");
fs.mkdirSync(OUT, { recursive: true });

const CELL = 360, LAB = 24, GAP = 6, HEAD = 30;
const esc = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const label = (t, w, color = "#fff") => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${LAB}"><text x="4" y="17" font-family="Arial" font-size="13" fill="${color}">${esc(t)}</text></svg>`);
async function sheet(file, title, cols, rows, cellFn) {
  // cellFn(col, row) -> {buf, label}
  const W = cols.length * (CELL + GAP), H = HEAD + rows.length * (LAB + CELL + GAP);
  const comps = [{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HEAD}"><text x="4" y="20" font-family="Arial" font-size="16" font-weight="700" fill="#9ef">${esc(title)}</text></svg>`), left: 0, top: 0 }];
  for (let r = 0; r < rows.length; r++) for (let c = 0; c < cols.length; c++) {
    const { buf, text, color } = await cellFn(cols[c], rows[r]);
    const y = HEAD + r * (LAB + CELL + GAP);
    comps.push({ input: label(text, CELL, color), left: c * (CELL + GAP), top: y });
    comps.push({ input: await sharp(buf).resize(CELL, CELL, { fit: "contain", background: "#222" }).png().toBuffer(), left: c * (CELL + GAP), top: y + LAB });
  }
  await sharp({ create: { width: W, height: H, channels: 3, background: "#111" } }).composite(comps).png().toFile(path.join(OUT, file));
}

const svgArt = (body, w = 1200, h = 1200) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`)).png().toBuffer();
const ART = {
  "transparent logo": await svgArt(`<circle cx="600" cy="600" r="520" fill="#e63946"/><circle cx="600" cy="600" r="380" fill="#f1faee"/><path d="M600 260 L760 700 L440 700 Z" fill="#1d3557"/><text x="600" y="900" font-family="Arial" font-weight="700" font-size="150" text-anchor="middle" fill="#457b9d">TGFM</text>`),
  "white-background art": await svgArt(`<rect width="1200" height="1200" fill="#fff"/><circle cx="600" cy="520" r="360" fill="#111"/><text x="600" y="1000" font-family="Arial" font-weight="700" font-size="170" text-anchor="middle" fill="#111">TOO GOOD</text>`),
  "flat colour fills": await svgArt(`<rect width="1200" height="400" fill="#f4d35e"/><rect y="400" width="1200" height="400" fill="#e63946"/><rect y="800" width="1200" height="400" fill="#d9d9d9"/>`),
};

// The original pipeline: composite with shading OFF, but apply the ORIGINAL shading to the print first
// (same steps compositeArtworkOntoBase performs: resize/trim -> shade from the garment crop -> alpha over).
async function compositeWithLegacy(base, art, sr, opts) {
  const trimmed = await trimToVisibleBounds(art);
  const resized = await sharp(trimmed).resize({ width: sr.width, height: sr.height, fit: "fill" }).ensureAlpha().png().toBuffer();
  const crop = await sharp(base).extract({ left: sr.left, top: sr.top, width: sr.width, height: sr.height }).png().toBuffer();
  const shaded = await legacyShade.applyFabricShading(resized, crop, opts);
  let layer = shaded, left = sr.left, top = sr.top;
  if (sr.clip) {
    const x1 = Math.max(left, sr.clip.left), y1 = Math.max(top, sr.clip.top), x2 = Math.min(left + sr.width, sr.clip.left + sr.clip.width), y2 = Math.min(top + sr.height, sr.clip.top + sr.clip.height);
    if (x1 !== left || y1 !== top || x2 !== left + sr.width || y2 !== top + sr.height) { layer = await sharp(shaded).extract({ left: x1 - left, top: y1 - top, width: x2 - x1, height: y2 - y1 }).png().toBuffer(); left = x1; top = y1; }
  }
  return sharp(base).composite([{ input: layer, left, top, blend: "atop" }]).png().toBuffer();
}
async function composite(garment, placement, art, shading) {
  const side = pc.getPlacementSide(placement);
  const template = await loadTemplateBuffer("FITTED", garment, side);
  const t = await sharp(template).metadata();
  const f = (pc.getTemplateReferenceWidth("FITTED", side) / t.width) * MOCKUP_OUTPUT_SCALE;
  const tUp = await sharp(template).resize({ width: Math.round(t.width * f), height: Math.round(t.height * f), fit: "fill", kernel: "lanczos3" }).png().toBuffer();
  const tm = await sharp(await trimToVisibleBounds(art)).metadata();
  const resolved = resolvePlacement({ product: "FITTED", color: garment, placement, transform: { x: 0, y: 0, scale: 1 }, templateWidth: t.width, templateHeight: t.height, artworkWidth: tm.width, artworkHeight: tm.height });
  const sr = scaleResolvedPlacement(resolved, f);
  const out = shading.legacy ? await compositeWithLegacy(tUp, art, sr, shading.opts) : await compositeArtworkOntoBase(tUp, art, sr, shading);
  const crop = { left: Math.max(0, sr.left - 10), top: Math.max(0, sr.top - 10), width: Math.min(sr.width + 20, t.width * f - sr.left), height: Math.min(sr.height + 20, t.height * f - sr.top) };
  return { out, crop, sr };
}
// contrast stretch to reveal ripples: map each cell's own 3rd..97th brightness percentile to full range (colour kept)
const enhance = async (buf, crop) => sharp(await sharp(buf).flatten({ background: "#777" }).extract(crop).png().toBuffer()).normalise({ lower: 3, upper: 97 }).png().toBuffer();

// ---- 1. SHADING: before (z-score model) vs after (relative model); normal view and x4 contrast to expose ripples/blotches
{
  const cols = [["WHITE", "transparent logo"], ["WHITE", "white-background art"], ["BLACK", "transparent logo"], ["BLACK", "white-background art"]];
  const rows = [["BEFORE", ZSCORE_FABRIC_SHADING, false], ["AFTER", DEFAULT_FABRIC_SHADING, false], ["BEFORE", ZSCORE_FABRIC_SHADING, true], ["AFTER", DEFAULT_FABRIC_SHADING, true]];
  await sheet("1_shading_before_after_white_black_transparent_whitebg.png", "Fabric shading — BEFORE (original shading) vs AFTER (relative model, float blur); rows 3-4 are the same images with contrast stretched (3rd–97th percentile)", cols, rows, async ([g, a], [name, sh, hi]) => {
    const { out, crop } = await composite(g, "FULL_FRONT", ART[a], sh);
    return { buf: hi ? await enhance(out, crop) : await sharp(out).flatten({ background: "#777" }).extract(crop).png().toBuffer(), text: `${name}${hi ? " stretched contrast" : ""} · ${g} tee · ${a}` };
  });
}
// ---- 2. flat colour areas (blotch check)
{
  const cols = [["WHITE", "flat colour fills"], ["BLACK", "flat colour fills"]];
  const rows = [["BEFORE", ZSCORE_FABRIC_SHADING, false], ["AFTER", DEFAULT_FABRIC_SHADING, false], ["BEFORE", ZSCORE_FABRIC_SHADING, true], ["AFTER", DEFAULT_FABRIC_SHADING, true]];
  await sheet("2_flat_colour_areas_before_after.png", "Flat colour areas — BEFORE vs AFTER (rows 3-4: contrast stretched)", cols, rows, async ([g, a], [name, sh, hi]) => {
    const { out, crop } = await composite(g, "FULL_FRONT", ART[a], sh);
    return { buf: hi ? await enhance(out, crop) : await sharp(out).flatten({ background: "#777" }).extract(crop).png().toBuffer(), text: `${name}${hi ? " stretched contrast" : ""} · ${g} tee` };
  });
}

// ---- 3. THIN LINES: thickness chips (zoomed 6x, nearest) per colour/garment; contrast under each chip; low-contrast rows flagged
{
  const results = JSON.parse(fs.readFileSync(path.join(root, "assets-work/shading-review/thin-lines.json"), "utf8"));
  const THICK = [0.25, 0.5, 0.75, 1, 1.5, 2, 3];
  const combos = [];
  for (const g of ["WHITE", "BLACK"]) for (const l of ["black", "white", "light grey", "light yellow"]) combos.push([g, l]);
  const CW = 120, CH = 96, LW = 230, ROWH = LAB + CH + LAB + GAP;
  const W = LW + THICK.length * (CW + GAP), H = HEAD + 20 + combos.length * ROWH;
  const comps = [{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HEAD + 20}"><text x="4" y="20" font-family="Arial" font-size="16" font-weight="700" fill="#9ef">Thin lines at final thickness (px in the stored 2x mockup) — chips zoomed 6x; ΔL = line vs cloth brightness</text><text x="4" y="40" font-family="Arial" font-size="12" fill="#ccc">green ΔL ≥ 90 clear · amber 25–90 visible/faint · red &lt; 25 not visible (line colour too close to the cloth)</text></svg>`), left: 0, top: 0 }];
  for (let r = 0; r < combos.length; r++) {
    const [g, l] = combos[r];
    const y = HEAD + 20 + r * ROWH;
    const rowRes = results.filter((x) => x.garment === g && x.line === l && x.display.startsWith("2x"));
    const maxC = Math.max(...rowRes.map((x) => x.contrast));
    comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${LW}" height="${ROWH}"><text x="4" y="${LAB + 30}" font-family="Arial" font-size="14" fill="#fff">${esc(g.toLowerCase())} tee</text><text x="4" y="${LAB + 50}" font-family="Arial" font-size="14" fill="#fff">${esc(l)} line</text>${maxC < 25 ? `<text x="4" y="${LAB + 72}" font-family="Arial" font-size="12" font-weight="700" fill="#ff6b6b">LOW CONTRAST (≈ fabric colour)</text>` : ""}</svg>`), left: 0, top: y });
    for (let i = 0; i < THICK.length; i++) {
      const chip = fs.readFileSync(path.join(root, `assets-work/shading-review/chip_${g}_${l.replace(" ", "_")}_${THICK[i]}.png`));
      const c = rowRes.find((x) => x.thicknessPx2x === THICK[i])?.contrast ?? 0;
      const colr = c >= 90 ? "#6bff95" : c >= 25 ? "#ffd166" : "#ff6b6b";
      const x = LW + i * (CW + GAP);
      comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${CW}" height="${LAB}"><text x="4" y="17" font-family="Arial" font-size="13" fill="#fff">${THICK[i]} px</text></svg>`), left: x, top: y });
      comps.push({ input: chip, left: x, top: y + LAB });
      comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${CW}" height="${LAB}"><text x="4" y="17" font-family="Arial" font-size="13" fill="${colr}">ΔL ${c.toFixed(0)}</text></svg>`), left: x, top: y + LAB + CH });
    }
  }
  await sharp({ create: { width: W, height: H, channels: 3, background: "#111" } }).composite(comps).png().toFile(path.join(OUT, "3_thin_lines_visibility.png"));
}

// ---- 4. FULL BACK with different artwork shapes (final geometry; frame outline drawn for evidence)
{
  const shapes = {
    "square photo-style": await svgArt(`<rect width="1200" height="1200" fill="#264653"/><circle cx="420" cy="420" r="220" fill="#e9c46a"/><rect x="200" y="700" width="800" height="300" fill="#2a9d8f"/>`),
    "tall 1:2 poster": await svgArt(`<rect width="600" height="1200" fill="none"/><rect x="20" y="20" width="560" height="1160" fill="#e63946"/><text x="300" y="600" font-family="Arial" font-weight="700" font-size="120" text-anchor="middle" fill="#fff" transform="rotate(-90 300 600)">POSTER</text>`, 600, 1200),
    "wide 3:1 banner": await svgArt(`<rect x="10" y="10" width="1780" height="580" fill="#457b9d"/><text x="900" y="400" font-family="Arial" font-weight="700" font-size="300" text-anchor="middle" fill="#f1faee">TOO GOOD</text>`, 1800, 600),
    "small icon": await svgArt(`<circle cx="100" cy="100" r="90" fill="#f4a261"/><path d="M100 40 L150 150 L50 150 Z" fill="#264653"/>`, 200, 200),
    "text only": await svgArt(`<text x="600" y="330" font-family="Arial" font-weight="700" font-size="260" text-anchor="middle" fill="#111">TGFM</text><text x="600" y="560" font-family="Arial" font-size="150" text-anchor="middle" fill="#111">STUDIO</text>`, 1200, 700),
  };
  const renderer = new SharpMockupRenderer();
  const variants = [["FITTED", "WHITE"], ["FITTED", "BLACK"], ["OVERSIZED", "WHITE"], ["OVERSIZED", "BLACK"]];
  const names = Object.keys(shapes);
  await sheet("4_full_back_artwork_shapes.png", "Full Back — different artwork shapes and sizes, all four garments (green outline = the print frame, drawn for evidence only)", names, variants, async (n, [p, c]) => {
    const art = shapes[n];
    const template = await loadTemplateBuffer(p, c, "back");
    const t = await sharp(template).metadata();
    const tm = await sharp(await trimToVisibleBounds(art)).metadata();
    const fa = pc.getPlacementFrameAspect("FULL_BACK"), aa = tm.height / tm.width;
    const box = pc.getPlacementBox(p, c, "FULL_BACK");
    const transform = { x: 0, y: (box.widthPct * (fa - aa)) / 2, scale: Math.min(1, fa / aa), rotation: 0 };
    const r = await renderer.render({ artwork: art, template, product: p, color: c, placement: "FULL_BACK", transform, dpi: 150, outputScale: MOCKUP_OUTPUT_SCALE });
    const resolved = resolvePlacement({ product: p, color: c, placement: "FULL_BACK", transform, templateWidth: t.width, templateHeight: t.height, artworkWidth: tm.width, artworkHeight: tm.height });
    const k = r.width / t.width;
    const cl = resolved.clip;
    const outline = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${r.width}" height="${r.height}"><rect x="${cl.left * k}" y="${cl.top * k}" width="${cl.width * k}" height="${cl.height * k}" fill="none" stroke="#00e676" stroke-width="3" stroke-dasharray="14 8"/></svg>`);
    const withFrame = await sharp(r.data).flatten({ background: "#2f6fb0" }).composite([{ input: outline }]).png().toBuffer();
    const crop = { left: 0, top: Math.round(r.height * 0.1), width: r.width, height: Math.round(r.height * 0.62) };
    return { buf: await sharp(withFrame).extract(crop).png().toBuffer(), text: `${p} ${c} · ${n}` };
  });
}
console.log("sheets done");
