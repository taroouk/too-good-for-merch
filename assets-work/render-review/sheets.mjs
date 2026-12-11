// Before/after sheets from out/*.png: per placement, rows = garment colour x (flat | shaded), columns = artwork.
import sharp from "sharp";
import path from "node:path";
const root = decodeURIComponent(new URL("../../", import.meta.url).pathname);
const OUT = path.join(root, "assets-work/render-review");
const ART = ["transparent-logo", "white-background", "thin-lines", "dark-art", "light-art"];
const PL = ["FULL_FRONT", "CENTER_FRONT", "LEFT_CHEST", "RIGHT_CHEST", "FULL_BACK"];
const cell = 300, lab = 22;
for (const pl of PL) {
  const rows = [];
  for (const color of ["WHITE", "BLACK"]) for (const kind of ["flat", "after"]) rows.push({ color, kind });
  const comps = [];
  const svg = [];
  ART.forEach((a, c) => svg.push(`<text x="${c * cell + 6}" y="16" font-family="Arial" font-size="14" fill="#fff">${a}</text>`));
  for (let r = 0; r < rows.length; r++) {
    for (let c = 0; c < ART.length; c++) {
      const f = path.join(OUT, `out/FITTED_${rows[r].color}_${pl}_${ART[c]}__${rows[r].kind}.png`);
      const buf = await sharp(f).resize(cell, cell, { fit: "contain", background: "#222" }).png().toBuffer();
      comps.push({ input: buf, left: c * cell, top: lab + r * (cell + 18) + 18 });
    }
    svg.push(`<text x="6" y="${lab + r * (cell + 18) + 13}" font-family="Arial" font-size="14" fill="#ffd166">${pl} · ${rows[r].color} · ${rows[r].kind === "flat" ? "BEFORE: flat composite (no shading)" : "AFTER: current pipeline (shading, 2x)"}</text>`);
  }
  const H = lab + rows.length * (cell + 18) + 18;
  comps.push({ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${cell * ART.length}" height="${H}">${svg.join("")}</svg>`), left: 0, top: 0 });
  await sharp({ create: { width: cell * ART.length, height: H, channels: 3, background: "#111" } }).composite(comps).png().toFile(path.join(OUT, `sheets/${pl}_before_after.png`));
}
console.log("sheets done");
