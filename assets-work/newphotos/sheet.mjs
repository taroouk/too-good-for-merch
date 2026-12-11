// Renders marker prints on every new model photo (front: left chest, right chest, center front, full front; back: full back)
// and writes one contact sheet per variant. Needs: node scripts/run-render-tests.mjs (builds .render-test-build)
import sharp from "sharp";
import path from "node:path";
import { createRequire } from "node:module";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const req = createRequire(root + "package.json");
const B = path.join(root, ".render-test-build");
const { loadTemplateBuffer } = req(B + "/templates.js");
const { renderLayeredMockup } = req(B + "/engines/sharp-renderer.js");
const solid = (r, g, b, w = 400, h = 400) => sharp({ create: { width: w, height: h, channels: 4, background: { r, g, b, alpha: 0.85 } } }).png().toBuffer();
const V = [["FITTED","WHITE"],["FITTED","BLACK"],["OVERSIZED","WHITE"],["OVERSIZED","BLACK"]];
for (const [product, color] of V) {
  const tiles = [];
  for (const side of ["front", "back"]) {
    const template = await loadTemplateBuffer(product, color, side);
    const layers = side === "front"
      ? [
          { artwork: await solid(255, 0, 255), placement: "LEFT_CHEST", transform: { x: 0, y: 0, scale: 1, rotation: 0 } },
          { artwork: await solid(0, 160, 255), placement: "RIGHT_CHEST", transform: { x: 0, y: 0, scale: 1, rotation: 0 } },
          { artwork: await solid(255, 160, 0, 620, 260), placement: "CENTER_FRONT", transform: { x: 0, y: 0, scale: 1, rotation: 0 } },
        ]
      : [{ artwork: await solid(255, 0, 0), placement: "FULL_BACK", transform: { x: 0, y: 0, scale: 1, rotation: 0 } }];
    const out = await renderLayeredMockup({ template, product, color, dpi: 150, layers });
    tiles.push(await sharp(out.data).flatten({ background: "#cfd3d6" }).resize({ height: 900 }).png().toBuffer());
    const m = await sharp(out.data).metadata();
    console.log(product, color, side, "output", m.width + "x" + m.height);
  }
  const ws = await Promise.all(tiles.map(async (t) => (await sharp(t).metadata()).width));
  await sharp({ create: { width: ws[0] + ws[1] + 20, height: 900, channels: 3, background: "#ffffff" } })
    .composite([{ input: tiles[0], left: 0, top: 0 }, { input: tiles[1], left: ws[0] + 20, top: 0 }])
    .png().toFile(path.join(root, `assets-work/newphotos/sheets/${product}_${color}.png`));
}
