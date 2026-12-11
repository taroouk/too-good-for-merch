// Before/after evidence sheets (development only; nothing is stored in the app).
//   npm run test:render && node assets-work/fullback/sheets.mjs
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const req = createRequire(root + "package.json");
const B = path.join(root, ".render-test-build");
const pc = req(B + "/placement-config.js");
const { SharpMockupRenderer } = req(B + "/engines/sharp-renderer.js");
const { loadTemplateBuffer } = req(B + "/templates.js");
const { resolvePlacement, MOCKUP_OUTPUT_SCALE, scaleResolvedPlacement } = req(B + "/transform.js");
const { compositeArtworkOntoBase } = req(B + "/composite.js");
const { trimToVisibleBounds } = req(B + "/garment-bbox.js");
const OUT = path.join(root, "assets-work/fullback/sheets");
fs.mkdirSync(OUT, { recursive: true });

const art = {
  logo: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><circle cx="600" cy="600" r="520" fill="#e63946"/><circle cx="600" cy="600" r="380" fill="#f1faee"/><path d="M600 260 L760 700 L440 700 Z" fill="#1d3557"/><text x="600" y="900" font-family="Arial" font-weight="700" font-size="150" text-anchor="middle" fill="#457b9d">TGFM</text></svg>`)).png().toBuffer(),
  whitebg: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200"><rect width="1200" height="1200" fill="#fff"/><circle cx="600" cy="520" r="360" fill="#111"/><text x="600" y="1000" font-family="Arial" font-weight="700" font-size="170" text-anchor="middle" fill="#111">TOO GOOD</text></svg>`)).png().toBuffer(),
  thin: await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1200">${Array.from({ length: 40 }, (_, i) => `<line x1="60" y1="${60 + i * 28}" x2="1140" y2="${60 + i * 28}" stroke="#222" stroke-width="2"/>`).join("")}<circle cx="600" cy="600" r="480" fill="none" stroke="#c1121f" stroke-width="3"/><circle cx="600" cy="600" r="300" fill="none" stroke="#c1121f" stroke-width="2"/><text x="600" y="620" font-family="Arial" font-size="60" text-anchor="middle" fill="#000">fine detail 1px</text></svg>`)).png().toBuffer(),
};
fs.mkdirSync(path.join(root, "assets-work/fullback/artworks"), { recursive: true });
for (const [k, v] of Object.entries(art)) fs.writeFileSync(path.join(root, `assets-work/fullback/artworks/${k}.png`), v);

// the geometry that shipped before this change
const realGet = pc.getPlacementBox;
const TORSO_OLD = { xPct: 0.105, yPct: 0.388, widthPct: 0.79 };
const oldGet = (product, color, placement) => {
  if (placement !== "FULL_BACK") return realGet(product, color, placement);
  const f = pc.getTemplateTorsoFrame(product, color, "back");
  return { xPct: f.xPct + TORSO_OLD.xPct * f.widthPct, yPct: f.yPct + TORSO_OLD.yPct * f.heightPct, widthPct: TORSO_OLD.widthPct * f.widthPct };
};

const renderer = new SharpMockupRenderer();
async function render(product, color, placement, artwork, geometry) {
  pc.getPlacementBox = geometry === "old" ? oldGet : realGet;
  try {
    const side = pc.getPlacementSide(placement);
    const template = await loadTemplateBuffer(product, color, side);
    const t = await sharp(template).metadata();
    const trimmed = await sharp(await trimToVisibleBounds(artwork)).metadata();
    const fa = pc.getPlacementFrameAspect(placement), aa = trimmed.height / trimmed.width;
    const box = pc.getPlacementBox(product, color, placement);
    const transform = { x: 0, y: (box.widthPct * (fa - aa)) / 2, scale: Math.min(1, fa / aa), rotation: 0 };
    const after = await renderer.render({ artwork, template, product, color, placement, transform, dpi: 150, outputScale: MOCKUP_OUTPUT_SCALE });
    // flat reference (no shading) at the same size
    const f = (pc.getTemplateReferenceWidth(product, side) / t.width) * MOCKUP_OUTPUT_SCALE;
    const tUp = await sharp(template).resize({ width: Math.round(t.width * f), height: Math.round(t.height * f), fit: "fill", kernel: "lanczos3" }).png().toBuffer();
    const resolved = resolvePlacement({ product, color, placement, transform, templateWidth: t.width, templateHeight: t.height, artworkWidth: trimmed.width, artworkHeight: trimmed.height });
    const flat = await compositeArtworkOntoBase(tUp, artwork, scaleResolvedPlacement(resolved, f), null);
    return { after: after.data, flat };
  } finally { pc.getPlacementBox = realGet; }
}
const view = (buf, bg, w, crop) => { let p = sharp(buf).flatten({ background: bg }); return (crop ? p.extract(crop) : p).resize(w, null).png().toBuffer(); };
const text = (t, x, y, c = "#ffd166") => `<text x="${x}" y="${y}" font-family="Arial" font-size="14" fill="${c}">${t}</text>`;

// ---- 1. Full Back, all four variants: BEFORE (old frame) | AFTER (new frame), white-background art (shows the frame) and logo
{
  const variants = [["FITTED", "WHITE"], ["FITTED", "BLACK"], ["OVERSIZED", "WHITE"], ["OVERSIZED", "BLACK"]];
  const cw = 300, comps = [], svg = [];
  let y = 24, rowH = 0;
  svg.push(text("BEFORE (old frame)", 4, 16), text("AFTER (new frame)", cw + 8, 16), text("BEFORE", 2 * (cw + 8) + 4, 16), text("AFTER", 3 * (cw + 8) + 4, 16));
  for (const [p, c] of variants) {
    const cells = [];
    for (const [a, g] of [[art.whitebg, "old"], [art.whitebg, "new"], [art.logo, "old"], [art.logo, "new"]]) {
      const r = await render(p, c, "FULL_BACK", a, g);
      cells.push(await view(r.after, "#2f6fb0", cw));
    }
    const h = (await sharp(cells[0]).metadata()).height;
    cells.forEach((b, i) => comps.push({ input: b, left: i * (cw + 8), top: y }));
    svg.push(text(`${p} ${c}`, 4, y + 16, "#fff"));
    y += h + 6; rowH = h;
  }
  comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${4 * (cw + 8)}" height="${y}">${svg.join("")}</svg>`), left: 0, top: 0 });
  await sharp({ create: { width: 4 * (cw + 8), height: y, channels: 3, background: "#111" } }).composite(comps).png().toFile(path.join(OUT, "1_full_back_all_variants_before_after.png"));
  void rowH;
}

// ---- 2-4. Artwork kinds on white and black garments: BEFORE = flat composite (no shading), AFTER = current pipeline
for (const [file, label, a, placements] of [
  ["2_transparent_artwork_black_white", "Transparent PNG", art.logo, ["FULL_FRONT", "FULL_BACK"]],
  ["3_white_background_artwork_black_white", "White-background artwork (printed as made)", art.whitebg, ["FULL_FRONT", "FULL_BACK"]],
  ["4_thin_line_artwork_black_white", "Detailed thin-line artwork", art.thin, ["FULL_FRONT", "FULL_BACK"]],
]) {
  const cw = 300, comps = [], svg = [];
  let y = 24;
  const heads = [];
  for (const pl of placements) for (const c of ["WHITE", "BLACK"]) heads.push([pl, c]);
  heads.forEach(([pl, c], i) => svg.push(text(`${pl} · ${c}`, i * (cw + 8) + 4, 16)));
  for (const kind of ["flat", "after"]) {
    let h = 0;
    for (let i = 0; i < heads.length; i++) {
      const [pl, c] = heads[i];
      const r = await render("FITTED", c, pl, a, "new");
      const m = await sharp(r.after).metadata();
      // crop to the torso region for detail
      const crop = { left: Math.round(m.width * 0.15), top: Math.round(m.height * 0.25), width: Math.round(m.width * 0.7), height: Math.round(m.height * 0.42) };
      const b = await view(kind === "flat" ? r.flat : r.after, "#777", cw, crop);
      h = (await sharp(b).metadata()).height;
      comps.push({ input: b, left: i * (cw + 8), top: y + 18 });
    }
    svg.push(text(kind === "flat" ? "BEFORE: flat composite (no fabric shading)" : "AFTER: current pipeline (shading, 2x)", 4, y + 13, "#fff"));
    y += h + 24;
  }
  svg.unshift(text(label, 4, 12, "#9ef"));
  comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${heads.length * (cw + 8)}" height="${y}">${svg.join("")}</svg>`), left: 0, top: 0 });
  await sharp({ create: { width: heads.length * (cw + 8), height: y, channels: 3, background: "#111" } }).composite(comps).png().toFile(path.join(OUT, `${file}.png`));
}
console.log("sheets done");
