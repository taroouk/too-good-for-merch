// Preview-vs-print parity: numbers (before = old mapping, after = current) and a visual sheet.
//   npm run test:render && node assets-work/parity/measure.mjs
import sharp from "sharp";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const req = createRequire(root + "package.json");
const B = path.join(root, ".render-test-build");
const ed = req(B + "/editor-surface.js");
const pc = req(B + "/placement-config.js");
const { loadTemplateBuffer } = req(B + "/templates.js");
const { resolvePlacement } = req(B + "/transform.js");

const VARIANTS = [["FITTED", "WHITE"], ["FITTED", "BLACK"], ["OVERSIZED", "WHITE"], ["OVERSIZED", "BLACK"]];
const PLACEMENTS = ["FULL_BACK", "FULL_FRONT", "CENTER_FRONT", "LEFT_CHEST"];
const ASPECTS = [["square", 1], ["tall 1:2", 2], ["tall 1:1.4", 1.4], ["wide 2:1", 0.5], ["banner 3:1", 0.3]];
const CASES = [[1, 0, 0], [0.6, 0, 0], [0.8, 0.02, -0.015]];
const rows = [];
const maxima = { before: { vcentre: 0, height: 0, top: 0, hcentre: 0, width: 0 }, after: { vcentre: 0, height: 0, top: 0, hcentre: 0, width: 0 } };
for (const [product, color] of VARIANTS) for (const placement of PLACEMENTS) {
  const side = pc.getPlacementSide(placement);
  const buf = await loadTemplateBuffer(product, color, side);
  const m = await sharp(buf).metadata();
  const Tw = m.width, Th = m.height, Ta = Tw / Th;
  const Ew = 1000, Ea = ed.getEditorAspectRatio(side), Eh = Ew / Ea;
  const tf = ed.getTemplateGarmentFrame(product, color, side);
  const efOld = ed.getEditorGarmentFrame(side);
  const efNew = ed.getEditorMappingFrame(product, color, side);
  const bt = pc.getPlacementBox(product, color, placement);
  for (const [an, aa] of ASPECTS) for (const [scale, tx, ty] of CASES) {
    let r;
    try { r = resolvePlacement({ product, color, placement, transform: { x: tx, y: ty, scale }, templateWidth: Tw, templateHeight: Th, artworkWidth: 400, artworkHeight: Math.round(400 * aa) }); } catch { continue; }
    const pu = ((r.left + r.width / 2) / Tw - tf.xPct) / tf.widthPct, pv = ((r.top + r.height / 2) / Th - tf.yPct) / tf.heightPct;
    const pw = r.width / Tw / tf.widthPct, ph = r.height / Th / tf.heightPct, ptop = (r.top / Th - tf.yPct) / tf.heightPct;
    for (const [tag, ef] of [["before", efOld], ["after", efNew]]) {
      // preview: box in editor space through THIS frame, offset factors as the app uses them
      const bx = ef.xPct + ((bt.xPct - tf.xPct) / tf.widthPct) * ef.widthPct;
      const by = ef.yPct + ((bt.yPct - tf.yPct) / tf.heightPct) * ef.heightPct;
      const bw = bt.widthPct * (ef.widthPct / tf.widthPct);
      const fx = ef.widthPct / tf.widthPct, fy = (ef.heightPct / tf.heightPct) * (Ta / Ea);
      const w0 = bw * Ew, h0 = w0 * aa;
      const cx = bx * Ew + w0 / 2 + tx * fx * Ew, cy = by * Eh + h0 / 2 + ty * fy * Ew;
      const vu = (cx / Ew - ef.xPct) / ef.widthPct, vv = (cy / Eh - ef.yPct) / ef.heightPct;
      const vw = (w0 * scale) / Ew / ef.widthPct, vh = (h0 * scale) / Eh / ef.heightPct, vtop = vv - vh / 2;
      const d = { hcentre: Math.abs(pu - vu), width: Math.abs(pw - vw), vcentre: Math.abs(pv - vv), height: Math.abs(ph - vh), top: Math.abs(ptop - vtop) };
      for (const k of Object.keys(d)) if (d[k] > maxima[tag][k]) maxima[tag][k] = d[k];
      rows.push({ product, color, placement, aspect: an, scale, drag: [tx, ty], tag, ...Object.fromEntries(Object.entries(d).map(([k, v]) => [k, +(v * 100).toFixed(2)])) });
    }
  }
}
const pct = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +(v * 100).toFixed(2) + "%"]));
console.log("max difference as % of the garment frame (hcentre, width, vcentre, height, top)");
console.log("BEFORE", JSON.stringify(pct(maxima.before)));
console.log("AFTER ", JSON.stringify(pct(maxima.after)));
fs.writeFileSync(path.join(root, "assets-work/parity/parity.json"), JSON.stringify({ maxima: { before: pct(maxima.before), after: pct(maxima.after) }, rows }, null, 2));
// per variant/placement worst vertical-height difference, before vs after
const worst = {};
for (const r of rows) { const k = `${r.product} ${r.color} ${r.placement}`; (worst[k] ??= { before: 0, after: 0 })[r.tag] = Math.max(worst[k][r.tag], r.height, r.vcentre); }
for (const [k, v] of Object.entries(worst)) console.log(k.padEnd(30), "worst vertical diff  before", v.before + "%", " after", v.after + "%");

// ---- visual: Full Back, photo vs flat tee, rectangles of several artwork shapes at scale 1 (anchored at the frame's top-left)
const CELL = 300, LAB = 22, GAP = 6, HEAD = 30;
const COLORS = ["#00e676", "#ff9100", "#00b0ff", "#ff4081", "#ffee58"];
const files = (c, s) => path.join(root, "public/images", c === "BLACK" ? (s === "front" ? "front -tshirt 1 black.png" : "t-shirt back 1 black.png") : (s === "front" ? "front -tshirt 1.png" : "t-shirt back 1.png"));
const label = (t, w, c = "#fff") => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${LAB}"><text x="4" y="16" font-family="Arial" font-size="12" fill="${c}">${t.replace(/&/g, "&amp;")}</text></svg>`);
const comps = [];
const cols = 3, W = cols * (CELL + GAP);
let y = HEAD;
comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W + 200}" height="${HEAD}"><text x="4" y="20" font-family="Arial" font-size="15" font-weight="700" fill="#9ef">Full Back — rectangles per artwork shape (green 1:1, orange 1:2, blue 1:1.4, pink 2:1, yellow 3:1)</text></svg>`), left: 0, top: 0 });
let cellH = 0;
for (const [product, color] of VARIANTS) {
  const placement = "FULL_BACK";
  const buf = await loadTemplateBuffer(product, color, "back");
  const m = await sharp(buf).metadata();
  const tf = ed.getTemplateGarmentFrame(product, color, "back");
  const bt = pc.getPlacementBox(product, color, placement);
  const Ta = m.width / m.height;
  const mk = async (img, iw, ih, rects, title) => {
    const svgRects = rects.map((r, i) => `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" fill="none" stroke="${COLORS[i]}" stroke-width="${Math.max(2, iw / 150)}"/>`).join("");
    const withR = await sharp(img).flatten({ background: "#cfd8dc" }).composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${iw}" height="${ih}">${svgRects}</svg>`) }]).png().toBuffer();
    return { buf: await sharp(withR).resize(CELL, null).png().toBuffer(), title };
  };
  const rPhoto = ASPECTS.map(([, aa]) => { const x = bt.xPct * m.width, yy = bt.yPct * m.height, w = bt.widthPct * m.width; return { x, y: yy, w, h: w * aa }; });
  const edFile = files(color, "back");
  const em = await sharp(edFile).metadata();
  const Ew = em.width, Eh = em.height;
  const rTee = (ef) => ASPECTS.map(([, aa]) => {
    const bx = ef.xPct + ((bt.xPct - tf.xPct) / tf.widthPct) * ef.widthPct;
    const by = ef.yPct + ((bt.yPct - tf.yPct) / tf.heightPct) * ef.heightPct;
    const w = bt.widthPct * (ef.widthPct / tf.widthPct) * Ew;
    return { x: bx * Ew, y: by * Eh, w, h: w * aa };
  });
  const cells = [
    await mk(buf, m.width, m.height, rPhoto, `${product} ${color} · PRINT (photo)`),
    await mk(edFile, Ew, Eh, rTee(ed.getEditorGarmentFrame("back")), `BEFORE preview (flat tee)`),
    await mk(edFile, Ew, Eh, rTee(ed.getEditorMappingFrame(product, color, "back")), `AFTER preview (flat tee)`),
  ];
  const hs = await Promise.all(cells.map(async (c) => (await sharp(c.buf).metadata()).height));
  cellH = Math.max(...hs);
  cells.forEach((c, i) => { comps.push({ input: label(c.title, CELL), left: i * (CELL + GAP), top: y }); comps.push({ input: c.buf, left: i * (CELL + GAP), top: y + LAB }); });
  y += LAB + cellH + GAP;
  void Ta;
}
await sharp({ create: { width: W + 200, height: y, channels: 3, background: "#111" } }).composite(comps).png().toFile(path.join(root, "assets-work/parity/sheets/full_back_preview_vs_print_before_after.png"));
console.log("sheet done");
